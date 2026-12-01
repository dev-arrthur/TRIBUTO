import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/api/validation.mjs';
import { createGobService } from '../src/integrations/gob-service.mjs';
import { readGobScanPage } from '../src/integrations/gob-scan-page.mjs';
import { gobAttachmentVersion } from '../src/integrations/gob-attachments.mjs';

const client = {id:'local', document:'11222333000181'};
const account = {id:'acct', sicCode:client.document};
const entity = 'CndFederal';
const parent = (id, fields = {}) => ({id,accountId:account.id,...fields});
const failure = (code, status) => new ApiError(status,code,'Mensagem privada retornada pela origem');

function fixture({list = [], total = list.length, detail, entityName = entity}) {
  const calls = [];
  const service = createGobService({requester:{
    query: async (entity, params) => {
      calls.push({entity,params});
      assert.equal(entity, entityName);
      assert.deepEqual(params.where, [{type:'equals',attribute:'accountId',value:account.id}]);
      return {list,total};
    },
    record: async (entity,id,{signal}) => { calls.push({entity,id}); return detail(id,signal); },
  }});
  const scan = (options, change) => readGobScanPage(service,client,{entity:entityName},change ?? account,options);
  return {scan,calls};
}

test('varre uma página de quatro registros já vinculados e une anexos do detalhe aos da lista', async () => {
  const {scan,calls} = fixture({list:[
    parent('r5',{nome:'Somente na lista',arquivoId:'f1',arquivoName:'Guia.pdf'}),
    parent('r6',{arquivosIds:[]}), parent('r7'), parent('r8')], total:11,
    detail: id => parent(id,id === 'r5' ? {downloadfileId:'f2',downloadfileName:'Detalhe.pdf',senha:'omitido'}
        : id === 'r6' ? {downloadfileId:'f3',downloadfileName:'Também no detalhe.pdf'} : {}),
  });
  const result = await scan({offset:4});
  assert.equal(calls[0].params.offset,4);
  assert.equal(calls[0].params.maxSize,4);
  assert.deepEqual(calls.slice(1).map(call => call.id),['r5','r6','r7','r8']);
  assert.equal(result.total,11);
  assert.deepEqual(result.records[0].attachments,[{id:'f2',name:'Detalhe.pdf'},{id:'f1',name:'Guia.pdf'}]);
  assert.deepEqual(result.records[0].fields,[{label:'Nome informado',value:'Somente na lista'}]);
  assert.deepEqual(result.records[1].attachments,[{id:'f3',name:'Também no detalhe.pdf'}]);
  assert.ok(result.records.every(row => row.attachmentsChecked && row.attachmentDetailsVerified && row.attachmentVersion === gobAttachmentVersion));
  assert.equal(result.detailChecks,4);
  assert.equal(result.unverifiedRecords,0);
  assert.equal(result.firstErrorCode,undefined);
  assert.equal(result.link.accountId,account.id);
  assert.doesNotMatch(JSON.stringify(result),/senha|omitido|attachmentFields/);
});

test('falha de registro conserva a referência da lista e sinaliza incompletude ao publicador', async () => {
  const {scan} = fixture({list:[parent('r1',{pdfId:'p1'}),parent('r2'),parent('r3')],
    detail:id => {
      if (id === 'r1') throw failure('GOB_ATTACHMENT_NOT_FOUND',404);
      if (id === 'r2') throw failure('GOB_RESPONSE_TOO_LARGE',502);
      return parent(id,{pdfId:'p3'});
    } });
  const page = await scan();
  assert.equal(page.detailChecks,3);
  assert.equal(page.unverifiedRecords,2);
  assert.equal(page.firstErrorCode,'GOB_ATTACHMENT_NOT_FOUND');
  assert.deepEqual(page.records[0].attachments,[{id:'p1',name:'Documento p1'}]);
  assert.equal(page.records[0].scanDetailIncomplete,true);
  assert.equal(page.records[0].attachmentsChecked,false);
  assert.equal(page.records[0].attachmentVersion,undefined);
  assert.equal(page.records[0].attachmentDetailsVerified,undefined);
  assert.deepEqual(page.records[2].attachments,[{id:'p3',name:'Documento p3'}]);
  assert.doesNotMatch(JSON.stringify(page), /Mensagem privada/);
});

test('recusa troca de empresa, conta, registro ou obrigação e interrompe a página para falhas transitórias', async () => {
  const f = fixture({list:[parent('r1')], detail:() => parent('r1',{accountId:'outra-conta'})});
  await assert.rejects(f.scan({}, {...account,sicCode:'99887766000111'}),{code:'GOB_SCOPE_UNVERIFIED'});
  assert.equal(f.calls.length,0);
  await assert.rejects(f.scan(),{code:'GOB_SCOPE_UNVERIFIED'});
  for (const mismatch of [{id:'outro'}, {idObrigacao:12}]) {
    const {scan} = fixture({entityName:'ObrigacoesAcessoriasReg',list:[parent('r1',{idObrigacao:11})],
      detail:() => parent('r1',{idObrigacao:11,...mismatch})});
    await assert.rejects(scan(),{code:'GOB_SCOPE_UNVERIFIED'});
  }
  for (const code of ['GOB_RATE_LIMITED','GOB_AUTH_FAILED','GOB_ACCESS_DENIED','GOB_TIMEOUT','GOB_UNAVAILABLE','GOB_BUSY']) {
    const {scan,calls} = fixture({list:[parent('r1'),parent('r2')],detail:() => { throw failure(code,503); }});
    await assert.rejects(scan(),{code});
    assert.deepEqual(calls.slice(1).map(c => c.id),['r1']);
  }
});

test('cancelamento impede a publicação parcial e não detalha certificados e cadastros', async () => {
  const controller = new AbortController();
  const f = fixture({list:[parent('r1'),parent('r2')],detail:id => {controller.abort(); return parent(id);}});
  await assert.rejects(f.scan({signal:controller.signal}),{name:'AbortError'});
  assert.equal(f.calls.length,2);
  const cert = fixture({entityName:'Certificado',list:[parent('chave')],detail:() => assert.fail()});
  assert.equal((await cert.scan()).detailChecks,0);
  assert.equal(cert.calls.length,1);
  const acct = fixture({entityName:'Account',detail:() => assert.fail()});
  assert.equal((await acct.scan()).detailChecks,0);
  assert.equal(acct.calls.length,0);
});

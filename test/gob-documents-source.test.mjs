import assert from 'node:assert/strict';
import test from 'node:test';
import { createGobClient } from '../src/integrations/gob-client.mjs';
import { createGobService, gobRecord } from '../src/integrations/gob-service.mjs';
import { gobAttachmentVersion, gobFileLimit, gobRecordAttachments, gobVerifiedFile } from '../src/integrations/gob-attachments.mjs';

const company = { id: 'local', document: '11222333000181' };
const account = { id: 'account-a', sicCode: company.document };
const parent = { id: 'reg-a', accountId: account.id, idObrigacao: 11 };
const pdf = Buffer.from('%PDF-1.5\n1 0 obj\n<<>>\nendobj\n%%EOF');
const key = 'integration-test-secret';
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

test('GOB reconhece referências explícitas no registro e mantém nomes separados de dados livres ou credenciais', () => {
  const record = { ...parent,
    arquivoId: 'f1', arquivoName: 'Certidão.pdf',
    attachmentsIds: ['f1', 'f2'], attachmentsNames: { f1: 'Certidão.pdf', f2: 'Recibo.pdf' },
    documentos: [{ id: 'f3', name: 'Extrato.xlsx', entityType: 'Attachment' }, { id: 'user-id', name: 'Nome.pdf', entityType: 'User' }],
    pdf: '/api/v1/Attachment/file/f4', anexos: ['https://other.example/api/v1/Attachment/file/no'],
    usuarioId: 'ignore', usuarioName: 'sem-permissao.pdf', certidaoId: 'unproven-entity', certidaoName: 'Título',
    certificadoArquivoId: 'secret', certificadoArquivoName: 'A1.pfx', arquivoSenhaId: 'secret2', arquivoHash: 'a'.repeat(32),
  };
  const refs = [{ id: 'f1', name: 'Certidão.pdf' }, { id: 'f2', name: 'Recibo.pdf' }, { id: 'f3', name: 'Extrato.xlsx' }, { id: 'f4', name: 'Documento f4' }];
  assert.deepEqual(gobRecord(record, 'CndFederal').attachments, refs);
  assert.equal(gobRecord(record, 'CndFederal').attachmentsChecked, true);
  assert.deepEqual(gobRecordAttachments(record, 'Certificado'), { attachmentsChecked: true, attachmentVersion:gobAttachmentVersion, attachments: [] });
  assert.deepEqual(gobRecordAttachments(record, 'Account'), { attachmentsChecked: true, attachmentVersion:gobAttachmentVersion, attachments: [] });
  assert.deepEqual(gobRecordAttachments(parent, 'CndFederal'), { attachments: [] });
  assert.deepEqual(gobRecordAttachments({ ...parent, arquivosIds: [] }, 'CndFederal'), { attachmentsChecked: true, attachmentVersion:gobAttachmentVersion, attachments: [] });
});

test('serviço usa os endpoints oficiais e revalida conta, ID, obrigação e vínculo antes de oferecer um arquivo', async () => {
  const calls = [];
  const client = createGobClient({ apiKey: key, fetchImpl: async (url, init) => {
    calls.push(url.pathname);
    assert.equal(url.origin, 'https://integracao.gob.com.br');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['X-Api-Key'], key);
    if (url.pathname === '/api/v1/Account') return json({ total: 1, list: [account] });
    if (url.pathname === '/api/v1/ObrigacoesAcessoriasReg/reg-a') return json({ ...parent, pdfId: 'f1' });
    assert.equal(url.pathname, '/api/v1/Attachment/file/f1');
    return new Response(pdf, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': "attachment; filename*=UTF-8''Declara%C3%A7%C3%A3o.pdf" } });
  } });
  const service = createGobService({ requester: client });
  const { accountId, attachments } = await service.readRecordAttachments(company, 'federal-defis', 'reg-a');
  assert.equal(accountId, account.id);
  const file = await service.downloadAttachment(attachments[0]);
  assert.deepEqual(file, { name: 'Declaração.pdf', data: pdf, mimeType: 'application/pdf' });
  assert.deepEqual(calls, ['/api/v1/Account','/api/v1/ObrigacoesAcessoriasReg/reg-a','/api/v1/Attachment/file/f1']);
  for (const change of [{ accountId:'else' }, { id:'else' }, { deleted:true }, { idObrigacao: 12 }]) {
    const restricted = createGobService({requester:{query: async () => ({total:1,list:[account]}), record: async () => ({...parent,...change,pdfId:'f1'})}});
    await assert.rejects(restricted.readRecordAttachments(company,'federal-defis','reg-a'), {status:404});
  }
});

test('tipos conferidos e limite do GOB impedem a entrega de credenciais, HTML de erro ou resposta incompleta', async () => {
  for (const [name, mime, bytes] of [
    ['A1.p12','application/octet-stream',pdf], ['Arquivo.pdf','text/html',pdf], ['CND.pdf','application/pdf',Buffer.from('<html>falha</html>')],
    ['chave.txt','text/plain',Buffer.from('-----BEGIN PRIVATE KEY-----\nxx')],
  ]) assert.throws(() => gobVerifiedFile({id:'f1',name},new Headers({'content-type':mime}),bytes), { code:'GOB_ATTACHMENT_TYPE' });
  const client = createGobClient({ apiKey:key, fetchImpl:async () => new Response(pdf, { headers:{'content-length':String(gobFileLimit+1)} }) });
  await assert.rejects(client.file({id:'f1',name:'Fiscal.pdf'}), {code:'GOB_RESPONSE_TOO_LARGE'});
  await assert.rejects(client.file({id:'../PFX',name:'desvio.pdf'}), {status:400});
});

test('documentos fiscais texto preservam os bytes de origem e o nome pode vir do MIME ou do cabeçalho', () => {
  const original = Buffer.from('Código;Competência\r\n12;10/2026\r\n', 'latin1');
  const csv = gobVerifiedFile({id:'f7',name:'Documento f7'}, new Headers({'content-type':'text/csv; charset=iso-8859-1'}), original);
  assert.equal(csv.name, 'Documento f7.csv');
  assert.deepEqual(csv.data, original);
  for (const mime of ['application/octet-stream','application/pdf']) {
    assert.deepEqual(gobVerifiedFile({id:'f8',name:'Documento f8'}, new Headers({'content-type':mime}), pdf),
      {name:'Documento f8.pdf',data:pdf,mimeType:'application/pdf'});
  }
});

test('detalhe sem anexo retorna somente nome, tipo e presença dos campos fiscais', async () => {
  const requester = {
    query: async () => ({total:1,list:[account]}),
    record: async () => ({ ...parent, reciboExterno: 'CPF e texto sigiloso', destinoDoDownload: { segredo:'ABC' },
      pdfOpcional: null, anexos: [], arquivosProntos: false, documentoVersao: 0, certidãoFiscal: '   ',
      pdfPassword:'segredo', urlToken:'segredo', arquivoBase64:'segredo', cnpjDocumento:'segredo',
      arquivoComChave:'segredo', arquivo_pfx:'segredo', recibo_11222333000181:'segredo' }),
  };
  const result = await createGobService({requester}).readRecordAttachments(company,'federal-defis','reg-a');
  assert.deepEqual(result.attachments, []);
  assert.deepEqual(result.attachmentFields, [
    {field:'reciboExterno', type:'texto', populated:true}, {field:'destinoDoDownload', type:'objeto', populated:true},
    {field:'pdfOpcional', type:'nulo', populated:false}, {field:'anexos', type:'lista', populated:false},
    {field:'arquivosProntos', type:'booleano', populated:true}, {field:'documentoVersao', type:'número', populated:true},
    {field:'certidãoFiscal', type:'texto', populated:false},
  ]);
  assert.doesNotMatch(JSON.stringify(result), /segredo|ABC|11222333000181|sigiloso/);
});


test('CND Federal reconhece a dupla real downloadfileId/downloadfileName do GOB na coleção e no detalhe', async () => {
  const source = {id:'cnd-1', accountId:account.id, downloadfileId:'deadcafe123456789', downloadfileName:'Certidão Federal.pdf'};
  const expected = {id:source.downloadfileId, name:source.downloadfileName};
  const collected = gobRecord(source,'CndFederal');
  assert.deepEqual(collected.attachments,[expected]);
  assert.equal(collected.attachmentVersion,gobAttachmentVersion);
  const requester = {query:async () => ({total:1,list:[account]}), record:async () => source};
  assert.deepEqual((await createGobService({requester}).readRecordAttachments(company,'cnd-federal','cnd-1')).attachments,[expected]);
  for (const parts of [
    {downloadfileId:'id-sem-nome'}, {downloadfileName:'Nome sem ID.pdf'},
    {downloadfileId:'../externo',downloadfileName:'CND.pdf'},
    {downloadfileId:source.downloadfileId,downloadfileName:'../CND.pdf'},
    {downloadfileId:source.downloadfileId,downloadfileName:'a'.repeat(201)},
    {downloadfileId:source.downloadfileId,downloadfileName:'Empresa.pfx'},
    {downloadfileId:source.downloadfileId,downloadfileName:'   '},
    {outroDownloadId:source.downloadfileId,outroDownloadName:'Outro.pdf'},
  ]) assert.deepEqual(gobRecordAttachments(parts,'CndFederal').attachments,[]);
  assert.deepEqual(gobRecordAttachments(source,'Certificado').attachments,[]);
});

test('obrigações identificam recibo e arquivo transmitido por dois pares independentes de campos', () => {
  const entity = 'ObrigacoesAcessoriasReg';
  const recibo = {reciboFileId:'rec-12',reciboFileName:'Recibo de transmissão.pdf'};
  const arquivo = {arquivoTransmitidoId:'trans-12',arquivoTransmitidoName:'Declaração entregue.dec'};
  const emptyRecibo = {recibo:null,reciboFileId:null,reciboFileName:null};
  const emptyArquivo = {arquivoTransmitidoId:null,arquivoTransmitidoName:null};
  const get = (record, type = entity) => gobRecordAttachments({...parent,...record},type).attachments;
  const receipt = {id:recibo.reciboFileId,name:recibo.reciboFileName};
  const document = {id:arquivo.arquivoTransmitidoId,name:arquivo.arquivoTransmitidoName};
  assert.deepEqual(get({...emptyRecibo,...emptyArquivo}),[]);
  assert.deepEqual(get({...emptyRecibo,...arquivo}),[document]);
  assert.deepEqual(get({...emptyArquivo,...recibo}),[receipt]);
  assert.deepEqual(get({...recibo,...arquivo}),[receipt,document]);
  for (const invalid of [
    {recibo:'Número comum',reciboFileId:recibo.reciboFileId},
    {reciboFileId:{id:'foreign',entityType:'User'},reciboFileName:'Outro.pdf'},
    {arquivoTransmitidoId:'../estranho',arquivoTransmitidoName:'Declaração.dec'},
    {arquivoTransmitidoId:'trans-12',arquivoTransmitidoName:'Emitente.pfx'},
    {arquivoTransmitidoId:'trans-12',arquivoTransmitidoName:'Programa.exe'},
    {arquivoTransmitidoId:'trans-12',arquivoTransmitidoName:null},
  ]) assert.deepEqual(get(invalid),[]);
  assert.deepEqual(get({...recibo,...arquivo},'CndFederal'),[]);
});

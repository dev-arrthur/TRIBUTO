import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/api/validation.mjs';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';

const id = '7477b7d6-0800-4a76-a834-7be315b183ea';
const cnpj = '11222333000181';
const admin = {_id:'admin',role:'admin',active:true};

function fixture(overrides = {}) {
  const client = {id,type:'pj',active:true,cnpj,document:cnpj,notesProvider:'questor',...overrides};
  const calls = [];
  const router = createClientAdminRouter({
    clients:{get:async key=> key===id ? client : null},
    questor:{requestSync: async (company, source, user, options) => {
      assert.equal(company.id, id); assert.equal(user._id, 'admin'); assert.equal(options.reportState, true);
      calls.push(source);
      if (source==='CTE') throw new ApiError(409,'QUESTOR_NOT_ASSIGNED','Modelo sem vínculo.');
      return {state:source === 'NFE' ? 'in_progress' : 'requested',expiresAt:'2026-12-02T20:00:00Z'};
    }},
    gobCollection:{request:async (company, {reason,actorId}) => {
      assert.equal(company.id, id); assert.equal(reason, 'manual'); assert.equal(actorId, 'admin');
      calls.push('GOB'); return {queued:true};
    }},
    adnCollection:{request:async (company, actorId, options) => {
      assert.equal(company.id,id); assert.equal(actorId,'admin'); assert.equal(options.requireSchedule,true);
      calls.push('ADN'); return {queued:false};
    }},
  });
  async function run(user=admin, method='POST', body={}) {
    const route='/clients/'+id+'/fiscal-sync';
    return router.handleHttp({user,route,req:{method,url:route}, logger:console,readBody:async()=>body,
      requireAdmin: actor=>{if(actor.role!=='admin')throw new ApiError(403,'FORBIDDEN','Sem permissão.');},
      send:(_res, code, payload)=>{assert.equal(code,200);return payload;}});
  }
  return {run,calls};
}

test('a consulta geral da empresa registra os modelos possíveis e discrimina pedidos em curso e falhas individuais', async () => {
  const {run,calls} = fixture();
  const result = await run();
  assert.deepEqual(calls,['NFE','NFCE','CTE','NFSE','GOB']);
  assert.deepEqual(result.items.map(({state})=>state), ['in_progress','requested','unavailable','requested','requested']);
  assert.equal(result.items[2].message, 'Modelo sem vínculo.');
});

test('a empresa que usa ADN reusa a fila de NFS-e e respeita GOB desabilitado e modelos locais', async () => {
  const {run,calls} = fixture({notesProvider:'legacy',serviceInvoiceSchedule:{period:'night',time:'22:00'},
    gobSchedule:{enabled:false,frequency:'daily',time:'06:00',onOpen:false}});
  const result = await run();
  assert.deepEqual(calls,['ADN']);
  assert.deepEqual(result.items.map(({state})=>state),['unavailable','unavailable','unavailable','in_progress','unavailable']);
});

test('a consulta geral ignora NFS-e com programação ausente ou desativada', async () => {
  for (const serviceInvoiceSchedule of [null, {period:'disabled',time:null}]) {
    const {run,calls} = fixture({notesProvider:'legacy',serviceInvoiceSchedule});
    const result = await run();
    assert.deepEqual(calls,['GOB']);
    assert.equal(result.items.find(({source})=>source==='NFSE').state,'unavailable');
  }
});

test('origem por pasta informa a programação de cada modelo sem registrar consulta', async () => {
  const {run,calls} = fixture({notesProvider:'legacy',invoiceSchedule:{period:'night',time:'22:00'},
    consumerSchedule:{period:'disabled'}, gobSchedule:{enabled:false}});
  const {items} = await run();
  assert.deepEqual(calls,[]);
  assert.match(items.find(row=>row.source==='NFE').message,/arquivos exportados/);
  assert.match(items.find(row=>row.source==='NFCE').message,/desativada/);
  assert.match(items.find(row=>row.source==='CTE').message,/arquivos exportados/);
});

test('a ação administrativa respeita visibilidade, empresa ativa, método e corpo sem substituição de CNPJ', async () => {
  const {run,calls} = fixture();
  await assert.rejects(run({...admin,role:'member'}),{status:403});
  await assert.rejects(run({...admin,hiddenCompanyIds:[id]}),{status:404});
  await assert.rejects(run({...admin,hiddenCompanyCnpjs:[cnpj]}),{status:404});
  await assert.rejects(run(admin,'GET'),{status:405});
  await assert.rejects(run(admin,'POST',{cnpj:'99999999000100'}),{status:400});
  await assert.rejects(fixture({active:false}).run(),{status:409});
  assert.deepEqual(calls,[]);
});

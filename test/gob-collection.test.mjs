import test from 'node:test';
import assert from 'node:assert/strict';
import { GobCollectionService, nextGobRun, startGobCollection } from '../src/integrations/gob-collection.mjs';
import { createGobService } from '../src/integrations/gob-service.mjs';
import { createGobClient } from '../src/integrations/gob-client.mjs';
import { createGobRouter } from '../src/integrations/gob-routes.mjs';
import { ApiError } from '../src/api/validation.mjs';
import { gobPanel } from '../src/integrations/gob-catalog.mjs';

const document = '11222333000181';
const company = { id: 'c694f747-2c95-403c-8c38-109a12d23886', name: 'Empresa local', document, cnpj: document, active: true };
const account = { id: 'gob-account', name: 'Empresa local', sicCode: document };
const now = new Date('2026-12-01T12:00:00Z');
const dto = id => ({ id, entity: 'CndFederal', fields: [{ label: 'Nome', value: id }], attachments: [] });

class MemoryStore {
  constructor() { this.job = { clientId: company.id, document, progress: {}, token: 'lease', failures: 0 }; this.state = 'queued'; this.sections = new Map(); this.staged = new Map(); this.finishes = []; }
  async initialize() {}
  async claim() { return ['queued', 'waiting', 'failed'].includes(this.state) ? (this.state = 'running', { ...this.job, progress: { ...this.job.progress } }) : null; }
  async stagePage(_job, entity, page) {
    const key = entity + '/' + page.generation;
    const rows = this.staged.get(key) || [];
    rows.splice(page.offset, page.records.length, ...page.records);
    this.staged.set(key, rows);
    return true;
  }
  async completeSection(job, entity, page) {
    const rows = this.staged.get(entity + '/' + page.generation) || [];
    if (rows.length !== page.total || new Set(rows.map(record => record.id)).size !== page.total) throw new ApiError(502, 'GOB_COLLECTION_INCOMPLETE', 'Página incompleta.');
    this.sections.set(entity, { records: rows, total: page.total, queriedAt: page.queriedAt, accountId: page.accountId, complete: true });
    return true;
  }
  async heartbeat(_job, progress, delay) { this.job.progress = { ...progress }; this.delay = delay; this.state = delay ? 'waiting' : 'running'; return true; }
  async finish(_job, options) { this.state = options.state; this.finishes.push(options); return true; }
  async failSection(_job, entity, errorCode) { this.sections.set(entity, { ...this.sections.get(entity), errorCode }); return true; }
  async status() { return { status: this.state, progress: this.job.progress, sections: [...this.sections].map(([entity, section]) => ({ entity, ...section })), link: { document, accountId: account.id, verified: true } }; }
  async enqueue(_client, options) { this.requested = options; return { queued: true }; }
}
function fixture(query, entities = ['CndFederal'], store = new MemoryStore()) {
  const service = createGobService({ requester: { configured: true, query: async (entity, ...args) => entity === 'Account' ? { total: 1, list: [account] } : query(entity, ...args) }, clock: () => now });
  const collection = new GobCollectionService({ clients: { get: async () => company }, service: { ...service, plan: entities.map(entity => ({ entity, label: entity })) }, store, clock: () => now });
  return { collection, store };
}
async function drain(collection, store) { for (let i = 0; i < 20 && !['completed', 'partial'].includes(store.state); i++) await collection.processOne(); }

test('coleta percorre todas as páginas e publica uma geração completa vinculada ao CNPJ', async () => {
  const offsets = [];
  const { collection, store } = fixture(async (_entity, params) => {
    offsets.push(params.offset);
    assert.equal(params.maxSize, 100);
    assert.deepEqual(params.where, [{ type: 'equals', attribute: 'accountId', value: account.id }]);
    return { total: 205, list: Array.from({ length: Math.min(100, 205 - params.offset) }, (_, index) => ({ id: 'record-' + (params.offset + index), accountId: account.id, name: 'Certidão' })) };
  });
  await drain(collection, store);
  assert.equal(store.state, 'completed');
  assert.deepEqual(offsets, [0, 100, 200]);
  assert.equal(store.sections.get('CndFederal').records.length, 205);
  assert.equal(store.job.progress.recordsCollected, 205);
  assert.equal((await collection.status(company)).link.document, document);
});

test('falha posterior mantém a última coleta completa e continua as outras áreas', async () => {
  const store = new MemoryStore();
  store.sections.set('CndFederal', { records: [dto('anterior')], total: 1, complete: true });
  const { collection } = fixture(async (entity, params) => {
    if (entity === 'CndEstadual') return { total: 0, list: [] };
    if (params.offset) throw new ApiError(502, 'GOB_UNAVAILABLE', 'Falha segura.');
    return { total: 101, list: Array.from({ length: 100 }, (_, index) => ({ id: 'new-' + index, accountId: account.id })) };
  }, ['CndFederal', 'CndEstadual'], store);
  await drain(collection, store);
  assert.equal(store.state, 'partial');
  assert.equal(store.sections.get('CndFederal').records[0].id, 'anterior');
  assert.equal(store.sections.get('CndFederal').errorCode, 'GOB_UNAVAILABLE');
  assert.equal(store.sections.get('CndEstadual').total, 0);
  assert.equal((await collection.status(company)).sections[0].status, 'stale');
});

test('coleta não confirma página vazia antecipada nem total alterado', async () => {
  for (const changed of [false, true]) {
    const { collection, store } = fixture(async (_entity, params) => params.offset
      ? { total: changed ? 102 : 101, list: changed ? [{ id: 'tail', accountId: account.id }] : [] }
      : { total: 101, list: Array.from({ length: 100 }, (_, index) => ({ id: 'record-' + index, accountId: account.id })) });
    await drain(collection, store);
    assert.equal(store.state, 'partial');
    assert.equal(store.sections.get('CndFederal').complete, undefined);
    assert.equal(store.sections.get('CndFederal').errorCode, 'GOB_INCOMPLETE_PAGE');
  }
});

test('coleta rejeita registros de outro Account antes de persistir', async () => {
  const { collection, store } = fixture(async () => ({ total: 1, list: [{ id: 'foreign', accountId: 'other-account' }] }));
  await drain(collection, store);
  assert.equal(store.staged.size, 0);
  assert.equal(store.sections.get('CndFederal').errorCode, 'GOB_SCOPE_UNVERIFIED');
  assert.equal(store.state, 'partial');
});

test('interrupção cancela transporte pendente sem aguardar timeout nem expor chave', async () => {
  const controller = new AbortController();
  const client = createGobClient({ apiKey: 'test-only-private-key', fetchImpl: async () => new Promise(() => {}), timeoutMs: 10_000 });
  const pending = client.query('Account', { maxSize: 1 }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, error => error.code === 'GOB_ABORTED' && !error.message.includes('private-key'));
});

test('cadência diária usa Brasília e intervalos usam duração exata', () => {
  assert.equal(nextGobRun({ enabled: true, frequency: 'daily', time: '06:00', onOpen: true }, new Date('2026-12-01T08:59:00Z')).toISOString(), '2026-12-01T09:00:00.000Z');
  assert.equal(nextGobRun({ enabled: true, frequency: 'daily', time: '06:00', onOpen: true }, new Date('2026-12-01T09:00:00Z')).toISOString(), '2026-12-02T09:00:00.000Z');
  assert.equal(nextGobRun({ enabled: true, frequency: '6h', time: null, onOpen: true }, now).toISOString(), '2026-12-01T18:00:00.000Z');
  assert.equal(nextGobRun({ enabled: false, frequency: 'daily', time: '06:00', onOpen: true }, now), null);
});

test('snapshot salvo mantém catálogo, data de coleta e vínculo ao cadastro local', async () => {
  const { collection, store } = fixture(async () => ({ total: 0, list: [] }), ['Account']);
  store.read = async () => ({ records: [], total: 0, page: 1, queriedAt: now.toISOString(), complete: true, link: { document, accountId: account.id, verified: true } });
  const read = await collection.read(company, gobPanel('overview'), { page: 1, limit: 25 });
  assert.equal(read.cached, true);
  assert.equal(read.collectedAt, now.toISOString());
  assert.equal(read.company.id, company.id);
  assert.equal(read.link.verified, true);
  assert.ok(read.catalog.some(panel => panel.id === 'cnd-federal'));
});

test('coleta manual requer edição fiscal e abertura respeita autorização da empresa', async () => {
  const reader = { _id: 'reader', role: 'member', active: true, companyCnpjs: [document], moduleGrants: { fiscal: 'view' } };
  const calls = [];
  const collection = { request: async (_client, input) => calls.push(input), status: async () => ({ status: 'queued' }) };
  const router = createGobRouter({ clients: { get: async () => company }, requester: { configured: true }, collection });
  const call = (user, reason) => router({ req: { method: 'POST', url: '/fiscal/gob/companies/' + company.id + '/collect' }, route: '/fiscal/gob/companies/' + company.id + '/collect', user, res: {}, readBody: async () => ({ reason }), send: (_res, status, data) => ({ status, data }) });
  await assert.rejects(call(reader, 'manual'), { status: 403 });
  assert.equal((await call(reader, 'open')).status, 202);
  await assert.rejects(call({ ...reader, hiddenCompanyIds: [company.id] }, 'open'), { status: 404 });
  assert.equal((await call({ ...reader, moduleGrants: { fiscal: 'edit' } }, 'manual')).data.canCollect, true);
  assert.deepEqual(calls.map(input => input.reason), ['open', 'manual']);
});

test('falha no UPDATE final conserva o cursor terminal e permite confirmar na próxima tentativa', async () => {
  const { collection, store } = fixture(async () => ({ total: 0, list: [] }));
  store.job.progress = { sectionIndex: 1, offset: 0, failures: 0, recordsCollected: 749 };
  const finish = store.finish.bind(store);
  store.finish = async () => { throw Object.assign(new Error('sqlMessage com dados privados'), { code: 'ER_WRONG_ARGUMENTS' }); };
  await assert.rejects(collection.processOne(), error => error.code === 'ER_WRONG_ARGUMENTS' && error.collectionPhase === 'finish' && !error.message.includes('privados'));
  assert.equal(store.job.progress.sectionIndex, 1);
  assert.equal(store.job.progress.recordsCollected, 749);
  assert.equal(store.job.progress.failures, 0);
  store.finish = finish;
  await collection.processOne();
  assert.equal(store.state, 'completed');
});

test('diagnóstico da fila contém somente código e fase permitidos', async () => {
  let record, observed;
  const reported = new Promise(resolve => { observed = resolve; });
  const collection = {
    schedule: async () => { throw Object.assign(new Error('corpo com token-secreto'), { code: 'ER_WRONG_ARGUMENTS', sql: 'UPDATE segredo', values: ['token-secreto'] }); },
    processOne: async () => false, stop() {},
  };
  const stop = startGobCollection(collection, { error: (...args) => { record = args; observed(); } });
  await reported;
  await stop();
  assert.deepEqual(record, ['Falha ao acessar a fila de coleta GOB.', { code: 'ER_WRONG_ARGUMENTS', phase: 'schedule' }]);
  assert.doesNotMatch(JSON.stringify(record), /token-secreto|UPDATE segredo/);
});

function scanFixture({ ids, detail, entities = ['Account','CndFederal','Certificado'] }) {
  const store = new MemoryStore();
  store.job.reason = 'documents';
  const offsets = [], controls = [];
  let current = account;
  const service = createGobService({ clock: () => now, requester: {
    configured: true,
    query: async (entity, {offset, maxSize}) => {
      if (entity === 'Account') return {total:1,list:[current]};
      assert.equal(maxSize,4);
      offsets.push([entity,current.id,offset]);
      const all = ids(entity,current.id);
      return {total:all.length,list:all.slice(offset,offset+maxSize).map(id => ({id, accountId:current.id}))};
    },
    record: async (entity,id) => ({id,accountId:current.id,...(await detail(entity,id))}),
  }});
  store.controlScan = async (_client, action, actor) => { controls.push([action,actor]); return {state:action}; };
  const collection = new GobCollectionService({clients:{get:async()=>company},service:{...service,plan:entities.map(entity=>({entity,label:entity}))},store,clock:()=>now});
  return {collection, store, offsets, controls, remap: id => { current={...account,id}; }};
}

test('a varredura retoma a página seguinte e registra detalhes, anexos e falhas por entidade', async () => {
  const {collection,store,offsets} = scanFixture({
    ids:entity=> entity === 'CndFederal' ? ['a','b','c','d','e'] : [],
    detail:async (_entity,id)=>{
      if (id==='d') throw new ApiError(404,'GOB_ATTACHMENT_NOT_FOUND','Registro indisponível.');
      return {arquivoId:'arquivo-'+id,arquivoName:id+'.pdf'};
    },
    entities: ['Account','CndFederal','Certificado','CndEstadual'],
  });
  await collection.processOne();
  assert.equal(store.job.progress.offset,4);
  assert.deepEqual(store.job.progress.scanSections.CndFederal,{ status:'reading',records:4,detailChecks:4,attachments:3,
    unverifiedRecords:1,errorCode:'GOB_ATTACHMENT_NOT_FOUND' });
  await drain(collection,store);
  assert.deepEqual(offsets,[['CndFederal',account.id,0],['CndFederal',account.id,4],['CndEstadual',account.id,0]]);
  const result=store.job.progress;
  assert.equal(store.state,'partial');
  assert.deepEqual([result.recordsCollected,result.detailChecks,result.attachments,result.unverifiedRecords,result.failures],[5,5,4,1,1]);
  assert.equal(result.scanSections.CndFederal.status,'partial');
  assert.equal(result.scanSections.CndEstadual.status,'completed');
  assert.equal(store.sections.get('CndFederal').records[3].scanDetailIncomplete,true);
  assert.equal(result.scanSections.Account,undefined);
});

test('limite da origem preserva o cursor da varredura para repetir a página sem contar duas vezes', async () => {
  let blocked=true;
  const {collection,store,offsets}=scanFixture({ids:()=>['a','b','c','d','e'],detail:async (_entity,id)=>{
    if (blocked && id==='e') throw new ApiError(503,'GOB_RATE_LIMITED','Aguarde.');
    return {};
  }});
  await collection.processOne();
  await collection.processOne();
  assert.equal(store.state,'failed');
  assert.equal(store.finishes.at(-1).errorCode,'GOB_RATE_LIMITED');
  assert.equal(store.job.progress.offset,4);
  assert.equal(store.job.progress.detailChecks,4);
  blocked=false;
  await drain(collection,store);
  assert.equal(store.job.progress.detailChecks,5);
  assert.equal(store.state,'completed');
  assert.deepEqual(offsets.map(row=>row[2]),[0,4,4]);
});

test('troca de cadastro antes da conclusão reinicia todas as áreas e seus contadores', async () => {
  const {collection,store,offsets,remap}=scanFixture({ids:(_entity,acct)=>acct===account.id?['antiga']:['nova1','nova2'],detail:async()=>({})});
  await collection.processOne();
  assert.equal(store.job.progress.sectionIndex,1);
  assert.equal(store.job.progress.recordsCollected,1);
  remap('outro-cadastro');
  await drain(collection,store);
  assert.equal(store.state,'completed');
  assert.deepEqual(offsets.map(row=>row.slice(1)),[[account.id,0],['outro-cadastro',0]]);
  assert.deepEqual(store.sections.get('CndFederal').records.map(r=>r.id),['nova1','nova2']);
  assert.equal(store.job.progress.recordsCollected,2);
  assert.equal(store.job.progress.detailChecks,2);
});

test('controle da varredura valida configuração, documento e ação', async () => {
  const {collection,controls}=scanFixture({ids:()=>[],detail:async()=>({})});
  await assert.rejects(collection.controlScan({...company,active:false},'start','rh'),{code:'GOB_COLLECTION_DOCUMENT'});
  await assert.rejects(collection.controlScan(company,'inválida','rh'),{status:400});
  for (const action of ['start','pause','resume']) await collection.controlScan(company,action,'responsavel');
  collection.service={...collection.service,configured:false};
  await assert.rejects(collection.controlScan(company,'start','rh'),{code:'GOB_NOT_CONFIGURED'});
  assert.deepEqual(controls,[['start','responsavel'],['pause','responsavel'],['resume','responsavel']]);
});

test('uma área sem permissão na varredura preserva seu histórico e permite verificar as demais', async () => {
  const {collection,store}=scanFixture({ids:()=>['registro'],detail:async entity=>{
    if (entity==='CndFederal') throw new ApiError(502,'GOB_ACCESS_DENIED','Sem acesso à área.');
    return {};
  },entities:['CndFederal','CndEstadual']});
  store.sections.set('CndFederal',{records:[dto('anterior')],total:1,complete:true});
  await collection.processOne();
  assert.equal(store.delay,61_000);
  await drain(collection,store);
  assert.equal(store.state,'partial');
  assert.equal(store.sections.get('CndFederal').records[0].id,'anterior');
  assert.equal(store.job.progress.scanSections.CndFederal.status,'failed');
  assert.equal(store.job.progress.scanSections.CndFederal.errorCode,'GOB_ACCESS_DENIED');
  assert.equal(store.job.progress.scanSections.CndEstadual.status,'completed');
  assert.equal(store.job.progress.failures,1);
});

test('o bloqueio temporário provocado por outra consulta preserva a área e seu cursor', async () => {
  let cooldown=true;
  const {collection,store}=scanFixture({ids:()=>['registro'],detail:async()=>{
    if (cooldown) throw Object.assign(new ApiError(502,'GOB_ACCESS_DENIED','Aguarde.'),{retryAfterMs:12_000});
    return {};
  }});
  await collection.processOne();
  assert.equal(store.delay,13_000);
  assert.equal(store.job.progress.sectionIndex,0);
  assert.equal(store.job.progress.failures,0);
  assert.equal(store.sections.size,0);
  cooldown=false;
  await drain(collection,store);
  assert.equal(store.state,'completed');
});

test('a busca de anexos consulta certidões e guias antes de grandes coleções de obrigações', () => {
  const entities=['Account','ObrigacoesAcessoriasReg','SituacaoFiscalFederal','CrfFgts','CndEstadual','CDctfwebGuia','CndTrabalhista','CndFederal','Certificado'];
  const {collection}=scanFixture({ids:()=>[],detail:async()=>({}),entities});
  assert.deepEqual(collection.documentPlan.map(step=>step.entity),['CndFederal','CndEstadual','CndTrabalhista','CrfFgts','CDctfwebGuia','ObrigacoesAcessoriasReg','SituacaoFiscalFederal']);
  assert.deepEqual(collection.service.plan.map(step=>step.entity),entities);
});

test('pausar na mesma instância interrompe a consulta em andamento e mantém o último checkpoint', async () => {
  const {collection,store}=scanFixture({ids:()=>['registro'],detail:async()=>({})});
  let started;
  const reading=new Promise(resolve=>{started=resolve;});
  collection.service={...collection.service,readRecordForAccount:async (_client,_entity,_id,_account,{signal})=>{
    started();
    return new Promise((_ok,fail)=>signal.addEventListener('abort',()=>fail(new ApiError(499,'GOB_ABORTED','Interrompido.')),{once:true}));
  }};
  store.controlScan=async()=>{store.state='paused';};
  const heartbeat=store.heartbeat.bind(store);
  store.heartbeat=async (...args)=>store.state==='paused' ? false : heartbeat(...args);
  const run=collection.processOne();
  await reading;
  await collection.controlScan(company,'pause','responsavel');
  await run;
  assert.equal(store.state,'paused');
  assert.equal(store.job.progress.offset,0);
  assert.equal(store.staged.size,0);
});

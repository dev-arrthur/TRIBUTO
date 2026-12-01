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
  async heartbeat(_job, progress) { this.job.progress = { ...progress }; this.state = 'waiting'; return true; }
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

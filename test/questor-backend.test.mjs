import test from 'node:test';
import assert from 'node:assert/strict';
import { QuestorStore } from '../src/integrations/questor-store.mjs';
import { createQuestorAgentRouter, createQuestorPlatformRouter } from '../src/integrations/questor-routes.mjs';
import { questorDocumentKey, questorDocumentPresentation, validateQuestorBatch, validateQuestorDocument } from '../src/integrations/questor-validation.mjs';

const cnpj = '11222333000181';
const other = '11222333000262';
const company = { id: 'c694f747-2c95-403c-8c38-109a12d23886', cnpj, document: cnpj, name: 'Empresa de teste', active: true, notesProvider: 'questor', invoiceSchedule: { period: 'day', time: '06:00' } };
const provider = 'desktop';
const key = '312612' + cnpj + '55' + '0'.repeat(22);
const issued = (changes = {}) => ({ integrationRecordId: key, documentKey: key, number: '101', issuedAt: '2026-12-01T09:00:00-03:00', competence: '2026-12',
  providerCnpj: cnpj, recipientCnpj: null, amountCents: 12345, status: 'active', municipalityCode: '3106200', eventType: 'issued', ...changes });
const batch = (changes = {}) => ({ batchId: 'questor_batch_001', companyCnpj: cnpj, source: 'NFE', provider, cursorBefore: null, cursorAfter: 'cursor-1',
  observedAt: '2026-12-01T13:00:00.000Z', complete: false, documents: [issued()], ...changes });

test('Questor valida somente metadados e mantém CPF/CNPJ, modelo e valor comprovados', () => {
  const normalized = validateQuestorBatch(batch());
  assert.equal(normalized.documents[0].issuedAt, '2026-12-01T12:00:00.000Z');
  assert.equal(Object.hasOwn(normalized.documents[0], 'nsu'), false);
  for (const malformed of [batch({ xml: 'segredo' }), batch({ documents: [issued({ xml: '<nota/>' })] }),
    batch({ documents: [issued({ providerCnpj: other })] }), batch({ source: 'NFCE' }),
    batch({ documents: [issued({ providerCnpj: other, recipientCnpj: cnpj })] }),
    batch({ documents: [issued({ amountCents: 1.2 })] }), batch({ documents: [issued({ issuedAt: '2026-02-30T10:00:00Z' })] })]) {
    assert.throws(() => validateQuestorBatch(malformed), { code: 'INVALID_QUESTOR_INPUT' });
  }
  assert.throws(() => validateQuestorBatch(batch({ documents: [issued(), issued()] })), { code: 'INVALID_QUESTOR_INPUT' });
  assert.throws(() => validateQuestorBatch(batch({ cursorAfter: 'x'.repeat(4097) })), { code: 'INVALID_QUESTOR_INPUT' });
  assert.throws(() => validateQuestorBatch(batch({ cursorBefore: 'cursor-1' })), { code: 'INVALID_QUESTOR_INPUT' });
  assert.equal(validateQuestorBatch(batch({ documents: [], complete: true })).documents.length, 0);
});

test('NFS-e municipal conserva a referência real da origem sem inventar uma chave fiscal nacional', () => {
  const municipal = validateQuestorDocument(issued({ documentKey: null, providerDocumentId: 'codigo-real-da-origem' }), { companyCnpj: cnpj, source: 'NFSE', provider });
  const reference = questorDocumentKey(municipal, { companyCnpj: cnpj, source: 'NFSE', provider });
  assert.match(reference, /^QNFSE_[a-f\d]{64}$/);
  assert.notEqual(reference, questorDocumentKey(municipal, { companyCnpj: other, source: 'NFSE', provider }));
  assert.notEqual(reference, questorDocumentKey(municipal, { companyCnpj: cnpj, source: 'NFSE', provider: 'zen' }));
  assert.deepEqual(questorDocumentPresentation({ documentKey: reference, number: '101' }), { documentKey: null, localReference: reference, nationalKeyAvailable: false, number: '101' });
  assert.throws(() => validateQuestorDocument(issued({ documentKey: null }), { companyCnpj: cnpj, source: 'NFSE', provider }), { code: 'INVALID_QUESTOR_INPUT' });
});

class Database {
  constructor() {
    this.client = { ...company };
    this.agent = { id: 'agent-questor', active: 1, assignments: [{ companyCnpj: cnpj, source: 'NFE' }, { companyCnpj: cnpj, source: 'NFSE' }] };
    this.cursors = new Map(); this.receipts = new Map(); this.documents = new Map(); this.provenance = new Map(); this.events = new Map();
    this.now = new Date('2026-12-01T13:01:00Z'); this.serial = Promise.resolve(); this.queries = [];
    this.pool = { query: async sql => { this.queries.push(sql); return []; }, execute: (sql, params) => this.execute(sql, params) };
    this.clients = { get: async value => [this.client.cnpj, this.client.id].includes(value) ? { ...this.client } : null,
      find: async (_connection, value, byId, lock) => { assert.equal(byId, false); assert.equal(lock, true); return value === cnpj ? { ...this.client } : null; } };
    this.store = new QuestorStore({ platformStore: this, clients: this.clients, clock: () => this.now });
  }
  async transaction(callback) {
    const previous = this.serial; let release; this.serial = new Promise(resolve => { release = resolve; }); await previous;
    const backup = structuredClone({ cursors: this.cursors, receipts: this.receipts, documents: this.documents, provenance: this.provenance, events: this.events });
    try { return await callback({ execute: (sql, params) => this.execute(sql, params) }); }
    catch (error) { Object.assign(this, backup); throw error; }
    finally { release(); }
  }
  async execute(raw, params = []) {
    const sql = raw.replace(/\s+/g, ' ').trim();
    assert.equal((sql.match(/\?/g) || []).length, params.length, 'SQL bind count: ' + sql);
    this.queries.push(sql);
    const ok = [{ affectedRows: 1 }];
    if (this.failAfterDocuments && sql.startsWith('UPDATE platform_questor_cursors')) { this.failAfterDocuments = false; throw Object.assign(new Error('falha simulada'), { code: 'ER_LOCK_DEADLOCK' }); }
    if (sql.startsWith('SELECT id,active,assignments FROM platform_agents')) return [params[0] === this.agent.id ? [{ ...this.agent }] : []];
    if (sql.startsWith('SELECT digest,cursor_after FROM platform_questor_receipts')) {
      const found = this.receipts.get(params.join(':')); return [found ? [{ ...found }] : []];
    }
    if (sql.startsWith('INSERT INTO platform_questor_cursors')) {
      const key = params.slice(0, 3).join(':'); this.cursors.set(key, this.cursors.get(key) || { company_cnpj: params[0], provider: params[1], source: params[2], client_id: params[3], cursor_value: null, sequence_number: '0' }); return ok;
    }
    if (sql.startsWith('SELECT * FROM platform_questor_cursors') || sql.startsWith('SELECT cursor_value,observed_at,completed_at')) {
      const found = this.cursors.get(params.slice(0, 3).join(':')); return [found ? [{ ...found }] : []];
    }
    if (sql.startsWith('SELECT company_cnpj,source,client_id,cursor_value,observed_at,completed_at')) {
      return [[...this.cursors.values()].filter(row => row.provider === params[0] && params.slice(1).includes(row.company_cnpj))];
    }
    if (sql.startsWith('INSERT INTO documents')) {
      const [id, company_cnpj, source, document_key, number, issued_at, competence, provider_cnpj, recipient_cnpj, intermediary_cnpj, amount_cents, status, municipality_code, event_type, metadata_sha256, received_at, updated_at] = params;
      const prior = this.documents.get(id);
      const current = { id, company_cnpj, source, document_key, first_nsu: '0', last_nsu: '0', number, issued_at, competence, provider_cnpj, recipient_cnpj, intermediary_cnpj, amount_cents, status, municipality_code, event_type, metadata_sha256, received_at, updated_at };
      if (prior) {
        for (const name of ['number', 'issued_at', 'competence', 'provider_cnpj', 'recipient_cnpj', 'intermediary_cnpj', 'amount_cents', 'municipality_code']) current[name] ??= prior[name];
        current.first_nsu = prior.first_nsu; current.last_nsu = prior.last_nsu;
        if (status === 'unknown' || (['cancelled', 'substituted'].includes(prior.status) && status === 'active')) { current.status = prior.status; current.event_type = prior.event_type; }
      }
      this.documents.set(id, current); return ok;
    }
    if (sql.startsWith('SELECT issued_at,provider_cnpj,recipient_cnpj,intermediary_cnpj FROM documents')) {
      const row = [...this.documents.values()].find(row => row.company_cnpj === params[0] && row.source === params[1] && row.document_key === params[2]); return [row ? [{ ...row }] : []];
    }
    if (sql.startsWith('INSERT INTO platform_questor_documents')) {
      const [company_cnpj, source, document_key, provider, client_id, provider_document_id, municipal_reference, metadata_sha256, observed_at, received_at] = params;
      this.provenance.set(params.slice(0, 4).join(':'), { company_cnpj, source, document_key, provider, client_id, provider_document_id, municipal_reference, metadata_sha256, observed_at, received_at }); return ok;
    }
    if (sql.startsWith('INSERT INTO platform_questor_events')) { this.events.set(params.slice(1, 7).join(':'), params); return ok; }
    if (sql.startsWith('UPDATE platform_questor_cursors')) {
      const complete = sql.includes('completed_at=?'), offset = complete ? 5 : 4;
      const current = this.cursors.get(params.slice(offset, offset + 3).join(':'));
      Object.assign(current, { cursor_value: params[0], sequence_number: params[1], observed_at: params[2], received_at: params[3], ...(complete ? { completed_at: params[4] } : {}) }); return ok;
    }
    if (sql.startsWith('INSERT INTO platform_questor_receipts')) {
      const [agent_id, batch_id, client_id, company_cnpj, provider, source, digest, cursor_after, document_count, sequence_number, observed_at, received_at, complete] = params;
      this.receipts.set([agent_id, batch_id].join(':'), { agent_id, batch_id, client_id, company_cnpj, provider, source, digest, cursor_after, document_count, sequence_number, observed_at, received_at, complete }); return ok;
    }
    if (sql.startsWith('SELECT source,document_key,provider,provider_document_id')) return [[...this.provenance.values()].filter(row => row.company_cnpj === params[0] && params.slice(1).includes(row.document_key))];
    if (sql.startsWith('SELECT provider,source,sequence_number')) return [[...this.cursors.values()].filter(row => row.company_cnpj === params[0] && row.client_id === params[1])];
    if (sql.startsWith('SELECT provider,source,COUNT')) return [[...this.provenance.values()].map(row => ({ ...row, total: 1 }))];
    assert.fail('Unhandled SQL: ' + sql);
  }
}

test('Questor confirma lote e cursor juntos; ACK perdido e reenvio não duplicam notas nem eventos', async () => {
  const db = new Database();
  const first = await db.store.commitBatch(db.agent.id, batch());
  assert.deepEqual(first, { existed: false, ok: true, batchId: 'questor_batch_001', cursor: 'cursor-1' });
  assert.equal(db.documents.size, 1); assert.equal(db.events.size, 1); assert.equal(db.cursors.get(cnpj + ':desktop:NFE').sequence_number, '1');
  const replay = await db.store.commitBatch(db.agent.id, batch());
  assert.equal(replay.existed, true); assert.equal(db.documents.size, 1); assert.equal(db.events.size, 1);
  await assert.rejects(db.store.commitBatch(db.agent.id, batch({ documents: [issued({ amountCents: 100 })] })), { code: 'QUESTOR_BATCH_CONFLICT' });
  await assert.rejects(db.store.commitBatch(db.agent.id, batch({ batchId: 'questor_batch_002' })), { code: 'QUESTOR_CURSOR_CONFLICT' });
  assert.equal(db.receipts.size, 1);
  await db.store.commitBatch(db.agent.id, batch({ batchId: 'questor_batch_002', cursorBefore: 'cursor-1', cursorAfter: 'cursor-2', complete: true, documents: [] }));
  assert.equal(db.receipts.size, 2); assert.ok(db.cursors.get(cnpj + ':desktop:NFE').completed_at);
  assert.equal(db.cursors.get(cnpj + ':desktop:NFE').sequence_number, '2');
});

test('recebimento revalida perfil ativo, origem selecionada e vínculos atuais do agente, inclusive em replay', async () => {
  const db = new Database();
  await db.store.commitBatch(db.agent.id, batch());
  db.agent.active = 0;
  await assert.rejects(db.store.commitBatch(db.agent.id, batch()), { code: 'QUESTOR_FORBIDDEN_SCOPE' });
  db.agent.active = 1; db.agent.assignments = [];
  await assert.rejects(db.store.commitBatch(db.agent.id, batch()), { code: 'QUESTOR_FORBIDDEN_SCOPE' });
  db.agent.assignments = [{ companyCnpj: cnpj, source: 'NFE' }]; db.client.notesProvider = 'legacy';
  await assert.rejects(db.store.commitBatch(db.agent.id, batch()), { code: 'QUESTOR_COMPANY_DISABLED' });
  db.client.notesProvider = 'questor'; db.client.active = false;
  await assert.rejects(db.store.commitBatch(db.agent.id, batch()), { code: 'QUESTOR_COMPANY_DISABLED' });
  assert.equal(db.receipts.size, 1);
});

test('a migração preserva histórico NSU e cancelamento; proveniência não apresenta sequência Questor como NSU', async () => {
  const db = new Database(), id = `${cnpj}:NFE:${key}`;
  db.documents.set(id, { id, first_nsu: '25', last_nsu: '30', status: 'cancelled', event_type: 'cancelled' });
  await db.store.commitBatch(db.agent.id, batch());
  assert.equal(db.documents.get(id).last_nsu, '30'); assert.equal(db.documents.get(id).status, 'cancelled');
  const decorated = await db.store.decorateDocuments(cnpj, [{ documentKey: key, source: 'NFE', nsu: '0' }]);
  assert.equal(decorated[0].nsu, null); assert.equal(decorated[0].integration, 'questor');
  assert.equal(decorated[0].integrations[0].provider, 'desktop');
  assert.equal((await db.store.status(company)).streams[0].totalDocuments, 1);
});

test('fontes Questor e modelo possuem cursores separados; programação e seleção controlam novos jobs', async () => {
  const db = new Database();
  await db.store.commitBatch(db.agent.id, batch());
  const assignedJobs = [{ id: 'job1', companyCnpj: cnpj, source: 'NFE', enabled: true, startNsu: '100', lastCommittedNsu: '200' }];
  const jobs = await db.store.jobs(db.agent, { assignedJobs, provider, clientSchedules: async () => new Map([[cnpj, { active: true, invoiceSchedule: { period: 'day', time: '06:00' } }]]) });
  assert.equal(jobs[0].cursor, 'cursor-1'); assert.equal(jobs[0].inCollectionWindow, true); assert.equal('lastCommittedNsu' in jobs[0], false);
  assert.equal((await db.store.jobs(db.agent, { assignedJobs, provider: 'zen' }))[0].cursor, null);
  db.client.notesProvider = 'legacy';
  assert.deepEqual(await db.store.jobs(db.agent, { assignedJobs, provider }), []);
});

test('jobs usa o cadastro e horários em lote e lê os cursores uma vez para todos os modelos autorizados', async () => {
  const db = new Database();
  db.clients.get = async () => { assert.fail('não deve consultar cada empresa quando o mapa contém sua identidade atual'); };
  const assignedJobs = ['NFE', 'NFSE'].map(source => ({ id: source, companyCnpj: cnpj, source, enabled: true }));
  const clientSchedules = async documents => {
    assert.deepEqual(documents, [cnpj]);
    return new Map([[cnpj, { ...company, serviceInvoiceSchedule: { period: 'day', time: '06:00' } }]]);
  };
  const jobs = await db.store.jobs(db.agent, { assignedJobs, provider, clientSchedules });
  assert.equal(jobs.length, 2);
  assert.equal(db.queries.filter(sql => sql.startsWith('SELECT company_cnpj,source,client_id,cursor_value')).length, 1);
  assert.deepEqual(await db.store.jobs(db.agent, { assignedJobs, provider, clientSchedules: async () => new Map() }), []);
});

test('evento de entrada exige nota comprovada e o lote aplica a emissão antes de seu cancelamento', async () => {
  const db = new Database(), foreignKey = '312612' + other + '55' + '0'.repeat(22);
  const cancellation = { integrationRecordId: 'cancel-' + foreignKey, documentKey: foreignKey, eventType: 'cancelled', status: 'cancelled' };
  await assert.rejects(db.store.commitBatch(db.agent.id, batch({ documents: [cancellation] })), { code: 'QUESTOR_EVENT_UNVERIFIED' });
  assert.equal(db.documents.size, 0); assert.equal(db.receipts.size, 0); assert.equal(db.cursors.size, 0);
  const invoice = issued({ integrationRecordId: foreignKey, documentKey: foreignKey, providerCnpj: other, recipientCnpj: cnpj });
  await db.store.commitBatch(db.agent.id, batch({ documents: [cancellation, invoice] }));
  const document = [...db.documents.values()][0];
  assert.equal(document.status, 'cancelled'); assert.equal(document.amount_cents, 12345); assert.equal(db.events.size, 2);
});

test('falha no checkpoint reverte notas, eventos e recibo; uma nova tentativa confirma o mesmo lote', async () => {
  const db = new Database(); db.failAfterDocuments = true;
  await assert.rejects(db.store.commitBatch(db.agent.id, batch()), { code: 'ER_LOCK_DEADLOCK' });
  assert.equal(db.documents.size, 0); assert.equal(db.events.size, 0); assert.equal(db.receipts.size, 0); assert.equal(db.cursors.size, 0);
  await db.store.commitBatch(db.agent.id, batch());
  assert.equal(db.documents.size, 1); assert.equal(db.receipts.size, 1);
});

test('status respeita leitura fiscal, carteira e restrição; jobs não aceita filtros ou provedor arbitrário', async () => {
  let calls = 0, response;
  const member = { active: true, role: 'member', moduleGrants: { fiscal: 'view' }, companyCnpjs: [cnpj] };
  const clients = { get: async () => company };
  const platform = createQuestorPlatformRouter({ clients, store: { status: async () => { calls++; return { state: 'awaiting_agent' }; } } });
  const route = '/fiscal/questor/companies/' + cnpj + '/status';
  const args = { req: { method: 'GET', url: route }, route, user: member, send: (_res, status, body) => { response = { status, body }; } };
  assert.equal(await platform(args), true); assert.equal(response.status, 200);
  await assert.rejects(platform({ ...args, user: { ...member, companyCnpjs: [] } }), { status: 404 });
  await assert.rejects(platform({ ...args, user: { ...member, role: 'admin', hiddenCompanyCnpjs: [cnpj] } }), { status: 404 });
  await assert.rejects(platform({ ...args, user: { ...member, moduleGrants: {} } }), { status: 403 });
  assert.equal(calls, 1);
  let selected;
  const agent = createQuestorAgentRouter({ store: { jobs: async (_agent, options) => { selected = options.assignedJobs; return []; } } });
  const agentRoute = '/v1/agent/questor/jobs';
  await assert.rejects(agent({ route: agentRoute, req: { method: 'GET', url: agentRoute + '?provider=desktop&url=http://other' }, agent: { id: 'x' } }), { code: 'INVALID_QUESTOR_PROVIDER' });
  assert.equal(await agent({ route: agentRoute, req: { method: 'GET', url: agentRoute + '?provider=desktop' }, agent: { id: 'x' }, send: (_res, status, body) => { response = { status, body }; } }), true);
  assert.deepEqual(response, { status: 200, body: { jobs: [] } });
  const scopes = [{ companyCnpj: cnpj, source: 'NFE' }, { companyCnpj: other, source: 'NFSE' }];
  for (const query of ['?provider=desktop&companyCnpj=' + cnpj, '?provider=desktop&source=NFE', '?provider=desktop&companyCnpj=' + cnpj + '&source=INVALID']) {
    await assert.rejects(agent({ route: agentRoute, req: { method: 'GET', url: agentRoute + query }, agent: { id: 'x' } }), { code: 'INVALID_QUESTOR_QUERY' });
  }
  await agent({ route: agentRoute, req: { method: 'GET', url: agentRoute + '?provider=desktop&companyCnpj=' + cnpj + '&source=NFE' }, agent: { id: 'x' }, assignedJobs: scopes, send: () => {} });
  assert.deepEqual(selected, [scopes[0]]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';
import { CTE_PARTIES } from '../src/api/cte-parties.mjs';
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
    if (sql.startsWith('SELECT a.id,a.active,a.assignments,') || sql.startsWith('SELECT a.active,a.assignments,')) {
      assert.match(sql, /platform_agent_profiles.*FOR UPDATE$/);
      return [params[0] === this.agent.id ? [{ profile:'desktop', ...this.agent }] : []];
    }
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
      const [id, company_cnpj, source, document_key, number, issued_at, competence, provider_cnpj, recipient_cnpj, intermediary_cnpj, amount_cents, status, municipality_code, event_type, metadata_sha256, received_at, updated_at, freight_payer_cnpj, sender_cnpj, dispatcher_cnpj, receiver_cnpj] = params;
      const prior = this.documents.get(id);
      const current = { id, company_cnpj, source, document_key, first_nsu: '0', last_nsu: '0', number, issued_at, competence, provider_cnpj, recipient_cnpj, intermediary_cnpj, amount_cents, status, municipality_code, event_type, metadata_sha256, received_at, updated_at, freight_payer_cnpj, sender_cnpj, dispatcher_cnpj, receiver_cnpj };
      if (prior) {
        for (const name of ['number', 'issued_at', 'competence', 'provider_cnpj', 'recipient_cnpj', 'intermediary_cnpj', 'amount_cents', 'municipality_code', ...CTE_PARTIES.map(({ column }) => column)]) current[name] ??= prior[name];
        current.first_nsu = prior.first_nsu; current.last_nsu = prior.last_nsu;
        if (status === 'unknown' || (['cancelled', 'substituted'].includes(prior.status) && status === 'active')) { current.status = prior.status; current.event_type = prior.event_type; }
      }
      this.documents.set(id, current); return ok;
    }
    if (sql.startsWith('SELECT issued_at,provider_cnpj,recipient_cnpj,intermediary_cnpj, freight_payer_cnpj,')) {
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
    if (sql.startsWith('SELECT a.id,a.assignments,h.server_time')) return [[]];
    if (sql.startsWith('SELECT r.company_cnpj,r.client_id,r.source,r.requested_at')) return [this.manualRequests || []];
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

test('ZEN antigo concilia os mesmos documentos sem compartilhar cursor, recibos ou origem com Desktop', async () => {
  const db = new Database(), zen = 'zen_legacy';
  await db.store.commitBatch(db.agent.id, batch());
  db.agent = {...db.agent, id:'agente-ZEN-antigo', profile:zen, installationProfile:zen};
  const data = batch({provider:zen,batchId:'zen_fiscal_001',cursorAfter:'periodo-2026',complete:true});
  const jobs = [{companyCnpj:cnpj,source:'NFE',enabled:true},{companyCnpj:other,source:'NFE',enabled:true},
    {companyCnpj:cnpj,source:'NFCE',enabled:true},{companyCnpj:cnpj,source:'ZEN_EMPRESA',enabled:true}];
  const snapshot = await db.store.jobs(db.agent,{assignedJobs:jobs,provider:zen});
  assert.equal(snapshot.length,1);
  assert.deepEqual([snapshot[0].provider,snapshot[0].source,snapshot[0].cursor,snapshot[0].inCollectionWindow], [zen,'NFE',null,true]);
  // The queue can confirm a page read during the day after the collection window closes.
  db.now = new Date('2026-12-01T23:00:00Z');
  assert.equal((await db.store.jobs(db.agent,{assignedJobs:jobs,provider:zen}))[0].inCollectionWindow,false);
  const ack = await db.store.commitBatch(db.agent.id,data,zen);
  assert.equal(ack.cursor,'periodo-2026');
  assert.equal((await db.store.commitBatch(db.agent.id,data,zen)).existed,true);
  assert.equal(db.documents.size,1);
  assert.deepEqual([...db.provenance.values()].map(row => row.provider).sort(), ['desktop',zen]);
  assert.equal(db.receipts.size,2);
  assert.equal(db.events.size,2);
  assert.equal(db.cursors.get(cnpj + ':desktop:NFE').cursor_value,'cursor-1');
  assert.equal(db.cursors.get(cnpj + ':zen_legacy:NFE').cursor_value,'periodo-2026');
  assert.deepEqual((await db.store.status(company)).streams.map(stream => stream.provider).sort(),['desktop',zen]);
  for (const credential of [undefined,'desktop','zen']) await assert.rejects(db.store.commitBatch(db.agent.id,data,credential),{code:'QUESTOR_PROFILE'});
  await assert.rejects(db.store.commitBatch(db.agent.id,{...data,provider:'desktop'},zen),{code:'QUESTOR_PROFILE'});
  await assert.rejects(db.store.jobs({...db.agent,installationProfile:'desktop'},{assignedJobs:jobs,provider:zen}),{code:'QUESTOR_PROFILE'});
  db.client.invoiceSchedule = {period:'disabled'};
  // An ACK may have been lost before an administrator disabled this model.
  assert.equal((await db.store.commitBatch(db.agent.id,data,zen)).existed,true);
  const second = {...data,batchId:'zen_fiscal_002',cursorBefore:data.cursorAfter,cursorAfter:'seguinte'};
  await assert.rejects(db.store.commitBatch(db.agent.id,second,zen),{code:'QUESTOR_SCHEDULE_DISABLED'});
  db.client.notesProvider = 'legacy';
  await assert.rejects(db.store.commitBatch(db.agent.id,data,zen),{code:'QUESTOR_COMPANY_DISABLED'});
  db.client.notesProvider = 'questor';
  db.agent.assignments = [{companyCnpj:cnpj,source:'ZEN_EMPRESA'}];
  await assert.rejects(db.store.commitBatch(db.agent.id,data,zen),{code:'QUESTOR_FORBIDDEN_SCOPE'});
  assert.deepEqual(await db.store.jobs(db.agent,{assignedJobs:jobs,provider:zen}),[]);
  db.agent.active = 0;
  await assert.rejects(db.store.jobs(db.agent,{assignedJobs:jobs,provider:zen}),{status:401});
  assert.equal(db.receipts.size,2);
});

test('o pedido libera somente CNPJ e modelo autorizado e mantém páginas parciais até conclusão ou expiração', async () => {
  const db = new Database(), provider = 'zen_legacy';
  db.agent.profile = db.agent.installationProfile = provider;
  db.client.invoiceSchedule = {period:'night',time:'19:00'};
  db.client.serviceInvoiceSchedule = {period:'night',time:'19:00'};
  const assignedJobs = db.agent.assignments.map(job => ({...job,enabled:true}));
  const poll = async () => Object.fromEntries((await db.store.jobs(db.agent,{assignedJobs,provider})).map(job => [job.source,job]));
  const row = {company_cnpj:cnpj,client_id:company.id,source:'NFE',requested_at:db.now,prior_sequence:'0',pages:0,finished:0,agent_version:'python-1.3'};
  db.manualRequests = [row];
  let jobs = await poll();
  assert.equal(jobs.NFE.inCollectionWindow,true);
  assert.equal(jobs.NFE.syncRequested,true);
  assert.equal(jobs.NFE.manualWindowUntil,'2026-12-01T13:06:00.000Z');
  assert.equal(jobs.NFSE.inCollectionWindow,false);
  row.pages = 1;
  jobs = await poll();
  assert.equal(jobs.NFE.inCollectionWindow,true);
  assert.equal(jobs.NFE.syncRequested,false);
  row.prior_sequence = '1';
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  row.agent_version = 'python-1.4';
  assert.equal((await poll()).NFE.inCollectionWindow,true);
  row.window_minutes = 60;
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  row.agent_version = 'python-1.4.2';
  assert.equal((await poll()).NFE.manualWindowUntil, '2026-12-01T14:01:00.000Z');
  row.window_minutes = 5;
  row.finished = 1;
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  row.finished = 0;
  db.client.invoiceSchedule = {period:'disabled'};
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  db.client.invoiceSchedule = {period:'night',time:'19:00'};
  db.now = new Date(jobs.NFE.manualWindowUntil);
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  db.now = new Date('2026-12-01T23:00:00Z');
  assert.equal((await poll()).NFE.inCollectionWindow,true);
  assert.equal((await poll()).NFE.manualWindowUntil,undefined);
});

test('migração do ZEN antigo amplia apenas colunas de provedor sem substituir notas ou cursores existentes', async () => {
  const names = ['platform_questor_cursors','platform_questor_receipts','platform_questor_documents','platform_questor_events'];
  const widths = new Map(names.map((name,index) => [name,index === 2 ? 16 : 8]));
  const modified = [];
  let windowMigrations = 0;
  const pool = {
    query:async sql => {
      if (sql.startsWith('CREATE TABLE IF NOT EXISTS')) return;
      if (sql.includes('ADD COLUMN window_minutes')) {
        assert.match(sql, /TINYINT UNSIGNED NOT NULL DEFAULT 5$/);
        windowMigrations++; return;
      }
      const name = /^ALTER TABLE (platform_questor_[a-z]+) MODIFY provider VARCHAR\(16\) CHARACTER SET ascii COLLATE ascii_bin NOT NULL$/.exec(sql)?.[1];
      assert.ok(widths.has(name)); modified.push(name); widths.set(name,16);
    },
    execute:async (sql,args) => {
      if (sql.includes("COLUMN_NAME='window_minutes'")) return [windowMigrations ? [{COLUMN_NAME:'window_minutes'}] : []];
      assert.match(sql,/CHARACTER_MAXIMUM_LENGTH<16/); assert.deepEqual(args,names);
      return [names.filter(name => widths.get(name) < 16).map(tableName => ({tableName}))];
    },
  };
  const store = new QuestorStore({platformStore:{pool}});
  await store.initialize(); await store.initialize();
  assert.deepEqual(modified,[names[0],names[1],names[3]]);
  assert.equal(windowMigrations,1);
});

test('CT-e exige vínculo fiscal identificado e mantém os papéis para a ficha e o evento recebido depois', async () => {
  const foreignKey = '312612' + other + '57' + '0'.repeat(22);
  const invoice = issued({ documentKey: foreignKey, providerCnpj: other, recipientCnpj: '12345678901' });
  const event = { integrationRecordId: 'cancel-' + foreignKey, documentKey: foreignKey, eventType: 'cancelled', status: 'cancelled' };
  for (const { field, column } of CTE_PARTIES) {
    const db = new Database();
    db.agent.profile = 'zen_legacy';
    db.agent.assignments = [{ source: 'CTE', companyCnpj: cnpj }];
    const first = batch({ source: 'CTE', provider: 'zen_legacy', documents: [invoice] });
    const commit = input => db.store.commitBatch(db.agent.id, input, db.agent.profile);
    await assert.rejects(commit(first), { code: 'INVALID_QUESTOR_INPUT' });
    await assert.rejects(commit({ ...first, documents: [{ ...invoice, CnpjClient: cnpj }] }), { code: 'INVALID_QUESTOR_INPUT' });
    await assert.rejects(commit({ ...first, documents: [{ ...event, [field]: cnpj }] }), { code: 'INVALID_QUESTOR_INPUT' });
    await assert.rejects(commit({ ...first, documents: [event] }), { code: 'QUESTOR_EVENT_UNVERIFIED' });
    assert.throws(() => validateQuestorBatch(batch({ documents: [issued({[field]:cnpj})] })), { code: 'INVALID_QUESTOR_INPUT' });
    assert.throws(() => validateQuestorBatch({ ...first, provider: 'desktop', documents: [{ ...invoice, [field]: cnpj }] }), { code:'INVALID_QUESTOR_INPUT' });
    await commit({ ...first, documents: [{ ...invoice, [field]: cnpj }] });
    const second = { ...first, batchId:'cancel_cte_antigo', cursorBefore:'cursor-1', cursorAfter:'cursor-2', documents:[event] };
    await commit(second);
    assert.equal((await commit(second)).existed, true);
    const [canonical] = db.documents.values();
    assert.equal(canonical[column],cnpj);
    assert.equal(canonical.status,'cancelled');
    const result = PlatformMySqlStore.prototype.mapFiscalDocument(canonical);
    assert.equal(result[field],cnpj);
    assert.equal(result.providerCnpj,other);
    assert.equal(result.recipientCnpj,'12345678901');
    assert.deepEqual([...db.receipts.values()].map(row => row.document_count),[1,0]);
    assert.equal(db.events.size,2);
  }
});

test('Desktop abre a janela avulsa somente para a instalação compatível, empresa e modelo vinculados', async () => {
  const db = new Database(), provider = 'desktop';
  db.agent.profile = db.agent.installationProfile = provider;
  db.client.invoiceSchedule = db.client.serviceInvoiceSchedule = {period:'night',time:'19:00'};
  const assignedJobs = db.agent.assignments.map(job => ({...job,enabled:true}));
  const poll = async () => Object.fromEntries((await db.store.jobs(db.agent,{assignedJobs,provider})).map(job => [job.source,job]));
  const row = {company_cnpj:cnpj,client_id:company.id,source:'NFE',requested_at:db.now,prior_sequence:'1',
    window_minutes:60,pages:0,finished:0,agent_version:'python-1.4.2'};
  db.manualRequests = [row];
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  row.agent_version = 'python-1.4.3';
  const jobs = await poll();
  assert.equal(jobs.NFE.syncRequested,true);
  assert.equal(jobs.NFSE.inCollectionWindow,false);
  row.pages = 1;
  assert.equal((await poll()).NFE.syncRequested,false);
  row.finished = 1;
  assert.equal((await poll()).NFE.inCollectionWindow,false);
  row.finished = 0;
  db.agent.assignments = db.agent.assignments.filter(job => job.source !== 'NFE');
  assert.equal((await poll()).NFE,undefined);
});

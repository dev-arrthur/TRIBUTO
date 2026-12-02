import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gobAttachmentVersion } from '../src/integrations/gob-attachments.mjs';
import { GobCollectionStore } from '../src/integrations/gob-store.mjs';

const company = { id: 'c694f747-2c95-403c-8c38-109a12d23886', name: 'Empresa de teste',
  document: '11222333000181', cnpj: '11222333000181', active: true };
const account = { id: 'remote-company', sicCode: company.document };
const entity = 'ObrigacoesAcessoriasReg';
const records = () => [11, 12, 11].map((obligation, index) => ({ id: 'registro-' + index, entity,
  obligation: String(obligation), fields: [{ label: 'Competência', value: '2026-11' }, { label: 'Senha', value: 'segredo' }],
  password: 'nao-persistir', attachments: ['arquivo-privado'] }));

// A stateful executor checks the transaction/lease protocol without a database.
class MemorySql {
  constructor() {
    this.client = { ...company };
    this.now = new Date('2026-12-01T12:00:00Z');
    this.job = null;
    this.snapshots = new Map();
    this.records = new Map();
    this.trace = [];
    this.serial = Promise.resolve();
    this.pool = { execute: (sql, values) => this.execute(sql, values), query: async sql => { this.trace.push(sql); return []; } };
    this.clients = {
      get: async id => this.client?.id === id ? { ...this.client } : null,
      find: async (_connection, id, byId, lock) => {
        assert.equal(byId, true); assert.equal(lock, true);
        this.trace.push('CLIENT LOCK');
        return this.client?.id === id ? { ...this.client } : null;
      },
    };
    this.store = new GobCollectionStore({ platformStore: this, clients: this.clients, clock: () => this.now });
  }
  async transaction(callback) {
    const previous = this.serial;
    let release;
    this.serial = new Promise(resolve => { release = resolve; });
    await previous;
    const backup = structuredClone({ job: this.job, snapshots: this.snapshots, records: this.records });
    try { return await callback({ execute: (sql, values) => this.execute(sql, values) }); }
    catch (error) { Object.assign(this, backup); throw error; }
    finally { release(); }
  }
  selectRecords(values) {
    return [...this.records.values()].filter(record => record.client_id === values[0] && record.entity_name === values[1]
      && record.generation === values[2] && (values.length < 5 || (record.document === values[3] && record.account_id === values[4])));
  }
  async execute(raw, values = []) {
    const sql = raw.replace(/\s+/g, ' ').trim();
    this.trace.push(sql);
    const ok = () => [{ affectedRows: 1 }];
    if (sql.startsWith('SELECT id FROM platform_companies')) return [[{ id: company.id }]];
    if (sql.startsWith('SELECT q.client_id')) {
      const job = this.job;
      const eligible = job && this.client?.active && job.document === this.client.document && job.available_at <= this.now
        && (['queued', 'waiting', 'failed'].includes(job.state) || (job.state === 'running' && job.lease_expires_at <= this.now));
      return [eligible ? [{ client_id: job.client_id }] : []];
    }
    if (sql.startsWith('INSERT INTO platform_gob_collections')) {
      this.job ??= { client_id: values[0], document: values[1], state: 'idle', available_at: values[2], progress_json: '{}', failures: 0 };
      return ok();
    }
    if (sql.startsWith('SELECT * FROM platform_gob_collections')) {
      let found = this.job?.client_id === values[0] ? this.job : null;
      if (sql.includes('lease_token=?') && (found?.lease_token !== values[1] || found.state !== 'running' || found.lease_expires_at <= values[2])) found = null;
      if (sql.includes('AND document=?') && found?.document !== values[1]) found = null;
      return [found ? [{ ...found }] : []];
    }
    if (sql.startsWith("UPDATE platform_gob_collections SET document=")) {
      Object.assign(this.job, { document: values[0], state: 'queued', available_at: values[1], lease_token: null,
        lease_expires_at: null, progress_json: '{}', failures: 0, last_error_code: null, reason: values[2] });
      return ok();
    }
    if (sql.startsWith("UPDATE platform_gob_collections SET state='running'")) {
      Object.assign(this.job, { state: 'running', lease_token: values[0], lease_expires_at: values[1], last_attempt_at: values[2] });
      return ok();
    }
    if (sql.startsWith('UPDATE platform_gob_collections SET progress_json=')) {
      Object.assign(this.job, { progress_json: values[0], account_id: values[1], state: values[2], available_at: values[3], lease_token: values[4], lease_expires_at: values[5] });
      return ok();
    }
    if (sql.startsWith('UPDATE platform_gob_collections SET account_id=NULL')) {
      Object.assign(this.job, { account_id: null, last_success_at: null, last_attempt_at: null });
      return ok();
    }
    if (sql.startsWith('UPDATE platform_gob_collections SET account_id=')) { this.job.account_id = values[0]; return ok(); }
    if (sql.startsWith("UPDATE platform_gob_collections SET state='cancelled'")) {
      Object.assign(this.job, { state: 'cancelled', lease_token: null, lease_expires_at: null });
      return ok();
    }
    if (sql.startsWith('SELECT r.record_id,r.obligation_id,r.record_json')) {
      const [client, entity, document, account, ...ids] = values;
      const snapshot = this.snapshots.get(client + ':' + entity);
      return [[...this.records.values()].filter(row => row.client_id === client && row.entity_name === entity &&
        row.generation === snapshot?.generation && row.document === document && row.account_id === account && ids.includes(row.record_id))];
    }
    if (sql.startsWith('INSERT INTO platform_gob_records')) {
      const [client_id, entity_name, generation, record_id, ordinal, document, account_id, obligation_id, record_json] = values;
      this.records.set([client_id, entity_name, generation, record_id].join(':'), { client_id, entity_name, generation, record_id, ordinal, document, account_id, obligation_id, record_json });
      return ok();
    }
    if (sql.startsWith('SELECT COUNT(*) AS n,COUNT')) {
      const rows = this.selectRecords(values.slice(2));
      return [[{ n: rows.length, positions: new Set(rows.map(row => row.ordinal)).size,
        first_position: rows.length ? Math.min(...rows.map(row => row.ordinal)) : null,
        last_position: rows.length ? Math.max(...rows.map(row => row.ordinal)) : null,
        foreign_rows: rows.filter(row => row.document !== values[0] || row.account_id !== values[1]).length }]];
    }
    if (sql.startsWith('INSERT INTO platform_gob_snapshots')) {
      const key = values[0] + ':' + values[1];
      const prior = this.snapshots.get(key) || { client_id: values[0], entity_name: values[1], document: values[2], generation: null, total: 0 };
      this.snapshots.set(key, sql.includes('generation,total,queried_at') ? { ...prior, document: values[2], account_id: values[3],
        generation: values[4], total: values[5], queried_at: values[6], last_attempt_at: values[7], last_error_code: null }
        : { ...prior, ...(prior.document !== values[2] ? { document: values[2], account_id: null, generation: null, total: 0, queried_at: null } : {}),
          last_attempt_at: values[3], last_error_code: values[4] });
      return ok();
    }
    if (sql.startsWith('DELETE FROM platform_gob_records')) {
      for (const [key, row] of this.records) if (row.client_id === values[0] && row.entity_name === values[1] && row.generation !== values[2]) this.records.delete(key);
      return ok();
    }
    if (sql.startsWith('UPDATE platform_gob_collections SET state=?')) {
      assert.equal(sql.includes('IF('), false);
      assert.equal((sql.match(/\?/g) || []).length, values.length);
      Object.assign(this.job, { state: values[0], available_at: values[1], lease_token: null, lease_expires_at: null,
        failures: values[2], last_error_code: values[3],
        ...(sql.includes('last_success_at=?') ? { last_success_at: values[4] } : {}) });
      return ok();
    }
    if (sql.startsWith('SELECT entity_name,generation,total')) return [[...this.snapshots.values()].filter(row => row.client_id === values[0] && row.document === values[1])];
    if (sql.startsWith('SELECT * FROM platform_gob_snapshots')) {
      const snapshot = this.snapshots.get(values[0] + ':' + values[1]);
      return [snapshot?.document === values[2] ? [snapshot] : []];
    }
    if (sql.startsWith('SELECT COUNT(*) AS n FROM platform_gob_records') || sql.startsWith('SELECT record_json')) {
      const subtype = sql.includes('obligation_id=?');
      let rows = this.selectRecords(values.slice(0, 5)).filter(row => !subtype || row.obligation_id === values[5]);
      if (sql.startsWith('SELECT COUNT')) return [[{ n: rows.length }]];
      const [limit, offset] = values.slice(-2);
      rows = rows.sort((a, b) => a.ordinal - b.ordinal).slice(offset, offset + limit);
      return [rows];
    }
    assert.fail('Unhandled SQL: ' + sql);
  }
  async start() { await this.store.enqueue(this.client); return this.store.claim(); }
}

async function publish(db, job, generation = randomUUID(), rows = records()) {
  await db.store.stagePage(job, entity, { generation, records: rows, total: rows.length, offset: 0, queriedAt: db.now.toISOString() }, account);
  await db.store.completeSection(job, entity, { generation, total: rows.length, queriedAt: db.now.toISOString(), accountId: account.id });
  return generation;
}

test('coleta GOB só publica uma seção completa e pagina as obrigações pelo tipo com vínculo de CNPJ', async () => {
  const db = new MemorySql(), job = await db.start(), generation = randomUUID();
  await db.store.stagePage(job, entity, { generation, records: records(), total: 3, offset: 0, queriedAt: db.now.toISOString() }, account);
  assert.equal(await db.store.read(company, { entity }, { page: 1, limit: 25 }), null);
  await db.store.completeSection(job, entity, { generation, total: 3, queriedAt: db.now.toISOString(), accountId: account.id });
  const result = await db.store.read(company, { entity, obligation: 11 }, { page: 2, limit: 1 });
  assert.equal(result.total, 2);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].id, 'registro-2');
  assert.deepEqual(result.records[0].link, { document: company.document, accountId: account.id, verified: true });
  assert.equal(result.complete, true);
  assert.doesNotMatch(JSON.stringify([...db.records.values()]), /segredo|nao-persistir|arquivo-privado/);
  assert.equal(await db.store.read({ ...company, document: '11222333000262' }, { entity }, { page: 1, limit: 25 }), null);
});

test('uma coleta incompleta ou com falha preserva a última seção completa e indica que os dados estão antigos', async () => {
  const db = new MemorySql(), job = await db.start();
  const prior = await publish(db, job);
  const generation = randomUUID();
  await db.store.stagePage(job, entity, { generation, records: records().slice(0, 1), total: 2, offset: 0, queriedAt: db.now.toISOString() }, account);
  await assert.rejects(db.store.completeSection(job, entity, { generation, total: 2, queriedAt: db.now.toISOString(), accountId: account.id }), { code: 'GOB_COLLECTION_INCOMPLETE' });
  await db.store.failSection(job, entity, 'password should never be stored');
  const cached = await db.store.read(company, { entity }, { page: 1, limit: 25 });
  assert.equal(cached.total, 3);
  assert.equal(cached.stale, true);
  assert.equal(cached.collectionErrorCode, 'GOB_COLLECTION_FAILED');
  assert.equal(db.snapshots.get(company.id + ':' + entity).generation, prior);
});

test('o cursor e a geração sobrevivem à liberação da fila; o trabalhador antigo perde a autorização de escrita', async () => {
  const db = new MemorySql(), first = await db.start();
  const progress = { sectionIndex: 2, offset: 100, generation: randomUUID(), accountId: account.id };
  assert.equal(await db.store.heartbeat(first, progress, 500), true);
  assert.equal(await db.store.claim(), null);
  db.now = new Date(db.now.getTime() + 501);
  const second = await db.store.claim();
  assert.deepEqual(second.progress, progress);
  assert.notEqual(second.token, first.token);
  assert.equal(await db.store.failSection(first, entity, 'GOB_UNAVAILABLE'), false);
  assert.equal(db.snapshots.size, 0);
  assert.equal(await db.store.failSection(second, entity, 'GOB_UNAVAILABLE'), true);
});

test('duas instâncias não assumem a mesma tarefa e uma empresa desativada não confirma resultados', async () => {
  const db = new MemorySql();
  await db.store.enqueue(db.client);
  const claimed = await Promise.all([db.store.claim(), db.store.claim()]);
  assert.equal(claimed.filter(Boolean).length, 1);
  const job = claimed.find(Boolean);
  db.client.active = false;
  assert.equal(await db.store.finish(job, { state: 'completed' }), false);
  assert.equal(db.job.last_success_at, undefined);
  await assert.rejects(db.store.enqueue(company), { code: 'GOB_COMPANY_INACTIVE' });
});

test('uma seção confirmada vazia é distinta de uma consulta que nunca concluiu', async () => {
  const db = new MemorySql(), job = await db.start();
  await publish(db, job, randomUUID(), []);
  await db.store.finish(job, { state: 'completed', delayMs: 3600000 });
  const result = await db.store.read(company, { entity }, { page: 1, limit: 25 });
  assert.equal(result.total, 0); assert.equal(result.complete, true); assert.equal(result.cached, true);
  const status = await db.store.status(company);
  assert.equal(status.completedSections, 1);
  assert.equal(status.lastCompletedAt, db.now.toISOString());
  assert.equal(status.nextRunAt, new Date(db.now.getTime() + 3600000).toISOString());
});

test('o armazenamento recusa documento ou conta remota divergente e não altera tabelas existentes', async () => {
  const db = new MemorySql(), job = await db.start();
  await db.store.initialize();
  const schemas = db.trace.filter(entry => entry.startsWith('CREATE TABLE'));
  assert.equal(schemas.length, 7);
  assert.ok(schemas.every(sql => /platform_gob_/.test(sql) && !/DROP|ALTER/.test(sql)));
  await assert.rejects(db.store.stagePage(job, entity, { generation: randomUUID(), records: records(), total: 3, offset: 0, queriedAt: db.now.toISOString() }, { ...account, sicCode: '11222333000262' }), { code: 'GOB_SCOPE_UNVERIFIED' });
  assert.equal(db.records.size, 0);
});

test('alterar o CNPJ substitui uma fila antiga sem reutilizar conta, dados ou autorização do trabalhador anterior', async () => {
  const db = new MemorySql(), old = await db.start();
  await publish(db, old);
  db.client = { ...db.client, document: '11222333000262', cnpj: '11222333000262' };
  assert.equal(await db.store.claim(), null);
  assert.deepEqual(await db.store.enqueue(db.client, { reason: 'schedule' }), { queued: true, state: 'queued' });
  assert.equal(db.job.account_id, null);
  const current = await db.store.claim();
  assert.equal(current.document, db.client.document);
  assert.equal(await db.store.finish(old, { state: 'completed' }), false);
  assert.equal(await db.store.read(db.client, { entity }, { page: 1, limit: 25 }), null);
  await db.store.failSection(current, entity, 'GOB_UNAVAILABLE');
  const status = await db.store.status(db.client);
  assert.equal(status.sections[0].available, false);
  assert.equal(status.sections[0].errorCode, 'GOB_UNAVAILABLE');
});

test('desativar o agendamento cancela uma coleta automática e permite uma nova solicitação manual', async () => {
  const db = new MemorySql();
  await db.store.enqueue(db.client, { reason: 'schedule' });
  db.client.gobSchedule = { enabled: false, frequency: 'daily', time: '06:00', onOpen: false };
  assert.equal(await db.store.claim(), null);
  assert.equal(db.job.state, 'cancelled');
  await db.store.enqueue(db.client, { reason: 'manual', force: true });
  assert.ok(await db.store.claim());
});

test('falhas globais mantêm o cursor para tentativas posteriores e expõem o limite de tentativas', async () => {
  const db = new MemorySql(), job = await db.start();
  const progress = { sectionIndex: 1, offset: 100, generation: randomUUID(), accountId: account.id };
  await db.store.heartbeat(job, progress);
  await db.store.finish(job, { state: 'failed', delayMs: 3600000, errorCode: 'GOB_AUTH_FAILED' });
  const status = await db.store.status(db.client);
  assert.equal(status.failures, 1);
  assert.deepEqual(status.progress, progress);
  assert.equal(await db.store.claim(), null);
  db.now = new Date(db.now.getTime() + 3600001);
  assert.deepEqual((await db.store.claim()).progress, progress);
});

test('desativar consultas durante uma página em andamento impede sua publicação e o reagendamento automático', async () => {
  const db = new MemorySql();
  await db.store.enqueue(db.client, { reason: 'schedule' });
  const job = await db.store.claim();
  const generation = randomUUID();
  await db.store.stagePage(job, entity, { generation, records: records(), total: 3, offset: 0, queriedAt: db.now.toISOString() }, account);
  db.client.gobSchedule = { enabled: false, frequency: 'daily', time: '06:00', onOpen: false };
  assert.equal(await db.store.completeSection(job, entity, { generation, total: 3, queriedAt: db.now.toISOString(), accountId: account.id }), false);
  assert.equal(db.job.state, 'cancelled');
  assert.equal(db.snapshots.size, 0);
  assert.deepEqual(await db.store.enqueue({ ...company, gobSchedule: { enabled: true } }, { reason: 'schedule' }), { queued: false, state: 'cancelled' });
  assert.deepEqual(await db.store.enqueue({ ...company, gobSchedule: { enabled: true } }, { reason: 'manual', requireSchedule: true }),
    { queued: false, state: 'cancelled' });
});

test('snapshot publicado preserva as referências verificadas sem incluir campos extras ou credenciais', async () => {
  const db = new MemorySql(), job = await db.start();
  const record = { ...records()[0], attachmentsChecked: true,
    attachments: [{ id: 'anexo-verificado', name: 'certidao.pdf', path: 'dado-interno' },
      { id: 'pfx', name: 'credencial.pfx' }, { name: 'arquivo-sem-id.pdf' }] };
  await publish(db, job, randomUUID(), [record]);
  const data = await db.store.read(company, { entity, obligation: 11 }, { page: 1, limit: 25 });
  assert.deepEqual(data.records[0].attachments, [{ id: 'anexo-verificado', name: 'certidao.pdf' }]);
  assert.equal(data.records[0].attachmentsChecked, true);
  assert.doesNotMatch(JSON.stringify([...db.records.values()]), /dado-interno|credencial.pfx/);
});

test('paginação reabre negativos de versões anteriores e preserva positivos e vazios atuais', async () => {
  const db = new MemorySql(), job = await db.start();
  const base = records()[0], ref = { id: 'anexo', name: 'CND.pdf' };
  const inputs = [
    { id: 'anterior-negativo', attachments: [] },
    { id: 'anterior-positivo', attachments: [ref] },
    { id: 'atual-negativo', attachments: [], attachmentVersion: gobAttachmentVersion },
  ].map(data => ({ ...base, ...data, attachmentsChecked: true }));
  await publish(db, job, randomUUID(), inputs);
  // Recreate a genuinely persisted response from the previous release.
  const first = [...db.records.values()][0];
  const legacy = JSON.parse(first.record_json);
  first.record_json = JSON.stringify({ ...legacy, attachmentsChecked: true });
  const read = page => db.store.read(company, { entity }, { page, limit: 1 });
  const negative = (await read(1)).records[0];
  const positive = (await read(2)).records[0];
  const current = (await read(3)).records[0];
  assert.equal(negative.attachmentsChecked, false);
  assert.equal(positive.attachmentsChecked, true);
  assert.deepEqual(positive.attachments, [ref]);
  assert.equal(current.attachmentsChecked, true);
  assert.equal(current.attachmentVersion, gobAttachmentVersion);
});

test('uma coleta agendada mantém o vínculo obtido no detalhe quando o resumo do mesmo registro o omite', async () => {
  const db = new MemorySql(), job = await db.start();
  const base = records()[0], ref = { id: 'somente-detalhe', name: 'Certidão.pdf' };
  await publish(db, job, randomUUID(), [{ ...base, attachments: [ref], attachmentsChecked: true, attachmentDetailsVerified: true }]);
  await publish(db, job, randomUUID(), [{ ...base, attachments: [], attachmentsChecked: true }]);
  const [record] = (await db.store.read(company,{entity},{page:1,limit:25})).records;
  assert.deepEqual(record.attachments,[ref]);
  assert.equal(record.attachmentsChecked,false);
  await publish(db, job, randomUUID(), [{ ...base, obligation: '12', attachments: [] }]);
  assert.deepEqual((await db.store.read(company,{entity},{page:1,limit:25})).records[0].attachments,[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { FinanceStore } from '../src/finance/store.mjs';
import { IDS, CNPJ, ISSUER } from './finance-fixtures.mjs';

const user = { _id: IDS.user, role: 'admin', active: true };
const client = { id: IDS.client, name: 'Cliente', type: 'pj', document: CNPJ, active: true, modules: ['financeiro'] };
const conn = { id: IDS.connection, issuerDocument: ISSUER, credentialVersion: 'v1', testedVersion: 'v1', active: true, allowWrites: true };
const ctx = () => ({ client, document: CNPJ, customerCode: 123, issuerDocument: ISSUER, connection: conn, actor: { ...user, name: 'Administrador' },
  mapping: { clientId: client.id, connectionId: conn.id, customerCode: 123, document: CNPJ, revision: 'r1', sync: {} } });
function checked(execute) { return async (sql, values = []) => { assert.equal((sql.match(/\?/g) || []).length, values.length, 'SQL parameters match placeholders'); return execute(sql, values); }; }

test('finance actor checks current database grants, not the stale request identity', async () => {
  const db = { execute: checked(async () => [[{ id: user._id, role: 'member', active: 1, company_cnpjs: JSON.stringify([CNPJ]), company_access_mode: 'selected', module_grants: JSON.stringify({ financeiro: { level: 'manage', enabledActions: [] } }) }]]) };
  const store = new FinanceStore({ platformStore: { pool: db, transaction: fn => fn(db) }, clients: {} });
  assert.equal((await store.actor(db, user, 'financeRead')).role, 'member');
  await assert.rejects(store.actor(db, user, 'financeNfseIssue'), { code: 'FINANCE_FORBIDDEN' });
  await assert.rejects(store.actor(db, user, 'financeConnectionsManage', true), { code: 'FINANCE_FORBIDDEN' });
});
test('selected-company scope is rechecked after current membership and rejects another CNPJ', async () => {
  const db = { execute: checked(async sql => {
    if (sql.includes('FROM platform_users')) return [[{ id: user._id, role: 'member', active: 1, company_cnpjs: JSON.stringify([ISSUER]), company_access_mode: 'selected', module_grants: JSON.stringify({ financeiro: 'view' }) }]];
    if (sql.includes('FROM platform_client_restrictions')) return [[]];
    throw new Error('Data query must not run before authorization');
  }) };
  const store = new FinanceStore({ platformStore: { pool: db, transaction: fn => fn(db) }, clients: { find: async () => client } });
  await assert.rejects(store.context(client.id, { user }), { code: 'FINANCE_NOT_FOUND' });
});
test('portal PF/CAEPF is not applicable only after account authorization and module checks', async () => {
  let checkedScope = 0, type = 'pf', permitted = true;
  const store = new FinanceStore({ platformStore: { pool: {}, transaction: fn => fn({}) }, clients: { find: async () => ({ ...client, type, modules: permitted ? ['financeiro'] : [] }) } });
  for (const kind of ['pf', 'caepf']) { type = kind; const result = await store.context(client.id, { portal: true, allowUnmapped: true, authorize: async () => { checkedScope++; } }); assert.equal(result.eligible, false); assert.equal(result.mapping, null); }
  assert.equal(checkedScope, 2); permitted = false;
  await assert.rejects(store.context(client.id, { portal: true, allowUnmapped: true, authorize: async () => { checkedScope++; } }), { code: 'FINANCE_FORBIDDEN' });
});
test('mapping collision cannot update a different company through a secondary unique index', async () => {
  const otherClient = '11111111-1111-4111-8111-111111111111';
  const old = { client_id: otherClient, connection_id: conn.id, customer_code: 123, document: CNPJ, customer_name: 'Original', revision: 'untouched' };
  const rows = new Map([[otherClient, { ...old }]]);
  const db = { execute: checked(async (sql, values) => {
    if (sql.includes('SELECT id FROM platform_finance_operations')) return [[]];
    if (sql.startsWith('INSERT INTO platform_finance_mappings')) {
      const columns = /\(([^)]+)\)/.exec(sql)[1].split(',').map(x => x.trim());
      const incoming = Object.fromEntries(columns.map((name, i) => [name, values[i]]));
      const existing = [...rows.values()].find(row => row.connection_id === incoming.connection_id && row.customer_code === incoming.customer_code);
      if (existing && sql.includes('ON DUPLICATE KEY')) { Object.assign(existing, { ...incoming, client_id: existing.client_id }); return [{}]; }
      if (existing) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      rows.set(incoming.client_id, incoming); return [{}];
    }
    if (sql.includes('SELECT * FROM platform_finance_mappings')) return [[...rows.values()].filter(row => row.client_id === values[0])];
    throw new Error('Unexpected SQL: ' + sql);
  }) };
  const store = new FinanceStore({ platformStore: { pool: db, transaction: async fn => { const before = structuredClone([...rows]); try { return await fn(db); } catch (error) { rows.clear(); for (const item of before) rows.set(...item); throw error; } }, insertAudit: async () => {} }, clients: {} });
  store.scope = async () => ({ ...ctx(), mapping: null }); store.connection = async () => conn;
  await assert.rejects(store.saveMapping(user, client.id, conn, { code: 123, document: CNPJ, name: 'Attempt to replace' }), { code: 'FINANCE_CUSTOMER_ALREADY_LINKED' });
  assert.deepEqual(rows.get(otherClient), old); assert.equal(rows.has(client.id), false);
});
test('finishOperation atomically refuses to fail/release an operation dispatched after the reconcile read', async () => {
  const raw = { id: 'op', client_id: client.id, connection_id: conn.id, status: 'pending', dispatched: 1, request_json: '{}', created_at: new Date(), updated_at: new Date() };
  let wrote = false;
  const db = { execute: checked(async sql => { if (sql.startsWith('SELECT * FROM platform_finance_operations')) return [[raw]]; wrote = true; throw new Error('Must not write'); }) };
  const store = new FinanceStore({ platformStore: { pool: db, transaction: fn => fn(db), insertAudit: async () => { wrote = true; } }, clients: {} });
  const result = await store.finishOperation({ id: 'op', dispatched: false }, { status: 'failed', errorCode: 'FINANCE_NOT_DISPATCHED', expectedDispatched: false });
  assert.equal(result.status, 'pending'); assert.equal(result.dispatched, true); assert.equal(wrote, false);
});
test('beginOperation binds idempotency fingerprint and actor, with a durable record lock', async () => {
  const current = ctx(), operations = new Map(), locks = new Set(), audits = [];
  const db = { execute: checked(async (sql, values) => {
    if (sql.includes('WHERE client_id=? AND idempotency_key=?')) return [[...operations.values()].find(x => x.client_id === values[0] && x.idempotency_key === values[1])].map(x => x ? [x] : []);
    if (sql.startsWith('INSERT INTO platform_finance_locks')) { if (locks.has(values[1])) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' }); locks.add(values[1]); return [{}]; }
    if (sql.startsWith('INSERT INTO platform_finance_operations')) {
      const cols = /\(([^)]+)\)/.exec(sql)[1].split(',').map(x => x.trim()); const args = [...values]; args.splice(cols.indexOf('status'), 0, 'pending');
      const row = Object.fromEntries(cols.map((c, i) => [c, args[i]])); operations.set(row.id, row); return [{}];
    }
    if (sql.includes('WHERE id=?')) return [[operations.get(values[0])]];
    throw new Error(sql);
  }) };
  const store = new FinanceStore({ platformStore: { pool: db, transaction: fn => fn(db), insertAudit: async (...args) => audits.push(args) }, clients: {} }); store.scope = async () => current;
  const request = { action: 'financeBoletoGenerate', kind: 'receivables', recordId: IDS.record, externalId: '987', resourceKey: 'receivable:987', input: {}, idempotencyKey: '12345678-1234-4234-8234-123456789abc' };
  const first = await store.beginOperation(current, user, request), second = await store.beginOperation(current, user, request);
  assert.equal(first.replay, false); assert.equal(second.replay, true); assert.equal(first.operation.id, second.operation.id); assert.equal(operations.size, 1); assert.equal(locks.size, 1);
  assert.equal(first.operation.actorId, user._id); assert.equal(first.operation.actorName, 'Administrador'); assert.equal(audits.length, 1);
  await assert.rejects(store.beginOperation(current, user, { ...request, input: { changed: true } }), { code: 'FINANCE_IDEMPOTENCY_CONFLICT' });
  await assert.rejects(store.beginOperation(current, user, { ...request, idempotencyKey: '12345678-1234-4234-8234-123456789abd' }), { code: 'FINANCE_OPERATION_PENDING' });
});
test('sync completion preserves earlier pages and newer mutations, removes only unseen old rows', async () => {
  const current = ctx(), rows = new Map(['A', 'B', 'C', 'D'].map(id => [id, { id, active: true, seen: null, observed: id === 'D' ? new Date('2026-12-09T13:00:00Z') : new Date('2026-12-01T00:00:00Z') }]));
  current.mapping.sync = { cycleId: 'cycle1', cycleStartedAt: '2026-12-09T12:00:00Z', partial: true, cursors: { receivables: { page: 1, complete: false }, 'service-orders': { page: 2, complete: true }, nfse: { page: 2, complete: true } }, lease: { token: 'lease1' } };
  const db = { execute: checked(async (sql, values) => {
    if (sql.startsWith('UPDATE platform_finance_mappings')) { current.mapping.sync = JSON.parse(values[0]); return [{}]; }
    if (sql.startsWith('UPDATE platform_finance_records SET active=0')) { assert.ok(sql.includes('sync_cycle<>?')); assert.ok(sql.includes('observed_at<=?'));
      for (const row of rows.values()) if (row.seen !== values[3] && row.observed <= values[4]) row.active = false; return [{}]; }
    throw new Error(sql);
  }) };
  const store = new FinanceStore({ platformStore: { pool: db, transaction: fn => fn(db), insertAudit: async () => {} }, clients: {}, clock: () => new Date('2026-12-09T12:30:00Z') });
  store.scope = async () => structuredClone(current); store.upsertRecord = async (_db, _ctx, record, _since, cycleId) => { rows.get(record.id).seen = cycleId; };
  await store.saveSync(structuredClone(current), { user }, { leaseToken: 'lease1', startedAt: new Date('2026-12-09T12:00:00Z'), receivables: { items: [{ id: 'A' }], complete: false, nextPage: 2 } });
  assert.ok([...rows.values()].every(row => row.active));
  current.mapping.sync.lease = { token: 'lease2' };
  await store.saveSync(structuredClone(current), { user }, { leaseToken: 'lease2', startedAt: new Date('2026-12-09T12:20:00Z'), receivables: { items: [{ id: 'B' }], complete: true, nextPage: 3 } });
  assert.equal(rows.get('A').active, true); assert.equal(rows.get('B').active, true); assert.equal(rows.get('C').active, false); assert.equal(rows.get('D').active, true);
  assert.equal(current.mapping.sync.partial, false);
});
test('stale sync leases cannot overwrite a newer cycle or delete cache', async () => {
  const current = ctx(); current.mapping.sync = { lease: { token: 'newer' } };
  const store = new FinanceStore({ platformStore: { pool: {}, transaction: fn => fn({ execute() { throw new Error('Must not write'); } }) }, clients: {} }); store.scope = async () => current;
  await assert.rejects(store.saveSync(current, { user }, { leaseToken: 'old', receivables: { items: [], complete: true, nextPage: 2 } }), { code: 'FINANCE_SYNC_REPLACED' });
});

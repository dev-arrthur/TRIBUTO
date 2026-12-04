import test from 'node:test';
import assert from 'node:assert/strict';
import { createFiscalReader } from '../src/clients/fiscal-reader.mjs';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { fiscalCompanyPermissions, portfolioTransferOptions, transferPortfolio } from '../src/clients/portfolio-transfer.mjs';

const companyId = 'c694f747-2c95-403c-8c38-109a12d23886';
const actorId = '11111111-1111-4111-8111-111111111111';
const targetId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const cnpj = '11222333000181', otherCompany = '11222333000262';
const client = { id: companyId, cnpj, document: cnpj, type: 'pj', active: true };
const actor = { _id: actorId, active: true, role: 'member', companyCnpjs: [cnpj], moduleGrants: { fiscal: 'view' } };

function fixture() {
  let users = new Map([
    [actorId, { id: actorId, name: 'Origem', active: 1, role: 'member', company_cnpjs: JSON.stringify([cnpj, otherCompany]), company_access_mode: 'selected', module_grants: '{"fiscal":"view"}' }],
    [targetId, { id: targetId, name: 'Destino', active: 1, role: 'member', company_cnpjs: JSON.stringify([otherCompany]), company_access_mode: 'selected', module_grants: '{"fiscal":"edit"}' }],
    [otherId, { id: otherId, name: 'Contábil', active: 1, role: 'member', company_cnpjs: '[]', company_access_mode: 'selected', module_grants: '{"contabil":"manage"}' }],
  ]);
  let assignments = [actorId, otherId], audits = [];
  const protectedRecords = { documents: [{ id: 'nfe', clientId: companyId }], history: [{ actorId, clientId: companyId }],
    tasks: [{ assignedTo: actorId, companyCnpj: cnpj }], certificate: { id: 'a1', clientId: companyId } };
  const sqlCalls = [];
  const query = async (sql, params = []) => {
    sqlCalls.push([sql, params]);
    if (sql.startsWith('SELECT 1 AS denied')) {
      return users.get(params[0])?.blocked_by_visibility ? [{ denied: 1 }] : [];
    }
    if (sql.startsWith('SELECT user_id FROM platform_client_responsibles')) return assignments.map(user_id => ({ user_id }));
    if (sql.startsWith('SELECT u.id')) {
      return [...users.values()].filter(row => !sql.includes('IN (?,?)') || params.includes(row.id)).map(row => ({ ...row }));
    }
    if (sql.startsWith('UPDATE platform_users SET company_cnpjs')) {
      users.get(params[1]).company_cnpjs = params[0]; return { affectedRows: 1 };
    }
    if (sql.startsWith('DELETE FROM platform_client_responsibles')) {
      assert.equal(params[0], companyId); assignments = assignments.filter(id => id !== params[1]); return {};
    }
    if (sql.startsWith('INSERT IGNORE INTO platform_client_responsibles')) {
      assert.equal(params[0], companyId); assignments = [...new Set([...assignments, params[1]])]; return {};
    }
    throw new Error('Unexpected query: ' + sql);
  };
  const connection = { execute: async (...args) => [await query(...args)] };
  const platformStore = {
    rows: query,
    transaction: async run => {
      const before = structuredClone({ users, assignments, audits });
      try { return await run(connection); }
      catch (error) { ({ users, assignments, audits } = before); throw error; }
    },
    insertAudit: async (_db, action, who, subject, detail) => { audits.push({ action, who, subject, detail }); },
  };
  const clients = { platformStore, pool: connection, get: async () => client,
    find: async (db, id, byId, lock) => { assert.equal(db, connection); assert.equal(id, companyId); assert.ok(byId && lock); return client; } };
  return { clients, protectedRecords, sqlCalls, platformStore, users: () => users, assignments: () => assignments, audits: () => audits,
    options: () => portfolioTransferOptions(clients, actor, client),
    transfer: async options => transferPortfolio(clients, actor, client, { targetUserId: targetId, revision: (await portfolioTransferOptions(clients, actor, client)).revision, ...options }) };
}

test('transferência move a empresa, preserva outras carteiras e responsáveis, mantém registros e audita origem/destino', async () => {
  const db = fixture(), records = structuredClone(db.protectedRecords);
  const options = await db.options();
  assert.deepEqual(options.people, [{ id: targetId, name: 'Destino', sector: 'Fiscal' }]);
  assert.deepEqual(options.portfolio.responsibles, [{ id: actorId, name: 'Origem' }]);
  const result = await db.transfer();
  assert.deepEqual(result.transferredTo, { id: targetId, name: 'Destino' });
  assert.deepEqual(JSON.parse(db.users().get(actorId).company_cnpjs), [otherCompany]);
  assert.deepEqual(JSON.parse(db.users().get(targetId).company_cnpjs), [otherCompany, cnpj]);
  assert.deepEqual(db.assignments(), [otherId, targetId]);
  assert.deepEqual(db.protectedRecords, records);
  assert.ok(db.sqlCalls.filter(([sql]) => /^(?:UPDATE|DELETE|INSERT)/.test(sql))
    .every(([sql]) => /platform_users|platform_client_responsibles/.test(sql)));
  assert.equal(db.audits().length, 1);
  assert.deepEqual(db.audits()[0], { action: 'client.portfolio.transfer', who: actorId, subject: companyId,
    detail: { fromUserId: actorId, fromName: 'Origem', toUserId: targetId, toName: 'Destino', actorId,
      companyCnpj: cnpj, transferredAt: result.transferredAt } });
  assert.ok(Number.isFinite(Date.parse(result.transferredAt)));
  const nextOwner = { ...actor, _id: targetId };
  assert.equal((await fiscalCompanyPermissions(db.clients, nextOwner, client)).permissions.canTransferPortfolio, true);
  await assert.rejects(db.options(), { status: 403 });
});

test('permissão de editar cadastro é independente de ser dono e de consultar o Fiscal', async () => {
  const db = fixture();
  assert.deepEqual((await fiscalCompanyPermissions(db.clients, actor, client)).permissions,
    { canConfigure: false, canTransferPortfolio: true });
  const editor = { ...actor, resourceGrants: { clients: { read: true, edit: true } } };
  assert.equal((await fiscalCompanyPermissions(db.clients, editor, client)).permissions.canConfigure, true);
  const blockedAdmin = { ...actor, role: 'admin', resourceGrants: { clients: { read: true, edit: false } } };
  assert.equal((await fiscalCompanyPermissions(db.clients, blockedAdmin, client)).permissions.canConfigure, false);
  const router = createClientAdminRouter({ clients: db.clients });
  await assert.rejects(router.handleHttp({ req: { method: 'PATCH' }, route: '/clients/' + companyId,
    user: actor, readBody: async () => { throw Error('Should fail before reading input'); } }), { status: 403 });
});

test('acesso completo e privilégio admin sem vínculo explícito não autorizam transferir carteira alheia', async () => {
  const db = fixture();
  db.users().get(actorId).company_cnpjs = '[]';
  db.users().get(actorId).company_access_mode = 'all';
  db.assignments().splice(0, 1);
  for (const role of ['member', 'admin']) {
    db.users().get(actorId).role = role;
    await assert.rejects(db.options(), { status: 403 });
    await assert.rejects(transferPortfolio(db.clients, { ...actor, role, companyAccessMode: 'all' }, client,
      { targetUserId: targetId, revision: '0'.repeat(64) }), { status: 403 });
  }
  assert.equal(db.audits().length, 0);
});

test('destino exige pessoa ativa do Fiscal e não contorna lista de visibilidade da empresa', async () => {
  for (const change of [{ active: 0 }, { module_grants: '{"contabil":"manage"}' },
    { module_grants: '{"fiscal":{"level":"view","blockedActions":["fiscalDocumentsRead"]}}' }, { blocked_by_visibility: 1 }]) {
    const db = fixture();
    Object.assign(db.users().get(targetId), change);
    assert.equal((await db.options()).people.length, 0);
    await assert.rejects(db.transfer(), { status: change.blocked_by_visibility ? 404 : 400 });
    assert.equal(db.audits().length, 0);
    assert.ok(JSON.parse(db.users().get(actorId).company_cnpjs).includes(cnpj));
  }
  const db = fixture();
  await assert.rejects(db.transfer({ targetUserId: actorId }), { status: 400 });
});

test('versão obsoleta, conta revogada e limite da carteira abortam antes de gravar', async () => {
  const db = fixture(), revision = (await db.options()).revision;
  db.assignments().push(targetId);
  await assert.rejects(transferPortfolio(db.clients, actor, client, { targetUserId: targetId, revision }), { status: 409 });
  assert.equal(db.audits().length, 0);
  const revoked = fixture(), prior = (await revoked.options()).revision;
  revoked.users().get(actorId).active = 0;
  await assert.rejects(transferPortfolio(revoked.clients, actor, client, { targetUserId: targetId, revision: prior }), { status: 403 });
  const full = fixture();
  full.users().get(targetId).company_cnpjs = JSON.stringify(Array.from({ length: 1000 }, (_, i) => 'company-' + i));
  await assert.rejects(full.transfer(), { status: 409 });
  assert.equal(full.audits().length, 0);
});

test('falha ao gravar auditoria desfaz ambos vínculos da carteira e as atribuições', async () => {
  const db = fixture();
  const original = structuredClone({ people: db.users(), assignments: db.assignments() });
  db.platformStore.insertAudit = async () => { throw Error('Audit unavailable'); };
  await assert.rejects(db.transfer(), /Audit unavailable/);
  assert.deepEqual(db.users(), original.people);
  assert.deepEqual(db.assignments(), original.assignments);
});

test('rotas de transferência exigem consulta fiscal, escopo da empresa e corpo sem campos extras', async () => {
  const db = fixture();
  const reader = createFiscalReader({ clients: db.clients });
  const route = '/fiscal/companies/' + companyId + '/transfer';
  const request = (user = actor, method = 'GET', body = {}) => reader({ req: { method, url: route }, route, user,
    readBody: async () => body, send: (_res, status, data) => ({ status, data }) });
  assert.equal((await request()).data.people[0].id, targetId);
  await assert.rejects(request({ ...actor, moduleGrants: {} }), { status: 403 });
  await assert.rejects(request({ ...actor, companyCnpjs: [] }), { status: 404 });
  await assert.rejects(request(actor, 'PUT'), { status: 405 });
  await assert.rejects(request(actor, 'POST', { targetUserId: targetId, revision: (await db.options()).revision, actorId }), { status: 400 });
});

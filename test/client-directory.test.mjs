import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { assignmentOptions } from '../src/clients/directory-admin.mjs';
import { ClientMySqlStore } from '../src/clients/mysql-store.mjs';

const admin = { _id: randomUUID(), active: true, role: 'admin' };
const member = { _id: randomUUID(), active: true, role: 'member', moduleGrants: { tecnologia: 'manage' } };
const pj = { id: randomUUID(), type: 'pj', cnpj: '11222333000181', document: '11222333000181', active: true };
const pf = { id: randomUUID(), type: 'pf', cnpj: null, document: '53033330059', active: true };
const candidate = { id: member._id, name: 'Equipe', has_avatar: 1, module_grants: '{"fiscal":"edit"}', company_cnpjs: JSON.stringify([pj.cnpj]) };

test('candidatos a responsável distinguem carteira, atribuição e bloqueio pela lista da empresa', async () => {
  const rows = [
    { ...candidate, id: 'manual', company_access_mode: 'selected' },
    { ...candidate, id: 'automatico', company_access_mode: 'all', company_cnpjs: '[]' },
    { ...candidate, id: 'ambos', company_access_mode: 'all' },
    { ...candidate, id: 'excluido', company_access_mode: 'all', blocked_by_visibility: 1 },
    { ...candidate, id: 'admin', role: 'admin', company_cnpjs: '[]' },
  ];
  const clients = { platformStore: { rows: async (sql, params) => {
    if (sql.startsWith('SELECT user_id')) return [{ user_id: 'manual' }];
    assert.match(sql, /v\.user_id=u\.id/);
    assert.ok([pf.id, pj.id].includes(params[0]));
    return rows;
  } } };
  const options = await assignmentOptions(clients, pj);
  assert.deepEqual(options.assignedIds, ['manual']);
  assert.deepEqual(options.portfolioIds, ['manual', 'automatico', 'ambos', 'admin']);
  assert.equal(options.people.find(p => p.id === 'ambos').companyAccessMode, 'all');
  assert.equal(options.people.find(p => p.id === 'excluido').blockedByVisibility, true);
  assert.deepEqual((await assignmentOptions(clients, pf)).portfolioIds, ['automatico', 'ambos', 'admin']);
});
function call(router, route, method = 'GET', body = {}, user = admin) {
  return router.handleHttp({ req: { method }, user, route, logger: console, send: (_, status, data) => ({ status, data }),
    readBody: async () => body, requireAdmin: u => { if (u.role !== 'admin') throw Object.assign(new Error(), { status: 403 }); } });
}

test('carteira é só elegibilidade; responsáveis explícitos servem para PF ou PJ, exigem admin e aceitam revogação', async () => {
  const assignments = new Map();
  const ids = key => assignments.get(key) || [];
  const audit = [];
  const rows = (sql, params = []) => {
    if (sql.startsWith('SELECT 1 AS denied')) return [];
    if (sql.startsWith('SELECT a.client_id')) return [...assignments.entries()].flatMap(([client_id, staff]) => staff.map(() => ({ ...candidate, client_id })));
    if (sql.startsWith('SELECT user_id')) return ids(params[0]).map(user_id => ({ user_id }));
    if (sql.includes('u.id IN')) return params.includes(candidate.id) ? [candidate] : [];
    if (sql.includes('u.company_cnpjs')) return [candidate];
    if (sql.startsWith('DELETE')) { assignments.delete(params[0]); return []; }
    if (sql.startsWith('INSERT')) { assignments.set(params[0], [params[1]]); return []; }
    throw Error(sql);
  };
  const clients = {
    platformStore: { rows: async (...args) => rows(...args), transaction: work => work({ execute: async (...args) => [rows(...args)] }),
      insertAudit: async (_c, action, actorId, id) => audit.push({ action, actorId, id }) },
    list: async () => [pj, pf], get: async id => [pj, pf].find(item => item.id === id),
    find: async (_c, document) => [pj, pf].find(item => item.document === document),
  };
  const router = createClientAdminRouter({ clients });
  const path = '/clients/' + pf.id + '/responsibles';
  const before = await call(router, '/clients');
  assert.ok(before.data.clients.every(c => !c.responsibles.length));
  assert.deepEqual(before.data.permissions, { read:true, create:true, edit:true, delete:true, assign:true, deactivate:true, reactivate:true });
  const options = (await call(router, path)).data;
  assert.deepEqual(options.portfolioIds, []);
  assert.deepEqual((await call(router, '/clients/' + pj.id + '/responsibles')).data.portfolioIds, [member._id]);
  assert.deepEqual(options.assignedIds, []);
  const selection = { userIds: [member._id], revision: options.revision };
  const { data: saved } = await call(router, path, 'PUT', selection);
  assert.deepEqual(saved.responsibles, [{ id: member._id, name: candidate.name, sector: 'Fiscal', origin: 'assigned', avatarUrl: '/v1/platform/maxhub/avatar/' + member._id }]);
  await call(router, path, 'PUT', selection);
  assert.equal(audit.length, 1);
  assert.deepEqual((await call(router, '/clients')).data.clients.map(c => c.responsibles.length), [0, 1]);
  assert.deepEqual((await call(router, path)).data.assignedIds, [member._id]);
  await assert.rejects(call(router, path, 'PUT', { userIds: [randomUUID()] }), { status: 400 });
  await assert.rejects(call(router, path, 'PUT', { userIds: [], revision: options.revision }), { status: 409 });
  await assert.rejects(call(router, path, 'PUT', { userIds: [member._id, member._id] }), { status: 400 });
  for (const [route, method] of [[path, 'GET'], [path, 'PUT'], ['/clients', 'GET'], ['/clients/' + pj.id, 'PATCH'], ['/clients/' + pj.id + '/deactivate', 'POST'], ['/clients/' + pj.id + '/reactivate', 'POST']]) {
    await assert.rejects(call(router, route, method, {}, member), { status: 403 });
  }
  await call(router, path, 'PUT', { userIds: [], revision: saved.revision });
  assert.deepEqual((await call(router, path)).data.assignedIds, []);
});

test('desativar e reativar preservam cadastro incompleto e não reabilitam credenciais revogadas', async () => {
  for (const initial of [pj, pf]) {
    const client = { ...initial };
    const sqlWrites = [], actions = [];
    const connection = { execute: async (sql, params) => {
      if (sql.startsWith('SELECT 1 AS denied')) return [[]];
      sqlWrites.push([sql, params]);
    } };
    const clients = new ClientMySqlStore({ transaction: work => work(connection),
      insertAudit: async (conn, action, actor, id) => {
        assert.equal(conn, connection); actions.push({ action, actor, id }); client.active = action === 'client.reactivate';
      } });
    clients.find = async (conn, id, byId, lock) => {
      assert.equal(conn, connection); assert.ok(byId && lock);
      return id === client.id ? client : null;
    };
    const accessStore = { revokeInTransaction: async (conn, target, actor) => {
      assert.equal(conn, connection); actions.push({ action: 'revoked', actor, id: target.id });
    } };
    const router = createClientAdminRouter({ clients, accessStore });
    const url = '/clients/' + client.id + '/deactivate';
    assert.deepEqual((await call(router, url, 'POST')).data.client, { id: client.id, active: false });
    assert.deepEqual(actions.map(a => a.action), ['revoked', 'client.deactivate']);
    assert.ok(actions.every(a => a.actor === admin._id && a.id === client.id));
    assert.equal(sqlWrites.length, client.cnpj ? 2 : 1);
    assert.ok(sqlWrites.every(([sql, values]) => sql.startsWith('UPDATE platform_') && values.includes(client.id)));
    await call(router, url, 'POST');
    assert.equal(actions.length, 2);
    await assert.rejects(call(router, '/clients/' + randomUUID() + '/deactivate', 'POST'), { status: 404 });
    const reactivate = '/clients/' + client.id + '/reactivate';
    const initialWrites = sqlWrites.length;
    assert.deepEqual((await call(router, reactivate, 'POST')).data.client, { id: client.id, active: true });
    await call(router, reactivate, 'POST');
    assert.deepEqual(actions.map(a => a.action), ['revoked', 'client.deactivate', 'client.reactivate']);
    const updates = sqlWrites.slice(initialWrites);
    assert.equal(updates.length, initialWrites);
    assert.ok(updates.every(([sql, values]) => /^UPDATE platform_(companies|client_profiles) SET active=\?/.test(sql) && values[0] === 1 && values[1] === client.id));
    await assert.rejects(call(router, '/clients/' + randomUUID() + '/reactivate', 'POST'), { status: 404 });
    await assert.rejects(call(router, reactivate, 'GET'), { status: 405 });
    await assert.rejects(call(router, reactivate, 'POST', {}, { ...admin, active: false }), { status: 403 });
  }
});

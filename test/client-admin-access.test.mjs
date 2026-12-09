import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { ClientAdminSessionStore, searchAdminClients } from '../src/clients/admin-session-store.mjs';
import { createClientAccessAdminRouter, createClientPortalRouter } from '../src/clients/access-routes.mjs';
import { ClientWorkspaceStore } from '../src/clients/workspace-store.mjs';
import { ClientDocumentRequestStore } from '../src/clients/document-requests-store.mjs';
import { ClientAvatarStore } from '../src/clients/avatar-store.mjs';
import { ClientNewsLikesStore } from '../src/clients/news-likes-store.mjs';

const adminId = randomUUID();
const companyId = randomUUID();
const otherId = randomUUID();
const internalToken = 'a'.repeat(64);
const otherInternalToken = 'b'.repeat(64);
const customerToken = 'c'.repeat(64);
const internalHash = sha256(internalToken);
const normalCsrf = 'd'.repeat(64);
const requestId = randomUUID();
const file = { name: 'comprovante.pdf', base64: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64') };
const png = { mimeType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==' };

async function harness(t) {
  let now = Date.parse('2026-12-09T13:00:00Z');
  const state = {
    actor: { _id: adminId, name: 'Administrador Maximum', active: true, role: 'admin' },
    clients: [
      { id: companyId, code: '914', name: 'Comércio São João', nickname: 'São João', document: '11222333000181',
        active: true, type: 'pj', modules: ['documentos', 'guias', 'cadastro'], contacts: [] },
      { id: otherId, code: '190', name: 'Outra empresa', document: '99888777000166', active: true, type: 'pj', modules: ['documentos'] },
    ],
    internal: new Map([
      [internalHash, { userId: adminId, expiresAt: new Date(now + 60 * 60_000).toISOString() }],
      [sha256(otherInternalToken), { userId: adminId, expiresAt: new Date(now + 60 * 60_000).toISOString() }],
    ]),
    adminSessions: new Map(), audits: [], writes: [], restricted: false, memberAllowed: true, normalEnded: 0,
  };
  const pool = {
    async query() {},
    async execute(sql, args = []) {
      if (sql.startsWith('SELECT active, role FROM platform_users')) {
        return [[args[0] === state.actor._id ? { active: Number(state.actor.active), role: state.actor.role } : undefined]];
      }
      if (sql.startsWith('SELECT user_id, expires_at FROM platform_sessions')) {
        const record = state.internal.get(args[0]);
        return [[record && Date.parse(record.expiresAt) > +args[1] ? { user_id: record.userId, expires_at: record.expiresAt } : undefined]];
      }
      if (sql.includes('FROM platform_client_restrictions r')) return [state.restricted && !state.memberAllowed ? [{ denied: 1 }] : []];
      if (sql.startsWith('DELETE FROM platform_client_admin_sessions WHERE platform_session_id')) {
        for (const [id, row] of state.adminSessions) if (row.platform_session_id === args[0]) state.adminSessions.delete(id);
        return [[]];
      }
      if (sql.startsWith('DELETE FROM platform_client_admin_sessions WHERE id')) { state.adminSessions.delete(args[0]); return [[]]; }
      if (sql.startsWith('INSERT INTO platform_client_admin_sessions')) {
        const [id, client_id, actor_id, platform_session_id, csrf_token, created_at, expires_at] = args;
        state.adminSessions.set(id, { id, client_id, actor_id, platform_session_id, csrf_token, created_at, expires_at });
        return [[]];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM platform_client_admin_sessions')) {
        const row = state.adminSessions.get(args[0]);
        return [[row && +row.expires_at > +args[1] ? row : undefined]];
      }
      throw new Error('Unexpected SQL: ' + sql);
    },
  };
  const platformStore = {
    pool,
    transaction: callback => callback(pool),
    async findSession(hash) {
      const value = state.internal.get(hash);
      return value && Date.parse(value.expiresAt) > now ? value : null;
    },
    async findUserById(id) { return id === adminId ? { ...state.actor } : null; },
    async scopeUser(user) { return { ...user, hiddenCompanyIds: state.restricted && !state.memberAllowed ? [companyId] : [] }; },
    async insertAudit(_connection, action, actorId, subject, detail = {}) { state.audits.push({ action, actorId, subject, detail }); },
  };
  const clientStore = {
    pool, platformStore,
    async get(id) { return state.clients.find(client => client.id === id || client.document === id) || null; },
    async find(_connection, id) { return this.get(id); },
    async list() { return state.clients; },
    async isRestricted() { return false; },
    async update(id, fields, actorId, { afterWrite }) {
      const record = await this.get(id);
      await afterWrite(pool, record, record);
      Object.assign(record, fields);
      state.writes.push({ kind: 'profile', id, actorId, fields });
      return record;
    },
    async updatePortalModules(id, modules, actorId, verifyScope) {
      await verifyScope(pool);
      (await this.get(id)).modules = modules;
      state.writes.push({ kind: 'modules', id, actorId });
    },
  };
  const adminSessionStore = new ClientAdminSessionStore(platformStore, clientStore);
  async function recordWrite(kind, id, context, input) {
    assert.ok(context?.actorId);
    await context.verifyScope(pool);
    state.writes.push({ kind, id, actorId: context.actorId, input });
    return { id: requestId };
  }
  const workspaceStore = {
    list: async (id, module) => ({ items: [], page: 1, hasMore: false, id, module }),
    getFile: async (id, _module, item) => id === companyId && item === requestId ? { name: file.name, data: Buffer.from(file.base64, 'base64'), size: Buffer.from(file.base64, 'base64').length } : null,
    upload: (id, input, context) => recordWrite('upload', id, context, input),
    publish: (id, module, input, actorId, verifyScope) => recordWrite('publish:' + module, id, { actorId, verifyScope }, input),
    updateItem: (id, module, itemId, input, actorId, verifyScope) => recordWrite('update:' + module, id, { actorId, verifyScope }, { ...input, itemId }),
  };
  const documentRequests = {
    respond: (id, itemId, input, context) => recordWrite('respond', id, context, { ...input, itemId }),
    create: (id, input, actorId, verifyScope) => recordWrite('request-create', id, { actorId, verifyScope }, input),
    update: (id, itemId, input, actorId, verifyScope) => recordWrite('request-update', id, { actorId, verifyScope }, { ...input, itemId }),
  };
  const avatarStore = { get: async () => null,
    save: (id, input, context) => recordWrite('avatar', id, context, input),
    remove: (id, context) => recordWrite('avatar-remove', id, context),
  };
  const accessStore = {
    async getSession(id) { return id === sha256(customerToken) ? { id, clientId: otherId, purpose: 'active', csrfToken: normalCsrf } : null; },
    async getAccount() { return { status: 'active', passwordHash: 'not-changed' }; },
    async deleteSession() { state.normalEnded++; },
  };
  const portal = createClientPortalRouter({ accessStore, clientStore, workspaceStore, documentRequests, avatarStore, adminSessionStore, secureCookies: false, clock: () => now });
  const internal = createClientAccessAdminRouter({ accessStore, clientStore, adminSessionStore, secureCookies: false, clock: () => now });
  const server = http.createServer(async (req, res) => {
    function send(_res, status, value) { _res.writeHead(status, { 'content-type': 'application/json' }); _res.end(JSON.stringify(value)); return true; }
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (await portal(req, res, pathname)) return;
      const user = await platformStore.scopeUser({ ...state.actor });
      if (await internal.handleHttp({ req, res, route: pathname.replace('/v1/platform', ''), user, send,
        requireAdmin() { /* Internal manager permission is broader than master. */ } }) !== false) return;
      send(res, 404, {});
    } catch (error) {
      if (!(error instanceof ApiError)) { send(res, 500, { error: 'TEST_FAILURE', message: error.message }); return; }
      send(res, error.status, { error: error.code, message: error.message });
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  async function request(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
    return { status: response.status, data, cookie: response.headers.get('set-cookie') };
  }
  async function start(id = companyId) {
    const result = await request('/v1/platform/clients/' + id + '/access/admin', { method: 'POST', body: {}, headers: { cookie: 'tributo_session=' + internalToken } });
    assert.equal(result.status, 200, result.data.message);
    const headers = { cookie: result.cookie.split(';')[0] + '; tributo_session=' + internalToken + '; maximumClient=' + customerToken,
      'x-client-admin': '1', 'x-client-admin-company': id };
    const session = await request('/v1/client/session', { headers });
    assert.equal(session.data.administrative, true);
    headers['x-csrf-token'] = session.data.csrfToken;
    return { result, session, headers };
  }
  return { state, request, start, pool, platformStore, clientStore, adminSessionStore, advance: ms => { now += ms; } };
}

test('master procura código/nome sem acentos, com resposta resumida e visibilidade aplicada', async t => {
  const { state, request } = await harness(t);
  const result = await request('/v1/platform/clients/admin-app-search?q=sao%20joao');
  assert.deepEqual(result.data, { clients: [{ id: companyId, code: '914', name: 'Comércio São João', document: '11222333000181', active: true }], hasMore: false });
  assert.equal((await request('/v1/platform/clients/admin-app-search?q=914')).data.clients[0].id, companyId);
  state.restricted = true; state.memberAllowed = false;
  assert.deepEqual((await request('/v1/platform/clients/admin-app-search?q=914')).data.clients, []);
  state.actor.role = 'member';
  assert.equal((await request('/v1/platform/clients/admin-app-search?q=914')).status, 403);
  assert.equal((await request('/v1/platform/clients/' + companyId + '/access/admin', { method: 'POST', body: {} })).status, 403);
});

test('sessão administrativa é própria, tem origem validada e fica ligada ao login interno', async t => {
  const f = await harness(t);
  const path = '/v1/platform/clients/' + companyId + '/access/admin';
  assert.equal((await f.request(path, { method: 'POST', body: {} })).status, 401);
  assert.equal((await f.request(path, { method: 'POST', body: {}, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await f.request(path, { method: 'POST', body: { clientId: otherId } })).status, 400);
  const { result, session, headers } = await f.start();
  assert.equal(result.data.portalUrl, '/cliente?admin=1&empresa=' + companyId);
  assert.equal(result.data.readOnly, false);
  assert.match(result.cookie, /^maximumClientAdmin=[a-f0-9]{64}; Path=\/v1\/client; HttpOnly; SameSite=Strict; Max-Age=3600$/);
  assert.equal(session.data.assisted, false);
  assert.equal(session.data.administration.actorName, f.state.actor.name);
  assert.deepEqual(session.data.modules.map(module => module.id), ['documentos', 'guias', 'cadastro']);
  assert.equal(f.state.audits[0].actorId, adminId);
  const ordinary = await f.request('/v1/client/session', { headers: { cookie: headers.cookie } });
  assert.equal(ordinary.data.client.id, otherId, 'O cookie administrativo não substitui a sessão normal do cliente');
  const differentLogin = { ...headers, cookie: headers.cookie.replace(internalToken, otherInternalToken) };
  assert.equal((await f.request('/v1/client/session', { headers: differentLogin })).data.client, null);
});

test('empresa é obrigatória e troca de cookie não redireciona escrita de outra aba', async t => {
  const f = await harness(t);
  const first = await f.start();
  const withoutCompany = { ...first.headers }; delete withoutCompany['x-client-admin-company'];
  assert.equal((await f.request('/v1/client/session', { headers: withoutCompany })).data.client, null);
  const wrongCompany = { ...first.headers, 'x-client-admin-company': otherId };
  assert.equal((await f.request('/v1/client/profile', { headers: wrongCompany })).status, 401);
  const second = await f.start(otherId);
  const changedCookie = { ...first.headers, cookie: second.headers.cookie };
  assert.equal((await f.request('/v1/client/modules/documentos', { method: 'POST', body: { file }, headers: changedCookie })).status, 401);
  assert.equal((await f.request('/v1/client/session', { headers: first.headers })).data.client, null);
  assert.equal(f.state.writes.length, 0);
});

test('revogação, papel, atividade, escopo e expiração cortam o acesso administrativo', async t => {
  const f = await harness(t);
  const { headers } = await f.start();
  const check = async expected => assert.equal((await f.request('/v1/client/session', { headers })).data.administrative, expected);
  const initialInternal = f.state.internal.get(internalHash);
  f.state.internal.delete(internalHash); await check(false);
  f.state.internal.set(internalHash, initialInternal); await check(true);
  f.state.actor.active = false; await check(false); f.state.actor.active = true;
  f.state.actor.role = 'member'; await check(false); f.state.actor.role = 'admin';
  f.state.clients[0].active = false; await check(false); f.state.clients[0].active = true;
  f.state.restricted = true; f.state.memberAllowed = false; await check(false);
  f.state.memberAllowed = true; await check(true);
  f.advance(60 * 60_000 + 1); await check(false);
});

test('edições administrativas exigem CSRF e preservam empresa e autoria do administrador', async t => {
  const f = await harness(t);
  const { headers } = await f.start();
  const withoutCsrf = { ...headers }; delete withoutCsrf['x-csrf-token'];
  assert.equal((await f.request('/v1/client/modules/documentos', { method: 'POST', body: { file }, headers: withoutCsrf })).status, 403);
  assert.equal((await f.request('/v1/client/modules/documentos', { method: 'POST', body: { file }, headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await f.request('/v1/client/modules/documentos', { method: 'POST', body: { file, clientId: otherId }, headers })).status, 201);
  assert.equal((await f.request('/v1/client/document-requests/' + requestId + '/respond', { method: 'POST', body: { file }, headers })).status, 200);
  assert.equal((await f.request('/v1/client/avatar', { method: 'POST', body: png, headers })).status, 200);
  assert.equal((await f.request('/v1/client/admin/profile', { method: 'PATCH', body: { nickname: 'Novo nome' }, headers })).status, 200);
  assert.equal((await f.request('/v1/client/admin/profile', { method: 'PATCH', body: { document: '99888777000166' }, headers })).status, 400);
  assert.equal((await f.request('/v1/client/admin/workspace/guias', { method: 'POST', body: { title: 'Guia' }, headers })).status, 201);
  assert.equal((await f.request('/v1/client/admin/document-requests', { method: 'POST', body: { title: 'Pedido' }, headers })).status, 201);
  assert.equal((await f.request('/v1/client/admin/document-requests/' + requestId, { method: 'PATCH', body: { title: 'Revisão' }, headers })).status, 200);
  assert.ok(f.state.writes.every(write => write.id === companyId && write.actorId === adminId));
  const before = f.state.writes.length;
  assert.equal((await f.request('/v1/client/admin/workspace/financeiro', { method: 'POST', body: { title: 'Cobrança' }, headers })).status, 403);
  assert.equal(f.state.writes.length, before);
  const customerHeaders = { cookie: 'maximumClient=' + customerToken, 'x-csrf-token': normalCsrf };
  assert.equal((await f.request('/v1/client/admin/profile', { headers: customerHeaders })).status, 403);
  assert.equal((await f.request('/v1/client/admin/modules', { method: 'PUT', body: { modules: [] }, headers: customerHeaders })).status, 403);
});

test('downloads exigem contexto administrativo completo e saída mantém a conta e o login interno', async t => {
  const f = await harness(t);
  const { headers } = await f.start();
  const binary = await f.request('/v1/client/modules/documentos/' + requestId + '/arquivo?admin=1&empresa=' + companyId,
    { headers: { cookie: headers.cookie } });
  assert.equal(binary.status, 200);
  assert.match(binary.data, /PDF/);
  const conflicting = await f.request('/v1/client/profile?admin=1&empresa=' + otherId, { headers });
  assert.equal(conflicting.status, 401);
  const password = await f.request('/v1/client/change-password', { method: 'POST', body: {}, headers });
  assert.equal(password.status, 403); assert.equal(password.data.error, 'CLIENT_ADMIN_PASSWORD');
  const left = await f.request('/v1/client/logout', { method: 'POST', body: {}, headers });
  assert.equal(left.status, 200);
  assert.match(left.cookie, /^maximumClientAdmin=;.*Max-Age=0$/);
  assert.equal(f.state.normalEnded, 0);
  assert.ok(f.state.internal.has(internalHash));
  assert.equal(f.state.audits.at(-1).action, 'client.admin.end');
  assert.equal((await f.request('/v1/client/session', { headers })).data.client, null);
});

test('verificação transacional recusa privilégios ou módulos removidos entre leitura e escrita', async t => {
  const f = await harness(t);
  const { headers } = await f.start();
  const token = headers.cookie.split(';')[0].split('=')[1];
  const session = await f.adminSessionStore.get(sha256(token), new Date('2026-12-09T13:00:00Z'));
  await f.adminSessionStore.verifyWrite(session, f.pool, new Date('2026-12-09T13:00:00Z'), 'documentos');
  f.state.actor.role = 'member';
  await assert.rejects(f.adminSessionStore.verifyWrite(session, f.pool, new Date('2026-12-09T13:00:00Z')), { status: 401 });
  f.state.actor.role = 'admin'; f.state.clients[0].modules = [];
  await assert.rejects(f.adminSessionStore.verifyWrite(session, f.pool, new Date('2026-12-09T13:00:00Z'), 'documentos'), { code: 'CLIENT_MODULE_FORBIDDEN' });
  f.state.internal.delete(internalHash);
  await assert.rejects(f.adminSessionStore.verifyWrite(session, f.pool, new Date('2026-12-09T13:00:00Z')), { status: 401 });
});

test('busca não retorna lista completa sem termo e limita os resultados', async () => {
  const actor = { _id: adminId, role: 'admin', active: true };
  let calls = 0;
  const clients = { list: async () => { calls++; return Array.from({ length: 40 }, (_, i) => ({ id: randomUUID(), code: String(i), name: 'Empresa ' + i, document: '11222333000181', active: true })); } };
  assert.deepEqual(await searchAdminClients(clients, actor, ''), { clients: [], hasMore: false });
  assert.equal(calls, 0);
  const result = await searchAdminClients(clients, actor, 'Empresa');
  assert.equal(result.clients.length, 30); assert.equal(result.hasMore, true);
  await assert.rejects(searchAdminClients(clients, actor, 'a'.repeat(121)), { code: 'CLIENT_ADMIN_SEARCH' });
});

test('stores de upload, resposta, foto e curtida auditam o administrador na mesma transação', async () => {
  const audits = []; const queries = []; let checks = 0;
  const connection = { async execute(sql, args = []) {
    queries.push({ sql, args });
    if (sql.startsWith('SELECT id,status FROM platform_client_document_requests')) return [[{ id: requestId, status: 'pendente' }]];
    if (sql.startsWith('SELECT COALESCE(MAX(version)')) return [[{ latest: 1 }]];
    if (sql.includes('information_schema.TABLE_CONSTRAINTS')) return [[{ CONSTRAINT_NAME: 'fk_portal_avatar_account' }]];
    return [[]];
  }, async query(sql) { queries.push({ sql }); } };
  const platform = { pool: connection, transaction: callback => callback(connection),
    insertAudit: async (_connection, action, actorId, subject) => { assert.equal(_connection, connection); audits.push({ action, actorId, subject }); } };
  const context = { actorId: adminId, verifyScope: async db => { assert.equal(db, connection); checks++; } };
  await new ClientWorkspaceStore(platform).upload(companyId, { file }, context);
  await new ClientDocumentRequestStore(platform).respond(companyId, requestId, file, context);
  const avatars = new ClientAvatarStore(platform);
  await avatars.initialize();
  assert.ok(queries.some(query => query.sql === 'ALTER TABLE platform_client_portal_avatars DROP FOREIGN KEY fk_portal_avatar_account'));
  await avatars.save(companyId, { mimeType: 'image/png', bytes: Buffer.from(png.base64, 'base64') }, context);
  await avatars.remove(companyId, context);
  await new ClientNewsLikesStore(platform).set(companyId, 'https://www.gov.br/receitafederal/noticia', true, context);
  assert.equal(checks, 5);
  assert.equal(audits.length, 5);
  assert.ok(audits.every(audit => audit.actorId === adminId && audit.subject === companyId));
  assert.ok(queries.some(query => query.sql.startsWith('INSERT INTO platform_client_document_request_events') && query.args[3] === 'equipe'));
  assert.ok(!queries.some(query => /^(?:INSERT|UPDATE|DELETE).*platform_client_accounts/.test(query.sql)), 'Administrar foto não ativa conta nem troca senha');
});

test('edição parcial de solicitação preserva arquivo, versões e status e valida correção', async () => {
  const queries = []; const audits = []; let allowed = true;
  const existing = { id: requestId, department: 'sucesso', purpose: 'abertura', title: 'Contrato',
    description: 'Envie o contrato', due_date: '2026-12-20', status: 'aguardando-aprovacao' };
  const connection = { async execute(sql, args = []) {
    queries.push({ sql, args });
    if (sql.startsWith('SELECT id,department,purpose,title')) return [[existing]];
    return [[]];
  } };
  const platform = { pool: connection, transaction: callback => callback(connection),
    async insertAudit(_db, action, actorId, subject, detail) { audits.push({ action, actorId, subject, detail }); } };
  const store = new ClientDocumentRequestStore(platform);
  const verify = async db => { assert.equal(db, connection); if (!allowed) throw new ApiError(403, 'FORBIDDEN', 'Revogado'); };
  const changed = await store.update(companyId, requestId, { title: 'Contrato atualizado' }, adminId, verify);
  assert.deepEqual(changed, { id: requestId, title: 'Contrato atualizado', description: existing.description,
    department: existing.department, purpose: existing.purpose, dueDate: existing.due_date, status: existing.status });
  assert.equal(audits[0].actorId, adminId);
  assert.deepEqual(audits[0].detail.fields, ['title']);
  const update = queries.find(query => query.sql.startsWith('UPDATE platform_client_document_requests'));
  assert.ok(update); assert.ok(!/response_filename|response_content|response_size/.test(update.sql));
  assert.ok(!queries.some(query => query.sql.includes('platform_client_document_request_files')));
  assert.ok(queries.some(query => query.sql.startsWith('INSERT INTO platform_client_document_request_events')));
  await assert.rejects(store.update(companyId, requestId, { status: 'correcao-solicitada' }, adminId, verify), { code: 'CLIENT_DOCUMENT_REQUEST_INVALID' });
  await assert.rejects(store.update(companyId, requestId, { department: 'admin' }, adminId, verify), { code: 'CLIENT_DOCUMENT_REQUEST_INVALID' });
  await assert.rejects(store.update(companyId, requestId, { clientId: otherId }, adminId, verify), { code: 'CLIENT_DOCUMENT_REQUEST_INVALID' });
  const corrected = await store.update(companyId, requestId, { status: 'correcao-solicitada', note: 'Falta assinatura.' }, adminId, verify);
  assert.equal(corrected.status, 'correcao-solicitada');
  const count = queries.length; allowed = false;
  await assert.rejects(store.update(companyId, requestId, { title: 'Não deve salvar' }, adminId, verify), { code: 'FORBIDDEN' });
  assert.equal(queries.length, count, 'Autorização é revalidada antes de acessar ou alterar o pedido.');
});

test('mutação de foto/curtida com autorização revogada não grava nem audita sucesso', async () => {
  const queries = []; const audits = [];
  const connection = { execute: async sql => { queries.push(sql); return [[]]; } };
  const platform = { pool: connection, transaction: callback => callback(connection), insertAudit: async () => audits.push('audit') };
  const revoked = { actorId: adminId, verifyScope: async () => { throw new ApiError(401, 'UNAUTHORIZED', 'Revogado'); } };
  const avatar = new ClientAvatarStore(platform);
  await assert.rejects(avatar.save(companyId, { mimeType: 'image/png', bytes: Buffer.from(png.base64, 'base64') }, revoked), { code: 'UNAUTHORIZED' });
  await assert.rejects(avatar.remove(companyId, revoked), { code: 'UNAUTHORIZED' });
  await assert.rejects(new ClientNewsLikesStore(platform).set(companyId, 'https://www.gov.br/receitafederal/noticia', true, revoked), { code: 'UNAUTHORIZED' });
  assert.equal(queries.length, 0); assert.equal(audits.length, 0);
});

test('editar título ou prazo em correção preserva a instrução real exibida ao cliente', async () => {
  const originalNote = 'Assine o contrato na última página e envie novamente.';
  const events = [{ status: 'correcao-solicitada', note: originalNote }];
  const record = { id: requestId, department: 'sucesso', purpose: 'abertura', title: 'Contrato',
    description: 'Envie o contrato', due_date: '2026-12-20', status: 'correcao-solicitada' };
  const connection = { async execute(sql, args = []) {
    if (sql.startsWith('SELECT id,department,purpose,title') && sql.includes('FOR UPDATE')) return [[{ ...record }]];
    if (sql.includes('AS correction_note')) {
      const correction = events.filter(event => event.status === 'correcao-solicitada').at(-1);
      return [[{ ...record, correction_note: correction?.note || null }]];
    }
    if (sql.startsWith('UPDATE platform_client_document_requests')) {
      [record.department, record.purpose, record.title, record.description, record.due_date, record.status] = args;
      return [[]];
    }
    if (sql.startsWith('INSERT INTO platform_client_document_request_events')) {
      events.push({ status: args[6], note: args[7] });
      return [[]];
    }
    throw new Error('Unexpected SQL: ' + sql);
  } };
  const store = new ClientDocumentRequestStore({ pool: connection, transaction: callback => callback(connection), insertAudit: async () => {} });
  store.history = async () => [];
  store.versions = async () => [];
  const verify = async db => assert.equal(db, connection);
  await store.update(companyId, requestId, { title: 'Contrato social', dueDate: '2026-12-28' }, adminId, verify);
  assert.equal(record.status, 'correcao-solicitada');
  assert.equal(events.at(-1).status, null);
  assert.equal((await store.list(companyId)).items[0].correctionNote, originalNote);
  assert.equal((await store.detail(companyId, requestId)).item.correctionNote, originalNote);
  await store.update(companyId, requestId, { dueDate: '2027-01-05', note: '' }, adminId, verify);
  assert.equal((await store.detail(companyId, requestId)).item.correctionNote, originalNote);
  const revised = 'Envie todas as páginas assinadas.';
  await store.update(companyId, requestId, { status: 'correcao-solicitada', note: revised }, adminId, verify);
  assert.equal((await store.list(companyId)).items[0].correctionNote, revised);
  assert.equal((await store.detail(companyId, requestId)).item.correctionNote, revised);
});

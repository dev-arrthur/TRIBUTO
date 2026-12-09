import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { hashPassword } from '../src/platform/auth.mjs';
import { ClientBranchStore } from '../src/clients/branch-store.mjs';
import { companyId, requestedClientCompany, validateBranchLink } from '../src/clients/branch-context.mjs';
import { ClientAdminSessionStore } from '../src/clients/admin-session-store.mjs';
import { createClientAccessAdminRouter, createClientPortalRouter } from '../src/clients/access-routes.mjs';

const MAIN = '11111111-1111-1111-1111-111111111111';
const BRANCH = '22222222-2222-2222-2222-222222222222';
const UNLINKED = '33333333-3333-3333-3333-333333333333';
const INACTIVE = '44444444-4444-4444-4444-444444444444';
const RESTRICTED = '55555555-5555-5555-5555-555555555555';
const ACTOR = '66666666-6666-6666-6666-666666666666';
const FILE = '77777777-7777-7777-7777-777777777777';
const MAIN_FILE = '88888888-8888-8888-8888-888888888888';
const TOKEN = 'a'.repeat(64);
const INTERNAL = 'b'.repeat(64);
const CSRF = 'c'.repeat(64);
const ASSIST = 'd'.repeat(64);
const PASSWORD = 'Minha senha principal de 2026';
const FILE_BODY = { name: 'documento.pdf', base64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') };

async function harness(t) {
  const now = Date.parse('2026-12-09T13:00:00Z');
  const state = {
    now, actor: { _id: ACTOR, active: true, role: 'admin', name: 'Master' },
    clients: new Map([
      [MAIN, { id: MAIN, document: '11222333000181', name: 'Grupo Exemplo Matriz', nickname: 'Exemplo matriz', code: '100', type: 'pj', active: true, modules: ['financeiro','documentos','guias','cadastro'], groupName: 'Exemplo' }],
      [BRANCH, { id: BRANCH, document: '11222333000262', name: 'Grupo Exemplo Filial', nickname: 'Exemplo filial', code: '101', type: 'pj', active: true, modules: ['financeiro','documentos','guias','cadastro'], groupName: 'Exemplo' }],
      [UNLINKED, { id: UNLINKED, document: '11222333000343', name: 'Grupo Exemplo sem vínculo', nickname: 'Exemplo livre', code: '102', type: 'pj', active: true, modules: ['financeiro','documentos','cadastro'], groupName: 'Exemplo' }],
      [INACTIVE, { id: INACTIVE, document: '99888777000166', name: 'Inativa', code: '103', type: 'pj', active: false, modules: ['documentos'] }],
      [RESTRICTED, { id: RESTRICTED, document: '99888777000247', name: 'Restrita', code: '104', type: 'pj', active: true, modules: ['documentos'] }],
    ]),
    links: new Map([[BRANCH, MAIN], [INACTIVE, MAIN], [RESTRICTED, MAIN]]),
    restricted: new Set([RESTRICTED]), hidden: new Set([RESTRICTED]),
    sessions: new Map(), adminSessions: new Map(), audits: [], writes: [], reads: [], passwordWrites: [], accountReads: [],
    beforeWrite: null, afterRead: null, internalActive: true, assistedActive: true, billingError: null, billingResult: null,
  };
  state.account = { clientId: MAIN, status: 'active', passwordHash: await hashPassword(PASSWORD, 15), activationHash: null };
  state.sessions.set(sha256(TOKEN), { id: sha256(TOKEN), clientId: MAIN, purpose: 'active', csrfToken: CSRF, expiresAt: now + 3600_000 });
  const pool = {
    async query() {},
    async execute(statement, args = []) {
      const sql = statement.replace(/\s+/g, ' ').trim();
      if (sql.startsWith('INSERT IGNORE INTO platform_client_branch_locks') || sql.startsWith('SELECT id FROM platform_client_branch_locks')) return [[{ id: 1 }]];
      if (sql.startsWith('SELECT active, role FROM platform_users')) return [[{ active: Number(state.actor.active), role: state.actor.role }]];
      if (sql.includes('FROM platform_client_restrictions r')) return [state.hidden.has(args[1]) ? [{ denied: 1 }] : []];
      if (sql.startsWith('SELECT 1 FROM platform_client_restrictions')) return [state.restricted.has(args[0]) ? [{ 1: 1 }] : []];
      if (sql.startsWith('SELECT principal_id,branch_id FROM platform_client_branches')) {
        let rows = [...state.links].map(([branch_id, principal_id]) => ({ principal_id, branch_id }));
        if (sql.includes('WHERE principal_id IN')) rows = rows.filter(row => args.includes(row.principal_id) || args.includes(row.branch_id));
        else if (sql.includes('WHERE principal_id=? AND branch_id=?')) rows = rows.filter(row => row.principal_id === args[0] && row.branch_id === args[1]);
        else if (sql.includes('WHERE principal_id=?')) rows = rows.filter(row => row.principal_id === args[0]);
        else if (sql.includes('WHERE branch_id=?')) rows = rows.filter(row => row.branch_id === args[0]);
        return [rows];
      }
      if (sql.startsWith('INSERT INTO platform_client_branches')) {
        assert.equal(state.links.has(args[1]), false);
        state.links.set(args[1], args[0]); return [[]];
      }
      if (sql.startsWith('DELETE FROM platform_client_branches')) { if (state.links.get(args[1]) === args[0]) state.links.delete(args[1]); return [[]]; }
      if (sql.startsWith('SELECT user_id, expires_at FROM platform_sessions')) return [state.internalActive && args[0] === sha256(INTERNAL) ? [{ user_id: ACTOR, expires_at: new Date(state.now + 3600_000) }] : []];
      if (sql.startsWith('DELETE FROM platform_client_admin_sessions WHERE platform_session_id')) {
        for (const [id, row] of state.adminSessions) if (row.platform_session_id === args[0]) state.adminSessions.delete(id);
        return [[]];
      }
      if (sql.startsWith('INSERT INTO platform_client_admin_sessions')) {
        const [id, client_id, actor_id, platform_session_id, csrf_token, created_at, expires_at] = args;
        state.adminSessions.set(id, { id, client_id, actor_id, platform_session_id, csrf_token, created_at, expires_at }); return [[]];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM platform_client_admin_sessions')) {
        const row = state.adminSessions.get(args[0]); return [[row && +row.expires_at > +args[1] ? row : undefined]];
      }
      if (sql.startsWith('DELETE FROM platform_client_admin_sessions WHERE id')) { state.adminSessions.delete(args[0]); return [[]]; }
      throw new Error('Unexpected SQL: ' + sql);
    },
  };
  const platformStore = {
    pool,
    transaction: callback => callback(pool),
    async insertAudit(_connection, action, actorId, subject, detail = {}) { state.audits.push({ action, actorId, subject, detail }); },
    async findUserById(id) { return id === ACTOR ? { ...state.actor } : null; },
    async scopeUser(actor) { return { ...actor, hiddenCompanyIds: [...state.hidden] }; },
    async findSession(id) { return state.internalActive && id === sha256(INTERNAL) ? { userId: ACTOR } : null; },
  };
  const clientStore = {
    pool, platformStore,
    async get(id) {
      const value = state.clients.get(id) || [...state.clients.values()].find(client => client.document === id);
      return value ? { ...value, modules: [...value.modules] } : null;
    },
    async find(_connection, id) { return this.get(id); },
    async list() { return [...state.clients.values()].map(client => ({ ...client })); },
    async isRestricted(id) { return state.restricted.has(id); },
  };
  const accessStore = {
    async getAccount(id) { state.accountReads.push(id); return id === MAIN ? { ...state.account } : null; },
    async getSession(id, date) { const value = state.sessions.get(id); return value && value.expiresAt > +date ? { ...value } : null; },
    async deleteSession(id) { state.sessions.delete(id); },
    async reserveAttempt() { return 1; },
    async clearAttempts() {},
    async startSession(account, session) { state.sessions.set(session.id, { ...session, clientId: account.clientId, expiresAt: +session.expiresAt }); return true; },
    async completePassword(account, _session, hash) { state.passwordWrites.push(account.clientId); state.account.passwordHash = hash; state.sessions.clear(); return true; },
  };
  const branchStore = new ClientBranchStore(platformStore, clientStore, accessStore);
  const adminSessionStore = new ClientAdminSessionStore(platformStore, clientStore);
  const assistanceStore = {
    pool, platformStore,
    async get(id) { return state.assistedActive && id === sha256(ASSIST) ? { id, clientId: MAIN, actorId: ACTOR, actor: { ...state.actor }, csrfToken: CSRF, expiresAt: new Date(now + 600_000).toISOString() } : null; },
  };
  async function write(kind, id, context) {
    await state.beforeWrite?.();
    assert.equal(typeof context?.verifyScope, 'function');
    await context.verifyScope(pool);
    state.writes.push({ kind, id, actorId: context.actorId });
    return { id: FILE };
  }
  async function read(kind, owner) { state.reads.push({ kind, owner }); await state.afterRead?.(kind, owner); }
  async function attachment(kind, owner, id) {
    await read(kind, owner);
    if ((id === FILE && owner !== BRANCH) || (id === MAIN_FILE && owner !== MAIN) || ![FILE, MAIN_FILE].includes(id)) return null;
    const data = Buffer.from(owner === BRANCH ? 'arquivo da filial' : 'arquivo da matriz');
    return { name: 'documento.pdf', data, size: data.length };
  }
  const workspaceStore = {
    async list(owner, module, page) { await read('module:' + module, owner); return { items: [{ id: owner, title: owner }], page, hasMore: false }; },
    getFile: (owner, _module, id) => attachment('workspace-file', owner, id),
    upload: (id, _input, context) => write('upload', id, context),
  };
  const documentRequests = {
    async list(owner, page) { await read('requests', owner); return { items: [{ id: FILE, owner }], page, hasMore: false }; },
    async detail(owner, id) { await read('request-detail', owner); return { item: { id, owner } }; },
    getFile: (owner, id) => attachment('request-file', owner, id),
    respond: (owner, _id, _file, context) => write('respond', owner, context),
  };
  const avatarStore = {
    async get(owner) { await read('avatar', owner); return { mimeType: 'image/png', bytes: Buffer.from('foto:' + owner) }; },
    remove: (owner, context) => write('avatar-delete', owner, context),
  };
  const marketingStoriesStore = {
    async image() { await read('story-image', BRANCH); return { mimeType: 'image/png', bytes: Buffer.from('story') }; },
  };
  const financeService = {
    async portalBilling(owner, options) {
      await options.authorize(pool, await clientStore.get(owner)); await read('finance-billing', owner);
      if (state.billingError) throw state.billingError;
      return state.billingResult || { status: 'ready', receivables: { items: [{ id: FILE, owner }] }, nfse: { items: [] }, sync: { partial: false } };
    },
    async portalList(owner, kind, page, options) { await options.authorize(pool, await clientStore.get(owner)); await read('finance:' + kind, owner); return { items: [{ id: FILE, owner }], page, hasMore: false }; },
    async portalDocument(owner, kind, id, format, options) {
      await options.authorize(pool, await clientStore.get(owner)); const file = await attachment('finance-file', owner, id);
      return file ? { bytes: file.data, fileName: 'documento.' + format, mimeType: format === 'pdf' ? 'application/pdf' : 'application/xml' } : null;
    },
  };
  const router = createClientPortalRouter({ accessStore, branchStore, clientStore, adminSessionStore, assistanceStore, workspaceStore, documentRequests, avatarStore, marketingStoriesStore, financeService, secureCookies: false, clock: () => state.now });
  const internal = createClientAccessAdminRouter({ accessStore, branchStore, clientStore, adminSessionStore, secureCookies: false, clock: () => state.now });
  const server = http.createServer(async (req, res) => {
    const send = (_res, status, data) => { _res.writeHead(status, { 'content-type': 'application/json' }); _res.end(JSON.stringify(data)); return true; };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (await router(req, res, url.pathname)) return;
      if (await internal.handleHttp({ req, res, route: url.pathname.replace('/v1/platform', ''), user: await platformStore.scopeUser({ ...state.actor }), send,
        requireAdmin(actor) { if (actor.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'Restrito'); } })) return;
      send(res, 404, {});
    } catch (error) { send(res, error.status || 500, { error: error.code || 'TEST_FAILURE', message: error.message }); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  async function request(path, { method = 'GET', body, headers = {} } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, { method, headers: { 'content-type': 'application/json', cookie: 'maximumClient=' + TOKEN, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text(), cookie: response.headers.get('set-cookie') };
  }
  async function adminStart(id = MAIN) {
    const result = await request('/v1/platform/clients/' + id + '/access/admin', { method: 'POST', body: {}, headers: { cookie: 'tributo_session=' + INTERNAL } });
    assert.equal(result.status, 200, result.data.message);
    const headers = { cookie: result.cookie.split(';')[0] + '; tributo_session=' + INTERNAL, 'x-client-admin': '1', 'x-client-admin-company': id };
    const session = await request('/v1/client/session', { headers });
    assert.equal(session.status, 200, session.data.message);
    return { headers: { ...headers, 'x-csrf-token': session.data.csrfToken }, session: session.data };
  }
  return { state, request, branchStore, adminStart };
}

test('o contexto aceita somente UUID único e rejeita divergência entre cabeçalho e URL', () => {
  assert.equal(companyId(MAIN.toUpperCase()), MAIN);
  assert.equal(requestedClientCompany({ headers: {}, url: '/v1/client/session' }), null);
  assert.equal(requestedClientCompany({ headers: { 'x-client-company': BRANCH }, url: '/v1/client/avatar?empresa=' + BRANCH }), BRANCH);
  for (const req of [
    { headers: { 'x-client-company': '11222333000262' }, url: '/v1/client/session' },
    { headers: { 'x-client-company': MAIN }, url: '/v1/client/avatar?empresa=' + BRANCH },
    { headers: {}, url: '/v1/client/avatar?empresa=' + MAIN + '&empresa=' + MAIN },
  ]) assert.throws(() => requestedClientCompany(req), error => error.code === 'CLIENT_COMPANY_INPUT');
});

test('vínculos explícitos impedem ciclos, duplicações, encadeamento, duas matrizes e excesso de filiais', () => {
  const rows = [{ principal_id: MAIN, branch_id: BRANCH }];
  assert.throws(() => validateBranchLink([], MAIN, MAIN), { code: 'CLIENT_BRANCH_SELF' });
  assert.throws(() => validateBranchLink(rows, MAIN, BRANCH), { code: 'CLIENT_BRANCH_EXISTS' });
  assert.throws(() => validateBranchLink(rows, BRANCH, MAIN), { code: 'CLIENT_BRANCH_NOT_PRINCIPAL' });
  assert.throws(() => validateBranchLink(rows, BRANCH, UNLINKED), { code: 'CLIENT_BRANCH_NOT_PRINCIPAL' });
  assert.throws(() => validateBranchLink(rows, UNLINKED, BRANCH), { code: 'CLIENT_BRANCH_ALREADY_LINKED' });
  assert.throws(() => validateBranchLink(rows, UNLINKED, MAIN), { code: 'CLIENT_BRANCH_HIERARCHY' });
  assert.throws(() => validateBranchLink(Array.from({ length: 50 }, () => ({ principal_id: MAIN, branch_id: randomUUID() })), MAIN, UNLINKED), { code: 'CLIENT_BRANCH_LIMIT' });
  assert.doesNotThrow(() => validateBranchLink(rows, MAIN, UNLINKED));
});

test('a principal lista somente filiais autorizadas ativas; mesma raiz CNPJ ou grupo não concede acesso', async t => {
  const { state, request } = await harness(t);
  const list = await request('/v1/client/companies');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.companies.map(company => company.id), [MAIN, BRANCH]);
  assert.equal((await request('/v1/client/session', { headers: { 'x-client-company': UNLINKED } })).status, 403);
  assert.equal((await request('/v1/client/session', { headers: { 'x-client-company': INACTIVE } })).status, 403);
  assert.equal((await request('/v1/client/session', { headers: { 'x-client-company': RESTRICTED } })).status, 403);
  assert.ok(state.accountReads.every(id => id === MAIN), 'a conta da filial não é usada como credencial');
});

test('troca normal exige CSRF e mantém cookie, credenciais e abas independentes', async t => {
  const { state, request } = await harness(t);
  const denied = await request('/v1/client/companies/context', { method: 'POST', body: { companyId: BRANCH } });
  assert.equal(denied.status, 403); assert.equal(denied.data.error, 'CSRF');
  const swapped = await request('/v1/client/companies/context', { method: 'POST', body: { companyId: BRANCH }, headers: { 'x-csrf-token': CSRF, 'x-client-company': MAIN } });
  assert.equal(swapped.status, 200, swapped.data.message);
  assert.equal(swapped.cookie, null);
  assert.equal(swapped.data.client.id, BRANCH);
  assert.equal(swapped.data.principalClient.id, MAIN);
  assert.deepEqual(swapped.data.companyContext, { principalId: MAIN, currentId: BRANCH, isBranch: true, canSwitch: true });
  assert.equal(swapped.data.csrfToken, CSRF);
  assert.equal(state.sessions.get(sha256(TOKEN)).clientId, MAIN);
  assert.equal((await request('/v1/client/session')).data.client.id, MAIN);
  assert.equal((await request('/v1/client/session', { headers: { 'x-client-company': BRANCH } })).data.client.id, BRANCH);
  assert.ok(state.audits.some(entry => entry.action === 'client.branch.context' && entry.actorId === MAIN && entry.subject === BRANCH));
  assert.equal((await request('/v1/client/companies/context', { method: 'POST', body: { companyId: UNLINKED }, headers: { 'x-csrf-token': CSRF } })).status, 403);
});

test('login informa principal e alteração de senha na filial altera somente a credencial principal', async t => {
  const { state, request } = await harness(t);
  const login = await request('/v1/client/login', { method: 'POST', body: { username: state.clients.get(MAIN).document, password: PASSWORD } });
  assert.equal(login.status, 200, login.data.message);
  assert.equal(login.data.principalClient.id, MAIN);
  assert.equal(login.data.companyContext.currentId, MAIN);
  const changed = await request('/v1/client/change-password', { method: 'POST', body: { currentPassword: PASSWORD, newPassword: 'Outra senha principal muito segura 2026' }, headers: { 'x-client-company': BRANCH, 'x-csrf-token': CSRF } });
  assert.equal(changed.status, 200, changed.data.message);
  assert.deepEqual(state.passwordWrites, [MAIN]);
});

test('módulos, perfil, documentos, arquivos e fotos pertencem somente ao contexto selecionado', async t => {
  const { request } = await harness(t);
  const headers = { 'x-client-company': BRANCH };
  assert.equal((await request('/v1/client/profile', { headers })).data.profile.document, '11222333000262');
  assert.equal((await request('/v1/client/modules/documentos?empresa=' + BRANCH, { headers })).data.data.items[0].id, BRANCH);
  assert.equal((await request('/v1/client/document-requests?empresa=' + BRANCH, { headers })).data.items[0].owner, BRANCH);
  assert.equal((await request('/v1/client/document-requests/' + FILE, { headers })).data.item.owner, BRANCH);
  for (const path of [
    '/v1/client/modules/documentos/' + FILE + '/arquivo',
    '/v1/client/document-requests/' + FILE + '/arquivo',
    '/v1/client/document-requests/' + FILE + '/versions/' + MAIN_FILE + '/arquivo',
  ]) {
    assert.equal((await request(path + '?empresa=' + BRANCH)).data, 'arquivo da filial');
    assert.equal((await request(path)).status, 404, 'sem contexto de filial não acessa seu anexo');
  }
  assert.equal((await request('/v1/client/modules/documentos/' + MAIN_FILE + '/arquivo?empresa=' + BRANCH)).status, 404);
  assert.equal((await request('/v1/client/avatar?empresa=' + BRANCH)).data, 'foto:' + BRANCH);
});

test('revogação e desativação interrompem novas leituras sem encerrar o login principal', async t => {
  const { state, request } = await harness(t);
  const headers = { 'x-client-company': BRANCH };
  state.links.delete(BRANCH);
  for (const path of ['/v1/client/session', '/v1/client/profile', '/v1/client/modules/documentos', '/v1/client/avatar']) {
    const result = await request(path, { headers }); assert.equal(result.status, 403, path); assert.equal(result.data.error, 'CLIENT_COMPANY_FORBIDDEN');
  }
  assert.equal((await request('/v1/client/session')).data.client.id, MAIN);
  state.links.set(BRANCH, MAIN); state.clients.get(BRANCH).active = false;
  assert.equal((await request('/v1/client/avatar?empresa=' + BRANCH)).status, 403);
  state.clients.get(BRANCH).active = true; state.account.status = 'revoked';
  assert.equal((await request('/v1/client/modules/documentos', { headers })).status, 401);
});

test('revogar enquanto um anexo ou foto é carregado impede que os bytes sejam enviados', async t => {
  const { state, request } = await harness(t);
  for (const [path, kind] of [
    ['/v1/client/modules/documentos/' + FILE + '/arquivo', 'workspace-file'],
    ['/v1/client/document-requests/' + FILE + '/arquivo', 'request-file'],
    ['/v1/client/avatar', 'avatar'],
    ['/v1/client/stories/' + FILE + '/image', 'story-image'],
  ]) {
    state.links.set(BRANCH, MAIN);
    state.afterRead = async current => { if (current === kind) state.links.delete(BRANCH); };
    const result = await request(path + '?empresa=' + BRANCH);
    assert.equal(result.status, 403, path); assert.equal(result.data.error, 'CLIENT_COMPANY_FORBIDDEN');
  }
});

test('gravações exigem CSRF e revalidam vínculo, sessão e módulo dentro da transação', async t => {
  const { state, request } = await harness(t);
  const headers = { 'x-client-company': BRANCH, 'x-csrf-token': CSRF };
  assert.equal((await request('/v1/client/modules/documentos', { method: 'POST', body: { file: FILE_BODY }, headers: { 'x-client-company': BRANCH } })).status, 403);
  const uploaded = await request('/v1/client/modules/documentos', { method: 'POST', body: { file: FILE_BODY }, headers });
  assert.equal(uploaded.status, 201, uploaded.data.message);
  assert.deepEqual(state.writes, [{ kind: 'upload', id: BRANCH, actorId: MAIN }]);
  state.beforeWrite = async () => { state.links.delete(BRANCH); };
  assert.equal((await request('/v1/client/document-requests/' + FILE + '/respond', { method: 'POST', body: { file: FILE_BODY }, headers })).status, 403);
  state.links.set(BRANCH, MAIN);
  state.beforeWrite = async () => { state.clients.get(BRANCH).modules = []; };
  assert.equal((await request('/v1/client/modules/documentos', { method: 'POST', body: { file: FILE_BODY }, headers })).status, 403);
  state.beforeWrite = async () => { state.account.status = 'revoked'; };
  assert.equal((await request('/v1/client/avatar', { method: 'DELETE', headers })).status, 401);
  assert.equal(state.writes.length, 1);
});

test('acesso assistido continua em uma única empresa e não herda as filiais da principal', async t => {
  const { request } = await harness(t);
  const headers = { cookie: 'maximumAssist=' + ASSIST + '; tributo_session=' + INTERNAL, 'x-client-assist': '1', 'x-csrf-token': CSRF };
  const session = await request('/v1/client/session', { headers });
  assert.equal(session.data.companyContext.canSwitch, false);
  assert.equal((await request('/v1/client/companies', { headers })).data.companies.length, 1);
  assert.equal((await request('/v1/client/companies/context', { method: 'POST', body: { companyId: BRANCH }, headers })).status, 403);
  assert.equal((await request('/v1/client/avatar?assist=1&empresa=' + BRANCH, { headers })).status, 403);
  assert.equal((await request('/v1/client/modules/documentos', { method: 'POST', body: { file: FILE_BODY }, headers })).status, 403);
});

test('master troca somente pelo grupo listado e sessões administrativas antigas não mudam de alvo', async t => {
  const { request, adminStart } = await harness(t);
  const admin = await adminStart();
  assert.equal(admin.session.companyContext.canSwitch, true);
  const options = await request('/v1/client/companies', { headers: admin.headers });
  assert.deepEqual(options.data.companies.map(client => client.id), [MAIN, BRANCH]);
  assert.equal((await request('/v1/client/session', { headers: { ...admin.headers, 'x-client-company': BRANCH } })).status, 403);
  assert.equal((await request('/v1/client/companies/context', { method: 'POST', body: { companyId: UNLINKED }, headers: admin.headers })).status, 403);
  const swapped = await request('/v1/client/companies/context', { method: 'POST', body: { companyId: BRANCH }, headers: admin.headers });
  assert.equal(swapped.status, 200, swapped.data.message);
  assert.equal(swapped.data.client.id, BRANCH);
  assert.equal(swapped.data.administrative, true);
  assert.equal(swapped.data.portalUrl, '/cliente?admin=1&empresa=' + BRANCH);
  assert.notEqual(swapped.data.csrfToken, admin.session.csrfToken);
  assert.equal((await request('/v1/client/session', { headers: admin.headers })).data.client, null);
  const changedCookie = swapped.cookie.split(';')[0] + '; tributo_session=' + INTERNAL;
  assert.equal((await request('/v1/client/session', { headers: { ...admin.headers, cookie: changedCookie } })).data.client, null, 'cookie novo não redireciona aba com empresa antiga');
  const branchHeaders = { ...admin.headers, cookie: changedCookie, 'x-client-admin-company': BRANCH };
  const branchList = await request('/v1/client/companies', { headers: branchHeaders });
  assert.equal(branchList.data.principal.id, MAIN);
  assert.deepEqual(branchList.data.companies.map(client => client.id), [MAIN, BRANCH]);
});

test('master gerencia vínculos auditados com CSRF; filial, empresa inativa e usuário comum não podem criar vínculos', async t => {
  const { state, request, adminStart } = await harness(t);
  const { headers } = await adminStart();
  const missingCsrf = { ...headers }; delete missingCsrf['x-csrf-token'];
  assert.equal((await request('/v1/client/admin/branches', { method: 'POST', body: { branchId: UNLINKED }, headers: missingCsrf })).status, 403);
  const search = await request('/v1/client/admin/branches/search?q=102', { headers });
  assert.deepEqual(search.data.clients.map(client => client.id), [UNLINKED]);
  assert.equal((await request('/v1/client/admin/branches', { method: 'POST', body: { branchId: BRANCH }, headers })).status, 409);
  const added = await request('/v1/client/admin/branches', { method: 'POST', body: { branchId: UNLINKED }, headers });
  assert.equal(added.status, 201, added.data.message);
  assert.ok(added.data.branches.some(client => client.id === UNLINKED));
  assert.ok(state.audits.some(audit => audit.action === 'client.branch.add' && audit.actorId === ACTOR && audit.detail.branchId === UNLINKED));
  const removed = await request('/v1/client/admin/branches/' + UNLINKED, { method: 'DELETE', headers });
  assert.equal(removed.status, 200);
  assert.equal(state.links.has(UNLINKED), false);
  assert.ok(state.audits.some(audit => audit.action === 'client.branch.remove' && audit.detail.branchId === UNLINKED));
  state.links.delete(INACTIVE);
  assert.equal((await request('/v1/client/admin/branches', { method: 'POST', body: { branchId: INACTIVE }, headers })).status, 409);
  const branchAdmin = await adminStart(BRANCH);
  const management = await request('/v1/client/admin/branches', { headers: branchAdmin.headers });
  assert.equal(management.data.parent.id, MAIN);
  assert.equal(management.data.canManage, false);
  assert.equal((await request('/v1/client/admin/branches', { method: 'POST', body: { branchId: UNLINKED }, headers: branchAdmin.headers })).status, 409);
  state.actor.role = 'member';
  assert.equal((await request('/v1/platform/clients/' + MAIN + '/branches')).status, 403);
  assert.equal((await request('/v1/platform/clients/' + MAIN + '/branches', { method: 'POST', body: { branchId: UNLINKED } })).status, 403);
});

test('financeiro integrado usa o alvo autorizado, preserva registros manuais e impede PDF/XML cruzado', async t => {
  const { state, request } = await harness(t);
  const headers = { 'x-client-company': BRANCH };
  const billing = await request('/v1/client/modules/financeiro', { headers });
  assert.equal(billing.status, 200, billing.data.message);
  assert.equal(billing.data.data.items[0].id, BRANCH);
  assert.equal(billing.data.data.omie.receivables.items[0].owner, BRANCH);
  assert.equal((await request('/v1/client/financeiro/nfse', { headers })).data.items[0].owner, BRANCH);
  assert.equal((await request('/v1/client/financeiro/receivables?page=2', { headers })).data.page, 2);
  assert.equal((await request('/v1/client/financeiro/nfse/' + MAIN_FILE + '/documents/xml', { headers })).status, 404);
  assert.equal((await request('/v1/client/financeiro/nfse/' + FILE + '/documents/pdf?empresa=' + BRANCH)).data, 'arquivo da filial');
  state.afterRead = async kind => { if (kind === 'finance-file') state.links.delete(BRANCH); };
  assert.equal((await request('/v1/client/financeiro/receivables/' + FILE + '/documents/pdf?empresa=' + BRANCH)).status, 403);
  state.links.set(BRANCH, MAIN); state.afterRead = null; state.clients.get(BRANCH).modules = ['documentos'];
  assert.equal((await request('/v1/client/financeiro/nfse', { headers })).status, 403);
});

test('falha operacional da Omie preserva cobranças manuais e informa que os dados integrados estão incompletos', async t => {
  const { state, request } = await harness(t);
  state.billingError = new ApiError(409, 'FINANCE_CONNECTION_INACTIVE', 'Detalhe interno que não deve ser exposto');
  const billing = await request('/v1/client/modules/financeiro?page=2', { headers: { 'x-client-company': BRANCH } });
  assert.equal(billing.status, 200, billing.data.message);
  assert.equal(billing.data.data.items[0].id, BRANCH);
  assert.equal(billing.data.data.omie.status, 'unavailable');
  assert.deepEqual(billing.data.data.omie.receivables, { items: [], page: 2, pageSize: 50, hasMore: false });
  assert.deepEqual(billing.data.data.omie.sync, { lastSyncAt: null, lastError: 'FINANCE_CONNECTION_INACTIVE', partial: true });
  assert.equal(billing.data.data.omie.error.code, 'FINANCE_CONNECTION_INACTIVE');
  assert.doesNotMatch(billing.data.data.omie.error.message, /Detalhe interno/);
});

test('retorno not_applicable do adapter preserva financeiro manual de PF e CAEPF', async t => {
  const { state, request } = await harness(t);
  state.billingResult = { status: 'not_applicable', receivables: { items: [] }, nfse: { items: [] }, sync: { partial: false } };
  for (const type of ['pf', 'caepf']) {
    state.clients.get(BRANCH).type = type;
    const billing = await request('/v1/client/modules/financeiro', { headers: { 'x-client-company': BRANCH } });
    assert.equal(billing.status, 200, type);
    assert.equal(billing.data.data.items[0].id, BRANCH);
    assert.equal(billing.data.data.omie.status, 'not_applicable');
    assert.equal(billing.data.data.omie.sync.partial, false);
  }
});

test('fallback financeiro não engole autorização, escopo ou revogação durante falha do provedor', async t => {
  const { state, request } = await harness(t);
  const headers = { 'x-client-company': BRANCH };
  for (const [status, code] of [
    [401, 'UNAUTHORIZED'], [403, 'FINANCE_FORBIDDEN'], [409, 'FINANCE_SCOPE_CHANGED'],
    [409, 'FINANCE_COMPANY_MISMATCH'], [404, 'FINANCE_NOT_FOUND'],
    [403, 'FINANCE_UNAVAILABLE'], [401, 'FINANCE_UNAVAILABLE'],
  ]) {
    state.billingError = new ApiError(status, code, 'Acesso não autorizado');
    const denied = await request('/v1/client/modules/financeiro', { headers });
    assert.equal(denied.status, status, code);
    assert.equal(denied.data.error, code);
    assert.equal(denied.data.data, undefined);
  }
  state.billingError = new ApiError(409, 'FINANCE_CONNECTION_INACTIVE', 'Conexão inativa');
  state.afterRead = async kind => { if (kind === 'finance-billing') state.links.delete(BRANCH); };
  const revoked = await request('/v1/client/modules/financeiro', { headers });
  assert.equal(revoked.status, 403);
  assert.equal(revoked.data.error, 'CLIENT_COMPANY_FORBIDDEN');
  assert.equal(revoked.data.data, undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { createClientAccessAdminRouter, createClientPortalRouter } from '../src/clients/access-routes.mjs';
import { assistanceReason, ASSISTANCE_LIFETIME_MS } from '../src/clients/assistance-store.mjs';

const admin = { _id: randomUUID(), name: 'Atendente Maximum', role: 'admin', active: true };
const client = { id: randomUUID(), document: '11222333000181', name: 'Empresa para suporte',
  active: true, modules: ['guias', 'documentos', 'cadastro'], contacts: [] };

function reply(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
  return true;
}

async function createHarness(t) {
  let now = Date.parse('2026-12-07T15:00:00Z');
  const state = { active: null, ended: [], starts: [], restricted: false, memberAllowed: true, actorActive: true };
  const pool = { execute: async sql => {
    if (sql.includes('FROM platform_client_restrictions r')) {
      return [state.restricted && !state.memberAllowed ? [{ denied: 1 }] : []];
    }
    return [[]];
  } };
  const platformToken = 'e'.repeat(64);
  state.platformLoggedIn = true;
  const assistanceStore = {
    pool, platformStore: {
      scopeUser: user => user,
      findSession: async hashed => state.platformLoggedIn && hashed === sha256(platformToken)
        ? { userId: admin._id } : null,
    },
    async start(record, user, reason, verifyScope, clock) {
      await verifyScope(pool);
      const token = 'f'.repeat(64);
      const expiresAt = new Date(clock.getTime() + ASSISTANCE_LIFETIME_MS);
      state.active = {
        id: sha256(token), clientId: record.id, actorId: user._id, actor: user,
        csrfToken: 'a'.repeat(64), expiresAt: expiresAt.toISOString(),
      };
      state.starts.push({ reason, id: record.id });
      return { token, expiresAt };
    },
    async get(id, clock) {
      return id === state.active?.id && clock.getTime() < Date.parse(state.active.expiresAt)
        && state.actorActive ? state.active : null;
    },
    async end(id) {
      state.ended.push(id);
      if (state.active?.id === id) state.active = null;
    },
  };
  const clientStore = {
    async get(key) { return key === client.id || key === client.document ? { ...client } : null; },
    async isRestricted() { return state.restricted; },
  };
  const workspaceStore = {
    async list(id, module, page) {
      assert.equal(id, client.id);
      assert.ok(['guias', 'documentos'].includes(module));
      return { items: [{ id: randomUUID(), title: 'Exemplo', status: 'aberto' }], page, hasMore: false };
    },
  };
  const accessStore = { async getSession() { return null; } };
  const portal = createClientPortalRouter({
    accessStore, assistanceStore, clientStore, workspaceStore, secureCookies: false, clock: () => now,
  });
  const internal = createClientAccessAdminRouter({
    accessStore, assistanceStore, clientStore, secureCookies: false, clock: () => now,
  });
  const server = http.createServer(async (req, res) => {
    try {
      if (await portal(req, res, new URL(req.url, 'http://localhost').pathname)) return;
      const actor = req.headers['test-admin'] === '1' ? admin : { role: 'member', active: true };
      if (await internal.handleHttp({
        req, res, route: req.url, user: actor, send: reply,
        requireAdmin(user) {
          if (user.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'Administradores apenas.');
        },
      }) !== false) return;
      return reply(res, 404, {});
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      reply(res, error.status, { error: error.code, message: error.message });
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return {
    state,
    advance(ms) { now += ms; },
    async request(path, { method = 'GET', body, headers = {} } = {}) {
      const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, cookie: response.headers.get('set-cookie'), data: await response.json() };
    },
  };
}

test('motivo de suporte é obrigatório, limitado e sem caracteres de controle', () => {
  assert.equal(assistanceReason('curto'), null);
  assert.equal(assistanceReason('x'.repeat(301)), null);
  assert.equal(assistanceReason('texto com\nlinha'), null);
  assert.equal(assistanceReason(' Atendimento para conferir guias. '), 'Atendimento para conferir guias.');
});

test('somente administrador inicia suporte, com motivo opcional e cookie curto separado', async t => {
  const { request, state } = await createHarness(t);
  const path = '/clients/' + client.id + '/access/assist';
  const body = { reason: 'Acompanhar emissão de guias' };
  assert.equal((await request(path, { method: 'POST', body })).status, 403);
  const bad = await request(path, { method: 'POST', body: { reason: 'ajuda' }, headers: { 'test-admin': '1' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, 'ASSISTANCE_REASON');
  const invalidOrigin = await request(path, { method: 'POST', body, headers: { 'test-admin': '1', 'sec-fetch-site': 'cross-site' } });
  assert.equal(invalidOrigin.status, 403);
  const started = await request(path, { method: 'POST', body, headers: { 'test-admin': '1' } });
  assert.equal(started.status, 200);
  assert.equal(started.data.readOnly, true);
  assert.equal(started.data.portalUrl, '/cliente?assist=1');
  assert.match(started.cookie, /^maximumAssist=[a-f0-9]{64}; Path=\/v1\/client; HttpOnly; SameSite=Strict; Max-Age=900$/);
  assert.equal(state.starts.length, 1);
  assert.equal(state.starts[0].reason, body.reason);
  const direct = await request(path, { method: 'POST', body: {}, headers: { 'test-admin': '1' } });
  assert.equal(direct.status, 200);
  assert.equal(state.starts.length, 2);
  assert.equal(state.starts[1].reason, 'Acesso direto do administrador ao painel do cliente');
});

test('suporte acessa apenas módulos liberados em modo leitura e não muda a senha', async t => {
  const { request, state } = await createHarness(t);
  const path = '/clients/' + client.id + '/access/assist';
  const result = await request(path, { method: 'POST', body: { reason: 'Conferir publicação de guias' }, headers: { 'test-admin': '1' } });
  const cookie = result.cookie.split(';')[0] + '; tributo_session=' + 'e'.repeat(64);
  const customerView = await request('/v1/client/session', { headers: { cookie } });
  assert.equal(customerView.data.client, null, 'suporte não deve ativar uma sessão normal do cliente');
  const headers = { cookie, 'x-client-assist': '1' };
  const session = await request('/v1/client/session', { headers });
  assert.equal(session.status, 200);
  assert.equal(session.data.assisted, true);
  assert.equal(session.data.mustChangePassword, false);
  assert.equal(session.data.assistance.readOnly, true);
  assert.equal(session.data.assistance.actorName, admin.name);
  assert.deepEqual(session.data.modules.map(x => x.id), ['documentos', 'guias', 'cadastro']);
  const guides = await request('/v1/client/modules/guias', { headers });
  assert.equal(guides.status, 200);
  assert.equal(guides.data.data.items[0].title, 'Exemplo');
  assert.equal((await request('/v1/client/modules/fiscal', { headers })).status, 403);
  const upload = await request('/v1/client/modules/documentos', {
    method: 'POST', headers: { ...headers, 'x-csrf-token': session.data.csrfToken },
    body: { title: 'Não deve aceitar', file: { name: 'teste.pdf', base64: '' } },
  });
  assert.equal(upload.status, 403);
  assert.equal(upload.data.error, 'CLIENT_ASSIST_READ_ONLY');
  const change = await request('/v1/client/change-password', {
    method: 'POST', headers: { ...headers, 'x-csrf-token': session.data.csrfToken },
    body: { currentPassword: 'senha', newPassword: 'senha-muito-longa-12345' },
  });
  assert.equal(change.status, 403);
  assert.equal(change.data.error, 'CLIENT_ASSIST_READ_ONLY');
  const logout = await request('/v1/client/logout', { method: 'POST', body: {}, headers: { ...headers, 'x-csrf-token': session.data.csrfToken } });
  assert.equal(logout.status, 200);
  assert.equal(state.ended.length, 1);
  assert.equal((await request('/v1/client/session', { headers })).data.client, null);
});

test('sessão assistida expira em 15 minutos, exige papel de admin e respeita restrição da empresa', async t => {
  const { request, state, advance } = await createHarness(t);
  const result = await request('/clients/' + client.id + '/access/assist', {
    method: 'POST', headers: { 'test-admin': '1' }, body: { reason: 'Revisão assistida do cadastro' },
  });
  const headers = { cookie: result.cookie.split(';')[0] + '; tributo_session=' + 'e'.repeat(64), 'x-client-assist': '1' };
  state.platformLoggedIn = false;
  assert.equal((await request('/v1/client/session', { headers })).data.client, null, 'O logout interno deve encerrar o suporte');
  state.platformLoggedIn = true;
  state.actorActive = false;
  assert.equal((await request('/v1/client/session', { headers })).data.client, null);
  state.actorActive = true;
  assert.equal((await request('/v1/client/session', { headers })).data.assisted, true);
  state.restricted = true;
  assert.equal((await request('/v1/client/session', { headers })).data.assisted, true,
    'o participante autorizado mantém acesso mesmo com visibilidade restrita');
  state.memberAllowed = false;
  assert.equal((await request('/v1/client/session', { headers })).data.client, null,
    'a remoção da lista de participantes interrompe a sessão assistida');
  state.restricted = false;
  advance(ASSISTANCE_LIFETIME_MS + 1);
  assert.equal((await request('/v1/client/session', { headers })).data.client, null);
});

test('a empresa restrita permite suporte a administrador participante, sem liberar terceiros', async t => {
  const { request, state } = await createHarness(t);
  state.restricted = true;
  const path = '/clients/' + client.id + '/access/assist';
  const headers = { 'test-admin': '1' };
  const authorized = await request(path, { method: 'POST', body: {}, headers });
  assert.equal(authorized.status, 200);
  const cookies = { cookie: authorized.cookie.split(';')[0] + '; tributo_session=' + 'e'.repeat(64), 'x-client-assist': '1' };
  assert.equal((await request('/v1/client/session', { headers: cookies })).data.assisted, true);
  assert.equal((await request('/v1/client/modules/guias', { headers: cookies })).status, 200);
  state.memberAllowed = false;
  const denied = await request(path, { method: 'POST', body: {}, headers });
  assert.equal(denied.status, 404);
  assert.equal(denied.data.error, 'CLIENT_NOT_FOUND');
  assert.equal((await request('/v1/client/modules/guias', { headers: cookies })).status, 401);
});

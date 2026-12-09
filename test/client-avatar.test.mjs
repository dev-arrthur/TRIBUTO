import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { ClientAvatarStore, CLIENT_AVATAR_MAX_BYTES, validateClientAvatar } from '../src/clients/avatar-store.mjs';
import { createClientPortalRouter } from '../src/clients/access-routes.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==', 'base64');
const payload = { mimeType: 'image/png', base64: png.toString('base64') };
const client = { id: randomUUID(), document: '11222333000181', active: true, name: 'Cliente de teste', modules: [] };
const normalToken = 'e'.repeat(64);
const assistToken = 'f'.repeat(64);
const platformToken = 'a'.repeat(64);
const csrf = 'c'.repeat(64);
const actor = { _id: randomUUID(), name: 'Administrador Maximum', role: 'admin', active: true };

test('foto é validada por formato real, base64 canônico e limite de 512 KB', () => {
  const checked = validateClientAvatar(payload);
  assert.equal(checked.mimeType, 'image/png');
  assert.deepEqual(checked.bytes, png);
  assert.throws(() => validateClientAvatar({ ...payload, mimeType: 'image/jpeg' }), { code: 'CLIENT_AVATAR_INVALID' });
  assert.throws(() => validateClientAvatar({ ...payload, base64: '@@' }), { code: 'CLIENT_AVATAR_INVALID' });
  assert.throws(() => validateClientAvatar({ ...payload, base64: Buffer.alloc(CLIENT_AVATAR_MAX_BYTES + 1).toString('base64') }),
    { code: 'CLIENT_AVATAR_INVALID' });
  assert.throws(() => validateClientAvatar({ ...payload, unexpected: true }), { code: 'CLIENT_AVATAR_INVALID' });
});

test('foto da empresa é armazenada apenas pela identidade autenticada e pode ser apagada', async () => {
  let saved = null;
  const statements = [];
  const pool = {
    async query(sql) { statements.push(sql); },
    async execute(sql, args) {
      statements.push(sql);
      if (sql.startsWith('SELECT mime_type')) return [[saved ? { mime_type: saved.mimeType, image_data: saved.bytes } : undefined]];
      if (sql.startsWith('INSERT INTO')) saved = { mimeType: args[1], bytes: args[2] };
      if (sql.startsWith('DELETE FROM')) saved = null;
      return [[]];
    },
  };
  const store = new ClientAvatarStore({ pool });
  await store.initialize();
  assert.doesNotMatch(statements[0], /REFERENCES platform_client_accounts/,
    'A foto do cadastro também pode ser administrada antes da ativação do login externo.');
  await store.save(client.id, validateClientAvatar(payload));
  assert.deepEqual(await store.get(client.id), validateClientAvatar(payload));
  await store.remove(client.id);
  assert.equal(await store.get(client.id), null);
});

async function harness(t) {
  let image = null;
  const database = { execute: async () => [[]] };
  const assistance = {
    id: sha256(assistToken), actorId: actor._id, clientId: client.id,
    csrfToken: csrf, expiresAt: '2028-01-01T00:00:00.000Z', actor,
  };
  const accessStore = {
    async getSession(id) { return id === sha256(normalToken) ? { id, clientId: client.id, purpose: 'active', csrfToken: csrf } : null; },
    async getAccount() { return { clientId: client.id, status: 'active', passwordHash: 'hashed' }; },
  };
  const assistanceStore = {
    pool: database,
    async get(id) { return id === assistance.id ? assistance : null; },
    platformStore: {
      async findSession(hash) { return hash === sha256(platformToken) ? { userId: actor._id } : null; },
      scopeUser: user => user,
    },
  };
  const clientStore = {
    async get(id) { return [client.id, client.document].includes(id) ? client : null; },
    async isRestricted() { return false; },
  };
  const avatarStore = {
    async get(id) { assert.equal(id, client.id); return image; },
    async save(id, next) { assert.equal(id, client.id); image = next; },
    async remove(id) { assert.equal(id, client.id); image = null; },
  };
  const handler = createClientPortalRouter({
    accessStore, assistanceStore, clientStore, avatarStore, secureCookies: false,
  });
  const server = http.createServer(async (req, res) => {
    try {
      const accepted = await handler(req, res, new URL(req.url, 'http://localhost').pathname);
      if (!accepted) {
        res.writeHead(404); res.end();
      }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      res.writeHead(error.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.code, message: error.message }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  async function request(method, { body, assisted = false, csrfHeader = csrf, headers = {}, path = '/v1/client/avatar' } = {}) {
    const cookie = assisted
      ? 'maximumAssist=' + assistToken + '; tributo_session=' + platformToken
      : 'maximumClient=' + normalToken;
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: {
        cookie,
        ...(assisted ? { 'x-client-assist': '1' } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(csrfHeader ? { 'x-csrf-token': csrfHeader } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const ct = response.headers.get('content-type');
    const data = ct?.startsWith('image/') ? Buffer.from(await response.arrayBuffer())
      : method === 'HEAD' ? null : await response.json();
    return { response, data };
  }
  return { request };
}

test('login ativo permite cadastrar, ler e remover foto pelo mesmo cliente; exige CSRF', async t => {
  const { request } = await harness(t);
  assert.equal((await request('GET')).response.status, 404);
  assert.equal((await request('POST', { body: payload, csrfHeader: '' })).response.status, 403);
  assert.equal((await request('POST', { body: payload, headers: { 'sec-fetch-site': 'cross-site' } })).response.status, 403);
  assert.equal((await request('POST', { body: payload })).response.status, 200);
  const image = await request('GET');
  assert.equal(image.response.status, 200);
  assert.equal(image.response.headers.get('content-type'), 'image/png');
  assert.equal(image.response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(image.data, png);
  assert.equal((await request('HEAD')).response.status, 200);
  assert.equal((await request('DELETE')).response.status, 200);
  assert.equal((await request('GET')).response.status, 404);
});

test('suporte assistido pode ver a foto, mas não enviá-la nem removê-la', async t => {
  const { request } = await harness(t);
  await request('POST', { body: payload });
  assert.equal((await request('GET', { assisted: true })).response.status, 200);
  const upload = await request('POST', { assisted: true, body: payload });
  assert.equal(upload.response.status, 403);
  assert.equal(upload.data.error, 'CLIENT_ASSIST_READ_ONLY');
  const remove = await request('DELETE', { assisted: true });
  assert.equal(remove.response.status, 403);
  assert.equal(remove.data.error, 'CLIENT_ASSIST_READ_ONLY');
});

test('perfil devolve somente dados da empresa da sessão, inclusive no suporte assistido', async t => {
  const { request } = await harness(t);
  const own = await request('GET', { path: '/v1/client/profile' });
  assert.equal(own.response.status, 200);
  assert.equal(own.data.profile.document, client.document);
  assert.equal(own.data.profile.type, client.type);
  assert.ok(!('passwordHash' in own.data.profile));
  const assisted = await request('GET', { path: '/v1/client/profile', assisted: true });
  assert.equal(assisted.response.status, 200);
  assert.equal(assisted.data.profile.document, client.document);
  const chosen = await request('GET', { path: '/v1/client/profile?clientId=qualquer-outro' });
  assert.equal(chosen.response.status, 200);
  assert.equal(chosen.data.profile.document, client.document);
  const denied = await request('GET', { path: '/v1/client/profile', headers: { cookie: 'maximumClient=' + '0'.repeat(64) } });
  assert.equal(denied.response.status, 401);
});

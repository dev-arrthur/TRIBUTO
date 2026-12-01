import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { openCredentials } from '../src/clients/a1-envelope.mjs';
import { ClientCertificateStore } from '../src/clients/certificates.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';

const firstClient = 'fffeee00-78b3-4af5-aa12-fbcfa12fd3a4';
const anotherClient = 'dfffedc0-78b3-4af5-aa12-fbcfa12fd3a4';
const encryptionKey = '0123456789abcdef'.repeat(4);
const testPassword = 'senha fictícia A1 123';
const availableOpenSsl = spawnSync('openssl', ['version']).status === 0;

function testCertificate() {
  const directory = mkdtempSync(join(tmpdir(), 'tributo-a1-test-'));
  const cert = join(directory, 'cert.pem');
  const key = join(directory, 'key.pem');
  const pfx = join(directory, 'test.pfx');
  const certificateOnly = join(directory, 'certificate-only.pfx');
  try {
    const certificate = spawnSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
      '-subj', '/CN=Certificado ficticio para testes', '-keyout', key, '-out', cert
    ]);
    assert.equal(certificate.status, 0);
    const bundle = spawnSync('openssl', [
      'pkcs12', '-export', '-out', pfx, '-inkey', key, '-in', cert, '-passout', 'stdin'
    ], { input: `${testPassword}\n` });
    assert.equal(bundle.status, 0);
    const noKey = spawnSync('openssl', [
      'pkcs12', '-export', '-out', certificateOnly, '-nokeys', '-in', cert, '-passout', 'stdin'
    ], { input: `${testPassword}\n` });
    assert.equal(noKey.status, 0);
    return { pfx: readFileSync(pfx), certificateOnly: readFileSync(certificateOnly) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function storedRow(prepared) {
  return { encrypted: prepared.encrypted, object_id: prepared.objectId, sealed_password: prepared.sealedPassword,
    sealed_pfx: prepared.sealedPfx, expires_at: prepared.expiresAt, file_name: prepared.fileName };
}

function legacyEnvelope(clientId, pfx, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(encryptionKey, 'hex'), iv);
  cipher.setAAD(Buffer.from('maximum-client-a1/v1:' + clientId, 'ascii'));
  const password = Buffer.from(secret);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(password.length);
  const body = Buffer.concat([cipher.update(length), cipher.update(password), cipher.update(pfx), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
}

test('validates a real PKCS12 key and its password before sealing both for one client', { skip: !availableOpenSsl }, () => {
  const { pfx, certificateOnly } = testCertificate();
  const store = new ClientCertificateStore({}, { encryptionKey });
  const upload = { fileName: 'Cliente teste.p12', data: pfx.toString('base64'), password: testPassword };
  const prepared = store.prepare(upload, firstClient);
  assert.equal(prepared.fileName, upload.fileName);
  assert.ok(prepared.expiresAt > new Date());
  assert.ok(!prepared.sealedPfx.includes(pfx));
  assert.ok(!prepared.sealedPassword.includes(Buffer.from(testPassword)));
  const another = store.prepare(upload, anotherClient);
  assert.deepEqual(prepared.objectId, another.objectId);
  assert.notDeepEqual(prepared.encrypted, another.encrypted);
  assert.notDeepEqual(prepared.sealedPfx, another.sealedPfx);
  const key = Buffer.from(encryptionKey, 'hex');
  const row = storedRow(prepared);
  const opened = openCredentials(key, firstClient, row);
  assert.equal(opened.password.toString('utf8'), testPassword);
  assert.deepEqual(opened.pfx, pfx);
  assert.throws(() => openCredentials(key, anotherClient, row));
  for (const field of ['object_id', 'encrypted', 'sealed_password', 'sealed_pfx']) {
    const tampered = Buffer.from(row[field]);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => openCredentials(key, firstClient, { ...row, [field]: tampered }));
  }
  assert.throws(() => openCredentials(key, firstClient, { ...row, sealed_password: row.sealed_pfx }));
  assert.throws(() => store.prepare({ ...upload, password: 'outra-senha' }, firstClient), { code: 'CLIENT_CERTIFICATE_INVALID' });
  assert.throws(() => store.prepare({ ...upload, data: certificateOnly.toString('base64') }, firstClient), { code: 'CLIENT_CERTIFICATE_INVALID' });
});

test('certificate preview needs admin and CSRF, reads just the validity dates, and rejects an expired key', { skip: !availableOpenSsl }, async t => {
  const { pfx } = testCertificate();
  const upload = { fileName: 'teste.pfx', data: pfx.toString('base64'), password: testPassword };
  const certificates = new ClientCertificateStore({}, { encryptionKey });
  const adminToken = '1'.repeat(64);
  const memberToken = '2'.repeat(64);
  const csrfToken = 'test-csrf-token';
  const sessions = new Map([
    [sha256(adminToken), { userId: 'admin', csrfToken }],
    [sha256(memberToken), { userId: 'member', csrfToken }],
  ]);
  const store = {
    async findSession(hash) { return sessions.get(hash); },
    async findUserById(role) { return { _id: role, role, active: true }; },
    async reserveLoginAttempt() { return 1; },
    async audit() {},
  };
  const router = createPlatformRouter({ store, clientAdmin: createClientAdminRouter({ clients: { platformStore: store }, certificates }) });
  const server = createServer((req, res) => { void router(req, res, req.url); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/v1/platform/clients/certificate/verify`;
  const verify = (body, token, csrf) => fetch(url, {
    method: 'POST', body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      ...(token && { cookie: 'tributo_session=' + token }),
      ...(csrf && { 'x-csrf-token': csrf }),
    },
  });
  assert.equal((await verify(upload)).status, 401);
  assert.equal((await verify(upload, memberToken, csrfToken)).status, 403);
  const missingCsrf = await verify(upload, adminToken);
  assert.equal(missingCsrf.status, 403);
  assert.equal((await missingCsrf.json()).error, 'CSRF');
  const wrongPassword = await verify({ ...upload, password: 'outra-senha' }, adminToken, csrfToken);
  assert.equal(wrongPassword.status, 400);
  assert.equal((await wrongPassword.json()).error, 'CLIENT_CERTIFICATE_INVALID');
  const verified = await verify(upload, adminToken, csrfToken);
  assert.equal(verified.status, 200);
  assert.equal(verified.headers.get('cache-control'), 'no-store');
  const { certificate, ...additional } = await verified.json();
  assert.deepEqual(additional, {});
  assert.deepEqual(Object.keys(certificate), ['validFrom', 'expiresAt']);
  assert.ok(Date.parse(certificate.validFrom) <= Date.now() && Date.parse(certificate.expiresAt) > Date.now());
  t.mock.method(Date, 'now', () => Date.parse(certificate.expiresAt));
  const expired = await verify(upload, adminToken, csrfToken);
  assert.equal(expired.status, 400);
  assert.equal((await expired.json()).error, 'CLIENT_CERTIFICATE_EXPIRED');
  assert.throws(() => certificates.prepare(upload, firstClient), { code: 'CLIENT_CERTIFICATE_EXPIRED' });
});

test('checks the filename, strict encoding and size without returning certificate material', () => {
  const configured = new ClientCertificateStore({}, { encryptionKey });
  const unconfigured = new ClientCertificateStore({}, { encryptionKey: '' });
  const upload = { fileName: 'cliente.pfx', data: 'YQ==', password: 'ficticia' };
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.prepare(undefined, firstClient), undefined);
  assert.equal(unconfigured.prepare(null, firstClient), null);
  assert.throws(() => unconfigured.prepare(upload, firstClient), { code: 'CLIENT_CERTIFICATE_UNAVAILABLE' });
  assert.throws(() => configured.prepare({ ...upload, fileName: '../cliente.pfx' }, firstClient), { code: 'CLIENT_CERTIFICATE_FILE' });
  assert.throws(() => configured.prepare({ ...upload, data: 'YQ= =\n' }, firstClient), { code: 'CLIENT_CERTIFICATE_FILE' });
  assert.throws(() => configured.prepare({ ...upload, data: Buffer.alloc(512 * 1024 + 1).toString('base64') }, firstClient), { code: 'CLIENT_CERTIFICATE_FILE' });
  assert.throws(() => configured.prepare({ ...upload, password: '' }, firstClient), { code: 'CLIENT_CERTIFICATE_PASSWORD' });
  assert.throws(() => configured.prepare(upload, firstClient), { code: 'CLIENT_CERTIFICATE_INVALID' });
});

test('writes certificate changes through the caller transaction and selects metadata only', async () => {
  const calls = [];
  const executor = {
    async execute(sql, params) {
      calls.push({ sql, params });
      return [[{
        file_name: 'cliente.pfx',
        expires_at: '2027-02-04 11:00:00.000',
        created_at: '2026-11-26 14:00:00.000'
      }]];
    }
  };
  const store = new ClientCertificateStore(executor, { encryptionKey });
  await store.save(executor, firstClient, undefined);
  assert.equal(calls.length, 0);
  await store.save(executor, firstClient, {
    fileName: 'cliente.pfx', expiresAt: new Date('2027-02-04T11:00:00Z'), encrypted: Buffer.from('binding'),
    objectId: Buffer.alloc(32, 2), sealedPfx: Buffer.from('encrypted file'), sealedPassword: Buffer.from('encrypted password')
  });
  assert.match(calls[2].sql, /INSERT INTO .*platform_client_a1_secrets/);
  assert.doesNotMatch(calls[2].sql, /UPDATE sealed_pfx|UPDATE sealed_password/);
  assert.match(calls[3].sql, /INSERT INTO .*platform_client_a1_links/);
  assert.match(calls[4].sql, /INSERT INTO .*platform_client_certificates/);
  assert.equal(calls[4].params[0], firstClient);
  assert.deepEqual(await store.status(firstClient), {
    fileName: 'cliente.pfx', expiresAt: '2027-02-04T11:00:00.000Z', createdAt: '2026-11-26T14:00:00.000Z'
  });
  assert.doesNotMatch(calls.at(-1).sql, /encrypted|SELECT \*/);
  await store.save(executor, firstClient, null);
  assert.match(calls.at(-1).sql, /DELETE FROM .*platform_client_certificates/);
  assert.deepEqual(calls.at(-1).params, [firstClient]);
});

test('worker upgrades legacy authenticated envelopes and clears plaintext after an unsuccessful callback', { skip: !availableOpenSsl }, async () => {
  const { pfx } = testCertificate();
  const legacy = legacyEnvelope(firstClient, pfx, testPassword);
  const row = { encrypted: legacy, file_name: 'legacy.pfx', expires_at: new Date(Date.now() + 86400000) };
  const writes = [];
  const connection = {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql, params) {
      writes.push({ sql, params });
      return [[sql.includes('SELECT encrypted') ? row : {}]];
    }
  };
  const store = new ClientCertificateStore({ execute: async () => [[row]], getConnection: async () => connection }, { encryptionKey });
  let decrypted;
  await assert.rejects(() => store.withCredentials(firstClient, async ({ pfxBuffer, passphrase }) => {
    decrypted = pfxBuffer;
    assert.deepEqual(decrypted, pfx);
    assert.equal(passphrase, testPassword);
    throw new Error('test worker');
  }), /test worker/);
  assert.ok(decrypted.every(b => b === 0));
  const written = writes.find(call => call.sql.includes('INSERT INTO platform_client_certificates'));
  assert.equal(written.params[2][0], 2);
  assert.doesNotMatch(written.sql, /created_at=VALUES/);
  await assert.rejects(() => store.withCredentials(anotherClient, () => assert.fail()), { code: 'CLIENT_CERTIFICATE_UNREADABLE' });
});

test('certificate attempts share account and network limits across registration and verification', async () => {
  const attempts = new Map();
  const store = { async reserveLoginAttempt(key) {
    const count = 1 + (attempts.get(key) ?? 0);
    attempts.set(key, count);
    return count;
  }, async audit() {} };
  const router = createClientAdminRouter({ clients: { platformStore: store }, certificates: { verify() { return {}; } } });
  const context = {
    req: { method: 'POST', socket: { remoteAddress: '127.0.0.1', encrypted: true }, headers: {} },
    res: { setHeader() {} }, requireAdmin() {}, user: { _id: 'admin', role: 'admin', active: true }, logger: console,
    send: () => true, readBody: async () => ({}), route: '/clients/certificate/verify',
  };
  for (let i = 0; i < 12; i++) assert.equal(await router.handleHttp(context), true);
  await assert.rejects(() => router.handleHttp({ ...context, req: { ...context.req, method: 'PUT' },
    route: '/clients/' + firstClient + '/fiscal-certificate', readBody: () => assert.fail('rate must precede upload') }),
    { status: 429, code: 'CLIENT_CERTIFICATE_RATE_LIMIT' });
  assert.equal(attempts.size, 2);
});

test('company A1 only returns metadata and checks current membership inside the write transaction', async () => {
  const events = [];
  const metadata = { fileName: 'exemplo.p12', createdAt: '2026-01-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z' };
  let allowed = true;
  const tx = {};
  const clients = {
    platformStore: {
      async reserveLoginAttempt() { return 1; },
      async transaction(use) { return use(tx); },
      async insertAudit(connection, action, who, id) {
        assert.equal(connection, tx); events.push([action, who, id]);
      }
    },
    async assertVisible(id, user, connection) {
      assert.equal(id, firstClient); assert.equal(user._id, 'admin'); assert.equal(connection, tx);
      if (!allowed) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
    }
  };
  const secret = Buffer.from('somente material de teste');
  const certificates = {
    configured: true,
    prepare: () => ({ encrypted: secret }),
    async save(connection, id) { assert.equal(connection, tx); events.push(['save', id]); },
    async status(id, connection) { assert.equal(connection, tx); return metadata; },
  };
  const router = createClientAdminRouter({ clients, certificates });
  const context = {
    route: '/clients/' + firstClient + '/fiscal-certificate', req: { method: 'PUT',
      socket: { remoteAddress: '127.0.0.1', encrypted: true }, headers: {} },
    logger: console, user: { _id: 'admin', role: 'admin', active: true }, requireAdmin(user) { assert.equal(user.role, 'admin'); },
    send: (res, status, body) => ({ status, body }), readBody: async () => ({ password: 'segredo' }),
  };
  const result = await router.handleHttp(context);
  assert.deepEqual(result, { status: 200, body: { certificate: metadata, certificateUploadConfigured: true } });
  assert.deepEqual(events, [['save', firstClient], ['client.a1.install', 'admin', firstClient]]);
  allowed = false;
  await assert.rejects(() => router.handleHttp(context), { status: 404 });
  await assert.rejects(() => router.handleHttp({ ...context, req: { ...context.req, method: 'GET' } }), { status: 404 });
  assert.equal(events.length, 2);
});

test('a remote HTTP connection cannot upload or spoof the trusted TLS proxy', async () => {
  const clients = { platformStore: { reserveLoginAttempt() { assert.fail('must reject insecure connection first'); } } };
  const router = createClientAdminRouter({ clients, certificates: {} });
  const context = {
    route: '/clients/certificate/verify', req: { method: 'POST', socket: { remoteAddress: '192.0.2.10' },
      headers: { host: 'tributo.example', 'x-forwarded-proto': 'https', 'x-forwarded-for': '127.0.0.1' } },
    logger: console, requireAdmin() {}, user: { _id: 'admin', role: 'admin', active: true },
  };
  await assert.rejects(() => router.handleHttp(context), { status: 403, code: 'CLIENT_CERTIFICATE_HTTPS' });
});

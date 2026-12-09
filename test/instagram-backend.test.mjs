import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from '../src/api/validation.mjs';
import { readInstagramConfig, createInstagramTokenCipher, INSTAGRAM_REQUIRED_ENV } from '../src/marketing/instagram-config.mjs';
import { MarketingInstagramStore } from '../src/marketing/instagram-store.mjs';
import { createInstagramService, instagramRange } from '../src/marketing/instagram-service.mjs';
import { createMarketingInstagramRouter } from '../src/marketing/instagram-routes.mjs';
import { createInstagramClient } from '../src/marketing/instagram-client.mjs';

const SECRET = 'a'.repeat(32);
const TOKEN = 'fake-bisu-access-token-only-for-this-test';
const ENV = { INSTAGRAM_APP_ID: '123456789', INSTAGRAM_APP_SECRET: SECRET, INSTAGRAM_CONFIG_ID: '987654321',
  INSTAGRAM_REDIRECT_URI: 'https://maximum.example/v1/platform/marketing/instagram/oauth/callback',
  INSTAGRAM_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };
const NOW = Date.parse('2026-12-08T15:00:00.000Z');
const digest = value => createHash('sha256').update(value).digest('hex');
const copy = value => structuredClone(value);
const keyFor = (id, range) => id + ':' + range.since + ':' + range.until;
const profile = (id = '178414000000001', username = 'maximum') => ({ instagramId: id, username, name: 'Maximum',
  profilePictureUrl: 'https://scontent.cdninstagram.com/profile.jpg', accountType: 'PROFESSIONAL',
  followersCount: 1234, followsCount: 40, mediaCount: 30, biography: 'Contabilidade' });
const snapshot = (range, account = profile()) => ({ provider: 'instagram', apiVersion: 'v27.0', generatedAt: new Date(NOW).toISOString(),
  account, range: { ...range, days: 7, timeZone: 'UTC' }, metrics: { reach: { value: 100, previousValue: 80, changePercent: 25, available: true } },
  series: [{ date: range.since, reach: 100 }], demographics: { available: false, reason: 'insufficient_data', age: [], gender: [], countries: [], cities: [] },
  content: [], contentMeta: { limit: 12, hasMore: false, period: 'lifetime' }, warnings: [], partial: false });

class MemoryStore {
  states = new Map(); accounts = new Map(); caches = new Map(); pending = new Map();
  async createOAuthState(record) { this.states.set(record.stateHash, copy(record)); }
  async consumeOAuthState({ stateHash, userId, sessionHash, now }) {
    const state = this.states.get(stateHash);
    if (!state || state.userId !== userId || state.sessionHash !== sessionHash) return null;
    this.states.delete(stateHash);
    return state.expiresAt <= now ? null : { ...state, createdAt: state.createdAt.toISOString() };
  }
  async listAccounts() { return [...this.accounts.values()].filter(account => account.status !== 'disconnected').map(copy); }
  async getAccount(id) { return copy(this.accounts.get(id) || null); }
  async createPendingConnection(record) {
    for (const [id, item] of this.pending) if (Date.parse(item.expiresAt) <= record.createdAt.getTime()) this.pending.delete(id);
    const sameSession = [...this.pending.values()].filter(item => item.userId === record.userId && item.sessionHash === record.sessionHash)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    for (const old of sameSession.slice(4)) this.pending.delete(old.id);
    this.pending.set(record.id, { ...copy(record), tokenIssuedAt: record.tokenIssuedAt.toISOString(),
      tokenExpiresAt: record.tokenExpiresAt?.toISOString() || null, createdAt: record.createdAt.toISOString(), expiresAt: record.expiresAt.toISOString() });
  }
  async getPendingConnection({ id, userId, sessionHash, now }) {
    const item = this.pending.get(id);
    if (!item || item.userId !== userId || item.sessionHash !== sessionHash) return null;
    if (Date.parse(item.expiresAt) <= now.getTime()) { this.pending.delete(id); return null; }
    return copy(item);
  }
  async discardPendingConnection(input) {
    if (!await this.getPendingConnection(input)) return false;
    return this.pending.delete(input.id);
  }
  async confirmPendingConnection({ id, userId, sessionHash, now, instagramIds, actorId, configId }) {
    const item = this.pending.get(id);
    if (!item || item.userId !== userId || item.sessionHash !== sessionHash || Date.parse(item.expiresAt) <= now.getTime()) {
      throw new ApiError(404, 'INSTAGRAM_SELECTION_EXPIRED', 'expired');
    }
    if (item.configId !== configId) throw new ApiError(409, 'INSTAGRAM_CONNECTION_CHANGED', 'changed');
    if (item.tokenExpiresAt && Date.parse(item.tokenExpiresAt) <= now.getTime()) throw new ApiError(409, 'INSTAGRAM_AUTH_EXPIRED', 'expired');
    const selected = item.accounts.filter(account => instagramIds.includes(account.instagramId));
    if (!selected.length || new Set(instagramIds).size !== instagramIds.length || selected.length !== instagramIds.length) {
      throw new ApiError(400, 'INSTAGRAM_INVALID_SELECTION', 'selection');
    }
    this.pending.delete(id);
    try {
      return await this.saveConnections({ accounts: selected, clientBusinessId: item.clientBusinessId, configId,
        issuedAt: new Date(item.tokenIssuedAt), expiresAt: item.tokenExpiresAt ? new Date(item.tokenExpiresAt) : null,
        savedAt: now, actorId, flow: item.flow });
    } catch (error) { this.pending.set(id, item); throw error; }
  }
  async saveConnections({ accounts, clientBusinessId, configId, issuedAt, expiresAt, actorId, flow, savedAt = issuedAt }) {
    const staged = new Map([...this.accounts].map(([id, account]) => [id, copy(account)]));
    const target = flow.reconnectAccountId && staged.get(flow.reconnectAccountId);
    if (flow.reconnectAccountId && (!target || target.credentialVersion !== flow.reconnectVersion
      || !accounts.some(account => account.instagramId === target.instagramId))) throw new ApiError(409, 'INSTAGRAM_CONNECTION_CHANGED', 'changed');
    const saved = [];
    for (const item of accounts) {
      const existing = [...staged.values()].find(account => account.instagramId === item.instagramId);
      if (existing && Date.parse(existing.credentialUpdatedAt) >= Date.parse(flow.createdAt)) throw new ApiError(409, 'INSTAGRAM_CONNECTION_CHANGED', 'changed');
      const account = { ...copy(item), id: existing?.id || randomUUID(), clientBusinessId, configId,
        credentialVersion: randomUUID(), credentialUpdatedAt: savedAt.toISOString(), status: 'connected',
        connectedAt: savedAt.toISOString(), tokenIssuedAt: issuedAt.toISOString(), tokenExpiresAt: expiresAt?.toISOString() || null,
        connectedBy: actorId, lastSyncedAt: null, lastErrorCode: null, cooldownUntil: null };
      staged.set(account.id, account); saved.push(copy(account));
    }
    if ([...staged.values()].filter(account => account.status !== 'disconnected').length > 200) throw new ApiError(422, 'INSTAGRAM_ACCOUNT_LIMIT', 'limit');
    this.accounts = staged;
    for (const account of saved) for (const key of this.caches.keys()) if (key.startsWith(account.id + ':')) this.caches.delete(key);
    return saved;
  }
  async getCache(id, version, range) {
    const cached = this.caches.get(keyFor(id, range));
    return cached?.version === version ? copy(cached) : null;
  }
  async claimSync({ id, version, lease, now, leaseUntil, cooldownUntil, range, force }) {
    const account = this.accounts.get(id);
    if (!account || account.status === 'disconnected' || account.credentialVersion !== version) return { acquired: false, reason: 'changed' };
    if (account.status !== 'connected') return { acquired: false, reason: 'reauthorization_required' };
    if (account.syncLease && Date.parse(account.syncLeaseUntil) > now.getTime()) return { acquired: false, reason: 'busy', retryAt: account.syncLeaseUntil };
    const same = account.lastRange?.since === range.since && account.lastRange?.until === range.until;
    if ((force || same || account.lastErrorCode) && Date.parse(account.cooldownUntil) > now.getTime()) return { acquired: false, reason: 'cooldown', retryAt: account.cooldownUntil };
    const inWindow = account.windowStart && now.getTime() - account.windowStart < 60_000;
    const count = inWindow ? account.windowCount : 0;
    if (count >= 4) return { acquired: false, reason: 'cooldown', retryAt: new Date(account.windowStart + 60_000).toISOString() };
    Object.assign(account, { syncLease: lease, syncLeaseUntil: leaseUntil.toISOString(), cooldownUntil: cooldownUntil.toISOString(),
      lastRange: range, windowStart: inWindow ? account.windowStart : now.getTime(), windowCount: count + 1 });
    return { acquired: true };
  }
  async saveDashboard({ id, version, lease, range, payload, fetchedAt, expiresAt }) {
    const account = this.accounts.get(id);
    if (!account || account.status !== 'connected' || account.credentialVersion !== version || account.syncLease !== lease) return false;
    this.caches.set(keyFor(id, range), { version, payload: copy(payload), fetchedAt: fetchedAt.toISOString(), expiresAt: expiresAt.toISOString() });
    Object.assign(account, { lastSyncedAt: fetchedAt.toISOString(), lastErrorCode: null, syncLease: null, syncLeaseUntil: null });
    for (const field of ['username', 'name', 'profilePictureUrl', 'accountType']) if (payload.account?.[field] != null) account[field] = payload.account[field];
    return true;
  }
  async failSync({ id, version, lease, code, reauthorize, cooldownUntil }) {
    const account = this.accounts.get(id);
    if (!account || account.status !== 'connected' || account.credentialVersion !== version || account.syncLease !== lease) return false;
    Object.assign(account, { lastErrorCode: code, cooldownUntil: cooldownUntil.toISOString(), syncLease: null, syncLeaseUntil: null });
    if (reauthorize) Object.assign(account, { status: 'reauthorization_required', tokenCiphertext: null });
    return true;
  }
  async disconnect(id, _actor, now) {
    const account = this.accounts.get(id);
    if (!account || account.status === 'disconnected') return false;
    Object.assign(account, { status: 'disconnected', tokenCiphertext: null, credentialVersion: randomUUID(), credentialUpdatedAt: now.toISOString(), syncLease: null });
    for (const key of this.caches.keys()) if (key.startsWith(id + ':')) this.caches.delete(key);
    return true;
  }
}

function fixture({ env = ENV, store = new MemoryStore(), profiles = [profile()], overrideClient = {} } = {}) {
  let time = NOW;
  const calls = { exchange: 0, connections: 0, dashboards: 0 };
  const user = { _id: randomUUID(), active: true, role: 'employee', moduleGrants: { marketing: 'edit' } };
  const session = { _id: digest('session'), userId: user._id, csrfToken: 'csrf-test' };
  const client = {
    authorizationUrl: ({ state }) => 'https://www.facebook.com/v27.0/dialog/oauth?' + new URLSearchParams({ state, config_id: ENV.INSTAGRAM_CONFIG_ID }),
    async exchangeCode() { calls.exchange++; return { accessToken: TOKEN, expiresAt: null, expiresIn: null }; },
    async getConnections() { calls.connections++; return { clientBusinessId: '12345', accounts: profiles, hasMore: false }; },
    async getDashboard({ accessToken, instagramUserId, since, until }) {
      assert.equal(accessToken, TOKEN); calls.dashboards++;
      return snapshot({ since, until }, profiles.find(account => account.instagramId === instagramUserId));
    }, ...overrideClient,
  };
  const config = readInstagramConfig(env);
  const service = createInstagramService({ store, config, client: config.configured ? client : undefined, now: () => new Date(time) });
  const context = { user, session };
  return { store, service, client, calls, context, config, advance(ms) { time += ms; }, now: () => new Date(time),
    async begin(options = {}) { const result = await service.beginConnection({ ...context, ...options }); return new URL(result.authorizationUrl).searchParams.get('state'); },
    async stage(options = {}) { const state = await this.begin(options); this.advance(1); return service.completeConnection({ ...context, state, code: 'authorization-code', canManage: true }); },
    async connect(options = {}) {
      const { selectionId } = await this.stage(options);
      const pending = await service.pendingConnection({ ...context, id: selectionId });
      return service.confirmConnection({ ...context, id: selectionId, instagramIds: pending.items.map(account => account.instagramId) });
    },
  };
}

test('Instagram config is optional at startup and invalid supplied values never disclose secrets', () => {
  const missing = readInstagramConfig({});
  assert.equal(missing.configured, false); assert.deepEqual(missing.missing, INSTAGRAM_REQUIRED_ENV);
  assert.equal(missing.apiVersion, 'v27.0');
  assert.equal(readInstagramConfig(ENV).configured, true);
  for (const [field, value] of [
    ['INSTAGRAM_APP_ID', 'not-an-id'], ['INSTAGRAM_APP_SECRET', 'sensitive-invalid-secret'],
    ['INSTAGRAM_CONFIG_ID', 'https://attacker.example'], ['INSTAGRAM_TOKEN_ENCRYPTION_KEY', Buffer.alloc(16).toString('base64')],
    ['INSTAGRAM_REDIRECT_URI', 'http://maximum.example/v1/platform/marketing/instagram/oauth/callback'],
    ['INSTAGRAM_REDIRECT_URI', 'https://user:password@maximum.example/v1/platform/marketing/instagram/oauth/callback'],
    ['INSTAGRAM_REDIRECT_URI', 'https://maximum.example/elsewhere'],
    ['INSTAGRAM_REDIRECT_URI', ENV.INSTAGRAM_REDIRECT_URI + '?next=https://attacker.example'],
    ['INSTAGRAM_API_VERSION', 'v27.0/path'],
    ['INSTAGRAM_API_VERSION', 'v27.1'],
  ]) assert.throws(() => readInstagramConfig({ ...ENV, [field]: value }), error => error.code === 'INSTAGRAM_CONFIG_INVALID'
    && error.message.includes(field) && !error.message.includes(value));
});

test('AES-GCM encrypts with random IV, authenticates account context, key and ciphertext', () => {
  const key = readInstagramConfig(ENV).encryptionKey;
  const cipher = createInstagramTokenCipher(key);
  const first = cipher.encrypt(TOKEN, '123'); const second = cipher.encrypt(TOKEN, '123');
  assert.notEqual(first, second); assert.ok(!first.includes(TOKEN));
  assert.equal(cipher.decrypt(first, '123'), TOKEN);
  for (const attempt of [() => cipher.decrypt(first, '124'), () => cipher.decrypt(first.replace(/^v1\./, 'v2.'), '123'),
    () => createInstagramTokenCipher(Buffer.alloc(32, 8)).decrypt(first, '123'),
    () => cipher.decrypt(first.slice(0, -3) + 'abc', '123')]) {
    assert.throws(attempt, error => error.code === 'INSTAGRAM_CREDENTIALS_UNAVAILABLE' && !error.message.includes(TOKEN));
  }
});

test('Range uses complete UTC days and rejects invalid dates, future, retention and windows over 30 days', () => {
  assert.deepEqual(instagramRange({}, new Date(NOW)), { since: '2026-12-01', until: '2026-12-07' });
  assert.deepEqual(instagramRange({ since: '2026-11-09', until: '2026-12-08' }, new Date(NOW)), { since: '2026-11-09', until: '2026-12-08' });
  for (const range of [{ until: '2026-99-99' }, { until: '2026-02-30' }, { since: '2026-11-08', until: '2026-12-08' },
    { since: '2026-12-09', until: '2026-12-09' }, { since: '2026-09-09', until: '2026-09-10' }, { since: '2026-12-08', until: '2026-12-07' }]) {
    assert.throws(() => instagramRange(range, new Date(NOW)), { code: 'INSTAGRAM_INVALID_RANGE' });
  }
  assert.deepEqual(instagramRange({}, new Date('2026-12-08T00:01:00Z')), { since: '2026-12-01', until: '2026-12-07' });
});

test('OAuth state is unpredictable, hashed, bound to both session and user and consumed once', async () => {
  const f = fixture({ profiles: [profile(), profile('178414000000002', 'somosmaximum')] });
  const state = await f.begin();
  assert.match(state, /^[A-Za-z\d_-]{43}$/); assert.ok(f.store.states.has(digest(state)));
  assert.ok(!JSON.stringify([...f.store.states.values()]).includes(state));
  await assert.rejects(f.service.completeConnection({ ...f.context, session: { ...f.context.session, _id: digest('other-session') }, state,
    code: 'code', canManage: true }), { code: 'INSTAGRAM_INVALID_STATE' });
  await assert.rejects(f.service.completeConnection({ ...f.context, user: { ...f.context.user, _id: randomUUID() }, state,
    code: 'code', canManage: true }), { code: 'INSTAGRAM_SESSION_EXPIRED' });
  assert.equal(f.calls.exchange, 0);
  f.advance(1);
  const result = await f.service.completeConnection({ ...f.context, state, code: 'code', canManage: true });
  assert.equal(result.accountCount, 2); assert.equal((await f.service.listAccounts()).length, 0);
  const selection = await f.service.pendingConnection({ ...f.context, id: result.selectionId });
  const connected = await f.service.confirmConnection({ ...f.context, id: result.selectionId,
    instagramIds: selection.items.map(account => account.instagramId) });
  assert.equal(connected.accounts.length, 2); assert.equal((await f.service.listAccounts()).length, 2);
  assert.equal(f.calls.exchange, 1);
  assert.ok(!JSON.stringify([result, selection, connected]).includes(TOKEN));
  assert.ok(!JSON.stringify([result, selection, connected]).includes('credentialVersion'));
  for (const account of f.store.accounts.values()) {
    assert.notEqual(account.tokenCiphertext, TOKEN); assert.equal(account.clientBusinessId, '12345');
    assert.equal(account.configId, ENV.INSTAGRAM_CONFIG_ID); assert.equal(account.tokenExpiresAt, null);
  }
  await assert.rejects(f.service.completeConnection({ ...f.context, state, code: 'code', canManage: true }), { code: 'INSTAGRAM_INVALID_STATE' });
  assert.equal(f.calls.exchange, 1);
});

test('OAuth denial, expiry and revoked management permission consume state before any provider call', async () => {
  for (const scenario of ['denied', 'expired', 'permission']) {
    const f = fixture(); const state = await f.begin();
    if (scenario === 'expired') f.advance(600_000);
    await assert.rejects(f.service.completeConnection({ ...f.context, state, code: 'code', denied: scenario === 'denied', canManage: scenario !== 'permission' }),
      { code: { denied: 'INSTAGRAM_ACCESS_DENIED', expired: 'INSTAGRAM_INVALID_STATE', permission: 'INSTAGRAM_PERMISSION_DENIED' }[scenario] });
    assert.equal(f.store.states.size, 0); assert.equal(f.calls.exchange, 0);
  }
});

test('Authorized profiles remain encrypted and private until an explicit subset is selected', async () => {
  const f = fixture({ profiles: [profile(), profile('178414000000002', 'second')] });
  const { selectionId, accountCount } = await f.stage();
  assert.equal(accountCount, 2); assert.equal(f.store.accounts.size, 0); assert.equal(f.calls.dashboards, 0);
  assert.equal(f.store.pending.size, 1);
  const raw = f.store.pending.get(selectionId);
  assert.ok(raw.accounts.every(account => account.tokenCiphertext !== TOKEN));
  assert.ok(!JSON.stringify(raw).includes(TOKEN));
  const pending = await f.service.pendingConnection({ ...f.context, id: selectionId });
  assert.equal(pending.items.length, 2); assert.equal(pending.reconnectAccountId, null);
  for (const hidden of ['tokenCiphertext', 'clientBusinessId', 'sessionHash', 'configId', SECRET, TOKEN]) {
    assert.ok(!JSON.stringify(pending).includes(hidden));
  }
  const connected = await f.service.confirmConnection({ ...f.context, id: selectionId, instagramIds: ['178414000000002'] });
  assert.deepEqual(connected.accounts.map(account => account.instagramId), ['178414000000002']);
  assert.equal(f.store.pending.size, 0); assert.equal(f.store.accounts.size, 1);
  assert.equal(f.calls.dashboards, 0);
  const dashboard = await f.service.dashboard(connected.accountId);
  assert.equal(dashboard.account.instagramId, '178414000000002'); assert.equal(f.calls.dashboards, 1);
});

test('Pending selections are bound to the authenticated user and exact session without consuming a foreign selection', async () => {
  const f = fixture(); const { selectionId } = await f.stage();
  const foreignUser = { ...f.context.user, _id: randomUUID() };
  const contexts = [
    { ...f.context, session: { ...f.context.session, _id: digest('another-session') } },
    { user: foreignUser, session: { ...f.context.session, _id: digest('another-user-session'), userId: foreignUser._id } },
  ];
  for (const context of contexts) {
    for (const method of ['pendingConnection', 'confirmConnection', 'cancelConnection']) {
      await assert.rejects(f.service[method]({ ...context, id: selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
      assert.equal(f.store.pending.size, 1); assert.equal(f.store.accounts.size, 0);
    }
  }
  const pending = await f.service.pendingConnection({ ...f.context, id: selectionId });
  assert.equal(pending.items.length, 1);
  assert.equal((await f.service.confirmConnection({ ...f.context, id: selectionId, instagramIds: [profile().instagramId] })).accounts.length, 1);
});

test('Invalid account selections never import profiles and can be corrected before expiry', async () => {
  const f = fixture(); const { selectionId } = await f.stage();
  for (const instagramIds of [undefined, null, [], '123', [123], [''], ['../1'], [profile().instagramId, profile().instagramId],
    ['999'], [profile().instagramId, '999'], Array.from({ length: 201 }, (_, i) => String(i))]) {
    await assert.rejects(f.service.confirmConnection({ ...f.context, id: selectionId, instagramIds }), { code: 'INSTAGRAM_INVALID_SELECTION' });
    assert.equal(f.store.accounts.size, 0); assert.equal(f.store.pending.size, 1);
  }
  const connected = await f.service.confirmConnection({ ...f.context, id: selectionId, instagramIds: [profile().instagramId] });
  assert.equal(connected.accounts.length, 1);
});

test('Selections expire at ten minutes, are single-use, and cancellation retains no pending credentials', async () => {
  const f = fixture(); const staged = await f.stage(); f.advance(600_000);
  await assert.rejects(f.service.pendingConnection({ ...f.context, id: staged.selectionId }), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
  assert.equal(f.store.pending.size, 0); assert.equal(f.store.accounts.size, 0);
  const cancelled = await f.stage();
  assert.deepEqual(await f.service.cancelConnection({ ...f.context, id: cancelled.selectionId }), { cancelled: true });
  await assert.rejects(f.service.confirmConnection({ ...f.context, id: cancelled.selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
  const selected = await f.stage();
  const input = { ...f.context, id: selected.selectionId, instagramIds: [profile().instagramId] };
  const results = await Promise.allSettled([f.service.confirmConnection(input), f.service.confirmConnection(input)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'INSTAGRAM_SELECTION_EXPIRED');
  assert.equal(f.store.accounts.size, 1); assert.equal(f.store.pending.size, 0);
});

test('Changed configuration or encryption key and expired credentials cannot publish a pending selection', async () => {
  const f = fixture(); const { selectionId } = await f.stage();
  const otherConfig = createInstagramService({ store: f.store, config: { ...f.config, configId: '222' }, client: f.client, now: f.now });
  for (const method of ['pendingConnection', 'confirmConnection']) {
    await assert.rejects(otherConfig[method]({ ...f.context, id: selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  }
  const otherKey = createInstagramService({ store: f.store, config: { ...f.config, encryptionKey: Buffer.alloc(32, 9) }, client: f.client, now: f.now });
  await assert.rejects(otherKey.confirmConnection({ ...f.context, id: selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_RECONNECT_REQUIRED' });
  assert.equal(f.store.accounts.size, 0);
  const expired = fixture({ overrideClient: { async exchangeCode() { return { accessToken: TOKEN, expiresIn: 1 }; } } });
  const selected = await expired.stage(); expired.advance(1000);
  await assert.rejects(expired.service.confirmConnection({ ...expired.context, id: selected.selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_AUTH_EXPIRED' });
  assert.equal(expired.store.accounts.size, 0);
});

test('Reconnection offers only its original account and preserves other authorized profiles', async () => {
  const f = fixture({ profiles: [profile(), profile('178414000000002', 'second')] });
  const connected = await f.connect(); f.advance(1);
  const target = connected.accounts.find(account => account.instagramId === profile().instagramId);
  const other = connected.accounts.find(account => account.id !== target.id);
  const otherVersion = f.store.accounts.get(other.id).credentialVersion;
  const { selectionId, accountCount } = await f.stage({ accountId: target.id });
  assert.equal(accountCount, 1);
  const pending = await f.service.pendingConnection({ ...f.context, id: selectionId });
  assert.equal(pending.reconnectAccountId, target.id);
  assert.equal(pending.items[0].connectedAccountId, target.id);
  assert.deepEqual(pending.items.map(account => account.instagramId), [target.instagramId]);
  await assert.rejects(f.service.confirmConnection({ ...f.context, id: selectionId, instagramIds: [other.instagramId] }), { code: 'INSTAGRAM_INVALID_SELECTION' });
  const renewed = await f.service.confirmConnection({ ...f.context, id: selectionId, instagramIds: [target.instagramId] });
  assert.equal(renewed.accountId, target.id); assert.equal(renewed.accounts.length, 1);
  assert.equal(f.store.accounts.get(other.id).credentialVersion, otherVersion);
});

test('An authorization begun before a later confirmation cannot replace its credentials', async () => {
  const f = fixture(); const first = await f.stage(); f.advance(1);
  const second = await f.stage(); f.advance(1);
  const connected = await f.service.confirmConnection({ ...f.context, id: first.selectionId, instagramIds: [profile().instagramId] });
  const version = f.store.accounts.get(connected.accountId).credentialVersion;
  await assert.rejects(f.service.confirmConnection({ ...f.context, id: second.selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.equal(f.store.accounts.get(connected.accountId).credentialVersion, version);
  assert.equal(f.store.accounts.get(connected.accountId).credentialUpdatedAt, f.now().toISOString());
});

test('Provider credentials echoed into a profile are rejected before staging or public display', async () => {
  for (const value of [TOKEN, SECRET]) {
    const f = fixture({ profiles: [{ ...profile(), name: value }] });
    await assert.rejects(f.stage(), error => error.code === 'INSTAGRAM_INVALID_RESPONSE' && !error.message.includes(value));
    assert.equal(f.store.pending.size, 0); assert.equal(f.store.accounts.size, 0);
  }
});

test('Setup missing variables are visible only to admins and absent configuration permits public status', async () => {
  const f = fixture({ env: {} });
  assert.equal(f.service.status().configured, false);
  assert.deepEqual(f.service.status({ canManage: true }).missing, []);
  assert.deepEqual(f.service.status({ isAdmin: true }).missing, INSTAGRAM_REQUIRED_ENV);
  await assert.rejects(f.service.beginConnection(f.context), { code: 'INSTAGRAM_NOT_CONFIGURED' });
  assert.deepEqual(await f.service.listAccounts(), []);
});

test('Dashboard coalesces concurrent reads, uses cached metrics and persists renamed safe profile', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  let release; let entered; const started = new Promise(resolve => { entered = resolve; });
  f.client.getDashboard = async ({ since, until }) => { f.calls.dashboards++; entered(); await new Promise(resolve => { release = resolve; });
    return snapshot({ since, until }, { ...profile(), username: 'maximum_novo', name: 'Novo nome' }); };
  const first = f.service.dashboard(accountId); const second = f.service.dashboard(accountId);
  await started; release();
  const [one, two] = await Promise.all([first, second]);
  assert.equal(f.calls.dashboards, 1); assert.equal(one.account.username, 'maximum_novo'); assert.deepEqual(one, two);
  assert.equal(one.account.followersCount, 1234); assert.equal(one.account.id, accountId);
  assert.equal((await f.service.listAccounts())[0].username, 'maximum_novo');
  const cached = await f.service.dashboard(accountId);
  assert.equal(cached.cache.hit, true); assert.equal(cached.stale, false); assert.equal(f.calls.dashboards, 1);
});

test('Different uncached periods work after initial sync, with persisted bounded budget and force cooldown', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  for (const days of [7, 14, 30, 3]) {
    const since = new Date(Date.parse('2026-12-07') - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await f.service.dashboard(accountId, { since, until: '2026-12-07' })).cache.hit, false);
  }
  assert.equal(f.calls.dashboards, 4);
  await assert.rejects(f.service.dashboard(accountId, { since: '2026-12-06', until: '2026-12-07' }), { code: 'INSTAGRAM_SYNC_COOLDOWN' });
  const force = await f.service.dashboard(accountId, { force: true });
  assert.equal(force.cache.hit, true); assert.equal(force.warning.code, 'cooldown'); assert.equal(force.stale, false);
  f.advance(60_001);
  assert.equal((await f.service.dashboard(accountId, { force: true })).cache.hit, false);
});

test('Rate limits preserve cached data, publish safe stale warning and enforce cross-period cooldown', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  await f.service.dashboard(accountId); f.advance(60_001);
  f.client.getDashboard = async () => { f.calls.dashboards++; throw Object.assign(new Error(TOKEN + ' https://secret.example'), { code: 'rate_limit' }); };
  const failed = await f.service.dashboard(accountId, { force: true });
  assert.equal(failed.stale, true); assert.equal(failed.metrics.reach.value, 100); assert.equal(failed.warning.code, 'rate_limit');
  assert.ok(!JSON.stringify(failed).includes(TOKEN));
  const read = await f.service.dashboard(accountId);
  assert.equal(read.warning.code, 'rate_limit'); assert.equal(read.stale, true);
  await assert.rejects(f.service.dashboard(accountId, { since: '2026-11-24', until: '2026-12-07' }), { code: 'INSTAGRAM_SYNC_COOLDOWN' });
  assert.equal(f.calls.dashboards, 2);
});

test('Revoked credentials are wiped, cached history stays marked stale, and fresh requests demand reconnection', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  await f.service.dashboard(accountId); f.advance(60_001);
  f.client.getDashboard = async () => { throw Object.assign(new Error(TOKEN), { code: 'auth_expired' }); };
  const result = await f.service.dashboard(accountId, { force: true });
  assert.equal(result.account.status, 'reauthorization_required'); assert.equal(result.stale, true);
  assert.equal(f.store.accounts.get(accountId).tokenCiphertext, null);
  await assert.rejects(f.service.dashboard(accountId, { since: '2026-12-06', until: '2026-12-07' }), { code: 'INSTAGRAM_AUTH_EXPIRED' });
});

test('Disconnect during a slow sync cannot restore credentials or cache and does not revoke other profiles', async () => {
  const f = fixture({ profiles: [profile(), profile('178414000000002', 'second')] });
  const { accountId, accounts } = await f.connect();
  let release; let entered; const started = new Promise(resolve => { entered = resolve; });
  f.client.getDashboard = async ({ since, until }) => { entered(); await new Promise(resolve => { release = resolve; }); return snapshot({ since, until }); };
  const pending = f.service.dashboard(accountId); await started;
  const result = await f.service.disconnect(accountId, f.context.user);
  assert.equal(result.authorizationRevoked, false); release();
  await assert.rejects(pending, { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.equal(f.store.caches.size, 0); assert.equal(f.store.accounts.get(accountId).tokenCiphertext, null);
  assert.equal((await f.service.listAccounts()).length, 1);
  assert.equal(f.store.accounts.get(accounts.find(account => account.id !== accountId).id).status, 'connected');
});

test('Reconnect replacing credentials invalidates an older in-flight sync', async () => {
  const f = fixture(); const { accountId } = await f.connect(); f.advance(1);
  let release; let entered; const started = new Promise(resolve => { entered = resolve; });
  f.client.getDashboard = async ({ since, until }) => { entered(); await new Promise(resolve => { release = resolve; }); return snapshot({ since, until }); };
  const pending = f.service.dashboard(accountId); await started;
  const oldVersion = f.store.accounts.get(accountId).credentialVersion;
  await f.connect({ accountId });
  assert.notEqual(f.store.accounts.get(accountId).credentialVersion, oldVersion); release();
  await assert.rejects(pending, { code: 'INSTAGRAM_CONNECTION_CHANGED' }); assert.equal(f.store.caches.size, 0);
  assert.equal(f.store.accounts.get(accountId).status, 'connected');
});

test('Provider metadata cannot leak token fields, secret-bearing payloads, or raw failure text', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  f.client.getDashboard = async ({ since, until }) => ({ ...snapshot({ since, until }), accessToken: TOKEN,
    account: { ...profile(), tokenCiphertext: 'private' }, metrics: { reach: { value: 4, rawResponse: TOKEN, access_token: TOKEN } } });
  const safe = await f.service.dashboard(accountId);
  assert.ok(!JSON.stringify(safe).includes(TOKEN)); assert.ok(!JSON.stringify(safe).includes('tokenCiphertext'));
  f.advance(60_001);
  f.client.getDashboard = async ({ since, until }) => ({ ...snapshot({ since, until }), content: [{ caption: 'debug ' + TOKEN }] });
  const rejected = await f.service.dashboard(accountId, { force: true });
  assert.equal(rejected.warning.code, 'invalid_response'); assert.equal(rejected.stale, true);
  assert.ok(!JSON.stringify(rejected).includes(TOKEN));
});

test('Reconnect must authorize its original account and pending authorization cannot undo a later disconnect', async () => {
  const f = fixture(); const { accountId } = await f.connect(); f.advance(1);
  const mismatchState = await f.begin({ accountId });
  f.client.getConnections = async () => ({ clientBusinessId: '12345', accounts: [profile('178414000000099')], hasMore: false });
  await assert.rejects(f.service.completeConnection({ ...f.context, state: mismatchState, code: 'code', canManage: true }), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.equal(f.store.accounts.size, 1);
  f.client.getConnections = async () => ({ clientBusinessId: '12345', accounts: [profile()], hasMore: false });
  const state = await f.begin(); await f.service.disconnect(accountId, f.context.user);
  const pending = await f.service.completeConnection({ ...f.context, state, code: 'code', canManage: true });
  await assert.rejects(f.service.confirmConnection({ ...f.context, id: pending.selectionId, instagramIds: [profile().instagramId] }), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.equal(f.store.accounts.get(accountId).status, 'disconnected');
});

test('Routes enforce read/manage permissions, hide setup from non-admins and use fixed sanitized callback redirects', async () => {
  const f = fixture(); const router = createMarketingInstagramRouter(f.service);
  const readUser = { ...f.context.user, moduleGrants: { marketing: 'view' } };
  const call = async (path, { user = f.context.user, method = 'GET', input = {}, url = path } = {}) => {
    const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    await router.handleHttp({ ...f.context, user, route: '/marketing/instagram' + path, req: { method, url }, res,
      send(target, status, payload) { target.status = status; target.payload = payload; return true; }, readBody: async () => input });
    return res;
  };
  assert.equal((await call('/status', { user: readUser })).status, 200);
  assert.equal((await call('/status', { user: readUser })).payload.redirectUri, null);
  assert.equal((await call('/accounts', { user: { ...readUser, moduleGrants: {} } })).status, 403);
  assert.equal((await call('/connect', { user: readUser, method: 'POST' })).status, 403);
  assert.equal((await call('/connect', { method: 'POST', input: { redirectUri: 'https://attacker.example' } })).status, 400);
  const state = await f.begin(); f.advance(1);
  const result = await call('/oauth/callback', { url: '/oauth/callback?' + new URLSearchParams({ state, code: 'code' }) });
  assert.equal(result.status, 302); assert.match(result.headers.location, /^\/setor\/marketing\?painel=instagram&instagram=select&conexao=[a-f\d-]{36}$/);
  assert.equal(result.headers['referrer-policy'], 'no-referrer');
  const selectionId = new URL(result.headers.location, 'https://maximum.example').searchParams.get('conexao');
  assert.equal(f.store.accounts.size, 0);
  for (const method of ['GET', 'POST', 'DELETE']) {
    assert.equal((await call('/connections/' + selectionId, { method, user: readUser })).status, 403);
  }
  const pending = await call('/connections/' + selectionId);
  assert.equal(pending.status, 200); assert.equal(pending.payload.items.length, 1);
  assert.ok(!JSON.stringify(pending.payload).includes('tokenCiphertext'));
  for (const input of [{}, { instagramIds: [] }, { instagramIds: [123] }, { instagramIds: ['../123'] },
    { instagramIds: [profile().instagramId, profile().instagramId] }, { instagramIds: ['1'], configId: 'forged' },
    { instagramIds: Array.from({ length: 201 }, (_, i) => String(i)) }]) {
    assert.equal((await call('/connections/' + selectionId, { method: 'POST', input })).status, 400);
  }
  assert.equal((await call('/connections/' + selectionId, { method: 'POST', input: { instagramIds: ['999'] } })).status, 400);
  const selected = await call('/connections/' + selectionId, { method: 'POST', input: { instagramIds: [profile().instagramId] } });
  assert.equal(selected.status, 200); assert.equal(selected.payload.accounts.length, 1);
  assert.equal((await call('/connections/' + selectionId)).status, 404);
  const deniedState = await f.begin();
  const denied = await call('/oauth/callback', { url: '/oauth/callback?' + new URLSearchParams({ state: deniedState, error: TOKEN, error_description: SECRET }) });
  assert.equal(denied.headers.location, '/setor/marketing?painel=instagram&instagram=error&erro=access_denied');
  assert.ok(!JSON.stringify(denied).includes(TOKEN)); assert.ok(!JSON.stringify(denied).includes(SECRET));
  f.store.listAccounts = async () => { throw new Error('database secret ' + TOKEN); };
  const failed = await call('/accounts'); assert.equal(failed.status, 503); assert.ok(!JSON.stringify(failed).includes(TOKEN));
});

test('MySQL state consumption locks and deletes atomically, rejects a foreign session and consumes expired state', async () => {
  const statements = []; let commits = 0;
  const row = { state_hash: digest('state'), user_id: 'user', session_hash: 'session', config_id: '123', created_at: '2026-12-08 14:00:00.000', expires_at: '2026-12-08 15:00:00.000' };
  const connection = { async execute(sql, args) { statements.push({ sql, args }); return sql.startsWith('SELECT') ? [[row]] : [{ affectedRows: 1 }]; } };
  const store = new MarketingInstagramStore({ pool: connection, async transaction(callback) { const result = await callback(connection); commits++; return result; } });
  assert.equal(await store.consumeOAuthState({ stateHash: row.state_hash, userId: 'user', sessionHash: 'foreign', now: new Date(NOW - 1) }), null);
  assert.equal(statements.filter(item => item.sql.startsWith('DELETE')).length, 0);
  assert.equal(await store.consumeOAuthState({ stateHash: row.state_hash, userId: 'user', sessionHash: 'session', now: new Date(NOW) }), null);
  assert.match(statements.at(-2).sql, /FOR UPDATE/); assert.match(statements.at(-1).sql, /^DELETE/); assert.equal(commits, 2);
});

test('MySQL sync lease enforces credential generation, global error cooldown and bounded new-range budget', async () => {
  const calls = [];
  const row = { status: 'connected', credential_version: 'version', cooldown_until: '2026-12-08 15:01:00.000',
    sync_since_date: '2026-12-01', sync_until_date: '2026-12-07', sync_window_started_at: '2026-12-08 15:00:00.000', sync_window_count: 1 };
  const connection = { async execute(sql, args) { calls.push({ sql, args }); return sql.startsWith('SELECT') ? [[row]] : [{ affectedRows: 1 }]; } };
  const store = new MarketingInstagramStore({ pool: connection, transaction: callback => callback(connection) });
  const request = { id: randomUUID(), version: 'version', lease: randomUUID(), now: new Date(NOW + 1), leaseUntil: new Date(NOW + 180_000),
    cooldownUntil: new Date(NOW + 60_000), range: { since: '2026-11-24', until: '2026-12-07' } };
  assert.equal((await store.claimSync(request)).acquired, true);
  assert.match(calls.at(-1).sql, /sync_window_count=\?/);
  assert.equal((await store.claimSync({ ...request, force: true })).reason, 'cooldown');
  row.last_error_code = 'rate_limit'; assert.equal((await store.claimSync(request)).reason, 'cooldown'); delete row.last_error_code;
  row.sync_window_count = 4; assert.equal((await store.claimSync(request)).reason, 'cooldown');
  assert.equal((await store.claimSync({ ...request, version: 'replaced' })).reason, 'changed');
});

test('MySQL snapshot commit refuses stale lease/version and updates public profile under the same lock', async () => {
  const sql = []; let current = { status: 'disconnected', credential_version: 'v1', sync_lease: 'lease' };
  const connection = { async execute(query, args) { sql.push({ query, args }); return query.startsWith('SELECT status') ? [[current]] : query.startsWith('SELECT') ? [[]] : [{ affectedRows: 1 }]; } };
  const store = new MarketingInstagramStore({ pool: connection, transaction: callback => callback(connection) });
  const args = { id: randomUUID(), version: 'v1', lease: 'lease', range: { since: '2026-12-01', until: '2026-12-07' },
    payload: snapshot({ since: '2026-12-01', until: '2026-12-07' }, profile(undefined, 'new_handle')), fetchedAt: new Date(NOW), expiresAt: new Date(NOW + 900_000) };
  assert.equal(await store.saveDashboard(args), false); assert.equal(sql.length, 1);
  current = { status: 'connected', credential_version: 'v2', sync_lease: 'lease' };
  assert.equal(await store.saveDashboard(args), false);
  current = { status: 'connected', credential_version: 'v1', sync_lease: 'lease' };
  assert.equal(await store.saveDashboard(args), true);
  assert.ok(sql.some(item => item.query.includes('username=COALESCE') && item.args.includes('new_handle')));
});

test('MySQL rejects same-millisecond stale OAuth and enforces total connected-account cap without writes', async () => {
  const calls = []; let active = []; const existing = { id: randomUUID(), instagram_id: profile().instagramId, credential_updated_at: '2026-12-08 15:00:00.000' };
  const connection = { async execute(sql, args) { calls.push({ sql, args });
    return sql.startsWith('SELECT instagram_id') ? [active] : sql.startsWith('SELECT') ? [[existing]] : [{ affectedRows: 1 }]; } };
  const store = new MarketingInstagramStore({ pool: connection, transaction: callback => callback(connection) });
  const input = { accounts: [{ ...profile(), tokenCiphertext: 'encrypted' }], clientBusinessId: '1', configId: '1',
    issuedAt: new Date(NOW), expiresAt: null, actorId: randomUUID(), flow: { createdAt: new Date(NOW).toISOString() } };
  await assert.rejects(store.saveConnections(input), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.ok(calls.every(item => item.sql.startsWith('SELECT')));
  active = Array.from({ length: 200 }, (_, i) => ({ instagram_id: String(i + 1) }));
  await assert.rejects(store.saveConnections(input), { code: 'INSTAGRAM_ACCOUNT_LIMIT' });
});

test('Real Unified Login client offers assigned profiles, imports the explicit selection and enforces partial-rate cooldown', async () => {
  const f = fixture(); const requests = []; let mode = 'ok';
  const rawProfile = { id: '111', username: 'maximum', name: 'Maximum', followers_count: 300,
    follows_count: 10, media_count: 20, profile_picture_url: 'https://scontent.cdninstagram.com/a.jpg' };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  const client = createInstagramClient(f.config, { now: f.now, fetchImpl: async (input, init) => {
    const url = new URL(input); requests.push({ url, init });
    assert.equal(url.origin, 'https://graph.facebook.com'); assert.equal(init.redirect, 'error');
    if (url.pathname === '/v27.0/oauth/access_token') {
      assert.equal(url.searchParams.get('redirect_uri'), ENV.INSTAGRAM_REDIRECT_URI);
      assert.equal(url.searchParams.get('client_secret'), SECRET);
      return json({ access_token: TOKEN, expires_in: 0 });
    }
    assert.equal(init.headers.Authorization, 'Bearer ' + TOKEN);
    assert.equal(url.searchParams.has('access_token'), false);
    if (url.pathname === '/v27.0/me') return json({ client_business_id: '999' });
    if (url.pathname === '/v27.0/me/assigned_instagram_accounts') {
      assert.equal(url.searchParams.get('fields').includes('account_type'), false);
      return url.searchParams.has('after') ? json({ data: [{ ...rawProfile, id: '222', username: 'somosmaximum' }] })
        : json({ data: [rawProfile], paging: { next: 'not-followed', cursors: { after: 'page-two' } } });
    }
    if (url.pathname === '/v27.0/111') return json(rawProfile);
    if (url.pathname === '/v27.0/111/media') return json({ data: [] });
    if (url.pathname === '/v27.0/111/insights') {
      if (mode === 'rate') return json({ error: { code: 4, message: 'PRIVATE ' + TOKEN } }, 429);
      const metrics = url.searchParams.get('metric').split(',');
      if (metrics.includes('follower_demographics') || metrics.includes('follows_and_unfollows')) return json({ data: [] });
      return json({ data: metrics.map(name => ({ name, total_value: { value: 12 } })) });
    }
    throw new Error('Unexpected test path: ' + url.pathname);
  } });
  const service = createInstagramService({ store: f.store, config: f.config, client, now: f.now });
  const start = await service.beginConnection(f.context);
  const authorization = new URL(start.authorizationUrl);
  assert.equal(authorization.searchParams.get('config_id'), ENV.INSTAGRAM_CONFIG_ID);
  f.advance(1);
  const staged = await service.completeConnection({ ...f.context, state: authorization.searchParams.get('state'), code: 'valid-code', canManage: true });
  assert.equal(staged.accountCount, 2); assert.equal(f.store.accounts.size, 0);
  const candidates = await service.pendingConnection({ ...f.context, id: staged.selectionId });
  assert.equal(candidates.items.length, 2);
  const connected = await service.confirmConnection({ ...f.context, id: staged.selectionId, instagramIds: ['111'] });
  assert.equal(connected.accounts.length, 1);
  assert.ok(connected.accounts.every(account => account.accountType === 'PROFESSIONAL'));
  assert.ok([...f.store.accounts.values()].every(account => account.clientBusinessId === '999' && account.tokenCiphertext !== TOKEN));
  assert.ok(!JSON.stringify(connected).includes(TOKEN));
  const firstId = connected.accounts.find(account => account.instagramId === '111').id;
  const dashboard = await service.dashboard(firstId);
  assert.equal(dashboard.account.id, firstId); assert.equal(dashboard.account.followersCount, 300);
  assert.equal(dashboard.metrics.reach.value, 12);
  f.advance(60_001); mode = 'rate';
  const stale = await service.dashboard(firstId, { force: true });
  assert.equal(stale.stale, true); assert.equal(stale.warning.code, 'rate_limit'); assert.equal(stale.metrics.reach.value, 12);
  const count = requests.length;
  await assert.rejects(service.dashboard(firstId, { since: '2026-11-24', until: '2026-12-07' }), { code: 'INSTAGRAM_SYNC_COOLDOWN' });
  assert.equal(requests.length, count); assert.ok(!JSON.stringify(stale).includes(TOKEN));
});

test('All-core transient and permission partial failures preserve useful cached values; isolated missing metrics stay partial', async () => {
  for (const code of ['timeout', 'temporarily_unavailable', 'invalid_response', 'request_budget', 'permission_denied']) {
    const f = fixture(); const { accountId } = await f.connect();
    await f.service.dashboard(accountId); f.advance(60_001);
    f.client.getDashboard = async ({ since, until }) => ({ ...snapshot({ since, until }), metrics: { reach: { value: null, available: false, reason: code } },
      warnings: [{ code, scope: 'account', message: 'Safe provider notice' }], partial: true });
    const stale = await f.service.dashboard(accountId, { force: true });
    assert.equal(stale.stale, true); assert.equal(stale.warning.code, code); assert.equal(stale.metrics.reach.value, 100);
    assert.equal(stale.account.status, code === 'permission_denied' ? 'reauthorization_required' : 'connected');
  }
  const f = fixture(); const { accountId } = await f.connect();
  f.client.getDashboard = async ({ since, until }) => ({ ...snapshot({ since, until }), warnings: [{ code: 'permission_denied', scope: 'content' }], partial: true });
  const partial = await f.service.dashboard(accountId);
  assert.equal(partial.partial, true); assert.equal(partial.stale, false); assert.equal(partial.account.status, 'connected');
});

test('Mismatched provider account/range cannot be committed as another account dashboard', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  f.client.getDashboard = async ({ since, until }) => snapshot({ since, until }, profile('999'));
  await assert.rejects(f.service.dashboard(accountId), { code: 'INSTAGRAM_INVALID_RESPONSE' });
  assert.equal(f.store.caches.size, 0);
});

test('Malformed or misassociated cached dashboards are discarded before displaying the selected account', async () => {
  const corruptions = [
    cached => { cached.payload.account.instagramId = '999'; cached.payload.content = [{ caption: 'Another profile content' }]; },
    cached => { cached.payload.range.since = '2026-11-30'; },
    cached => { cached.payload.provider = 'untrusted'; },
    cached => { cached.payload = []; },
    cached => { cached.payload.metrics = []; },
    cached => { cached.payload.content = {}; },
    cached => { cached.fetchedAt = 'invalid-date'; },
    cached => { cached.payload.account.biography = SECRET; },
  ];
  for (const corrupt of corruptions) {
    const f = fixture(); const { accountId } = await f.connect();
    await f.service.dashboard(accountId); f.advance(60_001);
    corrupt([...f.store.caches.values()][0]);
    const result = await f.service.dashboard(accountId);
    assert.equal(f.calls.dashboards, 2); assert.equal(result.cache.hit, false);
    assert.equal(result.account.instagramId, profile().instagramId);
    assert.deepEqual(result.content, []); assert.ok(!JSON.stringify(result).includes(SECRET));
  }
});

test('A revoked account never falls back to cached data belonging to another profile', async () => {
  const f = fixture(); const { accountId } = await f.connect();
  await f.service.dashboard(accountId);
  [...f.store.caches.values()][0].payload.account.instagramId = '999';
  Object.assign(f.store.accounts.get(accountId), { status: 'reauthorization_required', lastErrorCode: 'auth_expired', tokenCiphertext: null });
  await assert.rejects(f.service.dashboard(accountId), { code: 'INSTAGRAM_AUTH_EXPIRED' });
  assert.equal(f.calls.dashboards, 1);
});

test('MySQL initialization and connection insert use parameterized statements with encrypted credentials only', async () => {
  const calls = []; const audits = [];
  const connection = { async query(sql) { calls.push({ sql }); }, async execute(sql, args = []) {
    assert.equal((sql.match(/\?/g) || []).length, args.length, sql);
    calls.push({ sql, args }); return sql.startsWith('SELECT') ? [[]] : [{ affectedRows: 1 }];
  } };
  const store = new MarketingInstagramStore({ pool: connection, transaction: callback => callback(connection),
    insertAudit: async (...args) => audits.push(args.slice(1)) });
  await store.initialize(); assert.equal(calls.filter(call => call.sql.startsWith('CREATE TABLE')).length, 4);
  const encrypted = createInstagramTokenCipher(readInstagramConfig(ENV).encryptionKey).encrypt(TOKEN, profile().instagramId);
  const saved = await store.saveConnections({ accounts: [{ ...profile(), tokenCiphertext: encrypted }], clientBusinessId: '999',
    configId: ENV.INSTAGRAM_CONFIG_ID, issuedAt: new Date(NOW), expiresAt: null, actorId: randomUUID(), flow: { createdAt: new Date(NOW - 1).toISOString() } });
  assert.equal(saved.length, 1); assert.ok(calls.some(call => call.sql.startsWith('INSERT INTO platform_marketing_instagram_accounts')));
  assert.ok(!JSON.stringify(calls).includes(TOKEN)); assert.ok(!JSON.stringify(audits).includes(encrypted));
});

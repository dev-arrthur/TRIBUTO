import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MarketingInstagramStore } from '../src/marketing/instagram-store.mjs';

const BASE = Date.parse('2026-12-09T15:00:00.000Z');
const at = milliseconds => new Date(BASE + milliseconds);
const SESSION = 'a'.repeat(64);
const USER = randomUUID();
const CONFIG = '123456';
const profile = instagramId => ({ instagramId, username: 'conta' + instagramId, name: 'Empresa ' + instagramId,
  profilePictureUrl: null, accountType: 'BUSINESS', tokenCiphertext: 'v1.encrypted-' + instagramId });
const draft = (overrides = {}) => ({ id: randomUUID(), userId: USER, sessionHash: SESSION, configId: CONFIG,
  clientBusinessId: '999', accounts: [profile('111'), profile('222')],
  flow: { userId: USER, sessionHash: SESSION, configId: CONFIG, createdAt: at(0).toISOString() },
  tokenIssuedAt: at(10), tokenExpiresAt: at(3_600_000), createdAt: at(10), expiresAt: at(600_010), ...overrides });
const bound = (record, milliseconds = 100) => ({ id: record.id, userId: record.userId,
  sessionHash: record.sessionHash, now: at(milliseconds) });
const selection = (record, instagramIds, milliseconds = 100) => ({ ...bound(record, milliseconds),
  instagramIds, actorId: record.userId, configId: record.configId });

// The adapter models rows and transaction rollback, while all authorization,
// selection and credential-generation decisions remain in the production store.
function database() {
  let data = { pending: new Map(), accounts: new Map(), caches: new Set(), audits: [] };
  let previous = Promise.resolve();
  let auditFailure = false;
  const statements = [];
  const matchesOwner = (row, userId, sessionHash) => row.user_id === userId && row.session_hash === sessionHash;
  const expired = (row, now) => new Date(row.expires_at).getTime() <= now.getTime();
  function accountFields(id, instagramId, fields, old = {}) {
    const [client_business_id, config_id, username, name, profile_picture_url, account_type, token_ciphertext,
      token_issued_at, token_expires_at, credential_version, credential_updated_at, connected_at, connected_by] = fields;
    return { ...old, id, instagram_id: instagramId, client_business_id, config_id, username, name, profile_picture_url,
      account_type, token_ciphertext, token_issued_at, token_expires_at, credential_version,
      credential_updated_at, connected_at, connected_by, status: 'connected', disconnected_at: null,
      last_synced_at: null, last_error_code: null };
  }
  const connection = target => ({ async execute(sql, args = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    statements.push({ sql: query, args });
    if (query.includes('platform_marketing_instagram_connections')) {
      const rows = target.pending;
      if (query.startsWith('INSERT')) {
        const [id, user_id, session_hash, config_id, client_business_id, accounts_json, flow_json,
          token_issued_at, token_expires_at, created_at, expires_at] = args;
        assert.equal(rows.has(id), false, 'Pending ids must be unique');
        rows.set(id, { id, user_id, session_hash, config_id, client_business_id, accounts_json, flow_json,
          token_issued_at, token_expires_at, created_at, expires_at });
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith('SELECT id')) {
        assert.match(query, /FOR UPDATE$/);
        return [[...rows.values()].filter(row => matchesOwner(row, args[0], args[1]))
          .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id)).map(row => ({ id: row.id }))];
      }
      if (query.startsWith('SELECT *')) {
        assert.match(query, /WHERE id = \? AND user_id = \? AND session_hash = \?/);
        const row = rows.get(args[0]);
        const valid = row && matchesOwner(row, args[1], args[2]) && (!args[3] || !expired(row, args[3]));
        return [valid ? [structuredClone(row)] : []];
      }
      if (query.startsWith('DELETE')) {
        let count = 0;
        for (const [id, row] of rows) {
          const remove = query.includes('WHERE expires_at') ? expired(row, args[0])
            : query.includes('WHERE user_id') ? matchesOwner(row, args[0], args[1]) && expired(row, args[2])
              : id === args[0] && (args.length === 1 || matchesOwner(row, args[1], args[2]));
          if (remove) { rows.delete(id); count++; }
        }
        return [{ affectedRows: count }];
      }
    }
    if (query.includes('platform_marketing_instagram_accounts')) {
      if (query.startsWith('SELECT instagram_id')) {
        assert.match(query, /FOR UPDATE$/);
        return [[...target.accounts.values()].filter(row => row.status !== 'disconnected')
          .map(row => ({ instagram_id: row.instagram_id }))];
      }
      if (query.startsWith('SELECT')) {
        const row = query.includes('WHERE instagram_id')
          ? [...target.accounts.values()].find(item => item.instagram_id === args[0]) : target.accounts.get(args[0]);
        return [row ? [structuredClone(row)] : []];
      }
      if (query.startsWith('INSERT')) {
        const [id, instagramId, ...fields] = args;
        target.accounts.set(id, accountFields(id, instagramId, fields));
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith('UPDATE') && query.includes("status='disconnected'")) {
        const [credential_version, credential_updated_at, disconnected_at, id] = args;
        const row = target.accounts.get(id);
        Object.assign(row, { status: 'disconnected', credential_version, credential_updated_at, disconnected_at,
          token_ciphertext: null, token_issued_at: null, token_expires_at: null, last_synced_at: null });
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith('UPDATE') && query.includes("status='connected'")) {
        const id = args.at(-1), old = target.accounts.get(id);
        target.accounts.set(id, accountFields(id, old.instagram_id, args.slice(0, -1), old));
        return [{ affectedRows: 1 }];
      }
    }
    if (query.startsWith('DELETE FROM platform_marketing_instagram_dashboards')) {
      target.caches.delete(args[0]); return [{ affectedRows: 1 }];
    }
    throw new Error('Unsupported SQL in test adapter: ' + query);
  }, audit(entry) { target.audits.push(entry); } });
  const platform = {
    pool: { execute: (sql, args) => connection(data).execute(sql, args) },
    async transaction(callback) {
      const pending = previous;
      let release;
      previous = new Promise(resolve => { release = resolve; });
      await pending;
      const snapshot = structuredClone(data);
      try { const result = await callback(connection(snapshot)); data = snapshot; return result; }
      finally { release(); }
    },
    async insertAudit(transaction, action, actorId, id, details) {
      if (auditFailure) throw new Error('Audit storage failed');
      transaction.audit({ action, actorId, id, details });
    },
  };
  return { store: new MarketingInstagramStore(platform), statements, get data() { return data; },
    failAudit() { auditFailure = true; },
    seedAccount(instagramId = '111', milliseconds = -100) {
      const id = randomUUID();
      data.accounts.set(id, accountFields(id, instagramId, ['999', CONFIG, 'antiga', 'Empresa', null, 'BUSINESS',
        'v1.old-encrypted', at(milliseconds), at(3_600_000), randomUUID(), at(milliseconds), at(milliseconds), USER]));
      return data.accounts.get(id);
    } };
}

test('Staged authorization does not connect profiles until a subset is selected and committed once', async () => {
  const db = database(), record = draft();
  await db.store.createPendingConnection(record);
  assert.equal(db.data.accounts.size, 0);
  const pending = await db.store.getPendingConnection(bound(record));
  assert.equal(pending.id, record.id);
  assert.equal(pending.tokenIssuedAt, at(10).toISOString());
  assert.equal(pending.tokenExpiresAt, at(3_600_000).toISOString());
  assert.equal(pending.expiresAt, at(600_010).toISOString());
  assert.deepEqual(pending.accounts.map(item => item.instagramId), ['111', '222']);
  const saved = await db.store.confirmPendingConnection(selection(record, ['222'], 100));
  assert.deepEqual(saved.map(item => item.instagramId), ['222']);
  assert.equal(db.data.accounts.size, 1);
  assert.equal(db.data.pending.size, 0);
  assert.equal(db.data.audits.length, 1);
  const row = db.data.accounts.get(saved[0].id);
  assert.equal(row.token_issued_at.getTime(), at(10).getTime());
  assert.equal(row.credential_updated_at.getTime(), at(100).getTime());
  assert.equal(saved[0].connectedAt, at(100).toISOString());
  assert.match(db.statements.find(item => item.sql.includes('connections') && /FOR UPDATE$/.test(item.sql)
    && item.sql.startsWith('SELECT *')).sql, /user_id = \? AND session_hash = \? FOR UPDATE$/);
  await assert.rejects(db.store.confirmPendingConnection(selection(record, ['222'])), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
  assert.equal(db.data.audits.length, 1);
});

test('Pending profiles cannot be read, canceled or confirmed by another session or actor', async () => {
  const db = database(), record = draft();
  await db.store.createPendingConnection(record);
  for (const foreign of [{ sessionHash: 'b'.repeat(64) }, { userId: randomUUID() }]) {
    assert.equal(await db.store.getPendingConnection({ ...bound(record), ...foreign }), null);
    assert.equal(await db.store.discardPendingConnection({ ...bound(record), ...foreign }), false);
    await assert.rejects(db.store.confirmPendingConnection({ ...selection(record, ['111']), ...foreign }), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
    assert.ok(db.data.pending.has(record.id));
  }
  await assert.rejects(db.store.confirmPendingConnection({ ...selection(record, ['111']), actorId: randomUUID() }), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
  assert.equal(db.data.accounts.size, 0);
  assert.equal(await db.store.discardPendingConnection(bound(record)), true);
  assert.equal(await db.store.getPendingConnection(bound(record)), null);
});

test('Unknown, duplicate, empty and malformed selections preserve the draft without granting access', async () => {
  const db = database(), record = draft();
  await db.store.createPendingConnection(record);
  for (const ids of [[], ['999'], ['111', '999'], ['111', '111'], [111], '111', ['-1'], Array(201).fill('111')]) {
    await assert.rejects(db.store.confirmPendingConnection(selection(record, ids)), { code: 'INSTAGRAM_INVALID_SELECTION' });
    assert.ok(db.data.pending.has(record.id));
    assert.equal(db.data.accounts.size, 0);
  }
});

test('Expiry cleanup persists on failed confirmation and does not discard another live session', async () => {
  const db = database(), record = draft({ expiresAt: at(50) }), live = draft({ sessionHash: 'b'.repeat(64) });
  await db.store.createPendingConnection(record);
  await db.store.createPendingConnection(live);
  await assert.rejects(db.store.confirmPendingConnection(selection(record, ['111'], 50)), { code: 'INSTAGRAM_SELECTION_EXPIRED' });
  assert.equal(db.data.pending.has(record.id), false);
  assert.equal(db.data.pending.has(live.id), true);
  assert.equal(db.data.accounts.size, 0);
  const oldSession = draft({ sessionHash: 'c'.repeat(64), expiresAt: at(60) });
  await db.store.createPendingConnection(oldSession);
  await db.store.createPendingConnection(draft({ createdAt: at(70) }));
  assert.equal(db.data.pending.has(oldSession.id), false, 'New authorizations purge abandoned expired sessions');
});

test('Only five recent pending selections are retained per session', async () => {
  const db = database();
  const foreign = draft({ sessionHash: 'b'.repeat(64) });
  await db.store.createPendingConnection(foreign);
  const records = Array.from({ length: 7 }, (_, index) => draft({ createdAt: at(index + 10) }));
  for (const record of records) await db.store.createPendingConnection(record);
  assert.equal(db.data.pending.size, 6);
  assert.ok(db.data.pending.has(foreign.id));
  for (const [index, record] of records.entries()) assert.equal(db.data.pending.has(record.id), index >= 2);
});

test('An account save or audit failure rolls back credentials, caches and draft consumption together', async () => {
  const db = database(), existing = db.seedAccount('222'), record = draft();
  db.data.caches.add(existing.id);
  await db.store.createPendingConnection(record);
  const before = structuredClone(db.data.accounts);
  db.failAudit();
  await assert.rejects(db.store.confirmPendingConnection(selection(record, ['111', '222'])), /Audit storage failed/);
  assert.deepEqual(db.data.accounts, before);
  assert.ok(db.data.caches.has(existing.id));
  assert.ok(db.data.pending.has(record.id));
  assert.equal(db.data.audits.length, 0);
});

test('A pending authorization cannot restore an account disconnected after the OAuth flow began', async () => {
  const db = database(), account = db.seedAccount(), record = draft();
  await db.store.createPendingConnection(record);
  await db.store.disconnect(account.id, USER, at(20));
  await assert.rejects(db.store.confirmPendingConnection(selection(record, ['111'], 30)), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.equal(db.data.accounts.get(account.id).status, 'disconnected');
  assert.equal(db.data.accounts.get(account.id).token_ciphertext, null);
  assert.ok(db.data.pending.has(record.id));
});

test('Confirmation time prevents a later-started stale flow from overwriting the most recently saved credentials', async () => {
  const db = database(), first = draft(), second = draft({ tokenIssuedAt: at(30), createdAt: at(30),
    flow: { userId: USER, sessionHash: SESSION, configId: CONFIG, createdAt: at(20).toISOString() } });
  await db.store.createPendingConnection(first);
  await db.store.createPendingConnection(second);
  const [saved] = await db.store.confirmPendingConnection(selection(first, ['111'], 50));
  const version = db.data.accounts.get(saved.id).credential_version;
  await assert.rejects(db.store.confirmPendingConnection(selection(second, ['111'], 60)), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  assert.equal(db.data.accounts.get(saved.id).credential_version, version);
  assert.equal(db.data.accounts.get(saved.id).credential_updated_at.getTime(), at(50).getTime());
});

test('Reconnect selection is limited to the requested identity and credential generation', async () => {
  const db = database(), account = db.seedAccount(), record = draft();
  record.flow.reconnectAccountId = account.id;
  record.flow.reconnectVersion = account.credential_version;
  await db.store.createPendingConnection(record);
  for (const ids of [['222'], ['111', '222']]) {
    await assert.rejects(db.store.confirmPendingConnection(selection(record, ids)), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  }
  const [saved] = await db.store.confirmPendingConnection(selection(record, ['111']));
  assert.equal(saved.id, account.id);
  assert.notEqual(db.data.accounts.get(saved.id).credential_version, record.flow.reconnectVersion);
  assert.equal(db.data.accounts.size, 1);
});

test('A changed configuration or expired provider token cannot be confirmed', async () => {
  const db = database(), record = draft();
  await db.store.createPendingConnection(record);
  await assert.rejects(db.store.confirmPendingConnection({ ...selection(record, ['111']), configId: 'other' }), { code: 'INSTAGRAM_CONNECTION_CHANGED' });
  const expiredToken = draft({ tokenExpiresAt: at(50) });
  await db.store.createPendingConnection(expiredToken);
  await assert.rejects(db.store.confirmPendingConnection(selection(expiredToken, ['111'])), { status: 409, code: 'INSTAGRAM_AUTH_EXPIRED' });
  assert.equal(db.data.accounts.size, 0);
  assert.ok(db.data.pending.has(expiredToken.id));
});

test('Concurrent confirmations consume a selection only once', async () => {
  const db = database(), record = draft();
  await db.store.createPendingConnection(record);
  const results = await Promise.allSettled([
    db.store.confirmPendingConnection(selection(record, ['111'])),
    db.store.confirmPendingConnection(selection(record, ['222'])),
  ]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.find(item => item.status === 'rejected').reason.code, 'INSTAGRAM_SELECTION_EXPIRED');
  assert.equal(db.data.accounts.size, 1);
  assert.equal(db.data.pending.size, 0);
  assert.equal(db.data.audits.length, 1);
});

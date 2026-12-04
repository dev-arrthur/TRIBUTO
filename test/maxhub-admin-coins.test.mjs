import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { sha256 } from '../src/api/validation.mjs';
import { adminCoinGrantFields, MaxHubAdminCoinStore, MAX_ADMIN_COIN_GRANT } from '../src/maxhub/admin-coins.mjs';
import { MaxHubCoreStore } from '../src/maxhub/core-store.mjs';
import { createMaxHubCoreRouter } from '../src/maxhub/core-routes.mjs';
import { MaxHubShopStore } from '../src/maxhub/shop-store.mjs';
import { ADMIN_COIN_ACTION, awardMaxcoin, maxcoinLabel } from '../src/maxhub/points.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';

const recipient = '02000000-0000-4000-8000-000000000001';
const otherRecipient = '02000000-0000-4000-8000-000000000002';
const admin = { _id: '02000000-0000-4000-8000-000000000003', name: 'Administradora', role: 'admin', active: true };
const newGrant = overrides => ({ amount: 500, reason: 'Reconhecimento pela entrega', idempotencyKey: randomUUID(), ...overrides });

// Models the user-row mutex shared with purchases, unique request locks and rollback.
// All mutation reads require the user lock; writes become visible only at commit.
function fixture({ earned = 400, active = true } = {}) {
  const accounts = new Map([
    [recipient, { id: recipient, name: 'Colaborador', active, admission: '2025-01-01', earned, inventory: new Map(), equipment: new Map(), ledger: new Map() }],
    [otherRecipient, { id: otherRecipient, name: 'Outro', active: true, admission: null, earned: 0, inventory: new Map(), equipment: new Map(), ledger: new Map() }],
    [admin._id, { id: admin._id, name: admin.name, active: true, admission: null, earned: 0, inventory: new Map(), equipment: new Map(), ledger: new Map() }],
  ]);
  const grants = new Map();
  const audits = [];
  const locks = new Map();
  async function acquire(key) {
    const previous = locks.get(key) || Promise.resolve();
    let release;
    const next = new Promise(resolve => { release = resolve; });
    locks.set(key, previous.then(() => next));
    await previous;
    return release;
  }
  const duplicate = () => Object.assign(new Error('duplicate request'), { code: 'ER_DUP_ENTRY' });
  const clone = row => ({ ...row, inventory: new Map(row.inventory), equipment: new Map(row.equipment), ledger: new Map(row.ledger) });
  function wallet(row) { return { earned: row.earned, spent: [...row.inventory.values()].reduce((sum, item) => sum + item.paid_points, 0) }; }
  function rowsForUser(id, localGrants = new Map()) {
    return [...new Map([...grants, ...localGrants]).values()].filter(row => row.user_id === id)
      .map(row => ({ ...row, actor_name: accounts.get(row.actor_id)?.name })).slice(-20).reverse();
  }
  const platform = {
    accounts, grants, audits,
    failAudit: false,
    pool: {
      async execute(source, args) {
        const sql = source.replace(/\s+/g, ' ').trim();
        const row = accounts.get(args?.[0]);
        if (sql.includes(' AS earned') && sql.includes(' AS spent')) return [[wallet(row)]];
        if (sql.startsWith('SELECT item_id, paid_points')) return [[...row.inventory.values()]];
        if (sql.includes('FROM platform_maxhub_points entry')) return [[...row.ledger.values()].map(entry => ({
          ...entry, grant_reason: [...grants.values()].find(grant => grant.event_hash.equals(entry.event_hash))?.reason,
        }))];
        if (sql.includes('ORDER BY points DESC')) return [[...accounts.values()].filter(row => row.active).sort((a, b) => b.earned - a.earned).map(row => ({
          id: row.id, name: row.name, points: row.earned, has_avatar: 0, admission_date: row.admission,
        }))];
        if (sql.includes('JOIN platform_maxhub_badge_overrides')) return [args.map(id => ({id, admission_date:accounts.get(id).admission}))];
        throw new Error(`Unexpected pool query: ${sql}`);
      },
    },
    async transaction(callback) {
      let lockedId;
      let row;
      const release = [];
      const pendingGrants = new Map();
      const pendingAudits = [];
      const connection = {
        async execute(source, args) {
          const sql = source.replace(/\s+/g, ' ').trim();
          if (sql === 'SELECT id, name, active FROM platform_users WHERE id = ? FOR UPDATE'
            || sql === 'SELECT id FROM platform_users WHERE id = ? AND active = 1 FOR UPDATE') {
            assert.equal(lockedId, undefined);
            release.push(await acquire(`user:${args[0]}`));
            lockedId = args[0];
            row = accounts.has(lockedId) ? clone(accounts.get(lockedId)) : null;
            return [row && (!sql.includes('active = 1') || row.active) ? [row] : []];
          }
          assert.ok(lockedId, 'Lock the recipient row before reading or changing a wallet');
          await Promise.resolve();
          if (sql.startsWith('SELECT request_id')) return [grants.has(args[0]) ? [grants.get(args[0])] : []];
          if (sql.startsWith('INSERT INTO platform_maxhub_admin_coin_grants')) {
            release.push(await acquire(`request:${args[0]}`));
            if (grants.has(args[0])) throw duplicate();
            const [request_id, user_id, actor_id, event_hash, amount, reason, created_at] = args;
            assert.equal(user_id, lockedId);
            pendingGrants.set(request_id, { request_id, user_id, actor_id, event_hash, amount, reason, created_at });
            return [{ affectedRows: 1 }];
          }
          assert.equal(args[0], lockedId);
          if (sql.includes(' AS earned') && sql.includes(' AS spent')) return [[wallet(row)]];
          if (sql.startsWith('SELECT grant_record.request_id')) return [rowsForUser(lockedId, pendingGrants)];
          if (sql.startsWith('INSERT INTO platform_maxhub_points')) {
            const [user_id, action, event_hash, points, created_at] = args;
            const key = `${action}:${event_hash.toString('hex')}`;
            if (row.ledger.has(key)) throw duplicate();
            row.ledger.set(key, { user_id, action, event_hash, points, created_at }); row.earned += points;
            return [{ affectedRows: 1 }];
          }
          if (sql.startsWith('SELECT admission_date')) return [[{ admission_date: row.admission }]];
          if (sql.startsWith('INSERT INTO platform_maxhub_shop_inventory')) {
            const id = args[1];
            if (!row.inventory.has(id)) {
              const purchased = sql.includes("'purchase'");
              row.inventory.set(id, { item_id: id, paid_points: purchased ? args[2] : 0, source: purchased ? 'purchase' : args[2], acquired_at: args[3] });
            } else if (!sql.includes('ON DUPLICATE KEY')) throw duplicate();
            return [{ affectedRows: 1 }];
          }
          if (sql.startsWith('SELECT item_id FROM platform_maxhub_shop_inventory')) return [row.inventory.has(args[1]) ? [{ item_id: args[1] }] : []];
          if (sql.startsWith('SELECT item_id, paid_points')) return [[...row.inventory.values()]];
          if (sql.startsWith('SELECT equipment.category')) return [[...row.equipment].map(([category, item_id]) => ({ category, item_id }))];
          throw new Error(`Unexpected transaction query: ${sql}`);
        },
        audit: entry => pendingAudits.push(entry),
      };
      try {
        const result = await callback(connection);
        if (row) accounts.set(lockedId, row);
        for (const [key, value] of pendingGrants) grants.set(key, value);
        audits.push(...pendingAudits);
        return result;
      } finally { release.reverse().forEach(unlock => unlock()); }
    },
    async insertAudit(connection, action, actorId, subject, detail) {
      if (this.failAudit) throw new Error('audit unavailable');
      connection.audit({ action, actorId, subject, detail });
    },
  };
  const shop = new MaxHubShopStore(platform, { clock: () => new Date('2026-12-01T15:00:00Z') });
  const coins = new MaxHubAdminCoinStore(platform, { wallet: shop.wallet.bind(shop), clock: () => new Date('2026-12-01T15:00:00Z') });
  return { platform, shop, coins };
}

test('grant accepts only a bounded positive integer, an explicit reason and a UUID', async () => {
  const input = newGrant({ amount: MAX_ADMIN_COIN_GRANT, reason: '  Entrega reconhecida  ' });
  assert.equal(adminCoinGrantFields(input).reason, 'Entrega reconhecida');
  for (const amount of [undefined, null, true, '500', 0, -1, 1.5, 65536, Infinity, NaN]) {
    assert.throws(() => adminCoinGrantFields({ ...input, amount }), { code: 'MAXHUB_ADMIN_COINS_AMOUNT' });
  }
  for (const reason of ['', ' a ', null, 12, 'a'.repeat(501)]) assert.throws(() => adminCoinGrantFields({ ...input, reason }), { code: 'MAXHUB_ADMIN_COINS_REASON' });
  assert.throws(() => adminCoinGrantFields({ ...input, idempotencyKey: 'request-1' }), { code: 'MAXHUB_ADMIN_COINS_INPUT' });
  assert.equal(maxcoinLabel(ADMIN_COIN_ACTION), 'Crédito administrativo de MaxCoins');
  await assert.rejects(awardMaxcoin({}, recipient, ADMIN_COIN_ACTION, 'invalid-public-award'), TypeError);
});

test('administrative credit is additive, audited and returns recent grants without changing access', async () => {
  const { coins, platform } = fixture();
  const input = newGrant({ amount: 1200 });
  const result = await coins.grant(recipient, input, admin);
  assert.equal(result.replayed, false);
  assert.deepEqual(result.wallet, { earned: 1600, spent: 0, balance: 1600 });
  assert.equal(result.grant.reason, input.reason);
  assert.equal(result.recentGrants[0].actorName, admin.name);
  assert.equal(platform.audits.length, 1);
  assert.deepEqual(platform.audits[0], { action: 'maxhub.coins.grant', actorId: admin._id, subject: recipient,
    detail: { amount: 1200, reason: input.reason, idempotencyKey: input.idempotencyKey, balanceBefore: 400, balanceAfter: 1600 } });
  assert.equal(platform.accounts.get(recipient).active, true);
  assert.equal(platform.accounts.get(otherRecipient).earned, 0);
});

test('retry and simultaneous duplicate request commit exactly one grant and one ledger entry', async () => {
  const { coins, platform } = fixture();
  const input = newGrant();
  const results = await Promise.all([coins.grant(recipient, input, admin), coins.grant(recipient, input, admin)]);
  assert.deepEqual(results.map(result => result.replayed).sort(), [false, true]);
  const later = await coins.grant(recipient, input, admin);
  assert.equal(later.replayed, true);
  assert.equal(later.wallet.balance, 900);
  assert.equal(platform.grants.size, 1);
  assert.equal(platform.accounts.get(recipient).ledger.size, 1);
  assert.equal(platform.audits.length, 1);
});

test('reusing a request UUID for different amount, reason, administrator or recipient is rejected', async () => {
  const { coins } = fixture();
  const input = newGrant();
  await coins.grant(recipient, input, admin);
  for (const change of [{ amount: 501 }, { reason: 'Outra entrega' }]) {
    await assert.rejects(coins.grant(recipient, { ...input, ...change }, admin), { code: 'MAXHUB_ADMIN_COINS_IDEMPOTENCY' });
  }
  await assert.rejects(coins.grant(recipient, input, { ...admin, _id: otherRecipient }), { code: 'MAXHUB_ADMIN_COINS_IDEMPOTENCY' });
  await assert.rejects(coins.grant(otherRecipient, input, admin), { code: 'MAXHUB_ADMIN_COINS_IDEMPOTENCY' });
});

test('a request UUID raced across two recipients cannot credit both wallets', async () => {
  const { coins, platform } = fixture();
  const input = newGrant();
  const results = await Promise.allSettled([coins.grant(recipient, input, admin), coins.grant(otherRecipient, input, admin)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'MAXHUB_ADMIN_COINS_IDEMPOTENCY');
  assert.equal(platform.grants.size, 1);
  assert.equal(platform.accounts.get(recipient).earned + platform.accounts.get(otherRecipient).earned, 900);
});

test('different simultaneous grants accumulate and grant/purchase share the recipient lock', async () => {
  const { coins, shop } = fixture({ earned: 4400 });
  await Promise.all([coins.grant(recipient, newGrant({ amount: 300 }), admin), coins.grant(recipient, newGrant({ amount: 400 }), admin)]);
  const [credit, purchase] = await Promise.all([
    coins.grant(recipient, newGrant({ amount: 500 }), admin), shop.purchase(recipient, 'max-santa'),
  ]);
  assert.equal(credit.wallet.earned, 5600);
  assert.equal(purchase.wallet.spent, 4800);
  assert.deepEqual((await coins.snapshot(recipient)).wallet, { earned: 5600, spent: 4800, balance: 800 });
});

test('inactive or unknown users cannot receive new credit; an applied retry stays idempotent after deactivation', async () => {
  const { coins, platform } = fixture({ active: false });
  assert.equal((await coins.snapshot(recipient)).user.active, false);
  await assert.rejects(coins.grant(recipient, newGrant(), admin), { code: 'MAXHUB_ADMIN_COINS_INACTIVE' });
  await assert.rejects(coins.grant(randomUUID(), newGrant(), admin), { code: 'MAXHUB_ADMIN_COINS_USER' });
  platform.accounts.get(recipient).active = true;
  const input = newGrant();
  await coins.grant(recipient, input, admin);
  platform.accounts.get(recipient).active = false;
  assert.equal((await coins.grant(recipient, input, admin)).replayed, true);
});

test('audit failure rolls back the idempotency record and points, allowing a safe retry', async () => {
  const { coins, platform } = fixture();
  const input = newGrant();
  platform.failAudit = true;
  await assert.rejects(coins.grant(recipient, input, admin), /audit unavailable/);
  assert.equal(platform.grants.size, 0);
  assert.equal(platform.accounts.get(recipient).earned, 400);
  platform.failAudit = false;
  assert.equal((await coins.grant(recipient, input, admin)).wallet.balance, 900);
});

test('credit enters wallet, earned ranking and readable personal point history', async () => {
  const { coins, platform } = fixture();
  await coins.grant(recipient, newGrant({ amount: 1000, reason: 'Entrega do projeto' }), admin);
  const core = new MaxHubCoreStore(platform);
  const points = await core.points(recipient);
  assert.equal(points.total, 1400);
  assert.equal(points.lifetimePoints, 1400);
  assert.equal(points.entries[0].label, 'Crédito administrativo de MaxCoins · Entrega do projeto');
  assert.equal((await core.leaderboard(recipient)).my.points, 1400);
});

test('HTTP routes require authentication, administrator role and CSRF without modifying permissions', async () => {
  const { coins } = fixture();
  const member = { _id: recipient, name: 'Colaborador', role: 'member', active: true, moduleGrants: { rh: 'manage' } };
  const users = [admin, member];
  const sessions = users.map((user, index) => ({ userId: user._id, token: String(index + 1).repeat(64), csrfToken: `csrf-${index}` }));
  const platform = {
    async findSession(hash) { return sessions.find(session => sha256(session.token) === hash); },
    async findUserById(id) { return users.find(user => user._id === id); },
  };
  const router = createPlatformRouter({ store: platform, maxhubCore: createMaxHubCoreRouter({ adminCoins: coins }) });
  const server = http.createServer((req, res) => router(req, res, new URL(req.url, 'http://localhost').pathname));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  async function request(path, session, { method = 'GET', input, csrf = session?.csrfToken } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/platform/maxhub/users/${path}`, {
      method, headers: { ...(input ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: `tributo_session=${session.token}` } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}) },
      body: input && JSON.stringify(input),
    });
    return { status: response.status, data: await response.json() };
  }
  try {
    const input = newGrant();
    assert.equal((await request(`${recipient}/wallet`)).status, 401);
    assert.equal((await request(`${recipient}/wallet`, sessions[1])).status, 403);
    assert.equal((await request(`${recipient}/coins`, sessions[1], { method: 'POST', input })).status, 403);
    assert.equal((await request(`${recipient}/coins`, sessions[0], { method: 'POST', input, csrf: '' })).data.error, 'CSRF');
    assert.equal((await request(`${recipient}/wallet`, sessions[0])).data.wallet.balance, 400);
    assert.equal((await request(`${recipient}/coins`, sessions[0], { method: 'POST', input: { ...input, amount: '500' } })).status, 400);
    const result = await request(`${recipient}/coins`, sessions[0], { method: 'POST', input: { ...input, actorId: member._id, role: 'admin', active: false } });
    assert.equal(result.status, 200);
    assert.equal(result.data.grant.actorId, admin._id);
    assert.equal(result.data.wallet.balance, 900);
    assert.equal(member.role, 'member');
    assert.deepEqual(member.moduleGrants, { rh: 'manage' });
    assert.equal(member.active, true);
    assert.equal((await request(`${recipient}/coins`, sessions[0], { method: 'POST', input })).data.replayed, true);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

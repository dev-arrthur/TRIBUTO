import test from 'node:test';
import assert from 'node:assert/strict';
import { MaxHubShopStore } from '../src/maxhub/shop-store.mjs';
import { SHOP_CATALOG, gift2026Eligibility } from '../src/maxhub/shop-catalog.mjs';
import { createMaxHubShopRouter } from '../src/maxhub/shop-routes.mjs';
import { MaxHubCoreStore } from '../src/maxhub/core-store.mjs';

// Transaction adapter models a database row lock and rollback. A read before the
// wallet's FOR UPDATE lock fails, so concurrent tests cannot pass by accident.
function database(initial = {}) {
  const accounts = new Map(Object.entries(initial).map(([id, data]) => [id, {
    earned: 0, admission: null, active: true, inventory: new Map(), equipment: new Map(), audits: [], ...data,
  }]));
  const locks = new Map();
  const clone = account => ({ ...account, inventory: new Map(account.inventory), equipment: new Map(account.equipment), audits: [...account.audits] });
  async function acquire(id) {
    const before = locks.get(id) || Promise.resolve();
    let release;
    const after = new Promise(resolve => { release = resolve; });
    locks.set(id, before.then(() => after));
    await before;
    return release;
  }
  function execute(account, sql, args) {
    if (sql.startsWith('SELECT admission_date')) return [[{ admission_date: account.admission }]];
    if (sql.includes(' AS earned') && sql.includes(' AS spent')) {
      return [[{ earned: account.earned, spent: [...account.inventory.values()].reduce((sum, row) => sum + row.paid_points, 0) }]];
    }
    if (sql.startsWith('INSERT INTO platform_maxhub_shop_inventory')) {
      const id = args[1];
      if (!account.inventory.has(id)) {
        const purchase = sql.includes("'purchase'");
        account.inventory.set(id, { item_id: id, paid_points: purchase ? args[2] : 0,
          source: purchase ? 'purchase' : args[2], acquired_at: args[3] });
      } else if (!sql.includes('ON DUPLICATE KEY')) throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('SELECT item_id FROM platform_maxhub_shop_inventory')) return [account.inventory.has(args[1]) ? [{ item_id: args[1] }] : []];
    if (sql.startsWith('SELECT item_id, paid_points')) return [[...account.inventory.values()]];
    if (sql.startsWith('SELECT equipment.category')) return [[...account.equipment].filter(([, id]) => account.inventory.has(id)).map(([category, item_id]) => ({ category, item_id }))];
    if (sql.startsWith('INSERT INTO platform_maxhub_shop_equipment')) { account.equipment.set(args[1], args[2]); return [{ affectedRows: 1 }]; }
    if (sql.startsWith('DELETE FROM platform_maxhub_shop_equipment')) { account.equipment.delete(args[1]); return [{ affectedRows: 1 }]; }
    throw new Error(`Unexpected SQL: ${sql}`);
  }
  const store = {
    accounts,
    pool: { async execute(sql, args) { return execute(accounts.get(args[0]), sql.replace(/\s+/g, ' ').trim(), args); } },
    async transaction(callback) {
      let lockedId;
      let account;
      let release;
      const connection = {
        async execute(source, args) {
          const sql = source.replace(/\s+/g, ' ').trim();
          if (sql === 'SELECT id FROM platform_users WHERE id = ? AND active = 1 FOR UPDATE') {
            assert.equal(lockedId, undefined, 'Acquire the user lock only once');
            release = await acquire(args[0]);
            lockedId = args[0];
            account = accounts.has(lockedId) ? clone(accounts.get(lockedId)) : null;
            return [account?.active ? [{ id: lockedId }] : []];
          }
          assert.ok(lockedId, 'A consistent read must not precede the wallet lock');
          assert.equal(args[0], lockedId, 'Transaction is restricted to the authenticated wallet');
          await Promise.resolve();
          return execute(account, sql, args);
        },
        audit(entry) { account.audits.push(entry); },
      };
      try {
        const result = await callback(connection);
        if (account) accounts.set(lockedId, account);
        return result;
      } finally { release?.(); }
    },
    async insertAudit(connection, action, actor, item, details) { connection.audit({ action, actor, item, details }); },
  };
  return store;
}

function fixture({ earned = 15000, admission = '2025-03-01', now = '2026-12-01T15:00:00Z' } = {}) {
  const db = database({ alice: { earned, admission }, bob: { earned: 5000, admission: '2027-01-01' } });
  let instant = new Date(now);
  const shop = new MaxHubShopStore(db, { clock: () => instant });
  return { db, shop, time: value => { instant = new Date(value); } };
}

test('catalog applies the sixfold price adjustment and supplies all catalog assets', () => {
  assert.deepEqual(Object.fromEntries(SHOP_CATALOG.map(item => [item.id, item.price])), {
    'max-default': 0, 'banner-merry-christmas': 3600, 'max-santa': 4800, 'max-snowman': 5400,
    'max-elf': 6600, 'max-2026': 0, 'frame-merry-christmas': 1800,
    'banner-matrix': 11400, 'max-blueman': 29400, 'banner-medieval': 12600,
    'max-matriz': 17400, 'max-verao': 11400, 'max-nerd': 9600,
    'max-dinossauro': 20400, 'max-formatura': 12600, 'max-vaca': 14400,
    'frame-matriz': 3000, 'frame-verao': 3600, 'frame-formatura': 2400,
    'frame-nave-vaca': 4800,
    'max-jiujitsu': 18000,
    'max-corredor': 15000,
    'max-ciclista': 11400,
    'max-jogador': 13800,
    'frame-rio-de-janeiro': 5400,
    'frame-diversoes': 3600,
    'frame-futebol': 2400,
    'banner-futebol': 4800,
    'banner-max-pirata': 10800,
    'banner-max-samurai': 16800,
    'banner-max-velho-oeste': 11400,
    'banner-max-intergalactico': 19200,
    'banner-max-cyberpunk': 18000,
    'banner-max-jurassico': 17400,
    'banner-max-feiticeiro': 21000,
    'banner-max-carioca': 8400,
    'banner-max-acampamento': 7200,
    'banner-max-diversoes': 9000,
    'banner-max-domador-de-dragoes': 30000,
    'banner-max-olimpo': 27000,
    'banner-max-atlantida': 25200,
    'max-pirata': 13200,
    'max-explorador': 24000,
    'max-formula-1': 19200,
    'max-samurai': 22800,
    'max-cavaleiro-real': 30000,
  });
  assert.ok(SHOP_CATALOG.every(item => item.imageUrl === `/assets/maximum-shop/${item.id}.png` && item.permanent));
});

test('2026 entitlement accepts boundary dates, rejects unknown/invalid/future dates and survives later years', () => {
  for (const date of ['2000-01-01', '2026-01-01', '2026-12-31']) {
    assert.equal(gift2026Eligibility(date, '2026-12-31').eligible, true);
    assert.equal(gift2026Eligibility(date, '2027-12-31').eligible, true);
  }
  for (const date of [null, '', 'not-a-date', '2026-02-31', '2027-01-01']) assert.equal(gift2026Eligibility(date, '2027-12-31').eligible, false);
  assert.equal(gift2026Eligibility('2026-12-31', '2026-12-01').eligible, false);
});

test('default Max and eligible 2026 present are automatic, permanent and free', async () => {
  const { shop, db, time } = fixture({ earned: 0 });
  const first = await shop.snapshot('alice');
  assert.deepEqual(first.inventory.map(item => item.id).sort(), ['max-2026', 'max-default']);
  assert.deepEqual(first.wallet, { earned: 0, spent: 0, balance: 0 });
  await shop.equip('alice', 'pet', 'max-2026');
  time('2028-01-01T15:00:00Z');
  db.accounts.get('alice').admission = null;
  const later = await shop.snapshot('alice');
  assert.equal(later.eligibility2026.eligible, false);
  assert.equal(later.eligibility2026.owned, true);
  assert.equal(later.equipped.pet, 'max-2026');
  assert.equal(later.appearance.pet.id, 'max-2026');
  assert.equal(later.inventory.find(item => item.id === 'max-2026').acquiredAt, first.inventory.find(item => item.id === 'max-2026').acquiredAt);
});

test('missing admission never grants 2026, including through direct purchase/equipment requests', async () => {
  const { shop } = fixture({ admission: null });
  const snapshot = await shop.snapshot('alice');
  assert.deepEqual(snapshot.inventory.map(item => item.id), ['max-default']);
  assert.match(snapshot.eligibility2026.reason, /RH/);
  await assert.rejects(shop.purchase('alice', 'max-2026'), { code: 'MAXHUB_SHOP_GIFT_INELIGIBLE' });
  await assert.rejects(shop.equip('alice', 'pet', 'max-2026'), { code: 'MAXHUB_SHOP_NOT_OWNED' });
});

test('purchase uses earned points once and retry does not charge twice', async () => {
  const { shop, db } = fixture();
  const first = await shop.purchase('alice', 'banner-merry-christmas');
  assert.deepEqual(first.wallet, { earned: 15000, spent: 3600, balance: 11400 });
  const second = await shop.purchase('alice', 'banner-merry-christmas');
  assert.deepEqual(second.wallet, first.wallet);
  assert.equal(second.inventory.filter(item => item.id === 'banner-merry-christmas').length, 1);
  assert.equal(db.accounts.get('alice').audits.length, 1);
  assert.equal((await shop.wallet('bob')).balance, 5000);
});

test('simultaneous double click owns one item with one debit', async () => {
  const { shop, db } = fixture({ earned: 5400 });
  const responses = await Promise.all([shop.purchase('alice', 'max-snowman'), shop.purchase('alice', 'max-snowman')]);
  assert.ok(responses.every(response => response.wallet.balance === 0));
  assert.equal(db.accounts.get('alice').audits.length, 1);
  assert.equal((await shop.snapshot('alice')).inventory.filter(item => item.id === 'max-snowman').length, 1);
});

test('simultaneous different purchases cannot overspend the same wallet', async () => {
  const { shop } = fixture({ earned: 6000 });
  const responses = await Promise.allSettled([shop.purchase('alice', 'max-santa'), shop.purchase('alice', 'max-snowman')]);
  assert.equal(responses.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(responses.find(result => result.status === 'rejected').reason.code, 'MAXHUB_SHOP_INSUFFICIENT_FUNDS');
  const result = await shop.snapshot('alice');
  assert.equal(result.wallet.spent, 4800);
  assert.equal(result.wallet.balance, 1200);
  assert.equal(result.inventory.filter(item => item.source === 'purchase').length, 1);
});

test('equipment enforces ownership and category; reset retains the purchase', async () => {
  const { shop } = fixture();
  await assert.rejects(shop.equip('alice', 'frame', 'frame-merry-christmas'), { code: 'MAXHUB_SHOP_NOT_OWNED' });
  await shop.purchase('alice', 'frame-merry-christmas');
  await assert.rejects(shop.equip('alice', 'banner', 'frame-merry-christmas'), { code: 'MAXHUB_SHOP_CATEGORY_MISMATCH' });
  const active = await shop.equip('alice', 'frame', 'frame-merry-christmas');
  assert.equal(active.appearance.frame.imageUrl, '/assets/maximum-shop/frame-merry-christmas.png');
  const reset = await shop.equip('alice', 'frame', null);
  assert.equal(reset.equipped.frame, null);
  assert.equal(reset.catalog.find(item => item.id === 'frame-merry-christmas').owned, true);
  assert.equal(reset.wallet.balance, 13200);
  assert.equal((await shop.equip('alice', 'pet', null)).equipped.pet, 'max-default');
});

test('transaction failure rolls back inventory and debit together', async () => {
  const { shop, db } = fixture();
  const before = await shop.snapshot('alice');
  db.insertAudit = async () => { throw new Error('Audit storage failed'); };
  await assert.rejects(shop.purchase('alice', 'max-elf'), /Audit storage failed/);
  const after = await shop.snapshot('alice');
  assert.deepEqual(after.wallet, before.wallet);
  assert.equal(after.catalog.find(item => item.id === 'max-elf').owned, false);
});

test('shop API ignores client-provided price/user and validates product, category and payload', async () => {
  const { shop } = fixture();
  const router = createMaxHubShopRouter(shop);
  const request = async (route, method, input) => {
    let response;
    await router.handleHttp({ req: { method }, res: {}, route, user: { _id: 'alice' },
      send: (_res, status, data) => { response = { status, data }; }, readBody: async () => input });
    return response;
  };
  const bought = await request('/maxhub/shop/purchase', 'POST', { itemId: 'max-elf', price: -5000, userId: 'bob' });
  assert.equal(bought.data.wallet.balance, 8400);
  assert.equal((await shop.wallet('bob')).balance, 5000);
  await assert.rejects(request('/maxhub/shop/purchase', 'POST', null), { code: 'MAXHUB_SHOP_INPUT' });
  await assert.rejects(request('/maxhub/shop/purchase', 'POST', { itemId: '../../file' }), { code: 'MAXHUB_SHOP_ITEM' });
  await assert.rejects(request('/maxhub/shop/equipment', 'PUT', { itemId: 'max-elf', category: 'unknown' }), { code: 'MAXHUB_SHOP_CATEGORY' });
});

test('balance endpoint reports spending while ranking remains based on earned points', async () => {
  const { shop, db } = fixture();
  await shop.purchase('alice', 'max-elf');
  const core = new MaxHubCoreStore(db);
  core.shop = shop;
  const execute = db.pool.execute.bind(db.pool);
  db.pool.execute = async (sql, args) => {
    if (sql.includes('FROM platform_maxhub_points entry')) return [[{ action: 'visit', points: 15000, total: 15000, created_at: '2026-12-01 15:00:00.000' }]];
    if (sql.includes('ORDER BY points DESC')) return [[{ id: 'alice', name: 'Alice', points: 15000, has_avatar: 0, admission_date: '2025-03-01' }]];
    if (sql.includes('JOIN platform_maxhub_badge_overrides')) return [[{id:'alice', badge_id:'tenure-20', decision:'granted'}]];
    return execute(sql, args);
  };
  const points = await core.points('alice');
  assert.equal(points.total, 8400);
  assert.equal(points.lifetimePoints, 15000);
  assert.equal(points.purchases[0].paidPrice, 6600);
  const ranking = await core.leaderboard('alice');
  assert.equal(ranking.my.points, 15000);
  assert.deepEqual(ranking.entries[0].nameBadges.map(badge => badge.id), ['tenure-20']);
});


test('the new catalog preserves historical paid prices, wallet spending and previously owned items', async () => {
  const { shop, db } = fixture();
  const acquiredAt = new Date('2026-12-02T15:00:00Z');
  db.accounts.get('alice').inventory.set('banner-merry-christmas', {
    item_id: 'banner-merry-christmas', paid_points: 600, source: 'purchase', acquired_at: acquiredAt,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = await shop.purchase('alice', 'banner-merry-christmas');
    assert.equal(snapshot.catalog.find(item => item.id === 'banner-merry-christmas').price, 3600);
    const owned = snapshot.inventory.find(item => item.id === 'banner-merry-christmas');
    assert.equal(owned.paidPrice, 600);
    assert.equal(owned.acquiredAt, acquiredAt.toISOString());
    assert.deepEqual(snapshot.wallet, { earned: 15000, spent: 600, balance: 14400 });
  }
  assert.equal(db.accounts.get('alice').audits.length, 0);
});

test('the former price cannot buy an item after the sixfold adjustment', async () => {
  const { shop } = fixture({ earned: 600 });
  await assert.rejects(shop.purchase('alice', 'banner-merry-christmas'), {
    code: 'MAXHUB_SHOP_INSUFFICIENT_FUNDS',
    message: 'Você precisa de 3000 MaxCoins a mais para adquirir este item.',
  });
  const snapshot = await shop.snapshot('alice');
  assert.deepEqual(snapshot.wallet, { earned: 600, spent: 0, balance: 600 });
  assert.equal(snapshot.catalog.find(item => item.id === 'banner-merry-christmas').owned, false);
});

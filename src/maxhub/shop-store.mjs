import { ApiError } from '../api/validation.mjs';
import { DEFAULT_MAX_ID, GIFT_2026_ID, GIFT_2026_CUTOFF, SHOP_CATALOG, SHOP_CATEGORIES,
  gift2026Eligibility, shopCategory, shopItem } from './shop-catalog.mjs';

const SCHEMAS = [
  `CREATE TABLE IF NOT EXISTS platform_maxhub_shop_inventory (
    user_id CHAR(36) NOT NULL,
    item_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    paid_points INT UNSIGNED NOT NULL DEFAULT 0,
    source VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    acquired_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id, item_id), KEY idx_maxhub_shop_acquired (user_id, acquired_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_shop_equipment (
    user_id CHAR(36) NOT NULL,
    category VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    item_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id, category)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const localDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

function iso(value) {
  return value instanceof Date ? value.toISOString() : `${String(value).replace(' ', 'T')}Z`;
}

function inventoryItem(row) {
  const product = SHOP_CATALOG.find(item => item.id === row.item_id);
  return { ...(product || { id: row.item_id, name: row.item_id }), paidPrice: Number(row.paid_points),
    source: row.source, acquiredAt: iso(row.acquired_at), permanent: true };
}

export class MaxHubShopStore {
  constructor(platformStore, { clock = () => new Date() } = {}) {
    this.platformStore = platformStore;
    this.pool = platformStore.pool;
    this.clock = clock;
  }

  async initialize() {
    for (const schema of SCHEMAS) await this.pool.query(schema);
    const now = this.clock();
    await this.pool.execute(`INSERT INTO platform_maxhub_shop_inventory (user_id, item_id, paid_points, source, acquired_at)
      SELECT id, ?, 0, 'included', ? FROM platform_users WHERE active = 1
      ON DUPLICATE KEY UPDATE item_id = VALUES(item_id)`, [DEFAULT_MAX_ID, now]);
    // Persist the gift once; later years or profile corrections never revoke an acquired item.
    await this.pool.execute(`INSERT INTO platform_maxhub_shop_inventory (user_id, item_id, paid_points, source, acquired_at)
      SELECT person.id, ?, 0, 'gift', ? FROM platform_users person
      INNER JOIN platform_user_employment employment ON employment.user_id = person.id
      WHERE person.active = 1 AND employment.admission_date >= '1000-01-01'
        AND employment.admission_date <= ? AND employment.admission_date <= ?
      ON DUPLICATE KEY UPDATE item_id = VALUES(item_id)`, [GIFT_2026_ID, now, GIFT_2026_CUTOFF, localDay.format(now)]);
  }

  async lockUser(connection, userId) {
    // All purchases/equipment/grants for one wallet serialize on this row.
    // Acquire this lock before any consistent read to avoid stale REPEATABLE READ snapshots.
    const [[person]] = await connection.execute('SELECT id FROM platform_users WHERE id = ? AND active = 1 FOR UPDATE', [userId]);
    if (!person) throw new ApiError(403, 'MAXHUB_SHOP_USER', 'Seu acesso à Loja Maximum está indisponível.');
  }

  async grantIncluded(connection, userId, now) {
    const [[employment]] = await connection.execute('SELECT admission_date FROM platform_user_employment WHERE user_id = ?', [userId]);
    const eligibility = gift2026Eligibility(employment?.admission_date, localDay.format(now));
    for (const [id, source] of [[DEFAULT_MAX_ID, 'included'], ...(eligibility.eligible ? [[GIFT_2026_ID, 'gift']] : [])]) {
      await connection.execute(`INSERT INTO platform_maxhub_shop_inventory (user_id, item_id, paid_points, source, acquired_at)
        VALUES (?, ?, 0, ?, ?) ON DUPLICATE KEY UPDATE item_id = VALUES(item_id)`, [userId, id, source, now]);
    }
    return eligibility;
  }

  async wallet(userId, connection = this.pool) {
    const [[row]] = await connection.execute(`SELECT
      (SELECT COALESCE(SUM(points), 0) FROM platform_maxhub_points WHERE user_id = ?) AS earned,
      (SELECT COALESCE(SUM(paid_points), 0) FROM platform_maxhub_shop_inventory WHERE user_id = ?) AS spent`, [userId, userId]);
    const earned = Number(row?.earned ?? 0);
    const spent = Number(row?.spent ?? 0);
    return { earned, spent, balance: earned - spent };
  }

  async inventory(userId, connection = this.pool) {
    const [rows] = await connection.execute(`SELECT item_id, paid_points, source, acquired_at
      FROM platform_maxhub_shop_inventory WHERE user_id = ? ORDER BY acquired_at DESC, item_id`, [userId]);
    return rows.map(inventoryItem);
  }

  async equipment(userId, connection = this.pool) {
    const [rows] = await connection.execute(`SELECT equipment.category, equipment.item_id
      FROM platform_maxhub_shop_equipment equipment
      INNER JOIN platform_maxhub_shop_inventory inventory ON inventory.user_id = equipment.user_id AND inventory.item_id = equipment.item_id
      WHERE equipment.user_id = ?`, [userId]);
    const equipped = { pet: DEFAULT_MAX_ID, banner: null, frame: null };
    for (const row of rows) {
      const product = SHOP_CATALOG.find(item => item.id === row.item_id);
      if (product && product.category === row.category) equipped[row.category] = product.id;
    }
    return equipped;
  }

  async publicAppearance(userId, connection = this.pool) {
    const equipped = await this.equipment(userId, connection);
    return Object.fromEntries(SHOP_CATEGORIES.map(category => [category,
      equipped[category] ? { ...shopItem(equipped[category]) } : null]));
  }

  async view(connection, userId, eligibility) {
    const wallet = await this.wallet(userId, connection);
    const inventory = await this.inventory(userId, connection);
    const equipped = await this.equipment(userId, connection);
    const owned = new Set(inventory.map(item => item.id));
    const eligibility2026 = gift2026Eligibility(eligibility.admissionDate, localDay.format(this.clock()), owned.has(GIFT_2026_ID));
    const catalog = SHOP_CATALOG.map(product => {
      const available = product.id !== GIFT_2026_ID || eligibility2026.eligible || owned.has(product.id);
      return { ...product, owned: owned.has(product.id), equipped: equipped[product.category] === product.id,
        available, ...(!available ? { lockedReason: eligibility2026.reason } : {}) };
    });
    const appearance = Object.fromEntries(SHOP_CATEGORIES.map(category => [category,
      equipped[category] ? { ...shopItem(equipped[category]) } : null]));
    return { catalog, wallet, inventory, equipped, appearance, eligibility2026 };
  }

  async snapshot(userId) {
    return this.platformStore.transaction(async connection => {
      await this.lockUser(connection, userId);
      const eligibility = await this.grantIncluded(connection, userId, this.clock());
      return this.view(connection, userId, eligibility);
    });
  }

  async purchase(userId, itemId) {
    const item = shopItem(itemId);
    return this.platformStore.transaction(async connection => {
      await this.lockUser(connection, userId);
      const now = this.clock();
      const eligibility = await this.grantIncluded(connection, userId, now);
      const [[existing]] = await connection.execute('SELECT item_id FROM platform_maxhub_shop_inventory WHERE user_id = ? AND item_id = ?', [userId, item.id]);
      // A double click or network retry returns the inventory without a second debit.
      if (existing) return this.view(connection, userId, eligibility);
      if (item.id === GIFT_2026_ID && !eligibility.eligible) {
        throw new ApiError(403, 'MAXHUB_SHOP_GIFT_INELIGIBLE', eligibility.reason);
      }
      const wallet = await this.wallet(userId, connection);
      if (wallet.balance < item.price) {
        throw new ApiError(409, 'MAXHUB_SHOP_INSUFFICIENT_FUNDS', `Você precisa de ${item.price - wallet.balance} MaxCoins a mais para adquirir este item.`);
      }
      await connection.execute(`INSERT INTO platform_maxhub_shop_inventory (user_id, item_id, paid_points, source, acquired_at)
        VALUES (?, ?, ?, 'purchase', ?)`, [userId, item.id, item.price, now]);
      if (this.platformStore.insertAudit) {
        await this.platformStore.insertAudit(connection, 'maxhub.shop.purchase', userId, item.id,
          { itemId: item.id, price: item.price, balanceAfter: wallet.balance - item.price });
      }
      return this.view(connection, userId, eligibility);
    });
  }

  async equip(userId, category, itemId) {
    shopCategory(category);
    const item = itemId === null ? null : shopItem(itemId);
    if (item && item.category !== category) {
      throw new ApiError(400, 'MAXHUB_SHOP_CATEGORY_MISMATCH', 'Este item pertence a outra categoria.');
    }
    return this.platformStore.transaction(async connection => {
      await this.lockUser(connection, userId);
      const now = this.clock();
      const eligibility = await this.grantIncluded(connection, userId, now);
      if (item) {
        const [[owned]] = await connection.execute('SELECT item_id FROM platform_maxhub_shop_inventory WHERE user_id = ? AND item_id = ?', [userId, item.id]);
        if (!owned) throw new ApiError(403, 'MAXHUB_SHOP_NOT_OWNED', 'Adquira este item na loja antes de usá-lo.');
        await connection.execute(`INSERT INTO platform_maxhub_shop_equipment (user_id, category, item_id, updated_at)
          VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE item_id = VALUES(item_id), updated_at = VALUES(updated_at)`, [userId, category, item.id, now]);
      } else {
        await connection.execute('DELETE FROM platform_maxhub_shop_equipment WHERE user_id = ? AND category = ?', [userId, category]);
      }
      return this.view(connection, userId, eligibility);
    });
  }
}

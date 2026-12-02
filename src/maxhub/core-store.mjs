import { MODULES, grantLevel } from '../platform/policy.mjs';
import { completedTenureYears, saoPauloDate } from '../platform/employment.mjs';
import { awardMaxcoin, MAXCOIN_RULES, maxcoinLabel } from './points.mjs';
import { MaxHubShopStore } from './shop-store.mjs';
import { MaxHubAdminCoinStore } from './admin-coins.mjs';
import { attachNameBadges, badgeSchema, BIRTH_MONTH_DAY_SQL, MANAGED_TENURE_THROUGH, manageBadges, nameBadgesFromAssigned, profileBadges } from './badges.mjs';

const SCHEMAS = [
  badgeSchema,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_behavioral_profiles (
    user_id CHAR(36) NOT NULL PRIMARY KEY,
    label VARCHAR(100) NOT NULL,
    assignment_key VARCHAR(80) NULL UNIQUE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_public_bios (
    user_id CHAR(36) PRIMARY KEY, token CHAR(36) NOT NULL UNIQUE, email VARCHAR(254) NOT NULL, phone VARCHAR(32) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_profiles (
    user_id CHAR(36) NOT NULL PRIMARY KEY,
    bio VARCHAR(600) NOT NULL, photo_mime VARCHAR(16) CHARACTER SET ascii NULL, photo_data MEDIUMBLOB NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_profile_details (
    user_id CHAR(36) NOT NULL PRIMARY KEY,
    skills_json LONGTEXT NOT NULL, links_json LONGTEXT NOT NULL, education_json LONGTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_points (
    user_id CHAR(36) NOT NULL,
    action VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_hash BINARY(32) NOT NULL, points SMALLINT UNSIGNED NOT NULL,
    created_at DATETIME(3) NOT NULL,
    PRIMARY KEY (user_id, action, event_hash),
    KEY idx_maxhub_user_points (user_id, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const sectors = MODULES.filter(({ legacy }) => !legacy).map(({ id, label }) => ({ id, label }));

function userSector(grants) {
  if (typeof grants === 'string') {
    try { grants = JSON.parse(grants); }
    catch { return null; }
  }
  const assigned = sectors.filter(({ id }) => ['view', 'edit', 'manage'].includes(grantLevel(grants?.[id])));
  return assigned.length === 1 ? assigned[0].id : null;
}

function toIso(value) {
  return value instanceof Date ? value.toISOString() : `${value.replace(' ', 'T')}Z`;
}

function storedList(value) {
  if (typeof value !== 'string') return [];
  try {
    const items = JSON.parse(value);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export class MaxHubCoreStore {
  constructor(platformStore, { clock = () => new Date() } = {}) {
    this.platformStore = platformStore;
    this.pool = platformStore.pool;
    this.clock = clock;
    this.shop = new MaxHubShopStore(platformStore, { clock });
    this.adminCoins = new MaxHubAdminCoinStore(platformStore, { wallet: this.shop.wallet.bind(this.shop), clock });
  }

  async initialize() {
    for (const schema of SCHEMAS) await this.pool.query(schema);
    await this.shop.initialize();
    await this.adminCoins.initialize();
    // Resolve the initial assignment once. Subsequent email and name changes do not move it.
    await this.pool.execute(`INSERT INTO platform_maxhub_behavioral_profiles (user_id, label, assignment_key)
      SELECT id, ?, ? FROM platform_users WHERE email = ? AND LOWER(TRIM(name)) = ? AND active = 1
      ON DUPLICATE KEY UPDATE assignment_key = platform_maxhub_behavioral_profiles.assignment_key`,
    ['Analista Planejador', 'initial-behavioral-profile', 'programacao@maximumcontabil.com.br', 'arthur ferreira']);
  }

  visit(userId, day) {
    return awardMaxcoin(this.pool, userId, 'visit', day);
  }

  manageBadges(userId, actor, change) {
    return manageBadges(this.platformStore, userId, actor, change, this.clock());
  }

  async leaderboard(userId) {
    const [rows] = await this.pool.execute(`SELECT person.id, person.name, profile.photo_mime IS NOT NULL AS has_avatar,
      employment.admission_date,
      COALESCE(balance.points, 0) AS points
      FROM platform_users person
      LEFT JOIN platform_maxhub_profiles profile ON profile.user_id = person.id
      LEFT JOIN platform_user_employment employment ON employment.user_id = person.id
      LEFT JOIN (SELECT user_id, SUM(points) AS points FROM platform_maxhub_points GROUP BY user_id) balance
        ON balance.user_id = person.id
      WHERE person.active = 1
      ORDER BY points DESC, person.name, person.id`);
    let priorPoints;
    let rank = 0;
    const entries = rows.map((row, index) => {
      const points = Number(row.points);
      if (points !== priorPoints) rank = index + 1;
      priorPoints = points;
      return { id: row.id, name: row.name, hasAvatar: Number(row.has_avatar) === 1,
        tenureYears: completedTenureYears(row.admission_date), points, rank };
    });
    const my = entries.find(({ id }) => id === userId);
    await attachNameBadges(this.pool, entries, this.clock());
    return { entries, my: { points: my?.points ?? 0, rank: my?.rank ?? null } };
  }

  async points(userId) {
    const [rows] = await this.pool.execute(`SELECT entry.action, entry.points, entry.created_at, grant_record.reason AS grant_reason,
      (SELECT SUM(points) FROM platform_maxhub_points WHERE user_id = ?) AS total
      FROM platform_maxhub_points entry
      LEFT JOIN platform_maxhub_admin_coin_grants grant_record ON entry.action = 'admin_grant'
        AND grant_record.user_id = entry.user_id AND grant_record.event_hash = entry.event_hash
      WHERE entry.user_id = ?
      ORDER BY entry.created_at DESC, entry.action, entry.event_hash LIMIT 100`, [userId, userId]);
    const wallet = await this.shop.wallet(userId);
    const purchases = (await this.shop.inventory(userId)).filter(item => item.paidPrice > 0);
    return {
      total: wallet.balance, lifetimePoints: wallet.earned, spent: wallet.spent, wallet, purchases,
      rules: MAXCOIN_RULES.filter(rule => rule.action !== 'celebrate'),
      entries: rows.map(row => ({
        action: row.action, label: row.grant_reason ? `${maxcoinLabel(row.action)} · ${row.grant_reason}` : maxcoinLabel(row.action),
        points: Number(row.points), createdAt: toIso(row.created_at), ...(row.grant_reason ? { reason: row.grant_reason } : {}),
      })),
    };
  }

  async profile(user) {
    const [[row]] = await this.pool.execute(`SELECT profile.bio, profile.photo_mime IS NOT NULL AS has_avatar,
      behavior.label AS behavioral_profile, details.skills_json, details.links_json, details.education_json, employment.admission_date, ${BIRTH_MONTH_DAY_SQL}
      FROM platform_users person LEFT JOIN platform_maxhub_profiles profile ON profile.user_id = person.id
      LEFT JOIN platform_user_profiles private_profile ON private_profile.user_id = person.id
      LEFT JOIN platform_maxhub_behavioral_profiles behavior ON behavior.user_id = person.id
      LEFT JOIN platform_maxhub_profile_details details ON details.user_id = person.id
      LEFT JOIN platform_user_employment employment ON employment.user_id = person.id
      WHERE person.id = ?`, [user._id]);
    const shop = await this.shop.snapshot(user._id);
    const lifetimePoints = shop.wallet.earned;
    const now = this.clock();
    const tenureYears = completedTenureYears(row?.admission_date, now);
    const badges = await profileBadges(this.pool, user._id, lifetimePoints, tenureYears, row?.birth_month_day === saoPauloDate(now).slice(5));
    return {
      id: user._id, name: user.name, bio: row?.bio ?? '', hasAvatar: Number(row?.has_avatar) === 1,
      admissionDate: row?.admission_date ?? null, tenureYears, managedTenureThrough: MANAGED_TENURE_THROUGH,
      behavioralProfile: row?.behavioral_profile ?? null,
      skills: storedList(row?.skills_json), personalLinks: storedList(row?.links_json), education: storedList(row?.education_json),
      badges, nameBadges: nameBadgesFromAssigned(badges),
      points: shop.wallet.balance, lifetimePoints, wallet: shop.wallet,
      appearance: shop.appearance, equipped: shop.equipped, eligibility2026: shop.eligibility2026,
      sector: userSector(user.moduleGrants),
    };
  }

  async updateProfile(user, { bio, photo, skills, personalLinks, education }) {
    await this.platformStore.transaction(async connection => {
      if (bio !== undefined || photo !== undefined) {
        await connection.execute(`INSERT INTO platform_maxhub_profiles (user_id, bio, photo_mime, photo_data)
          VALUES (?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE bio = IF(?, VALUES(bio), bio),
            photo_mime = IF(?, VALUES(photo_mime), photo_mime),
            photo_data = IF(?, VALUES(photo_data), photo_data)`, [
          user._id, bio ?? '', photo?.mime ?? null, photo?.data ?? null,
          bio !== undefined, photo !== undefined, photo !== undefined,
        ]);
      }
      const lists = [skills, personalLinks, education].map(items => items === undefined ? null : JSON.stringify(items));
      if (lists.some(items => items !== null)) {
        await connection.execute(`INSERT INTO platform_maxhub_profile_details (user_id, skills_json, links_json, education_json)
          VALUES (?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE skills_json = COALESCE(?, skills_json),
            links_json = COALESCE(?, links_json), education_json = COALESCE(?, education_json)`,
        [user._id, ...lists.map(items => items ?? '[]'), ...lists]);
      }
    });
    return this.profile(user);
  }

  async avatar(userId) {
    const [[row]] = await this.pool.execute(`SELECT profile.photo_mime AS mime, profile.photo_data AS data
      FROM platform_maxhub_profiles profile
      INNER JOIN platform_users person ON person.id = profile.user_id AND person.active = 1
      WHERE profile.user_id = ? AND profile.photo_mime IS NOT NULL`, [userId]);
    return row ?? null;
  }

  async shareBio(id, email, phone) {
    await this.pool.execute(`INSERT INTO platform_public_bios (user_id,token,email,phone) VALUES (?,UUID(),?,?)
      ON DUPLICATE KEY UPDATE email=VALUES(email), phone=VALUES(phone)`, [id,email,phone]);
    const [[row]] = await this.pool.execute('SELECT token FROM platform_public_bios WHERE user_id=?',[id]);
    return {path:'/bio/'+row.token};
  }

  async publicBio(token) {
    const [[row]] = await this.pool.execute(`SELECT u.name,b.email,b.phone,d.links_json,p.photo_mime,p.photo_data
      FROM platform_public_bios b JOIN platform_users u ON u.id=b.user_id AND u.active=1
      LEFT JOIN platform_maxhub_profiles p ON p.user_id=u.id LEFT JOIN platform_maxhub_profile_details d ON d.user_id=u.id
      WHERE b.token=?`,[token]);
    if (!row) return null;
    return {name:row.name, email:row.email, phone:row.phone, links:storedList(row.links_json),
      photo:row.photo_data ? 'data:'+row.photo_mime+';base64,'+row.photo_data.toString('base64') : null};
  }

  async teamProfile(id) {
    const [[row]] = await this.pool.execute(`SELECT u.name, u.module_grants, p.bio, behavior.label AS behavioral_profile,
      p.photo_mime IS NOT NULL AS has_avatar, d.skills_json, d.links_json, d.education_json, e.admission_date, ${BIRTH_MONTH_DAY_SQL},
      (SELECT COALESCE(SUM(points),0) FROM platform_maxhub_points WHERE user_id=u.id) AS earned
      FROM platform_users u LEFT JOIN platform_maxhub_profiles p ON p.user_id=u.id
      LEFT JOIN platform_user_profiles private_profile ON private_profile.user_id=u.id
      LEFT JOIN platform_maxhub_behavioral_profiles behavior ON behavior.user_id=u.id
      LEFT JOIN platform_maxhub_profile_details d ON d.user_id=u.id
      LEFT JOIN platform_user_employment e ON e.user_id=u.id WHERE u.id=? AND u.active=1`, [id]);
    if (!row) return null;
    const now = this.clock();
    const tenureYears = completedTenureYears(row.admission_date, now);
    const badges = await profileBadges(this.pool, id, Number(row.earned), tenureYears, row.birth_month_day === saoPauloDate(now).slice(5));
    return {id, appearance: await this.shop.publicAppearance(id), behavioralProfile:row.behavioral_profile ?? null, education:storedList(row.education_json), personalLinks:storedList(row.links_json), name:row.name, bio:row.bio, hasAvatar:Boolean(Number(row.has_avatar)), skills:storedList(row.skills_json),
      sector:sectors.find(s=>s.id===userSector(row.module_grants))?.label, tenureYears, managedTenureThrough: MANAGED_TENURE_THROUGH,
      badges, nameBadges:nameBadgesFromAssigned(badges)};
  }

  async directory(query) {
    const pattern = `%${query.replace(/[=%_]/g, '=$&')}%`;
    const [rows] = await this.pool.execute(`SELECT person.id, person.name, person.module_grants, employment.admission_date,
      profile.photo_mime IS NOT NULL AS has_avatar
      FROM platform_users person LEFT JOIN platform_maxhub_profiles profile ON profile.user_id = person.id
      LEFT JOIN platform_user_employment employment ON employment.user_id = person.id
      WHERE person.active = 1 AND person.name COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '='
      ORDER BY person.name, person.id LIMIT 100`, [pattern]);
    const people = rows.map(row => ({
      id: row.id, name: row.name, hasAvatar: Number(row.has_avatar) === 1, sector: userSector(row.module_grants),
      tenureYears: completedTenureYears(row.admission_date),
    }));
    await attachNameBadges(this.pool, people, this.clock());
    return { people, sectors };
  }
}

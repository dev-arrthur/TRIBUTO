import { ApiError } from '../api/validation.mjs';
import { completedTenureYears, saoPauloDate } from '../platform/employment.mjs';

export const MANAGED_TENURE_THROUGH = 20;
export const BIRTH_MONTH_DAY_SQL = `RIGHT(JSON_UNQUOTE(JSON_EXTRACT(
  IF(JSON_VALID(private_profile.profile_json), private_profile.profile_json, NULL), '$.birthDate')), 5) AS birth_month_day`;

export const BADGE_CATALOG = Object.freeze([
  { id: 'welcome', minimum: 0, label: 'Boas-vindas', description: 'Você faz parte do MaxHub.', icon: 'person-badge' },
  { id: 'active-participant', minimum: 1000, label: 'Participação ativa', description: 'Você acumulou 1.000 Maxcoin.', icon: 'graph-up' },
  { id: 'lasting-presence', minimum: 5000, label: 'Presença que soma', description: 'Você acumulou 5.000 Maxcoin.', icon: 'gift' },
  ...Array.from({ length: MANAGED_TENURE_THROUGH }, (_, index) => {
    const years = index + 1;
    return {
      id: `tenure-${years}`, years, label: years === 1 ? '1 Ano' : `${years} Anos`,
      description: `Reconhecimento por ${years === 1 ? '1 ano' : years + ' anos'} de casa.`, icon: 'award',
      imageUrl: `/assets/badges/tenure-${years}.webp?v=2`,
    };
  }),
  { id: 'birthday', label: 'Aniversariante', description: 'Celebra o seu aniversário.', icon: 'gift', imageUrl: '/assets/badges/birthday.webp' },
].map(Object.freeze));

const NAME_BADGE_CATALOG = BADGE_CATALOG.filter(badge => badge.years || badge.id === 'birthday');

export const badgeSchema = `CREATE TABLE IF NOT EXISTS platform_maxhub_badge_overrides (
  user_id CHAR(36) NOT NULL,
  badge_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  decision ENUM('granted','revoked') NOT NULL,
  PRIMARY KEY (user_id, badge_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

function qualifies(badge, earned, tenureYears, isBirthday) {
  if (badge.years) return tenureYears >= badge.years;
  if (badge.id === 'birthday') return isBirthday;
  return earned >= badge.minimum;
}

function isAssigned(automatic, override) {
  return override ? override === 'granted' : automatic;
}

function effectiveBadges(decisions, earned, tenureYears, isBirthday) {
  return BADGE_CATALOG.map(entry => {
    const {minimum, ...badge} = entry;
    const automatic = qualifies(entry, earned, tenureYears, isBirthday);
    const override = decisions.get(badge.id) ?? null;
    if (!automatic && override === 'granted') {
      badge.description = 'Reconhecimento atribuído pela administração.';
    } else if (minimum > 0 && !automatic) {
      badge.description = `Conquista ao acumular ${minimum.toLocaleString('pt-BR')} MaxCoins.`;
    }
    return { ...badge, automatic, override, assigned: isAssigned(automatic, override) };
  });
}

async function badgeList(connection, userId, earned, tenureYears, isBirthday) {
  const [rows] = await connection.execute('SELECT badge_id, decision FROM platform_maxhub_badge_overrides WHERE user_id=?', [userId]);
  const decisions = new Map(rows.map(row => [row.badge_id, row.decision]));
  return effectiveBadges(decisions, earned, tenureYears, isBirthday);
}

export function nameBadgesFromAssigned(badges) {
  let tenure;
  let birthday;
  for (const badge of badges) {
    if (badge.years && (!tenure || badge.years > tenure.years)) tenure = badge;
    if (badge.id === 'birthday') birthday = badge;
  }
  return [tenure, birthday].filter(Boolean).map(({id, label, imageUrl, years}) => (
    years ? {id, label, imageUrl, years} : {id, label, imageUrl}
  ));
}

function managedSnapshot(badges) {
  return {badges, nameBadges: nameBadgesFromAssigned(badges.filter(badge => badge.assigned))};
}

export async function attachNameBadges(connection, people, now = new Date()) {
  const ids = [...new Set(people.map(person => person?.id ?? person?._id).filter(Boolean))];
  if (!ids.length) {
    for (const person of people) {
      if (person) person.nameBadges = [];
    }
    return people;
  }
  const [rows] = await connection.execute(`SELECT u.id, e.admission_date, ${BIRTH_MONTH_DAY_SQL}, o.badge_id, o.decision
    FROM platform_users u LEFT JOIN platform_user_employment e ON e.user_id=u.id
    LEFT JOIN platform_user_profiles private_profile ON private_profile.user_id=u.id
    LEFT JOIN platform_maxhub_badge_overrides o ON o.user_id=u.id
    WHERE u.id IN (${ids.map(() => '?').join(',')})`, ids);
  const metadata = new Map();
  for (const row of rows) {
    if (!metadata.has(row.id)) metadata.set(row.id, {row, decisions:new Map()});
    if (row.badge_id) metadata.get(row.id).decisions.set(row.badge_id, row.decision);
  }
  const today = saoPauloDate(now).slice(5);
  const names = new Map();
  for (const [id, {row, decisions}] of metadata) {
    const years = completedTenureYears(row.admission_date, now);
    const isBirthday = row.birth_month_day === today;
    const assigned = NAME_BADGE_CATALOG.filter(badge =>
      isAssigned(qualifies(badge, 0, years, isBirthday), decisions.get(badge.id)));
    names.set(id, nameBadgesFromAssigned(assigned));
  }
  for (const person of people) {
    if (person) person.nameBadges = names.get(person.id ?? person._id) ?? [];
  }
  return people;
}

export async function profileBadges(connection, userId, earned, tenureYears = 0, isBirthday = false) {
  const items = await badgeList(connection, userId, earned, tenureYears, isBirthday);
  return items.filter(item => item.assigned).map(({ assigned, automatic, override, ...badge }) => badge);
}

export async function manageBadges(platformStore, userId, actor, change = null, now = new Date()) {
  if (actor?.role !== 'admin' || actor.active === false) throw new ApiError(403, 'FORBIDDEN', 'Acesso restrito a administradores.');
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(userId)) {
    throw new ApiError(400, 'MAXHUB_BADGE_USER', 'Confira o colaborador selecionado.');
  }
  if (change && (!BADGE_CATALOG.some(badge => badge.id === change.id) || typeof change.assigned !== 'boolean')) {
    throw new ApiError(400, 'MAXHUB_BADGE_UNKNOWN', 'Emblema desconhecido.');
  }
  return platformStore.transaction(async connection => {
    const [[person]] = await connection.execute(`SELECT u.id, e.admission_date, ${BIRTH_MONTH_DAY_SQL} FROM platform_users u
      LEFT JOIN platform_user_employment e ON e.user_id=u.id
      LEFT JOIN platform_user_profiles private_profile ON private_profile.user_id=u.id WHERE u.id=?` + (change ? ' FOR UPDATE' : ''), [userId]);
    if (!person) throw new ApiError(404, 'MAXHUB_BADGE_USER', 'Colaborador não encontrado.');
    const [[points]] = await connection.execute('SELECT COALESCE(SUM(points),0) AS earned FROM platform_maxhub_points WHERE user_id=?', [person.id]);
    const earned = Number(points.earned);
    const tenureYears = completedTenureYears(person.admission_date, now);
    const isBirthday = person.birth_month_day === saoPauloDate(now).slice(5);
    const badges = await badgeList(connection, person.id, earned, tenureYears, isBirthday);
    if (!change) return managedSnapshot(badges);
    const badge = badges.find(item => item.id === change.id);
    if (badge.assigned === change.assigned) return managedSnapshot(badges);
    if (change.assigned !== badge.automatic) {
      const decision = change.assigned ? 'granted' : 'revoked';
      await connection.execute(`INSERT INTO platform_maxhub_badge_overrides (user_id,badge_id,decision) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE decision=VALUES(decision)`, [person.id, badge.id, decision]);
    } else {
      await connection.execute('DELETE FROM platform_maxhub_badge_overrides WHERE user_id=? AND badge_id=?', [person.id, badge.id]);
    }
    const action = change.assigned ? 'maxhub.badge.grant' : 'maxhub.badge.revoke';
    await platformStore.insertAudit(connection, action, actor._id, person.id, { badgeId: badge.id });
    return managedSnapshot(await badgeList(connection, person.id, earned, tenureYears, isBirthday));
  });
}

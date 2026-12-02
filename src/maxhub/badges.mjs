import { ApiError } from '../api/validation.mjs';
import { completedTenureYears } from '../platform/employment.mjs';

export const MANAGED_TENURE_THROUGH = 16;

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
].map(Object.freeze));

export const badgeSchema = `CREATE TABLE IF NOT EXISTS platform_maxhub_badge_overrides (
  user_id CHAR(36) NOT NULL,
  badge_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  decision ENUM('granted','revoked') NOT NULL,
  PRIMARY KEY (user_id, badge_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

async function badgeList(connection, userId, earned, tenureYears) {
  const [rows] = await connection.execute('SELECT badge_id, decision FROM platform_maxhub_badge_overrides WHERE user_id=?', [userId]);
  const decisions = new Map(rows.map(row => [row.badge_id, row.decision]));
  return BADGE_CATALOG.map(({ minimum, ...badge }) => {
    const automatic = badge.years ? tenureYears >= badge.years : earned >= minimum;
    const override = decisions.get(badge.id) ?? null;
    if (!automatic && override === 'granted') {
      badge.description = 'Reconhecimento atribuído pela administração.';
    } else if (minimum > 0 && !automatic) {
      badge.description = `Conquista ao acumular ${minimum.toLocaleString('pt-BR')} MaxCoins.`;
    }
    return { ...badge, automatic, override, assigned: override ? override === 'granted' : automatic };
  });
}

export async function profileBadges(connection, userId, earned, tenureYears = 0) {
  const items = await badgeList(connection, userId, earned, tenureYears);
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
    const [[person]] = await connection.execute(`SELECT u.id, e.admission_date FROM platform_users u
      LEFT JOIN platform_user_employment e ON e.user_id=u.id WHERE u.id=?` + (change ? ' FOR UPDATE' : ''), [userId]);
    if (!person) throw new ApiError(404, 'MAXHUB_BADGE_USER', 'Colaborador não encontrado.');
    const [[points]] = await connection.execute('SELECT COALESCE(SUM(points),0) AS earned FROM platform_maxhub_points WHERE user_id=?', [person.id]);
    const earned = Number(points.earned);
    const tenureYears = completedTenureYears(person.admission_date, now);
    const badges = await badgeList(connection, person.id, earned, tenureYears);
    if (!change) return { badges };
    const badge = badges.find(item => item.id === change.id);
    if (badge.assigned === change.assigned) return { badges };
    if (change.assigned !== badge.automatic) {
      const decision = change.assigned ? 'granted' : 'revoked';
      await connection.execute(`INSERT INTO platform_maxhub_badge_overrides (user_id,badge_id,decision) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE decision=VALUES(decision)`, [person.id, badge.id, decision]);
    } else {
      await connection.execute('DELETE FROM platform_maxhub_badge_overrides WHERE user_id=? AND badge_id=?', [person.id, badge.id]);
    }
    const action = change.assigned ? 'maxhub.badge.grant' : 'maxhub.badge.revoke';
    await platformStore.insertAudit(connection, action, actor._id, person.id, { badgeId: badge.id });
    return { badges: await badgeList(connection, person.id, earned, tenureYears) };
  });
}

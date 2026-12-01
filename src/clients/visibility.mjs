import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { hasAllCompanyAccess } from '../platform/policy.mjs';

export const visibilitySchemas = [
  `CREATE TABLE IF NOT EXISTS platform_client_restrictions (
    client_id CHAR(36) PRIMARY KEY, manager_id CHAR(36) NOT NULL, revision CHAR(36) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_client_visibility_members (
    client_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, PRIMARY KEY(client_id,user_id),
    KEY idx_visibility_user (user_id,client_id),
    CONSTRAINT fk_visibility_client FOREIGN KEY(client_id) REFERENCES platform_client_restrictions(client_id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const missing = () => new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
const invalid = () => new ApiError(400, 'INVALID_SELECTION', 'Selecione colaboradores ativos e confira a regra de acesso.');

const identities = `FROM platform_client_restrictions r LEFT JOIN platform_companies c ON c.id=r.client_id
  LEFT JOIN platform_client_profiles p ON p.id=r.client_id AND p.fiscal_cnpj IS NULL`;
const hidden = `NOT EXISTS (SELECT 1 FROM platform_client_visibility_members m WHERE m.client_id=r.client_id AND m.user_id=?)`;

export async function hydrateCompanyVisibility(executor, user) {
  const allMember = user.role !== 'admin' && hasAllCompanyAccess(user);
  const allowedCompanies = `FROM platform_companies c WHERE NOT EXISTS (
    SELECT 1 FROM platform_client_restrictions r WHERE r.client_id=c.id AND ${hidden})`;
  // Read the denials and the registered inventory from the same snapshot for an all-mode member.
  const inventory = allMember ? `
    UNION ALL SELECT NULL AS client_id, c.cnpj, NULL AS document ${allowedCompanies}
    UNION ALL SELECT NULL AS client_id, NULL AS cnpj, p.document_number AS document
      FROM platform_client_profiles p WHERE p.client_type='pj' AND p.fiscal_cnpj IS NULL
      AND NOT EXISTS (SELECT 1 FROM platform_client_restrictions r WHERE r.client_id=p.id AND ${hidden})` : '';
  const [rows] = await executor.execute(`SELECT r.client_id,c.cnpj,COALESCE(c.cnpj,p.document_number) AS document
    ${identities} WHERE ${hidden}${inventory}`, allMember ? [user._id, user._id, user._id] : [user._id]);
  const denied = rows.filter(row => row.client_id != null);
  const hiddenCompanyCnpjs = denied.map(row => row.cnpj).filter(Boolean);
  const companyCnpjs = (user.companyCnpjs || []).filter(cnpj => !hiddenCompanyCnpjs.includes(cnpj));
  let visibleCompanyCnpjs = null;
  let visibleStandaloneCnpjs = [];
  if (allMember) {
    const allowed = rows.filter(row => row.client_id == null);
    visibleCompanyCnpjs = allowed.map(row => row.cnpj).filter(Boolean);
    visibleStandaloneCnpjs = allowed.map(row => row.document)
      .filter(doc => typeof doc === 'string' && /^[A-Z0-9]{12}[0-9]{2}$/.test(doc) && /[A-Z]/.test(doc));
  } else if (user.role === 'admin' && hiddenCompanyCnpjs.length) {
    const [companies] = await executor.execute(`SELECT c.cnpj ${allowedCompanies}`, [user._id]);
    visibleCompanyCnpjs = companies.map(row => row.cnpj);
  }
  return { ...user, companyCnpjs, visibleCompanyCnpjs, visibleStandaloneCnpjs, hiddenCompanyCnpjs,
    hiddenCompanyIds: denied.map(row => row.client_id), hiddenCompanyDocuments: denied.map(row => row.document).filter(Boolean) };
}

export function visibleIdentity(user, key) {
  const value = String(key).toUpperCase();
  return !user?.hiddenCompanyIds?.includes(value.toLowerCase()) && !user?.hiddenCompanyDocuments?.includes(value);
}

export async function listVisibility(clients, user) {
  const [rows] = await clients.pool.execute(`SELECT r.client_id AS id, viewer.user_id IS NOT NULL AS visible,
    CASE WHEN viewer.user_id IS NOT NULL THEN COALESCE(c.name,p.legal_name,p.trade_name,p.nickname) END AS name
    ${identities} LEFT JOIN platform_client_visibility_members viewer ON viewer.client_id=r.client_id AND viewer.user_id=?
    WHERE r.manager_id=? OR viewer.user_id IS NOT NULL ORDER BY r.client_id`, [user._id,user._id]);
  return { companies: rows.map(({ id, visible, name }) => ({ id, visible: Boolean(Number(visible)), name })) };
}

export async function readVisibility(executor, id, actorId) {
  const [rows] = await executor.execute(`SELECT r.revision,r.manager_id,m.user_id FROM platform_client_restrictions r
    LEFT JOIN platform_client_visibility_members m ON m.client_id=r.client_id WHERE r.client_id=? ORDER BY m.user_id`, [id]);
  const memberIds = rows.map(row => row.user_id).filter(Boolean);
  if (rows.length && rows[0].manager_id !== actorId && !memberIds.includes(actorId)) throw missing();
  const [people] = await executor.execute(`SELECT u.id,u.name,u.email,p.username FROM platform_users u
    LEFT JOIN platform_user_profiles p ON p.user_id=u.id WHERE u.active=1 ORDER BY u.name,u.id`);
  return { restricted: rows.length > 0, revision: rows[0]?.revision ?? 'open', memberIds, people };
}

export function validateVisibility(input) {
  if (typeof input?.restricted !== 'boolean' || !Array.isArray(input.memberIds) || input.memberIds.length > 1000 ||
    !input.memberIds.every(id => typeof id === 'string' && uuid.test(id)) ||
    !(input.revision === 'open' || (typeof input.revision === 'string' && uuid.test(input.revision)))) throw invalid();
  const ids = input.memberIds.map(id => id.toLowerCase()).sort();
  if (new Set(ids).size !== ids.length || (!input.restricted && ids.length)) throw invalid();
  return { restricted: input.restricted, memberIds: ids, revision: input.revision };
}

export async function saveVisibility(clients, id, input, actorId) {
  const { restricted, memberIds, revision } = validateVisibility(input);
  return clients.platformStore.transaction(async connection => {
    if (!await clients.find(connection, id, true, true)) throw missing();
    const prior = await readVisibility(connection, id, actorId);
    if (prior.revision !== revision) throw new ApiError(409, 'STALE_VISIBILITY', 'A regra de acesso mudou. Reabra a seleção antes de salvar.');
    if (restricted === prior.restricted && memberIds.join(',') === prior.memberIds.join(',')) return prior;
    if (memberIds.length) {
      const [users] = await connection.execute('SELECT id FROM platform_users WHERE active=1 AND id IN (' +
        memberIds.map(() => '?').join(',') + ') FOR UPDATE', memberIds);
      if (users.length !== memberIds.length) throw invalid();
    }
    // The portal login locks the account before reading its restriction. Match that lock order.
    await connection.execute('SELECT client_id FROM platform_client_accounts WHERE client_id=? FOR UPDATE', [id]);
    const nextRevision = restricted ? randomUUID() : 'open';
    if (restricted) {
      await connection.execute(`INSERT INTO platform_client_restrictions (client_id,manager_id,revision) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE revision=VALUES(revision)`, [id, actorId, nextRevision]);
      await connection.execute('DELETE FROM platform_client_visibility_members WHERE client_id=?', [id]);
      if (memberIds.length) await connection.execute('INSERT INTO platform_client_visibility_members(client_id,user_id) VALUES ' +
        memberIds.map(() => '(?,?)').join(','), memberIds.flatMap(userId => [id, userId]));
      // External customer identities are distinct from the selected internal participants.
      await connection.execute('DELETE FROM platform_client_sessions WHERE client_id=?', [id]);
    } else {
      await connection.execute('DELETE FROM platform_client_restrictions WHERE client_id=?', [id]);
    }
    await clients.platformStore.insertAudit(connection, 'client.visibility.update', actorId, id, { restricted, memberCount: memberIds.length });
    return { restricted, memberIds, revision: nextRevision, people: prior.people };
  });
}

export async function assertClientVisible(clients, id, user, connection) {
  if (connection && !await clients.find(connection, id, true, true)) throw missing();
  await assertVisibilityMember(connection ?? clients.pool, id, user._id);
}

export async function assertVisibilityMember(executor, id, userId) {
  const [[denied]] = await executor.execute(`SELECT 1 AS denied FROM platform_client_restrictions r
    LEFT JOIN platform_client_visibility_members m ON m.client_id=r.client_id AND m.user_id=?
    WHERE r.client_id=? AND m.user_id IS NULL LOCK IN SHARE MODE`, [userId, id]);
  if (denied) throw missing();
}

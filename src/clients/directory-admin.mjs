import { assertVisibilityMember, visibleIdentity } from './visibility.mjs';
import { createHash } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { LEVELS, MODULES, grantLevel, canAccessCompany, hasAllCompanyAccess, resourcePermissionsFor } from '../platform/policy.mjs';

export const responsibilitySchema = `CREATE TABLE IF NOT EXISTS platform_client_responsibles (
  client_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL,
  PRIMARY KEY (client_id, user_id), KEY idx_responsible_clients (user_id,client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const peopleColumns = 'u.id, u.name, u.module_grants, p.photo_mime IS NOT NULL AS has_avatar';
const photoJoin = ' LEFT JOIN platform_maxhub_profiles p ON p.user_id=u.id';
const peopleTables = 'platform_users u' + photoJoin;
const activePeople = 'u.active=1';

export function directoryPermissions(user) {
  const permissions = resourcePermissionsFor(user).clients;
  return { ...permissions, deactivate: permissions.delete, reactivate: permissions.delete,
    assign: user?.role === 'admin' && permissions.edit };
}

export function requireDirectoryPermission(user, permission) {
  if (!directoryPermissions(user)[permission]) throw new ApiError(403, 'FORBIDDEN', 'Sem permissão para esta operação em Empresas e Clientes.');
}

export function canSeeDirectoryClient(user, client) {
  if (!user?.active || !client || !visibleIdentity(user, client.id) || !visibleIdentity(user, client.document || client.cnpj)) return false;
  return (client.cnpj ? canAccessCompany(user, client.cnpj) : hasAllCompanyAccess(user))
    || (client.responsibles || []).some(person => person.id === user?._id);
}

export async function requireDirectoryClient(clients, user, client, connection) {
  const missing = () => { throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.'); };
  if (!user?.active || !client || !visibleIdentity(user, client.id) || !visibleIdentity(user, client.document || client.cnpj)) missing();
  if (connection) await assertVisibilityMember(connection, client.id, user._id);
  if (user.role === 'admin') return client;
  const db = connection || clients.pool;
  let viewer = user;
  if (connection) {
    const [[actor]] = await db.execute('SELECT active,company_cnpjs,company_access_mode FROM platform_users WHERE id=? LOCK IN SHARE MODE', [user._id]);
    if (!Number(actor?.active)) missing();
    viewer = { ...user, companyAccessMode: actor.company_access_mode ?? 'selected',
      companyCnpjs: typeof actor.company_cnpjs === 'string' ? JSON.parse(actor.company_cnpjs) : actor.company_cnpjs };
  }
  if (canSeeDirectoryClient(viewer, client)) return client;
  const [[assigned]] = await db.execute('SELECT user_id FROM platform_client_responsibles WHERE client_id=? AND user_id=?'
    + (connection ? ' LOCK IN SHARE MODE' : ''), [client.id, user._id]);
  if (!assigned) missing();
  return client;
}

function employee(row) {
  const grants = typeof row.module_grants === 'string' ? JSON.parse(row.module_grants) : row.module_grants;
  const sectors = MODULES.filter(item => !item.legacy && LEVELS.includes(grantLevel(grants?.[item.id])));
  return { id: row.id, name: row.name, sector: sectors.length > 1 ? 'Multissetorial' : sectors[0]?.label ?? null,
    avatarUrl: Number(row.has_avatar) ? '/v1/platform/maxhub/avatar/' + row.id : null };
}

function revision(ids) {
  return createHash('sha256').update([...ids].sort().join(',')).digest('hex');
}

export function responsibleSelection(input) {
  if (!Array.isArray(input?.userIds) || !input.userIds.every(id => typeof id === 'string' && uuid.test(id))
    || (input.revision !== undefined && (typeof input.revision !== 'string' || !/^[0-9a-f]{64}$/.test(input.revision)))) {
    throw new ApiError(400, 'INVALID_SELECTION', 'Seleção de responsáveis inválida.');
  }
  const ids = input.userIds.map(id => id.toLowerCase()).sort();
  if (new Set(ids).size !== ids.length) throw new ApiError(400, 'INVALID_SELECTION', 'Colaborador repetido na seleção.');
  return { ids, expected: input.revision };
}

export async function listDirectory(clients, user) {
  const [records, staff] = await Promise.all([clients.list(user), clients.platformStore.rows(
    'SELECT a.client_id,' + peopleColumns + ' FROM platform_client_responsibles a JOIN platform_users u ON a.user_id=u.id' + photoJoin +
    ' WHERE ' + activePeople + ' ORDER BY u.name,u.id')]);
  const byClient = new Map();
  for (const row of staff) {
    if (!byClient.has(row.client_id)) byClient.set(row.client_id, []);
    byClient.get(row.client_id).push({ ...employee(row), origin: 'assigned' });
  }
  return records.map(client => ({ ...client, responsibles: byClient.get(client.id) || [] }))
    .filter(client => canSeeDirectoryClient(user, client));
}

export async function assignmentOptions(clients, client) {
  const [people, stored] = await Promise.all([
    clients.platformStore.rows('SELECT ' + peopleColumns + ',u.role,u.company_access_mode,u.company_cnpjs,'
      + ' (r.client_id IS NOT NULL AND v.user_id IS NULL) AS blocked_by_visibility FROM ' + peopleTables
      + ' LEFT JOIN platform_client_restrictions r ON r.client_id=?'
      + ' LEFT JOIN platform_client_visibility_members v ON v.client_id=r.client_id AND v.user_id=u.id'
      + ' WHERE ' + activePeople + ' ORDER BY u.name,u.id', [client.id]),
    clients.platformStore.rows('SELECT user_id FROM platform_client_responsibles WHERE client_id=?', [client.id]),
  ]);
  const activeIds = new Set(people.map(row => row.id));
  const storedIds = stored.map(row => row.user_id);
  const portfolioIds = [];
  const candidates = people.map(row => {
    const all = hasAllCompanyAccess({ role: row.role, active: true, companyAccessMode: row.company_access_mode });
    const explicit = typeof row.company_cnpjs === 'string' ? JSON.parse(row.company_cnpjs) : row.company_cnpjs;
    const blockedByVisibility = Boolean(Number(row.blocked_by_visibility));
    if (!blockedByVisibility && (all || (client.cnpj && explicit?.includes(client.cnpj)))) portfolioIds.push(row.id);
    return { ...employee(row), companyAccessMode: all ? 'all' : 'selected', blockedByVisibility };
  });
  return { people: candidates, assignedIds: storedIds.filter(id => activeIds.has(id)), revision: revision(storedIds), portfolioIds };
}

export async function saveAssignments(clients, client, { ids, expected }, actorId) {
  return clients.platformStore.transaction(async connection => {
    if (!await clients.find(connection, client.document, false, true)) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
    await assertVisibilityMember(connection, client.id, actorId);
    const [old] = await connection.execute('SELECT user_id FROM platform_client_responsibles WHERE client_id=? FOR UPDATE', [client.id]);
    const priorRevision = revision(old.map(row => row.user_id));
    const requestedRevision = revision(ids);
    let rows = [];
    if (ids.length) {
      [rows] = await connection.execute('SELECT ' + peopleColumns + ' FROM ' + peopleTables + ' WHERE ' + activePeople + ' AND u.id IN (' +
        ids.map(() => '?').join(',') + ') ORDER BY u.name,u.id FOR UPDATE', ids);
      if (rows.length !== ids.length) throw new ApiError(400, 'INVALID_SELECTION', 'Selecione colaboradores ativos da equipe.');
    }
    if (requestedRevision !== priorRevision) {
      if (expected !== undefined && expected !== priorRevision) throw new ApiError(409, 'STALE_SELECTION', 'A equipe foi alterada. Reabra a seleção antes de salvar.');
      await connection.execute('DELETE FROM platform_client_responsibles WHERE client_id=?', [client.id]);
      if (ids.length) {
        await connection.execute('INSERT INTO platform_client_responsibles (client_id,user_id) VALUES ' + ids.map(() => '(?,?)').join(','),
          ids.flatMap(id => [client.id, id]));
      }
      await clients.platformStore.insertAudit(connection, 'client.responsibles.update', actorId, client.id, { userIds: ids });
    }
    return { responsibles: rows.map(row => ({ ...employee(row), origin: 'assigned' })), revision: requestedRevision };
  });
}

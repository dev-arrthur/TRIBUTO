import { assertVisibilityMember } from './visibility.mjs';
import { createHash } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { LEVELS, MODULES, grantLevel } from '../platform/policy.mjs';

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
  const admin = user?.role === 'admin' && user.active !== false;
  return { edit: admin, deactivate: admin, reactivate: admin, assign: admin };
}

export function requireDirectoryPermission(user, permission) {
  if (!directoryPermissions(user)[permission]) throw new ApiError(403, 'FORBIDDEN', 'Ação restrita à administração de Empresas e Clientes.');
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
  return records.map(client => ({ ...client, responsibles: byClient.get(client.id) || [] }));
}

export async function assignmentOptions(clients, client) {
  const [people, stored] = await Promise.all([
    clients.platformStore.rows('SELECT ' + peopleColumns + ',u.company_cnpjs FROM ' + peopleTables + ' WHERE ' + activePeople + ' ORDER BY u.name,u.id'),
    clients.platformStore.rows('SELECT user_id FROM platform_client_responsibles WHERE client_id=?', [client.id]),
  ]);
  const activeIds = new Set(people.map(row => row.id));
  const storedIds = stored.map(row => row.user_id);
  return { people: people.map(employee), assignedIds: storedIds.filter(id => activeIds.has(id)), revision: revision(storedIds),
    portfolioIds: client.cnpj ? people.filter(row => {
      const portfolio = typeof row.company_cnpjs === 'string' ? JSON.parse(row.company_cnpjs) : row.company_cnpjs;
      return portfolio?.includes(client.cnpj);
    }).map(row => row.id) : [] };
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

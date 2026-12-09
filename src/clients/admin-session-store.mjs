import { randomBytes } from 'node:crypto';
import { ApiError, sha256 } from '../api/validation.mjs';
import { requireDirectoryClient, canSeeDirectoryClient } from './directory-admin.mjs';
import { grantedClientModules } from './profile-fields.mjs';

export const CLIENT_ADMIN_LIFETIME_MS = 8 * 60 * 60_000;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const HASH = /^[a-f\d]{64}$/;

export function requireClientAdministrator(user) {
  if (!user?.active || user.role !== 'admin') {
    throw new ApiError(403, 'CLIENT_ADMIN_FORBIDDEN', 'Somente o administrador master pode acessar o app com edição.');
  }
}

export function platformSessionHash(req) {
  const raw = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith('tributo_session='))?.slice('tributo_session='.length);
  return HASH.test(raw || '') ? sha256(raw) : null;
}

export function requestedAdminCompany(req) {
  const query = new URL(req.url, 'http://localhost').searchParams;
  const header = req.headers['x-client-admin-company'];
  const parameter = query.get('empresa');
  if (query.getAll('empresa').length > 1 || query.getAll('admin').length > 1
    || (header && parameter && header.toLowerCase() !== parameter.toLowerCase())) return null;
  const id = header || parameter;
  return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null;
}

function expired() { return new ApiError(401, 'UNAUTHORIZED', 'O acesso administrativo expirou. Selecione a empresa novamente.'); }
function utcDate(value) {
  if (value instanceof Date) return value;
  const text = String(value).replace(' ', 'T');
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(text) ? text : text + 'Z');
}

export async function searchAdminClients(clients, user, rawQuery) {
  requireClientAdministrator(user);
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  if (typeof rawQuery !== 'string' || rawQuery.length > 120 || /[\u0000-\u001f\u007f]/.test(rawQuery)) {
    throw new ApiError(400, 'CLIENT_ADMIN_SEARCH', 'Informe um código ou nome de empresa com até 120 caracteres.');
  }
  const term = normalize(rawQuery.trim());
  if (!term) return { clients: [], hasMore: false };
  const parts = term.split(/\s+/);
  // The platform user was freshly scoped by authentication. No unfiltered
  // directory, contacts or credentials are returned to the company selector.
  const found = (await clients.list(user)).filter(client => client.active && canSeeDirectoryClient(user, client)
    && parts.every(part => [client.code, client.name, client.nickname, client.legalName, client.tradeName]
      .some(value => normalize(value).includes(part))));
  found.sort((a, b) => Number(normalize(b.code) === term) - Number(normalize(a.code) === term)
    || String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR', { sensitivity: 'base', numeric: true }));
  return { clients: found.slice(0, 30).map(({ id, code, name, document, active }) => ({ id, code, name, document, active })), hasMore: found.length > 30 };
}

export class ClientAdminSessionStore {
  constructor(platformStore, clientStore) {
    this.platformStore = platformStore;
    this.clientStore = clientStore;
    this.pool = platformStore.pool;
  }

  async initialize() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS platform_client_admin_sessions (
      id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
      client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      actor_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      platform_session_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      csrf_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      created_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,
      KEY idx_client_admin_actor (actor_id),
      KEY idx_client_admin_platform (platform_session_id),
      KEY idx_client_admin_expiry (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.pool.execute('DELETE FROM platform_client_admin_sessions WHERE expires_at <= UTC_TIMESTAMP(3)');
  }

  async start(client, actor, internalSessionHash, now = new Date()) {
    requireClientAdministrator(actor);
    if (!HASH.test(internalSessionHash || '')) throw expired();
    const token = randomBytes(32).toString('hex');
    const csrfToken = randomBytes(32).toString('hex');
    return this.platformStore.transaction(async connection => {
      const current = await this.clientStore.find(connection, client.id, true, true);
      if (!current?.active || current.id !== client.id) throw new ApiError(409, 'CLIENT_INACTIVE', 'Ative o cadastro antes de acessar o app.');
      const internal = await this.verifyActor(connection, actor._id, internalSessionHash, now);
      await requireDirectoryClient(this.clientStore, actor, current, connection);
      const expiresAt = new Date(Math.min(now.getTime() + CLIENT_ADMIN_LIFETIME_MS, utcDate(internal.expires_at).getTime()));
      if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now) throw expired();
      // One selection per internal browser session. Existing tabs must submit
      // their company explicitly, so a changed cookie cannot redirect a write.
      await connection.execute('DELETE FROM platform_client_admin_sessions WHERE platform_session_id = ?', [internalSessionHash]);
      await connection.execute('INSERT INTO platform_client_admin_sessions (id,client_id,actor_id,platform_session_id,csrf_token,created_at,expires_at) VALUES (?,?,?,?,?,?,?)',
        [sha256(token), current.id, actor._id, internalSessionHash, csrfToken, now, expiresAt]);
      await this.platformStore.insertAudit(connection, 'client.admin.start', actor._id, current.id, { mode: 'administrative', expiresAt: expiresAt.toISOString() });
      return { token, expiresAt };
    });
  }

  async verifyActor(connection, actorId, internalSessionHash, now) {
    const [[actor]] = await connection.execute('SELECT active, role FROM platform_users WHERE id = ? LOCK IN SHARE MODE', [actorId]);
    if (!Number(actor?.active) || actor.role !== 'admin') throw expired();
    const [[internal]] = await connection.execute('SELECT user_id, expires_at FROM platform_sessions WHERE id = ? AND expires_at > ? LOCK IN SHARE MODE', [internalSessionHash, now]);
    if (internal?.user_id !== actorId) throw expired();
    return internal;
  }

  async get(id, now = new Date()) {
    const [[row]] = await this.pool.execute('SELECT id,client_id,actor_id,platform_session_id,csrf_token,expires_at FROM platform_client_admin_sessions WHERE id = ? AND expires_at > ?', [id, now]);
    if (!row) return null;
    const actor = await this.platformStore.findUserById(row.actor_id);
    if (!actor?.active || actor.role !== 'admin') return null;
    return { id: row.id, clientId: row.client_id, actorId: row.actor_id, platformSessionId: row.platform_session_id,
      csrfToken: row.csrf_token, expiresAt: utcDate(row.expires_at).toISOString(), actor };
  }

  async verifyWrite(session, connection, now = new Date(), moduleId = null) {
    const current = await this.clientStore.find(connection, session.clientId, true, true);
    if (!current?.active) throw expired();
    await this.verifyActor(connection, session.actorId, session.platformSessionId, now);
    const [[stored]] = await connection.execute('SELECT client_id,actor_id,platform_session_id FROM platform_client_admin_sessions WHERE id = ? AND expires_at > ? LOCK IN SHARE MODE', [session.id, now]);
    if (stored?.client_id !== current.id || stored?.actor_id !== session.actorId || stored?.platform_session_id !== session.platformSessionId) throw expired();
    await requireDirectoryClient(this.clientStore, { _id: session.actorId, role: 'admin', active: true }, current, connection);
    if (moduleId && !grantedClientModules(current).some(module => module.id === moduleId)) {
      throw new ApiError(403, 'CLIENT_MODULE_FORBIDDEN', 'Este módulo não está disponível para a empresa.');
    }
    return current;
  }

  async end(session, now = new Date()) {
    await this.platformStore.transaction(async connection => {
      await this.verifyWrite(session, connection, now);
      await connection.execute('DELETE FROM platform_client_admin_sessions WHERE id = ?', [session.id]);
      await this.platformStore.insertAudit(connection, 'client.admin.end', session.actorId, session.clientId);
    });
  }
}

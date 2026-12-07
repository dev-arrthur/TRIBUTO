import { randomBytes } from 'node:crypto';
import { ApiError, sha256 } from '../api/validation.mjs';

export const ASSISTANCE_LIFETIME_MS = 15 * 60_000;

const CREATE_TABLE = [
  'CREATE TABLE IF NOT EXISTS platform_client_assistance (',
  'id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,',
  'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
  'actor_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
  'csrf_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
  'reason VARCHAR(300) NOT NULL,',
  'created_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,',
  'KEY idx_assistance_actor (actor_id),',
  'KEY idx_assistance_client (client_id),',
  'KEY idx_assistance_expiry (expires_at)',
  ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
].join(' ');

export function assistanceReason(value) {
  if (typeof value !== 'string') return null;
  const reason = value.trim();
  return reason.length >= 10 && reason.length <= 300 && !/[\u0000-\u001f\u007f]/.test(reason) ? reason : null;
}

export class ClientAssistanceStore {
  constructor(platformStore, clientStore) {
    this.platformStore = platformStore;
    this.clientStore = clientStore;
    this.pool = platformStore.pool;
  }

  async initialize() {
    await this.pool.query(CREATE_TABLE);
    await this.pool.execute('DELETE FROM platform_client_assistance WHERE expires_at <= UTC_TIMESTAMP(3)');
  }

  async start(client, actor, reason, verifyScope, now = new Date()) {
    const token = randomBytes(32).toString('hex');
    const id = sha256(token);
    const csrfToken = randomBytes(32).toString('hex');
    const expiresAt = new Date(now.getTime() + ASSISTANCE_LIFETIME_MS);
    await this.platformStore.transaction(async connection => {
      const current = await this.clientStore.find(connection, client.document, false, true);
      if (!current?.active || current.id !== client.id) {
        throw new ApiError(409, 'CLIENT_INACTIVE', 'O cadastro precisa estar ativo para receber suporte.');
      }
      await verifyScope(connection, current);
      const [[staff]] = await connection.execute('SELECT active, role FROM platform_users WHERE id = ? LOCK IN SHARE MODE', [actor._id]);
      if (!Number(staff?.active) || staff.role !== 'admin') {
        throw new ApiError(403, 'FORBIDDEN', 'Somente administradores ativos podem prestar acesso assistido.');
      }
      const [[restricted]] = await connection.execute(
        'SELECT 1 FROM platform_client_restrictions WHERE client_id = ? LOCK IN SHARE MODE', [current.id],
      );
      if (restricted) throw new ApiError(403, 'CLIENT_RESTRICTED', 'Este cadastro está restrito.');
      // A fresh session replaces any previous assistance from the same administrator.
      await connection.execute('DELETE FROM platform_client_assistance WHERE actor_id = ?', [actor._id]);
      await connection.execute(
        'INSERT INTO platform_client_assistance (id, client_id, actor_id, csrf_token, reason, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, current.id, actor._id, csrfToken, reason, now, expiresAt],
      );
      await this.platformStore.insertAudit(connection, 'client.assistance.start', actor._id, current.id, {
        reason, expiresAt: expiresAt.toISOString(), mode: 'read-only',
      });
    });
    return { token, expiresAt };
  }

  async get(id, now = new Date()) {
    const [[row]] = await this.pool.execute(
      'SELECT id, client_id, actor_id, csrf_token, expires_at FROM platform_client_assistance WHERE id = ? AND expires_at > ?',
      [id, now],
    );
    if (!row) return null;
    const actor = await this.platformStore.findUserById(row.actor_id);
    if (!actor?.active || actor.role !== 'admin') return null;
    return {
      id: row.id, clientId: row.client_id, actorId: row.actor_id, csrfToken: row.csrf_token,
      expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at).replace(' ', 'T') + 'Z',
      actor,
    };
  }

  async end(id) {
    await this.platformStore.transaction(async connection => {
      const [[row]] = await connection.execute(
        'SELECT client_id, actor_id FROM platform_client_assistance WHERE id = ? FOR UPDATE', [id],
      );
      if (!row) return;
      await connection.execute('DELETE FROM platform_client_assistance WHERE id = ?', [id]);
      await this.platformStore.insertAudit(connection, 'client.assistance.end', row.actor_id, row.client_id);
    });
  }
}

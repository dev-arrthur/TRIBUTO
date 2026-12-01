import { createHash } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { ADMIN_COIN_ACTION } from './points.mjs';

// Matches the existing SMALLINT UNSIGNED ledger without changing past point records.
export const MAX_ADMIN_COIN_GRANT = 65_535;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const ROUTE = /^\/maxhub\/users\/([^/]+)\/(wallet|coins)$/;

function identifier(value, field) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new ApiError(400, 'MAXHUB_ADMIN_COINS_INPUT', `Confira o campo ${field}.`);
  }
  return value.toLowerCase();
}

export function adminCoinGrantFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'MAXHUB_ADMIN_COINS_INPUT', 'Informe a quantidade e o motivo do crédito.');
  }
  const { amount } = input;
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_ADMIN_COIN_GRANT) {
    throw new ApiError(400, 'MAXHUB_ADMIN_COINS_AMOUNT', 'Informe uma quantidade inteira de 1 a 65.535 MaxCoins.');
  }
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) {
    throw new ApiError(400, 'MAXHUB_ADMIN_COINS_REASON', 'Descreva o motivo do crédito com 3 a 500 caracteres.');
  }
  return { amount, reason, idempotencyKey: identifier(input.idempotencyKey, 'identificador da operação') };
}

function iso(value) {
  return value instanceof Date ? value.toISOString() : `${String(value).replace(' ', 'T')}Z`;
}

function grantView(row) {
  return { id: row.request_id, amount: Number(row.amount), reason: row.reason,
    actorId: row.actor_id, actorName: row.actor_name || 'Administrador', createdAt: iso(row.created_at) };
}

export class MaxHubAdminCoinStore {
  constructor(platformStore, { wallet, clock = () => new Date() }) {
    this.platformStore = platformStore;
    this.pool = platformStore.pool;
    this.wallet = wallet;
    this.clock = clock;
  }

  async initialize() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS platform_maxhub_admin_coin_grants (
      request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
      user_id CHAR(36) NOT NULL, actor_id CHAR(36) NOT NULL,
      event_hash BINARY(32) NOT NULL, amount SMALLINT UNSIGNED NOT NULL,
      reason VARCHAR(500) NOT NULL, created_at DATETIME(3) NOT NULL,
      KEY idx_admin_coins_recipient (user_id, created_at),
      UNIQUE KEY idx_admin_coins_event (user_id, event_hash)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }

  async lockUser(connection, userId) {
    // Same platform_users row used by ShopStore purchases; lock before consistent reads.
    const [[person]] = await connection.execute('SELECT id, name, active FROM platform_users WHERE id = ? FOR UPDATE', [userId]);
    if (!person) throw new ApiError(404, 'MAXHUB_ADMIN_COINS_USER', 'Colaborador não encontrado.');
    return { id: person.id, name: person.name, active: Number(person.active) === 1 };
  }

  async view(connection, person) {
    const wallet = await this.wallet(person.id, connection);
    const [rows] = await connection.execute(`SELECT grant_record.request_id, grant_record.amount, grant_record.reason,
      grant_record.actor_id, actor.name AS actor_name, grant_record.created_at
      FROM platform_maxhub_admin_coin_grants grant_record
      LEFT JOIN platform_users actor ON actor.id = grant_record.actor_id
      WHERE grant_record.user_id = ? ORDER BY grant_record.created_at DESC, grant_record.request_id DESC LIMIT 20`, [person.id]);
    return { user: person, wallet, recentGrants: rows.map(grantView), maxGrant: MAX_ADMIN_COIN_GRANT };
  }

  async snapshot(userId) {
    userId = identifier(userId, 'colaborador');
    return this.platformStore.transaction(async connection => {
      const person = await this.lockUser(connection, userId);
      return this.view(connection, person);
    });
  }

  async grant(userId, rawInput, actor) {
    if (!actor || actor.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'Acesso restrito a administradores.');
    userId = identifier(userId, 'colaborador');
    const actorId = identifier(actor._id, 'administrador');
    const input = adminCoinGrantFields(rawInput);
    try {
      return await this.platformStore.transaction(async connection => {
        const person = await this.lockUser(connection, userId);
        const [[existing]] = await connection.execute(`SELECT request_id, user_id, actor_id, amount, reason, created_at
          FROM platform_maxhub_admin_coin_grants WHERE request_id = ?`, [input.idempotencyKey]);
        if (existing) {
          if (existing.user_id !== userId || existing.actor_id !== actorId || Number(existing.amount) !== input.amount || existing.reason !== input.reason) {
            throw new ApiError(409, 'MAXHUB_ADMIN_COINS_IDEMPOTENCY', 'Este identificador já foi usado em outro crédito. Confira o histórico antes de iniciar uma nova operação.');
          }
          // A retry reports the original operation even if the account was disabled afterwards.
          return { ...await this.view(connection, person), grant: grantView({ ...existing, actor_name: actor.name }), replayed: true };
        }
        if (!person.active) {
          throw new ApiError(409, 'MAXHUB_ADMIN_COINS_INACTIVE', 'Ative e salve o acesso do colaborador antes de adicionar MaxCoins.');
        }
        const before = await this.wallet(userId, connection);
        const now = this.clock();
        const eventHash = createHash('sha256').update(`admin-grant:${input.idempotencyKey}`).digest();
        // Both records and the audit commit together. request_id also prevents accidental reuse across users.
        await connection.execute(`INSERT INTO platform_maxhub_admin_coin_grants
          (request_id, user_id, actor_id, event_hash, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [input.idempotencyKey, userId, actorId, eventHash, input.amount, input.reason, now]);
        await connection.execute(`INSERT INTO platform_maxhub_points (user_id, action, event_hash, points, created_at)
          VALUES (?, ?, ?, ?, ?)`, [userId, ADMIN_COIN_ACTION, eventHash, input.amount, now]);
        await this.platformStore.insertAudit(connection, 'maxhub.coins.grant', actorId, userId, {
          amount: input.amount, reason: input.reason, idempotencyKey: input.idempotencyKey,
          balanceBefore: before.balance, balanceAfter: before.balance + input.amount,
        });
        return { ...await this.view(connection, person), grant: {
          id: input.idempotencyKey, amount: input.amount, reason: input.reason,
          actorId, actorName: actor.name || 'Administrador', createdAt: now.toISOString(),
        }, replayed: false };
      });
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') {
        throw new ApiError(409, 'MAXHUB_ADMIN_COINS_IDEMPOTENCY', 'Este identificador já foi usado em outro crédito. Confira o histórico antes de iniciar uma nova operação.');
      }
      if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error?.code)) {
        throw new ApiError(409, 'MAXHUB_ADMIN_COINS_RETRY', 'A carteira foi atualizada durante a operação. Tente novamente mantendo o mesmo identificador.');
      }
      throw error;
    }
  }
}

export function createMaxHubAdminCoinRouter(store) {
  return {
    async handleHttp({ req, res, route, user, send, readBody }) {
      const match = ROUTE.exec(route);
      if (!match) return false;
      if (user?.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'Acesso restrito a administradores.');
      const userId = identifier(match[1], 'colaborador');
      if (match[2] === 'wallet' && req.method === 'GET') return send(res, 200, await store.snapshot(userId));
      if (match[2] === 'coins' && req.method === 'POST') {
        const input = adminCoinGrantFields(await readBody(req, 4096));
        return send(res, 200, await store.grant(userId, input, user));
      }
      throw new ApiError(404, 'MAXHUB_ADMIN_COINS_NOT_FOUND', 'Operação de MaxCoins indisponível.');
    },
  };
}

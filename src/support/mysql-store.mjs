import { ApiError } from '../api/validation.mjs';

const tickets = 'platform_support_tickets';
const events = 'platform_support_events';
const columns = 'id, title, priority, status, requester_id AS requesterId, requester_name AS requesterName, created_at AS createdAt, updated_at AS updatedAt, version';

function utc(value) {
  return value instanceof Date ? value.toISOString() : value.replace(' ', 'T') + 'Z';
}
function ticketRow(row) {
  return { ...row, createdAt: utc(row.createdAt), updatedAt: utc(row.updatedAt) };
}
function missing() {
  return new ApiError(404, 'NOT_FOUND', 'Chamado não encontrado.');
}
function checkReplay(condition) {
  if (!condition) throw new ApiError(409, 'RETRY_MISMATCH', 'Esta operação já foi recebida com outros dados. Atualize o chamado.');
}

export class SupportTicketStore {
  constructor(platform) { this.platform = platform; }

  async initialize() {
    await this.platform.pool.query(`CREATE TABLE IF NOT EXISTS ${tickets} (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      requester_id CHAR(36) NOT NULL, requester_name VARCHAR(100) NOT NULL, request_id CHAR(36) NOT NULL,
      title VARCHAR(160) NOT NULL, description TEXT NOT NULL, priority VARCHAR(12) NOT NULL,
      status VARCHAR(20) NOT NULL, version INT UNSIGNED NOT NULL,
      created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_support_request (requester_id, request_id),
      KEY idx_support_owner (requester_id, updated_at, id), KEY idx_support_queue (updated_at, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.platform.pool.query(`CREATE TABLE IF NOT EXISTS ${events} (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, ticket_id INT UNSIGNED NOT NULL,
      actor_id CHAR(36) NOT NULL, actor_name VARCHAR(100) NOT NULL, request_id CHAR(36) NOT NULL,
      note TEXT NOT NULL, status VARCHAR(20) NULL, created_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_support_event (ticket_id, actor_id, request_id),
      CONSTRAINT fk_support_event_ticket FOREIGN KEY (ticket_id) REFERENCES ${tickets}(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }

  async list({ requesterId, status, page, pageSize }) {
    const where = [], params = [];
    if (requesterId) { where.push('requester_id = ?'); params.push(requesterId); }
    if (status) { where.push('status = ?'); params.push(status); }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const rows = await this.platform.rows(`SELECT ${columns} FROM ${tickets}${clause} ORDER BY updated_at DESC, id DESC LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}`, params);
    return rows.map(ticketRow);
  }

  async shareTargets({ id, query, requesterId, limit, offset }) {
    const filters = [], params = [];
    if (requesterId) { filters.push('requester_id=?'); params.push(requesterId); }
    if (id) { filters.push('id=?'); params.push(id); }
    if (query) {
      filters.push('(LOCATE(?,title)>0 OR CAST(id AS CHAR)=?)');
      params.push(query, query.replace(/^#/, ''));
    }
    const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
    return this.platform.rows('SELECT id,title FROM ' + tickets + where + ' ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?',
      [...params, limit, offset]);
  }

  async create({ title, description, priority, requestId }, user) {
    const now = new Date();
    try {
      const [result] = await this.platform.pool.execute(`INSERT INTO ${tickets}
        (requester_id, requester_name, request_id, title, description, priority, status, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', 1, ?, ?)`,
      [user._id, user.name, requestId, title, description, priority, now, now]);
      return result.insertId;
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const old = await this.platform.one(`SELECT id, title, description, priority FROM ${tickets} WHERE requester_id=? AND request_id=?`, [user._id, requestId]);
      checkReplay(old && old.title === title && old.description === description && old.priority === priority);
      return old.id;
    }
  }

  async detail(id, { team, userId }) {
    return this.platform.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT ${columns}, description FROM ${tickets} WHERE id=?${team ? '' : ' AND requester_id=?'}`,
        team ? [id] : [id, userId]);
      if (!row) throw missing();
      const [history] = await connection.execute(`SELECT actor_name AS actorName, note, status, created_at AS createdAt
        FROM ${events} WHERE ticket_id=? ORDER BY id`, [id]);
      return { ...ticketRow(row), history: history.map(item => ({ ...item, createdAt: utc(item.createdAt) })) };
    });
  }

  async addEvent(id, { status, note, requestId, version }, user, { manage }) {
    return this.platform.transaction(async connection => {
      const [[ticket]] = await connection.execute(`SELECT requester_id AS requesterId, status, version FROM ${tickets} WHERE id=? FOR UPDATE`, [id]);
      if (!ticket || (!manage && ticket.requesterId !== user._id)) throw missing();
      const [[duplicate]] = await connection.execute(`SELECT note, status FROM ${events} WHERE ticket_id=? AND actor_id=? AND request_id=?`, [id, user._id, requestId]);
      if (duplicate) {
        checkReplay(duplicate.note === note && duplicate.status === status);
        return;
      }
      if (status && ticket.version !== version) {
        throw new ApiError(409, 'STALE_TICKET', 'O chamado recebeu uma atualização. Reabra-o para conferir o histórico antes de alterar a situação.');
      }
      if (status === ticket.status && !note) throw new ApiError(400, 'INVALID_INPUT', 'A situação do chamado já é essa.');
      const now = new Date();
      await connection.execute(`INSERT INTO ${events} (ticket_id, actor_id, actor_name, request_id, note, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, [id, user._id, user.name, requestId, note, status, now]);
      await connection.execute(`UPDATE ${tickets} SET status=?, updated_at=?, version=version+1 WHERE id=?`, [status || ticket.status, now, id]);
    });
  }
}

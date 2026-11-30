import { ticketDueAt, ticketPriority } from './ticket-fields.mjs';
import { ApiError, sha256 } from '../api/validation.mjs';

const tickets = 'platform_support_tickets';
const events = 'platform_support_events';
const files = 'platform_support_attachments';
const operations = 'platform_support_operations';
const columns = `id, title, priority, status, requester_id AS requesterId, requester_name AS requesterName,
  created_at AS createdAt, updated_at AS updatedAt, version,
  EXISTS(SELECT 1 FROM platform_maxhub_profiles p JOIN platform_users u ON u.id=p.user_id
    WHERE p.user_id=requester_id AND p.photo_mime IS NOT NULL AND u.active=1) AS hasAvatar`;

function utc(value) {
  return value instanceof Date ? value.toISOString() : value.replace(' ', 'T') + 'Z';
}
function ticketRow(row) {
  const { hasAvatar, ...data } = row;
  const priority = ticketPriority(row.priority);
  const createdAt = utc(row.createdAt);
  return { ...data, priority, createdAt, updatedAt: utc(row.updatedAt), dueAt: ticketDueAt(new Date(createdAt), priority),
    requesterAvatarUrl: Number(hasAvatar) === 1 ? '/v1/platform/maxhub/avatar/' + row.requesterId : null };
}
function attachmentInfo(id, row) {
  return row ? { name: row.name, size: Number(row.size), mimeType: row.mimeType, downloadUrl: '/v1/platform/support-tickets/' + id + '/attachment' } : null;
}
function missing() {
  return new ApiError(404, 'NOT_FOUND', 'Chamado não encontrado.');
}
function checkReplay(condition) {
  if (!condition) throw new ApiError(409, 'RETRY_MISMATCH', 'Esta operação já foi recebida com outros dados. Atualize o chamado.');
}
function creationDigest(title, description, priority, attachment = null) {
  const file = attachment ? [attachment.name, sha256(attachment.data)] : null;
  return sha256(JSON.stringify([title, description, ticketPriority(priority), file]));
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
    await this.platform.pool.query(`CREATE TABLE IF NOT EXISTS ${files} (
      ticket_id INT UNSIGNED NOT NULL PRIMARY KEY, file_name VARCHAR(180) NOT NULL, mime_type VARCHAR(128) NOT NULL,
      size_bytes INT UNSIGNED NOT NULL, content MEDIUMBLOB NOT NULL,
      CONSTRAINT fk_support_attachment_ticket FOREIGN KEY (ticket_id) REFERENCES ${tickets}(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.platform.pool.query(`CREATE TABLE IF NOT EXISTS ${operations} (
      ticket_id INT UNSIGNED NOT NULL, actor_id CHAR(36) NOT NULL, request_id CHAR(36) NOT NULL,
      kind VARCHAR(12) NOT NULL, digest CHAR(64) NOT NULL, PRIMARY KEY(ticket_id,actor_id,request_id),
      CONSTRAINT fk_support_operation_ticket FOREIGN KEY (ticket_id) REFERENCES ${tickets}(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }

  async list({ requesterId, status, page, pageSize }) {
    const where = ["status <> 'deleted'"], params = [];
    if (requesterId) { where.push('requester_id = ?'); params.push(requesterId); }
    if (status) { where.push('status = ?'); params.push(status); }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const rows = await this.platform.rows(`SELECT ${columns} FROM ${tickets}${clause} ORDER BY updated_at DESC, id DESC LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}`, params);
    return rows.map(ticketRow);
  }

  async shareTargets({ id, query, requesterId, limit, offset }) {
    const filters = ["status <> 'deleted'"], params = [];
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

  async create({ title, description, priority, requestId, attachment }, user) {
    const digest = creationDigest(title, description, priority, attachment);
    return this.platform.transaction(async connection => {
      const now = new Date();
      let id;
      try {
        const [result] = await connection.execute(`INSERT INTO ${tickets}
          (requester_id, requester_name, request_id, title, description, priority, status, version, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'open', 1, ?, ?)`,
        [user._id, user.name, requestId, title, description, priority, now, now]);
        id = result.insertId;
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        const [[old]] = await connection.execute(`SELECT id,title,description,priority,status FROM ${tickets}
          WHERE requester_id=? AND request_id=?`, [user._id, requestId]);
        if (!old || old.status === 'deleted') throw missing();
        const [[receipt]] = await connection.execute(`SELECT kind,digest FROM ${operations}
          WHERE ticket_id=? AND actor_id=? AND request_id=?`, [old.id, user._id, requestId]);
        if (receipt) checkReplay(receipt.kind === 'create' && receipt.digest === digest);
        else checkReplay(!attachment && old.title === title && old.description === description && ticketPriority(old.priority) === priority);
        return old.id;
      }
      if (attachment) await connection.execute(`INSERT INTO ${files}(ticket_id,file_name,mime_type,size_bytes,content) VALUES (?,?,?,?,?)`,
        [id, attachment.name, attachment.mimeType, attachment.size, attachment.data]);
      await connection.execute(`INSERT INTO ${operations}(ticket_id,actor_id,request_id,kind,digest) VALUES (?,?,?,'create',?)`,
        [id, user._id, requestId, digest]);
      return id;
    });
  }

  async detail(id, { team, userId }) {
    return this.platform.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT ${columns}, description FROM ${tickets} WHERE id=? AND status<>'deleted'${team ? '' : ' AND requester_id=?'}`,
        team ? [id] : [id, userId]);
      if (!row) throw missing();
      const [history] = await connection.execute(`SELECT actor_name AS actorName, note, status, created_at AS createdAt
        FROM ${events} WHERE ticket_id=? ORDER BY id`, [id]);
      const [[file]] = await connection.execute(`SELECT file_name AS name,mime_type AS mimeType,size_bytes AS size
        FROM ${files} WHERE ticket_id=?`, [id]);
      return { ...ticketRow(row), attachment: attachmentInfo(id, file), history: history.map(item => ({ ...item, createdAt: utc(item.createdAt) })) };
    });
  }

  async readAttachment(id, { team, userId }) {
    const file = await this.platform.one(`SELECT a.file_name AS name, a.size_bytes AS size, a.content AS data
      FROM ${files} a JOIN ${tickets} t ON t.id=a.ticket_id
      WHERE t.id=? AND t.status<>'deleted'${team ? '' : ' AND t.requester_id=?'}`, team ? [id] : [id,userId]);
    if (!file) throw missing();
    return file;
  }

  async changeTicket(id, { kind, changes, requestId, version }, user) {
    const digest = sha256(JSON.stringify([kind, version, changes]));
    return this.platform.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT id,requester_id AS requesterId,request_id AS creationRequestId,
        title,description,priority,status,version FROM ${tickets} WHERE id=? FOR UPDATE`, [id]);
      if (!row || (row.status === 'deleted' && kind !== 'delete')) throw missing();
      checkReplay(row.requesterId !== user._id || row.creationRequestId !== requestId);
      const [[prior]] = await connection.execute(`SELECT kind,digest FROM ${operations}
        WHERE ticket_id=? AND actor_id=? AND request_id=?`, [id, user._id, requestId]);
      if (prior) {
        checkReplay(prior.kind === kind && prior.digest === digest);
        return;
      }
      if (row.status === 'deleted') throw missing();
      if (Number(row.version) !== version) throw new ApiError(409, 'STALE_TICKET', 'O chamado mudou. Atualize a ficha antes de continuar.');
      const [[event]] = await connection.execute(`SELECT id FROM ${events} WHERE ticket_id=? AND actor_id=? AND request_id=?`, [id, user._id, requestId]);
      checkReplay(!event);
      const now = new Date();
      let note;
      if (kind === 'delete') {
        await connection.execute(`UPDATE ${tickets} SET status='deleted',updated_at=?,version=version+1 WHERE id=?`, [now,id]);
        note = 'Chamado excluído.';
      } else {
        const names = { title: 'assunto', description: 'descrição', priority: 'prioridade' };
        const keys = Object.keys(changes).filter(key => changes[key] !== (key === 'priority' ? ticketPriority(row.priority) : row[key]));
        if (!keys.length) throw new ApiError(400, 'NO_CHANGES', 'Os dados do chamado já estão atualizados.');
        // Older tickets have no creation receipt and had no attachments. Preserve their
        // original payload before the first edit, while keeping newer receipts intact.
        await connection.execute(`INSERT INTO ${operations} (ticket_id,actor_id,request_id,kind,digest)
          VALUES (?,?,?,'create',?) ON DUPLICATE KEY UPDATE ticket_id=ticket_id`,
          [id, row.requesterId, row.creationRequestId, creationDigest(row.title, row.description, row.priority)]);
        await connection.execute(`UPDATE ${tickets} SET title=?,description=?,priority=?,updated_at=?,version=version+1 WHERE id=?`,
          [changes.title ?? row.title, changes.description ?? row.description, changes.priority ?? row.priority, now,id]);
        note = 'Dados atualizados (' + keys.map(key => names[key]).join(', ') + ').';
      }
      await connection.execute(`INSERT INTO ${events} (ticket_id,actor_id,actor_name,request_id,note,status,created_at) VALUES (?,?,?,?,?,NULL,?)`,
        [id,user._id,user.name,requestId,note,now]);
      await connection.execute(`INSERT INTO ${operations}(ticket_id,actor_id,request_id,kind,digest) VALUES (?,?,?,?,?)`,
        [id,user._id,requestId,kind,digest]);
    });
  }

  async addEvent(id, { status, note, requestId, version }, user, { manage }) {
    return this.platform.transaction(async connection => {
      const [[ticket]] = await connection.execute(`SELECT requester_id AS requesterId, request_id AS creationRequestId, status, version
        FROM ${tickets} WHERE id=? FOR UPDATE`, [id]);
      if (!ticket || ticket.status === 'deleted' || (!manage && ticket.requesterId !== user._id)) throw missing();
      checkReplay(ticket.requesterId !== user._id || ticket.creationRequestId !== requestId);
      const [[duplicate]] = await connection.execute(`SELECT note, status, EXISTS(SELECT 1 FROM ${operations} o
        WHERE o.ticket_id=e.ticket_id AND o.actor_id=e.actor_id AND o.request_id=e.request_id) AS reserved
        FROM ${events} e WHERE ticket_id=? AND actor_id=? AND request_id=?`, [id, user._id, requestId]);
      if (duplicate) {
        checkReplay(!Number(duplicate.reserved) && duplicate.note === note && duplicate.status === status);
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

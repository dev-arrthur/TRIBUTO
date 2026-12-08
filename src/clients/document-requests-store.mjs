import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { normalizeAttachments } from '../chat/attachments.mjs';

const DEPARTMENTS = new Set(['sucesso', 'fiscal', 'contabil', 'dp']);
const PURPOSES = new Set(['abertura', 'continuidade', 'regularizacao']);
const STATES = new Set(['pendente', 'enviado', 'em-analise', 'concluido']);
const LIMIT = 25;
const MAX_FILE = 2 * 1024 * 1024;

function invalid(message) { throw new ApiError(400, 'CLIENT_DOCUMENT_REQUEST_INVALID', message); }
function text(value, size, label, required = false) {
  if (value == null || value === '') {
    if (required) invalid('Informe ' + label + '.');
    return null;
  }
  if (typeof value !== 'string' || value.trim().length > size || /[\u0000-\u001f\u007f]/.test(value)) invalid('Revise ' + label + '.');
  if (!value.trim() && required) invalid('Informe ' + label + '.');
  return value.trim() || null;
}
function date(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    invalid('Informe uma data de prazo válida.');
  }
  return value;
}
function filePayload(value) {
  if (!value || typeof value !== 'object' || typeof value.name !== 'string'
    || typeof value.base64 !== 'string' || !value.base64
    || value.base64.length > Math.ceil(MAX_FILE / 3) * 4 + 4) invalid('Envie um arquivo de até 2 MB.');
  const raw = Buffer.from(value.base64, 'base64');
  if (!raw.length || raw.length > MAX_FILE || raw.toString('base64') !== value.base64) invalid('O arquivo enviado é inválido.');
  const attachment = normalizeAttachments([{ name: value.name, data: raw }])[0];
  if (!attachment) invalid('O documento enviado não é válido.');
  return attachment;
}
function rowView(row) {
  return {
    id: row.id, department: row.department, purpose: row.purpose,
    title: row.title, description: row.description, dueDate: row.due_date,
    status: row.status, responseFilename: row.response_filename,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}
export function validateDocumentRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Revise os dados da solicitação.');
  if (!DEPARTMENTS.has(input.department)) invalid('Selecione um setor válido.');
  if (!PURPOSES.has(input.purpose)) invalid('Selecione uma finalidade válida.');
  return { department: input.department, purpose: input.purpose,
    title: text(input.title, 160, 'o título', true),
    description: text(input.description, 1500, 'a orientação'),
    dueDate: date(input.dueDate) };
}

export class ClientDocumentRequestStore {
  constructor(platformStore) {
    this.platformStore = platformStore;
    this.pool = platformStore.pool;
  }

  async initialize() {
    await this.pool.query([
      'CREATE TABLE IF NOT EXISTS platform_client_document_requests (',
      'id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,',
      'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'department VARCHAR(16) NOT NULL, purpose VARCHAR(20) NOT NULL,',
      'title VARCHAR(160) NOT NULL, description VARCHAR(1500) NULL, due_date CHAR(10) NULL,',
      'status VARCHAR(20) NOT NULL, created_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,',
      'response_filename VARCHAR(180) NULL, response_size INT UNSIGNED NULL,',
      'response_content MEDIUMBLOB NULL,',
      'KEY idx_client_docs (client_id, created_at, id),',
      'KEY idx_client_docs_status (client_id, status)',
      ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    ].join(' '));
  }

  async list(clientId, page = 1, department = null, status = null) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) invalid('Revise a página solicitada.');
    const [rows] = await this.pool.execute(
      'SELECT id,department,purpose,title,description,due_date,status,response_filename,created_at,updated_at'
      + ' FROM platform_client_document_requests WHERE client_id=?'
      + (department ? ' AND department=?' : '')
      + (status ? ' AND status=?' : '')
      + ' ORDER BY created_at DESC,id DESC LIMIT 26 OFFSET ?',
      [clientId, ...(department ? [department] : []), ...(status ? [status] : []), (page - 1) * LIMIT]);
    return { items: rows.slice(0, LIMIT).map(rowView), page, hasMore: rows.length > LIMIT && page < 1000 };
  }

  async summary(clientId, department = 'sucesso') {
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const [[row]] = await this.pool.execute(
      'SELECT COUNT(*) AS total,'
      + " COALESCE(SUM(status='pendente'),0) AS pending,"
      + " COALESCE(SUM(status='enviado'),0) AS received,"
      + " COALESCE(SUM(status='em-analise'),0) AS reviewing,"
      + " COALESCE(SUM(status='concluido'),0) AS completed,"
      + " COALESCE(SUM(due_date < ? AND status IN ('pendente','enviado','em-analise')),0) AS overdue"
      + ' FROM platform_client_document_requests WHERE client_id=? AND department=?',
      [today, clientId, department],
    );
    return Object.fromEntries(['total','pending','received','reviewing','completed','overdue']
      .map(key => [key, Number(row?.[key]) || 0]));
  }

  async create(clientId, input, actorId, verifyScope) {
    const values = validateDocumentRequest(input);
    const id = randomUUID();
    await this.platformStore.transaction(async connection => {
      await verifyScope(connection);
      await connection.execute(
        'INSERT INTO platform_client_document_requests'
        + ' (id,client_id,department,purpose,title,description,due_date,status,created_by,created_at,updated_at)'
        + ' VALUES (?,?,?,?,?,?,?, ?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))',
        [id, clientId, values.department, values.purpose, values.title,
          values.description, values.dueDate, 'pendente', actorId]);
      await this.platformStore.insertAudit(connection, 'client.document-request.create', actorId, clientId,
        { requestId: id, department: values.department, purpose: values.purpose });
    });
    return { id, ...values, status: 'pendente' };
  }

  async updateStatus(clientId, id, status, actorId, verifyScope, department = null) {
    if (!STATES.has(status)) invalid('Selecione uma situação válida.');
    return this.platformStore.transaction(async connection => {
      await verifyScope(connection);
      const [[record]] = await connection.execute(
        'SELECT id, status FROM platform_client_document_requests WHERE id=? AND client_id=?' + (department ? ' AND department=?' : '') + ' FOR UPDATE',
        department ? [id,clientId,department] : [id,clientId]);
      if (!record) throw new ApiError(404, 'DOCUMENT_REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
      await connection.execute('UPDATE platform_client_document_requests SET status=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND client_id=?',
        [status, id, clientId]);
      await this.platformStore.insertAudit(connection, 'client.document-request.status', actorId, clientId, { requestId:id, status });
      return { id, status };
    });
  }

  async respond(clientId, id, file) {
    const attachment = filePayload(file);
    return this.platformStore.transaction(async connection => {
      const [[request]] = await connection.execute(
        'SELECT id,status FROM platform_client_document_requests WHERE id=? AND client_id=? FOR UPDATE',
        [id,clientId]);
      if (!request) throw new ApiError(404, 'DOCUMENT_REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
      if (request.status === 'concluido') throw new ApiError(409, 'DOCUMENT_REQUEST_CLOSED', 'Esta solicitação já foi concluída.');
      await connection.execute('UPDATE platform_client_document_requests SET status=?,response_filename=?,response_size=?,'
        + 'response_content=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND client_id=?',
        ['enviado', attachment.name, attachment.size, attachment.data, id, clientId]);
      await this.platformStore.insertAudit(connection, 'client.document-request.respond', clientId, clientId,
        { requestId:id, filename:attachment.name });
      return { id, status:'enviado', responseFilename:attachment.name };
    });
  }

  async getFile(clientId,id,department = null) {
    const [[file]] = await this.pool.execute(
      'SELECT response_filename AS name,response_size AS size,response_content AS data'
      + ' FROM platform_client_document_requests WHERE id=? AND client_id=? AND response_filename IS NOT NULL'
      + (department ? ' AND department=?' : ''), department ? [id,clientId,department] : [id,clientId]);
    return file || null;
  }
}

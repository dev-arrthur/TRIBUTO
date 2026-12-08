import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { decodeClientDocument } from './document-upload.mjs';

const DEPARTMENTS = new Set(['sucesso', 'fiscal', 'contabil', 'dp']);
const PURPOSES = new Set(['abertura', 'continuidade', 'regularizacao']);
const STATES = new Set(['pendente', 'enviado', 'recebido', 'em-analise', 'concluido']);
const LIMIT = 25;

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
function rowView(row) {
  return {
    id: row.id, department: row.department, purpose: row.purpose,
    title: row.title, description: row.description, dueDate: row.due_date,
    status: row.status, responseFilename: row.response_filename, responseSize: row.response_size == null ? null : Number(row.response_size),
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
    await this.pool.query([
      'CREATE TABLE IF NOT EXISTS platform_client_document_request_events (',
      'id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,',
      'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'actor_type VARCHAR(12) NOT NULL, kind VARCHAR(20) NOT NULL,',
      'previous_status VARCHAR(20) NULL, status VARCHAR(20) NULL,',
      'note VARCHAR(500) NULL, created_at DATETIME(3) NOT NULL,',
      'KEY idx_document_events (client_id,request_id,created_at,id)',
      ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    ].join(' '));
  }

  async list(clientId, page = 1, department = null, status = null) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) invalid('Revise a página solicitada.');
    const [rows] = await this.pool.execute(
      'SELECT id,department,purpose,title,description,due_date,status,response_filename,response_size,created_at,updated_at'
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
      + " COALESCE(SUM(status IN ('enviado','recebido')),0) AS received,"
      + " COALESCE(SUM(status='em-analise'),0) AS reviewing,"
      + " COALESCE(SUM(status='concluido'),0) AS completed,"
      + " COALESCE(SUM(due_date < ? AND status <> 'concluido'),0) AS overdue"
      + ' FROM platform_client_document_requests WHERE client_id=? AND department=?',
      [today, clientId, department],
    );
    return Object.fromEntries(['total','pending','received','reviewing','completed','overdue']
      .map(key => [key, Number(row?.[key]) || 0]));
  }

  async history(clientId, id) {
    const [rows]=await this.pool.execute(
      'SELECT id,actor_type,kind,previous_status,status,note,created_at'
      + ' FROM platform_client_document_request_events'
      + ' WHERE client_id=? AND request_id=? ORDER BY created_at ASC,id ASC',
      [clientId,id]);
    return rows.map(row=>({
      id:row.id,actorType:row.actor_type,kind:row.kind,fromStatus:row.previous_status,
      status:row.status,note:row.note,
      createdAt:row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    }));
  }

  async detail(clientId, id, department = null) {
    const [[row]]=await this.pool.execute(
      'SELECT id,department,purpose,title,description,due_date,status,response_filename,response_size,created_at,updated_at'
      + ' FROM platform_client_document_requests WHERE id=? AND client_id=?'
      + (department ? ' AND department=?' : ''),
      department ? [id,clientId,department] : [id,clientId]);
    if (!row) throw new ApiError(404,'DOCUMENT_REQUEST_NOT_FOUND','Solicitação não encontrada.');
    return {item:rowView(row),history:await this.history(clientId,id)};
  }

  async logEvent(connection, {clientId,id,actorType,kind,fromStatus=null,status=null,note=null}) {
    await connection.execute(
      'INSERT INTO platform_client_document_request_events'
      + ' (id,client_id,request_id,actor_type,kind,previous_status,status,note,created_at)'
      + ' VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))',
      [randomUUID(),clientId,id,actorType,kind,fromStatus,status,note]);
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
      await this.logEvent(connection,{clientId,id,actorType:'equipe',kind:'criado',status:'pendente'});
    });
    return { id, ...values, status: 'pendente' };
  }

  async updateStatus(clientId, id, status, actorId, verifyScope, department = null, note = null) {
    if (!STATES.has(status)) invalid('Selecione uma situação válida.');
    const safeNote=text(note,500,'a observação');
    return this.platformStore.transaction(async connection => {
      await verifyScope(connection);
      const [[record]] = await connection.execute(
        'SELECT id, status FROM platform_client_document_requests WHERE id=? AND client_id=?' + (department ? ' AND department=?' : '') + ' FOR UPDATE',
        department ? [id,clientId,department] : [id,clientId]);
      if (!record) throw new ApiError(404, 'DOCUMENT_REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
      await connection.execute('UPDATE platform_client_document_requests SET status=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND client_id=?',
        [status, id, clientId]);
      await this.platformStore.insertAudit(connection, 'client.document-request.status', actorId, clientId, { requestId:id, status });
      await this.logEvent(connection,{clientId,id,actorType:'equipe',kind:'situacao',
        fromStatus:record.status,status,note:safeNote});
      return { id, status };
    });
  }

  async respond(clientId, id, file) {
    const attachment = decodeClientDocument(file);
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
      await this.logEvent(connection,{clientId,id,actorType:'cliente',kind:'arquivo',
        fromStatus:request.status,status:'enviado',note:null});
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

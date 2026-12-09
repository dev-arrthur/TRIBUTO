import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { decodeClientDocument } from './document-upload.mjs';

const DEPARTMENTS = new Set(['sucesso', 'fiscal', 'contabil', 'dp']);
const PURPOSES = new Set(['abertura', 'continuidade', 'regularizacao']);
const STATES = new Set(['pendente', 'enviado', 'aguardando-aprovacao', 'recebido', 'em-analise', 'concluido', 'correcao-solicitada']);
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
    correctionNote: row.correction_note || null,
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
    await this.pool.query([
      'CREATE TABLE IF NOT EXISTS platform_client_document_request_files (',
      'id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,',
      'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'version INT UNSIGNED NOT NULL, filename VARCHAR(180) NOT NULL,',
      'file_size INT UNSIGNED NOT NULL, content MEDIUMBLOB NOT NULL,',
      'created_at DATETIME(3) NOT NULL,',
      'UNIQUE KEY uniq_request_file_version (client_id,request_id,version),',
      'KEY idx_request_file_versions (client_id,request_id,created_at)',
      ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    ].join(' '));
  }

  async list(clientId, page = 1, department = null, status = null) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000) invalid('Revise a página solicitada.');
    const [rows] = await this.pool.execute(
      'SELECT id,department,purpose,title,description,due_date,status,response_filename,response_size,created_at,updated_at'
      + ",(SELECT e.note FROM platform_client_document_request_events e"
      + " WHERE e.client_id=platform_client_document_requests.client_id"
      + " AND e.request_id=platform_client_document_requests.id"
      + " AND e.status='correcao-solicitada'"
      + ' ORDER BY e.created_at DESC,e.id DESC LIMIT 1) AS correction_note'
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
      + " COALESCE(SUM(status IN ('pendente','correcao-solicitada')),0) AS pending,"
      + " COALESCE(SUM(status IN ('enviado','aguardando-aprovacao','recebido')),0) AS received,"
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

  async versions(clientId, requestId) {
    const [rows] = await this.pool.execute(
      'SELECT id,version,filename AS name,file_size AS size,created_at'
      + ' FROM platform_client_document_request_files WHERE client_id=? AND request_id=?'
      + ' ORDER BY version DESC', [clientId,requestId]);
    return rows.map(row=>({
      id:row.id,version:Number(row.version),name:row.name,size:Number(row.size),
      createdAt:row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    }));
  }

  async detail(clientId, id, department = null) {
    const [[row]]=await this.pool.execute(
      'SELECT id,department,purpose,title,description,due_date,status,response_filename,response_size,created_at,updated_at'
      + ",(SELECT e.note FROM platform_client_document_request_events e"
      + " WHERE e.client_id=platform_client_document_requests.client_id"
      + " AND e.request_id=platform_client_document_requests.id"
      + " AND e.status='correcao-solicitada'"
      + ' ORDER BY e.created_at DESC,e.id DESC LIMIT 1) AS correction_note'
      + ' FROM platform_client_document_requests WHERE id=? AND client_id=?'
      + (department ? ' AND department=?' : ''),
      department ? [id,clientId,department] : [id,clientId]);
    if (!row) throw new ApiError(404,'DOCUMENT_REQUEST_NOT_FOUND','Solicitação não encontrada.');
    const [history,versions]=await Promise.all([this.history(clientId,id),this.versions(clientId,id)]);
    return {item:rowView(row),history,versions};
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
    if(status==='correcao-solicitada' && !safeNote) {
      invalid('Explique ao cliente por que o documento deve ser reenviado.');
    }
    if(status==='aguardando-aprovacao') {
      invalid('O status Aguardando aprovação é definido automaticamente após o envio pelo cliente.');
    }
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

  async update(clientId, id, input, actorId, verifyScope) {
    const allowed = ['title', 'description', 'dueDate', 'department', 'purpose', 'status', 'note'];
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length
      || Object.keys(input).some(key => !allowed.includes(key))) invalid('Revise os campos da solicitação.');
    return this.platformStore.transaction(async connection => {
      await verifyScope(connection);
      const [[record]] = await connection.execute('SELECT id,department,purpose,title,description,due_date,status FROM platform_client_document_requests WHERE id=? AND client_id=? FOR UPDATE', [id, clientId]);
      if (!record) throw new ApiError(404, 'DOCUMENT_REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
      const values = validateDocumentRequest({ ...record, dueDate: record.due_date, ...input });
      const status = input.status === undefined ? record.status : input.status;
      const note = text(input.note, 500, 'a observação');
      if (!STATES.has(status) || (input.status === 'aguardando-aprovacao' && record.status !== input.status)) invalid('Selecione uma situação válida.');
      if (input.status === 'correcao-solicitada' && !note) invalid('Explique ao cliente por que o documento deve ser reenviado.');
      await connection.execute('UPDATE platform_client_document_requests SET department=?,purpose=?,title=?,description=?,due_date=?,status=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND client_id=?',
        [values.department, values.purpose, values.title, values.description, values.dueDate, status, id, clientId]);
      const fields = Object.keys(input).filter(key => key !== 'note');
      await this.platformStore.insertAudit(connection, 'client.document-request.update', actorId, clientId, { requestId: id, fields, status });
      // Metadata edits must not replace the last correction instruction shown
      // to the client. Only an intentional status/note update records a status.
      const eventStatus = input.status !== undefined || note ? status : null;
      await this.logEvent(connection, { clientId, id, actorType: 'equipe', kind: 'edicao', fromStatus: record.status, status: eventStatus,
        note: note || 'Solicitação atualizada pela administração.' });
      return { id, ...values, status };
    });
  }

  async respond(clientId, id, file, administrative = null) {
    const attachment = decodeClientDocument(file);
    return this.platformStore.transaction(async connection => {
      await administrative?.verifyScope(connection);
      const [[request]] = await connection.execute(
        'SELECT id,status FROM platform_client_document_requests WHERE id=? AND client_id=? FOR UPDATE',
        [id,clientId]);
      if (!request) throw new ApiError(404, 'DOCUMENT_REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
      if (!['pendente','correcao-solicitada'].includes(request.status)) {
        throw new ApiError(409, 'DOCUMENT_REQUEST_NOT_ACCEPTING_FILES',
          'A solicitação já está em análise ou concluída. Aguarde a conferência ou uma nova solicitação de correção.');
      }
      const [[latest]] = await connection.execute(
        'SELECT COALESCE(MAX(version),0) AS latest FROM platform_client_document_request_files'
        + ' WHERE client_id=? AND request_id=?', [clientId,id]);
      let nextVersion=Number(latest?.latest)||0;
      // Preserve the old blob when this request was created before versioning existed.
      if(nextVersion===0){
        const [legacy]=await connection.execute(
          'INSERT INTO platform_client_document_request_files'
          + ' (id,client_id,request_id,version,filename,file_size,content,created_at)'
          + ' SELECT ?,client_id,id,1,response_filename,response_size,response_content,updated_at'
          + ' FROM platform_client_document_requests'
          + ' WHERE id=? AND client_id=? AND response_filename IS NOT NULL AND response_content IS NOT NULL',
          [randomUUID(),id,clientId]);
        if(Number(legacy?.affectedRows)>0)nextVersion=1;
      }
      nextVersion+=1;
      await connection.execute(
        'INSERT INTO platform_client_document_request_files'
        + ' (id,client_id,request_id,version,filename,file_size,content,created_at)'
        + ' VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(3))',
        [randomUUID(),clientId,id,nextVersion,attachment.name,attachment.size,attachment.data]);

      await connection.execute('UPDATE platform_client_document_requests SET status=?,response_filename=?,response_size=?,'
        + 'response_content=?,updated_at=UTC_TIMESTAMP(3) WHERE id=? AND client_id=?',
        ['aguardando-aprovacao', attachment.name, attachment.size, attachment.data, id, clientId]);
      await this.platformStore.insertAudit(connection, 'client.document-request.respond', administrative?.actorId || clientId, clientId,
        { requestId:id, filename:attachment.name });
      await this.logEvent(connection,{clientId,id,actorType:administrative ? 'equipe' : 'cliente',kind:'arquivo',
        fromStatus:request.status,status:'aguardando-aprovacao',note:'Versão '+nextVersion});
      return { id, status:'aguardando-aprovacao', responseFilename:attachment.name,version:nextVersion };
    });
  }

  async getFile(clientId,id,department = null,versionId = null) {
    if(versionId) {
      const [[version]] = await this.pool.execute(
        'SELECT v.filename AS name,v.file_size AS size,v.content AS data'
        + ' FROM platform_client_document_request_files v'
        + ' JOIN platform_client_document_requests r ON r.id=v.request_id AND r.client_id=v.client_id'
        + ' WHERE v.id=? AND v.request_id=? AND v.client_id=?'
        + (department ? ' AND r.department=?' : ''),
        [versionId,id,clientId,...(department ? [department] : [])]);
      return version || null;
    }
    const [[file]] = await this.pool.execute(
      'SELECT response_filename AS name,response_size AS size,response_content AS data'
      + ' FROM platform_client_document_requests WHERE id=? AND client_id=? AND response_filename IS NOT NULL'
      + (department ? ' AND department=?' : ''), department ? [id,clientId,department] : [id,clientId]);
    return file || null;
  }
}

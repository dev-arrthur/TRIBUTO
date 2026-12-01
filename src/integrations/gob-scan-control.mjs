import { ApiError } from '../api/validation.mjs';
import { assertVisibilityMember } from '../clients/visibility.mjs';
import { gobAllowsAttachments } from './gob-attachments.mjs';

export const scanHistorySchema = `CREATE TABLE IF NOT EXISTS platform_gob_document_scans (
  client_id CHAR(36) NOT NULL PRIMARY KEY, document VARCHAR(18) NOT NULL, state VARCHAR(16) NOT NULL,
  progress_json LONGTEXT NOT NULL, last_error_code VARCHAR(80) NULL, updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`;

const active = new Set(['queued','running','waiting']);
const completed = new Set(['completed','partial']);
const numeric = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const documentOf = client => client.document || client.cnpj;
const conflict = () => new ApiError(409,'GOB_SCAN_STATE','A conferência mudou. Consulte o andamento atualizado.');

export async function controlGobScan(store, client, action, actorId) {
  if (!['start','pause','resume'].includes(action)) throw new ApiError(400,'GOB_SCAN_ACTION','Selecione uma ação de conferência válida.');
  return store.platform.transaction(async connection => {
    const current = await store.current(connection, client.id);
    if (!current || current.active === false || documentOf(current) !== documentOf(client)) throw new ApiError(404,'NOT_FOUND','Empresa não encontrada.');
    await assertVisibilityMember(connection,current.id,actorId);
    const document = documentOf(current), now = store.clock();
    await connection.execute(`INSERT INTO platform_gob_collections(client_id,document,state,available_at,progress_json,reason,updated_at)
      VALUES (?,?,'idle',?,'{}','documents',?) ON DUPLICATE KEY UPDATE client_id=VALUES(client_id)`,[current.id,document,now,now]);
    const [[job]] = await connection.execute('SELECT * FROM platform_gob_collections WHERE client_id=? FOR UPDATE',[current.id]);
    const same = job.document === document, scan = same && job.reason === 'documents';
    if (action === 'start') {
      if (scan && (active.has(job.state) || job.state === 'paused')) return;
      if (same && job.reason === 'manual' && active.has(job.state)) throw new ApiError(409,'GOB_QUEUE_BUSY','Há uma coleta manual em andamento nesta empresa.');
      if (scan && completed.has(job.state) && new Date(job.updated_at) > new Date(now.getTime()-30000)) {
        throw new ApiError(429,'GOB_COLLECTION_COOLDOWN','Aguarde meio minuto para iniciar outra conferência.');
      }
      // An explicit request supersedes this company's automatic collection. Published snapshots stay accessible.
      await connection.execute(`UPDATE platform_gob_collections SET state='queued',reason='documents',
        account_id=IF(document=?,account_id,NULL),last_success_at=IF(document=?,last_success_at,NULL),
        last_attempt_at=IF(document=?,last_attempt_at,NULL),document=?,
        progress_json='{}',failures=0,last_error_code=NULL,lease_token=NULL,lease_expires_at=NULL,available_at=?,updated_at=?
        WHERE client_id=?`,[document,document,document,document,now,now,current.id]);
    } else {
      if (!scan) throw conflict();
      const next = action === 'pause' ? 'paused' : 'queued';
      if (job.state === next || (action === 'resume' && active.has(job.state))) return;
      if (action === 'pause' ? !active.has(job.state) && job.state !== 'failed' : !['paused','failed'].includes(job.state)) throw conflict();
      await connection.execute(`UPDATE platform_gob_collections SET state=?,failures=0,lease_token=NULL,lease_expires_at=NULL,
        last_error_code=NULL,available_at=?,updated_at=? WHERE client_id=?`,[next,now,now,current.id]);
    }
    if (store.platform.insertAudit) await store.platform.insertAudit(connection,'fiscal.gob.scan.'+action,actorId,current.id,{});
  });
}

export async function storeScanResult(connection,job,row,state,errorCode,now) {
  if (row.reason !== 'documents' || !completed.has(state)) return;
  await connection.execute(`INSERT INTO platform_gob_document_scans (client_id,document,state,progress_json,last_error_code,updated_at)
    VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE document=VALUES(document),state=VALUES(state),progress_json=VALUES(progress_json),
    last_error_code=VALUES(last_error_code),updated_at=VALUES(updated_at)`,[job.clientId,job.document,state,row.progress_json || '{}',errorCode,now]);
}

export async function gobScanStatus(collection, client, canScan) {
  const current = await collection.store.status(client);
  const catalog = collection.service.plan;
  const eligible = collection.documentPlan;
  const scan = current.reason === 'documents';
  let progress = scan ? current.progress : {};
  let state = scan ? current.status : 'idle', queriedAt = scan ? current.updatedAt : null;
  let errorCode = scan ? current.errorCode : null;
  if (!scan) {
    const [[last]] = await collection.store.pool.execute('SELECT * FROM platform_gob_document_scans WHERE client_id=? AND document=?',[client.id, documentOf(client)]);
    if (last) {
      progress = typeof last.progress_json === 'string' ? JSON.parse(last.progress_json) : last.progress_json;
      state = last.state; queriedAt = last.updated_at; errorCode = last.last_error_code;
    }
    if (current.reason === 'manual' && active.has(current.status)) state = 'busy';
  }
  const cursor = numeric(progress.sectionIndex), section = eligible[cursor];
  const activePanel = scan && !completed.has(state) && section ? {entity:section.entity,label:section.label} : null;
  const sections = catalog.map(({entity,label}) => {
    const data = progress.scanSections?.[entity] || {};
    const status = !gobAllowsAttachments(entity) ? 'excluded' : data.status || 'pending';
    return {entity,label,status:status === 'reading' ? 'running' : status, records:numeric(data.records),
      detailChecks:numeric(data.detailChecks),attachments:numeric(data.attachments),
      unverifiedRecords:numeric(data.unverifiedRecords),errorCode:data.errorCode || null};
  });
  return {canScan,status:collection.configured ? state : 'not_configured',activePanel,queriedAt,sections,errorCode,
    progress:{sectionsTotal:eligible.length,sectionsCompleted:sections.filter(row=>['completed','partial','failed'].includes(row.status)).length,
      records:numeric(progress.recordsCollected),detailChecks:numeric(progress.detailChecks),attachments:numeric(progress.attachments),
      unverifiedRecords:numeric(progress.unverifiedRecords)}};
}

import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { assertVisibilityMember } from '../clients/visibility.mjs';
import { cleanGobAttachmentRefs, gobAllowsAttachments, gobAttachmentVersion, gobFileLimit } from './gob-attachments.mjs';
import { gobFieldLabels } from './gob-catalog.mjs';
import { normalizeGobSchedule } from '../clients/profile-fields.mjs';

import { controlGobScan, scanHistorySchema, storeScanResult } from './gob-scan-control.mjs';

const LEASE_MS = 120_000;
const validDocument = /^(?:\d{11}|\d{14})$/;
const safeEntity = /^[A-Za-z][A-Za-z0-9]{0,89}$/;
const safeId = /^[a-z\d_-]{1,128}$/i;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const safeCode = value => typeof value === 'string' && /^GOB_[A-Z_]{1,70}$/.test(value) ? value : 'GOB_COLLECTION_FAILED';
const labels = new Set(Object.values(gobFieldLabels));
const parse = (value, fallback = {}) => {
  try { return typeof value === 'string' ? JSON.parse(value) : value ?? fallback; }
  catch { return fallback; }
};
const iso = value => !value ? null : value instanceof Date ? value.toISOString() : new Date(String(value).replace(' ', 'T') + (String(value).endsWith('Z') ? '' : 'Z')).toISOString();
const documentOf = client => client?.document || client?.cnpj || '';
const eligibility = client => client && client.active !== false && validDocument.test(documentOf(client));
const count = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : 0;

const schemas = [
  scanHistorySchema,
  `CREATE TABLE IF NOT EXISTS platform_gob_collections (
    client_id CHAR(36) NOT NULL PRIMARY KEY, document VARCHAR(18) NOT NULL,
    state VARCHAR(16) NOT NULL, available_at DATETIME(3) NOT NULL,
    lease_token CHAR(36) NULL, lease_expires_at DATETIME(3) NULL,
    account_id VARCHAR(128) NULL, progress_json LONGTEXT NOT NULL,
    failures SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    last_success_at DATETIME(3) NULL, last_attempt_at DATETIME(3) NULL,
    last_error_code VARCHAR(80) NULL, reason VARCHAR(24) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    KEY idx_gob_queue (state,available_at,lease_expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  `CREATE TABLE IF NOT EXISTS platform_gob_snapshots (
    client_id CHAR(36) NOT NULL, entity_name VARCHAR(90) NOT NULL,
    document VARCHAR(18) NOT NULL, account_id VARCHAR(128) NULL,
    generation CHAR(36) NULL, total BIGINT UNSIGNED NOT NULL DEFAULT 0,
    queried_at DATETIME(3) NULL, last_attempt_at DATETIME(3) NULL,
    last_error_code VARCHAR(80) NULL,
    PRIMARY KEY (client_id,entity_name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  `CREATE TABLE IF NOT EXISTS platform_gob_records (
    client_id CHAR(36) NOT NULL, entity_name VARCHAR(90) NOT NULL,
    generation CHAR(36) NOT NULL, record_id VARCHAR(128) NOT NULL,
    ordinal BIGINT UNSIGNED NOT NULL, document VARCHAR(18) NOT NULL,
    account_id VARCHAR(128) NOT NULL, obligation_id VARCHAR(24) NULL,
    record_json LONGTEXT NOT NULL,
    PRIMARY KEY (client_id,entity_name,generation,record_id),
    KEY idx_gob_record_order (client_id,entity_name,generation,ordinal),
    KEY idx_gob_record_obligation (client_id,entity_name,generation,obligation_id,ordinal)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  `CREATE TABLE IF NOT EXISTS platform_gob_files (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    document VARCHAR(18) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    account_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    file_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    file_name VARCHAR(255) NOT NULL, mime_type VARCHAR(128) NOT NULL, size_bytes INT UNSIGNED NOT NULL,
    content_sha256 BINARY(32) NOT NULL, saved_at DATETIME(3) NOT NULL,
    UNIQUE KEY uq_gob_file (client_id,document,account_id,file_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  `CREATE TABLE IF NOT EXISTS platform_gob_file_parts (
    file_key BIGINT UNSIGNED NOT NULL, part_no SMALLINT UNSIGNED NOT NULL, content MEDIUMBLOB NOT NULL,
    PRIMARY KEY (file_key,part_no),
    CONSTRAINT fk_gob_file_parts FOREIGN KEY (file_key) REFERENCES platform_gob_files(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
  `CREATE TABLE IF NOT EXISTS platform_gob_file_records (
    file_key BIGINT UNSIGNED NOT NULL, entity_name VARCHAR(90) NOT NULL, record_id VARCHAR(128) NOT NULL,
    obligation_id VARCHAR(24) NULL, PRIMARY KEY(file_key,entity_name,record_id),
    KEY idx_gob_file_parent (entity_name,record_id,file_key),
    CONSTRAINT fk_gob_file_records FOREIGN KEY (file_key) REFERENCES platform_gob_files(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
];

function attachmentState(record) {
  const allowed = gobAllowsAttachments(record.entity);
  const attachments = allowed ? cleanGobAttachmentRefs(record.attachments) : [];
  const currentVersion = record.attachmentVersion === gobAttachmentVersion;
  // A later parser can discover documents a previous version incorrectly marked absent.
  const attachmentsChecked = record.attachmentsChecked === true && (!allowed || attachments.length > 0 || currentVersion);
  return { attachments, attachmentsChecked, ...(record.attachmentDetailsVerified === true ? { attachmentDetailsVerified: true } : {}), ...(currentVersion ? { attachmentVersion: gobAttachmentVersion } : {}) };
}

function cleanRecord(record, entity) {
  if (!record || !safeId.test(record.id || '') || record.entity !== entity || !Array.isArray(record.fields)) {
    throw new ApiError(502, 'GOB_INVALID_RESPONSE', 'O registro coletado não pôde ser conferido.');
  }
  const fields = record.fields.filter(field => field && labels.has(field.label)).map(field => {
    const value = field.value;
    const primitive = item => typeof item === 'string' ? item.slice(0, 2000)
      : typeof item === 'boolean' ? item : typeof item === 'number' && Number.isFinite(item) ? item : null;
    return { label: field.label, value: Array.isArray(value) ? value.slice(0, 100).map(primitive) : primitive(value) };
  });
  const obligation = record.obligation == null ? null : String(record.obligation);
  if (obligation !== null && !/^\d{1,24}$/.test(obligation)) throw new ApiError(502, 'GOB_INVALID_RESPONSE', 'A obrigação coletada não pôde ser conferida.');
  return { id: record.id, entity, fields, ...attachmentState(record), ...(obligation === null ? {} : { obligation }) };
}

export class GobCollectionStore {
  constructor({ platformStore, clients, clock = () => new Date() }) {
    this.platform = platformStore;
    this.pool = platformStore.pool;
    this.clients = clients;
    this.clock = clock;
  }

  async initialize() { for (const schema of schemas) await this.pool.query(schema); }

  async listCandidates() {
    const [rows] = await this.pool.execute(`SELECT id FROM platform_companies WHERE active=1
      UNION SELECT id FROM platform_client_profiles WHERE fiscal_cnpj IS NULL AND active=1`);
    const clients = [];
    for (const row of rows) {
      const client = await this.clients.get(row.id);
      if (eligibility(client)) clients.push(client);
    }
    return clients.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR') || a.id.localeCompare(b.id));
  }

  async current(connection, id) {
    return this.clients.find
      ? this.clients.find(connection, id, true, true)
      : this.clients.get(id, connection);
  }

  async lockJob(connection, job) {
    // Every writer follows client -> queue lock order, matching profile edits.
    const client = await this.current(connection, job.clientId);
    if (!eligibility(client) || documentOf(client) !== job.document) return null;
    const [[row]] = await connection.execute(`SELECT * FROM platform_gob_collections
      WHERE client_id=? AND lease_token=? AND state='running' AND lease_expires_at>? FOR UPDATE`,
    [job.clientId, job.token, this.clock()]);
    if (!row || row.document !== job.document) return null;
    if (!['manual', 'documents'].includes(row.reason) && !normalizeGobSchedule(client.gobSchedule).enabled) {
      await connection.execute(`UPDATE platform_gob_collections SET state='cancelled',lease_token=NULL,
        lease_expires_at=NULL,updated_at=? WHERE client_id=?`, [this.clock(), client.id]);
      return null;
    }
    return { row, client };
  }

  async enqueue(client, { reason = 'manual', actorId = null, force = false, requireSchedule = false } = {}) {
    return this.platform.transaction(async connection => {
      const current = await this.current(connection, client.id);
      if (!eligibility(current) || documentOf(current) !== documentOf(client)) {
        throw new ApiError(409, 'GOB_COMPANY_INACTIVE', 'A coleta exige uma empresa ativa com documento compatível.');
      }
      if (actorId) await assertVisibilityMember(connection, current.id, actorId);
      if ((reason !== 'manual' || requireSchedule) && !normalizeGobSchedule(current.gobSchedule).enabled) return { queued: false, state: 'cancelled' };
      const now = this.clock();
      await connection.execute(`INSERT INTO platform_gob_collections
        (client_id,document,state,available_at,progress_json,reason,updated_at)
        VALUES (?,?,'idle',?,'{}',?,?) ON DUPLICATE KEY UPDATE client_id=VALUES(client_id)`,
      [current.id, documentOf(current), now, reason.slice(0, 24), now]);
      const [[job]] = await connection.execute('SELECT * FROM platform_gob_collections WHERE client_id=? FOR UPDATE', [current.id]);
      const sameDocument = job.document === documentOf(current);
      if (sameDocument && job.reason === 'documents' && ['queued','waiting','running','paused','failed'].includes(job.state)) {
        return { queued: false, state: job.state };
      }
      if (sameDocument && (job.state === 'queued' || job.state === 'waiting' || (job.state === 'running' && new Date(iso(job.lease_expires_at)) > now))) {
        return { queued: false, state: job.state };
      }
      if (sameDocument && !force && new Date(iso(job.available_at)) > now) return { queued: false, state: job.state };
      // Explicit requests cannot continuously replace a freshly completed run.
      if (sameDocument && force && job.last_attempt_at && now - new Date(iso(job.last_attempt_at)) < 30_000) {
        return { queued: false, state: job.state };
      }
      if (!sameDocument) await connection.execute(`UPDATE platform_gob_collections SET account_id=NULL,
        last_success_at=NULL,last_attempt_at=NULL WHERE client_id=?`, [current.id]);
      await connection.execute(`UPDATE platform_gob_collections SET document=?,state='queued',available_at=?,
        lease_token=NULL,lease_expires_at=NULL,progress_json='{}',failures=0,last_error_code=NULL,reason=?,updated_at=?
        WHERE client_id=?`, [documentOf(current), now, reason.slice(0, 24), now, current.id]);
      if (actorId && this.platform.insertAudit) await this.platform.insertAudit(connection, 'fiscal.gob.request', actorId, current.id, { reason });
      return { queued: true, state: 'queued' };
    });
  }

  async claim() {
    const now = this.clock();
    // Pick without a queue lock so the transaction can lock the client first.
    const [[candidate]] = await this.pool.execute(`SELECT q.client_id FROM platform_gob_collections q
      LEFT JOIN platform_companies c ON c.id=q.client_id
      LEFT JOIN platform_client_profiles p ON p.fiscal_cnpj=c.cnpj OR (c.id IS NULL AND p.id=q.client_id)
      WHERE COALESCE(c.active,p.active,0)=1 AND q.document=COALESCE(c.cnpj,p.document_number) AND q.available_at<=?
        AND (q.state IN ('queued','waiting') OR (q.state='failed' AND q.failures<6)
          OR (q.state='running' AND q.lease_expires_at<=?))
      ORDER BY (q.reason='documents') DESC,q.available_at,q.client_id LIMIT 1`, [now, now]);
    if (!candidate) return null;
    return this.platform.transaction(async connection => {
      const client = await this.current(connection, candidate.client_id);
      if (!eligibility(client)) return null;
      const [[row]] = await connection.execute('SELECT * FROM platform_gob_collections WHERE client_id=? FOR UPDATE', [client.id]);
      const expired = row?.state === 'running' && new Date(iso(row.lease_expires_at)) <= now;
      const ready = row && (['queued', 'waiting'].includes(row.state) || (row.state === 'failed' && count(row.failures) < 6) || expired);
      if (!ready || new Date(iso(row.available_at)) > now || row.document !== documentOf(client)) return null;
      if (!['manual', 'documents'].includes(row.reason) && !normalizeGobSchedule(client.gobSchedule).enabled) {
        await connection.execute(`UPDATE platform_gob_collections SET state='cancelled',lease_token=NULL,
          lease_expires_at=NULL,updated_at=? WHERE client_id=?`, [now, client.id]);
        return null;
      }
      const token = randomUUID();
      await connection.execute(`UPDATE platform_gob_collections SET state='running',lease_token=?,lease_expires_at=?,
        last_attempt_at=?,updated_at=? WHERE client_id=?`, [token, new Date(now.getTime() + LEASE_MS), now, now, client.id]);
      return { clientId: client.id, document: row.document, token, reason: row.reason, progress: parse(row.progress_json), failures: count(row.failures), client };
    });
  }

  async heartbeat(job, progress, delayMs = 0) {
    return this.platform.transaction(async connection => {
      if (!await this.lockJob(connection, job)) return false;
      const now = this.clock(), release = delayMs > 0;
      await connection.execute(`UPDATE platform_gob_collections SET progress_json=?,account_id=?,state=?,
        available_at=?,lease_token=?,lease_expires_at=?,updated_at=? WHERE client_id=? AND lease_token=?`,
      [JSON.stringify(progress), progress.accountId || null, release ? 'waiting' : 'running',
        new Date(now.getTime() + Math.max(0, delayMs)), release ? null : job.token,
        release ? null : new Date(now.getTime() + LEASE_MS), now, job.clientId, job.token]);
      job.progress = progress;
      return true;
    });
  }

  async stagePage(job, entity, { generation = job.progress?.generation, records, total, offset, queriedAt }, account) {
    if (!safeEntity.test(entity) || !uuid.test(generation || '') || !Number.isSafeInteger(total) || total < 0 ||
      !Number.isSafeInteger(offset) || offset < 0 || !Array.isArray(records) || records.length > 100 ||
      !safeId.test(account?.id || '') || account.sicCode !== job.document || !Number.isFinite(Date.parse(queriedAt))) {
      throw new ApiError(502, 'GOB_SCOPE_UNVERIFIED', 'O vínculo da coleta com a empresa não pôde ser confirmado.');
    }
    const cleaned = records.map(record => cleanRecord(record, entity));
    if (new Set(cleaned.map(record => record.id)).size !== cleaned.length || offset + cleaned.length > total) {
      throw new ApiError(502, 'GOB_INVALID_RESPONSE', 'A página da coleta possui registros inconsistentes.');
    }
    return this.platform.transaction(async connection => {
      if (!await this.lockJob(connection, job)) return false;
      // A summary can omit fields available only on the individual fiscal record. Reuse the last
      // verified relationship only while this generation still proves the same parent, account and obligation.
      const candidates = gobAllowsAttachments(entity) ? cleaned.filter((_record, i) =>
        job.reason !== 'documents' || records[i].scanDetailIncomplete) : [];
      if (candidates.length) {
        const ids = candidates.map(record => record.id);
        const [rows] = await connection.execute(`SELECT r.record_id,r.obligation_id,r.record_json FROM platform_gob_records r
          JOIN platform_gob_snapshots s ON s.client_id=r.client_id AND s.entity_name=r.entity_name AND s.document=r.document
            AND s.account_id=r.account_id AND s.generation=r.generation
          WHERE r.client_id=? AND r.entity_name=? AND r.document=? AND r.account_id=? AND r.record_id IN (` +
          ids.map(() => '?').join(',') + ')', [job.clientId,entity,job.document,account.id,...ids]);
        const known = new Map(rows.map(row => [row.record_id,row]));
        for (const record of candidates) {
          const row = known.get(record.id);
          if (!row || row.obligation_id !== (record.obligation ?? null)) continue;
          const prior = parse(row.record_json);
          if (job.reason !== 'documents' && !prior.attachmentDetailsVerified) continue;
          const merged = cleanGobAttachmentRefs([...record.attachments,...cleanGobAttachmentRefs(prior.attachments)]);
          if (merged.length > record.attachments.length) {
            record.attachments = merged;
            record.attachmentsChecked = false;
            record.attachmentDetailsVerified = true;
          }
        }
      }
      for (let index = 0; index < cleaned.length; index++) {
        const record = cleaned[index];
        await connection.execute(`INSERT INTO platform_gob_records
          (client_id,entity_name,generation,record_id,ordinal,document,account_id,obligation_id,record_json)
          VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE ordinal=VALUES(ordinal),record_json=VALUES(record_json)`,
        [job.clientId, entity, generation, record.id, offset + index, job.document, account.id, record.obligation || null, JSON.stringify(record)]);
      }
      await connection.execute(`UPDATE platform_gob_collections SET account_id=?,updated_at=?
        WHERE client_id=? AND lease_token=?`, [account.id, this.clock(), job.clientId, job.token]);
      return true;
    });
  }

  async completeSection(job, entity, { generation = job.progress?.generation, total, queriedAt, accountId }) {
    if (!safeEntity.test(entity) || !uuid.test(generation || '') || !safeId.test(accountId || '') ||
      !Number.isSafeInteger(total) || total < 0 || !Number.isFinite(Date.parse(queriedAt))) {
      throw new ApiError(502, 'GOB_INVALID_RESPONSE', 'A conclusão da coleta não pôde ser conferida.');
    }
    return this.platform.transaction(async connection => {
      const locked = await this.lockJob(connection, job);
      if (!locked) return false;
      if (locked.row.account_id !== accountId) throw new ApiError(502, 'GOB_SCOPE_UNVERIFIED', 'O vínculo da coleta com a empresa não pôde ser confirmado.');
      const [[counts]] = await connection.execute(`SELECT COUNT(*) AS n,COUNT(DISTINCT ordinal) AS positions,
        MIN(ordinal) AS first_position,MAX(ordinal) AS last_position,
        SUM(document<>? OR account_id<>?) AS foreign_rows FROM platform_gob_records
        WHERE client_id=? AND entity_name=? AND generation=?`, [job.document, accountId, job.clientId, entity, generation]);
      if (count(counts.n) !== total || count(counts.positions) !== total || count(counts.foreign_rows) ||
        (total && (Number(counts.first_position) !== 0 || Number(counts.last_position) !== total - 1))) {
        throw new ApiError(502, 'GOB_COLLECTION_INCOMPLETE', 'A coleta completa ainda não foi confirmada. Os registros anteriores foram preservados.');
      }
      await connection.execute(`INSERT INTO platform_gob_snapshots
        (client_id,entity_name,document,account_id,generation,total,queried_at,last_attempt_at,last_error_code)
        VALUES (?,?,?,?,?,?,?,?,NULL) ON DUPLICATE KEY UPDATE document=VALUES(document),account_id=VALUES(account_id),
        generation=VALUES(generation),total=VALUES(total),queried_at=VALUES(queried_at),
        last_attempt_at=VALUES(last_attempt_at),last_error_code=NULL`,
      [job.clientId, entity, job.document, accountId, generation, total, new Date(queriedAt), this.clock()]);
      // Readers use one transaction, so old generations remain visible to reads
      // already in flight while new reads see the newly committed pointer.
      await connection.execute(`DELETE FROM platform_gob_records
        WHERE client_id=? AND entity_name=? AND generation<>?`, [job.clientId, entity, generation]);
      return true;
    });
  }

  async failSection(job, entity, errorCode) {
    if (!safeEntity.test(entity)) throw new TypeError('Invalid GOB entity');
    return this.platform.transaction(async connection => {
      if (!await this.lockJob(connection, job)) return false;
      await connection.execute(`INSERT INTO platform_gob_snapshots
        (client_id,entity_name,document,last_attempt_at,last_error_code) VALUES (?,?,?,?,?)
        ON DUPLICATE KEY UPDATE generation=IF(document=VALUES(document),generation,NULL),
        account_id=IF(document=VALUES(document),account_id,NULL),total=IF(document=VALUES(document),total,0),
        queried_at=IF(document=VALUES(document),queried_at,NULL),document=VALUES(document),
        last_attempt_at=VALUES(last_attempt_at),last_error_code=VALUES(last_error_code)`,
      [job.clientId, entity, job.document, this.clock(), safeCode(errorCode)]);
      return true;
    });
  }

  async finish(job, { state, delayMs = 0, errorCode = null }) {
    if (!['completed', 'partial', 'failed', 'waiting'].includes(state)) throw new TypeError('Invalid collection state');
    return this.platform.transaction(async connection => {
      const locked = await this.lockJob(connection, job);
      if (!locked) return false;
      const now = this.clock();
      const failures = state === 'failed' ? Math.min(count(locked.row.failures) + 1, 6) : 0;
      const success = state === 'completed' ? ',last_success_at=?' : '';
      await storeScanResult(connection, job, locked.row, state, errorCode ? safeCode(errorCode) : null, now);
      await connection.execute(`UPDATE platform_gob_collections SET state=?,available_at=?,lease_token=NULL,lease_expires_at=NULL,
        failures=?,last_error_code=?${success},updated_at=? WHERE client_id=? AND lease_token=?`,
      [state, new Date(now.getTime() + Math.max(0, delayMs)), failures, errorCode ? safeCode(errorCode) : null,
        ...(state === 'completed' ? [now] : []), now, job.clientId, job.token]);
      return true;
    });
  }

  controlScan(client, action, actorId) { return controlGobScan(this,client,action,actorId); }

  async status(client) {
    const [[job]] = await this.pool.execute('SELECT * FROM platform_gob_collections WHERE client_id=? AND document=?', [client.id, documentOf(client)]);
    const [rows] = await this.pool.execute(`SELECT entity_name,generation,total,queried_at,last_attempt_at,last_error_code
      FROM platform_gob_snapshots WHERE client_id=? AND document=? ORDER BY entity_name`, [client.id, documentOf(client)]);
    const sections = rows.map(row => ({ entity: row.entity_name, available: Boolean(row.generation), total: count(row.total),
      lastSuccessAt: iso(row.queried_at), lastAttemptAt: iso(row.last_attempt_at), errorCode: row.last_error_code || null, complete: Boolean(row.generation) }));
    return { status: job?.state || 'idle', reason: job?.reason || null, updatedAt: iso(job?.updated_at), nextRunAt: iso(job?.available_at), lastSuccessAt: iso(job?.last_success_at), lastCompletedAt: iso(job?.last_success_at),
      lastAttemptAt: iso(job?.last_attempt_at), errorCode: job?.last_error_code || null,
      failures: count(job?.failures),
      link: { document: documentOf(client), accountId: job?.account_id || null, verified: Boolean(job?.account_id) },
      progress: parse(job?.progress_json), sections,
      completedSections: sections.filter(section => section.available).length,
      failedSections: sections.filter(section => section.errorCode).length,
      totalRecords: sections.reduce((total, section) => total + (section.available ? section.total : 0), 0) };
  }

  // A snapshot binds its record and its attachments to the same company, GOB account and obligation.
  async recordAttachments(client, panel, recordId) {
    const values = [client.id, documentOf(client), panel.entity, recordId];
    const obligation = panel.obligation === undefined ? '' : ' AND r.obligation_id=?';
    if (obligation) values.push(String(panel.obligation));
    const [[row]] = await this.pool.execute(`SELECT r.record_json,r.account_id,r.generation
      FROM platform_gob_snapshots s JOIN platform_gob_records r
      ON r.client_id=s.client_id AND r.document=s.document AND r.account_id=s.account_id
        AND r.entity_name=s.entity_name AND r.generation=s.generation
      WHERE s.client_id=? AND s.document=? AND s.entity_name=? AND r.record_id=?
        AND NOT EXISTS (SELECT 1 FROM platform_gob_collections q WHERE q.client_id=s.client_id AND q.document=s.document
          AND q.account_id IS NOT NULL AND q.account_id<>s.account_id)` + obligation, values);
    if (!row) return null;
    const record = parse(row.record_json);
    if (record.id !== recordId || record.entity !== panel.entity) return null;
    const { attachments, attachmentsChecked } = attachmentState(record);
    return { accountId: row.account_id, generation: row.generation, checked: attachmentsChecked, attachments };
  }

  async rememberAttachmentRefs(client, panel, recordId, previous, verified) {
    if (!previous || previous.accountId !== verified.accountId) return;
    const refs = cleanGobAttachmentRefs(verified.attachments);
    // An in-flight refresh can publish a new generation. Only enrich the record we actually read.
    await this.pool.execute(`UPDATE platform_gob_records SET record_json=JSON_SET(record_json,
      '$.attachments',JSON_EXTRACT(?, '$'),'$.attachmentsChecked',JSON_EXTRACT('true','$'),'$.attachmentVersion',JSON_EXTRACT(?,'$'),'$.attachmentDetailsVerified',JSON_EXTRACT('true','$'))
      WHERE client_id=? AND document=? AND entity_name=? AND generation=? AND account_id=? AND record_id=?`,
    [JSON.stringify(refs), String(gobAttachmentVersion), client.id, documentOf(client), panel.entity, previous.generation, verified.accountId, recordId]);
  }

  // With no published snapshot, a verified live read establishes the exact parent of our saved copy.
  async liveFileRefs(client, panel, recordId) {
    const values = [client.id, documentOf(client), panel.entity, recordId];
    const obligation = panel.obligation === undefined ? '' : ' AND r.obligation_id=?';
    if (obligation) values.push(String(panel.obligation));
    const [rows] = await this.pool.execute(`SELECT f.file_id,f.file_name,f.account_id FROM platform_gob_files f
      JOIN platform_gob_file_records r ON r.file_key=f.id
      WHERE f.client_id=? AND f.document=? AND r.entity_name=? AND r.record_id=?` + obligation + `
      AND NOT EXISTS (SELECT 1 FROM platform_gob_snapshots s WHERE s.client_id=f.client_id AND s.document=f.document
        AND s.entity_name=r.entity_name AND s.generation IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM platform_gob_collections q WHERE q.client_id=f.client_id AND q.document=f.document
        AND q.account_id IS NOT NULL AND q.account_id<>f.account_id)
      ORDER BY f.file_id`, values);
    const accounts = new Set(rows.map(row => row.account_id));
    if (accounts.size !== 1) return null;
    return { accountId: rows[0].account_id, attachments: cleanGobAttachmentRefs(rows.map(row => ({ id: row.file_id, name: row.file_name }))) };
  }

  async readAttachedFile(client, accountId, fileId) {
    const [[file]] = await this.pool.execute(`SELECT id,file_name,mime_type,size_bytes,content_sha256
      FROM platform_gob_files WHERE client_id=? AND document=? AND account_id=? AND file_id=?`,
    [client.id, documentOf(client), accountId, fileId]);
    if (!file) return null;
    const [parts] = await this.pool.execute('SELECT content FROM platform_gob_file_parts WHERE file_key=? ORDER BY part_no', [file.id]);
    const data = Buffer.concat(parts.map(part => part.content));
    if (data.length !== Number(file.size_bytes) || !createHash('sha256').update(data).digest().equals(file.content_sha256)) {
      throw new ApiError(500, 'GOB_ATTACHMENT_INTEGRITY', 'Não foi possível conferir a cópia do documento.');
    }
    return { data, mimeType: file.mime_type, name: file.file_name };
  }

  async saveAttachedFile(client, accountId, fileId, file, actorId, { entity, recordId, obligation = null }) {
    if (!safeEntity.test(entity || '') || !gobAllowsAttachments(entity) || !safeId.test(recordId || '') ||
      (obligation !== null && !/^\d{1,24}$/.test(String(obligation))) ||
      !safeId.test(accountId) || !safeId.test(fileId) || !Buffer.isBuffer(file.data) ||
      !file.data.length || file.data.length > gobFileLimit || !file.name || file.name.length > 255) {
      throw new ApiError(502, 'GOB_INVALID_ATTACHMENT', 'O arquivo retornado pelo GOB não pôde ser conferido.');
    }
    return this.platform.transaction(async connection => {
      const current = await this.current(connection, client.id);
      if (!eligibility(current) || documentOf(current) !== documentOf(client)) {
        throw new ApiError(404, 'NOT_FOUND', 'Empresa não encontrada.');
      }
      await assertVisibilityMember(connection, current.id, actorId);
      const scope = [current.id, documentOf(current), accountId, fileId];
      const digest = createHash('sha256').update(file.data).digest();
      // Insert first. Two first-time readers of the same file serialize on its unique index.
      await connection.execute(`INSERT INTO platform_gob_files
        (client_id,document,account_id,file_id,file_name,mime_type,size_bytes,content_sha256,saved_at)
        VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=platform_gob_files.id`,
      [...scope, file.name, file.mimeType, file.data.length, digest, this.clock()]);
      const [[saved]] = await connection.execute(`SELECT f.id,f.content_sha256,p.file_key AS populated
        FROM platform_gob_files f LEFT JOIN platform_gob_file_parts p ON p.file_key=f.id AND p.part_no=0
        WHERE f.client_id=? AND f.document=? AND f.account_id=? AND f.file_id=? FOR UPDATE`, scope);
      if (!digest.equals(saved.content_sha256)) throw new ApiError(409, 'GOB_ATTACHMENT_CHANGED', 'O conteúdo do documento mudou durante a consulta.');
      await connection.execute(`INSERT INTO platform_gob_file_records(file_key,entity_name,record_id,obligation_id)
        VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE obligation_id=VALUES(obligation_id)`, [saved.id, entity, recordId, obligation]);
      if (saved.populated != null) return;
      // Keep every SQL packet below 1 MiB, including when an attachment exceeds the hosting packet limit.
      const chunk = 512 * 1024;
      for (let offset = 0; offset < file.data.length; offset += chunk) {
        await connection.execute('INSERT INTO platform_gob_file_parts (file_key,part_no,content) VALUES (?,?,?)',
          [saved.id, offset / chunk, file.data.subarray(offset, offset + chunk)]);
      }
    });
  }

  async read(client, panel, { page, limit }) {
    const entity = typeof panel === 'string' ? panel : panel.entity;
    if (!safeEntity.test(entity || '')) return null;
    return this.platform.transaction(async connection => {
      const [[snapshot]] = await connection.execute(`SELECT * FROM platform_gob_snapshots
        WHERE client_id=? AND entity_name=? AND document=?`, [client.id, entity, documentOf(client)]);
      if (!snapshot?.generation || !snapshot.account_id) return null;
      const values = [client.id, entity, snapshot.generation, documentOf(client), snapshot.account_id];
      let where = 'client_id=? AND entity_name=? AND generation=? AND document=? AND account_id=?';
      if (panel.obligation !== undefined) { where += ' AND obligation_id=?'; values.push(String(panel.obligation)); }
      const [[total]] = await connection.execute('SELECT COUNT(*) AS n FROM platform_gob_records WHERE ' + where, values);
      const [rows] = await connection.execute('SELECT record_json FROM platform_gob_records WHERE ' + where +
        ' ORDER BY ordinal,record_id LIMIT ? OFFSET ?', [...values, limit, (page - 1) * limit]);
      const company = { id: client.id, name: client.name, document: documentOf(client) };
      const link = { document: documentOf(client), accountId: snapshot.account_id, verified: true };
      const records = rows.map(row => {
        const record = parse(row.record_json);
        return { ...record, ...attachmentState(record), company, link };
      });
      return { status: 'success', available: true, cached: true, records, total: count(total.n), page,
        hasMore: page * limit < count(total.n), queriedAt: iso(snapshot.queried_at), storedAt: iso(snapshot.queried_at),
        source: 'GOB', company, link, complete: true, stale: Boolean(snapshot.last_error_code),
        lastAttemptAt: iso(snapshot.last_attempt_at), collectionErrorCode: snapshot.last_error_code || null };
    });
  }
}

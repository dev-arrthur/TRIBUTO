import { CTE_PARTIES } from '../api/cte-parties.mjs';
import { ApiError } from '../api/validation.mjs';
import { lockedAgentProfile } from '../api/agent-scope.mjs';
import { acceptsFiscalProvider } from './agent-profiles.mjs';
import { manualSyncSchemas, zenReadiness, requestZenSync, manualRequests } from './questor-zen-control.mjs';
import { scheduleAgentJob } from '../clients/agent-schedule.mjs';
import { QUESTOR_MODELS, QUESTOR_PROVIDERS, questorDigest, questorDocumentKey, questorDocumentPresentation, validateQuestorBatch } from './questor-validation.mjs';

const parse = (value, fallback) => { try { return typeof value === 'string' ? JSON.parse(value) : value ?? fallback; } catch { return fallback; } };
const iso = value => !value ? null : value instanceof Date ? value.toISOString() : new Date(String(value).replace(' ', 'T') + (String(value).endsWith('Z') ? '' : 'Z')).toISOString();
const eligible = client => client && client.active !== false && client.notesProvider === 'questor' && /^\d{14}$/.test(client.document || client.cnpj || '');
const fail = (status, code, message) => { throw new ApiError(status, code, message); };

const schemas = [
  ...manualSyncSchemas,
  `CREATE TABLE IF NOT EXISTS platform_questor_cursors (
    company_cnpj CHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    provider VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source VARCHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_id CHAR(36) NOT NULL, cursor_value TEXT NULL,
    sequence_number BIGINT UNSIGNED NOT NULL DEFAULT 0,
    observed_at DATETIME(3) NULL, received_at DATETIME(3) NULL, completed_at DATETIME(3) NULL,
    PRIMARY KEY (company_cnpj,provider,source)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_questor_receipts (
    agent_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    batch_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_id CHAR(36) NOT NULL, company_cnpj CHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    provider VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source VARCHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    cursor_after TEXT NOT NULL, document_count SMALLINT UNSIGNED NOT NULL,
    sequence_number BIGINT UNSIGNED NOT NULL, observed_at DATETIME(3) NOT NULL,
    received_at DATETIME(3) NOT NULL, complete TINYINT(1) NOT NULL,
    PRIMARY KEY (agent_id,batch_id), KEY idx_questor_receipt_company (company_cnpj,received_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_questor_documents (
    company_cnpj CHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source VARCHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    document_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    provider VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_id CHAR(36) NOT NULL, provider_document_id VARCHAR(160) NULL,
    municipal_reference TINYINT(1) NOT NULL, metadata_sha256 CHAR(64) NOT NULL,
    observed_at DATETIME(3) NOT NULL, received_at DATETIME(3) NOT NULL,
    PRIMARY KEY (company_cnpj,source,document_key,provider),
    KEY idx_questor_documents_client (client_id,provider,source)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_questor_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id CHAR(36) NOT NULL, company_cnpj CHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source VARCHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    document_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    provider VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    record_id VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    event_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    metadata_json LONGTEXT NOT NULL, observed_at DATETIME(3) NOT NULL, received_at DATETIME(3) NOT NULL,
    UNIQUE KEY uniq_questor_event (company_cnpj,provider,source,record_id,event_sha256),
    KEY idx_questor_events_document (company_cnpj,source,document_key,id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

/** Provider cursors and receipt sequences are independent of government NSUs. */
export class QuestorStore {
  constructor({ platformStore, clients, clock = () => new Date() }) {
    this.platform = platformStore;
    this.pool = platformStore.pool;
    this.clients = clients;
    this.clock = clock;
  }

  async initialize() {
    for (const schema of schemas) await this.pool.query(schema);
    const [[windowColumn]] = await this.pool.execute(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='platform_questor_zen_sync_requests' AND COLUMN_NAME='window_minutes'`);
    if (!windowColumn) {
      try {
        await this.pool.query('ALTER TABLE platform_questor_zen_sync_requests ADD COLUMN window_minutes TINYINT UNSIGNED NOT NULL DEFAULT 5');
      } catch (error) {
        if (error.code !== 'ER_DUP_FIELDNAME') throw error;
      }
    }
    const tables = ['platform_questor_cursors', 'platform_questor_receipts', 'platform_questor_documents', 'platform_questor_events'];
    const [oldColumns] = await this.pool.execute(`SELECT TABLE_NAME AS tableName FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?,?,?) AND COLUMN_NAME='provider' AND CHARACTER_MAXIMUM_LENGTH<16`, tables);
    for (const table of tables) {
      if (oldColumns.some(row => row.tableName === table)) {
        await this.pool.query(`ALTER TABLE ${table} MODIFY provider VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`);
      }
    }
  }

  async jobs(agent, { assignedJobs, provider, clientSchedules } = {}) {
    if (!QUESTOR_PROVIDERS.has(provider)) fail(400, 'INVALID_QUESTOR_PROVIDER', 'Escolha a origem Questor Desktop ou ZEN.');
    if (!acceptsFiscalProvider(agent.installationProfile, provider)) fail(403, 'QUESTOR_PROFILE', 'A origem da consulta fiscal não corresponde à instalação.');
    let candidates = (assignedJobs || []).filter(job => job.enabled && QUESTOR_MODELS.has(job.source) && /^\d{14}$/.test(job.companyCnpj));
    const manualProfile = agent.installationProfile === provider && ['desktop', 'zen_legacy'].includes(provider);
    if (manualProfile) {
      const live = await this.platform.transaction(connection => lockedAgentProfile(connection, agent.id));
      if (live.profile !== provider) fail(403, 'QUESTOR_PROFILE', 'O perfil da instalação mudou.');
      const current = new Set(live.assignments.filter(job => job.enabled !== false).map(job => job.companyCnpj + ':' + job.source));
      candidates = candidates.filter(job => current.has(job.companyCnpj + ':' + job.source));
    }
    const cnpjs = [...new Set(candidates.map(job => job.companyCnpj))];
    if (!cnpjs.length) return [];
    const schedules = clientSchedules ? await clientSchedules(cnpjs) : new Map();
    const clients = new Map();
    for (const cnpj of cnpjs) {
      const profile = schedules?.get(cnpj);
      // An absent entry in the authoritative profile map is a legacy client.
      // Questor requires an explicit selection in a persisted profile.
      if (clientSchedules && !profile) { clients.set(cnpj, null); continue; }
      clients.set(cnpj, profile?.id && profile.document === cnpj ? { ...profile, cnpj } : await this.clients.get(cnpj));
    }
    const permitted = candidates.filter(job => {
      const client = clients.get(job.companyCnpj);
      return eligible(client) && (client.document || client.cnpj) === job.companyCnpj;
    });
    if (!permitted.length) return [];
    const permittedCnpjs = [...new Set(permitted.map(job => job.companyCnpj))];
    const [cursorRows] = await this.pool.execute(`SELECT company_cnpj,source,client_id,cursor_value,observed_at,completed_at FROM platform_questor_cursors
      WHERE provider=? AND company_cnpj IN (${permittedCnpjs.map(() => '?').join(',')})`, [provider, ...permittedCnpjs]);
    const cursors = new Map(cursorRows.map(row => [`${row.company_cnpj}:${row.source}:${row.client_id}`, row]));
    const now = this.clock();
    const requests = manualProfile ? await manualRequests(this.pool, permittedCnpjs, now, agent.id, provider) : [];
    const requested = new Map(requests.filter(row => row.eligibleAgent && ['waiting','reading'].includes(row.state))
      .map(row => [row.cnpj + ':' + row.clientId + ':' + row.source, row]));
    const jobs = [];
    for (const job of permitted) {
      const client = clients.get(job.companyCnpj);
      const cursor = cursors.get(`${job.companyCnpj}:${job.source}:${client.id}`);
      const profile = schedules?.get(job.companyCnpj) || {
        active: client.active, invoiceSchedule: client.invoiceSchedule, consumerSchedule: client.consumerSchedule, serviceInvoiceSchedule: client.serviceInvoiceSchedule,
      };
      const scheduled = scheduleAgentJob(job, profile, now);
      const manual = profile.active && scheduled.schedule && scheduled.schedule.period !== 'disabled'
        && requested.get(job.companyCnpj + ':' + client.id + ':' + job.source);
      // Exclude the old NSU fields: the provider cursor has separate semantics.
      jobs.push({ id: job.id, companyCnpj: job.companyCnpj, source: job.source, provider, enabled: true,
        cursor: cursor?.cursor_value || null, schedule: scheduled.schedule ?? null,
        inCollectionWindow: scheduled.inCollectionWindow === true || Boolean(manual),
        ...(manual ? {syncRequested:manual.state === 'waiting', manualWindowUntil:manual.expiresAt} : {}),
        lastObservedAt: iso(cursor?.observed_at), lastCompletedAt: iso(cursor?.completed_at) });
    }
    return jobs;
  }

  async current(connection, cnpj) {
    return this.clients.find ? this.clients.find(connection, cnpj, false, true) : this.clients.get(cnpj, connection);
  }

  async authorize(connection, agentId, batch, installationProfile) {
    const client = await this.current(connection, batch.companyCnpj);
    if (!eligible(client) || (client.document || client.cnpj) !== batch.companyCnpj) {
      fail(409, 'QUESTOR_COMPANY_DISABLED', 'A coleta Questor não está selecionada para esta empresa ativa.');
    }
    const [[agent]] = await connection.execute(`SELECT a.id,a.active,a.assignments,COALESCE(p.profile,'desktop') AS profile
      FROM platform_agents a LEFT JOIN platform_agent_profiles p ON p.agent_id=a.id WHERE a.id=? FOR UPDATE`, [agentId]);
    const assignments = parse(agent?.assignments, []);
    if (!agent || Number(agent.active) !== 1 || !Array.isArray(assignments) || !assignments.some(job => job.companyCnpj === batch.companyCnpj && job.source === batch.source && job.enabled !== false)) {
      fail(403, 'QUESTOR_FORBIDDEN_SCOPE', 'Esta coleta não pertence aos vínculos atuais do agente.');
    }
    if (agent.profile !== (installationProfile ?? 'desktop') || !acceptsFiscalProvider(installationProfile, batch.provider)) {
      fail(403, 'QUESTOR_PROFILE', 'A origem do lote fiscal não corresponde à instalação.');
    }
    return client;
  }

  async commitBatch(agentId, input, installationProfile) {
    const batch = validateQuestorBatch(input);
    if (Date.parse(batch.observedAt) > this.clock().getTime() + 300_000) fail(400, 'QUESTOR_FUTURE_OBSERVATION', 'A data da consulta Questor está no futuro.');
    const digest = questorDigest(batch);
    return this.platform.transaction(async connection => {
      const client = await this.authorize(connection, agentId, batch, installationProfile);
      const [[prior]] = await connection.execute('SELECT digest,cursor_after FROM platform_questor_receipts WHERE agent_id=? AND batch_id=? FOR UPDATE', [agentId, batch.batchId]);
      if (prior) {
        if (prior.digest !== digest) fail(409, 'QUESTOR_BATCH_CONFLICT', 'O identificador do lote Questor já foi usado com outro conteúdo.');
        return { existed: true, ok: true, batchId: batch.batchId, cursor: prior.cursor_after };
      }
      if (batch.provider === 'zen_legacy') {
        // Collection starts inside its window; network retries may deliver an already read page later.
        const { schedule } = scheduleAgentJob(batch, client, this.clock());
        if (!schedule || schedule.period === 'disabled') fail(409, 'QUESTOR_SCHEDULE_DISABLED', 'A programação deste modelo fiscal está desativada.');
      }
      await connection.execute(`INSERT INTO platform_questor_cursors (company_cnpj,provider,source,client_id)
        VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE company_cnpj=VALUES(company_cnpj)`, [batch.companyCnpj, batch.provider, batch.source, client.id]);
      const [[cursor]] = await connection.execute(`SELECT * FROM platform_questor_cursors
        WHERE company_cnpj=? AND provider=? AND source=? FOR UPDATE`, [batch.companyCnpj, batch.provider, batch.source]);
      if (cursor.client_id !== client.id || (cursor.cursor_value ?? null) !== batch.cursorBefore) fail(409, 'QUESTOR_CURSOR_CONFLICT', 'A consulta Questor deve continuar do último cursor confirmado.');
      if (cursor.observed_at && Date.parse(iso(cursor.observed_at)) > Date.parse(batch.observedAt)) fail(409, 'QUESTOR_OLD_OBSERVATION', 'A consulta Questor recebida é anterior ao último lote confirmado.');
      const receivedAt = this.clock(), observedAt = new Date(batch.observedAt);
      // The integration sequence is a receipt counter, never presented as NSU.
      const sequence = BigInt(cursor.sequence_number || 0) + 1n;
      // A page may carry its invoice and cancellation in either file order.
      // Establish the verified invoice before applying the event-only record.
      const ordered = [...batch.documents].sort((left, right) => Number(right.eventType === 'issued') - Number(left.eventType === 'issued'));
      for (const document of ordered) {
        const key = questorDocumentKey(document, batch);
        const emitted = document.eventType === 'issued';
        if (!emitted) {
          const ownIssuer = batch.source !== 'NFSE' ? key.slice(6, 20) === batch.companyCnpj
            : document.documentKey === null && document.providerCnpj === batch.companyCnpj;
          if (!ownIssuer) {
            const [[parent]] = await connection.execute(`SELECT issued_at,provider_cnpj,recipient_cnpj,intermediary_cnpj,
              freight_payer_cnpj,sender_cnpj,dispatcher_cnpj,receiver_cnpj FROM documents
              WHERE company_cnpj=? AND source=? AND document_key=? FOR UPDATE`, [batch.companyCnpj, batch.source, key]);
            const transportParties = batch.provider === 'zen_legacy' && batch.source === 'CTE'
              ? CTE_PARTIES.map(({ column }) => parent?.[column]) : [];
            if (!parent?.issued_at || ![parent.provider_cnpj, parent.recipient_cnpj, parent.intermediary_cnpj, ...transportParties].includes(batch.companyCnpj)) {
              fail(409, 'QUESTOR_EVENT_UNVERIFIED', 'A nota vinculada ao evento precisa ser confirmada para esta empresa antes da sincronização.');
            }
          }
        }
        const metadataHash = questorDigest(document);
        const documentId = `${batch.companyCnpj}:${batch.source}:${key}`;
        const fields = emitted ? document : {};
        await connection.execute(`INSERT INTO documents
          (id,company_cnpj,source,document_key,first_nsu,last_nsu,number,issued_at,competence,
           provider_cnpj,recipient_cnpj,intermediary_cnpj,amount_cents,status,municipality_code,event_type,
           metadata_sha256,received_at,updated_at,freight_payer_cnpj,sender_cnpj,dispatcher_cnpj,receiver_cnpj)
          VALUES (?,?,?,?,0,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE
          number=COALESCE(VALUES(number),number),issued_at=COALESCE(VALUES(issued_at),issued_at),
          competence=COALESCE(VALUES(competence),competence),provider_cnpj=COALESCE(VALUES(provider_cnpj),provider_cnpj),
          recipient_cnpj=COALESCE(VALUES(recipient_cnpj),recipient_cnpj),intermediary_cnpj=COALESCE(VALUES(intermediary_cnpj),intermediary_cnpj),
          freight_payer_cnpj=COALESCE(VALUES(freight_payer_cnpj),freight_payer_cnpj),sender_cnpj=COALESCE(VALUES(sender_cnpj),sender_cnpj),
          dispatcher_cnpj=COALESCE(VALUES(dispatcher_cnpj),dispatcher_cnpj),receiver_cnpj=COALESCE(VALUES(receiver_cnpj),receiver_cnpj),
          amount_cents=COALESCE(VALUES(amount_cents),amount_cents),municipality_code=COALESCE(VALUES(municipality_code),municipality_code),
          event_type=CASE WHEN status IN ('cancelled','substituted') AND VALUES(status)='active' THEN event_type ELSE VALUES(event_type) END,
          status=CASE WHEN VALUES(status)='unknown' THEN COALESCE(status,VALUES(status))
            WHEN status IN ('cancelled','substituted') AND VALUES(status)='active' THEN status ELSE VALUES(status) END,
          metadata_sha256=IF(VALUES(issued_at) IS NOT NULL,VALUES(metadata_sha256),metadata_sha256),updated_at=VALUES(updated_at)`,
        [documentId, batch.companyCnpj, batch.source, key, fields.number ?? null, fields.issuedAt ? new Date(fields.issuedAt) : null,
          fields.competence ?? null, fields.providerCnpj ?? null, fields.recipientCnpj ?? null, fields.intermediaryCnpj ?? null,
          fields.amountCents ?? null, document.status, fields.municipalityCode ?? null, document.eventType, metadataHash, receivedAt, receivedAt,
          fields.freightPayerCnpj ?? null, fields.senderCnpj ?? null, fields.dispatcherCnpj ?? null, fields.receiverCnpj ?? null]);
        await connection.execute(`INSERT INTO platform_questor_documents
          (company_cnpj,source,document_key,provider,client_id,provider_document_id,municipal_reference,metadata_sha256,observed_at,received_at)
          VALUES (?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE provider_document_id=VALUES(provider_document_id),
          metadata_sha256=VALUES(metadata_sha256),observed_at=VALUES(observed_at),received_at=VALUES(received_at)`,
        [batch.companyCnpj, batch.source, key, batch.provider, client.id, document.providerDocumentId ?? null, Number(document.documentKey === null), metadataHash, observedAt, receivedAt]);
        await connection.execute(`INSERT INTO platform_questor_events
          (client_id,company_cnpj,source,document_key,provider,record_id,event_sha256,metadata_json,observed_at,received_at)
          VALUES (?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id`,
        [client.id, batch.companyCnpj, batch.source, key, batch.provider, document.integrationRecordId, metadataHash, JSON.stringify(document), observedAt, receivedAt]);
      }
      await connection.execute(`UPDATE platform_questor_cursors SET cursor_value=?,sequence_number=?,observed_at=?,received_at=?${batch.complete ? ',completed_at=?' : ''}
        WHERE company_cnpj=? AND provider=? AND source=? AND client_id=?`,
      [batch.cursorAfter, sequence.toString(), observedAt, receivedAt, ...(batch.complete ? [receivedAt] : []), batch.companyCnpj, batch.provider, batch.source, client.id]);
      const documentCount = batch.provider === 'zen_legacy'
        ? batch.documents.filter(document => document.eventType === 'issued').length : batch.documents.length;
      await connection.execute(`INSERT INTO platform_questor_receipts
        (agent_id,batch_id,client_id,company_cnpj,provider,source,digest,cursor_after,document_count,sequence_number,observed_at,received_at,complete)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [agentId, batch.batchId, client.id, batch.companyCnpj, batch.provider, batch.source, digest, batch.cursorAfter, documentCount, sequence.toString(), observedAt, receivedAt, Number(batch.complete)]);
      return { existed: false, ok: true, batchId: batch.batchId, cursor: batch.cursorAfter };
    });
  }

  async status(client) {
    const document = client.document || client.cnpj;
    const [rows] = await this.pool.execute(`SELECT provider,source,sequence_number,observed_at,received_at,completed_at
      FROM platform_questor_cursors WHERE company_cnpj=? AND client_id=? ORDER BY provider,source`, [document, client.id]);
    const [counts] = await this.pool.execute(`SELECT provider,source,COUNT(*) AS total FROM platform_questor_documents
      WHERE company_cnpj=? AND client_id=? GROUP BY provider,source`, [document, client.id]);
    const streams = rows.map(row => ({ provider: row.provider, source: row.source, lastObservedAt: iso(row.observed_at), lastReceivedAt: iso(row.received_at),
        lastCompletedAt: iso(row.completed_at), complete: Boolean(row.completed_at && iso(row.completed_at) >= iso(row.received_at)), receivedBatches: String(row.sequence_number),
        totalDocuments: Number(counts.find(item => item.provider === row.provider && item.source === row.source)?.total || 0) }));
    const zen = await zenReadiness(this.pool, client, streams, this.clock());
    return { selected: client.notesProvider === 'questor', provider: 'questor', company: { id: client.id, name: client.name, document },
      state: !eligible(client) ? 'not_selected' : rows.length ? 'received' : 'awaiting_agent',
      streams, zen,
      message: !eligible(client) ? 'Selecione o Questor no cadastro para habilitar esta origem.' : rows.length
        ? 'Metadados recebidos pelo agente Questor. A cobertura corresponde às consultas confirmadas na origem.'
        : 'Aguardando a configuração e a primeira sincronização do agente local Questor.' };
  }

  requestSync(client, source, user, options) { return requestZenSync(this, client, source, user, options); }

  async decorateDocuments(companyCnpj, documents) {
    if (!documents.length) return [];
    const keys = [...new Set(documents.map(document => document.documentKey || document.localReference).filter(key => typeof key === 'string'))];
    if (!keys.length) return documents;
    const [rows] = await this.pool.execute(`SELECT source,document_key,provider,provider_document_id,municipal_reference,observed_at,received_at
      FROM platform_questor_documents WHERE company_cnpj=? AND document_key IN (${keys.map(() => '?').join(',')}) ORDER BY observed_at DESC,provider`, [companyCnpj, ...keys]);
    return documents.map(document => {
      const key = document.documentKey || document.localReference;
      const provenance = rows.filter(row => row.source === document.source && row.document_key === key);
      const presentation = questorDocumentPresentation(document);
      return !provenance.length ? presentation : { ...presentation,
        ...(String(document.nsu) === '0' ? { nsu: null } : {}), integration: 'questor',
        integrations: provenance.map(row => ({ provider: row.provider, providerDocumentId: row.provider_document_id,
          identityType: Number(row.municipal_reference) ? 'provider' : 'fiscal', observedAt: iso(row.observed_at), receivedAt: iso(row.received_at) })) };
    });
  }

  async readEvents(companyCnpj, source, key, { page = 1, limit = 25 } = {}) {
    if (!QUESTOR_MODELS.has(source) || !(typeof key === 'string' && /^(?:\d{44}|\d{50}|QNFSE_[a-f\d]{64})$/.test(key)) ||
      !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail(400, 'INVALID_QUESTOR_DOCUMENT', 'Revise o documento consultado.');
    const [[document]] = await this.pool.execute('SELECT id FROM documents WHERE company_cnpj=? AND source=? AND document_key=?', [companyCnpj, source, key]);
    if (!document) fail(404, 'FISCAL_DOCUMENT_NOT_FOUND', 'Documento fiscal não encontrado para esta empresa.');
    const alias = `CAST(nsu AS CHAR) AS nsu,event_type,status,received_at,issued_at,review_reason,source,
      NULL AS integration,NULL AS provider,NULL AS metadata_json,NULL AS integration_event_id`;
    const legacySources = source === 'NFSE' ? ['NFSE', 'ADN'] : [source];
    const legacy = `SELECT ${alias} FROM document_events WHERE company_cnpj=? AND document_id=?
      AND source IN (${legacySources.map(() => '?').join(',')})${source === 'NFSE' ? `
      AND (source='ADN' OR NOT EXISTS (SELECT 1 FROM document_events central WHERE central.source='ADN'
        AND central.company_cnpj=document_events.company_cnpj AND central.nsu=document_events.nsu
        AND central.document_id=document_events.document_id AND central.metadata_sha256=document_events.metadata_sha256))` : ''}`;
    const collected = `SELECT NULL AS nsu,NULL AS event_type,NULL AS status,received_at,NULL AS issued_at,NULL AS review_reason,source,
      'questor' AS integration,provider,metadata_json,CAST(id AS CHAR) AS integration_event_id FROM platform_questor_events
      WHERE company_cnpj=? AND source=? AND document_key=?`;
    const history = ` FROM (${legacy} UNION ALL ${collected}) AS history`;
    const params = [companyCnpj, document.id, ...legacySources, companyCnpj, source, key];
    const [[count]] = await this.pool.execute('SELECT COUNT(*) AS n' + history, params);
    const [rows] = await this.pool.execute('SELECT *' + history + ' ORDER BY received_at DESC,source,nsu DESC,integration_event_id DESC LIMIT ? OFFSET ?', [...params, String(limit), String((page - 1) * limit)]);
    return { events: rows.map(row => {
      if (row.integration === 'questor') {
        const metadata = questorDocumentPresentation({ ...parse(row.metadata_json, {}), documentKey: key });
        return { nsu: null, integration: 'questor', provider: row.provider, integrationEventId: String(row.integration_event_id),
          eventType: metadata.eventType, status: metadata.status, issuedAt: metadata.issuedAt || null,
          receivedAt: iso(row.received_at), documentKey: metadata.documentKey, ...(metadata.localReference ? { localReference: metadata.localReference } : {}) };
      }
      return { nsu: String(row.nsu), eventType: row.event_type, status: row.status,
        receivedAt: iso(row.received_at), issuedAt: iso(row.issued_at), ...(row.review_reason ? { reviewReason: row.review_reason } : {}) };
    }), total: Number(count.n), page, hasMore: page * limit < Number(count.n) };
  }

  async events(client, { source, key, page = 1, limit = 25 }) {
    if (!QUESTOR_MODELS.has(source) || !(typeof key === 'string' && /^(?:\d{44}|\d{50}|QNFSE_[a-f\d]{64})$/.test(key))) fail(400, 'INVALID_QUESTOR_DOCUMENT', 'Revise o documento consultado.');
    const values = [client.id, client.document || client.cnpj, source, key];
    const [[count]] = await this.pool.execute(`SELECT COUNT(*) AS n FROM platform_questor_events
      WHERE client_id=? AND company_cnpj=? AND source=? AND document_key=?`, values);
    const [rows] = await this.pool.execute(`SELECT id,provider,metadata_json,observed_at,received_at FROM platform_questor_events
      WHERE client_id=? AND company_cnpj=? AND source=? AND document_key=? ORDER BY id DESC LIMIT ? OFFSET ?`, [...values, String(limit), String((page - 1) * limit)]);
    return { events: rows.map(row => ({ ...questorDocumentPresentation({ ...parse(row.metadata_json, {}), documentKey: key }), integration: 'questor', provider: row.provider,
      integrationEventId: String(row.id), observedAt: iso(row.observed_at), receivedAt: iso(row.received_at) })), total: Number(count.n), page, hasMore: page * limit < Number(count.n) };
  }
}

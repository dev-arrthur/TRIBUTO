import { randomUUID, createHash } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';
import { hydrateCompanyVisibility, assertVisibilityMember, visibleIdentity } from '../clients/visibility.mjs';
import { document, uuid, KINDS, FINANCE_ACTIONS } from './validation.mjs';
import { publicRecord } from './mapping.mjs';

const schemas = [
  `CREATE TABLE IF NOT EXISTS platform_finance_connections (
    id CHAR(36) NOT NULL PRIMARY KEY, name VARCHAR(120) NOT NULL, issuer_document VARCHAR(14) NOT NULL,
    issuer_name VARCHAR(160) NULL, credentials_encrypted TEXT NOT NULL, credential_version CHAR(36) NOT NULL,
    tested_version CHAR(36) NULL, tested_at DATETIME(3) NULL, active TINYINT(1) NOT NULL DEFAULT 1,
    allow_writes TINYINT(1) NOT NULL DEFAULT 0, created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_finance_mappings (
    client_id CHAR(36) NOT NULL PRIMARY KEY, connection_id CHAR(36) NOT NULL, customer_code BIGINT UNSIGNED NOT NULL,
    document VARCHAR(14) NOT NULL, customer_name VARCHAR(160) NOT NULL, revision CHAR(36) NOT NULL,
    verified_at DATETIME(3) NOT NULL, sync_state LONGTEXT NOT NULL,
    UNIQUE KEY uq_finance_customer (connection_id,customer_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_finance_records (
    id CHAR(36) NOT NULL PRIMARY KEY, client_id CHAR(36) NOT NULL, connection_id CHAR(36) NOT NULL,
    mapping_revision CHAR(36) NOT NULL, kind VARCHAR(20) NOT NULL, external_id VARCHAR(32) NOT NULL,
    customer_code BIGINT UNSIGNED NOT NULL, document VARCHAR(14) NOT NULL, issuer_document VARCHAR(14) NOT NULL,
    data_json LONGTEXT NOT NULL, active TINYINT(1) NOT NULL DEFAULT 1, observed_at DATETIME(3) NOT NULL, sync_cycle CHAR(36) NULL,
    UNIQUE KEY uq_finance_record (connection_id,kind,external_id),
    KEY idx_finance_client (client_id,mapping_revision,kind,active,observed_at,id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_finance_operations (
    id CHAR(36) NOT NULL PRIMARY KEY, client_id CHAR(36) NOT NULL, connection_id CHAR(36) NOT NULL,
    mapping_revision CHAR(36) NOT NULL, credential_version CHAR(36) NOT NULL, actor_id CHAR(36) NOT NULL, actor_name VARCHAR(160) NOT NULL,
    idempotency_key CHAR(36) NOT NULL, fingerprint CHAR(64) NOT NULL, action VARCHAR(64) NOT NULL,
    kind VARCHAR(20) NOT NULL, record_id CHAR(36) NULL, external_id VARCHAR(32) NULL,
    integration_code VARCHAR(60) NOT NULL, resource_key VARCHAR(140) NOT NULL,
    status VARCHAR(16) NOT NULL, dispatched TINYINT(1) NOT NULL DEFAULT 0,
    request_json LONGTEXT NOT NULL, result_json LONGTEXT NULL, error_code VARCHAR(80) NULL,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,
    UNIQUE KEY uq_finance_idempotency (client_id,idempotency_key), KEY idx_finance_operation (client_id,created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_finance_locks (
    connection_id CHAR(36) NOT NULL, resource_key VARCHAR(140) NOT NULL, operation_id CHAR(36) NOT NULL,
    PRIMARY KEY(connection_id,resource_key), UNIQUE KEY uq_finance_operation_lock (operation_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];
const parse = (value, fallback = {}) => { try { return typeof value === 'string' ? JSON.parse(value) : value ?? fallback; } catch { return fallback; } };
const iso = value => !value ? null : value instanceof Date ? value.toISOString() : new Date(String(value).replace(' ', 'T') + (/Z$/.test(String(value)) ? '' : 'Z')).toISOString();
const forbidden = () => new ApiError(403, 'FINANCE_FORBIDDEN', 'Você não tem permissão para esta operação financeira.');
const missing = () => new ApiError(404, 'FINANCE_NOT_FOUND', 'Registro financeiro não encontrado.');
const changed = () => new ApiError(409, 'FINANCE_SCOPE_CHANGED', 'O vínculo ou a conexão da empresa mudou. Atualize o painel antes de continuar.');
const fold = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const connectionRow = row => row ? ({ id: row.id, name: row.name, issuerDocument: row.issuer_document, issuerName: row.issuer_name,
  credentialsEncrypted: row.credentials_encrypted, credentialVersion: row.credential_version, testedVersion: row.tested_version,
  testedAt: iso(row.tested_at), active: Boolean(Number(row.active)), allowWrites: Boolean(Number(row.allow_writes)),
  mode: Number(row.allow_writes) ? 'enabled' : 'read_only', hasCredentials: Boolean(row.credentials_encrypted) }) : null;
export const publicConnection = value => { if (!value) return null; const { credentialsEncrypted, testedVersion, ...rest } = value; return rest; };
const mappingRow = row => row ? ({ clientId: row.client_id, connectionId: row.connection_id, customerCode: Number(row.customer_code),
  document: row.document, customerName: row.customer_name, revision: row.revision, verifiedAt: iso(row.verified_at), sync: parse(row.sync_state) }) : null;
const recordRow = row => row ? ({ id: row.id, clientId: row.client_id, connectionId: row.connection_id, mappingRevision: row.mapping_revision,
  kind: row.kind, externalId: row.external_id, customerCode: Number(row.customer_code), document: row.document,
  issuerDocument: row.issuer_document, data: parse(row.data_json), observedAt: iso(row.observed_at) }) : null;
const operationRow = row => row ? ({ id: row.id, clientId: row.client_id, connectionId: row.connection_id, mappingRevision: row.mapping_revision,
  credentialVersion: row.credential_version, actorId: row.actor_id, actorName: row.actor_name, idempotencyKey: row.idempotency_key, fingerprint: row.fingerprint,
  action: row.action, kind: row.kind, recordId: row.record_id, externalId: row.external_id, integrationCode: row.integration_code,
  resourceKey: row.resource_key, status: row.status, dispatched: Boolean(Number(row.dispatched)), request: parse(row.request_json),
  result: parse(row.result_json, null), errorCode: row.error_code, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }) : null;
export const publicOperation = value => ({ id: value.id, action: value.action, kind: value.kind, recordId: value.recordId,
  status: value.status, errorCode: value.errorCode || null, accepted: value.result?.accepted === true, actorName: value.actorName || null,
  reason: typeof value.request?.reason === 'string' ? value.request.reason.slice(0, 500) : null,
  createdAt: value.createdAt, updatedAt: value.updatedAt });
export function canonical(value) { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])); return value; }
export const fingerprintOf = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

export function createFinanceStore(options) { return new FinanceStore(options); }
export class FinanceStore {
  constructor({ platformStore, clients, clock = () => new Date() }) { this.platform = platformStore; this.pool = platformStore.pool; this.clients = clients; this.clock = clock; }
  async initialize() { for (const schema of schemas) await this.pool.query(schema); }
  async actor(executor, input, action = 'financeRead', master = false) {
    if (!input?._id) throw forbidden();
    const [[row]] = await executor.execute(`SELECT id,name,role,active,company_cnpjs,company_access_mode,module_grants
      FROM platform_users WHERE id=? LOCK IN SHARE MODE`, [input._id]);
    if (!row) throw forbidden();
    const user = { _id: row.id, name: row.name || 'Equipe Maximum', role: row.role, active: Boolean(Number(row.active)), companyCnpjs: parse(row.company_cnpjs, []),
      companyAccessMode: row.company_access_mode || 'selected', moduleGrants: parse(row.module_grants) };
    if (!user.active || (master && user.role !== 'admin') || !canPerform(user, 'financeiro', 'financeRead') || !canPerform(user, 'financeiro', action)) throw forbidden();
    return user;
  }
  async scope(executor, clientId, { user, action = 'financeRead', authorize, portal = false, allowUnmapped = false, mappingOnly = false } = {}) {
    uuid(clientId);
    const client = await this.clients.find(executor, clientId, true, true);
    if (!client || !client.active) throw missing();
    if (portal) {
      if (!client.modules?.includes('financeiro')) throw forbidden();
      if (authorize) await authorize(executor, client);
      if (client.type !== 'pj' && allowUnmapped) return { client, document: null, mapping: null, connection: null, actor: null, eligible: false };
    }
    if (client.type !== 'pj') throw missing();
    let doc; try { doc = document(client.document || client.cnpj); } catch { throw missing(); }
    let actor = null;
    if (!portal) {
      actor = await this.actor(executor, user, action);
      await assertVisibilityMember(executor, client.id, actor._id);
      if (actor.role !== 'admin' && actor.companyAccessMode !== 'all' && !actor.companyCnpjs.includes(doc)) throw missing();
    }
    const [[raw]] = await executor.execute('SELECT * FROM platform_finance_mappings WHERE client_id=? LOCK IN SHARE MODE', [clientId]);
    const mapping = mappingRow(raw);
    if (mappingOnly && !portal) return { client, document: doc, mapping, connection: null, actor };
    if (!mapping) { if (allowUnmapped) return { client, document: doc, mapping: null, connection: null, actor }; throw new ApiError(409, 'FINANCE_UNMAPPED', 'Vincule esta empresa a um cliente da Omie.'); }
    if (mapping.document !== doc) throw changed();
    const connection = await this.connection(executor, mapping.connectionId);
    if (!connection?.active || connection.testedVersion !== connection.credentialVersion) throw new ApiError(409, 'FINANCE_CONNECTION_INACTIVE', 'A conexão Omie precisa estar ativa e testada.');
    return { client, document: doc, mapping, connection, actor, customerCode: mapping.customerCode, issuerDocument: connection.issuerDocument };
  }
  checkSame(expected, current) {
    if (expected.mapping?.revision !== current.mapping?.revision || expected.connection?.credentialVersion !== current.connection?.credentialVersion
      || expected.connection?.id !== current.connection?.id || expected.document !== current.document) throw changed();
  }
  async context(clientId, options) { return this.platform.transaction(db => this.scope(db, clientId, options)); }
  async permissions(user) { return this.platform.transaction(async db => { const actor = await this.actor(db, user); return Object.fromEntries(FINANCE_ACTIONS.map(action => [action, canPerform(actor, 'financeiro', action) && (action !== 'financeConnectionsManage' || actor.role === 'admin')])); }); }
  async listClients(user, { page = 1, search = '' } = {}) {
    return this.platform.transaction(async db => {
      const actor = await hydrateCompanyVisibility(db, await this.actor(db, user));
      const [all] = await db.execute(`SELECT c.id,c.name,c.cnpj AS document,'pj' AS type,c.active,
        JSON_UNQUOTE(JSON_EXTRACT(p.detail_json,'$.code')) AS code FROM platform_companies c
        LEFT JOIN platform_client_profiles p ON p.fiscal_cnpj=c.cnpj
        UNION ALL SELECT id,COALESCE(legal_name,trade_name,nickname),document_number,client_type,active,
        JSON_UNQUOTE(JSON_EXTRACT(detail_json,'$.code')) FROM platform_client_profiles WHERE fiscal_cnpj IS NULL`);
      const eligible = all.filter(client => Number(client.active) === 1 && client.type === 'pj' && (actor.role === 'admin' || actor.companyAccessMode === 'all' || actor.companyCnpjs.includes(client.document || client.cnpj)))
        .filter(client => visibleIdentity(actor, client.id))
        .filter(client => !search || fold([client.name, client.code, client.document].join(' ')).includes(fold(search)))
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR') || a.id.localeCompare(b.id));
      return { items: eligible.slice((page - 1) * 50, page * 50).map(({ id, name, document, code }) => ({ id, name, document, code })), page, pageSize: 50, hasMore: eligible.length > page * 50 };
    });
  }
  async connection(db, id) { const [[row]] = await db.execute('SELECT * FROM platform_finance_connections WHERE id=? LOCK IN SHARE MODE', [uuid(id)]); return connectionRow(row); }
  async connectionFor(user, id) { return this.platform.transaction(async db => { await this.actor(db, user, 'financeConnectionsManage', true); const value = await this.connection(db, id); if (!value) throw missing(); return value; }); }
  async listConnections(user) { return this.platform.transaction(async db => { await this.actor(db, user, 'financeConnectionsManage', true); const [rows] = await db.execute('SELECT * FROM platform_finance_connections ORDER BY name,id'); return rows.map(connectionRow).map(publicConnection); }); }
  async saveConnection(user, input, { id = randomUUID(), cipher, create = false } = {}) {
    return this.platform.transaction(async db => {
      const actor = await this.actor(db, user, 'financeConnectionsManage', true);
      const [[priorRow]] = await db.execute('SELECT * FROM platform_finance_connections WHERE id=? FOR UPDATE', [id]);
      const prior = connectionRow(priorRow);
      if (!create && !prior) throw missing();
      if (create && prior) throw changed();
      const credentialsChanged = Object.hasOwn(input, 'appKey') || (input.issuerDocument && input.issuerDocument !== prior?.issuerDocument);
      const version = credentialsChanged || !prior ? randomUUID() : prior.credentialVersion;
      const envelope = Object.hasOwn(input, 'appKey') ? cipher.encrypt(input, id) : prior?.credentialsEncrypted;
      if (!envelope) throw new ApiError(400, 'FINANCE_INVALID_INPUT', 'Informe as credenciais da conexão.');
      if (input.allowWrites === true && (!prior?.testedAt || version !== prior.testedVersion)) throw new ApiError(409, 'FINANCE_CONNECTION_UNTESTED', 'Salve e teste as credenciais antes de liberar operações.');
      const allowWrites = credentialsChanged ? false : input.allowWrites ?? prior?.allowWrites ?? false;
      const now = this.clock();
      await db.execute(`INSERT INTO platform_finance_connections
        (id,name,issuer_document,issuer_name,credentials_encrypted,credential_version,tested_version,tested_at,active,allow_writes,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE name=VALUES(name),issuer_document=VALUES(issuer_document),
        issuer_name=VALUES(issuer_name),credentials_encrypted=VALUES(credentials_encrypted),credential_version=VALUES(credential_version),
        tested_version=VALUES(tested_version),tested_at=VALUES(tested_at),active=VALUES(active),allow_writes=VALUES(allow_writes),updated_at=VALUES(updated_at)`,
      [id, input.name ?? prior.name, input.issuerDocument ?? prior.issuerDocument, credentialsChanged ? null : prior?.issuerName ?? null,
        envelope, version, credentialsChanged ? null : prior?.testedVersion ?? null, credentialsChanged ? null : priorRow?.tested_at ?? null,
        Number(input.active ?? prior?.active ?? true), Number(allowWrites), now, now]);
      await this.platform.insertAudit(db, create ? 'finance.connection.create' : 'finance.connection.update', actor._id, id,
        { fields: Object.keys(input).filter(key => !['appKey', 'appSecret'].includes(key)), credentialsChanged, allowWrites });
      return publicConnection(await this.connection(db, id));
    });
  }
  async markConnectionTested(user, expected, company) {
    return this.platform.transaction(async db => {
      const actor = await this.actor(db, user, 'financeConnectionsManage', true), current = await this.connection(db, expected.id);
      if (!current || current.credentialVersion !== expected.credentialVersion || current.issuerDocument !== company.document) throw changed();
      await db.execute('UPDATE platform_finance_connections SET tested_version=?,tested_at=?,issuer_name=?,updated_at=? WHERE id=?',
        [current.credentialVersion, this.clock(), company.name, this.clock(), current.id]);
      await this.platform.insertAudit(db, 'finance.connection.test', actor._id, current.id, { verified: true });
      return publicConnection(await this.connection(db, current.id));
    });
  }
  async saveMapping(user, clientId, expectedConnection, customer) {
    return this.platform.transaction(async db => {
      const ctx = await this.scope(db, clientId, { user, action: 'financeConnectionsManage', mappingOnly: true });
      if (ctx.actor.role !== 'admin') throw forbidden();
      const current = await this.connection(db, expectedConnection.id);
      if (!current?.active || current.credentialVersion !== expectedConnection.credentialVersion || current.testedVersion !== current.credentialVersion) throw changed();
      if (ctx.document !== customer.document) throw new ApiError(409, 'FINANCE_COMPANY_MISMATCH', 'O CNPJ do cliente Omie deve ser igual ao CNPJ desta empresa.');
      const [[pending]] = await db.execute("SELECT id FROM platform_finance_operations WHERE client_id=? AND status IN ('pending','unknown') LIMIT 1 FOR UPDATE", [clientId]);
      if (pending) throw new ApiError(409, 'FINANCE_OPERATION_PENDING', 'Concilie a operação financeira pendente antes de mudar o vínculo.');
      const same = ctx.mapping?.connectionId === current.id && ctx.mapping?.customerCode === customer.code;
      const revision = same ? ctx.mapping.revision : randomUUID();
      try {
        const values = [current.id, customer.code, customer.document, customer.name, revision, this.clock(), JSON.stringify(same ? ctx.mapping.sync : {})];
        if (ctx.mapping) await db.execute(`UPDATE platform_finance_mappings SET connection_id=?,customer_code=?,document=?,customer_name=?,revision=?,verified_at=?,sync_state=? WHERE client_id=?`, [...values, clientId]);
        else await db.execute(`INSERT INTO platform_finance_mappings (connection_id,customer_code,document,customer_name,revision,verified_at,sync_state,client_id) VALUES (?,?,?,?,?,?,?,?)`, [...values, clientId]);
      }
      catch (error) { if (error.code === 'ER_DUP_ENTRY') throw new ApiError(409, 'FINANCE_CUSTOMER_ALREADY_LINKED', 'Este cliente Omie já está vinculado a outra empresa.'); throw error; }
      await this.platform.insertAudit(db, 'finance.mapping.update', ctx.actor._id, clientId, { connectionId: current.id, customerCode: customer.code });
      const [[row]] = await db.execute('SELECT * FROM platform_finance_mappings WHERE client_id=?', [clientId]); return mappingRow(row);
    });
  }
  async rowsInScope(db, ctx, kind, { page = 1, pageSize = 50 } = {}) {
    if (!KINDS.includes(kind) || !Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw missing();
    if (!ctx.mapping) return { items: [], page, pageSize, hasMore: false };
    const [rows] = await db.execute(`SELECT * FROM platform_finance_records WHERE client_id=? AND connection_id=? AND mapping_revision=?
      AND document=? AND customer_code=? AND issuer_document=? AND kind=? AND active=1 ORDER BY observed_at DESC,id LIMIT ? OFFSET ?`,
    [ctx.client.id, ctx.connection.id, ctx.mapping.revision, ctx.document, ctx.customerCode, ctx.issuerDocument, kind, pageSize + 1, (page - 1) * pageSize]);
    return { items: rows.slice(0, pageSize).map(recordRow), page, pageSize, hasMore: rows.length > pageSize };
  }
  async recordInScope(db, ctx, kind, id) {
    const [[row]] = await db.execute(`SELECT * FROM platform_finance_records WHERE id=? AND client_id=? AND connection_id=? AND mapping_revision=?
      AND document=? AND customer_code=? AND issuer_document=? AND kind=? AND active=1 LOCK IN SHARE MODE`,
    [uuid(id), ctx.client.id, ctx.connection.id, ctx.mapping.revision, ctx.document, ctx.customerCode, ctx.issuerDocument, kind]);
    if (!row) throw missing(); return recordRow(row);
  }
  async listRecords(clientId, kind, options, pagination) { return this.platform.transaction(async db => { const ctx = await this.scope(db, clientId, { ...options, allowUnmapped: true }); return { ctx, ...await this.rowsInScope(db, ctx, kind, pagination) }; }); }
  async getRecord(clientId, kind, id, options) { return this.platform.transaction(async db => { const ctx = await this.scope(db, clientId, options); return { ctx, record: await this.recordInScope(db, ctx, kind, id) }; }); }
  async snapshot(clientId, options, pagination) {
    return this.platform.transaction(async db => {
      const ctx = await this.scope(db, clientId, { ...options, allowUnmapped: true });
      const lists = {};
      for (const kind of KINDS) lists[kind] = await this.rowsInScope(db, ctx, kind, pagination);
      let summary = { openCount: 0, openAmountCents: 0, overdueCount: 0, overdueAmountCents: 0, paidCount: 0, nfseCount: 0 };
      if (ctx.mapping) {
        const [rows] = await db.execute(`SELECT kind,JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.status')) AS status,
          JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.dueDate')) AS due_date,
          COUNT(*) AS n,SUM(CAST(JSON_UNQUOTE(JSON_EXTRACT(data_json,'$.amountCents')) AS UNSIGNED)) AS amount
          FROM platform_finance_records WHERE client_id=? AND connection_id=? AND mapping_revision=? AND document=?
          AND customer_code=? AND issuer_document=? AND active=1 GROUP BY kind,status,due_date`,
        [clientId, ctx.connection.id, ctx.mapping.revision, ctx.document, ctx.customerCode, ctx.issuerDocument]);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(this.clock());
        for (const row of rows) {
          const n = Number(row.n) || 0, amount = Number(row.amount) || 0;
          if (row.kind === 'nfse') summary.nfseCount += n;
          if (row.kind !== 'receivables') continue;
          if (row.status === 'pago') summary.paidCount += n;
          if (row.status === 'aberto') { summary.openCount += n; summary.openAmountCents += amount;
            if (row.due_date && /^20\d\d-\d\d-\d\d$/.test(row.due_date) && row.due_date < today) { summary.overdueCount += n; summary.overdueAmountCents += amount; } }
        }
      }
      return { ctx, lists, summary };
    });
  }
  async refreshRecord(expected, options, record) {
    return this.platform.transaction(async db => { const current = await this.scope(db, expected.client.id, options); this.checkSame(expected, current); return this.upsertRecord(db, current, record); });
  }
  async upsertRecord(db, ctx, record, since = null, cycleId = null) {
    if (record.document !== ctx.document || record.customerCode !== ctx.customerCode || record.issuerDocument !== ctx.issuerDocument || !KINDS.includes(record.kind)) throw changed();
    if (since) {
      const [[existing]] = await db.execute('SELECT * FROM platform_finance_records WHERE connection_id=? AND kind=? AND external_id=? FOR UPDATE', [ctx.connection.id, record.kind, record.externalId]);
      if (existing && existing.client_id === ctx.client.id && existing.mapping_revision === ctx.mapping.revision && new Date(iso(existing.observed_at)) > since) {
        if (cycleId) await db.execute('UPDATE platform_finance_records SET sync_cycle=? WHERE id=?', [cycleId, existing.id]);
        return recordRow(existing);
      }
    }
    await db.execute(`INSERT INTO platform_finance_records
      (id,client_id,connection_id,mapping_revision,kind,external_id,customer_code,document,issuer_document,data_json,active,observed_at,sync_cycle)
      VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?) ON DUPLICATE KEY UPDATE client_id=VALUES(client_id),mapping_revision=VALUES(mapping_revision),
      customer_code=VALUES(customer_code),document=VALUES(document),issuer_document=VALUES(issuer_document),data_json=VALUES(data_json),active=1,observed_at=VALUES(observed_at),sync_cycle=COALESCE(VALUES(sync_cycle),sync_cycle)`,
    [randomUUID(), ctx.client.id, ctx.connection.id, ctx.mapping.revision, record.kind, record.externalId, ctx.customerCode, ctx.document, ctx.issuerDocument, JSON.stringify(record.data), this.clock(), cycleId]);
    const [[row]] = await db.execute('SELECT * FROM platform_finance_records WHERE connection_id=? AND kind=? AND external_id=?', [ctx.connection.id, record.kind, record.externalId]); return recordRow(row);
  }
  async beginSync(expected, user) {
    return this.platform.transaction(async db => {
      const ctx = await this.scope(db, expected.client.id, { user, action: 'financeSync' }); this.checkSame(expected, ctx);
      const previous = ctx.mapping.sync, now = this.clock();
      if (previous.lease && new Date(previous.lease.expiresAt) > now) throw new ApiError(409, 'FINANCE_SYNC_RUNNING', 'Uma sincronização desta empresa já está em andamento. Aguarde para continuar.');
      const continuing = previous.partial === true && previous.cycleId && previous.cursors;
      const cycleId = continuing ? previous.cycleId : randomUUID(), cycleStartedAt = continuing ? previous.cycleStartedAt : now.toISOString();
      const cursors = continuing ? previous.cursors : Object.fromEntries(KINDS.map(kind => [kind, { page: 1, complete: false }]));
      const lease = { token: randomUUID(), expiresAt: new Date(now.getTime() + 180_000).toISOString() };
      const sync = { ...previous, cycleId, cycleStartedAt, cursors, lease, partial: true };
      await db.execute('UPDATE platform_finance_mappings SET sync_state=? WHERE client_id=? AND revision=?', [JSON.stringify(sync), ctx.client.id, ctx.mapping.revision]);
      return { ...ctx, mapping: { ...ctx.mapping, sync } };
    });
  }
  async saveSync(expected, options, result) {
    return this.platform.transaction(async db => {
      const ctx = await this.scope(db, expected.client.id, options); this.checkSame(expected, ctx);
      if (!result.leaseToken || ctx.mapping.sync.lease?.token !== result.leaseToken) throw new ApiError(409, 'FINANCE_SYNC_REPLACED', 'Esta consulta foi substituída por uma sincronização mais recente.');
      const cursors = { ...ctx.mapping.sync.cursors }, cycleId = ctx.mapping.sync.cycleId;
      for (const kind of KINDS) {
        const batch = result[kind]; if (!batch) continue;
        for (const record of batch.items) await this.upsertRecord(db, ctx, record, result.startedAt, cycleId);
        cursors[kind] = { page: batch.nextPage, complete: batch.complete };
        if (batch.complete) await db.execute(`UPDATE platform_finance_records SET active=0 WHERE client_id=? AND mapping_revision=? AND kind=?
          AND (sync_cycle IS NULL OR sync_cycle<>?) AND observed_at<=?`, [ctx.client.id, ctx.mapping.revision, kind, cycleId, new Date(ctx.mapping.sync.cycleStartedAt)]);
      }
      const partial = KINDS.some(kind => !cursors[kind]?.complete), now = this.clock().toISOString();
      const sync = { ...ctx.mapping.sync, cursors, lease: null, lastAttemptAt: now, partial, lastError: result.errorCode || null,
        lastSyncAt: partial ? ctx.mapping.sync.lastSyncAt ?? null : now };
      await db.execute('UPDATE platform_finance_mappings SET sync_state=? WHERE client_id=? AND revision=?', [JSON.stringify(sync), ctx.client.id, ctx.mapping.revision]);
      await this.platform.insertAudit(db, 'finance.sync', ctx.actor?._id ?? null, ctx.client.id,
        { partial, errorCode: result.errorCode || null, counts: Object.fromEntries(KINDS.map(k => [k, result[k]?.items?.length ?? 0])) });
      return sync;
    });
  }
  async beginOperation(expected, user, { action, kind, recordId = null, externalId = null, resourceKey, input, idempotencyKey }) {
    return this.platform.transaction(async db => {
      const ctx = await this.scope(db, expected.client.id, { user, action }); this.checkSame(expected, ctx);
      if (!ctx.connection.allowWrites) throw new ApiError(409, 'FINANCE_READ_ONLY', 'Esta conexão está em modo de consulta. Um administrador deve liberar as operações.');
      const fingerprint = fingerprintOf({ action, kind, recordId, input });
      const [[prior]] = await db.execute('SELECT * FROM platform_finance_operations WHERE client_id=? AND idempotency_key=? FOR UPDATE', [ctx.client.id, uuid(idempotencyKey)]);
      if (prior) {
        const operation = operationRow(prior);
        if (operation.fingerprint !== fingerprint || operation.actorId !== ctx.actor._id) throw new ApiError(409, 'FINANCE_IDEMPOTENCY_CONFLICT', 'A identificação desta operação já foi usada para outra solicitação.');
        return { operation, replay: true, ctx };
      }
      if (action === 'financeNfseIssue') {
        const [[issued]] = await db.execute("SELECT id FROM platform_finance_operations WHERE connection_id=? AND external_id=? AND action='financeNfseIssue' AND status='succeeded' LIMIT 1", [ctx.connection.id, externalId]);
        if (issued) throw new ApiError(409, 'FINANCE_ALREADY_ISSUED', 'Esta ordem de serviço já teve um faturamento aceito. Consulte o resultado da emissão.');
      }
      const id = randomUUID(), now = this.clock(), integrationCode = 'MAX-' + id;
      try { await db.execute('INSERT INTO platform_finance_locks(connection_id,resource_key,operation_id) VALUES (?,?,?)', [ctx.connection.id, resourceKey, id]); }
      catch (error) { if (error.code === 'ER_DUP_ENTRY') throw new ApiError(409, 'FINANCE_OPERATION_PENDING', 'Este registro possui uma operação pendente. Consulte e concilie antes de emitir outra solicitação.'); throw error; }
      await db.execute(`INSERT INTO platform_finance_operations
        (id,client_id,connection_id,mapping_revision,credential_version,actor_id,actor_name,idempotency_key,fingerprint,action,kind,record_id,external_id,integration_code,resource_key,status,request_json,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?)`,
      [id, ctx.client.id, ctx.connection.id, ctx.mapping.revision, ctx.connection.credentialVersion, ctx.actor._id, ctx.actor.name, idempotencyKey, fingerprint,
        action, kind, recordId, externalId, integrationCode, resourceKey, JSON.stringify(input), now, now]);
      await this.platform.insertAudit(db, 'finance.operation.requested', ctx.actor._id, ctx.client.id, { operationId: id, action, kind, recordId });
      const [[row]] = await db.execute('SELECT * FROM platform_finance_operations WHERE id=?', [id]); return { operation: operationRow(row), replay: false, ctx };
    });
  }
  async markDispatched(expected, user, operation) {
    return this.platform.transaction(async db => {
      const ctx = await this.scope(db, expected.client.id, { user, action: operation.action }); this.checkSame(expected, ctx);
      if (!ctx.connection.allowWrites) throw new ApiError(409, 'FINANCE_READ_ONLY', 'A conexão voltou ao modo de consulta.');
      const [[row]] = await db.execute('SELECT status,dispatched FROM platform_finance_operations WHERE id=? FOR UPDATE', [operation.id]);
      if (!row || row.status !== 'pending' || Number(row.dispatched)) throw new ApiError(409, 'FINANCE_OPERATION_PENDING', 'Esta operação já foi encaminhada para conferência.');
      await db.execute('UPDATE platform_finance_operations SET dispatched=1,updated_at=? WHERE id=?', [this.clock(), operation.id]);
    });
  }
  async finishOperation(operation, { status, errorCode = null, result = null, record = null, expectedDispatched } = {}) {
    return this.platform.transaction(async db => {
      const [[raw]] = await db.execute('SELECT * FROM platform_finance_operations WHERE id=? FOR UPDATE', [operation.id]);
      if (!raw) throw missing();
      if (!['pending', 'unknown'].includes(raw.status)) return operationRow(raw);
      if (expectedDispatched !== undefined && Boolean(Number(raw.dispatched)) !== expectedDispatched) return operationRow(raw);
      let saved = null;
      // Outcome/audit must survive revocation after dispatch. No result is returned to the caller without a new scope check.
      if (record) {
        const [[mapping]] = await db.execute('SELECT * FROM platform_finance_mappings WHERE client_id=?', [raw.client_id]);
        const connection = await this.connection(db, raw.connection_id);
        if (mapping?.revision === raw.mapping_revision && connection?.credentialVersion === raw.credential_version) {
          saved = await this.upsertRecord(db, { client: { id: raw.client_id }, connection, mapping: mappingRow(mapping),
            document: mapping.document, customerCode: Number(mapping.customer_code), issuerDocument: connection.issuerDocument }, record);
        }
      }
      const safeResult = result ? { ...result } : {};
      if (saved) safeResult.item = publicRecord(saved);
      await db.execute('UPDATE platform_finance_operations SET status=?,result_json=?,error_code=?,record_id=COALESCE(?,record_id),external_id=COALESCE(?,external_id),updated_at=? WHERE id=?',
        [status, JSON.stringify(safeResult), errorCode, saved?.id ?? null, record?.externalId ?? null, this.clock(), operation.id]);
      if (status !== 'unknown') await db.execute('DELETE FROM platform_finance_locks WHERE operation_id=?', [operation.id]);
      await this.platform.insertAudit(db, 'finance.operation.' + status, raw.actor_id, raw.client_id,
        { operationId: raw.id, action: raw.action, kind: raw.kind, recordId: saved?.id ?? raw.record_id, errorCode });
      const [[row]] = await db.execute('SELECT * FROM platform_finance_operations WHERE id=?', [operation.id]); return operationRow(row);
    });
  }
  async operations(clientId, user, page = 1) { return this.platform.transaction(async db => { await this.scope(db, clientId, { user }); const [rows] = await db.execute('SELECT * FROM platform_finance_operations WHERE client_id=? ORDER BY created_at DESC,id LIMIT 51 OFFSET ?', [clientId, (page - 1) * 50]); return { items: rows.slice(0, 50).map(operationRow).map(publicOperation), page, pageSize: 50, hasMore: rows.length > 50 }; }); }
  async operation(clientId, id, user) { return this.platform.transaction(async db => { const ctx = await this.scope(db, clientId, { user }); const [[row]] = await db.execute('SELECT * FROM platform_finance_operations WHERE client_id=? AND id=?', [clientId, uuid(id)]); if (!row) throw missing(); const operation = operationRow(row); if (operation.mappingRevision !== ctx.mapping.revision || operation.connectionId !== ctx.connection.id) throw changed(); return { ctx, operation }; }); }
}

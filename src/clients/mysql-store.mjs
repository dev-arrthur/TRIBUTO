import { assertClientVisible, assertVisibilityMember, visibilitySchemas, visibleIdentity } from './visibility.mjs';
import { randomUUID } from 'node:crypto';
import { lockAgentAssignment } from '../api/agent-scope.mjs';
import { ApiError, CONSULTATION_CATEGORIES, sha256 } from '../api/validation.mjs';
import { listDirectory, responsibilitySchema } from './directory-admin.mjs';
import { s3dSchema } from './s3d-import.mjs';
import { clientFields, clientGroupNames, normalizeGobSchedule } from './profile-fields.mjs';

const clientSchema = 'CREATE TABLE IF NOT EXISTS platform_client_profiles (' +
  'id CHAR(36) NOT NULL PRIMARY KEY, client_type ENUM(\'pj\', \'pf\', \'caepf\') NOT NULL, document_number VARCHAR(18) NOT NULL, ' +
  'fiscal_cnpj CHAR(14) NULL, nickname VARCHAR(120) NOT NULL, trade_name VARCHAR(160) NULL, legal_name VARCHAR(160) NULL, ' +
  'state_code CHAR(2) NOT NULL, detail_json LONGTEXT NOT NULL, active TINYINT(1) NOT NULL, created_at DATETIME(3) NOT NULL, ' +
  'updated_at DATETIME(3) NOT NULL, UNIQUE KEY uniq_client_document (document_number), UNIQUE KEY uniq_client_fiscal_cnpj (fiscal_cnpj)' +
  ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const documentKey = /^(?:\d{3}\.\d{3}\.\d{3}\/\d{3}-\d{2}|[0-9]{11}|[A-Z0-9]{12}[0-9]{2})$/;
const numericCnpj = /^\d{14}$/;
const baseProfileColumns = 'profile.id AS profile_id, profile.nickname, profile.trade_name, profile.legal_name, profile.state_code, JSON_UNQUOTE(JSON_EXTRACT(profile.detail_json, \'$.code\')) AS client_code' +
  ", JSON_EXTRACT(profile.detail_json,'$.groupNames') AS client_group_names, JSON_UNQUOTE(JSON_EXTRACT(profile.detail_json,'$.groupName')) AS client_group";
const linkedColumns = "company.id, 'pj' AS client_type, company.cnpj AS document_number, company.cnpj AS fiscal_cnpj, " +
  'company.name AS client_name, company.active, company.created_at, ' + baseProfileColumns;
const separateColumns = 'profile.id, profile.client_type, profile.document_number, profile.fiscal_cnpj, ' +
  'COALESCE(profile.legal_name, profile.trade_name, profile.nickname) AS client_name, profile.active, profile.created_at, ' + baseProfileColumns;
const linkedTables = 'FROM platform_companies company LEFT JOIN platform_client_profiles profile ON profile.fiscal_cnpj = company.cnpj';
const separateTable = 'FROM platform_client_profiles profile WHERE profile.fiscal_cnpj IS NULL';
const inactiveSchedule = Object.freeze({ period: 'disabled', time: null });

function isoDate(date) {
  if (date instanceof Date) return date.toISOString();
  return date ? date.replace(' ', 'T') + 'Z' : null;
}

function detailsOf(row) {
  return row.detail_json ? JSON.parse(row.detail_json) : {};
}

function clientSummary(row) {
  const { profile_id: profileId, client_name: name, fiscal_cnpj: cnpj, trade_name: tradeName, nickname } = row;
  // Old company edits still define the legal name and status of a linked record.
  const rawGroups = typeof row.client_group_names === 'string' ? JSON.parse(row.client_group_names) : row.client_group_names;
  const groupNames = clientGroupNames([row.client_group === 'null' ? null : row.client_group, ...(Array.isArray(rawGroups) ? rawGroups : [])]);
  const dataName = row.legal_name || tradeName || nickname;
  const legalName = cnpj && name !== dataName ? name : row.legal_name ?? null;
  return {
    id: row.id, type: row.client_type, document: row.document_number, cnpj: cnpj ?? null, fiscalEligible: Boolean(cnpj),
    code: row.client_code === 'null' ? null : row.client_code ?? null, name, nickname: nickname ?? name, tradeName: tradeName ?? null, legalName, state: row.state_code || null, groupNames, groupName:groupNames[0] ?? null,
    active: Number(row.active) === 1, createdAt: isoDate(row.created_at), profileComplete: Boolean(profileId),
  };
}

function clientDetail(row) {
  const details = detailsOf(row);
  return {
    ...clientSummary(row),
    s3dImported: details.s3dImported === true, street: details.street ?? null, streetNumber: details.streetNumber ?? null,
    complement: details.complement ?? null, postalCode: details.postalCode ?? null, district: details.district ?? null,
    city: details.city ?? null, nire: details.nire ?? null, phones: details.phones ?? [], website: details.website ?? null,
    registrationExempt: details.registrationExempt ?? null, taxRegime: details.taxRegime ?? null, cnae: details.cnae ?? null,
    stateRegistrations: details.stateRegistrations ?? [], municipalRegistrations: details.municipalRegistrations ?? [],
    contacts: details.contacts ?? [], modules: details.modules ?? [],
    consumerSchedule: details.consumerSchedule ?? inactiveSchedule, invoiceSchedule: details.invoiceSchedule ?? inactiveSchedule,
    serviceInvoiceSchedule: details.serviceInvoiceSchedule ?? inactiveSchedule,
    gobSchedule: normalizeGobSchedule(details.gobSchedule),
    notesProvider: details.notesProvider === 'questor' ? 'questor' : 'legacy',
  };
}

function valuesForProfile(id, data, now, createdAt) {
  const { type, document, nickname, tradeName, legalName, state, active, ...details } = data;
  return [id, type, document, numericCnpj.test(document) ? document : null, nickname, tradeName, legalName, state || '',
    JSON.stringify(details), Number(active), createdAt, now];
}

function duplicateDocument(error) {
  if (error.code === 'ER_DUP_ENTRY') throw new ApiError(409, 'CLIENT_EXISTS', 'Já existe um cliente com este documento.');
  throw error;
}

export class ClientMySqlStore {
  constructor(platformStore) {
    this.platformStore = platformStore;
    this.pool = platformStore.pool;
  }

  async initialize() {
    await this.pool.query(clientSchema);
    await this.pool.query(s3dSchema);
    for (const schema of visibilitySchemas) await this.pool.query(schema);
    await this.pool.query(responsibilitySchema);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS platform_client_collected_consultations (
      company_cnpj CHAR(14) NOT NULL, category VARCHAR(24) NOT NULL,
      provider_name VARCHAR(160) NOT NULL, observed_at DATETIME(3) NOT NULL, received_at DATETIME(3) NOT NULL,
      agent_id VARCHAR(64) NOT NULL, digest CHAR(64) NOT NULL, items_json LONGTEXT NOT NULL,
      PRIMARY KEY (company_cnpj,category)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS platform_client_followups (
      id CHAR(36) CHARACTER SET ascii PRIMARY KEY, client_id CHAR(36) CHARACTER SET ascii NOT NULL,
      category VARCHAR(24) NOT NULL, title VARCHAR(160) NOT NULL, note TEXT NOT NULL, due_date DATE NULL,
      status VARCHAR(16) NOT NULL, created_at DATETIME(3) NOT NULL,
      KEY idx_client_followups (client_id, category, created_at, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    // CAEPF stores its own punctuation so a 14-digit CNPJ can never resolve to a person's account.
    const [[column]] = await this.pool.execute(`SELECT CHARACTER_MAXIMUM_LENGTH AS capacity FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_client_profiles' AND COLUMN_NAME = 'document_number'`);
    if (Number(column?.capacity) === 14) {
      await this.pool.query(`ALTER TABLE platform_client_profiles MODIFY client_type ENUM('pj','pf','caepf') NOT NULL,
        MODIFY document_number VARCHAR(18) NOT NULL`);
    }
    await this.pool.query(`CREATE TABLE IF NOT EXISTS platform_client_groups (
      name VARCHAR(120) NOT NULL PRIMARY KEY
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS platform_client_legacy_modules (
      client_id CHAR(36) PRIMARY KEY, modules_json TEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }

  assertVisible(id, user, connection) {
    return assertClientVisible(this, id, user, connection);
  }

  async isRestricted(id) {
    const [[row]] = await this.pool.execute('SELECT 1 FROM platform_client_restrictions WHERE client_id=?', [id]);
    return Boolean(row);
  }

  async list(user) {
    const [rows] = await this.pool.execute(
      'SELECT ' + linkedColumns + ' ' + linkedTables + ' UNION ALL SELECT ' + separateColumns + ' ' + separateTable + ' ORDER BY client_name, id',
    );
    return rows.filter(row => visibleIdentity(user, row.id)).map(clientSummary);
  }

  async shareTargets({ id, query, allowedCnpjs, standalone = allowedCnpjs === null ? 'all' : 'none',
    responsibleUserId, hiddenCompanyIds = [], limit, offset }) {
    const params = [];
    let records = "SELECT company.id, company.name, company.cnpj, profile.nickname, profile.trade_name, company.cnpj AS document, 'pj' AS client_type FROM platform_companies company LEFT JOIN platform_client_profiles profile ON profile.fiscal_cnpj=company.cnpj";
    if (standalone !== 'none' || responsibleUserId) {
      records += ' UNION ALL SELECT id, COALESCE(legal_name,trade_name,nickname), NULL, nickname, trade_name, document_number, client_type FROM platform_client_profiles WHERE fiscal_cnpj IS NULL';
    }
    const scope = [];
    if (allowedCnpjs === null) scope.push('cnpj IS NOT NULL');
    else if (allowedCnpjs.length) {
      scope.push('cnpj IN (' + allowedCnpjs.map(() => '?').join(',') + ')');
      params.push(...allowedCnpjs);
    }
    if (standalone === 'all') scope.push('cnpj IS NULL');
    if (standalone === 'pj') scope.push("(cnpj IS NULL AND client_type='pj')");
    if (responsibleUserId) {
      scope.push('EXISTS (SELECT 1 FROM platform_client_responsibles a WHERE a.client_id=searchable.id AND a.user_id=?)');
      params.push(responsibleUserId);
    }
    if (!scope.length) return [];
    const filters = ['(' + scope.join(' OR ') + ')'];
    if (hiddenCompanyIds.length) {
      filters.push('id NOT IN (' + hiddenCompanyIds.map(() => '?').join(',') + ')');
      params.push(...hiddenCompanyIds);
    }
    if (id) {
      filters.push('id = ?');
      params.push(id);
    }
    if (query) {
      filters.push("(LOCATE(?,name)>0 OR LOCATE(?,nickname)>0 OR LOCATE(?,trade_name)>0 OR LOCATE(?,document)>0)");
      params.push(query, query, query, query.replace(/[.\s/-]/g, '') || query);
    }
    const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
    return this.platformStore.rows('SELECT id,name,cnpj FROM (' + records + ') AS searchable' + where +
      ' ORDER BY name,id LIMIT ? OFFSET ?', [...params, limit, offset]);
  }

  async commitConsultation(agentId, snapshot, { requireRegisteredAgent = false } = {}) {
    const { companyCnpj, category, source, collectedAt, items } = snapshot;
    const digest = sha256(JSON.stringify(snapshot));
    return this.platformStore.transaction(async connection => {
      // The company row exists even before the first snapshot and serializes concurrent writers.
      const [[company]] = await connection.execute('SELECT active FROM platform_companies WHERE cnpj=? FOR UPDATE', [companyCnpj]);
      if (requireRegisteredAgent) {
        const jobSource = Object.keys(CONSULTATION_CATEGORIES).find(key => CONSULTATION_CATEGORIES[key] === category);
        await lockAgentAssignment(connection, agentId, companyCnpj, jobSource);
      }
      if (!company || !Number(company.active)) throw new ApiError(403, 'COMPANY_INACTIVE', 'A coleta exige uma empresa ativa.');
      const [[prior]] = await connection.execute(`SELECT observed_at,digest FROM platform_client_collected_consultations
        WHERE company_cnpj=? AND category=? FOR UPDATE`, [companyCnpj, category]);
      if (prior) {
        const last = new Date(isoDate(prior.observed_at)).getTime();
        const current = Date.parse(collectedAt);
        if (current < last) return { result: 'superseded', digest };
        if (current === last) {
          if (prior.digest !== digest) throw new ApiError(409, 'CONSULTATION_CONFLICT', 'A fonte alterou a consulta sem atualizar a data de observação.');
          return { result: 'unchanged', digest };
        }
      }
      await connection.execute(`INSERT INTO platform_client_collected_consultations
        (company_cnpj,category,provider_name,observed_at,received_at,agent_id,digest,items_json) VALUES (?,?,?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE provider_name=VALUES(provider_name),observed_at=VALUES(observed_at),
        received_at=VALUES(received_at),agent_id=VALUES(agent_id),digest=VALUES(digest),items_json=VALUES(items_json)`,
      [companyCnpj, category, source, new Date(collectedAt), new Date(), agentId, digest, JSON.stringify(items)]);
      if (this.agentMonitor) await this.agentMonitor.recordConsultation(connection, agentId, digest, snapshot);
      return { result: 'stored', digest };
    });
  }

  async listCollectedConsultations(cnpj, category, page) {
    const [[row]] = await this.pool.execute(`SELECT provider_name,observed_at,received_at,items_json
      FROM platform_client_collected_consultations WHERE company_cnpj=? AND category=?`, [cnpj, category]);
    if (!row) return { items: [], coverage: null, hasMore: false, page };
    const items = JSON.parse(row.items_json);
    const size = 50;
    return { items: items.slice((page - 1) * size, page * size).map(item => ({ ...item, source: row.provider_name })),
      coverage: { available: true, collectedAt: isoDate(row.observed_at), receivedAt: isoDate(row.received_at), source: row.provider_name },
      page, hasMore: items.length > page * size };
  }

  async listFollowups(clientId, category, page) {
    const [rows] = await this.pool.execute(`SELECT id, title, note, DATE_FORMAT(due_date, '%Y-%m-%d') AS due, status
      FROM platform_client_followups WHERE client_id=? AND category=?
      ORDER BY created_at DESC, id DESC LIMIT 26 OFFSET ${(page - 1) * 25}`, [clientId, category]);
    return { items: rows.slice(0, 25), hasMore: rows.length > 25, page };
  }

  async hasLegacyFollowups(clientId, category) {
    const row = await this.platformStore.one('SELECT 1 AS present FROM platform_client_followups WHERE client_id=? AND category=? LIMIT 1', [clientId, category]);
    return !!row;
  }

  documentCoverage(cnpj, source) {
    return this.platformStore.getCompanyDocumentCoverage(cnpj, source);
  }

  async listGroups(user) {
    const [catalog, records] = await Promise.all([
      this.platformStore.rows('SELECT name FROM platform_client_groups ORDER BY name'),
      user?.role === 'admin' ? this.list(user) : listDirectory(this,user),
    ]);
    return clientGroupNames([...catalog.map(row=>row.name),...records.flatMap(client=>client.groupNames)])
      .sort((left,right)=>left.localeCompare(right,'pt-BR'));
  }

  async saveGroups(groups, actorId, user) {
    await this.platformStore.transaction(async connection => {
      await connection.execute('INSERT INTO platform_client_groups (name) VALUES ' +
        groups.map(() => '(?)').join(',') + ' ON DUPLICATE KEY UPDATE name = VALUES(name)', groups);
      await this.platformStore.insertAudit(connection, 'client.groups.import', actorId, 'client-groups', { count: groups.length });
    });
    return this.listGroups(user);
  }

  listPortalDocuments(cnpj, source, page, limit) {
    return this.platformStore.listFiscalDocuments([cnpj], cnpj, page, limit, { source });
  }

  async get(key, executor = this.pool) {
    if (typeof key !== 'string') return null;
    const identifier = key.trim();
    if (uuid.test(identifier)) {
      return this.find(executor, identifier.toLowerCase(), true);
    }
    const document = identifier.toUpperCase();
    return documentKey.test(document) ? this.find(executor, document) : null;
  }

  async find(executor, key, byId = false, lock = false) {
    const locking = lock ? ' FOR UPDATE' : '';
    if (byId || numericCnpj.test(key)) {
      const field = byId ? 'company.id' : 'company.cnpj';
      const [[linked]] = await executor.execute(
        'SELECT ' + linkedColumns + ', profile.detail_json ' + linkedTables + ' WHERE ' + field + ' = ? LIMIT 1' + locking, [key],
      );
      if (linked) {
        const client = clientDetail(linked);
        if (!client.profileComplete) {
          const [[grant]] = await executor.execute('SELECT modules_json FROM platform_client_legacy_modules WHERE client_id = ?', [client.id]);
          if (grant) client.modules = JSON.parse(grant.modules_json);
        }
        return client;
      }
      if (!byId) return null;
    }
    const field = byId ? 'profile.id' : 'profile.document_number';
    const [[standalone]] = await executor.execute(
      'SELECT ' + separateColumns + ', profile.detail_json ' + separateTable + ' AND ' + field + ' = ? LIMIT 1' + locking, [key],
    );
    return standalone ? clientDetail(standalone) : null;
  }

  async updatePortalModules(id, modules, actorId, verifyScope = connection => assertVisibilityMember(connection, id, actorId)) {
    return this.platformStore.transaction(async connection => {
      const client = await this.find(connection, id, true, true);
      if (!client) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
      await verifyScope(connection, client);
      if (client.profileComplete) {
        const [[profile]] = await connection.execute('SELECT detail_json FROM platform_client_profiles WHERE id=? FOR UPDATE', [client.id]);
        const details = detailsOf(profile);
        await connection.execute('UPDATE platform_client_profiles SET detail_json=?, updated_at=? WHERE id=?',
          [JSON.stringify({ ...details, modules }), new Date(), client.id]);
      } else {
        await connection.execute(`INSERT INTO platform_client_legacy_modules (client_id,modules_json) VALUES (?,?)
          ON DUPLICATE KEY UPDATE modules_json=VALUES(modules_json)`, [client.id, JSON.stringify(modules)]);
      }
      await this.platformStore.insertAudit(connection, 'client.app.modules', actorId, client.id, { modules });
    });
  }

  async create(fields, actorId, { id = randomUUID(), afterWrite } = {}) {
    const data = clientFields(fields);
    const now = new Date();
    return this.platformStore.transaction(async connection => {
      try {
        // A classic CNPJ remains visible to Fiscal, carteiras and the old /companies API.
        if (numericCnpj.test(data.document)) {
          await connection.execute(
            'INSERT INTO platform_companies (cnpj, id, name, active, created_at) VALUES (?, ?, ?, ?, ?)',
            [data.document, id, data.legalName || data.tradeName || data.nickname, Number(data.active), now],
          );
        }
        await connection.execute(
          'INSERT INTO platform_client_profiles (id, client_type, document_number, fiscal_cnpj, nickname, trade_name, legal_name, state_code, detail_json, active, created_at, updated_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', valuesForProfile(id, data, now, now),
        );
      } catch (error) {
        duplicateDocument(error);
      }
      const client = await this.find(connection, data.document);
      await afterWrite?.(connection, client);
      await this.platformStore.insertAudit(connection, 'client.create', actorId, id);
      return client;
    });
  }

  async update(key, fields, actorId, { afterWrite, expectedGroupNames } = {}) {
    // Resolve UUID to the indexed record key before acquiring the write lock.
    const target = await this.get(key);
    if (!target) return null;
    return this.platformStore.transaction(async connection => {
      const previous = await this.find(connection, target.document, false, true);
      if (!previous || previous.id !== target.id) return null;
      await assertVisibilityMember(connection, previous.id, actorId);
      if ((fields.type !== undefined && fields.type !== previous.type) || (fields.document !== undefined && fields.document !== previous.document)) {
        throw new ApiError(409, 'CLIENT_DOCUMENT_FIXED', 'O tipo e o documento do cliente são fixos após o cadastro.');
      }
      if (expectedGroupNames !== undefined && JSON.stringify(expectedGroupNames) !== JSON.stringify(previous.groupNames)) {
        throw new ApiError(409, 'STALE_CLIENT_GROUPS', 'Os grupos desta empresa mudaram. Reabra a ficha antes de salvar.');
      }
      const { modules: storedModules, ...profile } = previous;
      const merged = {...profile, ...fields};
      if (!Object.hasOwn(fields,'groupNames') && Object.hasOwn(fields,'groupName')) {
        merged.groupNames = clientGroupNames([fields.groupName,...(profile.groupNames || []).slice(1)]);
      }
      const data = clientFields(merged, { keepMissing: {
        state: !previous.state && !Object.hasOwn(fields,'state'),
        contacts: !previous.contacts?.length && !Object.hasOwn(fields,'contacts'),
      }});
      if (previous.s3dImported) data.s3dImported = true;
      // A profile-only PATCH leaves the client's existing selections intact.
      if (!Object.hasOwn(fields, 'modules')) data.modules = storedModules;
      const now = new Date();
      if (previous.cnpj) {
        await connection.execute('UPDATE platform_companies SET name = ?, active = ? WHERE cnpj = ?', [
          data.legalName || data.tradeName || data.nickname, Number(data.active), previous.cnpj,
        ]);
      }
      await connection.execute(
        'INSERT INTO platform_client_profiles (id, client_type, document_number, fiscal_cnpj, nickname, trade_name, legal_name, state_code, detail_json, active, created_at, updated_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE ' +
        'nickname = VALUES(nickname), trade_name = VALUES(trade_name), legal_name = VALUES(legal_name), state_code = VALUES(state_code), ' +
        'detail_json = VALUES(detail_json), active = VALUES(active), updated_at = VALUES(updated_at)',
        valuesForProfile(previous.id, data, now, new Date(previous.createdAt)),
      );
      const client = await this.find(connection, target.document);
      await afterWrite?.(connection, client, previous);
      await this.platformStore.insertAudit(connection, 'client.update', actorId, previous.id, { fields: Object.keys(fields) });
      return client;
    });
  }

  async setActive(id, active, actorId, revokeAccess, verifyScope) {
    return this.platformStore.transaction(async connection => {
      const current = await this.find(connection, id, true, true);
      if (!current) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
      if (verifyScope) await verifyScope(connection, current);
      else await assertVisibilityMember(connection, id, actorId);
      if (current.active !== active) {
        // Legacy PJ records need no completed profile or newly generated profile fields.
        if (current.cnpj) await connection.execute('UPDATE platform_companies SET active=? WHERE id=?', [Number(active), id]);
        await connection.execute('UPDATE platform_client_profiles SET active=?, updated_at=UTC_TIMESTAMP(3) WHERE id=? OR fiscal_cnpj=?', [Number(active), id, current.cnpj]);
        if (!active) await revokeAccess(connection, current.id, actorId);
        await this.platformStore.insertAudit(connection, active ? 'client.reactivate' : 'client.deactivate', actorId, current.id);
      }
      return { id: current.id, active };
    });
  }

  async collectionSchedules(documents) {
    const cnpjs = [...new Set(documents.filter(value => typeof value === 'string' && numericCnpj.test(value)))];
    if (!cnpjs.length) return new Map();
    const [rows] = await this.pool.execute(
      'SELECT company.id, company.cnpj, company.active, profile.detail_json FROM platform_companies company ' +
      'LEFT JOIN platform_client_profiles profile ON company.cnpj = profile.fiscal_cnpj WHERE (profile.id IS NOT NULL OR company.active=0) AND company.cnpj IN (' + cnpjs.map(() => '?').join(', ') + ')', cnpjs,
    );
    return new Map(rows.map(row => {
      const details = detailsOf(row);
      return [row.cnpj, { id: row.id, document: row.cnpj, cnpj: row.cnpj, active: Number(row.active) === 1, consumerSchedule: details.consumerSchedule ?? inactiveSchedule, invoiceSchedule: details.invoiceSchedule ?? inactiveSchedule,
        serviceInvoiceSchedule: details.serviceInvoiceSchedule ?? inactiveSchedule, gobSchedule: normalizeGobSchedule(details.gobSchedule),
        notesProvider: details.notesProvider === 'questor' ? 'questor' : 'legacy' }];
    }));
  }
}

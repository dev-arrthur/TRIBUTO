import { CTE_PARTIES } from '../api/cte-parties.mjs';
import { lockedAgentProfile } from '../api/agent-scope.mjs';
import { isZenProfile } from '../integrations/agent-profiles.mjs';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { assertVisibilityMember, hydrateCompanyVisibility } from '../clients/visibility.mjs';
import { completedTenureYears } from './employment.mjs';
import { attachNameBadges } from '../maxhub/badges.mjs';
import { MODULES, canPerform, companyScope, hasAllCompanyAccess } from './policy.mjs';
import { writeTaskFiles } from '../marketing/task-files.mjs';
import { MarketingMetricsMySqlStore } from '../marketing/metrics-mysql.mjs';
import { PUBLICATION_DETAIL_FIELDS } from '../marketing/publication-fields.mjs';

// All dates are UTC. Configure the mysql2 pool with timezone: 'Z'.
const json = (value) => JSON.stringify(value);
const parse = (value, fallback) => {
  try { return typeof value === 'string' ? JSON.parse(value) : value ?? fallback; }
  catch { return fallback; }
};
const bool = (value) => Boolean(value);
const sqlDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  // mysql2 dateStrings yields DATETIME values in the database UTC timezone.
  return String(value).replace(' ', 'T') + 'Z';
};
const sqlMoney = (value) => value === null || value === undefined ? null : String(value);
const userConflict = (code) => Object.assign(new Error(code), { code });

function duplicateKey(error, key) {
  if (error?.code !== 'ER_DUP_ENTRY') return false;
  const keyName = /['`]([^'`]+)['`]$/.exec(error.sqlMessage || error.message)?.[1];
  return keyName?.split('.').at(-1) === key;
}

function user(row) {
  if (!row) return null;
  return {
    _id: row.id, name: row.name, username: row.username ?? null, email: row.email,
    admissionDate: row.admission_date ?? null, tenureYears: completedTenureYears(row.admission_date),
    passwordHash: row.password_hash, role: row.role, active: bool(row.active),
    accessPending: row.access_pending === undefined
      ? !row.password_hash || !(row.email || row.username)
      : Number(row.access_pending) === 1,
    companyAccessMode: row.company_access_mode === 'all' ? 'all' : 'selected',
    companyCnpjs: parse(row.company_cnpjs, []), moduleGrants: parse(row.module_grants, {}), resourceGrants: parse(row.resource_grants, {}),
    createdAt: sqlDate(row.created_at), updatedAt: sqlDate(row.updated_at), passwordChangedAt: sqlDate(row.password_changed_at)
  };
}

const USER_ACCOUNT = `FROM platform_users u
  LEFT JOIN platform_user_profiles p ON p.user_id = u.id
  LEFT JOIN platform_user_employment employment ON employment.user_id = u.id
  LEFT JOIN platform_user_resource_grants rg ON rg.user_id = u.id`;
function company(row) {
  if (!row) return null;
  return { _id: row.id, cnpj: row.cnpj, name: row.name, active: bool(row.active), createdAt: sqlDate(row.created_at) };
}
function agent(row) {
  if (!row) return null;
  return { _id: row.id, name: row.name, active: bool(row.active), tokenSha256: row.token_sha256, assignments: parse(row.assignments, []), createdAt: sqlDate(row.created_at), revokedAt: sqlDate(row.revoked_at) };
}
function workItem(row) {
  if (!row) return null;
  return {
    _id: row.id, module: row.module, companyCnpj: row.company_cnpj || null,
    title: row.title, description: row.description, status: row.status,
    dueAt: row.due_at, assigneeId: row.assignee_id, createdBy: row.created_by,
    createdAt: sqlDate(row.created_at), updatedAt: sqlDate(row.updated_at),
    ...taskDetails(parse(row.details_json, {})), completedAt: sqlDate(row.completed_at)
  };
}

const WORK_ITEM_SELECT = `SELECT task.*, details.details_json, details.completed_at
  FROM platform_work_items task LEFT JOIN platform_marketing_task_details details ON details.work_item_id = task.id`;
const TASK_DETAIL_FIELDS = ['memberIds', 'mentionIds', 'attachments', 'prospectName', 'priority', 'tags', 'checklist', 'campaign', 'referenceUrl', 'socialChannel', 'desiredReach', 'estimatedReach', 'views', 'likes', 'postComments', 'shares', 'saves', 'profileVisits', 'reposts', ...PUBLICATION_DETAIL_FIELDS];

const publicationJson = field => `NULLIF(JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(details.details_json), details.details_json, NULL), '$.${field}')), 'null')`;
const PUBLICATION_AT = publicationJson('scheduledAt');
const PUBLICATION_STATUS = `COALESCE(${publicationJson('publicationStatus')}, 'planned')`;
const PUBLICATION_PENDING = `task.status IN ('open', 'in_progress') AND ${PUBLICATION_STATUS} <> 'published'`;
const PUBLICATION_FROM = 'FROM platform_work_items task LEFT JOIN platform_marketing_task_details details ON details.work_item_id = task.id';

function publicationScope({ companyCnpjs, companyCnpj }, { channel, status, search, now, view, from, to } = {}, params) {
  const clauses = ["task.module = 'marketing'", "task.status NOT IN ('archived', 'deleted')"];
  clauses.push(workItemCompanyScope(companyCnpjs, params));
  if (companyCnpj) { clauses.push('task.company_cnpj = ?'); params.push(companyCnpj); }
  if (channel) { clauses.push(`${publicationJson('socialChannel')} = ?`); params.push(channel); }
  if (search) {
    clauses.push(`LOCATE(LOWER(?), LOWER(CONCAT_WS(' ', task.title, task.description, ${publicationJson('campaign')}, ${publicationJson('postCaption')}))) > 0`);
    params.push(search);
  }
  if (status === 'pending') clauses.push(`(${PUBLICATION_PENDING})`);
  else if (status === 'overdue') { clauses.push(`(${PUBLICATION_PENDING}) AND ${PUBLICATION_AT} < ?`); params.push(now); }
  else if (status) { clauses.push(`${PUBLICATION_STATUS} = ?`); params.push(status); }
  if (view === 'unscheduled') clauses.push(`(${PUBLICATION_PENDING}) AND (${PUBLICATION_AT} IS NULL OR ${PUBLICATION_AT} = '')`);
  else if (view === 'overdue') { clauses.push(`(${PUBLICATION_PENDING}) AND ${PUBLICATION_AT} < ?`); params.push(now); }
  if (from) { clauses.push(`${PUBLICATION_AT} >= ?`); params.push(from); }
  if (to) { clauses.push(`${PUBLICATION_AT} < ?`); params.push(to); }
  return clauses.join(' AND ');
}

function taskComment(row, authorNameBadges) {
  return { id: String(row.id), text: row.comment_text, authorId: row.author_id, authorName: row.author_name,
    authorNameBadges, createdAt: sqlDate(row.created_at) };
}

function taskDetails(item) {
  return Object.fromEntries(TASK_DETAIL_FIELDS.filter(key => item[key] !== undefined).map(key => [key, item[key]]));
}

async function saveTaskDetails(connection, task, completedAt, previous = {}) {
  const details = json({ ...previous, ...taskDetails(task) });
  await connection.execute(`INSERT INTO platform_marketing_task_details (work_item_id, details_json, completed_at)
    VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE details_json = ?, completed_at = ?`,
  [task._id, details, completedAt, details, completedAt]);
}

function scope(column, allowed, parameters) {
  if (allowed === null) return '1=1';
  if (!allowed.length) return '1=0';
  parameters.push(...allowed);
  return `${column} IN (${allowed.map(() => '?').join(',')})`;
}

function workItemCompanyScope(allowed, parameters) {
  if (allowed === null) return '1=1';
  return `(${scope('company_cnpj', allowed, parameters)} OR company_cnpj = '')`;
}

function deadlineScope({ modules, companyCnpjs, companyCnpj }, params) {
  const sector = scope('task.module', modules, params);
  const companies = companyCnpj
    ? scope('task.company_cnpj', companyCnpjs === null || companyCnpjs.includes(companyCnpj) ? [companyCnpj] : [], params)
    : workItemCompanyScope(companyCnpjs, params);
  return `${sector} AND ${companies} AND task.status IN ('open', 'in_progress')`;
}

const TABLES = [
  `CREATE TABLE IF NOT EXISTS platform_setup (
    id VARCHAR(16) NOT NULL PRIMARY KEY, created_at DATETIME(3) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_users (
    id CHAR(36) NOT NULL PRIMARY KEY, name VARCHAR(100) NOT NULL,
    email VARCHAR(254) NULL, password_hash VARCHAR(255) NULL,
    role VARCHAR(10) NOT NULL, active TINYINT(1) NOT NULL,
    company_cnpjs LONGTEXT NOT NULL, company_access_mode ENUM('selected','all') NOT NULL DEFAULT 'selected',
    module_grants LONGTEXT NOT NULL,
    created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NULL,
    password_changed_at DATETIME(3) NULL,
    UNIQUE KEY uniq_platform_user_email (email)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_user_resource_grants (
    user_id CHAR(36) NOT NULL PRIMARY KEY, resource_grants LONGTEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES platform_users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_user_profiles (
    user_id CHAR(36) NOT NULL PRIMARY KEY,
    username VARCHAR(74) CHARACTER SET ascii COLLATE ascii_bin NULL,
    cpf CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NULL,
    profile_json LONGTEXT NOT NULL,
    UNIQUE KEY uniq_platform_profile_username (username),
    UNIQUE KEY uniq_platform_profile_cpf (cpf)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_user_employment (
    user_id CHAR(36) NOT NULL PRIMARY KEY,
    admission_date DATE NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_companies (
    cnpj CHAR(14) NOT NULL PRIMARY KEY, id CHAR(36) NOT NULL,
    name VARCHAR(160) NOT NULL, active TINYINT(1) NOT NULL,
    created_at DATETIME(3) NOT NULL, KEY idx_platform_company_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_sessions (
    id CHAR(64) NOT NULL PRIMARY KEY, user_id CHAR(36) NOT NULL,
    csrf_token VARCHAR(128) NOT NULL, expires_at DATETIME(3) NOT NULL,
    created_at DATETIME(3) NOT NULL,
    KEY idx_platform_session_user (user_id), KEY idx_platform_session_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_login_attempts (
    id CHAR(64) NOT NULL PRIMARY KEY, count INT NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    KEY idx_platform_login_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_agents (
    id CHAR(36) NOT NULL PRIMARY KEY, name VARCHAR(100) NOT NULL,
    active TINYINT(1) NOT NULL, token_sha256 CHAR(64) NOT NULL,
    assignments LONGTEXT NOT NULL, created_at DATETIME(3) NOT NULL,
    revoked_at DATETIME(3) NULL,
    UNIQUE KEY uniq_platform_agent_token (token_sha256),
    KEY idx_platform_agent_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_work_items (
    id CHAR(36) NOT NULL PRIMARY KEY, module VARCHAR(30) NOT NULL,
    company_cnpj CHAR(14) NOT NULL, title VARCHAR(200) NOT NULL,
    description TEXT NOT NULL, status VARCHAR(20) NOT NULL,
    due_at CHAR(10) NULL, assignee_id CHAR(36) NULL,
    created_by CHAR(36) NOT NULL, created_at DATETIME(3) NOT NULL,
    updated_at DATETIME(3) NOT NULL,
    KEY idx_platform_work_scope (module, company_cnpj, status, due_at),
    KEY idx_platform_work_updated (updated_at),
    KEY idx_platform_work_deadline (module, status, due_at, company_cnpj)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_marketing_task_details (
    work_item_id CHAR(36) NOT NULL PRIMARY KEY,
    details_json LONGTEXT NOT NULL,
    completed_at DATETIME(3) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_marketing_task_comments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, task_id CHAR(36) NOT NULL,
    author_id CHAR(36) NOT NULL, author_name VARCHAR(100) NOT NULL, request_id CHAR(36) NOT NULL,
    comment_text TEXT NOT NULL, created_at DATETIME(3) NOT NULL,
    UNIQUE KEY uq_task_comment_request (task_id, author_id, request_id),
    KEY idx_task_comments (task_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_marketing_task_file_parts (
    task_id CHAR(36) NOT NULL, file_id CHAR(36) NOT NULL, part_no SMALLINT UNSIGNED NOT NULL,
    content MEDIUMBLOB NOT NULL, PRIMARY KEY (task_id, file_id, part_no)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_audit (
    id CHAR(36) NOT NULL PRIMARY KEY, action VARCHAR(100) NOT NULL,
    actor_id CHAR(36) NOT NULL, subject VARCHAR(200) NOT NULL,
    detail_json LONGTEXT NOT NULL, at DATETIME(3) NOT NULL,
    KEY idx_platform_audit_at (at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
];

const OPTIONAL_ACCOUNT_COLUMNS = {
  platform_users: { email: 'VARCHAR(254)', password_hash: 'VARCHAR(255)' },
  platform_user_profiles: {
    username: 'VARCHAR(74) CHARACTER SET ascii COLLATE ascii_bin',
    cpf: 'CHAR(11) CHARACTER SET ascii COLLATE ascii_bin',
  },
};

export class PlatformMySqlStore {
  constructor(pool) {
    this.pool = pool;
    this.marketingMetrics = new MarketingMetricsMySqlStore(this);
  }

  async initialize() {
    for (const statement of TABLES) await this.pool.query(statement);
    await this.ensureCompanyAccessMode();
    const [indexes] = await this.pool.query("SHOW INDEX FROM platform_work_items WHERE Key_name = 'idx_platform_work_deadline'");
    if (!indexes.length) {
      try {
        await this.pool.query('CREATE INDEX idx_platform_work_deadline ON platform_work_items (module, status, due_at, company_cnpj)');
      } catch (error) {
        if (error.code !== 'ER_DUP_KEYNAME') throw error;
      }
    }
    await this.marketingMetrics.initialize();
    await this.allowOptionalAccountFields();
    await this.cleanupExpired();
  }

  async ensureCompanyAccessMode() {
    const column = await this.one(`SELECT COLUMN_NAME FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='platform_users' AND COLUMN_NAME='company_access_mode'`);
    if (!column) {
      try {
        await this.pool.query("ALTER TABLE platform_users ADD COLUMN company_access_mode ENUM('selected','all') NOT NULL DEFAULT 'selected'");
      } catch (error) {
        // Multiple servers can initialize the same existing database at the same time.
        if (error.code !== 'ER_DUP_FIELDNAME') throw error;
      }
    }
  }

  async allowOptionalAccountFields() {
    const tables = Object.keys(OPTIONAL_ACCOUNT_COLUMNS);
    const columns = await this.rows(`SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME IN (?, ?) AND IS_NULLABLE = 'NO'`, tables);
    const notNullable = new Set(columns.map(({ tableName, columnName }) => `${tableName}.${columnName}`));
    for (const [table, definitions] of Object.entries(OPTIONAL_ACCOUNT_COLUMNS)) {
      const changes = Object.entries(definitions).filter(([column]) => notNullable.has(`${table}.${column}`));
      if (changes.length) {
        // Existing UNIQUE indexes remain in place and allow multiple missing values.
        await this.pool.query(`ALTER TABLE ${table} ${changes.map(([name, type]) => `MODIFY COLUMN ${name} ${type} NULL`).join(', ')}`);
      }
    }
  }

  async cleanupExpired() {
    await this.pool.execute('DELETE FROM platform_sessions WHERE expires_at < UTC_TIMESTAMP(3)');
    await this.pool.execute('DELETE FROM platform_login_attempts WHERE expires_at < UTC_TIMESTAMP(3)');
  }

  async getStorageUsage() {
    const rows = await this.rows(`SELECT TABLE_NAME AS name,
      COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0) AS bytes
      FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0) DESC`);
    const tables = rows.map((row) => ({ name: row.name, bytes: Number(row.bytes) }));
    return { bytes: tables.reduce((total, row) => total + row.bytes, 0),
      tableCount: tables.length, tables, approximate: true, measuredAt: new Date().toISOString() };
  }

  async rows(sql, values = []) { const [rows] = await this.pool.execute(sql, values); return rows; }
  async one(sql, values = []) { return (await this.rows(sql, values))[0] ?? null; }
  async count(sql, values = []) { return Number((await this.one(sql, values)).n); }
  async transaction(fn) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await fn(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
  }
  async insertAudit(connection, action, actorId, subject, detail = {}) {
    await connection.execute('INSERT INTO platform_audit (id, action, actor_id, subject, detail_json, at) VALUES (?, ?, ?, ?, ?, ?)',
      [randomUUID(), action, actorId, subject, json(detail), new Date()]);
  }
  async audit(action, actorId, subject, detail = {}) {
    await this.insertAudit(this.pool, action, actorId, subject, detail);
  }
  async countUsers() { return this.count('SELECT COUNT(*) AS n FROM platform_users'); }
  async createFirstAdmin(record) {
    try {
      await this.transaction(async (connection) => {
        await connection.execute('INSERT INTO platform_setup (id, created_at) VALUES (?, ?)', ['initial', new Date()]);
        const [[row]] = await connection.execute('SELECT COUNT(*) AS n FROM platform_users');
        if (Number(row.n) !== 0) throw new Error('SETUP_COMPLETE');
        await this.insertUser(connection, record);
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY' || error.message === 'SETUP_COMPLETE') throw new Error('SETUP_COMPLETE');
      throw error;
    }
  }

  async insertUser(connection, record) {
    await connection.execute(`INSERT INTO platform_users
      (id, name, email, password_hash, role, active, company_cnpjs, module_grants, created_at, company_access_mode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [record._id, record.name, record.email ?? null, record.passwordHash ?? null, record.role, Number(record.active), json(record.companyCnpjs), json(record.moduleGrants), record.createdAt, record.companyAccessMode ?? 'selected']);
  }
  async findUserByEmail(email) {
    return user(await this.one(`SELECT u.*, p.username, employment.admission_date, rg.resource_grants
      ${USER_ACCOUNT} WHERE u.email = ?`, [email]));
  }
  async findUserByUsername(username) {
    return user(await this.one(`SELECT u.*, p.username, employment.admission_date, rg.resource_grants
      ${USER_ACCOUNT} WHERE p.username = ?`, [username]));
  }
  scopeUser(user) { return hydrateCompanyVisibility(this.pool, user); }

  async findUserById(id) {
    return user(await this.one(`SELECT u.*, p.username, employment.admission_date, rg.resource_grants
      ${USER_ACCOUNT} WHERE u.id = ?`, [id]));
  }
  async getUserProfile(id) {
    const row = await this.one(`SELECT p.cpf, p.profile_json, employment.admission_date ${USER_ACCOUNT} WHERE u.id = ?`, [id]);
    if (!row?.profile_json && !row?.admission_date) return null;
    return { ...parse(row.profile_json, {}), cpf: row.cpf, ...(row.admission_date ? { admissionDate: row.admission_date } : {}) };
  }
  attachNameBadges(people) { return attachNameBadges(this.pool, people); }

  async listUsers({ includeAvatars = false, includeNameBadges = false, companyCnpj = null } = {}) {
    const people = (await this.rows(`SELECT u.id, u.name, u.email, u.role, u.active, u.company_cnpjs, u.company_access_mode, u.module_grants,
      u.created_at, u.updated_at, u.password_changed_at, p.username, employment.admission_date, rg.resource_grants,
      ${includeAvatars ? 'profile.photo_mime IS NOT NULL AS has_avatar,' : ''}
      (COALESCE(u.password_hash, '') = '' OR (COALESCE(u.email, '') = '' AND COALESCE(p.username, '') = '')) AS access_pending
      ${USER_ACCOUNT} ${includeAvatars ? 'LEFT JOIN platform_maxhub_profiles profile ON profile.user_id = u.id' : ''}
      ${companyCnpj ? `WHERE EXISTS (SELECT 1 FROM platform_companies c WHERE c.cnpj=?
        AND NOT EXISTS (SELECT 1 FROM platform_client_restrictions r WHERE r.client_id=c.id AND NOT EXISTS (
          SELECT 1 FROM platform_client_visibility_members m WHERE m.client_id=r.client_id AND m.user_id=u.id)))` : ''}
      ORDER BY u.name`, companyCnpj ? [companyCnpj] : [])).map((row) => {
      const result = user(row);
      // The SQL above established this person's visibility for this single company.
      if (companyCnpj && result.companyAccessMode === 'all') result.visibleCompanyCnpjs = [companyCnpj];
      if (includeAvatars) result.hasAvatar = Boolean(Number(row.has_avatar));
      delete result.passwordHash;
      return result;
    });
    return includeNameBadges ? this.attachNameBadges(people) : people;
  }
  async createUser(record, actorId) {
    if (record.active && (!record.passwordHash || !(record.email || record.username))) throw userConflict('USER_ACCESS_PENDING');
    const { cpf, admissionDate, ...profile } = record.profile || {};
    for (let attempt = 1; attempt <= 999; attempt += 1) {
      const username = record.username ? (attempt === 1 ? record.username : `${record.username}${attempt}`) : null;
      try {
        await this.transaction(async (connection) => {
          await this.insertUser(connection, record);
          if (record.resourceGrants && Object.keys(record.resourceGrants).length) {
            await connection.execute('INSERT INTO platform_user_resource_grants (user_id,resource_grants) VALUES (?,?)',
              [record._id, json(record.resourceGrants)]);
          }
          if (record.profile || username) await connection.execute('INSERT INTO platform_user_profiles (user_id, username, cpf, profile_json) VALUES (?, ?, ?, ?)',
            [record._id, username, cpf ?? null, json(profile)]);
          if (admissionDate) {
            await connection.execute('INSERT INTO platform_user_employment (user_id, admission_date) VALUES (?, ?)', [record._id, admissionDate]);
          }
          await this.insertAudit(connection, 'user.create', actorId, record._id, { role: record.role });
        });
        return username;
      } catch (error) {
        if (duplicateKey(error, 'uniq_platform_user_email')) throw userConflict('DUPLICATE_USER_EMAIL');
        if (duplicateKey(error, 'uniq_platform_profile_cpf')) throw userConflict('DUPLICATE_USER_CPF');
        if (!username || !duplicateKey(error, 'uniq_platform_profile_username')) throw new Error('Falha ao gravar cadastro de usuário', { cause: error });
      }
    }
    throw userConflict('USERNAME_UNAVAILABLE');
  }
  async updateUser(id, changes, viewer, { expectedCompanyAccess } = {}) {
    const fields = { name: 'name', active: 'active', role: 'role', companyCnpjs: 'company_cnpjs', companyAccessMode: 'company_access_mode', moduleGrants: 'module_grants',
      email: 'email', passwordHash: 'password_hash' };
    try {
      return await this.transaction(async connection => {
        const [[row]] = await connection.execute(`SELECT u.*, p.username, employment.admission_date, rg.resource_grants
          ${USER_ACCOUNT} WHERE u.id = ? FOR UPDATE`, [id]);
        if (!row) return null;
        const previous = user(row);
        if (viewer && (changes.companyCnpjs || expectedCompanyAccess)) {
          const actor = await hydrateCompanyVisibility(connection, viewer);
          const hidden = new Set(actor.hiddenCompanyCnpjs);
          if (expectedCompanyAccess) {
            const visible = previous.companyCnpjs.filter(cnpj => !hidden.has(cnpj));
            const expected = new Set(expectedCompanyAccess.companyCnpjs);
            if (expectedCompanyAccess.companyAccessMode !== previous.companyAccessMode
              || expected.size !== visible.length || !visible.every(cnpj => expected.has(cnpj))) {
              throw new ApiError(409, 'STALE_COMPANY_ACCESS', 'O acesso às empresas foi alterado. Reabra o cadastro antes de salvar.');
            }
          }
          if (changes.companyCnpjs) {
            if (changes.companyCnpjs.some(cnpj => hidden.has(cnpj))) throw new ApiError(400, 'UNKNOWN_COMPANY', 'Empresa não cadastrada');
            // An administrator can only replace the visible part of another user's portfolio.
            changes = { ...changes, companyCnpjs: [...changes.companyCnpjs, ...previous.companyCnpjs.filter(cnpj => hidden.has(cnpj))] };
            if (changes.companyCnpjs.length > 1000) throw new ApiError(400, 'PORTFOLIO_LIMIT', 'A carteira deste usuário atingiu o limite de empresas');
          }
        }
        const entries = Object.entries(changes).filter(([key]) => Object.hasOwn(fields, key));
        const values = entries.map(([key, value]) => key === 'companyCnpjs' || key === 'moduleGrants' ? json(value) : key === 'active' ? Number(value) : value);
        const passwordChanged = Object.hasOwn(changes, 'passwordHash');
        if (passwordChanged || Object.hasOwn(changes, 'email')) {
          if (!previous.accessPending) throw userConflict('USER_ACCESS_ALREADY_READY');
          if (viewer) {
            const [[protectedAccess]] = await connection.execute(`SELECT 1 FROM platform_client_visibility_members target
              WHERE target.user_id=? AND NOT EXISTS (SELECT 1 FROM platform_client_visibility_members actor
                WHERE actor.client_id=target.client_id AND actor.user_id=?) LIMIT 1`, [id, viewer._id]);
            if (protectedAccess) throw new ApiError(403, 'USER_PROVISION_FORBIDDEN', 'Sem permissão para configurar o acesso deste participante.');
          }
        }

        const account = { ...previous, ...changes };
        account.accessPending = !account.passwordHash || !(account.email || account.username);
        if (account.active && account.accessPending) throw userConflict('USER_ACCESS_PENDING');

        if (Object.hasOwn(changes, 'resourceGrants')) {
          await connection.execute(`INSERT INTO platform_user_resource_grants (user_id,resource_grants) VALUES (?,?)
            ON DUPLICATE KEY UPDATE resource_grants=VALUES(resource_grants)`, [id, json(changes.resourceGrants)]);
        }
        const updatedAt = new Date();
        const assignments = [...entries.map(([key]) => `${fields[key]} = ?`), 'updated_at = ?'];
        const params = [...values, updatedAt];
        if (passwordChanged) {
          assignments.push('password_changed_at = ?');
          params.push(updatedAt);
        }
        await connection.execute(`UPDATE platform_users SET ${assignments.join(', ')} WHERE id = ?`, [...params, id]);
        if (passwordChanged) await connection.execute('DELETE FROM platform_sessions WHERE user_id = ?', [id]);
        if (Object.hasOwn(changes, 'admissionDate')) {
          if (changes.admissionDate === null) {
            await connection.execute('DELETE FROM platform_user_employment WHERE user_id = ?', [id]);
          } else {
            await connection.execute(`INSERT INTO platform_user_employment (user_id, admission_date) VALUES (?, ?)
              ON DUPLICATE KEY UPDATE admission_date = VALUES(admission_date)`, [id, changes.admissionDate]);
          }
          account.tenureYears = completedTenureYears(account.admissionDate);
        }
        return { ...account, updatedAt: updatedAt.toISOString(),
          ...(passwordChanged ? { passwordChangedAt: updatedAt.toISOString() } : {}) };
      });
    } catch (error) {
      if (duplicateKey(error, 'uniq_platform_user_email')) throw userConflict('DUPLICATE_USER_EMAIL');
      throw error;
    }
  }
  async changePassword(userId, hash, currentSessionHash) {
    await this.transaction(async (connection) => {
      await connection.execute('UPDATE platform_users SET password_hash = ?, password_changed_at = ? WHERE id = ?', [hash, new Date(), userId]);
      await connection.execute('DELETE FROM platform_sessions WHERE user_id = ? AND id <> ?', [userId, currentSessionHash]);
      await this.insertAudit(connection, 'auth.password.change', userId, userId);
    });
  }

  async createSession(record) {
    await this.pool.execute('INSERT INTO platform_sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [record._id, record.userId, record.csrfToken, record.expiresAt, record.createdAt]);
  }
  async findSession(hash) {
    const row = await this.one('SELECT * FROM platform_sessions WHERE id = ? AND expires_at > UTC_TIMESTAMP(3)', [hash]);
    return row ? { _id: row.id, userId: row.user_id, csrfToken: row.csrf_token, expiresAt: sqlDate(row.expires_at), createdAt: sqlDate(row.created_at) } : null;
  }
  async deleteSession(hash) { await this.pool.execute('DELETE FROM platform_sessions WHERE id = ?', [hash]); }
  async deleteOtherSessions(userId, currentHash) { await this.pool.execute('DELETE FROM platform_sessions WHERE user_id = ? AND id <> ?', [userId, currentHash]); }
  async deleteAllSessions(userId) { await this.pool.execute('DELETE FROM platform_sessions WHERE user_id = ?', [userId]); }
  async reserveLoginAttempt(key) {
    const expiry = new Date(Date.now() + 300_000);
    // The unique key makes increments atomic across simultaneous login attempts.
    await this.pool.execute(`INSERT INTO platform_login_attempts (id, count, expires_at) VALUES (?, 1, ?)
      ON DUPLICATE KEY UPDATE count = IF(expires_at > UTC_TIMESTAMP(3), count + 1, 1),
      expires_at = IF(expires_at > UTC_TIMESTAMP(3), expires_at, VALUES(expires_at))`, [key, expiry]);
    return Number((await this.one('SELECT count FROM platform_login_attempts WHERE id = ?', [key])).count);
  }
  async clearLoginFailures(key) { await this.pool.execute('DELETE FROM platform_login_attempts WHERE id = ?', [key]); }

  async companyRegistrationsByMonth(user) {
    if (!user?.active) return [];
    const args = [];
    let allowed = '1=1';
    if (!hasAllCompanyAccess(user)) {
      const portfolio = scope('companies.cnpj', companyScope(user), args);
      allowed = `(${portfolio} OR EXISTS (SELECT 1 FROM platform_client_responsibles a WHERE a.client_id=companies.id AND a.user_id=?))`;
      args.push(user._id);
    }
    args.push(user._id);
    return this.rows(`SELECT DATE_FORMAT(DATE_SUB(created_at, INTERVAL 3 HOUR), '%Y-%m') AS month,
      COUNT(*) AS registrations FROM (
        SELECT id,created_at,cnpj FROM platform_companies
        UNION ALL SELECT p.id,p.created_at,NULL AS cnpj FROM platform_client_profiles p
          WHERE p.client_type='pj' AND p.fiscal_cnpj IS NULL
      ) AS companies WHERE ${allowed} AND NOT EXISTS (SELECT 1 FROM platform_client_restrictions r WHERE r.client_id=companies.id
        AND NOT EXISTS (SELECT 1 FROM platform_client_visibility_members m WHERE m.client_id=r.client_id AND m.user_id=?))
      GROUP BY month ORDER BY month`, args);
  }
  async listCompanies(allowed = null) {
    const params = [];
    return (await this.rows(`SELECT * FROM platform_companies WHERE ${scope('cnpj', allowed, params)} ORDER BY name`, params)).map(company);
  }
  async getCompany(cnpj) { return company(await this.one('SELECT * FROM platform_companies WHERE cnpj = ?', [cnpj])); }
  async companyExists(cnpj) { return bool(await this.one('SELECT 1 FROM platform_companies WHERE cnpj = ? LIMIT 1', [cnpj])); }
  async createCompany(record, actorId) {
    await this.transaction(async (connection) => {
      await connection.execute('INSERT INTO platform_companies (cnpj, id, name, active, created_at) VALUES (?, ?, ?, ?, ?)',
        [record.cnpj, record._id, record.name, Number(record.active), record.createdAt]);
      await this.insertAudit(connection, 'company.create', actorId, record.cnpj);
    });
  }

  async updateCompany(cnpj, changes, actorId, { onDisabled } = {}) {
    return this.transaction(async connection => {
      const [[row]] = await connection.execute('SELECT * FROM platform_companies WHERE cnpj = ? FOR UPDATE', [cnpj]);
      if (!row) return null;
      await assertVisibilityMember(connection, row.id, actorId);
      const updated = { ...company(row), ...changes };
      await connection.execute('UPDATE platform_companies SET name = ?, active = ? WHERE cnpj = ?', [updated.name, Number(updated.active), cnpj]);
      if (Number(row.active) === 1 && !updated.active) await onDisabled?.(connection, updated._id);
      await this.insertAudit(connection, 'company.update', actorId, cnpj, { fields: Object.keys(changes) });
      return updated;
    });
  }

  async setCompanyAccess(cnpj, userId, hasAccess, actorId) {
    return this.transaction(async connection => {
      const [[targetCompany]] = await connection.execute('SELECT id FROM platform_companies WHERE cnpj=? FOR UPDATE', [cnpj]);
      if (!targetCompany) throw new ApiError(404, 'NOT_FOUND', 'Empresa não encontrada.');
      await assertVisibilityMember(connection, targetCompany.id, actorId);
      const [[row]] = await connection.execute('SELECT role, active, company_cnpjs, company_access_mode FROM platform_users WHERE id = ? FOR UPDATE', [userId]);
      if (!row) return 'not_found';
      if (row.role === 'admin') return 'admin';
      try {
        await assertVisibilityMember(connection, targetCompany.id, userId);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'CLIENT_NOT_FOUND') return 'restricted';
        throw error;
      }
      if (row.company_access_mode === 'all') return 'all';
      if (hasAccess && !row.active) return 'inactive';
      const portfolio = parse(row.company_cnpjs, []);
      if (portfolio.includes(cnpj) === hasAccess) return hasAccess;
      if (hasAccess && portfolio.length >= 1000) return 'limit';
      const updated = hasAccess ? [...portfolio, cnpj] : portfolio.filter(key => key !== cnpj);
      await connection.execute('UPDATE platform_users SET company_cnpjs = ?, updated_at = ? WHERE id = ?', [json(updated), new Date(), userId]);
      await this.insertAudit(connection, hasAccess ? 'company.access.grant' : 'company.access.revoke', actorId, cnpj, { userId });
      return hasAccess;
    });
  }

  async listWorkItems({ modules, companyCnpjs, module, companyCnpj, statuses, search, limit = 500, offset = 0 }) {
    const params = [];
    const clauses = [module ? 'module = ?' : scope('module', modules, params)];
    if (module) params.push(module);
    if (companyCnpj) {
      clauses.push('company_cnpj = ?'); params.push(companyCnpj);
      if (companyCnpjs !== null && !companyCnpjs.includes(companyCnpj)) return [];
    } else clauses.push(workItemCompanyScope(companyCnpjs, params));
    if (statuses) clauses.push(scope('task.status', statuses, params));
    clauses.push("task.status <> 'deleted'");
    if (search) {
      clauses.push('LOCATE(?, task.title) > 0');
      params.push(search);
    }
    return (await this.rows(`${WORK_ITEM_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, task.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset])).map(workItem);
  }
  async countWorkItemDeadlines(access, from, to) {
    const params = [];
    const filter = deadlineScope(access, params);
    const rows = await this.rows(`SELECT task.due_at, COUNT(*) AS n FROM platform_work_items task
      WHERE ${filter} AND task.due_at BETWEEN ? AND ?
      GROUP BY task.due_at ORDER BY task.due_at`, [...params, from, to]);
    return rows.filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.due_at)).map(row => ({ date: row.due_at, count: Number(row.n) }));
  }

  async listMarketingPublications(access, { limit = 31, offset = 0, ...filters } = {}) {
    const params = [];
    const filter = publicationScope(access, filters, params);
    const order = filters.view === 'unscheduled' ? 'task.updated_at DESC, task.id DESC' : `${PUBLICATION_AT} ASC, task.id ASC`;
    const rows = await this.rows(`${WORK_ITEM_SELECT} WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
    return rows.map(workItem);
  }

  async countMarketingUnscheduled(access, filters = {}) {
    const params = [];
    const filter = publicationScope(access, { ...filters, view: 'unscheduled' }, params);
    return this.count(`SELECT COUNT(*) AS n ${PUBLICATION_FROM} WHERE ${filter}`, params);
  }

  async countMarketingPublications(access, { days, ...filters }) {
    const params = [];
    const filter = publicationScope(access, filters, params);
    // Parameterized local-day boundaries avoid installing MySQL timezone tables
    // and keep the Brazilian local date correct during historic DST changes.
    const cases = days.map(() => `WHEN ${PUBLICATION_AT} >= ? AND ${PUBLICATION_AT} < ? THEN ?`).join(' ');
    const dayParams = days.flatMap(day => [day.from, day.to, day.date]);
    const rows = await this.rows(`SELECT CASE ${cases} END AS date, COUNT(*) AS total,
      SUM(CASE WHEN ${PUBLICATION_PENDING} THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN ${PUBLICATION_PENDING} AND ${PUBLICATION_STATUS} = 'ready' THEN 1 ELSE 0 END) AS ready,
      SUM(CASE WHEN ${PUBLICATION_STATUS} = 'published' THEN 1 ELSE 0 END) AS published,
      SUM(CASE WHEN ${PUBLICATION_PENDING} AND ${PUBLICATION_AT} < ? THEN 1 ELSE 0 END) AS overdue
      ${PUBLICATION_FROM} WHERE ${filter} GROUP BY date ORDER BY date`, [...dayParams, filters.now, ...params]);
    return rows.filter(row => row.date).map(row => ({ date: row.date,
      ...Object.fromEntries(['total', 'pending', 'ready', 'published', 'overdue'].map(key => [key, Number(row[key]) || 0])),
    }));
  }

  async marketingPublicationAttention(access, now = new Date()) {
    const current = now.toISOString();
    const until = new Date(now.getTime() + 72 * 3_600_000).toISOString();
    const params = [];
    const filter = publicationScope(access, { status: 'pending' }, params);
    const totals = await this.one(`SELECT
      SUM(CASE WHEN ${PUBLICATION_AT} >= ? AND ${PUBLICATION_AT} <= ? THEN 1 ELSE 0 END) AS upcoming,
      SUM(CASE WHEN ${PUBLICATION_AT} < ? THEN 1 ELSE 0 END) AS overdue
      ${PUBLICATION_FROM} WHERE ${filter}`, [current, until, current, ...params]);
    const [upcomingRows, overdueItems] = await Promise.all([
      this.rows(`${WORK_ITEM_SELECT} WHERE ${filter} AND ${PUBLICATION_AT} >= ? AND ${PUBLICATION_AT} <= ?
        ORDER BY ${PUBLICATION_AT} ASC, task.id ASC LIMIT 6`, [...params, current, until]),
      this.listMarketingPublications(access, { view: 'overdue', now: current, limit: 6 }),
    ]);
    return { items: upcomingRows.map(workItem), overdueItems,
      upcomingCount: Number(totals?.upcoming) || 0, overdueCount: Number(totals?.overdue) || 0 };
  }

  async listWorkItemDeadlines(access, date, limit, offset) {
    const params = [];
    const filter = deadlineScope(access, params);
    const rows = await this.rows(`SELECT task.id, task.module, task.title, task.status, task.due_at,
        task.company_cnpj, task.assignee_id,
        JSON_EXTRACT(IF(JSON_VALID(details.details_json), details.details_json, NULL), '$.memberIds') AS member_ids,
        JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(details.details_json), details.details_json, NULL), '$.priority')) AS priority
      FROM platform_work_items task LEFT JOIN platform_marketing_task_details details ON details.work_item_id = task.id
      WHERE ${filter} AND task.due_at = ?
      ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'low' THEN 3 ELSE 2 END, task.title, task.id
      LIMIT ? OFFSET ?`, [...params, date, limit, offset]);
    return rows.map(row => ({ id: row.id, module: row.module, title: row.title, status: row.status,
      dueAt: row.due_at, companyCnpj: row.company_cnpj || null, assigneeId: row.assignee_id ?? null, memberIds: parse(row.member_ids, []),
      priority: ['urgent', 'high', 'low'].includes(row.priority) ? row.priority : 'normal' }));
  }

  async taskPeopleById(ids) {
    if (!ids.length) return [];
    return this.rows('SELECT id,name FROM platform_users WHERE id IN (' + ids.map(() => '?').join(',') + ')', ids);
  }

  async getWorkItem(id) { return workItem(await this.one(`${WORK_ITEM_SELECT} WHERE task.id = ? AND task.status <> 'deleted'`, [id])); }
  async listMarketingComments(item, before, limit) {
    const args = [item._id, item.companyCnpj ?? ''];
    if (before !== null) args.push(before);
    const rows = await this.rows(`SELECT c.id,c.author_id,c.author_name,c.comment_text,c.created_at
      FROM platform_marketing_task_comments c JOIN platform_work_items t ON t.id=c.task_id
      WHERE t.id=? AND t.company_cnpj=? AND t.module='marketing' AND t.status<>'deleted'
      ${before !== null ? 'AND c.id < CAST(? AS UNSIGNED)' : ''} ORDER BY c.id DESC LIMIT ?`, [...args, limit]);
    const authors = await attachNameBadges(this.pool, rows.map(row => ({id: row.author_id})));
    return rows.map((row, index) => taskComment(row, authors[index].nameBadges));
  }

  async addMarketingComment(item, author, { requestId, text }) {
    return this.transaction(async connection => {
      // Serialize against reassignment and soft deletion, without changing the task edit version.
      const [[task]] = await connection.execute(`SELECT id FROM platform_work_items WHERE id=? AND company_cnpj=?
        AND module='marketing' AND status<>'deleted' FOR UPDATE`, [item._id, item.companyCnpj ?? '']);
      if (!task) return null;
      const [[existing]] = await connection.execute(`SELECT id,author_id,author_name,comment_text,created_at
        FROM platform_marketing_task_comments WHERE task_id=? AND author_id=? AND request_id=?`,
      [item._id, author._id, requestId]);
      if (existing && existing.comment_text !== text) throw new ApiError(409, 'COMMENT_CONFLICT', 'Este envio já foi confirmado com outro texto.');
      const [commenter] = await attachNameBadges(connection, [{id: author._id}]);
      if (existing) return { comment: taskComment(existing, commenter.nameBadges), created: false };
      const createdAt = new Date();
      const [insert] = await connection.execute(`INSERT INTO platform_marketing_task_comments
        (task_id,author_id,author_name,request_id,comment_text,created_at) VALUES (?,?,?,?,?,?)`,
      [item._id, author._id, author.name, requestId, text, createdAt]);
      return { comment: { id: String(insert.insertId), authorId: author._id, authorName: author.name, authorNameBadges: commenter.nameBadges, text, createdAt: createdAt.toISOString() }, created: true };
    });
  }

  async readMarketingFile(item, fileId) {
    const meta = item.attachments?.find(file => file.id === fileId);
    if (!meta) return null;
    const rows = await this.rows(`SELECT part.content FROM platform_marketing_task_file_parts part
      JOIN platform_work_items task ON task.id = part.task_id
      WHERE task.id = ? AND part.file_id = ? AND task.company_cnpj = ? AND task.module = 'marketing'
        AND task.status <> 'deleted' ORDER BY part.part_no`, [item._id, fileId, item.companyCnpj ?? '']);
    if (!rows.length) return null;
    const data = Buffer.concat(rows.map(row => row.content));
    return data.length === meta.size ? { ...meta, data } : null;
  }
  async deleteMarketingTask(item, actorId) {
    return this.transaction(async connection => {
      const now = new Date(Math.max(Date.now(), new Date(item.updatedAt).getTime() + 1));
      const [result] = await connection.execute(`UPDATE platform_work_items SET status = 'deleted', updated_at = ?
        WHERE id = ? AND module = 'marketing' AND status <> 'deleted' AND company_cnpj = ? AND updated_at = ?`,
      [now, item._id, item.companyCnpj ?? '', new Date(item.updatedAt)]);
      if (!result.affectedRows) return false;
      await this.insertAudit(connection, 'work_item.delete', actorId, item._id, { status: item.status });
      return true;
    });
  }
  async listWorkItemHistory(id) {
    const rows = await this.rows(`SELECT audit.action, audit.at, audit.detail_json, people.id AS actor_id, people.name, employment.admission_date
      FROM platform_audit audit LEFT JOIN platform_users people ON people.id = audit.actor_id
      LEFT JOIN platform_user_employment employment ON employment.user_id = people.id
      WHERE audit.subject = ? AND audit.action IN ('work_item.create', 'work_item.update')
      ORDER BY audit.at DESC, audit.id DESC LIMIT 30`, [id]);
    const actors = await attachNameBadges(this.pool, rows.map(row => ({id: row.actor_id})));
    return rows.map((row, index) => {
      const detail = parse(row.detail_json, {});
      return { action: row.action === 'work_item.create' ? 'create' : 'update', at: sqlDate(row.at),
        actorName: row.name || 'Usuário indisponível', actorTenureYears: completedTenureYears(row.admission_date),
        actorNameBadges: actors[index].nameBadges,
        fields: detail.fields || [], ...(detail.status ? { status: detail.status } : {}) };
    });
  }
  async createWorkItem(item, files) {
    const insert = connection => connection.execute(`INSERT INTO platform_work_items (id, module, company_cnpj, title, description, status,
      due_at, assignee_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [item._id, item.module, item.companyCnpj ?? '', item.title, item.description, item.status, item.dueAt,
      item.assigneeId, item.createdBy, item.createdAt, item.updatedAt]);
    await this.transaction(async connection => {
      await insert(connection);
      await saveTaskDetails(connection, item, item.completedAt ?? null);
      await writeTaskFiles(connection, item._id, files);
      await this.insertAudit(connection, 'work_item.create', item.createdBy, item._id,
        { module: item.module, companyCnpj: item.companyCnpj, status: item.status });
    });
  }
  async updateWorkItem(id, changes, { expected, actorId, files } = {}) {
    return this.transaction(async connection => {
      // Lock the task before reading or changing its optional details.
      const [[locked]] = await connection.execute('SELECT * FROM platform_work_items WHERE id = ? FOR UPDATE', [id]);
      if (!locked || locked.status === 'deleted') return null;
      if (expected && (Date.parse(sqlDate(locked.updated_at)) !== new Date(expected.updatedAt).getTime()
        || (locked.company_cnpj || null) !== expected.companyCnpj || locked.assignee_id !== expected.assigneeId)) return null;
      const [[row]] = await connection.execute(`${WORK_ITEM_SELECT} WHERE task.id = ?`, [id]);
      const current = workItem(row);
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1));
      const updated = { ...current, ...changes, updatedAt };
      const completedAt = updated.status !== 'done' ? null
        : current.status === 'done' ? current.completedAt && new Date(current.completedAt) : updatedAt;
      await this.updateWorkItemFields(connection, id, changes, updatedAt);
      await saveTaskDetails(connection, updated, completedAt, parse(row.details_json, {}));
      await writeTaskFiles(connection, id, files);
      if (actorId) await this.insertAudit(connection, 'work_item.update', actorId, id,
        { fields: Object.keys(changes), ...(changes.status ? { status: changes.status } : {}) });
      return { ...updated, completedAt: completedAt?.toISOString() ?? null };
    });
  }
  async updateWorkItemFields(connection, id, changes, updatedAt) {
    const fields = { title: 'title', description: 'description', status: 'status', dueAt: 'due_at', assigneeId: 'assignee_id', companyCnpj: 'company_cnpj' };
    const entries = Object.entries(changes).filter(([key]) => Object.hasOwn(fields, key));
    const assignments = [...entries.map(([key]) => `${fields[key]} = ?`), 'updated_at = ?'];
    await connection.execute(`UPDATE platform_work_items SET ${assignments.join(', ')} WHERE id = ?`,
      [...entries.map(([key, value]) => key === 'companyCnpj' ? value ?? '' : value), updatedAt, id]);
  }

  async dashboard(person) {
    const allowed = companyScope(person);
    const workModules = MODULES.filter(({ id }) => canPerform(person, id, 'workItemRead')).map(({ id }) => id);
    const companyParams = [], docParams = [], workParams = [];
    const fiscalAllowed = canPerform(person, 'fiscal', 'fiscalDocumentsRead');
    const hidden = person.hiddenCompanyCnpjs || [];
    const visibleAgent = hidden.map(() => " AND JSON_SEARCH(a.assignments,'one',?,NULL,'$[*].companyCnpj') IS NULL").join('');
    const [companies, users, documents, workItemsOpen, agentsOnline] = await Promise.all([
      this.count(`SELECT COUNT(*) AS n FROM platform_companies WHERE ${scope('cnpj', allowed, companyParams)}`, companyParams),
      person.role === 'admin' ? this.count('SELECT COUNT(*) AS n FROM platform_users WHERE active = 1') : null,
      fiscalAllowed ? this.count(`SELECT COUNT(*) AS n FROM documents WHERE ${scope('company_cnpj', allowed, docParams)}
        AND issued_at IS NOT NULL`, docParams) : null,
      this.count(`SELECT COUNT(*) AS n FROM platform_work_items WHERE ${scope('module', workModules, workParams)} AND status IN ('open','in_progress') AND ${workItemCompanyScope(allowed, workParams)}`, workParams),
      person.role === 'admin' ? this.count(`SELECT COUNT(*) AS n FROM platform_agents a JOIN agents_health h ON a.id = h.agent_id
        WHERE a.active = 1 AND h.server_time >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 10 MINUTE)${visibleAgent}`, hidden) : null
    ]);
    return { companies, users, documents, workItemsOpen, agentsOnline };
  }

  async listFiscalDocuments(allowedCnpjs, companyCnpj, page, limit, { source, search, includeEventOnly = false } = {}) {
    if (companyCnpj && allowedCnpjs !== null && !allowedCnpjs.includes(companyCnpj)) return { documents: [], page, hasMore: false };
    const params = [];
    const companies = companyCnpj ? [companyCnpj] : allowedCnpjs;
    const predicates = [scope('d.company_cnpj', companies, params)];
    if (!includeEventOnly) predicates.push('d.issued_at IS NOT NULL');
    if (source) { predicates.push('d.source = ?'); params.push(source); }
    if (search) {
      const compact = search.replace(/[\s./-]/g, '') || search;
      predicates.push('(LOCATE(?, c.name)>0 OR LOCATE(?, d.company_cnpj)>0 OR LOCATE(?, d.number)>0 OR LOCATE(?, d.document_key)>0)');
      params.push(search, compact, search, compact);
    }
    const rows = await this.rows(`SELECT d.*, c.name AS company_name,
      (SELECT GROUP_CONCAT(DISTINCT q.provider ORDER BY q.provider)
       FROM platform_questor_documents q WHERE q.company_cnpj=d.company_cnpj AND q.source=d.source
         AND q.document_key=d.document_key) AS questor_providers
      FROM documents d LEFT JOIN platform_companies c ON c.cnpj=d.company_cnpj
      WHERE ${predicates.join(' AND ')} ORDER BY d.updated_at DESC, d.id DESC LIMIT ? OFFSET ?`,
    [...params, String(limit + 1), String((page - 1) * limit)]);
    return { documents: rows.slice(0, limit).map(row => ({
      ...this.mapFiscalDocument(row), ...(includeEventOnly ? { eventOnly: !row.issued_at } : {}), companyName: row.company_name || null,
      integrations: (row.questor_providers || '').split(',').filter(Boolean).map(provider => ({ provider })),
    })), page, hasMore: rows.length > limit };
  }
  mapFiscalDocument(row) {
    const localIdentity = /^QNFSE_[a-f\d]{64}$/.test(row.document_key || '');
    return { id: row.id, companyCnpj: row.company_cnpj, source: row.source,
      nsu: (localIdentity || row.questor_providers) && String(row.last_nsu) === '0' ? null : String(row.last_nsu), documentKey: localIdentity ? null : row.document_key,
      ...(localIdentity ? { localReference: row.document_key, nationalKeyAvailable: false } : {}),
      sha256: row.metadata_sha256, receivedAt: sqlDate(row.received_at), updatedAt: sqlDate(row.updated_at),
      issuedAt: sqlDate(row.issued_at), competence: row.competence, number: row.number,
      providerCnpj: row.provider_cnpj, recipientCnpj: row.recipient_cnpj, intermediaryCnpj: row.intermediary_cnpj ?? null,
      ...(row.source === 'CTE' ? Object.fromEntries(CTE_PARTIES
        .filter(({ column }) => row[column]).map(({ field, column }) => [field, row[column]])) : {}),
      amountCents: sqlMoney(row.amount_cents),
      status: row.status || 'unknown', municipalityCode: row.municipality_code,
      eventType: row.event_type };
  }
  async getFiscalDocument(id) {
    const row = await this.one('SELECT * FROM documents WHERE id = ?', [id]);
    return row ? { _id: row.id, ...this.mapFiscalDocument(row) } : null;
  }

  async listCompanyNfse(cnpj, { month, role, status, page, limit }) {
    const predicates = ['company_cnpj = ?', "source = 'NFSE'", 'issued_at IS NOT NULL'];
    const params = [cnpj];
    if (month) {
      predicates.push('competence = ?');
      params.push(month);
    }
    if (role) {
      const column = { issued: 'provider_cnpj', received: 'recipient_cnpj', intermediary: 'intermediary_cnpj' }[role];
      predicates.push(`${column} = ?`);
      params.push(cnpj);
    }
    if (status) { predicates.push('COALESCE(status, \'unknown\') = ?'); params.push(status); }
    const rows = await this.rows(`SELECT * FROM documents WHERE ${predicates.join(' AND ')}
      ORDER BY issued_at DESC, updated_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, String(limit + 1), String((page - 1) * limit)]);
    return { documents: rows.slice(0, limit).map((row) => ({ ...this.mapFiscalDocument(row),
      role: role || (row.provider_cnpj === cnpj ? 'issued' : row.recipient_cnpj === cnpj ? 'received' : row.intermediary_cnpj === cnpj ? 'intermediary' : 'unknown')
    })), hasMore: rows.length > limit, page };
  }

  async getCompanyNfseSummary(cnpj, { from, to }) {
    const predicates = ['company_cnpj = ?', "source = 'NFSE'", 'issued_at IS NOT NULL'];
    const params = [cnpj];
    if (from) { predicates.push('competence >= ?'); params.push(from); }
    if (to) { predicates.push('competence <= ?'); params.push(to); }
    const where = predicates.join(' AND ');
    const amounts = `
      SUM(CASE WHEN provider_cnpj = ? THEN 1 ELSE 0 END) AS issued_count,
      SUM(CASE WHEN recipient_cnpj = ? THEN 1 ELSE 0 END) AS received_count,
      COALESCE(SUM(CASE WHEN provider_cnpj = ? THEN amount_cents ELSE 0 END), 0) AS issued_amount_cents,
      COALESCE(SUM(CASE WHEN recipient_cnpj = ? THEN amount_cents ELSE 0 END), 0) AS received_amount_cents,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count,
      COALESCE(SUM(CASE WHEN provider_cnpj = ? AND status = 'active' THEN amount_cents ELSE 0 END), 0) AS issued_active_amount_cents,
      COALESCE(SUM(CASE WHEN recipient_cnpj = ? AND status = 'active' THEN amount_cents ELSE 0 END), 0) AS received_active_amount_cents`;
    const dimensions = [cnpj, cnpj, cnpj, cnpj, cnpj, cnpj];
    const single = await this.one(`SELECT ${amounts} FROM documents WHERE ${where}`, [...dimensions, ...params]);
    const monthly = await this.rows(`SELECT competence AS month, ${amounts}
      FROM documents WHERE ${where} AND competence IS NOT NULL
      GROUP BY competence ORDER BY competence DESC LIMIT 120`, [...dimensions, ...params]);
    const map = (row) => ({ issuedCount: Number(row?.issued_count || 0), receivedCount: Number(row?.received_count || 0),
      issuedAmountCents: String(row?.issued_amount_cents || 0), receivedAmountCents: String(row?.received_amount_cents || 0),
      cancelledCount: Number(row?.cancelled_count || 0),
      issuedActiveAmountCents: String(row?.issued_active_amount_cents || 0),
      receivedActiveAmountCents: String(row?.received_active_amount_cents || 0) });
    return { summary: map(single), byMonth: monthly.map((row) => ({ month: row.month, ...map(row) })) };
  }

  getCompanyNfseCoverage(cnpj) {
    return this.getCompanyDocumentCoverage(cnpj, 'NFSE');
  }

  async getCompanyDocumentCoverage(cnpj, source) {
    const last = await this.one(`SELECT last_nsu,updated_at FROM (
      SELECT last_nsu,updated_at FROM checkpoints WHERE company_cnpj=? AND source IN (?,?)
      UNION ALL
      SELECT NULL AS last_nsu,received_at AS updated_at FROM platform_questor_cursors
        WHERE company_cnpj=? AND source=? AND received_at IS NOT NULL
      ) receipts ORDER BY updated_at DESC,last_nsu DESC LIMIT 1`, [cnpj, source, source === 'NFSE' ? 'ADN' : source, cnpj, source]);
    return { source, lastNsu: last?.last_nsu == null ? null : String(last.last_nsu),
      lastSeenAt: sqlDate(last?.updated_at), status: last ? 'received' : 'never_collected' };
  }

  async createAgent(record, actorId) {
    await this.transaction(async (connection) => {
      await connection.execute(`INSERT INTO platform_agents
        (id, name, active, token_sha256, assignments, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [record._id, record.name, Number(record.active), record.tokenSha256, json(record.assignments), record.createdAt]);
      await this.insertAudit(connection, 'agent.create', actorId, record._id,
        { assignments: record.assignments.map((item) => `${item.companyCnpj}:${item.source}`) });
    });
  }
  async findAgentByTokenHash(hash) { return agent(await this.one('SELECT * FROM platform_agents WHERE token_sha256 = ? AND active = 1', [hash])); }
  async findAgentById(id) { return agent(await this.one('SELECT * FROM platform_agents WHERE id = ?', [id])); }
  async revokeAgent(id) {
    const [result] = await this.pool.execute('UPDATE platform_agents SET active = 0, revoked_at = ? WHERE id = ? AND active = 1', [new Date(), id]);
    return result.affectedRows ? this.findAgentById(id) : null;
  }
  async listAgents() {
    const rows = await this.rows(`SELECT a.id, a.name, a.active, a.assignments, a.created_at,
        h.server_time, h.queued_batches
      FROM platform_agents a LEFT JOIN agents_health h ON h.agent_id = a.id ORDER BY a.created_at DESC`);
    return rows.map((row) => ({ id: row.id, name: row.name, active: bool(row.active),
      assignments: parse(row.assignments, []), createdAt: sqlDate(row.created_at),
      lastSeenAt: sqlDate(row.server_time), queuedBatches: row.queued_batches }));
  }
  async listZenJobs(agent) {
    return this.transaction(async connection => {
      const live = await lockedAgentProfile(connection, agent.id);
      if (!isZenProfile(live.profile) || live.profile !== agent.installationProfile) {
        throw new ApiError(403, 'AGENT_PROFILE', 'O cadastro de empresas ZEN exige uma instalação ZEN.');
      }
      const cnpjs = [...new Set(live.assignments.filter(item => item.enabled !== false && item.source === 'ZEN_EMPRESA')
        .map(item => item.companyCnpj))];
      if (!cnpjs.length) return [];
      const [active] = await connection.execute('SELECT cnpj FROM platform_companies WHERE active=1 AND cnpj IN (' +
        cnpjs.map(() => '?').join(',') + ') ORDER BY cnpj', cnpjs);
      return active.map(row => ({ companyCnpj: row.cnpj, source: 'ZEN_EMPRESA', enabled: true }));
    });
  }
  async listAgentJobs(id) {
    const current = await this.findAgentById(id);
    if (!current?.active) return [];
    const assignments = current.assignments;
    if (!assignments.length) return [];
    const cnpjs = [...new Set(assignments.map((item) => item.companyCnpj))];
    const checkpoints = await this.rows(`SELECT company_cnpj, source, last_nsu FROM checkpoints
      WHERE company_cnpj IN (${cnpjs.map(() => '?').join(',')})`, cnpjs);
    const byKey = new Map(checkpoints.map((item) => [`${item.company_cnpj}:${item.source}`, item.last_nsu]));
    return assignments.map((item) => ({ id: `${id}:${item.companyCnpj}:${item.source}`,
      companyCnpj: item.companyCnpj, source: item.source, startNsu: item.startNsu,
      lastCommittedNsu: byKey.get(`${item.companyCnpj}:${item.source}`) ?? item.startNsu, enabled: item.enabled !== false }));
  }
  async getCheckpoint(cnpj, source) {
    const row = await this.one('SELECT last_nsu FROM checkpoints WHERE company_cnpj = ? AND source = ?', [cnpj, source]);
    return row?.last_nsu ?? null;
  }
  async recordAgentHealth(id, heartbeat) {
    await this.pool.execute(`INSERT INTO agents_health (agent_id, hostname, version, queued_batches, server_time)
      VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE hostname = VALUES(hostname), version = VALUES(version),
      queued_batches = VALUES(queued_batches), server_time = VALUES(server_time)`,
    [id, heartbeat.hostname, heartbeat.version, heartbeat.queuedBatches, new Date()]);
  }
}

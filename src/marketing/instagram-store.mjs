import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';

const ACCOUNT_TABLE = 'platform_marketing_instagram_accounts';
const STATE_TABLE = 'platform_marketing_instagram_oauth_states';
const CACHE_TABLE = 'platform_marketing_instagram_dashboards';
const CONNECTION_TABLE = 'platform_marketing_instagram_connections';
const INSTAGRAM_ID = /^\d{1,64}$/;
const PUBLIC_COLUMNS = 'id,instagram_id,username,name,profile_picture_url,account_type,status,connected_at,last_synced_at,token_expires_at,last_error_code';
const TABLES = [
  `CREATE TABLE IF NOT EXISTS ${ACCOUNT_TABLE} (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    instagram_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_business_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    config_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    username VARCHAR(100) NOT NULL, name VARCHAR(200) NOT NULL,
    profile_picture_url VARCHAR(2000) NULL, account_type VARCHAR(40) NOT NULL,
    status VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    token_ciphertext TEXT NULL, token_issued_at DATETIME(3) NULL, token_expires_at DATETIME(3) NULL,
    credential_version CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    credential_updated_at DATETIME(3) NOT NULL, connected_at DATETIME(3) NOT NULL,
    connected_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    disconnected_at DATETIME(3) NULL, last_synced_at DATETIME(3) NULL,
    last_error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    sync_lease CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    sync_lease_until DATETIME(3) NULL, cooldown_until DATETIME(3) NULL,
    sync_since_date DATE NULL, sync_until_date DATE NULL,
    sync_window_started_at DATETIME(3) NULL, sync_window_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    UNIQUE KEY ux_marketing_instagram_identity (instagram_id),
    KEY idx_marketing_instagram_status (status,connected_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (
    state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    config_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    reconnect_account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    reconnect_version CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,
    KEY idx_instagram_oauth_session (user_id,session_hash,created_at),
    KEY idx_instagram_oauth_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS ${CACHE_TABLE} (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    since_date DATE NOT NULL, until_date DATE NOT NULL,
    credential_version CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payload_json MEDIUMTEXT NOT NULL, fetched_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,
    PRIMARY KEY (account_id,since_date,until_date), KEY idx_instagram_cache_time (account_id,fetched_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS ${CONNECTION_TABLE} (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    config_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_business_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    accounts_json MEDIUMTEXT NOT NULL, flow_json TEXT NOT NULL,
    token_issued_at DATETIME(3) NOT NULL, token_expires_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,
    KEY idx_instagram_connection_session (user_id,session_hash,created_at),
    KEY idx_instagram_connection_expiry (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

function iso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const raw = String(value);
  const date = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z');
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function accountRecord(row) {
  if (!row) return null;
  return {
    id: row.id, instagramId: row.instagram_id, username: row.username, name: row.name,
    profilePictureUrl: row.profile_picture_url || null, accountType: row.account_type,
    status: row.status, connectedAt: iso(row.connected_at), lastSyncedAt: iso(row.last_synced_at),
    tokenExpiresAt: iso(row.token_expires_at), lastErrorCode: row.last_error_code || null,
    ...(Object.hasOwn(row, 'credential_version') ? {
      credentialVersion: row.credential_version, credentialUpdatedAt: iso(row.credential_updated_at),
      tokenCiphertext: row.token_ciphertext, tokenIssuedAt: iso(row.token_issued_at),
      clientBusinessId: row.client_business_id, configId: row.config_id,
      disconnectedAt: iso(row.disconnected_at), syncLease: row.sync_lease,
      syncLeaseUntil: iso(row.sync_lease_until), cooldownUntil: iso(row.cooldown_until),
    } : {}),
  };
}

const changed = () => { throw new ApiError(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A conexão mudou. Inicie uma nova autorização.'); };
const selectionExpired = () => { throw new ApiError(404, 'INSTAGRAM_SELECTION_EXPIRED', 'Esta seleção expirou. Conecte a conta novamente.'); };
const invalidSelection = () => { throw new ApiError(400, 'INSTAGRAM_INVALID_SELECTION', 'Escolha ao menos uma das contas autorizadas.'); };

function pendingRecord(row) {
  if (!row) return null;
  try {
    const accounts = typeof row.accounts_json === 'string' ? JSON.parse(row.accounts_json) : row.accounts_json;
    const flow = typeof row.flow_json === 'string' ? JSON.parse(row.flow_json) : row.flow_json;
    if (!Array.isArray(accounts) || !accounts.length || accounts.length > 200
      || !flow || typeof flow !== 'object' || Array.isArray(flow)) return null;
    const ids = new Set();
    for (const account of accounts) {
      if (typeof account?.instagramId !== 'string' || !INSTAGRAM_ID.test(account.instagramId)
        || ids.has(account.instagramId) || typeof account.tokenCiphertext !== 'string'
        || !account.tokenCiphertext || account.tokenCiphertext.length > 23_000) return null;
      ids.add(account.instagramId);
    }
    return { id: row.id, userId: row.user_id, sessionHash: row.session_hash, configId: row.config_id,
      clientBusinessId: row.client_business_id, accounts, flow,
      tokenIssuedAt: iso(row.token_issued_at), tokenExpiresAt: iso(row.token_expires_at),
      createdAt: iso(row.created_at), expiresAt: iso(row.expires_at) };
  } catch { return null; }
}

export class MarketingInstagramStore {
  constructor(platformStore) { this.platformStore = platformStore; this.pool = platformStore.pool; }

  async initialize() { for (const statement of TABLES) await this.pool.query(statement); }

  async transaction(callback) {
    if (this.platformStore.transaction) return this.platformStore.transaction(callback);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await callback(connection);
      await connection.commit();
      return result;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  async createOAuthState(record) {
    await this.transaction(async connection => {
      await connection.execute(`DELETE FROM ${STATE_TABLE} WHERE expires_at <= ?`, [record.createdAt]);
      // Bound pending authorizations per session; a consumed state never reappears.
      const [pending] = await connection.execute(`SELECT state_hash FROM ${STATE_TABLE}
        WHERE user_id = ? AND session_hash = ? ORDER BY created_at DESC FOR UPDATE`, [record.userId, record.sessionHash]);
      for (const old of pending.slice(4)) await connection.execute(`DELETE FROM ${STATE_TABLE} WHERE state_hash = ?`, [old.state_hash]);
      await connection.execute(`INSERT INTO ${STATE_TABLE}
        (state_hash,user_id,session_hash,config_id,reconnect_account_id,reconnect_version,created_at,expires_at)
        VALUES (?,?,?,?,?,?,?,?)`, [record.stateHash, record.userId, record.sessionHash, record.configId,
        record.reconnectAccountId || null, record.reconnectVersion || null, record.createdAt, record.expiresAt]);
    });
  }

  async consumeOAuthState({ stateHash, userId, sessionHash, now }) {
    return this.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT * FROM ${STATE_TABLE} WHERE state_hash = ? FOR UPDATE`, [stateHash]);
      if (!row) return null;
      if (row.user_id !== userId || row.session_hash !== sessionHash) return null;
      await connection.execute(`DELETE FROM ${STATE_TABLE} WHERE state_hash = ?`, [stateHash]);
      if (!iso(row.expires_at) || Date.parse(iso(row.expires_at)) <= now.getTime()) return null;
      return { userId: row.user_id, sessionHash: row.session_hash, configId: row.config_id,
        reconnectAccountId: row.reconnect_account_id, reconnectVersion: row.reconnect_version,
        createdAt: iso(row.created_at) };
    });
  }

  async expirePendingConnections({ userId, sessionHash, now }, connection = this.pool) {
    await connection.execute(`DELETE FROM ${CONNECTION_TABLE}
      WHERE user_id = ? AND session_hash = ? AND expires_at <= ?`, [userId, sessionHash, now]);
  }

  async createPendingConnection(record) {
    await this.transaction(async connection => {
      // A new authorization also purges expired drafts left by sessions that have ended.
      await connection.execute(`DELETE FROM ${CONNECTION_TABLE} WHERE expires_at <= ?`, [record.createdAt]);
      const [pending] = await connection.execute(`SELECT id FROM ${CONNECTION_TABLE}
        WHERE user_id = ? AND session_hash = ? ORDER BY created_at DESC,id DESC FOR UPDATE`, [record.userId, record.sessionHash]);
      for (const old of pending.slice(4)) await connection.execute(`DELETE FROM ${CONNECTION_TABLE} WHERE id = ?`, [old.id]);
      await connection.execute(`INSERT INTO ${CONNECTION_TABLE}
        (id,user_id,session_hash,config_id,client_business_id,accounts_json,flow_json,token_issued_at,token_expires_at,created_at,expires_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [record.id, record.userId, record.sessionHash, record.configId,
        record.clientBusinessId, JSON.stringify(record.accounts), JSON.stringify(record.flow), record.tokenIssuedAt,
        record.tokenExpiresAt || null, record.createdAt, record.expiresAt]);
    });
  }

  async getPendingConnection({ id, userId, sessionHash, now }) {
    await this.expirePendingConnections({ userId, sessionHash, now });
    const [[row]] = await this.pool.execute(`SELECT * FROM ${CONNECTION_TABLE}
      WHERE id = ? AND user_id = ? AND session_hash = ? AND expires_at > ?`, [id, userId, sessionHash, now]);
    return pendingRecord(row);
  }

  async discardPendingConnection({ id, userId, sessionHash, now }) {
    await this.expirePendingConnections({ userId, sessionHash, now });
    const [result] = await this.pool.execute(`DELETE FROM ${CONNECTION_TABLE}
      WHERE id = ? AND user_id = ? AND session_hash = ?`, [id, userId, sessionHash]);
    return result.affectedRows > 0;
  }

  async confirmPendingConnection({ id, userId, sessionHash, now, instagramIds, actorId, configId }) {
    // Expiry cleanup commits even when a later selection is rejected.
    await this.expirePendingConnections({ userId, sessionHash, now });
    return this.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT * FROM ${CONNECTION_TABLE}
        WHERE id = ? AND user_id = ? AND session_hash = ? FOR UPDATE`, [id, userId, sessionHash]);
      const pending = pendingRecord(row);
      if (!pending || actorId !== userId || !pending.expiresAt || Date.parse(pending.expiresAt) <= now.getTime()) selectionExpired();
      if (pending.configId !== configId || !Number.isFinite(Date.parse(pending.flow.createdAt))) changed();
      if (!Array.isArray(instagramIds) || !instagramIds.length || instagramIds.length > 200
        || instagramIds.some(value => typeof value !== 'string' || !INSTAGRAM_ID.test(value))
        || new Set(instagramIds).size !== instagramIds.length) invalidSelection();
      const selected = new Set(instagramIds);
      const accounts = pending.accounts.filter(account => selected.has(account.instagramId));
      if (accounts.length !== selected.size) invalidSelection();
      if (pending.flow.reconnectAccountId && accounts.length !== 1) changed();
      if (!pending.tokenIssuedAt || pending.tokenExpiresAt && Date.parse(pending.tokenExpiresAt) <= now.getTime()) {
        throw new ApiError(409, 'INSTAGRAM_AUTH_EXPIRED', 'A autorização expirou. Conecte a conta novamente.');
      }
      const saved = await this.#saveConnections(connection, { accounts, clientBusinessId: pending.clientBusinessId,
        configId, issuedAt: new Date(pending.tokenIssuedAt), expiresAt: pending.tokenExpiresAt ? new Date(pending.tokenExpiresAt) : null,
        savedAt: now, actorId, flow: pending.flow });
      await connection.execute(`DELETE FROM ${CONNECTION_TABLE} WHERE id = ? AND user_id = ? AND session_hash = ?`, [id, userId, sessionHash]);
      return saved;
    });
  }

  async listAccounts() {
    const [rows] = await this.pool.execute(`SELECT ${PUBLIC_COLUMNS} FROM ${ACCOUNT_TABLE}
      WHERE status <> 'disconnected' ORDER BY username,id LIMIT 200`);
    return rows.map(accountRecord);
  }

  async getAccount(id) {
    const [[row]] = await this.pool.execute(`SELECT * FROM ${ACCOUNT_TABLE} WHERE id = ?`, [id]);
    return accountRecord(row);
  }

  /** Commit the chosen profiles together; callers never observe a partial selection. */
  async saveConnections(input) {
    return this.transaction(connection => this.#saveConnections(connection, input));
  }

  async #saveConnections(connection, { accounts, clientBusinessId, configId, expiresAt, issuedAt, savedAt = issuedAt, actorId, flow }) {
    const [active] = await connection.execute(`SELECT instagram_id FROM ${ACCOUNT_TABLE}
      WHERE status <> 'disconnected' ORDER BY instagram_id FOR UPDATE`);
    const identities = new Set([...active.map(row => row.instagram_id), ...accounts.map(account => account.instagramId)]);
    if (identities.size > 200) throw new ApiError(422, 'INSTAGRAM_ACCOUNT_LIMIT', 'O painel suporta até 200 perfis conectados.');
    if (flow.reconnectAccountId) {
      const [[target]] = await connection.execute(`SELECT * FROM ${ACCOUNT_TABLE} WHERE id = ? FOR UPDATE`, [flow.reconnectAccountId]);
      if (!target || target.credential_version !== flow.reconnectVersion
        || !accounts.some(account => account.instagramId === target.instagram_id)) changed();
    }
    const saved = [];
    for (const profile of [...accounts].sort((a, b) => a.instagramId.localeCompare(b.instagramId))) {
      const [[existing]] = await connection.execute(`SELECT * FROM ${ACCOUNT_TABLE} WHERE instagram_id = ? FOR UPDATE`, [profile.instagramId]);
      // A flow begun before a disconnect/reconnect cannot restore older credentials.
      if (existing && Date.parse(iso(existing.credential_updated_at)) >= Date.parse(flow.createdAt)) changed();
      const id = existing?.id || randomUUID();
      const credentialVersion = randomUUID();
      const fields = [clientBusinessId, configId, profile.username, profile.name, profile.profilePictureUrl,
        profile.accountType, profile.tokenCiphertext, issuedAt, expiresAt, credentialVersion, savedAt, savedAt, actorId];
      if (existing) {
        await connection.execute(`UPDATE ${ACCOUNT_TABLE} SET client_business_id=?,config_id=?,username=?,name=?,
          profile_picture_url=?,account_type=?,status='connected',token_ciphertext=?,token_issued_at=?,token_expires_at=?,
          credential_version=?,credential_updated_at=?,connected_at=?,connected_by=?,disconnected_at=NULL,last_synced_at=NULL,
          last_error_code=NULL,sync_lease=NULL,sync_lease_until=NULL,cooldown_until=NULL,
          sync_since_date=NULL,sync_until_date=NULL,sync_window_started_at=NULL,sync_window_count=0 WHERE id=?`, [...fields, id]);
      } else {
        await connection.execute(`INSERT INTO ${ACCOUNT_TABLE}
          (id,instagram_id,client_business_id,config_id,username,name,profile_picture_url,account_type,status,
           token_ciphertext,token_issued_at,token_expires_at,credential_version,credential_updated_at,connected_at,connected_by)
          VALUES (?,?,?,?,?,?,?,?,'connected',?,?,?,?,?,?,?)`, [id, profile.instagramId, ...fields]);
      }
      await connection.execute(`DELETE FROM ${CACHE_TABLE} WHERE account_id = ?`, [id]);
      if (this.platformStore.insertAudit) await this.platformStore.insertAudit(connection,
        'marketing.instagram.connect', actorId, id, { instagramId: profile.instagramId });
      saved.push({ id, instagramId: profile.instagramId, username: profile.username, name: profile.name,
        profilePictureUrl: profile.profilePictureUrl, accountType: profile.accountType, status: 'connected',
        connectedAt: savedAt.toISOString(), tokenExpiresAt: expiresAt?.toISOString() || null,
        lastSyncedAt: null, lastErrorCode: null, credentialVersion });
    }
    return saved;
  }

  async getCache(id, version, range) {
    const [[row]] = await this.pool.execute(`SELECT payload_json,fetched_at,expires_at FROM ${CACHE_TABLE}
      WHERE account_id=? AND credential_version=? AND since_date=? AND until_date=?`, [id, version, range.since, range.until]);
    if (!row) return null;
    try {
      const payload = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
      return payload && typeof payload === 'object' ? { payload, fetchedAt: iso(row.fetched_at), expiresAt: iso(row.expires_at) } : null;
    } catch { return null; }
  }

  async claimSync({ id, version, lease, now, leaseUntil, cooldownUntil, range, force = false }) {
    return this.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT * FROM ${ACCOUNT_TABLE} WHERE id = ? FOR UPDATE`, [id]);
      if (!row || row.status === 'disconnected' || row.credential_version !== version) return { acquired: false, reason: 'changed' };
      if (row.status !== 'connected') return { acquired: false, reason: 'reauthorization_required' };
      if (row.sync_lease && Date.parse(iso(row.sync_lease_until)) > now.getTime()) {
        return { acquired: false, reason: 'busy', retryAt: iso(row.sync_lease_until) };
      }
      const sameRange = String(row.sync_since_date).slice(0, 10) === range.since && String(row.sync_until_date).slice(0, 10) === range.until;
      if ((force || sameRange || row.last_error_code) && Date.parse(iso(row.cooldown_until)) > now.getTime()) {
        return { acquired: false, reason: 'cooldown', retryAt: iso(row.cooldown_until) };
      }
      const windowStart = Date.parse(iso(row.sync_window_started_at));
      const inWindow = Number.isFinite(windowStart) && now.getTime() - windowStart < 60_000;
      const count = inWindow ? Number(row.sync_window_count) || 0 : 0;
      if (count >= 4) return { acquired: false, reason: 'cooldown', retryAt: new Date(windowStart + 60_000).toISOString() };
      await connection.execute(`UPDATE ${ACCOUNT_TABLE} SET sync_lease=?,sync_lease_until=?,cooldown_until=?,
        sync_since_date=?,sync_until_date=?,sync_window_started_at=?,sync_window_count=? WHERE id=?`,
      [lease, leaseUntil, cooldownUntil, range.since, range.until, inWindow ? new Date(windowStart) : now, count + 1, id]);
      return { acquired: true };
    });
  }

  async saveDashboard({ id, version, lease, range, payload, fetchedAt, expiresAt }) {
    return this.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT status,credential_version,sync_lease FROM ${ACCOUNT_TABLE} WHERE id = ? FOR UPDATE`, [id]);
      if (!row || row.status !== 'connected' || row.credential_version !== version || row.sync_lease !== lease) return false;
      await connection.execute(`INSERT INTO ${CACHE_TABLE}
        (account_id,since_date,until_date,credential_version,payload_json,fetched_at,expires_at) VALUES (?,?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE credential_version=VALUES(credential_version),payload_json=VALUES(payload_json),
          fetched_at=VALUES(fetched_at),expires_at=VALUES(expires_at)`,
      [id, range.since, range.until, version, JSON.stringify(payload), fetchedAt, expiresAt]);
      const profile = payload.account || {};
      await connection.execute(`UPDATE ${ACCOUNT_TABLE} SET last_synced_at=?,last_error_code=NULL,sync_lease=NULL,sync_lease_until=NULL,
        username=COALESCE(?,username),name=COALESCE(?,name),profile_picture_url=?,
        account_type=COALESCE(?,account_type) WHERE id=?`, [fetchedAt, profile.username ?? null, profile.name ?? null,
        profile.profilePictureUrl ?? null, profile.accountType ?? null, id]);
      const [old] = await connection.execute(`SELECT since_date,until_date FROM ${CACHE_TABLE}
        WHERE account_id=? ORDER BY fetched_at DESC,since_date DESC LIMIT 200 OFFSET 12`, [id]);
      for (const item of old) await connection.execute(`DELETE FROM ${CACHE_TABLE} WHERE account_id=? AND since_date=? AND until_date=?`, [id, item.since_date, item.until_date]);
      return true;
    });
  }

  async failSync({ id, version, lease, code, reauthorize, cooldownUntil }) {
    const [result] = await this.pool.execute(`UPDATE ${ACCOUNT_TABLE} SET last_error_code=?,cooldown_until=?,
      status=IF(?,'reauthorization_required',status),token_ciphertext=IF(?,NULL,token_ciphertext),sync_lease=NULL,sync_lease_until=NULL
      WHERE id=? AND credential_version=? AND sync_lease=? AND status='connected'`,
    [code, cooldownUntil, Boolean(reauthorize), Boolean(reauthorize), id, version, lease]);
    return result.affectedRows > 0;
  }

  async disconnect(id, actorId, now) {
    return this.transaction(async connection => {
      const [[row]] = await connection.execute(`SELECT status FROM ${ACCOUNT_TABLE} WHERE id=? FOR UPDATE`, [id]);
      if (!row || row.status === 'disconnected') return false;
      await connection.execute(`UPDATE ${ACCOUNT_TABLE} SET status='disconnected',token_ciphertext=NULL,token_issued_at=NULL,
        token_expires_at=NULL,credential_version=?,credential_updated_at=?,disconnected_at=?,last_synced_at=NULL,
        last_error_code=NULL,sync_lease=NULL,sync_lease_until=NULL,cooldown_until=NULL,
        sync_since_date=NULL,sync_until_date=NULL,sync_window_started_at=NULL,sync_window_count=0 WHERE id=?`, [randomUUID(), now, now, id]);
      await connection.execute(`DELETE FROM ${CACHE_TABLE} WHERE account_id=?`, [id]);
      if (this.platformStore.insertAudit) await this.platformStore.insertAudit(connection, 'marketing.instagram.disconnect', actorId, id);
      return true;
    });
  }
}

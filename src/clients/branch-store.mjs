import { ApiError } from '../api/validation.mjs';
import { requireClientAdministrator, searchAdminClients } from './admin-session-store.mjs';
import { requireDirectoryClient } from './directory-admin.mjs';
import { grantedClientModules } from './profile-fields.mjs';
import { CLIENT_BRANCH_LIMIT, branchCompanyView, companyContextDenied, companyId, validateBranchLink } from './branch-context.mjs';

const TABLES = [
  `CREATE TABLE IF NOT EXISTS platform_client_branches (
    branch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    principal_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(3) NOT NULL,
    KEY idx_client_branches_principal (principal_id,branch_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_client_branch_locks (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

function expired() { return new ApiError(401, 'UNAUTHORIZED', 'Sua sessão expirou. Entre novamente.'); }
function missing() { return new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.'); }
function sortCompanies(a, b) {
  return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR', { sensitivity: 'base', numeric: true });
}

export class ClientBranchStore {
  constructor(platformStore, clientStore, accessStore) {
    this.platformStore = platformStore;
    this.clientStore = clientStore;
    this.accessStore = accessStore;
    this.pool = platformStore.pool;
  }

  async initialize() {
    for (const statement of TABLES) await this.pool.query(statement);
    await this.pool.execute('INSERT IGNORE INTO platform_client_branch_locks (id) VALUES (1)');
  }

  async restricted(id, connection = this.pool, lock = false) {
    const [[row]] = await connection.execute('SELECT 1 FROM platform_client_restrictions WHERE client_id=?'
      + (lock ? ' LOCK IN SHARE MODE' : ''), [id]);
    return Boolean(row);
  }

  async client(id, connection = this.pool, lock = false) {
    return lock ? this.clientStore.find(connection, id, true, true) : this.clientStore.get(id, connection);
  }

  async resolve(principalId, selectedId, { connection = this.pool, lock = false } = {}) {
    const principalKey = companyId(principalId);
    const selectedKey = companyId(selectedId);
    const records = new Map();
    // Stable lock order for a write involving both legal entities.
    for (const id of [...new Set([principalKey, selectedKey])].sort()) {
      records.set(id, await this.client(id, connection, lock));
    }
    const principalClient = records.get(principalKey);
    const client = records.get(selectedKey);
    if (!principalClient?.active || await this.restricted(principalKey, connection, lock)) throw expired();
    if (!client?.active || await this.restricted(selectedKey, connection, lock)) throw companyContextDenied();
    if (selectedKey !== principalKey) {
      const [[grant]] = await connection.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE principal_id=? AND branch_id=?'
        + (lock ? ' LOCK IN SHARE MODE' : ''), [principalKey, selectedKey]);
      if (!grant) throw companyContextDenied();
    }
    return { principalClient, client };
  }

  async verifyAccess(session, selectedId, connection, moduleId = null, now = new Date()) {
    if (!session || session.purpose !== 'active') throw expired();
    const resolved = await this.resolve(session.clientId, selectedId, { connection, lock: true });
    const account = await this.accessStore.getAccount(session.clientId, connection, true);
    const current = await this.accessStore.getSession(session.id, now, connection, true);
    if (!account || account.status !== 'active' || !current || current.clientId !== session.clientId
      || current.purpose !== 'active' || current.csrfToken !== session.csrfToken) throw expired();
    if (moduleId && !grantedClientModules(resolved.client).some(module => module.id === moduleId)) {
      throw new ApiError(403, 'CLIENT_MODULE_FORBIDDEN', 'Este serviço não está liberado para a empresa selecionada.');
    }
    return resolved.client;
  }

  async clientOptions(principalId, currentId) {
    const { principalClient } = await this.resolve(principalId, currentId);
    const [links] = await this.pool.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE principal_id=? ORDER BY branch_id', [principalClient.id]);
    const branches = [];
    for (const link of links) {
      const client = await this.client(link.branch_id);
      if (client?.active && !await this.restricted(client.id)) branches.push(branchCompanyView(client));
    }
    const principal = branchCompanyView(principalClient);
    const companies = [principal, ...branches.sort(sortCompanies)].map(client => ({ ...client,
      relationship: client.id === principal.id ? 'principal' : 'branch', current: client.id === currentId }));
    return { principal, currentCompanyId: currentId, companies };
  }

  async visibleTo(actor, client, connection = this.pool) {
    if (!client) return false;
    try { await requireDirectoryClient(this.clientStore, actor, client, connection); return true; }
    catch (error) { if (error instanceof ApiError && [403,404].includes(error.status)) return false; throw error; }
  }

  async adminOptions(selectedId, actor) {
    requireClientAdministrator(actor);
    const selected = await this.client(companyId(selectedId));
    if (!selected?.active || !await this.visibleTo(actor, selected)) throw missing();
    const [[parentLink]] = await this.pool.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE branch_id=?', [selected.id]);
    const parent = parentLink ? await this.client(parentLink.principal_id) : null;
    const principalClient = parent?.active && await this.visibleTo(actor, parent) ? parent : selected;
    const [links] = await this.pool.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE principal_id=? ORDER BY branch_id', [principalClient.id]);
    const branches = [];
    for (const link of links) {
      const client = await this.client(link.branch_id);
      if (client?.active && await this.visibleTo(actor, client)) branches.push(branchCompanyView(client));
    }
    const principal = branchCompanyView(principalClient);
    const companies = [principal, ...branches.sort(sortCompanies)].map(client => ({ ...client,
      relationship: client.id === principal.id ? 'principal' : 'branch', current: client.id === selected.id }));
    return { principal, currentCompanyId: selected.id, companies };
  }

  async switchClient(session, targetId, previousId, now = new Date()) {
    return this.platformStore.transaction(async connection => {
      const client = await this.verifyAccess(session, companyId(targetId), connection, null, now);
      await this.platformStore.insertAudit(connection, 'client.branch.context', session.clientId, client.id,
        { principalId: session.clientId, previousClientId: previousId, companyId: client.id });
      return client;
    });
  }

  async management(principalId, actor) {
    requireClientAdministrator(actor);
    const principal = await this.client(companyId(principalId));
    await requireDirectoryClient(this.clientStore, actor, principal, this.pool);
    const [[parentLink]] = await this.pool.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE branch_id=?', [principal.id]);
    const parent = parentLink ? await this.client(parentLink.principal_id) : null;
    const [links] = await this.pool.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE principal_id=? ORDER BY branch_id', [principal.id]);
    const branches = [];
    for (const link of links) {
      const client = await this.client(link.branch_id);
      if (client && await this.visibleTo(actor, client)) branches.push({ ...branchCompanyView(client), active: client.active });
    }
    return { principal: branchCompanyView(principal), parent: parent && await this.visibleTo(actor, parent) ? branchCompanyView(parent) : null,
      isBranch: Boolean(parentLink), canManage: !parentLink, branches: branches.sort(sortCompanies), limit: CLIENT_BRANCH_LIMIT };
  }

  async search(principalId, actor, query) {
    requireClientAdministrator(actor);
    const principal = await this.client(companyId(principalId));
    await requireDirectoryClient(this.clientStore, actor, principal, this.pool);
    const [links] = await this.pool.execute('SELECT principal_id,branch_id FROM platform_client_branches');
    if (links.some(link => link.branch_id === principal.id)) {
      throw new ApiError(409, 'CLIENT_BRANCH_NOT_PRINCIPAL', 'Gerencie os vínculos pela empresa principal.');
    }
    const blocked = new Set([principal.id, ...links.flatMap(link => [link.principal_id, link.branch_id])]);
    const found = await searchAdminClients(this.clientStore, actor, query);
    const clients = [];
    for (const candidate of found.clients) {
      if (!blocked.has(candidate.id) && !await this.restricted(candidate.id)) clients.push(candidate);
    }
    return { clients, hasMore: found.hasMore };
  }

  async verifyAdministrator(actor, connection) {
    requireClientAdministrator(actor);
    const [[fresh]] = await connection.execute('SELECT active, role FROM platform_users WHERE id=? LOCK IN SHARE MODE', [actor._id]);
    if (!Number(fresh?.active) || fresh.role !== 'admin') {
      throw new ApiError(403, 'CLIENT_BRANCH_ADMIN', 'Somente um administrador master ativo pode alterar os vínculos.');
    }
  }

  async add(principalId, branchId, actor, verifyScope = null) {
    const root = companyId(principalId);
    const target = companyId(branchId);
    requireClientAdministrator(actor);
    await this.platformStore.transaction(async connection => {
      // Serialize topology changes, including cross-link attempts in parallel.
      await connection.execute('SELECT id FROM platform_client_branch_locks WHERE id=1 FOR UPDATE');
      await this.verifyAdministrator(actor, connection);
      const records = new Map();
      for (const id of [...new Set([root, target])].sort()) records.set(id, await this.client(id, connection, true));
      const principal = records.get(root);
      const branch = records.get(target);
      await requireDirectoryClient(this.clientStore, actor, principal, connection);
      await requireDirectoryClient(this.clientStore, actor, branch, connection);
      if (!principal.active || !branch.active) throw new ApiError(409, 'CLIENT_BRANCH_INACTIVE', 'A empresa principal e a filial precisam estar ativas.');
      if (await this.restricted(root, connection, true) || await this.restricted(target, connection, true)) {
        throw new ApiError(409, 'CLIENT_BRANCH_RESTRICTED', 'O app do cliente não permite vincular empresas com visibilidade restrita.');
      }
      const [links] = await connection.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE principal_id IN (?,?) OR branch_id IN (?,?) FOR UPDATE', [root, target, root, target]);
      validateBranchLink(links, root, target);
      await verifyScope?.(connection);
      await connection.execute('INSERT INTO platform_client_branches (principal_id,branch_id,created_by,created_at) VALUES (?,?,?,?)', [root, target, actor._id, new Date()]);
      await this.platformStore.insertAudit(connection, 'client.branch.add', actor._id, root, { principalId: root, branchId: target });
    });
    return this.management(root, actor);
  }

  async remove(principalId, branchId, actor, verifyScope = null) {
    const root = companyId(principalId);
    const target = companyId(branchId);
    requireClientAdministrator(actor);
    await this.platformStore.transaction(async connection => {
      await connection.execute('SELECT id FROM platform_client_branch_locks WHERE id=1 FOR UPDATE');
      await this.verifyAdministrator(actor, connection);
      const records = new Map();
      for (const id of [...new Set([root, target])].sort()) records.set(id, await this.client(id, connection, true));
      await requireDirectoryClient(this.clientStore, actor, records.get(root), connection);
      await requireDirectoryClient(this.clientStore, actor, records.get(target), connection);
      const [[link]] = await connection.execute('SELECT principal_id,branch_id FROM platform_client_branches WHERE principal_id=? AND branch_id=? FOR UPDATE', [root, target]);
      if (!link) throw new ApiError(404, 'CLIENT_BRANCH_NOT_FOUND', 'Este vínculo não existe mais. Atualize a lista.');
      await verifyScope?.(connection);
      await connection.execute('DELETE FROM platform_client_branches WHERE principal_id=? AND branch_id=?', [root, target]);
      await this.platformStore.insertAudit(connection, 'client.branch.remove', actor._id, root, { principalId: root, branchId: target });
    });
    return this.management(root, actor);
  }
}

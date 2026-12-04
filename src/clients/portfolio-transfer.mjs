import { createHash } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { canPerform, grantLevel, hasAllCompanyAccess, LEVELS } from '../platform/policy.mjs';
import { directoryPermissions } from './directory-admin.mjs';
import { assertVisibilityMember } from './visibility.mjs';

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const userColumns = 'u.id,u.name,u.role,u.active,u.company_cnpjs,u.company_access_mode,u.module_grants';
const parse = (value, fallback) => typeof value === 'string' ? JSON.parse(value) : value ?? fallback;
const person = row => ({ id: row.id, name: row.name });
const forbidden = () => new ApiError(403, 'PORTFOLIO_TRANSFER_FORBIDDEN', 'Somente o responsável pela própria carteira fiscal pode transferir esta empresa.');

function account(row) {
  return row && { _id: row.id, role: row.role, active: Boolean(Number(row.active)),
    companyAccessMode: row.company_access_mode, companyCnpjs: parse(row.company_cnpjs, []),
    moduleGrants: parse(row.module_grants, {}) };
}

function fiscalPerson(row, explicit = false) {
  const user = account(row);
  return Boolean(user && canPerform(user, 'fiscal', 'fiscalDocumentsRead')
    && (!explicit || LEVELS.includes(grantLevel(user.moduleGrants.fiscal))));
}

function owns(row, client, assignedIds) {
  return fiscalPerson(row) && !Number(row.blocked_by_visibility)
    && (assignedIds.includes(row.id) || Boolean(client.cnpj && parse(row.company_cnpjs, []).includes(client.cnpj)));
}

function revision(row, client, assignedIds) {
  return createHash('sha256').update(JSON.stringify({ clientId: client.id, userId: row.id,
    inPortfolio: Boolean(client.cnpj && parse(row.company_cnpjs, []).includes(client.cnpj)),
    assignedIds: [...assignedIds].sort() })).digest('hex');
}

async function state(clients, user, client, { candidates = false } = {}) {
  const rows = clients.platformStore.rows.bind(clients.platformStore);
  const [assigned, people] = await Promise.all([
    rows('SELECT user_id FROM platform_client_responsibles WHERE client_id=? ORDER BY user_id', [client.id]),
    rows('SELECT ' + userColumns + ',EXISTS (SELECT 1 FROM platform_client_restrictions r'
      + ' WHERE r.client_id=? AND NOT EXISTS (SELECT 1 FROM platform_client_visibility_members v'
      + ' WHERE v.client_id=r.client_id AND v.user_id=u.id)) AS blocked_by_visibility FROM platform_users u'
      + (candidates ? ' WHERE u.active=1 OR u.id=?' : ' WHERE u.id=? OR JSON_CONTAINS(u.company_cnpjs,JSON_QUOTE(?))'
        + ' OR EXISTS (SELECT 1 FROM platform_client_responsibles a WHERE a.client_id=? AND a.user_id=u.id)')
      + ' ORDER BY u.name,u.id', candidates ? [client.id, user._id] : [client.id, user._id, client.cnpj ?? '', client.id]),
  ]);
  const assignedIds = assigned.map(row => row.user_id);
  const actor = people.find(row => row.id === user._id);
  return { assignedIds, people, actor,
    portfolio: { responsibles: people.filter(row => owns(row, client, assignedIds)).map(person) },
    canTransfer: Boolean(client.active && client.type === 'pj' && actor && owns(actor, client, assignedIds)) };
}

export async function fiscalCompanyPermissions(clients, user, client) {
  const canConfigure = directoryPermissions(user).edit;
  if (!clients.platformStore?.rows) return { permissions: { canConfigure, canTransferPortfolio: false }, portfolio: { responsibles: [] } };
  const current = await state(clients, user, client);
  return { permissions: { canConfigure, canTransferPortfolio: current.canTransfer }, portfolio: current.portfolio };
}

export async function portfolioTransferOptions(clients, user, client) {
  const current = await state(clients, user, client, { candidates: true });
  if (!current.canTransfer) throw forbidden();
  return { people: current.people.filter(row => row.id !== user._id && fiscalPerson(row, true)
      && !Number(row.blocked_by_visibility) && (client.cnpj || hasAllCompanyAccess(account(row))))
    .map(row => ({ ...person(row), sector: 'Fiscal' })),
  revision: revision(current.actor, client, current.assignedIds), portfolio: current.portfolio, canTransfer: true };
}

export function portfolioTransferInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['targetUserId', 'revision'].includes(key))
    || typeof input.targetUserId !== 'string' || !uuid.test(input.targetUserId)
    || typeof input.revision !== 'string' || !/^[a-f\d]{64}$/.test(input.revision)) {
    throw new ApiError(400, 'PORTFOLIO_TRANSFER_INPUT', 'Selecione uma pessoa do Fiscal e reabra a transferência para conferir a carteira atual.');
  }
  return { targetUserId: input.targetUserId.toLowerCase(), revision: input.revision };
}

export async function transferPortfolio(clients, user, client, input) {
  const selection = portfolioTransferInput(input);
  if (selection.targetUserId === user._id) throw new ApiError(400, 'PORTFOLIO_TRANSFER_TARGET', 'Escolha outra pessoa do Fiscal.');
  return clients.platformStore.transaction(async connection => {
    const current = await clients.find(connection, client.id, true, true);
    if (!current || !current.active || current.type !== 'pj') throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Empresa não encontrada.');
    await assertVisibilityMember(connection, current.id, user._id);
    const [assignments] = await connection.execute('SELECT user_id FROM platform_client_responsibles WHERE client_id=? ORDER BY user_id FOR UPDATE', [current.id]);
    const assignedIds = assignments.map(row => row.user_id);
    const [people] = await connection.execute('SELECT ' + userColumns + ' FROM platform_users u WHERE u.id IN (?,?) ORDER BY u.id FOR UPDATE',
      [user._id, selection.targetUserId]);
    const actor = people.find(row => row.id === user._id);
    const target = people.find(row => row.id === selection.targetUserId);
    if (!actor || !owns(actor, current, assignedIds)) throw forbidden();
    if (selection.revision !== revision(actor, current, assignedIds)) {
      throw new ApiError(409, 'STALE_PORTFOLIO', 'A carteira foi alterada. Reabra a transferência antes de continuar.');
    }
    if (!target || !fiscalPerson(target, true) || (!current.cnpj && !hasAllCompanyAccess(account(target)))) {
      throw new ApiError(400, 'PORTFOLIO_TRANSFER_TARGET', 'Selecione outra pessoa ativa do Fiscal com acesso a esta empresa.');
    }
    await assertVisibilityMember(connection, current.id, target.id);
    const actorCompanies = parse(actor.company_cnpjs, []), targetCompanies = parse(target.company_cnpjs, []);
    if (current.cnpj && !targetCompanies.includes(current.cnpj) && targetCompanies.length >= 1000) {
      throw new ApiError(409, 'PORTFOLIO_LIMIT', 'A carteira da pessoa selecionada atingiu o limite de empresas.');
    }
    if (current.cnpj && actorCompanies.includes(current.cnpj)) {
      await connection.execute('UPDATE platform_users SET company_cnpjs=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?',
        [JSON.stringify(actorCompanies.filter(cnpj => cnpj !== current.cnpj)), actor.id]);
    }
    if (current.cnpj && !targetCompanies.includes(current.cnpj)) {
      await connection.execute('UPDATE platform_users SET company_cnpjs=?,updated_at=UTC_TIMESTAMP(3) WHERE id=?',
        [JSON.stringify([...targetCompanies, current.cnpj]), target.id]);
    }
    if (assignedIds.includes(actor.id)) {
      await connection.execute('DELETE FROM platform_client_responsibles WHERE client_id=? AND user_id=?', [current.id, actor.id]);
    }
    // Preserve the other departments' assignments and give the new owner an explicit, durable responsibility.
    await connection.execute('INSERT IGNORE INTO platform_client_responsibles (client_id,user_id) VALUES (?,?)', [current.id, target.id]);
    const transferredAt = new Date().toISOString();
    await clients.platformStore.insertAudit(connection, 'client.portfolio.transfer', actor.id, current.id,
      { fromUserId: actor.id, fromName: actor.name, toUserId: target.id, toName: target.name, actorId: actor.id,
        companyCnpj: current.cnpj, transferredAt });
    return { transferredTo: person(target), transferredAt };
  });
}

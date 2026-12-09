import { ApiError } from '../api/validation.mjs';
import { requireClientAdministrator } from './admin-session-store.mjs';
import { CLIENT_COMPANY_UUID, companyId } from './branch-context.mjs';

export async function handleBranchManagement({ req, res, suffix = '', principalId, actor, branchStore, readBody, send, verifyScope }) {
  requireClientAdministrator(actor);
  if (!branchStore) throw new ApiError(503, 'CLIENT_BRANCH_UNAVAILABLE', 'O gerenciamento de filiais está temporariamente indisponível.');
  const query = new URL(req.url, 'http://localhost').searchParams;
  const allowed = new Set(['empresa', 'admin', 'assist', ...(suffix === '/search' ? ['q'] : [])]);
  if ([...query.keys()].some(key => !allowed.has(key) || query.getAll(key).length > 1)) {
    throw new ApiError(400, 'CLIENT_BRANCH_INPUT', 'Revise a solicitação de filiais.');
  }
  if (!suffix && req.method === 'GET') return send(res, 200, await branchStore.management(principalId, actor));
  if (suffix === '/search' && req.method === 'GET') return send(res, 200, await branchStore.search(principalId, actor, query.get('q') || ''));
  if (!suffix && req.method === 'POST') {
    const input = await readBody(req, 1024);
    if (Object.keys(input).length !== 1 || !Object.hasOwn(input, 'branchId')) {
      throw new ApiError(400, 'CLIENT_BRANCH_INPUT', 'Selecione somente a filial que deseja vincular.');
    }
    return send(res, 201, await branchStore.add(principalId, companyId(input.branchId), actor, verifyScope));
  }
  const id = suffix.startsWith('/') ? suffix.slice(1) : '';
  if (req.method === 'DELETE' && CLIENT_COMPANY_UUID.test(id)) {
    return send(res, 200, await branchStore.remove(principalId, companyId(id), actor, verifyScope));
  }
  throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use uma operação válida para gerenciar as filiais.');
}

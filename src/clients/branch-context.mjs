import { ApiError } from '../api/validation.mjs';

export const CLIENT_BRANCH_LIMIT = 50;
export const CLIENT_COMPANY_UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function companyContextDenied() {
  return new ApiError(403, 'CLIENT_COMPANY_FORBIDDEN', 'Esta empresa não está mais disponível para este acesso. Volte à empresa principal ou consulte a Maximum.');
}

export function companyId(value) {
  if (typeof value !== 'string' || !CLIENT_COMPANY_UUID.test(value)) {
    throw new ApiError(400, 'CLIENT_COMPANY_INPUT', 'Selecione uma empresa válida.');
  }
  return value.toLowerCase();
}

// The cookie always identifies the original account. A tab must identify its
// target on every request, including native image and attachment requests.
export function requestedClientCompany(req) {
  const query = new URL(req.url, 'http://localhost').searchParams;
  const header = req.headers['x-client-company'];
  const parameter = query.get('empresa');
  if (query.getAll('empresa').length > 1) throw new ApiError(400, 'CLIENT_COMPANY_INPUT', 'A empresa foi informada mais de uma vez.');
  if (header === undefined && parameter === null) return null;
  const selected = companyId(header ?? parameter);
  if (header !== undefined && parameter !== null && selected !== companyId(parameter)) {
    throw new ApiError(400, 'CLIENT_COMPANY_INPUT', 'A empresa do endereço difere da empresa selecionada.');
  }
  return selected;
}

export function branchCompanyView(client) {
  return { id: client.id, name: client.nickname || client.name, document: client.document, code: client.code ?? null };
}

export function validateBranchLink(rows, principalId, branchId, limit = CLIENT_BRANCH_LIMIT) {
  if (principalId === branchId) throw new ApiError(400, 'CLIENT_BRANCH_SELF', 'Uma empresa não pode ser filial dela mesma.');
  if (rows.some(row => row.principal_id === principalId && row.branch_id === branchId)) {
    throw new ApiError(409, 'CLIENT_BRANCH_EXISTS', 'Esta filial já está vinculada à empresa principal.');
  }
  if (rows.some(row => row.branch_id === principalId)) {
    throw new ApiError(409, 'CLIENT_BRANCH_NOT_PRINCIPAL', 'Esta empresa já é uma filial. Gerencie os vínculos pela matriz.');
  }
  if (rows.some(row => row.branch_id === branchId)) {
    throw new ApiError(409, 'CLIENT_BRANCH_ALREADY_LINKED', 'Esta filial já possui uma empresa principal. Remova o vínculo anterior antes de vinculá-la novamente.');
  }
  if (rows.some(row => row.principal_id === branchId)) {
    throw new ApiError(409, 'CLIENT_BRANCH_HIERARCHY', 'Uma empresa que possui filiais não pode ser vinculada como filial.');
  }
  if (rows.filter(row => row.principal_id === principalId).length >= limit) {
    throw new ApiError(409, 'CLIENT_BRANCH_LIMIT', `Cada empresa principal pode ter até ${limit} filiais autorizadas.`);
  }
}

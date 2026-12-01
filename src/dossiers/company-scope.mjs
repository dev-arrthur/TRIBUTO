import { canAccessCompany, companyScope } from '../platform/policy.mjs';
import { visibleIdentity } from '../clients/visibility.mjs';

// Dossiês também aceitam o CNPJ alfanumérico de uma PJ cadastrada fora da base fiscal numérica.
function memberDossierCompanies(user) {
  const fiscal = companyScope(user) ?? [];
  const standalone = user.active && user.companyAccessMode === 'all' ? user.visibleStandaloneCnpjs ?? [] : [];
  return [...fiscal, ...standalone].filter(document => visibleIdentity(user, document));
}

export function dossierCompanyFilter(user, values, includeUnbound = false) {
  if (user.role === 'admin') {
    const hidden = user.hiddenCompanyDocuments || [];
    if (!hidden.length) return '1=1';
    values.push(...hidden);
    const visible = `company_cnpj NOT IN (${hidden.map(() => '?').join(',')})`;
    return includeUnbound ? `(company_cnpj IS NULL OR ${visible})` : visible;
  }
  const companies = memberDossierCompanies(user);
  if (!companies.length) return '1=0';
  values.push(...companies);
  return `company_cnpj IN (${companies.map(() => '?').join(',')})`;
}

export function canAccessDossierCompany(user, document) {
  if (!user?.active || !document || !visibleIdentity(user, document)) return false;
  return canAccessCompany(user, document) ||
    (user.companyAccessMode === 'all' && Boolean(user.visibleStandaloneCnpjs?.includes(document)));
}

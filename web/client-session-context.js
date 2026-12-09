const COMPANY_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// O modo é explícito: uma URL administrativa inválida nunca cai na sessão
// normal de outro cliente que esteja autenticado no mesmo navegador.
export function clientSessionHeaders({ assistMode = false, adminMode = false, adminCompanyId = null, clientCompanyId = null } = {}) {
  if (adminMode || adminCompanyId !== null) return {
    'x-client-admin': '1',
    'x-client-admin-company': COMPANY_ID.test(adminCompanyId || '') ? adminCompanyId : '',
  };
  if (assistMode) return { 'x-client-assist': '1' };
  return clientCompanyId === null ? {} : { 'x-client-company': COMPANY_ID.test(clientCompanyId || '') ? clientCompanyId : '' };
}

export function clientResourceUrl(path, { assistMode = false, adminCompanyId = null, clientCompanyId = null } = {}) {
  if (typeof path !== 'string' || !path.startsWith('/v1/client/')) throw new Error('Arquivo do portal inválido.');
  const url = new URL(path, 'https://maximum.invalid');
  if (url.origin !== 'https://maximum.invalid' || !url.pathname.startsWith('/v1/client/')) throw new Error('Arquivo do portal inválido.');
  url.searchParams.delete('admin');
  url.searchParams.delete('empresa');
  url.searchParams.delete('assist');
  if (adminCompanyId !== null) {
    if (!COMPANY_ID.test(adminCompanyId)) throw new Error('Selecione uma empresa válida para acessar o arquivo.');
    url.searchParams.set('admin', '1');
    url.searchParams.set('empresa', adminCompanyId);
  } else if (assistMode) url.searchParams.set('assist', '1');
  else if (clientCompanyId !== null) {
    if (!COMPANY_ID.test(clientCompanyId)) throw new Error('Selecione uma empresa válida para acessar o arquivo.');
    url.searchParams.set('empresa', clientCompanyId);
  }
  return url.pathname + url.search + url.hash;
}

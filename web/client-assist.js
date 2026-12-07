/**
 * Entra diretamente no painel do cliente selecionado, usando a sessão autenticada
 * de um administrador Maximum. Não solicita nem utiliza a senha do cliente.
 * A API decide autorização, escopo, expiração e grava a auditoria.
 */
export const ASSISTED_PORTAL_URL = '/cliente?assist=1';

export async function openClientAssistance(request, clientId, navigate = url => window.location.assign(url)) {
  if (typeof clientId !== 'string' || !/^[a-f0-9-]{36}$/i.test(clientId)) {
    throw new Error('Selecione uma empresa válida para acessar o portal.');
  }
  const response = await request('/clients/' + encodeURIComponent(clientId) + '/access/assist', {
    method: 'POST', body: {},
  });
  if (response?.portalUrl !== ASSISTED_PORTAL_URL || response?.readOnly !== true) {
    throw new Error('Não foi possível validar a sessão assistida. Tente novamente.');
  }
  // Navegar na mesma aba evita bloqueio de pop-up e impede cair no login comum.
  navigate(ASSISTED_PORTAL_URL);
  return response;
}

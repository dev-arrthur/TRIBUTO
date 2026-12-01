import { ApiError } from '../api/validation.mjs';
import { visibleIdentity } from '../clients/visibility.mjs';
import { canReadFiscalClient } from '../clients/fiscal-reader.mjs';
import { canPerform } from '../platform/policy.mjs';
import { acceptsFiscalProvider } from './agent-profiles.mjs';
import { QUESTOR_MODELS, QUESTOR_PROVIDERS } from './questor-validation.mjs';

const fail = (status, code, message) => { throw new ApiError(status, code, message); };
const companyPath = /^\/fiscal\/questor\/companies\/(\d{14}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/(status|sync\/(NFE|NFCE|CTE|NFSE))$/i;

/** Authentication is performed by the API's existing resolveAgent boundary. */
export function createQuestorAgentRouter({ store, clientSchedules } = {}) {
  return async ({ req, res, route, agent, assignedJobs, send, readJson }) => {
    if (!['/v1/agent/questor/jobs', '/v1/agent/questor/batches'].includes(route)) return false;
    if (!agent?.id) fail(401, 'UNAUTHORIZED', 'Agente não autenticado.');
    if (agent.installationProfile === 'zen') fail(403, 'QUESTOR_PROFILE', 'Esta instalação consulta o cadastro de empresas no Novo ZEN.');
    const query = new URL(req.url, 'http://localhost').searchParams;
    if (route.endsWith('/jobs')) {
      if (req.method !== 'GET') fail(405, 'QUESTOR_METHOD', 'Use GET para consultar os vínculos Questor.');
      if ([...query.keys()].some(key => !['provider', 'companyCnpj', 'source'].includes(key) || query.getAll(key).length !== 1) || query.getAll('provider').length !== 1 || !QUESTOR_PROVIDERS.has(query.get('provider'))) {
        fail(400, 'INVALID_QUESTOR_PROVIDER', 'Informe a origem Questor e somente os filtros permitidos.');
      }
      if (!acceptsFiscalProvider(agent.installationProfile, query.get('provider'))) fail(403, 'QUESTOR_PROFILE', 'A origem da consulta fiscal não corresponde à instalação.');
      const scoped = query.has('companyCnpj') || query.has('source');
      if (scoped && (!/^\d{14}$/.test(query.get('companyCnpj') || '') || !QUESTOR_MODELS.has(query.get('source')))) {
        fail(400, 'INVALID_QUESTOR_QUERY', 'Informe companyCnpj e source juntos para consultar um vínculo.');
      }
      const selected = scoped ? (assignedJobs || []).filter(job => job.companyCnpj === query.get('companyCnpj') && job.source === query.get('source')) : assignedJobs;
      const jobs = await store.jobs(agent, { assignedJobs: selected, provider: query.get('provider'), clientSchedules });
      send(res, 200, { jobs });
      return true;
    }
    if (req.method !== 'POST') fail(405, 'QUESTOR_METHOD', 'Use POST para sincronizar os metadados Questor.');
    if ([...query.keys()].length) fail(400, 'INVALID_QUESTOR_QUERY', 'O recebimento de lotes Questor não utiliza filtros.');
    const batch = await readJson(req, 1_000_000);
    if (!acceptsFiscalProvider(agent.installationProfile, batch?.provider)) fail(403, 'QUESTOR_PROFILE', 'A origem do lote fiscal não corresponde à instalação.');
    const receipt = await store.commitBatch(agent.id, batch, agent.installationProfile);
    const { existed, ...ack } = receipt;
    send(res, existed ? 200 : 201, ack);
    return true;
  };
}

export function createQuestorPlatformRouter({ store, clients } = {}) {
  return async ({ req, res, route, user, send }) => {
    const match = companyPath.exec(route);
    if (!match) return false;
    const source = match[3];
    if (req.method !== (source ? 'POST' : 'GET')) fail(405, 'QUESTOR_METHOD', 'Método inválido para esta operação Questor.');
    if (new URL(req.url, 'http://localhost').search) fail(400, 'INVALID_QUESTOR_QUERY', 'Consulte a empresa sem filtros adicionais.');
    if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead')) fail(403, 'FORBIDDEN', 'Sem acesso à consulta fiscal.');
    const key = match[1];
    if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    const client = await clients.get(key);
    if (!client || client.active === false || !canReadFiscalClient(user, client)) {
      fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    }
    const manage = user.role === 'admin' || canPerform(user, 'fiscal', 'workItemUpdate');
    if (source) {
      if (!manage) fail(403, 'FORBIDDEN', 'Sem permissão para solicitar coletas fiscais.');
      send(res, 202, await store.requestSync(client, source.toUpperCase(), user));
    } else {
      send(res, 200, {...await store.status(client), canRequestSync: manage});
    }
    return true;
  };
}

import { ApiError } from '../api/validation.mjs';
import { canAccessCompany, canPerform } from '../platform/policy.mjs';
import { visibleIdentity } from '../clients/visibility.mjs';
import { canReadFiscalClient } from '../clients/fiscal-reader.mjs';
import { gobCatalog, gobPanel } from './gob-catalog.mjs';
import { createGobService } from './gob-service.mjs';
export { gobRecord } from './gob-service.mjs';

const companyPath = /^\/fiscal\/gob\/companies\/(\d{11}|\d{14}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/([a-z][a-z0-9-]{0,70})$/i;
const fail = (status, code, message) => { throw new ApiError(status, code, message); };

function filters(req) {
  const query = new URL(req.url, 'http://localhost').searchParams;
  if ([...query.keys()].some(key => !['page', 'limit'].includes(key) || query.getAll(key).length !== 1)) fail(400, 'INVALID_GOB_FILTER', 'Revise os filtros da consulta GOB.');
  const output = {};
  for (const [key, fallback, maximum] of [['page', 1, 10000], ['limit', 25, 100]]) {
    const value = query.get(key) ?? String(fallback);
    if (!/^[1-9]\d*$/.test(value) || Number(value) > maximum) fail(400, 'INVALID_GOB_FILTER', 'Revise os filtros da consulta GOB.');
    output[key] = Number(value);
  }
  return output;
}
const canCollect = user => user.role === 'admin' || canPerform(user, 'fiscal', 'workItemUpdate');

export function createGobRouter({ clients, requester, service = createGobService({ requester }), collection } = {}) {
  async function companyFor(user, key) {
    if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    if (/^\d{14}$/.test(key) && !canAccessCompany(user, key)) fail(403, 'FORBIDDEN', 'Sem acesso ao Fiscal desta empresa.');
    const client = await clients.get(key);
    if (!client || client.active === false || !canReadFiscalClient(user, client)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    return client;
  }
  return async ({ req, res, route, user, send, readBody = async () => ({}) }) => {
    if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead')) fail(403, 'FORBIDDEN', 'Sem acesso à consulta fiscal.');
    const match = companyPath.exec(route);
    const operation = match?.[2];
    if (req.method !== 'GET' && !(req.method === 'POST' && operation === 'collect' && collection)) fail(405, 'GOB_READ_ONLY', 'A integração GOB está disponível apenas para consulta.');
    if (route === '/fiscal/gob/status') {
      if (new URL(req.url, 'http://localhost').search) fail(400, 'INVALID_GOB_FILTER', 'A configuração não recebe filtros.');
      return send(res, 200, { configured: service.configured, source: 'GOB', status: service.configured ? 'configured' : 'not_configured',
        collectionEnabled: Boolean(collection), catalog: gobCatalog.map(({ id, label, supported, reason }) => ({ id, label, supported, reason })) });
    }
    if (!match) fail(404, 'NOT_FOUND', 'Consulta GOB não encontrada.');
    const [, key, panelId] = match;
    const control = ['collect', 'collection'].includes(panelId);
    if (control) {
      if (!collection) fail(503, 'GOB_COLLECTION_UNAVAILABLE', 'A coleta automática ainda não está disponível nesta instalação.');
      if (new URL(req.url, 'http://localhost').search) fail(400, 'INVALID_GOB_FILTER', 'O controle da coleta utiliza a empresa selecionada.');
      if ((panelId === 'collect') !== (req.method === 'POST')) fail(405, 'GOB_METHOD', 'Método não permitido para esta operação.');
    }
    const panel = control ? null : gobPanel(panelId);
    if (!control && !panel) fail(404, 'NOT_FOUND', 'Consulta GOB não encontrada.');
    const options = control ? null : filters(req);
    const client = await companyFor(user, key);
    if (control) {
      if (panelId === 'collect') {
        if (!canAccessCompany(user, client.cnpj)) fail(403, 'FORBIDDEN', 'Coleta indisponível para esta empresa.');
        const input = await readBody(req, 1024);
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'reason') ||
          !['manual', 'open'].includes(input.reason ?? 'manual')) fail(400, 'GOB_COLLECTION_INPUT', 'Revise a solicitação de coleta.');
        const reason = input.reason ?? 'manual';
        if (reason === 'manual' && !canCollect(user)) fail(403, 'FORBIDDEN', 'Sem permissão para solicitar uma coleta manual desta empresa.');
        await collection.request(client, { reason, actorId: user._id });
      }
      return send(res, panelId === 'collect' ? 202 : 200, { ...await collection.status(client),
        canCollect: Boolean(service.configured && canCollect(user) && canAccessCompany(user, client.cnpj)) });
    }
    if (collection && panel.supported) {
      const cached = await collection.read(client, panel, options);
      if (cached) return send(res, 200, cached);
    }
    return send(res, 200, await service.readPanel(client, panel, options));
  };
}

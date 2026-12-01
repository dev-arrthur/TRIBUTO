import { gobScanStatus } from './gob-scan-control.mjs';
import { gobAllowsAttachments } from './gob-attachments.mjs';
import { sendAttachment } from '../api/file-types.mjs';
import { ApiError } from '../api/validation.mjs';
import { canAccessCompany, canPerform } from '../platform/policy.mjs';
import { assertVisibilityMember, visibleIdentity } from '../clients/visibility.mjs';
import { canReadFiscalClient } from '../clients/fiscal-reader.mjs';
import { gobCatalog, gobPanel } from './gob-catalog.mjs';
import { createGobService } from './gob-service.mjs';
export { gobRecord } from './gob-service.mjs';

const companyPath = /^\/fiscal\/gob\/companies\/(\d{11}|\d{14}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/([a-z][a-z0-9-]{0,70})(?:\/records\/([a-z\d_-]{1,128})\/attachments(?:\/([a-z\d_-]{1,128}))?)?$/i;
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

function attachmentAction(req, fileId) {
  const params = new URL(req.url, 'http://localhost').searchParams;
  if (!params.size) return null;
  const action = fileId ? 'view' : 'examinar';
  if (params.size !== 1 || params.get(action) !== '1') {
    fail(400, 'INVALID_GOB_FILTER', 'Opção de visualização de documento inválida.');
  }
  return action;
}

function sendGobFile(res, file, view) {
  const previewable = ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.mimeType);
  if (!view || !previewable) return sendAttachment(res, { ...file, size: file.data.length });
  const name = encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16));
  res.writeHead(200, {
    'content-type': file.mimeType, 'content-length': file.data.length,
    'content-disposition': `inline; filename="documento"; filename*=UTF-8''${name}`,
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox; frame-ancestors 'self'",
    'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer',
  });
  res.end(file.data);
}

async function documentFor(client, panel, recordId, fileId, { service, store, actorId, examine }) {
  const cached = store ? await store.recordAttachments(client, panel, recordId) : null;
  const missing = () => fail(404, 'GOB_ATTACHMENT_NOT_FOUND', 'Documento não encontrado neste registro.');
  if (cached?.checked && !examine) {
    if (!fileId) return { attachments: cached.attachments };
    if (!cached.attachments.some(ref => ref.id === fileId)) return missing();
    const saved = await store.readAttachedFile(client, cached.accountId, fileId);
    if (saved) return saved;
  }
  // A metadata snapshot authorizes serving our saved copy. Fetching new bytes always
  // requires a fresh confirmation of the account, parent record and attachment.
  const live = store && !cached ? await store.liveFileRefs(client, panel, recordId) : null;
  if (fileId && live?.attachments.some(ref => ref.id === fileId)) {
    const saved = await store.readAttachedFile(client, live.accountId, fileId);
    if (saved) return saved;
  }
  let verified;
  try {
    verified = await service.readRecordAttachments(client, panel, recordId);
  } catch (error) {
    // An unavailable provider cannot enumerate the remainder. Only expose documents already attached here.
    if (!fileId && live?.attachments.length && ['GOB_NOT_CONFIGURED', 'GOB_UNAVAILABLE', 'GOB_TIMEOUT', 'GOB_RATE_LIMITED'].includes(error.code)) {
      return { attachments: live.attachments, partial: true };
    }
    throw error;
  }
  if (cached?.accountId && verified.accountId !== cached.accountId) {
    fail(409, 'GOB_ACCOUNT_CHANGED', 'O vínculo do cadastro GOB mudou. Atualize a coleta da empresa.');
  }
  const details = !verified.attachments.length && verified.attachmentFields?.length ? { attachmentFields: verified.attachmentFields } : {};
  if (store && cached) await store.rememberAttachmentRefs(client, panel, recordId, cached, verified);
  if (!fileId) return { attachments: verified.attachments, ...details };
  const ref = verified.attachments.find(item => item.id === fileId);
  if (!ref) return missing();
  const saved = store && !cached?.checked ? await store.readAttachedFile(client, verified.accountId, fileId) : null;
  const file = saved || await service.downloadAttachment(ref);
  if (store) await store.saveAttachedFile(client, verified.accountId, fileId, file, actorId, {
    entity: panel.entity, recordId, obligation: verified.obligation ?? panel.obligation ?? null,
  });
  return file;
}

export function createGobRouter({ clients, requester, service = createGobService({ requester }), collection } = {}) {
  async function companyFor(user, key) {
    if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    if (/^\d{14}$/.test(key) && !canAccessCompany(user, key)) fail(403, 'FORBIDDEN', 'Sem acesso ao Fiscal desta empresa.');
    const client = await clients.get(key);
    if (!client || client.active === false || !canReadFiscalClient(user, client)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    return client;
  }
  async function recheckDocumentAccess(user, key, client) {
    const current = await companyFor(user, key);
    if (current.id !== client.id || (current.document || current.cnpj) !== (client.document || client.cnpj)) {
      fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    }
    // Long downloads and index queries must respect changes to the restricted audience made in flight.
    if (clients.pool) await assertVisibilityMember(clients.pool, current.id, user._id);
  }
  return async ({ req, res, route, user, send, readBody = async () => ({}) }) => {
    if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead')) fail(403, 'FORBIDDEN', 'Sem acesso à consulta fiscal.');
    const scanSuffix = '/documentos-gob/conferencia';
    if (route.endsWith(scanSuffix)) {
      const scoped = companyPath.exec(route.slice(0, -'/conferencia'.length));
      if (!scoped || scoped[2] !== 'documentos-gob') fail(404,'NOT_FOUND','Empresa não encontrada.');
      if (!collection) fail(503,'GOB_COLLECTION_UNAVAILABLE','A conferência de documentos está indisponível.');
      if (new URL(req.url,'http://localhost').search) fail(400,'INVALID_GOB_FILTER','O controle da conferência usa a empresa selecionada.');
      if (!['GET','POST'].includes(req.method)) fail(405,'GOB_METHOD','Método indisponível para a conferência de documentos.');
      const client = await companyFor(user,scoped[1]);
      const canScan = Boolean(collection.configured && canCollect(user));
      if (req.method === 'POST') {
        if (!canCollect(user)) fail(403,'FORBIDDEN','Sem permissão para solicitar a conferência de documentos.');
        const input = await readBody(req,1024);
        if (!input || Object.keys(input).length !== 1 || !['start','pause','resume'].includes(input.action)) {
          fail(400,'GOB_SCAN_ACTION','Selecione uma ação de conferência válida.');
        }
        await collection.controlScan(client,input.action,user._id);
      }
      const result = await gobScanStatus(collection,client,canScan);
      await recheckDocumentAccess(user,scoped[1],client);
      return send(res,req.method === 'POST' ? 202 : 200,result);
    }
    const match = companyPath.exec(route);
    const operation = match?.[2];
    if (req.method !== 'GET' && !(req.method === 'POST' && operation === 'collect' && collection)) fail(405, 'GOB_READ_ONLY', 'A integração GOB está disponível apenas para consulta.');
    if (route === '/fiscal/gob/status') {
      if (new URL(req.url, 'http://localhost').search) fail(400, 'INVALID_GOB_FILTER', 'A configuração não recebe filtros.');
      return send(res, 200, { configured: service.configured, source: 'GOB', status: service.configured ? 'configured' : 'not_configured',
        collectionEnabled: Boolean(collection), catalog: gobCatalog.map(({ id, label, supported, reason }) => ({ id, label, supported, reason })) });
    }
    if (!match) fail(404, 'NOT_FOUND', 'Consulta GOB não encontrada.');
    const [, key, panelId, recordId, fileId] = match;
    if (recordId) {
      const panel = gobPanel(panelId);
      if (req.method !== 'GET') fail(405, 'GOB_READ_ONLY', 'A leitura de anexos utiliza GET.');
      if (!panel?.supported || !gobAllowsAttachments(panel.entity)) {
        fail(404, 'NOT_FOUND', 'Consulta de documentos indisponível para esta área.');
      }
      const action = attachmentAction(req, fileId);
      const client = await companyFor(user, key);
      const result = await documentFor(client, panel, recordId, fileId, { service, store: collection?.store, actorId: user._id, examine: action === 'examinar' });
      await recheckDocumentAccess(user, key, client);
      return fileId ? sendGobFile(res, result, action === 'view') : send(res, 200, result);
    }
    if (panelId === 'documentos-gob') {
      const options = filters(req);
      const client = await companyFor(user, key);
      if (!collection) fail(503, 'GOB_COLLECTION_UNAVAILABLE', 'O índice de documentos ainda não está disponível nesta instalação.');
      const result = await collection.listFiles(client, options);
      await recheckDocumentAccess(user, key, client);
      return send(res, 200, result);
    }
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

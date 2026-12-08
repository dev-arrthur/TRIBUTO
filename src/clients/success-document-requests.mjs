import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';
import { listDirectory, requireDirectoryClient } from './directory-admin.mjs';
import { sendAttachment } from '../chat/attachments.mjs';
import { attachmentMime } from '../api/file-types.mjs';

const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const BASE = '/clients/success/document-requests';
const ROUTE = new RegExp('^' + BASE + '(?:/(' + UUID + ')(?:/(' + UUID + ')(?:/(file|preview))?)?)?$', 'i');
const PROFILE_ROUTE = new RegExp('^' + BASE + '/(' + UUID + ')/profile$', 'i');
const SUMMARY_ROUTE = new RegExp('^' + BASE + '/(' + UUID + ')/summary
const MODULE = 'sucesso-do-cliente';

function requirePermission(user, action) {
  if (!canPerform(user, MODULE, action)) {
    throw new ApiError(403, 'FORBIDDEN', 'Sem permissão no Sucesso do Cliente para esta operação.');
  }
}

export async function handleSuccessDocumentRequests({ req, res, route, user, send, readBody }, clients, documentRequests) {
  const match = ROUTE.exec(route);
  const profileMatch = PROFILE_ROUTE.exec(route);
  const summaryMatch = SUMMARY_ROUTE.exec(route);
  const versionMatch = VERSION_ROUTE.exec(route);
  if (!match && !profileMatch && !summaryMatch && !versionMatch) return false;
  if (!documentRequests) {
    throw new ApiError(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações temporariamente indisponíveis.');
  }
  requirePermission(user, 'clientDocumentRead');
  const [, id, requestId, file] = match || (versionMatch
    ? [null,versionMatch[1],versionMatch[2],versionMatch[4]]
    : [null, (profileMatch || summaryMatch)[1], null, null]);

  if (!id && req.method === 'GET') {
    const directory = await listDirectory(clients, user);
    return send(res, 200, { clients: directory.map(c => ({
      id:c.id, name:c.name, code:c.code, document:c.document,
      active:Boolean(c.active), documentsEnabled:null,
    })) });
  }
  if (!id) throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');

  const client = await requireDirectoryClient(clients, user, await clients.get(id));
  const verifyScope = connection => requireDirectoryClient(clients, user, client, connection);

  if (profileMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, { client: {
      id:client.id, name:client.name, code:client.code, document:client.document,
      active:Boolean(client.active),
      documentsEnabled:Array.isArray(client.modules) && client.modules.includes('documentos'),
    } });
  }
  if (summaryMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, await documentRequests.summary(client.id, 'sucesso'));
  }
  if (!requestId && req.method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const page = Number(params.get('page') || 1);
    const status = params.get('status') || null;
    if (status && !['pendente','enviado','aguardando-aprovacao','recebido','em-analise','concluido','correcao-solicitada'].includes(status)) {
      throw new ApiError(400, 'DOCUMENT_REQUEST_STATUS', 'Filtro de situação inválido.');
    }
    return send(res, 200, await documentRequests.list(client.id, page, 'sucesso', status));
  }
  if (!requestId && req.method === 'POST') {
    requirePermission(user, 'clientDocumentCreate');
    if (!client.active || !Array.isArray(client.modules) || !client.modules.includes('documentos')) {
      throw new ApiError(409, 'CLIENT_MODULE_DISABLED', 'Ative a empresa e o módulo Documentos no APP Cliente.');
    }
    const input = await readBody(req, 4096);
    return send(res, 201, { request: await documentRequests.create(client.id, {
      ...input, department:'sucesso',
    }, user._id, verifyScope) });
  }
  if (requestId && !file && req.method === 'GET') {
    return send(res, 200, await documentRequests.detail(client.id,requestId,'sucesso'));
  }
  if (requestId && file && ['GET','HEAD'].includes(req.method)) {
    const attachment = await documentRequests.getFile(client.id, requestId, 'sucesso',versionMatch?.[3] || null);
    if (!attachment) throw new ApiError(404, 'FILE_NOT_FOUND', 'Documento ainda não enviado.');
    if (file === 'preview') {
      const mime=attachmentMime(attachment.name,attachment.data);
      if (!['application/pdf','image/png','image/jpeg','image/webp','text/plain','text/csv'].includes(mime)) {
        throw new ApiError(415,'DOCUMENT_PREVIEW_NOT_SUPPORTED',
          'Este formato pode ser baixado, mas não possui visualização segura no navegador.');
      }
      const filename=encodeURIComponent(attachment.name.toWellFormed());
      res.writeHead(200,{
        'content-type':mime.startsWith('text/')?'text/plain; charset=utf-8':mime,
        'content-length':attachment.size,
        'content-disposition':"inline; filename*=UTF-8''"+filename,
        'cache-control':'no-store','x-content-type-options':'nosniff',
        'x-frame-options':'SAMEORIGIN','cross-origin-resource-policy':'same-origin',
        'content-security-policy':"default-src 'none'; script-src 'none'; object-src 'none'; sandbox",
      });
      res.end(req.method==='HEAD'?undefined:attachment.data);
      return true;
    }
    return sendAttachment(res, attachment, req.method === 'HEAD');
  }
  if (requestId && !file && req.method === 'PATCH') {
    requirePermission(user, 'clientDocumentManage');
    const { status, note } = await readBody(req, 2048);
    return send(res, 200, await documentRequests.updateStatus(
      client.id, requestId, status, user._id, verifyScope, 'sucesso', note
    ));
  }
  throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
}
, 'i');
const VERSION_ROUTE = new RegExp('^' + BASE + '/(' + UUID + ')/(' + UUID + ')/versions/(' + UUID + ')/(file|preview)
const MODULE = 'sucesso-do-cliente';

function requirePermission(user, action) {
  if (!canPerform(user, MODULE, action)) {
    throw new ApiError(403, 'FORBIDDEN', 'Sem permissão no Sucesso do Cliente para esta operação.');
  }
}

export async function handleSuccessDocumentRequests({ req, res, route, user, send, readBody }, clients, documentRequests) {
  const match = ROUTE.exec(route);
  const profileMatch = PROFILE_ROUTE.exec(route);
  const summaryMatch = SUMMARY_ROUTE.exec(route);
  if (!match && !profileMatch && !summaryMatch) return false;
  if (!documentRequests) {
    throw new ApiError(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações temporariamente indisponíveis.');
  }
  requirePermission(user, 'clientDocumentRead');
  const [, id, requestId, file] = match || [null, (profileMatch || summaryMatch)[1], null, null];

  if (!id && req.method === 'GET') {
    const directory = await listDirectory(clients, user);
    return send(res, 200, { clients: directory.map(c => ({
      id:c.id, name:c.name, code:c.code, document:c.document,
      active:Boolean(c.active), documentsEnabled:null,
    })) });
  }
  if (!id) throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');

  const client = await requireDirectoryClient(clients, user, await clients.get(id));
  const verifyScope = connection => requireDirectoryClient(clients, user, client, connection);

  if (profileMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, { client: {
      id:client.id, name:client.name, code:client.code, document:client.document,
      active:Boolean(client.active),
      documentsEnabled:Array.isArray(client.modules) && client.modules.includes('documentos'),
    } });
  }
  if (summaryMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, await documentRequests.summary(client.id, 'sucesso'));
  }
  if (!requestId && req.method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const page = Number(params.get('page') || 1);
    const status = params.get('status') || null;
    if (status && !['pendente','enviado','em-analise','concluido'].includes(status)) {
      throw new ApiError(400, 'DOCUMENT_REQUEST_STATUS', 'Filtro de situação inválido.');
    }
    return send(res, 200, await documentRequests.list(client.id, page, 'sucesso', status));
  }
  if (!requestId && req.method === 'POST') {
    requirePermission(user, 'clientDocumentCreate');
    if (!client.active || !Array.isArray(client.modules) || !client.modules.includes('documentos')) {
      throw new ApiError(409, 'CLIENT_MODULE_DISABLED', 'Ative a empresa e o módulo Documentos no APP Cliente.');
    }
    const input = await readBody(req, 4096);
    return send(res, 201, { request: await documentRequests.create(client.id, {
      ...input, department:'sucesso',
    }, user._id, verifyScope) });
  }
  if (requestId && !file && req.method === 'GET') {
    return send(res, 200, await documentRequests.detail(client.id,requestId,'sucesso'));
  }
  if (requestId && file && ['GET','HEAD'].includes(req.method)) {
    const attachment = await documentRequests.getFile(client.id, requestId, 'sucesso');
    if (!attachment) throw new ApiError(404, 'FILE_NOT_FOUND', 'Documento ainda não enviado.');
    if (file === 'preview') {
      const mime=attachmentMime(attachment.name,attachment.data);
      if (!['application/pdf','image/png','image/jpeg','image/webp','text/plain','text/csv'].includes(mime)) {
        throw new ApiError(415,'DOCUMENT_PREVIEW_NOT_SUPPORTED',
          'Este formato pode ser baixado, mas não possui visualização segura no navegador.');
      }
      const filename=encodeURIComponent(attachment.name.toWellFormed());
      res.writeHead(200,{
        'content-type':mime.startsWith('text/')?'text/plain; charset=utf-8':mime,
        'content-length':attachment.size,
        'content-disposition':"inline; filename*=UTF-8''"+filename,
        'cache-control':'no-store','x-content-type-options':'nosniff',
        'x-frame-options':'SAMEORIGIN','cross-origin-resource-policy':'same-origin',
        'content-security-policy':"default-src 'none'; script-src 'none'; object-src 'none'; sandbox",
      });
      res.end(req.method==='HEAD'?undefined:attachment.data);
      return true;
    }
    return sendAttachment(res, attachment, req.method === 'HEAD');
  }
  if (requestId && !file && req.method === 'PATCH') {
    requirePermission(user, 'clientDocumentManage');
    const { status, note } = await readBody(req, 2048);
    return send(res, 200, await documentRequests.updateStatus(
      client.id, requestId, status, user._id, verifyScope, 'sucesso', note
    ));
  }
  throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
}
, 'i');
const MODULE = 'sucesso-do-cliente';

function requirePermission(user, action) {
  if (!canPerform(user, MODULE, action)) {
    throw new ApiError(403, 'FORBIDDEN', 'Sem permissão no Sucesso do Cliente para esta operação.');
  }
}

export async function handleSuccessDocumentRequests({ req, res, route, user, send, readBody }, clients, documentRequests) {
  const match = ROUTE.exec(route);
  const profileMatch = PROFILE_ROUTE.exec(route);
  const summaryMatch = SUMMARY_ROUTE.exec(route);
  if (!match && !profileMatch && !summaryMatch) return false;
  if (!documentRequests) {
    throw new ApiError(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações temporariamente indisponíveis.');
  }
  requirePermission(user, 'clientDocumentRead');
  const [, id, requestId, file] = match || [null, (profileMatch || summaryMatch)[1], null, null];

  if (!id && req.method === 'GET') {
    const directory = await listDirectory(clients, user);
    return send(res, 200, { clients: directory.map(c => ({
      id:c.id, name:c.name, code:c.code, document:c.document,
      active:Boolean(c.active), documentsEnabled:null,
    })) });
  }
  if (!id) throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');

  const client = await requireDirectoryClient(clients, user, await clients.get(id));
  const verifyScope = connection => requireDirectoryClient(clients, user, client, connection);

  if (profileMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, { client: {
      id:client.id, name:client.name, code:client.code, document:client.document,
      active:Boolean(client.active),
      documentsEnabled:Array.isArray(client.modules) && client.modules.includes('documentos'),
    } });
  }
  if (summaryMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, await documentRequests.summary(client.id, 'sucesso'));
  }
  if (!requestId && req.method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const page = Number(params.get('page') || 1);
    const status = params.get('status') || null;
    if (status && !['pendente','enviado','em-analise','concluido'].includes(status)) {
      throw new ApiError(400, 'DOCUMENT_REQUEST_STATUS', 'Filtro de situação inválido.');
    }
    return send(res, 200, await documentRequests.list(client.id, page, 'sucesso', status));
  }
  if (!requestId && req.method === 'POST') {
    requirePermission(user, 'clientDocumentCreate');
    if (!client.active || !Array.isArray(client.modules) || !client.modules.includes('documentos')) {
      throw new ApiError(409, 'CLIENT_MODULE_DISABLED', 'Ative a empresa e o módulo Documentos no APP Cliente.');
    }
    const input = await readBody(req, 4096);
    return send(res, 201, { request: await documentRequests.create(client.id, {
      ...input, department:'sucesso',
    }, user._id, verifyScope) });
  }
  if (requestId && !file && req.method === 'GET') {
    return send(res, 200, await documentRequests.detail(client.id,requestId,'sucesso'));
  }
  if (requestId && file && ['GET','HEAD'].includes(req.method)) {
    const attachment = await documentRequests.getFile(client.id, requestId, 'sucesso');
    if (!attachment) throw new ApiError(404, 'FILE_NOT_FOUND', 'Documento ainda não enviado.');
    if (file === 'preview') {
      const mime=attachmentMime(attachment.name,attachment.data);
      if (!['application/pdf','image/png','image/jpeg','image/webp','text/plain','text/csv'].includes(mime)) {
        throw new ApiError(415,'DOCUMENT_PREVIEW_NOT_SUPPORTED',
          'Este formato pode ser baixado, mas não possui visualização segura no navegador.');
      }
      const filename=encodeURIComponent(attachment.name.toWellFormed());
      res.writeHead(200,{
        'content-type':mime.startsWith('text/')?'text/plain; charset=utf-8':mime,
        'content-length':attachment.size,
        'content-disposition':"inline; filename*=UTF-8''"+filename,
        'cache-control':'no-store','x-content-type-options':'nosniff',
        'x-frame-options':'SAMEORIGIN','cross-origin-resource-policy':'same-origin',
        'content-security-policy':"default-src 'none'; script-src 'none'; object-src 'none'; sandbox",
      });
      res.end(req.method==='HEAD'?undefined:attachment.data);
      return true;
    }
    return sendAttachment(res, attachment, req.method === 'HEAD');
  }
  if (requestId && !file && req.method === 'PATCH') {
    requirePermission(user, 'clientDocumentManage');
    const { status, note } = await readBody(req, 2048);
    return send(res, 200, await documentRequests.updateStatus(
      client.id, requestId, status, user._id, verifyScope, 'sucesso', note
    ));
  }
  throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
}

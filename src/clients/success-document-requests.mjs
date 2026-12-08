import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';
import { listDirectory, requireDirectoryClient } from './directory-admin.mjs';
import { sendAttachment } from '../chat/attachments.mjs';

const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const SUMMARY_ROUTE = new RegExp('^/clients/success/document-requests/('+UUID+')/summary('^/clients/success/document-requests(?:/('+UUID+')(?:/('+UUID+')(?:/(file))?)?)?$', 'i');
const MODULE = 'sucesso-do-cliente';
function permit(user, action) {
  if (!canPerform(user, MODULE, action)) {
    throw new ApiError(403, 'FORBIDDEN', 'Sem permissão de Sucesso do Cliente para esta operação.');
  }
}
export async function handleSuccessDocumentRequests({ req, res, route, user, send, readBody }, clients, documentRequests) {
  const summaryMatch = SUMMARY_ROUTE.exec(route);
  const match = ROUTE.exec(route);
  if (!match && !summaryMatch) return false;
  if (!documentRequests) throw new ApiError(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações temporariamente indisponíveis.');
  permit(user, 'clientDocumentRead');
  const [, id, requestId, file] = match || [null, summaryMatch[1], null, null];
  if (!id && req.method === 'GET') {
    const directory = await listDirectory(clients, user);
    return send(res, 200, { clients: directory.map(c => ({
      id:c.id, name:c.name, code:c.code, document:c.document, active:c.active,
      documentsEnabled:Array.isArray(c.modules) && c.modules.includes('documentos')
    })) });
  }
  if (!id) throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
  const client = await requireDirectoryClient(clients, user, await clients.get(id));
  const scope = connection => requireDirectoryClient(clients, user, client, connection);
  if (summaryMatch) {
    if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    return send(res, 200, await documentRequests.summary(client.id, 'sucesso'));
  }
  if (!requestId && req.method === 'GET') {
    const page = Number(new URL(req.url, 'http://localhost').searchParams.get('page') || 1);
    return send(res, 200, await documentRequests.list(client.id, page, 'sucesso'));
  }
  if (!requestId && req.method === 'POST') {
    permit(user, 'clientDocumentCreate');
    if (!client.active || !client.modules?.includes('documentos')) {
      throw new ApiError(409, 'CLIENT_MODULE_DISABLED', 'O cliente precisa estar ativo com Documentos habilitado no aplicativo.');
    }
    const input = await readBody(req, 4096);
    return send(res, 201, { request: await documentRequests.create(client.id,
      { ...input, department:'sucesso' }, user._id, scope) });
  }
  if (requestId && file && ['GET','HEAD'].includes(req.method)) {
    const attachment = await documentRequests.getFile(client.id, requestId, 'sucesso');
    if (!attachment) throw new ApiError(404, 'FILE_NOT_FOUND', 'Documento ainda não enviado.');
    return sendAttachment(res, attachment, req.method === 'HEAD');
  }
  if (requestId && !file && req.method === 'PATCH') {
    permit(user, 'clientDocumentManage');
    const { status } = await readBody(req, 1024);
    return send(res, 200, await documentRequests.updateStatus(client.id, requestId, status, user._id, scope, 'sucesso'));
  }
  throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
}
, 'i');
const ROUTE = new RegExp('^/clients/success/document-requests(?:/('+UUID+')(?:/('+UUID+')(?:/(file))?)?)?$', 'i');
const MODULE = 'sucesso-do-cliente';
function permit(user, action) {
  if (!canPerform(user, MODULE, action)) {
    throw new ApiError(403, 'FORBIDDEN', 'Sem permissão de Sucesso do Cliente para esta operação.');
  }
}
export async function handleSuccessDocumentRequests({ req, res, route, user, send, readBody }, clients, documentRequests) {
  const match = ROUTE.exec(route);
  if (!match) return false;
  if (!documentRequests) throw new ApiError(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações temporariamente indisponíveis.');
  permit(user, 'clientDocumentRead');
  const [, id, requestId, file] = match;
  if (!id && req.method === 'GET') {
    const directory = await listDirectory(clients, user);
    return send(res, 200, { clients: directory.map(c => ({
      id:c.id, name:c.name, code:c.code, document:c.document, active:c.active,
      documentsEnabled:Array.isArray(c.modules) && c.modules.includes('documentos')
    })) });
  }
  if (!id) throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
  const client = await requireDirectoryClient(clients, user, await clients.get(id));
  const scope = connection => requireDirectoryClient(clients, user, client, connection);
  if (!requestId && req.method === 'GET') {
    const page = Number(new URL(req.url, 'http://localhost').searchParams.get('page') || 1);
    return send(res, 200, await documentRequests.list(client.id, page, 'sucesso'));
  }
  if (!requestId && req.method === 'POST') {
    permit(user, 'clientDocumentCreate');
    if (!client.active || !client.modules?.includes('documentos')) {
      throw new ApiError(409, 'CLIENT_MODULE_DISABLED', 'O cliente precisa estar ativo com Documentos habilitado no aplicativo.');
    }
    const input = await readBody(req, 4096);
    return send(res, 201, { request: await documentRequests.create(client.id,
      { ...input, department:'sucesso' }, user._id, scope) });
  }
  if (requestId && file && ['GET','HEAD'].includes(req.method)) {
    const attachment = await documentRequests.getFile(client.id, requestId, 'sucesso');
    if (!attachment) throw new ApiError(404, 'FILE_NOT_FOUND', 'Documento ainda não enviado.');
    return sendAttachment(res, attachment, req.method === 'HEAD');
  }
  if (requestId && !file && req.method === 'PATCH') {
    permit(user, 'clientDocumentManage');
    const { status } = await readBody(req, 1024);
    return send(res, 200, await documentRequests.updateStatus(client.id, requestId, status, user._id, scope, 'sucesso'));
  }
  throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
}

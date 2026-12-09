import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';
import { fields, uuid, invalid } from './validation.mjs';

const BASE = '/financeiro';
const idPart = '([a-f\\d]{8}(?:-[a-f\\d]{4}){3}-[a-f\\d]{12})';
const CLIENT = new RegExp('^/clients/' + idPart + '(?:/(.*))?$', 'i');
const CONNECTION = new RegExp('^/connections/' + idPart + '(?:/(test|customers|catalogs))?$', 'i');
const ITEM = new RegExp('^(receivables|service-orders|nfse)(?:/' + idPart + '(?:/(cancel|validate|issue|boleto/(?:generate|extend|cancel)|documents/(?:pdf|xml)))?)?$', 'i');
const OPERATION = new RegExp('^operations/' + idPart + '/reconcile$', 'i');
function query(req, allowed = []) {
  const params = new URL(req.url, 'http://localhost').searchParams;
  for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length !== 1) throw invalid();
  return Object.fromEntries(params.entries());
}
function idempotency(req) { const value = req.headers?.['idempotency-key']; if (typeof value !== 'string') throw invalid('Esta operação precisa de uma identificação única. Atualize o formulário antes de tentar novamente.'); return uuid(value); }
async function emptyInput(req, readBody) { const input = await readBody(req, 1024); fields(input, []); return input; }
export function sendFinanceAttachment(req, res, file) {
  if (!Buffer.isBuffer(file?.bytes) || !['application/pdf', 'application/xml'].includes(file.mimeType) || !/^[a-z\d-]+\.(pdf|xml)$/.test(file.fileName)) throw new ApiError(502, 'FINANCE_DOCUMENT_INVALID', 'O arquivo não pôde ser conferido.');
  res.writeHead(200, { 'content-type': file.mimeType, 'content-length': file.bytes.length,
    'content-disposition': 'attachment; filename="' + file.fileName + '"', 'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'referrer-policy': 'no-referrer' });
  res.end(req.method === 'HEAD' ? undefined : file.bytes); return true;
}

/** Mounted behind the existing platform login and same-origin/CSRF mutation checks. */
export function createFinanceRouter(service) {
  return {
    async handleHttp({ req, res, route, user, send, readBody }) {
      if (route !== BASE && !route.startsWith(BASE + '/')) return false;
      try {
        if (!canPerform(user, 'financeiro', 'financeRead')) throw new ApiError(403, 'FINANCE_FORBIDDEN', 'Você não tem acesso ao setor Financeiro.');
        const path = route.slice(BASE.length), method = req.method;
        if (path === '/status' && method === 'GET') { query(req); return send(res, 200, await service.status(user)); }
        if (path === '/clients' && method === 'GET') return send(res, 200, await service.clients(user, query(req, ['search', 'page'])));
        if (path === '/connections') {
          query(req);
          if (method === 'GET') return send(res, 200, await service.listConnections(user));
          if (method === 'POST') return send(res, 201, await service.createConnection(user, await readBody(req, 4096)));
        }
        const connection = CONNECTION.exec(path);
        if (connection) {
          const id = connection[1].toLowerCase(), action = connection[2];
          if (!action && method === 'PATCH') { query(req); return send(res, 200, await service.updateConnection(id, user, await readBody(req, 4096))); }
          if (action === 'test' && method === 'POST') { query(req); await emptyInput(req, readBody); return send(res, 200, await service.testConnection(id, user)); }
          if (action === 'customers' && method === 'GET') return send(res, 200, await service.customers(id, user, query(req, ['search', 'page'])));
          if (action === 'catalogs' && method === 'GET') { const params = query(req, ['page']); return send(res, 200, await service.catalogs({ connectionId: id, user, page: Number(params.page || 1) })); }
        }
        const client = CLIENT.exec(path);
        if (client) {
          const clientId = client[1].toLowerCase(), tail = client[2] || '';
          if (tail === 'mapping') {
            query(req);
            if (method === 'GET') return send(res, 200, await service.mapping(clientId, user));
            if (method === 'PUT') return send(res, 200, await service.saveMapping(clientId, user, await readBody(req, 2048)));
          }
          if (tail === 'dashboard' && method === 'GET') { query(req); return send(res, 200, await service.dashboard(clientId, user)); }
          if (tail === 'sync' && method === 'POST') { query(req); await emptyInput(req, readBody); return send(res, 200, await service.sync(clientId, user)); }
          if (tail === 'catalogs' && method === 'GET') { const params = query(req, ['page']); return send(res, 200, await service.catalogs({ clientId, user, page: Number(params.page || 1) })); }
          if (tail === 'operations' && method === 'GET') return send(res, 200, await service.operations(clientId, user, query(req, ['page'])));
          const operation = OPERATION.exec(tail);
          if (operation && method === 'POST') { query(req); await emptyInput(req, readBody); return send(res, 200, await service.reconcile(clientId, operation[1].toLowerCase(), user)); }
          const item = ITEM.exec(tail);
          if (item) {
            const kind = item[1], id = item[2]?.toLowerCase(), action = item[3];
            if (!id && method === 'GET') return send(res, 200, await service.list(clientId, kind, user, query(req, ['page'])));
            query(req);
            if (action?.startsWith('documents/') && ['GET', 'HEAD'].includes(method)) return sendFinanceAttachment(req, res,
              await service.document(clientId, kind, id, action.slice(10), user));
            if (id && !action && method === 'GET') return send(res, 200, await service.detail(clientId, kind, id, user));
            if (kind === 'service-orders' && action === 'validate' && method === 'POST') { await emptyInput(req, readBody); return send(res, 200, await service.validateOrder(clientId, id, user)); }
            if (!id && method === 'POST' && kind !== 'nfse') return send(res, 201, await service.mutate(clientId, kind, 'create', null, user, await readBody(req, 64 * 1024), idempotency(req)));
            if (id && !action && method === 'PATCH' && kind !== 'nfse') return send(res, 200, await service.mutate(clientId, kind, 'edit', id, user, await readBody(req, 64 * 1024), idempotency(req)));
            if (id && method === 'POST' && (action === 'cancel' || (kind === 'service-orders' && action === 'issue') || (kind === 'receivables' && action?.startsWith('boleto/')))) {
              const intent = action === 'boleto/cancel' ? 'cancel-boleto' : action.startsWith('boleto/') ? action.slice(7) : action;
              return send(res, 200, await service.mutate(clientId, kind, intent, id, user, await readBody(req, 4096), idempotency(req)));
            }
          }
        }
        throw new ApiError(404, 'FINANCE_NOT_FOUND', 'Recurso financeiro não encontrado.');
      } catch (error) {
        if (error instanceof ApiError && /^(?:FINANCE_|INVALID_|CONTENT_TYPE|BODY_TOO_LARGE)/.test(error.code || '')) {
          return send(res, error.status, { error: error.code, message: error.message, ...(error.operation ? { operation: error.operation } : {}) });
        }
        if (error instanceof ApiError && error.status === 404) return send(res, 404, { error: 'FINANCE_NOT_FOUND', message: 'Registro financeiro não encontrado.' });
        return send(res, 503, { error: 'FINANCE_UNAVAILABLE', message: 'Não foi possível acessar o Financeiro agora. Tente novamente em alguns instantes.' });
      }
    },
  };
}

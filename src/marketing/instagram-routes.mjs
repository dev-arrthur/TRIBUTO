import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';

const BASE = '/marketing/instagram';
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const ACCOUNT = /^\/accounts\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})(?:\/(dashboard|sync))?$/i;
const CONNECTION = /^\/connections\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;
const INSTAGRAM_ID = /^\d{1,64}$/;
const CALLBACK_ERRORS = Object.freeze({
  INSTAGRAM_ACCESS_DENIED: 'access_denied', INSTAGRAM_INVALID_STATE: 'invalid_state',
  INSTAGRAM_SESSION_EXPIRED: 'session_expired', INSTAGRAM_CONNECTION_CHANGED: 'account_mismatch',
  INSTAGRAM_NO_ACCOUNTS: 'no_accounts', INSTAGRAM_AUTH_EXPIRED: 'auth_expired',
  INSTAGRAM_RECONNECT_REQUIRED: 'auth_expired', INSTAGRAM_PERMISSION_DENIED: 'permission_denied',
  INSTAGRAM_FORBIDDEN: 'permission_denied', INSTAGRAM_RATE_LIMIT: 'rate_limit',
  INSTAGRAM_ACCOUNT_LIMIT: 'account_limit', INSTAGRAM_NOT_CONFIGURED: 'not_configured',
  INSTAGRAM_INVALID_CONFIGURATION: 'not_configured',
});

function invalidInput() { throw new ApiError(400, 'INSTAGRAM_INVALID_INPUT', 'Dados inválidos para esta operação do Instagram.'); }

function inputFields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) invalidInput();
  return value;
}

function redirect(res, query) {
  res.writeHead(302, { location: '/setor/marketing?' + new URLSearchParams({ painel: 'instagram', ...query }),
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
  res.end();
  return true;
}

/** Mount only behind the platform session and mutation-CSRF checks. */
export function createMarketingInstagramRouter(service) {
  return {
    async handleHttp({ req, res, route, user, session, send, readBody }) {
      if (route !== BASE && !route.startsWith(BASE + '/')) return false;
      const path = route.slice(BASE.length);
      const canRead = canPerform(user, 'marketing', 'marketingInstagramRead');
      const canManage = canPerform(user, 'marketing', 'marketingInstagramManage');
      if (path === '/oauth/callback' && req.method === 'GET') {
        try {
          const params = new URL(req.url, 'http://localhost').searchParams;
          const repeated = ['state', 'code', 'error'].some(key => params.getAll(key).length > 1);
          const result = await service.completeConnection({ user, session, state: params.get('state'),
            code: repeated ? '' : params.get('code'), denied: Boolean(params.get('error')), canManage: canRead && canManage });
          if (!UUID.test(result?.selectionId || '')) throw new Error('Invalid result');
          return redirect(res, { instagram: 'select', conexao: result.selectionId });
        } catch (error) {
          return redirect(res, { instagram: 'error', erro: CALLBACK_ERRORS[error?.code] || 'connection_failed' });
        }
      }
      try {
        if (!canRead) throw new ApiError(403, 'INSTAGRAM_FORBIDDEN', 'Sem permissão para acessar o Instagram do Marketing.');
        if (path === '/status' && req.method === 'GET') {
          return send(res, 200, service.status({ canRead, canManage, isAdmin: user.role === 'admin' }));
        }
        if (path === '/accounts' && req.method === 'GET') return send(res, 200, { items: await service.listAccounts() });
        const match = ACCOUNT.exec(path);
        if (match && match[2] === 'dashboard' && req.method === 'GET') {
          const params = new URL(req.url, 'http://localhost').searchParams;
          if (['since', 'until'].some(key => params.getAll(key).length > 1)) invalidInput();
          return send(res, 200, await service.dashboard(match[1].toLowerCase(), {
            since: params.get('since') ?? undefined, until: params.get('until') ?? undefined,
          }));
        }
        if (!canManage) throw new ApiError(403, 'INSTAGRAM_FORBIDDEN', 'Sem permissão para gerenciar contas do Instagram.');
        const connection = CONNECTION.exec(path);
        if (connection) {
          const context = { id: connection[1].toLowerCase(), user, session };
          if (req.method === 'GET') return send(res, 200, await service.pendingConnection(context));
          if (req.method === 'POST') {
            const input = inputFields(await readBody(req, 16_384), ['instagramIds']);
            if (!Array.isArray(input.instagramIds) || !input.instagramIds.length || input.instagramIds.length > 200
              || input.instagramIds.some(id => typeof id !== 'string' || !INSTAGRAM_ID.test(id))
              || new Set(input.instagramIds).size !== input.instagramIds.length) invalidInput();
            return send(res, 200, await service.confirmConnection({ ...context, instagramIds: input.instagramIds }));
          }
          if (req.method === 'DELETE') return send(res, 200, await service.cancelConnection(context));
        }
        if (path === '/connect' && req.method === 'POST') {
          const input = inputFields(await readBody(req, 4096), ['accountId']);
          if (input.accountId != null && (typeof input.accountId !== 'string' || !UUID.test(input.accountId))) invalidInput();
          return send(res, 200, await service.beginConnection({ user, session, accountId: input.accountId?.toLowerCase() || null }));
        }
        if (match && match[2] === 'sync' && req.method === 'POST') {
          const input = inputFields(await readBody(req, 4096), ['since', 'until']);
          return send(res, 200, await service.dashboard(match[1].toLowerCase(), { ...input, force: true }));
        }
        if (match && !match[2] && req.method === 'DELETE') {
          return send(res, 200, await service.disconnect(match[1].toLowerCase(), user));
        }
        throw new ApiError(404, 'INSTAGRAM_NOT_FOUND', 'Recurso do Instagram não encontrado.');
      } catch (error) {
        // Never let a provider/SQL error containing a URL, code or credential escape to logging or HTTP.
        if (error instanceof ApiError && /^(?:INSTAGRAM_|INVALID_|CONTENT_TYPE|BODY_TOO_LARGE)/.test(error.code)) {
          return send(res, error.status, { error: error.code, message: error.message });
        }
        return send(res, 503, { error: 'INSTAGRAM_UNAVAILABLE', message: 'Não foi possível acessar a integração do Instagram agora. Tente novamente.' });
      }
    },
  };
}

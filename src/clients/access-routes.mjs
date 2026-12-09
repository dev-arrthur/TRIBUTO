import { ApiError, sha256 } from '../api/validation.mjs';
import { hashPassword, newSecret, safeEqualHex, verifyPassword } from '../platform/auth.mjs';
import { clientAccessView, clientLoginAttemptKey, prepareClientActivation } from './access-store.mjs';
import { sendAttachment } from '../chat/attachments.mjs';
import { WORKSPACE_MODULES, WORKSPACE_BODY_LIMIT } from './workspace-store.mjs';
import { CLIENT_DOCUMENT_BODY_LIMIT } from './document-upload.mjs';
import { clientFields, grantedClientModules } from './profile-fields.mjs';
import { requireDirectoryClient } from './directory-admin.mjs';
import { assistanceReason } from './assistance-store.mjs';
import { validateClientAvatar } from './avatar-store.mjs';
import { platformSessionHash, requestedAdminCompany, requireClientAdministrator, searchAdminClients } from './admin-session-store.mjs';
import { branchCompanyView, companyContextDenied, companyId, requestedClientCompany } from './branch-context.mjs';
import { handleBranchManagement } from './branch-routes.mjs';

const PREFIX = '/v1/client/';
const ADMIN_ACCESS = /^\/clients\/([a-f0-9-]{36}|\d{11}|[A-Za-z0-9]{12}\d{2})\/access(\/reset|\/assist|\/admin)?$/i;
const PORTAL_MODULE = /^modules\/([a-z]+)$/;
const PASSWORD_MIN = 15;
const SHORT_SESSION_MS = 20 * 60_000;
const FULL_SESSION_MS = 8 * 60 * 60_000;
const NO_SESSION = { client: null, csrfToken: null, mustChangePassword: false, assisted: false, administrative: false };
const ADMIN_PROFILE_FIELDS = new Set(['nickname', 'legalName', 'tradeName', 'code', 'state', 'groupName', 'groupNames',
  'street', 'streetNumber', 'complement', 'district', 'city', 'postalCode', 'phones', 'website', 'contacts',
  'taxRegime', 'cnae', 'nire', 'stateRegistrations', 'municipalRegistrations', 'registrationExempt']);
const MISSING_CLIENT = '00000000-0000-0000-0000-000000000000';
const DUMMY_HASH = `scrypt$16384$8$1$${Buffer.alloc(16, 97).toString('base64')}$${Buffer.alloc(64, 189).toString('base64')}`;
const RAW_DOCUMENT = /^(?:\d{11}|[A-Z0-9]{12}\d{2})$/;
const MASKED_DOCUMENT = /^(?:\d{3}\.\d{3}\.\d{3}-\d{2}|[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2})$/;
const OPTIONAL_FINANCE_FAILURES = new Set(['FINANCE_CONNECTION_INACTIVE', 'FINANCE_NOT_CONFIGURED',
  'FINANCE_CREDENTIALS_UNAVAILABLE', 'FINANCE_UNAVAILABLE', 'FINANCE_OMIE_UNAVAILABLE']);

function fail(status, code, message) { throw new ApiError(status, code, message); }

export function normalizeClientUsername(value) {
  if (typeof value !== 'string') return null;
  const username = value.trim().toUpperCase();
  if (/^\d{3}\.\d{3}\.\d{3}\/\d{3}-\d{2}$/.test(username)) return username;
  if (RAW_DOCUMENT.test(username)) return username;
  return MASKED_DOCUMENT.test(username) ? username.replace(/[./-]/g, '') : null;
}

function normalizedPassword(value) {
  return typeof value === 'string' && value.length <= 128 ? value.normalize('NFC') : '';
}

function sameOrigin(req) {
  const context = req.headers['sec-fetch-site'];
  if (context === 'same-origin') return true;
  if (context && context !== 'none') return false;
  if (!req.headers.origin) return true;
  try {
    const origin = new URL(req.headers.origin);
    return ['https:', 'http:'].includes(origin.protocol) && origin.host === req.headers.host;
  } catch { return false; }
}

async function readBody(req, limit = 8000) {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type'] || '')) fail(415, 'CONTENT_TYPE', 'Use application/json.');
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) fail(413, 'BODY_TOO_LARGE', 'Solicitação muito grande.');
    parts.push(part);
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* malformed request below */ }
  return fail(400, 'INVALID_JSON', 'Dados inválidos.');
}

function send(res, status, data) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(data));
  return true;
}

function sessionView(client, session) {
  const mustChangePassword = session.purpose === 'activation';
  const assisted = session.purpose === 'assisted';
  const administrative = session.purpose === 'administrative';
  return {
    client: { id: client.id, name: client.nickname || client.name, username: client.document },
    csrfToken: session.csrfToken, mustChangePassword, assisted, administrative,
    ...(assisted ? { assistance: { actorName: session.actorName, expiresAt: session.expiresAt, readOnly: true } } : {}),
    ...(administrative ? { administration: { actorName: session.actorName, expiresAt: session.expiresAt, readOnly: false } } : {}),
    ...(mustChangePassword ? {} : { modules: grantedClientModules(client) }),
  };
}

function documentPage(req) {
  const query = new URL(req.url, 'http://localhost').searchParams;
  const page = Number(query.get('page') ?? 1);
  if ([...query.keys()].some(key => !['page', 'empresa', 'admin', 'assist'].includes(key) || query.getAll(key).length > 1)
    || !Number.isSafeInteger(page) || page < 1 || page > 1000) {
    fail(400, 'CLIENT_MODULE_FILTER', 'Revise a página solicitada.');
  }
  return page;
}

function portalIdentity(client) {
  return {
    type: client.type, document: client.document, nickname: client.nickname, legalName: client.legalName,
    tradeName: client.tradeName, state: client.state, code: client.code, groupName: client.groupName,
    street: client.street, streetNumber: client.streetNumber, complement: client.complement, district: client.district,
    city: client.city, postalCode: client.postalCode, phones: client.phones, website: client.website,
    contacts: client.contacts?.map(({ name, role, phone, email }) => ({ name, role, phone, email })) ?? [],
  };
}

function adminProfile(client) {
  return { ...portalIdentity(client), id: client.id, name: client.name, active: client.active,
    groupNames: client.groupNames || [], taxRegime: client.taxRegime, cnae: client.cnae, nire: client.nire,
    stateRegistrations: client.stateRegistrations || [], municipalRegistrations: client.municipalRegistrations || [],
    registrationExempt: client.registrationExempt, modules: grantedClientModules(client) };
}

// Cadastro comes from the registered company. Billing documents from Omie use
// the separate, company-scoped finance service below, never a fiscal portfolio.
function moduleData(client, id) {
  if (id === 'cadastro') return portalIdentity(client);
  fail(404, 'CLIENT_MODULE_NOT_FOUND', 'Este serviço não faz parte do portal do cliente.');
}

function invalidLogin() { fail(401, 'INVALID_CREDENTIALS', 'Usuário ou senha incorretos. Se o código temporário já foi usado ou venceu, peça um novo à Maximum.'); }
function noSession() { fail(401, 'UNAUTHORIZED', 'Sua sessão expirou. Entre novamente.'); }

export function createClientAccessAdminRouter({ accessStore, clientStore, assistanceStore, adminSessionStore, branchStore, secureCookies = true, clock = () => Date.now() }) {
  return {
    async handleHttp({ req, res, route, user, send: reply, requireAdmin }) {
      if (route === '/clients/admin-app-search' && req.method === 'GET') {
        requireClientAdministrator(user);
        const query = new URL(req.url, 'http://localhost').searchParams;
        if ([...query.keys()].some(key => key !== 'q') || query.getAll('q').length > 1) fail(400, 'CLIENT_ADMIN_SEARCH', 'Revise a busca da empresa.');
        return reply(res, 200, await searchAdminClients(clientStore, user, query.get('q') || ''));
      }
      const branches = /^\/clients\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/branches(\/search|\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})?$/i.exec(route);
      if (branches) {
        requireClientAdministrator(user);
        if (req.method !== 'GET' && !sameOrigin(req)) fail(403, 'INVALID_ORIGIN', 'Origem inválida.');
        return handleBranchManagement({ req, res, suffix: branches[2] || '', principalId: branches[1].toLowerCase(),
          actor: user, branchStore, readBody, send: reply });
      }
      const match = ADMIN_ACCESS.exec(route);
      if (!match) return false;
      const [, id, action] = match;
      const resetting = action === '/reset';
      const assisting = action === '/assist';
      const administrative = action === '/admin';
      if (!(resetting || assisting || administrative ? req.method === 'POST' : ['GET', 'DELETE'].includes(req.method))) return false;
      requireAdmin(user);
      if (administrative) requireClientAdministrator(user);
      const client = await clientStore.get(id);
      const verifyScope = (connection, current = client) => requireDirectoryClient(clientStore, user, current, connection);
      await verifyScope();
      if (administrative) {
        if (!client.active) fail(409, 'CLIENT_INACTIVE', 'Ative o cadastro antes de acessar o app.');
        if (!sameOrigin(req)) fail(403, 'INVALID_ORIGIN', 'Origem inválida.');
        const input = await readBody(req, 1024);
        if (Object.keys(input).length || new URL(req.url, 'http://localhost').search) fail(400, 'CLIENT_ADMIN_INPUT', 'A empresa é definida pela seleção do administrador.');
        if (!adminSessionStore) fail(503, 'CLIENT_ADMIN_UNAVAILABLE', 'O acesso administrativo está temporariamente indisponível.');
        const access = await adminSessionStore.start(client, user, platformSessionHash(req), new Date(clock()));
        const cookie = secureCookies ? '__Secure-maximumClientAdmin' : 'maximumClientAdmin';
        res.setHeader('set-cookie', cookie + '=' + access.token + '; Path=/v1/client; HttpOnly; SameSite=Strict; Max-Age='
          + Math.max(0, Math.floor((access.expiresAt.getTime() - clock()) / 1000)) + (secureCookies ? '; Secure' : ''));
        return reply(res, 200, { portalUrl: '/cliente?admin=1&empresa=' + encodeURIComponent(client.id),
          expiresAt: access.expiresAt.toISOString(), administrative: true, readOnly: false });
      }
      if (assisting) {
        if (user.role !== 'admin' || !user.active) fail(403, 'FORBIDDEN', 'Somente administradores podem iniciar o acesso assistido.');
        if (!client.active) fail(409, 'CLIENT_INACTIVE', 'Ative o cadastro antes de iniciar o suporte.');
        if (!sameOrigin(req)) fail(403, 'INVALID_ORIGIN', 'Origem inválida.');
        const input = await readBody(req, 1024);
        // A identidade do administrador e a empresa selecionada já identificam o atendimento.
        // O motivo detalhado continua opcional, mas é auditado quando informado.
        const reason = input.reason === undefined
          ? 'Acesso direto do administrador ao painel do cliente'
          : assistanceReason(input.reason);
        if (!reason) fail(400, 'ASSISTANCE_REASON', 'O motivo opcional deve conter de 10 a 300 caracteres.');
        const assistance = await assistanceStore.start(client, user, reason, verifyScope, new Date(clock()));
        const cookie = secureCookies ? '__Secure-maximumAssist' : 'maximumAssist';
        res.setHeader('set-cookie', cookie + '=' + assistance.token
          + '; Path=/v1/client; HttpOnly; SameSite=Strict; Max-Age=900' + (secureCookies ? '; Secure' : ''));
        return reply(res, 200, { portalUrl: '/cliente?assist=1', expiresAt: assistance.expiresAt.toISOString(), readOnly: true });
      }
      if (resetting) {
        if (!client.active) fail(409, 'CLIENT_INACTIVE', 'Ative o cadastro para gerar um acesso.');
        const activation = prepareClientActivation();
        const access = await accessStore.reset(client, activation, user._id, clientStore, verifyScope);
        return reply(res, 200, { access, activationCode: activation.code });
      }
      const access = req.method === 'DELETE'
        ? await accessStore.revoke(client, user._id, verifyScope)
        : clientAccessView(await accessStore.getAccount(client.id), client.document);
      return reply(res, 200, { access });
    },
  };
}

export function createClientPortalRouter({ accessStore, assistanceStore, adminSessionStore, branchStore, financeService, clientStore, workspaceStore, documentRequests, avatarStore, newsFeed, newsLikesStore, marketingStoriesStore, secureCookies = true, clock = () => Date.now() }) {
  const cookieName = secureCookies ? '__Secure-maximumClient' : 'maximumClient';
  const assistCookieName = secureCookies ? '__Secure-maximumAssist' : 'maximumAssist';
  const adminCookieName = secureCookies ? '__Secure-maximumClientAdmin' : 'maximumClientAdmin';

  function sessionCookie(res, token, lifeMs = 0) {
    res.setHeader('set-cookie', `${cookieName}=${token}; Path=/v1/client; HttpOnly; SameSite=Strict; Max-Age=${Math.ceil(lifeMs / 1000)}${secureCookies ? '; Secure' : ''}`);
  }

  async function currentSession(req) {
    const query = new URL(req.url, 'http://localhost').searchParams;
    const selectedCompany = requestedClientCompany(req);
    const administrativeRequested = req.headers['x-client-admin'] === '1' || query.get('admin') === '1';
    const assistedRequested = req.headers['x-client-assist'] === '1'
      || query.get('assist') === '1';
    if (administrativeRequested) {
      const expectedCompany = requestedAdminCompany(req);
      if (assistedRequested || !expectedCompany || !adminSessionStore) return null;
      if (selectedCompany && selectedCompany !== expectedCompany) throw companyContextDenied();
      const token = (req.headers.cookie || '').split(';').map(value => value.trim())
        .find(value => value.startsWith(adminCookieName + '='))?.slice(adminCookieName.length + 1);
      if (!/^[a-f0-9]{64}$/.test(token || '')) return null;
      const session = await adminSessionStore.get(sha256(token), new Date(clock()));
      const internalHash = platformSessionHash(req);
      if (!session || session.clientId !== expectedCompany || !internalHash || session.platformSessionId !== internalHash) return null;
      const internal = await adminSessionStore.platformStore.findSession(internalHash);
      if (!internal || internal.userId !== session.actorId) return null;
      const client = await clientStore.get(session.clientId);
      if (!client?.active || !session.actor?.active || session.actor.role !== 'admin') return null;
      const actor = await adminSessionStore.platformStore.scopeUser?.(session.actor) ?? session.actor;
      try { await requireDirectoryClient(clientStore, actor, client, adminSessionStore.pool); }
      catch { return null; }
      return { client, account: null, administrative: true, actor, session: { ...session, purpose: 'administrative', actorName: actor.name } };
    }
    if (assistedRequested) {
      const entry = (req.headers.cookie || '').split(';').map(value => value.trim())
        .find(value => value.startsWith(assistCookieName + '='));
      const token = entry?.slice(assistCookieName.length + 1);
      if (!/^[a-f0-9]{64}$/.test(token || '')) return null;
      const session = await assistanceStore.get(sha256(token), new Date(clock()));
      if (!session) return null;
      // O cookie de suporte não é suficiente sozinho: exige login interno ativo do mesmo administrador.
      const platformEntry = (req.headers.cookie || '').split(';').map(value => value.trim())
        .find(value => value.startsWith('tributo_session='));
      const platformToken = platformEntry?.slice('tributo_session='.length);
      if (!/^[a-f0-9]{64}$/.test(platformToken || '')) return null;
      const platformSession = await assistanceStore.platformStore.findSession(sha256(platformToken));
      if (!platformSession || platformSession.userId !== session.actorId) return null;
      const client = await clientStore.get(session.clientId);
      if (!client?.active) return null;
      if (selectedCompany && selectedCompany !== client.id) throw companyContextDenied();
      const actor = await assistanceStore.platformStore.scopeUser?.(session.actor) ?? session.actor;
      // Acesso assistido depende da participação do administrador na
      // visibilidade da empresa, não da simples existência de restrição.
      try { await requireDirectoryClient(clientStore, actor, client, assistanceStore.pool); }
      catch { return null; }
      return { client, account: null, assisted: true, session: {
        ...session, purpose: 'assisted', actorName: actor.name,
      } };
    }
    const entry = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`));
    const token = entry?.slice(cookieName.length + 1);
    if (!/^[a-f0-9]{64}$/.test(token || '')) return null;
    const session = await accessStore.getSession(sha256(token), new Date(clock()));
    if (!session) return null;
    const [client, account] = await Promise.all([clientStore.get(session.clientId), accessStore.getAccount(session.clientId)]);
    if (!client?.active || await clientStore.isRestricted?.(client.id) || !account || account.status !== (session.purpose === 'activation' ? 'activation_pending' : 'active')) {
      return null;
    }
    if (selectedCompany && selectedCompany !== client.id) {
      if (session.purpose !== 'active' || !branchStore) throw companyContextDenied();
      const resolved = await branchStore.resolve(client.id, selectedCompany);
      return { client: resolved.client, principalClient: resolved.principalClient, account, session };
    }
    return { client, principalClient: client, account, session };
  }

  function writeContext(auth, moduleId = null) {
    if (auth.administrative) return { actorId: auth.session.actorId,
      verifyScope: connection => adminSessionStore.verifyWrite(auth.session, connection, new Date(clock()), moduleId) };
    if (!auth.assisted && auth.session.purpose === 'active' && branchStore) return { actorId: auth.session.clientId,
      verifyScope: connection => branchStore.verifyAccess(auth.session, auth.client.id, connection, moduleId, new Date(clock())) };
    return null;
  }

  async function companyOptions(auth) {
    if (auth.administrative && branchStore) return branchStore.adminOptions(auth.client.id, auth.actor);
    if (!auth.assisted && auth.session.purpose === 'active' && branchStore) return branchStore.clientOptions(auth.session.clientId, auth.client.id);
    const principal = branchCompanyView(auth.principalClient || auth.client);
    return { principal, currentCompanyId: auth.client.id, companies: [{ ...principal, relationship: 'principal', current: true }] };
  }

  async function describeSession(auth) {
    const options = await companyOptions(auth);
    return { ...sessionView(auth.client, auth.session),
      principalClient: { id: options.principal.id, name: options.principal.name, username: options.principal.document },
      companyContext: { principalId: options.principal.id, currentId: auth.client.id,
        isBranch: options.principal.id !== auth.client.id,
        canSwitch: !auth.assisted && auth.session.purpose !== 'activation' && options.companies.length > 1 } };
  }

  async function verifyRead(req, auth, moduleId = null) {
    const current = await currentSession(req);
    if (!current || current.session.id !== auth.session.id) noSession();
    if (current.client.id !== auth.client.id) throw companyContextDenied();
    if (moduleId && (current.session.purpose === 'activation' || !grantedClientModules(current.client).some(module => module.id === moduleId))) {
      fail(403, 'CLIENT_MODULE_FORBIDDEN', 'Este serviço não está liberado para a empresa selecionada.');
    }
    return current.client;
  }

  function financeAuthorization(req, auth) {
    return async (connection, client) => {
      if (client && client.id !== auth.client.id) throw companyContextDenied();
      const context = writeContext(auth, 'financeiro');
      if (context && connection) await context.verifyScope(connection);
      await verifyRead(req, auth, 'financeiro');
    };
  }

  async function administrativeRoute(req, res, route) {
    const auth = await currentSession(req);
    if (!auth) noSession();
    if (!auth.administrative) fail(403, 'CLIENT_ADMIN_FORBIDDEN', 'Esta operação exige acesso administrativo ao app.');
    if (req.method !== 'GET' && !safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) fail(403, 'CSRF', 'Token de proteção inválido.');
    const { actorId, verifyScope } = writeContext(auth);
    const branches = /^admin\/branches(\/search|\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})?$/i.exec(route);
    if (branches) return handleBranchManagement({ req, res, suffix: branches[1] || '', principalId: auth.client.id,
      actor: auth.actor, branchStore, readBody, send, verifyScope });
    if (route === 'admin/profile' && req.method === 'GET') return send(res, 200, { profile: adminProfile(auth.client) });
    if (route === 'admin/profile' && req.method === 'PATCH') {
      const input = await readBody(req, 32_000);
      if (!Object.keys(input).length || Object.keys(input).some(key => !ADMIN_PROFILE_FIELDS.has(key))) {
        fail(400, 'CLIENT_ADMIN_PROFILE', 'Revise os campos de cadastro da empresa.');
      }
      const fields = clientFields(input, { partial: true });
      const updated = await clientStore.update(auth.client.id, fields, actorId, { afterWrite: verifyScope });
      if (!updated) fail(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
      return send(res, 200, { profile: adminProfile(updated) });
    }
    if (route === 'admin/modules' && req.method === 'PUT') {
      const input = await readBody(req, 2000);
      if (Object.keys(input).some(key => key !== 'modules') || !Array.isArray(input.modules)) fail(400, 'CLIENT_ADMIN_MODULES', 'Selecione os serviços da empresa.');
      const { modules } = clientFields(input, { partial: true });
      await clientStore.updatePortalModules(auth.client.id, modules, actorId, verifyScope);
      return send(res, 200, { modules: grantedClientModules({ modules }) });
    }
    const workspace = /^admin\/workspace\/(guias|financeiro|documentos)(?:\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}))?$/i.exec(route);
    if (workspace && ['POST', 'PATCH'].includes(req.method)) {
      const [, module, id] = workspace;
      if (!grantedClientModules(auth.client).some(item => item.id === module)) fail(403, 'CLIENT_MODULE_FORBIDDEN', 'Libere este serviço antes de publicar.');
      const context = writeContext(auth, module);
      const input = await readBody(req, WORKSPACE_BODY_LIMIT);
      if (req.method === 'POST' && !id) return send(res, 201, { item: await workspaceStore.publish(auth.client.id, module, input, actorId, context.verifyScope) });
      if (req.method === 'PATCH' && id) return send(res, 200, { item: await workspaceStore.updateItem(auth.client.id, module, id, input, actorId, context.verifyScope) });
    }
    const requested = /^admin\/document-requests(?:\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}))?$/i.exec(route);
    if (requested && ['POST', 'PATCH'].includes(req.method)) {
      if (!documentRequests) fail(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações indisponíveis.');
      if (!grantedClientModules(auth.client).some(item => item.id === 'documentos')) fail(403, 'CLIENT_MODULE_FORBIDDEN', 'Libere Documentos antes de criar solicitações.');
      const context = writeContext(auth, 'documentos');
      const input = await readBody(req, 8000);
      if (req.method === 'POST' && !requested[1]) return send(res, 201, { request: await documentRequests.create(auth.client.id, input, actorId, context.verifyScope) });
      if (req.method === 'PATCH' && requested[1]) {
        return send(res, 200, await documentRequests.update(auth.client.id, requested[1], input, actorId, context.verifyScope));
      }
    }
    fail(404, 'NOT_FOUND', 'Rota inexistente.');
  }

  async function reserve(res, key, limit) {
    if (await accessStore.reserveAttempt(key) <= limit) return;
    res.setHeader('retry-after', '300');
    fail(429, 'TOO_MANY_ATTEMPTS', 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.');
  }

  async function login(req, res) {
    const input = await readBody(req);
    const username = normalizeClientUsername(input.username);
    const password = normalizedPassword(input.password);
    if (!username || !password) fail(400, 'INVALID_CREDENTIALS_INPUT', 'Informe o CPF, CNPJ ou CAEPF e a senha.');
    const attemptKey = clientLoginAttemptKey(username);
    await reserve(res, sha256(`client-login:ip:${req.socket.remoteAddress || 'unknown'}`), 300);
    await reserve(res, attemptKey, 5);
    const client = await clientStore.get(username);
    const account = await accessStore.getAccount(client?.id ?? MISSING_CLIENT);
    const passwordMatch = await verifyPassword(password, account?.passwordHash ?? DUMMY_HASH);
    const now = new Date(clock());
    const firstAccess = account?.status === 'activation_pending';
    const activationMatch = firstAccess && !account.activationUsedAt && Date.parse(account.activationExpiresAt) > now.getTime()
      && safeEqualHex(sha256(password), account.activationHash);
    if (!client?.active || await clientStore.isRestricted?.(client.id) || !(activationMatch || (account?.status === 'active' && passwordMatch))) invalidLogin();
    const expiresAt = new Date(firstAccess
      ? Math.min(Date.parse(account.activationExpiresAt), now.getTime() + SHORT_SESSION_MS)
      : now.getTime() + FULL_SESSION_MS);
    const token = newSecret();
    const session = { id: sha256(token), csrfToken: newSecret(), purpose: firstAccess ? 'activation' : 'active', expiresAt };
    if (!await accessStore.startSession(account, session, now)) invalidLogin();
    // Login succeeded. The address limit remains in force across accounts.
    try { await accessStore.clearAttempts(attemptKey); } catch { /* a failed cleanup cannot unwind an exchanged code */ }
    sessionCookie(res, token, expiresAt.getTime() - now.getTime());
    return send(res, 200, await describeSession({ client, principalClient: client, account, session: { ...session, clientId: client.id } }));
  }

  async function changePassword(req, res, { client, account, session }) {
    const input = await readBody(req);
    const password = normalizedPassword(input.newPassword);
    const current = normalizedPassword(input.currentPassword);
    if ([...password].length < PASSWORD_MIN || password.length > 128 || /^\s*$/u.test(password)) {
      fail(400, 'PASSWORD_LENGTH', `Defina uma senha de ${PASSWORD_MIN} a 128 caracteres.`);
    }
    if (normalizeClientUsername(password) === client.document || safeEqualHex(sha256(password), account.activationHash) || password === current) {
      fail(400, 'PASSWORD_REUSE', 'Escolha uma senha diferente do CPF, CNPJ, código temporário e senha atual.');
    }
    if (session.purpose === 'active') {
      const key = sha256(`client-password:account:${client.id}`);
      await reserve(res, key, 5);
      if (!await verifyPassword(current, account.passwordHash)) fail(400, 'CURRENT_PASSWORD', 'A senha atual está incorreta.');
    }
    const hash = await hashPassword(password, PASSWORD_MIN);
    if (!await accessStore.completePassword(account, session, hash, new Date(clock()))) noSession();
    sessionCookie(res, '');
    return send(res, 200, { ok: true });
  }

  return async function handleClientPortal(req, res, pathname) {
    if (!pathname.startsWith(PREFIX)) return false;
    const route = pathname.slice(PREFIX.length);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !sameOrigin(req)) fail(403, 'INVALID_ORIGIN', 'Origem da solicitação inválida.');
    if (req.method === 'POST' && route === 'login') return login(req, res);
    if (req.method === 'GET' && route === 'session') {
      const auth = await currentSession(req);
      if (!auth) return send(res, 200, NO_SESSION);
      const data = await describeSession(auth);
      await verifyRead(req, auth);
      return send(res, 200, data);
    }
    if (req.method === 'GET' && route === 'companies') {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation') fail(403, 'CLIENT_COMPANY_ACTIVATION', 'Defina sua senha antes de acessar outras empresas.');
      const options = await companyOptions(auth);
      await verifyRead(req, auth);
      return send(res, 200, options);
    }
    if (req.method === 'POST' && route === 'companies/context') {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.assisted || auth.session.purpose === 'activation') fail(403, 'CLIENT_COMPANY_SWITCH_FORBIDDEN', 'Este acesso não permite trocar de empresa.');
      if (!safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) fail(403, 'CSRF', 'Token de proteção inválido.');
      const input = await readBody(req, 1024);
      if (Object.keys(input).length !== 1 || !Object.hasOwn(input, 'companyId')) fail(400, 'CLIENT_COMPANY_INPUT', 'Selecione somente a empresa que deseja acessar.');
      const selectedId = companyId(input.companyId);
      if (!branchStore) fail(503, 'CLIENT_BRANCH_UNAVAILABLE', 'A troca de empresa está temporariamente indisponível.');
      if (auth.administrative) {
        const options = await branchStore.adminOptions(auth.client.id, auth.actor);
        if (!options.companies.some(client => client.id === selectedId)) throw companyContextDenied();
        const client = await clientStore.get(selectedId);
        const access = await adminSessionStore.start(client, auth.actor, platformSessionHash(req), new Date(clock()));
        const session = await adminSessionStore.get(sha256(access.token), new Date(clock()));
        if (!session) noSession();
        const data = await describeSession({ client, actor: auth.actor, administrative: true,
          session: { ...session, purpose: 'administrative', actorName: auth.actor.name } });
        res.setHeader('set-cookie', adminCookieName + '=' + access.token + '; Path=/v1/client; HttpOnly; SameSite=Strict; Max-Age='
          + Math.max(0, Math.floor((access.expiresAt.getTime() - clock()) / 1000)) + (secureCookies ? '; Secure' : ''));
        return send(res, 200, { ...data, portalUrl: '/cliente?admin=1&empresa=' + encodeURIComponent(client.id) });
      }
      const client = await branchStore.switchClient(auth.session, selectedId, auth.client.id, new Date(clock()));
      // No cookie or credential changes: each tab keeps its own expected company.
      return send(res, 200, await describeSession({ ...auth, client }));
    }
    if (route.startsWith('admin/')) return administrativeRoute(req, res, route);
    // Every selected company is resolved through the original account and a
    // live explicit grant; assisted access remains bound to its single company.
    if (req.method === 'GET' && route === 'profile') {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation') {
        fail(403, 'CLIENT_PROFILE_FORBIDDEN', 'Defina sua senha antes de consultar o perfil.');
      }
      return send(res, 200, { profile: portalIdentity(auth.client) });
    }
    if (route === 'avatar' && ['GET', 'HEAD', 'POST', 'DELETE'].includes(req.method)) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation') {
        fail(403, 'CLIENT_AVATAR_FORBIDDEN', 'Defina sua senha antes de personalizar o perfil.');
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const avatar = await avatarStore.get(auth.client.id);
        if (!avatar) fail(404, 'CLIENT_AVATAR_NOT_FOUND', 'Nenhuma foto cadastrada.');
        await verifyRead(req, auth);
        res.writeHead(200, {
          'content-type': avatar.mimeType, 'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff', 'content-disposition': 'inline',
        });
        res.end(req.method === 'HEAD' ? undefined : avatar.bytes);
        return true;
      }
      if (auth.assisted) fail(403, 'CLIENT_ASSIST_READ_ONLY', 'O suporte assistido permite somente leitura.');
      if (!safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) {
        fail(403, 'CSRF', 'Token de proteção inválido.');
      }
      if (req.method === 'DELETE') {
        await avatarStore.remove(auth.client.id, writeContext(auth));
        return send(res, 200, { ok: true });
      }
      const photo = validateClientAvatar(await readBody(req, 800_000));
      await avatarStore.save(auth.client.id, photo, writeContext(auth));
      return send(res, 200, { ok: true });
    }
    // Stories editoriais são publicados exclusivamente pelo Marketing. Todas as
    // operações abaixo usam a empresa da sessão e nunca aceitam clientId do navegador.
    if ((route === 'stories' || route === 'stories/likes'
      || /^stories\/[0-9a-f-]{36}\/image$/i.test(route)) && ['GET','HEAD','POST'].includes(req.method)) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation') fail(403,'STORY_FORBIDDEN','Ative sua conta para ver os stories.');
      if (!marketingStoriesStore) fail(503,'STORIES_UNAVAILABLE','Stories temporariamente indisponíveis.');
      if (req.method==='GET' && route==='stories') {
        return send(res,200,{items:await marketingStoriesStore.listPublished()});
      }
      if (route==='stories/likes') {
        if (req.method==='GET') {
          const likes = await marketingStoriesStore.likes(auth.client.id);
          await verifyRead(req, auth);
          return send(res,200,{likes});
        }
        if (req.method==='POST') {
          if (auth.assisted) fail(403,'CLIENT_ASSIST_READ_ONLY','O suporte assistido é somente leitura.');
          if (!safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) fail(403,'CSRF','Token de proteção inválido.');
          const input=await readBody(req,2048);
          return send(res,200,await marketingStoriesStore.setLike(auth.client.id,input.storyId,input.liked,writeContext(auth)));
        }
      }
      const image=/^stories\/([0-9a-f-]{36})\/image$/i.exec(route);
      if (image && ['GET','HEAD'].includes(req.method)) {
        const result=await marketingStoriesStore.image(image[1],{publishedOnly:true});
        if (!result) fail(404,'STORY_IMAGE_NOT_FOUND','Imagem não encontrada.');
        await verifyRead(req, auth);
        res.writeHead(200,{
          'content-type':result.mimeType,'cache-control':'private, no-store',
          'x-content-type-options':'nosniff','content-disposition':'inline',
          'cross-origin-resource-policy':'same-origin',
          'content-security-policy':"default-src 'none'; sandbox",
        });
        res.end(req.method==='HEAD'?undefined:result.bytes);
        return true;
      }
      fail(404,'STORY_NOT_FOUND','Story não encontrado.');
    }
    if (req.method === 'GET' && route === 'news') {
      const auth = await currentSession(req);
      if (!auth || auth.session.purpose === 'activation') noSession();
      return send(res, 200, { items: newsFeed ? await newsFeed.list() : [] });
    }
    if (route === 'news/likes' && ['GET', 'POST'].includes(req.method)) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation') {
        fail(403, 'CLIENT_NEWS_FORBIDDEN', 'Ative sua conta antes de curtir notícias.');
      }
      if (!newsLikesStore) fail(503, 'STORY_LIKES_UNAVAILABLE', 'Curtidas indisponíveis.');
      if (req.method === 'GET') {
        const likes = await newsLikesStore.list(auth.client.id);
        await verifyRead(req, auth);
        return send(res, 200, { likes });
      }
      if (auth.assisted) fail(403, 'CLIENT_ASSIST_READ_ONLY', 'O acesso assistido é somente leitura.');
      if (!safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) {
        fail(403, 'CSRF', 'Token de proteção inválido.');
      }
      const input = await readBody(req, 2048);
      const result = await newsLikesStore.set(auth.client.id, input.url, input.liked, writeContext(auth));
      return send(res, 200, result);
    }
    const requestsRoute = /^document-requests(?:\/([a-f\d-]{36})(?:\/(respond|arquivo))?)?$/i.exec(route);
    const versionRoute = /^document-requests\/([a-f\d-]{36})\/versions\/([a-f\d-]{36})\/arquivo$/i.exec(route);
    if ((requestsRoute || versionRoute) && (['GET', 'HEAD', 'POST'].includes(req.method))) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation' || !grantedClientModules(auth.client).some(m => m.id === 'documentos')) {
        fail(403, 'CLIENT_MODULE_FORBIDDEN', 'O serviço de Documentos não está liberado.');
      }
      if (!documentRequests) fail(503, 'DOCUMENT_REQUESTS_UNAVAILABLE', 'Solicitações indisponíveis.');
      const [, id, action] = requestsRoute || [null,versionRoute[1],'version-file'];
      if (req.method === 'GET' && !id) {
        const data = await documentRequests.list(auth.client.id, documentPage(req));
        await verifyRead(req, auth, 'documentos');
        return send(res, 200, data);
      }
      if (req.method === 'GET' && id && !action) {
        const data = await documentRequests.detail(auth.client.id,id);
        await verifyRead(req, auth, 'documentos');
        return send(res, 200, data);
      }
      if (id && ['arquivo','version-file'].includes(action) && ['GET','HEAD'].includes(req.method)) {
        const file = await documentRequests.getFile(auth.client.id,id,null,versionRoute?.[2] || null);
        if (!file) fail(404, 'DOCUMENT_REQUEST_FILE_NOT_FOUND', 'Arquivo não encontrado.');
        await verifyRead(req, auth, 'documentos');
        return sendAttachment(res, file, req.method === 'HEAD');
      }
      if (id && action === 'respond' && req.method === 'POST') {
        if (auth.assisted) fail(403, 'CLIENT_ASSIST_READ_ONLY', 'O suporte assistido permite somente leitura.');
        if (!safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) fail(403,'CSRF','Token de proteção inválido.');
        const body = await readBody(req, CLIENT_DOCUMENT_BODY_LIMIT);
        return send(res, 200, await documentRequests.respond(auth.client.id, id, body.file, writeContext(auth, 'documentos')));
      }
      fail(404, 'NOT_FOUND', 'Rota inexistente.');
    }
    const financeList = /^financeiro\/(receivables|nfse)$/.exec(route);
    const financeDocument = /^financeiro\/(receivables|nfse)\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/documents\/(pdf|xml)$/i.exec(route);
    if ((financeList && req.method === 'GET') || (financeDocument && ['GET', 'HEAD'].includes(req.method))) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      if (auth.session.purpose === 'activation' || !grantedClientModules(auth.client).some(module => module.id === 'financeiro')) {
        fail(403, 'CLIENT_MODULE_FORBIDDEN', 'O serviço Financeiro não está liberado.');
      }
      if (!financeService) fail(503, 'CLIENT_FINANCE_UNAVAILABLE', 'O financeiro integrado está temporariamente indisponível.');
      const authorize = financeAuthorization(req, auth);
      if (financeDocument) {
        const [, kind, id, format] = financeDocument;
        const file = await financeService.portalDocument(auth.client.id, kind.toLowerCase(), id.toLowerCase(), format.toLowerCase(), { authorize });
        if (!file) fail(404, 'CLIENT_FINANCE_DOCUMENT_NOT_FOUND', 'Documento não encontrado.');
        await verifyRead(req, auth, 'financeiro');
        return sendAttachment(res, { name: file.fileName, data: file.bytes, size: file.bytes.length }, req.method === 'HEAD');
      }
      const data = await financeService.portalList(auth.client.id, financeList[1], documentPage(req), { authorize });
      await verifyRead(req, auth, 'financeiro');
      return send(res, 200, data);
    }
    const moduleRoute = PORTAL_MODULE.exec(route);
    const fileRoute = /^modules\/(guias|financeiro|documentos)\/([a-f\d-]{36})\/arquivo$/i.exec(route);
    const listModule = req.method === 'GET' && moduleRoute;
    const download = ['GET', 'HEAD'].includes(req.method) && fileRoute;
    const upload = req.method === 'POST' && route === 'modules/documentos';
    if (listModule || download || upload) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      const moduleId = upload ? 'documentos' : (download || listModule)[1];
      const module = auth.session.purpose !== 'activation' && grantedClientModules(auth.client).find(item => item.id === moduleId);
      if (!module) fail(403, 'CLIENT_MODULE_FORBIDDEN', 'Este módulo não está disponível para o seu acesso.');
      if (download) {
        const file = await workspaceStore.getFile(auth.client.id, module.id, download[2]);
        if (!file) fail(404, 'CLIENT_FILE_NOT_FOUND', 'Arquivo não encontrado.');
        await verifyRead(req, auth, module.id);
        return sendAttachment(res, file, req.method === 'HEAD');
      }
      if (upload) {
        if (auth.assisted) fail(403, 'CLIENT_ASSIST_READ_ONLY', 'O suporte assistido permite somente leitura.');
        if (!safeEqualHex(auth.session.csrfToken, req.headers['x-csrf-token'])) fail(403, 'CSRF', 'Token de proteção inválido.');
        const input = await readBody(req, WORKSPACE_BODY_LIMIT);
        return send(res, 201, { item: await workspaceStore.upload(auth.client.id, input, writeContext(auth, 'documentos')) });
      }
      let data = WORKSPACE_MODULES.has(module.id)
        ? await workspaceStore.list(auth.client.id, module.id, documentPage(req))
        : moduleData(auth.client, module.id);
      if (module.id === 'financeiro' && financeService) {
        const page = documentPage(req);
        let omie;
        try {
          omie = await financeService.portalBilling(auth.client.id, {
            page, pageSize: 50, authorize: financeAuthorization(req, auth),
          });
        } catch (error) {
          // The optional provider must not hide manual bills when it is unavailable.
          // Scope, permission and missing-record errors always remain fatal.
          if (!(error instanceof ApiError) || [401, 403].includes(error.status) || !OPTIONAL_FINANCE_FAILURES.has(error.code)) throw error;
          await verifyRead(req, auth, 'financeiro');
          const emptyList = () => ({ items: [], page, pageSize: 50, hasMore: false });
          omie = { status: 'unavailable',
            error: { code: error.code, message: 'O financeiro integrado está temporariamente indisponível. Tente novamente mais tarde.' },
            receivables: emptyList(), nfse: emptyList(),
            sync: { lastSyncAt: null, lastError: error.code, partial: true } };
        }
        data = { ...data, omie };
      }
      await verifyRead(req, auth, module.id);
      return send(res, 200, { module, data });
    }
    if (req.method === 'POST' && (route === 'change-password' || route === 'logout')) {
      const auth = await currentSession(req);
      if (!auth) noSession();
      const csrf = req.headers['x-csrf-token'];
      if (!safeEqualHex(auth.session.csrfToken, csrf)) fail(403, 'CSRF', 'Token de proteção inválido.');
      if (auth.assisted && route === 'change-password') fail(403, 'CLIENT_ASSIST_READ_ONLY', 'O suporte não pode alterar senhas.');
      if (auth.administrative && route === 'change-password') fail(403, 'CLIENT_ADMIN_PASSWORD', 'A senha pessoal do cliente é gerenciada pelo acesso do cliente. Use Gerenciar acesso no painel para emitir um novo convite.');
      if (route === 'change-password') return changePassword(req, res, { ...auth, client: auth.principalClient || auth.client });
      if (auth.administrative) {
        await adminSessionStore.end(auth.session, new Date(clock()));
        res.setHeader('set-cookie', adminCookieName + '=; Path=/v1/client; HttpOnly; SameSite=Strict; Max-Age=0' + (secureCookies ? '; Secure' : ''));
      } else if (auth.assisted) {
        await assistanceStore.end(auth.session.id);
        res.setHeader('set-cookie', assistCookieName + '=; Path=/v1/client; HttpOnly; SameSite=Strict; Max-Age=0' + (secureCookies ? '; Secure' : ''));
      } else {
        await accessStore.deleteSession(auth.session.id);
        sessionCookie(res, '');
      }
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'NOT_FOUND', message: 'Rota inexistente.' });
  };
}

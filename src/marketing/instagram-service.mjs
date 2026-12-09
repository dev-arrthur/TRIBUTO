import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { createInstagramTokenCipher, INSTAGRAM_PERMISSIONS, readInstagramConfig } from './instagram-config.mjs';

const DAY = 86_400_000;
const CACHE_TTL = 15 * 60_000;
const MIN_SYNC_INTERVAL = 60_000;
const STATE_TTL = 10 * 60_000;
const SELECTION_TTL = 10 * 60_000;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const DIGITS = /^\d{1,64}$/;
const DASHBOARD_KEYS = ['provider', 'apiVersion', 'generatedAt', 'account', 'range', 'metrics', 'series',
  'demographics', 'content', 'contentMeta', 'warnings', 'partial'];
const PROFILE_KEYS = ['instagramId', 'username', 'name', 'accountType', 'profilePictureUrl', 'biography',
  'website', 'followersCount', 'followsCount', 'mediaCount'];
const CORE_METRICS = ['views', 'reach', 'total_interactions', 'likes', 'comments', 'shares', 'saves',
  'replies', 'reposts', 'accounts_engaged', 'profile_links_taps'];
const PRIVATE_KEY = /(?:token|secret|authorization|password|cookie|^headers$|^raw|^cause$|^stack$|^debug$|^__proto__$|^constructor$|^prototype$)/i;
const FAILURE = Object.freeze({
  auth_expired: [409, 'A autorização do Instagram expirou ou foi revogada. Reconecte a conta.', true],
  permission_denied: [403, 'A Meta não concedeu acesso a este perfil ou às suas métricas. Revise a autorização.', true],
  reconnect_required: [409, 'Reconecte a conta para renovar a autorização do Instagram.', true],
  rate_limit: [429, 'A Meta limitou as consultas. Aguarde alguns minutos antes de atualizar.', false],
  temporarily_unavailable: [502, 'Não foi possível consultar o Instagram agora. Tente novamente em alguns minutos.', false],
  timeout: [504, 'O Instagram demorou para responder. Tente novamente em alguns minutos.', false],
  invalid_response: [502, 'O Instagram retornou uma resposta que não pôde ser utilizada.', false],
  invalid_configuration: [503, 'A integração do Instagram precisa ser configurada pelo administrador.', false],
  invalid_request: [400, 'O intervalo informado para o Instagram é inválido.', false],
  unsupported_metric: [422, 'Esta métrica não está disponível para o perfil selecionado.', false],
  account_limit: [422, 'A seleção de perfis excedeu o limite suportado. Autorize menos perfis na Meta.', false],
  request_budget: [503, 'A consulta atingiu o limite de trabalho desta atualização. Aguarde antes de tentar novamente.', false],
});

const hash = value => createHash('sha256').update(value).digest('hex');
const fail = (status, code, message) => { throw new ApiError(status, code, message); };
const asDate = value => value instanceof Date ? new Date(value) : new Date(value);
const dateKey = value => value.toISOString().slice(0, 10);
const text = (value, length) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, length) : '';
const selectionExpired = () => fail(404, 'INSTAGRAM_SELECTION_EXPIRED', 'A seleção de contas expirou ou já foi concluída. Inicie uma nova conexão.');
const invalidSelection = () => fail(400, 'INSTAGRAM_INVALID_SELECTION', 'Selecione uma ou mais contas autorizadas para adicionar ao painel.');

function safeProfileImage(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || value.length > 2000
      || !/(?:^|\.)(?:cdninstagram\.com|fbcdn\.net|instagram\.com)$/i.test(url.hostname)
      || [...url.searchParams.keys()].some(key => PRIVATE_KEY.test(key))) return null;
    return url.href;
  } catch { return null; }
}

function failure(error) {
  const candidate = error?.code === 'INSTAGRAM_CREDENTIALS_UNAVAILABLE' ? 'reconnect_required' : error?.code;
  const code = Object.hasOwn(FAILURE, candidate || '') ? candidate : 'temporarily_unavailable';
  const [status, message, reauthorize] = FAILURE[code];
  return { code, status, message, reauthorize };
}

function throwFailure(problem) { fail(problem.status, 'INSTAGRAM_' + problem.code.toUpperCase(), problem.message); }

function binding(user, session) {
  if (!user?._id || !session?._id || (session.userId && session.userId !== user._id)
    || typeof session._id !== 'string' || session._id.length > 128) {
    fail(401, 'INSTAGRAM_SESSION_EXPIRED', 'Entre novamente antes de conectar o Instagram.');
  }
  return { userId: user._id, sessionHash: hash(session._id) };
}

export function instagramRange({ since, until } = {}, now = new Date()) {
  const today = new Date(dateKey(asDate(now)) + 'T00:00:00Z');
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && dateKey(new Date(value + 'T00:00:00Z')) === value;
  const end = until ?? dateKey(new Date(today.getTime() - DAY));
  const start = since ?? (valid(end) ? dateKey(new Date(Date.parse(end + 'T00:00:00Z') - 6 * DAY)) : '');
  if (!valid(start) || !valid(end) || start > end || end > dateKey(today)
    || start < dateKey(new Date(today.getTime() - 89 * DAY))
    || (Date.parse(end) - Date.parse(start)) / DAY + 1 > 30) {
    fail(400, 'INSTAGRAM_INVALID_RANGE', 'Selecione de 1 a 30 dias dentro dos últimos 90 dias, sem datas futuras (UTC).');
  }
  return { since: start, until: end };
}

export function publicInstagramAccount(account, now = new Date()) {
  const expired = account.tokenExpiresAt && Date.parse(account.tokenExpiresAt) <= asDate(now).getTime();
  return {
    id: account.id, instagramId: account.instagramId, username: text(account.username, 100),
    name: text(account.name, 200), profilePictureUrl: safeProfileImage(account.profilePictureUrl),
    accountType: text(account.accountType, 40), status: expired ? 'reauthorization_required' : account.status,
    connectedAt: account.connectedAt || null, lastSyncedAt: account.lastSyncedAt || null,
    tokenExpiresAt: account.tokenExpiresAt || null,
    lastErrorCode: expired ? 'auth_expired' : (Object.hasOwn(FAILURE, account.lastErrorCode || '') ? account.lastErrorCode : null),
  };
}

function safeSnapshot(input, secrets = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throwFailure(failure({ code: 'invalid_response' }));
  const selected = Object.fromEntries(DASHBOARD_KEYS.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  selected.account = Object.fromEntries(PROFILE_KEYS.filter(key => Object.hasOwn(input.account || {}, key)).map(key => [key, input.account[key]]));
  let serialized;
  try {
    serialized = JSON.stringify(selected, (key, value) => {
      if (PRIVATE_KEY.test(key)) return undefined;
      if (typeof value === 'string' && secrets.some(secret => secret && value.includes(secret))) throw new Error('private');
      return value;
    });
  } catch { throwFailure(failure({ code: 'invalid_response' })); }
  if (!serialized || serialized.length > 2_000_000) throwFailure(failure({ code: 'invalid_response' }));
  return JSON.parse(serialized);
}

function matchesDashboard(snapshot, instagramId, range) {
  return snapshot.provider === 'instagram' && snapshot.account?.instagramId === instagramId
    && snapshot.range?.since === range.since && snapshot.range?.until === range.until
    && snapshot.metrics && typeof snapshot.metrics === 'object' && !Array.isArray(snapshot.metrics)
    && Array.isArray(snapshot.content);
}

export function createInstagramService({ store, config = readInstagramConfig(), client, now = () => new Date() }) {
  const cipher = config.configured ? createInstagramTokenCipher(config.encryptionKey) : null;
  const inFlight = new Map();
  const clock = () => asDate(now());
  const requireConfigured = () => {
    if (!config.configured || !client || !cipher) fail(503, 'INSTAGRAM_NOT_CONFIGURED', 'A integração do Instagram ainda precisa ser configurada pelo administrador.');
  };
  const requireAccount = async id => {
    if (!UUID.test(id || '')) fail(404, 'INSTAGRAM_ACCOUNT_NOT_FOUND', 'Conta do Instagram não encontrada.');
    const account = await store.getAccount(id);
    if (!account || account.status === 'disconnected') fail(404, 'INSTAGRAM_ACCOUNT_NOT_FOUND', 'Conta do Instagram não encontrada.');
    return account;
  };
  const requireSelection = async ({ id, user, session }) => {
    const owner = binding(user, session);
    if (typeof id !== 'string' || !UUID.test(id)) selectionExpired();
    const pending = await store.getPendingConnection({ id: id.toLowerCase(), ...owner, now: clock() });
    if (!pending || !Number.isFinite(Date.parse(pending.expiresAt)) || Date.parse(pending.expiresAt) <= clock().getTime()) selectionExpired();
    if (pending.configId !== config.configId) fail(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A configuração mudou. Inicie uma nova autorização.');
    return { pending, owner };
  };
  const response = (account, cached, { hit = true, stale = false, warning = null, refreshAfter } = {}) => {
    const payload = safeSnapshot(cached.payload);
    return { ...payload, account: { ...payload.account, ...publicInstagramAccount(account, clock()) },
      lastSyncedAt: cached.fetchedAt, stale,
      cache: { hit, expiresAt: cached.expiresAt, refreshAfter: refreshAfter || account.cooldownUntil || null },
      warning: warning ? { code: warning.code, message: warning.message } : null };
  };
  const sameConnection = async account => {
    const current = await requireAccount(account.id);
    if (current.credentialVersion !== account.credentialVersion) {
      fail(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A conexão mudou. Atualize a lista de contas.');
    }
    return current;
  };

  async function synchronize(account, range, cached, force) {
    const started = clock();
    const lease = randomUUID();
    const claim = await store.claimSync({ id: account.id, version: account.credentialVersion, lease, now: started, range, force,
      leaseUntil: new Date(started.getTime() + 3 * 60_000), cooldownUntil: new Date(started.getTime() + MIN_SYNC_INTERVAL) });
    if (!claim.acquired) {
      if (claim.reason === 'changed') fail(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A conexão mudou. Atualize a lista de contas.');
      if (claim.reason === 'reauthorization_required') {
        if (cached) return response(await sameConnection(account), cached, { stale: true, warning: failure({ code: 'reconnect_required' }) });
        throwFailure(failure({ code: 'reconnect_required' }));
      }
      if (cached) return response(await sameConnection(account), cached, {
        stale: Date.parse(cached.expiresAt) <= clock().getTime(), refreshAfter: claim.retryAt,
        warning: { code: claim.reason === 'busy' ? 'sync_in_progress' : 'cooldown', message: 'Uma atualização já foi solicitada. Aguarde antes de tentar novamente.' },
      });
      fail(claim.reason === 'busy' ? 409 : 429, claim.reason === 'busy' ? 'INSTAGRAM_SYNC_IN_PROGRESS' : 'INSTAGRAM_SYNC_COOLDOWN',
        'Aguarde a atualização em andamento antes de consultar outro período.');
    }
    try {
      if (account.tokenExpiresAt && Date.parse(account.tokenExpiresAt) <= started.getTime()) throw Object.assign(new Error(), { code: 'auth_expired' });
      const accessToken = cipher.decrypt(account.tokenCiphertext, account.instagramId);
      const snapshot = safeSnapshot(await client.getDashboard({ accessToken, instagramUserId: account.instagramId, ...range }), [accessToken, config.appSecret]);
      if (!matchesDashboard(snapshot, account.instagramId, range)) {
        throwFailure(failure({ code: 'invalid_response' }));
      }
      snapshot.account.username = text(snapshot.account.username, 100);
      snapshot.account.name = text(snapshot.account.name, 200);
      snapshot.account.profilePictureUrl = safeProfileImage(snapshot.account.profilePictureUrl);
      snapshot.account.accountType = ['BUSINESS', 'MEDIA_CREATOR', 'CREATOR', 'PROFESSIONAL'].includes(snapshot.account.accountType)
        ? snapshot.account.accountType : 'PROFESSIONAL';
      // The client retains supported partial metrics. Whole-account/provider failures must not
      // replace a useful previous dashboard or reset the database's error cooldown.
      const warnings = Array.isArray(snapshot.warnings) ? snapshot.warnings : [];
      const hasCore = CORE_METRICS.some(metric => Number.isFinite(snapshot.metrics[metric]?.value));
      const limited = warnings.find(warning => warning?.code === 'rate_limit');
      const unavailable = !hasCore && warnings.find(warning => warning?.scope === 'account'
        && ['permission_denied', 'timeout', 'temporarily_unavailable', 'invalid_response', 'request_budget'].includes(warning.code));
      if (limited || unavailable) throw Object.assign(new Error(), { code: (limited || unavailable).code });
      const fetchedAt = clock();
      const expiresAt = new Date(fetchedAt.getTime() + CACHE_TTL);
      const saved = await store.saveDashboard({ id: account.id, version: account.credentialVersion, lease, range,
        payload: snapshot, fetchedAt, expiresAt });
      if (!saved) fail(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A conexão mudou durante a atualização. Atualize a lista de contas.');
      const current = await sameConnection(account);
      return response(current, { payload: snapshot, fetchedAt: fetchedAt.toISOString(), expiresAt: expiresAt.toISOString() }, { hit: false });
    } catch (error) {
      if (error instanceof ApiError && ['INSTAGRAM_CONNECTION_CHANGED', 'INSTAGRAM_ACCOUNT_NOT_FOUND'].includes(error.code)) throw error;
      const problem = failure(error instanceof ApiError && error.code === 'INSTAGRAM_INVALID_RESPONSE' ? { code: 'invalid_response' } : error);
      const failedAt = clock();
      const cooldownUntil = new Date(failedAt.getTime() + (problem.code === 'rate_limit' ? CACHE_TTL : MIN_SYNC_INTERVAL));
      const saved = await store.failSync({ id: account.id, version: account.credentialVersion, lease,
        code: problem.code, reauthorize: problem.reauthorize, cooldownUntil });
      if (!saved) fail(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A conexão mudou durante a atualização. Atualize a lista de contas.');
      if (cached) return response(await sameConnection(account), cached, { stale: true, warning: problem, refreshAfter: cooldownUntil.toISOString() });
      throwFailure(problem);
    }
  }

  return {
    status({ canRead = true, canManage = false, isAdmin = false } = {}) {
      return { configured: Boolean(config.configured), missing: isAdmin ? [...config.missing] : [],
        redirectUri: isAdmin ? config.redirectUri || null : null, apiVersion: config.apiVersion,
        permissions: { read: canRead, manage: canManage }, requiredPermissions: [...INSTAGRAM_PERMISSIONS],
        setup: { loginMode: 'unified', accountSelection: true, requiresMetaApp: true,
          accountTypes: ['BUSINESS', 'MEDIA_CREATOR'], automaticTokenRenewal: false } };
    },
    async listAccounts() { return (await store.listAccounts()).map(account => publicInstagramAccount(account, clock())); },
    async beginConnection({ user, session, accountId = null }) {
      requireConfigured();
      const owner = binding(user, session);
      let reconnect = null;
      if (accountId != null) reconnect = await requireAccount(accountId);
      const state = randomBytes(32).toString('base64url');
      const createdAt = clock();
      await store.createOAuthState({ stateHash: hash(state), ...owner, configId: config.configId,
        reconnectAccountId: reconnect?.id, reconnectVersion: reconnect?.credentialVersion,
        createdAt, expiresAt: new Date(createdAt.getTime() + STATE_TTL) });
      const authorizationUrl = client.authorizationUrl({ state });
      let url;
      try { url = new URL(authorizationUrl); } catch { throwFailure(failure({ code: 'invalid_configuration' })); }
      if (url.protocol !== 'https:' || !['www.facebook.com', 'facebook.com'].includes(url.hostname)
        || url.username || url.password || !/^\/(?:v\d+\.\d+\/)?dialog\/oauth$/.test(url.pathname)) {
        throwFailure(failure({ code: 'invalid_configuration' }));
      }
      return { authorizationUrl: url.href };
    },
    async completeConnection({ user, session, state, code, denied = false, canManage = false }) {
      const owner = binding(user, session);
      if (typeof state !== 'string' || !/^[A-Za-z\d_-]{43}$/.test(state)) fail(400, 'INSTAGRAM_INVALID_STATE', 'Autorização inválida ou expirada. Inicie novamente.');
      const flow = await store.consumeOAuthState({ stateHash: hash(state), ...owner, now: clock() });
      if (!flow || flow.configId !== config.configId) fail(400, 'INSTAGRAM_INVALID_STATE', 'Autorização inválida ou expirada. Inicie novamente.');
      if (denied) fail(400, 'INSTAGRAM_ACCESS_DENIED', 'A autorização do Instagram foi cancelada.');
      if (!canManage) fail(403, 'INSTAGRAM_PERMISSION_DENIED', 'Sem permissão para conectar contas do Instagram.');
      requireConfigured();
      if (typeof code !== 'string' || !code.trim() || code.length > 6000) fail(400, 'INSTAGRAM_INVALID_STATE', 'A autorização retornada é inválida. Inicie novamente.');
      try {
        const token = await client.exchangeCode({ code });
        if (typeof token?.accessToken !== 'string' || !token.accessToken || token.accessToken.length > 16_000) throw Object.assign(new Error(), { code: 'invalid_response' });
        const connections = await client.getConnections({ accessToken: token.accessToken });
        if (!connections || typeof connections.clientBusinessId !== 'string' || !DIGITS.test(connections.clientBusinessId)
          || !Array.isArray(connections.accounts)) throw Object.assign(new Error(), { code: 'invalid_response' });
        if (!connections.accounts.length) fail(422, 'INSTAGRAM_NO_ACCOUNTS', 'Nenhuma conta profissional do Instagram foi autorizada.');
        if (connections.hasMore || connections.accounts.length > 200) throw Object.assign(new Error(), { code: 'account_limit' });
        const seen = new Set();
        let accounts = connections.accounts.map(profile => {
          if (typeof profile?.instagramId !== 'string' || !DIGITS.test(profile.instagramId) || seen.has(profile.instagramId)
            || !['BUSINESS', 'MEDIA_CREATOR', 'CREATOR', 'PROFESSIONAL'].includes(profile.accountType || 'PROFESSIONAL')) throw Object.assign(new Error(), { code: 'invalid_response' });
          seen.add(profile.instagramId);
          const candidate = { instagramId: profile.instagramId, username: text(profile.username, 100), name: text(profile.name, 200),
            profilePictureUrl: safeProfileImage(profile.profilePictureUrl), accountType: profile.accountType || 'PROFESSIONAL' };
          if ([token.accessToken, config.appSecret].some(secret => secret && JSON.stringify(candidate).includes(secret))) {
            throw Object.assign(new Error(), { code: 'invalid_response' });
          }
          return { ...candidate, tokenCiphertext: cipher.encrypt(token.accessToken, profile.instagramId) };
        });
        if (flow.reconnectAccountId) {
          const target = await store.getAccount(flow.reconnectAccountId);
          if (!target || target.status === 'disconnected' || target.credentialVersion !== flow.reconnectVersion
            || !accounts.some(account => account.instagramId === target.instagramId)) {
            fail(409, 'INSTAGRAM_CONNECTION_CHANGED', 'A conta autorizada não corresponde à conexão solicitada. Inicie uma nova autorização.');
          }
          accounts = accounts.filter(account => account.instagramId === target.instagramId);
        }
        const issuedAt = clock();
        let expiresAt = null;
        if (token.expiresAt) expiresAt = new Date(token.expiresAt);
        else if (Number.isFinite(token.expiresIn) && token.expiresIn > 0) expiresAt = new Date(issuedAt.getTime() + token.expiresIn * 1000);
        if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= issuedAt.getTime())) throw Object.assign(new Error(), { code: 'auth_expired' });
        const selectionId = randomUUID();
        await store.createPendingConnection({ id: selectionId, ...owner, accounts,
          clientBusinessId: connections.clientBusinessId, configId: config.configId, flow,
          tokenIssuedAt: issuedAt, tokenExpiresAt: expiresAt, createdAt: issuedAt,
          expiresAt: new Date(issuedAt.getTime() + SELECTION_TTL) });
        return { selectionId, accountCount: accounts.length };
      } catch (error) {
        if (error instanceof ApiError && ['INSTAGRAM_NO_ACCOUNTS', 'INSTAGRAM_CONNECTION_CHANGED', 'INSTAGRAM_ACCOUNT_LIMIT'].includes(error.code)) throw error;
        throwFailure(failure(error));
      }
    },
    async pendingConnection({ id, user, session }) {
      requireConfigured();
      const { pending } = await requireSelection({ id, user, session });
      const connected = new Map((await store.listAccounts()).map(account => [account.instagramId, account.id]));
      return { id: pending.id, expiresAt: pending.expiresAt,
        reconnectAccountId: pending.flow.reconnectAccountId || null,
        items: pending.accounts.map(account => ({ instagramId: account.instagramId,
          username: text(account.username, 100), name: text(account.name, 200),
          profilePictureUrl: safeProfileImage(account.profilePictureUrl), accountType: text(account.accountType, 40),
          connectedAccountId: connected.get(account.instagramId) || null })) };
    },
    async confirmConnection({ id, user, session, instagramIds }) {
      requireConfigured();
      const { pending, owner } = await requireSelection({ id, user, session });
      if (!Array.isArray(instagramIds) || !instagramIds.length || instagramIds.length > 200
        || instagramIds.some(value => typeof value !== 'string' || !DIGITS.test(value))
        || new Set(instagramIds).size !== instagramIds.length) invalidSelection();
      const selected = pending.accounts.filter(account => instagramIds.includes(account.instagramId));
      if (selected.length !== instagramIds.length) invalidSelection();
      if (pending.tokenExpiresAt && Date.parse(pending.tokenExpiresAt) <= clock().getTime()) throwFailure(failure({ code: 'auth_expired' }));
      // A deployment changing the encryption key cannot publish unusable staged credentials.
      try { for (const account of selected) cipher.decrypt(account.tokenCiphertext, account.instagramId); }
      catch (error) { throwFailure(failure(error)); }
      const saved = await store.confirmPendingConnection({ id: pending.id, ...owner, now: clock(),
        instagramIds, actorId: user._id, configId: config.configId });
      return { accountId: saved.find(account => account.id === pending.flow.reconnectAccountId)?.id || saved[0].id,
        accounts: saved.map(account => publicInstagramAccount(account, clock())) };
    },
    async cancelConnection({ id, user, session }) {
      const owner = binding(user, session);
      if (typeof id !== 'string' || !UUID.test(id)) selectionExpired();
      if (!await store.discardPendingConnection({ id: id.toLowerCase(), ...owner, now: clock() })) selectionExpired();
      return { cancelled: true };
    },
    async dashboard(id, { since, until, force = false } = {}) {
      const range = instagramRange({ since, until }, clock());
      const account = await requireAccount(id);
      let cached = await store.getCache(account.id, account.credentialVersion, range);
      if (cached) {
        try {
          const payload = safeSnapshot(cached.payload, [config.appSecret]);
          if (!matchesDashboard(payload, account.instagramId, range)
            || !Number.isFinite(Date.parse(cached.fetchedAt)) || !Number.isFinite(Date.parse(cached.expiresAt))) cached = null;
          else cached = { ...cached, payload };
        } catch { cached = null; }
      }
      const exposed = publicInstagramAccount(account, clock());
      if (exposed.status === 'reauthorization_required') {
        const warning = failure({ code: exposed.lastErrorCode || 'reconnect_required' });
        if (cached) return response(await sameConnection(account), cached, { stale: true, warning });
        throwFailure(warning);
      }
      if (!config.configured || !client) {
        if (cached) return response(await sameConnection(account), cached, { stale: true, warning: { code: 'not_configured', message: 'A integração precisa ser configurada antes de atualizar os dados.' } });
        requireConfigured();
      }
      if (!force && cached && Date.parse(cached.expiresAt) > clock().getTime()) return response(await sameConnection(account), cached,
        account.lastErrorCode ? { stale: true, warning: failure({ code: account.lastErrorCode }) } : {});
      const key = [id, account.credentialVersion, range.since, range.until].join(':');
      if (inFlight.has(key)) return inFlight.get(key);
      const pending = synchronize(account, range, cached, force);
      inFlight.set(key, pending);
      try { return await pending; } finally { if (inFlight.get(key) === pending) inFlight.delete(key); }
    },
    async disconnect(id, user) {
      await requireAccount(id);
      await store.disconnect(id, user._id, clock());
      return { disconnected: true, authorizationRevoked: false,
        message: 'Conta desconectada deste painel. A autorização na Meta permanece ativa para os demais perfis.' };
    },
  };
}

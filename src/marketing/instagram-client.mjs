import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

// Unified Login is required for new Meta apps. Sources checked 2026-12-08:
// https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide/
// https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started.md
// https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights.md
// https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights/
const GRAPH_ORIGIN = 'https://graph.facebook.com';
const DAY = 86_400_000;
const PROFILE_FIELDS = 'id,username,name,profile_picture_url,biography,website,followers_count,follows_count,media_count';
const MEDIA_FIELDS = 'id,media_type,media_product_type,caption,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children.limit(20){id,media_type,media_url,thumbnail_url}';
const CORE_METRICS = Object.freeze(['views', 'reach', 'total_interactions', 'likes', 'comments', 'shares', 'saves', 'replies', 'reposts', 'accounts_engaged', 'profile_links_taps']);
const METRIC_KEYS = Object.freeze([...CORE_METRICS, 'profile_views', 'follows', 'unfollows']);
const DAILY_METRICS = Object.freeze(['views', 'reach', 'total_interactions']);
const MEDIA_METRICS = Object.freeze(['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions']);
const ERROR_INFO = Object.freeze({
  auth_expired: [401, 'A autorização do Instagram expirou ou foi revogada. Conecte a conta novamente.', true, false],
  permission_denied: [403, 'A Meta não liberou acesso a estes dados. Confira as permissões da conexão.', false, false],
  rate_limit: [429, 'A Meta limitou temporariamente as consultas. Tente novamente mais tarde.', false, true],
  temporarily_unavailable: [502, 'Não foi possível consultar a Meta agora. Tente novamente.', false, true],
  timeout: [504, 'A consulta à Meta excedeu o tempo disponível. Tente novamente.', false, true],
  invalid_response: [502, 'A Meta retornou uma resposta que não pôde ser validada.', false, true],
  invalid_configuration: [503, 'A integração com a Meta ainda não está configurada corretamente.', false, false],
  invalid_request: [400, 'A solicitação ao Instagram contém parâmetros inválidos.', false, false],
  unsupported_metric: [422, 'Esta métrica não está disponível para esta conta ou conteúdo.', false, false],
  below_threshold: [422, 'A Meta não disponibilizou este dado porque a audiência é insuficiente.', false, false],
  account_limit: [422, 'A conexão excedeu o limite de contas que pode ser importado com segurança.', false, false],
  reconnect_required: [409, 'Conecte a conta novamente para renovar esta autorização da Meta.', true, false],
  request_budget: [503, 'O limite desta atualização foi atingido. Parte dos dados está indisponível.', false, true],
});

export class InstagramApiError extends Error {
  constructor(code = 'temporarily_unavailable') {
    const safeCode = Object.hasOwn(ERROR_INFO, code) ? code : 'temporarily_unavailable';
    const [status, message, reauthorize, retryable] = ERROR_INFO[safeCode];
    super(message);
    this.name = 'InstagramApiError';
    this.code = safeCode;
    this.status = status;
    this.reauthorize = reauthorize;
    this.retryable = retryable;
  }
}

function fail(code) { throw new InstagramApiError(code); }
function safeError(error) { return error instanceof InstagramApiError ? error : new InstagramApiError(); }
function validId(value) { return typeof value === 'string' && /^\d{1,32}$/.test(value) ? value : null; }
function id(value) { const result = validId(value); if (!result) fail('invalid_request'); return result; }
function text(value, max = 255) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max).trim() : null;
}
function count(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const normalized = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function token(value) {
  if (typeof value !== 'string' || !value || /[\s\u0000-\u001f\u007f]/.test(value)) fail('auth_expired');
  return value;
}
function onHost(hostname, domain) { return hostname === domain || hostname.endsWith('.' + domain); }
function safeUrl(value, kind = 'media') {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    if ([...url.searchParams.keys()].some(key => /^(?:access_token|client_secret|oauth_token|authorization)$/i.test(key))) return null;
    const host = url.hostname.toLowerCase();
    if (kind === 'website') {
      if (!host.includes('.') || isIP(host.replace(/^\[|\]$/g, '')) || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host)) return null;
    } else if (kind === 'permalink') {
      if (host !== 'instagram.com' && host !== 'www.instagram.com') return null;
    } else if (!['cdninstagram.com', 'fbcdn.net', 'instagram.com'].some(domain => onHost(host, domain))) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}
function profile(raw, expectedId = null) {
  const instagramId = validId(raw?.id) || validId(raw?.user_id);
  if (!instagramId || (expectedId && instagramId !== expectedId)) fail('invalid_response');
  return {
    instagramId,
    username: text(raw.username, 100),
    name: text(raw.name, 200),
    accountType: ['BUSINESS', 'MEDIA_CREATOR', 'CREATOR'].includes(raw.account_type) ? raw.account_type : 'PROFESSIONAL',
    profilePictureUrl: safeUrl(raw.profile_picture_url),
    biography: text(raw.biography, 2500),
    website: safeUrl(raw.website, 'website'),
    followersCount: count(raw.followers_count),
    followsCount: count(raw.follows_count),
    mediaCount: count(raw.media_count),
  };
}
function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('invalid_request');
  const ms = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) fail('invalid_request');
  return ms;
}
function rangeFor(since, until, now) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = until == null ? today - DAY : day(until);
  const start = since == null ? end - 6 * DAY : day(since);
  const days = (end - start) / DAY + 1;
  if (days < 1 || days > 30 || end > today || start < today - 89 * DAY) fail('invalid_request');
  const previousStart = start - days * DAY;
  return {
    since: new Date(start).toISOString().slice(0, 10), until: new Date(end).toISOString().slice(0, 10), days,
    timeZone: 'UTC', previousSince: new Date(previousStart).toISOString().slice(0, 10),
    previousUntil: new Date(start - DAY).toISOString().slice(0, 10),
    comparisonAvailable: previousStart >= today - 89 * DAY,
  };
}
function rangeParams(range) {
  // Meta documents inclusive timestamps. Keep adjacent comparisons disjoint.
  return { since: String(day(range.since) / 1000), until: String((day(range.until) + DAY) / 1000 - 1) };
}
function valueResult(value, reason = 'not_returned') { return { value: count(value), reason: count(value) === null ? reason : null }; }
function compared(current, previous) {
  const value = current?.value ?? null;
  const previousValue = previous?.value ?? null;
  return {
    value, previousValue,
    changePercent: value !== null && previousValue !== null && previousValue > 0 ? Math.round((value - previousValue) / previousValue * 10000) / 100 : null,
    available: value !== null,
    reason: value === null ? current?.reason || 'not_returned' : null,
    previousReason: previousValue === null ? previous?.reason || 'not_returned' : null,
  };
}
function dataArray(body) { if (!body || !Array.isArray(body.data)) fail('invalid_response'); return body.data; }
function nextCursor(body) {
  if (!body?.paging?.next) return null;
  const after = body.paging.cursors?.after;
  // Never request paging.next: it may contain a token or point outside Meta.
  if (typeof after !== 'string' || !/^[A-Za-z0-9_\-=+/.]{1,2048}$/.test(after)) fail('invalid_response');
  return after;
}
function metricRow(body, metric) { return dataArray(body).find(row => row && row.name === metric); }
function breakdownRows(row, dimension) {
  const results = [];
  for (const group of Array.isArray(row?.total_value?.breakdowns) ? row.total_value.breakdowns.slice(0, 10) : []) {
    if (!Array.isArray(group?.dimension_keys) || !Array.isArray(group.results)) continue;
    const index = group.dimension_keys.indexOf(dimension);
    if (index < 0) continue;
    for (const result of group.results.slice(0, 200)) {
      const label = text(result?.dimension_values?.[index], 160);
      const value = count(result?.value);
      if (label && value !== null) results.push({ label, value });
    }
  }
  return [...new Map(results.map(item => [item.label, item])).values()].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)).slice(0, 45);
}
function media(raw) {
  const mediaId = validId(raw?.id);
  if (!mediaId) return null;
  const normalized = {
    id: mediaId,
    mediaType: ['IMAGE', 'VIDEO', 'CAROUSEL_ALBUM'].includes(raw.media_type) ? raw.media_type : null,
    mediaProductType: ['AD', 'FEED', 'STORY', 'REELS'].includes(raw.media_product_type) ? raw.media_product_type : null,
    caption: text(raw.caption, 5000), mediaUrl: safeUrl(raw.media_url), thumbnailUrl: safeUrl(raw.thumbnail_url),
    permalink: safeUrl(raw.permalink, 'permalink'), timestamp: instant(raw.timestamp), children: [],
    metrics: {}, insightPeriod: 'lifetime',
  };
  if (normalized.mediaType === 'CAROUSEL_ALBUM') {
    normalized.children = (Array.isArray(raw.children?.data) ? raw.children.data : []).slice(0, 20).map(child => ({
      id: validId(child?.id), mediaType: ['IMAGE', 'VIDEO'].includes(child?.media_type) ? child.media_type : null,
      mediaUrl: safeUrl(child?.media_url), thumbnailUrl: safeUrl(child?.thumbnail_url),
    })).filter(child => child.id);
  }
  for (const metric of MEDIA_METRICS) {
    const key = metric === 'saved' ? 'saves' : metric;
    const value = metric === 'likes' ? raw.like_count : metric === 'comments' ? raw.comments_count : null;
    normalized.metrics[key] = compared(valueResult(value), { value: null, reason: 'not_applicable' });
  }
  return normalized;
}
function providerError(body, status, context) {
  const error = body?.error || body;
  const code = Number(error?.code);
  if (code === 190 || code === 102 || status === 401) return new InstagramApiError('auth_expired');
  if ([4, 17, 32, 613, 80002, 80004].includes(code) || status === 429) return new InstagramApiError('rate_limit');
  if (code === 3006) return new InstagramApiError('below_threshold');
  if (code === 10 || code === 200 || status === 403) return new InstagramApiError('permission_denied');
  if (context === 'insights' && [100, 2500].includes(code)) return new InstagramApiError('unsupported_metric');
  if (status >= 500 || error?.is_transient === true) return new InstagramApiError('temporarily_unavailable');
  if (code === 100 || status === 400) return new InstagramApiError('invalid_request');
  return new InstagramApiError('temporarily_unavailable');
}

export class InstagramClient {
  #config; #fetch; #now; #timeoutMs; #budgetMs; #concurrency; #active = 0; #queue = [];
  constructor(config = {}, { fetchImpl = globalThis.fetch, now = () => new Date(), timeoutMs = 10_000, dashboardBudgetMs = 45_000, concurrency = 4 } = {}) {
    this.#config = { appId: config.appId, appSecret: config.appSecret, configId: config.configId, redirectUri: config.redirectUri, apiVersion: config.apiVersion || 'v27.0' };
    this.#fetch = fetchImpl;
    this.#now = now;
    this.#timeoutMs = Math.min(15_000, Math.max(10, Number(timeoutMs) || 10_000));
    this.#budgetMs = Math.min(60_000, Math.max(100, Number(dashboardBudgetMs) || 45_000));
    this.#concurrency = Math.min(6, Math.max(1, Math.floor(Number(concurrency) || 4)));
  }
  #configured() {
    const c = this.#config;
    if (!validId(c.appId) || !validId(c.configId) || typeof c.appSecret !== 'string' || !c.appSecret.trim() || !/^v\d{1,3}\.0$/.test(c.apiVersion) || typeof this.#fetch !== 'function') fail('invalid_configuration');
    try { const url = new URL(c.redirectUri); if (url.protocol !== 'https:' || url.username || url.password || url.hash) fail('invalid_configuration'); }
    catch { fail('invalid_configuration'); }
  }
  #clock() { const result = new Date(this.#now()); if (!Number.isFinite(result.getTime())) fail('invalid_configuration'); return result; }
  #context(limit = 60) { return { remaining: limit, deadline: Date.now() + this.#budgetMs, stop: null, unsupported: new Set(), warnings: new Map() }; }
  #warning(context, code, scope, metric = null) {
    const messages = {
      not_returned: 'A Meta não retornou dados suficientes para este indicador.',
      outside_retention: 'O período anterior está fora da retenção de 90 dias da Meta.',
      below_threshold: 'A Meta exige uma audiência mínima para disponibilizar este dado.',
      data_delay: 'Os dados da Meta podem levar até 48 horas para ficar completos.',
      media_limit: 'A prévia mostra até 12 publicações do período; o restante continua no Instagram.',
      series_coverage: 'A série diária inclui visualizações, alcance e interações. Seguidores e perdas são totais do período.',
    };
    const message = messages[code] || ERROR_INFO[code]?.[1] || ERROR_INFO.temporarily_unavailable[1];
    const warning = { code, scope, ...(metric ? { metric } : {}), message };
    context.warnings.set([code, scope, metric || ''].join(':'), warning);
  }
  async #slot(run) {
    if (this.#active >= this.#concurrency) {
      if (this.#queue.length >= 128) fail('rate_limit');
      await new Promise(resolve => this.#queue.push(resolve));
    } else this.#active += 1;
    try { return await run(); }
    finally { const next = this.#queue.shift(); if (next) next(); else this.#active -= 1; }
  }
  async #readJson(response) {
    const maximum = 2 * 1024 * 1024;
    if (Number(response.headers?.get?.('content-length')) > maximum) fail('invalid_response');
    let body;
    if (response.body?.getReader) {
      const reader = response.body.getReader(); const chunks = []; let size = 0;
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > maximum) { await reader.cancel(); fail('invalid_response'); }
          chunks.push(Buffer.from(chunk.value));
        }
      } finally { reader.releaseLock(); }
      body = Buffer.concat(chunks).toString('utf8');
    } else {
      body = await response.text();
      if (Buffer.byteLength(body) > maximum) fail('invalid_response');
    }
    try { const parsed = JSON.parse(body); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('invalid_response'); return parsed; }
    catch { fail('invalid_response'); }
  }
  async #request(path, params, accessToken = null, { context = null, kind = 'read' } = {}) {
    this.#configured();
    if (!/^\/(?:me(?:\/assigned_instagram_accounts)?|\d{1,32}(?:\/(?:insights|media))?|oauth\/access_token)$/.test(path)) fail('invalid_request');
    return this.#slot(async () => {
      if (context?.stop) fail(context.stop);
      if (context && Date.now() >= context.deadline) { context.stop = 'timeout'; fail('timeout'); }
      if (context && context.remaining-- <= 0) fail('request_budget');
      const url = new URL(`/${this.#config.apiVersion}${path}`, GRAPH_ORIGIN);
      for (const [key, value] of Object.entries(params || {})) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      const headers = { Accept: 'application/json' };
      if (accessToken) {
        headers.Authorization = `Bearer ${token(accessToken)}`;
        url.searchParams.set('appsecret_proof', createHmac('sha256', this.#config.appSecret).update(accessToken).digest('hex'));
      }
      const controller = new AbortController();
      const timeout = Math.max(1, Math.min(this.#timeoutMs, context ? context.deadline - Date.now() : this.#timeoutMs));
      let timer;
      try {
        const result = await Promise.race([
          (async () => {
            const response = await this.#fetch(url.href, { method: 'GET', headers, signal: controller.signal, redirect: 'error' });
            if (!response || response.redirected || (response.url && new URL(response.url).origin !== GRAPH_ORIGIN)) fail('invalid_response');
            let body;
            try { body = await this.#readJson(response); }
            catch (error) {
              // Authentication and throttling still matter when Meta returns an HTML/error gateway body.
              if ([401, 403, 429].includes(response.status) || response.status >= 500) throw providerError(null, response.status, kind);
              throw error;
            }
            if (!response.ok || body.error || body.error_type) throw providerError(body, response.status, kind);
            return body;
          })(),
          new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new InstagramApiError('timeout')); }, timeout); }),
        ]);
        return result;
      } catch (error) {
        const sanitized = error instanceof InstagramApiError ? error : new InstagramApiError(controller.signal.aborted ? 'timeout' : 'temporarily_unavailable');
        if (context && ['auth_expired', 'rate_limit'].includes(sanitized.code)) context.stop = sanitized.code;
        throw sanitized;
      } finally { clearTimeout(timer); }
    });
  }
  authorizationUrl(input) {
    this.#configured();
    const state = typeof input === 'string' ? input : input?.state;
    if (typeof state !== 'string' || !/^[A-Za-z0-9._~-]{16,512}$/.test(state)) fail('invalid_request');
    const url = new URL('https://www.facebook.com/dialog/oauth');
    for (const [key, value] of Object.entries({ client_id: this.#config.appId, config_id: this.#config.configId, redirect_uri: this.#config.redirectUri, response_type: 'code', prompt: 'login', state })) url.searchParams.set(key, value);
    return url.href;
  }
  async exchangeCode(input) {
    const code = typeof input === 'string' ? input : input?.code;
    if (typeof code !== 'string' || !code || code.length > 8192 || /[\u0000-\u0020\u007f]/.test(code)) fail('invalid_request');
    const response = await this.#request('/oauth/access_token', { client_id: this.#config.appId, client_secret: this.#config.appSecret, redirect_uri: this.#config.redirectUri, code });
    if (typeof response.access_token !== 'string' || !response.access_token || /[\s\u0000-\u001f\u007f]/.test(response.access_token)) fail('invalid_response');
    const seconds = count(response.expires_in);
    if (response.expires_in != null && (seconds === null || seconds > 315_360_000)) fail('invalid_response');
    const expiresIn = seconds > 0 ? seconds : null;
    const permissions = response.scope || response.permissions;
    const scopes = (Array.isArray(permissions) ? permissions : typeof permissions === 'string' ? permissions.split(/[\s,]+/) : []).filter(scope => typeof scope === 'string' && /^[a-z][a-z_]{1,80}$/.test(scope)).slice(0, 40);
    return { accessToken: response.access_token, expiresIn, expiresAt: expiresIn ? new Date(this.#clock().getTime() + expiresIn * 1000).toISOString() : null, userId: null, scopes };
  }
  async refreshToken() { fail('reconnect_required'); }
  async getConnections({ accessToken } = {}) {
    token(accessToken);
    const context = this.#context(12);
    const owner = await this.#request('/me', { fields: 'client_business_id' }, accessToken, { context });
    const clientBusinessId = validId(owner.client_business_id);
    if (!clientBusinessId) fail('invalid_response');
    const accounts = new Map(); const seen = new Set(); let after = null;
    for (let page = 0; page < 10; page += 1) {
      const body = await this.#request('/me/assigned_instagram_accounts', { fields: PROFILE_FIELDS, limit: 20, after }, accessToken, { context });
      for (const raw of dataArray(body)) {
        const account = profile(raw); accounts.set(account.instagramId, account);
        if (accounts.size > 200) fail('account_limit');
      }
      after = nextCursor(body);
      if (!after) return { clientBusinessId, accounts: [...accounts.values()], hasMore: false };
      if (seen.has(after)) fail('invalid_response');
      seen.add(after);
    }
    fail('account_limit');
  }
  async getProfile({ accessToken, instagramUserId, userId, instagramId } = {}) {
    const target = id(instagramUserId || instagramId || userId);
    const body = await this.#request('/' + target, { fields: PROFILE_FIELDS }, token(accessToken));
    return profile(body, target);
  }
  async #totals(accessToken, target, metrics, range, context, scope, individual = false) {
    const output = Object.fromEntries(metrics.map(metric => [metric, valueResult(null)]));
    const requested = metrics.filter(metric => !context.unsupported.has(metric));
    for (const metric of metrics) if (context.unsupported.has(metric)) output[metric] = valueResult(null, 'unsupported_metric');
    if (!requested.length) return output;
    try {
      const body = await this.#request('/' + target + '/insights', { metric: requested.join(','), period: 'day', metric_type: 'total_value', ...rangeParams(range) }, accessToken, { context, kind: 'insights' });
      for (const metric of requested) output[metric] = valueResult(metricRow(body, metric)?.total_value?.value);
      return output;
    } catch (error) {
      const safe = safeError(error);
      if (safe.reauthorize) throw safe;
      // One unsupported metric must not discard supported metrics in the same batch.
      if (safe.code === 'unsupported_metric' && requested.length > 1 && !individual) {
        const isolated = await Promise.all(requested.map(metric => this.#totals(accessToken, target, [metric], range, context, scope, true)));
        return Object.assign(output, ...isolated);
      }
      for (const metric of requested) {
        output[metric] = valueResult(null, safe.code);
        if (safe.code === 'unsupported_metric') context.unsupported.add(metric);
      }
      this.#warning(context, safe.code, scope, requested.length === 1 ? requested[0] : null);
      return output;
    }
  }
  async #follows(accessToken, target, range, context, scope, belowThreshold) {
    if (belowThreshold) return { follows: valueResult(null, 'below_threshold'), unfollows: valueResult(null, 'below_threshold') };
    try {
      const body = await this.#request('/' + target + '/insights', { metric: 'follows_and_unfollows', period: 'day', metric_type: 'total_value', breakdown: 'follow_type', ...rangeParams(range) }, accessToken, { context, kind: 'insights' });
      const entries = breakdownRows(metricRow(body, 'follows_and_unfollows'), 'follow_type');
      const values = new Map(entries.map(entry => [entry.label.toUpperCase(), entry.value]));
      return { follows: valueResult(values.get('FOLLOW')), unfollows: valueResult(values.get('UNFOLLOW')) };
    } catch (error) {
      const safe = safeError(error); if (safe.reauthorize) throw safe;
      this.#warning(context, safe.code, scope, 'follows_and_unfollows');
      return { follows: valueResult(null, safe.code), unfollows: valueResult(null, safe.code) };
    }
  }
  async #demographics(accessToken, target, context, belowThreshold) {
    const output = { timeframe: 'this_month', periodLabel: 'Últimos 30 dias disponíveis na Meta', age: [], gender: [], countries: [], cities: [], available: false, reason: belowThreshold ? 'below_threshold' : 'not_returned' };
    if (belowThreshold) return output;
    await Promise.all([['age', 'age'], ['gender', 'gender'], ['country', 'countries'], ['city', 'cities']].map(async ([dimension, key]) => {
      try {
        const body = await this.#request('/' + target + '/insights', { metric: 'follower_demographics', period: 'lifetime', metric_type: 'total_value', timeframe: 'this_month', breakdown: dimension }, accessToken, { context, kind: 'insights' });
        output[key] = breakdownRows(metricRow(body, 'follower_demographics'), dimension);
      } catch (error) {
        const safe = safeError(error); if (safe.reauthorize) throw safe;
        output.reason = safe.code; this.#warning(context, safe.code, 'demographics', dimension);
      }
    }));
    output.available = [output.age, output.gender, output.countries, output.cities].some(items => items.length > 0);
    if (output.available) output.reason = null;
    return output;
  }
  async #content(accessToken, target, range, context) {
    const items = new Map(); let after = null; let hasMore = false; const seen = new Set();
    try {
      for (let page = 0; page < 2; page += 1) {
        const body = await this.#request('/' + target + '/media', { fields: MEDIA_FIELDS, limit: 12, ...rangeParams(range), after }, accessToken, { context });
        for (const raw of dataArray(body)) {
          const item = media(raw);
          if (!item || !item.timestamp || item.timestamp.slice(0, 10) < range.since || item.timestamp.slice(0, 10) > range.until) continue;
          items.set(item.id, item);
        }
        after = nextCursor(body); hasMore = Boolean(after) || items.size > 12;
        if (!after || items.size >= 12) break;
        if (seen.has(after)) fail('invalid_response'); seen.add(after);
      }
    } catch (error) {
      const safe = safeError(error); if (safe.reauthorize) throw safe;
      this.#warning(context, safe.code, 'content');
    }
    const content = [...items.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 12);
    if (hasMore) this.#warning(context, 'media_limit', 'content');
    return { content, hasMore };
  }
  async #contentInsights(accessToken, item, context) {
    const requested = item.mediaProductType === 'STORY' ? ['views', 'reach', 'shares', 'total_interactions'] : MEDIA_METRICS;
    const collect = async metrics => {
      try {
        const body = await this.#request('/' + item.id + '/insights', { metric: metrics.join(','), period: 'lifetime' }, accessToken, { context, kind: 'insights' });
        for (const metric of metrics) {
          const row = metricRow(body, metric);
          // Media insights are lifetime values, never totals for the selected account range.
          const value = count(row?.total_value?.value) ?? (Array.isArray(row?.values) && row.values.length === 1 ? count(row.values[0]?.value) : null);
          const key = metric === 'saved' ? 'saves' : metric;
          if (value !== null) item.metrics[key] = compared(valueResult(value), { value: null, reason: 'not_applicable' });
        }
      } catch (error) {
        const safe = safeError(error); if (safe.reauthorize) throw safe;
        if (safe.code === 'unsupported_metric' && metrics.length > 1) {
          // Rescue supported metrics, with views/reach first, within the shared request budget.
          const missing = metrics.filter(metric => !item.metrics[metric === 'saved' ? 'saves' : metric].available);
          await Promise.all(missing.map(metric => collect([metric])));
          return;
        }
        for (const metric of metrics) {
          const value = item.metrics[metric === 'saved' ? 'saves' : metric];
          if (!value.available) value.reason = safe.code;
        }
        this.#warning(context, safe.code, 'content', metrics.length === 1 ? metrics[0] : null);
      }
    };
    await collect(requested);
  }
  async getDashboard({ accessToken, instagramUserId, instagramId, since, until } = {}) {
    this.#configured(); token(accessToken); const target = id(instagramUserId || instagramId);
    const now = this.#clock(); const range = rangeFor(since, until, now); const context = this.#context();
    const account = profile(await this.#request('/' + target, { fields: PROFILE_FIELDS }, accessToken, { context }), target);
    const belowThreshold = account.followersCount !== null && account.followersCount < 100;
    const previousRange = { since: range.previousSince, until: range.previousUntil };
    const blankPrevious = Object.fromEntries(METRIC_KEYS.map(metric => [metric, valueResult(null, 'outside_retention')]));
    const totals = async (requestedRange, scope) => {
      const [main, optional, growth] = await Promise.all([
        this.#totals(accessToken, target, CORE_METRICS, requestedRange, context, scope),
        this.#totals(accessToken, target, ['profile_views'], requestedRange, context, scope),
        this.#follows(accessToken, target, requestedRange, context, scope, belowThreshold),
      ]);
      return { ...main, ...optional, ...growth };
    };
    const [current, previous] = await Promise.all([totals(range, 'account'), range.comparisonAvailable ? totals(previousRange, 'comparison') : Promise.resolve(blankPrevious)]);
    if (!range.comparisonAvailable) this.#warning(context, 'outside_retention', 'comparison');
    const dates = Array.from({ length: range.days }, (_, index) => new Date(day(range.since) + index * DAY).toISOString().slice(0, 10));
    const [series, demographics, selected] = await Promise.all([
      Promise.all(dates.map(async date => {
        const values = await this.#totals(accessToken, target, DAILY_METRICS, { since: date, until: date }, context, 'series');
        return { date, views: values.views.value, reach: values.reach.value, total_interactions: values.total_interactions.value, follows: null, unfollows: null };
      })),
      this.#demographics(accessToken, target, context, belowThreshold),
      this.#content(accessToken, target, range, context),
    ]);
    await Promise.all(selected.content.map(item => this.#contentInsights(accessToken, item, context)));
    if (context.stop === 'auth_expired') fail('auth_expired');
    const metrics = Object.fromEntries(METRIC_KEYS.map(metric => [metric, compared(current[metric], previous[metric])]));
    range.comparisonAvailable = range.comparisonAvailable && Object.values(previous).some(result => result && result.value !== null);
    this.#warning(context, 'data_delay', 'account');
    this.#warning(context, 'series_coverage', 'series');
    if (belowThreshold) this.#warning(context, 'below_threshold', 'demographics');
    const missing = CORE_METRICS.some(metric => !metrics[metric].available) || series.some(row => DAILY_METRICS.some(metric => row[metric] === null));
    const failed = [...context.warnings.values()].some(warning => Object.hasOwn(ERROR_INFO, warning.code));
    return {
      provider: 'instagram', apiVersion: this.#config.apiVersion, generatedAt: now.toISOString(), account, range,
      metrics, series, demographics, content: selected.content,
      contentMeta: { limit: 12, hasMore: selected.hasMore, period: 'lifetime', note: 'Até 12 publicações criadas no período. Métricas por conteúdo são acumuladas desde a publicação e não representam apenas o período selecionado. Stories não estão incluídos neste histórico.' },
      warnings: [...context.warnings.values()].slice(0, 50), partial: missing || failed,
    };
  }
}

export function createInstagramClient(config, options) { return new InstagramClient(config, options); }

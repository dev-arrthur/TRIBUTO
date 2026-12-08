import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { InstagramApiError, InstagramClient, createInstagramClient } from '../src/marketing/instagram-client.mjs';

const NOW = '2026-12-08T12:00:00.000Z';
const ACCESS_TOKEN = 'test-business-system-user-token';
const CONFIG = Object.freeze({ appId: '12345', appSecret: 'test-app-secret', configId: '67890', redirectUri: 'https://maximum.example/api/marketing/instagram/callback', apiVersion: 'v27.0' });
const PROFILE = Object.freeze({ id: '111', username: 'maximum', name: 'Maximum', followers_count: 400, follows_count: 80, media_count: 50, profile_picture_url: 'https://scontent.cdninstagram.com/profile.jpg' });
const DAY = 86_400_000;
const DATE = { since: '2026-12-05', until: '2026-12-06' };

function json(body, status = 200, headers = {}) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }); }
function providerError(code, status = 400) { return json({ error: { code, message: `PRIVATE ${ACCESS_TOKEN} https://malicious.example/?access_token=${ACCESS_TOKEN}` } }, status); }
function rows(values) { return { data: Object.entries(values).map(([name, value]) => ({ name, total_value: { value } })) }; }
function seconds(date) { return Date.parse(date + 'T00:00:00.000Z') / 1000; }
function dateOf(value) { return new Date(Number(value) * 1000).toISOString().slice(0, 10); }
function client(fetchImpl, options = {}, config = CONFIG) { return createInstagramClient(config, { fetchImpl, now: () => NOW, ...options }); }
function safeCode(code) {
  return error => {
    assert.ok(error instanceof InstagramApiError);
    assert.equal(error.code, code);
    assert.doesNotMatch(error.message + JSON.stringify(error), /PRIVATE|malicious|access_token|test-business-system-user-token/);
    assert.equal(Object.hasOwn(error, 'cause'), false);
    return true;
  };
}
function harness(handler, options = {}) {
  const calls = []; let active = 0; let maximumActive = 0;
  const api = client(async (input, init) => {
    const url = new URL(input);
    calls.push({ url, init }); active += 1; maximumActive = Math.max(maximumActive, active);
    try {
      await new Promise(resolve => setImmediate(resolve));
      return await handler(url, init, calls.length);
    } finally { active -= 1; }
  }, options);
  return { api, calls, get maximumActive() { return maximumActive; } };
}
function ordinaryResponse(url, { profile = PROFILE, content = [] } = {}) {
  if (url.pathname === '/v27.0/111') return json(profile);
  if (url.pathname === '/v27.0/111/media') return json({ data: content });
  if (url.pathname.endsWith('/insights')) {
    const metrics = url.searchParams.get('metric').split(',');
    if (metrics.includes('follower_demographics') || metrics.includes('follows_and_unfollows')) return json({ data: [] });
    return json(rows(Object.fromEntries(metrics.map(name => [name, 1]))));
  }
  throw new Error('Unexpected mock request: ' + url.pathname);
}

test('Unified Login usa configuração Meta sem expor segredo nem solicitar escopos antigos', () => {
  const api = new InstagramClient(CONFIG);
  const url = new URL(api.authorizationUrl({ state: 'a-valid-csrf-state-123456789' }));
  assert.equal(url.origin + url.pathname, 'https://www.facebook.com/dialog/oauth');
  assert.equal(url.searchParams.get('config_id'), CONFIG.configId);
  assert.equal(url.searchParams.get('client_id'), CONFIG.appId);
  assert.equal(url.searchParams.get('redirect_uri'), CONFIG.redirectUri);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('prompt'), 'login');
  assert.equal(url.searchParams.get('scope'), null);
  assert.doesNotMatch(url.href, /app-secret|instagram_business|client_secret/);
  assert.throws(() => api.authorizationUrl({ state: 'short' }), safeCode('invalid_request'));
  assert.throws(() => new InstagramClient({ ...CONFIG, apiVersion: 'v27.0/../evil' }).authorizationUrl('long-enough-state-123'), safeCode('invalid_configuration'));
  assert.throws(() => new InstagramClient({ ...CONFIG, redirectUri: 'http://maximum.example/callback' }).authorizationUrl('long-enough-state-123'), safeCode('invalid_configuration'));
});

test('troca de código usa Graph v27 e respeita expiração informada, sem presumir renovação Instagram Login', async () => {
  const { api, calls } = harness(() => json({ access_token: ACCESS_TOKEN, expires_in: 3600, scope: 'instagram_basic,instagram_manage_insights' }));
  const credential = await api.exchangeCode({ code: 'valid-code-without-whitespace' });
  assert.deepEqual(credential, { accessToken: ACCESS_TOKEN, expiresIn: 3600, expiresAt: '2026-12-08T13:00:00.000Z', userId: null, scopes: ['instagram_basic', 'instagram_manage_insights'] });
  assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://graph.facebook.com/v27.0/oauth/access_token');
  assert.equal(calls[0].url.searchParams.get('client_secret'), CONFIG.appSecret);
  assert.equal(calls[0].init.redirect, 'error');
  await assert.rejects(api.refreshToken({ accessToken: ACCESS_TOKEN }), safeCode('reconnect_required'));
  assert.equal(calls.length, 1);
  for (const expires_in of [undefined, 0]) {
    const value = await client(() => json({ access_token: ACCESS_TOKEN, expires_in })).exchangeCode('valid-code');
    assert.equal(value.expiresIn, null); assert.equal(value.expiresAt, null);
  }
  for (const expires_in of [-1, 1.5, 'invalid', 315_360_001]) {
    await assert.rejects(client(() => json({ access_token: ACCESS_TOKEN, expires_in })).exchangeCode('valid-code'), safeCode('invalid_response'));
  }
  await assert.rejects(client(() => json({ access_token: 'bad\ntoken' })).exchangeCode('valid-code'), safeCode('invalid_response'));
});

test('perfil sanitizado mantém zeros reais, identidade profissional e token só em cabeçalho', async () => {
  const { api, calls } = harness(() => json({ ...PROFILE, followers_count: 0, follows_count: null, media_count: false, account_type: 'PERSONAL', biography: ' A\u0000 B ', profile_picture_url: 'https://cdninstagram.com.attacker.example/profile.jpg', website: 'https://maximum.example/about#section', access_token: 'do-not-copy', secret: 'do-not-copy' }));
  const account = await api.getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' });
  assert.deepEqual(account, { instagramId: '111', username: 'maximum', name: 'Maximum', accountType: 'PROFESSIONAL', profilePictureUrl: null, biography: 'A B', website: 'https://maximum.example/about', followersCount: 0, followsCount: null, mediaCount: null });
  const request = calls[0];
  assert.equal(request.init.headers.Authorization, 'Bearer ' + ACCESS_TOKEN);
  assert.equal(request.url.searchParams.has('access_token'), false);
  assert.equal(request.url.searchParams.get('appsecret_proof'), createHmac('sha256', CONFIG.appSecret).update(ACCESS_TOKEN).digest('hex'));
  assert.equal(request.url.searchParams.get('fields').includes('account_type'), false);
  await assert.rejects(api.getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: 'me' }), safeCode('invalid_request'));
  assert.equal(calls.length, 1);
  for (const profile_picture_url of ['http://cdninstagram.com/a.jpg', 'https://user:pass@cdninstagram.com/a.jpg', 'https://cdninstagram.com/a.jpg?access_token=secret', 'https://127.0.0.1/a.jpg']) {
    const result = await client(() => json({ ...PROFILE, profile_picture_url })).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' });
    assert.equal(result.profilePictureUrl, null);
  }
  await assert.rejects(client(() => json({ ...PROFILE, id: '222' })).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode('invalid_response'));
});

test('conexão importa todas as páginas autorizadas sem seguir paging.next externo ou duplicar contas', async () => {
  const { api, calls } = harness(url => {
    if (url.pathname === '/v27.0/me') return json({ id: 'system-user', client_business_id: '999' });
    assert.equal(url.pathname, '/v27.0/me/assigned_instagram_accounts');
    if (!url.searchParams.get('after')) return json({ data: [PROFILE], paging: { next: `https://attacker.example/?access_token=${ACCESS_TOKEN}`, cursors: { after: 'cursor-page-2==' } } });
    assert.equal(url.searchParams.get('after'), 'cursor-page-2==');
    return json({ data: [PROFILE, { ...PROFILE, id: '222', username: 'second' }] });
  });
  const result = await api.getConnections({ accessToken: ACCESS_TOKEN });
  assert.equal(result.clientBusinessId, '999');
  assert.deepEqual(result.accounts.map(account => account.instagramId), ['111', '222']);
  assert.equal(result.accounts[0].accountType, 'PROFESSIONAL');
  assert.equal(result.hasMore, false);
  assert.equal(calls.length, 3);
  for (const { url } of calls) assert.equal(url.origin, 'https://graph.facebook.com');
});

test('paginação malformada, circular ou acima do limite falha sem importar subconjunto silencioso', async () => {
  for (const after of [undefined, 'https://attacker.example/cursor', 'bad\ncursor']) {
    const api = client(input => new URL(input).pathname.endsWith('/me') ? json({ client_business_id: '999' }) : json({ data: [PROFILE], paging: { next: 'not-followed', cursors: { after } } }));
    await assert.rejects(api.getConnections({ accessToken: ACCESS_TOKEN }), safeCode('invalid_response'));
  }
  const loop = client(input => new URL(input).pathname.endsWith('/me') ? json({ client_business_id: '999' }) : json({ data: [PROFILE], paging: { next: 'not-followed', cursors: { after: 'same-cursor' } } }));
  await assert.rejects(loop.getConnections({ accessToken: ACCESS_TOKEN }), safeCode('invalid_response'));
  let page = 0;
  const limit = client(input => {
    if (new URL(input).pathname.endsWith('/me')) return json({ client_business_id: '999' });
    page += 1;
    return json({ data: Array.from({ length: 20 }, (_, i) => ({ ...PROFILE, id: String(page * 20 + i) })), paging: { next: 'not-followed', cursors: { after: 'page-' + page } } });
  });
  await assert.rejects(limit.getConnections({ accessToken: ACCESS_TOKEN }), safeCode('account_limit'));
  assert.equal(page, 10);
});

test('erros do provedor e respostas inválidas nunca expõem corpo, token ou URLs', async () => {
  for (const [providerCode, status, expected] of [[190, 400, 'auth_expired'], [4, 400, 'rate_limit'], [80002, 400, 'rate_limit'], [3006, 400, 'below_threshold'], [200, 403, 'permission_denied'], [1, 503, 'temporarily_unavailable'], [100, 400, 'invalid_request']]) {
    await assert.rejects(client(() => providerError(providerCode, status)).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode(expected));
  }
  for (const [status, expected] of [[200, 'invalid_response'], [401, 'auth_expired'], [429, 'rate_limit'], [503, 'temporarily_unavailable']]) {
    await assert.rejects(client(() => new Response('PRIVATE ' + ACCESS_TOKEN, { status })).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode(expected));
  }
  await assert.rejects(client(() => { throw new Error('PRIVATE ' + ACCESS_TOKEN); }).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode('temporarily_unavailable'));
  await assert.rejects(client(() => json(PROFILE, 200, { 'content-length': 2 * 1024 * 1024 + 1 })).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode('invalid_response'));
  await assert.rejects(client(() => ({ redirected: true, url: 'https://attacker.example' })).getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode('invalid_response'));
});

test('timeout aborta a consulta e encerra também leitura de resposta pendente', async () => {
  let aborted = false;
  const api = client((input, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => { aborted = true; reject(new Error('PRIVATE transport')); }, { once: true });
  }), { timeoutMs: 20 });
  await assert.rejects(api.getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode('timeout'));
  assert.equal(aborted, true);
  const body = client(() => new Response(new ReadableStream({ start() {} })), { timeoutMs: 20 });
  await assert.rejects(body.getProfile({ accessToken: ACCESS_TOKEN, instagramUserId: '111' }), safeCode('timeout'));
});

test('painel mantém alcance único do período, comparação independente, lacunas e métricas parciais', async () => {
  const h = harness(url => {
    if (url.pathname === '/v27.0/111') return json(PROFILE);
    if (url.pathname === '/v27.0/111/media') return json({ data: [] });
    const metrics = url.searchParams.get('metric').split(',');
    if (metrics[0] === 'profile_views') return providerError(100);
    if (metrics[0] === 'follower_demographics') {
      const dimension = url.searchParams.get('breakdown');
      assert.equal(url.searchParams.get('timeframe'), 'this_month');
      assert.equal(url.searchParams.has('since'), false);
      assert.equal(url.searchParams.has('until'), false);
      return json({ data: [{ name: 'follower_demographics', total_value: { breakdowns: [{ dimension_keys: ['timeframe', dimension], results: [{ dimension_values: ['THIS_MONTH', dimension === 'country' ? 'BR' : 'group'], value: '25' }, { dimension_values: ['THIS_MONTH', 'invalid'], value: null }] }] } }] });
    }
    if (metrics[0] === 'follows_and_unfollows') return json({ data: [{ name: 'follows_and_unfollows', total_value: { breakdowns: [{ dimension_keys: ['follow_type'], results: [{ dimension_values: ['FOLLOW'], value: 4 }, { dimension_values: ['UNFOLLOW'], value: 0 }] }] } }] });
    const since = dateOf(url.searchParams.get('since')); const until = dateOf(url.searchParams.get('until'));
    assert.equal(Number(url.searchParams.get('until')), seconds(until) + DAY / 1000 - 1);
    const previous = since === '2026-12-03';
    if (since === until) return json(rows({ views: since === '2026-12-05' ? 110 : 90, reach: 80, total_interactions: since === '2026-12-05' ? 4 : null }));
    const values = Object.fromEntries(metrics.map(metric => [metric, 10]));
    values.views = previous ? 0 : 200; values.reach = previous ? 50 : 100; values.likes = previous ? 10 : 0;
    delete values.shares;
    return json(rows(values));
  });
  const dashboard = await h.api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
  assert.equal(dashboard.provider, 'instagram');
  assert.equal(dashboard.generatedAt, NOW);
  assert.deepEqual(dashboard.range, { ...DATE, days: 2, timeZone: 'UTC', previousSince: '2026-12-03', previousUntil: '2026-12-04', comparisonAvailable: true });
  assert.equal(dashboard.metrics.reach.value, 100);
  assert.equal(dashboard.metrics.reach.previousValue, 50);
  assert.equal(dashboard.metrics.reach.changePercent, 100);
  assert.equal(dashboard.series.reduce((sum, row) => sum + row.reach, 0), 160);
  assert.equal(dashboard.metrics.views.changePercent, null);
  assert.equal(dashboard.metrics.likes.value, 0); assert.equal(dashboard.metrics.likes.available, true); assert.equal(dashboard.metrics.likes.changePercent, -100);
  assert.equal(dashboard.metrics.shares.value, null); assert.equal(dashboard.metrics.shares.available, false);
  assert.equal(dashboard.metrics.profile_views.reason, 'unsupported_metric');
  assert.equal(dashboard.metrics.follows.value, 4); assert.equal(dashboard.metrics.unfollows.value, 0);
  assert.deepEqual(dashboard.series.map(row => [row.date, row.total_interactions, row.follows]), [['2026-12-05', 4, null], ['2026-12-06', null, null]]);
  assert.deepEqual(dashboard.demographics.countries, [{ label: 'BR', value: 25 }]);
  assert.equal(dashboard.demographics.available, true);
  assert.equal(dashboard.demographics.timeframe, 'this_month');
  assert.equal(dashboard.partial, true);
  assert.ok(dashboard.warnings.some(warning => warning.code === 'data_delay'));
  assert.doesNotMatch(JSON.stringify(dashboard), /PRIVATE|access_token|test-business-system-user-token/);
  assert.ok(h.calls.length <= 60);
  assert.ok(h.maximumActive <= 4);
});

test('métrica de conta incompatível é isolada sem descartar alcance e visualizações suportados', async () => {
  const { api, calls } = harness(url => {
    if (url.pathname === '/v27.0/111/insights') {
      const metrics = url.searchParams.get('metric').split(',');
      if (metrics.includes('reposts')) return providerError(100);
    }
    return ordinaryResponse(url);
  });
  const dashboard = await api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
  assert.equal(dashboard.metrics.views.value, 1); assert.equal(dashboard.metrics.reach.value, 1);
  assert.equal(dashboard.metrics.reposts.value, null); assert.equal(dashboard.metrics.reposts.reason, 'unsupported_metric');
  assert.ok(calls.some(({ url }) => url.searchParams.get('metric') === 'reposts'));
  assert.ok(calls.length <= 60);
});

test('conteúdo respeita datas, URLs e carrosséis; insights são lifetime e recuperam lote parcialmente incompatível', async () => {
  const content = [
    { id: '222', media_type: 'CAROUSEL_ALBUM', media_product_type: 'FEED', timestamp: '2026-12-05T14:00:00+0000', caption: 'Publicação do período', media_url: 'https://scontent.cdninstagram.com/cover.jpg', permalink: 'https://www.instagram.com/p/valid/', like_count: 5, comments_count: 0, children: { data: [{ id: '224', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/child.jpg' }, { id: '225', media_type: 'VIDEO', media_url: 'http://cdninstagram.com/unsafe.mp4', thumbnail_url: 'https://scontent.fbcdn.net/child.jpg' }] } },
    { id: '223', media_type: 'VIDEO', media_product_type: 'REELS', timestamp: '2026-12-06T22:00:00Z', thumbnail_url: 'https://scontent.fbcdn.net/video.jpg', permalink: 'https://attacker.example/post', like_count: null, comments_count: 2 },
    { id: '226', media_type: 'IMAGE', timestamp: '2026-12-04T23:59:59Z', media_url: 'https://scontent.cdninstagram.com/outside.jpg' },
  ];
  const { api, calls } = harness(url => {
    if (['/v27.0/222/insights', '/v27.0/223/insights'].includes(url.pathname)) {
      assert.equal(url.searchParams.get('period'), 'lifetime');
      assert.equal(url.searchParams.has('since'), false);
      const metrics = url.searchParams.get('metric').split(',');
      if (url.pathname.includes('/222/') && metrics.includes('total_interactions')) return providerError(100);
      return json({ data: metrics.map(name => ({ name, values: [{ value: name === 'saved' ? 0 : 12 }] })) });
    }
    return ordinaryResponse(url, { content });
  });
  const dashboard = await api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
  assert.deepEqual(dashboard.content.map(item => item.id), ['223', '222']);
  const [reel, carousel] = dashboard.content;
  assert.equal(reel.mediaUrl, null); assert.equal(reel.thumbnailUrl, 'https://scontent.fbcdn.net/video.jpg'); assert.equal(reel.permalink, null);
  assert.equal(carousel.mediaType, 'CAROUSEL_ALBUM'); assert.equal(carousel.children.length, 2);
  assert.equal(carousel.children[1].mediaUrl, null);
  assert.equal(carousel.timestamp, '2026-12-05T14:00:00.000Z');
  assert.equal(carousel.metrics.views.value, 12); assert.equal(carousel.metrics.reach.value, 12);
  assert.equal(carousel.metrics.saves.value, 0); assert.equal(carousel.metrics.saves.available, true);
  assert.equal(carousel.metrics.likes.value, 5); assert.equal(carousel.metrics.comments.value, 0);
  assert.equal(carousel.metrics.total_interactions.value, null); assert.equal(carousel.metrics.total_interactions.reason, 'unsupported_metric');
  assert.equal(carousel.insightPeriod, 'lifetime'); assert.equal(dashboard.contentMeta.period, 'lifetime');
  assert.match(dashboard.contentMeta.note, /Stories não estão incluídos/);
  assert.ok(calls.every(({ url }) => !['/v27.0/224/insights', '/v27.0/225/insights', '/v27.0/226/insights'].includes(url.pathname)));
});

test('limite de 12 publicações informa cobertura e não busca páginas remotas', async () => {
  const content = Array.from({ length: 12 }, (_, index) => ({ id: String(300 + index), media_type: 'IMAGE', timestamp: '2026-12-06T12:00:00Z', like_count: 0, comments_count: 0 }));
  const { api, calls } = harness(url => {
    if (url.pathname.endsWith('/111/media')) return json({ data: content, paging: { next: 'https://attacker.example/next', cursors: { after: 'more-posts' } } });
    return ordinaryResponse(url);
  });
  const result = await api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
  assert.equal(result.content.length, 12); assert.equal(result.contentMeta.hasMore, true);
  assert.ok(result.warnings.some(warning => warning.code === 'media_limit'));
  assert.equal(calls.filter(({ url }) => url.pathname.endsWith('/media')).length, 1);
  assert.ok(calls.every(({ url }) => url.origin === 'https://graph.facebook.com'));
});

test('retenção de 90 dias desativa comparação indisponível; limiar de audiência não fabrica dados', async () => {
  const earliest = new Date(Date.parse(NOW.slice(0, 10)) - 89 * DAY).toISOString().slice(0, 10);
  const { api, calls } = harness(url => ordinaryResponse(url, { profile: { ...PROFILE, followers_count: 99 } }));
  const result = await api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', since: earliest, until: earliest });
  assert.equal(result.range.comparisonAvailable, false);
  assert.equal(result.metrics.reach.previousValue, null); assert.equal(result.metrics.reach.previousReason, 'outside_retention');
  assert.equal(result.metrics.follows.value, null); assert.equal(result.metrics.follows.reason, 'below_threshold');
  assert.equal(result.demographics.available, false); assert.equal(result.demographics.reason, 'below_threshold');
  assert.ok(calls.every(({ url }) => !url.searchParams.has('since') || Number(url.searchParams.get('since')) >= seconds(earliest)));
  assert.ok(calls.every(({ url }) => !['follows_and_unfollows', 'follower_demographics'].includes(url.searchParams.get('metric'))));
});

test('datas inválidas, futuras, invertidas e fora da retenção são recusadas antes de consultar a Meta', async () => {
  const { api, calls } = harness(() => json(PROFILE));
  for (const range of [
    { since: '2026-02-30', until: '2026-12-05' }, { since: '2026-12-09', until: '2026-12-09' },
    { since: '2026-12-06', until: '2026-12-05' }, { since: '2026-11-01', until: '2026-12-01' },
    { since: '2026-09-01', until: '2026-09-02' }, { since: '2026-12-5', until: '2026-12-06' },
  ]) await assert.rejects(api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...range }), safeCode('invalid_request'));
  assert.equal(calls.length, 0);
});

test('orçamento limita painel de 30 dias a 60 requisições e preserva resultados parciais', async () => {
  const content = Array.from({ length: 12 }, (_, index) => ({ id: String(300 + index), media_type: 'IMAGE', timestamp: '2026-12-06T12:00:00Z', like_count: 0, comments_count: 0 }));
  const h = harness(url => {
    if (url.pathname.endsWith('/insights') && !url.pathname.startsWith('/v27.0/111/')) {
      const metrics = url.searchParams.get('metric').split(',');
      if (metrics.length > 1) return providerError(100);
    }
    return ordinaryResponse(url, { content });
  }, { concurrency: 3 });
  const result = await h.api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', since: '2026-11-08', until: '2026-12-07' });
  assert.equal(result.series.length, 30); assert.equal(result.content.length, 12);
  assert.equal(h.calls.length, 60); assert.ok(h.maximumActive <= 3);
  assert.ok(result.warnings.some(warning => warning.code === 'request_budget'));
  assert.equal(result.partial, true); assert.equal(result.metrics.reach.value, 1);
  assert.ok(result.content.some(item => item.metrics.views.value === null));
});

test('revogação durante insights exige reconexão; limitação temporária preserva perfil sem inventar números', async () => {
  for (const [code, expected] of [[190, 'auth_expired'], [4, 'rate_limit']]) {
    const h = harness(url => url.pathname === '/v27.0/111' ? json(PROFILE) : providerError(code));
    if (expected === 'auth_expired') {
      await assert.rejects(h.api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE }), safeCode(expected));
    } else {
      const result = await h.api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
      assert.equal(result.account.username, 'maximum'); assert.equal(result.partial, true);
      assert.equal(result.metrics.views.value, null); assert.equal(result.metrics.views.reason, 'rate_limit');
      assert.ok(result.series.every(row => row.reach === null));
      assert.ok(result.warnings.some(warning => warning.code === 'rate_limit'));
      assert.ok(h.calls.length <= 5);
    }
  }
});

test('valores ausentes, negativos, booleanos e agregados de série não se tornam indicadores válidos', async () => {
  const { api } = harness(url => {
    if (url.pathname === '/v27.0/111/insights') {
      const metrics = url.searchParams.get('metric').split(',');
      if (metrics.includes('follows_and_unfollows')) return json({ data: [{ name: 'follows_and_unfollows', total_value: { breakdowns: [{ dimension_keys: ['follow_type'], results: [{ dimension_values: ['FOLLOWER'], value: 15 }, { dimension_values: ['NON_FOLLOWER'], value: 8 }] }] } }] });
      if (metrics.includes('reach')) return json({ data: [{ name: 'views', total_value: { value: false } }, { name: 'reach', values: [{ value: 10 }, { value: 20 }] }, { name: 'likes', total_value: { value: -1 } }, { name: 'comments', total_value: { value: '0' } }] });
    }
    return ordinaryResponse(url);
  });
  const result = await api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
  assert.equal(result.metrics.views.value, null); assert.equal(result.metrics.reach.value, null);
  assert.equal(result.metrics.likes.value, null); assert.equal(result.metrics.comments.value, 0);
  assert.equal(result.metrics.follows.value, null); assert.equal(result.metrics.unfollows.value, null);
  assert.ok(result.series.every(row => row.reach === null));
});

test('erro 3006 deixa demografia indisponível por audiência sem invalidar métricas suportadas', async () => {
  const { api } = harness(url => url.searchParams.get('metric') === 'follower_demographics' ? providerError(3006) : ordinaryResponse(url));
  const result = await api.getDashboard({ accessToken: ACCESS_TOKEN, instagramUserId: '111', ...DATE });
  assert.equal(result.account.accountType, 'PROFESSIONAL');
  assert.equal(result.demographics.available, false);
  assert.equal(result.demographics.reason, 'below_threshold');
  assert.equal(result.metrics.views.value, 1);
  assert.ok(result.warnings.some(warning => warning.code === 'below_threshold' && warning.scope === 'demographics'));
});

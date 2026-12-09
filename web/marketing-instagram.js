const API = '/marketing/instagram';
const DAY = 86_400_000;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const INSTAGRAM_ID = /^\d{1,64}$/;
const NS = 'http://www.w3.org/2000/svg';
const NUMBER = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const PERCENT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const AXIS_NUMBER = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const SHORT_DATE = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', timeZone: 'UTC' });
const DATE_TIME = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const SELECTION_TIME = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const METRICS = {
  views: ['Visualizações', 'eye', 'Quantidade de vezes que o conteúdo foi exibido. Uma pessoa pode gerar mais de uma visualização.'],
  reach: ['Contas alcançadas', 'people', 'Contas únicas alcançadas no período. O alcance diário não deve ser somado para calcular o alcance único do período.'],
  total_interactions: ['Interações', 'heart', 'Interações com os conteúdos disponibilizadas pela Meta, como curtidas, comentários, salvamentos e compartilhamentos.'],
  accounts_engaged: ['Contas engajadas', 'spark', 'Contas únicas que interagiram com o conteúdo no período informado.'],
  profile_views: ['Visitas ao perfil', 'profile', 'Quantidade de visualizações do perfil disponibilizada pela Meta para este período.'],
  profile_links_taps: ['Toques no perfil', 'link', 'Toques nos componentes de contato do perfil, como endereço, telefone, e-mail e mensagem, conforme os dados fornecidos pela Meta.'],
  likes: ['Curtidas', 'heart', 'Curtidas informadas pela Meta. Nos conteúdos individuais, o valor é acumulado desde a publicação.'],
  comments: ['Comentários', 'comment', 'Comentários recebidos. Nos conteúdos individuais, o valor é acumulado desde a publicação.'],
  shares: ['Compartilhamentos', 'share', 'Vezes em que o conteúdo foi compartilhado, quando essa métrica é disponibilizada pela Meta.'],
  saves: ['Salvamentos', 'bookmark', 'Vezes em que o conteúdo foi salvo, quando essa métrica é disponibilizada pela Meta.'],
  replies: ['Respostas', 'reply', 'Respostas disponibilizadas pela Meta para os conteúdos da conta.'],
  reposts: ['Republicações', 'repeat', 'Republicações disponibilizadas pela Meta para este período.'],
  follows: ['Novos seguidores', 'userPlus', 'Novos seguidores informados pela Meta durante o período. Não corresponde ao total atual de seguidores.'],
  unfollows: ['Deixaram de seguir', 'userMinus', 'Contas que deixaram de seguir o perfil ou saíram do Instagram durante o período, conforme os dados disponíveis da Meta.'],
};
const MAIN_METRICS = ['views', 'reach', 'total_interactions', 'accounts_engaged', 'profile_views', 'profile_links_taps'];
const CHART_METRICS = ['views', 'reach', 'total_interactions'];
const ENGAGEMENT = ['likes', 'comments', 'saves', 'shares', 'replies', 'reposts'];
const CALLBACK_ERRORS = {
  access_denied: 'A autorização foi cancelada. Quando quiser, conecte a conta novamente.',
  invalid_state: 'Não foi possível validar esta autorização. Inicie uma nova conexão pelo painel.',
  session_expired: 'Sua sessão expirou durante a conexão. Entre novamente e repita a autorização.',
  account_mismatch: 'A conta autorizada não corresponde à conta que você está reconectando. Confira a conta escolhida na Meta.',
  no_accounts: 'Nenhuma conta profissional ficou disponível. Confira as contas e as permissões selecionadas no login da Meta.',
  auth_expired: 'A autorização expirou. Conecte a conta novamente para retomar as atualizações.',
  permission_denied: 'A Meta não concedeu todas as permissões necessárias. Revise a autorização da conta.',
  rate_limit: 'A Meta limitou temporariamente novas solicitações. Tente conectar novamente mais tarde.',
  account_limit: 'O limite de contas conectadas foi atingido. Revise as conexões existentes.',
  not_configured: 'A configuração da integração ainda precisa ser concluída por um administrador.',
  connection_failed: 'Não foi possível concluir a conexão. Tente novamente pelo botão Conectar conta.',
};
const PATHS = {
  instagram: ['M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Z', 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0', 'M17.5 6.5h.01'],
  arrow: ['M5 12h14', 'm14 7 5 5-5 5'],
  external: ['M14 3h7v7', 'M21 3 11 13', 'M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'],
  plus: ['M12 5v14', 'M5 12h14'],
  close: ['m6 6 12 12', 'M18 6 6 18'],
  check: ['m5 12 4 4 10-10'],
  chevron: ['m9 5 7 7-7 7'],
  refresh: ['M20 7a9 9 0 1 0 1 9', 'M20 3v5h-5'],
  download: ['M12 3v12', 'm7 10 5 5 5-5', 'M4 16v5h16v-5'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
  people: ['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M2 21v-2a7 7 0 0 1 14 0v2', 'M17 4a4 4 0 0 1 0 7', 'M22 21v-2a7 7 0 0 0-4-6'],
  profile: ['M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21v-2a8 8 0 0 1 16 0v2'],
  userPlus: ['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M2 21v-2a7 7 0 0 1 14 0v2', 'M20 8v6', 'M17 11h6'],
  userMinus: ['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M2 21v-2a7 7 0 0 1 14 0v2', 'M17 11h6'],
  heart: ['M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z'],
  comment: ['M21 11.5a8.5 8.5 0 0 1-9 8.5 9 9 0 0 1-4-.9L3 21l1.9-5a9 9 0 0 1-.9-4.5 8.5 8.5 0 0 1 17 0Z'],
  share: ['m22 2-7 20-4-9-9-4 20-7Z', 'M22 2 11 13'],
  bookmark: ['M5 3h14v18l-7-4-7 4V3Z'],
  reply: ['m9 4-7 7 7 7', 'M2 11h12a7 7 0 0 1 7 7v3'],
  repeat: ['m17 2 4 4-4 4', 'M3 11V8a2 2 0 0 1 2-2h16', 'm7 22-4-4 4-4', 'M21 13v3a2 2 0 0 1-2 2H3'],
  link: ['M10 13a5 5 0 0 0 7 .3l3-3a5 5 0 0 0-7-7l-2 2', 'M14 11a5 5 0 0 0-7-.3l-3 3a5 5 0 0 0 7 7l2-2'],
  spark: ['m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z'],
  chart: ['M4 3v17h17', 'm7 14 4-5 4 3 5-7'],
  grid: ['M3 3h7v7H3V3Z', 'M14 3h7v7h-7V3Z', 'M3 14h7v7H3v-7Z', 'M14 14h7v7h-7v-7Z'],
  calendar: ['M4 5h16v16H4V5Z', 'M8 2v6', 'M16 2v6', 'M4 11h16'],
  clock: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M12 7v5l3 2'],
  shield: ['m12 3 9 4v6c0 5-9 9-9 9s-9-4-9-9V7l9-4Z', 'm8 12 3 3 5-6'],
  info: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M12 11v6', 'M12 7h.01'],
  warning: ['M12 3 2 21h20L12 3Z', 'M12 9v5', 'M12 17h.01'],
  search: ['M19 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', 'm16 16 5 5'],
  image: ['M3 3h18v18H3V3Z', 'm3 17 6-6 4 4 3-3 5 5', 'M8 7h.01'],
  play: ['m9 5 11 7-11 7V5Z'],
  layers: ['m12 3 10 5-10 5L2 8l10-5Z', 'm2 12 10 5 10-5', 'm2 16 10 5 10-5'],
  film: ['M4 3h16v18H4V3Z', 'M4 8h16', 'M4 16h16', 'M9 3v5', 'M15 3v5', 'M9 16v5', 'M15 16v5'],
  globe: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M3 12h18', 'M12 3a19 19 0 0 1 0 18 19 19 0 0 1 0-18Z'],
  pin: ['M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z', 'M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
  copy: ['M8 8h13v13H8V8Z', 'M16 8V3H3v13h5'],
  disconnect: ['M7 7 3 3', 'm17 17 4 4', 'M4 11 8 7l9 9-4 4-9-9Z', 'm14 3 7 7-4 4-7-7 4-4Z', 'm7 17-4 4'],
};
let instances = 0;

function el(tag, className, text) {
  const value = document.createElement(tag);
  if (className) value.className = className;
  if (text !== undefined) value.textContent = text;
  return value;
}
function svg(tag, attrs = {}) {
  const value = document.createElementNS(NS, tag);
  for (const [key, content] of Object.entries(attrs)) value.setAttribute(key, String(content));
  return value;
}
function icon(name) {
  const value = svg('svg', { viewBox: '0 0 24 24', class: 'mi-icon', 'aria-hidden': 'true', focusable: 'false' });
  for (const d of PATHS[name] || PATHS.info) value.append(svg('path', { d }));
  return value;
}
function button(label, className = 'mi-button', symbol) {
  const value = el('button', className);
  value.type = 'button';
  if (symbol) value.append(icon(symbol));
  value.append(el('span', '', label));
  return value;
}
function link(label, href, className = 'mi-link', symbol = 'external') {
  const value = el('a', className, label);
  value.href = href;
  value.target = '_blank';
  value.rel = 'noopener noreferrer';
  if (symbol) value.append(icon(symbol));
  return value;
}
function text(value, limit = 5000) { return typeof value === 'string' ? value.slice(0, limit) : ''; }
function number(value) { return Number.isFinite(value) ? NUMBER.format(value) : '—'; }
function dateLabel(value) {
  const parsed = new Date(value && value.length === 10 ? value + 'T12:00:00Z' : value);
  return value && Number.isFinite(parsed.getTime()) ? SHORT_DATE.format(parsed) : 'Sem data';
}
function timestampLabel(value) {
  const parsed = new Date(value);
  return value && Number.isFinite(parsed.getTime()) ? DATE_TIME.format(parsed) + ' UTC' : 'Ainda não sincronizado';
}
function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}
function shiftDate(value, days) { return new Date(Date.parse(value + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10); }
function today() { return new Date().toISOString().slice(0, 10); }
function presetRange(days) { const until = shiftDate(today(), -1); return { since: shiftDate(until, 1 - days), until }; }
function rangeDays(range) { return Math.round((Date.parse(range.until) - Date.parse(range.since)) / DAY) + 1; }
function normalize(value) { return text(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR'); }
function safeUrl(value, kind = 'media') {
  if (typeof value !== 'string' || value.length > 6000 || /[\u0000-\u0020\u007f\\]/u.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') return '';
    const host = url.hostname.toLowerCase();
    const valid = kind === 'media'
      ? ['cdninstagram.com', 'fbcdn.net'].some(domain => host === domain || host.endsWith('.' + domain))
      : kind === 'authorization'
        ? ['www.facebook.com', 'facebook.com', 'www.instagram.com', 'instagram.com', 'api.instagram.com'].includes(host)
        : ['instagram.com', 'www.instagram.com'].includes(host);
    return valid ? url.href : '';
  } catch { return ''; }
}
function profileUrl(account) {
  const username = text(account?.username, 40).replace(/^@/, '');
  return /^[a-zA-Z0-9._]{1,30}$/.test(username) ? 'https://www.instagram.com/' + username + '/' : '';
}
function accountName(account) { return account?.username ? '@' + text(account.username, 80).replace(/^@/, '') : text(account?.name, 120) || 'Conta do Instagram'; }
function metric(source, key) {
  const item = source?.metrics?.[key];
  const valid = item && item.available !== false && Number.isFinite(item.value);
  return { ...item, available: Boolean(valid), value: valid ? item.value : null };
}
function unavailableReason(value) {
  if (typeof value === 'string' && /[ \u00c0-\u017f]/u.test(value)) return value.slice(0, 300);
  return 'A Meta não disponibilizou este dado para a conta ou para o período selecionado.';
}
function errorCode(problem) { return text(problem?.code, 100).replace(/^INSTAGRAM_/i, '').toLowerCase(); }
function mediaKind(item) {
  if (item.mediaProductType === 'REELS') return 'reel';
  if (item.mediaProductType === 'STORY') return 'story';
  if (item.mediaType === 'CAROUSEL_ALBUM') return 'carousel';
  if (item.mediaType === 'VIDEO') return 'video';
  if (item.mediaType === 'IMAGE') return 'image';
  return 'other';
}
const MEDIA_LABELS = { reel: 'Reel', story: 'Story', carousel: 'Carrossel', video: 'Vídeo', image: 'Foto', other: 'Publicação' };
const MEDIA_ICONS = { reel: 'film', story: 'instagram', carousel: 'layers', video: 'play', image: 'image', other: 'grid' };
function avatar(account, className = 'mi-avatar') {
  const value = el('span', className);
  value.append(icon('instagram'));
  const src = safeUrl(account?.profilePictureUrl);
  if (src) {
    const image = el('img');
    image.src = src; image.alt = ''; image.referrerPolicy = 'no-referrer'; image.loading = 'lazy';
    image.addEventListener('error', () => { image.hidden = true; });
    value.append(image);
  }
  return value;
}
function definition(key) {
  const group = el('details', 'mi-definition');
  const summary = el('summary');
  summary.setAttribute('aria-label', 'O que significa ' + METRICS[key][0]);
  summary.append(icon('info'));
  group.append(summary, el('p', '', METRICS[key][2]));
  return group;
}
function empty(title, description, symbol = 'chart', compact = false) {
  const value = el('div', 'mi-empty' + (compact ? ' mi-empty-compact' : ''));
  value.append(icon(symbol), el('h3', '', title), el('p', '', description));
  return value;
}

/** Official Instagram insights. Tokens and credentials stay on the server. */
export function mountMarketingInstagram(root, { request, canManage = false, onAuthError } = {}) {
  const uid = 'mi-' + ++instances;
  const events = new AbortController();
  let disposed = false, bootController, dataController, connectController, removeController, selectionController, selectionMutationController, selectionTimer;
  let sequence = 0, initialized = false, loading = false, syncing = false, connecting = false;
  let status = null, accounts = [], selectedId = '', dashboard = null, error = '', bootError = '';
  let range = presetRange(7), preset = '7', customOpen = false, customError = '';
  let view = 'overview', chartMetric = 'views', contentFormat = '', contentQuery = '', contentSort = 'total_interactions', contentLimit = 12;
  let notice = null, preferredAccount = '', dialogOpener = null, modalSequence = 0, removing = false;
  let accountQuery = '', accountFilter = 'all', accountLimit = 12;
  let selectionId = '', selection = null, selectionLoading = false, selectionSaving = false, selectionExpired = false, selectionError = '';
  let selectedCandidates = new Set();
  let chartObserver = null;
  const blobUrls = new Set();
  const shell = el('section', 'mi-shell');
  shell.setAttribute('aria-label', 'Instagram do Marketing');
  const heading = el('header', 'mi-heading');
  const headingCopy = el('div');
  headingCopy.append(el('p', 'mi-eyebrow', 'MARKETING · INSTAGRAM'), el('h2', '', 'Central de contas'), el('p', 'mi-heading-copy', 'Conecte seus perfis e acompanhe os resultados de cada conta em seu próprio painel.'));
  const official = el('span', 'mi-official');
  official.append(icon('shield'), document.createTextNode('Dados oficiais da Meta'));
  heading.append(headingCopy, official);
  const navigation = el('nav', 'mi-account-navigation');
  navigation.setAttribute('aria-label', 'Navegação das contas do Instagram');
  const toolbar = el('div', 'mi-toolbar');
  const announcements = el('div', 'mi-announcements');
  const tabs = el('nav', 'mi-tabs');
  tabs.setAttribute('aria-label', 'Visões do Instagram');
  const stage = el('div', 'mi-stage');
  const live = el('p', 'mi-sr-only');
  live.setAttribute('role', 'status');
  const preview = el('dialog', 'mi-preview-dialog');
  const confirmation = el('dialog', 'mi-confirm-dialog');
  shell.append(heading, navigation, toolbar, announcements, tabs, stage, live, preview, confirmation);
  root.replaceChildren(shell);

  function listen(target, name, handler) { target.addEventListener(name, handler, { signal: events.signal }); }
  function manager() { return canManage && status?.permissions?.manage !== false; }
  function currentAccount() { return accounts.find(account => account.id === selectedId) || null; }
  function key() { return selectedId + '|' + range.since + '|' + range.until; }
  function announce(value) { if (!disposed) live.textContent = value; }
  function authError(problem) {
    const code = text(problem?.code, 100);
    if (problem?.status === 401 && !/^INSTAGRAM_/i.test(code)
      || problem?.status === 403 && code === 'INSTAGRAM_FORBIDDEN') { onAuthError?.(problem); return true; }
    return false;
  }
  function rememberFocus() {
    const focused = document.activeElement;
    return focused && shell.contains(focused) ? focused.dataset.mi || null : null;
  }
  function restoreFocus(value) {
    if (!value || disposed) return;
    [...shell.querySelectorAll('[data-mi]')].find(item => item.dataset.mi === value)?.focus({ preventScroll: true });
  }
  function action(label, symbol, handler, className = 'mi-button', marker) {
    const value = button(label, className, symbol);
    if (marker) value.dataset.mi = marker;
    listen(value, 'click', handler);
    return value;
  }

  function updateLocation({ accountId = '', connectionId = '', replace = false } = {}) {
    try {
      const url = new URL(window.location.href);
      for (const name of ['instagram', 'erro', 'conta', 'conexao']) url.searchParams.delete(name);
      url.searchParams.set('painel', 'instagram');
      if (UUID.test(accountId)) url.searchParams.set('conta', accountId);
      if (UUID.test(connectionId)) url.searchParams.set('conexao', connectionId);
      const method = replace ? 'replaceState' : 'pushState';
      if (url.href !== window.location.href) window.history[method](window.history.state, '', url.pathname + url.search + url.hash);
    } catch { /* A restricted host does not block account navigation. */ }
  }

  function clearAccountData() {
    dataController?.abort(); sequence++;
    dashboard = null; error = ''; loading = false; syncing = false; contentLimit = 12;
    closePreview();
  }

  function openAccount(id, { updateHistory = true } = {}) {
    if (disposed || selectionId || !accounts.some(account => account.id === id)) return;
    clearAccountData(); preferredAccount = ''; selectedId = id; view = 'overview';
    if (updateHistory) updateLocation({ accountId: id });
    render();
    void loadDashboard();
  }

  function showAccounts({ updateHistory = true } = {}) {
    if (disposed || selectionId) return;
    clearAccountData(); preferredAccount = ''; selectedId = '';
    if (updateHistory) updateLocation();
    render();
    stage.querySelector('[data-mi="accounts-search"]')?.focus({ preventScroll: true });
  }

  try {
    const url = new URL(window.location.href);
    preferredAccount = UUID.test(url.searchParams.get('conta') || '') ? url.searchParams.get('conta').toLowerCase() : '';
    selectionId = UUID.test(url.searchParams.get('conexao') || '') ? url.searchParams.get('conexao').toLowerCase() : '';
    if (url.searchParams.has('instagram')) {
      const outcome = url.searchParams.get('instagram');
      if (outcome === 'connected') {
        notice = { kind: 'success', message: 'Conexão concluída. Abra o painel de uma conta para acompanhar os resultados.' };
      } else if (outcome === 'error') notice = { kind: 'error', message: CALLBACK_ERRORS[url.searchParams.get('erro')] || CALLBACK_ERRORS.connection_failed };
      else if (outcome === 'select' && !selectionId) notice = { kind: 'error', message: 'Não foi possível identificar a seleção de contas. Inicie uma nova conexão.' };
      for (const param of ['instagram', 'erro']) url.searchParams.delete(param);
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  } catch { /* A restricted host does not block the dashboard. */ }

  function renderNavigation() {
    navigation.replaceChildren();
    navigation.hidden = !initialized || !selectedId || Boolean(selectionId);
    if (navigation.hidden) return;
    navigation.append(action('Todas as contas', 'grid', () => showAccounts(), 'mi-text-button', 'all-accounts'));
    const current = el('span', 'mi-current-account');
    current.append(icon('chevron'), el('span', '', accountName(currentAccount())));
    current.setAttribute('aria-current', 'page');
    navigation.append(current);
  }

  function renderNotices() {
    announcements.replaceChildren();
    const messages = [];
    if (notice) messages.push(notice);
    if (bootError) messages.push({ kind: 'error', message: bootError, retry: true });
    if (error) messages.push({ kind: 'error', message: error, retryData: true });
    if (currentAccount()?.status === 'reauthorization_required') messages.push({ kind: 'warning', message: 'Esta conta precisa de uma nova autorização. Reconecte para receber dados atualizados.', reconnect: true });
    else if (dashboard?.stale) messages.push({ kind: 'warning', message: text(dashboard.warning?.message, 350) || 'Exibindo a última atualização disponível. A sincronização com a Meta ainda não foi concluída.' });
    else if (dashboard?.warning?.message) messages.push({ kind: 'warning', message: text(dashboard.warning.message, 350) });
    for (const item of messages) {
      const box = el('div', 'mi-notice');
      box.dataset.tone = item.kind;
      box.setAttribute('role', item.kind === 'error' ? 'alert' : 'status');
      box.append(icon(item.kind === 'success' ? 'check' : 'warning'), el('p', '', item.message));
      if (item.retry) box.append(action('Tentar novamente', 'refresh', bootstrap, 'mi-text-button'));
      if (item.retryData) box.append(action('Tentar novamente', 'refresh', () => loadDashboard(), 'mi-text-button'));
      if (item.reconnect && manager()) {
        const reconnect = action('Reconectar', 'link', () => connect(selectedId), 'mi-text-button', 'reconnect');
        reconnect.disabled = !status?.configured || connecting;
        box.append(reconnect);
      }
      if (item === notice) {
        const close = action('Fechar mensagem', 'close', () => { notice = null; renderNotices(); }, 'mi-icon-button');
        close.setAttribute('aria-label', 'Fechar mensagem'); box.append(close);
      }
      announcements.append(box);
    }
  }

  function renderToolbar() {
    toolbar.replaceChildren();
    toolbar.hidden = !initialized || !selectedId || Boolean(selectionId);
    if (toolbar.hidden) return;
    const periods = el('div', 'mi-period-control');
    periods.append(el('span', 'mi-field-caption', 'PERÍODO DE ANÁLISE'));
    const choices = el('div', 'mi-period-buttons');
    choices.setAttribute('aria-label', 'Período de análise');
    for (const [value, label] of [['7', '7 dias'], ['14', '14 dias'], ['30', '30 dias'], ['custom', 'Personalizar']]) {
      const choice = action(label, value === 'custom' ? 'calendar' : null, () => {
        if (value === 'custom') {
          customOpen = !customOpen; customError = ''; renderToolbar();
          if (customOpen) toolbar.querySelector('[data-mi="since"]')?.focus();
          else restoreFocus('period-custom');
        } else {
          preset = value; range = presetRange(Number(value)); customOpen = false; customError = ''; void loadDashboard();
        }
      }, 'mi-period-button', 'period-' + value);
      choice.setAttribute('aria-pressed', String(preset === value));
      if (value === 'custom') choice.setAttribute('aria-expanded', String(customOpen));
      choices.append(choice);
    }
    const rangeText = el('p', 'mi-range-label', dateLabel(range.since) + ' — ' + dateLabel(range.until) + ' · UTC');
    if (preset !== 'custom') rangeText.append(document.createTextNode(' · dias completos'));
    periods.append(choices, rangeText);
    const accountTools = el('div', 'mi-account-tools');
    const picker = el('label', 'mi-account-picker');
    picker.append(el('span', 'mi-field-caption', 'CONTA DO INSTAGRAM'));
    const select = el('select');
    select.dataset.mi = 'account'; select.setAttribute('aria-label', 'Conta do Instagram');
    for (const account of accounts) {
      const option = el('option', '', accountName(account) + (account.status === 'reauthorization_required' ? ' · Reconectar' : ''));
      option.value = account.id; select.append(option);
    }
    select.value = selectedId;
    listen(select, 'change', () => openAccount(select.value));
    picker.append(select);
    accountTools.append(picker);
    if (manager()) {
      const add = action('Adicionar conta', 'plus', () => connect(), 'mi-icon-button mi-add-account', 'connect');
      add.title = 'Adicionar conta'; add.setAttribute('aria-label', 'Adicionar conta');
      add.disabled = !status?.configured || connecting;
      accountTools.append(add);
    }
    toolbar.append(periods, accountTools);
    if (customOpen) {
      const form = el('form', 'mi-custom-range');
      const min = shiftDate(today(), -89);
      for (const [name, title] of [['since', 'De'], ['until', 'Até']]) {
        const label = el('label', 'mi-field');
        const input = el('input'); input.type = 'date'; input.name = name; input.dataset.mi = name;
        input.value = range[name]; input.min = min; input.max = today(); input.required = true;
        label.append(el('span', '', title), input); form.append(label);
      }
      const submit = button('Aplicar período', 'mi-button mi-primary', 'check'); submit.type = 'submit';
      form.append(submit, el('p', 'mi-range-help', 'Até 30 dias consecutivos, dentro dos últimos 90 dias. Datas e métricas em UTC.'));
      if (customError) { const message = el('p', 'mi-field-error', customError); message.setAttribute('role', 'alert'); form.append(message); }
      listen(form, 'submit', event => {
        event.preventDefault();
        const since = form.elements.since.value, until = form.elements.until.value;
        if (!validDate(since) || !validDate(until) || since > until || since < min || until > today() || rangeDays({ since, until }) > 30) {
          customError = 'Escolha um intervalo válido de até 30 dias, dentro dos últimos 90 dias e sem datas futuras.';
          renderToolbar(); toolbar.querySelector('[data-mi="since"]')?.focus(); return;
        }
        range = { since, until }; preset = 'custom'; customOpen = false; customError = ''; void loadDashboard();
      });
      toolbar.append(form);
    }
  }

  function renderTabs() {
    tabs.replaceChildren();
    tabs.hidden = !selectedId || !initialized || Boolean(selectionId);
    if (tabs.hidden) return;
    const links = el('div', 'mi-tab-list');
    links.setAttribute('role', 'tablist'); links.setAttribute('aria-label', 'Visões dos dados');
    for (const [value, label, symbol] of [['overview', 'Visão geral', 'chart'], ['content', 'Conteúdos', 'grid'], ['audience', 'Audiência', 'people']]) {
      const tab = action(label, symbol, () => { view = value; renderTabs(); renderStage(); restoreFocus('tab-' + value); }, 'mi-tab', 'tab-' + value);
      tab.id = uid + '-tab-' + value; tab.dataset.view = value;
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(view === value));
      tab.setAttribute('aria-controls', uid + '-panel'); tab.tabIndex = view === value ? 0 : -1;
      listen(tab, 'keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const values = ['overview', 'content', 'audience'];
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (values.indexOf(view) + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
        view = values[index]; renderTabs(); renderStage(); restoreFocus('tab-' + view);
      });
      links.append(tab);
    }
    const controls = el('div', 'mi-dashboard-actions');
    if (dashboard) controls.append(action('Exportar CSV', 'download', exportCsv, 'mi-text-button', 'export'));
    if (manager()) {
      const sync = action(syncing ? 'Sincronizando…' : 'Sincronizar', 'refresh', () => loadDashboard(true), 'mi-button', 'sync');
      sync.disabled = !status?.configured || loading || syncing || currentAccount()?.status === 'reauthorization_required';
      sync.classList.toggle('mi-syncing', syncing);
      controls.append(sync);
      const disconnect = action('Gerenciar conexão', 'disconnect', () => confirmDisconnect(), 'mi-icon-button', 'disconnect');
      disconnect.title = 'Gerenciar conexão'; disconnect.setAttribute('aria-label', 'Gerenciar conexão');
      controls.append(disconnect);
    }
    tabs.append(links, controls);
  }

  function connectionStatus(account) {
    return account.status === 'reauthorization_required'
      ? { label: 'Renovar acesso', tone: 'warning', symbol: 'warning' }
      : { label: 'Conectada', tone: 'success', symbol: 'check' };
  }

  function renderAccounts() {
    const central = el('section', 'mi-accounts');
    const header = el('div', 'mi-accounts-heading');
    const copy = el('div');
    copy.append(el('h3', '', 'Escolha a conta que quer acompanhar'), el('p', '', 'Abra um perfil para ver suas métricas, conteúdos e audiência.'));
    header.append(copy);
    if (manager()) {
      const add = action(connecting ? 'Abrindo a Meta…' : 'Conectar conta', 'plus', () => connect(), 'mi-button mi-primary', 'connect');
      add.disabled = !status?.configured || connecting;
      header.append(add);
    }
    central.append(header);
    const renewals = accounts.filter(account => account.status === 'reauthorization_required').length;
    const stats = el('dl', 'mi-accounts-summary');
    for (const [label, value, symbol] of [['Contas no painel', accounts.length, 'layers'], ['Conexões ativas', accounts.length - renewals, 'check'], ['Acessos para renovar', renewals, 'link']]) {
      const cell = el('div');
      cell.append(icon(symbol), el('dt', '', label), el('dd', '', number(value)));
      stats.append(cell);
    }
    central.append(stats);
    const filters = el('div', 'mi-accounts-filters');
    const search = el('label', 'mi-account-search');
    search.append(icon('search'), el('span', 'mi-sr-only', 'Buscar conta por nome ou @'));
    const input = el('input'); input.type = 'search'; input.placeholder = 'Buscar por nome ou @'; input.value = accountQuery;
    input.autocomplete = 'off'; input.maxLength = 120; input.dataset.mi = 'accounts-search';
    search.append(input);
    const filterLabel = el('label', 'mi-account-status-filter');
    filterLabel.append(el('span', 'mi-sr-only', 'Filtrar contas por conexão'));
    const filter = el('select'); filter.dataset.mi = 'accounts-filter';
    for (const [value, label] of [['all', 'Todas as contas'], ['connected', 'Conexões ativas'], ['renew', 'Renovar acesso']]) {
      const option = el('option', '', label); option.value = value; filter.append(option);
    }
    filter.value = accountFilter; filterLabel.append(filter);
    filters.append(search, filterLabel);
    const count = el('p', 'mi-accounts-result-count'); count.setAttribute('role', 'status');
    const grid = el('div', 'mi-accounts-grid');
    const footer = el('div', 'mi-accounts-footer');
    const draw = () => {
      grid.replaceChildren(); footer.replaceChildren();
      const query = normalize(accountQuery).trim();
      const items = accounts.filter(account => (!query || normalize(accountName(account) + ' ' + text(account.name, 200)).includes(query))
        && (accountFilter === 'all' || (account.status === 'reauthorization_required' ? accountFilter === 'renew' : accountFilter === 'connected')));
      count.textContent = items.length === 1 ? '1 conta encontrada' : number(items.length) + ' contas encontradas';
      for (const account of items.slice(0, accountLimit)) {
        const card = el('article', 'mi-account-card'); card.dataset.account = account.id;
        const top = el('div', 'mi-account-card-top');
        top.append(avatar(account));
        const badge = el('span', 'mi-connection-status');
        const state = connectionStatus(account); badge.dataset.tone = state.tone;
        badge.append(icon(state.symbol), document.createTextNode(state.label)); top.append(badge);
        const identity = el('div', 'mi-account-card-identity');
        identity.append(el('h4', '', accountName(account)), el('p', '', text(account.name, 200) || 'Conta profissional do Instagram'));
        const meta = el('div', 'mi-account-card-meta');
        meta.append(el('span', 'mi-account-type', ['MEDIA_CREATOR', 'CREATOR'].includes(account.accountType) ? 'Criador de conteúdo' : account.accountType === 'BUSINESS' ? 'Empresa' : 'Conta profissional'));
        const updated = el('p'); updated.append(icon('clock'), document.createTextNode(timestampLabel(account.lastSyncedAt))); meta.append(updated);
        const controls = el('div', 'mi-account-card-actions');
        const open = action('Abrir painel', 'arrow', () => openAccount(account.id), 'mi-button mi-account-open', 'open-' + account.id);
        open.setAttribute('aria-label', 'Abrir painel de ' + accountName(account)); controls.append(open);
        if (manager()) {
          const manage = action('Gerenciar conexão', 'link', () => confirmDisconnect(account), 'mi-icon-button', 'manage-' + account.id);
          manage.setAttribute('aria-label', 'Gerenciar conexão de ' + accountName(account)); manage.title = 'Gerenciar conexão';
          controls.append(manage);
        }
        card.append(top, identity, meta, controls); grid.append(card);
      }
      if (!items.length) grid.append(empty('Nenhuma conta encontrada', 'Tente outro nome ou altere o filtro de conexão.', 'search', true));
      if (items.length > accountLimit) footer.append(action('Mostrar mais contas', 'plus', () => { accountLimit += 12; draw(); }, 'mi-button', 'more-accounts'));
    };
    listen(input, 'input', () => { accountQuery = input.value; accountLimit = 12; draw(); });
    listen(filter, 'change', () => { accountFilter = filter.value; accountLimit = 12; draw(); });
    central.append(filters, count, grid, footer); draw();
    const note = el('p', 'mi-accounts-note');
    note.append(icon('shield'), document.createTextNode(manager()
      ? 'As contas ficam disponíveis para a equipe com acesso ao Instagram no setor Marketing.'
      : 'Você tem acesso de consulta. Uma pessoa com permissão de gerenciamento pode conectar ou renovar as contas.'));
    central.append(note);
    return central;
  }

  function selectionMessage(problem) {
    const code = errorCode(problem);
    if (code === 'selection_expired' || problem?.status === 404) {
      selectionExpired = true;
      return 'Esta seleção expirou ou já foi concluída. Confira suas contas ou conecte novamente para fazer uma nova seleção.';
    }
    if (['connection_changed', 'auth_expired', 'reconnect_required', 'invalid_state'].includes(code)) {
      selectionExpired = true;
      return 'A autorização mudou. Inicie uma nova conexão para escolher as contas com o acesso atualizado.';
    }
    return text(problem?.message, 280) || 'Não foi possível carregar a seleção. Tente novamente.';
  }

  function renderSelection() {
    const panel = el('section', 'mi-selection');
    panel.setAttribute('aria-busy', String(selectionLoading || selectionSaving));
    const steps = el('ol', 'mi-connection-steps');
    for (const [label, state, symbol] of [['Login na Meta', 'done', 'check'], ['Selecionar contas', 'current', null], ['Abrir painel', 'next', null]]) {
      const step = el('li'); step.dataset.state = state;
      const mark = el('span'); if (symbol) mark.append(icon(symbol)); else mark.textContent = state === 'current' ? '2' : '3';
      step.append(mark, document.createTextNode(label));
      if (state === 'current') step.setAttribute('aria-current', 'step');
      steps.append(step);
    }
    panel.append(steps);
    const head = el('div', 'mi-selection-heading');
    head.append(el('p', 'mi-eyebrow', 'LOGIN CONCLUÍDO'), el('h3', '', selection?.reconnectAccountId ? 'Confirme a conta para renovar o acesso' : 'Quais contas deseja adicionar?'),
      el('p', '', 'Escolha entre os perfis que você autorizou na Meta. Cada conta terá seu próprio painel no TRIBUTO.'));
    panel.append(head);
    if (selectionLoading) {
      const loading = el('p', 'mi-selection-loading'); loading.setAttribute('role', 'status');
      loading.append(icon('refresh'), document.createTextNode('Buscando as contas autorizadas…')); panel.append(loading);
      const back = action('Cancelar', null, () => void cancelSelection(), 'mi-text-button', 'cancel-selection');
      panel.append(back);
    }
    if (selectionError) {
      const warning = el('div', 'mi-selection-error'); warning.setAttribute('role', 'alert');
      warning.append(icon('warning'), el('p', '', selectionError)); panel.append(warning);
    }
    if (selection && !selectionExpired) {
      const form = el('form', 'mi-selection-form');
      const tools = el('div', 'mi-selection-tools');
      const count = el('p'); count.setAttribute('role', 'status'); tools.append(count);
      const checkboxes = new Map();
      const all = action('Selecionar todas', 'check', () => {
        if (selectionSaving) return;
        selectedCandidates = selectedCandidates.size === selection.items.length ? new Set() : new Set(selection.items.map(item => item.instagramId));
        updateControls();
      }, 'mi-text-button', 'select-all');
      if (selection.items.length > 1) tools.append(all);
      const choices = el('fieldset', 'mi-selection-grid');
      choices.append(el('legend', 'mi-sr-only', 'Contas autorizadas na Meta'));
      for (const item of selection.items) {
        const label = el('label', 'mi-selection-choice');
        const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.value = item.instagramId;
        checkbox.dataset.mi = 'candidate-' + item.instagramId; checkbox.setAttribute('aria-label', 'Selecionar ' + accountName(item));
        label.append(checkbox, avatar(item));
        const copy = el('span', 'mi-selection-identity');
        copy.append(el('strong', '', accountName(item)), el('span', '', text(item.name, 200) || 'Conta profissional'));
        if (item.connectedAccountId) copy.append(el('small', '', 'Já no painel · renovar acesso'));
        label.append(copy); choices.append(label); checkboxes.set(item.instagramId, { checkbox, label });
        listen(checkbox, 'change', () => {
          if (selectionSaving) return;
          if (checkbox.checked) selectedCandidates.add(item.instagramId); else selectedCandidates.delete(item.instagramId);
          updateControls();
        });
      }
      const note = el('p', 'mi-selection-note'); note.append(icon('shield'), document.createTextNode('Somente as contas selecionadas serão adicionadas ou terão o acesso renovado. Elas ficarão disponíveis para a equipe autorizada de Marketing.'));
      const expiry = el('p', 'mi-selection-expiry');
      const deadline = el('time', '', SELECTION_TIME.format(new Date(selection.expiresAt))); deadline.dateTime = selection.expiresAt;
      expiry.append(icon('clock'), document.createTextNode('Confirme a seleção até '), deadline, document.createTextNode(' (horário de Brasília).'));
      const footer = el('div', 'mi-selection-actions');
      const cancel = action('Cancelar', null, () => void cancelSelection(), 'mi-button', 'cancel-selection');
      const confirm = button('Adicionar contas', 'mi-button mi-primary', 'arrow'); confirm.type = 'submit'; confirm.dataset.mi = 'confirm-selection';
      footer.append(cancel, confirm);
      function updateControls() {
        const size = selectedCandidates.size;
        count.textContent = size + (size === 1 ? ' conta selecionada' : ' contas selecionadas') + ' de ' + selection.items.length;
        all.querySelector('span').textContent = size === selection.items.length ? 'Limpar seleção' : 'Selecionar todas';
        all.disabled = selectionSaving;
        for (const [id, { checkbox, label }] of checkboxes) {
          checkbox.checked = selectedCandidates.has(id); checkbox.disabled = selectionSaving;
          label.classList.toggle('is-selected', checkbox.checked);
        }
        cancel.disabled = selectionSaving;
        confirm.disabled = !size || selectionSaving || !manager();
        confirm.querySelector('span').textContent = selectionSaving ? 'Salvando contas…' : selection.reconnectAccountId ? 'Confirmar reconexão' : size === 1 ? 'Adicionar conta' : 'Adicionar ' + size + ' contas';
      }
      listen(form, 'submit', event => { event.preventDefault(); void confirmSelection(); });
      form.append(tools, choices, note, expiry, footer); panel.append(form); updateControls();
    } else if (!selectionLoading) {
      const controls = el('div', 'mi-selection-actions');
      const back = action('Ver minhas contas', 'grid', () => void cancelSelection(), 'mi-button', 'cancel-selection'); back.disabled = selectionSaving;
      controls.append(back);
      if (manager()) {
        const retry = action(selectionExpired ? 'Conectar novamente' : 'Tentar novamente', selectionExpired ? 'link' : 'refresh',
          () => selectionExpired ? connect() : loadSelection(), 'mi-button mi-primary', 'retry-selection');
        retry.disabled = selectionSaving || connecting || selectionExpired && !status?.configured;
        controls.append(retry);
      }
      panel.append(controls);
    }
    return panel;
  }

  function renderSetup() {
    const setup = el('section', 'mi-setup');
    const hero = el('div', 'mi-setup-hero');
    const seal = el('span', 'mi-setup-brand'); seal.append(icon('instagram'));
    hero.append(seal, el('p', 'mi-eyebrow', 'UM PAINEL PARA CADA PERFIL'), el('h3', '', 'Todas as suas contas. Um só lugar.'), el('p', '', 'Entre com a Meta, escolha os perfis e acompanhe cada conta em um painel próprio. Alcance, interações, audiência e publicações ficam organizados por perfil.'));
    const topics = el('div', 'mi-setup-topics');
    for (const [label, symbol] of [['Resultados do período', 'chart'], ['Público da conta', 'people'], ['Conteúdos em destaque', 'layers']]) {
      const item = el('span'); item.append(icon(symbol), document.createTextNode(label)); topics.append(item);
    }
    hero.append(topics);
    const guide = el('div', 'mi-setup-guide');
    guide.append(el('span', 'mi-status-label', status?.configured ? 'PRONTO PARA CONECTAR' : 'VAMOS PREPARAR A INTEGRAÇÃO'), el('h3', '', status?.configured ? 'Escolha as contas que quer acompanhar.' : 'Comece com uma conexão segura.'));
    const steps = el('ol', 'mi-setup-steps');
    const stepData = [
      ['Faça login na Meta', 'Use o login oficial para autorizar os perfis profissionais que você administra.'],
      ['Selecione suas contas', 'Ao voltar para o TRIBUTO, escolha quais contas quer adicionar à central.'],
      ['Abra o painel de um perfil', 'Consulte as métricas e troque de conta sempre que precisar, sem refazer o login.'],
    ];
    stepData.forEach(([title, description], index) => {
      const row = el('li'); row.append(el('span', 'mi-step-number', String(index + 1)));
      const copy = el('div'); copy.append(el('strong', '', title), el('p', '', description)); row.append(copy); steps.append(row);
    });
    guide.append(steps);
    if (manager()) {
      const connectButton = action(connecting ? 'Abrindo a Meta…' : 'Conectar conta do Instagram', 'instagram', () => connect(), 'mi-button mi-primary', 'connect');
      connectButton.disabled = !status?.configured || connecting;
      guide.append(connectButton);
      if (!status?.configured) guide.append(el('p', 'mi-setup-note', 'O botão será liberado quando um administrador concluir a configuração da integração.'));
      const details = el('details', 'mi-setup-details');
      details.append(el('summary', '', 'Orientações de configuração'));
      details.append(el('p', '', 'Use um app da Meta com Instagram API with Unified Login e uma configuração de Facebook Login for Business. O servidor precisa dos identificadores do app e da configuração, do segredo do app e da proteção dos tokens. Nenhum segredo é solicitado neste painel.'));
      const missing = Array.isArray(status?.missing) ? status.missing.filter(name => typeof name === 'string' && /^[A-Z][A-Z0-9_]{1,80}$/.test(name)) : [];
      if (missing.length) {
        details.append(el('strong', '', 'Configurações pendentes no servidor'));
        const list = el('ul', 'mi-config-list');
        for (const name of missing) { const li = el('li'); li.append(el('code', '', name)); list.append(li); }
        details.append(list);
      }
      if (status?.redirectUri) {
        details.append(el('strong', '', 'Endereço de retorno da autorização'), el('code', 'mi-redirect-uri', text(status.redirectUri, 1000)));
        details.append(action('Copiar endereço', 'copy', async () => {
          try { await navigator.clipboard.writeText(status.redirectUri); if (!disposed) announce('Endereço de retorno copiado.'); }
          catch { if (!disposed) announce('Selecione e copie o endereço exibido.'); }
        }, 'mi-text-button'));
      }
      details.append(el('p', '', 'Revise as permissões exigidas pela configuração da Meta, incluindo acesso ao perfil e aos insights. A configuração Unified Login pode exigir a permissão de mensagens; este painel não lê nem envia mensagens.'));
      details.append(link('Documentação oficial da Meta', 'https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started'));
      guide.append(details);
    } else guide.append(el('p', 'mi-setup-note', 'Peça a uma pessoa com permissão de gerenciamento do Marketing para conectar as contas. Assim que houver uma conexão, você poderá consultar os dados.'));
    setup.append(hero, guide);
    return setup;
  }

  function renderLoading() {
    const group = el('div', 'mi-loading');
    group.setAttribute('role', 'status'); group.setAttribute('aria-label', 'Carregando dados do Instagram');
    const lead = el('div', 'mi-loading-label'); lead.append(icon('refresh'), document.createTextNode('Preparando a visão da sua conta…'));
    const grid = el('div', 'mi-kpi-grid');
    for (let index = 0; index < 6; index++) grid.append(el('div', 'mi-skeleton mi-skeleton-kpi'));
    group.append(lead, grid, el('div', 'mi-skeleton mi-skeleton-chart'));
    return group;
  }

  function accountStrip() {
    const account = { ...currentAccount(), ...dashboard?.account };
    const strip = el('section', 'mi-account-strip');
    const identity = el('div', 'mi-account-identity');
    identity.append(avatar(account));
    const copy = el('div');
    const heading = el('div', 'mi-account-name');
    heading.append(el('strong', '', text(account.name, 120) || accountName(account)));
    const url = profileUrl(account);
    if (url) heading.append(link('Abrir perfil', url, 'mi-profile-link'));
    copy.append(heading, el('span', '', accountName(account)));
    identity.append(copy);
    const facts = el('div', 'mi-account-facts');
    const followers = el('div');
    followers.append(el('strong', '', number(account.followersCount)), el('span', '', 'seguidores atuais'));
    const publicationCount = el('div');
    publicationCount.append(el('strong', '', number(account.mediaCount)), el('span', '', 'publicações no perfil'));
    facts.append(followers, publicationCount);
    const sync = el('div', 'mi-last-sync');
    sync.append(icon(dashboard?.stale ? 'warning' : 'check'), el('span', '', (dashboard?.stale ? 'Último dado disponível' : 'Última atualização') + ' · ' + timestampLabel(dashboard?.lastSyncedAt || account.lastSyncedAt || dashboard?.generatedAt)));
    strip.append(identity, facts, sync);
    return strip;
  }

  function metricCard(name) {
    const value = metric(dashboard, name);
    const card = el('article', 'mi-kpi');
    card.dataset.metric = name;
    if (!value.available) card.dataset.unavailable = '';
    const top = el('div', 'mi-kpi-top');
    const mark = el('span', 'mi-kpi-icon'); mark.append(icon(METRICS[name][1]));
    top.append(mark, definition(name));
    card.append(top, el('h3', '', METRICS[name][0]), el('strong', 'mi-kpi-value', number(value.value)));
    const trend = el('p', 'mi-trend');
    if (!value.available) {
      trend.textContent = 'Dado não disponível'; trend.title = unavailableReason(value.reason);
    } else if (Number.isFinite(value.changePercent)) {
      trend.dataset.direction = value.changePercent > 0 ? 'up' : value.changePercent < 0 ? 'down' : 'flat';
      trend.append(el('strong', '', (value.changePercent > 0 ? '↑ ' : value.changePercent < 0 ? '↓ ' : '') + PERCENT.format(Math.abs(value.changePercent)) + '%'), el('span', '', ' vs. período anterior'));
    } else if (Number.isFinite(value.previousValue)) trend.textContent = 'Período anterior: ' + number(value.previousValue);
    else trend.textContent = 'Sem comparação disponível';
    card.append(trend);
    return card;
  }

  function sectionHeading(title, description) {
    const head = el('div', 'mi-section-heading');
    head.append(el('h3', '', title));
    if (description) head.append(el('p', '', description));
    return head;
  }

  function renderStage() {
    chartObserver?.disconnect(); chartObserver = null;
    stage.replaceChildren();
    stage.id = uid + '-panel';
    stage.setAttribute('role', selectedId && !selectionId ? 'tabpanel' : 'region');
    if (selectedId && !selectionId) { stage.removeAttribute('aria-label'); stage.setAttribute('aria-labelledby', uid + '-tab-' + view); }
    else { stage.removeAttribute('aria-labelledby'); stage.setAttribute('aria-label', selectionId ? 'Seleção das contas autorizadas' : 'Contas do Instagram'); }
    stage.setAttribute('aria-busy', String(!initialized || loading || selectionLoading || selectionSaving));
    if (!initialized) { stage.append(renderLoading()); return; }
    if (selectionId) { stage.append(renderSelection()); return; }
    if (!accounts.length) {
      if (!bootError) stage.append(renderSetup());
      return;
    }
    if (!selectedId) { stage.append(renderAccounts()); return; }
    if (loading && !dashboard) { stage.append(renderLoading()); return; }
    if (!dashboard) {
      stage.append(empty('Os dados ainda não chegaram', 'Tente carregar novamente. A disponibilidade das métricas depende da autorização e da resposta da Meta.', 'chart'));
      return;
    }
    stage.append(accountStrip());
    if (range.until === today()) {
      const incomplete = el('p', 'mi-period-note'); incomplete.append(icon('clock'), document.createTextNode('O período inclui hoje. Os dados deste dia ainda podem estar incompletos.')); stage.append(incomplete);
    }
    if (view === 'overview') renderOverview();
    if (view === 'content') renderContent();
    if (view === 'audience') renderAudience();
    renderDataNotes();
  }

  function render() {
    if (disposed) return;
    const focused = rememberFocus();
    renderNavigation(); renderToolbar(); renderNotices(); renderTabs(); renderStage();
    restoreFocus(focused);
  }

  async function bootstrap() {
    if (disposed) return;
    bootController?.abort();
    const controller = new AbortController(); bootController = controller;
    bootError = ''; if (!initialized) render();
    const results = await Promise.allSettled([
      request(API + '/status', { signal: controller.signal }),
      request(API + '/accounts', { signal: controller.signal }),
    ]);
    if (disposed || controller.signal.aborted || bootController !== controller) return;
    if (results.some(result => result.status === 'rejected' && authError(result.reason))) return;
    if (results[0].status === 'fulfilled') status = results[0].value || {};
    if (results[1].status === 'fulfilled') accounts = Array.isArray(results[1].value?.items) ? results[1].value.items.filter(account => UUID.test(account?.id || '')) : [];
    const failure = results.find(result => result.status === 'rejected');
    if (failure) bootError = 'Não foi possível carregar a integração do Instagram. Verifique sua conexão e tente novamente.';
    initialized = true;
    selectedId = !selectionId && accounts.some(account => account.id === preferredAccount) ? preferredAccount : !selectionId && accounts.some(account => account.id === selectedId) ? selectedId : '';
    if (preferredAccount && !selectedId && !selectionId && !failure) {
      notice = { kind: 'warning', message: 'Esta conta não está disponível no painel. Escolha uma das contas conectadas.' };
      updateLocation({ replace: true });
    }
    preferredAccount = '';
    render();
    if (selectionId) await loadSelection();
    else if (selectedId) await loadDashboard();
  }

  function clearSelection() {
    clearTimeout(selectionTimer);
    selectionController?.abort();
    selection = null; selectionId = ''; selectedCandidates.clear();
    selectionLoading = false; selectionSaving = false; selectionError = ''; selectionExpired = false;
  }

  async function loadSelection() {
    if (disposed || !selectionId || selectionSaving) return;
    if (!manager()) {
      selectionError = 'Você precisa de permissão para gerenciar o Instagram no setor Marketing para adicionar contas.';
      selectionExpired = true; render(); return;
    }
    selectionController?.abort();
    const controller = new AbortController(); selectionController = controller;
    const id = selectionId;
    clearTimeout(selectionTimer);
    selectionLoading = true; selectionError = ''; selectionExpired = false; selection = null;
    render();
    try {
      const result = await request(API + '/connections/' + encodeURIComponent(id), { signal: controller.signal });
      if (disposed || controller.signal.aborted || selectionId !== id || selectionController !== controller) return;
      if (!result || result.id !== id || !Array.isArray(result.items) || !result.items.length || result.items.length > 200
        || result.items.some(item => typeof item?.instagramId !== 'string' || !INSTAGRAM_ID.test(item.instagramId))
        || new Set(result.items.map(item => item.instagramId)).size !== result.items.length
        || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error('Não foi possível validar as contas retornadas. Inicie uma nova conexão.');
      const remaining = Date.parse(result.expiresAt) - Date.now();
      if (remaining <= 0) throw { code: 'INSTAGRAM_SELECTION_EXPIRED', status: 404 };
      selection = result;
      selectedCandidates = new Set(result.items.length === 1 ? [result.items[0].instagramId] : []);
      selectionTimer = setTimeout(() => {
        if (disposed || selectionId !== id || selectionSaving) return;
        selectionExpired = true;
        selectionError = 'O tempo para selecionar as contas terminou. Conecte novamente para continuar.';
        render();
      }, Math.min(remaining, 2_147_483_647));
    } catch (problem) {
      if (disposed || controller.signal.aborted || selectionId !== id || selectionController !== controller) return;
      if (!authError(problem)) selectionError = selectionMessage(problem);
    } finally {
      if (!disposed && !controller.signal.aborted && selectionId === id && selectionController === controller) {
        selectionLoading = false; render();
      }
    }
  }

  async function confirmSelection() {
    if (disposed || !manager() || selectionSaving || selectionExpired || !selection || !selectedCandidates.size) return;
    const id = selectionId;
    const reconnecting = Boolean(selection.reconnectAccountId);
    const instagramIds = selection.items.filter(item => selectedCandidates.has(item.instagramId)).map(item => item.instagramId);
    if (!instagramIds.length) return;
    selectionMutationController?.abort();
    const controller = new AbortController(); selectionMutationController = controller;
    selectionSaving = true; selectionError = ''; render();
    try {
      const result = await request(API + '/connections/' + encodeURIComponent(id), { method: 'POST', body: { instagramIds }, signal: controller.signal });
      if (disposed || controller.signal.aborted || selectionId !== id) return;
      if (!UUID.test(result?.accountId || '') || !Array.isArray(result.accounts) || !result.accounts.length
        || result.accounts.some(account => !UUID.test(account?.id || '')) || !result.accounts.some(account => account.id === result.accountId)) {
        throw new Error('Não foi possível confirmar o resultado. Confira a central de contas antes de iniciar outra conexão.');
      }
      const saved = new Map(accounts.map(account => [account.id, account]));
      for (const account of result.accounts) saved.set(account.id, account);
      accounts = [...saved.values()].sort((a, b) => accountName(a).localeCompare(accountName(b), 'pt-BR'));
      clearSelection(); clearAccountData(); selectedId = result.accountId; preferredAccount = result.accountId; view = 'overview';
      notice = { kind: 'success', message: reconnecting ? 'Acesso renovado. Buscando os dados atualizados da conta.'
        : result.accounts.length === 1 ? 'Conexão concluída. O painel da conta está pronto para receber os dados.' : 'Conexão de ' + result.accounts.length + ' contas concluída. Use Todas as contas para alternar entre os painéis.' };
      updateLocation({ accountId: selectedId, replace: true }); render();
      await bootstrap();
    } catch (problem) {
      if (disposed || controller.signal.aborted || selectionId !== id) return;
      if (!authError(problem)) selectionError = selectionMessage(problem);
    } finally {
      if (!disposed && !controller.signal.aborted && selectionId === id) {
        selectionSaving = false;
        if (!selectionExpired && Date.parse(selection?.expiresAt) <= Date.now()) {
          selectionExpired = true;
          selectionError = 'O tempo para selecionar as contas terminou. Confira suas contas ou conecte novamente para continuar.';
        }
        render();
      }
    }
  }

  async function cancelSelection() {
    if (disposed || selectionSaving || !selectionId) return;
    const id = selectionId;
    selectionController?.abort(); selectionLoading = false;
    selectionMutationController?.abort();
    const controller = new AbortController(); selectionMutationController = controller;
    selectionSaving = true; selectionError = ''; render();
    try {
      if (manager()) {
        try { await request(API + '/connections/' + encodeURIComponent(id), { method: 'DELETE', signal: controller.signal }); }
        catch (problem) { if (problem?.status !== 404 && errorCode(problem) !== 'selection_expired') throw problem; }
      }
      if (disposed || controller.signal.aborted || selectionId !== id) return;
      clearSelection(); selectedId = ''; clearAccountData(); updateLocation({ replace: true });
      notice = { kind: 'info', message: 'Seleção encerrada. As conexões já existentes continuam disponíveis.' };
      render(); await bootstrap();
    } catch (problem) {
      if (disposed || controller.signal.aborted || selectionId !== id) return;
      if (!authError(problem)) selectionError = text(problem?.message, 280) || 'Não foi possível cancelar a seleção. Tente novamente.';
    } finally {
      if (!disposed && !controller.signal.aborted && selectionId === id) { selectionSaving = false; render(); }
    }
  }

  async function loadDashboard(force = false) {
    if (disposed || !selectedId || selectionId || force && (!manager() || !status?.configured)) return;
    dataController?.abort();
    const controller = new AbortController(); dataController = controller;
    const current = key(), ticket = ++sequence;
    const accountId = selectedId;
    if (!force) dashboard = null;
    error = ''; loading = !force; syncing = force;
    render();
    try {
      const query = new URLSearchParams(range);
      const result = await request(API + '/accounts/' + encodeURIComponent(accountId) + (force ? '/sync' : '/dashboard?' + query), {
        method: force ? 'POST' : 'GET', ...(force ? { body: { ...range } } : {}), signal: controller.signal,
      });
      if (disposed || controller.signal.aborted || ticket !== sequence || current !== key()) return;
      if (!result || !result.metrics || !result.range) throw new Error('Não foi possível validar os dados recebidos do Instagram.');
      dashboard = result;
      accounts = accounts.map(account => account.id === accountId ? { ...account, ...result.account, id: accountId, lastSyncedAt: result.lastSyncedAt || account.lastSyncedAt } : account);
      announce(force ? 'Dados do Instagram atualizados.' : 'Dados de ' + accountName(currentAccount()) + ' carregados.');
    } catch (problem) {
      if (disposed || controller.signal.aborted || ticket !== sequence || current !== key()) return;
      if (authError(problem)) return;
      const code = errorCode(problem);
      if (['auth_expired', 'reconnect_required', 'reauthorization_required', 'permission_denied'].includes(code)) {
        accounts = accounts.map(account => account.id === accountId ? { ...account, status: 'reauthorization_required', lastErrorCode: code } : account);
      }
      error = code === 'rate_limit' || problem?.status === 429 ? 'A Meta limitou temporariamente as consultas. Aguarde um pouco antes de sincronizar novamente.'
        : ['reauthorization_required', 'reconnect_required', 'auth_expired', 'permission_denied'].includes(code) ? 'A autorização desta conta precisa ser renovada. Use a opção Reconectar.'
          : text(problem?.message, 280) || 'Não foi possível carregar os dados desta conta. Tente novamente.';
    } finally {
      if (!disposed && !controller.signal.aborted && ticket === sequence && current === key()) {
        loading = false; syncing = false; render();
      }
    }
  }

  async function connect(accountId) {
    if (disposed || connecting || !manager() || !status?.configured) return;
    connectController?.abort(); const controller = new AbortController(); connectController = controller;
    connecting = true; notice = null; render();
    try {
      const result = await request(API + '/connect', { method: 'POST', body: accountId ? { accountId } : {}, signal: controller.signal });
      if (disposed || controller.signal.aborted) return;
      const url = safeUrl(result?.authorizationUrl, 'authorization');
      if (!url) throw new Error('Não foi possível abrir uma autorização válida da Meta. Tente novamente.');
      window.location.assign(url);
    } catch (problem) {
      if (disposed || controller.signal.aborted) return;
      if (!authError(problem)) notice = { kind: 'error', message: text(problem?.message, 280) || 'Não foi possível iniciar a conexão com a Meta.' };
    } finally {
      if (!disposed && !controller.signal.aborted) { connecting = false; render(); }
    }
  }

  function confirmDisconnect(account = currentAccount()) {
    if (!manager() || !account || disposed) return;
    dialogOpener = document.activeElement;
    confirmation.replaceChildren();
    confirmation.setAttribute('aria-labelledby', uid + '-disconnect-title');
    const title = el('h3', '', 'Conexão de ' + accountName(account)); title.id = uid + '-disconnect-title';
    confirmation.append(title, el('p', '', 'Ao desconectar, esta conta deixará de aparecer neste painel. A autorização na Meta permanece ativa para os demais perfis. Você poderá autorizar uma nova conexão quando precisar.'));
    const reconnect = action('Renovar autorização na Meta', 'link', () => { confirmation.close(); void connect(account.id); }, 'mi-text-button');
    reconnect.disabled = !status?.configured || connecting;
    confirmation.append(reconnect);
    const feedback = el('p', 'mi-field-error'); feedback.setAttribute('role', 'alert');
    const footer = el('div', 'mi-dialog-actions');
    const cancel = action('Manter conexão', null, () => { if (!removing) confirmation.close(); });
    const confirm = action('Desconectar conta', 'disconnect', async () => {
      if (removing || disposed || !manager()) return;
      removing = true; confirm.disabled = true; cancel.disabled = true; reconnect.disabled = true; feedback.textContent = '';
      removeController = new AbortController();
      try {
        await request(API + '/accounts/' + encodeURIComponent(account.id), { method: 'DELETE', signal: removeController.signal });
        if (disposed || removeController.signal.aborted) return;
        accounts = accounts.filter(item => item.id !== account.id);
        if (selectedId === account.id) { clearAccountData(); selectedId = ''; updateLocation({ replace: true }); }
        notice = { kind: 'success', message: accountName(account) + ' foi desconectada do painel.' };
        removing = false; confirmation.close(); render();
      } catch (problem) {
        if (disposed || removeController.signal.aborted) return;
        if (!authError(problem)) feedback.textContent = text(problem?.message, 280) || 'Não foi possível desconectar esta conta.';
      } finally {
        if (!disposed) { removing = false; confirm.disabled = false; cancel.disabled = false; reconnect.disabled = !status?.configured || connecting; }
      }
    }, 'mi-button mi-danger');
    footer.append(cancel, confirm); confirmation.append(feedback, footer);
    confirmation.showModal(); cancel.focus();
  }

  function renderOverview() {
    const grid = el('div', 'mi-kpi-grid');
    for (const key of MAIN_METRICS) grid.append(metricCard(key));
    stage.append(grid);
    const analysis = el('div', 'mi-analysis-grid');
    analysis.append(chartCard(), growthCard());
    stage.append(analysis, engagementCard());
    const contents = sortedContent().slice(0, 3);
    if (contents.length) {
      const top = el('section', 'mi-top-content');
      const heading = sectionHeading('Conteúdos para olhar de perto', 'Publicações do período, ordenadas pelas interações disponíveis. Valores acumulados desde a publicação.');
      heading.append(action('Ver todos os conteúdos', 'arrow', () => { view = 'content'; renderTabs(); renderStage(); restoreFocus('tab-content'); }, 'mi-text-button'));
      top.append(heading);
      const list = el('div', 'mi-content-grid mi-content-grid-top');
      for (const item of contents) list.append(contentCard(item));
      top.append(list); stage.append(top);
    }
  }

  function chartCard() {
    const card = el('section', 'mi-card mi-chart-card');
    card.append(sectionHeading('Como o período evoluiu', 'Uma visão diária dos resultados disponibilizados pela Meta.'));
    const choices = el('div', 'mi-chart-tabs');
    choices.setAttribute('role', 'tablist'); choices.setAttribute('aria-label', 'Métrica do gráfico');
    const plot = el('div', 'mi-chart-panel');
    plot.id = uid + '-chart-panel'; plot.setAttribute('role', 'tabpanel');
    const selectMetric = name => {
      chartMetric = name;
      for (const item of choices.children) {
        item.setAttribute('aria-selected', String(item.dataset.metric === name));
        item.tabIndex = item.dataset.metric === name ? 0 : -1;
      }
      plot.setAttribute('aria-labelledby', uid + '-chart-' + name);
      renderPlot(plot);
    };
    for (const name of CHART_METRICS) {
      const choice = action(METRICS[name][0], null, () => selectMetric(name), 'mi-chart-tab', 'chart-' + name);
      choice.dataset.metric = name; choice.id = uid + '-chart-' + name; choice.setAttribute('role', 'tab'); choice.setAttribute('aria-controls', plot.id);
      listen(choice, 'keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (CHART_METRICS.indexOf(chartMetric) + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
        selectMetric(CHART_METRICS[index]); choices.children[index]?.focus();
      });
      choices.append(choice);
    }
    card.append(choices, plot); selectMetric(chartMetric);
    if (typeof ResizeObserver === 'function') {
      let measuredWidth = 0;
      chartObserver = new ResizeObserver(entries => {
        const nextWidth = Math.round(entries[0]?.contentRect.width || 0);
        if (disposed || !plot.isConnected || !nextWidth || nextWidth === measuredWidth) return;
        measuredWidth = nextWidth; renderPlot(plot);
      });
      chartObserver.observe(plot);
    }
    return card;
  }

  function chartPoints() {
    const series = new Map((Array.isArray(dashboard.series) ? dashboard.series : []).filter(item => validDate(item?.date)).map(item => [item.date, item]));
    const points = [];
    for (let day = range.since; day <= range.until && points.length < 30; day = shiftDate(day, 1)) {
      const value = series.get(day)?.[chartMetric];
      points.push({ date: day, value: Number.isFinite(value) && value >= 0 ? value : null });
    }
    return points;
  }

  function renderPlot(target) {
    target.replaceChildren();
    const points = chartPoints();
    const available = points.filter(point => point.value !== null);
    if (!available.length) {
      target.append(empty('Sem série diária disponível', 'O total do período pode estar disponível mesmo quando a Meta não fornece a evolução diária desta métrica.', 'chart', true));
      return;
    }
    const width = Math.max(300, Math.min(760, target.clientWidth || 760));
    const height = 232, left = width < 480 ? 44 : 56, right = width < 480 ? 12 : 20, top = 20, bottom = 40;
    const plotWidth = width - left - right, plotHeight = height - top - bottom;
    const maxValue = Math.max(...available.map(point => point.value), 1);
    const magnitude = 10 ** Math.floor(Math.log10(maxValue));
    const ceiling = Math.ceil(maxValue / magnitude) * magnitude;
    const x = index => left + (points.length > 1 ? index / (points.length - 1) : .5) * plotWidth;
    const y = value => top + plotHeight * (1 - value / ceiling);
    const graph = svg('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'mi-chart' + (width < 480 ? ' mi-chart-narrow' : ''), role: 'img', 'aria-labelledby': uid + '-chart-title ' + uid + '-chart-description' });
    const title = svg('title', { id: uid + '-chart-title' }); title.textContent = METRICS[chartMetric][0] + ' por dia';
    const desc = svg('desc', { id: uid + '-chart-description' }); desc.textContent = 'De ' + dateLabel(range.since) + ' a ' + dateLabel(range.until) + ', em UTC. Consulte os valores na tabela abaixo. Lacunas indicam dados não disponíveis.';
    graph.append(title, desc);
    const defs = svg('defs'), gradient = svg('linearGradient', { id: uid + '-area', x1: 0, y1: 0, x2: 0, y2: 1 });
    gradient.append(svg('stop', { offset: '0%', class: 'mi-chart-stop-start' }), svg('stop', { offset: '100%', class: 'mi-chart-stop-end' })); defs.append(gradient); graph.append(defs);
    for (const fraction of [0, .5, 1]) {
      const ordinate = y(ceiling * fraction);
      graph.append(svg('line', { x1: left, y1: ordinate, x2: width - right, y2: ordinate, class: 'mi-chart-gridline' }));
      const tick = svg('text', { x: left - 9, y: ordinate + 4, class: 'mi-chart-label', 'text-anchor': 'end' }); tick.textContent = AXIS_NUMBER.format(ceiling * fraction); graph.append(tick);
    }
    const labels = new Set(width < 400 ? [0, points.length - 1] : [0, Math.round((points.length - 1) / 3), Math.round((points.length - 1) * 2 / 3), points.length - 1]);
    for (const index of labels) {
      const tick = svg('text', { x: x(index), y: height - 10, class: 'mi-chart-label', 'text-anchor': index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle' });
      tick.textContent = dateLabel(points[index].date); graph.append(tick);
    }
    let segment = [];
    const flush = () => {
      if (!segment.length) return;
      const line = segment.map(([index, value], position) => (position ? 'L' : 'M') + x(index) + ' ' + y(value)).join(' ');
      if (segment.length > 1) {
        graph.append(svg('path', { d: line + 'L' + x(segment.at(-1)[0]) + ' ' + (top + plotHeight) + 'L' + x(segment[0][0]) + ' ' + (top + plotHeight) + 'Z', fill: 'url(#' + uid + '-area)' }));
        graph.append(svg('path', { d: line, class: 'mi-chart-line' }));
      }
      for (const [index, value] of segment) graph.append(svg('circle', { cx: x(index), cy: y(value), r: points.length > 14 ? 2.5 : 3.5, class: 'mi-chart-dot' }));
      segment = [];
    };
    points.forEach((point, index) => { if (point.value === null) flush(); else segment.push([index, point.value]); }); flush();
    const guide = svg('line', { x1: 0, y1: top, x2: 0, y2: top + plotHeight, class: 'mi-chart-guide', visibility: 'hidden' }); graph.append(guide);
    const readout = el('output', 'mi-chart-readout', 'Passe pelo gráfico para consultar um dia. A tabela abaixo também contém os valores.');
    readout.setAttribute('aria-live', 'off');
    listen(graph, 'pointermove', event => {
      const rect = graph.getBoundingClientRect();
      const position = (event.clientX - rect.left) / rect.width * width;
      const index = Math.max(0, Math.min(points.length - 1, Math.round((position - left) / plotWidth * (points.length - 1))));
      guide.setAttribute('x1', x(index)); guide.setAttribute('x2', x(index)); guide.setAttribute('visibility', 'visible');
      readout.textContent = dateLabel(points[index].date) + ' · ' + (points[index].value === null ? 'Dado não disponível' : number(points[index].value) + ' ' + METRICS[chartMetric][0].toLocaleLowerCase('pt-BR'));
    });
    listen(graph, 'pointerleave', () => { guide.setAttribute('visibility', 'hidden'); });
    const note = el('p', 'mi-chart-note', chartMetric === 'reach' ? 'Cada ponto representa o alcance único daquele dia. A soma diária não equivale ao alcance único do período.' : 'Dias sem dados ficam com lacunas. Valores indisponíveis não são substituídos por zero.');
    const details = el('details', 'mi-chart-table');
    details.append(el('summary', '', 'Ver valores diários'));
    const wrap = el('div', 'mi-table-scroll'), table = el('table'), head = el('thead'), row = el('tr');
    row.append(el('th', '', 'Dia (UTC)'), el('th', '', METRICS[chartMetric][0])); head.append(row); table.append(head);
    const body = el('tbody');
    for (const point of points) { const tr = el('tr'); tr.append(el('td', '', dateLabel(point.date)), el('td', '', point.value === null ? 'Não disponível' : number(point.value))); body.append(tr); }
    table.append(body); wrap.append(table); details.append(wrap);
    target.append(graph, readout, note, details);
  }

  function growthCard() {
    const card = el('section', 'mi-card mi-growth-card');
    const mark = el('span', 'mi-growth-icon'); mark.append(icon('people'));
    card.append(mark, el('p', 'mi-eyebrow', 'A COMUNIDADE AO REDOR DA MARCA'), el('h3', '', 'Pessoas que acompanham você'), el('strong', 'mi-follower-total', number(dashboard.account?.followersCount)), el('p', 'mi-growth-note', 'Seguidores atuais · retrato da última atualização'));
    const list = el('dl', 'mi-growth-list');
    for (const name of ['follows', 'unfollows']) {
      const value = metric(dashboard, name), row = el('div');
      const term = el('dt'); term.append(icon(METRICS[name][1]), document.createTextNode(METRICS[name][0]));
      row.append(term, el('dd', '', number(value.value))); list.append(row);
    }
    const follows = metric(dashboard, 'follows'), unfollows = metric(dashboard, 'unfollows');
    const balance = el('div', 'mi-growth-balance');
    balance.append(el('dt', '', 'Saldo no período'), el('dd', '', follows.available && unfollows.available ? (follows.value - unfollows.value > 0 ? '+' : '') + number(follows.value - unfollows.value) : '—'));
    list.append(balance); card.append(list, el('p', 'mi-growth-note', 'Novos seguidores e saídas consideram o período selecionado. O saldo só é calculado quando ambos estão disponíveis.'));
    return card;
  }

  function engagementCard() {
    const card = el('section', 'mi-card mi-engagement-card');
    card.append(sectionHeading('Como as pessoas interagem', 'Os diferentes sinais de interesse no seu conteúdo.'));
    const layout = el('div', 'mi-engagement-layout');
    const values = ENGAGEMENT.map(name => ({ name, ...metric(dashboard, name) }));
    const total = values.reduce((sum, item) => sum + (item.available ? item.value : 0), 0);
    const available = values.some(item => item.available);
    const donut = el('div', 'mi-donut');
    const graph = svg('svg', { viewBox: '0 0 180 180', role: 'img', 'aria-label': available ? number(total) + ' ações nos tipos de interação disponíveis' : 'Distribuição de interações indisponível' });
    graph.append(svg('circle', { cx: 90, cy: 90, r: 68, class: 'mi-donut-track' }));
    const length = Math.PI * 136;
    let offset = 0;
    values.forEach((item, index) => {
      if (!item.available || item.value <= 0 || total <= 0) return;
      const size = item.value / total * length;
      graph.append(svg('circle', { cx: 90, cy: 90, r: 68, class: 'mi-donut-segment mi-tone-' + index, 'stroke-dasharray': Math.max(0, size - 2) + ' ' + (length - Math.max(0, size - 2)), 'stroke-dashoffset': -offset, transform: 'rotate(-90 90 90)' }));
      offset += size;
    });
    const center = el('div', 'mi-donut-center'); center.append(el('strong', '', available ? number(total) : '—'), el('span', '', 'ações detalhadas'));
    donut.append(graph, center);
    const list = el('div', 'mi-engagement-list');
    values.forEach((item, index) => {
      const row = el('div', 'mi-engagement-item');
      const name = el('span', 'mi-engagement-name'); name.append(el('i', 'mi-legend-dot mi-tone-' + index), document.createTextNode(METRICS[item.name][0]));
      row.append(name, el('strong', '', number(item.value)));
      const bar = el('progress', 'mi-tone-' + index); bar.max = Math.max(total, 1); bar.value = item.available ? item.value : 0;
      bar.setAttribute('aria-label', METRICS[item.name][0] + ': ' + (item.available ? number(item.value) : 'não disponível'));
      row.append(bar); list.append(row);
    });
    layout.append(donut, list);
    card.append(layout, el('p', 'mi-chart-note', 'Distribuição dos tipos disponíveis. Pode diferir do total de interações porque a Meta pode limitar métricas específicas.'));
    return card;
  }

  function sortedContent({ filtered = false } = {}) {
    let items = Array.isArray(dashboard?.content) ? dashboard.content.filter(item => item && typeof item.id === 'string') : [];
    if (filtered) {
      if (contentFormat) items = items.filter(item => mediaKind(item) === contentFormat);
      if (contentQuery) items = items.filter(item => normalize(item.caption).includes(normalize(contentQuery)));
    }
    const order = filtered ? contentSort : 'total_interactions';
    return [...items].sort((a, b) => {
      if (order !== 'recent') {
        const left = metric(a, order).value, right = metric(b, order).value;
        if (left !== right) return (right ?? -1) - (left ?? -1);
      }
      return (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0);
    });
  }

  function contentCard(item) {
    const kind = mediaKind(item), card = el('article', 'mi-content-card');
    card.dataset.mediaId = item.id;
    const open = action('Ver prévia de ' + (text(item.caption, 90) || MEDIA_LABELS[kind]), null, () => openPreview(item), 'mi-content-open');
    open.replaceChildren();
    open.setAttribute('aria-label', 'Ver prévia de ' + (text(item.caption, 90) || MEDIA_LABELS[kind]));
    open.dataset.mi = 'media-' + item.id;
    const media = el('span', 'mi-content-media');
    const source = safeUrl(item.mediaType === 'VIDEO' ? item.thumbnailUrl : item.mediaUrl || item.thumbnailUrl);
    const fallback = el('span', 'mi-media-placeholder'); fallback.append(icon(MEDIA_ICONS[kind]), el('span', '', 'Prévia indisponível'));
    media.append(fallback);
    if (source) {
      const image = el('img'); image.src = source; image.alt = ''; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
      listen(image, 'load', () => { fallback.hidden = true; });
      listen(image, 'error', () => { image.hidden = true; fallback.hidden = false; });
      media.append(image);
    }
    const format = el('span', 'mi-format-badge'); format.append(icon(MEDIA_ICONS[kind]), document.createTextNode(MEDIA_LABELS[kind]));
    media.append(format);
    if (kind === 'reel' || kind === 'video') { const play = el('span', 'mi-play-mark'); play.append(icon('play')); media.append(play); }
    const copy = el('span', 'mi-content-copy');
    copy.append(el('time', 'mi-content-date', dateLabel(item.timestamp)), el('strong', 'mi-content-caption', text(item.caption, 300) || 'Publicação sem legenda'));
    open.append(media, copy);
    card.append(open);
    const values = el('div', 'mi-content-values');
    for (const name of ['views', 'reach', 'total_interactions']) {
      const value = metric(item, name), group = el('span');
      group.title = METRICS[name][0] + ': ' + (value.available ? number(value.value) : 'não disponível');
      group.append(icon(METRICS[name][1]), el('span', '', number(value.value)));
      group.setAttribute('aria-label', group.title); values.append(group);
    }
    card.append(values);
    return card;
  }

  function renderContent() {
    const section = el('section', 'mi-content-section');
    section.append(sectionHeading('Cada publicação conta uma história', 'Publicações do período · os indicadores de cada conteúdo são acumulados desde a publicação.'));
    const filters = el('div', 'mi-content-filters');
    const search = el('label', 'mi-content-search');
    search.append(icon('search'));
    const input = el('input'); input.type = 'search'; input.placeholder = 'Buscar na legenda'; input.value = contentQuery;
    input.setAttribute('aria-label', 'Buscar conteúdos pela legenda'); input.dataset.mi = 'content-search'; search.append(input);
    filters.append(search);
    const makeSelect = (labelText, options, current, marker) => {
      const label = el('label', 'mi-filter-select');
      label.append(el('span', 'mi-sr-only', labelText));
      const select = el('select'); select.setAttribute('aria-label', labelText); select.dataset.mi = marker;
      for (const [value, title] of options) { const option = el('option', '', title); option.value = value; select.append(option); }
      select.value = current; label.append(select); filters.append(label); return select;
    };
    const format = makeSelect('Formato do conteúdo', [['', 'Todos os formatos'], ['reel', 'Reels'], ['image', 'Fotos'], ['carousel', 'Carrosséis'], ['video', 'Vídeos']], contentFormat, 'content-format');
    const sort = makeSelect('Ordenar conteúdos', [['total_interactions', 'Mais interações'], ['views', 'Mais visualizações'], ['reach', 'Maior alcance'], ['likes', 'Mais curtidas'], ['recent', 'Mais recentes']], contentSort, 'content-sort');
    const count = el('p', 'mi-content-count');
    const list = el('div', 'mi-content-grid');
    const more = action('Mostrar mais conteúdos', 'plus', () => { contentLimit += 12; update(); more.focus({ preventScroll: true }); }, 'mi-button mi-content-more', 'content-more');
    const update = () => {
      const items = sortedContent({ filtered: true });
      count.textContent = number(items.length) + (items.length === 1 ? ' publicação disponível' : ' publicações disponíveis');
      list.replaceChildren();
      if (!items.length) list.append(empty('Nenhum conteúdo neste recorte', contentFormat || contentQuery ? 'Experimente outro formato ou termo de busca.' : 'Quando a Meta disponibilizar publicações para este período, elas aparecerão aqui.', 'grid'));
      else for (const item of items.slice(0, contentLimit)) list.append(contentCard(item));
      more.hidden = items.length <= contentLimit;
      if (!more.hidden) more.lastElementChild.textContent = 'Mostrar mais · ' + number(items.length - contentLimit) + ' restantes';
    };
    listen(input, 'input', () => { contentQuery = input.value; contentLimit = 12; update(); });
    listen(format, 'change', () => { contentFormat = format.value; contentLimit = 12; update(); });
    listen(sort, 'change', () => { contentSort = sort.value; contentLimit = 12; update(); });
    section.append(filters, count, list, more);
    if (dashboard.contentMeta?.note) section.append(el('p', 'mi-content-note', text(dashboard.contentMeta.note, 500)));
    else if (dashboard.contentMeta?.hasMore) section.append(el('p', 'mi-content-note', 'A consulta atingiu o limite de conteúdos disponibilizados pela integração. Pode haver outras publicações no Instagram.'));
    stage.append(section); update();
  }

  function renderAudience() {
    const section = el('section', 'mi-audience-section');
    const data = dashboard.demographics || {};
    section.append(sectionHeading('Conheça quem está do outro lado', text(data.periodLabel, 180) || 'Últimos 30 dias disponíveis na Meta'));
    const note = el('p', 'mi-audience-window'); note.append(icon('info'), document.createTextNode('Os dados demográficos usam a janela própria da Meta e não acompanham o filtro de datas do painel.')); section.append(note);
    if (!data.available) {
      section.append(empty('A audiência ainda não foi disponibilizada', unavailableReason(data.reason), 'people'));
      stage.append(section); return;
    }
    const grid = el('div', 'mi-audience-grid');
    for (const [key, title, symbol] of [['age', 'Faixa etária', 'people'], ['gender', 'Gênero', 'profile'], ['countries', 'Países', 'globe'], ['cities', 'Cidades', 'pin']]) {
      const card = el('section', 'mi-card mi-demographic-card');
      const heading = el('div', 'mi-demographic-heading'); heading.append(icon(symbol), el('h4', '', title)); card.append(heading);
      const values = (Array.isArray(data[key]) ? data[key] : []).filter(item => Number.isFinite(item?.value) && item.value >= 0);
      if (!values.length) card.append(el('p', 'mi-demographic-empty', 'A Meta não informou dados para este grupo.'));
      else {
        const items = key === 'age' ? [...values].sort((a, b) => String(a.label).localeCompare(String(b.label), 'pt-BR', { numeric: true })) : [...values].sort((a, b) => b.value - a.value);
        const max = Math.max(...items.map(item => item.value), 1);
        const list = el('ol', 'mi-demographic-list');
        for (const item of items.slice(0, 15)) {
          const row = el('li'), label = text(item.label, 100) || 'Não informado';
          const name = key === 'gender' ? ({ M: 'Masculino', F: 'Feminino', U: 'Não informado' }[label] || label) : label;
          row.append(el('span', '', name), el('strong', '', number(item.value)));
          const bar = el('progress'); bar.max = max; bar.value = item.value; bar.setAttribute('aria-label', name + ': ' + number(item.value));
          row.append(bar); list.append(row);
        }
        card.append(list);
      }
      grid.append(card);
    }
    section.append(grid, el('p', 'mi-chart-note', 'As barras comparam os grupos retornados pela Meta. Os valores representam a contagem informada; a API pode limitar categorias e disponibilidade.'));
    stage.append(section);
  }

  function renderDataNotes() {
    const notes = el('details', 'mi-data-notes');
    const warnings = (Array.isArray(dashboard.warnings) ? dashboard.warnings : []).filter(item => typeof item?.message === 'string');
    notes.append(el('summary', '', 'Sobre os dados e a disponibilidade' + (warnings.length ? ' · ' + warnings.length + ' observação(ões)' : '')));
    const intro = el('p', '', 'Os dados vêm da API oficial da Meta. Um traço indica uma métrica não disponível; zero indica um valor efetivamente informado. Métricas podem ter regras e prazos de atualização diferentes.');
    notes.append(intro);
    if (warnings.length) {
      const list = el('ul');
      for (const warning of warnings.slice(0, 20)) list.append(el('li', '', text(warning.message, 400)));
      notes.append(list);
    }
    if (dashboard.range?.previousSince && dashboard.range?.previousUntil) notes.append(el('p', '', 'Comparação: ' + dateLabel(dashboard.range.previousSince) + ' a ' + dateLabel(dashboard.range.previousUntil) + ' (UTC).'));
    const definitions = el('dl', 'mi-metric-definitions');
    for (const name of MAIN_METRICS) { const row = el('div'); row.append(el('dt', '', METRICS[name][0]), el('dd', '', METRICS[name][2])); definitions.append(row); }
    notes.append(definitions);
    stage.append(notes);
  }

  function closePreview() {
    modalSequence++;
    for (const video of preview.querySelectorAll('video')) video.pause();
    if (preview.open) preview.close();
  }

  function openPreview(item) {
    if (disposed) return;
    closePreview(); const currentModal = ++modalSequence;
    dialogOpener = document.activeElement; preview.replaceChildren();
    preview.setAttribute('aria-labelledby', uid + '-preview-title');
    const layout = el('div', 'mi-preview-layout');
    const media = el('div', 'mi-preview-media');
    const content = el('div', 'mi-preview-content');
    const header = el('div', 'mi-preview-heading');
    const title = el('h3', '', 'Prévia da publicação'); title.id = uid + '-preview-title';
    const close = action('Fechar prévia', 'close', closePreview, 'mi-icon-button', 'preview-close'); close.setAttribute('aria-label', 'Fechar prévia');
    header.append(title, close); content.append(header);
    const identity = el('div', 'mi-preview-identity'); identity.append(avatar(dashboard.account || currentAccount()));
    const copy = el('div'); copy.append(el('strong', '', accountName(dashboard.account || currentAccount())), el('time', '', timestampLabel(item.timestamp))); identity.append(copy); content.append(identity);
    content.append(el('span', 'mi-preview-type', MEDIA_LABELS[mediaKind(item)]), el('p', 'mi-preview-caption', text(item.caption) || 'Esta publicação não tem legenda.'));
    const controls = el('div', 'mi-preview-actions');
    const feedback = el('p', 'mi-preview-feedback'); feedback.setAttribute('role', 'status');
    if (item.caption) controls.append(action('Copiar legenda', 'copy', async () => {
      try {
        await navigator.clipboard.writeText(text(item.caption));
        if (!disposed && currentModal === modalSequence) feedback.textContent = 'Legenda copiada.';
      } catch { if (!disposed && currentModal === modalSequence) feedback.textContent = 'Selecione a legenda acima para copiar.'; }
    }, 'mi-text-button'));
    const permalink = safeUrl(item.permalink, 'instagram');
    if (permalink) controls.append(link('Abrir no Instagram', permalink, 'mi-text-button'));
    content.append(controls, feedback, el('h4', '', 'Desempenho acumulado'));
    const metrics = el('div', 'mi-preview-metrics');
    for (const name of ['views', 'reach', 'total_interactions', 'likes', 'comments', 'saves', 'shares']) {
      const value = metric(item, name), cell = el('div');
      cell.append(icon(METRICS[name][1]), el('span', '', METRICS[name][0]), el('strong', '', number(value.value))); metrics.append(cell);
    }
    content.append(metrics, el('p', 'mi-chart-note', 'Métricas acumuladas desde a publicação. Elas não representam apenas o período selecionado no painel.'));
    const slides = item.mediaType === 'CAROUSEL_ALBUM' && Array.isArray(item.children) && item.children.length ? item.children.slice(0, 20) : [item];
    let index = 0;
    const drawMedia = () => {
      for (const video of media.querySelectorAll('video')) video.pause();
      media.replaceChildren();
      const slide = slides[index];
      const source = safeUrl(slide.mediaUrl), thumbnail = safeUrl(slide.thumbnailUrl);
      const fallback = empty('Prévia não disponível', 'A Meta pode limitar a mídia por formato ou direitos de uso. Consulte a publicação original no Instagram.', MEDIA_ICONS[mediaKind(item)], true);
      media.append(fallback);
      if (slide.mediaType === 'VIDEO' && source) {
        const video = el('video', 'mi-preview-art');
        video.controls = true; video.preload = 'none'; video.playsInline = true; video.src = source;
        if (thumbnail) video.poster = thumbnail;
        video.setAttribute('aria-label', 'Vídeo da publicação'); fallback.hidden = true;
        listen(video, 'error', () => { video.hidden = true; fallback.hidden = false; }); media.append(video);
      } else if (source || thumbnail) {
        const image = el('img', 'mi-preview-art'); image.src = source || thumbnail; image.alt = 'Imagem ' + (index + 1) + ' da publicação'; image.referrerPolicy = 'no-referrer';
        listen(image, 'load', () => { fallback.hidden = true; });
        listen(image, 'error', () => { image.hidden = true; fallback.hidden = false; }); media.append(image);
      }
      if (slide.mediaType === 'VIDEO' && !source && thumbnail) media.append(el('p', 'mi-preview-media-note', 'A Meta disponibilizou apenas a capa deste vídeo. Abra a publicação original para assistir.'));
      if (slides.length > 1) {
        const controls = el('div', 'mi-carousel-controls');
        const previous = action('Imagem anterior', 'chevron', () => { index = (index - 1 + slides.length) % slides.length; drawMedia(); media.querySelector('[data-mi="slide-previous"]')?.focus(); }, 'mi-carousel-arrow mi-carousel-previous', 'slide-previous');
        previous.setAttribute('aria-label', 'Imagem anterior');
        const next = action('Próxima imagem', 'chevron', () => { index = (index + 1) % slides.length; drawMedia(); media.querySelector('[data-mi="slide-next"]')?.focus(); }, 'mi-carousel-arrow', 'slide-next');
        next.setAttribute('aria-label', 'Próxima imagem');
        const position = el('span', '', String(index + 1) + ' / ' + slides.length); position.setAttribute('aria-live', 'polite');
        controls.append(previous, position, next); media.append(controls);
      } else if (item.mediaType === 'CAROUSEL_ALBUM') media.append(el('span', 'mi-carousel-caption', 'Capa do carrossel'));
    };
    layout.append(media, content); preview.append(layout); drawMedia();
    const onKey = event => {
      if (currentModal !== modalSequence || slides.length < 2 || ['VIDEO', 'INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault(); index = (index + (event.key === 'ArrowRight' ? 1 : slides.length - 1)) % slides.length; drawMedia();
    };
    preview.addEventListener('keydown', onKey, { signal: events.signal });
    preview.addEventListener('close', () => preview.removeEventListener('keydown', onKey), { once: true, signal: events.signal });
    preview.showModal(); close.focus();
  }

  function csvCell(value) {
    let candidate = value == null ? '' : String(value);
    if (/^[\s]*[=+\-@\t\r]/u.test(candidate)) candidate = "'" + candidate;
    return '"' + candidate.replaceAll('"', '""') + '"';
  }
  function exportCsv() {
    if (!dashboard || disposed) return;
    const account = accountName(currentAccount());
    let rows;
    if (view === 'content') {
      rows = [['Conta', 'Período inicial (UTC)', 'Período final (UTC)', 'Publicação (UTC)', 'Formato', 'Legenda', 'Link', 'Visualizações acumuladas', 'Alcance acumulado', 'Interações acumuladas', 'Curtidas', 'Comentários', 'Salvamentos', 'Compartilhamentos']];
      for (const item of sortedContent({ filtered: true })) rows.push([account, range.since, range.until, item.timestamp, MEDIA_LABELS[mediaKind(item)], text(item.caption), safeUrl(item.permalink, 'instagram'), ...['views', 'reach', 'total_interactions', 'likes', 'comments', 'saves', 'shares'].map(name => metric(item, name).value)]);
    } else if (view === 'audience') {
      rows = [['Conta', 'Janela demográfica', 'Grupo', 'Categoria', 'Valor']];
      for (const [name, title] of [['age', 'Faixa etária'], ['gender', 'Gênero'], ['countries', 'Países'], ['cities', 'Cidades']]) {
        for (const item of dashboard.demographics?.[name] || []) if (Number.isFinite(item?.value)) rows.push([account, dashboard.demographics?.periodLabel || 'Janela própria da Meta', title, text(item.label, 100), item.value]);
      }
    } else {
      rows = [['Conta', 'Início (UTC)', 'Fim (UTC)', 'Métrica', 'Valor', 'Período anterior', 'Variação percentual', 'Disponibilidade']];
      for (const name of Object.keys(METRICS)) {
        const value = metric(dashboard, name);
        rows.push([account, range.since, range.until, METRICS[name][0], value.value, value.previousValue, value.changePercent, value.available ? 'Disponível' : 'Não disponível']);
      }
    }
    const content = '\ufeff' + rows.map(row => row.map(csvCell).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })); blobUrls.add(url);
    const download = el('a'); download.href = url; download.download = 'instagram-' + account.replace(/[^a-zA-Z0-9._-]/g, '') + '-' + view + '-' + range.since + '-' + range.until + '.csv';
    shell.append(download); download.click(); download.remove();
    setTimeout(() => { URL.revokeObjectURL(url); blobUrls.delete(url); }, 1000);
    announce('Arquivo CSV preparado. Dados indisponíveis ficam com as células vazias.');
  }

  listen(preview, 'close', () => {
    modalSequence++;
    for (const video of preview.querySelectorAll('video')) video.pause();
    if (!disposed && dialogOpener?.isConnected) dialogOpener.focus({ preventScroll: true });
  });
  listen(confirmation, 'cancel', event => { if (removing) event.preventDefault(); });
  listen(confirmation, 'close', () => { if (!disposed && dialogOpener?.isConnected) dialogOpener.focus({ preventScroll: true }); });
  for (const dialog of [preview, confirmation]) listen(dialog, 'click', event => {
    if (event.target !== dialog || dialog === confirmation && removing) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  listen(window, 'popstate', () => {
    if (disposed) return;
    const url = new URL(window.location.href);
    if (url.pathname !== '/setor/marketing' || url.searchParams.get('painel') !== 'instagram') return;
    const targetSelection = UUID.test(url.searchParams.get('conexao') || '') ? url.searchParams.get('conexao').toLowerCase() : '';
    const targetAccount = UUID.test(url.searchParams.get('conta') || '') ? url.searchParams.get('conta').toLowerCase() : '';
    if (targetSelection === selectionId && targetAccount === selectedId) return;
    selectionMutationController?.abort(); clearSelection(); clearAccountData();
    selectionId = targetSelection; selectedId = ''; preferredAccount = targetAccount;
    void bootstrap();
  });
  render();
  void bootstrap();
  return {
    dispose() {
      if (disposed) return;
      disposed = true; sequence++; modalSequence++;
      bootController?.abort(); dataController?.abort(); connectController?.abort(); removeController?.abort();
      selectionController?.abort(); selectionMutationController?.abort(); clearTimeout(selectionTimer);
      chartObserver?.disconnect();
      events.abort();
      for (const video of preview.querySelectorAll('video')) video.pause();
      if (preview.open) preview.close();
      if (confirmation.open) confirmation.close();
      for (const url of blobUrls) URL.revokeObjectURL(url);
      blobUrls.clear(); shell.remove();
    },
  };
}

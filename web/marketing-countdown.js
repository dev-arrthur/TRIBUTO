import { publicationDateParts } from './marketing-publication-time.js';

const ATTENTION_WINDOW = 72 * 60 * 60 * 1000;
const TIME = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const DATE = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
const CHANNELS = {
  linkedin: 'LinkedIn', 'somos-maximum-instagram': 'Somos Maximum · Instagram',
  'somos-maximum-tiktok': 'Somos Maximum · TikTok', 'maximum-contabil-instagram': 'Maximum Contábil · Instagram',
  'maximum-contabil-tiktok': 'Maximum Contábil · TikTok', youtube: 'YouTube',
  'maximum-informa': 'Maximum Informa', newsletter: 'Newsletter',
};
let instance = 0;

function instant(value) {
  if (typeof value !== 'string' || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

// A deadline without an explicit posting hour must never create a midnight alarm.
export function publicationCountdown(scheduledAt, now = Date.now()) {
  const scheduled = instant(scheduledAt);
  if (!Number.isFinite(scheduled) || !Number.isFinite(now)) return null;
  const remaining = Math.max(0, Math.ceil((scheduled - now) / 1000));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor(remaining % 3600 / 60);
  const seconds = remaining % 60;
  return {
    text: [hours, minutes, seconds].map(n => String(n).padStart(2, '0')).join(':'),
    remaining,
    state: scheduled <= now ? 'due' : scheduled - now <= 3_600_000 ? 'soon' : 'scheduled',
  };
}

export function attentionPosts(result, now = Date.now()) {
  if (!Number.isFinite(now)) return [];
  const byId = new Map();
  for (const item of [...(Array.isArray(result?.items) ? result.items : []), ...(Array.isArray(result?.overdueItems) ? result.overdueItems : [])]) {
    const scheduled = instant(item?.scheduledAt);
    if (!item?.id || !['open', 'in_progress'].includes(item.status) || item.publicationStatus === 'published'
      || (item.module && item.module !== 'marketing') || !Number.isFinite(scheduled) || scheduled > now + ATTENTION_WINDOW) continue;
    byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => instant(a.scheduledAt) - instant(b.scheduledAt) || String(a.id).localeCompare(String(b.id)));
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function icon(name) {
  const element = node('i', `bi bi-${name}`);
  element.setAttribute('aria-hidden', 'true');
  return element;
}
function linkFor(item) {
  const query = new URLSearchParams({ painel: 'calendar' });
  if (item) {
    query.set('data', publicationDateParts(item.scheduledAt).date);
    query.set('post', item.id);
  }
  return '/setor/marketing?' + query;
}
function positiveCount(value) { return Number.isSafeInteger(value) && value > 0 ? value : 0; }

/** Mount once for the entire Marketing sector, outside its changing panel roots. */
export function mountMarketingCountdown(root, { request, onOpen, onAuthError } = {}) {
  const events = new AbortController();
  const panelId = `marketingClockList-${++instance}`;
  const shell = node('aside', 'mc-clock');
  shell.setAttribute('aria-label', 'Lembretes de postagem do Marketing');
  const summary = node('div', 'mc-clock-summary');
  const opening = node('a', 'mc-clock-open');
  opening.dataset.clockOpen = '';
  opening.href = linkFor();
  const dial = node('span', 'mc-clock-dial');
  dial.append(icon('clock'));
  const copy = node('span', 'mc-clock-copy');
  const eyebrow = node('span', 'mc-clock-eyebrow', 'PRÓXIMA PUBLICAÇÃO');
  const title = node('strong', 'mc-clock-title');
  const time = node('span', 'mc-clock-time');
  time.setAttribute('role', 'timer');
  time.setAttribute('aria-live', 'off');
  const hint = node('span', 'mc-clock-hint');
  copy.append(eyebrow, title, time, hint);
  opening.append(dial, copy);
  const expand = node('button', 'mc-clock-expand');
  expand.type = 'button';
  expand.setAttribute('aria-expanded', 'false');
  expand.setAttribute('aria-controls', panelId);
  expand.setAttribute('aria-label', 'Mostrar postagens próximas e atrasadas');
  expand.append(icon('chevron-up'));
  const badge = node('span', 'mc-clock-count');
  badge.hidden = true;
  expand.append(badge);
  summary.append(opening, expand);

  const panel = node('section', 'mc-clock-panel');
  panel.id = panelId;
  panel.hidden = true;
  const heading = node('header', 'mc-clock-heading');
  heading.append(node('strong', '', 'Sua fila de publicações'));
  const close = node('button', 'mc-clock-collapse', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Recolher fila de publicações');
  heading.append(close);
  const counts = node('p', 'mc-clock-counts');
  const list = node('ul', 'mc-clock-list');
  const calendar = node('a', 'mc-clock-calendar', 'Abrir calendário completo');
  calendar.href = linkFor();
  calendar.dataset.clockOpen = '';
  calendar.append(icon('arrow-up-right'));
  panel.append(heading, counts, list, calendar);

  const status = node('div', 'mc-clock-sync');
  status.hidden = true;
  const error = node('p', 'mc-clock-error');
  error.setAttribute('role', 'status');
  const retry = node('button', 'mc-clock-retry', 'Atualizar');
  retry.type = 'button';
  status.append(error, retry);
  const announcement = node('span', 'sr-only');
  announcement.setAttribute('aria-live', 'polite');
  shell.append(panel, summary, status, announcement);
  root.replaceChildren(shell);
  root.classList.add('mc-clock-host');
  root.hidden = true;

  let disposed = false, data = null, requestController = null, poll = null;
  let clockBase = Date.now(), clockStart = performance.now();
  let primary = null, rows = [], byId = new Map(), rowTimers = [];
  let failed = false, expanded = false, lastAnnouncement = '', hadDue = false;
  const now = () => clockBase + Math.max(0, performance.now() - clockStart);
  const listen = (element, type, callback) => element.addEventListener(type, callback, { signal: events.signal });

  function setExpanded(value, returnFocus = false) {
    expanded = value;
    panel.hidden = !value;
    expand.setAttribute('aria-expanded', String(value));
    expand.setAttribute('aria-label', value ? 'Recolher fila de publicações' : 'Mostrar postagens próximas e atrasadas');
    shell.toggleAttribute('data-expanded', value);
    if (returnFocus) expand.focus({ preventScroll: true });
  }

  function render() {
    const focusedPost = list.contains(document.activeElement) ? document.activeElement.closest('[data-clock-open]')?.dataset.clockOpen : null;
    const current = now();
    rows = attentionPosts(data, current);
    byId = new Map(rows.map(item => [item.id, item]));
    // Upcoming publications retain the clock even when an older item is still pending.
    primary = rows.find(item => instant(item.scheduledAt) >= current) || rows[0] || null;
    const pending = positiveCount(data?.upcomingCount) + positiveCount(data?.overdueCount);
    root.hidden = !primary && !pending && !failed;
    shell.toggleAttribute('data-stale', failed);
    shell.toggleAttribute('data-empty', !primary);
    expand.hidden = !pending && !rows.length;
    opening.dataset.clockOpen = primary?.id || '';
    opening.href = linkFor(primary);
    opening.setAttribute('aria-label', primary ? 'Abrir publicação: ' + primary.title : 'Abrir calendário de postagens');
    title.textContent = primary?.title || (failed ? 'Não foi possível consultar a agenda' : 'Publicações para conferir');
    time.hidden = !primary;
    hint.textContent = primary ? (CHANNELS[primary.socialChannel] || 'Canal a definir') : 'Confira os horários no calendário';
    badge.hidden = pending < 2;
    badge.textContent = pending > 99 ? '99+' : String(pending);
    counts.textContent = `${positiveCount(data?.upcomingCount)} nas próximas 72h · ${positiveCount(data?.overdueCount)} com horário passado`;
    list.replaceChildren();
    rowTimers = [];
    for (const item of rows) {
      const line = node('li');
      const link = node('a', 'mc-clock-row');
      link.href = linkFor(item);
      link.dataset.clockOpen = item.id;
      const information = node('span', 'mc-clock-row-copy');
      information.append(node('strong', '', item.title));
      information.append(node('small', '', `${DATE.format(new Date(item.scheduledAt))} · ${TIME.format(new Date(item.scheduledAt))} · ${CHANNELS[item.socialChannel] || 'Canal a definir'}`));
      const remaining = node('span', 'mc-clock-row-time');
      remaining.setAttribute('aria-live', 'off');
      link.append(information, remaining);
      line.append(link);
      list.append(line);
      rowTimers.push({ item, link, remaining });
    }
    if (pending > rows.length) {
      const additional = node('li', 'mc-clock-additional', `Mais ${pending - rows.length} publicação(ões) no calendário.`);
      list.append(additional);
    }
    const upcoming = positiveCount(data?.upcomingCount), overdue = positiveCount(data?.overdueCount);
    const message = pending ? `${upcoming} publicação(ões) nas próximas 72 horas${overdue ? ` e ${overdue} com horário passado` : ''}.` : '';
    if (message !== lastAnnouncement) {
      announcement.textContent = message;
      lastAnnouncement = message;
    }
    if (root.hidden) setExpanded(false);
    else if (focusedPost && expanded) {
      const replacement = [...list.querySelectorAll('[data-clock-open]')].find(link => link.dataset.clockOpen === focusedPost);
      (replacement || calendar).focus({ preventScroll: true });
    }
    tick();
  }

  function tick() {
    if (disposed || document.hidden || root.hidden) return;
    const current = now();
    const value = primary && publicationCountdown(primary.scheduledAt, current);
    if (value) {
      time.textContent = value.text;
      time.setAttribute('aria-label', value.remaining ? `Tempo restante: ${value.text}` : 'Horário de publicação atingido');
      shell.dataset.state = value.state;
      eyebrow.textContent = value.state === 'due' ? 'PUBLICAR AGORA' : 'PRÓXIMA PUBLICAÇÃO';
      if (value.state === 'due' && !hadDue) {
        announcement.textContent = `O horário de publicação de ${primary.title} foi atingido.`;
        hadDue = true;
      }
      if (value.state !== 'due') hadDue = false;
    }
    for (const { item, link, remaining } of rowTimers) {
      const countdown = publicationCountdown(item.scheduledAt, current);
      if (!countdown) continue;
      remaining.textContent = countdown.state === 'due' ? 'Publicar agora' : countdown.text;
      link.dataset.state = countdown.state;
    }
  }

  async function refresh() {
    if (disposed) return;
    clearTimeout(poll);
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;
    retry.disabled = true;
    try {
      const result = await request('/marketing/calendar?view=attention', { signal: controller.signal });
      if (disposed || controller.signal.aborted || requestController !== controller) return;
      if (result?.view !== 'attention' || !Array.isArray(result.items) || !Array.isArray(result.overdueItems)
        || !Number.isFinite(instant(result.serverNow))) throw new Error('Resposta da agenda inválida.');
      data = result;
      clockBase = instant(result.serverNow);
      clockStart = performance.now();
      failed = false;
      status.hidden = true;
      error.textContent = '';
      render();
    } catch (problem) {
      if (disposed || controller.signal.aborted || requestController !== controller) return;
      if (problem.status === 401 || problem.status === 403) {
        data = null;
        failed = false;
        render();
        onAuthError?.(problem);
        return;
      }
      failed = true;
      status.hidden = false;
      error.textContent = data ? 'Agenda sem sincronização. Os horários podem ter mudado.' : 'Não foi possível carregar os horários.';
      render();
    } finally {
      if (!disposed && requestController === controller) {
        requestController = null;
        retry.disabled = false;
        poll = setTimeout(() => {
          if (!document.hidden) void refresh();
        }, 60_000);
      }
    }
  }

  listen(expand, 'click', () => setExpanded(!expanded));
  listen(close, 'click', () => setExpanded(false, true));
  listen(retry, 'click', () => { void refresh(); });
  listen(shell, 'click', event => {
    const link = event.target.closest('a[data-clock-open]');
    if (!link || !onOpen || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const item = byId.get(link.dataset.clockOpen) || null;
    setExpanded(false);
    onOpen(item);
  });
  listen(document, 'pointerdown', event => {
    if (expanded && !shell.contains(event.target)) setExpanded(false);
  });
  listen(document, 'keydown', event => {
    if (event.key === 'Escape' && expanded) {
      const inside = shell.contains(document.activeElement);
      if (inside) event.preventDefault();
      setExpanded(false, inside);
    }
  });
  listen(document, 'visibilitychange', () => {
    if (!document.hidden) { tick(); void refresh(); }
    else clearTimeout(poll);
  });
  listen(window, 'focus', () => { if (!document.hidden) void refresh(); });
  listen(window, 'online', () => { if (!document.hidden) void refresh(); });
  listen(document, 'marketing:publication-changed', () => { void refresh(); });
  const ticker = setInterval(tick, 1000);
  void refresh();
  return {
    refresh,
    close() {
      if (disposed) return;
      disposed = true;
      events.abort();
      requestController?.abort();
      clearInterval(ticker);
      clearTimeout(poll);
      root.replaceChildren();
      root.classList.remove('mc-clock-host');
      root.hidden = true;
    },
  };
}

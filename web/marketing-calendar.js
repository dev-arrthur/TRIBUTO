import { MARKETING_CHANNELS, marketingChannelBadge } from './marketing-tasks.js';
import { publicationDateParts, publicationToday, publicationDayLabel, publicationState,
  shiftPublicationDay, shiftPublicationMonth, validPublicationDate } from './marketing-publication-time.js';

import { CALENDAR_VIEWS, calendarRange, calendarWeekday, calendarWeekLabel, groupCalendarPosts, calendarPostInView } from './marketing-calendar-model.js';

const FORMATS = { image: 'Imagem', carousel: 'Carrossel', reel: 'Reel', story: 'Story', video: 'Vídeo', text: 'Texto', email: 'E-mail' };
const MONTH_LABEL = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const WEEKDAY = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' });
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const STATUSES = { planned: 'Em produção', ready: 'Prontos', published: 'Publicados', pending: 'Pendentes', overdue: 'Atrasados' };

function node(tag, className = '', text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function icon(name) { const el = node('i', 'bi bi-' + name); el.setAttribute('aria-hidden', 'true'); return el; }
function button(label, className, action) {
  const el = node('button', className, label); el.type = 'button';
  if (action) el.addEventListener('click', action);
  return el;
}
function dateOf(date) { return new Date(date + 'T12:00:00Z'); }
function dayOfWeek(date) { return (dateOf(date).getUTCDay() + 6) % 7; }
function note(el, text = '') { if (el) { el.textContent = text; el.hidden = !text; } }
function externalUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}
export function publicationFileUrl(item, file, preview = false) {
  const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (!id.test(item?.id || '') || !id.test(file?.id || '')) return '';
  if (preview && !IMAGE_TYPES.has(file.mimeType)) return '';
  return '/v1/platform/work-items/' + item.id + '/attachments/' + file.id + (preview ? '?preview=1' : '');
}
function imageFor(item, file, className) {
  const image = node('img', className);
  image.src = publicationFileUrl(item, file, true);
  image.alt = file.name || item.title;
  image.loading = 'lazy'; image.decoding = 'async';
  image.addEventListener('error', () => {
    image.replaceWith(node('span', 'mp-media-unavailable', 'Prévia indisponível. Abra os anexos da tarefa.'));
  }, { once: true });
  return image;
}
function progressOf(item) {
  const all = Array.isArray(item.checklist) ? item.checklist : [];
  return { done: all.filter(entry => entry.done).length, total: all.length };
}

export function mountMarketingCalendar(root, {
  request, canCreate = false, canUpdate = false, onCreate, onOpenTask, onAuthError,
  initialDate, initialView = 'month', initialPostId, onLocationChange, compact = false,
} = {}) {
  root.classList.add('mp-calendar');
  root.classList.toggle('mp-compact', compact);
  root.innerHTML = `
    <header class="mp-heading">
      <div><p class="mp-eyebrow"><span class="mp-eyebrow-dot"></span> MARKETING / PLANEJAMENTO</p><h2>Calendário de posts<span>.</span></h2>
        <p>Uma visão clara do que vem a seguir.</p></div>
      <div class="mp-heading-actions"><button class="mp-icon" type="button" data-mp="refresh" aria-label="Atualizar calendário" title="Atualizar calendário"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i></button>
        <button class="mp-primary" type="button" data-mp="create"><i class="bi bi-plus-lg" aria-hidden="true"></i> Novo post</button></div>
    </header>
    <section class="mp-planner" aria-label="Planejamento de publicações">
      <aside class="mp-sidebar" aria-label="Navegação e resumo do calendário">
        <section class="mp-mini-card">
          <div class="mp-mini-title"><span><i class="bi bi-calendar2-week" aria-hidden="true"></i> Seu calendário</span><span class="mp-live-dot" title="Atualização automática a cada minuto"></span></div>
          <div class="mp-month-nav"><button type="button" class="mp-icon" data-mp="previousMonth" aria-label="Mês anterior">‹</button><strong data-mp="fullMonthLabel"></strong><button type="button" class="mp-icon" data-mp="nextMonth" aria-label="Próximo mês">›</button></div>
          <div class="mp-mini-week" aria-hidden="true"><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span><span>D</span></div>
          <div class="mp-mini-grid" data-mp="monthGrid" role="group" aria-label="Escolher uma data"></div>
          <label class="mp-date-input"><span>Ir para uma data</span><input type="date" data-mp="date" aria-label="Ir para uma data"></label>
        </section>
        <nav class="mp-shortcuts" aria-label="Listas de publicação">
          <p class="mp-section-label">ORGANIZE SEU CONTEÚDO</p>
          <button type="button" data-mp="scheduledView" aria-pressed="true"><i class="bi bi-calendar3" aria-hidden="true"></i><span>Programação</span><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
          <button type="button" data-mp="unscheduledView" aria-pressed="false"><i class="bi bi-inbox" aria-hidden="true"></i><span>Sem horário</span><b data-mp="unscheduledCount">—</b></button>
          <button type="button" data-mp="overdueView" aria-pressed="false"><i class="bi bi-clock-history" aria-hidden="true"></i><span>Atrasados</span></button>
        </nav>
        <section class="mp-month-summary"><div class="mp-summary-heading"><h3>O mês em números</h3><i class="bi bi-bar-chart" aria-hidden="true"></i></div>
          <p class="mp-summary-month" data-mp="summaryMonth"></p><div class="mp-stats" data-mp="stats" aria-label="Resumo do mês"></div>
          <div class="mp-progress-track" aria-hidden="true"><span data-mp="monthProgress"></span></div><p class="mp-summary-note" data-mp="progressLabel"></p>
        </section>
        <section class="mp-upcoming"><div class="mp-summary-heading"><h3>A seguir no período</h3><i class="bi bi-arrow-up-right" aria-hidden="true"></i></div><div data-mp="upcoming"></div></section>
        <p class="mp-error" data-mp="monthError" role="alert" hidden></p>
        <div class="mp-sidebar-note"><i class="bi bi-clock" aria-hidden="true"></i><p>Todos os horários seguem<br><strong>o horário de Brasília.</strong></p></div>
      </aside>
      <div class="mp-agenda">
        <header class="mp-toolbar"><div class="mp-period-title"><p class="mp-section-label" data-mp="periodEyebrow">SUA PROGRAMAÇÃO</p><h3 data-mp="periodTitle"></h3></div>
          <div class="mp-period-actions"><button type="button" class="mp-secondary" data-mp="today">Hoje</button><div class="mp-period-arrows"><button type="button" class="mp-icon" data-mp="previousPeriod" aria-label="Período anterior">‹</button><button type="button" class="mp-icon" data-mp="nextPeriod" aria-label="Próximo período">›</button></div></div>
          <div class="mp-view-tabs" role="group" aria-label="Visualização do calendário"><button type="button" data-mp="dayView" aria-pressed="false">Dia</button><button type="button" data-mp="weekView" aria-pressed="false">Semana</button><button type="button" data-mp="monthView" aria-pressed="true">Mês</button></div>
        </header>
        <div class="mp-filters"><label class="mp-search"><i class="bi bi-search" aria-hidden="true"></i><input type="search" data-mp="search" maxlength="120" placeholder="Buscar post ou campanha" aria-label="Buscar conteúdo ou campanha"></label>
          <label><span class="sr-only">Filtrar por canal</span><select data-mp="channel" aria-label="Filtrar por canal"></select></label><label><span class="sr-only">Filtrar por situação</span><select data-mp="status" aria-label="Filtrar por situação"></select></label>
          <button class="mp-filter-clear" type="button" data-mp="clear" hidden>Limpar filtros</button></div>
        <div class="mp-day-rail" data-mp="days" role="group" aria-label="Dias da semana" hidden></div>
        <div class="mp-result-bar"><p data-mp="result" role="status"></p><span class="mp-zone"><i class="bi bi-clock" aria-hidden="true"></i> Brasília</span></div>
        <p class="mp-feedback" data-mp="feedback" role="status" hidden></p><p class="mp-error" data-mp="error" role="alert" hidden></p>
        <button type="button" class="mp-secondary" data-mp="retry" hidden>Tentar novamente</button>
        <div class="mp-board-scroll" data-mp="board"><div class="mp-post-list" data-mp="list" aria-label="Publicações"></div></div>
        <section class="mp-mobile-agenda" data-mp="mobileAgenda" aria-label="Posts do dia selecionado"></section>
        <button type="button" class="mp-secondary mp-more" data-mp="more" hidden>Carregar mais posts deste período</button>
        <footer class="mp-board-footer"><div class="mp-legend" aria-label="Situações dos posts"><span data-state="planned">Em produção</span><span data-state="ready">Pronto</span><span data-state="published">Publicado</span><span data-state="overdue">Atrasado</span></div><span data-mp="syncStatus">Atualização automática</span></footer>
      </div>
    </section>
    <dialog class="mp-preview-dialog" data-mp="dialog" aria-label="Detalhes da publicação"><div class="mp-drawer-bar"><span><i class="bi bi-layout-sidebar-inset-reverse" aria-hidden="true"></i> Conteúdo em foco</span><button class="mp-icon" type="button" data-mp="closePreview" aria-label="Fechar prévia"><i class="bi bi-x-lg" aria-hidden="true"></i></button></div><div class="mp-preview" data-mp="preview"></div><div class="mp-preview-footer" data-mp="previewFooter"></div></dialog>`;
  const ui = Object.fromEntries([...root.querySelectorAll('[data-mp]')].map(el => [el.dataset.mp, el]));
  ui.date.min = '1000-01-01'; ui.date.max = '9998-12-31';
  ui.channel.replaceChildren(new Option('Todos os canais', ''), ...Object.entries(MARKETING_CHANNELS).map(([key, item]) => new Option(item.title, key)));
  ui.status.replaceChildren(new Option('Todas as situações', ''), ...Object.entries(STATUSES).map(([key, label]) => new Option(label, key)));
  ui.create.hidden = !canCreate;
  let selected = validPublicationDate(initialDate) ? initialDate : publicationToday();
  let view = CALENDAR_VIEWS.includes(initialView) ? initialView : 'month';
  let activeId = initialPostId || '', active = null, gallery = 0, rows = [], page = 0, hasMore = false;
  let disposed = false, loading = false, saving = false, postsController, monthController, searchTimer, returnFocus, returnPostId = '', ignoredCloseEvents = 0;
  let monthData = new Map(), serverOffset = 0, failure = '', sequence = 0, failedPage = 1;
  const events = new AbortController();
  const listen = (target, name, fn) => target.addEventListener(name, fn, { signal: events.signal });
  const now = () => Date.now() + serverOffset;
  const today = () => publicationToday(new Date(now()));
  const updateClock = data => { const value = Date.parse(data.serverNow); if (Number.isFinite(value)) serverOffset = value - Date.now(); };
  const isPeriod = () => view === 'week' || view === 'month';
  const range = () => calendarRange(selected, view);
  function filters() {
    const params = new URLSearchParams();
    if (ui.channel.value) params.set('channel', ui.channel.value);
    if (ui.status.value && view !== 'overdue') params.set('status', ui.status.value);
    if (ui.search.value.trim()) params.set('q', ui.search.value.trim());
    return params;
  }
  function context() { return { date: selected, view, channel: ui.channel.value, status: ui.status.value, search: ui.search.value.trim(), now: now() }; }
  function remember() { onLocationChange?.({ date: selected, view, post: activeId || null }); }
  function dayCount(date) { return monthData.get(date.slice(0, 7))?.days?.find(day => day.date === date); }
  function selectedCount(date) { return monthData.has(date.slice(0, 7)) ? dayCount(date)?.total || 0 : undefined; }
  function dateButton(date, mini = false) {
    const count = selectedCount(date);
    const el = button('', mini ? 'mp-mini-day' : 'mp-day', () => selectDate(date));
    el.disabled = !validPublicationDate(date); el.dataset.date = date;
    el.setAttribute('aria-pressed', String(date === selected));
    if (date === today()) el.setAttribute('aria-current', 'date');
    el.tabIndex = date === selected ? 0 : -1;
    el.classList.toggle('mp-outside', date.slice(0, 7) !== selected.slice(0, 7));
    if (!mini) el.append(node('span', 'mp-weekday', WEEKDAY.format(dateOf(date)).replace('.', '')));
    el.append(node('strong', '', String(Number(date.slice(-2)))));
    if (!mini) el.append(node('span', 'mp-day-count', count === undefined ? '—' : count ? count + (count === 1 ? ' post' : ' posts') : 'Livre'));
    if (count) el.dataset.hasPosts = 'true';
    el.setAttribute('aria-label', publicationDayLabel(date) + (count === undefined ? '' : ', ' + count + ' publicações'));
    return el;
  }
  function renderDates() {
    const focusedGrid = ui.monthGrid.contains(document.activeElement) ? ui.monthGrid : ui.days.contains(document.activeElement) ? ui.days : null;
    ui.date.value = selected;
    const month = MONTH_LABEL.format(dateOf(selected));
    ui.fullMonthLabel.textContent = ui.summaryMonth.textContent = month;
    const week = calendarRange(selected, 'week');
    ui.days.hidden = view !== 'day';
    ui.days.replaceChildren(...week.days.map(date => dateButton(date)));
    ui.monthGrid.replaceChildren(...calendarRange(selected, 'month').days.map(date => dateButton(date, true)));
    if (focusedGrid) focusedGrid.querySelector('[data-date="' + selected + '"]')?.focus({ preventScroll: true });
    const data = monthData.get(selected.slice(0, 7));
    ui.unscheduledCount.textContent = data ? String(data.unscheduledCount || 0) : '—';
    ui.stats.replaceChildren(...[
      ['total', 'Posts', 'calendar3'], ['ready', 'Prontos', 'check2-circle'],
      ['published', 'Publicados', 'check2-all'], ['overdue', 'Atrasados', 'clock-history'],
    ].map(([key, title, symbol]) => {
      const card = node('article', 'mp-stat'); card.dataset.tone = key;
      card.append(icon(symbol), node('strong', '', data ? String(data.stats?.[key] || 0) : '—'), node('span', '', title));
      return card;
    }));
    const total = data?.stats?.total || 0, published = data?.stats?.published || 0;
    ui.monthProgress.style.width = total ? Math.min(100, published / total * 100) + '%' : '0%';
    ui.progressLabel.textContent = data ? total ? published + ' de ' + total + ' posts publicados' : 'Um novo mês para planejar.' : 'Carregando o resumo…';
    root.dataset.view = view;
    for (const type of ['day', 'week', 'month', 'unscheduled', 'overdue']) ui[type + 'View'].setAttribute('aria-pressed', String(view === type));
    ui.scheduledView.setAttribute('aria-pressed', String(!['unscheduled', 'overdue'].includes(view)));
    ui.status.disabled = view === 'overdue';
    ui.previousPeriod.hidden = ui.nextPeriod.hidden = ['unscheduled', 'overdue'].includes(view);
    ui.periodEyebrow.textContent = view === 'unscheduled' ? 'CONTEÚDOS A PROGRAMAR' : view === 'overdue' ? 'PRECISAM DE ATENÇÃO' : 'SUA PROGRAMAÇÃO';
    ui.periodTitle.textContent = view === 'unscheduled' ? 'Sem horário definido' : view === 'overdue' ? 'Publicações atrasadas' : view === 'day' ? publicationDayLabel(selected) : month;
    if (view === 'week') ui.periodTitle.textContent = calendarWeekLabel(selected);
    ui.previousPeriod.setAttribute('aria-label', view === 'month' ? 'Mês anterior da programação' : view === 'week' ? 'Semana anterior' : 'Dia anterior');
    ui.nextPeriod.setAttribute('aria-label', view === 'month' ? 'Próximo mês da programação' : view === 'week' ? 'Próxima semana' : 'Próximo dia');
  }
  function postCard(item, kind = 'list') {
    const state = publicationState(item, now());
    const card = button('', kind === 'list' ? 'mp-post-card' : 'mp-event mp-event-' + kind, () => selectPost(item));
    card.dataset.postId = item.id; card.dataset.state = state.key;
    card.setAttribute('aria-pressed', String(item.id === activeId));
    card.setAttribute('aria-label', 'Ver prévia: ' + item.title + ', ' + state.label);
    const schedule = publicationDateParts(item.scheduledAt);
    const channelInfo = MARKETING_CHANNELS[item.socialChannel];
    if (kind !== 'list') {
      const top = node('span', 'mp-event-top');
      top.append(icon(channelInfo?.icons?.[0] || 'calendar-event'), node('time', '', schedule.time || 'Sem horário'));
      if (kind === 'week') top.append(node('span', 'mp-event-format', FORMATS[item.postFormat] || 'Imagem'));
      card.append(top, node('strong', 'mp-event-title', item.title));
      const footer = node('span', 'mp-event-footer');
      if (kind === 'week') {
        footer.append(node('span', 'mp-event-state', state.label));
        const owners = (item.responsiblePeople || []).filter(person => person.name);
        if (owners.length) {
          const avatars = node('span', 'mp-avatars');
          for (const person of owners.slice(0, 3)) { const avatar = node('span', '', person.name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase()); avatar.title = person.name; avatars.append(avatar); }
          footer.append(avatars);
        }
      } else footer.append(node('span', '', channelInfo?.title || 'Sem canal'));
      card.append(footer);
      return card;
    }
    const clock = node('div', 'mp-post-time', schedule.time || '—');
    clock.append(node('small', '', view === 'overdue' && schedule.date ? schedule.date.slice(8) + '/' + schedule.date.slice(5, 7) : 'Brasília'));
    const thumb = node('div', 'mp-post-thumb');
    const image = (item.attachments || []).find(file => publicationFileUrl(item, file, true));
    if (image) thumb.append(imageFor(item, image, '')); else thumb.append(icon(['reel', 'video'].includes(item.postFormat) ? 'play-circle' : item.postFormat === 'email' ? 'envelope' : 'image'));
    const content = node('div', 'mp-post-info'), metadata = node('div', 'mp-post-meta');
    metadata.append(marketingChannelBadge(item.socialChannel) || node('span', 'mp-subtle', 'Canal não definido'), node('span', '', FORMATS[item.postFormat] || 'Imagem'));
    content.append(metadata, node('h4', '', item.title));
    const footer = node('div', 'mp-post-footer'), badge = node('span', 'mp-badge', state.label); badge.dataset.state = state.key;
    footer.append(badge);
    const checklist = progressOf(item);
    if (checklist.total) footer.append(node('small', '', checklist.done + '/' + checklist.total + ' etapas'));
    const owners = (item.responsiblePeople || []).map(person => person.name).filter(Boolean);
    if (owners.length) footer.append(node('small', 'mp-post-owner', owners.join(', ')));
    content.append(footer); card.append(clock, thumb, content, icon('arrow-up-right'));
    return card;
  }
  function emptyList(date = selected) {
    const empty = node('div', 'mp-empty');
    const filtered = Boolean(ui.channel.value || ui.status.value || ui.search.value.trim());
    empty.append(icon(view === 'overdue' ? 'check2-circle' : 'calendar2-plus'),
      node('h4', '', filtered ? 'Nenhum post com estes filtros' : view === 'overdue' ? 'Tudo em dia por aqui' : view === 'unscheduled' ? 'Todos os conteúdos têm um horário' : 'Espaço para uma boa ideia'),
      node('p', '', filtered ? 'Altere os filtros para encontrar outros conteúdos.' : view === 'overdue' ? 'Os posts que passarem do horário de publicação aparecerão aqui.' : view === 'unscheduled' ? 'As tarefas sem data e hora de publicação ficam reunidas nesta lista.' : 'Planeje o próximo conteúdo. Arte, legenda e horário ficam juntos aqui.'));
    if (filtered) empty.append(button('Limpar filtros', 'mp-secondary', clearFilters));
    else if (canCreate && !['overdue', 'unscheduled'].includes(view)) empty.append(button('Criar post para este dia', 'mp-secondary', () => createPost(date)));
    return empty;
  }
  function monthBoard() {
    const board = node('div', 'mp-calendar-grid');
    board.setAttribute('aria-label', 'Calendário mensal de publicações');
    for (const label of ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']) board.append(node('div', 'mp-grid-weekday', label));
    const groups = groupCalendarPosts(rows);
    for (const date of range().days) {
      const cell = node('section', 'mp-calendar-cell'); cell.dataset.date = date;
      cell.classList.toggle('mp-outside', date.slice(0, 7) !== selected.slice(0, 7));
      cell.classList.toggle('mp-selected-date', date === selected);
      cell.classList.toggle('mp-weekend', calendarWeekday(date) > 4);
      cell.setAttribute('aria-label', publicationDayLabel(date));
      const heading = node('div', 'mp-cell-heading');
      const day = button(String(Number(date.slice(-2))), 'mp-cell-day', () => selectDate(date, { view: 'day' }));
      day.setAttribute('aria-label', 'Ver posts de ' + publicationDayLabel(date));
      if (date === today()) day.setAttribute('aria-current', 'date');
      heading.append(day);
      const items = groups.get(date) || [], count = selectedCount(date);
      if (count) heading.append(node('span', 'mp-cell-count', String(count)));
      cell.append(heading);
      const entries = node('div', 'mp-cell-events');
      for (const item of items.slice(0, 3)) entries.append(postCard(item, 'month'));
      const dots = node('span', 'mp-mobile-dots'); dots.setAttribute('aria-hidden', 'true');
      for (const item of items.slice(0, 3)) { const dot = node('i'); dot.dataset.state = publicationState(item, now()).key; dots.append(dot); }
      if (!items.length && count) { const dot = node('i'); dot.dataset.state = 'unloaded'; dots.append(dot); }
      if (count !== undefined) day.setAttribute('aria-label', 'Ver ' + count + (count === 1 ? ' post de ' : ' posts de ') + publicationDayLabel(date));
      cell.append(dots);
      const remaining = Math.max(items.length, count || 0) - Math.min(items.length, 3);
      if (remaining > 0) entries.append(button('+' + remaining + (remaining === 1 ? ' post' : ' posts'), 'mp-cell-more', () => selectDate(date, { view: 'day' })));
      if (!items.length && !count && canCreate) { const add = button('', 'mp-cell-add', () => createPost(date)); add.append(icon('plus-lg'), node('span', '', 'Planejar')); add.setAttribute('aria-label', 'Criar post para ' + publicationDayLabel(date)); entries.append(add); }
      cell.append(entries); board.append(cell);
    }
    return board;
  }
  function weekBoard() {
    const board = node('div', 'mp-week-grid'); board.setAttribute('aria-label', 'Programação da semana');
    const groups = groupCalendarPosts(rows);
    for (const date of range().days) {
      const column = node('section', 'mp-week-column');
      column.classList.toggle('mp-selected-date', date === selected);
      const header = button('', 'mp-week-heading', () => selectDate(date, { view: 'day' }));
      header.setAttribute('aria-label', 'Ver posts de ' + publicationDayLabel(date));
      if (date === today()) header.setAttribute('aria-current', 'date');
      header.append(node('span', '', WEEKDAY.format(dateOf(date)).replace('.', '')), node('strong', '', Number(date.slice(-2))));
      const count = selectedCount(date); header.append(node('small', '', count === undefined ? '—' : count + (count === 1 ? ' post' : ' posts')));
      column.append(header);
      const items = groups.get(date) || [];
      const content = node('div', 'mp-week-posts');
      for (const item of items) content.append(postCard(item, 'week'));
      if (!items.length) content.append(node('p', 'mp-week-empty', count ? 'Posts aguardando carregamento' : 'Sem publicações'));
      if (count > items.length) content.append(button('Ver todos do dia', 'mp-cell-more', () => selectDate(date, { view: 'day' })));
      if (canCreate) { const add = button('', 'mp-week-add', () => createPost(date)); add.append(icon('plus-lg'), node('span', '', 'Novo post')); add.setAttribute('aria-label', 'Criar post para ' + publicationDayLabel(date)); content.append(add); }
      column.append(content); board.append(column);
    }
    return board;
  }
  function renderUpcoming() {
    ui.upcoming.replaceChildren();
    const upcoming = rows.filter(item => !['published', 'done', 'archived'].includes(publicationState(item, now()).key) && Date.parse(item.scheduledAt) >= now()).sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)).slice(0, 3);
    for (const item of upcoming) {
      const schedule = publicationDateParts(item.scheduledAt), entry = button('', 'mp-upcoming-item', () => selectPost(item));
      entry.dataset.postId = item.id;
      const date = node('span', 'mp-upcoming-date'); date.append(node('strong', '', Number(schedule.date.slice(-2))), node('small', '', new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(dateOf(schedule.date)).replace('.', '')));
      const content = node('span', 'mp-upcoming-copy'); content.append(node('strong', '', item.title), node('small', '', schedule.time + ' · ' + (MARKETING_CHANNELS[item.socialChannel]?.title || 'Canal a definir')));
      entry.append(date, content); ui.upcoming.append(entry);
    }
    if (!upcoming.length) ui.upcoming.append(node('p', 'mp-upcoming-empty', loading ? 'Buscando a programação…' : 'Os próximos posts deste período aparecem aqui.'));
  }
  function renderList() {
    const focusedPost = ui.list.contains(document.activeElement) ? document.activeElement?.dataset?.postId : null;
    ui.result.textContent = loading && !page ? 'Carregando a programação…' : failure && !rows.length ? '' : rows.length + (rows.length === 1 ? ' post' : ' posts') + (hasMore ? ' carregados · há mais publicações neste período' : isPeriod() ? ' neste período' : '') + (view === 'unscheduled' ? ' · defina quando publicar' : '');
    ui.list.setAttribute('aria-busy', String(loading));
    ui.list.className = 'mp-post-list' + (isPeriod() ? ' mp-period-list' : '');
    ui.list.replaceChildren();
    ui.clear.hidden = !Boolean(ui.channel.value || ui.status.value || ui.search.value.trim());
    if (loading && !rows.length) {
      const skeleton = node('div', 'mp-board-skeleton'); skeleton.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < (isPeriod() ? 14 : 3); i++) skeleton.append(node('div', 'mp-skeleton'));
      ui.list.append(skeleton);
    } else if (view === 'month') ui.list.append(monthBoard());
    else if (view === 'week') ui.list.append(weekBoard());
    else if (!rows.length && !failure) ui.list.append(emptyList());
    else for (const item of rows) ui.list.append(postCard(item));
    ui.mobileAgenda.replaceChildren();
    if (view === 'month' && !loading) {
      ui.mobileAgenda.append(node('h4', '', publicationDayLabel(selected)));
      const dayRows = groupCalendarPosts(rows).get(selected) || [];
      for (const item of dayRows) ui.mobileAgenda.append(postCard(item));
      if (!dayRows.length) ui.mobileAgenda.append(node('p', 'mp-subtle', selectedCount(selected) ? 'Abra o dia para ver todas as publicações.' : 'Nenhum post para este dia.'));
      ui.mobileAgenda.append(button('Abrir agenda do dia', 'mp-secondary', () => setView('day')));
    }
    note(ui.error, failure); ui.retry.hidden = !failure;
    ui.more.hidden = !hasMore; ui.more.disabled = loading;
    ui.more.textContent = loading && page ? 'Carregando…' : 'Carregar mais posts deste período';
    renderUpcoming();
    if (focusedPost) ui.list.querySelector('[data-post-id="' + CSS.escape(focusedPost) + '"]')?.focus({ preventScroll: true });
  }
  function renderPreview({ focus = false } = {}) {
    if (!active) { ui.preview.replaceChildren(); ui.previewFooter.replaceChildren(); return; }
    const scroll = ui.preview.scrollTop;
    const focusedButton = ui.dialog.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON'
      ? { text: document.activeElement.textContent, label: document.activeElement.getAttribute('aria-label') } : null;
    const item = active, state = publicationState(item, now()), schedule = publicationDateParts(item.scheduledAt);
    ui.preview.replaceChildren();
    ui.previewFooter.replaceChildren();
    const header = node('header', 'mp-preview-heading');
    const label = node('div'); label.append(node('p', 'mp-eyebrow', 'PRÉVIA DO CONTEÚDO'), node('h3', '', 'Detalhes da publicação'));
    header.append(label, node('span', 'mp-format', FORMATS[item.postFormat] || 'Imagem'));
    ui.preview.append(header);
    const layout = node('div', 'mp-preview-layout');
    const visual = node('div', 'mp-preview-visual');
    const content = node('div', 'mp-preview-content');
    layout.append(visual, content);
    ui.preview.append(layout);
    const social = node('div', 'mp-social-preview');
    social.dataset.format = item.postFormat || 'image';
    const identity = node('div', 'mp-social-identity');
    identity.append(node('span', 'mp-brand-mark', 'M'), marketingChannelBadge(item.socialChannel) || node('strong', '', 'Canal não definido'), icon('three-dots'));
    social.append(identity);
    const pictures = (item.attachments || []).filter(file => publicationFileUrl(item, file, true));
    gallery = Math.max(0, Math.min(gallery, pictures.length - 1));
    const media = node('div', 'mp-preview-media');
    media.classList.toggle('is-empty', !pictures.length);
    if (pictures.length) media.append(imageFor(item, pictures[gallery], 'mp-art'));
    else {
      const placeholder = node('div', 'mp-art-placeholder');
      placeholder.append(icon(['reel', 'video'].includes(item.postFormat) ? 'play-circle' : item.postFormat === 'email' ? 'envelope' : 'image'),
        node('strong', '', item.postFormat === 'text' ? 'Post de texto' : 'Sua próxima publicação'),
        node('span', '', item.postFormat === 'text' ? 'Confira a legenda abaixo.' : 'Adicione a arte ou capa nos anexos da tarefa.'));
      media.append(placeholder);
    }
    if (pictures.length > 1) {
      const galleryControls = node('div', 'mp-gallery-controls');
      const previous = button('‹', 'mp-gallery-arrow', () => { gallery = (gallery + pictures.length - 1) % pictures.length; renderPreview(); });
      previous.setAttribute('aria-label', 'Imagem anterior');
      const next = button('›', 'mp-gallery-arrow', () => { gallery = (gallery + 1) % pictures.length; renderPreview(); });
      next.setAttribute('aria-label', 'Próxima imagem');
      galleryControls.append(previous, node('span', '', (gallery + 1) + ' / ' + pictures.length), next);
      media.append(galleryControls);
    }
    social.append(media);
    const description = typeof item.description === 'string' ? item.description : '';
    const captionText = typeof item.postCaption === 'string' ? item.postCaption : '';
    const normalizedText = text => text.trim().replace(/\r\n?/g, '\n');
    const showDescription = Boolean(description.trim()) && normalizedText(description) !== normalizedText(captionText);
    const caption = node('div', 'mp-caption');
    caption.append(node('strong', '', item.title), node('p', '', captionText.trim() ? captionText : showDescription
      ? 'A legenda específica do post ainda não foi preenchida. Consulte o conteúdo na descrição da tarefa abaixo.'
      : 'A legenda desta publicação ainda não foi preenchida.'));
    if (captionText.trim()) caption.append(button('Copiar legenda', 'mp-copy-caption', () => copyCaption(captionText, item.id)));
    social.append(caption);
    visual.append(social);
    const hint = node('p', 'mp-preview-hint', ['reel', 'video'].includes(item.postFormat)
      ? 'Prévia da capa e da legenda. O vídeo pode ser acessado pelo link do post.'
      : 'Prévia dos anexos e da legenda. A aparência final varia conforme o canal.');
    visual.append(hint);
    const title = node('h4', 'mp-preview-title', item.title); title.tabIndex = -1;
    const badges = node('div', 'mp-preview-badges');
    const badge = node('span', 'mp-badge', state.label); badge.dataset.state = state.key;
    badges.append(badge);
    if (item.campaign) badges.append(node('span', 'mp-campaign', item.campaign));
    content.append(title, badges);
    const metadata = node('dl', 'mp-details');
    const add = (name, value) => { metadata.append(node('dt', '', name), node('dd', '', value)); };
    add('Publicação', schedule.date ? publicationDayLabel(schedule.date, { short: true }) + ' às ' + schedule.time + ' · Brasília' : 'Data e hora a definir');
    add('Responsáveis', (item.responsiblePeople || []).map(person => person.name).join(', ') || 'Não definidos');
    if (item.dueAt) add('Prazo da tarefa', publicationDayLabel(item.dueAt, { short: true }));
    content.append(metadata);
    if (showDescription) {
      const details = node('section', 'mp-description');
      details.append(node('h4', '', 'Descrição da tarefa'), node('p', '', description));
      content.append(details);
    }
    const checklist = progressOf(item);
    if (checklist.total) {
      const review = node('section', 'mp-checklist');
      review.append(node('h4', '', 'Checklist de preparação · ' + checklist.done + '/' + checklist.total));
      const bar = node('progress'); bar.max = checklist.total; bar.value = checklist.done;
      bar.setAttribute('aria-label', checklist.done + ' de ' + checklist.total + ' etapas concluídas');
      review.append(bar);
      const list = node('ul');
      for (const entry of item.checklist) { const row = node('li'); row.append(icon(entry.done ? 'check2-circle' : 'circle'), node('span', '', entry.title)); row.classList.toggle('is-done', entry.done); list.append(row); }
      review.append(list); content.append(review);
    }
    if (item.attachments?.length) {
      const files = node('details', 'mp-files'); files.append(node('summary', '', 'Arquivos do post · ' + item.attachments.length));
      for (const file of item.attachments) {
        const href = publicationFileUrl(item, file);
        if (!href) continue;
        const link = node('a', '', file.name); link.href = href; link.setAttribute('download', file.name);
        link.append(icon('download')); files.append(link);
      }
      content.append(files);
    }
    const postUrl = externalUrl(item.referenceUrl);
    if (postUrl) { const link = node('a', 'mp-post-link', 'Abrir link do post ↗'); link.href = postUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; content.append(link); }
    const feedback = node('p', 'mp-feedback'); feedback.dataset.previewFeedback = ''; feedback.setAttribute('role', 'status'); feedback.hidden = true;
    const error = node('p', 'mp-error'); error.dataset.previewError = ''; error.setAttribute('role', 'alert'); error.hidden = true;
    ui.previewFooter.append(feedback, error);
    const actions = node('div', 'mp-preview-actions');
    const task = button(canUpdate ? 'Editar / abrir tarefa' : 'Abrir tarefa', 'mp-secondary', () => { closePreview(); onOpenTask?.(item.id); });
    actions.append(task);
    if (canUpdate && !['done', 'archived'].includes(item.status)) {
      const next = item.publicationStatus === 'published' ? 'ready' : item.publicationStatus === 'ready' ? 'published' : 'ready';
      const action = button(next === 'published' ? 'Marcar como publicado' : next === 'ready' && item.publicationStatus === 'published' ? 'Reabrir publicação' : 'Marcar como pronto',
        next === 'published' ? 'mp-primary' : 'mp-secondary', () => updatePublication(item, next));
      action.disabled = saving;
      actions.append(action);
    }
    ui.previewFooter.append(actions, node('p', 'mp-manual-note', 'O agendamento organiza a equipe. A publicação no canal é feita por você.'));
    ui.preview.scrollTop = scroll;
    if (focus) title.focus({ preventScroll: true });
    else if (focusedButton) [...ui.dialog.querySelectorAll('button')].find(el =>
      el.textContent === focusedButton.text && el.getAttribute('aria-label') === focusedButton.label)?.focus({ preventScroll: true });
  }
  async function copyCaption(text, itemId) {
    try { await navigator.clipboard.writeText(text); if (!disposed && activeId === itemId) note(ui.previewFooter.querySelector('[data-preview-feedback]'), 'Legenda copiada.'); }
    catch {
      if (disposed || activeId !== itemId) return;
      const fallback = node('textarea', 'mp-copy-fallback', text); fallback.readOnly = true; fallback.setAttribute('aria-label', 'Legenda para copiar');
      ui.preview.append(fallback); fallback.focus(); fallback.select();
      note(ui.previewFooter.querySelector('[data-preview-feedback]'), 'Selecione e copie a legenda acima.');
    }
  }
  function showPreview({ focus = false } = {}) {
    if (!active || disposed) return;
    renderPreview({ focus });
    if (!ui.dialog.open) ui.dialog.showModal();
  }
  function closePreview() {
    const wasOpen = ui.dialog.open;
    if (wasOpen) { ignoredCloseEvents++; ui.dialog.close(); }
    active = null; activeId = ''; initialPostId = null; gallery = 0;
    remember();
    if (!disposed) renderList();
    if (wasOpen && !disposed) restorePreviewFocus();
  }
  function restorePreviewFocus() {
    const replacement = returnPostId ? [...root.querySelectorAll('[data-post-id="' + CSS.escape(returnPostId) + '"]')].find(element => element.getClientRects().length > 0) : null;
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    else if (replacement) replacement.focus({ preventScroll: true });
    else ui[view + 'View']?.focus({ preventScroll: true });
    returnFocus = null; returnPostId = '';
  }
  function selectPost(item) {
    returnFocus = document.activeElement;
    returnPostId = item.id;
    active = item; activeId = item.id; initialPostId = null; gallery = 0;
    remember(); renderList(); showPreview(); ui.preview.scrollTop = 0;
  }
  async function updatePublication(item, status) {
    if (!canUpdate || saving || disposed) return;
    saving = true; renderPreview();
    try {
      const response = await request('/work-items/' + encodeURIComponent(item.id), { method: 'PATCH', body: { publicationStatus: status, expectedUpdatedAt: item.updatedAt }, signal: events.signal });
      if (disposed) return;
      if (activeId === item.id) active = response.item;
      note(ui.feedback, status === 'published' ? 'Publicação marcada como publicada.' : 'Situação da publicação atualizada.');
      document.dispatchEvent(new CustomEvent('marketing:publication-changed'));
    } catch (error) {
      if (disposed) return;
      if (error.status === 401 || error.status === 403) { closePreview(); onAuthError?.(error); }
      note(activeId === item.id ? ui.previewFooter.querySelector('[data-preview-error]') : ui.feedback, error.message || 'Não foi possível atualizar a publicação.');
      if (error.status === 409) {
        note(ui.feedback, 'Este conteúdo foi alterado por outra pessoa. A programação foi atualizada; confira antes de tentar novamente.');
        void refresh({ quiet: true });
      }
    } finally { saving = false; if (!disposed) ui.dialog.querySelectorAll('button').forEach(el => { el.disabled = false; }); }
  }
  async function loadMonths({ quiet = false } = {}) {
    monthController?.abort();
    const controller = new AbortController(); monthController = controller;
    if (!quiet) monthData = new Map();
    note(ui.monthError); if (!quiet) renderDates();
    const periods = [calendarRange(selected, 'week'), calendarRange(selected, 'month')];
    const months = [...new Set([selected.slice(0, 7), ...periods.flatMap(period => [period.from.slice(0, 7), period.to.slice(0, 7)])])].filter(month => validPublicationDate(month + '-01'));
    const results = await Promise.allSettled(months.map(async month => {
      const params = filters(); params.set('month', month);
      const data = await request('/marketing/calendar?' + params, { signal: controller.signal });
      if (data.month !== month || !Array.isArray(data.days)) throw new Error('Resposta inválida do calendário.');
      return [month, data];
    }));
    if (disposed || controller.signal.aborted || monthController !== controller) return;
    for (const result of results) {
      if (result.status === 'fulfilled') { monthData.set(...result.value); updateClock(result.value[1]); }
      else if (result.reason?.status === 401 || result.reason?.status === 403) { closePreview(); onAuthError?.(result.reason); return; }
    }
    if (results.some(result => result.status === 'rejected')) note(ui.monthError, 'Os indicadores não foram atualizados. Use Atualizar para tentar novamente.');
    renderDates(); renderList();
  }
  async function loadPosts(nextPage = 1, { quiet = false } = {}) {
    if (nextPage > 1 && loading) return;
    postsController?.abort();
    const controller = new AbortController(); postsController = controller;
    const token = ++sequence, selectedId = activeId, previousLength = rows.length;
    const focusMore = nextPage > 1 && [ui.more, ui.retry].includes(document.activeElement);
    if (nextPage === 1 && !quiet) { rows = []; page = 0; hasMore = false; }
    loading = true; failure = ''; renderList();
    const params = filters(); params.set('page', String(nextPage));
    if (isPeriod()) { const period = range(); params.set('view', 'range'); params.set('from', period.from); params.set('to', period.to); }
    else if (view === 'day') params.set('date', selected); else params.set('view', view);
    try {
      const data = await request('/marketing/calendar?' + params, { signal: controller.signal });
      if (disposed || controller.signal.aborted || token !== sequence) return;
      if (!Array.isArray(data.items) || Number(data.page) !== nextPage) throw new Error('Resposta inválida da programação.');
      updateClock(data);
      rows = [...new Map([...(nextPage === 1 ? [] : rows), ...data.items].map(item => [item.id, item])).values()];
      page = nextPage; hasMore = data.hasMore === true;
      if (selectedId && activeId === selectedId) {
        const listed = rows.find(item => item.id === selectedId);
        if (listed) active = listed;
        else {
          try {
            const detail = await request('/work-items/' + encodeURIComponent(selectedId), { signal: controller.signal });
            if (disposed || controller.signal.aborted || token !== sequence || activeId !== selectedId) return;
            if (calendarPostInView(detail.item, context())) active = detail.item;
            else closePreview();
          } catch (error) {
            if (disposed || controller.signal.aborted || token !== sequence) return;
            if ([401, 403, 404].includes(error.status)) { closePreview(); if (error.status !== 404) onAuthError?.(error); }
            else note(ui.feedback, 'A prévia não pôde ser atualizada. Tente atualizar o calendário.');
          }
        }
        if (initialPostId && active) showPreview();
      }
      initialPostId = null;
      ui.syncStatus.textContent = 'Atualizado às ' + publicationDateParts(new Date(now())).time;
    } catch (error) {
      if (disposed || controller.signal.aborted || token !== sequence) return;
      failure = error.message || 'Não foi possível carregar as publicações.'; failedPage = nextPage;
      if (error.status === 401 || error.status === 403) { closePreview(); onAuthError?.(error); }
    } finally {
      if (!disposed && !controller.signal.aborted && token === sequence) {
        loading = false; renderDates(); renderList();
        if (active && ui.dialog.open) renderPreview();
        if (focusMore && rows.length > previousLength) ui.list.querySelector('[data-post-id="' + CSS.escape(rows[previousLength].id) + '"]')?.focus({ preventScroll: true });
      }
    }
  }
  function createPost(date) { closePreview(); onCreate?.(date); }
  function selectDate(date, options = {}) {
    if (!validPublicationDate(date) || disposed) return;
    selected = date;
    if (options.view) view = options.view;
    else if (['unscheduled', 'overdue'].includes(view)) view = 'day';
    closePreview(); remember(); void refresh();
  }
  function setView(next) { if (!CALENDAR_VIEWS.includes(next)) return; view = next; closePreview(); remember(); void refresh(); }
  function movePeriod(amount) { selectDate(view === 'month' ? shiftPublicationMonth(selected, amount) : shiftPublicationDay(selected, amount * (view === 'week' ? 7 : 1))); }
  function clearFilters() { ui.channel.value = ui.status.value = ui.search.value = ''; closePreview(); void refresh(); }
  function refresh(options = {}) { if (disposed) return Promise.resolve(); return Promise.allSettled([loadMonths(options), loadPosts(1, options)]); }
  listen(ui.create, 'click', () => createPost(selected));
  listen(ui.refresh, 'click', () => void refresh({ quiet: true }));
  listen(ui.retry, 'click', () => void loadPosts(failedPage));
  listen(ui.more, 'click', () => void loadPosts(page + 1));
  listen(ui.clear, 'click', clearFilters);
  listen(ui.date, 'change', () => { if (validPublicationDate(ui.date.value)) selectDate(ui.date.value); });
  listen(ui.today, 'click', () => selectDate(today()));
  listen(ui.previousPeriod, 'click', () => movePeriod(-1));
  listen(ui.nextPeriod, 'click', () => movePeriod(1));
  listen(ui.previousMonth, 'click', () => selectDate(shiftPublicationMonth(selected, -1)));
  listen(ui.nextMonth, 'click', () => selectDate(shiftPublicationMonth(selected, 1)));
  listen(ui.scheduledView, 'click', () => setView(compact ? 'day' : 'month'));
  for (const type of ['day', 'week', 'month', 'unscheduled', 'overdue']) listen(ui[type + 'View'], 'click', () => setView(type));
  for (const grid of [ui.days, ui.monthGrid]) listen(grid, 'keydown', event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!event.target.dataset.date) return;
    if (Object.hasOwn(offsets, event.key)) { event.preventDefault(); selectDate(shiftPublicationDay(selected, offsets[event.key])); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); selectDate(shiftPublicationDay(selected, (event.key === 'End' ? 6 : 0) - dayOfWeek(selected))); }
  });
  for (const el of [ui.channel, ui.status]) listen(el, 'change', () => { closePreview(); void refresh(); });
  listen(ui.search, 'input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { closePreview(); void refresh(); }, 300); });
  listen(ui.closePreview, 'click', closePreview);
  listen(ui.dialog, 'click', event => { if (event.target === ui.dialog) closePreview(); });
  listen(ui.dialog, 'close', () => {
    if (ignoredCloseEvents) { ignoredCloseEvents--; return; }
    if (disposed || ui.dialog.open) return;
    active = null; activeId = ''; initialPostId = null; remember(); renderList();
    restorePreviewFocus();
  });
  listen(document, 'marketing:publication-changed', () => void refresh({ quiet: true }));
  listen(document, 'visibilitychange', () => { if (!document.hidden) void refresh({ quiet: true }); });
  const poll = setInterval(() => {
    if (document.hidden || loading || saving || ui.dialog.contains(document.activeElement)) return;
    if (page <= 1) void refresh({ quiet: true });
    else { renderList(); void loadMonths({ quiet: true }); }
  }, 60_000);
  void refresh();
  return {
    refresh,
    select({ date, post, view: nextView } = {}) {
      if (validPublicationDate(date)) selected = date;
      view = CALENDAR_VIEWS.includes(nextView) ? nextView : 'day';
      if (ui.dialog.open) { ignoredCloseEvents++; ui.dialog.close(); }
      active = null; activeId = initialPostId = post || ''; gallery = 0; void refresh();
    },
    close() {
      disposed = true; clearTimeout(searchTimer); clearInterval(poll); events.abort(); postsController?.abort(); monthController?.abort();
      if (ui.dialog.open) ui.dialog.close();
      root.replaceChildren();
    },
  };
}

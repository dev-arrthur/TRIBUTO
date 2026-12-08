import { MARKETING_CHANNELS, marketingChannelBadge } from './marketing-tasks.js';
import { publicationDateParts, publicationToday, publicationDayLabel, publicationState,
  shiftPublicationDay, shiftPublicationMonth, validPublicationDate } from './marketing-publication-time.js';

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
  initialDate, initialView = 'day', initialPostId, onLocationChange,
} = {}) {
  root.classList.add('mp-calendar');
  root.innerHTML = `
    <header class="mp-heading">
      <div><p class="mp-eyebrow">MARKETING · PLANEJAMENTO</p><h2>Calendário de postagens</h2>
        <p>O conteúdo certo. No dia certo. Tudo pronto para publicar.</p></div>
      <div class="mp-heading-actions"><button class="mp-icon" type="button" data-mp="refresh" aria-label="Atualizar calendário" title="Atualizar calendário"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i></button>
        <button class="mp-primary" type="button" data-mp="create"><span aria-hidden="true">+</span> Novo post</button></div>
    </header>
    <section class="mp-dates" aria-label="Escolher o dia da publicação">
      <div class="mp-date-toolbar"><div class="mp-date-title"><span class="mp-eyebrow">SUA PROGRAMAÇÃO</span>
        <button type="button" class="mp-month-trigger" data-mp="toggleMonth" aria-expanded="false"><span data-mp="monthLabel"></span><i class="bi bi-chevron-down" aria-hidden="true"></i></button></div>
        <div class="mp-date-actions"><label class="mp-date-input"><span class="sr-only">Ir para uma data</span><input type="date" data-mp="date" aria-label="Ir para uma data"></label>
          <button type="button" class="mp-secondary" data-mp="today">Hoje</button>
          <button type="button" class="mp-icon" data-mp="previousWeek" aria-label="Semana anterior">‹</button>
          <button type="button" class="mp-icon" data-mp="nextWeek" aria-label="Próxima semana">›</button></div></div>
      <div class="mp-day-rail" data-mp="days" role="group" aria-label="Dias da semana"></div>
      <div class="mp-month-panel" data-mp="monthPanel" hidden>
        <div class="mp-month-nav"><button type="button" class="mp-icon" data-mp="previousMonth" aria-label="Mês anterior">‹</button><strong data-mp="fullMonthLabel"></strong><button type="button" class="mp-icon" data-mp="nextMonth" aria-label="Próximo mês">›</button></div>
        <div class="mp-month-week" aria-hidden="true"><span>Seg</span><span>Ter</span><span>Qua</span><span>Qui</span><span>Sex</span><span>Sáb</span><span>Dom</span></div>
        <div class="mp-month-grid" data-mp="monthGrid" role="group" aria-label="Dias do mês"></div>
        <p class="mp-subtle">Os números mostram os posts que correspondem aos filtros abaixo.</p>
      </div>
      <p class="mp-error" data-mp="monthError" role="alert" hidden></p>
    </section>
    <div class="mp-stats" data-mp="stats" aria-label="Resumo do mês"></div>
    <section class="mp-workspace">
      <div class="mp-agenda">
        <div class="mp-view-tabs" role="group" aria-label="Visualização de publicações">
          <button type="button" data-mp="dayView" aria-pressed="true">Por dia</button>
          <button type="button" data-mp="unscheduledView" aria-pressed="false">Sem horário <span data-mp="unscheduledCount"></span></button>
          <button type="button" data-mp="overdueView" aria-pressed="false">Atrasados</button>
        </div>
        <div class="mp-filters">
          <label class="mp-search"><i class="bi bi-search" aria-hidden="true"></i><input type="search" data-mp="search" maxlength="120" placeholder="Buscar conteúdo ou campanha" aria-label="Buscar conteúdo ou campanha"></label>
          <label><span class="sr-only">Filtrar por canal</span><select data-mp="channel" aria-label="Filtrar por canal"></select></label>
          <label><span class="sr-only">Filtrar por situação</span><select data-mp="status" aria-label="Filtrar por situação"></select></label>
        </div>
        <div class="mp-agenda-heading"><div><h3 data-mp="dayTitle"></h3><p data-mp="result" role="status"></p></div>
          <span class="mp-zone"><i class="bi bi-clock" aria-hidden="true"></i> Brasília</span></div>
        <p class="mp-feedback" data-mp="feedback" role="status" hidden></p>
        <p class="mp-error" data-mp="error" role="alert" hidden></p>
        <button type="button" class="mp-secondary" data-mp="retry" hidden>Tentar novamente</button>
        <div class="mp-post-list" data-mp="list" aria-label="Publicações"></div>
        <button type="button" class="mp-secondary mp-more" data-mp="more" hidden>Carregar mais posts</button>
      </div>
      <aside class="mp-preview" data-mp="preview" aria-label="Prévia da publicação"></aside>
    </section>`;
  const ui = Object.fromEntries([...root.querySelectorAll('[data-mp]')].map(el => [el.dataset.mp, el]));
  ui.monthPanel.id = 'marketingMonth-' + Math.random().toString(36).slice(2, 9);
  ui.toggleMonth.setAttribute('aria-controls', ui.monthPanel.id);
  ui.date.min = '1000-01-01'; ui.date.max = '9998-12-31';
  ui.channel.replaceChildren(new Option('Todos os canais', ''), ...Object.entries(MARKETING_CHANNELS).map(([key, item]) => new Option(item.title, key)));
  ui.status.replaceChildren(new Option('Todas as situações', ''), ...Object.entries(STATUSES).map(([key, label]) => new Option(label, key)));
  ui.create.hidden = !canCreate;
  let selected = validPublicationDate(initialDate) ? initialDate : publicationToday();
  let view = ['unscheduled', 'overdue'].includes(initialView) ? initialView : 'day';
  let activeId = initialPostId || '', active = null, gallery = 0, rows = [], page = 0, hasMore = false;
  let disposed = false, loading = false, saving = false, dayController, monthController, detailController, searchTimer;
  let monthData = new Map(), serverOffset = 0, failure = '', sequence = 0;
  const events = new AbortController();
  const listen = (target, name, fn) => target.addEventListener(name, fn, { signal: events.signal });
  const now = () => Date.now() + serverOffset;
  const updateClock = data => { const value = Date.parse(data.serverNow); if (Number.isFinite(value)) serverOffset = value - Date.now(); };
  function filters() {
    const params = new URLSearchParams();
    if (ui.channel.value) params.set('channel', ui.channel.value);
    if (ui.status.value && view !== 'overdue') params.set('status', ui.status.value);
    if (ui.search.value.trim()) params.set('q', ui.search.value.trim());
    return params;
  }
  function remember() { onLocationChange?.({ date: selected, view, post: activeId || null }); }
  function dayCount(date) { return monthData.get(date.slice(0, 7))?.days?.find(day => day.date === date); }
  function calendarButton(date, monthly = false) {
    const count = monthData.has(date.slice(0, 7)) ? dayCount(date)?.total || 0 : undefined;
    const el = button('', monthly ? 'mp-month-day' : 'mp-day', () => selectDate(date));
    el.disabled = !validPublicationDate(date);
    el.dataset.date = date;
    el.setAttribute('aria-pressed', String(date === selected));
    if (date === publicationToday()) el.setAttribute('aria-current', 'date');
    el.tabIndex = date === selected ? 0 : -1;
    el.classList.toggle('mp-outside', date.slice(0, 7) !== selected.slice(0, 7));
    if (!monthly) el.append(node('span', 'mp-weekday', WEEKDAY.format(dateOf(date)).replace('.', '')));
    el.append(node('strong', '', String(Number(date.slice(-2)))));
    const countLabel = count === undefined ? '—' : count ? count + (count === 1 ? ' post' : ' posts') : monthly ? '' : 'Livre';
    el.append(node('span', 'mp-day-count', countLabel));
    if (count) el.dataset.hasPosts = 'true';
    el.setAttribute('aria-label', publicationDayLabel(date) + (count === undefined ? '' : ', ' + count + ' publicações'));
    return el;
  }
  function renderDates() {
    const focusDay = document.activeElement?.dataset?.date;
    const focusedGrid = ui.monthGrid.contains(document.activeElement) ? ui.monthGrid : ui.days.contains(document.activeElement) ? ui.days : null;
    ui.date.value = selected;
    const label = MONTH_LABEL.format(dateOf(selected));
    ui.monthLabel.textContent = ui.fullMonthLabel.textContent = label;
    const start = shiftPublicationDay(selected, -dayOfWeek(selected));
    ui.days.replaceChildren(...Array.from({ length: 7 }, (_, i) => calendarButton(shiftPublicationDay(start, i))));
    const first = selected.slice(0, 7) + '-01';
    const monthStart = shiftPublicationDay(first, -dayOfWeek(first));
    ui.monthGrid.replaceChildren(...Array.from({ length: 42 }, (_, i) => calendarButton(shiftPublicationDay(monthStart, i), true)));
    if (focusedGrid && focusDay) focusedGrid.querySelector('[data-date="' + selected + '"]')?.focus({ preventScroll: true });
    const data = monthData.get(selected.slice(0, 7));
    ui.unscheduledCount.textContent = data?.unscheduledCount ? String(data.unscheduledCount) : '';
    ui.stats.replaceChildren(...[
      ['total', 'Posts no mês', 'calendar3'], ['ready', 'Prontos no mês', 'check2-circle'],
      ['published', 'Publicados no mês', 'check2'], ['overdue', 'Atrasados no mês', 'clock'],
    ].map(([key, title, symbol]) => {
      const card = node('article', 'mp-stat');
      card.dataset.tone = key;
      const labels = node('div');
      labels.append(node('span', '', title), node('strong', '', data ? String(data.stats?.[key] || 0) : '—'));
      card.append(icon(symbol), labels);
      return card;
    }));
  }
  function renderList() {
    const focusedPost = ui.list.contains(document.activeElement) ? document.activeElement?.dataset?.postId : null;
    ui.dayView.setAttribute('aria-pressed', String(view === 'day'));
    ui.unscheduledView.setAttribute('aria-pressed', String(view === 'unscheduled'));
    ui.overdueView.setAttribute('aria-pressed', String(view === 'overdue'));
    ui.status.disabled = view === 'overdue';
    ui.dayTitle.textContent = view === 'unscheduled' ? 'Conteúdos sem horário'
      : view === 'overdue' ? 'Publicações atrasadas' : publicationDayLabel(selected);
    ui.result.textContent = loading && !page ? 'Carregando a programação…' : failure && !rows.length ? ''
      : rows.length + (rows.length === 1 ? ' conteúdo' : ' conteúdos') + (hasMore ? ' carregados · há mais posts' : '')
        + (view === 'unscheduled' ? ' · defina quando publicar' : '');
    ui.list.setAttribute('aria-busy', String(loading));
    ui.list.replaceChildren();
    if (loading && !rows.length) {
      for (let i = 0; i < 3; i++) { const skeleton = node('div', 'mp-skeleton'); skeleton.setAttribute('aria-hidden', 'true'); ui.list.append(skeleton); }
    } else if (!rows.length && !failure) {
      const empty = node('div', 'mp-empty');
      const filtered = Boolean(ui.channel.value || ui.status.value || ui.search.value);
      empty.append(icon(view === 'overdue' ? 'check2-circle' : 'calendar3'),
        node('h4', '', filtered ? 'Nenhum post com estes filtros' : view === 'overdue' ? 'Tudo em dia por aqui' : view === 'unscheduled' ? 'Nenhum conteúdo sem horário' : 'Um dia cheio de possibilidades'),
        node('p', '', filtered ? 'Altere os filtros para encontrar outros conteúdos.'
          : view === 'day' ? 'Planeje uma publicação para esta data. A arte, a legenda e o horário ficam juntos aqui.'
            : view === 'overdue' ? 'Os posts pendentes que passarem do horário aparecerão aqui.' : 'As tarefas sem data e hora de publicação aparecem nesta lista.'));
      if (filtered) empty.append(button('Limpar filtros', 'mp-secondary', clearFilters));
      else if (canCreate && view === 'day') empty.append(button('Criar post para este dia', 'mp-primary', () => onCreate?.(selected)));
      ui.list.append(empty);
    } else for (const item of rows) {
      const status = publicationState(item, now());
      const card = button('', 'mp-post-card', () => selectPost(item));
      card.dataset.postId = item.id;
      card.setAttribute('aria-pressed', String(item.id === activeId));
      card.setAttribute('aria-label', 'Ver prévia: ' + item.title);
      const schedule = publicationDateParts(item.scheduledAt);
      const clock = node('div', 'mp-post-time', schedule.time || '—');
      clock.append(node('small', '', view === 'overdue' && schedule.date ? schedule.date.slice(8) + '/' + schedule.date.slice(5, 7) : 'Brasília'));
      const thumb = node('div', 'mp-post-thumb');
      const image = (item.attachments || []).find(file => publicationFileUrl(item, file, true));
      if (image) thumb.append(imageFor(item, image, ''));
      else thumb.append(icon(['reel', 'video'].includes(item.postFormat) ? 'play-circle' : item.postFormat === 'email' ? 'envelope' : 'image'));
      const content = node('div', 'mp-post-info');
      const metadata = node('div', 'mp-post-meta');
      const channel = marketingChannelBadge(item.socialChannel);
      metadata.append(channel || node('span', 'mp-subtle', 'Canal não definido'), node('span', '', FORMATS[item.postFormat] || 'Imagem'));
      content.append(metadata, node('h4', '', item.title));
      const footer = node('div', 'mp-post-footer');
      const badge = node('span', 'mp-badge', status.label); badge.dataset.state = status.key;
      const checklist = progressOf(item);
      footer.append(badge);
      if (checklist.total) footer.append(node('small', '', checklist.done + '/' + checklist.total + ' etapas'));
      const owners = (item.responsiblePeople || []).map(person => person.name).filter(Boolean);
      if (owners.length) footer.append(node('small', 'mp-post-owner', owners.join(', ')));
      content.append(footer);
      card.append(clock, thumb, content, icon('chevron-right'));
      ui.list.append(card);
    }
    note(ui.error, failure); ui.retry.hidden = !failure;
    ui.more.hidden = !hasMore; ui.more.disabled = loading;
    ui.more.textContent = loading && page ? 'Carregando…' : 'Carregar mais posts';
    if (focusedPost) ui.list.querySelector('[data-post-id="' + CSS.escape(focusedPost) + '"]')?.focus({ preventScroll: true });
  }
  function emptyPreview() {
    ui.preview.replaceChildren();
    const empty = node('div', 'mp-preview-empty');
    empty.append(icon('image'), node('h3', '', 'Seu conteúdo, em foco'),
      node('p', '', 'Selecione um post para conferir a arte, a legenda e os detalhes antes de publicar.'));
    ui.preview.append(empty);
  }
  function renderPreview({ focus = false } = {}) {
    if (!active) { emptyPreview(); return; }
    const scroll = ui.preview.scrollTop;
    const focusedButton = ui.preview.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON'
      ? { text: document.activeElement.textContent, label: document.activeElement.getAttribute('aria-label') } : null;
    const item = active, state = publicationState(item, now()), schedule = publicationDateParts(item.scheduledAt);
    ui.preview.replaceChildren();
    const header = node('header', 'mp-preview-heading');
    const label = node('div'); label.append(node('p', 'mp-eyebrow', 'PRÉVIA DO CONTEÚDO'), node('h3', '', 'Tudo pronto para ir ao ar?'));
    header.append(label, node('span', 'mp-format', FORMATS[item.postFormat] || 'Imagem'));
    ui.preview.append(header);
    const social = node('div', 'mp-social-preview');
    social.dataset.format = item.postFormat || 'image';
    const identity = node('div', 'mp-social-identity');
    identity.append(node('span', 'mp-brand-mark', 'M'), marketingChannelBadge(item.socialChannel) || node('strong', '', 'Canal não definido'), icon('three-dots'));
    social.append(identity);
    const pictures = (item.attachments || []).filter(file => publicationFileUrl(item, file, true));
    gallery = Math.max(0, Math.min(gallery, pictures.length - 1));
    const media = node('div', 'mp-preview-media');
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
    const caption = node('div', 'mp-caption');
    caption.append(node('strong', '', item.title), node('p', '', item.postCaption || 'A legenda desta publicação ainda não foi preenchida.'));
    if (item.postCaption) caption.append(button('Copiar legenda', 'mp-copy-caption', () => copyCaption(item.postCaption, item.id)));
    social.append(caption);
    ui.preview.append(social);
    const hint = node('p', 'mp-preview-hint', ['reel', 'video'].includes(item.postFormat)
      ? 'Prévia da capa e da legenda. O vídeo pode ser acessado pelo link do post.'
      : 'Prévia dos anexos e da legenda. A aparência final varia conforme o canal.');
    ui.preview.append(hint);
    const title = node('h4', 'mp-preview-title', item.title); title.tabIndex = -1;
    const badges = node('div', 'mp-preview-badges');
    const badge = node('span', 'mp-badge', state.label); badge.dataset.state = state.key;
    badges.append(badge);
    if (item.campaign) badges.append(node('span', 'mp-campaign', item.campaign));
    ui.preview.append(title, badges);
    const metadata = node('dl', 'mp-details');
    const add = (name, value) => { metadata.append(node('dt', '', name), node('dd', '', value)); };
    add('Publicação', schedule.date ? publicationDayLabel(schedule.date, { short: true }) + ' às ' + schedule.time + ' · Brasília' : 'Data e hora a definir');
    add('Responsáveis', (item.responsiblePeople || []).map(person => person.name).join(', ') || 'Não definidos');
    if (item.dueAt) add('Prazo da tarefa', publicationDayLabel(item.dueAt, { short: true }));
    ui.preview.append(metadata);
    const checklist = progressOf(item);
    if (checklist.total) {
      const review = node('section', 'mp-checklist');
      review.append(node('h4', '', 'Checklist de preparação · ' + checklist.done + '/' + checklist.total));
      const bar = node('progress'); bar.max = checklist.total; bar.value = checklist.done;
      bar.setAttribute('aria-label', checklist.done + ' de ' + checklist.total + ' etapas concluídas');
      review.append(bar);
      const list = node('ul');
      for (const entry of item.checklist) { const row = node('li'); row.append(icon(entry.done ? 'check2-circle' : 'circle'), node('span', '', entry.title)); row.classList.toggle('is-done', entry.done); list.append(row); }
      review.append(list); ui.preview.append(review);
    }
    if (item.attachments?.length) {
      const files = node('details', 'mp-files'); files.append(node('summary', '', 'Arquivos do post · ' + item.attachments.length));
      for (const file of item.attachments) {
        const href = publicationFileUrl(item, file);
        if (!href) continue;
        const link = node('a', '', file.name); link.href = href; link.setAttribute('download', file.name);
        link.append(icon('download')); files.append(link);
      }
      ui.preview.append(files);
    }
    const postUrl = externalUrl(item.referenceUrl);
    if (postUrl) { const link = node('a', 'mp-post-link', 'Abrir link do post ↗'); link.href = postUrl; link.target = '_blank'; link.rel = 'noopener noreferrer'; ui.preview.append(link); }
    const feedback = node('p', 'mp-feedback'); feedback.dataset.previewFeedback = ''; feedback.setAttribute('role', 'status'); feedback.hidden = true;
    const error = node('p', 'mp-error'); error.dataset.previewError = ''; error.setAttribute('role', 'alert'); error.hidden = true;
    ui.preview.append(feedback, error);
    const actions = node('div', 'mp-preview-actions');
    const task = button(canUpdate ? 'Editar / abrir tarefa' : 'Abrir tarefa', 'mp-secondary', () => onOpenTask?.(item.id));
    actions.append(task);
    if (canUpdate && !['done', 'archived'].includes(item.status)) {
      const next = item.publicationStatus === 'published' ? 'ready' : item.publicationStatus === 'ready' ? 'published' : 'ready';
      const action = button(next === 'published' ? 'Marcar como publicado' : next === 'ready' && item.publicationStatus === 'published' ? 'Reabrir publicação' : 'Marcar como pronto',
        next === 'published' ? 'mp-primary' : 'mp-secondary', () => updatePublication(item, next));
      action.disabled = saving;
      actions.append(action);
    }
    ui.preview.append(actions, node('p', 'mp-manual-note', 'O agendamento organiza a equipe. A publicação no canal é feita por você.'));
    ui.preview.scrollTop = scroll;
    if (focus) title.focus({ preventScroll: true });
    else if (focusedButton) [...ui.preview.querySelectorAll('button')].find(el =>
      el.textContent === focusedButton.text && el.getAttribute('aria-label') === focusedButton.label)?.focus({ preventScroll: true });
  }
  async function copyCaption(text, itemId) {
    try { await navigator.clipboard.writeText(text); if (!disposed && activeId === itemId) note(ui.preview.querySelector('[data-preview-feedback]'), 'Legenda copiada.'); }
    catch {
      if (disposed || activeId !== itemId) return;
      const fallback = node('textarea', 'mp-copy-fallback', text); fallback.readOnly = true; fallback.setAttribute('aria-label', 'Legenda para copiar');
      ui.preview.append(fallback); fallback.focus(); fallback.select();
      note(ui.preview.querySelector('[data-preview-feedback]'), 'Selecione e copie a legenda acima.');
    }
  }
  function selectPost(item) {
    active = item; activeId = item.id; gallery = 0; remember(); renderList(); renderPreview();
    ui.preview.scrollTop = 0;
    if (matchMedia('(max-width: 900px)').matches) ui.preview.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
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
      if (error.status === 401 || error.status === 403) onAuthError?.(error);
      note(activeId === item.id ? ui.preview.querySelector('[data-preview-error]') : ui.feedback,
        error.message || 'Não foi possível atualizar a publicação.');
      if (error.status === 409) {
        note(ui.feedback, 'Este conteúdo foi alterado por outra pessoa. A programação foi atualizada; confira antes de tentar novamente.');
        void refresh();
      }
    } finally { saving = false; if (!disposed) ui.preview.querySelectorAll('button').forEach(el => { el.disabled = false; }); }
  }
  async function loadMonths({ quiet = false } = {}) {
    monthController?.abort();
    const controller = new AbortController(); monthController = controller;
    if (!quiet) monthData = new Map();
    note(ui.monthError); if (!quiet) renderDates();
    const start = shiftPublicationDay(selected, -dayOfWeek(selected));
    const monthStart = shiftPublicationDay(selected.slice(0, 7) + '-01', -dayOfWeek(selected.slice(0, 7) + '-01'));
    const months = [...new Set([selected.slice(0, 7), start.slice(0, 7), shiftPublicationDay(start, 6).slice(0, 7),
      monthStart.slice(0, 7), shiftPublicationDay(monthStart, 41).slice(0, 7)])].filter(month => validPublicationDate(month + '-01'));
    const results = await Promise.allSettled(months.map(async month => {
      const params = filters(); params.set('month', month);
      const data = await request('/marketing/calendar?' + params, { signal: controller.signal });
      if (data.month !== month || !Array.isArray(data.days)) throw new Error('Resposta inválida do calendário.');
      return [month, data];
    }));
    if (disposed || controller.signal.aborted || monthController !== controller) return;
    for (const result of results) {
      if (result.status === 'fulfilled') { monthData.set(...result.value); updateClock(result.value[1]); }
      else if (result.reason?.status === 401 || result.reason?.status === 403) { onAuthError?.(result.reason); return; }
    }
    if (results.some(result => result.status === 'rejected')) note(ui.monthError, 'Não foi possível atualizar todos os indicadores. Use Atualizar para tentar novamente.');
    renderDates();
  }
  async function loadDay(nextPage = 1, { quiet = false } = {}) {
    if (nextPage > 1 && loading) return;
    dayController?.abort(); detailController?.abort();
    const controller = new AbortController(); dayController = controller;
    const token = ++sequence, selectedId = activeId, previousLength = rows.length;
    const focusMore = nextPage > 1 && [ui.more, ui.retry].includes(document.activeElement);
    if (nextPage === 1 && !quiet) { rows = []; page = 0; hasMore = false; active = null; }
    loading = true; failure = ''; renderList();
    if (nextPage === 1 && !quiet) emptyPreview();
    const params = filters(); params.set('page', String(nextPage));
    if (view === 'day') params.set('date', selected); else params.set('view', view);
    try {
      const data = await request('/marketing/calendar?' + params, { signal: controller.signal });
      if (disposed || controller.signal.aborted || token !== sequence) return;
      if (!Array.isArray(data.items) || Number(data.page) !== nextPage) throw new Error('Resposta inválida da programação.');
      updateClock(data);
      rows = [...new Map([...(nextPage === 1 ? [] : rows), ...data.items].map(item => [item.id, item])).values()];
      page = nextPage; hasMore = data.hasMore === true;
      active = rows.find(item => item.id === selectedId) || (nextPage === 1 ? rows[0] || null : active);
      activeId = active?.id || '';
      if (initialPostId && !rows.some(item => item.id === initialPostId)) {
        const targetId = initialPostId; initialPostId = null;
        detailController = controller;
        const detail = await request('/work-items/' + encodeURIComponent(targetId), { signal: controller.signal });
        if (disposed || controller.signal.aborted || token !== sequence) return;
        if (detail.item?.module === 'marketing' && publicationDateParts(detail.item.scheduledAt).date === selected) { active = detail.item; activeId = active.id; }
      } else initialPostId = null;
    } catch (error) {
      if (disposed || controller.signal.aborted || token !== sequence) return;
      failure = error.message || 'Não foi possível carregar as publicações.';
      if (error.status === 401 || error.status === 403) onAuthError?.(error);
    } finally {
      if (!disposed && !controller.signal.aborted && token === sequence) {
        loading = false; renderList(); renderPreview();
        if (focusMore && rows.length > previousLength) ui.list.querySelectorAll('[data-post-id]')[previousLength]?.focus({ preventScroll: true });
      }
    }
  }
  function selectDate(date) {
    if (!validPublicationDate(date) || disposed) return;
    selected = date; view = 'day'; activeId = ''; initialPostId = null; gallery = 0;
    remember(); void refresh();
  }
  function setView(next) { view = next; activeId = ''; initialPostId = null; remember(); void refresh(); }
  function clearFilters() { ui.channel.value = ui.status.value = ui.search.value = ''; void refresh(); }
  function refresh(options = {}) { if (disposed) return Promise.resolve(); return Promise.allSettled([loadMonths(options), loadDay(1, options)]); }
  listen(ui.create, 'click', () => onCreate?.(selected));
  listen(ui.refresh, 'click', () => void refresh());
  listen(ui.retry, 'click', () => void loadDay(page ? page + 1 : 1));
  listen(ui.more, 'click', () => void loadDay(page + 1));
  listen(ui.toggleMonth, 'click', () => { ui.monthPanel.hidden = !ui.monthPanel.hidden; ui.toggleMonth.setAttribute('aria-expanded', String(!ui.monthPanel.hidden)); });
  listen(ui.date, 'change', () => { if (validPublicationDate(ui.date.value)) selectDate(ui.date.value); });
  listen(ui.today, 'click', () => selectDate(publicationToday()));
  listen(ui.previousWeek, 'click', () => selectDate(shiftPublicationDay(selected, -7)));
  listen(ui.nextWeek, 'click', () => selectDate(shiftPublicationDay(selected, 7)));
  listen(ui.previousMonth, 'click', () => selectDate(shiftPublicationMonth(selected, -1)));
  listen(ui.nextMonth, 'click', () => selectDate(shiftPublicationMonth(selected, 1)));
  listen(ui.dayView, 'click', () => setView('day'));
  listen(ui.unscheduledView, 'click', () => setView('unscheduled'));
  listen(ui.overdueView, 'click', () => setView('overdue'));
  for (const grid of [ui.days, ui.monthGrid]) listen(grid, 'keydown', event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!event.target.dataset.date) return;
    if (Object.hasOwn(offsets, event.key)) { event.preventDefault(); selectDate(shiftPublicationDay(selected, offsets[event.key])); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); selectDate(shiftPublicationDay(selected, (event.key === 'End' ? 6 : 0) - dayOfWeek(selected))); }
  });
  for (const el of [ui.channel, ui.status]) listen(el, 'change', () => { activeId = ''; void refresh(); });
  listen(ui.search, 'input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { activeId = ''; void refresh(); }, 300); });
  listen(document, 'marketing:publication-changed', () => void refresh());
  listen(document, 'visibilitychange', () => { if (!document.hidden) void refresh(); });
  const poll = setInterval(() => {
    if (document.hidden || loading || saving || ui.preview.contains(document.activeElement)) return;
    if (page <= 1) void refresh({ quiet: true });
    else { renderList(); void loadMonths({ quiet: true }); }
  }, 60_000);
  void refresh();
  return {
    refresh,
    select({ date, post, view: nextView } = {}) {
      if (validPublicationDate(date)) selected = date;
      view = ['unscheduled', 'overdue'].includes(nextView) ? nextView : 'day';
      activeId = initialPostId = post || ''; gallery = 0; void refresh();
    },
    close() {
      disposed = true; clearTimeout(searchTimer); clearInterval(poll); events.abort(); dayController?.abort(); monthController?.abort(); detailController?.abort();
      root.replaceChildren();
    },
  };
}

import { sectorTaskUrl, taskAssignees } from './sector-tasks.js';

const DAY = 86400000;
const LOCAL_DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const MONTH = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DAY_TITLE = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const FULL_DATE = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', year: 'numeric', day: 'numeric', month: 'long', timeZone: 'UTC' });
const WEEKDAY = new Intl.DateTimeFormat('pt-BR', { weekday: 'narrow', timeZone: 'UTC' });
const WEEKDAY_LONG = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });
const STATUS = { open: 'A fazer', in_progress: 'Em andamento' };
const PRIORITY = { low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function dateOf(key) { return new Date(key + 'T12:00:00Z'); }
function dayKey(date) { return date.toISOString().slice(0, 10); }
function today() { return LOCAL_DAY.format(new Date()); }
function shiftDay(key, step) { return dayKey(new Date(dateOf(key).getTime() + step * DAY)); }
function shiftMonth(key, step) {
  const date = dateOf(key);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + step + 1, 0, 12));
  lastDay.setUTCDate(Math.min(date.getUTCDate(), lastDay.getUTCDate()));
  return dayKey(lastDay);
}
function taskUrl(item) {
  return sectorTaskUrl(item.module, item.id);
}
function notice(target, text) {
  target.textContent = text;
  target.hidden = !text;
}

export function mountWorkAgenda(root, { request, module, openItem, taskHref = taskUrl }) {
  root.classList.add('mt-agenda');
  root.innerHTML = `
    <section class="mt-agenda-panel mt-agenda-deadlines" aria-label="Prazos">
      <header class="mt-agenda-heading"><h3>Prazos</h3>
        <button type="button" class="mt-agenda-today" data-ag="today">Hoje</button></header>
      <div class="mt-agenda-nav"><button type="button" data-ag="previousDay" aria-label="Dia anterior">‹</button>
        <strong data-ag="dateTitle" aria-live="polite"></strong><button type="button" data-ag="nextDay" aria-label="Próximo dia">›</button></div>
      <p class="mt-agenda-count" data-ag="dayNote" role="status"></p>
      <ul class="mt-agenda-list" data-ag="list" aria-label="Tarefas pendentes do dia"></ul>
      <p class="mt-agenda-error" data-ag="dayError" role="alert" hidden></p>
      <button type="button" class="mt-agenda-link" data-ag="retryDay" hidden>Tentar carregar as entregas novamente</button>
      <button type="button" class="mt-agenda-link" data-ag="more" hidden>Carregar mais entregas</button>
    </section>
    <section class="mt-agenda-panel mt-agenda-calendar" aria-label="Calendário">
      <header class="mt-agenda-heading"><h3>Calendário</h3></header>
      <div class="mt-agenda-nav"><button type="button" data-ag="previousMonth" aria-label="Mês anterior">‹</button>
        <strong data-ag="monthTitle"></strong><button type="button" data-ag="nextMonth" aria-label="Próximo mês">›</button></div>
      <div class="mt-agenda-week" data-ag="week" aria-hidden="true"></div>
      <div class="mt-agenda-grid" data-ag="grid" role="group" aria-label="Selecionar data"></div>
      <p class="mt-agenda-calendar-note" data-ag="monthNote" role="status"></p>
      <p class="mt-agenda-error" data-ag="monthError" role="alert" hidden></p>
      <button type="button" class="mt-agenda-link" data-ag="retryMonth" hidden>Tentar carregar o calendário novamente</button>
    </section>`;
  const ui = Object.fromEntries([...root.querySelectorAll('[data-ag]')].map(el => [el.dataset.ag, el]));
  let selected = today(), counts = null, rows = [], page = 0, hasMore = false, disposed = false;
  let dayRequest = null, monthRequest = null;
  let dayError = '', monthError = '';
  const eventController = new AbortController();
  const listen = (target, name, callback) => target.addEventListener(name, callback, { signal: eventController.signal });
  for (let i = 0; i < 7; i++) {
    const date = new Date(Date.UTC(2024, 0, 7 + i, 12));
    const label = node('span', '', WEEKDAY.format(date));
    label.title = WEEKDAY_LONG.format(date);
    ui.week.append(label);
  }

  function renderCalendar() {
    const month = selected.slice(0, 7);
    const first = dateOf(month + '-01');
    const last = dateOf(shiftDay(shiftMonth(month + '-01', 1), -1)).getUTCDate();
    const localToday = today();
    const shouldFocusDay = ui.grid.contains(document.activeElement);
    ui.monthTitle.textContent = MONTH.format(first);
    ui.grid.replaceChildren();
    for (let n = 0; n < first.getUTCDay(); n++) ui.grid.append(node('span'));
    for (let n = 1; n <= last; n++) {
      const key = month + '-' + String(n).padStart(2, '0');
      const count = counts?.get(key) || 0;
      const day = node('button', 'mt-agenda-day', String(n));
      day.type = 'button';
      day.dataset.date = key;
      day.tabIndex = key === selected ? 0 : -1;
      day.setAttribute('aria-pressed', String(key === selected));
      if (key === localToday) day.setAttribute('aria-current', 'date');
      if (count) day.dataset.count = String(count);
      const dateText = FULL_DATE.format(dateOf(key));
      const dueText = count ? ', ' + count + (count === 1 ? ' entrega pendente' : ' entregas pendentes') : '';
      day.setAttribute('aria-label', dateText + dueText);
      day.title = dateText + dueText;
      ui.grid.append(day);
    }
    if (shouldFocusDay) ui.grid.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    const note = monthRequest ? 'Consultando prazos do mês…' : counts?.size ? 'Dias com entregas pendentes' : 'Nenhuma entrega pendente neste mês.';
    notice(ui.monthNote, monthError ? '' : note);
    ui.monthNote.classList.toggle('has-dates', Boolean(counts?.size) && !monthRequest);
    notice(ui.monthError, monthError);
    ui.retryMonth.hidden = !monthError;
    ui.grid.setAttribute('aria-busy', String(Boolean(monthRequest)));
  }

  function renderDay() {
    const scroll = ui.list.scrollTop;
    ui.dateTitle.textContent = DAY_TITLE.format(dateOf(selected));
    ui.dateTitle.title = FULL_DATE.format(dateOf(selected));
    ui.list.replaceChildren();
    for (const item of rows) {
      const line = node('li');
      const link = node('a', 'mt-agenda-task');
      link.dataset.agendaTask = item.id;
      link.href = taskHref(item);
      const dot = node('span', 'mt-agenda-priority');
      dot.dataset.priority = item.priority || 'normal';
      dot.title = 'Prioridade ' + (PRIORITY[item.priority] || 'Normal');
      dot.setAttribute('role', 'img');
      dot.setAttribute('aria-label', dot.title);
      const labels = node('span');
      labels.append(node('strong', '', item.title), node('small', '', STATUS[item.status] || 'Pendente'));
      const names = taskAssignees(item).map(person => person.name);
      if (names.length) labels.append(node('small', '', names.join(', ')));
      link.append(dot, labels);
      line.append(link);
      ui.list.append(line);
    }
    ui.list.scrollTop = scroll;
    const count = counts?.get(selected);
    let note;
    if (dayRequest && !page) note = 'Consultando entregas…';
    else if (dayError && !page) note = '';
    else if (!rows.length) note = 'Nenhuma entrega pendente nesta data.';
    else {
      const total = hasMore ? count : rows.length;
      note = total != null && total >= rows.length
        ? total + (total === 1 ? ' entrega pendente' : ' entregas pendentes')
        : rows.length + ' entregas exibidas';
      if (hasMore && total > rows.length) note += ' · ' + rows.length + ' exibidas';
    }
    notice(ui.dayNote, note);
    notice(ui.dayError, dayError);
    ui.list.setAttribute('aria-busy', String(Boolean(dayRequest)));
    ui.retryDay.hidden = !dayError;
    ui.more.hidden = !hasMore || Boolean(dayError);
    ui.more.disabled = Boolean(dayRequest);
    ui.more.textContent = dayRequest && page ? 'Carregando…' : 'Carregar mais entregas';
  }

  function endpoint(params) {
    const query = new URLSearchParams(params);
    if (module) query.set('module', module);
    return '/work-items/calendar?' + query;
  }
  async function loadMonth() {
    monthRequest?.abort();
    const controller = new AbortController();
    monthRequest = controller;
    const month = selected.slice(0, 7);
    counts = null;
    monthError = '';
    renderCalendar();
    try {
      const result = await request(endpoint({ month }), { signal: controller.signal });
      if (disposed || controller.signal.aborted) return;
      if (result.month !== month || !Array.isArray(result.days)) throw new Error();
      counts = new Map(result.days.map(day => [day.date, day.count]));
    } catch {
      if (!disposed && !controller.signal.aborted) monthError = 'Não foi possível consultar os prazos do mês.';
    } finally {
      if (!disposed && monthRequest === controller) {
        monthRequest = null;
        renderCalendar();
        updateCountIfLoaded();
      }
    }
  }
  function updateCountIfLoaded() {
    if (page && !dayRequest && !dayError && hasMore) {
      const total = counts?.get(selected);
      if (total > rows.length) notice(ui.dayNote, total + ' entregas pendentes · ' + rows.length + ' exibidas');
    }
  }
  async function loadDay(nextPage = 1) {
    if (nextPage > 1 && dayRequest) return;
    dayRequest?.abort();
    const controller = new AbortController();
    dayRequest = controller;
    const date = selected;
    const focusNext = nextPage > 1 && [ui.more, ui.retryDay].includes(document.activeElement);
    const previousLength = rows.length;
    if (nextPage === 1) { rows = []; page = 0; hasMore = false; }
    dayError = '';
    renderDay();
    try {
      const result = await request(endpoint({ date, page: String(nextPage) }), { signal: controller.signal });
      if (disposed || controller.signal.aborted) return;
      if (result.date !== date || result.page !== nextPage || !Array.isArray(result.items)) throw new Error();
      const combined = new Map(rows.map(item => [item.id, item]));
      for (const item of result.items) combined.set(item.id, item);
      rows = [...combined.values()];
      hasMore = result.hasMore === true;
      page = nextPage;
    } catch {
      if (!disposed && !controller.signal.aborted) dayError = 'Não foi possível consultar as entregas desta data.';
    } finally {
      if (!disposed && dayRequest === controller) {
        dayRequest = null;
        renderDay();
        if (focusNext && rows.length > previousLength) {
          const added = ui.list.children[previousLength]?.querySelector('a');
          added?.focus({ preventScroll: true });
          added?.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  }
  function selectDate(key) {
    if (selected === key) return;
    const changedMonth = selected.slice(0, 7) !== key.slice(0, 7);
    selected = key;
    if (changedMonth) void loadMonth();
    else renderCalendar();
    void loadDay();
  }
  function refresh() {
    if (disposed) return;
    return Promise.all([loadMonth(), loadDay()]);
  }

  listen(ui.today, 'click', () => { if (selected === today()) void refresh(); else selectDate(today()); });
  listen(ui.previousDay, 'click', () => selectDate(shiftDay(selected, -1)));
  listen(ui.nextDay, 'click', () => selectDate(shiftDay(selected, 1)));
  listen(ui.previousMonth, 'click', () => selectDate(shiftMonth(selected, -1)));
  listen(ui.nextMonth, 'click', () => selectDate(shiftMonth(selected, 1)));
  listen(ui.retryDay, 'click', () => void loadDay(page + 1));
  listen(ui.retryMonth, 'click', () => void loadMonth());
  listen(ui.more, 'click', () => void loadDay(page + 1));
  listen(ui.grid, 'click', event => {
    const button = event.target.closest('button[data-date]');
    if (button) selectDate(button.dataset.date);
  });
  listen(ui.grid, 'keydown', event => {
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -dateOf(selected).getUTCDay(), End: 6 - dateOf(selected).getUTCDay() };
    if (Object.hasOwn(offset, event.key)) {
      event.preventDefault();
      selectDate(shiftDay(selected, offset[event.key]));
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      selectDate(shiftMonth(selected, event.key === 'PageUp' ? -1 : 1));
    }
  });
  listen(ui.list, 'click', event => {
    const link = event.target.closest('a[data-agenda-task]');
    if (!openItem || !link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const item = rows.find(entry => entry.id === link.dataset.agendaTask);
    if (item) { event.preventDefault(); openItem(item, link); }
  });
  void refresh();
  return {
    refresh,
    focusTask(id) {
      const target = Array.from(ui.list.querySelectorAll('[data-agenda-task]')).find(el => el.dataset.agendaTask === id) || ui.today;
      target.focus({ preventScroll: true });
    },
    destroy() {
      disposed = true;
      eventController.abort(); dayRequest?.abort(); monthRequest?.abort();
      root.replaceChildren();
      root.classList.remove('mt-agenda');
    }
  };
}

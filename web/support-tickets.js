const base = '/support-tickets';
const statuses = {
  open: 'Aberto', in_progress: 'Em atendimento', waiting: 'Aguardando retorno',
  done: 'Concluído', unresolved: 'Encerrado sem solução',
};
const priorities = { normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

function element(tag, css, text) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text !== undefined) el.textContent = text;
  return el;
}
function icon(name) {
  const el = element('i', 'bi bi-' + name);
  el.setAttribute('aria-hidden', 'true');
  return el;
}
function button(label, action, css = 'button button-quiet', glyph) {
  const el = element('button', css);
  el.type = 'button';
  if (glyph) el.append(icon(glyph));
  el.append(document.createTextNode(label));
  el.addEventListener('click', action);
  return el;
}
function select(options) {
  const input = element('select');
  for (const [value, label] of Object.entries(options)) input.add(new Option(label, value));
  return input;
}
function field(label, input) {
  const el = element('label', 'support-field');
  el.append(element('span', '', label), input);
  return el;
}
function time(value) {
  const el = element('time', '', dateFormat.format(new Date(value)));
  el.dateTime = value;
  return el;
}
function statusBadge(value) {
  return element('span', 'support-badge support-' + value, statuses[value]);
}
function heading(title, subtitle, action) {
  const head = element('header', 'support-heading');
  const text = element('div');
  text.append(element('h2', '', title));
  if (subtitle) text.append(element('p', '', subtitle));
  head.append(text);
  if (action) head.append(action);
  return head;
}
function feedback(text = '') {
  const el = element('p', 'support-feedback', text);
  el.setAttribute('role', 'status');
  return el;
}
function formSubmit(form, label, submit) {
  const control = element('button', 'button button-primary', label);
  control.type = 'submit';
  const notice = feedback();
  const actions = element('div', 'support-actions');
  actions.append(control, notice);
  form.append(actions);
  let previousBody, requestId;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (control.disabled) return;
    control.disabled = true;
    notice.textContent = 'Salvando…';
    const withRequestId = data => {
      const serialized = JSON.stringify(data);
      if (serialized !== previousBody) {
        requestId = crypto.randomUUID();
        previousBody = serialized;
      }
      return { ...data, requestId };
    };
    try { await submit(withRequestId); }
    catch (error) { notice.textContent = error.message; }
    finally { control.disabled = false; }
  });
}

export function mountSupportTickets({ root, request }) {
  let active = false, screen, generation = 0, listVersion = 0, polling;
  let scope, status, page;
  root.classList.add('support-desk');

  function reset(nextScreen) {
    clearInterval(polling);
    screen = nextScreen;
    generation++;
    root.replaceChildren();
    return generation;
  }
  function ticketFromUrl() {
    const id = new URLSearchParams(location.search).get('chamado');
    return /^[1-9]\d{0,9}$/.test(id || '') ? Number(id) : null;
  }
  function visitTicket(id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('chamado', id);
    else url.searchParams.delete('chamado');
    if (url.href !== location.href) history.pushState(null, '', url);
    return id ? openDetail(id) : openQueue();
  }
  function showLocation() {
    const id = ticketFromUrl();
    return id ? openDetail(id) : openQueue();
  }
  function onHistoryChange() {
    if (active && location.pathname.replace(/\/$/, '') === '/chamados') void showLocation();
  }
  function back() { return button('Voltar à fila', () => visitTicket(null), 'text-button support-back', 'arrow-left'); }

  async function openQueue() {
    const current = reset('list');
    const open = button('Abrir chamado', openForm, 'button button-primary');
    const filters = element('div', 'support-filters');
    const scopeTabs = element('div', 'support-tabs');
    scopeTabs.setAttribute('role', 'group');
    scopeTabs.setAttribute('aria-label', 'Fila de chamados');
    const statusFilter = select({ '': 'Todas as situações', ...statuses });
    statusFilter.value = status;
    statusFilter.setAttribute('aria-label', 'Filtrar por situação');
    const refresh = button('Atualizar', () => load(), 'button button-quiet', 'arrow-clockwise');
    filters.append(scopeTabs, statusFilter, refresh);
    const notice = feedback('Carregando chamados…');
    const list = element('div', 'support-list');
    const pages = element('nav', 'support-pages');
    pages.setAttribute('aria-label', 'Paginação de chamados');
    root.append(heading('Chamados de TI', '', open), filters, notice, list, pages);
    statusFilter.addEventListener('change', () => { status = statusFilter.value; page = 1; load(); });
    let teamAvailable, loading = false;
    async function load(silent = false) {
      if (silent && loading) return;
      loading = true;
      const version = ++listVersion;
      const params = new URLSearchParams({ page: String(page) });
      if (scope) params.set('scope', scope);
      if (status) params.set('status', status);
      if (!silent) { notice.textContent = 'Carregando chamados…'; list.replaceChildren(); pages.replaceChildren(); }
      try {
        const data = await request(base + '?' + params);
        if (version !== listVersion || current !== generation) return;
        scope = data.scope;
        if (data.access.team !== teamAvailable) {
          teamAvailable = data.access.team;
          scopeTabs.replaceChildren();
          if (teamAvailable) {
            for (const [value, label] of [['team', 'Fila da TI'], ['mine', 'Meus chamados']]) {
              const control = button(label, () => { scope = value; page = 1; load(); }, 'support-tab');
              control.dataset.scope = value;
              scopeTabs.append(control);
            }
          } else scopeTabs.append(element('strong', '', 'Meus chamados'));
        }
        for (const control of scopeTabs.querySelectorAll('button')) {
          control.setAttribute('aria-pressed', String(control.dataset.scope === scope));
        }
        // Leave focus on the same row when polling an unchanged queue.
        const signature = JSON.stringify(data.items.map(ticket => [ticket.id, ticket.version]));
        const changed = !silent || signature !== list.dataset.signature || pages.dataset.more !== String(data.hasMore);
        if (changed && !(silent && (list.contains(document.activeElement) || pages.contains(document.activeElement)))) {
          list.replaceChildren();
          list.dataset.signature = signature;
          for (const ticket of data.items) {
            const item = element('button', 'support-row');
            item.type = 'button';
            const info = element('span', 'support-row-info');
            info.append(element('small', '', '#' + ticket.id + ' · ' + ticket.requesterName), element('strong', '', ticket.title));
            const meta = element('span', 'support-meta');
            if (ticket.priority !== 'normal') meta.append(element('span', 'support-priority', priorities[ticket.priority]));
            meta.append(statusBadge(ticket.status), time(ticket.updatedAt), icon('chevron-right'));
            item.append(info, meta);
            item.addEventListener('click', () => visitTicket(ticket.id));
            list.append(item);
          }
          pages.replaceChildren();
          pages.dataset.more = String(data.hasMore);
          if (page > 1 || data.hasMore) {
            const previous = button('Anterior', () => { page--; load(); });
            previous.disabled = page <= 1;
            const next = button('Próxima', () => { page++; load(); });
            next.disabled = !data.hasMore;
            pages.append(previous, element('span', '', 'Página ' + page), next);
          }
        }
        notice.textContent = data.items.length ? '' : 'Nenhum chamado nesta fila para a situação selecionada.';
      } catch (error) {
        if (version === listVersion && current === generation) notice.textContent = error.message;
      } finally {
        if (version === listVersion) loading = false;
      }
    }
    polling = setInterval(() => { if (!document.hidden && screen === 'list') load(true); }, 30_000);
    await load();
  }

  function openForm() {
    const current = reset('form');
    const form = element('form', 'support-card support-form');
    const title = element('input');
    title.required = true; title.maxLength = 160;
    const priority = select(priorities);
    const description = element('textarea');
    description.rows = 6; description.required = true; description.maxLength = 6000;
    form.append(field('Assunto', title), field('Prioridade', priority), field('Descreva o que aconteceu', description));
    formSubmit(form, 'Enviar para a TI', async withRequestId => {
      const body = withRequestId({ title: title.value.trim(), description: description.value.trim(), priority: priority.value });
      const data = await request(base, { method: 'POST', body });
      if (generation === current) { page = 1; status = ''; await visitTicket(data.id); }
    });
    root.append(back(), heading('Abrir chamado', 'A equipe de Tecnologia receberá sua solicitação.'), form);
    title.focus();
  }

  async function openDetail(id) {
    const current = reset('detail');
    const notice = feedback('Carregando chamado…');
    root.append(back(), notice);
    try {
      const { ticket, access } = await request(base + '/' + id);
      if (generation !== current) return;
      notice.remove();
      const card = element('article', 'support-card');
      card.append(heading(ticket.title, 'Chamado #' + ticket.id, statusBadge(ticket.status)));
      const meta = element('div', 'support-facts');
      meta.append(element('span', '', ticket.requesterName), time(ticket.createdAt), element('span', '', 'Prioridade ' + priorities[ticket.priority].toLocaleLowerCase('pt-BR')));
      card.append(meta, element('p', 'support-text', ticket.description));
      const history = element('section', 'support-card');
      history.append(element('h3', '', 'Histórico do chamado'));
      const log = element('ol', 'support-log');
      for (const item of [{ actorName: ticket.requesterName, status: 'open', createdAt: ticket.createdAt }, ...ticket.history]) {
        const event = element('li');
        const by = element('div', 'support-by');
        by.append(element('strong', '', item.actorName), time(item.createdAt));
        event.append(by);
        if (item.status) event.append(statusBadge(item.status));
        if (item.note) event.append(element('p', 'support-text', item.note));
        log.append(event);
      }
      history.append(log);
      root.append(card, history);
      if (!access.manage && access.userId !== ticket.requesterId) return;
      const form = element('form', 'support-card support-form');
      form.append(element('h3', '', 'Registrar ocorrência'));
      const note = element('textarea');
      note.rows = 3; note.maxLength = 6000;
      const situation = select(statuses);
      situation.value = ticket.status;
      if (access.manage) form.append(field('Situação', situation));
      form.append(field('Relato da ocorrência', note));
      formSubmit(form, 'Registrar', async withRequestId => {
        const change = access.manage && situation.value !== ticket.status ? situation.value : null;
        if (!note.value.trim() && !change) throw new Error('Escreva uma ocorrência ou escolha outra situação.');
        const body = withRequestId({ note: note.value.trim(), status: change, version: ticket.version });
        await request(base + '/' + id + '/events', { method: 'POST', body });
        if (generation === current) await openDetail(id);
      });
      root.append(form);
    } catch (error) {
      if (current === generation) {
        notice.textContent = error.message;
        root.append(button('Tentar novamente', () => openDetail(id)));
      }
    }
  }
  return {
    show() {
      if (active) return;
      active = true; scope = ''; status = ''; page = 1;
      window.addEventListener('popstate', onHistoryChange);
      return showLocation();
    },
    hide() {
      window.removeEventListener('popstate', onHistoryChange);
      active = false; reset(null);
    },
  };
}

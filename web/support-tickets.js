const BASE = '/support-tickets';
const STATUSES = { open: 'Aberto', in_progress: 'Em atendimento', waiting: 'Aguardando retorno', done: 'Concluído', unresolved: 'Encerrado sem solução' };
const PRIORITIES = { low: 'Baixa', medium: 'Média', high: 'Alta', urgent: 'Urgente' };
const SLA_DAYS = { low: 15, medium: 10, high: 7, urgent: 3 };
const EXTENSIONS = ['pdf','png','jpg','jpeg','gif','webp','txt','csv','docx','xlsx','pptx'];
const DAY = 86400000;
const TODAY = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Sao_Paulo' });
const DAY_LABEL = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
const TIME_LABEL = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

function el(tag, css, text) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(name) {
  const mark = el('i', 'bi bi-' + name);
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}
function button(label, callback, css = 'support-btn', glyph) {
  const node = el('button', css);
  node.type = 'button';
  if (glyph) node.append(icon(glyph));
  node.append(label);
  node.addEventListener('click', callback);
  return node;
}
function select(name, values) {
  const input = el('select');
  input.name = name;
  for (const [value, label] of Object.entries(values)) input.add(new Option(label, value));
  return input;
}
function field(label, input) {
  const node = el('label', 'support-field');
  node.append(el('span', '', label), input);
  return node;
}
function message(node, text = '', error = false) {
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle('is-error', error);
}
function statusRegion() {
  const node = el('p', 'support-feedback');
  node.setAttribute('role', 'status');
  node.hidden = true;
  return node;
}
function priorityOf(value) { return Object.hasOwn(PRIORITIES, value) ? value : 'medium'; }
function deadline(priority, createdAt) {
  const date = createdAt ? new Date(createdAt) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const start = Date.parse(TODAY.format(date) + 'T12:00:00Z');
  return new Date(start + SLA_DAYS[priorityOf(priority)] * DAY).toISOString().slice(0, 10);
}
function time(value, short = false) {
  const node = el('time');
  const date = value && new Date(value);
  if (date && !Number.isNaN(date.getTime())) {
    node.dateTime = value; node.textContent = (short ? DAY_LABEL : TIME_LABEL).format(date);
  }
  return node;
}
function badge(value) { return el('span', 'support-badge support-' + value, STATUSES[value] || value); }
function requester(ticket) {
  const name = ticket.requesterName || 'Solicitante indisponível';
  const wrap = el('span', 'support-requester');
  const words = name.trim().split(/\s+/);
  const letters = [words[0], ...(words.length > 1 ? words.slice(-1) : [])].map(word => Array.from(word)[0]).join('').toLocaleUpperCase('pt-BR');
  const avatar = el('span', 'support-avatar', letters);
  avatar.setAttribute('aria-hidden', 'true');
  if (ticket.requesterAvatarUrl) {
    const url = new URL(ticket.requesterAvatarUrl, location.origin);
    if (url.origin === location.origin) {
      const image = el('img'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = url.href; avatar.append(image);
    }
  }
  wrap.append(avatar, el('span', '', name)); wrap.title = 'Solicitante: ' + name;
  return wrap;
}
function validateFile(file) {
  if (!file) return '';
  if (!file.size || file.size > 2 * 1024 * 1024) return 'Escolha um arquivo com conteúdo de até 2 MB.';
  if (!EXTENSIONS.includes(file.name.toLowerCase().split('.').pop())) return 'Formato incompatível. Use PDF, imagem, TXT, CSV, DOCX, XLSX ou PPTX.';
  return '';
}
function filePayload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler esse arquivo. Selecione-o novamente.'));
    reader.onload = () => resolve({ name: file.name, base64: String(reader.result).split(',')[1] });
    reader.readAsDataURL(file);
  });
}
function formActions(form, label, state, isCurrent, submit, onConflict, danger = false) {
  const foot = el('footer', 'support-form-actions');
  const error = statusRegion();
  const reload = onConflict ? button('Conferir versão atual', onConflict) : null;
  if (reload) { reload.hidden = true; foot.append(reload); }
  const control = el('button', danger ? 'support-btn support-danger' : 'support-btn support-primary', label);
  control.type = 'submit';
  foot.append(control); form.append(error, foot);
  let previous = '', requestId;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (state.busy || !isCurrent(state)) return;
    state.busy = true;
    const inputs = [...form.elements].filter(input => !input.disabled);
    inputs.forEach(input => { input.disabled = true; });
    message(error, 'Salvando…');
    const idFor = data => {
      const key = JSON.stringify(data);
      if (key !== previous) { previous = key; requestId = crypto.randomUUID(); }
      return { ...data, requestId };
    };
    try { await submit(idFor); }
    catch (failure) {
      if (isCurrent(state)) {
        message(error, failure.message || 'Não foi possível salvar. Tente novamente.', true);
        if (reload) reload.hidden = failure.status !== 409;
      }
    } finally {
      state.busy = false;
      inputs.forEach(input => { input.disabled = false; });
    }
  });
}
function isPlainClick(event) {
  return event.button === 0 && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
}

export function mountSupportTickets({ root, request }) {
  root.classList.add('support-desk');
  let active = false, scope = '', status = '', page = 1, polling, queueRequest, view, lastTrigger;
  let access = null, signature = '', ui;
  const drafts = new Map();
  const live = state => active && state === view && ui.dialog.open;
  const currentId = () => {
    const id = new URLSearchParams(location.search).get('chamado');
    return /^[1-9]\d{0,9}$/.test(id || '') ? Number(id) : null;
  };
  function urlFor(id) {
    const url = new URL('/chamados', location.origin);
    if (id) url.searchParams.set('chamado', id);
    return url;
  }
  function linkTicket(id) {
    if (currentId() !== id) history.pushState({ ...history.state, supportModal: true }, '', urlFor(id));
  }
  function closeModal() { if (ui.dialog.open && !view?.busy) ui.dialog.close(); }
  function leaveModal(event) {
    if (!active || !ui || event.currentTarget !== ui.dialog || ui.dialog.open) return;
    const closed = view;
    view?.controller.abort(); view = null;
    if (currentId() && location.pathname.replace(/\/$/, '') === '/chamados') {
      if (history.state?.supportModal) history.back();
      else history.replaceState(history.state, '', urlFor(null));
    }
    const restore = lastTrigger?.isConnected ? lastTrigger : ui.list.querySelector('[data-ticket-id="' + Number(closed?.id) + '"] [data-action="view"]');
    (restore || ui.open).focus({ preventScroll: true });
    lastTrigger = null;
  }
  function restoreLocation() {
    if (!active || location.pathname.replace(/\/$/, '') !== '/chamados') return;
    const id = currentId();
    if (id) {
      if (view?.id !== id || !ui.dialog.open) void showTicket(id, 'detail');
    } else if (ui.dialog.open) ui.dialog.close();
  }

  function build() {
    const header = el('header', 'support-heading');
    header.append(el('h2', '', 'Chamados de TI'));
    const open = button('Abrir chamado', event => { lastTrigger = event.currentTarget; showCreate(); }, 'support-btn support-primary', 'laptop');
    header.append(open);
    const filters = el('div', 'support-filters');
    const tabs = el('div', 'support-tabs'); tabs.setAttribute('role','group'); tabs.setAttribute('aria-label', 'Fila de chamados');
    const filter = select('queueStatus', { '': 'Todas as situações', ...STATUSES });
    filter.setAttribute('aria-label','Filtrar por situação');
    filter.addEventListener('change', () => { status = filter.value; page = 1; void loadQueue(); });
    const refresh = button('Atualizar', () => loadQueue(), 'support-btn', 'arrow-clockwise');
    filters.append(tabs, filter, refresh);
    const notice = statusRegion(), flash = statusRegion();
    const list = el('div', 'support-list'); list.setAttribute('aria-label', 'Chamados');
    const pages = el('nav', 'support-pages'); pages.setAttribute('aria-label','Paginação de chamados');
    const dialog = el('dialog', 'support-dialog'); dialog.setAttribute('aria-labelledby','supportDialogTitle');
    dialog.addEventListener('close', leaveModal);
    dialog.addEventListener('cancel', event => { if (view?.busy) event.preventDefault(); });
    root.replaceChildren(header, filters, flash, notice, list, pages, dialog);
    ui = { open, tabs, filter, refresh, notice, flash, list, pages, dialog };
  }
  function tabsFor(scopeValue, team) {
    if (ui.tabs.dataset.team !== String(team)) {
      ui.tabs.dataset.team = String(team); ui.tabs.replaceChildren();
      if (!team) ui.tabs.append(el('strong', '', 'Meus chamados'));
      else for (const [value, label] of [['team', 'Fila da TI'], ['mine', 'Meus chamados']]) {
        const tab = button(label, () => { if (scope !== value) { scope = value; page = 1; void loadQueue(); } }, 'support-tab');
        tab.dataset.scope = value; ui.tabs.append(tab);
      }
    }
    for (const tab of ui.tabs.querySelectorAll('button')) tab.setAttribute('aria-pressed', String(tab.dataset.scope === scopeValue));
  }
  function ticketRow(ticket, rights) {
    const row = el('article', 'support-row');
    row.dataset.ticketId = String(ticket.id);
    const priority = priorityOf(ticket.priority); row.dataset.priority = priority;
    const info = el('div', 'support-row-info');
    const id = el('small', 'support-id', '#' + ticket.id);
    const title = el('a', 'support-row-title', ticket.title); title.href = urlFor(ticket.id).href;
    const openRow = (mode, trigger) => {
      lastTrigger = trigger; linkTicket(ticket.id); void showTicket(ticket.id, mode);
    };
    title.addEventListener('click', event => {
      if (isPlainClick(event)) { event.preventDefault(); openRow('detail', title); }
    });
    const facts = el('div', 'support-row-facts');
    const due = el('span', 'support-row-due'); due.append(icon('clock-history'), 'Prazo ', time(ticket.dueAt || deadline(priority, ticket.createdAt), true));
    facts.append(badge(ticket.status), el('span', 'support-priority', 'Prioridade ' + PRIORITIES[priority].toLocaleLowerCase('pt-BR')), due);
    info.append(id, title, facts);
    const actions = el('div', 'support-row-actions');
    for (const [action, label, glyph] of [['view', 'Ver', 'journal-text'], ['edit', 'Editar', 'sliders'], ['delete', 'Excluir', null]]) {
      if (action !== 'view' && !rights.manage) continue;
      const control = button(label, event => openRow(action === 'view' ? 'detail' : action, event.currentTarget), 'support-action', glyph);
      control.dataset.action = action; control.setAttribute('aria-label', label + ' chamado #' + ticket.id);
      actions.append(control);
    }
    row.append(info, requester(ticket), actions); return row;
  }
  async function loadQueue(silent = false) {
    if (!active || (silent && (queueRequest || document.hidden || ui.dialog.open))) return;
    queueRequest?.abort();
    const controller = new AbortController(); queueRequest = controller;
    const query = new URLSearchParams({ page: String(page) });
    if (status) query.set('status', status);
    if (scope) query.set('scope', scope);
    if (!silent) {
      message(ui.notice, 'Carregando chamados…'); ui.list.replaceChildren(); ui.pages.replaceChildren(); signature = '';
    }
    ui.list.setAttribute('aria-busy','true');
    try {
      const data = await request(BASE + '?' + query, { signal: controller.signal });
      if (!active || controller.signal.aborted) return;
      scope = data.scope; access = data.access;
      tabsFor(scope, access.team);
      if (!data.items.length && page > 1) { page--; return loadQueue(); }
      const key = JSON.stringify([page, scope, status, access.manage, data.hasMore, data.items.map(t => [t.id,t.version,t.requesterAvatarUrl])]);
      if (signature !== key) {
        const focused = document.activeElement;
        const priorRow = silent && ui.list.contains(focused) ? focused.closest('[data-ticket-id]') : null;
        const pageFocus = silent && ui.pages.contains(focused) ? focused.textContent : '';
        signature = key;
        ui.list.replaceChildren(...data.items.map(ticket => ticketRow(ticket, access)));
        ui.pages.replaceChildren();
        if (page > 1 || data.hasMore) {
          const previous = button('Anterior', () => { page--; void loadQueue(); });
          const next = button('Próxima', () => { page++; void loadQueue(); });
          previous.disabled = page <= 1; next.disabled = !data.hasMore;
          ui.pages.append(previous, el('span', '', 'Página ' + page), next);
        }
        if (priorRow) {
          const row = ui.list.querySelector('[data-ticket-id="' + priorRow.dataset.ticketId + '"]');
          const restored = row && (focused.dataset.action ? row.querySelector('[data-action="' + focused.dataset.action + '"]') : row.querySelector('a'));
          (restored || row?.querySelector('a') || ui.list.querySelector('a') || ui.filter).focus({ preventScroll: true });
        } else if (pageFocus) {
          const restored = [...ui.pages.querySelectorAll('button')].find(control => control.textContent === pageFocus && !control.disabled);
          (restored || ui.filter).focus({ preventScroll: true });
        }
      }
      message(ui.notice, data.items.length ? '' : status ? 'Nenhum chamado com a situação selecionada.' : 'Nenhum chamado nesta fila.');
    } catch (error) {
      if (active && !controller.signal.aborted) message(ui.notice, error.message || 'Não foi possível carregar os chamados. Use Atualizar para tentar novamente.', true);
    } finally {
      if (queueRequest === controller) { queueRequest = null; ui.list.setAttribute('aria-busy','false'); }
    }
  }
  function startModal(mode, id, title) {
    view?.controller.abort();
    const state = { mode, id, busy: false, controller: new AbortController() }; view = state;
    const dialog = ui.dialog;
    dialog.dataset.mode = mode;
    const shell = el('div', 'support-dialog-shell');
    const head = el('header', 'support-modal-head');
    const heading = el('h2', '', title); heading.id = 'supportDialogTitle'; heading.tabIndex = -1;
    const close = button('×', closeModal, 'support-close'); close.setAttribute('aria-label','Fechar');
    head.append(heading, close);
    const body = el('div', 'support-modal-body');
    shell.append(head, body); dialog.replaceChildren(shell);
    state.body = body; state.heading = heading;
    if (!dialog.open) dialog.showModal();
    close.focus({ preventScroll: true });
    return state;
  }
  async function showTicket(id, mode) {
    const state = startModal(mode, id, mode === 'delete' ? 'Excluir chamado' : mode === 'edit' ? 'Editar chamado' : 'Detalhes do chamado');
    const loading = statusRegion(); message(loading,'Carregando chamado…'); state.body.append(loading);
    try {
      const data = await request(BASE + '/' + id, { signal: state.controller.signal });
      if (!live(state)) return;
      state.body.replaceChildren(); state.ticket = data.ticket; state.access = data.access;
      if (mode !== 'detail' && !data.access.manage) {
        message(loading, 'Você não tem permissão para esta ação.', true); state.body.append(loading); return;
      }
      if (mode === 'edit') renderForm(state, data.ticket);
      else if (mode === 'delete') renderDelete(state);
      else renderDetail(state);
    } catch (error) {
      if (live(state)) { message(loading, error.message || 'Não foi possível abrir o chamado.', true); state.body.append(button('Tentar novamente', () => showTicket(id, mode))); }
    }
  }
  function showCreate() { const state = startModal('create', null, 'Abrir chamado'); renderForm(state); }

  function renderForm(state, ticket) {
    const form = el('form', 'support-form');
    if (ticket) state.heading.textContent = 'Editar chamado #' + ticket.id;
    const first = el('div', 'support-form-first');
    const title = el('input'); title.name='title'; title.required=true; title.maxLength=160; title.value=ticket?.title || '';
    const priority = select('priority', PRIORITIES); priority.value = priorityOf(ticket?.priority);
    const due = el('input'); due.name='dueAt'; due.type='date'; due.readOnly = true;
    const days = el('small', 'support-deadline-note');
    function updateDue() {
      const unchanged = ticket && priority.value === priorityOf(ticket.priority);
      due.value = unchanged && ticket.dueAt ? ticket.dueAt : deadline(priority.value, ticket?.createdAt);
      days.textContent = SLA_DAYS[priority.value] + ' dias corridos da abertura';
    }
    priority.addEventListener('change', updateDue); updateDue();
    const dueField = field('Prazo',due); dueField.append(days);
    first.append(field('Título',title),field('Prioridade',priority),dueField);
    const description = el('textarea'); description.name='description'; description.required=true; description.rows=5; description.maxLength=6000; description.value=ticket?.description || '';
    form.append(first, field('Descrição',description));
    const file = el('input');
    if (!ticket) {
      file.type='file'; file.name='attachment'; file.accept=EXTENSIONS.map(ext=>'.'+ext).join(',');
      file.addEventListener('change', () => file.setCustomValidity(validateFile(file.files[0])));
      const fileField = field('Anexo (opcional)',file); fileField.append(el('small','','PDF, imagens, TXT, CSV ou arquivos do Office. Até 2 MB.'));
      form.append(fileField);
    } else if (ticket.attachment) form.append(attachment(ticket));
    formActions(form, ticket ? 'Salvar alterações' : 'Enviar para a TI', state, live, async idFor => {
      const data = { title: title.value.trim(), description: description.value.trim(), priority: priority.value };
      if (!data.title || !data.description) throw new Error('Informe o título e a descrição.');
      let id;
      if (ticket) {
        const changes = {};
        if (data.title !== ticket.title) changes.title=data.title;
        if (data.description !== ticket.description) changes.description=data.description;
        if (data.priority !== priorityOf(ticket.priority)) changes.priority=data.priority;
        if (Object.keys(changes).length) await request(BASE + '/' + ticket.id,{ method:'PATCH',body:idFor({...changes,version:ticket.version}) });
        id=ticket.id;
      } else {
        if (file.files[0]) {
          const problem = validateFile(file.files[0]); if (problem) throw new Error(problem);
          data.attachment=await filePayload(file.files[0]);
        }
        const created=await request(BASE, { method:'POST', body:idFor(data) }); id=created.id;
      }
      if (!live(state)) return;
      if (!ticket) { page=1; status=''; ui.filter.value=''; }
      linkTicket(id);
      void loadQueue(); await showTicket(id,'detail');
      if (active && view?.id===id && ui.dialog.open) {
        const notice=statusRegion(); message(notice,ticket?'Alterações salvas.':'Chamado enviado à TI.'); view.body.prepend(notice);
      }
    }, ticket ? () => showTicket(ticket.id, 'edit') : null);
    state.body.append(form); title.focus({ preventScroll: true });
  }
  function attachment(ticket) {
    const file=ticket.attachment;
    const link=el('a','support-file');
    link.href='/v1/platform/support-tickets/'+ticket.id+'/attachment'; link.download=file.name;
    const info=el('span');
    info.append(el('strong','',file.name));
    if (Number.isFinite(file.size)) info.append(el('small','',Math.max(1,Math.round(file.size/1024))+' KB'));
    link.append(icon('paperclip'),info,icon('download')); return link;
  }
  function renderDelete(state) {
    const {ticket}=state;
    state.heading.textContent='Excluir chamado #' + ticket.id + '?';
    const form=el('form','support-form');
    form.append(el('p','support-delete-message','O chamado “' + ticket.title + '” será excluído da fila.'));
    const cancel=button('Cancelar', () => showTicket(ticket.id,'detail')); form.append(cancel);
    formActions(form,'Excluir chamado',state,live,async idFor=>{
      await request(BASE+'/'+ticket.id,{method:'DELETE',body:idFor({version:ticket.version,confirmed:true})});
      if (!live(state)) return;
      drafts.delete(ticket.id); ui.dialog.close(); void loadQueue(); message(ui.flash,'Chamado excluído.');
    },()=>showTicket(ticket.id,'delete'),true);
    state.body.append(form); cancel.focus();
  }
  function renderDetail(state) {
    const {ticket,access:rights}=state;
    state.heading.textContent=ticket.title;
    const meta=el('div','support-facts');
    meta.append(el('strong','support-id','#'+ticket.id),badge(ticket.status),el('span','', 'Prioridade '+PRIORITIES[priorityOf(ticket.priority)].toLocaleLowerCase('pt-BR')));
    const due=el('span'); due.append('Prazo ',time(ticket.dueAt || deadline(ticket.priority,ticket.createdAt),true)); meta.append(due);
    const by=el('div','support-detail-requester'); by.append(requester(ticket),time(ticket.createdAt));
    state.body.append(meta,by,el('p','support-text',ticket.description));
    if (ticket.attachment) state.body.append(attachment(ticket));
    if (rights.manage) {
      const actions=el('div','support-detail-actions');
      const edit=button('Editar',()=>showTicket(ticket.id,'edit'),'support-btn','sliders');
      const del=button('Excluir',()=>showTicket(ticket.id,'delete'),'support-btn support-delete-link');
      edit.dataset.action='edit'; del.dataset.action='delete'; actions.append(edit,del);state.body.append(actions);
    }
    if (rights.manage || rights.userId===ticket.requesterId) {
      const form=el('form','support-form support-event-form');
      form.append(el('h3','','Registrar ocorrência'));
      const note=el('textarea'); note.name='note'; note.rows=3; note.maxLength=6000; note.value=drafts.get(ticket.id) || '';
      note.addEventListener('input',()=>{ if(note.value) drafts.set(ticket.id,note.value); else drafts.delete(ticket.id); });
      const situation=select('status',STATUSES); situation.value=ticket.status;
      if (rights.manage) form.append(field('Situação',situation));
      form.append(field('Comentário ou ocorrido',note));
      formActions(form,'Registrar',state,live,async idFor=>{
        const change=rights.manage && situation.value!==ticket.status ? situation.value : null;
        const text=note.value.trim();
        if (!text && !change) throw new Error('Escreva um comentário ou escolha outra situação.');
        await request(BASE+'/'+ticket.id+'/events',{method:'POST',body:idFor({note:text,status:change,version:ticket.version})});
        drafts.delete(ticket.id);
        if (!live(state)) return;
        void loadQueue(); await showTicket(ticket.id,'detail');
        if (view?.id===ticket.id && ui.dialog.open) { const notice=statusRegion(); message(notice,'Ocorrência registrada.'); view.body.prepend(notice); }
      },()=>showTicket(ticket.id,'detail'));
      state.body.append(form);
    }
    const section=el('section','support-history'); section.append(el('h3','','Histórico do chamado'));
    const log=el('ol','support-log'); log.tabIndex=0; log.setAttribute('aria-label', 'Ocorrências mais recentes primeiro');
    const entries=[{actorName:ticket.requesterName,status:'open',createdAt:ticket.createdAt}, ...(ticket.history || [])].reverse();
    let shown=0;
    const more=button('Ver ocorrências anteriores',()=>addHistory(true));
    function addHistory(focus=false) {
      const start=shown;
      for (const entry of entries.slice(shown,shown+25)) {
        const line=el('li'); const head=el('div','support-by');
        head.append(el('strong','',entry.actorName || 'Pessoa indisponível'),time(entry.createdAt));
        line.append(head); if (entry.status) line.append(badge(entry.status));
        if (entry.note) line.append(el('p','support-text',entry.note));
        log.append(line); shown++;
      }
      more.hidden=shown>=entries.length;
      if (focus && log.children[start]) { log.children[start].tabIndex=-1; log.children[start].focus(); }
    }
    section.append(log,more);addHistory();state.body.append(section);
  }
  return {
    show() {
      if (active) return;
      active=true;scope='';status='';page=1;signature='';access=null;
      build(); window.addEventListener('popstate',restoreLocation);
      polling=setInterval(()=>{void loadQueue(true);},30000);
      const queue=loadQueue();restoreLocation();return queue;
    },
    hide() {
      active=false;clearInterval(polling);window.removeEventListener('popstate',restoreLocation);
      queueRequest?.abort();queueRequest=null;view?.controller.abort();view=null;drafts.clear();
      if (ui?.dialog.open) ui.dialog.close();
      root.replaceChildren();ui=null;lastTrigger=null;
    },
  };
}

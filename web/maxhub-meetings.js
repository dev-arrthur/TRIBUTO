import { appendPersonName, personOptionLabel } from './person-name.js';

const frequencies = { none: 'Sem recorrência', weekly: 'Semanal', fortnightly: 'Quinzenal', monthly: 'Mensal' };
const statuses = { scheduled: 'Agendada', completed: 'Concluída', cancelled: 'Cancelada' };
const api = '/people/meetings';
const localClock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const localNow = () => localClock.format(new Date()).replace(',', '');
const formatDate = value => value.split('-').reverse().join('/');
const slot = item => item.date + ' ' + (item.time || '00:00');
const upcoming = (item, now) => item.status === 'scheduled' && item.date + ' ' + (item.endTime || item.time || '23:59') >= now;
const sortTime = (a, b) => slot(a).localeCompare(slot(b)) || a.id.localeCompare(b.id);
const timeRange = item => [item.time, item.endTime].filter(Boolean).join(' – ') || 'Sem horário';
const dateTime = item => formatDate(item.date) + ' · ' + timeRange(item);
function el(tag, cls, value) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value !== undefined) node.textContent = value;
  return node;
}
function icon(name) {
  const node = el('i', 'bi bi-' + name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}
function action(title, callback, primary = false) {
  const node = el('button', 'people-button' + (primary ? ' people-button-primary' : ''), title);
  node.type = 'button';
  node.addEventListener('click', callback);
  return node;
}
function field(label, name, type, options = {}) {
  const wrap = el('label', 'people-field');
  const input = el(type === 'select' ? 'select' : 'input');
  input.name = name;
  if (input.tagName === 'INPUT') input.type = type;
  Object.assign(input, options);
  wrap.append(el('span', '', label), input);
  return { wrap, input };
}
function selectOptions(select, options, preferred) {
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (options.some(([value]) => value === preferred)) select.value = preferred;
}
function stateMessage(title, detail) {
  const node = el('div', 'meet-empty');
  node.append(icon('clock-history'), el('strong', '', title));
  if (detail) node.append(el('p', '', detail));
  return node;
}
function calendarFile(items) {
  const escape = value => String(value).replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const format = value => value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maximum//MaxHUB//PT-BR', 'CALSCALE:GREGORIAN'];
  const stamp = format(new Date());
  // Store absolute instants so imports outside Brasília retain the scheduled time.
  function instant(date, time) {
    const target = Date.parse(date + 'T' + time + ':00Z');
    const wallTime = localClock.format(new Date(target)).replace(',', '').replace(' ', 'T');
    return format(new Date(target + (target - Date.parse(wallTime + ':00Z'))));
  }
  for (const item of items) {
    lines.push('BEGIN:VEVENT', 'UID:' + item.id + '@maxhub.maximum', 'DTSTAMP:' + stamp);
    if (item.time) {
      lines.push('DTSTART:' + instant(item.date, item.time));
      if (item.endTime) lines.push('DTEND:' + instant(item.date, item.endTime));
    } else lines.push('DTSTART;VALUE=DATE:' + item.date.replaceAll('-', ''));
    lines.push('SUMMARY:' + escape('Reunião 1:1 · ' + item.organizer.name + ' e ' + item.participant.name),
      'DESCRIPTION:' + escape(item.topics.join('\n')), 'CLASS:PRIVATE', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  // Fold by UTF-8 octets, preserving multi-byte characters in names and topics.
  const encoder = new TextEncoder();
  const folded = lines.map(line => {
    let result = '', bytes = 0;
    for (const char of line) {
      const size = encoder.encode(char).length;
      if (bytes + size > 75) { result += '\r\n '; bytes = 1; }
      result += char; bytes += size;
    }
    return result;
  });
  return new Blob([folded.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
}

export function mountMaxHubMeetings(root, { request, onAuthError, session, oversight = false }) {
  const userId = session?.user?.id || session?.user?._id;
  const admin = session?.user?.role === 'admin';
  const panel = el('section', 'people-workspace maxhub-people meet-workspace');
  panel.innerHTML = `<header class="maxpeople-heading">
    <div class="maxpeople-heading-mark" aria-hidden="true"><i class="bi bi-people"></i></div>
    <div><h2>Reuniões 1:1</h2><p data-intro></p></div>
    <div class="meet-actions" data-actions></div></header>
    <p data-notice role="status" class="maxpeople-notice" hidden></p>
    <div class="meet-filters" data-filters></div>
    <div class="meet-layout">
      <section class="meet-panel"><h3 data-list-title></h3><div data-list></div></section>
      <aside class="meet-panel"><h3>Em breve</h3><div data-upcoming></div></aside>
    </div>
    <dialog class="people-dialog meet-dialog" aria-label="Reuniões 1:1"><div data-dialog></div></dialog>`;
  root.replaceChildren(panel);
  const ui = selector => panel.querySelector(selector);
  const dialog = ui('dialog');
  const dialogBody = ui('[data-dialog]');
  const list = ui('[data-list]');
  const next = ui('[data-upcoming]');
  let items = [], colleagues = [], loaded = false, disposed = false, busy = false;
  let refreshFormParticipants, moduleDialog, loadVersion = 0;
  const personal = !oversight;
  const otherPerson = item => item.organizer.id === userId ? item.participant : item.organizer;
  const caption = item => personal ? otherPerson(item).name : item.organizer.name + ' e ' + item.participant.name;
  function meetingNames(target, item, both = !personal) {
    const participants = both ? [item.organizer, item.participant] : [otherPerson(item)];
    for (const [index, participant] of participants.entries()) {
      if (index) target.append(' e ');
      appendPersonName(target, participant.name, participant.tenureYears, undefined, participant.nameBadges);
    }
    return target;
  }
  const pending = message => {
    const notice = ui('[data-notice]');
    notice.textContent = message; notice.hidden = !message;
  };
  const authError = error => {
    if (error.status !== 401) return false;
    onAuthError?.(error); return true;
  };
  ui('[data-intro]').textContent = personal ? 'Agende conversas com colaboradores do seu módulo e acompanhe as pautas.' : 'Acompanhe os horários e a situação das reuniões dos módulos.';
  ui('[data-list-title]').textContent = personal ? 'Por colaborador' : 'Agenda dos módulos';
  const create = action('Criar reunião 1:1', () => editMeeting(), true);
  const download = action('Exportar agenda (.ics)', () => {
    const entries = items.filter(item => upcoming(item, localNow()));
    if (!entries.length) { pending('Sua agenda não possui reuniões futuras para exportar.'); return; }
    const url = URL.createObjectURL(calendarFile(entries));
    const link = el('a');
    link.href = url; link.download = 'reunioes-1a1.ics'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  create.disabled = download.disabled = true;
  if (admin) ui('[data-actions]').append(action('Vínculo de módulo', manageModule));
  if (personal) ui('[data-actions]').append(download, create);
  const person = field('Colaborador', 'person', 'select');
  const active = field('Status do colaborador', 'active', 'select');
  const category = field('Categoria', 'category', 'select');
  const frequency = field('Frequência', 'frequency', 'select');
  selectOptions(active.input, [['active', 'Ativos'], ['inactive', 'Inativos'], ['', 'Todos']]);
  selectOptions(frequency.input, [['', 'Todas'], ...Object.entries(frequencies)]);
  for (const filter of [person, active, category, frequency]) {
    ui('[data-filters]').append(filter.wrap); filter.input.addEventListener('change', render);
  }
  function updateOptions() {
    const names = new Map();
    for (const item of items) {
      for (const entry of personal ? [otherPerson(item)] : [item.organizer, item.participant]) names.set(entry.id, personOptionLabel(entry));
    }
    selectOptions(person.input, [['', 'Todos os colaboradores'], ...[...names].sort((a,b) => a[1].localeCompare(b[1], 'pt-BR'))], person.input.value);
    const categories = [...new Set(items.map(item => item.category).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'pt-BR'));
    selectOptions(category.input, [['', 'Todas'], ...categories.map(value => [value,value])], category.input.value);
  }
  function render() {
    if (!loaded) return;
    const now = localNow();
    const visible = items.filter(item => {
      const people = personal ? [otherPerson(item)] : [item.organizer, item.participant];
      const matchesPerson = people.some(who => (!person.input.value || who.id === person.input.value) &&
        (!active.input.value || who.active === (active.input.value === 'active')));
      return matchesPerson && (!category.input.value || item.category === category.input.value) &&
        (!frequency.input.value || item.frequency === frequency.input.value);
    });
    const upcomingItems = visible.filter(item => upcoming(item, now)).sort(sortTime);
    next.replaceChildren();
    for (const item of upcomingItems.slice(0, 5)) {
      const button = action('', () => viewMeeting(item));
      button.className = 'meet-next';
      const calendar = el('span','meet-date');
      const month = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(item.date + 'T12:00:00Z')).replace('.', '');
      calendar.append(el('small','', month), el('b','', item.date.slice(-2)));
      const name = el('span','meet-stack');
      name.append(meetingNames(el('strong'), item), el('small','',timeRange(item)));
      button.append(calendar, name); next.append(button);
    }
    if (!upcomingItems.length) {
      const empty = stateMessage('Nenhuma reunião próxima', personal && !items.length ? 'Crie uma reunião para começar sua agenda.' : '');
      if (personal) empty.append(action('Criar reunião', editMeeting));
      next.append(empty);
    }
    list.replaceChildren();
    if (!visible.length) {
      const empty = stateMessage(items.length ? 'Nenhuma reunião com esses filtros' : 'Nenhuma reunião registrada');
      if (personal && !items.length && !colleagues.length) {
        empty.append(el('p', '', 'O agendamento precisa de duas pessoas ativas com um módulo em comum.'));
        if (admin) empty.append(action('Configurar vínculo de módulo', manageModule));
      }
      list.append(empty);
      return;
    }
    const table = el('table', 'meet-table');
    const header = el('tr');
    for (const title of personal ? ['Colaborador', 'Última reunião', 'Próxima reunião', 'Frequência'] : ['Participantes', 'Data e horário', 'Categoria', 'Situação']) header.append(el('th', '', title));
    const head = el('thead'); head.append(header); table.append(head);
    const body = el('tbody');
    function row(item, open, cells) {
      const tr = el('tr');
      const first = el('td'); const btn = meetingNames(action('', open), item);
      btn.className = 'meet-link'; first.append(btn); tr.append(first);
      for (const cell of cells) tr.append(el('td', '', cell));
      body.append(tr);
    }
    if (personal) {
      const groups = new Map();
      for (const item of visible) {
        const {id} = otherPerson(item);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(item);
      }
      for (const group of [...groups.values()].sort((a,b) => caption(a[0]).localeCompare(caption(b[0]), 'pt-BR'))) {
        group.sort(sortTime);
        const last = group.filter(item => item.status === 'completed').at(-1);
        const future = group.find(item => upcoming(item, now));
        row(group[0], () => viewHistory(otherPerson(group[0])), [last ? dateTime(last) : '—', future ? dateTime(future) : '—', frequencies[(future || group.at(-1)).frequency]]);
      }
    } else for (const item of [...visible].sort(sortTime).reverse()) row(item, () => viewMeeting(item), [dateTime(item), item.category || '—', statuses[item.status]]);
    table.append(body); const wrap = el('div','meet-table-wrap'); wrap.append(table); list.append(wrap);
  }
  function manageModule() {
    if (!admin || moduleDialog?.open) return;
    const modal = el('dialog', 'people-dialog meet-dialog meet-module-dialog');
    moduleDialog = modal;
    modal.setAttribute('aria-label', 'Vínculo de módulo');
    const head = el('header', 'people-dialog-header');
    const close = action('Fechar', () => { if (!saving) modal.close(); });
    close.className = 'people-icon-button';
    close.setAttribute('aria-label', 'Fechar vínculo de módulo');
    close.replaceChildren(icon('x-lg'));
    head.append(el('h2', '', 'Vínculo de módulo'), close);
    const form = el('form', 'meet-dialog-content meet-form');
    const search = field('Buscar pessoa', 'search', 'search', { placeholder: 'Nome ou e-mail' });
    const owner = field('Colaborador', 'owner', 'select');
    const assignment = field('Módulo para reuniões 1:1', 'assignment', 'select');
    const help = el('p', 'meet-module-help', 'O vínculo define com quem a pessoa pode agendar reuniões. As permissões de acesso são configuradas separadamente.');
    const fallback = el('p', 'meet-module-help');
    const out = el('p', 'meet-module-status');
    out.setAttribute('role', 'status');
    const retry = action('Tentar novamente', () => { if (people.length) void readAssignment(); else void readUsers(); });
    retry.hidden = true;
    const save = el('button', 'people-button people-button-primary', 'Salvar vínculo');
    save.type = 'submit';
    const cancel = action('Cancelar', () => { if (!saving) modal.close(); });
    const footer = el('div', 'meet-actions');
    footer.append(cancel, save);
    form.append(help, search.wrap, owner.wrap, assignment.wrap, fallback, out, retry, footer);
    modal.append(head, form);
    panel.append(modal);
    let people = [], selected = userId, original, readVersion = 0, saving = false;
    const current = () => !disposed && moduleDialog === modal && modal.open;
    function updateSave() {
      save.disabled = saving || assignment.input.disabled || assignment.input.value === original;
    }
    function populatePeople() {
      const query = search.input.value.trim().toLocaleLowerCase('pt-BR');
      const matches = people.filter(who => [who.name, who.email, who.username].some(value => value?.toLocaleLowerCase('pt-BR').includes(query)));
      const options = matches.map(who => {
        const label = [personOptionLabel(who), who.email || who.username, who.id === userId && 'Você', !who.active && 'Inativo'].filter(Boolean);
        return [who.id, label.join(' · ')];
      });
      selectOptions(owner.input, [['', options.length ? 'Selecione um colaborador' : 'Nenhum colaborador encontrado'], ...options], selected);
      if (owner.input.value !== selected) {
        selected = owner.input.value;
        void readAssignment();
      }
    }
    function reportError(error) {
      if (!current() || authError(error)) return;
      out.textContent = error.message || 'Não foi possível carregar o vínculo.';
      retry.hidden = false;
    }
    async function readUsers() {
      out.textContent = 'Carregando colaboradores…';
      retry.hidden = true;
      try {
        const { users } = await request('/users');
        if (!current()) return;
        people = users.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        search.input.disabled = owner.input.disabled = false;
        populatePeople();
        await readAssignment();
      } catch (error) { reportError(error); }
    }
    async function readAssignment() {
      const version = ++readVersion;
      retry.hidden = true;
      assignment.input.replaceChildren();
      assignment.input.disabled = save.disabled = true;
      original = undefined;
      const who = people.find(person => person.id === selected);
      fallback.textContent = '';
      if (!who) { out.textContent = 'Selecione um colaborador para consultar o vínculo.'; return; }
      out.textContent = 'Consultando vínculo…';
      try {
        const data = await request('/people/meeting-module/' + encodeURIComponent(selected));
        if (!current() || version !== readVersion) return;
        original = data.moduleId || '';
        selectOptions(assignment.input, [['', 'Sem vínculo específico'], ...data.modules.map(module => [module.id, module.label])], original);
        fallback.textContent = who.role === 'admin' ? 'Administradores precisam de um vínculo específico para agendar.' :
          'Sem vínculo específico, o agendamento considera os módulos já concedidos à pessoa.';
        assignment.input.disabled = false;
        out.textContent = '';
        updateSave();
      } catch (error) { if (version === readVersion) reportError(error); }
    }
    owner.input.onchange = () => { selected = owner.input.value; void readAssignment(); };
    search.input.oninput = populatePeople;
    assignment.input.onchange = updateSave;
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled || !selected || original === undefined) return;
      const moduleId = assignment.input.value || null;
      const label = people.find(person => person.id === selected).name;
      saving = search.input.disabled = owner.input.disabled = assignment.input.disabled = save.disabled = cancel.disabled = close.disabled = true;
      retry.hidden = true;
      out.textContent = 'Salvando vínculo…';
      try {
        await request('/people/meeting-module/' + encodeURIComponent(selected), { method: 'PUT', body: { moduleId } });
        if (!current()) return;
        colleagues = [];
        refreshFormParticipants?.();
        modal.close();
        pending((moduleId ? 'Vínculo de módulo atualizado para ' : 'Vínculo específico removido de ') + label + '.');
        await load();
      } catch (error) {
        if (current() && !authError(error)) out.textContent = error.message || 'Não foi possível salvar. Tente novamente.';
      } finally {
        saving = search.input.disabled = owner.input.disabled = assignment.input.disabled = cancel.disabled = close.disabled = false;
        updateSave();
      }
    };
    modal.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    modal.addEventListener('close', () => { if (moduleDialog === modal) moduleDialog = null; modal.remove(); }, { once: true });
    search.input.disabled = owner.input.disabled = assignment.input.disabled = save.disabled = true;
    modal.showModal();
    void readUsers();
  }
  function openDialog(title) {
    refreshFormParticipants = undefined;
    const head = el('header', 'people-dialog-header');
    const close = action('Fechar', () => { if (!busy) dialog.close(); }); close.className = 'people-icon-button';
    close.setAttribute('aria-label', 'Fechar'); close.replaceChildren(icon('x-lg'));
    head.append(el('h2', '', title), close);
    dialog.setAttribute('aria-label', title);
    const content = el('div', 'meet-dialog-content');
    dialogBody.replaceChildren(head, content);
    if (!dialog.open) dialog.showModal();
    return content;
  }
  function viewHistory(who) {
    const content = openDialog('Reuniões com ' + who.name);
    const history = items.filter(item => otherPerson(item).id === who.id).sort(sortTime).reverse();
    for (const item of history) {
      const button = action('', () => viewMeeting(item, who)); button.className = 'meet-history-item';
      button.append(el('strong','', dateTime(item)), el('small','', (item.category ? item.category + ' · ' : '') + statuses[item.status]));
      content.append(button);
    }
  }
  function viewMeeting(item, who) {
    const content = openDialog('Detalhes da reunião');
    content.append(meetingNames(el('strong', 'meet-subject'), item, true),
      el('p','', dateTime(item)), el('p','meet-muted',[statuses[item.status], item.category, frequencies[item.frequency]].filter(Boolean).join(' · ')));
    if (personal) {
      const topics = el('ol','meet-topics'); for (const text of item.topics) topics.append(el('li','',text));
      content.append(el('h3','','Pauta'), topics);
      if (item.notes) content.append(el('h3','','Observações'), el('p','meet-copy', item.notes));
    }
    const footer = el('div','meet-actions');
    if (who) footer.append(action('Voltar ao histórico', () => viewHistory(who)));
    if (personal && item.status === 'scheduled') {
      if (item.organizer.id === userId) footer.append(action('Cancelar reunião', () => confirmStatus(item, 'cancelled', who)));
      footer.append(action('Finalizar reunião', () => confirmStatus(item, 'completed', who), true));
    }
    content.append(footer);
  }
  function confirmStatus(item, status, who) {
    const cancel = status === 'cancelled';
    const content = openDialog(cancel ? 'Cancelar reunião' : 'Finalizar reunião');
    const summary = meetingNames(el('p'), item);
    summary.append(' · ' + dateTime(item));
    content.append(summary);
    if (item.seriesId) content.append(el('p','meet-muted', 'Esta alteração se aplica apenas ao encontro selecionado.'));
    const err = el('p','people-error'); err.setAttribute('role', 'alert');
    const footer = el('div','meet-actions');
    const back = action('Voltar', () => viewMeeting(item, who));
    const confirm = action(cancel ? 'Confirmar cancelamento' : 'Confirmar conclusão', async () => {
      if (busy) return; busy = back.disabled = confirm.disabled = true;
      try {
        const {item: updated} = await request(api + '/' + item.id, {method:'PATCH', body:{status}});
        if (disposed) return;
        items = items.map(entry => entry.id === updated.id ? updated : entry);
        render(); dialog.close(); pending(cancel ? 'Reunião cancelada.' : 'Reunião concluída.');
        if (!cancel) window.dispatchEvent(new Event('maxhub:points-change'));
      } catch (error) { if (!disposed && !authError(error)) err.textContent = error.message; }
      finally { busy = back.disabled = confirm.disabled = false; }
    }, true);
    footer.append(back, confirm); content.append(err, footer);
  }
  function editMeeting() {
    const content = openDialog('Criar reunião 1:1');
    const form = el('form','meet-form'); content.append(form);
    const collaborator = field('Colaborador *', 'participantId', 'select', {required:true});
    const empty = el('div', 'meet-module-warning');
    const reason = admin
      ? 'Defina o vínculo de módulo do organizador e confira se há outro colaborador ativo no mesmo módulo.'
      : 'Peça a um administrador para conferir seu vínculo de módulo e o de quem vai participar.';
    empty.append(el('strong', '', 'Nenhum colaborador disponível no seu módulo'), el('p', '', reason));
    if (admin) empty.append(action('Configurar vínculo de módulo', manageModule));
    const date = field('Data *','date','date',{required:true, value:localNow().slice(0,10)});
    const start = field('Início *','time','time',{required:true, value:'10:30'});
    const end = field('Fim *','endTime','time',{required:true, value:'11:30'});
    const when = el('div','meet-when'); when.append(date.wrap, start.wrap, end.wrap);
    const category = field('Categoria (opcional)','category','text',{maxLength:80, placeholder:'Ex.: Desenvolvimento'});
    const topics = el('fieldset','meet-agenda'); topics.append(el('legend','','Pauta da reunião *'));
    const topicList = el('div','meet-agenda-list');
    function addTopic(value = '') {
      if (topicList.children.length >= 30) return;
      const line = el('div','meet-agenda-row');
      const input = el('input'); Object.assign(input, {name:'topic', type:'text', required:true, maxLength:160, placeholder:'Escreva um tópico da pauta', value});
      input.setAttribute('aria-label','Tópico da pauta');
      const remove = action('Remover tópico', () => { line.remove(); if (!topicList.children.length) addTopic(); }); remove.className = 'people-icon-button'; remove.setAttribute('aria-label','Remover tópico'); remove.replaceChildren(icon('x-lg'));
      line.append(input, remove); topicList.append(line); return input;
    }
    addTopic();
    const suggestions = el('div','meet-suggestions');
    for (const text of ['Desafios da semana', 'Desenvolvimento', 'Próximos passos']) {
      const chip = action(text, () => {
        const empty = [...topicList.querySelectorAll('input')].find(input => !input.value.trim());
        if (empty) { empty.value = text; empty.focus(); }
        else addTopic(text)?.focus();
      });
      chip.className = 'meet-suggestion'; suggestions.append(chip);
    }
    topics.append(topicList, action('Adicionar tópico', () => addTopic()?.focus()), suggestions);
    const frequency = field('Recorrência','frequency','select'); selectOptions(frequency.input,Object.entries(frequencies));
    const count = field('Total de encontros','count','number',{min:2,max:52,value:4,required:true});
    count.wrap.hidden = count.input.disabled = true;
    frequency.input.addEventListener('change',()=> { count.wrap.hidden = count.input.disabled = frequency.input.value === 'none'; });
    const footer = el('div','meet-actions');
    const close = action('Cancelar',() => { if (!busy) dialog.close(); });
    const save = el('button','people-button people-button-primary','Criar reunião'); save.type = 'submit';
    const errorBox = el('p','people-error'); errorBox.setAttribute('role','alert');
    footer.append(close,save);
    form.append(collaborator.wrap,empty,when,category.wrap,topics,frequency.wrap,count.wrap,errorBox,footer);
    refreshFormParticipants = () => {
      const available = colleagues.length > 0;
      const choices = colleagues.map(who => [who.id, personOptionLabel(who) + ' · ' + who.modules.join(', ')]);
      selectOptions(collaborator.input, [['', available ? 'Selecione um colaborador' : 'Nenhum colaborador disponível'], ...choices], collaborator.input.value);
      collaborator.input.disabled = !available;
      empty.hidden = available;
      save.disabled = busy || !available;
    };
    refreshFormParticipants();
    form.addEventListener('submit',async e => {
      e.preventDefault(); if (busy || !colleagues.length || !collaborator.input.value) return;
      const body = Object.fromEntries(new FormData(form));
      body.topics = [...topicList.querySelectorAll('input')].map(input=>input.value.trim());
      delete body.topic;
      body.count = body.frequency === 'none' ? 1 : Number(body.count);
      if (body.endTime <= body.time || body.topics.some(t => !t)) {
        errorBox.textContent = body.endTime <= body.time ? 'O fim precisa ser posterior ao início.' : 'Preencha todos os tópicos da pauta.'; return;
      }
      busy = save.disabled = close.disabled = true; errorBox.textContent = '';
      try {
        await request(api,{ method:'POST', body });
        if (disposed) return;
        dialog.close();
        pending(body.count === 1 ? 'Reunião agendada.' : body.count + ' reuniões agendadas.');
        await load();
      } catch (error) { if (!disposed && !authError(error)) errorBox.textContent = error.message; }
      finally { busy = close.disabled = false; refreshFormParticipants?.(); }
    });
    if (colleagues.length) collaborator.input.focus(); else date.input.focus();
  }
  async function load() {
    const version = ++loadVersion;
    list.replaceChildren(el('p','meet-muted','Carregando agenda…'));
    try {
      const [meetings, people] = await Promise.all([request(personal ? api : api + '/overview'), personal ? request(api + '/colleagues') : Promise.resolve({items:[]})]);
      if (disposed || version !== loadVersion) return;
      items = meetings.items; colleagues = people.items; loaded = true;
      create.disabled = false; download.disabled = !items.some(item => upcoming(item, localNow()));
      updateOptions(); render(); refreshFormParticipants?.();
    } catch (error) {
      if (disposed || version !== loadVersion || authError(error)) return;
      list.replaceChildren(el('p','people-error',error.message), action('Tentar novamente',load));
    }
  }
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  void load();
  return () => {
    disposed = true;
    if (moduleDialog?.open) moduleDialog.close();
    if (dialog.open) dialog.close();
    panel.remove();
  };
}

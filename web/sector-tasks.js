const statuses = { open: 'A fazer', in_progress: 'Em andamento', done: 'Concluídas' };
const priorities = { low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const priorityOrder = ['urgent', 'high', 'normal', 'low'];
const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function node(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element;
}
function action(label, run, primary = false) {
  const button = node('button', 'button ' + (primary ? 'button-primary' : 'button-quiet'), label);
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
}
function checklistProgress(entries) {
  const done = entries.filter(entry => entry.done).length;
  const meter = node('progress');
  meter.max = entries.length;
  meter.value = done;
  meter.setAttribute('aria-label', 'Itens do checklist concluídos');
  const block = node('span', 'st-progress');
  block.append(node('span', '', 'Checklist · ' + done + '/' + entries.length), meter);
  return block;
}
function field(label, control) {
  const wrapper = node('label', 'st-field');
  wrapper.append(node('span', '', label), control);
  return wrapper;
}
function select(entries, value = '') {
  const control = node('select');
  control.append(...entries.map(([key, label]) => new Option(label, key)));
  control.value = value;
  return control;
}
const searchKey = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
const formatDate = date => date ? date.slice(0, 10).split('-').reverse().join('/') : 'Sem prazo';

export function taskAssignees(item, people = []) {
  const byId = new Map([...people, ...(item.responsiblePeople || [])].map(p => [p.id, p.name]));
  const ids = [...new Set((item.assigneeIds || [item.assigneeId, ...(item.memberIds || [])]).filter(Boolean))];
  return ids.map(id => ({ id, name: byId.get(id) || 'Colaborador indisponível' }));
}
export function sectorTaskUrl(module, id) {
  return '/setor/' + encodeURIComponent(module) + '?' + new URLSearchParams({ painel: 'tasks', atividade: id });
}

export function mountSectorTasks(root, { module, label, request, canCreate, canUpdate, onAuthError, onChange, linkedItemId }) {
  let disposed = false, version = 0, dialog, companyList = [], team = [], items = [], loaded = false;
  const boardPath = page => '/work-items?' + new URLSearchParams({ module, board: '1', page });
  const itemPath = id => '/work-items/' + encodeURIComponent(id);
  const canProspect = module === 'sucesso-do-cliente';
  const companyOf = item => companyList.find(c => c.cnpj === item.companyCnpj)?.name || item.companyCnpj || item.prospectName || 'Interna';
  const shell = node('section', 'st-workspace');
  const heading = node('header', 'st-heading');
  const title = node('div');
  title.append(node('p', 'eyebrow', label), node('h1', '', 'Tarefas'));
  const tools = node('div', 'st-actions');
  const refresh = action('Atualizar', () => void load());
  tools.append(refresh);
  const create = action('Nova tarefa', () => openEditor(), true);
  create.disabled = true;
  if (canCreate) tools.append(create);
  heading.append(title, tools);
  const filters = node('div', 'st-filters');
  const search = node('input');
  Object.assign(search, { type: 'search', placeholder: 'Título, empresa ou responsável' });
  const situation = select([['', 'Todas'], ...Object.entries(statuses)]);
  const priority = select([['', 'Todas'], ...Object.entries(priorities)]);
  const person = select([['', 'Todos']]);
  const company = select([['', 'Todas']]);
  filters.append(field('Buscar tarefa', search), field('Situação', situation), field('Prioridade', priority),
    field('Responsável', person), field('Empresa', company));
  const note = node('p', 'st-notice');
  note.setAttribute('role', 'status');
  const board = node('div', 'st-board');
  shell.append(heading, filters, note, board);
  root.replaceChildren(shell);

  function presentError(error, target) {
    if (disposed) return;
    if (error.status === 401) onAuthError?.(error);
    target.textContent = error.message || 'Não foi possível concluir a operação.';
  }
  async function load() {
    const sequence = ++version;
    refresh.disabled = true;
    note.textContent = 'Carregando tarefas…';
    try {
      const [first, companies] = await Promise.all([request(boardPath(1)), request('/companies')]);
      const all = new Map(first.items.map(item => [item.id, item]));
      let page = 1, more = first.hasMore;
      while (more && !disposed && sequence === version) {
        const result = await request(boardPath(++page));
        result.items.forEach(item => all.set(item.id, item));
        more = result.hasMore;
      }
      if (disposed || sequence !== version) return;
      items = [...all.values()];
      team = first.assignees || [];
      companyList = companies.companies || [];
      const users = new Map(team.map(p => [p.id, p.name]));
      items.forEach(item => taskAssignees(item, team).forEach(p => users.set(p.id, p.name)));
      function options(control, entries) {
        const previous = control.value;
        control.replaceChildren(...entries.map(([id, name]) => new Option(name, id)));
        if (entries.some(([id]) => id === previous)) control.value = previous;
      }
      options(person, [['', 'Todos'], ['none', 'Sem responsável'], ...[...users].sort((a,b) => a[1].localeCompare(b[1], 'pt-BR'))]);
      options(company, [['', 'Todas'], ['internal', 'Sem empresa vinculada'], ...companyList.map(c => [c.cnpj,c.name])]);
      create.disabled = false;
      note.textContent = '';
      draw();
      if (!loaded && idPattern.test(linkedItemId || '')) await openDetail(linkedItemId);
      loaded = true;
    } catch(error) { if (!disposed && sequence === version) presentError(error, note); }
    finally { if (!disposed && sequence === version) refresh.disabled = false; }
  }
  function draw() {
    const needle = searchKey(search.value.trim());
    const visible = items.filter(item => {
      const assignees = taskAssignees(item, team);
      return (!situation.value || situation.value === item.status) &&
        (!priority.value || priority.value === (item.priority || 'normal')) &&
        (!person.value || (person.value === 'none' ? !assignees.length : assignees.some(p => p.id === person.value))) &&
        (!company.value || (company.value === 'internal' ? !item.companyCnpj : company.value === item.companyCnpj)) &&
        (!needle || searchKey([item.title, item.description, companyOf(item), ...assignees.map(p => p.name)].join(' ')).includes(needle));
    }).sort((a, b) => priorityOrder.indexOf(a.priority || 'normal') - priorityOrder.indexOf(b.priority || 'normal') ||
      (a.dueAt || '9999').localeCompare(b.dueAt || '9999') || a.title.localeCompare(b.title, 'pt-BR'));
    board.replaceChildren();
    for (const [status, name] of Object.entries(statuses)) {
      const tasks = visible.filter(item => item.status === status);
      if (situation.value && status !== situation.value) continue;
      const column = node('section', 'st-column');
      column.dataset.status = status;
      const h = node('header');
      h.append(node('h2', '', name), node('span', 'st-count', tasks.length));
      column.append(h);
      for (const item of tasks) {
        const card = action('', () => openDetail(item.id));
        card.className = 'st-card'; card.draggable = canUpdate;
        card.setAttribute('aria-label', 'Ver tarefa ' + item.title);
        card.ondragstart = e => { if (canUpdate) e.dataTransfer.setData('text/plain', item.id); };

        const info = node('span', 'st-meta');
        const urgency = node('span', 'st-priority', priorities[item.priority || 'normal']);
        urgency.dataset.priority = item.priority || 'normal';
        info.append(urgency, node('span', '', formatDate(item.dueAt)));
        card.append(info, node('strong', '', item.title), node('span', 'st-company', companyOf(item)));
        if (item.description) card.append(node('span', 'st-excerpt', item.description));
        if (item.checklist?.length) card.append(checklistProgress(item.checklist));
        const names = taskAssignees(item, team).map(p => p.name);
        card.append(node('span', 'st-people', names.length ? names.join(', ') : 'Sem responsável'));
        column.append(card);
      }
      if (!tasks.length) column.append(node('p', 'st-empty', 'Nenhuma tarefa nesta etapa.'));
      if (canUpdate) {
        column.ondragover = e => e.preventDefault();
        column.ondrop = async e => {
          e.preventDefault();
          const item = items.find(row => row.id === e.dataTransfer.getData('text/plain'));
          if (!item || item.status === status) return;
          try {
            const {item: updated} = await request(itemPath(item.id), { method:'PATCH', body:{status,expectedUpdatedAt:item.updatedAt} });
            if (!disposed) { upsert(updated); onChange?.(); }
          } catch(error) { presentError(error, note); }
        };
      }
      board.append(column);
    }
  }
  function upsert(item) {
    const index = items.findIndex(row => row.id === item.id);
    if (index < 0) items.unshift(item);
    else items[index] = item;
    draw();
  }
  function popup(caption) {
    if (dialog?.open) dialog.close();
    const panel = node('dialog', 'st-dialog');
    panel.setAttribute('aria-label', caption);
    const bar = node('header', 'st-dialog-head');
    const close = action('Fechar', () => { if (!panel.dataset.saving) panel.close(); });
    bar.append(node('h2', '', caption), close);
    panel.append(bar);
    panel.addEventListener('cancel', e => { if (panel.dataset.saving) e.preventDefault(); });
    panel.addEventListener('close', () => { panel.remove(); if (dialog === panel) dialog = null; }, { once:true });
    shell.append(panel);
    dialog = panel;
    panel.showModal();
    return panel;
  }
  async function openDetail(id) {
    const panel = popup('Detalhes da tarefa');
    const content = node('div', 'st-dialog-body', 'Carregando tarefa…');
    panel.append(content);
    try {
      const {
        item,
        history
      } = await request(itemPath(id));
      if (disposed || panel !== dialog || !panel.open) return;
      if (item.module !== module) throw new Error('Esta tarefa pertence a outro setor.');
      content.replaceChildren(node('h3', 'st-detail-title', item.title));
      const facts = node('dl', 'st-facts');
      for (const [term, value] of [['Situação', statuses[item.status]], ['Prioridade', priorities[item.priority || 'normal']], ['Prazo', formatDate(item.dueAt)], ['Empresa', companyOf(item)], ['Responsáveis', taskAssignees(item, team).map(p => p.name).join(', ') || 'Sem responsável']]) {
        const cell = node('div');
        cell.append(node('dt', '', term), node('dd', '', value));
        facts.append(cell);
      }
      const layout = node('div', 'st-detail-layout');
      const notes = node('section', 'st-detail-notes');
      layout.append(notes, facts);
      content.append(layout);
      notes.append(node('h4', '', 'Descrição e observações'), node('p', 'st-description', item.description || 'Sem descrição.'));
      if (item.checklist?.length) {
        const list = node('ul', 'st-read-checklist');
        for (const entry of item.checklist) list.append(node('li', '', (entry.done ? '✓ ' : '○ ') + entry.title));
        notes.append(checklistProgress(item.checklist), list);
      }
      if (history?.length) {
        const events = node('details', 'st-history');
        events.append(node('summary', '', 'Histórico da tarefa'));
        const list = node('ul');
        for (const event of history) {
          const time = new Date(event.at);
          const when = Number.isFinite(+time) ? time.toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo'
          }) : '';
          list.append(node('li', '', [when, event.actorName, event.action === 'create' ? 'Criação' : 'Atualização'].filter(Boolean).join(' · ')));
        }
        events.append(list);
        content.append(events);
      }
      const tools = node('div', 'st-actions');
      const output = node('output', 'st-notice');
      const fallback = node('input');
      fallback.readOnly = true;
      fallback.hidden = true;
      fallback.setAttribute('aria-label', 'Link para compartilhar');
      tools.append(action('Compartilhar link', async () => {
        const url = new URL(sectorTaskUrl(module, item.id), location.origin).href;
        try {
          await navigator.clipboard.writeText(url);
          output.textContent = 'Link copiado.';
        } catch {
          fallback.hidden = false;
          fallback.value = url;
          fallback.focus();
          fallback.select();
          output.textContent = 'Copie o link selecionado.';
        }
      }));
      if (canUpdate) tools.append(action('Editar tarefa', () => openEditor(item), true));
      tools.classList.add('st-detail-actions');
      content.append(tools, output, fallback);
    } catch (error) {
      if (panel === dialog) presentError(error, content);
    }
  }
  function openEditor(item) {
    if (item ? !canUpdate : !canCreate) return;
    const panel = popup(item ? 'Editar tarefa' : 'Nova tarefa');
    const form = node('form', 'st-dialog-body');
    const group = node('fieldset', 'st-editor');
    const title = node('input');
    Object.assign(title, {
      required: true,
      minLength: 3,
      maxLength: 200,
      value: item?.title || ''
    });
    const noteField = node('textarea');
    Object.assign(noteField, {
      rows: 4,
      maxLength: 2000,
      value: item?.description || ''
    });
    const status = select(Object.entries(statuses), item?.status || 'open');
    const urgency = select(Object.entries(priorities), item?.priority || 'normal');
    const due = node('input');
    Object.assign(due, {
      type: 'date',
      value: item?.dueAt || ''
    });
    const schedule = node('div', 'st-grid');
    schedule.append(field('Situação', status), field('Prioridade', urgency), field('Prazo', due));
    const details = node('section', 'st-stage');
    const assignment = node('section', 'st-stage');
    const planning = node('section', 'st-stage');
    details.append(field('Título *', title), schedule, field('Descrição e observações', noteField));
    group.append(details, assignment, planning);
    const companyPicker = select([['', 'Tarefa interna'], ...companyList.map(c => [c.cnpj, c.name]), ...(canProspect ? [['prospect', 'Empresa em cadastro']] : [])], item?.companyCnpj || (canProspect && item?.prospectName ? 'prospect' : ''));
    companyPicker.disabled = Boolean(item);
    const prospect = node('input');
    Object.assign(prospect, {
      maxLength: 160,
      value: item?.prospectName || ''
    });
    const prospectField = field('Nome da empresa em cadastro', prospect);
    assignment.append(field('Empresa', companyPicker), prospectField);
    const original = new Map(taskAssignees(item || {}, team).map(person => [person.id, person.name]));
    const selected = new Set(original.keys());
    const members = node('fieldset', 'st-members');
    members.append(node('legend', '', 'Responsáveis'));
    const find = node('input');
    Object.assign(find, {
      type: 'search',
      placeholder: 'Buscar por nome'
    });
    find.setAttribute('aria-label', 'Buscar responsáveis');
    const chips = node('div', 'st-selected'),
      options = node('div', 'st-options'),
      peopleError = node('p', 'st-notice');
    const retry = action('Carregar responsáveis', () => refreshPeople());
    retry.hidden = true;
    members.append(chips, find, options, peopleError, retry);
    assignment.append(members);
    let available = team,
      pickerVersion = 0,
      peopleReady = false;
    function drawPeople() {
      chips.replaceChildren();
      options.replaceChildren();
      for (const id of selected) {
        const name = available.find(p => p.id === id)?.name || original.get(id) || team.find(p => p.id === id)?.name || 'Colaborador indisponível';
        const remove = action(name + ' ×', () => {
          selected.delete(id);
          drawPeople();
        });
        remove.setAttribute('aria-label', 'Remover responsável ' + name);
        chips.append(remove);
      }
      if (!selected.size) chips.append(node('small', '', 'Sem responsável selecionado.'));
      const needle = searchKey(find.value.trim());
      for (const p of available.filter(p => searchKey(p.name).includes(needle))) {
        const row = node('label', 'st-option'),
          check = node('input');
        Object.assign(check, {
          type: 'checkbox',
          checked: selected.has(p.id)
        });
        check.onchange = () => {
          if (check.checked && selected.size >= 31) {
            check.checked = false;
            peopleError.textContent = 'Selecione até 31 responsáveis.';
            return;
          }
          if (check.checked) selected.add(p.id);else selected.delete(p.id);
          peopleError.textContent = '';
          drawPeople();
        };
        row.append(check, node('span', '', p.name));
        options.append(row);
      }
      if (!options.children.length && peopleReady) options.append(node('small', '', 'Nenhum colaborador disponível nesta seleção.'));
    }
    async function refreshPeople() {
      const sequence = ++pickerVersion;
      const cnpj = companyPicker.value === 'prospect' ? '' : companyPicker.value;
      prospectField.hidden = companyPicker.value !== 'prospect';
      prospect.required = !prospectField.hidden;
      peopleReady = false;
      retry.hidden = true;
      peopleError.textContent = cnpj ? 'Consultando responsáveis com acesso à empresa…' : '';
      available = [];
      drawPeople();
      try {
        const people = cnpj ? (await request(boardPath(1) + '&companyCnpj=' + encodeURIComponent(cnpj))).assignees : team;
        if (disposed || dialog !== panel || sequence !== pickerVersion) return;
        available = people || [];
        peopleReady = true;
        peopleError.textContent = '';
        drawPeople();
      } catch (error) {
        if (disposed || dialog !== panel || sequence !== pickerVersion) return;
        presentError(error, peopleError);
        retry.hidden = false;
      }
    }
    find.oninput = drawPeople;
    companyPicker.onchange = refreshPeople;
    const checklist = node('fieldset', 'st-members');
    checklist.append(node('legend', '', 'Checklist'));
    const lines = node('div', 'st-checklist');
    const add = action('Adicionar item', () => {
      if (lines.children.length < 30) addCheck().focus();
    });
    function addCheck(entry = {}) {
      const line = node('div', 'st-check-line');
      if (entry.id) line.dataset.id = entry.id;
      const done = node('input');
      Object.assign(done, {
        type: 'checkbox',
        checked: Boolean(entry.done)
      });
      done.setAttribute('aria-label', 'Item concluído');
      const text = node('input');
      Object.assign(text, {
        value: entry.title || '',
        maxLength: 140,
        required: true,
        placeholder: 'Descrição do item'
      });
      text.setAttribute('aria-label', 'Descrição do item de checklist');
      line.append(done, text, action('Remover', () => {
        line.remove();
        add.disabled = false;
      }));
      lines.append(line);
      add.disabled = lines.children.length >= 30;
      return text;
    }
    (item?.checklist || []).forEach(addCheck);
    checklist.append(lines, add);
    planning.append(checklist);
    const message = node('p', 'st-notice');
    message.setAttribute('role', 'alert');
    const foot = node('footer', 'st-actions'),
      save = node('button', 'button button-primary', 'Salvar tarefa');
    save.type = 'submit';
    foot.append(action('Cancelar', () => {
      if (!panel.dataset.saving) panel.close();
    }), save);
    const stages = [details, assignment, planning];
    const labels = ['Dados da tarefa', 'Responsáveis', 'Checklist'];
    const steps = node('div', 'st-steps');
    steps.setAttribute('role', 'group');
    steps.setAttribute('aria-label', 'Etapas da tarefa');
    let activeStep = 0;
    const back = action('Voltar', () => showStep(activeStep - 1));
    const forward = action('Continuar', () => goTo(activeStep + 1), true);
    foot.insertBefore(back, save);
    foot.insertBefore(forward, save);
    const tabs = labels.map((label, index) => action(label, () => goTo(index)));
    steps.append(...tabs);
    function showStep(index) {
      activeStep = index;
      stages.forEach((stage, i) => {
        stage.hidden = i !== index;
        if (i === index) tabs[i].setAttribute('aria-current', 'step');
        else tabs[i].removeAttribute('aria-current');
      });
      back.hidden = index === 0;
      forward.hidden = index === stages.length - 1;
      save.hidden = !forward.hidden;
      tabs[index].focus();
    }
    function goTo(index) {
      if (panel.dataset.saving) return;
      for (let i = 0; i < index; i++) {
        const invalid = stages[i].querySelector(':is(input,select,textarea):invalid');
        if (invalid) { showStep(i); invalid.reportValidity(); return; }
      }
      showStep(index);
    }
    form.noValidate = true;
    showStep(0);
    form.append(steps, group, message, foot);
    panel.append(form);
    void refreshPeople();
    title.focus();
    form.onsubmit = async e => {
      e.preventDefault();
      if (panel.dataset.saving) return;
      if (activeStep < stages.length - 1) { goTo(activeStep + 1); return; }
      const invalidControl = form.querySelector(':is(input,select,textarea):invalid');
      if (invalidControl) {
        showStep(stages.indexOf(invalidControl.closest('.st-stage')));
        invalidControl.reportValidity();
        return;
      }
      if (!peopleReady) {
        showStep(1);
        message.textContent = 'Aguarde a lista de responsáveis ou tente carregá-la novamente.';
        return;
      }
      const invalid = [...selected].find(id => !available.some(p => p.id === id) && !original.has(id));
      if (invalid) {
        showStep(1);
        message.textContent = 'Remova os responsáveis sem acesso à empresa selecionada.';
        return;
      }
      const body = {
        title: title.value.trim(),
        description: noteField.value.trim(),
        dueAt: due.value || null,
        status: status.value,
        priority: urgency.value,
        checklist: [...lines.children].map(line => ({
          ...(line.dataset.id ? {
            id: line.dataset.id
          } : {}),
          title: line.children[1].value.trim(),
          done: line.children[0].checked
        }))
      };
      const originalIds = [...original.keys()],
        newIds = [...selected];
      if (!item || JSON.stringify(originalIds) !== JSON.stringify(newIds)) body.assigneeIds = newIds;
      if (canProspect && companyPicker.value === 'prospect') body.prospectName = prospect.value.trim();
      if (item) body.expectedUpdatedAt = item.updatedAt;else Object.assign(body, {
        module,
        companyCnpj: companyPicker.value === 'prospect' ? null : companyPicker.value || null
      });
      panel.dataset.saving = 'true';
      group.disabled = back.disabled = save.disabled = true;
      message.textContent = '';
      try {
        const {
          item: updated
        } = await request(item ? itemPath(item.id) : '/work-items', {
          method: item ? 'PATCH' : 'POST',
          body
        });
        if (disposed || dialog !== panel) return;
        upsert(updated);
        panel.close();
        note.textContent = 'Tarefa salva.';
        onChange?.();
      } catch (error) {
        if (dialog === panel) presentError(error, message);
      } finally {
        delete panel.dataset.saving;
        group.disabled = back.disabled = save.disabled = false;
      }
    };
  }
  search.oninput = draw;
  for (const control of [situation, priority, person, company]) control.onchange = draw;
  void load();
  return () => {
    disposed = true;
    if (dialog?.open) dialog.close();
    shell.remove();
  };
}

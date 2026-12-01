const endpoint = '/maxhub/objectives';
const levels = { company: 'Corporativo', team: 'Equipe', individual: 'Individual' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const icon = name => `<i class="bi bi-${name}" aria-hidden="true"></i>`;
const option = (value, label, selected) => `<option value="${escape(value)}"${selected === value ? ' selected' : ''}>${escape(label)}</option>`;
const date = value => value ? value.split('-').reverse().join('/') : 'Não informada';
const meter = value => `<progress class="people-progress" max="100" value="${value}" aria-label="Progresso de ${value}%"></progress>`;
const button = (action, label, symbol, primary = false, id = '') => `<button type="button" class="people-button${primary ? ' people-button-primary' : ''}" data-action="${action}" data-id="${escape(id)}">${symbol ? icon(symbol) : ''}${escape(label)}</button>`;
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
const empty = (text, symbol) => `<div class="people-empty"><span class="people-empty-mark">${icon(symbol)}</span><p>${escape(text)}</p></div>`;

export function objectiveChains(items, links) {
  const byId = new Map(items.map(item => [item.id, item]));
  const next = new Map(), hasPrevious = new Set(), seen = new Set(), chains = [];
  for (const { from, to } of links) {
    if (byId.has(from) && byId.has(to)) { next.set(from, to); hasPrevious.add(to); }
  }
  for (const item of [...items.filter(i => !hasPrevious.has(i.id)), ...items]) {
    const chain = [];
    for (let id = item.id; byId.has(id) && !seen.has(id); id = next.get(id)) {
      chain.push(byId.get(id));
      seen.add(id);
    }
    if (chain.length) chains.push(chain);
  }
  return chains;
}

export function mountMaxHubObjectives(root, { request, onAuthError }) {
  let data, alive = true, page = 'list', dialog, requestNo = 0;
  const filter = { area: '', ownerId: '', activity: '', term: '' };
  const view = document.createElement('section');
  view.className = 'people-workspace maxhub-people objective-workspace';
  root.replaceChildren(view);
  const person = id => data.people.find(item => item.id === id)?.name || 'Colaborador indisponível';
  const area = id => data.areas.find(item => item.id === id)?.label || 'Sem área';
  const goal = id => data.items.find(item => item.id === id);
  const state = item => item.progress === 100 ? 'Concluído' : !item.active ? 'Inativo' : item.progress ? 'Em andamento' : 'Planejado';
  const tag = (text, tone = '') => `<span class="objective-tag ${tone}">${escape(text)}</span>`;

  function errorMessage(error) {
    if (error.status === 401) onAuthError?.(error);
    return error.message || 'Não foi possível concluir a operação.';
  }

  async function refresh() {
    const seq = ++requestNo;
    let next;
    try { next = await request(endpoint); }
    catch (error) {
      if (alive && seq === requestNo) {
        close();
        view.innerHTML = `<div class="people-empty" role="alert"><p>${escape(errorMessage(error))}</p>${button('reload', 'Tentar novamente', 'arrow-clockwise')}</div>`;
      }
      return false;
    }
    if (!alive || seq !== requestNo) return false;
    data = next;
    render();
    return true;
  }

  function close() {
    if (dialog) { dialog.close(); dialog.remove(); dialog = undefined; }
  }

  function open(title, content, { wide = false, description = '' } = {}) {
    close();
    dialog = document.createElement('dialog');
    dialog.className = 'people-dialog objective-dialog' + (wide ? ' objective-dialog-wide' : '');
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<header class="people-dialog-header"><div><h2>${escape(title)}</h2>${description ? '<p>' + escape(description) + '</p>' : ''}</div><button type="button" class="people-icon-button" data-action="close" aria-label="Fechar">${icon('x-lg')}</button></header>${content}`;
    view.append(dialog);
    dialog.addEventListener('cancel', event => {
      if (dialog.matches('[data-saving="true"]') || dialog.querySelector('[data-saving="true"]')) { event.preventDefault(); return; }
      const old = dialog;
      queueMicrotask(() => { if (dialog === old && !old.open) close(); });
    });
    dialog.showModal();
    return dialog;
  }

  function filtered() {
    const needle = normalize(filter.term.trim());
    return data.items.filter(item => item.progress < 100 && (!filter.area || item.area === filter.area) &&
      (!filter.ownerId || item.ownerId === filter.ownerId) && (!filter.activity || item.active === (filter.activity === 'active')) &&
      (!needle || normalize([item.title, item.description, ...item.tags].join(' ')).includes(needle)));
  }

  function listRow(item) {
    return `<button type="button" class="objective-row" data-id="${escape(item.id)}" data-action="details">
      <span class="objective-row-title"><strong>${escape(item.title)}</strong><span>${tag(state(item), item.progress === 100 ? 'complete' : '')}${item.privacy === 'private' ? tag('Privado') : ''}${item.tags.slice(0, 3).map(label => tag(label)).join('')}</span></span>
      <span class="objective-owner">${icon('person')} ${escape(person(item.ownerId))}</span>
      <span class="objective-progress">${meter(item.progress)}<b>${item.progress}%</b></span>${icon('chevron-right')}</button>`;
  }

  function list() {
    const groups = new Map();
    for (const item of filtered()) {
      if (!groups.has(item.area)) groups.set(item.area, []);
      groups.get(item.area).push(item);
    }
    const result = view.querySelector('[data-results]');
    result.innerHTML = [...groups].sort(([a], [b]) => area(a).localeCompare(area(b), 'pt-BR')).map(([id, items]) =>
      `<section class="objective-group"><h3>${escape(area(id))}<small>${items.length}</small></h3>${items.map(listRow).join('')}</section>`).join('') ||
      empty(data.items.some(i => i.progress < 100) ? 'Nenhum objetivo corresponde aos filtros.' : 'Nenhum objetivo em aberto.', 'graph-up');
  }

  function map() {
    const body = objectiveChains(data.items, data.links).map(chain => `<ol class="objective-chain">${chain.map(item =>
      `<li><button type="button" class="objective-node" data-action="details" data-id="${escape(item.id)}">${tag(area(item.area))}
        <strong>${escape(item.title)}</strong><small>${escape(person(item.ownerId))}</small>
        <span class="objective-progress">${meter(item.progress)}<b>${item.progress}%</b></span>${tag(state(item), item.progress === 100 ? 'complete' : '')}</button></li>`).join('')}</ol>`).join('');
    return `<section class="objective-map"><header><h3>Mapa de objetivos</h3>${data.items.filter(i => i.canEdit).length > 1 ? button('connect', 'Conectar objetivos', 'link-45deg') : ''}</header>
      <div class="objective-canvas" tabindex="0" aria-label="Cadeias de objetivos">${body || empty('Crie o primeiro objetivo para iniciar o mapa.', 'diagram-3')}</div></section>`;
  }

  function render() {
    close();
    const active = data.items.filter(i => i.active && i.progress < 100);
    const completed = data.items.filter(i => i.progress === 100);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const stats = [['Em aberto', active.length], ['Progresso médio', (active.length ? Math.round(active.reduce((sum, i) => sum + i.progress, 0) / active.length) : 0) + '%'],
      ['Prazo vencido', active.filter(i => i.dueAt && i.dueAt < today).length], ['Concluídos', completed.length]];
    const owners = [...new Set(data.items.map(i => i.ownerId))].sort((a, b) => person(a).localeCompare(person(b), 'pt-BR'));
    view.innerHTML = `<header class="objective-heading"><div class="objective-identity"><span class="maxpeople-heading-mark">${icon('graph-up')}</span><h2>Gestão de objetivos</h2></div>
      <div class="objective-actions">${button('toggle', page === 'map' ? 'Lista de objetivos' : 'Mapa de objetivos', page === 'map' ? 'list-task' : 'diagram-3')}
      ${button('create', 'Novo objetivo', 'plus-lg', true)}</div></header>
      <div class="people-stats">${stats.map(([label, value]) => `<div class="people-stat"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
      ${page === 'map' ? map() : `<div class="objective-filters">
        <label class="people-field">Buscar objetivo<input data-filter="term" type="search" placeholder="Título ou etiqueta" value="${escape(filter.term)}"></label>
        <label class="people-field">Área<select data-filter="area">${option('', 'Todas as áreas', filter.area)}${data.areas.map(a => option(a.id, a.label, filter.area)).join('')}</select></label>
        <label class="people-field">Responsável<select data-filter="ownerId">${option('', 'Todos', filter.ownerId)}${owners.map(id => option(id, person(id), filter.ownerId)).join('')}</select></label>
        <label class="people-field">Atividade<select data-filter="activity">${option('', 'Todas', filter.activity)}${option('active', 'Ativo', filter.activity)}${option('inactive', 'Inativo', filter.activity)}</select></label></div><div data-results></div>`}
      <footer class="objective-archive">${button('archive', 'Objetivos concluídos (' + completed.length + ')', 'folder2-open')}</footer>`;
    if (page === 'list') list();
  }

  const field = (label, control) => `<label class="people-field">${label}${control}</label>`;
  function teamPicker(key, label, selected, locked) {
    const options = data.people.filter(p => p.active || selected.includes(p.id));
    return `<details class="objective-picker"><summary>${label} <span data-count>${selected.length}</span></summary><div>
      <input class="objective-person-search" type="search" placeholder="Buscar por nome" aria-label="Buscar em ${label}">
      <div class="objective-person-list">${options.map(p => `<label><input type="checkbox" name="${key}" value="${escape(p.id)}"${selected.includes(p.id) ? ' checked' : ''}${locked ? ' disabled' : ''}><span>${escape(p.name)}${p.active ? '' : ' · inativo'}</span></label>`).join('')}</div></div></details>`;
  }

  function edit(item) {
    const fields = item || { title: '', description: '', privacy: 'private', hierarchy: 'individual', active: true,
      area: '', startAt: '', dueAt: '', progress: 0, ownerId: data.me, tags: [], contributors: [], viewers: [], editors: [] };
    const locked = Boolean(item && !item.canManage);
    const lock = locked ? ' disabled' : '';
    const form = open(item ? 'Editar objetivo' : 'Novo objetivo', `<form data-form="edit" data-id="${escape(item?.id)}"><div class="people-fields">
      ${field('Nome do objetivo *', `<input name="title" maxlength="160" required value="${escape(fields.title)}">`)}
      ${field('Descrição do objetivo', `<textarea name="description" rows="3" maxlength="2000">${escape(fields.description)}</textarea>`)}
      <div class="objective-grid">
      ${field('Atividade', `<select name="active">${option('active', 'Ativo', fields.active ? 'active' : '')}${option('inactive', 'Inativo', fields.active ? '' : 'inactive')}</select>`)}
      ${field('Responsável *', `<select name="ownerId" required${lock}>${data.people.filter(p => p.active || p.id === fields.ownerId).map(p => option(p.id, p.name, fields.ownerId)).join('')}</select>`)}
      ${field('Área do objetivo', `<select name="area">${option('', 'Sem área', fields.area)}${data.areas.map(a => option(a.id, a.label, fields.area)).join('')}</select>`)}
      ${field('Hierarquia', `<select name="hierarchy">${Object.entries(levels).map(([k, v]) => option(k, v, fields.hierarchy)).join('')}</select>`)}
      ${field('Data inicial', `<input type="date" name="startAt" value="${escape(fields.startAt)}">`)}
      ${field('Data final', `<input type="date" name="dueAt" value="${escape(fields.dueAt)}" min="${escape(fields.startAt)}">`)}
      ${field('Privacidade', `<select name="privacy"${lock}>${option('private', 'Privado', fields.privacy)}${option('public', 'Público', fields.privacy)}</select>`)}
      ${field('Progresso (%)', `<input type="number" min="0" max="100" required name="progress" value="${fields.progress}">`)}</div>
      ${field('Etiquetas', `<input name="tags" value="${escape(fields.tags.join(', '))}" placeholder="Desenvolvimento, Corporativo">`)}
      ${teamPicker('contributors', 'Contribuintes', fields.contributors, locked)}
      ${teamPicker('viewers', 'Pessoas que podem visualizar', fields.viewers, locked)}
      ${teamPicker('editors', 'Colaboradores que podem editar', fields.editors, locked)}
      <p class="people-privacy-note">Objetivos privados são visíveis para o criador, o responsável e os colaboradores selecionados.</p>
      </div><p class="people-error" role="alert"></p><footer class="people-dialog-actions">${button('close', 'Cancelar')}<button class="people-button people-button-primary" type="submit">Salvar objetivo</button></footer></form>`,
    { wide: true, description: 'Que resultado você deseja alcançar?' });
    form.querySelector('[name="startAt"]').addEventListener('input', event => { form.querySelector('[name="dueAt"]').min = event.target.value; });
  }

  function connect(source = '') {
    const editable = data.items.filter(i => i.canEdit);
    const sources = editable.filter(i => !data.links.some(edge => edge.from === i.id));
    const targets = editable.filter(i => !data.links.some(edge => edge.to === i.id));
    if (!sources.some(i => i.id === source)) source = '';
    const sel = (name, label, items, selected) => field(label, `<select name="${name}" required>${option('', 'Selecione', selected)}${items.map(i => option(i.id, i.title, selected)).join('')}</select>`);
    const panel = open('Conectar objetivos', `<form data-form="connect"><div class="people-fields">${sel('from', 'Objetivo de origem', sources, source)}${sel('to', 'Próximo objetivo', targets, '')}</div>
      <p class="people-error" role="alert"></p><footer class="people-dialog-actions">${button('close', 'Cancelar')}<button class="people-button people-button-primary">Conectar</button></footer></form>`,
    { description: 'Escolha a ordem dos objetivos na cadeia.' });
    const from = panel.querySelector('[name="from"]'), to = panel.querySelector('[name="to"]');
    const previous = new Map(data.links.map(edge => [edge.to, edge.from]));
    function availableTargets() {
      const ancestors = new Set();
      for (let id = from.value; id && !ancestors.has(id); id = previous.get(id)) ancestors.add(id);
      for (const entry of to.options) entry.disabled = ancestors.has(entry.value);
      if (ancestors.has(to.value)) to.value = '';
    }
    availableTargets();
    from.addEventListener('change', availableTargets);
  }

  function archive() {
    const archived = data.items.filter(i => i.progress === 100);
    open('Objetivos concluídos', `<div class="objective-archive-list">${archived.length ? archived.map(listRow).join('') : empty('Os objetivos aparecem aqui ao atingirem 100% de progresso.', 'check2')}</div>`, { wide: true });
  }

  function checkIn(item) {
    open('Registrar check-in', `<form data-form="check-in" data-id="${escape(item.id)}"><div class="people-fields">
      ${field('Progresso (%)', `<input type="number" min="0" max="100" name="progress" value="${item.progress}" required>`)}
      ${field('Observações', '<textarea name="notes" maxlength="2000" rows="3"></textarea>')}
      </div><p class="people-error" role="alert"></p><footer class="people-dialog-actions">${button('details', 'Voltar', '', false, item.id)}<button class="people-button people-button-primary">Salvar check-in</button></footer></form>`,
    { description: item.title });
  }

  async function details(item) {
    const names = ids => ids.map(person).join(', ') || 'Nenhum';
    const attributes = [['Responsável', person(item.ownerId)], ['Criado por', person(item.creatorId)], ['Área', area(item.area)],
      ['Hierarquia', levels[item.hierarchy]], ['Data inicial', date(item.startAt)], ['Data final', date(item.dueAt)],
      ['Atividade', item.active ? 'Ativo' : 'Inativo'], ['Privacidade', item.privacy === 'private' ? 'Privado' : 'Público'],
      ['Contribuintes', names(item.contributors)], ['Pessoas que podem visualizar', item.privacy === 'public' ? 'Toda a equipe' : names(item.viewers)],
      ['Colaboradores que podem editar', names(item.editors)], ['Etiquetas', item.tags.join(', ') || 'Nenhuma']];
    const links = data.links.filter(edge => edge.from === item.id || edge.to === item.id);
    const panel = open(item.title, `<div class="people-fields"><div class="objective-detail-state">${tag(state(item))}<span class="objective-progress">${meter(item.progress)}<b>${item.progress}%</b></span></div>
      ${item.description ? '<p class="people-description">' + escape(item.description) + '</p>' : ''}
      <dl class="objective-attributes">${attributes.map(([k, v]) => '<div><dt>' + escape(k) + '</dt><dd>' + escape(v) + '</dd></div>').join('')}</dl>
      ${links.length ? `<section><h3>Conexões</h3>${links.map(edge => {
        const next = edge.from === item.id, neighbor = goal(next ? edge.to : edge.from);
        return `<div class="objective-link"><span>${next ? 'Próximo' : 'Anterior'}</span>${button('details', neighbor.title, '', false, neighbor.id)}
          ${neighbor.canEdit && item.canEdit ? `<button class="people-button" type="button" data-action="unlink" data-from="${escape(edge.from)}" data-to="${escape(edge.to)}" data-id="${escape(item.id)}">Desconectar</button>` : ''}</div>`;
      }).join('')}</section>` : ''}
      <section><h3>Histórico de check-ins</h3><div data-history role="status">Carregando…</div></section></div><p class="people-error" role="alert"></p>
      <footer class="people-dialog-actions">${item.canEdit ? button('edit', 'Editar objetivo', '', false, item.id) + button('check-in', 'Registrar check-in', 'check2', true, item.id) : button('close', 'Fechar')}</footer>`, { wide: true });
    try {
      const { items } = await request(endpoint + '/' + item.id + '/check-ins');
      if (panel !== dialog || !alive) return;
      panel.querySelector('[data-history]').innerHTML = items.length ? '<ol class="objective-history">' + items.map(h => `<li><strong>${escape(date(h.day))} · ${Number(h.progress)}%</strong>${h.notes ? '<p>' + escape(h.notes) + '</p>' : ''}</li>`).join('') + '</ol>' : 'Nenhum check-in registrado.';
    } catch (error) { if (alive && panel === dialog) panel.querySelector('[data-history]').textContent = errorMessage(error); }
  }

  async function mutate(form, operation, after) {
    if (form.dataset.saving === 'true') return;
    form.dataset.saving = 'true';
    const panel = dialog;
    for (const el of panel.querySelectorAll('button')) el.disabled = true;
    const errorBox = form.querySelector('[role="alert"]');
    errorBox.textContent = '';
    try {
      const result = await operation();
      if (!alive) return;
      if (await refresh()) after?.(result);
    } catch (error) {
      if (alive && form.isConnected) {
        errorBox.textContent = errorMessage(error);
        for (const el of panel.querySelectorAll('button')) el.disabled = false;
        form.dataset.saving = '';
        if (error.status === 409 && form.dataset.id) {
          errorBox.insertAdjacentHTML('beforeend', ' ' + button('reopen', 'Recarregar objetivo', 'arrow-clockwise', false, form.dataset.id));
        }
      }
    }
  }

  view.addEventListener('click', event => {
    const el = event.target.closest('[data-action]');
    if (!el || !view.contains(el)) return;
    const item = data && goal(el.dataset.id);
    switch (el.dataset.action) {
      case 'reload': void refresh(); break;
      case 'reopen':
        void refresh().then(ok => { if (ok && goal(el.dataset.id)) void details(goal(el.dataset.id)); });
        break;
      case 'toggle': page = page === 'map' ? 'list' : 'map'; render(); break;
      case 'create': edit(); break;
      case 'edit': if (item?.canEdit) edit(item); break;
      case 'details': if (item) void details(item); break;
      case 'check-in': if (item?.canEdit) checkIn(item); break;
      case 'archive': archive(); break;
      case 'connect': connect(); break;
      case 'close': close(); break;
      case 'unlink':
        void mutate(dialog, () => request(endpoint + '/' + el.dataset.from + '/next/' + el.dataset.to, { method: 'DELETE' }),
          () => { if (goal(item.id)) void details(goal(item.id)); });
        break;
    }
  });

  view.addEventListener('input', event => {
    const el = event.target;
    if (el.matches('[data-filter]')) { filter[el.dataset.filter] = el.value; list(); }
    if (el.matches('.objective-person-search')) {
      const term = normalize(el.value);
      for (const row of el.nextElementSibling.children) row.hidden = !normalize(row.textContent).includes(term);
    }
    if (el.matches('.objective-picker [type="checkbox"]')) {
      const picker = el.closest('.objective-picker');
      picker.querySelector('[data-count]').textContent = picker.querySelectorAll('input:checked').length;
    }
  });

  view.addEventListener('submit', event => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    const values = new FormData(form), value = name => values.get(name);
    const item = goal(form.dataset.id);
    if (form.dataset.form === 'connect') {
      void mutate(form, () => request(endpoint + '/' + value('from') + '/next/' + value('to'), { method: 'PUT' }));
      return;
    }
    const after = result => { if (goal(result.id)) void details(goal(result.id)); };
    if (form.dataset.form === 'check-in') {
      void mutate(form, () => request(endpoint + '/' + item.id + '/check-ins', { method: 'POST',
        body: { progress: Number(value('progress')), notes: value('notes'), version: item.updatedAt } }), after);
      return;
    }
    const body = { title: value('title'), description: value('description'), area: value('area'), hierarchy: value('hierarchy'),
      progress: Number(value('progress')), active: value('active') === 'active', startAt: value('startAt') || null,
      dueAt: value('dueAt') || null, tags: value('tags').split(',').map(tag => tag.trim()).filter(Boolean) };
    if (!item || item.canManage) Object.assign(body, { ownerId: value('ownerId'), privacy: value('privacy'),
      contributors: values.getAll('contributors'), viewers: values.getAll('viewers'), editors: values.getAll('editors') });
    if (item) body.version = item.updatedAt;
    void mutate(form, () => request(item ? endpoint + '/' + item.id : endpoint, { method: item ? 'PUT' : 'POST', body }), after);
  });

  view.innerHTML = '<div class="maxhub-loading" role="status">Carregando objetivos…</div>';
  void refresh();
  return () => { alive = false; close(); view.remove(); };
}

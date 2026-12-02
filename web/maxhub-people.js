import { canPublishForRh } from './maxhub-navigation.js';
import { profileTrigger, appendPersonName, personOptionLabel } from './person-name.js';
import { renderFeedbackAnalytics } from './feedback-analytics.js';

const sections = {
  feedback: { title: 'Feedbacks do período', icon: 'chat-dots', intro: 'Consulte os feedbacks e as solicitações do período selecionado.', resource: 'feedback' },
  pdi: { title: 'Planos de Desenvolvimento', icon: 'folder2-open', intro: 'Planeje o que quer desenvolver e acompanhe o andamento dos seus PDIs.', resource: 'plans', action: 'Novo PDI' },
  surveys: { title: 'Pesquisas', icon: 'list-task', intro: 'Participe das pesquisas abertas e consulte os resultados disponíveis.', resource: 'surveys', action: 'Publicar pesquisa' },
};
const statuses = {
  planned: 'Planejado', in_progress: 'Em andamento', done: 'Concluído', draft: 'Rascunho', active: 'Vigente', completed: 'Concluído',
  scheduled: 'Agendada', open: 'Aberta', closed: 'Encerrada', pending: 'Aguardando resposta',
};
const surveyKinds = {
  engagement: 'Pesquisa de engajamento', satisfaction: 'Pesquisa de satisfação', quick_survey: 'Pesquisa rápida', super_survey: 'Super pesquisa',
};
const developmentTypes = [
  'Técnico', 'Comportamental', 'Liderança', 'Comunicação',
  'Gestão de projetos', 'Relacionamento com clientes', 'Desenvolvimento de carreira',
];
const filters = {
  feedback: { all: 'Todos', received: 'Recebidos', sent: 'Enviados' },
  pdi: { all: 'Todos os status', draft: 'Rascunhos', active: 'Vigentes', completed: 'Concluídos' },
  surveys: { all: 'Todas as pesquisas', open: 'Abertas', closed: 'Encerradas' },
};
const feedbackCriteria = {
  culture: ['Alinhamento Cultural', 'Alinhamento com os valores, cultura e propósito da empresa.'],
  customer: ['Foco no Cliente', 'Comprometimento em gerar excelência, agilidade e qualidade nas entregas aos clientes.'],
  teamwork: ['Trabalho em Equipe', 'Colaboração, respeito e apoio nas relações com colegas e equipes.'],
  communication: ['Comunicação', 'Clareza, respeito e efetividade na comunicação do dia a dia.'],
  commitment: ['Comprometimento', 'Responsabilidade com prazos, entregas e combinados.'],
  engagement: ['Engajamento', 'Participação ativa e envolvimento com as ações e objetivos da empresa.'],
  leadership: ['Liderança', 'Capacidade de inspirar, direcionar e desenvolver pessoas e equipes.'],
  active_listening: ['Escuta Ativa', 'Capacidade de ouvir, compreender e considerar opiniões e necessidades.'],
};
const dayFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeZone: 'America/Sao_Paulo' });
const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

function feedbackDirection(item, userId) {
  return item.direction || (item.sender?.id === userId ? 'sent' : 'received');
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function glyph(icon) {
  const element = node('i', `bi bi-${icon}`);
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function button(label, action, { primary = false, icon, subject } = {}) {
  const element = node('button', `people-button${primary ? ' people-button-primary' : ''}`);
  element.type = 'button';
  if (subject) element.setAttribute('aria-label', `${label} · ${subject}`);
  if (icon) element.append(glyph(icon));
  element.append(document.createTextNode(label));
  element.addEventListener('click', action);
  return element;
}

function day(value) {
  if (!value) return '';
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return Number.isFinite(parsed.getTime()) ? dayFormat.format(parsed) : '';
}

function field(label, name, type, { value = '', choices, ...attributes } = {}) {
  const wrapper = node('label', 'people-field');
  const control = node(choices ? 'select' : type === 'textarea' ? 'textarea' : 'input');
  if (control.tagName === 'INPUT') control.type = type;
  if (choices) for (const [optionValue, title] of Object.entries(choices)) control.add(new Option(title, optionValue));
  control.name = name;
  control.value = value ?? '';
  Object.assign(control, attributes);
  wrapper.append(node('span', '', label), control);
  return wrapper;
}

function text(data, name) { return String(data.get(name) ?? '').trim(); }
function description(value) { return node('p', 'people-description', value); }

function meta(icon, label) {
  const element = node('p', 'people-meta');
  element.append(glyph(icon), label);
  return element;
}

function statusBadge(status) {
  const element = node('span', 'people-state', statuses[status]);
  element.dataset.state = status;
  return element;
}

function meter(value, label, max = 100) {
  const bar = node('progress', 'people-progress');
  bar.value = value;
  bar.max = max;
  bar.setAttribute('aria-label', label);
  return bar;
}

function card(title, status, contents, actions = []) {
  const element = node('article', 'people-card');
  const header = node('header', 'people-card-head');
  const heading = node('h3');
  heading.append(title);
  header.append(heading);
  if (status) header.append(statusBadge(status));
  element.append(header, ...contents.filter(Boolean));
  if (actions.length) {
    const footer = node('div', 'people-card-actions');
    footer.append(...actions);
    element.append(footer);
  }
  return element;
}

function planFields(item) {
  return [
    field('Título', 'title', 'text', { value: item?.title, required: true, maxLength: 160 }),
    field('Descrição', 'description', 'textarea', { value: item?.description, maxLength: 3000, rows: 4 }),
    field('Prazo', 'dueAt', 'date', { value: item?.dueAt }),
  ];
}

function feedbackRatings() {
  const section = node('section', 'maxpeople-feedback-ratings');
  const title = node('h3', '', 'Itens da empresa');
  title.id = 'maxpeople-feedback-criteria';
  section.setAttribute('aria-labelledby', title.id);
  const criteria = node('div', 'maxpeople-ratings-grid');
  for (const [key, [label, details]] of Object.entries(feedbackCriteria)) {
    const criterion = node('fieldset', 'maxpeople-criterion');
    const detail = node('p', '', details);
    detail.id = `maxpeople-${key}-description`;
    criterion.setAttribute('aria-describedby', detail.id);
    const options = node('div', 'maxpeople-stars');
    const clear = button('Limpar nota', () => {
      const selected = options.querySelector(':checked');
      if (!selected) return;
      selected.checked = false;
      selected.focus();
      clear.disabled = true;
    }, { subject: label });
    clear.className = 'maxpeople-rating-clear';
    clear.disabled = true;
    for (let value = 1; value <= 5; value++) {
      const option = node('label', 'maxpeople-star');
      const score = node('input', 'sr-only');
      Object.assign(score, { type: 'radio', name: key, value });
      score.setAttribute('aria-label', value === 1 ? '1 estrela' : `${value} estrelas`);
      const star = node('span');
      star.setAttribute('aria-hidden', 'true');
      option.append(score, star);
      options.append(option);
    }
    options.addEventListener('change', () => { clear.disabled = false; });
    const controls = node('div', 'maxpeople-criterion-controls');
    controls.append(options, clear);
    criterion.append(node('legend', '', label), detail, controls);
    criteria.append(criterion);
  }
  section.append(title, node('p', '', 'Atribua uma nota de 1 a 5 a um ou mais itens, se desejar.'), criteria);
  return section;
}

function feedbackPrivacy() {
  const wrapper = node('div', 'maxpeople-feedback-privacy');
  const anonymous = node('input');
  Object.assign(anonymous, { type: 'checkbox', name: 'anonymous' });
  const label = node('label', 'maxpeople-private-toggle');
  label.append(anonymous, node('span', '', 'Enviar anonimamente'));
  const note = node('p');
  note.id = 'maxpeople-feedback-privacy';
  note.setAttribute('aria-live', 'polite');
  anonymous.setAttribute('aria-describedby', note.id);
  const updateNote = () => {
    note.textContent = anonymous.checked
      ? 'Seu nome fica oculto para quem recebe e o envio anônimo não gera Maxcoin.'
      : 'Somente você e a pessoa escolhida podem ver este feedback.';
  };
  anonymous.addEventListener('change', updateNote);
  updateNote();
  wrapper.append(label, note);
  return wrapper;
}

export function mountMaxHubPeople(root, { area, request, onAuthError, session }) {
  if (!Object.hasOwn(sections, area)) return () => {};
  const userId = session?.user?.id || session?.user?._id;
  const canManageSurveys = canPublishForRh(session);
  const section = sections[area];
  const usesFilter = Object.hasOwn(filters, area);
  const path = `/people/${section.resource}`;
  const itemPath = item => `${path}/${encodeURIComponent(item.id)}`;
  const panel = node('section', 'people-workspace maxhub-people');
  panel.innerHTML = `
    <header class="maxpeople-heading">
      <div class="maxpeople-heading-mark" aria-hidden="true"></div>
      <div class="maxpeople-heading-body"><h2></h2><p data-ui="intro"></p></div>
      <div class="maxpeople-heading-action" data-ui="headingAction"></div>
    </header>
    <div class="maxpeople-notice" data-ui="feedback" role="status" hidden></div>
    <section class="people-list" aria-label="${section.title}">
      <div class="maxpeople-toolbar" data-ui="toolbar" hidden>
        <strong data-ui="count"></strong>
        <label class="maxpeople-filter"><span class="sr-only">Filtrar ${section.title.toLowerCase()}</span><select data-ui="filter"></select></label>
      </div>
      <div data-ui="items"></div>
    </section>
    <dialog class="people-dialog" aria-labelledby="maxpeopleDialogTitle" data-ui="dialog">
      <form data-ui="form">
        <header class="people-dialog-header">
          <h2 id="maxpeopleDialogTitle" data-ui="dialogTitle"></h2>
          <button type="button" class="people-icon-button" data-ui="close" aria-label="Fechar"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
        </header>
        <div class="people-fields" data-ui="fields"></div>
        <p class="people-error" data-ui="error" role="alert" hidden></p>
        <footer class="people-dialog-actions" data-ui="footer">
          <button type="button" class="people-button" data-ui="cancel">Cancelar</button>
          <button type="submit" class="people-button people-button-primary" data-ui="submit">Salvar</button>
        </footer>
      </form>
    </dialog>`;
  const ui = Object.fromEntries(Array.from(panel.querySelectorAll('[data-ui]'), element => [element.dataset.ui, element]));
  ui.dialog.classList.toggle('maxpeople-plan-drawer', area === 'pdi');
  panel.querySelector('h2').textContent = section.title;
  panel.querySelector('.maxpeople-heading-mark').append(glyph(section.icon));
  ui.intro.textContent = section.intro;
  root.replaceChildren(panel);

  let items = [];
  let minResponses = 3;
  let loaded = false;
  let version = 0;
  let dialogVersion = 0;
  let disposed = false;
  let activeDialog;
  let busy = false;
  let cancelFeedbackSearch;

  function readError(error) {
    if (error.status !== 401) return false;
    onAuthError?.(error);
    return true;
  }

  function feedback(message) {
    ui.feedback.textContent = message;
    ui.feedback.hidden = !message;
  }

  function showState(title, details, retry) {
    const state = node('div', 'people-empty');
    const mark = node('span', 'people-empty-mark');
    mark.append(glyph(section.icon));
    state.append(mark, node('strong', '', title));
    if (details) state.append(node('p', '', details));
    if (retry) state.append(button('Tentar novamente', retry, { icon: 'arrow-clockwise' }));
    ui.items.replaceChildren(state);
  }

  function setDialogBusy(value) {
    busy = value;
    ui.submit.disabled = ui.cancel.disabled = ui.close.disabled = value;
    ui.form.setAttribute('aria-busy', String(value));
  }

  function dialog({ title, fields, submit = 'Salvar', run, success = 'Registro atualizado.', afterSuccess, drawer = false }) {
    dialogVersion++;
    ui.dialog.classList.remove('maxpeople-feedback-sent', 'maxpeople-feedback-detail');
    ui.dialog.querySelector(':scope > .maxpeople-confetti')?.remove();
    activeDialog = { run, success, afterSuccess };
    ui.dialog.classList.toggle('maxpeople-feedback-drawer', drawer);
    ui.dialogTitle.textContent = title;
    ui.fields.replaceChildren(...fields);
    ui.error.hidden = true;
    ui.footer.hidden = !run;
    ui.submit.textContent = submit;
    setDialogBusy(false);
    if (!ui.dialog.open) ui.dialog.showModal();
    const firstField = ui.fields.querySelector('input, textarea, select');
    const focusTarget = area === 'pdi' && firstField?.type === 'checkbox' ? ui.close : firstField;
    (focusTarget || ui.close).focus();
    if (area === 'pdi') ui.fields.scrollTop = 0;
    return dialogVersion;
  }

  function personalField(label = 'Pessoa', excludeSelf = true, initial = null) {
    const fieldset = node('fieldset', 'maxpeople-directory');
    const searchField = field('Buscar por nome', 'directoryQuery', 'search', { maxLength: 80, placeholder: 'Digite o nome de quem procura' });
    const selectField = field(label, 'recipientId', 'select', { choices: { '': 'Selecione uma pessoa' }, required: true });
    const search = searchField.querySelector('input');
    const select = selectField.querySelector('select');
    if(initial) select.add(new Option(initial.name,initial.id,true,true));
    const status = node('p', 'people-meta');
    status.setAttribute('role', 'status');
    fieldset.append(searchField, selectField, status);
    const expectedDialog = dialogVersion + 1;
    let searchVersion = 0;
    let timer;

    async function fetchPeople() {
      if (disposed || expectedDialog !== dialogVersion || !ui.dialog.open) return;
      const current = ++searchVersion;
      const expression = search.value.trim();
      status.textContent = 'Buscando pessoas…';
      try {
        const result = await request(`/maxhub/directory?${new URLSearchParams({ q: expression })}`);
        if (disposed || expectedDialog !== dialogVersion || current !== searchVersion || !ui.dialog.open) return;
        const prior = select.value;
        const people = (result.people || []).filter(person => !excludeSelf || person.id !== userId);
        select.replaceChildren(new Option('Selecione uma pessoa', ''), ...people.map(person => new Option(personOptionLabel(person), person.id)));
        if(initial && !expression && !people.some(person=>person.id===initial.id)) select.add(new Option(initial.name,initial.id));
        if ([...select.options].some(option=>option.value===prior)) select.value = prior;
        status.textContent = people.length ? '' : 'Nenhuma pessoa encontrada.';
      } catch (error) {
        if (disposed || expectedDialog !== dialogVersion || current !== searchVersion || !ui.dialog.open || readError(error)) return;
        status.textContent = 'Não foi possível buscar pessoas. Altere a busca para tentar novamente.';
      }
    }

    search.addEventListener('input', () => {
      searchVersion++;
      clearTimeout(timer);
      timer = setTimeout(fetchPeople, 200);
    });
    search.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
    queueMicrotask(fetchPeople);
    return fieldset;
  }

  function feedbackRecipientControl() {
    const wrapper = node('div', 'maxpeople-feedback-entry');
    const searchField = field('Para quem você quer enviar feedback?', 'feedbackPerson', 'search', {
      maxLength: 80, placeholder: 'Digite o nome de um colega', autocomplete: 'off',
    });
    const search = searchField.querySelector('input');
    const results = node('div', 'maxpeople-feedback-results');
    results.hidden = true;
    const status = node('p', '', '');
    status.setAttribute('role', 'status');
    const list = node('ul', 'maxpeople-feedback-options');
    list.id = 'maxpeople-feedback-people';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Pessoas encontradas');
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-expanded', 'false');
    search.setAttribute('aria-controls', list.id);
    results.append(status, list);
    const directory = node('div', 'maxpeople-feedback-directory');
    directory.append(searchField, results);
    let matches = [];
    let activeIndex = -1;
    let timer;
    let searchVersion = 0;
    wrapper.append(directory);

    function cancelSearch() {
      searchVersion++;
      clearTimeout(timer);
      timer = undefined;
      matches = [];
      activeIndex = -1;
      results.hidden = true;
      list.replaceChildren();
      search.setAttribute('aria-expanded', 'false');
      search.removeAttribute('aria-activedescendant');
    }

    function activate(index) {
      activeIndex = index;
      for (const [position, option] of Array.from(list.children).entries()) {
        option.setAttribute('aria-selected', String(position === index));
      }
      const option = list.children[index];
      search.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    }

    function selectPerson(person) {
      cancelSearch();
      createFeedback(person);
    }

    function suggest() {
      cancelSearch();
      const query = search.value.trim();
      if (disposed || !search.isConnected) return;
      results.hidden = false;
      search.setAttribute('aria-expanded', 'true');
      status.textContent = 'Buscando pessoas…';
      const current = searchVersion;
      timer = setTimeout(async () => {
        timer = undefined;
        try {
          const { people = [] } = await request(`/maxhub/directory?${new URLSearchParams({ q: query })}`);
          if (disposed || current !== searchVersion) return;
          matches = people.filter(person => person.id !== userId).slice(0, 8);
          status.textContent = matches.length ? '' : 'Nenhuma pessoa encontrada.';
          for (const [index, person] of matches.entries()) {
            const option = appendPersonName(node('li'), person.name, person.tenureYears, undefined, person.nameBadges);
            option.id = `maxpeople-directory-option-${index}`;
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', 'false');
            option.addEventListener('mousedown', event => event.preventDefault());
            option.addEventListener('click', () => selectPerson(person));
            list.append(option);
          }
        } catch (error) {
          if (disposed || current !== searchVersion || readError(error)) return;
          status.textContent = 'Não foi possível buscar pessoas. Altere a busca para tentar novamente.';
        }
      }, 160);
    }

    search.addEventListener('input', () => {
      suggest();
    });
    search.addEventListener('focus', suggest);
    search.addEventListener('blur', cancelSearch);
    search.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        if (!results.hidden) {
          event.preventDefault();
          cancelSearch();
        }
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (matches.length) {
          event.preventDefault();
          const step = event.key === 'ArrowDown' ? 1 : -1;
          activate(activeIndex < 0 && step < 0 ? matches.length - 1 : (activeIndex + step + matches.length) % matches.length);
        } else if (results.hidden) {
          suggest();
        }
      } else if (event.key === 'Enter') {
        if (matches.length) {
          event.preventDefault();
          selectPerson(matches[Math.max(activeIndex, 0)]);
        } else {
          event.preventDefault();
        }
      }
    });
    cancelFeedbackSearch = cancelSearch;

    return wrapper;
  }

  function startFeedback() {
    cancelFeedbackSearch?.();
    dialog({ title: 'Enviar feedback', fields: [feedbackRecipientControl()], drawer: true });
  }

  function celebrateFeedback() {
    const confetti = node('div', 'maxpeople-confetti');
    confetti.setAttribute('aria-hidden', 'true');
    dialog({ title: 'Parabéns! Seu feedback foi enviado.', fields: [] });
    ui.dialog.classList.add('maxpeople-feedback-sent');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    ui.dialog.append(confetti);
    for (let i = 0; i < 95; i++) {
      const piece = node('i');
      confetti.append(piece);
      const x = Math.random() * confetti.clientWidth;
      piece.animate([
        { transform: 'translate('+x+'px,-20px) rotate(0deg)', opacity: 1 },
        { transform: 'translate('+(x + Math.sin(i)*110)+'px,'+(confetti.clientHeight+20)+'px) rotate(300deg)', opacity: 0 }
      ], { duration: 2200 + Math.random()*1100, delay: Math.random()*800, fill: 'both' });
    }
  }

  function createFeedback(recipient, requestId = null) {
    dialog({
      title: 'Enviar feedback', drawer: true, fields: [
        appendPersonName(node('p', 'people-meta', 'Para '),recipient.name, recipient.tenureYears, recipient.id, recipient.nameBadges),
        field('Feedback', 'text', 'textarea', { required: true, rows: 5, maxLength: 4000 }),
        feedbackRatings(), feedbackPrivacy()],
      submit: 'Enviar feedback', success: '', afterSuccess: celebrateFeedback,
      run: data => request(requestId ? path+'/'+requestId+'/fulfill' : path, { method: 'POST', body: {
        recipientId: recipient.id, text: text(data, 'text'), anonymous: data.has('anonymous'),
        ratings: Object.fromEntries(Object.keys(feedbackCriteria).filter(key => data.has(key)).map(key => [key, Number(data.get(key))])),
      } }),
    });
  }

  function editPlan(item) {
    const fields = planFields(item);
    const s=item?.structure || {};
    const blocks=structuredClone(s.blocks || []);
    const blockEditor=node('section','plan-blocks');
    function drawBlocks(){
      blockEditor.replaceChildren();
      for(const block of blocks){
        const section=node('fieldset','maxpeople-directory');
        const input=field('Nome do bloco','','text',{value:block.name,required:true,maxLength:120});
        input.oninput=e=>{block.name=e.target.value;};
        section.append(input,button('Remover bloco',()=>{blocks.splice(blocks.indexOf(block),1);drawBlocks();}));
        for(const task of block.tasks){
          const line=field('Tarefa','','text',{value:task.name,required:true,maxLength:160});
          line.oninput=e=>{task.name=e.target.value;};
          section.append(line,button('Remover tarefa',()=>{block.tasks.splice(block.tasks.indexOf(task),1);drawBlocks();}));
        }
        section.append(button('Adicionar tarefa',()=>{block.tasks.push({name:'',done:false});drawBlocks();}));
        blockEditor.append(section);
      }
      blockEditor.append(button('Adicionar bloco',()=>{blocks.push({name:'',tasks:[]});drawBlocks();}));
    }
    drawBlocks();
    const start=field('Início','start','date',{value:s.start || (item?.createdAt || new Date().toISOString()).slice(0,10),required:true});
    const duration=field('Duração estimada','duration','number',{value:s.duration || 1,min:1,max:1000,required:true});
    const unit=field('Unidade','unit','select',{value:s.unit || 'semanas',choices:{dias:'Dias',semanas:'Semanas',meses:'Meses'}});
    const due=fields.pop();
    function estimate(){
      const date=new Date(start.lastChild.value+'T12:00:00Z');
      const n=Number(duration.lastChild.value);
      if(!Number.isFinite(+date) || n<1 || n>1000) return;
      if(unit.lastChild.value==='meses'){
        const day=date.getUTCDate(); date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+n+1);date.setUTCDate(0);
        date.setUTCDate(Math.min(day,date.getUTCDate()));
      } else date.setUTCDate(date.getUTCDate()+n*(unit.lastChild.value==='semanas'?7:1));
      due.lastChild.value=date.toISOString().slice(0,10);
    }
    for(const control of [start,duration,unit]) control.oninput=estimate;
    if(!item?.dueAt) estimate();
    const savedType = s.type || '';
    const selectedType = savedType && !developmentTypes.includes(savedType) ? 'custom' : savedType;
    const typeField = field('Tipo de desenvolvimento', 'type', 'select', {
      required: true,
      value: selectedType,
      choices: { '': 'Selecione um tipo', ...Object.fromEntries(developmentTypes.map(type => [type, type])), custom: 'Outro tipo' },
    });
    const customTypeField = field('Qual tipo de desenvolvimento?', 'customType', 'text', {
      value: selectedType === 'custom' ? savedType : '', required: true, maxLength: 80,
    });
    const typeSelect = typeField.querySelector('select');
    const customTypeInput = customTypeField.querySelector('input');
    function showCustomType() {
      const custom = typeSelect.value === 'custom';
      customTypeField.hidden = !custom;
      customTypeInput.disabled = !custom;
    }
    typeSelect.addEventListener('change', showCustomType);
    showCustomType();
    fields.push(typeField, customTypeField, start, duration, unit, due);
    if (!item) {
      const previous=items.find(p=>p.ownerId===userId && p.leaderId);
      fields.push(personalField('Liderança direta',true,previous && {id:previous.leaderId,name:previous.leaderName}),
        field('Status inicial','status','select',{choices:{draft:'Rascunho',active:'Vigente'},value:'active'}));
    }
    fields.push(blockEditor);
    dialog({
      title: item ? 'Editar PDI' : 'Novo PDI', fields, submit: 'Salvar PDI', success: 'PDI salvo.',
      run: data => request(item ? itemPath(item) : path, { method: item ? 'PATCH' : 'POST', body: {
        title:text(data,'title'),description:text(data,'description'),dueAt:text(data,'dueAt') || null,
        structure:{type:text(data, data.has('customType') ? 'customType' : 'type'),start:text(data,'start'),duration:Number(data.get('duration')),unit:text(data,'unit'),blocks},
        ...(item ? {version:item.updatedAt} : {status:text(data,'status'),leaderId:text(data,'recipientId')}),
      } }),
    });
  }

  function changePlan(item, activate) {
    const action = activate ? 'Ativar PDI' : 'Concluir PDI';
    dialog({
      title: action, fields: [description(`Confirme a alteração do plano “${item.title}”.`)], submit: action,
      success: activate ? 'PDI ativado.' : 'PDI concluído.',
      run: () => request(itemPath(item), { method: 'PATCH', body: { status: activate ? 'active' : 'completed' } }),
    });
  }

  function createSurvey() {
    dialog({
      title: 'Publicar pesquisa', fields: [field('Tipo de pesquisa', 'kind', 'select', { choices: surveyKinds, value: 'engagement' }),
        field('Título', 'title', 'text', { required: true, maxLength: 160 }),
        field('Pergunta', 'question', 'textarea', { required: true, rows: 3, maxLength: 300 })],
      submit: 'Publicar pesquisa', success: 'Pesquisa publicada.',
      run: data => request(path, { method: 'POST', body: { kind: text(data, 'kind'), title: text(data, 'title'), question: text(data, 'question') } }),
    });
  }

  function answerSurvey(item) {
    const ratings = node('fieldset', 'people-scale');
    ratings.append(node('legend', '', item.question));
    const options = node('div', 'people-scale-choices maxpeople-score-choices');
    for (let value = 1; value <= 5; value++) {
      const label = node('label', 'people-scale-option');
      const input = node('input');
      Object.assign(input, { type: 'radio', name: 'rating', value, required: true, checked: item.myRating === value });
      label.append(input, node('strong', '', value));
      options.append(label);
    }
    ratings.append(options, node('p', 'people-meta', '1 é a menor nota. 5 é a maior nota.'));
    dialog({
      title: item.title, fields: [ratings, node('p', 'people-privacy-note', 'Sua nota individual aparece apenas para você no painel.')],
      submit: 'Registrar resposta', success: 'Resposta registrada.',
      run: data => request(`${itemPath(item)}/response`, { method: 'PUT', body: { rating: Number(data.get('rating')) } }),
    });
  }

  function endSurvey(item) {
    dialog({
      title: 'Encerrar pesquisa', fields: [description(`A pesquisa “${item.title}” deixará de receber novas respostas.`)],
      submit: 'Encerrar pesquisa', success: 'Pesquisa encerrada.',
      run: () => request(itemPath(item), { method: 'PATCH', body: { status: 'closed' } }),
    });
  }

  function renderFeedback(item) {
    const outgoing = feedbackDirection(item, userId) === 'sent';
    const counterpart = outgoing ? item.recipient : item.sender;
    const title = counterpart ? appendPersonName(node('span', '', outgoing ? 'Para ' : 'De '), counterpart.name, counterpart.tenureYears, counterpart.id, counterpart.nameBadges) : 'Feedback anônimo';
    const contents = [meta('clock-history', day(item.createdAt)), description(item.text)];
    if (item.anonymous && outgoing) contents.unshift(meta('shield-lock', 'Enviado anonimamente'));
    if (item.description) contents.push(description(item.description));
    const scores = node('ul', 'maxpeople-feedback-scores');
    for (const [key, [label]] of Object.entries(feedbackCriteria)) {
      const score = item.ratings?.[key];
      if (!score) continue;
      const rating = node('li');
      const mark = node('span', '', '★');
      mark.setAttribute('aria-hidden', 'true');
      rating.append(mark, node('span', '', `${label} · ${score}/5`));
      scores.append(rating);
    }
    if (scores.childElementCount) contents.push(scores);
    if (item.reply) contents.push(meta('chat-dots','Resposta · '+day(item.reply.createdAt)),description(item.reply.text));
    return card(title, null, contents);
  }

  function renderPlan(item) {
    const structure = item.structure;
    const tasks = (structure?.blocks || []).flatMap(block => block.tasks);
    const completed = tasks.filter(task => task.done).length;
    const progress = count => tasks.length ? Math.round(100 * count / tasks.length) : item.status === 'completed' ? 100 : 0;
    const start = day(structure?.start || item.createdAt);
    const deadline = day(item.dueAt) || 'Sem prazo';
    const editable = item.ownerId === userId && item.status !== 'completed';

    function openPlan() {
      const summary = node('dl', 'pdi-facts');
      const duration = structure?.duration;
      const unit = duration === 1 ? { dias: 'dia', semanas: 'semana', meses: 'mês' }[structure.unit] : structure?.unit;
      const owner = appendPersonName(node('span'), item.ownerName || 'Não informado', null, item.ownerId, item.ownerNameBadges);
      const lead = appendPersonName(node('span'), item.leaderName || 'Não informada', null, item.leaderId, item.leaderNameBadges);
      for (const [label, value] of [
        ['Status', statusBadge(item.status)], ['Tipo de desenvolvimento', structure?.type || 'Não informado'],
        ['Início', start || 'Não informado'], ['Término previsto', deadline],
        ['Duração estimada', duration ? `${duration} ${unit}` : 'Não informada'],
        ['Colaborador', owner], ['Liderança direta', lead],
      ]) {
        const cell = node('div');
        const detail = node('dd');
        detail.append(value);
        cell.append(node('dt', '', label), detail);
        summary.append(cell);
      }

      const overview = node('section', 'pdi-overview');
      overview.append(node('h3', '', 'Sobre o plano'), description(item.description || 'Descrição não informada.'), summary);
      const checklist = node('section', 'pdi-checklist');
      const progressText = node('p', 'people-meta');
      progressText.setAttribute('aria-live', 'polite');
      const bar = meter(progress(completed), 'Progresso do plano');
      const updateProgress = count => {
        bar.value = progress(count);
        progressText.textContent = tasks.length ? `${bar.value}% · ${count} de ${tasks.length} tarefas concluídas` : 'Nenhuma tarefa cadastrada.';
      };
      let count = completed;
      updateProgress(count);
      checklist.append(node('h3', '', 'Blocos e tarefas'), progressText, bar);
      const blocks = structuredClone(structure?.blocks || []);
      for (const block of blocks) {
        const group = node('fieldset', 'pdi-block');
        group.append(node('legend', '', block.name));
        for (const task of block.tasks) {
          const label = node('label', 'pdi-task');
          const check = node('input');
          check.type = 'checkbox';
          check.checked = task.done;
          check.disabled = !editable;
          check.addEventListener('change', () => {
            count += check.checked ? 1 : -1;
            task.done = check.checked;
            updateProgress(count);
          });
          label.append(check, node('span', '', task.name));
          group.append(label);
        }
        if (!block.tasks.length) group.append(description('Este bloco ainda não tem tarefas.'));
        checklist.append(group);
      }
      dialog({
        title: item.title, fields: [overview, checklist], submit: 'Salvar progresso', success: 'Progresso salvo.',
        run: editable && tasks.length ? () => request(itemPath(item), {
          method: 'PATCH', body: { structure: { ...structure, blocks }, version: item.updatedAt },
        }) : undefined,
      });
    }

    const actions = [button('Ver plano', openPlan, { primary: true, subject: item.title })];
    if (editable) {
      actions.push(button('Editar', () => editPlan(item)));
      actions.push(button(item.status === 'draft' ? 'Ativar PDI' : 'Concluir PDI', () => changePlan(item, item.status === 'draft')));
    }
    const element = card(item.title, item.status, [
      meta('clock-history', `${start} — ${deadline}`), description(`${progress(completed)}% · ${completed} de ${tasks.length} tarefas`),
      meter(progress(completed), 'Progresso do plano'),
    ], actions);
    element.onclick = event => { if (!event.target.closest('button,a')) openPlan(); };
    return element;
  }

  function renderSurvey(item) {
    const actions = [];
    const content = [meta('list-task', surveyKinds[item.kind] || surveyKinds.engagement), description(item.question)];
    if (item.myRating != null) content.push(meta('check2', `Sua resposta · ${item.myRating} de 5`));
    if (item.results) {
      const result = node('div', 'people-results');
      result.append(node('strong', '', `${numberFormat.format(item.results.average)} / 5 · ${item.results.count} respostas`));
      for (const [index, count] of item.results.distribution.entries()) {
        const row = node('div', 'people-result-row');
        row.append(node('span', '', `Nota ${index + 1}`), meter(count, `Nota ${index + 1}`, item.results.count), node('span', '', count));
        result.append(row);
      }
      content.push(result);
    } else if (item.status === 'closed') {
      content.push(node('p', 'people-privacy-note', `Resultados agrupados disponíveis a partir de ${minResponses} respostas.`));
    }
    if (item.status === 'open') {
      actions.push(button(item.myRating == null ? 'Responder' : 'Alterar resposta', () => answerSurvey(item), { primary: true, subject: item.title }));
      if (canManageSurveys) actions.push(button('Encerrar pesquisa', () => endSurvey(item), { subject: item.title }));
    }
    return card(item.title, item.status, content, actions);
  }

  const creators = { pdi: editPlan, surveys: createSurvey };
  const renderers = { feedback: renderFeedback, pdi: renderPlan, surveys: renderSurvey };
  const canCreate = section.action && (area !== 'surveys' || canManageSurveys);
  if (canCreate) ui.headingAction.append(button(section.action, () => creators[area](), { primary: true, icon: 'plus-lg' }));
  let drawFeedback;
  let refreshAnalytics;
  if (area === 'feedback') {
    ui.headingAction.append(button('Solicitar feedback', () => dialog({
      title:'Solicitar feedback', fields:[personalField('De quem deseja receber feedback?'),field('Sobre o que deseja feedback?', 'text', 'textarea', {required:true, maxLength:4000, rows:4})],
      submit:'Enviar solicitação', success:'Solicitação enviada.',
      run: data => request(path+'/requests',{method:'POST',body:{recipientId:text(data,'recipientId'),text:text(data,'text')}})
    })), button('Enviar feedback', startFeedback, { primary: true, icon: 'send' }));
    const tabs = node('div','fb-tabs');
    const search = node('input'); search.type='search'; search.placeholder='Filtrar por pessoa ou mensagem';
    search.setAttribute('aria-label',search.placeholder);
    const period = field('Período','feedbackMonth','month',{});
    const month = period.querySelector('input');
    const controls=node('div','fb-controls'); controls.append(search,period);
    ui.items.before(tabs,controls);
    const analytics = node('div');
    panel.append(analytics);
    let analyticsVersion = 0;
    refreshAnalytics = async () => {
      const current = ++analyticsVersion;
      const periodQuery = month.value ? '?' + new URLSearchParams({ month: month.value }) : '';
      analytics.setAttribute('aria-busy', 'true');
      analytics.replaceChildren(node('p', 'people-meta', 'Carregando indicadores de feedback…'));
      try {
        const data = await request(path + '/analytics' + periodQuery);
        if (disposed || current !== analyticsVersion) return;
        analytics.replaceChildren(renderFeedbackAnalytics(data, feedbackCriteria));
      } catch (error) {
        if (disposed || current !== analyticsVersion || readError(error)) return;
        analytics.replaceChildren(node('p', 'people-error', 'Não foi possível carregar os indicadores de feedback.'),
          button('Tentar novamente', refreshAnalytics));
      } finally {
        if (!disposed && current === analyticsVersion) analytics.setAttribute('aria-busy', 'false');
      }
    };
    let category='received', selectedId;
    const groups={received:'Recebidos',sent:'Enviados',request_received:'Solicitações recebidas',request_sent:'Solicitações enviadas'};
    const localMonth=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});
    function counterpart(item) {
      return (feedbackDirection(item,userId)==='sent'?item.recipient:item.sender)?.name || 'Pessoa anônima';
    }
    function showDetails(item) {
      const canReply=feedbackDirection(item,userId)==='received' && !item.reply;
      const fields=[renderFeedback(item)];
      if(canReply && item.isRequest) fields.push(button('Responder com feedback',()=>createFeedback(item.sender,item.id),{primary:true}));
      if(canReply && !item.isRequest) fields.push(field(item.isRequest?'Seu retorno':'Responder feedback','reply','textarea',{required:true,maxLength:4000,rows:3}));
      dialog({title:item.isRequest?'Solicitação de feedback':'Feedback',fields,submit:'Enviar resposta',success:'Resposta enviada.',
        run:canReply && !item.isRequest ? data=>request(itemPath(item)+'/reply',{method:'POST',body:{text:text(data,'reply')}}) : undefined});
      ui.dialog.classList.add('maxpeople-feedback-detail');
    }
    const buttons=new Map();
    for(const [key,label] of Object.entries(groups)){
      const tabButton=button(label,()=>{category=key;selectedId=null;draw();});
      buttons.set(key,tabButton);tabs.append(tabButton);
    }
    drawFeedback=()=>{
      ui.toolbar.hidden=true;
      const inPeriod=items.filter(item=>!month.value || localMonth.format(new Date(item.createdAt))===month.value);
      const matches=inPeriod.filter(item=>[counterpart(item),item.text,item.description,item.reply?.text].join(' ').toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase()));
      const group=item=>(item.isRequest?'request_':'')+feedbackDirection(item,userId);
      for(const [key,tabButton] of buttons){
        tabButton.textContent=groups[key]+' ('+matches.filter(item=>group(item)===key).length+')';
        tabButton.setAttribute('aria-pressed',String(key===category));
      }
      const visible=matches.filter(item=>group(item)===category);
      if(!visible.length){showState('Nenhum registro nesta seleção.');return;}
      const selected=visible.find(item=>item.id===selectedId)||visible[0];
      const layout=node('div','fb-layout'), list=node('div','fb-list'), preview=node('div','fb-preview');
      visible.forEach(item=>{
        const row=node('div','fb-row'); row.dataset.selected=String(selected.id===item.id);
        const person=counterpart(item);
        const account=feedbackDirection(item,userId)==='sent'?item.recipient:item.sender;
        const identity=node('span','fb-identity');
        identity.append(node('span','fb-avatar',person.split(/\s+/).slice(0,2).map(word=>word[0]).join('')),appendPersonName(node('strong'), person, account?.tenureYears, undefined, account?.nameBadges));
        row.append(profileTrigger(identity,account),node('small','',day(item.createdAt)),button('Abrir',()=>{selectedId=item.id;drawFeedback();showDetails(item);}));
        list.append(row);
      });
      preview.append(renderFeedback(selected),button(feedbackDirection(selected,userId)==='received' && !selected.reply?'Responder':'Ver detalhes',()=>selected.isRequest && !selected.reply && feedbackDirection(selected,userId)==='received' ? createFeedback(selected.sender,selected.id) : showDetails(selected)));
      layout.append(list,preview);ui.items.replaceChildren(layout);
    };
    search.oninput = () => { if (loaded) draw(); };
    month.onchange = () => {
      if (loaded) draw();
      void refreshAnalytics();
    };
  }
  if (usesFilter) for (const [value, label] of Object.entries(filters[area])) ui.filter.add(new Option(label, value));

  function visibleItems() {
    const chosen = ui.filter.value;
    if (!chosen || chosen === 'all') return items;
    if (area === 'feedback') return items.filter(item => feedbackDirection(item, userId) === chosen);
    return items.filter(item => item.status === chosen);
  }

  function draw() {
    if (drawFeedback) { drawFeedback(); return; }
    const visible = visibleItems();
    ui.count.textContent = visible.length === 1 ? '1 registro' : `${visible.length} registros`;
    ui.toolbar.hidden = !usesFilter;
    if (!visible.length) {
      showState('Nenhum registro nesta seleção.');
      return;
    }
    const grid = node('div', 'people-cards');
    grid.append(...visible.map(renderers[area]));
    ui.items.replaceChildren(grid);
  }

  async function load() {
    const current = ++version;
    void refreshAnalytics?.();
    ui.items.setAttribute('aria-busy', 'true');
    if (!loaded) showState('Carregando…');
    try {
      const data = await request(path);
      if (disposed || current !== version) return;
      items = data.items || [];
      minResponses = data.minResponses ?? minResponses;
      loaded = true;
      draw();
    } catch (error) {
      if (disposed || current !== version || readError(error)) return;
      showState('Não foi possível carregar os registros.', error.message, load);
    } finally {
      if (!disposed && current === version) ui.items.removeAttribute('aria-busy');
    }
  }

  ui.filter.addEventListener('change', draw);
  for (const close of [ui.close, ui.cancel]) close.addEventListener('click', () => ui.dialog.close());
  ui.dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  ui.dialog.addEventListener('close', () => { if (!ui.dialog.open) activeDialog = undefined; });
  ui.form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!activeDialog?.run || busy || disposed) return;
    const { run, success, afterSuccess } = activeDialog;
    const currentDialog = dialogVersion;
    setDialogBusy(true);
    ui.error.hidden = true;
    try {
      await run(new FormData(ui.form));
      if (disposed) return;
      ui.dialog.close();
      feedback(success);
      afterSuccess?.();
      window.dispatchEvent(new Event('maxhub:points-change'));
      void load();
    } catch (error) {
      if (disposed || readError(error)) return;
      ui.error.textContent = error.message || 'Não foi possível concluir a operação.';
      ui.error.hidden = false;
    } finally {
      if (!disposed && currentDialog === dialogVersion) setDialogBusy(false);
    }
  });
  void load();

  return () => {
    disposed = true;
    cancelFeedbackSearch?.();
    if (ui.dialog.open) ui.dialog.close();
    panel.remove();
  };
}

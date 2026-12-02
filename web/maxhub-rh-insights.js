import { appendPersonName, personOptionLabel } from './person-name.js';

const plansByStatus = { draft: 'Rascunho', active: 'Vigente', completed: 'Concluído' };
const criteria = {
  culture: 'Alinhamento cultural', customer: 'Foco no cliente', teamwork: 'Trabalho em equipe',
  communication: 'Comunicação', commitment: 'Comprometimento', engagement: 'Engajamento',
  leadership: 'Liderança', active_listening: 'Escuta ativa',
};
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, run, disabled = false) {
  const node = el('button', text, 'rh-analysis-button');
  node.type = 'button';
  node.disabled = disabled;
  node.addEventListener('click', run);
  return node;
}

function field(labelText, input) {
  const label = el('label', null, 'rh-analysis-field');
  label.append(el('span', labelText), input);
  return label;
}

function pagination(page, hasMore, navigate) {
  const pager = el('nav', null, 'rh-analysis-pages');
  pager.setAttribute('aria-label', 'Páginas dos resultados');
  pager.append(button('Anterior', () => navigate(page - 1), page === 1), el('span', 'Página ' + page),
    button('Próxima', () => navigate(page + 1), !hasMore));
  return pager;
}

function status(text) {
  const p = el('p', text, 'rh-analysis-status');
  p.setAttribute('role', 'status');
  return p;
}

function planCard(plan) {
  const panel = el('details', null, 'rh-analysis-plan');
  const head = el('summary');
  const title = el('span');
  title.append(el('strong', plan.title), appendPersonName(el('small'), plan.ownerName || 'Responsável indisponível', undefined, undefined, plan.ownerNameBadges));
  head.append(title, el('span', plansByStatus[plan.status] || plan.status, 'rh-analysis-badge'));
  panel.append(head);
  const body = el('div', null, 'rh-analysis-plan-body');
  if (plan.description) body.append(el('p', plan.description));
  const data = el('dl');
  const detail = (label, value) => {
    if (!value) return;
    const field = el('dd');
    field.append(value);
    data.append(el('dt', label), field);
  };
  if (plan.ownerName) detail('Responsável', appendPersonName(el('span'), plan.ownerName, undefined, undefined, plan.ownerNameBadges));
  if (plan.leaderName) detail('Liderança', appendPersonName(el('span'), plan.leaderName, undefined, undefined, plan.leaderNameBadges));
  detail('Tipo', plan.structure?.type);
  if (plan.structure?.start) detail('Início', plan.structure.start.split('-').reverse().join('/'));
  if (plan.dueAt) detail('Prazo', plan.dueAt.split('-').reverse().join('/'));
  if (plan.structure?.duration) detail('Duração', plan.structure.duration + ' ' + plan.structure.unit);
  detail('Atualizado em', timestamp.format(new Date(plan.updatedAt)));
  body.append(data);
  for (const block of plan.structure?.blocks || []) {
    body.append(el('h4', block.name));
    const list = el('ul');
    for (const task of block.tasks || []) list.append(el('li', task.name + ' · ' + (task.done ? 'Concluída' : 'Pendente')));
    body.append(list);
  }
  panel.append(body);
  return panel;
}

export function mountMaxHubRhInsights(root, { area, request, onAuthError }) {
  const wrapper = el('section', null, 'rh-analysis');
  const title = { feedback: 'Feedbacks da equipe', pdi: 'Planos de desenvolvimento da equipe', gamification: 'Gamificação da equipe' }[area];
  const bar = el('form', null, 'rh-analysis-bar');
  const content = el('div', null, 'rh-analysis-content');
  wrapper.append(el('h2', title), bar, content);
  root.replaceChildren(wrapper);
  let live = true;
  let revision = 0;

  async function load(fetchData, draw, where = content) {
    const token = ++revision;
    where.replaceChildren(status('Carregando…'));
    try {
      const data = await fetchData();
      if (live && token === revision) {
        where.replaceChildren();
        draw(data);
      }
    } catch (error) {
      if (!live || token !== revision) return;
      if (error.status === 401) return onAuthError(error);
      where.replaceChildren(status(error.message || 'Falha ao carregar os registros.'),
        button('Tentar novamente', () => load(fetchData, draw, where)));
    }
  }

  if (area === 'feedback') {
    const month = el('input');
    month.type = 'month';
    bar.append(field('Mês de referência', month), button('Todo o período', () => { month.value = ''; refresh(); }));
    const refresh = () => load(() => request('/people/rh/feedback' + (month.value ? '?month=' + encodeURIComponent(month.value) : '')), data => {
      const summary = el('div', null, 'rh-analysis-counts');
      for (const [label, value] of [['Feedbacks enviados', data.feedbacks], ['Com resposta', data.replies]]) {
        const card = el('div');
        card.append(el('span', label), el('strong', number.format(value)));
        summary.append(card);
      }
      content.append(summary, el('h3', 'Médias da equipe por critério'),
        el('p', 'A média aparece a partir de ' + data.minimum + ' avaliadores por critério. As mensagens são privadas.'));
      const grid = el('div', null, 'rh-analysis-scores');
      for (const [key, label] of Object.entries(criteria)) {
        const row = el('div');
        const value = data.criteria[key];
        row.append(el('span', label), el('strong', Number.isFinite(value) ? number.format(value) + ' / 5' : 'Sem média'));
        if (Number.isFinite(value)) {
          const meter = el('meter');
          meter.min = 0;
          meter.max = 5;
          meter.value = value;
          meter.setAttribute('aria-label', label);
          row.append(meter);
        }
        grid.append(row);
      }
      content.append(grid);
    });
    month.addEventListener('change', refresh);
    bar.addEventListener('submit', event => { event.preventDefault(); refresh(); });
    refresh();
  } else if (area === 'pdi') {
    const search = el('input');
    search.type = 'search';
    search.maxLength = 160;
    const select = el('select');
    select.append(new Option('Todos', ''));
    for (const [key, label] of Object.entries(plansByStatus)) select.append(new Option(label, key));
    const submit = el('button', 'Filtrar', 'rh-analysis-button');
    submit.type = 'submit';
    bar.append(field('Colaborador, liderança ou plano', search), field('Situação', select), submit);
    let filters = { q: '', status: '' };
    const refresh = page => load(() => request('/people/rh/plans?' + new URLSearchParams({ ...filters, page })), data => {
      if (!data.items.length) content.append(status('Nenhum plano encontrado para estes filtros.'));
      for (const plan of data.items) content.append(planCard(plan));
      if (page > 1 || data.hasMore) content.append(pagination(page, data.hasMore, refresh));
    });
    bar.addEventListener('submit', event => {
      event.preventDefault();
      filters = { q: search.value.trim(), status: select.value };
      refresh(1);
    });
    refresh(1);
  } else {
    bar.hidden = true;
    load(() => request('/maxhub/leaderboard'), ({ entries }) => {
      if (!entries.length) { content.append(status('Nenhum colaborador no ranking.')); return; }
      const people = el('select');
      for (const person of entries) people.append(new Option(personOptionLabel(person), person.id));
      const search = el('input');
      search.type = 'search';
      search.placeholder = 'Nome do colaborador';
      bar.append(field('Buscar no ranking', search), field('Histórico de Maxcoin', people));
      bar.hidden = false;
      const split = el('div', null, 'rh-analysis-coins');
      const board = el('div', null, 'rh-analysis-panel');
      const ledger = el('div', null, 'rh-analysis-panel');
      split.append(board, ledger);
      content.append(split);
      const ledgerPage = page => {
        const person = entries.find(item => item.id === people.value);
        if (!person) return;
        load(() => request('/people/rh/gamification?' + new URLSearchParams({ person: person.id, page })), data => {
          ledger.append(appendPersonName(el('h3', 'Histórico de '), person.name, person.tenureYears, undefined, person.nameBadges), el('p', number.format(person.points) + ' Maxcoin'));
          if (!data.entries.length) ledger.append(status('Nenhuma movimentação nesta página.'));
          const list = el('ul', null, 'rh-analysis-ledger');
          for (const item of data.entries) {
            const row = el('li');
            const event = el('span');
            event.append(el('strong', item.label), el('small', timestamp.format(new Date(item.createdAt))));
            row.append(event, el('span', '+' + number.format(item.points), 'rh-analysis-badge'));
            list.append(row);
          }
          ledger.append(list);
          if (page > 1 || data.hasMore) ledger.append(pagination(page, data.hasMore, ledgerPage));
        }, ledger);
      };
      const renderBoard = () => {
        board.replaceChildren(el('h3', 'Ranking de Maxcoin'));
        const list = el('ul', null, 'rh-analysis-ranking');
        const term = search.value.trim().toLocaleLowerCase('pt-BR');
        for (const person of entries.filter(item => item.name.toLocaleLowerCase('pt-BR').includes(term))) {
          const row = el('li');
          const choice = button('', () => { people.value = person.id; renderBoard(); ledgerPage(1); });
          choice.setAttribute('aria-pressed', String(person.id === people.value));
          choice.append(el('small', person.rank + 'º'), appendPersonName(el('span'), person.name, person.tenureYears, undefined, person.nameBadges), el('strong', number.format(person.points)));
          row.append(choice);
          list.append(row);
        }
        if (!list.children.length) board.append(status('Nenhum colaborador encontrado.'));
        board.append(list);
      };
      renderBoard();
      ledgerPage(1);
      people.addEventListener('change', () => { renderBoard(); ledgerPage(1); });
      search.addEventListener('input', renderBoard);
      bar.addEventListener('submit', event => event.preventDefault());
    });
  }

  return () => { live = false; ++revision; };
}

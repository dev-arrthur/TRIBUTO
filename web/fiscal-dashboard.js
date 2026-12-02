const situations = [
  { key: 'regular', label: 'Regulares', singular: 'Regular', icon: 'check2' },
  { key: 'pending', label: 'Pendentes', singular: 'Pendente', icon: 'list-task' },
  { key: 'overdue', label: 'Em atraso', singular: 'Em atraso', icon: 'clock-history' },
  { key: 'unknown', label: 'Sem informação', singular: 'Sem informação', icon: 'journal-text' },
];
const pageSize = 25;
const number = new Intl.NumberFormat('pt-BR');
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function icon(name) {
  const glyph = element('i', 'bi bi-' + name);
  glyph.setAttribute('aria-hidden', 'true');
  return glyph;
}

function button(label, action, className = 'button button-quiet') {
  const control = element('button', className, label);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function formatTimestamp(value) {
  if (!value) return 'Sem coleta';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Data indisponível' : dateTime.format(date);
}

export function mountFiscalDashboard(root, { request, clientDocumentLabel, clientUrl, canRead, canReadWork, goTo, onUnauthorized }) {
  const heading = element('header', 'ft-heading');
  const headings = element('div');
  const title = element('h1', '', 'Painel Tributário');
  title.id = 'fiscalDashboardTitle';
  headings.append(title, element('p', '', 'Classificação interna das empresas ativas da carteira, com base nas CNDs e nas pendências tributárias.'));
  heading.append(headings);
  root.replaceChildren(heading);
  if (!canRead) {
    const blocked = element('div', 'ft-feedback');
    blocked.append(element('p', '', 'A consulta das empresas exige a permissão de documentos fiscais.'));
    if (canReadWork) blocked.append(button('Ver obrigações', () => goTo('obrigacoes')));
    root.append(blocked);
    return () => root.replaceChildren();
  }

  let selected = '', page = 1, controller, timer, closed = false;
  const refresh = button('Atualizar', () => load());
  refresh.prepend(icon('arrow-clockwise'));
  const actions = element('div', 'ft-tools');
  actions.append(button('Consultar notas fiscais', () => {
    goTo('carteira');
    document.getElementById('fiscalDocumentTools')?.focus();
  }), refresh);
  heading.append(actions);

  const metrics = element('div', 'ft-metrics');
  metrics.setAttribute('role', 'group');
  metrics.setAttribute('aria-label', 'Filtrar empresas da carteira por situação');
  const cards = situations.map(situation => {
    const card = button('', () => changeStatus(selected === situation.key ? '' : situation.key), 'ft-metric');
    card.dataset.situation = situation.key;
    card.setAttribute('aria-pressed', 'false');
    const label = element('span', 'ft-metric-label', situation.label);
    const value = element('strong', '', '—');
    const symbol = element('span', 'ft-symbol');
    symbol.append(icon(situation.icon));
    card.append(label, value, symbol);
    metrics.append(card);
    return { card, value, key: situation.key };
  });

  const listing = element('section', 'ft-list');
  const toolbar = element('header', 'ft-toolbar');
  const listTitle = element('h2', '', 'Empresas da carteira');
  const tools = element('div', 'ft-tools');
  const search = element('label', 'ft-search');
  const searchInput = element('input');
  searchInput.type = 'search';
  searchInput.maxLength = 100;
  searchInput.placeholder = 'Buscar empresa ou CNPJ';
  search.append(icon('search'), element('span', 'sr-only', 'Buscar empresa por nome ou CNPJ'), searchInput);
  const statusSelect = element('select', 'ft-select');
  statusSelect.setAttribute('aria-label', 'Situação da empresa');
  statusSelect.add(new Option('Todas as situações', ''));
  for (const situation of situations) statusSelect.add(new Option(situation.label, situation.key));
  statusSelect.addEventListener('change', () => changeStatus(statusSelect.value));
  searchInput.addEventListener('input', () => { page = 1; load(250); });
  tools.append(search, statusSelect);
  toolbar.append(listTitle, tools);

  const message = element('p', 'ft-result');
  message.setAttribute('role', 'status');
  const table = element('table', 'ft-table');
  table.setAttribute('aria-label', 'Situação fiscal por empresa');
  const thead = table.createTHead().insertRow();
  for (const name of ['Empresa', 'Situação', 'Última coleta', 'Consulta']) {
    const cell = element('th', '', name);
    cell.scope = 'col';
    thead.append(cell);
  }
  const body = table.createTBody();
  const pager = element('nav', 'fiscal-pager');
  pager.setAttribute('aria-label', 'Páginas de empresas da carteira');
  const pageLabel = element('span');
  const prev = button('Anterior', () => { page--; load(); });
  const next = button('Próxima', () => { page++; load(); });
  pager.append(prev, pageLabel, next);
  listing.append(toolbar, message, table, pager);

  const criteria = element('details', 'ft-criteria');
  criteria.append(element('summary', '', 'Como a situação é calculada'),
    element('p', '', 'A situação considera as coletas de CNDs e pendências tributárias dos últimos 30 dias. Uma empresa aparece como regular quando as duas fontes têm dados completos, com certidão vigente e sem apontamentos.'),
    element('p', '', 'Apontamentos em aberto aparecem como pendentes. Um prazo ou uma certidão vencida aparece em atraso. Dados ausentes, antigos ou inconclusivos ficam sem informação quando nenhuma fonte recente registra um problema. A classificação serve para acompanhamento interno.'));
  root.append(metrics, criteria, listing);

  function changeStatus(key) {
    selected = key;
    page = 1;
    statusSelect.value = key;
    for (const { card, key: cardKey } of cards) card.setAttribute('aria-pressed', String(cardKey === key));
    load();
  }

  function showCompany(company) {
    const row = body.insertRow();
    const identity = row.insertCell();
    const documentNumber = clientDocumentLabel(company.document || company.cnpj);
    identity.append(element('strong', '', company.name || 'Empresa'), element('small', '', documentNumber));
    const situation = situations.find(item => item.key === company.status) || situations[3];
    const pill = element('span', 'ft-status', situation.singular);
    pill.dataset.situation = situation.key;
    row.insertCell().append(pill);
    const lastCheck = row.insertCell();
    lastCheck.className = 'ft-last-check';
    lastCheck.append(element('span', 'ft-mobile-label', 'Última coleta'), document.createTextNode(formatTimestamp(company.lastCheckedAt)));
    const action = element('a', 'ft-open', 'Abrir fiscal');
    const key = /^\d{14}$/.test(company.cnpj) ? company.cnpj : company.id;
    action.href = clientUrl(key, 'modulos', 'fiscal');
    action.setAttribute('aria-label', 'Abrir fiscal de ' + (company.name || documentNumber));
    action.append(icon('chevron-right'));
    row.insertCell().append(action);
  }

  async function fetchPage(active) {
    const q = searchInput.value.trim();
    const params = new URLSearchParams({ page, limit: pageSize });
    if (q) params.set('q', q);
    if (selected) params.set('status', selected);
    try {
      const data = await request('/fiscal/portfolio?' + params, { signal: active.signal });
      if (closed || active.signal.aborted) return;
      if (!data.companies.length && page > 1) { page = Math.max(1, Math.ceil(data.total / pageSize)); load(); return; }
      for (const { value, key } of cards) value.textContent = number.format(data.totals[key]);
      const count = data.total;
      message.textContent = count ? (count === 1 ? '1 empresa' : number.format(count) + ' empresas') + (q || selected ? ' neste filtro.' : ' na carteira.')
        : q || selected ? 'Nenhuma empresa corresponde aos filtros.' : 'Nenhuma empresa ativa com CNPJ na sua carteira.';
      data.companies.forEach(showCompany);
      table.hidden = !data.companies.length;
      pager.hidden = page === 1 && !data.hasMore;
      pageLabel.textContent = 'Página ' + page + ' de ' + Math.max(1, Math.ceil(count / pageSize));
      prev.disabled = page === 1;
      next.disabled = !data.hasMore;
    } catch (error) {
      if (closed || active.signal.aborted) return;
      for (const { value } of cards) value.textContent = '—';
      if (error.status === 401) { onUnauthorized(error); return; }
      message.textContent = error.status === 403 ? 'Seu acesso à consulta fiscal não está disponível.' : 'Não foi possível carregar a carteira. Use Atualizar para tentar novamente.';
    } finally {
      if (!closed && !active.signal.aborted) {
        refresh.disabled = false;
        listing.setAttribute('aria-busy', 'false');
      }
    }
  }

  function load(delay = 0) {
    clearTimeout(timer);
    controller?.abort();
    controller = new AbortController();
    body.replaceChildren();
    table.hidden = pager.hidden = true;
    refresh.disabled = true;
    listing.setAttribute('aria-busy', 'true');
    message.textContent = 'Consultando a carteira…';
    if (delay) timer = setTimeout(() => fetchPage(controller), delay);
    else void fetchPage(controller);
  }
  load();
  return () => {
    closed = true;
    clearTimeout(timer);
    controller?.abort();
    root.replaceChildren();
  };
}

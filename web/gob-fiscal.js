import { fiscalPanel } from './fiscal-navigation.js';

const pageSize = 25;
const number = new Intl.NumberFormat('pt-BR');
const timestamp = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const sensitive = /senha|password|passphrase|token|api[\s_-]?key|secret|segredo|private[\s_-]?key|chave[\s_-]?privada|base64|pkcs|\.pfx|\.p12|\bpem\b/i;
const stateTitles = {
  not_configured: 'Integração aguardando configuração', unsupported: 'Consulta não fornecida pelo GOB',
  unmatched: 'Empresa sem vínculo no GOB', ambiguous: 'Vínculo da empresa precisa de conferência',
  unavailable: 'Consulta indisponível no momento',
};
const stateMessages = {
  not_configured: 'Peça ao administrador para configurar o acesso ao GOB e tente novamente.',
  unsupported: 'Esta consulta não está disponível na API do GOB. Outras fontes do Fiscal continuam acessíveis pelo menu.',
  unmatched: 'Não foi encontrado um cadastro correspondente ao documento desta empresa no GOB.',
  ambiguous: 'Há mais de um cadastro correspondente. O administrador precisa conferir o vínculo antes de consultar os dados.',
  unavailable: 'Não foi possível confirmar os dados desta consulta. Use Atualizar para tentar novamente.',
};
const providerMessages = {
  GOB_ACCESS_DENIED: 'O GOB recusou o acesso desta integração. Os dados desta empresa ainda não puderam ser consultados.',
  GOB_AUTH_FAILED: 'O GOB não aceitou o acesso configurado. Peça ao administrador para conferir a integração.',
  GOB_RATE_LIMITED: 'O GOB limitou temporariamente as consultas. Aguarde e use Atualizar para tentar novamente.',
  GOB_TIMEOUT: 'O GOB não respondeu a tempo. Use Atualizar para tentar novamente.',
  GOB_BUSY: 'Há outras consultas em andamento. Aguarde e tente novamente.',
  GOB_SCOPE_UNVERIFIED: 'O vínculo dos dados com esta empresa não pôde ser confirmado. A consulta não será exibida.',
};

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function glyph(name) {
  const item = element('i', 'bi bi-' + name);
  item.setAttribute('aria-hidden', 'true');
  return item;
}

function button(label, callback, className = 'button button-quiet') {
  const control = element('button', className, label);
  control.type = 'button';
  control.addEventListener('click', callback);
  return control;
}

function panelId(panel) { return typeof panel === 'string' ? panel : panel?.id || 'overview'; }
function panelLabel(panel) { return (typeof panel === 'object' && panel?.label) || fiscalPanel(panelId(panel))?.label || 'Consulta fiscal'; }
function normalized(value) { return String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR'); }
function documentLabel(value) {
  return String(value || '').replace(/^([A-Z\d]{2})([A-Z\d]{3})([A-Z\d]{3})([A-Z\d]{4})(\d{2})$/i, '$1.$2.$3/$4-$5')
    .replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
}
function dateLabel(value) {
  if (!value) return 'Ainda não consultado';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Data não informada' : timestamp.format(date);
}
function valueLabel(value) {
  if (value === null || value === undefined || value === '') return 'Não informado';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (typeof value === 'number') return Number.isFinite(value) ? number.format(value) : 'Não informado';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter(item => ['string', 'number', 'boolean'].includes(typeof item)).map(valueLabel).join(' · ') || 'Não informado';
  return 'Informação estruturada';
}
function safeFields(record) {
  return (Array.isArray(record?.fields) ? record.fields : []).filter(field => field && typeof field.label === 'string'
    && !sensitive.test(field.label) && !sensitive.test(String(field.key || '')));
}
function feedback(title, message, type = 'neutral') {
  const card = element('div', 'gob-feedback');
  card.dataset.tone = type;
  card.append(glyph(type === 'error' ? 'exclamation-circle' : 'journal-text'), element('h3', '', title), element('p', '', message));
  return card;
}
function sourceLabel(configured) {
  const label = element('span', 'gob-source', 'GOB');
  label.dataset.configured = String(configured);
  return label;
}

function heading(label, description, refresh) {
  const header = element('header', 'gob-heading');
  const copy = element('div');
  copy.append(element('h2', '', label));
  if (description) copy.append(element('p', '', description));
  header.append(copy);
  if (refresh) header.append(refresh);
  return header;
}

function pager(onPrevious, onNext) {
  const nav = element('nav', 'gob-pager');
  nav.setAttribute('aria-label', 'Páginas da consulta');
  const previous = button('Anterior', onPrevious);
  const next = button('Próxima', onNext);
  const label = element('span');
  label.setAttribute('role', 'status');
  nav.append(previous, label, next);
  nav.hidden = true;
  return {
    element: nav,
    update(page, total, hasMore) {
      previous.disabled = page <= 1;
      next.disabled = !hasMore;
      const pages = typeof total === 'number' && total >= 0 ? Math.max(1, Math.ceil(total / pageSize)) : null;
      label.textContent = 'Página ' + page + (pages ? ' de ' + pages : '');
      nav.hidden = page === 1 && !hasMore;
    },
  };
}

function recordCard(record, index) {
  const fields = safeFields(record);
  const card = element('details', 'gob-record');
  const summary = element('summary');
  const summaryHeading = element('div', 'gob-record-head');
  const caption = element('span', 'gob-record-title', 'Registro ' + number.format(index));
  const titleField = fields.find(field => /^(nome|descri[cç][aã]o|t[ií]tulo|n[uú]mero|obriga[cç][aã]o|tipo de obriga[cç][aã]o)$/i.test(field.label));
  if (titleField && valueLabel(titleField.value) !== 'Não informado') caption.textContent = valueLabel(titleField.value);
  const status = fields.find(field => /situa[cç][aã]o|^status$/i.test(field.label));
  summaryHeading.append(caption);
  if (status) summaryHeading.append(element('span', 'gob-record-status', valueLabel(status.value)));
  summaryHeading.append(glyph('chevron-down'));
  const preview = element('div', 'gob-record-preview');
  for (const field of fields.filter(field => field !== titleField && field !== status).slice(0, 3)) {
    const fact = element('div');
    fact.append(element('span', '', field.label), element('strong', '', valueLabel(field.value)));
    preview.append(fact);
  }
  const details = element('dl', 'gob-record-fields');
  for (const field of fields) {
    const pair = element('div');
    pair.append(element('dt', '', field.label), element('dd', '', valueLabel(field.value)));
    details.append(pair);
  }
  if (!fields.length) details.append(element('p', '', 'Este registro não possui campos disponíveis para exibição.'));
  summary.append(summaryHeading, preview);
  card.append(summary, details);
  return card;
}

export function mountGobFiscal(root, { key, panel = 'overview', request, onUnauthorized, onChangeCompany, onNavigate }) {
  let closed = false, controller, currentRecords = [], currentData;
  let page = 1;
  const id = panelId(panel);
  const workspace = element('section', 'gob-workspace');
  workspace.setAttribute('aria-label', 'Dados fiscais do GOB');
  const refresh = button('Atualizar', () => load());
  refresh.prepend(glyph('arrow-clockwise'));
  const header = heading(panelLabel(panel), 'Dados consultados para a empresa selecionada.', refresh);
  const meta = element('div', 'gob-meta');
  const source = sourceLabel(false);
  const queried = element('span', '', 'Ainda não consultado');
  meta.append(source, queried);
  if (onChangeCompany) meta.append(button('Acessar outra empresa', onChangeCompany, 'text-button'));
  const toolbar = element('div', 'gob-toolbar');
  const search = element('label', 'gob-search');
  const input = element('input');
  input.type = 'search';
  input.maxLength = 120;
  input.placeholder = 'Buscar nesta página';
  search.append(glyph('search'), element('span', 'sr-only', 'Buscar nos registros desta página'), input);
  toolbar.append(search, element('small', 'gob-search-note', 'A busca considera os registros da página atual.'));
  toolbar.hidden = true;
  const result = element('p', 'gob-result');
  result.setAttribute('role', 'status');
  const list = element('div', 'gob-record-list');
  const navigation = pager(() => { page--; input.value = ''; load(); }, () => { page++; input.value = ''; load(); });
  const catalog = element('section', 'gob-catalog');
  catalog.hidden = true;
  workspace.append(header, meta, result, toolbar, list, navigation.element, catalog);
  root.replaceChildren(workspace);
  input.addEventListener('input', renderRecords);

  function renderRecords() {
    const q = normalized(input.value.trim());
    const records = q ? currentRecords.filter(record => safeFields(record).some(field => normalized(field.label + ' ' + valueLabel(field.value)).includes(q))) : currentRecords;
    list.replaceChildren();
    if (!records.length) {
      list.append(feedback(q ? 'Nenhum resultado nesta página' : 'Nenhum registro retornado', q
        ? 'Tente outro termo ou consulte outra página.' : 'O GOB não retornou registros para esta consulta. Esse resultado não confirma a regularidade da empresa.'));
    } else for (const record of records) list.append(recordCard(record, (page - 1) * pageSize + currentRecords.indexOf(record) + 1));
    const total = typeof currentData?.total === 'number' ? currentData.total : null;
    result.textContent = q ? `${number.format(records.length)} de ${number.format(currentRecords.length)} registros nesta página.`
      : total !== null ? `${number.format(total)} ${total === 1 ? 'registro retornado' : 'registros retornados'} pelo GOB.`
        : `${number.format(currentRecords.length)} ${currentRecords.length === 1 ? 'registro nesta página' : 'registros nesta página'}.`;
  }

  async function loadCatalog(active) {
    if (!onNavigate || id !== 'overview') return;
    try {
      const data = await request('/fiscal/gob/status', { signal: active.signal });
      if (closed || active.signal.aborted) return;
      const items = (Array.isArray(data.catalog) ? data.catalog : []).filter(item => item.supported
        && !['overview', 'carteira', 'clientes', 'obrigacoes', 'entregas'].includes(item.id));
      if (!items.length) return;
      const links = element('div', 'gob-catalog-links');
      for (const item of items) links.append(button(item.label || panelLabel(item.id), () => onNavigate(item.id), 'gob-catalog-link'));
      catalog.replaceChildren(element('h3', '', 'Consultas disponíveis'), links);
      catalog.hidden = false;
    } catch { /* The main query has its own status and retry control. */ }
  }

  async function load() {
    controller?.abort();
    const active = controller = new AbortController();
    refresh.disabled = true;
    source.dataset.configured = 'pending';
    queried.textContent = 'Consulta em andamento…';
    navigation.element.hidden = toolbar.hidden = catalog.hidden = true;
    list.replaceChildren();
    workspace.setAttribute('aria-busy', 'true');
    result.textContent = 'Consultando o GOB…';
    if (!key) {
      source.dataset.configured = 'false';
      queried.textContent = 'Consulta não concluída';
      result.textContent = '';
      list.append(feedback('Selecione uma empresa', 'Abra uma empresa da sua carteira para consultar seus dados no GOB.'));
      workspace.setAttribute('aria-busy', 'false');
      refresh.disabled = false;
      return;
    }
    void loadCatalog(active);
    try {
      const params = new URLSearchParams({ page, limit: pageSize });
      const data = await request('/fiscal/gob/companies/' + encodeURIComponent(key) + '/' + encodeURIComponent(id) + '?' + params, { signal: active.signal });
      if (closed || active.signal.aborted) return;
      currentData = data;
      source.dataset.configured = String(data.configured === true);
      queried.textContent = data.status === 'success' && data.available !== false && data.queriedAt
        ? 'Consultado em ' + dateLabel(data.queriedAt) : 'Consulta não concluída';
      header.querySelector('h2').textContent = data.panel?.label || panelLabel(panel);
      if (data.company?.name) header.querySelector('p').textContent = [data.company.name, documentLabel(data.company.document)].filter(Boolean).join(' · ');
      const status = data.configured === false ? 'not_configured' : data.status;
      if (data.available === false || (status && status !== 'success')) {
        result.textContent = '';
        list.append(feedback(stateTitles[status] || 'Consulta não disponível', status === 'not_configured' ? stateMessages.not_configured
          : data.message || stateMessages[status] || stateMessages.unavailable));
        return;
      }
      currentRecords = Array.isArray(data.records) ? data.records : [];
      if (!currentRecords.length && page > 1 && typeof data.total === 'number' && data.total >= 0) {
        page = Math.min(page - 1, Math.max(1, Math.ceil(data.total / pageSize)));
        load();
        return;
      }
      toolbar.hidden = !currentRecords.length;
      renderRecords();
      navigation.update(page, data.total, data.hasMore === true);
    } catch (error) {
      if (closed || active.signal.aborted) return;
      source.dataset.configured = 'unknown';
      queried.textContent = 'Consulta não concluída';
      result.textContent = '';
      if (error.status === 401) { onUnauthorized?.(error); return; }
      list.append(feedback(error.status === 403 ? 'Consulta sem permissão' : 'Não foi possível consultar o GOB',
        error.status === 403 ? 'Seu acesso não permite consultar os dados fiscais desta empresa.'
          : providerMessages[error.code] || (error.status === 429 ? 'O limite de consultas foi atingido. Aguarde e use Atualizar para tentar novamente.'
            : 'Os dados não foram confirmados. Use Atualizar para tentar novamente.'), 'error'));
    } finally {
      if (!closed && controller === active && !active.signal.aborted) {
        refresh.disabled = false;
        workspace.setAttribute('aria-busy', 'false');
      }
    }
  }
  void load();
  return () => { closed = true; controller?.abort(); root.replaceChildren(); };
}

export function mountGobFiscalPortfolio(root, { panel = 'overview', request, fiscalCompanyUrl, onUnauthorized }) {
  let closed = false, controller, timer, page = 1;
  const id = panelId(panel);
  const workspace = element('section', 'gob-workspace gob-portfolio');
  const refresh = button('Atualizar', () => load());
  refresh.prepend(glyph('arrow-clockwise'));
  const header = heading(panelLabel(panel), 'Selecione uma empresa da sua carteira para consultar esta rotina.', refresh);
  const search = element('label', 'gob-search');
  const input = element('input');
  input.type = 'search';
  input.maxLength = 100;
  input.placeholder = 'Buscar empresa ou CNPJ';
  search.append(glyph('search'), element('span', 'sr-only', 'Buscar empresa por nome ou CNPJ'), input);
  const result = element('p', 'gob-result');
  result.setAttribute('role', 'status');
  const list = element('div', 'gob-company-list');
  const navigation = pager(() => { page--; load(); }, () => { page++; load(); });
  workspace.append(header, search, result, list, navigation.element);
  root.replaceChildren(workspace);
  input.addEventListener('input', () => { page = 1; load(250); });

  async function fetchPage(active) {
    try {
      const params = new URLSearchParams({ page, limit: pageSize });
      if (input.value.trim()) params.set('q', input.value.trim());
      const data = await request('/fiscal/portfolio?' + params, { signal: active.signal });
      if (closed || active.signal.aborted) return;
      const companies = Array.isArray(data.companies) ? data.companies : [];
      if (!companies.length && page > 1 && typeof data.total === 'number') {
        page = Math.min(page - 1, Math.max(1, Math.ceil(data.total / pageSize)));
        load();
        return;
      }
      result.textContent = `${number.format(data.total || 0)} ${(data.total || 0) === 1 ? 'empresa disponível' : 'empresas disponíveis'}.`;
      for (const company of companies) {
        const row = element('article', 'gob-company');
        const identity = element('div');
        identity.append(element('strong', '', company.name || 'Empresa'), element('span', '', documentLabel(company.document || company.cnpj)));
        const key = /^\d{14}$/.test(company.cnpj) ? company.cnpj : company.id;
        const open = element('a', 'button button-quiet', 'Consultar');
        open.href = fiscalCompanyUrl ? fiscalCompanyUrl(key, id) : '/home#client-' + encodeURIComponent(key) + '/modulos/fiscal' + (id === 'overview' ? '' : '/painel-' + encodeURIComponent(id));
        open.setAttribute('aria-label', 'Consultar ' + panelLabel(panel) + ' de ' + (company.name || company.document || company.cnpj));
        row.append(identity, open);
        list.append(row);
      }
      if (!companies.length) list.append(feedback('Nenhuma empresa encontrada', input.value.trim() ? 'Tente outro nome ou documento.' : 'Não há empresas ativas disponíveis na sua carteira.'));
      navigation.update(page, data.total, data.hasMore === true);
    } catch (error) {
      if (closed || active.signal.aborted) return;
      result.textContent = '';
      if (error.status === 401) { onUnauthorized?.(error); return; }
      list.append(feedback(error.status === 403 ? 'Consulta sem permissão' : 'Não foi possível carregar as empresas', error.status === 403
        ? 'Seu acesso não permite consultar a carteira fiscal.' : 'Use Atualizar para tentar novamente.', 'error'));
    } finally {
      if (!closed && controller === active && !active.signal.aborted) {
        refresh.disabled = false;
        workspace.setAttribute('aria-busy', 'false');
      }
    }
  }
  function load(delay = 0) {
    clearTimeout(timer);
    controller?.abort();
    const active = controller = new AbortController();
    refresh.disabled = true;
    navigation.element.hidden = true;
    workspace.setAttribute('aria-busy', 'true');
    list.replaceChildren();
    result.textContent = 'Consultando empresas…';
    if (delay) timer = setTimeout(() => fetchPage(active), delay);
    else void fetchPage(active);
  }
  load();
  return () => { closed = true; clearTimeout(timer); controller?.abort(); root.replaceChildren(); };
}

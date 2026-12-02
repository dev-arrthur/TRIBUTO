import { fiscalCompanyPanel, fiscalCompanyRoute, fiscalCompanyTabUrl } from './fiscal-navigation.js';

const groups = {
  Fiscal: { nfe: 'NF-e', nfce: 'NFC-e', cte: 'CT-e', nfse: 'NFS-e' },
  Pendências: { cnds: 'CNDs', tributarias: 'Tributárias e Fiscais', trabalhistas: 'Trabalhistas', contabeis: 'Contábeis', certificados: 'Certificados Digitais' },
};
const labels = { fiscal: 'Fiscal', ...groups.Fiscal, ...groups.Pendências };
const fiscalTabs = ['resumo', 'documentos', 'pendencias', 'acesso', ...Object.keys(groups.Fiscal)];
const statuses = { open: 'Em aberto', in_progress: 'Em andamento', done: 'Concluída' };
const documentStatus = { active: 'Ativo', cancelled: 'Cancelado', substituted: 'Substituído', unknown: 'Não informada' };
const date = value => value ? value.slice(0, 10).split('-').reverse().join('/') : '';
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const clientId = /^(?:[a-z\d]{11,14}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;

export function companyRoute(view) {
  if (view.startsWith('/')) return fiscalCompanyRoute(view);
  const [path, query = '', ...additional] = view.split('?');
  if (additional.length) return null;
  const [base, step = '', module = '', ...extra] = path.split('/');
  if (base.startsWith('client-') && clientId.test(base.slice(7)) && step === 'modulos' && module === 'fiscal' && extra.length <= 1) {
    const tab = extra[0] || 'resumo';
    if (fiscalTabs.includes(tab) || fiscalCompanyPanel(tab)) {
      const route = { view: 'client-fiscal', key: base.slice(7), step, module, tab };
      if (!query) return route;
      const filter = new URLSearchParams(query);
      const from = filter.get('from'), to = filter.get('to');
      if (!(tab === 'documentos' || Object.hasOwn(groups.Fiscal, tab)) || filter.size !== 2 ||
        ![from, to].every(value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) || from > to) return null;
      return { ...route, period: { from, to } };
    }
    return null;
  }
  if (extra.length || query) return null;
  if (base === 'companies' && (!step || Object.hasOwn(labels, step)) && !module) {
    return { view: 'companies', module: step };
  }
  const key = base.startsWith('client-') && base.slice(7);
  if (!key || !clientId.test(key)) return null;
  if (step === 'modulos' && (!module || Object.hasOwn(labels, module))) return { view: 'client-detail', key, step, module };
  if ((!step || step === 'aplicativo') && !module) return { view: 'client-detail', key, step: step || 'dados', module };
  return null;
}

export function directoryUrl(module = '') {
  return '/home#companies' + (module ? '/' + module : '');
}

export function clientUrl(key, step = 'dados', module = '') {
  if (step === 'modulos' && (module === 'fiscal' || module.startsWith('fiscal/'))) {
    const tab = module === 'fiscal' ? 'resumo' : module.slice(7);
    return fiscalCompanyTabUrl(key, tab);
  }
  return '/home#client-' + encodeURIComponent(key) + (step === 'dados' ? '' : '/' + step) + (module ? '/' + module : '');
}

function el(tag, text, cls) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

function link(text, href, active) {
  const a = el('a', text);
  a.href = href;
  if (active) a.setAttribute('aria-current', 'page');
  return a;
}

function action(text, click, cls = 'button button-quiet') {
  const button = el('button', text, cls);
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}

function status(text) {
  const p = el('p', text, 'company-note');
  p.setAttribute('role', 'status');
  return p;
}

function menuIcon(name) {
  const glyph = el('i', null, 'bi bi-' + name);
  glyph.setAttribute('aria-hidden', 'true');
  return glyph;
}

export function renderCompanySidebar(nav, key, selected = '', step = '', manageModules = true) {
  const directory = link('Empresas & Clientes', directoryUrl(), !key);
  directory.prepend(menuIcon('buildings'));
  nav.replaceChildren(directory);
  if (!key || !manageModules) return;
  const modules = el('details', null, 'company-sidebar-modules');
  modules.open = true;
  const title = el('summary', 'Módulos');
  title.prepend(menuIcon('grid'));
  modules.append(title);
  for (const [group, entries] of Object.entries(groups)) {
    if (group === 'Fiscal') {
      const fiscal = link('Fiscal', clientUrl(key, 'modulos', 'fiscal'), selected === 'fiscal');
      fiscal.prepend(menuIcon('receipt'));
      modules.append(fiscal);
      if (selected === 'fiscal' || Object.hasOwn(entries, selected)) {
        const shortcuts = el('div', null, 'company-sidebar-group');
        for (const [id, label] of Object.entries(entries)) shortcuts.append(link(label, clientUrl(key, 'modulos', 'fiscal/' + id), id === selected));
        modules.append(shortcuts);
      }
      continue;
    }
    const section = el('details', null, 'company-sidebar-group');
    section.open = Object.hasOwn(entries, selected) || (step === 'modulos' && !selected && group === 'Fiscal');
    section.append(el('summary', group));
    for (const [id, label] of Object.entries(entries)) section.append(link(label, clientUrl(key, 'modulos', id), id === selected));
    modules.append(section);
  }
  nav.append(modules);
}

function appendPageControls(root, page, hasMore, load) {
  if (page === 1 && !hasMore) return;
  const nav = el('div', null, 'company-pages');
  if (page > 1) nav.append(action('Anterior', () => load(page - 1)));
  nav.append(el('span', 'Página ' + page));
  if (hasMore) nav.append(action('Próxima', () => load(page + 1)));
  root.append(nav);
}

export function renderConsultations(root, { client, module, fiscal, request }) {
  const panel = el('article', null, 'surface company-query');
  panel.append(el('h2', labels[module] || 'Consultas da empresa'));
  root.replaceChildren(panel);
  if (!module) {
    const entry = link('Abrir módulo Fiscal', clientUrl(client.id, 'modulos', 'fiscal'));
    entry.className = 'button button-primary';
    panel.append(status('Acompanhe os documentos e a situação fiscal desta empresa.'), entry);
    const choose = action('Escolher consulta', () => document.getElementById('openMenu').click(), 'button button-quiet company-mobile-choose');
    panel.append(choose);
    return;
  }
  const invoices = Object.hasOwn(groups.Fiscal, module);
  const certificate = module === 'certificados';
  const base = '/clients/' + encodeURIComponent(client.id) + (invoices || certificate ? '/consultas/' : '/pendencias/') + module;
  const list = el('div', null, 'company-query-list');
  const feedback = status('Consultando…');
  const refresh = action('Atualizar', () => void load(page));
  const legacy = el('details', null, 'company-legacy');
  const legacyItems = el('div', null, 'company-query-list');
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let page = 1, serial = 0, inFlight = false, legacySerial = 0;
  const current = () => !controller.signal.aborted && panel.isConnected;
  const fetched = value => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(value));
  const drawItem = row => {
    const item = el('article', null, 'company-query-item');
    item.append(el('strong', row.title));
    if (row.statusLabel) item.append(el('span', row.statusLabel));
    if (row.issuer) item.append(el('small', row.issuer));
    if (row.note) item.append(el('p', row.note));
    if (row.due) item.append(el('small', (module === 'cnds' ? 'Validade / prazo ' : 'Prazo ') + date(row.due)));
    if (row.source) item.append(el('small', 'Fonte: ' + row.source));
    return item;
  };
  async function loadLegacy(legacyPage = 1) {
    const generation = ++legacySerial;
    try {
      const result = await request(base + '?historico=manual&page=' + legacyPage, options);
      if (!current() || generation !== legacySerial) return;
      legacyItems.replaceChildren(...result.items.map(row => drawItem({ ...row, statusLabel: statuses[row.status] })));
      appendPageControls(legacyItems, legacyPage, result.hasMore, loadLegacy);
    } catch (error) {
      if (current() && generation === legacySerial) legacyItems.replaceChildren(status(error.message), action('Tentar novamente', () => loadLegacy(legacyPage)));
    }
  }
  if (!invoices && !certificate) {
    legacy.hidden = true;
    legacy.append(el('summary', 'Histórico de registros manuais'), legacyItems);
    legacy.addEventListener('toggle', () => { if (legacy.open) void loadLegacy(); });
  }
  function drawDocuments(result) {
    if (!result.linked) {
      feedback.textContent = 'Esta empresa não possui CNPJ numérico vinculado para consultar documentos fiscais.';
      return;
    }
    const coverage = result.coverage;
    feedback.textContent = coverage?.lastSeenAt
      ? 'Último lote do agente em ' + fetched(coverage.lastSeenAt) + (coverage.lastNsu != null ? ' · NSU ' + coverage.lastNsu : '')
      : 'Ainda não há lote confirmado do agente para este CNPJ e tipo de documento.';
    if (!result.documents.length) list.append(status('Nenhum documento de emissão recebido nesta consulta.'));
    for (const row of result.documents) {
      const item = el('article', null, 'company-query-item');
      item.append(el('strong', labels[module] + ' nº ' + (row.number || '—')), el('small', row.documentKey, 'company-document-key'));
      const details = [date(row.issuedAt), row.amountCents != null ? money.format(Number(row.amountCents) / 100) : null, documentStatus[row.status]].filter(Boolean);
      item.append(el('span', details.join(' · ')));
      list.append(item);
    }
  }
  function drawCertificate(cert) {
    feedback.textContent = cert ? 'Certificado A1 vinculado ao cadastro desta empresa.' : 'Nenhum certificado A1 vinculado a esta empresa.';
    if (cert) {
      list.append(el('strong', cert.fileName), el('span', (Date.parse(cert.expiresAt) <= Date.now() ? 'Vencido em ' : 'Validade até ') + fetched(cert.expiresAt)));
      if (cert.createdAt) list.append(el('small', 'Cadastrado em ' + fetched(cert.createdAt)));
    }
  }
  function drawCollection(result) {
    legacy.hidden = !result.legacyAvailable;
    if (!result.linked) {
      feedback.textContent = 'Esta empresa não possui CNPJ numérico vinculado para consultar a coleta.';
      return;
    }
    const coverage = result.coverage;
    if (!coverage?.available) {
      feedback.textContent = 'O agente ainda não enviou uma consulta desta categoria para este CNPJ.';
      return;
    }
    feedback.textContent = 'Consulta de ' + fetched(coverage.collectedAt) + (coverage.source ? ' · ' + coverage.source : '');
    if (!result.items.length) list.append(status('A fonte não informou registros nesta consulta.'));
    list.append(...result.items.map(drawItem));
  }
  async function load(targetPage = page) {
    const generation = ++serial;
    page = targetPage;
    inFlight = true;
    refresh.disabled = true;
    try {
      const result = await request(base + '?page=' + page, options);
      if (!current() || generation !== serial) return;
      if (targetPage > 1 && !(result.items ?? result.documents)?.length) return load(1);
      list.replaceChildren();
      if (invoices) drawDocuments(result);
      else if (certificate) drawCertificate(result.certificate);
      else drawCollection(result);
      appendPageControls(list, page, result.hasMore, load);
    } catch (error) {
      if (current() && generation === serial) {
        if ([401, 403, 404].includes(error.status)) { list.replaceChildren(); legacy.hidden = true; legacyItems.replaceChildren(); }
        feedback.textContent = 'Falha ao atualizar a consulta. ' + error.message;
      }
    } finally {
      if (current() && generation === serial) { inFlight = false; refresh.disabled = false; }
    }
  }
  panel.append(refresh, feedback, list);
  if (!certificate && !invoices) panel.append(legacy);
  if (module === 'nfse' && fiscal) panel.append(link('Consultar por competência e situação', '/home#company-' + fiscal));
  function refreshVisible() {
    if (current() && !document.hidden && !inFlight) void load();
  }
  void load();
  const timer = setInterval(refreshVisible, 60_000);
  document.addEventListener('visibilitychange', refreshVisible);
  return () => {
    clearInterval(timer);
    controller.abort();
    document.removeEventListener('visibilitychange', refreshVisible);
  };
}

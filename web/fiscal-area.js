import { fiscalCompanyUrl } from './fiscal-navigation.js';
import { questorProviderName } from './questor-status.js';

const pageSize = 25;
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const modelByPanel = { 'notas-nfe': 'NFE', 'notas-nfce': 'NFCE', 'notas-cte': 'CTE', 'notas-nfse': 'NFSE' };

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function action(label, callback) {
  const button = element('button', 'button button-quiet', label);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function invoiceRow(doc, panel) {
  const row = element('article', 'list-row');
  const identity = element('div', 'list-row-main');
  const info = element('div');
  const key = doc.documentKey || doc.localReference;
  const origins = (doc.integrations || []).map(({ provider }) => questorProviderName(provider));
  const label = panel.label + (doc.number ? ' nº ' + doc.number : '');
  info.append(element('strong', '', label),
    element('small', '', [doc.companyName, doc.companyCnpj, ...origins].filter(Boolean).join(' · ')));
  if (doc.documentKey) info.append(element('small', '', doc.documentKey));
  if (doc.eventOnly) info.append(element('small', '', 'Somente evento recebido'));
  identity.append(info);
  const details = element('div', 'row-aside');
  const value = doc.amountCents != null ? money.format(Number(doc.amountCents) / 100) : '';
  const status = { active: 'Vigente', cancelled: 'Cancelada', substituted: 'Substituída' }[doc.status];
  details.append(element('small', '', [doc.competence, value, status].filter(Boolean).join(' · ')));
  const url = fiscalCompanyUrl(doc.companyCnpj, panel.id, key);
  const open = element('a', 'text-button', url.includes('?nota=') ? 'Ver nota' : 'Abrir notas da empresa');
  open.href = url;
  open.setAttribute('aria-label', 'Abrir ' + label + ' de ' + (doc.companyName || doc.companyCnpj));
  details.append(open);
  row.append(identity, details);
  return row;
}

export function mountFiscalArea(root, { panel, request, canRead, canReadWork, canOpenClients, clientUrl, goTo, onUnauthorized }) {
  let closed = false, controller, timer, page = 1;
  const model = modelByPanel[panel.id];
  const certificates = panel.id === 'certificados';
  const directory = certificates || panel.id === 'clientes';
  const heading = element('header', 'page-heading');
  const introduction = element('div');
  introduction.append(element('p', 'eyebrow', ['Fiscal', panel.section, ...panel.path].join(' / ')),
    element('h1', '', panel.label));
  heading.append(introduction);
  const content = element('section', 'surface fiscal-area-content');
  root.replaceChildren(heading, content);

  if (!model && !directory) {
    const description = panel.id.startsWith('federal-') || panel.id.startsWith('estadual-')
      ? 'O acompanhamento específico desta declaração está em preparação.'
      : 'A rotina específica desta área está em preparação.';
    content.append(element('span', 'status-pill status-planned', 'Em preparação'),
      element('h2', '', panel.label), element('p', '', description));
    const shortcuts = element('div', 'fiscal-area-actions');
    if (canReadWork) shortcuts.append(action('Ver obrigações', () => goTo('obrigacoes')));
    if (canRead) shortcuts.append(action('Consultar clientes', () => goTo('clientes')));
    if (shortcuts.childElementCount) content.append(shortcuts);
    return () => { closed = true; root.replaceChildren(); };
  }

  introduction.append(element('p', '', model ? 'Documentos recebidos para as empresas da sua carteira.' : certificates
    ? 'Selecione uma empresa para consultar o certificado e as configurações de coleta.'
    : 'Consulte as empresas disponíveis para o seu acesso no Fiscal.'));
  if (!canRead) {
    content.append(element('p', '', 'A consulta das empresas exige a permissão de documentos fiscais.'));
    return () => { closed = true; root.replaceChildren(); };
  }
  const toolbar = element('div', 'fiscal-area-toolbar');
  const search = element('label', 'search-field');
  const input = element('input');
  input.type = 'search';
  input.maxLength = 100;
  input.placeholder = model ? 'Empresa, CNPJ, chave ou número da nota' : 'Buscar por nome ou CNPJ';
  search.append(element('span', 'sr-only', input.placeholder), input);
  const refresh = action('Atualizar', () => load());
  toolbar.append(search, refresh);
  if (model) {
    const portfolio = element('a', 'button button-quiet', 'Selecionar empresa');
    portfolio.href = '/setor/fiscal?painel=carteira'; toolbar.append(portfolio);
  } else if (canOpenClients) {
    const manage = element('a', 'button button-quiet', 'Empresas e Clientes');
    manage.href = '/home#companies';
    toolbar.append(manage);
  }
  const message = element('p', 'pagination-note');
  message.setAttribute('role', 'status');
  const list = element('div', 'list-content');
  const pager = element('nav', 'fiscal-pager');
  pager.setAttribute('aria-label', model ? 'Páginas de documentos fiscais' : 'Páginas de clientes');
  const previous = action('Anterior', () => { page--; load(); });
  const next = action('Próxima', () => { page++; load(); });
  const pageLabel = element('span');
  pager.append(previous, pageLabel, next);
  content.append(toolbar, message, list, pager);
  input.addEventListener('input', () => { page = 1; load(250); });

  async function fetchPage(active) {
    try {
      const query = new URLSearchParams({ page, limit: pageSize });
      if (input.value.trim()) query.set('q', input.value.trim());
      if (model) query.set('source', model);
      const path = model ? '/fiscal/documents?' : '/fiscal/portfolio?';
      const data = await request(path + query, { signal: active.signal });
      if (closed || active.signal.aborted) return;
      if (model) {
        const docs = data.documents;
        if (!docs.length && page > 1) { page--; load(); return; }
        message.textContent = docs.length ? docs.length + (docs.length === 1 ? ' documento nesta página.' : ' documentos nesta página.')
          : input.value.trim() ? 'Nenhuma nota encontrada para essa busca.'
          : 'Ainda não há notas deste modelo na sua carteira. Abra o Fiscal de uma empresa para conferir os vínculos e a coleta.';
        list.replaceChildren(...docs.map(doc => invoiceRow(doc, panel)));
        previous.disabled = page <= 1;
        next.disabled = !data.hasMore;
        pageLabel.textContent = 'Página ' + page;
        pager.hidden = page === 1 && !data.hasMore;
        return;
      }
      if (!data.companies.length && page > 1) { page = Math.max(1, Math.ceil(data.total / pageSize)); load(); return; }
      message.textContent = data.total ? `${data.total} ${data.total === 1 ? 'empresa disponível' : 'empresas disponíveis'}.`
        : input.value.trim() ? 'Nenhuma empresa corresponde à busca.' : 'Nenhuma empresa ativa na sua carteira.';
      for (const company of data.companies) {
        const row = element('div', 'list-row');
        const identity = element('div', 'list-row-main');
        const info = element('div');
        info.append(element('strong', '', company.name || 'Empresa'), element('small', '', company.document || company.cnpj || ''));
        identity.append(info);
        const open = element('a', 'text-button', certificates ? 'Consultar certificado' : 'Abrir Fiscal');
        const key = /^\d{14}$/.test(company.cnpj) ? company.cnpj : company.id;
        open.href = clientUrl(key, 'modulos', certificates ? 'fiscal/acesso' : 'fiscal');
        open.setAttribute('aria-label', `${open.textContent} de ${company.name || company.document || company.cnpj}`);
        row.append(identity, open);
        list.append(row);
      }
      previous.disabled = page <= 1;
      next.disabled = !data.hasMore;
      pageLabel.textContent = `Página ${page} de ${Math.max(1, Math.ceil(data.total / pageSize))}`;
      pager.hidden = page === 1 && !data.hasMore;
    } catch (error) {
      if (closed || active.signal.aborted) return;
      if (error.status === 401) { onUnauthorized(error); return; }
      message.textContent = error.status === 403 ? 'Seu acesso à consulta fiscal não está disponível.'
        : model ? 'Não foi possível carregar as notas fiscais. Use Atualizar para tentar novamente.' : 'Não foi possível carregar as empresas. Use Atualizar para tentar novamente.';
    } finally {
      if (!closed && !active.signal.aborted) {
        refresh.disabled = false;
        list.setAttribute('aria-busy', 'false');
      }
    }
  }

  function load(delay = 0) {
    clearTimeout(timer);
    controller?.abort();
    const active = controller = new AbortController();
    list.replaceChildren();
    list.setAttribute('aria-busy', 'true');
    refresh.disabled = true;
    pager.hidden = true;
    message.textContent = model ? 'Buscando notas fiscais…' : 'Consultando empresas…';
    if (delay) timer = setTimeout(() => fetchPage(active), delay);
    else void fetchPage(active);
  }
  load();
  return () => { closed = true; clearTimeout(timer); controller?.abort(); root.replaceChildren(); };
}

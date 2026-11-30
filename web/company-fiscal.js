const sourceNames = { NFE: 'NF-e', NFCE: 'NFC-e', CTE: 'CT-e', NFSE: 'NFS-e' };
const categoryNames = { cnds: 'Certidões negativas', tributarias: 'Pendências tributárias e fiscais' };
const regularityNames = { regular: 'Regular', pending: 'Pendente', overdue: 'Em atraso', unknown: 'Sem confirmação' };
const noteStatuses = { active: 'Vigente', cancelled: 'Cancelada', substituted: 'Substituída', unknown: 'Sem informação' };
const roleNames = { issued: 'Emitente / prestador', received: 'Destinatário / tomador', intermediary: 'Intermediário' };
const tabs = { resumo: 'Resumo', documentos: 'Documentos fiscais', pendencias: 'Controle de pendências', acesso: 'Acesso à consulta' };
const officialManual = 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual';
const publicLookup = 'https://www.nfse.gov.br/consultapublica';
const dates = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const number = new Intl.NumberFormat('pt-BR');

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function link(text, href, cls) {
  const anchor = el('a', text, cls);
  anchor.href = href;
  return anchor;
}
function external(text, href) {
  const anchor = link(text, href, 'text-button');
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}
function button(text, fn, cls = 'button button-quiet') {
  const control = el('button', text, cls);
  control.type = 'button';
  control.addEventListener('click', fn);
  return control;
}
function when(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dates.format(date) : '—';
}
function day(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return match ? match.slice(1).reverse().join('/') : '—';
}
function monthLabel(value) {
  const match = /^(\d{4})-(\d\d)/.exec(value || '');
  return match ? match[2] + '/' + match[1] : '—';
}
function amount(value) {
  return value == null ? '—' : currency.format(Number(value) / 100);
}
function documentLabel(value) {
  return value ? String(value).replace(/^([A-Z0-9]{2})([A-Z0-9]{3})([A-Z0-9]{3})([A-Z0-9]{4})(\d{2})$/i, '$1.$2.$3/$4-$5')
    .replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : '—';
}
function badge(label, state) {
  const pill = el('span', label, 'fiscal-company-status');
  pill.dataset.state = state;
  return pill;
}
function panel(title, description, shortcut) {
  const card = el('section', null, 'surface fiscal-company-card');
  const head = el('header');
  const group = el('div');
  group.append(el('h2', title));
  if (description) group.append(el('p', description));
  head.append(group);
  if (shortcut) head.append(shortcut);
  card.append(head);
  return card;
}
function pair(list, name, value) {
  const entry = el('div');
  entry.append(el('dt', name), el('dd', value ?? '—'));
  list.append(entry);
}
function feedback(message, role = 'status') {
  const note = el('p', message, 'fiscal-company-feedback');
  note.setAttribute('role', role);
  return note;
}
function fact(title, value, description) {
  const item = el('div', null, 'fiscal-company-fact');
  item.append(el('span', title), el('strong', value), el('small', description));
  return item;
}
function select(label, choices, initial = '') {
  const control = document.createElement('select');
  for (const [value, text] of Object.entries(choices)) control.add(new Option(text, value));
  control.value = initial;
  return field(label, control);
}
function input(label, type, placeholder) {
  const control = document.createElement('input');
  control.type = type;
  if (placeholder) control.placeholder = placeholder;
  return field(label, control);
}
function field(title, control) {
  const label = el('label');
  label.append(el('span', title), control);
  return { label, control };
}
function coverLine(category) {
  const line = el('div', null, 'fiscal-company-line');
  const left = el('div');
  left.append(el('strong', categoryNames[category.category] || category.category),
    el('small', category.available ? [category.source, when(category.collectedAt)].filter(Boolean).join(' · ') : 'Aguardando a primeira consulta da fonte'));
  line.append(left, el('span', category.available ? number.format(category.count) + (Number(category.count) === 1 ? ' registro' : ' registros') : 'Sem coleta'));
  return line;
}
function listPager(host, result, page, go) {
  if (page === 1 && !result.hasMore) return;
  const controls = el('nav', null, 'company-pages');
  controls.setAttribute('aria-label', 'Páginas de resultados');
  const prev = button('Anterior', () => go(page - 1));
  const next = button('Próxima', () => go(page + 1));
  prev.disabled = page <= 1;
  next.disabled = !result.hasMore;
  controls.append(prev, el('span', 'Página ' + page), next);
  host.append(controls);
}

export function mountCompanyFiscal(root, { key, tab, period: startingPeriod, request, tabUrl, changeUrl, profileUrl, onSessionExpired }) {
  const controller = new AbortController();
  const api = '/fiscal/companies/' + encodeURIComponent(key);
  const sourceFilter = Object.hasOwn(sourceNames, tab.toUpperCase()) ? tab.toUpperCase() : '';
  const currentTab = sourceFilter ? 'documentos' : tab;
  const main = el('div', null, 'fiscal-company-workspace');
  const header = el('header', null, 'fiscal-company-header');
  const heading = el('div');
  const title = el('h1', 'Fiscal da empresa');
  const meta = el('p');
  heading.append(el('span', 'Fiscal da empresa', 'eyebrow'), title, meta);
  const actions = el('div', null, 'fiscal-company-actions');
  if (profileUrl) actions.append(link('Ficha do cliente', profileUrl, 'text-button'));
  actions.append(link('Acessar outra empresa', changeUrl, 'button button-quiet'));
  header.append(heading, actions);
  const nav = el('nav', null, 'fiscal-company-tabs');
  nav.setAttribute('aria-label', 'Consultas fiscais da empresa');
  for (const [id, label] of Object.entries(tabs)) {
    const anchor = link(label, tabUrl(id));
    if (id === currentTab) anchor.setAttribute('aria-current', 'page');
    nav.append(anchor);
  }
  const body = el('div', null, 'fiscal-company-body');
  const dialog = document.createElement('dialog');
  dialog.className = 'form-dialog fiscal-company-dialog';
  dialog.setAttribute('aria-label', 'Detalhe do documento fiscal');
  main.append(header, nav, body, dialog);
  root.replaceChildren(main);
  let serial = 0;
  let snapshot;

  function showError(target, error, retry) {
    if (controller.signal.aborted) return;
    if (error.status === 401) { onSessionExpired(error); return; }
    target.replaceChildren(feedback(error.message || 'Não foi possível consultar esta empresa.', 'alert'));
    if (![403,404].includes(error.status)) target.append(button('Tentar novamente', retry));
  }
  const get = path => request(api + path, { signal: controller.signal });

  function summary() {
    const { regularity, categories, sources } = snapshot;
    const coverage = panel('Situação da empresa', 'Resultado das consultas de certidões e pendências tributárias.', link('Ver pendências', tabUrl('pendencias'), 'text-button'));
    const facts = el('div', null, 'fiscal-company-facts');
    const current = regularity.status;
    const reg = fact('Regularidade observada', regularityNames[current] || 'Sem confirmação',
      regularity.lastCheckedAt ? 'Última verificação em ' + when(regularity.lastCheckedAt) : 'Aguardando consulta das fontes');
    reg.dataset.state = current;
    const observed = sources.filter(s => s.count != null);
    const last = sources.map(s => s.lastSeenAt).filter(Boolean).sort().at(-1);
    facts.append(reg, fact('Documentos no histórico', observed.length ? number.format(observed.reduce((sum, s) => sum + Number(s.count), 0)) : '—',
      last ? 'Último lote em ' + when(last) : 'Sem lote confirmado pelo agente'),
      fact('Fontes de pendências', regularity.coveredCategories + ' de 2', 'Categorias com consulta recente'));
    coverage.append(facts);
    const docs = panel('Documentos fiscais', 'Emissões e valores por modelo nos lotes recebidos.', link('Consultar documentos', tabUrl('documentos'), 'text-button'));
    const toolbar = el('div', null, 'fiscal-company-filters fiscal-company-period');
    const period = select('Período dos totais', { all: 'Histórico completo', month: 'Mensal', year: 'Anual' }, 'all');
    const month = input('Competência dos totais', 'month');
    const year = input('Ano dos totais', 'number');
    const currentDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    month.control.value = currentDay.slice(0, 7);
    year.control.value = currentDay.slice(0, 4);
    year.control.min = '1000';
    year.control.max = '9999';
    month.label.hidden = year.label.hidden = true;
    toolbar.append(period.label, month.label, year.label);
    const models = el('div', null, 'fiscal-company-models');
    const result = el('div');
    result.setAttribute('aria-live', 'polite');
    function drawModels(rows, periodQuery = '') {
      models.replaceChildren();
      for (const source of rows) {
        const item = link('', tabUrl(source.source.toLowerCase()) + periodQuery, 'fiscal-company-model');
        item.append(el('span', sourceNames[source.source]), el('strong', source.count == null ? '—' : number.format(source.count)),
          el('small', source.count == null ? 'Sem lote recebido' : 'Valor vigente · ' + amount(source.amountCents)));
        if (source.cancelledCount != null) item.append(el('small', number.format(source.cancelledCount) + (Number(source.cancelledCount) === 1 ? ' cancelada' : ' canceladas')));
        models.append(item);
      }
      result.replaceChildren(models);
    }
    let periodSerial = 0;
    async function changePeriod() {
      const currentRequest = ++periodSerial;
      const mode = period.control.value;
      month.label.hidden = mode !== 'month';
      year.label.hidden = mode !== 'year';
      if (mode === 'all') { drawModels(sources); return; }
      const value = mode === 'month' ? month.control.value : year.control.value;
      const valid = mode === 'month' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(value) : /^[1-9]\d{3}$/.test(value);
      if (!valid) { result.replaceChildren(feedback('Informe um período válido para consultar os totais.')); return; }
      const from = mode === 'month' ? value : value + '-01';
      const to = mode === 'month' ? value : value + '-12';
      result.replaceChildren(feedback('Consultando totais do período…'));
      try {
        const data = await get('/summary?' + new URLSearchParams({ from, to }));
        if (!controller.signal.aborted && currentRequest === periodSerial) drawModels(data.sources, '?' + new URLSearchParams({ from, to }));
      } catch (error) {
        if (currentRequest === periodSerial) showError(result, error, changePeriod);
      }
    }
    for (const control of [period.control, month.control, year.control]) control.addEventListener('change', changePeriod);
    drawModels(sources);
    docs.append(toolbar, result);
    const two = el('div', null, 'fiscal-company-pair');
    const issues = panel('Fontes de pendências');
    issues.append(...categories.map(coverLine));
    const access = panel('Acesso à coleta', null, link('Ver requisitos', tabUrl('acesso'), 'text-button'));
    const cert = snapshot.certificate;
    access.append(fact('Certificado A1 no cadastro', cert ? 'Vinculado' : 'Sem vínculo',
      cert?.expiresAt ? 'Vencimento em ' + day(cert.expiresAt) : 'O agente utiliza o A1 instalado no servidor Windows.'));
    two.append(issues, access);
    body.replaceChildren(coverage, docs, two);
    if (!snapshot.company.cnpj) body.prepend(feedback('Coleta automática indisponível para este cadastro. A consulta pelo agente requer um CNPJ numérico de 14 dígitos.'));

  }

  function showDocument(doc) {
    const head = el('header');
    head.append(el('h2', sourceNames[doc.source] + (doc.number ? ' nº ' + doc.number : '')), button('Fechar', () => dialog.close()));
    const info = el('dl', null, 'fiscal-company-details');
    pair(info, 'Empresa consultada', snapshot.company.name);
    if (doc.eventOnly) pair(info, 'Dados disponíveis', 'Somente evento recebido');
    pair(info, 'Papel da empresa', roleNames[doc.role] || 'Sem informação');
    pair(info, 'Situação', noteStatuses[doc.status] || 'Sem informação');
    pair(info, 'Competência', monthLabel(doc.competence));
    pair(info, 'Emissão', when(doc.issuedAt));
    pair(info, 'Valor', amount(doc.amountCents));
    pair(info, 'CNPJ do emitente / prestador', documentLabel(doc.providerCnpj));
    pair(info, 'CNPJ do destinatário / tomador', documentLabel(doc.recipientCnpj));
    if (doc.intermediaryCnpj) pair(info, 'CNPJ do intermediário', documentLabel(doc.intermediaryCnpj));
    pair(info, 'Último NSU', doc.nsu);
    pair(info, 'Atualizado na Central', when(doc.updatedAt || doc.receivedAt));
    const keyBox = el('section', null, 'fiscal-company-key');
    keyBox.append(el('h3', 'Chave de acesso'), el('p', doc.documentKey || 'Sem chave disponível'));
    const actions = el('div', null, 'fiscal-company-actions');
    const notice = feedback('');
    if (doc.documentKey) actions.append(button('Copiar chave', async () => {
      try { await navigator.clipboard.writeText(doc.documentKey); notice.textContent = 'Chave copiada.'; }
      catch { notice.textContent = 'Selecione e copie a chave exibida acima.'; }
    }));
    if (doc.source === 'NFSE') actions.append(external('Consulta pública de NFS-e ↗', publicLookup));
    keyBox.append(actions, notice);
    const events = el('section', null, 'fiscal-company-events');
    const eventRows = el('div', null, 'fiscal-company-results');
    events.append(el('h3', 'Histórico do documento'), eventRows);
    dialog.replaceChildren(head, info, keyBox, events);
    dialog.showModal();
    const labels = { issued: 'Emissão', cancelled: 'Cancelamento', substituted: 'Substituição' };
    let eventSerial = 0;
    async function loadEvents(page) {
      const current = ++eventSerial;
      eventRows.replaceChildren(feedback('Consultando histórico…'));
      try {
        const result = await get('/documents/' + encodeURIComponent(doc.source) + '/' + encodeURIComponent(doc.documentKey) + '/events?page=' + page);
        if (controller.signal.aborted || !eventRows.isConnected || current !== eventSerial) return;
        eventRows.replaceChildren();
        for (const event of result.events) {
          const line = el('div', null, 'fiscal-company-line');
          const description = el('div');
          description.append(el('strong', labels[event.eventType] || 'Evento fiscal'),
            el('small', 'Recebido em ' + when(event.receivedAt)));
          line.append(description, el('span', 'NSU ' + event.nsu));
          eventRows.append(line);
        }
        if (!result.events.length) eventRows.append(feedback('Nenhum evento recebido para esta chave.'));
        listPager(eventRows, result, page, loadEvents);
      } catch (error) {
        if (eventRows.isConnected && current === eventSerial) showError(eventRows, error, () => loadEvents(page));
      }
    }
    if (doc.documentKey) void loadEvents(1);
  }

  function documents() {
    const card = panel('Busca de documentos fiscais', 'Consulte por chave, número da nota ou CNPJ participante.');
    const form = el('form', null, 'fiscal-company-filters');
    const search = input('Buscar documento', 'search', 'Número, chave ou CNPJ');
    search.control.maxLength = 80;
    const source = select('Documento', { '': 'Todos os modelos', ...sourceNames }, sourceFilter);
    const from = input('Competência inicial', 'month');
    const to = input('Competência final', 'month');
    if (startingPeriod) { from.control.value = startingPeriod.from; to.control.value = startingPeriod.to; }
    const role = select('Papel da empresa', { '': 'Todos os papéis', ...roleNames });
    const status = select('Situação', { '': 'Todas as situações', ...noteStatuses });
    const apply = el('button', 'Buscar', 'button button-primary');
    apply.type = 'submit';
    const buttons = el('div', null, 'fiscal-company-actions');
    const clear = button('Limpar filtros', () => { form.reset(); source.control.value = ''; form.requestSubmit(); }, 'text-button');
    buttons.append(apply, clear);
    form.append(search.label, source.label, from.label, to.label, role.label, status.label, buttons);
    const results = el('div', null, 'fiscal-company-results');
    const compare = snapshot.company.cnpj && link('Comparar competências de NFS-e', '/home#company-' + snapshot.company.cnpj, 'text-button');
    card.append(form, results);
    if (compare) card.append(compare);
    body.replaceChildren(card);
    let filters = new URLSearchParams(startingPeriod);
    if (sourceFilter) filters.set('source', sourceFilter);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (from.control.value && to.control.value && from.control.value > to.control.value) {
        to.control.setCustomValidity('Escolha uma competência final igual ou posterior à inicial.');
        to.control.reportValidity();
        to.control.setCustomValidity('');
        return;
      }
      filters = new URLSearchParams();
      for (const [name, control] of Object.entries({ q: search.control, source: source.control, from: from.control, to: to.control, role: role.control, status: status.control })) {
        if (control.value.trim()) filters.set(name, control.value.trim());
      }
      void load(1);
    });
    async function load(page) {
      const generation = ++serial;
      results.replaceChildren(feedback('Buscando documentos…'));
      const params = new URLSearchParams(filters);
      params.set('page', page);
      try {
        const result = await get('/documents?' + params);
        if (controller.signal.aborted || generation !== serial) return;
        if (!result.documents.length) {
          if (!snapshot.company.cnpj) {
            results.replaceChildren(feedback('Coleta automática indisponível para este cadastro.'));
            return;
          }
          const available = snapshot.sources.some(item => (!filters.has('source') || item.source === filters.get('source')) && item.count != null);
          results.replaceChildren(feedback(available ? 'Nenhum documento encontrado para os filtros selecionados.' : 'Ainda não há documentos recebidos do agente para esta consulta.'));
          return;
        }
        const table = el('table', null, 'fiscal-company-table');
        const thead = table.createTHead().insertRow();
        for (const text of ['Documento', 'Competência', 'Situação', 'Valor', 'Detalhes']) {
          const th = el('th', text);
          th.scope = 'col';
          thead.append(th);
        }
        const tbody = table.createTBody();
        for (const doc of result.documents) {
          const row = tbody.insertRow();
          const name = sourceNames[doc.source] + (doc.number ? ' nº ' + doc.number : '');
          const identity = row.insertCell();
          identity.append(el('strong', name), el('small', doc.eventOnly ? 'Somente evento recebido' : roleNames[doc.role] || 'Papel não informado'));
          row.insertCell().textContent = monthLabel(doc.competence);
          row.insertCell().append(badge(noteStatuses[doc.status] || 'Sem informação', doc.status));
          row.insertCell().textContent = amount(doc.amountCents);
          const see = button('Ver', () => showDocument(doc), 'text-button');
          see.setAttribute('aria-label', 'Ver ' + name);
          row.insertCell().append(see);
        }
        const wrapper = el('div', null, 'fiscal-company-table-wrap');
        wrapper.append(table);
        results.replaceChildren(feedback(number.format(result.total) + (result.total === 1 ? ' documento encontrado' : ' documentos encontrados')), wrapper);
        listPager(results, result, page, load);
      } catch (error) { if (generation === serial) showError(results, error, () => load(page)); }
    }
    void load(1);
  }

  function issues() {
    const { regularity, categories } = snapshot;
    const card = panel('Controle de pendências', 'Últimos registros enviados pelas fontes de certidões e pendências tributárias.');
    if (!snapshot.company.cnpj) {
      card.append(feedback('Coleta automática indisponível para este cadastro.'));
      body.replaceChildren(card);
      return;
    }
    const statusBar = el('div', null, 'fiscal-company-regularity');
    statusBar.append(badge(regularityNames[regularity.status] || 'Sem confirmação', regularity.status),
      el('span', regularity.lastCheckedAt ? 'Verificação em ' + when(regularity.lastCheckedAt) : 'Aguardando verificação'));
    const choices = select('Categoria', { '': 'Todas as categorias', ...categoryNames });
    const selection = el('div', null, 'fiscal-company-filters');
    selection.append(choices.label);
    const results = el('div', null, 'fiscal-company-results');
    card.append(statusBar, selection, results);
    const coverage = panel('Cobertura das consultas', 'A regularidade exige certidão vigente e consultas recentes nas duas categorias. A ausência de coleta deixa a situação sem confirmação.');
    coverage.append(...categories.map(coverLine));
    body.replaceChildren(card, coverage);
    choices.control.addEventListener('change', () => void load(1));
    async function load(page) {
      const generation = ++serial;
      const params = new URLSearchParams({ page });
      if (choices.control.value) params.set('category', choices.control.value);
      results.replaceChildren(feedback('Consultando registros…'));
      try {
        const result = await get('/issues?' + params);
        if (controller.signal.aborted || generation !== serial) return;
        const relevant = categories.filter(c => !choices.control.value || c.category === choices.control.value);
        results.replaceChildren();
        if (!result.items.length) results.append(feedback(relevant.some(c => c.available)
          ? 'Nenhum registro informado nas consultas disponíveis.' : 'Aguardando o envio de uma consulta para esta categoria.'));
        for (const item of result.items) {
          const row = el('article', null, 'fiscal-company-issue');
          const rowHeading = el('div');
          rowHeading.append(el('strong', item.title));
          if (item.statusLabel) rowHeading.append(badge(item.statusLabel, 'unknown'));
          row.append(rowHeading, el('small', [categoryNames[item.category], item.issuer, item.source].filter(Boolean).join(' · ')));
          if (item.note) row.append(el('p', item.note));
          if (item.due) row.append(el('small', 'Validade / prazo · ' + day(item.due)));
          results.append(row);
        }
        listPager(results, result, page, load);
      } catch (error) { if (generation === serial) showError(results, error, () => load(page)); }
    }
    void load(1);
  }

  function access() {
    const cert = snapshot.certificate;
    const overview = panel('Acesso à consulta de NFS-e', 'A coleta usa a distribuição de documentos do Ambiente de Dados Nacional (ADN).', external('Documentação oficial ↗', officialManual));
    const details = el('dl', null, 'fiscal-company-details');
    pair(details, 'CNPJ a consultar', documentLabel(snapshot.company.cnpj));
    pair(details, 'Certificado no cadastro da Central', cert ? 'Vinculado' : 'Sem vínculo');
    if (cert?.expiresAt) pair(details, 'Vencimento do A1 cadastrado', day(cert.expiresAt));
    const nfse = snapshot.sources.find(s => s.source === 'NFSE');
    pair(details, 'Último lote de NFS-e recebido', nfse?.lastSeenAt ? when(nfse.lastSeenAt) : 'Sem lote confirmado');
    if (nfse?.lastNsu != null) pair(details, 'Último NSU de NFS-e', nfse.lastNsu);
    overview.append(details);
    if (!snapshot.company.cnpj) {
      overview.append(feedback('Coleta automática indisponível para este cadastro. O agente desta versão consulta apenas empresas com CNPJ numérico de 14 dígitos.'));
      body.replaceChildren(overview);
      return;
    }
    const requirements = panel('O que é necessário para buscar notas');
    const list = el('ol', null, 'fiscal-company-instructions');
    const steps = [
      ['Identificar a empresa', 'Vincule o CNPJ consultado ao agente Windows com a fonte NFS-e e uma janela de coleta.'],
      ['Autorizar a consulta', 'A consulta usa um certificado A1 válido. Para CNPJ de outra raiz, confira a procuração que autoriza o titular do certificado a consultar em nome da empresa.'],
      ['Configurar o agente', 'Instale o PFX e configure a senha na conta de serviço do Windows. O certificado no cofre do cadastro é independente da configuração do agente.'],
      ['Conferir os documentos', 'Depois do primeiro lote confirmado, os dados ficam em Documentos fiscais. A chave permite conferir a NFS-e no portal nacional.'],
    ];
    for (const [title, description] of steps) {
      const item = el('li');
      item.append(el('strong', title), el('p', description));
      list.append(item);
    }
    requirements.append(list);
    const other = panel('Outras fontes');
    other.append(el('p', 'NF-e, NFC-e e CT-e dependem de exportações autorizadas enviadas ao agente. As certidões e pendências precisam de uma fonte de coleta vinculada à empresa.'));
    body.replaceChildren(overview, requirements, other);
  }

  async function open() {
    body.replaceChildren(feedback('Carregando a consulta fiscal da empresa…'));
    try {
      snapshot = await get('/summary');
      if (controller.signal.aborted) return;
      const { company } = snapshot;
      title.textContent = company.name || 'Fiscal da empresa';
      const kind = { pj: 'CNPJ', pf: 'CPF', caepf: 'CAEPF' }[company.type] || 'CNPJ';
      meta.textContent = [company.code && 'Código ' + company.code, kind + ' ' + documentLabel(company.document || company.cnpj), company.state].filter(Boolean).join(' · ');
      ({ resumo: summary, documentos: documents, pendencias: issues, acesso: access })[currentTab]();
    } catch (error) { showError(body, error, open); }
  }
  void open();
  return () => { controller.abort(); if (dialog.open) dialog.close(); root.replaceChildren(); };
}

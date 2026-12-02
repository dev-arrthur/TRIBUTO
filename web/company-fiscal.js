import { questorProviderName } from './questor-status.js';
import { readCertificate } from './client-wizard.js';

const sourceNames = { NFE: 'NF-e', NFCE: 'NFC-e', CTE: 'CT-e', NFSE: 'NFS-e' };
const categoryNames = { cnds: 'Certidões negativas', tributarias: 'Pendências tributárias e fiscais' };
const regularityNames = { regular: 'Regular', pending: 'Pendente', overdue: 'Em atraso', unknown: 'Sem confirmação' };
const noteStatuses = { active: 'Vigente', cancelled: 'Cancelada', substituted: 'Substituída', unknown: 'Sem informação' };
const roleNames = { issued: 'Emitente / prestador', received: 'Destinatário / tomador', intermediary: 'Intermediário',
  freightPayer: 'Tomador do frete', sender: 'Remetente', dispatcher: 'Expedidor', receiver: 'Recebedor' };
const tabs = { resumo: 'Resumo', documentos: 'Documentos fiscais', pendencias: 'Controle de pendências', acesso: 'Coleta e certificado' };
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

function downloadNoteSheet(sheet, doc, company) {
  // sheet contains only application-created elements and textContent from this document.
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Ficha de conferência fiscal · Central Maximum</title>
<style>
body{max-width:48rem;margin:2rem auto;padding:0 1.25rem;font:1rem/1.5 system-ui,sans-serif;color:#192939}
header{border-bottom:3px solid #175687}h1,h2,h3,p{margin:.35rem 0}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:.75rem 1.25rem}
dl div{border-top:1px solid #c7d3df;padding:.55rem 0;break-inside:avoid}
dt{color:#465967;font-size:.85rem}dd{margin:0;font-weight:600}article{overflow-wrap:anywhere}
@media print{body{max-width:none;margin:0;padding:0}}
</style><body>${sheet.outerHTML}</body></html>`;
  const filename = ['Ficha', doc.source, company.cnpj || company.document, doc.number || doc.documentKey || doc.id]
    .filter(Boolean).join('-').replace(/[^A-Za-z0-9_-]/g, '_') + '.html';
  const url = URL.createObjectURL(new Blob([html], {type: 'text/html;charset=utf-8'}));
  const anchor = link('Baixar ficha', url);
  anchor.download = filename;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function mountCompanyFiscal(root, { key, tab, period: startingPeriod, noteKey, initialSnapshot, onDocumentsReady, request, tabUrl, changeUrl, profileUrl, admin = false, onSessionExpired, embedded = false }) {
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
  header.hidden = nav.hidden = embedded;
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
  let accessController;
  let currentNoteSheet, printCopy;
  function finishPrinting() { printCopy?.remove(); printCopy = null; }
  const view = document.defaultView;
  view?.addEventListener('beforeprint', () => {
    if (!dialog.open || !currentNoteSheet) return;
    finishPrinting();
    printCopy = currentNoteSheet.cloneNode(true);
    printCopy.classList.add('fiscal-note-print');
    document.body.append(printCopy);
  }, {signal: controller.signal});
  view?.addEventListener('afterprint', finishPrinting, {signal: controller.signal});
  controller.signal.addEventListener('abort', finishPrinting, {once: true});
  controller.signal.addEventListener('abort', () => accessController?.abort(), { once: true });

  function showError(target, error, retry) {
    if (controller.signal.aborted) return;
    if (error.status === 401) { onSessionExpired?.(error); return; }
    if ([403, 404].includes(error.status)) {
      target = body;
      accessController?.abort();
      title.textContent = 'Fiscal da empresa';
      meta.textContent = '';
      snapshot = null;
      if (dialog.open) dialog.close();
      dialog.replaceChildren();
    }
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
    const access = panel('Coleta de NFS-e', 'Todos os dias às 22h, no horário de Brasília.', link('Acompanhar coleta', tabUrl('acesso'), 'text-button'));
    const cert = snapshot.certificate;
    access.append(fact('Certificado A1 no cadastro', cert ? 'Vinculado' : 'Sem vínculo',
      cert?.expiresAt ? 'Vencimento em ' + day(cert.expiresAt) : 'Cadastre o certificado A1 na aba Coleta e certificado.'));
    two.append(issues, access);
    body.replaceChildren(coverage, docs, two);
    if (!snapshot.company.cnpj) body.prepend(feedback('Coleta automática indisponível para este cadastro. A consulta pelo agente requer um CNPJ numérico de 14 dígitos.'));

  }

  function showDocument(doc) {
    const sheet = currentNoteSheet = el('article', null, 'fiscal-note-sheet');
    const head = el('header');
    head.append(el('p', 'Central Maximum · Ficha de conferência'), el('h2', sourceNames[doc.source] + (doc.number ? ' nº ' + doc.number : '')));
    const toolbar = el('div', null, 'fiscal-company-actions fiscal-note-actions');
    toolbar.append(button('Imprimir / salvar PDF', () => view.print()), button('Baixar ficha (HTML)', () => downloadNoteSheet(sheet, doc, snapshot.company)),
      button('Fechar', () => dialog.close()));
    const info = el('dl', null, 'fiscal-company-details');
    pair(info, 'Empresa consultada', snapshot.company.name);
    const registration = snapshot.company.cnpj || snapshot.company.document;
    if (registration) pair(info, 'Inscrição da empresa', documentLabel(registration));
    if (doc.eventOnly) pair(info, 'Dados disponíveis', 'Somente evento recebido');
    pair(info, 'Papel da empresa', roleNames[doc.role] || 'Sem informação');
    pair(info, 'Situação', noteStatuses[doc.status] || 'Sem informação');
    pair(info, 'Competência', monthLabel(doc.competence));
    pair(info, 'Emissão', when(doc.issuedAt));
    pair(info, 'Valor', amount(doc.amountCents));
    pair(info, doc.source === 'CTE' ? 'Emitente do CT-e' : 'CNPJ do emitente / prestador', documentLabel(doc.providerCnpj));
    pair(info, doc.source === 'CTE' ? 'Destinatário do CT-e' : 'CNPJ do destinatário / tomador', documentLabel(doc.recipientCnpj));
    if (doc.intermediaryCnpj) pair(info, 'CNPJ do intermediário', documentLabel(doc.intermediaryCnpj));
    if (doc.source === 'CTE') {
      for (const [field, label] of Object.entries({ freightPayerCnpj: 'Tomador do frete', senderCnpj: 'Remetente',
        dispatcherCnpj: 'Expedidor', receiverCnpj: 'Recebedor' })) {
        if (doc[field]) pair(info, label, documentLabel(doc[field]));
      }
    }
    if (doc.nsu != null) pair(info, 'Último NSU', doc.nsu);
    if (doc.integration === 'questor') pair(info, 'Origem da sincronização', 'Questor · agente local');
    for (const integration of doc.integrations || []) {
      pair(info, questorProviderName(integration.provider), when(integration.receivedAt));
      if (integration.providerDocumentId) pair(info, 'Identificador na origem', integration.providerDocumentId);
    }
    pair(info, 'Atualizado na Central', when(doc.updatedAt || doc.receivedAt));
    const keyBox = el('section', null, 'fiscal-company-key');
    keyBox.append(el('h3', 'Chave de acesso'), el('p', doc.documentKey || 'Chave nacional não disponibilizada pela origem'));
    const actions = el('div', null, 'fiscal-company-actions');
    const notice = feedback('');
    if (doc.documentKey) actions.append(button('Copiar chave', async () => {
      try { await navigator.clipboard.writeText(doc.documentKey); notice.textContent = 'Chave copiada.'; }
      catch { notice.textContent = 'Selecione e copie a chave exibida acima.'; }
    }));
    if (doc.source === 'NFSE' && /^\d{50}$/.test(doc.documentKey || '')) actions.append(external('Consulta pública de NFS-e ↗', publicLookup));
    sheet.append(head, info, keyBox);
    const xmlInfo = el('p', null, 'fiscal-note-xml');
    if (doc.integrations?.some(item => item.provider === 'zen_legacy')) {
      xmlInfo.textContent = 'Para baixar um XML arquivado no servidor, abra “XMLs das notas fiscais” no painel local do agente ZEN antigo e procure pelo CNPJ, modelo e competência.';
    }
    const events = el('section', null, 'fiscal-company-events');
    const eventRows = el('div', null, 'fiscal-company-results');
    events.append(el('h3', 'Histórico do documento'), eventRows);
    dialog.replaceChildren(toolbar, sheet, actions, notice, ...(xmlInfo.textContent ? [xmlInfo] : []), events);
    dialog.showModal();
    const labels = { issued: 'Emissão', cancelled: 'Cancelamento', substituted: 'Substituição', unverified: 'Evento a conferir' };
    let eventSerial = 0;
    async function loadEvents(page) {
      const current = ++eventSerial;
      eventRows.replaceChildren(feedback('Consultando histórico…'));
      try {
        const result = await get('/documents/' + encodeURIComponent(doc.source) + '/' + encodeURIComponent(doc.documentKey || doc.localReference) + '/events?page=' + page);
        if (controller.signal.aborted || !eventRows.isConnected || current !== eventSerial) return;
        eventRows.replaceChildren();
        for (const event of result.events) {
          const line = el('div', null, 'fiscal-company-line');
          const description = el('div');
          description.append(el('strong', labels[event.eventType] || 'Evento fiscal'),
            el('small', 'Recebido em ' + when(event.receivedAt)));
          if (event.reviewReason) description.append(el('small', event.reviewReason));
          line.append(description, el('span', event.provider ? questorProviderName(event.provider) : event.nsu == null ? '—' : 'NSU ' + event.nsu));
          eventRows.append(line);
        }
        if (!result.events.length) eventRows.append(feedback('Nenhum evento recebido para este documento.'));
        listPager(eventRows, result, page, loadEvents);
      } catch (error) {
        if (eventRows.isConnected && current === eventSerial) showError(eventRows, error, () => loadEvents(page));
      }
    }
    if (doc.documentKey || doc.localReference) void loadEvents(1);
    else eventRows.append(feedback('Documento sem referência para consulta do histórico.'));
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
    const clear = button('Limpar filtros', () => { form.reset(); source.control.value = sourceFilter; form.requestSubmit(); }, 'text-button');
    buttons.append(apply, clear);
    form.append(search.label, source.label, from.label, to.label, role.label, status.label, buttons);
    const results = el('div', null, 'fiscal-company-results');
    const compare = snapshot.company.cnpj && link('Comparar competências de NFS-e', '/home#company-' + snapshot.company.cnpj, 'text-button');
    card.append(form, results);
    if (compare) card.append(compare);
    body.replaceChildren(card);
    let filters = new URLSearchParams(startingPeriod);
    let currentPage = 1, openNote = noteKey;
    if (noteKey) { search.control.value = noteKey; filters.set('q', noteKey); }
    if (sourceFilter) filters.set('source', sourceFilter);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (from.control.value && to.control.value && from.control.value > to.control.value) {
        to.control.setCustomValidity('Escolha uma competência final igual ou posterior à inicial.');
        to.control.reportValidity();
        to.control.setCustomValidity('');
        return;
      }
      if (search.control.value.trim() !== openNote) openNote = null;
      filters = new URLSearchParams();
      for (const [name, control] of Object.entries({ q: search.control, source: source.control, from: from.control, to: to.control, role: role.control, status: status.control })) {
        if (control.value.trim()) filters.set(name, control.value.trim());
      }
      void load(1);
    });
    onDocumentsReady?.(() => load(currentPage, true));
    async function load(page, background = false) {
      currentPage = page;
      const generation = ++serial;
      if (!background) results.replaceChildren(feedback('Buscando documentos…'));
      const params = new URLSearchParams(filters);
      params.set('page', page);
      try {
        const result = await get('/documents?' + params);
        if (controller.signal.aborted || generation !== serial) return;
        if (!result.documents.length) {
          if (page > 1) return load(1);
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
          for (const origin of new Set((doc.integrations || []).map(integration => questorProviderName(integration.provider)))) {
            identity.append(badge(origin, 'origin'));
          }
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
        if (openNote) {
          const match = result.documents.find(doc => (doc.documentKey || doc.localReference) === openNote);
          if (match) { openNote = null; showDocument(match); }
        }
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
    const overview = panel('Coleta de NFS-e', 'Diariamente às 22h, no horário de Brasília. A primeira busca percorre o histórico disponível no ADN. As próximas continuam do último NSU confirmado.', external('Documentação oficial ↗', officialManual));
    const status = el('div');
    const details = el('dl', null, 'fiscal-company-details');
    const actions = el('div', null, 'fiscal-company-actions');
    const note = feedback('');
    const certCard = panel('Certificado A1', 'Credencial da empresa para consultar a distribuição nacional de NFS-e.');
    const certBody = el('div', null, 'visibility-content');
    certCard.append(certBody);
    const other = panel('Outras fontes');
    other.append(el('p', 'NF-e, NFC-e e CT-e dependem de exportações autorizadas. Para acompanhar certidões e pendências, vincule uma fonte de coleta à empresa.'));
    overview.append(status, details, note, actions);
    body.replaceChildren(overview, certCard, other);
    if (!snapshot.company.cnpj) {
      status.append(feedback('A coleta de NFS-e exige um CNPJ numérico de 14 dígitos.'));
      certCard.hidden = true;
      return;
    }

    const path = '/fiscal/companies/' + encodeURIComponent(snapshot.company.id || key) + '/collection';
    accessController?.abort();
    accessController = new AbortController();
    const { signal } = accessController;
    const states = {
      not_configured: 'Aguardando configuração', idle: 'Aguardando a coleta', queued: 'Na fila',
      running: 'Coletando documentos', waiting: 'Aguardando a próxima consulta', completed: 'Coleta concluída', failed: 'Falha na coleta',
    };
    let busy = false;
    let timer;
    let latest = null;
    const refresh = button('Atualizar situação', () => sync());
    const force = button('Buscar agora', () => sync(true), 'button button-primary');
    refresh.disabled = force.disabled = true;
    actions.append(refresh);
    if (admin) actions.append(force);
    actions.append(link('Ver NFS-e da empresa', tabUrl('nfse'), 'text-button'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync(); }, { signal });
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    function renderCollection(c) {
      latest = c;
      status.replaceChildren(badge(states[c.status] || 'Situação indisponível',
        ({ failed: 'overdue', completed: 'regular', waiting: 'pending', queued: 'pending' })[c.status] || 'unknown'));
      details.replaceChildren();
      pair(details, 'CNPJ da consulta', documentLabel(snapshot.company.cnpj));
      pair(details, 'Próxima coleta programada', c.status === 'not_configured' ? 'Aguardando configuração' : when(c.nextRunAt));
      pair(details, 'Última coleta concluída', when(c.lastCompletedAt));
      pair(details, 'Último NSU confirmado', c.lastNsu ?? 'Aguardando a primeira coleta');
      if (c.retryAt) pair(details, 'Nova tentativa permitida em', when(c.retryAt));
      if (c.lastError) pair(details, 'Ocorrência registrada', c.lastError);
      if (c.status === 'not_configured') note.textContent = 'Confira o certificado e a configuração do agente para habilitar a coleta.';
      const delay = ({ queued: 5000, running: 5000, waiting: 15000 })[c.status] || 60000;
      timer = setTimeout(() => { if (!document.hidden) void sync(); }, delay);
    }
    async function sync(manual = false) {
      if (busy || signal.aborted || (manual && !(admin && latest?.manualAllowed))) return;
      busy = true;
      clearTimeout(timer);
      refresh.disabled = force.disabled = true;
      note.textContent = manual ? 'Solicitando coleta…' : 'Consultando a situação…';
      try {
        const { collection } = await request(path, { signal, ...(manual ? { method: 'POST', body: {} } : {}) });
        if (signal.aborted) return;
        note.textContent = manual ? 'Solicitação de coleta recebida.' : '';
        renderCollection(collection);
      } catch (error) {
        if (signal.aborted) return;
        if ([401, 403, 404].includes(error.status)) { showError(body, error, open); return; }
        note.textContent = error.message || 'Não foi possível consultar o agente.';
        if (manual && [409, 429].includes(error.status)) {
          latest = null;
          timer = setTimeout(() => sync(), 5000);
        }
      } finally {
        busy = false;
        refresh.disabled = false;
        force.disabled = !latest?.manualAllowed || ['queued', 'running', 'not_configured'].includes(latest?.status);
      }
    }
    void sync();
    if (!admin) {
      const cert = snapshot.certificate;
      certBody.append(el('p', cert ? 'Certificado vinculado' + (cert.expiresAt ? ' · Válido até ' + day(cert.expiresAt) : '') : 'Aguardando cadastro do certificado pelo administrador.'));
      return;
    }
    if (!snapshot.company.id) {
      certBody.append(feedback('O cadastro da empresa precisa estar vinculado à ficha para receber o certificado.'));
      return;
    }
    const vaultPath = '/clients/' + encodeURIComponent(snapshot.company.id) + '/fiscal-certificate';
    async function loadCertificate() {
      certBody.replaceChildren(feedback('Consultando o certificado cadastrado…'));
      try {
        const { certificate, certificateUploadConfigured } = await request(vaultPath, { signal });
        if (!signal.aborted) showCertificate(certificate, certificateUploadConfigured);
      } catch (error) {
        if (!signal.aborted) showError([401, 403, 404].includes(error.status) ? body : certBody, error, loadCertificate);
      }
    }
    function showCertificate(certificate, configured, saved = false) {
      const info = el('dl', null, 'fiscal-company-details');
      pair(info, 'Certificado cadastrado', certificate?.fileName || 'Nenhum');
      if (certificate) {
        pair(info, 'Vencimento', day(certificate.expiresAt));
        pair(info, 'Cadastrado em', when(certificate.createdAt));
      }
      certBody.replaceChildren(info);
      if (saved) certBody.append(feedback('Certificado salvo para a coleta desta empresa.'));
      if (!configured || !window.isSecureContext) {
        certBody.append(feedback(configured ? 'Acesse o painel por HTTPS para cadastrar o certificado.' : 'O armazenamento de certificados precisa ser configurado no servidor.'));
        return;
      }
      const form = el('form', null, 'fiscal-certificate-form');
      const file = input('Arquivo A1 (.pfx ou .p12)', 'file');
      file.control.accept = '.pfx,.p12';
      file.control.required = true;
      const password = input('Senha do certificado', 'password');
      password.control.autocomplete = 'off';
      password.control.maxLength = 256;
      password.control.required = true;
      const save = el('button', certificate ? 'Substituir certificado' : 'Cadastrar certificado', 'button button-primary');
      save.type = 'submit';
      const response = feedback('');
      form.append(file.label, password.label, save);
      certBody.append(form, response);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (save.disabled || signal.aborted) return;
        const selected = file.control.files[0];
        if (!selected || selected.size === 0 || selected.size > 512 * 1024 || !/\.(pfx|p12)$/i.test(selected.name)) {
          response.textContent = 'Selecione um arquivo .pfx ou .p12 de até 512 KB.';
          return;
        }
        for (const control of form.elements) control.disabled = true;
        response.textContent = 'Validando e salvando o certificado…';
        try {
          const data = await readCertificate(selected);
          if (signal.aborted) return;
          const result = await request(vaultPath, { method: 'PUT', signal, body: { fileName: selected.name, data, password: password.control.value } });
          if (signal.aborted) return;
          form.reset();
          showCertificate(result.certificate, true, true);
          void sync();
        } catch (error) {
          if (signal.aborted) return;
          if ([401, 403, 404].includes(error.status)) { showError(body, error, open); return; }
          response.textContent = error.message || 'Não foi possível salvar o certificado.';
        } finally {
          password.control.value = '';
          for (const control of form.elements) control.disabled = false;
        }
      });
    }
    void loadCertificate();
  }

  async function open() {
    body.replaceChildren(feedback('Carregando a consulta fiscal da empresa…'));
    try {
      snapshot = initialSnapshot ?? await get('/summary');
      initialSnapshot = null;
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

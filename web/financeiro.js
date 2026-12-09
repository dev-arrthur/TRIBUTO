import { billingStatus } from './client-billing.js';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const captions = { overview: 'Visão geral', receivables: 'Contas a receber', boletos: 'Boletos', 'service-orders': 'Ordens de serviço', nfse: 'NFS-e', operations: 'Histórico de operações', connections: 'Conexões Omie', mapping: 'Vínculo de clientes' };
const statusNames = { aberto: 'Em aberto', pago: 'Pago', cancelado: 'Cancelado', aberta: 'Aberta', faturada: 'Faturada', cancelada: 'Cancelada', emitida: 'Emitida', processando: 'Processando', succeeded: 'Concluída', failed: 'Não concluída', unknown: 'Conferir resultado', pending: 'Em andamento' };
const operationNames = { financeSync: 'Sincronização', financeReceivableCreate: 'Criar cobrança', financeReceivableEdit: 'Editar cobrança', financeReceivableCancel: 'Cancelar cobrança', financeBoletoGenerate: 'Gerar boleto', financeBoletoEdit: 'Prorrogar boleto', financeBoletoCancel: 'Cancelar boleto', financeServiceOrderCreate: 'Criar OS', financeServiceOrderEdit: 'Editar OS', financeServiceOrderCancel: 'Cancelar OS', financeNfseIssue: 'Emitir NFS-e', financeNfseCancel: 'Cancelar NFS-e' };
function el(tag, text = '', className = '') { const n = document.createElement(tag); n.textContent = text; n.className = className; return n; }
function button(text, action, primary = false) { const n = el('button', text, 'button ' + (primary ? 'button-primary' : 'button-quiet')); n.type = 'button'; n.addEventListener('click', action); return n; }
function field(label, type = 'text', value = '', options = {}) {
  const wrap = el('label', '', 'fi-field'), input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  input.value = value ?? ''; input.required = options.required !== false;
  for (const key of ['min', 'max', 'step', 'maxLength', 'minLength', 'autocomplete', 'placeholder']) if (options[key] != null) input[key] = options[key];
  wrap.append(el('span', label), input); return { wrap, input };
}
function selectField(label, items, value = '') {
  const wrap = el('label', '', 'fi-field'), input = document.createElement('select'); input.required = true;
  input.append(new Option('Selecione…', ''));
  for (const item of items || []) input.append(new Option(item.name || item.label || String(item.code), String(item.code ?? item.id)));
  if (value !== '' && value != null && ![...input.options].some(o => o.value === String(value))) input.append(new Option('Cadastro atual · ' + value, String(value)));
  input.value = value ?? ''; wrap.append(el('span', label), input); return { wrap, input };
}
function dateLabel(value) {
  if (!value) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split('-').reverse().join('/');
  const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}
function moneyLabel(value) { return Number.isSafeInteger(value) ? money.format(value / 100) : '—'; }
export function financeAmountCents(value) {
  const text = String(value).trim().replace(',', '.');
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(text)) throw new Error('Informe um valor positivo com até duas casas decimais.');
  const [whole, decimal = ''] = text.split('.'), cents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 99999999999) throw new Error('Confira o valor informado.');
  return cents;
}
export function financeOperationUncertain(error) {
  return !error?.status || ['FINANCE_OPERATION_UNKNOWN', 'FINANCE_OPERATION_PENDING'].includes(error.code) || [502, 503, 504].includes(error.status) && !['FINANCE_NOT_CONFIGURED', 'FINANCE_CREDENTIALS_UNAVAILABLE'].includes(error.code);
}
function message(text, tone = '') { const n = el('p', text, 'fi-message ' + tone); n.setAttribute('role', tone === 'error' ? 'alert' : 'status'); return n; }
function card(title, description) { const n = el('article', '', 'fi-card'); if (title) n.append(el('h3', title)); if (description) n.append(el('p', description, 'muted')); return n; }
function pill(text, tone = '') { return el('span', text, 'fi-pill ' + tone); }
function companyName(c) { return c?.name || c?.legalName || 'Empresa'; }
function companyDocument(c) { return c?.document || c?.cnpj || ''; }

export function mountFinanceiro(root, { request, permissions = {}, isAdmin = false, onAuthError = () => {}, onNavigate } = {}) {
  let disposed = false, version = 0, panel = 'overview', company = null, companies = [], companyPage = 1, companyHasMore = false;
  let companySearch = '', dashboard = null, status = null, initPromise, dialog;
  const pages = new Map(), filters = new Map();
  const can = action => permissions[action] === true;
  const base = () => '/financeiro/clients/' + encodeURIComponent(company.id);
  const alive = value => !disposed && value === version;
  function rememberCompany(id = company?.id) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('empresa', id); else url.searchParams.delete('empresa');
    if (typeof history !== 'undefined') history.replaceState(null, '', url);
  }
  function report(error, target) { if ([401, 403].includes(error.status)) onAuthError(error); target?.replaceChildren(message(error.message || 'Não foi possível concluir a consulta.', 'error')); }
  async function initialize() {
    status = await request('/financeiro/status');
    Object.assign(permissions, status.permissions || {});
    if (can('financeRead')) await loadCompanies();
  }
  async function loadCompanies() {
    const data = await request('/financeiro/clients?search=' + encodeURIComponent(companySearch) + '&page=' + companyPage);
    companies = data.items || []; companyHasMore = data.hasMore === true;
    if (!company && companies.length) company = companies[0];
  }
  function closeDialog() { if (dialog) { dialog.close(); dialog.remove(); dialog = undefined; } }
  function formDialog(title, subtitle, submitLabel, submit, { uncertain = false } = {}) {
    closeDialog();
    const current = el('dialog', '', 'fi-dialog'); dialog = current;
    const form = el('form', '', 'fi-form'), fields = el('div', '', 'fi-fields'), errorBox = el('div');
    const titleNode = el('h2', title); titleNode.id = 'finance-dialog-title'; current.setAttribute('aria-labelledby', titleNode.id);
    const head = el('header', '', 'fi-dialog-head'), close = button('Fechar', closeDialog); close.setAttribute('aria-label', 'Fechar formulário');
    head.append(titleNode, close); form.append(head, el('p', subtitle, 'muted'), fields, errorBox);
    const footer = el('footer', '', 'fi-dialog-actions'), cancel = button('Voltar', closeDialog), save = el('button', submitLabel, 'button button-primary'); save.type = 'submit'; footer.append(cancel, save); form.append(footer);
    let busy = false, uncertainResult = false, key, fingerprint;
    current.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    current.addEventListener('close', () => current.remove());
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (busy || uncertainResult || !form.reportValidity()) return;
      busy = true; let dispatched = false; save.disabled = cancel.disabled = close.disabled = true; save.textContent = 'Processando…'; errorBox.replaceChildren();
      try {
        const run = async (path, body, method = 'POST') => {
          const next = JSON.stringify({ path, body, method });
          if (fingerprint !== next) { fingerprint = next; key = crypto.randomUUID(); }
          dispatched = true;
          const result = await request(path, { method, body, idempotencyKey: key });
          if (['unknown', 'pending'].includes(result?.operation?.status)) throw Object.assign(new Error('O resultado ainda precisa ser confirmado.'), { status: 409, code: 'FINANCE_OPERATION_UNKNOWN' });
          return result;
        };
        await submit(run);
        if (!disposed && dialog === current) { closeDialog(); dashboard = null; await show(panel); }
      } catch (error) {
        uncertainResult = uncertain && dispatched && financeOperationUncertain(error);
        const msg = uncertainResult ? 'O envio ficou sem confirmação. Confira o Histórico de operações antes de repetir. A solicitação não será reenviada automaticamente. ' + (error.message || '') : error.message;
        errorBox.replaceChildren(message(msg || 'Não foi possível salvar.', 'error'));
        if (uncertainResult) errorBox.append(button('Abrir histórico', () => { closeDialog(); navigate('operations'); }));
        if ([401, 403].includes(error.status)) onAuthError(error);
        if (!uncertainResult) { key = undefined; fingerprint = undefined; }
      } finally { busy = false; save.disabled = uncertainResult; cancel.disabled = close.disabled = false; save.textContent = uncertainResult ? 'Confira o resultado no histórico' : submitLabel; }
    });
    current.append(form); document.body.append(current); current.showModal();
    return { fields, form, errorBox, current };
  }
  function navigate(next) {
    rememberCompany();
    if (onNavigate) { onNavigate(next); return; }
    const url = new URL(location.href); url.searchParams.set('painel', next); if (company) url.searchParams.set('empresa', company.id); location.assign(url.pathname + url.search);
  }
  function header(container) {
    const head = el('header', '', 'fi-heading'), words = el('div');
    words.append(el('p', 'FINANCEIRO · OMIE', 'eyebrow'), el('h1', captions[panel] || 'Financeiro'));
    words.querySelector('h1').id = 'financeiroTitle';
    words.append(el('p', 'Cobranças e serviços organizados por empresa, com acompanhamento da operação.', 'muted'));
    head.append(words, pill(status?.configured ? 'Integração disponível' : 'Configuração pendente', status?.configured ? '' : 'warning')); container.append(head);
  }
  function selector(container) {
    const bar = el('section', '', 'fi-company-selector'); bar.setAttribute('aria-label', 'Empresa do financeiro');
    const search = field('Buscar por nome, código ou CNPJ', 'search', companySearch, { required: false, maxLength: 120 });
    const searchForm = el('form', '', 'fi-company-search'), go = el('button', 'Buscar', 'button button-quiet'); go.type = 'submit'; searchForm.append(search.wrap, go);
    searchForm.addEventListener('submit', async event => { event.preventDefault(); companySearch = search.input.value.trim(); companyPage = 1; go.disabled = true; try { await loadCompanies(); await show(panel); } catch (error) { report(error, bar); } });
    const selected = selectField('Empresa selecionada', companies.map(c => ({ code: c.id, name: [c.code, companyName(c), companyDocument(c)].filter(Boolean).join(' · ') })), company?.id || '');
    if (company && !companies.some(c => c.id === company.id)) selected.input.querySelector('option[value="' + company.id + '"]').textContent = companyName(company) + ' · ' + companyDocument(company);
    selected.input.addEventListener('change', () => { const next = companies.find(c => c.id === selected.input.value); if (!next) return; company = next; rememberCompany(); dashboard = null; pages.clear(); closeDialog(); void show(panel); });
    bar.append(searchForm, selected.wrap);
    if (companyPage > 1 || companyHasMore) {
      const paging = el('div', '', 'fi-pager');
      for (const [label, delta, disabled] of [['Anterior', -1, companyPage === 1], ['Próxima', 1, !companyHasMore]]) {
        const b = button(label, async () => { b.disabled = true; companyPage += delta; try { await loadCompanies(); await show(panel); } catch (error) { report(error, bar); } }); b.disabled = disabled; paging.append(b);
      }
      paging.append(el('small', 'Página ' + companyPage + ' de empresas')); bar.append(paging);
    }
    if (company) bar.append(el('p', 'Contexto atual: ' + companyName(company) + ' · ' + companyDocument(company), 'fi-company-context'));
    container.append(bar);
  }
  async function runButton(buttonNode, task, feedback) {
    buttonNode.disabled = true; try { await task(); } catch (error) { feedback.replaceChildren(message(error.message, 'error')); } finally { if (buttonNode.isConnected) buttonNode.disabled = false; }
  }
  async function sync(feedback, btn) {
    await runButton(btn, async () => { await request(base() + '/sync', { method: 'POST', body: {}, idempotencyKey: crypto.randomUUID() }); dashboard = null; await show(panel); }, feedback);
  }
  function integrationContext(container) {
    const row = el('div', '', 'fi-context-row'), feedback = el('div');
    row.append(pill(dashboard.connection?.name || 'Sem conexão vinculada'), pill(dashboard.connection?.allowWrites ? 'Operações habilitadas' : 'Somente consulta'));
    row.append(el('small', 'Última sincronização: ' + dateLabel(dashboard.sync?.lastSyncAt)));
    if (can('financeSync') && dashboard.mapping) { const b = button(dashboard.sync?.partial ? 'Continuar sincronização' : 'Sincronizar Omie', () => sync(feedback, b)); row.append(b); }
    container.append(row, feedback);
    if (!dashboard.mapping) container.append(message('Este cadastro ainda precisa ser vinculado ao cliente correspondente na Omie. O administrador master pode fazer isso em Vínculo de clientes.', 'warning'));
    if (dashboard.sync?.partial) container.append(message('A sincronização está parcial. Os valores abaixo se referem aos registros confirmados; conclua a sincronização antes de fechar a conferência.', 'warning'));
    if (dashboard.sync?.lastError) container.append(message('A última atualização não foi concluída. Os dados anteriores foram preservados. ' + (typeof dashboard.sync.lastError === 'string' ? dashboard.sync.lastError : ''), 'warning'));
  }
  function writeAllowed(action, item, test = true) { return can(action) && dashboard?.connection?.allowWrites === true && Boolean(dashboard.mapping) && test && (!item || !['cancelado', 'cancelada', 'processando'].includes(item.status)); }
  function permissionButton(label, action, handler, item, test = true) {
    if (!can(action)) return null;
    const b = button(label, handler); b.disabled = !writeAllowed(action, item, test);
    if (b.disabled) b.title = !dashboard?.connection?.allowWrites ? 'O administrador precisa testar a conexão e habilitar as operações.' : 'Esta operação não está disponível na situação atual do registro.';
    return b;
  }
  function appendActions(parent, items) { for (const item of items) if (item) parent.append(item); }
  async function download(kind, item, format, feedback, b) {
    await runButton(b, async () => {
      const response = await request(base() + '/' + kind + '/' + encodeURIComponent(item.id) + '/documents/' + format, { responseType: 'attachment' });
      const blob = await response.blob(), url = URL.createObjectURL(blob), link = el('a'); link.href = url; link.download = (kind === 'nfse' ? 'nfse-' : 'documento-') + (item.number || item.id) + '.' + format;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    }, feedback);
  }
  function confirmOperation(title, explanation, path, { item, reason = false, dueDate = false, confirm = false } = {}) {
    let reasonField, dateField;
    const ui = formDialog(title, companyName(company) + ' · ' + companyDocument(company), 'Confirmar ' + title.toLocaleLowerCase('pt-BR'), async run => {
      const payload = reason ? { reason: reasonField.input.value.trim() } : dueDate ? { dueDate: dateField.input.value } : confirm ? { confirm: true } : {};
      const response = await run(path, payload);
      if (response?.operation?.status === 'unknown') throw Object.assign(new Error('A Omie ainda não confirmou esta operação.'), { code: 'FINANCE_OPERATION_UNKNOWN', status: 409 });
    }, { uncertain: true });
    ui.fields.append(message(explanation));
    if (item) ui.fields.append(el('strong', (item.title || 'Registro ' + (item.number || '')) + ' · ' + moneyLabel(item.amountCents)));
    if (reason) { reasonField = field('Motivo (10 a 500 caracteres)', 'textarea', '', { minLength: 10, maxLength: 500 }); ui.fields.append(reasonField.wrap); }
    if (dueDate) { dateField = field('Novo vencimento', 'date', item?.dueDate); ui.fields.append(dateField.wrap); }
  }
  async function editRecord(kind, original, feedback) {
    const v = version, id = company.id;
    feedback.replaceChildren(message('Carregando os cadastros da Omie…'));
    try {
      const results = await Promise.all([request(base() + '/catalogs'), original ? request(base() + '/' + kind + '/' + encodeURIComponent(original.id)) : Promise.resolve(null)]);
      if (!alive(v) || company.id !== id) return;
      feedback.replaceChildren(); recordForm(kind, results[1]?.item || original, results[0]);
    } catch (error) { if (alive(v)) report(error, feedback); }
  }
  function recordForm(kind, item, catalogs) {
    const os = kind === 'service-orders', editing = Boolean(item), capturedBase = base();
    const description = field('Descrição', 'textarea', item?.description, { maxLength: 2000 });
    const date = field(os ? 'Previsão do serviço' : 'Vencimento', 'date', item?.[os ? 'expectedDate' : 'dueDate']);
    const category = selectField('Categoria Omie', catalogs.categories, item?.categoryCode), account = selectField('Conta corrente Omie', catalogs.accounts, item?.accountCode);
    const amount = field('Valor (R$)', 'number', editing ? (item.amountCents / 100).toFixed(2) : '', { min: '0.01', max: '999999999.99', step: '0.01' });
    const expected = field('Previsão de recebimento', 'date', item?.expectedDate, { required: false });
    const number = field('Número do documento', 'text', item?.documentNumber, { required: false, maxLength: 20 });
    const terms = selectField('Condição de pagamento', catalogs.paymentTerms || [], item?.paymentTermsCode || '');
    const lineInputs = [], services = el('div', '', 'fi-service-lines');
    const ui = formDialog((editing ? 'Editar ' : 'Criar ') + (os ? 'ordem de serviço' : 'conta a receber'), companyName(company) + ' · ' + companyDocument(company), editing ? 'Salvar alterações' : 'Criar na Omie', async run => {
      const body = { description: description.input.value, categoryCode: category.input.value, accountCode: Number(account.input.value) };
      if (os) Object.assign(body, { expectedDate: date.input.value, paymentTermsCode: terms.input.value,
        items: lineInputs.filter(row => row.wrap.isConnected).map(row => ({ serviceCode: Number(row.service.input.value), description: row.description.input.value, quantity: Number(row.quantity.input.value), unitAmountCents: financeAmountCents(row.amount.input.value) })) });
      else Object.assign(body, { dueDate: date.input.value, amountCents: financeAmountCents(amount.input.value), documentNumber: number.input.value, ...(expected.input.value ? { expectedDate: expected.input.value } : {}) });
      await run(capturedBase + '/' + kind + (editing ? '/' + encodeURIComponent(item.id) : ''), body, editing ? 'PATCH' : 'POST');
    }, { uncertain: true });
    ui.fields.append(description.wrap, date.wrap, category.wrap, account.wrap);
    if (!os) ui.fields.append(amount.wrap, expected.wrap, number.wrap);
    else {
      ui.fields.append(terms.wrap, message('A tributação vem do serviço cadastrado na Omie. Revise os serviços e a configuração fiscal no aplicativo emissor antes de faturar.'));
      function addLine(value = {}) {
        if (lineInputs.filter(row => row.wrap.isConnected).length >= 50) return;
        const wrap = el('fieldset', '', 'fi-service-line'); wrap.append(el('legend', 'Serviço'));
        const service = selectField('Serviço Omie', catalogs.services, value.serviceCode), description = field('Descrição complementar', 'text', value.description, { required: false, maxLength: 2000 });
        const quantity = field('Quantidade', 'number', value.quantity ?? 1, { min: '0.0001', max: '100000', step: '0.0001' }), amount = field('Valor unitário (R$)', 'number', value.unitAmountCents ? (value.unitAmountCents / 100).toFixed(2) : '', { min: '.01', step: '.01', max: '999999999.99' });
        service.input.addEventListener('change', () => { const entry = catalogs.services?.find(s => String(s.code) === service.input.value); if (entry?.unitAmountCents > 0) amount.input.value = (entry.unitAmountCents / 100).toFixed(2); });
        wrap.append(service.wrap, description.wrap, quantity.wrap, amount.wrap, button('Remover serviço', () => { if (lineInputs.filter(row => row.wrap.isConnected).length > 1) wrap.remove(); }));
        lineInputs.push({ wrap, service, description, quantity, amount }); services.append(wrap);
      }
      ui.fields.append(services); for (const entry of item?.items?.length ? item.items : [{}]) addLine(entry);
      ui.fields.append(button('Adicionar serviço', () => addLine()));
    }
    if (catalogs.hasMore) {
      let catalogPage = Number(catalogs.page) || 1;
      const catalogStatus = message('Há mais cadastros disponíveis. Carregue a próxima página caso a conta, categoria ou serviço não apareça.'), more = button('Carregar mais cadastros Omie', async () => {
        more.disabled = true;
        try {
          const next = await request(capturedBase + '/catalogs?page=' + (catalogPage + 1));
          if (!ui.current.isConnected || disposed) return;
          for (const key of ['accounts', 'categories', 'services', 'paymentTerms']) {
            const known = new Set((catalogs[key] || []).map(item => String(item.code)));
            catalogs[key] = [...(catalogs[key] || []), ...(next[key] || []).filter(item => !known.has(String(item.code)))];
          }
          for (const [select, entries] of [[account.input, catalogs.accounts], [category.input, catalogs.categories], [terms.input, catalogs.paymentTerms], ...lineInputs.filter(row => row.wrap.isConnected).map(row => [row.service.input, catalogs.services])]) {
            const known = new Set([...select.options].map(option => option.value));
            for (const entry of entries) if (!known.has(String(entry.code))) select.append(new Option(entry.name, String(entry.code)));
          }
          catalogPage++; more.hidden = !next.hasMore; catalogStatus.textContent = next.hasMore ? 'Cadastros adicionados às listas. Há mais páginas disponíveis.' : 'Todos os cadastros disponíveis foram carregados.';
        } catch (error) { catalogStatus.textContent = error.message; } finally { more.disabled = false; }
      }); ui.fields.append(catalogStatus, more);
    }
    if (!catalogs.accounts?.length || !catalogs.categories?.length || os && (!catalogs.services?.length || !catalogs.paymentTerms?.length)) ui.errorBox.append(message('Cadastre a conta corrente, a categoria e, para OS, os serviços e as condições de pagamento na Omie. Depois atualize este formulário.', 'warning'));
  }
  function documentActions(actions, feedback, kind, item) {
    for (const format of ['pdf', 'xml']) if (item[format === 'pdf' ? 'canDownloadPdf' : 'canDownloadXml']) {
      const b = button('Baixar ' + format.toUpperCase(), () => download(kind, item, format, feedback, b)); actions.append(b);
    }
  }
  function recordCard(item, kind) {
    const receivable = kind === 'receivables', os = kind === 'service-orders';
    const row = card(), head = el('div', '', 'fi-record-head'), title = el('div');
    title.append(el('small', (receivable ? 'COBRANÇA' : os ? 'ORDEM DE SERVIÇO' : 'NOTA FISCAL DE SERVIÇO') + ' · OMIE'), el('h3', item.title || 'NFS-e ' + (item.number || 'em processamento')));
    const state = receivable ? billingStatus(item) : { label: statusNames[item.status] || item.status, value: item.status };
    head.append(title, pill(state.label, ['vencido', 'processando'].includes(state.value) ? 'warning' : '')); row.append(head, el('strong', moneyLabel(item.amountCents), 'fi-record-value'));
    const details = el('dl', '', 'fi-record-details');
    for (const [label, value] of [[receivable ? 'Vencimento' : os ? 'Previsão' : 'Emissão', dateLabel(item.dueDate || item.expectedDate || item.issuedAt)], ['Documento', item.documentNumber || item.number || '—'], ['Empresa', companyName(company)]]) {
      const group = el('div'); group.append(el('dt', label), el('dd', value)); details.append(group);
    }
    row.append(details); if (item.description) row.append(el('p', item.description, 'fi-description'));
    if (item.partiallyPaid) row.append(message('Pagamento parcial. Confira o saldo na Omie antes de qualquer alteração.', 'warning'));
    if (item.environment) row.append(pill(item.environment === 'P' ? 'Ambiente de produção' : 'Homologação'));
    const actions = el('div', '', 'fi-record-actions'), feedback = el('div'), path = base() + '/' + kind + '/' + encodeURIComponent(item.id);
    if (receivable) {
      appendActions(actions, [
        permissionButton('Editar cobrança', 'financeReceivableEdit', () => editRecord(kind, item, feedback), item, item.editable === true),
        permissionButton('Gerar boleto', 'financeBoletoGenerate', () => confirmOperation('Gerar boleto', 'Será solicitado um boleto para esta cobrança. Confirme o valor, o vencimento e a empresa.', path + '/boleto/generate', { item }), item, item.status === 'aberto' && !item.boletoAvailable && !item.partiallyPaid && !item.blocked),
        permissionButton('Prorrogar boleto', 'financeBoletoEdit', () => confirmOperation('Prorrogar boleto', 'A prorrogação altera o vencimento do boleto conforme as regras da cobrança bancária.', path + '/boleto/extend', { item, dueDate: true }), item, item.status === 'aberto' && item.boletoAvailable && !item.partiallyPaid),
        permissionButton('Cancelar boleto', 'financeBoletoCancel', () => confirmOperation('Cancelar boleto', 'O cancelamento do boleto é separado do cancelamento da conta a receber. A Omie e o banco validarão a solicitação.', path + '/boleto/cancel', { item, reason: true }), item, item.status === 'aberto' && item.boletoAvailable && !item.partiallyPaid),
        permissionButton('Cancelar cobrança', 'financeReceivableCancel', () => confirmOperation('Cancelar cobrança', 'O lançamento será cancelado na Omie se ainda for elegível. A operação permanece registrada no histórico do TRIBUTO.', path + '/cancel', { item, reason: true }), item, item.editable === true),
      ]);
    } else if (os) {
      appendActions(actions, [permissionButton('Editar OS', 'financeServiceOrderEdit', () => editRecord(kind, item, feedback), item, item.editable === true)]);
      if (can('financeServiceOrderEdit') && item.status === 'aberta') { const b = button('Validar faturamento', () => runButton(b, async () => { const data = await request(path + '/validate', { method: 'POST', body: {}, idempotencyKey: crypto.randomUUID() }); feedback.replaceChildren(message(data.message || 'Validação consultada na Omie. Confira os avisos retornados antes de faturar.')); if (data.issues?.length) for (const issue of data.issues) feedback.append(message(typeof issue === 'string' ? issue : issue.message || 'Há uma pendência de configuração.', 'warning')); }, feedback)); actions.append(b); }
      appendActions(actions, [
        permissionButton('Faturar / emitir NFS-e', 'financeNfseIssue', () => confirmOperation('Emitir NFS-e', 'O faturamento será enviado ao aplicativo Omie vinculado. Em produção, poderá gerar um documento fiscal real e contas a receber. Confira o tomador, os serviços e a tributação antes de confirmar.', path + '/issue', { item, confirm: true }), item, item.status === 'aberta'),
        permissionButton('Cancelar OS', 'financeServiceOrderCancel', () => confirmOperation('Cancelar OS', 'Será solicitado o cancelamento desta ordem de serviço. Uma NFS-e emitida possui seu próprio fluxo de cancelamento.', path + '/cancel', { item, reason: true }), item, item.status === 'aberta'),
      ]);
    } else appendActions(actions, [permissionButton('Cancelar NFS-e', 'financeNfseCancel', () => confirmOperation('Cancelar NFS-e', 'O pedido está sujeito às regras e aos prazos da prefeitura ou do emissor nacional. Uma nota emitida não pode ser editada diretamente. Informe o motivo e confira a resposta.', path + '/cancel', { item, reason: true }), item, item.status === 'emitida')]);
    documentActions(actions, feedback, kind, item); row.append(actions, feedback); return row;
  }
  function pager(container, data, key) {
    const page = pages.get(key) || 1, row = el('nav', '', 'fi-pager'); row.setAttribute('aria-label', 'Páginas de ' + (captions[key] || key));
    const prev = button('Anterior', () => { pages.set(key, page - 1); void show(panel); }), next = button('Próxima', () => { pages.set(key, page + 1); void show(panel); });
    prev.disabled = page <= 1; next.disabled = !data.hasMore; row.append(prev, el('span', 'Página ' + page), next); container.append(row);
  }
  async function recordList(container, v) {
    const kind = panel === 'boletos' ? 'receivables' : panel, currentPanel = panel, page = pages.get(panel) || 1;
    const data = await request(base() + '/' + kind + '?page=' + page); if (!alive(v)) return;
    const toolbar = el('div', '', 'fi-list-toolbar'), feedback = el('div'), grid = el('div', '', 'fi-record-grid');
    const search = field('Filtrar registros desta página', 'search', filters.get(panel) || '', { required: false }); toolbar.append(search.wrap);
    const action = kind === 'receivables' ? 'financeReceivableCreate' : kind === 'service-orders' ? 'financeServiceOrderCreate' : null;
    if (action) appendActions(toolbar, [permissionButton(kind === 'receivables' ? 'Nova conta a receber' : 'Nova ordem de serviço', action, () => editRecord(kind, null, feedback))]);
    if (panel === 'nfse') toolbar.append(el('p', 'A emissão começa em Ordens de serviço → Faturar / emitir NFS-e.', 'muted'));
    const redraw = () => {
      const searchValue = search.input.value.trim().toLocaleLowerCase('pt-BR'); filters.set(currentPanel, searchValue);
      const items = (data.items || []).filter(item => (currentPanel !== 'boletos' || item.boletoAvailable) && (!searchValue || [item.title, item.description, item.number, item.documentNumber, statusNames[item.status]].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(searchValue))));
      grid.replaceChildren(...items.map(item => recordCard(item, kind)));
      if (!items.length) grid.append(message(currentPanel === 'boletos' ? 'Nenhum boleto gerado nesta página. Use Contas a receber para gerar boletos elegíveis.' : 'Nenhum registro encontrado nesta página. Sincronize a empresa para consultar os dados da Omie.'));
    };
    search.input.addEventListener('input', redraw); container.append(toolbar, feedback, grid); redraw(); pager(container, data, panel);
  }
  function overview(container) {
    const summary = dashboard.summary || {}, stats = el('div', '', 'fi-stats');
    for (const [label, value, sub] of [['Em aberto', moneyLabel(summary.openAmountCents), (summary.openCount ?? 0) + ' cobranças'], ['Vencido', moneyLabel(summary.overdueAmountCents), (summary.overdueCount ?? 0) + ' cobranças'], ['Pagas', summary.paidCount ?? 0, 'Contas a receber'], ['NFS-e', summary.nfseCount ?? 0, 'Notas sincronizadas']]) {
      const item = card(); item.append(el('small', label), el('strong', String(value), 'fi-stat-value'), el('span', sub, 'muted')); stats.append(item);
    }
    container.append(stats);
    const shortcuts = el('div', '', 'fi-shortcuts'); for (const [key, title] of [['receivables', 'Gerenciar contas a receber'], ['service-orders', 'Gerenciar serviços e emissão'], ['nfse', 'Consultar notas fiscais'], ['operations', 'Conferir histórico']]) shortcuts.append(button(title, () => navigate(key))); container.append(shortcuts);
    container.append(card('Fluxo de faturamento', 'Vincule a empresa ao cliente Omie, sincronize os dados, revise a ordem de serviço e valide o faturamento. Após emitir, sincronize novamente para acompanhar a NFS-e e as cobranças geradas.'));
    const items = dashboard.receivables?.items || []; if (items.length) { container.append(el('h2', 'Cobranças recentes')); const grid = el('div', '', 'fi-record-grid'); for (const item of items.slice(0, 4)) grid.append(recordCard(item, 'receivables')); container.append(grid); }
  }
  function connectionForm(existing) {
    const name = field('Nome da conexão', 'text', existing?.name, { maxLength: 120 }), issuer = field('CNPJ da empresa emissora na Omie', 'text', existing?.issuerDocument, { maxLength: 18 });
    const key = field('App Key', 'password', '', { required: !existing, maxLength: 256, autocomplete: 'new-password' }), secret = field('App Secret', 'password', '', { required: !existing, maxLength: 256, autocomplete: 'new-password' });
    const ui = formDialog(existing ? 'Editar conexão Omie' : 'Adicionar conexão Omie', 'As credenciais ficam protegidas no servidor. Use o aplicativo emissor correto e comece em somente consulta.', 'Salvar conexão', async run => {
      if (Boolean(key.input.value) !== Boolean(secret.input.value)) throw new Error('Informe App Key e App Secret juntos.');
      const payload = { name: name.input.value, issuerDocument: issuer.input.value, ...(!existing || key.input.value ? { appKey: key.input.value, appSecret: secret.input.value } : {}) };
      await run('/financeiro/connections' + (existing ? '/' + existing.id : ''), payload, existing ? 'PATCH' : 'POST'); key.input.value = secret.input.value = '';
    });
    ui.fields.append(name.wrap, issuer.wrap, key.wrap, secret.wrap);
    if (existing) ui.fields.append(message('Deixe as duas credenciais vazias para manter as atuais. Ao alterar credenciais ou emissor, teste a conexão novamente antes de liberar operações.'));
  }
  async function connections(container, v) {
    if (!isAdmin) return container.append(message('Apenas o administrador master pode gerenciar conexões.', 'warning'));
    const toolbar = el('div', '', 'fi-list-toolbar'), add = button('Adicionar conexão Omie', () => connectionForm(), true); add.disabled = !status.configured; toolbar.append(add); container.append(toolbar);
    if (!status.configured) container.append(card('Ative a proteção das credenciais', 'Adicione OMIE_CREDENTIALS_ENCRYPTION_KEY nas variáveis do servidor: uma chave aleatória de 32 bytes em Base64. Reinicie o aplicativo e volte a esta tela. O restante do TRIBUTO continua disponível.'));
    const data = await request('/financeiro/connections'); if (!alive(v)) return;
    const grid = el('div', '', 'fi-record-grid');
    for (const item of data.items || []) {
      const row = card(item.name, (item.issuerName || 'Emissor') + ' · ' + item.issuerDocument), actions = el('div', '', 'fi-record-actions'), feedback = el('div');
      row.append(pill(item.active ? 'Ativa' : 'Inativa'), pill(item.allowWrites ? 'Operações habilitadas' : 'Somente consulta'), el('p', 'Último teste: ' + dateLabel(item.testedAt), 'muted'));
      const test = button('Testar conexão', () => runButton(test, async () => { await request('/financeiro/connections/' + item.id + '/test', { method: 'POST', body: {} }); await show(panel); }, feedback)); test.disabled = !status.configured || !item.active;
      const writes = button(item.allowWrites ? 'Desabilitar operações' : 'Habilitar operações', () => {
        const ui = formDialog(item.allowWrites ? 'Usar somente consulta' : 'Habilitar operações Omie', item.name + ' · ' + item.issuerDocument, 'Confirmar', run => run('/financeiro/connections/' + item.id, { allowWrites: !item.allowWrites }, 'PATCH'));
        ui.fields.append(message(item.allowWrites ? 'Novas emissões e alterações ficarão bloqueadas nesta conexão.' : 'As pessoas com permissão poderão executar operações neste aplicativo Omie. Se o aplicativo for de produção, as operações serão reais. Esta opção não transforma o aplicativo em ambiente de testes.', 'warning'));
      }); writes.disabled = !status.configured || !item.active || !item.testedAt;
      const active = button(item.active ? 'Desativar conexão' : 'Ativar conexão', () => { const ui = formDialog(item.active ? 'Desativar conexão' : 'Ativar conexão', item.name, 'Confirmar', run => run('/financeiro/connections/' + item.id, { active: !item.active }, 'PATCH')); ui.fields.append(message('A disponibilidade dos dados vinculados a esta conexão será atualizada.')); });
      actions.append(button('Editar credenciais', () => connectionForm(item)), test, writes, active); row.append(actions, feedback); grid.append(row);
    }
    if (!data.items?.length) grid.append(message('Nenhuma conexão cadastrada. Adicione as credenciais do aplicativo Omie que emite as cobranças da Maximum.'));
    container.append(grid);
  }
  async function mapping(container, v) {
    if (!isAdmin) return container.append(message('O vínculo é gerenciado pelo administrador master.', 'warning'));
    const [connections, current] = await Promise.all([request('/financeiro/connections'), request(base() + '/mapping')]); if (!alive(v)) return;
    const box = card('Cliente da empresa na Omie', 'Selecione a conexão emissora e localize o cadastro tomador com o mesmo CNPJ. Cada filial possui seu próprio vínculo.'), feedback = el('div');
    if (current.mapping) box.append(message('Vínculo atual: ' + (current.mapping.customerName || current.mapping.customerCode) + ' · ' + current.mapping.document));
    const connection = selectField('Aplicativo emissor', (connections.items || []).filter(item => item.active).map(item => ({ code: item.id, name: item.name + ' · ' + item.issuerDocument })), current.mapping?.connectionId);
    const search = field('Buscar cliente Omie', 'search', companyDocument(company), { maxLength: 120 }), form = el('form', '', 'fi-company-search'), go = el('button', 'Consultar clientes', 'button button-primary'); go.type = 'submit';
    const results = el('div', '', 'fi-mapping-results'); let remotePage = 1, searchVersion = 0;
    async function findCustomers() {
      const searchId = ++searchVersion; go.disabled = true; feedback.replaceChildren(message('Consultando os clientes da conexão…'));
      try {
        const data = await request('/financeiro/connections/' + encodeURIComponent(connection.input.value) + '/customers?search=' + encodeURIComponent(search.input.value) + '&page=' + remotePage);
        if (!alive(v) || searchId !== searchVersion) return;
        feedback.replaceChildren(); results.replaceChildren();
        for (const customer of data.items || []) {
          const entry = card(customer.name, customer.document + ' · Código Omie ' + customer.code);
          const matches = String(customer.document).replace(/[^A-Z0-9]/gi, '').toUpperCase() === companyDocument(company).replace(/[^A-Z0-9]/gi, '').toUpperCase();
          const link = button('Vincular esta empresa', () => {
            const ui = formDialog('Confirmar vínculo', companyName(company) + ' · ' + companyDocument(company), 'Vincular cliente', run => run(base() + '/mapping', { connectionId: connection.input.value, customerCode: customer.code }, 'PUT'));
            ui.fields.append(message('Cliente Omie: ' + customer.name + ' · ' + customer.document + '. O CNPJ completo será conferido no servidor.'));
          }); link.disabled = !matches; if (!matches) link.title = 'O CNPJ deve ser idêntico ao cadastro da empresa selecionada.';
          entry.append(link); results.append(entry);
        }
        if (!data.items?.length) results.append(message('Nenhum cadastro encontrado. Confira o cliente e o CNPJ no aplicativo Omie.'));
        if (remotePage > 1 || data.hasMore) { const nav = el('div', '', 'fi-pager'); for (const [text, delta, disabled] of [['Anterior', -1, remotePage === 1], ['Próxima', 1, !data.hasMore]]) { const b = button(text, () => { remotePage += delta; void findCustomers(); }); b.disabled = disabled; nav.append(b); } results.append(nav); }
      } catch (error) { if (alive(v)) report(error, feedback); } finally { go.disabled = false; }
    }
    form.addEventListener('submit', event => { event.preventDefault(); if (!form.reportValidity()) return; remotePage = 1; void findCustomers(); });
    connection.input.addEventListener('change', () => { searchVersion++; results.replaceChildren(); });
    form.append(connection.wrap, search.wrap, go); box.append(form, feedback, results); container.append(box);
  }
  async function operations(container, v) {
    const data = await request(base() + '/operations?page=' + (pages.get(panel) || 1)); if (!alive(v)) return;
    container.append(message('Resultados sem confirmação exigem conferência. Reconciliar consulta a Omie e não reenvia a operação original.'));
    const grid = el('div', '', 'fi-record-grid');
    for (const item of data.items || []) {
      const row = card(operationNames[item.action] || item.action || 'Operação financeira'), feedback = el('div'); row.append(pill(statusNames[item.status] || item.status, item.status === 'unknown' ? 'warning' : ''), el('p', dateLabel(item.createdAt), 'muted'), el('small', 'Protocolo: ' + item.id));
      if (item.message || item.errorMessage) row.append(el('p', item.message || item.errorMessage));
      if (item.reason) row.append(el('p', 'Motivo: ' + item.reason));
      if (item.actorName) row.append(el('p', 'Responsável: ' + item.actorName, 'muted'));
      if (['unknown', 'pending'].includes(item.status) && can('financeSync')) { const reconcile = button('Conferir resultado na Omie', () => runButton(reconcile, async () => { await request(base() + '/operations/' + item.id + '/reconcile', { method: 'POST', body: {}, idempotencyKey: crypto.randomUUID() }); dashboard = null; await show(panel); }, feedback)); row.append(reconcile); }
      row.append(feedback); grid.append(row);
    }
    if (!data.items?.length) grid.append(message('Nenhuma operação registrada para esta empresa.')); container.append(grid); pager(container, data, panel);
  }
  async function show(next = 'overview') {
    panel = captions[next] ? next : 'overview'; const v = ++version; closeDialog(); root.hidden = false; root.replaceChildren(message('Carregando Financeiro…'));
    try {
      initPromise ??= initialize().catch(error => { initPromise = undefined; throw error; }); await initPromise; if (!alive(v)) return;
      const requested = new URL(location.href).searchParams.get('empresa');
      if (panel !== 'connections' && requested && requested !== company?.id && can('financeRead')) {
        if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(requested)) throw Object.assign(new Error('A empresa informada no endereço é inválida. Escolha outra empresa.'), { status: 400 });
        const selectedDashboard = await request('/financeiro/clients/' + encodeURIComponent(requested) + '/dashboard');
        if (!alive(v)) return;
        if (selectedDashboard?.client?.id !== requested.toLowerCase()) throw new Error('Não foi possível confirmar a empresa do endereço.');
        company = selectedDashboard.client; dashboard = selectedDashboard; pages.clear();
      }
      if (company && panel !== 'connections') rememberCompany();
      const container = el('div', '', 'fi-workspace'); header(container); root.replaceChildren(container);
      if (panel === 'connections') return await connections(container, v);
      if (!can('financeRead')) return container.append(message('Peça ao administrador a permissão de consulta do Financeiro.', 'warning'));
      selector(container);
      if (!company) return container.append(message('Nenhuma empresa disponível na sua carteira. O administrador precisa conceder acesso ao cadastro.'));
      if (panel === 'mapping') return await mapping(container, v);
      const current = company.id;
      if (!dashboard) {
        const result = await request(base() + '/dashboard');
        if (!alive(v) || current !== company.id) return;
        dashboard = result;
      }
      integrationContext(container);
      if (!status.configured) container.append(message('A integração Omie ainda precisa ser configurada pelo administrador. Nenhuma operação será enviada enquanto a configuração estiver pendente.', 'warning'));
      if (panel === 'overview') overview(container);
      else if (panel === 'operations') await operations(container, v);
      else await recordList(container, v);
    } catch (error) { if (alive(v)) {
      root.append(message(error.message || 'Não foi possível carregar o Financeiro.', 'error'), button('Tentar novamente', () => show(panel)));
      if (new URL(location.href).searchParams.has('empresa')) root.append(button('Escolher outra empresa', () => { rememberCompany(null); company = null; dashboard = null; initPromise = undefined; void show('overview'); }));
      if ([401, 403].includes(error.status)) onAuthError(error);
    } }
  }
  return { show, dispose() { disposed = true; version++; closeDialog(); root.replaceChildren(); } };
}

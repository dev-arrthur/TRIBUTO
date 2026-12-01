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
  GOB_ACCOUNT_UNMATCHED: 'O GOB não encontrou um cadastro com o mesmo CPF ou CNPJ completo desta empresa. Confira o cadastro na origem.',
  GOB_ACCOUNT_AMBIGUOUS: 'O GOB retornou mais de um cadastro para o documento desta empresa. Confira o vínculo na origem antes de consultar.',
  GOB_QUERY_UNAVAILABLE: 'Esta consulta não é fornecida pelo GOB para a configuração atual.',
};
const knownProviderMessage = code => typeof code === 'string' && Object.hasOwn(providerMessages, code) ? providerMessages[code] : null;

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

const safeRecordId = /^[a-z0-9_-]{1,128}$/i;
const previewExtensions = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp']);
const attachmentErrors = {
  GOB_RESPONSE_TOO_LARGE: 'O arquivo excede o limite de download da integração.',
  GOB_ATTACHMENT_TYPE: 'Este formato não está disponível para download como documento fiscal.',
  GOB_ATTACHMENT_CHANGED: 'O arquivo mudou durante a consulta. Consulte os anexos novamente.',
  GOB_ATTACHMENT_INTEGRITY: 'A cópia arquivada precisa de conferência. Entre em contato com o suporte.',
  GOB_ATTACHMENT_NOT_FOUND: 'O documento não está mais disponível para este registro.',
};

function attachmentList(items) {
  const files = new Map();
  for (const file of Array.isArray(items) ? items : []) {
    if (typeof file?.id === 'string' && safeRecordId.test(file.id) && typeof file.name === 'string'
      && file.name.trim() && !sensitive.test(file.name) && !files.has(file.id)) files.set(file.id, file);
  }
  return [...files.values()];
}

export function attachmentMessage(error) {
  if (error.status === 403) return 'Seu acesso não permite consultar este documento.';
  if (error.status === 404) return 'O documento ou registro não está mais disponível para esta empresa.';
  return attachmentErrors[error.code] || knownProviderMessage(error.code) || 'Não foi possível obter o documento. Tente novamente.';
}

export function downloadName(response, fallback) {
  const header = response.headers.get('Content-Disposition') || '';
  const encoded = /filename\*=UTF-8''([^;\s]+)/i.exec(header);
  const quoted = /filename="([^"]+)"/i.exec(header);
  let name = quoted?.[1] || fallback;
  if (encoded) {
    try { name = decodeURIComponent(encoded[1]); } catch { /* Use the regular filename. */ }
  }
  return name.replace(/[\\/<>:"|?*]/g, '_').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 180) || 'documento';
}

// The path belongs to a verified local record. Provider URLs never reach file actions.
export function gobAttachmentRow(file, { path, request, signal, onUnauthorized, message }) {
  async function download(action) {
    action.disabled = true;
    message.textContent = 'Preparando ' + file.name + '…';
    try {
      const response = await request(path + '/' + encodeURIComponent(file.id), { responseType: 'attachment', signal });
      const bytes = await response.blob();
      if (signal.aborted) return;
      const url = URL.createObjectURL(bytes);
      try {
        const link = element('a');
        link.href = url;
        link.download = downloadName(response, file.name);
        document.body.append(link);
        link.click();
        link.remove();
      } finally { setTimeout(() => URL.revokeObjectURL(url), 30000).unref?.(); }
      message.textContent = 'Download solicitado.';
    } catch (error) {
      if (!signal.aborted) {
        if (error.status === 401) onUnauthorized?.(error);
        message.textContent = attachmentMessage(error);
      }
    }
    finally { if (!signal.aborted) action.disabled = false; }
  }

  const row = element('li', 'gob-attachment');
  const label = element('div', 'gob-attachment-label');
  const extension = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toLowerCase();
  label.append(glyph('file-earmark-text'), element('strong', '', file.name));
  if (extension) label.append(element('small', '', extension.toUpperCase()));
  const actions = element('div', 'gob-attachment-actions');
  if (file.previewable === true || (file.previewable !== false && (!extension || previewExtensions.has(extension)))) {
    const label = !extension && file.previewable !== true ? 'Abrir' : 'Visualizar';
    const view = element('a', 'button button-quiet', label);
    view.href = '/v1/platform' + path + '/' + encodeURIComponent(file.id) + '?view=1';
    view.target = '_blank';
    view.rel = 'noopener noreferrer';
    view.setAttribute('aria-label', label + ' ' + file.name + ' em outra aba');
    actions.append(view);
  }
  const save = button('Baixar', () => download(save), 'button button-quiet');
  save.setAttribute('aria-label', 'Baixar ' + file.name);
  actions.append(save);
  row.append(label, actions);
  return row;
}

function recordAttachments(record, summary, context) {
  const { base, request, signal, onUnauthorized } = context;
  if (typeof record.id !== 'string' || !safeRecordId.test(record.id) || ['Account', 'Certificado'].includes(record.entity)) return null;
  const path = base + '/records/' + encodeURIComponent(record.id) + '/attachments';
  const section = element('section', 'gob-attachments');
  const header = element('div', 'gob-attachments-heading');
  header.append(element('h3', '', 'Documentos anexados'));
  const items = element('ul', 'gob-attachment-list');
  const message = element('p', 'gob-attachment-message');
  message.setAttribute('role', 'status');
  const count = element('span', 'gob-attachment-count');
  summary.append(count);
  section.append(header, items, message);

  function handleError(error) {
    if (signal.aborted) return;
    if (error.status === 401) onUnauthorized?.(error);
    message.textContent = attachmentMessage(error);
  }

  function display(files) {
    const list = attachmentList(files);
    count.hidden = !list.length;
    count.textContent = list.length ? list.length + (list.length === 1 ? ' anexo' : ' anexos') : '';
    items.replaceChildren();
    for (const file of list) {
      items.append(gobAttachmentRow(file, { path, request, signal, onUnauthorized, message }));
    }
    message.textContent = list.length ? '' : 'O GOB não informou anexos para este registro.';
  }

  const diagnostic = element('details', 'gob-file-diagnostic');
  section.append(diagnostic);
  let pending;
  const check = button('Consultar anexos', () => verify(signal, record.attachmentsChecked === true).catch(handleError));
  function verify(active, examine = false) {
    if (pending) return pending;
    check.disabled = true;
    message.textContent = 'Consultando os documentos deste registro…';
    pending = (async () => {
      const result = await request(path + (examine ? '?examinar=1' : ''), { signal: active });
      active.throwIfAborted();
      if (!Array.isArray(result?.attachments)) throw new Error();
      record.attachments = attachmentList(result.attachments);
      record.attachmentsChecked = result.partial !== true;
      record.attachmentFields = result.attachmentFields;
      update();
      context.onChecked();
    })().finally(() => {
      pending = null;
      if (!signal.aborted) check.disabled = false;
    });
    return pending;
  }
  context.register(record, active => verify(active).catch(error => {
    if (!signal.aborted) message.textContent = active.aborted ? 'Conferência interrompida.' : attachmentMessage(error);
    throw error;
  }));
  header.append(check);
  function update() {
    const files = attachmentList(record.attachments);
    const checked = record.attachmentsChecked === true;
    if (checked || files.length) display(files);
    else count.hidden = true;
    check.textContent = checked ? 'Examinar campos no GOB' : 'Consultar anexos';
    const hasFields = !files.length && Array.isArray(record.attachmentFields);
    check.hidden = (checked && Boolean(files.length)) || hasFields;
    diagnostic.hidden = !hasFields;
    diagnostic.replaceChildren();
    if (hasFields) {
      diagnostic.append(element('summary', '', 'Campos de arquivo conferidos na origem'));
      const info = element('ul');
      const kinds = ['texto', 'número', 'booleano', 'lista', 'objeto', 'nulo'];
      for (const field of record.attachmentFields) {
        if (typeof field?.field !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,99}$/.test(field.field) || sensitive.test(field.field)
          || !kinds.includes(field.type) || typeof field.populated !== 'boolean') continue;
        info.append(element('li', '', [field.field, field.type, field.populated ? 'preenchido' : 'vazio'].join(' · ')));
      }
      diagnostic.append(info.childElementCount ? info : element('p', '', 'O registro não informou campos de arquivo identificáveis.'));
    }
  }
  update();
  return section;
}

function recordCard(record, index, data, attachments) {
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
  const preview = element('div', 'gob-record-preview');
  for (const field of fields.filter(field => field !== titleField && field !== status).slice(0, 3)) {
    const fact = element('div');
    fact.append(element('span', '', field.label), element('strong', '', valueLabel(field.value)));
    preview.append(fact);
  }
  const details = element('dl', 'gob-record-fields');
  const company = record?.company || data?.company || {};
  const identity = element('p', 'gob-record-company');
  if (company.name) identity.append(element('strong', '', company.name));
  const link = record?.link || data?.link;
  const document = link?.document || company.document;
  if (document) identity.append(element('span', '', 'CNPJ / CPF · ' + documentLabel(document)));
  if (link?.verified === true) identity.append(element('small', '', 'Vínculo com a empresa confirmado'));
  else identity.append(element('small', '', 'Empresa selecionada nesta consulta'));
  for (const field of fields) {
    const pair = element('div');
    pair.append(element('dt', '', field.label), element('dd', '', valueLabel(field.value)));
    details.append(pair);
  }
  if (!fields.length) details.append(element('p', '', 'Este registro não possui campos disponíveis para exibição.'));
  summary.append(summaryHeading, identity, preview);
  card.append(summary, details);
  const files = recordAttachments(record, summaryHeading, attachments);
  if (files) card.append(files);
  summaryHeading.append(glyph('chevron-down'));
  return card;
}

export function mountGobFiscal(root, { key, panel = 'overview', request, onUnauthorized, onChangeCompany, onNavigate }) {
  let closed = false, controller, fileActions, currentRecords = [], currentData;
  let page = 1, scan, inspectedPage = false;
  const cards = new Map(), checks = new Map();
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
  const checkPage = button('Conferir anexos desta página', verifyPage);
  const cancel = button('Interromper conferência', () => scan?.abort());
  const progress = element('small', 'gob-search-note');
  progress.setAttribute('role', 'status');
  toolbar.append(checkPage, cancel, progress);
  toolbar.hidden = true;
  const result = element('p', 'gob-result');
  result.setAttribute('role', 'status');
  const list = element('div', 'gob-record-list');
  const navigation = pager(() => { page--; input.value = ''; load(); }, () => { page++; input.value = ''; load(); });
  const catalog = element('section', 'gob-catalog');
  catalog.hidden = true;
  workspace.append(header, meta, result, toolbar, list, navigation.element, catalog);
  root.replaceChildren(workspace);
  input.addEventListener('input', filterRecords);

  function showProgress(reason = '') {
    const records = [...checks.keys()];
    const remaining = records.filter(record => record.attachmentsChecked !== true).length;
    const withFiles = records.filter(record => attachmentList(record.attachments).length).length;
    const empty = records.filter(record => record.attachmentsChecked === true && !attachmentList(record.attachments).length).length;
    checkPage.hidden = !remaining;
    checkPage.disabled = Boolean(scan);
    cancel.hidden = !scan;
    progress.hidden = !remaining && !inspectedPage;
    progress.textContent = [reason, withFiles + ' com anexos', empty + ' sem anexos', remaining + ' a conferir'].filter(Boolean).join(' · ');
  }

  async function verifyPage() {
    if (scan) return;
    const active = scan = new AbortController();
    const signal = AbortSignal.any([active.signal, fileActions.signal]);
    inspectedPage = true;
    showProgress('Conferindo');
    let reason = '';
    try {
      for (const [record, verify] of checks) {
        if (signal.aborted) break;
        if (record.attachmentsChecked === true) continue;
        try { await verify(signal); }
        catch (error) {
          if (signal.aborted) break;
          reason = attachmentMessage(error);
          if (error.status === 401) onUnauthorized?.(error);
          if ([401, 403, 429, 503].includes(error.status)) break;
        }
      }
    } finally {
      if (scan === active) {
        scan = null;
        showProgress(active.signal.aborted ? 'Conferência interrompida' : reason || 'Conferência finalizada');
      }
    }
  }

  function renderRecords() {
    fileActions?.abort();
    fileActions = new AbortController();
    cards.clear(); checks.clear();
    const attachments = { base: '/fiscal/gob/companies/' + encodeURIComponent(key) + '/' + encodeURIComponent(id),
      request, signal: fileActions.signal, onUnauthorized, register: (record, check) => checks.set(record, check),
      onChecked() {
        showProgress(scan ? 'Conferindo' : '');
        if (input.value.trim()) filterRecords();
      },
    };
    currentRecords.forEach((record, index) => {
      cards.set(record, recordCard(record, (page - 1) * pageSize + index + 1, currentData, attachments));
    });
    showProgress();
    filterRecords();
  }

  function filterRecords() {
    const q = normalized(input.value.trim());
    const records = q ? currentRecords.filter(record => safeFields(record).some(field => normalized(field.label + ' ' + valueLabel(field.value)).includes(q))
      || attachmentList(record.attachments).some(file => normalized(file.name).includes(q))) : currentRecords;
    list.replaceChildren();
    if (!records.length) {
      list.append(feedback(q ? 'Nenhum resultado nesta página' : 'Nenhum registro retornado', q
        ? 'Tente outro termo ou consulte outra página.' : 'O GOB não retornou registros para esta consulta. Esse resultado não confirma a regularidade da empresa.'));
    } else for (const record of records) list.append(cards.get(record));
    const total = typeof currentData?.total === 'number' ? currentData.total : null;
    result.textContent = q ? `${number.format(records.length)} de ${number.format(currentRecords.length)} registros nesta página.`
      : total !== null ? `${number.format(total)} ${total === 1 ? 'registro disponível' : 'registros disponíveis'} nesta consulta.`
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
    controller?.abort(); fileActions?.abort(); scan?.abort();
    scan = null; inspectedPage = false;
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
      const observedAt = data.collectedAt || data.queriedAt;
      queried.textContent = data.status === 'success' && data.available !== false && observedAt
        ? (data.cached ? 'Coletado em ' : 'Consultado em ') + dateLabel(observedAt) : 'Consulta não concluída';
      if (data.status === 'success' && data.available !== false) {
        if (data.cached && data.complete === true) queried.textContent += ' · Coleta completa salva';
        else if (data.cached && data.complete === false) queried.textContent += ' · Coleta ainda parcial';
        else if (data.complete === false) queried.textContent += ' · Consulta ao vivo; coleta completa ainda não concluída';
        if (data.stale) queried.textContent += ' · Últimos dados preservados; atualização pendente';
      }
      header.querySelector('h2').textContent = data.panel?.label || panelLabel(panel);
      if (data.company?.name) header.querySelector('p').textContent = [data.company.name, documentLabel(data.company.document)].filter(Boolean).join(' · ');
      const status = data.configured === false ? 'not_configured' : data.status;
      if (data.available === false || (status && status !== 'success')) {
        result.textContent = '';
        list.append(feedback(stateTitles[status] || 'Consulta não disponível', status === 'not_configured' ? stateMessages.not_configured
          : data.message || stateMessages[status] || stateMessages.unavailable));
        return;
      }
      currentRecords = Array.isArray(data.records) ? data.records.slice(0, pageSize).map(record => ({ ...record })) : [];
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
  const onCollected = event => { if (!closed && event.detail?.key === key) void load(); };
  document.addEventListener?.('gob:collected', onCollected);
  void load();
  return () => {
    closed = true; controller?.abort(); fileActions?.abort(); scan?.abort(); scan = null; document.removeEventListener?.('gob:collected', onCollected); root.replaceChildren();
  };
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

const collectionStates = {
  idle: 'Aguardando a primeira coleta', queued: 'Coleta na fila', running: 'Coletando dados',
  waiting: 'Coleta em andamento', completed: 'Coleta concluída', partial: 'Coleta parcial',
  failed: 'Coleta não concluída', cancelled: 'Coleta automática desativada', not_configured: 'Integração aguardando configuração',
};
const inCollection = status => ['queued', 'running', 'waiting'].includes(status);
const collectionRevision = data => JSON.stringify([data?.lastCompletedAt || null, data?.lastAttemptAt || null,
  (Array.isArray(data?.sections) ? data.sections : []).map(section => [section.entity, section.collectedAt || null, section.complete, section.total])]);

export function gobScheduleLabel(schedule) {
  if (!schedule?.enabled) return 'Somente coleta manual';
  if (schedule.frequency === 'hourly') return 'A cada hora';
  if (schedule.frequency === '6h') return 'A cada 6 horas';
  if (schedule.frequency === '12h') return 'A cada 12 horas';
  return 'Diariamente às ' + (schedule.time || '06:00') + ' · Brasília';
}

export function mountGobCollectionStatus(root, { key, request, onUnauthorized, onUpdated }) {
  let disposed = false, active, timer, lastData, initialOpenChecked = false;
  const shell = element('section', 'gob-collection surface');
  shell.setAttribute('aria-label', 'Coleta automática do GOB');
  const header = element('header', 'gob-collection-heading');
  const copy = element('div');
  const state = element('span', 'gob-collection-state', 'Consultando coleta…');
  state.setAttribute('role', 'status');
  copy.append(element('h2', '', 'Coleta e vínculo com a empresa'), state);
  const actions = element('div', 'gob-collection-actions');
  const check = button('Verificar coleta', () => void load());
  const collect = button('Coletar agora', () => void queue('manual'));
  collect.hidden = true;
  actions.append(check, collect);
  header.append(copy, actions);
  const identity = element('p', 'gob-collection-company');
  const facts = element('dl', 'gob-collection-facts');
  const progress = element('div', 'gob-collection-progress');
  const progressNote = element('p');
  const bar = element('progress');
  bar.setAttribute('aria-label', 'Progresso das áreas da coleta');
  progress.append(progressNote, bar);
  progress.hidden = true;
  const message = element('p', 'gob-collection-note');
  const sections = element('details', 'gob-collection-sections');
  sections.append(element('summary', '', 'Conferir todas as áreas da coleta'));
  const sectionList = element('div', 'gob-collection-section-list');
  sections.append(sectionList);
  sections.hidden = true;
  shell.append(header, identity, facts, progress, message, sections);
  root.replaceChildren(shell);

  function pair(label, value) {
    const entry = element('div');
    entry.append(element('dt', '', label), element('dd', '', value));
    facts.append(entry);
  }

  function schedulePoll(data) {
    clearTimeout(timer);
    if (disposed || document.hidden === true || data?.configured === false) return;
    timer = setTimeout(() => void load(), inCollection(data?.status) ? 5000 : 30000);
    timer?.unref?.();
  }

  function render(data) {
    const status = data.configured === false ? 'not_configured' : data.status || 'idle';
    state.textContent = collectionStates[status] || 'Estado da coleta não confirmado';
    state.dataset.state = status;
    const company = data.company || {};
    const document = data.link?.document || company.document;
    identity.textContent = [company.name, document && 'CNPJ / CPF ' + documentLabel(document),
      data.link?.verified === true ? 'Vínculo GOB confirmado' : 'Vínculo GOB aguardando confirmação'].filter(Boolean).join(' · ');
    facts.replaceChildren();
    pair('Periodicidade', gobScheduleLabel(data.schedule));
    pair('Ao abrir a empresa', !data.schedule?.enabled ? 'Atualização automática desativada'
      : data.schedule.onOpen ? 'Atualiza quando os dados estiverem vencidos' : 'Segue a programação de coleta');
    pair('Última tentativa', data.lastAttemptAt ? dateLabel(data.lastAttemptAt) : 'Ainda não iniciada');
    pair('Última coleta concluída', data.lastCompletedAt ? dateLabel(data.lastCompletedAt) : 'Nenhuma coleta completa confirmada');
    pair('Próxima coleta', !data.schedule?.enabled ? 'Sob solicitação' : data.nextRunAt ? dateLabel(data.nextRunAt) : 'Aguardando programação');
    collect.hidden = data.canCollect !== true;
    collect.disabled = data.configured === false || inCollection(status);
    const total = Number(data.progress?.sectionsTotal);
    const completed = Number(data.progress?.sectionIndex);
    progress.hidden = !(Number.isFinite(total) && total > 0);
    if (!progress.hidden) {
      bar.max = total;
      bar.value = Number.isFinite(completed) ? Math.max(0, Math.min(total, completed)) : 0;
      const records = data.progress?.recordsCollected == null ? NaN : Number(data.progress.recordsCollected);
      progressNote.textContent = `${number.format(bar.value)} de ${number.format(total)} áreas percorridas`
        + (Number.isFinite(records) ? ` · ${number.format(records)} registros coletados` : '');
    }
    const entries = Array.isArray(data.sections) ? data.sections : [];
    sections.hidden = entries.length === 0;
    sectionList.replaceChildren();
    for (const entry of entries) {
      const row = element('article', 'gob-collection-section');
      const label = element('div');
      label.append(element('strong', '', entry.label || entry.entity || 'Área fiscal'),
        element('small', '', entry.collectedAt ? 'Última coleta · ' + dateLabel(entry.collectedAt) : 'Sem coleta completa confirmada'));
      const sectionError = entry.lastError || entry.errorCode;
      if (sectionError) label.append(element('small', '', knownProviderMessage(sectionError)
        || 'Não foi possível atualizar esta área nesta coleta. Consulte novamente mais tarde.'));
      const result = element('span', 'gob-collection-section-state');
      result.textContent = entry.complete === true ? (entry.total != null && Number.isFinite(Number(entry.total))
        ? `${number.format(Number(entry.total))} registros · última coleta completa` : 'Última coleta completa')
        + (entry.status === 'stale' || entry.lastError ? ' · atualização pendente' : '')
        : entry.status === 'running' ? 'Em coleta' : entry.status === 'failed' ? 'Atualização pendente'
          : entry.status === 'partial' ? 'Parcial' : 'Aguardando coleta';
      row.append(label, result);
      sectionList.append(row);
    }
    message.textContent = status === 'completed'
      ? 'Os registros de todas as áreas confirmadas estão salvos e vinculados ao documento desta empresa.'
      : status === 'partial' ? 'Algumas áreas ainda precisam de atualização. Os últimos dados completos de cada área foram preservados.'
        : status === 'failed' ? (knownProviderMessage(data.lastError || data.errorCode) || 'A última coleta não foi concluída.')
          + ' Os dados já confirmados permanecem disponíveis para consulta.'
          : inCollection(status) ? 'A coleta percorre todas as páginas disponíveis de cada área. Você pode continuar usando o sistema.'
            : status === 'not_configured' ? 'O acesso ao GOB precisa ser configurado pelo administrador.'
              : 'As consultas são vinculadas pelo documento completo. Nenhum resultado é associado apenas pelo nome da empresa.';
  }

  function accept(data) {
    if (disposed) return;
    const previous = lastData;
    lastData = data;
    render(data);
    if (previous && ['completed', 'partial'].includes(data.status)
      && (inCollection(previous.status) || collectionRevision(data) !== collectionRevision(previous))) {
      if (typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('gob:collected', { detail: { key, completedAt: data.lastCompletedAt || null } }));
      }
      onUpdated?.(data);
    }
    schedulePoll(data);
  }

  async function queue(reason) {
    if (disposed || !key) return;
    clearTimeout(timer);
    active?.abort();
    const controller = active = new AbortController();
    collect.disabled = check.disabled = true;
    try {
      const data = await request('/fiscal/gob/companies/' + encodeURIComponent(key) + '/collect', {
        method: 'POST', body: { reason }, signal: controller.signal,
      });
      if (disposed || controller.signal.aborted) return;
      accept(data);
    } catch (error) {
      if (disposed || controller.signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      message.textContent = error.status === 403 ? 'Seu acesso não permite iniciar esta coleta.'
        : providerMessages[error.code] || 'Não foi possível iniciar a coleta. Verifique o estado e tente novamente.';
      schedulePoll(lastData);
    } finally {
      if (!disposed && active === controller && !controller.signal.aborted) {
        check.disabled = false;
        collect.disabled = lastData?.configured === false || inCollection(lastData?.status);
      }
    }
  }

  async function load() {
    if (disposed || !key || document.hidden === true) return;
    clearTimeout(timer);
    active?.abort();
    const controller = active = new AbortController();
    check.disabled = true;
    try {
      const data = await request('/fiscal/gob/companies/' + encodeURIComponent(key) + '/collection', { signal: controller.signal });
      if (disposed || controller.signal.aborted) return;
      accept(data);
      if (!initialOpenChecked) {
        initialOpenChecked = true;
        const completedAt = Date.parse(data.lastCompletedAt || '');
        if (data.configured && data.schedule?.enabled && data.schedule.onOpen && !inCollection(data.status)
          && (!Number.isFinite(completedAt) || Date.now() - completedAt >= 3600000)) {
          void queue('open');
        }
      }
    } catch (error) {
      if (disposed || controller.signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      state.textContent = 'Estado da coleta indisponível';
      message.textContent = 'Não foi possível verificar a coleta. As outras consultas continuam disponíveis.';
      collect.hidden = lastData?.canCollect !== true;
      schedulePoll(lastData);
    } finally {
      if (!disposed && active === controller && !controller.signal.aborted) check.disabled = false;
    }
  }
  const onVisibility = () => {
    if (document.hidden === true) { clearTimeout(timer); active?.abort(); }
    else void load();
  };
  document.addEventListener?.('visibilitychange', onVisibility);
  void load();
  return () => {
    disposed = true; clearTimeout(timer); active?.abort();
    document.removeEventListener?.('visibilitychange', onVisibility);
    root.replaceChildren();
  };
}

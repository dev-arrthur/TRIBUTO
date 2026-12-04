import { fiscalPanel, fiscalCompanyUrl } from './fiscal-navigation.js';
import { mountGobCollectionStatus } from './gob-fiscal.js';

const models = [['NFE', 'NF-e', 'notas-nfe'], ['NFCE', 'NFC-e', 'notas-nfce'], ['CTE', 'CT-e', 'notas-cte'], ['NFSE', 'NFS-e', 'notas-nfse']];
const situationLabels = { regular: 'Regular', pending: 'Pendente', overdue: 'Em atraso', unknown: 'Sem confirmação' };
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const dateOnly = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' });
const numbers = new Intl.NumberFormat('pt-BR');
const groups = [
  ['Certidões e FGTS', 'Validade e situação dos registros na fonte.', [['cnd-federal', 'Federal'], ['cnd-estadual', 'Estadual'], ['cnd-trabalhista', 'Trabalhista'], ['cnd-fgts', 'FGTS']]],
  ['Parcelamentos', 'Acordos, parcelas e saldos informados pelo GOB.', [['parcelamento-simplificado', 'Simplificado'], ['parcelamento-pgfn', 'PGFN'], ['parcelamento-simples-nacional', 'Simples Nacional'], ['parcelamento-previdenciario', 'Previdenciário'], ['parcelamento-nao-previdenciario', 'Não Previdenciário'], ['parcelamento-mei', 'MEI']]],
  ['Situação Fiscal Federal', 'Avaliações fiscais e apontamentos disponíveis.', [['situacao-fiscal-federal', 'Situação Fiscal Federal']]],
  ['Simples Nacional', 'Limites, composição e demonstrativos disponíveis.', [['simples-sublimite', 'Sublimite'], ['simples-recalculo-das', 'Recálculo DAS'], ['simples-exclusao', 'Exclusão']]],
  ['Procurações e certificados', 'Vínculos e validade informados pelo GOB.', [['procuracao-ecac', 'Procuração e-CAC'], ['procuracao-spe', 'Procuração SPE'], ['certificados', 'Certificados']]],
  ['Declarações', 'Registros de obrigações e DCTFWeb da empresa.', [['obrigacoes', 'Todas as obrigações'], ['dctfweb-andamento', 'DCTFWeb em Andamento'], ['dctfweb-guia', 'Guia DCTFWeb'], ['federal-defis', 'DEFIS'], ['federal-ecd-sped', 'ECD SPED'], ['federal-ecf-sped', 'ECF SPED']]],
];
const providerFailures = {
  GOB_ACCESS_DENIED: 'O GOB recusou o acesso. Os dados ainda não puderam ser confirmados.',
  GOB_AUTH_FAILED: 'O acesso ao GOB precisa ser conferido pelo administrador.',
  GOB_SCOPE_UNVERIFIED: 'Não foi possível confirmar que os registros pertencem a esta empresa.',
  GOB_RATE_LIMITED: 'O GOB limitou temporariamente as consultas. Tente novamente mais tarde.',
  GOB_TIMEOUT: 'O GOB não respondeu dentro do prazo. Tente novamente.',
};

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label, action, className = 'button button-quiet') {
  const node = el('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function date(value, withTime = false) {
  if (!value) return 'Não informado';
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00-03:00' : value);
  return Number.isNaN(parsed.getTime()) ? 'Não informado' : (withTime ? dateTime : dateOnly).format(parsed);
}
function money(value) {
  if (value == null || !/^-?\d+$/.test(String(value))) return 'Não informado';
  const cents = BigInt(value), absolute = cents < 0n ? -cents : cents;
  return (cents < 0n ? '-R$ ' : 'R$ ') + (absolute / 100n).toLocaleString('pt-BR') + ',' + String(absolute % 100n).padStart(2, '0');
}
function documentLabel(value) {
  return String(value || '').replace(/^([A-Z\d]{2})([A-Z\d]{3})([A-Z\d]{3})([A-Z\d]{4})(\d{2})$/i, '$1.$2.$3/$4-$5')
    .replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
}

export function fiscal360Facts(snapshot, now = new Date()) {
  const sources = models.map(([source]) => snapshot.sources?.find(item => item.source === source));
  const observed = sources.filter(item => Number.isSafeInteger(item?.count) && item.count >= 0);
  const amounts = observed.map(item => item.amountCents);
  const amountCents = observed.length && amounts.every(value => /^-?\d+$/.test(String(value)))
    ? amounts.reduce((sum, value) => sum + BigInt(value), 0n).toString() : null;
  let certificate = { status: 'missing', label: 'Sem vínculo', detail: 'Nenhum certificado A1 vinculado no TRIBUTO.' };
  if (snapshot.certificate) {
    const expiry = snapshot.certificate.expiresAt;
    const expires = expiry ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(expiry) ? expiry + 'T23:59:59.999-03:00' : expiry).getTime() : NaN;
    const days = Math.ceil((expires - now.getTime()) / 86400000);
    certificate = !Number.isFinite(expires) ? { status: 'unknown', label: 'Vinculado', detail: 'Validade não informada.' }
      : days <= 0 ? { status: 'expired', label: 'Vencido', detail: 'Vencimento em ' + date(expiry) }
        : days <= 30 ? { status: 'expiring', label: 'Vence em breve', detail: 'Vencimento em ' + date(expiry) }
          : { status: 'linked', label: 'Vinculado', detail: 'Vencimento em ' + date(expiry) };
  }
  return { documents: { count: observed.length ? observed.reduce((sum, item) => sum + item.count, 0) : null,
    observedModels: observed.length, totalModels: models.length, amountCents }, certificate };
}

export function mountFiscal360(root, { key, snapshot: startingSnapshot, request, canReadWork, onNavigate, onUnauthorized, onSupplement, showGobDetails = true }) {
  let disposed = false, currentSnapshot = startingSnapshot, active;
  const lazyControllers = new Set();
  const workspace = el('section', null, 'f360');
  workspace.setAttribute('aria-label', 'Visão 360 da empresa');
  const intro = el('div', null, 'f360-intro');
  const copy = el('div');
  copy.append(el('p', 'Informações da empresa, documentos, atividades e fontes de consulta em um só lugar.'),
    el('small', 'Cada indicador informa sua origem. Dados ausentes permanecem sem confirmação.'));
  const refresh = button('Atualizar visão', () => void load(true));
  intro.append(copy, refresh);
  const local = el('div', null, 'f360-local');
  const collection = el('div', null, 'f360-collection');
  const activity = el('div', null, 'f360-activity-grid');
  const provider = el('section', null, 'f360-provider surface');
  const providerHead = el('header', null, 'f360-section-head');
  const providerCopy = el('div');
  providerCopy.append(el('h2', 'Consultas fiscais no GOB'), el('p', 'Consulte os registros de cada área sem sair da empresa.'));
  const providerStatus = el('span', 'Verificando integração…', 'f360-badge');
  providerHead.append(providerCopy, navigate('Documentos do GOB', 'documentos-gob', 'button button-quiet'), providerStatus);
  const providerMessage = el('p', null, 'f360-source-note');
  const account = el('div', null, 'f360-gob-account');
  const categoryGrid = el('div', null, 'f360-query-grid');
  provider.append(providerHead, providerMessage, account, categoryGrid);
  workspace.append(intro, collection, local, activity);
  if (showGobDetails) workspace.append(provider);
  root.replaceChildren(workspace);
  const closeCollection = mountGobCollectionStatus(collection, { key, request, onUnauthorized, onUpdated: () => void load(true) });

  function navigate(label, id, className = 'text-button') {
    const anchor = el('a', label, className);
    anchor.href = fiscalCompanyUrl(key, id);
    if (onNavigate) anchor.addEventListener('click', event => {
      if (event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); onNavigate(id);
    });
    return anchor;
  }
  function fact(label, value, note, tone) {
    const card = el('article', null, 'f360-stat');
    if (tone) card.dataset.state = tone;
    card.append(el('span', label), el('strong', value), el('small', note));
    return card;
  }
  function pair(list, label, value) {
    const group = el('div');
    group.append(el('dt', label), el('dd', value == null || value === '' ? 'Não informado' : value));
    list.append(group);
  }
  function renderLocal() {
    const snapshot = currentSnapshot, company = snapshot.company || {}, facts = fiscal360Facts(snapshot);
    const stats = el('div', null, 'f360-stat-grid');
    const regularity = snapshot.regularity || {};
    stats.append(fact('Situação fiscal observada', situationLabels[regularity.status] || 'Sem confirmação',
      regularity.lastCheckedAt ? 'Fontes locais · ' + date(regularity.lastCheckedAt, true) : 'Fontes locais ainda sem consulta confirmada.', regularity.status || 'unknown'),
      fact('Documentos no histórico', facts.documents.count == null ? '—' : numbers.format(facts.documents.count),
        `${facts.documents.observedModels} de ${facts.documents.totalModels} modelos com dados recebidos.`),
      fact('Valor dos documentos vigentes', facts.documents.amountCents == null ? '—' : money(facts.documents.amountCents), 'Soma dos documentos armazenados dos modelos com dados recebidos.'),
      fact('Certificado A1', facts.certificate.label, facts.certificate.detail, facts.certificate.status));
    const identity = el('section', null, 'f360-card surface');
    identity.append(el('h2', 'Dados da empresa'));
    const companyDetails = el('dl', null, 'f360-details');
    pair(companyDetails, 'Empresa', company.name);
    pair(companyDetails, { pj: 'CNPJ', pf: 'CPF', caepf: 'CAEPF' }[company.type] || 'Documento', documentLabel(company.document || company.cnpj));
    pair(companyDetails, 'Código', company.code);
    pair(companyDetails, 'Estado', company.state);
    pair(companyDetails, 'Tipo de cadastro', { pj: 'Pessoa jurídica', pf: 'Pessoa física', caepf: 'CAEPF' }[company.type]);
    pair(companyDetails, 'Situação do cadastro', company.active === false ? 'Inativo' : company.active === true ? 'Ativo' : 'Não informada');
    identity.append(companyDetails);
    const coverage = el('section', null, 'f360-card surface');
    coverage.append(el('h2', 'Cobertura das fontes locais'), el('p', 'A situação observada considera as fontes de certidões e pendências tributárias.'));
    for (const category of snapshot.categories || []) {
      const line = el('div', null, 'f360-coverage-row');
      const caption = el('div');
      caption.append(el('strong', category.category === 'cnds' ? 'Certidões' : 'Pendências tributárias'),
        el('small', category.available ? [category.source, date(category.collectedAt, true)].filter(Boolean).join(' · ') : 'Aguardando consulta da fonte'));
      line.append(caption, el('span', category.available && Number.isFinite(Number(category.count)) ? numbers.format(Number(category.count)) + ' registros' : 'Sem confirmação', 'f360-badge'));
      coverage.append(line);
    }
    if (!snapshot.categories?.length) coverage.append(el('p', 'Nenhuma fonte local de pendências foi confirmada.'));
    coverage.append(navigate('Abrir Situação Fiscal Federal', 'situacao-fiscal-federal'));
    const details = el('div', null, 'f360-detail-grid');
    details.append(identity, coverage);
    const documents = el('section', null, 'f360-card surface');
    documents.append(el('h2', 'Notas fiscais e documentos'), el('p', 'Modelos e valores recebidos pelas fontes do TRIBUTO.'));
    const modelGrid = el('div', null, 'f360-model-grid');
    for (const [source, label, panel] of models) {
      const item = snapshot.sources?.find(entry => entry.source === source);
      const available = Number.isSafeInteger(item?.count) && item.count >= 0;
      const card = el('article', null, 'f360-model');
      card.append(el('h3', label), el('strong', available ? numbers.format(item.count) : '—'),
        el('p', available ? 'Valor vigente · ' + money(item.amountCents) : 'Sem dados recebidos para este modelo.'),
        el('small', available && item.cancelledCount != null ? numbers.format(item.cancelledCount) + ' cancelados' : 'Cancelamentos sem confirmação'),
        el('small', item?.lastSeenAt ? 'Último recebimento · ' + date(item.lastSeenAt, true) : 'Sem recebimento confirmado'),
        navigate('Consultar ' + label, panel));
      modelGrid.append(card);
    }
    documents.append(modelGrid);
    local.replaceChildren(stats, details, documents);
  }

  async function loadWork(list, signal) {
    const card = el('section', null, 'f360-card surface');
    const heading = el('header', null, 'f360-section-head');
    const title = list === 'obrigacoes' ? 'Obrigações em aberto' : 'Entregas registradas';
    const count = el('strong', '—', 'f360-work-count');
    heading.append(el('h2', title), count);
    const note = el('p', 'Consultando os registros internos…');
    const rows = el('div', null, 'f360-work-list');
    card.append(heading, note, rows, navigate('Abrir ' + (list === 'obrigacoes' ? 'obrigações' : 'entregas'), list));
    activity.append(card);
    if (!canReadWork) { note.textContent = 'A consulta das atividades não está liberada para o seu acesso.'; return; }
    const cnpj = currentSnapshot.company?.cnpj;
    if (!/^\d{14}$/.test(cnpj || '')) { note.textContent = 'Atividades internas indisponíveis para este tipo de documento.'; return; }
    try {
      const query = new URLSearchParams({ module: 'fiscal', lista: list, companyCnpj: cnpj, page: 1 });
      const data = await request('/work-items?' + query, { signal });
      if (disposed || signal.aborted) return;
      const items = Array.isArray(data.items) ? data.items : [];
      if (items.some(item => item.companyCnpj !== cnpj)) throw new Error('Unverified company scope');
      count.textContent = numbers.format(items.length) + (data.hasMore ? '+' : '');
      note.textContent = data.hasMore ? 'Contagem parcial. Abra a lista para consultar os próximos registros.'
        : items.length ? 'Registros internos do TRIBUTO para esta empresa.' : 'Nenhum registro interno encontrado para esta empresa.';
      for (const item of items.slice(0, 3)) {
        const row = el('article', null, 'f360-work-row');
        row.append(el('strong', item.title || 'Atividade'), el('small', item.dueAt ? 'Prazo · ' + date(item.dueAt) : 'Sem prazo informado'),
          el('span', { open: 'Em aberto', in_progress: 'Em andamento', done: 'Entregue' }[item.status] || 'Situação não informada', 'f360-badge'));
        rows.append(row);
      }
    } catch (error) {
      if (disposed || signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      note.textContent = 'Não foi possível confirmar as atividades desta empresa.';
    }
  }

  function queryCard(label, description, options, catalog) {
    const card = el('section', null, 'f360-query-card');
    const heading = el('div');
    heading.append(el('h3', label), el('p', description));
    const select = el('select');
    select.setAttribute('aria-label', 'Consulta de ' + label);
    for (const [id, name] of options) { const option = el('option', name); option.value = id; select.append(option); }
    select.value = options[0]?.[0] || '';
    const info = el('p', 'Ainda não consultado.', 'f360-query-state');
    const results = el('div', null, 'f360-query-results');
    const actions = el('div', null, 'f360-query-actions');
    const open = el('a', 'Abrir consulta completa', 'text-button');
    const openAdditional = button('Abrir consulta completa', () => onSupplement?.(select.value), 'text-button');
    const requestButton = button('Consultar resumo', () => void consult());
    actions.append(requestButton, open, openAdditional);
    let pending;
    function updateSelection() {
      pending?.abort();
      results.replaceChildren();
      const selected = catalog.find(item => item.id === select.value);
      info.textContent = selected?.supported === false ? selected.reason || 'Esta consulta não está disponível no GOB.' : 'Ainda não consultado.';
      requestButton.disabled = selected?.supported === false;
      open.hidden = !fiscalPanel(select.value);
      openAdditional.hidden = Boolean(fiscalPanel(select.value)) || !onSupplement;
      if (fiscalPanel(select.value)) open.href = fiscalCompanyUrl(key, select.value);
      else open.removeAttribute('href');
    }
    select.addEventListener('change', updateSelection);
    open.addEventListener('click', event => {
      if (fiscalPanel(select.value)) return;
      event.preventDefault(); onSupplement?.(select.value);
    });
    async function consult() {
      pending?.abort();
      const query = pending = new AbortController();
      lazyControllers.add(query);
      requestButton.disabled = true;
      info.textContent = 'Consultando os registros desta empresa…';
      results.replaceChildren();
      try {
        const data = await request('/fiscal/gob/companies/' + encodeURIComponent(key) + '/' + encodeURIComponent(select.value) + '?page=1&limit=3', { signal: query.signal });
        if (disposed || query.signal.aborted) return;
        if (data.status !== 'success' || data.available === false) {
          info.textContent = data.status === 'not_configured' ? 'A integração ainda aguarda configuração.' : data.message || 'Os dados desta consulta ainda não estão disponíveis.';
          return;
        }
        const records = Array.isArray(data.records) ? data.records : [];
        info.textContent = records.length ? `${numbers.format(data.total)} registros disponíveis · prévia de ${records.length} · ${data.cached ? 'coleta' : 'consulta'} em ${date(data.collectedAt || data.queriedAt, true)}`
          : 'Nenhum registro retornado pela fonte. Isso não comprova regularidade fiscal.';
        if (data.stale) info.textContent += ' · Últimos dados preservados; atualização pendente.';
        for (const [index, record] of records.entries()) {
          const card = el('details', null, 'f360-record-card');
          const caption = el('summary');
          const company = data.company || currentSnapshot.company || {};
          caption.append(el('strong', 'Registro ' + (index + 1)),
            el('span', [company.name, documentLabel(data.link?.document || company.document || company.cnpj)].filter(Boolean).join(' · ')));
          const details = el('dl', null, 'f360-record');
          const fields = (Array.isArray(record.fields) ? record.fields : []).filter(field => !/senha|password|secret|token|private|base64|chave/i.test(field.label || ''));
          for (const field of fields) pair(details, field.label, typeof field.value === 'boolean' ? field.value ? 'Sim' : 'Não'
            : Array.isArray(field.value) ? field.value.join(' · ') : String(field.value ?? 'Não informado'));
          if (!fields.length) pair(details, 'Registro', 'Sem metadados disponíveis para exibição.');
          card.append(caption, details);
          results.append(card);
        }
      } catch (error) {
        if (disposed || query.signal.aborted) return;
        if (error.status === 401) onUnauthorized?.(error);
        info.textContent = providerFailures[error.code] || 'Não foi possível confirmar os dados desta consulta.';
      } finally {
        lazyControllers.delete(query);
        if (!disposed && pending === query && !query.signal.aborted) requestButton.disabled = false;
      }
    }
    card.append(heading, select, actions, info, results);
    updateSelection();
    return card;
  }

  function renderQueries(catalog) {
    for (const controller of lazyControllers) controller.abort();
    lazyControllers.clear();
    categoryGrid.replaceChildren();
    const grouped = new Set();
    for (const [label, description, options] of groups) {
      options.forEach(([id]) => grouped.add(id));
      categoryGrid.append(queryCard(label, description, options, catalog));
    }
    const extra = catalog.filter(item => item.supported && !grouped.has(item.id) && !['overview', 'clientes', 'carteira', 'entregas'].includes(item.id));
    if (extra.length) categoryGrid.append(queryCard('Outras consultas', 'Caixas postais, PER/DCOMP, e-Processo e detalhes complementares.', extra.map(item => [item.id, item.label]), catalog));
  }

  async function loadProvider(signal) {
    providerStatus.textContent = 'Verificando integração…';
    providerStatus.dataset.state = 'unknown';
    providerMessage.textContent = 'Aguardando confirmação da fonte.';
    account.replaceChildren();
    renderQueries([]);
    try {
      const status = await request('/fiscal/gob/status', { signal });
      if (disposed || signal.aborted) return;
      renderQueries(Array.isArray(status.catalog) ? status.catalog : []);
      if (!status.configured) {
        providerStatus.textContent = 'Aguardando configuração';
        providerMessage.textContent = 'Os dados locais continuam disponíveis. O acesso ao GOB precisa ser configurado pelo administrador.';
        return;
      }
      providerStatus.textContent = 'Confirmando conexão…';
      const data = await request('/fiscal/gob/companies/' + encodeURIComponent(key) + '/overview?page=1&limit=1', { signal });
      if (disposed || signal.aborted) return;
      if (data.status !== 'success' || data.available === false) {
        providerStatus.textContent = data.status === 'unmatched' ? 'Sem vínculo na fonte' : data.status === 'ambiguous' ? 'Vínculo em conferência' : 'Consulta não confirmada';
        providerMessage.textContent = data.message || 'Não foi possível confirmar o cadastro desta empresa no GOB.';
        return;
      }
      providerStatus.textContent = data.cached ? data.stale ? 'Atualização pendente' : 'Dados coletados disponíveis' : 'Conexão confirmada';
      providerStatus.dataset.state = 'confirmed';
      providerMessage.textContent = 'Cadastro localizado pelo documento completo · ' + (data.cached ? 'coletado em ' : 'consultado em ')
        + date(data.collectedAt || data.queriedAt, true) + '. As áreas abaixo mostram os registros vinculados a esta empresa.';
      const fields = data.records?.[0]?.fields || [];
      if (fields.length) {
        const details = el('details', null, 'f360-account-details');
        details.append(el('summary', 'Conferir cadastro na fonte GOB'));
        const listing = el('dl', null, 'f360-details');
        for (const field of fields.filter(item => !/senha|password|token|secret|base64|chave/i.test(item.label || ''))) pair(listing, field.label, String(field.value ?? 'Não informado'));
        details.append(listing);
        account.append(details);
      }
    } catch (error) {
      if (disposed || signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      providerStatus.textContent = 'Consulta não confirmada';
      providerMessage.textContent = providerFailures[error.code] || 'Não foi possível confirmar o acesso ao GOB. Os dados locais continuam disponíveis.';
    }
  }

  async function load(refreshSnapshot = false) {
    active?.abort();
    for (const controller of lazyControllers) controller.abort();
    lazyControllers.clear();
    const current = active = new AbortController();
    refresh.disabled = true;
    try {
      if (refreshSnapshot) {
        const snapshot = await request('/fiscal/companies/' + encodeURIComponent(key) + '/summary', { signal: current.signal });
        if (disposed || current.signal.aborted) return;
        currentSnapshot = snapshot;
      }
      renderLocal();
      activity.replaceChildren();
      await Promise.allSettled([loadWork('obrigacoes', current.signal), loadWork('entregas', current.signal), ...(showGobDetails ? [loadProvider(current.signal)] : [])]);
    } catch (error) {
      if (disposed || current.signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      providerStatus.textContent = 'Atualização não concluída';
      providerStatus.dataset.state = 'unknown';
      providerMessage.textContent = 'Não foi possível atualizar a visão geral. Os últimos dados exibidos foram preservados.';
    } finally { if (!disposed && active === current && !current.signal.aborted) refresh.disabled = false; }
  }
  void load();
  return () => {
    disposed = true; active?.abort(); closeCollection();
    for (const controller of lazyControllers) controller.abort();
    lazyControllers.clear(); root.replaceChildren();
  };
}

const leaf = (id, label, icon = 'file-earmark') => ({ id, label, icon });
const group = (id, label, icon, children) => ({ id, label, icon, children });

const navigation = [
  leaf('overview', 'Painel Tributário', 'grid'),
  leaf('obrigacoes', 'Obrigações', 'list-task'),
  leaf('entregas', 'Entregas', 'check2'),
  leaf('carteira', 'Minha Carteira', 'briefcase'),
  { label: 'Painel Tributário', heading: true, divider: true },
  leaf('clientes', 'Clientes', 'people'),
  leaf('documentos-gob', 'Documentos do GOB', 'folder2-open'),
  group('fiscal-obrigacoes', 'Obrigações', 'list-task', [
    group('fiscal-obrigacoes-federal', 'Federal', 'buildings', [
      leaf('federal-dctfweb', 'DCTFWEB'),
      leaf('federal-defis', 'DEFIS'),
      leaf('federal-dmed', 'DMED'),
      leaf('federal-ecd-sped', 'ECD SPED'),
      leaf('federal-ecf-sped', 'ECF SPED'),
      leaf('federal-efd-contribuicoes', 'EFD CONTRIBUIÇÕES'),
      leaf('federal-esocial', 'ESOCIAL'),
      leaf('federal-pgdas', 'PGDAS'),
      leaf('federal-reinf-r2099', 'REINF (R-2099)'),
      leaf('federal-reinf-r4099', 'REINF (R-4099)'),
    ]),
    group('fiscal-obrigacoes-estadual', 'Estadual', 'buildings', [
      leaf('estadual-dapi-mg', 'DAPI/MG'),
      leaf('estadual-destda-mg', 'DESTDA/MG'),
      leaf('estadual-destda-sp', 'DESTDA/SP'),
      leaf('estadual-dime-sc', 'DIME/SC'),
      leaf('estadual-efd-icms-ipi', 'EFD ICMS IPI'),
      leaf('estadual-gia-sp', 'GIA/SP'),
    ]),
  ]),
  group('fiscal-dctfweb', 'DCTFWeb', 'receipt', [
    leaf('dctfweb-andamento', 'DCTFWeb em Andamento'),
    leaf('dctfweb-guia', 'Guia DCTFWeb'),
  ]),
  leaf('situacao-fiscal-federal', 'Situação Fiscal Federal', 'journal-text'),
  group('fiscal-cnds', 'CNDs', 'check2', [
    leaf('cnd-federal', 'Federal'),
    leaf('cnd-estadual', 'Estadual'),
    leaf('cnd-trabalhista', 'Trabalhista'),
    leaf('cnd-fgts', 'FGTS'),
  ]),
  group('fiscal-parcelamentos', 'Parcelamentos Federais', 'receipt', [
    leaf('parcelamento-simplificado', 'Simplificado'),
    leaf('parcelamento-pgfn', 'PGFN'),
    leaf('parcelamento-simples-nacional', 'Simples Nacional'),
    leaf('parcelamento-mei', 'MEI'),
    leaf('parcelamento-previdenciario', 'Previdenciário'),
    leaf('parcelamento-nao-previdenciario', 'Não Previdenciário'),
  ]),
  group('fiscal-simples', 'Simples Nacional', 'calculator', [
    leaf('simples-sublimite', 'Sublimite'),
    leaf('simples-exclusao', 'Exclusão'),
    leaf('simples-recalculo-das', 'Recálculo DAS'),
  ]),
  { label: 'Fiscalização', heading: true, divider: true },
  group('fiscal-notas', 'Notas Fiscais', 'receipt', [
    leaf('notas-nfe', 'NF-e'),
    leaf('notas-nfce', 'NFC-e'),
    leaf('notas-cte', 'CT-e'),
    leaf('notas-nfse', 'NFS-e'),
  ]),
  { label: 'Cadastro', heading: true, divider: true },
  leaf('certificados', 'Certificados', 'shield-lock'),
  leaf('credenciais', 'Credenciais', 'key'),
  group('fiscal-procuracoes', 'Procurações', 'person-badge', [
    leaf('procuracao-ecac', 'e-CAC'),
    leaf('procuracao-spe', 'SPE'),
  ]),
];

function collectPanels(items, path = [], section = 'Painel Tributário') {
  const result = [];
  for (const item of items) {
    if (item.heading) section = item.label;
    else if (item.children) result.push(...collectPanels(item.children, [...path, item.label], section));
    else result.push(Object.freeze({ ...item, path: Object.freeze([...path]), section }));
  }
  return result;
}

const companyNavigation = [
  { label: 'NAVEGAÇÃO', heading: true },
  leaf('overview', 'Visão Geral', 'grid'),
  leaf('obrigacoes', 'Obrigações', 'list-task'),
  leaf('processos', 'Processos', 'diagram-3'),
  leaf('solicitacoes', 'Solicitações', 'inbox'),
  { label: 'TRIBUTÁRIO', heading: true, divider: true },
  group('fiscal-notas', 'Notas Fiscais', 'receipt', [
    leaf('notas-nfe', 'NF-e'),
    leaf('notas-cte', 'CT-e'),
    leaf('notas-nfce', 'NFC-e'),
    leaf('notas-nfse', 'NFS-e'),
  ]),
  group('integracoes-gob', 'Integrações/GOB', 'plug', navigation.filter(item =>
    ['clientes', 'documentos-gob', 'fiscal-obrigacoes', 'fiscal-dctfweb', 'situacao-fiscal-federal',
      'fiscal-cnds', 'fiscal-parcelamentos', 'fiscal-simples'].includes(item.id))),
  { label: 'CADASTRO', heading: true, divider: true },
  leaf('certificados', 'Certificado', 'shield-lock'),
  leaf('credenciais', 'Credenciais', 'key'),
  leaf('procuracoes', 'Procurações', 'person-badge'),
  leaf('configuracoes', 'Configurações', 'gear'),
];

// Legacy destinations remain routable so bookmarks and overview shortcuts keep
// their company context after the company sidebar is reorganized.
export const fiscalPanels = Object.freeze([...new Map([
  ...collectPanels(navigation), ...collectPanels(companyNavigation),
].map(panel => [panel.id, panel])).values()]);
const panelsById = new Map(fiscalPanels.map(panel => [panel.id, panel]));

export function fiscalPanel(id) {
  return panelsById.get(id);
}

export function fiscalNavigation({ activities = true, company = false, canConfigure = false } = {}) {
  return (company ? companyNavigation : navigation).filter(item =>
    (activities || !['obrigacoes', 'entregas', 'processos', 'solicitacoes'].includes(item.id))
    && (item.id !== 'configuracoes' || canConfigure));
}

const companyTabPanels = Object.freeze({
  resumo: 'overview', documentos: 'overview', pendencias: 'situacao-fiscal-federal', acesso: 'certificados',
  nfe: 'notas-nfe', nfce: 'notas-nfce', cte: 'notas-cte', nfse: 'notas-nfse',
});
const invoiceTabs = Object.freeze({ 'notas-nfe': 'nfe', 'notas-nfce': 'nfce', 'notas-cte': 'cte', 'notas-nfse': 'nfse' });

export function fiscalCompanyPanel(tab = 'resumo') {
  if (Object.hasOwn(companyTabPanels, tab)) return companyTabPanels[tab];
  const id = tab.startsWith('painel-') ? tab.slice(7) : null;
  return fiscalPanel(id) ? id : undefined;
}

export function fiscalCompanyTab(panelId) {
  if (!fiscalPanel(panelId)) return undefined;
  if (panelId === 'overview') return 'resumo';
  return invoiceTabs[panelId] || 'painel-' + panelId;
}

function validNoteKey(panel, value) {
  return Object.hasOwn(invoiceTabs, panel) && (panel === 'notas-nfse'
    ? /^(?:\d{50}|QNFSE_[a-f\d]{64})$/ : /^\d{44}$/).test(value || '');
}

export function fiscalCompanyUrl(key, panelId, noteKey) {
  if (!companyKey.test(String(key)) || !fiscalPanel(panelId)) return undefined;
  const path = companyPath + encodeURIComponent(key) + (panelId === 'overview' ? '' : '/' + panelId);
  return validNoteKey(panelId, noteKey) ? path + '?nota=' + encodeURIComponent(noteKey) : path;
}

const companyPath = '/setor/fiscal/empresas/';
const companyKey = /^(?:[a-z\d]{11,14}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;

// Keep a single canonical path for each fiscal menu destination. The local
// document search also has its own page, including the original period filter.
export function fiscalCompanyTabUrl(key, tab = 'resumo', period, area, noteKey) {
  const panel = fiscalCompanyPanel(tab);
  if (!companyKey.test(String(key)) || !panel) return undefined;
  const path = tab === 'documentos' ? companyPath + encodeURIComponent(key) + '/documentos' : fiscalCompanyUrl(key, panel);
  const query = new URLSearchParams();
  if (period) { query.set('from', period.from); query.set('to', period.to); }
  if (area) query.set('aba', area);
  if (validNoteKey(panel, noteKey)) query.set('nota', noteKey);
  return path + (query.size ? '?' + query : '');
}

export function fiscalCompanyRoute(pathname, search = '') {
  const [path, inlineSearch = '', ...extraQueries] = String(pathname).split('?');
  if (extraQueries.length || (inlineSearch && search) || !path.startsWith(companyPath)) return null;
  const pieces = path.slice(companyPath.length).replace(/\/$/, '').split('/');
  if (pieces.length > 2 || !companyKey.test(pieces[0])) return null;
  const [key, slug = 'overview'] = pieces;
  const panel = slug === 'documentos' ? 'overview' : fiscalPanel(slug)?.id;
  if (!panel) return null;
  const tab = slug === 'documentos' ? slug : fiscalCompanyTab(panel);
  const query = new URLSearchParams(search || inlineSearch);
  if ([...query.keys()].some(name => !['from', 'to', 'aba', 'nota'].includes(name) || query.getAll(name).length !== 1)) return null;
  const area = query.get('aba');
  if (area && !['setor', 'whatsapp'].includes(area)) return null;
  if (query.has('aba') && !area) return null;
  const route = { view: 'client-fiscal', key, step: 'modulos', module: 'fiscal', tab, panel };
  if (area) route.area = area;
  if (query.has('nota')) {
    const value = query.get('nota');
    if (!validNoteKey(panel, value)) return null;
    route.noteKey = value;
  }
  if (query.has('from') || query.has('to')) {
    const from = query.get('from'), to = query.get('to');
    if (!(slug === 'documentos' || Object.hasOwn(invoiceTabs, panel)) ||
      ![from, to].every(value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) || from > to) return null;
    route.period = { from, to };
  }
  return route;
}

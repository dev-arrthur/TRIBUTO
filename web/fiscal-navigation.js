const leaf = (id, label, icon = 'file-earmark') => ({ id, label, icon });
const group = (id, label, icon, children) => ({ id, label, icon, children });

const navigation = [
  leaf('overview', 'Painel Tributário', 'grid'),
  leaf('obrigacoes', 'Obrigações', 'list-task'),
  leaf('entregas', 'Entregas', 'check2'),
  leaf('carteira', 'Minha Carteira', 'briefcase'),
  { label: 'Painel Tributário', heading: true, divider: true },
  leaf('clientes', 'Clientes', 'people'),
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

export const fiscalPanels = Object.freeze(collectPanels(navigation));
const panelsById = new Map(fiscalPanels.map(panel => [panel.id, panel]));

export function fiscalPanel(id) {
  return panelsById.get(id);
}

export function fiscalNavigation({ activities = true } = {}) {
  return navigation.filter(item => activities || !['obrigacoes', 'entregas'].includes(item.id));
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

export function fiscalCompanyUrl(key, panelId) {
  const tab = fiscalCompanyTab(panelId);
  if (!tab) return undefined;
  return '/home#client-' + encodeURIComponent(key) + '/modulos/fiscal' + (tab === 'resumo' ? '' : '/' + tab);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { fiscalNavigation, fiscalPanels, fiscalPanel, fiscalCompanyPanel, fiscalCompanyTab, fiscalCompanyUrl } from '../web/fiscal-navigation.js';

function hierarchy(items) {
  return items.map(item => item.heading ? { heading: item.label, divider: item.divider }
    : item.children ? { [item.label]: hierarchy(item.children) } : item.label);
}

function leaves(items) {
  return items.flatMap(item => item.children ? leaves(item.children) : item.heading ? [] : [item]);
}

test('o Fiscal mantém a ordem solicitada e distingue o quadro de obrigações dos menus Federal e Estadual', () => {
  assert.deepEqual(hierarchy(fiscalNavigation()), [
    'Painel Tributário', 'Obrigações', 'Entregas', 'Minha Carteira',
    { heading: 'Painel Tributário', divider: true }, 'Clientes', 'Documentos do GOB',
    { 'Obrigações': [
      { Federal: ['DCTFWEB', 'DEFIS', 'DMED', 'ECD SPED', 'ECF SPED', 'EFD CONTRIBUIÇÕES', 'ESOCIAL', 'PGDAS', 'REINF (R-2099)', 'REINF (R-4099)'] },
      { Estadual: ['DAPI/MG', 'DESTDA/MG', 'DESTDA/SP', 'DIME/SC', 'EFD ICMS IPI', 'GIA/SP'] },
    ] },
    { DCTFWeb: ['DCTFWeb em Andamento', 'Guia DCTFWeb'] }, 'Situação Fiscal Federal',
    { CNDs: ['Federal', 'Estadual', 'Trabalhista', 'FGTS'] },
    { 'Parcelamentos Federais': ['Simplificado', 'PGFN', 'Simples Nacional', 'MEI', 'Previdenciário', 'Não Previdenciário'] },
    { 'Simples Nacional': ['Sublimite', 'Exclusão', 'Recálculo DAS'] },
    { heading: 'Fiscalização', divider: true },
    { 'Notas Fiscais': ['NF-e', 'NFC-e', 'CT-e', 'NFS-e'] },
    { heading: 'Cadastro', divider: true }, 'Certificados', 'Credenciais',
    { 'Procurações': ['e-CAC', 'SPE'] },
  ]);
});

test('cada destino tem um identificador único e os grupos não abrem painéis vazios', () => {
  const tree = fiscalNavigation();
  const companyTree = fiscalNavigation({company: true, canConfigure: true});
  const destinations = leaves(tree);
  const ids = destinations.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(new Set(fiscalPanels.map(item => item.id)), new Set([...ids, ...leaves(companyTree).map(item => item.id)]));

  function check(items) {
    for (const item of items) {
      if (item.heading) continue;
      assert.match(item.id, /^[a-z][a-z0-9-]*$/);
      if (item.children) {
        assert.equal(fiscalPanel(item.id), undefined);
        check(item.children);
      } else {
        const panel = fiscalPanel(item.id);
        assert.equal(panel?.id, item.id);
        assert.ok(Array.isArray(panel.path));
      }
    }
  }
  check(tree);
  check(companyTree);
  assert.equal(fiscalPanel('inexistente'), undefined);
});

test('sem consulta de atividades, o menu preserva os destinos fiscais e oculta os quadros de obrigações e entregas', () => {
  const restricted = leaves(fiscalNavigation({ activities: false })).map(item => item.id);
  const allowed = leaves(fiscalNavigation({ activities: true })).map(item => item.id);
  assert.ok(!restricted.includes('obrigacoes'));
  assert.ok(!restricted.includes('entregas'));
  assert.deepEqual(restricted, allowed.filter(id => !['obrigacoes', 'entregas'].includes(id)));
  assert.ok(restricted.includes('overview'));
  assert.ok(restricted.includes('carteira'));
});

test('cada item do menu preserva a empresa ao gerar e ler sua rota fiscal', () => {
  const key = '11222333000181';
  for (const panel of fiscalPanels) {
    const tab = fiscalCompanyTab(panel.id);
    assert.equal(fiscalCompanyPanel(tab), panel.id);
    const url = fiscalCompanyUrl(key, panel.id);
    assert.ok(url.startsWith('/setor/fiscal/empresas/' + key));
    assert.ok(!url.includes('#'));
    assert.ok(!url.includes('?painel='));
  }
  assert.equal(fiscalCompanyUrl(key, 'overview'), '/setor/fiscal/empresas/' + key);
  assert.equal(fiscalCompanyUrl(key, 'notas-nfe'), '/setor/fiscal/empresas/' + key + '/notas-nfe');
  assert.equal(fiscalCompanyUrl(key, 'federal-defis'), '/setor/fiscal/empresas/' + key + '/federal-defis');
  assert.equal(fiscalCompanyPanel('acesso'), 'certificados');
  assert.equal(fiscalCompanyPanel('pendencias'), 'situacao-fiscal-federal');
  assert.equal(fiscalCompanyPanel('documentos'), 'overview');
  assert.equal(fiscalCompanyPanel('painel-fiscal-notas'), undefined);
  assert.equal(fiscalCompanyUrl(key, 'inexistente'), undefined);
});


test('a empresa organiza a navegação, notas e GOB antes do cadastro e restringe Configurações', () => {
  const company = fiscalNavigation({ company: true, canConfigure: true });
  assert.deepEqual(company.map(item => item.heading ? item.label : item.id), [
    'NAVEGAÇÃO', 'overview', 'obrigacoes', 'processos', 'solicitacoes',
    'TRIBUTÁRIO', 'fiscal-notas', 'integracoes-gob', 'CADASTRO', 'certificados',
    'credenciais', 'procuracoes', 'configuracoes',
  ]);
  assert.deepEqual(company.find(item => item.id === 'fiscal-notas').children.map(item => item.label), ['NF-e', 'CT-e', 'NFC-e', 'NFS-e']);
  assert.deepEqual(company.find(item => item.id === 'integracoes-gob').children.map(item => item.label), [
    'Clientes', 'Documentos do GOB', 'Obrigações', 'DCTFWeb', 'Situação Fiscal Federal',
    'CNDs', 'Parcelamentos Federais', 'Simples Nacional',
  ]);
  assert.equal(company.find(item => item.id === 'overview').label, 'Visão Geral');
  assert.equal(company.find(item => item.id === 'certificados').label, 'Certificado');
  assert.ok(!fiscalNavigation({company:true}).some(item => item.id === 'configuracoes'));
  assert.ok(!fiscalNavigation({company:true, canConfigure:false}).some(item => item.id === 'configuracoes'));
  const restricted = leaves(fiscalNavigation({company:true, activities:false})).map(item => item.id);
  for (const id of ['obrigacoes', 'processos', 'solicitacoes', 'configuracoes']) assert.ok(!restricted.includes(id));
  assert.ok(restricted.includes('federal-defis'));
  assert.ok(restricted.includes('notas-nfe'));
});

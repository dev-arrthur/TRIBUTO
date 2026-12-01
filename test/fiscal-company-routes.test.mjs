import test from 'node:test';
import assert from 'node:assert/strict';
import { companyRoute, clientUrl } from '../web/company-consultations.js';
import { fiscalPanels, fiscalCompanyPanel, fiscalCompanyTab, fiscalCompanyTabUrl, fiscalCompanyUrl, fiscalCompanyRoute } from '../web/fiscal-navigation.js';

const companyKeys = ['11222333000181', '12ABC345000167', 'c694f747-2c95-403c-8c38-109a12d23886'];
const routeFor = (key, tab = '') => `client-${key}/modulos/fiscal${tab ? '/' + tab : ''}`;

test('todos os destinos do menu Fiscal permanecem na mesma empresa ao abrir o link', () => {
  for (const key of companyKeys) {
    for (const panel of fiscalPanels) {
      const path = fiscalCompanyUrl(key, panel.id);
      const parsed = companyRoute(path);
      assert.equal(parsed?.view, 'client-fiscal');
      assert.equal(parsed.key, key);
      assert.equal(parsed.step, 'modulos');
      assert.equal(parsed.module, 'fiscal');
      assert.equal(parsed.tab, fiscalCompanyTab(panel.id));
      assert.equal(parsed.panel, panel.id);
      assert.deepEqual(fiscalCompanyRoute(path), parsed);
      assert.equal(fiscalCompanyPanel(parsed.tab), panel.id);
    }
    const paths = fiscalPanels.map(panel => fiscalCompanyUrl(key, panel.id));
    assert.equal(new Set(paths).size, paths.length);
    assert.ok(paths.every(path => path.startsWith('/setor/fiscal/empresas/' + key) && !path.includes('#')));
  }
});

test('links gerados para o módulo Fiscal usam páginas próprias e os demais módulos preservam seus endereços', () => {
  const key = companyKeys[0];
  for (const [module, panel] of [['fiscal', 'overview'], ['fiscal/nfe', 'notas-nfe'],
    ['fiscal/acesso', 'certificados'], ['fiscal/pendencias', 'situacao-fiscal-federal'],
    ['fiscal/painel-federal-defis', 'federal-defis']]) {
    assert.equal(clientUrl(key, 'modulos', module), fiscalCompanyUrl(key, panel));
  }
  assert.equal(clientUrl(key, 'modulos', 'fiscal/documentos'), '/setor/fiscal/empresas/' + key + '/documentos');
  assert.equal(clientUrl(key), '/home#client-' + key);
  assert.equal(clientUrl(key, 'modulos', 'cnds'), '/home#client-' + key + '/modulos/cnds');
});

test('páginas específicas preservam filtros de competência nas notas e a área de comunicação da empresa', () => {
  const key = companyKeys[0];
  const period = '?from=2026-01&to=2026-09';
  for (const panel of ['notas-nfe', 'notas-nfce', 'notas-cte', 'notas-nfse']) {
    const path = fiscalCompanyUrl(key, panel);
    assert.deepEqual(fiscalCompanyRoute(path, period)?.period, { from: '2026-01', to: '2026-09' });
    assert.deepEqual(companyRoute(path + period)?.period, { from: '2026-01', to: '2026-09' });
  }
  assert.deepEqual(fiscalCompanyRoute('/setor/fiscal/empresas/' + key + '/documentos', period)?.period,
    { from: '2026-01', to: '2026-09' });
  for (const panel of ['overview', 'federal-defis', 'certificados']) {
    assert.equal(fiscalCompanyRoute(fiscalCompanyUrl(key, panel), period), null);
    assert.equal(fiscalCompanyRoute(fiscalCompanyUrl(key, panel), '?aba=whatsapp')?.key, key);
    assert.equal(fiscalCompanyRoute(fiscalCompanyUrl(key, panel), '?aba=setor')?.key, key);
  }
});

test('páginas fiscais rejeitam grupos, empresas inválidas, segmentos adicionais e filtros estranhos', () => {
  const base = '/setor/fiscal/empresas/' + companyKeys[0];
  for (const path of [base + '/inexistente', base + '/fiscal-obrigacoes', base + '/notas-nfe/extra',
    base + '/%2foutra', base + '/%2e%2e', '/setor/fiscal/empresas/not-a-company',
    '/setor/fiscal/empresas/' + companyKeys[0] + '%2Fextra/notas-nfe']) {
    assert.equal(fiscalCompanyRoute(path), null);
    assert.equal(companyRoute(path), null);
  }
  for (const query of ['?empresa=outra', '?painel=federal-defis', '?aba=outro', '?aba=setor&aba=whatsapp',
    '?from=2026-09&to=2026-01', '?from=2026-13&to=2027-01', '?from=2026-01',
    '?from=2026-01&from=2026-02&to=2026-09']) {
    assert.equal(fiscalCompanyRoute(base + '/notas-nfe', query), null);
  }
});

test('links fiscais anteriores preservam abas e competência apenas nas consultas de documentos', () => {
  const key = companyKeys[0];
  for (const tab of ['resumo', 'documentos', 'pendencias', 'acesso', 'nfe', 'nfce', 'cte', 'nfse']) {
    assert.equal(companyRoute(routeFor(key, tab))?.tab, tab);
  }
  assert.equal(companyRoute(routeFor(key))?.tab, 'resumo');
  const filter = '?from=2026-01&to=2026-09';
  for (const tab of ['documentos', 'nfe', 'nfce', 'cte', 'nfse']) {
    assert.deepEqual(companyRoute(routeFor(key, tab) + filter)?.period, { from: '2026-01', to: '2026-09' });
  }
  for (const tab of ['resumo', 'pendencias', 'acesso', 'painel-federal-defis', 'painel-notas-nfe']) {
    assert.equal(companyRoute(routeFor(key, tab) + filter), null);
  }
  for (const query of [
    '?from=2026-09&to=2026-01', '?from=2026-13&to=2027-01', '?from=2026-01',
    '?from=2026-01&to=2026-09&empresa=outra', '?from=2026-01&from=2026-02&to=2026-09',
    '?from=2026-01&to=2026-09?painel=outro',
  ]) assert.equal(companyRoute(routeFor(key, 'nfse') + query), null);
});

test('grupos e painéis inválidos não abrem consultas fiscais de empresa', () => {
  const key = companyKeys[0];
  for (const tab of [
    'painel-inexistente', 'painel-fiscal-obrigacoes', 'painel-fiscal-obrigacoes-federal',
    'painel-fiscal-notas', 'painel-fiscal-procuracoes', 'painel-__proto__', 'federal-defis',
    'painel-federal-defis/extra', '../outra',
  ]) assert.equal(companyRoute(routeFor(key, tab)), null);
  for (const invalid of ['123', '11222333000181/extra', 'not-a-company']) {
    assert.equal(companyRoute(routeFor(invalid, 'painel-federal-defis')), null);
  }
});

test('a referência da nota acompanha a navegação e só é aceita para o modelo correspondente', () => {
  const key = companyKeys[0];
  for (const [tab, note] of [['nfe', '1'.repeat(44)], ['nfce', '2'.repeat(44)], ['cte', '3'.repeat(44)],
    ['nfse', '4'.repeat(50)], ['nfse', 'QNFSE_' + 'b'.repeat(64)]]) {
    const target = fiscalCompanyTabUrl(key, tab, undefined, undefined, note);
    const parsed = companyRoute(target);
    assert.equal(parsed.noteKey, note);
    assert.equal(fiscalCompanyTabUrl(parsed.key, parsed.tab, parsed.period, parsed.area, parsed.noteKey), target);
  }
  for (const [panel, query] of [['notas-cte', '?nota=' + '1'.repeat(50)], ['notas-nfe', '?nota=numero'],
    ['notas-nfse', '?nota=' + '2'.repeat(44)], ['certificados', '?nota=' + '1'.repeat(44)],
    ['notas-nfe', '?nota=' + '1'.repeat(44) + '&nota=' + '2'.repeat(44)]]) {
    assert.equal(fiscalCompanyRoute(fiscalCompanyUrl(key, panel), query), null);
  }
});

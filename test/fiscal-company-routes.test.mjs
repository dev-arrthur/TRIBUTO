import test from 'node:test';
import assert from 'node:assert/strict';
import { companyRoute } from '../web/company-consultations.js';
import { fiscalPanels, fiscalCompanyPanel, fiscalCompanyTab, fiscalCompanyUrl } from '../web/fiscal-navigation.js';

const companyKeys = ['11222333000181', '12ABC345000167', 'c694f747-2c95-403c-8c38-109a12d23886'];
const fragment = url => new URL(url, 'https://tributo.example').hash.slice(1);
const routeFor = (key, tab = '') => `client-${key}/modulos/fiscal${tab ? '/' + tab : ''}`;

test('todos os destinos do menu Fiscal permanecem na mesma empresa ao abrir o link', () => {
  for (const key of companyKeys) {
    for (const panel of fiscalPanels) {
      const parsed = companyRoute(fragment(fiscalCompanyUrl(key, panel.id)));
      assert.deepEqual(parsed, {
        view: 'client-fiscal', key, step: 'modulos', module: 'fiscal', tab: fiscalCompanyTab(panel.id),
      });
      assert.equal(fiscalCompanyPanel(parsed.tab), panel.id);
    }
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

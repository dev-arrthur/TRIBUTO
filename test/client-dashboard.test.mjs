import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeClientDashboard } from '../web/client-dashboard.js';

test('resumo do cliente é calculado apenas sobre registros autorizados carregados', () => {
  const today = '2026-12-07';
  const loaded = {
    guias: { items: [
      { id: 'g1', status: 'aberto', dueDate: '2026-12-07', title: 'Hoje' },
      { id: 'g2', status: 'aberto', dueDate: '2026-12-14', title: 'Próxima semana' },
      { id: 'g3', status: 'aberto', dueDate: '2026-12-05', title: 'Atrasada' },
      { id: 'g4', status: 'pago', dueDate: '2026-12-08', title: 'Quitada' },
      { id: 'g5', status: 'aberto', dueDate: null, title: 'Sem data' },
    ] },
    documentos: { items: [{ id: 'd1' }, { id: 'd2' }] },
    financeiro: { items: [{ id: 'f1' }] },
  };
  const summary = summarizeClientDashboard(loaded, today);
  assert.equal(summary.openGuides, 4);
  assert.equal(summary.upcoming, 2);
  assert.equal(summary.documents, 2);
  assert.equal(summary.financial, 1);
  assert.deepEqual(summary.deadlines.map(item => item.id), ['g3', 'g1', 'g2']);
});

test('módulos não concedidos exibem indicadores indisponíveis e não números fictícios', () => {
  const summary = summarizeClientDashboard({ documentos: { items: [] } }, '2026-12-07');
  assert.equal(summary.openGuides, null);
  assert.equal(summary.upcoming, null);
  assert.equal(summary.financial, null);
  assert.equal(summary.documents, 0);
  assert.deepEqual(summary.deadlines, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeClientDashboard } from '../web/client-dashboard.js';

test('dashboard mostra cobranças em aberto e vencimentos sem incluir pagamentos quitados', () => {
  const today = '2026-12-07';
  const loaded = {
    financeiro: { items: [
      { id:'b1',status:'aberto',dueDate:'2026-12-07',title:'Boleto hoje',amountCents:12500 },
      { id:'b2',status:'aberto',dueDate:'2026-12-14',title:'Semana',amountCents:8900 },
      { id:'b3',status:'aberto',dueDate:'2026-12-05',title:'Vencido',amountCents:2100 },
      { id:'b4',status:'pago',dueDate:'2026-12-08',title:'Quitado' },
      { id:'b5',status:'aberto',dueDate:null,title:'Sem vencimento' },
    ] },
    guias: { items: [
      {id:'g1',status:'aberto'}, {id:'g2',status:'pago'}, {id:'g3',status:'aberto'},
    ] },
    documentos: { items: [{id:'d1'}, {id:'d2'}] },
  };
  const summary = summarizeClientDashboard(loaded, today);
  assert.equal(summary.billsToPay, 4);
  assert.equal(summary.dueSoon, 2);
  assert.equal(summary.documents, 2);
  assert.equal(summary.openGuides, 2);
  assert.deepEqual(summary.bills.map(item => item.id), ['b3', 'b1', 'b2']);
  assert.deepEqual(summary.recentDocuments.map(item => item.id), ['d1','d2']);
});

test('serviços não habilitados exibem dados indisponíveis, não zeros artificiais', () => {
  const summary = summarizeClientDashboard({ documentos: { items: [] } }, '2026-12-07');
  assert.equal(summary.billsToPay, null);
  assert.equal(summary.dueSoon, null);
  assert.equal(summary.openGuides, null);
  assert.equal(summary.documents, 0);
  assert.deepEqual(summary.bills, []);
});

test('cobranças não são confundidas com notas fiscais, nem com guias tributárias', () => {
  const summary = summarizeClientDashboard({
    financeiro: { items: [{id:'f1',status:'pago'}, {id:'f2',status:'aberto'}] },
    guias: { items: [{id:'g1',status:'aberto'},{id:'g2',status:'aberto'}] },
  }, '2026-12-07');
  assert.equal(summary.billsToPay, 1);
  assert.equal(summary.openGuides, 2);
  assert.equal(summary.dueSoon, 0);
});

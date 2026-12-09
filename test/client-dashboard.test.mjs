import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeClientDashboard, clientDueStatus, clientHomePayments, clientHomeRequests } from '../web/client-dashboard.js';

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


test('a prévia prioriza vencimentos reais e mantém hoje sem classificá-lo como atraso', () => {
  const today = '2026-12-09';
  assert.equal(clientDueStatus('2026-12-09',today).tone,'today');
  assert.equal(clientDueStatus('2026-12-08',today).tone,'overdue');
  assert.equal(clientDueStatus('2026-12-10',today).label,'Amanhã');
  assert.equal(clientDueStatus('2026-02-30',today).label,'Sem data');
  const items = [
    {id:'sem-data',status:'aberto'},
    {id:'amanha',status:'aberto',dueDate:'2026-12-10'},
    {id:'pago',status:'pago',dueDate:'2026-12-01'},
    {id:'hoje',status:'aberto',dueDate:'2026-12-09'},
    {id:'cancelado',status:'cancelado',dueDate:'2026-12-01'},
    {id:'atrasado',status:'aberto',dueDate:'2026-12-08'},
  ];
  assert.deepEqual(clientHomePayments({items},today).map(item=>item.id),['atrasado','hoje','amanha','sem-data']);
  assert.equal(items[0].id,'sem-data','A ordenação da prévia não altera a lista original.');
});

test('pedidos que exigem envio ou correção precedem os que já estão em conferência', () => {
  const items = [
    {id:'analise',status:'em-analise'},
    {id:'recebido',status:'recebido'},
    {id:'concluido',status:'concluido'},
    {id:'aprovacao',status:'aguardando-aprovacao'},
    {id:'novo',status:'pendente',dueDate:'2026-12-20'},
    {id:'urgente',status:'pendente',dueDate:'2026-12-10'},
    {id:'correcao',status:'correcao-solicitada'},
  ];
  assert.deepEqual(clientHomeRequests({items}).slice(0,3).map(item=>item.id),['correcao','urgente','novo']);
  assert.equal(clientHomeRequests({items}).some(item=>item.id==='concluido'),false);
  assert.equal(items[0].id,'analise');
});

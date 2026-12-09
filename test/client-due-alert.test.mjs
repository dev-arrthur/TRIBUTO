import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { summarizeDeadlines, todayForBrazil } from '../web/client-due-alert.js';

const today='2026-12-07';
test('alerta só é exibido quando cobrança/guia liberada está atrasada ou vence em até 7 dias',()=>{
  const records={
    financeiro:{items:[
      {status:'aberto',dueDate:'2026-12-05'},
      {status:'aberto',dueDate:'2026-12-07'},
      {status:'pago',dueDate:'2026-12-04'},
      {status:'aberto',dueDate:'2026-12-20'},
      {status:'aberto',dueDate:null},
    ]},
    guias:{items:[
      {status:'aberto',dueDate:'2026-12-14'},
      {status:'cancelado',dueDate:'2026-12-04'},
    ]},
  };
  assert.deepEqual(summarizeDeadlines(records,today,['financeiro','guias']),
    {overdue:1,upcoming:2,total:3,firstModule:'financeiro'});
  assert.deepEqual(summarizeDeadlines(records,today,['guias']),
    {overdue:0,upcoming:1,total:1,firstModule:'guias'});
  assert.deepEqual(summarizeDeadlines(records,today,[]),
    {overdue:0,upcoming:0,total:0,firstModule:null});
  assert.deepEqual(summarizeDeadlines({financeiro:{items:[{status:'pago',dueDate:'2026-12-05'}]}},today,['financeiro']),
    {overdue:0,upcoming:0,total:0,firstModule:null});
  assert.deepEqual(summarizeDeadlines(records,'bad',['financeiro']),
    {overdue:0,upcoming:0,total:0,firstModule:null});
});
test('o alerta usa o calendário brasileiro, inclusive nas trocas de data UTC',()=>{
  assert.equal(todayForBrazil(new Date('2026-12-08T01:10:00Z')),'2026-12-07');
  assert.equal(todayForBrazil(new Date('2026-12-08T03:01:00Z')),'2026-12-08');
});
test('home mantém alerta de vencimentos antes do conteúdo e stories após as pendências, sem KPIs',async()=>{
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-portal.css',import.meta.url),'utf8');
  const js=await readFile(new URL('../web/client-feed-ui.js',import.meta.url),'utf8');
  assert.ok(html.indexOf('id="clientDeadlineAlert"')>html.indexOf('class="client-portal-header"'));
  assert.ok(html.indexOf('id="clientDeadlineAlert"')<html.indexOf('id="clientWorkspace"'));
  assert.ok(html.indexOf('id="atualizacoes"')>html.indexOf('id="clientHomeFollow"'));
  assert.doesNotMatch(html,/id="clientStatBills"|id="clientStatDocuments"|client-home-metrics/);
  assert.match(html,/id="clientFeedGuides"/);
  assert.match(html,/id="clientFeedRequests"/);
  assert.match(css,/\.client-deadline-alert \{[\s\S]*?position:sticky;/);
  assert.match(css,/\.client-deadline-alert\[hidden\] \{display:none!important;\}/);
  assert.match(js,/const today = todayForBrazil\(\)/);
  assert.match(js,/renderClientDeadlineAlert\(\{ loaded, allowed: grants, today \}\)/);
});
test('editor de Marketing e scripts do portal não aceitam execução de conteúdo HTML arbitrário',async()=>{
  const marketing=await readFile(new URL('../web/marketing-stories.js',import.meta.url),'utf8');
  const portal=await readFile(new URL('../web/client-stories.js',import.meta.url),'utf8');
  const header=await readFile(new URL('../src/api/static.mjs',import.meta.url),'utf8');
  assert.match(marketing,/document\.createElement/);
  assert.match(portal,/document\.createElement/);
  assert.doesNotMatch(marketing+portal,/\.innerHTML\s*=|document\.write\(|\beval\(|new Function\(/);
  assert.match(header,/script-src-attr 'none'/);
  assert.match(header,/object-src 'none'/);
  assert.match(header,/form-action 'self'/);
});

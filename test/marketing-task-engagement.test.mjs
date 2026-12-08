import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MARKETING_POST_METRICS } from '../web/marketing-task-detail.js';
import { marketingTaskPreviewIds, MARKETING_BOARD_PREVIEW_LIMIT } from '../web/marketing-tasks.js';

const labels = [
  ['views','Visualizações'],
  ['likes','Curtidas'],
  ['postComments','Comentários'],
  ['shares','Compartilhamentos'],
  ['saves','Salvamentos'],
  ['profileVisits','Visitas ao perfil'],
  ['reposts','Reposts'],
];

test('sete indicadores da publicação têm identificadores estáveis e acessíveis', () => {
  assert.deepEqual(MARKETING_POST_METRICS.map(({name,label})=>[name,label]),labels);
  assert.equal(new Set(MARKETING_POST_METRICS.map(metric=>metric.name)).size,7);
  assert.ok(MARKETING_POST_METRICS.every(metric=>typeof metric.icon==='string'&&metric.icon));
});

test('quadro exibe até 12 tarefas inicialmente e preserva itens além do limite',()=>{
  assert.equal(MARKETING_BOARD_PREVIEW_LIMIT,12);
  const all=Array.from({length:17},(_,i)=>({
    id:'marketing-'+i,
    priority:i===16?'urgent':'normal',
    dueAt:'2026-12-20',
    updatedAt:new Date(2026,11,1,i).toISOString(),
    status:i%2?'in_progress':'open',
  }));
  const before=JSON.stringify(all);
  const ids=marketingTaskPreviewIds(all);
  assert.equal(ids.size,12);
  assert.ok(ids.has('marketing-16'),'a tarefa urgente deve aparecer no resumo');
  assert.ok(!ids.has('marketing-0'),'tarefas excedentes ficam acessíveis ao expandir');
  assert.equal(JSON.stringify(all),before,'a ordenação não modifica as tarefas originais');
  assert.equal(marketingTaskPreviewIds(all.slice(0,11)).size,11);
  assert.equal(marketingTaskPreviewIds([]).size,0);
});

test('colunas independentes conservam doze itens em andamento e doze a fazer', () => {
  const groups = [
    ...Array.from({length:16},(_,i)=>({id:'open-'+i,status:'open',priority:'normal',dueAt:'2026-12-20'})),
    ...Array.from({length:21},(_,i)=>({id:'progress-'+i,status:'in_progress',priority:'normal',dueAt:'2026-12-21'})),
  ];
  const aFazer=marketingTaskPreviewIds(groups.filter(item=>item.status==='open'));
  const andamento=marketingTaskPreviewIds(groups.filter(item=>item.status==='in_progress'));
  assert.equal(aFazer.size,12);
  assert.equal(andamento.size,12);
  assert.equal(new Set([...aFazer,...andamento]).size,24);
});

test('o wizard usa sete campos numéricos, preserva alcance legado e permite mostrar todas',async()=>{
  const web=await readFile(new URL('../web/marketing-tasks.js',import.meta.url),'utf8');
  const detail=await readFile(new URL('../web/marketing-task-detail.js',import.meta.url),'utf8');
  const backend=await readFile(new URL('../src/platform/routes.mjs',import.meta.url),'utf8');
  const store=await readFile(new URL('../src/platform/mysql-store.mjs',import.meta.url),'utf8');
  for(const [name] of labels){
    assert.ok(backend.includes(name+":"),'A API deve validar '+name);
    assert.ok(store.includes("'"+name+"'"),'O MySQL deve guardar '+name);
  }
  assert.match(web,/MARKETING_POST_METRICS\.map/);
  assert.match(web,/aria-describedby="marketingPostMetricsHelp"/);
  assert.match(web,/min="0" max="999999999" step="1"/);
  assert.match(web,/Metas de alcance anteriores \(opcional\)/);
  assert.match(web,/const expandedColumns = new Set\(\)/);
  assert.match(web,/entries\.slice\(0, MARKETING_BOARD_PREVIEW_LIMIT\)/);
  assert.match(web,/toggle\.addEventListener\('click',\(\)=>void toggleColumn\(status\)\)/);
  assert.match(web,/Mostrar todas as tarefas/);
  assert.match(web,/expandedColumns\.has\(status\)/);
  assert.match(web,/expandedColumns\.add\(status\)/);
  assert.match(web,/expandedColumns\.delete\(status\)/);
  assert.match(web,/await load\(page \+ 1\)/);
  assert.match(detail,/Resultados da publicação/);
  assert.match(detail,/value === undefined \|\| value === null/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHeartbeat } from '../src/api/validation.mjs';
import { AgentMonitorStore, createAgentMonitorRouter, presenceStats, readMonitorEvents } from '../src/integrations/agent-monitor.mjs';

const agentId='agent-a', cnpj='11111111111111', other='22222222222222';
const day = new Date('2026-12-01T12:00:00.000Z'), time = delta => new Date(day.getTime()+delta);
const assignment = { companyCnpj:cnpj,source:'NFE' };
const event = { id:'event-123', ...assignment, provider:'desktop',status:'success',observedAt:day.toISOString(),batchId:'questor_a1',documents:0 };
const agent = { id:agentId,assignments:[assignment] };

test('Monitor mantém compatibilidade com heartbeats anteriores e valida metadados de consultas reais', () => {
  const old = { hostname:'SERVIDOR',version:'0.3',queuedBatches:1 };
  assert.deepEqual(validateHeartbeat(old),old);
  assert.equal(validateHeartbeat({...old,processUptimeSeconds:0}).processUptimeSeconds,0);
  assert.throws(()=>validateHeartbeat({...old,processUptimeSeconds:-1}), {status:400});
  for (const fields of [{ token:'segredo' },{ observedAt:time(360_000).toISOString() },{ documents:-1 },{ source:'other' },
    { code:'informe o token' },{ status:'error' },{source:'ZEN_EMPRESA',provider:'desktop'}, {source:'NFE',provider:'zen',batchId:null}]) {
    assert.throws(()=>readMonitorEvents({events:[{...event,...fields}]},day),{status:400});
  }
  const zen={...event, batchId:undefined, source:'ZEN_EMPRESA',provider:'zen',code:'ZEN_COMPANY_VERIFIED'};
  assert.equal(readMonitorEvents({events:[zen]},day)[0].code,'ZEN_COMPANY_VERIFIED');
});

test('Disponibilidade usa a interseção entre período e intervalos confirmados e inclui desconexões', () => {
  const spans=[{first_seen:time(0),valid_until:time(120_000)},{first_seen:time(180_000),valid_until:time(240_000)}];
  assert.deepEqual(presenceStats(spans,time(0),time(-3600_000).getTime(),time(300_000).getTime()),
    {onlineSeconds:180,observedSeconds:300,uptimePercent:60});
  assert.deepEqual(presenceStats(spans,time(0),time(150_000).getTime(),time(210_000).getTime()),
    {onlineSeconds:30,observedSeconds:60,uptimePercent:50});
  assert.equal(presenceStats([],null,0,10).uptimePercent,null);
});

test('Heartbeats mantêm uma janela contínua, iniciam outra após queda e respeitam revogação', async () => {
  const spans=[]; let clock=day, active=1;
  const platform={transaction:fn=>fn({execute:async (sql,p)=>{
    if(sql.startsWith('SELECT active'))return [[{active}]];
    if(sql.startsWith('INSERT INTO agents_health'))return [{}];
    if(sql.startsWith('SELECT first_seen'))return [spans.slice(-1)];
    if(sql.startsWith('INSERT INTO platform_agent_presence'))spans.push({first_seen:p[1],valid_until:p[2],seconds:p[3]});
    else if(sql.startsWith('UPDATE platform_agent_presence')) Object.assign(spans.at(-1),{valid_until:p[0],seconds:p[1]});
    else assert.fail(sql);
    return [{}];
  }})};
  const store=new AgentMonitorStore(platform,{clock:()=>clock});
  const beat=seconds=>store.heartbeat(agentId,{hostname:'server',version:'1',queuedBatches:0,processUptimeSeconds:seconds});
  await beat(5); clock=time(20_000); await beat(25);
  assert.equal(spans.length,1);assert.equal(spans[0].valid_until.getTime(),time(80_000).getTime());
  clock=time(150_000);await beat(2);assert.equal(spans.length,2);assert.equal(spans[1].seconds,2);
  active=0;await assert.rejects(beat(10),{status:401});
});

test('Fila de telemetria admite nova entrega idêntica, rejeita alteração e revalida escopo dentro da transação', async () => {
  const events=new Map();let live=[assignment],active=1;
  const platform={transaction:fn=>fn({execute:async(sql,p)=>{
    if(sql.startsWith('SELECT a.active'))return [[{active,profile:'desktop',assignments:live}]];
    if(sql.startsWith('SELECT digest'))return [[events.get(p[1])].filter(Boolean)];
    const id=p[1];
    if(events.has(id))throw Object.assign(Error(),{code:'ER_DUP_ENTRY'});
    events.set(id,{digest:p.at(-1)});return [{}];
  }})};
  const store=new AgentMonitorStore(platform,{clock:()=>day}),write=e=>store.recordEvents(agent,{events:[e]});
  assert.equal(await write(event),1);assert.equal(await write(event),1);assert.equal(events.size,1);
  await assert.rejects(write({...event,documents:3}),{status:409});
  await assert.rejects(write({...event,companyCnpj:other}),{status:403});
  live=[];await assert.rejects(write(event),{status:403});
  active=0;await assert.rejects(write(event),{status:401});
});

test('Histórico filtra a carteira atual e o CNPJ histórico, com paginação e permissão de Tecnologia', async () => {
  const queries=[];
  const platform={
    rows:async (sql,data=[])=>{
      if(sql.includes('FROM platform_agents a LEFT JOIN'))return [
        {id:agentId,name:'Qa',active:1,assignments:[assignment]},
        {id:'blocked',name:'Outro',active:1,assignments:[{...assignment,companyCnpj:other}]}];
      queries.push([sql,data]);return [];
    },
    one:async(sql,data)=>{queries.push([sql,data]);return {n:0};},
  };
  const store=new AgentMonitorStore(platform,{clock:()=>day});
  const user={active:true,role:'member',moduleGrants:{tecnologia:'view'},companyCnpjs:[cnpj]};
  const args={history:true,days:7,page:2,limit:30};
  await assert.rejects(store.get(user,{...args,agentId:'blocked'}),{status:404});
  const records=await store.get(user,args);assert.equal(records.total,0);
  for(const [sql,p] of queries){
    assert.equal(sql.match(/company_cnpj IN \(\?\)/g).length,4);
    assert.equal(p.filter(v=>v===cnpj).length,4);
    assert.equal(p.includes(other),false);
    assert.match(sql,/NOT EXISTS .*platform_agent_query_events/s);
  }
  assert.deepEqual(queries.find(([sql])=>sql.includes('OFFSET'))[1].slice(-2),[30,30]);
  const route='/technology/agents/monitor', router=createAgentMonitorRouter(store);
  const request=user=>router({req:{url:route,method:'GET'},user,route,send:()=>{}});
  await assert.rejects(request({...user,moduleGrants:{rh:'manage'}}),{status:403});
  await assert.rejects(request({...user,moduleGrants:{tecnologia:{level:'manage',blockedActions:['agentRead']}}}),{status:403});
});

test('Todo o histórico aceita eventos antigos e revogados, sem incluí-los nas métricas da frota', async () => {
  const sqls = [];
  const platform = {
    rows: async (sql, p = []) => {
      if (sql.includes('FROM platform_agents a LEFT JOIN')) return [
        {id: 'current-agent',name:'Atual',active:1,assignments:[]},
        {id: 'revoked-agent',name:'Removido',active:0,assignments:[]},
      ];
      sqls.push([sql,p]);
      return [];
    },
    one:async (sql,p) => { sqls.push([sql,p]); return {n:0}; },
  };
  const store = new AgentMonitorStore(platform, {clock:()=>day});
  const user = {active:true,role:'admin',hiddenCompanyCnpjs:[other],moduleGrants:{}};
  const router = createAgentMonitorRouter(store);
  const route = '/technology/agents/monitor';
  const get = suffix => router({route:(route+suffix).split('?')[0],req:{method:'GET',url:route+suffix},user,send(){}});
  await get('?days=7');
  assert.ok(sqls.every(([,p])=>!p.includes('revoked-agent')));
  sqls.length=0;
  await get('/history?days=all');
  assert.ok(sqls.every(([sql,p])=>!p.some(v=>v instanceof Date) && p.includes('revoked-agent') && sql.match(/company_cnpj NOT IN/g).length===4));
  await assert.rejects(get('?days=all'), {status:400});
});

test('o evento de cadastro identifica a instalação ZEN e preserva eventos das duas gerações', async () => {
  const retained = [];
  const linked = {...assignment,source:'ZEN_EMPRESA'};
  let profile = 'zen_legacy';
  const platform = { transaction:work => work({execute:async (sql,args) => {
    if (sql.startsWith('SELECT a.active')) return [[{active:1,profile,assignments:[linked]}]];
    assert.match(sql,/INSERT INTO platform_agent_query_events/);
    retained.push(args[4]); return [{}];
  }}) };
  const store = new AgentMonitorStore(platform,{clock:()=>day});
  for (profile of ['zen_legacy','zen']) {
    const identity = { ...agent, installationProfile:profile };
    const verified = {...event,...linked,batchId:null,code:'ZEN_COMPANY_VERIFIED',provider:profile,documents:1};
    assert.equal(await store.recordEvents(identity,{events:[verified]}),1);
    const other = profile === 'zen' ? 'zen_legacy' : 'zen';
    for (const wrong of [other,'desktop']) {
      await assert.rejects(store.recordEvents({...identity,installationProfile:wrong},{events:[verified]}),{status:403});
    }
    await assert.rejects(store.recordEvents(agent,{events:[verified]}),{status:403});
    await assert.rejects(store.recordEvents(identity,{events:[{...verified,provider:other}]}),{status:403});
    await assert.rejects(store.recordEvents(identity,{events:[{...verified,companyCnpj:'00000000000000'}]}),{status:403});
    assert.throws(()=>readMonitorEvents({events:[{...verified,batchId:'anexo123'}]},day),{status:400});
  }
  assert.deepEqual(retained,['zen_legacy','zen']);
});

test('migração amplia somente o campo do provedor de instalações existentes', async () => {
  let size = 8;
  const migrations = [];
  const pool = { query: async sql => {
    if (sql.startsWith('ALTER')) { migrations.push(sql); size = 16; }
  }, execute: async sql => sql.startsWith('SELECT CHARACTER_MAXIMUM_LENGTH') ? [[{capacity:size}]] : [{}] };
  const store = new AgentMonitorStore({pool});
  await store.initialize();
  await store.initialize();
  assert.equal(migrations.length,1);
  assert.match(migrations[0],/ALTER TABLE platform_agent_query_events MODIFY provider VARCHAR\(16\) CHARACTER SET ascii COLLATE ascii_bin NOT NULL/);
});

test('telemetria fiscal do ZEN antigo exige vínculo do modelo e conserva a identidade do lote para conciliação', async () => {
  const fiscal = {...event,provider:'zen_legacy'};
  const values = [];
  const live = {active:1,profile:'zen_legacy',assignments:[{companyCnpj:cnpj,source:'ZEN_EMPRESA'}]};
  const store = new AgentMonitorStore({transaction:fn => fn({execute:async (sql,args) => {
    if (sql.startsWith('SELECT a.active')) return [[live]];
    assert.match(sql,/INSERT INTO platform_agent_query_events/); values.push(args); return [{}];
  }})}, {clock:()=>day});
  const identity = {...agent,installationProfile:'zen_legacy'};
  const save = (actor,e) => store.recordEvents(actor,{events:[e]});
  await assert.rejects(save(identity,fiscal),{status:403});
  live.assignments.push(assignment);
  assert.equal(await save(identity,fiscal),1);
  assert.deepEqual([values[0][3],values[0][4],values[0][10]],['NFE','zen_legacy',event.batchId]);
  await assert.rejects(save({...identity,installationProfile:'desktop'},fiscal),{status:403});
  await assert.rejects(save(identity,{...fiscal,provider:'zen'}),{status:400});
  await assert.rejects(save(identity,{...fiscal,source:'ZEN_EMPRESA'}),{status:400});
});

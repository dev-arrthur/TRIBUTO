import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuestorPlatformRouter } from '../src/integrations/questor-routes.mjs';
import { zenReadiness, requestZenSync } from '../src/integrations/questor-zen-control.mjs';

const cnpj = '11222333000181', other = '11222333000262';
const now = new Date('2026-12-01T14:00:00Z');
const client = {id:'company',document:cnpj,cnpj,active:true,notesProvider:'questor',invoiceSchedule:{period:'day',time:'06:00'},
  consumerSchedule:{period:'disabled',time:null},serviceInvoiceSchedule:{period:'night',time:'19:00'}};
const member = {_id:'me',active:true,role:'member',moduleGrants:{fiscal:'edit'},companyCnpjs:[cnpj]};

class Storage {
  rows = [];
  errors = {};
  request = null;
  sequence = 0;
  records = [];
  company = {...client};
  time = now;
  clock = () => this.time;
  current = async () => this.company;
  platform = {transaction: fn => fn(this), insertAudit: async (...args) => { this.records.push(args.slice(1)); }};
  async execute(sql, params) {
    assert.equal((sql.match(/\?/g) || []).length, params.length);
    if (sql.startsWith('SELECT 1 AS denied')) return [[]];
    if (sql.startsWith('SELECT a.id,a.assignments')) return [params[0] === 'desktop' ? this.desktopRows || [] : this.rows];
    if (sql.startsWith('SELECT r.company_cnpj')) return [this.request ? [{...this.request,pages: this.sequence - this.request.prior_sequence,finished: Number(Boolean(this.finished))}] : []];
    if (sql.startsWith('SELECT sequence_number')) return [[{ sequence_number:this.sequence,cursor_value:this.sequence ? 'abc' : null }]];
    if (sql.startsWith('SELECT requested_at,prior_sequence')) return [this.request ? [this.request] : []];
    if (sql.startsWith('SELECT e.error_code')) return [this.errors[params[params.indexOf(cnpj)+1]] || []];
    if (/^INSERT INTO platform_questor_(zen|desktop)_sync_requests/.test(sql)) {
      const [company_cnpj,client_id,source,requested_at,requested_by,prior_sequence,window_minutes] = params;
      this.request = {company_cnpj,client_id,source,requested_at,requested_by,prior_sequence,window_minutes}; return [{affectedRows:1}];
    }
    assert.fail(sql);
  }
  install(version, sources) {
    this.rows = [{id:'zen', server_time:this.time, version,
      assignments:[...sources.map(source=>({companyCnpj:cnpj,source})),{companyCnpj:other,source:'NFE'}]}];
  }
}

test('o diagnóstico diferencia vínculo apenas de CRM, versão antiga, janela e erro por estabelecimento', async () => {
  const db=new Storage();
  db.install('python-1.2',['ZEN_EMPRESA','NFSE','NFCE','CTE']);
  const byModel=async()=>Object.fromEntries((await zenReadiness(db,db.company,[],now)).models.map(row=>[row.source,row]));
  let models=await byModel();
  assert.equal(models.NFE.state,'not_assigned');
  assert.equal(models.NFCE.state,'schedule_disabled');
  assert.equal(models.CTE.state,'update_required');
  db.install('python-1.4.1',['ZEN_EMPRESA','NFSE','NFE']);
  db.errors.NFE=[{error_code:'ZEN_FISCAL_PARTIAL_DOCUMENTS',observed_at:now}];
  models=await byModel();
  assert.equal(models.NFE.state,'error');
  assert.equal(models.NFE.lastError.code,'ZEN_FISCAL_PARTIAL_DOCUMENTS');
  assert.equal(models.NFSE.state,'outside_window');
  assert.equal(models.NFE.canRequest,true);
  db.rows[0].server_time=new Date(now-180000);
  assert.equal((await byModel()).NFE.state,'offline');
  db.company.notesProvider='legacy';
  assert.equal((await byModel()).NFE.state,'not_selected');
});

test('a primeira consulta no 1.3 abre uma janela única de cinco minutos e mantém as páginas parciais', async () => {
  const db = new Storage();
  db.install('python-1.3',['NFE','NFCE','NFSE']);
  const status = async () => (await zenReadiness(db,client,db.sequence ? [{source:'NFSE',provider:'zen_legacy',receivedBatches:String(db.sequence)}] : [],db.time))
    .models.find(model => model.source === 'NFSE');
  await assert.rejects(requestZenSync(db,client,'CTE',member),{code:'QUESTOR_NOT_ASSIGNED'});
  await assert.rejects(requestZenSync(db,client,'NFCE',member),{code:'QUESTOR_SCHEDULE_DISABLED'});
  assert.equal((await status()).canRequest,true);
  assert.equal((await status()).manualUpdateRequired,false);
  const result = await requestZenSync(db,client,'NFSE',member);
  assert.equal(result.expiresAt,'2026-12-01T14:05:00.000Z');
  assert.deepEqual(await requestZenSync(db,client,'NFSE',member),result);
  assert.equal(db.records.length,1);
  assert.equal((await status()).manual.state,'waiting');
  db.sequence++;
  assert.equal((await status()).manual.state,'reading');
  assert.deepEqual(await requestZenSync(db,client,'NFSE',member),result);
  db.sequence++; db.finished = true;
  assert.equal((await status()).manual.state,'completed');
  assert.equal((await status()).manual.pages,2);
  db.time = new Date(result.expiresAt);
  db.install('python-1.3',['NFSE']);
  assert.equal((await status()).canRequest,false);
  assert.equal((await status()).manualUpdateRequired,true);
  await assert.rejects(requestZenSync(db,client,'NFSE',member),{code:'QUESTOR_AGENT_UPDATE'});
  db.install('python-1.4',['NFSE']);
  assert.equal((await status()).canRequest,true);
  assert.notEqual((await requestZenSync(db,client,'NFSE',member)).requestedAt,result.requestedAt);
});

test('a consulta avulsa expira sem recebimento e rejeita agentes desconectados e empresas desabilitadas', async () => {
  const db = new Storage();
  db.install('python-1.4',['NFSE']);
  await requestZenSync(db,client,'NFSE',member);
  db.time = new Date(now.getTime()+300000);
  const model = (await zenReadiness(db,client,[],db.time)).models.find(relation => relation.source === 'NFSE');
  assert.equal(model.manual.state,'expired');
  assert.equal(model.manual.pages,0);
  await assert.rejects(requestZenSync(db,client,'NFSE',member),{code:'QUESTOR_AGENT_OFFLINE'});
  db.company.notesProvider='legacy';
  await assert.rejects(requestZenSync(db,client,'NFSE',member),{code:'QUESTOR_COMPANY_DISABLED'});
});

test('solicitar sincronização exige acesso fiscal de edição e visibilidade da empresa', async () => {
  let calls=0;
  const router=createQuestorPlatformRouter({clients:{get:async()=>client},store:{requestSync:async()=>{calls++;return {queued:true};}}});
  const route='/fiscal/questor/companies/'+cnpj+'/sync/NFE';
  const arg={route,req:{method:'POST',url:route},user:member,send:(_res,code)=>assert.equal(code,202)};
  await assert.rejects(router({...arg,user:{...member,moduleGrants:{fiscal:'view'}}}),{status:403});
  await assert.rejects(router({...arg,user:{...member,companyCnpjs:[]}}),{status:404});
  await assert.rejects(router({...arg,user:{...member,role:'admin',hiddenCompanyCnpjs:[cnpj]}}),{status:404});
  await assert.rejects(router({...arg,req:{method:'GET',url:route}}),{status:405});
  assert.equal(await router(arg),true);
  assert.equal(calls,1);
});

test('uma atualização preserva a expiração anterior e a nova consulta compatível continua por até uma hora', async () => {
  const db = new Storage();
  db.install('python-1.4.1', ['NFSE']);
  const submit = () => requestZenSync(db, client, 'NFSE', member);
  const status = async () => (await zenReadiness(db, client, [], db.time)).models.find(model => model.source === 'NFSE');
  const short = await submit();
  assert.equal(db.request.window_minutes, 5);
  db.install('python-1.4.2', ['NFSE']);
  assert.deepEqual(await submit(), short);
  db.time = new Date(short.expiresAt);
  db.install('python-1.4.2', ['NFSE']);
  assert.equal((await status()).manual.state, 'expired');
  const extended = await submit();
  assert.equal(extended.expiresAt, '2026-12-01T15:05:00.000Z');
  assert.equal(db.request.window_minutes, 60);
  db.time = new Date('2026-12-01T14:25:00Z');
  db.install('python-1.4.2', ['NFSE']);
  db.sequence = 6;
  assert.equal((await status()).manual.state, 'reading');
  assert.deepEqual(await submit(), extended);
  assert.equal(db.records.length, 2);
  db.time = new Date(extended.expiresAt);
  assert.equal((await status()).manual.state, 'expired');
});

test('consulta completa pode ser solicitada novamente após cinco minutos mesmo com prazo estendido', async () => {
  const db = new Storage();
  db.install('python-1.4.2', ['NFE']);
  const submit = () => requestZenSync(db, client, 'NFE', member);
  const extended = await submit();
  db.sequence = 3;
  db.finished = true;
  assert.deepEqual(await submit(), extended);
  db.time = new Date(now.getTime() + 300000);
  db.install('python-1.4.2', ['NFE']);
  assert.notEqual((await submit()).requestedAt, extended.requestedAt);
  assert.equal(db.request.prior_sequence, '3');
});

test('consulta geral identifica repetição e conclusão sem duplicar a solicitação', async () => {
  const db = new Storage();
  db.install('python-1.4.2', ['NFE']);
  const submit = () => requestZenSync(db, client, 'NFE', member, {reportState:true});
  assert.equal((await submit()).state, 'requested');
  assert.equal((await submit()).state, 'in_progress');
  db.sequence++; db.finished=true;
  assert.equal((await submit()).state, 'completed');
  assert.equal(db.records.length, 1);
});

test('consulta geral usa Desktop 1.4.3 com seu próprio recibo e prioriza o vínculo ZEN por modelo', async () => {
  const db = new Storage();
  db.install('python-1.4.2', ['NFE','NFSE']);
  db.desktopRows = db.rows;
  db.rows = [];
  const submit = () => requestZenSync(db,client,'NFE',member,{reportState:true,allowDesktop:true});
  await assert.rejects(submit(),{code:'QUESTOR_AGENT_UPDATE'});
  db.desktopRows[0].version = 'python-1.4.3';
  // O ZEN pode atender a outra fonte da mesma empresa sem bloquear o Desktop.
  db.install('python-1.4.2',['NFSE']);
  const statements = [];
  const execute = db.execute.bind(db);
  db.execute = (sql,params) => { statements.push([sql,params]); return execute(sql,params); };
  assert.deepEqual(await submit(), {requestedAt:now.toISOString(),expiresAt:'2026-12-01T15:00:00.000Z',state:'requested',provider:'desktop'});
  assert.equal((await submit()).state,'in_progress');
  db.sequence++;
  db.finished = true;
  assert.equal((await submit()).state,'completed');
  assert.equal(db.records.length,1);
  assert.equal(db.records[0][0],'questor.desktop.sync');
  assert.ok(statements.some(([sql]) => sql.startsWith('INSERT INTO platform_questor_desktop_sync_requests')));
  assert.ok(statements.some(([sql, params]) => sql.includes('FROM platform_questor_desktop_sync_requests r') && params[0] === 'desktop'));
  assert.ok(statements.every(([sql]) => !sql.includes('platform_questor_zen_sync_requests')));
  db.request = null;
  db.install('python-1.4.2',['NFE']);
  db.rows[0].server_time = new Date(now-180000);
  await assert.rejects(submit(),{code:'QUESTOR_AGENT_OFFLINE'});
  db.rows[0].server_time = now;
  assert.equal((await submit()).provider,'zen_legacy');
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { sha256 } from '../src/api/validation.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';
import { createPeopleRouter } from '../src/people/routes.mjs';
import { getMeetingModule, listMeetingColleagues, meetingModuleInput, scheduleMeetings, setMeetingModule } from '../src/people/meetings.mjs';

const administrator = {id:randomUUID(), name:'Admin', role:'admin', module_grants:{diretoria:'manage'}};
const person = {id:randomUUID(), name:'Colaborador', role:'member', module_grants:{diretoria:'view',fiscal:'edit'}};
const meeting = {participantId:person.id, date:'2027-06-01', time:'10:30', endTime:'11:30', topics:['Teste'], frequency:'none', count:1, category:''};

test('Lotação substitui permissões para reuniões, inclusive para administradores', async () => {
  const rows = [administrator, person].map(row => ({...row}));
  const platform = {rows:async () => rows, pool:{execute:async () => [[]]}};
  const eligible = () => listMeetingColleagues(platform,administrator.id);
  assert.deepEqual(await eligible(), []);
  rows[0].module_id = 'fiscal';
  assert.deepEqual(await eligible(), [{id:person.id, name:person.name, modules:['Fiscal'], nameBadges:[]}]);
  rows[1].module_id = 'contabil';
  assert.deepEqual(await eligible(), []);
  rows[0].module_id = 'contabil';
  assert.deepEqual(await eligible(), [{id:person.id, name:person.name, modules:['Contábil'], nameBadges:[]}]);
});

test('Criação revalida lotações gravadas após bloquear os usuários, sem exceção por nível de acesso', async () => {
  const pair = [administrator,person];
  const calls = [];
  const platform = {transaction:run => run({execute:async (sql,args) => {
    calls.push(sql);
    if (sql.includes('FOR UPDATE')) return [pair];
    if (sql.includes('FROM platform_people_meeting_modules')) {
      assert.deepEqual(args,[administrator.id,person.id]);
      return [[{user_id:administrator.id,module_id:'contabil'},{user_id:person.id,module_id:'fiscal'}]];
    }
    assert.fail('Não deveria criar reunião entre módulos distintos.');
  }})};
  await assert.rejects(scheduleMeetings(platform,administrator.id,meeting), {code:'MEETING_MODULE'});
  assert.match(calls[0], /FROM platform_users[\s\S]+ORDER BY id FOR UPDATE/);
  assert.match(calls[1], /FROM platform_people_meeting_modules/);
});

test('Definir e limpar lotação usa apenas a tabela independente, preserva acessos e histórico', async () => {
  const calls = [];
  const store = {transaction:run => run({execute:async (sql,args) => {
    calls.push({sql,args});
    if (sql.startsWith('SELECT')) return [[{id:person.id}]];
    return [{affectedRows:1}];
  }})};
  for (const value of ['contabil', null]) {
    const result = await setMeetingModule(store,person.id,value);
    assert.equal(result.moduleId,value);
    assert.equal(result.userId,person.id);
    assert.ok(result.modules.some(module => module.id === 'contabil'));
    assert.ok(!result.modules.some(module => module.id === 'gestao'));
  }
  assert.deepEqual(calls.map(entry => entry.sql.split(' ')[0]),['SELECT','INSERT','SELECT','DELETE']);
  for (const {sql} of [calls[0],calls[2]]) assert.match(sql, /FROM platform_users WHERE id = \? FOR UPDATE$/);
  for (const {sql} of [calls[1],calls[3]]) assert.match(sql, /platform_people_meeting_modules/);
  assert.deepEqual(calls[1].args,[person.id,'contabil']);
  assert.deepEqual(calls[3].args,[person.id]);
  assert.equal(await getMeetingModule({one:async () => null},randomUUID()),null);
  const initial = await getMeetingModule({one:async () => ({id:person.id,module_id:null})},person.id);
  assert.equal(initial.moduleId,null);
  for (const input of [{}, {moduleId:'gestao'}, {moduleId:''}, {moduleId:['fiscal']}, {moduleId:'ADMIN'}]) {
    assert.throws(() => meetingModuleInput(input), {code:'MEETING_MODULE_INVALID'});
  }
});

test('Cadastro de módulo 1:1 exige administrador e CSRF, inclusive para o próprio RH', async () => {
  const accounts = [administrator,person].map((row,i) => ({
    user:{_id:row.id, name:row.name, role:row.role, active:true, moduleGrants:{rh:'manage'}},
    userId:row.id, token:String(i+1).repeat(64), csrfToken:'csrf-'+i,
  }));
  const calls = [];
  const people = createPeopleRouter({
    async getMeetingModule(id) { calls.push(['get',id]); return {userId:id,moduleId:null,modules:[]}; },
    async setMeetingModule(id,moduleId) { calls.push(['set',id,moduleId]); return {userId:id,moduleId,modules:[]}; },
  });
  const router = createPlatformRouter({people,store:{
    findSession:async hash => accounts.find(account => sha256(account.token) === hash),
    findUserById:async id => accounts.find(account => account.userId === id)?.user,
  }});
  const server = http.createServer((req,res) => router(req,res,new URL(req.url,'http://localhost').pathname));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:'+server.address().port+'/v1/platform/people/meeting-module/'+person.id;
  async function request(actor,method,body,csrf=actor.csrfToken) {
    return fetch(url,{method,headers:{cookie:'tributo_session='+actor.token,'content-type':'application/json','x-csrf-token':csrf},
      body:body && JSON.stringify(body)});
  }
  try {
    const [admin,member] = accounts;
    assert.equal((await request(member,'GET')).status,403);
    assert.equal((await request(member,'PUT',{moduleId:'fiscal'})).status,403);
    assert.equal((await request(admin,'PUT',{moduleId:'fiscal'},'wrong')).status,403);
    assert.equal((await request(admin,'PUT',{moduleId:'gestao'})).status,400);
    assert.equal((await request(admin,'GET')).status,200);
    assert.equal((await request(admin,'PUT',{moduleId:'fiscal'})).status,200);
    assert.equal((await request(admin,'PUT',{moduleId:null})).status,200);
    assert.deepEqual(calls,[['get',person.id],['set',person.id,'fiscal'],['set',person.id,null]]);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

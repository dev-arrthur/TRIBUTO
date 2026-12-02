import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { meetingFields } from '../src/people/fields.mjs';
import { changeMeetingStatus, listMeetingColleagues, listMeetings, meetingDates, scheduleMeetings, sharedMeetingModules } from '../src/people/meetings.mjs';
import { createPeopleRouter } from '../src/people/routes.mjs';

const alice = randomUUID(), bob = randomUUID();
const fields = {participantId:bob, date:'2028-01-31', time:'10:30', endTime:'11:30', topics:['Entregas'], frequency:'monthly', count:3};

test('Pauta, data, intervalo e tamanho da série são obrigatórios e validados', () => {
  assert.deepEqual(meetingFields(fields), {...fields, category:''});
  for (const change of [{time:null}, {endTime:'10:30'}, {endTime:'10:29'}, {topics:[]}, {topics:['  ']}, {frequency:'none'}, {count:1}, {count:53}, {date:'2027-02-29'}]) {
    assert.throws(() => meetingFields({...fields, ...change}), {code:'PEOPLE_INVALID_INPUT'});
  }
  assert.deepEqual(meetingDates('2028-01-31','monthly',3), ['2028-01-31','2028-02-29','2028-03-31']);
  assert.deepEqual(meetingDates('2028-12-27','fortnightly',3), ['2028-12-27','2029-01-10','2029-01-24']);
  assert.deepEqual(meetingDates('2028-12-27','weekly',2), ['2028-12-27','2029-01-03']);
});

test('Busca e gravação exigem vínculo explícito de ambos com um módulo vigente', async () => {
  const accounting = {contabil:{ level:'view' }, diretoria:'hidden'};
  assert.deepEqual(sharedMeetingModules({module_grants:JSON.stringify(accounting)}, {module_grants:{contabil:'edit'}}), ['Contábil']);
  assert.deepEqual(sharedMeetingModules({module_grants:{gestao:'manage'}}, {module_grants:{gestao:'view'}}), []);
  assert.deepEqual(sharedMeetingModules({}, {module_grants:{fiscal:'view'}}), []);
  const rows = [{id:alice, module_grants:accounting}, {id:bob, name:'B', module_grants:{contabil:'view'}},
    {id:'outro', name:'Outro', module_grants:{fiscal:'manage'}}];
  const directory = {rows:async () => rows, pool:{ execute:async (_sql, ids) => {
    assert.deepEqual(ids, [bob]);
    return [[]];
  }}};
  assert.deepEqual(await listMeetingColleagues(directory, alice), [{id:bob, name:'B', modules:['Contábil'], nameBadges:[]}]);
  const store = {transaction: run => run({execute: async sql => {
    if (sql.includes('FROM platform_people_meeting_modules')) return [[]];
    assert.match(sql,/active = 1 ORDER BY id FOR UPDATE/);
    return [[rows[0],rows[2]]];
  }})};
  await assert.rejects(scheduleMeetings(store,alice,meetingFields(fields)), {code:'MEETING_MODULE'});
  await assert.rejects(scheduleMeetings(store,bob,meetingFields(fields)), {code:'PEOPLE_OTHER_PERSON_REQUIRED'});
});

test('Conflito em qualquer ocorrência impede escrita de toda a série', async () => {
  const calls = [];
  const platform = {transaction: run => run({execute: async (sql,args) => {
    calls.push(sql);
    if (sql.includes('FROM platform_people_meeting_modules')) return [[]];
    if (sql.includes('FROM platform_users')) return [[{module_grants:{fiscal:'edit'}},{module_grants:{fiscal:'view'}}]];
    assert.match(sql,/m.organizer_id IN .* OR m.participant_id IN/);
    assert.ok(args.includes('2028-03-31'));
    return [[{scheduled_day:'2028-03-31'}]];
  }})};
  await assert.rejects(scheduleMeetings(platform,alice,meetingFields(fields)), {code:'MEETING_CONFLICT'});
  assert.equal(calls.length, 3);
});

test('Histórico legado mantém pauta e observações; visão de RH omite conteúdo individual', async () => {
  const row = {id:'meeting', scheduled_day:'2026-02-14', organizer_id:alice, organizer_name:'A', organizer_active:1,
    participant_id:bob, participant_name:'B', participant_active:0, title:'Assunto histórico', notes:'Acordos reservados'};
  const platform = {rows: async () => [row], pool:{execute:async (_sql, ids) => {
    assert.deepEqual(ids, [alice, bob]);
    return [[{id:bob, badge_id:'birthday', decision:'granted'}]];
  }}};
  const [meeting] = await listMeetings(platform,alice);
  assert.deepEqual(meeting.topics,[row.title]);
  assert.equal(meeting.notes,row.notes);
  assert.equal(meeting.participant.active,false);
  assert.deepEqual(meeting.organizer.nameBadges, []);
  assert.deepEqual(meeting.participant.nameBadges.map(badge => badge.id), ['birthday']);
  const [summary] = await listMeetings(platform,alice,true);
  for (const key of ['title','topics','notes','seriesId']) assert.equal(Object.hasOwn(summary,key),false);

  const router = createPeopleRouter({listMeetings:async () => { throw Error('Consulta inesperada'); }});
  await assert.rejects(router.handleHttp({req:{method:'GET'},user:{_id:alice,role:'member',active:true,moduleGrants:{contabil:'manage'}},
    route:'/people/meetings/overview'}), {code:'FORBIDDEN'});
});

test('Só o organizador cancela e os dois participantes podem concluir uma reunião aberta', async () => {
  const asStore = result => ({transaction:run => run({execute:async () => [result]})});
  assert.equal(await changeMeetingStatus(asStore([]), 'intruso', 'meeting','completed'),null);
  await assert.rejects(changeMeetingStatus(asStore([{organizer_id:alice}]),bob,'meeting','cancelled'), {code:'MEETING_ORGANIZER'});
  await assert.rejects(changeMeetingStatus(asStore([{organizer_id:alice,cancelled_at:new Date()}]),alice,'meeting','completed'), {code:'MEETING_CLOSED'});
});

test('Uma série usa a mesma categoria e pauta em todas as datas dentro de uma transação', async () => {
  const row = { id: 'first', title: 'Entregas', notes: '', category:'Acompanhamento', agenda_json:'["Entregas"]' };
  let transactions = 0;
  const inserts = [];
  const store = {transaction: async run => {
    transactions++;
    return run({ execute:async (sql,args) => {
      if (sql.includes('FROM platform_people_meeting_modules')) return [[]];
      if (sql.includes('SELECT id, module_grants')) return [[{module_grants:{fiscal:'edit'}},{module_grants:{fiscal:'view'}}]];
      if (sql.includes('SELECT m.scheduled_day')) return [[]];
      if (sql.startsWith('INSERT')) { inserts.push(args); return [{affectedRows:3}]; }
      return [[row]];
    }});
  }};
  const meeting = await scheduleMeetings(store,alice,meetingFields({...fields,category:row.category}));
  assert.equal(meeting.category,row.category);
  assert.equal(transactions,1);
  const [meetings,details] = inserts;
  const series = new Set();
  for (let i=0; i<3; i++) {
    assert.equal(meetings[i*8],details[i*6]);
    assert.deepEqual(details.slice(i*6+2,i*6+6),['monthly','11:30',row.category,row.agenda_json]);
    series.add(details[i*6+1]);
  }
  assert.equal(series.size,1);
  assert.deepEqual([meetings[5],meetings[13],meetings[21]],['2028-01-31','2028-02-29','2028-03-31']);
});

test('Conclusão por participante concede Maxcoin uma vez mesmo após nova tentativa', async () => {
  const id = randomUUID(), meeting = {organizer_id:alice,participant_id:bob};
  let awards = 0;
  const store = {transaction: run => run({ execute: async (sql,args) => {
    if (sql.startsWith('SELECT m.organizer_id')) {
      assert.match(sql,/organizer_id = \? OR m.participant_id = \?/);
      assert.deepEqual(args,[id,bob,bob]);
    }
    if (sql.startsWith('UPDATE')) meeting.completed_at = new Date();
    if (sql.startsWith('INSERT')) awards++;
    return [[meeting]];
  }})};
  assert.equal((await changeMeetingStatus(store,bob,id,'completed')).status,'completed');
  await changeMeetingStatus(store,bob,id,'completed');
  assert.equal(awards,1);
});

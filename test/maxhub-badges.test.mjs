import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sha256 } from '../src/api/validation.mjs';
import { attachNameBadges, manageBadges, profileBadges } from '../src/maxhub/badges.mjs';
import { createMaxHubCoreRouter } from '../src/maxhub/core-routes.mjs';
import { MaxHubCoreStore } from '../src/maxhub/core-store.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';

const userId = '40000000-0000-4000-8000-000000000001';
const admin = {_id:'40000000-0000-4000-8000-000000000002', role:'admin', active:true};
const member = {_id:userId, role:'member', active:true};

function fixture() {
  const db = { points:1000, overrides:new Map(), audit:[] };
  db.connection = {execute:async (sql, [id, badge, decision]) => {
    if (sql.startsWith('SELECT u.id, e.admission_date')) return [id === userId ? [{id, admission_date:db.admission, birth_month_day:db.birthday}] : []];
    assert.equal(id, userId);
    if (sql.startsWith('SELECT COALESCE(SUM(points)')) return [[{earned:db.points}]];
    if (sql.startsWith('SELECT badge_id')) return [[...db.overrides].map(([badge_id, decision]) => ({badge_id, decision}))];
    if (sql.startsWith('INSERT INTO platform_maxhub_badge_overrides')) db.overrides.set(badge, decision);
    else if (sql.startsWith('DELETE FROM platform_maxhub_badge_overrides')) db.overrides.delete(badge);
    else assert.fail('SQL desconhecido ' + sql);
    return [{affectedRows:1}];
  }};
  db.transaction = async callback => {
    const previous = new Map(db.overrides);
    try { return await callback(db.connection); }
    catch (error) { db.overrides = previous; throw error; }
  };
  db.insertAudit = async (_connection, action, actorId, targetId, detail) => {
    assert.equal(actorId,admin._id);
    assert.equal(targetId,userId);
    db.audit.push([action, detail.badgeId]);
  };
  return db;
}

test('emblemas de tempo são independentes e podem ser atribuídos manualmente a usuário sem admissão', async () => {
  const db = fixture();
  const change = (id, assigned) => manageBadges(db, userId, admin, {id, assigned});
  const profile = () => profileBadges(db.connection, userId, db.points);
  const initial = await manageBadges(db, userId, admin);
  const years = Array.from({length:20}, (_, i) => i + 1);
  assert.deepEqual(initial.badges.filter(badge=>badge.years).map(badge=>badge.years),years);
  for (const badge of initial.badges.filter(badge=>badge.years)) {
    assert.equal(badge.id, `tenure-${badge.years}`);
    assert.equal(badge.imageUrl, `/assets/badges/tenure-${badge.years}.webp?v=2`);
  }
  assert.deepEqual((await profile()).map(badge=>badge.id), ['welcome','active-participant']);
  for (const assigned of [true,true]) await change('tenure-16',assigned);
  await change('tenure-1',true);
  await change('tenure-16',false);
  await change('tenure-16',false);
  const visible = await profile();
  assert.deepEqual(visible.map(badge=>badge.id), ['welcome','active-participant','tenure-1']);
  assert.equal(visible[2].imageUrl,'/assets/badges/tenure-1.webp?v=2');
  assert.ok(visible.every(badge=>!('override' in badge)));
  assert.deepEqual(db.audit.map(([action])=>action),['maxhub.badge.grant','maxhub.badge.grant','maxhub.badge.revoke']);
  await assert.rejects(manageBadges(db,userId,admin,{id:'unknown',assigned:true}),{status:400});
  await assert.rejects(manageBadges(db,userId,admin,{id:'tenure-21',assigned:true}),{status:400});
  await assert.rejects(manageBadges(db,admin._id,admin),{status:404});
});

test('remoção da conquista automática persiste e retirar um emblema ausente conserva conquistas futuras', async () => {
  const db = fixture();
  const change = (id, assigned) => manageBadges(db, userId, admin, {id, assigned});
  const grant = await change('lasting-presence',true);
  assert.match(grant.badges.find(badge=>badge.id==='lasting-presence').description,/atribuído pela administração/);
  assert.equal(db.points,1000);
  await change('lasting-presence',false);
  await change('active-participant',false);
  await change('lasting-presence',false);
  db.points = 5000;
  assert.deepEqual((await profileBadges(db.connection,userId,db.points)).map(badge=>badge.id),['welcome','lasting-presence']);
  await change('active-participant',true);
  assert.equal(db.overrides.size,0);
  db.insertAudit = async () => { throw new Error('audit unavailable'); };
  await assert.rejects(change('tenure-2',true),/audit unavailable/);
  assert.equal(db.overrides.size,0);
  assert.equal(db.points,5000);
});

test('rotas de emblemas exigem administrador e CSRF para PUT e DELETE', async t => {
  const db = fixture();
  const accounts = new Map([[admin._id,admin],[member._id,member]]);
  const sessions = [admin,member].map((person,index) => ({userId:person._id,token:String(index+1).repeat(64),csrfToken:'csrf-'+index}));
  const platform = {
    findSession:async hash => sessions.find(session=>sha256(session.token)===hash),
    findUserById:async id => accounts.get(id),
  };
  const router = createPlatformRouter({store:platform, maxhubCore:createMaxHubCoreRouter({
    manageBadges:(id,actor,change)=>manageBadges(db,id,actor,change),
  })});
  const server = http.createServer((req,res)=>router(req,res,new URL(req.url,'http://localhost').pathname));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/platform/maxhub/users/' + userId + '/badges';
  const request = (method,session,csrf=session?.csrfToken,badgeId='tenure-16') => fetch(url + (method==='GET' ? '' : '/' + badgeId), {
    method, headers:{...(session ? {cookie:'tributo_session='+session.token}:{}), ...(csrf ? {'x-csrf-token':csrf}:{})},
  });
  assert.equal((await request('GET')).status,401);
  assert.equal((await request('GET',sessions[1])).status,403);
  assert.equal((await request('GET',sessions[0])).status,200);
  for (const [method,assigned] of [['PUT',true],['DELETE',false]]) {
    assert.equal((await request(method,sessions[1])).status,403);
    assert.equal((await request(method,sessions[0],'')).status,403);
    const tenureIds = Array.from({length:20}, (_, i) => 'tenure-' + (i + 1));
    for (const badgeId of [...tenureIds, 'birthday']) {
      const result = await request(method,sessions[0],sessions[0].csrfToken,badgeId);
      assert.equal(result.status,200);
      assert.equal((await result.json()).badges.find(badge=>badge.id===badgeId).assigned,assigned);
    }
  }
});

test('emblemas de tempo surgem no aniversário em São Paulo e a remoção de um ano preserva os demais', async () => {
  const db = fixture();
  db.admission = '2010-07-16';
  const before = new Date('2026-07-16T02:59:59Z');
  const birthday = new Date('2026-07-16T03:00:00Z');
  const read = async (now, change) => {
    const {badges} = await manageBadges(db, userId, admin, change, now);
    return badges.filter(item=>item.years);
  };
  const firstFifteen = Array.from({length:15}, (_, i) => i + 1);
  const yearsMatching = (badges, field) => badges.filter(item=>item[field]).map(item=>item.years);
  assert.deepEqual(yearsMatching(await read(before),'automatic'), firstFifteen);
  await read(before, {id:'tenure-12',assigned:false});
  await read(before, {id:'tenure-16',assigned:false});
  const after = await read(birthday);
  const firstSixteen = [...firstFifteen,16];
  assert.deepEqual(yearsMatching(after,'automatic'),firstSixteen);
  assert.deepEqual(yearsMatching(after,'assigned'),firstSixteen.filter(year=>year!==12));
  assert.deepEqual([...db.overrides],[['tenure-12','revoked']]);
  assert.equal(db.audit.length,1);
  const restored = await read(birthday, {id:'tenure-12',assigned:true});
  assert.deepEqual(yearsMatching(restored,'assigned'),firstSixteen);
  assert.equal(db.overrides.size,0);
});

test('perfil próprio, perfil da equipe e administrador exibem os mesmos marcos e exceções', async () => {
  const db = fixture();
  db.admission = '2024-12-01';
  db.birthday = '12-02';
  const clock = () => new Date('2026-12-02T12:00:00Z');
  db.pool = {execute:(sql, args) => {
    if (sql.includes('FROM platform_users')) return [[{name:'Pessoa', admission_date:db.admission, birth_month_day:db.birthday, earned:db.points}]];
    return db.connection.execute(sql, args);
  }};
  const core = new MaxHubCoreStore(db, {clock});
  await core.manageBadges(userId, admin, {id:'tenure-20',assigned:true});
  await core.manageBadges(userId, admin, {id:'tenure-2',assigned:false});
  await core.manageBadges(userId, admin, {id:'welcome',assigned:false});
  core.shop.snapshot = async () => ({wallet:{earned:db.points,balance:0}});
  core.shop.publicAppearance = async () => ({});
  const mine = await core.profile(member);
  const team = await core.teamProfile(userId);
  const managed = await core.manageBadges(userId,admin);
  assert.deepEqual(mine.badges,team.badges);
  assert.deepEqual(mine.badges.map(badge=>badge.id),managed.badges.filter(badge=>badge.assigned).map(badge=>badge.id));
  assert.deepEqual(mine.badges.map(badge=>badge.id),['active-participant','tenure-1','tenure-20','birthday']);
  assert.deepEqual(mine.nameBadges, [
    {id:'tenure-20', label:'20 Anos', imageUrl:'/assets/badges/tenure-20.webp?v=2', years:20},
    {id:'birthday', label:'Aniversariante', imageUrl:'/assets/badges/birthday.webp'},
  ]);
  assert.deepEqual(team.nameBadges, mine.nameBadges);
  assert.deepEqual(managed.nameBadges, mine.nameBadges);
  const changed = await core.manageBadges(userId, admin, {id:'tenure-20',assigned:false});
  assert.deepEqual(changed.nameBadges.map(badge=>badge.id),['tenure-1','birthday']);
  assert.equal('birth_month_day' in team, false);
  assert.equal(mine.tenureYears,2);
  assert.equal(mine.managedTenureThrough,20);
  assert.equal(team.managedTenureThrough,mine.managedTenureThrough);
});

test('Aniversariante segue o dia em São Paulo e respeita as decisões manuais do administrador', async () => {
  const db = fixture();
  db.birthday = '12-02';
  const read = async (iso, assigned) => {
    const change = assigned === undefined ? null : {id:'birthday', assigned};
    const {badges} = await manageBadges(db, userId, admin, change, new Date(iso));
    return badges.find(item => item.id === 'birthday');
  };
  assert.equal((await read('2026-12-02T02:59:59Z')).assigned,false);
  assert.equal((await read('2026-12-02T03:00:00Z')).automatic,true);
  assert.equal((await read('2026-12-03T02:59:59Z')).assigned,true);
  assert.equal((await read('2026-12-03T03:00:00Z')).assigned,false);
  assert.equal((await read('2026-12-02T04:00:00Z',false)).override,'revoked');
  assert.equal((await read('2026-12-02T05:00:00Z')).assigned,false);
  assert.equal((await read('2026-12-02T06:00:00Z',true)).override,null);
  db.birthday = null;
  assert.equal((await read('2026-12-02T06:00:00Z',true)).override,'granted');
  assert.equal((await read('2026-12-05T06:00:00Z',false)).assigned,false);
});

test('nomes em lote usam só o maior marco concedido e o aniversário vigente de cada pessoa', async () => {
  let calls = 0;
  const connection = { execute:async (sql, ids) => {
    calls++;
    assert.match(sql,/LEFT JOIN platform_maxhub_badge_overrides/);
    assert.deepEqual(ids,['first','second','missing']);
    return [[
      {id:'first', admission_date:'2006-12-02', birth_month_day:'12-02', badge_id:'tenure-20', decision:'revoked'},
      {id:'first', admission_date:'2006-12-02', birth_month_day:'12-02', badge_id:'birthday', decision:'revoked'},
      {id:'second', admission_date:null, birth_month_day:null, badge_id:'birthday', decision:'granted'},
      {id:'second', admission_date:null, birth_month_day:null, badge_id:'tenure-17', decision:'granted'},
    ]];
  }};
  const people = [{id:'first'},{_id:'second'},{id:'first'},{id:'missing'},null,{}];
  await attachNameBadges(connection, people, new Date('2026-12-02T12:00:00Z'));
  assert.deepEqual(people.map(person=>person?.nameBadges.map(item=>item.id)),[
    ['tenure-19'],['tenure-17','birthday'],['tenure-19'],[],undefined,[],
  ]);
  await attachNameBadges(connection, []);
  assert.equal(calls,1);
});

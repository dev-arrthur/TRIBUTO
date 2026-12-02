import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { sha256 } from '../src/api/validation.mjs';
import { manageBadges, profileBadges } from '../src/maxhub/badges.mjs';
import { createMaxHubCoreRouter } from '../src/maxhub/core-routes.mjs';
import { MaxHubCoreStore } from '../src/maxhub/core-store.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';

const userId = '40000000-0000-4000-8000-000000000001';
const admin = {_id:'40000000-0000-4000-8000-000000000002', role:'admin', active:true};
const member = {_id:userId, role:'member', active:true};

function fixture() {
  const db = { points:1000, overrides:new Map(), audit:[] };
  db.connection = {execute:async (sql, [id, badge, decision]) => {
    if (sql.startsWith('SELECT u.id, e.admission_date')) return [id === userId ? [{id, admission_date:db.admission}] : []];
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
  assert.equal(initial.badges.length,7);
  assert.deepEqual((await profile()).map(badge=>badge.id), ['welcome','active-participant']);
  for (const assigned of [true,true]) await change('tenure-4',assigned);
  await change('tenure-1',true);
  await change('tenure-4',false);
  await change('tenure-4',false);
  const visible = await profile();
  assert.deepEqual(visible.map(badge=>badge.id), ['welcome','active-participant','tenure-1']);
  assert.equal(visible[2].imageUrl,'/assets/badges/tenure-1.webp');
  assert.ok(visible.every(badge=>!('override' in badge)));
  assert.deepEqual(db.audit.map(([action])=>action),['maxhub.badge.grant','maxhub.badge.grant','maxhub.badge.revoke']);
  await assert.rejects(manageBadges(db,userId,admin,{id:'unknown',assigned:true}),{status:400});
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
  const request = (method,session,csrf=session?.csrfToken) => fetch(url + (method==='GET' ? '' : '/tenure-2'), {
    method, headers:{...(session ? {cookie:'tributo_session='+session.token}:{}), ...(csrf ? {'x-csrf-token':csrf}:{})},
  });
  assert.equal((await request('GET')).status,401);
  assert.equal((await request('GET',sessions[1])).status,403);
  assert.equal((await request('GET',sessions[0])).status,200);
  for (const [method,assigned] of [['PUT',true],['DELETE',false]]) {
    assert.equal((await request(method,sessions[1])).status,403);
    assert.equal((await request(method,sessions[0],'')).status,403);
    const result = await request(method,sessions[0]);
    assert.equal(result.status,200);
    assert.equal((await result.json()).badges.find(badge=>badge.id==='tenure-2').assigned,assigned);
  }
});

test('emblemas de tempo surgem no aniversário em São Paulo e a remoção de um ano preserva os demais', async () => {
  const db = fixture();
  db.admission = '2023-07-16';
  const before = new Date('2026-07-16T02:59:59Z');
  const birthday = new Date('2026-07-16T03:00:00Z');
  const read = async (now, change) => {
    const {badges} = await manageBadges(db, userId, admin, change, now);
    return badges.filter(item=>item.years);
  };
  assert.deepEqual((await read(before)).map(item=>item.automatic),[true,true,false,false]);
  await read(before, {id:'tenure-2',assigned:false});
  await read(before, {id:'tenure-3',assigned:false});
  const after = await read(birthday);
  assert.deepEqual(after.map(item=>item.assigned),[true,false,true,false]);
  assert.deepEqual(after.map(item=>item.automatic),[true,true,true,false]);
  assert.deepEqual([...db.overrides],[['tenure-2','revoked']]);
  assert.equal(db.audit.length,1);
  const restored = await read(birthday, {id:'tenure-2',assigned:true});
  assert.equal(restored[1].assigned,true);
  assert.equal(db.overrides.size,0);
});

test('perfil próprio, perfil da equipe e administrador exibem os mesmos marcos e exceções', async () => {
  const db = fixture();
  db.admission = '2024-12-01';
  const clock = () => new Date('2026-12-02T12:00:00Z');
  db.pool = {execute:(sql, args) => {
    if (sql.includes('FROM platform_users')) return [[{name:'Pessoa', admission_date:db.admission, earned:db.points}]];
    return db.connection.execute(sql, args);
  }};
  const core = new MaxHubCoreStore(db, {clock});
  await core.manageBadges(userId, admin, {id:'tenure-3',assigned:true});
  await core.manageBadges(userId, admin, {id:'tenure-2',assigned:false});
  await core.manageBadges(userId, admin, {id:'welcome',assigned:false});
  core.shop.snapshot = async () => ({wallet:{earned:db.points,balance:0}});
  core.shop.publicAppearance = async () => ({});
  const mine = await core.profile(member);
  const team = await core.teamProfile(userId);
  const managed = await core.manageBadges(userId,admin);
  assert.deepEqual(mine.badges,team.badges);
  assert.deepEqual(mine.badges.map(badge=>badge.id),managed.badges.filter(badge=>badge.assigned).map(badge=>badge.id));
  assert.deepEqual(mine.badges.map(badge=>badge.id),['active-participant','tenure-1','tenure-3']);
  assert.equal(mine.tenureYears,2);
});

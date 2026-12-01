import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';
import { canAccessCompany, canPerform, companyScope, hasAllCompanyAccess, publicUser } from '../src/platform/policy.mjs';
import { hydrateCompanyVisibility, visibleIdentity } from '../src/clients/visibility.mjs';

const member = { _id: 'pessoa', role: 'member', active: true, moduleGrants: { fiscal:'view' } };
const admin = { _id: 'gestor', role: 'admin', active: true };
const a = '11222333000181', b = '04252011000110', restricted = '00000000000191', alpha = 'AB12CD34000112';

test('carteira dinâmica só resolve CNPJs cadastrados e visíveis, sem alterar ações do módulo', async () => {
  const inventory = [a];
  let authorized = false;
  const db = { execute: async (sql, args) => {
    assert.deepEqual(args, [member._id, member._id, member._id]);
    assert.match(sql, /UNION ALL[\s\S]*p.client_type='pj' AND p.fiscal_cnpj IS NULL/);
    assert.equal(sql.match(/m\.client_id=r\.client_id AND m\.user_id=\?/g).length, 3);
    return [[...inventory.map(cnpj => ({ client_id:null, cnpj, document:null })),
      {client_id: authorized ? null : 'sigilosa', cnpj:restricted, document:authorized ? null : restricted},
      {client_id:null, cnpj:null, document:alpha},
    ]];
  }};
  const user = { ...member, companyAccessMode:'all', companyCnpjs:[restricted] };
  assert.deepEqual(companyScope(user), []);
  assert.equal(canAccessCompany(user, restricted), false);
  let scoped = await hydrateCompanyVisibility(db, user);
  assert.deepEqual(companyScope(scoped), [a]);
  assert.deepEqual(scoped.visibleStandaloneCnpjs, [alpha]);
  assert.equal(canAccessCompany(scoped, alpha), false);
  assert.equal(canAccessCompany(scoped, null), false);
  assert.equal(canAccessCompany(scoped, restricted), false);
  assert.equal(visibleIdentity(scoped, 'sigilosa'), false);
  assert.equal(canPerform(scoped,'fiscal','workItemUpdate'), false);
  assert.equal(publicUser(scoped).visibleStandaloneCnpjs, undefined);
  assert.deepEqual(publicUser(scoped).companyCnpjs, []);
  inventory.push(b);
  authorized = true;
  scoped = await hydrateCompanyVisibility(db, user);
  assert.deepEqual(companyScope(scoped), [a,b,restricted]);
  assert.equal(canAccessCompany(scoped, restricted), true);
  assert.deepEqual(companyScope({ ...scoped, companyAccessMode:'selected' }), [restricted]);
  assert.deepEqual(companyScope({ ...scoped, active:false }), []);
  assert.equal(hasAllCompanyAccess({ ...scoped, active:false }), false);
  assert.equal(hasAllCompanyAccess(admin), true);
  assert.equal(publicUser(admin).companyAccessMode, 'selected');
  assert.deepEqual(companyScope(member), []);
});

test('migração é idempotente, preserva o padrão anterior e aceita inicializações simultâneas', async () => {
  let exists = false, alters = 0;
  const store = new PlatformMySqlStore({
    execute: async () => [exists ? [{COLUMN_NAME:'company_access_mode'}] : []],
    query: async sql => {
      assert.match(sql, /ADD COLUMN company_access_mode ENUM\('selected','all'\) NOT NULL DEFAULT 'selected'/);
      alters++;
      if (exists) throw Object.assign(new Error(), { code:'ER_DUP_FIELDNAME' });
      exists = true;
    },
  });
  await Promise.all([store.ensureCompanyAccessMode(),store.ensureCompanyAccessMode()]);
  await store.ensureCompanyAccessMode();
  assert.equal(alters, 2);
  const writes = [];
  const db = { execute: async (sql, values) => { writes.push(values); assert.match(sql, /company_access_mode/); } };
  await store.insertUser(db, { ...member, companyCnpjs:[] });
  await store.insertUser(db, { ...member, companyAccessMode:'all', companyCnpjs:[a] });
  assert.deepEqual(writes.map(row => [row[6], row.at(-1)]), [['[]', 'selected'], [JSON.stringify([a]), 'all']]);
});

test('edição compara modo e seleção sob lock, preserva CNPJs invisíveis ao editor e rejeita conflito', async () => {
  const store = new PlatformMySqlStore({});
  const row = { id:'pessoa', role:'member', active:1, email:'a@dominio.teste', password_hash:'hash',
    company_access_mode:'selected', company_cnpjs:JSON.stringify([restricted,a]) };
  const writes = [];
  store.transaction = work => work({ execute: async (sql, args) => {
    if (sql.startsWith('SELECT u.*')) {
      assert.match(sql, /FOR UPDATE$/);
      return [[row]];
    }
    if (sql.startsWith('SELECT r.client_id')) return [[{client_id:'sigilosa',cnpj:restricted,document:restricted}]];
    if (sql.startsWith('SELECT c.cnpj')) return [[{cnpj:a},{cnpj:b}]];
    assert.match(sql,/^UPDATE platform_users SET/);
    writes.push(args);
    return [{}];
  }});
  const expectedCompanyAccess = { companyAccessMode:'selected', companyCnpjs:[a] };
  const changes = { companyAccessMode:'all', companyCnpjs:[b] };
  const result = await store.updateUser(row.id, changes, admin, {expectedCompanyAccess});
  assert.equal(result.companyAccessMode, 'all');
  assert.deepEqual(result.companyCnpjs, [b,restricted]);
  assert.deepEqual(writes[0].slice(0,2), ['all',JSON.stringify([b,restricted])]);
  for (const changed of [{company_access_mode:'all'}, {company_access_mode:'selected', company_cnpjs:'[]'}]) {
    Object.assign(row, changed);
    await assert.rejects(store.updateUser(row.id,changes,admin,{expectedCompanyAccess}), { status:409, code:'STALE_COMPANY_ACCESS' });
  }
  assert.equal(writes.length, 1);
});

test('edição individual pela ficha respeita o modo herdado e os participantes da regra atual', async () => {
  const store = new PlatformMySqlStore({});
  let mode = 'all', denied = false, writes = 0;
  const db = { execute: async (sql, args) => {
    if (sql.startsWith('SELECT id FROM platform_companies')) return [[{id:'empresa'}]];
    if (sql.startsWith('SELECT 1 AS denied')) return [denied && args[0] === member._id ? [{denied:1}] : []];
    if (sql.startsWith('SELECT role, active')) {
      assert.match(sql,/company_access_mode.*FOR UPDATE/);
      return [[{ role:'member', active:1, company_access_mode:mode, company_cnpjs:'[]' }]];
    }
    assert.match(sql, /^(UPDATE platform_users|INSERT INTO platform_audit)/);
    writes++;
    return [{}];
  }};
  store.transaction = work => work(db);
  assert.equal(await store.setCompanyAccess(a,member._id,false,admin._id),'all');
  mode = 'selected';
  denied = true;
  assert.equal(await store.setCompanyAccess(a,member._id,true,admin._id),'restricted');
  assert.equal(writes,0);
  denied = false;
  assert.equal(await store.setCompanyAccess(a,member._id,true,admin._id),true);
  assert.equal(writes,2);
});

test('crescimento da carteira filtra por CNPJ ou responsável e aplica sigilo a cadastros vinculados e avulsos', async () => {
  const queries = [];
  const store = new PlatformMySqlStore({ execute: async (sql, args) => { queries.push([sql,args]); return [[]]; } });
  await store.companyRegistrationsByMonth({ ...member, companyCnpjs:[a] });
  await store.companyRegistrationsByMonth({ ...member, companyAccessMode:'all' });
  assert.match(queries[0][0], /companies\.cnpj IN \(\?\) OR EXISTS .*platform_client_responsibles/);
  assert.deepEqual(queries[0][1], [a,member._id,member._id]);
  assert.doesNotMatch(queries[1][0], /platform_client_responsibles/);
  assert.deepEqual(queries[1][1], [member._id]);
  for (const [sql] of queries) {
    assert.match(sql,/p\.client_type='pj' AND p\.fiscal_cnpj IS NULL/);
    assert.match(sql,/r\.client_id=companies\.id[\s\S]*m\.user_id=\?/);
  }
});

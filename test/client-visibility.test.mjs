import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hydrateCompanyVisibility, listVisibility, readVisibility, saveVisibility, validateVisibility, visibleIdentity } from '../src/clients/visibility.mjs';
import { canAccessCompany, companyScope, publicUser } from '../src/platform/policy.mjs';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { createFiscalReader } from '../src/clients/fiscal-reader.mjs';

const company = { id: randomUUID(), cnpj: '11222333000181' };
const open = { id: randomUUID(), cnpj: '04252011000110' };
const employee = { _id: randomUUID(), active: true, role: 'member', companyCnpjs: [company.cnpj, open.cnpj], moduleGrants: { fiscal: 'view' } };

test('a mesma restrição remove o CNPJ da carteira e dos dados de sessão inclusive para administradores', async () => {
  const db = { execute: async (sql, [id]) => {
    assert.equal(id, employee._id);
    if (sql.startsWith('SELECT c.cnpj')) return [[{ cnpj: open.cnpj }]];
    return [[{ client_id: company.id, document: company.cnpj, cnpj: company.cnpj }]];
  } };
  for (const role of ['member', 'admin']) {
    const scoped = await hydrateCompanyVisibility(db, { ...employee, role });
    assert.deepEqual(companyScope(scoped), [open.cnpj]);
    assert.deepEqual(publicUser(scoped).companyCnpjs, [open.cnpj]);
    assert.equal(publicUser(scoped).hiddenCompanyIds, undefined);
    assert.equal(canAccessCompany(scoped, company.cnpj), false);
    assert.equal(canAccessCompany(scoped, open.cnpj), true);
    assert.equal(visibleIdentity(scoped, company.id.toUpperCase()), false);
    assert.equal(visibleIdentity(scoped, company.cnpj), false);
  }
});

test('a lista pode ficar vazia e as revisões e participantes inválidos são recusados', () => {
  const body = { restricted: true, revision: 'open', memberIds: [] };
  assert.deepEqual(validateVisibility(body), body);
  for (const fields of [{ restricted: 1 }, { revision: '' }, { memberIds: ['x'] }, { memberIds: [employee._id, employee._id] },
    { restricted: false, memberIds: [employee._id] }]) {
    assert.throws(() => validateVisibility({ ...body, ...fields }), { status: 400 });
  }
});

test('os caminhos diretos de um cliente oculto falham antes de ler ou modificar os dados', async () => {
  const router = createClientAdminRouter({});
  const fiscal = createFiscalReader({});
  const user = { ...employee, role: 'admin', hiddenCompanyIds: [company.id], hiddenCompanyDocuments: [company.cnpj], hiddenCompanyCnpjs: [company.cnpj] };
  for (const [method, route] of [
    ['GET', '/clients/' + company.cnpj], ['PATCH', '/clients/' + company.id], ['GET', '/clients/' + company.id + '/consultas/cnds'],
    ['POST', '/clients/' + company.id + '/reactivate'], ['GET', '/clients/' + company.id + '/fiscal-certificate'],
    ['POST', '/clients/' + company.id + '/access/reset'], ['GET', '/clients/app/' + company.id + '/financeiro'],
  ]) {
    await assert.rejects(router.handleHttp({ route, user, req: { method } }), { status: 404 });
  }
  for (const key of [company.id, company.cnpj]) {
    await assert.rejects(fiscal({ route: '/fiscal/companies/' + key + '/documents', user, req: { method: 'GET' } }), { status: 404 });
  }
  for (const route of ['/clients/visibility', '/clients/' + company.id + '/visibility']) {
    await assert.rejects(router.handleHttp({ route, req: { method: 'GET' }, user: employee,
      requireAdmin: () => { throw Object.assign(Error('Restrito'), { status: 403 }); } }), { status: 403 });
  }
});


test('admin excluído não descobre a regra, não pode se incluir nem desfazer uma seleção vazia', async () => {
  const manager = randomUUID(), outsider = randomUUID(), selected = randomUUID(), revision = randomUUID();
  let members = [selected];
  const executor = { execute: async (sql, args) => {
    if (sql.includes('viewer.user_id IS NOT NULL AS visible')) {
      assert.match(sql, /WHERE r.manager_id=\? OR viewer.user_id IS NOT NULL/);
      return [args[1] === manager || members.includes(args[0]) ? [{ id: company.id, visible: Number(members.includes(args[0])), name: null }] : []];
    }
    if (sql.startsWith('SELECT r.revision')) return [(members.length ? members : [null]).map(user_id => ({ revision, manager_id: manager, user_id }))];
    if (sql.startsWith('SELECT u.id,u.name,u.email,p.username')) return [[{ id: selected, name: 'Financeiro', username: 'financeiro', email: null }]];
    throw Error('Consulta ou alteração inesperada');
  } };
  const clients = { pool: executor, platformStore: { transaction: fn => fn(executor) }, find: async () => company };
  const outsiderAdmin = { _id: outsider, role: 'admin', active: true };
  const getIndex = id => listVisibility(clients, { ...outsiderAdmin, _id: id });
  assert.deepEqual((await getIndex(outsider)).companies, []);
  assert.deepEqual((await getIndex(manager)).companies, [{ id: company.id, visible: false, name: null }]);
  assert.equal((await readVisibility(executor, company.id, selected)).people[0].username, 'financeiro');
  for (const empty of [false, true]) {
    if (empty) members = [];
    await assert.rejects(readVisibility(executor, company.id, outsider), {status: 404});
    await assert.rejects(saveVisibility(clients, company.id, {restricted: true, memberIds: [outsider], revision}, outsider), {status: 404});
    await assert.rejects(saveVisibility(clients, company.id, {restricted: false, memberIds: [], revision}, outsider), {status: 404});
    assert.equal((await readVisibility(executor, company.id, manager)).restricted, true);
  }
});

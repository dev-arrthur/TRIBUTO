import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { ApiError } from '../src/api/validation.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';

const open = '11222333000181';
const hidden = '04252011000110';

function fixture(role = 'admin') {
  const actor = { _id: randomUUID(), name: 'Gestor teste', role, active: true, companyAccessMode: 'all',
    companyCnpjs: [], moduleGrants: {}, resourceGrants: { clients: { read: true, edit: true } },
    hiddenCompanyCnpjs: [hidden], hiddenCompanyDocuments: [hidden], hiddenCompanyIds: [], visibleCompanyCnpjs: [open] };
  const users = new Map([[actor._id, actor]]);
  const calls = [];
  const store = {
    findSession: async () => ({ userId: actor._id, csrfToken: 'csrf-local' }),
    findUserById: async id => users.get(id), getUserProfile: async () => null,
    listUsers: async () => [...users.values()], companyExists: async key => [open, hidden].includes(key),
    getCompany: async key => ({ cnpj: key, name: 'Empresa', active: true }),
    createUser: async value => { users.set(value._id, value); return value.username; },
    updateUser: async (id, changes, viewer, options) => {
      calls.push({changes, viewer, options});
      const saved = {...users.get(id), ...changes};
      users.set(id, saved);
      return saved;
    },
    audit: async () => {},
  };
  const router = createPlatformRouter({ store });
  async function call(path, method = 'GET', data, csrf = 'csrf-local') {
    const req = Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]);
    req.method = method;
    req.url = '/v1/platform' + path;
    req.headers = { cookie: 'tributo_session=' + 'a'.repeat(64), 'x-csrf-token': csrf, 'content-type': 'application/json' };
    const response = {};
    const res = { writeHead: code => { response.status = code; }, end: text => { response.body = JSON.parse(text); } };
    await router(req, res, req.url);
    return response;
  }
  return { actor, store, users, calls, call };
}

test('cadastro e edição de modo all preservam papel, módulos e seleção anterior', async () => {
  const { users, calls, call } = fixture();
  const original = { name: 'Pessoa', moduleGrants: { fiscal: 'view' }, companyCnpjs: [open] };
  const created = await call('/users', 'POST', original);
  assert.equal(created.status, 201);
  assert.equal(created.body.user.companyAccessMode, 'selected');
  const path = '/users/' + created.body.user.id;
  const all = await call(path, 'PATCH', { companyAccessMode: 'all', expectedCompanyAccess: { companyAccessMode: 'selected', companyCnpjs: [open] } });
  assert.equal(all.status, 200);
  assert.equal(all.body.user.role, 'member');
  assert.equal(all.body.user.companyAccessMode, 'all');
  assert.deepEqual(all.body.user.companyCnpjs, [open]);
  assert.deepEqual(all.body.user.moduleGrants, original.moduleGrants);
  assert.deepEqual(calls[0].changes, { companyAccessMode: 'all' });
  assert.deepEqual(calls[0].options.expectedCompanyAccess, { companyAccessMode: 'selected', companyCnpjs: [open] });
  assert.equal((await call(path)).body.user.companyAccessMode, 'all');
  assert.equal((await call('/users')).body.users.find(person => person.id === created.body.user.id).companyAccessMode, 'all');
  assert.equal((await call(path, 'PATCH', { name: 'Novo nome' })).body.user.companyAccessMode, 'all');
  assert.deepEqual(calls[1].changes, { name: 'Novo nome' });
  const selected = await call(path, 'PATCH', { companyAccessMode: 'selected' });
  assert.deepEqual(selected.body.user.companyCnpjs, [open]);
  const broad = await call('/users', 'POST', { companyAccessMode: 'all' });
  assert.equal(broad.status, 201);
  assert.equal(users.get(broad.body.user.id).companyAccessMode, 'all');
  assert.equal(users.get(broad.body.user.id).role, 'member');
});

test('o modo da carteira nunca permite a um membro gerenciar seu próprio acesso ou o de colegas', async () => {
  const { actor, users, call } = fixture('member');
  for (const [path, method] of [['/users', 'POST'], ['/users', 'GET'], ['/users/' + actor._id, 'PATCH'],
    ['/companies/' + open + '/access/' + actor._id, 'PATCH']]) {
    const result = await call(path, method, method === 'GET' ? undefined : { role: 'admin', companyAccessMode: 'all', hasAccess: true });
    assert.equal(result.status, 403);
  }
  assert.equal(users.size, 1);
  assert.equal(users.get(actor._id).role, 'member');
});

test('validação mantém controle de CSRF, sigilo e versão das escolhas', async () => {
  const { actor, store, call, calls } = fixture();
  const path = '/users/' + actor._id;
  assert.equal((await call(path, 'PATCH', { companyAccessMode: 'all' }, 'incorreto')).body.error, 'CSRF');
  for (const invalid of [true, null, '', [], 'administrator']) {
    assert.equal((await call('/users', 'POST', { companyAccessMode: invalid })).status, 400);
    assert.equal((await call(path, 'PATCH', { companyAccessMode: invalid })).status, 400);
  }
  assert.equal((await call(path, 'PATCH', { companyAccessMode: 'all', companyCnpjs: [hidden] })).body.error, 'UNKNOWN_COMPANY');
  for (const expected of [[], { companyAccessMode: 'all' }, { companyAccessMode: 'all', companyCnpjs: [open, open] }]) {
    assert.equal((await call(path, 'PATCH', { companyAccessMode: 'all', expectedCompanyAccess: expected })).status, 400);
  }
  assert.equal(calls.length, 0);
  store.updateUser = async () => { throw new ApiError(409, 'STALE_COMPANY_ACCESS', 'Reabra a carteira.'); };
  const stale = await call(path, 'PATCH', { companyAccessMode: 'selected', expectedCompanyAccess: { companyAccessMode: 'all', companyCnpjs: [] } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'STALE_COMPANY_ACCESS');
});

test('a ficha da empresa distingue seleção manual de acesso global e respeita restrições', async () => {
  const { store, call } = fixture();
  const person = { _id: randomUUID(), name: 'Colaborador', role: 'member', active: true };
  store.listUsers = async ({ companyCnpj }) => {
    assert.equal(companyCnpj, open);
    return [
      { ...person, companyAccessMode: 'all', companyCnpjs: [], visibleCompanyCnpjs: [open] },
      { ...person, _id: randomUUID(), companyCnpjs: [open], active: false },
    ];
  };
  const path = '/companies/' + open;
  const detail = await call(path);
  assert.equal(detail.status, 200);
  const [all, inactive] = detail.body.members;
  assert.deepEqual([all.companyAccessMode, all.hasAccess, all.hasExplicitAccess], ['all', true, false]);
  assert.deepEqual([inactive.companyAccessMode, inactive.hasAccess, inactive.hasExplicitAccess], ['selected', false, true]);
  for (const [result, code] of [['all', 'COMPANY_ACCESS_INHERITED'], ['restricted', 'COMPANY_ACCESS_RESTRICTED']]) {
    store.setCompanyAccess = async () => result;
    const response = await call(path + '/access/' + person._id, 'PATCH', { hasAccess: false });
    assert.equal(response.status, 409);
    assert.equal(response.body.error, code);
  }
  assert.equal((await call('/companies/' + hidden)).status, 404);
});

test('crescimento recebe a conta autenticada para aplicar o mesmo escopo da carteira', async () => {
  const { actor, store, call } = fixture('member');
  actor.moduleGrants['sucesso-do-cliente'] = 'view';
  store.companyRegistrationsByMonth = async account => {
    assert.equal(account._id, actor._id);
    assert.deepEqual(account.hiddenCompanyCnpjs, [hidden]);
    assert.equal(account.companyAccessMode, 'all');
    return [{ month: '2026-11', registrations: 3 }];
  };
  assert.equal((await call('/sucesso-do-cliente/crescimento')).body.months[0].registrations, 3);
});

test('sessão existente ganha a carteira permitida ao alternar o modo e volta à seleção manual', async () => {
  const { actor, users, store, call } = fixture();
  const additional = '00000000000191';
  const member = { _id: randomUUID(), role: 'member', active: true, companyCnpjs: [open], companyAccessMode: 'selected',
    moduleGrants: {}, resourceGrants: {}, email: 'pessoa@example.org', passwordHash: 'presente' };
  users.set(member._id, member);
  let sessionUser = actor._id;
  store.findSession = async () => ({ userId: sessionUser, csrfToken: 'csrf-local' });
  store.scopeUser = async user => ({ ...user, hiddenCompanyCnpjs: [hidden], hiddenCompanyDocuments: [hidden],
    visibleCompanyCnpjs: [open, additional] });
  store.listCompanies = async keys => [open, additional, hidden].filter(cnpj => keys === null || keys.includes(cnpj))
    .map(cnpj => ({ cnpj, name: 'Empresa de teste', active: true }));
  async function readCompanies() {
    sessionUser = member._id;
    const { body } = await call('/companies');
    return body.companies.map(item => item.cnpj);
  }
  async function change(mode) {
    sessionUser = actor._id;
    assert.equal((await call('/users/' + member._id, 'PATCH', { companyAccessMode: mode })).status, 200);
  }
  assert.deepEqual(await readCompanies(), [open]);
  await change('all');
  assert.deepEqual(await readCompanies(), [open, additional]);
  const session = (await call('/session')).body;
  assert.equal(session.user.role, 'member');
  assert.equal(session.user.companyAccessMode, 'all');
  assert.deepEqual(session.user.companyCnpjs, [open]);
  assert.equal((await call('/companies/' + additional + '/nfse')).status, 403);
  assert.equal((await call('/companies/' + hidden + '/nfse')).status, 404);
  await change('selected');
  assert.deepEqual(await readCompanies(), [open]);
});

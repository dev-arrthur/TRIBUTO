import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { validateBatch } from '../src/api/validation.mjs';
import { companyRoute, directoryUrl, clientUrl } from '../web/company-consultations.js';

const company = 'c694f747-2c95-403c-8c38-109a12d23886';
const record = '3bd881c2-a38b-4c48-9acc-db64abdb21ac';
const cnpj = '11222333000181';

test('cada consulta alcança a empresa e a etapa escolhidas por links compartilháveis', () => {
  for (const module of ['nfe', 'nfce', 'cte', 'nfse', 'cnds', 'tributarias', 'trabalhistas', 'contabeis', 'certificados']) {
    assert.deepEqual(companyRoute(directoryUrl(module).split('#')[1]), { view: 'companies', module });
    assert.deepEqual(companyRoute(clientUrl(company, 'modulos', module).split('#')[1]), { view: 'client-detail', key: company, step: 'modulos', module });
  }
  assert.equal(companyRoute('client-' + cnpj).step, 'dados');
  assert.equal(companyRoute('client-' + cnpj + '/aplicativo').step, 'aplicativo');
  assert.equal(companyRoute('companies/toString'), null);
  assert.equal(companyRoute('client-' + company + '/modulos/cnds/qualquer'), null);
});

test('consulta e edição de pendências exigem administração e escopo de empresa e categoria', async () => {
  const calls = [];
  const clients = {
    get: async id => id === company ? { id } : null,
    listFollowups: async (...args) => { calls.push(args); return { items: [], hasMore: false }; },
    createFollowup: async (...args) => { calls.push(args); return { id: record }; },
    updateFollowup: async (...args) => { calls.push(args); return { status: 'done' }; },
  };
  const router = createClientAdminRouter({ clients });
  const path = '/clients/' + company + '/pendencias/';
  function run(route, method = 'GET', input, role = 'admin', query = '') {
    return router.handleHttp({
      route, req: { url: route + query, method }, res: {}, user: { role, _id: 'actor' }, logger: console,
      readBody: async () => input, send: (_res, status, body) => ({ status, body }),
      requireAdmin: user => { if (user.role !== 'admin') throw new Error('Acesso restrito'); },
    });
  }
  await assert.rejects(run(path + 'cnds', 'GET', null, 'member'), /Acesso restrito/);
  await assert.rejects(run(path + 'fora'), err => err.status === 404);
  await assert.rejects(run(path.replace(company, record) + 'cnds'), err => err.status === 404);
  assert.equal((await run(path + 'cnds', 'GET', null, 'admin', '?page=2')).status, 200);
  assert.deepEqual(calls.pop(), [company, 'cnds', 2]);
  assert.equal((await run(path + 'cnds', 'POST', { title: 'Federal', due: '2027-02-28' })).status, 201);
  assert.deepEqual(calls.pop(), [company, 'cnds', { title: 'Federal', due: '2027-02-28', note: '' }, 'actor']);
  await assert.rejects(run(path + 'cnds', 'POST', { title: 'Federal', due: '2027-02-30' }), err => err.status === 400);
  await assert.rejects(run(path + 'cnds/' + record, 'PATCH', { status: 'surpresa' }), err => err.status === 400);
  assert.equal((await run(path + 'contabeis/' + record, 'PATCH', { status: 'done' })).status, 200);
  assert.deepEqual(calls.pop(), [company, 'contabeis', record, 'done', 'actor']);
});

test('CT-e aceita lotes de metadados de modelo 57 e recusa chaves de outros modelos', () => {
  const batch = {
    batchId: 'cte-000001', companyCnpj: cnpj, source: 'CTE', firstNsu: '1', lastNsu: '1',
    documents: [{ nsu: '1', documentKey: '1'.repeat(20) + '57' + '1'.repeat(22), eventType: 'cancelled' }],
  };
  assert.equal(validateBatch(batch).source, 'CTE');
  batch.documents[0].documentKey = '1'.repeat(44);
  assert.throws(() => validateBatch(batch), /modelo 57/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { ApiError, validateBatch } from '../src/api/validation.mjs';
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

test('consultas só leem dados da empresa vinculada e distinguem a coleta do histórico manual', async () => {
  const calls = [];
  const clients = {
    get: async id => id === company ? { id, type: 'pj', cnpj } : id === record ? { id, type: 'pf' } : null,
    listFollowups: async (...args) => { calls.push(args); return { items: [{ title: 'Arquivo antigo' }], hasMore: false }; },
    hasLegacyFollowups: async (id, category) => id === company && category === 'cnds',
    listCollectedConsultations: async (...args) => { calls.push(args); return { items: [], coverage: null, hasMore: false }; },
    listPortalDocuments: async (...args) => { calls.push(args); return { documents: [], hasMore: false }; },
    documentCoverage: async (...args) => { calls.push(args); return { status: 'never_collected' }; },
  };
  const certificates = { status: async id => { calls.push([id]); return { fileName: 'arquivo.p12' }; } };
  const router = createClientAdminRouter({ clients, certificates });
  const path = '/clients/' + company;
  function run(route, method = 'GET', query = '', role = 'admin') {
    return router.handleHttp({
      route, req: { url: route + query, method }, res: {}, user: { role, _id: 'actor', active: true, resourceGrants: { clients: { read: true } } }, logger: console,
      send: (_res, status, body) => ({ status, body }),
      requireAdmin: user => { if (user.role !== 'admin') throw new ApiError(403, 'FORBIDDEN', 'Acesso restrito'); },
    });
  }
  for (const category of ['cnds', 'tributarias', 'trabalhistas', 'contabeis']) {
    const result = await run(path + '/pendencias/' + category, 'GET', '?page=2&cnpj=00000000000000');
    assert.equal(result.body.origin, 'agent');
    assert.equal(result.body.legacyAvailable, category === 'cnds');
    assert.equal(result.body.coverage, null);
    assert.deepEqual(calls.pop(), [cnpj, category, 2]);
  }
  assert.equal((await run(path + '/pendencias/cnds', 'GET', '?historico=manual')).body.origin, 'manual');
  assert.deepEqual(calls.pop(), [company, 'cnds', 1]);
  for (const category of ['nfe', 'nfce', 'cte', 'nfse']) {
    const result = await run(path + '/consultas/' + category, 'GET', '?page=2&cnpj=00000000000000');
    assert.equal(result.body.coverage.status, 'never_collected');
    assert.deepEqual(calls.splice(0), [[cnpj, category.toUpperCase(), 2, 15], [cnpj, category.toUpperCase()]]);
  }
  assert.equal((await run(path + '/consultas/certificados')).body.certificate.fileName, 'arquivo.p12');
  assert.deepEqual(calls.pop(), [company]);
  for (const suffix of ['/pendencias/cnds', '/consultas/cte', '/consultas/certificados']) {
    await assert.rejects(run(path + suffix, 'GET', '', 'member'), {status: 403, code: 'FORBIDDEN'});
    await assert.rejects(run(path + suffix, 'POST'), { status: 405 });
    await assert.rejects(run(path + suffix + '/' + record, 'PATCH'), { status: 405 });
  }
  assert.equal((await run('/clients/' + record + '/pendencias/cnds')).body.linked, false);
  assert.equal((await run('/clients/' + record + '/consultas/nfe')).body.linked, false);
  assert.deepEqual(calls, []);
  await assert.rejects(run(path + '/pendencias/fora'), { status: 404 });
  await assert.rejects(run(path + '/pendencias/cnds', 'GET', '?page=0'), { status: 400 });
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../src/api/validation.mjs';
import { createFinanceRouter } from '../src/finance/routes.mjs';
import { IDS } from './finance-fixtures.mjs';

function harness(service = {}) {
  const router = createFinanceRouter(service);
  return async ({ path = '/status', method = 'GET', body = {}, user = { _id: IDS.user, active: true, role: 'admin' }, headers = {} } = {}) => {
    const output = { status: null, body: null, headers: null, bytes: null };
    const route = '/financeiro' + path.split('?')[0], req = { method, headers, url: '/v1/platform/financeiro' + path };
    const res = { writeHead(status, values) { output.status = status; output.headers = values; }, end(value) { output.bytes = value; } };
    await router.handleHttp({ req, res, route, user, readBody: async () => body, send(_res, status, data) { output.status = status; output.body = data; return true; } });
    return output;
  };
}
test('financial routes reject users without finance read access before touching services', async () => {
  let called = false; const request = harness({ status() { called = true; } });
  const result = await request({ user: { _id: IDS.user, active: true, role: 'member', moduleGrants: {} } });
  assert.equal(result.status, 403); assert.equal(called, false);
});
test('mutations require exactly a UUID idempotency key and do not expose arbitrary provider calls', async () => {
  let called = 0; const request = harness({ async mutate() { called++; return { operation: { status: 'succeeded' } }; } });
  const path = '/clients/' + IDS.client + '/receivables/' + IDS.record + '/boleto/generate';
  for (const headers of [{}, { 'idempotency-key': 'a' }, { 'idempotency-key': [randomUUID(), randomUUID()] }]) assert.equal((await request({ path, method: 'POST', headers })).status, 400);
  assert.equal(called, 0);
  assert.equal((await request({ path, method: 'POST', headers: { 'idempotency-key': randomUUID() } })).status, 200); assert.equal(called, 1);
  assert.equal((await request({ path: '/call', method: 'POST', body: { call: 'ExcluirCliente' } })).status, 404);
});
test('catalog and operation pagination reaches the service and duplicate parameters are rejected', async () => {
  const seen = []; const request = harness({ async catalogs(input) { seen.push(input); return { accounts: [] }; }, async operations(...args) { seen.push(args); return { items: [] }; } });
  await request({ path: '/clients/' + IDS.client + '/catalogs?page=3' }); assert.equal(seen[0].page, 3);
  await request({ path: '/clients/' + IDS.client + '/operations?page=2' }); assert.equal(seen[1][2].page, '2');
  assert.equal((await request({ path: '/clients/' + IDS.client + '/catalogs?page=1&page=2' })).status, 400);
});
test('detail and reconciliation endpoints preserve the selected company identifier', async () => {
  const seen = []; const request = harness({ async detail(...args) { seen.push(args); return { item: { id: IDS.record } }; }, async reconcile(...args) { seen.push(args); return { operation: { status: 'unknown' } }; } });
  const detail = await request({ path: '/clients/' + IDS.client + '/receivables/' + IDS.record }); assert.equal(detail.status, 200); assert.equal(seen[0][0], IDS.client);
  const reconcile = await request({ path: '/clients/' + IDS.client + '/operations/' + IDS.record + '/reconcile', method: 'POST' }); assert.equal(reconcile.status, 200); assert.equal(seen[1][0], IDS.client);
});
test('PDF/XML routes return no-store attachments and HEAD excludes bytes', async () => {
  const file = { bytes: Buffer.from('%PDF-1.7 test'), mimeType: 'application/pdf', fileName: 'boleto-' + IDS.record + '.pdf' };
  const request = harness({ async document(clientId, kind, id, format) { assert.equal(clientId, IDS.client); assert.equal(kind, 'receivables'); assert.equal(id, IDS.record); assert.equal(format, 'pdf'); return file; } });
  const path = '/clients/' + IDS.client + '/receivables/' + IDS.record + '/documents/pdf';
  const get = await request({ path }); assert.equal(get.status, 200); assert.equal(get.headers['cache-control'], 'private, no-store'); assert.equal(get.headers['x-content-type-options'], 'nosniff'); assert.match(get.headers['content-security-policy'], /sandbox/); assert.deepEqual(get.bytes, file.bytes);
  const head = await request({ path, method: 'HEAD' }); assert.equal(head.bytes, undefined); assert.equal(head.headers['content-length'], file.bytes.length);
});
test('errors never reveal provider raw content, database details or credential-bearing causes', async () => {
  const request = harness({ async status() { throw new Error('app_secret=NEVER_PRINT_THIS database password: TOPSECRET'); } });
  const result = await request(); assert.equal(result.status, 503); assert.equal(JSON.stringify(result).includes('NEVER_PRINT_THIS'), false);
  const unknown = harness({ async mutate() { const error = new ApiError(409, 'FINANCE_OPERATION_UNKNOWN', 'Concilie a operação.'); error.operation = { id: IDS.record, status: 'unknown' }; throw error; } });
  const response = await unknown({ path: '/clients/' + IDS.client + '/receivables', method: 'POST', headers: { 'idempotency-key': randomUUID() } });
  assert.equal(response.status, 409); assert.equal(response.body.operation.status, 'unknown');
});

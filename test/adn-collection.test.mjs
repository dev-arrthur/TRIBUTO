import test from 'node:test';
import assert from 'node:assert/strict';
import { AdnCollectionService, collectionSlots } from '../src/clients/adn-collection.mjs';
import { createFiscalReader } from '../src/clients/fiscal-reader.mjs';

test('agenda escolhe as 22h de São Paulo na virada do mês, ano e horário de verão', () => {
  for (const [instant, previous, next] of [
    ['2026-12-01T00:59:59Z', '2026-11-30T01:00:00Z', '2026-12-01T01:00:00Z'],
    ['2026-12-01T01:00:00Z', '2026-12-01T01:00:00Z', '2026-12-02T01:00:00Z'],
    ['2026-01-01T12:00:00Z', '2026-01-01T01:00:00Z', '2026-01-02T01:00:00Z'],
    ['2018-11-04T12:00:00Z', '2018-11-04T01:00:00Z', '2018-11-05T00:00:00Z'],
  ]) {
    const slots = collectionSlots(new Date(instant));
    assert.equal(slots.previous.toISOString(), new Date(previous).toISOString());
    assert.equal(slots.next.toISOString(), new Date(next).toISOString());
  }
});

test('rota manual exige administrador autorizado para a ficha, mesmo com acesso de leitura fiscal', async () => {
  const cnpj = '11222333000181', client = { id: 'e6ea4e70-1c73-4f1a-b37d-ba7e3c94eb5d', type: 'pj', cnpj };
  const collection = { status: 'queued' };
  const calls = [];
  const reader = createFiscalReader({ clients: { get: async () => client }, adnCollection: {
    request: async (...args) => calls.push(args),
    status: async () => collection,
  } });
  const route = '/fiscal/companies/' + client.id + '/collection';
  const member = { active: true, role: 'member', companyCnpjs: [cnpj], moduleGrants: { fiscal: 'view' } };
  const admin = { ...member, role: 'admin', _id: 'test-admin' };
  const call = (method, user, body = {}) => reader({ req: { method, url: route }, route, user,
    readBody: async () => body, send: (_res, status, result) => ({ status, ...result }) });
  assert.deepEqual(await call('GET', member), { status: 200, collection });
  await assert.rejects(call('POST', member), { status: 403 });
  await assert.rejects(call('POST', { ...member, companyCnpjs: [] }), { status: 404 });
  await assert.rejects(call('POST', admin, { cnpj: '00000000000000' }), { status: 400 });
  assert.deepEqual(calls, []);
  assert.deepEqual(await call('POST', admin), { status: 202, collection });
  assert.deepEqual(calls, [[client, 'test-admin']]);
});

test('falha preserva prazo de Retry-After e oculta detalhes internos do conector', async () => {
  const writes = [];
  const service = new AdnCollectionService({
    platformStore: { pool: { execute: async (...args) => writes.push(args) } },
    collectPage: async () => {
      throw Object.assign(new Error('HTTP privado e dado do cofre (HTTP_429)'), { retryAfterMs: 36 * 3600_000 });
    },
  });
  service.claim = async () => ({ clientId: 'client', companyCnpj: '11222333000181', token: 'lease', failures: 2 });
  assert.equal(await service.processOne(), true);
  assert.equal(writes.length, 1);
  const [sql, [state, failures, message, delay, , clientId, token]] = writes[0];
  assert.match(sql, /WHERE client_id=\? AND lease_token=\?/);
  assert.deepEqual([state, failures, delay, clientId, token], ['failed', 3, 36 * 3600, 'client', 'lease']);
  assert.equal(message, 'O ADN não concluiu a consulta (HTTP_429).');
});

test('consulta conjunta reconfere a programação de NFS-e sob bloqueio antes de registrar a solicitação', async () => {
  const service = new AdnCollectionService({
    certificates: { configured: true },
    platformStore: { transaction: callback => callback({ execute: async sql => {
      if (sql.includes('FROM platform_client_restrictions')) return [[]];
      assert.match(sql, /serviceInvoiceSchedule\.period/);
      assert.match(sql, /FOR UPDATE/);
      return [[{ id: 'cliente', service_period: 'disabled' }]];
    } }) },
  });
  await assert.rejects(service.request({id:'cliente',cnpj:'11222333000181'}, 'admin', {requireSchedule:true}),
    {code:'ADN_SCHEDULE_DISABLED'});
});

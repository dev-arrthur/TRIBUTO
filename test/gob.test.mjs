import test from 'node:test';
import assert from 'node:assert/strict';
import { createGobClient } from '../src/integrations/gob-client.mjs';
import { createGobRouter } from '../src/integrations/gob-routes.mjs';
import { gobCatalog, gobPanel } from '../src/integrations/gob-catalog.mjs';

const id = 'c694f747-2c95-403c-8c38-109a12d23886';
const cnpj = '11222333000181';
const other = '11222333000262';
const member = { role: 'member', active: true, companyCnpjs: [cnpj], moduleGrants: { fiscal: 'view' } };
const company = { id, name: 'Empresa de teste', document: cnpj, cnpj, active: true };
const account = { id: 'gob-local-account', sicCode: cnpj, name: 'Empresa de teste' };
const base = '/fiscal/gob/companies/' + id;
const send = (_res, _status, result) => result;
const request = (router, panel = 'cnd-federal', options = {}) => router({
  req: { method: options.method || 'GET', url: base + '/' + panel + (options.query || '') },
  route: base + '/' + panel, user: options.user || member, res: {}, send,
});
const requester = (query, configured = true) => ({ configured, query });

test('GOB permite apenas consultas fixas HTTPS, cabeçalho privado e paginação JSON validada', async () => {
  const key = 'chave-secreta-somente-no-teste';
  let seen;
  const client = createGobClient({ apiKey: key, fetchImpl: async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ total: 1, list: [account] }), { headers: { 'content-type': 'application/json' } });
  } });
  assert.equal(client.configured, true);
  assert.deepEqual(await client.query('Account', { maxSize: 2, where: [{ type: 'equals', attribute: 'sicCode', value: cnpj }] }), { total: 1, list: [account] });
  assert.equal(seen.init.method, 'GET');
  assert.equal(seen.init.redirect, 'error');
  assert.equal(seen.init.headers['X-Api-Key'], key);
  assert.equal(seen.url.origin, 'https://integracao.gob.com.br');
  assert.equal(seen.url.pathname, '/api/v1/Account');
  assert.equal(seen.url.href.includes(key), false);
  assert.equal(JSON.parse(seen.url.searchParams.get('searchParams')).where[0].value, cnpj);
  await assert.rejects(client.query('../Attachment/file/private', { maxSize: 1 }), { code: 'GOB_ENTITY_NOT_ALLOWED' });
});

test('GOB falhas não propagam chave/corpo remoto; recusa 403 tem cooldown sem repetição automática', async () => {
  const key = 'teste-chave-gob-confidencial';
  let attempts = 0;
  const client = createGobClient({ apiKey: key, fetchImpl: async () => {
    attempts++;
    return new Response(JSON.stringify({ detail: key, password: 'segredo-remoto' }), { status: 403 });
  } });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(client.query('Account', { maxSize: 1 }), failure => {
      assert.equal(failure.code, 'GOB_ACCESS_DENIED');
      if (i === 0) assert.equal(failure.retryAfterMs, undefined);
      else assert.ok(failure.retryAfterMs > 0 && failure.retryAfterMs <= 60_000);
      assert.equal(failure.status, 502);
      assert.doesNotMatch(JSON.stringify(failure) + failure.message, new RegExp(key + '|segredo-remoto'));
      return true;
    });
  }
  assert.equal(attempts, 1);
});

test('GOB limita tempo, tamanho e formato sem apresentar dados parciais como consulta completa', async () => {
  const key = 'teste-chave-segura-sem-rede';
  const delayed = createGobClient({ apiKey: key, timeoutMs: 10, fetchImpl: () => new Promise(() => {}) });
  await assert.rejects(delayed.query('Account', { maxSize: 1 }), { code: 'GOB_TIMEOUT' });
  const large = createGobClient({ apiKey: key, maxBytes: 1024, fetchImpl: async () => new Response('x'.repeat(2048)) });
  await assert.rejects(large.query('Account', { maxSize: 1 }), { code: 'GOB_RESPONSE_TOO_LARGE' });
  const invalid = createGobClient({ apiKey: key, fetchImpl: async () => new Response('{"list":[]}') });
  await assert.rejects(invalid.query('Account', { maxSize: 1 }), { code: 'GOB_INVALID_RESPONSE' });
});

test('GOB valida permissão e restrição atual antes de acessar cadastro local ou provedor', async () => {
  let reads = 0, upstream = 0;
  const router = createGobRouter({ clients: { get: async () => { reads++; return company; } }, requester: requester(async () => { upstream++; }) });
  await assert.rejects(request(router, 'cnd-federal', { user: { ...member, moduleGrants: {} } }), { status: 403 });
  await assert.rejects(request(router, 'cnd-federal', { user: { ...member, hiddenCompanyIds: [id] } }), { status: 404 });
  await assert.rejects(request(router, 'cnd-federal', { method: 'POST' }), { status: 405 });
  await assert.rejects(request(router, 'cnd-federal', { query: '?accountId=externo' }), { status: 400 });
  assert.equal(reads, 0);
  const hiddenAdmin = { ...member, role: 'admin', hiddenCompanyCnpjs: [cnpj] };
  await assert.rejects(request(router, 'cnd-federal', { user: hiddenAdmin }), { status: 404 });
  assert.equal(upstream, 0);
});

test('carteira Fiscal total vê o estado de PJ alfanumérica sem autorizar coleta ou leitura de PF', async () => {
  const client = { ...company, type: 'pj', cnpj: null, document: '12ABC345678901' };
  const user = { ...member, companyAccessMode: 'all', companyCnpjs: [], visibleCompanyCnpjs: [], moduleGrants: { fiscal: 'manage' } };
  const router = createGobRouter({ clients: { get: async () => client }, requester: requester(() => assert.fail('Consulta ao provedor')),
    collection: { status: async () => ({ status: 'unsupported' }), request: () => assert.fail('Coleta fora do escopo') } });
  assert.deepEqual(await request(router, 'collection', { user }), { status: 'unsupported', canCollect: false });
  await assert.rejects(request(router, 'collect', { user, method: 'POST' }), { status: 403 });
  await assert.rejects(request(router, 'collection', { user: { ...user, hiddenCompanyIds: [id] } }), { status: 404 });
  client.type = 'pf';
  client.document = '12345678901';
  await assert.rejects(request(router, 'collection', { user }), { status: 404 });
});

test('GOB usa documento completo e accountId confirmado para filial, obrigação e paginação', async () => {
  const calls = [];
  const router = createGobRouter({ clients: { get: async () => company }, requester: requester(async (entity, query) => {
    calls.push({ entity, query });
    if (entity === 'Account') return { total: 1, list: [account] };
    return { total: 60, list: [{ id: 'registro-local', accountId: account.id, idObrigacao: 11, status: 'Entregue', competencia: '2026-10',
      password: 'segredo', senha: 'nao-mostrar', arquivo: 'material privado', raw: { privateKey: 'privado' } }] };
  }) });
  const result = await request(router, 'federal-defis', { query: '?page=2&limit=25' });
  assert.equal(calls[0].query.where[0].attribute, 'sicCode');
  assert.equal(calls[0].query.where[0].value, cnpj);
  assert.equal(calls[1].entity, 'ObrigacoesAcessoriasReg');
  assert.deepEqual(calls[1].query.where, [{ type: 'equals', attribute: 'accountId', value: account.id }, { type: 'equals', attribute: 'idObrigacao', value: 11 }]);
  assert.equal(calls[1].query.offset, 25);
  assert.equal(result.total, 60);
  assert.equal(result.hasMore, true);
  assert.equal(result.available, true);
  assert.deepEqual(result.records[0].fields.map(item => item.label), ['Situação', 'Competência', 'Identificador da obrigação']);
  assert.doesNotMatch(JSON.stringify(result), /segredo|nao-mostrar|material privado|privateKey/);

  const cross = createGobRouter({ clients: { get: async () => ({ ...company, cnpj: other, document: other }) }, requester: requester(async () => assert.fail('no upstream')) });
  await assert.rejects(request(cross), { status: 404 });
});

test('GOB rejeita filtros ignorados e relações ausentes em vez de revelar outro cliente', async () => {
  for (const returned of [{ id: 'other', accountId: 'foreign' }, { id: 'unscoped' }, { id: 'bad-obligation', accountId: account.id, idObrigacao: 12 }]) {
    const router = createGobRouter({ clients: { get: async () => company }, requester: requester(async entity => entity === 'Account'
      ? { total: 1, list: [account] } : { total: 1, list: [returned] }) });
    await assert.rejects(request(router, 'federal-defis'), { code: 'GOB_SCOPE_UNVERIFIED' });
  }
  const unscopedAccount = createGobRouter({ clients: { get: async () => company }, requester: requester(async () => ({ total: 1, list: [{ ...account, sicCode: other }] })) });
  await assert.rejects(request(unscopedAccount), { code: 'GOB_SCOPE_UNVERIFIED' });
});

test('GOB distingue falta de configuração, vínculo ausente/ambíguo e consultas não oferecidas', async () => {
  for (const [response, status] of [[{ total: 0, list: [] }, 'unmatched'], [{ total: 2, list: [account, { ...account, id: 'duplicate' }] }, 'ambiguous']]) {
    const router = createGobRouter({ clients: { get: async () => company }, requester: requester(async () => response) });
    const result = await request(router);
    assert.equal(result.status, status);
    assert.equal(result.available, false);
  }
  const inactive = createGobRouter({ clients: { get: async () => company }, requester: requester(async () => assert.fail('no key, no network'), false) });
  assert.equal((await request(inactive)).status, 'not_configured');
  for (const panel of ['parcelamento-mei', 'simples-exclusao', 'credenciais', 'notas-nfe']) assert.equal((await request(inactive, panel)).status, 'unsupported');
  assert.equal(new Set(gobCatalog.map(item => item.id)).size, gobCatalog.length);
  assert.equal(gobPanel('federal-defis').obligation, 11);
  assert.equal(gobPanel('inventado'), undefined);
});

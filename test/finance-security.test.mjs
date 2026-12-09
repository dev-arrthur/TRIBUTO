import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFinanceConfig, createFinanceCipher } from '../src/finance/config.mjs';
import { createOmieClient } from '../src/finance/omie-client.mjs';
import { assertCustomer, normalizeReceivable, normalizeNfse, publicRecord, verifyNfseXml } from '../src/finance/mapping.mjs';
import { receivablePayload, serviceOrderPayload } from '../src/finance/payloads.mjs';
import { receivableInput, serviceOrderInput, cancellationInput } from '../src/finance/validation.mjs';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const credentials = { appKey: 'testkey123456789', appSecret: 'testsecret123456789' };
const scope = { customerCode: 123, document: '11222333000181', issuerDocument: '11444777000161' };
const receivable = { codigo_cliente_fornecedor: 123, codigo_lancamento_omie: 987, status_titulo: 'A VENCER', valor_documento: 152.75,
  data_vencimento: '20/12/2026', data_previsao: '20/12/2026', codigo_categoria: '1.01.02', id_conta_corrente: 555,
  codigo_lancamento_integracao: 'MAX-TEST', numero_documento: 'DOC1', observacao: 'Honorários', boleto: { cGerado: 'S' }, codigo_barras_ficha_compensacao: '1234567890' };
const nfse = { Cabecalho: { nCodNF: 567, nCodigoCliente: 123, cCNPJDestinatario: scope.document, cCNPJEmissor: scope.issuerDocument,
  cStatusNFSe: 'F', nNumeroNFSe: '42', nValorNFSe: 152.75, cAmbienteNFSe: 'P' }, OrdemServico: { nCodigoOS: 111 }, Emissao: { cDataEmissao: '09/12/2026' } };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('finance configuration never prevents startup without a valid dedicated 256-bit key', () => {
  for (const value of [undefined, '', 'x', 'a'.repeat(64), randomBytes(16).toString('base64')]) {
    const config = readFinanceConfig({ OMIE_CREDENTIALS_ENCRYPTION_KEY: value }); assert.equal(config.configured, false); assert.equal(config.encryptionKey, null);
  }
  const config = readFinanceConfig({ OMIE_CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64') });
  assert.equal(config.configured, true); assert.equal(config.encryptionKey.length, 32);
});
test('finance credentials use authenticated randomized encryption bound to the connection', () => {
  const cipher = createFinanceCipher(randomBytes(32)), envelope = cipher.encrypt(credentials, A);
  assert.notEqual(envelope, cipher.encrypt(credentials, A)); assert.equal(envelope.includes(credentials.appSecret), false);
  assert.deepEqual(cipher.decrypt(envelope, A), credentials);
  assert.throws(() => cipher.decrypt(envelope, B), { code: 'FINANCE_CREDENTIALS_UNAVAILABLE' });
  assert.throws(() => cipher.decrypt(envelope.slice(0, -3) + 'xxx', A), { code: 'FINANCE_CREDENTIALS_UNAVAILABLE' });
  assert.throws(() => createFinanceCipher(randomBytes(32)).decrypt(envelope, A), { code: 'FINANCE_CREDENTIALS_UNAVAILABLE' });
});
test('Omie client fixes destination/method and keeps credentials out of URL and headers', async () => {
  const calls = [];
  const client = createOmieClient({ ...credentials, fetchImpl: async (...args) => { calls.push(args); return json({ pagina: 1, total_de_paginas: 0, conta_receber_cadastro: [] }); } });
  await client.call('receivables', { pagina: 1, filtrar_cliente: 123 });
  assert.equal(calls[0][0], 'https://app.omie.com.br/api/v1/financas/contareceber/');
  assert.deepEqual(JSON.parse(calls[0][1].body), { call: 'ListarContasReceber', app_key: credentials.appKey, app_secret: credentials.appSecret, param: [{ pagina: 1, filtrar_cliente: 123 }] });
  assert.equal(JSON.stringify(calls[0][1].headers).includes(credentials.appSecret), false);
  await assert.rejects(client.call('http://evil.invalid', {}), { code: 'FINANCE_INVALID_METHOD' }); assert.equal(calls.length, 1);
});
test('read-only transient errors can retry, financial writes never retry', async () => {
  let reads = 0, writes = 0;
  const readClient = createOmieClient({ ...credentials, sleep: async () => {}, fetchImpl: async () => { if (++reads === 1) throw new Error('network'); return json({ codigo_cliente_omie: 123 }); } });
  await readClient.call('customer', { codigo_cliente_omie: 123 }); assert.equal(reads, 2);
  const writeClient = createOmieClient({ ...credentials, sleep: async () => {}, fetchImpl: async () => { writes++; throw new Error('timeout with app_secret=' + credentials.appSecret); } });
  await assert.rejects(writeClient.call('generateBoleto', { nCodTitulo: 987 }), error => error.ambiguous === true && !JSON.stringify(error).includes(credentials.appSecret));
  assert.equal(writes, 1);
});
test('ambiguous malformed write responses are retained as unknown, explicit rejection is definitive', async () => {
  const bad = createOmieClient({ ...credentials, fetchImpl: async () => new Response('<html>gateway</html>') });
  await assert.rejects(bad.call('issueServiceOrder', { nCodOS: 1 }), error => error.code === 'FINANCE_OMIE_RESPONSE' && error.ambiguous);
  const rejected = createOmieClient({ ...credentials, fetchImpl: async () => json({ cCodStatus: '9999', cDesStatus: credentials.appSecret }) });
  await assert.rejects(rejected.call('cancelBoleto', { nCodTitulo: 1 }), error => error.code === 'FINANCE_OMIE_REJECTED' && !error.ambiguous && !JSON.stringify(error).includes(credentials.appSecret));
});
test('a missing entity never becomes an empty collection; only explicit list-empty results do', async () => {
  const missing = createOmieClient({ ...credentials, fetchImpl: async () => json({ faultcode: 'SOAP-ENV:Client-999', faultstring: 'Cliente não encontrado' }, 500) });
  await assert.rejects(missing.call('receivables', { pagina: 1 }), { code: 'FINANCE_OMIE_NOT_FOUND' });
  const empty = createOmieClient({ ...credentials, fetchImpl: async () => json({ faultcode: 'SOAP-ENV:Client-5113', faultstring: 'ERROR: Não existem registros para a página [1]!' }, 500) });
  await assert.rejects(empty.call('receivables', { pagina: 1 }), { code: 'FINANCE_OMIE_EMPTY' });
  await assert.rejects(empty.call('customer', { codigo_cliente_omie: 123 }), error => error.code !== 'FINANCE_OMIE_EMPTY');
  await assert.rejects(empty.call('receivables', { pagina: 2 }), error => error.code !== 'FINANCE_OMIE_EMPTY');
});
test('document downloads reject SSRF URLs and cross-host redirects without exposing credentials', async () => {
  let calls = 0;
  const client = createOmieClient({ ...credentials, fetchImpl: async (url, options) => {
    calls++; assert.equal(options.headers.authorization, undefined); assert.equal(options.body, undefined);
    return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret' } });
  } });
  for (const url of ['http://app.omie.com.br/a', 'https://omie.com.br.evil.test/a', 'https://user:pass@app.omie.com.br/a', 'https://169.254.169.254/latest']) {
    await assert.rejects(client.download(url, 'pdf'), { code: 'FINANCE_DOCUMENT_HOST' });
  }
  assert.equal(calls, 0);
  await assert.rejects(client.download('https://app.omie.com.br/document.pdf', 'pdf'), { code: 'FINANCE_DOCUMENT_HOST' }); assert.equal(calls, 1);
});
test('document downloads check content signature and size rather than trusting HTTP content type', async () => {
  const html = createOmieClient({ ...credentials, fetchImpl: async () => new Response('<script>bad</script>', { headers: { 'content-type': 'application/pdf' } }) });
  await assert.rejects(html.download('https://app.omie.com.br/a.pdf', 'pdf'), { code: 'FINANCE_DOCUMENT_INVALID' });
  const huge = createOmieClient({ ...credentials, fetchImpl: async () => new Response('%PDF-', { headers: { 'content-length': String(20 * 1024 * 1024) } }) });
  await assert.rejects(huge.download('https://app.omie.com.br/a.pdf', 'pdf'), { code: 'FINANCE_DOCUMENT_INVALID' });
  const valid = createOmieClient({ ...credentials, fetchImpl: async () => new Response('%PDF-1.7\nfixture') });
  assert.equal((await valid.download('https://app.omie.com.br/a.pdf', 'pdf')).subarray(0, 5).toString(), '%PDF-');
});
test('customer and financial documents require the exact validated recipient and issuer', () => {
  assert.deepEqual(assertCustomer({ codigo_cliente_omie: 123, cnpj_cpf: '11.222.333/0001-81', razao_social: 'Cliente' }, scope), { code: 123, document: scope.document, name: 'Cliente' });
  assert.throws(() => assertCustomer({ codigo_cliente_omie: 123, cnpj_cpf: scope.issuerDocument }, scope), { code: 'FINANCE_COMPANY_MISMATCH' });
  assert.throws(() => normalizeReceivable({ ...receivable, codigo_cliente_fornecedor: 999 }, scope), { code: 'FINANCE_COMPANY_MISMATCH' });
  assert.equal(normalizeNfse(nfse, scope).data.amountCents, 15275);
  for (const field of ['cCNPJDestinatario', 'cCNPJEmissor']) assert.throws(() => normalizeNfse({ ...nfse, Cabecalho: { ...nfse.Cabecalho, [field]: '19131243000197' } }, scope), { code: 'FINANCE_COMPANY_MISMATCH' });
});
test('partial receipts retain total and warning for the customer, never a misleading payment line', () => {
  const record = normalizeReceivable({ ...receivable, status_titulo: 'PAGTO PARCIAL' }, scope);
  const item = publicRecord({ ...record, id: A }, { portal: true });
  assert.equal(item.partiallyPaid, true); assert.equal(item.totalCents, 15275); assert.equal(item.amountCents, 15275); assert.equal(item.digitableLine, '');
  assert.equal(item.integrationCode, undefined); assert.equal(item.accountCode, undefined); assert.equal(item.customerCode, undefined);
  assert.equal(normalizeReceivable({ ...receivable, status_titulo: 'RECEBIDO' }, scope).data.digitableLine, '');
});
test('NFS-e XML checks recipient context and rejects XXE, wrong recipients and incidental CNPJ mentions', () => {
  const correct = `<CompNfse><Nfse><InfNfse><TomadorServico><IdentificacaoTomador><CpfCnpj><Cnpj>${scope.document}</Cnpj></CpfCnpj></IdentificacaoTomador></TomadorServico></InfNfse></Nfse></CompNfse>`;
  assert.equal(verifyNfseXml(Buffer.from(correct), scope.document).toString(), correct);
  assert.throws(() => verifyNfseXml(correct.replace(scope.document, scope.issuerDocument), scope.document), { code: 'FINANCE_COMPANY_MISMATCH' });
  assert.throws(() => verifyNfseXml(`<nfse><Descricao>${scope.document}</Descricao></nfse>`, scope.document), { code: 'FINANCE_COMPANY_MISMATCH' });
  assert.throws(() => verifyNfseXml('<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><x>&a;</x>', scope.document), { code: 'FINANCE_OMIE_RESPONSE' });
});
test('receivable edit sends a minimal whitelisted patch and cannot trigger settlement or change customer', () => {
  assert.deepEqual(receivablePayload({ description: 'Corrigido' }, scope, { externalId: '987' }), { codigo_lancamento_omie: 987, codigo_cliente_fornecedor: 123, observacao: 'Corrigido' });
  for (const field of ['baixar_documento', 'codigo_cliente_fornecedor', 'call', 'status', 'credentials']) assert.throws(() => receivableInput({ [field]: true }, true), { code: 'FINANCE_INVALID_INPUT' });
  assert.throws(() => receivableInput({ dueDate: '2026-02-30' }, true), { code: 'FINANCE_INVALID_INPUT' });
  assert.throws(() => receivableInput({ amountCents: 10.5 }, true), { code: 'FINANCE_INVALID_INPUT' });
});
test('service-order creation is a draft, uses registered services and disables automatic messages', () => {
  const input = { description: 'Consultoria', expectedDate: '2026-12-20', categoryCode: '1.01.02', accountCode: 555, paymentTermsCode: '000', items: [{ serviceCode: 12, quantity: 2, unitAmountCents: 15000 }] };
  const payload = serviceOrderPayload(input, scope, { integrationCode: 'MAX-safe' });
  assert.equal(payload.Cabecalho.cEtapa, '10'); assert.equal(payload.Cabecalho.nCodCli, 123); assert.equal(payload.ServicosPrestados[0].nValUnit, 150);
  assert.ok(Object.values(payload.Email).every(value => value === 'N')); assert.equal(payload.ServicosPrestados[0].impostos, undefined);
  assert.throws(() => serviceOrderInput({ ...input, items: [{ ...input.items[0], impostos: { nAliqISS: 0 } }] }), { code: 'FINANCE_INVALID_INPUT' });
  assert.throws(() => serviceOrderInput({ ...input, paymentTermsCode: '999' }), { code: 'FINANCE_INVALID_INPUT' });
});
test('cancellation requires an auditable reason and does not accept provider switches', () => {
  assert.throws(() => cancellationInput({ reason: 'x' }), { code: 'FINANCE_INVALID_INPUT' });
  assert.throws(() => cancellationInput({ reason: 'Solicitação duplicada', cCancelarNfse: 'S' }), { code: 'FINANCE_INVALID_INPUT' });
  assert.deepEqual(cancellationInput({ reason: ' Solicitação duplicada ' }), { reason: 'Solicitação duplicada' });
});

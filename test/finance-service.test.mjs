import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../src/api/validation.mjs';
import { OmieError } from '../src/finance/omie-client.mjs';
import { financeFixture, IDS, CNPJ, ISSUER, createInput } from './finance-fixtures.mjs';

test('successful duplicate idempotency key returns original result without dispatching again', async () => {
  const f = financeFixture(), key = randomUUID();
  const first = await f.service.mutate(IDS.client, 'receivables', 'create', null, f.user, createInput(), key);
  const second = await f.service.mutate(IDS.client, 'receivables', 'create', null, f.user, createInput(), key);
  assert.deepEqual(second, first); assert.equal(f.calls.filter(x => x.action === 'createReceivable').length, 1);
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'create', null, f.user, { ...createInput(), amountCents: 20000 }, key), { code: 'FINANCE_IDEMPOTENCY_CONFLICT' });
});
test('ambiguous emission locks the record across retries and new idempotency keys', async () => {
  const f = financeFixture({ call(action) { if (action === 'generateBoleto') throw new OmieError('FINANCE_OMIE_UNAVAILABLE', { ambiguous: true }); } });
  const key = randomUUID();
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, key), { code: 'FINANCE_OPERATION_UNKNOWN' });
  assert.equal([...f.operations.values()][0].status, 'unknown'); assert.equal(f.locks.size, 1);
  for (const retryKey of [key, randomUUID()]) await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, retryKey), error => ['FINANCE_OPERATION_UNKNOWN', 'FINANCE_OPERATION_PENDING'].includes(error.code));
  assert.equal(f.calls.filter(x => x.action === 'generateBoleto').length, 1);
});
test('an accepted invoice whose effect is not confirmed retains its lock until reconciliation', async () => {
  const f = financeFixture({ call(action) { if (action === 'issueServiceOrder') return { cCodStatus: '0' }; } });
  const key = randomUUID();
  await assert.rejects(f.service.mutate(IDS.client, 'service-orders', 'issue', IDS.order, f.user, { confirm: true }, key), error => {
    assert.equal(error.code, 'FINANCE_OPERATION_UNKNOWN'); assert.equal(error.operation.accepted, true);
    assert.equal(error.operation.errorCode, 'FINANCE_RESULT_UNCONFIRMED'); return true;
  });
  const operation = [...f.operations.values()][0];
  assert.equal(operation.status, 'unknown'); assert.equal(operation.result.accepted, true); assert.equal(f.locks.size, 1);
  for (const retryKey of [key, randomUUID()]) await assert.rejects(f.service.mutate(IDS.client, 'service-orders', 'issue', IDS.order, f.user, { confirm: true }, retryKey), error => ['FINANCE_OPERATION_UNKNOWN', 'FINANCE_OPERATION_PENDING'].includes(error.code));
  const pending = await f.service.reconcile(IDS.client, operation.id, f.user);
  assert.equal(pending.operation.status, 'unknown'); assert.equal(pending.operation.accepted, true); assert.equal(f.locks.size, 1);
  f.raw['service-orders'].InfoCadastro.cFaturada = 'S';
  const confirmed = await f.service.reconcile(IDS.client, operation.id, f.user);
  assert.equal(confirmed.operation.status, 'succeeded'); assert.equal(f.locks.size, 0);
  assert.equal(f.calls.filter(x => x.action === 'issueServiceOrder').length, 1);
});
test('invoice processing can be confirmed by the scoped RPS status even before the OS cache changes', async () => {
  const f = financeFixture({ call(action, _input, state) {
    if (action === 'issueServiceOrder') return { cCodStatus: '0' };
    if (action === 'serviceOrderStatus' && state.calls.some(x => x.action === 'issueServiceOrder')) return { nCodOS: 777, cFaturada: 'N', ListaRpsNfse: [{ cCNPJ: ISSUER, cStatusRps: '001' }] };
  } });
  const result = await f.service.mutate(IDS.client, 'service-orders', 'issue', IDS.order, f.user, { confirm: true }, randomUUID());
  assert.equal(result.operation.status, 'succeeded'); assert.equal(result.accepted, true); assert.equal(f.raw['service-orders'].InfoCadastro.cFaturada, 'N');
  assert.equal(f.calls.filter(x => x.action === 'serviceOrderStatus').length, 2);
});
test('accepted edits, cancellations and boleto operations require their observed postcondition', async t => {
  const cases = [
    { kind: 'receivables', intent: 'edit', id: IDS.record, method: 'editReceivable', body: { dueDate: '2026-12-25' } },
    { kind: 'receivables', intent: 'cancel', id: IDS.record, method: 'cancelReceivable', body: { reason: 'Cancelamento solicitado pelo cliente' } },
    { kind: 'receivables', intent: 'generate', id: IDS.record, method: 'generateBoleto', body: {} },
    { kind: 'receivables', intent: 'extend', id: IDS.record, method: 'extendBoleto', body: { dueDate: '2026-12-25' }, boleto: true },
    { kind: 'receivables', intent: 'cancel-boleto', id: IDS.record, method: 'cancelBoleto', body: { reason: 'Cancelamento solicitado pelo cliente' }, boleto: true },
    { kind: 'service-orders', intent: 'edit', id: IDS.order, method: 'editServiceOrder', body: { description: 'Descrição ajustada' } },
    { kind: 'service-orders', intent: 'cancel', id: IDS.order, method: 'cancelServiceOrder', body: { reason: 'Cancelamento solicitado pelo cliente' } },
    { kind: 'nfse', intent: 'cancel', id: IDS.nfse, method: 'cancelServiceOrder', body: { reason: 'Cancelamento solicitado pelo cliente' } },
  ];
  for (const example of cases) await t.test(example.kind + ':' + example.intent, async () => {
    const f = financeFixture({ call(action) { if (action === example.method) return { cCodStatus: '0', codigo_status: '0' }; } });
    if (example.boleto) f.raw.receivables.boleto.cGerado = 'S';
    await assert.rejects(f.service.mutate(IDS.client, example.kind, example.intent, example.id, f.user, example.body, randomUUID()), { code: 'FINANCE_OPERATION_UNKNOWN' });
    const operation = [...f.operations.values()][0]; assert.equal(operation.errorCode, 'FINANCE_RESULT_UNCONFIRMED'); assert.equal(operation.result.accepted, true); assert.equal(f.locks.size, 1);
    await assert.rejects(f.service.mutate(IDS.client, example.kind, example.intent, example.id, f.user, example.body, randomUUID()), { code: 'FINANCE_OPERATION_PENDING' });
    assert.equal(f.calls.filter(x => x.action === example.method).length, 1);
  });
});
test('definitive provider rejection records failure and releases the record lock', async () => {
  const f = financeFixture({ call(action) { if (action === 'generateBoleto') throw new OmieError('FINANCE_OMIE_REJECTED'); } });
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, randomUUID()), { code: 'FINANCE_OMIE_REJECTED' });
  assert.equal([...f.operations.values()][0].status, 'failed'); assert.equal(f.locks.size, 0);
});
test('readonly connections and revoked granular permissions never reach the provider', async () => {
  const f = financeFixture(); f.ctx.connection.allowWrites = false;
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, randomUUID()), { code: 'FINANCE_READ_ONLY' });
  assert.equal(f.calls.length, 0);
  f.ctx.connection.allowWrites = true; f.ctx.actor.role = 'member'; f.ctx.actor.moduleGrants.financeiro = { level: 'manage', enabledActions: [] };
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, randomUUID()), { code: 'FINANCE_FORBIDDEN' }); assert.equal(f.calls.length, 0);
});
test('broken ciphertext creates no orphan pending operation', async () => {
  const f = financeFixture(); f.ctx.connection.credentialsEncrypted = 'corrupt';
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, randomUUID()), { code: 'FINANCE_CREDENTIALS_UNAVAILABLE' });
  assert.equal(f.beginCount, 0); assert.equal(f.operations.size, 0); assert.equal(f.locks.size, 0);
});
test('changed Omie customer CNPJ is rejected before every mutation and releases an undispatched reservation', async () => {
  const f = financeFixture({ call(action) { if (action === 'customer') return { codigo_cliente_omie: 123, cnpj_cpf: '19131243000197' }; } });
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, randomUUID()), { code: 'FINANCE_COMPANY_MISMATCH' });
  assert.equal(f.calls.some(x => x.action === 'generateBoleto'), false); assert.equal([...f.operations.values()][0].dispatched, false); assert.equal(f.locks.size, 0);
});
test('customer portal reads cache only and omits internal accounting fields', async () => {
  const f = financeFixture(); let checks = 0;
  const result = await f.service.portalBilling(IDS.client, { authorize: async () => { checks++; } });
  assert.equal(result.status, 'ready'); assert.equal(f.calls.length, 0); assert.equal(checks, 1);
  assert.equal(result.receivables.items[0].id, IDS.record); assert.equal(result.receivables.items[0].categoryCode, undefined);
  assert.equal(result.connection, undefined); assert.equal(result.mapping, undefined); assert.equal(result.permissions, undefined);
  await assert.rejects(f.service.portalList(IDS.client, 'service-orders'), { code: 'FINANCE_INVALID_INPUT' });
});
test('document ownership is freshly verified and revocation after download blocks returning bytes', async () => {
  const f = financeFixture({ download(_url, _format, state) { state.setDenied(); return Buffer.from('%PDF-1.7 fixture'); } });
  f.raw.receivables.boleto.cGerado = 'S';
  await assert.rejects(f.service.portalDocument(IDS.client, 'receivables', IDS.record, 'pdf'), { code: 'FINANCE_FORBIDDEN' });
  assert.equal(f.downloads, 1);
  const other = financeFixture({ call(action, _input, state) { if (action === 'receivable') return { ...state.raw.receivables, codigo_cliente_fornecedor: 999 }; } });
  await assert.rejects(other.service.portalDocument(IDS.client, 'receivables', IDS.record, 'pdf'), { code: 'FINANCE_COMPANY_MISMATCH' }); assert.equal(other.downloads, 0);
});
test('cancelling an open service order explicitly preserves the NFS-e and invoiced orders use the separate permission', async () => {
  const f = financeFixture();
  await f.service.mutate(IDS.client, 'service-orders', 'cancel', IDS.order, f.user, { reason: 'Cancelamento solicitado pelo cliente' }, randomUUID());
  assert.equal(f.calls.find(x => x.action === 'cancelServiceOrder').input.cCancelarNfse, 'N');
  const n = financeFixture(); await n.service.mutate(IDS.client, 'nfse', 'cancel', IDS.nfse, n.user, { reason: 'Nota emitida em duplicidade' }, randomUUID());
  assert.equal(n.calls.find(x => x.action === 'cancelServiceOrder').input.cCancelarNfse, 'S');
});
test('invoice operation rejects automatic messages and automatic boletos without the separate permission', async () => {
  const mail = financeFixture(); mail.raw['service-orders'].Email.cEnvLink = 'S';
  await assert.rejects(mail.service.mutate(IDS.client, 'service-orders', 'issue', IDS.order, mail.user, { confirm: true }, randomUUID()), { code: 'FINANCE_INVALID_STATE' });
  assert.equal(mail.calls.some(x => x.action === 'issueServiceOrder'), false);
  const f = financeFixture(); f.ctx.actor.role = 'member'; f.ctx.actor.moduleGrants.financeiro = { level: 'manage', enabledActions: ['financeNfseIssue'] };
  f.raw['service-orders'].Parcelas[0].nao_gerar_boleto = 'N';
  await assert.rejects(f.service.mutate(IDS.client, 'service-orders', 'issue', IDS.order, f.user, { confirm: true }, randomUUID()), { code: 'FINANCE_BOLETO_PERMISSION_REQUIRED' });
  assert.equal(f.calls.some(x => x.action === 'issueServiceOrder'), false);
});
test('sync persists continuation and resumes later pages without re-reading a completed species', async () => {
  const f = financeFixture({ maxSyncPages: 1, call(action, input, state) {
    if (action === 'receivables') return { pagina: input.pagina, total_de_paginas: 3, conta_receber_cadastro: [{ ...state.raw.receivables, codigo_lancamento_omie: 1000 + input.pagina }] };
  } });
  const one = await f.service.sync(IDS.client, f.user); assert.equal(one.sync.partial, true); assert.equal(one.sync.progress.receivables.page, 2);
  const two = await f.service.sync(IDS.client, f.user); assert.equal(two.sync.partial, true); assert.equal(two.sync.progress.receivables.page, 3);
  const three = await f.service.sync(IDS.client, f.user); assert.equal(three.sync.partial, false);
  assert.deepEqual(f.calls.filter(x => x.action === 'receivables').map(x => x.input.pagina), [1, 2, 3]);
  assert.equal(f.calls.filter(x => x.action === 'serviceOrders').length, 1); assert.equal(f.calls.filter(x => x.action === 'nfse').length, 1);
  assert.equal(f.records.size >= 6, true);
});
test('sync failure preserves cached rows, never completes a species or advances the failed page', async () => {
  const f = financeFixture({ call(action) { if (action === 'receivables') throw new OmieError('FINANCE_OMIE_NOT_FOUND'); } });
  const result = await f.service.sync(IDS.client, f.user);
  assert.equal(result.sync.partial, true); assert.equal(result.sync.lastError, 'FINANCE_OMIE_NOT_FOUND');
  assert.equal(result.sync.progress.receivables.page, 1); assert.equal(f.batches[0].receivables.complete, false);
  assert.equal(result.receivables.items[0].id, IDS.record);
});
test('a malformed or cross-company page is not checkpointed', async () => {
  const f = financeFixture({ call(action, input, state) { if (action === 'receivables') return { pagina: input.pagina, total_de_paginas: 2, conta_receber_cadastro: [state.raw.receivables, { ...state.raw.receivables, codigo_lancamento_omie: 999, codigo_cliente_fornecedor: 888 }] }; } });
  const result = await f.service.sync(IDS.client, f.user); assert.equal(result.sync.partial, true);
  assert.equal(result.sync.progress.receivables.page, 1); assert.equal(f.batches[0].receivables.items.length, 0);
});
test('reconciliation checks financeSync and never invokes write methods', async () => {
  let fail = true;
  const f = financeFixture({ call(action) { if (action === 'generateBoleto' && fail) throw new OmieError('FINANCE_OMIE_UNAVAILABLE', { ambiguous: true }); } });
  await assert.rejects(f.service.mutate(IDS.client, 'receivables', 'generate', IDS.record, f.user, {}, randomUUID()), { code: 'FINANCE_OPERATION_UNKNOWN' });
  const operation = [...f.operations.values()][0]; fail = false; f.raw.receivables.boleto.cGerado = 'S';
  f.ctx.actor.role = 'member'; f.ctx.actor.moduleGrants.financeiro = { level: 'edit', enabledActions: [] };
  await assert.rejects(f.service.reconcile(IDS.client, operation.id, f.user), { code: 'FINANCE_FORBIDDEN' });
  f.ctx.actor.moduleGrants.financeiro.enabledActions.push('financeSync');
  const result = await f.service.reconcile(IDS.client, operation.id, f.user);
  assert.equal(result.operation.status, 'succeeded'); assert.equal(f.calls.filter(x => x.action === 'generateBoleto').length, 1);
});
test('reconciliation cannot release a reservation if dispatch won the race', async () => {
  const f = financeFixture();
  const begun = await f.store.beginOperation(f.ctx, f.user, { action: 'financeBoletoGenerate', kind: 'receivables', recordId: IDS.record, externalId: '987', input: {}, resourceKey: 'receivable:987', idempotencyKey: randomUUID() });
  f.advance(130_000);
  const original = f.store.finishOperation;
  f.store.finishOperation = async (operation, outcome) => { await f.store.markDispatched(f.ctx, f.user, operation); return original.call(f.store, operation, outcome); };
  const result = await f.service.reconcile(IDS.client, begun.operation.id, f.user);
  assert.equal(result.operation.status, 'pending'); assert.equal(f.locks.size, 1); assert.equal(f.operations.get(begun.operation.id).dispatched, true);
});

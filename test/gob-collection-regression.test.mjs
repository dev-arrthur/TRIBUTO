import test from 'node:test';
import assert from 'node:assert/strict';
import { GobCollectionService } from '../src/integrations/gob-collection.mjs';

const company = {
  id: 'e2ff4d50-8e17-4318-aee1-af2f1adff66b',
  name: 'Empresa de regressão', document: '11222333000181',
  cnpj: '11222333000181', active: true,
  gobSchedule: { enabled: true, frequency: 'daily', time: '06:00', onOpen: true },
};

function scenario({ client = company, status = {}, now = '2026-12-01T15:00:00Z' } = {}) {
  const time = new Date(now);
  const calls = [];
  const state = {
    status: 'completed', lastAttemptAt: '2026-12-01T09:05:00Z',
    lastCompletedAt: '2026-12-01T09:05:00Z',
    nextRunAt: '2026-12-02T09:00:00Z', ...status,
  };
  const store = {
    status: async () => ({ ...state }),
    listCandidates: async () => [client],
    enqueue: async (_client, options) => {
      calls.push(options);
      // Model the durable queue's existing future-run guard: requests must
      // explicitly bypass it after applying their own freshness checks.
      if (!options.force && Date.parse(state.nextRunAt) > time.getTime()) return { queued: false };
      state.status = 'queued';
      return { queued: true, state: 'queued' };
    },
  };
  return {
    calls, client, state,
    collection: new GobCollectionService({
      clients: { get: async () => client }, store,
      service: { configured: true, plan: [] }, clock: () => time,
    }),
  };
}

test('abrir o fiscal renova uma coleta antiga antes do horário agendado seguinte', async () => {
  const { collection, client, calls } = scenario();
  const result = await collection.request(client, { reason: 'open', actorId: 'usuario' });
  assert.equal(result.queued, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reason, 'open');
});

test('a atualização ao abrir respeita frescor, preferência e trabalho em curso', async () => {
  for (const settings of [
    { status: { lastAttemptAt: '2026-12-01T14:30:00Z' } },
    { client: { ...company, gobSchedule: { ...company.gobSchedule, onOpen: false } } },
    { client: { ...company, gobSchedule: { ...company.gobSchedule, enabled: false } } },
    { status: { status: 'waiting' } },
  ]) {
    const { collection, client, calls } = scenario(settings);
    assert.equal((await collection.request(client, { reason: 'open' })).queued, false);
    assert.equal(calls.length, 0);
  }
});

test('alterar frequência diária para horária não aguarda o vencimento da agenda antiga', async () => {
  const { collection, calls, state } = scenario({
    client: { ...company, gobSchedule: { ...company.gobSchedule, frequency: 'hourly', time: null } },
  });
  await collection.schedule();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].reason, 'schedule');
  assert.equal(state.status, 'queued');
});

test('alterar o horário diário adia a próxima coleta para o horário atual em Brasília', async () => {
  const { collection, calls } = scenario({
    client: { ...company, gobSchedule: { ...company.gobSchedule, time: '18:00' } },
    status: { nextRunAt: '2026-12-01T09:00:00Z' },
  });
  await collection.schedule();
  assert.equal(calls.length, 0);
});

test('falha da fonte não interrompe para sempre uma empresa com coleta automática ativa', async () => {
  const { collection, calls, state } = scenario({
    status: { status: 'failed', failures: 6, errorCode: 'GOB_AUTH_FAILED', nextRunAt: '2026-12-01T14:00:00Z' },
  });
  await collection.schedule();
  assert.equal(calls.length, 1);
  assert.equal(state.status, 'queued');
});

test('uma coleta parcial recente mantém a frequência sem repetir a data do último sucesso antigo', async () => {
  const { collection, calls } = scenario({
    status: { status: 'partial', lastCompletedAt: '2026-11-30T09:05:00Z' },
  });
  await collection.schedule();
  assert.equal(calls.length, 0);
});

test('a coleta comum e o agendador preservam varredura pausada ou em recuperação', async () => {
  for (const scanState of ['paused','failed','waiting','running','queued']) {
    const {collection,client,calls} = scenario({status:{reason:'documents',status:scanState,failures:6,nextRunAt:'2026-11-30T00:00:00Z'}});
    assert.equal((await collection.request(client,{reason:'open'})).queued,false);
    assert.equal((await collection.request(client,{reason:'manual'})).queued,false);
    await collection.schedule();
    assert.deepEqual(calls,[]);
  }
});

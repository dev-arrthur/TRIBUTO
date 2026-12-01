import test from 'node:test';
import assert from 'node:assert/strict';
import { MySqlStore, batchDigest } from '../src/api/mysql-store.mjs';
import { ClientMySqlStore } from '../src/clients/mysql-store.mjs';
import { sha256 } from '../src/api/validation.mjs';

const companyCnpj = '11222333000181', agentId = 'agent';
const batch = { companyCnpj, source: 'NFE', firstNsu: '6', lastNsu: '6', batchId: 'local-1', documents: [] };
const snapshot = { companyCnpj, category: 'cnds', source: 'Exportação', collectedAt: '2026-12-01T12:00:00.000Z', items: [] };
const registered = { requireRegisteredAgent: true };

function transportFixture({ active = 1, assignments = [], receipt = false } = {}) {
  const steps = [], scopes = { active, assignments };
  const db = {
    async beginTransaction() {}, async commit() { steps.push('commit'); }, async rollback() { steps.push('rollback'); }, release() {},
    async execute(sql, args) {
      if (sql.startsWith('SELECT active,assignments FROM platform_agents')) {
        assert.match(sql, /FOR UPDATE/); assert.deepEqual(args, [agentId]); steps.push('scope');
        return [[scopes]];
      }
      if (sql.startsWith('SELECT digest FROM batches')) {
        steps.push('receipt'); return [receipt ? [{ digest: batchDigest(batch) }] : []];
      }
      if (sql.startsWith('INSERT INTO checkpoints')) { assert.equal(args[2], '5'); steps.push('checkpoint'); return [{}]; }
      if (sql.startsWith('SELECT last_nsu FROM checkpoints')) return [[{ last_nsu: '5' }]];
      if (sql.startsWith('INSERT INTO batches') || sql.startsWith('UPDATE checkpoints')) { steps.push('write'); return [{}]; }
      assert.fail(sql);
    }
  };
  const pool = { getConnection: async () => db, execute: () => assert.fail('leitura fora da transação') };
  const store = new MySqlStore(pool);
  store.clientStore = { async find(_db, cnpj, _byId, lock) {
    assert.equal(cnpj, companyCnpj); assert.equal(lock, true); steps.push('company'); return { active: true };
  } };
  return { store, steps, scopes };
}

test('lote repetido ou novo não recebe confirmação após perda de vínculo ou revogação', async () => {
  for (const receipt of [true, false]) {
    for (const [scopes, code] of [[{ active: 0 }, 'UNAUTHORIZED'], [{ assignments: [{ companyCnpj, source: 'NFSE' }] }, 'FORBIDDEN_SCOPE'],
      [{ assignments: [{ companyCnpj, source: 'NFE', enabled: false }] }, 'FORBIDDEN_SCOPE']]) {
      const { store, steps } = transportFixture({ receipt, ...scopes });
      await assert.rejects(store.commitBatch(agentId, batch, '0', registered), { code });
      assert.deepEqual(steps, ['company','scope','rollback']);
    }
  }
});

test('vínculo travado usa o NSU atualmente configurado e libera replay na mesma transação', async () => {
  for (const receipt of [true, false]) {
    const assignments = [{ companyCnpj, source: 'NFE', startNsu: '5' }];
    const { store, steps } = transportFixture({ receipt, assignments: JSON.stringify(assignments) });
    assert.deepEqual(await store.commitBatch(agentId, batch, '0', registered), { existed: receipt });
    assert.deepEqual(steps.slice(0, 3), ['company','scope','receipt']);
    assert.equal(steps.at(-1), 'commit');
    assert.equal(steps.includes('write'), !receipt);
  }
});

test('consultas validam o par empresa/categoria antes do histórico, inclusive em reenvios', async () => {
  const steps = [];
  let permissions = { active: 1, assignments: [{ companyCnpj, source: 'TRAB' }] };
  const db = { async execute(sql) {
    if (sql.includes('FROM platform_companies')) { assert.match(sql, /FOR UPDATE/); steps.push('company'); return [[{ active: 1 }]]; }
    if (sql.includes('FROM platform_agents')) { assert.match(sql, /FOR UPDATE/); steps.push('scope'); return [[permissions]]; }
    if (sql.includes('FROM platform_client_collected_consultations')) {
      steps.push('prior'); return [[{ observed_at: new Date(snapshot.collectedAt), digest: sha256(JSON.stringify(snapshot)) }]];
    }
    assert.fail(sql);
  } };
  const store = new ClientMySqlStore({ pool: db, transaction: action => action(db) });
  const save = () => store.commitConsultation(agentId, snapshot, registered);
  await assert.rejects(save(), { code: 'FORBIDDEN_SCOPE' });
  permissions = { active: 0, assignments: [{ companyCnpj, source: 'CND' }] };
  await assert.rejects(save(), { code: 'UNAUTHORIZED' });
  permissions.active = 1;
  assert.equal((await save()).result, 'unchanged');
  assert.deepEqual(steps, ['company','scope','company','scope','company','scope','prior']);
});

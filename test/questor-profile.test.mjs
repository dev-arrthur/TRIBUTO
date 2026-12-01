import test from 'node:test';
import assert from 'node:assert/strict';
import { clientFields } from '../src/clients/profile-fields.mjs';
import { MySqlStore } from '../src/api/mysql-store.mjs';

test('a origem Questor é explícita e alterações parciais não trocam o coletor', () => {
  assert.deepEqual(clientFields({ notesProvider: 'questor' }, { partial: true }), { notesProvider: 'questor' });
  assert.deepEqual(clientFields({ street: 'Rua de teste' }, { partial: true }), { street: 'Rua de teste' });
  assert.throws(() => clientFields({ notesProvider: 'origem-desconhecida' }, { partial: true }), { code: 'CLIENT_INPUT' });
});

test('um lote antigo em trânsito não grava após a troca transacional de origem', async () => {
  let rolledBack = false, committed = false, writes = 0;
  const connection = { beginTransaction: async () => {}, rollback: async () => { rolledBack = true; },
    commit: async () => { committed = true; }, release() {}, execute: async () => { writes++; throw new Error('Não deve gravar'); } };
  const store = new MySqlStore({ execute: async () => [[]], getConnection: async () => connection });
  store.clientStore = { find: async (transaction, key, byId, lock) => {
    assert.equal(transaction, connection); assert.equal(key, '11222333000181'); assert.equal(byId, false); assert.equal(lock, true);
    return { active: true, notesProvider: 'questor' };
  } };
  await assert.rejects(store.commitBatch('agente', { batchId: 'lote-antigo', companyCnpj: '11222333000181', source: 'NFE',
    firstNsu: '1', lastNsu: '1', documents: [] }, '0'), { code: 'NOTES_PROVIDER_CHANGED' });
  assert.equal(rolledBack, true); assert.equal(committed, false); assert.equal(writes, 0);
});

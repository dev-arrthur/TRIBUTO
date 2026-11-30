import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';

test('editar tarefa compara o instante mesmo quando o MySQL omite milissegundos zero', async () => {
  const row = { id: 'b8f45eef-9b1a-41ad-ab83-06919fd88d31', module: 'marketing', company_cnpj: '', assignee_id: null,
    status: 'open', updated_at: '2026-10-01 11:00:00' };
  const store = new PlatformMySqlStore({});
  store.transaction = async work => work({ execute: async sql => sql.startsWith('SELECT') ? [[row]] : [{}] });
  const expected = { companyCnpj: null, assigneeId: null, updatedAt: '2026-10-01T11:00:00.000Z' };
  const updated = await store.updateWorkItem(row.id, { status: 'in_progress' }, { expected, actorId: 'marketing' });
  assert.equal(updated.status, 'in_progress');
  expected.updatedAt = '2026-10-01T11:00:00.001Z';
  assert.equal(await store.updateWorkItem(row.id, { status: 'done' }, { expected, actorId: 'marketing' }), null);
});

test('esquema MySQL aceita cadastro inicial quando a contagem zero vem como texto', async () => {
  const events = [];
  let userCount = '0';
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql) {
      if (sql.startsWith('SELECT COUNT')) return [[{ n: userCount }]];
      if (sql.includes('INSERT INTO platform_users')) events.push('insert user');
      return [[]];
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };
  const store = new PlatformMySqlStore({ async getConnection() { return connection; } });
  const admin = {
    _id: 'a8f45eef-9b1a-41ad-ab83-06919fd88d31',
    name: 'Programação',
    email: 'admin@example.test',
    passwordHash: 'hash-de-teste',
    role: 'admin',
    active: true,
    companyCnpjs: [],
    moduleGrants: {},
    createdAt: new Date('2026-01-01T00:00:00Z')
  };

  await store.createFirstAdmin(admin);
  assert.deepEqual(events, ['begin', 'insert user', 'commit', 'release']);

  events.length = 0;
  userCount = '1';
  await assert.rejects(store.createFirstAdmin(admin), { message: 'SETUP_COMPLETE' });
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../src/api/validation.mjs';
import { ClientAssistanceStore } from '../src/clients/assistance-store.mjs';

const company = { id: randomUUID(), document: '11222333000181', active: true };
const admin = { _id: randomUUID(), role: 'admin', active: true };

function fixture({ authorized = true } = {}) {
  const statements = [];
  const audits = [];
  const connection = {
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT active, role FROM platform_users')) return [[{ active: 1, role: 'admin' }]];
      return [[]];
    },
  };
  const platformStore = {
    pool: connection,
    transaction: callback => callback(connection),
    async insertAudit(_db, action, actorId, clientId) { audits.push({ action, actorId, clientId }); },
  };
  const clients = { find: async () => company };
  const store = new ClientAssistanceStore(platformStore, clients);
  let scopeChecks = 0;
  const verifyScope = async (db, current) => {
    scopeChecks++;
    assert.equal(db, connection);
    assert.equal(current.id, company.id);
    if (!authorized) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
  };
  return { store, statements, audits, verifyScope, get scopeChecks() { return scopeChecks; } };
}

test('a sessão assistida respeita verifyScope sem bloquear todas as empresas com restrição', async () => {
  const f = fixture();
  const session = await f.store.start(company, admin, 'Suporte ao cliente', f.verifyScope, new Date('2026-12-07T15:00:00Z'));
  assert.match(session.token, /^[a-f0-9]{64}$/);
  assert.equal(f.scopeChecks, 1);
  assert.equal(f.audits.length, 1);
  assert.equal(f.audits[0].action, 'client.assistance.start');
  assert.ok(f.statements.some(({sql}) => sql.includes('INSERT INTO platform_client_assistance')));
  assert.ok(!f.statements.some(({sql}) => sql.includes('SELECT 1 FROM platform_client_restrictions WHERE')),
    'a restrição é validada por participante em verifyScope, não por uma checagem global');
});

test('o administrador não incluído na visibilidade não inicia sessão assistida', async () => {
  const f = fixture({ authorized: false });
  await assert.rejects(f.store.start(company, admin, 'Suporte ao cliente', f.verifyScope), {
    status: 404, code: 'CLIENT_NOT_FOUND',
  });
  assert.equal(f.scopeChecks, 1);
  assert.ok(!f.statements.some(({sql}) => sql.includes('INSERT INTO platform_client_assistance')));
  assert.equal(f.audits.length, 0);
});

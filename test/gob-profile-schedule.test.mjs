import test from 'node:test';
import assert from 'node:assert/strict';
import { clientFields, defaultGobSchedule, gobSchedule, normalizeGobSchedule } from '../src/clients/profile-fields.mjs';
import { ClientMySqlStore } from '../src/clients/mysql-store.mjs';

const id = '1e286cc0-8fa3-4204-97f3-221350bc3c9b';
const document = '11222333000181';
const actor = 'cc100267-4248-40bd-b44b-6997b763882a';
const profile = { type: 'pj', document, nickname: 'Cliente de teste', legalName: 'Cliente de teste', state: 'MG',
  contacts: [{ name: 'Contato', email: 'contato@example.test' }], modules: ['fiscal'] };

test('o cadastro GOB usa programação diária em Brasília e aceita intervalos com horário normalizado', () => {
  assert.deepEqual(clientFields(profile).gobSchedule, { enabled: true, frequency: 'daily', time: '06:00', onOpen: true });
  assert.deepEqual(gobSchedule(), defaultGobSchedule);
  for (const frequency of ['hourly', '6h', '12h']) {
    assert.deepEqual(gobSchedule({ enabled: true, frequency, time: '22:00', onOpen: false }),
      { enabled: true, frequency, time: null, onOpen: false });
  }
  const disabled = { enabled: false, frequency: 'daily', time: '03:25', onOpen: false };
  assert.deepEqual(gobSchedule(disabled), disabled);
  assert.deepEqual(clientFields({ active: false }, { partial: true }), { active: false });
});

test('o cadastro rejeita frequências e horários inválidos e uma preferência armazenada inválida desativa a coleta', () => {
  const valid = { ...defaultGobSchedule };
  for (const invalid of [
    [], 'diariamente', { ...valid, enabled: 'true' }, { ...valid, onOpen: 1 },
    { ...valid, frequency: 'every-minute' }, { ...valid, time: '24:00' }, { ...valid, time: '06:60' }, { ...valid, time: '' },
  ]) assert.throws(() => clientFields({ gobSchedule: invalid }, { partial: true }), { code: 'CLIENT_INPUT' });
  assert.deepEqual(normalizeGobSchedule({ frequency: 'unknown' }), { ...valid, enabled: false, onOpen: false });
  assert.deepEqual(normalizeGobSchedule(undefined), valid);
});

test('a ficha da empresa devolve a programação salva ou o padrão quando o cadastro ainda não possuía GOB', async () => {
  const row = { id, client_type: 'pj', document_number: document, fiscal_cnpj: document,
    client_name: profile.legalName, profile_id: id, nickname: profile.nickname, state_code: 'MG', active: 1 };
  const store = new ClientMySqlStore({ pool: { execute: async () => [[row]] } });
  assert.deepEqual((await store.get(document)).gobSchedule, defaultGobSchedule);
  const saved = { enabled: true, frequency: '6h', time: null, onOpen: true };
  row.detail_json = JSON.stringify({ gobSchedule: saved });
  assert.deepEqual((await store.get(document)).gobSchedule, saved);
});

test('editar outro campo da empresa preserva a programação GOB e alterações da programação são gravadas no perfil', async () => {
  const initial = { ...clientFields(profile), id, cnpj: document, createdAt: '2026-11-01T12:00:00.000Z',
    gobSchedule: { enabled: true, frequency: '12h', time: null, onOpen: false } };
  let stored = initial;
  const details = [];
  const connection = { execute: async (sql, values) => {
    if (sql.startsWith('SELECT 1 AS denied')) return [[]];
    if (sql.startsWith('INSERT INTO platform_client_profiles')) {
      const parsed = JSON.parse(values[8]);
      details.push(parsed);
      stored = { ...stored, ...parsed };
    }
    return [{}];
  } };
  const store = new ClientMySqlStore({ transaction: work => work(connection), insertAudit: async () => {} });
  store.get = async () => stored;
  store.find = async () => stored;
  await store.update(id, { street: 'Rua atualizada' }, actor);
  assert.deepEqual(details[0].gobSchedule, initial.gobSchedule);
  const next = { enabled: false, frequency: 'daily', time: '21:45', onOpen: true };
  await store.update(id, { gobSchedule: next }, actor);
  assert.deepEqual(details[1].gobSchedule, next);
  assert.equal(details[1].street, 'Rua atualizada');
});

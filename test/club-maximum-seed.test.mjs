import test from 'node:test';
import assert from 'node:assert/strict';
import { clubFields } from '../src/club/catalog.mjs';
import { ClubMySqlStore } from '../src/club/mysql-store.mjs';
import { maximumClubCatalog, planMaximumClubSeed } from '../src/club/maximum-seed.mjs';

test('Maximum catalogue contains the 15 employee benefits and all 38 partner offers with valid references', () => {
  const catalog = maximumClubCatalog();
  assert.equal(catalog.partners.length, 38);
  assert.equal(catalog.benefits.filter(item => item.kind === 'benefit').length, 15);
  const offers = catalog.benefits.filter(item => item.kind === 'advantage');
  assert.equal(offers.length, 38);
  const partnerIds = new Set(catalog.partners.map(item => item.id));
  const ids = new Set([...catalog.partners, ...catalog.benefits].map(item => item.id));
  assert.equal(ids.size, 91);
  assert.deepEqual(maximumClubCatalog(), catalog);
  for (const offer of offers) assert.ok(partnerIds.has(offer.partnerId));
  assert.match(offers.find(item => item.title === 'Pastel Burguer Lanches').rules, /1 pastel \+ suco/);
  assert.match(offers.find(item => item.title === 'Restaurante Saramaleico').rules, /2 km/);
  assert.match(offers.find(item => item.title === 'SAEP Autoescola').rules, /5x sem juros/);
  assert.match(offers.find(item => item.title === 'Psicóloga Tatiana Cabral').rules, /04\/43256/);
  assert.match(catalog.benefits.find(item => item.title === 'Bonificação de Férias').rules, /Esquecimento de registro de ponto/);
  const food = catalog.benefits.find(item => item.title === 'Cartão Alimentação');
  assert.match(food.offer, /600,00/);
  assert.match(food.rules, /600,00/);
  assert.ok(!catalog.benefits.some(item => item.title === 'Saída Antecipada'));
  const withoutAddresses = catalog.partners.filter(item => !item.address);
  assert.deepEqual(withoutAddresses.map(item => item.title).sort(), ['Igor Vieira Personal Trainer', 'Mary Kay - Consultora Isabela', 'Psicóloga Michelle Ronzani', 'Psicóloga Tatiana Cabral'].sort());
  assert.equal(catalog.partners.filter(item => item.whatsapp).length, 1);
  const mania = catalog.partners.find(item => item.title === 'Restaurante Mania');
  assert.equal(mania.phone, '');
  assert.match(mania.contactNote, /3291-98699/);
});

test('First seed reuses matching titles and preserves identity, visibility, existing contact and unrelated records', () => {
  const catalog = maximumClubCatalog();
  const original = catalog.partners.find(item => item.title === 'Café com Bolo');
  const existingId = 'f6ac4bc3-6a83-4b34-9a77-348775824520';
  const unrelatedId = '284a731d-14f0-49d5-849c-f81d363222a8';
  const existing = [
    { ...original, id: existingId, collection: 'partners', title: 'CAFE COM BOLO', active: false, websiteUrl: 'https://example.test/', description: 'Cadastro anterior' },
    { id: unrelatedId, collection: 'benefits', title: 'Benefício adicional', kind: 'benefit', active: true },
  ];
  const plan = planMaximumClubSeed(existing);
  const updated = plan.find(item => item.record.id === existingId);
  assert.equal(updated.type, 'update');
  assert.equal(updated.record.active, false);
  assert.equal(updated.record.websiteUrl, 'https://example.test/');
  assert.equal(plan.some(item => item.record.id === original.id), false);
  assert.equal(plan.some(item => item.record.id === unrelatedId), false);
  assert.equal(plan.find(item => item.collection === 'benefits' && item.record.title === original.title).record.partnerId, existingId);
  assert.equal(existing[0].description, 'Cadastro anterior');
});

test('Seed respects deleted entries and does not publish offers for a removed partner', () => {
  const catalog = maximumClubCatalog();
  const partner = catalog.partners[0];
  const benefit = catalog.benefits.find(item => item.kind === 'benefit');
  const plan = planMaximumClubSeed([
    { ...partner, collection: 'partners', deletedAt: '2026-12-01T12:00:00.000Z' },
    { ...benefit, collection: 'benefits', deletedAt: '2026-12-01T12:00:00.000Z' },
  ]);
  assert.equal(plan.some(action => action.record.id === partner.id || action.record.partnerId === partner.id || action.record.id === benefit.id), false);
});

test('An applied seed never touches the catalogue on later startups, preserving subsequent admin edits', async () => {
  const statements = [];
  const connection = { execute: async (sql) => {
    statements.push(sql);
    if (sql.includes('INSERT INTO platform_club_seed_versions')) {
      assert.match(sql, /ON DUPLICATE KEY UPDATE seed_version = VALUES\(seed_version\)/);
      return [{}];
    }
    if (sql.includes('SELECT applied_at')) return [[{ applied_at: new Date('2026-12-01T12:00:00Z') }]];
    throw new Error('Unexpected catalogue access after seed was applied');
  } };
  const store = new ClubMySqlStore({ transaction: callback => callback(connection) });
  assert.deepEqual(await store.seedMaximumCatalog(), { skipped: true });
  assert.equal(statements.length, 2);
});

test('Partner telephone validation accepts supplied formats and rejects URL/script input', () => {
  assert.equal(clubFields('partners', { title: 'Parceiro', phone: '(32) 99121-0782' }).phone, '(32) 99121-0782');
  assert.throws(() => clubFields('partners', { title: 'Parceiro', phone: 'javascript:alert(1)' }), { code: 'CLUB_INVALID_INPUT' });
  assert.throws(() => clubFields('partners', { title: 'Parceiro', phone: '123' }), { code: 'CLUB_INVALID_INPUT' });
});

test('December revision updates existing food allowances and retires only the early-leave benefit', async () => {
  const rows = [
    { id: 'legacy-food', title: 'Cartão Alimentação', description: 'Crédito de R$ 500,00.', details_json: { offer: 'R$ 500,00 todo 5º dia útil', rules: 'Valor de R$ 500,00. Consulte o DP.', phone: '3233334444' } },
    { id: 'legacy-leave', title: 'Saída Antecipada', details_json: {} },
    { id: 'another', title: 'Indicação Amigo(a)', details_json: { rules: 'R$ 500,00.' } },
    { id: 'advantage', title: 'Saída Antecipada', details_json: { kind: 'advantage' } }
  ].map(row => ({ active: true, collection: 'benefits', ...row }));
  const applied = new Set(['maximum-2026-12-01']);
  const writes = [];
  const connection = { execute: async (sql, args) => {
    if (sql.includes('SELECT applied_at')) return [[{ applied_at: applied.has(args[0]) ? new Date() : null }]];
    if (sql.includes('SELECT * FROM platform_club_catalog')) return [rows];
    if (sql.includes('UPDATE platform_club_catalog')) writes.push(args);
    if (sql.includes('SET applied_at =')) applied.add(args[2]);
    return [{}];
  } };
  const store = new ClubMySqlStore({ pool: { query: async () => {} }, transaction: callback => callback(connection) });
  await store.initialize();
  await store.initialize();
  assert.equal(writes.length, 2);
  const [description, json, id] = writes[0];
  assert.equal(id, 'legacy-food');
  assert.equal(description, 'Crédito de R$ 600,00.');
  assert.deepEqual(JSON.parse(json), { offer: 'R$ 600,00 todo 5º dia útil', rules: 'Valor de R$ 600,00. Consulte o DP.', phone: '3233334444' });
  assert.deepEqual(writes[1], ['legacy-leave']);
});

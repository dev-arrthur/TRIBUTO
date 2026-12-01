import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectiveStore, checkConnection, createObjectiveRouter, objectiveAccess, objectiveFields } from '../src/maxhub/objectives.mjs';
import { objectiveChains } from '../web/maxhub-objectives.js';

const owner = '00000000-0000-4000-8000-000000000001';
const editor = '00000000-0000-4000-8000-000000000002';
const viewer = '00000000-0000-4000-8000-000000000003';
const other = '00000000-0000-4000-8000-000000000004';

test('objetivos pessoais antigos mantêm padrões privados, novas datas e progresso são validados', () => {
  const created = objectiveFields({ title: 'Entregar', progress: 100 }, undefined, owner);
  assert.equal(created.ownerId, owner);
  assert.equal(created.settings.privacy, 'private');
  assert.equal(created.progress, 100);
  assert.throws(() => objectiveFields({ title: 'X', startAt: '2026-05-01', dueAt: '2026-04-01' }, undefined, owner));
  assert.throws(() => objectiveFields({ title: 'X', editors: ['a'] }, undefined, owner));
  assert.throws(() => objectiveFields({ title: 'X', startAt: '2026-02-30' }, undefined, owner));
  const changed = objectiveFields({ title: 'Novo título' }, { ...created.settings, ...created, editors: [editor] }, owner);
  assert.deepEqual(changed.settings.editors, [editor]);
});

test('privacidade mantém edição, visualização e controle de participantes independentes', () => {
  const item = { ownerId: owner, creatorId: owner, editors: [editor], viewers: [viewer], contributors: [], privacy: 'private' };
  assert.deepEqual(objectiveAccess(item, other), { canView: false, canEdit: false, canManage: false });
  assert.deepEqual(objectiveAccess(item, editor), { canView: true, canEdit: true, canManage: false });
  assert.deepEqual(objectiveAccess(item, viewer), { canView: true, canEdit: false, canManage: false });
  assert.equal(objectiveAccess(item, owner).canManage, true);
  assert.equal(objectiveAccess({ ...item, privacy: 'public' }, other).canEdit, false);
  assert.equal(objectiveAccess({ ...item, privacy: 'public' }, other).canView, true);
});

test('cadeias 1 a 1 rejeitam ciclos, ramificações e múltiplos antecessores', () => {
  const edges = [{ source_id: 'a', target_id: 'b' }, { source_id: 'b', target_id: 'c' }];
  assert.equal(checkConnection(edges, 'a', 'b'), false);
  assert.equal(checkConnection(edges, 'c', 'd'), true);
  for (const pair of [['a','a'], ['c','a'], ['x','b'], ['b','d']]) assert.throws(() => checkConnection(edges, ...pair));
});

test('o mapa mostra concluídos e objetivos isolados e omite conexões invisíveis', () => {
  const items = [{ id: 'b', progress: 100 }, { id: 'c', progress: 10 }, { id: 'a', progress: 100 }];
  assert.deepEqual(objectiveChains(items, [{ from: 'a', to: 'b' }, { from: 'b', to: 'restrito' }]).map(group => group.map(i => i.id)), [['c'], ['a','b']]);
});

test('a rota de vínculo sempre usa a identidade autenticada', async () => {
  const calls = [];
  const router = createObjectiveRouter({ connect: async (...args) => { calls.push(args); return { saved: true }; } });
  const res = await router.handleHttp({ req: { method: 'PUT' }, user: { _id: owner }, route: '/maxhub/objectives/' + editor + '/next/' + viewer, send: (_res, code) => code });
  assert.equal(res, 200);
  assert.deepEqual(calls, [[owner, editor, viewer, false]]);
});

test('as operações de edição, check-in e vínculo bloqueiam leitura simples e ocultam objetivos privados', async () => {
  const at = new Date('2026-12-01T12:00:00Z');
  const row = {
    id: other, owner_id: owner, creator_id: owner, title: 'Objetivo privado', description: '', due_at: null,
    progress: 0, created_at: at, updated_at: at, details_json: { privacy: 'private', viewers: [viewer], editors: [editor] },
  };
  const db = { async execute(sql) {
    if (sql.includes('FROM platform_objective_map_lock')) return [[{ id: 1 }]];
    if (sql.includes('FROM platform_people_goals g')) return [[row]];
    assert.fail('Nenhuma alteração deveria ter sido executada');
  } };
  const store = new ObjectiveStore({ transaction: work => work(db) });
  await assert.rejects(store.history(other, row.id), { code: 'OBJECTIVE_MISSING' });
  await assert.rejects(store.save(viewer, row.id, { title: 'Alterado', version: at.toISOString() }), { code: 'OBJECTIVE_MISSING' });
  await assert.rejects(store.checkIn(viewer, row.id, { progress: 100, notes: '', version: at.toISOString() }), { code: 'OBJECTIVE_MISSING' });
  await assert.rejects(store.connect(viewer, owner, other, false), { code: 'OBJECTIVE_MISSING' });
  await assert.rejects(store.save(editor, row.id, { title: 'Alterado', privacy: 'public', version: at.toISOString() }), { code: 'OBJECTIVE_ACCESS' });
  await assert.rejects(store.save(owner, row.id, { title: 'Alterado', version: 'anterior' }), { code: 'OBJECTIVE_CONFLICT' });
});

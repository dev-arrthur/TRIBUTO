import test from 'node:test';
import assert from 'node:assert/strict';
import { canPublishForRh, maxHubAreas, maxHubSection, rhNavigation } from '../web/maxhub-navigation.js';

const member = { user: { role: 'member' }, permissions: { fiscal: 'manage' } };
const rh = level => ({ ...member, permissions: { rh: level } });
const admin = { user: { role: 'admin' } };

test('MaxHUB apresenta avaliações pessoais e uma única área de gamificação, inclusive nos links antigos', () => {
  const { clima, desempenho } = maxHubAreas(member);
  assert.ok(desempenho.sections.some(section => section.view === 'reviews'));
  assert.deepEqual(clima.sections.map(s => s.id), ['comunicados', 'gamificacao']);
  for (const old of ['ranking', 'historico']) assert.equal(maxHubSection('clima', old, clima.sections).view, 'gamification');
  for (const hidden of ['celebracoes', 'pesquisas']) assert.equal(maxHubSection('clima', hidden, clima.sections).view, 'announcements');
});

test('RH consulta pesquisas e apenas os editores de RH ou administradores publicam', () => {
  assert.equal(canPublishForRh(member), false);
  assert.equal(canPublishForRh(rh('view')), false);
  for (const editor of [rh('edit'), rh('manage'), admin]) assert.ok(canPublishForRh(editor));
  for (const viewer of [rh('view'), rh('edit'), admin]) {
    assert.ok(maxHubAreas(viewer).clima.sections.some(section => section.id === 'pesquisas'));
  }
});

test('RH agrupa os painéis do MaxHUB e avaliações, respeitando os bloqueios de tarefas e de humor', () => {
  const options = { session: rh('view'), activities: true, clubMood: true };
  const items = rhNavigation(options);
  assert.deepEqual(items.map(item => item.id || item.label), [
    'overview', 'tasks', 'MaxHUB', 'feed', 'humor', 'feedbacks', 'pdi', 'reunioes', 'objetivos', 'comunicados',
    'gamificacao', 'pesquisas', 'Avaliações', 'avaliacoes', 'pesquisa-comportamental',
  ]);
  assert.deepEqual(items.filter(item => item.heading).map(item => item.label), ['MaxHUB', 'Avaliações']);
  const restricted = rhNavigation({ ...options, clubMood: false, activities: false });
  assert.ok(restricted.every(item => !['humor', 'tasks'].includes(item.id)));
  assert.equal(rhNavigation({ session: member }).some(item => item.view?.startsWith('rh-')), false);
});

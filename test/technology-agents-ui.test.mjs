import test from 'node:test';
import assert from 'node:assert/strict';
import { agentStatus, assignmentPatch, sourcesFor } from '../web/technology-agents.js';

test('estado de comunicação distingue espera de instalação, offline e revogação', () => {
  assert.deepEqual(agentStatus({ active: true, online: false, lastSeenAt: null }), [
    'Aguardando conexão',
    'pending',
  ]);
  assert.equal(agentStatus({ active: true, online: false, lastSeenAt: new Date() })[0], 'Offline');
  assert.equal(agentStatus({ active: true, online: true })[0], 'Online');
  assert.equal(agentStatus({ active: false, managed: true, online: false })[0], 'Desativado');
  assert.equal(agentStatus({ active: false, managed: false, online: true })[0], 'Online');
});

test('edição preserva fontes anteriores e envia versão esperada para proteger edições simultâneas', () => {
  const old = {
    name: 'Agente antigo',
    assignments: [
      { companyCnpj: '01234567000190', source: 'CND', startNsu: '4' },
      { companyCnpj: '01234567000190', source: 'NFE', startNsu: '0' },
    ],
  };
  const changed = assignmentPatch(old, 'Servidor local', old.assignments.toReversed());
  assert.deepEqual(changed, { name: 'Servidor local', expected: old });
  assert.deepEqual(assignmentPatch(old, old.name, old.assignments.toReversed()), {});
  assert.deepEqual(assignmentPatch(old, old.name, []), { assignments: [], expected: old });
});

test('perfis Desktop, Novo ZEN e Questor ZEN antigo exibem as fontes próprias para novos vínculos', () => {
  assert.deepEqual(sourcesFor('zen'), ['ZEN_EMPRESA']);
  assert.deepEqual(sourcesFor('zen_legacy'), ['ZEN_EMPRESA']);
  assert.deepEqual(sourcesFor('desconhecido'), []);
  assert.deepEqual(sourcesFor('desktop'), ['NFE', 'NFCE', 'CTE', 'NFSE']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { canPerform, FINANCE_OPT_IN_ACTIONS, MODULES } from '../src/platform/policy.mjs';
import { FINANCE_PERMISSIONS, FINANCE_OPT_INS, financeActionChecked } from '../web/finance-permissions.js';
import { financeAmountCents, financeOperationUncertain } from '../web/financeiro.js';

const member = grant => ({ active: true, role: 'member', moduleGrants: { financeiro: grant } });
test('acessos financeiros antigos não habilitam operações novas na Omie', () => {
  for (const grant of ['view', 'edit', 'manage', { level: 'manage', blockedActions: [] }]) {
    assert.equal(canPerform(member(grant), 'financeiro', 'financeRead'), true);
    for (const action of FINANCE_OPT_IN_ACTIONS) assert.equal(canPerform(member(grant), 'financeiro', action), false, action);
  }
});
test('permissões financeiras exigem nível, liberação explícita e consulta habilitada', () => {
  const actions = Object.keys(FINANCE_PERMISSIONS);
  for (const [action, [, level]] of Object.entries(FINANCE_PERMISSIONS)) {
    const grant = { level, blockedActions: [], enabledActions: FINANCE_OPT_INS };
    assert.equal(canPerform(member(grant), 'financeiro', action), true, action);
    assert.equal(canPerform(member({ ...grant, blockedActions: ['financeRead'] }), 'financeiro', action), false, action);
    if (level !== 'view') assert.equal(canPerform(member({ ...grant, level: 'view' }), 'financeiro', action), false, action);
  }
  assert.equal(canPerform(member({ level: 'manage', blockedActions: [], enabledActions: FINANCE_OPT_IN_ACTIONS }), 'financeiro', 'financeConnectionsManage'), false);
  const admin = { active: true, role: 'admin', moduleGrants: {} };
  for (const action of [...actions, 'financeConnectionsManage']) assert.equal(canPerform(admin, 'financeiro', action), true);
  assert.equal(canPerform({ ...admin, active: false }, 'financeiro', 'financeNfseIssue'), false);
  assert.ok(MODULES.some(item => item.id === 'financeiro' && !item.legacy));
});
test('editor de acesso mantém liberação explícita e apresenta todas as operações delegáveis', () => {
  assert.deepEqual(FINANCE_OPT_INS.slice().sort(), FINANCE_OPT_IN_ACTIONS.filter(action => action !== 'financeConnectionsManage').sort());
  assert.equal(financeActionChecked('manage', 'financeNfseIssue'), false);
  assert.equal(financeActionChecked({ enabledActions: ['financeNfseIssue'] }, 'financeNfseIssue'), true);
  assert.equal(financeActionChecked({ enabledActions: ['financeNfseIssue'], blockedActions: ['financeNfseIssue'] }, 'financeNfseIssue'), false);
});
test('entrada de valores rejeita arredondamento silencioso e formatos ambíguos', () => {
  assert.equal(financeAmountCents('1250,50'), 125050);
  assert.equal(financeAmountCents('19.9'), 1990);
  assert.equal(financeAmountCents('0.01'), 1);
  for (const value of ['', '0', '-1', '1.250,50', '1.001', '1e5', 'NaN', '1000000000']) assert.throws(() => financeAmountCents(value));
});
test('falhas sem confirmação bloqueiam repetição cega de operações', () => {
  assert.equal(financeOperationUncertain(new Error('network')), true);
  assert.equal(financeOperationUncertain({ status: 409, code: 'FINANCE_OPERATION_UNKNOWN' }), true);
  assert.equal(financeOperationUncertain({ status: 504 }), true);
  assert.equal(financeOperationUncertain({ status: 400, code: 'FINANCE_INVALID_INPUT' }), false);
  assert.equal(financeOperationUncertain({ status: 503, code: 'FINANCE_NOT_CONFIGURED' }), false);
});

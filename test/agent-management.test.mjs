import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentManagementRouter } from '../src/integrations/agent-management.mjs';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';

const cnpj = '11222333000181', hidden = '04252011000110';
const admin = { _id: 'operator', active: true, role: 'admin', hiddenCompanyCnpjs: [hidden] };
const zen = { companyCnpj: cnpj, source: 'ZEN_EMPRESA', startNsu: '0' };
const base = '/technology/agents';

function fixture() {
  const agents = new Map(), audit = [], invalidated = [];
  const conn = { async execute(sql, args) {
    const [a, b, c, d] = args;
    if (sql.startsWith('SELECT cnpj FROM platform_companies')) return [args.filter(n => n === cnpj).map(cnpj => ({ cnpj }))];
    if (sql.startsWith('SELECT a.name')) return [[agents.get(a)].filter(Boolean)];
    if (sql.startsWith('INSERT INTO platform_agents')) agents.set(a, { name: b, active: 1, assignments: d, tokenHash: c });
    else if (sql.startsWith('INSERT INTO platform_agent_profiles')) agents.get(a).profile = b;
    else if (sql.startsWith('UPDATE platform_agents SET active=0')) agents.get(a).active = 0;
    else if (sql.startsWith('UPDATE platform_agents SET name=')) Object.assign(agents.get(c), { name: a, assignments: b });
    else if (sql.startsWith('DELETE FROM platform_agent_activations')) invalidated.push(a);
    else assert.fail(sql);
    return [{ affectedRows: 1 }];
  } };
  const handler = createAgentManagementRouter({ transaction: fn => fn(conn), insertAudit: async (_conn, key) => audit.push(key) });
  const call = async (method, route, data, user = admin) => {
    let result;
    const matched = await handler({ req: { method }, route, user, readBody: async () => data,
      send: (_res, status, body) => { result = { status, body }; } });
    assert.equal(matched, true); return result;
  };
  return { call, agents, audit, invalidated };
}

test('Gestão grava perfil, valida fontes e carteira, invalida ZIP pendente ao alterar vínculos e revoga sem apagar histórico', async () => {
  const f = fixture();
  const input = { name: 'Servidor ZEN', profile: 'zen', assignments: [zen] };
  const created = await f.call('POST', base, input), target = created.body.agent.id, path = base + '/' + target;
  assert.equal(created.status, 201); assert.deepEqual(Object.keys(created.body), ['agent']);
  assert.match(f.agents.get(target).tokenHash, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(created.body).includes('token'), false);
  const expected = { name: 'Servidor ZEN', assignments: [zen] };
  await assert.rejects(f.call('PATCH', path, { profile: 'desktop', name: 'Trocar' }), { status: 400 });
  await assert.rejects(f.call('PATCH', path, { assignments: [{ ...zen, source: 'NFE' }] }), { code: 'AGENT_SOURCE' });
  await assert.rejects(f.call('PATCH', path, { assignments: [zen, zen] }), { code: 'AGENT_DUPLICATE' });
  await assert.rejects(f.call('POST', base, { ...input, assignments: [{ ...zen, companyCnpj: hidden }] }), { code: 'AGENT_COMPANY' });
  await f.call('PATCH', path, { name: 'ZEN filial', expected });
  assert.equal(f.invalidated.length, 0);
  await assert.rejects(f.call('PATCH', path, { assignments: [], expected }), { status: 409 });
  await f.call('PATCH', path, { assignments: [], expected: { ...expected, name: 'ZEN filial' } });
  assert.deepEqual(f.invalidated, [target]);
  const limited = { active: true, role: 'member', moduleGrants: { tecnologia: 'view' }, companyCnpjs: [cnpj] };
  await assert.rejects(f.call('DELETE', path, null, limited), { status: 403 });
  f.agents.get(target).assignments = JSON.stringify([{ ...zen, companyCnpj: hidden }]);
  await assert.rejects(f.call('DELETE', path), { status: 404 });
  f.agents.get(target).assignments = JSON.stringify([zen]);
  assert.equal((await f.call('DELETE', path)).status, 200);
  assert.equal(f.agents.get(target).active, 0);
  assert.deepEqual(JSON.parse(f.agents.get(target).assignments), [zen]);
  await assert.rejects(f.call('PATCH', path, { name: 'Recuperar' }), { status: 404 });
  assert.deepEqual(f.audit, ['agent.create', 'agent.update', 'agent.update', 'agent.revoke']);
});

test('ZEN entrega apenas empresas ativas com vínculo cadastral habilitado', async () => {
  const registry = Object.create(PlatformMySqlStore.prototype);
  registry.rows = async (sql, ids) => {
    assert.match(sql, /WHERE active=1/); assert.deepEqual(ids,[cnpj, hidden]); return [{ cnpj }];
  };
  assert.deepEqual(await registry.listZenJobs([]), []);
  assert.deepEqual(await registry.listZenJobs([zen, zen, { ...zen, companyCnpj: hidden }, { ...zen, companyCnpj: '00000000000000', enabled: false },
    { ...zen, companyCnpj: '00000000000000', source: 'NFE' }]), [{ companyCnpj: cnpj, source: 'ZEN_EMPRESA', enabled: true }]);
});

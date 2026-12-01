import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../src/api/http.mjs';
import { createQuestorAgentRouter } from '../src/integrations/questor-routes.mjs';
import { sha256 } from '../src/api/validation.mjs';

test('as rotas Questor reutilizam a autenticação e os vínculos atuais sem carregar NSUs legados', async () => {
  const token = 'q'.repeat(64);
  const bindings = [{ companyCnpj: '11222333000181', source: 'NFE', startNsu: '0' }];
  const router = createQuestorAgentRouter({ store: { jobs: async (agent, { assignedJobs, provider }) => {
    assert.equal(agent.id, 'questor-http'); assert.equal(provider, 'desktop');
    assert.equal(assignedJobs[0].companyCnpj, bindings[0].companyCnpj); assert.equal(assignedJobs[0].enabled, true);
    return [{ companyCnpj: bindings[0].companyCnpj, source: 'NFE', provider, cursor: null }];
  } } });
  const server = createApiServer({ store: {}, questorAgent: router,
    agentRegistry: {
      findAgentByTokenHash: async hash => hash === sha256(token) ? { id: 'questor-http', active: true, assignments: bindings } : null,
      listAgentJobs: async () => { assert.fail('O Questor não deve carregar checkpoints de NSU.'); },
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/v1/agent/questor/`;
  try {
    assert.equal((await fetch(url + 'jobs?provider=desktop')).status, 401);
    const headers = { Authorization: 'Bearer ' + token };
    const response = await fetch(url + 'jobs?provider=desktop', { headers });
    assert.equal(response.status, 200); assert.equal((await response.json()).jobs[0].cursor, null);
    assert.equal((await fetch(url + 'inexistente', { headers, signal: AbortSignal.timeout(3000) })).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

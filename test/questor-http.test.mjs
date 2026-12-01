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

test('a Central vincula jobs ZEN ao perfil autenticado e mantém as duas gerações separadas da coleta fiscal', async () => {
  const tokens = {zen:'z'.repeat(43), zen_legacy:'a'.repeat(43), desktop:'d'.repeat(43), raw:'r'.repeat(43)};
  const assigned = {companyCnpj:'11222333000181', source:'ZEN_EMPRESA', enabled:true};
  const requested = [];
  const installations = new Map(Object.entries(tokens).filter(([key]) => key !== 'raw')
    .map(([profile,key]) => [sha256(key), {id:profile, active:true, installationProfile:profile, assignments:[assigned]}]));
  const server = createApiServer({
    store:{}, agentPackages:{findByInstallationHash: async hash => installations.get(hash)},
    agentRegistry:{
      findAgentByTokenHash: async hash => hash === sha256(tokens.raw) ? {id:'raw',active:true,assignments:[assigned]} : null,
      listZenJobs: async agent => { requested.push(agent.id); return [assigned]; },
    },
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/agent/';
  const request = (token,path,method='GET') => fetch(url + path,{method,headers:{Authorization:'Bearer ' + token}});
  try {
    for (const profile of ['zen','zen_legacy']) {
      const token = tokens[profile];
      const response = await request(token,'zen/jobs');
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{jobs:[assigned],pollEverySeconds:3600});
      assert.deepEqual(await (await request(token,'jobs')).json(),{jobs:[]});
      for (const path of ['batches', 'consultations', 'questor/batches']) {
        assert.equal((await request(token,path,'POST')).status,403);
      }
      assert.equal((await request(token,'questor/jobs?provider=desktop')).status,403);
    }
    for (const token of [tokens.raw, tokens.desktop]) assert.equal((await request(token,'zen/jobs')).status,403);
    installations.delete(sha256(tokens.zen_legacy));
    assert.equal((await request(tokens.zen_legacy,'zen/jobs')).status,401);
    assert.deepEqual(requested,['zen','zen_legacy']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

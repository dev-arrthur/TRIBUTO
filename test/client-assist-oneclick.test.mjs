import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { openClientAssistance, ASSISTED_PORTAL_URL } from '../web/client-assist.js';
import { openClientAdminAccess } from '../web/client-admin-access.js';

const id = '11111111-2222-3333-4444-555555555555';

test('acesso assistido abre cliente em um clique, sem login, código ou motivo manual', async () => {
  const calls = [];
  const visited = [];
  const result = await openClientAssistance(async (path, options) => {
    calls.push({ path, options });
    return { portalUrl: '/cliente?assist=1', readOnly: true, expiresAt: '2026-12-07T21:00:00Z' };
  }, id, url => visited.push(url));
  assert.deepEqual(calls, [{ path: '/clients/' + id + '/access/assist', options: { method: 'POST', body: {} } }]);
  assert.deepEqual(visited, [ASSISTED_PORTAL_URL]);
  assert.equal(result.readOnly, true);
});

test('erro, acesso sem permissão ou resposta inválida nunca abrem o portal', async () => {
  let navigations = 0;
  await assert.rejects(openClientAssistance(async () => { throw Error('Acesso não autorizado'); },
    id, () => { navigations++; }), /Acesso não autorizado/);
  await assert.rejects(openClientAssistance(async () => ({ portalUrl: '/cliente', readOnly: true }),
    id, () => { navigations++; }), /validar a sessão assistida/);
  await assert.rejects(openClientAssistance(async () => ({ portalUrl: ASSISTED_PORTAL_URL, readOnly: false }),
    id, () => { navigations++; }), /validar a sessão assistida/);
  await assert.rejects(openClientAssistance(async () => {
    throw Error('Não deve chamar a API');
  }, 'empresa-desconhecida', () => { navigations++; }), /Selecione uma empresa válida/);
  assert.equal(navigations, 0);
});

test('o portal oferece administração separada do suporte em leitura e do login pessoal do cliente', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const client = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/tech-client.js', import.meta.url), 'utf8');
  const wizard = await readFile(new URL('../web/client-wizard.js', import.meta.url), 'utf8');
  assert.match(html, /id="clientAdminAccess"/);
  assert.match(html, /id="clientAdminSearch"/);
  assert.match(client, /platform\.user\.role\s*===\s*'admin'/);
  assert.match(html, /id="clientAdminLoginAsClient"/);
  assert.match(html, /id="clientLoginBackToAdmin"/);
  assert.ok(client.indexOf("clientSession=await request('session')") <
    client.indexOf("platform=await requestPlatform('/session')"),
    'O portal comum preserva a sessão autenticada do cliente antes de oferecer a seleção administrativa.');
  assert.match(client, /clientLoginMode/);
  assert.match(client, /show\('login', \{ notice:/);
  const calls = [];
  const visited = [];
  await openClientAdminAccess(async (path, options) => {
    calls.push({ path, options });
    return { portalUrl:'/cliente?admin=1&empresa='+id, administrative:true, readOnly:false };
  }, id, url => visited.push(url));
  assert.deepEqual(calls, [{path:'/clients/'+id+'/access/admin',options:{method:'POST',body:{}}}]);
  assert.deepEqual(visited, ['/cliente?admin=1&empresa='+id]);
  assert.notEqual(visited[0], ASSISTED_PORTAL_URL);
  assert.match(app, /openClientAssistance\(lookup, detail\.id\)/);
  assert.match(wizard, /openClientAssistance\(request, client\.id\)/);
  assert.doesNotMatch(wizard, /window\.prompt\('Qual é o motivo do suporte/);
});

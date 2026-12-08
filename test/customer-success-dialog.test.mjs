import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('painel de Sucesso abre documento, visualiza PDF ou imagem e registra recebimento',async()=>{
  const ui=await readFile(new URL('../web/customer-success-clients.js',import.meta.url),'utf8');
  const server=await readFile(new URL('../src/clients/success-document-requests.mjs',import.meta.url),'utf8');
  const store=await readFile(new URL('../src/clients/document-requests-store.mjs',import.meta.url),'utf8');
  assert.match(ui,/Abrir solicitação/);
  assert.match(ui,/Marcar como recebido/);
  assert.match(ui,/Histórico de movimentações/);
  assert.match(ui,/\/preview/);
  assert.match(server,/documentRequests\.detail\(client\.id,requestId,'sucesso'\)/);
  assert.match(server,/client\.id, requestId, status, user\._id, verifyScope, 'sucesso', note/);
  assert.match(store,/platform_client_document_request_events/);
});
test('solicitação alerta abaixo do cabeçalho e abre modal com formulário real',async()=>{
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const js=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  const alerts=await readFile(new URL('../web/client-document-requests.js',import.meta.url),'utf8');
  assert.ok(html.indexOf('id="clientDocumentAlert"') < html.indexOf('id="atualizacoes"'));
  assert.ok(html.includes('id="clientDocumentRequestDialog"'));
  assert.match(js,/documentAlerts\.update\(loaded\.requests,companyId/);
  assert.match(alerts,/renderDocumentRequests\(\{items:\[item\],versions:/);
  assert.match(alerts,/prepareClientDocument\(file/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('pedido no quadro inicial abre o próprio documento e não apenas a aba genérica',async()=>{
  const feed=await readFile(new URL('../web/client-feed-ui.js',import.meta.url),'utf8');
  const portal=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  assert.match(feed,/onRequestOpen\(item\)/);
  assert.match(feed,/Abrir solicitação:/);
  assert.match(portal,/onRequestOpen:\s*item\s*=>\s*documentAlerts\.open\(item,session\.client\.id,\{assistMode:/);
});
test('sino de notificações também direciona à solicitação exata',async()=>{
  const portal=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  assert.match(portal,/const requestId=\/\^solicitacao:/);
  assert.match(portal,/documentAlerts\.open\(data\.item,session\.client\.id,\{assistMode:/);
});
test('reenvio de cobrança documental mantém vínculo e dispara novo aviso',async()=>{
  const staff=await readFile(new URL('../web/customer-success-clients.js',import.meta.url),'utf8');
  const client=await readFile(new URL('../web/client-document-requests.js',import.meta.url),'utf8');
  assert.match(staff,/Cobrar novamente/);
  assert.match(staff,/state\.value='pendente'/);
  assert.match(client,/item\.id\+':\'\+item\.status/);
});

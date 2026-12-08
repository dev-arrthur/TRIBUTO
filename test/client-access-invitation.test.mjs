import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CLIENT_PORTAL_LOGIN_PATH, clientPortalLoginUrl,
  clientAccessInvitation, clientAccessEmailHref,
} from '../web/client-access-invite.js';

test('convite usa login próprio e nunca coloca código secreto no link',()=>{
  const url=clientPortalLoginUrl('https://tributo.example.com/painel');
  assert.equal(CLIENT_PORTAL_LOGIN_PATH,'/cliente?entrar=1');
  assert.equal(url,'https://tributo.example.com/cliente?entrar=1');
  const code='segredo-temporario-123456';
  const text=clientAccessInvitation({
    name:'Empresa Teste',username:'12345678000190',url,activationCode:code,
    expiresAt:'09/12/2026, 18:00',
  });
  assert.match(text,/segredo-temporario-123456/);
  assert.match(text,/12345678000190/);
  assert.match(text,/definir sua senha pessoal/);
  assert.doesNotMatch(url,/segredo/);
  assert.doesNotMatch(text.split('\n').find(line=>line.startsWith('Entre pelo link:')),/segredo/);
  const emailHref=clientAccessEmailHref({
    to:'cliente@example.com',name:'Empresa Teste',username:'12345678000190',url,
  });
  assert.match(emailHref,/^mailto:/);
  assert.match(decodeURIComponent(emailHref),/cliente@example.com/);
  assert.doesNotMatch(emailHref,/segredo-temporario/);
  assert.throws(()=>clientPortalLoginUrl('javascript:alert(1)'),/inválido/);
});

test('ficha da empresa e Tecnologia oferecem link de login e convite, sem redefinir senha automaticamente',async()=>{
  const wizard=await readFile(new URL('../web/client-wizard.js',import.meta.url),'utf8');
  const tech=await readFile(new URL('../web/tech-client.js',import.meta.url),'utf8');
  const portal=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  assert.match(wizard,/appendAccessInvite\(access,activationCode\)/);
  assert.match(wizard,/Copiar convite com código/);
  assert.match(wizard,/Enviar convite por e-mail/);
  assert.match(wizard,/clientAccessEmailHref/);
  assert.match(wizard,/Copiar link/);
  assert.match(tech,/Enviar acesso ao cliente/);
  assert.match(tech,/Copiar link de acesso/);
  assert.match(html,/id="clientAdminLoginAsClient"/);
  assert.match(portal,/clientLoginMode/);
  assert.match(portal,/clientSession=await request\('session'\)/);
  assert.match(portal,/if \(!clientLoginMode\)/);
  assert.match(portal,/show\('login'/);
});

test('suporte assistido abre detalhes do documento sem liberar envio pelo funcionário',async()=>{
  const ui=await readFile(new URL('../web/client-document-requests.js',import.meta.url),'utf8');
  const portal=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  assert.match(ui,/Visão assistida:/);
  assert.match(ui,/if\(canUpload\(item.status\) && !assistMode\)/);
  assert.match(ui,/renderDocumentRequests\(\{items:\[item\],versions:/);
  assert.match(portal,/documentAlerts\.open\(item,session\.client\.id,\{assistMode:/);
});

test('os cartões de A fazer e Em andamento possuem expansão por coluna',async()=>{
  const board=await readFile(new URL('../web/marketing-tasks.js',import.meta.url),'utf8');
  assert.match(board,/const expandedColumns = new Set\(\)/);
  assert.match(board,/const expanded = expandedColumns\.has\(status\)/);
  assert.match(board,/entries\.slice\(0, MARKETING_BOARD_PREVIEW_LIMIT\)/);
  assert.match(board,/toggle\.addEventListener\('click',\(\)=>void toggleColumn\(status\)\)/);
  assert.doesNotMatch(board,/const preview = !expandedBoard/);
});

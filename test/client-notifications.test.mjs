import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildClientNotifications, unreadClientNotifications } from '../web/client-notifications.js';

const today = '2026-12-07';

test('notificações reais são derivadas só de cobranças, guias e documentos publicados da empresa', () => {
  const loaded = {
    financeiro: { items: [
      { id: 'f1', title: 'Honorários', status: 'aberto', dueDate: '2026-12-04' },
      { id: 'f2', title: 'Boleto mensal', status: 'aberto', dueDate: '2026-12-10' },
      { id: 'f3', title: 'Já pago', status: 'pago', dueDate: '2026-12-06' },
      { id: 'f4', title: 'Muito distante', status: 'aberto', dueDate: '2027-01-01' },
    ] },
    guias: { items: [
      { id: 'g1', title: 'Guia DAS', status: 'aberto', dueDate: '2026-12-07' },
      { id: 'g2', title: 'Guia quitada', status: 'pago', dueDate: '2026-12-05' },
    ] },
    documentos: { items: [
      { id: 'd1', title: 'Contrato', origin: 'maximum', status: 'disponivel', createdAt: '2026-12-06T15:00:00Z' },
      { id: 'd2', title: 'Enviado pelo cliente', origin: 'cliente', createdAt: '2026-12-06T15:00:00Z' },
      { id: 'd3', title: 'Arquivo antigo', origin: 'maximum', createdAt: '2026-10-01T15:00:00Z' },
    ] },
    fiscal: { items: [{ id: 'nota', title: 'Nota 42' }] },
  };
  const notices = buildClientNotifications(loaded, today);
  assert.deepEqual(notices.map(item => item.id),
    ['financeiro:f1:2026-12-04', 'guias:g1:2026-12-07', 'financeiro:f2:2026-12-10', 'documentos:d1']);
  assert.equal(notices[0].kind, 'urgent');
  assert.equal(notices[0].title, 'Cobrança vencida');
  assert.equal(notices[1].title, 'Guia vence hoje');
  assert.equal(notices[3].title, 'Novo documento disponível');
  assert.ok(notices.every(item => /#modulo-(financeiro|guias|documentos)/.test(item.href)));
  assert.ok(!notices.some(item => /Nota 42|fiscal/.test(item.message)));
  assert.deepEqual(unreadClientNotifications(notices, [notices[0].id]).map(item => item.id),
    notices.slice(1).map(item => item.id));
});

test('sem registros autorizados não são criados avisos falsos', () => {
  assert.deepEqual(buildClientNotifications({}, today), []);
  assert.deepEqual(buildClientNotifications({ financeiro: { items: [{ id: '1', status: 'pago', dueDate: today }] } }, today), []);
  assert.deepEqual(buildClientNotifications({}, 'data inválida'), []);
});

test('alertas têm limite e IDs duplicados não geram mensagens duplicadas', () => {
  const items = Array.from({ length: 50 }, (_, id) => ({
    id: String(id), title: 'Pagamento ' + id, dueDate: '2026-12-08', status: 'aberto',
  }));
  const notices = buildClientNotifications({ financeiro: { items: [items[0], ...items] } }, today);
  assert.equal(notices.length, 18);
  assert.equal(new Set(notices.map(item => item.id)).size, 18);
  assert.equal(buildClientNotifications({ financeiro: { items } }, today, 3).length, 3);
});

test('header segue referência: avatar esquerdo, mais e sino; popovers e dock dimensionada por media', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/client-portal.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  assert.match(html, /client-portal-header-content[\s\S]*id="clientProfileWrap"[\s\S]*client-header-identity[\s\S]*id="clientQuickTrigger"[\s\S]*id="clientNotifyTrigger"/);
  for (const id of ['clientProfileData', 'clientProfileContacts', 'clientNotifyList', 'clientNotifyDot', 'clientQuickMenu']) {
    assert.ok(html.includes('id="' + id + '"'), id);
  }
  assert.match(css, /width: clamp\(232px, calc\(100vw - 92px\), 338px\)/);
  assert.match(css, /@media \(max-width: 350px\)/);
  assert.match(css, /client-profile-wrap \{ order: 1; \}/);
  assert.match(css, /client-dock-indicator \{ width: 50px; height: 50px; \}/);
  assert.match(css, /client-notify-dot/);
  assert.match(js, /request\('profile'\)/);
  assert.match(js, /buildClientNotifications\(loaded, todayInSaoPaulo\(\)\)/);
  assert.match(js, /localStorage\.setItem\('maximum:client-notices:v1:'/);
  assert.match(js, /const allowed = new Set\(\(session\.modules \?\? \[\]\)\.map/);
  assert.match(js, /if \(!session\?\.client\?\.id \|\| session\.assisted\) return;/);
});

test('a central do sino mostra os pedidos pendentes e não notifica os concluídos', () => {
  const data = { requests: { items: [
    {id:'r1',title:'Documentação para folha',department:'dp',status:'pendente',createdAt:'2026-12-07T15:00:00Z'},
    {id:'r2',title:'Finalizado',department:'fiscal',status:'concluido',createdAt:'2026-12-07T15:00:00Z'},
  ] } };
  const notices = buildClientNotifications(data, today);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].id, 'solicitacao:r1:pendente:');
  assert.equal(notices[0].title, 'Documento solicitado');
  assert.match(notices[0].message, /Departamento Pessoal/);
  assert.equal(notices[0].href, '#modulo-documentos');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createSupportRouter } from '../src/support/routes.mjs';
import { SupportTicketStore } from '../src/support/mysql-store.mjs';
import { ticketAttachment, ticketPriority, ticketDueAt } from '../src/support/ticket-fields.mjs';

const staff = { _id: 'staff', name: 'Colaborador', role: 'member', active: true, moduleGrants: {} };
const analyst = { ...staff, _id: 'analyst', name: 'Tecnologia', moduleGrants: { tecnologia: 'edit' } };
const viewer = { ...analyst, _id: 'viewer', moduleGrants: { tecnologia: 'view' } };
const requestId = randomUUID();
function visit(router, user, path = '', method = 'GET', body = {}) {
  const route = '/support-tickets' + path;
  return router.handleHttp({ user, route: route.split('?')[0],
    req: { url: '/v1/platform' + route, method }, res: {}, send: (_res, status, data) => ({ status, ...data }), readBody: async () => body });
}

test('qualquer colaborador pode abrir chamado, mas a fila geral e a mudança de situação exigem permissões de TI', async () => {
  const calls = [];
  const store = {
    list: async options => { calls.push(options); return []; },
    create: async (ticket, actor) => { calls.push({ ticket, actor }); return 23; },
    addEvent: async (...args) => calls.push(args),
  };
  const router = createSupportRouter(store);
  const list = await visit(router, staff);
  assert.equal(list.scope, 'mine');
  assert.equal(calls.pop().requesterId, staff._id);
  await assert.rejects(visit(router, staff, '?scope=team'), { status: 403 });
  const creation = await visit(router, staff, '', 'POST', { title: ' Impressora ', description: 'Atolamento', requestId, requesterId: analyst._id });
  assert.equal(creation.id, 23);
  assert.deepEqual(calls.pop(), { ticket: { title: 'Impressora', description: 'Atolamento', priority: 'medium', attachment: null, requestId }, actor: staff });
  const queue = await visit(router, viewer);
  assert.equal(queue.scope, 'team');
  assert.equal(queue.access.manage, false);
  assert.equal(calls.pop().requesterId, null);
  const change = { status: 'done', note: 'Papel removido.', version: 1, requestId };
  for (const actor of [staff, viewer, { ...analyst, moduleGrants: { tecnologia: { level: 'edit', blockedActions: ['workItemUpdate'] } } }]) {
    await assert.rejects(visit(router, actor, '/23/events', 'POST', change), { status: 403 });
  }
  await visit(router, analyst, '/23/events', 'POST', change);
  assert.equal(calls.pop()[3].manage, true);
  await visit(router, staff, '/23/events', 'POST', { ...change, status: null });
  assert.equal(calls.pop()[3].manage, false);
  await assert.rejects(visit(router, analyst, '?status=invalid'), { status: 400 });
  await assert.rejects(visit(router, staff, '?page=-1'), { status: 400 });
});

test('histórico restringe consulta e gravação por titular, impede sobrescrever atendimento concorrente e aceita repetição idempotente', async () => {
  const stamp = '2026-11-30 12:15:22.000';
  const ticket = { id: 23, requesterId: staff._id, creationRequestId: randomUUID(), hasAvatar: 1,
    version: 1, priority: 'normal', status: 'open', createdAt: stamp, updatedAt: stamp };
  const events = [];
  const writes = [];
  const connection = { async execute(sql, values) {
    if (sql.includes('FROM platform_support_tickets WHERE id=? FOR UPDATE')) return [[ticket]];
    if (sql.startsWith('SELECT id, title')) {
      assert.ok(sql.includes(' WHERE id=?'));
      return [[...(!sql.includes('AND requester_id=?') || values[1] === staff._id ? [ticket] : [])]];
    }
    if (sql.startsWith('SELECT note, status')) return [events.filter(event => event.requestId === values[2] && event.actorId === values[1])];
    if (sql.startsWith('SELECT file_name AS name')) return [[]];
    if (sql.startsWith('SELECT actor_name')) return [events];
    if (sql.startsWith('INSERT INTO platform_support_events')) {
      events.push({ actorId: values[1], actorName: values[2], requestId: values[3], note: values[4], status: values[5], createdAt: stamp });
    } else if (sql.startsWith('UPDATE platform_support_tickets')) {
      ticket.status = values[0];
      ticket.version++;
    } else assert.fail(sql);
    writes.push(sql);
    return [{}];
  }};
  const store = new SupportTicketStore({ transaction: job => job(connection) });
  const router = createSupportRouter(store);
  await assert.rejects(visit(router, { ...staff, _id: 'else' }, '/23'), { status: 404 });
  assert.equal((await visit(router, viewer, '/23')).ticket.id, 23);
  const note = { note: 'Falha de impressão', version: 1, requestId };
  await assert.rejects(visit(router, viewer, '/23/events', 'POST', note), { status: 404 });
  await assert.rejects(visit(router, staff, '/23/events', 'POST', { ...note, requestId: ticket.creationRequestId }), { status: 409 });
  await visit(router, staff, '/23/events', 'POST', note);
  const change = { status: 'done', note: 'Solução aplicada', version: 1, requestId: randomUUID() };
  await assert.rejects(visit(router, analyst, '/23/events', 'POST', change), { status: 409 });
  change.version = 2;
  await visit(router, analyst, '/23/events', 'POST', change);
  await visit(router, analyst, '/23/events', 'POST', change);
  assert.equal(writes.length, 4);
  await assert.rejects(visit(router, analyst, '/23/events', 'POST', { ...change, status: 'open' }), { status: 409 });
  const detail = await visit(router, staff, '/23');
  assert.deepEqual(detail.ticket.history.map(item => item.note), ['Falha de impressão', 'Solução aplicada']);
  assert.equal(detail.ticket.status, 'done');
  assert.equal(detail.ticket.updatedAt, '2026-11-30T12:15:22.000Z');
  assert.equal(detail.ticket.priority, 'medium');
  assert.equal(detail.ticket.dueAt, '2026-12-10');
  assert.equal(detail.ticket.requesterAvatarUrl, '/v1/platform/maxhub/avatar/' + staff._id);
});

test('prazo parte da data civil em São Paulo, inclusive em viradas de mês e ano', () => {
  const evening = new Date('2025-01-01T02:59:59Z');
  const expected = { low: '2025-01-15', medium: '2025-01-10', high: '2025-01-07', urgent: '2025-01-03', normal: '2025-01-10' };
  for (const [priority, dueAt] of Object.entries(expected)) assert.equal(ticketDueAt(evening, ticketPriority(priority)), dueAt);
  assert.equal(ticketDueAt(new Date('2025-01-01T03:00:00Z'), 'urgent'), '2025-01-04');
  assert.throws(() => ticketPriority('invalid'), { status: 400 });
});

test('valida arquivo de chamado por conteúdo e nome e limita a 2 MiB', () => {
  const valid = { name: 'Descrição á.txt', base64: Buffer.from('Dados da impressora').toString('base64') };
  assert.equal(ticketAttachment(valid).mimeType, 'text/plain');
  assert.equal(ticketAttachment(null), null);
  assert.throws(() => ticketAttachment({ ...valid, name: '../documento.txt' }), { status: 400 });
  assert.throws(() => ticketAttachment({ ...valid, name: 'arquivo.png' }), { status: 400 });
  assert.throws(() => ticketAttachment({ ...valid, mimeType: 'image/png' }), { status: 400 });
  assert.throws(() => ticketAttachment({ ...valid, base64: '====' }), { status: 400 });
  assert.throws(() => ticketAttachment({ ...valid, base64: Buffer.alloc(2 * 1024 * 1024 + 1, 65).toString('base64') }), { status: 413 });
});

test('edição e exclusão exigem TI com permissão real, versão e confirmação para exclusão', async () => {
  const calls = [];
  const router = createSupportRouter({ changeTicket: async (...args) => calls.push(args) });
  const change = { title: ' Assunto atualizado ', priority: 'low', version: 3, requestId };
  for (const actor of [staff, viewer, { ...analyst, moduleGrants: { tecnologia: { level:'manage', blockedActions:['workItemRead'] } } }]) {
    await assert.rejects(visit(router, actor, '/7', 'PATCH', change), { status: 403 });
    await assert.rejects(visit(router, actor, '/7', 'DELETE', { ...change, confirmed:true }), { status: 403 });
  }
  for (const input of [{...change, dueAt:'2050-01-01'}, {...change, version:0}, {status:'done',requestId,version:1}]) {
    await assert.rejects(visit(router, analyst, '/7', 'PATCH', input), { status: 400 });
  }
  await assert.rejects(visit(router, analyst, '/7', 'DELETE', change), { status: 400 });
  await visit(router, analyst, '/7', 'PATCH', change);
  assert.deepEqual(calls.pop().slice(0,2), [7,{changes:{title:'Assunto atualizado',priority:'low'},kind:'edit',version:3,requestId}]);
  assert.equal((await visit(router, analyst, '/7', 'DELETE', {...change,confirmed:true})).deleted, true);
  assert.equal(calls.pop()[1].kind, 'delete');
});

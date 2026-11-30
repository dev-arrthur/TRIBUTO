import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createSupportRouter } from '../src/support/routes.mjs';
import { SupportTicketStore } from '../src/support/mysql-store.mjs';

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
  assert.deepEqual(calls.pop(), { ticket: { title: 'Impressora', description: 'Atolamento', priority: 'normal', requestId }, actor: staff });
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
  const ticket = { id: 23, requesterId: staff._id, version: 1, status: 'open', createdAt: stamp, updatedAt: stamp };
  const events = [];
  const writes = [];
  const connection = { async execute(sql, values) {
    if (sql.includes('FROM platform_support_tickets WHERE id=? FOR UPDATE')) return [[ticket]];
    if (sql.startsWith('SELECT id, title')) {
      assert.ok(sql.includes(' WHERE id=?'));
      return [[...(!sql.includes('AND requester_id=?') || values[1] === staff._id ? [ticket] : [])]];
    }
    if (sql.startsWith('SELECT note, status')) return [events.filter(event => event.requestId === values[2] && event.actorId === values[1])];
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
});

import { ApiError } from '../api/validation.mjs';
import { sendAttachment } from '../api/file-types.mjs';
import { ticketPriority, ticketBodyBytes, ticketAttachment } from './ticket-fields.mjs';
import { canPerform } from '../platform/policy.mjs';

const statuses = ['open', 'in_progress', 'waiting', 'done', 'unresolved'];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const pageSize = 30;

function check(condition, message) {
  if (!condition) throw new ApiError(400, 'INVALID_INPUT', message);
}
function textField(value, limit, label) {
  check(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit, label + ' inválido.');
  return value.trim();
}
function operationId(input) {
  check(typeof input.requestId === 'string' && uuid.test(input.requestId), 'Identificador da operação inválido.');
  return input.requestId.toLowerCase();
}

export function createSupportRouter(store) {
  return { async handleHttp({ req, res, route, user, send, readBody }) {
    const team = canPerform(user, 'tecnologia', 'workItemRead');
    const manage = canPerform(user, 'tecnologia', 'workItemUpdate');
    const access = { team, manage, userId: user._id };
    if (route === '/support-tickets' && req.method === 'GET') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const scope = params.get('scope') ?? (team ? 'team' : 'mine');
      const status = params.get('status');
      const page = Number(params.get('page') ?? 1);
      check(['team', 'mine'].includes(scope), 'Fila inválida.');
      if (scope === 'team' && !team) throw new ApiError(403, 'FORBIDDEN', 'A fila de TI exige acesso ao setor Tecnologia.');
      check(!status || statuses.includes(status), 'Situação inválida.');
      check(Number.isInteger(page) && page >= 1 && page <= 1_000_000, 'Página inválida.');
      const rows = await store.list({ requesterId: scope === 'mine' ? user._id : null, status, page, pageSize });
      return send(res, 200, { items: rows.slice(0, pageSize), hasMore: rows.length > pageSize, scope, page, access });
    }
    if (route === '/support-tickets' && req.method === 'POST') {
      const input = await readBody(req, ticketBodyBytes);
      check(input.dueAt === undefined, 'O prazo é calculado pela prioridade.');
      const title = textField(input.title, 160, 'Assunto');
      const description = textField(input.description, 6000, 'Descrição');
      const priority = ticketPriority(input.priority ?? 'medium');
      const attachment = ticketAttachment(input.attachment);
      const id = await store.create({ title, description, priority, requestId: operationId(input), attachment }, user);
      return send(res, 201, { id });
    }
    const path = /^\/support-tickets\/([1-9]\d{0,9})(\/events|\/attachment)?$/.exec(route);
    if (path && !path[2] && req.method === 'GET') {
      const ticket = await store.detail(Number(path[1]), access);
      return send(res, 200, { ticket, access });
    }
    if (path?.[2] === '/attachment' && ['GET', 'HEAD'].includes(req.method)) {
      const file = await store.readAttachment(Number(path[1]), access);
      return sendAttachment(res, file, req.method === 'HEAD');
    }
    if (path && !path[2] && ['PATCH', 'DELETE'].includes(req.method)) {
      if (!manage) throw new ApiError(403, 'FORBIDDEN', 'Somente a equipe de TI autorizada pode gerenciar chamados.');
      const input = await readBody(req);
      check(Number.isInteger(input.version) && input.version > 0, 'Versão do chamado inválida.');
      const requestId = operationId(input);
      const changes = {};
      const deleting = req.method === 'DELETE';
      if (deleting) {
        check(input.confirmed === true, 'Confirme a exclusão do chamado.');
      } else {
        check(input.dueAt === undefined, 'O prazo é calculado pela prioridade.');
        if (input.title !== undefined) changes.title = textField(input.title, 160, 'Assunto');
        if (input.description !== undefined) changes.description = textField(input.description, 6000, 'Descrição');
        if (input.priority !== undefined) changes.priority = ticketPriority(input.priority);
        check(Object.keys(changes).length > 0, 'Informe o que deseja editar.');
      }
      await store.changeTicket(Number(path[1]), { kind: deleting ? 'delete' : 'edit', changes, version: input.version, requestId }, user);
      return send(res, 200, deleting ? { deleted: true } : { updated: true });
    }
    if (path?.[2] === '/events' && req.method === 'POST') {
      const input = await readBody(req);
      const status = input.status ?? null;
      if (status !== null && !manage) throw new ApiError(403, 'FORBIDDEN', 'Somente a equipe de TI pode alterar a situação.');
      check(status === null || statuses.includes(status), 'Situação inválida.');
      const note = input.note == null || input.note === '' ? '' : textField(input.note, 6000, 'Registro');
      check(status || note, 'Escreva uma ocorrência ou altere a situação.');
      check(Number.isInteger(input.version) && input.version > 0, 'Versão do chamado inválida.');
      await store.addEvent(Number(path[1]), { requestId: operationId(input), note, status, version: input.version }, user, access);
      return send(res, 200, { updated: true });
    }
    throw new ApiError(404, 'NOT_FOUND', 'Recurso de chamados não encontrado.');
  }};
}

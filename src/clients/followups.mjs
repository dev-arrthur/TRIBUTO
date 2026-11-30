import { ApiError } from '../api/validation.mjs';

const categories = new Set(['cnds', 'tributarias', 'trabalhistas', 'contabeis']);
const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const path = new RegExp('^/clients/(' + id + ')/pendencias/([a-z]+)(?:/(' + id + '))?$', 'i');

function invalid(message) { throw new ApiError(400, 'CLIENT_FOLLOWUP_INPUT', message); }

export async function handleClientFollowups({ req, res, route, user, send, readBody }, clients) {
  const match = path.exec(route);
  if (!match || !categories.has(match[2])) throw new ApiError(404, 'NOT_FOUND', 'Categoria não encontrada.');
  const [, clientId, category, itemId] = match;
  const client = await clients.get(clientId);
  if (!client) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
  if (req.method === 'GET' && !itemId) {
    const page = Number(new URL(req.url, 'http://localhost').searchParams.get('page') || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) invalid('Página inválida.');
    return send(res, 200, await clients.listFollowups(client.id, category, page));
  }
  if (req.method === 'POST' && !itemId) {
    const input = await readBody(req);
    const title = typeof input?.title === 'string' ? input.title.trim() : '';
    const note = typeof input?.note === 'string' ? input.note.trim() : '';
    if (!title || title.length > 160 || (input.note != null && typeof input.note !== 'string') || note.length > 2000) invalid('Informe um título de até 160 caracteres e uma observação de até 2.000.');
    const due = input.due === '' || input.due == null ? null : input.due;
    if (due !== null && (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0, 10) !== due)) invalid('Data inválida.');
    return send(res, 201, await clients.createFollowup(client.id, category, { title, note, due }, user._id));
  }
  if (req.method === 'PATCH' && itemId) {
    const input = await readBody(req);
    if (!['open', 'in_progress', 'done'].includes(input?.status)) invalid('Situação inválida.');
    return send(res, 200, await clients.updateFollowup(client.id, category, itemId, input.status, user._id));
  }
  throw new ApiError(404, 'NOT_FOUND', 'Rota inexistente.');
}

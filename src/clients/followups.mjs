import { ApiError } from '../api/validation.mjs';

const followupCategories = new Set(['cnds', 'tributarias', 'trabalhistas', 'contabeis']);
const documentCategories = new Set(['nfe', 'nfce', 'cte', 'nfse']);
const id = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const path = new RegExp('^/clients/(' + id + ')/(consultas|pendencias)/([a-z]+)(?:/(' + id + '))?$', 'i');

export async function handleClientConsultations({ req, res, route, send }, clients, certificates) {
  const match = path.exec(route);
  if (!match) throw new ApiError(404, 'NOT_FOUND', 'Consulta não encontrada.');
  const [, clientId, section, category, itemId] = match;
  const followup = section === 'pendencias';
  if (followup ? !followupCategories.has(category) : !documentCategories.has(category) && category !== 'certificados') {
    throw new ApiError(404, 'NOT_FOUND', 'Categoria não encontrada.');
  }
  if (req.method !== 'GET') throw new ApiError(405, 'CONSULTATION_READ_ONLY', 'Esta consulta é somente leitura.');
  if (itemId) throw new ApiError(404, 'NOT_FOUND', 'Consulta não encontrada.');
  const params = new URL(req.url, 'http://localhost').searchParams;
  const page = Number(params.get('page') ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new ApiError(400, 'INVALID_INPUT', 'Página inválida.');
  const client = await clients.get(clientId);
  if (!client) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
  if (category === 'certificados') {
    return send(res, 200, { certificate: await certificates.status(client.id) });
  }
  const cnpj = client.type === 'pj' && /^\d{14}$/.test(client.cnpj || '') ? client.cnpj : null;
  if (followup) {
    if (params.get('historico') === 'manual') {
      return send(res, 200, { ...await clients.listFollowups(client.id, category, page), origin: 'manual' });
    }
    const [snapshot, legacyAvailable] = await Promise.all([
      cnpj ? clients.listCollectedConsultations(cnpj, category, page) : { coverage: null, items: [], page, hasMore: false },
      clients.hasLegacyFollowups(client.id, category),
    ]);
    return send(res, 200, { ...snapshot, origin: 'agent', linked: !!cnpj, legacyAvailable });
  }
  const source = category.toUpperCase();
  if (!cnpj) return send(res, 200, { linked: false, documents: [], coverage: null, page, hasMore: false });
  const [documents, coverage] = await Promise.all([
    clients.listPortalDocuments(cnpj, source, page, 15), clients.documentCoverage(cnpj, source),
  ]);
  return send(res, 200, { ...documents, linked: true, coverage });
}

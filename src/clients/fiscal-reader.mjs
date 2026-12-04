import { CTE_PARTIES } from '../api/cte-parties.mjs';
import { visibleIdentity } from './visibility.mjs';
import { ApiError } from '../api/validation.mjs';
import { canAccessCompany, canPerform, companyScope, hasAllCompanyAccess } from '../platform/policy.mjs';
import { taxCategories, taxRegularity } from './fiscal-regularity.mjs';
import { fiscalCompanyPermissions, portfolioTransferOptions, transferPortfolio } from './portfolio-transfer.mjs';

const sources = ['NFE', 'NFCE', 'CTE', 'NFSE'];
const statuses = ['regular', 'pending', 'overdue', 'unknown'];
const roles = { issued: 'provider_cnpj', received: 'recipient_cnpj', intermediary: 'intermediary_cnpj',
  ...Object.fromEntries(CTE_PARTIES.map(({ role, column }) => [role, column])) };
const companyPath = /^\/fiscal\/companies\/(\d{14}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/(summary|issues|documents|collection|transfer)(?:\/(NFE|NFCE|CTE|NFSE)\/(\d{44}|\d{50}|QNFSE_[a-f\d]{64})\/events)?$/;
const jsonValue = (value, empty) => typeof value === 'string' ? JSON.parse(value) : value ?? empty;
const asIso = value => value instanceof Date ? value.toISOString() : new Date(value.replace(' ', 'T') + 'Z').toISOString();

function fail(status, code, message) { throw new ApiError(status, code, message); }

function readFilters(req, section) {
  const query = new URL(req.url, 'http://localhost').searchParams;
  const keys = {
    portfolio: ['q', 'status', 'page', 'limit'], events: ['page', 'limit'], summary: ['from', 'to'],
    documents: ['q', 'from', 'to', 'source', 'status', 'role', 'page', 'limit'], issues: ['category', 'page', 'limit'],
  }[section];
  function invalid() { fail(400, 'INVALID_FISCAL_FILTER', 'Revise os filtros da consulta fiscal.'); }
  if ([...query.keys()].some(key => !keys.includes(key) || query.getAll(key).length !== 1)) invalid();
  const filters = Object.fromEntries(query);
  const options = { status: section === 'portfolio' ? statuses : ['active', 'cancelled', 'substituted', 'unknown'],
    source: sources, role: Object.keys(roles), category: taxCategories };
  for (const key of Object.keys(options)) {
    if (filters[key] && !options[key].includes(filters[key])) invalid();
  }
  for (const key of ['from', 'to']) if (filters[key] && !/^\d{4}-(0[1-9]|1[0-2])$/.test(filters[key])) invalid();
  if (filters.from && filters.to && filters.from > filters.to) invalid();
  filters.q = (filters.q || '').trim();
  if (filters.q.length > 160) invalid();
  for (const [key, fallback, max] of [['page', 1, 1000000], ['limit', 25, 100]]) {
    const raw = filters[key] ?? String(fallback);
    if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) invalid();
    filters[key] = Number(raw);
  }
  return filters;
}

function pageData(rows, { page, limit }, key) {
  const offset = (page - 1) * limit;
  return { [key]: rows.slice(offset, offset + limit), total: rows.length, hasMore: offset + limit < rows.length, page };
}

function searchKey(text) {
  return String(text ?? '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function canReadFiscalClient(user, client) {
  if (!client || !visibleIdentity(user, client.id) || !visibleIdentity(user, client.document || client.cnpj)) return false;
  if (client.cnpj) return canAccessCompany(user, client.cnpj);
  return hasAllCompanyAccess(user) && (client.type === 'pj' || user.role === 'admin');
}

async function portfolio(store, user, filters, now) {
  const allowed = companyScope(user);
  const totals = Object.fromEntries(statuses.map(status => [status, 0]));
  const includeStandalone = hasAllCompanyAccess(user);
  if (allowed && !allowed.length && !includeStandalone) return { ...pageData([], filters, 'companies'), totals };
  const scope = allowed === null ? '' : allowed.length ? ' AND c.cnpj IN (' + allowed.map(() => '?').join(',') + ')' : ' AND 1=0';
  // Fetch only the labels and deadlines needed for classification; a source's full export can
  // also include lengthy notes that the portfolio must not load or disclose.
  const [rows, standalone] = await Promise.all([
    store.rows(`SELECT c.id,c.name,c.cnpj,s.category,s.observed_at,
      JSON_EXTRACT(s.items_json,'$[*].statusLabel') AS labels, JSON_EXTRACT(s.items_json,'$[*].due') AS dues,
      CASE WHEN JSON_LENGTH(s.items_json)<>COALESCE(JSON_LENGTH(JSON_EXTRACT(s.items_json,'$[*].due')),0)
        OR JSON_LENGTH(s.items_json)<>COALESCE(JSON_LENGTH(JSON_EXTRACT(s.items_json,'$[*].statusLabel')),0)
        THEN s.items_json END AS unaligned_items
      FROM platform_companies c LEFT JOIN platform_client_collected_consultations s
      ON s.company_cnpj=c.cnpj AND s.category IN ('cnds','tributarias') WHERE c.active=1${scope}`, allowed ?? []),
    includeStandalone ? store.rows(`SELECT id,document_number AS cnpj,COALESCE(legal_name,trade_name,nickname) AS name
      FROM platform_client_profiles WHERE active=1 AND client_type='pj' AND fiscal_cnpj IS NULL`) : [],
  ]);
  const groups = new Map();
  for (const row of [...rows, ...standalone]) {
    if (!visibleIdentity(user, row.id) || !visibleIdentity(user, row.cnpj)) continue;
    if (!groups.has(row.cnpj)) groups.set(row.cnpj, { id: row.id, name: row.name, cnpj: row.cnpj, document: row.cnpj, snapshots: new Map() });
    if (!row.category) continue;
    const labels = jsonValue(row.labels, []), dues = jsonValue(row.dues, []);
    groups.get(row.cnpj).snapshots.set(row.category, {
      collectedAt: asIso(row.observed_at), items: row.unaligned_items ? jsonValue(row.unaligned_items, [])
        : labels.map((statusLabel, i) => ({ statusLabel, due: dues[i] ?? null })),
    });
  }
  const companies = [];
  const query = searchKey(filters.q), cnpjQuery = filters.q.replace(/[./\s-]/g, '');
  for (const { snapshots, ...company } of groups.values()) {
    const result = taxRegularity(snapshots, now);
    totals[result.status]++;
    if (filters.status && filters.status !== result.status) continue;
    if (query && !searchKey(company.name).includes(query) && !(cnpjQuery && company.cnpj.includes(cnpjQuery.toUpperCase()))) continue;
    companies.push({ ...company, ...result });
  }
  companies.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id));
  return { ...pageData(companies, filters, 'companies'), totals };
}

async function readSnapshots(store, cnpj) {
  const result = new Map();
  if (!cnpj) return result;
  const rows = await store.rows(`SELECT category,observed_at,provider_name,items_json FROM platform_client_collected_consultations
    WHERE company_cnpj=? AND category IN ('cnds','tributarias')`, [cnpj]);
  for (const row of rows) result.set(row.category, {
    category: row.category, collectedAt: asIso(row.observed_at), source: row.provider_name, items: jsonValue(row.items_json, []),
  });
  return result;
}

function dateScope(filters, params) {
  const parts = [];
  if (filters.from) { parts.push('competence >= ?'); params.push(filters.from); }
  if (filters.to) { parts.push('competence <= ?'); params.push(filters.to); }
  return parts;
}

async function documentMetrics(store, cnpj, filters) {
  const params = [cnpj];
  const where = ['company_cnpj=?', 'issued_at IS NOT NULL', ...dateScope(filters, params)].join(' AND ');
  const [counts, checkpoints] = cnpj ? await Promise.all([
    store.rows(`SELECT source,COUNT(*) AS n,SUM(CASE WHEN status='active' THEN amount_cents ELSE 0 END) AS amount,
      SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled FROM documents WHERE ${where} GROUP BY source`, params),
    store.rows('SELECT source,last_nsu,updated_at FROM checkpoints WHERE company_cnpj=? ORDER BY updated_at DESC', [cnpj]),
  ]) : [[], []];
  return sources.map(source => {
    const row = counts.find(item => item.source === source);
    const checkpoint = checkpoints.find(item => item.source === source || (source === 'NFSE' && item.source === 'ADN'));
    return { source, count: row || checkpoint ? Number(row?.n ?? 0) : null,
      amountCents: row || checkpoint ? String(row?.amount ?? 0) : null,
      cancelledCount: row || checkpoint ? Number(row?.cancelled ?? 0) : null,
      lastSeenAt: checkpoint ? asIso(checkpoint.updated_at) : null, lastNsu: checkpoint ? String(checkpoint.last_nsu) : null };
  });
}

async function readDocuments(store, cnpj, filters) {
  if (!cnpj) return pageData([], filters, 'documents');
  const params = [cnpj];
  const parts = ['company_cnpj=?', ...dateScope(filters, params)];
  if (filters.source) { parts.push('source=?'); params.push(filters.source); }
  if (filters.role) { parts.push(roles[filters.role] + '=?'); params.push(cnpj); }
  if (filters.status) { parts.push("COALESCE(status,'unknown')=?"); params.push(filters.status); }
  if (filters.q) {
    const key = filters.q.replace(/[\s./-]/g, '') || filters.q;
    const searchable = ['document_key', ...Object.values(roles)];
    parts.push('(LOCATE(?,number)>0 OR ' + searchable.map(column => `LOCATE(?,${column})>0`).join(' OR ') + ')');
    params.push(filters.q, ...searchable.map(() => key));
  }
  const where = ' FROM documents WHERE ' + parts.join(' AND ');
  const offset = (filters.page - 1) * filters.limit;
  const [total, rows] = await Promise.all([
    store.count('SELECT COUNT(*) AS n' + where, params), store.rows('SELECT *' + where +
      ' ORDER BY COALESCE(issued_at,updated_at) DESC,id DESC LIMIT ? OFFSET ?', [...params, String(filters.limit), String(offset)]),
  ]);
  const documents = rows.map(row => ({ ...store.mapFiscalDocument(row), eventOnly: !row.issued_at,
    role: filters.role || Object.keys(roles).find(role => row[roles[role]] === cnpj) || 'unknown' }));
  return { documents, total, hasMore: offset + rows.length < total, page: filters.page };
}

async function readEvents(store, cnpj, source, documentKey, { page, limit }) {
  const document = cnpj && await store.one('SELECT id FROM documents WHERE company_cnpj=? AND source=? AND document_key=?', [cnpj, source, documentKey]);
  if (!document) fail(404, 'NOT_FOUND', 'Documento não encontrado.');
  const fields = 'nsu,event_type,status,received_at,issued_at,review_reason,source';
  const local = ' FROM document_events WHERE company_cnpj=? AND source=? AND document_id=?';
  let where = local;
  const params = [cnpj, source, document.id];
  if (source === 'NFSE') {
    // Imported file NSUs and national distribution NSUs are independent. When
    // a Windows ADN receipt is replayed by the server show the same event once.
    where = ` FROM (SELECT ${fields}${local}
      AND NOT EXISTS (SELECT 1 FROM document_events central WHERE central.source='ADN'
        AND central.company_cnpj=document_events.company_cnpj AND central.nsu=document_events.nsu
        AND central.document_id=document_events.document_id AND central.metadata_sha256=document_events.metadata_sha256)
      UNION ALL SELECT ${fields}${local}) AS history`;
    params.push(cnpj, 'ADN', document.id);
  }
  const offset = (page - 1) * limit;
  const [total, rows] = await Promise.all([
    store.count('SELECT COUNT(*) AS n' + where, params),
    store.rows('SELECT ' + fields + where + ' ORDER BY nsu DESC,source LIMIT ? OFFSET ?', [...params, String(limit), String(offset)]),
  ]);
  const events = rows.map(row => ({ nsu: String(row.nsu), eventType: row.event_type, status: row.status,
    ...(row.review_reason ? { reviewReason: row.review_reason } : {}),
    receivedAt: asIso(row.received_at), issuedAt: row.issued_at ? asIso(row.issued_at) : null }));
  return { events, total, page, hasMore: offset + rows.length < total };
}

export function createFiscalReader({ clients, certificates, store, adnCollection, questor, clock = () => new Date() }) {
  return async ({ req, res, route, user, send, readBody }) => {
    if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead')) fail(403, 'FORBIDDEN', 'Sem acesso à consulta fiscal.');
    const force = req.method === 'POST' && route.endsWith('/collection');
    const transferring = req.method === 'POST' && route.endsWith('/transfer');
    if (req.method !== 'GET' && !force && !transferring) fail(405, 'CONSULTATION_READ_ONLY', 'Consulta fiscal disponível apenas para leitura.');
    if (route === '/fiscal/portfolio') {
      return send(res, 200, await portfolio(store, user, readFilters(req, 'portfolio'), clock()));
    }
    const match = companyPath.exec(route);
    if (!match) fail(404, 'NOT_FOUND', 'Consulta não encontrada.');
    const [, key, action, source, documentKey] = match;
    if (source && (action !== 'documents' || (source === 'NFSE' ? !/^(?:\d{50}|QNFSE_[a-f\d]{64})$/.test(documentKey) : !/^\d{44}$/.test(documentKey)))) {
      fail(404, 'NOT_FOUND', 'Documento não encontrado.');
    }
    const section = source ? 'events' : action;
    if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    if (/^\d{14}$/.test(key) && !canAccessCompany(user, key)) fail(403, 'FORBIDDEN', 'Sem acesso ao Fiscal desta empresa.');
    const client = await clients.get(key);
    if (!canReadFiscalClient(user, client)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    if (section === 'transfer') {
      if (new URL(req.url, 'http://localhost').search) fail(400, 'PORTFOLIO_TRANSFER_INPUT', 'A transferência utiliza a empresa selecionada.');
      return send(res, 200, transferring
        ? await transferPortfolio(clients, user, client, await readBody(req, 2048))
        : await portfolioTransferOptions(clients, user, client));
    }
    const cnpj = client.type === 'pj' && /^\d{14}$/.test(client.cnpj ?? '') ? client.cnpj : null;
    if (section === 'collection') {
      if (!adnCollection) fail(503, 'COLLECTION_UNAVAILABLE', 'A coleta não está disponível nesta instalação.');
      if (new URL(req.url, 'http://localhost').search) fail(400, 'INVALID_FISCAL_FILTER', 'A coleta usa a empresa selecionada na ficha.');
      const admin = user.role === 'admin';
      if (force) {
        if (!admin) fail(403, 'FORBIDDEN', 'Somente um administrador pode solicitar a coleta.');
        if (Object.keys(await readBody(req, 256)).length) fail(400, 'INVALID_INPUT', 'A coleta usa a empresa selecionada na ficha.');
        await adnCollection.request(client, user._id);
      }
      return send(res, force ? 202 : 200, { collection: await adnCollection.status(client, admin) });
    }
    const filters = readFilters(req, section);
    if (section === 'events') return send(res, 200, questor ? await questor.readEvents(cnpj, source, documentKey, filters) : await readEvents(store, cnpj, source, documentKey, filters));
    if (section === 'documents') {
      const data = await readDocuments(store, cnpj, filters);
      if (questor && cnpj) data.documents = await questor.decorateDocuments(cnpj, data.documents);
      return send(res, 200, data);
    }
    const snapshots = await readSnapshots(store, cnpj);
    if (section === 'issues') {
      const items = taxCategories.filter(category => !filters.category || filters.category === category).flatMap(category => {
        const snap = snapshots.get(category);
        return snap ? snap.items.map(item => ({ ...item, category, source: snap.source, collectedAt: snap.collectedAt })) : [];
      });
      items.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title, 'pt-BR') ||
        a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
      return send(res, 200, pageData(items, filters, 'items'));
    }
    const [metrics, certificate] = await Promise.all([documentMetrics(store, cnpj, filters), certificates.status(client.id)]);
    if (questor && cnpj) {
      const integration = await questor.status(client);
      for (const model of metrics) {
        const streams = integration.streams.filter(stream => stream.source === model.source && stream.lastReceivedAt);
        const last = streams.map(stream => stream.lastReceivedAt).sort().at(-1);
        if (last && (!model.lastSeenAt || last > model.lastSeenAt)) model.lastSeenAt = last;
        if (model.count == null && streams.some(stream => stream.complete)) {
          model.count = 0; model.amountCents = '0'; model.cancelledCount = 0;
        }
      }
    }
    const { id, type, document, name, state, code, active, notesProvider = 'legacy' } = client;
    const categories = taxCategories.map(category => {
      const snap = snapshots.get(category);
      return { category, available: !!snap, count: snap?.items.length ?? null, source: snap?.source ?? null, collectedAt: snap?.collectedAt ?? null };
    });
    return send(res, 200, { company: { id, type, cnpj, document, name, state, code, active, notesProvider }, sources: metrics,
      certificate: certificate ? { expiresAt: certificate.expiresAt, createdAt: certificate.createdAt } : null,
      regularity: taxRegularity(snapshots, clock()), categories, ...await fiscalCompanyPermissions(clients, user, client) });
  };
}

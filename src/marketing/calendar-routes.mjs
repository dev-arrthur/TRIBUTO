import { ApiError } from '../api/validation.mjs';
import { canPerform, canAccessCompany, companyScope } from '../platform/policy.mjs';
import { socialMetricsFields } from './metrics-routes.mjs';
import { PUBLICATION_TIME_ZONE, publicationDayBounds, publicationRangeBounds, publicationMonthBounds } from './publication-fields.mjs';

const PAGE_SIZE = 30;
const RANGE_PAGE_SIZE = 100;
const FILTER_STATUSES = new Set(['planned', 'ready', 'published', 'pending', 'overdue']);
function invalid(field) { throw new ApiError(400, 'INVALID_INPUT', `Campo inválido: ${field}`); }

export async function handleMarketingCalendar({ req, res, user, store, send, publicItems, now = new Date() }) {
  if (!canPerform(user, 'marketing', 'workItemRead')) {
    throw new ApiError(403, 'FORBIDDEN', 'Sem acesso ao calendário de publicações de Marketing.');
  }
  if (req.method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET para consultar o calendário.');
  const query = new URL(req.url, 'http://localhost').searchParams;
  const companyCnpj = query.get('companyCnpj') || null;
  if (companyCnpj && !/^\d{14}$/.test(companyCnpj)) invalid('empresa');
  if (companyCnpj && !canAccessCompany(user, companyCnpj)) throw new ApiError(403, 'FORBIDDEN', 'Sem acesso à empresa.');
  const access = { companyCnpjs: companyScope(user), companyCnpj };
  const channel = query.get('channel') || '';
  if (channel && channel !== 'all') socialMetricsFields({ socialChannel: channel });
  const status = query.get('status') || '';
  if (status && status !== 'all' && !FILTER_STATUSES.has(status)) invalid('situação da publicação');
  const search = (query.get('q') || '').trim();
  if (search.length > 120) invalid('busca (até 120 caracteres)');
  const filters = { channel: channel === 'all' ? '' : channel, status: status === 'all' ? '' : status, search, now: now.toISOString() };
  const meta = { serverNow: now.toISOString(), timeZone: PUBLICATION_TIME_ZONE };
  const view = query.get('view');
  for (const field of ['date', 'month', 'view', 'from', 'to', 'page']) {
    if (query.getAll(field).length > 1) invalid(field === 'page' ? 'página' : 'mês, dia ou visualização');
  }
  if ([query.has('date'), query.has('month'), query.has('view')].filter(Boolean).length !== 1) invalid('mês, dia ou visualização');
  if (view !== 'range' && (query.has('from') || query.has('to'))) invalid('período exclusivo da visualização por intervalo');

  if (view === 'attention') {
    // Alert totals are sector-wide, independent of the calendar's display filters.
    const data = await store.marketingPublicationAttention(access, now);
    const [items, overdueItems] = await Promise.all([
      publicItems(data.items), publicItems(data.overdueItems),
    ]);
    return send(res, 200, { view, ...data, items, overdueItems, nextAt: items[0]?.scheduledAt || null, ...meta });
  }
  if (query.has('month')) {
    const range = publicationMonthBounds(query.get('month'));
    const [days, unscheduledCount] = await Promise.all([
      store.countMarketingPublications(access, { ...range, ...filters }),
      store.countMarketingUnscheduled(access, { channel: filters.channel, search }),
    ]);
    const stats = { total: 0, pending: 0, ready: 0, published: 0, overdue: 0 };
    for (const day of days) for (const key of Object.keys(stats)) stats[key] += day[key];
    return send(res, 200, { month: range.month, days, stats, unscheduledCount, ...meta });
  }
  if (view !== null && !['unscheduled', 'overdue', 'range'].includes(view)) invalid('visualização do calendário');
  const rawPage = query.get('page') ?? '1';
  if (!/^[1-9]\d*$/.test(rawPage) || Number(rawPage) > 100_000) invalid('página');
  const page = Number(rawPage);
  const range = view === 'range'
    ? publicationRangeBounds(query.get('from'), query.get('to'))
    : view ? { view } : publicationDayBounds(query.get('date'));
  const selection = view === 'range'
    ? { view, from: query.get('from'), to: query.get('to') }
    : view ? { view } : { date: range.date };
  const pageSize = view === 'range' ? RANGE_PAGE_SIZE : PAGE_SIZE;
  const rows = await store.listMarketingPublications(access, {
    ...range, ...filters, limit: pageSize + 1, offset: (page - 1) * pageSize,
  });
  const items = await publicItems(rows.slice(0, pageSize));
  return send(res, 200, {
    ...selection, items, page, pageSize, hasMore: rows.length > pageSize, ...meta,
  });
}

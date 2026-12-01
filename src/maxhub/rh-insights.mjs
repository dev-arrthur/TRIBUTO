import { ApiError } from '../api/validation.mjs';
import { maxcoinLabel } from './points.mjs';

const PAGE_SIZE = 40;
const PERSON_ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function pageOffset(query) {
  const page = query.get('page') ?? '1';
  if (!/^[1-9]\d{0,6}$/.test(page)) throw new ApiError(400, 'RH_PAGE', 'Selecione uma página válida.');
  return (Number(page) - 1) * PAGE_SIZE;
}

export async function rhInsights(store, route, query) {
  if (route === '/people/rh/feedback') {
    const month = query.get('month');
    if (month !== null && !/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(month)) {
      throw new ApiError(400, 'PEOPLE_INVALID_MONTH', 'Informe um mês válido.');
    }
    return store.rhFeedbackOverview(month);
  }
  if (route === '/people/rh/plans') {
    const search = (query.get('q') ?? '').trim();
    const status = query.get('status');
    if (search.length > 160 || (status && !['draft', 'active', 'completed'].includes(status))) {
      throw new ApiError(400, 'RH_PLAN_FILTER', 'Confira os filtros dos planos de desenvolvimento.');
    }
    return store.rhPlans(search, status, pageOffset(query), PAGE_SIZE);
  }
  if (route === '/people/rh/gamification') {
    const person = query.get('person');
    if (!PERSON_ID.test(person ?? '')) throw new ApiError(400, 'RH_PERSON', 'Selecione um colaborador.');
    const offset = pageOffset(query);
    const rows = await store.platformStore.rows(`SELECT action, points, created_at FROM platform_maxhub_points
      WHERE user_id = ? ORDER BY created_at DESC, action, event_hash LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`, [person.toLowerCase()]);
    return {
      entries: rows.slice(0, PAGE_SIZE).map(row => ({
        label: maxcoinLabel(row.action), points: Number(row.points),
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at).replace(' ', 'T') + 'Z',
      })),
      hasMore: rows.length > PAGE_SIZE,
    };
  }
  throw new ApiError(404, 'PEOPLE_NOT_FOUND', 'Área de análise indisponível.');
}

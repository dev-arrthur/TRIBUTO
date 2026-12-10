import { publicationDateParts, publicationState, shiftPublicationDay, validPublicationDate } from './marketing-publication-time.js';

export const CALENDAR_VIEWS = ['day', 'week', 'month', 'unscheduled', 'overdue'];
export function calendarWeekday(date) { return (new Date(date + 'T12:00:00Z').getUTCDay() + 6) % 7; }
export function calendarWeekLabel(date) {
  const { from, to } = calendarRange(date, 'week');
  if (!from || !to) return '';
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .formatRange(new Date(from + 'T12:00:00Z'), new Date(to + 'T12:00:00Z'));
}

// A period contains calendar dates, not 24-hour instants, so Brasília and DST
// boundaries are resolved only by the API when querying the stored timestamps.
export function calendarRange(date, view = 'month') {
  if (!validPublicationDate(date)) return { from: '', to: '', days: [] };
  let first = date, last = date;
  if (view === 'week') {
    first = shiftPublicationDay(date, -calendarWeekday(date));
    last = shiftPublicationDay(date, 6 - calendarWeekday(date));
  } else if (view === 'month') {
    const monthFirst = date.slice(0, 7) + '-01';
    const next = new Date(monthFirst + 'T12:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + 1);
    next.setUTCDate(0);
    const monthLast = next.toISOString().slice(0, 10);
    first = shiftPublicationDay(monthFirst, -calendarWeekday(monthFirst));
    last = shiftPublicationDay(monthLast, 6 - calendarWeekday(monthLast));
  }
  first = first < '1000-01-01' ? '1000-01-01' : first;
  last = last > '9998-12-31' ? '9998-12-31' : last;
  const days = [];
  for (let cursor = first; cursor && cursor <= last && days.length < 42; cursor = shiftPublicationDay(cursor, 1)) days.push(cursor);
  return { from: first, to: last, days };
}

export function groupCalendarPosts(items = []) {
  const groups = new Map();
  const sorted = [...items].sort((a, b) => (Date.parse(a.scheduledAt) || 0) - (Date.parse(b.scheduledAt) || 0) || String(a.id).localeCompare(String(b.id)));
  for (const item of sorted) {
    const { date } = publicationDateParts(item.scheduledAt);
    if (!date) continue;
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(item);
  }
  return groups;
}

export function calendarPostInView(item, { date, view, channel = '', status = '', search = '', now = Date.now() }) {
  if (item?.module !== 'marketing' || ['archived', 'deleted'].includes(item.status)) return false;
  const state = publicationState(item, now);
  if (channel && item.socialChannel !== channel) return false;
  const pending = ['open', 'in_progress'].includes(item.status);
  if (view === 'unscheduled') {
    if (item.scheduledAt || !pending || item.publicationStatus === 'published') return false;
  } else if (view === 'overdue') {
    if (!pending || state.key !== 'overdue') return false;
  } else {
    const { from, to } = calendarRange(date, view);
    const scheduled = publicationDateParts(item.scheduledAt).date;
    if (!scheduled || scheduled < from || scheduled > to) return false;
  }
  if (view !== 'overdue' && status) {
    if (status === 'pending' && (!pending || item.publicationStatus === 'published')) return false;
    if (status === 'overdue' && (!pending || state.key !== 'overdue')) return false;
    if (['planned', 'ready', 'published'].includes(status) && (item.publicationStatus || 'planned') !== status) return false;
  }
  if (search) {
    const text = [item.title, item.description, item.campaign, item.postCaption].filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    const query = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    if (!text.includes(query)) return false;
  }
  return true;
}

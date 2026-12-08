export const PUBLICATION_TIME_ZONE = 'America/Sao_Paulo';
const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: PUBLICATION_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const DAY = 86_400_000;

export function validPublicationDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1000-01-01' || value > '9998-12-31') return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function publicationDateParts(value) {
  if (!value) return { date: '', time: '' };
  const instant = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(instant.getTime())) return { date: '', time: '' };
  const parts = Object.fromEntries(PARTS.formatToParts(instant).map(({ type, value: text }) => [type, text]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

// Convert a wall-clock time in Brasília without using the device's time zone.
// Rechecking the result also rejects a nonexistent local time at a DST boundary.
export function publicationIso(date, time) {
  if (!validPublicationDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) return null;
  const wall = Date.parse(`${date}T${time}:00Z`);
  let guess = wall;
  for (let attempt = 0; attempt < 4; attempt++) {
    const local = publicationDateParts(new Date(guess));
    const delta = wall - Date.parse(`${local.date}T${local.time}:00Z`);
    if (delta === 0) return new Date(guess).toISOString();
    guess += delta;
  }
  return null;
}

export function publicationToday(now = new Date()) { return publicationDateParts(now).date; }
export function shiftPublicationDay(date, amount) {
  if (!validPublicationDate(date)) return '';
  return new Date(Date.parse(date + 'T12:00:00Z') + amount * DAY).toISOString().slice(0, 10);
}
export function shiftPublicationMonth(date, amount) {
  if (!validPublicationDate(date)) return '';
  const value = new Date(date + 'T12:00:00Z');
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + amount);
  const last = new Date(value.getTime());
  last.setUTCMonth(last.getUTCMonth() + 1);
  last.setUTCDate(0);
  value.setUTCDate(Math.min(day, last.getUTCDate()));
  return value.toISOString().slice(0, 10);
}
export function publicationDayLabel(date, { short = false } = {}) {
  if (!validPublicationDate(date)) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'UTC', weekday: short ? 'short' : 'long', day: 'numeric', month: short ? 'short' : 'long',
  }).format(new Date(date + 'T12:00:00Z'));
}

export function publicationState(item, now = Date.now()) {
  if (item.publicationStatus === 'published') return { key: 'published', label: 'Publicado' };
  if (item.status === 'done') return { key: 'done', label: 'Tarefa concluída' };
  if (item.status === 'archived') return { key: 'archived', label: 'Arquivado' };
  const timestamp = Date.parse(item.scheduledAt || '');
  if (!Number.isFinite(timestamp)) return { key: 'unscheduled', label: 'Sem agendamento' };
  if (timestamp < Number(now)) return { key: 'overdue', label: 'Atrasado' };
  if (item.publicationStatus === 'ready') return { key: 'ready', label: 'Pronto para publicar' };
  return { key: 'planned', label: 'Em produção' };
}

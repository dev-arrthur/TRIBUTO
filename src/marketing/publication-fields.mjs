import { ApiError } from '../api/validation.mjs';

export const PUBLICATION_TIME_ZONE = 'America/Sao_Paulo';
export const PUBLICATION_STATUSES = Object.freeze(['planned', 'ready', 'published']);
export const PUBLICATION_FORMATS = Object.freeze(['image', 'carousel', 'reel', 'story', 'video', 'text', 'email']);
export const PUBLICATION_DETAIL_FIELDS = Object.freeze(['scheduledAt', 'publicationStatus', 'postFormat', 'postCaption', 'publishedAt']);
const DAY = 86_400_000;
const LOCAL_DATE = new Intl.DateTimeFormat('sv-SE', {
  timeZone: PUBLICATION_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

function invalid(field) {
  throw new ApiError(400, 'INVALID_INPUT', `Campo inválido: ${field}`);
}

export function publicationDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || value < '1000-01-01' || value > '9998-12-31') invalid('data da publicação');
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid('data da publicação');
  return value;
}

export function publicationInstant(value) {
  if (value === null || value === '') return null;
  const parts = typeof value === 'string'
    && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) invalid('data e horário da publicação com fuso horário');
  publicationDate(parts[1] + '-' + parts[2] + '-' + parts[3]);
  if (+parts[4] > 23 || +parts[5] > 59 || +(parts[6] || 0) > 59) invalid('horário da publicação');
  if (parts[8] !== 'Z') {
    const [hours, minutes] = parts[8].slice(1).split(':').map(Number);
    if (hours > 14 || minutes > 59 || hours === 14 && minutes !== 0) invalid('fuso horário da publicação');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) invalid('horário da publicação');
  const normalized = date.toISOString();
  if (normalized < '1000-01-01T00:00:00.000Z' || normalized >= '9999-01-01T00:00:00.000Z') invalid('data da publicação');
  return normalized;
}

// Only supplied fields are returned, so status/checklist edits retain the schedule.
export function marketingPublicationFields(input, current = {}, now = new Date()) {
  const fields = {};
  if (input.publishedAt !== undefined) invalid('data de publicação registrada pelo servidor');
  if (input.scheduledAt !== undefined) fields.scheduledAt = publicationInstant(input.scheduledAt);
  if (input.publicationStatus !== undefined) {
    if (!PUBLICATION_STATUSES.includes(input.publicationStatus)) invalid('situação da publicação');
    fields.publicationStatus = input.publicationStatus;
    fields.publishedAt = input.publicationStatus === 'published'
      ? current.publicationStatus === 'published' && current.publishedAt ? current.publishedAt : now.toISOString()
      : null;
  }
  if (input.postFormat !== undefined) {
    if (!PUBLICATION_FORMATS.includes(input.postFormat)) invalid('formato da publicação');
    fields.postFormat = input.postFormat;
  }
  if (input.postCaption !== undefined) {
    if (typeof input.postCaption !== 'string' || input.postCaption.length > 5000) invalid('legenda da publicação (até 5.000 caracteres)');
    fields.postCaption = input.postCaption.replace(/\r\n/g, '\n').trim();
  }
  return fields;
}

export function publicPublicationFields(item) {
  return {
    scheduledAt: item.scheduledAt || null,
    publicationStatus: PUBLICATION_STATUSES.includes(item.publicationStatus) ? item.publicationStatus : 'planned',
    postFormat: PUBLICATION_FORMATS.includes(item.postFormat) ? item.postFormat : 'image',
    postCaption: item.postCaption || '',
    publishedAt: item.publishedAt || null,
  };
}

export function publicationDayKey(value) { return LOCAL_DATE.format(new Date(value)); }

function followingDate(key) {
  return new Date(new Date(key + 'T00:00:00Z').getTime() + DAY).toISOString().slice(0, 10);
}

// Resolve the first instant belonging to a local date. This also handles historic
// Brazilian daylight-saving changes without depending on MySQL timezone tables.
function localDayStart(key) {
  const utc = new Date(key + 'T00:00:00Z').getTime();
  let left = utc - 18 * 3_600_000, right = utc + 18 * 3_600_000;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (publicationDayKey(middle) < key) left = middle + 1;
    else right = middle;
  }
  return new Date(left).toISOString();
}

export function publicationDayBounds(value) {
  const date = publicationDate(value);
  return { date, from: localDayStart(date), to: localDayStart(followingDate(date)) };
}

export function publicationRangeBounds(from, to) {
  const first = publicationDate(from);
  const last = publicationDate(to);
  // Count calendar dates, not elapsed local hours: a daylight-saving change
  // can make a valid 42-day interval longer or shorter than 42 * 24 hours.
  const days = (Date.parse(last + 'T00:00:00Z') - Date.parse(first + 'T00:00:00Z')) / DAY + 1;
  if (days < 1 || days > 42) invalid('período da publicação (de 1 a 42 dias)');
  return { from: localDayStart(first), to: localDayStart(followingDate(last)) };
}

export function publicationMonthBounds(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) invalid('mês da publicação');
  const first = publicationDate(value + '-01');
  const days = [];
  let date = first;
  let from = localDayStart(first);
  while (date.startsWith(value + '-')) {
    const next = followingDate(date);
    const to = localDayStart(next);
    days.push({ date, from, to });
    date = next;
    from = to;
  }
  return { month: value, from: days[0].from, to: days.at(-1).to, days };
}

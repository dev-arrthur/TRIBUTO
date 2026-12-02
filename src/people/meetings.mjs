import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { attachNameBadges } from '../maxhub/badges.mjs';
import { MODULES, LEVELS, grantLevel } from '../platform/policy.mjs';
import { completedTenureYears } from '../platform/employment.mjs';
import { awardMaxcoin } from '../maxhub/points.mjs';

export const MEETING_DETAILS_SCHEMA = `CREATE TABLE IF NOT EXISTS platform_people_meeting_details (
  meeting_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  series_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  frequency VARCHAR(12) NOT NULL DEFAULT 'none', end_time CHAR(5) NULL,
  category VARCHAR(80) NOT NULL DEFAULT '', agenda_json TEXT NULL, cancelled_at DATETIME(3) NULL,
  KEY idx_meeting_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

export const MEETING_MODULES_SCHEMA = `CREATE TABLE IF NOT EXISTS platform_people_meeting_modules (
  user_id CHAR(36) NOT NULL PRIMARY KEY, module_id VARCHAR(30) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const meetingModules = MODULES.filter(({ legacy }) => !legacy).map(({ id, label }) => ({ id, label }));

export function meetingModuleInput(input) {
  if (!input || !Object.hasOwn(input, 'moduleId') ||
      (input.moduleId !== null && !meetingModules.some(module => module.id === input.moduleId))) {
    throw new ApiError(400, 'MEETING_MODULE_INVALID', 'Selecione um módulo válido para as reuniões.');
  }
  return input.moduleId;
}

function moduleSetting(row) {
  return row ? { userId: row.id, moduleId: row.module_id ?? null, modules: meetingModules } : null;
}

export async function getMeetingModule(platformStore, userId) {
  const row = await platformStore.one(`SELECT u.id, mm.module_id FROM platform_users u
    LEFT JOIN platform_people_meeting_modules mm ON mm.user_id = u.id WHERE u.id = ?`, [userId]);
  return moduleSetting(row);
}

export async function setMeetingModule(platformStore, userId, moduleId) {
  return platformStore.transaction(async connection => {
    // Scheduling and assignment lock the same account row before reading or writing its membership.
    const [[user]] = await connection.execute('SELECT id FROM platform_users WHERE id = ? FOR UPDATE', [userId]);
    if (!user) return null;
    if (moduleId === null) {
      await connection.execute('DELETE FROM platform_people_meeting_modules WHERE user_id = ?', [userId]);
    } else {
      await connection.execute(`INSERT INTO platform_people_meeting_modules (user_id, module_id) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE module_id = VALUES(module_id)`, [userId, moduleId]);
    }
    return moduleSetting({id:userId, module_id:moduleId});
  });
}

const peopleJoins = `FROM platform_people_meetings m
  JOIN platform_users organizer ON organizer.id = m.organizer_id
  JOIN platform_users participant ON participant.id = m.participant_id
  LEFT JOIN platform_people_meeting_details d ON d.meeting_id = m.id`;
const summaryFields = `m.id, m.organizer_id, m.participant_id, m.scheduled_day, m.scheduled_time,
  m.completed_at, d.frequency, d.end_time, d.category, d.cancelled_at,
  organizer.name AS organizer_name, organizer.active AS organizer_active,
  participant.name AS participant_name, participant.active AS participant_active`;
const personalQuery = `SELECT ${summaryFields}, m.title, m.notes, m.created_at, d.agenda_json, d.series_id,
  oe.admission_date AS organizer_admission, pe.admission_date AS participant_admission ${peopleJoins}
  LEFT JOIN platform_user_employment oe ON oe.user_id = organizer.id
  LEFT JOIN platform_user_employment pe ON pe.user_id = participant.id`;

function parseGrants(value) {
  if (typeof value !== 'string') return value ?? {};
  try { return JSON.parse(value) ?? {}; } catch { return {}; }
}

function meetingMembership(person) {
  if (!person) return [];
  if (person.module_id) return [person.module_id];
  if (person.role === 'admin') return [];
  const grants = parseGrants(person.module_grants);
  return meetingModules.filter(({id}) => LEVELS.includes(grantLevel(grants[id]))).map(({id}) => id);
}

export function sharedMeetingModules(left, right) {
  const mine = meetingMembership(left);
  const theirs = meetingMembership(right);
  return meetingModules.filter(({ id }) => mine.includes(id) && theirs.includes(id)).map(({label}) => label);
}

export async function listMeetingColleagues(platformStore, userId) {
  const rows = await platformStore.rows(`SELECT u.id, u.name, u.role, u.module_grants, mm.module_id
    FROM platform_users u LEFT JOIN platform_people_meeting_modules mm ON mm.user_id = u.id
    WHERE u.active = 1 ORDER BY u.name, u.id`);
  const mine = rows.find(row => row.id === userId);
  const colleagues = rows.filter(row => row.id !== userId).flatMap(row => {
    const modules = sharedMeetingModules(mine, row);
    return modules.length ? [{ id: row.id, name: row.name, modules }] : [];
  });
  return attachNameBadges(platformStore.pool, colleagues);
}

export function meetingDates(date, frequency, count) {
  const origin = new Date(date + 'T12:00:00Z');
  const days = [];
  for (let i = 0; i < count; i++) {
    const next = new Date(origin);
    if (frequency === 'monthly') {
      next.setUTCMonth(origin.getUTCMonth() + i + 1, 0);
      next.setUTCDate(Math.min(origin.getUTCDate(), next.getUTCDate()));
    } else {
      next.setUTCDate(origin.getUTCDate() + i * (frequency === 'fortnightly' ? 14 : 7));
    }
    if (next.getUTCFullYear() > 9999) throw new ApiError(400, 'PEOPLE_INVALID_INPUT', 'O período da série excede a data permitida.');
    days.push(next.toISOString().slice(0, 10));
  }
  return days;
}

function timestamp(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value).replace(' ', 'T') + 'Z';
}

function meetingRecord(row, summary = false) {
  const person = role => ({
    id: row[role + '_id'], name: row[role + '_name'], active: Boolean(Number(row[role + '_active'])),
    ...(summary ? {} : { tenureYears: completedTenureYears(row[role + '_admission']) }),
  });
  const record = {
    id: row.id, date: row.scheduled_day, time: row.scheduled_time, endTime: row.end_time ?? null,
    category: row.category ?? '', frequency: row.frequency ?? 'none',
    organizer: person('organizer'), participant: person('participant'),
    status: row.cancelled_at ? 'cancelled' : row.completed_at ? 'completed' : 'scheduled',
  };
  if (summary) return record;
  // Meetings saved before agenda topics existed keep their subject and original notes.
  return { ...record, title: row.title, notes: row.notes, seriesId: row.series_id ?? null,
    topics: row.agenda_json ? JSON.parse(row.agenda_json) : [row.title],
    createdAt: timestamp(row.created_at), completedAt: timestamp(row.completed_at) };
}

export async function listMeetings(platformStore, userId, overview = false) {
  const order = 'ORDER BY m.scheduled_day DESC, m.scheduled_time DESC, m.id';
  const rows = overview
    ? await platformStore.rows(`SELECT ${summaryFields} ${peopleJoins} ${order}`)
    : await platformStore.rows(`${personalQuery} WHERE m.organizer_id = ? OR m.participant_id = ? ${order}`, [userId, userId]);
  const meetings = rows.map(row => meetingRecord(row, overview));
  await attachNameBadges(platformStore.pool, meetings.flatMap(({organizer, participant}) => [organizer, participant]));
  return meetings;
}

async function getMeeting(connection, id) {
  const [[row]] = await connection.execute(personalQuery + ' WHERE m.id = ?', [id]);
  const meeting = meetingRecord(row);
  await attachNameBadges(connection, [meeting.organizer, meeting.participant]);
  return meeting;
}

export async function scheduleMeetings(platformStore, userId, fields) {
  const { participantId, date, time, endTime, category, topics, frequency, count } = fields;
  if (participantId === userId) throw new ApiError(400, 'PEOPLE_OTHER_PERSON_REQUIRED', 'Selecione outra pessoa do módulo.');
  const dates = meetingDates(date, frequency, count);
  return platformStore.transaction(async connection => {
    // Lock both calendars in stable order, including when the invitee becomes the organizer.
    const [pair] = await connection.execute(`SELECT id, module_grants, role FROM platform_users
      WHERE id IN (?, ?) AND active = 1 ORDER BY id FOR UPDATE`, [userId, participantId]);
    const [assignments] = await connection.execute(`SELECT user_id, module_id FROM platform_people_meeting_modules
      WHERE user_id IN (?, ?)`, [userId, participantId]);
    const assigned = new Map(assignments.map(row => [row.user_id, row.module_id]));
    const members = pair.map(row => ({...row, module_id:assigned.get(row.id)}));
    if (members.length !== 2 || !sharedMeetingModules(members[0], members[1]).length) {
      throw new ApiError(403, 'MEETING_MODULE', 'Selecione um colaborador ativo que pertença ao seu módulo.');
    }
    const [[conflict]] = await connection.execute(`SELECT m.scheduled_day FROM platform_people_meetings m
      LEFT JOIN platform_people_meeting_details d ON d.meeting_id = m.id
      WHERE (m.organizer_id IN (?, ?) OR m.participant_id IN (?, ?)) AND m.scheduled_day IN (${dates.map(() => '?').join(',')})
        AND m.completed_at IS NULL AND d.cancelled_at IS NULL AND m.scheduled_time < ?
        AND (d.end_time > ? OR (d.end_time IS NULL AND m.scheduled_time >= ?))
      ORDER BY m.scheduled_day LIMIT 1`, [userId, participantId, userId, participantId, ...dates, endTime, time, time]);
    if (conflict) {
      throw new ApiError(409, 'MEETING_CONFLICT', 'Já existe uma reunião nesse intervalo em ' + conflict.scheduled_day.split('-').reverse().join('/') + '.');
    }
    const now = new Date();
    const seriesId = count > 1 ? randomUUID() : null;
    const ids = dates.map(() => randomUUID());
    const meetingValues = dates.flatMap((day, index) => [ids[index], userId, participantId, topics[0], '', day, time, now]);
    await connection.execute(`INSERT INTO platform_people_meetings
      (id, organizer_id, participant_id, title, notes, scheduled_day, scheduled_time, created_at)
      VALUES ${ids.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(',')}`, meetingValues);
    const details = ids.flatMap(id => [id, seriesId, frequency, endTime, category, JSON.stringify(topics)]);
    await connection.execute(`INSERT INTO platform_people_meeting_details
      (meeting_id, series_id, frequency, end_time, category, agenda_json) VALUES ${ids.map(() => '(?, ?, ?, ?, ?, ?)').join(',')}`, details);
    return getMeeting(connection, ids[0]);
  });
}

export async function changeMeetingStatus(platformStore, userId, id, status) {
  return platformStore.transaction(async connection => {
    const [[meeting]] = await connection.execute(`SELECT m.organizer_id, m.completed_at, d.cancelled_at
      FROM platform_people_meetings m LEFT JOIN platform_people_meeting_details d ON d.meeting_id = m.id
      WHERE m.id = ? AND (m.organizer_id = ? OR m.participant_id = ?) FOR UPDATE`, [id, userId, userId]);
    if (!meeting) return null;
    if (status === 'cancelled' && meeting.organizer_id !== userId) {
      throw new ApiError(403, 'MEETING_ORGANIZER', 'Apenas quem organizou a reunião pode cancelá-la.');
    }
    if ((status === 'cancelled' && meeting.completed_at) || (status === 'completed' && meeting.cancelled_at)) {
      throw new ApiError(409, 'MEETING_CLOSED', 'Essa reunião já foi encerrada.');
    }
    if (status === 'cancelled' && !meeting.cancelled_at) {
      await connection.execute(`INSERT INTO platform_people_meeting_details (meeting_id, cancelled_at) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE cancelled_at = VALUES(cancelled_at)`, [id, new Date()]);
    }
    if (status === 'completed' && !meeting.completed_at) {
      await connection.execute('UPDATE platform_people_meetings SET completed_at = ? WHERE id = ?', [new Date(), id]);
      await awardMaxcoin(connection, userId, 'one_on_one', id);
    }
    return getMeeting(connection, id);
  });
}

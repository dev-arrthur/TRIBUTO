import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { MODULES } from '../platform/policy.mjs';
import { goalCheckInFields, goalDetails, goalFields } from '../people/fields.mjs';
import { awardMaxcoin, maxHubDay } from './points.mjs';

const ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const AREAS = MODULES.filter(m => !m.legacy).map(({ id, label }) => ({ id, label }));
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS platform_objective_settings (
    goal_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    creator_id CHAR(36) NOT NULL, details_json JSON NOT NULL,
    FOREIGN KEY (goal_id) REFERENCES platform_people_goals(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_objective_links (
    source_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    target_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    FOREIGN KEY (source_id) REFERENCES platform_people_goals(id) ON DELETE CASCADE,
    FOREIGN KEY (target_id) REFERENCES platform_people_goals(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  'CREATE TABLE IF NOT EXISTS platform_objective_map_lock (id TINYINT PRIMARY KEY) ENGINE=InnoDB',
];

const SELECT = `SELECT g.*, m.creator_id, m.details_json FROM platform_people_goals g
  LEFT JOIN platform_objective_settings m ON m.goal_id = g.id`;
const VISIBLE = `g.owner_id = ? OR m.creator_id = ?
  OR JSON_UNQUOTE(JSON_EXTRACT(m.details_json, '$.privacy')) = 'public'
  OR JSON_CONTAINS(m.details_json, JSON_QUOTE(?), '$.contributors')
  OR JSON_CONTAINS(m.details_json, JSON_QUOTE(?), '$.viewers')
  OR JSON_CONTAINS(m.details_json, JSON_QUOTE(?), '$.editors')`;

const defaults = { active: true, area: '', hierarchy: 'individual', startAt: null, privacy: 'private',
  tags: [], contributors: [], viewers: [], editors: [] };

function invalid(message) { throw new ApiError(400, 'OBJECTIVE_INPUT', message); }
function unavailable() { throw new ApiError(404, 'OBJECTIVE_MISSING', 'Objetivo indisponível.'); }
function conflict(message) { throw new ApiError(409, 'OBJECTIVE_CONFLICT', message); }
function uuid(id) { if (typeof id !== 'string' || !ID.test(id)) invalid('Selecione um registro válido.'); return id.toLowerCase(); }
function iso(date) { return date instanceof Date ? date.toISOString() : new Date(String(date).replace(' ', 'T') + 'Z').toISOString(); }

function record(row) {
  const settings = typeof row.details_json === 'string' ? JSON.parse(row.details_json) : row.details_json;
  return { ...defaults, ...settings, id: row.id, title: row.title, description: row.description,
    ownerId: row.owner_id, creatorId: row.creator_id || row.owner_id, dueAt: row.due_at,
    progress: Number(row.progress), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
}

export function objectiveAccess(item, actorId) {
  const canManage = [item.creatorId, item.ownerId].includes(actorId);
  const canEdit = canManage || item.editors.includes(actorId);
  return { canManage, canEdit, canView: canEdit || item.privacy === 'public' ||
    item.viewers.includes(actorId) || item.contributors.includes(actorId) };
}

function personList(value) {
  if (!Array.isArray(value) || value.length > 1000) invalid('Confira os colaboradores selecionados.');
  return [...new Set(value.map(uuid))];
}

export function objectiveFields(input, current = defaults, actorId) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Confira os dados do objetivo.');
  const goal = goalDetails(current, goalFields(input));
  const settings = { ...defaults, ...current, ...input };
  if (typeof settings.active !== 'boolean') invalid('Selecione a atividade do objetivo.');
  if (settings.area !== '' && !AREAS.some(a => a.id === settings.area)) invalid('Selecione uma área válida.');
  if (!['company', 'team', 'individual'].includes(settings.hierarchy)) invalid('Selecione a hierarquia.');
  if (!['public', 'private'].includes(settings.privacy)) invalid('Selecione a privacidade.');
  const ownerId = uuid(settings.ownerId ?? actorId);
  const startAt = goalFields({ dueAt: settings.startAt }, { partial: true }).dueAt;
  if (startAt && goal.dueAt && startAt > goal.dueAt) invalid('A data final deve ser igual ou posterior à data inicial.');
  if (!Array.isArray(settings.tags) || settings.tags.length > 30 ||
      settings.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.trim().length > 60)) invalid('Use até 30 etiquetas de até 60 caracteres.');
  return { title: goal.title, description: goal.description, progress: goal.progress, dueAt: goal.dueAt, ownerId,
    settings: { active: settings.active, area: settings.area, hierarchy: settings.hierarchy, startAt,
      privacy: settings.privacy, tags: [...new Set(settings.tags.map(tag => tag.trim()))],
      contributors: personList(settings.contributors), viewers: personList(settings.viewers), editors: personList(settings.editors) } };
}

function peopleIn(item) { return [...new Set([item.ownerId, ...item.contributors, ...item.viewers, ...item.editors])]; }

async function load(connection, id, actorId, access, lock = false) {
  const [[row]] = await connection.execute(SELECT + ' WHERE g.id = ?' + (lock ? ' FOR UPDATE' : ''), [id]);
  if (!row) unavailable();
  const item = record(row);
  if (!objectiveAccess(item, actorId)[access]) unavailable();
  return item;
}

function matchVersion(item, version) {
  if (version !== item.updatedAt) conflict('O objetivo mudou. Reabra os detalhes para atualizar.');
}

export function checkConnection(edges, source, target) {
  if (source === target) invalid('Selecione dois objetivos diferentes.');
  const outgoing = new Map(edges.map(e => [e.source_id, e.target_id]));
  if (outgoing.get(source) === target) return false;
  if (outgoing.has(source) || edges.some(e => e.target_id === target)) {
    conflict('Uma dessas posições já está conectada. Escolha uma ponta livre.');
  }
  const visited = new Set([source]);
  for (let next = target; next; next = outgoing.get(next)) {
    if (visited.has(next)) conflict('Esta conexão criaria um ciclo no mapa.');
    visited.add(next);
  }
  return true;
}

export class ObjectiveStore {
  constructor(platformStore) { this.platform = platformStore; }

  async initialize() {
    for (const sql of SCHEMA) await this.platform.pool.query(sql);
    await this.platform.pool.execute('INSERT IGNORE INTO platform_objective_map_lock (id) VALUES (1)');
  }

  list(actorId) {
    return this.platform.transaction(async db => {
      const [rows] = await db.execute(SELECT + ' WHERE (' + VISIBLE + ') ORDER BY g.updated_at DESC, g.id', Array(5).fill(actorId));
      const items = rows.map(row => {
        const item = record(row);
        return { ...item, ...objectiveAccess(item, actorId) };
      });
      const ids = new Set(items.map(item => item.id));
      const knownPeople = new Set(items.flatMap(item => [...peopleIn(item), item.creatorId]));
      const [people] = await db.execute('SELECT id, name, active FROM platform_users ORDER BY name, id');
      const [edges] = await db.execute('SELECT source_id, target_id FROM platform_objective_links');
      return { items, areas: AREAS, me: actorId,
        people: people.filter(p => Number(p.active) || knownPeople.has(p.id)).map(p => ({ id: p.id, name: p.name, active: Boolean(Number(p.active)) })),
        links: edges.filter(e => ids.has(e.source_id) && ids.has(e.target_id)).map(e => ({ from: e.source_id, to: e.target_id })) };
    });
  }

  save(actorId, id, input) {
    return this.platform.transaction(async db => {
      const current = id ? await load(db, id, actorId, 'canEdit', true) : undefined;
      if (current) matchVersion(current, input?.version);
      const fields = objectiveFields(input, current, actorId);
      if (current && !objectiveAccess(current, actorId).canManage) {
        const aclKeys = ['editors', 'viewers', 'contributors'];
        if (current.ownerId !== fields.ownerId || current.privacy !== fields.settings.privacy ||
            aclKeys.some(key => JSON.stringify([...current[key]].sort()) !== JSON.stringify([...fields.settings[key]].sort()))) {
          throw new ApiError(403, 'OBJECTIVE_ACCESS', 'Apenas o responsável ou criador pode alterar os participantes e a privacidade.');
        }
      }
      const previous = new Set(current ? peopleIn(current) : []);
      const added = peopleIn({ ...fields.settings, ownerId: fields.ownerId }).filter(person => !previous.has(person));
      if (added.length) {
        const [people] = await db.execute('SELECT id FROM platform_users WHERE active = 1 AND id IN (' + added.map(() => '?').join(',') + ') FOR UPDATE', added);
        if (people.length !== added.length) invalid('Selecione colaboradores ativos.');
      }
      const now = current ? new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)) : new Date();
      const goalId = id ?? randomUUID();
      if (current) {
        await db.execute('UPDATE platform_people_goals SET owner_id=?, title=?, description=?, due_at=?, progress=?, updated_at=? WHERE id=?',
          [fields.ownerId, fields.title, fields.description, fields.dueAt, fields.progress, now, goalId]);
      } else {
        await db.execute('INSERT INTO platform_people_goals (id, owner_id, title, description, due_at, progress, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
          [goalId, fields.ownerId, fields.title, fields.description, fields.dueAt, fields.progress, now, now]);
      }
      await db.execute(`INSERT INTO platform_objective_settings (goal_id, creator_id, details_json) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE details_json=VALUES(details_json)`, [goalId, current?.creatorId ?? actorId, JSON.stringify(fields.settings)]);
      return { id: goalId };
    });
  }

  history(actorId, id) {
    return this.platform.transaction(async db => {
      await load(db, id, actorId, 'canView');
      const [rows] = await db.execute('SELECT checkin_day AS day, progress, notes FROM platform_people_goal_checkins WHERE goal_id=? ORDER BY checkin_day DESC', [id]);
      return { items: rows };
    });
  }

  checkIn(actorId, id, input) {
    const { progress, notes } = goalCheckInFields(input);
    return this.platform.transaction(async db => {
      const item = await load(db, id, actorId, 'canEdit', true);
      matchVersion(item, input.version);
      const now = new Date(), day = maxHubDay(now);
      const updated = new Date(Math.max(now.getTime(), Date.parse(item.updatedAt) + 1));
      await db.execute(`INSERT INTO platform_people_goal_checkins (goal_id, checkin_day, progress, notes, created_at, updated_at)
        VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE progress=VALUES(progress), notes=VALUES(notes), updated_at=VALUES(updated_at)`,
      [id, day, progress, notes, now, updated]);
      await db.execute('UPDATE platform_people_goals SET progress=?, updated_at=? WHERE id=?', [progress, updated, id]);
      await awardMaxcoin(db, actorId, 'objective', id + ':' + day);
      return { id, progress };
    });
  }

  connect(actorId, source, target, remove) {
    return this.platform.transaction(async db => {
      // Serialize graph edits so two overlapping chains cannot be closed into a cycle concurrently.
      await db.execute('SELECT id FROM platform_objective_map_lock WHERE id=1 FOR UPDATE');
      for (const id of [...new Set([source, target])].sort()) await load(db, id, actorId, 'canEdit', true);
      if (remove) {
        await db.execute('DELETE FROM platform_objective_links WHERE source_id=? AND target_id=?', [source, target]);
      } else {
        const [edges] = await db.execute('SELECT source_id, target_id FROM platform_objective_links');
        if (checkConnection(edges, source, target)) await db.execute('INSERT INTO platform_objective_links (source_id,target_id) VALUES (?,?)', [source, target]);
      }
      return { saved: true };
    });
  }
}

const base = '/maxhub/objectives';
export function createObjectiveRouter(store) {
  return { async handleHttp({ req, res, route, user, send, readBody }) {
    if (route !== base && !route.startsWith(base + '/')) return false;
    const actor = user._id, method = req.method;
    if (route === base) {
      if (method === 'GET') return send(res, 200, await store.list(actor));
      if (method === 'POST') return send(res, 201, await store.save(actor, null, await readBody(req)));
    }
    const [id, action, target, ...extra] = route.slice(base.length + 1).split('/');
    if (ID.test(id) && !extra.length) {
      if (!action && !target && method === 'PUT') return send(res, 200, await store.save(actor, uuid(id), await readBody(req)));
      if (action === 'check-ins' && !target) {
        if (method === 'GET') return send(res, 200, await store.history(actor, uuid(id)));
        if (method === 'POST') return send(res, 200, await store.checkIn(actor, uuid(id), await readBody(req)));
      }
      if (action === 'next' && ID.test(target) && ['PUT', 'DELETE'].includes(method)) {
        return send(res, 200, await store.connect(actor, uuid(id), uuid(target), method === 'DELETE'));
      }
    }
    unavailable();
  } };
}

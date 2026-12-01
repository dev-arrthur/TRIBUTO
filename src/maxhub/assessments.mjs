import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ApiError } from '../api/validation.mjs';
import { canAccess } from '../platform/policy.mjs';
import { maxHubDay } from './points.mjs';
import { assessmentId, assessmentFields, behavioralResult, responseFields } from './assessments-fields.mjs';

const schema = [
  `CREATE TABLE IF NOT EXISTS platform_maxhub_assessments (
    id CHAR(36) PRIMARY KEY, title VARCHAR(160) NOT NULL, kind VARCHAR(16) NOT NULL,
    created_by CHAR(36) NOT NULL, audience VARCHAR(12) NOT NULL, due_date CHAR(10) NOT NULL,
    questions_json TEXT NOT NULL, created_at DATETIME(3) NOT NULL,
    KEY assessment_kind_date (kind,created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_assessment_assignments (
    assessment_id CHAR(36) NOT NULL, person_id CHAR(36) NOT NULL,
    answers_json MEDIUMTEXT NOT NULL, answered SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    version INT UNSIGNED NOT NULL DEFAULT 0, saved_at DATETIME(3), submitted_at DATETIME(3),
    result_json TEXT, PRIMARY KEY (assessment_id,person_id), KEY assessments_person (person_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_maxhub_assessment_history (
    assessment_id CHAR(36) NOT NULL, person_id CHAR(36) NOT NULL, version INT UNSIGNED NOT NULL,
    saved_at DATETIME(3) NOT NULL, submitted TINYINT NOT NULL, answers_json MEDIUMTEXT NOT NULL,
    PRIMARY KEY (assessment_id,person_id,version)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const campaignFields = 'a.id,a.title,a.kind,a.due_date,a.created_at,a.questions_json,a.audience';
const assignmentFields = 'r.answered,r.version,r.saved_at,r.submitted_at,r.result_json';
const assignmentJoin = ' FROM platform_maxhub_assessments a JOIN platform_maxhub_assessment_assignments r ON r.assessment_id=a.id';
const iso = value => value instanceof Date ? value.toISOString() : value ? String(value).replace(' ', 'T') + 'Z' : null;
const json = (value, fallback) => typeof value === 'string' ? JSON.parse(value) : value ?? fallback;

function campaign(row) {
  const questions = json(row.questions_json, []);
  return { id: row.id, title: row.title, kind: row.kind, dueDate: row.due_date, createdAt: iso(row.created_at),
    audience: row.audience, questions: questions.map(({ id, type, label }) => ({ id, type, label })) };
}

function assigned(row, day) {
  const { questions, ...summary } = campaign(row);
  const status = row.submitted_at ? 'submitted' : row.due_date && day > row.due_date ? 'expired' : Number(row.version) ? 'draft' : 'pending';
  return { ...summary, status, answered: Number(row.answered || 0), total: questions.length,
    submittedAt: iso(row.submitted_at), savedAt: iso(row.saved_at), result: json(row.result_json, null) };
}

function notFound() { throw new ApiError(404, 'ASSESSMENT_NOT_FOUND', 'Avaliação indisponível.'); }
function requireRh(user, level = 'view') {
  if (!canAccess(user, 'rh', level)) throw new ApiError(403, 'FORBIDDEN', 'Acesso restrito a Recursos Humanos.');
}
function requireId(value) {
  if (!assessmentId.test(value || '')) notFound();
  return value.toLowerCase();
}

export class MaxHubAssessmentStore {
  constructor(platformStore, { clock = () => new Date() } = {}) {
    this.platform = platformStore;
    this.pool = platformStore.pool;
    this.clock = clock;
  }

  async initialize() {
    for (const statement of schema) await this.pool.query(statement);
  }

  async create(userId, input) {
    const now = this.clock();
    const fields = assessmentFields(input, now);
    const id = randomUUID();
    return this.platform.transaction(async connection => {
      const params = [id, fields.title, fields.kind, userId, fields.audience, fields.dueDate, JSON.stringify(fields.questions), now];
      await connection.execute(`INSERT INTO platform_maxhub_assessments
        (id,title,kind,created_by,audience,due_date,questions_json,created_at) VALUES (?,?,?,?,?,?,?,?)`, params);
      const subset = fields.audience === 'selected';
      const filter = subset ? ` AND id IN (${fields.recipientIds.map(() => '?').join(',')})` : '';
      const [result] = await connection.execute(`INSERT INTO platform_maxhub_assessment_assignments
        (assessment_id,person_id,answers_json) SELECT ?,id,'{}' FROM platform_users WHERE active=1${filter}`, [id, ...fields.recipientIds]);
      if (!result.affectedRows || (subset && result.affectedRows !== fields.recipientIds.length)) {
        throw new ApiError(400, 'ASSESSMENT_RECIPIENT', 'Selecione destinatários ativos para esta avaliação.');
      }
      await this.platform.insertAudit(connection, 'maxhub.assessment.create', userId, id, { kind: fields.kind, recipients: result.affectedRows });
      return { id };
    });
  }

  async list(personId) {
    const [rows] = await this.pool.execute(`SELECT ${campaignFields},${assignmentFields} ${assignmentJoin}
      WHERE r.person_id=? ORDER BY a.created_at DESC,a.id`, [personId]);
    const day = maxHubDay(this.clock());
    return rows.map(row => assigned(row, day));
  }

  async manage(kind) {
    if (kind && !['review', 'behavioral'].includes(kind)) throw new ApiError(400, 'ASSESSMENT_KIND', 'Tipo de avaliação inválido.');
    const [rows, people] = await Promise.all([
      this.platform.rows(`SELECT ${campaignFields},summary.total,summary.submitted,summary.drafts
        FROM platform_maxhub_assessments a JOIN
        (SELECT assessment_id,COUNT(*) AS total,COUNT(submitted_at) AS submitted,
          SUM(version>0 AND submitted_at IS NULL) AS drafts FROM platform_maxhub_assessment_assignments GROUP BY assessment_id) summary
        ON summary.assessment_id=a.id ${kind ? 'WHERE a.kind=?' : ''} ORDER BY a.created_at DESC,a.id`, kind ? [kind] : []),
      this.platform.rows('SELECT id,name FROM platform_users WHERE active=1 ORDER BY name,id'),
    ]);
    return { items: rows.map(row => ({ ...campaign(row), total: Number(row.total), submitted: Number(row.submitted), drafts: Number(row.drafts) })), people };
  }

  async results(id) {
    const [[row]] = await this.pool.execute('SELECT * FROM platform_maxhub_assessments WHERE id=?', [id]);
    if (!row) notFound();
    const [people] = await this.pool.execute(`SELECT r.person_id,p.name,${assignmentFields} FROM platform_maxhub_assessment_assignments r
      JOIN platform_users p ON p.id=r.person_id WHERE r.assessment_id=? ORDER BY p.name,p.id`, [id]);
    const item = campaign(row);
    const day = maxHubDay(this.clock());
    return { item, people: people.map(person => {
      const { status, answered, total, submittedAt, result } = assigned({ ...row, ...person }, day);
      return { id: person.person_id, name: person.name, status, answered, total, submittedAt, result };
    }) };
  }

  async assignment(connection, id, personId, legacy, lock) {
    const suffix = lock ? ' FOR UPDATE' : '';
    if (!legacy) {
      // A campaign is shared by the entire audience. Lock only this recipient's draft while saving.
      if (lock) {
        const [[assignment]] = await connection.execute(`SELECT version FROM platform_maxhub_assessment_assignments
          WHERE assessment_id=? AND person_id=? FOR UPDATE`, [id, personId]);
        if (!assignment) notFound();
      }
      const [[row]] = await connection.execute(`SELECT ${campaignFields},${assignmentFields},r.answers_json ${assignmentJoin}
        WHERE a.id=? AND r.person_id=?`, [id, personId]);
      if (!row) notFound();
      return row;
    }
    // The original assignment stays authoritative for recipients and final responses, including submissions by older clients.
    const [[note]] = await connection.execute(`SELECT n.id,n.title,n.body,n.created_at,s.response,s.responded_at
      FROM platform_people_notes n JOIN platform_people_review_assignments s ON n.id=s.note_id
      WHERE n.kind='review' AND n.id=? AND n.recipient_id=?${suffix}`, [id, personId]);
    if (!note) notFound();
    const [[draft = {}]] = await connection.execute(`SELECT * FROM platform_maxhub_assessment_assignments
      WHERE assessment_id=? AND person_id=?${suffix}`, [id, personId]);
    const row = { ...draft, ...note, title: note.title || 'Avaliação', kind: 'review', audience: 'selected', due_date: null,
      questions_json: [{ id: 'q1', label: note.body, type: 'text' }], version: Number(draft.version || 0) };
    if (note.responded_at && !row.submitted_at) {
      Object.assign(row, { submitted_at: note.responded_at, saved_at: note.responded_at, answered: 1,
        answers_json: { q1: note.response }, version: row.version + 1, externalFinal: true });
    }
    return row;
  }

  async readDetail(connection, row, personId, includeHistory = true) {
    const [historyRows] = includeHistory ? await connection.execute(`SELECT version,saved_at,submitted,answers_json FROM platform_maxhub_assessment_history
      WHERE assessment_id=? AND person_id=? ORDER BY version DESC`, [row.id, personId]) : [[]];
    const history = historyRows.map(entry => ({ version: Number(entry.version), savedAt: iso(entry.saved_at),
      submitted: Boolean(Number(entry.submitted)), answers: json(entry.answers_json, {}) }));
    if (includeHistory && row.externalFinal) history.unshift({ version: row.version, savedAt: iso(row.submitted_at), submitted: true, answers: row.answers_json });
    return { ...assigned(row, maxHubDay(this.clock())), questions: campaign(row).questions, answers: json(row.answers_json, {}),
      version: Number(row.version || 0), history };
  }

  async detail(id, personId, legacy = false) {
    return this.platform.transaction(async connection => {
      const row = await this.assignment(connection, id, personId, legacy, false);
      return this.readDetail(connection, row, personId);
    });
  }

  async save(id, personId, input, legacy = false) {
    return this.platform.transaction(async connection => {
      const row = await this.assignment(connection, id, personId, legacy, true);
      const questions = json(row.questions_json, []);
      const { answers, version, submit } = responseFields(input, questions);
      const now = this.clock();
      const unchanged = isDeepStrictEqual(answers, json(row.answers_json, {}));
      if (unchanged && Boolean(row.submitted_at) === submit) return this.readDetail(connection, row, personId, input.includeHistory !== false);
      if (row.submitted_at) throw new ApiError(409, 'ASSESSMENT_SUBMITTED', 'A avaliação já foi enviada.');
      if (row.due_date && row.due_date < maxHubDay(now)) throw new ApiError(409, 'ASSESSMENT_EXPIRED', 'O prazo de resposta terminou.');
      if (version !== Number(row.version || 0)) throw new ApiError(409, 'ASSESSMENT_VERSION', 'Uma versão mais recente foi salva. Reabra a avaliação para continuar.');
      const result = row.kind === 'behavioral' && submit ? behavioralResult(questions, answers) : null;
      const nextVersion = version + 1;
      const answersJson = JSON.stringify(answers);
      const count = Object.keys(answers).length;
      const submittedAt = submit ? now : null;
      await connection.execute(`INSERT INTO platform_maxhub_assessment_assignments
        (assessment_id,person_id,answers_json,answered,version,saved_at,submitted_at,result_json) VALUES (?,?,?,?,?,?,?,?)
        ON DUPLICATE KEY UPDATE answers_json=VALUES(answers_json),answered=VALUES(answered),version=VALUES(version),
          saved_at=VALUES(saved_at),submitted_at=VALUES(submitted_at),result_json=VALUES(result_json)`,
      [id, personId, answersJson, count, nextVersion, now, submittedAt, result ? JSON.stringify(result) : null]);
      await connection.execute(`INSERT INTO platform_maxhub_assessment_history (assessment_id,person_id,version,saved_at,submitted,answers_json)
        VALUES (?,?,?,?,?,?)`, [id, personId, nextVersion, now, submit, answersJson]);
      if (legacy && submit) await connection.execute('UPDATE platform_people_review_assignments SET response=?,responded_at=? WHERE note_id=?',
        [answers.q1, now, id]);
      if (result) await connection.execute(`INSERT INTO platform_maxhub_behavioral_profiles (user_id,label) VALUES (?,?)
        ON DUPLICATE KEY UPDATE label=VALUES(label)`, [personId, result.label]);
      Object.assign(row, { answers_json: answers, answered: count, version: nextVersion, saved_at: now, submitted_at: submittedAt, result_json: result });
      return this.readDetail(connection, row, personId, input.includeHistory !== false);
    });
  }
}

const base = '/maxhub/assessments';
export function createMaxHubAssessmentRouter(store) {
  return { async handleHttp({ req, res, route, user, send, readBody }) {
    if (route !== base && !route.startsWith(base + '/')) return false;
    const [, section, sub, target] = route.slice(base.length).split('/');
    const method = req.method;
    if (!section && method === 'GET') return send(res, 200, { items: await store.list(user._id) });
    if (!section && method === 'POST') {
      requireRh(user, 'edit');
      return send(res, 201, { item: await store.create(user._id, await readBody(req, 512_000)) });
    }
    if (section === 'manage' && !sub && method === 'GET') {
      requireRh(user);
      const kind = new URL(req.url, 'http://localhost').searchParams.get('kind');
      return send(res, 200, { ...await store.manage(kind), canCreate: canAccess(user, 'rh', 'edit') });
    }
    if (section === 'profile' && method === 'GET' && !target) {
      const personId = requireId(sub);
      if (personId !== user._id) requireRh(user);
      return send(res, 200, { items: await store.list(personId) });
    }
    const legacy = section === 'legacy';
    const id = requireId(legacy ? sub : section);
    const action = legacy ? target : sub;
    if (!action && method === 'GET') {
      const requested = legacy && new URL(req.url, 'http://localhost').searchParams.get('personId');
      const personId = requested ? requireId(requested) : user._id;
      if (personId !== user._id) requireRh(user);
      return send(res, 200, { item: await store.detail(id, personId, legacy) });
    }
    if (action === 'response' && method === 'PUT') {
      return send(res, 200, { item: await store.save(id, user._id, await readBody(req, 512_000), legacy) });
    }
    if (!legacy && action === 'results' && method === 'GET') {
      requireRh(user);
      if (target) return send(res, 200, { item: await store.detail(id, requireId(target)) });
      return send(res, 200, await store.results(id));
    }
    notFound();
  } };
}

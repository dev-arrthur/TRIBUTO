import assert from 'node:assert/strict';
import test from 'node:test';
import { assessmentFields, responseFields, behavioralResult } from '../src/maxhub/assessments-fields.mjs';
import { MaxHubAssessmentStore, createMaxHubAssessmentRouter } from '../src/maxhub/assessments.mjs';

const id = 'aaaaaaaa-1111-1111-1111-111111111111';
const personId = 'bbbbbbbb-2222-2222-2222-222222222222';
const now = new Date('2026-12-02T01:00:00Z'); // It is still December 1st in São Paulo.
const review = { title: 'Revisão do trimestre', kind: 'review', dueDate: '2026-12-01', audience: 'all', questions: ['Quais foram suas conquistas?'] };
const behavior = { ...review, kind: 'behavioral' };

test('assignment dates, audience, question limits and rating scale are validated', () => {
  const fields = assessmentFields({ ...review, audience: 'selected', recipientIds: [personId.toUpperCase(), personId] }, now);
  assert.deepEqual(fields.recipientIds, [personId]);
  for (const change of [{ dueDate: '2026-11-30' }, { dueDate: '2027-02-29' }, { dueDate: '02/12/2026' },
    { questions: [] }, { questions: [' '] }, { audience: 'selected', recipientIds: [] }, { audience: 'selected', recipientIds: ['other'] }]) {
    assert.throws(() => assessmentFields({ ...review, ...change }, now), { status: 400 });
  }
  assert.throws(() => responseFields({ answers: {}, submit: true, version: 0 }, fields.questions), { status: 400 });
  assert.throws(() => responseFields({ answers: { unknown: 'A' }, submit: false, version: 0 }, fields.questions), { status: 400 });
  const { questions } = assessmentFields(behavior, now);
  const answers = Object.fromEntries(questions.map(q => [q.id, q.dimension === 'Planejamento' ? 5 : 2]));
  assert.equal(questions.length, 12);
  assert.deepEqual(behavioralResult(questions, responseFields({ answers, submit: true, version: 0 }, questions).answers),
    { label: 'Planejamento', scores: { 'Execução': 25, 'Comunicação': 25, Planejamento: 100, 'Análise': 25 } });
  assert.throws(() => responseFields({ answers: { [questions[0].id]: 6 }, submit: false, version: 0 }, questions), { status: 400 });
});

test('management requires RH access, creation requires edit and response writes use the signed-in employee', async () => {
  const calls = [];
  const router = createMaxHubAssessmentRouter({
    manage: async () => ({ items: [], people: [] }),
    detail: (...args) => { calls.push(args); return {}; },
    save: (...args) => { calls.push(args); return {}; },
    results: () => ({ people: [] }), create: () => ({ id }),
  });
  const employee = { _id: personId, active: true, role: 'user', moduleGrants: { fiscal: 'edit' } };
  const rh = { ...employee, moduleGrants: { rh: 'view' } };
  async function request(user, method, suffix, input = {}) {
    const route = '/maxhub/assessments' + suffix.split('?')[0];
    const url = '/v1/platform/maxhub/assessments' + suffix;
    return router.handleHttp({ user, req: { method, url }, route, send: (_res, status, body) => ({ status, body }), readBody: () => input });
  }
  for (const path of ['/manage', '/' + id + '/results', '/' + id + '/results/' + id, '/profile/' + id, '/legacy/' + id + '?personId=' + id]) {
    await assert.rejects(request(employee, 'GET', path), { status: 403 });
  }
  assert.equal((await request(rh, 'GET', '/manage')).body.canCreate, false);
  await assert.rejects(request(rh, 'POST', ''), { status: 403 });
  assert.equal((await request({ ...rh, role: 'admin' }, 'POST', '')).status, 201);
  await request(employee, 'PUT', '/' + id + '/response', { personId: id });
  assert.equal(calls.at(-1)[1], personId);
  await request(rh, 'GET', '/legacy/' + id + '?personId=' + id);
  assert.deepEqual(calls.at(-1), [id, id, true]);
});

// A transaction double records the durable changes as one unit, including the published profile.
function fixture({ legacy = false } = {}) {
  const fields = assessmentFields(legacy ? review : behavior, now);
  const base = { id, title: fields.title, kind: fields.kind, due_date: fields.dueDate, audience: fields.audience,
    questions_json: JSON.stringify(fields.questions), created_at: now };
  const note = { id, title: review.title, body: review.questions[0], created_at: now, responded_at: null };
  let state = { saved: legacy ? null : { version: 0, answered: 0, answers_json: '{}' }, history: [], note, profile: null };
  let clock = now;
  let failPublish = false;
  const platform = { transaction: async fn => {
    const working = structuredClone(state);
    const connection = { execute: async (sql, p) => {
      if (sql.startsWith('SELECT version FROM')) return [[...(p[1] === personId ? [working.saved] : [])]];
      if (sql.startsWith('SELECT a.id')) return [[...(p[1] === personId ? [{ ...base, ...working.saved }] : [])]];
      if (sql.startsWith('SELECT n.id')) return [[...(p[1] === personId ? [working.note] : [])]];
      if (sql.startsWith('SELECT * FROM platform_maxhub_assessment_assignments')) return [[...(working.saved ? [working.saved] : [])]];
      if (sql.startsWith('SELECT version,saved_at')) return [[...working.history].reverse()];
      if (sql.startsWith('INSERT INTO platform_maxhub_assessment_assignments')) {
        const [, , answers_json, answered, version, saved_at, submitted_at, result_json] = p;
        working.saved = { answers_json, answered, version, saved_at, submitted_at, result_json };
      } else if (sql.startsWith('INSERT INTO platform_maxhub_assessment_history')) {
        const [, , version, saved_at, submitted, answers_json] = p;
        working.history.push({ version, saved_at, submitted, answers_json });
      } else if (sql.startsWith('UPDATE platform_people_review_assignments')) {
        [working.note.response, working.note.responded_at] = p;
      } else if (sql.startsWith('INSERT INTO platform_maxhub_behavioral_profiles')) {
        if (failPublish) throw new Error('profile unavailable');
        working.profile = p[1];
      } else throw new Error('Unexpected query: ' + sql);
      return [{}];
    } };
    const result = await fn(connection);
    state = working;
    return result;
  } };
  const store = new MaxHubAssessmentStore(platform, { clock: () => clock });
  const save = (version, answers, submit = false) => store.save(id, personId, { version, answers, submit }, legacy);
  const detail = () => store.detail(id, personId, legacy);
  return { store, save, detail, fields, state: () => state, tick: date => { clock = date; }, fail: value => { failPublish = value; } };
}

test('autosaved history survives refresh, rejects stale updates, respects local deadline and publishes atomically', async () => {
  const app = fixture();
  const { questions } = app.fields;
  const answers = Object.fromEntries(questions.map(q => [q.id, q.dimension === 'Análise' ? 5 : 2]));
  const draft = { [questions[0].id]: 2 };
  const saved = await app.save(0, draft);
  assert.equal(saved.status, 'draft');
  assert.equal((await app.detail()).history.length, 1);
  assert.equal((await app.save(0, draft)).version, 1);
  await assert.rejects(app.save(0, answers), { code: 'ASSESSMENT_VERSION' });
  app.tick(new Date('2026-12-02T03:00:00Z'));
  await assert.rejects(app.save(1, answers, true), { code: 'ASSESSMENT_EXPIRED' });
  assert.deepEqual((await app.detail()).answers, draft);
  app.tick(now);
  app.fail(true);
  await assert.rejects(app.save(1, answers, true), /profile unavailable/);
  assert.equal((await app.detail()).version, 1);
  app.fail(false);
  const final = await app.save(1, answers, true);
  assert.equal(final.status, 'submitted');
  assert.equal(app.state().profile, 'Análise');
  assert.deepEqual(final.history.map(revision => revision.version), [2, 1]);
  assert.equal((await app.save(1, answers, true)).version, 2);
  await assert.rejects(app.save(2, draft), { code: 'ASSESSMENT_SUBMITTED' });
  await assert.rejects(app.store.detail(id, id), { status: 404 });
});

test('a pending legacy assignment retains draft revisions and final response in the original review record', async () => {
  const app = fixture({ legacy: true });
  assert.equal((await app.detail()).status, 'pending');
  await app.save(0, { q1: 'Comecei a refletir.' });
  assert.equal((await app.detail()).version, 1);
  const final = await app.save(1, { q1: 'Minha resposta final.' }, true);
  assert.equal(app.state().note.response, 'Minha resposta final.');
  assert.equal(final.history.length, 2);
  assert.equal((await app.detail()).status, 'submitted');
  const oldClient = fixture({ legacy: true });
  await oldClient.save(0, { q1: 'Rascunho' });
  Object.assign(oldClient.state().note, { response: 'Envio pelo fluxo anterior', responded_at: now });
  const oldSubmission = await oldClient.detail();
  assert.equal(oldSubmission.answers.q1, 'Envio pelo fluxo anterior');
  assert.equal(oldSubmission.history[0].submitted, true);
  assert.equal(oldSubmission.history.length, 2);
});

test('publication snapshots the active audience and rolls back when a selected recipient is unavailable', async () => {
  const active = [id, personId];
  const sent = [];
  const platform = { insertAudit: async () => {}, transaction: async work => {
    const pending = [];
    const response = await work({ execute: async (sql, params) => {
      if (sql.includes('INSERT INTO platform_maxhub_assessments')) return [{ affectedRows: 1 }];
      assert.match(sql, /SELECT \?,id,'\{\}' FROM platform_users WHERE active=1/);
      const [assignment, ...selected] = params;
      assert.equal(sql.includes('AND id IN'), selected.length > 0);
      const recipients = selected.length ? active.filter(person => selected.includes(person)) : active;
      pending.push(...recipients.map(person => ({ assignment, person })));
      return [{ affectedRows: recipients.length }];
    } });
    sent.push(...pending);
    return response;
  } };
  const store = new MaxHubAssessmentStore(platform, { clock: () => now });
  const first = await store.create(personId, review);
  assert.deepEqual(sent.filter(row => row.assignment === first.id).map(row => row.person), active);
  const second = await store.create(personId, { ...review, audience: 'selected', recipientIds: [id] });
  assert.deepEqual(sent.filter(row => row.assignment === second.id).map(row => row.person), [id]);
  const inactiveId = 'cccccccc-3333-3333-3333-333333333333';
  await assert.rejects(store.create(personId, { ...review, audience: 'selected', recipientIds: [id, inactiveId] }), { code: 'ASSESSMENT_RECIPIENT' });
  assert.equal(sent.length, 3);
});

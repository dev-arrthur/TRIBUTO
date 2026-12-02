import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { sha256 } from '../src/api/validation.mjs';
import { goalDetails, goalFields, meetingFields, noteFields, planFields, surveyFields, surveyRating } from '../src/people/fields.mjs';
import { PeopleMySqlStore } from '../src/people/mysql-store.mjs';
import { createPeopleRouter } from '../src/people/routes.mjs';
import { createPlatformRouter } from '../src/platform/routes.mjs';

test('Pessoas normaliza progresso, valida datas e rejeita respostas fora da escala', () => {
  const assigned = goalDetails({}, goalFields({ title: ' Curso de teste ', dueAt: '2028-02-29', progress: 1 }));
  assert.deepEqual(assigned, { title: 'Curso de teste', description: '', dueAt: '2028-02-29', progress: 1, status: 'in_progress' });
  assert.equal(goalDetails(assigned, goalFields({ status: 'done' }, { partial: true })).progress, 100);
  assert.equal(goalDetails(assigned, goalFields({ progress: 0 }, { partial: true })).status, 'planned');
  assert.throws(() => goalFields({ dueAt: '2027-02-29' }, { partial: true }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.throws(() => goalFields({ progress: -1 }, { partial: true }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.throws(() => goalDetails(assigned, { status: 'in_progress', progress: 100 }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.throws(() => surveyRating({ rating: '5' }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.throws(() => surveyRating({ rating: 6 }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.equal(surveyFields({ title: 'Pesquisa', question: 'Como está o clima?' }).kind, 'engagement');
  assert.throws(() => surveyFields({ title: 'Pesquisa', question: 'Como está o clima?', kind: 'other' }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.throws(() => planFields({ title: 'PDI', status: 'completed' }), { code: 'PEOPLE_INVALID_INPUT' });
  assert.throws(() => meetingFields({ title: '1:1', participantId: randomUUID(), date: '2027-02-29', time: '10:00' }), { code: 'PEOPLE_INVALID_INPUT' });
});

test('Feedback valida anonimato explícito e notas inteiras para os oito itens da empresa', () => {
  const feedback = { recipientId: randomUUID(), text: 'Colaboração' };
  const ratings = {
    culture: 1, customer: 2, teamwork: 3, communication: 4, commitment: 5, engagement: 1, leadership: 2, active_listening: 3,
  };
  assert.deepEqual(noteFields({ ...feedback, description: ' Na reunião ', anonymous: true, ratings }),
    { ...feedback, description: 'Na reunião', anonymous: true, ratings });
  assert.deepEqual(noteFields(feedback), { ...feedback, description: '', anonymous: false, ratings: {} });
  for (const changes of [
    { anonymous: 'true' }, { ratings: [] }, { ratings: null }, { ratings: { unsupported: 1 } },
    { ratings: { culture: '5' } }, { ratings: { culture: 1.5 } }, { ratings: { culture: 0 } }, { ratings: { culture: 6 } },
  ]) {
    assert.throws(() => noteFields({ ...feedback, ...changes }), { code: 'PEOPLE_INVALID_INPUT' });
  }
});

test('Indicadores contam feedbacks por mês local e preservam a privacidade dos avaliadores', async () => {
  const secret = Buffer.alloc(32, 1);
  const key = name => createHmac('sha256', secret).update('feedback-sender:' + name).digest();
  const queries = [];
  const store = new PeopleMySqlStore({
    pool: {query: async () => {}, execute: async () => {}},
    one: async () => ({secret_key: secret}),
    rows: async (sql, args) => {
      queries.push({sql, args});
      if (sql.includes('UNION ALL')) return [
        {created_at:'2026-01-01 02:59:59', received:1, sent:0, ratings:'{"culture":1}'},
        {created_at:'2026-01-01 03:00:00', received:1, sent:0, ratings:{culture:5}},
        {created_at:'2026-01-02 12:00:00', received:1, sent:0, ratings:{}},
        {created_at:'2026-01-04 12:00:00', received:0, sent:1, ratings:{culture:1}},
      ];
      if (sql.includes('GROUP BY n.sender_id')) return [
        {sender_id:'alice', culture_count:1, culture_sum:5, teamwork_count:1, teamwork_sum:3},
        {sender_id:'bob', culture_count:1, culture_sum:1, teamwork_count:1, teamwork_sum:4},
      ];
      return [
        {sender_key:key('alice'), culture_count:2, culture_sum:6, teamwork_count:1, teamwork_sum:4},
        {sender_key:key('carol'), culture_count:1, culture_sum:3},
      ];
    },
  });
  await store.initialize();
  const result = await store.feedbackAnalytics('owner', '2026-01');
  assert.equal(result.received, 2);
  assert.equal(result.sent, 1);
  assert.equal(result.months.length, 6);
  assert.equal(result.months[0].month, '2025-08');
  assert.deepEqual(result.months.slice(-2), [
    {month:'2025-12', received:1, sent:0}, {month:'2026-01', received:2, sent:1},
  ]);
  assert.deepEqual(result.criteria.culture, {received:5, company:3});
  assert.deepEqual(result.criteria.teamwork, {received:null, company:null});
  assert.deepEqual(result.criteria.communication, {received:null, company:null});
  assert.deepEqual(queries[1].args.map(date => date.toISOString()), ['2026-01-01T03:00:00.000Z', '2026-02-01T03:00:00.000Z']);
  assert.deepEqual(queries[0].args[4], new Date('2025-08-01T03:00:00Z'));
  assert.match(queries[0].sql, /NOT EXISTS[\s\S]+platform_people_feedback_requests/);
  queries.length = 0;
  const all = await store.feedbackAnalytics('owner');
  assert.equal(all.received, 3);
  assert.deepEqual(all.criteria.culture, {received:3, company:3});
  assert.deepEqual(queries[1].args, []);
});

test('Emblemas de feedback usam apenas os participantes identificados para o leitor', async () => {
  const recipient = randomUUID();
  const sender = randomUUID();
  const hiddenSender = randomUUID();
  const badgeLookups = [];
  const common = {recipient_id:recipient, recipient_name:'Pessoa', created_at:new Date('2026-11-01T15:00:00Z')};
  const store = new PeopleMySqlStore({
    one:async () => ({secret_key:Buffer.alloc(32, 1)}),
    rows:async sql => sql.includes('FROM platform_people_anonymous_feedback')
      ? [{...common, id:'anon', sender_id:hiddenSender, sent_by_me:0}]
      : [{...common, id:'public', sender_id:sender, sender_name:'Colega'}],
    pool:{
      query:async () => {},
      execute:async (sql, ids) => {
        if (!sql.startsWith('SELECT')) return [{}];
        badgeLookups.push(ids);
        return [[{id:sender, badge_id:'tenure-17', decision:'granted'}, {id:recipient, badge_id:'birthday', decision:'granted'}]];
      },
    },
  });
  await store.initialize();
  const notes = await store.listNotes('feedback', recipient);
  assert.deepEqual(badgeLookups, [[recipient, sender]]);
  assert.equal(notes.find(note => note.id === 'anon').sender, null);
  assert.deepEqual(notes.find(note => note.id === 'public').sender.nameBadges.map(badge => badge.id), ['tenure-17']);
  for (const note of notes) assert.deepEqual(note.recipient.nameBadges.map(badge => badge.id), ['birthday']);
});

test('Pessoas usa a sessão e o CSRF da Central, preserva o titular e protege a publicação de pesquisas', async () => {
  const [person, admin, rh, rhViewer] = [
    { role: 'member' }, { role: 'admin' }, { role: 'member', moduleGrants: { rh: 'edit' } },
    { role: 'member', moduleGrants: { rh: 'view' } },
  ].map(user => ({ ...user, _id: randomUUID(), active: true }));
  const sessions = [person, admin, rh, rhViewer].map((user, index) => ({ user, userId: user._id, token: String(index + 1).repeat(64), csrfToken: `test-${index}` }));
  const [personSession, adminSession, rhSession, rhViewerSession] = sessions;
  const goalId = randomUUID();
  const reviewId = randomUUID();
  const surveyId = randomUUID();
  const reviewAssignment = { id: reviewId, status: 'pending', response: null };
  let pending = true;
  const calls = [];
  const people = createPeopleRouter({
    async listGoals(owner) { return owner === person._id ? [{ id: goalId }] : []; },
    async createGoal(owner, fields) { calls.push([owner, fields]); return { id: goalId, ...fields }; },
    async updateGoal(owner, id, fields) { return owner === person._id && id === goalId ? { id, ...fields } : null; },
    async removeGoal(owner, id) { return owner === person._id && id === goalId; },
    async listGoalCheckIns(owner, id) { return owner === person._id && id === goalId ? [] : null; },
    async checkInGoal(owner, id, fields) {
      return owner === person._id && id === goalId ? { item: { id, progress: fields.progress }, checkIn: fields } : null;
    },
    async feedbackAnalytics(owner, month) { return { owner, month }; },
    async listNotes(kind, owner, all) { return [{ kind, owner, all }]; },
    async createNote(kind, owner, fields) { return { kind, owner, ...fields }; },
    async listAvailableReviews(owner) { return owner === person._id && pending ? [reviewAssignment] : []; },
    async respondToReview(owner, id, fields) {
      if (owner !== person._id || id !== reviewId || !pending) return null;
      pending = false;
      return { id, status: 'responded', response: fields };
    },
    async rhFeedbackOverview(month) { return { month }; },
    async rhPlans(query, status, offset, limit) { return { query, status, offset, limit }; },
    async listSurveys() { return []; },
    async createSurvey(actor, fields) { assert.ok([admin._id, rh._id].includes(actor)); return { id: surveyId, ...fields, results: null }; },
    async closeSurvey(actor, id) { assert.equal(actor, admin._id); return { id, status: 'closed', results: null }; },
    async respondToSurvey(actor, id, rating) { assert.equal(actor, rhViewer._id); return { id, myRating: rating, results: null }; },
  });
  const router = createPlatformRouter({ people, store: {
    async findSession(hash) { return sessions.find(session => sha256(session.token) === hash); },
    async findUserById(id) { return sessions.find(session => session.userId === id)?.user; },
  } });
  const server = http.createServer((req, res) => router(req, res, new URL(req.url, 'http://localhost').pathname));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    async function request(path, session, { method = 'GET', body, csrf = session?.csrfToken } = {}) {
      const url = `http://127.0.0.1:${server.address().port}/v1/platform/people${path}`;
      const headers = {};
      if (session) headers.cookie = `tributo_session=${session.token}`;
      if (body) headers['content-type'] = 'application/json';
      if (csrf) headers['x-csrf-token'] = csrf;
      const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    }
    assert.equal((await request('/goals')).status, 401);
    const goal = { title: 'Aprender sobre indicadores', progress: 30, ownerId: admin._id };
    assert.equal((await request('/goals', personSession, { method: 'POST', body: goal, csrf: '' })).data.error, 'CSRF');
    assert.equal((await request('/goals', personSession, { method: 'POST', body: goal })).status, 201);
    assert.deepEqual(calls[0], [person._id, { title: goal.title, progress: 30 }]);
    assert.deepEqual((await request('/goals', adminSession)).data.items, []);
    assert.deepEqual((await request('/goals', personSession)).data.items, [{ id: goalId }]);
    const privatePath = `/goals/${goalId}`;
    assert.equal((await request(privatePath, adminSession, { method: 'PATCH', body: { progress: 100 } })).status, 404);
    assert.equal((await request(privatePath, adminSession, { method: 'DELETE' })).status, 404);
    assert.equal((await request(`${privatePath}/check-in`, adminSession)).status, 404);
    assert.equal((await request(`${privatePath}/check-in`, personSession, { method: 'POST', body: { progress: 120 } })).status, 400);
    assert.deepEqual((await request(`${privatePath}/check-in`, personSession, { method: 'POST', body: { progress: 80, notes: ' Etapa 2 ' } })).data,
      { item: { id: goalId, progress: 80 }, checkIn: { progress: 80, notes: 'Etapa 2' } });
    assert.deepEqual((await request(privatePath, personSession, { method: 'DELETE' })).data, { removed: true });
    const feedback = { recipientId: rh._id.toUpperCase(), text: ' Excelente parceria ' };
    assert.equal((await request('/feedback', personSession, { method: 'POST', body: feedback, csrf: '' })).status, 403);
    assert.deepEqual((await request('/feedback', personSession, { method: 'POST', body: feedback })).data.item,
      { kind: 'feedback', owner: person._id, recipientId: rh._id, text: 'Excelente parceria', description: '', anonymous: false, ratings: {} });
    assert.deepEqual((await request('/feedback?scope=all', adminSession)).data.items, [{ kind: 'feedback', owner: admin._id, all: false }]);
    assert.equal((await request('/feedback/analytics')).status, 401);
    assert.equal((await request('/feedback/analytics?month=2026-13', personSession)).status, 400);
    assert.deepEqual((await request('/feedback/analytics?month=2026-01&userId=other', personSession)).data,
      {owner: person._id, month:'2026-01'});
    const review = { recipientId: person._id, title: 'Desenvolvimento', text: 'Próximos passos' };
    assert.equal((await request('/reviews?scope=all', personSession)).status, 403);
    assert.equal((await request('/reviews?scope=all', rhViewerSession)).status, 200);
    for (const session of [personSession, rhViewerSession]) {
      assert.equal((await request('/reviews', session, { method: 'POST', body: review })).status, 403);
    }
    assert.equal((await request('/reviews', rhSession, { method: 'POST', body: review })).status, 201);
    assert.deepEqual((await request('/reviews?scope=all', rhSession)).data.items, [{ kind: 'review', owner: rh._id, all: true }]);
    assert.deepEqual((await request('/reviews', personSession)).data.items, [{ kind: 'review', owner: person._id, all: false }]);
    const available = '/reviews/available';
    const reviewResponse = `/reviews/${reviewId.toUpperCase()}/response`;
    assert.equal((await request(available)).status, 401);
    assert.deepEqual((await request(available, personSession)).data.items, [reviewAssignment]);
    assert.deepEqual((await request(`${available}?scope=all`, adminSession)).data.items, []);
    assert.deepEqual((await request(available, rhSession)).data.items, []);
    assert.equal((await request(reviewResponse, rhSession, { method: 'POST', body: { text: 'Resposta de outra pessoa' } })).status, 404);
    assert.equal((await request(reviewResponse, personSession, { method: 'POST', body: { text: '' } })).status, 400);
    assert.equal((await request(reviewResponse, personSession, { method: 'POST', body: { text: ' Pronto ' }, csrf: '' })).status, 403);
    assert.deepEqual((await request(reviewResponse, personSession, { method: 'POST', body: { text: ' Pronto ' } })).data.item,
      { id: reviewId, status: 'responded', response: { text: 'Pronto' } });
    assert.deepEqual((await request(available, personSession)).data.items, []);
    const survey = { title: 'Pesquisa da equipe', question: 'Como foi a semana?' };
    assert.equal((await request('/surveys', personSession, { method: 'POST', body: survey })).status, 403);
    assert.equal((await request('/surveys', adminSession, { method: 'POST', body: survey })).status, 201);
    assert.equal((await request('/surveys', adminSession, { method: 'POST', body: { ...survey, kind: 'super_survey' } })).data.item.kind, 'super_survey');
    assert.equal((await request('/surveys', personSession)).status, 403);
    assert.equal((await request('/surveys', rhViewerSession)).data.minResponses, 3);
    assert.equal((await request('/surveys', rhViewerSession, { method: 'POST', body: survey })).status, 403);
    assert.equal((await request('/surveys', rhSession, { method: 'POST', body: survey })).status, 201);
    const path = `/surveys/${surveyId}`;
    assert.equal((await request(`${path}/response`, personSession, { method: 'PUT', body: { rating: 4 } })).status, 403);
    assert.equal((await request(`${path}/response`, rhViewerSession, { method: 'PUT', body: { rating: 4 } })).data.item.myRating, 4);
    for (const section of ['feedback','plans','gamification']) {
      assert.equal((await request('/rh/' + section, personSession)).status, 403);
    }
    assert.equal((await request('/rh/feedback?month=bad', rhViewerSession)).status, 400);
    assert.deepEqual((await request('/rh/feedback?month=2026-11', rhViewerSession)).data, { month:'2026-11' });
    assert.deepEqual((await request('/rh/plans?page=2&q=ana&status=active', rhViewerSession)).data,
      { query: 'ana', status: 'active', offset: 40, limit: 40 });
    assert.equal((await request('/rh/plans?status=hidden', adminSession)).status, 400);
    assert.equal((await request('/rh/plans?page=-1', adminSession)).status, 400);
    assert.equal((await request('/rh/gamification?person=other', adminSession)).status, 400);
    assert.equal((await request(path, personSession, { method: 'PATCH', body: { status: 'closed' } })).status, 403);
    assert.equal((await request(path, adminSession, { method: 'PATCH', body: { status: 'open' } })).status, 400);
    assert.equal((await request(path, adminSession, { method: 'PATCH', body: { status: 'closed' } })).data.item.status, 'closed');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

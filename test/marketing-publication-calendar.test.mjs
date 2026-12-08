import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';
import { handleMarketingCalendar } from '../src/marketing/calendar-routes.mjs';
import { marketingPublicationFields, publicPublicationFields, publicationInstant, publicationDayKey,
  publicationDayBounds, publicationMonthBounds } from '../src/marketing/publication-fields.mjs';

const NOW = new Date('2026-12-08T15:00:00.000Z');
const COMPANY = '11222333000181';
const user = { active: true, role: 'member', companyCnpjs: [COMPANY], moduleGrants: { marketing: 'view' } };

test('publicação exige instante explícito, rejeita datas inválidas e normaliza o fuso', () => {
  assert.equal(publicationInstant('2026-12-08T12:30-03:00'), '2026-12-08T15:30:00.000Z');
  assert.equal(publicationInstant('2028-02-29T23:59:59.123Z'), '2028-02-29T23:59:59.123Z');
  assert.equal(publicationInstant(null), null);
  for (const value of ['2026-12-08', '2026-12-08T12:30', '2027-02-29T12:00Z', '2026-02-30T12:00Z',
    '2026-12-08T24:00Z', '2026-12-08T12:60Z', '2026-12-08T12:00:60Z', '2026-12-08T12:00+15:00',
    '2026-12-08T12:00+03:99', '9998-12-31T23:59-14:00', '1000-01-01T00:00+14:00', 123, {}, false]) {
    assert.throws(() => publicationInstant(value), { status: 400 }, String(value));
  }
});

test('edições parciais preservam agendamento; publicar é datado no servidor e desfazer limpa a data', () => {
  const current = { scheduledAt: '2026-12-08T15:30:00.000Z', postCaption: 'Legenda', publicationStatus: 'ready' };
  assert.deepEqual(marketingPublicationFields({ title: 'Alterar título' }, current, NOW), {});
  const published = marketingPublicationFields({ publicationStatus: 'published' }, current, NOW);
  assert.deepEqual(published, { publicationStatus: 'published', publishedAt: NOW.toISOString() });
  assert.equal(marketingPublicationFields({ publicationStatus: 'published' }, published, new Date(NOW.getTime() + 1000)).publishedAt, NOW.toISOString());
  assert.deepEqual(marketingPublicationFields({ publicationStatus: 'planned' }, published, NOW), { publicationStatus: 'planned', publishedAt: null });
  assert.deepEqual(marketingPublicationFields({ scheduledAt: null }, current), { scheduledAt: null });
  assert.equal(marketingPublicationFields({ postCaption: '  texto\r\ncom quebra  ' }).postCaption, 'texto\ncom quebra');
  for (const input of [{ publishedAt: NOW.toISOString() }, { postFormat: 'svg' }, { publicationStatus: 'sent' }, { postCaption: 'a'.repeat(5001) }]) {
    assert.throws(() => marketingPublicationFields(input), { status: 400 });
  }
  assert.deepEqual(publicPublicationFields({ dueAt: '2026-12-08' }), {
    scheduledAt: null, publicationStatus: 'planned', postFormat: 'image', postCaption: '', publishedAt: null,
  });
});

test('dias do calendário respeitam São Paulo, virada de mês, ano bissexto e antigo horário de verão', () => {
  assert.deepEqual(publicationDayBounds('2026-12-08'), {
    date: '2026-12-08', from: '2026-12-08T03:00:00.000Z', to: '2026-12-09T03:00:00.000Z',
  });
  assert.equal(publicationDayKey('2026-12-09T02:59:59.999Z'), '2026-12-08');
  assert.equal(publicationDayKey('2026-12-09T03:00:00.000Z'), '2026-12-09');
  const leap = publicationMonthBounds('2028-02');
  assert.equal(leap.days.length, 29);
  assert.equal(leap.to, '2028-03-01T03:00:00.000Z');
  const year = publicationMonthBounds('2026-12');
  assert.equal(year.days.length, 31);
  assert.equal(year.to, '2027-01-01T03:00:00.000Z');
  const dst = publicationDayBounds('2018-11-04');
  assert.equal(dst.from, '2018-11-04T03:00:00.000Z');
  assert.equal(dst.to, '2018-11-05T02:00:00.000Z');
  for (const value of ['2026-13', '2026-00', '2026-1', 'nope']) assert.throws(() => publicationMonthBounds(value), { status: 400 });
});

test('consulta MySQL restringe setor/carteira e filtra todas as páginas antes do LIMIT', async () => {
  const calls = [];
  const store = new PlatformMySqlStore({ async execute(sql, params) { calls.push({ sql, params }); return [[]]; } });
  const range = publicationDayBounds('2026-12-08');
  await store.listMarketingPublications({ companyCnpjs: [COMPANY], companyCnpj: null }, {
    ...range, channel: 'linkedin', status: 'overdue', search: "50%_ ' OR 1=1", now: NOW.toISOString(), limit: 31, offset: 30,
  });
  const { sql, params } = calls[0];
  assert.match(sql, /task.module = 'marketing'/);
  assert.match(sql, /task.status NOT IN \('archived', 'deleted'\)/);
  assert.match(sql, /company_cnpj IN \(\?\) OR company_cnpj = ''/);
  assert.match(sql, /task.status IN \('open', 'in_progress'\)/);
  assert.match(sql, /LOCATE\(LOWER\(\?\), LOWER\(CONCAT_WS/);
  assert.doesNotMatch(sql, /50%|OR 1=1|due_at/);
  assert.deepEqual(params, [COMPANY, 'linkedin', "50%_ ' OR 1=1", NOW.toISOString(), range.from, range.to, 31, 30]);
  await store.listMarketingPublications({ companyCnpjs: [] }, { view: 'unscheduled', limit: 31 });
  assert.match(calls[1].sql, /1=0 OR company_cnpj = ''/);
  assert.match(calls[1].sql, /IS NULL OR/);
});

test('resumo mensal usa intervalos locais parametrizados e totais numéricos sem limite de amostra', async () => {
  let query;
  const store = new PlatformMySqlStore({ async execute(sql, params) {
    query = { sql, params };
    return [[{ date: '2028-02-29', total: '115', pending: '90', ready: '40', published: '25', overdue: '0' }]];
  } });
  const range = publicationMonthBounds('2028-02');
  const result = await store.countMarketingPublications({ companyCnpjs: [COMPANY] }, { ...range, now: NOW.toISOString() });
  assert.deepEqual(result, [{ date: '2028-02-29', total: 115, pending: 90, ready: 40, published: 25, overdue: 0 }]);
  assert.doesNotMatch(query.sql, /LIMIT|CONVERT_TZ/);
  assert.deepEqual(query.params.slice(0, 3), [range.days[0].from, range.days[0].to, '2028-02-01']);
  assert.deepEqual(query.params.slice(-4), [NOW.toISOString(), COMPANY, range.from, range.to]);
});

test('alerta usa janela inclusiva de 24h, mantém atrasos separados e exclui tarefas concluídas', async () => {
  const calls = [];
  const store = new PlatformMySqlStore({ async execute(sql, params) {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT\n      SUM')) return [[{ upcoming: '9', overdue: '20' }]];
    return [[]];
  } });
  const data = await store.marketingPublicationAttention({ companyCnpjs: [COMPANY] }, NOW);
  assert.deepEqual(data, { items: [], overdueItems: [], upcomingCount: 9, overdueCount: 20 });
  assert.deepEqual(calls[0].params.slice(0, 3), [NOW.toISOString(), '2026-12-09T15:00:00.000Z', NOW.toISOString()]);
  for (const call of calls) {
    assert.match(call.sql, /task.status IN \('open', 'in_progress'\)/);
    assert.match(call.sql, /<> 'published'/);
    assert.ok(call.params.includes(COMPANY));
    assert.doesNotMatch(call.sql, /due_at/);
  }
  assert.match(calls[1].sql, /<= \?/);
  assert.match(calls[2].sql, /< \?/);
});

async function queryCalendar(query, store, actor = user) {
  let result;
  await handleMarketingCalendar({
    req: { method: 'GET', url: '/v1/platform/marketing/calendar?' + query }, res: {}, user: actor, store,
    send: (_, status, body) => { result = { status, body }; return true; }, publicItems: async items => items, now: NOW,
  });
  return result;
}

test('rota recusa acesso, filtros ambíguos e datas inválidas antes de consultar o banco', async () => {
  let reads = 0;
  const store = { listMarketingPublications() { reads++; return []; } };
  await assert.rejects(queryCalendar('date=2026-12-08', store, { ...user, moduleGrants: {} }), { status: 403 });
  await assert.rejects(queryCalendar('date=2026-12-08&companyCnpj=99999999000199', store), { status: 403 });
  for (const query of ['', 'date=2027-02-29', 'date=2026-12-08&month=2026-12', 'view=nope',
    'view=unscheduled&page=0', 'view=unscheduled&page=1.5', 'date=2026-12-08&channel=hack',
    'date=2026-12-08&status=deleted', 'date=2026-12-08&q=' + 'x'.repeat(121)]) {
    await assert.rejects(queryCalendar(query, store), { status: 400 }, query);
  }
  assert.equal(reads, 0);
});

test('rota pagina 30 posts, fornece relógio do servidor e mantém o filtro completo', async () => {
  let saved;
  const store = { async listMarketingPublications(access, filters) {
    saved = { access, filters };
    return Array.from({ length: 31 }, (_, index) => ({ id: String(index), scheduledAt: '2026-12-08T15:30:00.000Z' }));
  } };
  const { body } = await queryCalendar('date=2026-12-08&page=2&status=ready&channel=linkedin&q=campanha', store);
  assert.equal(body.items.length, 30);
  assert.equal(body.hasMore, true);
  assert.equal(body.page, 2);
  assert.equal(body.serverNow, NOW.toISOString());
  assert.equal(body.timeZone, 'America/Sao_Paulo');
  assert.deepEqual(saved.access, { companyCnpjs: [COMPANY], companyCnpj: null });
  assert.equal(saved.filters.offset, 30);
  assert.equal(saved.filters.limit, 31);
  assert.equal(saved.filters.from, '2026-12-08T03:00:00.000Z');
  assert.equal(saved.filters.to, '2026-12-09T03:00:00.000Z');
  assert.equal(saved.filters.search, 'campanha');
  const overdue = (await queryCalendar('view=overdue&page=3', store)).body;
  assert.equal(overdue.view, 'overdue');
  assert.equal(saved.filters.view, 'overdue');
  assert.equal(saved.filters.offset, 60);
});

test('resumo mantém publicados no calendário e atenção não herda filtros visuais', async () => {
  const store = {
    async countMarketingPublications() { return [{ date: '2026-12-08', total: 8, pending: 6, ready: 4, published: 2, overdue: 1 }]; },
    async countMarketingUnscheduled() { return 12; },
    async marketingPublicationAttention(access, at) {
      assert.deepEqual(access, { companyCnpjs: [COMPANY], companyCnpj: null });
      assert.equal(at, NOW);
      return { items: [{ id: 'next', scheduledAt: '2026-12-08T15:30:00.000Z' }], overdueItems: [{ id: 'late' }], upcomingCount: 9, overdueCount: 1 };
    },
  };
  const month = (await queryCalendar('month=2026-12', store)).body;
  assert.equal(month.stats.published, 2);
  assert.equal(month.stats.pending, 6);
  assert.equal(month.stats.ready, 4);
  assert.equal(month.unscheduledCount, 12);
  const attention = (await queryCalendar('view=attention&channel=linkedin&status=published', store)).body;
  assert.equal(attention.items[0].id, 'next');
  assert.equal(attention.nextAt, '2026-12-08T15:30:00.000Z');
  assert.equal(attention.overdueItems[0].id, 'late');
  assert.equal(attention.upcomingCount, 9);
});

test('MySQL mantém os campos de publicação ao editar os dados comuns da tarefa', async () => {
  const details = { scheduledAt: '2026-12-08T17:30:00.000Z', publicationStatus: 'ready', postCaption: 'Legenda salva', postFormat: 'carousel' };
  const row = { id: 'publicacao', module: 'marketing', company_cnpj: '', assignee_id: null, title: 'Post',
    status: 'open', updated_at: '2026-12-01 10:00:00', details_json: JSON.stringify(details) };
  const store = new PlatformMySqlStore({});
  let saved;
  store.transaction = async work => work({ async execute(sql, params) {
    if (sql.startsWith('SELECT')) return [[row]];
    if (sql.startsWith('INSERT INTO platform_marketing_task_details')) saved = JSON.parse(params[1]);
    return [{}];
  } });
  const item = await store.updateWorkItem('publicacao', { title: 'Título novo' }, {
    expected: { updatedAt: '2026-12-01T10:00:00.000Z', companyCnpj: null, assigneeId: null },
  });
  for (const [key, value] of Object.entries(details)) {
    assert.equal(item[key], value);
    assert.equal(saved[key], value);
  }
});

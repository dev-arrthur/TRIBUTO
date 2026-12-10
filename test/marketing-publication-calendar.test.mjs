import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';
import { handleMarketingCalendar } from '../src/marketing/calendar-routes.mjs';
import { marketingPublicationFields, publicPublicationFields, publicationInstant, publicationDayKey,
  publicationDayBounds, publicationRangeBounds, publicationMonthBounds } from '../src/marketing/publication-fields.mjs';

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

test('intervalos incluem a última data e limitam 42 dias de calendário mesmo ao mudar o horário de verão', () => {
  assert.deepEqual(publicationRangeBounds('2026-12-01', '2027-01-11'), {
    from: '2026-12-01T03:00:00.000Z', to: '2027-01-12T03:00:00.000Z',
  });
  assert.deepEqual(publicationRangeBounds('2028-02-29', '2028-03-01'), {
    from: '2028-02-29T03:00:00.000Z', to: '2028-03-02T03:00:00.000Z',
  });
  assert.deepEqual(publicationRangeBounds('2018-11-04', '2018-11-04'), {
    from: '2018-11-04T03:00:00.000Z', to: '2018-11-05T02:00:00.000Z',
  });
  assert.deepEqual(publicationRangeBounds('2019-01-07', '2019-02-17'), {
    from: '2019-01-07T02:00:00.000Z', to: '2019-02-18T03:00:00.000Z',
  });
  for (const [from, to] of [['2026-12-01', '2027-01-12'], ['2026-12-09', '2026-12-08'],
    ['2027-02-29', '2027-03-01'], ['2026-12-01T00:00Z', '2026-12-02'], [null, '2026-12-08'],
    ['2026-12-08', ''], ['0999-12-31', '1000-01-01'], ['9998-12-31', '9999-01-01']]) {
    assert.throws(() => publicationRangeBounds(from, to), { status: 400 }, `${from} / ${to}`);
  }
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

test('alerta inclui os limites de agora e 72h, mantém atrasos separados e exclui tarefas concluídas', async () => {
  const calls = [];
  const store = new PlatformMySqlStore({ async execute(sql, params) {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT\n      SUM')) return [[{ upcoming: '9', overdue: '20' }]];
    return [[]];
  } });
  const data = await store.marketingPublicationAttention({ companyCnpjs: [COMPANY] }, NOW);
  assert.deepEqual(data, { items: [], overdueItems: [], upcomingCount: 9, overdueCount: 20 });
  const until = '2026-12-11T15:00:00.000Z';
  assert.deepEqual(calls[0].params.slice(0, 3), [NOW.toISOString(), until, NOW.toISOString()]);
  assert.match(calls[0].sql, />= \? AND [^\n]+ <= \? THEN 1 ELSE 0 END\) AS upcoming/);
  assert.match(calls[0].sql, /< \? THEN 1 ELSE 0 END\) AS overdue/);
  for (const call of calls) {
    assert.match(call.sql, /task.status IN \('open', 'in_progress'\)/);
    assert.match(call.sql, /<> 'published'/);
    assert.ok(call.params.includes(COMPANY));
    assert.doesNotMatch(call.sql, /due_at/);
  }
  assert.match(calls[1].sql, />= \? AND [^\n]+ <= \?/);
  assert.deepEqual(calls[1].params.slice(-2), [NOW.toISOString(), until]);
  assert.match(calls[2].sql, /< \?/);
  assert.deepEqual(calls[2].params.slice(-3), [NOW.toISOString(), 6, 0]);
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
  const range = 'view=range&from=2026-12-01&to=2026-12-31';
  await assert.rejects(queryCalendar(range, store, { ...user, moduleGrants: {} }), { status: 403 });
  await assert.rejects(queryCalendar(range, store, { ...user, active: false }), { status: 403 });
  await assert.rejects(queryCalendar(range + '&companyCnpj=99999999000199', store), { status: 403 });
  for (const query of ['', 'date=2027-02-29', 'date=2026-12-08&month=2026-12', 'view=nope',
    'view=unscheduled&page=0', 'view=unscheduled&page=1.5', 'date=2026-12-08&channel=hack',
    'date=2026-12-08&status=deleted', 'date=2026-12-08&q=' + 'x'.repeat(121),
    'view=range', 'view=range&from=2026-12-08', 'view=range&to=2026-12-08',
    'view=range&from=&to=2026-12-08', 'view=range&from=2026-12-08&to=',
    'view=range&from=2026-12-09&to=2026-12-08', 'view=range&from=2026-12-01&to=2027-01-12',
    'view=range&from=2027-02-29&to=2027-03-01', 'view=range&from=2026-12-01&to=2026-12-31T23:59Z',
    'date=2026-12-08&from=2026-12-01', 'month=2026-12&to=2026-12-31',
    'view=attention&from=2026-12-01', 'view=unscheduled&to=2026-12-31', 'view=overdue&from=2026-12-01',
    range + '&date=2026-12-08', range + '&month=2026-12', range + '&view=overdue',
    range + '&from=2026-12-02', range + '&to=2026-12-30', range + '&page=1&page=2',
    range + '&page=', range + '&page=0', range + '&page=-1', range + '&page=1.5', range + '&page=100001',
    range + '&status=deleted', range + '&channel=hack', range + '&q=' + 'x'.repeat(121)]) {
    await assert.rejects(queryCalendar(query, store), { status: 400 }, query);
  }
  assert.equal(reads, 0);
});

test('intervalo pagina 100 posts com escopo e filtros completos, sem truncar silenciosamente a agenda', async () => {
  const saved = [];
  let rowCount = 101;
  const store = { async listMarketingPublications(access, filters) {
    saved.push({ access, filters });
    return Array.from({ length: rowCount }, (_, index) => ({ id: String(index), scheduledAt: '2026-12-08T15:30:00.000Z' }));
  } };
  const query = 'view=range&from=2026-12-01&to=2027-01-11';
  const { status, body } = await queryCalendar(query + '&page=2&channel=linkedin&status=ready&q=%20campanha%20&companyCnpj=' + COMPANY + '&pageSize=1&limit=999', store);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body).sort(), ['view', 'from', 'to', 'items', 'page', 'pageSize', 'hasMore', 'serverNow', 'timeZone'].sort());
  assert.equal(body.view, 'range');
  assert.equal(body.from, '2026-12-01');
  assert.equal(body.to, '2027-01-11');
  assert.equal(body.items.length, 100);
  assert.equal(body.items.at(-1).id, '99');
  assert.equal(body.page, 2);
  assert.equal(body.pageSize, 100);
  assert.equal(body.hasMore, true);
  assert.equal(body.serverNow, NOW.toISOString());
  assert.equal(body.timeZone, 'America/Sao_Paulo');
  assert.deepEqual(saved[0], {
    access: { companyCnpjs: [COMPANY], companyCnpj: COMPANY },
    filters: { from: '2026-12-01T03:00:00.000Z', to: '2027-01-12T03:00:00.000Z',
      channel: 'linkedin', status: 'ready', search: 'campanha', now: NOW.toISOString(), limit: 101, offset: 100 },
  });
  rowCount = 100;
  const last = (await queryCalendar(query + '&page=3', store)).body;
  assert.equal(last.items.length, 100);
  assert.equal(last.hasMore, false);
  assert.equal(saved[1].filters.offset, 200);
  rowCount = 0;
  const empty = (await queryCalendar('view=range&from=2026-12-08&to=2026-12-08&channel=all&status=all', store,
    { ...user, role: 'admin' })).body;
  assert.equal(empty.page, 1);
  assert.equal(empty.hasMore, false);
  assert.deepEqual(empty.items, []);
  assert.deepEqual(saved[2].access, { companyCnpjs: null, companyCnpj: null });
  assert.equal(saved[2].filters.channel, '');
  assert.equal(saved[2].filters.status, '');
  assert.equal(saved[2].filters.to, '2026-12-09T03:00:00.000Z');
});

test('intervalo usa a consulta MySQL com carteira, empresa, filtros e limites de data antes da paginação', async () => {
  let saved;
  const store = new PlatformMySqlStore({ async execute(sql, params) { saved = { sql, params }; return [[]]; } });
  await queryCalendar('view=range&from=2026-12-07&to=2026-12-13&page=2&channel=linkedin&status=ready&q=campanha&companyCnpj=' + COMPANY, store);
  assert.match(saved.sql, /task.module = 'marketing'/);
  assert.match(saved.sql, /task.status NOT IN \('archived', 'deleted'\)/);
  assert.match(saved.sql, /company_cnpj IN \(\?\) OR company_cnpj = ''/);
  assert.match(saved.sql, /task.company_cnpj = \?/);
  assert.match(saved.sql, /LOCATE\(LOWER\(\?\), LOWER\(CONCAT_WS/);
  assert.match(saved.sql, />= \? AND [^\n]+ < \? ORDER BY/);
  assert.match(saved.sql, /ASC, task.id ASC LIMIT \? OFFSET \?/);
  assert.doesNotMatch(saved.sql, /due_at|2026-12|campanha/);
  assert.deepEqual(saved.params, [COMPANY, COMPANY, 'linkedin', 'campanha', 'ready',
    '2026-12-07T03:00:00.000Z', '2026-12-14T03:00:00.000Z', 101, 100]);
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

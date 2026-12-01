import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createQuestorDesktop } from '../src/agent/questor-desktop.mjs';

const companyCnpj = '11222333000181';
const otherCnpj = '55666777000182';
const token = 'segredo-local-questor-nao-expor';
const action = 'TnConsultaFiscalDeTeste'; // A fixture, never a claimed Questor fiscal action.
const columns = ['CHAVE', 'NUMERO', 'DATA', 'EMITENTE', 'DESTINATARIO', 'VALOR', 'SITUACAO'];
const key = index => '352612' + otherCnpj + '55' + '001' + String(index).padStart(9, '0') + '1' + '00000001' + '0';
const row = (index, recipient = companyCnpj) => [key(index), String(index), '2026-12-01T10:00:00-03:00', otherCnpj, recipient, '1.234,56', index === 1 ? 'Cancelada' : 'Autorizada'];
const query = { source: 'NFE', action, companyFilter: 'CNPJCONSULTADO', fields: {
  documentKey: 'CHAVE', number: 'NUMERO', issuedAt: 'DATA', providerCnpj: 'EMITENTE', recipientCnpj: 'DESTINATARIO', amount: 'VALOR', status: 'SITUACAO',
}, statusValues: { active: ['Autorizada'], cancelled: ['Cancelada'] } };
const job = { companyCnpj, source: 'NFE', cursor: null };

async function serverFixture(t, handle) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const url = new URL(req.url, 'http://localhost');
    calls.push({ method: req.method, path: url.pathname, params: url.searchParams, body });
    res.setHeader('content-type', 'application/json');
    if (handle && await handle({ req, res, url, body, calls })) return;
    if (url.pathname === '/TnWebDMMenus/Pegar') return res.end(JSON.stringify(url.searchParams.get('_ATipo') === '2'
      ? { Text: 'Fiscal', Ordem: -9999, Childs: [{ Text: 'Consultas', Childs: [{ Name: action, Text: 'Consulta de teste' }] }] } : []));
    if (url.pathname === '/TnWebDMDadosObjetos/Pegar') return res.end(JSON.stringify({ Name: action, TipoObjeto: 'ntoConsulta', Fields: [{ Name: 'CNPJCONSULTADO', Required: true, Value: token }], QuestorVersao: '24.12.0.0' }));
    const offset = Number(url.searchParams.get('_AiDisplayStart'));
    const length = Number(url.searchParams.get('_AiDisplayLength'));
    res.end(JSON.stringify({ sEcho: 'Desc', aoColumns: columns, aaData: [row(1), row(2), row(3)].slice(offset, offset + length), iTotalDisplayRecords: 3, RecordCount: 3, Message: '' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const config = { baseUrl: 'http://127.0.0.1:' + server.address().port, tokenEnv: 'QUESTOR_DESKTOP_TOKEN', pageSize: 2, queries: [query] };
  return { calls, config, adapter: createQuestorDesktop(config, { env: { QUESTOR_DESKTOP_TOKEN: token } }) };
}

test('Desktop usa somente GET/body documentado, descobre consultas e pagina com cursor próprio', async t => {
  const { adapter, calls } = await serverFixture(t);
  const first = await adapter.readPage(job);
  assert.equal(first.documents.length, 2);
  assert.equal(first.documents[0].amountCents, 123456);
  assert.equal(first.documents[0].status, 'cancelled');
  assert.equal(first.documents[0].issuedAt, '2026-12-01T13:00:00.000Z');
  assert.equal(first.complete, false);
  assert.equal(first.hasMore, true);
  assert.equal(first.documents[0].nsu, undefined);
  const second = await adapter.readPage({ ...job, cursor: first.cursorAfter });
  assert.equal(second.documents.length, 1);
  assert.equal(second.documents[0].number, '3');
  assert.equal(second.complete, true);
  const nextRun = await adapter.readPage({ ...job, cursor: second.cursorAfter });
  assert.equal(nextRun.documents[0].number, '1');
  const nextRunEnd = await adapter.readPage({ ...job, cursor: nextRun.cursorAfter });
  assert.notEqual(nextRunEnd.cursorAfter, second.cursorAfter);
  assert.deepEqual(calls.slice(0, 2).map(call => call.params.get('_ATipo')), ['2', '6']);
  assert(calls.every(call => call.method === 'GET' && call.params.get('TokenApi') === token));
  assert.deepEqual(calls.find(call => call.path === '/TnWebDMConsulta/Pegar').body, { Filter: { CNPJCONSULTADO: companyCnpj } });
  assert(calls.every(call => !/Executar|Importar|Exportar/.test(call.path)));
});

test('uma linha de outro CNPJ, chave de outro modelo e coluna ausente rejeitam a página inteira', async t => {
  for (const mode of ['owner', 'model', 'columns']) {
    const { adapter } = await serverFixture(t, ({ res, url }) => {
      if (url.pathname !== '/TnWebDMConsulta/Pegar') return false;
      const foreign = row(1, mode === 'owner' ? otherCnpj : companyCnpj);
      if (mode === 'model') foreign[0] = foreign[0].slice(0, 20) + '65' + foreign[0].slice(22);
      res.end(JSON.stringify({ aoColumns: mode === 'columns' ? columns.slice(0, -1) : columns,
        aaData: [foreign], iTotalDisplayRecords: 1, RecordCount: 1, Message: '' }));
      return true;
    });
    await assert.rejects(adapter.readPage(job), error => ['QUESTOR_DESKTOP_SCOPE_UNVERIFIED', 'QUESTOR_DESKTOP_INVALID_DOCUMENT', 'QUESTOR_DESKTOP_COLUMNS_CHANGED'].includes(error.code));
  }
});

test('paginação incompleta e documentos repetidos não avançam silenciosamente', async t => {
  for (const mode of ['empty', 'duplicate']) {
    const { adapter } = await serverFixture(t, ({ res, url }) => {
      if (url.pathname !== '/TnWebDMConsulta/Pegar') return false;
      const offset = Number(url.searchParams.get('_AiDisplayStart'));
      res.end(JSON.stringify({ aoColumns: columns, aaData: mode === 'duplicate' ? [row(1), row(1)] : offset ? [] : [row(1), row(2)],
        iTotalDisplayRecords: 3, RecordCount: 3, Message: '' }));
      return true;
    });
    if (mode === 'duplicate') await assert.rejects(adapter.readPage(job), { code: 'QUESTOR_DESKTOP_SOURCE_CHANGED' });
    else {
      const first = await adapter.readPage(job);
      await assert.rejects(adapter.readPage({ ...job, cursor: first.cursorAfter }), { code: 'QUESTOR_DESKTOP_INCOMPLETE_PAGE' });
    }
  }
});

test('mudança do total reinicia a varredura sem pular linhas nem deixar o cursor preso', async t => {
  let changed = false;
  const { adapter, calls } = await serverFixture(t, ({ res, url }) => {
    if (url.pathname !== '/TnWebDMConsulta/Pegar') return false;
    const offset = Number(url.searchParams.get('_AiDisplayStart'));
    if (offset) changed = true;
    const rows = changed ? [row(1), row(2), row(3), row(4)] : [row(1), row(2), row(3)];
    const length = Number(url.searchParams.get('_AiDisplayLength'));
    res.end(JSON.stringify({ aoColumns: columns, aaData: rows.slice(offset, offset + length), iTotalDisplayRecords: rows.length, Message: '' }));
    return true;
  });
  const initial = await adapter.readPage(job);
  const restart = await adapter.readPage({ ...job, cursor: initial.cursorAfter });
  assert.equal(restart.documents[0].number, '1');
  assert.equal(restart.complete, false);
  const final = await adapter.readPage({ ...job, cursor: restart.cursorAfter });
  assert.deepEqual(final.documents.map(document => document.number), ['3', '4']);
  assert.equal(final.complete, true);
  assert.deepEqual(calls.filter(call => call.path === '/TnWebDMConsulta/Pegar').map(call => call.params.get('_AiDisplayStart')), ['0', '1', '0', '1']);
});

test('duas varreduras vazias no mesmo instante ainda têm recibos de coleta distintos', async () => {
  const client = createQuestorDesktop({ baseUrl: 'http://127.0.0.1:8080', queries: [query] }, {
    env: { QUESTOR_DESKTOP_TOKEN: token }, clock: () => new Date('2026-12-01T13:00:00Z'), requestJson: async url => {
      if (url.pathname === '/TnWebDMMenus/Pegar') return [{ Name: action }];
      if (url.pathname === '/TnWebDMDadosObjetos/Pegar') return { Name: action, Fields: [] };
      return { aoColumns: columns, aaData: [], iTotalDisplayRecords: 0, Message: '' };
    },
  });
  const first = await client.readPage(job);
  const next = await client.readPage({ ...job, cursor: first.cursorAfter });
  assert.equal(first.complete, true);
  assert.deepEqual(first.documents, []);
  assert.notEqual(first.cursorAfter, next.cursorAfter);
  assert.equal(first.observedAt, next.observedAt);
});

test('confere a linha anterior antes de avançar e reinicia se a ordem mudou sem alterar o total', async t => {
  let changed = false;
  const { adapter } = await serverFixture(t, ({ res, url }) => {
    if (url.pathname !== '/TnWebDMConsulta/Pegar') return false;
    const offset = Number(url.searchParams.get('_AiDisplayStart'));
    if (offset) changed = true;
    const rows = changed ? [row(3), row(1), row(2)] : [row(1), row(2), row(3)];
    const length = Number(url.searchParams.get('_AiDisplayLength'));
    res.end(JSON.stringify({ aoColumns: columns, aaData: rows.slice(offset, offset + length), iTotalDisplayRecords: 3, Message: '' }));
    return true;
  });
  const initial = await adapter.readPage(job);
  const restarted = await adapter.readPage({ ...job, cursor: initial.cursorAfter });
  assert.deepEqual(restarted.documents.map(document => document.number), ['3', '1']);
  assert.equal(restarted.complete, false);
});

test('ação sem descoberta e token ausente impedem executar a consulta', async t => {
  const { config } = await serverFixture(t);
  assert.throws(() => createQuestorDesktop(config, { env: {} }), { code: 'QUESTOR_DESKTOP_NOT_CONFIGURED' });
  const client = createQuestorDesktop({ ...config, queries: [{ ...query, action: 'TnProcessoInventado' }] }, { env: { QUESTOR_DESKTOP_TOKEN: token } });
  await assert.rejects(client.readPage(job), { code: 'QUESTOR_DESKTOP_ACTION_NOT_FOUND' });
  const discoverOnly = createQuestorDesktop({ ...config, queries: [] }, { env: { QUESTOR_DESKTOP_TOKEN: token } });
  assert.equal((await discoverOnly.discover()).actions.length, 1);
  await assert.rejects(discoverOnly.readPage(job), { code: 'QUESTOR_DESKTOP_QUERY_NOT_CONFIGURED' });
  const described = await discoverOnly.discover({ actions: [action] });
  assert.deepEqual(described.queries, [{ action, parameters: [{ name: 'CNPJCONSULTADO', required: true }] }]);
});

test('erros HTTP, redirecionamento e mensagens da origem nunca expõem URL, filtro ou token', async t => {
  const { adapter } = await serverFixture(t, ({ res }) => {
    res.writeHead(302, { Location: 'https://outro.exemplo/?token=' + token });
    res.end(JSON.stringify({ Message: token }));
    return true;
  });
  await assert.rejects(adapter.readPage(job), error => {
    assert.equal(error.code, 'QUESTOR_DESKTOP_UNAVAILABLE');
    assert.doesNotMatch(JSON.stringify({ message: error.message, stack: error.stack }), new RegExp(token));
    assert.doesNotMatch(error.message, /https?:|TokenApi|112223/);
    return true;
  });
  for (const baseUrl of ['http://public.example/', 'http://192.168.1.1/', 'https://user:secret@example.com/', 'https://example.com/custom/']) {
    assert.throws(() => createQuestorDesktop({ baseUrl, queries: [] }, { env: { QUESTOR_DESKTOP_TOKEN: token } }), { code: 'QUESTOR_DESKTOP_CONFIGURATION' });
  }
});

test('NFS-e municipal mantém identificador verdadeiro na origem e não inventa chave nacional', async t => {
  const { config } = await serverFixture(t);
  const fields = { providerDocumentId: 'IDMUNICIPAL', number: 'NUMERO', issuedAt: 'DATA', providerCnpj: 'PRESTADOR', recipientCnpj: 'TOMADOR', amountCents: 'CENTAVOS', municipalityCode: 'MUNICIPIO' };
  const client = createQuestorDesktop({ ...config, queries: [{ source: 'NFSE', action, companyFilter: 'CNPJ', fields }] }, {
    env: { QUESTOR_DESKTOP_TOKEN: token }, requestJson: async url => {
      if (url.pathname === '/TnWebDMMenus/Pegar') return [{ Name: action }];
      if (url.pathname === '/TnWebDMDadosObjetos/Pegar') return [];
      return { aoColumns: Object.values(fields), aaData: [['original-102', '102', '2026-12-01T10:00:00-03:00', otherCnpj, companyCnpj, '1200', '3550308']], iTotalDisplayRecords: 1, Message: '' };
    },
  });
  const page = await client.readPage({ ...job, source: 'NFSE' });
  assert.equal(page.documents[0].documentKey, null);
  assert.equal(page.documents[0].providerDocumentId, 'original-102');
  assert.equal(page.documents[0].status, 'unknown');
});

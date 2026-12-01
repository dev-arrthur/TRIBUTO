import test from 'node:test';
import assert from 'node:assert/strict';
import { createFiscalReader } from '../src/clients/fiscal-reader.mjs';
import { taxRegularity } from '../src/clients/fiscal-regularity.mjs';

const now = new Date('2026-11-30T02:00:00Z'); // still Nov 29 in São Paulo
const observed = '2026-11-28T12:00:00.000Z';
const cnpj = '11222333000181';
const branch = '11222333000262';
const id = 'c694f747-2c95-403c-8c38-109a12d23886';
const member = { role: 'member', active: true, companyCnpjs: [cnpj], moduleGrants: { fiscal: 'view' } };

function snapshots(cnd, tax, collectedAt = observed) {
  return new Map([['cnds', cnd], ['tributarias', tax]].filter(([, items]) => items).map(([category, items]) => [category, { items, collectedAt }]));
}

test('regularidade usa duas fontes recentes, situação da certidão e validade local', () => {
  const valid = [{ statusLabel: 'Negativa', due: '2026-11-29' }];
  const status = (cnd, tax, collectedAt) => taxRegularity(snapshots(cnd, tax, collectedAt), now).status;
  assert.equal(status(valid, []), 'regular');
  assert.equal(status(valid, [{ statusLabel: 'Pago', due: '2024-01-01' }]), 'regular');
  assert.equal(status(valid, [{ statusLabel: 'Pendente', due: '2026-11-29' }]), 'pending');
  assert.equal(status(null, [{ statusLabel: 'Pendente', due: '2026-11-28' }]), 'overdue');
  assert.equal(status([{ statusLabel: 'Negativa', due: '2026-11-28' }], null), 'overdue');
  assert.equal(status([{ statusLabel: 'Positiva com efeitos de negativa', due: '2026-12-30' }], []), 'regular');
  assert.equal(status([{ statusLabel: 'Positiva' }], []), 'pending');
  assert.equal(status(valid, [{ statusLabel: 'Em avaliação pela fonte' }]), 'unknown');
  assert.equal(status(valid, null), 'unknown');
  assert.equal(status([{ statusLabel: 'Negativa' }], []), 'unknown');
  assert.equal(status([{ statusLabel: 'Válida', due: '2026-12-20' }], []), 'unknown');
  assert.equal(status([], []), 'unknown');
  assert.equal(status(valid, [], '2026-09-01T00:00:00.000Z'), 'unknown');
});

function request(reader, route, { user = member, query = '', method = 'GET' } = {}) {
  return reader({ req: { method, url: route + query }, res: {}, route, user, send: (_res, _code, result) => result });
}

test('autorização usa permissão fiscal e CNPJ completo de cada estabelecimento antes de ler dados', async () => {
  let calls = 0;
  const reader = createFiscalReader({ clients: { get: async () => { calls++; return { id, cnpj: branch, type: 'pj' }; } } });
  const url = '/fiscal/companies/' + cnpj + '/documents';
  await assert.rejects(request(reader, url, { user: { ...member, moduleGrants: { fiscal: { level: 'view', blockedActions: ['fiscalDocumentsRead'] } } } }), { status: 403 });
  await assert.rejects(request(reader, url.replace(cnpj, branch)), { status: 403 });
  await assert.rejects(request(reader, url, { method: 'POST' }), { status: 405 });
  assert.equal(calls, 0);
  await assert.rejects(request(reader, url.replace(cnpj, id)), { status: 404 });
  assert.equal(calls, 1);
});

test('ficha sem fonte distingue ausência de evidência de zero com lote, preserva histórico e limita os dados do certificado', async () => {
  const client = { id, cnpj, type: 'pj', name: 'Matriz', contacts: ['privado'], active: true };
  const store = { rows: async (sql, args) => {
    assert.deepEqual(args, [cnpj]);
    assert.match(sql, /^SELECT /);
    if (sql.includes('FROM checkpoints')) return [{ source: 'NFSE', last_nsu: '52', updated_at: new Date(observed) }];
    return [];
  } };
  const reader = createFiscalReader({ clients: { get: async () => client }, store, clock: () => now,
    certificates: { status: async () => ({ fileName: 'reservado', expiresAt: observed, createdAt: observed }) } });
  const base = '/fiscal/companies/' + id;
  const summary = await request(reader, base + '/summary');
  assert.equal(summary.regularity.status, 'unknown');
  assert.equal(summary.sources.find(item => item.source === 'NFSE').count, 0);
  assert.equal(summary.sources.find(item => item.source === 'NFE').amountCents, null);
  assert.deepEqual(summary.categories.map(item => item.count), [null, null]);
  assert.deepEqual(summary.certificate, { expiresAt: observed, createdAt: observed });
  assert.equal('contacts' in summary.company, false);
  assert.deepEqual(await request(reader, base + '/issues'), { items: [], total: 0, hasMore: false, page: 1 });
  await assert.rejects(request(reader, base + '/summary', { query: '?from=2026-11&to=2026-01' }), { status: 400 });
});

test('busca, paginação e histórico verificam o documento dentro da empresa e fonte', async () => {
  const key = '1'.repeat(50);
  const base = '/fiscal/companies/' + id + '/documents';
  const calls = [];
  const store = {
    count: async (sql, args) => { calls.push([sql, args]); return 2; },
    rows: async (sql, args) => {
      calls.push([sql, args]);
      return sql.includes('FROM document_events') ? [{ nsu: '7', received_at: new Date(observed), event_type: 'cancelled', status: 'cancelled' }]
        : [{ id: 'nota', recipient_cnpj: cnpj, issued_at: null }];
    },
    one: async (sql, args) => { calls.push([sql, args]); return args[2] === key ? { id: 'nota' } : null; },
    mapFiscalDocument: row => ({ id: row.id }),
  };
  const reader = createFiscalReader({ clients: { get: async () => ({ id, cnpj, type: 'pj' }) }, store });
  const result = await request(reader, base, { query: '?q=123&role=received&limit=1&page=1' });
  assert.deepEqual(result.documents, [{ id: 'nota', eventOnly: true, role: 'received' }]);
  assert.equal(result.hasMore, true);
  assert.ok(calls.every(([sql, args]) => sql.includes('company_cnpj=?') && args[0] === cnpj));
  calls.length = 0;
  const events = await request(reader, base + '/NFSE/' + key + '/events', { query: '?limit=1' });
  assert.equal(events.events[0].eventType, 'cancelled');
  assert.equal(events.hasMore, true);
  assert.deepEqual(calls[0][1], [cnpj, 'NFSE', key]);
  assert.ok(calls.slice(1).every(([sql, args]) => sql.includes('company_cnpj=? AND source=? AND document_id=?') && args[2] === 'nota'));
  await assert.rejects(request(reader, base + '/NFSE/' + '2'.repeat(50) + '/events'), { status: 404 });
  await assert.rejects(request(reader, base, { query: '?source=NFSE&source=NFE' }), { status: 400 });
  await assert.rejects(request(reader, base, { query: '?cnpj=' + branch }), { status: 400 });
});

test('totais da carteira abrangem todas as empresas autorizadas, antes dos filtros e da paginação', async () => {
  const store = { rows: async (sql, args) => {
    assert.deepEqual(args, [cnpj, branch]);
    assert.match(sql, /c.active=1 AND c.cnpj IN \(\?,\?\)/);
    return [{ id, cnpj, name: 'Matriz', category: null },
      { id: 'filial', cnpj: branch, name: 'Outra filial', category: 'cnds', labels: '["Vencida"]', dues: '[null]', observed_at: new Date(observed) }];
  } };
  const reader = createFiscalReader({ store, clock: () => now });
  const result = await request(reader, '/fiscal/portfolio', { user: { ...member, companyCnpjs: [cnpj, branch] }, query: '?q=filial&limit=1' });
  assert.deepEqual(result.totals, { regular: 0, pending: 0, overdue: 1, unknown: 1 });
  assert.equal(result.total, 1);
  assert.equal(result.companies[0].cnpj, branch);
  assert.equal((await request(reader, '/fiscal/portfolio', { user: { ...member, companyCnpjs: [] } })).total, 0);
});

test('administrador também visualiza PJ alfanumérica sem associar seu documento a um transporte numérico', async () => {
  const alpha = 'AB234567000190';
  const admin = { active: true, role: 'admin' };
  const row = { id, cnpj: alpha, name: 'Empresa alfanumérica' };
  const store = { rows: async sql => {
    if (sql.includes('FROM platform_client_profiles')) {
      assert.match(sql, /active=1 AND client_type='pj' AND fiscal_cnpj IS NULL/);
      return [row];
    }
    assert.match(sql, /FROM platform_companies/);
    return [];
  } };
  const reader = createFiscalReader({ clients: { get: async () => ({ ...row, cnpj: null, document: alpha, active: true, type: 'pj' }) },
    certificates: { status: async () => null }, store });
  const result = await request(reader, '/fiscal/portfolio', { user: admin, query: '?q=ab.234.567/0001-90' });
  assert.equal(result.total, 1);
  assert.equal(result.companies[0].id, id);
  assert.equal(result.companies[0].status, 'unknown');
  const summary = await request(reader, '/fiscal/companies/' + id + '/summary', { user: admin });
  assert.equal(summary.company.document, alpha);
  assert.equal(summary.company.cnpj, null);
  assert.ok(summary.sources.every(source => source.count === null));
});

test('carteira completa inclui PJ avulsa no Fiscal e respeita sigilo na busca e na abertura por ID', async () => {
  const client = { id, cnpj: null, type: 'pj', document: 'AB234567000190', name: 'Cadastro alfanumérico' };
  const user = { ...member, companyAccessMode: 'all', companyCnpjs: [], visibleCompanyCnpjs: [] };
  const reader = createFiscalReader({
    clients: { get: async () => client }, clock: () => now, certificates: { status: async () => null },
    store: { rows: async sql => sql.includes('FROM platform_client_profiles') ? [{ ...client, cnpj: client.document }] : [] },
  });
  const summary = '/fiscal/companies/' + id + '/summary';
  assert.equal((await request(reader, '/fiscal/portfolio', { user })).total, 1);
  assert.equal((await request(reader, summary, { user })).company.id, id);
  const restricted = { ...user, hiddenCompanyIds: [id], hiddenCompanyDocuments: [client.document] };
  assert.equal((await request(reader, '/fiscal/portfolio', { user: restricted })).total, 0);
  await assert.rejects(request(reader, summary, { user: restricted }), { status: 404 });
  await assert.rejects(request(reader, summary, { user: { ...user, companyAccessMode: 'selected' } }), { status: 404 });
  await assert.rejects(request(reader, summary, { user: { ...user, moduleGrants: {} } }), { status: 403 });
});

test('consulta de CT-e identifica cada papel de transporte e restringe tanto o filtro quanto a busca à empresa', async () => {
  const columns = { freightPayer:'freight_payer_cnpj', sender:'sender_cnpj', dispatcher:'dispatcher_cnpj', receiver:'receiver_cnpj' };
  const base = '/fiscal/companies/' + id + '/documents';
  for (const [role, column] of Object.entries(columns)) {
    const store = {
      rows: async (sql, params) => {
        assert.match(sql, /FROM documents WHERE company_cnpj=\? AND source=\?/);
        if (params.includes('abc')) {
          assert.ok(sql.includes(column + '=?'));
          assert.ok(sql.includes('LOCATE(?,' + column + ')>0'));
          assert.deepEqual(params.slice(0, 3), [cnpj, 'CTE', cnpj]);
        }
        return [{ id:'cte', source:'CTE', [column]:cnpj, issued_at:new Date(observed) }];
      },
      count: async () => 1,
      mapFiscalDocument: row => ({ id:row.id }),
    };
    const reader = createFiscalReader({ clients:{ get:async () => ({ id, cnpj, type:'pj' }) }, store });
    for (const query of ['?source=CTE','?source=CTE&q=abc&role=' + role]) {
      const result = await request(reader, base, { query });
      assert.equal(result.documents[0].role, role);
    }
  }
});

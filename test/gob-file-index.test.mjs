import test from 'node:test';
import assert from 'node:assert/strict';
import { GobCollectionService } from '../src/integrations/gob-collection.mjs';
import { gobCatalog } from '../src/integrations/gob-catalog.mjs';
import { gobAllowsAttachments } from '../src/integrations/gob-attachments.mjs';

const company = { id: 'empresa', document: '11222333000181', active: true };
const eligible = new Set(gobCatalog.filter(p => p.supported && gobAllowsAttachments(p.entity)).map(p => p.entity));

function fixture({ sections = 0, queriedAt = null, error = 0, unchecked = 0, total = 0, latest = null, rows = [] } = {}) {
  const trace = [];
  const platform = { transaction: async run => run({ execute: async (sql, args) => {
    trace.push({sql, args});
    if (sql.includes('AS sections')) return [[{ sections, queried_at: queriedAt, has_error: error }]];
    if (sql.includes('AS unchecked')) return [[{ unchecked }]];
    if (sql.includes('AS total')) return [[{ total, latest }]];
    if (sql.includes('LIMIT ? OFFSET ?')) return [rows];
    throw new Error('Consulta inesperada');
  }}) };
  return { service: new GobCollectionService({ store: {platform}, service: {} }), trace };
}

test('lista paginada usa a obrigação do registro e permite abrir o arquivo no painel correto', async () => {
  const {service,trace} = fixture({ sections: 1, total: 5, unchecked: 1, queriedAt: '2026-12-01 12:00:00',
    latest: new Date('2026-12-01T14:00:00Z'), rows: [
      { entity_name:'ObrigacoesAcessoriasReg', obligation_id:'11', record_id:'ob1', file_id:'file-1', file_name:'Recibo DEFIS.pdf' },
      { entity_name:'CndFederal', record_id:'certidao', file_id:'file-2', file_name:'Certidão.pdf' },
    ] });
  assert.deepEqual(await service.listFiles(company, { page:2, limit:2 }), {
    files: [
      {id:'file-1', name:'Recibo DEFIS.pdf', panelId:'federal-defis', label:'DEFIS', entity:'ObrigacoesAcessoriasReg', recordId:'ob1'},
      {id:'file-2', name:'Certidão.pdf', panelId:'cnd-federal', label:'CND Federal', entity:'CndFederal', recordId:'certidao'},
    ],
    pagination:{page:2, limit:2, total:5, hasMore:true}, status:'available', needsRefresh:true, queriedAt:'2026-12-01T14:00:00.000Z',
  });
  const pageQuery = trace.at(-1);
  assert.deepEqual(pageQuery.args.slice(-2), [2,2]);
  assert.ok(!pageQuery.args.includes('Certificado') && !pageQuery.args.includes('Account'));
  assert.deepEqual(pageQuery.args.filter(a => a === company.document), [company.document,company.document]);
});

test('diferencia coleta pendente, resultado vazio verificado e coleta que precisa ser atualizada', async () => {
  const get = async (state, opts) => fixture(state).service.listFiles(company, opts);
  const pending = await get({});
  assert.equal(pending.status, 'pending');
  assert.equal(pending.needsRefresh, true);
  assert.equal(pending.queriedAt, null);
  const complete = {sections:eligible.size, queriedAt:'2026-12-01 00:00:00'};
  const empty = await get(complete);
  assert.equal(empty.status,'empty');
  assert.equal(empty.needsRefresh,false);
  assert.equal(empty.queriedAt,'2026-12-01T00:00:00.000Z');
  assert.equal((await get({...complete, unchecked:1})).needsRefresh,true);
  assert.equal((await get({...complete, error:1})).needsRefresh,true);
  const page = await get({...complete, total:1}, {page:2, limit:1});
  assert.deepEqual(page.files, []);
  assert.deepEqual(page.pagination, {page:2,limit:1,total:1,hasMore:false});
});

test('rejeita empresa, paginação e referências inválidas na saída publicada', async () => {
  const { service, trace } = fixture();
  for (const bad of [{...company, active:false}, {...company,document:'oculto'}]) {
    await assert.rejects(service.listFiles(bad), {status:404});
  }
  await assert.rejects(service.listFiles(company, {limit:101}), {status:400});
  assert.equal(trace.length, 0);
  const badFile = fixture({total:1, rows:[{entity_name:'CndFederal', record_id:'c1', file_id:'f1', file_name:'sigilo.pfx'}]});
  assert.deepEqual((await badFile.service.listFiles(company)).files, []);
});

test('abrir os 25 primeiros arquivos não move documentos nem troca seu registro pai durante a exportação', async () => {
  const records = Array.from({length:30}, (_, i) => ({
    account_id:'a', file_id:'f' + String(i).padStart(2,'0'), record_id:'r' + i, entity_name:'CndFederal',
    file_name:'Documento ' + i, seen_at:'2025-01-01',
  }));
  // Exercise the ORDER BY clauses used in the paginated query. Opening a
  // document updates its name and timestamp in the binary store.
  const connection = { execute: async (sql, args) => {
    if (sql.includes('AS sections')) return [[{sections:0}]];
    if (sql.includes('AS unchecked')) return [[{unchecked:0}]];
    if (sql.includes('AS total')) return [[{total:records.length}]];
    const ranking = /PARTITION BY account_id,file_id\s+ORDER BY ([^)]+)/.exec(sql)?.[1];
    assert.equal(ranking,'entity_name,record_id,obligation_id');
    const order = /WHERE preferred=1 ORDER BY ([a-z_,]+) LIMIT \? OFFSET \?/.exec(sql)[1].split(',');
    const [limit,offset] = args.slice(-2);
    const sorted = [...records].sort((a,b) => {
      for (const key of order) {
        const difference = a[key].localeCompare(b[key]);
        if (difference) return difference;
      }
      return 0;
    });
    return [sorted.slice(offset,offset+limit)];
  } };
  const service = new GobCollectionService({ store:{platform:{transaction:run => run(connection)}},service:{} });
  const first = await service.listFiles(company, {page:1,limit:25});
  for (const file of first.files) {
    const metadata = records.find(row => row.file_id === file.id);
    metadata.seen_at = '2026-12-01';
    metadata.file_name = 'Título confirmado ' + metadata.file_id + '.pdf';
  }
  const last = await service.listFiles(company, {page:2,limit:25});
  assert.equal(first.pagination.hasMore, true);
  assert.equal(last.pagination.hasMore, false);
  assert.deepEqual([...first.files, ...last.files].map(file => file.id), records.map(row => row.file_id));
});

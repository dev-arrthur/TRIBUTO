import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformMySqlStore } from '../src/platform/mysql-store.mjs';

test('editar tarefa compara o instante mesmo quando o MySQL omite milissegundos zero', async () => {
  const row = { id: 'b8f45eef-9b1a-41ad-ab83-06919fd88d31', module: 'marketing', company_cnpj: '', assignee_id: null,
    status: 'open', updated_at: '2026-10-01 11:00:00' };
  const store = new PlatformMySqlStore({});
  store.transaction = async work => work({ execute: async sql => sql.startsWith('SELECT') ? [[row]] : [{}] });
  const expected = { companyCnpj: null, assigneeId: null, updatedAt: '2026-10-01T11:00:00.000Z' };
  const updated = await store.updateWorkItem(row.id, { status: 'in_progress' }, { expected, actorId: 'marketing' });
  assert.equal(updated.status, 'in_progress');
  expected.updatedAt = '2026-10-01T11:00:00.001Z';
  assert.equal(await store.updateWorkItem(row.id, { status: 'done' }, { expected, actorId: 'marketing' }), null);
});

test('esquema MySQL aceita cadastro inicial quando a contagem zero vem como texto', async () => {
  const events = [];
  let userCount = '0';
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql) {
      if (sql.startsWith('SELECT COUNT')) return [[{ n: userCount }]];
      if (sql.includes('INSERT INTO platform_users')) events.push('insert user');
      return [[]];
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };
  const store = new PlatformMySqlStore({ async getConnection() { return connection; } });
  const admin = {
    _id: 'a8f45eef-9b1a-41ad-ab83-06919fd88d31',
    name: 'Programação',
    email: 'admin@example.test',
    passwordHash: 'hash-de-teste',
    role: 'admin',
    active: true,
    companyCnpjs: [],
    moduleGrants: {},
    createdAt: new Date('2026-01-01T00:00:00Z')
  };

  await store.createFirstAdmin(admin);
  assert.deepEqual(events, ['begin', 'insert user', 'commit', 'release']);

  events.length = 0;
  userCount = '1';
  await assert.rejects(store.createFirstAdmin(admin), { message: 'SETUP_COMPLETE' });
  assert.deepEqual(events, ['begin', 'rollback', 'release']);
});

test('comentários só são gravados depois de travar a tarefa no escopo atual e reutilizam o envio já confirmado', async () => {
  const item = { _id: 'example-task', companyCnpj: '11222333000181' };
  const author = { _id: 'example-member', name: 'Pessoa' };
  const input = { text: 'Material aprovado', requestId: 'example-request' };
  const store = new PlatformMySqlStore({});
  let visible = true, row, inserts = 0;
  store.transaction = async work => {
    let locked = false;
    return work({ execute: async (sql, args) => {
      if (sql.startsWith('SELECT id FROM platform_work_items')) {
        assert.match(sql, /company_cnpj=\?/);
        assert.match(sql, /status<>'deleted' FOR UPDATE/);
        assert.deepEqual(args, [item._id, item.companyCnpj]);
        locked = visible;
        return [visible ? [{ id: item._id }] : []];
      }
      assert.ok(locked);
      if (sql.startsWith('SELECT id,author_id')) return [row ? [row] : []];
      if (sql.includes('platform_maxhub_badge_overrides')) {
        assert.deepEqual(args, [author._id]);
        return [[{id: author._id, badge_id: 'tenure-18', decision: 'granted'}]];
      }
      assert.match(sql, /INSERT INTO platform_marketing_task_comments/);
      const [, author_id, author_name, , comment_text, created_at] = args;
      row = { id: '9007199254740993', author_id, author_name, comment_text, created_at };
      inserts++;
      return [{ insertId: row.id }];
    } });
  };
  const created = await store.addMarketingComment(item, author, input);
  assert.ok(created.created);
  assert.equal(created.comment.id, '9007199254740993');
  assert.deepEqual(created.comment.authorNameBadges.map(badge => badge.id), ['tenure-18']);
  assert.deepEqual(await store.addMarketingComment(item, author, input), { created: false, comment: created.comment });
  await assert.rejects(store.addMarketingComment(item, author, { ...input, text: 'Outra versão' }), { status: 409 });
  visible = false;
  assert.equal(await store.addMarketingComment(item, author, input), null);
  assert.equal(inserts, 1);
});

test('Histórico de comentários associa emblemas por autor mesmo quando o nome salvo é igual', async () => {
  const authors = ['colaborador', 'outro', 'colaborador'];
  const calls = [];
  const store = new PlatformMySqlStore({ execute:async (sql, ids) => {
    if (sql.includes('platform_marketing_task_comments')) {
      return [authors.map((id, index) => ({id:index + 1, author_id:id, author_name:'Colega', created_at:new Date()}))];
    }
    calls.push(ids);
    return [[{id:'colaborador', badge_id:'birthday', decision:'granted'}]];
  }});
  const comments = await store.listMarketingComments({_id:'tarefa'}, null, 30);
  assert.deepEqual(calls, [['colaborador', 'outro']]);
  assert.deepEqual(comments.map(comment => comment.authorNameBadges.map(badge => badge.id)), [['birthday'], [], ['birthday']]);
});

test('credenciais pendentes não podem ser assumidas por administrador excluído de uma empresa deste participante', async () => {
  const store = new PlatformMySqlStore({});
  const executed = [];
  store.transaction = fn => fn({
    async execute(sql) {
      executed.push(sql);
      if (sql.startsWith('SELECT u.*')) return [[{ id: 'member', role: 'member', active: 0, company_cnpjs: '[]' }]];
      if (sql.includes('FROM platform_client_visibility_members target')) return [[{ denied: 1 }]];
      assert.fail('A conta protegida não deve ser alterada.');
    },
  });
  await assert.rejects(store.updateUser('member', { email: 'member@example.test', passwordHash: 'hash' }, { _id: 'other-admin' }),
    { status: 403, code: 'USER_PROVISION_FORBIDDEN' });
  assert.ok(executed.every(sql => sql.startsWith('SELECT')));
});

test('edição de tarefa Fiscal anterior mantém responsável principal e detalhes ao adicionar membros', async () => {
  const row = {id:'b8f45eef-9b1a-41ad-ab83-06919fd88d31',module:'fiscal',company_cnpj:'11222333000181',
    title:'Conferência',status:'open',assignee_id:'original',updated_at:'2026-11-10 12:00:00',created_at:'2026-11-10 11:00:00',
    details_json:JSON.stringify({tags:['Emitido'],priorDetail:'manter'})};
  const calls=[];
  const store = new PlatformMySqlStore({});
  store.transaction = async work => work({execute: async (sql,p) => {
    calls.push([sql,p]);
    return sql.startsWith('SELECT') ? [[row]] : [{}];
  }});
  const updated=await store.updateWorkItem(row.id,{memberIds:['colega'],priority:'urgent'});
  assert.equal(updated.assigneeId,'original');
  assert.equal(updated.priority,'urgent');
  assert.ok(calls[0][0].endsWith('FOR UPDATE'));
  const persisted=calls.find(([sql])=>sql.startsWith('INSERT INTO platform_marketing_task_details'));
  assert.deepEqual(JSON.parse(persisted[1][1]),{tags:['Emitido'],priorDetail:'manter',memberIds:['colega'],priority:'urgent'});
});

test('a carteira fiscal identifica eventos sem emissão e o portal de clientes continua listando emissões', async () => {
  const store = new PlatformMySqlStore({});
  const cnpj = '11222333000181';
  const event = { company_cnpj: cnpj, source: 'NFE', document_key: '1'.repeat(44), last_nsu: '0',
    questor_providers: 'zen_legacy', issued_at: null, event_type: 'cancelled', status: 'cancelled' };
  store.rows = async (sql, args) => {
    assert.match(sql, /d\.company_cnpj IN \(\?\).*d\.source = \?/s);
    assert.deepEqual(args, [cnpj, 'NFE', '26', '25']);
    return sql.includes('d.issued_at IS NOT NULL') ? [] : [event];
  };
  const options = { source: 'NFE', includeEventOnly: true };
  const sector = await store.listFiscalDocuments([cnpj], null, 2, 25, options);
  assert.equal(sector.documents[0].eventOnly, true);
  assert.equal(sector.documents[0].nsu, null);
  assert.equal(sector.documents[0].documentKey, event.document_key);
  assert.deepEqual((await store.listFiscalDocuments([cnpj], cnpj, 2, 25, { source: 'NFE' })).documents, []);
  assert.deepEqual((await store.listFiscalDocuments([cnpj], '11222333000262', 2, 25, options)).documents, []);
});

test('cobertura considera o último recebimento Questor do CNPJ e modelo e só apresenta NSU quando ele existe', async () => {
  const store = new PlatformMySqlStore({});
  const cnpj = '11222333000181';
  let last = { last_nsu: null, updated_at: new Date('2026-12-02T10:15:00Z') };
  store.one = async (sql, args) => {
    assert.match(sql, /FROM platform_questor_cursors\s+WHERE company_cnpj=\? AND source=\? AND received_at IS NOT NULL/);
    assert.match(sql, /ORDER BY updated_at DESC/);
    assert.deepEqual(args, [cnpj, 'NFSE', 'ADN', cnpj, 'NFSE']);
    return last;
  };
  assert.deepEqual(await store.getCompanyNfseCoverage(cnpj),
    { source: 'NFSE', lastNsu: null, lastSeenAt: '2026-12-02T10:15:00.000Z', status: 'received' });
  last.last_nsu = '17';
  assert.equal((await store.getCompanyNfseCoverage(cnpj)).lastNsu, '17');
  last = null;
  assert.equal((await store.getCompanyNfseCoverage(cnpj)).status, 'never_collected');
});

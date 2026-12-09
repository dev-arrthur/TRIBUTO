import test from 'node:test';
import assert from 'node:assert/strict';
import { ClientWorkspaceStore } from '../src/clients/workspace-store.mjs';
import { ApiError } from '../src/api/validation.mjs';

function fixture(module = 'financeiro') {
  const state = {
    item: { id: 'item', client_id: 'empresa', module, title: 'Título original', description: 'Original',
      competence: '2026-11', due_date: '2026-12-20', amount_cents: 15000,
      status: module === 'documentos' ? 'recebido' : 'aberto', origin: 'cliente',
      filename: 'original.pdf', file_size: 8, file_content: Buffer.from('%PDF-1.7') },
    payment: { payment_url: 'https://example.test/antigo', digitable_line: '1'.repeat(47) },
    allowed: true, audits: [], writes: 0,
  };
  const connection = {
    async execute(sql, params) {
      if (sql.startsWith('SELECT id, status FROM platform_client_workspace_items')) {
        const [id, clientId, requestedModule] = params;
        const matches = state.item.id === id && state.item.client_id === clientId && state.item.module === requestedModule;
        return [matches ? [{ ...state.item }] : []];
      }
      if (sql.startsWith('SELECT payment_url,digitable_line')) return [state.payment ? [{ ...state.payment }] : []];
      if (sql.startsWith('UPDATE platform_client_workspace_items SET ')) {
        const names = sql.split(' SET ')[1].split(' WHERE ')[0].split(',').map(part => part.split('=')[0]);
        assert.deepEqual(params.slice(-3), [state.item.id, state.item.client_id, state.item.module]);
        names.forEach((name, index) => { state.item[name] = params[index]; });
      } else if (sql.startsWith('UPDATE platform_client_payment_details')) {
        assert.deepEqual(params.slice(-2), [state.item.id, state.item.client_id]);
        state.payment = { payment_url: params[0], digitable_line: params[1] };
      } else if (sql.startsWith('INSERT INTO platform_client_payment_details')) {
        assert.deepEqual(params.slice(0, 2), [state.item.id, state.item.client_id]);
        state.payment = { payment_url: params[2], digitable_line: params[3] };
      } else throw new Error('Consulta inesperada no teste: ' + sql);
      state.writes++;
      return [{ affectedRows: 1 }];
    },
  };
  const store = new ClientWorkspaceStore({
    async transaction(work) {
      const before = { item: { ...state.item }, payment: state.payment && { ...state.payment }, audits: [...state.audits], writes: state.writes };
      try { return await work(connection); }
      catch (error) { Object.assign(state, before); throw error; }
    },
    async insertAudit(_connection, ...event) { state.audits.push(event); },
  });
  const verifyScope = async current => {
    assert.equal(current, connection);
    if (!state.allowed) throw new ApiError(403, 'FORBIDDEN', 'Acesso revogado.');
  };
  return { state, store, verifyScope,
    update: (input, clientId = 'empresa') => store.updateItem(clientId, module, 'item', input, 'administrador-real', verifyScope) };
}

test('edição administrativa parcial preserva anexo, origem, valor e pagamento omitidos e audita o operador', async () => {
  const { state, update } = fixture();
  const attachment = state.item.file_content;
  const result = await update({ title: '  Título revisado  ', description: '', status: 'pago' });
  assert.deepEqual(result, { id: 'item', status: 'pago' });
  assert.equal(state.item.title, 'Título revisado');
  assert.equal(state.item.description, null);
  assert.equal(state.item.amount_cents, 15000);
  assert.equal(state.item.filename, 'original.pdf');
  assert.equal(state.item.file_content, attachment);
  assert.equal(state.item.origin, 'cliente');
  assert.equal(state.payment.payment_url, 'https://example.test/antigo');
  assert.deepEqual(state.audits[0], ['client.workspace.update', 'administrador-real', 'empresa',
    { module: 'financeiro', itemId: 'item', fields: ['title', 'description', 'status'] }]);
});

test('edição de cobrança preserva o campo de pagamento omitido e permite limpar apenas o solicitado', async () => {
  const { state, update } = fixture();
  await update({ paymentUrl: 'https://example.test/novo', amountCents: 0, dueDate: '2027-02-28', competence: '2027-02' });
  assert.equal(state.payment.digitable_line, '1'.repeat(47));
  assert.equal(state.payment.payment_url, 'https://example.test/novo');
  assert.equal(state.item.amount_cents, 0);
  assert.equal(state.item.due_date, '2027-02-28');
  await update({ paymentUrl: null });
  assert.equal(state.payment.payment_url, null);
  assert.equal(state.payment.digitable_line, '1'.repeat(47));
  state.payment = null;
  await update({ digitableLine: '2'.repeat(48) });
  assert.deepEqual(state.payment, { payment_url: null, digitable_line: '2'.repeat(48) });
});

test('edição e substituição de documento permanecem vinculadas à empresa e revalidam permissão na transação', async () => {
  const { state, update } = fixture('documentos');
  const file = { name: 'substituido.pdf', base64: Buffer.from('%PDF-1.4\nnovo').toString('base64') };
  await assert.rejects(update({ title: 'Outra empresa' }, 'empresa-diferente'), error => error.status === 404);
  assert.equal(state.writes, 0);
  state.allowed = false;
  await assert.rejects(update({ file }), error => error.status === 403);
  assert.equal(state.writes, 0);
  assert.equal(state.item.filename, 'original.pdf');
  state.allowed = true;
  await update({ file, status: 'conferido' });
  assert.equal(state.item.filename, 'substituido.pdf');
  assert.equal(state.item.file_content.toString(), '%PDF-1.4\nnovo');
  assert.equal(state.item.title, 'Título original');
  assert.equal(state.item.status, 'conferido');
  assert.equal(state.audits[0][1], 'administrador-real');
});

test('campos de identidade, dados inválidos e anexos falsos são recusados antes de qualquer escrita', async () => {
  const { state, update } = fixture();
  for (const input of [{}, { clientId: 'outra' }, { origin: 'maximum' }, { id: 'outro' }, { module: 'guias' },
    { title: '' }, { dueDate: '2027-02-31' }, { competence: '2027-13' }, { amountCents: -1 },
    { amountCents: 1.5 }, { status: 'conferido' }, { paymentUrl: 'javascript:alert(1)' },
    { digitableLine: '123' }, { file: null }, { file: { name: 'falso.pdf', base64: Buffer.from('não é PDF').toString('base64') } }]) {
    await assert.rejects(update(input), error => error instanceof ApiError && error.status === 400);
  }
  assert.equal(state.writes, 0);
  assert.equal(state.audits.length, 0);
  const document = fixture('documentos');
  await assert.rejects(document.update({ amountCents: 100 }), ApiError);
  await assert.rejects(document.update({ dueDate: '2027-01-01' }), ApiError);
  const guide = fixture('guias');
  await assert.rejects(guide.update({ paymentUrl: 'https://example.test/cobranca' }), ApiError);
});

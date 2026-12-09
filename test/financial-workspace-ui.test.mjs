import test from 'node:test';
import assert from 'node:assert/strict';
import { mountFinanceiro } from '../web/financeiro.js';
import { webcrypto } from 'node:crypto';

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.handlers = new Map(); this.attributes = {}; this._text = ''; this._value = ''; this.disabled = false; this.hidden = false; }
  set textContent(value) { this._text = String(value); for (const child of this.children) child.parent = null; this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent || '').join(''); }
  set value(value) { this._value = String(value ?? ''); }
  get value() { return this._value; }
  get options() { return this.children.filter(child => child.tag === 'option'); }
  get isConnected() { return this.tag === 'body' || this.parent?.isConnected === true; }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.textContent = ''; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
  addEventListener(type, callback) { this.handlers.set(type, callback); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  querySelector(selector) {
    const option = /^option\[value="([^"]+)"\]$/.exec(selector);
    return find(this, item => option ? item.tag === 'option' && item.value === option[1] : item.tag === selector);
  }
  reportValidity() { return true; }
  showModal() { this.open = true; }
  close() { this.open = false; this.handlers.get('close')?.(); }
}
function find(root, predicate) { if (predicate(root)) return root; for (const child of root.children) { const result = find(child, predicate); if (result) return result; } return null; }
function dom(t) {
  const previous = Object.fromEntries(['document', 'Option', 'location', 'history', 'crypto'].map(key => [key, globalThis[key]]));
  const body = new Element('body'), root = new Element('div'); body.append(root);
  const assignments = [], remembered = [];
  globalThis.document = { body, createElement: tag => new Element(tag) };
  globalThis.Option = function (label, value) { const item = new Element('option'); item.textContent = label; item.value = value; return item; };
  globalThis.location = { href: 'https://example.test/setor/financeiro', assign(value) { assignments.push(String(value)); this.href = new URL(value, this.href).href; } };
  globalThis.history = { replaceState(_state, _title, value) { location.href = new URL(value, location.href).href; remembered.push(location.href); } };
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else if (globalThis[key] !== value) globalThis[key] = value; } });
  return { root, body, assignments, remembered };
}
const id = '11111111-1111-4111-8111-111111111111';
const base = '/financeiro/clients/' + id;
const branchId = '33333333-3333-4333-8333-333333333333';
const branchBase = '/financeiro/clients/' + branchId;
const companyA = { id, name: 'Empresa A', document: '11222333000181', code: '100' };
const companyB = { id: branchId, name: 'Empresa B', document: '22333444000181', code: '200' };
const flush = () => new Promise(resolve => setImmediate(resolve));
function dashboardFor(company) { return { client: company, mapping: { customerCode: 10 }, connection: { name: 'Emissor de ' + company.name, allowWrites: true }, summary: {}, sync: {}, receivables: { items: [] } }; }
function api({ permissions = { financeRead: true }, configured = true, companies = [{ id, name: 'Empresa de teste', document: '11222333000181', code: '100' }], knownCompanies = companies, read, mutate } = {}) {
  const calls = [];
  const request = async (path, options = {}) => {
    calls.push({ path, ...options });
    if (options.method && options.method !== 'GET') return mutate?.(path, options);
    const custom = await read?.(path, options);
    if (custom !== undefined) return custom;
    if (path === '/financeiro/status') return { configured, permissions };
    if (path.startsWith('/financeiro/clients?')) return { items: companies, page: 1, hasMore: false };
    const selected = knownCompanies.find(company => path.startsWith('/financeiro/clients/' + company.id + '/'));
    const selectedBase = selected && '/financeiro/clients/' + selected.id;
    if (path === selectedBase + '/dashboard') return dashboardFor(selected);
    if (path === selectedBase + '/receivables?page=1') return { items: [{ id: '22222222-2222-4222-8222-222222222222', title: 'Honorários', status: 'aberto', amountCents: 50000, editable: true }], page: 1, hasMore: false };
    if (path === selectedBase + '/catalogs') return { accounts: [{ code: 20, name: 'Conta de teste' }], categories: [{ code: '1.01', name: 'Serviços' }], services: [], paymentTerms: [], hasMore: false };
    throw new Error('Unexpected request ' + path);
  };
  return { request, calls };
}
function control(root, text) { const item = find(root, node => node.tag === 'button' && node.textContent === text); assert.ok(item, 'Controle não encontrado: ' + text); return item; }
function fieldControl(root, label) { const wrap = find(root, node => node.tag === 'label' && node.children[0]?.textContent === label); assert.ok(wrap, label); return wrap.children[1]; }
function fill(root, label, value) { const input = fieldControl(root, label); input.value = value; return input; }

test('financeiro sem integração ou empresas mostra orientação sem disparar escrita', async t => {
  const { root } = dom(t), stub = api({ configured: false, companies: [] });
  const app = mountFinanceiro(root, { request: stub.request, permissions: { financeRead: true } }); t.after(() => app.dispose());
  await app.show('overview');
  assert.match(root.textContent, /Configuração pendente/);
  assert.match(root.textContent, /Nenhuma empresa disponível/);
  assert.equal(stub.calls.some(call => call.method === 'POST'), false);
});

test('consulta de cobranças não oferece operações que o usuário não recebeu', async t => {
  const { root } = dom(t), stub = api();
  const app = mountFinanceiro(root, { request: stub.request, permissions: { financeRead: true } }); t.after(() => app.dispose());
  await app.show('receivables');
  assert.match(root.textContent, /Honorários/);
  assert.doesNotMatch(root.textContent, /Nova conta a receber|Editar cobrança|Cancelar cobrança|Gerar boleto/);
  assert.equal(stub.calls.some(call => call.method === 'POST'), false);
});

for (const uncertainCode of ['FINANCE_OPERATION_UNKNOWN', 'FINANCE_OPERATION_PENDING']) test('formulário financeiro evita duplo envio e trava repetição em ' + uncertainCode, async t => {
  const { root, body } = dom(t); let rejectWrite;
  const stub = api({ permissions: { financeRead: true, financeReceivableCreate: true }, mutate: () => new Promise((_, reject) => { rejectWrite = reject; }) });
  const app = mountFinanceiro(root, { request: stub.request, permissions: { financeRead: true, financeReceivableCreate: true } }); t.after(() => app.dispose());
  await app.show('receivables');
  await control(root, 'Nova conta a receber').handlers.get('click')();
  const dialog = find(body, node => node.tag === 'dialog'); assert.ok(dialog);
  fill(dialog, 'Descrição', 'Honorários de teste'); fill(dialog, 'Vencimento', '2027-01-10'); fill(dialog, 'Categoria Omie', '1.01'); fill(dialog, 'Conta corrente Omie', '20'); fill(dialog, 'Valor (R$)', '19,90');
  const form = find(dialog, node => node.tag === 'form'), event = { preventDefault() {} };
  const first = form.handlers.get('submit')(event);
  await form.handlers.get('submit')(event);
  const writes = stub.calls.filter(call => call.method === 'POST');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, base + '/receivables');
  assert.equal(writes[0].body.amountCents, 1990);
  assert.match(writes[0].idempotencyKey, /^[a-f\d-]{36}$/i);
  rejectWrite(Object.assign(new Error('Confirmação pendente'), { status: 409, code: uncertainCode }));
  await first;
  assert.match(dialog.textContent, /não será reenviada automaticamente/);
  await form.handlers.get('submit')(event);
  assert.equal(stub.calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(control(dialog, 'Confira o resultado no histórico').disabled, true);
});

test('empresa B permanece na navegação interna e é restaurada por consulta autorizada após recarregar', async t => {
  const { root, assignments, remembered } = dom(t), stub = api({ companies: [companyA, companyB] });
  const navigations = []; let navigation, app;
  app = mountFinanceiro(root, { request: stub.request, onNavigate: next => {
    navigations.push(next); const url = new URL(location.href); url.searchParams.set('painel', next);
    history.replaceState(null, '', url); navigation = app.show(next);
  } }); t.after(() => app.dispose());
  await app.show('overview');
  fill(root, 'Empresa selecionada', branchId).handlers.get('change')(); await flush();
  assert.equal(new URL(location.href).searchParams.get('empresa'), branchId);
  assert.match(root.textContent, /Contexto atual: Empresa B/);
  assert.ok(remembered.some(value => new URL(value).searchParams.get('empresa') === branchId));
  control(root, 'Gerenciar contas a receber').handlers.get('click')(); await navigation;
  assert.deepEqual(navigations, ['receivables']); assert.deepEqual(assignments, []);
  assert.match(root.textContent, /Contexto atual: Empresa B/);
  assert.equal(stub.calls.at(-1).path, branchBase + '/receivables?page=1');
  assert.equal(new URL(location.href).searchParams.get('empresa'), branchId);
  app.dispose();

  // A primeira página da carteira não precisa conter B: o servidor valida o ID restaurado.
  const restored = api({ companies: [companyA], knownCompanies: [companyA, companyB] });
  const reloaded = mountFinanceiro(root, { request: restored.request }); t.after(() => reloaded.dispose());
  await reloaded.show('receivables');
  assert.match(root.textContent, /Contexto atual: Empresa B/);
  assert.equal(fieldControl(root, 'Empresa selecionada').value, branchId);
  assert.equal(restored.calls.filter(call => call.path === branchBase + '/dashboard').length, 1);
  assert.equal(restored.calls.some(call => call.path === base + '/dashboard' || call.path === base + '/receivables?page=1'), false);
  assert.equal(restored.calls.at(-1).path, branchBase + '/receivables?page=1');
});

test('resposta tardia do dashboard A não troca nem invalida o dashboard atual de B', async t => {
  const { root } = dom(t); let resolveA;
  const pendingA = new Promise(resolve => { resolveA = resolve; });
  const stub = api({ companies: [companyA, companyB], read: path => path === base + '/dashboard' ? pendingA : undefined });
  const app = mountFinanceiro(root, { request: stub.request }); t.after(() => app.dispose());
  const openingA = app.show('overview'); await flush();
  assert.equal(stub.calls.filter(call => call.path === base + '/dashboard').length, 1);
  fill(root, 'Empresa selecionada', branchId).handlers.get('change')(); await flush();
  assert.match(root.textContent, /Contexto atual: Empresa B/); assert.match(root.textContent, /Emissor de Empresa B/);
  resolveA(dashboardFor(companyA)); await openingA;
  assert.match(root.textContent, /Emissor de Empresa B/); assert.doesNotMatch(root.textContent, /Emissor de Empresa A/);
  await app.show('overview');
  assert.match(root.textContent, /Emissor de Empresa B/);
  assert.equal(stub.calls.filter(call => call.path === branchBase + '/dashboard').length, 1, 'A resposta descartada não deve apagar o cache válido de B');
  assert.equal(new URL(location.href).searchParams.get('empresa'), branchId);
});

test('valor rejeitado localmente mantém o formulário editável e permite um único envio após corrigir', async t => {
  const { root, body } = dom(t);
  const permissions = { financeRead: true, financeReceivableCreate: true };
  const stub = api({ permissions, mutate: async () => ({ operation: { status: 'succeeded' } }) });
  const app = mountFinanceiro(root, { request: stub.request, permissions }); t.after(() => app.dispose());
  await app.show('receivables'); await control(root, 'Nova conta a receber').handlers.get('click')();
  const dialog = find(body, node => node.tag === 'dialog');
  fill(dialog, 'Descrição', 'Honorários'); fill(dialog, 'Vencimento', '2027-01-10');
  fill(dialog, 'Categoria Omie', '1.01'); fill(dialog, 'Conta corrente Omie', '20');
  // Notação exponencial é válida no input number, mas a regra monetária exige formato decimal.
  fill(dialog, 'Valor (R$)', '1e3');
  const form = find(dialog, node => node.tag === 'form'), submit = () => form.handlers.get('submit')({ preventDefault() {} });
  await submit();
  assert.equal(stub.calls.some(call => call.method === 'POST'), false);
  assert.match(dialog.textContent, /Informe um valor positivo/);
  assert.doesNotMatch(dialog.textContent, /envio ficou sem confirmação|Abrir histórico/);
  assert.equal(control(dialog, 'Criar na Omie').disabled, false);
  fill(dialog, 'Valor (R$)', '1000.00'); await submit();
  const writes = stub.calls.filter(call => call.method === 'POST');
  assert.equal(writes.length, 1); assert.equal(writes[0].body.amountCents, 100000);
  assert.equal(dialog.isConnected, false);
});

test('empresa da URL sem autorização não cai em A e não impede o master de abrir Conexões', async t => {
  const { root } = dom(t); location.href += '?empresa=' + branchId;
  const authErrors = [], stub = api({ companies: [companyA], read: path => {
    if (path === branchBase + '/dashboard') throw Object.assign(new Error('Empresa indisponível para esta carteira'), { status: 404 });
    if (path === '/financeiro/connections') return { items: [] };
  } });
  const app = mountFinanceiro(root, { request: stub.request, isAdmin: true, onAuthError: error => authErrors.push(error) }); t.after(() => app.dispose());
  await app.show('overview');
  assert.match(root.textContent, /Empresa indisponível para esta carteira/);
  assert.ok(control(root, 'Escolher outra empresa'));
  assert.equal(stub.calls.some(call => call.path === base + '/dashboard'), false);
  await app.show('connections');
  assert.ok(control(root, 'Adicionar conexão Omie')); assert.match(root.textContent, /Nenhuma conexão cadastrada/);
  assert.equal(stub.calls.filter(call => call.path === branchBase + '/dashboard').length, 1);
  assert.deepEqual(authErrors, []);
});

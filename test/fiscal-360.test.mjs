import test from 'node:test';
import assert from 'node:assert/strict';
import { fiscal360Facts, mountFiscal360 } from '../web/fiscal-360.js';

const company = { id: '65e1f000-0000-4000-8000-000000000001', type: 'pj', cnpj: '11222333000181', document: '11222333000181', name: 'Empresa de teste', state: 'SC', active: true };
const snapshot = () => ({ company, sources: [{ source: 'NFE', count: null, amountCents: null, cancelledCount: null }], categories: [],
  certificate: null, regularity: { status: 'unknown', coveredCategories: 0, lastCheckedAt: null } });

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.textContent = '';
    this.value = '';
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  append(...items) { this.children.push(...items); }
  prepend(...items) { this.children.unshift(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  get childElementCount() { return this.children.length; }
}

function documentFor(t) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: tag => new Element(tag) } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'document', prior);
    else delete globalThis.document;
  });
  return new Element('section');
}
const settled = () => new Promise(resolve => setImmediate(resolve));
const descendants = root => root.children.flatMap(child => typeof child === 'object' ? [child, ...descendants(child)] : []);

function emptyResponse(path) {
  if (path.startsWith('/work-items?')) return { items: [], page: 1, hasMore: false };
  if (path === '/fiscal/gob/status') return { configured: false, status: 'not_configured', catalog: [] };
  return { configured: false, status: 'not_configured', available: false, source: 'GOB', records: [], total: 0, catalog: [], company, panel: { id: 'overview', label: 'Painel Tributário' } };
}

test('a visão 360 distingue uma fonte sem observação de um histórico confirmado com zero documentos', () => {
  const unknown = fiscal360Facts(snapshot());
  assert.equal(unknown.documents.count, null);
  assert.equal(unknown.documents.observedModels, 0);
  const observed = fiscal360Facts({ ...snapshot(), sources: [
    { source: 'NFE', count: 0, amountCents: '0', cancelledCount: 0 },
    { source: 'NFSE', count: null, amountCents: null },
  ] });
  assert.equal(observed.documents.count, 0);
  assert.equal(observed.documents.observedModels, 1);
  assert.equal(observed.documents.totalModels, 4);
  assert.equal(String(observed.documents.amountCents), '0');
});

test('a visão 360 apresenta certificado ausente, vencido e a vencer sem antecipar o vencimento na virada de Brasília', () => {
  const now = new Date('2026-12-01T02:00:00.000Z'); // 30/11, 23h em Brasília
  assert.equal(fiscal360Facts(snapshot(), now).certificate.status, 'missing');
  assert.equal(fiscal360Facts({ ...snapshot(), certificate: { expiresAt: '2026-11-30T23:00:00.000Z' } }, now).certificate.status, 'expired');
  assert.equal(fiscal360Facts({ ...snapshot(), certificate: { expiresAt: '2026-12-01T03:00:00.000Z' } }, now).certificate.status, 'expiring');
  assert.equal(fiscal360Facts({ ...snapshot(), certificate: { expiresAt: '2026-11-30' } }, now).certificate.status, 'expiring');
});

test('contagens de obrigações e entregas são consultadas apenas para o CNPJ da empresa selecionada', async t => {
  const root = documentFor(t), calls = [];
  const close = mountFiscal360(root, { key: company.cnpj, snapshot: snapshot(), canReadWork: true,
    request: async path => { calls.push(path); return emptyResponse(path); } });
  await settled();
  const work = calls.filter(path => path.startsWith('/work-items?'));
  assert.equal(work.length, 2);
  assert.deepEqual(new Set(work.map(path => new URL(path, 'http://localhost').searchParams.get('lista'))), new Set(['obrigacoes', 'entregas']));
  for (const path of work) {
    const query = new URL(path, 'http://localhost').searchParams;
    assert.equal(query.get('module'), 'fiscal');
    assert.equal(query.get('companyCnpj'), company.cnpj);
    assert.equal(query.get('page'), '1');
  }
  close();
});

test('a visão 360 não consulta tarefas sem permissão ou sem um CNPJ numérico elegível', async t => {
  const root = documentFor(t);
  for (const [canReadWork, cnpj] of [[false, company.cnpj], [true, null], [true, '12ABC34501DE35']]) {
    const calls = [];
    const close = mountFiscal360(root, { key: company.id, snapshot: { ...snapshot(), company: { ...company, cnpj } }, canReadWork,
      request: async path => { calls.push(path); return emptyResponse(path); } });
    await settled();
    assert.equal(calls.filter(path => path.startsWith('/work-items?')).length, 0);
    close();
  }
});

test('uma falha na fonte GOB preserva as atividades locais verificadas e não transforma a falha em zero registros', async t => {
  const root = documentFor(t);
  const close = mountFiscal360(root, { key: company.cnpj, snapshot: snapshot(), canReadWork: true,
    request: async path => {
      if (!path.startsWith('/work-items?')) throw Object.assign(new Error('bloqueado'), { code: 'GOB_ACCESS_DENIED' });
      return { items: [{ companyCnpj: company.cnpj, title: 'Obrigação interna verificada', status: 'open' }], hasMore: true };
    } });
  await settled();
  const nodes = descendants(root);
  assert.ok(nodes.some(node => node.textContent === 'Obrigação interna verificada'));
  assert.deepEqual(nodes.filter(node => node.className === 'f360-work-count').map(node => node.textContent), ['1+', '1+']);
  assert.ok(nodes.some(node => node.textContent === 'Consulta não confirmada'));
  close();
});

test('registros internos sem vínculo confirmado com a empresa não são exibidos na visão 360', async t => {
  const root = documentFor(t);
  const close = mountFiscal360(root, { key: company.cnpj, snapshot: snapshot(), canReadWork: true,
    request: async path => path.startsWith('/work-items?')
      ? { items: [{ companyCnpj: '99999999000199', title: 'Dado de outra empresa', status: 'open' }], hasMore: false }
      : emptyResponse(path) });
  await settled();
  const nodes = descendants(root);
  assert.equal(nodes.some(node => node.textContent === 'Dado de outra empresa'), false);
  assert.deepEqual(nodes.filter(node => node.className === 'f360-work-count').map(node => node.textContent), ['—', '—']);
  close();
});

test('a visão 360 consulta somente o cadastro GOB ao abrir e carrega a área escolhida mediante ação explícita', async t => {
  const root = documentFor(t), calls = [];
  const response = { configured: true, status: 'success', available: true, queriedAt: '2026-12-01T12:00:00.000Z',
    records: [{ id: 'registro', fields: [{ label: 'Nome', value: 'Registro verificado' }] }], total: 1 };
  const close = mountFiscal360(root, { key: company.cnpj, snapshot: snapshot(), canReadWork: false,
    request: async path => {
      calls.push(path);
      return path === '/fiscal/gob/status' ? { configured: true, catalog: [{ id: 'cnd-federal', supported: true }] } : response;
    } });
  await settled();
  assert.deepEqual(calls, ['/fiscal/gob/companies/' + company.cnpj + '/collection', '/fiscal/gob/status', '/fiscal/gob/companies/' + company.cnpj + '/overview?page=1&limit=1']);
  const card = descendants(root).find(node => node.className === 'f360-query-card');
  const consult = descendants(card).find(node => node.tagName === 'button' && node.textContent === 'Consultar resumo');
  consult.listeners.click();
  await settled();
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1), '/fiscal/gob/companies/' + company.cnpj + '/cnd-federal?page=1&limit=3');
  assert.ok(descendants(card).some(node => node.textContent === 'Registro verificado'));
  close();
});

test('sair da visão 360 cancela suas consultas e ignora respostas tardias', async t => {
  const root = documentFor(t), pending = [];
  const close = mountFiscal360(root, { key: company.cnpj, snapshot: snapshot(), canReadWork: true,
    request: (path, { signal }) => new Promise(resolve => pending.push({ path, signal, resolve })) });
  const detached = descendants(root);
  assert.ok(pending.length > 0);
  close();
  assert.ok(pending.every(item => item.signal.aborted));
  const afterClose = detached.map(node => node.textContent);
  for (const item of pending) item.resolve(emptyResponse(item.path));
  await settled();
  assert.equal(root.childElementCount, 0);
  assert.deepEqual(detached.map(node => node.textContent), afterClose);
});

test('visão geral compacta mantém o resumo e deixa os painéis detalhados do GOB para Integrações/GOB', async t => {
  const root = documentFor(t), calls = [];
  const close = mountFiscal360(root, { key: company.cnpj, snapshot: snapshot(), canReadWork: false, showGobDetails: false,
    request: async path => { calls.push(path); return emptyResponse(path); } });
  await settled();
  const nodes = descendants(root);
  assert.ok(nodes.some(node => node.textContent === 'Dados da empresa'));
  assert.ok(nodes.some(node => node.textContent === 'Notas fiscais e documentos'));
  assert.ok(!nodes.some(node => node.className === 'f360-provider surface' || node.className === 'f360-query-card'));
  assert.ok(!calls.includes('/fiscal/gob/status'));
  assert.ok(!calls.some(path => path.includes('/overview?')));
  close();
});

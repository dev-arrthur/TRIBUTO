import test from 'node:test';
import assert from 'node:assert/strict';
import { mountFiscalCompanyWorkspace } from '../web/fiscal-company-workspace.js';

const key = '65e1f000-0000-4000-8000-000000000001';
const company = { id: key, name: 'Empresa Maximum', cnpj: '11222333000181', document: '11222333000181', state: 'SC' };
const settled = () => new Promise(resolve => setImmediate(resolve));

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.textContent = '';
  }
  append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  *walk() { yield this; for (const child of this.children) yield* child.walk(); }
}
function setup(t) {
  const original = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  t.after(() => { globalThis.document = original; });
  return new Element('main');
}

test('Configurações não carrega cadastro nem permite editar sem a permissão retornada pelo servidor', async t => {
  const root = setup(t), calls = [];
  const close = mountFiscalCompanyWorkspace(root, { key, panel: 'configuracoes', onEditCompany() { assert.fail('Edição não permitida'); },
    request: async path => { calls.push(path); return { company, permissions: { canConfigure: false } }; } });
  t.after(close);
  await settled();
  assert.deepEqual(calls, ['/fiscal/companies/' + key + '/summary']);
  const nodes = [...root.walk()];
  assert.ok(nodes.some(node => node.textContent.includes('não permite alterar')));
  assert.ok(!nodes.some(node => node.textContent === 'Editar cadastro'));
});

test('Configurações reúne cadastro e carteira, abre a edição autorizada e não consulta o GOB', async t => {
  const root = setup(t), calls = [];
  const client = { ...company, nickname: 'Maximum', legalName: 'Maximum Contábil', taxRegime: 'simples', city: 'Joinville' };
  let edited;
  const close = mountFiscalCompanyWorkspace(root, { key, panel: 'configuracoes', onEditCompany(value) { edited = value; },
    request: async path => {
      calls.push(path);
      if (path.endsWith('/summary')) return { company, permissions: { canConfigure: true }, portfolio: { responsibles: [{id:'fiscal-1', name:'Fiscal da Carteira'}] } };
      assert.equal(path, '/clients/' + key);
      return { client };
    } });
  t.after(close);
  await settled();
  assert.deepEqual(calls, ['/fiscal/companies/' + key + '/summary', '/clients/' + key]);
  const nodes = [...root.walk()];
  assert.ok(nodes.some(node => node.textContent === 'Maximum Contábil'));
  assert.ok(nodes.some(node => node.textContent === 'Carteira fiscal'));
  assert.ok(nodes.some(node => node.textContent === 'Fiscal da Carteira'));
  nodes.find(node => node.textContent === 'Editar cadastro').dispatchEvent(new Event('click'));
  assert.equal(edited, client);
});

test('Processos e Solicitações mantêm a empresa sem reclassificar obrigações ou consultar fontes GOB', async t => {
  const root = setup(t);
  for (const panel of ['processos', 'solicitacoes']) {
    const calls = [];
    const close = mountFiscalCompanyWorkspace(root, { key, panel,
      request: async path => { calls.push(path); return { company }; } });
    await settled();
    assert.deepEqual(calls, ['/fiscal/companies/' + key + '/summary']);
    const nodes = [...root.walk()];
    assert.ok(nodes.some(node => node.textContent === (panel === 'processos' ? 'Processos da empresa' : 'Solicitações da empresa')));
    assert.ok(nodes.some(node => node.textContent.includes('ainda não possui uma fonte de registros configurada')));
    close();
  }
});

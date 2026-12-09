import test from 'node:test';
import assert from 'node:assert/strict';
import { renderClientBilling } from '../web/client-billing.js';

const BRANCH = '22222222-2222-4222-8222-222222222222';
const OTHER_BRANCH = '33333333-3333-4333-8333-333333333333';
const MANUAL = '44444444-4444-4444-8444-444444444444';
const RECEIVABLE = '55555555-5555-4555-8555-555555555555';
const NFSE = '66666666-6666-4666-8666-666666666666';
const LATER = '77777777-7777-4777-8777-777777777777';

class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.parent = null; this.handlers = new Map();
    this.attributes = {}; this._text = ''; this.className = ''; this.style = {};
    this.disabled = false; this.hidden = false;
    this.classList = {
      toggle: (name, force) => {
        const names = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force === undefined ? !names.has(name) : Boolean(force);
        if (enabled) names.add(name); else names.delete(name);
        this.className = [...names].join(' '); return enabled;
      },
    };
  }
  set textContent(value) {
    this._text = String(value);
    for (const child of this.children) child.parent = null;
    this.children = [];
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  get isConnected() { return this.tag === 'body' || this.parent?.isConnected === true; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.textContent = ''; this.append(...nodes); }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, callback) { this.handlers.set(type, callback); }
  fire(type) { return (this.handlers.get(type) || this['on' + type])?.({ currentTarget: this }); }
}

function dom(t) {
  const previous = globalThis.document;
  const body = new Element('body'), root = new Element('main'); body.append(root);
  globalThis.document = { body, createElement: tag => new Element(tag) };
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  return root;
}
function findAll(root, predicate) {
  return [...(predicate(root) ? [root] : []), ...root.children.flatMap(child => findAll(child, predicate))];
}
function control(root, label) {
  const node = findAll(root, item => item.tag === 'button' && item.textContent === label)[0];
  assert.ok(node, 'Controle disponível: ' + label); return node;
}
function linkByPath(root, path) {
  const links = findAll(root, node => node.tag === 'a' && node.href && new URL(node.href, 'https://example.test').pathname === path);
  assert.equal(links.length, 1, 'Um link para ' + path); return links[0];
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function data({ hasMore = false, status = 'ready' } = {}) {
  return {
    items: [{ id: MANUAL, title: 'Honorários manuais da filial', status: 'aberto', amountCents: 12500,
      dueDate: '2099-12-20', filename: 'fatura-manual.pdf' }],
    omie: { status, sync: { partial: false },
      receivables: { items: [{ id: RECEIVABLE, origin: 'omie', title: 'Cobrança integrada da filial',
        status: 'pago', amountCents: 25000, boletoAvailable: true }], page: 1, hasMore },
      nfse: { items: [{ id: NFSE, number: '123', status: 'emitida', amountCents: 25000,
        canDownloadPdf: true, canDownloadXml: true }], page: 1, hasMore },
    },
  };
}
function nextItem(kind) {
  return kind === 'receivables'
    ? { id: LATER, origin: 'omie', title: 'Cobrança adicional da empresa anterior', status: 'aberto', amountCents: 30000, boletoAvailable: true }
    : { id: LATER, number: '456', description: 'Nota adicional da empresa anterior', status: 'emitida', amountCents: 30000, canDownloadPdf: true, canDownloadXml: true };
}
const moreLabel = kind => kind === 'receivables' ? 'Carregar mais cobranças Omie' : 'Carregar mais NFS-e';

test('cobranças manuais e Omie compartilham os filtros sem oferecer edição manual às linhas integradas', async t => {
  const root = dom(t), edited = [];
  const section = renderClientBilling(data(), { clientCompanyId: BRANCH, renderAdminActions(item) {
    edited.push(item.id); const action = document.createElement('button'); action.textContent = 'Editar manual ' + item.id; return action;
  } });
  root.append(section);
  assert.match(section.textContent, /Honorários manuais da filial/);
  assert.match(section.textContent, /Cobrança integrada da filial/);
  assert.match(section.textContent, /NFS-e 123/);
  assert.deepEqual(edited, [MANUAL]);
  await control(section, 'Pagas').fire('click');
  assert.doesNotMatch(section.textContent, /Honorários manuais da filial|Editar manual/);
  assert.match(section.textContent, /Cobrança integrada da filial/);
  assert.equal(control(section, 'Pagas').attributes['aria-pressed'], 'true');
  assert.deepEqual(edited, [MANUAL]);
  await control(section, 'Todas').fire('click');
  assert.deepEqual(edited, [MANUAL, MANUAL]);
  assert.equal(findAll(section, node => node.tag === 'button' && node.textContent.startsWith('Editar manual')).length, 1);
});

test('boleto integrado, fatura manual e PDF/XML da NFS-e fixam a filial nos links', t => {
  const root = dom(t), section = renderClientBilling(data(), { clientCompanyId: BRANCH }); root.append(section);
  const paths = [
    '/v1/client/modules/financeiro/' + MANUAL + '/arquivo',
    '/v1/client/financeiro/receivables/' + RECEIVABLE + '/documents/pdf',
    '/v1/client/financeiro/nfse/' + NFSE + '/documents/pdf',
    '/v1/client/financeiro/nfse/' + NFSE + '/documents/xml',
  ];
  for (const path of paths) {
    const link = linkByPath(section, path), url = new URL(link.href, 'https://example.test');
    assert.equal(url.searchParams.get('empresa'), BRANCH, path);
    assert.deepEqual([...url.searchParams.keys()], ['empresa']);
    assert.ok(link.download, 'Link oferece download: ' + path);
  }
  assert.equal(linkByPath(section, paths[2]).download, 'nfse-123.pdf');
  assert.equal(linkByPath(section, paths[3]).download, 'nfse-123.xml');
});

test('not_applicable mantém a cobrança manual e oculta a área e paginação de NFS-e', t => {
  const root = dom(t), billing = data({ status: 'not_applicable', hasMore: true }), calls = [];
  billing.omie.receivables.items = [];
  billing.omie.nfse.items = [];
  const section = renderClientBilling(billing, { clientCompanyId: BRANCH, request: path => { calls.push(path); } }); root.append(section);
  assert.match(section.textContent, /Honorários manuais da filial/);
  assert.equal(findAll(section, node => node.attributes['aria-label'] === 'Notas fiscais de serviço da empresa').length, 0);
  assert.equal(findAll(section, node => node.tag === 'button' && /Carregar mais/.test(node.textContent)).length, 0);
  assert.equal(findAll(section, node => node.tag === 'a' && node.href.includes('/nfse/')).length, 0);
  assert.deepEqual(calls, []);
});

test('paginação conectada acrescenta registros uma vez, preserva a filial e encerra a próxima página', async t => {
  const root = dom(t), initial = data({ hasMore: true }), calls = [], edited = [];
  const section = renderClientBilling(initial, { clientCompanyId: BRANCH,
    renderAdminActions: item => { edited.push(item.id); },
    request: async path => {
      calls.push(path); const kind = path.includes('/nfse?') ? 'nfse' : 'receivables';
      return { items: [initial.omie[kind].items[0], nextItem(kind)], page: 2, hasMore: false };
    },
  }); root.append(section);
  for (const kind of ['receivables', 'nfse']) {
    const more = control(section, moreLabel(kind)); await more.fire('click');
    assert.equal(more.hidden, true); assert.equal(more.disabled, false);
  }
  assert.deepEqual(calls, ['financeiro/receivables?page=2', 'financeiro/nfse?page=2']);
  assert.equal(findAll(section, node => node.tag === 'h3' && node.textContent === 'Cobrança integrada da filial').length, 1);
  assert.equal(findAll(section, node => node.tag === 'h3' && node.textContent === 'NFS-e 123').length, 1);
  for (const kind of ['receivables', 'nfse']) {
    const formats = kind === 'nfse' ? ['pdf', 'xml'] : ['pdf'];
    for (const format of formats) {
      const link = linkByPath(section, '/v1/client/financeiro/' + kind + '/' + LATER + '/documents/' + format);
      assert.equal(new URL(link.href, 'https://example.test').searchParams.get('empresa'), BRANCH);
    }
  }
  assert.equal(edited.every(id => id === MANUAL), true);
});

test('resposta atrasada de cada paginação é descartada depois de remover o card ou trocar de empresa', async t => {
  const root = dom(t);
  for (const kind of ['receivables', 'nfse']) for (const action of ['remove', 'switch']) {
    const pending = deferred(), calls = [], edited = [];
    const old = renderClientBilling(data({ hasMore: true }), { clientCompanyId: BRANCH,
      request: path => { calls.push(path); return pending.promise; }, renderAdminActions: item => { edited.push(item.id); },
    }); root.replaceChildren(old);
    const more = control(old, moreLabel(kind)), loading = more.fire('click');
    assert.equal(more.disabled, true);
    await more.fire('click'); assert.equal(calls.length, 1, 'Sem consulta duplicada em andamento');
    if (action === 'remove') old.remove();
    else root.replaceChildren(renderClientBilling({ items: [{ id: MANUAL, title: 'Fatura da nova empresa', status: 'aberto', filename: 'nova.pdf' }] }, { clientCompanyId: OTHER_BRANCH }));
    assert.equal(old.isConnected, false);
    pending.resolve({ items: [nextItem(kind)], page: 2, hasMore: false }); await loading;
    assert.doesNotMatch(old.textContent, /Cobrança adicional da empresa anterior|Nota adicional da empresa anterior|NFS-e 456/);
    assert.doesNotMatch(root.textContent, /Cobrança adicional da empresa anterior|Nota adicional da empresa anterior|NFS-e 456/);
    assert.deepEqual(edited, [MANUAL], 'Resposta descartada não provoca nova renderização');
    if (action === 'switch') {
      assert.match(root.textContent, /Fatura da nova empresa/);
      const link = linkByPath(root, '/v1/client/modules/financeiro/' + MANUAL + '/arquivo');
      assert.equal(new URL(link.href, 'https://example.test').searchParams.get('empresa'), OTHER_BRANCH);
    }
  }
});

test('erro tardio da paginação não reaparece na empresa seguinte', async t => {
  const root = dom(t), pending = deferred();
  const old = renderClientBilling(data({ hasMore: true }), { clientCompanyId: BRANCH, request: () => pending.promise }); root.append(old);
  const loading = control(old, moreLabel('nfse')).fire('click');
  root.replaceChildren(renderClientBilling({ items: [] }, { clientCompanyId: OTHER_BRANCH }));
  pending.reject(new Error('Falha antiga de outra empresa')); await loading;
  assert.doesNotMatch(root.textContent, /Falha antiga de outra empresa/);
  assert.doesNotMatch(old.textContent, /Falha antiga de outra empresa/);
});

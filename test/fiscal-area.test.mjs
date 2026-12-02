import test from 'node:test';
import assert from 'node:assert/strict';
import { mountFiscalArea } from '../web/fiscal-area.js';
import { fiscalPanel, fiscalCompanyRoute } from '../web/fiscal-navigation.js';
import { clientUrl } from '../web/company-consultations.js';

// Only the element operations used by this isolated panel are needed here.
class Element extends EventTarget {
  constructor(tagName) {
    super();
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.textContent = '';
    this.value = '';
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this.attributes[name] = value; }
  get childElementCount() { return this.children.length; }
}

function documentFor(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: tag => new Element(tag) } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  return new Element('section');
}

const descendants = root => root.children.flatMap(child => [child, ...descendants(child)]);
const settled = () => new Promise(resolve => setImmediate(resolve));
const numeric = { id: '65e1f000-0000-4000-8000-000000000001', cnpj: '11222333000181', name: 'Empresa numérica' };
const alpha = { id: '65e1f000-0000-4000-8000-000000000002', cnpj: '12ABC34501DE35', name: 'Empresa alfanumérica' };
const options = id => ({ panel: fiscalPanel(id), canRead: true, canReadWork: true, admin: false,
  clientUrl, goTo: () => {}, onUnauthorized: error => assert.fail(error.message) });

test('Clientes e Certificados usam CNPJ numérico ou UUID para abrir o Fiscal de empresas alfanuméricas', async t => {
  const root = documentFor(t);
  for (const [id, suffix] of [['clientes', ''], ['certificados', '/certificados']]) {
    const requests = [];
    const close = mountFiscalArea(root, { ...options(id), request: async path => {
      requests.push(path);
      return { companies: [numeric, alpha], total: 2, hasMore: false };
    } });
    await settled();
    assert.deepEqual(requests, ['/fiscal/portfolio?page=1&limit=25']);
    const links = descendants(root).filter(node => node.tagName === 'a');
    assert.deepEqual(links.map(node => node.href), [
      '/setor/fiscal/empresas/' + numeric.cnpj + suffix,
      '/setor/fiscal/empresas/' + alpha.id + suffix,
    ]);
    close();
  }
});

test('sem consulta fiscal, o painel informa a restrição e não solicita empresas', t => {
  const root = documentFor(t);
  const close = mountFiscalArea(root, { ...options('clientes'), canRead: false,
    request: () => assert.fail('Não deve consultar a API sem permissão fiscal.') });
  assert.ok(descendants(root).some(node => node.textContent === 'A consulta das empresas exige a permissão de documentos fiscais.'));
  assert.equal(descendants(root).filter(node => node.tagName === 'a').length, 0);
  close();
});

test('ao sair do painel, a consulta é cancelada e uma resposta tardia não preenche a lista', async t => {
  const root = documentFor(t);
  let finish, signal;
  const close = mountFiscalArea(root, { ...options('certificados'), request: (_path, options) => {
    signal = options.signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  const list = descendants(root).find(node => node.className === 'list-content');
  assert.equal(signal.aborted, false);
  close();
  assert.equal(signal.aborted, true);
  finish({ companies: [numeric], total: 1, hasMore: false });
  await settled();
  assert.equal(root.childElementCount, 0);
  assert.equal(list.childElementCount, 0);
});

test('cada modelo lista notas recebidas na carteira e abre o documento correspondente da empresa', async t => {
  const root = documentFor(t);
  for (const model of ['NFE', 'NFCE', 'CTE', 'NFSE']) {
    const id = 'notas-' + model.toLowerCase();
    const reference = model === 'NFSE' ? 'QNFSE_' + 'a'.repeat(64) : '1'.repeat(44);
    const doc = { companyCnpj: numeric.cnpj, companyName: numeric.name, source: model, number: '18',
      ...(model === 'NFSE' ? { localReference: reference } : { documentKey: reference }),
      eventOnly: model === 'NFE', integrations: [{ provider: 'zen_legacy' }] };
    const requests = [];
    const close = mountFiscalArea(root, { ...options(id), request: async path => {
      requests.push(path); return { documents: [doc], hasMore: true };
    } });
    await settled();
    assert.deepEqual(requests, ['/fiscal/documents?page=1&limit=25&source=' + model]);
    const nodes = () => descendants(root);
    assert.ok(nodes().some(node => node.textContent.includes(numeric.name) && node.textContent.includes('Questor ZEN antigo')));
    assert.equal(nodes().some(node => node.textContent === 'Somente evento recebido'), model === 'NFE');
    const route = fiscalCompanyRoute(nodes().find(node => node.textContent === 'Ver nota').href);
    assert.deepEqual([route.key, route.panel, route.noteKey], [numeric.cnpj, id, reference]);
    nodes().find(node => node.textContent === 'Próxima').dispatchEvent(new Event('click'));
    await settled();
    assert.equal(new URL(requests.at(-1), 'https://tributo.example').searchParams.get('page'), '2');
    const input = nodes().find(node => node.tagName === 'input');
    input.value = numeric.name;
    input.dispatchEvent(new Event('input'));
    nodes().find(node => node.textContent === 'Atualizar').dispatchEvent(new Event('click'));
    await settled();
    const query = new URL(requests.at(-1), 'https://tributo.example').searchParams;
    assert.deepEqual([query.get('page'), query.get('source'), query.get('q')], ['1', model, numeric.name]);
    close();
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { mountCompanyFiscalSync } from '../web/company-directory.js';

const profile = {
  id: '5355607e-978f-47a8-b7c6-6ee50282bfaf', type: 'pj', document: '12345678000120',
  name: 'Loja', active: true, notesProvider: 'questor',
  invoiceSchedule: {period: 'night', time: '22:00'}, consumerSchedule: {period: 'disabled'},
  serviceInvoiceSchedule: {period: 'day', time: '10:00'}, gobSchedule: {enabled: true},
};
const settled = () => new Promise(resolve => setImmediate(resolve));

class Element extends EventTarget {
  children = [];
  classList = {add() {}};
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  removeAttribute(name) { delete this[name]; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
}

function setup(t, request, isAdmin = () => true) {
  const nodes = new Map();
  function byId(id) {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  }
  const previous = globalThis.document;
  globalThis.document = { getElementById: byId, createElement: () => new Element() };
  t.after(() => { globalThis.document = previous; });
  const controller = mountCompanyFiscalSync({request, isAdmin, onError: assert.fail});
  return {controller, ui: suffix => byId('companyFiscalSync' + suffix)};
}

test('a prévia identifica empresa e fontes e só envia a consulta após confirmação explícita', async t => {
  const calls = [];
  const results = [
    {source: 'NFE', state: 'requested', message: 'Na fila.'},
    {source: 'NFCE', state: 'unavailable', message: 'Programação desativada.'},
    {source: 'CTE', state: 'in_progress', message: 'Solicitação existente.', expiresAt: '2026-12-01T15:00:00Z'},
    {source: 'NFSE', state: 'error', message: 'Confira a fila.'},
    {source: 'GOB', state: 'requested', message: 'Consulta registrada.'},
  ];
  const {controller, ui} = setup(t, async (path, options) => {
    calls.push([path, options.method || 'GET', options.body]);
    return options.method ? {items: results} : {client: profile};
  });
  await controller.open(profile);
  assert.deepEqual(calls, [['/clients/' + profile.id, 'GET', undefined]]);
  assert.ok(ui('Dialog').open);
  assert.equal(ui('Confirm').disabled, false);
  assert.match(ui('Company').textContent, /Loja · 12\.345\.678\/0001-20/);
  assert.equal(ui('Link').href, '/setor/fiscal/empresas/' + profile.id + '/documentos');
  const preview = ui('Items').children.map(row => row.children[1].textContent);
  assert.match(preview[0], /22:00/);
  assert.match(preview[1], /desativada/);
  assert.equal(preview[2], preview[0]);
  assert.match(preview[3], /10:00/);
  assert.match(preview[4], /habilitada/);
  ui('Confirm').dispatchEvent(new Event('click'));
  ui('Confirm').dispatchEvent(new Event('click'));
  await settled();
  assert.deepEqual(calls.slice(1), [['/clients/' + profile.id + '/fiscal-sync', 'POST', {}]]);
  assert.equal(ui('Confirm').hidden, true);
  const rows = ui('Items').children;
  assert.deepEqual(rows.map(row => row.children[1].textContent), results.map(item => item.message));
  assert.deepEqual(rows.map(row => row.children[0].children[0].textContent),
    ['Solicitada', 'Indisponível', 'Em andamento', 'Falhou', 'Solicitada']);
  assert.match(rows[2].children[2].textContent, /12:00 \(Brasília\)/);
});

test('restringe confirmação por perfil, sessão e empresa e ignora resposta de ficha fechada', async t => {
  let admin = false, release;
  let postCount = 0;
  const second = {...profile, id: 'f9f4bca8-19f3-4f06-b2b1-f9fffb14a9f1', name: 'Segunda', notesProvider: 'legacy'};
  const {controller, ui} = setup(t, async (path, options) => {
    if (options.method) { postCount++; return {items: []}; }
    if (path.endsWith(profile.id)) return new Promise(resolve => { release = () => resolve({client: profile}); });
    return {client: second};
  }, () => admin);
  await controller.open(profile);
  admin = true;
  for (const unsupported of [{type:'pf'}, {document:'AB345678000120'}, {active:false}]) {
    await controller.open({...profile, ...unsupported});
  }
  assert.ok(!ui('Dialog').open);
  const pending = controller.open(profile);
  assert.equal(ui('Confirm').disabled, true);
  controller.close();
  await controller.open(second);
  release();
  await pending;
  assert.match(ui('Company').textContent, /Segunda/);
  assert.match(ui('Items').children[0].children[1].textContent, /Coletor de pasta/);
  assert.match(ui('Items').children[3].children[1].textContent, /Cadastre o certificado A1/);
  admin = false;
  ui('Confirm').dispatchEvent(new Event('click'));
  assert.equal(postCount, 0);
});

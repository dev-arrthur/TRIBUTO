import test from 'node:test';
import assert from 'node:assert/strict';
import { mountFiscalPortfolioTransfer } from '../web/fiscal-portfolio-transfer.js';

class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.value = ''; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this[name] = value; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  remove() { this.removed = true; }
}
const settled = () => new Promise(resolve => setImmediate(resolve));
const descendants = root => [root, ...root.children.flatMap(descendants)];
const company = { name: 'Empresa da carteira' };
const revision = '1'.repeat(64);
const targetUserId = '22222222-2222-4222-8222-222222222222';
const options = { people: [{ id: targetUserId, name: 'Pessoa do Fiscal' }], revision, canTransfer: true };

function setup(t, request, callbacks = {}) {
  const original = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  t.after(() => { globalThis.document = original; });
  const root = new Element('div');
  const cleanup = mountFiscalPortfolioTransfer(root, { key: 'empresa', company, request, ...callbacks });
  t.after(cleanup);
  const nodes = descendants(root);
  return { cleanup, button: nodes.find(n => n.textContent === 'Transferir carteira'),
    dialog: nodes.find(n => n.tag === 'dialog'), form: nodes.find(n => n.tag === 'form'), select: nodes.find(n => n.tag === 'select'),
    confirm: nodes.find(n => n.textContent === 'Confirmar transferência'), cancel: nodes.find(n => n.textContent === 'Cancelar'),
    feedback: nodes.find(n => n.role === 'status') };
}
function choose(ui) { ui.select.value = targetUserId; ui.select.dispatchEvent(new Event('change')); }
function submit(ui) { ui.form.dispatchEvent(new Event('submit', { cancelable: true })); }

test('transferência carrega destinos ao abrir, exige seleção e impede envio duplicado', async t => {
  const calls = [], done = [];
  let finish;
  const ui = setup(t, async (path, config) => {
    calls.push([path, config]);
    if (!config.method) return options;
    return new Promise(resolve => { finish = resolve; });
  }, { onTransferred: data => done.push(data) });
  assert.equal(calls.length, 0);
  ui.button.dispatchEvent(new Event('click'));
  assert.equal(ui.confirm.disabled, true);
  await settled();
  assert.equal(ui.confirm.disabled, true);
  submit(ui);
  assert.equal(calls.length, 1);
  choose(ui);
  assert.equal(ui.confirm.disabled, false);
  submit(ui); submit(ui);
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0], '/fiscal/companies/empresa/transfer');
  assert.deepEqual(calls[1][1].body, { targetUserId, revision });
  assert.equal(ui.cancel.disabled, true);
  const result = { transferredTo: options.people[0] };
  finish(result);
  await settled();
  assert.deepEqual(done, [result]);
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.button.hidden, true);
});

test('carteira alterada bloqueia nova tentativa até reabrir e consultar outra revisão', async t => {
  const calls = [];
  const ui = setup(t, async (_path, config) => {
    calls.push(config.method || 'GET');
    if (config.method) throw Object.assign(new Error('Conflito'), { status: 409 });
    return options;
  });
  ui.button.dispatchEvent(new Event('click'));
  await settled(); choose(ui); submit(ui);
  await settled();
  assert.match(ui.feedback.textContent, /carteira mudou/);
  assert.equal(ui.confirm.disabled, true);
  submit(ui);
  assert.deepEqual(calls, ['GET', 'POST']);
  ui.cancel.dispatchEvent(new Event('click'));
  ui.button.dispatchEvent(new Event('click'));
  await settled();
  assert.deepEqual(calls, ['GET', 'POST', 'GET']);
  choose(ui);
  assert.equal(ui.confirm.disabled, false);
});

test('cancelar ou sair ignora consultas pendentes e informa ausência de destinatários', async t => {
  let finish;
  const ui = setup(t, () => new Promise(resolve => { finish = resolve; }));
  ui.button.dispatchEvent(new Event('click'));
  ui.cancel.dispatchEvent(new Event('click'));
  finish(options);
  await settled();
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.select.children.length, 0);
  ui.button.dispatchEvent(new Event('click'));
  finish({ people: [], revision });
  await settled();
  assert.equal(ui.confirm.disabled, true);
  assert.match(ui.feedback.textContent, /Nenhuma outra pessoa/);
  ui.cleanup();
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.button.removed, true);
});

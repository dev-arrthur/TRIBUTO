import assert from 'node:assert/strict';
import test from 'node:test';
import { BADGE_CATALOG } from '../src/maxhub/badges.mjs';
import { mountUserBadges } from '../web/user-badges.js';

const ana = {id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Ana'};
const bia = {id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'Bia'};
const settled = () => new Promise(resolve => setImmediate(resolve));
const snapshot = () => BADGE_CATALOG.map(badge => ({...badge, automatic: badge.id === 'welcome', assigned: badge.id === 'welcome', override: null}));

class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.attributes = {}; }
  replaceChildren(...nodes) { this.children = nodes; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.focused = true; }
  querySelectorAll(tag) {
    return this.children.flatMap(node => [...(node.tag === tag ? [node] : []), ...node.querySelectorAll(tag)]);
  }
}

function setup(t, request, canManage = () => true) {
  const document = globalThis.document;
  globalThis.document = {createElement: tag => new Element(tag)};
  t.after(() => { globalThis.document = document; });
  const panel = new Element('details');
  const ui = Object.fromEntries(['hint', 'list', 'status', 'error', 'retry'].map(id => [id, new Element(id)]));
  panel.querySelector = key => ui[key.slice(13, -1)];
  const editor = mountUserBadges(panel, {request, canManage, onSessionExpired: assert.fail});
  function expand() { panel.open = true; panel.dispatchEvent(new Event('toggle')); }
  const button = title => ui.list.querySelectorAll('button').find(node => node.attributes['aria-label'] === title);
  return {...editor, panel, ui, button, expand};
}

test('admin informa o usuário e o estado de cada emblema e concede ou remove o item selecionado', async t => {
  const calls = [], badges = snapshot();
  const view = setup(t, async (path, options) => {
    calls.push([path, options.method || 'GET', options.body]);
    if (options.method) {
      const badge = badges.find(b => path.endsWith('/' + b.id));
      badge.assigned = options.method === 'PUT';
      badge.override = badge.assigned ? 'granted' : 'revoked';
    }
    return {badges: structuredClone(badges)};
  });
  view.open(ana);
  assert.ok(!view.panel.hidden);
  assert.equal(calls.length, 0);
  view.expand();
  await settled();
  const base = '/maxhub/users/' + ana.id + '/badges';
  assert.match(view.ui.hint.textContent, /perfil de Ana/);
  assert.equal(view.ui.list.children.length, BADGE_CATALOG.length);
  assert.deepEqual(view.ui.list.querySelectorAll('img').map(image => image.src),
    BADGE_CATALOG.filter(badge => badge.years).map(badge => badge.imageUrl));
  const grant = view.button('Conceder 16 Anos para Ana');
  grant.dispatchEvent(new Event('click'));
  grant.dispatchEvent(new Event('click'));
  await settled();
  const remove = view.button('Remover 16 Anos para Ana');
  assert.ok(remove.focused);
  assert.equal(view.ui.status.textContent, 'Emblema “16 Anos” concedido a Ana.');
  remove.dispatchEvent(new Event('click'));
  await settled();
  assert.ok(view.button('Conceder 16 Anos para Ana').focused);
  assert.equal(view.ui.status.textContent, 'Emblema “16 Anos” removido de Ana.');
  view.button('Remover Boas-vindas para Ana').dispatchEvent(new Event('click'));
  await settled();
  assert.ok(view.button('Conceder Boas-vindas para Ana'));
  assert.deepEqual(calls, [[base, 'GET', undefined], [base + '/tenure-16', 'PUT', {}],
    [base + '/tenure-16', 'DELETE', undefined], [base + '/welcome', 'DELETE', undefined]]);
});

test('uma resposta atrasada não altera a ficha de outra pessoa ou libera o acesso removido', async t => {
  let manage = false, release;
  const calls = [];
  const view = setup(t, async (path, options) => {
    calls.push(path);
    if (options.method) return new Promise(resolve => { release = () => resolve({badges: []}); });
    return {badges: snapshot()};
  }, () => manage);
  view.open(ana);
  assert.equal(view.panel.hidden, true);
  view.expand();
  await settled();
  assert.equal(calls.length, 0);
  manage = true;
  view.open(ana);
  view.expand();
  await settled();
  view.button('Conceder 1 Ano para Ana').dispatchEvent(new Event('click'));
  view.open(bia);
  view.expand();
  await settled();
  release();
  await settled();
  assert.equal(view.ui.list.children.length, BADGE_CATALOG.length);
  const grant = view.button('Conceder 1 Ano para Bia');
  assert.ok(grant);
  manage = false;
  grant.dispatchEvent(new Event('click'));
  assert.equal(calls.filter(path => path.endsWith('tenure-1')).length, 1);
});

test('falha de gravação permite conferir o estado antes de tentar outra concessão', async t => {
  let reads = 0;
  const view = setup(t, async (path, options) => {
    if (options.method) throw new Error('Conexão interrompida.');
    reads++;
    return {badges:snapshot()};
  });
  view.open(ana);
  view.expand();
  await settled();
  view.button('Conceder 3 Anos para Ana').dispatchEvent(new Event('click'));
  await settled();
  assert.equal(view.ui.error.textContent, 'Conexão interrompida.');
  assert.ok(!view.ui.retry.hidden);
  assert.equal(view.ui.list.children.length, 0);
  view.ui.retry.dispatchEvent(new Event('click'));
  await settled();
  assert.equal(reads, 2);
  assert.ok(view.button('Conceder 3 Anos para Ana'));
});

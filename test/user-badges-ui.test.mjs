import assert from 'node:assert/strict';
import test from 'node:test';
import { BADGE_CATALOG } from '../src/maxhub/badges.mjs';
import { appendPersonName, personOptionLabel } from '../web/person-name.js';
import { mountUserBadges } from '../web/user-badges.js';

const ana = {id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', name: 'Ana'};
const bia = {id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'Bia'};
const settled = () => new Promise(resolve => setImmediate(resolve));
const snapshot = () => BADGE_CATALOG.map(badge => ({...badge, automatic: badge.id === 'welcome', assigned: badge.id === 'welcome', override: null}));

class Element extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.attributes = {}; this.dataset = {}; }
  replaceChildren(...nodes) { this.children = nodes; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.focused = true; }
  querySelectorAll(tag) {
    return this.children.flatMap(node => [...(node.tag === tag ? [node] : []), ...node.querySelectorAll(tag)]);
  }
}

function setup(t, request, canManage = () => true, onChanged) {
  const document = globalThis.document;
  globalThis.document = {
    createElement: tag => new Element(tag),
    createTextNode: text => Object.assign(new Element('#text'), {textContent: text}),
  };
  t.after(() => { globalThis.document = document; });
  const panel = new Element('details');
  const ui = Object.fromEntries(['hint', 'list', 'status', 'error', 'retry'].map(id => [id, new Element(id)]));
  panel.querySelector = key => ui[key.slice(13, -1)];
  const editor = mountUserBadges(panel, {request, canManage, onSessionExpired: assert.fail, onChanged});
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
    BADGE_CATALOG.filter(badge => badge.imageUrl).map(badge => badge.imageUrl));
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

test('conceder e remover Aniversariante atualiza a identificação do mesmo usuário', async t => {
  const badges = snapshot();
  const birthday = badges.find(badge => badge.id === 'birthday');
  const changes = [];
  const view = setup(t, async (path, options) => {
    if (options.method) {
      assert.equal(path, '/maxhub/users/' + bia.id + '/badges/birthday');
      birthday.assigned = options.method === 'PUT';
    }
    return {badges: structuredClone(badges), nameBadges: birthday.assigned ? [birthday] : []};
  }, () => true, (userId, assigned) => changes.push([userId, assigned.map(badge => badge.id)]));
  view.open(bia);
  view.expand();
  await settled();
  assert.ok(view.ui.list.querySelectorAll('img').some(image => image.src === birthday.imageUrl));
  for (const action of ['Conceder', 'Remover']) {
    view.button(action + ' Aniversariante para Bia').dispatchEvent(new Event('click'));
    await settled();
  }
  assert.deepEqual(changes, [[bia.id, ['birthday']], [bia.id, []]]);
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

test('o nome e o seletor refletem os emblemas concedidos, inclusive quando a lista está vazia', t => {
  setup(t, assert.fail);
  const tenure = {id: 'tenure-20', years: 20, label: '20 Anos', imageUrl: '/assets/badges/tenure-20.webp'};
  const birthday = {id: 'birthday', label: 'Aniversariante', imageUrl: '/assets/badges/birthday.webp'};
  const nameBadges = [tenure, birthday];
  const row = appendPersonName(new Element('strong'), 'Ana', 1, ana.id, nameBadges);
  const button = row.querySelectorAll('button')[0];
  assert.equal(button.attributes['aria-label'], 'Ver perfil de Ana · 20 anos de casa · Aniversariante');
  assert.deepEqual(button.querySelectorAll('img').map(image => image.src), [tenure.imageUrl, birthday.imageUrl]);
  const marks = button.querySelectorAll('span').filter(node => node.attributes.role === 'img');
  assert.deepEqual(marks.map(mark => [mark.title, mark.attributes['aria-label']]),
    [['20 anos de casa', '20 anos de casa'], ['Aniversariante', 'Aniversariante']]);
  assert.equal(personOptionLabel({...ana, tenureYears: 1, nameBadges}), 'Ana · 20 anos de casa · Aniversariante');
  marks[0].querySelectorAll('img')[0].dispatchEvent(new Event('error'));
  marks[1].querySelectorAll('img')[0].dispatchEvent(new Event('error'));
  assert.equal(marks[0].children[0].title, '20 anos de Maximum');
  assert.equal(marks[1].textContent, '🎂');

  const revoked = appendPersonName(new Element('strong'), 'Ana', 20, undefined, []);
  assert.deepEqual(revoked.children.map(node => [node.tag, node.textContent]), [['#text', 'Ana']]);
  assert.equal(personOptionLabel({...ana, tenureYears: 20, nameBadges: []}), 'Ana');
});

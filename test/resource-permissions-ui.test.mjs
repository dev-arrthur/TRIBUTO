import assert from 'node:assert/strict';
import test from 'node:test';
import { readResourceGrants, renderResourceGrants, resourceAllowed } from '../web/resource-permissions.js';
import { capabilitiesFor, resourcePermissionsFor } from '../src/platform/policy.mjs';

function sessionFor(changes) {
  const user = { active: true, role: 'member', moduleGrants: {}, ...changes };
  return { user, resourcePermissions: resourcePermissionsFor(user), capabilities: capabilitiesFor(user) };
}

test('a navegação e os controles de carteira seguem as quatro permissões resolvidas pela API', () => {
  for (const role of ['member', 'admin']) {
    for (const key of ['dossiers', 'clients']) {
      for (const action of ['read', 'create', 'edit', 'delete']) {
        for (const read of [false, true]) {
          const session = sessionFor({ role, resourceGrants: { [key]: { read, [action]: true } } });
          for (const op of ['read', 'create', 'edit', 'delete']) {
            assert.equal(resourceAllowed(session, key, op), session.resourcePermissions[key][op]);
          }
        }
      }
    }
  }
  assert.equal(resourceAllowed(sessionFor({ role: 'admin', active: false }), 'clients'), false);
});

test('o dossiê preserva os bloqueios locais e permite autorização direta ao submódulo', () => {
  const sector = 'sucesso-do-cliente';
  const legacy = { [sector]: { level: 'edit', blockedActions: ['dossierCreate'] }, diretoria: 'edit' };
  const inherited = sessionFor({ moduleGrants: legacy });
  assert.equal(resourceAllowed(inherited, 'dossiers', 'edit'), true);
  assert.equal(resourceAllowed(inherited, 'dossiers', 'edit', sector), false);
  const independent = sessionFor({ moduleGrants: legacy, resourceGrants: { dossiers: { read: true, edit: true, delete: false } } });
  assert.equal(resourceAllowed(independent, 'dossiers', 'edit', sector), true);
  assert.equal(resourceAllowed(independent, 'dossiers', 'delete', 'diretoria'), false);
  assert.equal(resourceAllowed(independent, 'clients'), false);
  const standalone = sessionFor({ resourceGrants: { dossiers: { read: true, delete: true } } });
  assert.equal(resourceAllowed(standalone, 'dossiers'), true);
  assert.equal(resourceAllowed(standalone, 'dossiers', 'delete'), true);
  assert.equal(resourceAllowed(standalone, 'dossiers', 'edit'), false);
});

test('os campos de cadastro e edição preservam regras explícitas e permitem voltar à herança', t => {
  const controls = [];
  function element(tag) {
    const item = { tag, children: [], dataset: {}, attributes: {}, append(...nodes) { this.children.push(...nodes); },
      replaceChildren() { this.children = []; }, setAttribute(name, value) { this.attributes[name] = value; } };
    if (tag === 'select') controls.push(item);
    return item;
  }
  const previous = [globalThis.document, globalThis.Option];
  globalThis.document = { createElement: element, createTextNode: text => text };
  globalThis.Option = class { constructor(text, value) { Object.assign(this, { text, value }); } };
  t.after(() => { for (const [i, key] of ['document','Option'].entries()) {
    if (previous[i] === undefined) delete globalThis[key]; else globalThis[key] = previous[i];
  } });
  const host = { ...element('section'), querySelectorAll: () => controls };
  const initial = { clients: { read: true, create: false }, dossiers: { edit: true, delete: false } };
  renderResourceGrants(host, initial);
  assert.equal(controls.length, 8);
  assert.deepEqual(readResourceGrants(host), initial);
  assert.ok(controls.every(c => c.attributes['aria-label'] && c.children.map(o => o.value).join() === ',allow,deny'));
  controls.find(c => c.dataset.resource === 'clients' && c.dataset.operation === 'create').value = '';
  controls.find(c => c.dataset.resource === 'dossiers' && c.dataset.operation === 'delete').value = 'allow';
  assert.deepEqual(readResourceGrants(host), { clients: { read: true }, dossiers: { edit: true, delete: true } });
});

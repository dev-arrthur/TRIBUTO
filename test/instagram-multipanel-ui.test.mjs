import test from 'node:test';
import assert from 'node:assert/strict';
import { mountMarketingInstagram } from '../web/marketing-instagram.js';

const FIRST = '11111111-1111-4111-8111-111111111111';
const SECOND = '22222222-2222-4222-8222-222222222222';
const DRAFT = '33333333-3333-4333-8333-333333333333';
const BASE = '/marketing/instagram';
const profiles = [
  { id: FIRST, instagramId: '17840001', username: 'maximumcontabil', name: 'Maximum Contábil', accountType: 'BUSINESS', status: 'connected' },
  { id: SECOND, instagramId: '17840002', username: 'segundaempresa', name: 'Segunda Empresa', accountType: 'BUSINESS', status: 'reauthorization_required' },
];

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.attributes = {}; this.dataset = {}; this.handlers = new Map();
    this.className = ''; this._text = ''; this._value = ''; this.disabled = false; this.hidden = false; this.open = false;
    this.classList = { toggle: (name, force) => {
      const tokens = new Set(this.className.split(/\s+/).filter(Boolean));
      if (force ?? !tokens.has(name)) tokens.add(name); else tokens.delete(name);
      this.className = [...tokens].join(' ');
    } };
  }
  set textContent(value) { this._text = String(value); for (const child of this.children) child.parent = null; this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set value(value) { this._value = String(value ?? ''); }
  get value() { return this._value; }
  get isConnected() { return this === globalThis.document?.body || Boolean(this.parent?.isConnected); }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.textContent = ''; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'class') this.className = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(name, handler, options = {}) { const list = this.handlers.get(name) || []; list.push({ handler, options }); this.handlers.set(name, list); }
  removeEventListener(name, handler) { this.handlers.set(name, (this.handlers.get(name) || []).filter(item => item.handler !== handler)); }
  async fire(name, props = {}) {
    if (this.disabled && ['click', 'change'].includes(name)) return;
    const event = { target: this, preventDefault() {}, ...props };
    for (const item of [...this.handlers.get(name) || []]) if (!item.options.signal?.aborted) {
      await item.handler(event); if (item.options.once) this.removeEventListener(name, item.handler);
    }
  }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  querySelectorAll(selector) {
    const matches = node => {
      if (selector === '[data-mi]') return Boolean(node.dataset.mi);
      const data = /^\[data-mi="([^"]+)"\]$/.exec(selector);
      if (data) return node.dataset.mi === data[1];
      if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1));
      return node.tagName.toLowerCase() === selector.toLowerCase();
    };
    return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  focus() { globalThis.document.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; void this.fire('close'); }
  getBoundingClientRect() { return { left: 0, right: 800, top: 0, bottom: 600, width: 800 }; }
}

function find(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children) { const match = find(child, predicate); if (match) return match; }
  return null;
}
function control(root, marker) { const node = root.querySelector('[data-mi="' + marker + '"]'); assert.ok(node, 'Controle: ' + marker); return node; }
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, { query = '', canManage = true, handle } = {}) {
  const priorDocument = globalThis.document, priorWindow = globalThis.window;
  const body = new Element('body'), root = new Element('main'); body.append(root);
  globalThis.document = { body, activeElement: null, createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag), createTextNode: value => { const node = new Element('#text'); node.textContent = value; return node; } };
  const window = new Element('window'); window.location = { href: 'https://tributo.example/setor/marketing?painel=instagram' + query, assign(value) { this.assigned = value; } };
  const history = [];
  window.history = { state: null, pushState(state, _, value) { this.state = state; history.push(value); window.location.href = new URL(value, window.location.href).href; }, replaceState(state, _, value) { this.state = state; window.location.href = new URL(value, window.location.href).href; } };
  globalThis.window = window;
  let accounts = profiles.map(account => ({ ...account }));
  const calls = [];
  const request = async (path, options = {}) => {
    calls.push({ path, options });
    if (handle) { const custom = await handle(path, options); if (custom !== undefined) return custom; }
    if (path === BASE + '/status') return { configured: true, permissions: { read: true, manage: canManage } };
    if (path === BASE + '/accounts') return { items: accounts.map(account => ({ ...account })) };
    const match = /\/accounts\/([^/]+)\/dashboard\?/.exec(path);
    if (match) return { account: accounts.find(account => account.id === match[1]), metrics: { views: { value: 25, available: true } }, range: { since: '2026-12-01', until: '2026-12-07' } };
    throw new Error('Unexpected route ' + path);
  };
  const ui = mountMarketingInstagram(root, { request, canManage });
  t.after(() => { ui.dispose(); if (priorDocument === undefined) delete globalThis.document; else globalThis.document = priorDocument; if (priorWindow === undefined) delete globalThis.window; else globalThis.window = priorWindow; });
  return { root, calls, window, history, ui, setAccounts: value => { accounts = value; } };
}

test('a central lista contas sem consultar métricas até a escolha e mantém o perfil no endereço', async t => {
  const { root, calls, window } = fixture(t);
  await flush();
  assert.match(root.textContent, /Escolha a conta/);
  assert.equal(calls.some(call => call.path.includes('/dashboard?')), false);
  await control(root, 'open-' + FIRST).fire('click'); await flush();
  assert.equal(calls.filter(call => call.path.includes('/dashboard?')).length, 1);
  assert.match(calls.at(-1).path, new RegExp(FIRST));
  assert.equal(new URL(window.location.href).searchParams.get('conta'), FIRST);
  await control(root, 'all-accounts').fire('click'); await flush();
  assert.equal(new URL(window.location.href).searchParams.has('conta'), false);
  assert.ok(root.querySelector('.mi-accounts'));
  assert.equal(calls.filter(call => call.path.includes('/dashboard?')).length, 1);
});

test('a consulta encontra contas por nome e filtra renovação sem novas chamadas à API', async t => {
  const { root, calls } = fixture(t, { canManage: false }); await flush();
  const search = control(root, 'accounts-search'); search.value = 'contabil'; await search.fire('input');
  assert.equal(root.querySelectorAll('.mi-account-card').length, 1);
  assert.match(root.querySelector('.mi-account-card').textContent, /maximumcontabil/);
  search.value = ''; await search.fire('input');
  const filter = control(root, 'accounts-filter'); filter.value = 'renew'; await filter.fire('change');
  assert.equal(root.querySelectorAll('.mi-account-card').length, 1);
  assert.match(root.querySelector('.mi-account-card').textContent, /segundaempresa/);
  assert.equal(root.querySelector('[data-mi="connect"]'), null);
  assert.equal(root.querySelector('[data-mi="manage-' + SECOND + '"]'), null);
  assert.equal(calls.length, 2);
});

test('link direto abre só a conta pedida e respostas antigas não substituem a seleção atual', async t => {
  let finishFirst;
  const { root, calls, window } = fixture(t, { query: '&conta=' + FIRST, handle: (path) => {
    if (path.includes('/accounts/' + FIRST + '/dashboard?')) return new Promise(resolve => { finishFirst = resolve; });
  } });
  await flush();
  assert.equal(calls.filter(call => call.path.includes('/dashboard?')).length, 1);
  const picker = control(root, 'account'); picker.value = SECOND; await picker.fire('change'); await flush();
  assert.equal(new URL(window.location.href).searchParams.get('conta'), SECOND);
  assert.equal(calls.find(call => call.path.includes(FIRST + '/dashboard?')).options.signal.aborted, true);
  finishFirst({ account: { ...profiles[0], name: 'RESPOSTA ANTIGA' }, metrics: {}, range: { since: '2026-12-01', until: '2026-12-07' } }); await flush();
  assert.doesNotMatch(root.querySelector('.mi-stage').textContent, /RESPOSTA ANTIGA/);
  assert.match(root.querySelector('.mi-current-account').textContent, /segundaempresa/);
});

test('o retorno do login exige seleção explícita e confirma somente os perfis marcados', async t => {
  const saved = { ...profiles[0], status: 'connected' };
  const { root, calls, window } = fixture(t, { query: '&instagram=select&conexao=' + DRAFT, handle: (path, options) => {
    if (path !== BASE + '/connections/' + DRAFT) return;
    if (options.method === 'POST') return { accountId: saved.id, accounts: [saved] };
    return { id: DRAFT, expiresAt: new Date(Date.now() + 600_000).toISOString(), reconnectAccountId: null, items: profiles.map(({ id, ...profile }) => ({ ...profile, connectedAccountId: id })) };
  } });
  await flush();
  assert.equal(calls.some(call => call.options.method === 'POST'), false);
  assert.equal(calls.some(call => call.path.includes('/dashboard?')), false);
  assert.equal(control(root, 'confirm-selection').disabled, true);
  const candidate = control(root, 'candidate-' + profiles[0].instagramId); candidate.checked = true; await candidate.fire('change');
  assert.equal(control(root, 'confirm-selection').disabled, false);
  await root.querySelector('.mi-selection-form').fire('submit'); await flush();
  const post = calls.find(call => call.options.method === 'POST');
  assert.deepEqual(post.options.body, { instagramIds: [profiles[0].instagramId] });
  assert.equal(new URL(window.location.href).searchParams.has('conexao'), false);
  assert.equal(new URL(window.location.href).searchParams.get('conta'), FIRST);
  assert.equal(calls.filter(call => call.path.includes('/dashboard?')).length, 1);
});

test('cancelar a seleção remove o rascunho sem importar contas e volta à central', async t => {
  const { root, calls, window } = fixture(t, { query: '&conexao=' + DRAFT, handle: (path, options) => {
    if (path !== BASE + '/connections/' + DRAFT) return;
    if (options.method === 'DELETE') return { cancelled: true };
    return { id: DRAFT, expiresAt: new Date(Date.now() + 600_000).toISOString(), items: [profiles[0]] };
  } });
  await flush(); await control(root, 'cancel-selection').fire('click'); await flush();
  assert.equal(calls.filter(call => call.options.method === 'DELETE').length, 1);
  assert.equal(calls.some(call => call.options.method === 'POST'), false);
  assert.equal(new URL(window.location.href).searchParams.has('conexao'), false);
  assert.ok(root.querySelector('.mi-accounts'));
});

test('seleção expirada permite reiniciar o login sem oferecer importação de perfis antigos', async t => {
  const { root, calls, window } = fixture(t, { query: '&conexao=' + DRAFT, handle: (path) => {
    if (path === BASE + '/connections/' + DRAFT) throw Object.assign(new Error('expired'), { code: 'INSTAGRAM_SELECTION_EXPIRED', status: 404 });
    if (path === BASE + '/connect') return { authorizationUrl: 'https://www.facebook.com/v27.0/dialog/oauth?state=test' };
  } });
  await flush();
  assert.match(root.textContent, /seleção expirou/);
  assert.equal(root.querySelector('[data-mi="confirm-selection"]'), null);
  await control(root, 'retry-selection').fire('click'); await flush();
  assert.equal(calls.at(-1).path, BASE + '/connect');
  assert.match(window.location.assigned, /^https:\/\/www\.facebook\.com\//);
});

test('autorização que perdeu a validade durante a seleção oferece nova conexão, sem repetir confirmação inútil', async t => {
  const { root } = fixture(t, { query: '&conexao=' + DRAFT, handle: (path, options) => {
    if (path !== BASE + '/connections/' + DRAFT) return;
    if (options.method === 'POST') throw Object.assign(new Error('Reconecte a conta'), { code: 'INSTAGRAM_RECONNECT_REQUIRED', status: 401 });
    return { id: DRAFT, expiresAt: new Date(Date.now() + 600_000).toISOString(), items: [profiles[0]] };
  } });
  await flush();
  assert.match(root.querySelector('.mi-selection-expiry').textContent, /horário de Brasília/);
  await root.querySelector('.mi-selection-form').fire('submit'); await flush();
  assert.equal(root.querySelector('[data-mi="confirm-selection"]'), null);
  assert.equal(control(root, 'retry-selection').textContent, 'Conectar novamente');
  assert.match(root.querySelector('.mi-selection-error').textContent, /autorização mudou/);
});

test('remover a conta aberta retorna à central sem abrir automaticamente outro cliente', async t => {
  const { root, calls, window } = fixture(t, { query: '&conta=' + FIRST, handle: (path, options) => {
    if (path === BASE + '/accounts/' + FIRST && options.method === 'DELETE') return { disconnected: true };
  } });
  await flush(); await control(root, 'disconnect').fire('click');
  const remove = find(root, node => node.tagName === 'BUTTON' && node.textContent === 'Desconectar conta'); assert.ok(remove);
  await remove.fire('click'); await flush();
  assert.equal(new URL(window.location.href).searchParams.has('conta'), false);
  assert.ok(root.querySelector('.mi-accounts'));
  assert.equal(calls.filter(call => call.path.includes('/dashboard?')).length, 1);
});

test('a seleção cancelada durante carregamento ignora a resposta tardia e limpa a sessão visual', async t => {
  let finish;
  const { root, calls } = fixture(t, { query: '&conexao=' + DRAFT, handle: (path, options) => {
    if (path !== BASE + '/connections/' + DRAFT) return;
    if (options.method === 'DELETE') return { cancelled: true };
    return new Promise(resolve => { finish = resolve; });
  } });
  await flush(); await control(root, 'cancel-selection').fire('click'); await flush();
  finish({ id: DRAFT, expiresAt: new Date(Date.now() + 600_000).toISOString(), items: [profiles[0]] }); await flush();
  assert.ok(root.querySelector('.mi-accounts'));
  assert.equal(root.querySelector('.mi-selection'), null);
  assert.equal(calls.find(call => call.path === BASE + '/connections/' + DRAFT).options.signal.aborted, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fetchClientJson, withClientTimeout } from '../web/client-network.js';
import { hydrateClientFeed } from '../web/client-feed-ui.js';

test('a consulta tem limite de tempo mesmo se uma requisição nunca responder', async () => {
  const unresponsive = new Promise(() => {});
  await assert.rejects(withClientTimeout(unresponsive, { timeoutMs: 12 }),
    { status: 504, code: 'CLIENT_REQUEST_TIMEOUT' });
  assert.deepEqual(await withClientTimeout(Promise.resolve({ ready: true }), { timeoutMs: 30 }), { ready: true });
});

test('requisições do portal são abortadas e exibem erro claro, sem perder códigos da API', async () => {
  let aborted = false;
  const fetchImpl = (_path, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      aborted = true;
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    }, { once: true });
  });
  await assert.rejects(fetchClientJson('/v1/client/session', {}, { fetchImpl, timeoutMs: 15 }),
    { status: 504, code: 'CLIENT_REQUEST_TIMEOUT' });
  assert.equal(aborted, true);
  const failing = async () => ({
    ok: false, status: 403, json: async () => ({ error: 'CLIENT_MODULE_FORBIDDEN', message: 'Acesso negado' }),
  });
  await assert.rejects(fetchClientJson('/v1/client/modules/guias', {}, { fetchImpl: failing, timeoutMs: 30 }),
    { status: 403, code: 'CLIENT_MODULE_FORBIDDEN', message: 'Acesso negado' });
  const healthy = async () => ({ ok: true, status: 200, json: async () => ({ items: [] }) });
  assert.deepEqual(await fetchClientJson('/v1/client/stories', {}, { fetchImpl: healthy, timeoutMs: 30 }), { items: [] });
});

function createFakeElement(tag = 'div') {
  return {
    tagName: tag.toUpperCase(), children: [], className: '', textContent: '', hidden: false,
    dataset: {}, attributes: {},
    append(...children) { this.children.push(...children); },
    prepend(...children) { this.children.unshift(...children); },
    replaceChildren(...children) { this.children = [...children]; },
    setAttribute(key, value) { this.attributes[key] = String(value); },
    removeAttribute(key) { delete this.attributes[key]; },
    addEventListener() {},
  };
}

test('boletos aparecem mesmo se guias, documentos e stories estiverem lentos ou falharem', async t => {
  const previousDocument = globalThis.document;
  const elements = new Map();
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, createFakeElement());
      return elements.get(id);
    },
    createElement(tag) { return createFakeElement(tag); },
  };
  t.after(() => { globalThis.document = previousDocument; });
  let finishGuides;
  const guides = new Promise(resolve => { finishGuides = resolve; });
  let finishDocs;
  const docs = new Promise((_resolve, reject) => { finishDocs = reject; });
  const request = path => {
    if (path === 'modules/financeiro') return Promise.resolve({ data: { items: [
      { id: 'f1', title: 'Boleto mensal', status: 'aberto', dueDate: '2026-12-11', amountCents: 15000 },
      { id: 'f2', title: 'Quitado', status: 'pago', dueDate: '2026-12-10', amountCents: 7500 },
    ] } });
    if (path === 'modules/guias') return guides;
    if (path === 'document-requests') return docs;
    if (path === 'stories') return Promise.reject(new Error('Serviço de stories indisponível'));
    throw Error('URL inesperada ' + path);
  };
  const rendering = hydrateClientFeed({
    modules: [{ id: 'financeiro' }, { id: 'guias' }, { id: 'documentos' }],
    clientId: 'company-1', isCurrent: () => true, request,
  });
  await new Promise(resolve => setImmediate(resolve));
  const bills = elements.get('clientUpcomingList');
  assert.equal(bills.attributes['aria-busy'], undefined);
  assert.equal(bills.children.length, 1);
  assert.equal(bills.children[0].className, 'client-activity-item');
  assert.match(bills.children[0].children[1].children[0].textContent, /Boleto mensal/);
  assert.equal(elements.get('clientFeedGuides').attributes['aria-busy'], 'true');
  assert.equal(elements.get('clientFeedRequests').attributes['aria-busy'], 'true');
  assert.equal(elements.get('clientStoriesTrack').children.at(-1).textContent, 'Tentar novamente');

  finishGuides({ data: { items: [] } });
  finishDocs(new Error('Falha de banco'));
  await rendering;
  assert.equal(elements.get('clientFeedGuides').attributes['aria-busy'], undefined);
  assert.equal(elements.get('clientFeedRequests').attributes['aria-busy'], undefined);
  assert.equal(elements.get('clientFeedRequests').children.at(-1).textContent, 'Tentar novamente');
});

test('o carregamento inicial tem fallback, retry e arquivos estáticos servidos separadamente', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const guard = await readFile(new URL('../web/client-boot-guard.js', import.meta.url), 'utf8');
  const portal = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  const adminApp = await readFile(new URL('../web/tech-client.js', import.meta.url), 'utf8');
  assert.match(html, /src="\/client-boot-guard\.js"/);
  assert.match(html, /id="clientBootReload"[^>]+hidden/);
  assert.match(html, /id="clientAdminReload"[^>]+hidden/);
  assert.match(html, /id="clientHomeRefresh"/);
  assert.match(guard, /clientPortalBooted/);
  assert.match(guard, /window\.setTimeout\(recover, 10000\)/);
  assert.match(portal, /document\.documentElement\.dataset\.clientPortalBooted = 'true'/);
  assert.match(portal, /fetchClientJson\('\/v1\/client\/'/);
  assert.match(portal, /fetchClientJson\('\/v1\/platform'/);
  assert.match(adminApp, /withClientTimeout\(request\(url, options\), \{ timeoutMs: 12000 \}\)/);
  assert.match(adminApp, /await lookup\(path\(\)\)/);
  assert.match(adminApp, /'Tentar novamente'/);
});

test('desktop tem layout dedicado, stories maiores, navegação e cards organizados', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/client-desktop.css', import.meta.url), 'utf8');
  assert.match(html, /href="\/client-desktop\.css"/);
  assert.match(html, /class="client-home-personal"/);
  assert.match(html, /class="client-home-eyebrow"/);
  assert.match(css, /@media \(min-width:1100px\)/);
  assert.match(css, /\.client-home-panels \{\s*display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.client-story-cover \{\s*width:84px;height:84px/);
  assert.match(css, /\.client-billing-grid \{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.client-deadline-alert \{\s*top:86px/);
  assert.match(css, /@media \(min-width:901px\) and \(max-width:1290px\)/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)/);
});

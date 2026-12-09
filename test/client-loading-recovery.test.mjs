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


test('a prévia respeita módulos liberados e não confunde página sem pendências com ausência em todo o histórico', async t => {
  const previousDocument = globalThis.document;
  const elements = new Map();
  globalThis.document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id,createFakeElement()); return elements.get(id); },
    createElement: createFakeElement,
  };
  t.after(() => { globalThis.document = previousDocument; });
  const calls=[];
  await hydrateClientFeed({modules:[{id:'financeiro'}],isCurrent:()=>true,clientId:'company-1',request:async path=>{
    calls.push(path);
    if(path==='stories')throw new Error('Indisponível');
    return {data:{items:[{id:'p1',status:'pago'}],page:1,hasMore:true}};
  }});
  assert.deepEqual(calls,['modules/financeiro','stories']);
  assert.equal(elements.get('clientBillsPanel').hidden,false);
  assert.equal(elements.get('clientGuidesPanel').hidden,true);
  assert.equal(elements.get('clientRequestsPanel').hidden,true);
  assert.equal(elements.get('clientHomePanels').dataset.count,'1');
  const empty=elements.get('clientUpcomingList').children[0];
  assert.match(empty.children[1].textContent,/nesta prévia/);
  assert.match(elements.get('clientHomeUpdatedAt').textContent,/Consulta parcial às/);
  assert.equal(elements.get('clientHomeRefresh').disabled,false);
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

test('layout separa navegação do conteúdo e adapta os quadros ao telefone', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const structure = await readFile(new URL('../web/client-desktop.css', import.meta.url), 'utf8');
  const content = await readFile(new URL('../web/client-portal.css', import.meta.url), 'utf8');
  assert.match(html, /href="\/client-desktop\.css"/);
  assert.match(html, /id="clientHomePanels"/);
  assert.match(html, /id="clientHomeUpdatedAt"[^>]+role="status"/);
  assert.match(structure, /minmax\(0,1fr\)/);
  assert.match(structure, /--client-header-height:68px/);
  assert.match(content, /\.client-home-panels\[data-count="1"\]/);
  assert.match(content, /@media \(max-width: 700px\)/);
  assert.match(content, /min-height: 44px; font-size: 16px/);
  assert.match(content, /@media \(prefers-reduced-motion: reduce\)/);
});

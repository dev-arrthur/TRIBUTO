import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const assets = new URL('../src/agent/python/', import.meta.url);
const script = await readFile(new URL('panel.js', assets), 'utf8');
const html = await readFile(new URL('panel.html', assets), 'utf8');
const settled = () => new Promise(resolve => setImmediate(resolve));

async function panelFor(profile, status = {}) {
  const fields = new Map();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
    const events = new Map();
    fields.set(match[1], {
      value: '', hidden: false, required: false, disabled: false, dataset: {},
      addEventListener: (event, handle) => events.set(event, handle),
      dispatch: event => events.get(event)({ preventDefault() {} }),
      setAttribute() {}, removeAttribute() {}, setCustomValidity() {}, reportValidity: () => true,
    });
  }
  const origin = 'https://escritorio.example';
  const localAccess = 'x'.repeat(43);
  const storage = new Map();
  const calls = [];
  const field = id => fields.get(id);
  runInNewContext(script, {
    document: { getElementById: field, addEventListener() {} },
    location: { hash: '#access=' + localAccess, pathname: '/' }, history: { replaceState() {} },
    sessionStorage: { setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    fetch: async (url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer ' + localAccess);
      const data = options.body ? JSON.parse(options.body) : undefined;
      calls.push({ url, data });
      return { ok: true, status: 200, json: async () => url === '/api/state'
        ? { profile, origin, centralStatus: 'online', hasToken: true, centralUrl: 'https://tributo.example', ...status }
        : { message: 'Consulta confirmada.' } };
    },
    URL, URLSearchParams, AbortController, setInterval() {}, setTimeout, clearTimeout,
  });
  await settled();
  return { calls, field, storage, origin };
}

test('o painel distingue a credencial e a situação do ZEN antigo das do Novo ZEN', async () => {
  const { field, calls, storage, origin } = await panelFor('zen_legacy');
  assert.equal(field('profile').textContent, 'Questor ZEN antigo');
  assert.equal(field('centralStatus').textContent, 'Online');
  assert.equal(field('tokenLabel').textContent, 'Token API Questor Zen');
  assert.equal(field('legacyTokenHint').hidden, false);
  assert.equal(field('token').maxLength, 2048);
  assert.equal(field('testConnection').textContent, 'Testar cadastro por CNPJ');
  assert.equal(field('desktopAdvanced').hidden, true);
  assert.equal(field('token').value, '');
  const opaque = 'opaque-example-without-jwt-sections';
  field('token').value = opaque;
  field('testCnpj').value = '11.222.333/0001-81';
  field('testConnection').dispatch('click');
  await settled();
  assert.deepEqual(calls.at(-1), { url: '/api/test', data: { origin, token: opaque, cnpj: '11222333000181' } });
  assert.equal([...storage.values()].includes(opaque), false);
  assert.equal(field('feedback').textContent, 'Consulta confirmada.');
  field('configForm').dispatch('submit');
  await settled();
  assert.equal(calls.at(-2).url, '/api/save');
  assert.equal(field('token').value, '');
  field('origin').value = 'https://ESCRITORIO.example:443/';
  field('origin').dispatch('input');
  assert.equal(field('token').required, false);
  field('origin').value = 'https://outro-escritorio.example';
  field('origin').dispatch('input');
  assert.equal(field('token').required, true);

  const modern = await panelFor('zen');
  assert.equal(modern.field('profile').textContent, 'Novo ZEN');
  assert.equal(modern.field('tokenLabel').textContent, 'Token de acesso (JWT)');
  assert.equal(modern.field('legacyTokenHint').hidden, true);
});

test('o painel local distingue consulta fiscal confirmada, vínculos e pasta dos XMLs do Q-Drive', async () => {
  const status = { version: 'python-1.3', authorizedFiscalJobs: 4, authorizedRegistrationJobs: 0,
    lastFiscalQuery: '2026-05-20T15:00:00Z', lastFiscalQueryStatus: 'success', xmlArchivePath: 'C:\\Agente\\XML-Questor' };
  const { field } = await panelFor('zen_legacy', status);
  assert.match(field('identity').textContent, /python-1\.3/);
  assert.equal(field('fiscalLastMetric').hidden, false);
  assert.equal(field('fiscalResult').textContent, 'Consulta fiscal concluída');
  assert.equal(field('fiscalJobs').textContent, '4 vínculos fiscais · 0 cadastros');
  assert.equal(field('xmlArchivePath').value, status.xmlArchivePath);
  const missing = await panelFor('zen_legacy', {authorizedFiscalJobs: 0});
  assert.equal(missing.field('fiscalJobsHelp').hidden, false);
  assert.equal(missing.field('fiscalResult').hidden, true);
  assert.equal(missing.field('xmlArchive').hidden, true);
  const modern = await panelFor('zen', status);
  assert.equal(modern.field('fiscalLastMetric').hidden, true);
  assert.equal(modern.field('xmlArchive').hidden, true);
});

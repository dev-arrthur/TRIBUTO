import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CLIENT_MODULES } from '../web/client-modules.js';
import { clientFields, grantedClientModules } from '../src/clients/profile-fields.mjs';
import { bottomNavigationModules } from '../web/client-navigation.js';

test('o cliente só possui boletos/cobranças, documentos, guias e dados cadastrais', () => {
  assert.deepEqual(CLIENT_MODULES.map(x => x.id), ['financeiro','documentos','guias','cadastro']);
  assert.ok(CLIENT_MODULES.find(x => x.id === 'financeiro').description.includes('boletos anexados'));
});

test('permissões fiscais antigas não são apresentadas na sessão ou navegação do cliente', () => {
  const client = { modules: ['fiscal','nfse','contabil','societario','financeiro','documentos'] };
  assert.deepEqual(grantedClientModules(client).map(x => x.id), ['financeiro','documentos']);
  assert.deepEqual(bottomNavigationModules(grantedClientModules(client)).primary.map(x => x.id), ['financeiro','documentos']);
  assert.deepEqual(grantedClientModules({ modules: ['fiscal','nfse'] }), []);
  // Preservar a leitura de cadastros legados, sem criar rotas fiscais no portal.
  assert.deepEqual(clientFields({modules:['fiscal','nfse']}, {partial:true}).modules, ['fiscal','nfse']);
});

test('a interface do cliente não renderiza listagens de notas ou serviços fiscais antigos', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url),'utf8');
  const script = await readFile(new URL('../web/client-portal.js', import.meta.url),'utf8');
  const backend = await readFile(new URL('../src/clients/access-routes.mjs', import.meta.url),'utf8');
  assert.doesNotMatch(script, /function noteList|Nota sem número|CLIENT_REGIMES|collectionAvailable/);
  assert.doesNotMatch(backend, /listPortalDocuments|portalDocumentView/);
  assert.match(html, /Boletos a pagar/);
  assert.match(html, /Cobranças em aberto/);
  assert.match(html, /clientHeroDocuments/);
  assert.match(html, /client-mobile-brand/);
  assert.match(html, /maximum-logo\.png/);
  assert.doesNotMatch(html, /notas-nfe|#modulo-fiscal|#modulo-nfse/);
});

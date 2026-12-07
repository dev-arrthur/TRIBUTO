import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../web/', import.meta.url);

test('logo Maximum é centralizada geometricamente no header em desktop e mobile', async () => {
  const html = await readFile(new URL('client-portal.html', root), 'utf8');
  const css = await readFile(new URL('client-portal.css', root), 'utf8');
  assert.match(html, /<a class="client-mobile-brand" href="#inicio"[\s\S]*?maximum-logo\.png/);
  assert.match(css, /\.client-shell \.client-portal-header-content \{ position: relative; \}/);
  assert.match(css, /\.client-shell \.client-mobile-brand \{[\s\S]*?position: absolute; left: 50%; top: 50%;[\s\S]*?transform: translate\(-50%, -50%\)/);
  assert.match(css, /@media \(max-width: 600px\) \{[\s\S]*?\.client-shell \.client-mobile-brand \{ width: clamp\(88px, 26vw, 110px\); \}/);
});

test('perfil solicita clique explícito em Ver dados da empresa antes de consultar', async () => {
  const html = await readFile(new URL('client-portal.html', root), 'utf8');
  const js = await readFile(new URL('client-portal.js', root), 'utf8');
  assert.match(html, /id="clientProfileViewDetails"[\s\S]*?Ver dados da empresa[\s\S]*?id="clientProfileDetails"[^>]*hidden/);
  assert.match(js, /\$\('clientProfileViewDetails'\)\.addEventListener\('click'/);
  assert.match(js, /details\.hidden = !open;/);
  assert.match(js, /if \(open\) void loadProfileDetails\(\)/);
  const profileOpen = js.split("$('clientProfileTrigger').addEventListener('click'")[1].split("$('clientProfileViewDetails').addEventListener('click'")[0];
  assert.doesNotMatch(profileOpen, /loadProfileDetails\(\)/);
  assert.match(js, /clientProfileVersion|profileVersion\+\+/);
});

test('o botão + oferece Falar com a Maximum e abre card secundário com os três canais reais', async () => {
  const html = await readFile(new URL('client-portal.html', root), 'utf8');
  const js = await readFile(new URL('client-portal.js', root), 'utf8');
  const css = await readFile(new URL('client-portal.css', root), 'utf8');
  const icons = await readFile(new URL('icons.css', root), 'utf8');
  assert.match(html, /id="clientQuickTrigger"[^>]*aria-controls="clientQuickMenu clientContactPanel"/);
  assert.match(html, /id="clientQuickContact"[^>]*aria-controls="clientContactPanel"[^>]*aria-expanded="false"/);
  assert.match(html, /id="clientContactPanel"[^>]*hidden/);
  assert.match(html, /id="clientContactEmail"[^>]*href="mailto:maximum@maximumcontabil\.com\.br\?subject=Atendimento%20Maximum"/);
  assert.match(html, /id="clientContactPhone"[^>]*href="https:\/\/wa\.me\/5532988748436"/);
  assert.match(html, /id="clientContactCall"[^>]*href="tel:\+553232125584"/);
  assert.equal((html.match(/class="client-contact-option"/g) || []).length, 3);
  assert.match(icons, /\.bi-telephone::before \{ content: "\\f5c1"; \}/);
  assert.match(js, /\$\('clientQuickContact'\)\.addEventListener\('click'/);
  assert.match(js, /\$\('clientContactBack'\)\.addEventListener\('click'/);
  assert.match(js, /clientContactPanel'\)\.hidden = false/);
  assert.match(js, /clientContactPanel'\)\.hidden = true/);
  assert.match(css, /client-contact-panel/);
  assert.match(css, /@media \(max-width: 350px\)/);
});

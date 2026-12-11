import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, stat } from 'node:fs/promises';

const load = relative => readFile(new URL(relative, import.meta.url), 'utf8');
const icons = () => load('../web/icons.css').then(css => ({
  css,
  entries: [...css.matchAll(/\.bi-([a-z0-9-]+)::before\s*\{\s*content:\s*"\\([a-f0-9]+)";\s*\}/g)],
}));

test('ícones Bootstrap disponíveis no CRM têm mapeamento e fonte local', async () => {
  const { css, entries } = await icons();
  const mapped = new Map(entries.map(match => [match[1], match[2]]));
  assert.ok(mapped.size >= 2000, 'O CSS deve conter o catálogo completo de ícones, não apenas um subconjunto.');
  for (const name of [
    'grid-1x2', 'people', 'tags', 'lightning-charge', 'star-half',
    'plug', 'graph-up-arrow', 'envelope-paper', 'google',
    'check-circle', 'shield-check', 'shield-lock', 'arrow-right',
    'plus-lg', 'three-dots-vertical', 'cursor', 'chat-dots',
    'inbox', 'pencil-square', 'sliders', 'ui-checks', 'bar-chart',
    'person-check', 'calendar3', 'broadcast', 'file-earmark',
  ]) assert.ok(mapped.has(name), 'Ícone ausente: ' + name);
  assert.equal(mapped.get('gift'), 'f3ec', 'A correção não pode mostrar gift-fill no lugar de gift.');
  assert.match(css, /src:\s*url\("\/bootstrap-icons\.woff2"\)/);
  const font = await stat(new URL('../web/bootstrap-icons.woff2', import.meta.url));
  assert.ok(font.size > 50000, 'A fonte de ícones deve existir no próprio servidor, sem CDN.');
});

test('navegação de CRM e editor não usam ícones sem regra CSS', async () => {
  const { entries } = await icons();
  const mapped = new Set(entries.map(match => match[1]));
  const files = [
    '../web/sectors.js', '../web/marketing-crm.js', '../web/marketing-crm-central.js',
    '../web/marketing-crm-journeys.js', '../web/crm-page-builder.js', '../web/chat.js',
    '../web/index.html',
  ];
  for (const file of files) {
    const source = await load(file);
    const names = new Set([
      ...[...source.matchAll(/\bbi-([a-z0-9-]+)/g)].map(m => m[1]),
      ...[...source.matchAll(/\b(?:icon|glyph)\(\s*['"]([a-z0-9-]+)['"]/g)].map(m => m[1]),
      ...[...source.matchAll(/\bicon\s*:\s*['"]([a-z0-9-]+)['"]/g)].map(m => m[1]),
      ...[...source.matchAll(/\bsymbol\s*:\s*['"]([a-z0-9-]+)['"]/g)].map(m => m[1]),
    ]);
    for (const name of names) assert.ok(mapped.has(name), file + ': ícone sem definição: ' + name);
  }
});

test('os três pontos ficam exclusivos no CRM e não criam botão flutuante na Central', async () => {
  const [chat, chatCss, crm, crmCss, staticRouter, index] = await Promise.all([
    load('../web/chat.js'), load('../web/chat.css'), load('../web/marketing-crm.js'),
    load('../web/marketing-crm.css'), load('../src/api/static.mjs'), load('../web/index.html'),
  ]);
  assert.doesNotMatch(chat, /mountTalkQuickMenu|talk-quick-menu|quickMenu/);
  assert.doesNotMatch(chatCss, /\.talk-more-(?:menu|launcher)/);
  assert.doesNotMatch(staticRouter, /talk-quick-menu\.js/);
  assert.match(crm, /data-crm="speedToggle"/);
  assert.match(crm, /bi bi-three-dots-vertical/);
  assert.match(crm, /data-crm="speedList"/);
  assert.match(crmCss, /\.mcrm\s+\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(crmCss, /\.mcrm\[data-crm-active="false"\]\s+\.mcrm-speed-actions/);
  assert.match(index, /href="\/icons\.css"/);
  assert.match(chat, /el\('dialog', 'maximum-chat'\)/);
});

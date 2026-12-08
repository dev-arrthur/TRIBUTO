import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const colors = ['wine', 'plum', 'ocean'];

function ruleBody(stylesheet, selector) {
  // A folha traz regras legadas no início; a última declaração determina a paleta final.
  const start = stylesheet.lastIndexOf(selector + ' {');
  assert.notEqual(start, -1, 'Regra CSS não encontrada: ' + selector);
  const open = stylesheet.indexOf('{', start);
  const close = stylesheet.indexOf('}', open);
  assert.ok(close > open, 'Regra incompleta: ' + selector);
  return stylesheet.slice(open + 1, close);
}
function resolveColor(value, variables, depth = 0) {
  assert.ok(depth < 8, 'Referência circular na paleta de cores');
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) return '#' + (hex[1].length === 3 ? [...hex[1]].map(c => c + c).join('') : hex[1]).toLowerCase();
  const ref = value.match(/^var\((--[\w-]+)(?:,\s*(.+))?\)$/);
  assert.ok(ref, 'Cor CSS inválida: ' + value);
  const declarations = [...variables.matchAll(new RegExp(ref[1] + ':\\s*([^;]+);', 'g'))];
  const resolved = declarations.at(-1)?.[1] || ref[2];
  assert.ok(resolved, 'Token de marca não encontrado: ' + ref[1]);
  return resolveColor(resolved.trim(), variables, depth + 1);
}
const brand = await readFile(new URL('../web/brand.css', import.meta.url), 'utf8');
const lightBrand = ruleBody(brand, ':root');
const darkBrand = lightBrand + ruleBody(brand, ':root[data-client-theme="dark"]');

function varColor(body, name, variables = lightBrand) {
  const m = body.match(new RegExp('--client-nav-' + name + ':\\s*([^;]+);', 'i'));
  assert.ok(m, 'Variável não encontrada: ' + name);
  return resolveColor(m[1].trim(), variables);
}
const tokens = ['panel-from', 'panel-to', 'panel-glow', 'dock-from', 'dock-to', 'border'];

test('cada cor do perfil define fundo próprio para sidebar E dock', async () => {
  const css = await readFile(new URL('../web/client-navbar.css', import.meta.url), 'utf8');
  const palette = {};
  for (const color of colors) {
    const rule = color === 'wine'
      ? ruleBody(css, 'html[data-client-accent="wine"],html:not([data-client-accent])')
      : ruleBody(css, 'html[data-client-accent="' + color + '"]');
    palette[color] = Object.fromEntries(tokens.map(name => [name, varColor(rule, name)]));
    assert.notEqual(palette[color]['panel-from'], palette[color]['dock-from']);
    assert.notEqual(palette[color]['panel-to'], palette[color]['dock-to']);
  }
  for (const name of tokens) {
    assert.equal(new Set(colors.map(color => palette[color][name])).size, 3,
      'Cada cor deve possuir ' + name + ' distinto');
  }
  assert.match(css, /html\[data-client-accent\] \.client-shell \.client-sidebar \{\s*background:\s*radial-gradient\([\s\S]*?--client-nav-panel-glow[\s\S]*?--client-nav-panel-from[\s\S]*?--client-nav-panel-to[\s\S]*?!important;/);
  assert.match(css, /html\[data-client-accent\] \.client-shell \.client-bottom-nav \{\s*background:\s*radial-gradient\([\s\S]*?--client-nav-dock-from[\s\S]*?--client-nav-dock-to[\s\S]*?!important;/);
});

test('as três paletas têm versões independentes para dark mode', async () => {
  const css = await readFile(new URL('../web/client-navbar.css', import.meta.url), 'utf8');
  for (const color of colors) {
    const day = ruleBody(css, color === 'wine'
      ? 'html[data-client-accent="wine"],html:not([data-client-accent])'
      : 'html[data-client-accent="' + color + '"]');
    const night = ruleBody(css, 'html[data-client-theme="dark"][data-client-accent="' + color + '"]');
    for (const token of ['panel-from', 'panel-to', 'dock-from', 'dock-to']) {
      assert.notEqual(varColor(day, token), varColor(night, token, darkBrand),
        'Dark e light não podem usar o mesmo ' + token + ' para ' + color);
    }
  }
  const theme = await readFile(new URL('../web/client-theme.css', import.meta.url), 'utf8');
  assert.match(theme, /html\[data-client-theme="dark"\] \.client-shell \.client-sidebar/);
  assert.match(css, /html\[data-client-accent\] \.client-shell \.client-sidebar/);
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('href="/client-theme.css"') < html.indexOf('href="/client-navbar.css"'),
    'Correções da navbar devem carregar após a folha dark e desktop');
  assert.ok(html.indexOf('href="/client-desktop.css"') < html.indexOf('href="/client-navbar.css"'));
});

test('links ativos, Meu perfil e Mais serviços seguem a cor escolhida', async () => {
  const css = await readFile(new URL('../web/client-navbar.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  assert.match(css, /html\[data-client-accent\] \.client-shell \.client-side-link\.active[\s\S]*?background:linear-gradient\(110deg,var\(--client-nav-accent\),var\(--client-nav-deep\)\)/);
  assert.match(css, /html\[data-client-accent\] \.client-sidebar-account\.active \{\s*background:linear-gradient\(105deg,var\(--client-nav-accent\),var\(--client-nav-deep\)\)/);
  assert.match(css, /html\[data-client-accent\] \.client-bottom-nav \.client-bottom-item\.active::after[\s\S]*?background:var\(--client-nav-accent\)/);
  assert.match(css, /html\[data-client-accent\] \.client-bottom-nav \.client-dock-indicator \{\s*background:linear-gradient\(145deg,#fff,var\(--client-nav-tint\)\)/);
  assert.match(css, /html\[data-client-accent\] \.client-more-link\[aria-current="page"\]/);
  assert.match(js, /\$\('clientMoreLinks'\)\.querySelectorAll\('a'\)/);
  assert.match(js, /link\.setAttribute\('aria-current', 'page'\)/);
  assert.doesNotMatch(css, /client-deadline-alert|client-bill-status/,
    'As cores semânticas de alerta e status não devem ser alteradas pela navbar');
});

test('cor escolhida no perfil é aplicada pela configuração visual sem reload', async () => {
  const js = await readFile(new URL('../web/client-theme.js', import.meta.url), 'utf8');
  const initial = await readFile(new URL('../web/client-theme-init.js', import.meta.url), 'utf8');
  assert.match(js, /root\.dataset\.clientAccent = accent/);
  assert.match(js, /availableStorage\?\.setItem\(CLIENT_ACCENT_STORAGE_KEY, accent\)/);
  assert.match(js, /else if \(event\.key === CLIENT_ACCENT_STORAGE_KEY\) accent = normalizeClientAccent\(event\.newValue\)/);
  assert.match(initial, /document\.documentElement\.dataset\.clientAccent = accent/);
});

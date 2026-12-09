import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const colors = ['wine', 'plum', 'ocean'];
const css = await readFile(new URL('../web/client-navbar.css', import.meta.url), 'utf8');
const brand = await readFile(new URL('../web/brand.css', import.meta.url), 'utf8');

function ruleBody(stylesheet, selector) {
  const rules = [...stylesheet.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const rule = rules.findLast(([, selectors]) => selectors.split(',').some(value => value.trim() === selector));
  assert.ok(rule, 'Regra CSS não encontrada: ' + selector);
  return rule[2];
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
const lightBrand = ruleBody(brand, ':root');
const darkBrand = lightBrand + ruleBody(brand, ':root[data-client-theme="dark"]');

function palette(color, dark = false) {
  const light = ruleBody(css, 'html[data-client-accent="' + color + '"]');
  const override = dark ? ruleBody(css, 'html[data-client-theme="dark"][data-client-accent="' + color + '"]') : '';
  const variables = (dark ? darkBrand : lightBrand) + light + override;
  return name => resolveColor('var(--client-nav-' + name + ')', variables);
}
function luminance(hex) {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}
function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

test('cada preferência mantém superfície própria na sidebar e na barra móvel, em claro e escuro', () => {
  for (const dark of [false, true]) {
    for (const token of ['panel', 'dock', 'border', 'tint']) {
      assert.equal(new Set(colors.map(color => palette(color, dark)(token))).size, colors.length);
    }
  }
  for (const color of colors) {
    for (const token of ['panel', 'dock', 'ink', 'muted']) {
      assert.notEqual(palette(color)(token), palette(color, true)(token));
    }
  }
  assert.equal(palette('wine')('accent'), '#770004');
  assert.match(css, /html\[data-client-theme\] \.client-shell \.client-sidebar \{[^}]*background:var\(--client-nav-panel\)/);
  assert.match(css, /html\[data-client-theme\] \.client-shell \.client-bottom-nav \{[^}]*background:var\(--client-nav-dock\)/);
});

test('texto da navegação tem contraste legível em todas as seis combinações de aparência', () => {
  for (const color of colors) {
    for (const dark of [false, true]) {
      const value = palette(color, dark);
      for (const [foreground, background] of [['ink', 'panel'], ['muted', 'panel'], ['muted', 'dock'], ['active-ink', 'tint']]) {
        const ratio = contrast(value(foreground), value(background));
        assert.ok(ratio >= 4.5, color + (dark ? ' escuro' : ' claro') + ': ' + foreground + '/' + background + ' = ' + ratio.toFixed(2));
      }
      assert.ok(contrast('#ffffff', value('accent')) >= 4.5, color + ': texto do link ativo');
    }
  }
});

test('links ativos, perfil e Mais preservam estado acessível e a cor escolhida', async () => {
  const js = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  assert.match(css, /\.client-side-link\.active \{[^}]*background:var\(--client-nav-accent\)/);
  assert.match(css, /\.client-sidebar-account\.active \{[^}]*background:var\(--client-nav-tint\)/);
  assert.match(css, /\.client-bottom-item\[aria-expanded="true"\] \{background:var\(--client-nav-accent\);color:#fff/);
  assert.match(css, /\.client-more-link\[aria-current="page"\]/);
  assert.match(css, /outline:2px solid var\(--client-nav-focus\)/);
  assert.match(js, /link\.setAttribute\('aria-current', 'page'\)/);
  assert.ok(html.indexOf('href="/client-theme.css"') < html.indexOf('href="/client-navbar.css"'));
  assert.ok(html.indexOf('href="/client-desktop.css"') < html.indexOf('href="/client-navbar.css"'));
  assert.doesNotMatch(css, /client-deadline-alert|client-bill-status/,
    'As cores semânticas de alerta e status permanecem independentes da navegação');
});

test('cor escolhida no perfil é aplicada pela configuração visual sem reload', async () => {
  const js = await readFile(new URL('../web/client-theme.js', import.meta.url), 'utf8');
  const initial = await readFile(new URL('../web/client-theme-init.js', import.meta.url), 'utf8');
  assert.match(js, /root\.dataset\.clientAccent = accent/);
  assert.match(js, /availableStorage\?\.setItem\(CLIENT_ACCENT_STORAGE_KEY, accent\)/);
  assert.match(js, /else if \(event\.key === CLIENT_ACCENT_STORAGE_KEY\) accent = normalizeClientAccent\(event\.newValue\)/);
  assert.match(initial, /document\.documentElement\.dataset\.clientAccent = accent/);
});

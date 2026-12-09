import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bottomNavigationModules, clientNavigationLabel, clientProfileInitials, dockIndicatorGeometry } from '../web/client-navigation.js';
import { clientSessionHeaders } from '../web/client-session-context.js';

const modules = ['cadastro', 'fiscal', 'guias', 'financeiro', 'documentos', 'nfse', 'societario']
  .map(id => ({ id, label: id, icon: 'file-earmark' }));

test('barra móvel mantém os três serviços principais visíveis e outros serviços em Mais', () => {
  const { primary, other } = bottomNavigationModules(modules);
  assert.deepEqual(primary.map(item => item.id), ['financeiro', 'documentos', 'guias']);
  assert.deepEqual(other.map(item => item.id), ['cadastro']);
  assert.deepEqual(bottomNavigationModules([{ id: 'cadastro' }]), { primary: [{ id: 'cadastro' }], other: [] });
  assert.deepEqual(bottomNavigationModules([]), { primary: [], other: [] });
  const duplicated = bottomNavigationModules([{ id: 'guias' }, { id: 'guias' }, { id: 'fiscal' }]);
  assert.deepEqual(duplicated.primary.map(item => item.id), ['guias']);
  const three = bottomNavigationModules([{id:'guias'}, {id:'documentos'}, {id:'cadastro'}]);
  assert.deepEqual(three.primary.map(item => item.id), ['documentos','guias','cadastro']);
  assert.deepEqual(three.other, []);
  assert.ok(primary.length + 1 + Number(other.length > 0) <= 5);
});

test('subconjuntos de permissões nunca incluem serviços não liberados e cabem em cinco posições', () => {
  const ids = ['financeiro', 'documentos', 'guias', 'cadastro'];
  for (let mask = 0; mask < 16; mask++) {
    const allowed = ids.filter((_, index) => mask & (1 << index));
    const supplied = [...allowed].reverse().map(id => ({ id }));
    const { primary, other } = bottomNavigationModules([...supplied, null, { id: 'fiscal' }, ...supplied]);
    assert.deepEqual([...primary, ...other].map(item => item.id).sort(), [...allowed].sort());
    assert.ok(primary.length + 1 + Number(other.length > 0) <= 5);
    for (const id of ['financeiro', 'documentos', 'guias'].filter(id => allowed.includes(id))) {
      assert.ok(primary.some(item => item.id === id));
    }
  }
  assert.deepEqual(bottomNavigationModules(null), { primary: [], other: [] });
});

test('rótulos curtos da navegação preservam o nome completo nos demais contextos', () => {
  assert.equal(clientNavigationLabel('financeiro', 'Boletos e cobranças'), 'Boletos');
  assert.equal(clientNavigationLabel('documentos', 'Documentos'), 'Docs');
  assert.equal(clientNavigationLabel('guias', 'Guias e impostos'), 'Guias');
  assert.equal(clientNavigationLabel('cadastro', 'Minha empresa'), 'Empresa');
  assert.equal(clientNavigationLabel('futuro', 'Serviço novo'), 'Serviço novo');
});

test('foto possui iniciais consistentes quando a empresa não enviou imagem', () => {
  assert.equal(clientProfileInitials('Máximo Comércio Ltda'), 'MC');
  assert.equal(clientProfileInitials('Empresa'), 'EM');
  assert.equal(clientProfileInitials('  '), 'MC');
  assert.equal(clientProfileInitials('MERCADO DAS ROSAS LTDA'), 'MR');
});

test('página integra foto à direita, menu de conta e navbar inferior responsiva', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/client-navbar.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  assert.match(html, /id="clientProfileTrigger"[\s\S]*id="clientProfilePhoto"/);
  assert.match(html, /id="clientPhotoFile"/);
  assert.match(html, /id="clientBottomNav"/);
  assert.match(html, /id="clientBottomModuleLinks"/);
  assert.match(html, /id="clientMoreDialog"/);
  assert.match(js, /bottomNavigationModules\(modules\)/);
  assert.match(js, /clientMoreModules'\)\.classList\.toggle\('active'/);
  assert.deepEqual(clientSessionHeaders({ assistMode:true }), { 'x-client-assist':'1' });
  assert.match(css, /@media \(max-width:900px\)/);
  assert.match(css, /\.client-bottom-nav\s*\{[\s\S]*?position:fixed/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /transform:translateX\(-50%\)/);
  assert.match(css, /\.client-bottom-item\[aria-expanded="true"\] \{background:var\(--client-nav-accent\);color:#fff/);
  assert.match(css, /\.client-bottom-item>span\s*\{[^}]*position:static[^}]*clip-path:none/);
  assert.match(html, /id="clientBottomHome"[^>]+aria-label="Início"/);
  assert.match(html, /id="clientMoreModules"[^>]+aria-label="Mais serviços"/);
  assert.match(js, /link\.setAttribute\('aria-label', label\)/);
  assert.match(js, /clientMoreModules'\)\.setAttribute\('aria-pressed'/);
});


test('indicador móvel é centralizado em itens mesmo com mudanças de largura e posição', () => {
  const dock = { left: 20, top: 400 };
  const first = dockIndicatorGeometry(dock, { left: 35, top: 410, width: 86, height: 60 });
  assert.deepEqual(first, { x: 29, y: 11 });
  const second = dockIndicatorGeometry(dock, { left: 296, top: 410, width: 86, height: 60 });
  assert.deepEqual(second, { x: 290, y: 11 });
  const resized = dockIndicatorGeometry({ left: 10, top: 500 }, { left: 220, top: 509, width: 64, height: 56 }, 54);
  assert.deepEqual(resized, { x: 215, y: 10 });
  assert.equal(dockIndicatorGeometry(dock, { left: 50, top: 410, width: 0, height: 60 }), null);
  assert.equal(dockIndicatorGeometry(dock, { left: 50, top: 410, width: NaN, height: 60 }), null);
});

test('barra inferior discreta preserva rótulos, seleção e foco sem a antiga bolha animada', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/client-navbar.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  assert.match(html, /id="clientDockIndicator" class="client-dock-indicator" aria-hidden="true"/);
  assert.match(css, /\.client-dock-indicator,\.client-bottom-nav \.client-dock-ripple \{display:none;\}/);
  assert.match(css, /\.client-bottom-item \{[^}]*min-height:56px/);
  assert.match(css, /\.client-bottom-item:focus-visible \{outline:2px solid/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /@media\(forced-colors:active\)/);
  assert.match(js, /link\.setAttribute\('aria-current', 'page'\)/);
  assert.match(js, /link\.setAttribute\('aria-label', label\)/);
});

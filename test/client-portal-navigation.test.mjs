import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bottomNavigationModules, clientProfileInitials } from '../web/client-navigation.js';

const modules = ['cadastro', 'fiscal', 'guias', 'financeiro', 'documentos', 'nfse', 'societario']
  .map(id => ({ id, label: id, icon: 'file-earmark' }));

test('dock flutuante mantém quatro ícones com Início, boletos, documentos e Mais', () => {
  const { primary, other } = bottomNavigationModules(modules);
  assert.deepEqual(primary.map(item => item.id), ['financeiro', 'documentos']);
  assert.deepEqual(other.map(item => item.id), ['guias', 'cadastro']);
  assert.deepEqual(bottomNavigationModules([{ id: 'cadastro' }]), { primary: [{ id: 'cadastro' }], other: [] });
  assert.deepEqual(bottomNavigationModules([]), { primary: [], other: [] });
  const duplicated = bottomNavigationModules([{ id: 'guias' }, { id: 'guias' }, { id: 'fiscal' }]);
  assert.deepEqual(duplicated.primary.map(item => item.id), ['guias']);
  const three = bottomNavigationModules([{id:'guias'}, {id:'documentos'}, {id:'cadastro'}]);
  assert.deepEqual(three.primary.map(item => item.id), ['documentos','guias','cadastro']);
  assert.deepEqual(three.other, []);
  assert.ok(primary.length + 1 + Number(other.length > 0) <= 4);
});

test('foto possui iniciais consistentes quando a empresa não enviou imagem', () => {
  assert.equal(clientProfileInitials('Máximo Comércio Ltda'), 'MC');
  assert.equal(clientProfileInitials('Empresa'), 'EM');
  assert.equal(clientProfileInitials('  '), 'MC');
  assert.equal(clientProfileInitials('MERCADO DAS ROSAS LTDA'), 'MR');
});

test('página integra foto à direita, menu de conta e navbar inferior responsiva', async () => {
  const html = await readFile(new URL('../web/client-portal.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/client-portal.css', import.meta.url), 'utf8');
  const js = await readFile(new URL('../web/client-portal.js', import.meta.url), 'utf8');
  assert.match(html, /id="clientProfileTrigger"[\s\S]*id="clientProfilePhoto"/);
  assert.match(html, /id="clientPhotoFile"/);
  assert.match(html, /id="clientBottomNav"/);
  assert.match(html, /id="clientBottomModuleLinks"/);
  assert.match(html, /id="clientMoreDialog"/);
  assert.match(js, /bottomNavigationModules\(modules\)/);
  assert.match(js, /clientMoreModules'\)\.classList\.toggle\('active'/);
  assert.match(js, /'x-client-assist': '1'/);
  assert.match(css, /@media\(max-width: 900px\)/);
  assert.match(css, /\.client-bottom-nav\s*\{[\s\S]*?position: fixed/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /transform: translateX\(-50%\)/);
  assert.match(css, /\.client-bottom-item\.active::after/);
  assert.match(css, /background: #c4d77d/);
  assert.match(css, /\.client-bottom-item > span\s*\{[\s\S]*clip-path: inset\(50%\)/);
  assert.match(html, /id="clientBottomHome"[^>]+aria-label="Início"/);
  assert.match(html, /id="clientMoreModules"[^>]+aria-label="Mais serviços"/);
  assert.match(js, /link\.setAttribute\('aria-label', label\)/);
  assert.match(js, /clientMoreModules'\)\.setAttribute\('aria-pressed'/);
});

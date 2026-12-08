import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';

test('todos os imports diretos do app principal são arquivos públicos autorizados pela API', async () => {
  const app = await readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  const staticRoutes = await readFile(new URL('../src/api/static.mjs', import.meta.url), 'utf8');
  const imports = [...app.matchAll(/\bfrom\s+['"]\.\/([^'"]+\.js)['"]/g)].map(x => x[1]);
  assert.ok(imports.length > 20, 'A verificação deve cobrir a árvore real de módulos da Central');
  assert.ok(imports.includes('customer-success-clients.js'));
  for (const file of imports) {
    await access(new URL('../web/' + file, import.meta.url));
    assert.ok(staticRoutes.includes("['/" + file + "'"),
      'O import "' + file + '" não será entregue pelo servidor estático e impedirá o app de carregar.');
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('CRM registra os elementos de interface consumidos na renderização', async () => {
  const source = await readFile(new URL('../web/marketing-crm.js', import.meta.url), 'utf8');
  const bindings = new Set([...source.matchAll(/data-crm="([a-zA-Z0-9]+)"/g)].map(match => match[1]));
  const references = new Set([...source.matchAll(/\bui\.([a-zA-Z0-9]+)/g)].map(match => match[1]));
  const missing = [...references].filter(name => !bindings.has(name));
  assert.deepEqual(missing, [], 'A renderização não pode acessar componentes ausentes no HTML do CRM.');
  assert.ok(bindings.has('provider'), 'A área de configuração do provedor deve estar registrada para o dashboard.');
  assert.ok(source.includes("const isCentralView"), 'Os novos painéis devem manter o controle de visibilidade.');
});

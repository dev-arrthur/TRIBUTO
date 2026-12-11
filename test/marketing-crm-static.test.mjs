import assert from 'node:assert/strict';
import test from 'node:test';
import { serveStatic } from '../src/api/static.mjs';

function response() {
  return {
    status: null, headers: null, body: null,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; },
  };
}

test('servidor publica os módulos JavaScript importados pelo CRM', async () => {
  for (const path of ['/app.js', '/marketing-crm.js', '/marketing-crm-central.js', '/marketing-crm-journeys.js']) {
    const res = response();
    const handled = await serveStatic({ method: 'GET' }, res, path);
    assert.equal(handled, true, path + ' precisa constar das rotas públicas.');
    assert.equal(res.status, 200, path + ' deve estar acessível para os imports do navegador.');
    assert.match(res.headers['content-type'], /javascript/, 'módulo precisa ser entregue com MIME JavaScript.');
    assert.ok(res.body?.length > 0, path + ' deve conter código.');
  }
});

test('servidor mantém os recursos internos protegidos', async () => {
  for (const path of ['/src/api/main.mjs', '/.env.example', '/docs/HOSTINGER.md']) {
    const res = response();
    const handled = await serveStatic({ method: 'GET' }, res, path);
    assert.equal(handled, false, 'Rotas internas não podem ser servidas: ' + path);
    assert.equal(res.status, null);
  }
});

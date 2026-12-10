import { SHOP_CATALOG } from '../src/maxhub/shop-catalog.mjs';
import { BADGE_CATALOG } from '../src/maxhub/badges.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../src/api/http.mjs';
import { sha256 } from '../src/api/validation.mjs';
import { fiscalPanels, fiscalCompanyUrl } from '../web/fiscal-navigation.js';

test('servidor entrega painel e API na mesma origem com headers de proteção', async () => {
  const server = createApiServer({
    store: {},
    agents: [{ id: 'test', tokenSha256: sha256('a'.repeat(64)), companies: [], sources: [] }],
    jobs: []
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await fetch(origin);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    assert.match(html.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(await html.text(), /<title>Central Maximum \| Maximum Contábil<\/title>/);
    for (const path of ['/home', '/chamados', '/chamados/', '/maxhub', '/maxhub/', '/loja-maximum', '/loja-maximum/', '/painel', '/setor/dp', '/setor/rh', '/setor/tecnologia', '/setor/marketing',
      '/setor/societario', '/setor/contabil', '/setor/fiscal', '/setor/diretoria',
      '/clube', '/clube/check-in', '/clube/beneficios', '/clube/vantagens', '/clube/parceiros', '/clube/parceiros/']) {
      const dashboard = await fetch(`${origin}${path}`);
      assert.equal(dashboard.status, 200);
      assert.match(await dashboard.text(), /id="appView"/);
    }
    const portal = await fetch(origin + '/cliente');
    assert.equal(portal.status, 200);
    assert.match(portal.headers.get('content-security-policy'), /img-src 'self' data: blob:/);
    const sectorHead = await fetch(`${origin}/setor/tecnologia`, { method: 'HEAD' });
    assert.equal(sectorHead.status, 200);
    assert.match(sectorHead.headers.get('content-type'), /text\/html/);
    assert.equal(await sectorHead.text(), '');
    for (const key of ['11222333000181', '12ABC345000167', 'c694f747-2c95-403c-8c38-109a12d23886']) {
      for (const panel of fiscalPanels) {
        const page = await fetch(origin + fiscalCompanyUrl(key, panel.id));
        assert.equal(page.status, 200, panel.id);
        assert.match(await page.text(), /id="appView"/);
      }
    }
    const fiscalHead = await fetch(origin + fiscalCompanyUrl('11222333000181', 'notas-nfe'), { method: 'HEAD' });
    assert.equal(fiscalHead.status, 200);
    assert.equal(await fiscalHead.text(), '');
    for (const path of ['/setor/fiscal/empresas/11222333000181/inexistente',
      '/setor/fiscal/empresas/11222333000181/fiscal-obrigacoes',
      '/setor/fiscal/empresas/11222333000181/notas-nfe/extra', '/setor/fiscal/empresas/123/notas-nfe']) {
      assert.equal((await fetch(origin + path)).status, 404, path);
    }
    assert.equal((await fetch(`${origin}/setor/inexistente`)).status, 404);
    assert.equal((await fetch(`${origin}/clube/inexistente`)).status, 404);
    for (const asset of ['/brand.css', '/styles.css', '/ui-layout.css', '/app.js', '/resource-permissions.js', '/fiscal-navigation.js', '/fiscal-area.js', '/fiscal-company-workspace.js', '/questor-status.js', '/fiscal-360.js', '/fiscal-360.css', '/gob-file-scan.js', '/gob-file-index.js', '/gob-zip.js', '/gob-fiscal.js', '/gob-fiscal.css', '/sector-tasks.js', '/sectors.js', '/sectors.css', '/technology-agents.js', '/technology-agents.css', '/support-tickets.js', '/support-tickets.css', '/company-consultations.js', '/company-consultations.css',
      '/fiscal-portfolio-transfer.js', '/maxhub.js', '/maxhub.css', '/maxhub-social.js', '/maxhub-social.css',
      '/maximum-shop.js', '/maximum-shop.css', '/maximum-header.css', '/client-portal.js', '/client-theme.js', '/client-theme-init.js', '/client-navbar.js', '/client-network.js', '/client-boot-guard.js', '/client-dashboard.js', '/client-due-alert.js', '/marketing-stories.js', '/marketing-stories.css', '/client-feed.js', '/client-feed-ui.js', '/client-stories.js', '/client-billing.js', '/client-document-requests.js', '/client-notifications.js', '/client-navigation.js', '/client-assist.js', '/client-portal.css', '/client-desktop.css', '/client-theme.css', '/client-navbar.css',
      '/maxhub-meetings.css', '/maxhub-meetings.js',
      '/maxhub-objectives.css', '/maxhub-objectives.js',
      '/maxhub-assessments.css', '/maxhub-assessments.js',
      '/maxhub-rh-insights.css', '/maxhub-rh-insights.js',
      '/maxhub-navigation.js', '/company-groups.js', '/company-import.js',
      '/marketing-calendar.js', '/marketing-calendar-model.js', '/marketing-calendar.css', '/marketing-countdown.js', '/marketing-countdown.css',
      '/maxhub-people.js', '/maxhub-people.css', '/club-routes.js', '/club-check-in.js', '/club-check-in.css', '/club-rh-mood.js', '/club-rh-mood.css']) {
      assert.equal((await fetch(`${origin}${asset}`)).status, 200);
    }
    for (const [asset, mime] of [['/maximum-logo.png', 'image/png'], ['/maximum-carreiras.webp', 'image/webp'],
      ['/poppins-regular.woff2', 'font/woff2'], ['/poppins-semibold.woff2', 'font/woff2'], ['/poppins-bold.woff2', 'font/woff2']]) {
      const result = await fetch(`${origin}${asset}`);
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('content-type'), mime);
    }
    for (const [path, mime] of [['html', 'text/html'], ['css', 'text/css']]) {
      const guide = await fetch(origin + '/guia-agentes-questor.' + path);
      assert.equal(guide.status, 200);
      assert.equal(guide.headers.get('content-type'), mime + '; charset=utf-8');
    }
    assert.equal((await fetch(`${origin}/healthz`)).status, 200);
    for (const { imageUrl } of BADGE_CATALOG.filter(badge => badge.imageUrl)) {
      const result = await fetch(origin + imageUrl);
      assert.equal(result.status, 200, imageUrl);
      assert.equal(result.headers.get('content-type'), 'image/webp');
      assert.equal(Buffer.from(await result.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    }
    for (const { id } of SHOP_CATALOG) {
      const result = await fetch(`${origin}/assets/maximum-shop/${id}.png`);
      assert.equal(result.status, 200, id);
      assert.equal(result.headers.get('content-type'), 'image/png');
      const data = new Uint8Array(await result.arrayBuffer());
      assert.deepEqual([...data.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    }
    const clubPage = await fetch(`${origin}/clube/vantagens`);
    assert.match(clubPage.headers.get('content-security-policy'), /frame-src (?:'self' )?https:\/\/www.google.com;/);
    assert.equal((await fetch(`${origin}/.env.example`)).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

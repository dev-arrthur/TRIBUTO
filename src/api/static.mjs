import { SHOP_CATALOG } from '../maxhub/shop-catalog.mjs';
import { BADGE_CATALOG } from '../maxhub/badges.mjs';
import { readFile } from 'node:fs/promises';
import { MODULES } from '../platform/policy.mjs';
import { clubPageFromPath } from '../../web/club-routes.js';
import { fiscalCompanyRoute } from '../../web/fiscal-navigation.js';

const ALLOWED = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/bio', ['bio.html','text/html; charset=utf-8']],
  ['/bio.js', ['bio.js','text/javascript; charset=utf-8']],
  ['/home', ['index.html', 'text/html; charset=utf-8']],
  ['/maxhub', ['index.html', 'text/html; charset=utf-8']],
  ['/maxhub/', ['index.html', 'text/html; charset=utf-8']],
  ['/loja-maximum', ['index.html', 'text/html; charset=utf-8']],
  ['/loja-maximum/', ['index.html', 'text/html; charset=utf-8']],
  ['/maximum-shop.js', ['maximum-shop.js', 'text/javascript; charset=utf-8']],
  ['/maximum-shop.css', ['maximum-shop.css', 'text/css; charset=utf-8']],
  ['/maximum-header.css', ['maximum-header.css', 'text/css; charset=utf-8']],
  ...SHOP_CATALOG.map(({ id }) => [`/assets/maximum-shop/${id}.png`, [`assets/maximum-shop/${id}.png`, 'image/png']]),
  ...BADGE_CATALOG.filter(badge => badge.imageUrl).map(({ imageUrl }) => {
    const [path] = imageUrl.split('?');
    return [path, [path.slice(1), 'image/webp']];
  }),
  ['/clube/check-in', ['index.html', 'text/html; charset=utf-8']],
  ['/clube/check-in/', ['index.html', 'text/html; charset=utf-8']],
  ['/painel', ['index.html', 'text/html; charset=utf-8']],
  ['/cliente', ['client-portal.html', 'text/html; charset=utf-8']],
  ['/cliente/', ['client-portal.html', 'text/html; charset=utf-8']],
  ['/client-portal.js', ['client-portal.js', 'text/javascript; charset=utf-8']],
  ['/client-dashboard.js', ['client-dashboard.js', 'text/javascript; charset=utf-8']],
  ['/client-notifications.js', ['client-notifications.js', 'text/javascript; charset=utf-8']],
  ['/client-navigation.js', ['client-navigation.js', 'text/javascript; charset=utf-8']],
  ['/client-assist.js', ['client-assist.js', 'text/javascript; charset=utf-8']],
  ['/client-portal.css', ['client-portal.css', 'text/css; charset=utf-8']],
  ['/chamados', ['index.html', 'text/html; charset=utf-8']],
  ['/chamados/', ['index.html', 'text/html; charset=utf-8']],
  ['/support-tickets.js', ['support-tickets.js', 'text/javascript; charset=utf-8']],
  ['/support-tickets.css', ['support-tickets.css', 'text/css; charset=utf-8']],
  ['/technology-agents.js', ['technology-agents.js', 'text/javascript; charset=utf-8']],
  ['/guia-agentes-questor.html', ['guia-agentes-questor.html', 'text/html; charset=utf-8']],
  ['/guia-agentes-questor.css', ['guia-agentes-questor.css', 'text/css; charset=utf-8']],
  ['/technology-agents.css', ['technology-agents.css', 'text/css; charset=utf-8']],
  ['/tech-client.js', ['tech-client.js', 'text/javascript; charset=utf-8']],
  ['/client-registration.js', ['client-registration.js', 'text/javascript; charset=utf-8']],
  ['/client-modules.js', ['client-modules.js', 'text/javascript; charset=utf-8']],
  ['/company-consultations.js', ['company-consultations.js', 'text/javascript; charset=utf-8']],
  ['/company-consultations.css', ['company-consultations.css', 'text/css; charset=utf-8']],
  ['/resource-permissions.js', ['resource-permissions.js', 'text/javascript; charset=utf-8']],
  ['/client-wizard.js', ['client-wizard.js', 'text/javascript; charset=utf-8']],
  ['/client-wizard.css', ['client-wizard.css', 'text/css; charset=utf-8']],
  ['/dossie', ['dossier-public.html', 'text/html; charset=utf-8']],
  ['/dossie/', ['dossier-public.html', 'text/html; charset=utf-8']],
  ['/dossier-form.js', ['dossier-form.js', 'text/javascript; charset=utf-8']],
  ['/dossier.js', ['dossier.js', 'text/javascript; charset=utf-8']],
  ['/dossier.css', ['dossier.css', 'text/css; charset=utf-8']],
  ['/dossier-public.js', ['dossier-public.js', 'text/javascript; charset=utf-8']],
  ['/smtp-notifications.js', ['smtp-notifications.js', 'text/javascript; charset=utf-8']],
  ['/smtp-notifications.css', ['smtp-notifications.css', 'text/css; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ...MODULES.map(({ id }) => [`/setor/${id}`, ['index.html', 'text/html; charset=utf-8']]),
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/customer-success.js', ['customer-success.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/user-wizard.js', ['user-wizard.js', 'text/javascript; charset=utf-8']],
  ['/user-badges.js', ['user-badges.js', 'text/javascript; charset=utf-8']],
  ['/user-wizard.css', ['user-wizard.css', 'text/css; charset=utf-8']],
  ['/marketing-task-detail.js', ['marketing-task-detail.js', 'text/javascript; charset=utf-8']],
  ['/marketing-task-people.css', ['marketing-task-people.css', 'text/css; charset=utf-8']],
  ['/marketing-task-detail.css', ['marketing-task-detail.css', 'text/css; charset=utf-8']],
  ['/sector-tasks.js', ['sector-tasks.js', 'text/javascript; charset=utf-8']],
  ['/marketing-tasks.js', ['marketing-tasks.js', 'text/javascript; charset=utf-8']],
  ['/marketing-tasks-collaboration.js', ['marketing-tasks-collaboration.js', 'text/javascript; charset=utf-8']],
  ['/marketing-tasks-agenda.js', ['marketing-tasks-agenda.js', 'text/javascript; charset=utf-8']],
  ['/marketing-tasks.css', ['marketing-tasks.css', 'text/css; charset=utf-8']],
  ['/marketing-metrics.js', ['marketing-metrics.js', 'text/javascript; charset=utf-8']],
  ['/marketing-metrics.css', ['marketing-metrics.css', 'text/css; charset=utf-8']],
  ['/marketing-crm.js', ['marketing-crm.js', 'text/javascript; charset=utf-8']],
  ['/marketing-crm.css', ['marketing-crm.css', 'text/css; charset=utf-8']],
  ['/crm-page-builder.js', ['crm-page-builder.js', 'text/javascript; charset=utf-8']],
  ['/crm-page-builder.css', ['crm-page-builder.css', 'text/css; charset=utf-8']],
  ['/crm-page-tracking.js', ['crm-page-tracking.js', 'text/javascript; charset=utf-8']],
  ['/marketing.css', ['marketing.css', 'text/css; charset=utf-8']],
  ['/club.js', ['club.js', 'text/javascript; charset=utf-8']],
  ['/club-routes.js', ['club-routes.js', 'text/javascript; charset=utf-8']],
  ['/club.css', ['club.css', 'text/css; charset=utf-8']],
  ['/club-check-in.js', ['club-check-in.js', 'text/javascript; charset=utf-8']],
  ['/club-check-in.css', ['club-check-in.css', 'text/css; charset=utf-8']],
  ['/club-rh-mood.js', ['club-rh-mood.js', 'text/javascript; charset=utf-8']],
  ['/club-rh-mood.css', ['club-rh-mood.css', 'text/css; charset=utf-8']],
  ['/people.js', ['people.js', 'text/javascript; charset=utf-8']],
  ['/people.css', ['people.css', 'text/css; charset=utf-8']],
  ['/maxhub.js', ['maxhub.js', 'text/javascript; charset=utf-8']],
  ['/maxhub.css', ['maxhub.css', 'text/css; charset=utf-8']],
  ['/maxhub-social.js', ['maxhub-social.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-social.css', ['maxhub-social.css', 'text/css; charset=utf-8']],
  ['/maxhub-meetings.css', ['maxhub-meetings.css', 'text/css; charset=utf-8']],
  ['/maxhub-meetings.js', ['maxhub-meetings.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-objectives.css', ['maxhub-objectives.css', 'text/css; charset=utf-8']],
  ['/maxhub-objectives.js', ['maxhub-objectives.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-assessments.css', ['maxhub-assessments.css', 'text/css; charset=utf-8']],
  ['/maxhub-assessments.js', ['maxhub-assessments.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-rh-insights.css', ['maxhub-rh-insights.css', 'text/css; charset=utf-8']],
  ['/maxhub-rh-insights.js', ['maxhub-rh-insights.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-navigation.js', ['maxhub-navigation.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-profile.js', ['maxhub-profile.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-profile.css', ['maxhub-profile.css', 'text/css; charset=utf-8']],
  ['/maxhub-people.js', ['maxhub-people.js', 'text/javascript; charset=utf-8']],
  ['/maxhub-people.css', ['maxhub-people.css', 'text/css; charset=utf-8']],
  ['/feedback-analytics.js', ['feedback-analytics.js', 'text/javascript; charset=utf-8']],
  ['/feedback-analytics.css', ['feedback-analytics.css', 'text/css; charset=utf-8']],
  ['/person-name.js', ['person-name.js', 'text/javascript; charset=utf-8']],
  ['/portal.js', ['portal.js', 'text/javascript; charset=utf-8']],
  ['/portal.css', ['portal.css', 'text/css; charset=utf-8']],
  ['/company-visibility.js', ['company-visibility.js', 'text/javascript; charset=utf-8']],
  ['/company-fiscal.js', ['company-fiscal.js', 'text/javascript; charset=utf-8']],
  ['/fiscal-dashboard.js', ['fiscal-dashboard.js', 'text/javascript; charset=utf-8']],
  ['/fiscal-navigation.js', ['fiscal-navigation.js', 'text/javascript; charset=utf-8']],
  ['/fiscal-area.js', ['fiscal-area.js', 'text/javascript; charset=utf-8']],
  ['/fiscal-company-workspace.js', ['fiscal-company-workspace.js', 'text/javascript; charset=utf-8']],
  ['/fiscal-portfolio-transfer.js', ['fiscal-portfolio-transfer.js', 'text/javascript; charset=utf-8']],
  ['/questor-status.js', ['questor-status.js', 'text/javascript; charset=utf-8']],
  ['/gob-file-scan.js', ['gob-file-scan.js', 'text/javascript; charset=utf-8']],
  ['/gob-file-index.js', ['gob-file-index.js', 'text/javascript; charset=utf-8']],
  ['/gob-zip.js', ['gob-zip.js', 'text/javascript; charset=utf-8']],
  ['/gob-fiscal.js', ['gob-fiscal.js', 'text/javascript; charset=utf-8']],
  ['/gob-fiscal.css', ['gob-fiscal.css', 'text/css; charset=utf-8']],
  ['/fiscal-360.js', ['fiscal-360.js', 'text/javascript; charset=utf-8']],
  ['/fiscal-360.css', ['fiscal-360.css', 'text/css; charset=utf-8']],
  ['/sectors.js', ['sectors.js', 'text/javascript; charset=utf-8']],
  ['/sectors.css', ['sectors.css', 'text/css; charset=utf-8']],
  ['/sector-whatsapp.js', ['sector-whatsapp.js', 'text/javascript; charset=utf-8']],
  ['/sector-whatsapp.css', ['sector-whatsapp.css', 'text/css; charset=utf-8']],
  ['/virtual-assistant.js', ['virtual-assistant.js', 'text/javascript; charset=utf-8']],
  ['/virtual-assistant.css', ['virtual-assistant.css', 'text/css; charset=utf-8']],
  ['/company-groups.js', ['company-groups.js', 'text/javascript; charset=utf-8']],
  ['/company-import.js', ['company-import.js', 'text/javascript; charset=utf-8']],
  ['/company-directory.js', ['company-directory.js', 'text/javascript; charset=utf-8']],
  ['/chat.js', ['chat.js', 'text/javascript; charset=utf-8']],
  ['/chat.css', ['chat.css', 'text/css; charset=utf-8']],
  ['/icons.css', ['icons.css', 'text/css; charset=utf-8']],
  ['/bootstrap-icons.woff2', ['bootstrap-icons.woff2', 'font/woff2']],
  ['/maximum-logo.png', ['maximum-logo.png', 'image/png']],
  ['/maximum-carreiras.webp', ['maximum-carreiras.webp', 'image/webp']],
  ['/poppins-regular.woff2', ['poppins-regular.woff2', 'font/woff2']],
  ['/poppins-semibold.woff2', ['poppins-semibold.woff2', 'font/woff2']],
  ['/poppins-bold.woff2', ['poppins-bold.woff2', 'font/woff2']]
]);

export async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const asset = ALLOWED.get(clubPageFromPath(pathname) || fiscalCompanyRoute(pathname) ? '/home' : /^\/bio\/[a-f0-9-]{36}$/i.test(pathname) ? '/bio' : pathname);
  if (!asset) return false;
  const file = new URL(`../../web/${asset[0]}`, import.meta.url);
  try {
    const data = await readFile(file);
    const images = pathname === '/setor/marketing' ? "'self' data: https:"
      : asset[0] === 'client-portal.html' ? "'self' data: blob:" : "'self' data:";
    res.writeHead(200, {
      'content-type': asset[1],
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=86400' : 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': asset[0] === 'dossier-public.html' ? 'no-referrer' : 'same-origin',
      'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self'; img-src ${images}; connect-src 'self'; frame-src https://www.google.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('Interface não instalada');
  }
  return true;
}

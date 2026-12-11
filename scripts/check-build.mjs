import { SHOP_CATALOG } from '../src/maxhub/shop-catalog.mjs';
import { BADGE_CATALOG } from '../src/maxhub/badges.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { access, readdir } from 'node:fs/promises';

for (const file of ['../web/index.html', '../web/brand.css', '../web/styles.css', '../web/app.js', '../web/club.js', '../web/club-routes.js', '../web/club.css', '../web/people.js', '../web/people.css',
  '../web/club-check-in.js', '../web/club-check-in.css', '../web/club-rh-mood.js', '../web/club-rh-mood.css',
  '../web/maxhub.js', '../web/maxhub.css', '../web/maxhub-social.js', '../web/maxhub-social.css', '../web/maxhub-people.js', '../web/maxhub-people.css',
  '../web/virtual-assistant.js', '../web/virtual-assistant.css', '../web/company-groups.js', '../web/company-import.js', '../web/company-directory.js', '../web/company-visibility.js', '../web/company-fiscal.js', '../web/fiscal-dashboard.js',
  '../web/fiscal-navigation.js', '../web/fiscal-area.js', '../web/fiscal-company-workspace.js', '../web/fiscal-portfolio-transfer.js', '../web/fiscal-360.js', '../web/fiscal-360.css', '../web/gob-file-scan.js', '../web/gob-file-index.js', '../web/gob-zip.js', '../web/gob-fiscal.js', '../web/gob-fiscal.css', '../web/company-consultations.js', '../web/company-consultations.css', '../web/tech-client.js', '../web/client-registration.js', '../web/resource-permissions.js', '../web/client-wizard.js', '../web/client-wizard.css', '../web/client-portal.html', '../web/client-portal.js', '../web/client-access-invite.js', '../web/client-theme.js', '../web/client-theme-init.js', '../web/client-navbar.js', '../web/client-network.js', '../web/client-boot-guard.js', '../web/client-dashboard.js', '../web/client-feed.js', '../web/client-feed-ui.js', '../web/client-stories.js', '../web/client-due-alert.js', '../web/client-billing.js', '../web/client-document-requests.js', '../web/client-document-compression.js', '../web/client-notifications.js', '../web/client-navigation.js', '../web/client-assist.js', '../web/client-portal.css', '../web/client-desktop.css', '../web/client-theme.css', '../web/client-navbar.css', '../web/client-modules.js',
  '../web/guia-agentes-questor.html', '../web/guia-agentes-questor.css', '../web/technology-agents.js', '../web/technology-agents.css', '../src/agent/python/panel.html', '../src/agent/python/panel.css',
  '../web/support-tickets.js', '../web/support-tickets.css',
  '../web/dossier-form.js', '../web/dossier.js', '../web/dossier.css', '../web/dossier-public.html', '../web/dossier-public.js', '../web/smtp-notifications.js', '../web/smtp-notifications.css',
  '../web/feedback-analytics.js', '../web/feedback-analytics.css',
  '../web/ui-layout.css',
  '../web/maxhub-meetings.css', '../web/maxhub-meetings.js',
  '../web/maxhub-objectives.css', '../web/maxhub-objectives.js',
  '../web/maxhub-assessments.css', '../web/maxhub-assessments.js',
  '../web/maxhub-rh-insights.css', '../web/maxhub-rh-insights.js',
  '../web/maxhub-navigation.js',
  '../web/maxhub-profile.js', '../web/maxhub-profile.css',
  '../web/maximum-shop.js', '../web/maximum-shop.css', '../web/maximum-header.css',
  ...SHOP_CATALOG.map(({ id }) => `../web/assets/maximum-shop/${id}.png`),
  ...BADGE_CATALOG.filter(badge => badge.imageUrl).map(({ imageUrl }) => `../web${imageUrl}`),
  '../web/customer-success-clients.js',
  '../web/sector-tasks.js', '../web/marketing-task-detail.js', '../web/marketing-task-detail.css', '../web/marketing-task-people.css', '../web/marketing-tasks.js', '../web/marketing-tasks-collaboration.js', '../web/marketing-tasks-agenda.js', '../web/marketing-tasks.css', '../web/marketing-metrics.js', '../web/marketing-metrics.css',
  '../web/marketing-crm.js', '../web/talk-quick-menu.js', '../web/marketing-crm-central.js', '../web/marketing-crm-journeys.js', '../web/marketing-stories.js', '../web/marketing-stories.css', '../web/marketing-crm.css', '../web/crm-page-builder.js', '../web/crm-page-builder.css',
  '../web/marketing-publication-time.js', '../web/marketing-calendar-model.js', '../web/marketing-calendar.js', '../web/marketing-calendar.css', '../web/marketing-countdown.js', '../web/marketing-countdown.css',
  '../web/marketing-instagram.js', '../web/marketing-instagram.css',
  '../web/financeiro.js', '../web/financeiro.css', '../web/finance-permissions.js', '../web/client-billing-omie.css', '../web/client-company-menu.js',
  '../web/person-name.js', '../web/user-badges.js', '../web/crm-page-tracking.js', '../web/marketing.css', '../src/api/main.mjs']) {
  await access(new URL(file, import.meta.url));
}
const web = new URL('../web/', import.meta.url);
for (const file of ['client-admin-access.js', 'client-admin-access.css', 'client-admin-tools.js', 'client-admin-tools.css', 'client-session-context.js']) await access(new URL(file, web));
for (const name of await readdir(web)) {
  if (name.endsWith('.js')) execFileSync(process.execPath, ['--check', fileURLToPath(new URL(name, web))], { stdio: 'inherit' });
}
execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../src/agent/python/panel.js', import.meta.url))], { stdio: 'inherit' });
console.log('Painel e API prontos para publicação.');

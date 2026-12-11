import { collectCertificatePage } from '../agent/certificate-page.mjs';
import { AdnCollectionService, startAdnCollection } from '../clients/adn-collection.mjs';
import { createFiscalReader } from '../clients/fiscal-reader.mjs';
import { createGobRouter } from '../integrations/gob-routes.mjs';
import { createGobService } from '../integrations/gob-service.mjs';
import { GobCollectionService, startGobCollection } from '../integrations/gob-collection.mjs';
import { QuestorStore } from '../integrations/questor-store.mjs';
import { createQuestorAgentRouter, createQuestorPlatformRouter } from '../integrations/questor-routes.mjs';
import { createApiServer } from './http.mjs';
import { MySqlStore } from './mysql-store.mjs';
import { PlatformMySqlStore } from '../platform/mysql-store.mjs';
import { createSupportRouter } from '../support/routes.mjs';
import { SupportTicketStore } from '../support/mysql-store.mjs';
import { createPlatformRouter } from '../platform/routes.mjs';
import { ClientBranchStore } from '../clients/branch-store.mjs';
import { readFinanceConfig } from '../finance/config.mjs';
import { createFinanceStore } from '../finance/store.mjs';
import { createFinanceService } from '../finance/service.mjs';
import { createFinanceRouter } from '../finance/routes.mjs';
import { ChatMySqlStore } from '../chat/mysql-store.mjs';
import { createChat } from '../chat/service.mjs';
import { WhatsAppMySqlStore } from '../whatsapp/mysql-store.mjs';
import { createWhatsAppService, readWhatsAppConfig } from '../whatsapp/service.mjs';
import { createBaileysBridge, readBaileysConfig } from '../whatsapp/baileys.mjs';
import { createWhatsAppWorkspace } from '../whatsapp/workspace.mjs';
import { ClubMySqlStore } from '../club/mysql-store.mjs';
import { createClubRouter } from '../club/routes.mjs';
import { MarketingCrmStore } from '../marketing/crm-store.mjs';
import { createMarketingCrmRouter } from '../marketing/crm-routes.mjs';
import { readCrmMailConfig, startCrmDelivery } from '../marketing/delivery.mjs';
import { CrmCentralService } from '../marketing/crm-central.mjs';
import { CrmEmailFeedbackStore } from '../marketing/crm-feedback.mjs';
import { createPublicCrmRouter } from '../marketing/public-crm.mjs';
import { PeopleMySqlStore } from '../people/mysql-store.mjs';
import { AgentPackages } from '../integrations/agent-packages.mjs';
import { AgentMonitorStore, createAgentMonitorRouter } from '../integrations/agent-monitor.mjs';
import { createAgentManagementRouter } from '../integrations/agent-management.mjs';
import { createPeopleRouter } from '../people/routes.mjs';
import { ObjectiveStore, createObjectiveRouter } from '../maxhub/objectives.mjs';
import { MaxHubAssessmentStore, createMaxHubAssessmentRouter } from '../maxhub/assessments.mjs';
import { MaxHubCoreStore } from '../maxhub/core-store.mjs';
import { createMaxHubCoreRouter } from '../maxhub/core-routes.mjs';
import { MaxHubFeedStore } from '../maxhub/feed-store.mjs';
import { createMaxHubFeedRouter } from '../maxhub/feed-routes.mjs';
import { awardMaxcoin } from '../maxhub/points.mjs';
import { ensureMaximumOffice } from '../clients/maximum-office.mjs';
import { ClientWorkspaceStore } from '../clients/workspace-store.mjs';
import { ClientMySqlStore } from '../clients/mysql-store.mjs';
import { ClientCertificateStore } from '../clients/certificates.mjs';
import { ClientAccessStore } from '../clients/access-store.mjs';
import { ClientAvatarStore } from '../clients/avatar-store.mjs';
import { ClientDocumentRequestStore } from '../clients/document-requests-store.mjs';
import { ClientNewsFeed } from '../clients/news-feed.mjs';
import { ClientNewsLikesStore } from '../clients/news-likes-store.mjs';
import { MarketingStoriesStore } from '../marketing/stories-store.mjs';
import { createMarketingStoriesRouter } from '../marketing/stories-routes.mjs';
import { readInstagramConfig } from '../marketing/instagram-config.mjs';
import { createInstagramClient } from '../marketing/instagram-client.mjs';
import { MarketingInstagramStore } from '../marketing/instagram-store.mjs';
import { createInstagramService } from '../marketing/instagram-service.mjs';
import { createMarketingInstagramRouter } from '../marketing/instagram-routes.mjs';
import { ClientAssistanceStore } from '../clients/assistance-store.mjs';
import { ClientAdminSessionStore } from '../clients/admin-session-store.mjs';
import { createClientAccessAdminRouter, createClientPortalRouter } from '../clients/access-routes.mjs';
import { createClientAdminRouter } from '../clients/admin-routes.mjs';
import { createDossierStore } from '../dossiers/store.mjs';
import { createDossierRouter, createPublicDossierRouter } from '../dossiers/routes.mjs';
import { SmtpMySqlStore } from '../notifications/smtp-store.mjs';
import { createSmtpNotificationsRouter, startSmtpDelivery } from '../notifications/smtp-delivery.mjs';

for (const key of ['MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_DATABASE']) {
  if (!process.env[key]) throw new Error(`${key} obrigatória`);
}
const bootstrapTokenSha256 = process.env.BOOTSTRAP_ADMIN_TOKEN_SHA256 || null;
if (bootstrapTokenSha256 && !/^[a-f0-9]{64}$/.test(bootstrapTokenSha256)) throw new Error('BOOTSTRAP_ADMIN_TOKEN_SHA256 deve conter 64 caracteres hex');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida');
const mysqlPort = Number(process.env.MYSQL_PORT || 3306);
if (!Number.isInteger(mysqlPort) || mysqlPort < 1 || mysqlPort > 65535) throw new Error('MYSQL_PORT inválida');
const store = await MySqlStore.connect({
  host: process.env.MYSQL_HOST || '127.0.0.1', port: mysqlPort,
  user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE
});
const platformStore = new PlatformMySqlStore(store.pool);
await platformStore.initialize();
const supportStore = new SupportTicketStore(platformStore);
await supportStore.initialize();
const clients = new ClientMySqlStore(platformStore);
store.clientStore = clients;
const workspaceStore = new ClientWorkspaceStore(platformStore);
const certificates = new ClientCertificateStore(store.pool);
const accessStore = new ClientAccessStore(platformStore);
const avatarStore = new ClientAvatarStore(platformStore);
const documentRequests = new ClientDocumentRequestStore(platformStore);
const clientNewsFeed = new ClientNewsFeed();
const clientNewsLikes = new ClientNewsLikesStore(platformStore);
const marketingStoriesStore = new MarketingStoriesStore(platformStore);
const assistanceStore = new ClientAssistanceStore(platformStore, clients);
const adminSessionStore = new ClientAdminSessionStore(platformStore, clients);
await Promise.all([workspaceStore.initialize(), clients.initialize(), certificates.initialize(), accessStore.initialize(), assistanceStore.initialize(), adminSessionStore.initialize()]);
const branchStore = new ClientBranchStore(platformStore, clients, accessStore);
await branchStore.initialize();
const financeStore = createFinanceStore({ platformStore, clients });
await financeStore.initialize();
const financeService = createFinanceService({ store: financeStore, clients, platformStore, config: readFinanceConfig() });
// Fotos pertencem ao cadastro; a inicialização também migra o vínculo legado com contas.
await avatarStore.initialize();
await documentRequests.initialize();
await clientNewsLikes.initialize();
await marketingStoriesStore.initialize();
const instagramConfig = readInstagramConfig();
const marketingInstagramStore = new MarketingInstagramStore(platformStore);
await marketingInstagramStore.initialize();
const marketingInstagram = createInstagramService({
  store: marketingInstagramStore, config: instagramConfig,
  client: instagramConfig.configured ? createInstagramClient(instagramConfig) : undefined,
});
const agentPackages = new AgentPackages(platformStore);
await agentPackages.initialize();
const agentMonitor = new AgentMonitorStore(platformStore);
await agentMonitor.initialize();
clients.agentMonitor = agentMonitor;
store.centralAdnEnabled = certificates.configured;
const adnCollection = new AdnCollectionService({ platformStore, transport: store, certificates, collectPage: collectCertificatePage });
await adnCollection.initialize();
await ensureMaximumOffice(clients);
const gobService = createGobService();
const gobCollection = new GobCollectionService({ platformStore, clients, service: gobService });
await gobCollection.initialize();
const questor = new QuestorStore({ platformStore, clients });
await questor.initialize();
const secureCookies = process.env.COOKIE_SECURE !== 'false';
const accessAdmin = createClientAccessAdminRouter({ accessStore, clientStore: clients, assistanceStore, adminSessionStore, branchStore, secureCookies });
const clientAdmin = createClientAdminRouter({ clients, certificates, accessStore, accessAdmin, workspaceStore, documentRequests, questor, adnCollection, gobCollection });
const clientPortal = createClientPortalRouter({ accessStore, assistanceStore, adminSessionStore, branchStore, financeService, clientStore: clients, secureCookies, workspaceStore, documentRequests, newsFeed: clientNewsFeed, newsLikesStore: clientNewsLikes, marketingStoriesStore, avatarStore });
const smtpStore = new SmtpMySqlStore(platformStore);
await smtpStore.initialize();
const dossiers = createDossierStore({ platformStore, smtpStore });
await dossiers.initialize();
const smtpNotifications = createSmtpNotificationsRouter(smtpStore);
const dossierRouter = createDossierRouter(dossiers);
const publicDossier = createPublicDossierRouter(dossiers);
if (await platformStore.countUsers() === 0 && !bootstrapTokenSha256) throw new Error('Configure BOOTSTRAP_ADMIN_TOKEN_SHA256 para o primeiro administrador');
const maxhubCore = new MaxHubCoreStore(platformStore);
await maxhubCore.initialize();
const maxhubFeed = new MaxHubFeedStore(platformStore);
await maxhubFeed.initialize();
const clubStore = new ClubMySqlStore(platformStore, { awardMood: awardMaxcoin });
await clubStore.initialize();
const crmMail = readCrmMailConfig();
const crmCentral = new CrmCentralService(platformStore, { envMail: crmMail });
await crmCentral.initialize();
const initialCrmMail = await crmCentral.emailConfig();
const marketingCrmStore = new MarketingCrmStore(platformStore, {
  deliveryConfigured: Boolean(initialCrmMail), analyticsConfigured: Boolean(initialCrmMail?.webhookKey?.length),
});
await marketingCrmStore.initialize();
const crmEmailFeedback = new CrmEmailFeedbackStore(platformStore);
await crmEmailFeedback.initialize();
marketingCrmStore.feedback = crmEmailFeedback;
crmCentral.attachCrmStore(marketingCrmStore);
crmCentral.attachFeedbackStore(crmEmailFeedback);
await crmCentral.refreshFlags();
const peopleStore = new PeopleMySqlStore(platformStore);
await peopleStore.initialize();
const objectives = new ObjectiveStore(platformStore);
await objectives.initialize();
const assessments = new MaxHubAssessmentStore(platformStore);
await assessments.initialize();
const chatStore = new ChatMySqlStore(store.pool);
await chatStore.initialize();
const chat = createChat({ store: platformStore, chatStore, supportStore, clients });
const whatsappConfig = process.env.WHATSAPP_MODE === 'baileys' ? null : readWhatsAppConfig();
const baileysConfig = readBaileysConfig();
const whatsappStore = new WhatsAppMySqlStore(store.pool);
const whatsappWorkspace = createWhatsAppWorkspace({ pool: store.pool, whatsAppStore: whatsappStore, platformStore });
await whatsappStore.initialize();
await whatsappWorkspace.initialize();
const bridge = baileysConfig ? createBaileysBridge({ config: baileysConfig, store: whatsappStore, pool: store.pool }) : null;
if (bridge) await bridge.initialize();
const whatsapp = createWhatsAppService({ config: whatsappConfig, store: whatsappStore, bridge, workspace: whatsappWorkspace });
const platformRouter = createPlatformRouter({ agentPackages, agentManagement: createAgentManagementRouter(platformStore), agentMonitoring: createAgentMonitorRouter(agentMonitor), store: platformStore, chat, whatsapp, club: createClubRouter(clubStore),
  crm: createMarketingCrmRouter(marketingCrmStore, crmCentral), marketingStories: createMarketingStoriesRouter(marketingStoriesStore),
  marketingInstagram: createMarketingInstagramRouter(marketingInstagram),
  finance: createFinanceRouter(financeService),
  people: createPeopleRouter(peopleStore),
  maxhubObjectives: createObjectiveRouter(objectives), maxhubAssessments: createMaxHubAssessmentRouter(assessments),
  maxhubCore: createMaxHubCoreRouter(maxhubCore), maxhubFeed: createMaxHubFeedRouter(maxhubFeed),
  bootstrapTokenSha256, secureCookies, clientAdmin, fiscalReader: createFiscalReader({ clients, certificates, store: platformStore, adnCollection, questor }),
  questor: createQuestorPlatformRouter({ store: questor, clients }),
  gob: createGobRouter({ clients, service: gobService, collection: gobCollection }), dossierRouter, smtpNotifications, support: createSupportRouter(supportStore) });
const server = createApiServer({ agentMonitor, agentPackages, store, consultationStore: clients, agentRegistry: platformStore, platformRouter, whatsapp,
  questorAgent: createQuestorAgentRouter({ store: questor, clientSchedules: documents => clients.collectionSchedules(documents) }),
  publicCrm: createPublicCrmRouter(marketingCrmStore, () => crmCentral.emailConfig()), clientPortal, publicDossier, bioStore:maxhubCore,
  centralAdnCompanies: documents => adnCollection.centralCompanies(documents),
  clientSchedules: documents => clients.collectionSchedules(documents) });
const io = chat.attach(server);
const stopAdnCollection = startAdnCollection(adnCollection);
const stopGobCollection = startGobCollection(gobCollection);
const stopCrmDelivery = startCrmDelivery(marketingCrmStore, () => crmCentral.emailConfig());
const stopSmtpDelivery = startSmtpDelivery(smtpStore);
server.listen(port, host, () => console.log(`TRIBUTO API ouvindo em ${host}:${port}`));
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await Promise.all([stopAdnCollection(), stopGobCollection(), stopCrmDelivery(), stopSmtpDelivery()]);
    await bridge?.close();
    await io.close();
    await store.close();
    process.exit(0);
  } catch (error) {
    console.error('Falha ao encerrar a aplicação', error.code);
    process.exit(1);
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);

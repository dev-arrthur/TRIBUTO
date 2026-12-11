import { resourceAllowed, readResourceGrants, renderResourceGrants } from './resource-permissions.js';
import { AGENT_MANAGE, AGENT_OVERVIEW, mountTechnologyAgents } from './technology-agents.js';
import { destroyChat, initChat, openChat } from './chat.js';
import { mountFiscalDashboard } from './fiscal-dashboard.js';
import { mountSupportTickets } from './support-tickets.js';
import { mountPortal, setChatNotification } from './portal.js';
import { crmSectionFromQuery, mountSectorNavigation } from './sectors.js';
import { latestAdmissionDate, mountCompanyPortfolio, mountUserWizard, showRoleGrantOptions } from './user-wizard.js';
import { mountUserBadges } from './user-badges.js';
import { mountSuccessOverview } from './customer-success.js';
import { mountSuccessClients } from './customer-success-clients.js';
import { mountSectorTasks } from './sector-tasks.js';
import { MARKETING_TASK_STATUSES, mountMarketingTasks } from './marketing-tasks.js';
import { mountWorkAgenda } from './marketing-tasks-agenda.js';
import { mountMarketingMetrics } from './marketing-metrics.js';
import { mountMarketingCrm } from './marketing-crm.js';
import { mountMarketingStories } from './marketing-stories.js';
import { mountMarketingInstagram } from './marketing-instagram.js';
import { mountMarketingCalendar } from './marketing-calendar.js';
import { mountMarketingCountdown } from './marketing-countdown.js';
import { publicationDateParts, publicationToday, validPublicationDate } from './marketing-publication-time.js';
import { mountCrmPageBuilder } from './crm-page-builder.js';
import { mountClub } from './club.js';
import { SHOP_PATH, SHOP_EVENT, mountMaximumShop, mountMaximumPet, maximumAppearance, maximumItem } from './maximum-shop.js';
import { CLUB_PATHS, clubPageFromPath } from './club-routes.js';
import { mountClubRhMood } from './club-rh-mood.js';
import { rhNavigation } from './maxhub-navigation.js';
import { MAXHUB_PATH, isMaxHubPath, legacyMaxHubUrl, mountMaxHub, mountMaxHubWorkspace } from './maxhub.js';

import { profileTrigger, appendPersonName } from './person-name.js';
import { companyRoute as parseCompanyRoute, clientUrl, directoryUrl, renderCompanySidebar, renderConsultations } from './company-consultations.js';
import { fiscalPanel as fiscalNavigationPanel, fiscalCompanyUrl, fiscalCompanyRoute, fiscalCompanyTabUrl } from './fiscal-navigation.js';
import { mountFiscalArea } from './fiscal-area.js';
import { mountGobFiscalPortfolio } from './gob-fiscal.js';
import { mountFiscalCompanyWorkspace } from './fiscal-company-workspace.js';
import { mountClientWizard, renderClientProfile } from './client-wizard.js';
import { companyGroups, fillGroupFilter, matchesCompanyGroup } from './company-groups.js';
import { mountCompanyImport, mountCompanySource } from './company-import.js';
import { mountCompanyDirectory } from './company-directory.js';
import { mountDossierAdmin } from './dossier.js';
import { mountTechClientApp } from './tech-client.js';
import { mountSmtpNotifications } from './smtp-notifications.js';
import { mountClientAdminAccess } from './client-admin-access.js';
import { mountFinanceiro } from './financeiro.js';
import { FINANCE_PERMISSIONS, FINANCE_OPT_INS, financeActionChecked } from './finance-permissions.js';

const API = '/v1/platform';
const DASHBOARD_PATH = '/home';
const SECTOR_PREFIX = '/setor/';
const CLUB_ORIGIN_KEY = 'maximum-club-origin-sector';
const $ = (id) => document.getElementById(id);

const modules = [
  { id: 'dp', label: 'Departamento Pessoal', icon: 'person-badge' },
  { id: 'rh', label: 'Recursos Humanos', icon: 'people' },
  { id: 'tecnologia', label: 'Tecnologia', icon: 'laptop' },
  { id: 'marketing', label: 'Marketing', icon: 'megaphone' },
  { id: 'sucesso-do-cliente', label: 'Sucesso do Cliente', icon: 'person-badge' },
  { id: 'societario', label: 'Societário', icon: 'buildings' },
  { id: 'contabil', label: 'Contábil', icon: 'calculator' },
  { id: 'fiscal', label: 'Fiscal', icon: 'receipt' },
  { id: 'financeiro', label: 'Financeiro', icon: 'wallet2' },
  { id: 'diretoria', label: 'Diretoria', icon: 'briefcase' },
];
const legacyModules = [
  { id: 'gestao', label: 'Gestão' },
];
const allModules = [...modules, ...legacyModules];
const adminViews = new Set(['users', 'agents']);
const internalActivityModules = new Set(['tecnologia', 'sucesso-do-cliente']);
const dossierWorkspaces = {
  'sucesso-do-cliente': { heading: 'customerSuccessHeading', shortcut: 'dossierShortcut', root: 'dossierPanel', label: 'Sucesso do Cliente' },
  diretoria: { heading: 'boardHeading', shortcut: 'boardDossierShortcut', root: 'boardDossierPanel', label: 'Diretoria' },
};
const viewLabels = {
  overview: 'Início', ...Object.fromEntries(allModules.map(({ id, label }) => [id, label])),
  dossies: 'Dossiês', companies: 'Empresas/Clientes', 'company-detail': 'Ficha fiscal da empresa', 'client-detail': 'Cadastro do cliente', 'client-fiscal': 'Fiscal da empresa',
  users: 'Equipe e acessos', agents: 'Agentes de coleta',
  maxhub: 'MaxHub', chamados: 'Chamados de TI', 'maximum-shop': 'Loja Maximum',
};
const clubTitles = {
  home: 'Clube Maximum', benefits: 'Benefícios | Clube Maximum',
  advantages: 'Vantagens | Clube Maximum', partners: 'Parceiros | Clube Maximum',
};
const actionLabels = {
  ...Object.fromEntries(Object.entries(FINANCE_PERMISSIONS).map(([key, value]) => [key, value[0]])),
  workItemRead: 'Consultar atividades',
  workItemCreate: 'Criar atividades',
  workItemUpdate: 'Alterar atividades',
  fiscalDocumentsRead: 'Consultar documentos fiscais',
  sectorTalkRead: 'Consultar o Talk do setor',
  sectorTalkSend: 'Conversar no Talk do setor',
  whatsappRead: 'Consultar o WhatsApp do setor',
  whatsappReply: 'Responder no WhatsApp',
  whatsappTicketUpdate: 'Alterar chamados do WhatsApp',
  marketingCrmRead: 'Consultar contatos e campanhas do CRM',
  marketingCrmManage: 'Gerenciar contatos e campanhas do CRM',
  marketingStoryRead: 'Visualizar stories do portal do cliente',
  marketingStoryManage: 'Criar, editar e publicar stories do portal do cliente',
  marketingInstagramRead: 'Consultar contas e métricas do Instagram',
  marketingInstagramManage: 'Conectar, atualizar e desconectar contas do Instagram',
  clubMoodRead: 'Consultar check-ins compartilhados com o RH',
  dossierRead: 'Consultar dossiês da carteira',
  dossierCreate: 'Cadastrar e editar dossiês',
  dossierLink: 'Gerar e revogar links de dossiê',
  clientDocumentRead:'Consultar documentos solicitados aos clientes',
  clientDocumentCreate:'Solicitar documentação pelo APP Cliente',
  clientDocumentManage:'Analisar e concluir solicitações de documentos',
  dossierFeesRead: 'Visualizar honorários',
  dossierFees: 'Gerenciar e enviar honorários',
  clientAppManage: 'Gerenciar o APP Cliente e os acessos das empresas',
  agentRead: 'Consultar agentes e histórico',
  agentManage: 'Gerenciar agentes e baixar instaladores',
  smtpManage: 'Configurar e verificar o SMTP',
};
const actionDependencies = {
  ...Object.fromEntries(FINANCE_OPT_INS.map(action => [action, 'financeRead'])),
  workItemCreate: 'workItemRead', workItemUpdate: 'workItemRead',
  sectorTalkSend: 'sectorTalkRead', whatsappReply: 'whatsappRead', whatsappTicketUpdate: 'whatsappRead',
  marketingCrmManage: 'marketingCrmRead', marketingStoryManage: 'marketingStoryRead', agentManage: 'agentRead',
  marketingInstagramManage: 'marketingInstagramRead',
  dossierCreate: 'dossierRead', dossierLink: 'dossierRead', dossierFeesRead: 'dossierRead', dossierFees: 'dossierFeesRead',
  clientDocumentCreate:'clientDocumentRead', clientDocumentManage:'clientDocumentRead',
};
const editLevelActions = new Set(['clientDocumentCreate', 'clientDocumentManage', 'workItemCreate', 'workItemUpdate', 'whatsappReply', 'whatsappTicketUpdate', 'marketingCrmRead', 'marketingCrmManage', 'marketingStoryManage', 'marketingInstagramManage', 'dossierCreate', 'dossierLink', 'dossierFees']);
const manageLevelActions = new Set(['clubMoodRead', 'smtpManage', 'clientAppManage', 'agentManage']);
for (const [action, [, level]] of Object.entries(FINANCE_PERMISSIONS)) {
  if (level === 'edit') editLevelActions.add(action);
  if (level === 'manage') manageLevelActions.add(action);
}
const taskStatusLabels = { open: 'Aberta', in_progress: 'Em andamento', done: 'Concluída' };
const state = { session: null, view: 'overview', companies: [], clients: null, users: [], agents: [], selectedCompanyCnpj: null, nfsePage: 1, nfseHasMore: false, nfseRequest: 0 };


let sectorSummaryVersion = 0;
const summaryNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
function summaryValue(value) {
  return typeof value === 'number' && Number.isFinite(value) ? summaryNumber.format(value) : typeof value === 'string' ? value : '—';
}
function summaryDay(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map(({type, value}) => [type, value]));
  return [p.year, p.month, p.day].join('-');
}
function summaryDate(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : summaryDay(date);
}
function summaryButton(label, handler, className = 'button button-quiet') {
  const button = node('button', className, label);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}
function summaryCard(title, value, note) {
  const card = node('article', 'so-stat');
  card.append(node('span', '', title), node('strong', '', summaryValue(value)), node('small', '', note));
  return card;
}
function summaryChart(title, rows, note = '', max = null) {
  const card = node('article', 'so-card');
  card.append(node('h3', '', title));
  const ceiling = max || Math.max(1, ...rows.map(row => Number(row[1]) || 0));
  for (const [label, value, tone] of rows) {
    const line = node('div', 'so-chart-row');
    const text = node('div', 'so-chart-label');
    text.append(node('span', '', label), node('strong', '', summaryValue(value)));
    const bar = node('progress', 'so-bar');
    bar.dataset.tone = tone || 'primary';
    bar.max = ceiling;
    bar.value = Math.max(0, Number(value) || 0);
    bar.setAttribute('aria-label', label + ': ' + summaryValue(value));
    line.append(text, bar);
    card.append(line);
  }
  if (note) card.append(node('small', 'so-note', note));
  return card;
}
async function summaryPages(path, key, limit = 20) {
  const result = new Map();
  let partial = false;
  for (let page = 1; page <= limit; page++) {
    const data = await request(path + (path.includes('?') ? '&' : '?') + 'page=' + page);
    for (const [index, item] of (data[key] || []).entries()) result.set(item.id || item.documentKey || page + ':' + index, item);
    partial = data.hasMore === true;
    if (!partial) break;
  }
  return { items: [...result.values()], partial };
}
function showSectorSummary(sector, panel) {
  const parent = $('view-' + sector.id);
  let root = parent.querySelector(':scope > .sector-summary');
  const version = ++sectorSummaryVersion;
  if (panel !== 'overview' || !canView(sector.id)) {
    if (root) { root.hidden = true; root.replaceChildren(); }
    return;
  }
  if (!root) {
    root = node('section', 'sector-summary');
    root.setAttribute('aria-label', 'Visão geral de ' + sector.label);
    parent.prepend(root);
  }
  root.hidden = false;
  root.replaceChildren();
  const hero = node('header', 'so-hero');
  const heading = node('div');
  heading.append(node('p', 'so-kicker', sector.label + ' / Visão geral'),
    node('h2', '', 'Olá, ' + firstName(state.session?.user?.name) + '!'),
    node('p', '', 'Acompanhe as entregas, indicadores e recursos disponíveis no seu setor.'));
  const actions = node('div', 'so-hero-actions');
  actions.append(node('span', '', new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date())),
    summaryButton('↻ Atualizar', () => showSectorSummary(sector, 'overview')));
  hero.append(heading, actions);
  const shortcuts = node('div', 'so-shortcuts');
  const cards = node('div', 'so-stats');
  const charts = node('div', 'so-charts');
  const details = node('div', 'so-details');
  const feedback = node('p', 'so-note', 'Consultando os dados do setor…');
  feedback.setAttribute('role', 'status');
  root.append(hero, shortcuts, cards, charts, details, feedback);
  const id = sector.id;
  const allowed = action => canUse(id, action);
  const addShortcut = (label, action) => shortcuts.append(summaryButton(label + ' ↗', action, 'so-shortcut'));
  const taskPanel = 'tasks';
  if (allowed('workItemRead')) addShortcut('Tarefas', () => sectorNavigation.selectPanel(taskPanel));
  if (allowed('sectorTalkRead')) addShortcut('Talk', () => openChat());
  if (allowed('whatsappRead')) addShortcut('WhatsApp', () => sectorNavigation.open('whatsapp'));
  const jobs = [];
  const current = () => version === sectorSummaryVersion && state.view === id && canView(id) && !root.hidden && root.isConnected;
  const job = (label, promise, render) => {
    jobs.push(promise.then(data => { if (current()) render(data); }).catch(() => {
      if (current()) details.append(node('p', 'so-note', label + ': não foi possível consultar os dados. Use Atualizar para tentar novamente.'));
    }));
  };
  if (allowed('workItemRead')) job('Atividades', summaryPages('/work-items?module=' + encodeURIComponent(id), 'items'), ({items, partial}) => {
    const today = summaryDay();
    const open = items.filter(x => x.status === 'open').length;
    const progress = items.filter(x => x.status === 'in_progress').length;
    const done = items.filter(x => x.status === 'done').length;
    if (id === 'tecnologia') {
      $('technologyOpen').textContent = open;
      $('technologyInProgress').textContent = progress;
      $('technologyDone').textContent = done;
    }
    const pending = items.filter(x => x.status === 'open' || x.status === 'in_progress');
    const late = pending.filter(x => summaryDate(x.dueAt) && summaryDate(x.dueAt) < today).length;
    const note = partial ? 'Amostra: limite de 20 páginas' : 'Atividades retornadas pela API';
    cards.prepend(summaryCard('A fazer', open, note), summaryCard('Em andamento', progress, note),
      summaryCard('Concluídas', done, note), summaryCard('Em atraso', late, 'Prazo vencido • ' + note));
    charts.prepend(summaryChart('Distribuição das atividades', [['A fazer', open, 'neutral'], ['Em andamento', progress, 'active'], ['Concluídas', done, 'done']], note, Math.max(1, open + progress + done)));
    const days = Array.from({length: 7}, (_, i) => summaryDay(new Date(Date.now() - (6-i)*86400000)));
    const rows = days.map(day => [day.slice(8) + '/' + day.slice(5,7), items.filter(x => summaryDate(x.createdAt) === day).length, 'primary']);
    charts.append(summaryChart('Novas atividades · 7 dias', rows, note));
    const upcoming = pending.sort((a,b) => (a.dueAt || '9999').localeCompare(b.dueAt || '9999')).slice(0,5);
    const recent = node('article','so-card so-recent');
    recent.append(node('h3','','Próximos prazos'));
    if (!upcoming.length) recent.append(node('p','so-note','Nenhuma pendência retornada.'));
    for (const item of upcoming) {
      const link = node('a','so-task-link');
      link.href = '/setor/' + id + '?painel=' + taskPanel + '&atividade=' + encodeURIComponent(item.id);
      link.append(node('strong','',item.title),node('span','',item.dueAt ? dateLabel(item.dueAt) : 'Sem prazo'));
      recent.append(link);
    }
    details.prepend(recent);
  });
  if (id === 'marketing' && allowed('workItemRead')) {
    addShortcut('Métricas', () => sectorNavigation.selectPanel('metrics'));
    job('Métricas', summaryPages('/marketing/metrics','items'), ({items, partial}) => cards.append(summaryCard('Métricas de conteúdo', items.length, partial ? 'Amostra: até 20 páginas' : 'Registros disponíveis')));
  }
  if (id === 'marketing' && allowed('marketingCrmRead')) {
    addShortcut('CRM', () => sectorNavigation.selectPanel('crm'));
    job('CRM', request('/marketing/crm'), data => {
      const totals = data.totals || {};
      cards.append(summaryCard('Inscritos no CRM', totals.subscribed, 'Contatos inscritos'), summaryCard('Campanhas', totals.campaigns, 'CRM de Marketing'), summaryCard('Leads confirmados', totals.leads, 'CRM de Marketing'));
    });
  }
  if (id === 'rh' && allowed('clubMoodRead')) {
    addShortcut('Humor e presença', () => sectorNavigation.selectPanel('humor'));
    job('Indicadores de RH', request('/club/check-in/rh?days=30'), data => {
      const totals = data.totals || {};
      cards.append(summaryCard('Check-ins', totals.checkIns, 'Últimos 30 dias'), summaryCard('Média de humor', totals.average, 'Escala de 1 a 5 • 30 dias'));
      const rows = (data.trend || []).filter(day => day.average != null).slice(-7).map(day => [day.date.slice(8) + '/' + day.date.slice(5,7), day.average, 'active']);
      if (rows.length) charts.append(summaryChart('Humor · últimos registros diários', rows, 'Apenas médias compartilhadas', 5));
    });
  }
  if (Object.hasOwn(dossierWorkspaces,id) && canResource('dossiers', 'read', id)) {
    addShortcut('Dossiês', () => sectorNavigation.selectPanel('dossier'));
    job('Dossiês', request('/dossiers?sector=' + encodeURIComponent(id) + '&page=1&limit=20'), data => {
      cards.append(summaryCard('Dossiês ativos', Number.isFinite(data.total) ? data.total : (data.items || []).length, Number.isFinite(data.total) ? 'Carteira autorizada' : 'Registros da primeira página'));
    });
  }
  if (id === 'tecnologia' && allowed('clientAppManage')) {
    addShortcut('APP Cliente', () => sectorNavigation.selectPanel('app-cliente'));
  }
  if (id === 'tecnologia' && allowed('smtpManage')) {
    addShortcut('Notificações e envios', () => sectorNavigation.selectPanel('notifications'));
    job('Fila de e-mails', request('/notifications/smtp'), data => {
      const queue = data.queue || {};
      const labels = [['Na fila','queued','neutral'],['Em envio','sending','active'],['Aceitos pelo SMTP','sent','done'],['Com falha','failed','late'],['A confirmar','uncertain','neutral']];
      charts.append(summaryChart('Fila de notificações', labels.map(([label,key,tone]) => [label, Number(queue[key] || 0),tone]), 'Aceite pelo SMTP não confirma entrega final.'));
    });
  }
  if (id === 'tecnologia' && allowed('agentRead')) addShortcut('Agentes', () => sectorNavigation.selectPanel(AGENT_OVERVIEW));
  if (id === 'tecnologia' && isAdmin()) {
    addShortcut('Equipe e acessos', () => navigate('users'));
  }
  if (!jobs.length) feedback.textContent = 'Nenhum indicador numérico autorizado ou integrado neste módulo. Os atalhos disponíveis continuam acessíveis.';
  else void Promise.all(jobs).then(() => {
    if (current()) feedback.textContent = 'Consultas finalizadas • dados conforme as permissões e as fontes disponíveis.';
  });
}

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = String(value);
  return element;
}
function appendEmpty(container, title, description, symbol = '◷') {
  container.replaceChildren();
  const empty = node('div', 'empty-panel');
  const icon = node('span', 'empty-graphic', symbol);
  icon.setAttribute('aria-hidden', 'true');
  empty.append(icon, node('strong', '', title), node('p', '', description));
  container.append(empty);
}
function displayError(error) {
  if (error?.status === 401) { showAuth(false, '', preservePortalLink()); return; }
  notice(error?.message || 'Não foi possível concluir a operação.', 'error');
}
let noticeTimer;
function notice(message, type = 'success') {
  const box = $('notice');
  box.textContent = message;
  box.className = type === 'success' ? 'notice' : `notice ${type}`;
  box.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { box.hidden = true; }, 6500);
}
function formError(id, message) {
  const element = $(id);
  element.textContent = message;
  element.hidden = !message;
}
function withBusy(button, busy, message = 'Aguarde...') {
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = message;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}
async function request(path, { method = 'GET', body, signal, responseType = 'json', idempotencyKey } = {}) {
  const headers = { Accept: responseType === 'blob' ? 'application/zip' : responseType === 'attachment' ? '*/*' : 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD'].includes(method) && state.session?.csrfToken) headers['X-CSRF-Token'] = state.session.csrfToken;
  let response;
  try {
    response = await fetch(`${API}${path}`, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body), signal, redirect: 'error' });
  } catch {
    throw new Error('A plataforma não respondeu. Verifique sua conexão e tente novamente.');
  }
  if (response.ok && responseType === 'attachment') {
    if (!/^attachment(?:;|$)/i.test(response.headers.get('Content-Disposition') || '')) throw new Error('A plataforma não entregou o arquivo solicitado.');
    return response;
  }
  if (response.ok && responseType === 'blob') {
    if (!response.headers.get('Content-Type')?.toLowerCase().includes('application/zip')) throw new Error('O servidor não entregou o instalador ZIP.');
    return response.blob();
  }
  let data;
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) {
    const error = new Error(data.message || data.error || `Erro HTTP ${response.status}`);
    error.status = response.status;
    error.code = data.error;
    error.details = data;
    throw error;
  }
  if (!['GET', 'HEAD'].includes(method) && /^\/work-items(?:\/[^/]+)?$/.test(path)) pageAgenda?.refresh();
  return data;
}
let pageAgenda;
let financeController;
function showFinancePanel(panel) {
  const root = $('financeiroRoot');
  if (!panel || panel === 'tasks') { financeController?.dispose(); financeController = undefined; root.hidden = true; return; }
  financeController ??= mountFinanceiro(root, {
    request, permissions: { ...state.session?.capabilities?.financeiro }, isAdmin: isAdmin(), onAuthError: displayError,
    onNavigate: panel => sectorNavigation.selectPanel(panel),
  });
  void financeController.show(panel);
}
let agendaHost;
let agendaModule;

function showPageAgenda(host, module) {
  if (host === agendaHost && module === agendaModule) return;
  pageAgenda?.destroy();
  if (agendaHost) agendaHost.hidden = true;
  agendaHost = host;
  agendaModule = module;
  $('conteudo').classList.toggle('has-sector-agenda', host === $('sectorWorkAgenda'));
  pageAgenda = undefined;
  if (host) {
    host.hidden = false;
    pageAgenda = mountWorkAgenda(host, { request, module });
  }
}
function canResource(resource, action = 'read', sector) { return resourceAllowed(state.session, resource, action, sector); }
function canImportCompanyCsv() { return isAdmin() && canResource('clients', 'read') && canResource('clients', 'create') && canResource('clients', 'edit'); }
function isAdmin() { return state.session?.user?.role === 'admin'; }
function grantFor(module) {
  if (isAdmin()) return 'manage';
  return state.session?.permissions?.[module] || null;
}
function canView(module) { return !!grantFor(module); }
function canUse(module, action) {
  return state.session?.capabilities?.[module]?.[action] === true;
}
function firstName(name) { return String(name || 'equipe').trim().split(/\s+/)[0]; }
function initials(name) {
  return String(name || 'MC').trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase();
}
function cnpjLabel(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length === 14 ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : String(value || '—');
}
function dateLabel(value) {
  if (!value) return 'Sem prazo';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? 'Data indisponível' : new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(date);
}
function moneyLabel(cents) {
  const value = Number(cents);
  return Number.isFinite(value) ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value / 100) : '—';
}
function currentCompetence() {
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  return `${date.find((part) => part.type === 'year').value}-${date.find((part) => part.type === 'month').value}`;
}
function monthsBefore(month, count) {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, number - 1 - count, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) return String(month || '—');
  return new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));
}
function relativeTime(value) {
  if (!value) return 'Ainda não comunicou';
  const delta = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(delta) || delta < 0) return dateLabel(value);
  const mins = Math.floor(delta / 60_000);
  if (mins < 1) return 'Há menos de um minuto';
  if (mins < 60) return `Há ${mins} min`;
  if (mins < 1440) return `Há ${Math.floor(mins / 60)} h`;
  return dateLabel(value);
}
function isRecent(value) { return !!value && Number.isFinite(new Date(value).getTime()) && Date.now() - new Date(value).getTime() < 5 * 60_000; }
function companyName(cnpj) { return state.companies.find((company) => company.cnpj === cnpj)?.name || cnpjLabel(cnpj); }

function viewFromLocation() {
  if (location.pathname.replace(/\/$/, '') === SHOP_PATH) return 'maximum-shop';
  if (fiscalCompanyRoute(location.pathname, location.search)) return location.pathname + location.search;
  if (location.pathname.replace(/\/$/, '') === '/chamados') return 'chamados';
  if (isMaxHubPath(location.pathname)) return 'maxhub';
  if (clubPageFromPath(location.pathname)) return 'club';
  if (location.pathname.startsWith(SECTOR_PREFIX)) return location.pathname.slice(SECTOR_PREFIX.length);
  const fragment = location.hash.slice(1);
  if (legacyMaxHubUrl(fragment)) return 'maxhub';
  return fragment && fragment !== 'conteudo' ? fragment : 'overview';
}

function viewUrl(view) {
  if (view === 'maximum-shop') return SHOP_PATH;
  const company = parseCompanyRoute(view);
  if (company?.view === 'client-fiscal') return fiscalCompanyTabUrl(company.key, company.tab, company.period, company.area, company.noteKey);
  if (view === 'chamados') return '/chamados';
  if (view === 'agents') return SECTOR_PREFIX + 'tecnologia?painel=' + AGENT_OVERVIEW;
  if (view === 'maxhub') return location.pathname === MAXHUB_PATH ? MAXHUB_PATH : legacyMaxHubUrl(location.hash.slice(1)) || MAXHUB_PATH;
  if (view === 'club') return CLUB_PATHS[clubPageFromPath(location.pathname) ?? 'home'];
  if (allModules.some(({ id }) => id === view)) return `${SECTOR_PREFIX}${view}`;
  return view === 'overview' ? DASHBOARD_PATH : `${DASHBOARD_PATH}#${view}`;
}

function setPortalContext(view) {
  const currentSector = allModules.find((module) => module.id === (view === 'client-fiscal' ? 'fiscal' : view));
  const assignedSectors = allModules.filter(({ id }) => Boolean(state.session?.user?.moduleGrants?.[id]));
  const profileSector = assignedSectors.length === 1 ? assignedSectors[0].label
    : isAdmin() ? 'Administração'
      : assignedSectors.length > 1 ? 'Multissetorial' : 'Central Maximum';
  const companyWorkspace = view === 'companies' || view === 'client-detail' || (view === 'company-detail' && isAdmin() && canResource('clients'));
  const label = view === 'maximum-shop' ? 'Loja Maximum' : view === 'dossies' ? 'Dossiês' : companyWorkspace ? 'Empresas & Clientes' : view === 'chamados' ? 'Chamados de TI' : view === 'maxhub' ? 'MaxHub' : currentSector?.label || profileSector;
  $('portalSector').textContent = label;
  $('portalSector').title = label;
  $('appView').dataset.view = view;
  renderContextRail(currentSector, assignedSectors);
}

function contextOriginSector() {
  const referrer = document.referrer ? new URL(document.referrer) : null;
  const sourcePath = referrer?.origin === location.origin ? referrer.pathname : '';
  const sector = allModules.find(({ id }) => sourcePath === `${SECTOR_PREFIX}${id}` && canView(id))?.id;
  try {
    if (clubPageFromPath(sourcePath) || isMaxHubPath(sourcePath)) return sessionStorage.getItem(CLUB_ORIGIN_KEY);
    if (sector) sessionStorage.setItem(CLUB_ORIGIN_KEY, sector);
    else sessionStorage.removeItem(CLUB_ORIGIN_KEY);
  } catch {
    // The current page can still show the sector from its referrer.
  }
  return sector;
}

function renderContextRail(currentSector, assignedSectors) {
  const preferredSectors = [
    currentSector?.id || contextOriginSector(), ...assignedSectors.map(({ id }) => id),
    'tecnologia', ...allModules.map(({ id }) => id),
  ].filter(Boolean);
  const sector = preferredSectors.find(canView);
  const whatsappSector = preferredSectors.find((id) => canUse(id, 'whatsappRead'));
  const sectorLinks = {
    clubRailSector: !currentSector && sector && viewUrl(sector),
    clubRailWhatsApp: whatsappSector && whatsappSector !== currentSector?.id && `${viewUrl(whatsappSector)}?aba=whatsapp`,
  };
  for (const [id, href] of Object.entries(sectorLinks)) {
    const link = $(id);
    link.hidden = !href;
    if (href) link.href = href;
    else link.removeAttribute('href');
  }
}

function openLinkedChat() {
  if (!state.session?.user) return;
  const url = new URL(location.href);
  const sectorTalk = url.pathname.startsWith(SECTOR_PREFIX) && url.searchParams.get('aba') === 'talk';
  const homeTalk = url.pathname === DASHBOARD_PATH && url.searchParams.has('talk');
  if (!sectorTalk && !homeTalk) return;
  url.searchParams.delete(sectorTalk ? 'aba' : 'talk');
  history.replaceState(null, '', url);
  openChat();
}

function preservePortalLink(query = new URLSearchParams(location.search)) {
  if (location.pathname === SECTOR_PREFIX + 'marketing' && (query.get('painel') === 'calendar' || query.has('novoPost'))) return true;
  if (location.pathname === DASHBOARD_PATH && (query.has('talk') || location.hash === '#agents' || location.hash === '#dossies' || parseCompanyRoute(location.hash.slice(1)))) return true;
  if (location.pathname.startsWith(SECTOR_PREFIX) && (query.has('atividade') || ['tasks', 'activities'].includes(query.get('painel')))) return true;
  if (location.pathname.startsWith(SECTOR_PREFIX) && ['talk', 'whatsapp'].includes(query.get('aba'))) return true;
  const panel = query.get('painel');
  return location.pathname.replace(/\/$/, '') === SHOP_PATH || location.pathname.replace(/\/$/, '') === '/chamados' || isMaxHubPath(location.pathname) || Boolean(clubPageFromPath(location.pathname)) || location.pathname === `${SECTOR_PREFIX}rh`
    || location.pathname === SECTOR_PREFIX + 'fiscal' || Boolean(fiscalCompanyRoute(location.pathname, location.search))
    || (location.pathname.startsWith(SECTOR_PREFIX) && panel === 'dossier'
      && Object.hasOwn(dossierWorkspaces, location.pathname.slice(SECTOR_PREFIX.length)))
    || (location.pathname === `${SECTOR_PREFIX}tecnologia` && ['notifications', 'app-cliente', AGENT_OVERVIEW, AGENT_MANAGE].includes(panel));
}

function showAuth(setupRequired, message = '', preserveRoute = false) {
  closeMarketingCountdown();
  $('profileClientApp').hidden = true;
  clientAdminAccess.reset();
  showPageAgenda();
  $('successWorkspace').replaceChildren();
  club.close();
  maxhub.close();
  closeMaximumShop();
  maximumPet?.destroy();
  maximumPet = undefined;
  $('profileFrame').hidden = true;
  $('profileFrame').removeAttribute('src');
  $('profilePortrait').classList.remove('has-frame');
  $('profileWallet').textContent = '';
  closeUserCoinsEditor(true);
  userBadges.close();
  destroyChat();
  closeTechClientApp();
  sectorNavigation.leave();
  tickets.hide();
  setChatNotification();
  state.session = null;
  state.companies = [];
  fiscalPortfolioPage = 1;
  $('fiscalCompanyLookup').value = '';
  $('fiscalDocumentFilters').reset();
  fiscalDocumentQuery = '';
  for (const id of ['fiscalCompanyQuickList', 'fiscalWorkCompany', 'fiscalCompanyFilter', 'fiscalDocumentsList', 'fiscalWorkList']) $(id).replaceChildren();
  state.selectedCompanyCnpj = null;
  state.selectedClientKey = null;
  state.companyReturnUrl = null;
  state.companyMenuKey = null;
  $('companyModuleSidebar').replaceChildren();
  state.clients = null;
  state.clientDirectoryPermissions = {};
  companyImport.close();
  companyDirectory.close();
  closeStandaloneDossiers();
  activeClient = undefined;
  disposeCompanyApp();
  closeFiscalWorkspace();
  directoryPage = 1;
  $('clientConsultations').replaceChildren();
  $('clientRecentNotes').replaceChildren();
  $('clientRecentNotes').hidden = true;
  $('clientProfile').replaceChildren();
  $('companiesList').replaceChildren();
  fillGroupFilter($('companyGroupFilter'), []);
  $('companiesCount').textContent = '— clientes';
  clientWizard.close();
  const query = new URLSearchParams(location.search);
  const preserveMarketingLink = preserveRoute && location.pathname === `${SECTOR_PREFIX}marketing`
    && (['tasks', 'calendar', 'metrics', 'crm', 'stories'].includes(query.get('painel')) || query.has('atividade'));
  const preserveDestination = preserveRoute && preservePortalLink(query);
  if (!preserveMarketingLink && !preserveDestination && (location.pathname !== '/' || (!preserveRoute && location.hash))) {
    const fragment = preserveRoute && !location.pathname.startsWith(SECTOR_PREFIX) ? location.hash : '';
    history.replaceState(null, '', `/${fragment}`);
  }
  $('appView').hidden = true;
  $('sessionLoading').hidden = true;
  $('authView').hidden = false;
  document.title = 'Central Maximum | Maximum Contábil';
  $('setupTokenRow').hidden = !setupRequired;
  $('setupNameRow').hidden = !setupRequired;
  $('confirmPasswordRow').hidden = !setupRequired;
  $('rememberMeRow').hidden = setupRequired;
  $('setupToken').required = setupRequired;
  $('setupName').required = setupRequired;
  $('confirmPassword').required = setupRequired;
  $('authEmailLabel').textContent = setupRequired ? 'E-mail' : 'Usuário ou e-mail';
  $('authEmail').type = setupRequired ? 'email' : 'text';
  $('authEmail').placeholder = setupRequired ? 'voce@maximumcontabil.com.br' : 'nome.sobrenome ou seu e-mail';
  $('authPassword').autocomplete = setupRequired ? 'new-password' : 'current-password';
  $('authPassword').minLength = setupRequired ? 10 : 0;
  $('authTitle').textContent = setupRequired ? 'Configure o primeiro acesso' : 'Entrar na Central Maximum';
  $('authDescription').textContent = setupRequired
    ? 'Crie a conta administradora usando o código definido na hospedagem.'
    : 'Use seu acesso da equipe para continuar.';
  $('authSubmit').textContent = setupRequired ? 'Criar acesso administrador' : 'Entrar';
  $('authForm').dataset.setup = String(setupRequired);
  formError('authError', message);
}
function renderSessionNames(user) {
  for (const [id, name] of [
    ['profileName', user.name || user.email],
    ['profileShortName', firstName(user.name)],
    ['greetingName', firstName(user.name)],
  ]) {
    const label = $(id);
    label.replaceChildren();
    appendPersonName(label, name, user.tenureYears, undefined, user.nameBadges);
  }
  $('profileInitials').textContent = initials(user.name);
}

function applySession(session) {
  if (!session?.user) { showAuth(!!session?.setupRequired, '', true); return; }
  const view = viewFromLocation();
  const target = viewUrl(view);
  const wantedPath = target.split(/[?#]/)[0];
  if (location.pathname !== wantedPath) {
    if (parseCompanyRoute(view)?.view === 'client-fiscal') history.replaceState(null, '', target);
    else if (view === 'club') history.replaceState(null, '', wantedPath);
    else if (view === 'maxhub') history.replaceState(null, '', target);
    else if (view === 'agents') { location.replace(target); return; }
    else {
      location.replace(`${wantedPath}${wantedPath === DASHBOARD_PATH ? location.hash : ''}`);
      return;
    }
  }
  state.session = session;
  $('authView').hidden = true;
  renderSessionNames(session.user);
  $('profileRole').textContent = isAdmin() ? 'Administrador' : 'Equipe';
  $('profileClientApp').hidden = !(isAdmin() && session.user.active === true);
  $('profileAvatar').hidden = true;
  $('profileAvatar').removeAttribute('src');
  $('railDossiers').hidden = !canResource('dossiers');
  $('todayLabel').textContent = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date());
  for (const button of document.querySelectorAll('.nav-link')) {
    const view = button.dataset.view;
    if (view === 'companies' || view === 'dossies') {
      button.hidden = !canResource(view === 'dossies' ? 'dossiers' : 'clients');
    } else if (legacyModules.some((module) => module.id === view)) {
      button.hidden = !session.user.moduleGrants?.[view] || !canView(view);
    } else {
      button.hidden = modules.some((module) => module.id === view) ? !canView(view) : (adminViews.has(view) && !isAdmin());
    }
  }
  const canReadFiscalDocuments = canUse('fiscal', 'fiscalDocumentsRead');
  const canReadWorkItems = allModules.some(({ id }) => canUse(id, 'workItemRead'));
  $('moduleNavigationLabel').hidden = !modules.some(({ id }) => canView(id));
  $('newCompanyButton').hidden = !canResource('clients', 'create');
  $('companyImportButton').hidden = !canImportCompanyCsv();
  $('companyVisibilityButton').hidden = !isAdmin();
  $('newUserButton').hidden = !isAdmin();
  $('portalUsers').hidden = !isAdmin();
  $('portalAgents').hidden = !canUse('tecnologia', 'agentRead');
  const companiesLink = $('railCompanies');
  companiesLink.hidden = !canResource('clients') && !canReadFiscalDocuments;
  if (canResource('clients')) companiesLink.href = viewUrl('companies');
  else if (canReadFiscalDocuments) companiesLink.href = viewUrl('fiscal') + '?painel=carteira';
  else companiesLink.removeAttribute('href');
  $('fiscalAllCompanies').hidden = !canResource('clients');
  $('newAgentButton').hidden = !isAdmin();
  $('storageOverview').hidden = !isAdmin();
  $('homeAgentHealthCard').hidden = !isAdmin();
  $('dashboardAgentMetric').hidden = !isAdmin();
  $('dashboardFiscalMetric').hidden = !canReadFiscalDocuments;
  $('dashboardWorkMetric').hidden = !canReadWorkItems;
  $('homeAlerts').hidden = !canReadWorkItems;
  $('fiscalDocumentTools').hidden = !canReadFiscalDocuments;
  const marketingTasksAllowed = canUse('marketing', 'workItemRead');
  $('marketingOverviewCalendar').hidden = !marketingTasksAllowed;
  $('marketingTasksSummary').hidden = !marketingTasksAllowed;
  $('marketingMetricsSummary').hidden = !marketingTasksAllowed;
  $('marketingRecent').hidden = !marketingTasksAllowed;
  $('marketingCrmSummary').hidden = !canUse('marketing', 'marketingCrmRead');
  $('marketingStoriesSummary').hidden = !canUse('marketing', 'marketingStoryRead');
  $('marketingInstagramSummary').hidden = !canUse('marketing', 'marketingInstagramRead');
  $('rhMoodShortcut').hidden = !canUse('rh', 'clubMoodRead');
  document.querySelector('[data-go="tecnologia"]').hidden = !canView('tecnologia');
  renderModuleCards();
  maximumPet?.destroy();
  maximumPet = mountMaximumPet({ request, onAuthError: displayError });
  void request('/maxhub/visit', { method: 'POST', body: {} }).then(({ awarded }) => {
    if (awarded && state.session === session && state.view === 'maxhub') window.dispatchEvent(new Event('maxhub:points-change'));
  }).catch(() => {});
  void request('/maxhub/profile').then(profile => {
    if (state.session === session) syncProfileAvatar(profile);
  }).catch(() => {});
  void initialLoad();
  if (navigate(view, { replace: true })) {
    $('appView').hidden = false;
    $('sessionLoading').hidden = true;
    if (state.view !== 'client-detail') $('conteudo').focus({ preventScroll: true });
    initChat(session, { notify: setChatNotification });
    openLinkedChat();
  }
}
async function initialLoad() {
  const results = await Promise.allSettled([loadDashboard(), loadCompanies(), ...(isAdmin() ? [loadAgents(), loadStorage()] : [])]);
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length) displayError(failures[0].reason);
}
async function handleAuth(event) {
  event.preventDefault();
  const setup = $('authForm').dataset.setup === 'true';
  const identifier = $('authEmail').value.trim().toLowerCase();
  const password = $('authPassword').value;
  formError('authError', '');
  if (setup && password !== $('confirmPassword').value) return formError('authError', 'As senhas não coincidem.');
  const body = setup
    ? { setupToken: $('setupToken').value.trim(), name: $('setupName').value.trim(), email: identifier, password }
    : { identifier, password, rememberMe: $('rememberMe').checked };
  withBusy($('authSubmit'), true);
  try {
    const session = await request(setup ? '/setup' : '/login', { method: 'POST', body });
    $('authForm').reset();
    $('authView').hidden = true;
    $('sessionLoading').hidden = false;
    applySession(session);
  } catch (error) {
    $('sessionLoading').hidden = true;
    $('authView').hidden = false;
    formError('authError', error.message);
  } finally {
    withBusy($('authSubmit'), false);
  }
}
async function logout() {
  try { await request('/logout', { method: 'POST', body: {} }); }
  catch (error) { if (error.status !== 401) { displayError(error); return; } }
  state.companies = [];
  state.users = [];
  state.agents = [];
  showAuth(false);
}

function navigate(view, { replace = false } = {}) {
  if (view === 'agents') {
    if (!canUse('tecnologia', 'agentRead')) return navigate('overview', { replace });
    if (state.view === 'tecnologia') { sectorNavigation.selectPanel(AGENT_OVERVIEW); return true; }
    const target = viewUrl('agents');
    if (replace) location.replace(target); else location.assign(target);
    return false;
  }
  const previousView = state.view;
  if (previousView === 'sucesso-do-cliente' && view !== 'sucesso-do-cliente') {
    closeSuccessClients?.();
    closeSuccessClients=undefined;
  }
  $('successWorkspace').querySelector('dialog[open]')?.close();
  const companyRoute = /^company-(\d{14})$/.exec(view);
  const parsed = parseCompanyRoute(view);
  const fiscalWorkspace = parsed?.view === 'client-fiscal' && (isAdmin() || canUse('fiscal', 'fiscalDocumentsRead'));
  const authorizedClient = parsed && parsed.view !== 'client-fiscal' && canResource('clients');
  const clientRoute = fiscalWorkspace || authorizedClient ? parsed : null;
  if (clientRoute?.view === 'companies' && clientRoute.module && !isAdmin()) {
    history.replaceState(null, '', directoryUrl());
    return navigate(viewFromLocation(), { replace: true });
  }
  if (clientRoute?.view === 'client-detail' && clientRoute.step !== 'dados' && !isAdmin()) {
    const fallback = clientUrl(clientRoute.key);
    history.replaceState(null, '', fallback);
    return navigate(viewFromLocation(), { replace: true });
  }
  const detail = !!companyRoute && canUse('fiscal', 'fiscalDocumentsRead');
  const clientDetail = clientRoute?.view === 'client-detail';
  const valid = detail || clientRoute || (view === 'dossies' && canResource('dossiers')) || view === 'overview' || view === 'club' || view === 'maxhub' || view === 'chamados' || view === 'maximum-shop'
    || (adminViews.has(view) ? isAdmin() : allModules.some(({ id }) => id === view && canView(id)));
  const route = valid ? view : 'overview';
  const targetUrl = viewUrl(route);
  if (location.pathname !== targetUrl.split(/[?#]/)[0]) {
    if (fiscalWorkspace) {
      if (replace) history.replaceState(null, '', targetUrl); else history.pushState(null, '', targetUrl);
    } else {
      if (replace) location.replace(targetUrl);
      else location.assign(targetUrl);
      return false;
    }
  }
  state.view = detail ? 'company-detail' : clientRoute?.view || route;
  if (previousView === 'client-fiscal') closeFiscalWorkspace();
  if (previousView === 'dossies' && state.view !== 'dossies') closeStandaloneDossiers();
  if (previousView === 'maximum-shop' && state.view !== 'maximum-shop') closeMaximumShop();
  if (previousView === 'client-detail' && (state.view !== 'client-detail' || clientRoute?.key !== state.selectedClientKey)) companyDirectory.fiscalSync.close();
  if (previousView === 'companies' && state.view !== 'companies') { companyDirectory.close(); companyImport.close(); }
  const clubPage = state.view === 'club' ? clubPageFromPath(location.pathname) : undefined;
  document.title = clubPage ? clubTitles[clubPage]
    : state.view === 'overview' ? 'Central Maximum | Maximum Contábil'
      : `${viewLabels[state.view]} | Central Maximum`;
  if (detail) {
    if (previousView !== 'company-detail' || state.selectedCompanyCnpj !== companyRoute[1]) {
      const source = activeClient?.fiscal === companyRoute[1] && state.clientRoute?.key ? state.clientRoute : null;
      state.companyReturnUrl = clientUrl(source?.key || companyRoute[1], source?.step || 'modulos', source ? source.module : 'nfse');
      state.companyMenuKey = source?.key || companyRoute[1];
    }
    if (state.selectedCompanyCnpj !== companyRoute[1]) {
      state.nfsePage = 1;
      $('nfseMonthFilter').value = '';
      $('nfseRoleFilter').value = '';
      $('nfseStatusFilter').value = '';
      $('nfseSummaryTo').value = currentCompetence();
      $('nfseSummaryFrom').value = monthsBefore(currentCompetence(), 5);
    }
    state.selectedCompanyCnpj = companyRoute[1];
    updateCompanyHeading();
  }
  state.selectedClientKey = clientDetail ? clientRoute.key : null;
  state.clientRoute = clientRoute;
  if (clientRoute?.view === 'companies') {
    if (state.directoryModule !== clientRoute.module) directoryPage = 1;
    state.directoryModule = clientRoute.module;
    renderCompanies();
  } else if (!clientDetail) state.directoryModule = '';
  if (!clientDetail) {
    disposeCompanyApp();
    activeClient = undefined;
    $('clientConsultations').replaceChildren();
  }
  const viewId = `view-${state.view}`;
  for (const section of document.querySelectorAll('.view')) section.hidden = section.id !== viewId;
  const activeView = state.view === 'client-fiscal' ? 'fiscal'
    : state.view === 'client-detail' || (state.view === 'company-detail' && isAdmin() && canResource('clients')) ? 'companies'
    : state.view === 'company-detail' ? 'fiscal' : state.view;
  for (const button of document.querySelectorAll('.nav-link')) {
    const current = button.dataset.view === activeView;
    button.classList.toggle('active', current);
    if (current) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  const companyMenu = activeView === 'companies';
  $('sidebar').classList.toggle('company-sidebar', companyMenu);
  $('navigation').hidden = companyMenu;
  $('companyModuleSidebar').hidden = !companyMenu;
  $('openMenu').setAttribute('aria-label', companyMenu ? 'Abrir menu de Empresas e Clientes' : 'Abrir menu de setores');
  if (companyMenu) {
    const key = detail ? state.companyMenuKey : fiscalWorkspace || activeClient?.key === clientRoute.key ? clientRoute.key : null;
    renderCompanySidebar($('companyModuleSidebar'), key, detail ? 'nfse' : fiscalWorkspace && ['nfe','nfce','cte','nfse'].includes(clientRoute.tab) ? clientRoute.tab : clientRoute.module, clientRoute?.step, isAdmin());
  } else $('companyModuleSidebar').replaceChildren();
  setPortalContext(state.view);
  const railLinks = { railHome: 'overview', railClub: 'club', railCompanies: 'companies', railDossiers: 'dossies', railMaxHub: 'maxhub', railTickets: 'chamados' };
  for (const [id, destination] of Object.entries(railLinks)) {
    const active = destination === activeView || (id === 'railCompanies' && state.view === 'company-detail');
    if (active) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  }
  const currentUrl = fiscalWorkspace ? location.pathname + location.search : location.pathname + location.hash;
  if (currentUrl !== targetUrl) history.replaceState(null, '', targetUrl);
  closeMenu();
  const sector = allModules.find(({ id }) => id === (fiscalWorkspace ? 'fiscal' : state.view));
  if (sector?.id !== 'tecnologia') closeTechClientApp();
  if (sector?.id !== 'financeiro') { financeController?.dispose(); financeController = undefined; }
  sectorNavigation.activate(sector ? {
    id: sector.id, label: sector.label, session: state.session, admin: isAdmin(),
    ...(fiscalWorkspace ? { companyKey: clientRoute.key, canConfigure: canResource('clients', 'read') && canResource('clients', 'edit'), companyName: state.companies.find(company => company.cnpj === clientRoute.key)?.name } : {}),
    content: $(fiscalWorkspace ? 'view-client-fiscal' : `view-${sector.id}`), activities: canUse(sector.id, 'workItemRead'),
    crm: sector.id === 'marketing' && canUse('marketing', 'marketingCrmRead'),
    stories: sector.id === 'marketing' && canUse('marketing', 'marketingStoryRead'),
    instagram: sector.id === 'marketing' && canUse('marketing', 'marketingInstagramRead'),
    finance: sector.id === 'financeiro' && canUse('financeiro', 'financeRead'),
    clubMood: sector.id === 'rh' && canUse('rh', 'clubMoodRead'),
    dossier: Object.hasOwn(dossierWorkspaces, sector.id) && canResource('dossiers', 'read', sector.id),
    successClients: sector.id === 'sucesso-do-cliente' && canUse('sucesso-do-cliente', 'clientDocumentRead'),
    clientApp: sector.id === 'tecnologia' && canUse('tecnologia', 'clientAppManage'),
    agentRead: sector.id === 'tecnologia' && canUse('tecnologia', 'agentRead'),
    agentManage: sector.id === 'tecnologia' && canUse('tecnologia', 'agentManage'),
    notifications: sector.id === 'tecnologia' && canUse('tecnologia', 'smtpManage'),
    whatsapp: canUse(sector.id, 'whatsappRead'),
    onPanelChange: panel => {
      if (fiscalWorkspace) {
        showPageAgenda();
        if (panel) showCompanyFiscalPanel(panel, clientRoute);
        else closeFiscalWorkspace();
        return;
      }
      const showAgenda = !['marketing', 'financeiro'].includes(sector.id) && ['overview', 'obrigacoes', 'entregas'].includes(panel) && canUse(sector.id, 'workItemRead');
      showPageAgenda(showAgenda ? $('sectorWorkAgenda') : undefined, showAgenda ? sector.id : undefined);
      showSectorTaskPanel(sector, panel);
      ({ fiscal: showFiscalPanel, financeiro: showFinancePanel, marketing: showMarketingPanel, rh: showRhPanel, 'sucesso-do-cliente': showCustomerSuccessPanel,
        tecnologia: showTechnologyPanel, diretoria: value => showDossierPanel('diretoria', value) }[sector.id])?.(panel);
      if (!['sucesso-do-cliente', 'fiscal', 'marketing', 'financeiro'].includes(sector.id)) showSectorSummary(sector, panel);
    },
  } : null);
  syncMarketingCountdown(sector?.id === 'marketing');
  if (!sector) showPageAgenda();
  if (!clientDetail || previousView !== 'client-detail') $('conteudo').focus({ preventScroll: true });
  if (previousView !== state.view && ['maxhub', 'club'].includes(state.view)) window.scrollTo({ top: 0, behavior: 'instant' });
  if (clubPage) void club.open({ isAdmin: isAdmin(), page: clubPage });
  else club.close();
  if (state.view === 'maxhub') maxhub.open(state.session);
  else maxhub.close();
  if (state.view === 'maximum-shop') maximumShopCleanup ??= mountMaximumShop({ root: $('maximumShopRoot'), request, onAuthError: displayError, notify: notice, onWalletChange: syncMaximumWallet });
  if (state.view === 'chamados') tickets.show();
  else if (previousView === 'chamados') tickets.hide();
  if (state.view === 'users') void loadUsers().catch(displayError);
  if (state.view === 'agents') void loadAgents().catch(displayError);
  if (state.view === 'dossies') standaloneDossierCleanup ??= mountDossierAdmin($('view-dossies'), dossierOptions());
  if (state.view === 'companies') void loadClients().catch(displayError);
  if (clientDetail) {
    if (activeClient?.key === clientRoute.key) renderClientStep();
    else void loadClientDetail(clientRoute.key).catch(displayError);
  }
  if (state.view === 'company-detail') void loadCompanyDetail().catch(displayError);
  return true;
}

function syncProfileAvatar(profile) {
  const avatar = $('profileAvatar');
  avatar.hidden = true;
  $('profileInitials').hidden = false;
  if (profile.hasAvatar && state.session?.user?.id) {
    avatar.src = `${API}/maxhub/avatar/${encodeURIComponent(state.session.user.id)}?v=${Date.now()}`;
  } else avatar.removeAttribute('src');
  syncMaximumFrame(profile.appearance?.frame);
  syncMaximumWallet(profile.wallet || { balance: profile.points });
}

let maximumShopCleanup;
let maximumPet;
function closeMaximumShop() {
  maximumShopCleanup?.();
  maximumShopCleanup = undefined;
}

function syncMaximumWallet(wallet) {
  if (!state.session) return;
  const value = Number(wallet?.balance);
  $('profileWallet').textContent = Number.isFinite(value) ? `${new Intl.NumberFormat('pt-BR').format(value)} MaxCoins` : '';
}

function syncMaximumFrame(value) {
  const frame = maximumItem(value);
  $('profilePortrait').classList.toggle('has-frame', Boolean(frame));
  $('profileFrame').hidden = !frame;
  if (frame) $('profileFrame').src = frame.imageUrl;
  else $('profileFrame').removeAttribute('src');
}

window.addEventListener(SHOP_EVENT, event => {
  if (!state.session || !event.detail) return;
  syncMaximumWallet(event.detail.wallet);
  syncMaximumFrame(maximumAppearance(event.detail).frame);
});

let standaloneDossierCleanup;
function closeStandaloneDossiers() {
  standaloneDossierCleanup?.();
  standaloneDossierCleanup = undefined;
}

function dossierOptions(module) {
  const canCreate = canResource('dossiers', 'create', module);
  const canLink = module ? canUse(module, 'dossierLink') : Object.keys(dossierWorkspaces).some(id => canUse(id, 'dossierLink'));
  return {
    request, onAuthError: displayError, companies: () => state.companies, allowUnboundLinks: isAdmin(),
    sector: module, sectorLabel: dossierWorkspaces[module]?.label || 'Empresas e Clientes',
    canCreate, canEdit: canResource('dossiers', 'edit', module), canDelete: canResource('dossiers', 'delete', module),
    canLink: canLink && state.session.user.resourceGrants?.dossiers?.create !== false,
    canFeesRead: module === 'diretoria' && canUse(module, 'dossierFeesRead'),
    canFees: module === 'diretoria' && canUse(module, 'dossierFees') && state.session.user.resourceGrants?.dossiers?.edit !== false,
  };
}
let dossierCleanup;
let smtpWorkspace;
let cleanupTechClientApp;
function closeTechClientApp() {
  cleanupTechClientApp?.();
  cleanupTechClientApp = undefined;
  $('technologyClientApp').hidden = true;
}

function showDossierPanel(module, panel) {
  const { heading, shortcut, root: rootId, label } = dossierWorkspaces[module];
  const readable = canResource('dossiers', 'read', module);
  const active = panel === 'dossier' && readable;
  $(heading).hidden = active;
  $(shortcut).hidden = panel !== 'overview' || !readable;
  const root = $(rootId);
  root.hidden = !active;
  if (active) {
    document.title = `Dossiês | ${label}`;
    dossierCleanup ??= mountDossierAdmin(root, dossierOptions(module));
  } else {
    dossierCleanup?.();
    dossierCleanup = undefined;
  }
}

let closeFiscalDashboard;
let fiscalPanel;
let fiscalWorkPage = 1;
let fiscalPortfolioPage = 1;
const fiscalPanels = {
  obrigacoes: ['Obrigações', 'Acompanhe os prazos e registre a entrega das obrigações de cada empresa.'],
  entregas: ['Entregas', 'Consulte as obrigações marcadas como entregues pela equipe.'],
  carteira: ['Minha Carteira', 'Consulte as empresas às quais você tem acesso no Fiscal.'],
};

let closeFiscalArea;
let fiscalAreaPanel;
function showFiscalPanel(panel) {
  const area = !['overview', 'obrigacoes', 'entregas', 'carteira'].includes(panel) && fiscalNavigationPanel(panel);
  $('fiscalArea').hidden = !area;
  if (fiscalAreaPanel !== panel || !area) {
    closeFiscalArea?.();
    closeFiscalArea = undefined;
    fiscalAreaPanel = undefined;
  }
  if (area) {
    document.title = area.label + ' · Fiscal | Central Maximum';
    if (!closeFiscalArea) {
      fiscalAreaPanel = panel;
      closeFiscalArea = !panel.startsWith('notas-') && !['clientes', 'certificados'].includes(panel) && canUse('fiscal', 'fiscalDocumentsRead')
        ? mountGobFiscalPortfolio($('fiscalArea'), { panel, request, fiscalCompanyUrl, onUnauthorized: displayError })
        : mountFiscalArea($('fiscalArea'), {
        panel: area, request, clientUrl, canOpenClients: canResource('clients'),
        canRead: canUse('fiscal', 'fiscalDocumentsRead'), canReadWork: canUse('fiscal', 'workItemRead'),
        goTo: value => sectorNavigation.selectPanel(value), onUnauthorized: displayError,
      });
    }
  }
  if (panel !== fiscalPanel) fiscalWorkPage = 1;
  fiscalPanel = panel;
  const dashboard = $('fiscalDashboard');
  dashboard.hidden = panel !== 'overview';
  if (!dashboard.hidden) {
    document.title = 'Painel Tributário · Fiscal | Central Maximum';
    closeFiscalDashboard ??= mountFiscalDashboard(dashboard, {
      request, clientDocumentLabel, clientUrl,
      canRead: canUse('fiscal', 'fiscalDocumentsRead'),
      canReadWork: canUse('fiscal', 'workItemRead'),
      goTo: area => sectorNavigation.selectPanel(area),
      onUnauthorized: displayError,
    });
  } else if (closeFiscalDashboard) {
    closeFiscalDashboard();
    closeFiscalDashboard = undefined;
  }
  const work = panel === 'obrigacoes' || panel === 'entregas';
  $('fiscalWorkBoard').hidden = !work;
  $('newFiscalObligation').hidden = panel !== 'obrigacoes' || !canUse('fiscal', 'workItemCreate');
  $('fiscalHeading').hidden = !fiscalPanels[panel];
  $('fiscalPortfolio').hidden = panel !== 'carteira';
  if (state.view === 'fiscal' && !isAdmin()) {
    if (panel === 'carteira' && canUse('fiscal', 'fiscalDocumentsRead')) $('railCompanies').setAttribute('aria-current', 'page');
    else $('railCompanies').removeAttribute('aria-current');
  }
  if (fiscalPanels[panel]) {
    const [title, description] = fiscalPanels[panel];
    $('fiscalTitle').textContent = title;
    $('fiscalPanelDescription').textContent = description;
    document.title = title + ' · Fiscal | Central Maximum';
  }
  if (work && canUse('fiscal', 'workItemRead')) void loadFiscalWork();
  if (panel === 'carteira' && canUse('fiscal', 'fiscalDocumentsRead')) void loadFiscalDocuments().catch(displayError);
}

let fiscalWorkRequest = 0;
async function loadFiscalWork() {
  const panel = fiscalPanel;
  if (!['obrigacoes', 'entregas'].includes(panel) || !canUse('fiscal', 'workItemRead')) return;
  const serial = ++fiscalWorkRequest;
  const current = () => serial === fiscalWorkRequest && state.view === 'fiscal' && fiscalPanel === panel;
  const page = fiscalWorkPage;
  const company = $('fiscalWorkCompany').value;
  const query = new URLSearchParams({ module: 'fiscal', lista: panel, page });
  if (company) query.set('companyCnpj', company);
  const target = $('fiscalWorkList');
  target.replaceChildren(node('p', 'pagination-note', 'Carregando…'));
  $('fiscalWorkPager').hidden = true;
  try {
    const data = await request('/work-items?' + query);
    if (!current()) return;
    const linkedId = new URLSearchParams(location.search).get('atividade');
    const items = data.items;
    if (page === 1 && !company && /^[a-f0-9-]{36}$/i.test(linkedId || '') && !items.some(item => item.id === linkedId)) {
      const linked = await request('/work-items/' + encodeURIComponent(linkedId)).catch(error => {
        if (![403, 404].includes(error.status)) throw error;
      });
      if (!current()) return;
      if (linked?.item.module === 'fiscal' && (linked.item.status === 'done') === (panel === 'entregas')) items.unshift(linked.item);
    }
    if (!items.length && page > 1) {
      fiscalWorkPage--;
      return loadFiscalWork();
    }
    target.replaceChildren();
    for (const item of items) {
      const row = node('div', 'list-row');
      if (item.id === linkedId) row.classList.add('work-item-highlight');
      const main = node('div', 'list-row-main');
      const info = node('div');
      const companyLabel = node('span', '', companyName(item.companyCnpj));
      companyLabel.dataset.companyName = item.companyCnpj;
      const meta = node('div', 'task-meta');
      meta.append(companyLabel, node('span', '', item.dueAt ? 'Prazo ' + dateLabel(item.dueAt) : 'Sem prazo'));
      if (panel === 'entregas' && item.updatedAt) meta.append(node('span', '', 'Atualizada em ' + dateLabel(item.updatedAt)));
      info.append(node('strong', '', item.title), meta);
      if (item.description) info.append(node('p', 'task-description', item.description));
      main.append(info);
      const actions = node('div', 'work-filter');
      actions.append(node('span', 'task-status ' + item.status, item.status === 'done' ? 'Entregue' : taskStatusLabels[item.status]));
      const changeStatus = (label, status) => {
        const control = node('button', 'button button-quiet', label);
        control.type = 'button';
        control.addEventListener('click', async () => {
          for (const button of actions.querySelectorAll('button')) button.disabled = true;
          try {
            await request('/work-items/' + encodeURIComponent(item.id), { method: 'PATCH', body: { status } });
            if (current()) await loadFiscalWork();
          } catch (error) {
            for (const button of actions.querySelectorAll('button')) button.disabled = false;
            displayError(error);
          }
        });
        actions.append(control);
      };
      if (canUse('fiscal', 'workItemUpdate')) {
        if (item.status === 'done') changeStatus('Reabrir obrigação', 'open');
        else {
          if (item.status === 'open') changeStatus('Iniciar', 'in_progress');
          changeStatus('Registrar entrega', 'done');
        }
      }
      row.append(main, actions);
      target.append(row);
    }
    if (!items.length) appendEmpty(target, panel === 'entregas' ? 'Nenhuma entrega registrada' : 'Nenhuma obrigação em aberto',
      company ? 'Experimente selecionar outra empresa.' : panel === 'entregas' ? 'As obrigações marcadas como entregues aparecem aqui.' : 'As obrigações abertas e em andamento aparecem aqui.');
    $('fiscalWorkPager').hidden = page === 1 && !data.hasMore;
    $('fiscalWorkPage').textContent = 'Página ' + page;
    $('fiscalWorkPrev').disabled = page === 1;
    $('fiscalWorkNext').disabled = !data.hasMore;
    const linked = target.querySelector('.work-item-highlight');
    if (linked && target.dataset.linkViewed !== linkedId) {
      target.dataset.linkViewed = linkedId;
      linked.scrollIntoView({ block: 'center' });
    }
  } catch (error) {
    if (!current()) return;
    appendEmpty(target, 'Não foi possível carregar a lista', error.message);
    target.append(summaryButton('Tentar novamente', () => void loadFiscalWork()));
    if (error.status === 401) displayError(error);
  }
}

let closeSuccessClients;
function showCustomerSuccessPanel(panel) {
  closeSuccessClients?.();
  closeSuccessClients=undefined;
  showDossierPanel('sucesso-do-cliente', panel);
  $('customerSuccessHeading').hidden = true;
  $('dossierShortcut').hidden = true;
  const root = $('successWorkspace');
  root.replaceChildren();
  if (panel === 'overview') mountSuccessOverview(root, { request, name: firstName(state.session.user.name),
    tasks: canUse('sucesso-do-cliente', 'workItemRead'), dossiers: canResource('dossiers', 'read', 'sucesso-do-cliente') });
  if (panel === 'clientes-sucesso' && canUse('sucesso-do-cliente', 'clientDocumentRead')) {
    closeSuccessClients=mountSuccessClients(root, {request,
      canCreate:canUse('sucesso-do-cliente','clientDocumentCreate'),
      canReview:canUse('sucesso-do-cliente','clientDocumentManage')});
  }
}

let technologyAgentPage, closeTechnologyAgents;
function showTechnologyPanel(panel) {
  const agentPage = canUse('tecnologia', 'agentRead') && (panel === AGENT_OVERVIEW || panel === AGENT_MANAGE && canUse('tecnologia', 'agentManage')) ? panel : null;
  if (technologyAgentPage !== agentPage) {
    closeTechnologyAgents?.();
    closeTechnologyAgents = undefined;
    const agentRoot = $('technologyAgents');
    agentRoot.hidden = !agentPage;
    technologyAgentPage = agentPage;
    if (agentPage) closeTechnologyAgents = mountTechnologyAgents(agentRoot, {
      page: agentPage, request, onAuthError: displayError, canManage: canUse('tecnologia', 'agentManage'),
      canReadFiscal: canUse('fiscal', 'fiscalDocumentsRead'),
      navigate: value => sectorNavigation.selectPanel(value), onChange: () => { if (isAdmin()) void loadAgents().catch(displayError); },
    });
  }
  if (agentPage) document.title = (agentPage === AGENT_MANAGE ? 'Gerenciar agentes' : 'Visão geral dos agentes') + ' | Tecnologia';
  const active = panel === 'notifications' && canUse('tecnologia', 'smtpManage');
  const overview = panel === 'overview';
  const appOpen = panel === 'app-cliente' && canUse('tecnologia', 'clientAppManage');
  if (appOpen) {
    const appRoot = $('technologyClientApp');
    appRoot.hidden = false;
    document.title = 'APP Cliente | Tecnologia';
    cleanupTechClientApp ??= mountTechClientApp(appRoot, {request, openAccess: client => clientWizard.openAccess(client)});
  } else closeTechClientApp();
  $('technologyHeading').hidden = Boolean(agentPage) || active || appOpen;
  $('technologyOverview').hidden = !overview || !canUse('tecnologia', 'workItemRead');
  $('technologyRestricted').hidden = !overview || canUse('tecnologia', 'workItemRead');
  $('smtpShortcut').hidden = !overview || !canUse('tecnologia', 'smtpManage');
  const root = $('smtpNotifications');
  root.hidden = !active;
  if (active) {
    document.title = 'Notificações e envios | Tecnologia';
    if (!smtpWorkspace) {
      smtpWorkspace = mountSmtpNotifications(root, { request, onAuthError: displayError });
      smtpWorkspace.open();
    }
  } else if (smtpWorkspace) {
    smtpWorkspace.close();
    smtpWorkspace = undefined;
  }
}

let rhWorkspace;
let activeRhView;

function showRhPanel(panel) {
  $('rhOverview').hidden = panel !== 'overview';
  const section = rhNavigation({
    session: state.session, clubMood: canUse('rh', 'clubMoodRead'), activities: canUse('rh', 'workItemRead'),
  }).find(item => item.id === panel);
  const view = section?.view;
  if (view) document.title = section.label + ' | Recursos Humanos';
  if (view === activeRhView) return;
  rhWorkspace?.();
  rhWorkspace = undefined;
  activeRhView = view;
  const root = $('rhMood');
  root.hidden = !view;
  root.replaceChildren();
  if (!view) return;
  if (view === 'mood') {
    rhWorkspace = mountClubRhMood(root, { request, onAuthError: displayError });
    return;
  }
  const workspace = node('div', 'maxhub maxhub-workspace');
  root.append(workspace);
  rhWorkspace = mountMaxHubWorkspace(workspace, {
    area: view, oversight: true, session: state.session, request, onAuthError: displayError, onProfileChange: syncProfileAvatar,
  });
}

let activeMarketingPanel;
let marketingCleanup;
let marketingLinkedItem;
let marketingCrm;
let recentMarketingRequest = 0;
let marketingPlanner;
let marketingCountdown;

function closeMarketingCountdown() {
  marketingCountdown?.close();
  marketingCountdown = undefined;
}

function openMarketingCalendar(item) {
  const url = new URL(location.href);
  url.searchParams.delete('aba');
  url.searchParams.set('painel', 'calendar');
  url.searchParams.set('data', publicationDateParts(item?.scheduledAt).date || publicationToday());
  if (item?.id) url.searchParams.set('post', item.id); else url.searchParams.delete('post');
  for (const key of ['atividade', 'novoPost', 'agenda']) url.searchParams.delete(key);
  history.pushState(null, '', url);
  sectorNavigation.syncLocation();
}

function syncMarketingCountdown(active) {
  if (!active || !state.session || !canUse('marketing', 'workItemRead')) { closeMarketingCountdown(); return; }
  marketingCountdown ??= mountMarketingCountdown($('marketingCountdown'), {
    request, onOpen: openMarketingCalendar, onAuthError: displayError,
  });
}

function openMarketingPostTask(id, date) {
  const url = new URL(location.href);
  url.searchParams.delete('aba');
  url.searchParams.set('painel', 'tasks');
  for (const key of ['data', 'post', 'agenda', 'atividade', 'novoPost']) url.searchParams.delete(key);
  if (id) url.searchParams.set('atividade', id);
  if (validPublicationDate(date)) url.searchParams.set('novoPost', date);
  history.pushState(null, '', url);
  sectorNavigation.syncLocation();
}

function rememberMarketingCalendar({ date, view, post }) {
  const url = new URL(location.href);
  url.searchParams.set('data', date);
  url.searchParams.set('agenda', view || 'day');
  if (post) url.searchParams.set('post', post); else url.searchParams.delete('post');
  history.replaceState(null, '', url);
  marketingLinkedItem = 'calendar:' + [date, post || '', view || 'day'].join(':');
}

const CRM_PAGE = /^(?:nova|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

function openCrmPageEditor(id, { kind = 'landing', template = '' } = {}) {
  if (!canUse('marketing', 'marketingCrmManage')) return;
  const url = new URL(location.href);
  url.searchParams.set('pagina', id || 'nova');
  url.searchParams.set('crm', 'paginas');
  if (!id && kind === 'unsubscribe') url.searchParams.set('tipo', 'descadastro');
  else if (!id && kind === 'email') url.searchParams.set('tipo', 'email');
  else url.searchParams.delete('tipo');
  if (!id && /^[a-z0-9-]{1,80}$/.test(template)) url.searchParams.set('modelo', template);
  else url.searchParams.delete('modelo');
  history.pushState(null, '', url);
  showMarketingPanel('crm');
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function returnToCrmPages() {
  sectorNavigation.selectCrmSection('landings', { replace: true });
}

function retainCrmEditorAddress(page) {
  const url = new URL(location.href);
  if (!CRM_PAGE.test(page?.id || '') || url.searchParams.get('pagina') === page.id) return;
  url.searchParams.set('pagina', page.id);
  url.searchParams.delete('tipo');
  url.searchParams.delete('modelo');
  history.replaceState(null, '', url);
  marketingLinkedItem = `editor:${page.id}`;
}

function showMarketingPanel(panel) {
  const containers = { overview: 'marketingOverview', calendar: 'marketingCalendar', tasks: 'marketingTasks', metrics: 'marketingMetrics', crm: 'marketingCrm', stories:'marketingStories', instagram:'marketingInstagram', editor: 'crmPageEditor' };
  const query = new URLSearchParams(location.search);
  const pageId = panel === 'crm' && canUse('marketing', 'marketingCrmManage') ? query.get('pagina') : null;
  const screen = CRM_PAGE.test(pageId || '') ? 'editor' : panel;
  const kind = pageId === 'nova' && query.get('tipo') === 'descadastro' ? 'unsubscribe'
    : pageId === 'nova' && query.get('tipo') === 'email' ? 'email' : 'landing';
  const crmLocation = crmSectionFromQuery(query);
  const taskId = screen === 'tasks' ? query.get('atividade') : null;
  const newPostDate = screen === 'tasks' && validPublicationDate(query.get('novoPost')) ? query.get('novoPost') : null;
  const calendarScreen = ['overview', 'calendar'].includes(screen);
  const calendarView = query.get('agenda') || (screen === 'calendar' && !query.get('post') ? 'month' : 'day');
  const linkedItemId = screen === 'editor' ? `editor:${pageId}${kind === 'unsubscribe' ? ':unsubscribe' : ''}`
    : screen === 'tasks' ? (newPostDate ? 'new:' + newPostDate : taskId)
      : calendarScreen ? 'calendar:' + [query.get('data') || publicationToday(), query.get('post') || '', calendarView].join(':') : null;
  if (screen === 'editor') document.title = 'Editor de páginas | Central Maximum';
  else if (screen === 'calendar') document.title = 'Calendário de postagens | Central Maximum';
  else if (screen === 'crm') document.title = 'CRM de Marketing | Central Maximum';
  else if (screen === 'instagram') document.title = 'Instagram | Marketing · Central Maximum';
  if (screen === activeMarketingPanel && linkedItemId === marketingLinkedItem) {
    if (screen === 'crm') marketingCrm?.selectSection(crmLocation);
    return;
  }
  marketingCleanup?.();
  marketingCleanup = undefined;
  marketingCrm = undefined;
  marketingPlanner = undefined;
  activeMarketingPanel = screen;
  marketingLinkedItem = linkedItemId;
  for (const [key, id] of Object.entries(containers)) $(id).hidden = key !== screen;
  $('appView').toggleAttribute('data-crm-editor', screen === 'editor');
  recentMarketingRequest += 1;
  const canCreate = canUse('marketing', 'workItemCreate');
  const canUpdate = canUse('marketing', 'workItemUpdate');
  if (calendarScreen && canUse('marketing', 'workItemRead')) {
    const root = $(screen === 'overview' ? 'marketingOverviewCalendar' : 'marketingCalendar');
    root.hidden = false;
    marketingPlanner = mountMarketingCalendar(root, {
      request, canCreate, canUpdate, onAuthError: displayError,
      initialDate: query.get('data'), initialView: calendarView, initialPostId: query.get('post'), compact: screen === 'overview',
      onLocationChange: rememberMarketingCalendar,
      onCreate: date => openMarketingPostTask(null, date),
      onOpenTask: id => openMarketingPostTask(id),
    });
    const calendar = marketingPlanner;
    marketingCleanup = () => calendar.close();
  }
  if (screen === 'overview' && canUse('marketing', 'workItemRead')) void loadMarketingRecent(recentMarketingRequest);
  if (screen === 'tasks') marketingCleanup = mountMarketingTasks($('marketingTasks'), {
    request, canCreate, canUpdate, companies: () => state.companies, canReassignCompany: isAdmin(), linkedItemId: taskId,
    newPublication: newPostDate ? { date: newPostDate } : null,
    onChange: () => void loadDashboard().catch(displayError),
  });
  if (newPostDate) {
    const url = new URL(location.href);
    url.searchParams.delete('novoPost');
    history.replaceState(null, '', url);
    marketingLinkedItem = taskId;
  }
  if (screen === 'metrics') {
    const metrics = mountMarketingMetrics($('marketingMetrics'), { request, canCreate, canUpdate, onAuthError: displayError });
    metrics.open();
    marketingCleanup = () => metrics.close();
  }
  if (screen === 'crm') {
    const crm = mountMarketingCrm($('marketingCrm'), {
      request, onAuthError: displayError, onOpenPage: openCrmPageEditor,
      onSectionChange: ({ section, campaignView }) => sectorNavigation.selectCrmSection(section, { campaignView, retainFocus: true }),
    });
    const canManage = canUse('marketing', 'marketingCrmManage');
    crm.open({ canCreate: canManage, canUpdate: canManage, ...crmLocation });
    marketingCrm = crm;
    marketingCleanup = () => crm.close();
  }
  if (screen === 'stories') {
    marketingCleanup = mountMarketingStories($('marketingStories'), {
      request,canEdit:canUse('marketing','marketingStoryManage'),onAuthError:displayError,
    });
  }
  if (screen === 'instagram') {
    const instagram = mountMarketingInstagram($('marketingInstagram'), {
      request, canManage: canUse('marketing', 'marketingInstagramManage'), onAuthError: displayError,
    });
    marketingCleanup = () => instagram.dispose();
  }
  if (screen === 'editor') {
    const builder = mountCrmPageBuilder($('crmPageEditor'), {
      request, onBack: returnToCrmPages, onAuthError: displayError, onSaved: retainCrmEditorAddress,
    });
    builder.open({ id: pageId === 'nova' ? null : pageId, canEdit: true, kind,
      template: pageId === 'nova' ? query.get('modelo') || '' : '' });
    marketingCleanup = () => builder.close();
  }
}

async function loadMarketingRecent(sequence) {
  const list = $('marketingRecentItems');
  list.replaceChildren(node('p', 'muted', 'Carregando tarefas…'));
  try {
    const { items } = await request('/work-items?module=marketing');
    if (sequence !== recentMarketingRequest) return;
    if (!items?.length) return list.replaceChildren(node('p', 'muted', 'Nenhuma tarefa disponível.'));
    list.replaceChildren(...items.slice(0, 5).map((item) => {
      const row = node('a', 'marketing-recent-item');
      row.href = `/setor/marketing?painel=tasks&atividade=${encodeURIComponent(item.id)}`;
      const labels = node('div');
      labels.append(node('strong', '', item.title), node('span', '', dateLabel(item.dueAt)));
      row.append(labels, node('span', 'marketing-task-state', MARKETING_TASK_STATUSES[item.status] || item.status));
      return row;
    }));
  } catch (error) {
    if (sequence !== recentMarketingRequest) return;
    if (error.status === 401) displayError(error);
    else list.replaceChildren(node('p', 'muted', 'Não foi possível carregar as tarefas recentes.'));
  }
}
function openMenu() {
  $('sidebar').classList.add('open');
  $('menuBackdrop').hidden = false;
  $('openMenu').setAttribute('aria-expanded', 'true');
  const nav = $('companyModuleSidebar');
  if (!nav.hidden) (nav.querySelector('[aria-current]') || nav.querySelector('a'))?.focus();
}
function closeMenu() { $('sidebar').classList.remove('open'); $('menuBackdrop').hidden = true; $('openMenu').setAttribute('aria-expanded', 'false'); }

function renderModuleCards() {
  const target = $('moduleCards');
  target.replaceChildren();
  const accessible = modules.filter((module) => canView(module.id));
  if (!accessible.length) return appendEmpty(target, 'Nenhum módulo liberado', 'Peça ao administrador acesso às áreas da sua carteira.', '◈');
  for (const module of accessible) {
    const tile = node('a', 'portal-tile');
    tile.href = viewUrl(module.id);
    tile.setAttribute('aria-label', `Abrir ${module.label}`);
    const icon = node('span', 'portal-tile-icon');
    const glyph = node('i', `bi bi-${module.icon}`);
    const arrow = node('i', 'bi bi-arrow-up-right portal-tile-arrow');
    icon.setAttribute('aria-hidden', 'true');
    arrow.setAttribute('aria-hidden', 'true');
    icon.append(glyph);
    tile.append(icon, arrow, node('span', 'portal-tile-label', module.label));
    target.append(tile);
  }
}
async function loadDashboard() {
  const data = await request('/dashboard');
  const metrics = data.metrics || {};
  $('statCompanies').textContent = Number.isFinite(metrics.companies) ? String(metrics.companies) : '—';
  $('statDocuments').textContent = Number.isFinite(metrics.documents) ? String(metrics.documents) : '—';
  $('statRequests').textContent = Number.isFinite(metrics.workItemsOpen) ? String(metrics.workItemsOpen) : '—';
  $('statAgents').textContent = Number.isFinite(metrics.agentsOnline) ? String(metrics.agentsOnline) : '—';
  const openItems = Number.isFinite(metrics.workItemsOpen) ? metrics.workItemsOpen : null;
  if (openItems !== null) {
    $('homeWorkAlerts').textContent = openItems === 0 ? 'Sem atividades abertas' : `${openItems} ${openItems === 1 ? 'atividade aberta' : 'atividades abertas'}`;
    $('homeWorkAlertDescription').textContent = 'Total dos módulos que você pode consultar.';
  } else {
    $('homeWorkAlerts').textContent = 'Atividades indisponíveis';
  }
  $('dashboardFreshness').textContent = 'Atualizado agora';
}
async function loadStorage() {
  const info = await request('/storage');
  if (!isAdmin()) return;
  const size = Number(info.bytes);
  const megabytes = Number.isFinite(size) ? size / 1024 / 1024 : NaN;
  $('storageUsage').textContent = Number.isFinite(megabytes)
    ? `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(megabytes)} MB`
    : 'Indisponível';
  $('storageDescription').textContent = `${info.tableCount || 0} tabelas · dados e índices · medição aproximada`;
}
function fillCompanySelect(select, allOption) {
  const old = select.value;
  select.replaceChildren();
  if (allOption) select.append(new Option('Todas as empresas', ''));
  else select.append(new Option(select === $('workItemCompany') && internalActivityModules.has($('workItemForm').dataset.module) ? 'Atividade interna' : 'Selecione a empresa', ''));
  for (const company of state.companies) select.append(new Option(`${company.name} · ${cnpjLabel(company.cnpj)}`, company.cnpj));
  if (old && state.companies.some((company) => company.cnpj === old)) select.value = old;
}
function fillAgentCompanyOptions() {
  const target = $('agentCompanyOptions');
  target.replaceChildren();
  if (!state.companies.length) {
    target.append(node('small', '', 'Cadastre empresas antes de vincular um agente.'));
    updateAgentPairCount();
    return;
  }
  for (const company of state.companies) {
    const label = node('label');
    const input = node('input');
    input.type = 'checkbox';
    input.name = 'agentCompany';
    input.value = company.cnpj;
    label.append(input, node('span', '', `${company.name} · ${cnpjLabel(company.cnpj)}`));
    target.append(label);
  }
  updateAgentPairCount();
}
function updateAgentPairCount() {
  const companies = document.querySelectorAll('#agentCompanyOptions input:checked').length;
  const sources = document.querySelectorAll('#agentForm input[name="agentSource"]:checked').length;
  const count = companies * sources;
  $('agentPairCount').textContent = count ? `${companies} ${companies === 1 ? 'empresa' : 'empresas'} × ${sources} ${sources === 1 ? 'fonte' : 'fontes'} = ${count} ${count === 1 ? 'vínculo' : 'vínculos'}` : 'Selecione pelo menos uma empresa e uma fonte.';
}
async function loadCompanies() {
  const session = state.session;
  const data = await request('/companies');
  if (state.session !== session) return;
  state.companies = Array.isArray(data.companies) ? data.companies : [];
  renderFiscalCompanyQuickList();
  if (state.view === 'company-detail') {
    if (!state.companies.some((company) => company.cnpj === state.selectedCompanyCnpj)) navigate(canResource('clients') ? 'companies' : 'fiscal');
    else updateCompanyHeading();
  }
  for (const id of ['workItemCompany', 'fiscalCompanyFilter', 'fiscalWorkCompany']) fillCompanySelect($(id), id !== 'workItemCompany');
  for (const label of $('fiscalWorkList').querySelectorAll('[data-company-name]')) label.textContent = companyName(label.dataset.companyName);
  if ($('userDialog').open) editPortfolio.render();
  if ($('userWizardDialog').open) newPortfolio.render();
  fillAgentCompanyOptions();
}
function clientDocumentKind(client) {
  return ({pf:'CPF', caepf:'CAEPF', pj:'CNPJ'})[client?.type] || 'Documento';
}
function clientDocumentLabel(document) {
  const value = String(document || '');
  return value.length === 11
    ? value.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
    : value.replace(/^([A-Z0-9]{2})([A-Z0-9]{3})([A-Z0-9]{3})([A-Z0-9]{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}
function fiscalCnpj(client) {
  return client?.type === 'pj' && /^\d{14}$/.test(client.document) ? client.document : null;
}
function normalizedClientSearch(value = '') {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}
const directoryPageSize = 25;
let directoryPage = 1;
let clientListRequest = 0;
async function loadClients() {
  const current = state.session;
  const serial = ++clientListRequest;
  try {
    const data = await request('/clients');
    if (current !== state.session || serial !== clientListRequest) return;
    state.clients = data.clients;
    fillGroupFilter($('companyGroupFilter'), data.clients);
    state.clientDirectoryPermissions = data.permissions || {};
    formError('clientListError', '');
    renderCompanies();
  } catch (error) {
    if (current !== state.session || serial !== clientListRequest || state.view !== 'companies') return;
    if (error.status === 401) displayError(error);
    else {
      if (error.status === 403) {
        state.clients = [];
        state.clientDirectoryPermissions = {};
        fillGroupFilter($('companyGroupFilter'), []);
        renderCompanies();
      }
      formError('clientListError', error.message);
      $('clientListRetry').hidden = false;
    }
  }
}
function renderCompanies() {
  const base = state.clients;
  if (!base) return;
  $('clientListRetry').hidden = true;
  const text = normalizedClientSearch($('companySearch').value.trim());
  const document = text.replace(/[.\s/-]/g, '');
  const selectedGroup = $('companyGroupFilter').value;
  const clients = base.filter(client => matchesCompanyGroup(client, selectedGroup) && (
    [client.name, client.nickname, client.legalName, client.tradeName, ...companyGroups(client)].some(name => normalizedClientSearch(name || '').includes(text))
    || normalizedClientSearch(String(client.code ?? '')).includes(text)
    || (document && client.document.toLowerCase().replace(/[.\s/-]/g, '').includes(document))));
  const direction = $('companyOrder').value === 'desc' ? -1 : 1;
  clients.sort((a, b) => direction * a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  $('companiesCount').textContent = `${clients.length} ${clients.length === 1 ? 'cliente' : 'clientes'}`;
  const pages = Math.max(1, Math.ceil(clients.length / directoryPageSize));
  directoryPage = Math.min(directoryPage, pages);
  $('companyDirectoryPager').hidden = pages === 1;
  $('companyPageNumber').textContent = `Página ${directoryPage} de ${pages}`;
  $('companyPagePrev').disabled = directoryPage === 1;
  $('companyPageNext').disabled = directoryPage === pages;
  const target = $('companiesList');
  target.replaceChildren();
  if (!clients.length) return appendEmpty(target, base.length ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado',
    base.length ? 'Tente outro grupo ou termo de busca.' : 'Nenhuma empresa disponível na sua carteira.', '▥');
  const offset = (directoryPage - 1) * directoryPageSize;
  for (const client of clients.slice(offset, offset + directoryPageSize)) {
    const href = state.directoryModule ? clientUrl(client.id, 'modulos', state.directoryModule) : clientUrl(client.id);
    target.append(companyDirectory.row(client, clientDocumentKind(client) + ' ' + clientDocumentLabel(client.document), href));
  }
}
function renderFiscalCompanyQuickList() {
  const target = $('fiscalCompanyQuickList');
  $('fiscalPortfolioPager').hidden = true;
  target.replaceChildren();
  if (!state.companies.length) return appendEmpty(target, 'Nenhuma empresa na carteira', 'Cadastre uma empresa ou peça acesso ao administrador para acompanhar suas NFS-e.', '▥');
  const query = $('fiscalCompanyLookup').value.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const digits = query.replace(/\D/g, '');
  const companies = state.companies.filter(({ name, cnpj }) => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().includes(query)
    || (digits && /^[\d.\s/-]+$/.test(query) && cnpj.includes(digits)));
  if (!companies.length) return appendEmpty(target, 'Nenhuma empresa encontrada', 'Busque por outro nome ou CNPJ.', '▥');
  const pageSize = 20;
  const pages = Math.ceil(companies.length / pageSize);
  fiscalPortfolioPage = Math.max(1, Math.min(pages, fiscalPortfolioPage));
  const start = (fiscalPortfolioPage - 1) * pageSize;
  for (const company of companies.slice(start, start + pageSize)) {
    const row = node('div', 'list-row');
    const main = node('div', 'list-row-main');
    const info = node('div');
    info.append(node('strong', '', company.name), node('small', '', cnpjLabel(company.cnpj)));
    main.append(node('span', 'row-avatar teal', initials(company.name)), info);
    row.append(main);
    if (canUse('fiscal', 'fiscalDocumentsRead')) {
      const link = node('a', 'text-button', 'Abrir Fiscal ↗');
      link.href = clientUrl(company.cnpj, 'modulos', 'fiscal');
      row.append(link);
    }
    target.append(row);
  }
  $('fiscalPortfolioPager').hidden = pages < 2;
  $('fiscalPortfolioPage').textContent = `Página ${fiscalPortfolioPage} de ${pages} · ${companies.length} empresas`;
  $('fiscalPortfolioPrev').disabled = fiscalPortfolioPage <= 1;
  $('fiscalPortfolioNext').disabled = fiscalPortfolioPage >= pages;
}
let activeClient;
let clientRequest = 0;
let disposeApplication;
let disposeConsultation;
let disposeFiscalWorkspace;
function closeFiscalWorkspace() {
  disposeFiscalWorkspace?.();
  disposeFiscalWorkspace = undefined;
  fiscalCompanySelection = undefined;
}
let fiscalCompanySelection;
function showCompanyFiscalPanel(panel, fallbackRoute) {
  const current = parseCompanyRoute(viewFromLocation());
  if (current?.view === 'client-fiscal' && current.key !== fallbackRoute.key) { closeFiscalWorkspace(); return; }
  const route = current?.view === 'client-fiscal' && current.key === fallbackRoute.key ? current : fallbackRoute;
  state.clientRoute = route;
  const selection = [route.key, panel, route.tab, route.period?.from, route.period?.to, route.noteKey].join('|');
  if (fiscalCompanySelection === selection && disposeFiscalWorkspace) return;
  closeFiscalWorkspace();
  fiscalCompanySelection = selection;
  disposeFiscalWorkspace = mountFiscalCompanyWorkspace($('view-client-fiscal'), {
    key: route.key, panel, tab: route.tab, period: route.period, noteKey: route.noteKey, request, admin: isAdmin(),
    canReadWork: canUse('fiscal', 'workItemRead'), onSessionExpired: displayError,
    onEditCompany: client => { if (canResource('clients', 'read') && canResource('clients', 'edit')) clientWizard.open(client); },
    onNavigate: value => sectorNavigation.selectPanel(value),
    onCompany: company => {
      if (state.view !== 'client-fiscal' || fiscalCompanySelection !== selection) return;
      $('sectorSubnavTitle').textContent = 'Fiscal · ' + company.name;
    },
  });
}
function disposeCompanyApp() {
  disposeConsultation?.();
  disposeConsultation = undefined;
  disposeApplication?.();
  disposeApplication = undefined;
}

function renderClientStep() {
  const { client, fiscal } = activeClient;
  const { step, module } = state.clientRoute;
  if (!$('clientLinkPanel').hidden) $('clientLinkValue').value = new URL(clientUrl(client.id, step, module), location.origin).href;
  for (const link of $('clientSteps').querySelectorAll('[data-step]')) {
    link.hidden = link.dataset.step !== 'dados' && !isAdmin();
    link.href = clientUrl(client.id, link.dataset.step);
    if (link.dataset.step === step) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  }
  $('clientDataStep').hidden = step !== 'dados';
  $('clientModulesStep').hidden = step !== 'modulos';
  $('clientApplicationStep').hidden = step !== 'aplicativo';
  if (step === 'aplicativo') {
    disposeApplication ??= mountTechClientApp($('clientApplicationStep'), {
      request, clientId: client.id, openAccess: item => clientWizard.openAccess(item),
      onModulesSaved: modules => { client.modules = modules; showClientProfile(client); },
    });
  } else disposeCompanyApp();
  if (step !== 'modulos') {
    disposeConsultation?.();
    disposeConsultation = undefined;
    $('clientConsultations').replaceChildren();
    return;
  }
  disposeConsultation = renderConsultations($('clientConsultations'), { client, module, fiscal, request });
  $('clientRecentNotes').hidden = !!module || !fiscal;
  if (!module && fiscal && canUse('fiscal', 'fiscalDocumentsRead') && !activeClient.notesStarted) {
    activeClient.notesStarted = true;
    void loadClientNotes(fiscal, activeClient.key, clientRequest);
  }
}

const clientIsVisible = (key) => canResource('clients') && state.view === 'client-detail' && state.selectedClientKey === key;

function showClientProfile(client) {
  const target = $('clientProfile');
  renderClientProfile(target, client);
  if (isAdmin() && client?.id) mountCompanySource(target, client.id, request);
}

function renderClientHeading(client) {
  const fiscal = fiscalCnpj(client);
  const kind = clientDocumentKind(client);
  $('clientDetailTitle').textContent = client?.name || 'Ficha do cliente';
  $('clientDetailCnpj').textContent = client ? `${kind} ${clientDocumentLabel(client.document)}` : '';
  $('clientDetailCnpj').hidden = !client;
  $('clientDetailActions').hidden = !client;
  $('clientDetailContent').hidden = !client;
  $('clientRecentNotes').hidden = true;
  $('clientProfile').replaceChildren();
  if (!client) return;
  $('clientRecordDocumentLabel').textContent = kind;
  $('clientRecordCnpj').textContent = clientDocumentLabel(client.document);
  $('clientRecordSince').textContent = client.createdAt ? dateLabel(client.createdAt) : 'Não informada';
  $('clientDetailStatus').className = `status-pill ${client.active === false ? 'status-warning' : 'status-ok'}`;
  $('clientDetailStatus').textContent = client.active === false ? 'Inativo' : 'Ativo';
  $('clientFiscalSyncButton').hidden = !isAdmin() || !fiscal || client.active === false;
  $('clientEditButton').hidden = !canResource('clients', 'edit');
  $('clientFiscalLink').hidden = !isAdmin() && !canUse('fiscal', 'fiscalDocumentsRead');
  $('clientStaffPortfolio').hidden = !fiscal || !isAdmin();
  $('clientFiscalLink').href = clientUrl(client.id, 'modulos', 'fiscal');
  showClientProfile(client);
}

function renderClientAccessCount() {
  const count = activeClient.members.filter(member => member.active && member.hasAccess).length;
  $('clientAccessCount').textContent = count === 1 ? '1 membro com acesso' : `${count} membros com acesso`;
}

function renderClientAccess() {
  const target = $('clientAccessList');
  target.replaceChildren();
  const empty = $('clientAccessEmpty');
  if (!activeClient) { empty.hidden = true; return; }
  const { fiscal, key, members } = activeClient;
  if (!fiscal) { empty.hidden = true; return; }
  const filter = $('clientAccessSearch').value.trim().toLocaleLowerCase('pt-BR');
  const eligible = members.filter(member => member.active || (member.hasExplicitAccess ?? member.hasAccess));
  const visible = eligible.filter(member => `${member.name} ${member.email || ''}`.toLocaleLowerCase('pt-BR').includes(filter));
  empty.textContent = eligible.length ? 'Nenhuma pessoa encontrada.' : 'Nenhum membro disponível para vincular à carteira.';
  empty.hidden = visible.length > 0;
  renderClientAccessCount();
  for (const member of visible) {
    const row = node('li', 'list-row client-access-row');
    const main = node('div', 'list-row-main');
    const info = node('div', 'client-access-info');
    info.append(appendPersonName(node('strong'), member.name, member.tenureYears, member.id, member.nameBadges));
    if (member.email) info.append(node('small', '', member.email));
    if (!member.active) info.append(node('small', '', 'Usuário inativo'));
    const inherited = member.companyAccessMode === 'all';
    const explicit = member.hasExplicitAccess ?? member.hasAccess;
    info.append(node('small', '', inherited ? 'Carteira de todas as empresas' : (explicit ? 'Empresa selecionada na carteira' : 'Fora da carteira')));
    main.append(profileTrigger(node('span', 'row-avatar', initials(member.name)),member), info);
    row.append(main);
    target.append(row);
    if (inherited || !canResource('clients', 'edit')) continue;
    const action = node('button', 'button button-quiet');
    action.type = 'button';
    action.textContent = explicit ? 'Revogar acesso' : 'Conceder acesso';
    action.setAttribute('aria-label', `${action.textContent} ${explicit ? 'de' : 'para'} ${member.name}`);
    action.addEventListener('click', async () => {
      const entry = activeClient;
      if (!clientIsVisible(key) || !entry?.members.includes(member) || member.busy) return;
      member.busy = true;
      withBusy(action, true, 'Salvando…');
      try {
        const data = await request(`/companies/${fiscal}/access/${member.id}`, { method: 'PATCH', body: { hasAccess: !explicit } });
        member.hasExplicitAccess = data.hasAccess;
        member.hasAccess = member.active && data.hasAccess;
        if (clientIsVisible(key) && activeClient === entry) {
          $('clientAccessFeedback').textContent = `${data.hasAccess ? 'Acesso concedido a' : 'Acesso revogado de'} ${member.name}.`;
        }
      } catch (error) {
        if (clientIsVisible(key) && activeClient === entry) {
          displayError(error);
          if ([403, 404, 409].includes(error.status)) await loadClientDetail(key);
        }
      }
      finally {
        member.busy = false;
        if (clientIsVisible(key) && activeClient === entry) renderClientAccess();
      }
    });
    action.disabled = Boolean(member.busy);
    row.append(action);
  }
}

async function loadClientNotes(cnpj, key, serial) {
  const target = $('clientRecentNotes');
  target.hidden = false;
  target.replaceChildren(node('h2', '', 'Notas fiscais recentes'));
  const list = node('div', 'list-content');
  target.append(list);
  let page = 1;
  async function load() {
    const button = target.querySelector('button');
    if (button) button.disabled = true;
    try {
      const result = await request('/fiscal/documents?companyCnpj=' + cnpj + '&limit=5&page=' + page);
      if (serial !== clientRequest || !clientIsVisible(key)) return;
      button?.remove();
      for (const doc of result.documents) {
        const row = node('div', 'list-row');
        row.append(node('strong', '', doc.source), node('small', '', doc.documentKey || 'Sem chave informada'),
          node('small', '', doc.receivedAt ? dateLabel(doc.receivedAt) : ''));
        list.append(row);
      }
      if (!list.childElementCount) list.textContent = 'Nenhuma nota recebida para esta empresa.';
      if (result.hasMore) {
        page++;
        target.append(summaryButton('Ver mais notas', load));
      }
    } catch {
      if (serial !== clientRequest || !clientIsVisible(key)) return;
      button?.remove();
      target.append(summaryButton('Falha ao consultar. Tentar novamente', load));
    }
  }
  await load();
}

async function loadClientDetail(key) {
  const serial = ++clientRequest;
  disposeCompanyApp();
  $('clientConsultations').replaceChildren();
  $('clientRecentNotes').replaceChildren();
  $('clientAccessList').replaceChildren();
  $('clientAccessCount').textContent = '';
  $('clientAccessEmpty').hidden = true;
  activeClient = undefined;
  $('clientAccessSearch').value = '';
  $('clientLinkPanel').hidden = true;
  $('clientLinkValue').value = '';
  $('clientLinkButton').setAttribute('aria-expanded', 'false');
  $('clientAccessFeedback').textContent = '';
  $('clientDetailLoading').hidden = false;
  formError('clientDetailError', '');
  renderClientHeading();
  try {
    const { client } = await request(`/clients/${encodeURIComponent(key)}`);
    if (serial !== clientRequest || !clientIsVisible(key)) return;
    const fiscal = fiscalCnpj(client);
    activeClient = { client, fiscal, key, members: [] };
    renderCompanySidebar($('companyModuleSidebar'), key, state.clientRoute.module, state.clientRoute.step, isAdmin());
    renderClientHeading(client);
    renderClientStep();
    if (fiscal && isAdmin()) {
      const { members } = await request(`/companies/${fiscal}`);
      if (serial !== clientRequest || !clientIsVisible(key)) return;
      activeClient.members = members;
      renderClientAccess();
    }
  } catch (error) {
    if (serial === clientRequest && clientIsVisible(key)) {
      if (error.status === 401) displayError(error);
      else formError('clientDetailError', error.message);
    }
  } finally {
    if (serial === clientRequest) $('clientDetailLoading').hidden = true;
  }
}

function showClientLink() {
  const entry = activeClient;
  if (!entry || !clientIsVisible(entry.key)) return;
  const panel = $('clientLinkPanel');
  panel.hidden = !panel.hidden;
  $('clientLinkButton').setAttribute('aria-expanded', String(!panel.hidden));
  if (!panel.hidden) {
    $('clientLinkValue').value = new URL(clientUrl(entry.client.id, state.clientRoute.step, state.clientRoute.module), location.origin).href;
    $('clientLinkValue').focus();
    $('clientLinkValue').select();
  }
}

async function copyClientLink() {
  const input = $('clientLinkValue');
  try {
    await navigator.clipboard.writeText(input.value);
    notice('Link do cadastro copiado.');
  } catch {
    input.focus();
    input.select();
    notice('Use o comando de copiar para salvar o link selecionado.', 'error');
  }
}
function renderUserIdentity(user) {
  const main = node('div', 'list-row-main');
  const avatar = node('span', 'row-avatar teal', initials(user.name));
  const info = node('div');
  info.append(appendPersonName(node('strong'), user.name, user.tenureYears, user.id, user.nameBadges));
  if (user.email) info.append(node('small', '', user.email));
  if (user.username) info.append(node('small', '', user.username));
  if (user.accessPending && !user.email && !user.username) info.append(node('small', '', `Cadastro ${user.id.slice(0, 8)}`));
  main.append(profileTrigger(avatar,user), info);
  return main;
}
async function loadUsers() {
  const data = await request('/users');
  state.users = Array.isArray(data.users) ? data.users : [];
  $('usersCount').textContent = `${state.users.length} ${state.users.length === 1 ? 'usuário' : 'usuários'}`;
  const target = $('usersList');
  target.replaceChildren();
  if (!state.users.length) return appendEmpty(target, 'Nenhum usuário cadastrado', 'Crie o primeiro acesso da equipe.', '♙');
  for (const user of state.users) {
    const row = node('div', 'list-row');
    row.dataset.userId = user.id;
    const main = renderUserIdentity(user);
    const side = node('div', 'row-aside');
    side.append(node('strong', '', user.role === 'admin' ? 'Administrador' : 'Membro'));
    if (user.accessPending) side.append(node('span', 'status-pill status-warning', 'Acesso pendente'));
    const grants = Object.entries(user.moduleGrants || {}).filter(([, value]) => value).map(([key]) => allModules.find((module) => module.id === key)?.label || key);
    const companyCount = user.companyCnpjs?.length || 0;
    const portfolioLabel = user.role === 'admin' || user.companyAccessMode === 'all' ? 'Todas as empresas'
      : companyCount ? 'Carteira de ' + companyCount + (companyCount === 1 ? ' empresa' : ' empresas') : 'Carteira sem empresas';
    side.append(node('small', '', `${grants.length} módulos · ${portfolioLabel}`));
    const edit = node('button', 'text-button', 'Editar acesso');
    edit.type = 'button';
    edit.addEventListener('click', () => openUserDialog(user));
    side.append(edit);
    row.append(main, side);
    target.append(row);
  }
}
function renderUserGrants(user, target = $('userGrantOptions')) {
  target.replaceChildren();
  const editable = [...modules, ...legacyModules.filter(({ id }) => user?.moduleGrants?.[id])];
  for (const { id, label } of editable) {
    const currentGrant = user?.moduleGrants?.[id];
    const row = node('div', 'grant-module');
    row.dataset.module = id;
    const permission = node('div', 'grant-level');
    const permissionLabel = node('label', '', label);
    const level = node('select');
    level.id = `${target.id}-${id}`;
    permissionLabel.htmlFor = level.id;
    level.name = `grant-${id}`;
    level.append(new Option('Sem acesso', ''), new Option('Visualizar', 'view'), new Option('Editar', 'edit'), new Option('Gerenciar', 'manage'));
    level.value = typeof currentGrant === 'string' ? currentGrant : currentGrant?.level || '';
    permission.append(permissionLabel, level);
    const actions = node('div', 'grant-actions');
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', `Ações de ${label}`);
    for (const [action, actionLabel] of Object.entries(actionLabels)) {
      if (action.startsWith('finance') && id !== 'financeiro') continue;
      if (action.startsWith('clientDocument') && !['sucesso-do-cliente', 'diretoria'].includes(id)) continue;
      if (action === 'fiscalDocumentsRead' && id !== 'fiscal') continue;
      if (action.startsWith('marketing') && id !== 'marketing') continue;
      if (action === 'clubMoodRead' && id !== 'rh') continue;
      if (action.startsWith('dossier') && !Object.hasOwn(dossierWorkspaces, id)) continue;
      if (action.startsWith('dossierFees') && id !== 'diretoria') continue;
      if (['smtpManage', 'clientAppManage', 'agentRead', 'agentManage'].includes(action) && id !== 'tecnologia') continue;
      if (legacyModules.some(module => module.id === id) && /^(sectorTalk|whatsapp)/.test(action)) continue;
      const input = node('input');
      input.type = 'checkbox';
      input.value = action;
      input.checked = id === 'financeiro' ? financeActionChecked(currentGrant, action) : !currentGrant?.blockedActions?.includes(action);
      const entry = node('label', 'grant-action');
      entry.append(input, node('span', '', actionLabel));
      actions.append(entry);
    }
    const updateActions = () => {
      actions.hidden = !level.value;
      for (const action of actions.querySelectorAll('input')) {
        const dependsOn = actionDependencies[action.value];
        action.disabled = (editLevelActions.has(action.value) && level.value === 'view')
          || (manageLevelActions.has(action.value) && level.value !== 'manage')
          || Boolean(dependsOn && !actions.querySelector(`input[value="${dependsOn}"]`).checked);
      }
    };
    level.addEventListener('change', updateActions);
    actions.addEventListener('change', updateActions);
    updateActions();
    row.append(permission, actions);
    if (id === 'financeiro') row.append(node('p', 'muted', 'As operações na Omie precisam ser marcadas individualmente. Conexões e vínculos de clientes são exclusivos do administrador master.'));
    target.append(row);
  }
}
function updateGrantEditorRole() {
  const fullAccess = $('userRole').value === 'admin';
  $('userFullAccessNote').hidden = !fullAccess;
  showRoleGrantOptions($('userGrantOptions'), fullAccess);
  $('userCompanyGrants').hidden = fullAccess;
}

const coinsNumber = new Intl.NumberFormat('pt-BR');
const pendingCoinGrants = new Map();
let userCoinsEditor;

function currentCoinsEditor(editor) {
  return userCoinsEditor === editor && state.session === editor.session && isAdmin()
    && $('userDialog').open && $('userForm').dataset.editId === editor.userId;
}

function matchingCoinsEditor(editor) {
  const current = userCoinsEditor;
  return current && current.key === editor.key && current.session === editor.session && currentCoinsEditor(current) ? current : null;
}

function validateUserCoinsSnapshot(data, userId) {
  if (data?.user?.id !== userId || typeof data.user.active !== 'boolean'
      || !['earned', 'spent', 'balance'].every(key => Number.isSafeInteger(data.wallet?.[key]))
      || !Array.isArray(data.recentGrants)) {
    throw new Error('Não foi possível confirmar a carteira. Tente novamente para consultar o resultado.');
  }
  return data;
}

function closeUserCoinsEditor(clearPending = false) {
  userCoinsEditor = undefined;
  if (clearPending) pendingCoinGrants.clear();
  $('userCoinsFields').disabled = true;
  $('userCoinsAmount').value = '';
  $('userCoinsReason').value = '';
}

function renderUserCoinsControls(editor) {
  if (!currentCoinsEditor(editor)) return;
  const pending = pendingCoinGrants.get(editor.key);
  const ready = editor.snapshot && editor.snapshot.user.active !== false && !editor.loading;
  $('userCoinsFields').disabled = !ready || editor.busy || Boolean(pending?.busy);
  $('userCoinsAmount').disabled = Boolean(pending?.uncertain);
  $('userCoinsReason').disabled = Boolean(pending?.uncertain);
  $('userCoinsSubmit').textContent = editor.busy || pending?.busy ? 'Adicionando…' : pending?.uncertain ? 'Tentar novamente' : 'Adicionar MaxCoins';
  $('userCoinsAmount').max = String(editor.snapshot?.maxGrant || 65535);
  const amount = Number($('userCoinsAmount').value);
  const valid = Number.isInteger(amount) && amount > 0 && amount <= Number($('userCoinsAmount').max);
  $('userCoinsPreview').textContent = pending?.uncertain
    ? 'Não foi possível confirmar o resultado. Tente novamente para concluir o mesmo crédito, sem duplicar a adição.'
    : ready && valid ? `${editor.snapshot.user.name} receberá ${coinsNumber.format(amount)} MaxCoins. Saldo após o crédito: ${coinsNumber.format(editor.snapshot.wallet.balance + amount)} MaxCoins.` : '';
}

function renderUserCoinsWallet(editor, data) {
  if (!currentCoinsEditor(editor)) return;
  editor.snapshot = data;
  editor.walletRevision = (editor.walletRevision || 0) + 1;
  $('userCoinsBalance').textContent = `${coinsNumber.format(data.wallet.balance)} MaxCoins`;
  $('userCoinsTotals').textContent = `${coinsNumber.format(data.wallet.earned)} recebidos · ${coinsNumber.format(data.wallet.spent)} utilizados na loja`;
  $('userCoinsInactive').hidden = data.user.active !== false;
  const history = $('userCoinsHistoryList');
  history.replaceChildren();
  for (const grant of data.recentGrants || []) {
    const row = node('li');
    row.append(node('strong', '', `+${coinsNumber.format(grant.amount)} MaxCoins`), node('p', '', grant.reason),
      node('small', '', `${grant.actorName || 'Administrador'} · ${dateLabel(grant.createdAt)}`));
    history.append(row);
  }
  $('userCoinsHistory').hidden = !history.childElementCount;
  if (editor.userId === state.session.user.id) syncMaximumWallet(data.wallet);
}

async function loadUserCoins(editor) {
  if (!currentCoinsEditor(editor) || editor.loading) return;
  editor.loading = true;
  const revision = editor.walletRevision || 0;
  $('userCoinsRetry').hidden = true;
  formError('userCoinsError', '');
  renderUserCoinsControls(editor);
  try {
    const data = await request(`/maxhub/users/${encodeURIComponent(editor.userId)}/wallet`);
    if (!currentCoinsEditor(editor) || revision !== (editor.walletRevision || 0)) return;
    renderUserCoinsWallet(editor, validateUserCoinsSnapshot(data, editor.userId));
  } catch (error) {
    if (!currentCoinsEditor(editor) || revision !== (editor.walletRevision || 0)) return;
    if (error.status === 401) return displayError(error);
    $('userCoinsTotals').textContent = 'O saldo não pôde ser carregado.';
    formError('userCoinsError', error.message);
    $('userCoinsRetry').hidden = false;
  } finally {
    editor.loading = false;
    renderUserCoinsControls(editor);
  }
}

function openUserCoinsEditor(user) {
  closeUserCoinsEditor();
  $('userCoinsPanel').hidden = !isAdmin();
  if (!isAdmin()) return;
  const editor = userCoinsEditor = { userId: user.id, session: state.session, key: `${state.session.user.id}:${user.id}`, busy: false, loading: false, snapshot: null };
  const pending = pendingCoinGrants.get(editor.key);
  $('userCoinsAmount').value = pending ? String(pending.amount) : '';
  $('userCoinsReason').value = pending?.reason || '';
  $('userCoinsBalance').textContent = '—';
  $('userCoinsTotals').textContent = 'Consultando carteira…';
  $('userCoinsInactive').hidden = true;
  $('userCoinsHistory').hidden = true;
  $('userCoinsHistory').open = false;
  $('userCoinsHistoryList').replaceChildren();
  formError('userCoinsStatus', '');
  void loadUserCoins(editor);
}

async function addUserCoins(event) {
  event.preventDefault();
  const editor = userCoinsEditor;
  if (!editor || !currentCoinsEditor(editor) || editor.busy || editor.loading || !editor.snapshot || editor.snapshot.user.active === false) return;
  const amount = Number($('userCoinsAmount').value);
  const reason = $('userCoinsReason').value.trim();
  const max = editor.snapshot.maxGrant || 65535;
  formError('userCoinsError', '');
  formError('userCoinsStatus', '');
  if (!Number.isInteger(amount) || amount < 1 || amount > max || reason.length < 3 || reason.length > 500) {
    formError('userCoinsError', `Informe uma quantidade inteira entre 1 e ${coinsNumber.format(max)} e um motivo com 3 a 500 caracteres.`);
    return;
  }
  let pending = pendingCoinGrants.get(editor.key);
  if (pending?.busy) return;
  if (!pending || pending.amount !== amount || pending.reason !== reason) {
    pending = { amount, reason, idempotencyKey: crypto.randomUUID(), uncertain: false };
    pendingCoinGrants.set(editor.key, pending);
  }
  editor.busy = true;
  pending.busy = true;
  renderUserCoinsControls(editor);
  try {
    const data = await request(`/maxhub/users/${encodeURIComponent(editor.userId)}/coins`, {
      method: 'POST', body: { amount: pending.amount, reason: pending.reason, idempotencyKey: pending.idempotencyKey },
    });
    validateUserCoinsSnapshot(data, editor.userId);
    if (data.grant?.id !== pending.idempotencyKey || data.grant?.amount !== pending.amount || typeof data.replayed !== 'boolean') {
      throw new Error('A confirmação do crédito não foi recebida por completo. Tente novamente para concluir a mesma operação.');
    }
    if (pendingCoinGrants.get(editor.key) === pending) pendingCoinGrants.delete(editor.key);
    if (state.session === editor.session && editor.userId === state.session.user.id) {
      syncMaximumWallet(data.wallet);
      window.dispatchEvent(new Event('maxhub:points-change'));
    }
    const visibleEditor = matchingCoinsEditor(editor);
    if (!visibleEditor) return;
    renderUserCoinsWallet(visibleEditor, data);
    $('userCoinsAmount').value = '';
    $('userCoinsReason').value = '';
    formError('userCoinsStatus', data.replayed
      ? `O crédito de ${coinsNumber.format(pending.amount)} MaxCoins já havia sido concluído. O saldo está atualizado.`
      : `${coinsNumber.format(pending.amount)} MaxCoins adicionados para ${data.user.name}.`);
  } catch (error) {
    pending.uncertain = !error.status || error.status >= 500 || error.code === 'MAXHUB_ADMIN_COINS_RETRY';
    if (!pending.uncertain && pendingCoinGrants.get(editor.key) === pending) pendingCoinGrants.delete(editor.key);
    if (!matchingCoinsEditor(editor)) return;
    if (error.status === 401) return displayError(error);
    formError('userCoinsError', error.message);
  } finally {
    editor.busy = false;
    pending.busy = false;
    const visibleEditor = matchingCoinsEditor(editor);
    if (visibleEditor) renderUserCoinsControls(visibleEditor);
  }
}

function openUserDialog(user) {
  const form = $('userForm');
  form.reset();
  editPortfolio.reset(user);
  form.dataset.editId = user.id;
  $('userActive').checked = user.active !== false;
  formError('userError', '');
  $('userName').value = user.name || '';
  const admissionDate = $('userAdmissionDate');
  admissionDate.max = latestAdmissionDate();
  admissionDate.value = user.admissionDate || '';
  admissionDate.dataset.originalValue = admissionDate.value;
  $('userEmail').value = user.email || '';
  const pending = Boolean(user.accessPending);
  $('userEmail').readOnly = !pending;
  $('userPendingCredentials').hidden = !pending;
  $('userPendingPassword').disabled = !pending;
  $('userPendingHint').textContent = user.username
    ? `O usuário ${user.username} pode entrar após a definição da senha e a ativação do acesso.`
    : 'Para ativar o acesso, informe um e-mail e defina uma senha, caso ainda faltem.';
  $('userRole').value = user.role === 'admin' ? 'admin' : 'member';
  renderUserGrants(user);
  renderResourceGrants($('userResourceGrantOptions'), user.resourceGrants);
  updateGrantEditorRole();
  $('userDialog').showModal();
  openUserCoinsEditor(user);
  userBadges.open(user);
}
function readUserGrants(target) {
  const grants = {};
  for (const row of target.querySelectorAll('.grant-module[data-module]')) {
    const level = row.querySelector('select').value;
    if (!level) continue;
    const blockedActions = [...row.querySelectorAll('.grant-actions input:not(:checked)')].map((input) => input.value);
    grants[row.dataset.module] = row.dataset.module === 'financeiro'
      ? { level, blockedActions, enabledActions: [...row.querySelectorAll('.grant-actions input:checked:not(:disabled)')].map(input => input.value).filter(action => FINANCE_OPT_INS.includes(action)) }
      : blockedActions.length ? { level, blockedActions } : level;
  }
  return grants;
}
async function saveUserAccess(event) {
  event.preventDefault();
  if (userCoinsEditor?.busy || pendingCoinGrants.get(userCoinsEditor?.key)?.busy) return;
  formError('userError', '');
  const form = event.currentTarget;
  const editId = form.dataset.editId;
  if (!editId) return;
  const moduleGrants = readUserGrants(form);
  const companyAccess = $('userRole').value === 'admin' ? {} : editPortfolio.changes();
  const button = event.submitter || form.querySelector('[type="submit"]');
  withBusy(button, true);
  try {
    const body = { name: $('userName').value.trim(), role: $('userRole').value, active: $('userActive').checked, ...companyAccess, moduleGrants, resourceGrants: readResourceGrants($('userResourceGrantOptions')) };
    const admissionDate = $('userAdmissionDate');
    if (admissionDate.value !== admissionDate.dataset.originalValue) body.admissionDate = admissionDate.value || null;
    if (!$('userEmail').readOnly) {
      if ($('userEmail').value.trim()) body.email = $('userEmail').value.trim();
      if ($('userPendingPassword').value) body.password = $('userPendingPassword').value;
    }
    const { user, permissions, capabilities, resourcePermissions } = await request(`/users/${encodeURIComponent(editId)}`, { method: 'PATCH', body });
    if (state.session?.user.id === user.id) {
      Object.assign(state.session.user, user);
      if (permissions) state.session.permissions = permissions;
      if (capabilities) state.session.capabilities = capabilities;
      if (resourcePermissions) state.session.resourcePermissions = resourcePermissions;
      $('userDialog').close();
      location.reload();
      return;
    }
    $('userDialog').close();
    form.reset();
    form.dataset.editId = '';
    await loadUsers();
    notice(user.accessPending ? 'Cadastro atualizado. O acesso continua pendente.' : 'Acesso atualizado.');
  } catch (error) {
    if (error.code === 'STALE_COMPANY_ACCESS') {
      formError('userError', 'Outra pessoa atualizou esta carteira. Feche o formulário e reabra o acesso para conferir as empresas antes de salvar.');
      await loadUsers().catch(displayError);
    } else formError('userError', error.message);
  }
  finally { withBusy(button, false); }
}
function renderAgentHealth() {
  const target = $('overviewAgentHealth');
  target.replaceChildren();
  if (!state.agents.length) return appendEmpty(target, 'Nenhum agente vinculado', 'O servidor Windows aparecerá aqui após o cadastro.', '⌁');
  const healthy = state.agents.filter((agent) => agent.active && isRecent(agent.lastSeenAt)).length;
  const summary = node('div', 'agent-summary');
  summary.append(node('span', 'agent-summary-icon', '⌁'), node('strong', '', `${healthy} de ${state.agents.length} com sinal recente`), node('p', '', 'Atualização baseada no último batimento recebido pela API.'));
  target.append(summary);
}
async function loadAgents() {
  const data = await request('/agents');
  state.agents = Array.isArray(data.agents) ? data.agents : [];
  $('agentsCount').textContent = `${state.agents.length} ${state.agents.length === 1 ? 'agente' : 'agentes'}`;
  renderAgentHealth();
  const target = $('agentsList');
  target.replaceChildren();
  if (!state.agents.length) return appendEmpty(target, 'Nenhum agente cadastrado', 'Vincule o servidor Windows para acompanhar sua comunicação.', '⌁');
  for (const agent of state.agents) {
    const row = node('div', 'list-row');
    const main = node('div', 'list-row-main');
    const info = node('div');
    info.append(node('strong', '', agent.name || agent.id), node('small', '', `${agent.assignments?.length || 0} fontes vinculadas · ${agent.queuedBatches || 0} lotes na fila`));
    main.append(node('span', 'row-avatar teal', '⌁'), info);
    const side = node('div', 'row-aside');
    side.append(node('strong', '', !agent.active ? 'Desativado' : isRecent(agent.lastSeenAt) ? 'Sinal recente' : 'Sem sinal recente'), node('small', '', relativeTime(agent.lastSeenAt)));
    if (agent.active) {
      const revoke = node('button', 'text-button danger-text', 'Revogar token');
      revoke.type = 'button';
      revoke.addEventListener('click', async () => {
        if (!confirm(`Revogar o token do agente ${agent.name || agent.id}? O servidor deixará de sincronizar até receber um novo token.`)) return;
        revoke.disabled = true;
        try { await request(`/agents/${encodeURIComponent(agent.id)}/revoke`, { method: 'POST' }); await loadAgents(); notice('Token revogado. A fila local permanecerá no servidor.'); }
        catch (error) { displayError(error); revoke.disabled = false; }
      });
      side.append(revoke);
    }
    row.append(main, side);
    target.append(row);
  }
}
async function createAgent(event) {
  event.preventDefault();
  formError('agentError', '');
  const button = event.submitter || $('agentForm').querySelector('[type="submit"]');
  withBusy(button, true);
  try {
    const companies = [...document.querySelectorAll('#agentCompanyOptions input:checked')].map((input) => input.value);
    const sources = [...document.querySelectorAll('#agentForm input[name="agentSource"]:checked')].map((input) => input.value);
    if (!companies.length || !sources.length) throw new Error('Selecione ao menos uma empresa e uma fonte.');
    if (companies.length * sources.length > 1000) throw new Error('Limite de 1.000 vínculos por agente. Divida a carteira em dois agentes.');
    const startNsu = $('agentStartNsu').value.trim();
    const assignments = companies.flatMap((companyCnpj) => sources.map((source) => ({ companyCnpj, source, startNsu })));
    const data = await request('/agents', { method: 'POST', body: {
      name: $('agentName').value.trim(),
      assignments,
    } });
    $('agentDialog').close();
    $('agentForm').reset();
    if (!data.token) throw new Error('Agente criado, mas o token não veio na resposta. Gere outra credencial com o administrador.');
    $('agentTokenOnce').textContent = data.token;
    $('tokenDialog').showModal();
    void loadAgents().catch(displayError);
  } catch (error) { formError('agentError', error.message); if (!$('agentDialog').open) notice(error.message, 'error'); }
  finally { withBusy(button, false); }
}
function clearToken() {
  $('agentTokenOnce').textContent = '';
  $('tokenDialog').close();
}
async function copyToken() {
  const token = $('agentTokenOnce').textContent;
  if (!token) return;
  try { await navigator.clipboard.writeText(token); notice('Token copiado. Guarde-o no servidor Windows.'); }
  catch { notice('Não foi possível copiar automaticamente. Selecione o token e copie manualmente.', 'warn'); }
}
async function changePassword(event) {
  event.preventDefault();
  formError('passwordError', '');
  const currentPassword = $('currentPassword').value;
  const newPassword = $('newPassword').value;
  if (newPassword !== $('confirmNewPassword').value) return formError('passwordError', 'As novas senhas não coincidem.');
  const button = event.submitter || $('passwordForm').querySelector('[type="submit"]');
  withBusy(button, true);
  try {
    await request('/change-password', { method: 'POST', body: { currentPassword, newPassword } });
    $('passwordDialog').close();
    $('passwordForm').reset();
    notice('Senha atualizada. As outras sessões desta conta foram encerradas.');
  } catch (error) { formError('passwordError', error.message); }
  finally { withBusy(button, false); }
}
function openWorkItemDialog(module) {
  const form = $('workItemForm');
  const allowInternal = internalActivityModules.has(module);
  form.reset();
  form.dataset.module = module;
  formError('workItemError', '');
  $('workItemDialogTitle').textContent = module === 'fiscal' ? 'Nova obrigação' : 'Nova atividade';
  form.querySelector('.eyebrow').textContent = module === 'fiscal' ? 'FISCAL' : 'ATIVIDADE';
  form.querySelector('[type="submit"]').textContent = module === 'fiscal' ? 'Registrar obrigação' : 'Criar atividade';
  $('workItemCompany').required = !allowInternal;
  $('workItemCompanyLabel').textContent = allowInternal ? 'Empresa (opcional)' : 'Empresa';
  $('workItemDialogDescription').textContent = allowInternal
    ? 'Registre uma atividade interna do setor ou associe a uma empresa.'
    : 'Registre uma atividade de acompanhamento para a empresa e o módulo.';
  fillCompanySelect($('workItemCompany'), false);
  if (module === 'fiscal') {
    $('workItemDialogDescription').textContent = 'Informe a empresa, a obrigação fiscal e o prazo de entrega.';
    $('workItemCompany').value = $('fiscalWorkCompany').value;
  }
  $('workItemDialog').showModal();
}
let sectorTaskBoard;
function showSectorTaskPanel(sector, panel) {
  const active = panel === 'tasks' && sector.id !== 'marketing' && canUse(sector.id, 'workItemRead');
  const link = new URLSearchParams(location.search).get('atividade');
  if (active && sectorTaskBoard?.module === sector.id && sectorTaskBoard.link === link) return;
  sectorTaskBoard?.close();
  sectorTaskBoard = undefined;
  if (!active) return;
  const host = node('div', 'sector-task-panel');
  $('view-' + sector.id).append(host);
  const unmount = mountSectorTasks(host, {
    module: sector.id, label: sector.label, request, linkedItemId: link,
    canCreate: canUse(sector.id, 'workItemCreate'), canUpdate: canUse(sector.id, 'workItemUpdate'),
    onAuthError: displayError, onChange: () => void loadDashboard().catch(displayError),
  });
  sectorTaskBoard = { module: sector.id, link, close() { unmount(); host.remove(); } };
  document.title = 'Tarefas · ' + sector.label + ' | Central Maximum';
}
async function createWorkItem(event) {
  event.preventDefault();
  const module = $('workItemForm').dataset.module;
  formError('workItemError', '');
  const button = event.submitter || $('workItemForm').querySelector('[type="submit"]');
  withBusy(button, true);
  try {
    const companyCnpj = $('workItemCompany').value;
    await request('/work-items', { method: 'POST', body: {
      module, companyCnpj: companyCnpj || null, title: $('workItemTitle').value.trim(),
      description: $('workItemDescription').value.trim(),
      ...($('workItemDue').value ? { dueAt: $('workItemDue').value } : {}),
    } });
    $('workItemDialog').close();
    $('workItemForm').reset();
    if (module === 'fiscal') {
      fiscalWorkPage = 1;
      await loadFiscalWork();
    }
    notice(module === 'fiscal' ? 'Obrigação registrada.' : 'Atividade registrada.');
    void loadDashboard().catch(displayError);
  } catch (error) { formError('workItemError', error.message); }
  finally { withBusy(button, false); }
}
function updateCompanyHeading() {
  const company = state.companies.find((item) => item.cnpj === state.selectedCompanyCnpj);
  $('backToCompanies').textContent = isAdmin() && canResource('clients') ? '← Voltar à ficha administrativa' : '← Voltar ao Fiscal';
  $('companyDetailTitle').textContent = company?.name || cnpjLabel(state.selectedCompanyCnpj);
  $('companyDetailCnpj').textContent = `CNPJ ${cnpjLabel(state.selectedCompanyCnpj)} · Consulta fiscal da carteira`;
}
function showCoverage(data, companyCnpj) {
  if (companyCnpj !== state.selectedCompanyCnpj || state.view !== 'company-detail') return;
  const coverage = data?.coverage || data || {};
  const target = $('companyCoverage');
  target.replaceChildren();
  const status = coverage.status || 'not_configured';
  const configured = !['not_configured', 'never_collected', 'none', 'unavailable'].includes(status);
  const symbol = node('span', `coverage-icon ${configured ? '' : 'waiting'}`, configured ? '⌁' : '◷');
  symbol.setAttribute('aria-hidden', 'true');
  const message = node('div');
  message.append(node('strong', '', configured ? 'Registros NFS-e recebidos pela plataforma' : 'Sem NFS-e recebida para esta empresa'));
  const receivedAt = coverage.lastReceivedAt || coverage.lastSeenAt;
  const text = receivedAt ? `Último registro recebido: ${dateLabel(receivedAt)}.` : 'Ainda não há registro de recebimento confirmado.';
  const nsu = coverage.lastNsu ? ` Último NSU registrado: ${coverage.lastNsu}.` : '';
  message.append(node('p', '', `${text}${nsu} A cobertura depende da fonte e da execução do conector; ausência de notas não comprova inexistência.`));
  target.append(symbol, message);
}
async function loadCompanyCoverage(companyCnpj) {
  try { showCoverage(await request(`/companies/${companyCnpj}/nfse/coverage`), companyCnpj); }
  catch (error) {
    if (companyCnpj === state.selectedCompanyCnpj) $('companyCoverage').textContent = 'Cobertura indisponível no momento. Não conclua que não existem notas sem conferir a fonte oficial.';
    throw error;
  }
}
function comparisonCell(count, amountCents) {
  const cell = node('div', 'comparison-values');
  cell.append(node('strong', '', moneyLabel(amountCents)), node('span', '', `${Number(count) || 0} ${Number(count) === 1 ? 'registro' : 'registros'}`));
  return cell;
}
function trendLabel(amount, previous) {
  const current = Number(amount) || 0;
  const prior = Number(previous) || 0;
  if (!prior) return '—';
  const variation = ((current - prior) / Math.abs(prior)) * 100;
  return `${variation >= 0 ? '+' : ''}${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(variation)}%`;
}
async function loadCompanySummary(companyCnpj) {
  const from = $('nfseSummaryFrom').value;
  const to = $('nfseSummaryTo').value;
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || from > to) {
    throw new Error('Selecione um intervalo de competências válido para comparar.');
  }
  const result = await request(`/companies/${companyCnpj}/nfse/summary?${new URLSearchParams({ from, to })}`);
  if (companyCnpj !== state.selectedCompanyCnpj || state.view !== 'company-detail' || from !== $('nfseSummaryFrom').value || to !== $('nfseSummaryTo').value) return;
  const summary = result.summary || {};
  $('nfseIssuedCount').textContent = String(Number(summary.issuedCount) || 0);
  $('nfseReceivedCount').textContent = String(Number(summary.receivedCount) || 0);
  $('nfseCancelledCount').textContent = String(Number(summary.cancelledCount) || 0);
  $('nfseIssuedAmount').textContent = `${moneyLabel(summary.issuedActiveAmountCents)} em notas válidas · ${moneyLabel(summary.issuedAmountCents)} observado`;
  $('nfseReceivedAmount').textContent = `${moneyLabel(summary.receivedActiveAmountCents)} em notas válidas · ${moneyLabel(summary.receivedAmountCents)} observado`;
  const target = $('nfseComparison');
  target.replaceChildren();
  const months = Array.isArray(result.byMonth) ? [...result.byMonth].sort((a, b) => String(a.month).localeCompare(String(b.month))) : [];
  if (!months.length) return appendEmpty(target, 'Nenhuma competência recebida neste intervalo', 'O resultado depende das notas observadas pela fonte e da cobertura da coleta.', '◫');
  const scroll = node('div', 'comparison-scroll');
  const table = node('table', 'comparison-table');
  const head = node('thead');
  const headRow = node('tr');
  for (const label of ['Competência', 'Prestadas válidas', 'Variação prestadas', 'Tomadas válidas', 'Variação tomadas', 'Canceladas']) headRow.append(node('th', '', label));
  head.append(headRow);
  const body = node('tbody');
  for (let index = 0; index < months.length; index++) {
    const current = months[index];
    const prior = months[index - 1];
    const row = node('tr');
    row.append(node('th', '', monthLabel(current.month)));
    const issued = node('td'); issued.append(comparisonCell(current.issuedCount, current.issuedActiveAmountCents));
    const received = node('td'); received.append(comparisonCell(current.receivedCount, current.receivedActiveAmountCents));
    row.append(issued, node('td', 'comparison-trend', prior ? trendLabel(current.issuedActiveAmountCents, prior.issuedActiveAmountCents) : '—'), received, node('td', 'comparison-trend', prior ? trendLabel(current.receivedActiveAmountCents, prior.receivedActiveAmountCents) : '—'), node('td', '', String(Number(current.cancelledCount) || 0)));
    body.append(row);
  }
  table.append(head, body); scroll.append(table); target.append(scroll);
}
function nfseRoleLabel(role) {
  const labels = { issued: 'Prestada', provider: 'Prestada', received: 'Tomada', recipient: 'Tomada', intermediary: 'Intermediada' };
  return labels[role] || 'NFS-e';
}
function nfseStatusLabel(status) {
  const value = String(status || '').toLowerCase();
  if (['cancelled', 'canceled', 'cancelada'].includes(value)) return 'Cancelada';
  if (['active', 'authorized', 'valid', 'normal', 'autorizada'].includes(value)) return 'Válida';
  if (value === 'substituted') return 'Substituída';
  return status && value !== 'unknown' ? status : 'Situação indisponível';
}
function openNfseDetails(doc) {
  const fields = $('nfseDetailFields');
  fields.replaceChildren();
  const rows = [
    ['Papel na empresa', nfseRoleLabel(doc.role)], ['Situação', nfseStatusLabel(doc.status)],
    ['Chave', doc.documentKey || doc.accessKey], ['Número', doc.number],
    ['Emissão', doc.issuedAt ? dateLabel(doc.issuedAt) : null], ['Competência', doc.competence ? monthLabel(doc.competence) : null],
    ['Prestador', doc.providerCnpj ? cnpjLabel(doc.providerCnpj) : null], ['Tomador', doc.recipientCnpj ? cnpjLabel(doc.recipientCnpj) : null],
    ['Intermediário', doc.intermediaryCnpj ? cnpjLabel(doc.intermediaryCnpj) : null],
    ['Valor', moneyLabel(doc.amountCents)], ['Código do município', doc.municipalityCode], ['NSU', doc.nsu],
  ];
  for (const [label, value] of rows) {
    if (value === null || value === undefined || value === '') continue;
    const item = node('div', 'nfse-detail-field');
    item.append(node('dt', '', label), node('dd', '', value));
    fields.append(item);
  }
  $('nfseDetailDialog').showModal();
}
async function loadCompanyDocuments(companyCnpj) {
  const page = state.nfsePage;
  const requestNumber = ++state.nfseRequest;
  const target = $('nfseCompanyList');
  appendEmpty(target, 'Buscando NFS-e...', 'Consultando os registros recebidos para esta empresa.', '⌕');
  const qs = new URLSearchParams({ page: String(page), limit: '50' });
  if ($('nfseMonthFilter').value) qs.set('month', $('nfseMonthFilter').value);
  if ($('nfseRoleFilter').value) qs.set('role', $('nfseRoleFilter').value);
  if ($('nfseStatusFilter').value) qs.set('status', $('nfseStatusFilter').value);
  const result = await request(`/companies/${companyCnpj}/nfse?${qs}`);
  if (companyCnpj !== state.selectedCompanyCnpj || requestNumber !== state.nfseRequest || state.view !== 'company-detail') return;
  const documents = Array.isArray(result.documents) ? result.documents : [];
  state.nfseHasMore = !!result.hasMore;
  $('nfseCount').textContent = `${documents.length} ${documents.length === 1 ? 'nota' : 'notas'} nesta página`;
  target.replaceChildren();
  if (!documents.length) appendEmpty(target, 'Nenhuma NFS-e neste filtro', 'Confira a competência, os filtros e a cobertura da fonte antes de concluir que não existem notas.', '▤');
  for (const doc of documents) {
    const row = node('div', 'nfse-row');
    const main = node('div', 'nfse-main');
    const top = node('div', 'nfse-row-top');
    top.append(node('strong', '', doc.number ? `NFS-e ${doc.number}` : 'NFS-e sem número informado'), node('span', 'nfse-role', nfseRoleLabel(doc.role)), node('span', `nfse-state ${nfseStatusLabel(doc.status) === 'Cancelada' ? 'cancelled' : ''}`, nfseStatusLabel(doc.status)));
    const key = node('small', 'nfse-key', `Chave: ${doc.documentKey || doc.accessKey || 'Não informada'}`);
    const parties = node('small', '', `Prestador ${cnpjLabel(doc.providerCnpj)} · Tomador ${cnpjLabel(doc.recipientCnpj)} · ${doc.issuedAt ? dateLabel(doc.issuedAt) : 'Emissão não informada'}`);
    main.append(top, key, parties);
    const side = node('div', 'nfse-row-side');
    side.append(node('strong', '', moneyLabel(doc.amountCents)));
    const detail = node('button', 'text-button', 'Ver dados ↗');
    detail.type = 'button';
    detail.addEventListener('click', () => openNfseDetails(doc));
    side.append(detail);
    row.append(main, side);
    target.append(row);
  }
  $('nfsePagination').hidden = page === 1 && !state.nfseHasMore;
  $('nfsePageLabel').textContent = `Página ${page}`;
  $('nfsePreviousPage').disabled = page <= 1;
  $('nfseNextPage').disabled = !state.nfseHasMore;
}
async function loadCompanyDetail() {
  const companyCnpj = state.selectedCompanyCnpj;
  if (!companyCnpj) return;
  updateCompanyHeading();
  const results = await Promise.allSettled([loadCompanyCoverage(companyCnpj), loadCompanySummary(companyCnpj), loadCompanyDocuments(companyCnpj)]);
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length && companyCnpj === state.selectedCompanyCnpj) displayError(failures[0].reason);
}
let fiscalDocumentRequest = 0;
let fiscalDocumentQuery = '';
async function loadFiscalDocuments(page = 1) {
  const serial = ++fiscalDocumentRequest;
  const session = state.session;
  const target = $('fiscalDocumentsList');
  $('fiscalDocPager').hidden = true;
  target.replaceChildren(node('p', 'pagination-note', 'Carregando documentos…'));
  const filter = $('fiscalCompanyFilter').value;
  const source = $('fiscalDocumentModel').value;
  const qs = new URLSearchParams({ page: String(page), limit: '50' });
  if (filter) qs.set('companyCnpj', filter);
  if (source) qs.set('source', source);
  if (fiscalDocumentQuery) qs.set('q', fiscalDocumentQuery);
  const data = await request(`/fiscal/documents?${qs.toString()}`).catch(error => {
    if (serial === fiscalDocumentRequest && state.session === session) {
      appendEmpty(target, 'Não foi possível consultar os documentos', error.message);
      target.append(summaryButton('Tentar novamente', () => void loadFiscalDocuments(page).catch(displayError)));
    }
    throw error;
  });
  if (serial !== fiscalDocumentRequest || state.session !== session) return;
  target.replaceChildren();
  const documents = Array.isArray(data.documents) ? data.documents : [];
  if (!documents.length && page > 1) return loadFiscalDocuments(1);
  if (!documents.length) {
    if (filter || source || fiscalDocumentQuery) return appendEmpty(target, 'Nenhum documento encontrado', 'Confira a empresa, o modelo e o termo da busca.', '▤');
    return appendEmpty(target, 'Nenhum documento recebido', 'Quando um conector fiscal estiver ativo, as notas sincronizadas aparecerão aqui.', '▤');
  }
  for (const doc of documents) {
    const row = node('div', 'list-row');
    const main = node('div', 'list-row-main');
    const info = node('div');
    const panelId = 'notas-' + String(doc.source).toLowerCase();
    const model = fiscalNavigationPanel(panelId)?.label || doc.source || 'Documento fiscal';
    info.append(node('strong', '', doc.number ? model + ' nº ' + doc.number : model));
    info.append(node('small', '', [doc.companyName || companyName(doc.companyCnpj), doc.competence, doc.nsu && ('NSU ' + doc.nsu)].filter(Boolean).join(' · ')));
    if (doc.documentKey) info.append(node('small', '', doc.documentKey));
    if (doc.eventOnly) info.append(node('small', '', 'Somente evento recebido'));
    main.append(node('span', 'row-avatar', '▤'), info);
    const side = node('div', 'row-aside');
    side.append(node('small', '', doc.receivedAt ? dateLabel(doc.receivedAt) : 'Data indisponível'));
    if (doc.companyCnpj && canUse('fiscal', 'fiscalDocumentsRead')) {
      const url = fiscalCompanyUrl(doc.companyCnpj, panelId, doc.documentKey || doc.localReference);
      const open = node('a', 'text-button', url?.includes('?nota=') ? 'Ver nota' : 'Abrir Fiscal ↗');
      open.href = url || clientUrl(doc.companyCnpj, 'modulos', 'fiscal');
      side.append(open);
    }
    row.append(main, side);
    target.append(row);
  }
  $('fiscalDocPage').textContent = 'Página ' + page;
  $('fiscalDocPrev').disabled = page === 1;
  $('fiscalDocNext').disabled = !data.hasMore;
  $('fiscalDocPrev').onclick = () => void loadFiscalDocuments(page - 1).catch(displayError);
  $('fiscalDocNext').onclick = () => void loadFiscalDocuments(page + 1).catch(displayError);
  $('fiscalDocPager').hidden = page === 1 && !data.hasMore;
}

function setupEvents() {
  $('authForm').addEventListener('submit', handleAuth);
  $('sessionRetry').addEventListener('click', () => void restoreSession());
  $('logoutButton').addEventListener('click', logout);
  $('profileAvatar').addEventListener('load', () => {
    $('profileAvatar').hidden = false;
    $('profileInitials').hidden = true;
  });
  $('changePasswordButton').addEventListener('click', () => $('passwordDialog').showModal());
  $('openMenu').addEventListener('click', openMenu);
  $('closeMenu').addEventListener('click', closeMenu);
  $('menuBackdrop').addEventListener('click', closeMenu);
  $('companyModuleSidebar').addEventListener('click', event => {
    if (!event.target.closest('a') || !$('sidebar').classList.contains('open')) return;
    closeMenu();
    $('conteudo').focus({ preventScroll: true });
  });
  $('sidebar').addEventListener('keydown', event => {
    if (event.key === 'Escape' && $('sidebar').classList.contains('open')) {
      closeMenu();
      $('openMenu').focus();
    }
  });
  for (const button of document.querySelectorAll('button.nav-link')) button.addEventListener('click', () => navigate(button.dataset.view));
  for (const button of document.querySelectorAll('button[data-go]')) button.addEventListener('click', () => navigate(button.dataset.go));
  function resetDirectoryPage() {
    directoryPage = 1;
    renderCompanies();
  }
  $('companyGroupFilter').addEventListener('change', resetDirectoryPage);
  $('companyOrder').addEventListener('change', resetDirectoryPage);
  $('companySearch').addEventListener('input', resetDirectoryPage);
  $('companyPagePrev').addEventListener('click', () => { directoryPage--; renderCompanies(); });
  $('companyPageNext').addEventListener('click', () => { directoryPage++; renderCompanies(); });
  $('clientListRetry').addEventListener('click', () => void loadClients());
  for (const control of $('view-marketing').querySelectorAll('[data-marketing-go]')) {
    control.addEventListener('click', () => sectorNavigation.selectPanel(control.dataset.marketingGo));
  }
  $('openCustomerSuccessActivities').addEventListener('click', () => sectorNavigation.selectPanel('tasks'));
  for (const id of ['openDossier', 'openBoardDossier']) {
    $(id).addEventListener('click', () => sectorNavigation.selectPanel('dossier'));
  }
  $('openSmtpNotifications').addEventListener('click', () => sectorNavigation.selectPanel('notifications'));
  $('openRhMood').addEventListener('click', () => sectorNavigation.selectPanel('humor'));
  $('newFiscalObligation').addEventListener('click', () => openWorkItemDialog('fiscal'));
  $('fiscalWorkCompany').addEventListener('change', () => { fiscalWorkPage = 1; void loadFiscalWork(); });
  $('fiscalWorkPrev').addEventListener('click', () => { fiscalWorkPage--; void loadFiscalWork(); });
  $('fiscalWorkNext').addEventListener('click', () => { fiscalWorkPage++; void loadFiscalWork(); });
  $('fiscalCompanyLookup').addEventListener('input', () => { fiscalPortfolioPage = 1; renderFiscalCompanyQuickList(); });
  $('fiscalPortfolioPrev').addEventListener('click', () => { fiscalPortfolioPage--; renderFiscalCompanyQuickList(); });
  $('fiscalPortfolioNext').addEventListener('click', () => { fiscalPortfolioPage++; renderFiscalCompanyQuickList(); });
  $('fiscalDocumentFilters').addEventListener('submit', event => {
    event.preventDefault();
    fiscalDocumentQuery = $('fiscalDocumentSearch').value.trim();
    void loadFiscalDocuments().catch(displayError);
  });
  for (const id of ['fiscalCompanyFilter', 'fiscalDocumentModel']) {
    $(id).addEventListener('change', () => $('fiscalDocumentFilters').requestSubmit());
  }
  $('backToCompanies').addEventListener('click', () => {
    if (isAdmin() && canResource('clients')) location.href = state.companyReturnUrl;
    else navigate('fiscal');
  });
  $('nfseCompareButton').addEventListener('click', () => void loadCompanySummary(state.selectedCompanyCnpj).catch(displayError));
  for (const id of ['nfseMonthFilter', 'nfseRoleFilter', 'nfseStatusFilter']) $(id).addEventListener('change', () => {
    state.nfsePage = 1;
    void loadCompanyDocuments(state.selectedCompanyCnpj).catch(displayError);
  });
  $('nfseClearFilters').addEventListener('click', () => {
    for (const id of ['nfseMonthFilter', 'nfseRoleFilter', 'nfseStatusFilter']) $(id).value = '';
    state.nfsePage = 1;
    void loadCompanyDocuments(state.selectedCompanyCnpj).catch(displayError);
  });
  $('nfsePreviousPage').addEventListener('click', () => {
    if (state.nfsePage <= 1) return;
    state.nfsePage -= 1;
    void loadCompanyDocuments(state.selectedCompanyCnpj).catch(displayError);
  });
  $('nfseNextPage').addEventListener('click', () => {
    if (!state.nfseHasMore) return;
    state.nfsePage += 1;
    void loadCompanyDocuments(state.selectedCompanyCnpj).catch(displayError);
  });
  $('newCompanyButton').addEventListener('click', () => { if (canResource('clients', 'create')) clientWizard.open(); });
  $('clientEditButton').addEventListener('click', () => { if (activeClient && canResource('clients', 'edit')) clientWizard.open(activeClient.client); });
  $('clientFiscalSyncButton').addEventListener('click', () => {
    if (activeClient && clientIsVisible(activeClient.key)) void companyDirectory.fiscalSync.open(activeClient.client);
  });
  $('clientAccessSearch').addEventListener('input', renderClientAccess);
  $('clientLinkButton').addEventListener('click', showClientLink);
  $('clientCopyLink').addEventListener('click', () => void copyClientLink());
  const openUserWizard = mountUserWizard({
    request,
    renderGrants: target => renderUserGrants(null, target),
    readGrants: readUserGrants,
    portfolio: newPortfolio,
    onCreated: user => {
      const username = user?.username;
      notice(user?.accessPending ? 'Cadastro salvo. O acesso fica pendente até você completar os dados de entrada.'
        : username ? `Acesso de ${username} criado.` : 'Acesso criado.');
      void loadUsers().catch(displayError);
    },
  });
  $('newUserButton').addEventListener('click', openUserWizard);
  $('newAgentButton').addEventListener('click', () => $('agentDialog').showModal());
  $('userForm').addEventListener('submit', saveUserAccess);
  $('userCoinsForm').addEventListener('submit', addUserCoins);
  $('userCoinsRetry').addEventListener('click', () => { if (userCoinsEditor) void loadUserCoins(userCoinsEditor); });
  for (const id of ['userCoinsAmount', 'userCoinsReason']) $(id).addEventListener('input', () => {
    formError('userCoinsStatus', '');
    formError('userCoinsError', '');
    if (userCoinsEditor) renderUserCoinsControls(userCoinsEditor);
  });
  $('userDialog').addEventListener('close', () => {
    if ($('userDialog').open) return;
    $('userPendingPassword').value = '';
    closeUserCoinsEditor();
    userBadges.close();
  });
  $('userRole').addEventListener('change', updateGrantEditorRole);
  $('agentForm').addEventListener('submit', createAgent);
  $('workItemForm').addEventListener('submit', createWorkItem);
  $('passwordForm').addEventListener('submit', changePassword);
  $('agentCompanyOptions').addEventListener('change', updateAgentPairCount);
  $('agentForm').addEventListener('change', updateAgentPairCount);
  $('selectAllAgentCompanies').addEventListener('click', () => {
    const options = [...document.querySelectorAll('#agentCompanyOptions input')];
    const select = options.some((input) => !input.checked);
    for (const input of options) input.checked = select;
    $('selectAllAgentCompanies').textContent = select ? 'Limpar seleção' : 'Selecionar todas';
    updateAgentPairCount();
  });
  $('copyAgentToken').addEventListener('click', copyToken);
  $('confirmTokenSaved').addEventListener('click', clearToken);
  $('closeTokenDialog').addEventListener('click', clearToken);
  $('tokenDialog').addEventListener('close', () => { $('agentTokenOnce').textContent = ''; });
  for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => button.closest('dialog').close());
  window.addEventListener('hashchange', () => {
    if (state.session?.user && location.hash !== '#conteudo') navigate(viewFromLocation(), { replace: true });
  });
  window.addEventListener('popstate', () => {
    if (state.session?.user && (state.view === 'client-fiscal' || fiscalCompanyRoute(location.pathname, location.search))) {
      navigate(viewFromLocation(), { replace: true });
    }
  });
  document.addEventListener('click', event => {
    if (!state.session?.user || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin !== location.origin || !fiscalCompanyRoute(url.pathname, url.search)) return;
    event.preventDefault();
    if (url.href !== location.href) history.pushState(null, '', url);
    navigate(url.pathname + url.search, { replace: true });
  });
}

const clientWizard = mountClientWizard({
  isAdmin, canChangeStatus: () => canResource('clients', 'delete'), canImportGroups: () => isAdmin() && canResource('clients', 'edit'),
  request, onError: displayError,
  onSaved(client, { mode } = {}) {
    notice(mode === 'edit' ? 'Cadastro atualizado.' : 'Cliente cadastrado.');
    if (activeClient?.client.id === client.id) void loadClientDetail(activeClient.key);
    if (state.view === 'client-fiscal' && state.clientRoute) {
      const route = state.clientRoute;
      closeFiscalWorkspace();
      showCompanyFiscalPanel(route.panel || 'configuracoes', route);
    }
    void Promise.all([loadClients(), loadCompanies(), loadDashboard()]).catch(displayError);
  },
});
const companyImport = mountCompanyImport({
  host: $('view-companies'), trigger: $('companyImportButton'), request, allowed: canImportCompanyCsv, onError: displayError,
  onSaved: () => { void Promise.all([loadClients(), loadCompanies(), loadDashboard()]).catch(displayError); }
});
const companyDirectory = mountCompanyDirectory({
  request, session: () => state.session, currentView: () => state.view,
  permissions: () => state.clientDirectoryPermissions || {},
  normalize: normalizedClientSearch, sectorLabel: sector => allModules.find(module => module.id === sector)?.label || sector || '',
  edit: client => clientWizard.open(client), onError: displayError,
  onVisibilitySaved: () => location.reload(),
  update(id, changes) {
    const record = state.clients?.find(client => client.id === id);
    if (!record) return;
    clientListRequest++;
    Object.assign(record, changes);
    if (changes.groupNames) fillGroupFilter($('companyGroupFilter'), state.clients);
    renderCompanies();
    if (typeof changes.active === 'boolean') {
      notice(changes.active ? 'Cadastro reativado.' : 'Cadastro desativado.');
      void Promise.all([loadCompanies(), loadDashboard()]).catch(displayError);
    }
  },
});
const editPortfolio = mountCompanyPortfolio('user', () => state.companies, cnpjLabel);
const userBadges = mountUserBadges($('userBadgesPanel'), {
  request, onSessionExpired: displayError,
  canManage: id => isAdmin() && $('userDialog').open && $('userForm').dataset.editId === id,
  onChanged(userId, nameBadges) {
    if (state.session?.user.id === userId) {
      state.session.user.nameBadges = nameBadges;
      renderSessionNames(state.session.user);
    }
    const user = state.users.find(person => person.id === userId);
    if (!user) return;
    user.nameBadges = nameBadges;
    const row = Array.from($('usersList').children).find(item => item.dataset.userId === userId);
    row?.querySelector('.list-row-main')?.replaceWith(renderUserIdentity(user));
  },
});
const newPortfolio = mountCompanyPortfolio('newUser', () => state.companies, cnpjLabel);
setupEvents();
const sectorNavigation = mountSectorNavigation();
const tickets = mountSupportTickets({ root: $('supportTicketsView'), request });
const club = mountClub($('clubRoot'), { request, onAuthError: displayError });
const maxhub = mountMaxHub($('maxHubRoot'), { request, onAuthError: displayError, onProfileChange: syncProfileAvatar });
const clientAdminAccess = mountClientAdminAccess({
  trigger: $('profileClientApp'), request,
  allowed: () => isAdmin() && state.session?.user?.active === true,
  onAuthError: displayError,
});
mountPortal(() => openChat(), () => sectorNavigation.open('whatsapp'));
window.addEventListener('popstate', openLinkedChat);
async function restoreSession() {
  $('sessionMessage').textContent = 'Verificando seu acesso…';
  $('sessionProgress').hidden = false;
  $('sessionRetry').hidden = true;
  let session;
  try {
    session = await request('/session', { signal: AbortSignal.timeout?.(16_000) });
  } catch {
    $('sessionProgress').hidden = true;
    $('sessionMessage').textContent = 'Não foi possível verificar seu acesso.';
    $('sessionRetry').hidden = false;
    return;
  }
  applySession(session);
}

void restoreSession();

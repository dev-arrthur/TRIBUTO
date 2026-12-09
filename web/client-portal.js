import { hydrateClientFeed, closeClientStories } from './client-feed-ui.js';
import { fetchClientJson } from './client-network.js';
import { renderClientBilling } from './client-billing.js';
import { renderDocumentRequests, mountClientDocumentAlerts } from './client-document-requests.js';
import { prepareClientDocument, CLIENT_DOCUMENT_MAX_BYTES } from './client-document-compression.js';
import { bottomNavigationModules, clientNavigationLabel, clientProfileInitials, dockIndicatorGeometry } from './client-navigation.js';
import { openClientAdminAccess } from './client-admin-access.js';
import { createClientAdminTools } from './client-admin-tools.js';
import { clientResourceUrl, clientSessionHeaders } from './client-session-context.js';
import { buildClientNotifications, unreadClientNotifications } from './client-notifications.js';
import { mountClientSidebar } from './client-navbar.js';

const portalParams = new URLSearchParams(window.location.search);
const adminMode = portalParams.get('admin') === '1';
const adminCompanyId = adminMode ? portalParams.get('empresa') || '' : null;
const assistMode = !adminMode && portalParams.get('assist') === '1';
const selectorMode = portalParams.get('selecionar') === '1';
const sessionContext = { assistMode, adminMode, adminCompanyId };
const resourceUrl = path => clientResourceUrl(path, { assistMode, adminCompanyId });

const $ = id => document.getElementById(id);
const login = $('clientLogin');
const change = $('clientChange');
const username = $('clientUsername');
const current = $('clientCurrentPassword');
const password = $('clientNewPassword');
const confirmation = $('clientConfirmPassword');
const logout = $('clientLogout');
const accountLogout = $('clientAccountLogout');
const documentDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' });
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
let session;
let view;
let moduleVersion = 0;
let avatarVersion = 0;
let avatarObjectUrl = null;
let overflowModuleIds = new Set();
let adminCsrfToken = null;
let adminCompanies = [];
let adminHasMore = false;
let adminSearchVersion = 0;
let adminSearchTimer = null;
let adminNavigating = false;
let adminPortalAvailable = false;
const clientLoginMode = new URLSearchParams(window.location.search).get('entrar') === '1';
let notificationVersion = 0;
let notificationItems = [];
let notificationErrors = false;
let profileVersion = 0;
mountClientSidebar();

async function request(path, body, method = body === undefined ? 'GET' : 'POST') {
  return fetchClientJson('/v1/client/' + path, {
    method,
    credentials: 'same-origin', redirect: 'error',
    headers: {
      accept: 'application/json',
      ...clientSessionHeaders(sessionContext),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(session?.csrfToken ? { 'x-csrf-token': session.csrfToken } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, {timeoutMs:body?.file ? 90_000 : 10_000});
}

const documentAlerts=mountClientDocumentAlerts({
  banner:$('clientDocumentAlert'),
  dialog:$('clientDocumentRequestDialog'),
  body:$('clientDocumentRequestDialogBody'),
  title:$('clientDocumentRequestDialogTitle'),
  subtitle:$('clientDocumentRequestDialogSubtitle'),
  description:$('clientDocumentAlertDescription'),
  openButton:$('clientDocumentAlertOpen'),
  closeButton:$('clientDocumentRequestDialogClose'),
  request,
  renderAdminActions: item => adminTools.requestActions(item),
  onUploaded:async()=>{
    if(view!=='account')return;
    await loadNotifications();
    const docs=session?.modules?.find(item=>item.id==='documentos');
    if(docs && location.hash==='#modulo-documentos')
      await openModule(docs,1,false,'Documento enviado com sucesso.');
    else if(view==='account')showAccountRoute(false);
  },
});

const adminTools = createClientAdminTools({
  request: (path, { method = 'GET', body } = {}) => request('admin/' + path, body, method),
  isAdmin: () => view === 'account' && session?.administrative === true && session?.client?.id === adminCompanyId,
  modules: () => session?.modules || [],
  onSaved: async notice => {
    documentAlerts.hide();
    try {
      showSession(await request('session'), false);
      if (view === 'account') feedback('clientAdministrativeStatus', notice);
    } catch (error) {
      if (error.status === 401) present(error);
      else feedback('clientAdministrativeStatus', notice + ' Atualize a página para recarregar os dados.');
    }
  },
});

async function requestPlatform(path, { method = 'GET', body } = {}) {
  return fetchClientJson('/v1/platform' + path, {
    method, credentials: 'same-origin', redirect: 'error',
    headers: {
      accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(method !== 'GET' && adminCsrfToken ? { 'x-csrf-token': adminCsrfToken } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function renderAdminCompanies() {
  const term = $('clientAdminSearch').value.trim();
  const matches = adminCompanies;
  const holder = $('clientAdminCompanies');
  holder.replaceChildren();
  if (!matches.length) {
    holder.append(element('p', term ? 'Nenhuma empresa corresponde à busca.' : 'Nenhuma empresa ativa disponível para este administrador.', 'client-admin-empty'));
    feedback('clientAdminStatus', '');
    return;
  }
  const maxShown = 40;
  feedback('clientAdminStatus', matches.length + (matches.length === 1 ? ' empresa disponível.' : ' empresas disponíveis.')
    + (adminHasMore || matches.length > maxShown ? ' Refine a busca por código ou nome para ver as demais.' : ''));
  for (const company of matches.slice(0, maxShown)) {
    const button = element('button', '', 'client-admin-company');
    button.type = 'button';
    const symbol = element('span', '', 'client-admin-company-icon');
    symbol.append(glyph('buildings'));
    const details = element('span', '', 'client-admin-company-copy');
    details.append(element('strong', company.name || company.nickname || 'Empresa'));
    details.append(element('small', ['Cód. ' + (company.code || '—'), company.document].filter(Boolean).join(' · ')));
    button.append(symbol, details, glyph('arrow-up-right'));
    button.addEventListener('click', async () => {
      if (adminNavigating) return;
      adminNavigating = true;
      button.disabled = true;
      feedback('clientError', '');
      feedback('clientAdminStatus', 'Abrindo painel da empresa…');
      try {
        await openClientAdminAccess(requestPlatform, company.id);
      } catch (error) {
        adminNavigating = false;
        button.disabled = false;
        feedback('clientAdminStatus', error.message || 'Não foi possível iniciar o acesso administrativo.');
      }
    });
    holder.append(button);
  }
}

$('clientAdminLoginAsClient').addEventListener('click', () => {
  // O login normal exige a senha própria do cliente. Nunca transfere a sessão de suporte.
  adminNavigating = false;
  session = null;
  show('login', { notice:'Acesse como cliente com o CNPJ, CPF ou CAEPF e a senha pessoal. No primeiro acesso, utilize o código de ativação enviado pela Maximum.' });
  username.focus();
});
$('clientLoginBackToAdmin').addEventListener('click', () => {
  if (adminPortalAvailable) { session=null; show('admin'); void loadAdminCompanies(); }
});
async function loadAdminCompanies() {
  const version = ++adminSearchVersion;
  if (view !== 'admin' || adminNavigating) return;
  $('clientAdminReload').hidden = true;
  feedback('clientAdminStatus', 'Buscando empresas…');
  try {
    const data = await requestPlatform('/clients/admin-app-search?q=' + encodeURIComponent($('clientAdminSearch').value.trim()));
    if (version !== adminSearchVersion || view !== 'admin' || adminNavigating) return;
    adminCompanies = (Array.isArray(data.clients) ? data.clients : []).filter(company => company.active === true);
    adminHasMore = Boolean(data.hasMore);
    renderAdminCompanies();
  } catch (error) {
    if (version !== adminSearchVersion || view !== 'admin') return;
    feedback('clientAdminStatus', error.message || 'Não foi possível consultar as empresas.');
    $('clientAdminReload').hidden = false;
  }
}
$('clientAdminSearch').addEventListener('input', () => {
  if (view !== 'admin' || adminNavigating) return;
  clearTimeout(adminSearchTimer);
  adminSearchVersion++;
  $('clientAdminCompanies').replaceChildren();
  feedback('clientAdminStatus', 'Buscando empresas…');
  adminSearchTimer = setTimeout(() => { void loadAdminCompanies(); }, 250);
});

function feedback(id, value) {
  const target = $(id);
  target.textContent = value;
  target.hidden = !value;
}

function show(nextView, { focus = true, notice = '', error = '' } = {}) {
  view = nextView;
  moduleVersion++;
  const isChanging = view === 'activate' || view === 'change';
  const isActive = view === 'account';
  const copy = {
    loading: ['Portal do Cliente', 'Verificando seu acesso…'],
    retry: ['Portal do Cliente', ''],
    admin: ['Acessar App Cliente', 'Busque pelo código ou nome da empresa para abrir o aplicativo com acesso administrativo.'],
    adminEnd: ['Acesso administrativo encerrado', 'Volte ao painel e selecione a empresa novamente para continuar.'],
    assistEnd: ['Acesso assistido encerrado', 'Inicie uma nova sessão de suporte pelo painel administrativo da Maximum.'],
    login: ['Entrar no portal', 'Use o CNPJ, CPF ou CAEPF do cadastro e sua senha ou código de primeiro acesso.'],
    activate: ['Definir sua primeira senha', 'Crie uma senha pessoal para acessar o portal.'],
    change: ['Alterar senha', 'Confirme sua senha atual e escolha uma nova senha.'],
    account: ['Seu acesso está ativo', 'Você está no Portal do Cliente Maximum.'],
  };
  const [title, description] = copy[view];
  $('clientAuthLayout').hidden = isActive;
  $('clientAdminReturn').hidden = !['assistEnd','adminEnd'].includes(view);
  $('clientEditPassword').hidden = isActive && Boolean(session?.assisted || session?.administrative);
  $('clientAssistedNotice').hidden = !isActive || !session?.assisted;
  $('clientAdministrativeNotice').hidden = !isActive || !session?.administrative;
  $('clientAdminActor').textContent = isActive && session?.administrative
    ? session.client.name + ' · ' + (session.administration?.actorName || 'Administrador Maximum') : '';
  feedback('clientAdministrativeStatus', '');
  $('clientRoleTag').textContent = isActive && session?.administrative ? 'Administrador' : isActive && session?.assisted ? 'Suporte • leitura' : 'Área segura';
  $('clientAssistName').textContent = isActive && session?.assisted
    ? 'Administrador: ' + (session.assistance?.actorName || 'Maximum') + ' · Sessão temporária' : '';
  $('clientAccount').hidden = !isActive;
  $('clientSkip').href = isActive ? '#clientWorkspace' : '#clientContent';
  $('clientTitle').textContent = title;
  $('clientDescription').textContent = description;
  $('clientDescription').hidden = !description;
  $('clientAdminAccess').hidden = view !== 'admin';
  $('clientLoginBackToAdmin').hidden = view !== 'login' || !adminPortalAvailable;
  $('clientLoginHelp').hidden = ['admin','assistEnd','adminEnd'].includes(view);
  login.hidden = view !== 'login';
  change.hidden = !isChanging;
  $('clientRetry').hidden = view !== 'retry';
  $('clientActions').hidden = !isChanging;
  $('clientBackToAccount').hidden = view !== 'change';
  $('clientCurrentField').hidden = view !== 'change';
  current.required = view === 'change';
  $('clientName').textContent = isActive ? session.client.name : '';
  $('clientModuleLinks').replaceChildren();
  $('clientModuleData').replaceChildren();
  closeHeaderPopovers();
  if (!isActive) {
    documentAlerts.hide();
    closeClientStories();
    adminTools.close();
    adminSearchVersion++;
    notificationVersion++;
    notificationItems = [];
  }
  feedback('clientNotice', notice);
  feedback('clientError', error);
  feedback('clientAccountError', isActive ? error : '');
  if (isActive) {
    renderModuleLinks();
    renderProfileIdentity();
    void loadProfilePhoto();
    void loadNotifications();
    const localHour = Number(new Intl.DateTimeFormat('pt-BR', { hour:'numeric', hourCycle:'h23', timeZone:'America/Sao_Paulo' }).format(new Date()));
    $('clientGreeting').textContent = localHour < 12 ? 'Bom dia!' : localHour < 18 ? 'Boa tarde!' : 'Boa noite!';
    $('clientHomeDate').textContent = new Intl.DateTimeFormat('pt-BR', { weekday:'long', day:'2-digit', month:'long', timeZone:'America/Sao_Paulo' }).format(new Date());
    $('clientHomeDate').dateTime = todayInSaoPaulo();
    showAccountRoute(focus);
    return;
  }
  resetProfilePhoto();
  if (focus) $('clientTitle').focus();
}

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function glyph(name) {
  const node = element('i', '', 'bi bi-' + name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}


const dockNav = $('clientBottomNav');
let dockFrame = 0;

function updateDockIndicator() {
  dockFrame = 0;
  const indicator = $('clientDockIndicator');
  if (view !== 'account' || !dockNav.getClientRects().length || !indicator.getClientRects().length) {
    dockNav.removeAttribute('data-dock-ready');
    return;
  }
  const more = $('clientMoreModules');
  // Enquanto a folha Mais estiver aberta, o indicador acompanha esse botão.
  const target = more.getAttribute('aria-expanded') === 'true' && !more.hidden
    ? more : dockNav.querySelector('.client-bottom-item.active:not([hidden])') || $('clientBottomHome');
  const diameter = indicator.getBoundingClientRect().width || 58;
  const position = dockIndicatorGeometry(dockNav.getBoundingClientRect(), target.getBoundingClientRect(), diameter);
  if (!position) return;
  dockNav.style.setProperty('--dock-x', position.x + 'px');
  dockNav.style.setProperty('--dock-y', position.y + 'px');
  dockNav.dataset.dockReady = 'true';
}

function scheduleDockIndicator() {
  if (dockFrame) cancelAnimationFrame(dockFrame);
  dockFrame = requestAnimationFrame(updateDockIndicator);
}

// O layout pode mudar quando uma empresa libera módulos, ao girar o celular,
// ao ampliar a tela ou quando a viewport móvel ajusta suas dimensões.
window.addEventListener('resize', scheduleDockIndicator, { passive: true });
window.visualViewport?.addEventListener('resize', scheduleDockIndicator, { passive: true });
if (typeof ResizeObserver === 'function') new ResizeObserver(scheduleDockIndicator).observe(dockNav);

function renderModuleLinks() {
  const modules = session.modules ?? [];
  $('clientNoModules').hidden = modules.length > 0;
  $('clientSidebarModuleLinks').replaceChildren(...modules.map(({ id, label, icon }) => {
    const link = element('a', '', 'client-side-link');
    link.href = '#modulo-' + id;
    link.setAttribute('aria-label', label);
    link.title = label;
    link.append(glyph(icon), element('span', label));
    return link;
  }));
  const has = id => modules.some(module => module.id === id);
  $('clientHeroQuickAction').hidden = !has('financeiro');
  $('clientHeroDocuments').hidden = !has('documentos');
  $('clientAllBills').hidden = !has('financeiro');
  // A página inicial usa um único atalho de documentos para evitar duplicidade.
  $('clientQuickDocuments').hidden = !has('documentos');
  $('clientQuickFinance').hidden = !has('financeiro');
  $('clientQuickGuides').hidden = !has('guias');
  const { primary, other } = bottomNavigationModules(modules);
  overflowModuleIds = new Set(other.map(item => item.id));
  const bottomItem = ({ id, label, icon }, className = 'client-bottom-item') => {
    const link = element('a', '', className);
    link.href = '#modulo-' + id;
    link.setAttribute('aria-label', label);
    link.title = label;
    link.append(glyph(icon), element('span', className === 'client-bottom-item' ? clientNavigationLabel(id, label) : label));
    return link;
  };
  $('clientBottomModuleLinks').replaceChildren(...primary.map(item => bottomItem(item)));
  $('clientMoreLinks').replaceChildren(...other.map(item => bottomItem(item, 'client-more-link')));
  $('clientMoreModules').hidden = other.length === 0;
  $('clientModuleLinks').replaceChildren(...modules.map(({ id, label, icon, description }) => {
    const link = element('a', '', 'client-module-link');
    link.href = '#modulo-' + id;
    const copy = element('div', '', 'client-module-link-copy');
    copy.append(element('strong', label), element('span', description));
    link.append(glyph(icon), copy, glyph('chevron-right'));
    return link;
  }));
  scheduleDockIndicator();
}



function closeQuickMenu({ focus = false } = {}) {
  $('clientQuickMenu').hidden = true;
  $('clientContactPanel').hidden = true;
  $('clientQuickContact').setAttribute('aria-expanded', 'false');
  $('clientQuickTrigger').setAttribute('aria-expanded', 'false');
  if (focus && view === 'account') $('clientQuickTrigger').focus();
}

function closeNotificationPanel({ focus = false } = {}) {
  $('clientNotifyPanel').hidden = true;
  $('clientNotifyTrigger').setAttribute('aria-expanded', 'false');
  if (focus && view === 'account') $('clientNotifyTrigger').focus();
}

function closeHeaderPopovers() {
  closeProfileMenu();
  closeQuickMenu();
  closeNotificationPanel();
}

function formatCompanyDocument(value) {
  const raw = String(value || '');
  if (/^\d{14}$/.test(raw)) return raw.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (/^\d{11}$/.test(raw)) return raw.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return raw || 'Não informado';
}

function renderProfileDetails(profile) {
  const entries = [
    ['Documento', formatCompanyDocument(profile.document)],
    ['Razão social / titular', profile.legalName],
    ['Nome fantasia', profile.tradeName],
    ['Código Maximum', profile.code],
    ['Grupo', profile.groupName],
    ['Endereço', [profile.street, profile.streetNumber, profile.complement].filter(Boolean).join(', ')],
    ['Bairro', profile.district],
    ['Cidade / UF', [profile.city, profile.state].filter(Boolean).join(' / ')],
    ['CEP', profile.postalCode],
    ['Telefones', Array.isArray(profile.phones) ? profile.phones.join(' · ') : ''],
    ['Site', profile.website],
  ].filter(([label, value]) => value != null && String(value).trim() !== '');
  const data = $('clientProfileData');
  data.replaceChildren();
  for (const [label, value] of entries) {
    const line = element('div', '', 'client-profile-data-row');
    line.append(element('dt', label), element('dd', String(value)));
    data.append(line);
  }
  const list = $('clientProfileContacts');
  list.replaceChildren();
  const contacts = Array.isArray(profile.contacts) ? profile.contacts : [];
  if (contacts.length) {
    list.append(element('strong', 'Contatos da empresa', 'client-profile-contact-heading'));
    for (const contact of contacts) {
      const card = element('div', '', 'client-profile-contact');
      card.append(element('strong', contact.name || 'Contato'));
      const details = [contact.role, contact.email, contact.phone].filter(Boolean);
      if (details.length) card.append(element('small', details.join(' · ')));
      list.append(card);
    }
  }
  $('clientProfileDataStatus').textContent = entries.length
    ? 'Informações cadastradas junto à Maximum.'
    : 'Não há informações cadastrais adicionais disponíveis.';
}

async function loadProfileDetails() {
  if (view !== 'account' || !session?.client) return;
  const version = ++profileVersion;
  const clientId = session.client.id;
  $('clientProfileDataStatus').textContent = 'Carregando dados da empresa…';
  try {
    const { profile } = await request('profile');
    if (version !== profileVersion || view !== 'account' || session?.client?.id !== clientId) return;
    renderProfileDetails(profile || {});
  } catch (error) {
    if (version !== profileVersion || view !== 'account') return;
    $('clientProfileDataStatus').textContent = error.message || 'Não foi possível consultar o perfil.';
    $('clientProfileData').replaceChildren();
    $('clientProfileContacts').replaceChildren();
  }
}

function todayInSaoPaulo() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(new Date()).filter(item => item.type !== 'literal').map(item => [item.type, item.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

function seenNotificationIds() {
  if (!session?.client?.id || session.assisted) return [];
  try {
    const stored = JSON.parse(localStorage.getItem('maximum:client-notices:v1:' + (session.administrative ? 'admin:' : '') + session.client.id) || '[]');
    return Array.isArray(stored) ? stored.filter(id => typeof id === 'string').slice(-80) : [];
  } catch { return []; }
}

function saveSeenNotificationIds(ids) {
  if (!session?.client?.id || session.assisted) return;
  try {
    // Somente IDs opacos, jamais o conteúdo dos documentos ou valores financeiros.
    localStorage.setItem('maximum:client-notices:v1:' + (session.administrative ? 'admin:' : '') + session.client.id,
      JSON.stringify(ids.filter(id => typeof id === 'string').slice(-80)));
  } catch { /* Armazenamento pode estar desabilitado no navegador. */ }
}

function renderNotifications() {
  const unread = unreadClientNotifications(notificationItems, seenNotificationIds());
  const badge = $('clientNotifyDot');
  badge.hidden = unread.length === 0;
  $('clientNotifyTrigger').setAttribute('aria-label',
    unread.length ? 'Notificações da empresa, ' + unread.length + ' não lidas' : 'Notificações da empresa');
  $('clientNotifySummary').textContent = notificationErrors
    ? 'Alguns serviços não puderam ser consultados. Atualize para tentar novamente.'
    : notificationItems.length
      ? notificationItems.length + ' avisos baseados nos registros recentes da sua empresa.'
      : 'Nenhum aviso recente para sua empresa.';
  const list = $('clientNotifyList');
  list.replaceChildren();
  const unreadIds = new Set(unread.map(item => item.id));
  for (const item of notificationItems) {
    const link = element('a', '', 'client-notify-item' + (unreadIds.has(item.id) ? ' is-unread' : ''));
    link.href = item.href;
    const mark = element('span', '', 'client-notify-icon is-' + item.kind);
    mark.append(glyph(item.icon));
    const copy = element('span', '', 'client-notify-copy');
    copy.append(element('strong', item.title), element('small', item.message));
    link.append(mark, copy);
    if (unreadIds.has(item.id)) link.append(element('i', '', 'client-notify-unread-mark'));
    link.addEventListener('click', event => {
      saveSeenNotificationIds([...seenNotificationIds(), item.id]);
      closeHeaderPopovers();
      const requestId=/^solicitacao:([a-f0-9-]{36}):/i.exec(item.id)?.[1];
      if(requestId && view==='account' && session?.client?.id) {
        event.preventDefault();
        void request('document-requests/'+encodeURIComponent(requestId))
          .then(data=>{
            if(view==='account'&&data?.item)documentAlerts.open(data.item,session.client.id,{assistMode:Boolean(session?.assisted),adminCompanyId});
          })
          .catch(()=>{window.location.hash='#modulo-documentos';});
      }
    });
    list.append(link);
  }
  $('clientNotifyReadAll').hidden = Boolean(session?.assisted) || unread.length === 0;
}

async function loadNotifications() {
  if (view !== 'account' || !session?.client) return;
  const version = ++notificationVersion;
  const companyId = session.client.id;
  const allowed = new Set((session.modules ?? []).map(item => item.id));
  const ids = ['financeiro', 'guias', 'documentos'].filter(id => allowed.has(id));
  $('clientNotifySummary').textContent = 'Consultando avisos da sua empresa…';
  notificationErrors = false;
  const loaded = {};
  const errors = [];
  const tasks = ids.map(async id => {
    try {
      const result = await request('modules/' + id);
      loaded[id] = result.data;
    } catch (error) { errors.push(error); }
  });
  if (allowed.has('documentos')) tasks.push((async () => {
    try { loaded.requests = await request('document-requests'); }
    catch (error) { errors.push(error); }
  })());
  await Promise.all(tasks);
  if (version !== notificationVersion || view !== 'account' || session?.client?.id !== companyId) return;
  notificationItems = buildClientNotifications(loaded, todayInSaoPaulo());
  if(allowed.has('documentos')&&loaded.requests){
    documentAlerts.update(loaded.requests,companyId,{assistMode:Boolean(session?.assisted),adminCompanyId});
  } else if(!allowed.has('documentos'))documentAlerts.hide();
  notificationErrors = errors.length > 0;
  renderNotifications();
}

// Confere avisos periodicamente apenas enquanto o portal está aberto e visível.
setInterval(()=>{
  if(view==='account'&&!document.hidden&&session?.modules?.some(m=>m.id==='documentos'))
    void loadNotifications();
},60000);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&view==='account'&&session?.modules?.some(m=>m.id==='documentos'))
    void loadNotifications();
});

$('clientQuickTrigger').addEventListener('click', () => {
  const menu = $('clientQuickMenu');
  const open = menu.hidden && $('clientContactPanel').hidden;
  closeHeaderPopovers();
  menu.hidden = !open;
  $('clientQuickTrigger').setAttribute('aria-expanded', String(open));
});
$('clientQuickContact').addEventListener('click', () => {
  $('clientQuickMenu').hidden = true;
  $('clientContactPanel').hidden = false;
  $('clientQuickContact').setAttribute('aria-expanded', 'true');
  $('clientQuickTrigger').setAttribute('aria-expanded', 'true');
  $('clientContactBack').focus();
});
$('clientContactBack').addEventListener('click', () => {
  $('clientContactPanel').hidden = true;
  $('clientQuickMenu').hidden = false;
  $('clientQuickContact').setAttribute('aria-expanded', 'false');
  $('clientQuickContact').focus();
});
$('clientContactPanel').addEventListener('click', event => {
  if (event.target.closest('a')) closeQuickMenu();
});
$('clientQuickMenu').addEventListener('click', event => {
  if (event.target.closest('a')) closeQuickMenu();
});
$('clientNotifyTrigger').addEventListener('click', () => {
  const panel = $('clientNotifyPanel');
  const open = panel.hidden;
  closeHeaderPopovers();
  panel.hidden = !open;
  $('clientNotifyTrigger').setAttribute('aria-expanded', String(open));
  if (open) void loadNotifications();
});
$('clientNotifyRefresh').addEventListener('click', () => { void loadNotifications(); });
$('clientNotifyReadAll').addEventListener('click', () => {
  saveSeenNotificationIds([...seenNotificationIds(), ...notificationItems.map(item => item.id)]);
  renderNotifications();
});

function closeProfileMenu({ focus = false } = {}) {
  const menu = $('clientProfileMenu');
  if (!menu.hidden) profileVersion++;
  menu.hidden = true;
  $('clientProfileDetails').hidden = true;
  $('clientProfileViewDetails').setAttribute('aria-expanded', 'false');
  $('clientProfileTrigger').setAttribute('aria-expanded', 'false');
  $('clientSidebarProfile').setAttribute('aria-expanded', 'false');
  $('clientSidebarProfile').classList.remove('active');
  if (focus && view === 'account') $('clientProfileTrigger').focus();
}

function renderProfileIdentity() {
  const name = session?.client?.name || 'Sua empresa';
  $('clientProfileShortName').textContent = name;
  $('clientProfileFullName').textContent = name;
  $('clientProfileDocument').textContent = session?.client?.username || '';
  $('clientProfileInitials').textContent = clientProfileInitials(name);
  $('clientPhotoActions').hidden = Boolean(session?.assisted);
  $('clientEditPassword').hidden = Boolean(session?.assisted || session?.administrative);
  feedback('clientPhotoStatus', '');
}

function resetProfilePhoto() {
  avatarVersion++;
  if (avatarObjectUrl) URL.revokeObjectURL(avatarObjectUrl);
  avatarObjectUrl = null;
  const picture = $('clientProfilePhoto');
  picture.hidden = true;
  picture.removeAttribute('src');
  $('clientProfileInitials').hidden = false;
  $('clientRemovePhoto').hidden = true;
}

async function loadProfilePhoto() {
  resetProfilePhoto();
  if (!session?.client || session.mustChangePassword) return;
  const version = avatarVersion;
  try {
    const response = await fetch('/v1/client/avatar', {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: clientSessionHeaders(sessionContext),
    });
    if (!response.ok) return; // Sem foto cadastrada: manter as iniciais.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(response.headers.get('content-type'))) return;
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    if (version !== avatarVersion || view !== 'account') {
      URL.revokeObjectURL(url);
      return;
    }
    avatarObjectUrl = url;
    const picture = $('clientProfilePhoto');
    picture.src = url;
    picture.hidden = false;
    $('clientProfileInitials').hidden = true;
    $('clientRemovePhoto').hidden = Boolean(session?.assisted);
  } catch {
    // A ausência de foto não bloqueia o painel nem o acesso assistido.
  }
}

async function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(file);
  });
}

$('clientProfileTrigger').addEventListener('click', () => {
  const menu = $('clientProfileMenu');
  const open = menu.hidden;
  closeHeaderPopovers();
  menu.hidden = !open;
  $('clientProfileTrigger').setAttribute('aria-expanded', String(open));
  $('clientSidebarProfile').setAttribute('aria-expanded', String(open));
  $('clientSidebarProfile').classList.toggle('active', open);
  if (open) {
    $('clientProfileViewDetails').focus();
  }
});
$('clientSidebarProfile').addEventListener('click', () => {
  $('clientProfileTrigger').click();
});
$('clientProfileViewDetails').addEventListener('click', () => {
  const details = $('clientProfileDetails');
  const open = details.hidden;
  details.hidden = !open;
  $('clientProfileViewDetails').setAttribute('aria-expanded', String(open));
  if (open) void loadProfileDetails();
  else profileVersion++;
});
$('clientProfileClose').addEventListener('click', () => closeProfileMenu({ focus: true }));
document.addEventListener('pointerdown', event => {
  if (view !== 'account') return;
  if (!$('clientProfileWrap').contains(event.target) && !$('clientSidebarProfile').contains(event.target)) closeProfileMenu();
  if (!$('clientQuickWrap').contains(event.target)) closeQuickMenu();
  if (!$('clientNotifyWrap').contains(event.target)) closeNotificationPanel();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!$('clientProfileMenu').hidden) { event.preventDefault(); closeProfileMenu({ focus: true }); }
  else if (!$('clientQuickMenu').hidden || !$('clientContactPanel').hidden) { event.preventDefault(); closeQuickMenu({ focus: true }); }
  else if (!$('clientNotifyPanel').hidden) { event.preventDefault(); closeNotificationPanel({ focus: true }); }
});

$('clientUploadPhoto').addEventListener('click', () => {
  if (view === 'account' && !session?.assisted) $('clientPhotoFile').click();
});

$('clientPhotoFile').addEventListener('change', async event => {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file || session?.assisted || view !== 'account') return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
    || file.size === 0 || file.size > 512 * 1024) {
    feedback('clientPhotoStatus', 'Escolha uma imagem PNG, JPG ou WebP de até 512 KB.');
    input.value = '';
    return;
  }
  input.disabled = true;
  feedback('clientPhotoStatus', 'Salvando foto da empresa…');
  try {
    await request('avatar', { mimeType: file.type, base64: await fileBase64(file) });
    await loadProfilePhoto();
    feedback('clientPhotoStatus', 'Foto atualizada com sucesso.');
  } catch (error) {
    feedback('clientPhotoStatus', error.message || 'Falha ao salvar a foto.');
  } finally {
    input.disabled = false;
    input.value = '';
  }
});

$('clientRemovePhoto').addEventListener('click', async () => {
  if (session?.assisted || view !== 'account') return;
  $('clientRemovePhoto').disabled = true;
  feedback('clientPhotoStatus', 'Removendo foto…');
  try {
    const response = await fetch('/v1/client/avatar', {
      method: 'DELETE', credentials: 'same-origin', redirect: 'error',
      headers: { 'x-csrf-token': session.csrfToken, ...clientSessionHeaders(sessionContext) },
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.message || 'Não foi possível remover a foto.');
    resetProfilePhoto();
    feedback('clientPhotoStatus', 'Foto removida. As iniciais serão exibidas.');
  } catch (error) {
    feedback('clientPhotoStatus', error.message);
  } finally {
    $('clientRemovePhoto').disabled = false;
  }
});

$('clientMoreModules').addEventListener('click', () => {
  const dialog = $('clientMoreDialog');
  if (dialog.open) return;
  $('clientMoreModules').setAttribute('aria-expanded', 'true');
  dialog.showModal();
  scheduleDockIndicator();
});
$('clientMoreClose').addEventListener('click', () => $('clientMoreDialog').close());
$('clientMoreDialog').addEventListener('close', () => {
  $('clientMoreModules').setAttribute('aria-expanded', 'false');
  scheduleDockIndicator();
});
$('clientMoreLinks').addEventListener('click', event => {
  if (event.target.closest('a') && $('clientMoreDialog').open) $('clientMoreDialog').close();
});

function fieldRows(rows) {
  const details = element('dl', '', 'client-module-fields');
  for (const [title, value] of rows) {
    const field = element('div');
    field.append(element('dt', title), element('dd', value || 'Não informado'));
    details.append(field);
  }
  return details;
}

function moduleGroup(title, ...content) {
  const group = element('div', '', 'client-module-group');
  group.append(element('h2', title), ...content);
  return group;
}

const empty = text => element('p', text, 'client-portal-empty');

function organization(data) {
  const fields = [
    ['Código da empresa', data.code], [data.type === 'pf' ? 'Nome completo' : 'Razão social', data.legalName],
    [{ pj: 'CNPJ', pf: 'CPF', caepf: 'CAEPF' }[data.type], data.document], ['Apelido e-Contínuo', data.nickname],
    ['Grupo de empresas', data.groupName],
  ];
  if (data.type !== 'pf') fields.push(['Nome fantasia', data.tradeName]);
  const address = [data.street, data.streetNumber, data.complement].filter(Boolean).join(', ');
  fields.push(['Endereço', address], ['Bairro', data.district], ['Cidade / UF', [data.city, data.state].filter(Boolean).join(' / ')],
    ['CEP', data.postalCode], ['Telefones', data.phones?.join(' · ')], ['Website', data.website]);
  const contacts = data.contacts.map(contact => fieldRows([
    ['Nome', contact.name], ['Cargo ou vínculo', contact.role], ['E-mail', contact.email], ['Telefone', contact.phone],
  ]));
  return [moduleGroup('Cadastro', fieldRows(fields)),
    moduleGroup('Contatos', ...(contacts.length ? contacts : [empty('Nenhum contato cadastrado.')]))];
}

function amountLabel(cents) {
  if (!/^\d+$/.test(cents)) return null;
  const value = BigInt(cents);
  const fraction = String(value % 100n).padStart(2, '0');
  return currency.formatToParts(value / 100n).map(part => part.type === 'fraction' ? fraction : part.value).join('');
}

function appendPagination(block, data, module) {
  if (data.page <= 1 && !data.hasMore) return;
  const pagination = element('div', '', 'client-portal-pagination');
  for (const [label, target, disabled] of [['Anterior', data.page - 1, data.page === 1], ['Próxima', data.page + 1, !data.hasMore]]) {
    if (label === 'Próxima') pagination.append(element('span', 'Página ' + data.page));
    const button = element('button', label, 'button button-quiet');
    button.type = 'button';
    button.disabled = disabled;
    button.onclick = () => { void openModule(module, target, true); };
    pagination.append(button);
  }
  block.append(pagination);
}

const workspaceLabels = { aberto: 'Em aberto', pago: 'Pago', cancelado: 'Cancelado', disponivel: 'Disponível',
  recebido: 'Recebido', 'em-analise': 'Em análise', conferido: 'Conferido' };

function uploadForm(module) {
  const form = element('form', '', 'client-upload-form');
  function addField(label, input) {
    const field = element('label', label, 'field');
    field.append(input);
    form.append(field);
    return input;
  }
  const file = addField('Arquivo', element('input'));
  file.type = 'file'; file.required = true;
  file.accept = '.pdf,.docx,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp';
  const help = element('small', 'PDF, Word (.docx), Excel (.xlsx), CSV, TXT ou imagem. Até 12 MB; acima de 2 MB tentamos compactar automaticamente.');
  file.after(help);
  const title = addField('Título (opcional)', element('input'));
  title.maxLength = 160;
  const competence = addField('Competência (opcional)', element('input'));
  competence.type = 'month';
  const description = addField('Observações (opcional)', element('textarea'));
  description.maxLength = 2000; description.rows = 2;
  const send = element('button', 'Enviar documento', 'button button-primary');
  send.type = 'submit';
  const message = element('p'); message.setAttribute('role','status');
  form.append(send, message);
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    const document = file.files[0];
    if (!document?.size || document.size > CLIENT_DOCUMENT_MAX_BYTES) {
      message.textContent = 'Escolha um arquivo de até 12 MB.'; return;
    }
    send.disabled = true;
    message.textContent = 'Enviando documento…';
    const version = moduleVersion;
    try {
      const prepared = await prepareClientDocument(document,{onProgress:text=>message.textContent=text});
      message.textContent='Enviando documento à Maximum…';
      if (version !== moduleVersion) return;
      await request('modules/documentos', { title: title.value.trim() || document.name.slice(0,160),
        competence: competence.value, description: description.value, file: prepared.file });
      if (version !== moduleVersion) return;
      await openModule(module, 1, false, 'Documento enviado à Maximum.');
    } catch (error) {
      if (version !== moduleVersion) return;
      if (error.code === 'CLIENT_MODULE_FORBIDDEN') await refreshAfterPermissionChange(version, error.message);
      else if (error.status === 401) present(error);
      else message.textContent = error.message;
    } finally { send.disabled = false; }
  };
  return moduleGroup('Enviar documentação', form);
}

function workspaceList(module, data) {
  const isDocument = module.id === 'documentos';
  const list = element('ul', '', 'client-portal-invoices');
  for (const item of data.items) {
    const row = element('li', '', 'client-portal-invoice');
    const header = element('div', '', 'client-entry-heading');
    const badge = element('span', workspaceLabels[item.status] || item.status, 'client-entry-status');
    badge.dataset.status = item.status;
    header.append(element('h3', item.title), badge);
    row.append(header);
    if (item.description) row.append(element('p', item.description, 'client-entry-description'));
    const summary = [];
    if (item.competence) summary.push(['Competência', item.competence.slice(5) + '/' + item.competence.slice(0, 4)]);
    if (isDocument) {
      summary.push(['Enviado por', item.origin === 'cliente' ? 'Sua empresa' : 'Maximum'], ['Data de envio', documentDate.format(new Date(item.createdAt))]);
    } else {
      summary.push(['Vencimento', item.dueDate?.split('-').reverse().join('/')], ['Valor', amountLabel(item.amountCents)]);
    }
    row.append(fieldRows(summary));
    if (item.filename) {
      const download = element('a', 'Baixar ' + item.filename, 'client-file-download');
      download.href = resourceUrl('/v1/client/modules/' + module.id + '/' + encodeURIComponent(item.id) + '/arquivo');
      download.download = item.filename;
      row.append(download);
    }
    const adminActions = adminTools.workspaceActions(module, item);
    if (adminActions) row.append(adminActions);
    list.append(row);
  }
  const titles = { guias: 'Guias e impostos disponíveis', financeiro: 'Boletos e cobranças publicados', documentos: 'Documentos da empresa' };
  const noItems = { guias:'Ainda não há guias disponibilizadas pela Maximum.', financeiro:'Nenhum boleto ou cobrança foi publicado pela Maximum nesta página.',
    documentos:'Nenhum documento disponível nesta página.' };
  const block = moduleGroup(titles[module.id], data.items.length ? list : empty(noItems[module.id]));
  appendPagination(block, data, module);
  return isDocument && !session?.assisted ? [uploadForm(module), block] : [block];
}

function renderModule(module, data) {
  if (module.id === 'cadastro') return organization(data);
  if (module.id === 'financeiro') {
    const section = renderClientBilling(data, { assistMode, adminCompanyId, renderAdminActions: item => adminTools.workspaceActions(module,item) });
    appendPagination(section, data, module);
    return [section];
  }
  if (['documentos', 'guias'].includes(module.id)) return workspaceList(module, data);
  return [empty('Este serviço não faz parte do Portal do Cliente Maximum.')];
}

async function openModule(module, page, focus, notice = '') {
  $('atualizacoes').hidden = true;
  $('clientDeadlineAlert').hidden = true;
  closeClientStories();
  const version = ++moduleVersion;
  $('clientOverview').hidden = true;
  $('clientModule').hidden = false;
  $('clientModuleTitle').textContent = module.label;
  $('clientModuleDescription').textContent = module.description;
  $('clientHeaderSection').textContent = module.label;
  updateSidebarActive(module.id);
  $('clientModuleData').replaceChildren();
  feedback('clientModuleStatus', 'Carregando…');
  feedback('clientAccountError', '');
  if (focus) $('clientModuleTitle').focus();
  try {
    const modulesPromise = request('modules/' + module.id + (page > 1 ? '?page=' + page : ''));
    const requestsPromise = module.id === 'documentos'
      ? request('document-requests').catch(error => ({ error })) : Promise.resolve(null);
    const [{ data }, requestData] = await Promise.all([modulesPromise, requestsPromise]);
    if (version !== moduleVersion) return;
    const blocks = renderModule(module, data);
    if (module.id === 'documentos') {
      const requestSection = renderDocumentRequests(requestData?.error ? { items: [] } : requestData,
        { request, assistMode, adminCompanyId, renderAdminActions: item => adminTools.requestActions(item), onUpdated: async () => {
          await openModule(module,page,false,'Documento enviado com sucesso.');
          await loadNotifications();
        } });
      if (requestData?.error) requestSection.prepend(element('p',
        'Não foi possível consultar os pedidos de documentos: ' + requestData.error.message, 'client-feed-message'));
      blocks.unshift(requestSection);
    }
    const adminControls = adminTools.moduleControls(module);
    if (adminControls) blocks.unshift(adminControls);
    $('clientModuleData').replaceChildren(...blocks);
    feedback('clientModuleStatus', notice);
  } catch (error) {
    if (version !== moduleVersion) return;
    feedback('clientModuleStatus', '');
    if (error.code === 'CLIENT_MODULE_FORBIDDEN') {
      await refreshAfterPermissionChange(version, error.message);
      return;
    }
    present(error);
  }
}

async function refreshAfterPermissionChange(version, message) {
  try {
    const data = await request('session');
    if (version !== moduleVersion) return;
    window.history.replaceState(null, '', '#inicio');
    showSession(data);
    if (view === 'account') feedback('clientAccountError', message);
  } catch (error) {
    if (version === moduleVersion) present(error);
  }
}

function updateSidebarActive(moduleId = null) {
  $('clientSidebarDashboard').classList.toggle('active', !moduleId);
  $('clientBottomHome').classList.toggle('active', !moduleId);
  if (!moduleId) $('clientBottomHome').setAttribute('aria-current', 'page');
  else $('clientBottomHome').removeAttribute('aria-current');
  for (const link of $('clientBottomModuleLinks').querySelectorAll('a')) {
    const active = link.getAttribute('href') === '#modulo-' + moduleId;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const moreActive = Boolean(moduleId && overflowModuleIds.has(moduleId));
  $('clientMoreModules').classList.toggle('active', moreActive);
  $('clientMoreModules').setAttribute('aria-pressed', String(moreActive));
  for (const link of $('clientSidebarModuleLinks').querySelectorAll('a')) {
    const active = link.getAttribute('href') === '#modulo-' + moduleId;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // O módulo selecionado no menu Mais também deve destacar a opção correta.
  for (const link of $('clientMoreLinks').querySelectorAll('a')) {
    const active = link.getAttribute('href') === '#modulo-' + moduleId;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!moduleId) $('clientSidebarDashboard').setAttribute('aria-current', 'page');
  else $('clientSidebarDashboard').removeAttribute('aria-current');
  scheduleDockIndicator();
}

function showAccountRoute(focus = false) {
  if (view !== 'account') return;
  if ($('clientMoreDialog').open) $('clientMoreDialog').close();
  closeHeaderPopovers();
  const selected = window.location.hash.slice('#modulo-'.length);
  const module = window.location.hash.startsWith('#modulo-') && session.modules?.find(item => item.id === selected);
  if (module) {
    void openModule(module, 1, focus);
    return;
  }
  $('atualizacoes').hidden = false;
  $('clientDeadlineAlert').hidden = true;
  const version = ++moduleVersion;
  $('clientHeaderSection').textContent = 'Visão geral';
  updateSidebarActive();
  $('clientModule').hidden = true;
  $('clientModuleData').replaceChildren();
  $('clientOverview').hidden = false;
  void hydrateClientFeed({
    modules: session.modules ?? [], request, clientId: session.client.id, assisted: Boolean(session.assisted), adminCompanyId,
    onRequestOpen: item => documentAlerts.open(item,session.client.id,{assistMode:Boolean(session?.assisted),adminCompanyId}),
    onStoriesReady: () => {
      if (view !== 'account' || version !== moduleVersion || window.location.hash !== '#atualizacoes' || $('atualizacoes').hidden) return;
      requestAnimationFrame(() => {
        if (view !== 'account' || version !== moduleVersion || window.location.hash !== '#atualizacoes') return;
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        $('atualizacoes').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block:'start' });
      });
    },
    isCurrent: () => view === 'account' && version === moduleVersion,
  });
  if (focus && window.location.hash !== '#atualizacoes') $('clientName').focus();
}

function showSession(data, focus = true) {
  const validAdmin = !adminMode || (data?.administrative === true && data?.client?.id === adminCompanyId && data?.assisted !== true);
  session = data?.client && validAdmin ? data : null;
  show(session ? (session.mustChangePassword ? 'activate' : 'account') : adminMode ? 'adminEnd' : assistMode ? 'assistEnd' : 'login', { focus });
}

async function restoreSession() {
  show('loading', { focus:false });
  // Os modos administrativos explícitos usam sua própria sessão. No portal comum,
  // a sessão do cliente prevalece; a troca explícita abre o seletor de empresas.
  if (adminMode || assistMode) {
    try { showSession(await request('session'),false); }
    catch { show(adminMode ? 'adminEnd' : 'assistEnd',{error:'Não foi possível validar seu acesso à empresa.'}); }
    return;
  }
  try {
    const clientSession=await request('session');
    if (clientSession?.client && !selectorMode) { showSession(clientSession,false); return; }
  } catch { /* Sem sessão de cliente: oferecer login ou seleção administrativa. */ }
  try {
    const platform=await requestPlatform('/session');
    adminPortalAvailable=Boolean(platform.user?.active && platform.user.role==='admin' && platform.csrfToken);
    if (adminPortalAvailable) {
      adminCsrfToken=platform.csrfToken;
      if (!clientLoginMode) {
        adminNavigating=false;
        session=null;
        show('admin',{focus:false});
        await loadAdminCompanies();
        return;
      }
    }
  } catch { /* Um login interno indisponível não impede o acesso do cliente. */ }
  show('login',{focus:false});
}

function present(error) {
  if (error.status === 401 && error.code === 'UNAUTHORIZED') {
    session = null;
    change.reset();
    show(adminMode ? 'adminEnd' : assistMode ? 'assistEnd' : 'login', { error: error.message });
  } else {
    feedback(view === 'account' ? 'clientAccountError' : 'clientError', error.message || 'Não foi possível concluir. Tente novamente.');
  }
}

function busy(form, value) {
  form.setAttribute('aria-busy', value ? 'true' : 'false');
  form.querySelector('button[type="submit"]').disabled = value;
  logout.disabled = value;
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  feedback('clientError', '');
  feedback('clientNotice', '');
  busy(login, true);
  const field = $('clientPassword');
  try {
    const data = await request('login', { username: username.value, password: field.value });
    username.value = data.client.username;
    showSession(data);
  } catch (error) {
    present(error);
  } finally {
    field.value = '';
    busy(login, false);
  }
});

change.addEventListener('submit', async event => {
  event.preventDefault();
  feedback('clientError', '');
  if (password.value !== confirmation.value) {
    feedback('clientError', 'As duas senhas precisam ser iguais.');
    confirmation.focus();
    return;
  }
  busy(change, true);
  try {
    await request('change-password', {
      newPassword: password.value,
      ...(session.mustChangePassword ? {} : { currentPassword: current.value }),
    });
    username.value = session.client.username;
    session = null;
    change.reset();
    show('login', { notice: 'Senha definida. Entre com sua nova senha.' });
  } catch (error) {
    present(error);
  } finally {
    busy(change, false);
  }
});

$('clientEditPassword').addEventListener('click', () => {
  if (session?.administrative || session?.assisted) return;
  change.reset();
  show('change');
  current.focus();
});
$('clientBackToAccount').addEventListener('click', () => {
  change.reset();
  show('account');
});
$('clientSkip').addEventListener('click', event => {
  event.preventDefault();
  $(view === 'account' ? 'clientWorkspace' : 'clientContent').focus();
});
window.addEventListener('hashchange', () => showAccountRoute(true));
$('clientRetry').addEventListener('click', restoreSession);
$('clientAdminReload').addEventListener('click', () => {
  $('clientAdminReload').hidden = true;
  if (view === 'admin') void loadAdminCompanies();
  else void restoreSession();
});
$('clientHomeRefresh').addEventListener('click', () => {
  if (view === 'account') showAccountRoute(false);
});
async function leave(destination = '/painel') {
  closeHeaderPopovers();
  if ($('clientMoreDialog').open) $('clientMoreDialog').close();
  logout.disabled = accountLogout.disabled = true;
  try {
    await request('logout', {});
    if (adminMode) { window.location.assign(destination); return; }
    session = null;
    change.reset();
    window.history.replaceState(null, '', window.location.pathname);
    show(assistMode ? 'assistEnd' : 'login');
  } catch (error) {
    present(error);
  } finally {
    logout.disabled = accountLogout.disabled = false;
  }
}
logout.addEventListener('click', () => void leave());
accountLogout.addEventListener('click', () => void leave());
$('clientAdminSwitchCompany').addEventListener('click', () => void leave('/cliente?selecionar=1'));
$('clientAdminBackToPlatform').addEventListener('click', () => void leave('/painel'));
$('clientAdminEditProfile').addEventListener('click', () => void adminTools.openProfile());
$('clientAdminEditModules').addEventListener('click', () => adminTools.openModules());

document.documentElement.dataset.clientPortalBooted = 'true';
void restoreSession();

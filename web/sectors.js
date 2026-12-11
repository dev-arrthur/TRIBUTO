import { AGENT_OVERVIEW, AGENT_MANAGE } from './technology-agents.js';
import { getSectorWhatsAppUnread, mountSectorWhatsApp } from './sector-whatsapp.js';
import { setWhatsAppNotification } from './portal.js';
import { rhNavigation } from './maxhub-navigation.js';
import { fiscalNavigation, fiscalCompanyPanel, fiscalCompanyUrl, fiscalCompanyRoute } from './fiscal-navigation.js';

const get = (id) => document.getElementById(id);
const areas = ['setor', 'whatsapp'];
const titles = { setor: 'Setor', whatsapp: 'WhatsApp' };
const icons = { 'app-cliente':'person-badge', 'clientes-sucesso':'buildings', overview: 'grid', obrigacoes: 'list-task', entregas: 'check2', carteira: 'briefcase', activities: 'list-task', tasks: 'list-task', metrics: 'graph-up', crm: 'envelope', stories: 'broadcast', humor: 'graph-up', fiscal: 'receipt', users: 'people', agents: 'broadcast', dossier: 'folder2-open', notifications: 'envelope' };
const crmSections = [
  { key: 'overview', slug: 'visao-geral', label: 'Visão Geral', icon: 'grid-1x2' },
  { key: 'subscribers', slug: 'contatos', label: 'Contatos', icon: 'people' },
  { key: 'campaigns', slug: 'campanhas', label: 'Campanhas', icon: 'envelope' },
  { key: 'landings', slug: 'paginas', label: 'Páginas', icon: 'file-earmark' },
  { key: 'segments', slug: 'segmentos', label: 'Segmentos', icon: 'tags' },
  { key: 'automations', slug: 'automacoes', label: 'Automações', icon: 'lightning-charge' },
  { key: 'feedback', slug: 'avaliacoes', label: 'Avaliações', icon: 'star-half' },
  { key: 'analytics', slug: 'analytics', label: 'Google Analytics', icon: 'graph-up-arrow' },
  { key: 'integrations', slug: 'integracoes', label: 'Integrações', icon: 'plug' },
];

export function crmSectionFromQuery(query) {
  const slug = query.get('crm');
  return {
    section: slug === 'historico' ? 'campaigns' : crmSections.find(item => item.slug === slug)?.key || 'overview',
    campaignView: slug === 'historico' ? 'history' : 'working',
  };
}

function crmSlug(section, campaignView) {
  if (section === 'campaigns' && campaignView === 'history') return 'historico';
  return crmSections.find(item => item.key === section)?.slug || 'visao-geral';
}

function activityPanel(sector) {
  return sector.id === 'fiscal' && sector.companyKey ? 'obrigacoes' : 'tasks';
}

function sectionOptions(sector) {
  if (sector.id === 'financeiro') {
    const options = [{ id: 'overview', label: 'Visão geral', icon: 'grid' }];
    if (sector.finance) options.push(
      { heading: true, label: 'FINANCEIRO' },
      { id: 'receivables', label: 'Contas a receber', icon: 'wallet2' },
      { id: 'boletos', label: 'Boletos', icon: 'upc-scan' },
      { id: 'service-orders', label: 'Ordens de serviço', icon: 'file-earmark' },
      { id: 'nfse', label: 'NFS-e', icon: 'receipt' },
      { id: 'operations', label: 'Histórico de operações', icon: 'clock-history' });
    if (sector.activities) options.push({ id: 'tasks', label: 'Tarefas', icon: 'list-task' });
    if (sector.admin) options.push({ heading: true, label: 'GERENCIAMENTO' },
      { id: 'connections', label: 'Conexões Omie', icon: 'plug' },
      { id: 'mapping', label: 'Vínculo de clientes', icon: 'buildings' });
    return options;
  }
  if (sector.id === 'marketing') {
    const options = [{ id: 'overview', label: 'Visão Geral', icon: 'grid' }];
    if (sector.activities) options.push({ id: 'calendar', label: 'Calendário de Posts', icon: 'calendar3' });
    if (sector.crm) options.push({ id: 'crm', label: 'CRM', icon: 'envelope' });
    if (sector.activities) options.push({ heading: true, label: 'MARKETING' },
      { id: 'tasks', label: 'Tarefas', icon: 'list-task' }, { id: 'metrics', label: 'Métricas', icon: 'graph-up' });
    if (sector.stories) options.push({ heading: true, label: 'CLIENTE' }, { id: 'stories', label: 'Stories', icon: 'broadcast' });
    if (sector.instagram) options.push({ heading: true, label: 'GERENCIAMENTO' },
      { id: 'settings', label: 'Configurações', icon: 'gear', children: [{ id: 'instagram', label: 'Instagram', icon: 'instagram' }] });
    return options;
  }
  if (sector.id === 'rh') return rhNavigation(sector);
  if (sector.id === 'fiscal') {
    const panels = fiscalNavigation({ activities: sector.activities, company: Boolean(sector.companyKey), canConfigure: sector.canConfigure });
    if (sector.activities && !sector.companyKey) {
      return [panels[0], { id: 'tasks', label: 'Tarefas', icon: 'list-task' }, ...panels.slice(1)];
    }
    return panels;
  }
  const options = [{ id: 'overview', label: 'Visão geral' }];
  if (sector.id === 'sucesso-do-cliente' && sector.successClients) options.push({ id:'clientes-sucesso', label:'Clientes', icon:'buildings', divider:true });
  if (sector.id === 'tecnologia' && sector.clientApp) options.push({id:'app-cliente', label:'APP Cliente', divider:true});
  if (sector.activities) options.push({ id: 'tasks', label: 'Tarefas' });
  if (sector.dossier) options.push({ id: 'dossier', label: 'Dossiês' });
  if (sector.notifications) options.push({ id: 'notifications', label: 'Notificações e envios' });
  if (sector.admin && sector.id === 'tecnologia') {
    options.push({ id: 'users', label: 'Equipe e acessos', href: '/home#users' });

  }
  if (sector.id === 'tecnologia' && sector.agentRead) {
    options.push({ heading:true, divider:true, label:'AGENTES' }, { id: AGENT_OVERVIEW, label:'Visão Geral', icon:'broadcast' });
    if (sector.agentManage) options.push({ id: AGENT_MANAGE, label:'Gerenciar', icon:'sliders' });
  }
  return options;
}

function panelOptions(sector) {
  const leaves = items => items.flatMap(item => item.heading ? [] : item.children ? leaves(item.children) : [item]);
  return leaves(sectionOptions(sector));
}

function panelAllowed(sector, panel) {
  return panelOptions(sector).some(item => item.id === panel && !item.href)
    || (sector.id === 'fiscal' && sector.companyKey
      && (['carteira', 'procuracao-ecac', 'procuracao-spe'].includes(panel) || panel === 'entregas' && sector.activities));
}

function containsPanel(item, panel) {
  return item.children ? item.children.some(child => containsPanel(child, panel)) : item.id === panel;
}

function urlArea() {
  const key = new URLSearchParams(location.search).get('aba');
  return areas.includes(key) ? key : 'setor';
}

function notification(button, dot, base, value) {
  const count = Number(value) || 0;
  dot.hidden = count <= 0;
  button.setAttribute('aria-label', count > 0 ? `${base}, ${count} ${count === 1 ? 'mensagem não lida' : 'mensagens não lidas'}` : base);
}

function navigationGroup(caption, group, preference) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'nav-group-toggle';
  toggle.setAttribute('aria-controls', group.id);
  const sign = document.createElement('span');
  sign.setAttribute('aria-hidden', 'true');
  toggle.append(document.createTextNode(caption.textContent), sign);
  caption.replaceChildren(toggle);
  function setCollapsed(collapsed) {
    group.hidden = collapsed;
    sign.textContent = collapsed ? '+' : '−';
    toggle.setAttribute('aria-expanded', String(!collapsed));
  }
  let collapsed = false;
  try { collapsed = localStorage.getItem(preference) === 'collapsed'; } catch {}
  setCollapsed(collapsed);
  toggle.addEventListener('click', () => {
    setCollapsed(!group.hidden);
    try { localStorage.setItem(preference, group.hidden ? 'collapsed' : 'expanded'); } catch {}
  });
}

export function mountSectorNavigation() {
  const app = get('appView');
  const nav = get('sectorNavigation');
  const subnav = get('sectorSubnav');
  const crmRail = get('sectorCrmRail');
  const whatsapp = get('sectorWhatsAppScreen');
  const whatsappMount = get('sectorWhatsAppMount');
  const narrowViewport = matchMedia('(max-width: 700px)');
  const buttons = Object.fromEntries([...nav.querySelectorAll('[data-sector-area]')].map(button => [button.dataset.sectorArea, button]));
  let context;
  let activeArea;
  let selectedPanel;
  let selectedCrmSection;
  let expanded = false;
  let stopWhatsApp;
  let badgeTimer;
  let badgeRequest;
  const fiscalOpenGroups = new Set();
  let marketingSettingsOpen = false;

  const rail = get('globalRail');
  const railToggle = get('railToggle');
  const visibilityToggle = get('toggleSideNavigation');
  const visibilityPreference = 'maximum:side-navigation-hidden';
  function setSideNavigationHidden(hidden) {
    app.toggleAttribute('data-navigation-hidden', hidden);
    visibilityToggle.setAttribute('aria-expanded', String(!hidden));
    visibilityToggle.title = hidden ? 'Mostrar menus laterais' : 'Ocultar menus laterais';
    visibilityToggle.setAttribute('aria-label', visibilityToggle.title);
  }
  let initiallyHidden = false;
  try { initiallyHidden = localStorage.getItem(visibilityPreference) === 'true'; } catch {}
  setSideNavigationHidden(initiallyHidden);
  visibilityToggle.addEventListener('click', () => {
    const hide = !app.hasAttribute('data-navigation-hidden');
    if (hide && get('sidebar').classList.contains('open')) get('closeMenu').click();
    setSideNavigationHidden(hide);
    try { localStorage.setItem(visibilityPreference, String(hide)); } catch {}
  });

  for (const caption of get('navigation').querySelectorAll('[data-navigation-group]')) {
    const group = get(caption.dataset.navigationGroup);
    navigationGroup(caption, group, 'maximum.navigation.' + group.id);
  }

  const railPreference = 'maximum:rail-expanded';
  function savedRailWidth() {
    try { return localStorage.getItem(railPreference) === 'true'; }
    catch { return false; }
  }
  function setRailExpanded(value) {
    nav.toggleAttribute('data-rail-expanded', value);
    railToggle.setAttribute('aria-expanded', String(value));
    railToggle.title = value ? 'Recolher navegação' : 'Expandir navegação';
    railToggle.setAttribute('aria-label', railToggle.title);
  }
  setRailExpanded(!narrowViewport.matches && savedRailWidth());
  railToggle.addEventListener('click', () => {
    const value = !nav.hasAttribute('data-rail-expanded');
    setRailExpanded(value);
    if (!narrowViewport.matches) {
      try { localStorage.setItem(railPreference, String(value)); } catch { /* Preference lasts for this page. */ }
    }
  });
  document.addEventListener('click', event => {
    if (!narrowViewport.matches) return;
    if (!railToggle.contains(event.target)) setRailExpanded(false);
    if (activeArea === 'setor' && expanded && !nav.contains(event.target)) {
      expanded = false;
      subnav.hidden = true;
      buttons.setor.setAttribute('aria-expanded', 'false');
      crmRail.hidden = selectedPanel !== 'crm';
    }
  });
  rail.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.hasAttribute('data-rail-expanded')) {
      railToggle.click();
      railToggle.focus();
    }
  });

  function setWhatsAppUnread(count) {
    notification(buttons.whatsapp, get('sectorWhatsAppDot'), 'WhatsApp', count);
    setWhatsAppNotification(count);
  }

  function stopBadgePoll() {
    clearTimeout(badgeTimer);
    badgeRequest?.abort();
    badgeRequest = undefined;
  }

  async function pollWhatsAppBadge() {
    if (!context?.whatsapp || activeArea === 'whatsapp') return;
    const controller = new AbortController();
    badgeRequest = controller;
    const id = context.id;
    if (!document.hidden) {
      try {
        const unread = await getSectorWhatsAppUnread(id, { signal: controller.signal });
        if (badgeRequest === controller) setWhatsAppUnread(unread);
      } catch { /* Transient failures keep the last confirmed count. */ }
    }
    if (badgeRequest === controller) badgeTimer = setTimeout(pollWhatsAppBadge, 25_000);
  }

  function renderCrmLinks(group, { compact = false } = {}) {
    for (const { key, label, icon: name } of crmSections) {
      const control = document.createElement('button');
      control.type = 'button';
      control.className = compact ? 'sector-rail-button' : 'sector-subnav-link sector-subnav-child';
      control.setAttribute('aria-controls', 'marketingCrm');
      control.dataset.crmSection = key;
      if (selectedPanel === 'crm' && key === selectedCrmSection) control.setAttribute('aria-current', 'page');
      const icon = document.createElement('i');
      icon.className = `bi bi-${name}`;
      icon.setAttribute('aria-hidden', 'true');
      control.append(icon);
      if (compact) {
        control.title = label;
        control.setAttribute('aria-label', label);
        const caption = document.createElement('span');
        caption.className = 'rail-label';
        caption.textContent = label;
        control.append(caption);
      } else control.append(document.createTextNode(label));
      control.addEventListener('click', () => selectCrmSection(key, { fromSubnav: !compact, retainFocus: compact }));
      group.append(control);
    }
  }

  function revealFiscalPanel(items) {
    for (const item of items) {
      if (!item.children || !containsPanel(item, selectedPanel)) continue;
      fiscalOpenGroups.add(item.id);
      revealFiscalPanel(item.children);
    }
  }

  function renderFiscalLinks(items, target, depth = 0) {
    for (const item of items) {
      if (item.heading) {
        if (item.divider) {
          const divider = document.createElement('hr');
          divider.className = 'fiscal-nav-divider';
          target.append(divider);
        }
        const heading = document.createElement('h3');
        heading.className = 'fiscal-nav-heading';
        heading.textContent = item.label;
        target.append(heading);
        continue;
      }
      const companyLink = !item.children && context.companyKey;
      const control = document.createElement(companyLink ? 'a' : 'button');
      if (companyLink) control.href = fiscalCompanyUrl(context.companyKey, item.id);
      else control.type = 'button';
      control.className = 'sector-subnav-link' + (depth ? ' sector-subnav-child' : '');
      const icon = document.createElement('i');
      icon.className = `bi bi-${item.icon}`;
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'fiscal-nav-label';
      label.textContent = item.label;
      control.append(icon, label);
      if (!item.children) {
        control.dataset.fiscalPanel = item.id;
        if (item.id === selectedPanel) control.setAttribute('aria-current', 'page');
        control.addEventListener('click', event => {
          if (companyLink && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
          if (companyLink) event.preventDefault();
          selectPanel(item.id, { fromSubnav: true });
        });
        target.append(control);
        continue;
      }
      const group = document.createElement('div');
      group.className = 'fiscal-nav-group';
      control.classList.add('fiscal-nav-disclosure');
      control.id = `sector-fiscal-toggle-${item.id}`;
      control.dataset.fiscalGroup = item.id;
      control.toggleAttribute('data-active', containsPanel(item, selectedPanel));
      const children = document.createElement('div');
      children.className = 'sector-subnav-children fiscal-nav-children';
      children.id = `sector-fiscal-group-${item.id}`;
      children.setAttribute('role', 'group');
      children.setAttribute('aria-labelledby', control.id);
      control.setAttribute('aria-controls', children.id);
      const chevron = document.createElement('i');
      chevron.className = 'bi bi-chevron-down fiscal-nav-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      control.append(chevron);
      const setOpen = value => {
        if (value) fiscalOpenGroups.add(item.id); else fiscalOpenGroups.delete(item.id);
        control.setAttribute('aria-expanded', String(value));
        children.hidden = !value;
      };
      setOpen(fiscalOpenGroups.has(item.id));
      control.addEventListener('click', () => setOpen(children.hidden));
      renderFiscalLinks(item.children, children, depth + 1);
      group.append(control, children);
      target.append(group);
    }
  }

  function renderMarketingLinks(items, target, depth = 0) {
    for (const item of items) {
      if (item.heading) {
        const heading = document.createElement('h3');
        heading.className = 'sector-nav-heading marketing-nav-heading';
        heading.textContent = item.label;
        target.append(heading);
        continue;
      }
      const control = document.createElement('button');
      control.type = 'button';
      control.className = 'sector-subnav-link' + (depth ? ' sector-subnav-child' : '');
      const icon = document.createElement('i');
      icon.className = `bi bi-${item.icon}`;
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'marketing-nav-label';
      label.textContent = item.label;
      control.append(icon, label);
      if (item.children) {
        const group = document.createElement('div');
        group.className = 'marketing-nav-group';
        control.id = 'marketingSettingsToggle';
        control.classList.add('marketing-nav-disclosure');
        control.toggleAttribute('data-active', containsPanel(item, selectedPanel));
        const chevron = document.createElement('i');
        chevron.className = 'bi bi-chevron-down marketing-nav-chevron';
        chevron.setAttribute('aria-hidden', 'true');
        control.append(chevron);
        const children = document.createElement('div');
        children.id = 'marketingSettingsLinks';
        children.className = 'sector-subnav-children marketing-nav-children';
        children.setAttribute('role', 'group');
        children.setAttribute('aria-labelledby', control.id);
        control.setAttribute('aria-controls', children.id);
        const setOpen = value => {
          marketingSettingsOpen = value;
          children.hidden = !value;
          control.setAttribute('aria-expanded', String(value));
        };
        setOpen(marketingSettingsOpen);
        control.addEventListener('click', () => setOpen(children.hidden));
        renderMarketingLinks(item.children, children, depth + 1);
        group.append(control, children);
        target.append(group);
        continue;
      }
      control.dataset.marketingPanel = item.id;
      if (item.id === selectedPanel && item.id !== 'crm') control.setAttribute('aria-current', 'page');
      control.addEventListener('click', () => selectPanel(item.id, { fromSubnav: true }));
      target.append(control);
      if (item.id === 'crm' && selectedPanel === 'crm') {
        const group = document.createElement('div');
        group.className = 'sector-subnav-children';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Áreas do CRM');
        control.classList.add('sector-subnav-parent');
        renderCrmLinks(group);
        target.append(group);
      }
    }
  }

  function renderSubnav() {
    const list = get('sectorSubnavList');
    const scrollTop = subnav.scrollTop;
    get('sectorSubnavTitle').textContent = context.companyKey && context.companyName ? context.label + ' · ' + context.companyName : context.label;
    subnav.toggleAttribute('data-fiscal', context.id === 'fiscal');
    subnav.toggleAttribute('data-marketing', context.id === 'marketing');
    list.replaceChildren();
    let target = list;
    if (context.id === 'fiscal') renderFiscalLinks(sectionOptions(context), list);
    else if (context.id === 'marketing') renderMarketingLinks(sectionOptions(context), list);
    else for (const { id, label, href, divider, heading, icon: itemIcon } of sectionOptions(context)) {
      if (divider) { const line = document.createElement('hr'); line.className = 'tech-app-divider'; list.append(line); }
      if (heading) {
        const caption = document.createElement('h3');
        caption.className = 'sector-nav-heading';
        caption.textContent = label;
        list.append(caption);
        const group = document.createElement('div');
        const slug = label.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        group.id = context.id + '-links-' + slug;
        group.className = 'sector-nav-links';
        navigationGroup(caption, group, 'maximum.' + context.id + '.' + group.id);
        list.append(group);
        target = group;
        continue;
      }
      const control = document.createElement(href ? 'a' : 'button');
      control.className = 'sector-subnav-link';
      const icon = document.createElement('i');
      icon.className = `bi bi-${itemIcon || icons[id]}`;
      icon.setAttribute('aria-hidden', 'true');
      control.append(icon, document.createTextNode(label));
      if (href) control.href = href;
      else {
        control.type = 'button';
        if (id === selectedPanel && id !== 'crm') control.setAttribute('aria-current', 'page');
        control.addEventListener('click', () => selectPanel(id, { fromSubnav: true }));
      }
      target.append(control);
      if (id === 'crm' && selectedPanel === 'crm') {
        const group = document.createElement('div');
        group.className = 'sector-subnav-children';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Áreas do CRM');
        control.classList.add('sector-subnav-parent');
        renderCrmLinks(group);
        list.append(group);
      }
    }
    crmRail.replaceChildren();
    if (selectedPanel === 'crm') renderCrmLinks(crmRail, { compact: true });
    subnav.scrollTop = scrollTop;
  }

  function selectPanel(id, { fromSubnav = false, retainFocus = false, replace = false, crmSection, campaignView } = {}) {
    if (!context || activeArea !== 'setor' || !panelAllowed(context, id)) return;
    const company = context.id === 'fiscal' && context.companyKey;
    const url = company ? new URL(fiscalCompanyUrl(company, id), location.origin) : new URL(location.href);
    if (!company) {
      if (id === 'overview') url.searchParams.delete('painel'); else url.searchParams.set('painel', id);
    }
    if (id !== activityPanel(context) && !(context.id === 'fiscal' && ['obrigacoes', 'entregas'].includes(id))) url.searchParams.delete('atividade');
    if (context.id === 'marketing' && id !== 'tasks') url.searchParams.delete('novoPost');
    if (context.id === 'marketing' && id !== 'instagram') {
      for (const key of ['instagram', 'erro', 'conta']) url.searchParams.delete(key);
    }
    if (context.id === 'marketing' && !['calendar', 'overview'].includes(id)) {
      for (const key of ['data', 'post', 'agenda']) url.searchParams.delete(key);
    }
    if (id === 'crm') url.searchParams.set('crm', crmSlug(crmSection, campaignView));
    else url.searchParams.delete('crm');
    url.searchParams.delete('pagina');
    url.searchParams.delete('tipo');
    if (url.href !== location.href) {
      if (replace) history.replaceState(null, '', url);
      else history.pushState(null, '', url);
    }
    const mobile = narrowViewport.matches;
    const compactFocused = crmRail.contains(document.activeElement);
    if (mobile && !retainFocus) expanded = false;
    syncLocation();
    if (compactFocused) crmRail.querySelector('[aria-current]')?.focus({ preventScroll: true });
    if (retainFocus) return;
    if (mobile || !fromSubnav) get('conteudo').focus({ preventScroll: true });
    if (!mobile && fromSubnav) subnav.querySelector('[aria-current]')?.focus({ preventScroll: true });
    document.querySelector('.portal-header')?.scrollIntoView({ block: 'start' });
  }

  function selectCrmSection(section, options = {}) {
    selectPanel('crm', { ...options, crmSection: section });
  }

  function showArea(area) {
    if (!context) return;
    const changed = area !== activeArea;
    activeArea = area;
    app.dataset.sectorArea = area;
    context.content.hidden = area !== 'setor';
    whatsapp.hidden = area !== 'whatsapp';
    subnav.hidden = area !== 'setor' || !expanded;
    crmRail.hidden = area !== 'setor' || selectedPanel !== 'crm' || !subnav.hidden;
    for (const key of areas) buttons[key].setAttribute('aria-pressed', String(key === area));
    buttons.setor.setAttribute('aria-expanded', String(!subnav.hidden));
    document.title = area === 'setor' ? `${context.label} | Central Maximum` : `${titles[area]} · ${context.label} | Central Maximum`;
    context.onPanelChange?.(area === 'setor' ? selectedPanel : null);
    if (!changed) return;
    stopBadgePoll();
    stopWhatsApp?.();
    stopWhatsApp = undefined;
    if (area === 'whatsapp') {
      stopWhatsApp = mountSectorWhatsApp(whatsappMount, { sector: context.id, sectorLabel: context.label, session: context.session, onUnread: setWhatsAppUnread });
    } else void pollWhatsAppBadge();
  }

  function open(area, { updateHistory = true } = {}) {
    if (!context || (area !== 'setor' && !context[area])) return false;
    if (area === 'setor') expanded = activeArea !== 'setor' || !expanded;
    if (updateHistory) {
      const url = new URL(location.href);
      if (area === 'setor') url.searchParams.delete('aba'); else url.searchParams.set('aba', area);
      if (!context.companyKey) url.hash = '';
      if (url.href !== location.href) history.pushState(null, '', url);
    }
    showArea(area);
    return true;
  }

  function syncLocation() {
    if (!context) return;
    const query = new URLSearchParams(location.search);
    const companyRoute = fiscalCompanyRoute(location.pathname, location.search);
    const hashRoute = location.hash.slice(1).split('?')[0];
    const companyPrefix = context.companyKey && 'client-' + encodeURIComponent(context.companyKey) + '/modulos/fiscal';
    const companyTab = companyPrefix && (hashRoute === companyPrefix ? 'resumo'
      : hashRoute.startsWith(companyPrefix + '/') ? hashRoute.slice(companyPrefix.length + 1) : null);
    if (context.companyKey && (companyRoute ? companyRoute.key !== context.companyKey : companyTab === null)) return;
    const rawPanel = context.companyKey ? companyRoute?.panel || fiscalCompanyPanel(companyTab || 'resumo') : query.get('painel');
    const requested = context.id === 'fiscal' && rawPanel === 'fiscal' ? 'carteira' : rawPanel;
    const candidate = requested === 'activities' || (!requested && query.has('atividade')) ? activityPanel(context) : requested || 'overview';
    const priorPanel = selectedPanel;
    selectedPanel = panelAllowed(context, candidate) ? candidate : 'overview';
    if (context.id === 'marketing' && selectedPanel === 'instagram' && priorPanel !== selectedPanel) marketingSettingsOpen = true;
    if (context.id === 'fiscal' && priorPanel !== selectedPanel) revealFiscalPanel(sectionOptions(context));
    selectedCrmSection = crmSectionFromQuery(query).section;
    const area = urlArea();
    if (['crm', 'instagram', 'humor', 'dossier', 'notifications'].includes(selectedPanel) && area === 'setor' && (priorPanel !== selectedPanel || activeArea !== 'setor')
      && !narrowViewport.matches) expanded = true;
    app.dataset.sectorPanel = selectedPanel;
    renderSubnav();
    if (area !== 'setor' && !context[area]) {
      const url = new URL(location.href);
      url.searchParams.delete('aba');
      history.replaceState(null, '', url);
      showArea('setor');
    } else showArea(area);
    if (context.id === 'fiscal' && priorPanel !== selectedPanel && !subnav.hidden) {
      const current = subnav.querySelector('[aria-current="page"]');
      if (current) {
        const bounds = subnav.getBoundingClientRect();
        const selected = current.getBoundingClientRect();
        if (selected.top < bounds.top) subnav.scrollTop -= bounds.top - selected.top;
        else if (selected.bottom > bounds.bottom) subnav.scrollTop += selected.bottom - bounds.bottom;
      }
    }
  }

  function leave() {
    context?.onPanelChange?.(null);
    if (context) stopWhatsApp?.();
    stopWhatsApp = undefined;
    stopBadgePoll();
    context = activeArea = selectedPanel = undefined;
    expanded = false;
    fiscalOpenGroups.clear();
    marketingSettingsOpen = false;
    setWhatsAppUnread(0);
    nav.hidden = whatsapp.hidden = subnav.hidden = crmRail.hidden = true;
    for (const button of Object.values(buttons)) {
      button.hidden = true;
      button.setAttribute('aria-pressed', 'false');
    }
    buttons.setor.setAttribute('aria-expanded', 'false');
    delete app.dataset.sectorActive;
    delete app.dataset.sectorArea;
    delete app.dataset.sectorPanel;
  }

  function activate(sector) {
    if (!sector) {
      leave();
      nav.hidden = false;
      return;
    }
    if (context?.id !== sector.id || context?.companyKey !== sector.companyKey) {
      leave();
      const panel = new URLSearchParams(location.search);
      expanded = !narrowViewport.matches || (sector.id !== 'fiscal' && !panel.has('painel') && !panel.has('atividade'));
    }
    context = sector;
    nav.hidden = false;
    buttons.setor.hidden = false;
    buttons.whatsapp.hidden = !sector.whatsapp;
    app.dataset.sectorActive = 'true';
    syncLocation();
  }

  for (const area of areas) buttons[area].addEventListener('click', () => open(area));
  subnav.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    const group = context?.id === 'fiscal' && event.target.closest('.fiscal-nav-group');
    if (group) {
      const disclosure = group.querySelector(':scope > .fiscal-nav-disclosure');
      if (disclosure.getAttribute('aria-expanded') === 'true') {
        disclosure.click();
        disclosure.focus();
        return;
      }
    }
    const marketingGroup = context?.id === 'marketing' && event.target.closest('.marketing-nav-group');
    if (marketingGroup) {
      const disclosure = marketingGroup.querySelector('.marketing-nav-disclosure');
      if (disclosure.getAttribute('aria-expanded') === 'true') {
        disclosure.click();
        disclosure.focus();
        return;
      }
    }
    open('setor', { updateHistory: false });
    buttons.setor.focus();
  });
  narrowViewport.addEventListener('change', ({ matches }) => {
    setRailExpanded(!matches && savedRailWidth());
    if (activeArea !== 'setor' || !['crm', 'instagram', 'humor', 'dossier', 'notifications'].includes(selectedPanel)) return;
    expanded = !matches;
    showArea(activeArea);
  });
  window.addEventListener('popstate', syncLocation);
  return { activate, leave, open, selectPanel, selectCrmSection, syncLocation };
}

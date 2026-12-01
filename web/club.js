import { CLUB_PATHS, clubPageFromPath } from './club-routes.js';

const managementPreference = 'maximum.club.manager';

const sections = {
  benefits: {
    label: 'Benefícios', singular: 'benefício', title: 'Benefícios da Maximum', icon: 'gift', collection: 'benefits', kind: 'benefit',
    description: 'Conheça os benefícios internos da equipe e veja como usar cada um.',
    summary: 'Benefícios da equipe e orientações de acesso.',
    search: 'Buscar por nome ou categoria', empty: 'Nenhum benefício publicado',
  },
  advantages: {
    label: 'Vantagens', singular: 'vantagem', title: 'Vantagens e descontos', icon: 'tag', collection: 'benefits', kind: 'advantage',
    description: 'Descubra seus próximos lugares favoritos. Selecione uma vantagem para ver as condições, o endereço e o caminho até lá.',
    summary: 'Descontos e condições especiais dos parceiros.',
    search: 'Buscar por oferta, categoria ou parceiro', empty: 'Nenhuma vantagem publicada',
  },
  partners: {
    label: 'Parceiros', singular: 'parceiro', title: 'Parceiros e locais', icon: 'geo-alt', collection: 'partners',
    description: 'Encontre os parceiros do Clube, consulte endereços e acesse seus canais de contato.',
    summary: 'Endereços, mapas e contatos da rede parceira.',
    search: 'Buscar por nome, segmento ou endereço', empty: 'Nenhum parceiro publicado',
  },
};
const extraFields = {
  benefits: [
    { name: 'category', label: 'Categoria', max: 80, placeholder: 'Ex.: Saúde e bem-estar' },
    { name: 'offer', label: 'Benefício ou condição da oferta', max: 300, placeholder: 'Ex.: 15% de desconto' },
    { name: 'partnerId', label: 'Parceiro', type: 'partner' },
    { name: 'url', label: 'Link para usar', type: 'url' },
    { name: 'rules', label: 'Como usar e condições', type: 'textarea', max: 4000 },
  ],
  partners: [
    { name: 'category', label: 'Segmento', max: 80, placeholder: 'Ex.: Alimentação' },
    { name: 'address', label: 'Endereço', max: 500, placeholder: 'Rua, número, bairro, cidade e UF' },
    { name: 'locationNote', label: 'Observações do local', max: 500, placeholder: 'Ex.: Atendimento com hora marcada' },
    { name: 'mapsUrl', label: 'Link no mapa', type: 'url' },
    { name: 'websiteUrl', label: 'Site', type: 'url' },
    { name: 'phone', label: 'Telefone para ligação', type: 'tel', max: 40, placeholder: 'Ex.: (32) 3333-3333' },
    { name: 'whatsapp', label: 'WhatsApp', type: 'tel', max: 32, placeholder: 'Ex.: +55 32 99999-9999' },
    { name: 'contactNote', label: 'Observações de contato', max: 500 },
    { name: 'instagram', label: 'Link do Instagram', type: 'url' },
  ],
};

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const node = element('i', `bi bi-${name}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(label, className = 'club-button', symbol = '') {
  const node = element('button', className);
  node.type = 'button';
  if (symbol) node.append(icon(symbol));
  node.append(document.createTextNode(label));
  return node;
}

function isPublished(item) { return item.active !== false; }
function matchText(value) { return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR'); }

function rememberManagement(enabled) {
  try {
    if (enabled) sessionStorage.setItem(managementPreference, '1');
    else sessionStorage.removeItem(managementPreference);
  } catch {} // Management still works when browser storage is disabled.
}

function restoreManagement() {
  const referrer = document.referrer ? new URL(document.referrer) : null;
  const internalNavigation = referrer?.origin === location.origin && clubPageFromPath(referrer.pathname);
  const reloading = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  if (!internalNavigation && !reloading) return false;
  try { return sessionStorage.getItem(managementPreference) === '1'; }
  catch { return false; }
}

function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function appendLink(parent, rawUrl, text, symbol) {
  const url = safeLink(rawUrl);
  if (!url) return;
  const link = element('a', 'club-link');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.append(icon(symbol), document.createTextNode(text));
  parent.append(link);
}

function mapsUrl(address, title) {
  if (!address) return '';
  const params = new URLSearchParams({ api: '1', query: [title, address].filter(Boolean).join(', ') });
  return `https://www.google.com/maps/search/?${params}`;
}

function mapDestination(partner) { return [partner.title, partner.address].filter(Boolean).join(', '); }

function routeUrl(partner) {
  if (!partner.address) return '';
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: mapDestination(partner) })}`;
}

function appendContacts(parent, partner) {
  const digits = String(partner.phone || '').replace(/\D/g, '');
  if (/^\d{8,15}$/.test(digits)) {
    const link = element('a', 'club-link');
    link.href = `tel:${partner.phone.trim().startsWith('+') ? '+' : ''}${digits}`;
    link.append(icon('telephone'), document.createTextNode(partner.phone));
    parent.append(link);
  }
  const whatsapp = String(partner.whatsapp || '').replace(/\D/g, '');
  if (whatsapp) appendLink(parent, `https://wa.me/${whatsapp}`, 'WhatsApp', 'whatsapp');
  appendLink(parent, partner.websiteUrl, 'Site', 'arrow-up-right');
  appendLink(parent, partner.instagram, 'Instagram', 'arrow-up-right');
}

function appendDetail(parent, text, symbol) {
  if (!text) return;
  const line = element('p', 'club-card-detail');
  line.append(icon(symbol), element('span', '', text));
  parent.append(line);
}

function decorateCard(card, item, section, partner, explore) {
  const mark = element('span', 'club-card-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(icon(section.icon));
  const heading = element('div', 'club-card-heading');
  const title = element('div');
  if (item.category) title.append(element('p', 'club-card-category', item.category));
  title.append(element('h2', '', item.title));
  heading.append(mark, title);
  card.append(heading);

  if (item.offer) card.append(element('p', 'club-offer', item.offer));
  if (item.description) {
    const description = section.kind === 'advantage' && item.description.length > 180 ? `${item.description.slice(0, 177).trim()}…` : item.description;
    card.append(element('p', 'club-card-description', description));
  }

  const links = element('div', 'club-links');
  if (section.collection === 'partners') {
    appendDetail(card, item.address, 'geo-alt');
    appendLink(links, safeLink(item.mapsUrl) || mapsUrl(item.address, item.title), 'Ver no mapa', 'geo-alt');
    appendContacts(links, item);
    if (!item.address) appendDetail(card, item.locationNote || 'Local de atendimento a confirmar.', 'geo-alt');
    if (item.contactNote) card.append(element('p', 'club-card-description', item.contactNote));
  } else {
    if (partner) {
      if (partner.title !== item.title) appendDetail(card, partner.title, 'buildings');
      appendDetail(card, partner.address || partner.locationNote || 'Local de atendimento a confirmar.', 'geo-alt');
    }
    if (item.rules && section.kind !== 'advantage') {
      const rules = element('details', 'club-rules');
      rules.append(element('summary', '', 'Como usar e condições'), element('p', '', item.rules));
      card.append(rules);
    }
    appendLink(links, item.url, section.kind === 'advantage' ? 'Usar vantagem' : 'Acessar benefício', 'arrow-up-right');
  }
  if (explore) {
    const details = button('Detalhes e localização', 'club-button club-explore-button', 'geo-alt');
    details.dataset.exploreId = item.id;
    details.setAttribute('aria-pressed', 'false');
    details.addEventListener('click', () => explore(item));
    links.prepend(details);
  }
  if (links.childElementCount) card.append(links);
}

function entriesInSection(catalog, section, partners, includeHidden) {
  return catalog[section.collection].filter((item) => {
    if (!includeHidden && (!isPublished(item) || (item.partnerId && !partners.has(item.partnerId)))) return false;
    return !section.kind || (item.kind || (item.partnerId ? 'advantage' : 'benefit')) === section.kind;
  });
}

function formField(field, value, partners) {
  const label = element('label', field.wide || field.type === 'textarea' ? 'club-field club-field-wide' : 'club-field');
  label.append(element('span', '', field.label));
  let input;
  if (field.type === 'partner') {
    input = element('select');
    input.append(new Option('Sem parceiro vinculado', ''));
    for (const partner of partners) input.append(new Option(isPublished(partner) ? partner.title : `${partner.title} (oculto)`, partner.id));
  } else if (field.type === 'textarea') {
    input = element('textarea');
    input.rows = 3;
  } else {
    input = element('input');
    input.type = field.type || 'text';
  }
  input.name = field.name;
  input.value = value ?? '';
  if (field.max) input.maxLength = field.max;
  if (field.type === 'url') {
    input.placeholder = 'https://';
    input.pattern = 'https://.+';
    input.maxLength = 1000;
  }
  if (field.placeholder) input.placeholder = field.placeholder;
  input.required = Boolean(field.required);
  label.append(input);
  return label;
}

export function mountClub(root, { request, onAuthError }) {
  const subnav = document.getElementById('clubSubnav');
  const menuButton = document.getElementById('clubMenuButton');
  const narrowViewport = matchMedia('(max-width: 700px)');
  let opened = false;
  let isAdmin = false;
  let managing = false;
  let generation = 0;
  let catalog = null;
  let saving = false;
  let activeMutation = null;
  let editing = null;
  let page = 'home';
  let panel = null;
  let savedIds = null;
  let savedVersion = 0;
  let selectedPlaceId = null;
  let renderedPlaceKey = '';
  const pendingSaved = new Set();

  root.classList.add('club-shell');
  root.innerHTML = `
    <header class="club-masthead">
      <a class="club-brand" href="${CLUB_PATHS.home}" aria-label="Clube Maximum, início">
        <span class="club-brand-icon"><i class="bi bi-gift" aria-hidden="true"></i></span>
        <span>Clube <strong>Maximum</strong></span>
      </a>
    </header>
    <div class="club-admin-bar" data-club="adminBar" hidden>
      <span><i class="bi bi-gear" aria-hidden="true"></i> Gestão do catálogo</span>
      <button type="button" class="club-button" data-club="import"><i class="bi bi-upload" aria-hidden="true"></i> Importar catálogo</button>
    </div>
    <div data-club="content"></div>
    <p class="club-message" data-club="message" role="status" hidden></p>
    <div class="club-load-state" data-club="loadState" role="status" hidden></div>
    <dialog class="club-dialog" data-club="dialog" aria-labelledby="clubDialogTitle">
      <form data-club="form">
        <header class="club-dialog-head">
          <h2 id="clubDialogTitle" data-club="dialogTitle"></h2>
          <button type="button" class="club-button club-icon-button" data-club="dismiss" aria-label="Fechar"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
        </header>
        <div class="club-dialog-fields" data-club="fields"></div>
        <p class="club-error" role="alert" data-club="error" hidden></p>
        <footer class="club-dialog-actions">
          <button type="button" class="club-button" data-club="cancel">Cancelar</button>
          <button type="submit" class="club-button club-primary" data-club="save">Salvar</button>
        </footer>
      </form>
    </dialog>`;
  subnav.innerHTML = `
    <div class="sector-subnav-list">
      <a class="sector-subnav-link" href="${CLUB_PATHS.home}" data-club-page="home"><i class="bi bi-house-door" aria-hidden="true"></i>Início</a>
      ${Object.entries(sections).map(([key, { label, icon: name }]) => `<a class="sector-subnav-link" href="${CLUB_PATHS[key]}" data-club-page="${key}"><i class="bi bi-${name}" aria-hidden="true"></i>${label}</a>`).join('')}
    </div>
    <button type="button" class="sector-subnav-link club-manage" hidden><i class="bi bi-gear" aria-hidden="true"></i><span>Gerenciar Clube</span></button>`;
  const ui = Object.fromEntries(Array.from(root.querySelectorAll('[data-club]'), (node) => [node.dataset.club, node]));
  ui.manage = subnav.querySelector('.club-manage');
  const navLinks = Array.from(subnav.querySelectorAll('[data-club-page]'));

  function showMenu(expanded) {
    if (!expanded && subnav.contains(document.activeElement)) menuButton.focus({ preventScroll: true });
    subnav.hidden = !expanded;
    menuButton.setAttribute('aria-expanded', String(expanded));
  }

  menuButton.addEventListener('click', () => {
    showMenu(subnav.hidden);
    if (!subnav.hidden && narrowViewport.matches) subnav.querySelector('[aria-current="page"]').focus({ preventScroll: true });
  });
  function dismissOnEscape(event) {
    if (event.key !== 'Escape' || subnav.hidden) return;
    event.preventDefault();
    showMenu(false);
  }
  subnav.addEventListener('keydown', dismissOnEscape);
  menuButton.addEventListener('keydown', dismissOnEscape);
  function dismissOnOutside(event) {
    if (narrowViewport.matches && !subnav.hidden && !subnav.contains(event.target) && !menuButton.contains(event.target)) showMenu(false);
  }
  document.addEventListener('click', dismissOnOutside);
  document.addEventListener('focusin', dismissOnOutside);
  narrowViewport.addEventListener('change', ({ matches }) => {
    if (opened) showMenu(!matches);
  });

  function renderHomePage() {
    ui.content.innerHTML = `
      <header class="club-hero">
        <div class="club-hero-copy">
          <h1 id="clubTitle">Clube Maximum</h1>
          <p>Benefícios para a equipe, descontos e parceiros em um só lugar.</p>
          <a class="club-button club-hero-action" href="${CLUB_PATHS.benefits}">Explorar benefícios <i class="bi bi-arrow-right" aria-hidden="true"></i></a>
        </div>
      </header>
      <section class="club-home-directory" aria-labelledby="clubDirectoryTitle">
        <h2 id="clubDirectoryTitle">Explore o Clube</h2>
        <div class="club-home-grid">
          ${Object.entries(sections).map(([key, section]) => `
            <a class="club-home-card" data-section="${key}" href="${CLUB_PATHS[key]}">
              <span class="club-panel-icon"><i class="bi bi-${section.icon}" aria-hidden="true"></i></span>
              <i class="bi bi-arrow-up-right club-home-arrow" aria-hidden="true"></i>
              <h3>${section.label}</h3>
              <p>${section.summary}</p>
              <span class="club-home-count" data-club-count="${key}" hidden></span>
            </a>`).join('')}
        </div>
      </section>`;
    ui.content.querySelector('.club-hero').after(ui.message, ui.loadState);
  }

  function renderCatalogPage(key) {
    const section = sections[key];
    const rootPanel = element('div', 'club-panel');
    rootPanel.dataset.section = key;
    rootPanel.innerHTML = `
      <header class="club-panel-head">
        <div class="club-panel-copy">
          <span class="club-panel-icon"><i class="bi bi-${section.icon}" aria-hidden="true"></i></span>
          <h1 id="clubTitle">${section.title}</h1>
          <p>${section.description}</p>
        </div>
        <button type="button" class="club-button club-primary" data-panel="add" hidden><i class="bi bi-plus-lg" aria-hidden="true"></i>Adicionar ${section.singular}</button>
      </header>
      <div class="club-tools" data-panel="tools" hidden>
        <label class="club-search"><i class="bi bi-search" aria-hidden="true"></i><span class="sr-only">${section.search}</span><input type="search" data-panel="search" placeholder="Buscar ${section.singular}"></label>
        <label class="club-filter" data-panel="filter" hidden><span class="sr-only">${key === 'partners' ? 'Filtrar por segmento' : 'Filtrar por categoria'}</span><select data-panel="category"></select></label>
        <button type="button" class="club-button club-saved-filter" data-panel="savedFilter" aria-pressed="false" hidden><i class="bi bi-bookmark" aria-hidden="true"></i>Favoritos</button>
        <p class="club-results" data-panel="results" role="status"></p>
      </div>
      <div data-panel="savedFeedback" class="club-saved-feedback" role="status" hidden></div>
      ${['advantages', 'partners'].includes(key) ? `<section class="club-explorer" data-panel="explorer" aria-labelledby="clubPlaceTitle" hidden>
        <div class="club-map-canvas" data-panel="map"></div>
        <div class="club-place-details" data-panel="placeDetails"></div>
      </section>` : ''}
      <div class="club-list" data-panel="list"></div>`;
    const refs = Object.fromEntries(Array.from(rootPanel.querySelectorAll('[data-panel]'), (node) => [node.dataset.panel, node]));
    refs.search.addEventListener('input', renderResults);
    refs.category.addEventListener('change', renderResults);
    refs.savedFilter.addEventListener('click', () => {
      refs.savedFilter.setAttribute('aria-pressed', String(refs.savedFilter.getAttribute('aria-pressed') !== 'true'));
      renderResults();
    });
    refs.add.addEventListener('click', () => openEditor(key));
    refs.tools.before(ui.message, ui.loadState);
    ui.content.replaceChildren(rootPanel);
    return refs;
  }

  function renderPage() {
    for (const link of navLinks) {
      if (link.dataset.clubPage === page) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (page === 'home') renderHomePage();
    else panel = renderCatalogPage(page);
  }

  function showMessage(message) {
    ui.message.textContent = message;
    ui.message.hidden = !message;
  }

  function showFormError(message) {
    ui.error.textContent = message;
    ui.error.hidden = !message;
  }

  function updateBusy(busy) {
    saving = busy;
    ui.cancel.disabled = busy;
    ui.dismiss.disabled = busy;
    ui.save.disabled = busy;
    ui.form.setAttribute('aria-busy', String(busy));
  }

  function setLoadState(message, retry = false) {
    ui.loadState.hidden = !message;
    ui.loadState.textContent = message;
    if (retry) {
      const retryButton = button('Tentar novamente', 'club-button', 'arrow-clockwise');
      retryButton.addEventListener('click', () => void load());
      ui.loadState.append(retryButton);
    }
  }

  function render() {
    const manageLabel = managing ? 'Voltar ao Clube' : 'Gerenciar Clube';
    ui.manage.hidden = !isAdmin;
    ui.manage.querySelector('span').textContent = manageLabel;
    ui.manage.setAttribute('aria-label', manageLabel);
    ui.manage.setAttribute('aria-pressed', String(managing));
    ui.manage.title = manageLabel;
    ui.adminBar.hidden = !managing || !catalog;
    if (panel) {
      panel.add.hidden = !managing || !catalog;
      if (catalog) renderResults();
    } else if (catalog) {
      const partners = new Map(catalog.partners.filter(isPublished).map((partner) => [partner.id, partner]));
      for (const count of ui.content.querySelectorAll('[data-club-count]')) {
        const section = sections[count.dataset.clubCount];
        const total = entriesInSection(catalog, section, partners, false).length;
        count.textContent = total === 1 ? '1 disponível' : `${total} disponíveis`;
        count.hidden = false;
      }
    }
  }

  function emptyState(section, filtered, favoritesOnly) {
    const empty = element('div', 'club-empty');
    const title = filtered ? 'Nenhum resultado encontrado'
      : favoritesOnly ? 'Nenhum favorito nesta página'
        : managing ? 'Nenhum registro cadastrado' : section.empty;
    empty.append(icon(section.icon), element('strong', '', title));
    if (favoritesOnly && !filtered) empty.append(element('p', '', 'Use o ícone de marcador para guardar itens que quer encontrar depois.'));
    if (filtered || favoritesOnly) {
      const clear = button(filtered ? 'Limpar filtros' : 'Mostrar todos');
      clear.addEventListener('click', () => {
        panel.search.value = '';
        panel.category.value = '';
        panel.savedFilter.setAttribute('aria-pressed', 'false');
        renderResults();
        panel.search.focus();
      });
      empty.append(clear);
    }
    return empty;
  }

  function savedFeedback(message, retry = false) {
    const feedback = panel.savedFeedback;
    feedback.textContent = message;
    feedback.hidden = !message;
    if (retry) {
      const retryButton = button('Tentar novamente');
      retryButton.addEventListener('click', () => void loadSaved());
      feedback.append(retryButton);
    }
  }

  async function loadSaved() {
    if (!panel || pendingSaved.size) return;
    const version = ++savedVersion;
    try {
      const data = await request('/club/saved');
      if (version !== savedVersion) return;
      savedIds = new Set(data.ids);
      savedFeedback('');
      renderResults();
    } catch (error) {
      if (version !== savedVersion) return;
      if (error.status === 401) { onAuthError(error); return; }
      savedFeedback('Não foi possível carregar os favoritos.', true);
    }
  }

  function updateSaveControl(control, id) {
    const selected = savedIds.has(id);
    control.setAttribute('aria-pressed', String(selected));
    control.setAttribute('aria-disabled', String(pendingSaved.has(id)));
    control.title = selected ? 'Remover dos favoritos' : 'Adicionar aos favoritos';
    control.firstElementChild.className = `bi bi-bookmark${selected ? '-fill' : ''}`;
  }

  function saveControl(item) {
    const control = button('', 'club-button club-save-item', 'bookmark');
    control.dataset.clubSave = item.id;
    control.setAttribute('aria-label', `Favorito: ${item.title}`);
    updateSaveControl(control, item.id);
    control.addEventListener('click', () => void changeSaved(item.id, control));
    return control;
  }

  async function changeSaved(id, clickedControl) {
    if (!savedIds || pendingSaved.has(id)) return;
    const method = savedIds.has(id) ? 'DELETE' : 'PUT';
    ++savedVersion;
    const currentPanel = panel;
    const currentSaved = savedIds;
    const findControl = (itemId) => currentPanel.list.querySelector(`[data-club-save="${CSS.escape(itemId)}"]`);
    pendingSaved.add(id);
    updateSaveControl(clickedControl, id);
    savedFeedback('');
    try {
      const data = await request(`/club/saved/${encodeURIComponent(id)}`, { method });
      if (savedIds !== currentSaved) return;
      if (data.ids.includes(id)) savedIds.add(id);
      else savedIds.delete(id);
    } catch (error) {
      if (savedIds !== currentSaved) return;
      if (error.status === 401) { onAuthError(error); return; }
      savedFeedback(error.message || 'Não foi possível atualizar os favoritos.');
    } finally {
      if (savedIds === currentSaved) {
        pendingSaved.delete(id);
        if (currentPanel.savedFilter.getAttribute('aria-pressed') === 'true' && !savedIds.has(id)) {
          const focusedId = document.activeElement?.dataset.clubSave;
          renderResults();
          if (focusedId) (findControl(focusedId) || currentPanel.savedFilter).focus({ preventScroll: true });
        } else {
          const control = findControl(id);
          if (control) updateSaveControl(control, id);
        }
      }
    }
  }

  function renderResults() {
    if (!catalog || !panel) return;
    const section = sections[page];
    const { category, filter, list, results, savedFilter, search, tools } = panel;
    const partners = new Map(catalog.partners.filter((partner) => managing || isPublished(partner)).map((partner) => [partner.id, partner]));
    const entries = entriesInSection(catalog, section, partners, managing);
    const categories = [...new Set(entries.map(({ category: label }) => label).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    tools.hidden = !entries.length;
    savedFilter.hidden = !savedIds;
    filter.hidden = !categories.length;
    if (category.dataset.options !== JSON.stringify(categories)) {
      const selected = category.value;
      const allLabel = page === 'partners' ? 'Todos os segmentos' : 'Todas as categorias';
      category.replaceChildren(new Option(allLabel, ''), ...categories.map((label) => new Option(label, label)));
      category.value = categories.includes(selected) ? selected : '';
      category.dataset.options = JSON.stringify(categories);
    }
    if (tools.hidden) search.value = '';
    const term = matchText(search.value.trim());
    const favoritesOnly = savedFilter.getAttribute('aria-pressed') === 'true';
    const matching = entries.filter((item) => {
      if (favoritesOnly && !savedIds.has(item.id)) return false;
      const partner = partners.get(item.partnerId);
      const words = [item.title, item.description, item.offer, item.rules, item.address, item.category, partner?.title, partner?.address];
      return (!category.value || category.value === item.category) && (!term || matchText(words.join(' ')).includes(term));
    });
    results.textContent = `${matching.length} ${matching.length === 1 ? 'resultado' : 'resultados'}`;
    if (!matching.length) {
      if (panel.explorer) panel.explorer.hidden = true;
      list.replaceChildren(emptyState(section, Boolean(term || category.value), favoritesOnly && !!entries.length));
      return;
    }
    if (panel.explorer) {
      const selected = matching.find(item => item.id === selectedPlaceId) || matching[0];
      selectedPlaceId = selected.id;
      renderPlace(selected, section.collection === 'partners' ? selected : partners.get(selected.partnerId));
    }
    list.replaceChildren(...matching.map((item) => {
      const card = element('article', 'club-card');
      const partner = partners.get(item.partnerId);
      decorateCard(card, item, section, partner, panel.explorer ? selected => {
        selectedPlaceId = selected.id;
        renderPlace(selected, section.collection === 'partners' ? selected : partners.get(selected.partnerId));
        for (const control of list.querySelectorAll('[data-explore-id]')) {
          const active = control.dataset.exploreId === selected.id;
          control.setAttribute('aria-pressed', String(active));
          control.closest('.club-card').classList.toggle('club-card-selected', active);
        }
        panel.placeDetails.querySelector('h2').focus({ preventScroll: true });
        panel.explorer.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      } : null);
      if (panel.explorer && item.id === selectedPlaceId) {
        card.classList.add('club-card-selected');
        card.querySelector('[data-explore-id]').setAttribute('aria-pressed', 'true');
      }
      if (savedIds && isPublished(item) && (!item.partnerId || (partner && isPublished(partner)))) {
        card.classList.add('club-card-savable');
        card.querySelector('.club-card-heading').append(saveControl(item));
      }
      if (managing) renderAdminActions(card, page, item);
      return card;
    }));
  }

  function renderPlace(item, partner) {
    panel.explorer.hidden = false;
    const key = JSON.stringify([page, item, partner]);
    if (key === renderedPlaceKey) return;
    renderedPlaceKey = key;
    const details = panel.placeDetails;
    const place = partner || {};
    const heading = element('h2', '', place.title || item.title);
    heading.id = 'clubPlaceTitle';
    heading.tabIndex = -1;
    details.replaceChildren(element('p', 'club-place-eyebrow', 'Seu Clube, mais perto'), heading);
    if (item.category || place.category) details.append(element('p', 'club-card-category', item.category || place.category));
    if (item.offer) details.append(element('p', 'club-offer', item.offer));
    const description = item.rules || item.description || place.description;
    if (description) details.append(element('p', 'club-place-conditions', description));
    const address = place.address?.trim();
    appendDetail(details, address || 'Endereço completo não informado.', 'geo-alt');
    if (place.locationNote) details.append(element('p', 'club-location-note', place.locationNote));
    const links = element('div', 'club-links');
    appendLink(links, routeUrl(place), 'Como chegar', 'geo-alt');
    appendLink(links, item.url, 'Usar vantagem', 'arrow-up-right');
    appendContacts(links, place);
    if (links.childElementCount) details.append(links);
    if (place.contactNote) details.append(element('p', 'club-location-note', place.contactNote));
    if (!place.phone && !place.whatsapp && !place.websiteUrl && !place.instagram && !place.contactNote) {
      details.append(element('p', 'club-location-note', 'Precisa de ajuda? Consulte o RH para informações de contato e acesso à parceria.'));
    }
    panel.map.replaceChildren();
    if (address) {
      const iframe = element('iframe', 'club-map-frame');
      iframe.title = `Mapa de ${place.title || item.title}`;
      iframe.loading = 'lazy';
      iframe.referrerPolicy = 'no-referrer';
      iframe.allowFullscreen = true;
      iframe.src = `https://www.google.com/maps?${new URLSearchParams({ q: mapDestination(place), output: 'embed' })}`;
      const fallback = element('div', 'club-map-footer');
      fallback.append(element('span', '', 'Mapa e rotas · Google Maps'));
      appendLink(fallback, safeLink(place.mapsUrl) || mapsUrl(address, place.title), 'Abrir mapa', 'arrow-up-right');
      panel.map.append(iframe, fallback);
    } else {
      const empty = element('div', 'club-map-unavailable');
      empty.append(icon('geo-alt'), element('strong', '', 'Vamos combinar o melhor lugar?'), element('p', '', place.locationNote || 'Este parceiro ainda não informou o endereço. Use o contato disponível ou consulte o RH.'));
      panel.map.append(empty);
    }
  }

  function renderAdminActions(card, key, item) {
    const footer = element('footer', 'club-card-admin');
    const status = element('span', 'club-status', isPublished(item) ? 'Publicado' : 'Oculto');
    status.dataset.published = String(isPublished(item));
    const actions = element('div', 'club-card-actions');
    const edit = button('Editar');
    const remove = button('Remover', 'club-button club-danger-link');
    edit.setAttribute('aria-label', `Editar ${item.title}`);
    remove.setAttribute('aria-label', `Remover ${item.title}`);
    edit.addEventListener('click', () => openEditor(key, item));
    remove.addEventListener('click', () => openEditor(key, item, true));
    actions.append(edit, remove);
    footer.append(status, actions);
    card.append(footer);
  }

  function openEditor(key, item, removing = false) {
    if (!managing || !isAdmin || ui.dialog.open) return;
    const section = sections[key];
    editing = { key, item, section, removing };
    showFormError('');
    ui.save.classList.toggle('club-danger', removing);
    ui.save.textContent = removing ? 'Remover' : 'Salvar';
    ui.dialogTitle.textContent = `${removing ? 'Remover' : item ? 'Editar' : 'Adicionar'} ${section.singular}`;
    ui.fields.replaceChildren();
    if (removing) {
      const question = element('p', 'club-remove-question');
      question.append(document.createTextNode('Confirma a remoção de '), element('strong', '', item.title), document.createTextNode(' do Clube?'));
      ui.fields.append(question);
    } else {
      const fields = [
        { name: 'title', label: section.collection === 'partners' ? 'Nome do parceiro' : 'Título', required: true, max: 160, wide: true },
        { name: 'description', label: 'Descrição', type: 'textarea', max: 4000 },
        ...extraFields[section.collection].filter(({ name }) => name !== 'partnerId' || section.kind === 'advantage'),
      ];
      for (const field of fields) ui.fields.append(formField(field, item?.[field.name], catalog.partners));
      const published = element('label', 'club-publish');
      const input = element('input');
      input.type = 'checkbox';
      input.name = 'active';
      input.checked = !item || isPublished(item);
      published.append(input, element('span', '', 'Visível para a equipe'));
      ui.fields.append(published);
    }
    ui.dialog.showModal();
    (removing ? ui.cancel : ui.form.elements.namedItem('title')).focus();
  }

  function openImport() {
    if (!managing || !isAdmin || ui.dialog.open) return;
    editing = { importing: true };
    showFormError('');
    ui.save.classList.remove('club-danger');
    ui.save.textContent = 'Importar';
    ui.dialogTitle.textContent = 'Importar catálogo';
    const note = element('p', 'club-form-note', 'Selecione um arquivo JSON com os benefícios, vantagens e parceiros. Os registros existentes serão preservados. Limite de 128 KB.');
    const label = element('label', 'club-field club-field-wide');
    const input = element('input');
    input.type = 'file';
    input.name = 'catalogFile';
    input.accept = '.json,application/json';
    input.required = true;
    label.append(element('span', '', 'Arquivo do catálogo'), input);
    ui.fields.replaceChildren(note, label);
    ui.dialog.showModal();
    input.focus();
  }

  async function importCatalog(current) {
    const file = ui.form.elements.namedItem('catalogFile').files[0];
    if (!file || file.size > 128000) throw new Error('Escolha um arquivo JSON de até 128 KB.');
    let parsed;
    try { parsed = JSON.parse((await file.text()).trim()); }
    catch { throw new Error('O arquivo deve conter um JSON válido.'); }
    const collections = ['benefits', 'partners'];
    if (!collections.every((key) => Array.isArray(parsed?.[key]))) throw new Error('O arquivo deve incluir as listas benefits e partners.');
    if (current !== generation || !opened) return '';
    const body = Object.fromEntries(collections.map((key) => [key, parsed[key]]));
    const result = await request('/club/import', { method: 'POST', body });
    const count = (key) => collections.reduce((sum, collection) => sum + Number(result[key]?.[collection] || 0), 0);
    return `Importação concluída. ${count('imported')} registro(s) adicionado(s) e ${count('skipped')} já existente(s).`;
  }

  function editorPayload(section) {
    const fields = new FormData(ui.form);
    const payload = { active: fields.has('active') };
    for (const [key, value] of fields) {
      if (key === 'partnerId') payload[key] = value || null;
      else if (key !== 'active') payload[key] = value.trim();
    }
    if (section.kind) payload.kind = section.kind;
    return payload;
  }

  async function load(keepMessage = false) {
    if (!opened) return;
    const current = ++generation;
    if (!keepMessage) showMessage('');
    if (!catalog) setLoadState('Carregando o Clube…');
    render();
    try {
      const data = await request('/club');
      if (current !== generation || !opened) return;
      catalog = { benefits: data.benefits || [], partners: data.partners || [] };
      setLoadState('');
    } catch (error) {
      if (current !== generation || !opened) return;
      if (error.status === 401) { onAuthError(error); return; }
      setLoadState('Não foi possível carregar o Clube.', true);
    }
    render();
  }

  ui.manage.addEventListener('click', () => {
    if (!isAdmin) return;
    managing = !managing;
    rememberManagement(managing);
    showMessage('');
    render();
    if (narrowViewport.matches) {
      showMenu(false);
      root.closest('main')?.focus({ preventScroll: true });
    }
  });
  ui.import.addEventListener('click', openImport);
  ui.cancel.addEventListener('click', () => ui.dialog.close());
  ui.dismiss.addEventListener('click', () => ui.dialog.close());
  ui.dialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
  ui.dialog.addEventListener('close', () => {
    if (!ui.dialog.open) { editing = null; showFormError(''); }
  });
  ui.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!editing || !managing || !isAdmin || saving) return;
    const mutation = editing;
    const { key, item, section, removing, importing } = editing;
    const current = generation;
    activeMutation = mutation;
    updateBusy(true);
    showFormError('');
    try {
      let message;
      if (importing) {
        message = await importCatalog(current);
      } else {
        const url = `/club/${section.collection}${item ? `/${encodeURIComponent(item.id)}` : ''}`;
        const method = removing ? 'DELETE' : item ? 'PATCH' : 'POST';
        const body = removing ? undefined : editorPayload(section);
        await request(url, { method, body });
        message = removing ? 'Registro removido.' : 'Registro salvo.';
      }
      if (current !== generation || !opened) return;
      ui.dialog.close();
      showMessage(message);
      await load(true);
      if (opened && (importing || key === page)) (importing ? ui.import : panel.add).focus({ preventScroll: true });
    } catch (error) {
      if (current !== generation || !opened) return;
      if (error.status === 401) onAuthError(error);
      else showFormError(error.message || 'Não foi possível salvar a alteração.');
    } finally {
      if (activeMutation === mutation) {
        activeMutation = null;
        updateBusy(false);
      }
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (opened && event.persisted && !saving) {
      void load();
      void loadSaved();
    }
  });

  function open({ isAdmin: canManage, page: nextPage = 'home' }) {
    if (opened && isAdmin === Boolean(canManage) && page === nextPage) return;
    close();
    opened = true;
    isAdmin = Boolean(canManage);
    managing = isAdmin && restoreManagement();
    rememberManagement(managing);
    page = nextPage;
    renderPage();
    menuButton.hidden = false;
    showMenu(!narrowViewport.matches);
    render();
    void load();
    void loadSaved();
  }

  function close() {
    if (!opened) return;
    opened = false;
    showMenu(false);
    menuButton.hidden = true;
    generation += 1;
    savedVersion += 1;
    savedIds = null;
    pendingSaved.clear();
    isAdmin = false;
    managing = false;
    rememberManagement(false);
    catalog = null;
    selectedPlaceId = null;
    renderedPlaceKey = '';
    panel = null;
    editing = null;
    activeMutation = null;
    if (ui.dialog.open) ui.dialog.close();
    ui.fields.replaceChildren();
    ui.content.replaceChildren();
    ui.manage.hidden = ui.adminBar.hidden = true;
    setLoadState('');
    showMessage('');
    updateBusy(false);
  }

  return { open, close };
}

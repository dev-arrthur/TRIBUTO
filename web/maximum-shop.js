export const SHOP_PATH = '/loja-maximum';
export const SHOP_EVENT = 'maximum:shop-change';

const assetRoot = '/assets/maximum-shop/';
const defaultPet = { id: 'max-default', name: 'Max Maximum', imageUrl: `${assetRoot}max-default.png`, category: 'pet' };
const categories = [
  { id: 'all', label: 'Todos os itens', icon: 'grid' },
  { id: 'pet', label: 'Roupas para o Max', icon: 'stars' },
  { id: 'banner', label: 'Banners', icon: 'image' },
  { id: 'frame', label: 'Contornos de foto', icon: 'person-circle' },
];
const categoryName = { pet: 'Roupa para o Max', banner: 'Banner de perfil', frame: 'Contorno de foto' };
const number = new Intl.NumberFormat('pt-BR');
const format = value => number.format(Number(value) || 0);
const normalize = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const node = el('i', `bi bi-${name}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(label, className = 'mx-shop-button', glyph) {
  const node = el('button', className);
  node.type = 'button';
  if (glyph) node.append(icon(glyph));
  if (label) node.append(document.createTextNode(label));
  return node;
}

function link(label, href, className = 'mx-shop-link', glyph) {
  const node = el('a', className);
  node.href = href;
  if (glyph) node.append(icon(glyph));
  node.append(document.createTextNode(label));
  return node;
}

export function maximumItem(value) {
  if (!value) return null;
  const item = typeof value === 'string' ? { id: value, imageUrl: `${assetRoot}${value}.png` } : value;
  // Cosmetics are shipped with the portal; never load arbitrary image URLs from a profile.
  if (!/^\/assets\/maximum-shop\/[a-z0-9-]+\.png$/.test(item.imageUrl || '')) return null;
  return item;
}

function artwork(item, className = '', alt = item?.name || '') {
  const image = el('img', className);
  image.src = maximumItem(item)?.imageUrl || defaultPet.imageUrl;
  image.alt = alt;
  image.decoding = 'async';
  image.loading = 'lazy';
  return image;
}

function appearanceFromSnapshot(snapshot) {
  const items = new Map((snapshot?.catalog || []).map(item => [item.id, item]));
  return Object.fromEntries(['pet', 'banner', 'frame'].map(category => [category,
    maximumItem(items.get(snapshot?.equipped?.[category])) || (category === 'pet' ? defaultPet : null),
  ]));
}

export function maximumAppearance(snapshot) {
  return appearanceFromSnapshot(snapshot);
}

export function frameMaximumAvatar(avatar, value, className = '') {
  const frame = maximumItem(value);
  if (!frame) return avatar;
  const wrap = el('span', `mx-framed-avatar ${className}`.trim());
  const portrait = el('span', 'mx-framed-avatar-portrait');
  portrait.append(avatar);
  wrap.append(portrait, artwork(frame, 'mx-framed-avatar-overlay', ''));
  return wrap;
}

function identityAvatar(profile, appearance) {
  const initials = String(profile?.name || 'Você').trim().split(/\s+/).map(part => part[0]).slice(0, 2).join('').toLocaleUpperCase('pt-BR');
  const circle = el('span', 'mx-preview-initials', initials);
  if (profile?.hasAvatar && /^[a-f0-9-]{36}$/i.test(profile.id || '')) {
    const img = el('img');
    img.src = `/v1/platform/maxhub/avatar/${profile.id}`;
    img.alt = '';
    img.addEventListener('error', () => img.remove(), { once: true });
    circle.append(img);
  }
  return frameMaximumAvatar(circle, appearance.frame);
}

function profilePreview(profile, appearance, label) {
  const preview = el('div', 'mx-profile-preview');
  preview.setAttribute('aria-label', label || 'Prévia da personalização no perfil');
  const cover = el('div', 'mx-profile-preview-cover');
  if (appearance.banner) cover.append(artwork(appearance.banner, '', ''));
  else cover.append(el('span', '', 'MAXIMUM'));
  const details = el('div', 'mx-profile-preview-details');
  details.append(identityAvatar(profile, appearance));
  const person = el('div', 'mx-profile-preview-person');
  person.append(el('strong', '', profile?.name || 'Seu perfil'), el('span', '', 'Um jeito de ser Maximum.'));
  const pet = artwork(appearance.pet || defaultPet, 'mx-profile-preview-pet', appearance.pet?.name || 'Max');
  details.append(person, pet);
  preview.append(cover, details);
  return preview;
}

function announce(snapshot) {
  window.dispatchEvent(new CustomEvent(SHOP_EVENT, { detail: snapshot }));
  window.dispatchEvent(new Event('maxhub:points-change'));
}

/** Mount the real catalog. request is the portal's authenticated platform API helper. */
export function mountMaximumShop({ root, request, onAuthError, notify, onWalletChange, session }) {
  let active = true;
  let snapshot;
  let profile = session?.user || null;
  let selected = 'all';
  let onlyOwned = false;
  let query = '';
  let saving = false;
  let loadVersion = 0;
  let selectedItem;
  let returnFocus;

  root.innerHTML = `
    <section class="mx-shop" aria-labelledby="maximumShopTitle">
      <header class="mx-shop-hero">
        <div class="mx-shop-hero-copy">
          <span class="mx-shop-eyebrow"><i class="bi bi-stars" aria-hidden="true"></i> Feito para quem é Maximum</span>
          <h1 id="maximumShopTitle">Loja <span>Maximum</span></h1>
          <p>Seu Max, seu perfil, seu estilo. Transforme seus MaxCoins em itens que ficam com você.</p>
          <a class="mx-shop-link" href="/maxhub?area=perfil"><i class="bi bi-person-circle" aria-hidden="true"></i> Ver meu perfil <i class="bi bi-arrow-up-right" aria-hidden="true"></i></a>
        </div>
        <aside class="mx-shop-wallet" aria-label="Sua carteira de MaxCoins">
          <div class="mx-shop-wallet-label"><span class="mx-coin" aria-hidden="true">M</span> Seu saldo disponível</div>
          <strong data-shop="balance">—</strong><span class="mx-shop-wallet-unit">MaxCoins</span>
          <p data-shop="walletSummary">Carregando sua carteira…</p>
          <a href="/maxhub?area=clima&secao=gamificacao">Acompanhar meus MaxCoins <i class="bi bi-arrow-up-right" aria-hidden="true"></i></a>
        </aside>
      </header>

      <div class="mx-shop-collection">
        <div><span class="mx-shop-eyebrow">Coleção de Natal</span><h2>Pequenos detalhes. Muito de você.</h2><p>Fantasias do Max, um cenário de Natal e um contorno de globo de neve para celebrar a temporada.</p></div>
        <img src="/assets/maximum-shop/max-elf.png" alt="Max vestido de ajudante de Papai Noel" decoding="async">
      </div>

      <div class="mx-shop-status" role="status" aria-live="polite" data-shop="status">Carregando os itens da loja…</div>
      <div class="mx-shop-tools" data-shop="tools" hidden>
        <div class="mx-shop-categories" role="group" aria-label="Categorias de itens" data-shop="categories"></div>
        <div class="mx-shop-filters">
          <label class="mx-shop-search"><i class="bi bi-search" aria-hidden="true"></i><span class="sr-only">Buscar item na Loja Maximum</span><input type="search" placeholder="Encontre seu próximo favorito" maxlength="100" data-shop="search"></label>
          <button type="button" class="mx-shop-owned-filter" aria-pressed="false" data-shop="owned"><i class="bi bi-bag-check" aria-hidden="true"></i> Meus itens <span data-shop="ownedCount">0</span></button>
        </div>
      </div>
      <div class="mx-shop-result-line"><p data-shop="results" aria-live="polite"></p><span data-shop="permanent" hidden><i class="bi bi-check2-circle" aria-hidden="true"></i> Seus itens são permanentes</span></div>
      <div class="mx-shop-grid" data-shop="grid"></div>
      <section class="mx-shop-inventory" data-shop="inventory" hidden aria-labelledby="maximumEquippedTitle">
        <div class="mx-shop-inventory-heading"><span class="mx-shop-eyebrow">Seu estilo agora</span><h2 id="maximumEquippedTitle">Já está no seu perfil</h2><p>Você pode trocar e combinar seus itens sempre que quiser.</p></div>
        <div data-shop="currentPreview"></div>
        <div class="mx-shop-equipped-list" data-shop="equipped"></div>
      </section>
      <section class="mx-shop-history" data-shop="history" hidden aria-labelledby="maximumPurchasesTitle">
        <details><summary><span><i class="bi bi-clock-history" aria-hidden="true"></i> Meus resgates</span><i class="bi bi-chevron-down" aria-hidden="true"></i></summary><div data-shop="historyList"></div></details>
      </section>
      <p class="mx-shop-footer"><i class="bi bi-heart" aria-hidden="true"></i> O Max padrão é gratuito para toda a equipe. Mais coleções chegam por aqui em breve.</p>
    </section>
    <dialog class="mx-shop-dialog" aria-labelledby="maximumItemTitle" data-shop="dialog">
      <button type="button" class="mx-shop-dialog-close" aria-label="Fechar prévia do item" data-shop="close"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
      <div class="mx-shop-dialog-art" data-shop="dialogArt"></div>
      <div class="mx-shop-dialog-copy">
        <span class="mx-shop-eyebrow" data-shop="dialogCategory"></span>
        <h2 id="maximumItemTitle" data-shop="dialogTitle"></h2>
        <p data-shop="dialogDescription"></p>
        <div class="mx-shop-dialog-profile" data-shop="dialogProfile"></div>
        <div class="mx-shop-confirmation" data-shop="confirmation"></div>
        <p class="mx-shop-dialog-message" role="status" aria-live="polite" data-shop="dialogMessage" hidden></p>
        <button type="button" class="mx-shop-button mx-shop-primary mx-shop-dialog-action" data-shop="dialogAction"></button>
        <p class="mx-shop-permanent"><i class="bi bi-shield-check" aria-hidden="true"></i> O item fica guardado no seu inventário.</p>
      </div>
    </dialog>`;
  const ui = Object.fromEntries([...root.querySelectorAll('[data-shop]')].map(node => [node.dataset.shop, node]));

  function report(error, target = ui.status) {
    if (error?.status === 401) { onAuthError?.(error); return; }
    target.hidden = false;
    target.dataset.error = 'true';
    target.textContent = error?.message || 'Não foi possível concluir. Tente novamente.';
  }

  function status(text = '', isError = false) {
    ui.status.hidden = !text;
    ui.status.dataset.error = String(isError);
    ui.status.textContent = text;
  }

  function renderCategories() {
    ui.categories.replaceChildren(...categories.map(category => {
      const count = snapshot.catalog.filter(item => category.id === 'all' || item.category === category.id).length;
      const control = button(category.label, 'mx-shop-category', category.icon);
      control.append(el('span', '', format(count)));
      control.setAttribute('aria-pressed', String(selected === category.id));
      control.addEventListener('click', () => {
        selected = category.id;
        for (const tab of ui.categories.children) tab.setAttribute('aria-pressed', String(tab === control));
        renderCards();
      });
      return control;
    }));
  }

  function card(item) {
    const article = el('article', `mx-shop-card mx-shop-card-${item.category}`);
    const preview = button('', 'mx-shop-card-preview');
    preview.setAttribute('aria-label', `Ver prévia de ${item.name}`);
    preview.addEventListener('click', () => openItem(item.id));
    preview.append(artwork(item, 'mx-shop-product-art'));
    const badges = el('div', 'mx-shop-product-badges');
    if (item.equipped) badges.append(el('span', 'mx-shop-product-badge mx-shop-equipped-badge', 'Em uso'));
    else if (item.owned) badges.append(el('span', 'mx-shop-product-badge mx-shop-owned-badge', 'Seu item'));
    else if (item.id === 'max-2026') badges.append(el('span', 'mx-shop-product-badge', 'Presente 2026'));
    else if (item.price === 0) badges.append(el('span', 'mx-shop-product-badge', 'Para toda a equipe'));
    preview.append(badges, el('span', 'mx-shop-preview-label', 'Ver no seu perfil'));
    const content = el('div', 'mx-shop-card-copy');
    content.append(el('span', 'mx-shop-card-category', categoryName[item.category] || 'Item Maximum'), el('h3', '', item.name));
    const description = item.id === 'max-2026'
      ? 'Uma lembrança de quem construiu 2026 com a Maximum. Sua para sempre.'
      : item.description;
    content.append(el('p', 'mx-shop-card-description', description || 'Personalize sua experiência com a Maximum.'));
    const footer = el('div', 'mx-shop-card-footer');
    const price = el('span', 'mx-shop-price');
    price.append(item.price ? el('span', 'mx-coin mx-coin-small', 'M') : icon('gift'), el('strong', '', item.price ? format(item.price) : 'Gratuito'));
    if (item.price) price.append(el('span', 'sr-only', ' MaxCoins'));
    const action = button(item.equipped ? 'Em uso' : item.owned ? 'Usar item' : item.available === false ? 'Ver condição' : 'Conhecer', 'mx-shop-button mx-shop-card-action', item.equipped ? 'check2' : undefined);
    action.disabled = saving || item.equipped;
    action.addEventListener('click', () => item.owned ? void equipItem(item) : openItem(item.id));
    footer.append(price, action);
    content.append(footer);
    if (!item.owned && item.available === false) content.append(el('p', 'mx-shop-locked-note', item.lockedReason || snapshot.eligibility2026?.reason || 'Confira os requisitos deste item.'));
    article.append(preview, content);
    return article;
  }

  function renderCards() {
    if (!snapshot) return;
    const entries = snapshot.catalog.filter(item => (selected === 'all' || item.category === selected)
      && (!onlyOwned || item.owned)
      && (!query || normalize(`${item.name} ${item.description} ${categoryName[item.category]}`).includes(query)));
    ui.results.textContent = `${format(entries.length)} ${entries.length === 1 ? 'item' : 'itens'}${onlyOwned ? ' no seu inventário' : ' para explorar'}`;
    ui.grid.replaceChildren(...entries.map(card));
    if (!entries.length) {
      const empty = el('div', 'mx-shop-empty');
      empty.append(icon('search'), el('h3', '', 'Ainda não encontramos esse item'), el('p', '', 'Experimente outra categoria ou limpe a busca.'));
      const clear = button('Limpar filtros', 'mx-shop-button', 'arrow-clockwise');
      clear.addEventListener('click', () => {
        selected = 'all'; onlyOwned = false; query = ''; ui.search.value = '';
        ui.owned.setAttribute('aria-pressed', 'false');
        renderCategories(); renderCards();
      });
      empty.append(clear); ui.grid.append(empty);
    }
  }

  function renderInventory() {
    const appearance = appearanceFromSnapshot(snapshot);
    ui.currentPreview.replaceChildren(profilePreview(profile, appearance));
    ui.equipped.replaceChildren(...['pet', 'banner', 'frame'].map(category => {
      const item = appearance[category];
      const row = el('div', 'mx-shop-equipped-row');
      const text = el('div');
      text.append(el('span', '', categoryName[category]), el('strong', '', item?.name || 'Nenhum selecionado'));
      row.append(text);
      if (item && !(category === 'pet' && item.id === defaultPet.id)) {
        const remove = button(category === 'pet' ? 'Voltar ao padrão' : 'Remover', 'mx-shop-button mx-shop-subtle');
        remove.disabled = saving;
        remove.addEventListener('click', () => void equipItem({ category, id: null }));
        row.append(remove);
      } else row.append(icon(item ? 'check2' : 'dash'));
      return row;
    }));
    const inventory = Array.isArray(snapshot.inventory) ? snapshot.inventory.filter(item => item.acquiredAt) : [];
    ui.history.hidden = !inventory.length;
    ui.historyList.replaceChildren(...inventory.slice().sort((a, b) => String(b.acquiredAt).localeCompare(String(a.acquiredAt))).map(item => {
      const row = el('div', 'mx-shop-history-row');
      const date = new Date(item.acquiredAt);
      row.append(el('strong', '', item.name || snapshot.catalog.find(product => product.id === item.id)?.name || 'Item Maximum'));
      row.append(el('time', '', Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('pt-BR')));
      row.append(el('span', '', item.paidPrice ? `${format(item.paidPrice)} MaxCoins` : 'Presente'));
      return row;
    }));
    ui.inventory.hidden = false;
  }

  function accept(data, publish = false) {
    if (!data || !Array.isArray(data.catalog) || !data.wallet) throw new Error('A loja não retornou os dados esperados. Atualize a página.');
    snapshot = data;
    if (active) {
      ui.balance.textContent = format(snapshot.wallet.balance);
      ui.walletSummary.textContent = `${format(snapshot.wallet.earned)} conquistados · ${format(snapshot.wallet.spent)} em resgates`;
      ui.ownedCount.textContent = format(snapshot.catalog.filter(item => item.owned).length);
      ui.tools.hidden = ui.permanent.hidden = false;
      renderCategories(); renderCards(); renderInventory();
      onWalletChange?.(snapshot.wallet);
    }
    if (publish && active) announce(data);
  }

  function renderDialog() {
    const item = snapshot?.catalog.find(product => product.id === selectedItem);
    if (!item) return;
    ui.dialogArt.className = `mx-shop-dialog-art mx-shop-dialog-art-${item.category}`;
    ui.dialogArt.replaceChildren(artwork(item, '', item.name));
    ui.dialogCategory.textContent = categoryName[item.category] || 'Item Maximum';
    ui.dialogTitle.textContent = item.name;
    ui.dialogDescription.textContent = item.description || 'Um novo detalhe para deixar o seu perfil com a sua cara.';
    const appearance = appearanceFromSnapshot(snapshot);
    appearance[item.category] = item;
    ui.dialogProfile.replaceChildren(profilePreview(profile, appearance, `Prévia de ${item.name} no seu perfil`));
    ui.confirmation.replaceChildren();
    if (item.id === 'max-2026') {
      ui.confirmation.append(el('strong', '', 'Uma lembrança permanente de 2026'), el('p', '', item.owned
        ? 'Este presente já é seu e continuará no seu inventário nos próximos anos.'
        : item.lockedReason || snapshot.eligibility2026?.reason || 'Exclusivo para colaboradores com admissão até 31/12/2026.'));
    } else if (item.owned) {
      ui.confirmation.append(el('strong', '', item.equipped ? 'Este item está em uso.' : 'Este item já é seu.'), el('p', '', 'Você pode trocar a combinação sem gastar mais MaxCoins.'));
    } else {
      const cost = el('div', 'mx-shop-cost-line'); cost.append(el('span', '', 'Valor do resgate'), el('strong', '', item.price ? `${format(item.price)} MaxCoins` : 'Gratuito'));
      const balance = el('div', 'mx-shop-cost-line'); balance.append(el('span', '', 'Seu saldo hoje'), el('strong', '', `${format(snapshot.wallet.balance)} MaxCoins`));
      ui.confirmation.append(cost, balance);
      if (snapshot.wallet.balance >= item.price) {
        const after = el('div', 'mx-shop-cost-line mx-shop-cost-after'); after.append(el('span', '', 'Saldo após o resgate'), el('strong', '', `${format(snapshot.wallet.balance - item.price)} MaxCoins`));
        ui.confirmation.append(after);
      }
    }
    const insufficient = !item.owned && snapshot.wallet.balance < item.price;
    ui.dialogAction.disabled = saving || item.equipped || (!item.owned && (item.available === false || insufficient));
    ui.dialogAction.textContent = saving ? 'Salvando…' : item.equipped ? 'Em uso no seu perfil'
      : item.owned ? 'Usar este item' : item.available === false ? 'Exclusivo para elegíveis'
        : insufficient ? `Faltam ${format(item.price - snapshot.wallet.balance)} MaxCoins`
          : item.price ? `Confirmar resgate · ${format(item.price)} MaxCoins` : 'Adicionar ao meu inventário';
    ui.close.disabled = saving;
  }

  function openItem(id) {
    if (saving || !snapshot) return;
    selectedItem = id;
    returnFocus = document.activeElement;
    ui.dialogMessage.hidden = true;
    renderDialog();
    ui.dialog.showModal();
    ui.close.focus();
  }

  async function mutate(path, body, method) {
    if (saving || !snapshot) return false;
    saving = true;
    ui.dialogMessage.hidden = true;
    root.querySelector('.mx-shop').setAttribute('aria-busy', 'true');
    renderCards(); renderInventory();
    if (ui.dialog.open) renderDialog();
    try {
      const data = await request(path, { method, body });
      if (!active) return false;
      accept(data, true);
      return true;
    } catch (error) {
      if (active) report(error, ui.dialog.open ? ui.dialogMessage : ui.status);
      return false;
    } finally {
      saving = false;
      if (active) {
        root.querySelector('.mx-shop').setAttribute('aria-busy', 'false');
        renderCards(); renderInventory();
        if (ui.dialog.open) renderDialog();
      }
    }
  }

  async function equipItem(item) {
    const ok = await mutate('/maxhub/shop/equipment', { category: item.category, itemId: item.id }, 'PUT');
    if (!ok || !active) return;
    const text = item.id ? 'Pronto! Seu item já está em uso.' : 'Personalização atualizada.';
    status(text); notify?.(text);
    if (ui.dialog.open) ui.dialog.close();
  }

  ui.dialogAction.addEventListener('click', async () => {
    const item = snapshot?.catalog.find(product => product.id === selectedItem);
    if (!item || saving) return;
    if (item.owned) { await equipItem(item); return; }
    const ok = await mutate('/maxhub/shop/purchase', { itemId: item.id }, 'POST');
    if (!ok || !active) return;
    const purchased = snapshot.catalog.find(product => product.id === item.id);
    ui.dialogMessage.hidden = false;
    ui.dialogMessage.dataset.error = 'false';
    ui.dialogMessage.textContent = purchased?.equipped ? 'Resgate concluído! O item já está em uso.' : 'Resgate concluído! Agora você pode usar este item.';
    status(`${item.name} foi adicionado ao seu inventário.`);
    notify?.('Item adicionado ao seu inventário.');
    ui.dialogAction.focus();
  });
  ui.close.addEventListener('click', () => ui.dialog.close());
  ui.dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  ui.dialog.addEventListener('click', event => { if (event.target === ui.dialog && !saving) ui.dialog.close(); });
  ui.dialog.addEventListener('close', () => {
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    else ui.search.focus({ preventScroll: true });
  });
  ui.search.addEventListener('input', () => { query = normalize(ui.search.value); renderCards(); });
  ui.owned.addEventListener('click', () => { onlyOwned = !onlyOwned; ui.owned.setAttribute('aria-pressed', String(onlyOwned)); renderCards(); });

  async function load() {
    const version = ++loadVersion;
    status('Carregando os itens da loja…');
    try {
      const [shopData, profileData] = await Promise.all([
        request('/maxhub/shop'), request('/maxhub/profile').catch(() => null),
      ]);
      if (!active || version !== loadVersion) return;
      profile = profileData || profile;
      accept(shopData);
      status();
    } catch (error) {
      if (!active || version !== loadVersion) return;
      report(error);
      if (error?.status !== 401) {
        const retry = button('Tentar novamente', 'mx-shop-button', 'arrow-clockwise');
        retry.addEventListener('click', load);
        ui.status.append(retry);
      }
    }
  }

  const onChange = event => {
    if (!active || saving || !event.detail?.catalog) return;
    accept(event.detail);
    if (ui.dialog.open) renderDialog();
  };
  window.addEventListener(SHOP_EVENT, onChange);
  void load();
  return () => {
    active = false; ++loadVersion;
    window.removeEventListener(SHOP_EVENT, onChange);
    if (ui.dialog.open) ui.dialog.close();
    root.replaceChildren();
  };
}

/** Authenticated, discreet companion. Ownership and selected outfit come only from the API. */
export function mountMaximumPet({ request, onAuthError, root = document.body } = {}) {
  let alive = true;
  let expanded = true;
  let version = 0;
  try { expanded = localStorage.getItem('maximum.pet.collapsed') !== '1'; } catch {}
  const host = el('aside', 'mx-pet');
  host.setAttribute('aria-label', 'Max, seu companheiro Maximum');
  const panel = el('div', 'mx-pet-panel');
  panel.id = 'maximumPetPanel';
  const hide = button('', 'mx-pet-hide', 'dash-lg');
  hide.setAttribute('aria-label', 'Recolher o Max');
  const avatar = artwork(defaultPet, 'mx-pet-image', 'Max, o mascote da Maximum');
  avatar.loading = 'eager';
  const greeting = el('div', 'mx-pet-greeting');
  greeting.append(el('strong', '', 'Oi, eu sou o Max!'), el('span', '', 'Seu companheiro por aqui.'));
  greeting.append(link('Personalizar', SHOP_PATH, 'mx-pet-shop', 'stars'));
  panel.append(hide, avatar, greeting);
  const reopen = button('', 'mx-pet-reopen');
  reopen.setAttribute('aria-label', 'Mostrar o Max');
  reopen.setAttribute('aria-controls', panel.id);
  reopen.append(artwork(defaultPet, '', ''));
  host.append(panel, reopen); root.append(host);

  function setExpanded(value, remember = true) {
    expanded = value;
    panel.hidden = !expanded;
    reopen.hidden = expanded;
    reopen.setAttribute('aria-expanded', String(expanded));
    host.classList.toggle('mx-pet-collapsed', !expanded);
    if (remember) { try { localStorage.setItem('maximum.pet.collapsed', expanded ? '0' : '1'); } catch {} }
  }
  hide.addEventListener('click', () => { setExpanded(false); reopen.focus(); });
  reopen.addEventListener('click', () => { setExpanded(true); hide.focus(); });
  function apply(data) {
    if (!alive) return;
    const item = appearanceFromSnapshot(data).pet || defaultPet;
    avatar.src = item.imageUrl;
    avatar.alt = item.name || 'Max, o mascote da Maximum';
    reopen.querySelector('img').src = item.imageUrl;
  }
  const onChange = event => { if (event.detail?.catalog) apply(event.detail); };
  window.addEventListener(SHOP_EVENT, onChange);
  async function refresh() {
    const requestVersion = ++version;
    try {
      const data = await request('/maxhub/shop');
      if (alive && requestVersion === version) apply(data);
    } catch (error) {
      if (alive && error?.status === 401) onAuthError?.(error);
    }
  }
  setExpanded(expanded, false);
  void refresh();
  return {
    refresh,
    show() { setExpanded(true); },
    destroy() { alive = false; ++version; window.removeEventListener(SHOP_EVENT, onChange); host.remove(); },
  };
}

import { badgeArtwork } from './person-name.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function assignment(badge) {
  if (badge.override === 'revoked') return 'Removido pela administração';
  if (badge.override === 'granted') return 'Concedido pela administração';
  if (badge.automatic && badge.assigned) return 'Concedido automaticamente';
  return badge.assigned ? 'Concedido' : 'Disponível para conceder';
}

export function mountUserBadges(panel, { request, canManage, onSessionExpired, onChanged }) {
  const hint = panel.querySelector('[data-badges-hint]');
  const list = panel.querySelector('[data-badges-list]');
  const status = panel.querySelector('[data-badges-status]');
  const errorText = panel.querySelector('[data-badges-error]');
  const retry = panel.querySelector('[data-badges-retry]');
  const pending = new Map();
  let selected;
  const current = editor => selected === editor && canManage(editor.user.id);

  function render(editor, badges, focusId) {
    list.replaceChildren();
    for (const badge of badges) {
      const row = element('li', 'user-badge');
      const mark = badge.imageUrl ? badgeArtwork(badge) : element('i', 'bi bi-' + badge.icon);
      mark.setAttribute('aria-hidden', 'true');
      const details = element('div', 'user-badge-details');
      details.append(element('strong', '', badge.label), element('span', '', badge.description),
        element('small', '', assignment(badge)));
      const action = element('button', 'button button-quiet', badge.assigned ? 'Remover' : 'Conceder');
      action.type = 'button';
      action.setAttribute('aria-label', action.textContent + ' ' + badge.label + ' para ' + editor.user.name);
      action.addEventListener('click', () => void update(editor, badge));
      row.append(mark, details, action);
      list.append(row);
      if (focusId === badge.id) action.focus();
    }
  }

  function failure(editor, error) {
    if (!current(editor)) return;
    if (error.status === 401) return onSessionExpired(error);
    list.replaceChildren();
    status.textContent = '';
    errorText.hidden = false;
    errorText.textContent = error.message || 'Não foi possível confirmar os emblemas deste usuário.';
    retry.hidden = [403, 404].includes(error.status);
    editor.loaded = false;
  }

  async function load(editor) {
    if (!current(editor) || editor.busy) return;
    editor.busy = true;
    status.textContent = 'Carregando emblemas…';
    errorText.hidden = retry.hidden = true;
    try {
      // A reabertura da ficha aguarda a gravação anterior dessa pessoa.
      await pending.get(editor.user.id)?.catch(() => {});
      if (!current(editor)) return;
      const { badges } = await request(editor.path, {signal: editor.controller.signal});
      if (!current(editor)) return;
      render(editor, badges);
      status.textContent = badges.length ? '' : 'Nenhum emblema disponível.';
      editor.loaded = true;
    } catch (error) { failure(editor, error); }
    finally { editor.busy = false; }
  }

  async function update(editor, badge) {
    if (!current(editor) || !editor.loaded || editor.busy) return;
    editor.busy = true;
    for (const button of list.querySelectorAll('button')) button.disabled = true;
    status.textContent = badge.assigned ? 'Removendo emblema…' : 'Concedendo emblema…';
    const path = editor.path + '/' + encodeURIComponent(badge.id);
    const write = request(path, badge.assigned ? {method: 'DELETE'} : {method: 'PUT', body: {}});
    pending.set(editor.user.id, write);
    try {
      const { badges, nameBadges } = await write;
      if (Array.isArray(nameBadges)) onChanged?.(editor.user.id, nameBadges);
      if (!current(editor)) return;
      render(editor, badges, badge.id);
      status.textContent = 'Emblema “' + badge.label + (badge.assigned ? '” removido de ' : '” concedido a ') + editor.user.name + '.';
    } catch (error) { failure(editor, error); }
    finally {
      if (pending.get(editor.user.id) === write) pending.delete(editor.user.id);
      editor.busy = false;
    }
  }

  function close() {
    selected?.controller.abort();
    selected = null;
    panel.open = false;
    panel.hidden = true;
    list.replaceChildren();
    hint.textContent = status.textContent = errorText.textContent = '';
    errorText.hidden = retry.hidden = true;
  }
  function open(user) {
    close();
    if (!canManage(user.id)) return;
    selected = {user, path: '/maxhub/users/' + encodeURIComponent(user.id) + '/badges', controller: new AbortController()};
    panel.hidden = false;
    hint.textContent = 'Conceder ou remover um emblema atualiza o perfil de ' + user.name + ' imediatamente.';
  }
  panel.addEventListener('toggle', () => {
    if (panel.open && selected && !selected.loaded) void load(selected);
  });
  retry.addEventListener('click', () => { if (selected) void load(selected); });
  return {open, close};
}

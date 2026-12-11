/**
 * Compact, accessible actions menu that replaces the former assistant.
 * The Talk shortcut remains the primary floating button.
 */
export function mountTalkQuickMenu(talkButton, { openTalk }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'talk-more-launcher';
  button.title = 'Mais opções';
  button.setAttribute('aria-label', 'Mais opções da Central');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'talkQuickMenu');
  button.innerHTML = '<i class="bi bi-three-dots" aria-hidden="true"></i>';
  const menu = document.createElement('section');
  menu.id = 'talkQuickMenu';
  menu.className = 'talk-more-menu';
  menu.hidden = true;
  menu.setAttribute('aria-label', 'Atalhos da Central');
  const items = [
    { icon: 'chat-dots', label: 'Abrir Talk', click: () => openTalk() },
    { icon: 'list-task', label: 'Tarefas', href: '/setor/marketing?painel=tasks' },
    { icon: 'calendar3', label: 'Calendário', href: '/setor/marketing?painel=calendar' },
    { icon: 'grid', label: 'Central Maximum', href: '/home' },
  ];
  items.forEach(item => {
    const control = document.createElement(item.href ? 'a' : 'button');
    if (item.href) control.href = item.href;
    else control.type = 'button';
    const icon = document.createElement('i');
    icon.className = 'bi bi-' + item.icon;
    icon.setAttribute('aria-hidden', 'true');
    control.append(icon, document.createTextNode(item.label));
    if (item.click) control.addEventListener('click', () => { close(); item.click(); });
    menu.append(control);
  });
  function close() {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
  function toggle() {
    menu.hidden = !menu.hidden;
    button.setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden) menu.querySelector('a, button')?.focus();
  }
  button.addEventListener('click', toggle);
  const abort = new AbortController();
  document.addEventListener('click', event => {
    if (!menu.hidden && !button.contains(event.target) && !menu.contains(event.target)) close();
  }, { signal: abort.signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) { close(); button.focus(); }
  }, { signal: abort.signal });
  talkButton.insertAdjacentElement('beforebegin', button);
  document.body.append(menu);
  return { close, destroy() { abort.abort(); menu.remove(); button.remove(); } };
}

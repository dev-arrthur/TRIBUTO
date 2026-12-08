export const CLIENT_SIDEBAR_STORAGE_KEY = 'maximum:client:sidebar:v1';

export function normalizeSidebarMode(value) {
  return value === 'collapsed' ? 'collapsed' : 'expanded';
}

export function mountClientSidebar({
  documentRef = document,
  windowRef = window,
  storage,
} = {}) {
  const shell = documentRef.getElementById('clientAccount');
  const toggle = documentRef.getElementById('clientSidebarToggle');
  if (!shell || !toggle) return { dispose() {}, isCollapsed: () => false };
  let availableStorage = storage;
  if (availableStorage === undefined) {
    try { availableStorage = windowRef.localStorage; }
    catch { availableStorage = null; }
  }
  let mode = 'expanded';
  try { mode = normalizeSidebarMode(availableStorage?.getItem(CLIENT_SIDEBAR_STORAGE_KEY)); }
  catch { /* Without local storage the sidebar still works. */ }

  const update = () => {
    const collapsed = mode === 'collapsed';
    shell.dataset.sidebarCollapsed = String(collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Expandir navegação' : 'Recolher navegação');
    toggle.title = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
    const glyph = toggle.querySelector('.bi');
    if (glyph) glyph.className = 'bi ' + (collapsed ? 'bi-chevron-right' : 'bi-chevron-left');
  };
  const onClick = () => {
    mode = mode === 'collapsed' ? 'expanded' : 'collapsed';
    try { availableStorage?.setItem(CLIENT_SIDEBAR_STORAGE_KEY, mode); }
    catch { /* The preference is optional. */ }
    update();
  };
  const onStorage = event => {
    if (event.key !== CLIENT_SIDEBAR_STORAGE_KEY) return;
    mode = normalizeSidebarMode(event.newValue);
    update();
  };
  toggle.addEventListener('click', onClick);
  windowRef.addEventListener?.('storage', onStorage);
  update();

  return {
    isCollapsed: () => mode === 'collapsed',
    dispose() {
      toggle.removeEventListener?.('click', onClick);
      windowRef.removeEventListener?.('storage', onStorage);
    },
  };
}

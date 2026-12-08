export const CLIENT_THEME_STORAGE_KEY = 'maximum:client:appearance:v1';
export const CLIENT_THEME_OPTIONS = Object.freeze(['light', 'dark', 'auto']);
export const CLIENT_ACCENT_STORAGE_KEY = 'maximum:client:accent:v1';
export const CLIENT_ACCENT_OPTIONS = Object.freeze(['wine', 'plum', 'ocean']);

export function normalizeClientAccent(value) {
  return CLIENT_ACCENT_OPTIONS.includes(value) ? value : 'wine';
}

export function normalizeClientTheme(value) {
  return CLIENT_THEME_OPTIONS.includes(value) ? value : 'auto';
}

export function resolveClientTheme(preference, systemDark = false) {
  const normalized = normalizeClientTheme(preference);
  return normalized === 'auto' ? (systemDark ? 'dark' : 'light') : normalized;
}

export function mountClientAppearance({
  documentRef = document,
  windowRef = window,
  storage,
} = {}) {
  const root = documentRef.documentElement;
  let availableStorage = storage;
  if (availableStorage === undefined) {
    try { availableStorage = windowRef.localStorage; }
    catch { availableStorage = null; }
  }
  const media = windowRef.matchMedia?.('(prefers-color-scheme: dark)');
  let preference = normalizeClientTheme(root.dataset.clientThemePreference);
  if (!root.dataset.clientThemePreference) {
    try { preference = normalizeClientTheme(availableStorage?.getItem(CLIENT_THEME_STORAGE_KEY)); }
    catch { preference = 'auto'; }
  }
  let accent = normalizeClientAccent(root.dataset.clientAccent);
  if (!root.dataset.clientAccent) {
    try { accent = normalizeClientAccent(availableStorage?.getItem(CLIENT_ACCENT_STORAGE_KEY)); }
    catch { accent = 'wine'; }
  }
  let stopped = false;

  function updateUI() {
    if (stopped) return;
    const resolved = resolveClientTheme(preference, media?.matches === true);
    root.dataset.clientTheme = resolved;
    root.dataset.clientThemePreference = preference;
    root.dataset.clientAccent = accent;
    documentRef.querySelector?.('meta[name="theme-color"]')
      ?.setAttribute('content', resolved === 'dark' ? '#16151f' : '#fffaf9');
    for (const control of documentRef.querySelectorAll('[data-client-theme-choice]')) {
      const selected = control.dataset.clientThemeChoice === preference;
      control.setAttribute('aria-pressed', String(selected));
    }
    for (const status of documentRef.querySelectorAll('[data-client-theme-status]')) {
      status.textContent = preference === 'auto'
        ? 'Aparência automática: ' + (resolved === 'dark' ? 'escuro' : 'claro')
        : 'Tema ' + (preference === 'dark' ? 'escuro' : 'claro') + ' selecionado';
    }
    for (const control of documentRef.querySelectorAll('[data-client-accent-choice]')) {
      const selected = control.dataset.clientAccentChoice === accent;
      control.setAttribute('aria-pressed', String(selected));
    }
    for (const status of documentRef.querySelectorAll('[data-client-accent-status]')) {
      status.textContent = 'Cor: ' + ({ wine: 'Vinho Maximum', plum: 'Ameixa', ocean: 'Azul petróleo' }[accent]);
    }
  }

  function choose(event) {
    const next = normalizeClientTheme(event.currentTarget.dataset.clientThemeChoice);
    preference = next;
    try { availableStorage?.setItem(CLIENT_THEME_STORAGE_KEY, next); }
    catch { /* Theme works during this session without storage access. */ }
    updateUI();
  }
  const buttons = [...documentRef.querySelectorAll('[data-client-theme-choice]')];
  buttons.forEach(button => button.addEventListener('click', choose));

  function chooseAccent(event) {
    accent = normalizeClientAccent(event.currentTarget.dataset.clientAccentChoice);
    try { availableStorage?.setItem(CLIENT_ACCENT_STORAGE_KEY, accent); }
    catch { /* Color selection works without storage access. */ }
    updateUI();
  }
  const accentButtons = [...documentRef.querySelectorAll('[data-client-accent-choice]')];
  accentButtons.forEach(button => button.addEventListener('click', chooseAccent));

  function onSystemChange() {
    if (preference === 'auto') updateUI();
  }
  media?.addEventListener?.('change', onSystemChange);

  function onStorage(event) {
    if (event.key === CLIENT_THEME_STORAGE_KEY) preference = normalizeClientTheme(event.newValue);
    else if (event.key === CLIENT_ACCENT_STORAGE_KEY) accent = normalizeClientAccent(event.newValue);
    else return;
    updateUI();
  }
  windowRef.addEventListener?.('storage', onStorage);
  updateUI();

  return {
    getPreference: () => preference,
    getAccent: () => accent,
    apply: updateUI,
    dispose() {
      stopped = true;
      buttons.forEach(button => button.removeEventListener?.('click', choose));
      accentButtons.forEach(button => button.removeEventListener?.('click', chooseAccent));
      media?.removeEventListener?.('change', onSystemChange);
      windowRef.removeEventListener?.('storage', onStorage);
    },
  };
}

if (typeof document !== 'undefined') {
  const start = () => mountClientAppearance();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

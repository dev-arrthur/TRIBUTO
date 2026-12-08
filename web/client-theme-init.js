// Applied before stylesheets to avoid a flash of the wrong theme.
// Never stores client records, account identifiers, or other sensitive data.
(() => {
  const key = 'maximum:client:appearance:v1';
  let preference = 'auto';
  let accent = 'wine';
  try {
    const stored = window.localStorage.getItem(key);
    if (['light', 'dark', 'auto'].includes(stored)) preference = stored;
    const savedAccent = window.localStorage.getItem('maximum:client:accent:v1');
    if (['wine', 'plum', 'ocean'].includes(savedAccent)) accent = savedAccent;
  } catch { /* Private browsing/storage restrictions: fall back to defaults. */ }
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
  document.documentElement.dataset.clientThemePreference = preference;
  document.documentElement.dataset.clientAccent = accent;
  const resolved = preference === 'auto' ? (dark ? 'dark' : 'light') : preference;
  document.documentElement.dataset.clientTheme = resolved;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', resolved === 'dark' ? '#16151f' : '#fffaf9');
})();

// Applied before stylesheets to avoid a flash of the wrong theme.
// Never stores client records, account identifiers, or other sensitive data.
(() => {
  const key = 'maximum:client:appearance:v1';
  let preference = 'auto';
  try {
    const stored = window.localStorage.getItem(key);
    if (['light', 'dark', 'auto'].includes(stored)) preference = stored;
    // Retira a preferência descontinuada; a identidade visual é sempre Maximum.
    window.localStorage.removeItem('maximum:client:accent:v1');
  } catch { /* Private browsing/storage restrictions: fall back to defaults. */ }
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
  document.documentElement.dataset.clientThemePreference = preference;
  delete document.documentElement.dataset.clientAccent;
  const resolved = preference === 'auto' ? (dark ? 'dark' : 'light') : preference;
  document.documentElement.dataset.clientTheme = resolved;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', '#770004');
})();

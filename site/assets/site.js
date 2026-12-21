// The theme toggle of the website: light or dark, following prefers-color-scheme until the visitor chooses. The choice is a
// class on <html> (.km-theme-light or .km-theme-dark: the way the k-meleon theme is forced) and is kept in localStorage.
// Loaded in the <head> as a classic script, so that the class is there before the first paint.
(() => {
  const KEY = 'km-site-theme';
  const root = document.documentElement;
  const query = matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  };
  const isDark = () => (root.classList.contains('km-theme-dark') ? true : root.classList.contains('km-theme-light') ? false : query.matches);

  const apply = mode => {
    root.classList.remove('km-theme-light', 'km-theme-dark');
    if (mode === 'light' || mode === 'dark') root.classList.add(`km-theme-${mode}`);
    document.dispatchEvent(new CustomEvent('kmsitetheme', { detail: { dark: isDark() } }));
  };
  apply(read());

  window.kmSiteTheme = {
    isDark,
    set(dark) {
      try {
        localStorage.setItem(KEY, dark ? 'dark' : 'light');
      } catch {
        /* storage is blocked: the choice lasts for this page only */
      }
      apply(dark ? 'dark' : 'light');
    },
  };

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('theme-toggle');
    if (!toggle) return;
    const sync = () => toggle.setAttribute('aria-pressed', String(isDark()));
    toggle.addEventListener('click', () => window.kmSiteTheme.set(!isDark()));
    document.addEventListener('kmsitetheme', sync);
    query.addEventListener('change', sync);
    sync();
  });
})();

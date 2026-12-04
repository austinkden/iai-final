import {
  getThemePreference as defaultGetThemePreference,
  setThemePreference as defaultSetThemePreference,
  STORAGE_KEYS,
} from '../storage/settingsStore.js';

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export function initTheme({
  onThemeChange,
  store = {
    getThemePreference: defaultGetThemePreference,
    setThemePreference: defaultSetThemePreference,
  },
  matchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia.bind(window)
    : null,
  rootElement = typeof document !== 'undefined' ? document.documentElement : null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  let preference = store.getThemePreference();
  const mediaQuery = matchMedia ? matchMedia(DARK_MEDIA_QUERY) : null;
  let destroyed = false;

  function resolveEffective(pref) {
    if (pref === 'light' || pref === 'dark') {
      return pref;
    }
    return mediaQuery?.matches ? 'dark' : 'light';
  }

  let effectiveTheme = resolveEffective(preference);

  function applyToDom(theme, pref) {
    if (!rootElement) return;
    rootElement.setAttribute('data-theme', theme);
    if (rootElement.classList && typeof rootElement.classList.toggle === 'function') {
      rootElement.classList.toggle('dark', theme === 'dark');
    }
    if (rootElement.style) {
      rootElement.style.colorScheme = theme;
    }
    const doc = rootElement.ownerDocument;
    const meta = doc?.querySelector?.('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute(
        'content',
        pref === 'system' ? 'light dark' : theme
      );
    }
  }

  function notifyChange() {
    if (typeof onThemeChange === 'function') {
      onThemeChange(effectiveTheme, { effectiveTheme, preference });
    }
  }

  function handleMediaChange() {
    if (destroyed || preference !== 'system') return;
    const nextEffective = resolveEffective('system');
    if (nextEffective !== effectiveTheme) {
      effectiveTheme = nextEffective;
      applyToDom(effectiveTheme, preference);
      notifyChange();
    }
  }

  function handleStorageChange(event) {
    if (destroyed) return;
    if (event && event.key && event.key !== STORAGE_KEYS.THEME_MODE) return;
    const nextPref = store.getThemePreference();
    const nextEffective = resolveEffective(nextPref);
    const changed = nextEffective !== effectiveTheme || nextPref !== preference;
    preference = nextPref;
    effectiveTheme = nextEffective;
    applyToDom(effectiveTheme, preference);
    if (changed) {
      notifyChange();
    }
  }

  applyToDom(effectiveTheme, preference);

  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleMediaChange);
    }
  }

  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('storage', handleStorageChange);
  }

  function setPreference(nextPref) {
    if (destroyed) return effectiveTheme;
    preference = store.setThemePreference(nextPref);
    const nextEffective = resolveEffective(preference);
    const changed = nextEffective !== effectiveTheme;
    effectiveTheme = nextEffective;
    applyToDom(effectiveTheme, preference);
    if (changed) {
      notifyChange();
    }
    return effectiveTheme;
  }

  function toggle() {
    const next = effectiveTheme === 'dark' ? 'light' : 'dark';
    return setPreference(next);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(handleMediaChange);
      }
    }
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('storage', handleStorageChange);
    }
  }

  return {
    getEffectiveTheme: () => effectiveTheme,
    getPreference: () => preference,
    setPreference,
    toggle,
    destroy,
  };
}

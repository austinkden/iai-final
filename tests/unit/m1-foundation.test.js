import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import {
  M3_COLOR_ROLES,
  toKebabCase,
  extractSchemeTokens,
  generateM3TokensCss,
} from '../../scripts/generate-m3-tokens.mjs';
import {
  STORAGE_KEYS,
  createSettingsStore,
  getApiKey,
  setApiKey,
  getThemePreference,
  setThemePreference,
  getMuted,
  setMuted,
} from '../../src/storage/settingsStore.js';
import { initTheme } from '../../src/ui/themeManager.js';
import { initMobileViewport } from '../../src/ui/viewportManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

function createMockMatchMedia(initialMatches = false, { legacyOnly = false } = {}) {
  let matches = initialMatches;
  const listeners = new Set();

  const mql = {
    media: '(prefers-color-scheme: dark)',
    get matches() {
      return matches;
    },
    listenerCount() {
      return listeners.size;
    },
    dispatchChange(nextMatches) {
      matches = nextMatches;
      const event = { matches, media: mql.media, type: 'change' };
      for (const fn of [...listeners]) {
        fn(event);
      }
    },
  };

  if (legacyOnly) {
    mql.addListener = (fn) => listeners.add(fn);
    mql.removeListener = (fn) => listeners.delete(fn);
  } else {
    mql.addEventListener = (type, fn) => {
      if (type === 'change') listeners.add(fn);
    };
    mql.removeEventListener = (type, fn) => {
      if (type === 'change') listeners.delete(fn);
    };
  }

  return {
    matchMedia: () => mql,
    mql,
  };
}

describe('M1 Foundation: M3 Tokens & Stylesheets', () => {
  it('generates valid light and dark #8859ff M3 tokens for all required roles', () => {
    const tokensPath = path.join(PROJECT_ROOT, 'src', 'styles', 'm3-tokens.css');
    expect(fs.existsSync(tokensPath)).toBe(true);

    const diskCss = fs.readFileSync(tokensPath, 'utf8');
    const generatedCss = generateM3TokensCss();
    expect(diskCss).toBe(generatedCss);

    expect(diskCss).toContain(':root,\n[data-theme="light"]');
    expect(diskCss).toContain(':root[data-theme="dark"],\n:root.dark,\n[data-theme="dark"],\n.dark');

    const lightTokens = extractSchemeTokens(false);
    const darkTokens = extractSchemeTokens(true);

    for (const role of M3_COLOR_ROLES) {
      const prop = `--md-sys-color-${toKebabCase(role)}`;
      expect(lightTokens[prop]).toMatch(/^#[0-9a-f]{6}$/i);
      expect(darkTokens[prop]).toMatch(/^#[0-9a-f]{6}$/i);
      expect(diskCss).toContain(`${prop}: ${lightTokens[prop]};`);
      expect(diskCss).toContain(`${prop}: ${darkTokens[prop]};`);
    }

    expect(lightTokens['--md-sys-color-primary']).not.toBe(
      darkTokens['--md-sys-color-primary']
    );
    expect(lightTokens['--md-sys-color-surface']).not.toBe(
      darkTokens['--md-sys-color-surface']
    );
    expect(lightTokens['--md-sys-color-surface-container']).not.toBe(
      darkTokens['--md-sys-color-surface-container']
    );
  });

  it('configures Tailwind v4 @theme inline, dark variant, elevation, motion, and viewport rules in main.css', () => {
    const mainCssPath = path.join(PROJECT_ROOT, 'src', 'styles', 'main.css');
    const mainCss = fs.readFileSync(mainCssPath, 'utf8');

    expect(mainCss).toContain('@import "tailwindcss";');
    expect(mainCss).toContain('@import "./m3-tokens.css";');
    expect(mainCss).toContain('@custom-variant dark');
    expect(mainCss).toContain('@theme inline');
    expect(mainCss).toContain('--color-primary: var(--md-sys-color-primary);');
    expect(mainCss).toContain('--color-surface-container: var(--md-sys-color-surface-container);');
    expect(mainCss).toContain('--md-sys-elevation-level0: none;');
    expect(mainCss).toContain('--md-sys-elevation-level3:');
    expect(mainCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(mainCss).toContain('100dvh');
    expect(mainCss).toContain('--app-height');
    expect(mainCss).toContain('--keyboard-offset');
    expect(mainCss).toContain('overflow-x: hidden');
    expect(mainCss).toContain('overscroll-behavior: none');
    expect(mainCss).toContain('body.keyboard-open');
  });
});

describe('M1 Foundation: settingsStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists apiKey, themePreference, and muted state under soar.* keys', () => {
    const store = createSettingsStore(window.localStorage);

    expect(store.getApiKey()).toBe('');
    expect(store.setApiKey('  AIza-test-key  ')).toBe('AIza-test-key');
    expect(window.localStorage.getItem(STORAGE_KEYS.API_KEY)).toBe('AIza-test-key');
    expect(store.getApiKey()).toBe('AIza-test-key');

    expect(store.setApiKey('   ')).toBe('');
    expect(window.localStorage.getItem(STORAGE_KEYS.API_KEY)).toBeNull();
    store.setApiKey('key-2');
    store.clearApiKey();
    expect(store.getApiKey()).toBe('');

    expect(store.getThemePreference()).toBe('system');
    expect(store.setThemePreference('dark')).toBe('dark');
    expect(window.localStorage.getItem(STORAGE_KEYS.THEME_MODE)).toBe('dark');
    expect(store.getThemePreference()).toBe('dark');
    expect(() => store.setThemePreference('sepia')).toThrow(RangeError);

    window.localStorage.setItem(STORAGE_KEYS.THEME_MODE, 'corrupted');
    expect(store.getThemePreference()).toBe('system');

    expect(store.getMuted()).toBe(false);
    expect(store.setMuted(true)).toBe(true);
    expect(window.localStorage.getItem(STORAGE_KEYS.MUTED)).toBe('true');
    expect(store.getMuted()).toBe(true);
    expect(store.setMuted(0)).toBe(false);
    expect(store.getMuted()).toBe(false);
  });

  it('falls back safely to in-memory storage when localStorage throws SecurityError or QuotaExceededError', () => {
    const unavailableStore = createSettingsStore(null);
    unavailableStore.setApiKey('mem-key');
    unavailableStore.setThemePreference('light');
    unavailableStore.setMuted(true);
    expect(unavailableStore.getApiKey()).toBe('mem-key');
    expect(unavailableStore.getThemePreference()).toBe('light');
    expect(unavailableStore.getMuted()).toBe(true);

    const throwingProvider = {
      getItem() {
        return 'stale-theme';
      },
      setItem() {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem() {
        throw new Error('SecurityError');
      },
    };
    const fallbackStore = createSettingsStore(throwingProvider);
    expect(fallbackStore.setApiKey('new-key')).toBe('new-key');
    expect(fallbackStore.getApiKey()).toBe('new-key');
    fallbackStore.clearApiKey();
    expect(fallbackStore.getApiKey()).toBe('');
    expect(fallbackStore.setThemePreference('dark')).toBe('dark');
    expect(fallbackStore.getThemePreference()).toBe('dark');
    expect(fallbackStore.setMuted(true)).toBe(true);
    expect(fallbackStore.getMuted()).toBe(true);
  });

  it('does not return stale memory values after external localStorage.clear() or removeItem()', () => {
    const store = createSettingsStore(window.localStorage);

    store.setApiKey('secret-123');
    store.setThemePreference('dark');
    store.setMuted(true);

    expect(store.getApiKey()).toBe('secret-123');
    expect(store.getThemePreference()).toBe('dark');
    expect(store.getMuted()).toBe(true);

    // External localStorage.clear() must reset all reads to defaults
    window.localStorage.clear();
    expect(store.getApiKey()).toBe('');
    expect(store.getThemePreference()).toBe('system');
    expect(store.getMuted()).toBe(false);

    // Re-populate and test individual external removeItem(key)
    store.setApiKey('secret-456');
    store.setThemePreference('light');
    store.setMuted(true);

    window.localStorage.removeItem(STORAGE_KEYS.API_KEY);
    expect(store.getApiKey()).toBe('');
    expect(store.getThemePreference()).toBe('light');
    expect(store.getMuted()).toBe(true);

    window.localStorage.removeItem(STORAGE_KEYS.THEME_MODE);
    expect(store.getThemePreference()).toBe('system');
    expect(store.getMuted()).toBe(true);

    window.localStorage.removeItem(STORAGE_KEYS.MUTED);
    expect(store.getMuted()).toBe(false);

    // Verify default singleton exports also respect external localStorage.clear()
    setApiKey('singleton-key');
    setThemePreference('dark');
    setMuted(true);
    window.localStorage.clear();
    expect(getApiKey()).toBe('');
    expect(getThemePreference()).toBe('system');
    expect(getMuted()).toBe(false);
  });
});

describe('M1 Foundation: themeManager', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.className = '';
    document.head.innerHTML = '<meta name="color-scheme" content="light dark">';
  });

  it('detects system dark preference, reacts to OS changes, toggles cleanly, and avoids synchronous init callback', () => {
    const store = createSettingsStore(window.localStorage);
    const { matchMedia, mql } = createMockMatchMedia(true);
    const onThemeChange = vi.fn();

    let manager;
    manager = initTheme({
      store,
      matchMedia,
      onThemeChange(theme, detail) {
        // Accessing `manager` here would throw ReferenceError if invoked synchronously in initTheme()
        expect(manager).toBeDefined();
        onThemeChange(theme, detail);
      },
    });

    expect(onThemeChange).not.toHaveBeenCalled();
    expect(manager.getPreference()).toBe('system');
    expect(manager.getEffectiveTheme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // OS switches to light while preference is still 'system'
    mql.dispatchChange(false);
    expect(manager.getEffectiveTheme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(onThemeChange).toHaveBeenCalledWith('light', {
      effectiveTheme: 'light',
      preference: 'system',
    });

    // Manual toggle overrides system and persists
    expect(manager.toggle()).toBe('dark');
    expect(manager.getPreference()).toBe('dark');
    expect(store.getThemePreference()).toBe('dark');

    // OS changes no longer override explicit manual preference
    onThemeChange.mockClear();
    mql.dispatchChange(false);
    expect(manager.getEffectiveTheme()).toBe('dark');
    expect(onThemeChange).not.toHaveBeenCalled();

    manager.destroy();
    expect(mql.listenerCount()).toBe(0);
  });

  it('supports legacy MediaQueryList addListener/removeListener and cleans up on destroy()', () => {
    const store = createSettingsStore(window.localStorage);
    const { matchMedia, mql } = createMockMatchMedia(false, { legacyOnly: true });
    const onThemeChange = vi.fn();

    const manager = initTheme({ store, matchMedia, onThemeChange });
    expect(manager.getEffectiveTheme()).toBe('light');

    mql.dispatchChange(true);
    expect(manager.getEffectiveTheme()).toBe('dark');
    expect(onThemeChange).toHaveBeenCalledTimes(1);

    manager.destroy();
    expect(mql.listenerCount()).toBe(0);
    mql.dispatchChange(false);
    expect(onThemeChange).toHaveBeenCalledTimes(1);
  });

  it('reverts to system theme on cross-tab StorageEvent after external localStorage.clear() or removeItem()', () => {
    const store = createSettingsStore(window.localStorage);
    const { matchMedia } = createMockMatchMedia(false);
    const onThemeChange = vi.fn();

    const manager = initTheme({
      store,
      matchMedia,
      onThemeChange,
      win: window,
    });

    // Explicit dark preference overrides light OS preference
    manager.setPreference('dark');
    expect(manager.getPreference()).toBe('dark');
    expect(manager.getEffectiveTheme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    onThemeChange.mockClear();

    // Unrelated storage event should be ignored
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.MUTED, newValue: 'true' }));
    expect(manager.getPreference()).toBe('dark');
    expect(manager.getEffectiveTheme()).toBe('dark');
    expect(onThemeChange).not.toHaveBeenCalled();

    // Cross-tab localStorage.clear() dispatches StorageEvent with key: null
    window.localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));

    expect(manager.getPreference()).toBe('system');
    expect(manager.getEffectiveTheme()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(onThemeChange).toHaveBeenCalledWith('light', {
      effectiveTheme: 'light',
      preference: 'system',
    });

    // Also test single-key cross-tab removeItem when OS prefers dark
    manager.destroy();
    const darkMedia = createMockMatchMedia(true);
    const onDarkChange = vi.fn();
    const darkManager = initTheme({
      store,
      matchMedia: darkMedia.matchMedia,
      onThemeChange: onDarkChange,
      win: window,
    });
    darkManager.setPreference('light');
    expect(darkManager.getEffectiveTheme()).toBe('light');
    onDarkChange.mockClear();

    window.localStorage.removeItem(STORAGE_KEYS.THEME_MODE);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: STORAGE_KEYS.THEME_MODE,
        oldValue: 'light',
        newValue: null,
      })
    );
    expect(darkManager.getPreference()).toBe('system');
    expect(darkManager.getEffectiveTheme()).toBe('dark');
    expect(onDarkChange).toHaveBeenCalledWith('dark', {
      effectiveTheme: 'dark',
      preference: 'system',
    });

    darkManager.destroy();
  });
});

describe('M1 Foundation: viewportManager', () => {
  afterEach(() => {
    document.body.className = '';
    document.documentElement.style.removeProperty('--app-height');
    document.documentElement.style.removeProperty('--keyboard-offset');
  });

  function createMockWindow({ width = 390, innerHeight = 844, withVisualViewport = true } = {}) {
    const winListeners = new Map();
    const vvListeners = new Map();

    const vv = withVisualViewport
      ? {
          width,
          height: innerHeight,
          offsetTop: 0,
          addEventListener(type, fn) {
            if (!vvListeners.has(type)) vvListeners.set(type, new Set());
            vvListeners.get(type).add(fn);
          },
          removeEventListener(type, fn) {
            vvListeners.get(type)?.delete(fn);
          },
          dispatch(type) {
            for (const fn of [...(vvListeners.get(type) || [])]) {
              fn({ type });
            }
          },
          listenerCount(type) {
            return vvListeners.get(type)?.size || 0;
          },
        }
      : null;

    const win = {
      innerWidth: width,
      innerHeight,
      visualViewport: vv,
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of [...(winListeners.get(type) || [])]) {
          fn({ type });
        }
      },
      listenerCount(type) {
        return winListeners.get(type)?.size || 0;
      },
    };

    return { win, vv };
  }

  it('tracks iOS visualViewport shrink, Android interactive-widget shrink, scroll offset, orientation reset, and destroy cleanup', () => {
    const { win, vv } = createMockWindow({ width: 390, innerHeight: 844 });
    const controller = initMobileViewport({ win, doc: document });

    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('844px');
    expect(document.documentElement.style.getPropertyValue('--keyboard-offset')).toBe('0px');
    expect(document.body.classList.contains('keyboard-open')).toBe(false);

    // iOS Safari: only visualViewport.height shrinks
    vv.height = 480;
    vv.dispatch('resize');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('480px');
    expect(document.documentElement.style.getPropertyValue('--keyboard-offset')).toBe('364px');
    expect(document.body.classList.contains('keyboard-open')).toBe(true);

    // Keyboard closes
    vv.height = 844;
    vv.dispatch('resize');
    expect(document.body.classList.contains('keyboard-open')).toBe(false);

    // Android Chrome interactive-widget=resizes-content: both innerHeight and vv.height shrink at constant width
    win.innerHeight = 480;
    vv.height = 480;
    vv.dispatch('resize');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('480px');
    expect(document.documentElement.style.getPropertyValue('--keyboard-offset')).toBe('364px');
    expect(document.body.classList.contains('keyboard-open')).toBe(true);

    // Orientation change resets baseline cleanly
    win.innerWidth = 844;
    vv.width = 844;
    win.innerHeight = 390;
    vv.height = 390;
    vv.dispatch('resize');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('390px');
    expect(document.documentElement.style.getPropertyValue('--keyboard-offset')).toBe('0px');
    expect(document.body.classList.contains('keyboard-open')).toBe(false);

    // Scroll event updates cleanly
    vv.height = 220;
    vv.offsetTop = 10;
    vv.dispatch('scroll');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('220px');
    expect(document.body.classList.contains('keyboard-open')).toBe(true);

    controller.destroy();
    expect(vv.listenerCount('resize')).toBe(0);
    expect(vv.listenerCount('scroll')).toBe(0);
    expect(win.listenerCount('resize')).toBe(0);
  });

  it('falls back cleanly when window.visualViewport is unavailable', () => {
    const { win } = createMockWindow({
      width: 390,
      innerHeight: 800,
      withVisualViewport: false,
    });
    const controller = initMobileViewport({ win, doc: document });

    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('800px');
    win.innerHeight = 500;
    win.dispatch('resize');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('500px');
    expect(document.body.classList.contains('keyboard-open')).toBe(true);

    controller.destroy();
    expect(win.listenerCount('resize')).toBe(0);
  });
});

describe('M1 Foundation: Static Shell & GitHub Pages Build', () => {
  it('emits dist/index.html and dist/.nojekyll with relative ./ asset paths and zero CDN links', async () => {
    const indexHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf8');
    expect(indexHtml).toContain('interactive-widget=resizes-content');
    expect(indexHtml).toContain('data-testid="app-shell"');
    expect(indexHtml).toContain('soar.themeMode');

    const viteBin = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    execFileSync(process.execPath, [viteBin, 'build'], {
      cwd: PROJECT_ROOT,
      stdio: 'pipe',
    });

    const distDir = path.join(PROJECT_ROOT, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    const distNojekyllPath = path.join(distDir, '.nojekyll');

    expect(fs.existsSync(distIndexPath)).toBe(true);
    expect(fs.existsSync(distNojekyllPath)).toBe(true);

    const builtHtml = fs.readFileSync(distIndexPath, 'utf8');
    expect(builtHtml).toContain('interactive-widget=resizes-content');
    expect(builtHtml).toContain('data-testid="app-shell"');
    expect(builtHtml).not.toMatch(/(?:src|href)=["']\/assets\//);
    expect(builtHtml).not.toMatch(/(?:src|href)=["']https?:\/\//i);

    const assetRefs = [...builtHtml.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map(
      (m) => m[1]
    );
    expect(assetRefs.some((ref) => ref.startsWith('./assets/'))).toBe(true);
    for (const ref of assetRefs) {
      if (ref.startsWith('#')) continue;
      expect(ref.startsWith('./')).toBe(true);
    }

    const cssFiles = fs
      .readdirSync(path.join(distDir, 'assets'))
      .filter((f) => f.endsWith('.css'));
    expect(cssFiles.length).toBeGreaterThan(0);

    const builtCss = fs.readFileSync(
      path.join(distDir, 'assets', cssFiles[0]),
      'utf8'
    );
    expect(builtCss).toContain('--md-sys-color-primary');
    expect(builtCss).toContain('.dark');
    expect(builtCss).toContain('100dvh');
    expect(builtCss).toContain('prefers-reduced-motion');
  }, 30000);
});

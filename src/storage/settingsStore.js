export const STORAGE_KEYS = Object.freeze({
  API_KEY: 'soar.geminiApiKey',
  THEME_MODE: 'soar.themeMode',
  MUTED: 'soar.muted',
});

const VALID_THEMES = new Set(['light', 'dark', 'system']);

export function createSettingsStore(storageOverride) {
  const memoryStore = new Map();
  const memoryAuthoritativeKeys = new Set();

  function resolveStorage() {
    if (storageOverride !== undefined) {
      return storageOverride;
    }
    try {
      return typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
    } catch {
      return null;
    }
  }

  function readRaw(key) {
    if (memoryAuthoritativeKeys.has(key)) {
      return memoryStore.has(key) ? memoryStore.get(key) : null;
    }
    const storage = resolveStorage();
    if (storage && typeof storage.getItem === 'function') {
      try {
        const value = storage.getItem(key);
        if (value !== null && value !== undefined) {
          return String(value);
        }
        memoryStore.delete(key);
        return null;
      } catch {
        memoryAuthoritativeKeys.add(key);
      }
    }
    return memoryStore.has(key) ? memoryStore.get(key) : null;
  }

  function writeRaw(key, value) {
    const strValue = String(value);
    memoryStore.set(key, strValue);
    const storage = resolveStorage();
    if (storage && typeof storage.setItem === 'function') {
      try {
        storage.setItem(key, strValue);
        memoryAuthoritativeKeys.delete(key);
        return;
      } catch {
        memoryAuthoritativeKeys.add(key);
        return;
      }
    }
    memoryAuthoritativeKeys.add(key);
  }

  function removeRaw(key) {
    memoryStore.delete(key);
    const storage = resolveStorage();
    if (storage && typeof storage.removeItem === 'function') {
      try {
        storage.removeItem(key);
        memoryAuthoritativeKeys.delete(key);
        return;
      } catch {
        memoryAuthoritativeKeys.add(key);
        return;
      }
    }
    memoryAuthoritativeKeys.add(key);
  }

  return {
    getApiKey() {
      const raw = readRaw(STORAGE_KEYS.API_KEY);
      if (typeof raw !== 'string') return '';
      return raw.trim();
    },
    setApiKey(key) {
      const trimmed = typeof key === 'string' ? key.trim() : '';
      if (!trimmed) {
        removeRaw(STORAGE_KEYS.API_KEY);
        return '';
      }
      writeRaw(STORAGE_KEYS.API_KEY, trimmed);
      return trimmed;
    },
    clearApiKey() {
      removeRaw(STORAGE_KEYS.API_KEY);
    },
    getThemePreference() {
      const raw = readRaw(STORAGE_KEYS.THEME_MODE);
      return VALID_THEMES.has(raw) ? raw : 'system';
    },
    setThemePreference(pref) {
      if (!VALID_THEMES.has(pref)) {
        throw new RangeError(`Invalid theme preference: ${String(pref)}`);
      }
      writeRaw(STORAGE_KEYS.THEME_MODE, pref);
      return pref;
    },
    getMuted() {
      return readRaw(STORAGE_KEYS.MUTED) === 'true';
    },
    setMuted(muted) {
      const normalized = Boolean(muted);
      writeRaw(STORAGE_KEYS.MUTED, normalized ? 'true' : 'false');
      return normalized;
    },
  };
}

const defaultStore = createSettingsStore();

export const getApiKey = () => defaultStore.getApiKey();
export const setApiKey = (key) => defaultStore.setApiKey(key);
export const clearApiKey = () => defaultStore.clearApiKey();
export const getThemePreference = () => defaultStore.getThemePreference();
export const setThemePreference = (pref) => defaultStore.setThemePreference(pref);
export const getMuted = () => defaultStore.getMuted();
export const setMuted = (muted) => defaultStore.setMuted(muted);

export const PREFS_KEY = 'dsh-terminal-pro:prefs';

export const DEFAULT_PREFS = Object.freeze({
  webgl: true,
  ligatures: false,
  images: false,
  cursorBlink: true,
  copyOnSelect: false,
  macOptionIsMeta: false,
  scrollback: 10000,
  // null means follow the DSH theme's terminal typography.
  fontFamily: null,
  fontSize: null,
  // Inject the `dsh-send` shell command into spawned terminals so output can
  // be sent to the chat input box (OSC 7777, token-validated).
  shellCommand: true,
});

export const SCROLLBACK_LIMITS = Object.freeze({ min: 100, max: 200000 });
export const FONT_SIZE_LIMITS = Object.freeze({ min: 8, max: 32 });
export const FONT_FAMILY_MAX = 200;

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

export function normalizePrefs(raw) {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const scrollback = typeof input.scrollback === 'number' && Number.isFinite(input.scrollback)
    ? Math.min(SCROLLBACK_LIMITS.max, Math.max(SCROLLBACK_LIMITS.min, Math.trunc(input.scrollback)))
    : DEFAULT_PREFS.scrollback;
  const fontFamily = typeof input.fontFamily === 'string'
    ? input.fontFamily.slice(0, FONT_FAMILY_MAX).trim()
    : null;
  const fontSize = typeof input.fontSize === 'number' && Number.isFinite(input.fontSize)
    ? Math.min(FONT_SIZE_LIMITS.max, Math.max(FONT_SIZE_LIMITS.min, Math.trunc(input.fontSize)))
    : null;
  return {
    webgl: bool(input.webgl, DEFAULT_PREFS.webgl),
    ligatures: bool(input.ligatures, DEFAULT_PREFS.ligatures),
    images: bool(input.images, DEFAULT_PREFS.images),
    cursorBlink: bool(input.cursorBlink, DEFAULT_PREFS.cursorBlink),
    copyOnSelect: bool(input.copyOnSelect, DEFAULT_PREFS.copyOnSelect),
    macOptionIsMeta: bool(input.macOptionIsMeta, DEFAULT_PREFS.macOptionIsMeta),
    shellCommand: bool(input.shellCommand, DEFAULT_PREFS.shellCommand),
    scrollback,
    fontFamily,
    fontSize,
  };
}

export function loadPrefs(storage, key = PREFS_KEY) {
  try {
    const raw = storage?.getItem?.(key);
    if (typeof raw !== 'string' || raw.length === 0) return { ...DEFAULT_PREFS };
    return normalizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(storage, prefs, key = PREFS_KEY) {
  try {
    storage?.setItem?.(key, JSON.stringify(normalizePrefs(prefs)));
    return true;
  } catch {
    return false;
  }
}

export function createPrefsStore(storage, key = PREFS_KEY) {
  let current = loadPrefs(storage, key);
  return {
    get: () => current,
    set: (patch) => {
      current = normalizePrefs({ ...current, ...patch });
      savePrefs(storage, current, key);
      return current;
    },
    reset: () => {
      current = { ...DEFAULT_PREFS };
      savePrefs(storage, current, key);
      return current;
    },
  };
}

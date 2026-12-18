const FALLBACK = Object.freeze({
  background: '#0d1117',
  foreground: '#c9d1d9',
  cursor: '#58a6ff',
  cursorAccent: '#0d1117',
  selectionBackground: '#264f78',
  selectionForeground: undefined,
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#6e7681',
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
});

export function buildTerminalTheme(vars) {
  const v = (name, fallback) => {
    try {
      const value = vars(name);
      return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    background: v('--dsw-alias-bg-base', FALLBACK.background),
    foreground: v('--dsw-alias-label-primary', FALLBACK.foreground),
    cursor: v('--terminal-cursor', v('--dsw-alias-state-business-primary', FALLBACK.cursor)),
    cursorAccent: v('--terminal-cursor-accent', v('--dsw-alias-bg-base', FALLBACK.cursorAccent)),
    selectionBackground: v('--dsw-alias-interactive-bg-active', FALLBACK.selectionBackground),
    selectionForeground: v('--dsw-alias-label-primary', FALLBACK.selectionForeground),
    black: FALLBACK.black,
    red: FALLBACK.red,
    green: FALLBACK.green,
    yellow: FALLBACK.yellow,
    blue: FALLBACK.blue,
    magenta: FALLBACK.magenta,
    cyan: FALLBACK.cyan,
    white: FALLBACK.white,
    brightBlack: FALLBACK.brightBlack,
    brightRed: FALLBACK.brightRed,
    brightGreen: FALLBACK.brightGreen,
    brightYellow: FALLBACK.brightYellow,
    brightBlue: FALLBACK.brightBlue,
    brightMagenta: FALLBACK.brightMagenta,
    brightCyan: FALLBACK.brightCyan,
    brightWhite: FALLBACK.brightWhite,
  };
}

const GENERIC_MONOSPACE = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export function resolveFontFamily(themeSnapshot, prefs) {
  // A custom string always wins, even when empty (empty = generic monospace).
  if (typeof prefs?.fontFamily === 'string') {
    const custom = prefs.fontFamily.trim();
    return custom.length > 0 ? custom : GENERIC_MONOSPACE;
  }
  const dsh = themeSnapshot?.fontFamilies?.terminal;
  return typeof dsh === 'string' && dsh.trim().length > 0 ? dsh : GENERIC_MONOSPACE;
}

export function resolveFontSize(themeSnapshot, prefs) {
  if (typeof prefs?.fontSize === 'number' && Number.isFinite(prefs.fontSize)) {
    return Math.max(8, Math.min(32, Math.trunc(prefs.fontSize)));
  }
  const dsh = themeSnapshot?.fontSizes?.terminal;
  const size = typeof dsh === 'number' && Number.isFinite(dsh) ? dsh : 13;
  return Math.max(10, Math.min(20, size));
}

export function buildTerminalOptions(themeSnapshot, prefs) {
  return {
    cursorBlink: prefs.cursorBlink !== false,
    macOptionIsMeta: prefs.macOptionIsMeta === true,
    scrollback: typeof prefs.scrollback === 'number' && Number.isFinite(prefs.scrollback)
      ? Math.max(100, Math.min(200000, Math.trunc(prefs.scrollback))) : 10000,
    fontFamily: resolveFontFamily(themeSnapshot, prefs),
    fontSize: resolveFontSize(themeSnapshot, prefs),
    minimumContrastRatio: 4.5,
    allowProposedApi: false,
  };
}

export function applyFontOptions(terminal, themeSnapshot, prefs) {
  const options = buildTerminalOptions(themeSnapshot, prefs ?? { cursorBlink: false });
  terminal.options.fontFamily = options.fontFamily;
  terminal.options.fontSize = options.fontSize;
}

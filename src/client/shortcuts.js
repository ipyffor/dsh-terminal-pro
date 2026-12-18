const CONSUMED_COMBOS = Object.freeze({
  search: ['KeyF'],
  copy: ['KeyC'],
  paste: ['KeyV'],
  newTab: ['KeyT'],
  closeTab: ['KeyW'],
  nextTab: ['PageDown', 'BracketRight'],
  prevTab: ['PageUp', 'BracketLeft'],
});

function isModOnly(event) {
  return (event.ctrlKey || event.metaKey) && !event.altKey;
}

/**
 * Resolve a keyboard event to a plugin action. Only combos explicitly owned
 * by the plugin are consumed; every other key (Ctrl+C, Ctrl+W, i, Esc, …)
 * is returned as null so it reaches the PTY untouched.
 */
export function resolveShortcut(event, isMac = false) {
  if (event === null || typeof event !== 'object') return null;
  if (event.isComposing === true) return null;
  const mod = isMac ? event.metaKey : event.ctrlKey;
  const otherMod = isMac ? event.ctrlKey : event.metaKey;
  if (!mod || otherMod || event.altKey || !event.shiftKey) return null;
  const code = event.code;
  if (typeof code !== 'string') return null;
  if (code === 'KeyW') {
    // Some browsers do not allow Shift+Mod+W to be cancelled; still report it.
    return { action: 'closeTab', consume: true };
  }
  for (const [action, codes] of Object.entries(CONSUMED_COMBOS)) {
    if (codes.includes(code)) return { action, consume: true };
  }
  const digit = /^Digit([1-9])$/.exec(code);
  if (digit !== null) return { action: 'switchTab', index: Number(digit[1]) - 1, consume: true };
  return null;
}

export function isPluginOwnedShortcut(event, isMac = false) {
  return resolveShortcut(event, isMac) !== null;
}

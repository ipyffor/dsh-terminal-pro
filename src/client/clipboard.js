/** Clipboard access with a graceful fallback when the async API is unavailable. */
export async function copyText(text, clipboard = globalThis.navigator?.clipboard) {
  if (typeof text !== 'string' || text.length === 0) return false;
  try {
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function readText(clipboard = globalThis.navigator?.clipboard) {
  try {
    if (clipboard !== undefined && typeof clipboard.readText === 'function') {
      const text = await clipboard.readText();
      return typeof text === 'string' ? text : '';
    }
  } catch { /* unavailable */ }
  return '';
}

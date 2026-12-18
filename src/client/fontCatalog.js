/**
 * Font discovery for the settings panel.
 * - Plugin-installed fonts come from the page's FontFaceSet (document.fonts),
 *   which includes every @font-face registered by DSH and its plugins.
 * - System fonts come from the Local Font Access API when the browser exposes
 *   it (Chromium/Electron). Access may be denied; callers still get plugin fonts.
 */

export function normalizeFontFamily(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^['"]+|['"]+$/g, '').trim();
}

export function uniqueSortedFamilies(families) {
  const seen = new Map();
  for (const raw of families ?? []) {
    const name = normalizeFontFamily(raw);
    if (name.length === 0) continue;
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()].sort((left, right) => left.localeCompare(right));
}

export function collectDocumentFonts(fontSet) {
  const families = [];
  try {
    if (typeof fontSet?.forEach === 'function') {
      fontSet.forEach((face) => { families.push(face?.family); });
    } else if (fontSet !== undefined && fontSet !== null && typeof fontSet[Symbol.iterator] === 'function') {
      for (const face of fontSet) families.push(face?.family);
    }
  } catch { /* malformed FontFaceSet: still return what was collected */ }
  return uniqueSortedFamilies(families);
}

export async function loadFontCatalog({ doc = globalThis.document, win = globalThis } = {}) {
  const plugin = collectDocumentFonts(doc?.fonts);
  const query = win?.queryLocalFonts;
  if (typeof query !== 'function') {
    return { system: [], plugin, systemSupported: false };
  }
  try {
    const fonts = await query.call(win);
    const system = uniqueSortedFamilies(Array.isArray(fonts) ? fonts.map((item) => item?.family) : []);
    return { system, plugin, systemSupported: true };
  } catch (error) {
    return {
      system: [],
      plugin,
      systemSupported: true,
      systemError: error instanceof Error ? error.message : String(error),
    };
  }
}

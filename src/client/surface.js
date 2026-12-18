/**
 * Imperative xterm.js surface: renderer/addon wiring, flow-controlled output
 * bridge, raw input forwarding, fit/resize, search and clipboard helpers.
 * Everything performance-sensitive lives outside React on purpose.
 */
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { ClipboardAddon } from '@xterm/addon-clipboard';
import { WebglAddon } from '@xterm/addon-webgl';
import { LigaturesAddon } from '@xterm/addon-ligatures';
import { ImageAddon } from '@xterm/addon-image';
import { createRenderBridge, attachInputBridge, fitGeometry } from './bridge.js';
import { createTypedInputTracker } from './input.js';
import { resolveShortcut } from './shortcuts.js';
import { observeImeCommits } from './ime.js';
import { pasteWrites } from './paste.js';
import { normalizePrefs } from './prefs.js';
import { buildTerminalOptions, buildTerminalTheme, applyFontOptions } from './theme.js';
import { copyText } from './clipboard.js';
import { OSC_CODE, parsePayload } from './shellCommand.js';

const PASTE_MAX_BYTES = 8192;

function isMacPlatform() {
  try { return /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? ''); } catch { return false; }
}

export function createTerminalSurface({
  view, container, prefs, themeSnapshot, cssVar, t,
  onShortcut, onLinkClick, onSearchResults, onRenderer, onShellCommand,
}) {
  let disposed = false;
  let currentPrefs = normalizePrefs(prefs);
  let lastThemeSnapshot = themeSnapshot;
  const isMac = isMacPlatform();
  const options = buildTerminalOptions(themeSnapshot, currentPrefs);
  const terminal = new Terminal({
    ...options,
    theme: buildTerminalTheme(cssVar),
    disableStdin: view.state.getSnapshot()?.writable !== true,
  });

  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const search = new SearchAddon();
  terminal.loadAddon(search);

  try {
    terminal.loadAddon(new Unicode11Addon());
    terminal.unicode.activeVersion = '11';
  } catch { /* the built-in unicode table remains in use */ }

  const links = new WebLinksAddon(undefined, (event, uri) => {
    if (typeof onLinkClick === 'function') { onLinkClick(uri, event); return; }
    if (/^(https?:|mailto:)/i.test(uri)) {
      try { globalThis.open?.(uri, '_blank', 'noopener,noreferrer'); } catch { /* ignore */ }
    }
  });
  terminal.loadAddon(links);

  try { terminal.loadAddon(new ClipboardAddon()); } catch { /* OSC 52 stays emulator-local */ }

  terminal.open(container);
  terminal.textarea?.setAttribute('aria-label', t('view.title'));

  // OSC 7777: dsh-send command from the shell script.
  // The callback must return true to mark the sequence as handled.
  let oscDisposable;
  if (typeof terminal.parser?.registerOscHandler === 'function') {
    try {
      oscDisposable = terminal.parser.registerOscHandler(OSC_CODE, (data) => {
        if (disposed) return true;
        const payload = parsePayload(data);
        if (payload !== undefined) onShellCommand?.(payload);
        return true;
      });
    } catch { /* parser not available */ }
  }

  let webgl;
  if (currentPrefs.webgl) {
    try {
      webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        try { webgl?.dispose(); } catch { /* ignore */ }
        webgl = undefined;
        onRenderer?.('dom');
      });
      terminal.loadAddon(webgl);
      onRenderer?.('webgl');
    } catch {
      webgl = undefined;
      onRenderer?.('dom');
    }
  } else {
    onRenderer?.('dom');
  }

  if (currentPrefs.ligatures) {
    try { terminal.loadAddon(new LigaturesAddon()); } catch { /* font ligatures are optional */ }
  }
  if (currentPrefs.images) {
    try { terminal.loadAddon(new ImageAddon()); } catch { /* inline images are optional */ }
  }

  // A freshly created xterm starts blank. If the model is already attached
  // (tab remount or renderer toggle), reconnect so the Host sends a fresh
  // snapshot before the bridge starts consuming revisions.
  const initial = view.state.getSnapshot();
  if (initial?.phase === 'connected' && typeof view.connect === 'function') {
    try { view.connect(); } catch { /* ignore */ }
  }
  const bridge = createRenderBridge({ terminal, view });
  const tracker = createTypedInputTracker();
  const input = attachInputBridge({ terminal, view, tracker, gestureTarget: container });
  const ime = observeImeCommits(terminal, container);

  const stateSnapshot = () => view.state.getSnapshot();
  shapeGeometry();

  function shapeGeometry() {
    if (disposed) return;
    const state = stateSnapshot();
    const info = state?.info;
    if (state?.writable !== true && info !== undefined
      && Number.isFinite(info.cols) && Number.isFinite(info.rows)
      && info.cols > 0 && info.rows > 0
      && (terminal.cols !== info.cols || terminal.rows !== info.rows)) {
      try { terminal.resize(info.cols, info.rows); } catch { /* ignore */ }
    }
  }

  let frame;
  const scheduleFit = () => {
    if (disposed) return;
    if (typeof globalThis.requestAnimationFrame === 'function') {
      if (frame !== undefined) return;
      frame = globalThis.requestAnimationFrame(() => {
        frame = undefined;
        measure();
      });
    } else {
      measure();
    }
  };

  function measure() {
    if (disposed) return;
    const state = stateSnapshot();
    if (state?.writable !== true) { shapeGeometry(); return; }
    if (container.clientWidth === 0 || container.clientHeight === 0) return;
    const geometry = fitGeometry({ terminal, fit, environment: state.environment });
    if (geometry.cols < 2 || geometry.rows < 1) return;
    if (geometry.changed) {
      try { terminal.resize(geometry.cols, geometry.rows); } catch { return; }
    }
    const info = state.info;
    if (info !== undefined && info.cols === geometry.cols && info.rows === geometry.rows) return;
    try { view.resize(geometry.cols, geometry.rows); } catch { /* model refuses invalid geometry */ }
  }

  const stateUnsubscribe = view.state.subscribe(() => {
    if (disposed) return;
    const state = stateSnapshot();
    const writable = state?.writable === true;
    if (terminal.options.disableStdin !== !writable) terminal.options.disableStdin = !writable;
    if (writable) scheduleFit();
    else shapeGeometry();
  });

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => scheduleFit())
    : undefined;
  try { resizeObserver?.observe(container); } catch { /* observe unsupported */ }
  const onWindowResize = () => scheduleFit();
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', onWindowResize);
  }

  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    const hit = resolveShortcut(event, isMac);
    if (hit === null) return true;
    const handled = onShortcut?.(hit) !== false;
    if (handled) event.preventDefault();
    return !handled;
  });

  let copyOnSelect = currentPrefs.copyOnSelect;
  const selectionDisposable = terminal.onSelectionChange(() => {
    if (disposed || !copyOnSelect) return;
    const text = terminal.getSelection();
    if (text.length > 0) void copySelection(text);
  });

  async function copySelection(text = terminal.getSelection()) {
    if (typeof text !== 'string' || text.length === 0) return false;
    try { return await copyText(text); } catch { return false; }
  }

  const searchResultsDisposable = search.onDidChangeResults?.((event) => {
    onSearchResults?.(event);
  });

  return {
    terminal,
    search,
    bridge,
    focus() { try { terminal.focus(); } catch { /* ignore */ } },
    fit() { scheduleFit(); },
    async copySelection(text) {
      if (typeof text === 'string') {
        try { return await copyText(text); } catch { return false; }
      }
      return copySelection();
    },
    selectAll() { terminal.selectAll(); },
    clearSelection() { terminal.clearSelection(); },
    paste(text) {
      if (typeof text !== 'string' || text.length === 0) return false;
      const writes = pasteWrites(text, {
        bracketed: terminal.modes?.bracketedPasteMode === true,
        maxBytes: PASTE_MAX_BYTES,
      });
      for (const chunk of writes) {
        try { view.write(chunk, true); } catch { return false; }
      }
      return true;
    },
    find(query, { caseSensitive = false, regex = false, backwards = false } = {}) {
      if (typeof query !== 'string' || query.length === 0) {
        search.clearDecorations();
        return false;
      }
      const options = { caseSensitive, regex };
      return backwards ? search.findPrevious(query, options) : search.findNext(query, options);
    },
    clearSearch() { try { search.clearDecorations(); } catch { /* ignore */ } },
    updatePrefs(next) {
      currentPrefs = normalizePrefs(next);
      terminal.options.cursorBlink = currentPrefs.cursorBlink;
      terminal.options.macOptionIsMeta = currentPrefs.macOptionIsMeta;
      if (terminal.options.scrollback !== currentPrefs.scrollback) {
        terminal.options.scrollback = currentPrefs.scrollback;
      }
      copyOnSelect = currentPrefs.copyOnSelect;
      applyFontOptions(terminal, lastThemeSnapshot, currentPrefs);
      scheduleFit();
    },
    applyTheme(nextSnapshot, nextCssVar) {
      lastThemeSnapshot = nextSnapshot;
      terminal.options.theme = buildTerminalTheme(nextCssVar);
      applyFontOptions(terminal, nextSnapshot, currentPrefs);
      scheduleFit();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try { oscDisposable?.dispose?.(); } catch { /* ignore */ }
      try { bridge.dispose(); } catch { /* ignore */ }
      try { ime.dispose(); } catch { /* ignore */ }
      try { input.dispose(); } catch { /* ignore */ }
      try { stateUnsubscribe?.(); } catch { /* ignore */ }
      try { selectionDisposable?.dispose?.(); } catch { /* ignore */ }
      try { searchResultsDisposable?.dispose?.(); } catch { /* ignore */ }
      try { resizeObserver?.disconnect?.(); } catch { /* ignore */ }
      if (typeof globalThis.removeEventListener === 'function') {
        globalThis.removeEventListener('resize', onWindowResize);
      }
      if (frame !== undefined) {
        try { globalThis.cancelAnimationFrame?.(frame); } catch { /* ignore */ }
        frame = undefined;
      }
      try { terminal.dispose(); } catch { /* ignore */ }
    },
  };
}

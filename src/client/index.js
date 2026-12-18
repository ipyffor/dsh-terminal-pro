/**
 * dsh-terminal-pro — browser half. Registers a "Terminal Pro" tab in
 * conversation.view backed by DSH's built-in terminal controller (Web API
 * Gateway, works web-to-desktop through ds-harness-remote).
 */
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import XTERM_CSS from '@xterm/xterm/css/xterm.css';
import STYLES from './styles.css';
import { DICTS, LOCALE_NS, makeT } from './locale.js';
import { createTerminalWorkspace } from './workspace.js';
import { createTerminalSurface } from './surface.js';
import { createPrefsStore } from './prefs.js';
import { copyText, readText } from './clipboard.js';
import { loadFontCatalog } from './fontCatalog.js';
import { CHAT_API_SERVICE, createChatApi } from './chatApi.js';

const E = React.createElement;
const STYLE_ID = 'dsh-terminal-pro-styles';
const PLUGIN_ID = 'dsh-terminal-pro';
const ORDER = 13;

const inject = ['slots', 'locale', 'theme', 'webTerminals', 'sidebarRight', 'sessions', 'conversation'];
const name = PLUGIN_ID;

function injectStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.setAttribute('data-plugin', PLUGIN_ID);
  style.textContent = `${XTERM_CSS}\n${STYLES}`;
  document.head.appendChild(style);
}

function readCssVar(cssName) {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(cssName);
  } catch {
    return '';
  }
}

const ISSUE_KEYS = {
  missingTerminal: 'view.issue.missing',
  inputFull: 'view.issue.inputFull',
  terminalLimit: 'view.issue.terminalLimit',
  attachmentEnded: 'view.issue.attachmentEnded',
  invalidOutput: 'view.issue.invalidOutput',
};

function issueText(issue, t) {
  if (typeof issue !== 'string') return t('view.issue.unknown');
  return t(ISSUE_KEYS[issue] ?? 'view.issue.unknown');
}

function statusText(tab, t) {
  if (tab === undefined) return '';
  if (tab.issue !== undefined) return issueText(tab.issue, t);
  if (tab.termState === 'exited') return t('view.status.exited', { code: String(tab.exitCode ?? '—') });
  if (tab.phase === 'idle' || tab.phase === 'loading' || tab.phase === 'creating' || tab.phase === 'connecting') {
    return t('view.status.connecting');
  }
  if (tab.phase === 'disconnected') return t('view.status.disconnected');
  if (tab.phase === 'closed') return t('view.status.closed');
  if (tab.phase === 'failed') return tab.error ?? t('view.issue.unknown');
  if (tab.phase === 'connected') {
    return t('view.status.connected', {
      shell: tab.title ?? t('view.shell'),
      cols: String(tab.cols ?? '—'),
      rows: String(tab.rows ?? '—'),
    });
  }
  return '';
}

function statusDot(tab) {
  if (tab === undefined) return '';
  if (tab.phase === 'failed' || tab.phase === 'closed' || tab.termState === 'exited' || tab.issue !== undefined) return 'closed';
  if (tab.phase === 'disconnected') return 'connecting';
  if (tab.phase === 'connected' && tab.writable) return 'connected';
  return 'connecting';
}

/** xterm surface mounted only for the active tab. */
function TerminalPane({ view, prefs, themeSnapshot, theme, ctx, t, onShortcutAction, onOpenSettings, onShellCommand, onSendToChat }) {
  const hostRef = useRef(null);
  const surfaceRef = useRef(null);
  const searchInputRef = useRef(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [result, setResult] = useState(undefined);
  const [menu, setMenu] = useState(undefined);
  const [renderer, setRenderer] = useState(undefined);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const themeRef = useRef(themeSnapshot);
  themeRef.current = themeSnapshot;
  const tRef = useRef(t);
  tRef.current = t;

  const runSearch = useCallback((nextQuery, opts = {}) => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    surface.find(nextQuery ?? query, {
      caseSensitive: opts.caseSensitive ?? caseSensitive,
      regex: opts.regex ?? regex,
      backwards: opts.backwards === true,
    });
  }, [query, caseSensitive, regex]);

  const handleShortcut = useCallback((hit) => {
    const surface = surfaceRef.current;
    if (surface === null) return false;
    const handled = onShortcutAction?.(hit, surface, {
      openSearch: () => { setSearchOpen(true); setTimeout(() => searchInputRef.current?.focus(), 0); },
      copySelection: () => { const text = surface.terminal.getSelection(); if (text.length > 0) void surface.copySelection(text); },
      pasteClipboard: async () => {
        const text = await readText();
        if (text.length > 0) surface.paste(text);
      },
      openSettings: onOpenSettings,
    });
    if (handled !== undefined) return handled;
    return false;
  }, [onShortcutAction, onOpenSettings]);

  const rendererKey = `${prefs.webgl ? '1' : '0'}:${prefs.ligatures ? '1' : '0'}:${prefs.images ? '1' : '0'}`;
  const onCreateRef = useRef(null);
  onCreateRef.current = handleShortcut;

  useEffect(() => {
    const host = hostRef.current;
    if (host === null || view === undefined) return undefined;
    let surface;
    try {
      surface = createTerminalSurface({
        view,
        container: host,
        prefs: prefsRef.current,
        themeSnapshot: themeRef.current,
        cssVar: readCssVar,
        t: tRef.current,
        onShortcut: (hit) => handleShortcutRef.current(hit),
        onLinkClick: undefined,
        onSearchResults: (event) => {
          setResult({
            index: event?.resultIndex,
            count: event?.resultCount,
          });
        },
        onRenderer: (next) => setRenderer(next),
        onShellCommand,
      });
    } catch (error) {
      setResult({ error: error instanceof Error ? error.message : String(error) });
      return undefined;
    }
    surfaceRef.current = surface;
    return () => {
      if (surfaceRef.current === surface) surfaceRef.current = null;
      surface.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, rendererKey]);

  const handleShortcutRef = useRef(handleShortcut);
  handleShortcutRef.current = handleShortcut;

  // Focus the active tab's terminal after mounting and whenever it becomes
  // writable, so switching tabs or waiting for the first connection can type
  // immediately without an extra click.
  useEffect(() => {
    const writableNow = () => view?.state.getSnapshot()?.writable === true;
    let wasWritable = writableNow();
    const focus = () => { if (writableNow()) surfaceRef.current?.focus(); };
    if (wasWritable) focus();
    const unsubscribe = view?.state.subscribe(() => {
      const next = writableNow();
      if (next && !wasWritable) focus();
      wasWritable = next;
    });
    return () => { try { unsubscribe?.(); } catch { /* ignore */ } };
  }, [view, rendererKey]);

  useEffect(() => {
    surfaceRef.current?.updatePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    surfaceRef.current?.applyTheme(themeSnapshot, readCssVar);
  }, [themeSnapshot]);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = setTimeout(() => searchInputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [searchOpen]);

  useEffect(() => {
    if (menu === undefined) return undefined;
    const close = () => setMenu(undefined);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const doCopy = useCallback(async () => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    const text = surface.terminal.getSelection();
    if (text.length > 0) await surface.copySelection(text);
  }, []);

  const doPaste = useCallback(async () => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    const text = await readText();
    if (text.length > 0) surface.paste(text);
  }, []);

  const menuItem = (key, label, onClick, disabled = false) => E('button', {
    key,
    className: 'dsh-tp__menuItem',
    type: 'button',
    disabled: disabled || undefined,
    onClick: (event) => { event.stopPropagation(); setMenu(undefined); onClick(); },
  }, label);

  const selectedText = menu === undefined ? '' : (surfaceRef.current?.terminal?.getSelection?.() ?? '');
  const sendSelection = (submit) => {
    if (selectedText.length === 0) return;
    onSendToChat?.(selectedText, submit);
  };

  return E('div', { className: 'dsh-tp__pane' },
    searchOpen && E('div', { className: 'dsh-tp__search', role: 'search' },
      E('input', {
        ref: searchInputRef,
        className: 'dsh-tp__input',
        type: 'text',
        value: query,
        placeholder: t('view.searchPlaceholder'),
        'aria-label': t('view.search'),
        onChange: (event) => {
          const next = event.target.value;
          setQuery(next);
          runSearch(next);
        },
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            runSearch(query, { backwards: event.shiftKey });
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setSearchOpen(false);
            surfaceRef.current?.clearSearch();
            surfaceRef.current?.focus();
          }
        },
      }),
      E('label', { className: 'dsh-tp__check' },
        E('input', { type: 'checkbox', checked: caseSensitive, onChange: (event) => {
          const next = event.target.checked; setCaseSensitive(next); runSearch(query, { caseSensitive: next });
        } }), 'Aa'),
      E('label', { className: 'dsh-tp__check' },
        E('input', { type: 'checkbox', checked: regex, onChange: (event) => {
          const next = event.target.checked; setRegex(next); runSearch(query, { regex: next });
        } }), '.*'),
      E('button', { className: 'dsh-tp__btn', type: 'button', title: t('view.prev'), onClick: () => runSearch(query, { backwards: true }) }, '↑'),
      E('button', { className: 'dsh-tp__btn', type: 'button', title: t('view.next'), onClick: () => runSearch(query) }, '↓'),
      result?.count !== undefined && E('span', { className: 'dsh-tp__check' },
        result.count === 0 ? t('view.noResults') : `${(result.index ?? 0) + 1}/${result.count}`),
      E('button', { className: 'dsh-tp__btn', type: 'button', title: t('view.closeSearch'), onClick: () => {
        setSearchOpen(false); surfaceRef.current?.clearSearch(); surfaceRef.current?.focus();
      } }, '×'),
    ),
    E('div', {
      className: 'dsh-tp__screen',
      ref: hostRef,
      onContextMenu: (event) => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ x: event.clientX - rect.left, y: event.clientY - rect.top });
      },
    }),
    menu !== undefined && E('div', {
      className: 'dsh-tp__menu',
      style: { left: menu.x, top: menu.y },
      onPointerDown: (event) => event.stopPropagation(),
    },
      menuItem('copy', t('view.copy'), () => { void doCopy(); }, selectedText.length === 0),
      menuItem('paste', t('view.paste'), () => { void doPaste(); }),
      menuItem('selectAll', t('view.selectAll'), () => surfaceRef.current?.selectAll()),
      menuItem('sendToChat', t('view.sendToChat'), () => sendSelection(false), selectedText.length === 0),
      menuItem('sendToChatSubmit', t('view.sendToChatSubmit'), () => sendSelection(true), selectedText.length === 0),
      menuItem('search', t('view.search'), () => { setSearchOpen(true); setTimeout(() => searchInputRef.current?.focus(), 0); }),
      menuItem('settings', t('view.settings'), () => onOpenSettings?.()),
    ),
    renderer === 'dom' && prefs.webgl && E('div', {
      className: 'dsh-tp__error', role: 'status',
    }, 'WebGL unavailable — using DOM renderer'),
  );
}

function SettingsPanel({ prefs, themeSnapshot, t, onChange, onReset, onClose }) {
  const row = (key, label, desc) => E('label', { className: 'dsh-tp__settingsRow', key },
    E('span', { className: 'dsh-tp__settingsLabel' },
      E('span', null, t(label)),
      desc !== undefined && E('span', { className: 'dsh-tp__settingsDesc' }, t(desc))),
    E('input', {
      type: 'checkbox',
      checked: prefs[key] === true,
      onChange: (event) => onChange({ [key]: event.target.checked }),
    }),
  );
  const dshFontFamily = typeof themeSnapshot?.fontFamilies?.terminal === 'string'
    ? themeSnapshot.fontFamilies.terminal : '';
  const rawDshFontSize = themeSnapshot?.fontSizes?.terminal;
  const dshFontSize = typeof rawDshFontSize === 'number' && Number.isFinite(rawDshFontSize)
    ? Math.max(10, Math.min(20, rawDshFontSize)) : 13;
  const followFont = prefs.fontFamily === null;
  const followSize = prefs.fontSize === null;
  const [fontCatalog, setFontCatalog] = useState({
    system: [], plugin: [], systemSupported: true, loading: true,
  });
  const [fontCatalogGeneration, setFontCatalogGeneration] = useState(0);
  useEffect(() => {
    let alive = true;
    setFontCatalog((current) => ({ ...current, loading: true }));
    loadFontCatalog().then((result) => {
      if (alive) setFontCatalog({ ...result, loading: false });
    }).catch((error) => {
      if (alive) {
        setFontCatalog({
          system: [],
          plugin: [],
          systemSupported: true,
          loading: false,
          systemError: error instanceof Error ? error.message : String(error),
        });
      }
    });
    return () => { alive = false; };
  }, [fontCatalogGeneration]);
  const setFollowFont = (enabled) => onChange({
    fontFamily: enabled ? null : (prefs.fontFamily ?? dshFontFamily ?? ''),
  });
  const setFollowSize = (enabled) => onChange({
    fontSize: enabled ? null : (prefs.fontSize ?? dshFontSize),
  });
  const systemFonts = fontCatalog.system;
  const systemKeys = new Set(systemFonts.map((family) => family.toLowerCase()));
  const pluginFonts = fontCatalog.plugin.filter((family) => !systemKeys.has(family.toLowerCase()));
  const selectedFont = prefs.fontFamily ?? dshFontFamily;
  const knownFontKeys = new Set([
    ...systemFonts.map((family) => family.toLowerCase()),
    ...pluginFonts.map((family) => family.toLowerCase()),
  ]);
  const extraFont = selectedFont.length > 0 && !knownFontKeys.has(selectedFont.toLowerCase())
    ? selectedFont : undefined;
  const fontStatusKey = !fontCatalog.loading && !fontCatalog.systemSupported
    ? 'settings.fontFamilyUnsupported'
    : (!fontCatalog.loading && fontCatalog.systemError !== undefined
      ? 'settings.fontFamilyLoadFailed' : undefined);
  return E('div', { className: 'dsh-tp__settings', onPointerDown: (event) => event.stopPropagation() },
    E('div', { className: 'dsh-tp__settingsRow' },
      E('strong', null, t('settings.title')),
      E('button', { className: 'dsh-tp__btn', type: 'button', onClick: onClose, title: t('settings.close') }, '×')),
    E('div', { className: 'dsh-tp__settingsRow' },
      E('span', { className: 'dsh-tp__settingsLabel' },
        E('span', null, t('settings.fontFamily')),
        E('span', { className: 'dsh-tp__settingsDesc' }, t('settings.fontFamilyDesc')),
        fontStatusKey !== undefined && E('span', { className: 'dsh-tp__settingsDesc' }, t(fontStatusKey))),
      E('div', { className: 'dsh-tp__settingsControl', style: { flexDirection: 'column', alignItems: 'flex-end', gap: 4 } },
        E('label', { className: 'dsh-tp__check' },
          E('input', {
            type: 'checkbox',
            checked: followFont,
            onChange: (event) => setFollowFont(event.target.checked),
          }),
          t('settings.followDsh')),
        E('div', { className: 'dsh-tp__settingsControl' },
          E('select', {
            className: 'dsh-tp__select dsh-tp__fontSelect',
            value: selectedFont,
            disabled: followFont,
            'aria-label': t('settings.fontFamily'),
            onChange: (event) => onChange({ fontFamily: event.target.value }),
          },
            E('option', { value: '' }, t('settings.fontFamilyDefault')),
            extraFont !== undefined && E('option', { value: extraFont }, extraFont),
            systemFonts.length > 0 && E('optgroup', { label: t('settings.fontFamilySystem') },
              ...systemFonts.map((family) => E('option', {
                key: `sys:${family}`, value: family,
              }, family))),
            pluginFonts.length > 0 && E('optgroup', { label: t('settings.fontFamilyPlugin') },
              ...pluginFonts.map((family) => E('option', {
                key: `plugin:${family}`, value: family,
              }, family)))),
          E('button', {
            className: 'dsh-tp__btn dsh-tp__btnSmall',
            type: 'button',
            disabled: fontCatalog.loading,
            title: t('settings.fontFamilyRefresh'),
            'aria-label': t('settings.fontFamilyRefresh'),
            onClick: () => setFontCatalogGeneration((generation) => generation + 1),
          }, fontCatalog.loading ? '…' : '↻')))),
    E('div', { className: 'dsh-tp__settingsRow' },
      E('span', { className: 'dsh-tp__settingsLabel' },
        E('span', null, t('settings.fontSize')),
        E('span', { className: 'dsh-tp__settingsDesc' }, t('settings.fontSizeDesc'))),
      E('div', { className: 'dsh-tp__settingsControl' },
        E('label', { className: 'dsh-tp__check' },
          E('input', {
            type: 'checkbox',
            checked: followSize,
            onChange: (event) => setFollowSize(event.target.checked),
          }),
          t('settings.followDsh')),
        E('input', {
          className: 'dsh-tp__input dsh-tp__inputNumber',
          type: 'number',
          min: 8,
          max: 32,
          step: 1,
          value: prefs.fontSize ?? dshFontSize,
          disabled: followSize,
          'aria-label': t('settings.fontSize'),
          onChange: (event) => {
            if (event.target.value === '') return;
            const value = Number(event.target.value);
            if (Number.isFinite(value)) onChange({ fontSize: value });
          },
        }))),
    row('webgl', 'settings.webgl', 'settings.webglDesc'),
    row('ligatures', 'settings.ligatures', 'settings.ligaturesDesc'),
    row('images', 'settings.images', 'settings.imagesDesc'),
    row('cursorBlink', 'settings.cursorBlink'),
    row('copyOnSelect', 'settings.copyOnSelect'),
    row('macOptionIsMeta', 'settings.macOptionIsMeta'),
    row('shellCommand', 'settings.shellCommand', 'settings.shellCommandDesc'),
    E('label', { className: 'dsh-tp__settingsRow' },
      E('span', { className: 'dsh-tp__settingsLabel' }, E('span', null, t('settings.scrollback'))),
      E('input', {
        className: 'dsh-tp__input',
        type: 'number',
        min: 100,
        max: 200000,
        value: prefs.scrollback,
        onChange: (event) => onChange({ scrollback: Number(event.target.value) }),
        style: { width: 90 },
      })),
    E('div', { className: 'dsh-tp__settingsRow' },
      E('button', { className: 'dsh-tp__btn', type: 'button', onClick: onReset }, t('settings.reset')),
      E('button', { className: 'dsh-tp__btn', type: 'button', onClick: onClose }, t('settings.close'))),
  );
}

function apply(ctx) {
  injectStyles();
  const slots = ctx.get('slots');
  const locale = ctx.get('locale');
  const theme = ctx.get('theme');
  const webTerminals = ctx.get('webTerminals');
  const sidebarRight = ctx.get('sidebarRight');
  const chatApi = createChatApi({
    getSessions: () => ctx.get('sessions'),
    getConversation: () => ctx.get('conversation'),
  });
  ctx.provide(CHAT_API_SERVICE, chatApi);
  const prefsStore = createPrefsStore(globalThis.localStorage);
  const workspaces = new Map();

  if (locale !== undefined && typeof locale.register === 'function') {
    ctx.effect(() => locale.register(LOCALE_NS, DICTS), 'dsh-terminal-pro: locale');
  }

  const getTag = () => {
    try {
      const snapshot = locale?.getSnapshot?.();
      if (typeof snapshot?.active === 'string' && snapshot.active.length > 0) return snapshot.active;
    } catch { /* ignore */ }
    try { return globalThis.navigator?.language || 'en'; } catch { return 'en'; }
  };
  const t = makeT(getTag);

  if (slots === undefined || typeof slots.inject !== 'function') return;

  const getWorkspace = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
    let existing = workspaces.get(sessionId);
    if (existing?.isDisposed?.() === true) {
      workspaces.delete(sessionId);
      existing = undefined;
    }
    if (existing !== undefined) return existing;
    const workspace = createTerminalWorkspace({
      webTerminals: () => ctx.get('webTerminals'),
      sidebarRight: () => ctx.get('sidebarRight'),
      sessionId,
      storage: globalThis.localStorage,
      onError: () => { /* errors are surfaced through the workspace snapshot */ },
      prefs: () => prefsStore.get(),
    });
    workspaces.set(sessionId, workspace);
    return workspace;
  };

  ctx.effect(() => () => {
    for (const workspace of workspaces.values()) {
      try { workspace.dispose(); } catch { /* ignore */ }
    }
    workspaces.clear();
  }, 'dsh-terminal-pro: workspace teardown');

  function TerminalView(props) {
    const sessionId = typeof props?.sessionId === 'string' && props.sessionId.length > 0
      ? props.sessionId : undefined;
    const workspace = getWorkspace(sessionId);
    const [prefs, setPrefs] = useState(() => prefsStore.get());
    const [themeSnapshot, setThemeSnapshot] = useState(() => {
      try { return theme?.getTheme?.() ?? {}; } catch { return {}; }
    });
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [error, setError] = useState(undefined);

    useEffect(() => {
      if (workspace === undefined) return;
      try { workspace.start(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
      return undefined;
    }, [workspace]);

    useEffect(() => {
      let unsubscribe;
      try { unsubscribe = ctx.on('theme/change', (snapshot) => setThemeSnapshot(snapshot)); } catch { /* ignore */ }
      return typeof unsubscribe === 'function' ? unsubscribe : undefined;
    }, []);

    const subscribe = useCallback((listener) => (workspace === undefined ? () => {} : workspace.subscribe(listener)), [workspace]);
    const getSnapshot = useCallback(() => (workspace === undefined ? EMPTY : workspace.getSnapshot()), [workspace]);
    const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    // A tab list can survive while its active view is momentarily missing
    // (service replacement, reconnect, or a failed first attach). Re-ensure it
    // instead of leaving the user on the "no terminals" placeholder.
    useEffect(() => {
      if (workspace === undefined) return;
      const current = workspace.getSnapshot();
      if (current.activeId !== undefined && workspace.viewFor(current.activeId) === undefined) {
        try { workspace.ensureActive(); } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    }, [workspace, snapshot.activeId, snapshot.tabs.length]);

    if (workspace === undefined) {
      return E('div', { className: 'dsh-tp' }, E('div', { className: 'dsh-tp__empty' }, t('view.status.nosession')));
    }

    const tabs = snapshot.tabs;
    const activeId = snapshot.activeId;
    const activeTab = tabs.find((tab) => tab.id === activeId);
    const activeView = activeId !== undefined ? workspace.viewFor(activeId) : undefined;
    const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

    const shortcutAction = (hit, surface, helpers) => {
      switch (hit.action) {
        case 'search': helpers.openSearch(); return true;
        case 'copy': helpers.copySelection(); return true;
        case 'paste': void helpers.pasteClipboard(); return true;
        case 'newTab': workspace.createTab(); return true;
        case 'closeTab': if (activeId !== undefined) workspace.closeTab(activeId); return true;
        case 'nextTab': workspace.cycleTab(1); return true;
        case 'prevTab': workspace.cycleTab(-1); return true;
        case 'switchTab': {
          const target = tabs[hit.index];
          if (target !== undefined) workspace.activateTab(target.id);
          return true;
        }
        default: return false;
      }
    };

    const activeState = activeTab;
    const overlay = (() => {
      if (activeTab === undefined) return undefined;
      if (activeTab.issue === 'missingTerminal') return { text: issueText(activeTab.issue, t), actions: ['new'] };
      if (activeTab.issue !== undefined) return { text: issueText(activeTab.issue, t), actions: ['reconnect', 'retry', 'new'] };
      if (activeTab.termState === 'exited' || activeTab.termState === 'failed') {
        return { text: statusText(activeTab, t), actions: ['new'] };
      }
      if (activeTab.phase === 'disconnected') return { text: t('view.status.disconnected'), actions: ['reconnect'] };
      if (activeTab.phase === 'failed') return { text: activeTab.error ?? t('view.issue.unknown'), actions: ['retry', 'new'] };
      if (activeTab.phase === 'closed') return { text: t('view.status.closed'), actions: ['new'] };
      return undefined;
    })();

    const updatePrefs = (patch) => {
      const next = prefsStore.set(patch);
      setPrefs(next);
      if (Object.prototype.hasOwnProperty.call(patch, 'shellCommand')) {
        try { workspace.injectPending(); } catch { /* ignore */ }
      }
    };

    return E('div', { className: 'dsh-tp' },
      E('div', { className: 'dsh-tp__top' },
        E('div', { className: 'dsh-tp__tabs', role: 'tablist', 'aria-label': t('view.tabsLabel') },
          ...tabs.map((tab) => E('div', {
            key: tab.id,
            className: 'dsh-tp__tab',
            role: 'tab',
            'aria-selected': tab.id === activeId,
            'data-active': tab.id === activeId ? 'true' : undefined,
            title: tab.title ?? t('view.newTerminal'),
            onClick: () => workspace.activateTab(tab.id),
            onDoubleClick: () => {
              const next = globalThis.prompt?.(t('view.renamePrompt'), tab.title ?? '');
              if (typeof next === 'string' && next.trim().length > 0) void workspace.renameTab(tab.id, next);
            },
          },
            E('span', { className: 'dsh-tp__tabTitle' }, tab.title ?? t('view.newTerminal')),
            E('button', {
              className: 'dsh-tp__tabClose',
              type: 'button',
              title: t('view.close'),
              'aria-label': t('view.close'),
              onClick: (event) => { event.stopPropagation(); workspace.closeTab(tab.id); },
            }, '×'))),
        ),
        E('button', { className: 'dsh-tp__btn', type: 'button', onClick: () => workspace.createTab(), title: t('view.new') }, '+'),
        snapshot.shells.length > 0 && E('select', {
          className: 'dsh-tp__select',
          'aria-label': t('view.shell'),
          value: snapshot.selectedShell ?? '',
          onChange: (event) => workspace.selectShell(event.target.value),
        }, ...snapshot.shells.map((shell) => E('option', {
          key: shell.path,
          value: shell.path,
        }, shell.name ?? shell.path))),
        snapshot.roster.length > 0 && E('select', {
          className: 'dsh-tp__select',
          'aria-label': t('view.agent'),
          value: '',
          onChange: (event) => {
            const id = event.target.value;
            event.target.value = '';
            if (id.length > 0) workspace.openTerminal(id);
          },
        },
          E('option', { value: '' }, `${t('view.agent')}…`),
          ...snapshot.roster.map((item) => E('option', { key: item.id, value: item.id ?? '' },
            `${item.origin ?? ''} ${item.title ?? item.id ?? ''}`.trim()))),
        E('button', { className: 'dsh-tp__btn', type: 'button', onClick: () => setSettingsOpen((open) => !open), title: t('view.settings') }, t('view.settings')),
      ),
      activeTab !== undefined && E('div', { className: 'dsh-tp__bar' },
        E('span', { className: 'dsh-tp__dot', 'data-state': statusDot(activeTab) }),
        E('span', { className: 'dsh-tp__status', title: statusText(activeTab, t) }, statusText(activeTab, t)),
        activeTab.phase === 'connected' && activeTab.termState === 'running' && !activeTab.writable
          && E('span', { className: 'dsh-tp__check' }, t('view.status.readonly')),
        activeTab.phase === 'connected' && activeTab.origin === 'agent' && activeTab.control === 'user'
          && activeTab.agentReleased !== true
          && E('button', { className: 'dsh-tp__btn', type: 'button', onClick: () => activeView?.handBack?.(true) }, t('view.handBack')),
      ),
      (error !== undefined || snapshot.error !== undefined) && E('div', { className: 'dsh-tp__error', role: 'alert' },
        error ?? snapshot.error),
      settingsOpen && E(SettingsPanel, {
        prefs,
        themeSnapshot,
        t,
        onChange: updatePrefs,
        onReset: () => setPrefs(prefsStore.reset()),
        onClose: () => setSettingsOpen(false),
      }),
      tabs.length === 0
        ? E('div', { className: 'dsh-tp__empty' }, t('view.empty'))
        : E('div', { className: 'dsh-tp__body' },
          (activeTab === undefined || activeView === undefined
            ? E('div', { className: 'dsh-tp__empty' }, t('view.loading'))
            : E(TerminalPane, {
              key: activeTab.id,
              view: activeView,
              prefs,
              themeSnapshot,
              theme,
              ctx,
              t,
              onShortcutAction: shortcutAction,
              onOpenSettings: () => setSettingsOpen(true),
              onShellCommand: (payload) => {
                const expected = workspace.shellCommandToken(activeId);
                if (expected === undefined || payload.token !== expected) return;
                const text = payload.text.trim();
                if (text.length === 0) return;
                try {
                  chatApi.sendToInput(sessionId, text, { submit: payload.submit });
                } catch { /* service unavailable */ }
              },
              onSendToChat: (text, submit) => {
                if (typeof sessionId !== 'string' || sessionId.length === 0) return;
                try {
                  chatApi.sendToInput(sessionId, text, { submit: submit === true });
                } catch { /* service unavailable */ }
              },
            })),
          overlay !== undefined && E('div', { className: 'dsh-tp__overlay' },
            E('div', null, overlay.text),
            E('div', { style: { display: 'flex', gap: 8 } },
              ...overlay.actions.map((action) => {
                if (action === 'reconnect') return E('button', { key: action, className: 'dsh-tp__btn', type: 'button', onClick: () => workspace.reconnectTab(activeId) }, t('view.reconnect'));
                if (action === 'retry') return E('button', { key: action, className: 'dsh-tp__btn', type: 'button', onClick: () => { void workspace.retryTab(activeId); } }, t('view.retry'));
                return E('button', {
                  key: action,
                  className: 'dsh-tp__btn',
                  type: 'button',
                  onClick: () => {
                    if (activeTab?.issue === 'missingTerminal' && typeof workspace.recreateTab === 'function') workspace.recreateTab(activeId);
                    else workspace.createTab();
                  },
                }, t('view.newTerminal'));
              })),
          ),
        ),
    );
  }

  const dispose = slots.inject('conversation.view', () => slots.register({
    name: 'conversation.view',
    id: PLUGIN_ID,
    order: ORDER,
    label: () => t('view.tab'),
    locale: LOCALE_NS,
  }, TerminalView));
  ctx.effect(() => () => { try { dispose?.(); } catch { /* ignore */ } }, 'dsh-terminal-pro: slot');
}

const EMPTY = Object.freeze({
  tabs: [], activeId: undefined, shells: [], selectedShell: undefined, roster: [], error: undefined,
});

export { apply, inject, name };

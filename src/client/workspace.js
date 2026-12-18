/**
 * Terminal tab workspace: owns the tab list, the lazily-created TerminalView
 * per opened tab, retention registration (merged with the sidebar), and the
 * small amount of React-facing state. It exposes only coarse state (tab
 * metadata, phase, issue) so output frames never cause a React render.
 */
import {
  MAX_TABS, addTab, loadTabs, newTabId, nextTabId, removeTab, saveTabs, setActiveTab, updateTab,
} from './tabs.js';
import { createRetentionCoordinator } from './retention.js';
import { buildSourceLine, randomToken, scriptFor } from './shellCommand.js';

const PLUGIN_ID = 'dsh-terminal-pro';

export function createTerminalWorkspace({
  webTerminals,
  sidebarRight,
  sessionId,
  storage = globalThis.localStorage,
  onError,
  prefs = {},
}) {
  // Services are resolved on demand so a reconnect/service replacement is picked
  // up without recreating the workspace.
  const service = () => (typeof webTerminals === 'function' ? webTerminals() : webTerminals);
  const sidebar = () => (typeof sidebarRight === 'function' ? sidebarRight() : sidebarRight);
  const getPrefs = () => (typeof prefs === 'function' ? prefs() : prefs) ?? {};
  let tabsState = { tabs: [], activeId: undefined };
  let shellsState = { shells: [], selectedShell: undefined };
  let rosterState = [];
  let rosterKey = '';
  let rosterUnsubscribe;
  let lastError;
  let started = false;
  let disposed = false;
  let retryTimer;
  let shellsController;
  const entries = new Map();
  const externalTabs = new Set();
  const listeners = new Set();

  let snapshot = {
    tabs: [], activeId: undefined, shells: [], selectedShell: undefined, roster: [], error: undefined,
  };

  const report = (error) => {
    lastError = error instanceof Error ? error.message : String(error);
    try { onError?.(error); } catch { /* reporting must not break the workspace */ }
  };

  // dsh-send: per-tab token registry.  Tokens are generated lazily so restored
  // tabs that never get activated do not consume entropy.
  const tabTokens = new Map();
  const tokenFor = (tabId) => {
    let token = tabTokens.get(tabId);
    if (token === undefined) {
      token = randomToken();
      tabTokens.set(tabId, token);
    }
    return token;
  };

  /** Whether this tab should receive the dsh-send injection. */
  const shouldInject = (tabId) => {
    const entry = entries.get(tabId);
    if (entry === undefined || entry.injectable !== true) return false;
    return getPrefs().shellCommand === true;
  };

  /** Type the source line into the terminal once connected. */
  const maybeInject = (tabId) => {
    const entry = entries.get(tabId);
    const tab = tabsState.tabs.find((item) => item.id === tabId);
    if (entry === undefined || tab === undefined) return;
    if (entry.injected === true) return;
    if (!shouldInject(tabId)) return;
    const state = entry.view.state.getSnapshot();
    if (state?.phase !== 'connected') return;
    if (state?.writable !== true) return;
    const shellPath = tab.shellPath ?? state?.info?.shell?.path;
    if (scriptFor(shellPath) === undefined) return;
    const line = buildSourceLine({
      shellPath,
      token: tokenFor(tabId),
      clear: entry.fresh === true,
    });
    if (line === undefined) return;
    try {
      entry.view.write(`${line}\n`, true);
      entry.injected = true;
    } catch { /* write failed; will retry on next state change */ }
  };

  const viewKey = (tabId) => `${PLUGIN_ID}:${tabId}`;
  const hasService = () => {
    const svc = service();
    return svc !== undefined && svc !== null && typeof svc.view === 'function';
  };

  const scheduleRetry = () => {
    if (retryTimer !== undefined || disposed || started) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (!disposed && !started) start();
    }, 1000);
    retryTimer?.unref?.();
  };

  const cancelRetry = () => {
    if (retryTimer === undefined) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
  };

  const retention = createRetentionCoordinator({
    webTerminals: service,
    sidebarRight: sidebar,
    ownTabs: () => (disposed ? [] : tabsState.tabs.map((tab) => ({
      sessionId, tabId: viewKey(tab.id), contentId: tab.id,
    }))),
    onError: report,
  });

  const buildSnapshot = () => {
    const tabs = tabsState.tabs.map((tab) => {
      const entry = entries.get(tab.id);
      const state = entry?.view.state.getSnapshot();
      return {
        ...tab,
        phase: state?.phase,
        termState: state?.info?.state,
        writable: state?.writable === true,
        issue: state?.issue,
        error: state?.error,
        origin: state?.info?.origin,
        control: state?.info?.control,
        agentReleased: state?.info?.agentReleased,
        exitCode: state?.info?.exitCode,
        cols: state?.info?.cols,
        rows: state?.info?.rows,
      };
    });
    return {
      tabs,
      activeId: tabsState.activeId,
      shells: shellsState.shells,
      selectedShell: shellsState.selectedShell,
      roster: rosterState,
      error: lastError,
    };
  };

  const emit = () => {
    snapshot = buildSnapshot();
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* a listener must not break other listeners */ }
    }
  };

  const persist = (next) => {
    tabsState = saveTabs(storage, sessionId, next);
  };

  // Coarse state changes (phase/metadata) are rare; render frames are not emitted.
  const syncTab = (tabId) => {
    const entry = entries.get(tabId);
    const tab = tabsState.tabs.find((item) => item.id === tabId);
    if (entry === undefined || tab === undefined) return;
    const state = entry.view.state.getSnapshot();
    // A restored tab may point at a Host terminal that no longer exists (for
    // example after the DSH Host restarted). Do not leave the pane stuck on the
    // missing-terminal overlay: replace the dead tab with a fresh shell.
    if (state.issue === 'missingTerminal' && entry.fresh !== true && entry.replacing !== true) {
      entry.replacing = true;
      const defer = typeof queueMicrotask === 'function' ? queueMicrotask : (fn) => setTimeout(fn, 0);
      defer(() => {
        if (!disposed && entries.get(tabId) === entry) replaceTab(tabId);
      });
      return;
    }

    const viewTitle = state.title ?? state.info?.title;
    const title = typeof viewTitle === 'string' ? viewTitle.trim() : '';
    const coarseKey = [
      entry.view.id ?? '', state.phase ?? '', state.writable === true ? '1' : '0',
      state.issue ?? '', state.error ?? '', title,
      state.info?.origin ?? '', state.info?.control ?? '', state.info?.state ?? '',
      state.info?.exitCode ?? '', state.info?.agentReleased === true ? '1' : '0',
    ].join('\u0001');
    if (coarseKey === entry.coarseKey) return;
    entry.coarseKey = coarseKey;

    let next = tabsState;
    let changed = false;
    const id = entry.view.id;
    if (typeof id === 'string' && id.length > 0 && tab.terminalId !== id) {
      const result = updateTab(next, tabId, { terminalId: id });
      next = result.state; changed = changed || result.changed;
    }
    if (title.length > 0 && tab.title !== title) {
      const result = updateTab(next, tabId, { title });
      next = result.state; changed = changed || result.changed;
    }
    if (changed) persist(next);
    emit();
  };

  const ensureEntry = (tab) => {
    const existing = entries.get(tab.id);
    if (existing !== undefined) return existing;
    const svc = service();
    if (svc === undefined || svc === null || typeof svc.view !== 'function') {
      report(new Error('webTerminals service is unavailable'));
      scheduleRetry();
      return undefined;
    }
    let view;
    try {
      view = svc.view(sessionId, viewKey(tab.id), tab.id, tab.terminalId, tab.shellPath);
    } catch (error) {
      report(error);
      emit();
      return undefined;
    }
    const entry = {
      view, key: viewKey(tab.id), unsubscribe: undefined, coarseKey: undefined, detach: undefined,
      injected: false, injectable: !externalTabs.has(tab.id), fresh: tab.terminalId === undefined,
    };
    entries.set(tab.id, entry);
    try { retention.sync(); } catch { /* ignore */ }
    entry.unsubscribe = view.state.subscribe(() => {
      if (!disposed) {
        syncTab(tab.id);
        maybeInject(tab.id);
      }
    });
    syncMounted();
    syncTab(tab.id);
    maybeInject(tab.id);
    return entry;
  };

  // Exactly the active tab is attached to a browser stream. Inactive tabs keep
  // their model and window hold, but detach so no output waits unacknowledged.
  const syncMounted = () => {
    if (disposed) return;
    for (const [tabId, entry] of entries) {
      if (tabId === tabsState.activeId) {
        if (entry.detach === undefined && typeof entry.view.mount === 'function') {
          try { entry.detach = entry.view.mount(); } catch (error) { report(error); }
        }
      } else if (entry.detach !== undefined) {
        const detach = entry.detach;
        entry.detach = undefined;
        try { detach(); } catch { /* ignore */ }
      }
    }
  };

  const syncRoster = (terminals) => {
    if (disposed) return;
    const list = Array.isArray(terminals) ? terminals : [];
    const key = list.map((info) => [
      info?.id ?? '', info?.title ?? '', info?.origin ?? '', info?.state ?? '',
      info?.control ?? '', info?.exitCode ?? '', info?.cols ?? '', info?.rows ?? '',
    ].join('\u0002')).join('\u0001');
    if (key === rosterKey) return;
    rosterKey = key;
    rosterState = list.map((info) => ({
      id: info?.id, title: info?.title, origin: info?.origin, state: info?.state,
      control: info?.control, exitCode: info?.exitCode, cols: info?.cols, rows: info?.rows,
    }));
    emit();
  };

  const start = () => {
    if (started || disposed) return;
    // Load persisted tabs first, even while the terminal service is unavailable,
    // so a reconnect never turns a known tab list into the empty state.
    tabsState = loadTabs(storage, sessionId);
    if (tabsState.tabs.length === 0) {
      const result = addTab(tabsState, { id: newTabId() });
      if (result.added) tabsState = result.state;
    }
    persist(tabsState);
    const svc = service();
    if (svc === undefined || svc === null || typeof svc.view !== 'function') {
      report(new Error('webTerminals service is unavailable'));
      emit();
      scheduleRetry();
      return;
    }
    started = true;
    cancelRetry();
    retention.attach();
    if (typeof svc.watch === 'function') {
      try { rosterUnsubscribe = svc.watch(sessionId, syncRoster); } catch (error) { report(error); }
    }
    // Bind/attach only the active tab initially; other tabs recover lazily when activated.
    const active = tabsState.tabs.find((tab) => tab.id === tabsState.activeId);
    if (active !== undefined) ensureEntry(active);
    emit();
    if (typeof svc.launchShells === 'function') void loadShells();
  };

  const loadShells = async () => {
    const svc = service();
    if (disposed || svc === undefined || svc === null || typeof svc.launchShells !== 'function') return;
    try { shellsController?.abort(); } catch { /* ignore */ }
    const controller = new AbortController();
    shellsController = controller;
    try {
      const result = await svc.launchShells(sessionId, controller.signal);
      if (disposed || controller.signal.aborted) return;
      shellsState = {
        shells: Array.isArray(result?.shells) ? result.shells : [],
        selectedShell: typeof result?.selectedShell === 'string' ? result.selectedShell : undefined,
      };
      emit();
    } catch (error) {
      if (!controller.signal.aborted) report(error);
    } finally {
      if (shellsController === controller) shellsController = undefined;
    }
  };

  const selectShell = (path) => {
    if (typeof path !== 'string' || path.length === 0) return;
    try { service()?.selectShell?.(path); } catch { /* ignore */ }
    shellsState = { ...shellsState, selectedShell: path };
    emit();
  };

  const createTab = (shellPath) => {
    if (disposed || !started) return undefined;
    if (!hasService()) { report(new Error('webTerminals service is unavailable')); emit(); return undefined; }
    if (tabsState.tabs.length >= MAX_TABS) {
      report(new Error(`at most ${MAX_TABS} tabs`));
      emit();
      return undefined;
    }
    const tab = { id: newTabId() };
    const path = shellPath ?? shellsState.selectedShell;
    if (typeof path === 'string' && path.length > 0) tab.shellPath = path;
    const result = addTab(tabsState, tab);
    if (!result.added) return undefined;
    persist(result.state);
    ensureEntry(result.state.tabs.find((item) => item.id === tab.id));
    syncMounted();
    emit();
    return tab.id;
  };

  /** Open an existing Host terminal (for example an Agent terminal) in a Pro tab. */
  const openTerminal = (terminalId) => {
    if (disposed || !started || typeof terminalId !== 'string' || terminalId.length === 0) return undefined;
    if (!hasService()) { report(new Error('webTerminals service is unavailable')); emit(); return undefined; }
    if (tabsState.tabs.some((tab) => tab.terminalId === terminalId)) {
      report(new Error('that terminal is already open in a tab'));
      emit();
      return undefined;
    }
    try {
      if (service()?.isRepresented?.(sessionId, terminalId) === true) {
        report(new Error('that terminal is already open in this window'));
        emit();
        return undefined;
      }
    } catch (error) { report(error); }
    if (tabsState.tabs.length >= MAX_TABS) {
      report(new Error(`at most ${MAX_TABS} tabs`));
      emit();
      return undefined;
    }
    const tab = { id: newTabId(), terminalId };
    externalTabs.add(tab.id);
    const result = addTab(tabsState, tab);
    if (!result.added) return undefined;
    persist(result.state);
    ensureEntry(result.state.tabs.find((item) => item.id === tab.id));
    syncMounted();
    emit();
    return tab.id;
  };

  /** Replace a tab in place with a fresh terminal (used when its Host terminal is gone). */
  const replaceTab = (tabId) => {
    if (disposed || !started) return undefined;
    const index = tabsState.tabs.findIndex((item) => item.id === tabId);
    if (index < 0) return undefined;
    const oldTab = tabsState.tabs[index];
    const oldEntry = entries.get(tabId);
    tabTokens.delete(tabId);
    externalTabs.delete(tabId);
    entries.delete(tabId);
    if (oldEntry !== undefined) {
      try { oldEntry.unsubscribe?.(); } catch { /* ignore */ }
      try { oldEntry.detach?.(); } catch { /* ignore */ }
      try { void oldEntry.view.dispose?.()?.catch?.(() => {}); } catch { /* ignore */ }
    }
    const replacement = { id: newTabId() };
    if (oldTab.shellPath !== undefined) replacement.shellPath = oldTab.shellPath;
    if (oldTab.title !== undefined) replacement.title = oldTab.title;
    const nextTabs = tabsState.tabs.map((item) => (item.id === tabId ? replacement : item));
    tabsState = saveTabs(storage, sessionId, {
      tabs: nextTabs,
      activeId: tabsState.activeId === tabId ? replacement.id : tabsState.activeId,
    });
    const tab = tabsState.tabs.find((item) => item.id === replacement.id);
    if (tab !== undefined) ensureEntry(tab);
    retention.sync();
    syncMounted();
    emit();
    return replacement.id;
  };

  const closeTab = (tabId) => {
    if (disposed) return;
    const tab = tabsState.tabs.find((item) => item.id === tabId);
    const entry = entries.get(tabId);
    if (entry !== undefined) {
      tabTokens.delete(tabId);
      externalTabs.delete(tabId);
      entries.delete(tabId);
      try { entry.unsubscribe?.(); } catch { /* ignore */ }
      try {
        service()?.close?.(sessionId, entry.key, tabId, entry.view.id ?? tab?.terminalId);
      } catch (error) {
        report(error);
      }
      try { void entry.view.dispose?.()?.catch?.(() => {}); } catch { /* ignore */ }
    } else {
      try { service()?.close?.(sessionId, viewKey(tabId), tabId, tab?.terminalId); } catch { /* ignore */ }
    }
    const result = removeTab(tabsState, tabId);
    if (result.removed) {
      persist(result.state);
      retention.sync();
      syncMounted();
      emit();
    }
  };

  const activateTab = (tabId) => {
    if (disposed) return;
    const result = setActiveTab(tabsState, tabId);
    if (!result.changed) return;
    persist(result.state);
    const tab = tabsState.tabs.find((item) => item.id === tabId);
    if (tab !== undefined) ensureEntry(tab);
    syncMounted();
    emit();
  };

  const cycleTab = (step = 1) => {
    if (disposed || tabsState.tabs.length === 0) return;
    const id = nextTabId(tabsState.tabs, tabsState.activeId, step);
    if (id !== undefined) activateTab(id);
  };

  const renameTab = async (tabId, title) => {
    const entry = entries.get(tabId);
    const trimmed = String(title ?? '').trim();
    if (trimmed.length === 0) return;
    if (entry !== undefined) {
      try { await entry.view.rename(trimmed); } catch (error) { report(error); }
      return;
    }
    const result = updateTab(tabsState, tabId, { title: trimmed });
    if (result.changed) { persist(result.state); emit(); }
  };

  const retryTab = async (tabId) => {
    const entry = entries.get(tabId);
    if (entry === undefined) return;
    try { await entry.view.refresh(); } catch (error) { report(error); }
  };

  const reconnectTab = (tabId) => {
    const entry = entries.get(tabId);
    if (entry === undefined) return;
    try { entry.view.connect(); } catch (error) { report(error); }
  };

  /** Re-evaluate pending dsh-send injections, e.g. after the setting is toggled on. */
  const injectPending = () => {
    if (disposed || !started) return;
    for (const tabId of entries.keys()) maybeInject(tabId);
  };

  /** Ensure the active tab has a live view (used after a reconnect or lost entry). */
  const ensureActive = () => {
    if (disposed) return;
    if (!started) { start(); return; }
    const svc = service();
    if (svc === undefined || svc === null || typeof svc.view !== 'function') {
      report(new Error('webTerminals service is unavailable'));
      emit();
      scheduleRetry();
      return;
    }
    const tab = tabsState.tabs.find((item) => item.id === tabsState.activeId);
    if (tab === undefined) return;
    ensureEntry(tab);
    syncMounted();
    emit();
  };

  const isDisposed = () => disposed;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelRetry();
    try { rosterUnsubscribe?.(); } catch { /* ignore */ }
    rosterUnsubscribe = undefined;
    try { shellsController?.abort(); } catch { /* ignore */ }
    shellsController = undefined;
    // Drop our holds but keep sidebar terminals held (ownTabs now returns []).
    retention.detach();
    // Notify any still-mounted React view so it can recreate the workspace.
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* ignore */ }
    }
    for (const entry of entries.values()) {
      try { entry.unsubscribe?.(); } catch { /* ignore */ }
      try { entry.detach?.(); } catch { /* ignore */ }
      try { void entry.view.dispose?.()?.catch?.(() => {}); } catch { /* ignore */ }
    }
    entries.clear();
    listeners.clear();
  };

  return {
    start,
    dispose,
    isDisposed,
    ensureActive,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    viewFor: (tabId) => entries.get(tabId)?.view,
    injectPending,
    shellCommandToken: (tabId) => tabTokens.get(tabId),
    createTab,
    openTerminal,
    closeTab,
    recreateTab: replaceTab,
    activateTab,
    cycleTab,
    renameTab,
    retryTab,
    reconnectTab,
    loadShells,
    selectShell,
  };
}

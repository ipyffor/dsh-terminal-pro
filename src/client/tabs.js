export const MAX_TABS = 16;
export const TABS_KEY_PREFIX = 'dsh-terminal-pro:tabs:';

export function tabsStorageKey(sessionId) {
  return `${TABS_KEY_PREFIX}${sessionId}`;
}

export function newTabId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function normalizeTab(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return undefined;
  const tab = { id: raw.id };
  if (typeof raw.terminalId === 'string' && raw.terminalId.length > 0) tab.terminalId = raw.terminalId;
  if (typeof raw.title === 'string' && raw.title.trim().length > 0) tab.title = raw.title.trim();
  if (typeof raw.shellPath === 'string' && raw.shellPath.length > 0) tab.shellPath = raw.shellPath;
  return tab;
}

export function normalizeTabsState(raw) {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const seen = new Set();
  const tabs = [];
  if (Array.isArray(input.tabs)) {
    for (const item of input.tabs) {
      const tab = normalizeTab(item);
      if (tab === undefined || seen.has(tab.id)) continue;
      seen.add(tab.id);
      tabs.push(tab);
      if (tabs.length >= MAX_TABS) break;
    }
  }
  let activeId = typeof input.activeId === 'string' ? input.activeId : undefined;
  if (tabs.length === 0) activeId = undefined;
  else if (activeId === undefined || !seen.has(activeId)) activeId = tabs[0].id;
  return { tabs, activeId };
}

export function loadTabs(storage, sessionId) {
  try {
    const raw = storage?.getItem?.(tabsStorageKey(sessionId));
    if (typeof raw !== 'string' || raw.length === 0) return { tabs: [], activeId: undefined };
    return normalizeTabsState(JSON.parse(raw));
  } catch {
    return { tabs: [], activeId: undefined };
  }
}

export function saveTabs(storage, sessionId, state) {
  const normalized = normalizeTabsState(state);
  if (normalized.tabs.length === 0) {
    try { storage?.removeItem?.(tabsStorageKey(sessionId)); } catch { /* ignore */ }
  } else {
    try { storage?.setItem?.(tabsStorageKey(sessionId), JSON.stringify(normalized)); } catch { /* ignore */ }
  }
  return normalized;
}

export function addTab(state, tab) {
  const normalized = normalizeTabsState(state);
  const next = normalizeTab(tab);
  if (next === undefined) return { state: normalized, added: false };
  if (normalized.tabs.length >= MAX_TABS) return { state: normalized, added: false };
  if (normalized.tabs.some((item) => item.id === next.id)) return { state: normalized, added: false };
  return {
    added: true,
    state: { tabs: [...normalized.tabs, next], activeId: next.id },
  };
}

export function updateTab(state, id, patch) {
  const normalized = normalizeTabsState(state);
  let changed = false;
  const tabs = normalized.tabs.map((tab) => {
    if (tab.id !== id) return tab;
    const merged = normalizeTab({ ...tab, ...patch, id: tab.id });
    changed = true;
    return merged ?? tab;
  });
  return { state: { ...normalized, tabs }, changed };
}

export function removeTab(state, id) {
  const normalized = normalizeTabsState(state);
  const index = normalized.tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return { state: normalized, removed: false };
  const tabs = normalized.tabs.filter((tab) => tab.id !== id);
  let activeId = normalized.activeId;
  if (activeId === id) {
    activeId = tabs.length === 0 ? undefined : tabs[Math.min(index, tabs.length - 1)].id;
  }
  return { state: { tabs, activeId }, removed: true };
}

export function setActiveTab(state, id) {
  const normalized = normalizeTabsState(state);
  if (!normalized.tabs.some((tab) => tab.id === id)) return { state: normalized, changed: false };
  return { state: { ...normalized, activeId: id }, changed: normalized.activeId !== id };
}

export function nextTabId(tabs, activeId, step = 1) {
  if (tabs.length === 0) return undefined;
  const index = tabs.findIndex((tab) => tab.id === activeId);
  const start = index < 0 ? 0 : index;
  const next = (start + step + tabs.length) % tabs.length;
  return tabs[next].id;
}

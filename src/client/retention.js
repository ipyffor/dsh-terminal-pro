/**
 * Window holds for terminals owned by this plugin's tab bar.
 *
 * ClientTerminals.retainTabs() is an overwrite-style registry shared with the
 * built-in sidebar terminal plugin, so both sides must publish the merged set
 * (sidebar terminal tabs + our Pro tabs). That keeps every terminal alive via
 * the official TerminalWindowHold path, with its acknowledgement and failure
 * semantics, and without two plugins clobbering each other's holds.
 */
export function createRetentionCoordinator({ webTerminals, sidebarRight, ownTabs, onError }) {
  const service = () => (typeof webTerminals === 'function' ? webTerminals() : webTerminals);
  const sidebar = () => (typeof sidebarRight === 'function' ? sidebarRight() : sidebarRight);
  let unsubscribe;
  let subscribed;
  let timer;
  let attached = false;

  const sidebarTabs = () => {
    try {
      const open = sidebar()?.openTabs?.getSnapshot?.();
      if (!Array.isArray(open)) return [];
      return open
        .filter((tab) => tab?.kind === 'terminal')
        .map(({ sessionId, tabId, contentId }) => ({ sessionId, tabId, contentId }));
    } catch (error) {
      onError?.(error);
      return [];
    }
  };

  const own = () => {
    try { return typeof ownTabs === 'function' ? ownTabs() ?? [] : []; } catch (error) { onError?.(error); return []; }
  };

  const sync = () => {
    const svc = service();
    if (typeof svc?.retainTabs !== 'function') return;
    const merged = [];
    const seen = new Set();
    for (const tab of [...sidebarTabs(), ...own()]) {
      if (tab === null || typeof tab !== 'object') continue;
      const { sessionId, tabId, contentId } = tab;
      if (typeof sessionId !== 'string' || typeof tabId !== 'string' || typeof contentId !== 'string') continue;
      if (sessionId.length === 0 || tabId.length === 0 || contentId.length === 0) continue;
      const key = `${sessionId}\u0000${tabId}\u0000${contentId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ sessionId, tabId, contentId });
    }
    try { svc.retainTabs(merged); } catch (error) { onError?.(error); }
  };

  // The sidebar terminal plugin calls retainTabs() with its own tab list on
  // every layout change. Publish again on a microtask so we always settle
  // after its synchronous listener runs; re-assert periodically in case a
  // listener updates sidebar heights without touching our subscription.
  const deferSync = () => {
    const run = () => { if (attached) sync(); };
    if (typeof queueMicrotask === 'function') queueMicrotask(run);
    else setTimeout(run, 0);
  };

  const ensureSubscription = () => {
    const sb = sidebar();
    if (sb === subscribed) return;
    try { unsubscribe?.(); } catch { /* ignore */ }
    unsubscribe = undefined;
    subscribed = sb;
    try {
      unsubscribe = sb?.openTabs?.subscribe?.(() => { sync(); deferSync(); });
    } catch (error) { onError?.(error); }
  };

  const attach = () => {
    if (attached) return;
    attached = true;
    ensureSubscription();
    sync();
    deferSync();
    if (timer === undefined && typeof setInterval === 'function') {
      timer = setInterval(() => { if (attached) { ensureSubscription(); sync(); } }, 30_000);
      timer?.unref?.();
    }
  };

  const detach = () => {
    if (!attached) return;
    attached = false;
    if (timer !== undefined) { clearInterval(timer); timer = undefined; }
    try { unsubscribe?.(); } catch { /* ignore */ }
    unsubscribe = undefined;
    subscribed = undefined;
    sync();
  };

  return { sync, attach, detach, sidebarTabs };
}

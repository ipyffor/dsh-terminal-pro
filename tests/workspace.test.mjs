import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalWorkspace } from '../src/client/workspace.js';
import { tabsStorageKey } from '../src/client/tabs.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    dump: () => Object.fromEntries(map),
  };
}

function makeView({ id, title = 'bash', writable = true } = {}) {
  const listeners = new Set();
  const state = {
    phase: 'connected', writable, title,
    info: {
      id, title, cols: 80, rows: 24, origin: 'user', control: 'user', state: 'running',
      exitCode: undefined, agentReleased: false,
    },
    environment: { maxCols: 400, maxRows: 200, scrollback: 1000 },
    issue: undefined, error: undefined, render: undefined,
  };
  const calls = [];
  return {
    id,
    state: {
      getSnapshot: () => state,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    },
    calls,
    stateValue: state,
    emit(patch) { Object.assign(state, patch); for (const listener of listeners) listener(); },
    async refresh() { calls.push(['refresh']); },
    connect() { calls.push(['connect']); },
    mount() {
      calls.push(['mount']);
      let detached = false;
      return () => { if (!detached) { detached = true; calls.push(['detach']); } };
    },
    async rename(next) { calls.push(['rename', next]); state.title = next; },
    async dispose() { calls.push(['dispose']); },
    handBack(confirmed) { calls.push(['handBack', confirmed]); },
  };
}

function setup({ views, storage = memoryStorage(), sidebarSnapshot = [] } = {}) {
  const sideListeners = new Set();
  let sidebarData = sidebarSnapshot;
  const created = [];
  const closed = [];
  const retained = [];
  const shells = [];
  let watchCallback;
  let represented = false;
  const webTerminals = {
    view(sessionId, key, contentId, terminalId, shellPath) {
      const record = { sessionId, key, contentId, terminalId, shellPath };
      created.push(record);
      if (typeof views === 'function') return views(record);
      return makeView({ id: record.terminalId ?? `host-${created.length}` });
    },
    close(...args) { closed.push(args); },
    retainTabs(tabs) { retained.push(tabs); },
    watch(sessionId, callback) { watchCallback = callback; return () => { watchCallback = undefined; }; },
    async launchShells(sessionId, signal) {
      shells.push({ sessionId, signal });
      return { shells: [{ path: '/bin/bash', name: 'bash' }], selectedShell: '/bin/bash' };
    },
    selectShell(path) { shells.push({ selected: path }); },
    isRepresented: () => represented,
    setRepresented(value) { represented = value; },
    pushRoster(list) { watchCallback?.(list); },
  };
  const sidebarRight = {
    openTabs: {
      getSnapshot: () => sidebarData,
      subscribe: (listener) => { sideListeners.add(listener); return () => sideListeners.delete(listener); },
    },
    setTabs(next) { sidebarData = next; for (const listener of sideListeners) listener(); },
  };
  const workspace = createTerminalWorkspace({
    webTerminals, sidebarRight, sessionId: 'session-1', storage,
  });
  return { workspace, created, closed, retained, shells, storage, webTerminals, sidebarRight };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('start creates one persisted tab and mounts only the active view', async () => {
  const ctx = setup();
  ctx.workspace.start();
  await tick();
  const snapshot = ctx.workspace.getSnapshot();
  assert.equal(snapshot.tabs.length, 1);
  assert.equal(ctx.created.length, 1);
  assert.equal(ctx.created[0].sessionId, 'session-1');
  assert.equal(ctx.created[0].contentId, snapshot.tabs[0].id);
  assert.equal(ctx.created[0].key, `dsh-terminal-pro:${snapshot.tabs[0].id}`);
  assert.equal(snapshot.tabs[0].phase, 'connected');
  assert.equal(snapshot.tabs[0].termState, 'running');
  assert.deepEqual(snapshot.shells, [{ path: '/bin/bash', name: 'bash' }]);
  assert.equal(snapshot.selectedShell, '/bin/bash');
  const persisted = JSON.parse(ctx.storage.getItem(tabsStorageKey('session-1')));
  assert.equal(persisted.tabs.length, 1);
  // Our tab is registered for window retention.
  assert.ok(ctx.retained.at(-1).some((tab) => tab.contentId === snapshot.tabs[0].id));
});

test('active tab lazily creates its view; inactive tabs stay unbound', () => {
  const ctx = setup();
  ctx.workspace.start();
  const first = ctx.workspace.getSnapshot().tabs[0].id;
  const second = ctx.workspace.createTab('/bin/zsh');
  assert.ok(typeof second === 'string');
  assert.equal(ctx.created.length, 2);
  assert.equal(ctx.created[1].shellPath, '/bin/zsh');
  assert.equal(ctx.workspace.getSnapshot().activeId, second);
  // Switch back: existing view is reused (no new view).
  ctx.workspace.activateTab(first);
  assert.equal(ctx.created.length, 2);
  assert.equal(ctx.workspace.viewFor(first).id, 'host-1');
  assert.equal(ctx.workspace.viewFor(second).id, 'host-2');
});

test('closeTab closes host terminal, disposes view and updates retention', () => {
  const ctx = setup();
  ctx.workspace.start();
  const id = ctx.workspace.getSnapshot().tabs[0].id;
  ctx.workspace.closeTab(id);
  assert.equal(ctx.workspace.getSnapshot().tabs.length, 0);
  assert.equal(ctx.closed.length, 1);
  assert.equal(ctx.closed[0][0], 'session-1');
  assert.equal(ctx.closed[0][1], `dsh-terminal-pro:${id}`);
  assert.equal(ctx.closed[0][2], id);
  assert.equal(ctx.closed[0][3], 'host-1');
  assert.equal(ctx.storage.getItem(tabsStorageKey('session-1')), null);
  assert.deepEqual(ctx.retained.at(-1), []);
});

test('view title and id synchronize into persisted tab metadata', () => {
  let view;
  const ctx = setup({ views: (record) => (view = makeView({ id: 'host-xyz', title: 'zsh' })) });
  ctx.workspace.start();
  const id = ctx.workspace.getSnapshot().tabs[0].id;
  assert.equal(ctx.workspace.getSnapshot().tabs[0].title, 'zsh');
  assert.equal(ctx.workspace.getSnapshot().tabs[0].terminalId, 'host-xyz');
  const persisted = JSON.parse(ctx.storage.getItem(tabsStorageKey('session-1')));
  assert.equal(persisted.tabs[0].title, 'zsh');
  assert.equal(persisted.tabs[0].terminalId, 'host-xyz');
  view.emit({ writable: false, issue: 'missingTerminal' });
  assert.equal(ctx.workspace.getSnapshot().tabs[0].writable, false);
  assert.equal(ctx.workspace.getSnapshot().tabs[0].issue, 'missingTerminal');
});

test('openTerminal opens an agent terminal once and rejects duplicates', () => {
  const ctx = setup();
  ctx.workspace.start();
  const id = ctx.workspace.openTerminal('agent-1');
  assert.ok(typeof id === 'string');
  assert.equal(ctx.workspace.getSnapshot().tabs.at(-1).terminalId, 'agent-1');
  const count = ctx.created.length;
  assert.equal(ctx.workspace.openTerminal('agent-1'), undefined);
  assert.equal(ctx.created.length, count);

  ctx.webTerminals.setRepresented(true);
  assert.equal(ctx.workspace.openTerminal('agent-2'), undefined);
  assert.equal(ctx.created.length, count);

  ctx.webTerminals.setRepresented(false);
  ctx.webTerminals.pushRoster([{ id: 'agent-3', title: 'Agent shell', origin: 'agent', state: 'running' }]);
  assert.equal(ctx.workspace.getSnapshot().roster.length, 1);
  assert.equal(ctx.workspace.getSnapshot().roster[0].id, 'agent-3');
});

test('rename, retry and reconnect delegate to the model', async () => {
  let view;
  const ctx = setup({ views: (record) => (view = makeView({ id: 'h1', title: 'h1' })) });
  ctx.workspace.start();
  const id = ctx.workspace.getSnapshot().tabs[0].id;
  await ctx.workspace.renameTab(id, '  dev shell  ');
  assert.deepEqual(view.calls.at(-1), ['rename', 'dev shell']);
  await ctx.workspace.retryTab(id);
  assert.deepEqual(view.calls.at(-1), ['refresh']);
  ctx.workspace.reconnectTab(id);
  assert.deepEqual(view.calls.at(-1), ['connect']);
});

test('missing webTerminals service is reported instead of throwing', () => {
  const storage = memoryStorage();
  const workspace = createTerminalWorkspace({
    webTerminals: undefined, sidebarRight: undefined, sessionId: 'session-x', storage,
  });
  assert.doesNotThrow(() => workspace.start());
  assert.match(String(workspace.getSnapshot().error), /webTerminals/);
  assert.equal(workspace.createTab(), undefined);
});

test('dispose releases views and subscriptions', () => {
  let view;
  const ctx = setup({ views: () => (view = makeView({ id: 'h1' })) });
  ctx.workspace.start();
  const listener = () => { throw new Error('should not be called after dispose'); };
  ctx.workspace.subscribe(listener);
  ctx.workspace.dispose();
  assert.equal(view.calls.some((call) => call[0] === 'dispose'), true);
  assert.doesNotThrow(() => ctx.workspace.activateTab('whatever'));
});

test('only the active tab is mounted; switching tabs detaches and remounts', () => {
  const ctx = setup();
  ctx.workspace.start();
  const first = ctx.workspace.getSnapshot().tabs[0].id;
  const firstView = ctx.workspace.viewFor(first);
  const count = (view, name) => view.calls.filter(([kind]) => kind === name).length;
  assert.equal(count(firstView, 'mount'), 1);
  assert.equal(count(firstView, 'detach'), 0);

  const second = ctx.workspace.createTab('/bin/zsh');
  const secondView = ctx.workspace.viewFor(second);
  assert.equal(count(firstView, 'detach'), 1);
  assert.equal(count(secondView, 'mount'), 1);

  ctx.workspace.activateTab(first);
  assert.equal(count(firstView, 'mount'), 2);
  assert.equal(count(secondView, 'detach'), 1);

  ctx.workspace.dispose();
  assert.equal(count(firstView, 'detach'), 2);
  assert.equal(count(secondView, 'detach'), 1);
});

test('output frames on an inactive tab do not emit workspace snapshots', () => {
  const ctx = setup();
  ctx.workspace.start();
  const activeId = ctx.workspace.getSnapshot().activeId;
  const view = ctx.workspace.viewFor(activeId);
  let emits = 0;
  const unsubscribe = ctx.workspace.subscribe(() => { emits += 1; });
  for (let revision = 1; revision <= 100; revision += 1) {
    view.stateValue.render = { revision, frame: { type: 'output', data: 'x'.repeat(64) } };
    view.emit({});
  }
  assert.equal(emits, 0);
  unsubscribe();
});

test('restored tab whose host terminal is missing is replaced with a fresh tab', async () => {
  const storage = memoryStorage();
  storage.setItem(tabsStorageKey('session-1'), JSON.stringify({
    tabs: [{ id: 'old-tab', terminalId: 'dead' }], activeId: 'old-tab',
  }));
  const ctx = setup({
    storage,
    views: (record) => {
      if (record.terminalId === 'dead') {
        const view = makeView({ id: 'dead' });
        view.stateValue.phase = 'failed';
        view.stateValue.issue = 'missingTerminal';
        return view;
      }
      return makeView({ id: 'host-new' });
    },
  });
  ctx.workspace.start();
  await tick();
  await tick();
  const snapshot = ctx.workspace.getSnapshot();
  assert.equal(snapshot.tabs.length, 1);
  assert.notEqual(snapshot.tabs[0].id, 'old-tab');
  assert.equal(snapshot.activeId, snapshot.tabs[0].id);
  assert.equal(ctx.created.length, 2);
  assert.equal(ctx.created[1].terminalId, undefined);
});

test('a temporarily unavailable service does not lose persisted tabs and later recovers', () => {
  const storage = memoryStorage();
  storage.setItem(tabsStorageKey('session-1'), JSON.stringify({
    tabs: [{ id: 'kept-tab', terminalId: 'host-1' }], activeId: 'kept-tab',
  }));
  let service;
  const created = [];
  const workspace = createTerminalWorkspace({
    webTerminals: () => service,
    sidebarRight: () => undefined,
    sessionId: 'session-1',
    storage,
  });
  workspace.start();
  assert.equal(workspace.getSnapshot().tabs.length, 1);
  assert.equal(workspace.getSnapshot().tabs[0].id, 'kept-tab');
  assert.match(String(workspace.getSnapshot().error), /webTerminals/);
  assert.equal(workspace.viewFor('kept-tab'), undefined);

  service = {
    view(sessionId, key, contentId, terminalId) {
      created.push({ sessionId, key, contentId, terminalId });
      return makeView({ id: terminalId ?? 'host-2' });
    },
    close() {},
    retainTabs() {},
  };
  workspace.ensureActive();
  assert.equal(created.length, 1);
  assert.equal(created[0].contentId, 'kept-tab');
  assert.equal(created[0].terminalId, 'host-1');
  assert.ok(workspace.viewFor('kept-tab'));
  // A failed ensureActive must never drop the tabs.
  assert.equal(workspace.getSnapshot().tabs.length, 1);
  workspace.dispose();
});

test('a disposed workspace notifies listeners and reports its state', () => {
  const ctx = setup();
  ctx.workspace.start();
  let notified = 0;
  ctx.workspace.subscribe(() => { notified += 1; });
  assert.equal(ctx.workspace.isDisposed(), false);
  ctx.workspace.dispose();
  assert.equal(ctx.workspace.isDisposed(), true);
  assert.ok(notified >= 1);
});

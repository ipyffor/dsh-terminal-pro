import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalWorkspace } from '../src/client/workspace.js';
import { tabsStorageKey, saveTabs } from '../src/client/tabs.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function makeView({ id = 'host-1', shellPath = '/bin/bash', phase = 'connected', writable = true } = {}) {
  const listeners = new Set();
  const state = {
    phase,
    writable,
    title: 'bash',
    info: {
      id, title: 'bash', cols: 80, rows: 24, origin: 'user', control: 'user', state: 'running',
      exitCode: undefined, agentReleased: false, shell: { path: shellPath, args: ['-i'], name: 'bash' },
    },
    environment: { maxCols: 400, maxRows: 200, scrollback: 1000 },
    issue: undefined, error: undefined, render: undefined,
  };
  const writes = [];
  return {
    id,
    state: {
      getSnapshot: () => state,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    },
    writes,
    stateValue: state,
    emit(patch) { Object.assign(state, patch); for (const listener of listeners) listener(); },
    write(data, typed) { writes.push({ data, typed }); },
    async refresh() {},
    connect() {},
    mount() { return () => {}; },
    async rename() {},
    async dispose() {},
    handBack() {},
  };
}

function setup({ prefs = () => ({ shellCommand: true }), storage = memoryStorage(), viewShell = '/bin/bash', phase = 'connected', writable = true } = {}) {
  const views = [];
  const webTerminals = {
    view(sessionId, key, contentId, terminalId, shellPath) {
      const view = makeView({ id: terminalId ?? `host-${views.length + 1}`, shellPath: shellPath ?? viewShell, phase, writable });
      views.push({ view, terminalId, shellPath });
      return view;
    },
    close() {},
    retainTabs() {},
    watch() { return () => {}; },
    async launchShells() { return { shells: [{ path: '/bin/bash', name: 'bash' }], selectedShell: '/bin/bash' }; },
    selectShell() {},
    isRepresented: () => false,
  };
  const sidebarRight = {
    openTabs: { getSnapshot: () => [], subscribe: () => () => {} },
  };
  const workspace = createTerminalWorkspace({
    webTerminals, sidebarRight, sessionId: 'session-1', storage, prefs,
  });
  return { workspace, views, storage };
}

test('injects the dsh-send source line once when connected', () => {
  const ctx = setup();
  ctx.workspace.start();
  const { view } = ctx.views[0];
  assert.equal(view.writes.length, 1);
  const [write] = view.writes;
  assert.equal(write.typed, true);
  assert.ok(write.data.endsWith('\n'));
  assert.ok(write.data.includes('DSH_TP_TOKEN='));
  assert.ok(write.data.includes('base64 -d'));
  assert.ok(write.data.includes('&& clear'));
  // Token registry exposes the same token embedded in the line.
  const token = ctx.workspace.shellCommandToken(ctx.workspace.getSnapshot().activeId);
  assert.match(token, /^[0-9a-f]{16}$/);
  assert.ok(write.data.includes(token));
  // Further state changes do not inject again.
  view.emit({ phase: 'connected' });
  assert.equal(view.writes.length, 1);
});

test('defers injection until the terminal is connected and writable', () => {
  const ctx = setup({ phase: 'connecting', writable: false });
  ctx.workspace.start();
  const { view } = ctx.views[0];
  assert.equal(view.writes.length, 0);
  view.stateValue.phase = 'connected';
  view.stateValue.writable = true;
  view.emit({});
  assert.equal(view.writes.length, 1);
  assert.ok(view.writes[0].data.includes('DSH_TP_TOKEN='));
});

test('injects after connecting when prefs toggle enables it later', () => {
  let enabled = false;
  const ctx = setup({ prefs: () => ({ shellCommand: enabled }) });
  ctx.workspace.start();
  const { view } = ctx.views[0];
  assert.equal(view.writes.length, 0);
  enabled = true;
  ctx.workspace.injectPending();
  assert.equal(view.writes.length, 1);
  ctx.workspace.injectPending();
  assert.equal(view.writes.length, 1);
});

test('does not inject into a terminal opened from another source', () => {
  const ctx = setup();
  ctx.workspace.start();
  const tabId = ctx.workspace.openTerminal('external-1');
  const entry = ctx.views[1];
  assert.equal(entry.terminalId, 'external-1');
  assert.equal(entry.view.writes.length, 0);
  assert.ok(tabId !== undefined);
});

test('restored tab uses non-clear injection', () => {
  const storage = memoryStorage();
  const state = saveTabs(storage, 'session-1', {
    tabs: [{ id: 't1', terminalId: 'existing-1', shellPath: '/bin/bash' }],
    activeId: 't1',
  });
  assert.ok(state.tabs.length === 1);
  const ctx = setup({ storage });
  ctx.workspace.start();
  assert.equal(ctx.views[0].terminalId, 'existing-1');
  const write = ctx.views[0].view.writes[0];
  assert.ok(write !== undefined);
  assert.ok(!write.data.includes('&& clear'));
});

test('unsupported shell skips injection', () => {
  const ctx = setup({ viewShell: '/usr/bin/pwsh' });
  ctx.workspace.start();
  assert.equal(ctx.views[0].view.writes.length, 0);
  assert.equal(ctx.workspace.shellCommandToken(ctx.workspace.getSnapshot().activeId), undefined);
});

test('persisted tabs storage key is used', () => {
  assert.equal(tabsStorageKey('session-1'), 'dsh-terminal-pro:tabs:session-1');
});

// Multi-terminal stress benchmark (no browser): verifies that opening many tabs
// keeps only one mounted surface and that output frames on inactive tabs cause
// no workspace snapshot emissions. The active tab is pumped through the real
// render bridge with a fake xterm terminal.
import { performance } from 'node:perf_hooks';
import { createTerminalWorkspace } from '../src/client/workspace.js';
import { createRenderBridge } from '../src/client/bridge.js';

const TABS = Number(process.argv[2] ?? 16);
const INACTIVE_FRAMES = Number(process.argv[3] ?? 20000);
const ACTIVE_FRAMES = Number(process.argv[4] ?? 50000);
const TAIL = 'x'.repeat(256);

function storage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

let mountCount = 0;
let detachCount = 0;
let mounted = 0;
let maxMounted = 0;

function makeView(id) {
  const listeners = new Set();
  const state = {
    phase: 'connected',
    writable: true,
    title: id,
    info: {
      id, title: id, cols: 80, rows: 24, origin: 'user', control: 'user', state: 'running',
      exitCode: undefined, agentReleased: false, shell: { path: '/bin/bash', args: ['-i'], name: 'bash' },
    },
    environment: { maxCols: 400, maxRows: 200, scrollback: 10000 },
    issue: undefined, error: undefined, render: undefined,
  };
  return {
    id,
    state: {
      getSnapshot: () => state,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    },
    stateValue: state,
    emitRender(revision, data) {
      state.render = { revision, frame: { type: 'output', data } };
      for (const listener of [...listeners]) listener();
    },
    acknowledge() {},
    write() { return true; },
    async refresh() {},
    connect() {},
    mount() {
      mountCount += 1;
      mounted += 1;
      maxMounted = Math.max(maxMounted, mounted);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        mounted -= 1;
        detachCount += 1;
      };
    },
    async rename() {},
    async dispose() {},
    handBack() {},
  };
}

const views = [];
const webTerminals = {
  view(sessionId, key, contentId, terminalId) {
    const view = makeView(terminalId ?? `host-${views.length + 1}`);
    views.push(view);
    return view;
  },
  close() {},
  retainTabs() {},
  watch() { return () => {}; },
  async launchShells() { return { shells: [{ path: '/bin/bash', name: 'bash' }], selectedShell: '/bin/bash' }; },
  selectShell() {},
  isRepresented: () => false,
};
const sidebarRight = { openTabs: { getSnapshot: () => [], subscribe: () => () => {} } };
const workspace = createTerminalWorkspace({
  webTerminals,
  sidebarRight,
  sessionId: 'session-bench',
  storage: storage(),
  prefs: () => ({ shellCommand: true }),
});
workspace.start();

// Create and open TABS-1 additional tabs, so every entry exists but only the
// active one is mounted.
for (let index = 1; index < TABS; index += 1) {
  const id = workspace.createTab();
  workspace.activateTab(id);
}
const snapshot = workspace.getSnapshot();
const activeId = snapshot.activeId;
let workspaceEmits = 0;
const unsubscribeCount = workspace.subscribe(() => { workspaceEmits += 1; });

// Pump render frames on every inactive tab: coarse state never changes, so the
// workspace must not emit a React-facing snapshot.
const activeView = workspace.viewFor(activeId);
const inactive = views.filter((view) => view !== activeView);
const inactiveStart = performance.now();
let revision = 0;
for (let frame = 0; frame < INACTIVE_FRAMES; frame += 1) {
  const view = inactive[frame % inactive.length];
  if (view === undefined) break;
  revision += 1;
  view.emitRender(revision, `${frame} ${TAIL}`);
}
const inactiveElapsed = performance.now() - inactiveStart;
const emitsDuringInactive = workspaceEmits;
workspaceEmits = 0;

// Pump frames through the real bridge on the active tab.
let activeRevision = 0;
let activeAcked = 0;
const terminal = {
  cols: 80,
  rows: 24,
  writes: 0,
  reset() {},
  resize() {},
  write(_data, callback) { this.writes += 1; callback?.(); },
};
const originalAcknowledge = activeView.acknowledge.bind(activeView);
activeView.acknowledge = (value) => {
  if (value !== activeAcked + 1) throw new Error(`ack order: ${value} vs ${activeAcked + 1}`);
  activeAcked = value;
  originalAcknowledge(value);
};
const bridge = createRenderBridge({ terminal, view: activeView });
const activeStart = performance.now();
for (let frame = 0; frame < ACTIVE_FRAMES; frame += 1) {
  activeRevision += 1;
  activeView.emitRender(activeRevision, `${frame} ${TAIL}`);
}
const activeElapsed = performance.now() - activeStart;
const emitsDuringActive = workspaceEmits;
bridge.dispose();
unsubscribeCount();
workspace.dispose();

console.log(JSON.stringify({
  tabs: TABS,
  maxMounted,
  mountCount,
  detachCount,
  inactiveFrames: INACTIVE_FRAMES,
  inactiveElapsedMs: Number(inactiveElapsed.toFixed(2)),
  inactiveFramesPerSecond: Math.round(INACTIVE_FRAMES / (inactiveElapsed / 1000)),
  workspaceEmitsDuringInactive: emitsDuringInactive,
  activeFrames: ACTIVE_FRAMES,
  activeElapsedMs: Number(activeElapsed.toFixed(2)),
  activeFramesPerSecond: Math.round(ACTIVE_FRAMES / (activeElapsed / 1000)),
  terminalWrites: terminal.writes,
  acknowledged: activeAcked,
  workspaceEmitsDuringActive: emitsDuringActive,
}, null, 2));
if (maxMounted > 1) throw new Error(`more than one mounted surface: ${maxMounted}`);
if (emitsDuringInactive !== 0) throw new Error(`inactive frames emitted ${emitsDuringInactive} snapshots`);
if (emitsDuringActive !== 0) throw new Error(`active frames emitted ${emitsDuringActive} snapshots`);
if (activeAcked !== ACTIVE_FRAMES) throw new Error(`ack stalled: ${activeAcked}/${ACTIVE_FRAMES}`);

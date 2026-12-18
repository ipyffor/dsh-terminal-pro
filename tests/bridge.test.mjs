import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachInputBridge, createRenderBridge, fitGeometry,
} from '../src/client/bridge.js';

function fakeStore(snapshot) {
  let value = snapshot;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      value = next;
      for (const listener of [...listeners]) listener();
    },
    size: () => listeners.size,
  };
}

function fakeTerminal() {
  const calls = [];
  const dataHandlers = [];
  const binaryHandlers = [];
  let pending;
  const pendingWrites = [];
  const terminal = {
    cols: 80,
    rows: 24,
    calls,
    pendingWrites,
    reset() { calls.push(['reset']); },
    resize(cols, rows) { calls.push(['resize', cols, rows]); terminal.cols = cols; terminal.rows = rows; },
    write(data, callback) {
      calls.push(['write', data]);
      pendingWrites.push({ data, callback });
    },
    flush() {
      const write = pendingWrites.shift();
      pending = write;
      write?.callback?.();
    },
    onData(handler) {
      dataHandlers.push(handler);
      return { dispose() { dataHandlers.splice(dataHandlers.indexOf(handler), 1); } };
    },
    onBinary(handler) {
      binaryHandlers.push(handler);
      return { dispose() { binaryHandlers.splice(binaryHandlers.indexOf(handler), 1); } };
    },
    emitData(data) { for (const handler of dataHandlers) handler(data); },
    emitBinary(data) { for (const handler of binaryHandlers) handler(data); },
    get pending() { return pending; },
  };
  return terminal;
}

function fakeView(snapshot) {
  const store = fakeStore(snapshot);
  const calls = [];
  return {
    state: store,
    calls,
    acknowledge(revision) { calls.push(['ack', revision]); },
    write(data, typed) { calls.push(['write', data, typed]); },
    acknowledgeList: () => calls.filter(([name]) => name === 'ack').map(([, revision]) => revision),
  };
}

test('snapshot resets, resizes and acknowledges after write callback', () => {
  const terminal = fakeTerminal();
  const view = fakeView({
    phase: 'connected',
    writable: true,
    info: { cols: 100, rows: 30 },
    render: {
      revision: 1,
      frame: { type: 'snapshot', info: { cols: 100, rows: 30 }, screen: 'hello' },
    },
  });
  const states = [];
  const bridge = createRenderBridge({ terminal, view, onState: (state) => states.push(state) });
  assert.deepEqual(terminal.calls.slice(0, 2), [['reset'], ['resize', 100, 30]]);
  assert.deepEqual(terminal.calls[2], ['write', 'hello']);
  assert.deepEqual(view.acknowledgeList(), []);
  assert.equal(states.length, 1);
  terminal.flush();
  assert.deepEqual(view.acknowledgeList(), [1]);

  // Same revision does not rewrite or double-acknowledge.
  view.state.set({ ...view.state.getSnapshot() });
  assert.equal(view.calls.filter(([name]) => name === 'ack').length, 1);
  assert.equal(terminal.calls.filter(([name]) => name === 'write').length, 1);
  bridge.dispose();
  assert.equal(view.state.size(), 0);
});

test('output frames write and acknowledge exactly once', () => {
  const terminal = fakeTerminal();
  const view = fakeView({ phase: 'connected', writable: true, render: undefined });
  const bridge = createRenderBridge({ terminal, view });
  view.state.set({
    phase: 'connected',
    writable: true,
    render: { revision: 2, frame: { type: 'output', data: 'abc' } },
  });
  assert.deepEqual(terminal.calls, [['write', 'abc']]);
  terminal.flush();
  assert.deepEqual(view.acknowledgeList(), [2]);
  bridge.dispose();
  view.state.set({
    phase: 'connected',
    writable: true,
    render: { revision: 3, frame: { type: 'output', data: 'ignored' } },
  });
  assert.equal(terminal.calls.length, 1);
  assert.deepEqual(view.acknowledgeList(), [2]);
});

test('write errors still acknowledge so the model is not stuck', () => {
  const terminal = fakeTerminal();
  terminal.write = () => { throw new Error('boom'); };
  const view = fakeView({
    render: { revision: 5, frame: { type: 'output', data: 'x' } },
  });
  const bridge = createRenderBridge({ terminal, view });
  assert.deepEqual(view.acknowledgeList(), [5]);
  bridge.dispose();
});

test('input bridge forwards raw data and typed/focus classification', () => {
  let now = -1000;
  const tracker = {
    onGesture(type) { if (type === 'keydown') now = 100; else if (type === 'paste') now = 200; },
    isTyped: () => now >= 0 && now <= 250,
  };
  const terminal = fakeTerminal();
  const view = fakeView({});
  const target = new EventTarget();
  const bridge = attachInputBridge({ terminal, view, tracker, gestureTarget: target });
  terminal.emitData('i');
  target.dispatchEvent(new Event('keydown'));
  terminal.emitData('i');
  terminal.emitData('\x1b[I');
  terminal.emitBinary('\x1b');
  assert.deepEqual(view.calls, [
    ['write', 'i', false],
    ['write', 'i', true],
    ['write', '\x1b[I', false],
    ['write', '\x1b', false],
  ]);
  bridge.dispose();
  terminal.emitData('i');
  assert.equal(view.calls.length, 4);
});

test('fitGeometry clamps to host limits and detects changes', () => {
  const terminal = { cols: 80, rows: 24 };
  const fit = { proposeDimensions: () => ({ cols: 150, rows: 50 }) };
  assert.deepEqual(fitGeometry({ terminal, fit, environment: { maxCols: 120, maxRows: 40 } }), {
    cols: 120, rows: 40, changed: true,
  });
  assert.deepEqual(fitGeometry({ terminal, fit, environment: {} }), {
    cols: 150, rows: 50, changed: true,
  });
  const same = fitGeometry({
    terminal: { cols: 120, rows: 40 },
    fit,
    environment: { maxCols: 120, maxRows: 40 },
  });
  assert.deepEqual(same, { cols: 120, rows: 40, changed: false });
  const broken = fitGeometry({
    terminal: { cols: 80, rows: 24 },
    fit: { proposeDimensions() { return undefined; } },
    environment: {},
  });
  assert.deepEqual(broken, { cols: 80, rows: 24, changed: false });
});

test('a superseded revision is acknowledged once and a late callback is ignored', () => {
  const terminal = fakeTerminal();
  const view = fakeView({ phase: 'connected', writable: true, render: undefined });
  const bridge = createRenderBridge({ terminal, view });
  view.state.set({ render: { revision: 1, frame: { type: 'output', data: 'one' } } });
  view.state.set({ render: { revision: 2, frame: { type: 'output', data: 'two' } } });
  // Superseding the pending revision releases it exactly once.
  assert.deepEqual(view.acknowledgeList(), [1]);
  terminal.flush(); // late callback for revision 1 must not double-ack
  assert.deepEqual(view.acknowledgeList(), [1]);
  terminal.flush(); // callback for revision 2
  assert.deepEqual(view.acknowledgeList(), [1, 2]);
  bridge.dispose();
  assert.deepEqual(view.acknowledgeList(), [1, 2]);
});

test('dispose acknowledges a pending revision and ignores further state', () => {
  const terminal = fakeTerminal();
  const view = fakeView({ phase: 'connected', writable: true, render: undefined });
  const bridge = createRenderBridge({ terminal, view });
  view.state.set({ render: { revision: 7, frame: { type: 'output', data: 'pending' } } });
  bridge.dispose();
  assert.deepEqual(view.acknowledgeList(), [7]);
  view.state.set({ render: { revision: 8, frame: { type: 'output', data: 'ignored' } } });
  assert.deepEqual(view.acknowledgeList(), [7]);
  assert.equal(terminal.pendingWrites.length, 1);
  terminal.flush();
  assert.deepEqual(view.acknowledgeList(), [7]);
});

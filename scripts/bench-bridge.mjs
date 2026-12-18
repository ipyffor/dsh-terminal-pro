// Micro-benchmark for the render bridge: measures snapshot/output frame
// throughput and acknowledgement ordering without a browser.
import { performance } from 'node:perf_hooks';
import { createRenderBridge } from '../src/client/bridge.js';

const FRAMES = Number(process.argv[2] ?? 20000);
const PAYLOAD = 'x'.repeat(4 * 1024);

let revision = 0;
let acknowledged = 0;
const listeners = new Set();
let snapshot = {
  phase: 'connected',
  render: { revision: 0, frame: { type: 'snapshot', screen: '', info: { cols: 80, rows: 24 } } },
};
const view = {
  state: {
    getSnapshot: () => snapshot,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  },
  acknowledge(revisionId) {
    if (revisionId !== acknowledged + 1) {
      throw new Error(`ack order: got ${revisionId}, expected ${acknowledged + 1}`);
    }
    acknowledged = revisionId;
  },
};
const terminal = {
  cols: 80, rows: 24, writes: 0,
  reset() {},
  resize() {},
  write(_data, callback) { this.writes += 1; callback?.(); },
};

const bridge = createRenderBridge({ terminal, view });
const started = performance.now();
for (let index = 0; index < FRAMES; index += 1) {
  revision += 1;
  snapshot = {
    phase: 'connected',
    render: {
      revision,
      frame: { type: 'output', data: PAYLOAD },
    },
  };
  for (const listener of listeners) listener();
}
const elapsed = performance.now() - started;
const bytes = FRAMES * PAYLOAD.length;
console.log(JSON.stringify({
  frames: FRAMES,
  acknowledged,
  terminalWrites: terminal.writes,
  elapsedMs: Number(elapsed.toFixed(2)),
  framesPerSecond: Math.round(FRAMES / (elapsed / 1000)),
  mbPerSecond: Number((bytes / (1024 * 1024) / (elapsed / 1000)).toFixed(2)),
}, null, 2));
bridge.dispose();
if (acknowledged !== FRAMES) {
  throw new Error(`bridge stalled: acknowledged ${acknowledged}/${FRAMES}`);
}

import { INPUT_GESTURES, isTypedInput } from './input.js';

/**
 * Connect a TerminalView's render revisions to an xterm instance.
 * The model advances only after acknowledge(revision), so xterm.write's
 * callback is the backpressure boundary. All output stays outside React.
 */
export function createRenderBridge({ terminal, view, onState }) {
  let disposed = false;
  let lastRevision = 0;
  let pendingRevision;

  const acknowledge = (revision) => {
    if (revision === undefined) return;
    try { view.acknowledge(revision); } catch { /* view may be detached */ }
  };

  const apply = (state) => {
    if (disposed) return;
    try { onState?.(state); } catch { /* UI state callback must not break output */ }
    const pending = state?.render;
    if (pending === undefined || pending === null) return;
    if (pending.revision === lastRevision && pendingRevision === undefined) return;
    // A new revision can only arrive after the previous one was acknowledged;
    // if a write callback was lost (for example a disposed xterm), release the
    // old revision so the model's consume loop cannot stall.
    if (pendingRevision !== undefined && pendingRevision !== pending.revision) {
      acknowledge(pendingRevision);
    }
    lastRevision = pending.revision;
    pendingRevision = pending.revision;
    const frame = pending.frame;
    const done = () => {
      if (disposed) return;
      // If a newer revision superseded this one, the old revision was already
      // acknowledged; do not acknowledge it a second time.
      if (pendingRevision !== pending.revision) return;
      pendingRevision = undefined;
      acknowledge(pending.revision);
    };
    try {
      if (frame?.type === 'snapshot') {
        terminal.reset();
        const info = frame.info;
        if (info !== undefined && Number.isFinite(info.cols) && Number.isFinite(info.rows)
          && info.cols > 0 && info.rows > 0) {
          try { terminal.resize(info.cols, info.rows); } catch { /* ignore resize */ }
        }
        terminal.write(typeof frame.screen === 'string' ? frame.screen : '', done);
      } else if (frame?.type === 'output') {
        terminal.write(typeof frame.data === 'string' ? frame.data : '', done);
      } else {
        done();
      }
    } catch {
      done();
    }
  };

  const store = view?.state;
  let unsubscribe;
  if (store !== undefined && store !== null && typeof store.subscribe === 'function') {
    unsubscribe = store.subscribe(() => apply(store.getSnapshot()));
  }
  if (store !== undefined && store !== null && typeof store.getSnapshot === 'function') {
    apply(store.getSnapshot());
  }

  return {
    get revision() { return lastRevision; },
    dispose() {
      if (disposed) return;
      const pending = pendingRevision;
      pendingRevision = undefined;
      acknowledge(pending);
      disposed = true;
      try { unsubscribe?.(); } catch { /* ignore */ }
    },
  };
}

/**
 * Forward xterm input to the terminal view verbatim. Nothing here rewrites
 * escape sequences or control keys: xterm's onData/onBinary already emit the
 * bytes a PTY expects, and Neovim receives them unchanged.
 */
export function attachInputBridge({ terminal, view, tracker, gestureTarget }) {
  const listeners = [];
  if (gestureTarget !== undefined && gestureTarget !== null && typeof gestureTarget.addEventListener === 'function') {
    for (const type of INPUT_GESTURES) {
      const listener = () => tracker.onGesture(type);
      gestureTarget.addEventListener(type, listener, { capture: true, passive: true });
      listeners.push([type, listener]);
    }
  }
  const dataDisposable = terminal.onData((data) => {
    try { view.write(data, isTypedInput(data, tracker)); } catch { /* ignore input refusal */ }
  });
  const binaryDisposable = typeof terminal.onBinary === 'function'
    ? terminal.onBinary((data) => {
        try { view.write(data, false); } catch { /* ignore input refusal */ }
      })
    : undefined;
  return {
    dispose() {
      for (const [type, listener] of listeners) {
        try { gestureTarget.removeEventListener(type, listener, { capture: true }); } catch { /* ignore */ }
      }
      listeners.length = 0;
      try { dataDisposable?.dispose?.(); } catch { /* ignore */ }
      try { binaryDisposable?.dispose?.(); } catch { /* ignore */ }
    },
  };
}

/**
 * Clamp a proposed fit to the host's terminal limits and report whether the
 * xterm geometry would actually change.
 */
export function fitGeometry({ terminal, fit, environment }) {
  let proposal;
  try { proposal = fit?.proposeDimensions?.(); } catch { proposal = undefined; }
  let cols = proposal?.cols;
  let rows = proposal?.rows;
  if (!Number.isFinite(cols) || cols <= 0) cols = terminal?.cols;
  if (!Number.isFinite(rows) || rows <= 0) rows = terminal?.rows;
  if (!Number.isFinite(cols) || cols <= 0) cols = 80;
  if (!Number.isFinite(rows) || rows <= 0) rows = 24;
  const maxCols = Number.isFinite(environment?.maxCols) && environment.maxCols > 0
    ? environment.maxCols : 1000;
  const maxRows = Number.isFinite(environment?.maxRows) && environment.maxRows > 0
    ? environment.maxRows : 1000;
  cols = Math.min(Math.max(1, Math.trunc(cols)), maxCols);
  rows = Math.min(Math.max(1, Math.trunc(rows)), maxRows);
  const changed = terminal?.cols !== cols || terminal?.rows !== rows;
  return { cols, rows, changed };
}

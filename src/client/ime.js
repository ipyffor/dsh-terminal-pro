/**
 * Delivery of input-method commits that the emulator leaves unsent
 * (xtermjs/xterm.js#5835). Ported from the built-in sidebar terminal so
 * Chinese/Japanese composition commits are not lost.
 */
const COMPOSITION_KEY_CODE = 229;

export function observeImeCommits(terminal, container) {
  let disposed = false;
  let forwarding = false;
  let sent = 0;
  let pending = 0;
  let typed;
  const delivered = [];
  const data = terminal.onData((payload) => {
    if (forwarding) return;
    sent += 1;
    if (pending > 0) delivered.push({ at: sent, data: payload });
  });
  const keydown = (event) => {
    typed = event.keyCode === COMPOSITION_KEY_CODE ? sent : undefined;
  };
  const keyup = () => { typed = undefined; };
  const commit = (event) => {
    const mark = typed;
    const text = event.data;
    if (mark === undefined || event.isComposing || event.inputType !== 'insertText'
      || text === null || text === undefined || text === '') return;
    pending += 1;
    setTimeout(() => {
      pending -= 1;
      const handled = delivered.some((entry) => entry.at > mark && entry.data.includes(text));
      if (pending === 0) delivered.length = 0;
      if (disposed || handled) return;
      forwarding = true;
      try { terminal.input(text, true); } finally { forwarding = false; }
    }, 0);
  };
  container.addEventListener('keydown', keydown, { capture: true });
  container.addEventListener('keyup', keyup, { capture: true });
  container.addEventListener('input', commit, { capture: true });
  return {
    dispose: () => {
      disposed = true;
      container.removeEventListener('keydown', keydown, { capture: true });
      container.removeEventListener('keyup', keyup, { capture: true });
      container.removeEventListener('input', commit, { capture: true });
      data.dispose();
    },
  };
}

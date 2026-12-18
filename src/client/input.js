export const TYPED_INPUT_WINDOW_MS = 250;

export const INPUT_GESTURES = Object.freeze([
  'keydown',
  'beforeinput',
  'paste',
  'compositionend',
  'drop',
  'mousedown',
  'touchstart',
]);

export const FOCUS_REPORTS = Object.freeze(['\x1b[I', '\x1b[O']);

export function createTypedInputTracker(now = () => Date.now()) {
  let last = -Infinity;
  return {
    mark() { last = now(); },
    onGesture(type) {
      if (INPUT_GESTURES.includes(type)) last = now();
    },
    isTyped() {
      return now() - last <= TYPED_INPUT_WINDOW_MS;
    },
    reset() { last = -Infinity; },
  };
}

export function isFocusReport(data) {
  if (typeof data !== 'string' || data.length === 0) return false;
  if (data.length > 3) return false;
  return FOCUS_REPORTS.includes(data);
}

/** Raw terminal data is typed input unless it is a terminal focus report. */
export function isTypedInput(data, tracker) {
  return tracker.isTyped() && !isFocusReport(data);
}

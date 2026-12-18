import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INPUT_GESTURES, TYPED_INPUT_WINDOW_MS, createTypedInputTracker,
  isFocusReport, isTypedInput,
} from '../src/client/input.js';

test('gestures mark typed input only for the configured window', () => {
  let now = 1000;
  const tracker = createTypedInputTracker(() => now);
  assert.equal(tracker.isTyped(), false);
  tracker.onGesture('keydown');
  assert.equal(tracker.isTyped(), true);
  now += TYPED_INPUT_WINDOW_MS;
  assert.equal(tracker.isTyped(), true);
  now += 1;
  assert.equal(tracker.isTyped(), false);
  tracker.onGesture('unknown-event');
  assert.equal(tracker.isTyped(), false);
  for (const gesture of INPUT_GESTURES) {
    tracker.onGesture(gesture);
    assert.equal(tracker.isTyped(), true);
  }
  tracker.reset();
  assert.equal(tracker.isTyped(), false);
});

test('focus reports are never typed input', () => {
  let now = 5000;
  const tracker = createTypedInputTracker(() => now);
  tracker.mark();
  assert.equal(isFocusReport('\x1b[I'), true);
  assert.equal(isFocusReport('\x1b[O'), true);
  assert.equal(isFocusReport('\x1b[O\x1b[I'), false);
  assert.equal(isFocusReport('i'), false);
  assert.equal(isFocusReport(undefined), false);
  assert.equal(isTypedInput('\x1b[I', tracker), false);
  assert.equal(isTypedInput('\x1b[O', tracker), false);
  assert.equal(isTypedInput('i', tracker), true);
  tracker.reset();
  assert.equal(isTypedInput('i', tracker), false);
});

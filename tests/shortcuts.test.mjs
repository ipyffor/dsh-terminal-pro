import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveShortcut } from '../src/client/shortcuts.js';

const ev = (code, mods = {}) => ({ code, ...mods });

test('only explicitly owned combos are consumed', () => {
  const shifted = { ctrlKey: true, shiftKey: true };
  assert.deepEqual(resolveShortcut(ev('KeyF', shifted)), { action: 'search', consume: true });
  assert.deepEqual(resolveShortcut(ev('KeyC', shifted)), { action: 'copy', consume: true });
  assert.deepEqual(resolveShortcut(ev('KeyV', shifted)), { action: 'paste', consume: true });
  assert.deepEqual(resolveShortcut(ev('KeyT', shifted)), { action: 'newTab', consume: true });
  assert.deepEqual(resolveShortcut(ev('KeyW', shifted)), { action: 'closeTab', consume: true });
  assert.deepEqual(resolveShortcut(ev('PageDown', shifted)), { action: 'nextTab', consume: true });
  assert.deepEqual(resolveShortcut(ev('PageUp', shifted)), { action: 'prevTab', consume: true });
  assert.deepEqual(resolveShortcut(ev('BracketRight', shifted)), { action: 'nextTab', consume: true });
  assert.deepEqual(resolveShortcut(ev('BracketLeft', shifted)), { action: 'prevTab', consume: true });
  assert.deepEqual(resolveShortcut(ev('Digit1', shifted)), { action: 'switchTab', index: 0, consume: true });
  assert.deepEqual(resolveShortcut(ev('Digit9', shifted)), { action: 'switchTab', index: 8, consume: true });
});

test('normal terminal input is never consumed', () => {
  assert.equal(resolveShortcut(ev('KeyC', { ctrlKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyW', { ctrlKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyF', { ctrlKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyV', { ctrlKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyT', { ctrlKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyI', { shiftKey: true })), null);
  assert.equal(resolveShortcut(ev('Escape')), null);
  assert.equal(resolveShortcut(ev('Digit0', { ctrlKey: true, shiftKey: true })), null);
});

test('modifier rules, IME and macOS meta handling', () => {
  const shifted = { ctrlKey: true, shiftKey: true };
  assert.equal(resolveShortcut(ev('KeyF', { ...shifted, altKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyF', { ...shifted, metaKey: true })), null);
  assert.equal(resolveShortcut(ev('KeyF', { ...shifted, isComposing: true })), null);
  assert.equal(resolveShortcut({ ...ev('KeyF', shifted), code: undefined }), null);
  assert.equal(resolveShortcut(null), null);
  const mac = { metaKey: true, shiftKey: true };
  assert.deepEqual(resolveShortcut(ev('KeyC', mac), true), { action: 'copy', consume: true });
  assert.equal(resolveShortcut(ev('KeyC', mac), false), null);
  assert.equal(resolveShortcut(ev('KeyC', shifted), true), null);
});

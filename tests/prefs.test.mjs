import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PREFS, createPrefsStore, loadPrefs, normalizePrefs, savePrefs,
} from '../src/client/prefs.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    dump: () => Object.fromEntries(map),
  };
}

test('defaults and normalization', () => {
  assert.deepEqual(normalizePrefs(undefined), { ...DEFAULT_PREFS });
  assert.deepEqual(normalizePrefs({ webgl: 'yes', scrollback: -5 }), {
    ...DEFAULT_PREFS, scrollback: 100,
  });
  assert.equal(normalizePrefs({ scrollback: 999999999 }).scrollback, 200000);
  assert.equal(normalizePrefs({ scrollback: 12.9 }).scrollback, 100);
  assert.equal(normalizePrefs({ scrollback: 1234.5 }).scrollback, 1234);
  assert.equal(normalizePrefs({ ligatures: true }).ligatures, true);
  assert.equal(normalizePrefs({}).fontFamily, null);
  assert.equal(normalizePrefs({}).fontSize, null);
  assert.equal(normalizePrefs({ fontFamily: '  JetBrains Mono  ' }).fontFamily, 'JetBrains Mono');
  assert.equal(normalizePrefs({ fontFamily: '' }).fontFamily, '');
  assert.equal(normalizePrefs({ fontFamily: 42 }).fontFamily, null);
  assert.equal(normalizePrefs({ fontSize: 4 }).fontSize, 8);
  assert.equal(normalizePrefs({ fontSize: 99 }).fontSize, 32);
  assert.equal(normalizePrefs({ fontSize: 15.9 }).fontSize, 15);
  assert.equal(normalizePrefs({ fontSize: '16' }).fontSize, null);
});

test('load and save survive corrupt data', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadPrefs(storage), { ...DEFAULT_PREFS });
  assert.equal(savePrefs(storage, { webgl: false, scrollback: 5000 }), true);
  assert.deepEqual(loadPrefs(storage), {
    ...DEFAULT_PREFS, webgl: false, scrollback: 5000,
  });
  storage.setItem('dsh-terminal-pro:prefs', '{not json');
  assert.deepEqual(loadPrefs(storage), { ...DEFAULT_PREFS });
});

test('store updates and resets', () => {
  const storage = memoryStorage();
  const store = createPrefsStore(storage);
  assert.equal(store.get().webgl, true);
  store.set({ webgl: false, images: true });
  assert.equal(store.get().webgl, false);
  assert.equal(store.get().images, true);
  assert.equal(JSON.parse(storage.getItem('dsh-terminal-pro:prefs')).images, true);
  store.reset();
  assert.deepEqual(store.get(), { ...DEFAULT_PREFS });
});

test('storage failures are ignored', () => {
  const broken = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
  };
  assert.deepEqual(loadPrefs(broken), { ...DEFAULT_PREFS });
  assert.equal(savePrefs(broken, DEFAULT_PREFS), false);
  const store = createPrefsStore(broken);
  assert.equal(store.set({ webgl: false }).webgl, false);
});

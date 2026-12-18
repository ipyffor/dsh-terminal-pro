import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TABS, addTab, loadTabs, newTabId, nextTabId, normalizeTabsState, removeTab,
  saveTabs, setActiveTab, tabsStorageKey, updateTab,
} from '../src/client/tabs.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

test('tab state normalization keeps valid unique entries', () => {
  const state = normalizeTabsState({
    tabs: [
      { id: 'a', terminalId: 't1', title: '  work  ', shellPath: '/bin/zsh' },
      { id: 'a', title: 'duplicate' },
      { id: '' },
      null,
      { id: 'b' },
    ],
    activeId: 'missing',
  });
  assert.deepEqual(state.tabs, [
    { id: 'a', terminalId: 't1', title: 'work', shellPath: '/bin/zsh' },
    { id: 'b' },
  ]);
  assert.equal(state.activeId, 'a');
});

test('tabs persist per session and clear when empty', () => {
  const storage = memoryStorage();
  const saved = saveTabs(storage, 's1', {
    tabs: [{ id: 'a', terminalId: 't1' }, { id: 'b' }],
    activeId: 'b',
  });
  assert.equal(saved.activeId, 'b');
  assert.equal(tabsStorageKey('s1'), 'dsh-terminal-pro:tabs:s1');
  assert.deepEqual(loadTabs(storage, 's1'), saved);
  assert.deepEqual(loadTabs(storage, 'other'), { tabs: [], activeId: undefined });
  saveTabs(storage, 's1', { tabs: [] });
  assert.equal(storage.getItem(tabsStorageKey('s1')), null);
});

test('addTab enforces the limit and activates the new tab', () => {
  let state = { tabs: [], activeId: undefined };
  for (let index = 0; index < MAX_TABS; index += 1) {
    const result = addTab(state, { id: `tab-${index}` });
    assert.equal(result.added, true);
    state = result.state;
  }
  assert.equal(state.tabs.length, MAX_TABS);
  assert.equal(state.activeId, `tab-${MAX_TABS - 1}`);
  const overflow = addTab(state, { id: 'extra' });
  assert.equal(overflow.added, false);
  assert.equal(overflow.state.tabs.length, MAX_TABS);
  assert.equal(addTab(state, { id: 'tab-0' }).added, false);
});

test('update, remove and active selection', () => {
  const initial = { tabs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], activeId: 'b' };
  const updated = updateTab(initial, 'a', { title: 'shell', terminalId: 't-a' });
  assert.equal(updated.changed, true);
  assert.deepEqual(updated.state.tabs[0], { id: 'a', title: 'shell', terminalId: 't-a' });
  assert.equal(updateTab(initial, 'missing', { title: 'x' }).changed, false);

  const removedActive = removeTab(initial, 'b');
  assert.equal(removedActive.removed, true);
  assert.deepEqual(removedActive.state.tabs.map((tab) => tab.id), ['a', 'c']);
  assert.equal(removedActive.state.activeId, 'c');
  const removedLast = removeTab({ tabs: [{ id: 'x' }], activeId: 'x' }, 'x');
  assert.deepEqual(removedLast.state, { tabs: [], activeId: undefined });

  assert.equal(setActiveTab(initial, 'c').state.activeId, 'c');
  assert.equal(setActiveTab(initial, 'c').changed, true);
  assert.equal(setActiveTab(initial, 'missing').changed, false);
  assert.equal(setActiveTab({ tabs: [{ id: 'x' }], activeId: 'x' }, 'x').changed, false);
});

test('nextTabId cycles and newTabId is non-empty', () => {
  const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(nextTabId(tabs, 'a', 1), 'b');
  assert.equal(nextTabId(tabs, 'c', 1), 'a');
  assert.equal(nextTabId(tabs, 'a', -1), 'c');
  assert.equal(nextTabId(tabs, 'missing', 1), 'b');
  assert.equal(nextTabId([], 'a', 1), undefined);
  assert.equal(typeof newTabId(), 'string');
  assert.ok(newTabId().length > 0);
});

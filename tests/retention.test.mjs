import test from 'node:test';
import assert from 'node:assert/strict';
import { createRetentionCoordinator } from '../src/client/retention.js';

function fakeSidebar(initial = []) {
  let snapshot = initial;
  const listeners = new Set();
  return {
    get openTabs() {
      return {
        getSnapshot: () => snapshot,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      };
    },
    set(next) { snapshot = next; for (const listener of listeners) listener(); },
    listenerCount: () => listeners.size,
  };
}

function setup(initial = [], own = []) {
  const calls = [];
  const errors = [];
  const sidebar = fakeSidebar(initial);
  const webTerminals = { retainTabs: (tabs) => calls.push(tabs) };
  const coordinator = createRetentionCoordinator({
    webTerminals,
    sidebarRight: sidebar,
    ownTabs: () => own,
    onError: (error) => errors.push(error),
  });
  return { calls, errors, sidebar, coordinator };
}

test('retention merges sidebar terminal tabs with our own tabs', () => {
  const { calls, sidebar, coordinator } = setup([
    { sessionId: 's1', tabId: 'side-1', contentId: 'c-side-1', kind: 'terminal' },
    { sessionId: 's1', tabId: 'file-1', contentId: 'c-file-1', kind: 'files' },
  ], [{ sessionId: 's1', tabId: 'pro-1', contentId: 'c-pro-1' }]);

  coordinator.attach();
  assert.deepEqual(calls.at(-1), [
    { sessionId: 's1', tabId: 'side-1', contentId: 'c-side-1' },
    { sessionId: 's1', tabId: 'pro-1', contentId: 'c-pro-1' },
  ]);

  sidebar.set([{ sessionId: 's1', tabId: 'side-2', contentId: 'c-side-2', kind: 'terminal' }]);
  assert.deepEqual(calls.at(-1), [
    { sessionId: 's1', tabId: 'side-2', contentId: 'c-side-2' },
    { sessionId: 's1', tabId: 'pro-1', contentId: 'c-pro-1' },
  ]);
});

test('retention deduplicates, filters invalid entries and keeps sidebar holds on detach', () => {
  const { calls, errors, sidebar, coordinator } = setup([
    { sessionId: 's1', tabId: 'side-1', contentId: 'c1', kind: 'terminal' },
    { sessionId: 's1', tabId: 'side-1', contentId: 'c1', kind: 'terminal' },
    { sessionId: 's1', tabId: 'bad', kind: 'terminal' },
    { sessionId: '', tabId: 'empty', contentId: 'c2', kind: 'terminal' },
  ], [{ sessionId: 's1', tabId: 'side-1', contentId: 'c1' }]);

  coordinator.attach();
  assert.deepEqual(calls.at(-1), [{ sessionId: 's1', tabId: 'side-1', contentId: 'c1' }]);

  coordinator.detach();
  assert.equal(sidebar.listenerCount(), 0);
  // Sidebar terminal stays held after our plugin detaches.
  assert.deepEqual(calls.at(-1), [{ sessionId: 's1', tabId: 'side-1', contentId: 'c1' }]);
  assert.deepEqual(errors, []);
});

test('retention tolerates a missing service and reports publish errors', () => {
  const errors = [];
  const missing = createRetentionCoordinator({
    webTerminals: {}, sidebarRight: undefined, ownTabs: () => [], onError: (error) => errors.push(error),
  });
  assert.doesNotThrow(() => missing.attach());
  assert.doesNotThrow(() => missing.sync());
  missing.detach();

  const bad = createRetentionCoordinator({
    webTerminals: { retainTabs: () => { throw new Error('publish failed'); } },
    sidebarRight: undefined,
    ownTabs: () => [{ sessionId: 's1', tabId: 't', contentId: 'c' }],
    onError: (error) => errors.push(error),
  });
  bad.attach();
  assert.match(String(errors.at(-1)), /publish failed/);
  bad.detach();
});

test('retention survives a throwing sidebar subscription', () => {
  const errors = [];
  const coordinator = createRetentionCoordinator({
    webTerminals: { retainTabs() {} },
    sidebarRight: { openTabs: { getSnapshot: () => [], subscribe: () => { throw new Error('sub failed'); } } },
    ownTabs: () => [],
    onError: (error) => errors.push(error),
  });
  assert.doesNotThrow(() => coordinator.attach());
  assert.match(String(errors[0]), /sub failed/);
  assert.doesNotThrow(() => coordinator.detach());
});

test('retention re-publishes the merged set after the sidebar listener clobbers it', async () => {
  const { calls, sidebar, coordinator } = setup([
    { sessionId: 's1', tabId: 'side-1', contentId: 'c-side', kind: 'terminal' },
  ], [{ sessionId: 's1', tabId: 'pro-1', contentId: 'c-pro' }]);
  coordinator.attach();
  // Simulate the built-in sidebar plugin's own listener running after ours.
  sidebar.openTabs.subscribe(() => {
    calls.push(sidebar.openTabs.getSnapshot()
      .filter((tab) => tab.kind === 'terminal')
      .map(({ sessionId, tabId, contentId }) => ({ sessionId, tabId, contentId })));
  });
  sidebar.set([{ sessionId: 's1', tabId: 'side-2', contentId: 'c-side-2', kind: 'terminal' }]);
  assert.deepEqual(calls.at(-1), [{ sessionId: 's1', tabId: 'side-2', contentId: 'c-side-2' }]);
  await Promise.resolve();
  assert.deepEqual(calls.at(-1), [
    { sessionId: 's1', tabId: 'side-2', contentId: 'c-side-2' },
    { sessionId: 's1', tabId: 'pro-1', contentId: 'c-pro' },
  ]);
  coordinator.detach();
});

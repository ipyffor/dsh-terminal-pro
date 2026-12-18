import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function proxy() {
  const fn = function () {};
  return new Proxy(fn, {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      return proxy();
    },
    apply() { return proxy(); },
    construct() { return proxy(); },
    set() { return true; },
  });
}

function loadBundle() {
  execFileSync(process.execPath, ['scripts/build-client.mjs'], { cwd: root, stdio: 'pipe' });
  const code = readFileSync(join(root, 'src/client.js'), 'utf8');
  let loaded;
  const documentProxy = proxy();
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const sandbox = {
    window: { __ModuleLoader__: { load(options) { loaded = options; } }, document: documentProxy },
    document: documentProxy,
    navigator: { platform: 'Linux', language: 'en', userAgent: 'Mozilla/5.0' },
    localStorage,
    console, setTimeout, clearTimeout, queueMicrotask, AbortController, URL,
    TextEncoder, TextDecoder, atob: globalThis.atob, btoa: globalThis.btoa,
    crypto: globalThis.crypto, performance: globalThis.performance,
    getComputedStyle: () => proxy(), requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'client.js' });
  return loaded;
}

const React = {
  createElement: (...args) => args,
  useState: (value) => [value, () => {}],
  useEffect() {}, useMemo: (fn) => fn(), useRef: (value) => ({ current: value }),
  useCallback: (fn) => fn, useSyncExternalStore: (_subscribe, get) => get(),
};

test('built bundle follows the DSH client module loader contract', () => {
  const loaded = loadBundle();
  assert.equal(loaded.id, 'dsh-terminal-pro');
  assert.equal(typeof loaded.factory, 'function');
  const module = loaded.factory((name) => {
    if (name === 'react') return React;
    throw new Error(`unexpected external require: ${name}`);
  });
  assert.deepEqual(Object.keys(module).sort(), ['apply', 'inject', 'name']);
  assert.equal(module.name, 'dsh-terminal-pro');
  assert.deepEqual([...module.inject], [
    'slots', 'locale', 'theme', 'webTerminals', 'sidebarRight', 'sessions', 'conversation',
  ]);
  assert.equal(typeof module.apply, 'function');
});

test('apply registers the conversation.view tab and locale dictionary through DSH services', () => {
  const loaded = loadBundle();
  const module = loaded.factory((name) => {
    if (name === 'react') return React;
    throw new Error(`unexpected external require: ${name}`);
  });
  const registrations = [];
  const localeRegisters = [];
  const effects = [];
  const provided = new Map();
  const initCalls = [];
  const binding = { sessionId: 's1', ctx: {} };
  const sessionInput = {
    focus() { initCalls.push(['focus']); },
    submit() { initCalls.push(['submit']); },
  };
  let themeListeners = 0;
  const ctx = {
    get(name) {
      if (name === 'slots') {
        return {
          inject: (_slot, fn) => { fn(); return () => {}; },
          register: (entry, component) => {
            registrations.push({ entry, component });
            return () => {};
          },
        };
      }
      if (name === 'locale') {
        return {
          register: (...args) => { localeRegisters.push(args); return () => {}; },
          getSnapshot: () => ({ active: 'en' }),
        };
      }
      if (name === 'theme') return { getTheme: () => ({}) };
      if (name === 'sessions') return { binding: (id) => (id === 's1' ? binding : undefined) };
      if (name === 'conversation') {
        return {
          input: {
            for: () => sessionInput,
            requestDraftInitialization: (_binding, options) => {
              initCalls.push(['requestDraftInitialization', options]);
              return 'applied';
            },
          },
        };
      }
      return undefined;
    },
    provide(name, value) { provided.set(name, value); },
    effect(fn) { const dispose = fn(); effects.push(dispose); return dispose; },
    on: () => { themeListeners += 1; return () => {}; },
  };
  module.apply(ctx);
  assert.equal(localeRegisters.length, 1);
  assert.equal(localeRegisters[0][0], 'dsh-terminal-pro');
  assert.equal(typeof localeRegisters[0][1], 'object');
  assert.equal(registrations.length, 1);
  const { entry, component } = registrations[0];
  assert.equal(entry.name, 'conversation.view');
  assert.equal(entry.id, 'dsh-terminal-pro');
  assert.equal(entry.order, 13);
  assert.equal(entry.label(), 'Terminal Pro');
  assert.equal(typeof component, 'function');
  const service = provided.get('terminalPro');
  assert.equal(typeof service?.sendToInput, 'function');
  const sendResult = service.sendToInput('s1', 'hello', { submit: true, focus: true });
  assert.equal(sendResult.ok, true);
  assert.equal(sendResult.result, 'applied');
  assert.equal(sendResult.submitted, true);
  assert.deepEqual(JSON.parse(JSON.stringify(initCalls)), [
    ['requestDraftInitialization', { prompt: 'hello', whenDraftExists: 'append' }],
    ['focus'],
    ['submit'],
  ]);
  // Unmounting must dispose every effect without throwing.
  for (const dispose of effects) {
    if (typeof dispose === 'function') assert.doesNotThrow(() => dispose());
  }
});

test('apply is inert when the DSH slot service is missing', () => {
  const loaded = loadBundle();
  const module = loaded.factory(() => React);
  assert.doesNotThrow(() => module.apply({
    get: () => undefined, provide() {}, effect(fn) { fn(); }, on: () => () => {},
  }));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatApi, normalizeChatText } from '../src/client/chatApi.js';

function harness(overrides = {}) {
  const calls = [];
  const binding = { sessionId: 's1', ctx: { tag: 'session-context' } };
  const input = {
    focus() { calls.push(['focus']); },
    submit(...args) { calls.push(['submit', ...args]); },
    ...overrides.input,
  };
  const inputResolver = {
    for(actx) { calls.push(['for', actx]); return overrides.input === null ? undefined : input; },
    requestDraftInitialization(b, options) {
      calls.push(['requestDraftInitialization', b, options]);
      if (overrides.requestError !== undefined) throw overrides.requestError;
      return overrides.result ?? 'applied';
    },
    ...overrides.inputResolver,
  };
  const sessions = {
    binding(id) {
      calls.push(['binding', id]);
      if (overrides.bindingError !== undefined) throw overrides.bindingError;
      return overrides.binding === null ? undefined : binding;
    },
  };
  const conversation = { input: overrides.conversationInput === null ? undefined : inputResolver };
  const api = createChatApi({
    getSessions: () => (overrides.noSessions ? undefined : sessions),
    getConversation: () => (overrides.noConversation ? undefined : conversation),
  });
  return { api, calls, binding, input, sessions, conversation };
}

test('normalizeChatText normalizes CRLF and CR to LF', () => {
  assert.equal(normalizeChatText('a\r\nb\rc\n'), 'a\nb\nc\n');
});

test('default sendToInput appends plain text without submit or focus', () => {
  const h = harness();
  const result = h.api.sendToInput('s1', 'hello');
  assert.deepEqual(result, { ok: true, result: 'applied', submitted: false });
  assert.deepEqual(h.calls, [
    ['binding', 's1'],
    ['for', h.binding.ctx],
    ['requestDraftInitialization', h.binding, { prompt: 'hello', whenDraftExists: 'append' }],
  ]);
});

test('sendToInput normalizes line endings before appending', () => {
  const h = harness();
  const result = h.api.sendToInput('s1', 'line1\r\nline2\rline3');
  assert.equal(result.ok, true);
  const init = h.calls.find((call) => call[0] === 'requestDraftInitialization');
  assert.deepEqual(init[2], { prompt: 'line1\nline2\nline3', whenDraftExists: 'append' });
});

test('submit and focus options trigger official input actions after insertion', () => {
  const h = harness();
  const result = h.api.sendToInput('s1', 'ship it', { submit: true, focus: true });
  assert.deepEqual(result, { ok: true, result: 'applied', submitted: true });
  assert.deepEqual(h.calls.slice(-2), [['focus'], ['submit']]);
  assert.equal(h.calls.filter((call) => call[0] === 'submit').length, 1);
});

test('blocked draft does not focus or submit', () => {
  const h = harness({ result: 'blocked' });
  const result = h.api.sendToInput('s1', 'hello', { submit: true, focus: true });
  assert.deepEqual(result, { ok: false, result: 'blocked', submitted: false, reason: 'blocked' });
  assert.equal(h.calls.some((call) => call[0] === 'focus' || call[0] === 'submit'), false);
});

test('preserved draft returns a non-ok result without side effects', () => {
  const h = harness({ result: 'preserved' });
  const result = h.api.sendToInput('s1', 'hello', { submit: true });
  assert.deepEqual(result, { ok: false, result: 'preserved', submitted: false });
  assert.equal(h.calls.some((call) => call[0] === 'submit'), false);
});

test('invalid arguments are rejected before touching session services', () => {
  const h = harness();
  assert.deepEqual(h.api.sendToInput('', 'hello'), {
    ok: false, result: 'invalid', submitted: false, reason: 'invalid-session',
  });
  assert.deepEqual(h.api.sendToInput('s1', 123), {
    ok: false, result: 'invalid', submitted: false, reason: 'invalid-text',
  });
  assert.deepEqual(h.api.sendToInput('s1', ' \n\t '), {
    ok: false, result: 'invalid', submitted: false, reason: 'invalid-text',
  });
  assert.equal(h.calls.length, 0);
});

test('missing binding or missing DSH services return structured failures', () => {
  const noBinding = harness({ binding: null });
  assert.deepEqual(noBinding.api.sendToInput('s1', 'hello'), {
    ok: false, result: 'unavailable', submitted: false, reason: 'session-unavailable',
  });

  const noSessions = harness({ noSessions: true });
  assert.deepEqual(noSessions.api.sendToInput('s1', 'hello'), {
    ok: false, result: 'unavailable', submitted: false, reason: 'missing-service',
  });

  const noConversation = harness({ noConversation: true });
  assert.deepEqual(noConversation.api.sendToInput('s1', 'hello'), {
    ok: false, result: 'unavailable', submitted: false, reason: 'missing-service',
  });
});

test('service exceptions are converted into failures', () => {
  const bindingError = harness({ bindingError: new Error('boom') });
  assert.deepEqual(bindingError.api.sendToInput('s1', 'hello'), {
    ok: false, result: 'unavailable', submitted: false, reason: 'internal',
  });

  const requestError = harness({ requestError: new Error('boom') });
  assert.deepEqual(requestError.api.sendToInput('s1', 'hello'), {
    ok: false, result: 'unavailable', submitted: false, reason: 'internal',
  });
});

test('submit failures never throw or misreport submission', () => {
  const throwing = harness({ input: { submit() { throw new Error('nope'); } } });
  assert.deepEqual(throwing.api.sendToInput('s1', 'hello', { submit: true }), {
    ok: true, result: 'applied', submitted: false, reason: 'submit-failed',
  });

  const missing = harness({ input: { submit: undefined } });
  assert.deepEqual(missing.api.sendToInput('s1', 'hello', { submit: true }), {
    ok: true, result: 'applied', submitted: false, reason: 'submit-unavailable',
  });
});

test('non-object options fall back to defaults', () => {
  const h = harness();
  assert.equal(h.api.sendToInput('s1', 'hello', null).submitted, false);
  assert.equal(h.calls.some((call) => call[0] === 'submit'), false);
});

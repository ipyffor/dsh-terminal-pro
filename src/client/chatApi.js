// Cross-plugin API: append plain text to a DSH session's chat composer.
// Pure module (no React/DOM) so it can be unit-tested and reused by the bundle.

export const CHAT_API_SERVICE = 'terminalPro';

export function normalizeChatText(text) {
  return text.replace(/\r\n?/g, '\n');
}

function failure(result, reason) {
  const out = { ok: false, result, submitted: false };
  if (reason !== undefined) out.reason = reason;
  return out;
}

/**
 * Create the `terminalPro` service API.
 *
 * `getSessions` / `getConversation` are lazy getters so the service stays
 * usable if DSH services appear or are replaced after apply().
 */
export function createChatApi({ getSessions, getConversation } = {}) {
  function sendToInput(sessionId, text, options) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      return failure('invalid', 'invalid-session');
    }
    if (typeof text !== 'string') return failure('invalid', 'invalid-text');
    const normalized = normalizeChatText(text);
    if (normalized.trim().length === 0) return failure('invalid', 'invalid-text');

    const opts = options !== null && typeof options === 'object' && !Array.isArray(options)
      ? options : {};
    const sessions = typeof getSessions === 'function' ? getSessions() : undefined;
    const conversation = typeof getConversation === 'function' ? getConversation() : undefined;
    const inputResolver = conversation?.input;
    if (typeof sessions?.binding !== 'function'
      || typeof inputResolver?.for !== 'function'
      || typeof inputResolver?.requestDraftInitialization !== 'function') {
      return failure('unavailable', 'missing-service');
    }

    let binding;
    let input;
    try {
      binding = sessions.binding(sessionId);
      if (binding === undefined || binding === null) {
        return failure('unavailable', 'session-unavailable');
      }
      input = inputResolver.for(binding.ctx);
      if (input === undefined || input === null) {
        return failure('unavailable', 'session-unavailable');
      }
    } catch {
      return failure('unavailable', 'internal');
    }

    let result;
    try {
      result = inputResolver.requestDraftInitialization(binding, {
        prompt: normalized,
        whenDraftExists: 'append',
      });
    } catch {
      return failure('unavailable', 'internal');
    }

    if (result === 'blocked') return failure('blocked', 'blocked');
    if (result === 'preserved') return failure('preserved');
    if (result !== 'applied') return failure('unavailable', 'internal');

    if (opts.focus === true) {
      try { input.focus?.(); } catch { /* focus is best-effort */ }
    }

    let submitted = false;
    if (opts.submit === true) {
      if (typeof input.submit !== 'function') {
        return { ok: true, result: 'applied', submitted: false, reason: 'submit-unavailable' };
      }
      try {
        input.submit();
        submitted = true;
      } catch {
        return { ok: true, result: 'applied', submitted: false, reason: 'submit-failed' };
      }
    }
    return { ok: true, result: 'applied', submitted };
  }

  return { sendToInput };
}

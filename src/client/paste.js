export const PASTE_CHUNK_BYTES = 8192;

const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : undefined;

function byteLength(text) {
  if (encoder !== undefined) return encoder.encode(text).length;
  return text.length * 3;
}

/**
 * Split paste text into chunks of at most maxBytes UTF-8 bytes without
 * splitting a surrogate pair. Returns the original text when it already fits.
 */
export function chunkPaste(text, maxBytes = PASTE_CHUNK_BYTES) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const limit = Math.max(4, Math.trunc(maxBytes) || PASTE_CHUNK_BYTES);
  if (byteLength(text) <= limit) return [text];
  const chunks = [];
  let chunk = '';
  let chunkBytes = 0;
  for (const char of text) {
    const bytes = byteLength(char);
    if (chunkBytes + bytes > limit && chunk.length > 0) {
      chunks.push(chunk);
      chunk = '';
      chunkBytes = 0;
    }
    chunk += char;
    chunkBytes += bytes;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

export function* zipPasteChunks(text, maxBytes = PASTE_CHUNK_BYTES) {
  for (const chunk of chunkPaste(text, maxBytes)) yield chunk;
}

/**
 * Build the ordered writes for a paste. Bracketed paste wraps the whole
 * payload once (start marker before the first chunk, end marker after the
 * last), matching what the emulator advertises; chunks stay UTF-8 bounded.
 */
export function pasteWrites(text, { bracketed = false, maxBytes = PASTE_CHUNK_BYTES } = {}) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const chunks = chunkPaste(text, maxBytes);
  if (!bracketed) return chunks;
  const first = `\x1b[200~${chunks[0]}`;
  if (chunks.length === 1) return [`${first}\x1b[201~`];
  return [first, ...chunks.slice(1, -1), `${chunks[chunks.length - 1]}\x1b[201~`];
}

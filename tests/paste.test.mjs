import test from 'node:test';
import assert from 'node:assert/strict';
import { PASTE_CHUNK_BYTES, chunkPaste, zipPasteChunks } from '../src/client/paste.js';

test('small paste is returned unchanged', () => {
  assert.deepEqual(chunkPaste('hello'), ['hello']);
  assert.deepEqual(chunkPaste(''), []);
  assert.deepEqual(chunkPaste(undefined), []);
});

test('chunks respect the UTF-8 byte budget and keep surrogate pairs', () => {
  assert.equal(PASTE_CHUNK_BYTES, 8192);
  const text = 'a'.repeat(10) + '😀' + 'b'.repeat(10);
  const chunks = chunkPaste(text, 12);
  assert.equal(chunks.join(''), text);
  for (const chunk of chunks) {
    assert.ok(new TextEncoder().encode(chunk).length <= 12);
    assert.equal(/[\uD800-\uDBFF]$/.test(chunk), false);
  }
  assert.equal(zipPasteChunks(text, 12).next().value, chunks[0]);
});

test('a single character larger than the budget still produces a chunk', () => {
  assert.deepEqual(chunkPaste('😀', 2), ['😀']);
});

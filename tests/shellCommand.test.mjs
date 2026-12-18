import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OSC_CODE,
  POSIX_SCRIPT,
  FISH_SCRIPT,
  buildSourceLine,
  encodePayload,
  parsePayload,
  randomToken,
  scriptFor,
} from '../src/client/shellCommand.js';

// ---------------------------------------------------------------------------
// randomToken
// ---------------------------------------------------------------------------

test('randomToken returns 16 hex chars', () => {
  const t1 = randomToken();
  const t2 = randomToken();
  assert.match(t1, /^[0-9a-f]{16}$/);
  assert.match(t2, /^[0-9a-f]{16}$/);
  assert.notEqual(t1, t2);
});

// ---------------------------------------------------------------------------
// scriptFor
// ---------------------------------------------------------------------------

test('scriptFor maps common POSIX shells', () => {
  for (const path of ['/bin/sh', '/bin/bash', '/usr/bin/zsh', '/bin/dash', '/bin/ksh']) {
    const script = scriptFor(path);
    assert.equal(script.kind, 'posix', path);
    assert.equal(script.content, POSIX_SCRIPT);
  }
});

test('scriptFor maps fish', () => {
  const script = scriptFor('/usr/local/bin/fish');
  assert.equal(script.kind, 'fish');
  assert.equal(script.content, FISH_SCRIPT);
});

test('scriptFor returns undefined for unsupported shells', () => {
  assert.equal(scriptFor('/usr/bin/pwsh'), undefined);
  assert.equal(scriptFor('C:\\Windows\\System32\\cmd.exe'), undefined);
  assert.equal(scriptFor('/bin/csh'), undefined);
  assert.equal(scriptFor('/bin/tcsh'), undefined);
  assert.equal(scriptFor(undefined), undefined);
  assert.equal(scriptFor(''), undefined);
});

// ---------------------------------------------------------------------------
// buildSourceLine
// ---------------------------------------------------------------------------

test('buildSourceLine produces a single POSIX line', () => {
  const line = buildSourceLine({ shellPath: '/bin/bash', token: 'abc123', clear: false });
  assert.ok(typeof line === 'string');
  assert.ok(line.includes('base64 -d > '));
  assert.ok(line.includes('DSH_TP_TOKEN=abc123 . '));
  assert.ok(!line.includes('&& clear'));
});

test('buildSourceLine appends && clear when clear is true', () => {
  const line = buildSourceLine({ shellPath: '/bin/sh', token: 'tok', clear: true });
  assert.ok(line.endsWith('&& clear'));
});

test('buildSourceLine uses fish syntax for fish', () => {
  const line = buildSourceLine({ shellPath: '/bin/fish', token: 'tok', clear: false });
  assert.ok(line.includes('set -gx DSH_TP_TOKEN tok; source '));
});

test('buildSourceLine returns undefined for unsupported shells', () => {
  assert.equal(buildSourceLine({ shellPath: '/bin/pwsh', token: 't', clear: false }), undefined);
});

test('buildSourceLine embeds the script base64 (no raw quotes)', () => {
  const line = buildSourceLine({ shellPath: '/bin/zsh', token: 't', clear: false });
  // Extract the base64 payload between the first pair of single quotes.
  const match = line.match(/'([^']+)'/);
  assert.ok(match, 'expected a quoted base64 payload');
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  assert.ok(decoded.includes('dsh-send()'));
  assert.ok(decoded.includes('7777'));
});

// ---------------------------------------------------------------------------
// encodePayload / parsePayload
// ---------------------------------------------------------------------------

test('encodePayload produces token;submit;base64', () => {
  const p = encodePayload({ token: 'abc', submit: false, text: 'hello' });
  assert.equal(p, `abc;0;${Buffer.from('hello', 'utf8').toString('base64')}`);
});

test('encodePayload sets submit flag', () => {
  const p = encodePayload({ token: 'abc', submit: true, text: 'hi' });
  assert.ok(p.startsWith('abc;1;'));
});

test('parsePayload round-trips encodePayload', () => {
  const original = { token: 'tok123', submit: true, text: 'hello world\n你好' };
  const parsed = parsePayload(encodePayload(original));
  assert.deepEqual(parsed, original);
});

test('parsePayload rejects malformed input', () => {
  assert.equal(parsePayload(''), undefined);
  assert.equal(parsePayload('a;b'), undefined);
  assert.equal(parsePayload('a;b;c;d'), undefined);
  assert.equal(parsePayload(';0;abc'), undefined);
  assert.equal(parsePayload('abc;2;abc'), undefined);
  assert.equal(parsePayload(null), undefined);
  assert.equal(parsePayload(undefined), undefined);
  assert.equal(parsePayload(42), undefined);
});

test('parsePayload rejects invalid base64', () => {
  assert.equal(parsePayload('tok;0;!!!not-base64!!!'), undefined);
});

test('parsePayload handles unicode text', () => {
  const original = { token: 'tok', submit: false, text: '中文 \u{1F600}' };
  const parsed = parsePayload(encodePayload(original));
  assert.deepEqual(parsed, original);
});

// ---------------------------------------------------------------------------
// OSC_CODE constant
// ---------------------------------------------------------------------------

test('OSC_CODE is 7777', () => {
  assert.equal(OSC_CODE, 7777);
});

test('POSIX_SCRIPT runs in bash and emits valid OSC 7777 records', (t) => {
  const probe = spawnSync('bash', ['-c', 'command -v bash']);
  if (probe.status !== 0) { t.skip('bash not available'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'dsh-tp-'));
  try {
    const script = POSIX_SCRIPT.replace('> /dev/tty', '>> "$OSC_OUT"');
    const file = join(dir, 'script.sh');
    writeFileSync(file, script);
    const out = join(dir, 'out.bin');
    const res = spawnSync('bash', ['-c', `source "${file}" && printf 'arg text' | dsh-send && dsh-send -s "submit me"`], {
      env: { ...process.env, DSH_TP_TOKEN: 'tok123', OSC_OUT: out },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    const raw = readFileSync(out, 'utf8');
    const records = raw.split('\u0007').filter((item) => item.length > 0);
    assert.equal(records.length, 2);
    const parsed = records.map((item) => parsePayload(item.replace(/^\u001b\]7777;/, '')));
    assert.deepEqual(parsed[0], { token: 'tok123', submit: false, text: 'arg text' });
    assert.deepEqual(parsed[1], { token: 'tok123', submit: true, text: 'submit me' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

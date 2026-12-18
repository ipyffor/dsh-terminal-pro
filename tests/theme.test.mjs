import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFontOptions, buildTerminalOptions, buildTerminalTheme, resolveFontFamily, resolveFontSize,
} from '../src/client/theme.js';

test('theme reads CSS variables with fallbacks', () => {
  const theme = buildTerminalTheme((name) => {
    if (name === '--dsw-alias-bg-base') return '#101010';
    if (name === '--terminal-cursor') return '#ff0000';
    return '';
  });
  assert.equal(theme.background, '#101010');
  assert.equal(theme.cursor, '#ff0000');
  assert.equal(theme.foreground, '#c9d1d9');
  assert.equal(theme.brightWhite, '#f0f6fc');

  const throwing = buildTerminalTheme(() => { throw new Error('no dom'); });
  assert.equal(throwing.background, '#0d1117');
});

test('terminal options clamp font sizes and map prefs', () => {
  const snapshot = { fontSizes: { terminal: 99 }, fontFamilies: { terminal: 'JetBrains Mono' } };
  const options = buildTerminalOptions(snapshot, {
    cursorBlink: false, macOptionIsMeta: true, scrollback: 5000,
  });
  assert.equal(options.fontSize, 20);
  assert.equal(options.fontFamily, 'JetBrains Mono');
  assert.equal(options.scrollback, 5000);
  assert.equal(options.cursorBlink, false);
  assert.equal(options.macOptionIsMeta, true);
  assert.equal(options.minimumContrastRatio, 4.5);
  assert.equal(options.allowProposedApi, false);

  const fallback = buildTerminalOptions(undefined, { scrollback: -10 });
  assert.equal(fallback.fontSize, 13);
  assert.equal(fallback.scrollback, 100);
  assert.match(fallback.fontFamily, /monospace/);

  const custom = buildTerminalOptions(snapshot, {
    fontFamily: 'Fira Code', fontSize: 22, scrollback: 5000,
  });
  assert.equal(custom.fontFamily, 'Fira Code');
  assert.equal(custom.fontSize, 22);
  assert.equal(buildTerminalOptions(snapshot, { fontFamily: '' }).fontFamily.match(/monospace/) !== null, true);
  assert.equal(resolveFontFamily(snapshot, { fontFamily: 42 }), 'JetBrains Mono');
  assert.equal(resolveFontSize(snapshot, { fontSize: null }), 20);
  assert.equal(resolveFontSize(snapshot, { fontSize: 4 }), 8);
  assert.equal(resolveFontSize(snapshot, { fontSize: 99 }), 32);
});

test('applyFontOptions updates only font fields', () => {
  const terminal = { options: { fontSize: 12, fontFamily: 'old' } };
  applyFontOptions(terminal, { fontSizes: { terminal: 16 }, fontFamilies: { terminal: 'Mono' } });
  assert.equal(terminal.options.fontSize, 16);
  assert.equal(terminal.options.fontFamily, 'Mono');
  applyFontOptions(
    terminal,
    { fontSizes: { terminal: 16 }, fontFamilies: { terminal: 'Mono' } },
    { fontFamily: 'Fira Code', fontSize: 19 },
  );
  assert.equal(terminal.options.fontSize, 19);
  assert.equal(terminal.options.fontFamily, 'Fira Code');
});

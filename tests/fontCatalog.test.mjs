import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectDocumentFonts, loadFontCatalog, normalizeFontFamily, uniqueSortedFamilies,
} from '../src/client/fontCatalog.js';

test('font family normalization strips quotes and whitespace', () => {
  assert.equal(normalizeFontFamily('  "JetBrains Mono"  '), 'JetBrains Mono');
  assert.equal(normalizeFontFamily("'Fira Code'"), 'Fira Code');
  assert.equal(normalizeFontFamily('   '), '');
  assert.equal(normalizeFontFamily(42), '');
  assert.equal(normalizeFontFamily(undefined), '');
});

test('families are deduplicated case-insensitively and sorted', () => {
  assert.deepEqual(
    uniqueSortedFamilies(['Mono', 'mono', '"Mono"', 'Arial', '', null, 'Cascadia Code']),
    ['Arial', 'Cascadia Code', 'Mono'],
  );
});

test('document fonts include plugin @font-face families', () => {
  const fontSet = {
    forEach(callback) {
      callback({ family: '"JetBrains Mono"' });
      callback({ family: 'DSH Icons' });
      callback({ family: 'jetbrains mono' });
    },
  };
  assert.deepEqual(collectDocumentFonts(fontSet), ['DSH Icons', 'JetBrains Mono']);
  const iterable = [{ family: 'Mono' }, { family: 'Arial' }];
  assert.deepEqual(collectDocumentFonts(iterable), ['Arial', 'Mono']);
  assert.deepEqual(collectDocumentFonts({ forEach() { throw new Error('bad'); } }), []);
  assert.deepEqual(collectDocumentFonts(undefined), []);
});

test('loadFontCatalog reads plugin fonts and system fonts', async () => {
  const doc = { fonts: { forEach(cb) { cb({ family: 'Plugin Mono' }); } } };
  const win = {
    queryLocalFonts: async function query() {
      assert.equal(this, win);
      return [{ family: 'System Sans' }, { family: 'system mono' }, { family: 'System Sans' }];
    },
  };
  assert.deepEqual(await loadFontCatalog({ doc, win }), {
    system: ['system mono', 'System Sans'],
    plugin: ['Plugin Mono'],
    systemSupported: true,
  });
});

test('loadFontCatalog degrades safely when the API is missing or denied', async () => {
  const doc = { fonts: { forEach(cb) { cb({ family: 'Plugin Mono' }); } } };
  assert.deepEqual(await loadFontCatalog({ doc, win: {} }), {
    system: [], plugin: ['Plugin Mono'], systemSupported: false,
  });
  const denied = await loadFontCatalog({
    doc,
    win: { queryLocalFonts: async () => { throw new Error('permission denied'); } },
  });
  assert.deepEqual(denied.system, []);
  assert.deepEqual(denied.plugin, ['Plugin Mono']);
  assert.equal(denied.systemSupported, true);
  assert.equal(denied.systemError, 'permission denied');
  const weird = await loadFontCatalog({ doc, win: { queryLocalFonts: async () => null } });
  assert.deepEqual(weird.system, []);
});

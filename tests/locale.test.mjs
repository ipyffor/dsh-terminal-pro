import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DICTS, LOCALE_NS, makeT, resolveLocaleTag, translate,
} from '../src/client/locale.js';

test('locale namespace and dictionaries are consistent', () => {
  assert.equal(LOCALE_NS, 'dsh-terminal-pro');
  const keys = Object.keys(DICTS.en).sort();
  assert.deepEqual(Object.keys(DICTS.zh).sort(), keys);
  for (const key of keys) {
    assert.equal(typeof DICTS.en[key], 'string');
    assert.equal(typeof DICTS.zh[key], 'string');
    assert.ok(DICTS.en[key].length > 0);
    assert.ok(DICTS.zh[key].length > 0);
  }
});

test('JSON locale files mirror JS dictionaries', () => {
  const root = new URL('../locale/', import.meta.url);
  for (const lang of ['en', 'zh']) {
    const json = JSON.parse(readFileSync(fileURLToPath(new URL(`${lang}.json`, root)), 'utf8'));
    assert.deepEqual(json, DICTS[lang]);
  }
});

test('resolveLocaleTag handles exact, region and unknown tags', () => {
  assert.equal(resolveLocaleTag('zh'), 'zh');
  assert.equal(resolveLocaleTag('zh-CN'), 'zh');
  assert.equal(resolveLocaleTag('EN-us'), 'en');
  assert.equal(resolveLocaleTag('fr-FR'), 'en');
  assert.equal(resolveLocaleTag(''), 'en');
  assert.equal(resolveLocaleTag(undefined), 'en');
});

test('translate interpolates params and falls back', () => {
  assert.equal(
    translate('zh-CN', 'view.status.connected', { shell: 'zsh', cols: 120, rows: 40 }),
    '已连接 · zsh · 120×40',
  );
  assert.equal(translate('en', 'view.tab'), 'Terminal Pro');
  assert.equal(translate('fr', 'view.tab'), 'Terminal Pro');
  assert.equal(translate('en', 'missing.key'), 'missing.key');
  assert.equal(translate('en', 'view.tabLimit', { max: 16 }), 'Tab limit reached (16)');
});

test('makeT binds a dynamic locale getter', () => {
  let tag = 'en';
  const t = makeT(() => tag);
  assert.equal(t('view.tab'), 'Terminal Pro');
  tag = 'zh';
  assert.equal(t('view.tab'), '终端 Pro');
});

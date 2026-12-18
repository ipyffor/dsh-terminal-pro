import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

test('package manifest declares the DSH host and client entry points', () => {
  assert.equal(pkg.name, 'dsh-terminal-pro');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.exports['.'], './src/host/index.js');
  assert.equal(pkg.exports['./client'].default, './src/client.js');
  assert.equal(pkg.exports['./client'].types, './src/client.d.ts');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  for (const dep of [
    '@deepseek-ai/dsh-api-gateway',
    '@deepseek-ai/dsh-api-remotes',
    '@deepseek-ai/dsh-api-session-controller',
    '@deepseek-ai/dsh-api-terminal-controller',
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-theme',
    '@deepseek-ai/dsh-client-ui-sidebar-right',
  ]) {
    assert.ok(pkg.dsh.client.inject.includes(dep), `missing client inject: ${dep}`);
  }
  assert.ok(existsSync(join(root, pkg.exports['.'])));
  assert.ok(existsSync(join(root, pkg.exports['./client'].default)));
  assert.ok(existsSync(join(root, pkg.exports['./client'].types)));
  assert.ok(existsSync(join(root, pkg.dsh.bundle.patch)));
});

test('host entry is a resolvable, inert Cordis anchor', async () => {
  const host = await import('../src/host/index.js');
  assert.equal(host.name, 'dsh-terminal-pro');
  assert.equal(typeof host.apply, 'function');
  assert.doesNotThrow(() => host.apply());
});

test('cordis patch registers the plugin id', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /id:\s*dsh-terminal-pro/);
  assert.match(patch, /name:\s*dsh-terminal-pro/);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('Cursor cloud environment matches packageManager Bun version and uses frozen lockfile', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const match = /^bun@(.+)$/.exec(pkg.packageManager ?? '');
  assert.ok(match, 'package.json packageManager must pin bun@<version>');
  const bunVersion = match[1];
  const cursorEnv = JSON.parse(readFileSync('.cursor/environment.json', 'utf8'));
  assert.ok(cursorEnv.install.includes(`"${bunVersion}"`), `.cursor/environment.json must check bun ${bunVersion}`);
  assert.ok(cursorEnv.install.includes(`bun-v${bunVersion}`), `.cursor/environment.json must install bun-v${bunVersion}`);
  assert.ok(cursorEnv.install.includes('bun install --frozen-lockfile'), '.cursor/environment.json must use --frozen-lockfile');
});

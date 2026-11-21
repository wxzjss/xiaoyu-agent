#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = mkdtempSync(join(tmpdir(), 'publish-post-scan-'));
try {
  const srcDir = join(root, 'src');
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, 'payload.mjs'), 'export const ok = true;\n', 'utf8');
  const clean = spawnSync(process.execPath, ['scripts/publish.mjs', '--scan-dir', root], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(clean.status, 0, clean.stderr || clean.stdout);

  writeFileSync(join(srcDir, 'payload.mjs'), 'const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456";\n', 'utf8');
  const leaked = spawnSync(process.execPath, ['scripts/publish.mjs', '--scan-dir', root], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(leaked.status, 1, 'scanner must reject a secret in the scanned tree');
  assert.match(leaked.stderr, /gh-token/);
  assert.doesNotMatch(leaked.stderr, /ABCDEFGHIJKLMNOPQRSTUVWXYZ123456/);
  console.log('通过：指定目录中的敏感内容会被检出但不写入日志，干净目录通过');
} finally {
  rmSync(root, { recursive: true, force: true });
}

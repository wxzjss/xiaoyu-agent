import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTempDir } from './_tmp.mjs';

const root = makeTempDir('xy-release-assets-test-');
mkdirSync(join(root, 'scripts'));
mkdirSync(join(root, 'dist', 'installer'), { recursive: true });
writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.0.1' }));
const sources = ['release.mjs', 'release-assets.mjs'];
for (const file of sources) {
  copyFileSync(fileURLToPath(new URL(file, import.meta.url)), join(root, 'scripts', file));
}

const commit = 'a'.repeat(40);
function run(file, mode, ...args) {
  const code = `
    const commit = process.env.XY_TEST_COMMIT;
    let uploads = 0;
    globalThis.fetch = async (url, options = {}) => {
      const method = options.method || 'GET';
      console.log('HTTP', method);
      const draft = { id: 12, tag_name: 'v0.0.1', target_commitish: commit, assets: [], draft: true };
      if (method === 'GET') {
        if (url.endsWith('/commits/' + commit)) return Response.json({ sha: commit });
        if (url.endsWith('/git/ref/tags/v0.0.1')) {
          if (process.env.XY_TEST_MODE === 'wrong-tag') return Response.json({});
          return new Response(null, { status: 404 });
        }
        if (url.endsWith('/commits/v0.0.1')) return Response.json({ sha: 'b'.repeat(40) });
        if (url.includes('/releases?per_page=100')) {
          if (process.env.XY_TEST_MODE === 'duplicate') {
            /* 【2026-12-23 草稿续传后】同名冲突不再整单拒绝：已上传且尺寸一致的附件
             * 在 /releases 列表里找到草稿后会被跳过；其余附件继续上传。
             * 这里故意给一个同名但尺寸不一致的已上传附件，期望实现删掉它再重传，
             * 而不是旧口径的「已有同名附件」整单失败。 */
            const dup = { ...draft, assets: [{ id: 99, name: 'XiaoyuAgent-0.0.1-Setup-x64.exe', state: 'uploaded', size: 999 }] };
            return Response.json([dup]);
          }
          return Response.json([]);
        }
        if (url.endsWith('/releases/tags/v0.0.1')) {
          return Response.json(draft);
        }
        return new Response(null, { status: 404 });
      }
      if (method === 'POST' && url.startsWith('https://api.github.com/')) {
        const body = JSON.parse(options.body);
        if (body.draft !== true || body.target_commitish !== commit) throw new Error('Expected draft pinned to commit');
        return Response.json(draft);
      }
      if (method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (method === 'POST' && url.startsWith('https://uploads.github.com/')) {
        let size = 0;
        for await (const chunk of options.body) size += chunk.length;
        uploads++;
        if (process.env.XY_TEST_MODE === 'failure' && uploads >= 2) {
          return new Response('{}', { status: 500 });
        }
        return Response.json({ state: 'uploaded', size });
      }
      if (method === 'PATCH' && JSON.parse(options.body).draft === false) {
        return Response.json({ ...draft, draft: false });
      }
      throw new Error('Unexpected request: ' + method);
    };
    await import(process.argv[1]);`;
  const flags = file === 'release.mjs' ? ['--commit', commit, '--mobile-version', '0.0.2', ...args] : args;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code, '--', './scripts/' + file, ...flags], {
    cwd: root, encoding: 'utf8', timeout: 5000,
    env: { ...process.env, GITHUB_TOKEN: 'synthetic-test-token', XY_TEST_MODE: mode, XY_TEST_COMMIT: commit },
  });
}

for (const file of sources) {
  const missing = run(file, 'missing');
  assert.equal(missing.status, 1, missing.stderr);
  assert.doesNotMatch(missing.stdout, /HTTP/);
}
for (const name of ['XiaoyuAgent-0.0.1-Setup-x64.exe', 'XiaoyuAgent-0.0.1-Portable.exe', 'XiaoyuAgent-0.0.2-Mobile.apk']) {
  writeFileSync(join(root, 'dist', 'installer', name), 'fixture');
}
const check = run('release.mjs', 'check', '--check');
assert.equal(check.status, 0, check.stderr);
assert.match(check.stdout, /XiaoyuAgent-0\.0\.2-Mobile\.apk/);
assert.doesNotMatch(check.stdout, /HTTP/);
const wrongTag = run('release.mjs', 'wrong-tag');
assert.equal(wrongTag.status, 1, wrongTag.stderr);
assert.match(wrongTag.stderr, /标签已指向其他提交/);
assert.doesNotMatch(wrongTag.stdout, /HTTP (POST|DELETE|PATCH)/);
const duplicate = run('release.mjs', 'duplicate');
/* 草稿续传口径（2026-12-23）：同名但尺寸不符 => 删掉旧附件重传后继续发布，
 * 不再是旧的「已有同名附件」整单拒绝；尺寸一致的同名附件则跳过（由 release.mjs 实现）。 */
assert.equal(duplicate.status, 0, duplicate.stderr);
assert.match(duplicate.stdout, /HTTP DELETE/);
assert.match(duplicate.stdout, /done:/);
const failure = run('release.mjs', 'failure');
assert.equal(failure.status, 1, failure.stderr);
assert.match(failure.stderr, /附件上传未通过校验/);
assert.doesNotMatch(failure.stdout, /HTTP (DELETE|PATCH)|done:/);
const success = run('release.mjs', 'success');
assert.equal(success.status, 0, success.stderr);
assert.equal([...success.stdout.matchAll(/HTTP POST/g)].length, 3);
assert.equal([...success.stdout.matchAll(/HTTP PATCH/g)].length, 1);
assert.match(success.stdout, /done:/);
console.log('通过：缺包、同名冲突、上传失败、草稿全部上传成功后公开');

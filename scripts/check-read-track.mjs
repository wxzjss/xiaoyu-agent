/**
 * 把 src/read-track.test.mjs 接进全量回归。
 *
 * 【为什么需要这个壳】
 * `scripts/run-all-checks.mjs` 的收集规则是
 *   `fs.readdirSync(scripts).filter(f => /^check-.*\.mjs$/.test(f))`
 * —— 只看 `scripts/` 目录、只认 `check-` 前缀。
 * 而 read-track 的自测放在 `src/read-track.test.mjs`（它测的是 src/ 这一层的模块，
 * 测试跟着被测模块放同一层，这个位置本身是对的），于是 **从来没被跑到过**。
 *
 * 这不是「少跑几条」的小事：25 条断言里包含环形封顶、会话隔离、总字数封顶、
 * 先读后写升档这些真会退化的行为。没人跑 = 退化了也没人知道。
 *
 * 壳里只做一件事：用子进程跑它，把输出原样透传、退出码原样透传。
 * 不复制断言、不改写断言 —— 断言只有一份，改坏了只有一处要改。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = path.join(ROOT, 'src', 'read-track.test.mjs');

const r = spawnSync(process.execPath, [TARGET], {
  cwd: ROOT,
  encoding: 'utf8',
  // 自测里有超长路径拼接（2500 字），默认 maxBuffer 会被顶爆
  maxBuffer: 16 * 1024 * 1024,
});

if (r.stdout) process.stdout.write(r.stdout);
if (r.stderr) process.stderr.write(r.stderr);

// 被信号杀掉 / 起不来，都不能当成功
if (r.error) {
  console.log('FAIL read-track 自测没能启动：' + r.error.message);
  process.exit(1);
}
if (r.signal) {
  console.log('FAIL read-track 自测被信号 ' + r.signal + ' 杀掉');
  process.exit(1);
}
process.exit(r.status === null ? 1 : r.status);
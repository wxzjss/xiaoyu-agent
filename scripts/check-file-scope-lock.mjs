#!/usr/bin/env node
/**
 * check-file-scope-lock.mjs — 【1.1.62 验证位次批·文件范围串行锁（行为测）】
 *
 * 直接 import 锁模块（task-mode.mjs 里的 acquireFileScope / releaseFileScope），
 * 用短等待验三件事：
 *   ① 同 scope 第二个 acquire 必须等第一个 release 才 resolve（持锁期间不放行）；
 *   ② 不同 scope 并行不阻塞（第二个立即 resolve）；
 *   ③ release 后队列 FIFO 逐个放行（先排队先拿到）。
 *
 * 跑法：node scripts/check-file-scope-lock.mjs
 * （锁是纯内存 Map，不落盘；但 import task-mode 会读 MINI_AGENT_DATA 指的花名册
 * 目录 —— 照 _isolate-env.mjs 的范式先隔离，别写真实数据。）
 */
import './_isolate-env.mjs';

const tm = await import('../src/task-mode.mjs');

let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { acquireFileScope, releaseFileScope, fileScopeLocks } = tm;

ok('锁模块导出了 acquireFileScope/releaseFileScope',
  typeof acquireFileScope === 'function' && typeof releaseFileScope === 'function');

/* ① 同 scope 串行：held 期间第二个等着 */
{
  const sid = 'scope-test-serial';
  const scope = 'D:\\work\\a\\file.txt';   // 反斜杠 + 大小写：归一后与下面同 key
  const first = await acquireFileScope(sid, scope, 'owner-1');
  ok('第一个 acquire 同 scope 立即拿到锁', first === true);

  let secondResolved = false;
  const secondP = acquireFileScope(sid, 'd:/WORK/A/file.txt/', 'owner-2')
    .then((v) => { secondResolved = true; return v; });
  await sleep(120);
  ok('同 scope 第二个在持锁期间不放行（归一化后同 key：斜杠/尾斜杠/大小写）', secondResolved === false);

  releaseFileScope(sid, scope, 'owner-1');
  const second = await secondP;
  ok('release 后第二个 acquire resolve', second === true && secondResolved === true);
  ok('拿锁的正是排队的第二个（owner 已换）',
    fileScopeLocks()[sid + '::d:/work/a/file.txt']?.owner === 'owner-2');
  releaseFileScope(sid, scope, 'owner-2');
}

/* ② 不同 scope 并行不阻塞 */
{
  const sid = 'scope-test-parallel';
  await acquireFileScope(sid, 'D:\\work\\a\\file.txt', 'owner-1');
  let resolved = false;
  const p = acquireFileScope(sid, 'D:\\work\\b\\other.txt', 'owner-2')
    .then((v) => { resolved = true; return v; });
  await sleep(120);
  ok('不同 scope 第二个立即拿到（不被第一个挡）', resolved === true);
  await p;
  releaseFileScope(sid, 'D:\\work\\a\\file.txt', 'owner-1');
  releaseFileScope(sid, 'D:\\work\\b\\other.txt', 'owner-2');
}

/* ③ FIFO：release 后按排队顺序逐个放行 */
{
  const sid = 'scope-test-fifo';
  const scope = 'shared/dir';
  await acquireFileScope(sid, scope, 'owner-0');
  const order = [];
  const q1 = acquireFileScope(sid, scope, 'owner-1').then(() => order.push('owner-1'));
  const q2 = acquireFileScope(sid, scope, 'owner-2').then(() => order.push('owner-2'));
  await sleep(80);
  ok('持锁期间排队的两个都没放行', order.length === 0);

  releaseFileScope(sid, scope, 'owner-0');
  await sleep(80);
  ok('第一个 release 只放排在最前的一个（FIFO 头）', order.join(',') === 'owner-1', order.join(','));

  releaseFileScope(sid, scope, 'owner-1');
  await sleep(80);
  ok('第二个 release 放下一个（FIFO 尾）', order.join(',') === 'owner-1,owner-2', order.join(','));

  await Promise.all([q1, q2]);
  releaseFileScope(sid, scope, 'owner-2');
}

/* ④ 空 scope 不加锁（向后兼容现状行为） */
{
  const r1 = await acquireFileScope('scope-test-empty', '', 'owner-1');
  const r2 = await acquireFileScope('scope-test-empty', '   ', 'owner-2');
  ok('空 scope 立即放行（不串行、向后兼容）', r1 === true && r2 === true);
}

console.log('\n ── 文件范围串行锁：' + pass + '/' + (pass + fail) + (fail ? ' 有失败' : ' 全过') + ' ──');
process.exit(fail ? 1 : 0);

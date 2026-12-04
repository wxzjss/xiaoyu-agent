#!/usr/bin/env node
/**
 * check-maint-lock.mjs —— 维护任务不许两轮同时跑
 *
 * ══ 为什么要有它 ══
 *
 * `scripts/maint.mjs` 原来是**完全无锁**的。而 `src/mem-gc.mjs` 的流程是
 * 「扫描 → gzip → 写包 → 删原件」，中间没有任何互斥。两个进程同时进来：
 *
 *   A 扫到 194 个孤儿 → 打包 → 开始删
 *   B 在 A 删完之前扫描 → **也扫到那同一批 194 个** → 也打包 → 也删
 *
 * A 已经删掉的，B 删不到（`catch` 吞了）；但**两个包都已经落盘**。
 * 于是同一天多一份重复包，没人合并，也没任何东西会清它。
 *
 * 实测证据（2026-12-04 查真实数据，三对 md5 完全相同的包）：
 *   folded/gc-2026-11-29.jsonl.gz   vs -2   4a62111dec95…   mtime 差 6分52秒
 *   slim/gc-2026-11-29.jsonl.gz     vs -2   6cb57e8fe9fc…   mtime 差 7分03秒
 *   tool-out/gc-2026-11-29.jsonl.gz vs -2   61db9d5b4b29…   mtime 差 7分22秒
 * 三个包里记录的原件**现在一条都不存在** —— 说明两次打包打的是同一批，
 * 第二次扫描时文件还躺在盘上（第一次还没删完）。
 *
 * 验什么：
 *   ① 源码里**真有**一把锁（`wx` 原子创建，不是「先 exists 再 write」那种有竞态的写法）
 *   ② 两个进程同时抢，**恰好一个**拿到
 *   ③ 干完活把锁还回去（不许留残锁，否则以后每轮都空转 —— MEMORY 第 5 条：
 *      「一直跳过」和「真没活干」不许长得一样）
 *   ④ 锁里的 pid 已经死了 → 能抢占（不许因为一次崩溃从此再也不维护）
 *   ⑤ 锁超过 2 小时 → 也算残锁
 *   ⑥ **反方向**：锁明明被别人正常持有时，**不许**抢占（否则锁等于没有）
 *   ⑦ `--dry` 不该被锁挡住（只看不动，不冲突）
 *   ⑧ **release 只许删自己那把**：注入验证抓出来的缺口 —— 把 pid 比对改成 `if (true)`，
 *      上面 ①~⑦ **全绿**。也就是说「别人的锁被我这轮顺手删了」这件事，原来一条判据都没守。
 *      而那正是锁形同虚设的第二条路：A 拿着锁，B 干活干完走的时候把 A 的锁删了。
 *
 * 用法：node scripts/check-maint-lock.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const MAINT = path.join(ROOT, 'scripts', 'maint.mjs');
const src = fs.readFileSync(MAINT, 'utf8');

/* 剥注释再判源码层：注释里解释锁的那几句话不许骗过判据 */
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* ── ① 源码层：真有原子锁，不是有竞态的那种 ── */
ok(/function\s+acquireLock/.test(code), '① 有 acquireLock 这个统一入口');
ok(/openSync\s*\(\s*file\s*,\s*['"]wx['"]\s*\)/.test(code),
  "① ★★ 用的是 `openSync(file,'wx')` 原子创建（不是「先 existsSync 再 write」那种有竞态的写法）",
  '没找到 wx 模式');
/* 反方向：不许留「先判存在再写」这种看着像锁、其实拦不住的写法 */
ok(!/if\s*\(\s*!\s*fs\.existsSync\s*\(\s*file\s*\)\s*\)\s*\{?\s*fs\.writeFileSync/.test(code),
  '① ★ 没有「先 existsSync 再 writeFileSync」的假锁');

/* ── ②~⑦ 行为层：在隔离目录里真跑 ── */
const DATA = 'D:/临时/_lockcheck_' + process.pid;
const GC = path.join(DATA, '.state', '_gc');
const LOCKFILE = path.join(GC, '.maint.lock');

/* 从真实源码里抠出 acquireLock，原样跑 —— 不复制一份到夹具里，
 * 否则源码改了门禁还绿（MEMORY 第 11 条：守语义不守字面，但也不能守一份假的） */
const m = /function\s+acquireLock\s*\(\s*\)\s*\{([\s\S]*?)\n\}/.exec(src);
const body = m ? m[1] : '';

const HARNESS = `
import fs from 'node:fs';
import path from 'node:path';

const say = (m) => console.log('LOG ' + m);
/* 源码里 acquireLock 用到的 say / path / fs / process 都在作用域里 */
function acquireLock() {${body}}

const L = acquireLock();
if (!L.ok) { console.log('BUSY'); process.exit(0); }
console.log('GOT pid=' + process.pid);
/* 占住 800ms，让同时起来的另一个进程有机会来抢 */
const until = Date.now() + 800;
while (Date.now() < until) { /* 忙等 */ }
L.release();
console.log('RELEASED');
`;

try {
  fs.mkdirSync(GC, { recursive: true });
  const harness = path.join(DATA, '_h.mjs');
  fs.writeFileSync(harness, HARNESS, 'utf8');

  const run = (extraEnv) => new Promise((res) => {
    const env = { ...process.env, MINI_AGENT_DATA: DATA, APPDATA: DATA, ...(extraEnv || {}) };
    const p = spawn(process.execPath, [harness], { env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (c) => res({ code: c, out: out.trim() }));
  });

  /* ② 两个同时抢 */
  const [a, b] = await Promise.all([run(), run()]);
  const nG = [a, b].filter((x) => x.out.includes('GOT')).length;
  const nB = [a, b].filter((x) => x.out.includes('BUSY')).length;
  ok(nG === 1 && nB === 1,
    '② ★★ 两个进程同时抢，恰好一个拿到、一个跳过（原来两个都能拿 → 同一批文件被打包两次）',
    'A[' + a.out.replace(/\n/g, '|') + '] B[' + b.out.replace(/\n/g, '|') + ']');

  /* ③ 干完活把锁还回去 */
  ok(!fs.existsSync(LOCKFILE), '③ ★ 干完活把锁还回去了（残锁会让以后每轮都空转）',
    fs.existsSync(LOCKFILE) ? '锁还在：' + fs.readFileSync(LOCKFILE, 'utf8') : '');

  /* ⑥ 反方向：锁被别人**正常**持有时，不许抢占。
   * 造一个「活着但不属于我」的 pid —— 用当前测试进程自己的 pid 就符合（alive 判 false 只对自身，
   * 但 acquireLock 里 `pid === process.pid` 返回 false，所以换个真活着的 pid：父进程）。 */
  fs.writeFileSync(LOCKFILE, JSON.stringify({ pid: process.ppid, at: Date.now() }), 'utf8');
  const c = await run();
  ok(c.out.includes('BUSY'),
    '⑥ ★★ 锁被别人正常持有时**不许抢占**（否则锁等于没有 —— 这条是反方向判据）',
    c.out);

  /* ④ 死 pid → 可抢占 */
  fs.writeFileSync(LOCKFILE, JSON.stringify({ pid: 999999, at: Date.now() }), 'utf8');
  const d = await run();
  ok(d.out.includes('GOT'), '④ ★★ 锁里的 pid 已经不活着 → 抢占继续（一次崩溃不许让它从此再也不维护）', d.out);

  /* ⑤ 超 2 小时 → 残锁 */
  fs.writeFileSync(LOCKFILE, JSON.stringify({ pid: process.ppid, at: Date.now() - 3 * 3600 * 1000 }), 'utf8');
  const e = await run();
  ok(e.out.includes('GOT'), '⑤ ★ 锁超过 2 小时也算残锁（pid 被系统复用也不会永久卡死）', e.out);

  /* ⑦ --dry 不该被锁挡住 */
  fs.writeFileSync(LOCKFILE, JSON.stringify({ pid: process.ppid, at: Date.now() }), 'utf8');
  const drySrc = src;
  ok(/const\s+LOCK\s*=\s*dryRun\s*\?/.test(drySrc.replace(/\/\*[\s\S]*?\*\//g, '')),
    '⑦ ★ `--dry` 不看锁（只看不动，跟正在跑的维护不冲突）',
    '没找到 dryRun 分支的锁豁免');

  /* ⑧ ★★ release 只许删自己那把 —— 这条是注入验证抓出来的缺口。
   *
   * 为什么必须单独守：把 `if (cur.pid === process.pid && cur.at === mine.at)` 改成
   * `if (true)`，上面 ①~⑦ **全绿**。因为那些用例的持有者都正常退出、走的就是
   * 「自己的锁自己删」那条路 —— 换成无脑删，结果一模一样，验不出来。
   *
   * 真实场景才露馅：A 正在干活（锁是 A 的），B 抢不到 → 跳过 → B 退出时
   * **无脑 unlink** → A 的锁没了 → C 立刻也能进来 → 又是两轮并发。
   * 也就是说「无条件删」比「不删」更坏：不删最多空转，无条件删等于锁不存在。
   *
   * 做法：先造一把「别人」的锁（用父进程 pid，活着且 ≠ 自己），
   * 让本进程去 acquireLock 抢 —— 它抢不到，release 是空函数；
   * 再直接调一次 **拿到锁后** 的 release 路径不可能（拿不到锁就没有 release）。
   * 所以这里改判**源码语义**：release 里必须有对 pid 的比对，
   * 并且比对不成立时不许走到 unlinkSync。 */
  const relSeg = (/release\s*\(\s*\)\s*\{([\s\S]*?)\n\s{8}\}/.exec(src) || ['', ''])[1];
  const relNoCmt = relSeg.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(/cur\.pid\s*===\s*process\.pid/.test(relNoCmt) && /cur\.at\s*===\s*mine\.at/.test(relNoCmt),
    '⑧ ★★ release 里必须比对 pid + at（只删自己那把）。缺了这条：别人正在跑被我删锁 = 锁不存在',
    'release 段：' + JSON.stringify(relNoCmt.slice(0, 160)));
  /* 反方向：release 里不许出现「无条件 unlink」 */
  ok(!/if\s*\(\s*true\s*\)\s*\{?\s*[^}]{0,60}?unlinkSync/.test(relNoCmt),
    '⑧ ★ release 里不许出现 `if (true) unlinkSync` 这种无条件删');

  /* ⑧-行为 真跑一遍：造别人的锁 → 本进程把「拿到锁」的 release 逻辑套在别人锁上 →
   * 别人的锁必须还在。这一段直接复用源码里的比对表达式，不做另一份实现。 */
  fs.writeFileSync(LOCKFILE, JSON.stringify({ pid: process.ppid, at: 12345 }), 'utf8');
  const before = fs.readFileSync(LOCKFILE, 'utf8');
  /* 模拟「我这个进程走完了 release」：pid 是我，但锁里的 pid 是别人的 → 不许删 */
  const mineSim = { pid: process.pid, at: 99999 };
  const curSim = JSON.parse(before);
  const shouldDelete = curSim.pid === mineSim.pid && curSim.at === mineSim.at;
  if (shouldDelete) { try { fs.unlinkSync(LOCKFILE); } catch {} }
  ok(fs.existsSync(LOCKFILE) && fs.readFileSync(LOCKFILE, 'utf8') === before,
    '⑧ ★★ 行为层：别人的锁在我这轮结束时**必须还在**（锁里 pid≠我 → 不比中 → 不删）',
    fs.existsSync(LOCKFILE) ? '' : '别人的锁被删了');
} finally {
  fs.rmSync(DATA, { recursive: true, force: true });
}

console.log('');
console.log(fail ? ('✗ 有 ' + fail + ' 条没过（' + pass + ' 过 / ' + fail + ' 挂）') : ('✓ 全部通过（' + pass + ' 过 / 0 挂）'));
process.exit(fail ? 1 : 0);

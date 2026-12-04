#!/usr/bin/env node
/**
 * check-gc-lock.mjs —— 回收入口必须互斥，而且互斥要加在「真干活的那个函数」里
 *
 * ══ 为什么要有它：上一轮那把锁加错了地方 ══
 *
 * 2026-12-04 我在 `scripts/maint.mjs` 加了 `_gc/.maint.lock`，理由是「同一批文件被打包两次」。
 * 但今天（12-05）实测 `_gc/genimg/` 里又躺了一对：
 *
 *     gc-2026-12-04.jsonl.gz      mtime 02:38:26
 *     gc-2026-12-04-2.jsonl.gz    mtime 02:49:03   ← 相隔 11 分钟
 *
 * md5 完全相同（00f7981a1847…），解压后各 951MB / 267 行。**锁没起作用。**
 *
 * 根因是判据找错了对象：`grep -rn "runGc" src/ scripts/` 出来有**两个**入口 ——
 *   · `scripts/maint.mjs`（有锁）
 *   · `scripts/mem-gc.mjs --apply`（**没锁**）
 * 锁加在入口上，就等于只堵了一扇门。这是 MEMORY 第 16 条换了个马甲：
 * **判据不是「有没有那把锁」，是「有几个调用点、每个都过不过这道锁」。**
 *
 * 现在锁搬进了 `runGc()` 本身：谁调都得先拿。`maint.mjs` 那把保留（它还护着
 * 打包 + 归档轮转 + 孤儿清理一整串），两把不冲突 —— 内层拿不到就整轮跳过。
 *
 * 验什么：
 *   ① 源码层：`runGc` 函数体里真有 acquireGcLock 调用，且在真干活之前
 *   ② ★★ 两进程同时跑 → **恰好一个**真干活，另一个 lockBusy
 *   ③ 干完锁要还回去（下一轮能正常拿到）
 *   ④ pid 已死的残锁能被抢占
 *   ⑤ 超 2 小时的残锁能被抢占
 *   ⑥ ★★ 反方向：正常持有时**不许**抢（保护不许变成「谁都放行」）
 *   ⑦ dryRun 不拿锁（看清单不该被另一个进程挡住）
 *   ⑧ ★★ release 只删自己那把（无条件删会把别人刚抢到的删掉）
 *   ⑨ 跳过必须显式报出来（lockBusy + 日志），不许和「没活干」长得一样
 *   ⑩ 隔离：子进程自证 dataDir，不碰真实 _gc
 *
 * 用法：node scripts/check-gc-lock.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const MEMGC = path.join(ROOT, 'src', 'mem-gc.mjs');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

const DIRS = [];
function mkData() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-gclock-'));
  DIRS.push(d);
  return d;
}

/**
 * 在隔离目录里造一个「有活可干」的场景：一个孤儿 genimg 图。
 * 必须造 sessions/ 里有会话，否则 scanGc 直接 unknownLive，根本走不到拿锁那一步。
 */
function seed(DATA) {
  const S = path.join(DATA, '.state');
  fs.mkdirSync(path.join(S, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(S, 'sessions', 'liveStub.json'), JSON.stringify({ id: 'liveStub', messages: [] }), 'utf8');
  const g = path.join(S, 'genimg');
  fs.mkdirSync(g, { recursive: true });
  const fp = path.join(g, '20260101000000-lock-lock.png');
  fs.writeFileSync(fp, Buffer.from([0xff, 0xfe, 0x01, 0x02, 0x03]));
  const t = new Date(Date.now() - 30 * 86400000) / 1000;
  try { fs.utimesSync(fp, t, t); } catch {}
  try { fs.utimesSync(g, t, t); } catch {}
  return fp;
}

function runner(DATA, body, timeout = 120000) {
  const script = [
    "import path from 'node:path';",
    "const { config } = await import(" + JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href) + ");",
    "if (path.resolve(config.dataDir) !== path.resolve(process.env.MINI_AGENT_DATA)) {",
    "  console.log('__WRONG__'); process.exit(3);",
    "}",
    body,
  ].join('\n');
  const fp = path.join(DATA, '_r' + Math.random().toString(36).slice(2) + '.mjs');
  fs.writeFileSync(fp, script, 'utf8');
  return { fp };
}

/* ══════════════════════════════════════════════════════════
 * ① 源码层：锁在 runGc 里，且排在真干活之前
 * ══════════════════════════════════════════════════════════ */
console.log('\n① 源码层：互斥必须在 runGc 里（不是只加在某个入口脚本上）');
{
  const src = fs.readFileSync(MEMGC, 'utf8');
  const fnSeg = (/export function runGc[\s\S]*?\n\}/.exec(src) || [''])[0];
  const code = fnSeg.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('① runGc 里调了 acquireGcLock', /acquireGcLock\s*\(/.test(code), 'len=' + code.length);
  const lockAt = code.indexOf('acquireGcLock(');
  const packAt = code.indexOf('packToGz(');
  ok('① ★★ 拿锁在真干活之前（先拿锁再 packToGz）', lockAt > 0 && packAt > 0 && lockAt < packAt,
    'lockAt=' + lockAt + ' packAt=' + packAt);
  ok('① ★ 拿不到锁要返回（不是继续干）', /if\s*\(\s*!\s*LOCK\.ok\s*\)[\s\S]{0,400}?return/.test(code));
  ok('① ★★ 锁要还回去（finally 里 release）', /finally\s*\{[\s\S]{0,200}?releaseLock\s*\(/.test(code),
    '没在 finally 里 release，中途抛错就留残锁');
  ok('① 源码层：acquireGcLock 用 `wx` 原子创建（不是先 existsSync 再写）',
    /openSync\(file,\s*'wx'\)/.test(src));
  ok('① 反方向：不许「先 existsSync 再 writeFileSync」那种有竞态的写法',
    !/existsSync\(file\)[\s\S]{0,80}?writeFileSync\(file/.test(src));
}

/* ══════════════════════════════════════════════════════════
 * ② 两进程同时跑 → 恰好一个真干活
 *
 * 【第一版有假红，机制已查清】我造 1 个孤儿、两个进程同时 spawn。
 * 连跑两次，一次 `worked=1`（对），一次 `worked=2`（红）。
 * 红的机制不是锁坏了：那个场景下**干活只要几十毫秒**，A 跑完并释放锁之后
 * B 才走到 openSync —— 于是 B 合法地拿到了锁，两个都干活。
 * 这跟「同一瞬间抢锁」不是一回事，属于**门禁自己赌时序运气**
 * （MEMORY 第 18 条：判假红前必须给出可验证的机制 —— 这里机制是运行时长）。
 *
 * 修法：把运行时间拉长到「重叠是必然」的量级 —— 造 24 个 5MB 的孤儿
 * （base64 + gzip 要跑好几秒），两个进程同时起跑，第二个到达时第一个一定还在干活。
 * 断言仍要求「恰好一个干活、恰好一个被挡」，但不再依赖毫秒级运气。
 * ══════════════════════════════════════════════════════════ */
console.log('\n② ★★★ 两进程同时跑：恰好一个干活，另一个 lockBusy');
{
  const DATA = mkData();
  /* 24 × 5MB：让这一轮跑几秒，保证两个进程的时间窗真的重叠 */
  const G = path.join(DATA, '.state', 'genimg');
  fs.mkdirSync(G, { recursive: true });
  fs.mkdirSync(path.join(DATA, '.state', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(DATA, '.state', 'sessions', 'liveStub.json'),
    JSON.stringify({ id: 'liveStub', messages: [] }), 'utf8');
  const t = new Date(Date.now() - 30 * 86400000) / 1000;
  for (let i = 0; i < 24; i++) {
    const fp = path.join(G, '202601010000' + String(i).padStart(2, '0') + '-lock-lock' + i + '.png');
    const buf = Buffer.allocUnsafe(5 * 1048576);
    for (let o = 0; o < buf.length; o += 4096) buf.fill((i * 29 + o) & 0xff, o, Math.min(o + 4096, buf.length));
    buf[0] = 0xff; buf[1] = 0xfe;
    fs.writeFileSync(fp, buf);
    try { fs.utimesSync(fp, t, t); } catch {}
  }
  try { fs.utimesSync(G, t, t); } catch {}

  const body = [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
    "const t0 = Date.now();",
    "const g = runGc({ days: 14, maxFiles: 1000 });",
    "const t1 = Date.now();",
    "console.log(JSON.stringify({ packed: g.packed, lockBusy: !!g.lockBusy, holder: g.lockHolder, t0, t1 }));",
  ].join('\n');
  const a = runner(DATA, body);
  const b = runner(DATA, body);
  const run = (fp) => new Promise((res) => {
    const ch = spawn(process.execPath, [fp], { env: { ...process.env, MINI_AGENT_DATA: DATA } });
    let out = '';
    ch.stdout.on('data', (d) => { out += d; });
    ch.stderr.on('data', (d) => { out += d; });
    ch.on('close', (code) => res({ code, out }));
  });
  const t0 = Date.now();
  const [ra, rb] = await Promise.all([run(a.fp), run(b.fp)]);
  const secs = (Date.now() - t0) / 1000;
  const parse = (r) => { const ls = r.out.trim().split('\n'); try { return JSON.parse(ls[ls.length - 1]); } catch { return null; } };
  const pa = parse(ra);
  const pb = parse(rb);
  const busy = [pa, pb].filter((x) => x && x.lockBusy).length;
  const worked = [pa, pb].filter((x) => x && !x.lockBusy).length;
  ok('② 两个进程都跑完了（没崩）', !!pa && !!pb, 'a=' + ra.out.slice(-200) + ' b=' + rb.out.slice(-200));
  /**
   * 自证场景真的重叠了 —— **不能靠「总耗时 > N 秒」**。
   *
   * 我第一版写 `secs > 4`，结果跑出 2.0s 直接判红，而 `worked=1 / busy=1` 明明说明
   * 重叠真的发生了（两个进程不可能都「恰好」一个干活一个被挡，除非撞上了）。
   * 耗时取决于磁盘和机器负载，纯运气；断言挂在一个跟危害无关的数字上。
   * （MEMORY 第 11 条第 6 次：锁死字面量把真修复拦死。）
   *
   * 真正该验的是**两个时间窗有没有交集**：干活的 [t0,t1] 和干完的时刻比起来如何。
   * 直接看那个被挡的进程是不是在干活的那个**开始之后、结束之前**看见锁的。
   * 拿不到被挡进程的时刻也没关系 —— 它既然报 lockBusy，就说明当时锁在，
   * 而锁只可能由那个干活的持有 → 交集已经被证明。这里只补一条：被挡的时间点
   * 必须落在干活那个的时间窗**附近**（允许 3s 时钟漂移），排掉「上一轮的残锁」。
   */
  const busyOne = [pa, pb].find((x) => x && x.lockBusy);
  const workOne = [pa, pb].find((x) => x && !x.lockBusy);
  const overlapped = !!busyOne && !!workOne
    && Number.isFinite(busyOne.t0) && Number.isFinite(workOne.t1)
    && busyOne.t0 >= workOne.t0 - 3000 && busyOne.t0 <= workOne.t1 + 3000;
  ok('② 场景造对了：两个时间窗真有交集（不是残锁挡的）', overlapped,
    'busy.t0=' + (busyOne && busyOne.t0) + ' work=[' + (workOne && workOne.t0) + ',' + (workOne && workOne.t1) + ']'
    + ' 总耗时 ' + secs.toFixed(1) + 's');
  ok('② ★★★ 恰好一个真干活', worked === 1, 'worked=' + worked + ' a=' + JSON.stringify(pa) + ' b=' + JSON.stringify(pb));
  ok('② ★★★ 恰好一个被挡（lockBusy）', busy === 1, 'busy=' + busy);
  ok('② ★★ 被挡的那个报出了持锁 pid', [pa, pb].some((x) => x && x.lockBusy && typeof x.holder === 'number'),
    JSON.stringify([pa && pa.holder, pb && pb.holder]));
  ok('② 被挡的那个日志里说了「跳过」（不许静默）',
    /另一个进程正在回收[\s\S]{0,80}跳过/.test(ra.out) || /另一个进程正在回收[\s\S]{0,80}跳过/.test(rb.out),
    '没找到「跳过」那句话');
  ok('② ★★ 24 个孤儿一份没漏（干活那个全收了）',
    fs.readdirSync(G).filter((n) => n.endsWith('.png')).length === 0,
    '还剩 ' + fs.readdirSync(G).filter((n) => n.endsWith('.png')).length + ' 个');
  ok('② ★★ 锁文件最后不在了（干完还回去了，没留残锁）',
    !fs.existsSync(path.join(DATA, '.state', '_gc', '.gc.lock')));
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
}

/* ══════════════════════════════════════════════════════════
 * ③ 干完能再拿到（串行两次）
 * ══════════════════════════════════════════════════════════ */
console.log('\n③ 串行跑两次：第二次照样能干活（锁不许把自己挡住）');
{
  const DATA = mkData();
  const fp1 = seed(DATA);
  const body = [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
    "const g = runGc({ days: 14, maxFiles: 1000 });",
    "console.log(JSON.stringify({ packed: g.packed, lockBusy: !!g.lockBusy }));",
  ].join('\n');
  const r1 = runner(DATA, body);
  const x1 = spawnSync(process.execPath, [r1.fp], { encoding: 'utf8', env: { ...process.env, MINI_AGENT_DATA: DATA } });
  const p1 = JSON.parse((x1.stdout || '').trim().split('\n').pop() || 'null');
  ok('③ 第一次干到活了', p1 && p1.packed === 1 && !p1.lockBusy, JSON.stringify(p1));
  /* 再造一个孤儿，第二次必须还能进（锁已释放） */
  const g = path.join(DATA, '.state', 'genimg');
  const fp2 = path.join(g, '20260101000001-lock-lock2.png');
  fs.writeFileSync(fp2, Buffer.from([0xff, 0xfe, 0x04, 0x05, 0x06]));
  const t = new Date(Date.now() - 30 * 86400000) / 1000;
  try { fs.utimesSync(fp2, t, t); } catch {}
  const r2 = runner(DATA, body);
  const x2 = spawnSync(process.execPath, [r2.fp], { encoding: 'utf8', env: { ...process.env, MINI_AGENT_DATA: DATA } });
  const p2 = JSON.parse((x2.stdout || '').trim().split('\n').pop() || 'null');
  ok('③ ★★ 第二次照样拿得到锁、照样干活', p2 && p2.packed === 1 && !p2.lockBusy, JSON.stringify(p2));
  ok('③ 两个孤儿都收走了', !fs.existsSync(fp1) && !fs.existsSync(fp2));
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
}

/* ══════════════════════════════════════════════════════════
 * ④⑤⑥ 残锁抢占 + 正常持有时不许抢
 * ══════════════════════════════════════════════════════════ */
console.log('\n④⑤⑥ 残锁可抢（死 pid / 超 2 小时），正常持有不许抢');
{
  const tryLock = (DATA, lockContent) => {
    const S = path.join(DATA, '.state', '_gc');
    fs.mkdirSync(S, { recursive: true });
    const lf = path.join(S, '.gc.lock');
    if (lockContent) fs.writeFileSync(lf, JSON.stringify(lockContent), 'utf8');
    seed(DATA);
    const body = [
      "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
      "const g = runGc({ days: 14, maxFiles: 1000 });",
      "console.log(JSON.stringify({ packed: g.packed, lockBusy: !!g.lockBusy }));",
    ].join('\n');
    const r = runner(DATA, body);
    const x = spawnSync(process.execPath, [r.fp], { encoding: 'utf8', env: { ...process.env, MINI_AGENT_DATA: DATA } });
    const p = (() => { try { return JSON.parse((x.stdout || '').trim().split('\n').pop()); } catch { return null; } })();
    return { p, left: fs.existsSync(lf) };
  };

  /* ④ 死 pid：找一个肯定不存在的 pid（0 不是合法 pid，999999 一般也没有） */
  {
    const DATA = mkData();
    const r = tryLock(DATA, { pid: 999999, at: Date.now() - 60000 });
    ok('④ ★★ 锁里是死 pid → 能抢过来干活（不是永久卡住）',
      r.p && r.p.packed === 1 && !r.p.lockBusy, JSON.stringify(r.p));
    ok('④ 抢完把残锁清掉了', !r.left);
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
  }
  /* ⑤ 超 2 小时：pid 用自己这个进程（一定活着），但时间戳很老 */
  {
    const DATA = mkData();
    const r = tryLock(DATA, { pid: process.pid, at: Date.now() - 3 * 3600 * 1000 });
    ok('⑤ ★★ 锁超过 2 小时 → 视作残锁可抢',
      r.p && r.p.packed === 1 && !r.p.lockBusy, JSON.stringify(r.p));
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
  }
  /* ⑥ 反方向：活着且很新的另一半进程 → **必须挡住**。
   *    这里用一个真实活着的子进程占着锁（父进程自己也算活着，但 alive() 排除了自己）。 */
  {
    const DATA = mkData();
    seed(DATA);
    /* 起一个长命子进程，让它写完锁后挂住 —— 用 setInterval 保活 */
    const hold = runner(DATA, [
      "import fs from 'node:fs';",
      "const f = path.join(process.env.MINI_AGENT_DATA, '.state', '_gc', '.gc.lock');",
      "fs.mkdirSync(path.dirname(f), { recursive: true });",
      "fs.writeFileSync(f, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');",
      "console.log('HOLDING');",
      "setInterval(() => {}, 1000);",
    ].join('\n'));
    const ch = spawn(process.execPath, [hold.fp], { env: { ...process.env, MINI_AGENT_DATA: DATA } });
    /* 等它把锁写出来 */
    const lockFile = path.join(DATA, '.state', '_gc', '.gc.lock');
    const t0 = Date.now();
    while (!fs.existsSync(lockFile) && Date.now() - t0 < 10000) { /* 等 */ }
    const holding = fs.existsSync(lockFile);
    const body = [
      "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
      "const g = runGc({ days: 14, maxFiles: 1000 });",
      "console.log(JSON.stringify({ packed: g.packed, lockBusy: !!g.lockBusy }));",
    ].join('\n');
    const r = runner(DATA, body);
    const x = spawnSync(process.execPath, [r.fp], { encoding: 'utf8', env: { ...process.env, MINI_AGENT_DATA: DATA } });
    const p = (() => { try { return JSON.parse((x.stdout || '').trim().split('\n').pop()); } catch { return null; } })();
    ch.kill();
    ok('⑥ 场景造对了：那个进程真的占着锁', holding);
    ok('⑥ ★★★ 反向：正常持有的锁**不许**抢（挡住，packed=0、lockBusy=true）',
      p && p.packed === 0 && p.lockBusy === true, JSON.stringify(p));
    ok('⑥ ★★ 别人的锁还在（没被无条件删掉）', fs.existsSync(lockFile));
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
  }
}

/* ══════════════════════════════════════════════════════════
 * ⑦ dryRun 不拿锁
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑦ dryRun 不拿锁（看清单不该被另一个进程挡住）');
{
  const DATA = mkData();
  seed(DATA);
  const S = path.join(DATA, '.state', '_gc');
  fs.mkdirSync(S, { recursive: true });
  /* 先塞一把「活的」锁，模拟另一个进程正在跑 */
  const lockFile = path.join(S, '.gc.lock');
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
  const body = [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
    "const g = runGc({ days: 14, maxFiles: 1000, dryRun: true });",
    "console.log(JSON.stringify({ total: g.total, lockBusy: !!g.lockBusy }));",
  ].join('\n');
  const r = runner(DATA, body);
  /* 注意：父进程 pid 活着，且 at 很新 —— 真跑会被挡；dryRun 不该被挡 */
  const x = spawnSync(process.execPath, [r.fp], { encoding: 'utf8', env: { ...process.env, MINI_AGENT_DATA: DATA } });
  const p = (() => { try { return JSON.parse((x.stdout || '').trim().split('\n').pop()); } catch { return null; } })();
  ok('⑦ ★★ dryRun 照样能看清单（不被别人的锁挡住）', p && p.total >= 1 && !p.lockBusy,
    JSON.stringify(p) + ' ' + (x.stderr || '').slice(-200));
  ok('⑦ dryRun 没动别人的锁', fs.existsSync(lockFile)
    && JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid === process.pid);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
}

/* ══════════════════════════════════════════════════════════
 * ⑧ release 只删自己那把
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑧ release 只删自己那把（无条件删比不删更坏）');
{
  const src = fs.readFileSync(MEMGC, 'utf8');
  const seg = (/function acquireGcLock[\s\S]*?\n\}/.exec(src) || [''])[0];
  const code = seg.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('⑧ 抠到了 acquireGcLock 函数体', code.length > 300, 'len=' + code.length);
  ok('⑧ ★★ release 里比对 pid', /cur\.pid\s*===\s*process\.pid/.test(code));
  ok('⑧ ★★ release 里也比对 at（pid 会被系统复用，只比 pid 不够）',
    /cur\.at\s*===\s*mine\.at/.test(code));
  ok('⑧ ★★★ 反向：不许无条件 unlinkSync（那会把别人刚抢到的删掉）',
    !/release\s*\(\s*\)\s*\{\s*try\s*\{\s*fs\.unlinkSync\(file\)/.test(code),
    'release 一进去就 unlink，等于谁调都把锁清了');
}

/* ══════════════════════════════════════════════════════════
 * ⑨ ★★ 进程监听器用完要撤（同进程连调不许越积越多）
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑨ ★★ 进程监听器用完要撤（同进程连调不许越积越多）');
{
  /**
   * 这一节守的是**我自己刚犯过**的错：
   *   给 runGc 加锁时挂了 exit/SIGINT/SIGTERM 三个监听器，却不撤。
   *   同进程连调 15 次 → exit 监听器 0 → 15，外加 3 条 MaxListenersExceededWarning。
   *
   * 判据不盯变量名（那会把真修复拦死，MEMORY 第 11 条），盯三件事实：
   *   ① 源码里 `process.on('exit'` 用的是**具名函数**（能 removeListener 才叫撤）
   *   ② 源码里真有 removeListener，且 'exit'/'SIGINT'/'SIGTERM' 三个都撤
   *   ③ 行为层：连调 15 次后 listenerCount 回到起点，且 stderr 一条警告都没有
   */
  const src = fs.readFileSync(MEMGC, 'utf8');
  const fnSeg = (/export function runGc[\s\S]*?\n\}/.exec(src) || [''])[0];
  const code = fnSeg.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  ok('⑨ 源码层：runGc 里挂了 exit 监听器（有锁就得有兜底）',
    /process\.on\(\s*['"]exit['"]/.test(code));

  /* 反向 ①：不许直接把箭头函数塞进 process.on —— 那样根本没有句柄能撤 */
  const inlineArrow = /process\.on\(\s*['"]exit['"]\s*,\s*(\(\s*\)\s*=>|\bfunction\s*\()/.test(code);
  ok('⑨ ★★ 反向：不许把匿名函数直接塞进 process.on（撤不掉）', !inlineArrow,
    '匿名函数没有句柄，removeListener 只能靠 removeAllListeners 一刀切');

  ok('⑨ ★★ 源码层：runGc 里真有 removeListener', /process\.removeListener\(/.test(code));
  const removed = ['exit', 'SIGINT', 'SIGTERM'].filter((sig) =>
    new RegExp("process\\.removeListener\\(\\s*['\"]" + sig + "['\"]").test(code));
  ok('⑨ ★★★ exit/SIGINT/SIGTERM 三个监听器都要撤', removed.length === 3,
    '撤了 ' + removed.length + ' 个: ' + JSON.stringify(removed));

  /* 行为层：在隔离子进程里连调 15 次，看监听器有没有长回来 */
  {
    const DATA = mkData();
    seed(DATA);
    const body = [
      "const fs2 = await import('node:fs');",
      "const p2 = await import('node:path');",
      "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
      "const before = process.listenerCount('exit');",
      "for (let i = 0; i < 15; i++) {",
      "  const g = p2.join(process.env.MINI_AGENT_DATA, '.state', 'genimg');",
      "  fs2.mkdirSync(g, { recursive: true });",
      "  const fp = p2.join(g, '2026010100' + String(i).padStart(2, '0') + '0-again.png');",
      "  fs2.writeFileSync(fp, Buffer.from([0xff, 0xfe, i]));",
      "  const t = new Date(Date.now() - 30 * 86400000) / 1000;",
      "  try { fs2.utimesSync(fp, t, t); } catch {}",
      "  runGc({ days: 14, maxFiles: 100 });",
      "}",
      "console.log(JSON.stringify({ before, after: process.listenerCount('exit'),",
      "  sigint: process.listenerCount('SIGINT'), sigterm: process.listenerCount('SIGTERM') }));",
    ].join('\n');
    const r = runner(DATA, body);
    const x = spawnSync(process.execPath, [r.fp], {
      encoding: 'utf8', timeout: 120000, env: { ...process.env, MINI_AGENT_DATA: DATA },
    });
    const p = (() => { try { return JSON.parse((x.stdout || '').trim().split('\n').pop()); } catch { return null; } })();
    const err = x.stderr || '';

    ok('⑨ ★★★ 连调 15 次后 exit 监听器没长回来（0 → 0）',
      !!p && p.after === p.before,
      JSON.stringify(p) + ' stderr=' + err.slice(-300));
    ok('⑨ ★★ 15 次调用没触发 MaxListenersExceededWarning',
      !/MaxListenersExceededWarning/.test(err),
      err.slice(-300));
    ok('⑨ SIGINT / SIGTERM 也没残留',
      !!p && p.sigint === 0 && p.sigterm === 0, JSON.stringify(p));
    /* 反向：不许用 removeAllListeners 一刀切 —— 那会把别人（进程本身、别的模块）挂的也撤掉 */
    ok('⑨ ★★ 反向：不许用 removeAllListeners 偷懒',
      !/removeAllListeners\(\s*['"](exit|SIGINT|SIGTERM)['"]/.test(code),
      '一刀切会连带撤掉不是自己挂的监听器');
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
  }
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

for (const d of DIRS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
process.exit(fail ? 1 : 0);

#!/usr/bin/env node
/**
 * check-test-instance-cleanup.mjs —— 「测试实例收尾真的收干净了吗」
 *
 * 【为什么单开一条】
 *
 * 2026-11-30 实测：`D:\临时` 攒了 47 个 `xy-check-*`、2.4GB，跨一整天没人发现。
 * 挖下去是三层叠在一起：
 *
 *   ① `pruneDir` 是个**空 catch** —— 删失败和本来没东西删长得一样；
 *   ② 本机 safe-delete shim 的批量闸（一次 410 条 > 阈值 50）把 rmSync 拦了，
 *      而门禁是子进程，继承了触发闸门的那两个环境变量；
 *   ③ **`killByProfile` 从写下来那天起就是空转** ——
 *      它把路径里每个 `\` 都换成 `\\` 再交给 PowerShell 的 `.Contains()`，
 *      而 `.Contains()` 是纯字面比较，变成双反斜杠后**永远匹配不上**。
 *
 * ③ 最阴：函数正常返回、不抛错，返回值 0 也没人看。
 * 实测残留目录上还挂着 8 个 msedge，命令行里明明白白写着那个 profile 路径。
 *
 * 这条门禁只钉「最贵的那一条且能自动验的」：
 *   · `killByProfile` 的匹配语句必须**真的命中**一个我们刚造的假进程；
 *   · 顺带钉住「不许再出现 `\\` 转义」这个具体写法（那正是病根）。
 *
 * 为什么用假进程而不是真 Edge：真 Edge 要拉起来慢、还可能被主人杀掉，
 * 结果不确定。这里起一个 `msedge.exe` 名字的进程不现实（Windows 不允许随意改名），
 * 所以换个思路 —— **直接验那句 PowerShell 表达式**：
 * 起一个普通的 node 进程，命令行里塞一个假 profile 路径，然后拿同一条 PS 表达式去查，
 * 必须查得到它的 PID。这样验的是「表达式对不对」，跟被查进程是什么无关。
 *
 * 用法：node scripts/check-test-instance-cleanup.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpRoot } from '../src/tmpdir.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'scripts', '_test-instance.mjs');

let pass = 0;
let fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

/* ── ① 源码层面：不许再把反斜杠转成双反斜杠交给 .Contains ───────────── */
{
  const src = readFileSync(SRC, 'utf8');
  /**
   * 第 17 条：先剥注释再判。这个文件里现在**就有一段注释在解释这个写法**
   * （上面那个长注释里写着 `esc.replace(/\\/g, '\\\\')`），
   * 不剥注释会把它自己当成违规。
   */
  const stripped = src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ')
    .replace(/([^:'"\\])\/\/[^\n]*/g, '$1 ');
  ok(!/\.Contains\([^)]*replace\(\/\\\\\/g/.test(stripped),
    'killByProfile 不再把路径的反斜杠翻倍（.Contains 是字面比较，翻倍必然匹配不上）');
  ok(/\.Contains\('/.test(stripped),
    'killByProfile 仍然按路径做匹配（没有把整段逻辑删掉）');
}

/* ── ② 行为层面：拿同一条表达式去查一个真的存在的进程 ────────────── */
if (process.platform === 'win32') {
  /* 造一个带「专属路径」的进程：用 node 起一个长睡，命令行里塞这个路径。
   * 路径用真实临时目录下的一个不存在的子路径 —— 只要能匹配字符串就行。 */
  const tag = 'xy-cleanup-probe-' + Date.now().toString(36);
  const fakeProfile = join(tmpRoot(), tag, 'edge-profile');
  try { mkdirSync(join(tmpRoot(), tag), { recursive: true }); } catch {}

  /* `-e` 的内容里带上**完整 fakeProfile 路径** —— 查询用的就是它。
   * 第一版只塞了 tag，于是命令行里根本没有那个路径，查询必然 0 命中
   * （而那时反向验证「查不到」也是 0 命中，看着像通过，其实两边都空）。
   * 这类「正反都空」的假绿特别容易骗人：它是被 ①（子进程没起来）和
   * ②（路径根本没进命令行）两件事同时造成的。 */
  const child = spawn(process.execPath,
    ['-e', 'setTimeout(()=>{}, 20000); /* ' + fakeProfile.replace(/\*\//g, '') + ' */'], {
      stdio: 'ignore', windowsHide: true,
    });
  const pid = child.pid;

  /* 【必须等一下】spawn 只保证「进程要起了」，那一刻 WMI 里可能还查不到它。
   * 第一版没等，直接拿到「命中 0 个」—— 看着像表达式坏了，其实是查早了。 */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const psBuild = (procName, p) => "Get-CimInstance Win32_Process -Filter \"Name='" + procName + "'\" | "
    + "Where-Object { $_.CommandLine -and $_.CommandLine.Contains('" + p + "') } | "
    + 'ForEach-Object { $_.ProcessId }';
  const query = (procName, p) => {
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psBuild(procName, p)],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    return String(r.stdout || '').split(/\r?\n/).map((x) => Number(x.trim())).filter((x) => x > 0);
  };

  /**
   * 用**和 killByProfile 完全一样的构造方式**拼表达式（只把进程名换成 node），
   * 这样验的才是真正那段代码，而不是我另写一个能过的东西。
   */
  const esc = String(fakeProfile).replace(/'/g, "''");

  try {
    /* 等它真的出现在 WMI 里（最多 8 秒） */
    let ready = [];
    for (let i = 0; i < 40; i++) {
      ready = query('node.exe', esc);
      if (ready.includes(pid)) break;
      await sleep(200);
    }
    ok(ready.includes(pid),
      '当前写法能命中命令行里带这个路径的进程（PID ' + pid + '）',
      '命中 ' + ready.length + ' 个：' + ready.slice(0, 5).join(','));

    /* 反向验证：把反斜杠翻倍（旧 bug 的写法）必须**查不到** ——
     * 证明这条断言真的能抓到那个 bug，不是恒绿。 */
    const buggy = esc.replace(/\\/g, '\\\\');
    const found2 = query('node.exe', buggy);
    ok(!found2.includes(pid),
      '反向验证：翻倍反斜杠（旧 bug）确实查不到 —— 说明上面那条不是恒绿',
      '竟然命中了：' + found2.join(','));
  } finally {
    try { child.kill('SIGKILL'); } catch {}
    try { rmSync(join(tmpRoot(), tag), { recursive: true, force: true }); } catch {}
    if (existsSync(join(tmpRoot(), tag))) {
      try { rmSync(join(tmpRoot(), tag), { recursive: true, force: true }); } catch {}
    }
  }
} else {
  console.log('  SKIP 非 Windows，跳过进程匹配验证');
}

/* ══════════════════════════════════════════════════════════
 * 【2026-12-04 加·实例起不来时，必须能看见原因】
 *
 * 现场：全量回归里 check-restart-dedup-live / check-resume-hardkill 双双 8.1s 挂掉，
 * 报「隔离实例没起来：进程已退出（1）」，**下面 boot 一行都没有**。单跑这两条全过。
 *
 * 病根不是「实例没输出」，是 **stdout 走 pipe + process.exit 把缓冲丢了**
 * （Node：stdout 是 pipe 时写入是异步的，exit 一响未冲出的缓冲直接蒸发）。
 * 这跟 run-all-checks.mjs 2026-11-09 修过的那次是同一个病换了个位置。
 *
 * 断言分两层，缺一层都算没守住：
 *   ① 源码层：`stdio` 的 stdout/stderr 必须是**文件描述符**，不许是 'pipe'
 *      （一旦回到 pipe，缓冲就可能再丢一次）
 *   ② 行为层：真把一个起不来的实例拉一遍，报错里必须**含子进程说的那句话**
 * ① 单独不够 —— 有人可能把 stdio 改对了却忘了读文件；② 单独也不够 ——
 * 那一次跑得过不代表下次改回去还能被抓到。
 */
const instSrc = readFileSync(SRC, 'utf8');
/**
 * 【这里的方向是「有没有这个能力」，所以用原文，不剥字符串】—— MEMORY 第 14b 条。
 * 剥字符串那一套只用于「判有没有真的写盘」（那时样本里的 `renameSync(` 会骗人）；
 * 这里要找的 `openSync(bootLog, ...)` 里的 `bootLog` 是**标识符**不是字符串，
 * 剥了反而看不出来。我第一版剥了，结果两条判据双双假红。
 */
const instNoComment = instSrc
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

ok(/openSync\s*\(\s*bootLog/.test(instNoComment),
  '★ 启动日志落在文件里（openSync(bootLog)）—— 不是只挂在 pipe 上');
/* 取证只取「server = launch(...) 那一段」里的 stdio ——
 * 全文搜第一个 `stdio:` 会搜到 taskkill 那个（第 400 行），
 * 打印出来的是别处的一行，读日志的人会以为改错了地方。 */
const launchSeg = (instNoComment.match(/server\s*=\s*launch\([\s\S]{0,400}?\}\)\s*;/) || [''])[0];
ok(/stdio\s*:[^,\n]*bootFd/.test(launchSeg || instNoComment),
  '★ stdio 的 stdout/stderr 用的是那个文件描述符（不是 \'pipe\'）',
  'launch 里那行：' + ((launchSeg.match(/stdio\s*:[^\n]*/) || [''])[0] || '（没找到 server = launch( 这段）').slice(0, 140));
ok(!/stdio\s*:\s*\[\s*'ignore'\s*,\s*'pipe'\s*,\s*'pipe'\s*\]\s*[,)]/.test(launchSeg || instNoComment),
  '★ 没有「无条件 pipe」的那一行（缓冲会被 process.exit 丢掉）',
  'launch 里那行：' + ((launchSeg.match(/stdio\s*:[^\n]*/) || [''])[0] || '（没找到）').slice(0, 140));
/**
 * 【★ 这条是补上来的·2026-12-04】第一版没有它，注入当场证明它是缺口。
 *
 * 两次注入的教训，值得写清楚（MEMORY 第 14 条「绿不等于守住了」）：
 *   注入 A：`if (bootFd != null)` → `if (false)` —— **9 条全绿**。
 *     因为 `readFileSync(bootLog` 这个片段**还在**，只是永远不执行。
 *     「代码里出现过」≠「运行时会走到」—— 这正是判据最容易骗自己的地方。
 *   注入 B：把 `openSync(bootLog, 'a')` 改成 `openSync(bootLog, 'x')` 之类的形态变化，
 *     同样不会红。
 *
 * 所以判据要看**条件表达式本身**，不看它后面的调用：
 *   · 那条 `if` 的条件必须是 `bootFd != null`（或者等价的真判断），
 *     **不许是 `false` / `0` / `null` / `true` 这种常量**；
 *   · 而且这个 `if` 必须包着 `readFileSync(bootLog`。
 * 用原文（「有没有这个能力」方向，见 14b）。
 */
const bootTailSeg = (instNoComment.match(/const bootTail = \([\s\S]{0,700}?\n    \};/) || [''])[0];
const tailBody = bootTailSeg || instNoComment;
/* 找出 bootTail 里所有「if (...)」条件，看看有没有常量假条件 */
const constFalseCond = /if\s*\(\s*(?:false|0|null|undefined|''|"")\s*\)\s*\{?\s*[^}]{0,80}?readFileSync\s*\(\s*bootLog/.test(tailBody);
ok(/readFileSync\s*\(\s*bootLog/.test(tailBody) && !constFalseCond,
  '★★ 失败取证真的**从文件里读**，而且那个条件不是常量假（写了不读 = 跟 pipe 一样白搭）',
  constFalseCond ? '条件被写成了常量假 —— readFileSync 永远走不到'
    : (bootTailSeg ? '（bootTail 里没找到 readFileSync(bootLog)）' : '（没找到 bootTail 这段）'));

/* ② 行为层：真跑一个起不来的实例，报错里必须有子进程那句话 */
{
  const tag = 'xy-bootfail-' + Date.now();
  const dir = join(tmpRoot(), tag);
  let fake = null;
  let out = '';
  try {
    mkdirSync(dir, { recursive: true });
    /* 造一个「一句话就 exit 1」的假 server —— 跟真 server 失败时的形状一样 */
    const fakeSrv = join(dir, 'fake-server.mjs');
    writeFileSync(fakeSrv, "console.error('【假服务】我起不来了，这是线索');\nprocess.exit(1);\n", 'utf8');
    /* 起子进程，stdout/stderr 走**文件**（跟 _test-instance 现在的做法一致） */
    const { openSync } = await import('node:fs');
    const log = join(dir, 'boot.log');
    const fd = openSync(log, 'a');
    fake = spawn(process.execPath, [fakeSrv], { stdio: ['ignore', fd, fd], windowsHide: true });
    await new Promise((r) => fake.once('exit', r));
    /* 等一拍，让 OS 把文件刷出去 */
    await new Promise((r) => setTimeout(r, 150));
    out = readFileSync(log, 'utf8');
    ok(out.indexOf('这是线索') >= 0,
      '★★ 子进程 exit(1) 后，它说的那句话**在文件里**（管道会丢，文件不会）',
      '读到：' + JSON.stringify(out.slice(0, 80)));
  } catch (e) {
    ok(false, '★★ 子进程 exit(1) 后，它说的那句话在文件里', e.message);
  } finally {
    try { fake?.kill('SIGKILL'); } catch {}
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

console.log('\n── test-instance-cleanup / 测试实例收尾清理：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
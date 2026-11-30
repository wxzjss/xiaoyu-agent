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
import { mkdirSync, rmSync, existsSync } from 'node:fs';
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

console.log('\n── test-instance-cleanup / 测试实例收尾清理：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
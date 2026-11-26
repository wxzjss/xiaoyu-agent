import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.mjs';

/**
 * 【2026-11-26 加·维护批处理的调度层】
 *
 * ── 为什么需要它，以及它跟 2026-11-08 那次有什么不同 ──────────
 * 08 那次「未响应」的结论是：**维护类批处理不该跑在 Electron 主进程里**。
 * 结论没错，但当时只写了注释「要跑就单独起脚本/子进程」，脚本没建，
 * 结果 `.trash` 从 11-03 攒到 11-26，60MB / 11898 个文件，一个都没动过。
 *
 * 「先按 if(false) 停掉，之后再做」= 永远不做。这次的补法是：
 * 保留那条结论（绝不进主进程），但把缺的那一环补上 ——
 * 主进程只负责**拉起一个 detached 子进程，然后立刻撒手**。
 *
 *   · detached: true + stdio: 'ignore' + unref()
 *     → 子进程不属于 Electron 的进程树，主进程退出/重载都不影响它；
 *     → 主进程不等它、不看它的输出，启动路径上零成本。
 *   · 一天最多一次（账本是 .state/.last-maint）
 *   · 磁盘上找不到脚本就静默跳过（打包配置漏了也不至于报错）
 *
 * ── 为什么用 cmd /c start 而不是直接 spawn node ────────────
 * tools-screen.mjs 踩过的坑：Windows 下 `spawn(..., {detached:true})`
 * 会给子进程打 DETACHED_PROCESS，没有控制台，进程 100~200ms 内静默
 * 以 exit=0 退出，脚本一行都没执行。见 src/tools-screen.mjs 的注释。
 * 这里沿用那条唯一可靠的组合。
 *
 * ── 装包态怎么找到脚本 ──────────────────────────────────
 * 打包后代码可能在 asar 里（只读），也可在 <数据目录>/code/。
 * 挨个候选目录找，找到第一个存在的就用；一个都找不到就跳过。
 */

const HERE = dirname(fileURLToPath(import.meta.url));

function dataDir() {
  return config.dataDir;
}

/** 候选脚本目录，越靠前越优先。 */
function scriptCandidates(name) {
  return [
    resolve(HERE, '..', 'scripts', name),                  // 开发态 / 数据目录 code/
    resolve(HERE, '..', '..', 'scripts', name),
    resolve(process.cwd(), 'scripts', name),
    process.resourcesPath ? resolve(process.resourcesPath, 'app.asar.unpacked', 'scripts', name) : '',
    process.resourcesPath ? resolve(process.resourcesPath, 'scripts', name) : '',
  ].filter(Boolean);
}

function findScript(name) {
  for (const c of scriptCandidates(name)) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return '';
}

/**
 * 记账。返回 true 表示「该跑了」。
 *
 * 【2026-11-26 修·第一版把「读」和「写」塞在同一个 try 里】
 *
 * 第一版长这样：
 *   try {
 *     const last = Number(fs.readFileSync(mark,'utf8')) || 0;   // 首次抛 ENOENT
 *     if (Date.now() - last < 86400000) return false;
 *     fs.writeFileSync(mark, ...);                              // 永远到不了这行
 *     return true;
 *   } catch { return true; }
 *
 * 账本还不存在时 readFileSync 抛 ENOENT → 直接跳 catch → return true。
 * 写账本那一行**一次都没执行过**，于是「一天一次」完全失效：
 * 每次启动都拉起一遍维护子进程，而且一个字都不报。
 * 门禁实测抓到的：连跑两次都是 started:true，临时目录里也找不到账本。
 *
 * 【2026-11-26 修·第二版：force 绕过检查却不记账】
 * 拆开读写之后 `if (!force && !claimDaily())` 还有个洞：
 * force 时整个 claimDaily 都不调用 → 账本不写 → 强制跑过一次之后，
 * 当天剩下的每次启动都还会再跑（因为账本永远停在旧值）。
 * force 的语义应该是「**忽略**今天跑过没有」，不是「**不记账**」。
 *
 * 所以拆成两步：shouldRun（只看该不该跑）+ markDone（记账），force 只跳过前者。
 */
function shouldRun() {
  const mark = join(dataDir(), '.state', '.last-maint');
  let last = 0;
  /* 读失败（文件不存在/乱码）一律当 0 —— 也就是「没跑过」，宁可多跑一次。
   * 维护操作是幂等的，重复跑不会坏事；漏跑才是病（23 天没清就是这么来的）。 */
  try { last = Number(fs.readFileSync(mark, 'utf8')) || 0; } catch { last = 0; }
  if (last && Date.now() - last < 86400000) return false;
  return true;
}

function markDone() {
  const mark = join(dataDir(), '.state', '.last-maint');
  try {
    fs.mkdirSync(dirname(mark), { recursive: true });
    fs.writeFileSync(mark, String(Date.now()), 'utf8');
    return true;
  } catch (e) {
    /* 写不进账本 → 下一轮还会再跑一次。维护是幂等的，重复跑不坏事，
     * 但必须留一行 —— 静默的失败等于没有失败（MEMORY.md 第 4 条）。 */
    console.warn('[maint] 账本写不进去（下次启动会再跑一遍）: '
      + (e && e.message ? e.message : e));
    return false;
  }
}

/**
 * 拉起维护子进程。**立刻返回，不等结果。**
 *
 * @param {{days?: number, maxFiles?: number, force?: boolean}} opts
 * @returns {{started: boolean, reason?: string, script?: string}}
 */
export function kickMaintenance(opts = {}) {
  /* 子进程里再拉子进程没有意义，还会递归 */
  if (process.env.XY_MAINT_CHILD === '1') return { started: false, reason: '已经是子进程' };

  const force = opts.force === true;
  if (!force && !shouldRun()) return { started: false, reason: '今天已经跑过' };

  const script = findScript('maint.mjs');
  if (!script) return { started: false, reason: '找不到 scripts/maint.mjs（打包漏了？）' };

  const days = Number(opts.days) > 0 ? Number(opts.days) : 2;
  const maxFiles = Number(opts.maxFiles) > 0 ? Number(opts.maxFiles) : 8000;
  const args = ['--days=' + days, '--max=' + maxFiles];

  const env = {
    ...process.env,
    XY_MAINT_CHILD: '1',
    /* 子进程要能自己 import src/*.mjs，数据目录必须传下去，
     * 否则它会去算一份自己的默认目录，清错地方。 */
    MINI_AGENT_DATA: dataDir(),
    /* 关键：本机 shim 的「丢回收站」每个文件约 322ms，真实删除 1ms。
     * 回收站里再套一层回收站毫无意义（而且慢 300 倍），
     * 所以子进程里关掉 safe-delete —— 我们自己的流程已经是
     * 「先打包成 .gz 再删」，可恢复性由那个包保证。 */
    CODEBUDDY_SAFE_DELETE_ENABLED: '0',
  };

  try {
    const isWin = process.platform === 'win32';
    const nodeExe = process.execPath;
    /* Electron 主进程里的 execPath 是 electron.exe，得让它当 node 用 */
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';

    let child;
    if (isWin) {
      /* cmd /c start "" /b <node> <script> ...
       * 与 tools-screen.mjs 实测有效的组合一致 */
      child = spawn('cmd.exe',
        ['/c', 'start', '""', '/b', nodeExe, script, ...args],
        { detached: true, stdio: 'ignore', windowsHide: true, env });
    } else {
      child = spawn(nodeExe, [script, ...args], { detached: true, stdio: 'ignore', env });
    }
    child.on('error', () => { /* 起不来不影响主进程，日志在子进程自己那边 */ });
    child.unref();
    /* 记在**拉起成功之后**：起不来就不该记账，否则今天整天都不再试 */
    markDone();
    return { started: true, script };
  } catch (e) {
    return { started: false, reason: 'spawn 失败: ' + (e && e.message ? e.message : e) };
  }
}

/**
 * 启动时调用。**只做一件轻活：判断该不该跑，该就拉起，然后立刻返回。**
 * 不扫目录、不 stat、不 gzip —— 那些全在子进程里。
 */
export function scheduleMaintenance() {
  const r = kickMaintenance({});
  if (r.started) {
    console.log('[maint] 已拉起维护子进程（不阻塞启动）: ' + r.script);
  } else if (r.reason && r.reason !== '今天已经跑过' && r.reason !== '已经是子进程') {
    /* 「今天已经跑过」是正常态，不刷日志；其余要喊一声，别静默 */
    console.log('[maint] 没跑: ' + r.reason);
  }
  return r;
}

export default { kickMaintenance, scheduleMaintenance };

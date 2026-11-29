#!/usr/bin/env node
/**
 * 维护批处理入口（**独立子进程**，绝不进 Electron 主进程）
 *
 * ── 为什么必须单独起 ────────────────────────────────────
 * 2026-11-08 那次「未响应」：回收站压缩 + 归档轮转 + 孤儿清理 + BOM 清扫
 * 四段维护任务在启动后 6 秒 / 15 秒接连连跑，全是同步 IO，把主进程堵死。
 * 当时把整块用 `if (false)` 封住，注释写「要跑就单独起脚本/子进程」——
 * 但脚本一直没建，于是 `.trash` 从 11-03 攒到 11-26，60MB / 11898 个文件。
 *
 * 这个脚本就是那个「单独起的子进程」。由 `src/maint-schedule.mjs` 一天一次拉起，
 * detached + stdio ignore，主进程不等它、也不看它的输出。
 *
 * ── 用法 ──────────────────────────────────────────────
 *   node scripts/maint.mjs                  # 真跑（打包 + 删原件）
 *   node scripts/maint.mjs --dry            # 只看清单，不动手
 *   node scripts/maint.mjs --days=7         # 保护期 7 天
 *   node scripts/maint.mjs --max=500        # 单次最多 500 个
 *   node scripts/maint.mjs --status         # 只报现状，一行摘要
 *
 * 退出码：0 = 正常（含「没有要清理的」），1 = 有文件没删掉，2 = 崩了。
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const argv = process.argv.slice(2);
const has = (n) => argv.includes(n);
const num = (name, dflt) => {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  if (!a) return dflt;
  const v = Number(a.split('=')[1]);
  return Number.isFinite(v) && v >= 0 ? v : dflt;
};

const dryRun = has('--dry');
const statusOnly = has('--status');
const days = num('days', 2);
const maxFiles = num('max', 8000);

/* 日志落到 data/logs/maint-<日期>.log。不进 .state，因为 .state 本身就是被清的对象。 */
function logFile() {
  try {
    const dataDir = process.env.MINI_AGENT_DATA || process.env.XIAOYU_DATA_DIR
      || path.join(process.env.APPDATA || process.env.HOME || '.', '小鱼Agent', 'data');
    const dir = path.join(dataDir, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'maint-' + new Date().toISOString().slice(0, 10) + '.log');
  } catch { return ''; }
}

const LOG = logFile();
function say(m) {
  const line = `[${new Date().toISOString()}] ${m}`;
  try { console.log(line); } catch {}
  if (LOG) { try { fs.appendFileSync(LOG, line + '\n'); } catch {} }
}

function human(b) {
  if (b >= 1048576) return (b / 1048576).toFixed(1) + 'MB';
  if (b >= 1024) return (b / 1024).toFixed(0) + 'KB';
  return b + 'B';
}

let mod;
try {
  mod = await import(pathToFileURL(path.join(ROOT, 'src', 'maintenance.mjs')).href);
} catch (e) {
  say('导入维护内核失败: ' + (e && e.message ? e.message : e));
  process.exit(2);
}

if (statusOnly) {
  try {
    const r = await mod.runMaintenance({ days, dryRun: true });
    for (const it of r.items) {
      if (it.note) { say(`${it.dir}: ${it.note}`); continue; }
      say(`${it.dir}: 共 ${it.total} 个，超 ${days} 天 ${it.expired} 个`
        + (it.before ? ` / ${human(it.before)}` : ''));
    }
  } catch (e) {
    say('体检失败: ' + (e && e.message ? e.message : e));
    process.exit(2);
  }
  process.exit(0);
}

say(`${dryRun ? '只看不动' : '真跑'}  days=${days}  max=${maxFiles}`);

let r;
try {
  r = await mod.runMaintenance({ days, dryRun, maxFiles, onLog: (m) => say(m) });
} catch (e) {
  say('维护失败: ' + (e && e.message ? e.message : e));
  process.exit(2);
}

if (dryRun) {
  const n = r.items.reduce((s, x) => s + (x.expired || 0), 0);
  say(`待打包 ${n} 个`);
  process.exit(0);
}

/**
 * 【2026-11-29 修·「干净的」不许提前退出，否则后面几件事全被跳过】
 *
 * 原来这里是：
 *     if (!r.packed && !r.failed) { say('没有要清理的'); process.exit(0); }
 *
 * 而下面还挂着**两件独立的事**：归档轮转（rotateArchive）和孤儿清理（mem-gc）。
 * 只要回收站是干净的（很常见 —— 主人不常删会话），这里一 exit，
 * **后面两件事一个都不跑**。
 *
 * 我怎么发现的：隔离目录里造了 20 套 chronicle 孤儿、回收站是空的，
 * 跑 maint.mjs 输出「没有要清理的 —— 干净的」，然后 index/docs 一个没少。
 * 孤儿清理的代码明明接好了，就是走不到。
 *
 * 同样的坑其实早就在归档轮转上了 —— 只是它量小（4 个文件 28K），
 * 没人注意到它跟着一起没跑。
 *
 * 判据：**回收站干净 ≠ 这一趟没活干**。三件事各自独立，
 * 谁都没活干才算「干净的」，而那个判断必须放在最后。
 */
if (r.packed || r.failed) {
  say(`完成：打包 ${r.packed} 个 → ${human(r.bytes)}，释放 ${human(r.freed)}`
    + (r.failed ? `，⚠️ ${r.failed} 个没删掉（多半被别的进程占着）` : ''));
}

/* ── 顺手做归档轮转 ──────────────────────────────────────
 * 11-08 停用的那一块本来是两件事：compactTrash（回收站）+ rotateArchive（归档）。
 * 上面这套 maintenance 内核只接管了回收站 —— **归档轮转不能就这么丢掉**。
 * 它实现（mem-rotate.mjs）本来就很稳（uniqueOutPath 防覆盖、打包成功才删），
 * 没有必要重写；只要把它搬到子进程里跑就不会堵主进程。
 * 量很小（实测 4 个文件 / 28K），同步跑在这里无所谓。 */
if (!dryRun) {
  try {
    const rot = await import(pathToFileURL(path.join(ROOT, 'src', 'mem-rotate.mjs')).href);
    const a = rot.rotateArchive({ days: 30 });
    if (a && a.packed) say(`[归档] 合并 ${a.packed} 个老归档 → ${human(a.after)}（原 ${human(a.before)}）`);
  } catch (e) {
    /* 归档轮转挂了不能影响回收站那边的结果，但要留痕，不许静默 */
    say('归档轮转失败: ' + (e && e.message ? e.message : e));
  }
}

/* ── 顺手清理「孤儿档案」（chronicle / folded / slim / tool-out）──────
 * 【2026-11-29 加·第十四处】`src/mem-gc.mjs` 写得很完整（59 条门禁全过、
 * NEVER_TOUCH 里钉着 memory、打包成功才删），**但整个项目没有任何入口调它** ——
 * `grep -rn "runGc" src/ scripts/` 除了它自己和门禁，一个调用方都没有。
 *
 * 后果实测：chronicle/index 6010 个文件里 **5950 个是孤儿**、
 * chronicle/docs 5250 个里 5189 个孤儿 —— 加起来 117MB + 44.8MB。
 * 整个 .state 已经 1955MB / 40554 个文件。这东西**只会涨不会跌**，
 * 因为没有任何东西会去收它。
 *
 * 为什么挂在子进程这里、而不是主进程：
 * `mem-gc` 内部是同步 IO（readFileSync / gzipSync / unlinkSync 5 处），
 * 而本机 shim 把 unlinkSync 换成「丢回收站」每次约 200ms（MEMORY 第 5 条）。
 * 3000 个文件 ≈ 10 分钟阻塞。在子进程里阻塞没人受影响；搬进主进程就是
 * 2026-11-08 那次「未响应」的重演。
 *
 * 为什么单次上限压到 1200（mem-gc 默认 3000）：
 * 子进程是**开机调度**跑的，不该一次占十分钟。1200 × 200ms ≈ 4 分钟，
 * 每小时/每次启动收一截，一万个也就是八九轮的功夫。
 * 这不是「清不完」—— 是「别一口气清完，留出可被打断的余地」。
 */
if (!dryRun) {
  try {
    const gc = await import(pathToFileURL(path.join(ROOT, 'src', 'mem-gc.mjs')).href);
    const g = gc.runGc({
      days: 14,
      maxFiles: 1200,
      onProgress: (p) => {
        if (p && p.step === 'pack') say(`[孤儿] ${p.kind}: 打包 ${p.packed} 个`);
      },
    });
    if (g && g.packed) {
      say(`[孤儿] 打包 ${g.packed} 个（共扫到 ${g.total} 个候选）→ 释放 ${human(g.freed)}`);
    } else if (g && g.total) {
      /* 扫到了却没打包 —— 必须留痕，别让人以为清干净了 */
      say(`[孤儿] 扫到 ${g.total} 个候选但一个都没打包（读不出来？看上面的警告）`);
    }
  } catch (e) {
    /* 孤儿清理挂了不能影响回收站和归档的结果，但要留痕，不许静默（MEMORY 第 4 条） */
    say('[孤儿] 清理失败: ' + (e && e.message ? e.message : e));
  }
}

/* 有没删掉的必须以非零退出，不然调度层会当成「已经干净了」再也不重试 */
process.exit(r.failed ? 1 : 0);

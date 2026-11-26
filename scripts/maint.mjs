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

if (!r.packed && !r.failed) {
  say('没有要清理的 —— 干净的。');
  process.exit(0);
}

say(`完成：打包 ${r.packed} 个 → ${human(r.bytes)}，释放 ${human(r.freed)}`
  + (r.failed ? `，⚠️ ${r.failed} 个没删掉（多半被别的进程占着）` : ''));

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

/* 有没删掉的必须以非零退出，不然调度层会当成「已经干净了」再也不重试 */
process.exit(r.failed ? 1 : 0);

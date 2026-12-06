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

/**
 * ══ 【2026-12-04 加·并发锁：同一批文件被打包两次】══
 *
 * 实测 `.state/_gc` 里有三对**md5 完全相同**的包：
 *   folded/gc-2026-11-29.jsonl.gz      vs  -2    (4a62111dec95…)
 *   slim/gc-2026-11-29.jsonl.gz        vs  -2    (6cb57e8fe9fc…)
 *   tool-out/gc-2026-11-29.jsonl.gz    vs  -2    (61db9d5b4b29…)
 * mtime 相差 6~7 分钟（03:03 → 03:10），包里记录的原件**现在一条都不存在**。
 *
 * 机制（可复现）：mem-gc 的流程是「扫描 → gzip → 写包 → 删原件」，中间没有任何
 * 「我已经在跑了」的互斥。两个进程同时进来：
 *   A 扫到 194 个 → 打包 → 开始删
 *   B 在 A 删完之前扫描 → **扫到同一批 194 个** → 也打包 → 也删
 * A 删掉的 B 删不到（catch 掉），但**两个包都已经落盘了**，内容一模一样。
 * 于是同一天多一份 2.2MB / 7.3MB 的重复包，没有任何人合并、也没有任何东西会清它。
 *
 * 为什么不是「B 应该扫到空」：B 扫描时 A 还没删完，文件确实还在盘上。
 * 判据只能靠互斥，不能靠「先扫后删」的时序运气。
 *
 * 锁的做法：`_gc/.maint.lock` 里写 pid + 启动时间。
 *   · 拿不到锁 → **直接退出 0**（不是失败：另一轮正在干，这轮的活它替我干）
 *   · 锁里的 pid 已经不活着（进程崩了/被杀）→ 视为残锁，抢占继续
 *   · 锁超过 2 小时 → 视为残锁（就算 pid 被系统复用也不算误判，因为没人会跑 2 小时）
 *   · 退出时只删**自己写的**那把锁（比对 pid，防误删别人刚抢到的）
 *
 * 为什么不用 `wx` 模式创建：Windows 上残留的锁文件会让后续每一轮都直接退出 0，
 * 而「一直跳过」和「真没活干」长得一模一样 —— 那就是 MEMORY 第 5 条的老毛病。
 * 所以必须能判残锁。
 */
function acquireLock() {
  const dir = path.join(path.join(process.env.MINI_AGENT_DATA || process.env.XIAOYU_DATA_DIR
    || path.join(process.env.APPDATA || process.env.HOME || '.', '小鱼Agent', 'data'), '.state'), '_gc');
  const file = path.join(dir, '.maint.lock');
  const mine = { pid: process.pid, at: Date.now() };

  const readLock = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  };
  const alive = (pid) => {
    if (!pid || pid === process.pid) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
  };

  try { fs.mkdirSync(dir, { recursive: true }); } catch { return { ok: true, release() {} }; }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      /* `wx`：只有不存在时才能建 —— 这是原子的，两个进程不会同时拿到 */
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, JSON.stringify(mine));
      fs.closeSync(fd);
      return {
        ok: true,
        release() {
          /* 只删自己那把：万一残锁被别人抢了，不许把别人的锁删掉 */
          const cur = readLock();
          if (cur && cur.pid === process.pid && cur.at === mine.at) {
            try { fs.unlinkSync(file); } catch {}
          }
        },
      };
    } catch (e) {
      if (!e || e.code !== 'EEXIST') return { ok: true, release() {} };  // 别的错误不挡活
      const cur = readLock();
      const stale = !cur || !alive(cur.pid) || (Date.now() - Number(cur.at || 0) > 2 * 3600 * 1000);
      if (stale) {
        say('[锁] 发现残锁（pid=' + (cur && cur.pid) + ' 不在了或超 2 小时），抢占继续');
        try { fs.unlinkSync(file); } catch {}
        continue;    // 再试一次 wx
      }
      say('[锁] 另一轮维护正在跑（pid=' + cur.pid + '，' + Math.round((Date.now() - cur.at) / 1000) + ' 秒前启动），这一轮跳过');
      return { ok: false, release() {} };
    }
  }
  return { ok: false, release() {} };
}

const LOCK = dryRun ? { ok: true, release() {} } : acquireLock();
if (!LOCK.ok) {
  /* 退出码 0：不是失败，是「别人已经在干」。调度层不该因为这条重试。 */
  process.exit(0);
}
/* 无论下面怎么退出（含进程被 kill 之外的异常路径），都把锁还回去 */
const releaseLock = () => { try { LOCK.release(); } catch {} };
process.on('exit', releaseLock);
process.on('SIGINT', () => { releaseLock(); process.exit(130); });
process.on('SIGTERM', () => { releaseLock(); process.exit(143); });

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
    /* 【2026-12-05 加·「被别人的锁挡住」和「没活干」必须长得不一样】
     * runGc 现在自己也会拿锁（不只是这个入口拿）。两道锁都在时，
     * 这里几乎不会撞，但 mem-gc.mjs --apply 那条路会和这里撞 ——
     * 那时它返回 packed=0，不点名就变成「这一轮没活干」，而真相是「它在干」。 */
    if (g && g.lockBusy) {
      say(`[孤儿] 另一个进程正在回收（pid=${g.lockHolder}），这一轮跳过 —— 这**不是**「没有孤儿」`);
    }
    if (g && g.packed) {
      say(`[孤儿] 打包 ${g.packed} 个（共扫到 ${g.total} 个候选）→ 释放 ${human(g.freed)}`);
    } else if (g && g.total) {
      /* 扫到了却没打包 —— 必须留痕，别让人以为清干净了 */
      say(`[孤儿] 扫到 ${g.total} 个候选但一个都没打包（读不出来？看上面的警告）`);
    }
    /* 【2026-12-05 加】哪几组打包失败。上面那句「扫到 N 个但一个都没打包」
     * 分不清「全都失败了」和「只有一组失败、别的都成了」—— 这里点名。 */
    if (g && Array.isArray(g.packFail) && g.packFail.length) {
      for (const f of g.packFail) {
        say(`[孤儿] ⚠️ ${f.kind} 这一组打包失败（${f.items} 项，一个都没删，原件安全）: ${f.error}`);
      }
    }
  } catch (e) {
    /* 孤儿清理挂了不能影响回收站和归档的结果，但要留痕，不许静默（MEMORY 第 4 条） */
    say('[孤儿] 清理失败: ' + (e && e.message ? e.message : e));
  }
}

/* 有没删掉的必须以非零退出，不然调度层会当成「已经干净了」再也不重试 */
process.exit(r.failed ? 1 : 0);

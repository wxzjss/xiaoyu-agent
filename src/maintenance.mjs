import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { config } from './config.mjs';

/**
 * 【2026-11-26 加·维护类批处理内核】
 *
 * ── 为什么又开一个文件，不直接改 mem-rotate ─────────────────
 * `mem-rotate.mjs` 那套（compactTrash / rotateArchive）有两个治不好的毛病：
 *
 *   ① 全是同步 IO。`gzipSync` 吞 55MB、`unlinkSync` 一个个删 ——
 *      而本机 shim 把 `unlinkSync` 换成了「丢 Windows 回收站」，
 *      每次大约 200ms。5900 个文件 = 20 分钟纯阻塞。
 *   ② 注释写着「按 BATCH 分批，批次之间让出事件循环（await）」，
 *      但那个循环里**根本没有 await**，函数也不是 async。
 *      注释在描述一个从未实现的设计 —— 这是「看代码以为安全」的典型。
 *
 * 所以不是修，是重做：一个真异步的内核，任何一次删除都不会堵住调用方。
 *
 * ── 为什么不挂在启动路径上 ──────────────────────────────
 * 2026-11-08 那次「未响应」的教训：`setTimeout 15 秒再跑` 只是把卡顿
 * 挪到窗口露面之后，并没有解决堵死。维护批处理必须**搬出主进程**。
 * 这个文件只提供内核，入口在 `scripts/maint.mjs`，由子进程跑。
 * 谁想在主进程里 import 它就等于踩回老坑 —— 所以这里 export 的全是
 * 纯函数/异步函数，一个都不自动执行。
 *
 * ── 为什么只压不删 ─────────────────────────────────────
 * `.trash` 是主人「手滑删了还能捞回来」的最后一道。真删 = 找不回来。
 * 所以流程永远是：读出来 → 打成一个 .jsonl.gz（每行 {path, text}）→
 * 包落稳了才 unlink 原件。包没写成功，一个原件都不许动。
 */

/** 分批大小。每批之间 await 让出一拍，子进程里也是好习惯（能被打断）。 */
const BATCH = 200;

/** 单次上限，防手滑：真跑一次不会超过这么多文件。 */
export const MAX_FILES = 8000;

/**
 * 要清理的地方。
 *
 * 全部是 `.trash`（回收站）—— 别的一概不碰。
 * `memory/` `sessions/` 本体是主人的数据，动一个字都不行。
 * `oversize/.trash` 是超大会话的备份回收站，同样只压不删。
 */
export const TARGETS = ['memory/.trash', 'sessions/.trash', 'oversize/.trash'];

function stateDir() {
  return join(config.dataDir, '.state');
}

function resolveTarget(rel) {
  return join(stateDir(), rel.replace(/\//g, path.sep));
}

/**
 * 递归收集文件（异步）。`.trash` 里有 `_orphans-<日期>/` 这种子目录，
 * 所以要递归；但深度卡在 4 层，别被异常结构拖死。
 *
 * 跳过 `.gz` —— 那是上一轮打好的包，再打包就是压垃圾。
 */
async function collect(dir, base = dir, depth = 0, out = []) {
  if (depth > 4) return out;
  let list = [];
  try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const fp = join(dir, e.name);
    if (e.isDirectory()) { await collect(fp, base, depth + 1, out); continue; }
    if (!e.isFile()) continue;
    if (e.name.endsWith('.gz')) continue;
    if (e.name.includes('.tmp-')) continue;          // 别人正写到一半的别碰
    let st;
    try { st = await fsp.stat(fp); } catch { continue; }
    out.push({
      path: fp,
      relpath: path.relative(base, fp),
      name: e.name,
      size: st.size,
      mtime: st.mtimeMs,
    });
  }
  return out;
}

/** 目标已存在就加序号，绝不覆盖（mem-rotate 那次的教训：renameSync 静默盖掉一批记忆）。 */
function uniqueOut(p) {
  if (!fs.existsSync(p)) return p;
  const m = /^(.*?)(\.jsonl\.gz)$/.exec(p);
  const base = m ? m[1] : p;
  const ext = m ? m[2] : '';
  for (let i = 2; i < 1000; i++) {
    const cand = base + '-' + i + ext;
    if (!fs.existsSync(cand)) return cand;
  }
  return base + '-' + Date.now() + ext;
}

/**
 * 一批文件 → 一个 .jsonl.gz，包落稳了才删原件。
 *
 * 【删完必须核对存在性】本机 shim 的删除是「丢回收站」，
 * **部分失败不抛错**（返回成功但文件还在）。所以不能只信 unlink 的返回值。
 *
 * 【2026-11-26 修·核对不能查得太早】
 * 第一版删完立刻 `existsSync`，结果 3000 个里报了 2951 个「没删掉」——
 * 而实际净减就是 3000。原因是 shim 把 unlink 转成「移入 Windows 回收站」，
 * 那是个**异步搬迁**：unlink 的 promise 已经 resolve，文件却还躺在原地几百毫秒。
 * 于是「立刻查」测到的是自己的时序，不是真实结果。
 * 现在：先按 unlink 是否抛错统计，再等一拍统一复核，只把**确实还在**的算 failed。
 */
async function packBatch(files, outPath) {
  const lines = [];
  /**
   * ══ 【2026-12-03 修·读不出来的文件被「打包成功」顺手删掉了】══
   *
   * 原来读失败只是 `catch { }` 跳过，**但它仍然留在 `files` 里**，
   * 而下面那个删除循环遍历的正是 `files` —— 于是：读不出来 → 没进包 → 原件照样 unlink。
   * 更坏的是复核那段会用 `!existsSync` 把它算成 `packed++`、字节算进 `freed`，
   * 所以日志上显示「3 个全部成功」，**一句话都不报**。
   *
   * 实测（注入 readFile 抛 EACCES，隔离目录，三个文件其中一个是坏的）：
   *   packed=3 / failed=0 / freed=660，而包里只有 2 行，那个文件连同内容永久消失。
   *
   * 这段逻辑管的恰恰是「主人手滑删了还能捞回来」的最后一道 ——
   * `.trash` 里混着超窗消息原文、以及主人往会话里拖过的 png/pdf/zip。
   * 读失败在真实机器上不是理论情况：文件被占用、杀软扫描、ACL 抖动、磁盘坏道都会。
   *
   * 修法：把「真正进了包」的文件单独记一份，删除循环只遍历这一份。
   * 没进包的一律原地不动 —— 宁可这次不回收，也绝不让唯一副本消失。
   */
  const packedFiles = [];
  for (const f of files) {
    try {
      const buf = await fsp.readFile(f.path);
      const asText = buf.toString('utf8');
      const rec = { path: f.relpath };
      if (buf.equals(Buffer.from(asText, 'utf8'))) rec.text = asText;
      else rec.b64 = buf.toString('base64');
      lines.push(JSON.stringify(rec));
      packedFiles.push(f);
    } catch { /* 读不出来 → 不进包，也**不许删**（见上） */ }
  }
  if (!lines.length) return { packed: 0, failed: 0, bytes: 0, freed: 0, unreadable: files.length };

  /**
   * ══ 【2026-12-05 修·和 mem-gc 同一个坑：join 出一个 512MB+ 的单字符串】══
   *
   * 原来这里是 `zlib.gzip(Buffer.from(lines.join('\n'), 'utf8'))`。
   * `.trash` 里混着主人拖进会话的 png / pdf / zip，模板里 `oversize/.trash`
   * 一次就收了 4 个 2571KB 的；批量大起来（或哪天 maxFiles 放开），
   * `join` 造出的单字符串会撞 V8 的 `MAX_STRING_LENGTH`（536870888 ≈ 512MB），
   * 抛 `RangeError: Invalid string length` —— 整个维护批处理一行都写不成。
   *
   * 实测路径：`data/logs/maint-2026-12-04.log:13` 的 `[孤儿] 清理失败: Invalid string length`
   * 就是这条规则在 mem-gc 那边的同款（那边的诱因更明确：genimg 270 项 680MB，
   * base64 后约 907MB）。两个入口一套写法，一起改掉。
   *
   * 修法同 mem-gc：**分批压成多个 gzip 成员拼进同一个文件**，
   * gzip 原生支持多成员（RFC 1952 §2.2），`gunzip` 会自动续解，包格式不变。
   * 第 2 批起补前导 `\n` —— 上一个成员结尾没有换行，不补会把两行粘成一行。
   */
  const CHUNK = 32 * 1048576;
  const parts = [];
  let batch = [];
  let size = 0;
  let first = true;
  const flush = async () => {
    if (!batch.length) return;
    const text = (first ? '' : '\n') + batch.join('\n');
    parts.push(await promisify(zlib.gzip)(Buffer.from(text, 'utf8'), { level: 6 }));
    first = false;
    batch = [];
    size = 0;
  };
  for (const line of lines) {
    if (size && size + line.length + 1 > CHUNK) await flush();
    batch.push(line);
    size += line.length + 1;
  }
  await flush();
  const gz = Buffer.concat(parts);

  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  const tmp = outPath + '.tmp-' + process.pid;
  await fsp.writeFile(tmp, gz);
  await fsp.rename(tmp, outPath);        // 先落稳再删，绝不留半个包

  const errored = new Set();
  for (const f of packedFiles) {
    try { await fsp.unlink(f.path); } catch { errored.add(f.path); }
  }
  /* 给「丢回收站」异步搬迁留一拍，再复核 */
  await new Promise((ok) => setTimeout(ok, 400));

  let packed = 0;
  let failed = 0;
  let freed = 0;
  for (const f of packedFiles) {
    if (!errored.has(f.path) && !fs.existsSync(f.path)) { packed++; freed += f.size; }
    else if (fs.existsSync(f.path)) { failed++; }
    else { packed++; freed += f.size; }   // 抛了错但文件确实没了 → 算成功
  }
  return { packed, failed, bytes: gz.length, freed, unreadable: files.length - packedFiles.length };
}

/**
 * 维护主流程。
 *
 * @param {{days?: number, dryRun?: boolean, maxFiles?: number, onLog?: Function}} opts
 * @returns {Promise<{items: Array, packed: number, failed: number, freed: number, bytes: number, dryRun: boolean}>}
 */
export async function runMaintenance({
  days = 2,
  dryRun = false,
  maxFiles = MAX_FILES,
  onLog = null,
} = {}) {
  const log = (m) => { if (onLog) { try { onLog(m); } catch {} } };
  const cutoff = Date.now() - days * 86400000;
  const tag = new Date().toISOString().slice(0, 10);

  const items = [];
  let packed = 0;
  let failed = 0;
  let freed = 0;
  let bytes = 0;
  let budget = Math.max(0, Number(maxFiles) || MAX_FILES);

  for (const rel of TARGETS) {
    const dir = resolveTarget(rel);
    if (!fs.existsSync(dir)) { items.push({ dir: rel, note: '不存在' }); continue; }

    const all = await collect(dir);
    /* 只取过期的；最老的先压，这样被 maxFiles 截断时留下的是较新的 */
    let old = all.filter((f) => f.mtime < cutoff).sort((a, b) => a.mtime - b.mtime);
    if (!old.length) {
      items.push({ dir: rel, total: all.length, expired: 0, packed: 0, freed: 0 });
      continue;
    }

    /* 【2026-11-26 修·配额用光不能伪装成「没有要清的」】
     *
     * 第一版写的：
     *   if (old.length > budget) old = old.slice(0, budget);
     *   budget -= old.length;
     * memory/.trash 先吃掉全部 3000 个配额 → 轮到 sessions/.trash 时
     * budget 已经是 0 → slice(0,0) 返回 [] → 走「该打包 0 个」的分支 →
     * 日志打 `sessions/.trash: 0 个 → 0KB`，**跟「已经干净了」长得一模一样**。
     * 调度层看到 packed=0 会当成做完了，那 5875 个永远不会再被尝试。
     *
     * 这跟 MEMORY.md 第 10 条是同一个病：先算容量、再动老的；
     * 容量不够时必须**显式说明是被它截断的**，不许静默跳过。 */
    const expiredAll = old.length;
    if (budget <= 0) {
      items.push({
        dir: rel, total: all.length, expired: expiredAll, packed: 0, freed: 0,
        deferred: expiredAll, skippedByBudget: true,
        note: `配额已用完，${expiredAll} 个留到下一轮`,
      });
      log(`[维护] ${rel}: 配额不足，${expiredAll} 个延后（不是干净的）`);
      continue;
    }
    const deferredByBudget = Math.max(0, expiredAll - budget);
    if (expiredAll > budget) old = old.slice(0, budget);
    budget -= old.length;

    const before = old.reduce((s, f) => s + f.size, 0);
    if (dryRun) {
      items.push({ dir: rel, total: all.length, expired: old.length, before, dryRun: true });
      log(`[dry] ${rel}: 该打包 ${old.length} 个 / ${(before / 1024).toFixed(0)}KB`);
      continue;
    }

    let dPacked = 0;
    let dFailed = 0;
    let dBytes = 0;
    let dFreed = 0;
    let dUnreadable = 0;
    for (let i = 0; i < old.length; i += BATCH) {
      const slice = old.slice(i, i + BATCH);
      const out = uniqueOut(join(dir, '_packed', `trash-${tag}-${i / BATCH + 1}.jsonl.gz`));
      const r = await packBatch(slice, out);
      dPacked += r.packed;
      dFailed += r.failed;
      dBytes += r.bytes;
      dFreed += r.freed;
      dUnreadable += (r.unreadable || 0);
      /* 批间让出一拍 —— 就是 mem-rotate 注释里写了但没实现的那一行 */
      await new Promise((ok) => setImmediate(ok));
    }

    packed += dPacked;
    failed += dFailed;
    freed += dFreed;
    bytes += dBytes;
    items.push({
      dir: rel,
      total: all.length,
      expired: expiredAll,
      packed: dPacked,
      failed: dFailed,
      /** 【2026-12-03 加】读不出来所以没进包、也没删的个数。以前这个数根本不存在，
       *  于是「丢了 3 个」和「全成功」在日志上一模一样。 */
      unreadable: dUnreadable,
      before,
      freed: dFreed,
      bytes: dBytes,
      deferred: deferredByBudget,
    });
    log(`[维护] ${rel}: ${dPacked} 个 → ${(dBytes / 1024).toFixed(0)}KB`
      + (dFailed ? `（${dFailed} 个没删掉）` : '')
      + (dUnreadable ? `（★ ${dUnreadable} 个读不出来，原样留着没删）` : ''));
  }

  return { items, packed, failed, freed, bytes, dryRun, days, cutoff };
}

export default { runMaintenance, TARGETS, MAX_FILES };

/**
 * 【每轮指标】
 *
 * 以前判断「她为什么慢」只能翻会话文件数 tool_calls（【检查鱼】265 轮、
 * 【上下文】30 次工具都是这么数出来的）。现在每轮自己记一笔，
 * 下次直接看 .state/harness-metrics.jsonl，不用再考古。
 *
 * 三条原则：不阻塞主流程、文件有上限、只追加不改写任何会话。
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.mjs';

const FILE = path.join(config.dataDir, '.state', 'harness-metrics.jsonl');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_LINES = 4000;

let queue = [];
let flushing = false;

function rotateIfNeeded() {
  try {
    const st = fs.statSync(FILE);
    if (st.size <= MAX_BYTES) return;
    const old = FILE + '.1';
    try { fs.unlinkSync(old); } catch {}
    fs.renameSync(FILE, old);
  } catch {}
}

function flush() {
  if (flushing || !queue.length) return;
  flushing = true;
  const batch = queue;
  queue = [];
  // setImmediate：别让一次磁盘写卡住模型那一轮
  setImmediate(() => {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      rotateIfNeeded();
      fs.appendFileSync(FILE, batch.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    } catch (e) {
      // 指标写失败不该影响干活，但要留个痕，别变成「什么都没发生」
      try { console.warn('[harness-metrics] 写失败：' + String((e && e.message) || e)); } catch {}
    } finally {
      flushing = false;
      if (queue.length) flush();
    }
  });
}

export function appendMetrics(record) {
  if (!record || typeof record !== 'object') return;
  queue.push({ ts: Date.now(), ...record });
  flush();
}

/**
 * 【记忆注入观测 —— B1-3，只读】
 *
 * 为什么加这一笔：会话记忆是每轮**整本**拼进提示词的（persona.mjs 的 memoryBlock），
 * 而且现在没有任何长度上限。要不要裁、裁哪一块，得先有数 —— 这条记录就是那个数：
 * 注入了多少字、固定/滚动/详细/归档各占多少、滚动条 kept/total。
 *
 * 为什么先白名单洗一遍再入队：观测路径的入参可能是 null / 超长字符串 / 循环引用
 * （别信调用方）。只留扁平的数字/短串，JSON.stringify 就永远不会因为观测数据而抛，
 * 队列里也不会混进一个大对象，把同一批别的记录一起带坏。
 * 字段缺失就省略、绝不写 null —— 读的人要能分清「没量到」和「量到 0」。
 *
 * 为什么复用 appendMetrics：落盘/2MB 上限/异步队列/失败静默都是现成的，
 * 再开一条写盘路只会多一处可能坏的。它自动补的 ts 留着不碍事（全文件每行都有）。
 *
 * 开关 `XIAOYU_MEM_METRICS=0` 关掉。**每次现读 process.env，不在模块顶层固化** ——
 * 固化的话门禁脚本改 env 就不生效，「关掉就一条不写」这条根本没法验。
 *
 * @param {{sessionId?:string, chars?:number, blocks?:{fixed?:number, roll?:number,
 *   detail?:number, archive?:number}, keptRoll?:number, totalRoll?:number,
 *   keptDetail?:number, evicted?:number}} rec
 */

/**
 * 【2026-11-27 加·压缩观测】
 *
 * 为什么单独一个记录：压缩是**静默**的（主人要求一个字都不弹），
 * 静默一旦配上「失败也不留痕」，出事时就只剩一句「她好像忘事了」。
 * 这里只写指标文件，不产生任何界面事件 —— 静默不变，可观测补上。
 *
 * rec: { sessionId, reason, before, after, kept, trimmed, trimmedCount, hasSummary, failed }
 * 开关：XIAOYU_COMPACT_METRICS=0 关闭（函数内现读）。
 */
export function noteCompaction(rec) {
  try {
    const v = String(process.env.XIAOYU_COMPACT_METRICS ?? '').trim().toLowerCase();
    if (v === '0' || v === 'false' || v === 'off' || v === 'no') return;
    const r = rec && typeof rec === 'object' ? rec : {};
    const row = { t: 'compaction', at: Date.now() };
    for (const k of ['sessionId', 'reason', 'before', 'after', 'kept', 'trimmed', 'trimmedCount', 'hasSummary', 'failed', 'limit', 'trigger']) {
      if (r[k] !== undefined && r[k] !== null) row[k] = r[k];
    }
    appendMetrics(row);
  } catch (e) {
    try { console.warn('[telemetry] 压缩指标没记上：' + String((e && e.message) || e)); } catch (e2) {}
  }
}
export function noteMemoryInjection(rec) {
  try {
    if (String(process.env.XIAOYU_MEM_METRICS ?? '').trim() === '0') return;
    if (!rec || typeof rec !== 'object') return; // null / 字符串：不是一条记录，忽略
    const out = { t: 'memory/inject', at: Date.now() };
    const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : undefined; };
    const sid = rec.sessionId;
    if (sid !== undefined && sid !== null) {
      try {
        const one = String(sid);
        if (one) out.sessionId = one.slice(0, 128); // 超长 id 也是「别把整行撑爆」
      } catch { /* 连 toString 都抛的对象：当没给 */ }
    }
    for (const k of ['chars', 'keptRoll', 'totalRoll', 'keptDetail', 'evicted']) {
      const n = num(rec[k]);
      if (n !== undefined) out[k] = n;
    }
    const b = rec.blocks;
    if (b && typeof b === 'object') {
      const blocks = {};
      for (const k of ['fixed', 'roll', 'detail', 'archive']) {
        const n = num(b[k]);
        if (n !== undefined) blocks[k] = n;
      }
      if (Object.keys(blocks).length) out.blocks = blocks;
    }
    appendMetrics(out);
  } catch (e) {
    // 观测坏掉绝不许影响这一轮，但要留一行痕 —— 全静默的话「没记录」和「没接上」分不清
    try { console.warn('[memory-metrics] 记注入失败：' + String((e && e.message) || e)); } catch {}
  }
}

/** 读最近 n 条（给检查脚本 / 以后做面板用） */
export function recentMetrics(n = 50) {
  try {
    const lines = fs.readFileSync(FILE, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(n, MAX_LINES))).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

/**
 * 一轮的计量器。
 * 用法：
 *   const m = createTurnMeter(sessionId);
 *   m.startRound(); ... m.endRound({ modelMs, toolCount, usage });
 *   m.noteParallel(stats);
 *   m.finish();   // 落一行
 */
export function createTurnMeter(sessionId) {
  const t0 = Date.now();
  let rounds = 0;
  let toolCount = 0;
  let parallelBatches = 0;
  let parallelCalls = 0;
  let modelMs = 0;
  let toolMs = 0;
  let lastUsage = null;
  let openAt = 0;
  /* 【P1-6】run_command 自述描述的累计计数（本轮 runAgent 的所有圈加总） */
  let descTotal = 0;
  let descFilled = 0;

  return {
    startRound() { openAt = Date.now(); },
    endRound({ modelMs: ms = 0, toolCount: n = 0, usage = null, desc = null } = {}) {
      rounds++;
      modelMs += Number(ms) || 0;
      toolCount += Number(n) || 0;
      if (usage) lastUsage = usage;
      if (desc && Number(desc.total) > 0) {
        descTotal += Number(desc.total) || 0;
        descFilled += Number(desc.withDesc) || 0;
      }
      openAt = 0;
    },
    noteParallel(stats) {
      if (!stats) return;
      parallelBatches += Number(stats.parallelLayers ?? stats.parallelBatches) || 0;
      parallelCalls += Number(stats.parallelCalls) || 0;
      toolMs += Number(stats.elapsedMs) || 0;
    },
    /** 给 done 事件附的摘要（新增字段，不改旧字段） */
    summary() {
      return {
        rounds, toolCount, parallelBatches,
        parallelHitRate: toolCount ? Math.round((parallelCalls / toolCount) * 100) / 100 : 0,
        modelMs, toolMs, wallMs: Date.now() - t0,
        promptTokens: Number(lastUsage?.prompt_tokens) || 0,
        /* 【P1-6】run_command 带自述描述的比例。没调过 run_command 就是 0，别误读 */
        descFillRate: descTotal ? Math.round((descFilled / descTotal) * 100) / 100 : 0,
        descCalls: descTotal,
      };
    },
    finish(extra = {}) {
      const rec = { sessionId: String(sessionId || 'default'), ...this.summary(), ...extra };
      appendMetrics(rec);
      return rec;
    },
  };
}

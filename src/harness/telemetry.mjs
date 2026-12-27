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
/**
 * 【拓扑关口丢弃观测 · 关口组③】
 *
 * agent.mjs 的 assertTopology 在每次请求前清洗历史（repairHistory），
 * 被丢掉的坏工具调用只数个数记一笔，不拼续跑提示、不弹界面——
 * 静默排障用：主人只看到「她好像漏了一步」，这里能查到关口到底丢了几颗。
 *
 * rec: { sessionId, where, dropped }（dropped=本次被丢弃总数）。
 * repairHistory 本身没有 duplicated/orphaned 分项计数返回值（只回洗好的数组），
 * 所以这里只记总数，不硬造拆分。
 * 开关：XIAOYU_REPAIR_METRICS=0/false/off/no 关闭（函数内现读，门禁改 env 才有效）。
 */
export function noteRepairSkipped(rec) {
  try {
    const v = String(process.env.XIAOYU_REPAIR_METRICS ?? '').trim().toLowerCase();
    if (v === '0' || v === 'false' || v === 'off' || v === 'no') return;
    const r = rec && typeof rec === 'object' ? rec : {};
    const row = { t: 'repair-skipped', at: Date.now() };
    for (const k of ['sessionId', 'where', 'dropped']) {
      if (r[k] !== undefined && r[k] !== null) row[k] = r[k];
    }
    appendMetrics(row);
  } catch (e) {
    try { console.warn('[telemetry] repair 丢弃指标没记上：' + String((e && e.message) || e)); } catch (e2) {}
  }
}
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
/**
 * 【2026-11-27 加·首字延迟 / 整轮耗时（B1-4 的后端一半）】
 *
 * 为什么先量这个：主人对「慢」的感受几乎全部来自**第一句正文出现之前**的那段等待。
 * 以前只有 modelMs（模型整轮耗时）—— 而首字延迟对「体感」更接近真相：
 *   首字慢 = 她在想；整轮慢 = 活多。两者混在一个数里，优化就无从下手。
 *
 * 只写指标文件，不产生任何界面事件（静默不变）。
 * rec: { sessionId, firstTextMs, totalMs, outcome }
 * 开关：XIAOYU_LATENCY_METRICS=0 关闭（函数内现读，门禁改 env 才有效）。
 */
export function noteTurnLatency(rec) {
  try {
    const v = String(process.env.XIAOYU_LATENCY_METRICS ?? '').trim().toLowerCase();
    if (v === '0' || v === 'false' || v === 'off' || v === 'no') return;
    const r = rec && typeof rec === 'object' ? rec : {};
    const row = { t: 'turn-latency', at: Date.now() };
    for (const k of ['sessionId', 'firstTextMs', 'totalMs', 'outcome']) {
      if (r[k] !== undefined && r[k] !== null) row[k] = r[k];
    }
    appendMetrics(row);
  } catch (e) {
    try { console.warn('[telemetry] 延迟指标没记上：' + String((e && e.message) || e)); } catch (e2) {}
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
  /* 【2026-11-27 恢复·P2-1/P2-2】前缀稳定性断点数 + 工具 schema 的每轮固定开销 */
  let prefixBreaks = 0;
  const prefixBrokeParts = [];
  let schemaTokens = 0;
  let schemaCalls = 0;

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
    /**
     * 【P2-2】前缀稳定性：只在**真变了**时累加；首轮不算断（没有上一轮可比）。
     * 为什么这么严：开局那一下必然「没有上一轮」，把它记成断点会让看板天天报假红。
     */
    notePrefix(info) {
      const o = info && typeof info === 'object' ? info : {};
      if (o.first === true) return;
      if (o.changed !== true) return;
      prefixBreaks += 1;
      const broke = Array.isArray(o.broke) ? o.broke : [];
      for (const k of broke) {
        const key = String(k || '');
        if (key && !prefixBrokeParts.includes(key)) prefixBrokeParts.push(key);
      }
    },
    /** 【P2-1】工具 schema 每轮固定要付的 token（粗估）。只保留最近一次的值。 */
    noteSchemaTokens(n) {
      const v = Number(n);
      if (!Number.isFinite(v) || v < 0) return;
      schemaTokens = v;
      schemaCalls += 1;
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
        /* 【P2-2】这一轮前缀断了几次、断在哪些块（看板据此判断缓存命中率为什么掉） */
        prefixBreaks,
        prefixBrokeParts: prefixBrokeParts.slice(),
        /* 【P2-1】工具 schema 的固定 token 开销（粗估）与量过几圈 */
        toolSchemaTokens: schemaTokens,
        schemaCalls,
        /* schema 占本轮 prompt 的比例：回答「是不是工具太多把上下文挤爆了」 */
        toolSchemaRatio: (() => {
          try {
            const p = Number(lastUsage?.prompt_tokens) || 0;
            if (!p || !schemaTokens) return 0;
            return Math.min(1, Math.max(0, Math.round((schemaTokens / p) * 1000) / 1000));
          } catch { return 0; }
        })(),
        /* 真缓存命中率（用上游给的 hit/miss 算，不编「98%」那种估值）。
         * 只报了 hit 的网关：miss 用 prompt - hit 推；完全没有 usage 就是 0。 */
        promptCacheHitRate: (() => {
          try {
            const u = lastUsage || {};
            const p = Number(u.prompt_tokens) || 0;
            const hit = Number(u.prompt_cache_hit_tokens ?? u.cached_tokens ?? 0) || 0;
            let miss = Number(u.prompt_cache_miss_tokens);
            if (!Number.isFinite(miss) || miss < 0) miss = Math.max(0, p - hit);
            const total = hit + miss;
            if (!total) return 0;
            return Math.min(1, Math.max(0, Math.round((hit / total) * 1000) / 1000));
          } catch { return 0; }
        })(),
      };
    },
    finish(extra = {}) {
      const rec = { sessionId: String(sessionId || 'default'), ...this.summary(), ...extra };
      appendMetrics(rec);
      return rec;
    },
  };
}

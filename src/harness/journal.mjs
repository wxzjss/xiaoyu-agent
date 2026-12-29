/**
 * 【P1-5 + P2-6 双写影子日志】—— 2026-11-25
 *
 * ## 为什么不重构主路径
 *
 * dsh 的事件溯源是最值得抄的骨骼：一切都先落一条 append-only 事件，状态由事件推出来。
 * 但小鱼的会话是**整份覆盖写**（`sessions-core.mjs` 的 `saveSession`），
 * 改事件溯源等于把落盘那层整个翻新 —— 那是一次高代价重写，不是这一批该做的事。
 *
 * 所以这一版只做**旁路**：会话照旧整份写，另开一份 append-only 的 jsonl。
 * 好处立刻兑现：
 *   · 整份覆盖写有个天生缺陷 —— 写到一半进程被杀，那一份就半截。
 *     旁路是逐条 append，写坏一条只丢一条。
 *   · 「她到底在第几步做了什么」现在只能靠翻会话文件猜（`.state/harness-metrics.jsonl`
 *     只有每轮汇总）；有了事件流，顺序、耗时、成败都是现成的。
 *
 * ## 三条铁律
 *
 * 1. **纯旁路**。任何异常都不许外泄 —— 所有对外函数整体包 try/catch，
 *    catch 里什么都不抛。删掉整个 `.state/journals/` 目录，程序照常跑。
 * 2. **有上限**。单文件 8MB，超了滚动，最多留 3 个（当前 + 两份旧的）。
 *    日志是给自己排查用的，不该变成第二个吃磁盘的东西。
 * 3. **不碰 messages**。这个模块不知道会话长什么样，只收 `(sessionId, type, payload)`。
 *    从签名上就杜绝「顺手改一下历史」的可能。
 *
 * ## 为什么不叫 session-log.mjs
 *
 * 那个名字**已经被占了** —— `src/session-log.mjs` 是「会话日志导出成 zip」的功能
 * （271 行，已提交在 b414f78）。两个完全不同的东西不能同名，所以这个放
 * `src/harness/journal.mjs`（旧同批的 `repeat-guard.mjs` 已于 1.1.111 整道拆除）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.mjs';

/** 单文件上限 8MB */
const MAX_BYTES = 8 * 1024 * 1024;
/** 最多留几个文件（含当前那份） */
const MAX_FILES = 3;
/** 滚动检查的节流：日志是热路径，别每条都 statSync */
const STAT_THROTTLE_MS = 200;
/** 幂等窗口容量：只记最近这么多条键 */
const DEDUP_CAPACITY = 200;

/**
 * 12 个合法事件类型。
 *
 * 前 11 个是计划书点名的，`tools/changed` 是 P2-6（工具集变化也要记 ——
 * 「这轮怎么突然不能用 write_file 了」这种问题，翻这一条就有答案）。
 */
export const JOURNAL_TYPES = Object.freeze([
  'turn/start',
  'turn/end',
  'step/start',
  'step/end',
  'user/message',
  'assistant/message',
  'tool/call',
  'tool/result',
  'compaction/start',
  'compaction/end',
  'tools/changed',
  'error',
]);

const TYPE_SET = new Set(JOURNAL_TYPES);

/** 每个 sessionId 上次 stat 的时间（节流用） */
const _lastStat = new Map();
/** 幂等键的环形表：Set 保证 O(1)，满了整体清空（够用，不搞 LRU） */
const _seen = new Set();

/**
 * sessionId 消毒。
 *
 * 它是**直接拼进文件名**的，不处理就等于把路径穿越的口子开着：
 * `appendJournal('../../settings', ...)` 会写到 journals 目录外面去。
 *
 * 规则：
 *   · 非法字符（Windows 全禁集 + 路径分隔符）换成 `_`
 *   · 去掉开头的点（`.`, `..` 都是危险名）
 *   · 空 / 全是非法字符 → `_default`
 *   · 超长截到 120（Windows 路径总长限制）
 */
export function safeSessionId(sessionId) {
  let s = String(sessionId == null ? '' : sessionId).trim();
  if (!s) return '_default';
  s = s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  s = s.replace(/^\.+/, '_');
  if (!s) return '_default';
  if (s.length > 120) s = s.slice(0, 120);
  /* `.` / `..` 消完之后可能剩个单独的下划线，那是合法的，留着 */
  return s;
}

/** journals 目录（每次现算，方便测试换 dataDir） */
function journalDir() {
  return path.join(config.dataDir, '.state', 'journals');
}

/** 某个会话的日志文件路径 */
export function journalPath(sessionId) {
  return path.join(journalDir(), safeSessionId(sessionId) + '.jsonl');
}

/** 滚动：`.jsonl` → `.jsonl.1` → `.jsonl.2`，最老的丢掉 */
function rotate(file) {
  try {
    /* 从最老的往后挪：先删 `.2`，再把 `.1` 挪成 `.2`，最后把当前挪成 `.1` */
    const oldest = file + '.' + (MAX_FILES - 1);
    try { fs.unlinkSync(oldest); } catch {}
    for (let i = MAX_FILES - 2; i >= 1; i--) {
      const from = file + '.' + i;
      const to = file + '.' + (i + 1);
      try { fs.renameSync(from, to); } catch {}
    }
    fs.renameSync(file, file + '.1');
    return true;
  } catch {
    return false;
  }
}

/** 超上限就滚动（带节流） */
function rotateIfNeeded(file) {
  try {
    const now = Date.now();
    const last = _lastStat.get(file) || 0;
    if (now - last < STAT_THROTTLE_MS) return;
    _lastStat.set(file, now);
    if (_lastStat.size > 400) _lastStat.clear();   // 别让节流表自己长胖
    let st;
    try { st = fs.statSync(file); } catch { return; }   // 文件还不存在，没什么可滚
    if (st.size <= MAX_BYTES) return;
    rotate(file);
  } catch { /* 滚动失败也不该影响写 */ }
}

/**
 * 追加一条事件。
 *
 * @param {string} sessionId
 * @param {string} type 必须是 JOURNAL_TYPES 之一
 * @param {any} payload 任意可 JSON 化的东西（循环引用会被 catch 吞掉）
 * @returns {boolean} 真写进去了返回 true；类型非法 / 写失败 / 幂等命中 都返回 false
 */
export function appendJournal(sessionId, type, payload) {
  try {
    const t = String(type || '');
    if (!TYPE_SET.has(t)) return false;          // 非法类型：拒写，但不抛

    /* 幂等：同键不重复写。键里不含时间戳 —— 要的就是「同一条事件写两次只留一次」。
     *
     * 【2026-11-30 修·键里必须带 sessionId】
     *
     * 原来键是 `t + '|' + JSON.stringify(payload)`，**不含会话**，而写入目标是
     * `journalPath(sessionId)` —— 每个会话一个文件。于是：
     *   A、B 两个会话同一轮都截断了 3 条消息
     *   → payload 都是 `{"count":3}`、type 都是 `compaction/trimmed`
     *   → 键相同 → **B 那条被当成「重复」直接 return false 静默丢弃**
     *   → B 的日记里没有这次截断记录。
     *
     * 危害不大但位置很坏：影子日志**正是「出了问题才来翻」的那条路**。
     * 事后查「B 会话那轮为什么少了几条消息」时，日志是空的 ——
     * 而且它会让人误判成「没发生过」。
     *
     * 这跟同一天修的另外两处（agent.mjs 的本轮计数器、ui-guard 的观察快照）
     * 是同一个形状：**模块级状态没有把会话算进去**。
     * （`_lastStat` 那条已经是按文件路径做 key 的，没问题。） */
    let key = '';
    try {
      key = safeSessionId(sessionId) + '|' + t + '|' + JSON.stringify(payload ?? null);
    } catch {
      /* payload 循环引用 → 没法算 key，也写不出合法 JSON。这种直接拒写。 */
      return false;
    }
    if (_seen.has(key)) return false;
    if (_seen.size >= DEDUP_CAPACITY) _seen.clear();
    _seen.add(key);

    const file = journalPath(sessionId);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    rotateIfNeeded(file);

    const rec = {
      ts: Date.now(),
      sessionId: safeSessionId(sessionId),
      type: t,
      payload: payload ?? null,
    };
    fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
    return true;
  } catch {
    /* 【铁律 1】任何异常都不许外泄 —— 旁路日志坏掉不该让主人那一轮回答失败 */
    return false;
  }
}

/**
 * 读最近 n 条（排查 / 门禁用）。
 * 读失败返回空数组，绝不抛。
 */
export function readJournal(sessionId, n = 50) {
  try {
    const file = journalPath(sessionId);
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    return lines
      .slice(-Math.max(1, Math.floor(n) || 50))
      .map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 列出某个会话的所有日志分片（当前 + 滚动的旧份），新的在前。
 * 给「导出日志」「排查超限」用。
 */
export function listJournalFiles(sessionId) {
  try {
    const base = journalPath(sessionId);
    const out = [];
    if (fs.existsSync(base)) out.push(base);
    for (let i = 1; i < MAX_FILES; i++) {
      const f = base + '.' + i;
      if (fs.existsSync(f)) out.push(f);
    }
    return out;
  } catch {
    return [];
  }
}

/** 门禁用：清掉幂等表（同一个测试里要重复写同一条时必须调它） */
export function _resetJournalDedup() {
  try { _seen.clear(); _lastStat.clear(); } catch {}
}

/** 门禁用：暴露常量，免得测试里硬编码 8MB / 3 */
export const _JOURNAL_LIMITS = Object.freeze({ MAX_BYTES, MAX_FILES, DEDUP_CAPACITY });
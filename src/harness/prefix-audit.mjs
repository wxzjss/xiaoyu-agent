/**
 * 【P2-2 前缀稳定性审计】—— 2026-11-25
 *
 * ## 为什么要有这个
 *
 * 缓存是按**前缀**匹配的：`systemPrompt + contextMessage + toolSchemas` 这三块拼在
 * 每次请求的最前面，它们只要有一个字节变了，从那一位往后的缓存**全部作废**。
 *
 * 已经吃过一次教训（见 `scripts/check-context-cache.mjs` 开头那段）：清单原来塞在
 * 规则末尾，勾一个勾就让后面 42% 的字符失效，每勾一次付一次全价。
 *
 * 那次是靠人肉比对发现的。这类退化最阴的地方是**功能全绿、只是变贵** ——
 * 谁哪天往中间塞一段带时间戳/计数/进度 的内容，命中率当场掉一半，
 * 却没有任何一条现有门禁会红。
 *
 * 所以每轮自己算一遍这三块的 sha1，跟上一轮比，变了就落一条 `prefix/break`，
 * 并写明**是哪一块变的**。下次有人抱怨"最近怎么变贵了"，翻
 * `.state/harness-metrics.jsonl` 里的 `prefixBreak` 字段就有答案，不用考古。
 *
 * ## 三条原则
 *
 * · **纯函数 + 模块级内存表**，不 import 任何业务模块，不碰 messages；
 * · **失败一律吞掉** —— 审计是旁路，绝不能因为它让一輪跑不起来；
 * · **只记「变了」，不记「内容」** —— 落盘的只有 sha1 前 12 位和块名，
 *   不把提示词正文写进日志（那等于把整份提示词复制进 .state，白占地方又漏内容）。
 */

import crypto from 'node:crypto';

/** 参与审计的三块。顺序有意义：缓存就从前往后匹配，越靠前越贵。 */
export const PREFIX_PARTS = ['system', 'context', 'tools'];

/**
 * 每会话上一轮的 sha1 快照。
 *
 * 用 Map 而不是 WeakMap：key 是 sessionId 字符串，不是对象引用 ——
 * 这跟 `agent.mjs` 里 `_midWarnState` 那次踩的坑同源（用 messages 数组当 key
 * 每轮都是新对象，记忆永远从零开始）。
 */
const _last = new Map();
const MAX_SESSIONS = 400;

function sha1(s) {
  try {
    return crypto.createHash('sha1').update(String(s ?? ''), 'utf8').digest('hex');
  } catch {
    return '';
  }
}

/** 三块拼起来的整体 sha1（前缀整体的指纹，给人一眼看的） */
function combinedSha1(parts) {
  return sha1(PREFIX_PARTS.map((k) => String((parts && parts[k]) ?? '')).join('\u0000'));
}

/**
 * 算这一轮的前缀指纹，并跟上轮比。
 *
 * @param {string} sessionId
 * @param {{system?:string, context?:string, tools?:string|Array}} parts
 *        `tools` 可以传已经 stringify 好的串，也可以传 schema 数组（这里帮你 stringify）
 * @returns {{first:boolean, changed:boolean, sha1:string, broke:string[]}}
 *          `first`   —— 该会话第一次审计（没有上轮可比，不算「变了」）
 *          `broke`   —— 变了的块名，按 PREFIX_PARTS 顺序
 */
export function auditPrefix(sessionId, parts = {}) {
  try {
    const key = String(sessionId || 'default');
    const norm = {};
    for (const k of PREFIX_PARTS) {
      const v = parts[k];
      /* tools 常以数组传进来：转成稳定串（按数组顺序，不做深排序 ——
       * 缓存看的就是发出去那个顺序，排序了反而失真） */
      norm[k] = Array.isArray(v) ? JSON.stringify(v) : String(v ?? '');
    }
    const per = {};
    for (const k of PREFIX_PARTS) per[k] = sha1(norm[k]);
    const now = { per, all: combinedSha1(norm) };

    const prev = _last.get(key);
    /* 容量控制：跟 _midWarnState 一样的朴素做法，满了清掉最早的 ——
     * 审计精度不值得我们搞 LRU。 */
    if (!prev && _last.size >= MAX_SESSIONS) {
      const firstKey = _last.keys().next().value;
      if (firstKey !== undefined) _last.delete(firstKey);
    }
    _last.set(key, now);

    if (!prev) return { first: true, changed: false, sha1: now.all, broke: [] };
    const broke = PREFIX_PARTS.filter((k) => prev.per[k] !== now.per[k]);
    return { first: false, changed: broke.length > 0, sha1: now.all, broke };
  } catch {
    /* 审计坏了不该影响干活 —— 交一个「什么都没变」的答案，调用方不用特殊处理 */
    return { first: true, changed: false, sha1: '', broke: [] };
  }
}

/** 清掉某会话（或全部）的快照。给门禁和「重开会话」用 */
export function resetPrefixAudit(sessionId) {
  try {
    if (sessionId == null) _last.clear();
    else _last.delete(String(sessionId));
  } catch {}
}

/**
 * 【P2-1】工具 schema 的 token 粗估。
 *
 * **为什么粗估**：这里每轮都要算一次，上真 tokenizer 就是拿 CPU 换小数点后一位。
 * 口径跟 `scripts/schema-size.mjs` 一致 —— CJK 按 1 字 1 token、ASCII 按 3.5 字 1 token。
 * 量级可信（万级），个位不可信，对「schema 占了多少」这个问题足够了。
 *
 * @param {string|Array} schemas
 * @returns {number} 估算 token 数（整数）
 */
export function roughSchemaTokens(schemas) {
  try {
    const s = Array.isArray(schemas) ? JSON.stringify(schemas) : String(schemas ?? '');
    /* 空表就是零开销，别让 `JSON.stringify([])` 那对括号算出 1 个 token ——
     * 数字虽小，但「没工具却报有开销」会在看板上看起来像个 bug。 */
    if (!s || s === '[]' || s === 'null' || s === 'undefined') return 0;
    let cjk = 0;
    let ascii = 0;
    for (const ch of s) {
      if (ch.charCodeAt(0) > 0x2e7f) cjk++;
      else ascii++;
    }
    return Math.round(cjk + ascii / 3.5);
  } catch {
    return 0;
  }
}
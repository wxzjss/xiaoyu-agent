/**
 * 「哪些工具已经展开过」的会话级账本。
 *
 * 【为什么单独一个文件、而不是塞进 tool-deferral.mjs】
 * tool-deferral.mjs 是**纯函数**（给 schema 列表 → 出存根），不碰任何状态，
 * 这样它能在 subagent 那条路上被安全复用。状态放这里，只被 agent 主循环写。
 *
 * 【为什么按会话】
 * 会场 A 展开了 make_pptx，不该让会场 B 也白背一份它用不到的 schema。
 * 这跟 toolsForTurn 的「按会话开关工具」是同一个理由。
 *
 * 【为什么要封顶】
 * 展开表只增不减的话，一个长会话反复展开不同工具，最后 89 个全在里面 ——
 * 那就跟没做渐进加载一样了，还额外多了 89 次展开开销。
 * 所以按 LRU 封顶 24 个：常用的那几个留在外面，冷门的自然被挤回去重新展开一次。
 */

/** sessionId -> Map<toolName, lastUsedTs> */
const BOOK = new Map();

const MAX_EXPANDED = 24;

function bookOf(sessionId, create = false) {
  const k = String(sessionId || '');
  let m = BOOK.get(k);
  if (!m && create) {
    m = new Map();
    BOOK.set(k, m);
  }
  return m;
}

/**
 * 展开若干工具名。返回「真的存在且被展开了」的那些（调用方负责判断名字对不对）。
 * 名字合法性由调用方（tools.mjs）用 tools 表校验，这里只记账。
 */
export function expandTools(sessionId, names) {
  const m = bookOf(sessionId, true);
  const now = Date.now();
  const ok = [];
  for (const n of names) {
    m.set(n, now);
    ok.push(n);
  }
  /* LRU 封顶：超了就把最久没碰的挤出去。 */
  while (m.size > MAX_EXPANDED) {
    let oldestKey = null;
    let oldestTs = Infinity;
    for (const [k, ts] of m) {
      if (ts < oldestTs) { oldestTs = ts; oldestKey = k; }
    }
    if (oldestKey === null) break;
    m.delete(oldestKey);
  }
  return ok;
}

/** 这个会话现在展开了哪些（给 tool-deferral 用）。 */
export function expandedOf(sessionId) {
  const m = bookOf(sessionId);
  return m ? new Set(m.keys()) : new Set();
}

/** 会话关掉时清账，别让进程越跑越肥。 */
export function forgetSession(sessionId) {
  BOOK.delete(String(sessionId || ''));
}
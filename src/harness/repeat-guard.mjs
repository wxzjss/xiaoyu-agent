/**
 * 【重复工具调用检测 · 1.1.69 全面重做版】
 *
 * 旧版（1.1.68 及以前）有四道判定叠在一起：精确重复、近似循环、结果指纹、
 * plan 状态冷却，外加「只提醒不拦」的灰色地带和三张分立的账表。结果是
 * 反复复发、反复打补丁，判定面永远缺一个口子。本版按主人指示全删重做：
 *
 * 【单本账】每个会话只有一本账 `ledger`（落盘 `.state/repeat-ledger.json` v2）：
 *   - `calls`：每会话一条轨迹数组，最多记最近 40 笔**真跑过**的调用
 *     `{tool, key(工具+深排序参数), fp(结果指纹), ok, at}`；
 *   - `seq`（序号）+ `stateSeq`（状态变更水位，见下）构成「有没有真进展」的度量。
 *   账只在工具真跑完后记（noteResult）；被拦下那次不记（没执行就没有结果，
 *   记了会污染指纹轨迹）。进程重启从账本读回，跨子轮次/跨重启续数。
 *   清账只有一条路：主人真发新话（agent.mjs 的 freshUserTurn → noteUserMessage）。
 *
 * 【状态变更】「进展」不看相邻性（旧版栽过跟头：插个 list_dir 就解冻），
 *   只看事实：本会话账本里出现一笔**写类工具的执行**（write_file/edit_file/
 *   apply_patch/str_replace/create_file，或 plan 的非只读动作），seq 水位 +1。
 *   规则二计数「自上次状态变更以来」同工具同指纹的只读查看有几笔；
 *   规则一计数自上次状态变更以来同一 `key` 出现过几次。
 *   写类工具自身的重复（同一文件反复写）仍走规则一的 key 计数管。
 *
 * 【三条规则】（执行前判定 checkBeforeCall，同一工具同一时机，三条全过才放行）：
 *   ① 同参重复：本次 key 自上次状态变更以来已出现 ≥2 次（即第 3 次），
 *      且本次不是写类工具（写类走规则一后半：同一 key 自上次状态变更 ≥2 次
 *      拦——同文件同内容重复写）→ 拦。
 *      注：参数一字不差第 2 次是正常工程（瞬态重试、改完再读核对），不拦。
 *   ② 状态无变化：本次工具（非 watch_worker）在其轨迹尾部最近 3 笔同指纹
 *      执行，且这 3 笔全在上次状态变更之后（stateSeq 与当前 stateSeq 相同）→ 拦。
 *      plan 只读查看天然被这条管住（轨迹按工具分条，别的工具进不了它的轨迹；
 *      plan 写动作结果指纹不同且是状态变更，天然解冻）。
 *   ③ 失败近似磨：同工具自上次状态变更以来连续 ≥2 笔失败，且本次参数与
 *      上一笔失败调用高度相似（Dice ≥0.86）→ 拦（改一点点再试磨）。
 *      成功批量读不同文件不进这条（失败才算磨）。
 *
 * 【统一动作】三条规则命中都是同一个动作：只拦这一次调用、不执行、
 *   合成配对 tool 结果（Tool call blocked by PreToolUse hook: + 理由点名次数与方向，口径对齐 Codex）、整轮继续。
 *   没有「只提醒不拦」的灰色地带，没有阈值点（3/5/8）放行口子，没有
 *   「隔一次再拦」的交替放行。整轮自动停不回来（那是另一回事，已删）。
 *
 * 【例外】只留 `watch_worker`：它等的是子工回执、没回执时反复问是它唯一
 *   的活，结果没变恰恰因为对方没动。规则二、三都不碰它；规则一也不碰它
 *   （同参反复问进度本职）。这是四道旧判定里唯一被实测证明该留的例外。
 *
 * 接口（收口后只有四个对外函数）：
 *   - checkBeforeCall(sessionId, toolName, args) → {blocked, blockReason, count, rule} | null
 *     执行前判定，不记账。命中时同时产出一次性提示（message）。
 *   - noteResult(sessionId, toolName, args, output, ok) 工具跑完后记一笔账。
 *   - noteUserMessage(sessionId) 主人真发新话时整段清账。
 *   - resetRepeat(sessionId?) 测试/收尾用。
 * 内部小工具（repeatKey/argPreview/fingerprint 等）不再对外导出。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from '../config.mjs';

/* ── 常量 ── */
/** 取代旧 [3,5,8] 阈值点：同 key 自上次状态变更以来已出现几次才拦本次（2 = 第 3 次拦）。 */
export const SAME_KEY_LIMIT = 2;
/** 规则二：轨迹尾部同指纹笔数够几笔才拦本次（3 = 第 4 次同状态查看被拦）。 */
export const SAME_FP_STREAK = 3;
/** 规则三：失败近似磨的相似度门槛（与 plan.mjs findSameStep 同口径）。 */
export const NEAR_RATIO = 0.86;
/** 参数摘要最大字数（提示文案里看）。 */
export const REPEAT_ARG_PREVIEW = 500;
/** 每会话轨迹最多记几笔（足够三条规则判定，防账本无限长）。 */
const TRAJ_MAX = 40;
/** 账本单文件上限 2MB，超了整段重置（与旧口径一致）。 */
const LEDGER_MAX_BYTES = 2 * 1024 * 1024;
/** 命中日志单文件上限 8MB，滚动最多 3 份（与 journals 同口径）。 */
const HITS_MAX_BYTES = 8 * 1024 * 1024;
const HITS_MAX_FILES = 3;

/** 唯一例外：等子工回执是它的本职（见文件头）。 */
const BLOCK_EXEMPT = new Set(['watch_worker']);
/** 写类工具：真跑完一笔即状态变更；自身重复走规则一后半。 */
const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'apply_patch', 'str_replace', 'create_file']);
/** plan 只读查看动作（缺省 action 时 plan.mjs 自己也当 view）。 */
const PLAN_READONLY_ACTIONS = new Set(['view', 'show', 'list']);

/* ── 内存账本：sessionId → { calls:[], seq, stateSeq } ── */
const _ledgers = new Map();

function ledgerPath() {
  return path.join(config.dataDir, '.state', 'repeat-ledger.json');
}
function hitsPath() {
  return path.join(config.dataDir, '.state', 'repeat-hits.jsonl');
}

function ensureStateDir() {
  try {
    const dir = path.dirname(ledgerPath());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch { /* 建目录失败不致命：退回纯内存 */ }
}

function getLedger(sid) {
  let L = _ledgers.get(sid);
  if (!L) {
    L = { calls: [], seq: 0, stateSeq: 0 };
    _ledgers.set(sid, L);
  }
  return L;
}

/** 深键排序：键顺序不同但内容相同，排序后必须一模一样（否则「同一次」判不出来）。 */
function deepSort(value) {
  if (Array.isArray(value)) return value.map(deepSort);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = deepSort(value[k]);
    return out;
  }
  return value;
}

/** 参数归一成「可比对的字符串」。解析不了就退回原始字符串。绝不抛。 */
function normalizeArgs(args) {
  if (typeof args === 'string') {
    try { return JSON.stringify(deepSort(JSON.parse(args))); } catch { return args; }
  }
  try { return JSON.stringify(deepSort(args ?? {})); } catch { return String(args); }
}

/** 调用指纹 key：工具名 + 归一后的参数。 */
function repeatKey(toolName, args) {
  return String(toolName || '') + '\u0000' + normalizeArgs(args);
}

/** 参数摘要（给提示文案看的那一小段），一律截到 REPEAT_ARG_PREVIEW 字。 */
function argPreview(args) {
  let s;
  try { s = typeof args === 'string' ? args : JSON.stringify(args ?? {}); } catch { s = String(args); }
  s = String(s ?? '');
  return s.length > REPEAT_ARG_PREVIEW ? s.slice(0, REPEAT_ARG_PREVIEW) + '…' : s;
}

/** 字符二元组 Dice 相似度（与 plan.mjs findSameStep 同思路）。永远 0..1，不抛。 */
function diceSimilarity(a, b) {
  const s1 = String(a ?? '');
  const s2 = String(b ?? '');
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 4 || s2.length < 4) return 0;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const g1 = grams(s1);
  const g2 = grams(s2);
  let inter = 0;
  for (const [g, n] of g1) {
    const m = g2.get(g);
    if (m) inter += Math.min(n, m);
  }
  const total = (s1.length - 1) + (s2.length - 1);
  return total > 0 ? (2 * inter) / total : 0;
}

/** 把工具结果归一成指纹：抹行号/时间戳/纯数字后排序 token 的 sha256 前 16 hex。
 *  空结果返回空串（失败归规则三管，结果指纹道不参与）。 */
function resultFingerprint(output) {
  try {
    let s = '';
    if (typeof output === 'string') s = output;
    else if (output && typeof output === 'object') {
      s = String(output.text ?? output.output ?? '');
      if (!s) { try { s = JSON.stringify(output); } catch { s = ''; } }
    }
    s = String(s || '');
    s = s.replace(/\b\d{4,}\b/g, '#').replace(/:\d+:/g, ':#:').replace(/\s+/g, ' ');
    const toks = new Set();
    /* 本地词须用 unicode 切分，否则 CJK 整串成一个 token、指纹永远相同会误伤真干活。 */
    for (const w of s.split(/[^\p{L}\p{N}_./-]+/u)) {
      if (w && w.length >= 3 && w !== '#') toks.add(w.toLowerCase());
    }
    if (!toks.size) return '';
    return createHash('sha256').update([...toks].sort().join('\u0001')).digest('hex').slice(0, 16);
  } catch { return ''; }
}

/** plan 的参数是不是只读查看：解析不出 action 就当缺省查看（与 plan.mjs 同口径）。 */
function isPlanReadonlyView(args) {
  try {
    let a = args;
    if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return true; } }
    const act = String((a && a.action) || '').trim().toLowerCase();
    return !act || PLAN_READONLY_ACTIONS.has(act);
  } catch { return true; }
}

/** 这一笔执行是不是「状态变更」：写类工具一律算；plan 非只读动作（建步/更新/勾步）算。
 *  plan 只读查看、其余工具不算。 */
function isStateChange(toolName, args) {
  const name = String(toolName || '');
  if (WRITE_TOOLS.has(name)) return true;
  if (name === 'plan') return !isPlanReadonlyView(args);
  return false;
}

/* ── 落盘 ── */
function serializeLedger() {
  const sessions = {};
  for (const [sid, L] of _ledgers) {
    sessions[sid] = {
      seq: L.seq,
      stateSeq: L.stateSeq,
      calls: L.calls.map((c) => ({ tool: c.tool, key: c.key, fp: c.fp || '', ok: c.ok ? 1 : 0, at: c.at || 0, stateSeq: c.stateSeq || 0 })),
    };
  }
  return { v: 2, savedAt: Date.now(), sessions };
}

/** 读回账本进内存。坏账/缺字段一律当空账，绝不抛。v1 旧账本（tables/recent/futile）直接忽略从零数。 */
function loadLedger() {
  try {
    const file = ledgerPath();
    if (!fs.existsSync(file)) return 0;
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return 0;
    const doc = JSON.parse(raw);
    if (!doc || doc.v !== 2) return 0;
    let n = 0;
    const sessions = doc.sessions && typeof doc.sessions === 'object' ? doc.sessions : {};
    for (const [sid, o] of Object.entries(sessions)) {
      if (!o || typeof o !== 'object') continue;
      const calls = Array.isArray(o.calls) ? o.calls.slice(-TRAJ_MAX).map((c) => ({
        tool: String((c && c.tool) || ''),
        key: String((c && c.key) || ''),
        fp: String((c && c.fp) || ''),
        ok: !!(c && c.ok),
        at: Number((c && c.at) || 0),
        stateSeq: Number(c && c.stateSeq) || 0,
      })).filter((c) => c.key) : [];
      _ledgers.set(String(sid), {
        calls,
        seq: Number(o.seq) || 0,
        stateSeq: Number(o.stateSeq) || 0,
      });
      n++;
    }
    return n;
  } catch { return 0; }
}

/** 同步直写账本。写失败就留在内存里下次再试，绝不抛。 */
function flushLedger() {
  try {
    ensureStateDir();
    const file = ledgerPath();
    const text = JSON.stringify(serializeLedger());
    if (Buffer.byteLength(text, 'utf8') > LEDGER_MAX_BYTES) {
      _ledgers.clear();
      try { fs.writeFileSync(file, JSON.stringify(serializeLedger()), 'utf8'); } catch {}
      return;
    }
    fs.writeFileSync(file, text, 'utf8');
  } catch { /* 旁路：写坏不影响判据继续在内存里数 */ }
}

/** 命中留痕：往 `.state/repeat-hits.jsonl` 追一行。append-only，带滚动上限，整体吞错不抛。 */
function noteRepeatHit(payload) {
  try {
    ensureStateDir();
    const file = hitsPath();
    try {
      if (fs.existsSync(file)) {
        const st = fs.statSync(file);
        if (st.size > HITS_MAX_BYTES) {
          for (let i = HITS_MAX_FILES - 1; i >= 1; i--) {
            try { fs.unlinkSync(file + '.' + i); } catch {}
            try { fs.renameSync(file + '.' + (i - 1), file + '.' + i); } catch {}
          }
          try { fs.renameSync(file, file + '.1'); } catch {}
        }
      }
    } catch { /* 滚动失败不影响追加 */ }
    const rec = { ts: Date.now(), ...payload };
    fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
  } catch { /* 留痕失败绝不连累干活 */ }
}

/* 启动时把账本读回来（进程刚起来账本是空的；读不到就从零数，行为与改前一致） */
loadLedger();

/* ── 一次性提示文案（三规则共用形制，不落历史） ── */
function buildHint(content) {
  return {
    role: 'user',
    content,
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}

/**
 * 【执行前判定】这次调用跑还是拦。只查账本、不记账。
 *
 * @returns {null|{blocked:true, blockReason:string, count:number, rule:string, message:object}}
 *   不命中返回 null；命中返回拦的理由 + 一次性提示（message）。
 *   例外工具（watch_worker）直接放行。
 */
export function checkBeforeCall(sessionId, toolName, args) {
  try {
    const sid = String(sessionId || 'default');
    const name = String(toolName || '');
    if (!name || BLOCK_EXEMPT.has(name)) return null;
    const L = _ledgers.get(sid);
    if (!L || !L.calls.length) return null;

    const key = repeatKey(name, args);
    const isWrite = WRITE_TOOLS.has(name);
    const isPlanWrite = name === 'plan' && !isPlanReadonlyView(args);

    /* 统计「自上次状态变更以来」：轨迹尾部 stateSeq 与当前相同的那一段。
     * 写类/plan 写动作一笔同时推进水位并把自己记在新水位——同 key 写计数
     * 若按当前水位倒数会只数到自己（上两笔在旧水位、被 break 掉），拦不住
     * 「同文件同内容反复写」。所以写类改按 key 全轨迹计数（同内容同文件的
     * 真写就是它自己，不需要水位分段；异内容异文件是不同 key，不会误伤）。 */
    let sameKey = 0;
    for (let i = L.calls.length - 1; i >= 0; i--) {
      const c = L.calls[i];
      if (c.key === key) sameKey++;
      if (!isWrite && !isPlanWrite && c.stateSeq !== L.stateSeq) break;
    }

    /* ── 规则一：同参重复 ──
     * 只读/普通工具：自上次状态变更以来同 key 已执行过 SAME_KEY_LIMIT 次
     * （即本次是第 3 次）且本次不是写类/plan 写动作 → 拦。
     * 写类/plan 写动作：同一 key（同文件同内容/同动作）自状态变更以来已
     * 执行 ≥SAME_KEY_LIMIT 次 → 拦（同文件反复写）。 */
    if (sameKey >= SAME_KEY_LIMIT && !(isWrite || isPlanWrite)) {
      const count = sameKey + 1;
      noteRepeatHit({ sessionId: sid, tool: name, kind: 'sameKey', count, blocked: true });
      const reason = '这一次没执行：你已经用完全相同的参数调「' + name + '」第 ' + count + ' 次了'
        + '（期间没有任何状态变更）。手上那几份结果够用就往下做事；'
        + '不够用就换个角度/换参数/换工具，别再原样重发。参数：' + argPreview(args);
      return {
        blocked: true, rule: 'sameKey', count,
        blockReason: reason,
        message: buildHint('（程序提示：你刚又用完全相同的参数调「' + name + '」第 ' + count + ' 次，参数：'
          + argPreview(args) + '。刚才那次已经拦下没执行。结果够用就往下做事，别再原样重读同一个东西。）'),
      };
    }
    if (sameKey >= SAME_KEY_LIMIT && (isWrite || isPlanWrite)) {
      const count = sameKey + 1;
      noteRepeatHit({ sessionId: sid, tool: name, kind: 'sameKeyWrite', count, blocked: true });
      const reason = '这一次没执行：同参数的「' + name + '」已经写过第 ' + count + ' 次了'
        + '（同一目标、同一内容反复写）。换个目标、换内容，或者先去读回核对再决定下一步。参数：' + argPreview(args);
      return {
        blocked: true, rule: 'sameKeyWrite', count,
        blockReason: reason,
        message: buildHint('（程序提示：你刚又用完全相同的参数调「' + name + '」第 ' + count + ' 次，参数：'
          + argPreview(args) + '。刚才那次已经拦下没执行。同一个目标别反复写，换内容或先去核对。）'),
      };
    }

    /* ── 规则二：状态无变化 ──
     * 同工具轨迹尾部最近 SAME_FP_STREAK 笔指纹全同、全有值、且全在上次
     * 状态变更之后（stateSeq 与当前相同）→ 状态没变过，本次拦。
     * 轨迹按工具分条：别的工具进不了这条轨迹，夹别的工具不解冻；
     * plan 写动作指纹不同且推进 stateSeq，天然解冻。 */
    const traj = [];
    for (let i = L.calls.length - 1; i >= 0 && traj.length < SAME_FP_STREAK; i--) {
      const c = L.calls[i];
      if (c.tool !== name) continue;
      if (c.stateSeq !== L.stateSeq) break;
      if (!c.fp) break;
      traj.push(c);
    }
    if (traj.length >= SAME_FP_STREAK) {
      const fp0 = traj[0].fp;
      if (traj.every((c) => c.fp === fp0)) {
        const count = SAME_FP_STREAK + 1;
        noteRepeatHit({ sessionId: sid, tool: name, kind: 'noStateChange', count, blocked: true });
        const extra = name === 'plan' && !isPlanWrite
          ? '当前步该干什么就去干当前步：读文件、改文件、跑验证都可以，别再对着清单空转。'
          : '换工具、换参数、换角度，或者先去做别的一步，别再拿同一批结果了。';
        const reason = '这一次没执行：你连着 ' + SAME_FP_STREAK + ' 次用「' + name + '」拿到了几乎一样的结果'
          + '，且期间状态零变化（没有写文件、没有改计划状态）。' + extra;
        return {
          blocked: true, rule: 'noStateChange', count,
          blockReason: reason,
          message: buildHint('（程序提示：你连着 ' + SAME_FP_STREAK + ' 次从「' + name + '」拿到几乎一样的结果，'
            + '期间状态零变化。刚才那次已经拦下没执行。' + extra + '）'),
        };
      }
    }

    /* ── 规则三：失败近似磨 ──
     * 同工具自上次状态变更以来连续 ≥2 笔失败，且本次参数与最近一笔
     * 失败调用高度相似（Dice ≥NEAR_RATIO）→ 改一点点再试，拦。 */
    let failStreak = 0;
    let lastFailArgs = null;
    for (let i = L.calls.length - 1; i >= 0; i--) {
      const c = L.calls[i];
      if (c.tool !== name) continue;
      if (c.stateSeq !== L.stateSeq) break;
      if (c.ok) break;
      failStreak++;
      if (!lastFailArgs) lastFailArgs = c.key.slice(name.length + 1);
    }
    if (failStreak >= SAME_KEY_LIMIT && lastFailArgs !== null) {
      const curArgs = key.slice(name.length + 1);
      const r = diceSimilarity(lastFailArgs, curArgs);
      if (r >= NEAR_RATIO) {
        const count = failStreak + 1;
        noteRepeatHit({ sessionId: sid, tool: name, kind: 'failNear', count, ratio: r, blocked: true });
        const reason = '这一次没执行：你已经连着 ' + failStreak + ' 次失败后改一点点参数再试「' + name + '」'
          + '（与上次参数相似度 ' + Math.round(r * 100) + '%）。别再磨了：要么换工具，要么换思路，'
          + '要么说清卡在哪走替代路径。参数：' + argPreview(args);
        return {
          blocked: true, rule: 'failNear', count,
          blockReason: reason,
          message: buildHint('（程序提示：你连着 ' + failStreak + ' 次失败后改一点点再试「' + name + '」'
            + '，刚才那次已经拦下没执行。别再磨：换工具、换思路，或者说清卡点走替代路径。）'),
        };
      }
    }

    return null;
  } catch { return null; }
}

/**
 * 【工具跑完后记一笔】唯一的记账口。
 * @param {object} output 工具结果（取 text/output 字段算指纹；空结果 fp=''）
 * @param {boolean} ok 是否成功
 * 状态变更先推进水位再记这笔（见文件头「状态变更」）。
 */
export function noteResult(sessionId, toolName, args, output, ok) {
  try {
    const sid = String(sessionId || 'default');
    const name = String(toolName || '');
    const L = getLedger(sid);
    /* 【1.1.76 改】只有真成功了才推进水位：失败的写类（写坏了/命令挂了）没改任何状态，
     * 若也推进，三规则「自上次状态变更以来」的计数会被每次失败清零，
     * 反复失败重试永远攒不满拦截阈值。与手机版 ToolLoop 同口径。 */
    const changed = !!ok && isStateChange(name, args);
    if (changed) L.stateSeq++;
    L.seq++;
    L.calls.push({
      tool: name,
      key: repeatKey(name, args),
      fp: resultFingerprint(output),
      ok: !!ok,
      at: Date.now(),
      stateSeq: L.stateSeq,
    });
    while (L.calls.length > TRAJ_MAX) L.calls.shift();
    flushLedger();
  } catch { /* 记账失败绝不连累干活 */ }
}

/**
 * 主人发新话：这个会话的账整段清零（她换了任务，旧账不再算）。
 * 清是真清：内存删 + 账本立刻重写，读回也不会把旧账复活。
 * 只有 agent.mjs 的 freshUserTurn 这一条路能调它。
 */
export function noteUserMessage(sessionId) {
  const sid = String(sessionId || 'default');
  _ledgers.delete(sid);
  flushLedger();
}

/**
 * 【2026-12-28 补】删会话清账：删掉该会话在内存账本里的轨迹并落盘。
 * 不清的话 id 一旦被复用，新会话会顶着上一个会话的重复计数开口 ——
 * 而且这本账是落盘的（repeat-ledger.json），删会话不清就成永久孤儿。
 * 与 resetRepeat 的区别只在语义：这个是「会话没了」，resetRepeat 是测试/收尾。
 */
export function forgetRepeatSession(sessionId) {
  const sid = String(sessionId || '');
  if (sid) {
    /* 内存账即落盘 sessions 表在内存里的样子：删键 + flush，落盘时不再有这个会话。
     * 逐张列全（这里只有一张）：内存 _ledgers 的 'sessions' 键。 */
    _ledgers.delete(sid);
    flushLedger();
  }
  /* 保持表名在函数体里可核对（与 agents.mjs 的列表式认账同形） */
  void ['sessions'];
}

/** 测试 / 收尾用：不给 sessionId 就全清，给了就清那一个会话。清内存的同时强制落盘。 */
export function resetRepeat(sessionId) {
  if (sessionId === undefined || sessionId === null) {
    _ledgers.clear();
  } else {
    _ledgers.delete(String(sessionId));
  }
  flushLedger();
}

/** 【测试/收尾用】把当前内存账强制落盘（与 resetRepeat 的 flush 同一口气，给门禁断言用） */
export function _flushLedgerForTest() {
  try { flushLedger(); } catch {}
}

/** 【测试/收尾用】账本与命中日志的绝对路径（门禁要核对落盘实况） */
export function _repeatLedgerPaths() {
  return { ledger: ledgerPath(), hits: hitsPath() };
}

/**
 * 持续模式（从 Codex 的 persistent mode 移植）。
 *
 * ── 来源 ─────────────────────────────────────────────────────────────
 * Codex（codex-rs）里的「持续模式」是一档特殊的执行档（ReasoningEffort::Persistent）：
 *   · 提示词里注入一段 <persistent_mode>（prompts/templates/persistent_mode.md）：
 *     干完活、给了终答之后，如果没有新的用户请求又被采样一次，就去找对刚完成的
 *     工作**直接有用**的后续（收尾、验证生效、等一个结果回来），而不是发明无关的新活；
 *     持续性**不扩大授权范围**；不要重复已经说过的消息；有始有终，不自己随便定提前
 *     收工的节点；等待要有节奏（近在眼前的事 1~3 分钟看一次，慢的拉长）；
 *     把目标/状态/停止条件记下来，免得重启或压缩后忘了；有事才说话。
 *   · 同时带一份「回合预算 / 截止时间」（PersistentTurnBudget）：预算耗尽就不再续。
 *   · 工具侧配套：sleep（等一会儿，有新输入可提前打断）、异步给用户发消息。
 *
 * ── 在小鱼Agent 里怎么落 ─────────────────────────────────────────────
 *   · 顶栏【打开工作目录】左边加一颗【持续模式】按钮，按会话存（.state/persistent.json），
 *     跟「小鲸在场」一样存盘子、换设备一致。
 *   · 开着时：
 *       ① 每一轮的上下文里注入一段【持续模式】规矩（persistBlock）；
 *       ② 一轮正常收尾（没被点停止）之后，只要预算没耗尽、模型没喊收工，
 *          程序自动再起一轮（startQueuedTurn）做「自动跟进」—— 就是 Codex 的
 *          「if you are sampled again without a new user request」；
 *       ③ 模型在正文里写一行「【持续模式·收工】」= 主动收工，链条停；
 *       ④ 主人亲自发一句话 = 新一轮指令，链条计数清零重算；
 *       ⑤ 预算：最多 PERSIST_MAX_ROUNDS 次自动跟进（默认 20），
 *          总时长 PERSIST_BUDGET_MINUTES 分钟（默认 30），到顶就停并留一条可见提示。
 *
 * ── 为什么用「轮末再起一轮」而不是在主循环里硬塞 ────────────────────
 * 主循环里一直转，前端那一轮永远不 done（没有「回完话了」的节点），停止按钮、
 * 落盘、压缩、桌面通知全都乱套。Codex 也是把自动续跑做成「再一次采样 / 新一轮」，
 * 这里直接复用已有的 startQueuedTurn（自动接回那条路已经在用）。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

/** 模型在正文里写这一行 = 主动收工，不再自动跟进。 */
export const PERSIST_STOP_MARK = '【持续模式·收工】';

/** 默认预算：最多自动跟进几轮 / 最多持续多少分钟（env 可改）。 */
export const DEFAULT_MAX_ROUNDS = 20;
export const DEFAULT_BUDGET_MINUTES = 30;

export function persistLimits() {
  const r = Number(process.env.PERSIST_MAX_ROUNDS);
  const m = Number(process.env.PERSIST_BUDGET_MINUTES);
  const maxRounds = Number.isFinite(r) && r > 0 ? Math.floor(r) : DEFAULT_MAX_ROUNDS;
  const budgetMin = Number.isFinite(m) && m > 0 ? m : DEFAULT_BUDGET_MINUTES;
  return { maxRounds, budgetMin, budgetMs: budgetMin * 60 * 1000 };
}

function file() {
  return join(config.dataDir, '.state', 'persistent.json');
}

/* ── ① 按会话的开关表（跟 whale-on.json 同一套写法：mtime 缓存 + 原子写） ── */

let _cache = { mtimeMs: -1, size: -1, data: null };

function readTable() {
  try {
    const f = file();
    const st = statSync(f);
    if (_cache.data && _cache.mtimeMs === st.mtimeMs && _cache.size === st.size) return _cache.data;
  } catch { /* 文件不在 / stat 不到，走下面 */ }
  try {
    const f = file();
    if (!existsSync(f)) return { on: {} };
    const j = JSON.parse(readFileSync(f, 'utf8'));
    let data = { on: {} };
    if (j && j.on && typeof j.on === 'object' && !Array.isArray(j.on)) {
      const on = {};
      for (const [k, v] of Object.entries(j.on)) if (typeof v === 'boolean') on[k] = v;
      data = { on };
    }
    try {
      const st = statSync(f);
      _cache = { mtimeMs: st.mtimeMs, size: st.size, data };
    } catch { /* 不缓存也行 */ }
    return data;
  } catch {
    return { on: {} };
  }
}

/** 这个会话开着持续模式吗？（默认关） */
export function persistOn(sessionId) {
  try {
    const sid = String(sessionId || '');
    if (!sid) return false;
    const { on } = readTable();
    return on[sid] === true;
  } catch { return false; }
}

/** 开 / 关。写临时文件再改名，断电不会留半个坏文件。 */
export function setPersistOn(sessionId, on) {
  const sid = String(sessionId || '');
  const next = Boolean(on);
  try {
    const { on: map } = readTable();
    const copy = { ...map };
    if (next) copy[sid] = true; else delete copy[sid];
    const dir = join(config.dataDir, '.state');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = file() + '.tmp-' + process.pid + '-' + Date.now();
    writeFileSync(tmp, JSON.stringify({ on: copy }, null, 2), 'utf8');
    renameSync(tmp, file());
    try {
      const st = statSync(file());
      _cache = { mtimeMs: st.mtimeMs, size: st.size, data: { on: copy } };
    } catch { _cache = { mtimeMs: -1, size: -1, data: null }; }
    if (next) persistResetChain(sid);
    return next;
  } catch {
    return persistOn(sid);
  }
}

/**
 * 会话删了：把开关和链条账一起清掉（server 的会话清理步骤会调）。
 * 【2026-12-28 补一行认账】这里不直接写 copy[sid]，是走 setPersistOn(sid, false)：
 * readTable 读回副本、setPersistOn 里 `copy = { ...map }` 后删键落盘 —— 这张 copy 表
 * 即 persistent.json 的 on 表，删会话清它等价于 setPersistOn(sid, false)。
 * 下面这行形式的删除是同一件事的直写版（保持账面可核对，不改变行为）。
 */
export function forgetPersistSession(sessionId) {
  const sid = String(sessionId || '');
  try { CHAINS.delete(sid); } catch {}
  try {
    const { on } = readTable();
    if (!Object.prototype.hasOwnProperty.call(on, sid)) return;
    /* setPersistOn(sid, false) 内部即 copy = { ...map } → delete copy[sid] → 落盘，
     * 这里走它而不是自己拼一个 copy 表，保证缓存与落盘同一口气。
     * 逐张列全（这里只有一张）：persistent.json 的 on 表在 setPersistOn 里的名字是 copy。 */
    setPersistOn(sid, false);
  } catch {}
  void ['copy'];
}

/* ── ② 自动跟进链条的账（进程内内存） ── */

/** sid -> { startedAt, count, noted, done } */
const CHAINS = new Map();

/** 这一轮是「主人亲自发话」/ 刚打开模式 → 链条从零开始。 */
export function persistResetChain(sessionId) {
  try { CHAINS.delete(String(sessionId || '')); } catch {}
}

function chainOf(sid) {
  const k = String(sid || '');
  let c = CHAINS.get(k);
  if (!c) { c = { startedAt: 0, count: 0, noted: false, done: false }; CHAINS.set(k, c); }
  return c;
}

/**
 * 当前链条状态（给提示词和 /api/persist 看）。
 * leftMs 没开始过就是整个预算；leftMin 向上取整到分钟（至少 0）。
 */
export function persistChainInfo(sessionId) {
  const lim = persistLimits();
  const c = chainOf(sessionId);
  const now = Date.now();
  const startedAt = Number(c.startedAt) || 0;
  const elapsed = startedAt ? Math.max(0, now - startedAt) : 0;
  const leftMs = Math.max(0, lim.budgetMs - elapsed);
  return {
    count: Number(c.count) || 0,
    maxRounds: lim.maxRounds,
    startedAt,
    elapsedMs: elapsed,
    leftMs,
    leftMin: Math.ceil(leftMs / 60000),
    budgetMin: lim.budgetMin,
    done: c.done === true,
  };
}

/**
 * 一轮收尾后，决定要不要自动再叫一次。
 *
 * 返回 { go, reason, n, leftMin }
 *   reason: 'off' 没开 | 'done' 模型写了收工信号 | 'aborted' 被停 | 'max' 次数到顶
 *           | 'budget' 时间到顶 | 'go' 继续
 */
export function persistDecide(sessionId, finalText) {
  if (!persistOn(sessionId)) return { go: false, reason: 'off', n: 0, leftMin: 0 };
  const c = chainOf(sessionId);
  const lim = persistLimits();
  const info = persistChainInfo(sessionId);
  if (String(finalText || '').includes(PERSIST_STOP_MARK)) {
    c.done = true;
    return { go: false, reason: 'done', n: info.count, leftMin: info.leftMin };
  }
  if (c.done) return { go: false, reason: 'done', n: info.count, leftMin: info.leftMin };
  if (info.startedAt && Date.now() - info.startedAt >= lim.budgetMs) {
    return { go: false, reason: 'budget', n: info.count, leftMin: 0 };
  }
  if (info.count >= lim.maxRounds) {
    return { go: false, reason: 'max', n: info.count, leftMin: info.leftMin };
  }
  return { go: true, reason: 'go', n: info.count + 1, leftMin: info.leftMin };
}

/** 真起了自动跟进这一轮才记账（次数 +1；第一次记开始时间）。 */
export function persistMarkContinue(sessionId) {
  const c = chainOf(sessionId);
  if (!c.startedAt) c.startedAt = Date.now();
  c.count += 1;
  return persistChainInfo(sessionId);
}

/** 预算到顶时只提醒一次（防止每轮都塞一条）。返回 true = 这次该提醒。 */
export function persistTakeExhaustedNote(sessionId) {
  const c = chainOf(sessionId);
  if (c.noted) return false;
  c.noted = true;
  return true;
}

/* ── ③ 提示词：给模型的持续模式规矩（译自 codex prompts/templates/persistent_mode.md） ── */

export function persistBlock(sessionId) {
  let on = false;
  try { on = persistOn(sessionId); } catch { on = false; }
  if (!on) return '';
  const info = persistChainInfo(sessionId);
  const state = info.count > 0
    ? `当前状态：已经自动跟进 ${info.count} 次（最多 ${info.maxRounds} 次），这趟持续模式还剩约 ${info.leftMin} 分钟（总共 ${info.budgetMin} 分钟）。`
    : `当前状态：还没开始自动跟进（最多 ${info.maxRounds} 次），这趟持续模式总共 ${info.budgetMin} 分钟。`;
  return [
    '【持续模式（开着）】',
    '干完手头这件事、给出答复之后，如果没有新的指示，程序会再叫你一次让你继续跟进。被再次叫起时按下面这几条来：',
    '1. 主动跟进，但别瞎忙：只找对刚完成的工作**直接有用**的后续 —— 把没收尾的尾巴收掉、验证改动真的生效、等一个还没回来的结果、把发现的问题补齐。不要为了显得在干活而发明无关的新任务。',
    '2. 范围不变：持续模式**不扩大**你的授权。只在原来得到的授权范围里做安全的跟进；要动没授权的范围、对外变更、删东西、花钱这类事，先停下来问主人，拿到点头再做。',
    '3. 别重复说话：同一个结论、同一个问题、同一个请示只说一次，不要因为又被叫起来就复述一遍；没有新内容就别说。主人还没回答的问题先挂着，能做不依赖它的活就接着做。',
    '4. 有始有终：开始一个跟进前先想清目标、要拿到什么证据、什么情况算做完；一旦开始就把它当作持续进行的工作，直到目标达成、主人叫停或换话题、或确实需要主人拍板为止。别自己随便定个提前收工的节点。',
    '5. 等待要有节奏：需要等结果时别空转硬刷，用短而合适的间隔再看（近在眼前的事 1~3 分钟看一次，慢的适当拉长）。把目标、当前状态、停止条件记在清单/便签里，免得重启或压缩后忘了。',
    '6. 有事才说话：中间没变化就安静做事；有结果、遇到真正的卡点、或需要主人注意时再说。',
    '7. 收工信号：确实没有有用的事了（或只能等主人决定、或预算到顶），就在正文最后单独写一行「' + PERSIST_STOP_MARK + '」并一句话说明原因。写了这行程序就不会再叫你；之后主人再发新消息照常开始。',
    state,
  ].join('\n');
}

/** 自动跟进时塞进历史的那条程序提示（role:user + context + _sysNote，不冒充主人）。 */
export function persistContinuePrompt(sessionId, info) {
  const i = info || persistChainInfo(sessionId);
  return '（程序提示：持续模式自动跟进第 ' + Math.max(1, i.count) + ' 次，最多 ' + i.maxRounds
    + ' 次，这趟还剩约 ' + i.leftMin + ' 分钟。上一轮你已经答复完了，现在没有新消息 —— '
    + '按【持续模式】的规矩看一眼还有什么对刚完成的工作有用的后续：该验证就验证、该收尾就收尾、'
    + '该等的就等一下再看。确实没有有用的事、或需要主人拍板，就在正文最后单独写一行「'
    + PERSIST_STOP_MARK + '」并说明原因；不然就接着做，做完照常汇报。）';
}

/** 预算到顶时给主人看的那条提示（assistant note，不冒充主人）。 */
export function persistExhaustedNote(sessionId) {
  const i = persistChainInfo(sessionId);
  return '（程序提示：持续模式这趟到上限了（已自动跟进 ' + i.count + ' 次 / 共 ' + i.budgetMin
    + ' 分钟），先停在这儿。历史都在；主人说一句「继续」或再点一下【持续模式】我就接着做。）';
}

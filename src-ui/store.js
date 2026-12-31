/**
 * 对话区的数据桥：把「现有的 LOG_STATE」接进 React 的响应式。
 *
 * 设计约束（规格 4.1 / 步骤 1）：
 *   · **不动 LOG_STATE 的定义与已有调用**。它还在 public/ui/chat.js 里，
 *     `logSetHistory` / `logSetLive` 照旧被外面几十处调用。
 *   · 这里只做两件事：
 *       ① 记住一个版本号（version），数据变了就 +1 并通知订阅者；
 *       ② 把「历史 / 直播之外」的那点状态（本条还没落盘的用户消息、系统提示、
 *          历史窗口起点）收在自己身上 —— 它们本来就是纯前端的临时态。
 *   · React 侧用 `useSyncExternalStore(subscribe, getVersion)` 订阅，
 *     屏幕 = f(turns, liveItems, pendingUser, notes)，没有第三条写入 DOM 的路。
 *
 * 单一数据源仍是 LOG_STATE（turns / liveItems）。这里的数组不复制内容，
 * 只是「多出来的一层壳」。
 */

const listeners = new Set();
let version = 0;

/**
 * 展开态：item key -> true。按 key 记，重渲染只改文本，open 属性不动。
 *
 * 【2026-11-12 修·主人报「切会话之后柜子自己开着/自己合上」】
 *
 * item key 里只有**轮次绝对下标**（`t-81-tl0` / `hub-t-81-tl0`），没有会话身份。
 * 于是 A 会话里把第 81 轮那个柜子点开，切到 B 会话 —— B 的同号轮次拿到同一个 key，
 * 打开状态直接被认成「开着的」：主人看到的是「B 里的柜子莫名其妙自己开了」。
 * 探针（scripts/_t_switch_probe.mjs 三）复现：A 点开柜子 → 切到 B，B 的
 * `details.toolhub[open]` 数 = 1。
 *
 * 这里把 openMap 包成「按当前会话自动加前缀」的一层：
 *   · 调用方（useOpen）的用法一个字都不用改：has / get / set / delete / clear 照旧；
 *   · 真正落账的 key 是 `<sid>|item key`，两个会话的同号轮次互不相干；
 *   · sid 取的是**这一屏**（LOG_STATE.sid），跟屏幕上画的是同一份。
 *
 * 注意：光换 key 还不够。两个会话的行 React key 也可能撞（同样的 `hub-t-81-tl0`），
 * 那样组件实例被复用、`useState` 的初值不会重新读 —— LogView 那边给行 key 加了
 * 会话前缀，保证换屏时每一行都是新实例（见 LogView 里 RowBoundary 的 key）。
 */
const OPEN_PREFIX_SEP = '\u0000';
const openRaw = new Map();
export const openMap = {
  get(key) { return openRaw.get(screenSid() + OPEN_PREFIX_SEP + String(key)); },
  has(key) { return openRaw.has(screenSid() + OPEN_PREFIX_SEP + String(key)); },
  set(key, v) { openRaw.set(screenSid() + OPEN_PREFIX_SEP + String(key), v); return openMap; },
  delete(key) { return openRaw.delete(screenSid() + OPEN_PREFIX_SEP + String(key)); },
  /* 清空是「全清」（所有会话）。切会话时**不**调它 —— 别的会话的展开态要留着。 */
  clear() { openRaw.clear(); },
  get size() { return openRaw.size; },
};


/* ── 辅助切片 ───────────────────────────────────────────────── */

/**
 * 这一屏属于哪个会话（展开态 / 编辑态都按它分账）。
 * 【2026-11-12 统一口径】不自己再算一套 —— 直接用 effectiveSid()
 * （「LOG_STATE.sid 有就用它，没有退 window.sessionId」，见下面那个函数的注释）。
 * 两处各读一套的话，「sid 还没摆上来」那一拍会出现「屏幕说 A、账记在空串」。
 */
function screenSid() {
  return effectiveSid();
}

/** 还没落盘的那句主人消息（乐观插入，落盘后自动消失） */
let pendingUser = [];
/** running true→false 翻转拍的缓冲（见 setLive 内注释）：
 * 待落的 false 快照 + 定时器句柄。
 * 【2026-11-11 补】还要记住「我们准备顶掉的是哪一份快照 / 收到它时历史多长」——
 * 250ms 后靠这两样判断这期间有没有更新的写（见 _fireFalseWrite）。 */
let _falseWritePending = null;
let _falseWriteTimer = 0;
let _falseWriteSid = '';
let _falseWritePrevLive = null;
let _falseWritePrevTurns = 0;
/** 【2026-11-22】工具卡延迟出场用的定时器句柄（见 _syncToolHold 那段） */
let _toolRevealTimer = 0;
/** 系统提示（报错 / 限流 / 断线）。老实现里它挂在屏幕末尾，下次整屏重画时被冲掉 —— 口径照旧。 */
let notes = [];
/**
 * 【2026-11-22 主人要求·别一股脑挤一起：文字先出现，工具卡紧随其后】
 *
 * 主人原话：「我希望不要一股脑把所有消息出现的瞬间全挤一块渲染出来，
 *            先渲染发的消息，消息渲染完了才渲染工具调用消息」。
 *
 * 病根不在数据顺序（服务端 items 本来就是 正文 → 工具，顺序是对的），
 * 而在**同一拍快照里同时出现**：模型吐完一句、立刻发工具调用，
 * 这两个变化落在同一次拉取里 —— React 一次 setState 就把正文和柜子
 * 一起摆上屏，看着就是「凭空蹦出一整块」。正文的打字机还在慢慢吐，
 * 柜子已经抢先压在上面了。
 *
 * 做法：新出现的工具卡先不进屏，记下「它第一次被看见的时刻」，
 * 隔一小会儿（等正文那版先渲染出来）再放行。
 *   · key = 该卡在直播清单里的 key（l-<下标>），换轮就换 key，不会串。
 *   · 只延后**新出现**的卡；已经在屏上的卡不重复延后（否则柜子会一直闪）。
 */
const _toolsHold = new Map();     // key → 第一次被看见的时刻
const TOOL_REVEAL_MS = 260;       // ≈ 正文那一段先渲染出来的时间
/** 每拍快照进来时登记新工具卡的「出场时间」，并清理已经不存在的 */
function _syncToolHold(live) {
  const items = Array.isArray(live?.items) ? live.items : null;
  if (!items) { if (!live) _toolsHold.clear(); return; }
  const now = Date.now();
  const alive = new Set();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.k !== 'tool') continue;
    const key = 'l-' + i;
    alive.add(key);
    if (!_toolsHold.has(key)) _toolsHold.set(key, now);
  }
  for (const k of _toolsHold.keys()) if (!alive.has(k)) _toolsHold.delete(k);
}
/** 这张工具卡现在该不该出现（刚冒出来的先等一会儿） */
function _toolVisible(key, now) {
  const t = _toolsHold.get(key);
  if (t === undefined) return true;        // 没登记过（历史/换屏）→ 不拦
  return now - t >= TOOL_REVEAL_MS;
}
/** 有卡还在等 → 告诉外面「一会儿还要重画一次」 */
function _anyToolHolding(now) {
  for (const t of _toolsHold.values()) if (now - t < TOOL_REVEAL_MS) return true;
  return false;
}
/** 历史窗口起点（只画最近 N 轮）。key 是 sid。 */
const histWin = new Map();

/* ── 【1.1.111·触顶解锁已压缩历史】──────────────────────────────
 * 主人令：保留【这段对话已压缩】【看摘要】，滚轮触顶后再往上滚一次解锁
 * 以前历史消息可见（对标 WorkBuddy：压缩只是 timeline 事件、原文不消失）。
 * 解锁 = 前端把存档段 turns prepend 到摘要条之前，**只画、不进上下文**
 * （session.messages 一字不动；门禁钉死）。切会话收摊（见 setHistory）。
 * key 是 sid，值是 turn 数组（按解锁顺序：先解锁的段在前、后解锁的接在其后，
 * 直到最老段）。解锁状态只在内存里，刷新页面重新触顶即可再拉。 */
const archUnlocked = new Map();   /* sid -> { segs: [segId...], turns: [...], loadingSeg: string|null } */

/* ── 【1.1.111·正在压缩上下文提示】主人令：压缩时和 WorkBuddy 一样亮一行提示。
 * 不画工具卡、不进气泡：只是店里的一盏灯，压完（compressed 事件 / done / aborted /
 * error）立刻灭。状态只在内存（刷新即没），sid 分账防跨屏。存档条目外独立一条线。 */
const compState = new Map();        /* sid -> {tree:any,on:boolean,timer} */
let _compSeq = 0;

export function setCompressing(sid, on) {
  const _sid = String(sid || '') || effectiveSid();
  if (!_sid) return;
  const cur = compState.get(_sid) || { on: false, timer: 0 };
  if (cur.timer) { try { clearTimeout(cur.timer); } catch (e) {} cur.timer = 0; }
  cur.on = !!on;
  if (on) {
    /* 保险：事件丢了（SSE 断开、页面切换）也别把「正在压缩」钉死在屏上 */
    cur.timer = setTimeout(() => {
      const c = compState.get(_sid);
      if (c && c.on) { c.on = false; bump(); }
    }, 120000);
  }
  compState.set(_sid, cur);
  bump();
}

export function isCompressing(sid) {
  const c = compState.get(String(sid || '') || effectiveSid());
  return !!(c && c.on);
}

export function compressingSeq() { return _compSeq; }

function unlockedFor(sid) {
  const st = archUnlocked.get(String(sid || ''));
  return st && Array.isArray(st.turns) ? st.turns : [];
}

/** 这个会话已经解锁了哪些段（LogView 触顶时判断还有没有下一段可解锁）。 */
export function unlockedSegs(sid) {
  const st = archUnlocked.get(String(sid || ''));
  return st && Array.isArray(st.segs) ? st.segs.slice() : [];
}

/** 触顶再滚一次：拉一段存档 turns 并入解锁列表（拉一段画一段）。segId 由调用方
 * 按「摘要条从老到新」给下一个还没解锁的；拉失败返回 {ok:false,error} 不改账。 */
export async function unlockSegment(sid, segId) {
  const _sid = String(sid || '') || effectiveSid();
  const _seg = String(segId || '');
  if (!_sid || !_seg) return { ok: false, error: '没有可解锁的段号' };
  let st = archUnlocked.get(_sid);
  if (!st) { st = { segs: [], turns: [], loadingSeg: null }; archUnlocked.set(_sid, st); }
  if (st.segs.includes(_seg) || st.loadingSeg === _seg) return { ok: false, error: '这一段已经在看啦' };
  if (st.loadingSeg) return { ok: false, error: '正在拉上一段，稍等一下' };
  st.loadingSeg = _seg;
  try {
    const r = await fetch('/api/csum-turns?sid=' + encodeURIComponent(_sid) + '&seg=' + encodeURIComponent(_seg))
      .then((x) => x.json()).catch(() => null);
    if (!r || !r.ok) {
      st.loadingSeg = null;
      return { ok: false, error: (r && r.error) || '拉不到这一段存档' };
    }
    const turns = Array.isArray(r.turns) ? r.turns : [];
    /* 【顺序钉死】st.turns 是「从老到新」的整列：先解锁的段是离人最近的（新侧）
     * 在后，后解锁的段更老须排到前面——新段拼在已看内容之前（prepend 语义），
     * 否则两段都解锁后新老写反、key 也跟着乱。 */
    if (!st.segs.includes(_seg)) st.segs.push(_seg);
    st.turns = turns.concat(st.turns);
    st.loadingSeg = null;
    bump();
    return { ok: true, seg: _seg, count: turns.length, structured: r.structured !== false };
  } catch (e) {
    st.loadingSeg = null;
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 存档条目被回退/删除后：把这个会话的解锁账清掉（盘上已变，重新触顶拉新版）。 */
export function forgetUnlocked(sid) {
  const _sid = String(sid || '') || effectiveSid();
  if (archUnlocked.delete(_sid)) bump();
}
let seq = 0;

/**
 * 【2026-11-10 修·主人报「回复中切会话会串消息」】
 *
 * pendingUser 必须按会话记账。原来它是全局一锅：
 * 在 A 会话发话（乐观气泡入账）→ 跑动中切到 B → setHistory(B) 时
 * dropLandedPending 只收「在 B 的历史里命中」的账 —— A 那句在 B 的历史里
 * 当然不存在，判据不命中就**保留** → React 把它画在 B 的屏幕上，
 * 主人当面看到 A 的话串进了 B。
 *
 * 现在每颗 pend 记下它属于哪个 sid；画的时候只画「本屏的」；
 * setHistory 换屏时顺手把别人家的账清掉。
 */

/* ── 编辑态（2026-11-10 A1：编辑框进 React，不再被提交回流冲掉） ── */

/**
 * 正在编辑哪一条：{ key, at }。正文草稿（editText）不放这儿 ——
 * 它住在 EditArea 组件自己的 state 里（打字只重渲染编辑框那一个组件，
 * 不用每敲一个字就把整屏账本 bump 一遍）。
 *
 * 为什么必须在 store 里：编辑按钮是 attachEdit 挂的（.msgActions 容器里），
 * 点下去要把「哪一行换成编辑框」这件事告诉 React —— 数据进 store，
 * 屏幕才有唯一画法。旧的手写 textarea 一开就把 bubble.textContent 清空，
 * 下一个流式 tick / 重渲染一来，输入框连着原内容一起被冲掉 —— 就是审查实测的
 * 「编辑框一开就清空原内容」。现在 textarea 由 React 受控渲染，
 * 提交回流只会让「同一行」在「气泡 ⇄ 编辑框」之间按 state 切换，谁也冲不掉谁。
 */
/**
 * 【2026-11-12 修·主人报「切到别人身份/别的会话之后，旧消息的编辑框还在」】
 *
 * 编辑态原来是全局一个 `{key, at}`。而 key 里只有轮次下标（`t-80`），
 * 于是「正在编辑 A 会话第 80 轮」切到 B 会话 —— B 的第 80 轮 key 一模一样，
 * 屏幕上当场给 B 的这句话套上编辑框（探针三/四 复现：
 * 切到 B 后 `#log textarea.editArea` 数 = 1，getEdit() 还是 A 的 {key:'t-80'}）。
 * 更糟的是那颗 `at` 是 A 的回退下标，主人要是随手点「存上」，
 * 改的就是 B 里同下标的**另一句话**。
 *
 * 现在：edit 带上它属于哪个会话；
 *   · getEdit() 只在「还是这一屏」时才交出去（key 撞了也不认）；
 *   · setHistory 换屏时直接清掉（切走 = 放弃这次编辑，草稿不留到别人屏幕上）。
 */
let edit = null;

/**
 * 进入编辑态（key：item 的 key；at：回退点下标，保存时要用）。
 * 【1.1.111·存档编辑】arch 给出时（{segId,segLocal}）：这行活在压缩存档里，
 * 保存走存档通道只改存档文件，绝不把 segLocal 当会话真下标去改当前会话。
 * 存档必须结构化（structured!==false）；老纯文本段没有真结构，不进编辑态。
 */
export function beginEdit(key, at, arch) {
  edit = {
    key: String(key || ''),
    at: Number.isFinite(Number(at)) ? Number(at) : null,
    sid: screenSid(),
    arch: arch && arch.segId && Number.isFinite(Number(arch.segLocal))
      ? { segId: String(arch.segId), segLocal: Number(arch.segLocal) }
      : null,
  };
  bump();
}

/** 退出编辑态（存完 / 不改了 / 这一行被 key 对不上的一次重渲染顶掉） */
export function endEdit() {
  if (!edit) return;
  edit = null;
  bump();
}

/** 正在编辑的那一条 —— 只属于**这一屏**（换了会话就当没在编辑） */
export function getEdit() {
  if (!edit) return null;
  return edit.sid === screenSid() ? edit : null;
}

/* ── 订阅 ───────────────────────────────────────────────────── */

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getVersion() {
  return version;
}

/**
 * 数据变了：+1 版本号，通知所有订阅者。
 *
 * 【为什么通知要推到微任务里，而不是当场同步调用】
 *
 * 这几个写入口（logSetHistory / logSetLive / pushNote …）是**页面里的经典脚本**
 * 在调的，调用时机不受我们控制 —— 其中有些就落在 React 的提交阶段里
 * （比如 boot 一边画一边补历史）。同步通知会让 React 在「正在提交这棵树」
 * 的过程中被要求立刻同步重渲染，实测后果是提交阶段抛
 * `removeChild: The node to be removed is not a child of this node`，
 * 而那个阶段没有错误边界接得住 —— **整棵树被卸载，屏幕一片空白**。
 *
 * 推到微任务里做就干净了：React 在这一拍的提交一定做完，下一次更新是
 * 「已有树 → 新树」的正常更新。代价是屏幕晚上一个微任务（肉眼不可见），
 * 换掉的是一整类「时序撞车」的可能。
 */
let pendingNotify = false;

export function bump() {
  version += 1;
  if (pendingNotify) return;
  pendingNotify = true;
  const fire = () => {
    pendingNotify = false;
    for (const fn of Array.from(listeners)) {
      try {
        fn();
      } catch (e) {
        try { console.warn('[log-store] 订阅者抛错:', e && e.message ? e.message : e); } catch (e2) {}
      }
    }
  };
  try { queueMicrotask(fire); } catch (e) { fire(); }
}

/* ── 底层状态读取（LOG_STATE 住在 chat.js 里） ─────────────── */

function logState() {
  const s = window.__logState;
  if (s && typeof s === 'object') return s;
  return { sid: '', turns: [], live: null };
}

/**
 * 【2026-11-11 补·「这一屏是谁」的唯一口径】
 *
 * LOG_STATE.sid 是 **setHistory 之后**才摆上来的，可乐观气泡是「按下发送那一刻」
 * 同步记账、也是「这一刻」就要画的。两边若各读一套，空 sid 那段窗口期就出鬼：
 *   · 记成空 sid → getSnapshot 的 `!p.sid` 放行 → **每一屏都画**，且
 *     dropPendingForScreen 的 `p.sid && p.sid !== 本屏` 永远清不掉 = 跨屏孤儿；
 *   · 记成真 sid、读侧却还拿空 sid 比 → 刚发的那句**这一拍不画**（主人看到「我的话没上屏」）。
 *
 * 所以记账、读快照、清本屏这三处统一走这里：LOG_STATE.sid 有就用它，
 * 没有就退到 window.sessionId（index.html:19318 那个 getter，跟 sessionId 同源）。
 */
function effectiveSid() {
  const s = String(logState().sid || '');
  if (s) return s;
  try { return String(window.sessionId || ''); } catch (e) { return ''; }
}

/* ── 快照：给 React 用的只读视图 ───────────────────────────── */

export function getSnapshot() {
  const st = logState();
  const _sid = String(st.sid || '');
  /* 【2026-11-11】「本屏」一律按 effectiveSid 算（见它的注释）：
   * 只拿 LOG_STATE.sid 比的话，还没 setHistory 的那一拍会把刚发的那句藏起来。 */
  const _eff = effectiveSid();
  return {
    sid: _sid,
    turns: Array.isArray(st.turns) ? st.turns : [],
    live: st.live || null,
    /* 只画本屏的乐观气泡 —— 别的会话的账不属于这一屏（串消息根治） */
    pendingUser: pendingUser.filter((p) => !p.sid || p.sid === _eff),
    notes,
    windowStart: histWin.get(_eff) || 0,
    /* 【1.1.111】触顶解锁的存档段 turns（本屏的，只画不进上下文；见 unlockedFor） */
    archTurns: (() => { try { return unlockedFor(_eff); } catch { return []; } })(),
    /* 【1.1.111】正在压缩上下文（WorkBuddy 同款提示；灭点在 index.html 的 compressed/done/aborted） */
    compressing: (() => { try { return isCompressing(_eff); } catch { return false; } })(),
  };
}

/* ── 写入 API（chat.js / index.html 通过 window.__logStore 调用） ── */

/**
 * 【2026-11-12 加·「切回来回复闪一下又冒出来」——换屏那一拍的直播兜底】
 *
 * 换屏时 st.live 必须清掉（否则 B 屏幕上会长出 A 那一轮的话 = 串消息）。
 * 可「清掉」到「attachLive 把快照拿回来」之间有一个**网络往返**的空档：
 * 历史是齐的（齐到最后一条主人话），正在跑那一轮已经吐出来的字却不在 ——
 * 主人看到的就是「切回来，她的回复先消失一下，过一会儿再全冒出来」。
 *
 * 探针（scripts/_t_switch_probe.mjs 二·b，把 /api/chat/live 打成 150ms 延迟
 * ——真机常态）实测：中间有 2 帧屏幕只剩历史，缺的正是那两段正在跑的话；
 * 本地 0ms 延迟时这一拍太快、根本来不及上屏（所以一直没人发现）。
 *
 * 修法：每个会话记住「上一次拿到的直播快照」，换屏回这个会话时先拿它垫上，
 * 服务端的新快照一到就顶掉（followLive 每 1.2s 一拍）。
 *
 * 两条硬约束（不然「垫上」就成了「拿旧账骗人」）：
 *   ① **只垫很新的**（LIVE_CACHE_TTL 内）。久不更新的快照可能属于早就跑完的那一轮，
 *      垫上去等于拿旧内容盖住历史里更完整的回复 —— 那正是主人报过的另一个病
 *      （「切走再切回来，看不到后续的话」）。
 *   ② **自己会收摊**：垫上之后 2.5s 内没有任何更新的写（followLive 还没来），
 *      说明这一轮要么早结束了、要么服务端不认 —— 立刻撤掉，把屏幕还给历史。
 *      正常在跑的轮 1.2s 内必有新快照，所以这条只对「陈旧快照」生效。
 */
const liveCache = new Map();          // sid -> { live, at }
const LIVE_CACHE_TTL = 4000;          // 只垫「4 秒内还新鲜过」的快照
let _liveRestoreTimer = 0;
let _liveRestoreSid = '';
let _liveRestoreObj = null;

/**
 * 【2026-11-27 加·真增量落账（前端这一半）】
 *
 * 服务端在 text / reasoning 帧上带 ipt = { i, len }（见 server.mjs 的 send 里那段）。
 * 这里把新字**就地**并进 live.items[i]，前端不必为每一块字再拉一次全量快照。
 *
 * 契约（宁慢一帧，不许画错）：
 *   · 只要有一处对不上 —— 没带 ipt / i 越界 / item 类型不符 /
 *     len 与本地长度不连续 / 不是当前会话 / 这一轮没在跑 —— 一律 return false，
 *     调用方（public/index.html 的 SSE 循环）会退回 nudgeLive 拉快照对账。
 *   · 增量只做「追加」，从不改结构、从不建 item：结构由服务端追加的事件决定。
 *   · 不发通知的帧（空 text）也返回 true —— 它确实被消费了，没必要再拉快照。
 *
 * 为什么计数不用另开账本：item.t 的长度本身就是唯一真相。
 * 另开一个 Map 迟早会和 items 漂移（切会话/回放/快照顶掉都会），而一致性正是这里最怕丢的东西。
 *
 * @param {string} sid 这一屏的会话 id
 * @param {object} ev  SSE 帧
 * @returns {boolean} true = 已就地落账；false = 请调用方退回快照
 */
export function applyLiveDelta(sid, ev) {
  try {
    if (!ev || typeof ev !== 'object') return false;
    if (ev.type !== 'text' && ev.type !== 'reasoning') return false;
    if (ev.notice) return false;
    const p = ev.ipt;
    if (!p || !Number.isInteger(p.i) || !Number.isFinite(p.len)) return false;
    const st = logState();
    if (String(st.sid || '') !== String(sid || '')) return false;
    const live = st.live;
    if (!live || live.running !== true) return false;
    const items = Array.isArray(live.items) ? live.items : null;
    if (!items) return false;
    const it = items[p.i];
    if (!it || typeof it.t !== 'string') return false;
    const kind = ev.type === 'reasoning' ? 'think' : 'text';
    if (it.k !== kind) return false;
    const add = String(ev.text == null ? '' : ev.text);
    if (it.t.length + add.length !== Number(p.len)) return false;
    /* 增量也是新写入：同步刷新 liveCache 的 at，否则超 4 秒纯文本流切回会被判过期闪一下 */
    if (add) { it.t += add; writeLive(sid, live); bump(); }
    return true;
  } catch (e) {
    try { console.warn('[live-delta] 增量落账出错，退回快照：' + String((e && e.message) || e)); } catch (e2) {}
    return false;
  }
}
/** 写直播 + 维护快照缓存（null = 这一轮收摊，缓存一起删） */
function writeLive(sid, live) {
  const st = logState();
  st.live = live;
  const s = String(sid || '');
  if (!s) return st.live;
  if (st.live) {
    liveCache.set(s, { live: st.live, at: Date.now() });
    /* 只留最近几个会话，别让缓存无限长大（一份快照顶多几十条 item） */
    if (liveCache.size > 6) {
      let oldestKey = '';
      let oldestAt = Infinity;
      for (const [k, v] of liveCache) { if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k; } }
      if (oldestKey) liveCache.delete(oldestKey);
    }
  } else {
    liveCache.delete(s);
  }
  return st.live;
}

/** 换屏：这个会话有没有「可以垫一下」的快照？（没有就返回 null = 老行为） */
function restoreLiveFor(sid) {
  const s = String(sid || '');
  const hit = liveCache.get(s);
  if (!hit?.live) return null;
  // 待确认的终态保留在有界缓存里，切回时由 attachLive 重新对账。
  if (hit.live.awaitingHistory === true) return hit.live;
  if (Date.now() - hit.at > LIVE_CACHE_TTL) { liveCache.delete(s); return null; }
  return hit.live.running === false ? null : hit.live;
}

/** 垫上之后挂一个 2.5s 的自愈：没有更新的快照来就把这层垫子撤掉 */
function armRestoreCheck(sid, obj) {
  if (_liveRestoreTimer) { try { clearTimeout(_liveRestoreTimer); } catch (e) {} }
  _liveRestoreSid = String(sid || '');
  _liveRestoreObj = obj;
  _liveRestoreTimer = setTimeout(() => {
    _liveRestoreTimer = 0;
    const st = logState();
    if (String(st.sid || '') !== _liveRestoreSid) return;   // 又切走了
    if (st.live !== _liveRestoreObj) return;                // 已经有更新的写（直播接手了）
    st.live = null;                                        // 陈旧快照：收摊，交给历史
    liveCache.delete(_liveRestoreSid);
    settleScreenPending(st.turns);
    bump();
  }, 2500);
}

/**
 * 整屏历史换人 / 刷新。
 * 老实现里「整屏重画」会顺手把屏幕上的系统提示冲掉，这里沿用同一口径：
 * 历史一换，旧提示就不该再挂着（它们是上一轮的事）。
 */
export function setHistory(sid, turns) {
  const st = logState();
  const _sid = String(sid || '');
  const changedScreen = String(st.sid || '') !== _sid;
  st.sid = _sid;
  st.turns = Array.isArray(turns) ? turns : [];
  /* 【2026-11-12 修】原来这里无条件 st.live = null（换屏清直播）。清还是要清，
   * 但「切回一个正在跑的会话」时先用本会话上一份快照垫住那一拍 —— 见 liveCache 注释。 */
  /* 【2026-11-27 恢复·同屏 + 不 running → 清 live】
   * 同屏时历史才是真源：一轮跑完收尾之后，那份 live 快照已经过时，
   * 留着会让屏幕上多一份「还在跑」的壳。
   * 只在「不 running」时清 —— 正在跑的时候清掉会闪一下空白。 */
  if (!changedScreen && st.live && st.live.running !== true) st.live = null;
  if (changedScreen) {
    const _pad = restoreLiveFor(_sid || effectiveSid());
    st.live = _pad;
    if (_pad && !_pad.awaitingHistory) armRestoreCheck(_sid || effectiveSid(), _pad);
  }
  notes = [];
  /**
   * 账本规则（2026-11-10 三修，探针实测钉死的）：
   *   · **物理账本永远不清**：切走再切回，A 轮没收尾的话主人那句必须跟着回来。
   *     「不串屏」由 getSnapshot 的读侧过滤负责，不靠写侧删账。
   *   · 收账只对「本屏的账」跑、只写回本屏的：切走期间轮收尾落了盘
   *     （finishTurn 对后台轮的收账被 sid 校验挡住），切回时历史里已有这句，
   *     不收就是两颗。收完的本屏账 + 原样保留的别家账 = 新账本。
   */
  settleScreenPending(st.turns);
  if (changedScreen) {
    /**
     * 【2026-11-12 修·换屏要清的几笔账（切会话的四个病一起收）】
     *
     *   · histWin：窗口起点是「用户在这个会话里翻到哪儿」，换进来一律从
     *     「最近 WINDOW 轮」开始（buildMerged 自己会兜底），不能带着上一屏的。
     *   · edit：正在编辑的那一行属于上一屏（key 会撞），切走就当放弃 —— 见 beginEdit。
     *   · notes 上面已经整屏清了（换成 []）。
     *
     * 这里**刻意不清 openMap**：展开态是按会话记的（见 openMap），
     * 切回去主人还想看到自己刚才看开的那个柜子；串开合由 key 前缀 + 行 key 解决。
     */
    histWin.delete(_sid);
    histTouched.delete(_sid);
    /* 【1.1.111】切走这个会话的存档解锁：解锁只画不进上下文，换屏就收摊，
     * 回来重新触顶解锁（内容在盘上，随时能拉）。别的会话的解锁账保留——
     * 切回来接着看不丢，仅本屏的收（跟 edit 同口径，防串屏）。 */
    archUnlocked.delete(_sid);
    edit = null;
  }
  bump();
}

function isTruncatedPrefix(next, prev) {
  if (!next.length || next.length > prev.length) return false;
  let shorter = next.length < prev.length;
  for (let i = 0; i < next.length; i++) {
    const a = next[i] || {};
    const b = prev[i] || {};
    if (a.k !== b.k || a.id !== b.id) return false;
    const text = String(a.t ?? '');
    const previousText = String(b.t ?? '');
    if (!previousText.startsWith(text)) return false;
    if (text.length < previousText.length) shorter = true;
  }
  return shorter;
}

/** 这一轮现在长什么样（服务端 /api/chat/live 的 items） */
export function setLive(sid, live) {
  const st = logState();
  if (String(sid || '') !== String(st.sid || '')) return false;
  /**
   * 【2026-11-11 修·收尾那一帧塌缩（steer-fixer）】
   *
   * followLive 每一拍是「先写快照、再看收尾」：running:false 的快照一进 store，
   * buildMerged 当场丢掉整个 live 段，而 finishTurn 的历史还在路上
   * （select 往返几十上百毫秒）——中间这几帧屏幕塌回旧历史，
   * 主人看到的就是「她说的话闪一下又没了」（检查鱼场景逐帧抓到：
   * 回复1 与插话气泡在收尾那一拍集体消失一帧）。
   *
   * 其实服务端在摘登记（running 翻 false）**之前**就已经
   * commitWireBack + saveSession，历史此刻必然是齐的。
   * 所以 running 从 true 翻 false 的这一拍，缓 250ms 再落账：
   * 这段时间里 finishTurn 的 setHistory + setLive(null) 几乎必然先到，
   * 屏幕从「直播」直接切到「历史」，中间没有空帧。
   * 缓冲期内来了更新的写（新一轮 running:true、setLive(null)）就作废缓冲。
   * 250ms 后才落账也没关系：那时要么历史已接管（running:false 本来就不画
   * live 段），要么屏上已有更新的 running:true 快照（落账前会再查一次）。
   */
  if (live !== null && (!live || typeof live.running !== 'boolean')) return false;
  const prev = st.live;
  const prevStart = Number(prev?.startedAt) || 0;
  const nextStart = Number(live?.startedAt) || 0;
  const sameTurn = prev?.turnId && live?.turnId
    ? prev.turnId === live.turnId
    : prevStart > 0 && prevStart === nextStart;
  if (!sameTurn && prevStart && nextStart && nextStart < prevStart) return false;
  if (sameTurn && prev.running === false && live.running) return false;
  if (sameTurn && live.running && Number.isFinite(prev.nextSince) &&
      Number.isFinite(live.nextSince) && live.nextSince < prev.nextSince) return false;

  const _nowFalse = live?.running === false;
  const _wasRunning = prev?.running === true;
  if (_nowFalse && prev?.turnId && live.turnId && !sameTurn && nextStart <= prevStart) return false;
  if (_nowFalse && !live.awaitingHistory && (_wasRunning || _falseWriteTimer)) {
    _falseWritePending = live;
    if (!_falseWriteTimer) {
      _falseWriteSid = String(sid || '');
      /* 【2026-11-11 补】记下「要顶掉的是哪一份」「此刻历史多长」——
       * 250ms 后判断有没有更新的写，就靠这两个（见 _fireFalseWrite）。 */
      _falseWritePrevLive = st.live;
      _falseWritePrevTurns = Array.isArray(st.turns) ? st.turns.length : 0;
      _falseWriteTimer = setTimeout(_fireFalseWrite, 250);
    }
    return true;
  }
  if (_falseWriteTimer) {
    clearTimeout(_falseWriteTimer);
    _falseWriteTimer = 0;
    _falseWritePending = null;
  }
  /* 【2026-11-12】写直播统一走 writeLive：顺手更新「换屏时能垫的那份快照」 */
  /**
   * 【2026-11-12 修·主人报「我一插话，她这一轮说的话就在屏幕上消失」】
   *
   * 快照偶尔会「变薄」：插话之后服务端可能给一份只有 events、没有 items 的
   * 直播对象（排队轮那份就是 {events, ...} 建出来的），或者条数比屏上已有的少。
   * 以前这里照收 —— 而 `items` 不是数组时干脆写成 null（整段直播清掉），
   * buildMerged 当场把 live 段丢掉：她已经说出来的话在屏幕上凭空消失，
   * 得等这一轮收尾落盘才回来。
   *
   * 只有已确认的同一轮才能继续用已有条目。缺字段表示内容未知，显式空数组表示清单为空。
   * 有内容但只是同轮已显示清单的截短前缀，也继续保留原清单。
   */
  const prevItems = prev?.items;
  const nextItems = live?.items;
  if (sameTurn && live.running && Array.isArray(prevItems) &&
      (!Array.isArray(nextItems) || isTruncatedPrefix(nextItems, prevItems))) {
    live = { ...live, items: prevItems };
  }
  /* 【2026-11-12 修·主人嫌「上一轮被中断」提示钉死在屏幕最底部】
   * 她开工的整轮期间它都杵在历史末尾（她跑工具没正文时更显眼）。
   * 现在她一开口干活（直播 running 进来）提示就收掉 —— 它的使命
   * 只是「你回来时交代一句」，不是常驻横幅。主人发话也一样收（见 pushPendingUser）。 */
  if (live?.running && notes.length) notes = [];
  /* 【2026-11-22】登记这一拍新冒出来的工具卡，让它们比正文晚一小会儿出场 */
  try { _syncToolHold(live || null); } catch {}
  writeLive(sid, live);
  if (!live || _nowFalse) settleScreenPending(st.turns);
  bump();
  /* 还有卡在等出场 → 到点自己再 bump 一次，把它们放上屏（不靠下一拍恰好有事件） */
  try {
    if (_anyToolHolding(Date.now()) && !_toolRevealTimer) {
      _toolRevealTimer = setTimeout(() => {
        _toolRevealTimer = 0;
        try { bump(); } catch {}
      }, TOOL_REVEAL_MS + 30);
    }
  } catch {}
  return true;
}

/**
 * 【2026-11-11 修·收尾那一拍可能永远落不了账（steer-fixer）】
 *
 * 缓冲到点要做的事，判据原来只写了「屏上还有 running:true 的快照就别盖」：
 *
 *     if (_st.live && _st.live.running !== false) return;
 *
 * 可那「running:true 的快照」往往**正是我们准备顶掉的那一份旧账**（服务端刚说
 * running:false，followLive 还没来得及写新的）。于是这句判据恒真 → 到点一次也不落账
 * → `live` 永远停在 running:true：按钮一直是【停止】、输入框一直锁着，屏幕上
 * 直播那份和她落盘的历史**同时**画着这一轮（一次收尾留下两份）。
 * finishTurn 真正跑到 setHistory+setLive(null) 时能救回来，可它一旦提前 return
 * （排队轮 / 切走 / 抛错）就没人来救了 —— 只能 F5。
 *
 * 现在把「有没有更新的写」判准：比**对象身份**（st.live 还是不是我们记下的那一份），
 * 不再拿「它是不是 running:true」当证据。三种情况：
 *   ① 屏上那份已经换人（新一轮的 running:true 接上了，或者已被 setLive(null) 收掉）
 *      → 一个字节都不写（旧的 false 不许盖新的）；
 *   ② 这期间历史长过了（finishTurn 的 setHistory 已经接管）→ 把 live 收成 null，
 *      干净交棒：既不重复也不留空帧；
 *   ③ 什么都没有（finishTurn 没来）→ 落账那份 running:false。
 *      宁可屏幕上少画一段（历史还在，下一拍就对上了），也不能一直骗自己"还在跑"。
 */
function _fireFalseWrite() {
  _falseWriteTimer = 0;
  const p = _falseWritePending;
  _falseWritePending = null;
  if (!p) return;
  const st = logState();
  /* ① 切走了：这份账不属于这一屏 */
  if (_falseWriteSid !== String(st.sid || '')) return;
  /* ② 这期间有更新的写（换人 / 已经收成 null）→ 别拿旧的 false 去盖 */
  if (st.live !== _falseWritePrevLive) return;
  const _len = Array.isArray(st.turns) ? st.turns.length : 0;
  writeLive(_falseWriteSid, _len > _falseWritePrevTurns ? null : p);
  settleScreenPending(st.turns);
  bump();
}

/** 只通知，不改数据（renderLog 现在就是这个语义：数据早摆好了，React 自己会画） */
export function notify() {
  bump();
}

/** 乐观插入一句主人刚发的话。返回一个 id，落盘后由 dropPending 撤掉。 */
export function pushPendingUser(o) {
  try { window.dispatchEvent(new Event('xiaoyu:user-message')); } catch (e) {}
  const it = o || {};
  seq += 1;
  const item = {
    id: 'p' + seq,
    /**
     * 会话归属：发话那一刻在哪一屏，这句话就是哪家的账。
     *
     * 【2026-11-11 补·sid 取不到会变成跨屏孤儿】
     * 原来只读 LOG_STATE.sid。可它是**异步摆上来**的（setHistory 才写），
     * 而 pushPendingUser 是「按下发送那一刻」同步调的。万一这一刻 sid 还是空串，
     * 这颗气泡就带着 `sid: ''` 进账本，后果两头都坏：
     *   · getSnapshot 的过滤是 `!p.sid || p.sid === 本屏` → 空 sid 在**每一屏**都画出来；
     *   · dropPendingForScreen 的过滤是 `p.sid && p.sid !== 本屏` → 空 sid 永远清不掉。
     * 于是「我在 A 说了一句，切到 B 屏幕上还挂着我那句话，怎么都收不掉」。
     * 兜底读 window.sessionId（index.html:19318 那个 getter，跟 LOG_STATE.sid 同源）。
     */
    sid: effectiveSid(),
    text: String(it.text || ''),
    atts: Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [],
    who: String(it.who || ''),
    tag: String(it.tag || ''),
    rewindId: Number.isFinite(Number(it.rewindId)) ? Number(it.rewindId) : null,
    /**
     * 【2026-11-12 加·记账那一刻历史有多长】
     *
     * 收账（dropLandedPending）原来只在「历史末尾 6 条 / 最后一条 user」里找。
     * 一轮被打断、停止，或者收尾那一路没走 setHistory，这颗气泡就收不掉；
     * 之后每轮合并 `items.concat(pend, live)` 都把它排到清单最末尾 ——
     * 主人看到的就是「我早先发的那句话每轮结束都被重发一遍」，
     * 而它不是真实历史条目，点编辑拿不到合法 at →「这句不能改」。
     * （搭建鱼会话的「搭一个看看」实锤：历史里只有一条，屏幕上却反复出现。）
     *
     * 记下 push 时的历史长度，收账时就能分清：
     *   · 历史里 push 位置**之后**出现了同文 user → 这就是它落盘的那份，收掉；
     *   · push 之后已经又落了 **2 条以上别的 user** → 它那一轮早结束了，
     *     还没对上账的就是孤儿（没落盘也不会再有答案）——收掉，别再阴魂不散。
     */
    pushLen: (() => {
      try { const t = logState().turns; return Array.isArray(t) ? t.length : 0; } catch (e) { return 0; }
    })(),
    /**
     * 【2026-12-26 加·折叠/压缩之后还能对上账的锚】
     *
     * 主人报「发『继续』后旧消息出现在它上面、历史里有两段一模一样的话、
     * 一轮结束后我发的那两段又跑到最下面」。现场（裙摆鱼，08:19 发继续时触发折叠）：
     * 历史被压成 136 条 / 44 turns，两条乐观气泡都没被抱空掉，kept 里带着
     * 同一个过期的 rewindId，被 buildMerged 拼在清单最末尾画了两遍。
     *
     * 病根：pushLen 是**下标**，压缩一折，下标整体重排（继续从末尾挪到第 4 条），
     * 老的 after(pushLen) 从 44 往后扫永远是空 —— 落盘判不出、孤儿也判不出。
     * 记下入账那一刻的时间，收账时跟 user turn 自己的 ts 对（同一台机器同一个钟）。
     */
    createdAt: Date.now(),
  };
  if (notes.length) notes = [];
  pendingUser = pendingUser.concat([item]);
  bump();
  return item.id;
}

/** 服务端把落盘下标（at）告诉我了 → 这颗气泡从此能回退 / 编辑 / 分支 */
export function setPendingRewind(id, at) {
  const _id = String(id || '');
  if (!_id) return;
  let hit = false;
  pendingUser = pendingUser.map((x) => {
    if (x.id !== _id) return x;
    hit = true;
    return { ...x, rewindId: Number.isFinite(Number(at)) ? Number(at) : x.rewindId };
  });
  if (hit) bump();
}

/** 撤掉一句（发送失败 / 服务端说没落盘） */
export function dropPending(id) {
  const _id = String(id || '');
  if (!_id) return;
  const before = pendingUser.length;
  pendingUser = pendingUser.filter((x) => x.id !== _id);
  if (pendingUser.length !== before) bump();
}

/** 一行系统提示（后面可以挂按钮：`{label, onClick}`） */
export function pushNote(text, actions) {
  const t = String(text == null ? '' : text);
  if (!t.trim()) return;
  const acts = Array.isArray(actions)
    ? actions.filter((a) => a && (a.label || a.onClick))
    : null;
  notes = notes.concat([{ id: 'n' + (seq += 1), text: t, actions: acts }]);
  if (notes.length > 50) notes = notes.slice(-50);
  bump();
}

/**
 * 历史窗口：只画最近 N 轮，往上翻再补。
 *
 * 【2026-11-12 加·「翻到最顶」不再被打回最新】
 *
 * 原来 0 有两种含义：**从没翻过**（该只画最近 40 轮）和**翻到最顶**（该全画）。
 * 两者同一个值，于是主人一路点「↑ 再往前看」点到 0 时，buildMerged 一瞅
 * 「start 不大于 0」就把窗口重置回「最近 40 轮」——他刚翻到的位置当场丢了，
 * 屏幕跳回最新（探针实测：300 轮会话，翻到 0 之后 start 又变回 260）。
 *
 * 所以另记一笔「这个会话他手动翻过没有」：翻过就尊重他的位置（哪怕是 0）。
 */
const histTouched = new Set();

export function setWindowStart(sid, start) {
  const _sid = String(sid || '') || effectiveSid();
  const n = Math.max(0, Number(start) || 0);
  histTouched.add(_sid);
  if (histWin.get(_sid) === n) return;
  histWin.set(_sid, n);
  bump();
}

export function getWindowStart(sid) {
  return histWin.get(String(sid || '')) || 0;
}

/** 这个会话的历史窗口是「他手动翻出来的」吗（翻过就尊重到底，含 0） */
export function isWindowTouched(sid) {
  return histTouched.has(String(sid || ''));
}

/* ── 内部：落盘之后把乐观气泡收掉 ─────────────────────────── */

function norm(s) {
  try {
    return String(window.fixMojibake ? window.fixMojibake(String(s || '')) : String(s || '')).replace(/\s+/g, '');
  } catch (e) {
    return String(s || '').replace(/\s+/g, '');
  }
}

/**
 * 这句话在不在这份历史里？
 *
 * 命中了就说明服务端已经落盘，乐观那条必须收掉，否则屏幕上两份。
 *
 * 【2026-11-11 修·主人报「一轮结束，我说的话全堆到这一轮最下面」】
 *
 * 原来只看**最后 6 条**（`arr.slice(-6)`）。可一轮活儿里她的回复常常被劈成
 * 好几段 assistant turn（正文→工具→正文→工具…），主人那句话很快就被挤出这 6 条窗口：
 * 于是「落盘了」判不出来 → 乐观气泡一直留着 → buildMerged 的 `items.concat(pend, live)`
 * 把它摆在清单**最末尾** = 主人看到的「我这句话堆到了这一轮最下面」。
 * 按 F5 就正常，是因为 pendingUser 只活在前端内存里，刷新即清空。
 *
 * 正确判据：**历史里最后一条 user turn 就是它**（不管这一轮后面又劈出多少段 assistant）。
 * 保留末尾 6 条做兜底 —— 极少数路径（续跑 / 切会话）里最后一条 user 可能不是它。
 * 刻意**不**全表扫：主人隔了很多轮又说一句同样的话（比如第三次「继续」），
 * 全表扫会把它当「已经在历史里」当场收掉，屏幕上看着像话被吞了。
 */
function settleScreenPending(turns) {
  const sid = effectiveSid();
  const mine = pendingUser.filter((p) => !p.sid || p.sid === sid);
  const settled = dropLandedPending(mine, turns);
  if (settled !== mine) {
    const keep = new Set(settled);
    pendingUser = pendingUser.filter((p) => (p.sid && p.sid !== sid) || keep.has(p));
  }
}

function dropLandedPending(list, turns) {
  if (!list.length) return list;
  const arr = Array.isArray(turns) ? turns : [];
  const nz = (t) => norm(t && t.text);
  /* 【2026-12-26】程序自己塞的 user 消息（量线提醒 / 早期摘要 / 子 Agent 汇报）不是主人说的话，
   * 算「最后一条主人的话」和「后来的主人话」时都要跳过 —— 它 ts 是 0，还会把锚认歪。 */
  const isSysUserText = (s) => /^〔程序自动插入|^（下面是程序自动生成|^【你派出去的 #|^【有别的会话里的我给你递了话】|^（同机伙伴「/.test(String(s || '').trim());
  const TS_SLACK = 5000;   // 入账到落盘之间的钟差容忍（同一台机器，正常几十毫秒）
  let lastUserText = '';
  for (let i = arr.length - 1; i >= 0; i--) {
    const t = arr[i];
    if (t && t.role === 'user' && !isSysUserText(t.text)) { lastUserText = nz(t); break; }
  }
  const texts = arr.slice(-6).map(nz).filter(Boolean);
  /* 【2026-11-12 加·孤儿账收容】push 之后的 user turn（带下标），给两条新规矩用 */
  const userAfter = (pushLen) => {
    const out = [];
    for (let i = Math.max(0, pushLen | 0); i < arr.length; i++) {
      const t = arr[i];
      if (t && t.role === 'user') out.push(nz(t));
    }
    return out;
  };
  const keep = list.filter((p) => {
    const n = norm(p.text);
    if (!n) return false;
    /* 【1.1.74·截图实锤】轮已收尾（live 已结束）时 settleScreenPending 会调到这里；
     * 本轮之后历史里若已有 assistant 正文落盘（她答完的那段），而这条乐观账经过时间
     * 对账仍没对上——压缩会把历史整体重排、「继续」被挤出同文比对窗口，两条判据
     * （①同文落盘 ②更晚的主人话）都够不着它——它必然已经在历史里画好了（或已被
     * 压缩折进摘要），乐观副本只会在每轮末尾凭空多挂一颗。
     * 只收「live 已结束 + 历史尾部确有本轮之后的助理正文」的账，刚发出去且她还没
     * 开口那一拍（live 还在跑/无助理正文）原样保留。 */
    try {
      const st = logState();
      const lv = st && st.live;
      const turnEnded = !lv || lv.running === false || lv.done === true;
      if (turnEnded && arr.length) {
        let _lastUserIdx = -1;
        for (let i = arr.length - 1; i >= 0; i--) {
          if (arr[i] && arr[i].role === 'user') { _lastUserIdx = i; break; }
        }
        let _hasReply = false;
        for (let i = Math.max(0, _lastUserIdx + 1); i < arr.length; i++) {
          const t = arr[i];
          if (t && t.role === 'assistant' && !t.sysNote && norm(t.text)) { _hasReply = true; break; }
        }
        if (_hasReply && Date.now() - (Number(p.createdAt) || 0) > 3000) return false;
      }
    } catch {}
    /* ── 【2026-12-26 加·按时间对账】压缩/折叠会把 turns 整体重排、下标全变，
     * pushLen 那套下标判据对不上（裙摆鱼实锤：两条乐观气泡永不被收、每轮被拼到最下面）。
     * 带 createdAt 的账改拿 user turn 自己的 ts 对（压小后「继续」可能被挤进末尾 6 条，
     * 所以连末尾窗口那两条也要让位于时间判据；老账没有 createdAt 才走原判据）：
     *   ① 历史里存在同文 user、且 ts 不早于入账时刻（容 5s 钟差）→ 就是它落盘了 → 收；
     *      老的同文（更早的「继续」）ts 早于入账时刻 → 不算，不误吞新发的那句。
     *   ② 历史里已经落了明显更晚的主人话（ts ≥ 入账 + 5s）而自己没对上 → 上一轮/被折叠
     *      带走的孤儿账 → 收（否则永远挂在最底下）。
     *   ③ 都对不上 → 还在等落盘，留着（刚发出去那一拍要画乐观气泡）。
     * 只有历史里一条 user ts 都没有（极老数据）时才退回下面那套下标判据。 */
    const createdAt = Number(p.createdAt);
    if (Number.isFinite(createdAt) && createdAt > 0) {
      let hit = false;
      let newer = false;
      let anyTs = false;
      for (let i = 0; i < arr.length; i++) {
        const t = arr[i];
        if (!t || t.role !== 'user' || isSysUserText(t.text)) continue;
        const tt = nz(t);
        const tts = Number(t.ts);
        const hasTs = Number.isFinite(tts) && tts > 0;
        if (!hasTs) continue;
        anyTs = true;
        if (tt && (tt === n || tt.endsWith(n) || n.endsWith(tt)) && tts >= createdAt - TS_SLACK) { hit = true; break; }
        if (tts >= createdAt + TS_SLACK) newer = true;
      }
      if (anyTs && (hit || newer)) return false;
      if (anyTs && !hit && !newer) {
        try {
          const _stT = logState();
          const _lvT = _stT && _stT.live;
          const _endedT = _lvT && (_lvT.running === false || _lvT.done === true) && _lvT.awaitingHistory !== true;
          if (!_endedT) return true;
        } catch { return true; }
      }
    }
    /* ── 【2026-12-29 加·aborted 收尾不再靠 ts 宽容窗硬猜】
     * 本轮 live 已被确切收尾（running=false / done，非 awaitingHistory 的
     * 「等历史」垫帧）且本会话历史里 pushLen 之后已经有本账的同文 user
     * （哪怕它 ts=0——补落盘条没有 ts，上面时间判据整条跳过它）→ 就是它
     * 落盘的那份，收掉乐观副本。正在跑的那一拍（running=true）不触发，
     * 刚发出去还没落盘的账原样保留画乐观气泡，不冒吞字风险。
     * 放在时间判据之后、老判据之前：时间判据已命中的账不重复判，
     * 它漏掉的（ts=0 同文）在这里按下标兜住。 */
    try {
      const _st2 = logState();
      const _lv2 = _st2 && _st2.live;
      const _ended2 = _lv2 && (_lv2.running === false || _lv2.done === true) && _lv2.awaitingHistory !== true;
      if (_ended2 && arr.length) {
        const _pl2 = Number(p.pushLen);
        const _from2 = Number.isFinite(_pl2) && _pl2 >= 0 ? _pl2 : 0;
        for (let i = _from2; i < arr.length; i++) {
          const t = arr[i];
          if (!t || t.role !== 'user' || isSysUserText(t.text)) continue;
          const tt = nz(t);
          if (tt && (tt === n || tt.endsWith(n) || n.endsWith(tt))) return false;
        }
      }
    } catch {}
    if (lastUserText && (lastUserText === n || lastUserText.endsWith(n))) return false;
    if (texts.some((t) => t === n || t.endsWith(n))) return false;
    /* 新规矩只对带 pushLen 的账生效（老账没有这个字段，走原判据） */
    const pl = Number(p.pushLen);
    if (Number.isFinite(pl) && pl >= 0) {
      const after = userAfter(pl);
      /* ① 落盘了：push 位置之后历史里出现了同文 user —— 那就是它，收掉。
       *    （不管它排在哪，劈成几段、中间隔了多少轮都算数。） */
      if (after.some((t) => t === n || t.endsWith(n) || n.endsWith(t))) return false;
      /* ② 孤儿：push 之后已经又落了 2 条以上**别的** user —— 它那一轮早就结束了，
       *    还没对上账说明这份乐观气泡永远等不到落盘（被停 / 被断 / 上游 402）。
       *    留着就是「每轮重发一遍」的鬼影，收掉。 */
      const others = after.filter((t) => !(t === n || t.endsWith(n) || n.endsWith(t)));
      if (others.length >= 2) return false;
    }
    return true;
  });
  return keep.length === list.length ? list : keep;
}

/**
 * 清掉**本屏**所有乐观气泡（不管有没有历史可对账）。
 *
 * 【2026-11-10 加·上游失败那一路的收尾】
 * 正常收尾走 setHistory → dropLandedPending（拿历史去比对，最准）。
 * 但上游失败时这一轮可能**没有历史可拿**（assistant 一条都没有），
 * 那时 setHistory 不会被调用，乐观气泡就永远挂在屏幕上 ——
 * 实测每失败一轮多一颗，连跑三次屏幕上三颗一样的主人气泡。
 *
 * 触发条件很明确：只有「这一轮真的结束了」才会调它，
 * 而话在开跑前就已 saveUserMessage 落过盘 —— 屏幕上不该再有「未落盘」的账。
 * 只清本屏（按 sid 过滤），别的会话的账原样留着（切回去还要用）。
 */
export function dropPendingForScreen() {
  /* 【2026-11-11】「本屏」按 effectiveSid 算：记成空 sid 的账（极早期那一拍）
   * 原来一律被判成「别家的」而原样留着 —— 那就是怎么都收不掉的孤儿。 */
  const _sid = effectiveSid();
  const before = pendingUser.length;
  pendingUser = pendingUser.filter((p) => p.sid && p.sid !== _sid);
  const dropped = before - pendingUser.length;
  if (dropped) bump();
  return dropped;
}

/**
 * 按文字撤掉一条乐观气泡（不看历史）。
 *
 * 窄口子：只按文本精确匹配（归一化后相同或结尾相同），不碰别人的账。
 * 留给「知道具体是哪句话」的调用方用。
 */
export function dropPendingByText(text) {
  const n = norm(text);
  if (!n) return 0;
  const before = pendingUser.length;
  pendingUser = pendingUser.filter((p) => {
    const pn = norm(p.text);
    if (!pn) return false;
    return !(pn === n || pn.endsWith(n) || n.endsWith(pn));
  });
  const dropped = before - pendingUser.length;
  if (dropped) bump();
  return dropped;
}

/* ── 暴露给 chat.js / index.html（它们在 React 之外） ───────── */

window.__logStore = {
  bump,
  notify,
  setHistory,
  setLive,
  /* 【2026-11-27】真增量：public/index.html 的 applyLiveDelta 直接调它（唯一实现）。 */
  applyLiveDelta,
  /* 【2026-11-22】「这张工具卡现在能不能出场」——items.js 渲染时问的就是这一句。
   * 判定只在这里做一份，免得两处各写一套阈值。 */
  toolVisible: (key) => _toolVisible(String(key || ''), Date.now()),
  pushPendingUser,
  setPendingRewind,
  dropPending,
  dropPendingForScreen,
  dropPendingByText,
  pushNote,
  setWindowStart,
  getWindowStart,
  isWindowTouched,
  unlockSegment,
  unlockedSegs,
  forgetUnlocked,
  /* 【1.1.111·正在压缩上下文】index.html 的 SSE 在 compressing/compressed 事件上开关这盏灯 */
  setCompressing,
  isCompressing,
  /* 【1.1.111】存档条目被服务端改完（编辑/删除/回退/分支）后前端统一收口：
   * 清本屏解锁账 + 拉盘上最新历史重画（对标 EditArea.refreshHistory 的口径）。
   * 单纯「解锁看过」绝不走这里——只有点回退/删除/编辑/分支才动数据。 */
  refreshAfterArchiveOp: async () => {
    try { forgetUnlocked(effectiveSid()); } catch {}
    try {
      const sid = effectiveSid();
      const r = await fetch('/api/sessions/select', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: sid }),
      }).then((x) => x.json()).catch(() => null);
      /* 拉的过程中主人可能切了会话：回来时应答会话不是当前屏就别画（不画到别屏头上）。
       * forgetUnlocked 已按发出时的 sid 清过本地解锁账——换屏后那一屏 setHistory
       * 本来就会收摊，这里多一道守卫只是不让旧 turns 串屏。 */
      if (r && r.session && Array.isArray(r.session.turns) && typeof window.renderTurns === 'function' && String(effectiveSid()) === sid) {
        window.turnsInFlight && window.turnsInFlight.delete && window.turnsInFlight.delete(sid);
        window.renderTurns(r.session.turns, { force: true, noCarry: true });
      }
    } catch (e) { /* 拉不到就等下次刷新，屏幕保持当前样子 */ }
  },
  beginEdit,
  endEdit,
  getEdit,
};

/* items.js 在渲染里问「这张卡能不能出场」，挂一个扁平版（它没有 store 实例可用）。 */
try { window.__xyToolVisible = (key) => _toolVisible(String(key || ''), Date.now()); } catch {}

/**
 * 把「两份数据」拍平成一份 keyed 清单。
 *
 * 规格 4.2 / 4.3：
 *   · 历史边界只算一次：跑着的时候，历史只取到「最后一条 user turn」为止
 *     （原来的 trimTurnsForLive，逻辑搬到这里），后面全交给服务端的 liveItems。
 *   · **前端不再自己合成 items**：liveItems 直接用服务端 /api/chat/live 给的那份，
 *     一个字段都不加工（没有 liveItemsFeed 了）。
 *   · 每条 item 带一个 key：历史 `t-<轮次绝对下标>`、直播 `l-<下标>`、
 *     乐观气泡 `p-<id>`、系统提示 `n-<id>`。key 生成之后就不再变
 *     （下标是**绝对**的，往前补历史也不会让已有的 key 平移）。
 */

import { getWindowStart, isWindowTouched } from './store.js';

/**
 * 【2026-11-17 晚·根治「她的话在屏幕上凭空消失」——定案】
 *
 * 病灶：带 tool_calls 的那一圈，后端会把整段正文打上 _process，前端历史上「一个像素都不画」。
 * 结果同一轮里她只要顺手调了个工具（打个勾、建个清单），连她真正对主人说的那一大段话
 * 也一起被抹掉 —— 主人真机撞上：六段原文发出去，界面上一句都找不到。
 *
 * 治法（主人原话定案：「我要的是像你现在这样就好，正常显示」）：
 *   不再按字数分档、不再藏、不再降级成灰字条 —— 只要这句话有正文，
 *   就一律走正常气泡，跟她非过程轮的答复一模一样。从根上杜绝「她的话消失」。
 */

/** 长会话只画最近这么多轮，往上翻再补（沿用原来的 40） */
export const WINDOW = 40;

/**
 * 【2026-12-30 #814·M3 首屏窗口口径】
 * 原首屏 = 最近 3 柜（80 turn 软兜底 / 120 硬上限），注释自认只剩最近几柜
 * 易被误读为「历史没了」。新口径：从没翻过时至少画最近 8 柜（软兜底
 * 160 turn、硬上限 240 turn），并在窗口顶画一条显式提示行（见 buildMerged
 * 末尾 early-hint）。取值理由：11-14 夜原为 8 柜/160 turn 时主人嫌
 * 「密密麻麻堆屏」才收窄到 3 柜——当时没有「上面还有」提示，误读才是
 * 真痛点；现在提示在场，8 柜不再显得像「历史被截」；240 turn 仍压在
 * 虚拟化注释「300 轮卡数秒」安全线内。手动翻过的位置（isWindowTouched）
 * 一律尊重，本口径只管首屏，csum 罩条硬钳同步放宽到 FIRST_HARD_CAP。
 */
export const FIRST_HUBS = 8;
export const FIRST_SOFT_CAP = 160;
export const FIRST_HARD_CAP = 240;
export const FIRST_USERS = 3;

/**
 * 历史边界：跑着的时候，历史只画到「最后一条主人说的话」为止 ——
 * 那之后的内容全归服务端的直播清单，这样同一段永远只有一份。
 *
 * 找不到主人那句话（续跑 / 定时任务 / 群聊插入）就退回「砍最后一条 assistant」，
 * 宁可多留一条也不整屏不画。
 */
/**
 * 【本轮还没落盘的回复先留着 —— 2026-11-11 修主人报的「发消息一瞬间回复消失」】
 *
 * 病根就是下面这个裁剪：它的假设是「历史里最后一条 user = 当前这一轮」，
 * 于是把「最后一条 user 之后的内容」剪掉（因为那部分 live 会重新提供，不剪会重复）。
 *
 * 但这个假设在**刚发消息那一瞬间**是错的：
 *   主人发消息2 → 前端先乐观插一条 pendingUser，**服务端历史里还没有消息2**
 *   → 历史 = [消息1, 回复1]，最后一条 user 仍是**消息1**
 *   → 裁成 [消息1] → **回复1 被剪掉**
 *   → 屏幕上是「消息1 / 消息2」，正好是主人描述的「一瞬间折叠」。
 *   一秒后消息2 落进历史，最后一条 user 变成消息2，回复1 又回来了 —— 所以只闪一下。
 *
 * 修法：**有 pendingUser（刚发的那条还没进历史）时一律不裁。**
 * 这时候 live 提供的是**新消息**的回复，跟历史里的回复1 根本不在一个位置，不冲突；
 * 等消息2 真落进历史了，再按原规则裁（那才是与 live 重复的部分）。
 *
 * @param {Array} turns
 * @param {{hasPending?: boolean, pendingLanded?: boolean}} [opts]
 *   hasPending     pendingUser 里有东西（刚发、还没进历史）
 *   pendingLanded  那条 pending **服务端已经答完了**（history 里最后一条 assistant
 *                  比它新）—— 这时候不能留历史里的那份，否则和 live 重复
 */
export function trimTurnsForLive(turns, opts = {}) {
  if (!Array.isArray(turns) || !turns.length) return turns;
  /**
   * 【2026-11-18 加·有轮次 id 就按 id 裁 —— 这一条最准，所以放最前面】
   *
   * 上面那一大串注释（hasPending / startedAt / 下标推算）全是在**没有轮次标识**时
   * 的猜测：靠"最后一条 user 是不是本轮"、"这条 assistant 的时间戳早不早于直播开工"
   * 来推断哪一段该裁。判据越多，缝隙越多 —— 前后为此加了 12 个去重检查。
   *
   * 现在服务端每轮起手发一个 turnId，落盘时给这一轮的消息盖 `_turn`，
   * 直播清单也带着同一个 turnId。于是"这一轮在历史里从第几条开始"变成一个**确定的数**：
   *   · 找到第一条 `turn === live.turnId` 的下标 i → 历史只画 [0, i)，
   *     i 之后全交给直播（直播里一定有完整一份）；
   *   · 找不到（这一轮还没落盘）→ 返回 -1，走下面的老逻辑兜底。
   *
   * 老会话 / 老服务端没有这个字段 → `liveTurnIndex` 是 -1 → 行为跟以前一模一样，
   * 不会因为这次改动变差。
   */
  const _byTurn = Number.isInteger(opts && opts.liveTurnIndex) ? opts.liveTurnIndex : -1;
  if (_byTurn >= 0) {
    // 起轮的用户消息已落盘，直播只补正文和中途插话。
    let boundary = _byTurn;
    const turnId = turns[_byTurn]?.turn;
    while (turns[boundary]?.role === 'user' && turns[boundary].turn === turnId && !turns[boundary].steer) {
      boundary += 1;
    }
    /**
     * 【2026-11-29 修·续跑轮「本轮已提交的正文被吞」——turnId 分支把 11-13 的修复推翻了】
     *
     * 现场（check-merged-keeps-user-msg 场景六，纯函数复现）：
     *   历史 [U1, A1, U(本轮), 「被打断前说到的这半截」(本轮, ts=开工前)]
     *   直播 [「续上之后接着说的」(新内容)]
     *   → 按 turnId 裁：boundary 停在 U 之后 → slice(0,3) → **半截被切掉**
     *   → 屏幕只剩「续上之后接着说的」，主人看着就是「她刚才说的话被截断了」。
     *
     * 由来：11-13 给这条兜底路径加过「ts < startedAt 的 assistant 一律不裁」的判据
     * （续跑轮的直播里根本没有开工前那半截，裁了就是永久丢失）；
     * 11-18 新加的 turnId 分支**跑在最前面**，它不知道 startedAt 这回事，
     * 于是那个修复在这条更准的路径上直接失效 —— 越"准"的判据越容易把老的补丁架空。
     *
     * 现在：turnId 定出本轮范围之后，再看这个范围内有没有「开工前就已落盘」的 assistant
     * （ts 有值且 < startedAt）。有就把 boundary 推到它后面 —— 那半截历史里留着，
     * 本轮新流出来的（ts >= startedAt 或没有 ts）才交给直播。
     * startedAt 缺失（老数据 / 老服务端）时行为完全不变。
     */
    const _startedAt2 = Number(opts && opts.startedAt) || 0;
    if (_startedAt2 > 0) {
      let lastOld = boundary - 1;
      for (let i = boundary; i < turns.length; i++) {
        const _t = turns[i];
        if (!_t || _t.turn !== turnId) break;      // 只在本轮范围内找
        if (_t.role !== 'assistant') continue;
        const _ts = Number(_t.ts) || 0;
        if (_ts > 0 && _ts < _startedAt2) lastOld = i;   // 开工前已提交的 → 属历史
      }
      if (lastOld >= boundary) return turns.slice(0, lastOld + 1);
    }
    return turns.slice(0, boundary);
  }
  /**
   * 【2026-11-11 再修·主人报「一个小鲸白名字、一个小鲸蓝名字，然后都不见了」】
   *
   * 上午那版写成「有 pending 就一律不裁」，放得太宽了：
   * 主人发完消息、**回复已经出来了**的那一两秒里，pendingUser 还在
   * （清理是异步的），于是历史里上一轮的回复留着（白名字的那条），
   * live 里同一句话又画一份（蓝名字的那条）→ **两个小鲸**；
   * 等 pending 清掉、历史重画，两条一起消失，再过一秒才回来新的 ——
   * 正是主人描述的「两条消失 → 两秒后重出一条」。
   *
   * 正确的判据：**只有"这条 pending 还没有对应的回答"时才不裁**。
   * 一旦历史里最后一条 assistant 比 pending 新（说明服务端已经答完），
   * 就得照原规则裁掉，让 live 那份接管，不能两边都留。
   */
  if (opts && opts.hasPending && !opts.pendingLanded) return turns;
  /* 【2026-11-13 修·主人报「续上后当前这轮她说的所有内容被吞」（端到端采样实锤）】
   * 原来跑动时把历史从最后一条 user 之后**整段裁掉**——那是给「当场发消息」的
   * 流式轮设计的：正文边流边落盘，历史里那份跟直播重复，裁掉防双份。
   * 可续跑轮（重启后续上）的直播**只有新内容**——被打断那轮已提交的正文和
   * 工具卡在直播里根本没有，一裁主人看着就是「当前这轮她说的所有内容被吞」
   * （_t_restart_dup_screen 采样：接上一瞬间屏幕从 3 条塌到 1 条，只剩消息A）。
   *
   * 现在按「属于本轮」裁：opts.startedAt = 直播开始时刻。倒着扫，碰到
   * **早于直播开工的 assistant**（ts < startedAt，重启前已提交的那半截）就停——
   * 它和它之前的历史照常画，直播只管接后面的新内容；ts >= startedAt 的
   * （本轮边流边提交的段落）照旧裁——直播里有同款，裁掉防双份。
   * ts 缺失（0）的照旧裁（老行为，万一 live 真带着它也不至于画两遍）。 */
  const _startedAt = Number(opts && opts.startedAt) || 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const _t = turns[i];
    if (_t && _t.role === 'user') return turns.slice(0, i + 1);
    if (_t && _t.role === 'assistant' && _startedAt > 0) {
      const _ts = Number(_t.ts) || 0;
      if (_ts > 0 && _ts < _startedAt) return turns.slice(0, i + 1);   // 本轮开工前的历史：一个字都不裁
    }
  }
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i] && turns[i].role === 'assistant') return turns.slice(0, i).concat(turns.slice(i + 1));
  }
  return turns;
}

/**
 * 这一轮是不是还在跑。
 *
 * 【2026-11-11 修·主人报「发到一半突然消失一下，然后再全发出来」】
 *
 * 原来最后一个条件是 `lv.items.length` —— 要求清单里**已经有东西**才算在跑。
 * 于是新一轮刚开始、第一个字还没吐出来的那一两百毫秒里：
 *   items = [] → isRunning 判 false → 下面 buildMerged 里 `live` 整段被丢掉
 *   → 屏幕上瞬间只剩「历史 + 你刚发的那条」→ 看起来像"发到一半消失了"
 * 第一个字一到，items 非空 → 判 true → live 整段**一次性全冒出来**。
 * 主人看到的「消失一下再全发出来」就是这一帧。
 *
 * 判据只该看**服务端说没在跑**（`running === false`）：
 * 那时才是真结束了。清单空只是"还没开始说话"，不等于"没在跑"。
 * 空清单本身也不会画出任何东西，保留 running=true 是安全的。
 */
export function isRunning(snap) {
  const lv = snap && snap.live;
  return !!(lv && lv.running !== false);
}

/**
 * 【历史气泡的署名兜底 · 2026-11-11 修主人报的错】
 *
 * 主人报：「关掉小鱼、启用小鲸后，小鱼一开始那句话被署名成【小鲸】，名字颜色也变白」。
 *
 * 根因就在这里：这个函数原来读的是 `#whoRail .whoBtn:not(.off)`——
 * 也就是**当前**屋里第一个开着的人。于是主人一切换身份，
 * **所有没有 `_who` 的老消息**就集体改署名了：小鱼干的活全变成小鲸的，
 * 颜色也跟着当前卡变。
 *
 * 正确口径（index.html:10631 那段注释早就写清了）：
 *   后端约定「落盘 `_who` 为空 = 小鱼」——老消息绝大多数都是小鱼干的活。
 *   所以历史气泡的兜底**必须永远固定 '小鱼'**，谁在场都不影响它。
 *
 * 本轮谁在说话是另一件事，用 turnSpeaker() 取（读 window.__turnSpeakerName）。
 *
 * 【2026-11-19 补·这条兜底现在几乎用不上了，但一个字都不能改】
 * 主人报「小白曦会话的历史里，她的名字变成小鱼」——就是这里兜的。
 * 后端改了：`publicSession` 会把**本会话绑的那张卡**的名字放进 who 里，
 * 只有「绑的就是小鱼」才继续交 undefined，落到这里。
 * 所以：
 *   · 这里**仍然固定 '小鱼'**，绝不能改成读当前在场名单（11-11 栽过一次）；
 *   · 绑卡的会话已经由后端署名，不靠这句。
 */
function mainAgentName() {
  return '小鱼';
}

/**
 * 这一轮谁在说话 —— **只给流式气泡用**。
 *
 * 跟 mainAgentName 彻底分开（11-03 那条警告、11-09 二修、11-11 三修都是栽在
 * 把这两件事合成一个变量上）。流式气泡创建得同步，来不及等接口，
 * 所以读 index.html 在拉名单时存下的那份快照。
 */
function turnSpeaker() {
  try {
    const n = String(window.__turnSpeakerName || '').trim();
    if (n) return n;
  } catch (e) { /* 拿不到就用下面的兜底 */ }
  return '小鱼';
}

/**
 * 【2026-12-25 加·「只有零宽字符的正文」也是空气泡】
 *
 * 现场（电脑版「小鲸鱼」会话，实测）：模型调工具前会吐一个 U+200B（零宽空格）
 * 当「这圈我不说话」的占位，服务端把它当正文落盘；`trim()` 不删 U+200B →
 * hasText 判成「有字」→ 屏幕上冒出一个只剩署名+时间（且挂着思考开关、点了只弹思考）
 * 的空白气泡。全盘 7 个会话 125 条（小鲸鱼 16 条、搭建鱼 68 条）。
 *
 * 口径：剥掉思考标签 + 零宽/不可见字符后还剩字，才算真有正文。
 * 历史（hasText）与直播（text / say / think / 插话判空）都走这一个函数。
 */
function visibleText(s) {
  return String(s == null ? '' : s)
    .replace(/<\/?(?:thinking|think|reasoning)\s*>/gi, '')
    .replace(/[\u200b\u200c\u200d\u2060\ufeff]/g, '')
    .trim();
}

function hasText(s) {
  return visibleText(s).length > 0;
}

function numOrNull(v) {
  return Number.isFinite(Number(v)) ? Number(v) : null;
}

/**
 * 【2026-12-30 #825/#824 P0-1】显式「闭嘴开关」（默认关 = false）。
 * 过程正文（带 _process / process 标记）默认照常画成 assistant 气泡；
 * 只有主人显式开启闭嘴模式（window.__xyQuietProcess === true 或 localStorage 'xy.quietProcess' === '1'）才隐藏。
 */
export function isQuietProcessEnabled() {
  try {
    if (globalThis.__xyQuietProcess === true) return true;
    const ls = globalThis.localStorage;
    return Boolean(ls && typeof ls.getItem === 'function' && ls.getItem('xy.quietProcess') === '1');
  } catch {
    return false;
  }
}

/**
 * 历史一条 turn → 若干 item。
 *
 * 刻意**不画**的（跟原实现一致）：system 消息、程序自己插的压缩提醒（turn.sysNote）、
 * 带 context 标记的记忆片段。
 */
function turnToItems(turn, abs, userChars) {
  const out = [];
  if (!turn || typeof turn !== 'object') return out;
  /* 【2026-11-12 加·「上一轮断在半路」的历史提示行】
   * 服务端 publicSession 会在历史末尾补一条 `note: true` 的 turn（见 restoreDraftHalfTurn
   * 那段注释）：她半路被杀、半截话被接回历史这件事，以前屏幕上一个字都不提，
   * 主人以为是「回答丢了」。这里把它画成一行系统提示 —— 不是谁说的话，不挂气泡。 */
  if (turn.note) {
    /* 【2026-11-18 修·主人报「刚发的图这一轮结束后就消失了」】
     * 上游网关抖动时，那一轮被服务端存成一条 note（「网关波动了，正在重试」），
     * 而她那轮**真发出去的图**是挂在这条 note 上的（turn.out / 老字段名 _out）。
     * 老代码在这里直接 return 一行提示，文件条目整段跳过 —— 于是图只在直播时看得见，
     * 一轮落地换历史视图就"消失"了，主人以为是丢图。
     * 现在：提示照画，挂在它身上的文件也照画（跟正常 turn 的 file 条目同一规格）。 */
    const _items = [{ kind: 'note', key: 't-' + abs + '-note', text: String(turn.text || ''), isLive: false }];
    const _nouts = Array.isArray(turn.out) ? turn.out.filter((f) => f && (f.path || f.key)) : [];
    for (let i = 0; i < _nouts.length; i++) {
      const f = _nouts[i];
      _items.push({
        kind: 'file',
        key: 't-' + abs + '-nf' + i,
        name: String(f.name || '文件'),
        size: Number(f.size) || 0,
        fkind: String(f.kind || 'file'),
        path: String(f.path || ''),
        fkey: String(f.key || ''),
        fsig: String(f.sig || ''),
        dir: 'out',
        isLive: false,
      });
    }
    /**
     * 【2026-11-22 修·空 note 会变成屏幕上一个看不见但占位的空行】
     *
     * check-restart-cold-start 在第二轮全量里挂了：「第一次 8 行 / 第二次 7 行」，
     * 三次冷启动的 msg、messages、_recovered 全都一样（数据稳的），
     * 晃的只有 DOM 行数。把两次的 rows 打出来对比，差的就是一个 `note:` 空串。
     *
     * 根因：服务端在「半截话被接回」时补的这条 note，**text 可能是空串**
     * （不同路径补出来的东西不一样）。这里原来无条件 push 一条，
     * SysNote 虽然 trim 了正文，但空文本仍然渲染出一个 `<div class="sysnote">` ——
     * 页面上看不见，DOM 里实实在在多一个节点，占一行。
     *
     * 所以空文本的 note 不再单独占位。但**挂了文件的不能丢**：那种 note 的用途是
     * 给图/文件找个栖身处（见上面 2026-11-18 那条），文字为空反而是常见的。
     * 判据就是「既没字、也没文件」才整条丢掉。
     */
    const _hasText = String(turn.text || '').replace(/[\s\u3000]/g, '') !== '';
    if (!_hasText && _nouts.length === 0) return [];
    if (!_hasText) return _items.slice(1);   // 只有文件：丢掉那条空 note，文件照画
    return _items;
  }
  /* 【1.1.92 加·压缩摘要条】
   * 服务端 publicSession 把摘要消息（context+summary）交成一条 csum turn：
   * 模型上下文仍是摘要接管窗口（不变），画面上回一条可展开的折叠条——
   * 对齐 Codex/Muse 的 /compact（上下文换摘要、画面记录不清除）。
   * 摘要正文服务端已剥头注并截断 1500 字；展开全文点 CsumBar 里的「看摘要」，
   * 老段原文走 /api/csum-text 只读分页。空摘要（没字也没段号）不占位。 */
  /* 【#805 修·压缩灯】csum 必须在 role 分支之前短路：其 role 恒为 user（server.mjs 转写），
   * 落到下面 user 分支就会被画成主人气泡。 */
  if (turn.csum) {
    const _ct = String(turn.text || '');
    if (!_ct && !turn.seg) return out;
    out.push({ kind: 'csum', key: 't-' + abs + '-csum', text: _ct, seg: String(turn.seg || ''), isLive: false, hasArchive: String(turn.hasArchive || turn.seg || ''), rewindId: numOrNull(turn.rewindId) });
    return out;
  }
  /* 【1.1.111·存档条目（解锁段）】turn.archived=true：abs 是 seg-local 序号（不是
   * 会话真下标，绝不拿去调真身接口）。画法跟普通历史同一套组件，但每条多带
   * segId/segLocal/msgAt——按钮点击时走存档分支（见 index.html 的 attach*）。
   * abs 传 -1-segLocal 避开真下标空间，保证 key 不与真历史撞。 */
  if (turn.archived) {
    /* 【2026-12-30】存档防御层：停止注记（assistant+sysNote）服务端本就不该交出来，
     * 万一混进来也整条不上屏（跟普通历史/服务端同口径）。 */
    if (turn.role === 'assistant' && turn.sysNote) return out;
    /* 【2026-12-30】量线提醒（user+_sysNote→sysNote）同口径：每工具后程序注入的提醒
     * 服务端（csum-turns）已整条挡死，前端再兜一层——绝不按【主人】盖标上屏（对齐 #761）。 */
    if (turn.role === 'user' && turn.sysNote) return out;
    const akey = 'a-' + String(turn.segId || 'x') + '-' + Number(turn.segLocal);
    const _common = {
      archived: true,
      segId: String(turn.segId || ''),
      segLocal: Number.isFinite(Number(turn.segLocal)) ? Number(turn.segLocal) : null,
      msgAt: numOrNull(turn.msgAt) != null ? Number(turn.msgAt) : null,
      structured: turn.structured !== false,
      ts: numOrNull(turn.ts),
      isLive: false,
    };
    if (turn.role === 'user') {
      const who = String(turn.who || '');
      const isMate = Boolean(who) && who !== '主人';
      out.push({ ..._common, kind: isMate ? 'mate' : 'user', key: akey, text: String(turn.text || ''), bubbles: hasText(turn.text) ? [String(turn.text || '')] : [], atts: [], who, tag: '', rewindId: null });
      return out;
    }
    if (turn.role === 'assistant') {
      const _tools = Array.isArray(turn.tools) ? turn.tools : [];
      const _text = String(turn.text || '');
      const _reasoning = String(turn.reasoning || '');
      /* 【1.1.111】工具行独立成条（跟真历史同一画法，LogView 折成柜子）：
       * AssistantBubble 只画正文、不画工具，所以光把 tools 挂字段上等于不显示。
       * 顺序与真历史一致：无正文时思考独立成 think 条、有正文时思考挂气泡。 */
      if (hasText(_reasoning) && !hasText(_text)) {
        out.push({ kind: 'think', key: akey + '-th', text: _reasoning, running: false, isLive: false });
      }
      if (hasText(_text)) {
        out.push({ ..._common, kind: turn.whale ? 'mate' : 'assistant', key: akey, bubbles: [_text], text: _text, who: String(turn.who || turn.whale || ''), whale: turn.whale || undefined, reasoning: _reasoning, rewindId: null, cont: false });
      }
      for (let _ti = 0; _ti < _tools.length; _ti++) {
        const _t = _tools[_ti] || {};
        if (String(_t.name || '') === 'compress') continue;
        out.push({
          kind: 'tool',
          key: akey + '-tl' + _ti,
          id: String(_t.id || ''),
          name: String(_t.name || ''),
          args: _t.args,
          /* csum-turns 的 tools 不带 ok（存档投影只给 name/args/output）→ 缺省按已完成画，
           * 只有明确 false 才画失败；绝不当「中断」误导主人。 */
          status: _t.ok === false ? 'err' : (_t.ok === null ? 'stopped' : 'ok'),
          output: typeof _t.output === 'string' || _t.output == null ? String(_t.output ?? '')
            : (() => { try { return JSON.stringify(_t.output); } catch (e) { return String(_t.output); } })(),
          ms: Number(_t.ms) || 0,
          isLive: false,
        });
      }
      return out;
    }
    return out;
  }
  if (turn.role === 'system' || turn.context || turn.sysNote) return out;
  const key = 't-' + abs;

  if (turn.role === 'user') {
    const who = String(turn.who || '');
    /* 群聊里别人说的话被存成 role:'user'（老数据），按「那个人」的样子画 */
    const isMate = Boolean(who) && who !== '主人';
    /**
     * 【2026-11-11 修·插话在历史里「堆到轮末」（steer-fixer）】
     *
     * 服务端 publicSession 会给插话消息带两个记号（server.mjs:637 / 12662）：
     *   steer: true    这句是主人半路插进来的
     *   steerAt: N     他插话那一刻**她那段话**已经说出多少字（_atChars）
     *
     * 老 DOM 渲染器靠这两个数把她那段话劈成两半、把主人的话嵌在中间；
     * React 重写后 turnToItems 把它们整个忽略了 —— 于是历史里的插话只能按
     * 数组顺序排（在她那段话**之后**），看起来就是「我的话跑到她那段话后面 /
     * 堆到这一轮最末」。这里把两个字段带到 item 上，劈段由 buildMerged 末尾
     * 的 applySteerSplits() 负责（它要看到「前一条 assistant」，单条 turn 里看不到）。
     *
     * tag 也跟着给上「插话」：轮末落盘换历史时，那颗气泡的小标不许消失
     * （直播那条路 liveToItems 一直有）。
     */
    const _steer = turn.steer === true;
    /* 【别用 numOrNull】`Number(null)` 是 0 —— null 会被当成「steerAt = 0」，
     * 老插话（没有这个字段）就会跑到那一段前面去。只认真的数字。 */
    const _steerAt = typeof turn.steerAt === 'number' && Number.isFinite(turn.steerAt) ? turn.steerAt : null;
    out.push({
      kind: isMate ? 'mate' : 'user',
      key,
      text: String(turn.text || ''),
      /* 【2026-11-13 修·主人报「切换身份说话时前端消息渲染会有问题」】
       * mate 条目原来只带 text 不带 bubbles —— 而 LogView 把 kind:'mate'
       * 一律交给 MateBubble，它只认 it.bubbles（数组）→ 身份说话的每一条
       * 从历史重画时**正文全丢**（气泡里只剩名字、时间、按钮）。
       * 现在带上 bubbles，跟 say/assistant 条目同一规格。
       * 【注意】这里只能用 turn.text —— 下面那个 const text 在这之后才声明，提前用会 TDZ 炸。 */
      bubbles: hasText(turn.text) ? [String(turn.text || '')] : [],
      atts: Array.isArray(turn.atts) ? turn.atts.filter((a) => a && a.path) : [],
      who,
      tag: _steer ? '插话' : '',
      steer: _steer || undefined,
      steerAt: _steer ? _steerAt : null,
      rewindId: numOrNull(turn.rewindId),
      ts: numOrNull(turn.ts),
      edited: Boolean(turn.edited),
      isLive: false,
    });
    return out;
  }

  /* reasoning 有正文时附到同一条助手气泡；没正文时走独立 think 条目（见下面那段）。 */
  const reasoning = !turn.whale ? String(turn.reasoning || '') : '';

  /**
   * 【2026-11-28 修·主人报「退出重进后，夹在工具调用之间的思考链消失了」】
   *
   * 真凶（用真实数据量的，不是猜的）：下面这个分支的入口判据是
   * `hasText(text) || outs.length` —— **思考根本不在这个判据里**。
   *
   * 真实会话里最常见的形态恰恰是「这一圈只调了工具、一个字没说，但想了半天」：
   * 量了 61 个会话 13735 条消息，**有思考的 assistant 2938 条里 2498 条（85%）
   * 是「有工具、有思考、没正文」**。这些圈走到这里：
   *   · `hasText(text)` = false、`outs.length` = 0 → 整个分支跳过；
   *   · 思考（reasoning）只在这个分支里的两个 push 里携带 → **跟着一起丢**；
   *   · 工具是下面那个独立循环 push 的 → **工具还在**。
   * 于是屏幕上就是「柜子里一堆工具卡，中间那几段思考一个都没有」。
   * 直播时看得见（think 是独立事件、liveToItems 单独 push），一刷新就没了。
   * 实测：直播侧应见思考 5658 段 → 历史侧实存 2952 段，**丢了 2706 段**；
   * 222 轮里 **125 轮（56%）整轮思考全灭**。
   *
   * 修法：思考**独立成一条 think 条目**，放在工具之前 push ——
   * 不再依赖「有没有正文」这个判据。这一改同时也正好满足主人 2026-11-28 的另一条
   * 要求「思考链不放在柜子里」：思考现在从源头就是独立条目，
   * 前端 toRows 遇到它就收口，屏幕上自然是「柜子A → 思考 → 柜子B」。
   *
   * 三条边界：
   *   · 只有**真有字**才出条目（空 reasoning 不出，免得屏幕上多个空折叠框）；
   *   · `running: false` —— 历史里的思考一定是「想完了」的；
   *   · key 用 `-th` 后缀，跟工具（-tl）和文件（-f）不撞。
   */
  /**
   * 【2026-11-27 恢复·有正文的轮次：思考挂在助手气泡上，不单独占屏】
   *
   * 11-28 那轮为了救「只有工具+思考、没正文的那些圈」把思考一律独立成条；
   * 可「有正文」的轮次这样一来屏幕上就多一个独立思考块（主人原来要的是挂在气泡里）。
   * 两条要求可以并存：
   *   · 这一轮**有正文** → 思考挂到 assistant 条目的 reasoning 字段（气泡里可点开），不另出 think 条；
   *   · 这一轮**没正文**（只有工具/只有思考）→ 独立思考条（11-28 的修复不丢：85% 就是这种形态）。
   */
  const _textEarly = String(turn.text || '');
  const _attachReasoning = hasText(_textEarly) ? reasoning : '';
  if (hasText(reasoning) && !_attachReasoning) {
    out.push({ kind: 'think', key: key + '-th', text: reasoning, running: false, isLive: false });
  }

  /**
   * 【2026-11-29 更正·这段原来把话写反了，说的和下面的代码正好相反】
   *
   * 旧注释写着「两个 assistant 分支里的 reasoning 一律留空，只保留独立条目」——
   * 可下面两个 assistant 分支实际传的是 `_attachReasoning`：**有正文时它是有值的**。
   * 照着那段话改代码会踩两种坑，而且都不会报错：
   *   · 真把它改成 `''` → 有正文的轮次思考凭空消失（气泡里没有、独立条也没有）；
   *   · 反过来把上面那个 `if (!_attachReasoning)` 去掉 → 同一份思考挂两处。
   *
   * 现在就这么分工，两边互补、不重叠：
   *   · 这一轮**有正文** → `_attachReasoning` 有值，挂到气泡的 reasoning 上，
   *     不出独立 think 条（上面 push 的条件是 `!_attachReasoning`）；
   *   · 这一轮**没正文** → `_attachReasoning` 是空串，独立思考条目照旧 push。
   *
   * `reasoning` 这个变量本身还要用（上面那个 push 拿它判空），别删。
   */

  const tools = Array.isArray(turn.tools) ? turn.tools : [];
  /** 她这一轮发出去的文件（服务端存的是 turn.out，老字段名 _out）：
   *  【2026-11-10 收编（A2）】不再由 AssistantBubble 调 attachFiles 往气泡上挂，
   *  这里直出成 file 条目，跟直播那半边同一个画法（FileCard）。 */
  const outs = Array.isArray(turn.out) ? turn.out.filter((f) => f && (f.path || f.key)) : [];
  const text = String(turn.text || '');

  if (turn.whale) {
    /* 小鲸 / 别的智能体卡说的话：单独一条气泡，不并进我的 */
    if (hasText(text)) {
      out.push({
        kind: 'say',
        key,
        who: String(turn.whale),
        spectator: Boolean(turn.spectator),
        bubbles: [text],
        rewindId: numOrNull(turn.rewindId),
        ts: numOrNull(turn.ts),
        edited: Boolean(turn.edited),
        cont: false,
      });
    }
  } else if (hasText(text) || outs.length) {
    /* 【2026-11-16 晚·过程话彻底不上屏（主人第三次提这件事，这次说透了）】
     *
     * 主人原话：「我不想看到【（先给自己起个名，这事儿不能忘）】的提示出现在我的屏幕上，
     * 改为只有她自己能看见」+「为什么她回我的内容会在金色的提示里？然后又回我一遍？」
     *
     * 前两版都还是把过程话降级成一行灰字/金字**提示**画在屏幕上 —— 只要画出来，
     * 主人就会觉得「她的话怎么跑进系统提示里了」，而且金块里一句话、下面气泡又一句，
     * 看着就是同一个人回了两遍。
     *
     * 现在：带 _process 的 assistant 消息**一个像素都不画**。
     * 它照旧留在历史里、照旧发给模型（她自己看得见自己刚才说过什么），
     * 只是屏幕上是干净的：只有柜子和她最终那句话。
     */
    if ((turn._process === true || turn.process === true) && isQuietProcessEnabled()) {
      /* 【2026-12-30 #825 默认显示过程正文】
       * 默认（闭嘴开关关）跳过本 if，直接走下面 else if 画正常 assistant 气泡；
       * 历史已落盘的 _process:true 消息也一并恢复可见。
       * 仅当主人显式开启闭嘴开关时才在这里隐藏正文（工具行与思考链不受影响）。
       * sysNote / _sysNote / context 过滤在上面另判，与本开关无关，绝不回归。 */
    } else if (hasText(text)) {
    out.push({
      kind: 'assistant',
      key,
      who: String(turn.who || '').trim() || mainAgentName(),
      /* 【2026-11-25 修·只发文件、没说话的轮次也长出空气泡】
       * 这个分支的入口判据是 `hasText(text) || outs.length` —— 可下面这里
       * 又按 `hasText(text)` 决定 bubbles。于是「发了文件但一个字没说」的轮次
       * 会 push 一个 `bubbles: []` 的 assistant 项：屏幕上一个只有署名+时间的空壳。
       * （文件卡由下面的循环单独画，不靠这个壳落脚 —— 那本来就是这个分支的本意。）
       * 现在入口就要求真有正文；纯文件轮只画文件卡，绝不留空壳。 */
      bubbles: [text],
      reasoning: _attachReasoning,   /* 有正文时挂在这里；没正文时思考走独立 think 条 */
      rewindId: numOrNull(turn.rewindId),
      ts: numOrNull(turn.ts),
      edited: Boolean(turn.edited),
      cont: false,
      /* 这一轮的用量（token / 花费）。渲染时挂在她说的话下面，悬停才显示。 */
      usage: turn.usage || null,
      model: String((turn.usage && turn.usage.model) || ''),
      replyChars: String(text || '').length,
      userChars: Number(userChars) || 0,
    });
    }
  }

  /* 她发的文件：紧跟在这段话后面画（和工具一个节奏），刷新 / 翻回来照样看得见 */
  for (let i = 0; i < outs.length; i++) {
    const f = outs[i];
    out.push({
      kind: 'file',
      key: key + '-f' + i,
      name: String(f.name || '文件'),
      size: Number(f.size) || 0,
      fkind: String(f.kind || 'file'),
      path: String(f.path || ''),
      fkey: String(f.key || ''),
      fsig: String(f.sig || ''),
      dir: 'out',
      isLive: false,
    });
  }

  /* 工具：紧跟在这段话后面画。连续多张由 LogView 折成「柜子」。 */
  for (let i = 0; i < tools.length; i++) {
    const t = tools[i] || {};
    /* 【2026-11-10】压缩假工具同样不许出现在历史里（旧进程往盘上写过它）。
     * 直播那条路已经在 liveToItems 里滤了，这里是另一半 —— 两条都滤才彻底。 */
    if (String(t.name || '') === 'compress') continue;
    out.push({
      kind: 'tool',
      key: key + '-tl' + i,
      id: String(t.id || ''),
      name: String(t.name || ''),
      args: t.args,
      /* 【2026-11-14 主人报「界面显示跑回归运行中」】历史里 ok=null 意思是「这条命令
       * 当时没跑完就被掐了」（重启/中断）。原来直接标成 'run' → 卡片永远显示「运行中…」，
       * 可那一轮早结束了。现在标 'stopped'（中断），由 ToolCard 显示成「中断」。 */
      status: t.ok === null || t.ok === undefined ? 'stopped' : t.ok ? 'ok' : 'err',
      output: String(t.output || ''),
      /* 【2026-11-26】工具耗时：agent 收工时算出的 _durMs 落盘成 t.ms，这儿必须透传，
       * 不然 ToolCard 的「完成 · x分x秒」拼不出来（历史路一直丢这个字段）。 */
      ms: Number(t.ms) || 0,
    });
  }

  /* 【团队模式】这一轮谁在干活（历史里也存了，刷新/翻回来照样看得见） */
  const workers = Array.isArray(turn.workers) ? turn.workers : [];
  for (let i = 0; i < workers.length; i++) {
    const w = workers[i] || {};
    out.push({
      kind: 'worker',
      key: key + '-w' + i,
      id: String(w.id == null ? i : w.id),
      name: String(w.name || ''),
      status: String(w.status || 'run'),
      steps: Array.isArray(w.steps) ? w.steps : [],
      note: String(w.note || ''),
      /* 【2026-11-11 团队模式】卡上要显示「跑了多久」「几轮几次工具」 */
      startedAt: Number(w.startedAt) || 0,
      endedAt: Number(w.endedAt) || 0,
      rounds: Number(w.rounds) || 0,
      tools: Number(w.tools) || 0,
    });
  }
  /* 【2026-11-11 团队模式】同一轮有多张卡时，在最后一张后面补一行小字，
   * 主人扫一眼就知道全局：不用一张张点开看状态。 */
  if (workers.length > 1) {
    const _run = workers.filter((w) => (String(w.status || 'run')) === 'run').length;
    const _ok = workers.filter((w) => String(w.status) === 'ok').length;
    out.push({ kind: 'note', key: key + '-wsum', text: _run + ' 个在跑 · ' + _ok + ' 个回来了', isLive: false });
  }
  return out;
}

/** 服务端的 liveItems → item。一个字段都不改，只补 key 和「谁说的」。 */
/**
 * 【2026-11-18 改·live 条目也带时间】
 *
 * 原来流式那几条的 ts 一律是 null —— 界面上就是「历史有完整时间、正在说的那条没有」。
 * 主人要求「每条消息都显示发送时间」，所以把**本轮开工时刻**（live.startedAt）
 * 传进来当它们的时间。
 *
 * 为什么用本轮开工时刻而不是逐条记时：服务端的事件里没有逐条时间戳，
 * 而一轮通常几十秒内写完 —— 精确到分钟的话，整轮是同一分钟，没区别。
 */
function liveToItems(items, running, startedAt) {
  /* 时间只在「有值且合理」时给，否则保持 null（界面上就不画，不占位） */
  const T = (Number(startedAt) > 0) ? Number(startedAt) : null;
  const out = [];
  /* 【2026-11-11】流式气泡的署名用 turnSpeaker()（本轮谁在说话），
   * **不是** mainAgentName()（历史兜底固定小鱼）—— 切到小鲸时她正在说的话
   * 必须署小鲸，否则屏幕上会出现"小鲸在说、署名却是小鱼"。 */
  const speaker = turnSpeaker();
  /*
   * 【2026-11-27 恢复·直播里 think 跟着后面那条助手回复走】
   *
   * 主人要的是「思考挂在气泡里可点开」，直播这半边原来把 think 当独立条目 push，
   * 屏幕上就多一个「正在想…」的独立块，跟历史那半边两种画法。
   * 现在：先攒着；下一条助手正文来了就挂到它的 reasoning 上；
   * 要是中间先来工具/文件（说明这段思考没换来正文），再把它当独立 think 条补出去 —— 一个字不丢。
   */
  let _pendingThink = '';
  const _flushThink = () => {
    const t = _pendingThink;
    _pendingThink = '';
    if (t.trim()) out.push({ kind: 'think', key: 'lth-' + out.length, text: t, running: false, isLive: true });
  };
  const _takeThink = (base) => {
    const extra = _pendingThink;
    _pendingThink = '';
    const b = String(base || '');
    if (!b) return extra;
    return extra ? (b + '\n\n' + extra) : b;
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || !it.k) continue;
    /* 不是思考、也不是正文的事件（工具 / 文件 / 子任务 / 提示…）= 真正的分段线：先把攒的思考补出去。 */
    if (it.k !== 'think' && it.k !== 'text') _flushThink();
    const key = 'l-' + i;
    if (it.k === 'text') {
      /**
       * 【2026-11-10 修·空气泡】
       *
       * 服务端 appendLiveItem / buildLiveItems 在「text 事件来了但内容还是空」时
       * 会留下一条 `{k:'text', t:''}`（QA 在 parity 检查里早就钉住过这个口径差）。
       * 换框架后这里原样往下传 → React 建一个**空的 assistant 气泡**。
       *
       * 后果：F5 之后屏幕上比服务端清单多一个气泡（实测「实际 2 个 / 清单 1 段」）。
       * 空正文本来就没有可显示的东西，直接跳过 —— 与「清单里那一条」不对等也没关系，
       * 因为它不含任何正文。
       */
      if (!visibleText(it.t)) continue;
      /**
       * 【2026-11-25 修·「好几个空气泡」（主人第二次报·附截图）】
       *
       * 现场：屏幕上连着几条「只有『小鱼』署名 + 时间、正文一个字都没有」的气泡，
       * 时间全是本轮开工时刻（= 直播条目），上下各夹着工具柜。
       *
       * 实证（.state/live/smwhl7cen31rh.jsonl 那一轮 115 条 items）：
       *   里面有 5 条正文是**纯标签**：`</thinking>`、`</thinking></thinking>` ×3 …
       *   而历史落盘 0 条 —— 差的正是「流式那一侧没剥」。
       * 上游模型这块把思考走 reasoning_content 通道，正文却单独吐了收尾标签；
       * 旧的流式剥离器只找**起始**标签，孤立的 `</thinking>` 就整串放行了。
       * （源头已在 llm.mjs 的 createThinkStripper 修掉，这里是第二道。）
       *
       * 为什么显示成「空白」而不是显示标签：Markdown 渲染把 `</thinking>` 当
       * 未知 HTML 标签吞掉，气泡壳还在、字没了 —— 看着就是「一个字都没说」。
       *
       * 判据：剥掉思考标签后**一个字都不剩** → 这一条没有任何可显示的东西，跳过。
       * 只剥不判的话，`（正文）</thinking>` 这种尾巴还得照常显示正文，所以是「剥后判空」
       * 而不是「含标签就跳」。
       */
      if (!visibleText(it.t)) continue;
      /**
       * 【2026-11-15 修·「只有署名的空消息」（主人报·游戏鱼截图）】
       *
       * 主人截图：一段思考链写着「我需要先写压缩记忆」，紧接着就冒出一个
       * **只有「小鱼」署名、正文什么都没有**的气泡。
       *
       * 查明：那是她按程序要求写的**压缩记忆**（正文以 `【压缩记忆·seg-xxx】` 开头，
       * 里面是「## 目标 / ## 决定」这类内部工作单）。这东西是给她自己下一轮读的档案，
       * 不是对主人说的话 —— 可它走的是普通 text 事件，于是被画成一个正常气泡。
       * 而 buildMerged 那侧还会把这类纯内部标记段折掉，结果屏幕上只剩一个空壳 + 署名。
       *
       * 现在：这种正文不进气泡。它该去的地方是会话本子（agent.mjs 的 saveSelfNote 负责），
       * 界面上一个字都不用显示。
       */
      if (/^\s*【压缩记忆[·・]/.test(String(it.t || ''))) continue;
      /**
       * 【2026-11-16 晚·直播这半边也一起不画】
       *
       * 主人原话：「为什么她回我的内容会在金色的提示里？然后又回我一遍？」
       * 过程话（工具循环中间的旁白）以前在直播里被降级成一行金字提示 ——
       * 屏幕上一块金、下面又冒一个气泡，看着像她答了两遍。
       * 现在跟历史那半边一个口径：**不上屏**。它仍在事件流和上下文里，她自己看得见。
       */
      if ((it.process === true || it._process === true) && isQuietProcessEnabled()) {
        /* 【2026-12-30 #825 默认显示过程正文】与历史半边同一开关：
         * 默认（开关关）不 continue，照常落入下方 assistant 气泡；显式开闭嘴才隐藏。
         * tool_start 给 pv.process=true 只是语义标记，绝不再默认抹掉紧邻正文。 */
        continue;
      }
      out.push({
        kind: 'assistant',
        key,
        who: speaker,
        bubbles: [String(it.t || '')],
        reasoning: _takeThink(it.reasoning),
        rewindId: null,
        ts: T,
        edited: false,
        cont: false,
        isLive: true,
      });
    } else if (it.k === 'think') {
      /**
       * 【2026-11-22 修·主人报「发消息时有时候会出现标题是『正在想…』的空内容思考链」】
       *
       * 病根：这条分支原来不判内容，只要事件是 think 就 push 一条。
       * 而 ThinkBlock 的 titleOf 遇到空文本会兜底成「正在想…」——
       * 于是屏幕上就出现一个标题写着正在想、点开里面什么都没有的折叠框。
       *
       * 真实成因有两类，都能到这儿：
       *  · 后端开了思考，但这一轮先推了个「开始思考」的空 think 事件占位；
       *  · 模型这次没吐 reasoning（有的模型拒答 / 走了缓存），通道仍然收到了 think。
       *
       * 处理：没字就不生成条目。真在想的时候没有这块也不丢信息 ——
       * 流式状态由 sendingHint 那行负责；一旦有字，下个事件照样会补上这一块。
       */
      const thinkText = String(it.t || '');
      if (!visibleText(thinkText)) continue;
      /* 先攒着，等后面那条正文（见上面 _pendingThink 那段）；没正文时到分段线/收尾会补出去。 */
      _pendingThink += thinkText;
    } else if (it.k === 'tool') {
      /**
       * 【2026-11-10 主人定：压缩一律不显示】
       *
       * 后端已经不推 compress 的 tool_start/tool_end 了，但**旧进程 / 旧重放**里还有。
       * 换框架前是四处硬拦（name === 'compress' 就不画），React 这边原来原样往下传，
       * 于是屏幕上会冒出一张「压缩中 · 运行中…」的假卡（QA 真机抓到）。
       *
       * 现在在「清单 → 行」这一步就滤掉：这是唯一入口，后面谁画都看不到它。
       */
      if (String(it.name || '') === 'compress') continue;
      /**
       * 【2026-11-22 主人要求·别一股脑挤一起】
       *
       * 刚冒出来的工具卡先不出场：等正文那一段先在屏幕上渲染出来，
       * 再让柜子压上去（判定与计时都在 store.js 的 _syncToolHold 里，
       * 一次决定只写在那儿，渲染层只问「现在能不能出场」）。
       */
      if (typeof window !== 'undefined' && typeof window.__xyToolVisible === 'function'
          && !window.__xyToolVisible(key)) continue;
      out.push({
        kind: 'tool',
        key,
        id: String(it.id || ''),
        name: String(it.name || ''),
        args: it.args,
        status: String(it.status || 'run'),
        output: String(it.output || ''),
        /* 【2026-11-26】同历史路：tool_end 带的 ms 要透传到卡片，不然跑完不显示耗时。 */
        ms: Number(it.ms) || 0,
        startedAt: Number(it.startedAt) || 0,
        isLive: true,
      });
    } else if (it.k === 'worker') {
      out.push({
        kind: 'worker',
        key,
        id: String(it.id == null ? '' : it.id),
        name: String(it.name || ''),
        status: String(it.status || 'run'),
        steps: Array.isArray(it.steps) ? it.steps : [],
        note: String(it.note || ''),
        /* 【2026-11-11 团队模式】耗时用：startedAt 来自 start 事件，
         * endedAt 由服务端在 end 事件那刻补（appendLiveItem）。 */
        startedAt: Number(it.startedAt) || 0,
        endedAt: Number(it.endedAt) || 0,
        rounds: Number(it.rounds) || 0,
        tools: Number(it.tools) || 0,
        isLive: true,
      });
    } else if (it.k === 'say') {
      /**
       * 【2026-11-10 修·空气泡（A6）】say 与 text 对称滤空。
       *
       * 服务端 whale_stream_start 原来会先落一条 {k:'say', t:''} 占位（旧版
       * 这里原样往下传 → React 建一个「别人说了句空话」的空气泡）。
       * 服务端源头已改（不再落空 say），这里再把对称的滤空钉住：
       * 就算旧进程 / 旧重放里还有空 say，屏幕上也不冒空气泡。
       * 【2026-11-25 补】与 text 分支同一道：剥掉思考标签后没字也不画
       * （别人说的话同样可能被塞一个孤立的 `</thinking>`）。
       */
      if (!visibleText(it.t)) continue;
      out.push({
        kind: 'say',
        key,
        who: String(it.who || ''),
        spectator: Boolean(it.spectator),
        bubbles: [String(it.t || '')],
        rewindId: null,
        ts: T,
        edited: false,
        cont: false,
        isLive: true,
      });
    } else if (it.k === 'file') {
      /**
       * 【2026-11-10 收编（A2）】她发的文件：服务端清单里的条目，直出。
       *
       * 服务端 appendLiveItem / buildLiveItems 已把 sentfile / files 事件
       * 合成 k:'file'（带文件名 / 大小 / kind / 路径 / outbox key / 方向）。
       * 这里一个字段都不加工，转成屏幕条目，由 FileCard 渲染。
       * 旧路（attachFiles 往 .msg 塞 fileList、placeSentCard 往 .bubble.streaming
       * 里塞卡片）已删 —— mdInto 每个流式 tick 都重写 .bubble 的 innerHTML，
       * 谁挂进去谁下一个 tick 就没了。
       */
      if (!String(it.path || '') && !String(it.fkey || '')) continue;
      out.push({
        kind: 'file',
        key,
        name: String(it.name || '文件'),
        size: Number(it.size) || 0,
        fkind: String(it.kind || 'file'),
        path: String(it.path || ''),
        fkey: String(it.fkey || ''),
        fsig: String(it.fsig || ''),
        dir: String(it.dir || 'out'),
        isLive: true,
      });
    } else if (it.k === 'user') {
      /**
       * 【2026-11-10 主人钦点·插话显示在对话流中间】
       *
       * 服务端 /api/interject 在 steer 成功那一刻就往当前轮的直播清单推一条
       * `{k:'user', t, steer:true, ts}` —— 它的位置就是事件真实顺序：
       * 她消息1（含工具）之后、消息2 之前。
       *
       * 这里直出成主人气泡（跟历史里的 user turn 同一种画法），
       * 不再走 pushPendingUser 的乐观气泡 —— 那条路会把插话画到 live 之后
       * ＝屏幕最底，正是主人不满意的地方。轮末落盘换历史时，
       * 这句已经在 turns 里了，key 从 l-N 换成 t-N，内容一致、位置不跳。
       */
      const text = String(it.t || '');
      const atts = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
      const who = String(it.who || '主人');
      if (!hasText(text) && !atts.length) continue;
      out.push({
        kind: who === '主人' ? 'user' : 'mate',
        key,
        text,
        bubbles: hasText(text) ? [text] : [],
        atts,
        who,
        tag: '插话',
        steer: true,
        ts: Number(it.ts) || null,
        rewindId: it.rewindId != null ? it.rewindId : null,
        edited: false,
        isLive: true,
      });
    } else if (it.k === 'note') {
      out.push({ kind: 'note', key, text: String(it.t || ''), isLive: true });
    }
  }
  /* 【2026-11-28 修·攒着的思考在「后面什么都没来」时永久丢失】
   *
   * 上面那条规矩是「think 先攒着，等正文来了挂上去；中间先来工具才补出去」。
   * 可它少了一头：**清单走完了，攒着的东西没人补**。
   *
   * 实测（隔离实例，只喂一条 think 然后收尾）：屏幕上一个思考块都没有，
   * 也不报错 —— 那段思考就这么没了。真实场景就是「她想了一下、
   * 这一轮就被掐断 / 直接收尾了」，主人事后翻历史完全看不到她想过什么。
   *
   * 补在循环之后、return 之前：攒着还有剩，就地补成独立思考块。
   * 时序上也对 —— 它本来就是最后才想的。 */
  _flushThink();
  return out;
}

/**
 * 【2026-11-11 新增·插话按 steerAt 劈段】把「她那段话」劈成两半，把主人的话嵌在中间。
 *
 * ══ 为什么要这一步 ══
 *
 * 主人 2026-11-11 原话：「正常发消息，一轮结束消息全堆在轮末」「插话后她已说出的
 * 回复也消失」。前者是 store.js 那头乐观气泡没收掉（已修），后者的一半就是这个：
 * 直播时插话靠服务端往清单里推 k:'user'（位置＝事件真实顺序）画对了，
 * 可**轮末落盘换历史之后**，历史里那条 user turn 只能按数组顺序排在她那段话后面 ——
 * 屏幕上的话当场从「中间」跳到「末尾」，主人看到的就是「她已说出的回复没了 /
 * 我的话堆到最下面」。
 *
 * ══ steerAt 的口径（跟服务端/老渲染器必须一致）══
 *
 * `steerAt` = 插话那一刻**她当前那一段正文**已经吐出多少字（server.mjs:12662
 * 的 _atChars，前端 index.html:9930 那段算的）。它**不是**整轮累计字数：
 * 一轮里只要调过工具，正文就会被劈成好几段 assistant turn，累计值远大于
 * 「当前这一段」的长度，按累计值去劈会把主人的话插到很早以前那一段里面
 * （index.html:9949「2026-11-05 修·插话跑到很早之前」记的就是这个坑）。
 *
 * 所以这里**只认紧挨着的那一段**（合并后的最后一个气泡），不跨气泡累加：
 *   · 多个气泡（同一句话被工具劈开、在 buildMerged 里合并回来的）→ 只劈最后一个；
 *     前面那几段一个字符都不动，绝不把某个气泡劈成空气泡。
 *   · steerAt 可能大于该段长度（她插话后又说了几个字才停）→ Math.min 夹到段末，
 *     等于「不劈」，一个字不丢、不重复。
 *   · steerAt = 0（她这一段还没吐字）→ 插话排在这一段**前面**。
 *
 * @param {Array} items 已经合并好（同轮同署名的 assistant 并回一个气泡）的历史条目
 * @returns {Array} 新数组（不改入参）
 */
export function applySteerSplits(items) {
  const arr = Array.isArray(items) ? items : [];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    const nx = arr[i + 1];
    /**
     * 判据三件齐了才劈：
     *   ① 前一条是**历史**里的 assistant（直播那条路服务端已经排好，别插手；
     *      mate / say 是别人说的，steerAt 量的不是他的话）；
     *   ② 后一条是带 steer 的 user；
     *   ③ steerAt 是个**数**（老会话没有这个字段 → 照老样子排末尾，绝不去猜）。
     *
     * ③ 必须写成 typeof === 'number'：`Number(null)` 是 0，用 Number.isFinite(Number(x))
     * 判的话「带 steer 但没有 steerAt」的老插话会被当成 steerAt=0 → 插话跑到那一段
     * **前面**去（本来该排末尾）。null 不是数，别让它混进来。
     */
    if (
      it &&
      it.kind === 'assistant' &&
      !it.isLive &&
      nx &&
      (nx.kind === 'user' || nx.kind === 'mate') &&
      nx.steer &&
      typeof nx.steerAt === 'number' &&
      Number.isFinite(nx.steerAt)
    ) {
      const cut = splitSteerAt(it, nx, nx.steerAt);
      if (cut) {
        for (const x of cut) out.push(x);
        i += 1;              /* 插话那条已经嵌进去了，别再画第二遍 */
        continue;
      }
    }
    out.push(it);
  }
  return out;
}

/**
 * 把 prev 那段正文在 at 处劈开 → [前半 assistant, 插话 user, 后半 assistant]。
 *
 * 返回 null = 不用劈（at 落在段末 / 这段没有正文），调用方照原顺序画。
 */
function splitSteerAt(prev, steerItem, at) {
  const bs = Array.isArray(prev.bubbles) ? prev.bubbles.map((b) => String(b == null ? '' : b)) : [];
  const lastIdx = bs.length - 1;
  if (lastIdx < 0) return null;
  const last = bs[lastIdx];
  if (!last) return null;                       /* 这一段本来就是空的：没得劈 */
  const cut = Math.max(0, Math.min(last.length, Math.floor(Number(at) || 0)));
  /* ① 落在段末：本来就是这个位置，什么都不用做（这是最常见的一拍：
   *    她这一整段已经说完，插话本来就该排在这一段之后） */
  if (cut >= last.length) return null;
  /* ② 0 字：她这一段还没开始说 → 插话排在这一段**前面** */
  if (cut === 0 && lastIdx === 0) return [steerItem, prev];
  /* ③ 中间：前半 / 插话 / 后半 */
  const frontItem = Object.assign({}, prev, {
    /* 前半保住原 key / rewindId / 用量行 —— 「这一轮」的按钮和用量都挂在它上面，
     * 挪到后半就等于把编辑、回退、分支全挂到了一段"残句"上。 */
    bubbles: cut === 0 ? bs.slice(0, lastIdx) : bs.slice(0, lastIdx).concat([last.slice(0, cut)]),
  });
  const backItem = {
    kind: 'assistant',
    /* key 必须稳定且不撞：前半是 t-<绝对下标>，后半挂 -sb 后缀。
     * 用绝对下标而不是序号，往前补历史/新来内容都不会让它平移。 */
    key: String(prev.key || '') + '-sb',
    who: prev.who,
    bubbles: [last.slice(cut)],
      /* 编辑/回退/分支/删除四颗按钮只给前半（同一个 turn 不许长出两套按钮） */
      rewindId: null,
      /* 【2026-11-18 改】原来这里是 null —— 插话劈出来的后半截不显示时间，
       * 屏幕上就成了「同一条回复，前半有时间、后半没有」。它本来就是同一条，
       * 时间跟着前半走。 */
      ts: (prev && prev.ts) || null,
    edited: false,
    /* 【2026-11-26 修·后半截也是「续接段」】
     * 原来写死 false。可这个 backItem 是前半截劈出来的**同一条回复的后半**，
     * 编辑/回退/分支那四颗按钮已经挂在 frontItem 上了（rewindId: null 就是这意思）。
     * 不标 cont 的后果：AssistantBubble 里 `if (it.cont) return;` 拦不住它 →
     * 后半截又长出第二套按钮 = 同一条回复两套按钮。
     * 实测证据：`check-steer-position` 场景 D 报 `[false,true,false]`
     * —— 前半 false（对）、插话后那段 true（对）、**插话后那半截 false（错）**。 */
    cont: true,
    roleHidden: true,   /* 同一条回复，不重复画署名 */
    usage: null,
    model: '',
    replyChars: last.slice(cut).length,
    userChars: 0,
    isLive: false,
  };
  return [frontItem, steerItem, backItem];
}

/**
 * 主入口：快照 → 清单。
 * 顺序永远是：历史 → （还没落盘的主人那句）→ 直播。落盘之后乐观那条自动消失，
 * 位置不跳 —— 因为它本来就在同一个地方。
 */

/* 【2026-11-15 主人定】同一文件重复发送 → 界面上只留最新一张卡：
 * 从后往前扫，先见到的（=最新的）留下，前面同 fkey 的旧卡直接剔除。
 * 落盘侧（server.mjs 轮末合并）已同步清旧，这里是渲染侧兜底 ——
 * 历史卡是哪个轮落盘的都无所谓，屏幕上永远只剩最后一张。
 *
 * 【2026-12-30 收窄·主人报「我发送一个消息后，以前的图片全都跑最下面来了」】
 * 根因：这函数**无条件全局**只留最后一张。于是「新一轮直播里又发了同一张老图」
 * （鲸模鱼这种长任务常拿同一份参考图/缩图反复重发）→ 前端把**老轮那张**删掉，
 * 只剩新轮最底下那张 —— 看着就是「发一条消息，以前的图全沉底」。
 * 实测鲸模鱼会话：同一张缩图路径在盘上重复出现 50+ 次，旧卡全被这一刀删没。
 *
 * 收窄口径（保住同轮去重、放行跨轮）：
 *   · 新旧两张不在同一轮（任一为历史卡、或 key 的轮次段不同）→ 两张都留。
 *     历史卡（t- 开头）互不比较、也不跟直播卡比 —— 历史里同图挂在哪个轮位
 *     就画在哪个轮位，发送新消息一根手指都不动它。
 *   · 同一轮之内（历史↔直播同一轮交接、或同轮连发两份）→ 照旧只留最新一张。
 * 同轮判据：key 轮次段相同（`t-<绝对下标>` / `l-…` 直播段互认）；历史卡两两
 * 不算同轮（每张本来就是独立轮位，去重与否都改不了它的位置）。 */
function dedupeFileCards(items) {
  const seen = new Set();
  const seenSig = new Set();
  const _turnTag = (it) => {
    const k = String((it && it.key) || '');
    if (/^l-/i.test(k)) return 'live';
    const m = /^t-(\d+)(?:-|$)/.exec(k);
    return m ? 't-' + m[1] : '';
  };
  const _sameRound = (a, b) => {
    const ta = _turnTag(a);
    const tb = _turnTag(b);
    if (!ta || !tb) return false;
    if (ta === 'live' || tb === 'live') return false;  /* 历史↔直播不算同一轮：轮次交接由 trimTurnsForLive 按下标裁，dedupe 不许靠「谁新谁旧」删历史卡 */
    return ta === tb;                                  /* 两张历史卡：只有同一消息下标才算同轮 */
  };
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it || it.kind !== 'file') continue;
    const fk = String(it.fkey || it.path || '');
    /* 【2026-12-25】同一张图换了路径再发一份（内容字节相同，fsig 相同）→ 也只留最新一张 */
    const fs = String(it.fsig || '');
    let dup = false;
    if (fk) {
      for (let j = i + 1; j < items.length; j++) {
        const o = items[j];
        if (!o || o.kind !== 'file') continue;
        if (String(o.fkey || o.path || '') === fk && _sameRound(it, o)) { dup = true; break; }
      }
    }
    if (!dup && fs) {
      for (let j = i + 1; j < items.length; j++) {
        const o = items[j];
        if (!o || o.kind !== 'file') continue;
        const os = String(o.fsig || '');
        if (os && os === fs && _sameRound(it, o)) { dup = true; break; }
      }
    }
    if (dup) { items.splice(i, 1); continue; }
    if (fk) seen.add(fk);
    if (fs) seenSig.add(fs);
  }
  return items;
}
export function buildMerged(snap) {
  const running = isRunning(snap);
  /* 刚发的那条还在 pending（服务端历史里还没它）—— 见 trimTurnsForLive 的注释。 */
  const _hasPending = Array.isArray(snap.pendingUser) && snap.pendingUser.length > 0;
  /**
   * pending **已经落进历史并被答完**了吗？
   *
   * 判据：历史里最后一条 assistant 的下标 > 最后一条 user 的下标。
   * 说明服务端已经针对最后那条 user 答过了 —— 那份回答历史里有、live 里也有，
   * 这时候必须照原规则裁（让 live 接管），否则同一句话会被画两遍：
   * 历史那份走 MateBubble（署名白）、live 那份走 assistant（署名蓝）=「两个小鲸」，
   * 然后 pending 一清、历史重画，两条一起消失又重出一条。主人报的就是这个。
   */
  const _pendingLanded = (() => {
    try {
      const t = Array.isArray(snap.turns) ? snap.turns : [];
      /**
       * 【2026-11-11 修·判据错了：把「上一轮已答完」当成了「这条 pending 已答完」】
       *
       * 旧判据只看「历史最后一条 assistant 的下标 > 最后一条 user 的下标」。
       * 可 pending 是**乐观插入**的 —— 服务端历史里根本没有它，那条「最后一条 user」
       * 是**上一轮**的主人的话。于是这个判据在任何「已经结束过一轮」的会话里恒为真，
       * `trimTurnsForLive` 每次都把上一轮的回复当成「与 live 重复」剪掉：
       *   历史 [U1, A1] + pending(U2) → 裁成 [U1] → 屏幕上只剩「消息1 / 消息2」。
       *
       * 真机实测（隔离实例 + headless Edge + CDP 60ms 连拍，发第二句后 +3506ms）：
       *   turns=3 running=true 屏幕 = [开场白, U1, U2]  ← A1「我是第一轮」被剪。
       * 而 A1 此刻只能从 live 来，`items.concat(pend, live)` 又把 live 排在 pend 之后，
       * 于是屏幕上就是「消息1 / 消息2 / 回复1」—— 主人报的错序就是这一帧。
       *
       * 正确判据是「**这条 pending 自己**落盘了、并且被答了」，三条缺一不可：
       *   ① 末尾有一条 assistant 排在最后一条 user 之后（被答了）；
       *   ② 那条 user 的正文与某条 pending 对得上（落盘了，是本轮这句）；
       *   ③ 对不上就说明那条 user 是上一轮的话，跟本轮 pending 无关 → 不许裁。
       */
      const _pendingNorm = (x) => {
        try { return String(x == null ? '' : x).replace(/\s+/g, ''); } catch (e) { return ''; }
      };
      /* 【写法说明】两个变量分开声明 —— scripts/check-ui.mjs 的「未定义变量」扫描
       * 认不出 `let a = -1, b = -1` 这种一行多声明，会把 b 误判成未定义。
       * 为了不给自己添一道假红线，这里写成两行。 */
      let lastU = -1;
      let lastA = -1;
      for (let i = t.length - 1; i >= 0; i--) {
        const r = t[i] && t[i].role;
        if (lastU < 0 && r === 'user') lastU = i;
        if (lastA < 0 && r === 'assistant') lastA = i;
        if (lastU >= 0 && lastA >= 0) break;
      }
      /* ① 我得被答过，才谈得上「已答完」 */
      if (lastU < 0 || lastA <= lastU) return false;
      /* 【1.1.128 修·发消息后上一条工具/回复被裁没】末尾那条回答若是上一轮的（时间早于本轮
       * live 开工），不能算「本条 pending 已答完」——否则 trimTurnsForLive 会按旧规则把上一轮
       * 正文连同工具调用卡整段裁掉，等新 live 一接管就看着像「上一条工具调用消失」。
       * ts 缺失/无 live 时不启用该闸，老行为不变。 */
      const _liveStartedAt = Number(snap.live && snap.live.startedAt) || 0;
      const _lastATs = Number(t[lastA] && t[lastA].ts) || 0;
      if (_liveStartedAt > 0 && _lastATs > 0 && _lastATs < _liveStartedAt - 1500) return false;
      /* ② 末尾那条 user 得是本轮这句（跟某条 pending 对得上） */
      const _uTxt = _pendingNorm(t[lastU] && t[lastU].text);
      if (!_uTxt) return false;
      const _pendList = Array.isArray(snap.pendingUser) ? snap.pendingUser : [];
      return _pendList.some((p) => {
        const _pn = _pendingNorm(p && p.text);
        if (!Boolean(_pn)) return false;
        if (!(_pn === _uTxt || _uTxt.endsWith(_pn) || _pn.endsWith(_uTxt))) return false;
        /* 【2026-12-21 修·主人报「重复发同一句话后上一条回复消失」】
         * 光比文本不够：主人把那句话原样又发一遍时，历史里最后那条同文 user 是**上一轮**的，
         * 被当成「本轮那句已落盘」→ pendingLanded=true → 裁到 lastU+1，把上一轮的回复切没了。
         * 以 push 时的历史长度（pushLen）为界：最后那条 user 在 pushLen 之前 = 上一轮的话，不算。 */
        const _pl = Number(p && p.pushLen);
        if (Number.isFinite(_pl) && lastU < _pl) return false;
        return true;
      });
    } catch { return false; }
  })();
  /**
   * 【2026-11-18 加·这一轮在历史里从第几条开始】
   *
   * 直播清单带着服务端发的 `turnId`，历史每个 turn 带着 `turn: <同一个 id>`。
   * 扫一遍找出「本轮第一条已落盘消息」的下标，交给 trimTurnsForLive 精确裁剪。
   *
   * 找不到就是 -1（这一轮还没落盘 / 老数据没有这个字段）→ 走原来的兜底判据。
   * 这就是为什么这次改动**不会让老会话变差**：没信息时行为完全不变。
   */
  const _liveTurnId = (snap.live && typeof snap.live.turnId === 'string') ? snap.live.turnId : '';
  const _liveTurnIndex = (() => {
    if (!_liveTurnId) return -1;
    const t = Array.isArray(snap.turns) ? snap.turns : [];
    for (let i = 0; i < t.length; i++) {
      if (t[i] && t[i].turn === _liveTurnId) return i;
    }
    return -1;
  })();
  const liveItems = Array.isArray(snap.live?.items) ? snap.live.items : [];
  const awaitingHistory = snap.live?.running === false && snap.live.awaitingHistory === true;
  const showLive = running || awaitingHistory;
  // 等直播确实有内容可画，再让它接管历史中属于这一轮的消息。
  const all = showLive && liveItems.length
    ? trimTurnsForLive(snap.turns, { hasPending: _hasPending, pendingLanded: _pendingLanded, startedAt: Number(snap.live?.startedAt) || 0, liveTurnIndex: _liveTurnIndex })
    : snap.turns;
  const sid = snap.sid;

  /* 【1.1.111·触顶解锁段 turns】前面已按 seg-local 画好一截（_archParts 对应
   * turnToItems 的存档分支，abs 编号走负数避开真下标空间）；这里只保留计数
   * 语义：它们不占 all 的窗口、不进 totalTurns（窗口是给真历史的）。返回时
   * return 里会带 archCount 供 LogView 触顶判断「还有没有下一段能解锁」。 */
  const _archTurns = Array.isArray(snap.archTurns) ? snap.archTurns : [];

  /* 窗口：只画最近 WINDOW 轮（长会话一次性建上万个节点会把主线程顶住） */
  let start = Number(getWindowStart(sid)) || 0;
  /* 【2026-11-11 修·虚拟化恒不生效】原条件 `start >= 0 && all.length - start >= WINDOW`
     在用户没往前翻过（start=0）且会话够长时恒为真 → start 保持 0 → 整个会话全画，
     300 轮切过去卡 6.8 秒。窗口的语义是「用户手动往前翻过就尊重他的位置，
     否则只留最近 WINDOW 轮」—— 判据应该是 start > 0。 */
  /* 【2026-11-12 改·把「翻到最顶」和「从没翻过」分开】
   * 判据从「start 大于 0」换成「这个会话他手动翻过没有」：
   *   从没翻过 → 只画最近 WINDOW 轮（虚拟化照旧，300 轮不会卡）；
   *   翻过（哪怕翻到 0）→ 老老实实尊重他的位置，一路看到最顶也不跳回最新。 */
  if (!isWindowTouched(sid)) start = Math.max(0, all.length - WINDOW);
  start = Math.max(0, Math.min(start, all.length));
  /* 【2026-11-13 修·检查鱼历史消失第二因】WINDOW 数的是 turn，可长任务一轮
   * 能跑上百次工具调用（检查鱼 475 条消息 / 228 turns，一轮就占掉大半）。
   * 最近 40 个 turn 全被当前这一轮吃掉 → 屏上只剩八个气泡，主人看着就是
   * 「以前的历史全没了」。现在往前扩到「至少盖住最近 3 条主人消息」，
   * 硬上限 120 turn 防卡（虚拟化注释里 300 轮会卡好几秒）。
   * 主人手动翻过的位置（isWindowTouched）一律尊重，这里不碰。 */
  if (!isWindowTouched(sid)) {
    /* ══════════════════════════════════════════════════════════════
       【2026-11-14 主人钦点·窗口按「柜子数」算，不按 turn 数】
       工具现在都收在柜子里：一轮长活十几个工具调用，在 turns 里是十几个
       assistant，可界面上只是**一个柜子**。按 turn 数算窗口会把一个柜子
       当成十几轮，长任务一下子就把历史挤光。
       从末尾往前扫，把「一段连续 assistant」算一个柜子，保留最近 3 个柜子
       （外加它们之间的主人消息）；80 turn 兜底防卡。
       【2026-11-14 夜·主人报「重启后密密麻麻历史消息堆屏」】原来是 8 柜/160 turn，
       长任务一个柜子几十张工具卡，重启后整屏全是旧卡。收窄到 3 柜/80 turn：
       既保住「不让一轮长活把历史挤光」（11-13 那次的坑），又不会一屏糊满。
       主人手动翻过的位置（isWindowTouched）照旧一律尊重。
       ══════════════════════════════════════════════════════════════ */
    let _hubs = 0;
    let _i = all.length - 1;
    for (; _i >= 0; _i--) {
      const _cur = all[_i];
      const _next = all[_i + 1];
      // 倒着扫：当前是 assistant、而更靠后的那条不是 → 这是一段连续 assistant 的开头（一个柜子）
      if (_cur && _cur.role === 'assistant' && (!_next || _next.role !== 'assistant')) _hubs += 1;
      /* 【2026-11-15 修·off-by-one】倒扫到第 FIRST_HUBS+1 个柜子才 break，此时 _i 正指着
       * 那个柜子的开头，直接拿它当 start 会多画一整柜（注释说 N 柜、实际 N+1 柜）。
       * 往回挪一条，让 start 落在第 N 柜前面那条（通常是它的提问）。（#814 数字改常量） */
      if (_hubs > FIRST_HUBS) { _i += 1; break; } /* #814: 首屏口径见文件头 FIRST_HUBS */
      if (all.length - _i >= FIRST_SOFT_CAP) break; /* #814: 软兜底 160 turn */
    }
    /* 【2026-11-15 修·3柜口径被 WINDOW 粗算压掉】原来这里是
       start = Math.max(0, Math.min(start, _i)) —— 可上面第 684 行已经把 start
       压成 all.length - WINDOW（40 turn），min 取更早的一条 → 柜子算出的
       起点永远被压回去，3 柜口径等于没生效（12 柜的会话照样画 10 条主人
       消息，主人报的「重启后密密麻麻」就是这个）。现在柜子算出的起点直接
       说了算，再叠两道：① 至少盖住最近 3 条主人消息（长活占满 3 柜、
      柜子里没有主人消息时靠它托底）；② 硬上限 120 turn 防卡。 */
    const _hubStart = _i < 0 ? 0 : _i;
    let _uSeen = 0;
    let _uStart = all.length;
    for (let _j = all.length - 1; _j >= 0; _j--) {
      const _t = all[_j];
      if (_t && _t.role === 'user') {
        _uSeen += 1;
        if (_uSeen >= FIRST_USERS) { _uStart = _j; break; }
      }
    }
    start = Math.max(0, Math.min(_hubStart, _uStart));
    if (all.length - start > FIRST_HARD_CAP) start = all.length - FIRST_HARD_CAP; /* #814: 硬上限 240 */
    /* 【1.1.92 加·窗口必须罩住压缩摘要条】
     * csum 条在窗口外（下标 < start）时，画面顶部就看不到「这段对话已压缩」，
     * 滚轮到顶只剩摘要之后的尾巴——正是主人报的「翻不到以前消息」。
     * 把起点拉到最早那条 csum 的下标（仍受 120 硬上限钳：拉过头就只拉到上限边）。
     * 手动翻过的位置（isWindowTouched）照旧尊重，这里不碰。 */
    let _csumIdx = -1;
    for (let _j = 0; _j < all.length; _j++) {
      if (all[_j] && all[_j].csum) { _csumIdx = _j; break; }
    }
    if (_csumIdx >= 0 && _csumIdx < start) {
      start = Math.max(_csumIdx, all.length - FIRST_HARD_CAP, 0); /* #814: csum 罩条钳同步放宽 240 */
    }
  }

  const items = [];
  let lastUserChars = 0;
  /* 用量行是「一轮一行」，挂在那一轮她说的话下面 —— 所以只给每轮第一段打标 */
  let wantUsageRow = false;
  /**
   * 【2026-11-18 主人报「她说话断断续续，像被工具调用截断」】
   *
   * 现场：同一轮（同一个 turnId）里，服务端把正文按「说一句 → 跑工具 → 再说一句」
   * 落成了好几条 assistant 消息（搭建鱼会话一条轮次里有 3 段正文、中间夹 4 张工具卡）。
   * 老合并判据只看「紧挨着的上一条是不是 assistant」—— 中间夹了 tool item 就合不了，
   * 于是她一句话被画成三个各自带署名的气泡，读起来一顿一顿。
   *
   * 新判据：拿**轮次号**认亲。同一个 turnId + 同一个人 + 都非直播 → 后面的正文
   * 一律并进这一段的第一条气泡（工具卡留在原位，它们本来就该显示）。
   * lastAsst 记「本轮最近那条 assistant item」，跳过中间的工具/文件卡也能找到。
   * 没有 turnId 的老消息退回原判据（紧挨着的两条仍合并），行为不变。
   *
   * ══════════════════════════════════════════════════════════════════════
   * 【2026-11-26 修·「消息堆在一块」——上面那句「工具卡留在原位」当初根本没实现】
   *
   * 主人又报（附截图）：一屏十几条一句话短句连排成一坨，中间一张工具卡都没有，
   * 最底下只有一行「调了 N 次工具」。
   *
   * 用真算法复现（三段正文 + 三张卡，同一个 turnId）：
   *   期望  assistant(第一句) tool tool assistant(第二句) tool assistant(第三句)
   *   实际  assistant(第一句+第二句+第三句) tool tool tool     ← 卡全沉底
   *
   * 病根就在下面那个 `target.bubbles.concat(...)`：它只搬文本，**不搬位置**。
   * 而工具卡是在 turnToItems 里跟着各自的 turn 独立 push 的，
   * 正文一被抽到轮首，中间就空了 —— 剩下的卡就全连在一起了。
   *
   * 「卡全连在一起」不只是位置难看，它还触发一连串后续失真：
   *   · LogView 的 toRows 把连续 tool 折成**一个**柜子 → 整轮只剩底部一行（截图那样）
   *   · 那个柜子 ToolGroup 默认收起 → 主人完全看不到她干了什么
   *   · 10~19 段短句之间没有任何分隔物，共用顶部一个署名、段距只有 6px → 「一坨」
   *
   * 现在的做法：**不再把后面的正文并进第一条，改成保留各自位置 + 标成「续接」**。
   *   · 每段正文照旧是自己那一条 item（key 天然唯一：`t-<绝对下标>`）
   *   · 第 2 段起打 `cont: true`（这个字段渲染层一直在读：AssistantBubble 的
   *     `if (it.cont) return;` 就是「续接段不重复挂编辑/回退/分支按钮」）
   *   · 顺带给它 `roleHidden: true`，渲染层据此不重复画署名
   * 这样正文、工具卡、下一段正文全都在事件原本的位置上，
   * 而视觉上仍然是「一个人连着说，只在开头署一次名」—— 两个目标同时满足。
   *
   * 为什么不是「干脆不合并」（撤掉这条判据）：那会退回 2026-11-18 那个
   * 「断断续续、每句都顶个署名」的老毛病。合并的本意是对的，错的是
   * 「合并 = 搬到一起」这个实现方式。
   *
   * 为什么不是「只改 CSS 让一坨看着不那么挤」：那只治观感。
   * 工具卡沉底是**信息错位**（她第三句之前跑的什么命令，屏幕上显示在第三句之后），
   * 加样式治不了这个。
   * ══════════════════════════════════════════════════════════════════════
   */
  let lastAsst = null;
  let lastAsstTurn = '';
  for (let i = start; i < all.length; i++) {
    const turn = all[i];
    const part = turnToItems(turn, i, lastUserChars);
    if (turn && turn.role === 'user') {
      lastUserChars = String(turn.text || '').length;
      wantUsageRow = true;
      /* 【2026-11-26 修·插话不是「新一轮开始」，不许清同轮游标】
       * 插话（steer / steerAt）是插进当前这一轮中间的一条 user，
       * 不是主人新开的一轮。原来这里无条件清 lastAsst / lastAsstTurn，
       * 结果插话后面那段正文（跟插话前那段同一个 turn）在下面 1104 行
       * 认不回上一条 assistant（lastAsst 已被清空），整段不标 cont →
       * 渲染层会给它重复挂编辑/回退/分支那一排按钮，看着像新的一轮。
       * 所以插话只更新字数/用量行，不动这两个游标。 */
      if (!turn.steer && !Number.isFinite(turn.steerAt)) {
        lastAsst = null;
        lastAsstTurn = '';
      }
    }
    const turnId = (turn && typeof turn.turn === 'string' && turn.turn) || '';
    for (const it of part) {
      /* 同一个人说的话（可能隔着工具卡）并回一个气泡 */
      const prev = items.length ? items[items.length - 1] : null;
      let target = null;
      if (it.kind === 'assistant' && !it.isLive) {
        if (turnId && lastAsstTurn === turnId && lastAsst && lastAsst.who === it.who) {
          target = lastAsst;                       // 同一轮、隔着工具也能认回来
        } else if ((!turnId || !lastAsstTurn) && prev && prev.kind === 'assistant' && prev.who === it.who && !prev.isLive) {
          target = prev;                           // 老数据没轮次号：仍只合并紧挨着的
        }
      }
      if (target) {
        /* 【2026-11-26 改·只标「续接」，不再把正文搬到第一条】
         *
         * 原来这里 `target.bubbles.concat(...)` + `continue`：
         *   文本全进第一条，这一条自己不建 item → 位置信息当场丢掉。
         *
         * 现在只做两件事：
         *   ① 把后续段的第一条气泡标成 cont（渲染层：续接段不挂按钮）
         *   ② 标 roleHidden（渲染层：不重复画「小鱼」署名）
         * 然后**照常往下走**，让这一段按自己原来的位置进 items ——
         * 夹在它前面的工具卡因此保住了原位。
         *
         * 只搬 reasoning / rewindId / usage 这些「整轮级」的字段（它们本来就该
         * 汇总到第一条上，一条回复只该有一套按钮和一份用量）。
         */
        if (Array.isArray(it.bubbles) && it.bubbles.length) {
          it.cont = true;          /* 续接段：不挂编辑/回退/分支/删除按钮（AssistantBubble 一直在读） */
          it.roleHidden = true;    /* 续接段：不重复画署名，视觉上仍是「一个人连着说」 */
        }
        if (it.reasoning) target.reasoning = String(it.reasoning);
        if (it.rewindId != null) target.rewindId = target.rewindId == null ? it.rewindId : target.rewindId;
        if (it.usageRow) target.usageRow = true;
        if (it.usage && !target.usage) target.usage = it.usage;
        /* 【注意·这里不许 continue，也不许 return】下一段要自己 push 进 items */
      }
      if (it.kind === 'assistant' && wantUsageRow) {
        /* 【2026-11-12 修·主人问「为什么露了署名但没说话」】
         * 一轮只跑了工具、一个字没说就断了（上游 503 掐的）——历史里那条
         * assistant 没有正文，只有用量行挂着：屏幕上一行「进入 · 计时 · tokens」
         * 孤零零悬着，看着像她签了到却不吭声。规矩：**没说话就没有署名行**。
         * 用量数字跟着下一句有话的话再挂（wantUsageRow 不清，顺延过去）。 */
        const _hasTalk = Array.isArray(it.bubbles) && it.bubbles.some((b) => visibleText(b) !== '');
        if (_hasTalk) {
          it.usageRow = true;
          wantUsageRow = false;
        }
      }
      /* 【2026-11-26 加·段距衔接】
       * 合并成一条时，段与段靠 `.msg .bubble + .bubble { margin-top: 6px }` 隔开。
       * 现在拆成多条 item 之后，`.msg` 自带 `padding-bottom: 26px`（那是给左下角
       * 编辑/回退/分支那排按钮让的高度）—— 续接段不挂按钮，这 26px 就成了纯空隙，
       * 一段一个 26px 的坑，比原来更散。
       * 这里给「紧邻的前一条」打个 contNext，CSS 据此把两段之间的空隙压回 6px。
       * 中间隔着工具柜时不打（柜子自己有间距，26px 不碍事）。 */
      if (it.cont && items.length) {
        const _pv = items[items.length - 1];
        if (_pv && _pv.kind === 'assistant') _pv.contNext = true;
      }
      items.push(it);
      if (it.kind === 'assistant' && !it.isLive) {
        lastAsst = it;
        lastAsstTurn = turnId;
      }
    }
  }

  /**
   * 【2026-12-06 加·「编辑/分支/删除/复制」那排按钮归到续接链的**尾巴**】
   *
   * 主人报：「最后那一大段话是两段话在同一个气泡里，且【编辑】【分支】等按钮
   * 显示在消息中间」。截图里按钮卡在「还剩下什么」那段末尾和下一段之间。
   *
   * 根子在这条链的两个设计叠在一起：
   *   ① 一轮里「说 → 调工具 → 再说」被拆成多条 assistant（为了工具卡留在原位），
   *      第 2 段起打 cont（不挂按钮、不画署名），第 1 段打 contNext。
   *   ② `.msg.assistant.contNext { padding-bottom: 6px }` 把那 26px
   *      （原本给按钮让的高度）压成 6px —— 可 contNext 恰恰打在**挂着按钮的那条**上。
   *      实测（真浏览器，页面里手工构造两条 .msg 量矩形）：
   *        按钮 top 298 / bottom 322，用量行 top 302 —— **按钮和用量行叠了 19px**；
   *        而两段正文之间只有 18px，按钮就正好卡在中间那条缝里。
   *
   * 所以真正的修法不是调像素，是**把「整轮级」的那套东西挪到这一轮最后那段**：
   *   · rewindId（编辑/分支/删除都靠它定位，必须用**链头**的 = 整轮的起点，
   *     用链尾自己的下标会退掉前半段）
   *   · usageRow / usage / replyChars / userChars（用量行，一轮只该有一行）
   *   · model 只**复制**不搬：LogView 用 it.model 判「这一轮换没换模型」，
   *     搬空链头会让模型标签整个消失（链尾是 cont，不画署名，标签没地方挂）
   *
   * 只处理紧邻的 assistant 链（中间隔着工具卡时不打 contNext，见上面 1289 行），
   * 直播中的条目（isLive）一律跳过 —— 那一轮还在写，按钮本来就被 body.xy-busy 藏着。
   */
  for (let _i = 0; _i < items.length; _i++) {
    const _head = items[_i];
    /* 只有**链头**（不是续接段、也不是直播条目）才有资格当 head */
    if (!_head || _head.kind !== 'assistant' || _head.cont || _head.isLive) continue;
    /* 往后找「本轮最后一段正文」。**允许中间隔着工具卡/思考/文件**——
     * 主人截图里那一段就是隔着工具说的，而 contNext 在隔工具时**不打**
     * （那个标记只管两段之间的 6px 间距），所以这里不能拿 contNext 当判据，
     * 否则「说一句 → 跑工具 → 再说一句」这种最常见的轮次仍然把按钮留在第一段。 */
    let _lastAsstIdx = -1;
    for (let _j = _i + 1; _j < items.length; _j++) {
      const _x = items[_j];
      if (!_x) break;
      /* 【2026-12-06 修·插话不算「下一轮开始」】
       * 第一版这里是无条件 `if (_x.kind === 'user') break;`，结果主人插一句嘴
       * （steer）就把这一轮劈成两半：按钮留在**插话前**那一段，插话后那段正文
       * 一个按钮都没有 —— 屏幕上又变成「按钮夹在消息中间」，跟主人报的那个
       * 症状一模一样，只是触发条件是插话。
       * 这里的口径跟上面 1223 行一致：**插话是插进当前这一轮中间的一条 user，
       * 不是主人新开的一轮**，所以它不该截断扫描。 */
      if (_x.kind === 'user' && !(_x.steer || Number.isFinite(_x.steerAt))) break;
      if (_x.kind === 'assistant') {
        if (_x.isLive) break;                        /* 还在写，别动 */
        if (!_x.cont) break;                         /* 另一轮的第一段 */
        _lastAsstIdx = _j;
      }
    }
    if (_lastAsstIdx < 0) continue;                  /* 本轮只有一段，什么都不用改 */
    const _tail = items[_lastAsstIdx];
    if (!_tail || _tail === _head) continue;
    _tail.actionOwner = true;
    _tail.rewindId = _head.rewindId;                 /* 整轮起点，不是链尾自己的下标 */
    if (_head.usageRow) { _tail.usageRow = true; _head.usageRow = false; }
    if (_head.usage) _tail.usage = _tail.usage || _head.usage;
    if (!_tail.model) _tail.model = _head.model || '';
    if (!_tail.replyChars) _tail.replyChars = _head.replyChars;
    if (!_tail.userChars) _tail.userChars = _head.userChars;
    /* 【2026-12-06 加·「复制」得拷整轮，不是只拷搬家后落在尾巴那一段】
     * 复制按钮读的是 `wrap.querySelectorAll('.bubble')` —— 它只看自己那一条 div。
     * 一轮被拆成多条 .msg 之后，按钮挂哪头就只能拷到哪一段（以前挂链头 = 只拷到
     * 第一段，现在挂链尾 = 只拷到最后一段，一样是断的）。
     * 这里把整轮各段的正文按顺序汇总到链尾，渲染层把它当 getText 传给复制按钮。 */
    {
      const _all = [];
      for (let _k = _i; _k <= _lastAsstIdx; _k++) {
        const _y = items[_k];
        if (_y && _y.kind === 'assistant' && Array.isArray(_y.bubbles)) {
          for (const _b of _y.bubbles) { const _s = String(_b == null ? '' : _b); if (_s) _all.push(_s); }
        }
      }
      if (_all.length) _tail.copyBubbles = _all;
    }
    _head.actionMoved = true;                        /* 渲染层/样式：这条不再给按钮留位 */
  }

  /**
 * 思考链归属：最终口径（2026-11-29 收敛，别再翻回去）
 *
 * 主人前后下过三条互相相反的话，按时间排清楚就是一条：
 *
 *   ① 2026-11-28「思考链不放在柜子里」    → 思考独立成条、不参与柜子
 *   ② 2026-11-28「柜子按思考链切分成多个」 → 一段思考一个柜子
 *   ③ 2026-11-27「把思考链消息改回柜子里」 → **最终口径**，①② 都作废
 *
 * 活下来的那一版（三条落点都在这里和 LogView 的 toRows）：
 *
 *   A. 柜子的入口条件是 `tool || think` —— 思考跟工具一起收进同一个柜子。
 *      一段活 = 一个柜子，屏幕上没有「柜子夹在两段思考中间」这回事。
 *      （判据在 src-ui/LogView.jsx 的 toRows，不在这个文件。）
 *
 *   B. 思考只出一个地方，**绝不重复**：
 *      · 这一轮有正文 → 挂到 assistant 条目的 reasoning 字段，
 *        气泡里/柜里来回切着看（AssistantBubble 的 reasoningToggle），不另出 think 条；
 *      · 这一轮没正文（有工具、只有思考）→ 独立 think 条目，跟着进柜子。
 *      判据就是下面 `_attachReasoning = hasText(text) ? reasoning : ''` 这一行。
 *      实测形态：61 个会话 13735 条消息里，有思考的 assistant 2938 条中
 *      **2498 条（85%）是「有工具、有思考、没正文」** —— 少了这条，这一大半全丢。
 *
 *   C. 「思考跟工具谁在前」不在这里调，按落盘顺序原样摆。
 *      历史里一条 turn 是 `思考 → 正文 → 工具`，所以常见「思考在柜子上面」；
 *      整轮攒的思考挂在最后一条 assistant 上时就变成「思考在柜子下面」。
 *      两种都留在原位置，由 toRows 一起收进柜子（见 hoistTurnThinks）。
 *
 * 【这里原来有个 attachThink，2026-11-29 删掉了】
 * 它从 2026-11-21 起就是「把某一段活的思考归到助手回复里」，
 * 但 11-28 之后三个分支的结果都是 `kept.push(...seg)` ——
 * 一个什么也没决定的恒等函数，却占了 40 行注释让人以为这里有决策。
 * 真正做决定的只有上面 B 那一行。删掉它，注意力才回到对的地方。
 */
/* 【2026-11-13 严检·主人问「一轮结束后会不会把我曾说过的消息重渲染一遍」—— 会，漏点在这】
   * pend（乐观气泡）原来**无条件拼接**（live 有 running 闸，pend 没有）：
   * 收尾那一拍 running:false 快照进来 → 历史全量接管（主人消息已在历史里）→
   * 而 pendingUser 的清理是异步的（dropLandedPending 只在 !st.live 时跑，
   * 收尾时 live 对象还挂着 running:false）→ 主人那条消息「历史一份 + 乐观气泡一份」
   * 画两遍，等清理触发才恢复。修：两种形态都不再拼 pend——
   *   ① running=false：历史全量已含所有落盘消息，pend 里没有「还没落盘」的；
   *   ② _pendingLanded=true（pending 已落盘且被答完）：历史里主人消息保留着
   *      （trimTurnsForLive 只裁它后面的 assistant），再拼 pend 又是双份。 */
  /* 【2026-11-13 二改·主人报「发消息时屏幕上不立即显示，要等回话才出现」】
   * 上一版拿 !running 当「历史已全量接管」的判据，可 isRunning() 要求 live
   * 对象存在且 running!==false —— 而按下发送那一刻 live 还没建立（null），
   * 于是 !running=true，乐观气泡被整批挡掉：主人那句话要等服务端回话、
   * 历史里有了才冒出来。主人感知的就是「必须等回话才显示」。
   *
   * 正确的「不画」只有两种：
   *   ① 明确收尾那一拍（live.running === false，历史已全量含这条）；
   *   ② 这条 pending 已落盘且被答完（_pendingLanded）。
   * 其余（live=null 刚发出 / live.running=true 正在跑）一律照常画乐观气泡。
   * live 真被置 null 之后，store 的 dropLandedPending 已把账收干净，
   * pendingUser 自然为空，不会把「收尾后」误判成「刚发出」。 */
  const _liveEnded = snap.live?.running === false && !awaitingHistory;
  /* 【2026-12-29 加·aborted 后 live 还在 running 时也不能尾拼 pend】
   * 点停止后 SSE 先到、服务端登记还没摘的那一拍，snap.live 仍是
   * running=true（settle 还没把 running:false 写进来），上面的闸够不着，
   * pend 就被无条件尾拼到 live 段前面 —— 主人那句已落盘的话被画出
   * 第二份沉到底部。历史里已有同文 user（且排在 pushLen 之后）时，
   * 这份乐观副本就是已落盘那条的影子，先行收掉不拼；
   * 还没落盘（历史里没有同文）时一字不动，照常画乐观气泡。 */
  const _pendLandedHist = (() => {
    try {
      const _t = Array.isArray(snap.turns) ? snap.turns : [];
      const _pl = (snap.pendingUser || [])[0] ? Number((snap.pendingUser || [])[0].pushLen) : NaN;
      const _from = Number.isFinite(_pl) && _pl >= 0 ? _pl : 0;
      const _norm2 = (x) => String(x == null ? '' : x).replace(/\s+/g, '');
      const _mine = (snap.pendingUser || []).map((p) => _norm2(p && p.text)).filter(Boolean);
      if (!_mine.length) return false;
      for (let _i = _from; _i < _t.length; _i++) {
        const _tm = _t[_i];
        if (!_tm || _tm.role !== 'user') continue;
        const _tt = _norm2(_tm.text);
        if (!_tt) continue;
        if (_mine.some((n) => _tt === n || _tt.endsWith(n) || n.endsWith(_tt))) return true;
      }
      return false;
    } catch { return false; }
  })();
  const pend = (_liveEnded || _pendingLanded || _pendLandedHist) ? [] : (snap.pendingUser || []).map((p) => ({
    kind: p.who && p.who !== '主人' ? 'mate' : 'user',
    key: p.id.indexOf('p') === 0 ? 'p-' + p.id.slice(1) : 'p-' + p.id,
    text: p.text,
    /* 【2026-11-13 同修】乐观气泡那条 mate 也缺 bubbles——切身份当场发的那句
     * 同样只剩名字没正文。 */
    bubbles: hasText(p.text) ? [String(p.text || '')] : [],
    atts: p.atts,
    who: p.who,
    tag: p.tag,
    rewindId: p.rewindId,
    ts: Date.now(),
    edited: false,
    isLive: true,
  }));

  const live = showLive ? liveToItems(liveItems, running, Number(snap.live?.startedAt) || 0) : [];
  if (awaitingHistory) {
    for (const item of live) {
      if (item.kind === 'assistant') item.isLive = false;
    }
  }
  const noteItems = (snap.notes || []).map((n) => ({ kind: 'note', key: n.id, text: n.text, actions: n.actions || null }));

  /* 【1.1.111·触顶解锁段 prepend】已解锁的存档 turns 画在 csum 条之前（更老在前）。
   * 它们只画不进上下文：abs 走 seg-local 负空间，绝不当 session真下标用。
   * 触顶判断（LogView）需要知道：画面最顶那条 csum 还有没有下一段没解锁。 */
  const _archItems = [];
  for (let _ai = 0; _ai < _archTurns.length; _ai++) {
    const _at = _archTurns[_ai];
    const _part = turnToItems(_at, -1 - _ai, 0);
    for (const _it of _part) _archItems.push(_it);
  }
  /* 【1.1.111·正在压缩上下文提示】只画一条系统行，压完即灭（compressed 事件清掉）。
   * 不进上下文、不落盘；只亮在对话流尾部（她正在干活的那一刻）。
   * 【#805 修·压缩灯】灭灯口径全在 store.setCompressing（compressed/done/aborted/error/
   * rate_limited + 120s 保险），前端 SSE 在 public/index.html 的 compressing/compressed 支开关。 */
  if (snap.compressing) {
    noteItems.unshift({ kind: 'note', key: 'compressing-hint', text: '正在压缩上下文…（把更早的来回折成摘要，原文存档可触顶解锁）' });
  }

  /* 下一段可解锁段：items 里按老→新第一个「还没解锁」的带存档 csum。
   * store 解锁时新段接在已解锁段更老的一侧（concat），解锁顺序是「离人最近的
   * csum 段先拉、然后往更老走」，所以已解锁集从已画出的存档条目本身现取
   * （turn.segId），不依赖任何外部计数；多段压缩时第一段画完这才往第二段走，
   * 不会像「恒取最顶 csum」那样拉完第一段就卡在已解锁上。 */
  const _archSegsDone = new Set();
  for (const _at of _archTurns) if (_at && _at.segId) _archSegsDone.add(String(_at.segId));
  let _topArchSeg = '';
  for (const _it of items) {
    if (_it && _it.kind === 'csum' && _it.hasArchive && !_archSegsDone.has(String(_it.hasArchive))) { _topArchSeg = String(_it.hasArchive); break; }
  }

  /**
   * 【2026-12-30 #814·M3 首屏提示行】窗口顶（start>0）且还没触顶解锁的存档
   * 已画在更上面时，不画这行；否则画一条 sysnote 告诉主人「上面还有更早的」，
   * 杜绝「只剩最近几柜 = 历史没了」的误读。计数口径以真实 turns 为准：
   * hiddenTurns = start（画不到的真历史条数），totalTurns = all.length。
   * 行放在 _archItems 之后、items 之前（视觉上在窗口最顶），kind=note
   * 走 SysNote 既有排版，不新增样式。翻过（touched）后 start 会变小，
   * 同一条仍按真实 hidden 数更新，翻到 0 自动消失；csum 罩条仍在窗口内
   * 时提示行的去向不变（csum 条不被这条遮挡——它只是一行灰字）。
   * 注意：items 是从 start 开始画的，csum 条若在窗口内仍在 items 里。
   */
  const _hiddenTurns = Math.max(0, start);
  const _earlyHint = (_hiddenTurns > 0 && !_archItems.length)
    ? { kind: 'note', key: 'early-hint', earlyHint: true, text: '更早还有 ' + _hiddenTurns + ' 条历史没画完（共 ' + all.length + ' 条），往上滚加载' }
    : null;

  const _mergedItems = dedupeFileCards(_archItems.concat(_earlyHint ? [_earlyHint] : [], applySteerSplits(items), pend, live, noteItems));

  return {
    running,
    start,
    totalTurns: all.length,
    hiddenTurns: _hiddenTurns,
    archSeg: _topArchSeg,
    archCount: _archItems.length,
    /* 【2026-11-11】历史这一份先过一道「插话劈段」：带 steerAt 的插话要把她那段话
     * 劈成两半、自己嵌在中间（见 applySteerSplits）。只对历史做 —— pend 是新发的
     * 那句（没有 steerAt），live 那边服务端已经按事件顺序排好了。
     * 【#814】_mergedItems 已在上方拼好（含 early-hint 行），这里直接用它。 */
    items: _mergedItems,
  };
}

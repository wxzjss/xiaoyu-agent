import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { getSnapshot, getVersion, setWindowStart, subscribe, unlockSegment, unlockedSegs } from './store.js';
import { buildMerged } from './items.js';
import UserBubble from './UserBubble.jsx';
import AssistantBubble from './AssistantBubble.jsx';
import MateBubble from './MateBubble.jsx';
import ThinkBlock from './ThinkBlock.jsx';
import WorkerCard from './WorkerCard.jsx';
import TeamBar, { teamStopWorker } from './TeamBar.jsx';
import SysNote from './SysNote.jsx';
import CsumBar from './CsumBar.jsx';
import FileCard from './FileCard.jsx';
import { ToolGroup } from './ToolCard.jsx';
import RowBoundary from './RowBoundary.jsx';

/**
 * 这个 item 属于「哪一段活」。
 *
 * 【2026-11-11 加·分组不许跨消息】
 *
 * 把 think 和 tool 收成一串之后，光按「相邻」分组还不够 —— 历史里一条 turn 的
 * 数据顺序是 `思考 → 她的正文 → 工具`（见 items.js 的 turnToItems），
 * 于是「上一轮的工具」和「下一轮的思考」在清单里是**相邻**的，会被折进同一个柜子：
 * 实测 ⑤b 那个形状（两条 assistant turn 各带 reasoning + text + tools）就是
 * 柜子里装着「上一轮的工具 + 下一轮的思考」，而上一轮自己的思考反而孤零零在外面。
 * 柜子的语义是「一段活」，跨了消息就不是一段活了。
 *
 * key 里本来就带着归属（items.js：历史 `t-<轮次>-…`、直播 `l-<下标>`），
 * 所以直接读出来当边界；读不出来的（乐观气泡 p- / 系统提示 n-）返回空串 = 不设边界。
 */
function turnTagOf(it) {
  const k = String((it && it.key) || '');
  const m = /^(t-\d+)(?:-|$)/.exec(k);
  if (m) return m[1];
  if (/^l-\d+$/.test(k)) return 'live';
  return '';
}

/**
 * 把「只有思考」的那一行并进**同一轮**的工具柜。
 *
 * 【2026-11-11 加·为什么非要挪】
 *
 * 主人要的是「思考链内容在柜子里」。可历史里一条 turn 的顺序是
 * `思考 → 正文 → 工具`：思考在她的话**上面**，工具在她的话**下面**，
 * 中间隔着一条 assistant 气泡 —— 只要不挪，思考永远进不了自己那一轮的工具柜，
 * 屏幕上就还是「思考块 / 她的话 / 柜子」三块，柜子依旧夹在两条思考之间。
 *
 * 所以：一段「只有思考」的行，只要后面**同一轮**（tag 相同、中间只隔着这一轮自己的
 * 正文/文件）还有一条带工具的柜子，就把这堆思考挪到那个柜子的最前面。
 * 挪完屏幕上的节奏就是「主人的话 → 一个柜子（思考 + 工具）→ 她的回答」。
 *
 * 三条安全线：
 *   · 只对历史（`t-<n>`）生效 —— 直播 `l-<n>` 的 key 不带轮次，不动它（直播本来就是
 *     思考/工具交替、天然相邻，挪了反而打乱她正在干活的实时顺序）；
 *   · 中间只要出现**别的轮次**或者主人/别人说的话，立刻放弃（不跨消息）；
 *   · 那一轮压根没调工具 —— 思考照旧独立显示（柜子里只有内心戏没意义）。
 */
function hoistTurnThinks(rows) {
  const drop = new Set();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.type !== 'group' || drop.has(r)) continue;
    const tag = r.tag || '';
    if (!/^t-\d+$/.test(tag)) continue;
    if (r.items.some((x) => x && x.kind === 'tool')) continue;   // 本身就是柜子，不用挪
    let merged = false;
    /* ① 往后找：思考在柜子**上面**那种（历史里 思考→正文→工具 的老形态） */
    for (let j = i + 1; j < rows.length; j++) {
      const n = rows[j];
      if (!n || drop.has(n)) continue;
      /* 【2026-11-28】日期分隔是硬边界：思考不许跨天并进下一天的柜子。 */
      if (n.type === 'day') break;
      const nTag = n.type === 'group' ? (n.tag || '') : turnTagOf(n.it);
      if (nTag !== tag) break;                                   // 出了这一轮，收手
      if (n.type !== 'group' || !n.items.some((x) => x && x.kind === 'tool')) continue;
      n.items = r.items.concat(n.items);
      drop.add(r);
      merged = true;
      break;
    }
    if (merged) continue;
    /**
     * ② 往回找：思考在柜子**下面**那种 —— 这才是现在的常态，也是主人
     *    「一轮结束后思考链跑到柜子外面」那个报障。
     *
     * 为什么常态是「思考在下」：思考是**整轮**攒下来的，收尾时挂在
     * 这一轮**最后一条** assistant 上（见 server.mjs 存 _reasoning 那段），
     * 而工具挂在前面几条 assistant 上。落盘成 turn 之后顺序就成了
     *     工具 → 工具 → 正文(带着整轮思考)
     * 于是思考块单独成组、排在柜子下面：柜子一个、思考一个，看着就是
     * 「思考链跑到柜子外面去了」。
     *
     * 这里往回找最近的、装着工具的柜子，把这块思考并进去（接在末尾，
     * 时序上它本来就是最后想的）。碰到主人说话 / 别人说话就收手 ——
     * 那是另一段活，不能把上一段的想法塞进这一段。
     */
    for (let j = i - 1; j >= 0; j--) {
      const n = rows[j];
      if (!n || drop.has(n)) continue;
      /* 【2026-11-28】往回找也一样：日期分隔之外是另一天，不许并。 */
      if (n.type === 'day') break;
      if (n.type === 'item') {
        const k = n.it && n.it.kind;
        if (k === 'user' || k === 'mate' || k === 'say') break;   // 换人说话了，收手
        continue;
      }
      if (n.type !== 'group') continue;
      if (!n.items.some((x) => x && x.kind === 'tool')) continue;  // 只有思考的柜子，继续往前
      n.items = n.items.concat(r.items);
      drop.add(r);
      break;
    }
  }
  return drop.size ? rows.filter((r) => !drop.has(r)) : rows;
}

/**
 * 把 item 清单折成「一行一行要画的东西」：
 *   · 连续的「思考块 / 工具卡」→ 一个柜子（跟原来「话—柜子—话—柜子」的节奏一致）
 *   · 每条 assistant 记住「它前面最近的那句主人话」，重发按钮要用
 *
 * 【2026-11-11 改·主人问「柜子为什么夹在思考链中间，而不是夹在消息中间」】
 *
 * 以前这里只把**连续的 tool** 收成一个柜子，思考块（think）一出现就把这串打断。
 * 可直播事件和落盘历史里的顺序常常是：
 *     思考1 → 工具A → 思考2 → 工具B → 她的话
 * 于是每一段「思考夹着一次工具」都成了一个独立的小柜子，屏幕上看着就是
 * 「柜子夹在思考链中间」，一段活被切得七零八落。
 *
 * 现在把 think 和 tool 一起收进同一串：一段活 = 一个柜子（思考折在柜子里），
 * 柜子整体摆在「主人的话」和「她的回答」之间。只有真的一个工具都没有时，
 * 思考块才照旧单独画（柜子里全是思考没意义，见 ToolGroup 里的分派）。
 *
 * 分组的两条补充规矩（都在下面两个函数里）：
 *   · 一段活不跨消息（turnTagOf 当边界，见 hoistTurnThinks 上面那段）；
 *   · 同一轮里「思考在她的话上面、工具在她的话下面」时，把思考挪进那个柜子。
 */
/* 【2026-11-15 主人钦点】一个柜子最多存 100 条消息；再多就另起一个新柜子。
 * 长任务一柜几百张卡会拖慢渲染，也不好翻；分段之后每柜都是能一眼扫完的一小段。 */
const HUB_MAX_ITEMS = 100;

/**
 * 【2026-11-28 加·对话流按天分隔】
 *
 * 主人翻旧会话时最常问的一句是「这是哪天说的」—— 现在屏幕上只有每条消息自己的
 * 时分秒（.msgTime 是「年-月-日 时:分:秒」，可它是 11px 灰字贴在署名旁边，
 * 一屏几十条，等于没有）。中间跨了几天，看不出断层。
 *
 * 只在**跨天**处插一条分隔（同一天连着说不插），所以不会变成每条消息都顶一行日期。
 *
 * 时间戳从哪来：只有 user / assistant 条目带 `ts`（items.js 的 `numOrNull(turn.ts)`）。
 * tool 和 think 条目没有 ts —— 这不是缺陷：它们本来就挂在某一轮里，
 * 而那一轮的 assistant 就在同一个柜子旁边，分隔线不会漏。
 *
 * 为什么放在这里（toRows）而不是 LogView 的渲染里：
 *   toRows 是「屏幕 = f(items)」的唯一出口，分隔行跟柜子一样是**派生**出来的，
 *   不落盘、不进 store。这样补齐历史 / 窗口化重算时它会自己跟着重排，
 *   不需要任何「记住上次插到哪」的状态。
 */
function dayKeyOf(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

/** 「今天 · 2026-11-27」/「昨天 · 2026-11-26」/「2026-11-25」 */
function dayLabelOf(ts) {
  const d = new Date(Number(ts));
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const now = new Date();
  /* 昨天用「减 24 小时」算，不走 setDate(-1)：夏令时/月末边界上减天数更稳，
   * 而国内没有夏令时，减 24h 与日历减一天等价，但代码不用引入时区判断。 */
  const yest = new Date(now.getTime() - 86400000);
  const ymd = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  if (sameDay(d, now)) return '今天 · ' + ymd;
  if (sameDay(d, yest)) return '昨天 · ' + ymd;
  return ymd;
}

function toRows(items) {
  const rows = [];
  let run = null;
  let lastAsk = null;
  /* 上一次见过的「哪一天」。跨天才插分隔 —— 空串表示还没见过任何时间戳。 */
  let lastDay = '';
  /* 上一次标过的模型名。换模型那一轮才在署名旁写出来（见下面那段）。 */
  let lastModel = '';
  for (const it of items) {
    if (it.kind === 'tool' || it.kind === 'think') {
      const tag = turnTagOf(it);
      /**
       * 【2026-11-11 再修·主人报「柜子突然没了、工具全跑出来了」】
       *
       * 上一版把「轮次变了」一律当边界，结果把**同一段活**切碎了：
       * 干活时一条 assistant 常常只装一次工具调用（没有正文、没有思考），
       * 落盘后就是 `tool(A) / tool(B) / tool(C) …` 一路相邻 —— 它们本来就是一段活，
       * 却因为分属不同 turn 被切成一堆「单工具」→ 单工具不成柜 → 屏幕上全是裸卡。
       * 实测「小鲸鱼」那个会话：185 条 assistant 里 168 条是「1 个工具、无正文、无思考」，
       * 按轮次切之后 168 张裸卡，一个柜子都成不了。
       *
       * 真正需要切的只有一种形态：**下一轮的思考**。
       * 历史里一条 turn 的顺序是 `思考 → 正文 → 工具`（items.js 的 turnToItems），
       * 所以「上一轮的工具」和「下一轮的思考」在清单里相邻 —— 那才是跨消息。
       * 工具之间即便跨 turn 也照旧并进同一个柜子（那正是「一段活」的形状）。
       *
       * 【2026-11-16 晚·主人报「工具调用没在同一个柜子里，被思考链隔开了」】
       * 上面那条切分规矩被**按圈存思考**踩坏了：现在每一圈都把自己那段思考挂在
       * 自己那条 assistant 上（见 agent.mjs 的 _reasoning），于是历史变成
       *     思考(t5) → 工具(t5) → 思考(t6) → 工具(t6) → …
       * 每一段思考都带一个新的 turn 标签，旧的「think 换标签就切」就变成
       * **每次工具调用都被后面的思考切出一个新柜子** —— 截图里一柜只有一张卡。
       *
       * 现在整条切分规矩撤掉：think 和 tool 一样，只由「遇到正文 / 主人说话」
       * 收口（下面 `run = null` 那一行）。思考本来就该跟工具待在同一个柜子里，
       * 换圈不是换段。真要分段有主人消息和 HUB_MAX_ITEMS 两道闸兜着。
       */
      /* 不再按 think 的 turn 标签切柜子（见上面 11-16 那段） */
      /* 柜子封顶：满了就收口，新消息进下一个柜子（key 用新消息自己的，保证不撞） */
      if (run && run.items.length >= HUB_MAX_ITEMS) run = null;
      if (run) run.items.push(it);
      else {
        run = { type: 'group', key: 'hub-' + it.key, tag, items: [it] };
        rows.push(run);
      }
      continue;
    }
    run = null;
    if ((it.kind === 'user' || it.kind === 'mate') && !it.isLive) {
      lastAsk = { at: it.rewindId, text: it.text };
    }
    /* 【2026-11-28 加·这一轮用的哪个模型】只在**变过的时候**标一次。
     *
     * 为什么数据取 it.model 而不是顶栏那个状态：`it.model` 来自 `turn.usage.model`，
     * 是这一轮真正发给网关的那个名字（历史落过盘，翻回去也还在）；
     * 顶栏那个是「现在选中的」，跟过去某一轮用了什么无关 —— 拿它标历史就是撒谎。
     *
     * 为什么第一轮也标：会话的起点用哪个模型，主人心里得有个数。
     * 之后同一模型一路续下去，就一个字都不写，免得每条消息尾巴上都挂个重复标签。
     *
     * 老数据没有 usage.model（"记录用量"是后加的功能），it.model 是空串 → 天然不标。 */
    let modelBadge = '';
    if (it.kind === 'assistant') {
      const m = String(it.model || '').trim();
      if (m && m !== lastModel) modelBadge = m;
      lastModel = m || lastModel;
    }
    /* 跨天就插一条分隔（见 dayKeyOf 上面那段）。
       只认带 ts 的条目，且**必须连着插在消息前面** —— 要是插在柜子中间，
       柜子的「一段活」就被劈成两半了。 */
    const dk = dayKeyOf(it.ts);
    if (dk && dk !== lastDay) {
      lastDay = dk;
      rows.push({ type: 'day', key: 'day-' + dk + '-' + it.key, label: dayLabelOf(it.ts) });
    }
    rows.push({ type: 'item', key: it.key, it, ask: lastAsk, modelBadge });
  }
  return hoistTurnThinks(rows);
}

/**
 * 【1.1.128 主人令】相邻的图片卡横向排，一行排不下再自动换行。
 * 纯显示分组：把连续的「图片 file 条目」并成一行（imgs），由 .imgFlow 的 flex-wrap 排版；
 * 中间夹着消息/工具/文字/别类文件就断开，各排各的。只动行分组，不改条目与 key。
 */
function groupImageRows(rows) {
  const isImg = (r) => r && r.type === 'item' && r.it && r.it.kind === 'file' && r.it.fkind === 'image';
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!isImg(r)) { out.push(r); continue; }
    const imgs = [r];
    let j = i + 1;
    while (j < rows.length && isImg(rows[j])) { imgs.push(rows[j]); j++; }
    if (imgs.length > 1) out.push({ type: 'imgs', key: 'imgs-' + r.key, items: imgs.map((x) => x.it) });
    else out.push(r);
    i = j - 1;
  }
  return out;
}

/**
 * 对话区本体。
 *
 * 整个 #log 的内容只由这个组件画 —— 屏幕 = f(turns, liveItems)，
 * 没有第二条写 DOM 的路（规格 4.1）。
 */
export default function LogView() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const snap = getSnapshot();
  /* 【1.1.111·触顶解锁】依赖必须含 archTurns：解锁是 store 外部状态（Map 里攒的 turns），
   * 不带这一项 unlockSegment 的 bump 只会 bump version、buildMerged 的 useMemo 不重算，
   * 存档气泡永远画不出来。 */
  const merged = useMemo(() => buildMerged(snap), [snap.sid, snap.turns, snap.live, snap.pendingUser, snap.notes, snap.windowStart, snap.archTurns, snap.compressing]);
  const rows = useMemo(() => groupImageRows(toRows(merged.items)), [merged]);
  /**
   * 【2026-11-28 加·帧耗时打点（FR-06 / B1-4 前端一半）】
   *
   * 为什么加在这儿：整个对话区只有这一个组件在画（`屏幕 = f(turns, liveItems)`），
   * 所以「一次重画花了多久」在这里量最贴近主人感受到的卡顿 ——
   * 从 render 开始到 DOM 提交完（useLayoutEffect）之间的毫秒数。
   *
   * 只做观测：不改变任何渲染行为，算不出/抛错就静默跳过。
   * 暴露 window.__xyFrameCost：{ last, avg, max, n, rows, hist[] }，
   * 供 check-frame-cost 在真机里读；hist 保留最近 240 帧便于看分布。
   */
  const __renderT0 = useRef(0);
  if (typeof performance !== 'undefined' && performance.now) __renderT0.current = performance.now();
  useLayoutEffect(() => {
    try {
      const w = window;
      const cur = w.__xyFrameCost || (w.__xyFrameCost = {
        last: 0, avg: 0, max: 0, n: 0, rows: 0, hist: [],
        reset: function () { this.last = 0; this.avg = 0; this.max = 0; this.n = 0; this.hist = []; },
      });
      const dt = performance.now() - __renderT0.current;
      if (Number.isFinite(dt) && dt >= 0) {
        const v = Math.round(dt * 100) / 100;
        cur.last = v;
        if (v > cur.max) cur.max = v;
        cur.sum = (cur.sum || 0) + v;
        cur.n += 1;
        cur.avg = Math.round((cur.sum / cur.n) * 100) / 100;
        cur.rows = rows.length;
        if (cur.hist.length >= 240) cur.hist.shift();
        cur.hist.push(v);
      }
    } catch (e) { /* 打点失败绝不影响渲染 */ }
  }, [rows]);

  const listRef = useRef(null);
  const atBottomRef = useRef(true);
  /* 【贴底的真正判据】主人**自己**动过滚轮/摸过屏/按过方向键之后，位置才归他；
   * 在那之前，屏幕永远跟着最新一条走 —— F5 之后停在半路那种事就是这么来的：
   * 重画一瞬间高度变矮、浏览器把 scrollTop 夹小，滚动事件一响就被当成「他在往上翻」，
   * 从此再也不跟随。（实测离底 251px 那个数就是这么攒出来的。） */
  const userScrolledRef = useRef(false);
  /* 【2026-11-11 加·收缩防误清】上一发 scroll 事件时的高度 / 离底距离。
   * 用它们认出「内容收缩把 scrollTop 夹出来的那发 scroll」—— 那不是主人滚的，
   * 不能拿它改账（否则翻历史的状态会被一次收缩偷走）。 */
  const lastHeightRef = useRef(0);
  const lastDistRef = useRef(0);
  /* 【2026-11-11 加·重画锚点】整屏重画（发消息/轮次收尾）会把 DOM 换一遍，
   * 浏览器在换的瞬间把 scrollTop 夹成 0 —— 主人正在看的那段直接飞到顶上
   * （「发消息后弹到很久以前的位置」就是它）。这里持续记着主人最后停在哪，
   * 重画完把他还回去。 */
  const lastScrollTopRef = useRef(0);
  const keepFromBottom = useRef(null);
  /**
   * 【2026-11-11 再修·还原位置的锚点不能慢半拍】
   *
   * 上面那个 lastScrollTopRef 是 onScroll 记的，而 **scroll 事件要到下一帧才派发**；
   * 流式内容一到，React 当场同步重画并跑 useLayoutEffect —— 那一刻记账还停在
   * 「上一帧的位置」。主人刚往上滚了 5px，effect 一看视口不在这笔账上，
   * 就当成「被重画夹掉了」把他还原回去 = 每一格上滚都被弹回最新 → 「不断抖动」。
   * （探针逐帧抓到的就是它：roll 5px 之后 1ms 有一笔 scrollTop 写回 scrollHeight，
   *   调用栈落在 React commit → 这个 effect，不是 pin。）
   *
   * render 阶段（React 还没换 DOM）读到的 scrollTop 才是他真正停的地方 ——
   * 滚轮一滚浏览器当场就把 scrollTop 改了，不等 scroll 事件。
   */
  const preSwapScrollTop = useRef(0);
  /**
   * 【2026-11-12 加·区分「我自己写的 scrollTop」和「主人滚的」】
   *
   * 每次程序性写入都把目标值记在这儿；onScroll 看到 scrollTop 落在它附近，
   * 就知道这一发是自己造成的 —— 只同步账本，不改「他在翻历史」的意图。
   * 不这么记的话：换屏复位 / 收缩 clamp 之后我们自己那一发写入会被判成
   * 「他往上滚了」，从此不再跟随最新消息（收尾后停在离底 87px 那个 bug）。
   */
  const selfWriteRef = useRef(0);
  /* 【2026-11-12 修·「回到最新」的数字一下子蹦一大堆】
   * 未读角标只有一个记账人：这里的**行数变多**（count 变大）。
   * 原来这个 effect 还依赖 lastLen（最后一条的字数）—— 她流式吐字时每个
   * 字块都让它变，往上翻着历史看的那一会儿，数字一秒蹦好几个；
   * 再加 index.html 那边 tool_start/text 事件各 +1、flushSpeech 又 +1，
   * 一段话被记了三四次。现在：一段话再长也是「一件」，其他计数点全拆。 */
  const prevCountRef = useRef(0);
  /**
   * 【2026-11-12 加·「要不要跟着最新消息走」只由他的动作决定】
   *
   * 以前这件事靠 atBottomRef（离底 <= 8px）。可那个数会被**内容长高**改掉：
   * 内容「先刚好铺满视口（335=clientHeight）、再长到 454」时，中间没有任何 scroll 事件，
   * 等到下一发 scroll 到来时 d 已经是 119 → atBottom=false → pin 从此不贴底，
   * 屏幕就停在顶部（实测：收尾后离底 119px，最新一条压在视口下面）。
   *
   * 所以单独记一笔「跟随意图」：
   *   · 默认 true（新开屏、换会话都是「跟着最新」）；
   *   · 只有**他主动往上翻**（滚轮朝上 / ↑ PageUp Home / 触屏上划）才置 false；
   *   · 他自己滚回底部（scroll 后 d <= 8 且这一发不是往上走）就恢复 true。
   * 内容长高、收缩 clamp、我们自己写 scrollTop —— 一律不动这笔账。
   */
  const followRef = useRef(true);
  const writeTop = (v) => {
    const el = listRef.current || document.getElementById('log');
    if (!el) return;
    const want = Number(v);
    if (!Number.isFinite(want)) return;
    selfWriteRef.current = want;
    try { el.scrollTop = want; } catch (e) {}
  };

  /* #log 是页面里现成的那个容器（React 只接管它的内容） */
  if (!listRef.current) listRef.current = document.getElementById('log');
  /* 只在「位置归主人」的时候读 —— 跟随最新时根本用不上这笔账，
   * 少一次强制布局（流式吐字每帧都在 render）。 */
  if (userScrolledRef.current && listRef.current) {
    const t = listRef.current.scrollTop;
    if (typeof t === 'number' && t >= 0) preSwapScrollTop.current = t;
  }

  /* 是不是贴着底：只认「用户真的往上滚了」 */
  useLayoutEffect(() => {
    const el = listRef.current || document.getElementById('log');
    if (!el) return;
    listRef.current = el;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 8;
    const dist = () => el.scrollHeight - el.scrollTop - el.clientHeight;
    lastHeightRef.current = el.scrollHeight;
    const onScroll = () => {
      const h = el.scrollHeight;
      const d = dist();
      const st0 = el.scrollTop;
      /**
       * 【2026-11-12 加·先认出「这一发是我自己写出来的」】
       *
       * pin / 滚动 effect / 换屏复位都会写 `scrollTop`，浏览器随后同样发一条 scroll 事件。
       * 那条事件以前会被当成「主人往上滚了」——判据是 `st < lastScrollTopRef`（见下面 wentUp）：
       *   · 换屏时我们写 `scrollTop = scrollHeight`，但 `lastScrollTopRef` 还停在上一个会话的
       *     小值上 → 这一发被误判成「他往上滚」；
       *   · 长屏换短屏时浏览器把 scrollTop 夹小（shrank 分支不记账），
       *     `lastScrollTopRef` 留在旧的大值 → 紧接着我们自己的 `scrollTop = scrollHeight`
       *     那一发又被判成「往上滚」→ `userScrolledRef=true / atBottomRef=false` → 从此不跟随
       *     （探针实测：收尾后停在离底 87px，最新一条压在视口下面，得手动滚一下才恢复）。
       *
       * 所以每次程序性写入都把「我写的那个值」记下来（`selfWriteRef`），
       * 对应的那发 scroll 只同步账本、不改「他在翻历史」的意图。
       */
      if (selfWriteRef.current > 0 && Math.abs(st0 - selfWriteRef.current) <= 1) {
        selfWriteRef.current = 0;
        lastHeightRef.current = h;
        lastDistRef.current = d;
        lastScrollTopRef.current = st0;
        atBottomRef.current = d <= 8;
        try { window.paintToBottom && window.paintToBottom(); } catch (e) {}
        return;
      }
      /* 【2026-11-11 修·收缩引起的滚动不算数】两发 scroll 之间高度变矮了
       * （折叠收起、流式重画换了个更矮的节点），浏览器会把 scrollTop 夹小
       * 并发出 scroll 事件 —— 这一发不是主人滚的。此刻 d 可能短暂变得很小，
       * 照常记账的后果：atBottomRef 被写成 true → 下一次 pin/effect 就贴底；
       * userScrolledRef 被清 → 「他在翻历史」的账被偷。所以高度变矮期间
       * 一律不记账，主人的状态一个字都不动。 */
      const shrank = h < lastHeightRef.current;
      lastHeightRef.current = h;
      if (shrank) {
        /* 【2026-11-12 补】但锚点必须跟着夹小后的位置走 —— 否则下一发「我自己写的」
         * scroll 会拿夹之前的旧大值去比，被判成「他往上滚了」（就是上面那段说的 87px）。 */
        lastScrollTopRef.current = st0;
        lastDistRef.current = d;
      }
      if (!shrank) {
        /**
         * 【2026-11-11 再修·「8px 以内的上滚仍然被拽回」的真正根因】
         *
         * 上一版把阈值 24 → 8，只解决了「滚 20px 被弹回」。
         * 可 8px 以内的上滚还是同一个病，而且**光改 wheel handler 治不好**：
         * onWheel 确实把 atBottomRef 置成了 false，但浏览器紧接着为这一发滚轮
         * 发出的 **scroll 事件**又跑回这里，用 `d <= 8` 把它写回 true。
         * 于是 pin / 滚动 effect 一看「在底部」，立刻把屏幕拽回最新 ——
         * 主人手指还在往上滚，每一格都被拽一次，看着就是「不断抖动」。
         *
         * 探针逐帧抓到的正是这一刻（_t_scroll_jitter.mjs 场景 A2）：
         *   滚轮上移 5px → 5ms 后有一笔 scrollTop 写回 scrollHeight。
         *
         * 所以判据不能只看「离底多远」，必须看 **scrollTop 往哪边动**：
         *   · scrollTop 变小 = 视口在往更早的内容走 = 他不想贴底，不管只走了 1px；
         *   · d 变大还有另一种来源（内容长高，scrollTop 一点没动），那种绝不能误判。
         */
        const st = el.scrollTop;
        const wentUp = st < lastScrollTopRef.current - 0.5;
        atBottomRef.current = wentUp ? false : (d <= 8);
        /* 往上走这一下本身就是「他自己动的手」，记账（收缩 clamp 不会走到这里）。
         * 【2026-11-12 试过又撤】这里**不能**顺手把 followRef 置 false：
         * 流式重排时上面节点的临时换装会让 scrollTop 假性下滑，一发噪音
         * 就把跟随关死，收尾后停在离底 119px（check-msg-order 实锤）。
         * 「停跟随」只归滚轮/键盘/触屏那三个明确的用户动作管；
         * 拖滚动条那条漏网路径先记账不关跟随 —— 两害相权取其轻。 */
        if (wentUp) userScrolledRef.current = true;
        /* 滚回底部就复位「在翻历史」——但只认「连续两次都贴底」：
         * 单独一发 d 很小的 scroll 可能是收缩夹出来的，不许凭它清账。
         * 刚往上走过（wentUp）更不能清：那一发 d 天然就小。 */
        const prevDist = lastDistRef.current;
        lastDistRef.current = d;
        if (!wentUp && d <= 8) followRef.current = true;
        if (!wentUp && d <= 8 && prevDist <= 8) userScrolledRef.current = false;
        lastScrollTopRef.current = st;
      }
      /* 【2026-11-11 修·跳底按钮】滚动位置变化要驱动右下角按钮的显隐/未读清零。
       * 原来只有 noteNewContent/bumpUnseen/jumpToBottom 三个调用点，没有 scroll 监听 ——
       * 人滚回底部后按钮和角标还挂着，且往上滚远时按钮从不出现。 */
      try { window.paintToBottom && window.paintToBottom(); } catch (e) {}
    };
    /* 只有这几种「他自己动手」的动作才把人标记成「在翻历史」 */
    const onUserIntent = () => { userScrolledRef.current = true; selfWriteRef.current = 0; };
    /* 触屏上划：先停跟随；滚回底部 onScroll 会恢复 */
    const onTouchMove = () => { userScrolledRef.current = true; selfWriteRef.current = 0; followRef.current = false; };
    /**
     * 【2026-11-11 修·主人报「小幅往上滚会不断抖动、把我拉回最新消息」】
     *
     * 上一版把阈值从 24px 收到 8px，解决了「滚 20px 就被弹回」；
     * 但**8px 以内的上滚**还有同一个病：那一发 scroll 里 d 仍 <= 8，
     * atBottomRef 被写成 true → 下面的 pin（内容一变就贴底）立刻执行 →
     * 屏幕弹回底部；弹回底部又发一发 scroll（d=0）→ 更容易判成贴底。
     * 主人看到的就是「抖动 + 被拽回最新」。
     *
     * 判据本来就不该只看距离：**用户往上滚**这件事本身就是「他不想贴底」的最强信号，
     * 不管只滚了 1px 还是 20px。所以滚轮/键盘方向键往上 → 当场取消「在底部」，
     * 不等那一发 scroll 的 d 值。滚回底部时 onScroll 会再把 atBottom 置回 true
     * （连续两次贴底还会清掉「在翻历史」的账），跟随自然恢复。
     */
    /**
     * 【2026-11-11 加·柜子/思考框内部滚动，不许算成「他去翻聊天记录」】
     *
     * wheel 事件是从子节点冒泡上来的：#log 里既有柜子内容区（.hubBody，340px 内部滚），
     * 也有思考框（.thinkBody，320px 内部滚），还有工具结果（pre）。
     * 人只是在柜子里往上滚看卡，事件一样会到 #log —— 以前就直接把聊天区标成
     * 「他在翻历史」，于是聊天区不再跟随最新消息（看着像「滚了柜子聊天就不动了」）。
     * 现在：事件目标落在「内部真能滚的那个盒子」里就整条忽略，交给它自己滚
     * （那两个盒子都上了 overscroll-behavior: contain，滚到边也不会传给聊天区）。
     */
    const fromInnerScroller = (e) => {
      try {
        const t = e && e.target;
        if (!t || t === el || !el.contains(t)) return false;
        const box = t.closest && t.closest('.hubBody, .thinkBody, details.tool > pre');
        if (!box) return false;
        /**
         * 【2026-11-22 修·主人报「鼠标停在柜子标题上小幅滚轮滚不动上下文」】
         *
         * 主人自己找出了根因：「哪怕没展开柜子，鼠标停在标题上滚动时，
         * 柜子里面的内容也会上下滚动，这就是上下文滚不动的原因」——完全正确。
         *
         * 一个收起的 <details> 里，内容虽然不显示，但只要它的 scrollHeight 大于
         * clientHeight，浏览器仍然会把它当成滚动链上的一站：wheel 落到柜门上
         * 先滚它，外层 #log 一格都动不了。
         *
         * 所以第一道：**盒子所在的那个 details 是关着的，就完全不管它**。
         * 柜门上的滚轮应该百分之百交给外层聊天区。
         */
        const hostDetails = box.closest && box.closest('details');
        if (hostDetails && !hostDetails.open) return false;
        if (box.scrollHeight <= box.clientHeight + 1) return false;

        /**
         * 【2026-11-17 主人问·A 框滚到极限为什么不带动上下文】
         *
         * 原来这里一律 return true（凡落在内部滚动盒里就整条忽略），
         * 于是 A 框（.hubBody）滚到头之后事件被吞掉，上下文一动不动 ——
         * 主人只能把鼠标挪出柜子再滚，手感是断的。
         *
         * 现在分两种：
         *   · B 框（thinkBody / pre，在柜子里面）→ 仍然整条忽略。
         *     B 到头浏览器原生会把滚动交给 A（CSS 那边已放行），
         *     链是平滑的，不需要我们插手，也绝不能插手（手动喂 scrollTop 会一卡一卡）。
         *   · A 框（.hubBody，柜子自己的内容区）→ 看它**是不是已经到头**：
         *     还在中途 → 忽略，让它自己滚；
         *     到头了、滚轮还在往那个方向推 → 返回 false，这一发交给上下文。
         */
        if (box.classList.contains('hubBody')) {
          const dir = Number(e && e.deltaY) || 0;
          if (dir === 0) return true;
          /* 【2026-11-17 修·「能往上带不能往下带」的真因】
           *
           * 原来这里用的是 `scrollTop <= 0` 和 `scrollTop + clientHeight >= scrollHeight - 1`。
           * 后者看着有 1px 容差，可真正出问题的是**另一处**（installInnerToHubScrollChain）：
           * 那边判断「A 到头没有」用的是 `next === base` 的**精确相等**。
           *
           * 而滚动到底部时 scrollTop 永远达不到精确的 (scrollHeight - clientHeight)：
           * 浏览器会把它停在小数位上（实测 659.4 / 659.99 这种），
           * 于是一格一格滚下去都是「base=659.4 → next=660 → 不相等 → preventDefault 吃掉」，
           * pump 追到 659.4 后把 targetA 清空，下一格又从 659.4 算 —— **死循环**。
           * 顶部是 scrollTop=0，精确可达，所以往上滚一下就放行。
           * 这就是「能往上带、不能往下带」的全部原因。
           *
           * 这里统一改成 1px 容差（跟上面 installInner 里的 EPS 一个口径）。 */
          const atTop = box.scrollTop <= 1;
          const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
          /* 往上滚却已到顶 / 往下滚却已到底 → 到头了，放行给上下文 */
          if (dir < 0 && atTop) return false;
          if (dir > 0 && atBottom) return false;
          return true;
        }
        return true;
      } catch (err) { return false; }
    };
    const onWheel = (e) => {
      if (fromInnerScroller(e)) return;      // 内部滚自己的，别惊动聊天区
      selfWriteRef.current = 0;              // 他动手了：作废「我自己写的」那个标记
      userScrolledRef.current = true;
      /* deltaY < 0 = 往上（看更早的内容）。触控板惯性里也有 deltaY>0 的帧，别误伤 */
      if (e && Number(e.deltaY) < 0) { atBottomRef.current = false; followRef.current = false; }
    };
    const onKey = (e) => {
      if (fromInnerScroller(e)) return;
      selfWriteRef.current = 0;
      userScrolledRef.current = true;
      const k = e && e.key;
      if (k === 'ArrowUp' || k === 'PageUp' || k === 'Home') { atBottomRef.current = false; followRef.current = false; }
    };
        el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('pointerdown', onUserIntent, { passive: true });
    el.addEventListener('keydown', onKey);

    /**
     * 【贴底要跟着「内容后来才长高」走】
     *
     * 只靠 [条数, 末段字数] 那一发滚动 effect 是不够的：markdown 画完、
     * 图片加载完、字体换行都会在**渲染之后**把高度再撑开一截 ——
     * 那时候没人再看一眼，画面就停在离底几百像素的地方
     *（实测 F5 之后停在离底 251px，正是量出来的这个差）。
     *
     * 这里盯 #log 子树的任何变化（含文本变长），在下一帧补一次贴底。
     * 只在「本来就贴底」时补 —— 主人往上翻的时候一根手指都不许动。
     */
    let pending = false;
    const pin = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        /**
         * 【2026-11-12 修·收尾后停在离底 119px（最新一条压在视口下面）】
         *
         * 原来这里还要「他没自己滚过」那笔账 —— 可那个账很容易被误置成 true：
         * 内容「先刚好铺满视口、再长高」时，期间那几发 scroll（浏览器 clamp /
         * 我们自己的写入）里只要有一发被判成「他往上滚了」，pin 从此就再也不贴底。
         * 探针实测账本：atBottom=false / userScrolled=true / lastH=335（正好等于视口高）
         * / self=99（一次没落地的程序写入残留），内容长到 454 之后屏幕就停在顶部。
         *
         * 判据其实只需要一条：**此刻是不是贴着底**。
         *   · 真贴底 → 内容一变就跟着长（跟原来一样）；
         *   · 他往上翻了 → onScroll 距离一超过 8px 就把 atBottom 置 false，
         *     这里什么都不做，「别动人正在看的位置」这条规矩没变。
         */
        if (!followRef.current) return;
        try { writeTop(el.scrollHeight); } catch (e) {}
      });
    };
    let mo = null;
    try {
      mo = new MutationObserver(pin);
      mo.observe(el, { childList: true, subtree: true, characterData: true });
    } catch (e) { /* 观察不到就算了，上面那发 effect 还在 */ }
    /* 容器自己的高度也会变（「正在发送消息」那条小字出现/消失、附件条收起…），
     * 那一下不会触发 MutationObserver —— 单独盯它。 */
    let ro = null;
    try {
      ro = new ResizeObserver(pin);
      ro.observe(el);
    } catch (e) { /* 老浏览器没有就算了 */ }

    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('pointerdown', onUserIntent);
      el.removeEventListener('keydown', onKey);
      try { if (mo) mo.disconnect(); } catch (e) {}
      try { if (ro) ro.disconnect(); } catch (e) {}
    };
  }, []);

  /* 长会话才开「屏幕外不算」（content-visibility），短会话不动它 */
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    try { el.classList.toggle('long-list', merged.totalTurns > 150); } catch (e) {}
  }, [merged.totalTurns]);

  /**
   * 【2026-11-12 加·换屏必须把「滚动的账」清零（主人报的那一串切会话症状的根）】
   *
   * 这个组件是**单例**：切会话只换 store 里的数据，LogView 不重建 → 上面那些 ref
   * （atBottomRef / userScrolledRef / lastScrollTopRef / preSwapScrollTop /
   *   keepFromBottom）全都带着**上一个会话的状态**进到新会话：
   *
   *   · 在 A 翻到中间 → `userScrolledRef=true`、`atBottomRef=false`；
   *     切到 B 之后 `pin()` 一看「他自己滚过、而且不在底部」→ 一根手指都不动，
   *     滚动 effect 也走「还原位置」那一支，把视口摆到 `preSwapScrollTop`
   *     （A 的 scrollTop！）—— 于是 B 落在半路、再也不跟随最新消息。
   *     探针（scripts/_t_switch_probe.mjs 一）实测：切到 B 之后离底 **720px** 恒定不动，
   *     B 里来新内容也只是把 720 变成 792（内容长高，视口没动）。
   *   · `keepFromBottom` 还留着上一屏「再往前看」的中间值 → 补历史那个 effect
   *     会把新会话的视口按那个距离重新摆一次 —— 位置随机。
   *
   * 换屏的正确语义只有一条：**新会话从底部开始、跟着最新消息走**。
   * 所以这里把五笔账全部清零，并直接把视口摆到底。
   *
   * 放在滚动 effect 之前声明 = 同一次提交里先跑（useLayoutEffect 按声明顺序执行），
   * 后面的滚动 effect 就不会拿旧的锚点去还原位置了。
   */
  const sidRef = useRef(null);
  useLayoutEffect(() => {
    const el = listRef.current || document.getElementById('log');
    if (!el) return;
    listRef.current = el;
    const prev = sidRef.current;
    sidRef.current = snap.sid;
    /* 首帧（prev 还是 null）不用动：下面那个滚动 effect 本来就会贴底 */
    if (prev === null || prev === snap.sid) return;
    /* 切会话时上一屏正在拉的存档段不能窜到这一屏：清在途锁与视口还原账 */
    archPending.current = false;
    archKeepFromBottom.current = null;
    archSegRef.current = '';
    atBottomRef.current = true;
    followRef.current = true;
    userScrolledRef.current = false;
    lastDistRef.current = 0;
    preSwapScrollTop.current = 0;
    keepFromBottom.current = null;
    try { writeTop(el.scrollHeight); } catch (e) {}
    /* 自己这一发写入也会来一条 scroll 事件：把「上一次的位置/高度」记成写完之后的值，
     * 否则那一发会被当成「他往上滚了」（st 比旧值小）而把 atBottom 打回 false。 */
    lastHeightRef.current = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, [snap.sid]);

  const count = merged.items.length;

  /**
   * 滚动（规格 4.4）：只有这一处写 scrollTop。
   *
   * 不再有 stickBottom / hardScrollBottom / 锚点补偿 —— 那些都是为了对冲
   * 「先删后建造成的高度骤降」。现在节点按 key 复用，高度只会因为真的多了内容而变，
   * 贴底就跟着长，不贴底就一动不动。
   */
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (keepFromBottom.current != null) return;   // 补历史时由下面那个 effect 接管
    if (followRef.current) {
      writeTop(el.scrollHeight);
      return;
    }
    /* 【2026-11-11 修·重画把人甩到顶上】真在翻历史的人：整屏重画换 DOM 的瞬间
     * 浏览器把 scrollTop 夹成 0，画面就跳到最老的消息 —— 主人报的「发消息后
     * 弹到很久以前」正是这条。现在把他还回他刚才看的地方（往底部加新内容
     * 不挪旧内容的位置，所以按 scrollTop 还原是准的）。
     *
     * 【2026-11-11 再修】锚点用 preSwapScrollTop（render 阶段读的），不用
     * lastScrollTopRef（onScroll 记的，慢一帧）—— 见那个 ref 上面的长注释。 */
    try {
      const want = preSwapScrollTop.current;
      if (want > 0 && Math.abs(el.scrollTop - want) > 4) writeTop(want);
    } catch (e) {}
    /* 只更新「底下多了几条」那颗提醒：行数**变大**才算新东西。
     * （变小说明在补历史/收窗口 —— 不是新东西，不数。） */
    if (count > prevCountRef.current) {
      try { if (window.noteNewContent) window.noteNewContent(); } catch (e) {}
    }
    prevCountRef.current = count;
  }, [count]);

  /**
   * 【2026-12-25 改·「↑ 再往前看 100 轮（还有 N 轮没显示）」这颗按钮删掉，改成滚到顶自动补】
   *
   * 主人原话：「改成随滚轮滚动，自动加载，不要这个提示按钮了」。
   *
   * 旧按钮的两处毛病：① 顶上常年挂着一颗「还有 333 轮没显示」，像半成品；
   * ② 补历史必须精确点它，滚到顶再多滚一格什么都不发生，手感是断的。
   *
   * 现在只有一个入口：**主人滚到（或滚近）最顶就补下一段**，补完把视口还到
   * 「离底同样的距离」—— 他正看着的那条一个字都不挪，只是上面多了一截。
   * 一直往上滚就一直补，补到 `start === 0`（真到了最早那句）自然停。
   *
   * 三条安全线：
   *   · `OLDER_TRIGGER` 只认「离顶 240px 以内」，太早触发会在中途不停补，反而卡；
   *   · `olderPending` 防重入 —— 一次补历史要等 React 换完 DOM 才落地，
   *     期间滚轮还会再发几发 scroll，不防就是一次补十几段（真机能把主线程顶住）；
   *   · 视口起不来时（内容比视口还矮、scrollTop 恒为 0，用户没得滚）也补一次，
   *     否则短会话反而永远看不见前面的历史。
   */
  const OLDER_STEP = 100;
  const OLDER_TRIGGER = 240;
  /** 渲染期就把「当前窗口起点」记进 ref：滚动回调是 [] 依赖，拿不到最新的 merged.start */
  const startRef = useRef(0);
  startRef.current = merged.start;
  const olderPending = useRef(false);
  /* 【1.1.111·触顶解锁记账】archSegRef 在渲染期同步成 buildMerged 的 archSeg
   * （画面最顶那个 csum 的可解锁段号）；archPending 挡住解锁在途时反复触发。
   * 触顶先后：先补真历史窗口（start>0 走 setWindowStart）→ 窗口到 0 后再触发才解锁存档段。
   * 解锁只画不进上下文：unlockSegment 纯前端拉 turns，不改 session.messages。 */
  const archSegRef = useRef('');
  archSegRef.current = merged.archSeg || '';
  const archPending = useRef(false);
  /* 在途解锁的序号：超时保险定时器只许关「自己这一发」的锁（4 秒后到点时若已有
   * 第二发在途，旧定时器无条件清锁会放进来第二次拉——同段 store 有防重不丢数，
   * 但第二次拉的视口还原账会错位；序号对不上就什么都不动）。 */
  const archFlight = useRef(0);
  /** 解锁后视口还原：prepend 后内容只在顶部变高，按「离底距离」还原即可（与补历史同口径）。 */
  const archKeepFromBottom = useRef(null);

  useLayoutEffect(() => {
    const el = listRef.current || document.getElementById('log');
    if (!el) return;
    const tryLoad = () => {
      if (startRef.current <= 0) {
        /* 【1.1.111】真历史窗口已到顶：再滚一次解锁压缩存档里更早的一段（对标 WorkBuddy）。
         * 触发点不变（离顶 240px 内、且 start 已到 0 才进这里），所以正常往上翻不会误触。 */
        if (archPending.current) return;
        const _seg = archSegRef.current;
        if (!_seg) return;
        /* 本屏已解锁段（store 的 unlockedSegs）：这一段已在屏上就不再拉。
         * 多段压缩时 archSeg 恒为最顶 csum——拉完它，下一段自然接上（store 按解锁顺序拼接）。 */
        let _done = [];
        try { _done = unlockedSegs(snap.sid); } catch (e) {}
        if (_done.includes(_seg)) return;
        archPending.current = true;
        const _flight = ++archFlight.current;
        archKeepFromBottom.current = el.scrollHeight - el.scrollTop;
        setTimeout(() => { if (archFlight.current === _flight) archPending.current = false; }, 4000);   /* 保险：拉不到也放行重试 */
        unlockSegment(snap.sid, _seg).then((r) => {
          archPending.current = false;
          if (!r || !r.ok) {
            /* 拉失败：完全不动屏（解锁状态不改 successful 账），但把还原账清掉免得下一次补历史被误还原 */
            archKeepFromBottom.current = null;
            return;
          }
          /* 成功后 buildMerged 会 prepend（archTurns 依赖已补），视口还原交给下面那个 effect */
        }).catch(() => { archPending.current = false; archKeepFromBottom.current = null; });
        return;
      }
      if (olderPending.current) return;
      olderPending.current = true;
      /* 先记「离底多远」，换完 DOM 由下面那个 effect 按这个数还原 —— 一像素都不跳 */
      keepFromBottom.current = el.scrollHeight - el.scrollTop;
      /* 【保险】万一 start 没变（比如刚好同一批被别处改回原值），下面那个 effect 不会跑，
       * 锁就永远开着、以后再也补不了。给一个兜底解锁，超时后放行。 */
      setTimeout(() => { olderPending.current = false; }, 1500);
      setWindowStart(snap.sid, Math.max(0, startRef.current - OLDER_STEP));
    };
    const onScrollNearTop = () => {
      if (el.scrollTop > OLDER_TRIGGER) return;
      tryLoad();
    };
    el.addEventListener('scroll', onScrollNearTop, { passive: true });
    /* 【兜底】整个窗口比视口还矮 → 滚不动 → scroll 永远不会来，但上面明明还有历史 */
    if (el.scrollTop <= 0 && el.scrollHeight <= el.clientHeight + 8) tryLoad();
    return () => el.removeEventListener('scroll', onScrollNearTop);
  }, [snap.sid, merged.start]);

  /* 补完把视口还到「离底同样的距离」，一像素都不跳；顺手解掉重入锁 */
  useLayoutEffect(() => {
    olderPending.current = false;
    const el = listRef.current;
    if (!el || keepFromBottom.current == null) return;
    writeTop(el.scrollHeight - keepFromBottom.current);
    keepFromBottom.current = null;
  }, [merged.start]);

  /* 【1.1.111·解锁后还原视口】archTurns 变了（新一段 prepend 上屏）就按「离底同样的距离」
   * 还回去，他正看着的那条不动，只是上面多了一截。 */
  useLayoutEffect(() => {
    archPending.current = false;
    const el = listRef.current;
    if (!el || archKeepFromBottom.current == null) return;
    writeTop(el.scrollHeight - archKeepFromBottom.current);
    archKeepFromBottom.current = null;
  }, [snap.archTurns]);

  const lastItem = merged.items.length ? merged.items[merged.items.length - 1] : null;

  return (
    <>
      {rows.map((r) => (
        /**
         * 【2026-11-12 加·行 key 带上会话身份】
         *
         * item key 只有轮次绝对下标（`t-81-tl0` / `hub-t-81-tl0`），两个会话的
         * 同号轮次完全一样。React 按 key 复用组件实例，于是切会话时**这一行不会重建**：
         * 它的 `useState`（useOpen 的展开态、WorkerCard 的展开…）原样留着，
         * `useOpen` 的初值也不会重新从 openMap 读 —— 主人看到的就是
         * 「B 里第 81 轮的柜子自己开着」（探针三 复现）。
         *
         * 加上 sid 前缀之后，换屏时每一行都是新实例：展开态从 openMap 重新读
         * （那边已经按会话分账），别的一并归零。sid 不换时 key 不变，不影响重渲染复用。
         */
        <RowBoundary key={snap.sid + '\u0000' + r.key}>{renderRow(r, merged.running, lastItem, snap.sid)}</RowBoundary>
      ))}
      {/* 【团队模式】顶部轻提示 + 流外的 running 卡（按 wid 与流内去重） */}
      <TeamBar sid={snap.sid} items={merged.items} />
    </>
  );
}

/**
 * 一行 → 一个组件。
 *
 * 【抽出来的理由】每一行都套一层 RowBoundary（见那个文件顶上的说明）——
 * 换 React 之后，「一条坏数据毁掉整屏」这件事必须堵掉。
 */
function renderRow(r, running, lastItem, sid) {
  {
        /* 【2026-11-28 加·按天分隔】纯展示行，不可点、不进 keyed 状态。
           样式走主题变量（.daySep 见 index.html），暗底亮字/亮底暗字都跟着主题走。 */
        if (r.type === 'day') return <div className="daySep" role="separator">{r.label}</div>;
        /* 【1.1.128】连续图片并排一行（横排到没位置自动换行） */
        if (r.type === 'imgs') return <div className="imgFlow">{r.items.map((it) => <FileCard key={it.key} it={it} />)}</div>;
        if (r.type === 'group') return <ToolGroup items={r.items} />;
        const it = r.it;
        if (it.kind === 'user') return <UserBubble it={it} />;
        /* 'say' 是服务端 items 里的「别人说的话」，'mate' 是历史里 role:user 带 who 的老数据，
         * 两种都画成同一个气泡（MateBubble）—— 少了这一支，小鲸说的话会整段消失。 */
        if (it.kind === 'say' || it.kind === 'mate') return <MateBubble it={it} ask={r.ask} />;
        if (it.kind === 'assistant') {
          /* 光标只亮在「这一轮最后那段、而且是直播那份」上 */
          const streaming = Boolean(running && it.isLive && lastItem && lastItem.key === it.key);
          return <AssistantBubble it={it} ask={r.ask} streaming={streaming} modelBadge={r.modelBadge} />;
        }
        if (it.kind === 'think') return <ThinkBlock it={it} />;
        /* 【团队模式】跑着的卡带上「停掉」；历史收尾卡没有这个按钮 */
        if (it.kind === 'worker') {
          /**
           * 【2026-11-15 修·在跑的子Agent 卡不许再画在聊天流里（主人报「被顶到上面去了」）】
           *
           * 主人截图：两张「#23 干活中… / #24 干活中…」夹在消息流中间，被新消息一路顶上去，
           * 而底下那颗【⚑ N 个在后台干活…】孤零零钉在最下面 —— 而且点了没反应。
           *
           * 病根是**同一个东西被画在两个地方**：
           *   · 流里这一支（这里）把「在跑」的卡也画进正文流，新消息一来它就往上走；
           *   · TeamBar 那边用 inFlowRunning 把「流里已有的」去重掉，于是一个都不剩，
           *     收起开关收的是空集合 —— 点了当然没反应。
           *
           * 现在分工说死：**在跑的**统一交给底部 TeamBar（贴底、可收起），
           * 这里只画**已经结束**的历史卡（回来了 / 没干成 / 停了 / 中断了）。
           * 这样既不重复，也不会被顶走。
           */
          if (it.status === 'run') return null;
          return (
            <WorkerCard
              it={it}
              onStop={sid && it.status === 'run' ? (wid) => { teamStopWorker(sid, wid); } : undefined}
            />
          );
        }
        if (it.kind === 'note') return <SysNote it={it} sid={sid} />;
        /* 【1.1.92 加】压缩摘要条：画面保留、上下文已换成摘要（Codex 口径） */
        if (it.kind === 'csum') return <CsumBar it={it} sid={sid} />;
        /* 她发的文件（A2 收编后）：独立一行，跟工具卡一个节奏 */
        if (it.kind === 'file') return <FileCard it={it} />;
        return null;
  }
}

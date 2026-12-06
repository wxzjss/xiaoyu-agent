import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOpen, closeOpenKeys } from './useOpen.js';
/* 【2026-11-25】柜子要在「新一轮的卡进来」时划掉旧的开合账 —— 见 ToolGroup 里那段注释 */
import { openMap } from './store.js';
import { useSharedTick } from './sharedTick.js';
import { GrayPeek } from './GrayText.jsx';
import { formatArgs, fmtDur, niceTool, tidyToolText, toolTarget } from './bridge.js';
/* 【2026-11-28】柜门右上那句「N 个完成 · N 个失败」的算法单独一个纯函数文件 */
import { hubSubTxt } from './hubSub.js';
import ThinkBlock from './ThinkBlock.jsx';

/**
 * 【2026-11-23 改·主人：柜子里的【完成】要带上耗时】
 *
 * 原话：「给柜子里的工具调用显示的【完成】改为【完成 · x分x秒】这种形式」。
 *
 * 耗时从哪来（两条路都要有，否则刷新一次就没了）：
 *   · 直播：tool_end 事件带 ms（agent 算好的）→ server 存进清单 → items.js 透传
 *   · 历史：agent 把毫秒写进那条 role:'tool' 消息的 _durMs → 跟着会话落盘 →
 *           server 的 toolListOf 读出来挂到 turn.tools[].ms
 * ms 为 0（老会话、被打断的那条）就只写「完成」，不画「· 0秒」。
 */
function statusText(s, ms) {
  const dur = fmtDur(Number(ms) || 0);
  const tail = dur ? ' · ' + dur : '';
  if (s === 'ok') return '完成' + tail;
  if (s === 'err') return '失败' + tail;
  /* 【2026-11-14】历史里被掐断的命令：不再谎报「运行中…」 */
  if (s === 'stopped') return '中断';
  return '运行中…';
}

function statusClass(s) {
  if (s === 'ok') return 'status ok';
  if (s === 'err') return 'status err';
  if (s === 'stopped') return 'status stopped';
  return 'status warn';
}

/**
 * 【2026-11-11 加·主人报「跑工具时屏幕上没动静，不知道她在不在干活」】
 *
 * 跑着的工具卡上要有一个**活的**状态：旋转小标记 + 已耗时秒数。
 * 数据从哪来：agent 发 tool_start 时带 ts（开跑时刻），server 存进 live 清单
 * 的 startedAt，items.js 原样透传到这张卡上 —— 卡自己拿 Date.now() 一减就是秒数。
 *
 * 为什么不用 CSS 动画：旋转标记只是一个字符轮换（盲文点阵 ⠋⠙⠹…），跟着
 * 500ms 的计时器一起换，一行 JS 就够，不用去动 index.html 的样式区。
 * 计时器只在「跑着」的卡上挂 —— 完成的卡一个定时器都不占。
 */
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function useRunTicker(active) {
  /* 【2026-11-24 主人报「多会话多子Agent一起跑就一卡一卡」】
     原来每张跑着的工具卡自己起一个 500ms 的 setInterval，卡片一多就是几十个
     独立 timer，各拍各的 setState。改成全页共用一条节拍（sharedTick.js）。 */
  return useSharedTick(active);
}

/** 已耗时秒数文案：startedAt 没有就退回原来的静态「运行中…」 */
function runStatus(startedAt, spinChar) {
  const s0 = Number(startedAt) || 0;
  if (!s0) return '运行中…';
  const sec = Math.max(1, Math.round((Date.now() - s0) / 1000));
  return spinChar + ' 正在跑 · ' + sec + 's';
}

/**
 * 一张工具抽屉（`details.tool`）：一行「工具名 · 状态」，点开才看参数和结果。
 */
export function ToolCard({ it }) {
  const [open, onToggle] = useOpen(it.key, false);
  const name = useMemo(() => niceTool(it.name, it.args) || '工具', [it.name, it.args]);
  /* 【2026-11-24】右侧那截「目标」灰字：跟标题说同一句话就别重复画
   * （模型的 description 已经当了标题，再把 command/path 摆旁边就是同一句说两遍）；
   * 历史会话里 args 是 JSON 串的情况由 toolTarget 自己解析/吞掉。 */
  const peek = useMemo(() => {
    const t = toolTarget(it.name, it.args);
    if (!t) return '';
    return (t === name || name.includes(t)) ? '' : t;
  }, [it.name, it.args, name]);
  const body = useMemo(() => {
    const args = formatArgs(it.args);
    let s = args ? '参数：' + tidyToolText(args) : '（无参数）';
    if (it.output) s += '\n--- output ---\n' + tidyToolText(it.output);
    return s;
  }, [it.args, it.output]);
  const running = String(it.status || 'run') === 'run';
  const tick = useRunTicker(running && (Number(it.startedAt) || 0) > 0);

  const status = running
    ? runStatus(it.startedAt, SPIN[tick % SPIN.length])
    : statusText(it.status, it.ms);
  const cls = running ? statusClass('run') + ' live' : statusClass(it.status);

  return (
    <details className="tool" open={open} onToggle={onToggle} data-tool-id={it.id || undefined}>
      <summary>
        <span className="name">{name}</span>
        {/* 【2026-11-24 主人要求】一句话说清读了什么文件 / 改了什么文件 */}
        {running ? null : (peek ? <GrayPeek className="toolpeek" text={peek} /> : null)}
        <span className={cls}>{status}</span>
      </summary>
      <pre>{body}</pre>
    </details>
  );
}

/**
 * 柜子（`details.toolhub`）：把「同一段活里的几次工具调用」收成一行柜门。
 *
 * 只有一张卡时不套柜门（单抽屉直挂 #log，CSS 那边有对应的写法）——
 * 跟原来 paintTools 的口径一致。
 *
 * 柜门那一行（`.hubname` / `.status` / `.hubpeek`）由 React 按数据算，
 * 不再靠 hubRefreshTitle 去扫 DOM —— 灰色摘要因此不会再因为「每秒重算一次」
 * 而把整行推来推去。
 *
 * 【2026-11-11 改·主人问「柜子为什么夹在思考链中间 / 思考链不该在柜子里吗」】
 *
 * 现在柜子里除了工具卡，还可能装着**思考块**（分组逻辑在 LogView 的 toRows）：
 * 一段活的事件顺序本来就是「想一下 → 调工具 → 再想一下 → 再调」，把思考留在柜子外面，
 * 柜子就会被思考块切成一截一截、夹在思考链中间。收进柜子之后：
 *   · 屏幕上的节奏回到「主人的话 → 一个柜子 → 她的回答」；
 *   · 思考默认收着（跟原来一样），要看点开柜子再点开那一条。
 * 三种形态：
 *   全是思考（一个工具都没有）→ 直接画思考块，不套柜门（柜子里只有内心戏没意义）
 *   只有一个工具、且没思考     → 直挂单卡（老规矩，不套柜门）
 *   其余                       → 柜门 + 里面（思考块 / 工具卡按原顺序）
 *
 * 【2026-11-11 修·hooks 必须挂在分派之前（真机踩过的坑）】
 *
 * 三种形态是在**函数体里 return** 的，可这段组件的 hooks（useOpen / useRunTicker /
 * useMemo）原来写在第一个 return 后面。直播时一段活的事件是一条一条到的：
 *   第 1 帧 items = [think]      → 走「全是思考」那条 return，**一个 hook 都没挂**
 *   第 2 帧 items = [think,tool] → 同一行、同一个 key、同一个组件实例
 *                                → 这次挂了 4 个 hook → React 抛
 *                                  「Rendered more hooks than during the
 *                                   previous render.」
 * 后果不是掉一张卡，而是这一整行被 RowBoundary 换成「⚠ 这一条渲染出错了」——
 * 思考刚到、工具刚开跑的那一瞬间，柜子就变成一行报错。
 * 所以：**hooks 全部无条件挂在函数最上面**，形态分派一律放在 hooks 之后。
 */
export function ToolGroup({ items }) {
  const list = Array.isArray(items) ? items : [];
  const tools = list.filter((t) => t && t.kind === 'tool');
  const thinks = list.filter((t) => t && t.kind === 'think');

  /* 【2026-11-25 改·主人连问两次「为什么柜子都展开了」→ 全部默认收起】
   *
   * 走过的弯路（留个记号，别再绕回去）：
   *   · 第一版默认 `false`（收起）：一段活干完只剩「调了 N 次工具」，主人以为内容被折叠丢了；
   *   · 第二版写死 `true`（展开）：连翻回去的历史轮次也全摊开，满屏工具卡（「所有柜子都展开了」）；
   *   · 第三版按 `isLive` 分：直播展开、历史收起 —— 可**新消息的柜子正是直播那类**，
   *     主人发完消息看到的还是开着的，等于没解决（「发的新消息柜子还是默认开着的」）。
   *
   * 结论：主人要的是**一眼看全屏的节奏**，不是「每个柜子都摊开给你看细节」。
   * 所以默认一律收起 —— 柜门那一行已经写明「干了什么 · 花了多久」，
   * 想看细节点一下即可。
   *
   * 【还有个坑：光改默认值不够】
   *
   * live 柜子的 key 是 `hub-l-<轮内下标>`（items.js 的 liveToItems 每轮从 l-0 重数），
   * 而 openMap 里的展开态是**按会话永久存、从不清理**的（store.js）。
   * 于是上一轮主人点开过柜子 → 记下 `sid|hub-l-0 = true`
   * → 下一轮新柜子恰好还叫 hub-l-0 → useOpen 一读初值就拿到 true
   * → **新柜子一出生就是开着的**，改默认值完全没用（旧账在顶它）。
   *
   * 所以这里多一句：这个柜子是直播的、而且里面的卡换了（新一轮），
   * 就把它自己的旧账划掉，让默认值说了算。
   */
  const _hubKey = 'hub-' + (list[0] ? list[0].key : 'x');
  const _hubLive = list.some((it) => it && it.isLive);
  const _liveSig = _hubLive ? list.map((it) => String((it && it.key) || '')).join('|') : '';
  const _sigRef = useRef('');
  useEffect(() => {
    /* 只在「直播柜子的内容换了」时清一次：new 一轮的卡进来 → 上一轮记的开合不算数。 */
    if (!_hubLive) { _sigRef.current = ''; return; }
    if (_sigRef.current && _sigRef.current !== _liveSig) {
      try { openMap.delete(_hubKey); } catch {}
    }
    _sigRef.current = _liveSig;
  }, [_hubLive, _liveSig, _hubKey]);
  const [open, onToggle] = useOpen(_hubKey, false);
  /* 柜门上也要走秒：有跑着的卡就挂计时器（hooks 规矩：无条件挂，内部自己判） */
  const _running0 = tools.find((t) => t.status === 'run' && (Number(t.startedAt) || 0) > 0) || null;
  const tick = useRunTicker(Boolean(_running0));

  const stat = useMemo(() => {
    const n = tools.length;
    /**
     * 【2026-11-12 修·主人问「她说在跑检查，柜门为什么显示【正在看文件】」】
     *
     * 原来取的是 `tools.find(t => t.status === 'run')` —— **列表里第一个**还在跑的。
     * 可一张卡要是没收到结束事件（进程重启 / 事件丢了 / 那个工具真的卡住），
     * 它会一直挂着「运行中」，于是柜门标题永远被那张**老卡**占着：
     * 她明明在跑检查（run_command），门上却一直写「正在看文件 · 198s…」。
     * 实测截图就是这样：柜门「正在看文件 · 198s」，里面第一张「看文件 完成」、
     * 第二张「看文件 正在跑 · 198s」，而真正在干的活儿在更下面。
     *
     * 改法：标题跟**最新**那个在跑的工具走（人想知道的是「她现在这一秒在干什么」）；
     * 同时在跑的超过一个，就直说「正在跑 N 个工具…」—— 别拿某一个冒充全部。
     */
    const runList = tools.filter((t) => t.status === 'run');
    const running = runList.length ? runList[runList.length - 1] : null;
    let name = '调了 ' + n + ' 次工具';
    /* 【2026-11-25】只有 1 个工具却还成了柜子，是因为里面还夹着思考块；
     * 柜门不写清楚就只剩「调了 1 次工具」，看着像被折叠丢了东西。这里补上。 */
    if (thinks.length) name += ' · ' + thinks.length + ' 段思考';
    if (running) {
      name = runList.length > 1
        ? '正在跑 ' + runList.length + ' 个工具…'
        : '正在' + (niceTool(running.name, running.args) || '干活') + '…';
    }
    /* 【2026-11-12 主人】柜门上不要金色「N 个失败」（没失败时太吵，看着像出错）；
     * 改成：跑着就亮「运行中…」，柜门标题也带一份。 */
    /* 【2026-11-12 主人】柜门右侧那颗状态原本写「运行中…」——**不该有省略号**：
     * 它就是一句状态词（柜子里那张卡写的是「正在跑」，也不带省略号），
     * 带上「…」看着像「还有下文」，跟秒数后面的「…」撞一起就是两个半截句。
     * 秒数的省略号也一起去掉（见下面 hubSecs）。 */
    const statusCls = 'status ' + (running ? 'run live' : 'ok');
    const statusTxt = running ? '运行中' : '';
    /* 【2026-11-28 加·柜门右上补「完成数」】
     * 柜门左边写「调了 N 次工具」，只说了多少次，没说多少次成了。
     * 一段活干完（柜子收起），主人看到的是「调了 7 次工具」——这 7 次里
     * 有没有失败的、失败几个，柜门上一个字都没有，得点开一张张看。
     * 现在补成「3 个完成 · 1 个失败」（都成了就只写完成数）。
     * 算法在 hub.js 的 hubSubTxt 里（唯一一份，门禁能直接跑它验行为）：
     * 只数跑完的、「N 个在跑」一个字不写（左边 name 和右边 statusTxt 已经说了
     * 两遍，再说第三遍是浪费那行）、有失败才写失败数。 */
    const subTxt = hubSubTxt(tools);
    return { name, statusCls, statusTxt, running, thinkCount: thinks.length, subTxt };
  }, [list]);

  /* 跑着的卡带 startedAt 时，柜门名后面跟着已耗时秒数（没有就维持原样） */
  /**
   * 【2026-11-12 主人】柜门标题在「跑着」的时候整段也改成金色 ——
   * 以前只有右边那颗「运行中」是金色（#f0b954），左边「⠙ 正在跑命令 · 12s…」
   * 还是主题色，一眼看过去像两套东西。现在：转圈点、标题、秒数一并金色，
   * 跟「运行中」同一个色号，整条柜门「亮起来」才像一个状态。
   *
   * 拆成三段渲染（不再拼成一个字符串）：转圈点 / 标题 / 秒数，
   * 这样样式能分开给（秒数压一点透明度，别跟标题抢），也方便以后单独调。
   */
  const _startedAt = stat.running ? (Number(stat.running.startedAt) || 0) : 0;
  const spinOn = !!stat.running && _startedAt > 0;
  const doorTitle = spinOn ? stat.name.replace(/…$/, '') : stat.name;
  const doorSecs = spinOn ? Math.max(1, Math.round((Date.now() - _startedAt) / 1000)) : 0;

  /**
   * 【2026-11-11 加·柜子展开后要跟着新工具走】
   *
   * 主人：「展开柜子并滚轮到最底部后，新出来的工具调用消息也应该能自动滚动到最底部」。
   *
   * 柜子内容区（.hubBody）是限高 + 内部滚动的（340px），新卡片是**追加在末尾**的；
   * 没有这段逻辑的话，人明明停在柜底，新卡却在他看不见的下方悄悄长出来 ——
   * 跟聊天区「贴着底就跟着长」是同一个期望，只是坐标系换成了柜子内部。
   *
   * 判据故意跟聊天区一致：
   *   · followRef 默认 true（跟聊天区「没动过就跟随」同口径）；
   *   · 只有「他自己把柜子滚离底部」才停（离底 > 8px）；
   *   · 再滚回底部就恢复跟随；
   *   · 收起柜子时什么也不做（收起态内容不渲染，scrollTop 无意义）。
   */
  const bodyRef = useRef(null);
  const followRef = useRef(true);
  const onBodyScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 8;
  };
  /* 末尾那条的文字长度也当依赖 —— 工具输出是在同一条卡上变长的（条数不变） */
  const _lastOfList = list.length ? list[list.length - 1] : null;
  const tailSig = _lastOfList
    ? String(_lastOfList.output || '').length + String(_lastOfList.text || '').length
    : 0;
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || !open) return;
    if (!followRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [open, list.length, tailSig]);

  /* ── 形态分派（一律放在 hooks 之后，见函数头那段注释） ── */
  /* 只有思考、没有工具：不套柜门，直接把思考块摆出来。
   *
   * 【2026-11-28 这条还有用吗】有。toRows 现在遇到 think 就单独成行，
   * 所以正常路径下 ToolGroup 收不到「只有思考」的 items —— 但**直播的第一帧**
   * 仍然可能是 [think]（事件一条一条到），另外别的调用点（历史重放 / 团队卡）
   * 也可能只给一段思考。留着这条，等于留一道兜底：真收到也照画，不炸。 */
  if (!tools.length) {
    return <>{thinks.map((t) => <ThinkBlock key={t.key} it={t} />)}</>;
  }
  /* 【2026-11-27 主人改回·单卡恢复直挂裸卡】
   *
   * 11-28 为了配合「思考链出柜、柜子按思考链切分」这条口径，这里曾经改成
   * 「单卡也成柜」—— 因为切完之后 60.4% 的柜子只有 1 张卡，不套柜门就满屏裸卡。
   *
   * 主人现在把思考链收回柜子里了，切分不再发生，单卡套大壳就只剩坏处
   * （空荡荡一个柜门，点开只有一张卡）。所以恢复老规矩：
   * **单卡且柜里没有思考 → 直挂那张卡，不套柜门**。
   * 只要柜里有思考，就走下面那条路（思考得待在柜子里才看得见）。
   */
  if (tools.length === 1 && !thinks.length) return <ToolCard it={tools[0]} />;

  const last = tools[tools.length - 1];
  /* 【2026-11-15 主人钦点】柜门关上时，里面展开过的工具卡 / 思考链自动合上；
   * 下次再开柜子就是干净的一列，不会一开门全摊着。开柜子不动内层状态。 */
  const onHubToggle = (e) => {
    onToggle(e);
    const closing = !(e && e.currentTarget && e.currentTarget.open);
    if (closing) { try { closeOpenKeys(list.map((t) => t.key)); } catch (err) {} }
  };
  return (
    <details className="toolhub" open={open} onToggle={onHubToggle}>
      <summary>
        {/* 【2026-11-12 主人】柜门跟柜内工具卡标题**完全同款**：
              卡上是「名字(蓝) ⠿ 正在跑 · 1s(琥珀)」—— 状态是一个整串，
              没有单独的「运行中」词、没有分开的秒数、没有间隔点。
              柜门原来拆成 标题 · 运行中 · 1s 三段、金蓝混杂，跟卡里对不上。
              现在结构/颜色/字重全部照抄卡上那套。 */}
        <span className="hubname">{doorTitle}</span>
        {/* 【2026-11-26 修·灰字挪到状态下前面，跟工具行同一套顺序】
         *
         * 主人要的是「柜门灰字离蓝字的间隔 = 柜里工具行的那个间隔」。
         * 11-24 那次靠给 .toolpeek 补 margin-left:10px 把数字凑成 18px，
         * **但那是按「两段之间只有 1 个 gap」算的，前提不成立**：
         *   · 柜门  hubname ┊ hubStatus ┊ hubpeek  → 灰字前面隔了 **2 个 gap**（8×2）
         *     ＋ .hubpeek 自己的 margin-left:10px = 26px
         *   · 工具行 name ┊ toolpeek ┊ status      → 灰字前面只有 **1 个 gap**（8）
         *     ＋ .toolpeek 的 margin-left:10px = 18px
         * margin 补得再准，也补不平「中间多一个元素」。
         * 真病根是**两个 summary 的元素顺序不一样**（灰字在状态下后 vs 下前）。
         *
         * 既然柜里工具行一直是「名字 → 灰字 → 状态」（11-24 主人认可的样子），
         * 就把柜门也改成这个顺序 —— 这才是「跟柜里同一套」，也才对得上
         * 11-24 注释里那句「灰字跟着标题走」的本意。
         * 这样两边灰字前面都只剩 1 个 gap + 同样 10px margin，尺子终于是一把。
         *
         * 真机读数（check-toolpeek-gap）：改前 柜门 26px / 工具行 18px；
         * 改后两边都应是 18px。改完必须重跑那条门禁确认，别只凭 CSS 推。 */}
        <GrayPeek text={stat.running ? '' : niceTool(last.name, last.args)} />
        {spinOn
          ? <span className="hubStatus">{SPIN[tick % SPIN.length]} 正在跑 · {doorSecs}s</span>
          : (stat.statusTxt
            ? <span className={stat.statusCls}>{stat.statusTxt}</span>
            /* 【2026-11-28】柜子收起来之后右边本来什么也不写，
               正好放「N 个完成 · N 个失败」。跑着的时候不放 —— 那会儿
               右边已经被「⠋ 正在跑 · 12s」占着，再挤一句就是两个状态打架。
               **必须挂在 hubpeek 之后**：check-toolpeek-gap 量的是
               hubname → hubpeek 的间隔，中间插元素会把那把尺子弄歪。 */
            : (stat.subTxt ? <span className="hubSub">{stat.subTxt}</span> : null))}
      </summary>
      {/* 【2026-11-11 加·hubBody】柜子里可能塞很多东西（思考块 + 十几张工具卡），
          以前是「内容多长柜子就多高」，长活一张柜子能顶满几屏。
          现在套一层 .hubBody，CSS 给它封顶 + 内部滚动（跟思考链的框一个规矩）。 */}
      <div className="hubBody" ref={bodyRef} onScroll={onBodyScroll}>
        {list.map((t) => (
          t.kind === 'think'
            ? <ThinkBlock key={t.key} it={t} />
            : <ToolCard key={t.key} it={t} />
        ))}
      </div>
    </details>
  );
}

export default ToolCard;

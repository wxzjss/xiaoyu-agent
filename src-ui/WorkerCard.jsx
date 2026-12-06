import { useEffect, useMemo, useState } from 'react';
import { useOpen } from './useOpen.js';
import { useSharedTick } from './sharedTick.js';
import { fmtDur } from './bridge.js';

const PREFIX = { mail: '  ✉ ', start: '  ▶ ' };

/**
 * 【2026-11-26 加·主人报「子Agent 柜子里的工具调用显示不能展开」】
 *
 * 现场：点开子Agent 的卡（柜子），里面是一整段灰扑扑的流水 ——
 *   `跑命令 ✓ EXIT=1 …`
 * 点不动、展不开，想看它到底跑了哪条命令、输出了什么，一个字都没有。
 * （这里的「它」指那张卡本身，不是子Agent；子Agent 一律称「她」「姑娘」。）
 *
 * 病根在数据层，不是 CSS：
 *   · 服务端拼那行字时就把输出截到 110 字（subagent.mjs 的 onProgress）
 *   · 前端 WorkerCard 的 body 是**一个 `<pre>` 纯文本**（本文件第 99 行），
 *     从来没有抽屉这种东西
 * 所以光改前端没用 —— 完整参数和输出压根没被送出来。
 *
 * 修法（一条链）：
 *   subagent 的 onToolStep 带上 args / output / ok / ms
 *   → noteWorkerProgress 存进台账（各自有截断上限，别把名册撑爆）
 *   → __wPush 推 toolstep 事件 → server 的 appendLiveItem 落进 steps
 *   → 这里按「有没有 tool 字段」分两种画法：
 *       有  → 一行一个抽屉（工具名 · 完成/失败 · 耗时），点开看参数和完整输出
 *       没有 → 老数据，原样退回那一段 `<pre>` 流水，不报错也不留空壳
 */

/**
 * 【2026-11-11 团队模式改版】
 *   · 状态四档 + 一档：干活中…（黄）/ 回来了（绿）/ 没干成（红）/ 停了（灰）/
 *     中断了（灰，程序重启时它还在跑）
 *   · 折叠态右侧显示耗时（跑着时每秒重算，收尾定格）
 *   · 有 rounds/tools 就显示「N 轮/M 次工具」（判断「卡住还是真慢」）
 *   · 跑着时悬停出「✕ 停掉」（POST /api/team/stop，主人手动干预的唯一入口；
 *     补话不做界面入口 —— 主人直接跟小鱼说，她自己 tell_worker）
 *
 * 样式自带一份 <style>：.wcard 的底样式在 public/index.html（那是 ui-safety
 * 正在改的文件，别为两个状态类去碰它）；这里只补新类和按钮。
 */

/* 【2026-11-23】耗时文案搬到 bridge.js（fmtDur）跟工具卡共用一份口径，
 * 这里不再留副本 —— 两处各写一遍迟早会写成两种写法。 */

/** 结构化的一步（2026-11-26 之后才有）：带 tool 字段 */
function isToolStep(s) {
  return Boolean(s && typeof s === 'object' && s.tool);
}

/**
 * 一个抽屉：一行「工具名 · 完成 · 1.2秒」，点开看参数 + 完整输出。
 *
 * 用 useOpen 而不是 `<details>` 自己管开合 —— 跟主智能体的工具卡同一套：
 * 整块重挂载（切会话、刷新补历史）不会把主人正看着的那一格收起。
 * key 用 wid + 步序号，别用数组下标（历史会「再往前看」追加，下标会错位）。
 */
function StepCard({ s, idx, uid }) {
  const key = 'ws-' + uid + '-' + idx;
  const [open, onToggle] = useOpen(key, false);
  const name = String(s.title || s.tool || '工具');
  const ok = s.ok !== false;
  const dur = fmtDur(Number(s.ms) || 0);
  const status = (ok ? '完成' : '失败') + (dur ? ' · ' + dur : '');
  const body = useMemo(() => {
    let out = '';
    const args = String(s.args || '').trim();
    out += args ? '参数：' + args : '（无参数）';
    const o = String(s.output || '');
    if (o.trim()) out += '\n--- output ---\n' + o;
    return out;
  }, [s.args, s.output]);
  return (
    <details className="wstep" open={open} onToggle={onToggle}>
      <summary>
        <span className="wsname">{name}</span>
        <span className={ok ? 'wsstat ok' : 'wsstat err'}>{status}</span>
      </summary>
      <pre>{body}</pre>
    </details>
  );
}


export default function WorkerCard({ it, onStop }) {
  const [open, onToggle] = useOpen(it.key, false);
  /* 跑着的时候每秒跳一次，把「· 2分13秒」喂成活的 */
  /* 【2026-11-24】不再每卡一个 timer —— 改成订阅全页共用节拍（sharedTick.js）。 */
  const running = it.status === 'run';
  const sharedBeat = useSharedTick(running && !!it.startedAt);
  const [, tick] = useState(0);
  useEffect(() => {
    if (sharedBeat) tick((x) => x + 1);
  }, [sharedBeat]);

  const steps = Array.isArray(it.steps) ? it.steps : [];

  const st = useMemo(() => {
    if (it.status === 'ok') return { txt: '回来了', cls: 'status ok' };
    if (it.status === 'err') return { txt: '没干成', cls: 'status err' };
    if (it.status === 'stopped') return { txt: '停了', cls: 'status stopped' };
    if (it.status === 'interrupted') return { txt: '中断了（程序重启过）', cls: 'status stopped' };
    return { txt: '干活中…', cls: 'status run' };
  }, [it.status]);

  const body = useMemo(() => {
    const lines = steps.map((x) => (PREFIX[x && x.kind] || '  · ') + String((x && x.t) || ''));
    if (it.note) lines.push('  ⇢ ' + String(it.note).replace(/\n/g, ' '));
    return lines.join('\n');
  }, [steps, it.note]);

  /* 【2026-11-26】这里面已经有多少步是「能点开的」（2026-11-26 之后记的）。
   * 有就走抽屉画法；一个都没有 = 老数据，原样退回纯文本流水。 */
  const toolSteps = useMemo(() => steps.filter(isToolStep), [steps]);
  const useDrawers = toolSteps.length > 0;

  const dur = it.startedAt
    ? fmtDur((it.endedAt || (running ? Date.now() : 0)) - it.startedAt)
    : '';
  const cnt = (steps.length ? ' · ' + steps.length + ' 步' : '')
    + (Number(it.rounds) || Number(it.tools) ? ' · ' + (it.rounds || 0) + '轮/' + (it.tools || 0) + '次工具' : '')
    + (dur ? ' · ' + dur : '');

  const name = '#' + it.id + ' ' + String(it.name || '');

  return (
    <details className="wcard" open={open} onToggle={onToggle} data-wid={it.id || undefined}>
      <style>{`
        /* 【2026-11-23】进度不再只留几十条，长活可能有上千行 —— 盒子限高 + 内部滚动，
         * 行数一条不少（滚轮能看到全部），但不会把聊天区顶得老长。 */
        details.wcard > pre { max-height: 360px; overflow: auto; }
        details.wcard > summary .status.stopped { color: var(--muted, #9a9a9a); }
        details.wcard > summary .wstop {
          margin-left: auto;
          display: none;
          border: 1px solid var(--line, #2a2a2a);
          background: transparent;
          color: var(--muted, #9a9a9a);
          border-radius: 6px;
          font-size: 11px;
          padding: 1px 7px;
          cursor: pointer;
        }
        details.wcard > summary:hover .wstop { display: inline-block; }
        details.wcard > summary .wstop:hover { color: var(--bad, #d0564a); border-color: var(--bad, #d0564a); }
        /* 【2026-11-26】抽屉列表：跟工具卡一样一行一格，整体限高内部滚。 */
        details.wcard > .wsteps { max-height: 460px; overflow: auto; }
        details.wcard .wstep {
          border-top: 1px solid var(--line, #f0f0f0);
          padding: 2px 0;
        }
        details.wcard .wstep:first-child { border-top: 0; }
        details.wcard .wstep > summary {
          display: flex; align-items: baseline; gap: 8px;
          cursor: pointer; list-style: none;
          font-size: 12.5px;
          padding: 3px 2px;
        }
        details.wcard .wstep > summary::-webkit-details-marker { display: none; }
        details.wcard .wstep > summary:hover .wsname { color: var(--accent); }
        details.wcard .wstep > summary .wsname {
          font-weight: 600; min-width: 0;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        details.wcard .wstep > summary .wsstat {
          margin-left: auto; flex: none;
          opacity: .78; font-size: 11.5px;
        }
        details.wcard .wstep > summary .wsstat.ok { color: var(--ok, #55a86a); }
        details.wcard .wstep > summary .wsstat.err { color: var(--bad, #d0564a); }
        details.wcard .wstep > pre {
          margin: 2px 0 6px 0; padding: 6px 8px;
          max-height: 320px; overflow: auto;
          font-size: 12px; line-height: 1.45;
          white-space: pre-wrap; overflow-wrap: anywhere;
          background: color-mix(in srgb, var(--line, #ddd) 30%, transparent);
          border-radius: 6px;
        }
        /* 夹在抽屉之间的过程话：一行小字，别长成大块 */
        details.wcard .wline {
          margin: 2px 0; padding: 1px 2px;
          font-size: 12px; line-height: 1.5; opacity: .78;
          white-space: pre-wrap; overflow-wrap: anywhere;
        }
      `}</style>
      <summary>
        <span className="name">{name}</span>
        <span className={st.cls}>{st.txt + cnt}</span>
        {running && onStop ? (
          <button
            type="button"
            className="wstop"
            title="停掉这个 worker（她手上的命令会立刻断）"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onStop(String(it.id)); }}
          >
            ✕ 停掉
          </button>
        ) : null}
      </summary>
      {/* 【2026-11-23 加】一行进度都没有时给一句人话：
          以前展开是一片纯空白，主人会以为「卡坏了」或「她什么都没干」。
          实际她可能刚起跑、或者进度还没落盘。
          【2026-11-26】有结构化步骤时改画抽屉 —— 点一下就能看到它跑了什么、
          输出了什么。没有结构化数据的（老会话）仍走这一段纯文本，一个像素都不变。 */}
      {useDrawers ? (
        <div className="wsteps">
          {steps.map((s, i) => (isToolStep(s)
            ? <StepCard key={i} s={s} idx={i} uid={String(it.key || it.id || '')} />
            /* 夹在工具步之间的过程话（催汇报 / 收到补话 / 起跑）照样显示，
             * 她们是这段活的节奏，丢掉就看不出「中间干等了两分钟」了。 */
            : <pre key={i} className="wline">{((PREFIX[s && s.kind] || '  · ') + String((s && s.t) || '')).trim()}</pre>))}
          {it.note ? <pre className="wline">{'  ⇢ ' + String(it.note).replace(/\n/g, ' ')}</pre> : null}
        </div>
      ) : (
        <pre>{body || '  （还没输出任何进度：她可能刚起跑）'}</pre>
      )}
    </details>
  );
}

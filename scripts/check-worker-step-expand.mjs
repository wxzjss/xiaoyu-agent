#!/usr/bin/env node
/**
 * check-worker-step-expand —— 子Agent 柜子里的工具调用**必须能点开**。
 *
 * 主人 2026-11-26 原话：「我发现子Agent的柜子里面的工具调用显示不能展开」。
 *
 * 病根不在 CSS，在数据：整条链上只要有一环把结构化字段丢了，
 * 前端就只能退回一整段纯文本 <pre>，主人点半天点不出东西。
 *
 * 「能点开」是**五环串起来的**，缺一环就断，所以五环全钉：
 *
 *   ① subagent.mjs   —— 工具跑完必须调 onToolStep，带上 args/output/ok/ms
 *                        （光有 onProgress 那一句「跑命令 ✓ EXIT=1 …」不算）
 *   ② tools.mjs      —— 两条派活路都要传 onToolStep 并推 toolstep 事件
 *   ③ task-mode.mjs  —— noteWorkerProgress 收 meta；workersSnapshot 把它展开成
 *                        tool/title/args/output/ok/ms（历史路）
 *   ④ server.mjs     —— appendLiveItem 认 toolstep（直播路）
 *   ⑤ WorkerCard.jsx —— 有结构化步骤就画抽屉，没有才退回纯文本
 *
 * 为什么必须钉「老数据退回」这一条：主人的历史会话里存的全是纯文本进度，
 * 上线新版之后翻回去看，那些卡不能变成空白，也不能报错。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const t = makeChecker('ui / 子Agent 柜内工具可展开');

const read = (rel) => {
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};

/* ═══ ① 源头：subagent 要把结构化的一步递出来 ═══════════════ */
{
  const s = read('src/subagent.mjs');
  t.ok('subagent 里有 onToolStep 参数', /onToolStep\s*=\s*null/.test(s) || /onToolStep\s*=/.test(s));
  t.ok(
    'subagent 真的调了 onToolStep（不是只声明）',
    /typeof\s+onToolStep\s*===\s*'function'/.test(s) && /onToolStep\(\{/.test(s),
  );
  /* 四个字段一个都不能少：少 output 就只能看标题，少 args 就不知道跑了什么 */
  const hasArgs = /args\s*:\s*String\(tc\.arguments/.test(s);
  const hasOut = /output\s*:\s*__o/.test(s);
  const hasOk = /ok\s*:\s*Boolean\(out\.ok\)/.test(s);
  const hasMs = /ms\s*:\s*Date\.now\(\)\s*-\s*__tStart/.test(s);
  t.ok('带了 args（完整参数）', hasArgs);
  t.ok('带了 output（完整输出，不是 110 字截断那句）', hasOut);
  t.ok('带了 ok（成败）', hasOk);
  t.ok('带了 ms（耗时）', hasMs);
  t.ok('工具执行前后取了时刻（否则 ms 恒 0）', /const\s+__tStart\s*=\s*Date\.now\(\)/.test(s));
}

/* ═══ ② 派活：两条路都要接上 ═══════════════════════════════ */
{
  const s = read('src/tools.mjs');
  const n = (s.match(/onToolStep\s*:\s*\(st\)\s*=>/g) || []).length;
  t.ok('两条派活路都接 onToolStep（单派 + 批量）', n >= 2, '实际 ' + n + ' 处');
  const push = (s.match(/__wPush\('toolstep'/g) || []).length;
  t.ok('两条路都推 toolstep 事件', push >= 2, '实际 ' + push + ' 处');
  /* 注意：第 3 个实参是 `String(st && st.title || '')` —— 本身带括号，
   * 所以不能用 `[^)]*` 一把扫（第一版就栽在这儿，代码明明是对的却报红）。 */
  t.ok(
    '落台账时把 meta 也带上了（不然刷新就没了）',
    /noteWorkerProgress\(\s*sid\s*,\s*[\w.]+\s*,\s*String\(\s*st\s*&&\s*st\.title[\s\S]{0,40}?,\s*st\s*\)/.test(s),
  );
}

/* ═══ ③ 台账：收 meta + 快照展开 ══════════════════════════ */
{
  const s = read('src/task-mode.mjs');
  t.ok('noteWorkerProgress 收了第 4 个参数 meta', /function\s+noteWorkerProgress\([^)]*meta/.test(s));
  t.ok('meta 有尺寸上限（别把名册撑爆）', /PROGRESS_OUT_MAX/.test(s) && /PROGRESS_ARG_MAX/.test(s));
  /* 历史快照必须把 meta 摊平成顶层字段，前端才拿得到 */
  const snapOk = ['s0.tool', 's0.args', 's0.output', 's0.ok', 's0.ms'].every((k) => s.includes(k));
  t.ok('workersSnapshot 把 meta 摊平到 step 顶层（历史路）', snapOk);
  t.ok('纯文本老数据仍能出 step（不能因为没 meta 就丢）', /kind:\s*'step'/.test(s));
}

/* ═══ ④ 直播：server 认 toolstep ══════════════════════════ */
{
  const s = read('src/server.mjs');
  t.ok("server 的 appendLiveItem 认 toolstep", /ev\.kind\s*===\s*'toolstep'/.test(s));
  const liveOk = ['args:', 'output:', 'ok:', 'ms:'].every((k) => {
    const i = s.indexOf("ev.kind === 'toolstep'");
    return i > 0 && s.slice(i, i + 900).includes(k);
  });
  t.ok('直播那条把 args/output/ok/ms 都存进 steps', liveOk);
}

/* ═══ ⑤ 前端：有抽屉就画抽屉，没有就退回纯文本 ═════════════ */
{
  const s = read('src-ui/WorkerCard.jsx');
  t.ok('WorkerCard 里有 StepCard（抽屉组件）', /function\s+StepCard\(/.test(s));
  t.ok('用 useOpen 记住开合（重挂载不忘）', /useOpen\(key,\s*false\)/.test(s));
  t.ok('按有没有 tool 字段分流', /function\s+isToolStep\(/.test(s) && /useDrawers/.test(s));
  t.ok(
    '老数据退回纯文本（不能变空白）',
    /wplain/.test(s) && /\{body\s*\|\|/.test(s),
  );
  t.ok('抽屉里画参数 + output 两段', /参数：/.test(s) && /--- output ---/.test(s));
  t.ok('步骤条数没被前端砍（主人钦点不设显示上限）', !/steps\.slice\(-?\d+\)/.test(s));
}

/* ═══ ⑥ 行为：把 appendLiveItem 抠出来真跑一遍 ═══════════════
 *
 * 上面五组全是读源码 —— 只能证明「代码里写了这些字」，
 * 证明不了「一条 toolstep 事件丢进去，steps 里真的长出可展开的一步」。
 * 照 check-worker-card 的老办法，把函数真抠出来喂事件。
 */
{
  const src = read('src/server.mjs');
  const pick = (name) => {
    const i = src.indexOf('function ' + name + '(');
    if (i < 0) return null;
    let depth = 0;
    let started = false;
    for (let k = i; k < src.length; k++) {
      if (src[k] === '{') { depth++; started = true; }
      else if (src[k] === '}') { depth--; if (started && depth === 0) return src.slice(i, k + 1); }
    }
    return null;
  };
  const fn = pick('appendLiveItem');
  t.ok('拿到 appendLiveItem 源码', Boolean(fn));
  if (fn) {
    /* 这个函数体里引用了几处模块级常量（LIVE_MAX_EVENTS 之类）——
     * 抠出来单独跑时给个够大的值就行，不是为了测封顶逻辑。 */
    const runtime = new Function(
      'const LIVE_MAX_EVENTS = 20000;\n' + fn + '\nreturn appendLiveItem;',
    )();
    const items = [];
    runtime(items, { type: 'worker', wid: '9', name: '工-9', kind: 'start', text: '开始干', startedAt: 1000 });
    runtime(items, {
      type: 'worker', wid: '9', name: '工-9', kind: 'toolstep', text: '',
      meta: {
        name: 'run_command', title: '跑命令',
        args: '{"command":"echo hi"}', output: 'hi\nline2',
        ok: true, ms: 1234, round: 1,
      },
    });
    runtime(items, { type: 'worker', wid: '9', name: '工-9', kind: 'step', text: '纯文本一条' });

    const card = items.find((x) => x && x.k === 'worker');
    t.ok('events 喂进去长出了 worker 卡', Boolean(card));
    const steps = (card && card.steps) || [];
    t.ok('三步都在（start + toolstep + 纯文本）', steps.length === 3, '实际 ' + steps.length);
    const ts = steps.find((s) => s && s.tool === 'run_command');
    t.ok('toolstep 那一部真的带上了 tool 字段（抽屉的依据）', Boolean(ts));
    if (ts) {
      t.ok('args 完整落到 items', ts.args === '{"command":"echo hi"}', JSON.stringify(ts.args));
      t.ok('output 是完整的两行（不是 110 字截断那一行）', ts.output === 'hi\nline2', JSON.stringify(ts.output));
      t.ok('ok / ms 都在', ts.ok === true && ts.ms === 1234, 'ok=' + ts.ok + ' ms=' + ts.ms);
      t.ok('kind 标成 toolstep（跟纯文本那条区分开）', ts.kind === 'toolstep', String(ts.kind));
    }
    /* 老数据那一半：纯文本步不能因为新分支而消失 */
    t.ok('纯文本的 step 照样在（老数据不丢）', steps.some((s) => s && !s.tool && s.t === '纯文本一条'));
    /* 非法 meta 不能把卡搞崩 */
    let threw = false;
    try {
      runtime(items, { type: 'worker', wid: '9', kind: 'toolstep', text: '' });
      runtime(items, { type: 'worker', wid: '9', kind: 'toolstep', meta: null });
    } catch { threw = true; }
    t.ok('toolstep 缺 meta / meta 是 null 都不抛（不连累她干活）', !threw);
  }
}

t.done();
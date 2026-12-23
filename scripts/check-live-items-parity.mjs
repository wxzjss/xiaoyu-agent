#!/usr/bin/env node
/**
 * 【QA · 2026-11-09 · 换框架后重写】「这一段算一段」的规则，几份实现必须对得上。
 *
 * 服务端的事件投影有两个入口，共用一个实现：`appendLiveItem` 接收直播增量，
 * `buildLiveItems` 从头重放（items 空时兜底）。`src-ui/items.js` 的 `buildMerged()`
 * 再用服务端清单生成屏幕条目。以下检查覆盖这三条路径：
 *
 *   ① 服务端 `appendLiveItem`  —— 增量追加
 *   ② 服务端 `buildLiveItems`  —— 从头重放
 *   ③ 前端 `buildMerged()`     —— 清单转为屏幕条目
 *
 * 三条不变式（任何一条破 = 真回归）：
 *   ①==②  同一个接口在不同时刻（items 有 / 没有）不许给出段数不同的清单
 *   ③ 忠实   清单里几段正文 → 屏幕上几个 assistant 气泡；每段只出现一次
 *   F5 一致  直播路径(①) 与 刷新路径(②) 经 ③ 之后**完全一样**
 *
 * 「断言行为，不断言实现」：这里不再要求 `itemsFromEvents` / `liveItemsFeed` 存在
 * （它们本该被删）。只要求：谁给出 items、谁能算屏幕，两边的**结果**要对得上。
 *
 * 用法：node scripts/check-live-items-parity.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRV = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
};

/** 按大括号配平抠出一个函数 */
function grab(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('源码里找不到 ' + name);
  const j = src.indexOf('{', i);
  let d = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); }
  }
  throw new Error(name + ' 大括号没配平');
}

/* 【2026-12-25】appendLiveItem 现在按文件内容去重，用到了 fileSigOf / sameSentFile
 * （以及模块顶上的缓存 Map）—— 抠出来一起注入，给真的 fs/crypto。 */
const srv = new Function('statSync', 'pvReadFileSync', 'createHash',
  'const _FILE_SIG_CACHE = new Map();\n'
  + grab(SRV, 'fileSigOf') + '\n' + grab(SRV, 'sameSentFile') + '\n'
  + grab(SRV, 'appendLiveItem') + '\n' + grab(SRV, 'buildLiveItems')
  + '\nreturn { appendLiveItem, buildLiveItems };',
)(fs.statSync, fs.readFileSync, createHash);

/* src-ui/items.js 是 React 那一侧唯一的算法。它只在函数体里读 window，
 * 所以给一个空 window 就能在 node 里直接跑 —— 不用起浏览器。 */
globalThis.window = globalThis.window || {};
const uiMod = await import(pathToFileURL(path.join(ROOT, 'src-ui/items.js')).href);
const buildMerged = uiMod.buildMerged;

function compose(events) {
  const svInc = [];
  for (const e of events) srv.appendLiveItem(svInc, e);
  return { svInc, svOne: srv.buildLiveItems(events) };
}

const J = (x) => JSON.stringify(x);
/* 【2026-11-10 A6 同步滤空】空 text（t 为空白）在两端都不再落清单 ——
 * 服务端源头已不产生，前端 liveToItems 对 say/text 对称滤空。
 * 这里的口径跟着改：textsOf 数的是「屏幕上会出现的正文段」，
 * 空段本来就不该出现，滤掉才能跟屏幕对上。
 * 【2026-11-16 晚·最终口径（陪聊鱼 4 定案）】
 * 「带 _process 且有正文就一律走正常气泡，不再藏、不再降级成灰字条」——
 * 治的是「她的话在屏幕上凭空消失」。所以过程话**也算屏幕正文**，
 * textsOf 不再按 process 过滤（这一条比先前「过程话全不上屏」更新）。 */
const textsOf = (items) => (Array.isArray(items) ? items : [])
  .filter((x) => x && x.k === 'text' && String(x.t || '').trim())
  .map((x) => String(x.t || ''));
const kindsOf = (items) => (Array.isArray(items) ? items : []).map((x) => x && x.k).join(',');

function diffSummary(a, b) {
  const A = Array.isArray(a) ? a : [];
  const B = Array.isArray(b) ? b : [];
  const lines = [];
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    if (J(A[i]) !== J(B[i])) lines.push('  #' + i + ' A=' + J(A[i]) + '  B=' + J(B[i]));
  }
  return lines.slice(0, 4).join('\n');
}

/** 把「服务端清单」当成屏幕上这一轮，跑 buildMerged，取出屏幕上的正文段 */
function screenOf(items, { running = true, turns = [] } = {}) {
  const snap = {
    sid: 'qa',
    turns,
    live: running ? { running: true, startedAt: 1, items } : null,
    pendingUser: null,
    notes: [],
    windowStart: 0,
  };
  const r = buildMerged(snap);
  const asst = (r.items || []).filter((x) => x && x.kind === 'assistant');
  return { res: r, asst, texts: asst.flatMap((x) => (Array.isArray(x.bubbles) ? x.bubbles : [String(x.text || '')])) };
}

/* ── 随机事件生成（固定种子，可复现） ── */
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const ALL_KINDS = ['text', 'text', 'text', 'reasoning', 'tool_start', 'tool_end', 'done', 'aborted',
  'error', 'notice', 'whale', 'whale_delta', 'whale_stream_start', 'whale_stream_finish', 'worker',
  /* 【2026-11-10 A2】文件事件也在训练集里：sentfile / files 必须在两份实现里
   * 合成出逐字相同的 k:'file' 条目（折叠：同一份文件只留一条）。 */
  'sentfile', 'files', 'sentfile',
  /* 【2026-11-10 主人钦点·插话】steer 事件必须在两份实现里都合成出
   * k:'user' 条目（独立条目 = 分段线，不许并进正文）。 */
  'steer'];

function genEvents(seed, n, pool) {
  const r = rng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length) % arr.length];
  const out = [];
  const words = ['好', '的', '我看一下。', ' ', '\n', 'QA', '（还在跑）'];
  const P = Array.isArray(pool) && pool.length ? pool : ALL_KINDS;
  const opened = [];
  for (let i = 0; i < n; i++) {
    let t = pick(P);
    if (t === 'tool_end' && !opened.length) t = 'tool_start';
    const burst = r() < 0.35;
    let last = null;
    if (t === 'tool_start') { const id = 't' + i; opened.push(id); last = { type: 'tool_start', id, name: pick(['run_command', 'read_file']), args: '{}' }; }
    else if (t === 'tool_end') last = { type: 'tool_end', id: opened.shift(), name: pick(['run_command', 'read_file']), ok: r() > 0.3, output: 'o' };
    else if (t === 'text') last = { type: 'text', text: pick(words) };
    else if (t === 'reasoning') last = { type: 'reasoning', text: pick(words) };
    else if (t === 'done') last = { type: 'done' };
    else if (t === 'aborted') last = { type: 'aborted' };
    else if (t === 'error') last = { type: 'error', message: 'x' };
    else if (t === 'notice') last = { type: 'text', notice: true, text: pick(words) };
    else if (t === 'whale') last = { type: 'whale', who: pick(['小鲸', '别人']), text: pick(words) };
    else if (t === 'whale_delta') last = { type: 'whale_delta', who: pick(['小鲸', '别人']), text: pick(words) };
    else if (t === 'whale_stream_start') last = { type: 'whale_stream_start', who: pick(['小鲸', '别人']) };
    else if (t === 'whale_stream_finish') last = { type: 'whale_stream_finish', text: pick(words) };
    else if (t === 'worker') last = { type: 'worker', wid: 'w' + (i % 2), name: '干活', status: pick(['run', 'ok']), kind: pick(['step', 'start', 'mail', 'note']), text: pick(words) };
    else if (t === 'sentfile') last = { type: 'sentfile', file: { path: 'D:/out/文件' + (i % 3) + '.png', name: '文件' + (i % 3) + '.png', size: 1024 * (i % 3 + 1), kind: 'image', key: 'k' + (i % 3) }, note: '' };
    else if (t === 'files') last = { type: 'files', items: [{ path: 'D:/out/文件' + (i % 3) + '.png', name: '文件' + (i % 3) + '.png', size: 1024 * (i % 3 + 1), kind: 'image', key: 'k' + (i % 3) }], at: i };
    else if (t === 'steer') last = { type: 'steer', text: pick(['插一句', '等一下', '先跑这个']), ts: 1700000000000 + i };
    if (last) out.push(last);
    if (burst && last) {
      if (last.type === 'worker') out.push({ type: 'worker', wid: last.wid, name: '干活', status: 'ok', kind: 'note', text: pick(words) });
      else if (last.type === 'whale_delta') out.push({ type: 'whale_delta', who: last.who, text: pick(words) });
      else if (last.type === 'tool_end') out.push({ type: 'tool_end', id: last.id, name: last.name, ok: true, output: 'o2' });
    }
  }
  return out;
}

console.log('\n一、边界形状：把「长得像分段线」的东西一次塞满');
const EDGE = [
  { type: 'reasoning', text: '先想想' },
  { type: 'text', text: 'A' },
  { type: 'tool_start', id: 't1', name: 'run_command', args: '{}' },
  { type: 'tool_end', id: 't1', ok: true, output: 'o' },
  { type: 'text', text: 'B' },
  { type: 'done' },
  { type: 'text', text: 'C' },
  { type: 'reasoning', text: 'R2' },
  { type: 'reasoning', text: 'R3' },
  { type: 'text', text: 'D' },
  { type: 'aborted' },
  { type: 'text', text: 'E' },
  { type: 'worker', wid: '1', name: '干活', status: 'run', kind: 'step', text: 's1' },
  { type: 'worker', wid: '1', kind: 'step', text: 's2' },
  { type: 'text', text: 'F' },
  { type: 'text', notice: true, text: '（还在跑）' },
  { type: 'text', text: 'G' },
];
{
  const c = compose(EDGE);
  ok(J(c.svInc) === J(c.svOne), '服务端：增量 == 从头重算', diffSummary(c.svInc, c.svOne));
  /* 【2026-11-14 主人报「在【：】前面一两个字的时候被切断成两个」·修】
   *
   * 真凶：模型把一段正文当 reasoning 发了（检查鱼在直播清单里抓到现场：
   * 前段尾「…(๑•」／中间 think「（timeout 900000）。」／后段头「̀ω•」
   * —— 她的颜文字 `(๑•̀ω•` 被劈成两半）。
   * 正文中间夹进一条 think → 下一段 text 另起一条 → 同一句话变成两个气泡。
   *
   * 现在：**只有 think 块是「透明」的** —— 正文前后被 think 隔开时并回同一段；
   * 工具卡 / 轮末 / 子任务 / 提示 仍然是真分段线（不许跨）。
   * 所以 C 与 D 被 R2R3 隔开 → 现在并成一段「CDE」。
   */
  ok(textsOf(c.svInc).join('|') === 'A|B|CDE|F|G',
    '正文分成 6 段（think 不再切断正文；工具 / 轮末 / 子任务 / 提示仍是分段线）', textsOf(c.svInc).join('|'));
  ok(kindsOf(c.svInc) === 'think,text,tool,text,text,think,worker,text,note,text',
    '种类顺序照事件原样', kindsOf(c.svInc));
  /* 【2026-11-14 新增】钉住「think 透明」这条规矩，别再被改回去 */
  {
    const c2 = compose([
      { type: 'text', text: '前半句：' },
      { type: 'reasoning', text: '（想一下）' },
      { type: 'text', text: '后半句' },
    ]);
    ok(textsOf(c2.svInc).join('|') === '前半句：后半句',
      '正文被 think 隔开 → 并回同一段（颜文字不会被劈开）', textsOf(c2.svInc).join('|'));
  }
}

console.log('\n一·二、投影契约：直接断言条目、顺序和字段');
{
  const cases = [
    ['空提示不分段，非轮末事件不封口', [
      { type: 'text', text: 'A' },
      { type: 'text', text: '', notice: true },
      { type: 'rate_limited' },
      { type: 'text', text: 'B' },
    ], [{ k: 'text', t: 'AB' }]],
    ['硬轮末封口，之后的思考不能跨轮把正文拼回去', [
      { type: 'text', text: 'A' }, { type: 'done' },
      { type: 'reasoning', text: 'R' }, { type: 'text', text: 'B' },
    ], [{ k: 'text', t: 'A' }, { k: 'think', t: 'R' }, { k: 'text', t: 'B' }]],
    ['process、工具时间戳与无开始事件的工具结果', [
      { type: 'text', text: 'A' },
      { type: 'tool_start', id: 'a', name: 'read_file', args: '{}', ts: 12 },
      { type: 'tool_end', id: 'a', ok: true, output: '结果' },
      { type: 'text', text: 'B' },
      { type: 'tool_end', id: 'b', name: 'read_file', ok: false, output: '失败' },
      { type: 'text', text: 'C' },
    ], [
      { k: 'text', t: 'A', process: true },
      { k: 'tool', id: 'a', name: 'read_file', args: '{}', status: 'ok', output: '结果', startedAt: 12 },
      { k: 'text', t: 'B' },
      { k: 'tool', id: 'b', name: 'read_file', args: '', status: 'err', output: '失败', startedAt: 0 },
      { k: 'text', t: 'C' },
    ]],
    ['重复文件的卡移到最新位置，纯附件插话仍保留', [
      { type: 'sentfile', file: { key: 'f', name: '旧文件' } },
      { type: 'text', text: 'A' },
      { type: 'files', items: [null, {}, { key: 'f', name: '新文件', path: 'D:/out/f', size: 4 }] },
      { type: 'steer', ts: 7, who: '主人', atts: [{ path: 'D:/in/f' }], rewindId: 0 },
      { type: 'text', text: 'B' },
    ], [
      { k: 'text', t: 'A' },
      { k: 'file', fkey: 'f', name: '新文件', size: 4, kind: 'file', path: 'D:/out/f', dir: 'out' },
      { k: 'user', t: '', steer: true, ts: 7, who: '主人', atts: [{ path: 'D:/in/f' }], rewindId: 0 },
      { k: 'text', t: 'B' },
    ]],
  ];
  for (const [label, events, expected] of cases) {
    const { svInc, svOne } = compose(events);
    for (const [path, items] of [['增量', svInc], ['重放', svOne]]) {
      ok(J(items) === J(expected), label + '：' + path, diffSummary(items, expected));
    }
  }
  for (const terminal of ['done', 'aborted', 'error']) {
    const { svInc, svOne } = compose([{ type: 'text', text: 'A' }, { type: terminal }]);
    ok([svInc, svOne].every(([it]) => {
      const seal = Object.getOwnPropertyDescriptor(it, '__segEnd');
      return seal?.value === true && !seal.enumerable;
    }), terminal + '：两条路径均封口且标记不进入 JSON');
  }
  const events = [
    { type: 'worker', wid: 'w', name: '子任务', kind: 'start', text: '开始', startedAt: 10 },
    { type: 'text', text: 'A' },
    ...Array.from({ length: 41 }, (_, i) => ({ type: 'worker', wid: 'w', kind: 'step', text: ' ' + i + ' ' })),
    { type: 'worker', wid: 'w', kind: 'end', status: 'ok', startedAt: 11, endedAt: 20, note: '完成' },
    { type: 'text', text: 'B' },
  ];
  const { svInc, svOne } = compose(events);
  for (const [path, [card, ...rest]] of [['增量', svInc], ['重放', svOne]]) {
    ok(card.k === 'worker' && card.id === 'w' && card.name === '子任务' && card.status === 'ok' && card.note === '完成'
      && card.startedAt === 10 && card.endedAt === 20
      /* 【2026-11-27 修·判据跟上主人 11-23 的改动】
       * 原来这里要求「只留最后 40 步」—— 主人 2026-11-23 明确要求「前端可见条数不设限」，
       * 代码已改成保留全部（2000 只是防爆上限，不是显示上限）。
       * 所以这里改成：41 步一条不少（判据本意不变：**更新不许丢步**、不许切断正文、时间戳来自事件）。 */
      /* start 那句话也是第一步（check-worker-step-expand 要求「start + toolstep + 纯文本」都在）。 */
      && J(card.steps) === J([{ kind: 'start', t: '开始' }, ...Array.from({ length: 41 }, (_, i) => ({ kind: 'step', t: String(i) }))])
      && J(rest) === J([{ k: 'text', t: 'AB' }]), '子任务更新不切断正文，保留事件时间和全部步数（不设限）：' + path);
  }
}

console.log('\n二、随机串 200 轮（固定种子）');
{
  const PUSHING = ['text', 'text', 'text', 'reasoning', 'tool_start', 'tool_end', 'done', 'aborted', 'error', 'notice'];
  const WITH_UPDATES = PUSHING.concat(['whale', 'whale_delta', 'whale_stream_start', 'whale_stream_finish', 'worker']);
  const sweep = (pool) => {
    let bad = 0;
    const cases = [];
    for (let s = 1; s <= 200; s++) {
      const c = compose(genEvents(s, 12 + (s % 25), pool));
      if (J(c.svInc) !== J(c.svOne)) {
        bad++;
        if (cases.length < 3) cases.push('seed=' + s + '\n' + diffSummary(c.svInc, c.svOne));
      }
    }
    return { bad, cases };
  };
  const a = sweep(PUSHING);
  ok(a.bad === 0, '(a) 200 串（正文/思考/工具/轮末/提示）：服务端增量 == 从头重算', a.cases.join('\n'));
  const b = sweep(WITH_UPDATES);
  ok(b.bad === 0, '(b) 200 串（含 whale*/worker 突发）：服务端增量 == 从头重算', b.cases.join('\n'));
}

console.log('\n三、最小形状：口径 + 屏幕段数');
{
  /* 【2026-11-11 主人报的那一幕的原始事件】模型一步里并行调两个 read_file，
   * 事件按「先都开跑、再各自结束」到达 —— 不是 A 开 A 结 B 开 B 结。 */
  const PARALLEL = [
    { type: 'tool_start', id: 'pA', name: 'read_file', args: '{"path":"a.txt"}' },
    { type: 'tool_start', id: 'pB', name: 'read_file', args: '{"path":"b.txt"}' },
    { type: 'tool_end', id: 'pA', ok: true, output: 'A 的内容' },
    { type: 'tool_end', id: 'pB', ok: true, output: 'B 的内容' },
  ];
  /* 同一个 id 来两次结束（上游重试 / 补推 / 重放）：只许更新那一张，不许再加一张。 */
  const DOUBLE_END = [
    { type: 'tool_start', id: 'd1', name: 'read_file', args: '{}' },
    { type: 'tool_end', id: 'd1', ok: true, output: '第一次' },
    { type: 'tool_end', id: 'd1', ok: true, output: '第二次' },
  ];
  const SHAPES = [
    ['① 别人插一句之后她接着说', [{ type: 'whale_stream_start', who: '小鲸' }, { type: 'text', text: '我看一下。' }, { type: 'whale_delta', who: '小鲸', text: ' ' }, { type: 'text', text: '的' }], 1],
    ['② 工具跑完之后她接着说（过程正文照常显示）', [{ type: 'text', text: 'A' }, { type: 'tool_start', id: 'k', name: 'run_command', args: '{}' }, { type: 'text', text: 'B' }, { type: 'tool_end', id: 'k', ok: true, output: 'o' }, { type: 'text', text: 'C' }], 2],
    ['③ text→worker→text→worker→text', [{ type: 'text', text: 'B' }, { type: 'worker', wid: 'w1', name: '干活', status: 'run', kind: 'step', text: 's1' }, { type: 'text', text: 'C' }, { type: 'worker', wid: 'w1', status: 'ok', kind: 'note', text: '' }, { type: 'text', text: 'D' }], 2],
    ['④ text→tool_end(更新)→text→tool_end(更新)→text', [{ type: 'tool_start', id: 'k1', name: 'run_command', args: '{}' }, { type: 'text', text: 'A' }, { type: 'tool_end', id: 'k1', ok: true, output: 'o1' }, { type: 'text', text: 'B' }, { type: 'tool_end', id: 'k1', ok: true, output: 'o2' }, { type: 'text', text: 'C' }], 1],
    ['⑤ text→whale_delta→text→whale_delta→text', [{ type: 'whale_stream_start', who: '小鲸' }, { type: 'text', text: 'A' }, { type: 'whale_delta', who: '小鲸', text: ' ' }, { type: 'text', text: 'B' }, { type: 'whale_delta', who: '小鲸', text: '！' }, { type: 'text', text: 'C' }], 1],
    /* 【2026-11-11 加·主人报「读完文件了柜子里还是两张【正在读文件】(转圈 26s) + 两张【完成】」】
     * 一步里并行开两个工具，事件顺序就是这么朴素。这里先把它塞进「最小形状」表，
     * 管住「服务端两份相等 + 屏幕段数」这层；工具卡条数的专断言在下面 三·一。 */
    ['⑥ 一步并行两个工具（A/B 同时开跑，各自结束）', PARALLEL, 0],
    ['⑦ 同一个 id 结束两次（重复结束事件不许长出新卡）', DOUBLE_END, 0],
  ];
  for (const [name, evs, wantSeg] of SHAPES) {
    const c = compose(evs);
    ok(J(c.svInc) === J(c.svOne), name + ' → 服务端两份逐字相等', diffSummary(c.svInc, c.svOne));
    const scr = screenOf(c.svInc);
    ok(textsOf(c.svInc).length === wantSeg && scr.asst.length === wantSeg,
      name + ' → 清单 ' + wantSeg + ' 段 / 屏幕 ' + wantSeg + ' 个气泡',
      '清单 ' + textsOf(c.svInc).length + ' 段 / 屏幕 ' + scr.asst.length + ' 个');
  }
}

console.log('\n三·三、并行工具：柜子里一行代码只许一张卡（2026-11-11 主人报「4 张」）');
{
  /* ══ 主人截图那一幕 ══
   * 「已经读完文件了，为什么柜子里还是有两个【正在读文件】（转圈 26s），下面还有两个【完成】」
   *
   * 病根在服务端「工具开始/结束」的配对只看**最后一张**工具卡：
   *   tool_start A → tool_start B → tool_end A → tool_end B
   *   · tool_end A：最后一张是 B，id 对不上 → 另 push 一条 A(完成)
   *   · tool_end B：最后一张是刚 push 的 A(完成)，又对不上 → 再 push 一条 B(完成)
   * 清单 4 条：A(正在跑) B(正在跑) A(完成) B(完成)。
   *
   * 修好之后：一步并行 N 个工具 = N 张卡，每张各自挂自己的结果，没有 status==='run' 的残留。
   * 这两条断言就是那一幕的回归；改回「只看最后一张」必红（实测清单 4 条）。 */
  const PARALLEL = [
    { type: 'tool_start', id: 'pA', name: 'read_file', args: '{"path":"a.txt"}' },
    { type: 'tool_start', id: 'pB', name: 'read_file', args: '{"path":"b.txt"}' },
    { type: 'tool_end', id: 'pA', ok: true, output: 'A 的内容' },
    { type: 'tool_end', id: 'pB', ok: true, output: 'B 的内容' },
  ];
  const c = compose(PARALLEL);
  const toolsOf = (items) => (Array.isArray(items) ? items : []).filter((x) => x && x.k === 'tool');
  for (const [label, items] of [['增量', c.svInc], ['重算', c.svOne]]) {
    const ts = toolsOf(items);
    ok(ts.length === 2, '并行两个工具 → ' + label + '清单恰好 2 张工具卡（改前 4 张）',
      '实际 ' + ts.length + ' 条：' + J(ts));
    ok(ts.length === 2 && ts.every((x) => x.status === 'ok'),
      '并行两个工具 → ' + label + '清单两张都是【完成】',
      '实际状态：' + J(ts.map((x) => x.status)));
    ok(ts.every((x) => x.status !== 'run'),
      '并行两个工具 → ' + label + '清单没有一张卡留在【正在跑】',
      '还在跑的：' + J(ts.filter((x) => x.status === 'run')));
    ok(J(ts.map((x) => String(x.id || ''))) === J(['pA', 'pB']),
      '并行两个工具 → ' + label + '清单 id 各一份、顺序不乱',
      '实际：' + J(ts.map((x) => x.id)));
    ok(ts.map((x) => x.output).join('|') === 'A 的内容|B 的内容',
      '并行两个工具 → ' + label + '清单每张挂的是**自己**的结果（不串台）',
      '实际：' + J(ts.map((x) => x.output)));
  }
  ok(J(c.svInc) === J(c.svOne), '并行两个工具 → 服务端增量 == 从头重算', diffSummary(c.svInc, c.svOne));
  /* 屏幕侧：清单 2 张 → 柜子里就该 2 张（不是 4 张，也不能只剩 1 张） */
  const scr = screenOf(c.svInc);
  const scrTools = (scr.res.items || []).filter((x) => x && x.kind === 'tool');
  ok(scrTools.length === 2, '并行两个工具 → 屏幕上也恰好 2 张工具卡',
    '屏幕 ' + scrTools.length + ' 张：' + J(scrTools.map((x) => x.id + ':' + x.status)));
  ok(scrTools.every((x) => x.status === 'ok'),
    '并行两个工具 → 屏幕两张卡都不再转圈（都【完成】）',
    '屏幕状态：' + J(scrTools.map((x) => x.status)));

  /* ── 反向：同一个 id 结束两次，只许更新那一张 ── */
  const DUP = [
    { type: 'tool_start', id: 'd1', name: 'read_file', args: '{}' },
    { type: 'tool_end', id: 'd1', ok: true, output: '第一次' },
    { type: 'tool_end', id: 'd1', ok: true, output: '第二次' },
  ];
  const c2 = compose(DUP);
  for (const [label, items] of [['增量', c2.svInc], ['重算', c2.svOne]]) {
    const ts = toolsOf(items);
    ok(ts.length === 1, '同一个 id 结束两次 → ' + label + '清单仍只有 1 张工具卡（不新增）',
      '实际 ' + ts.length + ' 条：' + J(ts));
    ok(ts.length === 1 && ts[0].status === 'ok' && ts[0].output === '第二次',
      '同一个 id 结束两次 → ' + label + '清单是就地更新（状态 ok、结果取最后一次）',
      '实际：' + J(ts[0]));
  }
  ok(J(c2.svInc) === J(c2.svOne), '同一个 id 结束两次 → 服务端增量 == 从头重算', diffSummary(c2.svInc, c2.svOne));
}

console.log('\n三·二、小鲸一句话只许一个气泡（2026-11-10 主人报「说两遍」）');
{
  /* 现场：她一句话在事件流里是 start(空占位) → delta×N(拼字) → finish → whale(整句)。
   * 最后那条 whale 原来无条件 push 一条新 say，于是清单里两条一模一样的，
   * 屏幕就是「小鲸把同一句话说两遍」——刷新前后都在，不是前端重画的锅。
   * 这里把四种真实到达形态各钉一条，少一条都算复发。 */
  const SENT = '（尾鳍轻轻搭在地上，没动）没干啥，就在这儿待着。';
  const deltaProducer = SRV.match(/onDelta: \(chunk\) => \{\s*try \{\s*send\((\{ type: 'whale_delta'[^\n]+\})\);/);
  ok(Boolean(deltaProducer), '定位实际的小鲸流式事件生产者');
  const makeDelta = new Function('WHO', 'sessionId', 'isSpectator', 'chunk', `return (${deltaProducer[1]});`);
  const fragments = ['看看', '清单', '到哪', '一步'];
  const interleaved = [{ type: 'whale_stream_start', who: '小鲸' }];
  fragments.forEach((fragment, index) => {
    if (index) {
      const id = `whale-read-${index}`;
      interleaved.push({ type: 'tool_start', id, name: 'read_file' }, { type: 'tool_end', id, ok: true });
    }
    interleaved.push(makeDelta('小鲸', 'test', () => false, fragment));
  });
  const interleavedView = compose(interleaved);
  ok(interleavedView.svInc.find((item) => item.k === 'say')?.t === fragments.join(''), '小鲸四个碎片按顺序完整拼接');
  ok(interleavedView.svInc.filter((item) => item.k === 'tool' && item.status === 'ok').length === 3, '三张穿插的工具卡仍各自完成');
  const FLOWS = [
    ['工具卡穿插时，小鲸仍只有一个气泡', interleaved, 1],
    ['① 纯整句（没有流式）：只出一条', [{ type: 'whale', who: '小鲸', text: SENT }], 1],
    ['② start → delta 拼满 → finish → whale 整句：只出一条',
      [{ type: 'whale_stream_start', who: '小鲸' },
        { type: 'whale_delta', who: '小鲸', text: SENT.slice(0, 10) },
        { type: 'whale_delta', who: '小鲸', text: SENT.slice(10) },
        { type: 'whale_stream_finish', who: '小鲸', text: SENT },
        { type: 'whale', who: '小鲸', text: SENT }], 1],
    ['③ start → finish 直接给整句 → whale 整句：只出一条',
      [{ type: 'whale_stream_start', who: '小鲸' },
        { type: 'whale_stream_finish', who: '小鲸', text: SENT },
        { type: 'whale', who: '小鲸', text: SENT }], 1],
    ['④ 她真说了两句不一样的话：必须两条',
      [{ type: 'whale', who: '小鲸', text: '第一句。' },
        { type: 'whale', who: '小鲸', text: '第二句。' }], 2],
  ];
  for (const [name, evs, wantSay] of FLOWS) {
    const c = compose(evs);
    const incSay = (c.svInc || []).filter((x) => x && x.k === 'say').length;
    const oneSay = (c.svOne || []).filter((x) => x && x.k === 'say').length;
    ok(incSay === wantSay, name + ' → 增量清单 ' + wantSay + ' 条 say', '实际 ' + incSay);
    ok(oneSay === wantSay, name + ' → 重算清单 ' + wantSay + ' 条 say', '实际 ' + oneSay);
    ok(J(c.svInc) === J(c.svOne), name + ' → 服务端两份逐字相等', diffSummary(c.svInc, c.svOne));
  }
}

console.log('\n四、守卫：前端不许再长出第三份合成器');
{
  /* 【2026-11-09 收口后加】
   * 旧版最痛的一条是「同一条合并规则有好几份实现，各自算各自的账」——
   * 服务端两份、前端两份，段落划分稍有不同，屏幕上就是「跑着时三个气泡、刷新变两个」。
   * 换框架后前端那两份被删了，合成只发生在服务端。这条守卫就是**别再长回来**：
   *   · src-ui/ 里不许出现 itemsFromEvents / liveItemsFeed / buildLiveItems / appendLiveItem
   *   · 也不许有人手写「把 text 事件拼成段」那套逻辑（判据：出现 `k: 'text'` 这种构造）
   * 唯一算法是 buildMerged：它只做「清单 → 屏幕条目」，不再从事件流合成。
   */
  const SRC_UI = path.join(ROOT, 'src-ui');
  const files = fs.readdirSync(SRC_UI).filter((f) => /\.(jsx?|js)$/.test(f));
  const BANNED = ['itemsFromEvents', 'liveItemsFeed', 'buildLiveItems', 'appendLiveItem'];
  const found = [];
  const constructs = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(SRC_UI, f), 'utf8');
    for (const b of BANNED) {
      if (new RegExp('function\\s+' + b + '\\s*\\(').test(src)) found.push(f + ':' + b);
    }
    /* 手写合成器的特征：往 items 里 push 一个 {k:'text', t:...} 形状的新条目。
     * （liveToItems 是把**服务端已算好的**条目转成屏幕条目，它读 it.k === 'text'，
     *   不是自己构造，所以这条正则不会误伤。） */
    if (/\.push\(\s*\{\s*k\s*:\s*'text'/.test(src)) constructs.push(f);
  }
  ok(found.length === 0, '前端没有第二份「事件 → 条目」合成器（合成只在服务端）',
    '又长回来了：' + found.join(', '));
  ok(constructs.length === 0, '前端没有手写「把 text 拼成段」的逻辑', '命中：' + constructs.join(', '));
  /* 唯一算法：buildMerged 仍是「清单 + 历史 → 屏幕条目」的入口 */
  ok(/export function buildMerged\(/.test(fs.readFileSync(path.join(SRC_UI, 'items.js'), 'utf8')),
    '屏幕的唯一算法入口仍在（src-ui/items.js 的 buildMerged）');
}

console.log('\n五、经 React 唯一算法（buildMerged）之后：直播路径 == 刷新路径');
{
  /* 这就是「F5 前后必须是同一份」：同一串事件，
   * 直播路径拿 appendLiveItem 的 items，刷新路径拿 buildLiveItems 的 items，
   * 两条都喂给 buildMerged，屏幕上的条目必须逐字一样。 */
  let bad = 0;
  const cases = [];
  for (let s = 1; s <= 100; s++) {
    const evs = genEvents(s, 14 + (s % 20));
    const c = compose(evs);
    const live = screenOf(c.svInc);
    const fresh = screenOf(c.svOne);
    if (J(live.texts) !== J(fresh.texts)) {
      bad++;
      if (cases.length < 3) cases.push('seed=' + s + ' 直播=' + J(live.texts) + ' 刷新=' + J(fresh.texts));
    }
    /* 【别用 Set 判重】随机事件里本来就可能出现两段一模一样的文字
     * （比如两个 text 事件都是「QA」，中间隔了个工具 → 数据里就是两段同文）。
     * 那不是「画重了」，是数据本来就长这样。所以这里比的是**多重集**：
     * 屏幕上正文的数量与内容，必须与清单里的正文一条不差。 */
    const svTexts = textsOf(c.svInc);
    if (live.texts.length !== svTexts.length
      || J(live.texts.slice().sort()) !== J(svTexts.slice().sort())) {
      bad++;
      if (cases.length < 3) cases.push('seed=' + s + ' 屏幕=' + J(live.texts) + ' 清单=' + J(svTexts));
    }
  }
  ok(bad === 0, '100 串：直播路径 == 刷新路径，且每段只出现一次', cases.slice(0, 3).join('\n'));
}

console.log('\n六、屏幕段数 == 清单正文条数；同一份数据画 100 次一模一样');
{
  const evs = [];
  for (let n = 1; n <= 60; n++) {
    evs.push({ type: 'text', text: n + '.' });
    if (n % 5 === 0) { evs.push({ type: 'tool_start', id: 'c' + n, name: 'run_command', args: '{}' }); evs.push({ type: 'tool_end', id: 'c' + n, ok: true, output: '' }); }
    if (n % 17 === 0) evs.push({ type: 'done' });
  }
  const c = compose(evs);
  ok(J(c.svInc) === J(c.svOne), '60 段正文 + 12 次工具 + 3 次轮末：服务端两份相等', diffSummary(c.svInc, c.svOne));
  const nText = textsOf(c.svInc).length;
  const scr = screenOf(c.svInc);
  ok(scr.asst.length === nText, '屏幕 assistant 气泡数 == 清单正文条数（' + nText + '）',
    '屏幕 ' + scr.asst.length + ' / 清单 ' + nText);
  const first = J(scr.texts);
  let same = true;
  for (let i = 0; i < 100; i++) if (J(screenOf(c.svInc).texts) !== first) { same = false; break; }
  ok(same, '同一份清单画 100 次，屏幕内容完全一样（幂等）');
  ok(scr.texts.join('') === textsOf(c.svInc).join(''), '屏幕上正文一个字不丢、顺序不乱');
}

console.log('\n七、插话位置：消息1 → 插话 → 消息2（主人钦点的形态）');
{
  /* 主人 2026-11-10 的原话：「消息1，调用工具，在插话预发送阶段【直接发送】后
   * 并将插话显示在这个位置，收到插话内容然后消息2，调用工具」。
   * 这里钉死三件事：
   *   ① 服务端两份实现都产出 k:'user' 条目（增量 == 从头重算）
   *   ② 插话是独立分段线，不并进她正在说的正文
   *   ③ 屏幕顺序：她消息1 → 工具 → 插话 → 她消息2 → 工具
   */
  const STEER = [
    { type: 'text', text: '消息1' },
    { type: 'tool_start', id: 't1', name: 'run_command', args: '{}' },
    { type: 'tool_end', id: 't1', ok: true, output: 'o' },
    { type: 'steer', text: '插一句：先跑这个', ts: 1700000000000 },
    { type: 'text', text: '消息2' },
    { type: 'tool_start', id: 't2', name: 'run_command', args: '{}' },
    { type: 'tool_end', id: 't2', ok: true, output: 'o' },
  ];
  const c = compose(STEER);
  ok(J(c.svInc) === J(c.svOne), '插话：服务端增量 == 从头重算', diffSummary(c.svInc, c.svOne));
  ok(kindsOf(c.svInc) === 'text,tool,user,text,tool', '种类顺序：正文1 → 工具 → 插话(user) → 正文2 → 工具', kindsOf(c.svInc));
  /* 【2026-11-16 晚·口径跟主人新要求走：工具前那两段都是过程话，不上屏】
   * 这段夹具里「消息1」后面跟工具、「消息2」后面也跟工具 —— 按新规矩两段都是
   * 过程旁白（只她自己可见）。所以屏幕上只剩那颗插话气泡。
   * 顺序仍然钉着：钉在**清单**（kindsOf）上，而不是屏幕上不再出现的东西。 */
  ok(textsOf(c.svInc).join('|') === '消息1|消息2', '过程话有正文就照常显示（最终口径）', textsOf(c.svInc).join('|'));

  /* 屏幕顺序：把清单当直播跑一遍 buildMerged，取出「正文 / 插话」的先后 */
  const scr = screenOf(c.svInc);
  const seq = (scr.res.items || [])
    .filter((x) => x && (x.kind === 'assistant' || (x.kind === 'user' && x.steer)))
    .map((x) => (x.kind === 'assistant' ? 'A:' + (x.bubbles || []).join('') : 'U:' + String(x.text || '')));
  ok(J(seq) === J(['A:消息1', 'U:插一句：先跑这个', 'A:消息2']),
    '屏幕顺序：消息1 → 插话 → 消息2（过程话照常画）', J(seq));
  ok(scr.res.items.filter((x) => x && x.kind === 'user' && x.steer).length === 1,
    '插话在屏幕上恰好一颗气泡（不双画）');
}

console.log('\n八、历史（跑完 / F5 之后的柜子）：并行工具按 tool_call_id 配对，不多不少');
{
  /* 主人截图那柜子是**跑完之后**的画面 —— 历史里的工具卡不走 appendLiveItem，
   * 走 publicSession 的 toolListOf：拿这条 assistant 消息自己的 tool_calls，
   * 逐个去 toolResults（role:'tool' 消息按 tool_call_id 建的 Map）里取结果。
   * 它天然是按 id 配的，不存在「只看最后一张」那种错配；
   * 但这正是「历史里并行工具会不会重复 / 漏结果」的关口，钉一条回归守住。 */
  const tl = new Function('TOOL_ARGS_MAX', 'TOOL_OUT_MAX',
    grab(SRV, 'toolListOf') + '\n' + grab(SRV, 'clipTool') + '\nreturn toolListOf;')(600, 3000);
  const ASST = {
    role: 'assistant', content: null,
    tool_calls: [
      { id: 'pA', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } },
      { id: 'pB', function: { name: 'read_file', arguments: '{"path":"b.txt"}' } },
    ],
  };
  const tools = tl(ASST, new Map([['pA', 'A 的内容'], ['pB', 'B 的内容']]));
  ok(tools.length === 2, '历史：一条 assistant 里并行两个工具 → 恰好 2 张卡', '实际 ' + tools.length + ' 条：' + J(tools));
  ok(J(tools.map((x) => x.id)) === J(['pA', 'pB']), '历史：两张卡的 id 各一份、顺序照 tool_calls', J(tools.map((x) => x.id)));
  ok(tools.every((x) => x.ok === true), '历史：两张卡都拿到结果（ok=true，不冒充没跑完）', J(tools.map((x) => x.ok)));
  ok(tools.map((x) => x.output).join('|') === 'A 的内容|B 的内容',
    '历史：每张卡配的是**自己**的结果（不串台、不吞掉后一个）', J(tools.map((x) => x.output)));

  /* 历史清单 → 屏幕：柜子里必须正好 2 张 */
  const snap = {
    sid: 'qa', turns: [{ role: 'assistant', text: '', rewindId: 3, ts: 0, tools, out: [], workers: [] }],
    live: null, pendingUser: null, notes: [], windowStart: 0,
  };
  const st = (buildMerged(snap).items || []).filter((x) => x && x.kind === 'tool');
  ok(st.length === 2, '历史 → 屏幕也恰好 2 张工具卡', '屏幕 ' + st.length + ' 张：' + J(st.map((x) => x.id + ':' + x.status)));
  ok(st.every((x) => x.status === 'ok'), '历史 → 屏幕两张都是【完成】', J(st.map((x) => x.status)));
  ok(st.map((x) => x.output).join('|') === 'A 的内容|B 的内容', '历史 → 屏幕每张显示自己的结果');

  /* 反向：那一轮被打断，B 的结果没落盘 → 仍然 2 张卡，B 标「没跑完」而不是冒充失败 */
  const tools2 = tl(ASST, new Map([['pA', 'A 的内容']]));
  ok(tools2.length === 2 && tools2[1].ok === null && tools2[1].output === '',
    '历史：B 的结果没落盘 → 卡还在，标「没跑完」（ok=null），不冒充失败、不消失',
    J(tools2));
}

console.log('\n八·二、助手思考点击切换的数据契约');
{
  const history = buildMerged({
    sid: 'reasoning-history',
    turns: [{ role: 'assistant', text: '最终答复', reasoning: '先检查条件，再推导结果。', turn: 'r1', rewindId: 2 }],
    live: null, pendingUser: [], notes: [], windowStart: 0,
  }).items;
  const assistant = history.find((item) => item.kind === 'assistant');
  ok(assistant?.reasoning === '先检查条件，再推导结果。', '历史 reasoning 随助手回复输出');
  ok(history.every((item) => item.kind !== 'think'), '有正文的历史回复不再单独显示 think 行');

  const live = screenOf([
    { k: 'think', t: '先确认输入，再组织答复。' },
    { k: 'text', t: '直播回复正文' },
  ]);
  ok(live.asst.length === 1 && live.asst[0].reasoning === '先确认输入，再组织答复。', '直播 think 合并到后续助手回复');
  ok(live.res.items.every((item) => item.kind !== 'think'), '直播有正文时不产生独立 think 行');
  ok(live.asst[0]?.bubbles?.join('') === '直播回复正文', '切换思考视图不改动回复正文');
}

console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
process.exit(fail ? 1 : 0);

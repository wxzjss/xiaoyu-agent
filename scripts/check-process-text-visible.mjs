#!/usr/bin/env node
/**
 * check-process-text-visible —— #825 B线 / #824 P0-1「默认显示过程正文，显式闭嘴开关才隐藏」门禁
 *
 * 覆盖：
 *  ① 行为层（真跑 items.js buildMerged）：_process / process 历史与 live 混合清单默认全部显示且不重复；
 *     localStorage 'xy.quietProcess'='1' 或 __xyQuietProcess=true 开启闭嘴开关后隐藏；_sysNote/sysNote 两档均不上屏。
 *  ② SysNote.jsx 真渲染（esbuild 临时打包 + react-dom/server renderToStaticMarkup）：同口径显隐。
 *  ③ 源码层：server.mjs 两处、agent.mjs 一处、items.js 两处、SysNote.jsx 共五处新口径 + _sysNote 老闸不回归。
 *  ④ 运行层：public/ui/log.bundle.js 含新口径，且与 data/code/public/ui、data/public/ui 两份 sha256 完全一致。
 *  ⑤ chat.js 同轮/跨轮重复正文 lastText 对账：少一次计数不误清 live，补齐后完成交接（#799/#804 不破坏）。
 *  ⑥ 加 --live：_test-instance.mjs 隔离实例 + 真无头浏览器 CDP 验证「正文→tool_start→正文→done」全程可见、
 *     刷新后可见、旧 _process:true 历史默认可见、_sysNote 不上屏，【测试会话】用完列表核对删除、临时目录清干净。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { existsSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WITH_LIVE = process.argv.includes('--live');
let pass = 0;
let fail = 0;
const ok = (cond, label, detail) => {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; console.log('FAIL  ' + label + (detail !== undefined ? ' :: ' + String(detail).slice(0, 1200) : '')); }
};

/* ── Node 环境 window / localStorage 垫片（items.js -> store.js 与 chat.js 共用） ── */
const memStore = new Map();
const noop = () => {};
const classList = { toggle: noop, add: noop, remove: noop, contains: () => false };
if (!globalThis.window) globalThis.window = globalThis;
if (!globalThis.document) {
  globalThis.document = {
    getElementById: () => ({ classList }),
    createElement: () => ({ classList, style: {} }),
    querySelectorAll: () => [],
    addEventListener: noop,
  };
}
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: (k) => (memStore.has(String(k)) ? memStore.get(String(k)) : null),
    setItem: (k, v) => { memStore.set(String(k), String(v)); },
    removeItem: (k) => { memStore.delete(String(k)); },
  };
}
window.addEventListener = window.addEventListener || noop;
window.removeEventListener = window.removeEventListener || noop;
window.dispatchEvent = window.dispatchEvent || (() => true);
window.__xyQuietProcess = false;
localStorage.removeItem('xy.quietProcess');

const itemsMod = await import(pathToFileURL(join(ROOT, 'src-ui', 'items.js')).href);

/* ── ① buildMerged 行为层 ── */
console.log('── ① buildMerged 行为层（默认显示 / 闭嘴隐藏 / _sysNote 两档不画） ──');
const P_HIST_A = '历史过程旁白甲';
const P_HIST_B = '历史过程旁白乙';
const P_LIVE_A = '直播过程旁白甲';
const P_FINAL = '最终汇报正文';
const SN_USER = '量线程序注记绝不可见';
const SN_ASSIST = '停止注记绝不可见';

const histTurns = [
  { role: 'user', text: '帮我干活', rewindId: 0, turn: 'TH1' },
  { role: 'assistant', text: P_HIST_A, _process: true, turn: 'TH1', tools: [{ id: 't1', name: 'note', args: '{}', output: 'ok', ok: true }] },
  { role: 'assistant', text: P_HIST_B, process: true, turn: 'TH1', tools: [{ id: 't2', name: 'note', args: '{}', output: 'ok', ok: true }] },
  { role: 'user', text: SN_USER, sysNote: true, rewindId: 3 },
  { role: 'assistant', text: SN_ASSIST, sysNote: true, rewindId: 4 },
  { role: 'assistant', text: P_FINAL, turn: 'TH1', rewindId: 5 },
];
const liveOnly = {
  sid: 'proc-live-test',
  turns: [{ role: 'user', text: '帮我干活', rewindId: 0, turn: 'TL1' }],
  live: {
    running: true,
    turnId: 'TL1',
    startedAt: 1000,
    items: [
      { k: 'text', t: P_LIVE_A, process: true },
      { k: 'tool', id: 'lt1', name: 'note', args: '{}', status: 'ok', output: 'ok' },
      { k: 'text', t: P_FINAL },
    ],
  },
  pendingUser: [],
  notes: [],
};
const snapHist = { sid: 'proc-hist-test', turns: histTurns, live: null, pendingUser: [], notes: [] };
const flatTexts = (r) => (r.items || []).flatMap((x) => [String(x.text || ''), ...(Array.isArray(x.bubbles) ? x.bubbles.map(String) : [])]);
const countHas = (r, s) => flatTexts(r).filter((t) => t.includes(s)).length;

const hOff = itemsMod.buildMerged(snapHist);
const lOff = itemsMod.buildMerged(liveOnly);
ok(countHas(hOff, P_HIST_A) === 1 && countHas(hOff, P_HIST_B) === 1, '默认开关关：历史 _process / process 正文各出现 1 次（旧 _process 恢复）');
ok(countHas(lOff, P_LIVE_A) === 1 && countHas(lOff, P_FINAL) === 1, '默认开关关：直播 process:true 正文与收尾正文各出现 1 次');
ok(hOff.items.filter((x) => x.kind === 'tool').length === 2 && lOff.items.filter((x) => x.kind === 'tool').length === 1,
  '默认开关关：工具条目照常排布');
{
  const kinds = lOff.items.map((x) => x.kind);
  ok(kinds.indexOf('assistant') < kinds.indexOf('tool'), '直播正文排在紧随的工具卡之前（顺序不乱）');
}
ok(countHas(hOff, SN_USER) === 0 && countHas(hOff, SN_ASSIST) === 0, '默认开关关：sysNote/_sysNote 注记不上屏');

localStorage.setItem('xy.quietProcess', '1');
ok(itemsMod.isQuietProcessEnabled() === true, 'localStorage xy.quietProcess=1 被识别为闭嘴开关开');
const hOn = itemsMod.buildMerged(snapHist);
const lOn = itemsMod.buildMerged(liveOnly);
ok(countHas(hOn, P_HIST_A) === 0 && countHas(hOn, P_HIST_B) === 0 && countHas(lOn, P_LIVE_A) === 0,
  '显式开闭嘴开关：历史+直播 process 正文隐藏');
ok(countHas(hOn, P_FINAL) === 1 && countHas(lOn, P_FINAL) === 1 && hOn.items.filter((x) => x.kind === 'tool').length === 2,
  '显式开闭嘴开关：最终汇报与工具卡不受影响');
ok(countHas(hOn, SN_USER) === 0 && countHas(hOn, SN_ASSIST) === 0, '开闭嘴开关：_sysNote/sysNote 仍不上屏');

localStorage.removeItem('xy.quietProcess');
window.__xyQuietProcess = true;
ok(itemsMod.isQuietProcessEnabled() === true && countHas(itemsMod.buildMerged(liveOnly), P_LIVE_A) === 0,
  'window.__xyQuietProcess=true 同样触发隐藏');
window.__xyQuietProcess = false;
ok(itemsMod.isQuietProcessEnabled() === false && countHas(itemsMod.buildMerged(liveOnly), P_LIVE_A) === 1,
  '关闭开关后立即恢复显示');

/* ── ② SysNote.jsx 真渲染 ── */
console.log('── ② SysNote.jsx 真渲染口径 ──');
const tmpSysnote = join(ROOT, 'scripts', '.tmp-sysnote-gate-' + process.pid + '.mjs');
try {
  const { build } = await import('esbuild');
  const out = await build({
    entryPoints: [join(ROOT, 'src-ui', 'SysNote.jsx')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom'],
    logLevel: 'silent',
  });
  writeFileSync(tmpSysnote, out.outputFiles[0].text, 'utf8');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const SysNote = (await import(pathToFileURL(tmpSysnote).href)).default;
  window.__xyQuietProcess = false;
  const sOff = renderToStaticMarkup(createElement(SysNote, { it: { process: true, text: 'SysNote兜底过程话' } }));
  window.__xyQuietProcess = true;
  const sOn = renderToStaticMarkup(createElement(SysNote, { it: { process: true, text: 'SysNote兜底过程话' } }));
  const sReal = renderToStaticMarkup(createElement(SysNote, { it: { text: '连接断了一下' } }));
  ok(sOff.includes('SysNote兜底过程话'), 'SysNote：开关关时 process 兜底不隐藏');
  ok(sOn === '', 'SysNote：开关开时 process 返回 null');
  ok(sReal.includes('连接断了一下'), 'SysNote：真系统提示照常显示');
} catch (e) {
  ok(false, 'SysNote 渲染探针执行', e?.stack || e);
} finally {
  try { if (existsSync(tmpSysnote)) unlinkSync(tmpSysnote); } catch {}
  ok(!existsSync(tmpSysnote), 'SysNote 临时打包文件已删除', tmpSysnote);
}

/* ── ③ 源码层五处 + _sysNote 闸 ── */
console.log('── ③ 源码层五处与 _sysNote 过滤闸 ──');
const serverSrc = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
const agentSrc = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');
const itemsSrc = readFileSync(join(ROOT, 'src-ui', 'items.js'), 'utf8');
const sysnoteSrc = readFileSync(join(ROOT, 'src-ui', 'SysNote.jsx'), 'utf8');
const chatSrc = readFileSync(join(ROOT, 'public', 'ui', 'chat.js'), 'utf8');

ok(/if \(pv && pv\.k === 'text'\) pv\.process = true;/.test(serverSrc) && serverSrc.includes('显式「闭嘴开关」isQuietProcessEnabled()'),
  'server.mjs:tool_start 保留语义标记且注明由显式闭嘴开关决定显隐');
ok(/\.\.\.\(m\._process === true \? \{ process: true \} : \{\}\)/.test(serverSrc) && /_process:true 消息在默认口径下同样恢复/.test(serverSrc),
  'server.mjs:publicSession 投影 process 标记且注明默认恢复显示');
ok(/\.\.\.\(String\(text \|\| ''\)\.trim\(\) \? \{ \_process: true \} : \{\}\)/.test(agentSrc) && agentSrc.includes('选「落盘保留字段、展示默认不按它隐藏」'),
  'agent.mjs:3224 数据语义 _process 保留、展示策略独立');
ok(itemsSrc.includes('if ((turn._process === true || turn.process === true) && isQuietProcessEnabled())'),
  'items.js 历史 process 过滤已改为显式闭嘴开关');
ok(itemsSrc.includes('if ((it.process === true || it._process === true) && isQuietProcessEnabled())'),
  'items.js 直播 process 过滤已改为显式闭嘴开关');
ok(sysnoteSrc.includes("import { isQuietProcessEnabled } from './items.js'")
  && sysnoteSrc.includes('if ((it.process === true || it._process === true) && isQuietProcessEnabled()) return null;'),
  'SysNote.jsx 与 items.js 同一 isQuietProcessEnabled 开关');
ok(itemsSrc.includes('if (turn.role === \'system\' || turn.context || turn.sysNote) return out;')
  && itemsSrc.includes('if (turn.role === \'assistant\' && turn.sysNote) return out;')
  && itemsSrc.includes('if (turn.role === \'user\' && turn.sysNote) return out;'),
  'items.js _sysNote/sysNote 三处过滤原样未动');
ok((serverSrc.match(/m\.role === 'assistant' && m\._sysNote === true && m\.note !== true\) continue;/g) || []).length >= 2
  && serverSrc.includes("if (m.role === 'user' && !m._sysNote) {"),
  'server.mjs _sysNote publicSession/csum 过滤原样未动');

/* ── ④ 运行层 bundle 三份 sha256 ── */
console.log('── ④ 运行层 bundle 与三份 sha256 ──');
const appData = process.env.APPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
const dataRoot = join(appData, '小鱼Agent', 'data');
const bundlePaths = [
  join(ROOT, 'public', 'ui', 'log.bundle.js'),
  join(dataRoot, 'code', 'public', 'ui', 'log.bundle.js'),
  join(dataRoot, 'public', 'ui', 'log.bundle.js'),
];
const hashes = [];
for (const p of bundlePaths) {
  const buf = existsSync(p) ? readFileSync(p) : null;
  hashes.push(buf ? { sha: createHash('sha256').update(buf).digest('hex'), size: buf.length, has: buf.includes('xy.quietProcess') && buf.includes('isQuietProcessEnabled') } : null);
}
ok(hashes.every(Boolean), '三份 bundle 都存在');
ok(hashes.every((h) => h && h.has), '三份 bundle 均含新口径（xy.quietProcess + isQuietProcessEnabled）');
ok(hashes[0] && hashes[1] && hashes[2]
  && hashes[0].sha === hashes[1].sha && hashes[0].sha === hashes[2].sha,
  '三份 bundle sha256 全等',
  hashes.map((h) => h ? h.sha.slice(0, 16) + '/' + h.size : 'null').join(' vs '));
console.log('  sha256[0:16]=' + (hashes[0]?.sha.slice(0, 16) || '') + ' bytes=' + hashes[0]?.size);

/* ── ⑤ chat.js lastText 同轮/跨轮重复正文对账 ── */
console.log('── ⑤ chat.js lastText 重复正文对账行为 ──');
window.sessionId = 'S-PROC';
window.__switchGen = 0;
window.picked = new Set();
window.attachments = [];
window.turnsInFlight = new Map();
window.sessionsCache = [];
window.sessList = { classList, appendChild: noop };
window.sessHint = null;
window.leaveBulkIfEmpty = noop;
window.paintSessNow = noop;
window.paintMemoryFlag = noop;
window.loadPendingQueue = noop;
window.closeSessPanel = noop;
window.syncSendBtn = noop;
window.showSending = noop;
window.hideSending = noop;
window.hidingSendingSafe = noop;
window.releaseComposer = noop;
window.refreshSessions = async () => {};
window.fetchTimed = async () => ({ text: async () => '{}' });
window.loadTopCfg = async () => {};

const realFetch = globalThis.fetch;
const chatMod = await import(pathToFileURL(join(ROOT, 'public', 'ui', 'chat.js')).href + '?proc-gate=1');
window.__logState.sid = 'S-PROC';
let historyPayload = [];
globalThis.fetch = async (url) => {
  if (String(url).startsWith('/api/chat/live?')) {
    return { ok: true, json: async () => ({ sessionId: 'S-PROC', running: false, items: [] }) };
  }
  if (String(url) === '/api/sessions/select') {
    return { ok: true, json: async () => ({ session: { id: 'S-PROC', turns: historyPayload } }) };
  }
  throw new Error('unexpected fetch ' + url);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, label, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (cond()) return;
    await sleep(100);
  }
  throw new Error('超时等待：' + label);
}

try {
  const endedDup = {
    sessionId: 'S-PROC',
    running: false,
    turnId: 'T-dup',
    startedAt: 100,
    items: [
      { k: 'text', t: '同一段过程话' },
      { k: 'tool', id: 'd1' },
      { k: 'text', t: '同一段过程话' },
    ],
  };
  chatMod.logSetLive('S-PROC', { ...endedDup, running: true });
  // 历史只有第一份同文（seq18 落盘、seq68 未落盘）+ 上轮也有一句同文
  historyPayload = [
    { role: 'user', text: '上上轮问', turn: 'T-old' },
    { role: 'assistant', text: '同一段过程话', turn: 'T-old' },
    { role: 'user', text: '本轮提问', turn: 'T-dup' },
    { role: 'assistant', text: '同一段过程话', turn: 'T-dup' },
  ];
  assert.equal(await chatMod.settleLiveHistory('S-PROC', endedDup), true);
  ok(window.__logState.live?.awaitingHistory === true,
    '同轮第二份同文未落盘时不得被第一份同文顶包提前清 live');
  historyPayload = [...historyPayload, { role: 'assistant', text: '同一段过程话', turn: 'T-dup' }];
  await waitFor(() => window.__logState.live === null, '第二份同文落盘后自排重试完成交接');
  ok(window.__logState.turns?.filter((t) => t.role === 'assistant' && t.text === '同一段过程话').length === 3,
    '两份本轮同文补齐后正常交接（含上轮共 3 条同文历史），不丢正文');

  // turnId 尚未出现在历史任何条目里时，不得拿上一轮同文交账
  const endedCross = {
    sessionId: 'S-PROC', running: false, turnId: 'T-new-cross', startedAt: 200,
    items: [{ k: 'text', t: '上轮也说过' }],
  };
  chatMod.logSetLive('S-PROC', { ...endedCross, running: true });
  historyPayload = [
    { role: 'user', text: '旧问' },
    { role: 'assistant', text: '上轮也说过' },
  ];
  assert.equal(await chatMod.settleLiveHistory('S-PROC', endedCross), true);
  ok(window.__logState.live?.awaitingHistory === true, '本轮 turnId 未进历史时跨轮旧同文不顶包');
  historyPayload = [...historyPayload, { role: 'user', text: '新问', turn: 'T-new-cross' }, { role: 'assistant', text: '上轮也说过', turn: 'T-new-cross' }];
  await waitFor(() => window.__logState.live === null, '本轮同文落盘后交接');
  ok(chatSrc.includes('countOccur(scopedText, lastText)') && chatSrc.includes('steerLanded &&'),
    'chat.js 对账计数判据源码在册且保留 steerLanded（#804）');
} catch (e) {
  ok(false, 'chat.js 重复正文对账行为段', e?.stack || e);
}

/* ── ⑥ --live 隔离实例真机验证 ── */
async function runLiveIsolated() {
  console.log('── ⑥ 隔离实例 + 无头浏览器真机 DOM 验证 ──');
  const { startIsolated, waitPageHome } = await import('./_test-instance.mjs');
  const { connect } = await import('./_cdp-connect.mjs');

  const TEXT_A = '过程正文探针甲' + Date.now();
  const TEXT_B = '最终正文探针乙' + Date.now();
  const LEGACY_TEXT = '旧历史过程正文探针丙' + Date.now();
  const SN_USER_M = '量线探针绝不上屏' + Date.now();
  const SN_ASSIST_M = '停止注记绝不上屏' + Date.now();
  const LIVE_PROMPT = '请执行过程正文显隐探针任务' + Date.now();

  const mockT0 = Date.now();
  const mockEvents = [];
  let releaseSecond = () => {};
  let secondReleaseReason = '';
  const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
  let secondModelCalled = false;

  const sse = (res, chunks, finishReason) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    for (const delta of chunks) {
      res.write('data: ' + JSON.stringify({ id: 'proc-mock', choices: [{ index: 0, delta }] }) + '\n\n');
    }
    res.write('data: ' + JSON.stringify({
      id: 'proc-mock', choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    }) + '\n\ndata: [DONE]\n\n');
    res.end();
  };

  const mock = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'proc-mock' }] }));
      return;
    }
    let raw = '';
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch {}
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const isTarget = msgs.some((m) => m.role === 'user' && String(m.content || '').includes(LIVE_PROMPT));
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (!isTarget || !hasTools) {
      sse(res, [{ role: 'assistant', content: '好的。' }], 'stop');
      return;
    }
    const procToolResults = msgs.filter((m) => m.role === 'tool' && String(m.tool_call_id || '').startsWith('call_proc_')).length;
    if (procToolResults === 0) {
      // 第一段：先出正文（分两帧），再发 tool_calls → 服务端会把紧邻正文标 process:true
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write('data: ' + JSON.stringify({ id: 'proc-mock', choices: [{ index: 0, delta: { role: 'assistant', content: TEXT_A.slice(0, 6) } }] }) + '\n\n');
      await sleep(120);
      res.write('data: ' + JSON.stringify({ id: 'proc-mock', choices: [{ index: 0, delta: { content: TEXT_A.slice(6) } }] }) + '\n\n');
      await sleep(120);
      res.write('data: ' + JSON.stringify({
        id: 'proc-mock',
        choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_proc_1', type: 'function', function: { name: 'note', arguments: '{"action":"view"}' } }] } }],
      }) + '\n\n');
      res.write('data: ' + JSON.stringify({
        id: 'proc-mock', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
      }) + '\n\ndata: [DONE]\n\n');
      res.end();
      return;
    }
    // 第二段：挂起直到真机断言完成（最多等 20s 兜底），再发收尾正文
    secondModelCalled = true;
    mockEvents.push({ t: Date.now() - mockT0, ev: 'step1-enter', tcids: msgs.filter((m) => m.role === 'tool').map((m) => m.tool_call_id) });
    await Promise.race([secondGate.then(() => { secondReleaseReason = 'gate'; }), sleep(60000).then(() => { if (!secondReleaseReason) secondReleaseReason = 'timeout60s'; })]);
    const releasedBy = secondReleaseReason || 'timeout60s';
    mockEvents.push({ t: Date.now() - mockT0, ev: 'step1-send', releasedBy, aborted: res.destroyed });
    sse(res, [{ role: 'assistant', content: TEXT_B }], 'stop');
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const modelBase = 'http://127.0.0.1:' + mock.address().port + '/v1';

  let inst = null;
  let cdp = null;
  const sids = [];
  const api = async (path, opt = {}) => {
    const r = await fetch(inst.base + path, {
      headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) },
      ...opt,
    });
    const t = await r.text();
    let j = null;
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  const domProbe = () => {
    const root = document.getElementById('log');
    const bubbles = root ? Array.from(root.querySelectorAll('.msg.assistant .bubble')) : [];
    const visible = (el) => {
      const cs = getComputedStyle(el);
      return el.getClientRects().length > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    const texts = bubbles.filter(visible).map((el) => el.textContent || '');
    return {
      texts,
      allText: root ? (root.innerText || root.textContent || '') : '',
      sid: window.sessionId || '',
      running: Boolean(window.__logState?.live?.running),
      liveKinds: (window.__logState?.live?.items || []).map((i) => i.k + (i.process ? ':p' : '')),
      toolsDom: root ? root.querySelectorAll('details.tool, details.toolhub, .tool').length : 0,
    };
  };

  try {
    inst = await startIsolated({ browser: true });
    ok(true, '隔离实例与无头浏览器已启动', inst.base);

    const saved = await api('/api/models/save', {
      method: 'POST',
      body: JSON.stringify({ name: 'proc-mock', model: 'proc-mock', baseURL: modelBase, apiKey: 'qa-local' }),
    });
    const mid = saved.j?.model?.id;
    if (!mid) throw new Error('保存假模型失败: ' + saved.t.slice(0, 200));
    await api('/api/models/select', { method: 'POST', body: JSON.stringify({ id: mid }) });

    const created = await api('/api/sessions/new', {
      method: 'POST',
      body: JSON.stringify({ title: '【测试会话】', opening: false, agentIds: ['xiaoyu'] }),
    });
    const sid = created.j?.session?.id || created.j?.id;
    if (!sid) throw new Error('建【测试会话】失败: ' + created.t.slice(0, 200));
    sids.push(sid);

    // 注入旧历史：_process:true 旧正文 + user/assistant 两类 _sysNote 注记
    const sessFile = join(inst.dataDir, '.state', 'sessions', sid + '.json');
    const sessRaw = JSON.parse(readFileSync(sessFile, 'utf8'));
    sessRaw.messages.push(
      { role: 'user', content: '旧轮提问', at: 1700000000000 },
      { role: 'assistant', content: LEGACY_TEXT, _process: true, tool_calls: [{ id: 'old_tc_1', type: 'function', function: { name: 'note', arguments: '{"action":"view"}' } }], at: 1700000001000 },
      { role: 'tool', tool_call_id: 'old_tc_1', content: 'note ok', at: 1700000002000 },
      { role: 'assistant', content: '旧轮正式答复', at: 1700000003000 },
      { role: 'user', content: '（程序提示：' + SN_USER_M + '）', _sysNote: true, context: true, at: 1700000004000 },
      { role: 'assistant', content: SN_ASSIST_M, _sysNote: true, at: 1700000005000 },
    );
    sessRaw.updatedAt = Date.now();
    writeFileSync(sessFile, JSON.stringify(sessRaw), 'utf8');
    const future = new Date(Date.now() + 5000);
    utimesSync(sessFile, future, future);

    const sel = await api('/api/sessions/select', { method: 'POST', body: JSON.stringify({ id: sid }) });
    const procTurn = (sel.j?.session?.turns || []).find((t) => t.text === LEGACY_TEXT);
    ok(procTurn?.process === true, '真接口投影旧历史 turn 仍带 process:true 语义标记（数据与展示分离）');

    cdp = await connect({ port: inst.cdpPort, match: inst.base, tries: 30, gapMs: 500 });
    await waitPageHome(cdp, { timeoutMs: 60000, label: '首屏就绪' });
    await cdp.eval('await window.__xySwitch(' + JSON.stringify(sid) + '); return true;');

    const pollUntil = async (fn, label, timeoutMs = 30000) => {
      const t0 = Date.now();
      let last = null;
      while (Date.now() - t0 < timeoutMs) {
        last = await cdp.eval('return (' + domProbe.toString() + ')();');
        if (fn(last)) return last;
        await sleep(200);
      }
      throw new Error(label + ' 超时，最后现场=' + JSON.stringify(last).slice(0, 600));
    };

    const legacyDom = await pollUntil((d) => d.sid === sid && d.allText.includes(LEGACY_TEXT), '旧 _process 正文上屏');
    ok(legacyDom.texts.some((t) => t.includes(LEGACY_TEXT)), '真机 DOM：旧落盘 _process:true 历史正文默认可见');
    ok(!legacyDom.allText.includes(SN_USER_M) && !legacyDom.allText.includes(SN_ASSIST_M),
      '真机 DOM：_sysNote（user 量线 / assistant 停止）均不出现');

    // 显式开闭嘴开关（localStorage）后刷新 → 旧 _process 也隐藏；关掉再恢复
    await cdp.eval("localStorage.setItem('xy.quietProcess', '1'); location.reload(); return true;");
    await sleep(1200);
    cdp.close();
    cdp = await connect({ port: inst.cdpPort, match: inst.base, tries: 30, gapMs: 500 });
    await waitPageHome(cdp, { timeoutMs: 60000, label: '闭嘴模式刷新' });
    await cdp.eval('if (window.sessionId !== ' + JSON.stringify(sid) + ') await window.__xySwitch(' + JSON.stringify(sid) + '); return true;');
    const onDom = await pollUntil((d) => d.sid === sid && d.allText.includes('旧轮正式答复'), '闭嘴档旧历史载入');
    ok(!onDom.allText.includes(LEGACY_TEXT) && !onDom.allText.includes(SN_ASSIST_M),
      '真机 DOM：显式开闭嘴开关后旧 process 正文隐藏且 _sysNote 仍不出现');

    await cdp.eval("localStorage.removeItem('xy.quietProcess'); location.reload(); return true;");
    await sleep(1200);
    cdp.close();
    cdp = await connect({ port: inst.cdpPort, match: inst.base, tries: 30, gapMs: 500 });
    await waitPageHome(cdp, { timeoutMs: 60000, label: '恢复默认档' });
    await cdp.eval('if (window.sessionId !== ' + JSON.stringify(sid) + ') await window.__xySwitch(' + JSON.stringify(sid) + '); return true;');
    await pollUntil((d) => d.sid === sid && d.allText.includes(LEGACY_TEXT), '恢复默认档后旧正文回来');

    // 真跑「正文 → tool_start → 正文 → done」
    // 注意 window.send() 内部会 await 整轮流结束，绝不能 await 它，否则把挂起窗口卡没
    const started = await cdp.eval(
      "const inp = document.getElementById('input'); inp.value = " + JSON.stringify(LIVE_PROMPT) + "; window.send(); return true;"
    );
    ok(started === true, '真机页面发出本轮消息（后台跑 send，不阻塞 CDP）');

    // 工具卡已出 + 直播清单已打 process:true 时，连续 5 拍（约 1s）正文气泡必须在 DOM 可见
    const firstLive = await pollUntil(
      (d) => d.liveKinds.some((k) => k.startsWith('text:p')) && d.toolsDom >= 1,
      '直播出现 process:true 正文与工具卡', 30000
    );
    ok(firstLive.liveKinds.includes('text:p'), '服务端 tool_start 前紧邻正文带 process:true 标记（#820 现场复现）');
    let consecutiveVisible = 0;
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const d = await cdp.eval('return (' + domProbe.toString() + ')();');
      const hits = d.texts.filter((t) => t.includes(TEXT_A)).length;
      if (hits === 1 && d.running) consecutiveVisible++;
      samples.push({ hits, running: d.running, liveKinds: d.liveKinds, toolsDom: d.toolsDom });
      await sleep(200);
    }
    ok(consecutiveVisible === 5, '工具卡出现后连续 5 拍正文气泡仍在 DOM 可见且不重复（不消失）',
      'okShots=' + consecutiveVisible + ' samples=' + JSON.stringify(samples) + ' mockEvents=' + JSON.stringify(mockEvents));

    releaseSecond();
    await sleep(100);
    ok(secondReleaseReason === 'gate', '第二段模型响应由本测试显式放行（非超时兜底），直播窗口真实可控');
    await pollUntil((d) => !d.running && d.liveKinds.length === 0 && d.allText.includes(TEXT_A) && d.allText.includes(TEXT_B),
      '收尾落盘交接完成且两段正文都在屏上', 45000);
    const sessAfter = JSON.parse(readFileSync(sessFile, 'utf8'));
    const procSaved = sessAfter.messages.find((m) => m.role === 'assistant' && String(m.content || '').includes(TEXT_A));
    ok(Boolean(procSaved && procSaved._process === true), '落盘 JSON 中该过程正文带 _process:true，展示与历史分离成立');

    // 刷新页面后再验证
    await cdp.eval('location.reload(); return true;');
    await sleep(1200);
    cdp.close();
    cdp = await connect({ port: inst.cdpPort, match: inst.base, tries: 30, gapMs: 500 });
    await waitPageHome(cdp, { timeoutMs: 60000, label: 'done 后刷新' });
    await cdp.eval('if (window.sessionId !== ' + JSON.stringify(sid) + ') await window.__xySwitch(' + JSON.stringify(sid) + '); return true;');
    const afterReload = await pollUntil(
      (d) => d.sid === sid && d.allText.includes(TEXT_B) && d.allText.includes(TEXT_A),
      '刷新后正文上屏', 30000
    );
    const countA = afterReload.texts.filter((t) => t.includes(TEXT_A)).length;
    const countB = afterReload.texts.filter((t) => t.includes(TEXT_B)).length;
    ok(countA === 1 && countB === 1, '刷新后过程正文与最终正文各 1 份、不重复', `countA=${countA} countB=${countB}`);
    ok(afterReload.allText.includes(LEGACY_TEXT) && !afterReload.allText.includes(SN_USER_M) && !afterReload.allText.includes(SN_ASSIST_M),
      '刷新后旧 _process 可见、_sysNote 两档均不上屏');
    ok(secondModelCalled, '第二段模型请求确实发出（完整两轮工具循环跑通）');
  } catch (e) {
    ok(false, '隔离实例真机验证异常', e?.stack || e);
  } finally {
    try { releaseSecond(); } catch {}
    if (cdp) { try { cdp.close(); } catch {} }
    if (inst) {
      // 先列名单再删【测试会话】，复核列表不存在
      try {
        const list = await api('/api/sessions');
        const all = list.j?.sessions || (Array.isArray(list.j) ? list.j : []);
        const targets = all.filter((s) => s && s.title === '【测试会话】');
        console.log('  待删【测试会话】名单: ' + JSON.stringify(targets.map((s) => s.id)));
        for (const s of targets) {
          await api('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ id: s.id }) }).catch(() => null);
        }
        for (const id of sids) {
          await api('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ id }) }).catch(() => null);
        }
        const afterList = await api('/api/sessions');
        const afterAll = afterList.j?.sessions || (Array.isArray(afterList.j) ? afterList.j : []);
        const left = afterAll.filter((s) => s && s.title === '【测试会话】');
        ok(left.length === 0, '会话列表中【测试会话】已全部删除复核不存在');
      } catch (e) {
        console.log('  会话删除清理告警: ' + String(e?.message || e));
      }
      const tmpDir = inst.dataDir;
      try { await inst.stop(); } catch (e) { console.log('  stop 异常: ' + String(e?.message || e)); }
      ok(!existsSync(tmpDir), '隔离实例临时目录已清干净（含回收站残留）', tmpDir);
    }
    try { mock.closeAllConnections?.(); mock.close(); } catch {}
  }
}

globalThis.fetch = realFetch;
if (WITH_LIVE) {
  await runLiveIsolated();
}

console.log('\nprocess-text-visible: ' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

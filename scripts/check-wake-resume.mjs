/**
 * 门禁：睡眠 / 休眠醒来后续跑（2026-11-25）
 *
 * 为什么要有这道门禁：这条链路没有一处会「报错」——
 *   · 检测器少挂一个 powerMonitor 事件 → 只是永远不续跑，安安静静；
 *   · 时间跳变二次确认被删掉 → 锁屏解锁就触发续跑，看起来「能用」，实际是误触发；
 *   · 续跑偷偷另写一套 → 跟开机续跑分叉，某天两边判据不一致，谁也发现不了；
 *   · 探活退避的上限被改成无限 → 醒来以后后台死循环打模型地址。
 * 这些都不会让测试变红，所以必须机器盯着。
 *
 * 做法分两层：
 *   ① 真跑：把 src/wake-resume.mjs 用假时钟 / 假依赖驱动，断言行为（不是看代码长啥样）；
 *   ② 静态接线：断言 electron/main.cjs 与 src/server.mjs 真的把它接上了。
 *      静态断言一律用「唯一标识串 → 下一个唯一标识串」切语义块，不用字符数切片
 *      （那等于把「当时文件有多长」写进判据，注释一改就红）。
 *
 * 纯 Node，不依赖测试框架。退出码非 0 = 有没过的。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
let total = 0;
const ok = (label, cond, extra) => {
  total += 1;
  if (cond) {
    pass += 1;
    console.log('  [OK]   ' + label);
  } else {
    console.log('  [FAIL] ' + label + (extra === undefined ? '' : '\n         ' + String(extra)));
  }
};

const mod = await import(pathToFileURL(path.join(ROOT, 'src/wake-resume.mjs')).href);
const {
  createWakeDetector, createWakeResumer, wakeStallMs,
  WAKE_HEARTBEAT_MS, WAKE_GAP_CONFIRM_MS, WAKE_STALL_DEFAULT_MS, WAKE_BACKOFF_MS,
} = mod;

/* ══════════════════════════════════════════════════════════════
   ① 检测器：只认「时间跳变」为真唤醒
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ① 唤醒检测：事件 + 时间跳变二次确认 ===');

const makeDetector = (opts = {}) => {
  let clock = 1_000_000;
  let beatFn = null;
  const wakes = [];
  const diags = [];
  const det = createWakeDetector({
    now: () => clock,
    setIntervalFn: (fn) => { beatFn = fn; return { unref() {} }; },
    clearIntervalFn: () => {},
    onWake: (info) => wakes.push(info),
    diagLog: (tag, msg) => diags.push(tag + ' ' + (msg || '')),
    ...opts,
  });
  return {
    det, wakes, diags,
    advance: (ms) => { clock += ms; },
    tick: () => { if (beatFn) beatFn(); },
    get clock() { return clock; },
  };
};

{
  const h = makeDetector();
  h.det.start();
  ok('心跳定时器挂上了（每 ' + WAKE_HEARTBEAT_MS + 'ms 一拍）',
    h.det.state().running === true && WAKE_HEARTBEAT_MS === 5000);

  /* 假唤醒：锁屏解锁，时间只走 2 秒 */
  h.advance(2000);
  h.tick();
  const fake = h.det.onResume();
  ok('假 resume（时间只走 2s）被拒，不触发续跑', fake === false && h.wakes.length === 0,
    'wakes=' + h.wakes.length);
  ok('假 resume 写了 wake-ignore:fake-resume 日志',
    h.diags.some((d) => d.includes('wake-ignore:fake-resume')));

  /* 真唤醒：时间跳 2 小时（心跳早该响过 1440 次，一次都没响） */
  h.advance(2 * 60 * 60 * 1000);
  const real = h.det.onResume();
  ok('真 resume（时间跳 2h）被接受并触发 onWake',
    real === true && h.wakes.length === 1,
    'wakes=' + h.wakes.length);
  ok('onWake 拿到的时间跳变 > 30s 确认阈值',
    h.wakes.length === 1 && h.wakes[0].gapMs >= WAKE_GAP_CONFIRM_MS,
    h.wakes.length ? JSON.stringify(h.wakes[0]) : 'n/a');
  ok('真唤醒写了 wake-detected 日志', h.diags.some((d) => d.includes('wake-detected')));
}

{
  /* 只收到 suspend、时间没跳 → 仍不算睡过（判据只认时间，防「睡了 0 秒」误报） */
  const h = makeDetector();
  h.det.start();
  h.det.onSuspend();
  h.advance(1000);
  h.tick();
  const r = h.det.onResume();
  ok('只收到 suspend 但时间没跳变 → 仍拒绝', r === false && h.wakes.length === 0);
  ok('suspend 事件本身有日志', h.diags.some((d) => d.includes('wake-suspend')));
}

/* ══════════════════════════════════════════════════════════════
   ② 续跑器：阈值可配 / 探活退避 / 只动睡死的 / 走已有 resume 路径
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ② 阈值可配（XY_WAKE_STALL_MS） ===');
ok('默认阈值 ' + WAKE_STALL_DEFAULT_MS + 'ms',
  wakeStallMs({}) === WAKE_STALL_DEFAULT_MS && WAKE_STALL_DEFAULT_MS === 60000);
ok('环境变量能改阈值', wakeStallMs({ XY_WAKE_STALL_MS: '1234' }) === 1234);
ok('非法值（0 / 负数 / 空）退回默认',
  wakeStallMs({ XY_WAKE_STALL_MS: '0' }) === WAKE_STALL_DEFAULT_MS
  && wakeStallMs({ XY_WAKE_STALL_MS: '-5' }) === WAKE_STALL_DEFAULT_MS
  && wakeStallMs({ XY_WAKE_STALL_MS: '' }) === WAKE_STALL_DEFAULT_MS);

console.log('\n=== ③ 探活 + 退避重试（有上限） ===');
ok('退避序列就是 5s / 15s / 45s',
  Array.isArray(WAKE_BACKOFF_MS) && WAKE_BACKOFF_MS.join(',') === '5000,15000,45000');

/** 造一个可控的续跑环境 */
function makeHarness(over = {}) {
  const NOW = 10_000_000;
  const runningTurns = new Map();
  const liveLogs = new Map();
  const calls = { resume: [], mark: [], aborts: [], sleeps: [], probes: 0, diags: [] };
  const sessions = new Map();

  const h = {
    runningTurns, liveLogs, sessions, calls,
    deps: {
      runningTurns,
      liveLogs,
      getSession: (sid) => sessions.get(sid) || null,
      markInterrupted: (info) => { calls.mark.push(info); return true; },
      resumeInterruptedTurn: async (sid) => { calls.resume.push(sid); return null; },
      refreshProbe: async () => {
        calls.probes += 1;
        const okNow = typeof over.probeOk === 'function' ? over.probeOk(calls.probes) : over.probeOk !== false;
        return okNow ? { ok: true, host: 'h', port: 1, ms: 5 } : { ok: false, reason: 'ECONNREFUSED' };
      },
      activeEndpoint: () => ({ baseURL: 'http://127.0.0.1:1', apiKey: 'k' }),
      diagLog: (tag, msg) => { calls.diags.push(tag + ' ' + (msg || '')); },
      sleep: async (ms) => { calls.sleeps.push(ms); },
      now: () => NOW,
      env: over.env || {},
    },
  };
  h.resumer = createWakeResumer(h.deps);
  h.NOW = NOW;
  return h;
}

{
  /* 探活一直不通：退避 3 次、探 4 次、不续跑 */
  const h = makeHarness({ probeOk: false });
  h.runningTurns.set('s1', { ac: { signal: { aborted: false }, abort() {} }, startedAt: h.NOW - 600000 });
  h.liveLogs.set('s1', { done: false, events: [{ type: 'text', at: h.NOW - 600000 }] });
  const r = await h.resumer.onWake({ gapMs: 7200000 });
  ok('探活不通 → 退避 3 次（共探 4 次）',
    h.calls.sleeps.length === 3 && h.calls.probes === 4,
    'sleeps=' + JSON.stringify(h.calls.sleeps) + ' probes=' + h.calls.probes);
  ok('退避时长就是 5s / 15s / 45s',
    h.calls.sleeps.join(',') === WAKE_BACKOFF_MS.join(','));
  ok('探活不通时一条都不续跑', r.ok === false && r.reason === 'offline' && h.calls.resume.length === 0);
  ok('退避写了「网络还没回来，第 N 次退避」',
    h.calls.diags.some((d) => d.includes('网络还没回来，第 1 次退避 5000ms'))
    && h.calls.diags.some((d) => d.includes('第 3 次退避 45000ms')),
    h.calls.diags.filter((d) => d.includes('退避')).join(' | '));
}

{
  /* 睡死的会话：静了 10 分钟、没有活的流 → 续跑，且走已有路径 */
  const h = makeHarness({ probeOk: true });
  const turn = {
    ac: { signal: { aborted: false }, abort() { h.calls.aborts.push('s1'); } },
    startedAt: h.NOW - 600000,
  };
  h.runningTurns.set('s1', turn);
  h.liveLogs.set('s1', { done: false, events: [{ type: 'text', at: h.NOW - 600000 }] });
  h.sessions.set('s1', { messages: [{ role: 'user', content: '帮我改' }, { role: 'assistant', content: '我先把这批改完' }] });

  const r = await h.resumer.onWake({ gapMs: 7200000 });
  ok('睡死的会话被续跑（走 resumeInterruptedTurn）',
    h.calls.resume.length === 1 && h.calls.resume[0] === 's1',
    'resume=' + JSON.stringify(h.calls.resume));
  ok('onWake 汇报了续跑清单', r.ok === true && r.resumed.join(',') === 's1');
  ok('续跑前把残骸掐掉（abort 被调、登记被删）',
    h.calls.aborts.includes('s1') && !h.runningTurns.has('s1'));
  ok('续跑前记了 resume.json 的账（intent=continue / autoResume=true）',
    h.calls.mark.length === 1
    && h.calls.mark[0].sessionId === 's1'
    && h.calls.mark[0].intent === 'continue'
    && h.calls.mark[0].autoResume === true);
  ok('账里带上了「当时正说到」的半截话',
    h.calls.mark.length === 1 && String(h.calls.mark[0].text).includes('我先把这批改完'));
  ok('续跑过程有 wake-resume-go 日志', h.calls.diags.some((d) => d.includes('wake-resume-go')));
}

{
  /* 活的流：刚有事件 → 别动它 */
  const h = makeHarness({ probeOk: true });
  h.runningTurns.set('s2', { ac: { signal: { aborted: false }, abort() { h.calls.aborts.push('s2'); } }, startedAt: h.NOW - 600000 });
  h.liveLogs.set('s2', { done: false, events: [{ type: 'text', at: h.NOW - 1000 }] });
  const r = await h.resumer.onWake({ gapMs: 7200000 });
  ok('刚吐过事件的轮次不动（活的流）',
    h.calls.resume.length === 0 && r.resumed.length === 0 && h.calls.aborts.length === 0);
}

{
  /* 已 abort 的残骸：不是「睡死」，是主人停的 → 不续跑 */
  const h = makeHarness({ probeOk: true });
  h.runningTurns.set('s3', { ac: { signal: { aborted: true }, abort() { h.calls.aborts.push('s3'); } }, startedAt: h.NOW - 600000 });
  h.liveLogs.set('s3', { done: false, events: [{ type: 'text', at: h.NOW - 600000 }] });
  const r = await h.resumer.onWake({ gapMs: 7200000 });
  ok('已 abort 的轮次不续跑（那是被停掉的，不是睡死的）',
    h.calls.resume.length === 0 && r.resumed.length === 0);
}

{
  /* 阈值确实被环境变量左右：把阈值调成 1 小时，静 10 分钟就不算睡死 */
  const h = makeHarness({ probeOk: true, env: { XY_WAKE_STALL_MS: String(60 * 60 * 1000) } });
  h.runningTurns.set('s4', { ac: { signal: { aborted: false }, abort() {} }, startedAt: h.NOW - 600000 });
  h.liveLogs.set('s4', { done: false, events: [{ type: 'text', at: h.NOW - 600000 }] });
  const r = await h.resumer.onWake({ gapMs: 7200000 });
  ok('阈值被环境变量放大后，静 10 分钟不算睡死',
    h.calls.resume.length === 0 && r.resumed.length === 0);
}

/* ══════════════════════════════════════════════════════════════
   ③ 静态接线：electron 挂事件 / server 有入口 / 复用已有 resume
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ④ 接线：powerMonitor 的 suspend / resume 都挂了 ===');

const mainSrc = read('electron/main.cjs');
const serverSrc = read('src/server.mjs');
const wakeSrc = read('src/wake-resume.mjs');

const setupStart = mainSrc.indexOf('async function setupPowerWake()');
const setupEnd = mainSrc.indexOf('async function startServer()', setupStart);
ok('electron/main.cjs 里有 setupPowerWake 且能切出独立块',
  setupStart >= 0 && setupEnd > setupStart,
  'setupStart=' + setupStart + ' setupEnd=' + setupEnd);
const setupBlock = setupStart >= 0 && setupEnd > setupStart ? mainSrc.slice(setupStart, setupEnd) : '';
ok("powerMonitor 挂了 'suspend'", /powerMonitor\.on\(\s*['"]suspend['"]/.test(setupBlock));
ok("powerMonitor 挂了 'resume'", /powerMonitor\.on\(\s*['"]resume['"]/.test(setupBlock));
ok('心跳检测器被 start 起来', /det\.start\(\)/.test(setupBlock));
ok('whenReady 里真的调了 setupPowerWake()', /await setupPowerWake\(\)/.test(mainSrc));

console.log('\n=== ⑤ 时间跳变二次确认确实在（不是只看 resume 事件） ===');
const detectorStart = wakeSrc.indexOf('export function createWakeDetector(');
const detectorEnd = wakeSrc.indexOf('export function createWakeResumer(');
const detectorBlock = detectorStart >= 0 && detectorEnd > detectorStart ? wakeSrc.slice(detectorStart, detectorEnd) : '';
ok('检测器块能切出来', detectorBlock.length > 0);
ok('有 5 秒心跳', /WAKE_HEARTBEAT_MS\s*=\s*5000/.test(wakeSrc));
ok('有 30 秒时间跳变阈值', /WAKE_GAP_CONFIRM_MS\s*=\s*30000/.test(wakeSrc));
ok('resume 里用 gap 与阈值比较（不是直接 onWake）',
  /gapMs\s*<\s*gapConfirmMs/.test(detectorBlock) && /onWake\(\{\s*gapMs\s*\}\)/.test(detectorBlock));
ok('心跳间隔/确认阈值都能注入（可测）',
  /heartbeatMs\s*=\s*Number\(opts\.heartbeatMs\)/.test(detectorBlock)
  && /gapConfirmMs\s*=\s*Number\(opts\.gapConfirmMs\)/.test(detectorBlock));

console.log('\n=== ⑥ 服务端：有入口、只认本机、复用已有 resume 路径 ===');
const epStart = serverSrc.indexOf("url.pathname === '/api/wake/resume'");
const epEnd = serverSrc.indexOf("url.pathname === '/api/app/quitting'", epStart);
const epBlock = epStart >= 0 && epEnd > epStart ? serverSrc.slice(epStart, epEnd) : '';
ok('/api/wake/resume 入口存在且块能切出来', epBlock.length > 0);
ok('入口只认本机回环（isLoopbackReq）', /isLoopbackReq\(req\)/.test(epBlock));
ok('入口调的是 wakeResumer.onWake', /wakeResumer\.onWake\(/.test(epBlock));

const mkStart = serverSrc.indexOf('const wakeResumer = createWakeResumer({');
const mkEnd = serverSrc.indexOf('function currentPort()', mkStart);
const mkBlock = mkStart >= 0 && mkEnd > mkStart ? serverSrc.slice(mkStart, mkEnd) : '';
ok('wakeResumer 用真依赖建起来（块能切出来）', mkBlock.length > 0);
ok('注入的是 resumeInterruptedTurn（复用已有续跑，不是新写一套）',
  /resumeInterruptedTurn\s*,/.test(mkBlock));
ok('注入了 runningTurns / liveLogs / refreshProbe',
  /runningTurns\s*,/.test(mkBlock) && /liveLogs\s*,/.test(mkBlock) && /refreshProbe\s*,/.test(mkBlock));

console.log('\n=== ⑦ 没有另写一套续跑逻辑 ===');
const onWakeStart = wakeSrc.indexOf('async function onWake(');
const onWakeEnd = wakeSrc.indexOf('return { onWake, probeWithBackoff, scanSleepDead };', onWakeStart);
const onWakeBlock = onWakeStart >= 0 && onWakeEnd > onWakeStart ? wakeSrc.slice(onWakeStart, onWakeEnd) : '';
ok('onWake 块能切出来', onWakeBlock.length > 0);
ok('onWake 里 await 的是 resumeInterruptedTurn',
  /await resumeInterruptedTurn\(sid\)/.test(onWakeBlock));
ok('续跑前先记 resume.json 的账（markInterrupted）', /markInterrupted\(\{/.test(onWakeBlock));
ok('模块里没有自己起一轮（不出现 runAgent / startQueuedTurn）',
  !/runAgent\s*\(/.test(wakeSrc) && !/startQueuedTurn\s*\(/.test(wakeSrc));
ok('阈值从环境变量读（XY_WAKE_STALL_MS）', /XY_WAKE_STALL_MS/.test(wakeSrc));

console.log('\n------------');
console.log(pass + '/' + total + ' 通过');
process.exit(pass === total ? 0 : 1);

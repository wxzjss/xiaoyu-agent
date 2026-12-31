#!/usr/bin/env node
/**
 * check-subagent-isolation —— #833 子路隔离与可停/只读边界门禁（P1-1 / P1-2 / P1-3 / P2）。
 *
 * 行为层优先：
 *   · 本地 127.0.0.1 随机端口假模型桩（零外部请求），真入口 runSubagent / runTool 直跑；
 *   · P1-1：同一父 sessionId 并发两趟，断言返回 subSessionId 互不相同且≠父 sid、
 *     selfnote 文件与 clearSelfNote 消费互不影响、压缩熔断与 ctx-live 用量互不影响；
 *   · P1-2：ask_subagent 父 signal 停止、spawn_worker 同步 stop_worker 停止、
 *     spawn_worker 同步父 signal 停止、spawn_workers 同步批量父 signal 停止，
 *     全部 ≤3s 收工且服务端流连接真断开（activeStreams 归零）、池内控制器注销；
 *   · P1-3：抓真发上游 wire tools 断言 allowWrite=false 不含 6 个写/交互工具与派活工具、
 *     含纯读工具，allowWrite=true 也不含派活工具；模型硬调 browser_eval 被运行时闸挡住；
 *   · P2：import 真 store.js，模拟超 4 秒纯文本流增量后切走切回，断言缓存仍新鲜不丢直播。
 *
 * 数据隔离：主进程经 _harness_util → _isolate-env 自动换临时 MINI_AGENT_DATA；
 * 子探针再自建独立临时 MINI_AGENT_DATA 并在 finally 删除。绝不碰正式数据目录。
 *
 * 注入红验证（#833 回执）：
 *   1. subSessionId 改回 sessionId || ... → 本门禁 EXIT=1（P1-1 多条红）；
 *   2. DENIED_FOR_WHALE 去掉 'spawn_worker' → 本门禁 EXIT=1（P1-3 断言红）；
 *   恢复后 sha256 与原件一致、门禁 EXIT=0。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { makeChecker } from './_harness_util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const t = makeChecker('子路隔离 / 同步可停 / 只读边界（#833 P1-1 P1-2 P1-3 P2）');

function stripComments(src) {
  let out = '', i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      out += ' ';
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else {
      out += c; i++;
    }
  }
  return out;
}
const subRaw = readFileSync(join(ROOT, 'src/subagent.mjs'), 'utf8');
const toolsRaw = readFileSync(join(ROOT, 'src/tools.mjs'), 'utf8');
const subLive = stripComments(subRaw);
const toolsLive = stripComments(toolsRaw);

/* ═══ 1. P1-1 / P1-3 / P1-2 静态结构断言（剥注释活代码） ═══ */
t.ok('P1-1 subSessionId 每趟独立随机生成，不再回退取父 sessionId',
  /const\s+subSessionId\s*=\s*`sub-\$\{Date\.now\(\)\.toString\(36\)\}-\$\{Math\.random\(\)/.test(subLive)
  && !/subSessionId\s*=\s*sessionId/.test(subLive)
  && !/subSessionId\s*=\s*sessionId\s*\|\|/.test(subLive));
t.ok('P1-1 selfnote 读/写/清全走 subSessionId 运行键',
  /lastSelfNote\(\s*subSessionId\s*,/.test(subLive)
  && /saveSelfNote\(\s*subSessionId\s*,/.test(subLive)
  && /clearSelfNote\(\s*subSessionId\s*\)/.test(subLive));
t.ok('P1-1 用量/熔断/ctxLive/校准系数键全走 subSessionId',
  /_subLastUsage\.get\(\s*subSessionId\s*\)/.test(subLive)
  && /_subLastUsage\.set\(\s*subSessionId\s*,/.test(subLive)
  && /noteUsage\(\s*subSessionId\s*,/.test(subLive)
  && /freshUsageOf\(\s*subSessionId\s*\)/.test(subLive)
  && /compressBreakerOpen\(\s*subSessionId\s*\)/.test(subLive)
  && /noteCompressFailure\(\s*subSessionId\s*,/.test(subLive)
  && /ctxLiveText\(\s*subSessionId\s*,/.test(subLive));
t.ok('P1-1 主会话查找仍走父键（gateSessionId 工具/开关、sessionId 花名册身份）',
  /enabledToolSchemas\(\s*gateSessionId\s*\)/.test(subLive)
  && /runTool\(\s*tc\.name\s*,\s*tc\.arguments\s*,\s*gateSessionId\s*,\s*abortCtrl\.signal\s*\)/.test(subLive)
  && /featureOnFor\(\s*gateSessionId\s*,/.test(subLive)
  && /rosterPrompt\(\s*sessionId\s*,/.test(subLive));

const deniedMatch = /const\s+DENIED_FOR_WHALE\s*=\s*new\s+Set\(\s*\[([^\]]*)\]\s*\)/.exec(subLive);
const deniedList = deniedMatch ? deniedMatch[1] : '';
for (const dn of ['ask_subagent', 'spawn_worker', 'spawn_workers']) {
  t.ok('P1-3 DENIED_FOR_WHALE 含 ' + dn, deniedList.includes(`'${dn}'`) || deniedList.includes(`"${dn}"`), deniedList);
}
t.ok('P1-3 READONLY_TOOLS 已剔除 6 个副作用工具且保留纯读 browser_cookies/read_file',
  (() => {
    const m = /const\s+READONLY_TOOLS\s*=\s*new\s+Set\(\s*\[([\s\S]*?)\]\s*\)/.exec(subLive);
    const body = m ? m[1] : '';
    const bad = ['browser_click', 'browser_type', 'browser_eval', 'browser_setcookie', 'memory_add', 'memory_pin']
      .filter((n) => body.includes(`'${n}'`));
    return bad.length === 0 && body.includes("'browser_cookies'") && body.includes("'read_file'");
  })());
t.ok('P1-2 三处同步 runSubagent 均传 signal: syncAc.signal',
  (toolsLive.match(/signal:\s*syncAc\.signal/g) || []).length === 3);
t.ok('P1-2 两路带花名册的同步 worker 注册/注销可停池并联动父 signal',
  /registerWorkerCtrl\(\s*sid\s*,\s*__tid\s*,\s*syncAc\s*\)/.test(toolsLive)
  && /registerWorkerCtrl\(\s*sid\s*,\s*p\.id\s*,\s*syncAc\s*\)/.test(toolsLive)
  && (toolsLive.match(/releaseWorkerCtrl\(sid,/g) || []).length >= 2
  && (toolsLive.match(/linkSyncSubAbort\(syncAc,/g) || []).length >= 3
  && (toolsLive.match(/unlinkParentAbort\(\);/g) || []).length === 3);

/* ═══ 2. P2 行为层：import 真 store.js 验 applyLiveDelta 刷新缓存时间戳 ═══ */
{
  const prevWin = globalThis.window;
  const origNow = Date.now;
  let nowVal = 100000;
  try {
    globalThis.window = { __logState: { sid: 's-p2', turns: [], live: null } };
    Date.now = () => nowVal;
    const store = await import(pathToFileURL(join(ROOT, 'src-ui/store.js')).href);
    store.setLive('s-p2', { running: true, startedAt: 1000, items: [{ k: 'text', t: 'ab' }] });
    nowVal = 103500; // 距上次快照写入 3.5s（<4s），收到纯文本增量
    const okDelta = store.applyLiveDelta('s-p2', { type: 'text', text: 'cd', ipt: { i: 0, len: 4 } });
    const mergedText = globalThis.window.__logState.live?.items?.[0]?.t;
    nowVal = 105600; // 距最初快照 5.6s（>4s），距增量写入仅 2.1s（<4s）
    store.setHistory('s-other', []);
    store.setHistory('s-p2', []);
    const restored = globalThis.window.__logState.live;
    t.ok('P2 applyLiveDelta 有效增量落账且文本合并正确', okDelta === true && mergedText === 'abcd');
    t.ok('P2 增量刷新缓存时间戳：超 4s 切回缓存仍新鲜不闪丢',
      Boolean(restored && restored.items && restored.items[0] && restored.items[0].t === 'abcd'));
    // 切回时挂上的自愈定时器 2.5s 后触发：保持 window 存在且切到非本屏 sid，定时器触发即返回
    store.setHistory('s-other', []);
    globalThis.window.__logState.sid = '__done__';
  } catch (e) {
    t.ok('P2 store.js 行为探针可跑', false, String(e?.message || e));
  } finally {
    Date.now = origNow;
    // 不删 window（防 2.5s 自愈定时器回调访问 window 抛 ReferenceError）；若原本有 window 则还原对象引用前确保 sid 安全
    if (prevWin !== undefined) globalThis.window = prevWin;
  }
}

/* ═══ 3. 行为子探针：本地假模型桩 + 真入口 ═══ */
async function childMain(urls) {
  const { pathToFileURL: p2u } = await import('node:url');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const httpMod = await import('node:http');

  const requests = [];
  let mode = 'quick';          // 'quick' 立即回文本 | 'hang' 挂流直到客户端断 | 'force_eval' 首轮硬调 browser_eval
  let activeStreams = 0;
  let totalStreamsOpened = 0;
  let closedStreams = 0;
  const toolCallBodies = [];

  const server = httpMod.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let raw = '';
      for await (const c of req) raw += c;
      let body = {};
      try { body = JSON.parse(raw); } catch {}
      requests.push(body);
      const m = req.headers['x-qa-mode'] || mode;
      if (m === 'hang') {
        activeStreams += 1;
        totalStreamsOpened += 1;
        let ended = false;
        const onClose = () => {
          if (ended) return;
          ended = true;
          activeStreams -= 1;
          closedStreams += 1;
        };
        res.on('close', onClose);
        req.on('close', onClose);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        // 先发一个无害的空 delta 让流建立，之后一直挂住
        res.write('data: ' + JSON.stringify({ id: 'h1', choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] }) + '\n\n');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (m === 'force_eval') {
        toolCallBodies.push(body);
        const lastMsgs = Array.isArray(body.messages) ? body.messages : [];
        const alreadyCalled = lastMsgs.some((x) => x && x.role === 'tool');
        if (!alreadyCalled) {
          res.write('data: ' + JSON.stringify({ id: 't1', choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [{ index: 0, id: 'call_qa_eval1', type: 'function', function: { name: 'browser_eval', arguments: JSON.stringify({ expression: 'globalThis.__pwned=1' }) } }] } }] }) + '\n\n');
          res.end('data: ' + JSON.stringify({ id: 't1', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 88, completion_tokens: 9, total_tokens: 97 } }) + '\n\n' + 'data: [DONE]\n\n');
          return;
        }
      }
      res.write('data: ' + JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: { role: 'assistant', content: '子路桩回执OK' } }] }) + '\n\n');
      res.end('data: ' + JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 } }) + '\n\n' + 'data: [DONE]\n\n');
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseURL = 'http://127.0.0.1:' + server.address().port + '/v1';
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-833-data-'));
  process.env.MINI_AGENT_DATA = dataDir;
  process.env.XIAOYU_DATA_DIR = '';
  process.env.WORKSPACE = path.join(dataDir, 'workspace');
  process.env.BASE_URL = baseURL;
  process.env.MODEL = 'qa-sub-model';
  process.env.API_KEY = 'qa-local';
  fs.mkdirSync(path.join(dataDir, '.state'), { recursive: true });
  fs.mkdirSync(process.env.WORKSPACE, { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.state', 'models.json'), JSON.stringify({
    activeId: 'mqatest001',
    models: [{ id: 'mqatest001', name: 'QA桩', model: 'qa-sub-model', baseURL, apiKey: 'qa-local', kind: 'chat', protocol: 'chat' }],
  }));

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (fn()) return true;
      await sleep(30);
    }
    return false;
  };
  const raceTimeout = async (p, ms) => Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT_' + ms + 'ms')), ms)),
  ]);

  const out = {};
  try {
    const { runSubagent } = await import(urls.sub);
    const { runTool, enabledToolSchemas } = await import(urls.tools);
    const { config } = await import(urls.config);
    const cm = await import(urls.compress);
    const ctxLive = await import(urls.ctxlive);
    const sc = await import(urls.selfcompress);
    const team = await import(urls.team);
    const { setWhaleOn } = await import(urls.whale);
    const tm = await import(urls.taskmode);

    /* ── P1-1 同一父 sessionId 并发两趟 ── */
    try {
      mode = 'quick';
      const parentSid = 'qa-parent-shared-833';
      const [r1, r2] = await Promise.all([
        runSubagent({ task: '并发任务A', name: '并发甲', sessionId: parentSid, maxRounds: 2, timeoutMs: 20000 }),
        runSubagent({ task: '并发任务B', name: '并发乙', sessionId: parentSid, maxRounds: 2, timeoutMs: 20000 }),
      ]);
      const k1 = String(r1.sessionId || ''), k2 = String(r2.sessionId || '');
      const snDir = path.join(config.dataDir, '.state', 'selfnote');
      fs.mkdirSync(snDir, { recursive: true });
      // 模拟两个运行键各自落 selfnote 正文（内容含压缩记忆记号便于 lastSelfNote 读回）
      const noteA = '【压缩记忆·seg-a】\nNOTE-A-独立正文';
      const noteB = '【压缩记忆·seg-b】\nNOTE-B-独立正文';
      fs.writeFileSync(path.join(snDir, k1 + '.txt'), noteA, 'utf8');
      fs.writeFileSync(path.join(snDir, k2 + '.txt'), noteB, 'utf8');
      const readA1 = sc.lastSelfNote(k1) || '';
      const readB1 = sc.lastSelfNote(k2) || '';
      sc.clearSelfNote(k1); // 消费 A 的摘要
      const readA2 = sc.lastSelfNote(k1) || '';
      const readB2 = sc.lastSelfNote(k2) || '';

      // 压缩熔断隔离：只让 k1 连败触发熔断
      for (let i = 0; i < cm.COMPRESS_BREAKER_FAILS + 1; i++) cm.noteCompressFailure(k1, 'QA worker A 连败测试');
      // ctx-live 用量隔离（用未跑过模型的独立键测纯记账隔离，避免 k2 自己跑趟合法记的 120 干扰）
      const uk1 = k1 + '-u', uk2 = k2 + '-u';
      ctxLive.noteUsage(uk1, { tokens: 777, model: 'qa-sub-model', at: Date.now() });

      out.p11 = {
        ok1: r1.ok === true, ok2: r2.ok === true,
        k1, k2, parentSid,
        distinct: !!k1 && !!k2 && k1 !== k2,
        notParent: k1 !== parentSid && k2 !== parentSid && !k1.startsWith(parentSid) && !k2.startsWith(parentSid),
        fileAPath: path.join(snDir, k1 + '.txt'),
        fileBPath: path.join(snDir, k2 + '.txt'),
        fileAExists: fs.existsSync(path.join(snDir, k1 + '.txt')),
        readA1ok: readA1.includes('NOTE-A-独立正文'),
        readB1ok: readB1.includes('NOTE-B-独立正文'),
        consumeAOnly: readA2 === '' && readB2.includes('NOTE-B-独立正文'),
        breakerA: cm.compressBreakerOpen(k1) === true,
        breakerBClosed: cm.compressBreakerOpen(k2) === false,
        breakerParentClosed: cm.compressBreakerOpen(parentSid) === false,
        usageA: (ctxLive.freshUsageOf(uk1) || {}).tokens || 0,
        usageB: (ctxLive.freshUsageOf(uk2) || { tokens: 0 }).tokens || 0,
        usageParent: (ctxLive.freshUsageOf(parentSid) || { tokens: 0 }).tokens || 0,
        modelReqCount: requests.length,
      };
    } catch (e) {
      out.p11 = { err: String(e?.stack || e?.message || e) };
    }

    /* ── P1-3 工具边界：真入口 wire tools + 硬调拦截 ── */
    try {
      const roSid = 'qa-ro-parent-833';
      const enabledNames = enabledToolSchemas(roSid).map((t) => t.function.name);
      mode = 'quick';
      requests.length = 0;
      await runSubagent({ task: '只读schema探针', sessionId: roSid, allowWrite: false, maxRounds: 1, timeoutMs: 20000 });
      const roTools = requests[0] && Array.isArray(requests[0].tools) ? requests[0].tools.map((t) => t.function && t.function.name) : [];
      requests.length = 0;
      await runSubagent({ task: '可写schema探针', sessionId: roSid, allowWrite: true, maxRounds: 1, timeoutMs: 20000 });
      const rwTools = requests[0] && Array.isArray(requests[0].tools) ? requests[0].tools.map((t) => t.function && t.function.name) : [];

      // 模型硬调 browser_eval：allowWrite=false 下不应真执行
      mode = 'force_eval';
      requests.length = 0;
      await runSubagent({ task: '硬调browser_eval探针', sessionId: roSid, allowWrite: false, maxRounds: 3, timeoutMs: 20000 });
      const secondReqMsgs = requests[1] && Array.isArray(requests[1].messages) ? requests[1].messages : [];
      const evalToolMsg = secondReqMsgs.find((m) => m && m.role === 'tool' && m.tool_call_id === 'call_qa_eval1');

      out.p13 = {
        nonVacuous: ['browser_eval', 'browser_click', 'browser_type', 'browser_setcookie', 'memory_add', 'memory_pin', 'spawn_worker', 'spawn_workers'].every((n) => enabledNames.includes(n)),
        roTools, rwTools,
        hardCallBlocked: Boolean(evalToolMsg && String(evalToolMsg.content || '').includes('不在你这个子智能体的权限里')),
        hardCallMsg: evalToolMsg ? String(evalToolMsg.content || '').slice(0, 80) : '',
      };
    } catch (e) {
      out.p13 = { err: String(e?.stack || e?.message || e) };
    }

    /* ── P1-2 A：ask_subagent 接父轮 signal ── */
    try {
      mode = 'hang';
      setWhaleOn('qa-stop-sid-1', true);
      const pac = new AbortController();
      const p = runTool('ask_subagent', JSON.stringify({ task: 'QA-挂住-ask_subagent' }), 'qa-stop-sid-1', pac.signal);
      const opened = await waitFor(() => totalStreamsOpened >= 1 && activeStreams >= 1, 8000);
      const t0 = Date.now();
      pac.abort();
      const res = await raceTimeout(p, 3000);
      const elapsed = Date.now() - t0;
      const closed = await waitFor(() => activeStreams === 0, 3000);
      const resText = String(res && typeof res === 'object' ? (res.output ?? '') : (res || ''));
      out.askAbort = { opened, elapsed, res: resText, ok: true, closed, activeLeft: activeStreams };
    } catch (e) {
      out.askAbort = { ok: false, err: String(e?.message || e), activeLeft: activeStreams };
    }
    // 兜底收干净可能残留的流，避免污染下一组 activeStreams 计数
    await sleep(150);
    const baseClosed = closedStreams;

    /* ── P1-2 B：spawn_worker {background:false} 被 stop_worker 停掉 ── */
    try {
      mode = 'hang';
      const sid = 'qa-stop-sid-2';
      const parentAc = new AbortController();
      const beforeOpen = totalStreamsOpened;
      const p = runTool('spawn_worker', JSON.stringify({ task: 'QA-同步worker-stop_worker探针', name: '同步停测鱼', background: false }), sid, parentAc.signal);
      const found = await waitFor(() => {
        const ws = tm.listWorkers(sid).filter((w) => w.status === 'running' && String(w.task).includes('QA-同步worker-stop_worker探针'));
        return ws.length > 0 && totalStreamsOpened > beforeOpen && activeStreams >= 1 && team.isWorkerAlive(sid, String(ws[0].id));
      }, 8000);
      const wid = (tm.listWorkers(sid).filter((w) => String(w.task).includes('QA-同步worker-stop_worker探针')).pop() || {}).id || '';
      const t0 = Date.now();
      const _sr = await runTool('stop_worker', JSON.stringify({ id: String(wid) }), sid, parentAc.signal);
      const stopRes = String(_sr && typeof _sr === 'object' ? (_sr.output ?? '') : (_sr || ''));
      const toolRes = await raceTimeout(p, 3000);
      const elapsed = Date.now() - t0;
      const closed = await waitFor(() => activeStreams === 0, 3000);
      const afterStatus = (tm.listWorkers(sid).find((w) => String(w.id) === String(wid)) || {}).status || '';
      out.workerStop = { found, wid, stopRes, elapsed, toolRes: String(toolRes || '').slice(0, 80), closed, status: afterStatus, aliveAfter: team.isWorkerAlive(sid, wid), parentStillAborted: parentAc.signal.aborted };
    } catch (e) {
      out.workerStop = { ok: false, err: String(e?.message || e), activeLeft: activeStreams };
    }
    await sleep(150);

    /* ── P1-2 C：spawn_worker {background:false} 父轮 signal 停止 ── */
    try {
      mode = 'hang';
      const sid = 'qa-stop-sid-3';
      const parentAc = new AbortController();
      const beforeOpen = totalStreamsOpened;
      const p = runTool('spawn_worker', JSON.stringify({ task: 'QA-同步worker-父停止探针', name: '同步父停鱼', background: false }), sid, parentAc.signal);
      const found = await waitFor(() => {
        const ws = tm.listWorkers(sid).filter((w) => w.status === 'running' && String(w.task).includes('QA-同步worker-父停止探针'));
        return ws.length > 0 && totalStreamsOpened > beforeOpen && activeStreams >= 1;
      }, 8000);
      const wid = (tm.listWorkers(sid).filter((w) => String(w.task).includes('QA-同步worker-父停止探针')).pop() || {}).id || '';
      const t0 = Date.now();
      parentAc.abort();
      const toolRes = await raceTimeout(p, 3000);
      const elapsed = Date.now() - t0;
      const closed = await waitFor(() => activeStreams === 0, 3000);
      const afterStatus = (tm.listWorkers(sid).find((w) => String(w.id) === String(wid)) || {}).status || '';
      out.workerParentAbort = { found, wid, elapsed, toolRes: String(toolRes || '').slice(0, 80), closed, status: afterStatus, aliveAfter: team.isWorkerAlive(sid, wid) };
    } catch (e) {
      out.workerParentAbort = { ok: false, err: String(e?.message || e), activeLeft: activeStreams };
    }
    await sleep(150);

    /* ── P1-2 D：spawn_workers {background:false} 批量同步父 signal 停止 ── */
    try {
      mode = 'hang';
      const sid = 'qa-stop-sid-4';
      const parentAc = new AbortController();
      const p = runTool('spawn_workers', JSON.stringify({
        tasks: [{ task: 'QA-批量同步挂1' }, { task: 'QA-批量同步挂2' }],
        background: false,
      }), sid, parentAc.signal);
      const found = await waitFor(() => activeStreams >= 2, 8000);
      const runningBefore = tm.listWorkers(sid).filter((w) => w.status === 'running' && String(w.task).startsWith('QA-批量同步挂')).map((w) => String(w.id));
      const allInPool = runningBefore.length === 2 && runningBefore.every((id) => team.isWorkerAlive(sid, id));
      const t0 = Date.now();
      parentAc.abort();
      const toolRes = await raceTimeout(p, 3000);
      const elapsed = Date.now() - t0;
      const closed = await waitFor(() => activeStreams === 0, 3000);
      const aliveAfter = runningBefore.filter((id) => team.isWorkerAlive(sid, id));
      out.batchParentAbort = { found, runningBefore, allInPool, elapsed, closed, aliveAfter, resLen: String(toolRes || '').length };
    } catch (e) {
      out.batchParentAbort = { ok: false, err: String(e?.message || e), activeLeft: activeStreams };
    }
  } catch (e) {
    out.fatal = String(e?.stack || e?.message || e);
  } finally {
    try { server.closeAllConnections?.(); server.close(); } catch {}
    await sleep(100);
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
  console.log('PROBE_JSON=' + JSON.stringify(out));
}

/* ═══ 4. 起子进程跑行为探针（自带独立 MINI_AGENT_DATA 与随机端口） ═══ */
let probe = null, childErr = '';
{
  const urls = {
    sub: pathToFileURL(join(ROOT, 'src/subagent.mjs')).href,
    tools: pathToFileURL(join(ROOT, 'src/tools.mjs')).href,
    config: pathToFileURL(join(ROOT, 'src/config.mjs')).href,
    compress: pathToFileURL(join(ROOT, 'src/compress.mjs')).href,
    ctxlive: pathToFileURL(join(ROOT, 'src/ctx-live.mjs')).href,
    selfcompress: pathToFileURL(join(ROOT, 'src/self-compress.mjs')).href,
    team: pathToFileURL(join(ROOT, 'src/team.mjs')).href,
    whale: pathToFileURL(join(ROOT, 'src/whale-presence.mjs')).href,
    taskmode: pathToFileURL(join(ROOT, 'src/task-mode.mjs')).href,
  };
  const code = '(' + childMain.toString() + ')(' + JSON.stringify(urls) + ');';
  try {
    const txt = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: ROOT,
      env: { ...process.env, MINI_AGENT_DATA: '', XIAOYU_DATA_DIR: '' },
      encoding: 'utf8',
      timeout: 100000,
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const m = txt.match(/PROBE_JSON=(\{.*\})/);
    probe = m ? JSON.parse(m[1]) : null;
  } catch (e) {
    childErr = String(e?.stdout || '').slice(-800) + ' | ' + String(e?.stderr || e?.message || e).slice(-600);
  }
  if (!probe) t.ok('行为子探针整体可运行并返回 JSON', false, childErr.slice(0, 300));
}

/* ── P1-1 行为断言 ── */
{
  const p = probe?.p11 || {};
  t.ok('P1-1 两趟并发 runSubagent 真入口跑通（假模型桩收到请求）',
    p.ok1 === true && p.ok2 === true && Number(p.modelReqCount) >= 2, p.err || '');
  t.ok('P1-1 同一父 sessionId 下两个运行键互不相同',
    p.distinct === true, p.k1 + ' vs ' + p.k2);
  t.ok('P1-1 两个运行键均不等于父 sessionId（非父键前缀拼接）',
    p.notParent === true, 'parent=' + p.parentSid);
  t.ok('P1-1 返回值 sessionId 与 selfnote 落盘文件路径一致',
    p.fileAExists === true && String(p.fileAPath || '').endsWith(p.k1 + '.txt'));
  t.ok('P1-1 两键 selfnote 各自读回自己的正文（互不覆盖）',
    p.readA1ok === true && p.readB1ok === true);
  t.ok('P1-1 clearSelfNote 只消费本键、不影响另一键',
    p.consumeAOnly === true);
  t.ok('P1-1 压缩熔断只熔断本键，不连坐兄弟键与父会话',
    p.breakerA === true && p.breakerBClosed === true && p.breakerParentClosed === true);
  t.ok('P1-1 noteUsage/freshUsageOf 用量只记在本键名下',
    Number(p.usageA) === 777 && Number(p.usageB) === 0 && Number(p.usageParent) === 0);
}

/* ── P1-3 行为断言 ── */
{
  const p = probe?.p13 || {};
  const ro = Array.isArray(p.roTools) ? p.roTools : [];
  const rw = Array.isArray(p.rwTools) ? p.rwTools : [];
  const six = ['browser_eval', 'browser_click', 'browser_type', 'browser_setcookie', 'memory_add', 'memory_pin'];
  t.ok('P1-3 非空探针：gateSessionId 默认可下发上述写工具与派活工具（排除断言不假绿）',
    p.nonVacuous === true, p.err || '');
  t.ok('P1-3 allowWrite=false wire 工具表不含 6 个写/交互工具',
    six.every((n) => !ro.includes(n)), 'ro=' + ro.filter((x) => x.startsWith('browser_') || x.startsWith('memory_')).join(','));
  t.ok('P1-3 allowWrite=false wire 工具表保留纯读工具（read_file/list_dir/search_files/web_search/browser_read/browser_cookies）',
    ['read_file', 'list_dir', 'search_files', 'web_search', 'browser_read', 'browser_cookies'].every((n) => ro.includes(n)));
  t.ok('P1-3 allowWrite=false wire 工具表不含 spawn_worker / spawn_workers / ask_subagent',
    !ro.includes('spawn_worker') && !ro.includes('spawn_workers') && !ro.includes('ask_subagent'));
  t.ok('P1-3 allowWrite=true wire 工具表同样不含 spawn_worker / spawn_workers / ask_subagent',
    !rw.includes('spawn_worker') && !rw.includes('spawn_workers') && !rw.includes('ask_subagent'));
  t.ok('P1-3 allowWrite=true 不误伤默认写工具（browser_eval/memory_add 仍在）',
    rw.includes('browser_eval') && rw.includes('memory_add'));
  t.ok('P1-3 模型硬调 browser_eval 时运行时不执行、直接回权限拒绝',
    p.hardCallBlocked === true, p.hardCallMsg || '');
}

/* ── P1-2 行为断言 ── */
{
  const a = probe?.askAbort || {};
  t.ok('P1-2 ask_subagent 同步路在流挂住后响应父 signal abort（≤3s 返回且流断开）',
    a.opened === true && a.ok === true && Number(a.elapsed) <= 3000 && a.closed === true && a.activeLeft === 0,
    'elapsed=' + a.elapsed + ' err=' + (a.err || '') + ' res=' + String(a.res || '').slice(0, 40));
  t.ok('P1-2 ask_subagent 中止后如实回「被中途叫停」（不冒充她给出结论）',
    String(a.res || '').includes('被中途叫停'));

  const b = probe?.workerStop || {};
  t.ok('P1-2 同步 spawn_worker 运行期间已注册进可停池（isWorkerAlive=true）',
    b.found === true, b.err || '');
  t.ok('P1-2 stop_worker 对同步 worker 返回成功叫停（不再回「没有正在跑的」）',
    String(b.stopRes || '').includes('已经叫停'), String(b.stopRes || '').slice(0, 80));
  t.ok('P1-2 stop_worker 后同步 spawn_worker ≤3s 终止且流断开、控制器注销',
    Number(b.elapsed) <= 3000 && b.closed === true && b.aliveAfter === false, 'elapsed=' + b.elapsed + ' err=' + (b.err || ''));
  t.ok('P1-2 stop_worker 后花名册保持 stopped 不被收尾覆写成 failed',
    b.status === 'stopped' && b.parentStillAborted === false, 'status=' + b.status);

  const c = probe?.workerParentAbort || {};
  t.ok('P1-2 同步 spawn_worker 响应父轮 signal abort（≤3s 终止、流断开、控制器注销、名册 stopped）',
    c.found === true && Number(c.elapsed) <= 3000 && c.closed === true && c.aliveAfter === false && c.status === 'stopped',
    'elapsed=' + c.elapsed + ' status=' + c.status + ' err=' + (c.err || ''));

  const d = probe?.batchParentAbort || {};
  t.ok('P1-2 同步 spawn_workers 批量并发两路均进可停池',
    d.found === true && d.allInPool === true, JSON.stringify({ running: d.runningBefore, allInPool: d.allInPool }));
  t.ok('P1-2 同步 spawn_workers 批量响应父轮 abort（≤3s 终止、流全断、控制器全注销）',
    Number(d.elapsed) <= 3000 && d.closed === true && Array.isArray(d.aliveAfter) && d.aliveAfter.length === 0,
    'elapsed=' + d.elapsed + ' err=' + (d.err || ''));
}

t.done();

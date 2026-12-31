#!/usr/bin/env node
/**
 * check-stop-race —— #832 停止竞态 P0-1 与零结果尾组 P1-1 回归门禁。
 *
 * 覆盖：
 *  1. 源码活代码断言：属主校验删锁、reg.settled 闸门、/api/stop 不提前删锁/不插历史、
 *     stopKeptInputs 延后 flush、commitToolsNow 插回 owner 连续 tool 段、live/running 不按 aborted 删锁。
 *  2. 行为层时序 A（真 HTTP 隔离服务 + 真 runAgent + 本地假模型 + 忽略 signal 的慢工具）：
 *     工具开跑 50ms 压话并 /api/stop，再过 50ms POST /api/chat 发新消息；断言锁未被误删、
 *     不并发起新轮、迟到真 tool 结果紧跟 owner 且在 user/收口之前、stopKeptInputs 收尾后落盘、
 *     副作用计数严格 =1、出站 wireMessages 无假占位替真结果。
 *  3. 属主释放纯函数行为：旧 reg 删不动同 key 的新 reg。
 *  4. P1-1 零结果尾组：保留 assistant(tool_calls)、按 id 补带工具名的 MISSING_TOOL_RESULT 占位、
 *     二次 repairHistory 幂等、出站 wire 无假占位重复。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-stop-race-832-'));
process.env.MINI_AGENT_DATA = dataDir;
process.env.XY_TEST_INSTANCE = '1';
process.env.MCP_TOOLS = '0';
process.env.CHRONICLE_DEBUG = '';

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra !== undefined ? ' :: ' + String(extra).slice(0, 700) : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (p) => cryptoHash(fs.readFileSync(p));
import crypto from 'node:crypto';
function cryptoHash(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

/* ── 源码切片辅助（只截活代码，不拿注释当真）── */
const serverSrc = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8');
const agentSrc = fs.readFileSync(path.join(ROOT, 'src/agent.mjs'), 'utf8');
const stopStart = serverSrc.indexOf("if (req.method === 'POST' && url.pathname === '/api/stop')");
const interjectStart = serverSrc.indexOf("if (req.method === 'POST' && url.pathname === '/api/interject')", stopStart + 1);
const stopBlock = stopStart >= 0 && interjectStart > stopStart ? serverSrc.slice(stopStart, interjectStart) : '';

const chatStart = serverSrc.indexOf("if (req.method === 'POST' && url.pathname === '/api/chat')");
const chatEp = serverSrc.indexOf('const ep = activeEndpoint();', chatStart);
const chatGate = chatStart >= 0 && chatEp > chatStart ? serverSrc.slice(chatStart, chatEp) : '';

const commitStart = serverSrc.indexOf('const commitToolsNow = () => {');
const commitEnd = serverSrc.indexOf('const snap = {};', commitStart);
const commitBlock = commitStart >= 0 && commitEnd > commitStart ? serverSrc.slice(commitStart, commitEnd) : '';

const finallyTailAnchor = serverSrc.lastIndexOf('commitWireBack();', stopStart);
const finallyBlock = finallyTailAnchor >= 0 && stopStart > finallyTailAnchor
  ? serverSrc.slice(finallyTailAnchor, stopStart) : '';

const liveStart = serverSrc.indexOf("url.pathname === '/api/chat/live'");
const runningStart = serverSrc.indexOf("url.pathname === '/api/running'", liveStart);
const liveBlock = liveStart >= 0 && runningStart > liveStart ? serverSrc.slice(liveStart, runningStart) : '';
const runningEnd = serverSrc.indexOf("url.pathname === '/api/running", runningStart + 20);
const runningBlock = runningStart >= 0 ? serverSrc.slice(runningStart, runningStart + 4500) : '';
void runningEnd;

const helperAt = serverSrc.indexOf('function releaseTurnRegistration(');
const helperBlock = helperAt >= 0 ? serverSrc.slice(helperAt, helperAt + 400) : '';
const repairAt = agentSrc.indexOf('export function repairHistory(');
const repairEnd = agentSrc.indexOf('function dedupeToolCalls(', repairAt);
const repairBlock = repairAt >= 0 && repairEnd > repairAt ? serverSrcOrAgent(agentSrc, repairAt, repairEnd) : '';
function serverSrcOrAgent(s, a, b) { return s.slice(a, b); }
const assertTopoAt = agentSrc.indexOf('function assertTopology(');
const assertTopoBlock = assertTopoAt >= 0 ? agentSrc.slice(assertTopoAt, assertTopoAt + 1100) : '';

/* ── ① 静态活代码断言 ── */
ok(Boolean(helperBlock) && /map\.get\(sid\)\s*===\s*reg/.test(helperBlock),
  'S1 存在属主释放函数 releaseTurnRegistration 且用 map.get(sid) === reg 判属主');
ok(stopBlock.length > 0 && !/runningTurns\.delete\(/.test(stopBlock),
  'S2 /api/stop 代码块内零裸 runningTurns.delete');
ok(stopBlock.includes('stopKeptInputs') && !/_s\.messages\.push|_m\.push/.test(stopBlock),
  'S3 /api/stop 把压话暂存 reg.stopKeptInputs，不当场 push 进 _s.messages');
ok(/stopping:\s*true/.test(stopBlock), 'S4 /api/stop 立即返回口径带 stopping:true（供前端即时解冻）');
ok(chatGate.includes('settled === true') && !/runningTurns\.delete\(/.test(chatGate) && !/_dead\s*=\s*!!\(\s*_st/.test(chatGate),
  'S5 /api/chat 闸门看 settled 而非仅凭 signal.aborted 删锁放行，且无裸 delete');
ok(/settled:\s*false/.test(serverSrc) && /stopKeptInputs:\s*\[\]/.test(serverSrc),
  'S6 轮登记对象初始化带 settled:false 与 stopKeptInputs:[]');
ok(finallyBlock.includes('reg.settled = true') && /runningTurns\.get\(sessionId\)\s*===\s*_unregAfterSave/.test(finallyBlock)
  && !/runningTurns\.delete\(/.test(finallyBlock) && !finallyBlock.includes('mine.ac === ac'),
  'S7 主轮 finally 收尾完成后才置 settled=true 且只按属主删锁（无 mine.ac===ac 兜底误删）');
ok(finallyBlock.indexOf('reg.settled = true') > finallyBlock.indexOf('flushStopKeptInputs')
  && finallyBlock.includes('flushStopKeptInputs'), 'S8 stopKeptInputs 与收口在旧轮 finally 落盘后才置 settled');
ok(commitBlock.includes('insertToolIntoOwnerGroup(history, m'),
  'S9 commitToolsNow 工具结果走 insertToolIntoOwnerGroup(history, m) 插回 owner 段');
ok(!/runningTurns\.delete\(/.test(liveBlock) && !/if\s*\(t\s*&&\s*t\.ac\.signal\.aborted\)\s*\{\s*try\s*\{\s*runningTurns\.delete/.test(runningBlock),
  'S10 /api/chat/live 与 /api/running 轮询不按 aborted 删 runningTurns 锁');
ok(repairBlock.includes('被中断/未执行完成') && !/if\s*\(last\.role\s*===\s*'assistant'\s*&&\s*last\.tool_calls\?\.length\)\s*\{\s*_drop\(last\.tool_calls\);\s*messages\.pop\(/.test(repairBlock),
  'S11 repairHistory 零结果尾组不再 pop，补带「被中断/未执行完成」说明的占位');
ok(assertTopoBlock.includes('.slice(0, 10)') && assertTopoBlock.includes('noteRepairSkipped('),
  'S12 assertTopology 对 dropped 前 ≤10 条 name/id 写一次性诊断且保留 telemetry 计数');

/* ── 本地假模型（OpenAI SSE）+ 忽略 abort 的慢工具桩 ── */
let callSeq = 0;
const modelReqs = [];
const toolStarts = [];
const toolEnds = [];
let toolInFlight = 0, maxToolInFlight = 0;
let firstToolStartedResolve = null;
const firstToolStarted = new Promise((r) => { firstToolStartedResolve = r; });
const counterFile = path.join(dataDir, 'side-effect-counter.log');
const counterFileB = path.join(dataDir, 'side-effect-counter-b.log');
const toolGate = { holdMs: 450, holdMsB: 3600 };
const bStats = { toolStarts: [], toolEnds: [], modelSawResult: [], modelReqs: 0 };

function sseWrite(res, obj) { res.write('data: ' + JSON.stringify(obj) + '\n\n'); }
function sendToolCalls(res, calls) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  sseWrite(res, {
    id: 'fake-832', choices: [{
      index: 0,
      delta: {
        role: 'assistant',
        tool_calls: calls.map((c, i) => ({
          index: i, id: c.id, type: 'function',
          function: { name: c.name, arguments: c.arguments },
        })),
      },
    }],
  });
  sseWrite(res, {
    id: 'fake-832', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
  });
  res.write('data: [DONE]\n\n');
  res.end();
}
function sendText(res, text) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  sseWrite(res, { id: 'fake-832', choices: [{ index: 0, delta: { role: 'assistant', content: text } }] });
  sseWrite(res, {
    id: 'fake-832', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 },
  });
  res.write('data: [DONE]\n\n');
  res.end();
}

const fakeUp = http.createServer((req, res) => {
  if (req.method !== 'POST' || !String(req.url || '').endsWith('/chat/completions')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'qa-stop-model' }] }));
    return;
  }
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    const ms = Array.isArray(body.messages) ? body.messages : [];
    const allText = ms.map((m) => String(m?.content ?? '')).join('\n');
    if (allText.includes('慢工具B开场') || allText.includes('B超时排队的继续话-832') || allText.includes('SIDE_EFFECT_OK_B')) {
      const hasBRes = allText.includes('SIDE_EFFECT_OK_B');
      bStats.modelReqs += 1;
      bStats.modelSawResult.push(hasBRes);
      if (!hasBRes && bStats.modelReqs <= 3) {
        sendToolCalls(res, [{ id: 'call_slow_B_' + bStats.modelReqs, name: 'run_command', arguments: JSON.stringify({ command: 'slow-side-effect-marker-B' }) }]);
      } else {
        sendText(res, 'B会话已读到副作用结果 SIDE_EFFECT_OK_B，完成。');
      }
      return;
    }
    const realTools = ms.filter((m) => m && String(m.content ?? '').includes('SIDE_EFFECT_OK_A'));
    modelReqs.push({ at: Date.now(), hasRealToolResult: realTools.length > 0, messages: ms });
    if (!realTools.length && callSeq < 4) {
      callSeq += 1;
      sendToolCalls(res, [{ id: 'call_slow_' + callSeq, name: 'run_command', arguments: JSON.stringify({ command: 'slow-side-effect-marker-' + callSeq }) }]);
    } else {
      sendText(res, '看到工具真实结果 SIDE_EFFECT_OK_A，停止重跑并汇报。');
    }
  });
});
await new Promise((r) => fakeUp.listen(0, '127.0.0.1', r));
const modelBase = 'http://127.0.0.1:' + fakeUp.address().port + '/v1';
fs.mkdirSync(path.join(dataDir, '.state'), { recursive: true });
fs.writeFileSync(path.join(dataDir, '.state', 'models.json'), JSON.stringify({
  models: [{ id: 'qa-stop-model', name: 'QA stop model', model: 'qa-model', apiKey: 'qa-local', baseURL: modelBase }],
  activeId: 'qa-stop-model', hideEnv: true,
}));
fs.writeFileSync(path.join(dataDir, '.env'), 'BASE_URL=' + modelBase + '\nMODEL=qa-model\nAPI_KEY=qa-local\n');
process.env.BASE_URL = modelBase;
process.env.MODEL = 'qa-model';
process.env.API_KEY = 'qa-local';

const SID = 'sstop832race';
let serverMod = null, agentMod = null, llmMod = null, sessionCore = null, toolsMod = null;
let origRunCommand = null;

async function postAny(base, pathname, payload, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(base + pathname, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload), signal: ctrl.signal,
    });
    const ct = String(res.headers.get('content-type') || '');
    const text = await res.text();
    if (ct.includes('text/event-stream')) {
      const events = [];
      for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try { events.push(JSON.parse(line.slice(5).trim())); } catch {}
      }
      return { status: res.status, isSse: true, events, text };
    }
    let j = null;
    try { j = JSON.parse(text); } catch {}
    return { status: res.status, isSse: false, json: j, text };
  } finally {
    clearTimeout(timer);
  }
}
async function getJson(base, pathname) {
  const res = await fetch(base + pathname, { signal: AbortSignal.timeout(10000) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const hitCount = () => (fs.existsSync(counterFile) ? fs.readFileSync(counterFile, 'utf8').trim().split(/\n/).filter(Boolean).length : 0);

try {
  toolsMod = await import('../src/tools.mjs');
  const rcTool = toolsMod.tools.find((t) => t.name === 'run_command');
  origRunCommand = rcTool.run;
  rcTool.run = async (args) => {
    const isB = JSON.stringify(args || {}).includes('marker-B');
    if (isB) {
      bStats.toolStarts.push(Date.now());
      await sleep(toolGate.holdMsB); // B 慢工具同样不理会 signal，跑满 3.6s
      fs.appendFileSync(counterFileB, 'hit\n');
      bStats.toolEnds.push(Date.now());
      const nB = fs.readFileSync(counterFileB, 'utf8').trim().split(/\n/).filter(Boolean).length;
      return { ok: true, output: 'SIDE_EFFECT_OK_B_' + nB };
    }
    toolStarts.push(Date.now());
    toolInFlight += 1;
    if (toolInFlight > maxToolInFlight) maxToolInFlight = toolInFlight;
    if (toolStarts.length === 1) firstToolStartedResolve(true);
    await sleep(toolGate.holdMs); // 故意完全不理会 signal
    fs.appendFileSync(counterFile, 'hit\n');
    const n = hitCount();
    toolInFlight -= 1;
    toolEnds.push(Date.now());
    return { ok: true, output: 'SIDE_EFFECT_OK_A_' + n };
  };

  serverMod = await import('../src/server.mjs');
  const base = await new Promise((resolve, reject) => {
    const origLog = console.log;
    const timer = setTimeout(() => { console.log = origLog; reject(new Error('隔离 server 25s 未监听')); }, 25000);
    console.log = (...args) => {
      const line = args.join(' ');
      if (line.startsWith('running: ')) {
        clearTimeout(timer);
        console.log = origLog;
        resolve(line.slice('running: '.length).trim());
        return;
      }
      if (process.env.XY_STOP_RACE_VERBOSE === '1') origLog(...args);
    };
    try {
      serverMod.startServer({ port: 0, quiet: true, selfCheck: false }).catch?.(reject);
    } catch (e) { clearTimeout(timer); console.log = origLog; reject(e); }
  });

  agentMod = await import('../src/agent.mjs');
  llmMod = await import('../src/llm.mjs');
  sessionCore = await import('../src/sessions-core.mjs');

  /* ── ② 时序 A：慢工具开跑 50ms 压话 + stop，再 50ms /api/chat 新消息 ── */
  const t0 = Date.now();
  const pOld = postAny(base, '/api/chat', { sessionId: SID, message: '跑一下慢工具' }, 25000);
  const gotStart = await Promise.race([firstToolStarted.then(() => true), sleep(8000).then(() => false)]);
  ok(gotStart, 'T1 慢工具真进入执行（tool_start 后 50ms 即将停止）');
  await sleep(50);

  const ix = await postAny(base, '/api/interject', { sessionId: SID, message: '停止前压话-832' }, 5000);
  ok(ix.status === 200 && ix.json && ix.json.ok === true, 'T2 工具未返回时插话经 /api/interject 压入信箱', JSON.stringify(ix.json || ix.text).slice(0, 200));

  const stopReqAt = Date.now();
  const st = await postAny(base, '/api/stop', { sessionId: SID }, 5000);
  const stopMs = Date.now() - stopReqAt;
  ok(st.status === 200 && st.json && st.json.ok === true && st.json.stopping === true,
    'T3 /api/stop 立即回 200 {ok:true, stopping:true}（不等慢工具跑完）', JSON.stringify(st.json || st.text));
  ok(stopMs < 300 && toolEnds.length === 0, 'T4 /api/stop 在慢工具返回前就响应（不阻塞主人点停止）', 'stopMs=' + stopMs);

  // 停止后轮询接口再刷一下：也不能顺手把 aborted 未 settled 的锁删掉
  await getJson(base, '/api/chat/live?sessionId=' + SID);
  await getJson(base, '/api/running');

  await sleep(50); // stop 后 50ms 发新消息
  const chat2At = Date.now();
  const pNew = postAny(base, '/api/chat', { sessionId: SID, message: '继续-832' }, 25000);
  const [oldRes, newRes] = await Promise.all([pOld, pNew]);
  const totalMs = Date.now() - t0;

  const sj = JSON.parse(fs.readFileSync(sessionCore.sessionPath(SID), 'utf8'));
  const msgs = Array.isArray(sj.messages) ? sj.messages : [];
  const slowTool = msgs.find((m) => m && m.role === 'tool' && String(m.content || '').includes('SIDE_EFFECT_OK_A'));
  const slowId = slowTool ? String(slowTool.tool_call_id) : 'call_slow_1';
  const ownerIdx = msgs.findIndex((m) => m && m.role === 'assistant' && Array.isArray(m.tool_calls)
    && m.tool_calls.some((tc) => String(tc.id) === slowId));
  const toolIdx = msgs.findIndex((m) => m && m.role === 'tool' && m.tool_call_id === slowId);
  const keptIdx = msgs.findIndex((m) => m && m.role === 'user' && String(m.content || '').includes('停止前压话-832'));
  const newUserIdx = msgs.findIndex((m) => m && m.role === 'user' && String(m.content || '').includes('继续-832'));

  const briefSeq = msgs.map((m, i) => m.role === 'tool' ? 'tool(' + m.tool_call_id + ')' : (m.role === 'assistant' && m.tool_calls ? 'assistantTC(' + m.tool_calls.map((t) => t.id).join(',') + ')' : m.role + ':' + String(m.content || '').slice(0, 14))).join(' | ');

  ok(slowTool && String(slowTool.content).includes('SIDE_EFFECT_OK_A_1') && hitCount() === 1,
    'B1 迟到真 tool 结果保留且副作用计数严格 =1（无重跑副作用）', 'counter=' + hitCount() + ' tool=' + (slowTool && String(slowTool.content).slice(0, 40)));
  ok(toolStarts.length === 1 && maxToolInFlight === 1,
    'B2 慢工具全程只执行 1 次、并发执行数峰值 =1', 'toolStarts=' + toolStarts.length + ' maxInFlight=' + maxToolInFlight);
  ok(ownerIdx >= 0 && toolIdx === ownerIdx + 1,
    'B3 迟到真 tool 结果紧邻 owner assistant(tool_calls) 之后（未被劈组）', briefSeq);
  ok(keptIdx > toolIdx && newUserIdx > toolIdx && newUserIdx > keptIdx,
    'B4 stopKeptInputs 与新 user 都排在真 tool 结果之后（无 user→迟到 tool 逆序）', briefSeq);
  ok(msgs.filter((m) => m && m.role === 'tool' && m.tool_call_id === slowId).length === 1
    && msgs.filter((m) => m && m.role === 'user' && String(m.content || '').includes('停止前压话-832')).length === 1
    && msgs.filter((m) => m && m.role === 'user' && String(m.content || '').includes('继续-832')).length === 1,
    'B5 真 tool 结果、压话、新 user 各只有一条，无重复落盘');
  ok(msgs.every((m) => !(m && m.role === 'tool' && m.tool_call_id === slowId && /没等到结果|没有回传/.test(String(m.content)))),
    'B6 持久化历史里没有假占位替掉真结果');

  let lastGroupTool = toolIdx;
  while (lastGroupTool + 1 < msgs.length && msgs[lastGroupTool + 1]?.role === 'tool') lastGroupTool++;
  const wGroup = ownerIdx >= 0 ? llmMod.wireMessages(msgs.slice(ownerIdx, lastGroupTool + 1)) : [];
  const wgToolPos = wGroup.findIndex((m) => m && m.role === 'tool' && m.tool_call_id === slowId);
  const wgOwnerPos = wGroup.findIndex((m) => m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.some((tc) => String(tc.id) === slowId));
  const w = llmMod.wireMessages(msgs);
  ok(wgToolPos > 0 && wgToolPos === wgOwnerPos + 1 && String(wGroup[wgToolPos].content).includes('SIDE_EFFECT_OK_A_1')
    && !wGroup.some((m) => m && m.role === 'tool' && m.tool_call_id === slowId && /这条工具结果没有回传/.test(String(m.content)))
    && !w.some((m) => m && m.role === 'tool' && m.tool_call_id === slowId && /这条工具结果没有回传/.test(String(m.content))),
    'B7 出站 wireMessages 组内真结果紧邻 owner、全量 wire 无「没有回传」假占位替真结果',
    wGroup.map((m) => m.role + ':' + (m.tool_call_id || '')).join(' | '));

  const sawModelWithReal = modelReqs.filter((r) => r.hasRealToolResult);
  ok(modelReqs.length >= 2 && sawModelWithReal.length >= 1
    && modelReqs.slice(1).every((r) => r.hasRealToolResult),
    'B8 旧轮未退出时 /api/chat 没并发起第二轮调模型（后续模型请求都看到了真结果）',
    'modelReqs=' + modelReqs.map((r) => r.hasRealToolResult).join(',') + ' notesInHist=' + JSON.stringify(msgs.filter((m) => m?._sysNote).map((m) => String(m.content).slice(0, 60))) + ' reqHasNote=' + modelReqs.map((r) => JSON.stringify(r.messages).includes('防副作用重做')).join(','));
  const m2 = sawModelWithReal[0] || { messages: [] };
  const m2Msgs = m2.messages || [];
  const m2HasRealText = m2Msgs.filter((m) => String(m?.content || '').includes('SIDE_EFFECT_OK_A_1')).length;
  ok(m2HasRealText === 1
    && !m2Msgs.some((m) => m && m.role === 'tool' && m.tool_call_id === slowId && /这条工具结果没有回传/.test(String(m.content))),
    'B9 下一轮发给模型的请求体里真结果原文完整出现且只出现一次、无假占位', 'm2HasRealText=' + m2HasRealText);
  ok(newRes.status === 200 && oldRes.status === 200, 'B10 两次 /api/chat 都正常 HTTP 200 完成（无 409 吞话/丢话）', 'old=' + oldRes.status + ' new=' + newRes.status);

  /* ── ③ 属主释放函数行为：旧轮 finally 删锁不碰新轮登记 ── */
  const releaseFn = serverMod.releaseTurnRegistration;
  const regOld = { id: 'old', settled: true };
  const regNew = { id: 'new', settled: false };
  const fakeMap = new Map([['same-sid', regNew]]);
  const delWrong = typeof releaseFn === 'function' ? releaseFn(fakeMap, 'same-sid', regOld) : true;
  ok(delWrong === false && fakeMap.get('same-sid') === regNew,
    'O1 旧轮属主释放遇同 key 新轮登记：返回 false 且新轮登记仍在');
  const delRight = typeof releaseFn === 'function' ? releaseFn(fakeMap, 'same-sid', regNew) : false;
  ok(delRight === true && !fakeMap.has('same-sid'), 'O2 属主本人释放才真删登记');

  /* ── ⑤ 超 3s 顽固慢工具：/api/chat 走 inbox 排队 + 旧轮收尾后自动接续 ── */
  {
    const SIDB = 'sstop832raceb';
    let resolveBStart;
    const bStarted = new Promise((r) => { resolveBStart = r; });
    const pollBStart = setInterval(() => { if (bStats.toolStarts.length) { clearInterval(pollBStart); resolveBStart(); } }, 20);
    const pBOld = postAny(base, '/api/chat', { sessionId: SIDB, message: '慢工具B开场 请执行' }, 30000);
    const bStartedOk = await Promise.race([bStarted.then(() => true), sleep(10000).then(() => false)]);
    clearInterval(pollBStart);
    ok(bStartedOk, 'Q1 B 会话 3.6s 顽固慢工具真开跑');
    await sleep(50);
    const stB = await postAny(base, '/api/stop', { sessionId: SIDB }, 5000);
    await sleep(50);
    const resBNew = await postAny(base, '/api/chat', { sessionId: SIDB, message: 'B超时排队的继续话-832' }, 20000);
    const queuedEarly = bStats.toolEnds.length === 0 && resBNew.events.some((e) => e && e.type === 'done' && e.queued === true);
    ok(stB.json?.stopping === true && queuedEarly,
      'Q2 超 3s 未 settled 时不并发起轮：新消息入 inbox 落盘并回 queued 收尾帧', JSON.stringify({ stB: stB.json, events: resBNew.events.map((e) => e.type + (e.queued ? '(q)' : '')) }));
    await pBOld;
    const deadline = Date.now() + 15000;
    let msgsB = [];
    while (Date.now() < deadline) {
      await sleep(100);
      try {
        const sjB = JSON.parse(fs.readFileSync(sessionCore.sessionPath(SIDB), 'utf8'));
        msgsB = Array.isArray(sjB.messages) ? sjB.messages : [];
        if (msgsB.some((m) => m?.role === 'assistant' && String(m.content || '').includes('B会话已读到副作用结果'))) break;
      } catch {}
    }
    const uBIdx = msgsB.findIndex((m) => m?.role === 'user' && String(m.content || '').includes('B超时排队的继续话-832'));
    const tBIdx = msgsB.findIndex((m) => m?.role === 'tool' && String(m.content || '').includes('SIDE_EFFECT_OK_B_1'));
    const ansBIdx = msgsB.findIndex((m) => m?.role === 'assistant' && String(m.content || '').includes('B会话已读到副作用结果'));
    ok(uBIdx > tBIdx && tBIdx > 0 && ansBIdx > uBIdx,
      'Q3 顽固工具真结果保留后，超时排队的 user 在工具结果之后落位，接续轮正常答完',
      `tB=${tBIdx} uB=${uBIdx} ans=${ansBIdx}`);
    const bHits = fs.existsSync(counterFileB) ? fs.readFileSync(counterFileB, 'utf8').trim().split(/\n/).filter(Boolean).length : 0;
    ok(bStats.toolStarts.length === 1 && bHits === 1,
      'Q4 超时排队接续后 B 慢工具副作用仍严格 =1（不重跑）', 'starts=' + bStats.toolStarts.length + ' hits=' + bHits);
    ok(msgsB.filter((m) => m?.role === 'user' && String(m.content || '').includes('B超时排队的继续话-832')).length === 1
      && bStats.modelSawResult.some((v) => v === true),
      'Q5 超时排队的 user 只落盘一次，且接续模型请求确实看到了 B 真结果');
  }
} catch (e) {
  ok(false, '时序测试抛出未预期异常（提前中止后续行为断言）', (e && e.stack) || e);
}

/* ── ④ P1-1 零结果尾组行为断言（纯函数，独立会话无关）── */
try {
  const repairHistory = agentMod ? agentMod.repairHistory : (await import('../src/agent.mjs')).repairHistory;
  const wireOf = llmMod ? llmMod.wireMessages : (await import('../src/llm.mjs')).wireMessages;
  const mk = () => ([
    { role: 'system', content: 'sys' },
    { role: 'user', content: '改配置' },
    {
      role: 'assistant', content: '',
      tool_calls: [
        { id: 'zero_a', type: 'function', function: { name: 'run_command', arguments: '{"command":"echo hi"}' } },
        { id: 'zero_b', type: 'function', function: { name: 'write_file', arguments: '{"path":"x.txt"}' } },
      ],
    },
  ]);
  const m1 = mk();
  const out1 = { dropped: [] };
  repairHistory(m1, out1);
  const asstKept = m1[2] && m1[2].role === 'assistant' && Array.isArray(m1[2].tool_calls) && m1[2].tool_calls.length === 2;
  const tA = m1.find((m) => m && m.role === 'tool' && m.tool_call_id === 'zero_a');
  const tB = m1.find((m) => m && m.role === 'tool' && m.tool_call_id === 'zero_b');
  ok(asstKept && m1.length === 5 && m1[3] === tA && m1[4] === tB,
    'P1 零结果尾组保留 assistant(tool_calls)，紧跟 2 条对应 id 的占位 tool（共 5 条）', JSON.stringify(m1).slice(0, 300));
  ok(tA && tB && String(tA.content).includes('run_command') && String(tB.content).includes('write_file'),
    'P2 两条 MISSING_TOOL_RESULT 占位分别写明工具名 run_command / write_file');
  ok(tA && tB && /被中断\/未执行完成/.test(String(tA.content)) && /别假设它没发生/.test(String(tA.content)),
    'P3 占位文案注明「被中断/未执行完成」且保留「别假设它没发生」警示');
  const snap1 = JSON.stringify(m1);
  const out2 = { dropped: [] };
  repairHistory(m1, out2);
  ok(JSON.stringify(m1) === snap1 && out2.dropped.length === 0,
    'P4 连续两次 repairHistory 完全幂等（不重复补占位、长度不变、不重复报 dropped）');
  const wp = wireOf(m1);
  const wIds = wp.filter((m) => m && m.role === 'tool').map((m) => m.tool_call_id).join(',');
  ok(wIds === 'zero_a,zero_b' && !wp.some((m) => m && m.role === 'tool' && /这条工具结果没有回传/.test(String(m.content))),
    'P5 P1-1 修复后出站 wireMessages 两条占位齐全、不触发 llm 补「没有回传」占位', wIds);
} catch (e) {
  ok(false, 'P1-1 测试抛出异常', (e && e.stack) || e);
}

if (rcRestore()) { /* noop */ }
function rcRestore() {
  try { if (toolsMod && origRunCommand) { const rc = toolsMod.tools.find((t) => t.name === 'run_command'); if (rc) rc.run = origRunCommand; return true; } } catch {}
  return false;
}
try { fakeUp.closeAllConnections?.(); fakeUp.close(); } catch {}

console.log('\n#832 停止竞态门禁：' + pass + ' 过 / ' + fail + ' 挂（' + (pass + fail) + ' 条）');
try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

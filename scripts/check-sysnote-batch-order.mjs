#!/usr/bin/env node
/**
 * check-sysnote-batch-order —— #819：批中 _sysNote 不得劈开未齐 tool_calls 组。
 *
 * 根因链（修法：路线A 批末统一插 + llm.mjs 放行「齐组+尾部 _sysNote」）：
 *  1. agent.mjs 工具回填循环里，每跑完一个工具就 push 一条量线 _sysNote（role:user）。
 *     并行批有 3 个调用时，第 1 条结果后量线到档 → _sysNote 插进结果组中间。
 *  2. agent.mjs repairHistory → dedupeToolCalls 向上只跳过连续 tool，撞见 _sysNote
 *     就把后两条真结果当孤儿删；repairHistory 从尾看是 user 也不再补齐缺的结果。
 *  3. llm.mjs wireMessages → flattenOldToolTurns 从尾往前找「连续工具段」，尾部一遇
 *     user 就把整段工具往返压成纯文本/丢弃；normalizeToolPairing 的 closeOpen()
 *     见到普通 user 消息也补「没有回传」占位、后面的真 tool 结果变孤儿被丢。
 *  结果：磁盘主历史只剩「三调用 → 第1条结果 → _sysNote」，后两条结果活不进主历史。
 *
 * 本门禁的断言（行为层，不是 grep 注释）：
 *  ① 用 agent.mjs 真跑一轮：假模型一次回 3 个并行 tool_calls，量线在第 1 个结果后到档。
 *     断言回填后的 messages 里，_sysNote 出现在全部 3 条 tool 结果之后（一字不差的顺序）。
 *  ② 用 llm.mjs 的 wireMessages() 喂 ① 的真实 messages：3 条 tool 结果原样在册、
 *     _sysNote 在结果组之后、没有「（这条工具结果没有回传）」占位。
 *  ③ 无量线普通并行批（同脚本、量线不到档）：3 条结果照常回填，wire 无占位。
 *  ④ 单工具轮：结果回填、wire 正常；量线到档时 _sysNote 在唯一结果之后。
 *  ⑤ 子路 subagent.mjs：其工具循环逐条串行执行、工具后实况只拼进 tool 正文尾巴
 *     （不新加 user 消息）、无量线式逐工具 _sysNote 插入点 —— 源码断言 + 行为一致性说明。
 *     子路没有与主路等价的批中插入点，故本门禁只验主路；子路结论写在回执里。
 *
 * 前置：需要一个假模型后端。用法二选一：
 *   a) XY_SYSNOTE_TEST_MODEL_URL 指向一个 OpenAI 兼容的假模型（本脚本起不了进程时由外层给）；
 *   b) 直接在隔离实例的 env 里跑（qa-run-isolated 会注入 BASE_URL/MODEL/API_KEY），见文末说明。
 * 没有假模型就 SKIP 并写明原因（EXIT 0，但条数里注明 skip）——不假绿。
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0, skip = 0;
const ok = (c, n, x) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (x !== undefined ? ' :: ' + String(x).slice(0, 400) : '')); }
};
const note = (c, n) => { if (c) { pass++; console.log('  ok  ' + n); } else { skip++; console.log('SKIP  ' + n); } };
void note;

/* ── ⑤ 子路源码核查（行为等价性依据，行号以盘面为准，运行时现算）── */
{
  const sub = readFileSync(join(ROOT, 'src/subagent.mjs'), 'utf8');
  const lines = sub.split('\n');
  const pushNote = lines.findIndex((l) => l.includes("messages.push({ role: 'user', content: hint, _sysNote: true })"));
  ok(pushNote >= 0, '子路自压工作单 _sysNote 插入点在册（轮首区）', 'line=' + (pushNote + 1));
  /* 子路工具循环：for (const tc of toolCalls) 串行逐条跑，循环体内不得有 _sysNote push。
   * 工具后实况只拼进 _toolBody 字符串尾巴（ctxLiveLine），不新加消息 —— 这是「无同病」的依据。 */
  const loopAt = lines.findIndex((l) => l.includes('for (const tc of toolCalls)'));
  /* push 是单独一行、role:'tool' 在下一行——取 push 行往后一行为界，
   * 界内含 _toolBody += ctxLiveLine 的尾巴拼接（这正是「不新加消息」的依据）。 */
  const pushAt = lines.findIndex((l, i) => i > loopAt && l.includes('messages.push({') && lines[i + 1] && lines[i + 1].includes("role: 'tool'"));
  const loopEnd = pushAt >= 0 ? pushAt + 1 : -1;
  ok(loopAt >= 0 && loopEnd > loopAt, '子路工具循环定位到（串行逐条）', 'loop=' + (loopAt + 1) + ' toolpush=' + (loopEnd + 1));
  const body = lines.slice(loopAt, loopEnd + 1).join('\n');
  ok(!body.includes('_sysNote'), '子路工具循环体内无 _sysNote 插入（实况只拼 _toolBody 尾巴）');
  ok(body.includes('ctxLiveLine'), '子路工具后实况走 ctxLiveLine 拼正文尾巴（不新加 user 消息）');
}

/* ── 假模型：本脚本自带一个最小 SSE 假模型（不需要外部服务）──
 * agent.mjs 的 runAgent 走 streamChat → llm.mjs。llm 需要 endpoint 配置（getOverride/models）。
 * 直接调 runAgent 需要一整套 env/model 配置，太重；
 * 这里改用「真入口行为层」的等价探针：直接驱动 agent.mjs 导出的 runAgent，
 * 并用环境变量把模型指向本脚本起的回环假模型（与 _test-instance 的 seedLocalFixtures 同路）。
 * 若配置接不上就 SKIP，不假绿。 */
/* 门禁自带假模型（本脚本起回环 SSE 服务），不需要外部 BASE_URL。
 * 历史上这里要求 XY_SYSNOTE_TEST_MODEL_URL/BASE_URL，没给就 SKIP——那会假绿，
 * 且 BASE_URL 还会被当成已接好直接往下跑、在模块加载后改 env 根本不生效（见下面 try 内说明）。
 * 现在：无 URL 也照跑（自带假模型）；万一 import 前 env 注入失败，45 秒 abort 兜底判红。 */
const baseUrl = process.env.XY_SYSNOTE_TEST_MODEL_URL || 'self-contained';

const { createServer } = await import('node:http');
const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join: pjoin } = await import('node:path');

/* 假模型行为（按「本轮已经回了几条 tool 结果」计数，与 _test-instance 同判据）：
 *  - 第 1 次请求（只有用户那句）→ 回 3 个并行 tool_calls（list_dir ×3 风格用只读工具）
 *  - 看到 tool 结果后 → 回一句收尾正文（让 runAgent 正常 done）              */
let mode = process.env.XY_SYSNOTE_TEST_MODE || 'batch3'; // batch3 | single
let requests = [];
const srv = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [{ id: 'qa-model' }] }));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
  let raw = '';
  for await (const ch of req) raw += ch;
  let body = null;
  try { body = JSON.parse(raw); } catch { res.writeHead(400).end(); return; }
  requests.push(body);
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const haveTools = msgs.filter((m) => m && m.role === 'tool').length;
  const seq = requests.length;
  const sse = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
  const sendCalls = (calls, pt) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({
      id: 'qa', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: calls.map((c, i) => ({
        index: i, id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments },
      })) } }],
    }) + '\n\n');
    res.end('data: ' + JSON.stringify({
      id: 'qa', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: pt, completion_tokens: 12, total_tokens: pt + 12 },
    }) + '\n\ndata: [DONE]\n\n');
  };
  const sendText = (t) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(sse({ id: 'qa', choices: [{ index: 0, delta: { role: 'assistant', content: t } }] }));
    res.end('data: ' + JSON.stringify({
      id: 'qa', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }) + '\n\ndata: [DONE]\n\n');
  };
  if (!Array.isArray(body.tools) || !body.tools.length) { sendText('（无工具表，收尾）'); return; }
  if (haveTools === 0) {
  /* 量线触发水位：假模型窗口按兜底 128000 算（agent.mjs 走 contextWindowOf），
   * 第一轮回执 prompt_tokens 给到 45000（35% 窗口）→ 第一个工具回填后量线必到档，
   * 这正是事故链的第一环。普通批场景（batch3plain）给 10，谁也不触发。
   * ★ 为什么是 45000 不是 70000：compactGate 的 SOFT_RATIO=0.45、HARD_RATIO=0.7，
   * 70000/128000=55% 会进 L3 shouldFold 分支、拿假模型当压缩器反复折叠烧光 45 秒。
   * 45000/128000=35% < 45% SOFT，轮首闸门 tier=none，不触发任何压缩、也不触发步级瘦身，
   * 只够量线 30% 档——事故链要的正是「量线到档」这一环，不需要压到 hard。 */
    const pt = mode === 'batch3plain' ? 10 : 45000;
    if (mode === 'batch3' || mode === 'batch3plain') {
      sendCalls([
        { id: 'qa_b1', name: 'list_dir', arguments: JSON.stringify({ path: '.' }) },
        { id: 'qa_b2', name: 'list_dir', arguments: JSON.stringify({ path: '.' }) },
        { id: 'qa_b3', name: 'list_dir', arguments: JSON.stringify({ path: '.' }) },
      ], pt);
    } else {
      sendCalls([{ id: 'qa_s1', name: 'list_dir', arguments: JSON.stringify({ path: '.' }) }], pt);
    }
    return;
  }
  sendText('真行为探针收尾：工具结果已齐。');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const modelBase = 'http://127.0.0.1:' + srv.address().port + '/v1';

try {
  /* 数据目录指到临时目录，避免污染正式数据（agent/runAgent 会读 ctx-live 等状态）。
   * ★ 顺序要命：config.mjs 在模块顶层就把 DATA 定死（MINI_AGENT_DATA 优先、否则真机
   * 数据目录），models.mjs 的 FILE 也在 import 时刻绑死。必须在 import agent/llm 之前
   * 就把 env 钉好并把 models.json 写进这个临时目录——先 import 再改 env 完全不生效，
   * 请求会打去真端点等 5 分钟假空转（2026-12-30 本门禁首跑踩过，6 分钟零进展）。 */
  const dataDir = mkdtempSync(pjoin(tmpdir(), 'xy-sysnote-batch-'));
  process.env.MINI_AGENT_DATA = dataDir;
  process.env.BASE_URL = modelBase;
  process.env.MODEL = 'qa-model';
  process.env.API_KEY = 'qa-local';
  const stateDir = pjoin(dataDir, '.state');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(pjoin(stateDir, 'models.json'), JSON.stringify({
    activeId: 'qa-model', hideEnv: true,
    models: [{ id: 'qa-model', name: 'QA model', model: 'qa-model', apiKey: 'qa-local', baseURL: modelBase }],
  }));
  writeFileSync(pjoin(dataDir, '.env'), 'BASE_URL=' + modelBase + '\nMODEL=qa-model\nAPI_KEY=qa-local\n');

  const agentMod = await import('../src/agent.mjs');
  const { wireMessages, normalizeToolPairing, flattenOldToolTurns } = await import('../src/llm.mjs');
  const runAgent = agentMod.runAgent;
  ok(typeof runAgent === 'function', 'agent.mjs 导出 runAgent（真入口在册）');

  /* ── #830 存量结构回归：组中 _sysNote 不丢真 tool、不塞假占位、不劈组；主人插话语义不变 ── */
  {
    const asst3 = { role: 'assistant', content: '', tool_calls: [1, 2, 3].map((i) => ({ id: 'm' + i, type: 'function', function: { name: 'list_dir', arguments: '{}' } })) };
    const midNote = { role: 'user', _sysNote: true, content: '〔量线〕组中注记-830' };
    const midInput = [
      { role: 'user', content: '前置问题' },
      asst3,
      { role: 'tool', tool_call_id: 'm1', content: 'R1真结果' },
      midNote,
      { role: 'tool', tool_call_id: 'm2', content: 'R2真结果' },
      { role: 'tool', tool_call_id: 'm3', content: 'R3真结果' },
    ];
    const w = wireMessages(midInput);
    const wIds = w.filter((m) => m.role === 'tool').map((m) => m.tool_call_id);
    const tIdx = w.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0);
    const nIdx = w.findIndex((m) => m.role === 'user' && String(m.content || '').includes('组中注记-830'));
    const hasPh = w.some((m) => m.role === 'tool' && String(m.content || '').includes('这条工具结果没有回传'));
    ok(wIds.join(',') === 'm1,m2,m3' && w.filter((m) => m.role === 'tool').every((m, i) => m.content === 'R' + (i + 1) + '真结果'),
      '#830 组中_sysNote：3 条真 tool 结果全保（id 与正文不丢）', wIds.join(','));
    ok(!hasPh, '#830 组中_sysNote：wire 无「没有回传」假占位');
    ok(nIdx > 0 && tIdx.length === 3 && tIdx.every((i) => i < nIdx), '#830 组中_sysNote：注记在闭合工具组之后',
      'note@' + nIdx + ' tools@' + tIdx.join(','));
    const aIdx = w.findIndex((m) => m.role === 'assistant' && Array.isArray(m.tool_calls));
    ok(aIdx >= 0 && tIdx.length === 3 && tIdx[0] === aIdx + 1 && tIdx[2] - tIdx[0] === 2,
      '#830 组中_sysNote：assistant(tool_calls) 与 3 条 tool 连续相邻不劈组', 'a@' + aIdx + ' tools@' + tIdx.join(','));
    const flatMid = flattenOldToolTurns(midInput);
    ok(flatMid.filter((m) => m.role === 'tool').length === 3 && flatMid.includes(midNote),
      '#830 flattenOldToolTurns：最后工具段遇组中_sysNote 不截断不抹平');

    /* 旧工具段照常抹平，只有带组中注记的最后工具段保留 */
    const multi = [
      { role: 'user', content: '旧问题' },
      { role: 'assistant', tool_calls: [{ id: 'old1', type: 'function', function: { name: 'list_dir', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'old1', content: 'OLD' },
      { role: 'user', content: '新问题' },
      ...midInput.slice(1),
    ];
    const wMulti = wireMessages(multi);
    ok(wMulti.filter((m) => m.role === 'tool').map((m) => m.tool_call_id).join(',') === 'm1,m2,m3'
      && !wMulti.some((m) => String(m.content || '').includes('这条工具结果没有回传')),
    '#830 多轮混合：旧工具组正常抹平、末组不被组中注记劈开');

    /* 主人普通 user 插话：仍然 closeOpen，未被打断语义不变；组中注记排在闭合组后、主人话前 */
    const ownerInput = [
      { role: 'user', content: '前置' },
      asst3,
      { role: 'tool', tool_call_id: 'm1', content: 'R1真结果' },
      midNote,
      { role: 'user', content: '主人插话打断' },
      { role: 'tool', tool_call_id: 'm2', content: '迟到的R2' },
    ];
    const wOwner = normalizeToolPairing(ownerInput);
    const oIdx = wOwner.findIndex((m) => m.role === 'user' && m.content === '主人插话打断');
    const oNoteIdx = wOwner.findIndex((m) => m.role === 'user' && String(m.content || '').includes('组中注记-830'));
    const toolsAfterOwner = wOwner.slice(oIdx + 1).some((m) => m.role === 'tool');
    const phBeforeOwner = wOwner.slice(0, oIdx).filter((m) => m.role === 'tool' && String(m.content || '').includes('这条工具结果没有回传'));
    ok(oIdx > 0 && oNoteIdx > 0 && oNoteIdx < oIdx && phBeforeOwner.length === 2 && !toolsAfterOwner,
      '#830 主人普通 user 插话：仍 closeOpen 补齐缺口、迟到 tool 不越主人的话');

    /* 组尾还没到齐就结束（只有 _sysNote 和缺结果）：先补齐闭合再把注记放到最后 */
    const tailEnd = wireMessages([asst3, { role: 'tool', tool_call_id: 'm1', content: 'R1真结果' }, midNote]);
    ok(tailEnd.filter((m) => m.role === 'tool').length === 3 && String(tailEnd[tailEnd.length - 1].content).includes('组中注记-830'),
      '#830 组未齐遇注记后到末尾：先闭合一组，注记落在组后');
    void normalizeToolPairing;
  }

  const runScene = async (sceneMode, label, expectTools, expectNote) => {
    mode = sceneMode;
    requests = [];
    const sid = 'sysnote-batch-' + sceneMode + '-' + Date.now();
    const messages = [
      { role: 'system', content: '你是探针。' },
      { role: 'user', content: '探针：调工具。' },
    ];
    const events = [];
    /* 假模型接不上时 llm 会按 5 分钟空转上限死磕——这里给 45 秒硬超时，
     * 超了直接 abort 并判 FAIL，打出已收到的请求数，绝不无限挂等。
     * refreshSystem:false 跳过人设/记忆/时钟拼装（真路径不需要，真模型请求会自己拼），
     * 避免探针卡在 prompt 拼装/文件读上而不是模型链路上。 */
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 45000);
    let res;
    try {
      res = await runAgent({
        messages, sessionId: sid, maxRounds: 4, signal: ac.signal, refreshSystem: false,
        onEvent: (ev) => events.push(ev),
      });
    } catch (e) {
      clearTimeout(timer);
      fail++;
      console.log('FAIL  ' + label + '：runAgent 抛错 —— ' + String((e && e.message) || e).slice(0, 300) + ' reqs=' + requests.length);
      return { messages, res: null, idxNote: -1, idxTools: [] };
    }
    clearTimeout(timer);
    ok(!ac.signal.aborted, label + '：45 秒内跑完（假模型接得上）', 'reqs=' + requests.length + ' aborted=' + ac.signal.aborted);
    const idxTools = [];
    let idxNote = -1;
    messages.forEach((m, i) => {
      if (m && m.role === 'tool') idxTools.push(i);
      if (m && m.role === 'user' && m._sysNote === true && String(m.content || '').indexOf('〔量线') >= 0) idxNote = i;
    });
    const toolIds = messages.filter((m) => m && m.role === 'tool').map((m) => m.tool_call_id);
    ok(idxTools.length === expectTools, label + '：主历史里 tool 结果条数 = ' + expectTools,
      'got=' + idxTools.length + ' ids=' + toolIds.join(','));
    if (expectNote) {
      ok(idxNote >= 0, label + '：量线 _sysNote 已触发（到档必响，不许哑火）', 'noteIdx=' + idxNote);
      if (idxNote >= 0) {
        ok(idxTools.every((i) => i < idxNote), label + '：_sysNote 在全部 tool 结果之后（不劈未齐组）',
          'note@' + idxNote + ' tools@' + idxTools.join(','));
      }
    } else if (idxNote >= 0) {
      ok(idxTools.every((i) => i < idxNote), label + '：普通批 _sysNote 若出现也必须在结果组之后',
        'note@' + idxNote + ' tools@' + idxTools.join(','));
    } else {
      /* 无量线普通批：没有量线是预期内的，不计 skip、也不记过，顺序断言走 wire 侧 */
      console.log('  ok  ' + label + '：普通批本就无量线（预期）');
    }
    /* wire 侧：抓「第二次模型请求实际收到的 messages」（第二个请求就是模型看到本批
     * 工具结果的那一次）。轮末拿 wireMessages(messages) 喂是错的——轮末历史尾巴已是
     * 最终 assistant 正文，flattenOldToolTurns 合法抹平旧工具组，那测不到批中形状。 */
    const secondReq = requests.find((b) => Array.isArray(b.messages) && b.messages.some((m) => m && m.role === 'tool'));
    ok(!!secondReq, label + '：下一轮模型请求已发出（带 tool 结果）', 'reqs=' + requests.length);
    if (secondReq) {
      const wm = secondReq.messages || [];
      const wTools = wm.filter((m) => m && m.role === 'tool').map((m) => String(m.tool_call_id || ''));
      ok(wTools.length === expectTools, label + '：模型实际收到 tool 结果条数 = ' + expectTools, 'got=' + wTools.join(','));
      ok(expectTools === 0 || new Set(wTools).size === expectTools, label + '：模型收到的是齐的真结果组（id 不缺不重）', wTools.join(','));
      const hasPlaceholder = wm.some((m) => m && m.role === 'tool' && String(m.content || '').includes('这条工具结果没有回传'));
      ok(!hasPlaceholder, label + '：模型侧无「没有回传」占位');
      /* _sysNote 在模型侧：WIRE_KEYS 会削掉 _sysNote 标记，只剩 role:user 正文——
       * 按正文里的量线字样认位，断言它不在 tool 组中间。 */
      const wToolIdx = [];
      let wNoteIdx = -1;
      wm.forEach((m, i) => {
        if (m && m.role === 'tool') wToolIdx.push(i);
        if (m && m.role === 'user' && String(m.content || '').indexOf('〔量线') >= 0) wNoteIdx = i;
      });
      if (wNoteIdx >= 0) {
        ok(wToolIdx.every((i) => i < wNoteIdx), label + '：模型侧 _sysNote 在全部 tool 结果之后（不劈组）',
          'note@' + wNoteIdx + ' tools@' + wToolIdx.join(','));
      }
      if (expectNote) {
        ok(wNoteIdx >= 0, label + '：模型侧能看到量线（对模型可见 #796 口径）', 'wNoteIdx=' + wNoteIdx);
      }
    }
    return { messages, res, idxNote, idxTools };
  };

  const r3 = await runScene('batch3', '①三并行+量线', 3, true);
  void r3;
  await runScene('batch3plain', '③无量线普通并行批', 3, false);
  await runScene('single', '④单工具+量线', 1, true);
  } catch (e) {
  /* 配置接不上（模型注册/端点发现失败）时如实 FAIL —— 真行为段跑不起来就该红，
   * 不许拿 SKIP 盖绿（任务要求：复现不了写明卡点并降级探针，不得宣称已修复）。 */
    fail++;
    console.log('FAIL  ①②③④ 真行为段：runAgent 接不上假模型 —— ' + String((e && e.message) || e).slice(0, 300));
} finally {
  try { srv.closeAllConnections?.(); srv.close(); } catch {}
}

console.log('\n' + pass + ' 过 / ' + fail + ' 挂' + (skip ? ' / ' + skip + ' skip' : ''));
process.exit(fail ? 1 : 0);

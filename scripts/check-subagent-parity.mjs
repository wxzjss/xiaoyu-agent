#!/usr/bin/env node
/**
 * check-subagent-parity —— #813 子路与主路缺口逐项钉死（承 #811 查证清单）。
 *
 * 判活代码必须剥注释：注释里写了一句 planTurnCompact 不算数（死代码/注释里提一句必须红）。
 * 真入口：断言的都是 import + 调用点，不是字符串存在性。
 *
 * 覆盖：
 *   C1 轮首 planTurnCompact 同窗口分母（contextWindowOf）+ L2 slimHistory 原地改 messages 副本
 *   C2 L3 compressHistory 真折叠（selfNote/selfPlan/realTokens 同主路口径）
 *   C3 自压工作单：dryPlan 探线 → selfCompressHint 递单（_sysNote）→ makeSelfNoteGate 剪流
 *      → saveSelfNote 收单（内含 exp-guard）→ buildRescueNote 兜底
 *   C4 streamChat 传 onCompressing；receiver 侧亮/灭灯（compressing/compressed）
 *   C5 救援链：subagent streamChat onCompressing 透传 rescue:true（llm.mjs:1078/1085 已就绪）
 *   C6 轮首整段 ctxLiveText（非只有 ctxLiveLine 一行版）+ 工具尾 ctxLiveLine 保留
 *   C7 电量段 batterySeg(readBatteryNow()) 现算拼轮首整段尾
 *   C8 窗口走 contextWindowOf（FALLBACK_WINDOW 兜底同源，非另造）
 *   P1/P2/P3 persona.subagentRulesBlock 真导出且含 OWNER_RULES/WORK_STYLE/skillIndexBlock
 *      + subagent 拼装处展开（gateSessionId 功能开关同尺子）
 *   P4 防重复：persona 优先链 / bottomLines / 安全词 / roster / nowText / identityNote 仍在
 *   V2/V3 同步两路（spawn_worker / spawn_workers）onDelta/onReasoning/onCompressing + 台账直落
 *   V4 ask_subagent 直返不进柜裁定锚（tools.mjs 注释 pinned，信箱单播防双播）
 *   V5 team 后台路 delta/think 台账直落（noteWorkerProgress kind）+ 收尾补摘仍兜底（server）
 *   K3 end note 截 400 + 「过程正文由 delta 步承载」口径钉
 *   行为：task-mode noteWorkerProgress kind:'delta' 真落盘读出、workersSnapshot 同形状输出
 *
 * 用法：node scripts/check-subagent-parity.mjs
 * 注入红验证：短路子路 _subRunTurnCompact 调用（改 await _subRunTurnCompact() → void 0）
 * 或短路同步 onDelta（spawn_worker 段 onDelta 改名 onDeltaX）→ 本门禁必红；
 * 双向退出码留证（见回执），备份删后 ls 复核不存在。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const t = makeChecker('subagent / 子路主路 parity（#813 C/P/V/K）');

const read = (rel) => {
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
};

/** 剥掉 /* ... *\/ 与 // ... 注释 */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      out += ' ';
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
const live = (rel) => stripComments(read(rel));

/* ═══ C1/C2/C3/C4/C6/C7/C8：subagent.mjs 活代码 ═══════════════════ */
{
  const s = live('src/subagent.mjs');
  /* C1 轮首闸真入口：import + 每轮 await 调用（短路此条必红） */
  t.ok('C1 import planTurnCompact（真入口）',
    /import\s*\{[^}]*\bplanTurnCompact\b[^}]*\}\s*from\s*['"]\.\/compact-core\.mjs['"]/.test(s));
  t.ok('C1 轮首 await _subRunTurnCompact()', /await\s+_subRunTurnCompact\s*\(\)/.test(s));
  t.ok('C1 闸门走 planTurnCompact(messages, win, subSessionId, { realTokens })',
    /planTurnCompact\(\s*messages\s*,\s*win\s*,\s*subSessionId\s*,\s*\{\s*realTokens/.test(s));
  t.ok('C1/C8 窗口分母 contextWindowOf(_subModelName)',
    /contextWindowOf\(\s*_subModelName\s*\)/.test(s));
  t.ok('C2 L2 slimHistory(messages, { sessionId: subSessionId }) 原地改副本',
    /slimHistory\(\s*messages\s*,\s*\{\s*sessionId:\s*subSessionId\s*\}\s*\)/.test(s));
  t.ok('C2 L3 compressHistory 真折叠（selfNote/selfPlan/realTokens）',
    /compressHistory\(\s*\{[\s\S]{0,600}?selfNote:\s*_noteToUse/.test(s)
    && /selfPlan:\s*planText/.test(s) && /realTokens:\s*_subFreshTokensForGate\(\)/.test(s));
  /* C3 自压工作单全链 */
  t.ok('C3 dryPlan 探线', /dryPlan:\s*true/.test(s));
  t.ok('C3 selfCompressHint 递单', /selfCompressHint\(\s*\{/.test(s));
  t.ok('C3 工作单 _sysNote 入历史', /_sysNote:\s*true/.test(s) && /该你自己压了/.test(s));
  t.ok('C3 makeSelfNoteGate 剪流', /makeSelfNoteGate\(\)/.test(s) && /_subNoteGate\.push\(/.test(s));
  t.ok('C3 saveSelfNote 收单（exp-guard 同一闸在内）',
    /saveSelfNote\(\s*subSessionId\s*,\s*_liveNote\s*,\s*\{\s*messages\s*\}\s*\)/.test(s));
  t.ok('C3 buildRescueNote 兜底', /buildRescueNote\(\s*messages/.test(s));
  t.ok('C3 拒收并回正文（不丢字）', /_liveNote/.test(s) && /并回正文/.test(read('src/subagent.mjs')));
  /* C4/C5 streamChat onCompressing 透传 */
  t.ok('C4 streamChat 传 onCompressing（活代码）',
    /onCompressing:\s*\(\(on,\s*info\)/.test(s));
  t.ok('C5 救援灭灯带 rescue:true（同主路 agent.mjs:2483）',
    /rescue:\s*true/.test(s));
  t.ok('C4 _subLightOn/_subLightOff 亮灭灯对',
    /_subLightOn\s*=\s*\(\)\s*=>/.test(s) && /_subLightOff\s*=\s*\(info\)\s*=>/.test(s));
  /* C6 整段实况 + 工具尾一行版保留 */
  t.ok('C6 轮首整段 ctxLiveText(subSessionId, { model, estimate })',
    /ctxLiveText\(\s*subSessionId\s*,\s*\{\s*model:\s*_subModelName\s*,\s*estimate:/.test(s));
  t.ok('C6 工具尾 ctxLiveLine 一行版仍在', /ctxLiveLine\(/.test(s));
  /* C7 电量段现算 */
  t.ok('C7 batterySeg(readBatteryNow()) 现算拼整段尾',
    /batterySeg\(\s*readBatteryNow\(\)\s*\)/.test(s));
  /* P4 防重复：既有拼法不许被规矩块挤掉 */
  const raw = read('src/subagent.mjs');
  t.ok('P4 persona 优先链仍在（本人设优先 + __ownPersona 活代码）',
    raw.includes('本人设优先') && /__ownPersona/.test(s));
  t.ok('P4 bottomLines 仍在', /bottomLines/.test(s));
  t.ok('P4 identityNote 仍在', /identityNote/.test(s));
}

/* ═══ P1/P2/P3：persona 真导出 + subagent 展开 ═══════════════════ */
{
  const p = live('src/persona.mjs');
  t.ok('P1/P2 persona 导出 subagentRulesBlock',
    /export\s+function\s+subagentRulesBlock\s*\(/.test(p));
  /* 导出体须真含下列块（剥注释后判活代码，非注释提及） */
  const bodyIdx = p.indexOf('export function subagentRulesBlock');
  const body = bodyIdx >= 0 ? p.slice(bodyIdx, bodyIdx + 6000) : '';
  t.ok('P1 含 OWNER_RULES_BLOCK（含意图判定）', body.includes('OWNER_RULES_BLOCK'));
  t.ok('P2 含 WORK_STYLE_BLOCK', body.includes('WORK_STYLE_BLOCK'));
  t.ok('P2 含 SELF_CHECK/TASTE/FORMAT/WEB_FIRST/AI_FLAVOR',
    body.includes('SELF_CHECK_BLOCK') && body.includes('TASTE_BLOCK')
    && body.includes('FORMAT_BLOCK') && body.includes('WEB_FIRST_BLOCK') && body.includes('AI_FLAVOR_BLOCK'));
  t.ok('P2 含 REPORT/ADAPT/AUTONOMY', body.includes('REPORT_BLOCK') && body.includes('ADAPT_BLOCK') && body.includes('AUTONOMY_BLOCK'));
  t.ok('P3 含 skillIndexBlock()', /skillIndexBlock\(\)/.test(body));
  t.ok('P2 含 knowIndexBlock()', /knowIndexBlock\(\)/.test(body));
  t.ok('C3 persona 侧含 renderSelfCompressBlock()（子路自压前先知道怎么写）', /renderSelfCompressBlock\(\)/.test(body));
  const s = live('src/subagent.mjs');
  t.ok('P1-P3 subagent import subagentRulesBlock', /subagentRulesBlock/.test(s));
  t.ok('P1-P3 subagent 拼装展开（gateSessionId 功能开关同尺子）',
    /subagentRulesBlock\(\s*gateSessionId\s*\)/.test(s));
}

/* ═══ V2/V3 同步两路 + V5 后台路 + K3 ═══════════════════ */
{
  const tools = live('src/tools.mjs');
  const team = live('src/team.mjs');
  /* spawn_worker 同步段（__tid 作用域） */
  t.ok('V2 spawn_worker 同步 onDelta 活代码', /onDelta:\s*\(chunk\)\s*=>/.test(tools));
  t.ok('V2/V3 同步 delta 台账直落 kind:delta', /noteWorkerProgress\([^)]*kind:\s*'delta'/.test(tools));
  t.ok('V2/V3 同步 think 台账直落 kind:think', /noteWorkerProgress\([^)]*kind:\s*'think'/.test(tools));
  t.ok('V2/V3 同步 onCompressing 活代码', /onCompressing:\s*__onCompressingSync/.test(tools));
  t.ok('V2/V3 同步两路都有 onDelta（spawn_worker + spawn_workers）',
    (tools.match(/onDelta:\s*\(chunk\)/g) || []).length >= 2);
  t.ok('V2/V3 同步两路都有 onReasoning',
    (tools.match(/onReasoning:/g) || []).length >= 2);
  t.ok('V2/V3 同步两路都有 onCompressing 传参',
    (tools.match(/onCompressing:\s*__onCompressingSync/g) || []).length >= 2);
  /* team 后台路 */
  t.ok('V5 team delta 台账直落', /noteWorkerProgress\(\s*sid\s*,\s*key\s*,\s*__t\s*,\s*\{\s*kind:\s*'delta'\s*\}\s*\)/.test(team));
  t.ok('V5 team think 台账直落', /noteWorkerProgress\(\s*sid\s*,\s*key\s*,\s*__clipped\s*,\s*\{\s*kind:\s*'think'\s*\}\s*\)/.test(team));
  t.ok('C4 team onCompressing 活代码', /onCompressing:\s*\(\(on,\s*info\)/.test(team));
  /* K3：end note 截 400 仍在 + 口径注释钉（原文判，注释即锚） */
  const rawTools = read('src/tools.mjs');
  t.ok('K3 end note 仍截 400（摘要口径）', /note:\s*text\.slice\(0,\s*400\)/.test(rawTools));
  t.ok('K3 注释钉「过程正文由 delta 步承载」', rawTools.includes('过程正文由 delta 步'));
  /* V4 裁定锚（原文判：注释即裁定记录，活代码再钉信箱单播不回正文） */
  t.ok('V4 裁定锚：直返不进柜 + 留待主人裁定',
    rawTools.includes('直返形态不进柜') && rawTools.includes('留待主人裁定'));
  t.ok('V4 信箱单播仍在（pushWhaleSays）', /pushWhaleSays/.test(tools));
  t.ok('V4 对主智能体不回正文（防复读口径仍在）', /别抄/.test(rawTools) || /别把她的话再说一遍/.test(rawTools));
  /* V5 收尾补摘兜底仍在（server） */
  const srv = live('src/server.mjs');
  t.ok('V5 server 收尾补摘兜底仍在（_workers 摘 delta/think）',
    /_ev\.kind\s*!==\s*'delta'\s*&&\s*_ev\.kind\s*!==\s*'think'/.test(srv));
}

/* ═══ 行为：task-mode kind 台账真落盘 + 快照同形状 ═══════════
 * 数据隔离由 _harness_util → _isolate-env 在任何 src import 前完成
 * （MINI_AGENT_DATA 已指向临时目录），此处直接用会话名隔离，不另设 env。 */
{
  const tmp = null;
  try {
    const tm = await import('../src/task-mode.mjs');
    const w = tm.noteWorker('parity行为探针', { name: '工-探', task: '探活', status: 'running' });
    const wid = String(w.id);
    tm.noteWorkerProgress('parity行为探针', wid, '过程第一段正文', { kind: 'delta' });
    tm.noteWorkerProgress('parity行为探针', wid, '想了想的思考', { kind: 'think' });
    tm.noteWorkerProgress('parity行为探针', wid, '普通流水一行');
    const snap = tm.workersSnapshot('parity行为探针');
    const rec = (snap.workers || snap || []).find((x) => String(x.id) === wid) || (snap.workers || []).find((x) => String(x.id) === wid);
    const steps = (rec && rec.steps) || [];
    t.ok('行为：delta 直落台账且快照同形状输出',
      steps.some((s) => s.kind === 'delta' && String(s.text).includes('过程第一段')));
    t.ok('行为：think 直落台账且快照同形状输出',
      steps.some((s) => s.kind === 'think' && String(s.text).includes('想了想')));
    t.ok('行为：老纯文本步仍当 step（零改动）',
      steps.some((s) => s.kind === 'step' && String(s.t).includes('普通流水')));
  } catch (e) {
    t.ok('行为探针可跑（task-mode import/落盘）', false, e && e.message ? String(e.message).slice(0, 160) : String(e));
  }
}

/* ═══ #825 诊断断言：catch 不许只吞 err.message ═══ */
{
  const raw = read('src/subagent.mjs');
  const idx = raw.lastIndexOf('子智能体出错了：');
  const near = idx >= 0 ? raw.slice(Math.max(0, idx - 1200), idx + 900) : '';
  t.ok('诊断：子路 catch 邻域记录 err.stack（stack 变量 + 落盘 diag.log/console + 返回 stack 字段），主人可读 message 保留',
    /const\s+_errStack\s*=\s*String\(\s*err\?\.stack/.test(near)
    && /\[subagent-error\]/.test(near) && /diag\.log/.test(near)
    && /stack:\s*_errStack/.test(near)
    && /`子智能体出错了：\$\{_errMsg\}`/.test(near));
}

/* ═══ #825 行为：模型名非空、ctxLiveText 非空时子路真入口跑一轮（本地假模型桩，零外部请求） ═══
 * 子进程独立 MINI_AGENT_DATA + 自起 127.0.0.1 假模型服务：不受父进程已加载的 config 影响，
 * 模型名经 models.json 配成非空（'qa-sub-model'），确保 ctxLiveText 必返非空整段。
 * 临时把 `let systemPrompt` 改回 `const` 时，这两条必红、门禁 EXIT=1。 */
{
  let probe = null;
  let childErr = '';
  try {
    const { execFileSync } = await import('node:child_process');
    const { pathToFileURL } = await import('node:url');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const subUrl = pathToFileURL(join(ROOT, 'src/subagent.mjs')).href;
    const childCode = `
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const requests = [];
const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    let raw = '';
    for await (const c of req) raw += c;
    requests.push(JSON.parse(raw));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: { role: 'assistant', content: '子Agent本地桩正常回复正文' } }] }) + '\\n\\n');
    res.end('data: ' + JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 } }) + '\\n\\ndata: [DONE]\\n\\n');
    return;
  }
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseURL = 'http://127.0.0.1:' + server.address().port + '/v1';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-parity-sub-'));
process.env.MINI_AGENT_DATA = dataDir;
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
let out = {};
try {
  const { runSubagent } = await import(${JSON.stringify(subUrl)});
  const r = await runSubagent({ task: '只回一句测试话', model: 'mqatest001', sessionId: 'parity-sub-' + Date.now().toString(36), maxRounds: 3, timeoutMs: 20000 });
  const msgs = requests.length ? (requests[0].messages || []) : [];
  const userSetup = msgs.find((m) => m.role === 'user' && String(m.content || '').includes('下面是这次要办的事'));
  const body = userSetup ? String(userSetup.content || '') : '';
  out = {
    ok: r.ok === true, rounds: Number(r.rounds) || 0, text: String(r.text || ''),
    reqCount: requests.length, modelSent: requests[0] ? String(requests[0].model || '') : '',
    liveOk: body.includes('【上下文实况 · 每轮自动刷新'), battOk: /· 电量(未知|\\d+%)/.test(body),
    sysRoleIntact: msgs.some((m) => m.role === 'system' && String(m.content || '').includes('【本轮身份锚】')),
  };
} catch (e) {
  out = { ok: false, text: 'THREW:' + (e && e.message ? e.message : String(e)), reqCount: requests.length, rounds: 0 };
} finally {
  try { server.closeAllConnections?.(); server.close(); } catch {}
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
}
console.log('PROBE_JSON=' + JSON.stringify(out));
`;
    const outTxt = execFileSync(process.execPath, ['--input-type=module', '-e', childCode], {
      cwd: ROOT,
      env: { ...process.env, MINI_AGENT_DATA: '' },
      encoding: 'utf8',
      timeout: 45000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const m = outTxt.match(/PROBE_JSON=(\{.*\})/);
    probe = m ? JSON.parse(m[1]) : null;
  } catch (e) {
    childErr = String(e?.stderr || e?.message || e).slice(0, 300);
  }
  t.ok('行为：模型名非空时子路真入口一轮跑通（不抛 Assignment to constant，返回非空正文而非「子智能体出错了」）',
    !!probe && probe.ok && probe.rounds >= 1 && probe.reqCount >= 1 && probe.modelSent === 'qa-sub-model'
    && probe.text.includes('子Agent本地桩正常回复正文') && !probe.text.includes('子智能体出错了'),
    probe ? '' : childErr || '子进程无输出');
  t.ok('行为：子路组装设定消息同时含 ctxLiveText 实况特征段与 batterySeg 电量段（身份锚 system 仍在）',
    !!probe && probe.liveOk && probe.battOk && probe.sysRoleIntact,
    probe ? '' : childErr || '子进程无输出');
}

t.done();

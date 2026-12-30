#!/usr/bin/env node
/**
 * check-ctx-live-realtime —— #797「上下文长度像时间一样实时看到」门禁。
 *
 * 三个注入点逐个钉死（缺一即红）：
 *   ① 主路轮首：agent.mjs contextMessage → ctxLiveText 整段块，现算 estimateTokens(messages) 传入；
 *   ② 主路工具后尾巴：agent.mjs 工具结果末尾「〔程序实况·工具后〕」一行，真数口径 freshUsageOf + lastUsage；
 *   ③ 子路（desktop subagent.mjs + mobile SubAgentTool.java）：轮首一行 ctxLiveLine + 工具尾巴
 *      （手机子路工具尾巴由共用的 ToolLoop「〔程序实况·工具后〕」覆盖）。
 *
 * 数值口径直测 ctxLiveLine（不只 grep）：真数标「真数：上次网关回执」、估算标明非真数、
 * 窗口认得出标「官方标注」、认不出标兜底且明写「不是真值」、占比 = used/win。
 *
 * 注入红→绿自证：门禁支持 env XY_CTX_INJECT_BREAK=1 时故意把子路轮首注入那行抹掉，
 * 断言①③ segment 立刻变红（退出码非 0）；不设 env 时恢复绿。留痕见回执。
 *
 * 隔离：ctxLiveLine 直测走子进程 + MINI_AGENT_DATA 临时目录（同 check-ctx-live.mjs 口径），
 * 自证 config.dataDir == 临时目录，否则判假红直接退出非零。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BREAK = process.env.XY_CTX_INJECT_BREAK === '1';
let fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { console.log('  ✓ ' + name); return true; }
  fail += 1;
  console.log('  ✗ ' + name + (extra ? '   ' + extra : ''));
  return false;
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const agent = read('src/agent.mjs');
const sub = read('src/subagent.mjs');
const ctxlive = read('src/ctx-live.mjs');
const mobileSub = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/SubAgentTool.java');
const mobileLoop = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java');
const mobileCtx = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/ContextMeter.java');
const mobileMain = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java');

/* 注入验证钩子：XY_CTX_INJECT_BREAK=1 时把 desktop 子路轮首那行抹掉（模拟摘注入），
 * 门禁必须因此变红 —— 证明断言真的指着那一行，而不是全文件搜个词就绿。
 * 【#813 C6 升级】子路轮首由一行版 ctxLiveLine 升级为整段 ctxLiveText（见断言[3]），
 * 注入钩子同步指新行：抹掉整段注入行后断言必须变红。 */
const subForAssert = BREAK ? sub.replace(/_subCtxText = ctxLiveText\(subSessionId, \{ model: _subModelName, estimate: _est0 \}\);/, '')
  : sub;
ok('注入验证钩子自证（摘掉轮首注入后字符串确实不在）',
  BREAK ? !/_subCtxText = ctxLiveText\(subSessionId/.test(subForAssert) : /_subCtxText = ctxLiveText\(subSessionId/.test(subForAssert));

console.log('[1] 主路轮首：ctxLive 整段块 + 现算 estimate 传入');
ok('contextMessage 把 _ctxLive 拼进返回数组末尾',
  /_memT,\s*_plan,\s*(?:_persist,\s*)?_now,\s*_ctxLive\]/.test(agent));
ok('ctxLiveText 在 contextMessage 里现算（model+effectiveContextLimit+estimate）',
  /_ctxLive = ctxLiveText\(sessionId, \{[\s\S]{0,300}model: _m,[\s\S]{0,300}limit: effectiveContextLimit\(_m\),[\s\S]{0,300}estimate:/.test(agent));
ok('runAgent 组装那一刻现算 _estForCtx = estimateTokens(messages, sessionId)',
  /const ctx = contextMessage\(sessionId, \{ safeMode, safeWord, agentId, estimate: _estForCtx \}\)/.test(agent)
  && /_estForCtx = estimateTokens\(messages, sessionId\)/.test(agent));
ok('refreshSystem 缺省 true 且无调用方传 false（续跑/med 不绕过注入点）',
  /refreshSystem = true,/.test(agent) && !/refreshSystem:\s*false/.test(agent)
  && !/refreshSystem\s*=\s*false/.test(agent.replace(/refreshSystem = true,/g, '')));

console.log('[2] 主路工具后尾巴：真数优先 freshUsageOf、窗口标注、占比');
ok('尾巴文案存在（〔程序实况·工具后〕当前上下文约 … token … / 模型窗口 …，已用约 …%）',
  /〔程序实况·工具后〕当前上下文约/.test(agent) && /已用约/.test(agent));
ok('真数判据 = freshUsageOf + lastUsage.prompt_tokens>0（本轮拿到过回执才标真数）',
  /const _fu = freshUsageOf\(sessionId\);[\s\S]{0,220}lastUsage && Number\(lastUsage\.prompt_tokens\) > 0/.test(agent));
ok('真数标「真数：上次网关回执」（物理滞后照实写上次）',
  /（真数：上次网关回执）/.test(agent));
ok('无真数落回现算 estimateTokens([...messages, {role:\'tool\'…}]) 并标本地估算',
  /estimateTokens\(\[\.\.\.messages, \{ role: 'tool', content: toolContent \}\], sessionId\)/.test(agent)
  && /（本地估算）/.test(agent));
ok('窗口认得出标官方标注、认不出标兜底不是真值（windowIsKnown 分开说）',
  /windowIsKnown\(turnModel\)/.test(agent) && /（官方标注）/.test(agent) && /（认不出，按兜底估，不是真值）/.test(agent));
ok('占比 = round(used/win*100)',
  /Math\.round\(\(_ctxUsed \/ _ctxWin\) \* 100\)/.test(agent));
ok('回执记账：noteUsage(sessionId,{tokens:prompt_tokens}) + noteRealTokens 校准系数（下一圈估算现读新生效）',
  /noteUsage\(sessionId, \{ tokens: Number\(usage\.prompt_tokens \?\? 0\)/.test(agent)
  && /noteRealTokens\(realPrompt, est, sessionId\)/.test(agent));

console.log('[3] 子路 desktop（#813 C6 轮首整段）：轮首整段 + 工具后尾巴 + usage 记账');
/* 【#813 C6】子路轮首升级整段 ctxLiveText（同主路 _ctxLive 口径，含水位/压缩日志/卡住警告），
 * 工具尾巴仍一行版 ctxLiveLine（见下「子路工具后尾巴」断言，不许被整段挤掉）。 */
ok('子路轮首整段现算并挂进 systemPrompt 尾（_subCtxText → systemPrompt +=）',
  /_subCtxText = ctxLiveText\(subSessionId, \{ model: _subModelName, estimate: _est0 \}\)/.test(subForAssert)
  && /_subCtxText\) systemPrompt \+=/.test(subForAssert));
ok('子路轮首估算现算（estimateTokens 含 sysAnchor+设定+任务，键 subSessionId）',
  /estimateTokens\(\[\{ role: 'system', content: sysAnchor \}, \{ role: 'user', content: systemPrompt \+ cleanTask \}\]/.test(subForAssert));
ok('子路工具后尾巴：挂进 _toolBody 进 tool 消息（不新加消息）',
  /_toolBody \+= '\\n\\n' \+ _line2/.test(subForAssert) && /content: _toolBody,/.test(subForAssert));
ok('子路尾巴真数判据同主路：freshUsageOf + _subLastUsage 回执暂存',
  /freshUsageOf\(subSessionId\)/.test(subForAssert) && /_subLastUsage\.get\(subSessionId\)/.test(subForAssert));
ok('子路 usage 记账：noteUsage(subSessionId) + noteRealTokens(…, subSessionId)（自建账不串主会话）',
  /noteUsage\(subSessionId, \{ tokens:/.test(subForAssert) && /noteRealTokens\(Math\.round\(_pt\), _estU, subSessionId\)/.test(subForAssert));
ok('ctxLiveLine 一行口径全在：真数：上次网关回执 / 本地估算，不是真数 / 官方标注 / 认不出…不是真值',
  /真数：上次网关回执/.test(ctxlive) && /本地估算，不是真数/.test(ctxlive)
  && /官方标注/.test(ctxlive) && /认不出，按兜底/.test(ctxlive) && /不是真值/.test(ctxlive));
ok('ctxLiveLine 量不出跳过（无模型/无真数无估算→空串）且 try 兜住',
  /if \(!model\) return ''/.test(ctxlive) && /if \(!\(used > 0\)\) return ''/.test(ctxlive));

console.log('[4] 手机端：主路 liveBlock 每轮现算 + ToolLoop 工具尾巴 + 子路轮首');
ok('ContextMeter.liveBlock 存在且分开报真数/估算（payloadMessages 现算 estimateTokens）',
  /public static String liveBlock\(/.test(mobileCtx) && /estimateTokens\(payloadMessages\)/.test(mobileCtx)
  && /官方标注/.test(mobileCtx) && /这个窗口不是真值/.test(mobileCtx));
ok('主路组装点每轮调用 liveBlock（LocalChatActivity，参数含 requestMessages + lastPromptTokens 真数）',
  /ContextMeter\.liveBlock\(model, target\.messages\.length\(\),[\s\S]{0,300}requestMessages,[\s\S]{0,200}target\.lastPromptTokens/.test(mobileMain));
ok('ToolLoop 工具尾巴齐（真数：上次网关回执 / 本地估算 / 官方标注 / 认不出…不是真值 / 占比）',
  /〔程序实况·工具后〕当前上下文约/.test(mobileLoop)
  && /真数：上次网关回执/.test(mobileLoop) && /本地估算/.test(mobileLoop)
  && /官方标注/.test(mobileLoop) && /认不出，按兜底估，不是真值/.test(mobileLoop)
  && /Math\.round\(used \* 100\.0 \/ win\)/.test(mobileLoop)
  && /windowKnown\(model\)/.test(mobileLoop));
ok('手机子路轮首一行存在（SubAgentTool.ctxLiveLineForJob 现算 estimateTokens(probe)）',
  /ctxLiveLineForJob\(Job job\)/.test(mobileSub)
  && /ContextMeter\.estimateTokens\(probe\)/.test(mobileSub)
  && /〔程序实况·子路轮首〕当前上下文约/.test(mobileSub));
ok('手机子路走共用 ToolLoop（工具尾巴自动覆盖子路，无需第二份）',
  /new ToolLoop\(url, key, msgs,/.test(mobileSub));

console.log('[5] ctxLiveLine 数值口径直测（子进程隔离）');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-ctxlive-rt-'));
const probe = `
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = ${JSON.stringify(ROOT)};
const asUrl = (p) => pathToFileURL(p).href;
const { config } = await import(asUrl(path.join(root, 'src/config.mjs')));
const M = await import(asUrl(path.join(root, 'src/ctx-live.mjs')));
const out = { dataDir: config.dataDir, cases: {} };
// 估算档：known 窗口 deepseek-v4.1-flash = 1,000,000；estimate 120000 → 12%
out.cases.estKnown = M.ctxLiveLine('rt-est', { model: 'deepseek-v4.1-flash', estimate: 120000 });
// 估算档：未知模型 → 兜底 128000 明写不是真值；estimate 64000 → 50%
out.cases.estUnknown = M.ctxLiveLine('rt-est-2', { model: 'totally-made-up-model-zzz', estimate: 64000 });
// 真数档：noteUsage 后 fresh → 标真数：上次网关回执；412336/1000000 → 41%
M.noteUsage('rt-real', { tokens: 412336, model: 'deepseek-v4.1-flash' });
out.cases.realLine = M.ctxLiveLine('rt-real', { model: 'deepseek-v4.1-flash', estimate: 999999 });
// 压过之后真值失效 → 只能估算（显式 realTokens 不传时 fresh 已挡 stale）
M.noteCompress('rt-real', { before: 412336, after: 200000, limit: 700000, estBefore: 400000, estAfter: 200000 });
out.cases.afterCompress = M.ctxLiveLine('rt-real', { model: 'deepseek-v4.1-flash', estimate: 200000 });
// 量不出：无模型 / 有模型无真数无估算
out.cases.noModel = M.ctxLiveLine('rt-none', { estimate: 5000 });
out.cases.nothing = M.ctxLiveLine('rt-none2', { model: 'deepseek-v4.1-flash' });
console.log(JSON.stringify(out));
`;
const run = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
  cwd: ROOT,
  env: { ...process.env, MINI_AGENT_DATA: tmp },
  encoding: 'utf8',
});
let R = null;
try { R = JSON.parse(String(run.stdout || '').trim().split('\n').pop()); } catch {}
if (!R || run.status !== 0) {
  console.log('  ✗ 子进程没跑通：' + String(run.stderr || '').slice(0, 800));
  fail += 1;
} else {
  ok('子进程 config.dataDir == 临时目录（隔离成立）', path.resolve(R.dataDir) === path.resolve(tmp), '实际 ' + R.dataDir);
  const C = R.cases || {};
  ok('估算档（known 窗口）：含本地估算、不是真数，绝不标真数值',
    /本地估算，不是真数/.test(String(C.estKnown || '')) && /120,000/.test(String(C.estKnown || ''))
    && !/真数：上次网关回执/.test(String(C.estKnown || '')), String(C.estKnown || ''));
  ok('估算档 known 窗口标官方标注 + 1,000,000 + 已用约 12%',
    /官方标注/.test(String(C.estKnown || '')) && /1,000,000/.test(String(C.estKnown || ''))
    && /已用约 12%/.test(String(C.estKnown || '')), String(C.estKnown || ''));
  ok('未知窗口：明写认不出/兜底 128,000/不是真值，绝不冒充官方',
    /认不出/.test(String(C.estUnknown || '')) && /128,000/.test(String(C.estUnknown || ''))
    && /不是真值/.test(String(C.estUnknown || '')) && !/官方标注/.test(String(C.estUnknown || '')), String(C.estUnknown || ''));
  ok('未知窗口占比 = 64,000/128,000 → 已用约 50%',
    /已用约 50%/.test(String(C.estUnknown || '')), String(C.estUnknown || ''));
  ok('真数档：标真数：上次网关回执 + 412,336（不是估算 999,999），占比 41%',
    /真数：上次网关回执/.test(String(C.realLine || '')) && /412,336/.test(String(C.realLine || ''))
    && !/999,999/.test(String(C.realLine || '')) && /已用约 41%/.test(String(C.realLine || '')), String(C.realLine || ''));
  ok('压过之后真值失效 → 落回本地估算 200,000，不拿旧真数冒充',
    /本地估算/.test(String(C.afterCompress || '')) && /200,000/.test(String(C.afterCompress || ''))
    && !/412,336/.test(String(C.afterCompress || '')), String(C.afterCompress || ''));
  ok('量不出跳过：无模型→空串；有模型无真数无估算→空串',
    C.noModel === '' && C.nothing === '', JSON.stringify(C));
  ok('一行长度 ≤256 字',
    [C.estKnown, C.estUnknown, C.realLine, C.afterCompress].every((s) => String(s || '').length <= 256));
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

console.log('[6] 注入验证态自证（是否处于故意摘注入的红态）');
console.log('  ' + (BREAK ? 'XY_CTX_INJECT_BREAK=1：子路轮首注入被摘，期望本门禁变红（退出码非 0）' : '正常态：期望全绿'));

console.log('');
if (fail) {
  console.log('FAILED：' + fail + ' 条不成立' + (BREAK ? '（故意摘注入的红态，符合注入验证预期）' : ''));
  process.exit(1);
}
console.log('ALL PASS');

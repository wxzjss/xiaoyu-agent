/**
 * 【#478-甲 步级水位复查门禁】工具批末尾只瘦 L2、不跑 L3、每轮只查一次。
 *
 * 守四件事：
 *   ① 静态位置：批末复查代码确实在 agent.mjs 里、且位于工具批循环
 *      （for (const call of assistantMsg.tool_calls)）之后、轮首闸门之外；
 *   ② 行为契约：直接调 slimHistory——本轮保护区（真人 user 之后）不瘦、
 *      保护区外又长又老的工具结果被瘦（守 slimHistory 自身契约，被批末调用复用）；
 *   ③ 红线：批末段不得新增 compressHistory 真压调用（selfNote 真压只许轮首那一处）；
 *   ④ 护栏：每轮一次的布尔量 slimmedAtStepEnd 存在且瘦后置位。
 *
 * 跑法：node scripts/check-compact-step-gate.mjs
 *       （文件头部已自带隔离：MINI_AGENT_DATA 指临时目录，见 _isolate-env.mjs）
 */
/* 【隔离】必须在任何 src import 之前把数据目录指走（学 check-slim-dead-pointer.mjs） */
import './_isolate-env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/* 不信外部已设的 MINI_AGENT_DATA 指向真目录：若没设就指临时目录；调用方跑门禁时
 * 应显式 export MINI_AGENT_DATA=$(mktemp -d)，这里的 mkdtempSync 兜底保证锁在临时区。 */
process.env.MINI_AGENT_DATA = process.env.MINI_AGENT_DATA
  || fs.mkdtempSync(path.join(os.tmpdir(), 'xy-step-gate-'));

const agentSrc = fs.readFileSync(path.join(here, '..', 'src', 'agent.mjs'), 'utf8');

let pass = 0; let fail = 0;
/* ok(name, cond, extra?) —— 签名照 check-slim-dead-pointer 的 (name, cond, extra) */
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

/* ── ① 静态位置：工具批之后、轮首之外 ── */
const toolLoopIdx = agentSrc.indexOf('for (const call of assistantMsg.tool_calls)');
const stepGateIdx = agentSrc.indexOf('slimmedAtStepEnd');
const firstSlimCallIdx = agentSrc.indexOf('slimHistory(messages, { sessionId })');
ok('①工具批循环锚点_for_const_call存在', toolLoopIdx >= 0,
  '没找到 for (const call of assistantMsg.tool_calls)');
ok('①步级护栏布尔量_slimmedAtStepEnd存在', stepGateIdx >= 0);
/* 批末 slimHistory 调用：第二个出现（第一个是轮首 1616 那处）；它必须在工具批循环之后 */
const stepSlimCallIdx = agentSrc.indexOf('slimHistory(messages, { sessionId })', firstSlimCallIdx + 1);
ok('①批末_slimHistory_调用存在且在工具批之后',
  stepSlimCallIdx > toolLoopIdx,
  'toolLoopIdx=' + toolLoopIdx + ' stepSlimIdx=' + stepSlimCallIdx);
/* 【1.1.111 改口径】_repeatHits 重复守卫已在 1.1.111（commit df07602 双端整拆重复/空转拦截）拆除；
 * 现行契约改为：批末 slimHistory 必须在整批工具结果全部回填（insertAgentToolResult）之后、
 * 且在本 round 循环收尾（回到下一轮模型请求）之前执行，同时确认 _repeatHits 没有复活。 */
const roundLoopIdx = agentSrc.indexOf('for (let round = 0; round < config.maxRounds; round++)');
const roundEndMarkIdx = agentSrc.indexOf('只有设了具体上限才会走到这里', stepSlimCallIdx);
const toolPushIdx = agentSrc.indexOf('insertAgentToolResult(messages, {', toolLoopIdx);
ok('①批末复查在整批工具结果回填之后且下一轮请求之前（_repeatHits已拆）',
  roundLoopIdx >= 0 && toolLoopIdx > roundLoopIdx && toolPushIdx > toolLoopIdx
  && stepSlimCallIdx > toolPushIdx && roundEndMarkIdx > stepSlimCallIdx
  && !agentSrc.includes('_repeatHits'),
  'round=' + roundLoopIdx + ' tool=' + toolLoopIdx + ' push=' + toolPushIdx + ' stepSlim=' + stepSlimCallIdx + ' roundEnd=' + roundEndMarkIdx);

/* ── ④ 护栏：布尔量存在且瘦后置位 ── */
const guardDecl = /let slimmedAtStepEnd = false;/.test(agentSrc);
const guardSet = /slimmedAtStepEnd = true;/.test(agentSrc);
const guardUse = /if \(!slimmedAtStepEnd && !signal\?\.\aborted\)/.test(agentSrc);
ok('④护栏声明_let_slimmedAtStepEnd_false', guardDecl);
ok('④护栏使用前查_!slimmedAtStepEnd', guardUse);
ok('④护栏瘦前置位_slimmedAtStepEnd_true', guardSet);

/* ── ③ 红线：批末段不得有 compressHistory 真压（带 selfNote 的调用只许轮首那处） ── */
/* 批末段起点 = 步级护栏注释块；在此之后到文件尾，出现 compressHistory( 且带 selfNote 即红 */
const stepBlockStart = agentSrc.indexOf('#478-甲 步级水位复查');
const stepBlock = stepBlockStart >= 0 ? agentSrc.slice(stepBlockStart) : '';
const stepCompressCalls = (stepBlock.match(/compressHistory\(/g) || []).length;
/* 注释里会提到 compressHistory 字样（说明红线），用带 selfNote: 判真压调用 */
ok('③批末段无带_selfNote_的_compressHistory_真压调用',
  !/compressHistory\(\{[\s\S]{0,600}selfNote:/.test(stepBlock),
  '批末段出现 selfNote 真压调用，L3 红线被破');
ok('③批末段只允许注释提及_compressHistory（调用数=0）',
  stepCompressCalls === 0,
  '批末段 compressHistory( 出现 ' + stepCompressCalls + ' 次，期望 0');

/* ── ② 行为契约：slimHistory 本轮豁免（turnStart） ── */
let slimHistory, estTokens, decideCompact;
try {
  ({ slimHistory, estTokens, decideCompact } = await import('../src/compact-core.mjs'));
} catch (e) {
  ok('②能导入_compact-core', false, String(e && e.message || e));
}
if (slimHistory) {
  /* 造历史：system + 旧区（真人 user 之前一段又长又老的 tool 结果）+ 真人 user（本轮起点）
   * + 本轮区（user 之后、尾巴保护区内）一条同样长的新鲜 tool 结果。
   * slimHistory 的 turnStart 豁免（compact-core.mjs:1345-1351）保证本轮区一条不瘦；
   * 尾巴保护区 keepFrom 取 Math.min(keepFrom, turnStart)，本轮区在 turnStart 之后 → 不动。
   * 旧区须在 stop 之前且长度 > 近档 400 字门槛才会被瘦。 */
  const sid = 'step-gate-test';
  const oldLong = 'OLD-' + 'o'.repeat(6000);
  const freshLong = 'FRESH-' + 'f'.repeat(6000);
  const msgs = [
    { role: 'system', content: 'you are x' },
    { role: 'assistant', content: '上一轮的话' },
    { role: 'tool', tool_call_id: 'old1', content: oldLong },
    { role: 'user', content: '这一轮主人新说的话（本轮起点）' },
    { role: 'assistant', content: '好的我来看看', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: freshLong },
  ];
  const beforeFresh = msgs[5].content;
  const beforeOld = msgs[2].content;
  const beforeCount = msgs.length;
  /* 水位确认冲过 SOFT（abs 线 120k 或 ratio 线）：旧+新一共 12k 字约 8k token，
   * 不够 abs 线——这里只验 slimHistory 契约本身（不依赖水位），水位判断由
   * agent.mjs 的 decideCompact 负责（静态断言 ① 已守）。补 filler 把量级推过 SOFT。 */
  const filler = Array.from({ length: 40 }, (_, i) => ({
    role: 'tool', tool_call_id: 'f' + i, content: 'filler-' + i + '-' + 'z'.repeat(3000),
  }));
  const msgs2 = [msgs[0], msgs[1], msgs[2], ...filler, msgs[3], msgs[4], msgs[5]];
  const toks = estTokens(msgs2, sid);
  const tier = decideCompact({ ratio: toks / 128000, absTokens: toks }).tier;
  ok('②造数水位冲过SOFT（toks=' + toks + ' tier=' + tier + '）',
    tier === 'slim' || tier === 'hard',
    'toks=' + toks + ' tier=' + tier + '（造数不够大，契约测试失效）');
  const r = slimHistory(msgs2, { sessionId: sid });
  ok('②保护区外旧长结果被瘦（changed>0）', r && r.changed > 0,
    'changed=' + (r && r.changed));
  ok('②保护区外旧长结果变短', msgs2[2].content.length < beforeOld.length,
    'before=' + beforeOld.length + ' after=' + msgs2[2].content.length);
  ok('②本轮区新鲜长结果原样不动（turnStart 豁免）',
    msgs2[msgs2.length - 1].content === beforeFresh,
    '被改了：' + String(msgs2[msgs2.length - 1].content).slice(0, 80));
  ok('②条数不改（slimHistory 铁律①）', msgs2.length === beforeCount + filler.length,
    'before=' + (beforeCount + filler.length) + ' after=' + msgs2.length);
}

console.log('');
console.log('──── 步级水位复查门禁：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

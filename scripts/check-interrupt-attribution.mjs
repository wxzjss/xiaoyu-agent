// 【1.1.74 门禁】「误称主人按停止」根治三件套守门（电脑版）
//   背景（主人报·鲸落修复鱼）：她没按停止却自动回复「刚才你按了停止」。
//   实证：全仓无该话术原文——是她对中断事件的错误归因。
//   ① 落盘盖 _stopReason（reason=stop→user，其余→interrupted）
//   ② 发请求前把 interrupted 中译成 _sysNote 程序提示（只进 wire、不进真历史）
//   ③ 提示词「中断归因·不许甩锅给主人」常驻（无标注不许说主人按了停止）
//   ④ 断流自动接回 maybeResumeAfterInterrupt：非 stop 才接、次数闸、子 Agent 在跑不插队、
//      耗尽落可见提示；接线在主轮 catch 与排队轮 catch 两处
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const server = RD('src/server.mjs');
const agent = RD('src/agent.mjs');
const persona = RD('src/persona.mjs');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① 中断原因落盘标注（server） ==');
ok('落盘时按 signal.reason 盖 _stopReason', /_stopReason: _stopReason === 'stop' \? 'user' : 'interrupted'/.test(server));
ok('中断条仍带 _stopped（老判据不丢）', /_stopped: true/.test(server));

console.log('== ② 发请求前中译提示（agent） ==');
ok('尾巴是 interrupted 时 wire 尾追加程序提示', /_lm\._stopReason === 'interrupted'/.test(agent));
ok('提示原话点名「不是主人点的停止」', agent.includes('不是主人点的停止'));
ok('只进 wire 不进真历史（concat 新数组）', /sendMessages = sendMessages\.concat/.test(agent));
ok('_stopNotified 防重复加', /_stopNotified/.test(agent));

console.log('== ③ 提示词不甩锅规矩（persona） ==');
ok('常驻块标题在', persona.includes('【中断归因 · 不许甩锅给主人】'));
ok('规则：无标注不许说按了停止', persona.includes('不许说「刚才你按了停止」'));
ok('规则：如实说断流或说不知道', persona.includes('如实说被上游断流/系统打断，或说不知道'));
ok('接在 AUTONOMY_BLOCK 之后', persona.indexOf('不许甩锅给主人') > persona.indexOf('parts.push(AUTONOMY_BLOCK)'));

console.log('== ④ 断流自动接回（server） ==');
ok('maybeResumeAfterInterrupt 函数在', /function maybeResumeAfterInterrupt\(/.test(server));
ok('reason=stop 绝不接回', /String\(ac\.signal\.reason \?\? ''\) === 'stop'\) return false/.test(server));
ok('次数闸(>=3 喊人) + 子 Agent 在跑不插队',
  server.includes("_n >= 3") && server.includes('resume-after-interrupt-skip-busy'));
ok('耗尽落可见提示 _resumeHandoff', server.includes('_resumeHandoff'));
ok('接回提示 _sysNote 且原话「主人没按」', server.includes('_resumeAuto') && server.includes('主人没按'));
ok('主轮 catch 接线', (server.match(/maybeResumeAfterInterrupt\(sessionId, ac\)/g) || []).length >= 2);
ok('接回走 startQueuedTurn', /startQueuedTurn\(sessionId, null\)/.test(server));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);

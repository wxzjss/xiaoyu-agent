// 【1.1.74 主人「搞」·子 Agent 空转保底】守门：repeat-guard 三规则接进子循环
//   背景：判死回收（6 分钟无真心跳）只兜「卡死」，不兜「活着空转」——子 Agent 循环里
//   连主轮那套同参/同指纹/失败近似都没有，只能靠主智能体看台账再停。
//   守：① subagent.mjs 真 import checkBeforeCall+noteResult（两个口都有）
//       ② 子循环里先判定后执行（__rgBlock 在 runTool 之前）
//       ③ 被拦那次合成 BLOCKED 结果、补台账行、profile 分流都不误判成真失败
//       ④ noteResult 只在非 _repeatBlocked 且在权限内的真跑上记账
//       ⑤ 键盘用 subSessionId 独立账本、不串主人会话
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const sub = RD('src/subagent.mjs');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① 接线存在 ==');
ok('import checkBeforeCall', /import \{ checkBeforeCall[,\s]/.test(sub) && sub.includes("from './harness/repeat-guard.mjs'"));
ok('import noteResult', /noteResult/.test(sub.split('\n').find((l) => l.includes('repeat-guard')) || ''));
ok('子循环判定 __rgBlock', sub.includes('__rgBlock = checkBeforeCall(subSessionId, tc.name, tc.arguments)'));
ok('被拦合成 PreToolUse 结果', sub.includes('Tool call blocked by PreToolUse hook: '));
ok('被拦带 _repeatBlocked 标记', sub.includes('_repeatBlocked: true'));
ok('跑完记账（真跑才记）', /if \(!\(out && out\._repeatBlocked\) && allowed\.has\(tc\.name\)\)/.test(sub)
  && sub.includes('noteResult(subSessionId, tc.name, tc.arguments, out.output, Boolean(out.ok))'));

console.log('== ② 分流不误判 ==');
/* 判死/台账走 out.ok；被拦那次 ok=false，台账行写「败」会让主智能体误以为工具真失败了——
 * 必须给一个可区分标签。用 trace 行原文核对：被拦时标题带「（守卫拦截）」。 */
ok('台账行给被拦留识别标', sub.includes('（守卫拦截）'));
/* 被拦不走 onBeat 的 tool 落地心跳（那跳只对真跑完的工具）——心跳真信号不能被合成结果污染。 */
ok('被拦不打 tool 心跳', !/if \(out\._repeatBlocked\)[\s\S]{0,200}onBeat\(\{ round, tool:/.test(sub));

console.log('== ③ 键独立不串主会话 ==');
ok('键=subSessionId 不是 gateSessionId', sub.includes('checkBeforeCall(subSessionId, tc.name, tc.arguments)')
  && sub.includes('noteResult(subSessionId, tc.name, tc.arguments'));
ok('键不是主人 sessionId 原样', !sub.includes('checkBeforeCall(gateSessionId, tc.name'));

console.log('== ④ 执行顺序：判定在 runTool 之前 ==');
const _iGuard = sub.indexOf('__rgBlock = checkBeforeCall(subSessionId');
const _iRun = sub.indexOf('out = await runTool(tc.name, tc.arguments, gateSessionId, abortCtrl.signal);');
ok('checkBeforeCall 在 runTool 之前', _iGuard > 0 && _iRun > _iGuard);
ok('被拦分支走 if/else if 链不双跑', sub.includes('} else if (!allowed.has(tc.name)) {'));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);

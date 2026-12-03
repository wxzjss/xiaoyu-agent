/**
 * check-tool-nudge.mjs — 守「50 次工具调用就催进度」这套机制**已经删干净**。
 *
 * 历史：
 *   2026-11-15 加（主人要「连续调 50 次工具就提醒她汇报进度」）；
 *   2026-11-16 改（那条提示只给她本人看，屏幕上不出现）；
 *   2026-11-27 主人要求**整个删掉**：「干的活长短由她自己判断，不该被一个固定刻度打断」。
 *
 * 所以本门禁从「守刻度」翻成「守不再长出这套机制」。判据反过来钉：
 *   ① server.mjs 里不再有 maybeNudgeProgress 函数；
 *   ② 不再有 TOOL_NUDGE_* 常量；
 *   ③ appendLiveCache 里没有调用点；
 *   ④ live 上不再有 _toolCalls / _nudged 记账；
 *   ⑤ 那句屏幕文案（「这一轮已经调了 N 次工具」）一个字都不留；
 *   ⑥ 源码里留着「为什么删」的交代 —— 防有人照旧版本悄悄接回去。
 *
 * 为什么还要门禁：删掉的功能最容易在下一次重构里被「好心恢复」；
 * 有这条在，谁想加回来就得先改门禁、也就必须看见上面这段主人原话。
 */
import { readFileSync } from 'node:fs';

const srv = readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
/* ③④ 判的是**代码里**还有没有 —— 注释里那段「删了什么」是留档，必须留着（⑥ 反过来钉它）。 */
const code = srv.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  [!!] ' + n + (x ? '  → ' + x : '')); }
};

ok('① 不再有 maybeNudgeProgress 函数',
  !/function\s+maybeNudgeProgress\s*\(/.test(code),
  '函数还在 —— 机制没删干净');

ok('② 不再有 TOOL_NUDGE_* 刻度常量',
  !/const\s+TOOL_NUDGE_[A-Z]+\s*=/.test(code),
  '常量还在，刻度迟早被接回去');

ok('③ appendLiveCache 里没有催进度调用（代码里，不含注释）',
  !/maybeNudgeProgress\s*\(/.test(code),
  '还有调用点在');

ok('④ live 上不再有 _toolCalls / _nudged 记账（代码里）',
  !/live\._toolCalls/.test(code) && !/live\._nudged/.test(code),
  '记账字段还留着');

ok('⑤ 那句屏幕文案一个字都不留',
  !/这一轮已经调了/.test(srv),
  '留着文案模板，早晚又被谁接回去');

ok('⑥ 源码里留着「为什么删」的交代（防止照旧版本接回来）',
  /现在整个机制不要了/.test(srv) && /别再有人照旧版本接回去/.test(srv),
  '注释里没写清为什么删 —— 下一个人只会看到一片空白，然后凭感觉加回来');

console.log('\n工具 nudge（已删，守不再长出）：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

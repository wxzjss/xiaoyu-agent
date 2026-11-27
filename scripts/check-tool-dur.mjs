/**
 * check-tool-dur.mjs — 守「柜子里的工具卡要显示【完成 · x分x秒】」这条链。
 *
 * 【为什么要有这个门禁 · 2026-11-23 主人要求】
 *
 * 主人原话：「给柜子里的工具调用显示的【完成】改为【完成 · x分x秒】这种形式」。
 *
 * 看着是个小文案，其实要**五个环节都对**才出得来一个数字：
 *   ① agent 开跑时记时刻（toolStartedAt）
 *   ② agent 收工时算毫秒 → 写进 role:'tool' 消息的 _durMs（落盘）+ tool_end 事件带 ms/ts
 *   ③ server 直播侧把 ms 挂到清单那条 item（items.push 的那些 k:'tool'）
 *   ④ server 历史侧 toolListOf 从 _durMs 读出来挂到 turn.tools[].ms
 *   ⑤ 前端两条路（items.js 历史/直播）都透传 ms，ToolCard 用 fmtDur 拼进状态文案
 *
 * 少任何一环，症状都一样：**界面上永远只有「完成」，没有耗时**，而且不报错。
 * 上一轮排查「派活一直转圈」的教训就是这类「静默丢失」最难查，所以钉成门禁。
 *
 * 只读源码，秒级完成。
 */
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const agent = read('src/agent.mjs');
const server = read('src/server.mjs');
const items = read('src-ui/items.js');
const toolCard = read('src-ui/ToolCard.jsx');
const workerCard = read('src-ui/WorkerCard.jsx');
const bridge = read('src-ui/bridge.js');

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  [!!] ' + n + (x ? '  → ' + x : '')); }
};

/* ① agent 侧：开跑要记时刻（两处 tool_start 都要记，并行批那条最容易漏） */
ok('① agent 开跑时记了 toolStartedAt', /toolStartedAt\.set\(/.test(agent),
  'src/agent.mjs 里找不到 toolStartedAt.set —— 没有起点就算不出耗时');
const setCount = (agent.match(/toolStartedAt\.set\(/g) || []).length;
ok('① 两处 tool_start 都记了起点（逐条 + 并行批）', setCount >= 2,
  '只找到 ' + setCount + ' 处 —— 并行批那条 onStart 漏了，并行工具就永远没有耗时');

/* ② agent 侧：耗时写进落盘消息 + 事件 */
ok('② role:tool 消息带 _durMs（刷新后还在）', /_durMs/.test(agent) && /\.\.\.\(_durMs \? \{ _durMs \}/.test(agent),
  '消息上没有 _durMs —— 历史侧就没有耗时了，一刷新数字全没');
ok('② tool_end 事件带 ms', /type: 'tool_end'[^}]*ms: _durMs/s.test(agent),
  'tool_end 事件里没有 ms —— 直播侧只能瞎猜，或者干脆不显示');

/* ③ server 直播侧：把 ms 挂到 item 上 */
ok('③ 直播侧 tool_end 分支算了 _ms 并挂到 item', /const _ms = \(\(\) => \{/.test(server) && /it\.ms = _ms/.test(server),
  'server.mjs 的 tool_end 分支没有把耗时挂到清单 item 上');

/* ④ server 历史侧：toolListOf 读 _durMs */
ok('④ 历史索引建了 toolDurs（从 _durMs）', /toolDurs\.set\(/.test(server) && /x\._durMs/.test(server),
  'server.mjs 没从消息的 _durMs 建索引 —— 历史工具卡没有耗时');
ok('④ toolListOf 产出 ms 字段', /toolListOf\(m, toolResults, toolDurs\)/.test(server) && /\.\.\.\(ms > 0 \? \{ ms \}/.test(server),
  'toolListOf 没把 ms 带进 turn.tools');

/* ⑤ 前端两条路都透传 ms */
const msPasses = (items.match(/ms: Number\((t|it)\.ms\) \|\| 0,/g) || []).length;
ok('⑤ items.js 历史 / 直播两条路都透传 ms', msPasses >= 2,
  '只找到 ' + msPasses + ' 处透传 —— 要么刚刷新没有、要么直播时没有');

/* ⑥ 文案：ToolCard 用 fmtDur 拼，且 fmtDur 只有一份实现 */
ok('⑥ ToolCard 状态文案拼了耗时', /statusText\(it\.status, it\.ms\)/.test(toolCard) && /fmtDur\(Number\(ms\)/.test(toolCard),
  'ToolCard.jsx 的 statusText 没接上 ms / 没调 fmtDur');
ok('⑥ statusText 用「 · 」分隔（不是括号或逗号）', /\+\s*' · '\s*\+\s*dur|\+ tail/.test(toolCard),
  '文案分隔符变了 —— 主人要的是「完成 · x分x秒」这个形状');
ok('⑥ fmtDur 在 bridge.js 里只有一份', /export function fmtDur/.test(bridge),
  'bridge.js 里没有 fmtDur');
ok('⑥ WorkerCard 不再自带 fmtDur 副本', !/function fmtDur/.test(workerCard),
  'WorkerCard.jsx 又写了一份 fmtDur —— 两个界面两种口径，早晚不一致');

/* ⑦ 老数据不许编数字：没耗时就是 0，不许退回 Date.now() 乱减 */
ok('⑦ 没有耗时就不画（不冒充 0秒）', /if \(s < 1\) return ''/.test(bridge),
  'fmtDur 没有把「不到 1 秒」滤掉，会出现「完成 · 0秒」');

console.log('\n── 工具卡耗时：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);

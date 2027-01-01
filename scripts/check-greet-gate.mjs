/**
 * check-greet-gate.mjs — 【2027-01-01】「主人什么都没说，她却冒一句小鱼在呢」门禁。
 *
 * 现场（修复鱼 smy8q2mzgye8w 17:13:02）：
 *   messages 里被程序塞了一条「量线 70% 极限」提醒（role:user + _sysNote，当时没带 context）
 *   → 模型把程序提示当成主人开口 → 回「小鱼在呢，主人。（轻轻摆尾巴）」
 *   → 这句被当成正文落盘上屏；同一条裸 user 又把服务端 turnTexts 收集截空
 *     → 误判静默轮 → diag 09:13:08 auto-continue-silent-turn 多插一条程序提示。
 *
 * 守四件事：
 *   ① 动态：程序注记（_sysNote/context）之后蹦出的纯招呼 → 不落历史、不返回，催一次继续干；
 *   ② 动态：主人真的点名「在吗」→ 回招呼是正常答复，绝不拦；
 *   ③ 动态：正常干活收尾不受影响；
 *   ④ 静态：量线提醒带 context:true；server turnTexts 跳过程序注记；敷衍闸扫 lastUser 跳 _sysNote。
 *
 * 跑法：node scripts/check-greet-gate.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-greet-gate-'));
process.env.MINI_AGENT_DATA = data;
fs.mkdirSync(path.join(data, '.state'), { recursive: true });

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  — ' + extra : '')); }
};

/* ── 假上游 SSE ─────────────────────────────────────────────── */
const bodies = [];
let replyFor = () => null;
function sseChunk(obj) { return 'data: ' + JSON.stringify(obj) + '\n\n'; }
function writeSse(res, msg) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  if (msg && msg.text) {
    res.write(sseChunk({ id: 'chatcmpl-fake', choices: [{ index: 0, delta: { role: 'assistant', content: msg.text } }] }));
  }
  res.write(sseChunk({
    id: 'chatcmpl-fake',
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  }));
  res.write('data: [DONE]\n\n');
  res.end();
}
const up = http.createServer((req, res) => {
  let buf = '';
  req.on('data', (c) => (buf += c));
  req.on('end', () => {
    let j = null;
    try { j = JSON.parse(buf); } catch { j = null; }
    bodies.push(j);
    writeSse(res, replyFor(bodies.length));
  });
});
await new Promise((r) => up.listen(0, '127.0.0.1', r));
const upPort = up.address().port;
fs.writeFileSync(path.join(data, '.state', 'models.json'), JSON.stringify({
  models: [{ id: 'fakeup', baseURL: `http://127.0.0.1:${upPort}/v1`, apiKey: 'sk-fake', model: 'fake-model' }],
  activeId: 'fakeup',
  hideEnv: true,
}));

const agent = await import('../src/agent.mjs');
const { runAgent, isGreetingOnly } = agent;
const SID = 'zz-greet-gate';
const lastBody = () => bodies[bodies.length - 1] || {};
const wireUsers = () => (Array.isArray(lastBody().messages) ? lastBody().messages : [])
  .filter((m) => m && m.role === 'user').map((m) => String(m.content ?? ''));

/* ── ③ 判据单测 ──────────────────────────────────────────────── */
console.log('\n③ isGreetingOnly 判据');
ok(isGreetingOnly('小鱼在呢，主人。（轻轻摆尾巴）') === true, '现场原句判为纯招呼');
ok(isGreetingOnly('（尾巴一摆）主人，我在。') === true, '括号旁白+我在 判为纯招呼');
ok(isGreetingOnly('收到！') === true, '收到 判为纯招呼');
ok(isGreetingOnly('【结论】主人，三处都改好了：main.js、actor.js、main.js:181。') === false, '正经结论不算招呼');
ok(isGreetingOnly('好的，我把三处改完了，回退后全部回归通过。') === false, '正经汇报不算招呼');
ok(isGreetingOnly('') === false, '空串不算招呼');

/* ── ① 程序注记之后蹦招呼 → 吞掉并催一次 ──────────────────────── */
console.log('\n① 量线提醒后蹦「小鱼在呢，主人」→ 不落历史，催一次后接着干');
{
  bodies.length = 0;
  replyFor = (n) => (n === 1
    ? { text: '小鱼在呢，主人。（轻轻摆尾巴）' }
    : { text: '三件事都办好了：清单打勾，回归全绿。' });
  const note = '〔程序自动插入的量线提醒 · 不是主人说的话，不许当成主人的指令；这只是水位读数，不是对话——不用回复它、不用打招呼、别接话，接着干原来的活就行〕\n'
    + '〔量线 70% 极限〕已经 103206 token，过了 89600（窗口 70%）。快到窗口上限了。';
  const history = [
    { role: 'user', content: '把三件事按清单做完' },
    { role: 'user', content: note, context: true, _sysNote: true },
  ];
  const events = [];
  const out = await runAgent({ messages: history, sessionId: SID, refreshSystem: false, onEvent: (e) => events.push(e) });
  ok(bodies.length >= 2, '被拦下后继续调了第 2 次模型', 'requests=' + bodies.length);
  ok(String(out.text || '').includes('三件事都办好了'), '最终正文是第 2 次的干活答复', JSON.stringify(String(out.text || '').slice(0, 40)));
  ok(!history.some((m) => m.role === 'assistant' && String(m.content || '').includes('小鱼在呢')), '招呼没有落进历史');
  const retry = wireUsers().some((u) => u.includes('你刚才那句是在跟主人打招呼'));
  ok(retry, '第 2 次请求带上了催她接着干的程序提示');
  ok(wireUsers().some((u) => u.includes('量线 70% 极限')), '量线提醒本身照常发给模型（只是加 context 标记不拦上下文）');
}

/* ── ② 主人真点名「在吗」→ 回招呼是正常答复，绝不拦 ──────────── */
console.log('\n② 主人说「在吗？」→ 回「小鱼在呢，主人」照常返回、照常落历史');
{
  bodies.length = 0;
  replyFor = () => ({ text: '小鱼在呢，主人。（轻轻摆尾巴）' });
  const history = [{ role: 'user', content: '在吗？' }];
  const out = await runAgent({ messages: history, sessionId: SID, refreshSystem: false, onEvent: () => {} });
  ok(bodies.length === 1, '只请求了一次（没有误催重答）', 'requests=' + bodies.length);
  ok(String(out.text || '').includes('小鱼在呢'), '招呼照常作为答复返回');
  ok(history.some((m) => m.role === 'assistant' && String(m.content || '').includes('小鱼在呢')), '招呼照常落进历史');
}

/* ── ④ 静态结构 ──────────────────────────────────────────────── */
console.log('\n④ 静态结构');
{
  const src = fs.readFileSync(new URL('../src/agent.mjs', import.meta.url), 'utf8');
  const srv = fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  const noteBlock = src.slice(src.indexOf('const SYS_MID_NOTE'), src.indexOf('const MID_TIERS'));
  ok(noteBlock.includes('〔程序自动插入的量线提醒') && noteBlock.includes('不用回复'), '量线提醒前缀写明「不用回复/不用打招呼」');
  const midStart = src.indexOf('const _midNote = {');
  const mid = src.slice(midStart, src.indexOf('};', midStart) + 2);
  ok(/context:\s*true/.test(mid) && /_sysNote:\s*true/.test(mid), '_midNote 同时带 context:true 与 _sysNote:true');
  const tt = srv.slice(srv.indexOf('let turnTexts = [];'), srv.indexOf('let turnTexts = [];') + 2400);
  ok(tt.includes("if (m._sysNote === true || m.context === true) continue;"), 'server turnTexts 收集跳过程序注记（不再截空）');
  const fg = src.slice(src.indexOf("if (!__turn.fillerRetried && isFillerReply(text)) {"), src.indexOf("if (!__turn.fillerRetried && isFillerReply(text)) {") + 400);
  ok(fg.includes('_m._sysNote'), '敷衍闸扫 lastUser 跳过 _sysNote（不把程序提示当主人原话）');
  ok(src.includes('__turn.greetRetried'), '招呼闸计数在 turnState 里（每轮重置）');
}

try { up.close(); } catch {}
try { fs.rmSync(data, { recursive: true, force: true }); } catch {}
console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

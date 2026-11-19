/**
 * 【2026-11-19 实测·「话说一半被工具截断」到底修没修】
 *
 * 不靠注释、不靠源码正则 —— 起一个假上游，让它**先吐完 27 个字的正文，
 * 再给 finish_reason=tool_calls**（就是主人那次 #224 的形状），
 * 然后把 streamChat 吐出来的事件按顺序收集起来看一眼：
 *
 *   · 正文是不是 27 个字全出来了？
 *   · 正文是不是都在工具调用**之前**？
 *
 * 修之前：正文先出来 3 个（27 − 守护器扣的 24），工具调用交完，最后才补那 24 个。
 * 修之后：27 个字先完整出来，再交工具调用。
 */
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 主人那次落盘的原文，27 个字，一个字都不改 */
const BODY = '（耳朵竖起来）主人～给模型加新地址，我先找到那一行喵。';

const DIR = mkdtempSync(join(tmpdir(), 'xy-tail-'));
process.env.MINI_AGENT_DATA = DIR;
mkdirSync(join(DIR, '.state'), { recursive: true });

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

/* ══ 假上游：分三块吐正文 → 再吐 tool_calls → finish ══ */
let gotPayload = null;
const srv = http.createServer(async (req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[]}'); return; }
  let raw = '';
  for await (const c of req) raw += c;
  try { gotPayload = JSON.parse(raw); } catch {}

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  const sse = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
  const frame = (delta, finish = null) => sse({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });

  frame({ role: 'assistant', content: '' });
  /* 三块吐完，模拟真实分块 —— 守护器的 24 字就是在这里被扣住的 */
  const cut = [BODY.slice(0, 9), BODY.slice(9, 20), BODY.slice(20)];
  for (const piece of cut) { frame({ content: piece }); await sleep(30); }
  frame({
    tool_calls: [{
      index: 0, id: 'call_tail_probe', type: 'function',
      function: { name: 'run_command', arguments: JSON.stringify({ command: 'echo probe' }) },
    }],
  });
  frame({}, 'tool_calls');
  res.write('data: [DONE]\n\n');
  res.end();
});

const port = await new Promise((r) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
});
await new Promise((r) => srv.listen(port, '127.0.0.1', r));

writeFileSync(join(DIR, '.state', 'models.json'), JSON.stringify({
  models: [{ id: 'm_tail', name: '截断探针', model: 'fake-model', baseURL: 'http://127.0.0.1:' + port + '/v1', apiKey: 'test' }],
  activeId: 'm_tail',
}, null, 2));

try {
  const llm = await import(pathToFileURL(join(ROOT, 'src', 'llm.mjs')).href);
  const events = [];
  const stream = llm.streamChat({
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '给模型加新地址' },
    ],
    tools: [{ type: 'function', function: { name: 'run_command', description: '跑命令', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } }],
    sessionId: '',
  });
  for await (const ev of stream) events.push(ev);

  const texts = events.filter((e) => e.type === 'text').map((e) => e.text);
  const joined = texts.join('');
  const firstTool = events.findIndex((e) => e.type === 'tool_calls');
  const lastText = events.map((e) => e.type).lastIndexOf('text');

  console.log('  收到的事件顺序：' + events.map((e) => e.type + (e.type === 'text' ? '(' + e.text.length + ')' : '')).join(' → '));

  ok('① 正文一个字都没丢（27 字全到）', joined === BODY, joined.length + ' 字：' + JSON.stringify(joined));
  /* 【注意·别把「分块」当成 bug】
   * 流式本来就是一块块到的，这里是 text(3) → text(24)：守护器先放出去 3 个，
   * 交工具前再把扣着的 24 个放出来。**两个 text 事件挨在一起**，前端的
   * appendLiveItem 看到「上一条也是正文」就直接拼进去 —— 屏幕上仍然是一个完整气泡。
   * 所以真正要验的是「照前端的合并规则拼出来，是一个整句」，不是「事件只有一个」。 */
  const items = [];
  for (const ev of events) {
    if (ev.type !== 'text') continue;
    const t = String(ev.text || '');
    const p = items.length ? items[items.length - 1] : null;
    if (p && p.k === 'text' && !p.end) p.t += t;
    else items.push({ k: 'text', t });
  }
  ok('② 按前端合并规则拼出来是一个完整气泡（不是被工具劈成两个）',
    items.length === 1 && items[0].t === BODY,
    items.length + ' 个正文条目：' + JSON.stringify(items.map((x) => x.t.length)));
  ok('③ 所有正文都在工具调用之前交出去', firstTool < 0 || lastText < firstTool,
    '最后一段正文@' + lastText + '，工具调用@' + firstTool);
  ok('④ 工具调用确实交出来了（不是把工具吞了换正文）',
    firstTool >= 0 && events[firstTool].toolCalls?.[0]?.name === 'run_command',
    firstTool >= 0 ? JSON.stringify(events[firstTool].toolCalls[0].name) : '没交');

  /* ⑤ 顺带验时间戳口径：发出去的 assistant 历史不带方括号（小白曦那个 bug） */
  const wire = llm.wireMessages([
    { role: 'user', content: '喂', at: Date.now() },
    { role: 'assistant', content: '[2026-11-19 12:53] 主人～我在的喵。', _at: Date.now() },
  ]);
  const aMsg = wire.find((m) => m.role === 'assistant');
  ok('⑤ 她历史里学坏的时间前缀，发出去时被剥掉', /^主人～我在的喵。$/.test(String(aMsg.content)),
    String(aMsg.content));
  const uMsg = wire.find((m) => m.role === 'user');
  ok('⑤ 主人那句话仍然带时间（她要能算「刚才/昨天」）', /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\] /.test(String(uMsg.content)),
    String(uMsg.content));
  ok('⑤ 真实请求体里的 assistant 也不带时间戳（抓的是假上游收到的原文）',
    !(Array.isArray(gotPayload?.messages) && gotPayload.messages.some((m) => m.role === 'assistant' && /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]/.test(String(m.content || '')))),
    '收到 ' + (gotPayload?.messages?.length || 0) + ' 条消息');
} catch (e) {
  fail++;
  console.log('  [!!] 探针本身出错：' + String(e && e.message || e));
} finally {
  try { srv.close(); } catch {}
  try { rmSync(DIR, { recursive: true, force: true }); } catch {}
}

console.log('\n截断修复实测：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

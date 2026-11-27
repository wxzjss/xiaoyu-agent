/**
 * _probe-stream-break.mjs —— 真机验「断流了到底能不能续上、会不会丢字」
 *
 * 主人问：
 *   「断连后小鱼Agent是否能续上？频繁断流后小鱼Agent是否能续上？
 *     各种意外情况下小鱼Agent是否能续上？」
 *
 * 光看代码里写着「不设硬上限、断了必续」不算数 —— 那只是注释。
 * 这里用假模型**真的把连接掐掉**，看她是不是真的把后半句接着写完了、
 * 而且**前半句只出现一次**（不重复、不丢）。
 *
 * 做法：
 *   · 假模型第 1 次请求：吐半句 → `res.socket.destroy()` 直接把连接砍断；
 *   · agent.mjs 认成断流 → 把半句落进 messages + 插一条「从断开处接着写」的临时指令 → 重发；
 *   · 假模型看到那条临时指令 → 吐后半句收尾；
 *   · 断言：会话里「头段」和「尾段」各出现**正好一次**。
 *
 * 另外验「频繁断流」：让前 N 次请求都断，第 N+1 次才成 —— 断几次都得续上。
 */
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import net from 'node:net';
import http from 'node:http';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

const HEAD = 'XY_STREAM_HEAD_头段';
const TAIL = 'XY_STREAM_TAIL_尾段';
const RETRY_HINT = '上一句因为网络断了被截断';

/* 前 BREAK_TIMES 次请求一律掐断，之后才放行 —— 模拟「频繁断流」 */
const BREAK_TIMES = Number(process.env.XY_BREAK_TIMES || 3);

const requests = [];
let brokeCount = 0;

const fakeModel = http.createServer(async (req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[]}'); return; }
  let body = '';
  for await (const c of req) body += c;
  let payload = {};
  try { payload = JSON.parse(body); } catch {}
  const msgs = Array.isArray(payload.messages) ? payload.messages : [];
  const joined = msgs.map((m) => String(m.content ?? '')).join('\n');
  const isRetry = joined.includes(RETRY_HINT);
  requests.push({ n: requests.length + 1, count: msgs.length, isRetry, hasHead: joined.includes('头段') });

  const sse = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const frame = (delta, finish = null) => sse({
    id: 'chatcmpl-s', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finish }],
  });

  /* 前面几次：把前半句**完整吐出去**再砍连接。
   * 这样「前半句只出现一次」才是真断言 —— 吐半截就断的话，
   * 那个残句根本不是 HEAD，断多少次都命中不了，等于白验。 */
  if (brokeCount < BREAK_TIMES) {
    brokeCount++;
    frame({ role: 'assistant', content: isRetry ? '' : HEAD });
    await sleep(60);
    try { res.socket.destroy(); } catch {}
    return;
  }

  /* 放行：把该写的一次写完 */
  frame({ role: 'assistant', content: '' });
  frame({ content: isRetry ? TAIL : (HEAD + '，' + TAIL) });
  frame({}, 'stop');
  res.write('data: [DONE]\n\n');
  res.end();
});
const FM_PORT = await new Promise((r) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
});
await new Promise((r) => fakeModel.listen(FM_PORT, '127.0.0.1', r));
const FM_BASE = 'http://127.0.0.1:' + FM_PORT + '/v1';

const { startIsolated } = await import(pathToFileURL(join(ROOT, 'scripts', '_test-instance.mjs')).href);
const iso = await startIsolated({ appPort: 8996, browser: false });
try {
  writeFileSync(join(iso.dataDir, '.state', 'models.json'), JSON.stringify({
    models: [{ id: 'm_break', name: '断流假模型', model: 'fake-model', baseURL: FM_BASE, apiKey: 'test' }],
    activeId: 'm_break',
  }, null, 2));

  const sess = await fetch(iso.base + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '断流续写实测', agentIds: ['xiaoyu'] }),
  }).then((r) => r.json());
  const sid = sess?.session?.id || sess?.id;
  ok('前提：建出会话', Boolean(sid), sid || JSON.stringify(sess).slice(0, 120));
  if (!sid) throw new Error('没建出会话');

  fetch(iso.base + '/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: sid, message: '断流续写实测：请说一句话' }),
  }).catch(() => {});

  const sessPath = join(iso.dataDir, '.state', 'sessions', sid + '.json');
  let sessText = '';
  /* 断 3 次 + 退避，给足 3 分钟 */
  for (let i = 0; i < 360; i++) {
    await sleep(500);
    try { sessText = readFileSync(sessPath, 'utf8'); } catch { sessText = ''; }
    if (sessText.includes('XY_STREAM_TAIL')) break;
  }

  console.log('\n  假模型收到 ' + requests.length + ' 次请求：');
  requests.forEach((r) => console.log('    #' + r.n + ' 条数=' + r.count + ' 是续写指令=' + r.isRetry + ' 带前半句=' + r.hasHead));

  ok('真的重发了请求（断流之后没有直接放弃）', requests.length >= BREAK_TIMES + 1,
    '收到 ' + requests.length + ' 次，期望 ≥ ' + (BREAK_TIMES + 1));
  ok('断流之后的请求带上了「从断开处接着写」的指令',
    requests.some((r) => r.isRetry), requests.map((r) => r.isRetry).join(','));
  ok('尾段真的写进了会话（续上了，不是断了就没了）', sessText.includes('XY_STREAM_TAIL'),
    sessText.includes('XY_STREAM_TAIL') ? '' : '会话里没有尾段（共 ' + sessText.length + ' 字节）');

  const headCount = (sessText.match(/XY_STREAM_HEAD/g) || []).length;
  const tailCount = (sessText.match(/XY_STREAM_TAIL/g) || []).length;
  ok('前半句只出现一次（没重复写两遍）', headCount === 1, '出现 ' + headCount + ' 次');
  ok('尾段只出现一次', tailCount <= 1, '出现 ' + tailCount + ' 次');

  /* 断流重试的临时指令绝不能落进历史（否则每断一次就多一条，撑爆上下文） */
  ok('「接着往下写」的临时指令没落进会话历史', !sessText.includes(RETRY_HINT),
    sessText.includes(RETRY_HINT) ? '历史里留着这条指令，会一直累积' : '');

  const msgs = (() => { try { return JSON.parse(sessText || '{}').messages || []; } catch { return []; } })();
  const asst = msgs.filter((m) => m && m.role === 'assistant');
  console.log('\n  会话里 assistant 条数=' + asst.length + ' 总条数=' + msgs.length);
} catch (e) {
  fail++;
  console.error('实测炸了：', String((e && e.message) || e).slice(0, 300));
} finally {
  try { fakeModel.close(); } catch {}
  try { await iso.stop(); } catch {}
  await sleep(500);
}
console.log(`\n断流续写实测（断 ${BREAK_TIMES} 次）：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

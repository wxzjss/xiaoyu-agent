/**
 * 【2026-11-19 重写·从「只看日志」改成「真验恢复执行」】
 *
 * 老版本只做到：杀之前 resume.json 有条账 → 重启后 diag.log 里出现 boot-resume-enter。
 * 那证明不了任何事：
 *   · 账存在不等于 autoResume:true（旧断言是 Boolean(entry)）；
 *   · 日志出现不等于真的又调了一次模型（调用方 .then() 不看返回值，
 *     跳过/失败也照样打日志）；
 *   · 更没验「工具有没有真的执行」「她的话有没有真的落盘」。
 *
 * 现在换成一个**可控的假模型**（记请求、按内容回话，不花真 key）：
 *   ① 第一轮：假模型收到请求但故意不回 → 这一轮永远挂着 → 硬杀进程
 *   ② 重启：假模型必须收到**第二次**请求（这是「真的重新发起了一轮」的硬证据）
 *   ③ 第二次请求：假模型回一个无害工具调用 → 工具必须真的跑出结果
 *   ④ 工具结果回来后：假模型回最终正文 → 正文必须真的落进会话文件
 *
 * 四个标记串起来就是完整链路：
 *   请求数 ≥2（真的续了） → 工具输出里有 XY_RESUME_TOOL_OK（真的干活了）
 *   → 会话里有 XY_RESUME_DONE（真的落盘了）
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

const MARK_TOOL = 'XY_RESUME_TOOL_OK';
const MARK_DONE = 'XY_RESUME_DONE';

/* ══ ① 可控假模型 ══════════════════════════════════════════════
 * 只认两件事：这是第几次请求、最后一条消息是不是工具结果。
 * 第 1 次故意挂住（不响应、不断开）—— 让那一轮永远跑不完，模拟「干到一半被杀」。
 */
const requests = [];
const fakeModel = http.createServer(async (req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[]}'); return; }
  let body = '';
  for await (const c of req) body += c;
  let payload = {};
  try { payload = JSON.parse(body); } catch {}
  const msgs = Array.isArray(payload.messages) ? payload.messages : [];
  const last = msgs[msgs.length - 1] || {};
  const toolSeen = msgs.some((m) => m && m.role === 'tool');
  const n = requests.length + 1;
  requests.push({
    n,
    lastRole: String(last.role || ''),
    toolMessages: msgs.filter((m) => m && m.role === 'tool').length,
    tail: String(last.content || '').replace(/\s+/g, ' ').slice(0, 70),
  });

  /* 第一次：只收不回。让这台服务的那一轮彻底挂住，然后被硬杀。 */
  if (n === 1) return;

  const sse = (obj) => res.write('data: ' + JSON.stringify(obj) + '\n\n');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const frame = (delta, finish = null) => sse({ id: 'chatcmpl-x', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });

  if (!toolSeen) {
    /* 还没有工具结果 → 让她调一个无害工具。 */
    frame({ role: 'assistant', content: '' });
    frame({
      tool_calls: [{
        index: 0, id: 'call_resume_probe', type: 'function',
        function: { name: 'run_command', arguments: JSON.stringify({ command: 'echo ' + MARK_TOOL }) },
      }],
    });
    frame({}, 'tool_calls');
  } else {
    /* 工具结果已经回来了 → 给最终正文。 */
    frame({ role: 'assistant', content: '续跑完成·' + MARK_DONE });
    frame({}, 'stop');
  }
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
const iso = await startIsolated({ appPort: 8997, cdpPort: 9397 });
let spawned = null;
try {
  /* ══ ② 把激活模型指向假模型（真 key 一分不花） ══ */
  writeFileSync(join(iso.dataDir, '.state', 'models.json'), JSON.stringify({
    models: [{ id: 'm_resume', name: '续跑假模型', model: 'fake-model', baseURL: FM_BASE, apiKey: 'test' }],
    activeId: 'm_resume',
  }, null, 2));

  const sess = await fetch(iso.base + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '续跑落盘实测', agentIds: ['xiaoyu'] }),
  }).then((r) => r.json());
  const sid = sess?.session?.id || sess?.id;
  ok('前提：建出会话', Boolean(sid), sid || JSON.stringify(sess).slice(0, 120));
  if (!sid) throw new Error('没建出会话');

  /* ══ ③ 发消息，这一轮会挂在假模型上 ══ */
  fetch(iso.base + '/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: sid, message: '续跑落盘实测：这一轮要被硬杀' }),
  }).catch(() => {});

  /* 等假模型收到第一次请求 —— 这是「她真的开始跑了」的证据，不是猜的 */
  for (let i = 0; i < 60 && requests.length < 1; i++) await sleep(200);
  ok('前提：假模型收到了第一轮请求（她真的开跑了）', requests.length >= 1,
    requests.length ? JSON.stringify(requests[0]).slice(0, 140) : '一个请求都没来');

  /* 等续跑账写出来 */
  let entry = null;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const p = join(iso.dataDir, '.state', 'resume.json');
    if (!existsSync(p)) continue;
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8'));
      const arr = Array.isArray(raw) ? raw : (raw.items || []);
      entry = arr.find((x) => x && x.sessionId === sid) || null;
    } catch {}
    if (entry) break;
  }
  ok('轮开局写了续跑账，且 autoResume 为真',
    Boolean(entry) && entry.autoResume === true,
    entry ? 'intent=' + entry.intent + ' autoResume=' + entry.autoResume : 'resume.json 里没有这条');

  /* ══ ④ 硬杀（走进程树，权威 pid，不靠端口猜） ══ */
  const pid = iso.serverPid;
  ok('拿到服务 pid（权威值）', Number.isInteger(pid) && pid > 0, String(pid));
  let killed = false;
  try {
    iso.killServer();
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      try { process.kill(pid, 0); } catch { killed = true; break; }
    }
  } catch { killed = true; }
  ok('服务被硬杀（进程真的不在了）', killed, killed ? '' : 'pid ' + pid + ' 仍活着');
  if (!killed) throw new Error('硬杀失败：' + pid + ' 仍在运行');
  await sleep(800);

  let after = null;
  try {
    const raw = JSON.parse(readFileSync(join(iso.dataDir, '.state', 'resume.json'), 'utf8'));
    const arr = Array.isArray(raw) ? raw : (raw.items || []);
    after = arr.find((x) => x && x.sessionId === sid) || null;
  } catch {}
  ok('硬杀后续跑账还在（待续轮没丢）', Boolean(after) && after.autoResume === true,
    after ? 'autoResume=' + after.autoResume : '账没了');

  /* ══ ⑤ 同数据目录重启，等它自己续 ══ */
  const respawnPort = await new Promise((r) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
  });
  spawned = spawn(process.execPath, [join(ROOT, 'src', 'server.mjs')], {
    env: { ...iso.env, PORT: String(respawnPort), XY_REQUIRE_ISOLATED: '0' },
    stdio: 'ignore',
  });

  let up = false;
  for (let i = 0; i < 100; i++) {
    await sleep(250);
    if (spawned.exitCode !== null) break;
    up = await fetch('http://127.0.0.1:' + respawnPort + '/api/health', { signal: AbortSignal.timeout(1200) })
      .then((r) => r.ok).catch(() => false);
    if (up) break;
  }
  ok('前提：同数据目录重启成功', up, up ? 'port ' + respawnPort : '没起来');

  /* ══ ⑥ 核心断言：假模型收到第二次请求 = 真的又发起了模型调用 ══ */
  if (up) {
    for (let i = 0; i < 120 && requests.length < 2; i++) await sleep(500);
    ok('重启后假模型收到了第二次请求（续跑真的重新调了模型，不是只打了行日志）',
      requests.length >= 2,
      requests.length >= 2 ? JSON.stringify(requests[1]).slice(0, 160) : '只有 ' + requests.length + ' 次请求');

    /* ══ ⑦ 工具真的执行了 + 正文真的落盘了 ══ */
    const sessPath = join(iso.dataDir, '.state', 'sessions', sid + '.json');
    let sessText = '';
    for (let i = 0; i < 80; i++) {
      await sleep(500);
      try { sessText = readFileSync(sessPath, 'utf8'); } catch { sessText = ''; }
      if (sessText.includes(MARK_DONE)) break;
    }
    ok('续跑后的工具真的执行了（工具输出落进历史）', sessText.includes(MARK_TOOL),
      sessText.includes(MARK_TOOL) ? '找到 ' + MARK_TOOL : '会话里没有 ' + MARK_TOOL);
    ok('续跑后的正文真的落盘了', sessText.includes(MARK_DONE),
      sessText.includes(MARK_DONE) ? '找到 ' + MARK_DONE : '会话里没有 ' + MARK_DONE + '（共 ' + sessText.length + ' 字节）');
    const result = JSON.parse(sessText || '{}').messages?.find((m) =>
      m.role === 'tool' && m.tool_call_id === 'call_resume_probe');
    const journalPath = join(iso.dataDir, '.state', 'tool-journal', sid + '.json');
    const journal = existsSync(journalPath) ? JSON.parse(readFileSync(journalPath, 'utf8')) : null;
    ok('真实工具结果携带执行凭据，落盘后账本只剩空表',
      Boolean(result?._journalToken) && journal?.running?.length === 0);

    /* 续跑账该清掉了（这轮真的收尾了） */
    let cleared = false;
    try {
      const raw = JSON.parse(readFileSync(join(iso.dataDir, '.state', 'resume.json'), 'utf8'));
      const arr = Array.isArray(raw) ? raw : (raw.items || []);
      cleared = !arr.some((x) => x && x.sessionId === sid);
    } catch { cleared = true; }
    ok('这一轮收尾后续跑账已清（不会下次开机再跑一遍）', cleared, cleared ? '' : '账还留着');

    console.log('  假模型收到的请求：');
    requests.forEach((r) => console.log('    #' + r.n + ' lastRole=' + r.lastRole + ' 工具结果=' + r.toolMessages + ' 尾部=' + JSON.stringify(r.tail)));
  }
} catch (e) {
  fail++;
  console.error('实测炸了：', String(e && e.message || e).slice(0, 300));
} finally {
  try { if (spawned) spawned.kill(); } catch {}
  try { fakeModel.close(); } catch {}
  try { await iso.stop(); } catch {}
  await sleep(800);
}
console.log(`\n硬杀续跑端到端：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

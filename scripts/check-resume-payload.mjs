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
  const __joined = msgs.map((m) => String(m.content ?? '')).join('\n');
  requests.push({
    n,
    count: msgs.length,
    roles: msgs.map((m) => String(m.role || '')),
    lastRole: String(last.role || ''),
    toolMessages: msgs.filter((m) => m && m.role === 'tool').length,
    tail: String(last.content || '').replace(/\s+/g, ' ').slice(0, 70),
    hasResumeNote: __joined.includes('上一轮跑到一半被打断了'),
    hasSummary: __joined.includes('【早期对话摘要'),
    lastFull: String(last.content ?? ''),
    joinedLen: __joined.length,
    joined: __joined,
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

  /* ══ ②.5 往会话里塞一段「真历史」 ══════════════════════════════
   * 主人问的是「续上时喂给主智能体的是完整历史 / 一大段概括 / 只有最后一句话」。
   * 要回答这个，会话里**必须真有多轮历史**，否则三种答案看起来都一样。
   *
   * 为什么直接写盘而不是发几轮真消息：发真消息要假模型配合回正文，链路长、
   * 还容易把「续跑」和「正常轮」混起来。写盘 + 让服务端冷读最干净。
   *
   * 让服务端认账的两个条件（server.mjs:496 那两道关）：
   *   ① 文件 mtime 要比 updatedAt 多出 1500ms —— 所以把 updatedAt 往回拨 5 秒；
   *   ② 磁盘那份消息条数要比内存里多 —— 我们追加了 6 条，天然成立。
   */
  const HIST = [
    ['user', 'HIST-01 我叫主人，我最喜欢的颜色是墨绿色。'],
    ['assistant', 'HIST-02 记住啦，主人喜欢墨绿色 (๑˃̵ᴗ˂̵)'],
    ['user', 'HIST-03 我的猫叫团子，三岁半，很胖。'],
    ['assistant', 'HIST-04 团子这名字好可爱呀～'],
    ['user', 'HIST-05 帮我把明天下午三点的会记一下。'],
    ['assistant', 'HIST-06 记好了：明天下午三点开会。'],
  ];
  {
    const p = join(iso.dataDir, '.state', 'sessions', sid + '.json');
    const raw = JSON.parse(readFileSync(p, 'utf8'));
    const base = Array.isArray(raw.messages) ? raw.messages : [];
    const now = Date.now();
    for (let i = 0; i < HIST.length; i++) {
      base.push({ role: HIST[i][0], content: HIST[i][1], ts: now - (HIST.length - i) * 1000 });
    }
    raw.messages = base;
    raw.updatedAt = now - 5000;   /* 往回拨：让 mtime > updatedAt + 1500 成立 */
    writeFileSync(p, JSON.stringify(raw, null, 2));
    ok('前提：会话里塞进 6 条真历史（共 ' + base.length + ' 条）', base.length >= 7, '条数=' + base.length);
  }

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
  /* 【2026-12-20 加】重启续上「记忆没跟上、从头按主人最初消息重做」的根因之一：
   * 记账时把主人原话记进 text，续跑词念成「你当时正说到：<主人原话>」。
   * 新格式 text 必须为空（断点原文由草稿/末尾 assistant 取），taskLine 留主人原话。 */
  ok('续跑账 text 不再记主人原话（空串），taskLine 记主人原话',
    Boolean(entry) && entry.text === '' && entry.taskLine === '续跑落盘实测：这一轮要被硬杀',
    entry ? 'text=' + JSON.stringify(String(entry.text || '').slice(0, 40)) + ' taskLine=' + JSON.stringify(String(entry.taskLine || '').slice(0, 40)) : '无账');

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

  /* ══ ⑥ 核心：续跑那次请求，到底喂了什么 ════════════════════════
   *
   * 主人原话：「如果续上的话续上时给主智能体的内容就是正常断之前接着的
   * 还是一大段概括还是只有本轮开始前主人说的那一句话？」
   *
   * 三种可能各有硬特征：
   *   A 完整历史  → 请求里有 6 条 HIST 原文，条数 ≥ 8
   *   B 一大段概括 → 有「【早期对话摘要」之类的概括块，HIST 原文不齐
   *   C 只有一句话 → 条数很少（2~3），HIST 一条都没有
   */
  if (up) {
    /* 第一次请求是从**内存热缓存**拼的（服务端还没重新读盘），所以这里只当参考，
     * 不当断言 —— 历史有没有真的进服务端，由下面续跑那次请求里的 6/6 命中来证明。 */
    const h0 = requests[0] || {};
    const hit0 = HIST.filter(([, t]) => String(h0.joined || '').includes(t.slice(0, 6))).length;
    console.log('  （参考）第一次请求命中 HIST ' + hit0 + '/6 —— 0 是正常的：'
      + '那一轮用的是内存热缓存，服务端还没重读盘');

    for (let i = 0; i < 120 && requests.length < 2; i++) await sleep(500);
    ok('重启后假模型收到了第二次请求（续跑真的重新调了模型，不是只打了行日志）',
      requests.length >= 2,
      requests.length >= 2 ? '条数=' + requests[1].count : '只有 ' + requests.length + ' 次请求');

    if (requests.length >= 2) {
      const r2 = requests[1];
      const j = String(r2.joined || '');
      const hit = HIST.filter(([, t]) => j.includes(t.slice(0, 6)));
      const nUser = r2.roles.filter((x) => x === 'user').length;
      const nAsst = r2.roles.filter((x) => x === 'assistant').length;
      const nTool = r2.roles.filter((x) => x === 'tool').length;

      console.log('\n  ── 续跑请求的形状 ──');
      console.log('  条数=' + r2.count + '  user=' + nUser + ' assistant=' + nAsst + ' tool=' + nTool
        + '  总字数=' + r2.joinedLen);
      console.log('  HIST 原文命中：' + hit.length + '/6');
      hit.forEach(([, t]) => console.log('    ✓ ' + t.slice(0, 26)));
      HIST.filter(([, t]) => !j.includes(t.slice(0, 6)))
        .forEach(([, t]) => console.log('    ✗ ' + t.slice(0, 26)));
      console.log('  带续跑提示：' + r2.hasResumeNote + '   带摘要块：' + r2.hasSummary);
      console.log('  最后一条（role=' + r2.lastRole + '）开头 300 字：');
      console.log('  ' + String(r2.lastFull || '').replace(/\n/g, '\n  ').slice(0, 300));

      /* 结论三选一 */
      ok('【A】续跑喂的是完整历史（6 条 HIST 原文全在）', hit.length === 6,
        hit.length === 6 ? '6/6 原文都在' : '只命中 ' + hit.length + '/6 —— 说明不是完整历史');
      ok('【C】排除「只有最后一句话」（条数 ≥ 8 才算带历史）', r2.count >= 8,
        '条数=' + r2.count);
      ok('续跑提示确实带上了（resumeNote 在）', r2.hasResumeNote === true,
        r2.hasResumeNote ? '' : '没找到「上一轮跑到一半被打断了」');
      ok('历史不是靠摘要顶替的（摘要块 ' + (r2.hasSummary ? '有' : '没有') + '）',
        r2.hasSummary === false,
        r2.hasSummary ? '出现了摘要块，需人工看是不是被压缩过' : '没有摘要块，是原文');
      ok('system 只有一条且在最前（历史是原样拼的，不是重排的）',
        r2.roles[0] === 'system' && r2.roles.filter((x) => x === 'system').length === 1,
        'roles[0]=' + r2.roles[0] + ' system 数=' + r2.roles.filter((x) => x === 'system').length);
      /* 【2026-12-20 加】续跑词必须把「主人最后说的是」标成背景，不能冒充成
       * 「你当时正说到」—— 否则模型只看得见主人最初那句话就从头重做。 */
      const mSay = j.match(/你当时正说到：「([^」]*)」/);
      const mOwn = j.match(/主人最后说的是（背景，不是进度）：「([^」]*)」/);
      ok('续跑词把主人原话放在「背景，不是进度」里',
        Boolean(mOwn) && mOwn[1].includes('续跑落盘实测：这一轮要被硬杀'),
        mOwn ? mOwn[1].slice(-60) : '没找到「主人最后说的是（背景，不是进度）」');
      ok('「你当时正说到」不拿主人原话充数',
        !mSay || !mSay[1].includes('续跑落盘实测：这一轮要被硬杀'),
        mSay ? mSay[1].slice(-80) : '（这轮没有断点原文，属正常）');
      /* 【2026-12-22 修·无清单时不能说「清单已经全部做完、收工」】这轮测试没建清单，
       * 提示必须给中性的「没有未打勾的清单步骤（本来没列清单也算）」，不能误报已完成。 */
      ok('没有清单时不误报「清单已经全部做完」',
        !j.includes('清单已经全部做完') && j.includes('没有未打勾的清单步骤'),
        j.includes('清单已经全部做完') ? '出现了假的「已经全部做完」' : (j.includes('没有未打勾的清单步骤') ? '' : '缺中性说明'));
    }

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

    /* 续跑账该清掉了（这一轮真的收尾了）。
     * 注意不能只查一次：正文落盘 ≠ 这一轮结束，她可能还要再走一两轮（比如被要求补清单）。
     * 给 30 秒窗口，账在这段时间里清掉就算过。 */
    let cleared = false;
    for (let i = 0; i < 60; i++) {
      try {
        const raw = JSON.parse(readFileSync(join(iso.dataDir, '.state', 'resume.json'), 'utf8'));
        const arr = Array.isArray(raw) ? raw : (raw.items || []);
        cleared = !arr.some((x) => x && x.sessionId === sid);
      } catch { cleared = true; }
      if (cleared) break;
      await sleep(500);
    }
    ok('这一轮收尾后续跑账已清（不会下次开机再跑一遍）', cleared, cleared ? '' : '30 秒内账还在');

    /* 【2026-12-20 加】续跑轮收尾必须把这一轮写进会话记忆本 —— 以前只有
     * /api/chat 主轮写，续跑轮干的活本子无账，重启重读记忆自然「没跟上」。 */
    let memText = '';
    const memPath = join(iso.dataDir, '.state', 'memory', sid + '.md');
    for (let i = 0; i < 40; i++) {
      try { memText = readFileSync(memPath, 'utf8'); } catch { memText = ''; }
      if (/摘要：主人说「续跑落盘实测/.test(memText)) break;
      await sleep(500);
    }
    ok('续跑轮收尾把这一轮写进了会话记忆本',
      /摘要：主人说「续跑落盘实测：这一轮要被硬杀」/.test(memText) && /run_command/.test(memText),
      memText ? (memText.match(/摘要：.*/g) || []).slice(-2).join(' | ').slice(0, 160) : '记忆本不存在或为空');

    console.log('\n  假模型收到的请求一览：');
    requests.forEach((r) => console.log('    #' + r.n + ' 条数=' + r.count + ' lastRole=' + r.lastRole
      + ' 工具结果=' + r.toolMessages + ' 尾部=' + JSON.stringify(r.tail)));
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

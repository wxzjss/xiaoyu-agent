/**
 * 【2026-11-19 实测·真实例上的三个修复】
 *
 * 前两条只证明了「代码路径对」，这条要证明「装到实例上、走真实接口也真的对」。
 *
 *   ① 上游安全策略：假上游回 403 +「安全策略封锁」→
 *      日志里必须有 [policy] 标记，会话里必须出现「不是你问错了」这句人话。
 *   ② 分支不许动原会话：发一轮真对话 → 分支 → 原会话消息数一个字不许少，
 *      分支拿到的正好是分支点之前那几条。
 *   ③ 被打断的工具会点名：让假上游回一个「写文件 + 睡 30 秒」的工具调用，
 *      副作用落地后硬杀 → 重启 → 第二次请求里必须带着
 *      「已经开始跑了，但结果没等到」，且文件里的计数不许因为重启而变多。
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import net from 'node:net';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

/* ══ 可控假上游：mode 决定它这次怎么回 ══ */
let mode = 'normal';
const seen = [];          // 每次请求的摘要
let counterFile = '';     // 用来验证「工具只执行一次」

const fake = http.createServer(async (req, res) => {
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[]}'); return; }
  let raw = '';
  for await (const c of req) raw += c;
  let p = {};
  try { p = JSON.parse(raw); } catch {}
  const msgs = Array.isArray(p.messages) ? p.messages : [];
  const last = msgs[msgs.length - 1] || {};
  const toolCount = msgs.filter((m) => m && m.role === 'tool').length;
  const n = seen.length + 1;
  seen.push({
    n,
    lastRole: String(last.role || ''),
    toolCount,
    asstHead: (() => {
      /* 找最近一条 assistant 的正文开头 —— 用来验「她自己的话前面没有时间戳」 */
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]?.role === 'assistant' && String(msgs[i].content || '').trim()) {
          return String(msgs[i].content).slice(0, 30);
        }
      }
      return '';
    })(),
    nMsg: msgs.length,
    stream: p.stream === true,
    hasTools: Array.isArray(p.tools) && p.tools.length > 0,
    model: String(p.model || ''),
    resumeHint: msgs.some((m) => /已经开始跑了，但结果没等到/.test(String(m.content || ''))),
    firstSysHead: String((msgs.find((m) => m && m.role === 'user') || {}).content || '').slice(0, 160),
    lastUserHead: (() => {
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]?.role === 'user') return String(msgs[i].content || '').slice(-200);
      }
      return '';
    })(),
    toolNames: msgs.filter((m) => m && m.role === 'tool').map((m) => String(m.content || '').slice(0, 40)),
    allText: msgs.map((m) => String(m.content || '')).join('\n'),
  });

  /* ① 安全策略：直接 403，带中文原话 */
  if (mode === 'policy') {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: '当前会话被上游安全策略封锁' } }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  const sse = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
  const frame = (delta, finish = null) => sse({ id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });

  if (mode === 'tool' && toolCount === 0 && !seen[seen.length - 1]?.resumeHint && !msgs.some((m) => /已经开始跑了，但结果没等到/.test(String(m.content || '')))) {
    /* 【2026-11-19 修】只在「还没有续跑提示」的第一次请求里给工具调用。
     * 以前是「只要 toolCount===0 就给」，于是重启后续跑那一轮（历史里没有 tool 结果）
     * 又被塞一次调用 —— 那不是产品重复执行，是我这个假上游自己硬要的。
     * 现在带提示的请求一律收尾，这样才能真正验出「续跑不会自动重跑工具」。 */
    /* ③ 让它跑一个「先写盘、再睡」的命令 —— 副作用落地后工具还挂着 */
    frame({ role: 'assistant', content: '我先记一下这次探测。' });
    frame({
      tool_calls: [{
        index: 0, id: 'call_dup_probe', type: 'function',
        function: {
          name: 'run_command',
          arguments: JSON.stringify({ command: 'echo hit >> "' + counterFile.replace(/\\/g, '/') + '"; sleep 30' }),
        },
      }],
    });
    frame({}, 'tool_calls');
  } else if (mode === 'tool') {
    frame({ role: 'assistant', content: '探测结束。' });
    frame({}, 'stop');
  } else {
    frame({ role: 'assistant', content: '这是给分支实测用的一句话。' });
    frame({}, 'stop');
  }
  res.write('data: [DONE]\n\n');
  res.end();
});

const fakePort = await new Promise((r) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
});
await new Promise((r) => fake.listen(fakePort, '127.0.0.1', r));
const FAKE = 'http://127.0.0.1:' + fakePort + '/v1';

const { startIsolated } = await import(pathToFileURL(join(ROOT, 'scripts', '_test-instance.mjs')).href);
const iso = await startIsolated({ appPort: 8991, cdpPort: 9391 });
let respawned = null;

const models = () => writeFileSync(join(iso.dataDir, '.state', 'models.json'), JSON.stringify({
  models: [{ id: 'm_probe', name: '实测假模型', model: 'fake-model', baseURL: FAKE, apiKey: 'test' }],
  activeId: 'm_probe',
}, null, 2));

const newSession = async (title) => {
  const r = await fetch(iso.base + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, agentIds: ['xiaoyu'] }),
  }).then((x) => x.json()).catch(() => null);
  return r?.session?.id || r?.id || '';
};

const sel = async (sid) => fetch(iso.base + '/api/sessions/select', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sid }),
}).then((r) => r.json()).catch(() => null);

try {
  models();

  /* ══════════ ① 安全策略 ══════════ */
  console.log('\n一、上游安全策略：能不能认出来、会不会怪主人');
  {
    mode = 'policy';
    const sid = await newSession('安全策略实测');
    ok('前提：建出会话', Boolean(sid), sid);
    fetch(iso.base + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: '随便问一句' }),
    }).catch(() => {});
    for (let i = 0; i < 60 && seen.length < 1; i++) await sleep(200);
    ok('前提：假上游真收到了请求（403 真的发出去了）', seen.length >= 1, '收到 ' + seen.length + ' 次');

    /* 日志里该有 [policy] */
    let logHit = '';
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const log = readFileSync(join(iso.dataDir, '.state', 'diag.log'), 'utf8');
        const line = log.split('\n').reverse().find((l) => /\[llm-upstream\]/.test(l) && /policy/i.test(l));
        if (line) { logHit = line.trim(); break; }
      } catch {}
    }
    ok('① 日志里这条被标成 [policy]（以后一句就能筛出来）',
      Boolean(logHit) && /\[policy\]/.test(logHit), logHit.slice(0, 110));

    /* 【2026-11-19 修】错误提示不走 turns —— 它是「这一轮的报错」，前端从事件流里画，
     * 不进历史（也不该进：进了历史模型下一轮会把它当成自己说过的话）。
     * 所以这里直接读 /api/chat 这一趟真正吐出去的东西。 */
    let chatBody = '';
    {
      const r = await fetch(iso.base + '/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: await newSession('安全策略实测2'), message: '再试一句' }),
      }).catch(() => null);
      if (r) chatBody = await r.text().catch(() => '');
    }
    ok('① 界面上直接说「不是你问错了」，没让她背锅',
      /不是你问错了|内容审核/.test(chatBody),
      chatBody.includes('不是你问错了') ? '找到了' : chatBody.replace(/\s+/g, ' ').slice(0, 140));

    /* 会话里该有人话提示 */
    let turnText = '';
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      const s = await sel(sid);
      turnText = JSON.stringify(s?.session?.turns || []);
      if (/不是你问错了|内容审核/.test(turnText)) break;
    }
    try {
      const _log = readFileSync(join(iso.dataDir, '.state', 'diag.log'), 'utf8')
        .split(/\r?\n/).filter((l) => /llm-upstream/.test(l));
      console.log('  [··] 假上游收到的请求：' + seen.map((x) => '#' + x.n + ' stream=' + x.stream + ' tools=' + x.hasTools + ' model=' + x.model + ' n=' + x.nMsg).join(' ‖ '));
      console.log('  [··] diag 里 llm-upstream 共 ' + _log.length + ' 条：'
        + (_log.slice(-3).join(' ‖ ') || '（一条都没有）'));
    } catch (e) { console.log('  [··] diag 读不到：' + String(e && e.message || e)); }

    ok('① 报错不进历史（下一轮不会被她当成自己说过的话）',
      !/不是你问错了/.test(turnText), turnText.length + ' 字符');
  }

  /* ══════════ ② 分支不许动原会话 ══════════ */
  console.log('\n二、分支：原会话一个字不许少');
  {
    mode = 'normal';
    const sid = await newSession('分支实测源');
    ok('前提：建出源会话', Boolean(sid), sid);
    fetch(iso.base + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: '这句话是用来做分支的' }),
    }).catch(() => {});
    /* 等这一轮落定（turns 里出现她的回复） */
    let before = [];
    for (let i = 0; i < 80; i++) {
      await sleep(300);
      const s = await sel(sid);
      before = s?.session?.turns || [];
      if (before.some((t) => t.role === 'assistant' && /分支实测用/.test(String(t.text || '')))) break;
    }
    ok('前提：源会话里已经有「我 + 她」两句', before.length >= 2, before.length + ' 条');

    const at = 0;   // 从「我那第一句」处分叉
    const br = await fetch(iso.base + '/api/sessions/branch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: sid, at, title: '分支实测副本' }),
    }).then((r) => r.json()).catch(() => null);
    const bid = br?.session?.id || br?.id || '';
    ok('前提：分支建出来了', Boolean(bid), bid || JSON.stringify(br).slice(0, 120));

    /* 【2026-11-19 修·这条以前在拿错东西比】
     * 前端传的 at 是 **messages 下标**，而 turns 是给前端渲染的轮次 ——
     * messages[0] 是系统种子，不进 turns，所以 at=0 拿到 0 条是**对的**，
     * 以前却断言「=== at+1」，把一个正确行为判成了红。
     * 现在改断两件更硬的事：
     *   ① at=0 拿到的必须是原会话 turns 的**前缀**（这里是空前缀）；
     *   ② 越界 at（接口自己兜成最后一条）必须**整段逐条相同**。
     */
    await sleep(600);
    const after = (await sel(sid))?.session?.turns || [];
    ok('② 原会话消息数一个字没少（分支不许动原会话）',
      after.length === before.length, before.length + ' → ' + after.length);

    const bsel = await sel(bid);
    const bturns = bsel?.session?.turns || [];
    const isPrefix = bturns.length <= before.length
      && bturns.every((t, i) => JSON.stringify(t) === JSON.stringify(before[i]));
    ok('② at=0 拿到的正好是分支点之前的部分（原会话的前缀，不多不少）',
      isPrefix && bturns.length === 0,
      '分支 ' + bturns.length + ' 条，原 ' + before.length + ' 条，是前缀=' + isPrefix);

    const brAll = await fetch(iso.base + '/api/sessions/branch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: sid, at: 999999, title: '分支实测全量' }),
    }).then((r) => r.json()).catch(() => null);
    const bidAll = brAll?.session?.id || brAll?.id || '';
    await sleep(300);
    const bAll = (await sel(bidAll))?.session?.turns || [];
    ok('② 整段复制时一条不多一条不少', Boolean(bidAll)
      && JSON.stringify(bAll) === JSON.stringify(before),
      '分支 ' + bAll.length + ' 条 / 原 ' + before.length + ' 条');

    ok('② 分支历史和原会话是两份（不是同一个数组）',
      JSON.stringify(bturns) !== JSON.stringify(after) || bturns.length !== after.length,
      '分支 ' + bturns.length + ' 条 / 原 ' + after.length + ' 条');
  }

  /* ══════════ ③ 被打断的工具会点名（这条要走强杀重启） ══════════ */
  console.log('\n三、被打断的工具：重启后必须点名，不许闷头重跑');
  {
    mode = 'tool';
    counterFile = join(iso.dataDir, 'probe-dup-counter.txt');
    try { writeFileSync(counterFile, ''); } catch {}
    const sid = await newSession('重复执行实测');
    const reqBase = seen.length;
    ok('前提：建出会话', Boolean(sid), sid);

    fetch(iso.base + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: '跑一下那个探测' }),
    }).catch(() => {});

    /* 等目录副作用真的落地（计数 = 1）
     * 【2026-11-19 修·这里以前在撒谎】Windows 上 `echo` 是 PowerShell 写的
     * UTF-16，`hit\r\n` 变成 `\0h\0i\0t\0\r\0\n\0`，按 '\n' 切会切出 2 段 ——
     * 明明只执行了 1 次，却被判成 2 行。现在数真正的 `hit` 出现次数。 */
    const hitCount = () => {
      try {
        /* PowerShell 写的是 UTF-16LE，每个字符后面跟一个 \0 —— 先剔掉再数 */
        const s = readFileSync(counterFile, 'utf8').replace(/\u0000/g, '');
        return (s.match(/hit/g) || []).length;
      } catch { return 0; }
    };
    let lines = 0;
    for (let i = 0; i < 100; i++) {
      await sleep(200);
      lines = hitCount();
      if (lines >= 1) break;
    }
    ok('前提：工具副作用已经落地（文件里 1 次）', lines === 1, '实际 ' + lines + ' 次');

    /* 【取证】账本里到底记没记上 —— 这是「重启后能不能点名」的唯一依据 */
    const _dumpJournal = (tag) => {
      try {
        const jd = join(iso.dataDir, '.state', 'tool-journal');
        const files = readdirSync(jd);
        console.log('  [··] 账本(' + tag + ')：' + (files.length
          ? files.map((f) => f + ' => ' + readFileSync(join(jd, f), 'utf8').slice(0, 400)).join(' | ')
          : '（空目录）'));
      } catch (e) {
        console.log('  [··] 账本(' + tag + ')：读不到 —— ' + String(e && e.message || e));
      }
    };
    _dumpJournal('硬杀前');
    console.log('  [··] counter 原文：' + JSON.stringify((() => { try { return readFileSync(counterFile, 'utf8'); } catch { return ''; } })()));

    /* 这时工具还挂着（sleep 30）→ 硬杀 */
    const pid = iso.serverPid;
    try { iso.killServer(); } catch {}
    let dead = false;
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      try { process.kill(pid, 0); } catch { dead = true; break; }
    }
    ok('前提：服务被硬杀（工具结果还没回来）', dead, dead ? '' : 'pid ' + pid + ' 还活着');
    await sleep(900);

    /* 同数据目录重启 */
    const port2 = await new Promise((r) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
    });
    respawned = spawn(process.execPath, [join(ROOT, 'src', 'server.mjs')], {
      env: { ...iso.env, PORT: String(port2), XY_REQUIRE_ISOLATED: '0' },
      stdio: 'ignore',
    });
    let up = false;
    for (let i = 0; i < 100; i++) {
      await sleep(250);
      if (respawned.exitCode !== null) break;
      up = await fetch('http://127.0.0.1:' + port2 + '/api/health', { signal: AbortSignal.timeout(1200) })
        .then((r) => r.ok).catch(() => false);
      if (up) break;
    }
    ok('前提：同数据目录重启成功', up, up ? 'port ' + port2 : '没起来');

    if (up) {
      _dumpJournal('重启后');
      /* 等它自己续跑，假上游收到第二次请求 */
      let got = null;
      for (let i = 0; i < 120; i++) {
        await sleep(500);
        got = seen.slice(reqBase).find((x) => x.n > reqBase + 0 && x.resumeHint);
        if (got) break;
      }
      ok('③ 续跑真的重新发起了模型调用', seen.length > reqBase + 1,
        '请求数 ' + reqBase + ' → ' + seen.length);

      /* 核心：提示里点名了「已经开始跑了，但结果没等到」 */
      const hinted = seen.slice(reqBase).find((x) => x.resumeHint);
      ok('③ 提示里明说「已经开始跑了，但结果没等到」',
        Boolean(hinted),
        hinted ? '第二次请求里找到了' : '没找到 —— 模型会以为自己什么都没干');
      ok('③ 提示里点了具体工具名（run_command）',
        Boolean(hinted) && /run_command/.test(hinted.allText),
        hinted ? (hinted.allText.match(/run_command[^\n]{0,60}/) || [''])[0].slice(0, 80) : '');

      /* 副作用不该因为重启变多 */
      await sleep(1500);
      const lines2 = hitCount();
      ok('③ 副作用没有因为重启再执行一遍（1 次还是 1 次）',
        lines2 === 1, '现在 ' + lines2 + ' 次');

      /* 诊断：把重启后每次请求的开头打出来，看清续跑到底怎么发起的 */
      for (const x of seen.slice(reqBase)) {
        console.log('  [··] 请求#' + x.n + ' 条数=' + x.nMsg + ' lastRole=' + x.lastRole + ' toolCount=' + x.toolCount
          + ' hint=' + x.resumeHint + '\n        末条user=' + JSON.stringify(x.lastUserHead.slice(-150)));
      }
      try {
        const dl = readFileSync(join(iso.dataDir, '.state', 'diag.log'), 'utf8').split('\n').filter((l) => /resume/i.test(l));
        console.log('  [··] diag 里的 resume 记录：' + (dl.slice(-8).join(' ‖ ') || '（没有）'));
      } catch (e) { console.log('  [··] diag 读不到：' + String(e && e.message || e)); }
      try {
        const dbg = readFileSync(join(iso.dataDir, 'dbg-resume.txt'), 'utf8').trim().split('\n');
        console.log('  [··] dbg-resume（共 ' + dbg.length + ' 行）：' + dbg.join(' ‖ '));
      } catch {}
    }
  }
} catch (e) {
  fail++;
  console.log('  [!!] 探针本身出错：' + String(e && e.message || e));
} finally {
  try { if (respawned && respawned.exitCode === null) respawned.kill(); } catch {}
  try { await iso.stop(); } catch {}
  try { fake.close(); } catch {}
}

console.log('\n实例级实测：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

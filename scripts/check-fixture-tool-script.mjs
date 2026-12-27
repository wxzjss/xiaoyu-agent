#!/usr/bin/env node
/**
 * 夹具的「确定性工具序列」能不能真的按步调工具。
 *
 * 【为什么要有这个 —— 2026-11-28】
 *
 * check-ask-approval 在全量回归里红了很久，一次要等 833 秒才判红。
 * 查下去发现真因不在审批链路，在**它前面那步要靠模型自己想起来调工具**：
 * 夹具默认只回文字 → ui_observe/ui_key 一步都不会发生 → 弹窗永远不出现。
 *
 * 当时的处理是把它塞进 run-all-checks 的 liveModelChecks 直接 SKIP。
 * 后来 7d98677 把那个名单清空了，于是它又开始在全量里白烧 14 分钟。
 *
 * 现在夹具加了 XY_TEST_TOOL_SCRIPT（按「本轮已调过几个工具」取下一步），
 * 这条检查就守两件事：
 *   ① 那个脚本**真的按步走**（第 0 步给第一个，第 1 步给第二个，用完就收尾）；
 *   ② run-all-checks 的跳过名单**不许再把检查往里塞** —— 塞进去等于假装测过。
 *
 * ① 是行为断言：真起一个 http server、真发两次 chat/completions、看返回的 tool_calls。
 * 不是「源码里有没有那行字」——那种断言实现一改就假红，真坏了却测不出来。
 */
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import './_isolate-env.mjs';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('夹具：确定性工具序列');

/** 起一个只转发到「夹具同款」逻辑的假上游 —— 直接抄 _test-instance 的判定规则会漂，
 *  所以这里**真的把那个模块的函数请出来用**。它没导出，只能走源码求值的路。 */
const SRC = fs.readFileSync(path.join(ROOT, 'scripts', '_test-instance.mjs'), 'utf8');

/* 断言 1：脚本模式那段接线确实在（结构性，防被整段删掉） */
t.ok('夹具认 XY_TEST_TOOL_SCRIPT 这个开关', /XY_TEST_TOOL_SCRIPT/.test(SRC));
t.ok('每次请求现读环境变量（不然拿不到后注入的 hwnd）',
  /const readToolScript = \(\) =>/.test(SRC) && /const toolScript = readToolScript\(\)/.test(SRC));

/* 断言 2：**行为**——把 startMockModel 抠出来真跑一遍。
 *
 * 用 new Function 包一层：把整个文件里 startMockModel 那个函数体抓出来，
 * 补上它依赖的两个东西（sleep、process.env），然后当独立函数调。
 * 这样测的是**真实实现**，不是我对实现的复述。 */
function extractFn(name) {
  const start = SRC.indexOf('function ' + name + '(');
  if (start < 0) return null;
  let depth = 0;
  let i = SRC.indexOf('{', start);
  const from = i;
  for (; i < SRC.length; i++) {
    if (SRC[i] === '{') depth += 1;
    else if (SRC[i] === '}') {
      depth -= 1;
      if (depth === 0) return SRC.slice(start, i + 1);
    }
  }
  void from;
  return null;
}

const fnSrc = extractFn('startMockModel');
t.ok('能从 _test-instance 里抠出 startMockModel', Boolean(fnSrc));

let mock = null;
if (fnSrc) {
  try {
    /* 它内部用了 createServer / sleep —— 补进作用域 */
    const factory = new Function('createServer', 'sleep', 'process', 'return (' + fnSrc + ')');
    const mk = factory(http.createServer, (ms) => new Promise((r) => setTimeout(r, ms)), process);
    mock = mk();
  } catch (e) {
    t.ok('能实例化夹具', false, String(e && e.message).slice(0, 120));
  }
}

const ask = (port, body) => new Promise((resolve) => {
  const payload = Buffer.from(JSON.stringify(body));
  const req = http.request({
    host: '127.0.0.1', port, method: 'POST', path: '/v1/chat/completions',
    headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length },
  }, (res) => {
    let raw = '';
    res.on('data', (c) => { raw += c; });
    res.on('end', () => {
      /* 流式响应：把 data: 行拼起来，取第一帧里的 tool_calls */
      const lines = raw.split('\n').filter((l) => l.startsWith('data: ') && !l.includes('[DONE]'));
      let name = '';
      let args = '';
      for (const l of lines) {
        try {
          const j = JSON.parse(l.slice(6));
          const tc = j?.choices?.[0]?.delta?.tool_calls?.[0];
          if (tc?.function?.name) { name = tc.function.name; args = tc.function.arguments || ''; }
        } catch { /* 非 delta 帧跳过 */ }
      }
      resolve({ name, args, raw });
    });
  });
  req.on('error', () => resolve({ name: '', args: '', raw: '' }));
  req.write(payload);
  req.end();
});

if (mock) {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const port = mock.address().port;
  const BASE_MSGS = [{ role: 'system', content: '你是小鱼' }];
  const TOOLS = [{ type: 'function', function: { name: 'ui_observe' } }, { type: 'function', function: { name: 'ui_key' } }];

  /* 没配脚本 → 不许调工具（老行为不能被破坏，别的门禁都靠它） */
  delete process.env.XY_TEST_TOOL_SCRIPT;
  const r0 = await ask(port, { stream: true, tools: TOOLS, messages: [...BASE_MSGS, { role: 'user', content: '看看桌面' }] });
  t.ok('没配脚本时不调工具（老行为不破）', r0.name === '', '拿到 ' + (r0.name || '(正文)'));

  /* 配了脚本 → 第 0 步给第一条 */
  process.env.XY_TEST_TOOL_SCRIPT = JSON.stringify([
    { name: 'ui_observe', arguments: { hwnd: 12345 } },
    { name: 'ui_key', arguments: { keys: 'ctrl+delete' } },
  ]);
  const r1 = await ask(port, {
    stream: true, tools: TOOLS,
    messages: [...BASE_MSGS, { role: 'user', content: '做两件事' }],
  });
  t.ok('第 0 步返回脚本第一条', r1.name === 'ui_observe', '拿到 ' + (r1.name || '(空)'));
  t.ok('第 0 步参数是脚本里那个 hwnd', /12345/.test(r1.args), r1.args);

  /* 已经调过一次（有一条 tool 消息）→ 第 1 步给第二条 */
  const r2 = await ask(port, {
    stream: true, tools: TOOLS,
    messages: [
      ...BASE_MSGS,
      { role: 'user', content: '做两件事' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ui_observe', arguments: '{"hwnd":12345}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '看到窗口了' },
    ],
  });
  t.ok('第 1 步返回脚本第二条', r2.name === 'ui_key', '拿到 ' + (r2.name || '(空)'));
  t.ok('第 1 步参数是 ctrl+delete', /ctrl\+delete/.test(r2.args), r2.args);

  /* 脚本用完 → 正常收尾（不许无限调工具，否则一轮永远结束不了） */
  const r3 = await ask(port, {
    stream: true, tools: TOOLS,
    messages: [
      ...BASE_MSGS,
      { role: 'user', content: '做两件事' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ui_observe', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '看到了' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'ui_key', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c2', content: '按了' },
    ],
  });
  t.ok('脚本用完就收尾，不无限调工具', r3.name === '', '拿到 ' + (r3.name || '(正文)'));

  /* **关键**：新的一句话必须从第 0 步重来（check-ask-approval 要跑两轮） */
  const r4 = await ask(port, {
    stream: true, tools: TOOLS,
    messages: [
      ...BASE_MSGS,
      { role: 'user', content: '做两件事' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ui_observe', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '看到了' },
      { role: 'assistant', content: '做完了' },
      { role: 'user', content: '再做两件事' },
    ],
  });
  t.ok('新的一句话从第 0 步重来（不是接着上轮的步数）', r4.name === 'ui_observe', '拿到 ' + (r4.name || '(空)'));

  /* 【2026-12-27 加·工具结果后面跟着程序插的 user 消息时步数不归零】
   * agent 每轮会插 role:'user' 的程序消息（每轮开始提示/重复调用告警等），
   * 而且 wireMessage 把 context/_sysNote/_internal 标记剥掉后才发出去。
   * 老代码见到任何 role==='user' 就 break → step 归 0 → 无限重复第一步。
   * check-ask-approval 实测 ui_observe 重复 173 次、永远到不了 ui_key。
   * 新判据：带 tool_calls 的 assistant 不算收尾，只有纯正文 assistant 才断轮。 */
  const r5 = await ask(port, {
    stream: true, tools: TOOLS,
    messages: [
      ...BASE_MSGS,
      { role: 'user', content: '做两件事' },
      { role: 'user', content: '【每轮开始·第一条】程序插的' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ui_observe', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '看到了' },
      { role: 'user', content: '（程序提示：你第 3 次用完全相同的参数调这个工具了…）' },
    ],
  });
  t.ok('尾部插了程序 user 消息，步数仍算到第 1 步', r5.name === 'ui_key', '拿到 ' + (r5.name || '(空)'));

  /* 负向：上一轮已经以纯正文 assistant 收尾，新的一句话从第 0 步重来 */
  const r6 = await ask(port, {
    stream: true, tools: TOOLS,
    messages: [
      ...BASE_MSGS,
      { role: 'user', content: '做两件事' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ui_observe', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '看到了' },
      { role: 'assistant', content: '（纯正文收尾）做完了' },
      { role: 'user', content: '（程序提示：再来一遍）' },
    ],
  });
  t.ok('纯正文 assistant 收尾后，新请求从第 0 步重来', r6.name === 'ui_observe', '拿到 ' + (r6.name || '(空)'));

  delete process.env.XY_TEST_TOOL_SCRIPT;
  await new Promise((r) => mock.close(r));
}

/* 断言 3：跳过名单不许塞检查 —— 这是这次事故的直接成因 */
const RUNNER = fs.readFileSync(path.join(ROOT, 'scripts', 'run-all-checks.mjs'), 'utf8');
const m = RUNNER.match(/const liveModelChecks = new Set\(\[([^\]]*)\]\)/);
t.ok('run-all-checks 里的跳过名单是空集合', Boolean(m) && m[1].trim() === '',
  m ? '内容是 ' + JSON.stringify(m[1].trim()) : '没找到这一行（结构变了？）');

const APPROVAL = fs.readFileSync(path.join(ROOT, 'scripts', 'check-ask-approval.mjs'), 'utf8');
/* 断言 4：check-ask-approval 自己要真装脚本，不然它还是跑不到弹窗。
 *
 * 【别只查「文件里出现过 XY_TEST_TOOL_SCRIPT」】那条在「函数定义了但没人调」
 * 时照样绿 —— 实测：把 installToolScript(np.hwnd) 那一行删掉，向断言纹丝不动。
 * 要查的是**调用点**存在，而且紧跟在起靶子窗口之后。 */
t.ok('check-ask-approval 定义了装脚本的函数', /function installToolScript\(hwnd\)/.test(APPROVAL));
t.ok('而且真的调了它（只定义不调用等于没接）',
  /^\s*installToolScript\(np\.hwnd\);/m.test(APPROVAL));
t.ok('装的时候用的是真拿到的 hwnd（不是写死的）',
  /installToolScript\(np\.hwnd\)/.test(APPROVAL));
t.ok('先起靶子窗口再装脚本（顺序反了拿不到 hwnd）',
  APPROVAL.indexOf('spawnTargetWindow()') < APPROVAL.indexOf('installToolScript(np.hwnd)'));

/* 断言 5：诊断探针不许再引用页面上不存在的变量 —— 我上一轮就是被它带偏的。
 *
 * 注意只能查**代码**，不能查注释：那段注释本身就在解释「这两个名字是假的」，
 * 一刀切会把解释也判红（MEMORY 第 18 条：断言要盯真正的危害，
 * 不是盯「我不习惯的变化」）。做法：先把注释剥掉再找。 */
const APPROVAL_CODE = APPROVAL
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const BAD_PROBES = [
  ['window.turns', '页面上没有这个名字，dump 永远打印 0'],
  ['window._curInFlight', '页面上没有这个名字，dump 永远打印 undefined'],
];
for (const [name, why] of BAD_PROBES) {
  t.ok('诊断探针的代码里没再用 ' + name, !APPROVAL_CODE.includes(name), why);
}
/* 反过来也要钉住：新的探针字段必须真的存在于页面上 —— 否则又是「读不存在的名字」那套。
 * 只挑三个关键字段核一下（外加 send 按钮那个 id 曾经被我写成 sendBtn）。 */
const PAGE = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
t.ok('探针用的 __logState.sid 页面上确实有', PAGE.includes('__logState'));
t.ok('探针用的 send 按钮 id 页面上确实是 send', /id="send"/.test(PAGE));
t.ok('探针没用不存在的 sendBtn id', !/id="sendBtn"/.test(PAGE));

/* 断言 6：这两个测试垃圾不许再进仓库。
 *
 * 【为什么归到这里】它们正是 check-ask-approval 自己造的（靶子窗口 pid 账本 +
 * 诊断 dump）。e27de59 用 `git rm --cached` 清过一次，29e497c 又整片 add 混了回去，
 * 之后每跑一次门禁，`git status` 就多两条删除记录。
 *
 * 要同时钉两件事：①**不在索引里**（ignore 对已跟踪文件无效，只能靠移除）
 * ②**有 ignore 规则**（防止下次整片 add 再混进来）。
 * 只钉 ② 不够 —— 已经跟踪的情况下 ignore 完全不生效。 */
const tracked = (() => {
  try {
    const out = execFileSync('git', ['ls-files', '--', 'scripts/.notepad-pids.json', 'scripts/_dlglog.txt'],
      { cwd: ROOT, encoding: 'utf8' });
    return out.trim().split('\n').filter(Boolean);
  } catch { return ['(git 不可用，无法判断)']; }
})();
t.ok('两个测试垃圾都不在 git 索引里（ignore 对已跟踪文件无效）',
  tracked.length === 0, tracked.length ? '仍在索引：' + tracked.join(', ') : '');

const IGNORE = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
for (const f of ['scripts/.notepad-pids.json', 'scripts/_dlglog.txt']) {
  t.ok('.gitignore 挡住了 ' + f, IGNORE.includes(f));
}

t.done();

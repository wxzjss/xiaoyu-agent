#!/usr/bin/env node
/**
 * 【P1-1 门禁】「上游把工具调用参数截断了」这条链站岗。
 *
 * 验的是四件事连起来真的成立：
 *   上游打标（llm.mjs）→ agent 记账（_truncIds）→ 执行前拦截（planBlockedCalls）
 *   → 回一条模型看得懂的错 → 重发完整版能把账洗白。
 *
 * 三条直测（真跑 llm.mjs 的流式解析，起一个本机假网关喂 SSE）：
 *   1/2/3 —— length 帧 / 中途断流 / 正常收尾，分别该带标、带标、不带标
 *   5     —— XML 缺尾形态打 'xml' 档（不看 JSON）
 * 两条纯函数直测：
 *   4     —— planBlockedCalls 只拦 JSON.parse 抛的那条
 * 一条混合：
 *   7     —— 用上面真流产出的事件喂「记账规则」再判拦截（记账那 5 行是镜像，
 *            agent 的账本在 runAgent 闭包里取不到，已在回报里说明）
 * 一条源码级（间接）：
 *   6     —— 错误文案由 agent.mjs 内联拼出，没有可调用的函数，只能断源码
 *
 * 不起主程序、不联网、不碰 8788、不碰 public/src-ui。
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('截断工具调用 P1-1（check-truncated-toolcall）');

/* ───────────────────────── 假网关：按请求里的 model 名挑剧本 ───────────────────────── */

const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* 忽略 */ }
    const which = String(body.model || '');
    const write = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n');
    const tc = (index, id, name, args) => ({
      choices: [{ delta: { tool_calls: [{ index, id, type: 'function', function: { name, arguments: args } }] } }],
    });

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });

    /* ① 完整帧在前 + finish=length 在后：参数一条完整一条半截 */
    if (which === 'scn-length') {
      write({ choices: [{ delta: { content: '我来读' } }] });
      write(tc(0, 'call_a', 'read_file', '{"path":"a.txt"}'));
      write(tc(1, 'call_b', 'write_file', '{"path":"b.txt","content":"你好'));
      write({ choices: [{ delta: {}, finish_reason: 'length' }] });
      write({ usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    /* ② 参数半截后连接直接掐掉 */
    if (which === 'scn-drop') {
      write(tc(0, 'call_c', 'write_file', '{"path":"c.txt","content":"半截'));
      setTimeout(() => { try { res.destroy(); } catch { /* 忽略 */ } }, 30);
      return;
    }

    /* ③ 正常收尾：不许误伤 */
    if (which === 'scn-ok') {
      write(tc(0, 'call_d', 'read_file', '{"path":"d.txt"}'));
      write({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    /* ⑦ 洗白用：同样的 id，这回来完整的 */
    if (which === 'scn-redeliver') {
      write(tc(0, 'call_a', 'read_file', '{"path":"a.txt"}'));
      write(tc(1, 'call_b', 'write_file', '{"path":"b.txt","content":"你好，世界"}'));
      write({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    /* ⑤ XML 缺尾：开了 <invoke> 没闭合，参数本身是合法的 */
    if (which === 'scn-xml') {
      write({ choices: [{ delta: { content: '好，我写。<invoke name="write_file"><parameter name="path">e.txt</parameter>' } }] });
      write({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    /* 兜底：别让调用挂住 */
    write({ choices: [{ delta: { content: '' }, finish_reason: 'stop' }] });
    res.write('data: [DONE]\n\n');
    res.end();
  });
});

const PORT = await new Promise((ok, bad) => {
  srv.on('error', bad);
  srv.listen(0, '127.0.0.1', () => ok(srv.address().port));
});
const BASE = 'http://127.0.0.1:' + PORT + '/v1';

/* 临时数据目录：llm.mjs 导入时要读 .state/models.json，绝不碰主人真身 */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-trunc-check-'));
fs.mkdirSync(path.join(DATA, '.state'), { recursive: true });
fs.writeFileSync(path.join(DATA, '.state', 'models.json'), JSON.stringify({
  models: [{ id: 'fake', name: '假网关', model: 'scn-ok', baseURL: BASE, apiKey: 'sk-test' }],
  activeId: 'fake',
  hideEnv: true,
}), 'utf8');
process.env.MINI_AGENT_DATA = DATA;

const llm = await import('../src/llm.mjs');
const agent = await import('../src/agent.mjs');

/** 跑一段假流，把事件全收下来（断流会抛，照样返回已收到的那部分） */
async function run(model) {
  const events = [];
  let err = null;
  try {
    for await (const ev of llm.streamChat({
      messages: [{ role: 'user', content: '干活吧' }],
      tools: [
        { type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } },
        { type: 'function', function: { name: 'write_file', parameters: { type: 'object' } } },
      ],
      model,
      idleMs: 3000,
    })) events.push(ev);
  } catch (e) { err = e; }
  return { events, err };
}

const tcEvents = (events) => events.filter((e) => e.type === 'tool_calls');
const tryParse = (s) => { try { return { ok: true, v: JSON.parse(String(s ?? '')) }; } catch (e) { return { ok: false, e }; } };

/* ───────────────────────── 1. 完整帧 + finish=length → 带标 ───────────────────────── */

{
  const { events } = await run('scn-length');
  const list = tcEvents(events);
  const marks = list.map((e) => e.maybeTruncated);
  const delivered = list.flatMap((e) => e.toolCalls.map((c) => c.id + '/' + c.name));
  t.ok(
    '1. 完整 tool_calls 帧 + finish=length → 交出时带 maybeTruncated',
    list.length > 0 && list.every((e) => e.maybeTruncated === 'json'),
    '标记=' + JSON.stringify(marks) + ' 交付=' + JSON.stringify(delivered),
  );
  /* 顺带钉住：两条都在（别为了打标把完整的丢一条） */
  t.ok('1b. length 那批的两条都交出来了（call_a / call_b）',
    delivered.includes('call_a/read_file') && delivered.includes('call_b/write_file'),
    JSON.stringify(delivered));
}

/* ───────────────────────── 2. 参数半截后断流 → 带标 ───────────────────────── */

{
  const { events, err } = await run('scn-drop');
  const list = tcEvents(events);
  const marks = list.map((e) => e.maybeTruncated);
  t.ok(
    '2. 参数半截后断流 → 交出时带 maybeTruncated',
    list.length > 0 && list.every((e) => e.maybeTruncated === 'json'),
    '标记=' + JSON.stringify(marks) + ' 抛出=' + (err ? String(err.message).slice(0, 40) : '无'),
  );
  /* 断流那条的 JSON 必须是解析不了的 —— 否则 4/7 的「按 JSON 判」就没有意义 */
  const bad = list.flatMap((e) => e.toolCalls).every((c) => !tryParse(c.arguments).ok);
  t.ok('2b. 断流那批的参数确实解析不了（拦得住的前提）', list.length > 0 && bad);
}

/* ───────────────────────── 3. 正常 finish → 不带标 ───────────────────────── */

{
  const { events } = await run('scn-ok');
  const list = tcEvents(events);
  t.ok(
    '3. 完整帧 + 正常 finish → 不带标（不误伤）',
    list.length === 1 && list[0].maybeTruncated === undefined,
    '事件数=' + list.length + ' 标记=' + JSON.stringify(list.map((e) => e.maybeTruncated ?? null)),
  );
}

/* ───────────────────────── 4. planBlockedCalls：只拦坏的 ───────────────────────── */

const goodCall = { id: 'call_a', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } };
const badCall = { id: 'call_b', type: 'function', function: { name: 'write_file', arguments: '{"path":"b.txt","content":"你好' } };

{
  const blocked = agent.planBlockedCalls([goodCall, badCall], () => 'json');
  t.ok(
    '4. json 档同批一好一坏 → 只拦 JSON.parse 抛的那条',
    blocked.size === 1 && blocked.has('call_b') && !blocked.has('call_a'),
    '拦下=' + JSON.stringify([...blocked]),
  );
  /* 反证：把好那条单独交上去，一条都不该拦 */
  const onlyGood = agent.planBlockedCalls([goodCall], () => 'json');
  t.ok('4b. 参数完整的那条照常执行（不拦）', onlyGood.size === 0, '拦下=' + JSON.stringify([...onlyGood]));
  /* 不带标 = 整批放行（这是 3 的下游保险） */
  const noMark = agent.planBlockedCalls([goodCall, badCall], () => '');
  t.ok('4c. 没打标的一批一律放行', noMark.size === 0, '拦下=' + JSON.stringify([...noMark]));
  /* xml 档：整批拦，哪怕参数 JSON 是合法的（本地的 JSON.stringify 拼的） */
  const xmlBlocked = agent.planBlockedCalls([goodCall, badCall], () => 'xml');
  t.ok(
    '4d. xml 档整批拦（不看 JSON 内容）',
    xmlBlocked.size === 2 && xmlBlocked.has('call_a') && xmlBlocked.has('call_b'),
    '拦下=' + JSON.stringify([...xmlBlocked]),
  );
}

/* ───────────────────────── 5. XML 缺尾 → 'xml' 档 ───────────────────────── */

{
  const { events, err } = await run('scn-xml');
  const list = tcEvents(events);
  const calls = list.flatMap((e) => e.toolCalls);
  const argsOk = calls.length > 0 && calls.every((c) => tryParse(c.arguments).ok);
  t.ok(
    '5. XML 缺尾形态 → 打 xml 档（不看 JSON 内容）',
    list.length === 1 && list[0].maybeTruncated === 'xml',
    '标记=' + JSON.stringify(list.map((e) => e.maybeTruncated ?? null)) + ' 抛出=' + (err ? String(err.message).slice(0, 40) : '无'),
  );
  t.ok(
    '5b. 那条 arguments 是本地拼的、JSON 合法（正因为如此才不能靠 JSON 判）',
    argsOk,
    JSON.stringify(calls.map((c) => c.arguments)),
  );
  /* 真流产出的 xml 标记喂给拦截器，应整批拦 */
  const blocked = agent.planBlockedCalls(
    calls.map((c, i) => ({ id: c.id || ('#i' + i), function: { name: c.name, arguments: c.arguments } })),
    () => list[0].maybeTruncated,
  );
  t.ok('5c. XML 那批经拦截器后整批拦下', calls.length > 0 && blocked.size === calls.length,
    '拦下 ' + blocked.size + '/' + calls.length);
}

/* ───────────────────────── 6. 错误文案（源码级：没有可调用的函数） ───────────────────────── */

{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  const phrase = '这次调用的参数可能被上游截断了，没有执行。请重新完整地发一次。';
  t.ok('6. 错误文案含「重新完整地发一次」', src.includes(phrase), '按原文整句匹配');
  t.ok(
    '6b. 拦下时回写的是 role:tool 的 ERROR 结果（模型看得见，不是静默跳过）',
    /messages\.push\(\{\s*role:\s*'tool',\s*tool_call_id:\s*call\.id,\s*content:\s*'ERROR: '\s*\+\s*_why\s*\}\)/.test(src),
  );
}

/* ───────────────────────── 7. 重发完整版 → 账洗白 ───────────────────────── */

/**
 * 记账规则镜像（agent.mjs:1837-1844 那 5 行）。
 * 账本 `_truncIds` 在 runAgent 闭包里，外面取不到，只能照原样抄一份来喂真事件。
 */
function applyDelivery(ledger, ev) {
  (ev.toolCalls || []).forEach((c, i) => {
    const key = String((c && c.id) || ('#i' + i));
    if (!key) return;
    if (ev.maybeTruncated) ledger.set(key, String(ev.maybeTruncated));
    else ledger.delete(key);
  });
}

{
  const ledger = new Map();
  const first = await run('scn-length');
  for (const ev of tcEvents(first.events)) applyDelivery(ledger, ev);
  const blocked1 = agent.planBlockedCalls(
    first.events.filter((e) => e.type === 'tool_calls').flatMap((e) => e.toolCalls)
      .map((c, i) => ({ id: c.id || ('#i' + i), function: { name: c.name, arguments: c.arguments } })),
    (call, i) => ledger.get(String(call.id)) ?? ledger.get('#i' + i),
  );
  t.ok(
    '7. 先用截断那批记账 → 坏的被拦（账确实记上了）',
    ledger.size === 2 && blocked1.size === 1 && blocked1.has('call_b'),
    '账=' + JSON.stringify([...ledger]) + ' 拦下=' + JSON.stringify([...blocked1]),
  );

  const second = await run('scn-redeliver');
  for (const ev of tcEvents(second.events)) applyDelivery(ledger, ev);
  const blocked2 = agent.planBlockedCalls(
    second.events.filter((e) => e.type === 'tool_calls').flatMap((e) => e.toolCalls)
      .map((c, i) => ({ id: c.id || ('#i' + i), function: { name: c.name, arguments: c.arguments } })),
    (call, i) => ledger.get(String(call.id)) ?? ledger.get('#i' + i),
  );
  t.ok(
    '7b. 重发完整版后账洗白（同样两个 id 不再拦）',
    ledger.size === 0 && blocked2.size === 0,
    '账=' + JSON.stringify([...ledger]) + ' 拦下=' + JSON.stringify([...blocked2]),
  );
  /* 源码级对照：洗白靠的就是「不带标就删」这一行，别哪天被删掉 */
  const asrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  t.ok('7c. agent.mjs 里「不带标就删账」那行还在', /else _truncIds\.delete\(_id\)/.test(asrc));
}

/* ───────────────────────── 收摊 ───────────────────────── */

t.done();

try { srv.closeAllConnections?.(); } catch { /* 老 Node */ }
await new Promise((ok) => { srv.close(ok); setTimeout(ok, 800).unref?.(); });
try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* 临时目录 */ }

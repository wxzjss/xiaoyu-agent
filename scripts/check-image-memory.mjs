#!/usr/bin/env node
/**
 * check-image-memory.mjs — 两种会话模式的生图能力 + 会话最近一张图记忆
 *
 * 验什么：
 *   ① 生图模型会话：文字生图 → session._lastImage 落盘；说「改/换」不附图 → 走 /images/edits
 *      拿最近那张改；带图发送 → 优先用消息里那张图改；最近图更新成新图；
 *   ② 语言模型会话：模型调 generate_image（新画）→ 结果进会话 _out + 更新最近图；
 *      说「把最近那张改成…」→ 工具自动用 last 参考图走 edits；
 *      主人发图后说「把这张图改成…」→ 最近图是主人那张；
 *   ③ 会话隔离：A 的最近图不会串到 B；
 *   ④ imageGen 功能把 generate_image 登记在 enabledTools 里。
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-image-memory.mjs
 */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { requireIsolatedTarget } from './_test-instance.mjs';

const BASE = await requireIsolatedTarget();
const DATA = process.env.XY_TEST_DATA;
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!]  ' + m + (extra !== undefined ? '  -> ' + String(extra).slice(0, 400) : '')); }
};
const created = [];

/* 两张内容不同的 PNG（第二张尾部多一字节，sha1 不同 → 落盘文件名不同） */
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAAZElEQVR4nO3PMQ0AIADAMJSgE7F4AREcDcmO/d2Ya5+fGxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWjAaxcoxfo8o2wg5QAAAABJRU5ErkJggg==', 'base64');
const PNG2 = Buffer.from(PNG1);
PNG2[60] = PNG2[60] ^ 0xff;   // 改一个像素字节，得到的是一张和 PNG1 字节互不包含的图
const B64A = PNG1.toString('base64');
const B64B = PNG2.toString('base64');

/* ---------------- mock 上游 ---------------- */
let origin = '';
let genCalls = 0;
let editCalls = 0;
let lastEdit = null;      // { prompt, body: Buffer }
let chatCalls = 0;
let lastChatTools = [];
let lastChatBody = null;
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const buf = Buffer.concat(chunks);
  const sendJson = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const p = new URL(req.url, origin).pathname;
  if (req.method === 'GET' && p === '/v1/models') {
    return sendJson(200, { data: [{ id: 'mock-chat' }, { id: 'mock-img' }, { id: 'mock-img-2' }] });
  }
  if (req.method === 'POST' && p === '/v1/images/generations') {
    let body = {};
    try { body = JSON.parse(buf.toString('utf8')); } catch {}
    genCalls++;
    const second = genCalls % 2 === 0;
    return sendJson(200, { data: [{ b64_json: second ? B64B : B64A, revised_prompt: String(body.prompt || '') }] });
  }
  if (req.method === 'POST' && p === '/v1/images/edits') {
    editCalls++;
    const raw = buf.toString('latin1');
    const pm = /name="prompt"\r\n\r\n([^\r]*)/.exec(raw);
    lastEdit = { prompt: pm ? Buffer.from(pm[1], 'latin1').toString('utf8') : '', body: buf };
    return sendJson(200, { data: [{ b64_json: editCalls % 2 === 0 ? B64A : B64B }] });
  }
  if (req.method === 'POST' && p === '/v1/chat/completions') {
    chatCalls++;
    let body = {};
    try { body = JSON.parse(buf.toString('utf8')); } catch {}
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    lastChatTools = (Array.isArray(body.tools) ? body.tools : []).map((t) => t?.function?.name || t?.name).filter(Boolean);
    lastChatBody = body;
    const lastMsg = msgs[msgs.length - 1] || {};
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    if (lastMsg.role === 'tool') {
      emit({ content: '画好了。' });
      emit({}, 'stop');
      return res.end('data: [DONE]\n\n');
    }
    /* 最后一条 user 常常是系统垫的「每轮开始」说明 —— 往前几条一起看，找主人那句 */
    let text = msgs.slice(-4).map((m) => {
      const c = m && m.content;
      if (typeof c === 'string') return c;
      if (Array.isArray(c)) return c.map((x) => (x && x.type === 'text' ? x.text : '')).join('\n');
      return '';
    }).join('\n');
    const call = (args) => {
      emit({ tool_calls: [{ index: 0, id: 'call-' + chatCalls, type: 'function', function: {
        name: 'generate_image', arguments: JSON.stringify(args),
      } }] });
      emit({}, 'tool_calls');
    };
    if (/水彩/.test(text)) call({ prompt: '把这张图变成水彩风格', reference: 'last' });
    else if (/赛博朋克/.test(text)) call({ prompt: '把最近那张图改成赛博朋克风格', reference: 'last' });
    else if (/鲸鱼/.test(text)) call({ prompt: '画一只蓝色的鲸鱼' });
    else {
      emit({ content: '好的。' });
      emit({}, 'stop');
    }
    return res.end('data: [DONE]\n\n');
  }
  sendJson(404, { error: { message: 'mock 没这条：' + req.method + ' ' + p } });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
origin = 'http://127.0.0.1:' + mock.address().port;
const modelBase = origin + '/v1';

let server;
try {
  const cfg = await import('../src/config.mjs');
  ok(String(cfg.config.dataDir).toLowerCase().includes(String(DATA).toLowerCase().slice(0, 12)),
    '跑在隔离数据目录里（不碰真实数据）', cfg.config.dataDir);
  if (!String(cfg.config.dataDir).toLowerCase().includes(String(DATA).toLowerCase().slice(0, 12))) {
    throw new Error('隔离数据目录对不上，拒绝继续写盘：' + cfg.config.dataDir + ' vs ' + DATA);
  }
  mkdirSync(join(DATA, '.state'), { recursive: true });
  writeFileSync(join(DATA, '.env'), '');
  writeFileSync(join(DATA, '.state', 'models.json'), JSON.stringify({
    models: [
      { id: 'c1', name: '聊天', model: 'mock-chat', baseURL: modelBase, apiKey: 'k-chat', kind: 'chat' },
      { id: 'i1', name: '生图', model: 'mock-img', baseURL: modelBase, apiKey: 'k-img', kind: 'image' },
      { id: 'i2', name: '生图2', model: 'mock-img-2', baseURL: modelBase, apiKey: 'k-img2', kind: 'image' },
    ],
    activeId: 'c1',
    hideEnv: true,
  }, null, 2));

  /* 主人随消息发来的图片 */
  const attPath = join(DATA, 'att-owner.png');
  writeFileSync(attPath, PNG2);

  const { startServer } = await import('../src/server.mjs');
  globalThis.window = {};
  server = await startServer({ port: 0, quiet: true, selfCheck: false });
  const api = async (p, body) => {
    const r = await fetch(BASE + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    return await r.json().catch(() => null);
  };
  const chatSse = async (payload) => {
    const r = await fetch(BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90_000),
    });
    const raw = await r.text();
    const evs = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      try { evs.push(JSON.parse(line.slice(5).trim())); } catch {}
    }
    return { status: r.status, evs, raw };
  };
  const newSession = async (title) => {
    const s = await api('/api/sessions/new', { title, opening: false, agentIds: ['xiaoyu'] });
    const sid = String(s?.session?.id || s?.id || '');
    ok(Boolean(sid), '建【测试会话】成功：' + title, JSON.stringify(s).slice(0, 150));
    return sid;
  };
  const readSess = (sid) => JSON.parse(readFileSync(join(DATA, '.state', 'sessions', sid + '.json'), 'utf8'));

  /* ══════════ ① 生图模型会话 ══════════ */
  const sidA = await newSession('【测试会话】生图模型A');
  const setCfgA = await api('/api/session-config/set', { sessionId: sidA, modelId: 'i1' });
  ok(setCfgA && setCfgA.modelKind === 'image', '① 会话 A 切到生图模型', JSON.stringify(setCfgA).slice(0, 200));

  genCalls = 0; editCalls = 0;
  const r1 = await chatSse({ sessionId: sidA, message: '画一只在月亮上的猫' });
  const f1 = r1.evs.find((e) => e.type === 'files');
  const img1 = f1?.items?.[0]?.path || '';
  ok(r1.status === 200 && img1 && existsSync(img1) && genCalls === 1 && editCalls === 0,
    '① 文字生图走 /images/generations 并返回图片', JSON.stringify({ genCalls, editCalls, img1, evs: r1.evs.map((e) => e.type) }));
  if (img1) created.push(img1);
  let sa = readSess(sidA);
  ok(sa._lastImage === img1, '① 生图成功后 session._lastImage 记住这张图并落盘', JSON.stringify({ last: sa._lastImage, img1 }));

  /* 说「把最近那张改成…」不附图 → 走 edits，参考图是刚才那张 */
  editCalls = 0; lastEdit = null;
  const r2 = await chatSse({ sessionId: sidA, message: '把最近那张改成蓝色的' });
  const f2 = r2.evs.find((e) => e.type === 'files');
  const img2 = f2?.items?.[0]?.path || '';
  ok(r2.status === 200 && editCalls === 1 && lastEdit && lastEdit.body.includes(PNG1),
    '① 不附图说「改」→ 走 /images/edits，上传的正是最近那张图', JSON.stringify({ editCalls, img2, hasPng: lastEdit ? lastEdit.body.includes(PNG1) : false }));
  ok(img2 && img2 !== img1, '① 改图结果是一张新图', JSON.stringify({ img1, img2 }));
  if (img2) created.push(img2);
  sa = readSess(sidA);
  ok(sa._lastImage === img2, '① 改图后最近图更新为新图', JSON.stringify({ last: sa._lastImage, img2 }));

  /* 带图发送 → 用消息里那张（PNG2）而不是最近那张（PNG1） */
  editCalls = 0; lastEdit = null;
  const r3 = await chatSse({ sessionId: sidA, message: '把这张图改成水彩风', attachments: [{ path: attPath, name: 'att-owner.png', kind: 'image' }] });
  ok(r3.status === 200 && editCalls === 1 && lastEdit && lastEdit.body.includes(PNG2) && !lastEdit.body.includes(PNG1),
    '① 带图发送 → 编辑用的是消息里带的那张图', JSON.stringify({ editCalls, hasAtt: lastEdit ? lastEdit.body.includes(PNG2) : false }));
  const f3 = r3.evs.find((e) => e.type === 'files');
  const img3 = f3?.items?.[0]?.path || '';
  if (img3) created.push(img3);
  sa = readSess(sidA);
  ok(img3 && sa._lastImage === img3, '① 带图改完最近图也更新', JSON.stringify({ last: sa._lastImage, img3 }));

  /* ══════════ ② 语言模型会话 ══════════ */
  const sidC = await newSession('【测试会话】语言模型C');
  genCalls = 0; editCalls = 0;
  const c1 = await chatSse({ sessionId: sidC, message: '帮我画一只鲸鱼' });
  ok(/鲸鱼/.test(String(c1.raw)) || genCalls === 1, '② 语言模型收到生图请求并调用 generate_image', JSON.stringify({ genCalls, status: c1.status, evs: c1.evs.map((e) => e.type), raw: c1.raw.slice(0, 300), chatCalls, hasTool: lastChatTools.includes('generate_image'), tools: lastChatTools.filter((x) => /image|file/.test(x)), tail: String(lastChatBody?.messages?.slice(-1)?.[0]?.content || '').slice(0, 300) }));
  let sc = readSess(sidC);
  const lastOut1 = (() => { for (let i = sc.messages.length - 1; i >= 0; i--) if (sc.messages[i]?._out?.length) return sc.messages[i]._out[0].path; return ''; })();
  const toolEv = c1.evs.find((e) => e.type === 'tool_end' && e.name === 'generate_image');
  ok(genCalls === 1 && lastOut1 && existsSync(lastOut1) && toolEv && toolEv.ok !== false,
    '② 工具生图成功并把图发到会话（_out 有图卡）', JSON.stringify({ genCalls, lastOut1, toolEv: toolEv ? { ok: toolEv.ok, out: String(toolEv.output || '').slice(0, 120) } : null }));
  if (lastOut1) created.push(lastOut1);
  ok(sc._lastImage === lastOut1, '② 工具生图后 session._lastImage 记住这张图', JSON.stringify({ last: sc._lastImage, lastOut1 }));

  /* 语言模型下一句让它改最近图 → 工具自动 reference=last */
  editCalls = 0; lastEdit = null;
  const c2 = await chatSse({ sessionId: sidC, message: '把最近那张图改成赛博朋克风格' });
  sc = readSess(sidC);
  const out2 = (() => { for (let i = sc.messages.length - 1; i >= 0; i--) if (sc.messages[i]?._out?.length) return sc.messages[i]._out[0].path; return ''; })();
  ok(c2.status === 200 && editCalls === 1 && lastEdit && lastEdit.body.includes(PNG1) && out2 && out2 !== lastOut1,
    '② 语言模型改图 → generate_image 自动拿最近图走 edits', JSON.stringify({ editCalls, hasLast: lastEdit ? lastEdit.body.includes(PNG1) : false, out2, lastOut1 }));
  if (out2) created.push(out2);
  ok(sc._lastImage === out2, '② 改完最近图更新为新图', JSON.stringify({ last: sc._lastImage, out2 }));

  /* 语言模型：主人发图 + 说改 → 最近图先变成主人那张，工具 reference=last 拿到它 */
  editCalls = 0; lastEdit = null;
  const c3 = await chatSse({ sessionId: sidC, message: '把这张图变成水彩风格', attachments: [{ path: attPath, name: 'att-owner.png', kind: 'image' }] });
  ok(c3.status === 200 && editCalls === 1 && lastEdit && lastEdit.body.includes(PNG2) && !lastEdit.body.includes(PNG1),
    '② 主人随消息发图 → 语言模型改的是主人那张图', JSON.stringify({ editCalls, hasAtt: lastEdit ? lastEdit.body.includes(PNG2) : false }));
  sc = readSess(sidC);
  const out3 = (() => { for (let i = sc.messages.length - 1; i >= 0; i--) if (sc.messages[i]?._out?.length) return sc.messages[i]._out[0].path; return ''; })();
  if (out3) created.push(out3);

  /* ══════════ ③ 会话隔离 ══════════ */
  const sidB = await newSession('【测试会话】生图模型B');
  await api('/api/session-config/set', { sessionId: sidB, modelId: 'i2' });
  genCalls = 0; editCalls = 0; lastEdit = null;
  const b1 = await chatSse({ sessionId: sidB, message: '把最近那张改成红色的' });
  const sb = readSess(sidB);
  ok(editCalls === 0 && genCalls === 1, '③ 新会话 B 没有最近图：「改最近那张」不会串用 A 的图，按新画处理', JSON.stringify({ genCalls, editCalls, err: b1.evs.find((e) => e.type === 'error') }));
  ok((sb._lastImage || '') && sb._lastImage !== sa._lastImage, '③ B 的最近图与 A 互不相干', JSON.stringify({ a: sa._lastImage, b: sb._lastImage }));
  if (sb._lastImage) created.push(sb._lastImage);

  /* ══════════ ④ 功能登记 ══════════ */
  const F = await import('../src/features.mjs');
  const fA = F.getFeatures(sidA);
  ok(Array.isArray(fA.enabledTools) && fA.enabledTools.includes('generate_image'),
    '④ imageGen 默认开，enabledTools 含 generate_image', JSON.stringify((fA.enabledTools || []).filter((x) => /image/.test(x))));
  const feat = F.FEATURES.find((f) => f.id === 'imageGen');
  ok(feat && feat.name === '生图' && (feat.tools || []).includes('generate_image'), '④ FEATURES 里登记了生图功能');

  /* ══════════ ⑤ 落盘读回保留最近图 ══════════ */
  const SC = await import('../src/sessions-core.mjs');
  const loaded = SC.loadSession(sidA);
  ok(loaded && loaded._lastImage === sa._lastImage, '⑤ 重新读盘后 _lastImage 仍在（不是只在内存）', JSON.stringify({ disk: loaded?._lastImage, mem: sa._lastImage }));
} catch (e) {
  fail++;
  console.log('  [!!] 脚本异常：' + (e && e.stack ? e.stack : e));
} finally {
  for (const f of created) { try { rmSync(f, { force: true }); } catch {} }
  try { await server?.close(); } catch {}
  try { await new Promise((r) => mock.close(r)); } catch {}
  console.log(`\n生图会话/最近图记忆：${pass} 过 / ${fail} 挂`);
  process.exitCode = fail ? 1 : 0;
}

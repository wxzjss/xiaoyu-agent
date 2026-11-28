#!/usr/bin/env node
/**
 * 门禁：五个消息操作「真删到底删干净没有」
 *
 * 主人问的六件事：
 *   ① 重发 —— 真的删掉该消息，并按当前上下文重新发请求？
 *   ② 分支 —— 只带「该消息及以前」到新会话？原会话不动？
 *   ③ 删除 —— 真删？删完 AI 还记不记得？
 *   ④ 编辑 —— 原内容真的被覆盖？AI 还记不记得原文？
 *   ⑤ 回退 —— 该条之后的消息真的全删？
 *   ⑥ 中间位置重发 —— 连带删后续消息再重发？
 *
 * 【做法】不调 /api/sessions/new（那会垫 system + 开场白 + 内存热缓存），
 * 直接用一个全新 id 往盘上写一份会话文件，让服务端**第一次就是冷读**，
 * 下标完全可控、不存在缓存对不上的问题。
 *
 * 跑法：node scripts/check-msg-ops-forget.mjs
 * 隔离实例 + 临时数据目录，不碰真身。
 */
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startIsolated } from './_test-instance.mjs';

/* ── 源码守卫：三条路都必须真的清记忆 ──────────────────────────
 * 光有行为测试还不够：有人把调用删了、行为测试用的假分支刚好不经过，
 * 就会放过去。源码层面钉死「哪个路由里必须出现哪个调用」这层保险。 */
{
  const src = readFileSync(fileURLToPath(new URL('../src/server.mjs', import.meta.url)), 'utf8');
  const edit = readFileSync(fileURLToPath(new URL('../src/edit.mjs', import.meta.url)), 'utf8');
  const block = (name) => {
    const i = src.indexOf(`url.pathname === '${name}'`);
    if (i < 0) return '';
    const j = src.indexOf('url.pathname ===', i + 10);
    return src.slice(i, j > 0 ? j : src.length);
  };
  const guards = [
    ['message-delete 路由里调了 purgeMemoryForMessages', /purgeMemoryForMessages\s*\(/.test(block('/api/sessions/message-delete'))],
    ['rewind 路由里调了 purgeMemoryForMessages', /purgeMemoryForMessages\s*\(/.test(block('/api/sessions/rewind'))],
    ['edit.mjs 导出了 purgeMemoryForMessages', /export function purgeMemoryForMessages/.test(edit)],
    ['editMessage 把旧指纹登记进 _deletedKeys（防编辑后原文复活）',
      /const _oldKey = messageKey\(m\);[\s\S]{0,600}session\._deletedKeys/.test(edit)],
    ['undoEdit 也登记了当前指纹（撤销时对称）',
      /const _curKey = messageKey\(m\);[\s\S]{0,600}session\._deletedKeys/.test(edit)],
  ];
  /* 【2026-11-28 修·计分写反了】
   * 原来是 `else { gp--; }` —— 失败不但不计数，还**倒扣**。
   * 5 条全失败时打印出来是 `-5/5`，看着像"比零分还差"，实际只是
   * "通过 0 条 / 共 5 条"。判失败的 `gp !== guards.length` 没受影响，
   * 但人看日志会被这个负数绕进去（我第一次就以为算错了个数）。
   * 现在只统计通过条数。 */
  let gp = 0;
  for (const [n, c] of guards) { if (c) { gp++; console.log('  [src] ✅ ' + n); } else { console.log('  [src] ❌ ' + n); } }
  console.log('  [src] 通过 ' + gp + ' / ' + guards.length);
  if (gp !== guards.length) { console.log('\n源码守卫挂了，先修源码再跑行为测试。'); process.exit(1); }
}

const iso = await startIsolated({ appPort: 8797, browser: false });
const BASE = iso.base;
const DATA = iso.dataDir;
process.env.MINI_AGENT_DATA = DATA;

const { saveSession, loadSession } = await import(new URL('../src/sessions-core.mjs', import.meta.url).href);
const { effectiveIndexes } = await import(new URL('../src/rewind.mjs', import.meta.url).href);

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); }
};
const info = (t) => console.log('  · ' + t);

async function api(path, opt) {
  const r = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...opt });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j, t };
}

let seq = 0;
/** 造一个全新 id 的会话文件（服务端从没见过它 → 必定冷读） */
function makeSession(title, msgs) {
  const id = 'probe' + Date.now().toString(36) + (++seq);
  const now = Date.now();
  saveSession({ id, title, createdAt: now, updatedAt: now, messages: msgs, rewinds: [] });
  return id;
}
const disk = (id) => loadSession(id);
const texts = (s) => (s?.messages || []).map((m) => String(m.content ?? ''));

console.log('\n══ ① 中间位置「重发」：连带删掉后面的消息 ══');
{
  const b = Date.now();
  const id = makeSession('probe-retry', [
    { role: 'user', content: '暗号一「蓝鲸」', at: b + 1000 },
    { role: 'assistant', content: '收到蓝鲸', at: b + 2000 },
    { role: 'user', content: '暗号二「红珊瑚」', at: b + 3000 },
    { role: 'assistant', content: '收到红珊瑚', at: b + 4000 },
    { role: 'user', content: '暗号三「银月亮」', at: b + 5000 },
    { role: 'assistant', content: '收到银月亮', at: b + 6000 },
  ]);
  const s0 = disk(id);
  const at = s0.messages.findIndex((m) => String(m.content).includes('红珊瑚') && m.role === 'user');
  info('重发目标下标 = ' + at + '（' + s0.messages[at].content + '）');
  const r = await api('/api/sessions/rewind', { method: 'POST', body: JSON.stringify({ id, at }) });
  ok('rewind 成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 200));
  const c1 = texts(disk(id));
  ok('目标那条保留', c1.some((c) => c.includes('红珊瑚')), JSON.stringify(c1));
  ok('该条之后全删（银月亮没了）', !c1.some((c) => c.includes('银月亮')), JSON.stringify(c1));
  ok('removed 数目 = 3', r.j?.removed === 3, 'removed=' + r.j?.removed);
  ok('磁盘上也真删（6→3 条）', disk(id).messages.length === 3, '条数=' + disk(id).messages.length);
}

console.log('\n══ ② 分支：只带该条及以前，原会话不动 ══');
{
  const b = Date.now();
  const id = makeSession('probe-branch', [
    { role: 'user', content: '分支前第一句', at: b + 1000 },
    { role: 'assistant', content: '答第一句', at: b + 2000 },
    { role: 'user', content: '分支点在这', at: b + 3000 },
    { role: 'assistant', content: '分支点后A', at: b + 4000 },
    { role: 'user', content: '分支点后B', at: b + 5000 },
  ]);
  const s = disk(id);
  const beforeLen = s.messages.length;
  const at = s.messages.findIndex((m) => String(m.content).includes('分支点在这'));
  info('分支点下标 = ' + at);
  const r = await api('/api/sessions/branch', { method: 'POST', body: JSON.stringify({ id, at }) });
  const nid = r.j?.session?.id;
  ok('branch 成功', r.status === 200 && !!nid, r.t.slice(0, 200));
  const nc = nid ? texts(disk(nid)) : [];
  ok('新会话含分支点那条', nc.some((c) => c.includes('分支点在这')), JSON.stringify(nc));
  ok('新会话不含分支点之后的 A', !nc.some((c) => c.includes('分支点后A')), JSON.stringify(nc));
  ok('新会话不含分支点之后的 B', !nc.some((c) => c.includes('分支点后B')), JSON.stringify(nc));
  ok('新会话含分支点之前的全部',
    nc.some((c) => c.includes('分支前第一句')) && nc.some((c) => c.includes('答第一句')), JSON.stringify(nc));
  ok('原会话条数一个没少', disk(id).messages.length === beforeLen,
    '之前=' + beforeLen + ' 现在=' + disk(id).messages.length);
}

console.log('\n══ ③ 删除单条：真删 + AI 还记不记得 ══');
{
  const b = Date.now();
  const id = makeSession('probe-delete', [
    { role: 'user', content: '我的密码是 9683', at: b + 1000 },
    { role: 'assistant', content: '记下了', at: b + 2000 },
    { role: 'user', content: '今天天气不错', at: b + 3000 },
    { role: 'assistant', content: '确实不错', at: b + 4000 },
  ]);
  const at = disk(id).messages.findIndex((m) => String(m.content).includes('9683'));
  info('要删的下标 = ' + at);
  const r = await api('/api/sessions/message-delete', { method: 'POST', body: JSON.stringify({ id, at }) });
  ok('delete 成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 200));
  const c2 = texts(disk(id));
  ok('磁盘上真删（9683 没了）', !c2.some((c) => c.includes('9683')), JSON.stringify(c2));
  ok('其他消息保留', c2.some((c) => c.includes('天气')), JSON.stringify(c2));

  // 连存几轮也不许复活
  saveSession(loadSession(id));
  ok('再存一轮不复活', !texts(disk(id)).some((c) => c.includes('9683')), JSON.stringify(texts(disk(id))));

  // 记忆本子
  const mem = await api('/api/sessions/memory?id=' + id);
  const mt = String(mem.j?.text ?? '');
  ok('【关键】记忆本子里不含被删内容', !mt.includes('9683'), JSON.stringify(mt.slice(0, 400)));
}

console.log('\n══ ④ 编辑：原内容被覆盖 + AI 还记不记得原文 ══');
{
  const b = Date.now();
  const id = makeSession('probe-edit', [
    { role: 'user', content: '我最喜欢鲜红色', at: b + 1000 },
    { role: 'assistant', content: '好的鲜红色', at: b + 2000 },
  ]);
  const at = disk(id).messages.findIndex((m) => String(m.content).includes('鲜红色'));
  info('要改的下标 = ' + at);
  const r = await api('/api/sessions/edit', { method: 'POST', body: JSON.stringify({ id, at, text: '我最喜欢墨绿色' }) });
  ok('edit 成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 300));
  const c4 = texts(disk(id));
  ok('内容已变成编辑后', c4.some((c) => c.includes('墨绿色')), JSON.stringify(c4));
  /* 只断「user 那条的原文没了」。assistant 回过的「好的鲜红色」是**她的历史发言**，
   * 编辑主人的那句不该连带改她的回答 —— 那是另一条消息，保留才对。 */
  const userMsgs = (disk(id).messages || []).filter((m) => m.role === 'user').map((m) => String(m.content));
  ok('user 消息里不再含原文（鲜红色）', !userMsgs.some((c) => c.includes('鲜红色')), JSON.stringify(userMsgs));
  ok('没有多出「原文复活」的重复条目（总条数还是 2）',
    disk(id).messages.length === 2, '条数=' + disk(id).messages.length);
  const mem = await api('/api/sessions/memory?id=' + id);
  const mt = String(mem.j?.text ?? '');
  ok('【关键】记忆本子里不含原文', !mt.includes('鲜红色'), JSON.stringify(mt.slice(0, 400)));
}

console.log('\n══ ⑤ 回退：删该条之后所有 ══');
{
  const b = Date.now();
  const id = makeSession('probe-rewind', [
    { role: 'user', content: '起点', at: b + 1000 },
    { role: 'assistant', content: '答起点', at: b + 2000 },
    { role: 'user', content: '回退目标', at: b + 3000 },
    { role: 'assistant', content: '目标之后1', at: b + 4000 },
    { role: 'user', content: '目标之后2', at: b + 5000 },
  ]);
  const at = disk(id).messages.findIndex((m) => m.content === '回退目标');
  info('回退目标下标 = ' + at);
  const r = await api('/api/sessions/rewind', { method: 'POST', body: JSON.stringify({ id, at }) });
  ok('rewind 成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 200));
  const c5 = texts(disk(id));
  ok('回退点保留', c5.includes('回退目标'), JSON.stringify(c5));
  ok('之后的全删', !c5.some((c) => c.includes('目标之后')), JSON.stringify(c5));
  ok('之前的保留', c5.includes('起点') && c5.includes('答起点'), JSON.stringify(c5));
  ok('removed = 2', r.j?.removed === 2, 'removed=' + r.j?.removed);
}

console.log('\n══ ⑥ 回退之后接着聊：新消息不该被连带砍 ══');
{
  const id = makeSession('probe-after', [
    { role: 'user', content: '一', at: 1000 },
    { role: 'assistant', content: '答一', at: 2000 },
    { role: 'user', content: '二', at: 3000 },
    { role: 'assistant', content: '答二', at: 4000 },
  ]);
  await api('/api/sessions/rewind', { method: 'POST', body: JSON.stringify({ id, at: 2 }) });
  const s = disk(id);
  s.messages.push({ role: 'user', content: '回退后新说的', at: 9000 });
  s.messages.push({ role: 'assistant', content: '回退后新答的', at: 9100 });
  saveSession(s);
  const c = texts(disk(id));
  ok('回退后追加的新消息在盘上', c.includes('回退后新说的'), JSON.stringify(c));
  const d = disk(id);
  const eff = effectiveIndexes(d.messages, d.rewinds || []);
  const effTexts = eff.keep.map((i) => String(d.messages[i].content ?? ''));
  ok('【关键】回退后新消息不会被回退点连带砍掉',
    effTexts.includes('回退后新说的'), 'keep=' + JSON.stringify(effTexts));
}

console.log('\n══ ⑦ 真·遗忘：本子里有摘要时，删消息还记不记得 ══');
{
  const { appendDigest } = await import(new URL('../src/session-memory.mjs', import.meta.url).href);
  const b = Date.now();
  const id = makeSession('probe-forget', [
    { role: 'user', content: '我的密码是 9683', at: b + 1000 },
    { role: 'assistant', content: '记下了', at: b + 2000 },
    { role: 'user', content: '今天天气不错', at: b + 3000 },
    { role: 'assistant', content: '确实不错', at: b + 4000 },
  ]);
  appendDigest(id, '主人说他的密码是 9683，要记住');
  appendDigest(id, '主人问今天天气，天气不错');
  const before = String((await api('/api/sessions/memory?id=' + id)).j?.text ?? '');
  ok('前置条件：本子里确实记了 9683', before.includes('9683'), JSON.stringify(before.slice(0, 300)));

  const at = disk(id).messages.findIndex((m) => String(m.content).includes('9683'));
  const r = await api('/api/sessions/message-delete', { method: 'POST', body: JSON.stringify({ id, at }) });
  ok('删除接口成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 200));
  ok('消息本身删掉了', !texts(disk(id)).some((c) => c.includes('9683')), JSON.stringify(texts(disk(id))));

  const after = String((await api('/api/sessions/memory?id=' + id)).j?.text ?? '');
  ok('【真·遗忘】删消息后本子里不该再有 9683',
    !after.includes('9683'),
    '本子还留着 → ' + JSON.stringify(after.slice(0, 400)));
}

console.log('\n══ ⑧ 真·遗忘：本子里有摘要时，编辑后还记不记得原文 ══');
{
  const { appendDigest } = await import(new URL('../src/session-memory.mjs', import.meta.url).href);
  const b = Date.now();
  const id = makeSession('probe-forget2', [
    { role: 'user', content: '我最喜欢鲜红色', at: b + 1000 },
    { role: 'assistant', content: '好的', at: b + 2000 },
  ]);
  appendDigest(id, '主人说他最喜欢鲜红色');
  const before = String((await api('/api/sessions/memory?id=' + id)).j?.text ?? '');
  ok('前置条件：本子里记了鲜红色', before.includes('鲜红色'), JSON.stringify(before.slice(0, 300)));

  const at = disk(id).messages.findIndex((m) => String(m.content).includes('鲜红色'));
  const r = await api('/api/sessions/edit', { method: 'POST', body: JSON.stringify({ id, at, text: '我最喜欢墨绿色' }) });
  ok('编辑接口成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 300));

  const after = String((await api('/api/sessions/memory?id=' + id)).j?.text ?? '');
  info('编辑后本子：' + JSON.stringify(after.slice(0, 400)));
  ok('【真·遗忘】编辑后本子里不该再有原文「鲜红色」',
    !after.includes('鲜红色'),
    '本子还留着原文 → ' + JSON.stringify(after.slice(0, 400)));
  ok('本子里应该已经换成「墨绿色」', after.includes('墨绿色'), JSON.stringify(after.slice(0, 400)));
}

console.log('\n══ ⑨ 真·遗忘：回退掉的消息，本子里也不该留 ══');
{
  const { appendDigest } = await import(new URL('../src/session-memory.mjs', import.meta.url).href);
  const b = Date.now();
  const id = makeSession('probe-forget3', [
    { role: 'user', content: '第一句', at: b + 1000 },
    { role: 'assistant', content: '答第一句', at: b + 2000 },
    { role: 'user', content: '我的生日是 7 月 19 日', at: b + 3000 },
    { role: 'assistant', content: '记住了生日', at: b + 4000 },
  ]);
  appendDigest(id, '主人说他的生日是 7 月 19 日');
  ok('前置条件：本子里记了生日',
    String((await api('/api/sessions/memory?id=' + id)).j?.text ?? '').includes('7 月 19 日'));

  /* 【回退语义】该条本身保留、只砍它之后的。所以要「生日那条被砍」，
   * 必须回退到它**之前**那一句，而不是回退到生日自己。 */
  const at = disk(id).messages.findIndex((m) => m.role === 'user' && String(m.content) === '第一句');
  info('回退到下标 = ' + at + '（第一句），被砍的是生日那条');
  const r = await api('/api/sessions/rewind', { method: 'POST', body: JSON.stringify({ id, at }) });
  ok('回退接口成功', r.status === 200 && r.j?.ok === true, r.t.slice(0, 200));
  ok('生日那条消息确实被砍了', !texts(disk(id)).some((c) => c.includes('7 月 19 日')), JSON.stringify(texts(disk(id))));
  const mt = String((await api('/api/sessions/memory?id=' + id)).j?.text ?? '');
  ok('【真·遗忘】回退后本子里不该再有生日',
    !mt.includes('7 月 19 日'), JSON.stringify(mt.slice(0, 400)));
}

console.log('\n══ ⑩ 终极判据：真正发给模型的 payload 里有没有残留 ══');
{
  /** 按 agent.mjs 实际发请求的形状拼一份「系统 + 上下文 + 有效历史」 */
  async function realPayload(id) {
    const { contextMessage } = await import(new URL('../src/agent.mjs', import.meta.url).href);
    const s = loadSession(id) || {};
    const eff = effectiveIndexes(s.messages || [], s.rewinds || []);
    const sys = (s.messages || [])[0] && s.messages[0].role === 'system' ? String(s.messages[0].content ?? '') : '';
    let ctx = '';
    try { ctx = String(contextMessage(id) || ''); } catch (e) { ctx = '__CTX_FAIL__:' + e.message; }
    const hist = eff.keep.map((i) => String(s.messages[i].content ?? '')).join('\n');
    return { sys, ctx, hist, all: sys + '\n' + ctx + '\n' + hist };
  }

  const { appendDigest } = await import(new URL('../src/session-memory.mjs', import.meta.url).href);
  const b = Date.now();
  const id = makeSession('probe-payload', [
    { role: 'user', content: '我的保险箱密码是 4421', at: b + 1000 },
    { role: 'assistant', content: '记下了箱码', at: b + 2000 },
    { role: 'user', content: '另一件事：明天要买牛奶', at: b + 3000 },
  ]);
  appendDigest(id, '主人说他保险箱密码是 4421');
  appendDigest(id, '主人明天要买牛奶');

  const pre = await realPayload(id);
  ok('前置：payload 里本来就有 4421', pre.all.includes('4421'),
    'ctx 长度=' + pre.ctx.length + ' hist=' + JSON.stringify(pre.hist.slice(0, 120)));
  ok('前置：payload 里本来就有牛奶', pre.all.includes('牛奶'));

  // 删掉密码那条
  const at = disk(id).messages.findIndex((m) => String(m.content).includes('4421'));
  await api('/api/sessions/message-delete', { method: 'POST', body: JSON.stringify({ id, at }) });

  const post = await realPayload(id);
  ok('删完后 payload 历史里没有 4421', !post.hist.includes('4421'), JSON.stringify(post.hist));
  ok('【终极】删完后 payload（含记忆本子）里一个字都没有 4421',
    !post.all.includes('4421'),
    '还留在 → ' + JSON.stringify(post.all.split('\n').filter((l) => l.includes('4421'))));
  ok('别的记忆没被误删（牛奶还在）', post.all.includes('牛奶'));
}

console.log('\n══ 汇总 ══');
console.log('  ' + pass + '/' + (pass + fail) + ' 通过');
try { iso.stop(); } catch {}
process.exit(fail ? 1 : 0);
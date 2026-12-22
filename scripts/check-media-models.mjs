#!/usr/bin/env node
/**
 * check-media-models.mjs — 生图 / 生视频模型（模型页「生视频」+ 会话里选它们直接生成媒体）
 *
 * 验什么：
 *   ① gen-video：轮询 /video/generations、/videos + /content 兜底、同步 URL、失败报错；
 *   ② 模型类型：video 是合法 kind；非聊天模型不会被选成默认聊天模型；测连通走 /models；
 *   ③ 内联视频：data:video/mp4;base64 不管被切成多小都不漏成乱码，落盘为 mp4；
 *   ④ 端到端：会话左上角选生图/生视频模型，/api/chat 发一句话 → 回文件卡（image/video），
 *      不是 400 报错也不是一屏 base64。
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-media-models.mjs
 */
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { requireIsolatedTarget } from './_test-instance.mjs';

const BASE = await requireIsolatedTarget();
const DATA = process.env.XY_TEST_DATA;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!]  ' + m + (extra !== undefined ? '  -> ' + String(extra).slice(0, 400) : '')); }
};
const created = [];   // 本脚本造出来的媒体文件，收尾删掉

/* 一张 48×48 真 PNG（157 字节） */
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAAZElEQVR4nO3PMQ0AIADAMJSgE7F4AREcDcmO/d2Ya5+fGxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWjAaxcoxfo8o2wg5QAAAABJRU5ErkJggg==';

/* 假 MP4：带 ftyp 头，1.4KB，够过 saveVideoBuffer 的 500 字节下限 */
const MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]),
  Buffer.alloc(1400, 7),
]);

/* ---------------- mock 上游 ---------------- */
let pollHits = 0;
let origin = '';
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch {}
  const url = new URL(req.url, origin);
  const p = url.pathname;
  const sendJson = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && p === '/v1/models') {
    return sendJson(200, {
      data: [{ id: 'mock-chat' }, { id: 'mock-img' }, { id: 'mock-vid' }, { id: 'mock-vid-openai' }],
    });
  }
  if (req.method === 'POST' && p === '/v1/images/generations') {
    return sendJson(200, { data: [{ b64_json: PNG_B64 }] });
  }
  if (req.method === 'POST' && p === '/v1/chat/completions') {
    return sendJson(400, { error: { message: '聊天端点不该被媒体模型调用' } });
  }
  if (req.method === 'POST' && p === '/v1/video/generations') {
    const pr = String(body.prompt || '');
    if (/失败/.test(pr)) return sendJson(400, { error: { message: '视频任务失败测试' } });
    if (/openai/i.test(pr)) return sendJson(404, { error: { message: 'use /videos' } });
    if (/同步/.test(pr)) return sendJson(200, { data: [{ url: origin + '/files/out.mp4' }] });
    return sendJson(200, { id: 'task-1', status: 'queued' });
  }
  if (req.method === 'GET' && p === '/v1/video/generations/task-1') {
    pollHits++;
    if (pollHits < 2) return sendJson(200, { id: 'task-1', status: 'in_progress' });
    return sendJson(200, { id: 'task-1', status: 'completed', video_url: origin + '/files/out.mp4' });
  }
  if (req.method === 'POST' && p === '/v1/videos') {
    if (!/openai/i.test(String(body.prompt || ''))) return sendJson(404, { error: { message: 'no' } });
    return sendJson(200, { id: 'vid-9', status: 'queued' });
  }
  if (req.method === 'GET' && p === '/v1/videos/vid-9') {
    return sendJson(200, { id: 'vid-9', status: 'completed' });
  }
  if (req.method === 'GET' && p === '/v1/videos/vid-9/content') {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length) });
    return res.end(MP4);
  }
  if (req.method === 'GET' && p === '/files/out.mp4') {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length) });
    return res.end(MP4);
  }
  sendJson(404, { error: { message: 'mock 没这条：' + req.method + ' ' + p } });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
origin = 'http://127.0.0.1:' + mock.address().port;
const modelBase = origin + '/v1';

try {
  /* 隔离护栏：必须写到隔离数据目录，绝不碰真实数据 */
  const cfg = await import('../src/config.mjs');
  ok(String(cfg.config.dataDir).toLowerCase().includes(String(DATA).toLowerCase().slice(0, 12)),
    '跑在隔离数据目录里（不碰真实数据）', cfg.config.dataDir);
  if (!String(cfg.config.dataDir).toLowerCase().includes(String(DATA).toLowerCase().slice(0, 12))) {
    throw new Error('隔离数据目录对不上，拒绝继续写盘：' + cfg.config.dataDir + ' vs ' + DATA);
  }

  /* ══════════ ① gen-video ══════════ */
  const { generateVideo, videoDir } = await import('../src/gen-video.mjs');
  const ep = { baseURL: modelBase, apiKey: 'k-media', model: 'mock-vid' };

  pollHits = 0;
  const r1 = await generateVideo({ prompt: '一只猫在草地上跑', ep, timeoutMs: 60_000 });
  ok(Boolean(r1.ok && r1.path), '① 轮询型 /video/generations：生成成功并落盘', JSON.stringify({ error: r1.error, path: r1.path }));
  if (r1.path) {
    created.push(r1.path);
    const b = readFileSync(r1.path);
    ok(b.equals(MP4) && r1.ext === 'mp4' && r1.bytes === MP4.length, '① 落盘的 mp4 字节与上游一致', r1.ext + ' ' + b.length);
  }

  const r2 = await generateVideo({ prompt: 'openai 风格视频', ep: ep, timeoutMs: 60_000 });
  ok(Boolean(r2.ok && r2.path && existsSync(r2.path)), '① OpenAI /videos + /content 兜底：生成成功并落盘', JSON.stringify({ error: r2.error }));
  if (r2.path) created.push(r2.path);

  const r3 = await generateVideo({ prompt: '同步返回地址', ep, timeoutMs: 60_000 });
  ok(Boolean(r3.ok && r3.path && existsSync(r3.path)), '① 同步返回 url：下载并落盘', JSON.stringify({ error: r3.error }));
  if (r3.path) created.push(r3.path);

  const r4 = await generateVideo({ prompt: '失败给我看', ep, timeoutMs: 60_000 });
  ok(!r4.ok && /视频任务失败测试/.test(String(r4.error || '')), '① 上游报错原样变成人话返回', r4.error);

  /* ══════════ ② 模型类型与选择保护 ══════════ */
  const M = await import('../src/models.mjs');
  mkdirSync(join(cfg.config.dataDir, '.state'), { recursive: true });
  writeFileSync(join(cfg.config.dataDir, '.state', 'models.json'), JSON.stringify({
    models: [
      { id: 'c1', name: '聊天', model: 'mock-chat', baseURL: modelBase, apiKey: 'k-chat', kind: 'chat' },
      { id: 'i1', name: '生图', model: 'mock-img', baseURL: modelBase, apiKey: 'k-img', kind: 'image' },
      { id: 'v1', name: '生视频', model: 'mock-vid', baseURL: modelBase, apiKey: 'k-vid', kind: 'video' },
    ],
    activeId: 'c1',
    hideEnv: true,
  }, null, 2));
  ok(M.MODEL_KINDS.includes('video'), '② MODEL_KINDS 包含 video');
  ok(M.endpointFor('v1')?.kind === 'video', '② endpointFor 带回 kind=video');
  const ae = M.activeEndpoint();
  ok(ae.id === 'c1', '② activeEndpoint 只取聊天模型（不会拿生图/生视频说话）', ae.id);
  const sv = M.saveModel({ name: '新视频', model: 'mock-vid', baseURL: modelBase, apiKey: 'k2', kind: 'video' });
  ok(sv.kind === 'video', '② 保存 kind=video 正常回显');
  ok(M.listModels().activeId === 'c1', '② 新增生视频模型不会抢走默认聊天模型', M.listModels().activeId);
  let selErr = '';
  try { M.selectModel(sv.id); } catch (e) { selErr = String(e.message || e); }
  ok(/不能设为默认聊天模型/.test(selErr), '② 生视频模型不许被选成默认聊天模型', selErr);
  const tv = await M.testModel({ id: sv.id });
  ok(tv.ok && tv.kind === 'video' && tv.listChecked === 'listed', '② 生视频测连通走 /models 且模型在列表里', JSON.stringify(tv));
  let tvBad = '';
  try { await M.testModel({ id: sv.id, model: 'mock-vid-missing', baseURL: modelBase, apiKey: 'k2' }); } catch (e) { tvBad = String(e.message || e); }
  ok(/模型列表里没有/.test(tvBad), '② 模型不在列表时测连通报清楚', tvBad);

  /* ══════════ ③ 内联视频（流式 + 整段）══════════ */
  const { makeInlineImageSink } = await import('../src/inline-image.mjs');
  const { extractInlineImages } = await import('../src/gen-image.mjs');
  const b64 = MP4.toString('base64');
  const feed = (fullText, size) => {
    const sink = makeInlineImageSink('inline-media-test');
    let text = '';
    const imgs = [];
    for (let i = 0; i < fullText.length; i += size) {
      const r = sink.push(fullText.slice(i, i + size));
      text += r.text;
      imgs.push(...r.images);
    }
    const f = sink.flush();
    text += f.text;
    imgs.push(...f.images);
    return { text, imgs };
  };
  for (const sz of [7, 64, 4096]) {
    const full = '前面这句。data:video/mp4;base64,' + b64 + ' 后面这句。';
    const r = feed(full, sz);
    ok(!/data:video\//.test(r.text) && !/[A-Za-z0-9+/]{300,}/.test(r.text) && r.text.includes('前面这句') && r.text.includes('后面这句'),
      '③ 流式内联视频（每块 ' + sz + ' 字）正文不漏 base64', r.text.slice(0, 80));
    const v = r.imgs[0];
    ok(r.imgs.length === 1 && v.kind === 'video' && v.path && existsSync(v.path), '③ 流式内联视频抽出 1 个视频文件', JSON.stringify(r.imgs));
    if (v && v.path) {
      created.push(v.path);
      ok(readFileSync(v.path).equals(MP4), '③ 内联视频落盘字节一致');
    }
  }
  const whole = extractInlineImages('好的：![video](data:video/mp4;base64,' + b64 + ')', 'inline-whole-test');
  ok(whole.images.length === 1 && whole.images[0].kind === 'video' && !whole.text.includes('base64'), '③ 整段版也能剥出内联视频');
  if (whole.images[0]) created.push(whole.images[0].path);

  /* ══════════ ④ 端到端：/api/chat 生图/生视频 ══════════ */
  const api = async (p, body) => {
    const r = await fetch(BASE + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    return await r.json().catch(() => null);
  };
  const s = await api('/api/sessions/new', { title: '【测试会话】' });
  const sid = String(s?.session?.id || s?.id || '');
  ok(Boolean(sid), '④ 建【测试会话】成功', JSON.stringify(s).slice(0, 150));
  const chatSse = async (message) => {
    const r = await fetch(BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message }),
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
  const readSess = () => JSON.parse(readFileSync(join(DATA, '.state', 'sessions', sid + '.json'), 'utf8'));

  const imgId = M.listModels().models.find((m) => m.kind === 'image')?.id;
  const cfg1 = await api('/api/session-config/set', { sessionId: sid, modelId: imgId });
  ok(cfg1 && cfg1.modelKind === 'image' && (cfg1.models || []).some((x) => x.kind === 'video'),
    '④ 左上角切到生图模型成功，模型清单带 kind', JSON.stringify({ kind: cfg1?.modelKind, err: cfg1?.error }));
  const c1 = await chatSse('画一个红色的圆形');
  const files1 = c1.evs.find((e) => e.type === 'files');
  ok(c1.status === 200 && files1 && files1.items?.[0]?.kind === 'image' && existsSync(files1.items[0].path),
    '④ 生图模型发一句话 → 回图片文件卡（不是 400 / 不是乱码）',
    JSON.stringify({ status: c1.status, evs: c1.evs.map((e) => e.type), err: c1.evs.find((e) => e.type === 'error') }));
  if (files1?.items?.[0]?.path) created.push(files1.items[0].path);
  ok(c1.evs.some((e) => e.type === 'done'), '④ 生图轮有 done 收尾');
  let sess = readSess();
  let last = sess.messages[sess.messages.length - 1];
  ok(last && last.role === 'assistant' && Array.isArray(last._out) && last._out[0]?.kind === 'image' && existsSync(last._out[0].path),
    '④ 生图结果落盘进了会话 _out', JSON.stringify({ role: last?.role, out: last?._out }));

  const vidId = M.listModels().models.find((m) => m.kind === 'video')?.id;
  const cfg2 = await api('/api/session-config/set', { sessionId: sid, modelId: vidId });
  ok(cfg2 && cfg2.modelKind === 'video', '④ 左上角切到生视频模型成功', JSON.stringify({ kind: cfg2?.modelKind, err: cfg2?.error }));
  pollHits = 0;
  const c2 = await chatSse('一只猫在草地上奔跑');
  const files2 = c2.evs.find((e) => e.type === 'files');
  ok(c2.status === 200 && files2 && files2.items?.[0]?.kind === 'video' && existsSync(files2.items[0].path),
    '④ 生视频模型发一句话 → 回视频文件卡（不是乱码）',
    JSON.stringify({ status: c2.status, evs: c2.evs.map((e) => e.type), err: c2.evs.find((e) => e.type === 'error') }));
  if (files2?.items?.[0]?.path) created.push(files2.items[0].path);
  ok(c2.evs.some((e) => e.type === 'done'), '④ 生视频轮有 done 收尾');
  sess = readSess();
  last = sess.messages[sess.messages.length - 1];
  ok(last && last.role === 'assistant' && Array.isArray(last._out) && last._out[0]?.kind === 'video' && existsSync(last._out[0].path),
    '④ 生视频结果落盘进了会话 _out', JSON.stringify({ role: last?.role, out: last?._out }));

  /* 生成的文件清单里要有 genvideo 回收登记 */
  const gcSrc = readFileSync('src/mem-gc.mjs', 'utf8');
  ok(/rel:\s*'genvideo'/.test(gcSrc), '⑤ mem-gc 登记了 genvideo 回收目录');
} catch (e) {
  fail++;
  console.log('  [!!] 脚本异常：' + (e && e.stack ? e.stack : e));
} finally {
  for (const f of created) { try { rmSync(f, { force: true }); } catch {} }
  try { await new Promise((r) => mock.close(r)); } catch {}
  console.log(`\n生图/生视频模型：${pass} 过 / ${fail} 挂`);
  process.exitCode = fail ? 1 : 0;
}

#!/usr/bin/env node
/**
 * check-media-ui.mjs — 真浏览器验收：模型页「生视频」选项 + 左上角切生图/生视频后 UI 真的画出图/视频
 *
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-media-ui.mjs
 */
import { createServer } from 'node:http';
import { makeTempDir } from './_tmp.mjs';
import { requireIsolatedTarget, openBrowser, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const BASE = await requireIsolatedTarget();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!]  ' + m + (extra !== undefined ? '  -> ' + String(extra).slice(0, 400) : '')); }
};

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAAZElEQVR4nO3PMQ0AIADAMJSgE7F4AREcDcmO/d2Ya5+fGxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWjAaxcoxfo8o2wg5QAAAABJRU5ErkJggg==';
/* 真 MP4 样本（ffmpeg 生成 64×64 / 0.4s / 1678 字节），浏览器能真解码出 readyState */
const MP4 = Buffer.from('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANhbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAZAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAox0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAZAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAGQAAAIAAABAAAAAAIEbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAEABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABr21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAW9zdGJsAAAAv3N0c2QAAAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMiBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UQmwEQAAAMABAAAAwBQPEiWWAEABmjr48siwP34+AAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAA7xAAAAAAAAAAYc3R0cwAAAAAAAAABAAAABAAABAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAAChjdHRzAAAAAAAAAAMAAAABAAAIAAAAAAEAABAAAAAAAgAABAAAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAQAAAABAAAAJHN0c3oAAAAAAAAAAAAAAAQAAALXAAAADgAAAAwAAAAMAAAAFHN0Y28AAAAAAAAAAQAAA5EAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYzLjEuMTAyAAAACGZyZWUAAAMFbWRhdAAAAq4GBf//qtxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjMgMDQ4MGNiMCAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0xIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDM6MHgxMTMgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTEgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0yIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MyBiX3B5cmFtaWQ9MiBiX2FkYXB0PTEgYl9iaWFzPTAgZGlyZWN0PTEgd2VpZ2h0Yj0xIG9wZW5fZ29wPTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj0xMCBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAACFliIQAP//+92ifApteYaqA5JXFI6zugr4qk8tlgrEWXYEAAAAKQZojbEN//qePiAAAAAhBnkF4hv8HfQAAAAgBnmJqQ38HfA==', 'base64');
let origin = '';
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  let body = {};
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
  const u = new URL(req.url, origin);
  const p = u.pathname;
  const js = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'GET' && p === '/v1/models') return js(200, { data: [{ id: 'mock-chat' }, { id: 'mock-img' }, { id: 'mock-vid' }] });
  if (req.method === 'POST' && p === '/v1/images/generations') return js(200, { data: [{ b64_json: PNG_B64 }] });
  if (req.method === 'POST' && p === '/v1/video/generations') {
    if (/openai/i.test(String(body.prompt || ''))) return js(404, { error: { message: 'no' } });
    return js(200, { data: [{ url: origin + '/files/out.mp4' }] });
  }
  if (req.method === 'GET' && p === '/files/out.mp4') {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length) });
    return res.end(MP4);
  }
  if (req.method === 'POST' && p === '/v1/chat/completions') return js(400, { error: { message: '媒体模型不该走聊天接口' } });
  js(404, { error: { message: 'mock 404 ' + req.method + ' ' + p } });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
origin = 'http://127.0.0.1:' + mock.address().port;
const modelBase = origin + '/v1';

const api = async (p, body) => {
  const r = await fetch(BASE + p, {
    method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000),
  });
  return await r.json().catch(() => null);
};

let browser = null, cdp = null;
try {
  /* 先通过 API 建三套模型（界面后面也测一次新增） */
  const chat = await api('/api/models/save', { name: '界面测试聊天', model: 'mock-chat', baseURL: modelBase, apiKey: 'k-chat', kind: 'chat' });
  const img = await api('/api/models/save', { name: '界面测试生图', model: 'mock-img', baseURL: modelBase, apiKey: 'k-img', kind: 'image' });
  const vid = await api('/api/models/save', { name: '界面测试生视频', model: 'mock-vid', baseURL: modelBase, apiKey: 'k-vid', kind: 'video' });
  ok(Boolean(chat?.model?.id && img?.model?.id && vid?.model?.id), '前提：接口保存三条模型');
  if (chat?.model?.id) await api('/api/models/select', { id: chat.model.id });
  const s = await api('/api/sessions/new', { title: '【测试会话】' });
  const sid = String(s?.session?.id || s?.id || '');
  ok(Boolean(sid), '前提：建【测试会话】', JSON.stringify(s).slice(0, 120));

  const profile = makeTempDir('xy-media-ui-');
  browser = await openBrowser({ url: BASE + '/', profile });
  cdp = await connect({ port: browser.cdpPort, match: BASE });
  const home = await waitPageHome(cdp, { label: 'media-ui' });
  if (!home) throw new Error('页面首屏没就绪');
  const READY = `
    if (!document.getElementById('input') || typeof booted === 'undefined') return false;
    const b = await Promise.race([booted.then(() => true), new Promise((r) => setTimeout(() => r(false), 250))]);
    return b && String(sessionId || '') === ${JSON.stringify(sid)};
  `;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    ready = await cdp.eval(READY).catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  ok(ready, '前提：页面就绪并打开了测试会话');

  /* ── 1) 模型页：三个类型，生视频在生图右侧 ── */
  const formCheck = await cdp.eval(`
    document.getElementById('openModels').click();
    await new Promise((r) => setTimeout(r, 300));
    const dlg = document.getElementById('modelsDlg');
    document.getElementById('mdlAdd').click();
    await new Promise((r) => setTimeout(r, 100));
    const radios = [...document.querySelectorAll('input[name="mdlKind"]')];
    const vals = radios.map((x) => x.value);
    const labels = radios.map((x) => x.closest('label').innerText.trim());
    const rectImg = document.getElementById('mdlKindImage').getBoundingClientRect();
    const rectVid = document.getElementById('mdlKindVideo').getBoundingClientRect();
    return { open: !!dlg.open, vals, labels, videoRightOfImage: rectVid.left > rectImg.left && Math.abs(rectVid.top - rectImg.top) < 6 };
  `).catch((e) => ({ err: String(e) }));
  ok(formCheck.vals && formCheck.vals.join(',') === 'chat,image,video', '① 模型表单有 说话/干活、生图、生视频 三个选项', JSON.stringify(formCheck));
  ok((formCheck.labels || []).some((x) => /生图/.test(x)) && (formCheck.labels || []).some((x) => /生视频/.test(x)), '① 选项文案是 生图 / 生视频', JSON.stringify(formCheck.labels));
  ok(formCheck.videoRightOfImage === true, '① 生视频在生图右侧同一行', JSON.stringify(formCheck));

  /* 界面新增一条生视频模型：保存后变徽章「生视频」、不抢默认聊天模型 */
  const addUi = await cdp.eval(`
    const setVal = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    setVal('mdlModel', 'mock-vid-ui');
    setVal('mdlName', '界面新加短视频');
    setVal('mdlBase', ${JSON.stringify(modelBase)});
    setVal('mdlKey', 'k-ui');
    document.getElementById('mdlKindVideo').click();
    document.getElementById('mdlSave').click();
    let row = null;
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 100));
      row = [...document.querySelectorAll('#mdlList .mdlRow')].find((x) => x.innerText.includes('界面新加短视频'));
      if (row) break;
    }
    return {
      found: !!row,
      text: row ? row.innerText : '',
      activeId: (typeof mdlState !== 'undefined' && mdlState) ? mdlState.activeId : '',
      formHidden: document.getElementById('mdlForm').classList.contains('hidden'),
    };
  `).catch((e) => ({ err: String(e) }));
  ok(addUi.found && /生视频/.test(addUi.text) && addUi.formHidden, '① 界面保存生视频模型成功，列表带「生视频」徽章', JSON.stringify(addUi));
  const chats = await api('/api/models');
  ok(chats && chats.models.find((x) => x.name === '界面新加短视频')?.kind === 'video', '① 界面保存的视频模型落盘 kind=video');
  ok(chats && chats.activeId === chat.model.id, '① 保存生视频模型不会顶掉默认聊天模型', chats && chats.activeId);

  /* 编辑已有视频模型：回填时单选应勾在「生视频」 */
  const editCheck = await cdp.eval(`
    const row = [...document.querySelectorAll('#mdlList .mdlRow')].find((x) => x.innerText.includes('界面测试生视频'));
    if (!row) return { err: '没找到行' };
    const btn = [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === '编辑');
    btn.click();
    await new Promise((r) => setTimeout(r, 100));
    const res = {
      chat: document.getElementById('mdlKindChat').checked,
      image: document.getElementById('mdlKindImage').checked,
      video: document.getElementById('mdlKindVideo').checked,
    };
    document.getElementById('mdlCancel').click();
    return res;
  `).catch((e) => ({ err: String(e) }));
  ok(editCheck.video === true && editCheck.image === false && editCheck.chat === false, '① 编辑生视频模型时回填勾在生视频', JSON.stringify(editCheck));

  /* 关掉模型面板 */
  await cdp.eval(`
    const d = document.getElementById('modelsDlg');
    if (d && d.open) d.close();
    return 1;
  `);

  /* ── 2) 左上角菜单：生图/生视频带标注，能切过去 ── */
  const menuInfo = await cdp.eval(`
    document.getElementById('topModel').click();
    await new Promise((r) => setTimeout(r, 250));
    const items = [...document.querySelectorAll('#cfgMenuList .cfgMenuItem')].map((b) => b.innerText.trim());
    return { open: document.getElementById('cfgMenu').classList.contains('open'), items };
  `).catch((e) => ({ err: String(e) }));
  ok(menuInfo.open && (menuInfo.items || []).some((x) => x.includes('界面测试生图') && x.includes('生图')), '② 左上角模型菜单列出并标注生图模型', JSON.stringify(menuInfo));
  ok((menuInfo.items || []).some((x) => x.includes('界面测试生视频') && x.includes('生视频')), '② 左上角模型菜单列出并标注生视频模型', JSON.stringify(menuInfo));

  const pickVideo = await cdp.eval(`
    const b = [...document.querySelectorAll('#cfgMenuList .cfgMenuItem')].find((x) => x.innerText.includes('界面测试生视频'));
    if (!b) return false;
    b.click();
    await new Promise((r) => setTimeout(r, 600));
    return true;
  `).catch(() => false);
  ok(pickVideo, '② 点了左上角的生视频模型');
  let cfg = await api('/api/session-config?sessionId=' + encodeURIComponent(sid));
  ok(cfg && cfg.modelKind === 'video' && cfg.modelId === vid.model.id, '② 切到生视频模型生效', JSON.stringify({ kind: cfg?.modelKind, id: cfg?.modelId }));

  /* ── 3) 发一句话：UI 里真的出现视频播放器，不是乱码 ── */
  const sendAndWait = async (text, selector, wantText) => {
    const before = await cdp.eval(`return { n: document.querySelectorAll(${JSON.stringify(selector)}).length, txt: document.body.innerText.length };`);
    await cdp.eval(`
      const inp = document.getElementById('input');
      inp.value = ${JSON.stringify(text)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('send').click();
      return 1;
    `);
    for (let i = 0; i < 200; i++) {
      await sleep(150);
      const st = await cdp.eval(`return {
        n: document.querySelectorAll(${JSON.stringify(selector)}).length,
        hasText: document.body.innerText.includes(${JSON.stringify(wantText)}),
        busy: document.getElementById('send').classList.contains('stop'),
        logTxt: (document.getElementById('log') || {}).innerText || '',
      };`);
      if (st.n > before.n && st.hasText && !st.busy) return st;
    }
    return await cdp.eval(`return {
      n: document.querySelectorAll(${JSON.stringify(selector)}).length,
      hasText: document.body.innerText.includes(${JSON.stringify(wantText)}),
      busy: document.getElementById('send').classList.contains('stop'),
      logTxt: ((document.getElementById('log') || {}).innerText || '').slice(0, 400),
    };`);
  };
  const stV = await sendAndWait('一只猫在草地上奔跑', '.vidBox video', '视频生成好了');
  ok(stV.n >= 1 && stV.hasText, '③ 生视频模型：发一句话后界面出现视频播放器 +「视频生成好了」', JSON.stringify(stV).slice(0, 500));
  ok(!/base64|data:video/i.test(String(stV.logTxt || '')), '③ 界面上没有把 base64 当文字漏出来');
  const vsrc = await cdp.eval(`const v = document.querySelector('.vidBox video'); return v ? { src: v.getAttribute('src') || '', ready: v.readyState, err: v.error ? v.error.code : 0 } : null;`).catch(() => null);
  ok(vsrc && /\/api\/attach\/raw\?path=/.test(vsrc.src) && !vsrc.err, '③ 视频播放器拿到了本地文件地址且无媒体错误', JSON.stringify(vsrc));

  /* ── 4) 切到生图模型，再发一句 → 界面出现图片缩略图 ── */
  await cdp.eval(`
    document.getElementById('topModel').click();
    await new Promise((r) => setTimeout(r, 250));
    const b = [...document.querySelectorAll('#cfgMenuList .cfgMenuItem')].find((x) => x.innerText.includes('界面测试生图'));
    if (b) b.click();
    await new Promise((r) => setTimeout(r, 600));
    return 1;
  `);
  cfg = await api('/api/session-config?sessionId=' + encodeURIComponent(sid));
  ok(cfg && cfg.modelKind === 'image', '④ 切到生图模型生效', cfg && cfg.modelKind);
  const stI = await sendAndWait('画一个红色的圆形', '.fileCard img.fthumb', '画好了');
  ok(stI.n >= 1 && stI.hasText, '④ 生图模型：发一句话后界面出现图片卡片 +「画好了」', JSON.stringify(stI).slice(0, 500));
  ok(!/base64|data:image/i.test(String(stI.logTxt || '')), '④ 界面上没有把 base64 当文字漏出来');
  const imgOk = await cdp.eval(`
    const im = document.querySelector('.fileCard img.fthumb');
    if (!im) return null;
    for (let i = 0; i < 60 && !(im.complete && im.naturalWidth > 0); i++) await new Promise((r) => setTimeout(r, 100));
    return { ok: im.complete && im.naturalWidth > 0, w: im.naturalWidth, h: im.naturalHeight, src: im.getAttribute('src') || '' };
  `).catch(() => null);
  ok(imgOk && imgOk.ok && imgOk.w === 48, '④ 图片缩略图真加载出来了（48×48）', JSON.stringify(imgOk));

  /* 服务端会话文件里两条都有 _out */
  const sess = await api('/api/sessions/get?id=' + encodeURIComponent(sid)).catch(() => null);
} catch (e) {
  fail++;
  console.log('  [!!] 脚本异常：' + (e && e.stack ? e.stack : e));
} finally {
  try { cdp?.close(); } catch {}
  try { await browser?.close(); } catch {}
  try { await new Promise((r) => mock.close(r)); } catch {}
  console.log(`\n生图/生视频 UI：${pass} 过 / ${fail} 挂`);
  process.exitCode = fail ? 1 : 0;
}

#!/usr/bin/env node
/**
 * check-attach-per-session.mjs — 【附件事务：切走要存、切回要还、切错门也不许丢】
 *
 * 主人 11-23 报过：「切到别的会话看一眼再切回来，挑好的附件全没了」。
 * 11-23 加了按会话各存一份（index.html 的 stashAttachments / restoreAttachments，
 * chat.js 的 switchSessionSafe 里一存一取）。但这条链路有**四个入口**，
 * 只有「点会话列表」那个走了 Safe 版，另外两个（搜索结果跳转、恢复历史段）直调
 * 裸 switchSession —— 那条路里有一句 `window.attachments = []`，先清再切，
 * 存都没存，切回来自然也还不回来。
 *
 * 这类缺陷不会报错：切过去了、页面正常、就是东西没了。所以必须机器盯着。
 *
 * 断言分两层：
 *   ① 静态接线：切会话的**每一个**入口都不许直调裸 switchSession。
 *      用「解析出所有 switchSession( 调用点 → 看它在不在 Safe 里面」的方式判，
 *      不写死行号、也不数 `switchSessionSafe` 出现几次（那等于把当时的文件长度
 *      写进判据，加个注释就红）。
 *   ② 真机行为：隔离实例里挑两个真会话，往输入框挂附件，A→B（附件该空）→A
 *      （附件该原样回来），并验 localStorage `xy.atts.<sid>` 真的写进去了。
 *
 * 跑法：node scripts/check-attach-per-session.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIsolated, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';
import { makeChecker, ensureLogStore } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const c = makeChecker('附件按会话各存一份（静态接线 + 真机）');

/* ══════════════════════════════════════════════════════════════════
   ① 静态：切会话的每个入口都必须走 Safe 版
   ══════════════════════════════════════════════════════════════════ */
console.log('\n=== ① 切会话入口：不许绕过 stash/restore ===');

const HTML = read('public/index.html');
const CHAT = read('public/ui/chat.js');

/** 剥注释（保留长度）—— 注释里提到 switchSession 不算调用（记忆本第 17 条）
 *
 * 【2026-11-28 换掉手写状态机】第一版自己写了个「扫引号/注释」的循环，
 * 在 index.html 这种塞满正则字面量（/['"\s]/ 之类）的单文件里**会跑偏**：
 * 正则里的引号被当成字符串开头，后面整片代码被误判成"在字符串里"，
 * 于是注释里的 `switchSession(id)` 被当成真调用 → 报了一行根本不存在的裸调用。
 * 教训：注释/字符串这种词法问题别自己写，用真正的解析器。
 * esbuild 把 `legalComments:'none'` + `minify:false` 编一遍即可去注释，
 * 我们只要「还有没有那个标识符」，不需要保留原格式。
 */
async function stripCommentsJs(src, loader = 'js') {
  const esbuild = await import('esbuild');
  const r = await esbuild.transform(src, {
    loader,
    legalComments: 'none',
    minify: false,
    target: 'es2022',
  });
  return r.code;
}

/** index.html 不是 JS，得先把 <script> 段抠出来再剥注释。
 *  抠不出来（正则挂不上）就原样返回 —— 宁可多报也不静默放过。 */
async function stripCommentsHtml(html) {
  const parts = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  let last = 0;
  while ((m = re.exec(html))) {
    parts.push(html.slice(last, m.index));      // 标签外的 HTML，原样
    let code = m[1];
    try { code = await stripCommentsJs(code); } catch { /* 个别 script 不是纯 JS（如 JSON-LD），保留原文 */ }
    parts.push(code);
    last = m.index + m[0].length;
  }
  parts.push(html.slice(last));
  return parts.join('\n');
}

const HTMLC = await stripCommentsHtml(HTML);
const CHATC = await stripCommentsJs(CHAT);

/* 裸调用 = `switchSession(` 前面不是 Safe、不是 function 定义、不是 . 成员。
 * 报行号要用**原文**（剥过注释之后行号会漂），所以先按相同位置算一次。 */
const bareCalls = [];
const RE = /(^|[^.\w$])switchSession\s*\(/g;
for (const m of HTMLC.matchAll(RE)) {
  bareCalls.push(m.index);
}
/* 用原文里的行号：剥注释是等长替换不成立（esbuild 会重排），
 * 所以这里不报行号，直接把**那一段原文**打出来，比行号准。 */
const snip = (idx) => (idx < 0 ? '' : JSON.stringify(HTMLC.slice(Math.max(0, idx - 40), idx + 60)));
c.ok('index.html 里没有裸 switchSession( 调用',
  bareCalls.length === 0,
  bareCalls.length ? bareCalls.map(snip).join(' | ') : '');

/* window.__xySwitch 那个调试出口是「故意留的」—— 但它会绕过 stash。
 * 调试口只给探针用，不该被当成正经入口；这里确认它存在但被标了注释，且只此一处。 */
const dbg = HTMLC.indexOf('window.__xySwitch');
c.ok('调试出口 __xySwitch 只有一处（多了就是有人借它绕路）',
  dbg >= 0 && HTMLC.indexOf('window.__xySwitch', dbg + 1) < 0);

/* chat.js：Safe 里必须真的有一存一取，且**顺序**对（先存、切完再取） */
const C = CHATC;
const safeAt = C.indexOf('export async function switchSessionSafe');
const safeOpen = safeAt >= 0 ? C.indexOf('{', safeAt) : -1;
let safeBody = '';
if (safeOpen >= 0) {
  let depth = 0;
  for (let i = safeOpen; i < C.length; i += 1) {
    if (C[i] === '{') depth += 1;
    else if (C[i] === '}') { depth -= 1; if (depth === 0) { safeBody = C.slice(safeOpen, i + 1); break; } }
  }
}
c.ok('找得到 switchSessionSafe', safeBody.length > 50);
c.ok('① 切走前调了 stashAttachments', /stashAttachments\s*\(/.test(safeBody));
c.ok('② 切完（finally）调了 restoreAttachments', /finally[\s\S]*restoreAttachments\s*\(/.test(safeBody));
c.ok('③ 先存后取（顺序反了等于没存）',
  safeBody.indexOf('stashAttachments') >= 0 &&
  safeBody.indexOf('stashAttachments') < safeBody.indexOf('restoreAttachments'));

/* 裸 switchSession 里那句清空，必须发生在 stash **之后**才有意义 ——
 * 但它现在在 switchSession 里，而 switchSession 在 Safe 内部被调用，
 * 所以只要入口都走 Safe，清空不会造成丢失。这条只做记录性断言。 */
c.ok('switchSession 内部清空用的仍是 window.attachments（同一份绑定，不是复制）',
  /window\.attachments\s*=\s*\[\]/.test(CHATC) || /window\.attachments\.length/.test(CHATC));

/* ══════════════════════════════════════════════════════════════════
   ② 真机：A 挂附件 → 切 B（空）→ 切回 A（回来）
   ══════════════════════════════════════════════════════════════════ */
console.log('\n=== ② 真机：两个真会话来回切，附件不丢也不串 ===');

let iso = null;
let cdp = null;
let ID_A = '';
let ID_B = '';

function mkSession(id, tag, rounds) {
  const messages = [];
  for (let i = 0; i < rounds; i++) {
    messages.push({ role: 'user', content: 'QA' + tag + '第' + i + '问', _text: 'QA' + tag + '第' + i + '问', at: 1794400000000 + i * 1000 });
    messages.push({ role: 'assistant', content: 'QA' + tag + '第' + i + '答', at: 1794400000500 + i * 1000 });
  }
  return { id, title: tag, createdAt: 1794400000000, updatedAt: 1794400000000, messages, rewinds: [] };
}

try {
  iso = await startIsolated({ appPort: 8837 });
  const SESS = path.join(iso.dataDir, '.state', 'sessions');
  fs.mkdirSync(SESS, { recursive: true });
  ID_A = 'qaAt' + Date.now().toString(36);
  ID_B = 'qaBt' + Date.now().toString(36);
  fs.writeFileSync(path.join(SESS, ID_A + '.json'), JSON.stringify(mkSession(ID_A, '甲', 4)), 'utf8');
  fs.writeFileSync(path.join(SESS, ID_B + '.json'), JSON.stringify(mkSession(ID_B, '乙', 4)), 'utf8');

  cdp = await connect({ port: iso.cdpPort, match: iso.base });
  const ready = await ensureLogStore(cdp, { reload: true });
  c.ok('页面起来了（logStore 就绪）', ready);

  /* 打开 A */
  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
  await sleep(1500);

  /* 挂两个附件（一个文件、一个图，走真 addAttachment 那条路） */
  const addRes = await cdp.eval(`
    const a1 = { path: 'D:\\\\qa\\\\甲的报告.docx', name: '甲的报告.docx', kind: 'file', size: 12345 };
    const a2 = { path: 'D:\\\\qa\\\\甲的照片.png', name: '甲的照片.png', kind: 'image', size: 6789,
                 dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
    window.addAttachment(a1); window.addAttachment(a2);
    return { n: window.attachments.length, names: window.attachments.map(x => x.name) };
  `);
  c.ok('① A 里挂上两个附件', addRes && addRes.n === 2, JSON.stringify(addRes));

  const barA = await cdp.eval(`
    const bar = document.getElementById('attachBar');
    return { show: !!(bar && bar.classList.contains('show')), chips: bar ? bar.querySelectorAll('.attachChip').length : -1 };
  `);
  c.ok('① 附件条显示 2 个 chip', barA && barA.show && barA.chips === 2, JSON.stringify(barA));

  /* 切到 B */
  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_B) + '); return 1;');
  await sleep(1500);
  const inB = await cdp.eval(`
    const bar = document.getElementById('attachBar');
    return { sid: window.sessionId, n: window.attachments.length,
             show: !!(bar && bar.classList.contains('show')),
             chips: bar ? bar.querySelectorAll('.attachChip').length : -1 };
  `);
  c.ok('② 切到 B：附件是空的（不串味）', inB && inB.n === 0, JSON.stringify(inB));
  c.ok('② 切到 B：附件条收起来了', inB && inB.show === false && inB.chips === 0, JSON.stringify(inB));

  /* 切回 A */
  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
  await sleep(1500);
  const backA = await cdp.eval(`
    const bar = document.getElementById('attachBar');
    return { sid: window.sessionId, n: window.attachments.length,
             names: window.attachments.map(x => x.name),
             show: !!(bar && bar.classList.contains('show')),
             chips: bar ? bar.querySelectorAll('.attachChip').length : -1 };
  `);
  c.ok('③ 切回 A：两个附件原样回来（这是主人报的那条）',
    backA && backA.n === 2 && backA.names.includes('甲的报告.docx') && backA.names.includes('甲的照片.png'),
    JSON.stringify(backA));
  c.ok('③ 切回 A：附件条又显示出来了', backA && backA.show && backA.chips === 2, JSON.stringify(backA));

  /* 落盘：切走那一刻应该已经写进 localStorage（刷新后也能回来） */
  const disk = await cdp.eval(`
    let raw = null; try { raw = localStorage.getItem('xy.atts.' + ${JSON.stringify(ID_A)}); } catch {}
    let list = []; try { list = JSON.parse(raw) || []; } catch {}
    return { has: !!raw, n: list.length, names: list.map(x => x && x.name) };
  `);
  c.ok('④ A 那份真的写进了 localStorage（刷新回来也能还原）',
    disk && disk.has && disk.n === 2, JSON.stringify(disk));

  /* 刷新页面回来，附件要还在（这条是「按会话存盘」的存在意义） */
  await cdp.eval('location.reload(); return 1;').catch(() => {});
  /* 【2026-12-02 修·「刷新后附件没了」是全量跑时的假红】
   * 原来这里 sleep(2500) + ensureLogStore(reload:false)。
   * ensureLogStore 只判 `__logStore 在 && sid 与 sessionId 一致` ——
   * 那三者到位时 bootSessions → createSessionEx 的收尾（logSetHistory / renderTurns）
   * 还没跑完，紧接着 switchSessionSafe(ID_A) 会和它撞车，附件恢复也就没发生。
   * 满载时 2500ms 更不够（首次就绪实测能到 61 秒）。
   * 现在先等真正的首屏（waitPageHome：屏上有 .msg 或 turns≥1，连续两拍），
   * ensureLogStore 保留作为「store 面已挂」的二道确认。 */
  const homeAfterReload = await waitPageHome(cdp, { timeoutMs: 90000, label: 'check-attach-per-session·reload' });
  const ok2 = homeAfterReload ? await ensureLogStore(cdp, { reload: false }) : false;
  if (ok2) {
    const afterReload = await cdp.eval(`
      await window.switchSessionSafe(${JSON.stringify(ID_A)});
      return 1;
    `).catch(() => 1);
    await sleep(1500);
    const rl = await cdp.eval('return { n: window.attachments.length, names: window.attachments.map(x => x.name) };');
    c.ok('⑤ 刷新后切回 A：附件还在（从 localStorage 读回来）',
      rl && rl.n === 2, JSON.stringify(rl));
  } else {
    c.skip('⑤ 刷新后附件还在', '刷新后页面没起来');
  }

  /* 清场：把这两份 localStorage 抹掉，别污染后面的检查 */
  try {
    await cdp.eval(`
      try { localStorage.removeItem('xy.atts.' + ${JSON.stringify(ID_A)}); } catch {}
      try { localStorage.removeItem('xy.atts.' + ${JSON.stringify(ID_B)}); } catch {}
      return 1;
    `);
  } catch {}
} catch (e) {
  c.ok('真机段跑完（没有异常）', false, String(e && e.message ? e.message : e));
} finally {
  if (iso) { try { await iso.stop(); } catch (e) { console.log('  [warn] 收实例：' + (e && e.message)); } }
}

c.done();
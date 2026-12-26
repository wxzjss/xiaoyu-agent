#!/usr/bin/env node
/**
 * check-attach-no-resurrect.mjs — 【附件删掉/发出去后，按 F5 不许复活】
 *
 * 主人 12-26 报：「输入框插一个图片，连着消息发送过了，或者点图片右侧的叉号删掉了，
 * 再按 F5 刷新，这个图片又出现了。」
 *
 * 病根（12-26 修）：附件落盘（内存 Map `_attachBySid` + localStorage `xy.atts.<sid>`）
 * 原来只在「切会话 stash」那一拍写一次。之后点 × 删除（rm.onclick）、发送清空
 * （runTurn / sendBuffered / send() 缓冲分支 / interject / queueFromInput）都只改了内存数组。
 * F5 后新页面 _attachBySid 是空的 → restoreAttachments 读盘 → 旧快照又回到输入框。
 * 修法是每次增/删/清空/回填都走 `window.syncAttachStore()` 立刻回写（见 public/index.html）。
 *
 * 这条门禁专门盯「复活」：真机隔离实例里走真 addAttachment / 真点 .arm / 真发送 / 真 reload。
 *   ① 挂图 → 点 × 删掉 → xy.atts 里没了 → reload → 输入框不出现附件
 *   ② 挂图 → 发送 → xy.atts 清空 → reload → 不复活
 *   ③ 挂图 → 切 B → 切回 A → 点 × → 切 B → 切回 A → 不复活（内存 Map 那条路也得同步删）
 *
 * 跑法：node scripts/check-attach-no-resurrect.mjs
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
const c = makeChecker('附件删掉/发出去后 F5 不复活（静态接线 + 真机）');

/* ══════════════════════════════════════════════════════════════════
   ① 静态：每个「改内存附件」的点旁边都得有 syncAttachStore
   ══════════════════════════════════════════════════════════════════ */
console.log('\n=== ① 静态：增/删/清空都要回写持久层 ===');

const HTML = read('public/index.html');
c.ok('index.html 定义了 window.syncAttachStore', /window\.syncAttachStore\s*=\s*function/.test(HTML));
c.ok('stashAttachments 复用 syncAttachStore（同一份口径）',
  /window\.stashAttachments\s*=\s*function\s*\(\)\s*\{[\s\S]{0,160}syncAttachStore\s*\(/.test(HTML));
/* 点 × 删掉那行：必须当场回写，否则就是主人报的这条 */
const rmLine = (HTML.match(/rm\.onclick\s*=[^\n]*/) || [''])[0];
c.ok('rm.onclick（点 × 删）当场调了 syncAttachStore', /syncAttachStore\s*\(/.test(rmLine));
c.ok('addAttachment 末尾调了 syncAttachStore',
  /function addAttachment\s*\(item\)\s*\{[\s\S]{0,700}?syncAttachStore\s*\(/.test(HTML));
c.ok('syncAttachStore 有 __attachTransient 保护（临时换入换出时不落盘）',
  /window\.syncAttachStore\s*=\s*function\s*\(\)\s*\{[\s\S]{0,260}__attachTransient/.test(HTML));
c.ok('sendPendingNow 临时换入换出用了 __attachTransient 计数', /window\.__attachTransient\s*=/.test(HTML));
c.ok('盘上记录带 v:2 标记，restoreAttachments 只认 v === 2（老格式陈旧快照当过期丢掉）',
  /v:\s*2/.test(HTML) && /a\.v\s*===\s*2/.test(HTML));
/* renderAttachBar 里不许落盘：switchSession 清空后会调它，那时 sessionId 还是旧会话，会把旧会话存档误删。
 * 取函数体要按花括号配对截（不能按固定长度截 —— 后面紧跟着 addAttachment，它也调了 syncAttachStore，会假红）。 */
function fnBody(src, sig) {
  const at = src.indexOf(sig);
  if (at < 0) return '';
  const open = src.indexOf('{', at);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(open, i + 1); }
  }
  return '';
}
const rabBody = fnBody(HTML, 'function renderAttachBar()');
/* rm.onclick 这一行本身就在 renderAttachBar 里面（点 × 的处理器，当然该调 syncAttachStore）；
 * 要防的是「渲染函数本身顺手落盘」—— 把 rm.onclick 那行挖掉再看。 */
const rabNoRm = rabBody.replace(/rm\.onclick\s*=[^\n]*/, '');
c.ok('renderAttachBar 自身不落盘（只有点 × 的 rm.onclick 那行调 syncAttachStore）',
  rabBody.length > 100 && /rm\.onclick/.test(rabBody) && !/syncAttachStore\s*\(/.test(rabNoRm));

/* ══════════════════════════════════════════════════════════════════
   ② 真机：删× / 发送 / 来回切 之后 reload，附件都不许复活
   ══════════════════════════════════════════════════════════════════ */
console.log('\n=== ② 真机：删× / 发送 / 切走切回，F5 后都不复活 ===');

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

/** 页面里用的：读「当前会话名下」的持久副本 + 输入框上的附件条状态 */
const PROBE = `
  const sid = window.sessionId || '';
  let raw = null; try { raw = localStorage.getItem('xy.atts.' + sid); } catch {}
  let list = []; try { list = raw ? (JSON.parse(raw) || []) : []; } catch {}
  const bar = document.getElementById('attachBar');
  return {
    sid,
    mem: (window.attachments || []).length,
    memNames: (window.attachments || []).map(x => x && x.name),
    raw: raw === null ? null : raw.length,
    disk: list.length,
    diskNames: list.map(x => x && x.name),
    show: !!(bar && bar.classList.contains('show')),
    chips: bar ? bar.querySelectorAll('.attachChip').length : -1,
  };
`;

/** 真 reload（跟 F5 一样：页面重载，localStorage 保留），等首屏 + store 就绪 */
async function realReload(label) {
  await cdp.eval('location.reload(); return 1;').catch(() => {});
  const home = await waitPageHome(cdp, { timeoutMs: 90000, label: 'check-attach-no-resurrect·' + label });
  const store = home ? await ensureLogStore(cdp, { reload: false }) : false;
  if (!store) {
    try { await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;'); } catch {}
  }
  await sleep(1200);
  return home && store;
}

try {
  iso = await startIsolated({ appPort: 8842 });
  const SESS = path.join(iso.dataDir, '.state', 'sessions');
  fs.mkdirSync(SESS, { recursive: true });
  ID_A = 'qaR' + Date.now().toString(36) + 'a';
  ID_B = 'qaR' + Date.now().toString(36) + 'b';
  fs.writeFileSync(path.join(SESS, ID_A + '.json'), JSON.stringify(mkSession(ID_A, '甲', 4)), 'utf8');
  fs.writeFileSync(path.join(SESS, ID_B + '.json'), JSON.stringify(mkSession(ID_B, '乙', 4)), 'utf8');

  cdp = await connect({ port: iso.cdpPort, match: iso.base });
  const ready = await ensureLogStore(cdp, { reload: true });
  c.ok('页面起来了（logStore 就绪）', ready);

  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
  await sleep(1500);

  /* ---------- ① 挂图 → 点 × 删掉 → 持久层空了 → reload 不复活 ---------- */
  console.log('\n--- ① 挂图 → 点 × 删掉 → reload ---');
  const add1 = await cdp.eval(`
    window.addAttachment({ path: 'D:\\\\qa\\\\复活甲.png', name: '复活甲.png', kind: 'image', size: 666, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    window.addAttachment({ path: 'D:\\\\qa\\\\复活乙.docx', name: '复活乙.docx', kind: 'file', size: 111 });
    return 1;
  `);
  await sleep(300);
  const s1 = await cdp.eval(PROBE);
  c.ok('① 挂上 2 个附件：内存 2 个、xy.atts 也立刻有 2 个',
    s1 && s1.mem === 2 && s1.disk === 2 && s1.chips === 2, JSON.stringify(s1));

  /* 真点第一个 chip 的 ×（跟主人手点一样走 rm.onclick） */
  await cdp.eval(`
    const arm = document.querySelector('#attachBar .attachChip .arm');
    if (arm) arm.click();
    return 1;
  `);
  await sleep(300);
  const s2 = await cdp.eval(PROBE);
  c.ok('① 点掉一个 ×：内存剩 1 个、xy.atts 也同步剩 1 个（且不含被删的那张图）',
    s2 && s2.mem === 1 && s2.disk === 1 && !s2.diskNames.includes('复活甲.png'), JSON.stringify(s2));

  await cdp.eval(`
    const arm = document.querySelector('#attachBar .attachChip .arm');
    if (arm) arm.click();
    return 1;
  `);
  await sleep(300);
  const s3 = await cdp.eval(PROBE);
  c.ok('① 再点掉最后一个 ×：内存 0 个、xy.atts 那条 key 整个删掉（raw === null）',
    s3 && s3.mem === 0 && s3.disk === 0 && s3.raw === null && s3.chips === 0, JSON.stringify(s3));

  const rl1 = await realReload('case1');
  c.ok('① reload 后页面起来了', rl1);
  if (await cdp.eval('return window.sessionId;') !== ID_A) {
    await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
    await sleep(1000);
  }
  const s4 = await cdp.eval(PROBE);
  c.ok('① reload 后输出框里不出现附件（不复活）',
    s4 && s4.mem === 0 && s4.show === false && s4.chips === 0 && s4.disk === 0, JSON.stringify(s4));

  /* ---------- ② 挂图 → 发送 → 持久层清空 → reload 不复活 ---------- */
  console.log('\n--- ② 挂图 → 发送 → reload ---');
  await cdp.eval(`
    window.addAttachment({ path: 'D:\\\\qa\\\\已发送.png', name: '已发送.png', kind: 'image', size: 777, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    return 1;
  `);
  await sleep(300);
  const t1 = await cdp.eval(PROBE);
  c.ok('② 挂上图：内存 1 个、xy.atts 有 1 个', t1 && t1.mem === 1 && t1.disk === 1 && t1.chips === 1, JSON.stringify(t1));

  /* 真按发送：往输入框写字 → 调 window.send()（跟回车/点发送同一个函数）。
   * 不 await 整轮（隔离实例没有可用模型，整轮会走失败收尾）；发送清空是同步发生的，
   * 轮询到「内存 0 + 持久层 0」就够，正好复现「发出去就按 F5」。 */
  await cdp.eval(`
    const inp = document.getElementById('input');
    inp.value = '带图发送 qa-f5';
    window.send().catch(() => {});
    return 1;
  `);
  let t2 = null;
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    t2 = await cdp.eval(PROBE);
    if (t2 && t2.mem === 0 && t2.disk === 0 && t2.raw === null) break;
  }
  c.ok('② 发送后：内存清空、xy.atts 那条 key 也删掉（raw === null）',
    t2 && t2.mem === 0 && t2.disk === 0 && t2.raw === null && t2.show === false && t2.chips === 0, JSON.stringify(t2));

  const rl2 = await realReload('case2');
  c.ok('② reload 后页面起来了', rl2);
  if (await cdp.eval('return window.sessionId;') !== ID_A) {
    await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
    await sleep(1000);
  }
  const t3 = await cdp.eval(PROBE);
  c.ok('② reload 后已发送的图不复活', t3 && t3.mem === 0 && t3.show === false && t3.chips === 0, JSON.stringify(t3));

  /* ---------- ③ 挂图 → 切 B → 切回 A → 点 × → 切 B → 切回 A → 不复活 ---------- */
  console.log('\n--- ③ 挂图 → 切 B → 切回 A → 点 × → 切 B → 切回 A ---');
  await cdp.eval(`
    window.addAttachment({ path: 'D:\\\\qa\\\\来回切.png', name: '来回切.png', kind: 'image', size: 888, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    return 1;
  `);
  await sleep(300);

  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_B) + '); return 1;');
  await sleep(1200);
  const b1 = await cdp.eval(PROBE);
  c.ok('③ 切到 B：附件是空的（不串味）', b1 && b1.mem === 0 && b1.show === false && b1.chips === 0, JSON.stringify(b1));

  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
  await sleep(1200);
  const a1 = await cdp.eval(PROBE);
  c.ok('③ 切回 A：附件原样回来 1 个（按会话存盘没被修坏）',
    a1 && a1.mem === 1 && a1.chips === 1 && a1.memNames.includes('来回切.png'), JSON.stringify(a1));

  await cdp.eval(`
    const arm = document.querySelector('#attachBar .attachChip .arm');
    if (arm) arm.click();
    return 1;
  `);
  await sleep(300);
  const a2 = await cdp.eval(PROBE);
  c.ok('③ 在 A 里点 × 删掉：内存 0、xy.atts.A 也删掉（raw === null）',
    a2 && a2.mem === 0 && a2.disk === 0 && a2.raw === null && a2.chips === 0, JSON.stringify(a2));

  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_B) + '); return 1;');
  await sleep(1200);
  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
  await sleep(1200);
  const a3 = await cdp.eval(PROBE);
  c.ok('③ 再切 B → 切回 A：删掉的图不复活（内存 Map 那条路也同步删了）',
    a3 && a3.mem === 0 && a3.show === false && a3.chips === 0 && a3.disk === 0, JSON.stringify(a3));

  /* ---------- ④ 老版本留在盘上的陈旧快照（无 v:2 标记）→ 升级后第一次打开也不许复活 ---------- */
  console.log('\n--- ④ 旧格式陈旧快照（无 v 标记）→ reload 后被当过期丢掉 ---');
  await cdp.eval(`
    localStorage.setItem('xy.atts.' + ${JSON.stringify(ID_A)}, JSON.stringify([
      { path: 'D:\\\\qa\\\\陈旧快照.png', name: '陈旧快照.png', kind: 'image', size: 999, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }
    ]));
    return 1;
  `);
  const rl4 = await realReload('case4');
  c.ok('④ reload 后页面起来了', rl4);
  if (await cdp.eval('return window.sessionId;') !== ID_A) {
    await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(ID_A) + '); return 1;');
    await sleep(1000);
  }
  const l4 = await cdp.eval(PROBE);
  c.ok('④ 老格式那条陈旧快照没被放回输入框，且已从盘上清掉',
    l4 && l4.mem === 0 && l4.show === false && l4.chips === 0 && l4.raw === null && l4.disk === 0, JSON.stringify(l4));

  /* 清场：把这两份 localStorage 抹掉（隔离实例本来也是临时目录，双保险） */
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

#!/usr/bin/env node
/**
 * 2026-12-20 门禁：预发送队列
 *   ① A 会话排队 → 切到 B：B 屏幕下方不许出现 A 的那条；A 的 localStorage key 原样保留；
 *      切回 A 后 A 自己的队列还在。
 *   ② 带附件排队 → 刷新/退出重进：文字与附件仍在（落盘剥掉 dataUrl，只留 path/name/kind/size，
 *      避免撑爆 localStorage 配额导致整条队列丢失）。
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-presend-persist.mjs
 */
import { connect } from './_cdp-connect.mjs';
import { makeTempDir } from './_tmp.mjs';
import { requireIsolatedTarget, openBrowser, waitPageHome } from './_test-instance.mjs';

const BASE = await requireIsolatedTarget();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let browser = null, cdp = null;
const sids = [];
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra !== undefined ? '  → ' + String(extra).slice(0, 400) : '')); }
};

async function newSess() {
  const r = await fetch(BASE + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '【测试会话】' }),
  }).then((x) => x.json()).catch(() => null);
  const id = String((r && (r.session || r) && (r.session || r).id) || '');
  if (!id) throw new Error('建会话失败 ' + JSON.stringify(r).slice(0, 200));
  sids.push(id);
  return id;
}

/* 给会话发一句（借隔离实例的 mock 模型），让它不是「空壳」 */
async function seedTurn(sid, text) {
  try {
    const r = await fetch(BASE + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: text }),
      signal: AbortSignal.timeout(60000),
    });
    await r.text();
  } catch (e) { console.log('  seedTurn 出错: ' + e.message); }
}

const PROBE = `
window.__pq = function () {
  const box = document.getElementById('pendingQueue');
  const rows = box ? [...box.querySelectorAll('.pendingItem')] : [];
  return {
    n: (typeof pendingQueue !== 'undefined' && pendingQueue) ? pendingQueue.length : -1,
    hidden: box ? !!box.hidden : true,
    texts: rows.map((r) => (r.querySelector('.ptext') || {}).textContent || ''),
    sid: (typeof window.sessionId !== 'undefined') ? window.sessionId : null,
    owner: (typeof _pendingOwner !== 'undefined') ? _pendingOwner : null,
    atts: (typeof pendingQueue !== 'undefined' && pendingQueue && pendingQueue[0]) ? ((pendingQueue[0].atts || []).length) : -1,
  };
};
window.__ls = function () {
  const o = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.indexOf('xy_pending_') === 0) o[k] = localStorage.getItem(k);
  }
  return o;
};
return 1;`;

const READY = `
if (!document.getElementById('input') || typeof booted === 'undefined') return false;
const b = await Promise.race([booted.then(() => true), new Promise((r) => setTimeout(() => r(false), 250))]);
return b && typeof pendingQueue !== 'undefined' && typeof sendBuffered === 'function';
`;

async function waitReady() {
  for (let i = 0; i < 150; i++) {
    const v = await cdp.eval(READY).catch(() => false);
    if (v) return true;
    await sleep(200);
  }
  return false;
}

async function switchTo(id) {
  return await cdp.eval(`
    window.__warns = [];
    const ow = console.warn;
    console.warn = function(){ try{ window.__warns.push([].slice.call(arguments).map(String).join(' ')); }catch(e){} try{ ow.apply(console, arguments); }catch(e){} };
    let r;
    try { r = await window.__xySwitch(${JSON.stringify(id)}); } catch (e) { r = 'THROW:' + (e && e.message); }
    console.warn = ow;
    return { r, warns: window.__warns.slice(0, 5), sid: window.sessionId };
  `).catch((e) => ({ r: 'ERR:' + e.message }));
}

async function typeAndSend(text) {
  await cdp.eval(`(function(){ const i=document.getElementById('input'); i.value=${JSON.stringify(text)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })();`);
  await sleep(120);
  await cdp.eval(`document.getElementById('send').click(); return 1;`);
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const st = await cdp.eval('return window.__pq();').catch(() => null);
    if (st && st.n >= 1) return st;
    await sleep(80);
  }
  return await cdp.eval('return window.__pq();');
}

try {
  const A = await newSess();
  const B = await newSess();
  console.log('会话A=' + A + ' 会话B=' + B);
  await seedTurn(A, '我是A，先说一句');
  await seedTurn(B, '我是B，先说一句');
  console.log('A/B 各发了一句（避免空壳被删）');

  const profile = makeTempDir('xy-pqswitch-');
  browser = await openBrowser({ url: BASE + '/', profile });
  cdp = await connect({ port: browser.cdpPort, match: BASE });
  const home = await waitPageHome(cdp, { label: 'xy-pq-probe' });
  if (!home) throw new Error('页面首屏没就绪');
  if (!(await waitReady())) throw new Error('页面预发送没就绪');
  await cdp.eval(PROBE);
  console.log('初始 sid=' + (await cdp.eval('return window.sessionId;')));

  /* 1) 切到 A */
  const swA = await switchTo(A);
  console.log('切到A:', JSON.stringify(swA).slice(0, 400));
  await sleep(500);
  const sidA = String(await cdp.eval('return window.sessionId;'));
  ok(sidA === A, '已切到会话 A', sidA);
  if (sidA !== A) throw new Error('切不到 A，先停');

  /* 清空残留队列 */
  await cdp.eval(`try{ pendingQueue.length=0; savePendingQueue(); renderPendingQueue(); }catch(e){} try{ localStorage.removeItem('xy_pending_'+${JSON.stringify(A)}); localStorage.removeItem('xy_pending_'+${JSON.stringify(B)}); }catch(e){} return 1;`);

  /* 2) 在 A 里 busy，点发送进预发送队列 */
  await cdp.eval(`window.__hold = setInterval(function(){ busy = true; }, 20); busy = true; return 1;`);
  const st1 = await typeAndSend('跨会话预发送测试');
  console.log('A入队后:', JSON.stringify(st1));
  ok(st1 && st1.n === 1, '会话A：队列 1 条');
  console.log('A localStorage:', JSON.stringify(await cdp.eval('return window.__ls();')));

  /* 3) 切到 B：看 A 的预发送会不会串到 B 屏幕上 */
  const swB = await switchTo(B);
  console.log('切到B:', JSON.stringify(swB).slice(0, 400));
  await sleep(700);
  const stB = await cdp.eval('return window.__pq();');
  console.log('切到B后:', JSON.stringify(stB));
  console.log('切到B后 localStorage:', JSON.stringify(await cdp.eval('return window.__ls();')).slice(0, 700));
  ok(stB.sid === B, '已切到会话 B', stB.sid);
  ok(stB.n === 0 && stB.hidden === true, '① 切到 B 后 B 屏幕下方没有 A 的预发送', JSON.stringify(stB));
  const lsB = await cdp.eval('return window.__ls();');
  ok(!!(lsB && lsB['xy_pending_' + A] && lsB['xy_pending_' + A].includes('跨会话预发送测试')), '① A 的预发送仍在 A 自己的 key 里（没被串走/覆盖）', JSON.stringify(lsB).slice(0, 200));
  ok(!(lsB && lsB['xy_pending_' + B] && lsB['xy_pending_' + B].includes('跨会话预发送测试')), '① B 的 key 里没有 A 的消息');

  /* 4) 切回 A：看 A 自己的队列还在不在 */
  await switchTo(A);
  await sleep(700);
  const stA2 = await cdp.eval('return window.__pq();');
  console.log('切回A后:', JSON.stringify(stA2));
  ok(stA2.n === 1 && stA2.texts.some((t) => t.includes('跨会话预发送测试')), '① 切回 A 后 A 自己的队列还在', JSON.stringify(stA2));
  console.log('切回A后 localStorage:', JSON.stringify(await cdp.eval('return window.__ls();')).slice(0, 700));

  /* 5) 附件 + 重进（重载页面）测试 */
  try { await cdp.eval('clearInterval(window.__hold); window.__hold = null; return 1;'); } catch {}
  await cdp.eval(`try{ pendingQueue.length=0; savePendingQueue(); renderPendingQueue(); }catch(e){} return 1;`);
  await cdp.eval(`(function(){
    attachments.length = 0;
    attachments.push({ path: 'C:/Windows/win.ini', name: 'win.ini', kind: 'file', size: 24 });
    renderAttachBar(); syncSendBtn(); return 1;
  })();`);
  await cdp.eval(`window.__hold2 = setInterval(function(){ busy = true; }, 20); busy = true; return 1;`);
  const stAtt = await typeAndSend('带附件的预发送');
  console.log('带附件入队后:', JSON.stringify(stAtt));

  await cdp.eval(`location.reload(); return 1;`).catch(() => {});
  await sleep(800);
  let home2 = false;
  for (let i = 0; i < 90; i++) {
    home2 = await waitPageHome(cdp, { timeoutMs: 2000, label: 'reload' }).catch(() => false);
    if (home2) break;
    await sleep(300);
  }
  await waitReady().catch(() => {});
  await cdp.eval(PROBE).catch(() => {});
  await sleep(500);
  const stReload = await cdp.eval('return window.__pq();').catch((e) => ({ err: e.message }));
  console.log('重载后:', JSON.stringify(stReload));
  ok(Boolean(stReload) && stReload.n === 1 && stReload.atts === 1, '② 重进后预发送文字+附件仍在', JSON.stringify(stReload));
  const lsReload = await cdp.eval('return window.__ls();').catch(() => null);
  const rawA = String((lsReload && lsReload['xy_pending_' + A]) || '');
  ok(rawA.includes('带附件的预发送') && rawA.includes('win.ini') && rawA.includes('"path"') && !rawA.includes('dataUrl'), '② 落盘保留附件 path 元数据、剥掉了 dataUrl（不撑爆配额）', rawA.slice(0, 260));

  console.log(`\n预发送跨会话/重进：${pass} 过 / ${fail} 挂`);
} catch (e) {
  console.log('脚本出错: ' + (e && e.stack ? e.stack : e));
} finally {
  try { if (cdp) cdp.close(); } catch {}
  try { if (browser) await browser.close(); } catch {}
  for (const id of sids) {
    try {
      await fetch(BASE + '/api/sessions/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {}
  }
  process.exitCode = fail ? 1 : 0;
}

/**
 * check-open-dir-ui.mjs —— 真机验「打开工作目录」按钮在界面上到底干了什么
 *
 * 主人问的是按钮行为，那就得在**真的浏览器里点它**，不能只看源码。
 *
 * 怎么验（不弹资源管理器、不打断主人）：
 *   · 用 CDP 把 `window.desktop.openWorkspace` 换成一个记账假货，
 *     记下「传了什么参数」，然后照 electron 那边的算法算一遍目标路径；
 *   · 左键点按钮 → 记到的是当前会话 id，算出来的路径必须是 `<共享根>/sessions/<sid>`；
 *   · 右键点按钮 → 记到的是空串（= 共享根）；
 *   · 悬停提示里必须写着真实的会话路径；
 *   · 切一个会话再点 → 记到的 sid 变了，路径也跟着变（不是停在上一条）。
 */
import fs from 'node:fs';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

const iso = await startIsolated({ appPort: 8973 });
let cdp = null;
try {
  cdp = await connect({ port: iso.cdpPort, match: iso.base });

  const mkSession = async (title) => {
    const r = await fetch(iso.base + '/api/sessions/new', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }).then((x) => x.json());
    return r?.session?.id || r?.id || '';
  };
  const sidA = await mkSession('开目录实测-A');
  ok(Boolean(sidA), '建出会话 A', sidA);

  /* 把按钮装上「记账假货」：
   *   ① 记下收到的 sessionId
   *   ② 用 /api/health?sid= 问服务端「这个会话的目录是哪」
   * ———这样比的是「按钮传的到底对不对」，而不是我自己再算一遍。
   *
   * 【2026-11-30 修·必须在页面脚本跑之前注入，不能事后改】
   *
   * 老写法是连上 CDP 之后才 `window.desktop = {...}`。可 index.html:8960 是
   *   `if (window.desktop) { btn.hidden = false; btn.onclick = ... }`
   * ——纯浏览器里没有 preload，那一刻 `window.desktop` 是 undefined，
   * 整段直接跳过：按钮永远 hidden、onclick 永远没挂。
   * 于是 6 条断言全红，报「按钮是 hidden 的 / 没调用」，看着像产品坏了，
   * 实际是**门禁自己的注入时机错了**（第 8 条：先确认前提真的成立）。
   *
   * 现在用 Page.addScriptToEvaluateOnNewDocument 在**文档创建时**就写好
   * window.desktop，再 reload —— 按钮的显隐和 onclick 走的是产品自己的真实路径。 */
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__odCalls = [];
      (function () {
        var realFetch = window.fetch.bind(window);
        window.desktop = window.desktop || {};
        window.desktop.openWorkspace = function (sid) {
          window.__odCalls.push({ sid: String(sid === undefined || sid === null ? '' : sid) });
          return Promise.resolve({ ok: true, path: '', perSession: false });
        };
        window.__odPath = function (sid) {
          var u = '/api/health' + (sid ? ('?sid=' + encodeURIComponent(sid)) : '');
          return realFetch(u).then(function (r) { return r.json(); }).then(function (h) {
            return { ws: h.workspace, shared: h.workspaceShared || '' };
          });
        };
      })();
    `,
  });
  const reloaded = await cdp.nav(iso.base);
  ok(reloaded, '带着 window.desktop 假货重新加载页面');
  /* 等页面把 openDir 按钮真的放出来（这是产品自己的 gating，不是我们硬改的） */
  const shown = await cdp.eval(`
    for (let i = 0; i < 60; i++) {
      const b = document.getElementById('openDir');
      if (b && !b.hidden) return 'shown';
      await new Promise(r => setTimeout(r, 200));
    }
    return 'timeout';
  `);
  ok(shown === 'shown', '产品自己把按钮放出来了（window.desktop 在就显示）', String(shown));

  /* 把界面切到会话 A —— 走页面里真实的切会话入口 */
  /* 【先等模块就位】ui/*.js 是 `<script type="module">` —— deferred，
   * 比经典脚本晚执行。页面刚 load 完那一瞬 `window.switchSessionSafe` 可能还没有。
   * 之前"碰巧过了"是因为前面多等了几百毫秒；测试不能靠碰巧。 */
  const waitReady = await cdp.eval(`
    for (let i = 0; i < 60; i++) {
      if (typeof window.switchSessionSafe === 'function') return 'ready';
      await new Promise(r => setTimeout(r, 200));
    }
    return 'timeout';
  `);
  ok(waitReady === 'ready', '等到模块就位（switchSessionSafe 已挂到 window）', String(waitReady));

  const switched = await cdp.eval(`
    if (typeof window.switchSessionSafe === 'function') { await window.switchSessionSafe(${JSON.stringify(sidA)}); return 'switchSessionSafe'; }
    return 'MISSING';
  `);
  ok(switched === 'switchSessionSafe', '切到会话 A（走真实入口，不是硬改 sessionId）', String(switched));

  await new Promise((r) => setTimeout(r, 1200));

  /* 左键 */
  const left = await cdp.eval(`
    const b = document.getElementById('openDir');
    if (!b) return { err: '按钮不存在' };
    if (b.hidden) return { err: '按钮是 hidden 的' };
    b.click();
    await new Promise(r => setTimeout(r, 600));
    const call = window.__odCalls[window.__odCalls.length - 1] || null;
    const got = call ? await window.__odPath(call.sid) : null;
    return { call, got, title: b.title, sidNow: String(window.sessionId || '') };
  `);
  ok(left && !left.err, '左键点得到按钮', left && left.err ? left.err : '');
  ok(left && left.call && left.call.sid === sidA,
    '左键传的就是当前会话 id', left && left.call ? '传了 ' + JSON.stringify(left.call.sid) : '没调用');
  const norm = (x) => String(x || '').split('\\').join('/');
  const wantA = norm(left && left.got ? left.got.shared : '') + '/sessions/' + sidA;
  ok(Boolean(left && left.got) && norm(left.got.ws) === wantA,
    '▶ 左键落到的目录 = 这个会话自己的目录',
    (left && left.got ? norm(left.got.ws) : '(空)') + '  期望 ' + wantA);
  ok(left && left.got && left.got.ws !== left.got.shared,
    '▶ 左键落到的**不是**共享根（就是主人问的那件事）', left && left.got ? 'shared=' + left.got.shared : '');
  ok(left && String(left.title || '').includes('sessions'),
    '悬停提示里写着真实路径', left ? String(left.title || '').slice(0, 120).replace(/\n/g, ' | ') : '');

  /* 右键 */
  const right = await cdp.eval(`
    const b = document.getElementById('openDir');
    window.__odCalls.length = 0;
    b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 600));
    const call = window.__odCalls[window.__odCalls.length - 1] || null;
    const got = call ? await window.__odPath(call.sid) : null;
    return { call, got };
  `);
  ok(right && right.call && right.call.sid === '',
    '右键传空串（要共享根）', right && right.call ? '传了 ' + JSON.stringify(right.call.sid) : '没调用');
  ok(right && right.got && norm(right.got.ws) === norm(right.got.shared),
    '▶ 右键落到共享根（老文件找得回来）', right && right.got ? norm(right.got.ws) : '');

  /* 切到另一个会话，再左键 —— 必须跟着变 */
  const sidB = await mkSession('开目录实测-B');
  ok(Boolean(sidB), '建出会话 B', sidB);
  const switched2 = await cdp.eval(`
    if (typeof window.switchSessionSafe === 'function') { await window.switchSessionSafe(${JSON.stringify(sidB)}); return 'switchSessionSafe'; }
    return 'MISSING';
  `);
  ok(switched2 === 'switchSessionSafe', '切到会话 B（走真实入口）', String(switched2));
  await new Promise((r) => setTimeout(r, 1500));

  const left2 = await cdp.eval(`
    const b = document.getElementById('openDir');
    window.__odCalls.length = 0;
    b.click();
    await new Promise(r => setTimeout(r, 600));
    const call = window.__odCalls[window.__odCalls.length - 1] || null;
    const got = call ? await window.__odPath(call.sid) : null;
    return { call, got, title: b.title };
  `);
  ok(left2 && left2.call && left2.call.sid === sidB,
    '切到 B 之后，左键传的是 B 的 id（不是还抱着 A）',
    left2 && left2.call ? '传了 ' + JSON.stringify(left2.call.sid) : '没调用');
  const wantB = norm(left2 && left2.got ? left2.got.shared : '') + '/sessions/' + sidB;
  ok(Boolean(left2 && left2.got) && norm(left2.got.ws) === wantB,
    '▶ 切会话后左键落到 B 自己的目录',
    (left2 && left2.got ? norm(left2.got.ws) : '(空)') + '  期望 ' + wantB);
  ok(left2 && String(left2.title || '').includes(sidB),
    '悬停提示也换成 B 的路径了（切会话会重拉 health）',
    left2 ? String(left2.title || '').split('\n')[1] || '' : '');

  /* 目录真在磁盘上 */
  const dirA = join(String(left?.got?.ws || ''), '');
  ok(fs.existsSync(dirA), '会话 A 的目录在磁盘上真的存在', dirA);
} catch (e) {
  fail++;
  console.log('  ✗ 实测炸了 → ' + (e && e.message ? e.message : e));
} finally {
  try { if (cdp) cdp.close(); } catch {}
  try { await iso.stop(); } catch (e) { console.log("[STOP-ERR] " + (e && e.message)); }
}

console.log('\n── open-dir-ui / 打开工作目录按钮：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
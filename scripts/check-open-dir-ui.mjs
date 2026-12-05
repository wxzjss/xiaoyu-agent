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
import { startIsolated, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

/**
 * 【2026-12-05 加·每一步都记一笔，红了要说清挂在第几步】
 *
 * 全量回归里报的是「CDP eval 超时 30000ms」，可这条检查里一共有 7 次 eval。
 * 只报一句超时，等于把「哪一步慢」这件事也一起扔了 —— 单跑 8 次全绿时就
 * 完全无从下手。用 step() 包一层，异常时把「第几步 / 名字 / 已耗时」带出去。
 */
let lastStep = null;
const stepLog = [];
const step = async (name, fn) => {
  const entry = { n: stepLog.length + 1, name, t0: Date.now() };
  lastStep = entry;
  /* 成功和失败都要落进 stepLog —— 只记成功的话，红的正是那一步反而查不到 */
  const record = () => {
    entry.ms = Date.now() - entry.t0;
    stepLog.push(entry.n + '.' + name + ' ' + entry.ms + 'ms');
  };
  try {
    const v = await fn();
    record();
    return v;
  } catch (e) {
    record();
    throw e;
  }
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
        /**
         * 【2026-12-05 修·这个 fetch 原来没有超时，一慢就把 CDP 拖到硬砍 30 秒】
         *
         * 现场：全量回归里本条固定红，报「CDP eval 超时 30000ms」，耗时 70.6s；
         * 单跑连跑 8 次全绿。失败只说了「超时」——**看不出是服务端没回、
         * 还是页面自己卡死**，这正是「失败看不清」（第 5 条）。
         *
         * 现在两件事：
         *   ① 自己给 8 秒上限（AbortController，不依赖 AbortSignal.timeout 的版本）；
         *   ② 无论成不成，都回带 ms 和 err，让断言把「慢在哪一步、慢了多久」
         *      原样说出来。慢是慢，坏是坏，两种结论不该长一个样。
         */
        window.__odPath = function (sid) {
          var u = '/api/health' + (sid ? ('?sid=' + encodeURIComponent(sid)) : '');
          var t0 = performance.now();
          var ac = new AbortController();
          var timer = setTimeout(function () { ac.abort(); }, 8000);
          return realFetch(u, { signal: ac.signal }).then(function (r) { return r.json(); }).then(function (h) {
            clearTimeout(timer);
            return { ws: h.workspace, shared: h.workspaceShared || '', ms: Math.round(performance.now() - t0) };
          }).catch(function (e) {
            clearTimeout(timer);
            return { ws: '', shared: '', ms: Math.round(performance.now() - t0), err: String((e && e.message) || e) };
          });
        };
      })();
    `,
  });
  const reloaded = await cdp.nav(iso.base);
  ok(reloaded, '带着 window.desktop 假货重新加载页面');
  /**
   * 【2026-12-05 修·等页面真就绪，不靠「骨架搭好了」】
   *
   * 现场：全量回归里本条固定红，报「CDP eval 超时 30000ms」，耗时 70.6s；
   * 单跑连跑 8 次全绿。加压到 10 个空转循环也只到 47s、还是绿的 ——
   * 说明不是「慢」，是**某个窗口里页面压根不回话**。
   *
   * 对上号了：`nav()` 只等 DOMContentLoaded，紧接着的 eval 就来了。可这一刻
   * 页面还在 `bootSessions → createSessionEx` 的收尾里（logSetHistory /
   * logSetLive / renderLog / renderTurns），主线程被占住，`awaitPromise` 的
   * eval 就一直挂着 —— 恰好是 `_test-instance.mjs` 里 `waitPageHome` 那大段注释
   * 讲过的同一个坑（当时 check-reasoning-toggle 6/7 挂、check-toolpeep-gap 0/8 全挂，
   * 而单跑全绿）。仓库里已经有**十处**门禁改用 waitPageHome 了，这条漏了。
   *
   * 所以先等 waitPageHome（判「首屏真实内容真画出来」，满载给 90 秒），
   * 再等按钮 —— 后面每一步都不会再撞进那段收尾窗口。
   */
  const home = await step('等首屏真就绪', () => waitPageHome(cdp, { label: 'open-dir-ui' }));
  ok(home, '首屏真画出来了（waitPageHome）', home ? '' : '超时（现场见上一行）');
  /* 等页面把 openDir 按钮真的放出来（这是产品自己的 gating，不是我们硬改的） */
  const shown = await step('等按钮放出来', () => cdp.eval(`
    for (let i = 0; i < 60; i++) {
      const b = document.getElementById('openDir');
      if (b && !b.hidden) return 'shown';
      await new Promise(r => setTimeout(r, 200));
    }
    return 'timeout';
  `));
  ok(shown === 'shown', '产品自己把按钮放出来了（window.desktop 在就显示）', String(shown));

  /* 把界面切到会话 A —— 走页面里真实的切会话入口 */
  /* 【先等模块就位】ui/*.js 是 `<script type="module">` —— deferred，
   * 比经典脚本晚执行。页面刚 load 完那一瞬 `window.switchSessionSafe` 可能还没有。
   * 之前"碰巧过了"是因为前面多等了几百毫秒；测试不能靠碰巧。 */
  const waitReady = await step('等模块就位', () => cdp.eval(`
    for (let i = 0; i < 60; i++) {
      if (typeof window.switchSessionSafe === 'function') return 'ready';
      await new Promise(r => setTimeout(r, 200));
    }
    return 'timeout';
  `));
  ok(waitReady === 'ready', '等到模块就位（switchSessionSafe 已挂到 window）', String(waitReady));

  const switched = await step('切到会话 A', () => cdp.eval(`
    if (typeof window.switchSessionSafe === 'function') { await window.switchSessionSafe(${JSON.stringify(sidA)}); return 'switchSessionSafe'; }
    return 'MISSING';
  `));
  ok(switched === 'switchSessionSafe', '切到会话 A（走真实入口，不是硬改 sessionId）', String(switched));

  await new Promise((r) => setTimeout(r, 1200));

  /**
   * 【2026-12-05 加·点击之前先在 Node 侧量一次 health】
   *
   * 全量回归里本条固定红（CDP eval 超时 30000ms），单跑连跑 8 次全绿。
   * 两种可能长得一模一样：服务端这一拍真的慢，还是浏览器页面自己卡住了。
   * 在点按钮之前**从外面**打一次同样的接口，就能把两者分开 ——
   * 外面快、里面超时 = 页面卡死；两边都慢 = 服务端/机器的事。
   * 这行不是断言，是**取证**，慢一点也值得。
   */
  const probeT0 = Date.now();
  const probeRes = await step('从外面量 health', () => fetch(iso.base + '/api/health?sid=' + encodeURIComponent(sidA), {
    redirect: 'error', signal: AbortSignal.timeout(8000),
  }).then((r) => r.json()).then((h) => ({ ok: true, ws: String(h.workspace || '') }))
    .catch((e) => ({ ok: false, err: String((e && e.message) || e) })));
  const probeMs = Date.now() - probeT0;
  ok(probeRes.ok, '服务端这一拍量得到 health（点击前的基线）', probeMs + 'ms ' + (probeRes.ok ? probeRes.ws : probeRes.err));

  /* 左键 */
  const left = await step('左键点按钮', () => cdp.eval(`
    const b = document.getElementById('openDir');
    if (!b) return { err: '按钮不存在' };
    if (b.hidden) return { err: '按钮是 hidden 的' };
    b.click();
    await new Promise(r => setTimeout(r, 600));
    const call = window.__odCalls[window.__odCalls.length - 1] || null;
    const got = call ? await window.__odPath(call.sid) : null;
    return { call, got, title: b.title, sidNow: String(window.sessionId || '') };
  `));
  ok(left && !left.err, '左键点得到按钮', left && left.err ? left.err : '');
  ok(left && left.call && left.call.sid === sidA,
    '左键传的就是当前会话 id', left && left.call ? '传了 ' + JSON.stringify(left.call.sid) : '没调用');
  const norm = (x) => String(x || '').split('\\').join('/');
  /* 页面里那次 health 到底花了多久 —— 红了要能一眼看出「慢」还是「错」 */
  const pageMs = left && left.got && Number.isFinite(left.got.ms) ? '，页面侧 ' + left.got.ms + 'ms' : '';
  const pageErr = left && left.got && left.got.err ? '，页面侧报错 ' + left.got.err : '';
  const wantA = norm(left && left.got ? left.got.shared : '') + '/sessions/' + sidA;
  ok(Boolean(left && left.got) && norm(left.got.ws) === wantA,
    '▶ 左键落到的目录 = 这个会话自己的目录',
    (left && left.got ? norm(left.got.ws) : '(空)') + '  期望 ' + wantA + pageMs + pageErr);
  ok(left && left.got && left.got.ws !== left.got.shared,
    '▶ 左键落到的**不是**共享根（就是主人问的那件事）', left && left.got ? 'shared=' + left.got.shared : '');
  ok(left && String(left.title || '').includes('sessions'),
    '悬停提示里写着真实路径', left ? String(left.title || '').slice(0, 120).replace(/\n/g, ' | ') : '');

  /* 右键 */
  const right = await step('右键点按钮', () => cdp.eval(`
    const b = document.getElementById('openDir');
    window.__odCalls.length = 0;
    b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 600));
    const call = window.__odCalls[window.__odCalls.length - 1] || null;
    const got = call ? await window.__odPath(call.sid) : null;
    return { call, got };
  `));
  ok(right && right.call && right.call.sid === '',
    '右键传空串（要共享根）', right && right.call ? '传了 ' + JSON.stringify(right.call.sid) : '没调用');
  ok(right && right.got && norm(right.got.ws) === norm(right.got.shared),
    '▶ 右键落到共享根（老文件找得回来）', right && right.got ? norm(right.got.ws) : '');

  /* 切到另一个会话，再左键 —— 必须跟着变 */
  const sidB = await step('建出会话 B', () => mkSession('开目录实测-B'));
  ok(Boolean(sidB), '建出会话 B', sidB);
  const switched2 = await step('切到会话 B', () => cdp.eval(`
    if (typeof window.switchSessionSafe === 'function') { await window.switchSessionSafe(${JSON.stringify(sidB)}); return 'switchSessionSafe'; }
    return 'MISSING';
  `));
  ok(switched2 === 'switchSessionSafe', '切到会话 B（走真实入口）', String(switched2));
  await new Promise((r) => setTimeout(r, 1500));

  const left2 = await step('切会话后再左键', () => cdp.eval(`
    const b = document.getElementById('openDir');
    window.__odCalls.length = 0;
    b.click();
    await new Promise(r => setTimeout(r, 600));
    const call = window.__odCalls[window.__odCalls.length - 1] || null;
    const got = call ? await window.__odPath(call.sid) : null;
    return { call, got, title: b.title };
  `));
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
  /**
   * 【2026-12-05 改·超时不许只说「超时」】
   *
   * 以前这里就一行 `实测炸了 → CDP eval 超时 30000ms`，看不出是哪一次 eval、
   * 前面几步各自花了多久 —— 排查只能靠猜（第 5 条：失败不许静默到看不出来）。
   * 现在把「挂在哪一步」和「此前每步耗时」一并打出来。
   */
  const where = lastStep ? '（挂在第 ' + lastStep.n + ' 步：' + lastStep.name + '）' : '';
  console.log('  ✗ 实测炸了 → ' + (e && e.message ? e.message : e) + where);
  if (stepLog.length) console.log('  · 此前各步：' + stepLog.join(' → '));
} finally {
  try { if (cdp) cdp.close(); } catch {}
  try { await iso.stop(); } catch (e) { console.log("[STOP-ERR] " + (e && e.message)); }
}

console.log('\n── open-dir-ui / 打开工作目录按钮：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
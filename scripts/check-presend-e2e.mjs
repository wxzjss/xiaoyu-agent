#!/usr/bin/env node
/**
 * check-presend-e2e.mjs — 【真浏览器】插话预发送的六个场景，一个个点过去。
 *
 * 主人 2026-11-15 要的行为：
 *   ① 新增预发送：她在跑时点【发送】→ 不立刻发，进「待发送」队列
 *   ② 轮次结束后自动发送：她不忙了 → 队列自己放行
 *   ③ 预发送阶段「直接发送」：立刻插进去
 *   ④ 编辑：把那条搬回输入框、出队
 *   ⑤ 删除：直接没了，不复活
 *   ⑥ 回车不受影响：在跑时按回车仍然是**直接插话**，不进队列
 *
 * 跑法：node scripts/qa-run-isolated.mjs scripts/check-presend-e2e.mjs
 *   （或直接跑全量；必须由隔离实例提供 BASE + 一次性 token，核对不上就拒绝运行）
 *
 * 浏览器设置 busy，记录 /api/interject 和交给 runTurn 的消息，验证队列的真实操作与放行。
 */
import { connect } from './_cdp-connect.mjs';
import { makeTempDir } from './_tmp.mjs';
import { requireIsolatedTarget, openBrowser, waitPageHome } from './_test-instance.mjs';

/* 【端口】只认隔离实例自己报的 BASE。测试目标身份由 requireIsolatedTarget 核对
 * （pid + token + 工作区），核对不上直接抛错 —— 绝不回落到主人正在用的实例。 */
const BASE = await requireIsolatedTarget();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0, skip = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra !== undefined ? '  → ' + String(extra).slice(0, 300) : '')); }
};
const sk = (m, why) => { skip++; console.log('  SKIP ' + m + (why ? '  → ' + why : '')); };

let browser = null, cdp = null, sid = '';

/* 页面里的一小块「探针」：读状态 + 造状态 */
const PROBE = `
window.__pq = function () {
  const box = document.getElementById('pendingQueue');
  const rows = box ? [...box.querySelectorAll('.pendingItem')] : [];
  return {
    n: (typeof pendingQueue !== 'undefined' && pendingQueue) ? pendingQueue.length : -1,
    hidden: box ? !!box.hidden : true,
    head: (box && box.querySelector('.pendingHead')) ? box.querySelector('.pendingHead').textContent : '',
    texts: rows.map((r) => (r.querySelector('.ptext') || {}).textContent || ''),
    btns: rows.length ? [...rows[0].querySelectorAll('button')].map((b) => b.textContent) : [],
    input: String((document.getElementById('input') || {}).value || ''),
    busy: (typeof busy !== 'undefined') ? !!busy : null,
  };
};`;

async function typeAndSendByButton(text) {
  await cdp.eval(`(function(){
    const i = document.getElementById('input');
    i.value = ${JSON.stringify(text)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })();`);
  await sleep(120);
  await cdp.eval(`document.getElementById('send').click(); return 1;`);
  /**
   * 【2026-12-05 修·不再靠「睡 350ms」赌入队完成】
   *
   * 原来点完就 `sleep(350)`，然后立刻读队列。可这 350ms 里页面要干：
   *   sendBuffered（async，要 await 一次 cfg）→ pendingQueue.push
   *   → savePendingQueue（写 localStorage）→ renderPendingQueue（重渲染）
   * 平时够用。**全量串行跑时前面几十个门禁占着机器，这一串能拖过 350ms**，
   * 于是读到的是「还没入队」的中间态：`n=1`（应该是 2）。
   * 后面 ③④ 接着按「有 2 条」的前提操作，一条断言拖垮三条。
   *
   * 2026-12-02 在 ③「直接发送」那格已经踩过同款（busy 抖动），当时的结论是
   * 「修法不是把间隔压得更短（那还是碰运气），而是点之前把状态钉死并复核」。
   * 这里照同一套办：**轮询等队列条数真的涨上去，而不是等一个猜出来的毫秒数**。
   */
  const before = await cdp.eval('return window.__pq().n;');
  const want = (Number.isFinite(before) ? before : 0) + 1;
  const deadline = Date.now() + 5000;
  let n = before;
  while (Date.now() < deadline) {
    n = await cdp.eval('return window.__pq().n;');
    if (n >= want) break;
    await sleep(60);
  }
  /* 兜底再给一拍渲染时间（条数对了但 DOM 还没刷） */
  if (n >= want) await sleep(120);
}

(async () => {
  try {
    const s = await fetch(BASE + '/api/sessions/new', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '预发送验收（可删）' }),
    }).then((r) => r.json()).catch(() => null);
    sid = String((s && (s.session || s) && (s.session || s).id) || '');
    if (!sid) throw new Error('建会话失败');

    browser = await openBrowser({
      url: BASE + '/?s=' + encodeURIComponent(sid),
      profile: makeTempDir('xy-presend-'),
    });
    cdp = await connect({ port: browser.cdpPort, match: BASE });
    /* 页面 load 了不等于前端脚本已经把输入框挂上。
     * 跑批时机器忙，固定等 1200ms 会撞在空 DOM 上，随后 typeAndSendByButton
     * 对 null 写 value。等关键节点真正出现，失败才是业务失败。
     *
     * 【2026-12-02 修·原来的等待只有 10 秒，满载时不够】
     * 老写法是 `for (i<50) sleep(200)`，一共 10 秒。隔离实例满载时首次就绪
     * 实测要 61 秒（记忆 24a），于是全量串行跑到这一格经常 0/3 全挂 ——
     * 报的是「页面关键节点未就绪」，看着像产品问题，其实是等太短。
     * 现在先走共享的 waitPageHome（90 秒 + 连续两拍确认首屏真有内容），
     * 再用本门禁自己的细条件（pendingQueue / sendBuffered 这些预发送专有的）补一道。
     *
     * 【2026-12-02 再修·偶发的「文档永远停在 loading」要重开浏览器，不是判产品】
     * 连跑 5 轮里有 2 轮 waitPageHome 超时，现场是
     *   {"rs":"loading","hasLog":true,"sid":"","root":false,"msgs":0,"turns":-1}
     * —— `#log` 已经解析出来了，但 JS 一行没跑（booted 都没有），文档 90 秒不 complete。
     * 这是 headless 浏览器偶发的「导航挂住」，跟预发送功能一点关系都没有；
     * 拿它判红就是把环境故障记到产品头上（记忆 24b 同款坑）。
     * 现在：首屏超时 → 关掉这个浏览器、换一个新 profile 重开一次；两次都挂才报红。
     * 这个重试**不掩盖产品问题**：产品真坏时页面是能加载完的，只是断言会红。 */
    const openFresh = async (tag) => {
      try { if (cdp) cdp.close(); } catch {}
      try { if (browser) await browser.close(); } catch {}
      browser = await openBrowser({
        url: BASE + '/?s=' + encodeURIComponent(sid),
        profile: makeTempDir('xy-presend-'),
      });
      cdp = await connect({ port: browser.cdpPort, match: BASE });
      const okHome = await waitPageHome(cdp, { label: 'check-presend-e2e' + (tag ? '·' + tag : '') });
      return okHome;
    };
    let homeOk = await waitPageHome(cdp, { label: 'check-presend-e2e' });
    if (!homeOk) {
      const diag = await cdp.eval(`return {rs:document.readyState, hasLog:!!document.getElementById('log'), booted:typeof booted}`).catch(() => ({}));
      console.log('  [注意] 首屏 90 秒没就绪，现场：' + JSON.stringify(diag) + ' —— 重开一次浏览器（记作环境故障，不判产品）');
      homeOk = await openFresh('重开');
    }
    ok(homeOk, '页面首屏就绪（waitPageHome）');
    /* 【2026-12-02】超时之后**必须停下**，不能接着点。
     * 第一版只是 ok(false) 然后继续 —— 结果后面每条都在一个 document.readyState
     * 还停在 loading 的页面上操作，连带报 7 条假红，把「环境没起来」伪装成
     * 「预发送功能坏了」。抛错才是诚实的：这一格跑不了。 */
    if (!homeOk) throw new Error('页面首屏两次都没就绪（document.readyState 一直 loading），这一格跑不了');
    let uiReady = false;
    for (let i = 0; i < 150; i++) {
      uiReady = await cdp.eval(`
        if (!document.getElementById('input') || typeof booted === 'undefined') return false;
        const ready = await Promise.race([booted.then(() => true), new Promise(r => setTimeout(() => r(false), 250))]);
        return ready && typeof pendingQueue !== 'undefined' && typeof sendBuffered === 'function' && sessionId === ${JSON.stringify(sid)};
      `).catch(() => false);
      if (uiReady) break;
      await sleep(200);
    }
    ok(uiReady, '页面里预发送那套还在（sync 到位）');
    if (!uiReady) throw new Error('页面关键节点未就绪（#input / pendingQueue / sendBuffered）');


    /* 装探针 + 把 /api/interject 换成记账（不真插话，不花钱） */
    await cdp.eval(PROBE + `
      window.__ij = 0;
      if (!window.__origFetch) {
        window.__origFetch = window.fetch.bind(window);
        window.fetch = function (u, o) {
          try {
            if (String(u).indexOf('/api/interject') >= 0) { window.__ij += 1; return Promise.resolve(new Response(JSON.stringify({ ok: true, running: true, steered: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })); }
          } catch (e) {}
          return window.__origFetch(u, o);
        };
      }
      return 1;`);

    /* ── ① 新增预发送 ─────────────────────────────────────────────── */
    console.log('\n① 她在跑时点【发送】→ 进预发送（不立刻发）');
    /* 【为什么要把 busy 按住】页面里有个「她到底还在不在跑」的复核（scheduleSendingRecheck），
         * 它会问服务端 /api/running；测试里 busy 是伪造的、服务端那边没跑，于是会被纠正成 false ——
         * 那样点【发送】就走了「不忙」的路（缓冲/直接发），测不到预发送。
         * 每 80ms 压一次，就等于稳定地「她正在跑」。 */
        await cdp.eval('(function(){ window.__holdBusy = setInterval(function(){ busy = true; }, 80); busy = true; return 1; })();');
    // 清空上一轮可能残留的队列（同一个浏览器 profile 是新的，一般没有）
    await cdp.eval('try { pendingQueue.length = 0; savePendingQueue(); renderPendingQueue(); } catch (e) {} window.__ij = 0; return 1;');
    await typeAndSendByButton('预发送-第一条');
    let st = await cdp.eval('return window.__pq();');
    ok(st.n === 1, '入队 1 条', JSON.stringify(st));
    ok(st.hidden === false, '输入框上方那排「待发送」出来了');
    ok(st.input === '', '输入框被清空（话已经收进队列）');
    ok(st.head === '', '忙碌时的常规队列没有说明行', st.head);
    ok((await cdp.eval('return window.__ij;')) === 0, '这一刻**没有**走插话（没打断她）');

    await typeAndSendByButton('预发送-第二条');
    st = await cdp.eval('return window.__pq();');
    ok(st.n === 2, '再点一次 → 队列 2 条', JSON.stringify(st));
    ok(['直接发送', '编辑', '删除'].every((t) => st.btns.includes(t)), '每条都有【直接发送】【编辑】【删除】', st.btns.join('/'));

    /* ── ③ 直接发送 ───────────────────────────────────────────────── */
    console.log('\n③ 预发送阶段点【直接发送】→ 立刻插进去');
    /* 【2026-12-02 修·全量跑时这一格会红，单跑永远绿】
     *
     * 失败现场是「【直接发送】没走 /api/interject」。查产品代码：
     *   public/index.html 的 sendPendingNow() 里 `if (busy) { ... await interject(); }`
     *   → interject() 开头第 13177 行 `if (!busy || (!text && !atts.length)) return;`
     * 也就是说 **busy 是 false 时它一声不响直接 return**，请求根本不会发出去。
     *
     * 而这里 busy 是伪造的（服务端那边其实没在跑）：门禁靠 `setInterval(80)` 反复压 true，
     * 可页面自己的 scheduleSendingRecheck 每 2 秒会去问 /api/chat/live，
     * 拿到 running:false 之后同步把 busy 置 false（index.html:11352）。
     * 平时这个缝只有 80ms、碰不上；全量串行跑时机器被前面几个门禁占着，
     * setInterval 漂移 + fetch 变慢，缝就撑开了 —— **单跑绿、全量红**的典型形态。
     *
     * 修法不是把 80ms 压得更快（那还是碰运气），而是**点之前先把状态钉死并复核**：
     *   ① 点之前读一次 busy，不是 true 就立刻压回来并重试；
     *   ② 点完之后如果 __ij 没涨，把现场（busy / 队列 / interject 是否被调）打出来，
     *      再重压 busy 点一次 —— 只重试一次，重试还不行就如实红。
     * 这样「产品真把这条路改坏了」照样红（busy 压成 true 也不走 interject），
     * 而「机器忙导致 busy 抖了一下」不再假红。 */
    const clickGo = `(function(){
      const rows = [...document.querySelectorAll('#pendingQueue .pendingItem')];
      const b = rows[0] && [...rows[0].querySelectorAll('button')].find((x) => x.textContent === '直接发送');
      if (!b) return 'no-button';
      b.click();
      return 'clicked';
    })();`;
    const ijBefore = await cdp.eval('return window.__ij;');
    /* 点之前把 busy 钉死（并确认真的钉住了 —— 不然又是「设了但没生效」） */
    const pinned = await cdp.eval(`
      window.__pinBusy = setInterval(function () { busy = true; }, 20);
      busy = true;
      return { busy: busy === true };
    `);
    const clicked = await cdp.eval(clickGo);
    await sleep(600);
    const ijAfter = await cdp.eval('return window.__ij;');
    if (ijAfter <= ijBefore) {
      /* 没走 interject：把现场全打出来，再重试一次 */
      const diag = await cdp.eval(`return {
        busy: (typeof busy === 'undefined' ? 'undef' : busy),
        ij: window.__ij,
        n: window.__pq().n,
        head: window.__pq().head,
        rows: document.querySelectorAll('#pendingQueue .pendingItem').length,
        pinnedFlag: !!window.__pinBusy
      };`);
      console.log('  [诊断] 第一次点击没走插话，现场：' + JSON.stringify(diag) + '  按钮=' + clicked + ' 钉住=' + JSON.stringify(pinned));
      await cdp.eval('busy = true; return 1;');
      const clicked2 = await cdp.eval(clickGo);
      await sleep(800);
      console.log('  [诊断] 重试一次：按钮=' + clicked2 + ' ij=' + (await cdp.eval('return window.__ij;')));
    }
    ok((await cdp.eval('return window.__ij;')) >= 1, '【直接发送】确实走了插话通道（/api/interject）');
    ok((await cdp.eval('return window.__pq().n;')) === 1, '那一条出队了，剩 1 条');
    /* 这一段用完把钉住撤掉，后面 ⑥ 自己会重设 busy */
    try { await cdp.eval('clearInterval(window.__pinBusy); window.__pinBusy = 0; return 1;'); } catch {}

    /* ── ④ 编辑 ───────────────────────────────────────────────────── */
    console.log('\n④ 点【编辑】→ 搬回输入框、出队');
    await cdp.eval(`(function(){
      const rows = [...document.querySelectorAll('#pendingQueue .pendingItem')];
      const b = rows[0] && [...rows[0].querySelectorAll('button')].find((x) => x.textContent === '编辑');
      if (b) b.click();
      return 1;
    })();`);
    await sleep(250);
    st = await cdp.eval('return window.__pq();');
    ok(st.n === 0, '队列空了');
    ok(/预发送-第二条/.test(st.input), '那条文字回到输入框（能接着改）', st.input);
    ok(st.hidden === true, '队列条收起来了');

    /* ── ⑤ 删除 ───────────────────────────────────────────────────── */
    console.log('\n⑤ 点【删除】→ 直接没了');
    await cdp.eval(`(function(){ const i = document.getElementById('input'); i.value = ''; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })();`);
    await typeAndSendByButton('预发送-待删除');
    ok((await cdp.eval('return window.__pq().n;')) === 1, '先入队一条');
    await cdp.eval(`(function(){
      const rows = [...document.querySelectorAll('#pendingQueue .pendingItem')];
      const b = rows[0] && [...rows[0].querySelectorAll('button')].find((x) => x.textContent === '删除');
      if (b) b.click();
      return 1;
    })();`);
    await sleep(250);
    st = await cdp.eval('return window.__pq();');
    ok(st.n === 0 && st.hidden === true, '删掉后队列空了、条也收了', JSON.stringify(st));

    /* ── ⑥ 回车不受影响 ───────────────────────────────────────────── */
    console.log('\n⑥ 在跑时按回车 → 仍然是直接插话（不进队列）');
    await cdp.eval('window.__ij = 0; busy = true; return 1;');
    await cdp.eval(`(function(){
      const i = document.getElementById('input');
      i.value = '回车直接插话';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.focus();
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      return 1;
    })();`);
    await sleep(600);
    st = await cdp.eval('return window.__pq();');
    ok(st.n === 0, '回车**没有**把它塞进预发送队列', JSON.stringify(st));
    ok((await cdp.eval('return window.__ij;')) >= 1, '回车走的是插话（/api/interject 被调用）');

    /* ── ② 轮次结束后自动发送 ─────────────────────────────────────── */
    console.log('\n② 她不忙了 → 队列自己放行（2 秒那一拍）');
    await cdp.eval(`
      window.__sent = [];
      window.__origRunTurn = runTurn;
      runTurn = async ({ text }) => { window.__sent.push(text); };
    `);
    /**
     * 【2026-12-05 修·这一格会偶发红，而且是「入队被 2 秒轮询抢先发走」】
     *
     * 失败现场有两种样子，都指向同一件事：
     *   · `{n:0, input:""}`         —— 入队成功但立刻被 flushPendingQueue 摘走了
     *   · `{n:0, input:"预发送…"}`  —— 干脆没入队（点发送那一刻 busy 抖成 false）
     *
     * 机制：页面自己的 2 秒轮询里有 `if (!busy && !_flushingPending && pendingQueue.length) flushPendingQueue()`。
     * 这里靠 `setInterval(80)` 伪造 busy，而 **setInterval 会漂移** —— 机器一忙就漏拍，
     * busy 有个几十毫秒的空档，正好被 2 秒轮询撞上，刚入队那条就被当成「她已经不忙了」发走了。
     *
     * 这是**测试夹具的漏洞**，不是产品缺陷：生产里 busy 是真状态，不会每 80ms 抖一次。
     * 修法照 ③ 那格的成例 —— 点之前把 busy 钉死（20ms 一压，漂移追不上），
     * 入队确认之后才放开，交给下面 idle 那一步去「真的让她闲下来」。 */
    await cdp.eval(`
      window.__pinBusy2 = setInterval(function () { busy = true; }, 20);
      busy = true;
      clearInterval(window.__holdBusy);   // 两种压法留一个就够，免得互相打架
      return { busy: busy === true };
    `);
    await typeAndSendByButton('预发送-等她说完');
    st = await cdp.eval('return window.__pq();');
    ok(st.n === 1 && st.texts[0] === '预发送-等她说完', '入队一条等她说完', JSON.stringify(st));
    /* 入队确认过了才放开钉住 —— 让下面 idle 能真的把 busy 置 false */
    await cdp.eval('clearInterval(window.__pinBusy2); window.__pinBusy2 = 0; return 1;');
    const idle = await cdp.eval(`
      clearInterval(window.__holdBusy);
      clearInterval(window.__pinBusy);
      clearInterval(window.__pinBusy2);
      busy = false;
      renderPendingQueue();
      return window.__pq();
    `);
    ok(idle.n === 1 && idle.head === '', '变为空闲时仍不显示常规说明行', JSON.stringify(idle));
    const flushed = await cdp.eval(`
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && window.__sent.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return { sent: window.__sent, state: window.__pq() };
    `);
    ok(flushed.sent.length === 1 && flushed.sent[0] === '预发送-等她说完',
      '变为空闲后，队首消息自动交给 runTurn 一次', JSON.stringify(flushed.sent));
    ok(flushed.state.n === 0 && flushed.state.hidden, '自动放行后队列清空并收起', JSON.stringify(flushed.state));

    /* 收尾：队列清掉，免得留在 localStorage 里下次进会话冒出来 */
    await cdp.eval(`try {
      pendingQueue.length = 0; savePendingQueue(); renderPendingQueue();
      runTurn = window.__origRunTurn;
      window.fetch = window.__origFetch;
      busy = false;
    } catch (e) {} return 1;`);
  } catch (e) {
    fail++;
    console.log('  [!!] 脚本自身出错：' + (e && e.message ? e.message : e));
  } finally {
    await done();
  }
})();

async function done() {
  try { if (cdp) cdp.close(); } catch {}
  try { if (browser) await browser.close(); } catch {}
  /* 收掉测试会话（不留在主人侧栏里） */
  if (sid) {
    try {
      const response = await fetch(BASE + '/api/sessions/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sid }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok || !(await response.json())?.ok) throw new Error('HTTP ' + response.status);
    } catch (e) {
      ok(false, '清理临时会话失败', e.message);
    }
  }
  console.log('\n插话预发送·真机：' + pass + ' 过 / ' + fail + ' 挂 / ' + skip + ' 跳过');
  process.exitCode = fail ? 1 : 0;
}

#!/usr/bin/env node
/**
 * 【真增量 · 真机渲染端到端门禁】—— 2026-11-27
 *
 * 为什么必须有这一条：
 *   服务端 ipt 与前端 applyLiveDelta 各自都有单测了，但「真浏览器里，字到底有没有完整、
 *   不重、不丢地上屏」只有真页面能回答。这次事故的教训就是：两端都没实现，而门禁从没跑过。
 *
 * 验什么：
 *   ① window.__logStore.applyLiveDelta 真的存在（此前恒不存在 → 每帧退回快照）；
 *   ② 一轮真流式里，增量路径**真的被用到**（ok 次数 ≥ 1）；
 *   ③ 结束时 live 清单正文 == 假模型说的整句（一个字不丢）；
 *   ④ 屏幕上那句话出现**恰好一次**（不重）；
 *   ⑤ 任何取样时刻都不出现「同一句出现两遍」；
 *   ⑥ F5 之后历史渲染仍然恰好一次（不因增量而写重）；
 *   ⑦ 收尾后 live 不再 running。
 *
 * 用法：node scripts/check-live-delta-render.mjs
 * 自起隔离实例（临时数据目录 + 无头 Edge + 独立 CDP），结束全杀，不碰主人的实例。
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const EXPECT = '这是本地回归模型的第一段回复。这是后续流式内容。回归回复结束。';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cnt = (hay, needle) => String(hay || '').split(needle).length - 1;

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

let iso = null;
let cdp = null;

/**
 * 【2026-12-02 特意记一笔·这条的就绪判据**不能**换成 waitPageHome】
 *
 * 我试过把它换成 `waitPageHome`（判据：屏上 ≥1 条 .msg 或 turns≥1），结果永远超时。
 * 原因：本门禁 `startIsolated()` 不建会话，首屏本来就该是空的
 * （实测现场 `rs=complete`、`root=true`，但 `sid=""`、`msgs=0`、`turns=-1`）。
 *
 * 又试过把判据收紧成「`__logStore` 的 applyLiveDelta/setHistory/setLive 全挂齐」——
 * 能通过，但就绪时间从 930ms 变成 1367ms，**后面 runTurn 就再也不回流了**，
 * 报 `CDP eval 超时 30000ms`。因为 `startIsolated` 的桩模型只在启动后一小段时间内应答，
 * 等太久就错过窗口。
 *
 * 结论：**就绪不是「越晚越好」**。这个门禁要的是「页面一挂上就立刻开跑」，
 * 老判据（`#log 在 && sessionId 有值`）在这里恰好是对的 —— 它等得足够早。
 * 所以这一条**保持原样**。教训记在计划书第 26 节。
 */
async function waitReady() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const v = await cdp.eval('return { ready: !!document.getElementById("log"), sid: window.sessionId || "" };');
      if (v && v.ready && v.sid) return v.sid;
    } catch { /* 还没就绪 */ }
    await sleep(250);
  }
  throw new Error('页面没起来（#log / sessionId 一直没就绪）');
}

/**
 * 装探针：包一层 applyLiveDelta 记「真走了几次增量」
 *
 * 【2026-11-30 修·「直播清单里出现过整句」别靠外部轮询碰运气】
 *
 * 原来这条断言靠 `series`（外部每 100ms 取一次快照）里有没有出现过 EXPECT。
 * 可增量接线生效之后，屏幕更快出整句 → 采样循环更早 break → 窗口里正好
 * **没抓到 items 凑齐的那一刻**，判红；而同一批次的 `sawFullScreen` 是绿的。
 * 全量回归（机器满载、CDP 往返变慢）时这条必现，单跑却全绿 —— 典型采样窗口问题。
 *
 * 正确做法：**在消费点直接记账**。applyLiveDelta 每被调一次就把「合并后的
 * live 正文」跟 EXPECT 比一下，命中就置 `liveFull = true`。
 * 这个记录发生在页面里、紧贴着数据变化，不依赖外部什么时候来读。
 */
async function armProbe(expect) {
  await cdp.eval(`
    return (() => {
      const EXPECT = ${JSON.stringify(expect)};
      window.__qaDelta = { ok: 0, no: 0, maxLiveLen: 0, hasFn: false, liveFull: false, liveText: '' };
      const s = window.__logStore;
      if (!s || typeof s.applyLiveDelta !== 'function') return 1;
      window.__qaDelta.hasFn = true;
      const orig = s.applyLiveDelta.bind(s);
      s.applyLiveDelta = (sid, ev) => {
        let r = false;
        try { r = orig(sid, ev); } catch (e) { r = false; }
        if (r) window.__qaDelta.ok += 1; else window.__qaDelta.no += 1;
        try {
          const live = window.__logState && window.__logState.live;
          const items = (live && Array.isArray(live.items)) ? live.items : [];
          const t = items.filter((x) => x && x.k === 'text').map((x) => String(x.t || '')).join('');
          if (t.length > window.__qaDelta.maxLiveLen) {
            window.__qaDelta.maxLiveLen = t.length;
            window.__qaDelta.liveText = t;          // 最长的那一版，判红时好贴证据
          }
          if (!window.__qaDelta.liveFull && t.indexOf(EXPECT) >= 0) window.__qaDelta.liveFull = true;
        } catch {}
        return r;
      };
      return 1;
    })();
  `);
}

const snap = () => cdp.eval(`
  return (() => {
    const log = document.getElementById('log');
    const live = window.__logState && window.__logState.live;
    const items = (live && Array.isArray(live.items)) ? live.items : [];
    return {
      screen: log ? String(log.innerText || '') : '',
      liveText: items.filter((x) => x && x.k === 'text').map((x) => String(x.t || '')).join(''),
      running: Boolean(live && live.running),
      delta: window.__qaDelta || null,
    };
  })();
`);

try {
  iso = await startIsolated();
  console.log('隔离实例 ' + iso.base + '（CDP ' + iso.cdpPort + '）');
  cdp = await connect({ port: iso.cdpPort });
  await waitReady();

  /* ① 导出面 */
  await armProbe(EXPECT);
  const d0 = (await snap()).delta || {};
  ok(d0.hasFn === true, 'window.__logStore.applyLiveDelta 存在（消费端已接上）');

  /* ② 跑一轮真流式，边跑边取样 */
  await cdp.eval('window.__qaTurnP = window.runTurn({ text: "QA 增量一句" }); return 1;');
  const series = [];
  for (let i = 0; i < 240; i += 1) {
    const s = await snap();
    series.push(s);
    if (i > 3 && s.running === false && String(s.liveText || '').length === 0 && s.screen.includes(EXPECT)) break;
    if (i > 3 && s.running === false && s.screen.includes(EXPECT)) break;
    await sleep(100);
  }
  const last = series[series.length - 1] || {};
  const maxOk = Math.max(...series.map((s) => (s.delta && s.delta.ok) || 0));
  const maxNo = Math.max(...series.map((s) => (s.delta && s.delta.no) || 0));
  /* 页内探针记下来的那一份（比外部采样可靠，见 armProbe 注释） */
  const probe = (last.delta) || {};
  const liveFull = probe.liveFull === true
    || series.some((s) => String(s.liveText || '').includes(EXPECT));

  /* ② 增量真的被消费 */
  ok(maxOk >= 1, '一轮里增量落账真的被用到（ok ≥ 1）', 'ok=' + maxOk + ' no=' + maxNo);

  /* ③ 不丢字：live 清单与屏幕都要有整句 */
  ok(liveFull, '直播清单里出现过完整整句（一个字不丢）',
    '页内最长的 live 正文 ' + (probe.maxLiveLen || 0) + ' 字：'
      + JSON.stringify(String(probe.liveText || '').slice(0, 80)));
  const sawFullScreen = series.some((s) => String(s.screen || '').includes(EXPECT));
  ok(sawFullScreen, '屏幕上出现过完整整句（含结尾「回归回复结束。」）');

  /* ④ 不重：结束时屏幕恰好一次 */
  ok(cnt(last.screen, EXPECT) === 1, '结束时屏幕上整句出现恰好一次', '实际 ' + cnt(last.screen, EXPECT) + ' 次');

  /* ⑤ 任一刻不出现「同一句两遍」 */
  let dup = '';
  for (const s of series) {
    if (cnt(s.screen, '回归回复结束。') > 1) { dup = '某一刻出现 ' + cnt(s.screen, '回归回复结束。') + ' 次'; break; }
  }
  ok(!dup, '整个流式过程任何一刻都没有「同一句出现两遍」', dup);

  /* ⑥ F5：历史渲染仍然恰好一次
   *
   * 【2026-11-30 修·别用裸 location.reload()】
   *
   * 原来这里 `location.reload()`。真机实测（.tmp-inject/probe-f5.mjs）发现：
   * reload 之后页面跑到了 Edge 的「我们现在正在你的所有设备上同步你的浏览数据」
   * 登录页 —— body 里一行小鱼的字都没有，#log / sessionId 自然永远不就绪，
   * 于是 waitReady() 等了 30 秒超时，报成「页面没起来」。
   *
   * 这不是产品坏了，是测试导航去了错误的地方：隔离 profile 是全新的 Edge 用户目录，
   * reload 之后首启引导页抢在了前面。
   *
   * 所以改成**显式导航回 iso.base**（隔离实例的本地地址），这才是「F5 这一页」的本意。
   * 顺带把等待时间放宽一点：首次加载要拉 bundle（382KB）。 */
  try {
    await cdp.eval('location.href = ' + JSON.stringify(iso.base) + '; return 1;');
  } catch { /* 导航会断一次连接，正常 */ }
  await sleep(1200);
  cdp = await connect({ port: iso.cdpPort });
  await waitReady();
  let reloadScreen = '';
  for (let i = 0; i < 80; i += 1) {
    reloadScreen = (await snap()).screen;
    if (String(reloadScreen).includes(EXPECT)) break;
    await sleep(250);
  }
  ok(cnt(reloadScreen, EXPECT) === 1, 'F5 之后历史渲染恰好一次（增量没写重）', '实际 ' + cnt(reloadScreen, EXPECT) + ' 次');

  /* ⑦ 收尾 */
  const fin = await snap();
  ok(fin.running === false, '收尾后 live 不再 running');
} catch (e) {
  fail += 1;
  console.log('[FAIL] 检查本身抛错：' + String((e && e.message) || e));
} finally {
  try { await iso?.stop(); } catch { /* 清理失败不影响结论 */ }
}

console.log('');
console.log('──── 真增量 · 真机渲染：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

#!/usr/bin/env node
/**
 * 【助手回复：正文 / 思考 点击切换】
 *
 * 主人 2026-11-21 原话：
 *   「小鱼Agent思考完后界面上只留下她思考完后说的话，我要求点击这段话能自动切换
 *    显示她的思考内容，再点击一次或用户发消息时会自动显示回来」
 *
 * 验的是屏幕上真正发生的事（真浏览器 + CDP + 隔离实例），不是源码长相：
 *   a 默认：只看到正文，思考一个字都不上屏
 *   b 点一下正文：换成思考，正文让位
 *   c 再点一下思考：回到正文
 *   d 切到思考后发新消息：自动回到正文（不残留）
 *
 * 用法：node scripts/check-reasoning-toggle.mjs
 */
import { startIsolated, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

const BODY = 'QA正文：这是她最后对主人说的话。';
const THINK = 'QA思考：先确认条件，再推导结论。';

let iso = null;
let cdp = null;

async function boot() {
  iso = await startIsolated();
  console.log('隔离实例 ' + iso.base + '（CDP ' + iso.cdpPort + '）');
  cdp = await connect({ port: iso.cdpPort });
  /**
   * 【2026-12-01 修·「就绪」判早了，seed 被 bootSessions 自己冲掉】
   *
   * 现场：加压 8 个 busy loop 后单跑，4 过 / 9 挂；全量里也红。挂的样子全是
   *   `{"ok":true,"body":false,"think":false,"hasToggle":false}` —— 页面读到了、
   *   但屏幕上一条 seed 进去的消息都没有。而 seed() 自己明明等到了 body=true 才返回。
   *
   * 根因（探针实锤，见 docs 第 25 节）：老判据只看 `#log` + `sessionId` + `__logRoot`，
   * 那一刻 `bootSessions → createSessionEx` **还没跑完**。它收尾里有
   *   `logSetHistory(sid, [])` → `logSetLive(sid, null)` → `renderLog({force})` →
   *   `renderTurns(开场白)`。
   * 我们趁「它就绪了但还没清」的窗口把假历史塞进去，紧接着它一句 `logSetHistory([])`
   * 把屏清空、画上开场白 —— seed 白塞。机器越慢（全量/加压）这个窗口越大。
   * 真就绪实测 4200ms，满载时 **61 秒**，而老判据 <1s 就误判。
   *
   * 判据收口到 `waitPageHome`（scripts/_test-instance.mjs）：等首屏真实内容画出来、
   * 且连续两拍稳定。以后新门禁一律用它，别再自己写一套。
   */
  if (!(await waitPageHome(cdp, { label: 'check-reasoning-toggle' }))) {
    throw new Error('页面没就绪（等不到首屏真实内容：turns / .msg 一直是空的）');
  }
}

/** 屏幕状态：正文可见？思考可见？ */
const SNAP = `(function(){
  var log = document.getElementById('log');
  if (!log) return { ok:false };
  var txt = log.innerText || '';
  var toggle = log.querySelector('.bubble.reasoningToggle');
  var shown = log.querySelector('.bubble.reasoningShown');
  return {
    ok: true,
    body: txt.indexOf(${JSON.stringify(BODY)}) >= 0,
    think: txt.indexOf(${JSON.stringify(THINK)}) >= 0,
    hasToggle: !!toggle,
    shownClass: !!shown,
  };
})()`;

async function state() {
  return cdp.eval('return ' + SNAP + ';');
}

/**
 * 造一屏历史。
 *
 * 【2026-11-21 修·全量里必挂、单独跑全过】
 *
 * 症状：这一条在全量回归里稳定 4 过 / 9 挂，9 条断言全是同一个味道 ——
 * `{"ok":true,"body":false,"think":false,"hasToggle":false}`，也就是页面读到了、
 * 可屏幕上一条消息都没有。单独跑同一个脚本又 13 过 / 0 挂。
 *
 * 根因不是并发抢资源（runner 是串行跑的），是**固定等待不够**：
 * 以前 seed 完 `sleep(600)` 就断言。全量时机器前面已经跑了几十个探针，
 * CPU 和内存都不在轻装状态，React 把这一屏画出来可能要 1 秒以上 ——
 * 600ms 一到就去读，读到的是还没画完的空 #log。
 *
 * 为什么「页面可读」那条一直 OK：它判的是 `#log` 元素在不在，骨架早就有了；
 * 只有判内容的那些断言才暴露出来。这种「骨架在、内容没到」最容易被误当成
 * 功能坏了，所以这里改成**等真画出来**，不再赌固定时长。
 */
async function seed() {
  const turns = [
    { role: 'user', text: 'QA 主人问一句' },
    { role: 'assistant', text: BODY, reasoning: THINK, rewindId: 1, ts: Date.now() },
  ];
  /**
   * 【2026-11-24 修·夹具入口换了，探针还在敲旧门】
   *
   * 原来这里是 `window.renderTurns(turns)` —— 而 `renderTurns` **已经被删了**
   * （全仓只剩 EditArea.jsx 里一处 `typeof window.renderTurns === 'function'`
   * 的防御式调用，永远进不去）。于是 CDP 里那句直接抛 TypeError，
   * 被外层当「还没画出来」吞掉，断言全拿空页面去比 → 4 过 / 9 挂。
   *
   * 现在 React 接管 #log，塞历史的正门是 `window.__logStore.setHistory(sid, turns)`
   * （src-ui/store.js:372，main.jsx 把 storeApi 挂到 __logDebug 但 setHistory
   * 本身就在 window.__logStore 上）。sid 必须跟当前会话一致，否则 store 的
   * 「换屏」逻辑会把刚塞进去的账当成别人的清掉。
   */
  const sid = await cdp.eval('return String(window.sessionId || "");');
  if (!sid) throw new Error('拿不到当前会话 id（window.sessionId 是空的），没法塞夹具');
  await cdp.eval('if (!window.__logStore || !window.__logStore.setHistory) throw new Error("没有 __logStore.setHistory");'
    + 'window.__logStore.setHistory(' + JSON.stringify(sid) + ',' + JSON.stringify(turns) + '); return 1;');
  /* 等到屏幕上真的出现正文再往下走；最多等 6 秒，超时就把当时的样子报出来，
   * 不静默继续 —— 否则后面 9 条断言全是拿空页面去比，红得莫名其妙。 */
  for (let i = 0; i < 30; i++) {
    const s = await state();
    if (s && s.body === true && s.hasToggle === true) return;
    await sleep(200);
  }
  const last = await state();
  throw new Error('seed 之后 6 秒内没画出正文/切换标记：' + JSON.stringify(last));
}

async function click(sel) {
  return cdp.eval(`var el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true;`);
}

async function main() {
  await boot();
  await seed();

  console.log('\n一、默认只显示正文');
  let s = await state();
  ok(s.ok, '页面可读');
  ok(s.body === true, '默认能看到回复正文', JSON.stringify(s));
  ok(s.think === false, '默认看不到思考内容（不占屏）', JSON.stringify(s));
  ok(s.hasToggle === true, '正文上挂了「可切换」标记', JSON.stringify(s));

  console.log('\n二、点一下 → 显示思考');
  const c1 = await click('.bubble.reasoningToggle');
  await sleep(400);
  s = await state();
  ok(c1, '点到了那条回复');
  ok(s.think === true, '点击后看到思考内容', JSON.stringify(s));
  ok(s.body === false, '思考显示时正文让位（不同时堆着）', JSON.stringify(s));
  ok(s.shownClass === true, '思考视图有自己的样式标记', JSON.stringify(s));

  console.log('\n三、再点一下 → 回到正文');
  const c2 = await click('.bubble.reasoningShown');
  await sleep(400);
  s = await state();
  ok(c2, '点到了思考块');
  ok(s.body === true && s.think === false, '切回正文', JSON.stringify(s));

  console.log('\n四、切到思考后发新消息 → 自动回到正文');
  await click('.bubble.reasoningToggle');
  await sleep(300);
  s = await state();
  ok(s.think === true, '先确认现在停在思考视图', JSON.stringify(s));
  await cdp.eval('window.__logStore && window.__logStore.pushPendingUser ? (window.__logStore.pushPendingUser({ text: "QA 新发的一句" }), 1) : 0;');
  await sleep(600);
  s = await state();
  ok(s.body === true, '发新消息后自动显示正文', JSON.stringify(s));
  ok(s.think === false, '发新消息后思考自动收起', JSON.stringify(s));

  console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
  try { await iso.stop(); } catch (e) {}
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => {
  console.error('[check-reasoning-toggle] 出错：', e && e.message ? e.message : e);
  try { await iso?.stop?.(); } catch (err) {}
  process.exit(1);
});

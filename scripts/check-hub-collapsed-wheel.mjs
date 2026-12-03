#!/usr/bin/env node
/**
 * 守卫：收起的工具柜**不许**吞掉滚轮 —— 滚轮必须落到外层聊天区。
 *
 * 【这条钉的现场（2026-11-22，主人自己找出根因）】
 *
 * 主人原话两连：
 *   ①「为什么鼠标停顿在【调用了 x 次工具】的柜子显示上时，有时候小幅滚动滚轮却滚不动？」
 *   ②「我发现，哪怕没展开柜子，鼠标停在标题上滚动时，柜子里面的内容也会上下滚动，
 *      这件事（是）屏幕上下文滚动不了的原因」—— 一针见血。
 *
 * 机制：`details.toolhub { overflow: hidden }` 本意只是裁圆角，但 overflow:hidden
 * 的元素**仍然是滚动容器**；而里面的 .hubBody 是 340px 封顶、内容真超高的。
 * 于是柜子本体 scrollHeight > clientHeight，滚轮落在柜门（summary）上时，
 * 滚动链第一站就把它吃掉了 —— 外层 #log 一格都动不了。
 * 柜子收起时更荒诞：内容都不显示，滚的却是「看不见的那层」。
 *
 * 【修法三层，这个脚本验后两层】
 *   1. CSS：details.toolhub 用 overflow: clip（裁切但不建滚动容器）；
 *   2. CSS：details.toolhub:not([open]) > .hubBody 关掉滚动能力；
 *   3. JS：LogView 的 fromInnerScroller 遇到「盒子所在 details 是关着的」直接放行。
 *
 * 断言（真浏览器 + CDP + 隔离实例）：
 *   A. 收起态：合成的 wheel 落在柜门 summary 上，#log 的 scrollTop 必须真的变化；
 *   B. 收起态：那一发 wheel 之后，柜子内部的 .hubBody.scrollTop 必须纹丝不动；
 *   C. 展开态：落在 hubBody 上的 wheel 仍然归 hubBody 自己（回归保护，别修 A 修坏 C）。
 *
 * 用法：node scripts/check-hub-collapsed-wheel.mjs
 */
import { startIsolated, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name + (extra ? '   ' + extra : '')); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

/** 铺足够多话，让 #log 真的能滚；再塞一个「收起 + 内容丰富」的柜子 */
const SEED = `
window.__hwSeed = function () {
  const turns = [];
  for (let i = 0; i < 10; i++) {
    turns.push({ role: 'user', text: '第 ' + (i + 1) + ' 句问题' });
    turns.push({ role: 'assistant', text: '第 ' + (i + 1) + ' 段回复：' + '这是一段用来撑高的正文。'.repeat(14) });
  }
  window.renderTurns(turns);
  return turns.length;
};
window.__hwBuildHub = function () {
  const log = document.getElementById('log');
  if (!log) return 'no-log';
  // 造一个和真实结构一致的柜子：details.toolhub > summary + div.hubBody > 很多行
  const old = document.getElementById('hwHub');
  if (old) old.remove();
  const d = document.createElement('details');
  d.id = 'hwHub';
  d.className = 'toolhub';
  d.open = false;                        // 收起态，正是主人报的那种
  const s = document.createElement('summary');
  s.textContent = '调用了 6 次工具';
  d.appendChild(s);
  const body = document.createElement('div');
  body.className = 'hubBody';
  for (let i = 0; i < 40; i++) {
    const row = document.createElement('div');
    row.className = 'hwRow';
    row.textContent = '工具输出第 ' + i + ' 行 —— ' + '占位内容'.repeat(6);
    row.style.cssText = 'padding:6px 10px;border-top:1px solid rgba(255,255,255,.06);font-size:12px';
    body.appendChild(row);
  }
  d.appendChild(body);
  /* 【插到中间，不是末尾】柜子挂在最后面时，「柜门可见」和「已经滚到底」是同一件事，
   * 往下滚那一发永远没有空间（scrollTop 已经 = max）—— 双向断言就假挂。
   * 放中间上下都有余量，才测得出两个方向。滚动链机制跟位置无关。 */
  const kids = log.children;
  const midIdx = Math.max(1, Math.floor(kids.length / 2));
  log.insertBefore(d, kids[midIdx] || null);
  return 'ok';
};
window.__hwState = function () {
  const log = document.getElementById('log');
  const d = document.getElementById('hwHub');
  const body = d && d.querySelector('.hubBody');
  const sum = d && d.querySelector('summary');
  /* 【注意】拿坐标必须用「相对视口 + 真的落在元素内」的点：
   * 无头窗口只有 750×485，#log 在 y=53..383 这一截；
   * 之前直接用 summary 的中心，收起的柜子在 #log 很下面、滚出视口了，
   * 那个坐标点到的是 footer —— wheel 落到 footer 上当然什么都不滚（探针自己骗自己）。 */
  const clip = (r) => {
    if (!r) return null;
    const lg = log ? log.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const top = Math.max(r.top, lg.top + 4);
    const bottom = Math.min(r.bottom, lg.bottom - 4, window.innerHeight - 4);
    if (bottom <= top) return { x: Math.round(r.left + r.width / 2), y: -1, visible: false };
    return { x: Math.round(Math.max(4, Math.min(window.innerWidth - 4, r.left + r.width / 2))), y: Math.round((top + bottom) / 2), visible: true };
  };
  return {
    logTop: log ? Math.round(log.scrollTop) : -1,
    logH: log ? Math.round(log.scrollHeight) : -1,
    logClient: log ? Math.round(log.clientHeight) : -1,
    /* 能滚到的最大 scrollTop —— 判「还有没有往下滚的余量」要用它 */
    logMax: log ? Math.round(log.scrollHeight - log.clientHeight) : -1,
    hubOpen: d ? !!d.open : null,
    bodyTop: body ? Math.round(body.scrollTop) : -1,
    bodyScrollable: body ? body.scrollHeight > body.clientHeight + 1 : null,
    sumRect: sum ? clip(sum.getBoundingClientRect()) : null,
    bodyRect: body ? clip(body.getBoundingClientRect()) : null,
    hitSum: (function () {
      const r = clip(sum && sum.getBoundingClientRect());
      if (!r || r.y < 0) return null;
      const el = document.elementFromPoint(r.x, r.y);
      return el ? (el.tagName + '.' + (el.className || '')) : null;
    })(),
    hitBody: (function () {
      const r = clip(body && body.getBoundingClientRect());
      if (!r || r.y < 0) return null;
      const el = document.elementFromPoint(r.x, r.y);
      return el ? (el.tagName + '.' + (el.className || '')) : null;
    })(),
    /* 命中的那个点是不是真的在 .hubBody 里面（内容区里还有 .hwRow 这些子元素，
     * 单看最内层的 className 会误判成「没命中」）。 */
    hitBodyInsideBody: (function () {
      const r = clip(body && body.getBoundingClientRect());
      if (!r || r.y < 0) return false;
      const el = document.elementFromPoint(r.x, r.y);
      return !!(el && body && body.contains(el));
    })(),
  };
};

/* 【2026-11-22 加·探针自检用】
 * 把某个元素滚到 #log 视口里「中间偏上」的位置，再返回状态。
 * 不这么做的话：滚轮滚一下、内容一挪，柜门就滑出视口了 —— clip() 只能
 * 保证坐标不越出 #log 的矩形，保证不了那个点上真有柜门，
 * 于是 wheel 发出去什么都不滚，探针误报「代码坏了」。 */
window.__hwCenter = function (sel, frac) {
  const log = document.getElementById('log');
  const el = document.querySelector(sel);
  if (!log || !el) return 'missing';
  const lr = log.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const want = lr.top + lr.height * (typeof frac === 'number' ? frac : 0.35);
  log.scrollTop += (er.top + er.height / 2) - want;
  return 'ok';
};
`;

let iso = null;
let cdp = null;

async function boot() {
  iso = await startIsolated();
  console.log('隔离实例 ' + iso.base + '（CDP ' + iso.cdpPort + '）');
  cdp = await connect({ port: iso.cdpPort });
  /**
   * 【2026-12-03 修·等到真首屏，别看「三件套到位」】
   *
   * 原来是 100×300ms 轮询 `#log 在 && sessionId 非空 && __logRoot 在`，
   * 三者齐了就往下跑。实测这个判据**太早**：`bootSessions → createSessionEx` 的收尾
   * 还没跑完，紧接着的 `logSetHistory(sid, [])` 会把刚铺上去的内容整体清掉。
   *
   * 取证方式（.tmp-inject/dbg-hub.mjs，1.6 秒内三次采样同一个 #log）：
   *   t=0     scrollHeight=970  scrollTop=640  childCount=7
   *   t=400ms scrollHeight=970  scrollTop=640  childCount=7
   *   t=1600ms scrollHeight=330  scrollTop=0    childCount=1   ← 被 logSetHistory([]) 清了
   *
   * 后果就是这条门禁时红时绿：铺完历史、柜子造好、logH 也确实 > logClient，
   * 可再隔一拍内容被清空 → 没有可滚空间 → 「往上滚」0→0 假挂。
   * 全量那次碰巧抢在清空之前跑完，就成了 16/0；单跑就变成 13/3。
   *
   * 换成共享判据 waitPageHome（屏幕上真有 ≥1 条 .msg 且连续两拍稳定）。
   */
  const homeOk = await waitPageHome(cdp, { label: 'check-hub-collapsed-wheel' });
  if (!homeOk) throw new Error('页面首屏 90 秒没就绪（不是产品问题；现场见上面的日志）');
  await cdp.eval(SEED + '\nreturn 1;');
}

/** 在指定坐标发一发真实的滚轮（CDP Input.dispatchMouseEvent，走的是浏览器的滚动链） */
async function wheelAt(x, y, deltaY) {
  /* 无头窗口里 wheel 必须先把指针挪过去（mouseMoved），再发 mouseWheel ——
   * 光发 mouseWheel 时 Chromium 仍然按「上次已知的指针位置」算滚动目标，
   * 实测直接发会落到上一次的位置上（本次就踩了：滚的是 footer）。 */
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel', x, y, deltaX: 0, deltaY, modifiers: 0,
  });
  await sleep(280);
}

async function main() {
  await boot();

  console.log('\n一、准备：长历史 + 一个「收起但内容超高」的柜子');
  const n = await cdp.eval('return window.__hwSeed();');
  ok(Number(n) === 20, '历史铺好了（20 条 turn）', 'n=' + n);
  const built = await cdp.eval('return window.__hwBuildHub();');
  ok(built === 'ok', '柜子造好了（收起态，内含 40 行）', String(built));

  let st = await cdp.eval('return window.__hwState();');
  ok(st.hubOpen === false, '柜子是收着的（就是主人报的那个状态）');
  ok(st.logH > st.logClient + 100, '#log 确实可滚（不然这条检查没意义）',
    'scrollHeight=' + st.logH + ' client=' + st.logClient);

  /* 先把柜门滚进视口 —— 柜子插在长历史中间，刚铺完时它还在视口外面，
   * 这个点上取矩形会是 y=-1。居中是后续所有取点的前提，所以放在断言之前。
   * 等一拍再居一次：React 提交之后布局还有一拍，第一次居中可能被后面的
   * 内容撑高挤偏。 */
  await cdp.eval('return window.__hwCenter("#hwHub > summary", 0.45);');
  await sleep(350);
  await cdp.eval('return window.__hwCenter("#hwHub > summary", 0.45);');
  await sleep(200);
  st = await cdp.eval('return window.__hwState();');
  ok(st.sumRect && st.sumRect.y > 0, '柜门在可视范围内', JSON.stringify(st.sumRect));

  console.log('\n二、收起态：滚轮落在柜门上，必须带动外层上下文');
  /**
   * 【2026-12-03 修·「往上滚」这条会因为没有上滚空间而假挂】
   *
   * 现场：复跑时 beforeUp.logTop=0 → afterUp.logTop=0，断言红「往上滚：外层聊天区真的滚了」。
   * 可这不是产品没滚，是**本来就没得往上滚** —— 此时 #log.scrollTop 已经是 0（顶到头了）。
   * 全量回归那次能过，是因为当时 __hwCenter 把 scrollTop 推到了 250，碰巧有余量。
   * 而 __hwCenter 的落点取决于柜子在历史里的位置和当时的布局，两个方向都可能。
   *
   * 「条件不成立」和「功能坏了」必须分开：
   * 先**主动造出上滚空间**（往下挪一段），再造不出就明说这一格验不了，而不是判红。
   * 判据也从「值变了」收紧成「变小了」（Δ<0），因为这才是「往更早的方向」。
   */
  const preUp = await cdp.eval(`return (function () {
    var log = document.getElementById('log');
    if (!log) return { err: 'no-log' };
    var max = log.scrollHeight - log.clientHeight;
    // 往上滚要有余量：先往下推一段（不超过 1/3 屏，免得柜门被推出视口）
    if (log.scrollTop < 80) {
      log.scrollTop = Math.min(max, 240);
    }
    window.__hwCenter('#hwHub > summary', 0.45);
    return { scrollTop: Math.round(log.scrollTop), max: Math.round(max) };
  })()`);
  await sleep(250);
  const before = await cdp.eval('return window.__hwState();');
  ok(before.sumRect && before.sumRect.visible === true,
    '柜门这次真的在可视区里（坐标不会落到 footer 上）', JSON.stringify(before.sumRect));
  /* 空间不足时明说「这一格验不了」，不能假装通过、也不该判产品红 */
  const canScrollUp = Number(before.logTop) > 0;
  ok(canScrollUp, '上滚前确实有可回退的空间（否则这一格验不了）',
    'logTop=' + before.logTop + ' 造空间结果=' + JSON.stringify(preUp));
  if (canScrollUp) {
    await wheelAt(before.sumRect.x, before.sumRect.y, -120);   // 往上滚（看更早的内容）
    const afterUp = await cdp.eval('return window.__hwState();');
    ok(afterUp.logTop < before.logTop,
      '往上滚：外层聊天区真的滚了（且往「更早」的方向）',
      before.logTop + ' → ' + afterUp.logTop + '（Δ=' + (afterUp.logTop - before.logTop) + '）');
    ok(afterUp.bodyTop === 0,
      '收起态柜子内部纹丝不动（主人报的「柜子里面的内容也滚」已修）',
      'bodyTop=' + afterUp.bodyTop);
  }

  /* 上滚之后柜门往下挪了，可能已经滑出视口 —— 重新居中再发第二发，
   * 否则第二发落在空气上，会假挂（第一次跑就是这个原因）。 */
  await cdp.eval(`return (function () {
    var log = document.getElementById('log');
    if (log) {
      var max = log.scrollHeight - log.clientHeight;
      // 往下滚要有余量：滚到底就再滚不动了（同上，另一半假挂）
      if (log.scrollTop > max - 80) log.scrollTop = Math.max(0, max - 240);
    }
    window.__hwCenter('#hwHub > summary', 0.45);
    return 1;
  })()`);
  await sleep(250);
  const mid = await cdp.eval('return window.__hwState();');
  ok(mid.sumRect && mid.sumRect.visible === true && /SUMMARY/.test(String(mid.hitSum || '')),
    '下滚前柜门仍在视口内，且坐标真的命中柜门', 'hit=' + mid.hitSum);
  const canScrollDown = Number(mid.logTop) < Number(mid.logMax);
  ok(canScrollDown, '下滚前确实还有往下滚的余量（否则这一格验不了）',
    'logTop=' + mid.logTop + ' / max=' + mid.logMax);
  if (canScrollDown) {
    await wheelAt(mid.sumRect.x, mid.sumRect.y, 120);          // 往下滚
    const afterDown = await cdp.eval('return window.__hwState();');
    ok(afterDown.logTop > mid.logTop, '往下滚：外层聊天区也滚了（双向都通）',
      mid.logTop + ' → ' + afterDown.logTop);
    ok(afterDown.bodyTop === 0, '往下滚时柜子内部仍然不动', 'bodyTop=' + afterDown.bodyTop);
  }

  console.log('\n三、展开态回归：柜子开着时，滚轮该归柜子自己');
  await cdp.eval('(function(){var d=document.getElementById("hwHub");d.open=true;return 1;})();');
  await sleep(300);
  /* 展开后柜子会变高、位置挪动，先把内容区滚进视口再取点 */
  await cdp.eval('return window.__hwCenter("#hwHub > .hubBody", 0.45);');
  await sleep(250);
  const open1 = await cdp.eval('return window.__hwState();');
  ok(open1.hubOpen === true, '柜子已展开');
  ok(open1.bodyScrollable === true, '展开后 hubBody 是可滚的（限高生效）',
    'scrollH>clientH');
  if (open1.bodyRect && open1.bodyScrollable) {
    ok(open1.hitBodyInsideBody === true,
      '展开后坐标真的落在柜子内容区里', 'hit=' + open1.hitBody);
    await wheelAt(open1.bodyRect.x, open1.bodyRect.y, 100);
    const open2 = await cdp.eval('return window.__hwState();');
    ok(open2.bodyTop > open1.bodyTop,
      '落在柜子内容区上滚 → 柜子内部自己滚（没被外层抢走）',
      open1.bodyTop + ' → ' + open2.bodyTop);
  }

  console.log('\n── 收起柜子的滚轮：' + pass + ' 过 / ' + fail + ' 挂 ──');
  /**
   * 【2026-12-03 修·收尾没干净不许把 16/0 全过判成红】
   *
   * 全量回归里这条红了，日志是：
   *   ── 收起柜子的滚轮：16 过 / 0 挂 ──
   *   探针自己挂了：Error: 调试浏览器没退干净（端口 55345 还在听）
   * 也就是说**产品一条都没挂**，红的是收尾这一步。`iso.stop()` 抛错会一路冒到
   * main().catch 的 `process.exit(1)`，把环境问题算成了产品问题。
   * （同一个坑在 check-ask-approval 上也踩过，已修。）
   *
   * 但也不能静默吞掉：收尾没干净会攒临时目录、还占着端口影响下一个门禁。
   * 所以降到 console.warn 明写出来，退出码仍由断言决定。
   */
  try {
    await iso.stop();
  } catch (e) {
    console.warn('  [warn] 收实例没干净（不影响上面的断言结论，但要留意下一条门禁）：'
      + (e && e.message ? e.message : e));
  }
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => {
  console.error('探针自己挂了：' + (e && e.stack || e));
  try { if (iso) await iso.stop(); } catch {}
  process.exit(1);
});

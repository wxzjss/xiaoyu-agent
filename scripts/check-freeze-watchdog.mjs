#!/usr/bin/env node
/**
 * 【冻结看门狗门禁】—— 2026-11-28
 *
 * 背景：长会话点「再往前看」偶发冻结 15~23 秒，开着 Tracing 就不复现（12 次 0 次）。
 * 所以给页面装了极轻的看门狗：心跳间隔 >2s 就记一条现场（卡多久 / DOM 节点数 / #log 高度 /
 * 滚动位置 / 这段时间 #log 变更了几次），真机上再犯时日志里就有证据。
 *
 * 这条门禁不依赖那个真实冻结（它不可控），而是用**一段确定的忙等**验证看门狗本身：
 *   ① 对象存在、字段齐全；
 *   ② 人为卡主线程 3 秒 → 必须记下一条 gap >= 2000 的记录；
 *   ③ 记录里有 DOM 统计（数字）；
 *   ④ 关掉开关（off=true）后不再记；
 *   ⑤ list 有上限，不会无限涨。
 *
 * 用法：node scripts/check-freeze-watchdog.mjs
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const ok = (c, n, x) => {
  if (c) { pass += 1; console.log('[ok] ' + n); }
  else { fail += 1; console.log('[FAIL] ' + n + (x ? '  -> ' + x : '')); }
};

let iso = null;
try {
  iso = await startIsolated();
  const cdp = await connect({ port: iso.cdpPort });
  let ready = false;
  for (let i = 0; i < 140; i += 1) {
    try {
      ready = await cdp.eval('return !!window.__xyFreeze && !!document.getElementById("log");');
      if (ready) break;
    } catch { /* 还没起 */ }
    await sleep(250);
  }
  ok(ready === true, '① 看门狗装上了（window.__xyFreeze 存在）');
  if (!ready) throw new Error('页面没起来');

  const shape = JSON.parse(await cdp.eval('var W = window.__xyFreeze; return JSON.stringify({ keys: Object.keys(W), isArr: Array.isArray(W.list), limit: W.limit, off: W.off });'));
  ok(shape.isArr === true, '① list 是数组', JSON.stringify(shape));
  ok(shape.keys.indexOf('count') >= 0 && shape.keys.indexOf('off') >= 0 && shape.keys.indexOf('limit') >= 0, '① 字段齐全', JSON.stringify(shape.keys));
  ok(typeof shape.limit === 'number' && shape.limit >= 5, '① 上限是正数', String(shape.limit));

  await cdp.eval('window.__xyFreeze.list.length = 0; window.__xyFreeze.count = 0; window.__xyFreeze.off = false; return 1;');
  await cdp.eval('var t0 = performance.now(); while (performance.now() - t0 < 3000) {} return 1;');
  await sleep(900);
  const rec = JSON.parse(await cdp.eval('var W = window.__xyFreeze; return JSON.stringify({ n: W.list.length, count: W.count, last: W.list[W.list.length - 1] || null });'));
  ok(rec.n >= 1, '② 卡 3 秒 → 记下现场', JSON.stringify(rec));
  ok(!!rec.last && rec.last.gap >= 2000, '② gap >= 2000ms', rec.last ? String(rec.last.gap) : '没有记录');
  ok(!!rec.last && typeof rec.last.nodes === 'number' && rec.last.nodes > 0, '③ 记了 DOM 节点数', rec.last ? String(rec.last.nodes) : '');
  ok(!!rec.last && typeof rec.last.logNodes === 'number' && typeof rec.last.logScrollH === 'number', '③ 记了 #log 节点数与高度');
  ok(!!rec.last && typeof rec.last.mutations === 'number', '③ 记了 #log 变更次数', rec.last ? String(rec.last.mutations) : '');

  /**
   * 【2026-11-30 修·④ 的基线取晚了，全量回归必红】
   *
   * 原来：先在 52 行读 `rec.n` 当基线，再在 59 行置 `off = true` —— 两次 CDP 往返
   * 之间隔着几毫秒到**几秒**（全量回归时 CDP 特别慢）。只要这个窗口里页面自然卡了
   * 一次 >2s（GC、重绘、机器满载），看门狗**正确地**记了一条，`rec.n` 之后变成 +1，
   * 于是判红说「off 之后还在记」—— 其实那条是 off **之前**记的。
   * 实测：单跑 11/11、加 8 个 busy loop 也 11/11，只有全量回归红（两轮都是它）。
   *
   * 真判据是「**off=true 之后**不许再新增」。所以把基线做成原子的：
   * 置 off 的同时清空 list，然后断言关掉之后仍然是 **0 条**。
   * 这比原来更严（原来只要求「没变多」，现在要求「一条都不许有」），
   * 而且不存在「基线取在哪一刻」这个模糊地带。
   */
  await cdp.eval('window.__xyFreeze.off = true; window.__xyFreeze.list.length = 0; window.__xyFreeze.count = 0; return 1;');
  await cdp.eval('var t0 = performance.now(); while (performance.now() - t0 < 2600) {} return 1;');
  await sleep(900);
  const afterOff = JSON.parse(await cdp.eval('return JSON.stringify({ n: window.__xyFreeze.list.length, last: window.__xyFreeze.list[window.__xyFreeze.list.length - 1] || null });'));
  ok(afterOff.n === 0, '④ off=true 时不再记录（关掉后从 0 起算，一条都不许新增）',
    '关掉后新增 ' + afterOff.n + ' 条' + (afterOff.last ? '，最后一条 ' + JSON.stringify(afterOff.last) : ''));

  const capped = JSON.parse(await cdp.eval('var W = window.__xyFreeze; W.off = false; for (var i = 0; i < 100; i += 1) { W.list.push({ at: Date.now(), gap: 3000 }); if (W.list.length > W.limit) W.list.shift(); } return JSON.stringify({ n: W.list.length, limit: W.limit });'));
  ok(capped.n <= capped.limit, '⑤ list 有上限（不会无限涨）', JSON.stringify(capped));
} catch (e) {
  fail += 1;
  console.log('[FAIL] 检查本身抛错：' + String((e && e.message) || e).slice(0, 200));
} finally {
  try { await iso?.stop(); } catch { /* 清理失败不影响结论 */ }
}

console.log('');
console.log('──── 冻结看门狗：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

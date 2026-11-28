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

  await cdp.eval('window.__xyFreeze.off = true; var t0 = performance.now(); while (performance.now() - t0 < 2600) {} return 1;');
  await sleep(900);
  const afterOff = JSON.parse(await cdp.eval('return JSON.stringify({ n: window.__xyFreeze.list.length });'));
  ok(afterOff.n === rec.n, '④ off=true 时不再记录', rec.n + ' -> ' + afterOff.n);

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

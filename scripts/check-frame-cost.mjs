#!/usr/bin/env node
/**
 * 【帧耗时门禁】—— 2026-11-28，FR-06 / B1-4 的前端一半（计划书里标「待补」的那条）
 *
 * 为什么要有它：主人的核心抱怨是「长对话一打字就一顿一顿」。可之前**一个数都没有** ——
 * 「帧耗时随字数线性涨」「卡顿跟历史条数有关」都只是感觉，改完也没法证明变好。
 * 这条门禁把「一次重画花了多少毫秒」变成可读的数：src-ui/LogView.jsx 在 render 开始
 * 记 t0、DOM 提交后算 dt，写进 window.__xyFrameCost（只观测，不改渲染）。
 *
 * 两层：
 *   A. 源码级（永远生效）：LogView 里那套打点还在，没被谁顺手删掉；
 *   B. 真机（bundle 重建之后生效）：发一轮消息，读 window.__xyFrameCost 的数。
 *      当前 public/ui/log.bundle.js 如果还没重建（源码改了但 bundle 是旧的），
 *      这一层会**明确跳过**并说明原因 —— 不假装通过，也不假装失败。
 *
 * 验什么：
 *   ① 打点形状对（last / avg / max / n / rows / hist / reset），不是空壳；
 *   ② 真发一轮消息后帧数够（n ≥ 3）、行数对得上（rows ≥ 3）；
 *   ③ 单帧不炸：avg ≤ 16ms、max ≤ 60ms；
 *   ④ 打点不影响功能：屏幕上真有字；
 *   ⑤ 打点可清零（门禁能重复跑）。
 *
 * 用法：node scripts/check-frame-cost.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

/* ── A. 源码级 ── */
const logViewSrc = readFileSync(join(ROOT, 'src-ui', 'LogView.jsx'), 'utf8');
ok(/__xyFrameCost/.test(logViewSrc), 'A1 LogView 里有帧耗时打点');
ok(/useLayoutEffect\(\(\) => \{[\s\S]{0,2000}?__xyFrameCost/.test(logViewSrc), 'A2 打点挂在 DOM 提交之后（useLayoutEffect）');
ok(/只观测|不改渲染|打点失败/.test(logViewSrc), 'A3 源码里写明「只观测、不改渲染」的边界');
ok(!/__xyFrameCost[\s\S]{0,80}?setState|__xyFrameCost[\s\S]{0,80}?dispatch/.test(logViewSrc), 'A4 打点没有反过来驱动状态');

const bundlePath = join(ROOT, 'public', 'ui', 'log.bundle.js');
let bundleWired = false;
try { bundleWired = readFileSync(bundlePath, 'utf8').includes('__xyFrameCost'); } catch { bundleWired = false; }

if (!bundleWired) {
  console.log('[--] 跳过真机层：public/ui/log.bundle.js 里还没有打点（源码已改，bundle 还没重建）');
  console.log('     重建后这条门禁会自动开始量：npm run build:ui');
  console.log('');
  console.log('──── 帧耗时（FR-06）：' + pass + ' 过 / ' + fail + ' 挂（真机层待 bundle 重建）────');
  process.exit(fail ? 1 : 0);
}

/* ── B. 真机 ── */
let iso = null;
let cdp = null;
try {
  iso = await startIsolated();
  cdp = await connect({ port: iso.cdpPort });
  let ready = false;
  for (let i = 0; i < 140; i += 1) {
    try {
      ready = await cdp.eval('return typeof window.runTurn === "function" && !!document.getElementById("log");');
      if (ready) break;
    } catch { /* 还没起 */ }
    await sleep(250);
  }
  ok(ready === true, '① 隔离实例页面就绪');
  if (!ready) throw new Error('页面没起来');

  const shape = await cdp.eval('var c = window.__xyFrameCost; return JSON.stringify(c ? { has: true, keys: Object.keys(c), reset: typeof c.reset === "function" } : { has: false });');
  const sh = JSON.parse(shape);
  ok(sh.has === true, '① 打点对象存在（window.__xyFrameCost）', shape);
  ok(['last', 'avg', 'max', 'n', 'rows', 'hist'].every((k) => sh.keys.indexOf(k) >= 0), '① 字段齐全', JSON.stringify(sh.keys));
  ok(sh.reset === true, '① 可清零（reset 是函数）');

  /* 等首屏行数出来再发：刚连上时 store 还没把会话灌进内存，runTurn 会静默失败。 */
  for (let i = 0; i < 60; i += 1) {
    const rows0 = await cdp.eval('return window.__xyFrameCost ? window.__xyFrameCost.rows : 0;');
    if (rows0 > 0) break;
    await sleep(250);
  }
  await sleep(1200);
  await cdp.eval('window.__xyFrameCost.reset(); window.__qaDone = 0; window.__qaErr = null; return 1;');

  /* 【2026-11-30 改·一轮「一句话」已经画不出 3 帧了，这是好事】
   *
   * 原脚本只发一句「帧耗时探针一句」。2026-11-30 把真增量接上之后
   * （public/index.html 的 text/reasoning 先走 applyLiveDelta，对得上就不拉快照），
   * 一句话只有一次重画 → n=1、hist=1，于是 ②③ 判红。
   *
   * 实测对比（同一台机、同一 bundle 之外唯一变量就是接线）：
   *   接线前 n≥3 全绿；接线后 n=1。
   * 也就是说 **红的不是性能退步，是「重画变少了」** —— 正是增量的目的。
   * 但「分布样本」这个断言本身没毛病：1 个样本确实算不出分布。
   *
   * 所以不降低门槛（n≥3 是对的），改成**显式制造多次重画**：
   *   连发 3 轮消息。每轮至少 1 次重画，还各自带工具/思考的开合，
   *   样本就自然够 3 个了，量的仍然是「真重画」而不是靠全量快照刷出来的假帧。
   */
  await cdp.eval(`
    window.__qaTurnsP = [];
    (function fire(n) {
      if (n <= 0) { window.__qaDone = 1; return; }
      window.__qaTurnsP.push(window.runTurn({ text: '帧耗时探针第 ' + (4 - n) + ' 句' }));
      setTimeout(function () { fire(n - 1); }, 1500);
    })(3);
    return 1;
  `);
  await cdp.eval('window.__qaTurnsP[0].then(function(){}, function(e){ window.__qaErr = String(e && e.message || e); }); return 1;');

  let m = null;
  for (let i = 0; i < 220; i += 1) {
    await sleep(250);
    try {
      const j = await cdp.eval('var c = window.__xyFrameCost; return JSON.stringify({ n: c.n, avg: c.avg, max: c.max, last: c.last, rows: c.rows, hist: c.hist.length });');
      m = JSON.parse(j);
      const dj = JSON.parse(await cdp.eval('return JSON.stringify({ done: window.__qaDone || 0, err: window.__qaErr || null });'));
      if (dj.err) console.log('  [--] runTurn 报错：' + dj.err);
      if ((m.n >= 3 && m.rows >= 3) || dj.err) break;
    } catch { /* 页面忙 */ }
  }
  ok(!!m && m.n >= 3, '② 一轮消息后记到了足够多的帧（n ≥ 3）', m ? JSON.stringify(m) : '没读到');
  ok(!!m && m.rows >= 3, '② 行数与屏幕内容对得上（rows ≥ 3）', m ? String(m.rows) : '');
  ok(!!m && m.avg <= 16, '③ 平均帧耗时 ≤ 16ms', m ? m.avg + 'ms' : '');
  ok(!!m && m.max <= 60, '③ 最慢一帧 ≤ 60ms', m ? m.max + 'ms' : '');
  ok(!!m && m.hist >= 3, '③ 分布样本够（hist ≥ 3）', m ? String(m.hist) : '');

  const rendered = await cdp.eval('var log = document.getElementById("log"); var txt = String((log && log.innerText) || "").trim(); return JSON.stringify({ textLen: txt.length, rows: window.__xyFrameCost.rows });');
  const rd = JSON.parse(rendered);
  ok(rd.textLen >= 10, '④ 打点不影响功能：屏幕上真有字', rendered);

  await cdp.eval('window.__xyFrameCost.reset(); return 1;');
  const cleared = await cdp.eval('var c = window.__xyFrameCost; return JSON.stringify({ n: c.n, max: c.max });');
  const cl = JSON.parse(cleared);
  ok(cl.n === 0 && cl.max === 0, '⑤ reset 之后归零（门禁可重复跑）', cleared);

  if (m) console.log('\n帧耗时读数：n=' + m.n + ' avg=' + m.avg + 'ms max=' + m.max + 'ms rows=' + m.rows);
} catch (e) {
  fail += 1;
  console.log('[FAIL] 检查本身抛错：' + String((e && e.message) || e).slice(0, 200));
} finally {
  try { await iso?.stop(); } catch { /* 清理失败不影响结论 */ }
}

console.log('');
console.log('──── 帧耗时（FR-06）：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

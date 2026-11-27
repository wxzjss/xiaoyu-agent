#!/usr/bin/env node
/**
 * 目录体检不阻塞门禁（src/state-sweep.mjs）
 *
 * ── 这条门禁防的是「同一个病第三次」──────────────────────
 * boot-lag 在 diag.log 里留下过三条实锤，一次比一次修得表面：
 *
 *   2026-11-07  `[boot-lag] 启动第 XXXms 卡了 16~35 秒`
 *               原来同步跑在开服之前 → 改成 setImmediate
 *   2026-11-13  `[boot-lag] 启动第 11576ms 卡了 11326ms`
 *               setImmediate 只让一拍，窗口还没画就跑 → 改成 setTimeout 30 秒
 *   2026-11-26  `[boot-lag] 启动第 41280ms 卡了 10358ms`
 *               30 秒后照样是**同步 statSync 走完 3.8 万个文件**
 *               火焰图：runReport/healthReport/dirStats/walk 各 9816ms
 *
 * 三次改的都是「什么时候跑」，没有一次动过「怎么跑」。
 * 这正是 MEMORY.md 那条：**「挪到 setImmediate」不等于异步**，
 * 判据是函数体里有没有长同步 IO。
 *
 * ── 这条门禁怎么判 ──────────────────────────────────────
 * 1. `startHealthWatch` 的函数体里**不许出现 healthReport() 同步调用**
 * 2. `healthReportAsync` 必须真的用 fsp（异步 fs）
 * 3. 实测：异步版跑真实 .state 时，事件循环最大卡顿必须 < 300ms
 *    （改前是 10358ms；86ms 是实测值，留 3 倍余量）
 * 4. 同步版 healthReport 仍然存在（CLI/门禁要用），但只能被非启动路径调
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);

let pass = 0;
const fails = [];
const ok = (c, n, x = '') => {
  if (c) { pass++; console.log('  ✅ ' + n); }
  else { fails.push(n + (x ? ' :: ' + x : '')); console.log('  ❌ ' + n + (x ? ' :: ' + x : '')); }
};

const src = await fsp.readFile(path.join(ROOT, 'src', 'state-sweep.mjs'), 'utf8');

/* ═══ 1. startHealthWatch 里不许同步体检 ═══ */
console.log('\n[1] 启动路径不许同步体检');
const watchBody = (() => {
  const i = src.indexOf('export function startHealthWatch');
  if (i < 0) return '';
  /* 粗暴切到下一个 export 或文件尾 */
  const rest = src.slice(i);
  const j = rest.indexOf('\nexport ', 10);
  return j > 0 ? rest.slice(0, j) : rest;
})();
ok(watchBody.length > 0, '找到 startHealthWatch 函数体');
ok(!/await\s+healthReport\s*\(|=\s*healthReport\s*\(/.test(watchBody.replace(/healthReportAsync/g, 'HRA')),
  'startHealthWatch 里没有调用同步版 healthReport()',
  '函数体里出现了同步调用');
ok(/healthReportAsync/.test(watchBody), 'startHealthWatch 用的是异步版');

/* ═══ 2. 异步版真的用 fsp ═══ */
console.log('\n[2] 异步版必须真异步');
const asyncBody = (() => {
  const i = src.indexOf('export async function healthReportAsync');
  if (i < 0) return '';
  const rest = src.slice(i);
  const j = rest.indexOf('\n/** 同步版', 10);
  return j > 0 ? rest.slice(0, j) : rest.slice(0, 8000);
})();
ok(asyncBody.length > 0, '找到 healthReportAsync');
ok(/fsp\.readdir|fsp\.stat/.test(asyncBody), '用了 fsp.readdir / fsp.stat（不是 Sync 版）');
ok(/setImmediate/.test(asyncBody), '批间让出事件循环（setImmediate）');
ok(/budgetMs/.test(asyncBody), '有超时预算（量不完就提前收工，别无限拖）');
ok(!/\bfs\.statSync\b/.test(asyncBody), '异步版里没有 statSync');

/* ═══ 3. 实测卡顿 ═══ */
console.log('\n[3] 实测：事件循环最大卡顿 < 300ms');
const mod = await import(new URL('../src/state-sweep.mjs', import.meta.url).href);
ok(typeof mod.healthReportAsync === 'function', 'healthReportAsync 已导出');

const t0 = Date.now();
let maxLag = 0;
let last = Date.now();
const timer = setInterval(() => {
  const n = Date.now();
  maxLag = Math.max(maxLag, n - last - 50);
  last = n;
}, 50);
let h = null;
try { h = await mod.healthReportAsync({ budgetMs: 60_000 }); } catch (e) { /* 下面判 */ }
clearInterval(timer);
ok(!!h, '异步体检跑得通', h ? '' : '抛异常了');
const took = Date.now() - t0;
console.log(`     （真实 .state：${took}ms，${h ? h.stateFiles : '?'} 个文件，最大卡顿 ${maxLag}ms）`);
ok(maxLag < 300, '最大卡顿 < 300ms（改前 10358ms）', '实测 ' + maxLag + 'ms');
ok(h && typeof h.stateMB === 'number', '返回结构里有 stateMB');
ok(h && Array.isArray(h.items), '返回结构里有 items');

/* ═══ 4. 同步版仍然在（给 CLI 用），但启动路径没碰它 ═══ */
console.log('\n[4] 同步版保留但隔离');
ok(/export function healthReport\b/.test(src), '同步版 healthReport 仍然导出（CLI/门禁要用）');

/* 全仓查：还有谁在启动路径上调同步版 */
const srcFiles = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const fp = path.join(d, e.name);
    if (e.isDirectory()) { walk(fp); continue; }
    if (/\.mjs$/.test(e.name)) srcFiles.push(fp);
  }
})(path.join(ROOT, 'src'));
const callers = [];
for (const f of srcFiles) {
  if (f.endsWith('state-sweep.mjs')) continue;
  const t = fs.readFileSync(f, 'utf8');
  if (/healthReport\s*\(/.test(t) && !/healthReportAsync/.test(t)) {
    callers.push(path.basename(f));
  }
}
ok(callers.length === 0, '没有别的模块调同步版 healthReport', callers.length ? '还在这调: ' + callers.join(', ') : '');

console.log('');
if (fails.length) {
  console.log(`❌ ${fails.length} 条没过：`);
  for (const f of fails) console.log('   · ' + f);
  process.exit(1);
}
console.log(`✅ 全部通过（${pass} 条）`);
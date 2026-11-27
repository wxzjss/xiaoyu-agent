#!/usr/bin/env node
/**
 * 【首字延迟 / 整轮耗时打点】—— 2026-11-27，B1-4 的后端一半
 *
 * 为什么先量这个：主人对「慢」的感受几乎全部来自**第一句正文出现之前**那段等待。
 * 以前只有 modelMs（整轮模型耗时），把「她在想」和「活多」混成一个数，优化无从下手。
 *
 * 验什么：
 *   ① 指标函数真的写出 t:'turn-latency' 一行，字段是 firstTextMs / totalMs / outcome / sessionId；
 *   ② 开关 XIAOYU_LATENCY_METRICS=0 时一条都不写；
 *   ③ 接线：server.mjs 的唯一漏斗（appendLiveCache）里——
 *      第一次有字正文时记 live.firstTextMs；轮末（done/aborted/error）只记一次 noteTurnLatency；
 *   ④ 真机：隔离实例跑一轮 → 指标文件里**真有一条** turn-latency，且 firstTextMs/totalMs 是数；
 *   ⑤ 打点失败绝不影响推流（代码里整段包在 try/catch，源级断言）。
 *
 * 用法：node scripts/check-turn-latency.mjs
 */
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const DATA = mkdtempSync(join(tmpdir(), 'xy-latency-'));
mkdirSync(join(DATA, '.state'), { recursive: true });
const oldData = process.env.MINI_AGENT_DATA;
process.env.MINI_AGENT_DATA = DATA;
const METRICS = join(DATA, '.state', 'harness-metrics.jsonl');
const readRows = () => {
  try {
    return readFileSync(METRICS, 'utf8').split(String.fromCharCode(10)).filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
};

try {
  const T = await import(pathToFileURL(join(ROOT, 'src', 'harness', 'telemetry.mjs')).href + '?t=' + Date.now());

  /* ① 写一条 */
  T.noteTurnLatency({ sessionId: 'ck-lat', firstTextMs: 1234, totalMs: 5678, outcome: 'done' });
  await sleep(120);
  const rows = readRows();
  const row = rows.find((r) => r.t === 'turn-latency');
  ok(!!row, '① 写出了一条 t:turn-latency');
  ok(row && row.sessionId === 'ck-lat' && row.firstTextMs === 1234 && row.totalMs === 5678 && row.outcome === 'done',
    '① 四个字段都在且值正确', JSON.stringify(row));
  ok(row && typeof row.at === 'number' && row.at > 0, '① 带时间戳 at');

  /* ② 开关关掉 → 一条不写 */
  const before = readRows().length;
  process.env.XIAOYU_LATENCY_METRICS = '0';
  T.noteTurnLatency({ sessionId: 'ck-lat', firstTextMs: 1, totalMs: 2, outcome: 'done' });
  await sleep(120);
  const after = readRows().length;
  ok(after === before, '② XIAOYU_LATENCY_METRICS=0 时一条都不写', before + ' → ' + after);
  delete process.env.XIAOYU_LATENCY_METRICS;

  /* ③ 接线（源级）：漏斗里记首字 + 轮末只记一次 + 整段包 try/catch */
  const srv = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
  ok(/firstTextMs\s*=/.test(srv) && /ev\.type === 'text'/.test(srv), '③ 漏斗里第一次正文时记 firstTextMs');
  ok(/noteTurnLatency\s*\(/.test(srv), '③ 漏斗里真的调了 noteTurnLatency');
  ok(/_latencyLogged/.test(srv) && /done' \|\| ev\.type === 'aborted' \|\| ev\.type === 'error'/.test(srv),
    '③ 轮末（done/aborted/error）只记一次');
  ok(/try \{\s*\n\s*if \(live && ev\) \{[\s\S]{0,900}?catch \{ \/\* 打点失败绝不影响直播推流/.test(srv),
    '③ 打点整段包在 try/catch（失败不影响推流）');
  ok(/export function noteTurnLatency/.test(readFileSync(join(ROOT, 'src', 'harness', 'telemetry.mjs'), 'utf8')),
    '③ telemetry 导出 noteTurnLatency');
} catch (e) {
  fail += 1;
  console.log('[FAIL] 单元部分抛错：' + String((e && e.message) || e).slice(0, 160));
}

/* ④ 真机：隔离实例跑一轮 → 指标里真有一条 */
let iso = null, cdp = null;
try {
  iso = await startIsolated();
  cdp = await connect({ port: iso.cdpPort });
  let ready = false;
  for (let i = 0; i < 120; i += 1) {
    try { ready = await cdp.eval('return !!document.getElementById("log") && !!window.sessionId;'); if (ready) break; } catch {}
    await sleep(250);
  }
  ok(ready === true, '④ 隔离实例页面就绪');
  if (ready) {
    await cdp.eval('window.__latP = window.runTurn({ text: "延迟探针一句" }); return 1;');
    const mFile = join(iso.dataDir, '.state', 'harness-metrics.jsonl');
    let found = null;
    for (let i = 0; i < 120; i += 1) {
      try {
        const txt = readFileSync(mFile, 'utf8');
        const line = txt.split(String.fromCharCode(10)).filter(Boolean).reverse()
          .map((l) => { try { return JSON.parse(l); } catch { return null; } })
          .find((r) => r && r.t === 'turn-latency');
        if (line) { found = line; break; }
      } catch { /* 还没落盘 */ }
      await sleep(250);
    }
    ok(!!found, '④ 真跑一轮后指标文件里有一条 turn-latency');
    ok(!!found && Number(found.firstTextMs) > 0, '④ firstTextMs 是正数（真的量到了首字）', found ? String(found.firstTextMs) : '没记到');
    ok(!!found && Number(found.totalMs) >= Number(found.firstTextMs), '④ totalMs ≥ firstTextMs（量纲正确）', found ? JSON.stringify(found) : '');
  }
} catch (e) {
  fail += 1;
  console.log('[FAIL] 真机部分抛错：' + String((e && e.message) || e).slice(0, 160));
} finally {
  try { await iso?.stop(); } catch {}
  if (oldData === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = oldData;
  try { rmSync(DATA, { recursive: true, force: true }); } catch {}
}

console.log('');
console.log('──── 首字延迟 / 整轮耗时打点：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

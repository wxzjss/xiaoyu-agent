#!/usr/bin/env node
/**
 * 【布局冻结探针】—— 2026-11-28
 *
 * 为什么要有它：长会话里点「再往前看」偶发冻结 15~23 秒（隔离复现率约 1/3）。
 * 已经查清：不是脚本（Script 38ms），是**一次布局吃掉 17 秒**（Layout 17045ms，LayoutCount 只有 4）。
 * 但 DOM 不大（2543 节点）、没有超长 token、手动触发一次重排只要 9.3ms ——
 * 所以要用 Tracing 的失效追踪抓「那次布局到底因为什么被判定要重排、涉及哪些节点」。
 *
 * 重要经验：**开着 Tracing 反而不复现**（12 次里 0 次；不开时约 1/3）。
 * 所以这个工具平时不用跑；等冻结在真机/隔离里再现时，用它把现场数据（失效原因 + 节点）一次取回。
 *
 * 用法：
 *   node scripts/probe-layout-freeze.mjs                  # 3 次，冻结阈值 1000ms
 *   node scripts/probe-layout-freeze.mjs --runs=6 --freeze=300
 *
 * 会话来源：主人真实会话（只读），注入临时目录副本；跑完临时目录删除。
 */
import { startIsolated } from './_test-instance.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const FREEZE_MS = Number((process.argv.find((a) => a.startsWith('--freeze=')) || '').split('=')[1]) || 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ATTEMPTS = Number((process.argv.find((a) => a.startsWith('--runs=')) || '').split('=')[1]) || 3;

async function openWs(port) {
  const list = await fetch('http://127.0.0.1:' + port + '/json/list').then((r) => r.json());
  const page = (list || []).find((p) => p.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let id = 0;
  const pending = new Map();
  const handlers = new Map();
  ws.addEventListener('message', (ev) => {
    let m = null;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result);
      return;
    }
    if (m.method && handlers.has(m.method)) { for (const fn of handlers.get(m.method)) fn(m.params || {}); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const on = (method, fn) => { if (!handlers.has(method)) handlers.set(method, new Set()); handlers.get(method).add(fn); };
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: '(async () => { ' + expr + ' })()', awaitPromise: true, returnByValue: true });
    if (r && r.exceptionDetails) throw new Error(String((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text).slice(0, 200));
    return r && r.result ? r.result.value : undefined;
  };
  return { send, on, eval: evalJs, close: () => ws.close() };
}

const SESSION_DIR = join(homedir(), 'AppData', 'Roaming', '\u5c0f\u9c7cAgent', 'data', '.state', 'sessions');
const SESSION_ID = 'smwcwq8lbz3ly';
const raw = JSON.parse(readFileSync(join(SESSION_DIR, SESSION_ID + '.json'), 'utf8'));
raw.title = '\u957f\u4f1a\u8bdd\u538b\u6d4b \u00b7 ' + (raw.messages || []).length + ' \u6761';
raw.updatedAt = Date.now();

for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
  const iso = await startIsolated();
  try {
    const sessDir = join(iso.dataDir, '.state', 'sessions');
    mkdirSync(sessDir, { recursive: true });
    writeFileSync(join(sessDir, String(raw.id) + '.json'), JSON.stringify(raw), 'utf8');
    const cdp = await openWs(iso.cdpPort);
    const ready = async () => {
      for (let i = 0; i < 120; i += 1) {
        try { if (await cdp.eval('return typeof window.runTurn === "function" && !!document.getElementById("log");')) return true; } catch {}
        await sleep(250);
      }
      return false;
    };
    await ready();
    await cdp.eval('location.reload(); return 1;').catch(() => {});
    await sleep(2000);
    await ready();
    await cdp.eval('var rows = Array.prototype.slice.call(document.querySelectorAll(".sessRow")); var hit = null; rows.forEach(function (r) { var t = r.querySelector(".sessTitleText"); if (t && t.textContent.indexOf("\u957f\u4f1a\u8bdd\u538b\u6d4b") >= 0) hit = r; }); if (hit) (hit.querySelector(".sessMain") || hit).click(); return 1;');
    await sleep(4000);
    await cdp.eval('window.__long = { n: 0, max: 0 }; window.__longObs = new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { window.__long.n += 1; if (e.duration > window.__long.max) window.__long.max = e.duration; }); }); window.__longObs.observe({ entryTypes: ["longtask"] }); return 1;');
    const keep = new Set(['Layout', 'LayoutInvalidationTracking', 'StyleRecalcInvalidationTracking', 'UpdateLayoutTree', 'Paint', 'Commit', 'FunctionCall', 'TimerFire', 'EventDispatch']);
    const events = [];
    cdp.on('Tracing.dataCollected', (p) => {
      const list = p.value || [];
      for (const e of list) if (keep.has(e.name)) events.push(e);
    });
    const done = new Promise((res) => cdp.on('Tracing.tracingComplete', res));
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking', transferMode: 'ReportEvents' });
    await cdp.eval('window.__long = { n: 0, max: 0 }; return 1;');
    const t0 = Date.now();
    /* 【2026-12-25 改】「↑ 再往前看」按钮已删，补历史的入口换成「滚到顶」。
     * 这里照样把 #log 拉回顶部并补一发 scroll（跟主人滚轮滚到顶等价），
     * 测的还是同一件事：补一批历史要花多久、会不会冻住主线程。 */
    await cdp.eval('var lg = document.getElementById("log"); if (lg) { lg.scrollTop = 0; lg.dispatchEvent(new Event("scroll")); } return 1;');
    await sleep(20000);
    await cdp.send('Tracing.end');
    await Promise.race([done, sleep(15000)]);
    const long = JSON.parse(await cdp.eval('return JSON.stringify(window.__long || {});'));
    console.log('attempt ' + attempt + ': observed ' + (Date.now() - t0) + 'ms | longest task ' + Math.round(long.max || 0) + 'ms | events ' + events.length);
    if ((long.max || 0) > FREEZE_MS) {
      const layouts = events.filter((e) => e.name === 'Layout').sort((a, b) => (b.dur || 0) - (a.dur || 0));
      console.log('  top Layout: ' + layouts.slice(0, 3).map((e) => Math.round((e.dur || 0) / 1000) + 'ms').join(' / '));
      const worst = layouts[0];
      if (worst) {
        const lo = worst.ts - 300000;
        const hi = worst.ts + (worst.dur || 0);
        const inv = events.filter((e) => (e.name === 'LayoutInvalidationTracking' || e.name === 'StyleRecalcInvalidationTracking') && e.ts >= lo && e.ts <= hi);
        console.log('  invalidation records in window: ' + inv.length);
        const tally = new Map();
        for (const e of inv) {
          const d = (e.args && e.args.data) || {};
          const key = [e.name === 'LayoutInvalidationTracking' ? 'LAY' : 'STY', d.reason || '?', d.nodeName || '', d.extraData || ''].join(' | ');
          tally.set(key, (tally.get(key) || 0) + 1);
        }
        for (const [k, v] of Array.from(tally.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log('    ' + String(v).padStart(4) + 'x  ' + k);
      }
      break;
    }
  } finally {
    try { await iso.stop(); } catch {}
  }
}

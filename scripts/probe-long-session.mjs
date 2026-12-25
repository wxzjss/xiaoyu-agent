#!/usr/bin/env node
/**
 * 【长会话夹具 · 复现真机长历史】—— 2026-11-28
 *
 * 为什么要有它：隔离实例里的会话只有 6 条消息、历史根本不累积，
 * 所以「长会话是不是卡」在那里永远量不出来（前面为此白跑了三轮假设）。
 * 这个工具把主人数据里真实的大会话（1000+ 条消息）复制进临时数据目录，再在它里面量：
 *   ① 打开会话 —— 开屏耗时 / 长任务数 / 合计 / 最长；
 *   ② 点一次「再往前看」—— 同上，并给每次 mdInto 计时，抓最慢的那段文本。
 * 长任务用浏览器原生 PerformanceObserver('longtask')，不依赖打包产物、不用重建 bundle。
 *
 * 用法：
 *   node scripts/probe-long-session.mjs
 *   node scripts/probe-long-session.mjs --runs=3
 *   node scripts/probe-long-session.mjs --session=smwcwq8lbz3ly
 *
 * 只读主人的会话文件；注入的是临时目录里的副本（标题带「长会话压测」），跑完整目录删掉。
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const runsArg = args.find((a) => a.startsWith('--runs='));
const sessArg = args.find((a) => a.startsWith('--session='));
const RUNS = Math.max(1, Math.min(5, Number(runsArg ? runsArg.split('=')[1] : 1) || 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pickSession() {
  const dir = join(homedir(), 'AppData', 'Roaming', '小鱼Agent', 'data', '.state', 'sessions');
  if (sessArg) return join(dir, sessArg.split('=')[1] + '.json');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  let best = null;
  for (const f of files) {
    try {
      const p = join(dir, f);
      const d = JSON.parse(readFileSync(p, 'utf8'));
      const n = (d.messages || []).length;
      if (!best || n > best.n) best = { p, n, mb: Math.round(statSync(p).size / 1048576 * 10) / 10 };
    } catch { /* 坏文件跳过 */ }
  }
  return best ? best.p : null;
}

const src = pickSession();
if (!src) { console.log('没找到可用的真实会话'); process.exit(2); }
const raw = JSON.parse(readFileSync(src, 'utf8'));
const msgCount = (raw.messages || []).length;
raw.title = '长会话压测 · ' + msgCount + ' 条';
raw.updatedAt = Date.now();

/* 页面里的 mdInto 计时包装：**写成一行**（用分号分隔）。
 * 为什么不用多行 + join('\n')：这条链路上「反斜杠 n」被转义吃掉过两次，
 * 直接把换行省掉最稳 —— 这段代码在页面里执行，语法上完全等价。 */
const WRAP_MD = 'window.__md = { n: 0, sum: 0, max: 0, slow: "" }; var __o = window.mdInto; if (typeof __o === "function" && !__o.__wrapped) { window.mdInto = function (el, text) { var t0 = performance.now(); try { return __o.apply(this, arguments); } finally { var dt = performance.now() - t0; var m = window.__md; m.n += 1; m.sum += dt; if (dt > m.max) { m.max = dt; var t = String(text == null ? "" : text); m.slow = t.slice(0, 120) + " len=" + t.length; } } }; window.mdInto.__wrapped = true; } return 1;';
const OBSERVE = 'window.__long = { n: 0, sum: 0, max: 0 }; try { if (!window.__longObs) { window.__longObs = new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { window.__long.n += 1; window.__long.sum += e.duration; if (e.duration > window.__long.max) window.__long.max = e.duration; }); }); window.__longObs.observe({ entryTypes: ["longtask"] }); } } catch (e) {} return 1;';
const RESET_LONG = 'window.__long = { n: 0, sum: 0, max: 0 }; return 1;';
const READ = 'var L = window.__long || {}; var MD = window.__md || {}; var log = document.getElementById("log"); return JSON.stringify({ n: L.n || 0, sum: Math.round(L.sum || 0), max: Math.round(L.max || 0), msgs: document.querySelectorAll(".msg").length, nodes: log ? log.getElementsByTagName("*").length : 0, mdN: MD.n || 0, mdMax: Math.round(MD.max || 0), mdSlow: MD.slow || "" });';

const results = [];
for (let run = 1; run <= RUNS; run += 1) {
  const iso = await startIsolated();
  try {
    const sessDir = join(iso.dataDir, '.state', 'sessions');
    mkdirSync(sessDir, { recursive: true });
    writeFileSync(join(sessDir, String(raw.id || 'longsession') + '.json'), JSON.stringify(raw), 'utf8');
    const cdp = await connect({ port: iso.cdpPort });
    const waitReady = async () => {
      for (let i = 0; i < 120; i += 1) {
        try { if (await cdp.eval('return typeof window.runTurn === "function" && !!document.getElementById("log");')) return true; } catch { /* 还没起 */ }
        await sleep(250);
      }
      return false;
    };
    await waitReady();
    await cdp.eval('location.reload(); return 1;').catch(() => {});
    await sleep(2000);
    await waitReady();
    await cdp.eval(OBSERVE);
    await cdp.eval(RESET_LONG);

    const t0 = Date.now();
    await cdp.eval([
      'var rows = Array.prototype.slice.call(document.querySelectorAll(".sessRow"));',
      'var hit = null;',
      'rows.forEach(function (r) { var t = r.querySelector(".sessTitleText"); if (t && t.textContent.indexOf("长会话压测") >= 0) hit = r; });',
      'if (hit) (hit.querySelector(".sessMain") || hit).click();',
      'return 1;',
    ].join(String.fromCharCode(10)));
    for (let i = 0; i < 60; i += 1) {
      await sleep(400);
      const m = await cdp.eval('return document.querySelectorAll(".msg").length;');
      if (m > 0) break;
    }
    await sleep(2500);
    const a = JSON.parse(await cdp.eval(READ));
    const openMs = Date.now() - t0;

    await sleep(1200);
    await cdp.eval(RESET_LONG);
    await cdp.eval(WRAP_MD);
    const t1 = Date.now();
    /* 【2026-12-25 改】按钮已删，改成滚到顶触发自动补历史 */
    const clicked = await cdp.eval('var lg = document.getElementById("log"); if (!lg) return false; var had = (window.__logStore ? window.__logStore.getWindowStart(window.sessionId) : 0) > 0; lg.scrollTop = 0; lg.dispatchEvent(new Event("scroll")); return had;');
    await sleep(6000);
    const b = JSON.parse(await cdp.eval(READ));
    const loadMs = Date.now() - t1;

    results.push({ run, openMs, a, clicked, loadMs, b });
    console.log('第 ' + run + ' 次：开屏 ' + openMs + 'ms（长任务 ' + a.n + ' / ' + a.sum + 'ms / 最长 ' + a.max + 'ms，.msg=' + a.msgs + '，节点=' + a.nodes + '）');
    console.log('        补历史 ' + (clicked ? loadMs + 'ms' : '(无按钮)') + (clicked ? '（长任务 ' + b.n + ' / ' + b.sum + 'ms / 最长 ' + b.max + 'ms，.msg=' + b.msgs + '，节点=' + b.nodes + '）' : ''));
    if (b.mdMax > 300) console.log('        ⚠ 最慢一次 mdInto ' + b.mdMax + 'ms（共 ' + b.mdN + ' 次）—— 文本：' + b.mdSlow);
  } finally {
    try { await iso.stop(); } catch { /* 清理失败不影响结论 */ }
  }
}

console.log('');
console.log('会话：' + msgCount + ' 条消息 · 源文件 ' + src.split(/[\\/]/).pop());
console.log('开屏长任务最长：' + results.map((r) => r.a.max + 'ms').join(' / '));
console.log('补历史长任务最长：' + results.map((r) => (r.clicked ? r.b.max + 'ms' : '-')).join(' / '));

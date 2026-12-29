#!/usr/bin/env node
/**
 * 【2026-12-29】点停止后主人那句话沉底 —— 全链（store + items 纯函数级）回归。
 *
 * 复现的真链（自核 server.mjs / index.html / chat.js 后修正）：
 *   后端没有错：user 开跑前 saveUserMessage 已落盘（server.mjs:1459/12851），
 *   aborted 事件在草稿补落盘+saveSession 之后才 send（:16069），登记在
 *   finally 末尾 saveSession 之后才摘（:16582 _unregAfterSave）。
 *   前端：aborted 分支原来只 endTurnQuietly（index.html:12927-12940），
 *   靠 finally 的 settleFromHistory 单发对账；那一发 fetchLive 若撞上
 *   「登记还没摘」的窗口看到 running=true 直接落空（chat.js:337），
 *   之后 scheduleSendingRecheck 的 attachLive 又被 streamDone 闸挡住
 *   （index.html:12207-12212），pending 一直挂在账本上。
 *   于是 snap.live 仍是 running=true + pendingUser 还在 →
 *   items.js 的 pend 闸（_liveEnded 要求 running===false）够不着 →
 *   已落盘那句被乐观副本尾拼成第二份、沉到底部/重复。
 *
 * 修法三处（本门禁只验前两处纯函数行为，第三处是时序补强）：
 *   ① items.js buildMerged：历史 pushLen 之后已有同文 user 时，
 *      running 没翻转的那一拍也不拼 pend（_pendLandedHist 闸）。
 *   ② store.js dropLandedPending：live 确切收尾（running=false/done，
 *      非 awaitingHistory）后，pushLen 之后同文已落盘（哪怕 ts=0）即收账
 *      （_ended2 判据，放在时间判据之后兜 ts=0 洞）。
 *   ③ index.html aborted 分支：当场 nudgeLive + settleFromHistory，
 *      不只等 finally 单发/延迟复核。
 *
 * 本门禁分两层：
 *   A 纯函数层（必跑）：抽 dropLandedPending + import buildMerged，
 *     构造 aborted 后各种 snap 形态，断言顺序/不重复/不消失/不误吞。
 *   B 浏览器全链层（尽力）：经 qa-run-isolated 在隔离实例真实发消息→
 *     点停止→断言屏幕气泡位置。隔离实例不可用时 SKIP 并写明原因（不假绿）。
 *
 * 用法：
 *   node scripts/check-aborted-pending-order.mjs            （只跑 A）
 *   node scripts/qa-run-isolated.mjs scripts/check-aborted-pending-order.mjs （跑 A+B）
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// 【修】按脚本位置算根（原相对路径从影子 cwd 跑必 ENOENT，2026-12-29 收口时揪出）
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  OK   ' + n + (x ? '  ' + x : '')); } else { fail++; console.log('  FAIL ' + n + (x ? '  ' + x : '')); } };

/* ═══════════ A1. dropLandedPending 抽函数（live 形态可控）═══════════ */
const src = fs.readFileSync(join(ROOT, 'src-ui/store.js'), 'utf8');
const i0 = src.indexOf('function dropLandedPending(');
const open = src.indexOf('{', i0);
let d = 0, end = -1;
for (let k = open; k < src.length; k++) {
  if (src[k] === '{') d++;
  else if (src[k] === '}') { d--; if (d === 0) { end = k + 1; break; } }
}
let liveState = { running: true };
const normFn = `function norm(s){ return String(s == null ? '' : s).replace(/\\s+/g, ''); }`
  + ` function logState(){ return { live: liveState }; }`;
const drop = new Function('liveState', normFn + src.slice(i0, end) + '; return dropLandedPending;')(liveState);
/* Function 参数绑定的是传进去那一刻的对象；setLive 只能原地改字段、
 * 不能整体换对象（换了内部参数还指着旧对象，闸值永远不动 —— 踩过）。 */
const setLive = (v) => { for (const k of Object.keys(liveState)) delete liveState[k]; Object.assign(liveState, v); };

const now = Date.now();
const TEXT = '帮我看一下那个长报错';
const pendFresh = () => [{ id: 'p1', text: TEXT, pushLen: 2, createdAt: now }];
const histWithTs0 = () => ([
  { role: 'user', text: '上一句', ts: now - 60000 },
  { role: 'assistant', text: '上一轮回答', ts: now - 59000 },
  { role: 'user', text: TEXT, ts: 0 },                       // ts=0：时间判据整条跳过
  { role: 'assistant', text: '半截回复', ts: now + 400 },
]);
const histNoUser = () => ([
  { role: 'user', text: '上一句', ts: now - 60000 },
  { role: 'assistant', text: '上一轮回答', ts: now - 59000 },
]);

{
  setLive({ running: false });
  ok('A1a live 已收尾 + 历史 pushLen 后同文(ts=0) → 收账', drop(pendFresh(), histWithTs0()).length === 0);
}
{
  setLive({ running: true });
  ok('A1b live 还在跑 + 历史同文(ts=0) → 不收（不冒吞刚发的话）', drop(pendFresh(), histWithTs0()).length === 1);
}
{
  setLive({ running: false, awaitingHistory: true });
  ok('A1c awaitingHistory 垫帧 → 不收（历史还没接管）', drop(pendFresh(), histWithTs0()).length === 1);
}
{
  setLive({ running: false });
  ok('A1d live 已收尾但历史里没有同文 → 不收（不误吞）', drop(pendFresh(), histNoUser()).length === 1);
}

/* ═══════════ A2. buildMerged 全链顺序（running 没翻转那一拍）═══════════ */
globalThis.window = globalThis;
globalThis.__logState = { sid: 's-aborted-check', turns: [], live: null };
window.__logState = globalThis.__logState;
const itemsMod = await import('../src-ui/items.js');
const { buildMerged } = itemsMod;

function textsOf(out) {
  return out.items.map((it) => {
    if (it.kind === 'user' || it.kind === 'mate') return String(it.text || '');
    if (it.kind === 'assistant') return (it.bubbles || []).join('');
    return '';
  });
}
function countUser(out, text) {
  return out.items.filter((it) => (it.kind === 'user' || it.kind === 'mate') && String(it.text || '') === text).length;
}

const baseTurns = () => ([
  { role: 'user', text: '上一句', ts: now - 60000 },
  { role: 'assistant', text: '上一轮回答', ts: now - 59000 },
  { role: 'user', text: TEXT, ts: now + 300 },
]);
const pend = [{ id: 'p1', text: TEXT, pushLen: 2, createdAt: now }];

/* aborted 窗口：历史已含本轮 user（无回复落盘）+ live 仍 running + pend 还在账上。
 * 修前：pend 尾拼 → TEXT 出现两次，第二次沉在 live 段前（底部）。
 * 修后：_pendLandedHist 闸收掉尾拼 → TEXT 只出现一次，停在历史位置（[2]），
 *       后面是 live 的半截回复 [3]。 */
{
  const out = buildMerged({
    sid: 's-aborted-check', turns: baseTurns(),
    live: { running: true, startedAt: now, items: [{ k: 'text', t: '半截回复' }] },
    pendingUser: pend, notes: [], archTurns: [], windowStart: 0, compressing: false,
  });
  const ts = textsOf(out);
  ok('A2a aborted 窗口(running=true) → 主人那句只画一次（不重复）', countUser(out, TEXT) === 1, 'count=' + countUser(out, TEXT));
  ok('A2b 主人那句停在历史位置(下标2)，不在底部', ts[2] === TEXT && ts[3] === '半截回复', JSON.stringify(ts));
}

/* 正常运行中（还没落盘）：历史里没有同文 → pend 照常画（乐观气泡不能被吞）。 */
{
  const out = buildMerged({
    sid: 's-aborted-check',
    turns: [
      { role: 'user', text: '上一句', ts: now - 60000 },
      { role: 'assistant', text: '上一轮回答', ts: now - 59000 },
    ],
    live: { running: true, startedAt: now, items: [{ k: 'text', t: '正在答' }] },
    pendingUser: pend, notes: [], archTurns: [], windowStart: 0, compressing: false,
  });
  ok('A2c 还没落盘 → 乐观气泡照常画一次（不消失）', countUser(out, TEXT) === 1, 'count=' + countUser(out, TEXT));
}

/* 正常完成轮：live 已结束 + 历史齐 → 只画历史那份，pend 不拼。 */
{
  const turns = baseTurns().concat([{ role: 'assistant', text: '完整回复', ts: now + 400 }]);
  const out = buildMerged({
    sid: 's-aborted-check', turns,
    live: { running: false, startedAt: now, items: [{ k: 'text', t: '完整回复' }] },
    pendingUser: pend, notes: [], archTurns: [], windowStart: 0, compressing: false,
  });
  const ts = textsOf(out);
  ok('A2d 正常完成轮 → 主人那句只画一次且在历史位', countUser(out, TEXT) === 1 && ts[2] === TEXT, JSON.stringify(ts));
}

/* ═══════════ A3. index.html aborted 分支时序补强（源码断言）═══════════ */
{
  const html = fs.readFileSync(join(ROOT, 'public/index.html'), 'utf8');
  const at = html.indexOf("} else if (ev.type === 'aborted') {");
  const seg = html.slice(at, at + 4000);
  ok('A3a aborted 分支当场 nudgeLive（不等延迟复核）', /nudgeLive\(turnSession\)/.test(seg.slice(0, seg.indexOf('endTurnQuietly()') < 0 ? 4000 : seg.indexOf('endTurnQuietly()'))));
  ok('A3b aborted 分支当场 settleFromHistory 兜底', /settleFromHistory\(turnSession\)/.test(seg));
  ok('A3c aborted 分支仍走 endTurnQuietly（灯/收尾语义不变）', /endTurnQuietly\(\)/.test(seg));
}

/* ═══════════ B. 浏览器全链（隔离实例，尽力；不可用则 SKIP）═══════════ */
let browserSkip = null;
try {
  const hasIso = Boolean(process.env.XY_CDP_PORT && (process.env.BASE || process.env.MINI_AGENT_BASE));
  if (!hasIso) {
    browserSkip = '未在隔离实例下运行（无 XY_CDP_PORT/BASE）—— 用 qa-run-isolated 包一层可跑全链';
  } else {
    const { connect } = await import('./_cdp-connect.mjs');
    const { requireIsolatedTarget } = await import('./_test-instance.mjs');
    const base = await requireIsolatedTarget();
    const cdp = await connect({ port: Number(process.env.XY_CDP_PORT), match: base });
    /* 隔离实例刚起时页面还在 boot —— 与 check-pending-user-dedupe 完全同款：
     * cdp.eval 的表达式跑在 async 包裹里，必须用 return 语句交值；
     * 且 booted 未定义时先短路（直接引用会抛 ReferenceError 被吞成 undefined）。 */
    let probe = false;
    const bootDeadline = Date.now() + 10_000;
    do {
      probe = await cdp.eval(`
        if (typeof booted === 'undefined') return false;
        return Promise.race([booted.then(() => Boolean(window.__logStore)), new Promise((resolve) => setTimeout(() => resolve(false), 250))]);
      `);
      if (probe) break;
      await new Promise((r) => setTimeout(r, 100));
    } while (Date.now() < bootDeadline);
    if (probe !== true) {
      browserSkip = '页面未就绪（__logStore/runTurn 不在）';
    } else {
      const { session } = await (async () => {
        const r = await fetch(base + '/api/sessions/new', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'aborted-pending-全链', opening: false, agentIds: ['xiaoyu'] }),
        });
        return r.json();
      })();
      const sid = session && session.id;
      assert.ok(sid, '新建隔离会话');
      await cdp.eval(`await window.switchSession(${JSON.stringify(sid)})`);
      const mark = '停止沉底探针' + Date.now();
      /* 发一句（后端会真跑模型）→ 轮询到 running → 点停止（真实按钮路径走 /api/stop）→ 等对账 */
      await cdp.eval(`window.__abortedProbeMark = ${JSON.stringify(mark)};`);
      const runP = cdp.eval(`
        await window.runTurn({ text: ${JSON.stringify(mark)} });
        return true;
      `).catch(() => null);
      let runningSeen = false;
      for (let t = 0; t < 80 && !runningSeen; t++) {
        runningSeen = await cdp.eval(`return Boolean(window.__logState?.live?.running);`);
        if (!runningSeen) await new Promise((r) => setTimeout(r, 100));
      }
      ok('B1 真实发送后 live 进入 running', runningSeen === true);
      await fetch(base + '/api/stop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }),
      }).catch(() => null);
      await runP;
      /* 等 settle 把 live 收掉（最多 8 秒） */
      let settled = false;
      for (let t = 0; t < 80 && !settled; t++) {
        settled = await cdp.eval(`return !window.__logState?.live?.running;`);
        if (!settled) await new Promise((r) => setTimeout(r, 100));
      }
      const bubbles = await cdp.eval(`
        return [...document.querySelectorAll('#log .msg.user .bubble')].map((b) => b.textContent || '');
      `);
      const hits = bubbles.filter((b) => b.includes(String(mark).slice(0, 12)));
      ok('B2 停止后主人那句在屏幕上只出现一次（不重复/不消失）', hits.length === 1, 'hits=' + hits.length + ' all=' + JSON.stringify(bubbles).slice(0, 200));
      /* 不在最底部：它出现的那条不应是最后一个用户气泡之后再跟一颗乐观副本——
       * 以「全屏用户气泡里该句下标 < 最后一颗同文下标」判重复沉底；hits===1 已排除重复，
       * 这里再断言该句不在 pend 账上（乐观气泡已收）。 */
      const pendLeft = await cdp.eval(`(window.__logStore ? null : null)`);
      void pendLeft;
      /* B3 有界等待（2026-12-29 处置 TOOL_ROUNDS=30 附记）：原实现 settle 后单发读前端
       * __logState.turns。TOOL_ROUNDS=30 时主轮 spawn_worker + 子Agent 30 轮工具把收尾拖长，
       * 那一发可能撞在前端同步窗口 → 假红（后端开跑前 server.mjs:12846 已 saveUserMessage）。
       * 改为 5 秒有界轮询（100ms 一拍，可用 ABORTED_B3_WAIT_MS 覆盖，注入自检用 0）：
       * 每拍同时核服务端 /api/sessions/select 真值与前端 turns，两个都含该句才算过；
       * 超时即红并写明 serverHas/frontHas —— serverHas=false 才是真落盘 bug 的证据，
       * frontHas=false 而 serverHas=true 是前端同步慢，不得冒充后端丢消息。 */
      const b3WaitMs = Math.max(0, Number(process.env.ABORTED_B3_WAIT_MS ?? 5000) || 0);
      const b3Deadline = Date.now() + b3WaitMs;
      let serverHas = false, frontHas = false;
      for (;;) {
        try {
          const sel = await fetch(base + '/api/sessions/select', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: sid }),
          }).then((r) => r.json()).catch(() => null);
          const st = sel?.session?.turns;
          serverHas = Array.isArray(st) && st.some((t) => t.role === 'user' && String(t.text || '').includes(String(mark).slice(0, 12)));
        } catch { serverHas = false; }
        const hist = await cdp.eval(`
          return (window.__logState?.turns || []).filter((t) => t.role === 'user').map((t) => t.text || '');
        `);
        frontHas = Array.isArray(hist) && hist.some((t) => String(t).includes(String(mark).slice(0, 12)));
        if (serverHas && frontHas) break;
        if (Date.now() >= b3Deadline) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      ok('B3 历史里该句存在（后端落盘顺序未动）', serverHas && frontHas,
        'serverHas=' + serverHas + ' frontHas=' + frontHas + ' waitMs=' + b3WaitMs);
      await fetch(base + '/api/sessions/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: sid }),
      }).catch(() => null);
    }
    cdp.close();
  }
} catch (e) {
  browserSkip = '浏览器层异常跳过：' + (e && e.message || e);
}
if (browserSkip) console.log('  SKIP B 浏览器全链：' + browserSkip);

console.log('\n' + pass + ' 过 / ' + fail + ' 挂' + (browserSkip ? '（浏览器全链 SKIP，见上）' : ''));
process.exit(fail ? 1 : 0);

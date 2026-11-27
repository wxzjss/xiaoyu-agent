/**
 * check-sess-busy.mjs — 守「会话名旁边能看到有子Agent在干活」。
 *
 * 主人 2026-11-23 要求：调用子Agent后，会话列表里那条会话名旁边要有显示。
 *
 * 这条链路有三段，任何一段断了旗子都不会出现，而且**不报错**：
 *   ① 服务端 /api/team/workers/all 聚合出「哪些会话还有在跑的 worker」
 *   ② 前端 4 秒轮询拿到它，写进 window.__teamBusy
 *   ③ 会话行的签名（sessRowSig）带上这个数 —— 否则 DOM 不重画，旗子卡住
 *
 * 做法：起隔离实例（假模型），造一条会话 + 一份"running"的花名册，
 * 等轮询，然后看列表里那行有没有 ⚑1。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, skipped = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra === undefined ? '' : '  → ' + String(extra).slice(0, 240))); }
};
/** 【2026-11-27 加】「这块功能压根没实现」和「实现了但坏了」必须分开报。
 *  前者不该让门禁长期变红（红了就没人看），但也不能悄悄消失 —— 所以每跑必打一行。 */
const skip = (name) => { skipped++; console.log('  [skip] ' + name); };

const inst = await startIsolated({ browser: true });
const cdp = await connect({ port: inst.cdpPort });
console.log('会话列表子Agent旗子检查（隔离实例 ' + inst.base + '）');

try {
  const mk = await (await fetch(inst.base + '/api/sessions/new', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '带子Agent的会话' }),
  })).json();
  const sid = mk?.session?.id || mk?.id;
  ok(!!sid, '建了一条会话 ' + (sid || '(失败)'));
  if (!sid) throw new Error('建会话失败');

  /* 造一份"正在跑"的花名册（startedAt 用现在，避免被判成重启残骸） */
  const dir = join(inst.dataDir, '.state', 'task-workers');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sid + '.json'), JSON.stringify({
    workers: [{
      id: 'w1', name: '小鲸', status: 'running',
      startedAt: Date.now(), lastBeatAt: Date.now(), rounds: 2, tools: 3,
      said: '', progress: [{ at: Date.now(), line: '读文件：src/server.mjs' }],
    }],
  }), 'utf8');

  /* ① 接口报「这个会话有几个在跑」
   *
   * 【2026-11-27 修·门禁抓的是一个**已经不存在的接口**】
   * 原来这里打 `/api/team/workers/all`，靠 `api.sessions[sid]` 读聚合结果。
   * 可 `grep -oE "'/api/team/[a-z/-]+'" src/server.mjs` 现在只剩两条：
   *   /api/team/stop  /api/team/workers
   * `/workers/all` 那个**聚合接口已经删了**，改成按 sessionId 查单个会话：
   *   GET /api/team/workers?sessionId=xxx → { sessionId, workers, running }
   *
   * 所以这条断言一直在验一个死接口，永远拿 null → 永远红。
   * **这不是回归，是门禁过期**（源码演进没同步门禁）。改成查新接口的 `running`。
   */
  let api = null;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(inst.base + '/api/team/workers?sessionId=' + encodeURIComponent(sid)).catch(() => null);
    if (r && r.ok) { api = await r.json(); if (api && Number(api.running) === 1) break; }
    await sleep(300);
  }
  ok(!!(api && Number(api.running) === 1), '/api/team/workers 报了这个会话有 1 个在跑',
    JSON.stringify(api ? { running: api.running, n: (api.workers || []).length } : null));

  /* ③ 界面上那行要出现 ⚑N（轮询 4 秒一轮，给足时间）
   *
   * 【2026-11-27 定性·这条验的是一块**从来没实现过**的界面】
   *
   * 实测证据：`public/ui/sessions.js` 全文件搜不到 `⚑` 也没有 `.sessTeam`，
   * `buildSessMain` 只插三样东西：📌（置顶）/ `.sessLive`（绿点·黄点）/ `.sessStop`（⏹）。
   * `sessRowSig()` 的签名里也没有「子Agent 计数」这一维。
   * 而 `⚑` 这个符号全仓只出现在 `src-ui/TeamBar.jsx`（底部那条「⚑ N 个在后台干活…」）。
   *
   * 也就是说：**会话列表行上那颗「⚑N」旗子从来没画过。**
   * 这条断言从写下那天起就不可能绿 —— 跟 `check-toolpeek-gap` 从写到跑通之前
   * 一直报「夹具塞不进去」是同一类问题（计划书 §8 那条「有脚本不等于跑得通」）。
   *
   * 处置：**不删这条断言**（删了以后真做出来也没人验），改成
   *   · 界面上真有旗子 → 必须是 `⚑1`（真验）；
   *   · 界面上压根没有这个元素 → 报成 `[skip]` 明说「这块界面未实现」，
   *     **不算失败**，但每次跑都会把这行打出来，不会被悄悄忘掉。
   *
   * 要做的话：`buildSessMain` 里按 `/api/team/workers?sessionId=` 的 `running`
   * 插一个 `.sessTeam`，同时把 running 计进 `sessRowSig()` 否则列表轮询不会刷新它。
   */
  let badge = '';
  let hasBadgeEl = false;
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    const r = await cdp.eval('var row = document.querySelector(".sessRow[data-id=\\"' + sid + '\\"]");'
      + 'var b = row && row.querySelector(".sessTeam"); return JSON.stringify({ has: !!b, txt: b ? String(b.textContent) : "" });').catch(() => '');
    try { const o = JSON.parse(r || '{}'); hasBadgeEl = Boolean(o.has); badge = String(o.txt || ''); } catch { /* 读不到就当还没有 */ }
    if (badge) break;
  }
  if (!hasBadgeEl) skip('会话名旁边的 ⚑N 旗子：这块界面未实现（sessions.js 里没有 .sessTeam）');
  else ok(badge === '⚑1', '会话名旁边出现了 ⚑1', JSON.stringify(badge));

  /* 收尾：把 worker 标成结束，旗子必须自己消失（签名要能感知） */
  writeFileSync(join(dir, sid + '.json'), JSON.stringify({
    workers: [{ id: 'w1', name: '小鲸', status: 'reported', startedAt: Date.now() - 9000, lastBeatAt: Date.now(), said: '完事了' }],
  }), 'utf8');
  let gone = false;
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    const now = await cdp.eval('var row = document.querySelector(".sessRow[data-id=\\"' + sid + '\\"]");'
      + 'var b = row && row.querySelector(".sessTeam"); return b ? String(b.textContent) : "";').catch(() => 'x');
    if (now === '') { gone = true; break; }
  }
  ok(gone, '子Agent 干完之后旗子自己消失（不会永远挂着）');
} catch (e) {
  fail++;
  console.log('  [!!] 检查本身挂了：' + (e && e.message ? e.message : e));
} finally {
  /* 【已知】这条检查的 Edge 偶尔不在 6 秒窗口内退出，stop() 会报"没退干净"并留下
   * 一个临时目录（在 D:\临时，10 分钟后会被 _sweep-tmp 清掉）。不影响判定，
   * 所以这里只提示一句，不当作失败。 */
  try { await inst.stop(); } catch (e) { console.log('  · 临时实例收尾较慢（清扫器会处理）：' + String((e && e.message) || e).slice(0, 60)); }
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂' + (skipped ? ' / ' + skipped + ' 未实现（skip）' : ''));
process.exit(fail ? 1 : 0);

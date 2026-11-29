#!/usr/bin/env node
/**
 * check-switch-latency.mjs — 【切会话的墙钟时间不许失控】
 *
 * 主人报过「切换会话会卡一下」。查下来的历史：
 *   · 2026-11-25 之前：真凶是 `pruneSlimDir` 每次写原文都同步全目录 stat，
 *     火焰图里 stat 独占 128 秒 → 切会话、发消息都「未响应」。那天修完就没了。
 *   · 2026-11-28 复测：769 轮的会话（396KB / 760 条消息）切一次
 *     **100~230ms**，纯渲染 17ms（只画最近 3 个柜子）。卡顿不复现。
 *
 * 既然现在是好的，就必须有东西盯着它别回去 —— 这条链路的退化**不会报错**：
 * 切过去了、页面正常，只是慢。慢到几秒人就是「卡一下」，慢到几十秒就是「未响应」。
 *
 * 断言分两层：
 *   ① 结构（永远生效）：渲染必须有窗口截断，不能把整个会话一次全画。
 *      长会话一次性建上万节点必然顶住主线程 —— 这是当年 300 轮卡 6.8 秒的根。
 *   ② 真机（隔离实例）：造一个跟主人真实会话同量级的大会话（约 380 轮 / 760 条 /
 *      400KB），量 `switchSessionSafe` 的墙钟时间。阈值分两档：
 *      · 硬上限 3000ms —— 超了就是「卡一下」，必须红；
 *      · 温吞警告 800ms —— 不判红（机器有快有慢、首次冷读会偏慢），但打出来。
 *
 * 阈值为什么是 3 秒不是 300ms：门禁机常被别的活占着 CPU，实测同一个动作
 * 在 100ms 到 1.5 秒之间浮动（首次冷读 + 首帧编译）。拿最乐观的数当阈值，
 * 等于给随机红。3 秒是「人明显感到卡」的下限，抓的是**量级回归**（那才是真问题）。
 *
 * 跑法：node scripts/check-switch-latency.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';
import { makeChecker, ensureLogStore } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const c = makeChecker('切会话耗时（结构 + 真机墙钟）');

const HARD_MS = 3000;
const WARN_MS = 800;

/* ══════════════════════════════════════════════════════════════════
   ① 结构：长会话必须走窗口截断
   ══════════════════════════════════════════════════════════════════ */
console.log('\n=== ① 渲染必须有窗口截断（不许一次全画） ===');

const ITEMS = read('src-ui/items.js');
c.ok('items.js 里有 WINDOW 常量', /export\s+const\s+WINDOW\s*=\s*\d+/.test(ITEMS));
c.ok('窗口起点按会话记（不是全局一个值，切来切去会互相盖）',
  /getWindowStart\s*\(/.test(ITEMS));
c.ok('没翻过的会话只画最近若干轮（不是 all）',
  /isWindowTouched\s*\([^)]*\)\s*\)\s*start\s*=/.test(ITEMS) || /!isWindowTouched\([^)]*\)/.test(ITEMS));
c.ok('窗口有硬上限兜底（长任务一轮吃满窗口时靠它防卡）',
  /-\s*_i\s*>=\s*\d+|all\.length\s*-\s*_i\s*>=\s*\d+|Math\.max\(0,\s*all\.length\s*-\s*WINDOW\)/.test(ITEMS));

/* ══════════════════════════════════════════════════════════════════
   ② 真机：造大会话量墙钟
   ══════════════════════════════════════════════════════════════════ */
console.log('\n=== ② 真机：769 轮大会话切一次要多久 ===');

const LONG = '这一段正文要写得长一点才像真消息，主人那个会话平均每条一千多字，所以这里也照着那个量级来，不然量出来的耗时不作数。';
function mkBig(id, rounds) {
  const messages = [];
  for (let i = 0; i < rounds; i++) {
    messages.push({ role: 'user', content: '第' + i + '问：' + LONG, _text: '第' + i + '问：' + LONG, at: 1794400000000 + i * 2000 });
    const a = { role: 'assistant', content: '第' + i + '答：' + LONG + LONG, at: 1794400001000 + i * 2000, _reasoning: '想一下第' + i + '轮：' + LONG };
    if (i % 40 === 39) a.tool_calls = [{ id: id + 'tc' + i, type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }];
    messages.push(a);
    if (i % 40 === 39) messages.push({ role: 'tool', tool_call_id: id + 'tc' + i, content: 'ok' });
  }
  return { id, title: '大', createdAt: 1794400000000, updatedAt: 1794400000000, messages, rewinds: [] };
}

let iso = null;
try {
  iso = await startIsolated({ appPort: 8848 });
  const SESS = path.join(iso.dataDir, '.state', 'sessions');
  fs.mkdirSync(SESS, { recursive: true });
  const BIG = 'qaB' + Date.now().toString(36);
  const SML = 'qaS' + Date.now().toString(36);
  const big = mkBig(BIG, 380);
  const bigPath = path.join(SESS, BIG + '.json');
  fs.writeFileSync(bigPath, JSON.stringify(big), 'utf8');
  fs.writeFileSync(path.join(SESS, SML + '.json'), JSON.stringify(mkBig(SML, 5)), 'utf8');

  const bytes = fs.statSync(bigPath).size;
  c.ok('造出来的大会话跟主人真实那个同量级（≥300KB / ≥700 条）',
    bytes >= 300 * 1024 && big.messages.length >= 700,
    bytes + ' 字节 / ' + big.messages.length + ' 条');

  const cdp = await connect({ port: iso.cdpPort, match: iso.base });
  if (!(await ensureLogStore(cdp, { reload: true }))) throw new Error('页面没起来');

  /* 先站到小会话上 */
  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(SML) + '); return 1;');
  await sleep(1200);

  /* 【为什么要先预热一次】
   * 刚起好的无头浏览器里，第一次真正渲染大列表要现场 JIT 编译整条渲染链
   * （Markdown / 高亮 / 长列表 diff 全在第一跑时才编）。实测这一次能到 18.9 秒，
   * 而同一条命令再跑一遍就变成 200~250ms —— 差的不是产品，是浏览器冷启动。
   * 主人真实使用里页面早跑热了，他感受到的「卡一下」是稳态下的值。
   * 所以：**预热一次不计入判据**，但如实打出来（不许藏），
   * 判据量的是后面三次稳态 —— 那才是「切会话卡不卡」的真问题。
   * （服务端那边量过：首次 select 155ms、之后 33~55ms，完全不是大头。） */
  const warm = await cdp.eval(`
    const t0 = performance.now();
    await window.switchSessionSafe(${JSON.stringify(BIG)});
    return Math.round(performance.now() - t0);
  `);
  console.log('  [预热] 浏览器冷启动第一次: ' + warm + 'ms（不计入判据，见上方注释）');
  await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(SML) + '); return 1;');
  await sleep(1000);

  /* 量三次（预热过之后的稳态） */
  const runs = [];
  for (let i = 0; i < 3; i++) {
    /* 【取样必须在切回小会话之前】第一版把「数条数」放在循环外面，
     * 那时循环最后一步已经切回小会话了 —— 数到的是小会话的 10 条，
     * 于是「全画 760 条」的门禁也绿。React 提交是异步的，
     * `switchSessionSafe` 的 await 只等数据进 store，所以这里多等一拍再数。 */
    const r = await cdp.eval(`
      const t0 = performance.now();
      await window.switchSessionSafe(${JSON.stringify(BIG)});
      const t1 = performance.now();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { ms: Math.round(t1 - t0), msgs: document.querySelectorAll('#log .msg').length };
    `);
    runs.push(r);
    /* 切回小的，保证下一次都是「从别处切进大」的同一条件 */
    await cdp.eval('await window.switchSessionSafe(' + JSON.stringify(SML) + '); return 1;');
    await sleep(800);
  }
  const msList = runs.map((r) => r.ms);
  const worst = Math.max(...msList);
  console.log('  三次耗时: ' + msList.join('ms / ') + 'ms');

  c.ok('① 切得动（没超时、画面画出来了）',
    runs.every((r) => Number.isFinite(r.ms) && r.ms > 0), JSON.stringify(msList));
  c.ok('② 屏幕不是空的（窗口截断后至少画出了最近几轮）',
    runs.every((r) => r.msgs >= 2), 'msgs=' + runs.map((r) => r.msgs).join(','));
  c.ok('③ 最坏一次没到「明显卡一下」的 3 秒',
    worst <= HARD_MS, '最坏 ' + worst + 'ms（上限 ' + HARD_MS + 'ms，三次=' + msList.join('/') + '）');
  if (worst > WARN_MS) {
    console.log('  [注意] 最坏 ' + worst + 'ms 超过温和线 ' + WARN_MS + 'ms —— 不判红（机器忙/冷读），'
      + '但如果持续这么高就该查了');
  } else {
    c.ok('④ 三次都在温和线以内', true, '最坏 ' + worst + 'ms ≤ ' + WARN_MS + 'ms');
  }

  /* ── 判据的取舍（2026-11-28 按记忆本第 18 条改过一轮）──
   *
   * 第一版拿「毫秒数」当主判据（硬上限 3000ms）。注入验证时发现它**抓不住
   * 真正的危害**：把两道窗口截断全关掉、760 条全画，耗时是 2046~2220ms ——
   * 没到 3000ms，判据照样绿。可那已经是明显的卡了。
   *
   * 而且毫秒数会随门禁机的忙闲在 100ms~2.2s 之间浮动，拿它当红绿线等于给随机红。
   *
   * 真正的危害是**画了多少条**：这是确定的、不随机器抖动的量。
   * 长会话一次全画 = 上万节点 = 主线程被顶住，这才是根因；耗时可容忍地慢一点
   * 用户是有感受但没有功能损失。所以：
   *   · 主判据（红绿）：屏上条数必须远小于会话总条数 —— 窗口截断真的生效；
   *   · 辅助判据（只警告）：耗时超过温和线就打出大字，不判红。
   * 这样「有人把截断删了」一定红，「机器今天忙」不会红。 */
  /* 【条数直接取循环里量到的最大值】
   * 第一版在这里另外发一次 querySelectorAll —— 但那时循环最后一步已经切回
   * 小会话了，数到的是小会话的 10 条，于是「全画 760 条」照样绿。
   * 现在用 runs 里每次「切到大之后、切回去之前」量到的条数。 */
  const drawn = Math.max(...runs.map((r) => r.msgs));
  console.log('  画完后屏上 ' + drawn + ' 条（三次：' + runs.map((r) => r.msgs).join('/') + '）');
  const totalMsgs = big.messages.length;
  c.ok('⑤ 只画了窗口内的一小段（不是全画）—— 这是卡顿的真根因',
    drawn > 0 && drawn < Math.max(60, totalMsgs * 0.2),
    '屏上 ' + drawn + ' 条 / 会话共 ' + totalMsgs + ' 条（判据上限 ' + Math.max(60, totalMsgs * 0.2) + '）');

  c.ok('⑥ 屏上有内容可看（截断没截成空屏）', drawn >= 2, '屏上 ' + drawn + ' 条');
} catch (e) {
  c.ok('真机段跑完（没有异常）', false, String(e && e.message ? e.message : e));
} finally {
  if (iso) { try { await iso.stop(); } catch (e) { console.log('  [warn] 收实例：' + (e && e.message)); } }
}

c.done();
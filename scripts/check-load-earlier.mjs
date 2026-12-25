/**
 * check-load-earlier.mjs — 滚到顶自动补历史一路翻到最顶，不许被打回最新
 *
 * 主人老报的那条：长会话里一路往上翻，翻到最顶时屏幕突然跳回最新消息 ——
 * 原因见 store.js 里 histTouched 那段注释（0 = 从没翻过 和 0 = 翻到最顶 撞在一起）。
 *
 * 这条同时钉住另一半：**没翻过的会话仍然只画最近几柜**（那是虚拟化，300 轮不会卡）。
 *
 * 【2026-11-19 重做·只认产品入口，不认内部函数】
 * 老版本直接调 `__logStore.setWindowStart(...)` —— 那验的是「setWindowStart 有没有 bug」，
 * 不是「主人滚到顶会发生什么」。补历史里还夹着 `keepFromBottom`（补完把视口还到原处），
 * 走内部函数等于把这一半逻辑整个跳过。
 *
 * 【2026-12-25 改·按钮没了，入口换成「滚到顶」】
 * 主人钦点：顶上那颗「↑ 再往前看 100 轮（还有 N 轮没显示）」删掉，改成随滚轮滚到顶自动补。
 * 所以这里不再找 `button.loadEarlier`（它必须不存在），而是把 #log 滚到顶，
 * 等「首行真的变了」再继续 —— 走的就是主人真实的那条路。
 *   ① 造一份**真会话文件**（300 条消息），让页面正常启动打开它 —— 走真实 select 与真实渲染；
 *      注意页面**不读 `?s=`**（启动只认 localStorage / 服务端 lastSessionId），
 *      这里靠「隔离目录里只有这一份会话」让它成为唯一选项；
 *   ② 每次把 scrollTop 拉到顶，等自动补的那批落地（首行变了）；
 *   ③ 一路滚到 start === 0，验最早那句在屏幕上、行数明显变多、没被打回最新。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const SID = 'qa-load-earlier';
const ROUNDS = 150;          // 150 问 + 150 答 = 300 条消息，足够撑出「要往前翻」
let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  OK   ' + n + (x ? '  ' + x : '')); }
  else { fail++; console.log('  FAIL ' + n + (x ? '  ' + x : '')); }
};

let iso = null, cdp = null;
try {
  iso = await startIsolated({ appPort: 8875 });

  /* ── ① 造一份真会话文件：服务端 select 会把它转成 turns（认 content / _who / at）── */
  const dir = join(iso.dataDir, '.state', 'sessions');
  mkdirSync(dir, { recursive: true });
  const ts = Date.now();
  const messages = [];
  for (let i = 0; i < ROUNDS; i++) {
    messages.push({ role: 'user', content: 'QA第' + i + '问', at: ts + i * 2000 });
    messages.push({ role: 'assistant', content: 'QA第' + i + '答：' + '字'.repeat(40), at: ts + i * 2000 + 1000 });
  }
  writeFileSync(join(dir, SID + '.json'), JSON.stringify({
    id: SID, title: '__qa_load_earlier__', createdAt: ts, updatedAt: ts, messages, rewinds: [],
  }, null, 2), 'utf8');

  cdp = await connect({ port: iso.cdpPort, match: iso.base });
  await cdp.send('Page.enable', {});
  /* 先开一次首页拿到 origin，再用产品自己的记忆键指定要看哪个会话（页面不读 ?s=） */
  if (!(await cdp.nav(new URL('/', iso.base).href))) throw new Error('页面导航没完成（首屏）');
  await cdp.eval(`try { localStorage.setItem('mini-agent.sessionId', ${JSON.stringify(SID)}); } catch (e) {} return true;`);
  const url = new URL('/', iso.base);
  url.searchParams.set('qaVisit', '1');
  if (!(await cdp.nav(url.href))) throw new Error('页面导航没完成');

  /* ── ② 等页面真的把这份会话画出来（不是「等 booted 就开跑」）── */
  await cdp.eval(`
    for (var i = 0; i < 120; i++) {
      var rows = document.querySelectorAll('#log .msg');
      if (window.__logStore && String(window.sessionId || '') === ${JSON.stringify(SID)} && rows.length > 0) return true;
      await new Promise(function (r) { setTimeout(r, 250); });
    }
    throw new Error('页面没画出 ' + ${JSON.stringify(SID)} + '：rows=' + document.querySelectorAll('#log .msg').length);
  `);

  const snap = () => cdp.eval(`
    var rows = document.querySelectorAll('#log .msg');
    return {
      start: window.__logStore.getWindowStart(${JSON.stringify(SID)}),
      rows: rows.length,
      first: rows.length ? String(rows[0].textContent || '').slice(0, 14) : '',
      btn: !!document.querySelector('button.loadEarlier'),
    };
  `);

  /* 等布局稳一点：连续两次行数一致才算画完 */
  await cdp.eval(`
    var last = -1;
    for (var i = 0; i < 40; i++) {
      await new Promise(function (r) { setTimeout(r, 120); });
      var n = document.querySelectorAll('#log .msg').length;
      if (n > 0 && n === last) return true;
      last = n;
    }
    return false;
  `);

  const never = await snap();
  console.log('  初始：' + JSON.stringify(never));

  /* ── ③ 滚到顶：自动补历史，一次 = 往前 100 轮 ── */
  const scrollStep = () => cdp.eval(`
    var lg = document.getElementById('log');
    var rowsBefore = lg.querySelectorAll('.msg');
    var before = rowsBefore.length ? String(rowsBefore[0].textContent || '').slice(0, 14) : '';
    /* 真滚到顶（scroll 事件由浏览器自己发，跟主人滚轮滚到顶一致） */
    lg.scrollTop = 0;
    lg.dispatchEvent(new Event('scroll'));
    for (var i = 0; i < 60; i++) {
      await new Promise(function (r) { setTimeout(r, 100); });
      var rows = lg.querySelectorAll('.msg');
      var first = rows.length ? String(rows[0].textContent || '').slice(0, 14) : '';
      if (first !== before && rows.length > 0) {
        return {
          done: false,
          start: window.__logStore.getWindowStart(${JSON.stringify(SID)}),
          rows: rows.length,
          first: first,
          btn: !!document.querySelector('button.loadEarlier'),
        };
      }
    }
    return {
      done: false, stalled: true,
      start: window.__logStore.getWindowStart(${JSON.stringify(SID)}),
      rows: lg.querySelectorAll('.msg').length,
      first: before,
      btn: !!document.querySelector('button.loadEarlier'),
    };
  `);

  const steps = [];
  for (let k = 0; k < 8; k++) {
    const st = await scrollStep();
    if (st.done) break;
    steps.push(st);
    console.log('  第' + (k + 1) + '次滚到顶：' + JSON.stringify(st));
    if (st.start === 0) break;
  }
  const atTop = await snap();
  console.log('  到顶：' + JSON.stringify(atTop));

  ok('「再往前看」那颗提示按钮已经删掉（不许再挂回顶上）',
    never.btn === false, '按钮=' + (never.btn ? '还在' : '已删'));

  ok('没翻过的长会话不把整份历史都画出来（虚拟化还在）',
    (never.start > 0 || never.rows < ROUNDS * 2) && !/QA第0问/.test(String(never.first)),
    '首行=' + never.first + ' 行数=' + never.rows + ' start=' + never.start);

  ok('滚到顶后窗口真的往前挪了（start 变小）',
    steps.length > 0 && steps[0].start >= 0 && steps[0].start < (never.start || ROUNDS * 2),
    '第一次滚到顶后 start=' + (steps[0] || {}).start + '（初始 ' + never.start + '）');

  ok('滚到顶后屏幕首行真的换成了更早的消息（自动补落地了）',
    steps.length > 0 && steps[0].first !== never.first,
    never.first + ' → ' + (steps[0] || {}).first);

  ok('一路滚到顶能翻到最顶（start 真的到 0）',
    atTop.start === 0, 'start=' + atTop.start);

  ok('翻到最顶后不被重置回最新（start 仍是 0）',
    atTop.start === 0, 'start=' + atTop.start);

  ok('翻到最顶时最早的那句真的在屏幕上',
    /QA第0问/.test(String(atTop.first)), '首行=' + atTop.first);

  ok('翻到最顶时行数明显变多（不是还停在最近几柜）',
    atTop.rows > never.rows * 1.5,
    'never 行数=' + never.rows + ' → top 行数=' + atTop.rows);

  ok('滚到顶后页面仍没有那颗按钮（免得有人又把它挂回来）',
    atTop.btn === false, '按钮=' + (atTop.btn ? '还在' : '已删'));

  console.log('\n' + pass + ' 过 / ' + fail + ' 挂');
} catch (e) {
  fail++;
  console.log('  FAIL 探针本身没跑通：' + String((e && e.message) || e).slice(0, 300));
  console.log('\n' + pass + ' 过 / ' + fail + ' 挂');
} finally {
  try { cdp && cdp.close(); } catch {}
  try { iso && await iso.stop(); } catch {}
}
process.exit(fail ? 1 : 0);

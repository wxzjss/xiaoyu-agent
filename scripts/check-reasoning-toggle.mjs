#!/usr/bin/env node
/**
 * 【助手回复：正文 / 思考 点击切换】
 *
 * 主人 2026-11-21 原话：
 *   「小鱼Agent思考完后界面上只留下她思考完后说的话，我要求点击这段话能自动切换
 *    显示她的思考内容，再点击一次或用户发消息时会自动显示回来」
 *
 * 验的是屏幕上真正发生的事（真浏览器 + CDP + 隔离实例），不是源码长相：
 *   a 默认：只看到正文，思考一个字都不上屏
 *   b 点一下正文：换成思考，正文让位
 *   c 再点一下思考：回到正文
 *   d 切到思考后发新消息：自动回到正文（不残留）
 *
 * 用法：node scripts/check-reasoning-toggle.mjs
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

const BODY = 'QA正文：这是她最后对主人说的话。';
const THINK = 'QA思考：先确认条件，再推导结论。';

let iso = null;
let cdp = null;

async function boot() {
  iso = await startIsolated();
  console.log('隔离实例 ' + iso.base + '（CDP ' + iso.cdpPort + '）');
  cdp = await connect({ port: iso.cdpPort });
  for (let i = 0; i < 120; i++) {
    try {
      const v = await cdp.eval('return { ready: !!document.getElementById("log"), sid: window.sessionId || "", react: !!window.__logRoot };');
      if (v && v.ready && v.sid && v.react) return;
    } catch (e) { /* 还没就绪 */ }
    await sleep(300);
  }
  throw new Error('页面没就绪');
}

/** 屏幕状态：正文可见？思考可见？ */
const SNAP = `(function(){
  var log = document.getElementById('log');
  if (!log) return { ok:false };
  var txt = log.innerText || '';
  var toggle = log.querySelector('.bubble.reasoningToggle');
  var shown = log.querySelector('.bubble.reasoningShown');
  return {
    ok: true,
    body: txt.indexOf(${JSON.stringify(BODY)}) >= 0,
    think: txt.indexOf(${JSON.stringify(THINK)}) >= 0,
    hasToggle: !!toggle,
    shownClass: !!shown,
  };
})()`;

async function state() {
  return cdp.eval('return ' + SNAP + ';');
}

async function seed() {
  const turns = [
    { role: 'user', text: 'QA 主人问一句' },
    { role: 'assistant', text: BODY, reasoning: THINK, rewindId: 1, ts: Date.now() },
  ];
  await cdp.eval('window.renderTurns(' + JSON.stringify(turns) + '); return 1;');
  await sleep(600);
}

async function click(sel) {
  return cdp.eval(`var el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true;`);
}

async function main() {
  await boot();
  await seed();

  console.log('\n一、默认只显示正文');
  let s = await state();
  ok(s.ok, '页面可读');
  ok(s.body === true, '默认能看到回复正文', JSON.stringify(s));
  ok(s.think === false, '默认看不到思考内容（不占屏）', JSON.stringify(s));
  ok(s.hasToggle === true, '正文上挂了「可切换」标记', JSON.stringify(s));

  console.log('\n二、点一下 → 显示思考');
  const c1 = await click('.bubble.reasoningToggle');
  await sleep(400);
  s = await state();
  ok(c1, '点到了那条回复');
  ok(s.think === true, '点击后看到思考内容', JSON.stringify(s));
  ok(s.body === false, '思考显示时正文让位（不同时堆着）', JSON.stringify(s));
  ok(s.shownClass === true, '思考视图有自己的样式标记', JSON.stringify(s));

  console.log('\n三、再点一下 → 回到正文');
  const c2 = await click('.bubble.reasoningShown');
  await sleep(400);
  s = await state();
  ok(c2, '点到了思考块');
  ok(s.body === true && s.think === false, '切回正文', JSON.stringify(s));

  console.log('\n四、切到思考后发新消息 → 自动回到正文');
  await click('.bubble.reasoningToggle');
  await sleep(300);
  s = await state();
  ok(s.think === true, '先确认现在停在思考视图', JSON.stringify(s));
  await cdp.eval('window.__logStore && window.__logStore.pushPendingUser ? (window.__logStore.pushPendingUser({ text: "QA 新发的一句" }), 1) : 0;');
  await sleep(600);
  s = await state();
  ok(s.body === true, '发新消息后自动显示正文', JSON.stringify(s));
  ok(s.think === false, '发新消息后思考自动收起', JSON.stringify(s));

  console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
  try { await iso.stop(); } catch (e) {}
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => {
  console.error('[check-reasoning-toggle] 出错：', e && e.message ? e.message : e);
  try { await iso?.stop?.(); } catch (err) {}
  process.exit(1);
});

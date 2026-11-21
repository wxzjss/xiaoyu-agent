#!/usr/bin/env node
/**
 * 在真实浏览器发送一句话，等轮末历史接管直播，确认本轮只显示一个主人气泡。
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-pending-user-dedupe.mjs
 */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from './_cdp-connect.mjs';
import { requireIsolatedTarget } from './_test-instance.mjs';

const base = await requireIsolatedTarget();
const cdp = await connect({ port: Number(process.env.XY_CDP_PORT), match: base });
const text = '就用一句话回我：收到。';
const prompt = JSON.stringify(text);
let sid;

async function post(route, payload) {
  const response = await fetch(base + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000),
  });
  assert.ok(response.ok, `${route} 返回 ${response.status}`);
  return response.json();
}

try {
  const bootDeadline = Date.now() + 10_000;
  let ready;
  do {
    ready = await cdp.eval(`
      if (typeof booted === 'undefined') return false;
      return Promise.race([booted.then(() => Boolean(window.__logStore)), new Promise((resolve) => setTimeout(() => resolve(false), 250))]);
    `);
    if (ready) break;
    await delay(100);
  } while (Date.now() < bootDeadline);
  assert.ok(ready, '页面已完成初始化');
  const { session } = await post('/api/sessions/new', { title: '乐观气泡回归', opening: false, agentIds: ['xiaoyu'] });
  sid = session.id;
  assert.ok(sid, '新建了一个干净会话');
  const page = await cdp.eval(`
    await window.switchSession(${JSON.stringify(sid)});
    return { sid: window.sessionId, storeSid: window.__logState?.sid };
  `);
  assert.deepEqual(page, { sid, storeSid: sid }, '页面和日志均已切至测试会话');
  console.log('  OK   页面和日志均已切至干净会话');

  await cdp.eval(`await window.runTurn({ text: ${prompt} });`);
  assert.equal(await cdp.eval('return window.busy;'), false, '发送的一轮已经结束');
  console.log('  OK   发送的一轮已经结束');

  let settled;
  const deadline = Date.now() + 10_000;
  do {
    settled = await cdp.eval(`
      const state = window.__logState;
      const turns = state.turns || [];
      const lastUser = turns.findLastIndex((item) => item.role === 'user' && item.text === ${prompt});
      return {
        sid: state.sid,
        live: state.live != null,
        historyReady: lastUser >= 0 && turns.slice(lastUser + 1).some((item) => item.role === 'assistant' && item.text),
      };
    `);
    if (settled.sid === sid && !settled.live && settled.historyReady) break;
    await delay(50);
  } while (Date.now() < deadline);
  assert.deepEqual(settled, { sid, live: false, historyReady: true }, '轮末对账将当前回复交接到历史并清掉直播');
  console.log('  OK   轮末对账完成，历史已接管直播');

  const { session: saved } = await post('/api/sessions/select', { id: sid });
  const history = saved.turns.filter((item) => item.role === 'user').map((item) => item.text);
  const bubbles = await cdp.eval(`
    return [...document.querySelectorAll('#log .msg.user .bubble')].map((bubble) => bubble.textContent);
  `);
  assert.deepEqual(history, [text], '会话回读只有一条完整的主人消息');
  assert.deepEqual(bubbles, history, '屏幕只保留一颗内容与历史相同的主人气泡');
  console.log('  OK   历史与屏幕各有一条相同的主人消息');
} finally {
  cdp.close();
  if (sid) {
    const deleted = await post('/api/sessions/delete', { id: sid });
    assert.equal(deleted.ok, true, '清理临时会话');
  }
}

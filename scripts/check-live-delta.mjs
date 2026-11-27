/**
 * 【真增量落账门禁 · 2026-11-27 加】
 *
 * 验什么：服务端 ipt 契约的**前端那一半** —— store.applyLiveDelta。
 *   · 对得上 → 就地并进 live.items[i] 并通知重渲染
 *   · 任何一处对不上 → 返回 false（调用方退回快照对账）
 *
 * 为什么用 Node 直测而不是起浏览器：这段逻辑是纯数据变换，
 * 桩一个 window.__logState 就能验；起浏览器只会把「数据对不对」变成「画面像不像」。
 * 这也是这次事故的教训：文档写 ✅、门禁从没跑过 —— 所以这里每条断言都必须真调代码。
 */
const noop = () => {};
globalThis.window = {
  addEventListener: noop, removeEventListener: noop,
  localStorage: { getItem: () => null, setItem: noop },
  location: { search: '', href: 'http://127.0.0.1/' },
  requestAnimationFrame: (fn) => setTimeout(fn, 16),
  __logState: null,
};
globalThis.document = { addEventListener: noop, querySelector: () => null, createElement: () => ({ style: {}, setAttribute: noop }) };
globalThis.localStorage = globalThis.window.localStorage;
globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;

const store = await import('../src-ui/store.js');

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const reset = (live) => {
  window.__logState = { sid: 's1', turns: [], live, pendingUser: null, notes: [], windowStart: 0 };
  return window.__logState.live;
};

/* 1) 正常追加 */
{
  const live = reset({ running: true, nextSince: 5, items: [{ k: 'text', t: 'abc' }] });
  const r = store.applyLiveDelta('s1', { type: 'text', text: 'def', ipt: { i: 0, len: 6 } });
  ok(r === true && live.items[0].t === 'abcdef', '对得上 → 就地追加（abc+def=abcdef）', JSON.stringify(live.items));
}

/* 2) len 不连续 → 拒绝且不许改数据 */
{
  const live = reset({ running: true, items: [{ k: 'text', t: 'abc' }] });
  const r = store.applyLiveDelta('s1', { type: 'text', text: 'def', ipt: { i: 0, len: 99 } });
  ok(r === false && live.items[0].t === 'abc', 'len 对不上 → 拒绝且内容不变');
}

/* 3) 会话不符 */
{
  reset({ running: true, items: [{ k: 'text', t: 'a' }] });
  ok(store.applyLiveDelta('s2', { type: 'text', text: 'b', ipt: { i: 0, len: 2 } }) === false, '不是这一屏 → 拒绝');
}

/* 4) 这一轮没在跑 */
{
  reset({ running: false, items: [{ k: 'text', t: 'a' }] });
  ok(store.applyLiveDelta('s1', { type: 'text', text: 'b', ipt: { i: 0, len: 2 } }) === false, 'running=false → 拒绝');
}

/* 5) i 越界 / 类型不符 / 没 ipt / notice */
{
  reset({ running: true, items: [{ k: 'text', t: 'a' }] });
  ok(store.applyLiveDelta('s1', { type: 'text', text: 'b', ipt: { i: 9, len: 2 } }) === false, 'i 越界 → 拒绝');
  ok(store.applyLiveDelta('s1', { type: 'text', text: 'b', ipt: { i: 0, len: 2 }, notice: true }) === false, 'notice 帧 → 拒绝（交给快照）');
  ok(store.applyLiveDelta('s1', { type: 'text', text: 'b' }) === false, '没带 ipt → 拒绝');
  ok(store.applyLiveDelta('s1', { type: 'tool_start', ipt: { i: 0, len: 1 } }) === false, '非 text/reasoning → 拒绝');
  ok(store.applyLiveDelta(null, null) === false, 'null 入参 → 拒绝不抛');
}

/* 6) 类型不符：text 帧落到 think item 上 */
{
  reset({ running: true, items: [{ k: 'think', t: '想' }] });
  ok(store.applyLiveDelta('s1', { type: 'text', text: '话', ipt: { i: 0, len: 2 } }) === false, 'item 类型不符 → 拒绝');
}

/* 7) reasoning 走 think */
{
  const live = reset({ running: true, items: [{ k: 'think', t: '想' }] });
  const r = store.applyLiveDelta('s1', { type: 'reasoning', text: '一下', ipt: { i: 0, len: 3 } });
  ok(r === true && live.items[0].t === '想一下', 'reasoning → 并进 think');
}

/* 8) 空帧消费掉但不改内容 */
{
  const live = reset({ running: true, items: [{ k: 'text', t: 'abc' }] });
  const r = store.applyLiveDelta('s1', { type: 'text', text: '', ipt: { i: 0, len: 3 } });
  ok(r === true && live.items[0].t === 'abc', '空 text 帧 → 消费掉、内容不动');
}

/* 9) 版本号会涨（说明真的通知了 React） */
{
  reset({ running: true, items: [{ k: 'text', t: 'abc' }] });
  const v0 = store.getVersion();
  store.applyLiveDelta('s1', { type: 'text', text: 'd', ipt: { i: 0, len: 4 } });
  ok(store.getVersion() === v0 + 1, '追加后版本号 +1（React 会被通知）', String(v0) + '→' + String(store.getVersion()));
}

/* 10) 挂到 window.__logStore（index.html 调的就是这个键） */
{
  ok(typeof window.__logStore?.applyLiveDelta === 'function', 'window.__logStore.applyLiveDelta 已导出');
}

console.log('');
console.log('──── 真增量落账（前端）：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

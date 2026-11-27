/**
 * 流式自愈门禁（2026-11-23）
 *
 * 增量落账这件事只有一个决策点：`store.applyLiveDelta`。它一旦判错，
 * 屏幕上就是**错位、重影、半句话**，而且不会报错 —— 所以必须机器盯着。
 *
 * 这里在 Node 里桩一个 window，直接调真代码（不是复制一份逻辑），逐条断言：
 *
 *   ① 正常增量：追加到第 i 条，其余条目**对象引用不变**（行级 memo 靠它）
 *   ② 漏帧：ipt.len 对不上 → 拒绝，一个字都不写（由调用方拉快照对账）
 *   ③ 索引越界 / 空清单 → 拒绝
 *   ④ 串屏：sid 不是这一屏 → 拒绝
 *   ⑤ 这一轮没在跑 → 拒绝
 *   ⑥ 乱序快照：比屏上更旧的快照（nextSince 更小）不许覆盖
 *   ⑦ 更新的快照：正常接管
 *   ⑧ 换轮：turnId 变了 → 接管（上一轮的东西不许留在屏幕上）
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  ✔ ' + m); }
  else { fail++; console.log('  ✘ ' + m + (extra === undefined ? '' : '\n      ' + String(extra))); }
};

/* ── 桩：store.js 只认 window.__logState / window.sessionId ── */
const STATE = { sid: 's1', turns: [], live: null };
global.window = {
  __logState: STATE,
  sessionId: 's1',
  dispatchEvent: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
};

const store = await import(pathToFileURL(path.join(ROOT, 'src-ui/store.js')).href);

const mkLive = (over) => ({
  running: true, startedAt: 1000, turnId: 'turn-A', nextSince: 5,
  items: [{ k: 'text', t: '你好' }, { k: 'tool', id: 'x', name: 'read_file', status: 'ok', output: '' }],
  ...over,
});

console.log('流式自愈门禁（Node 直测 store.applyLiveDelta）');

/* ① 正常增量 */
STATE.live = mkLive();
const keepOther = STATE.live.items[1];
const r1 = store.applyLiveDelta('s1', { type: 'text', text: '世界', ipt: { i: 0, k: 'text', len: 4 } });
ok(r1 === true, '正常增量被接受');
ok(String(STATE.live.items[0].t) === '你好世界', '正文正确追加（你好 + 世界）');
ok(STATE.live.items[1] === keepOther, '没动的那一条，对象引用原地保留（行级 memo 的前提）');

/* ② 漏帧：长度对不上 */
const before = String(STATE.live.items[0].t);
const r2 = store.applyLiveDelta('s1', { type: 'text', text: '啊', ipt: { i: 0, k: 'text', len: 999 } });
ok(r2 === false, 'ipt.len 对不上 → 拒绝（交给快照对账，不硬猜）');
ok(String(STATE.live.items[0].t) === before, '拒绝时一个字都没写进去');

/* ③ 索引越界 / 没有 ipt */
ok(store.applyLiveDelta('s1', { type: 'text', text: 'x', ipt: { i: 9, k: 'text', len: 1 } }) === false, '第 i 条不存在 → 拒绝');
ok(store.applyLiveDelta('s1', { type: 'text', text: 'x' }) === false, '帧上没有 ipt → 拒绝');

/* ④ 串屏 */
ok(store.applyLiveDelta('s2', { type: 'text', text: 'x', ipt: { i: 0, k: 'text', len: 3 } }) === false, 'sid 不是这一屏 → 拒绝（防串屏）');

/* ⑤ 这一轮没在跑 */
const liveNow = STATE.live;
STATE.live = { ...liveNow, running: false };
ok(store.applyLiveDelta('s1', { type: 'text', text: 'x', ipt: { i: 0, k: 'text', len: 3 } }) === false, 'running=false → 拒绝');
STATE.live = liveNow;

/* ⑥ 乱序快照：更旧的 nextSince 不许覆盖 */
const snap0 = STATE.live;
const stale = store.setLive('s1', mkLive({ nextSince: 3, items: [{ k: 'text', t: '旧内容' }] }));
ok(stale === false, '比屏上更旧的快照（nextSince 更小）→ 拒绝');
ok(STATE.live === snap0, '被拒绝的快照没有污染状态');

/* ⑦ 更新的快照正常接管 */
const fresh = store.setLive('s1', mkLive({ nextSince: 9, items: [{ k: 'text', t: '你好世界，继续' }] }));
ok(fresh === true, '更新的快照 → 接受');
ok(String(STATE.live.items[0].t) === '你好世界，继续', '清单换成了快照那份');

/* ⑧ 换轮（turnId 变）也要接管 */
const newTurn = store.setLive('s1', {
  running: true, startedAt: 2000, turnId: 'turn-B', nextSince: 1,
  items: [{ k: 'text', t: '新一轮' }],
});
ok(newTurn === true, '换轮（turnId 变了）→ 接受，旧轮不许留在屏上');
ok(String(STATE.live.items[0].t) === '新一轮', '屏幕内容已是新一轮');

/* ⑨ 收尾：running=false 且带 awaitingHistory 时直接落账（不等 250ms 缓冲） */
const done = store.setLive('s1', { running: false, startedAt: 2000, turnId: 'turn-B', awaitingHistory: true, events: [] });
ok(done === true, '收尾快照被接受');

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

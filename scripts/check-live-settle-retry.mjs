import assert from 'node:assert/strict';

const noop = () => {};
const classList = { toggle: noop, add: noop, remove: noop };
globalThis.document = {
  getElementById: () => ({ classList }),
  createElement: () => ({}),
};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem: noop } });

globalThis.window = {};
window.__switchGen = 0;
window.sessionId = 'S1';
window.picked = new Set();
window.attachments = [];
window.turnsInFlight = new Map();
window.sessionsCache = [];
window.sessList = { classList, appendChild: noop };
window.sessHint = null;
window.leaveBulkIfEmpty = noop;
window.paintSessNow = noop;
window.paintMemoryFlag = noop;
window.loadPendingQueue = noop;
window.closeSessPanel = noop;
window.syncSendBtn = noop;
window.showSending = noop;
window.hideSending = noop;
window.hidingSendingSafe = noop;
window.releaseComposer = noop;
window.refreshSessions = async () => {};
window.fetchTimed = async () => ({ text: async () => '{}' });
window.loadTopCfg = async () => {};

const { settleLiveHistory, logSetLive } = await import('../public/ui/chat.js?live-settle-retry=1');
window.__logState.sid = 'S1';

const ended = {
  sessionId: 'S1',
  running: false,
  turnId: 'T-retry',
  startedAt: 100,
  items: [{ k: 'text', t: '刚回复的完整文本' }],
};
assert.equal(logSetLive('S1', { ...ended, running: true }), true);

let selectCalls = 0;
let selectHandler = async () => ({
  ok: true,
  json: async () => ({ session: { id: 'S1', turns: [] } }),
});
let liveNow = ended;
globalThis.fetch = async (url) => {
  if (url.startsWith('/api/chat/live?')) {
    return { ok: true, json: async () => liveNow };
  }
  assert.equal(url, '/api/sessions/select');
  selectCalls++;
  return selectHandler(url);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(predicate, label) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail(label);
    await sleep(50);
  }
}

const timeout = setTimeout(() => {
  console.error('live settle retry gate timed out');
  process.exit(1);
}, 45000);

try {
  assert.equal(await settleLiveHistory('S1', ended), true);
  assert.equal(selectCalls, 6, '首轮对账应保持既有 6 次拉历史');
  assert.equal(window.__logState.live?.awaitingHistory, true, '历史未接住时应进入 awaitingHistory 终态');

  const beforeRetry = selectCalls;
  await waitFor(() => selectCalls > beforeRetry, 'awaitingHistory 后应再次触发 settleLiveHistory 重试');
  assert.equal(window.__logState.live?.awaitingHistory, true, '历史仍未接住时应继续停留在 awaitingHistory');

  selectHandler = async () => ({
    ok: true,
    json: async () => ({
      session: {
        id: 'S1',
        turns: [
          { role: 'user', turn: 'T-retry', text: '提问' },
          { role: 'assistant', turn: 'T-retry', text: '刚回复的完整文本' },
        ],
      },
    }),
  });
  await waitFor(() => window.__logState.live === null, '完整历史接住后应清除 live');
  assert.equal(window.__logState.turns?.at(-1)?.text, '刚回复的完整文本');

  const settledCalls = selectCalls;
  await sleep(2600);
  assert.equal(selectCalls, settledCalls, '成功后应停止重试，普通成功链不得继续新增请求');

  /* 【#804】子 Agent 干活时插话 + 压缩：历史里只剩同 turnId 的早期 assistant、
   * 本轮最后一段正文被压缩折走时，绝不能误判“历史已接住”而清掉 live（会整段消失）。
   * 此时应走 awaitingHistory 终态并由 #799 自排重试接管，等完整尾段落盘再交接。 */
  const ended2 = {
    sessionId: 'S1',
    running: false,
    turnId: 'T-sub-compress',
    startedAt: 200,
    items: [
      { k: 'text', t: '前期进展' },
      { k: 'worker', t: '' },
      { k: 'user', t: '插话的问题' },
      { k: 'text', t: '插话后的完整回复尾段' },
    ],
  };
  assert.equal(logSetLive('S1', { ...ended2, running: true }), true);
  liveNow = ended2;
  selectCalls = 0;
  selectHandler = async () => ({
    ok: true,
    json: async () => ({
      session: {
        id: 'S1',
        turns: [
          { role: 'user', turn: 'T-sub-compress', text: '原提问' },
          { role: 'assistant', turn: 'T-sub-compress', text: '前期进展' },
          { role: 'user', turn: 'T-sub-compress', text: '插话的问题', steer: true },
          { role: 'assistant', turn: 'T-sub-compress', csum: true, text: '（压缩摘要）' },
        ],
      },
    }),
  });
  assert.equal(await settleLiveHistory('S1', ended2), true);
  assert.equal(window.__logState.live?.awaitingHistory, true,
    '尾段被压缩折走时历史未真正接住，必须停在 awaitingHistory 而非清 live');

  selectHandler = async () => ({
    ok: true,
    json: async () => ({
      session: {
        id: 'S1',
        turns: [
          { role: 'user', turn: 'T-sub-compress', text: '原提问' },
          { role: 'assistant', turn: 'T-sub-compress', text: '前期进展' },
          { role: 'user', turn: 'T-sub-compress', text: '插话的问题', steer: true },
          { role: 'assistant', turn: 'T-sub-compress', text: '插话后的完整回复尾段' },
        ],
      },
    }),
  });
  await waitFor(() => window.__logState.live === null, '尾段落盘后自排重试应完成交接');
  assert.equal(window.__logState.turns?.at(-1)?.text, '插话后的完整回复尾段');

  /* 【#804 真漏口】大轮末段只有工具/子Agent事件、没有新正文时，lastText 命中本轮
   * 早期一段——若插话 user 还没落进 turns 就判接住，会清掉 live、插话气泡消失。 */
  const ended3 = {
    sessionId: 'S1',
    running: false,
    turnId: 'T-sub-steer',
    startedAt: 300,
    items: [
      { k: 'text', t: '已说完的正文' },
      { k: 'worker', t: '' },
      { k: 'user', t: '别停继续干' },
      { k: 'tool', t: '' },
    ],
  };
  assert.equal(logSetLive('S1', { ...ended3, running: true }), true);
  liveNow = ended3;
  selectHandler = async () => ({
    ok: true,
    json: async () => ({
      session: {
        id: 'S1',
        turns: [
          { role: 'user', turn: 'T-sub-steer', text: '原提问' },
          { role: 'assistant', turn: 'T-sub-steer', text: '已说完的正文' },
        ],
      },
    }),
  });
  assert.equal(await settleLiveHistory('S1', ended3), true);
  assert.equal(window.__logState.live?.awaitingHistory, true,
    '插话还没落进历史时不得清 live（否则插话气泡闪现后消失）');

  selectHandler = async () => ({
    ok: true,
    json: async () => ({
      session: {
        id: 'S1',
        turns: [
          { role: 'user', turn: 'T-sub-steer', text: '原提问' },
          { role: 'assistant', turn: 'T-sub-steer', text: '已说完的正文' },
          { role: 'user', turn: 'T-sub-steer', text: '别停继续干', steer: true },
        ],
      },
    }),
  });
  await waitFor(() => window.__logState.live === null, '插话落盘后自排重试应完成交接');
  assert.equal(window.__logState.turns?.at(-1)?.text, '别停继续干');
  console.log('STEER_SCENE_OK');

  console.log('通过：awaitingHistory 后低频重试触发、成功后停重试；子路尾段缺失不误清 live');
} finally {
  clearTimeout(timeout);
}

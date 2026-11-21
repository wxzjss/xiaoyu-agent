import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const noop = () => {};
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const classList = { toggle: noop, add: noop, remove: noop };
globalThis.document = {
  getElementById: () => ({ classList }),
  createElement: () => ({}),
};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem: noop } });
let topGate;
let liveGate;
let badId;
const liveCalls = new Map();
globalThis.fetch = async (url) => {
  if (url === '/api/debug-log') return {};
  assert.match(url, /^\/api\/chat\/live\?sessionId=/);
  const sid = new URL(url, 'http://localhost').searchParams.get('sessionId');
  liveCalls.set(sid, (liveCalls.get(sid) || 0) + 1);
  if (liveGate?.sid === sid && liveCalls.get(sid) === 2) {
    liveGate.entered.resolve();
    await liveGate.release.promise;
    return { json: async () => ({ running: true }) };
  }
  return { json: async () => ({ running: false }) };
};
globalThis.window = {
  __switchGen: 0,
  sessionId: 'A',
  picked: new Set(), attachments: [], turnsInFlight: new Map(), sessionsCache: [],
  sessList: { classList, appendChild: noop }, sessHint: null,
  leaveBulkIfEmpty: noop, paintSessNow: noop, paintMemoryFlag: noop,
  loadPendingQueue: noop, closeSessPanel: noop, syncSendBtn: noop,
  showSending: noop, hideSending: noop, hidingSendingSafe: noop, releaseComposer: noop,
  refreshSessions: async () => {},
  fetchTimed: async (url, { body }) => {
    assert.equal(url, '/api/sessions/select');
    const { id } = JSON.parse(body);
    const result = id === badId ? { error: 'not found' }
      : { session: { id, title: id, turns: [{ text: `history-${id}` }] } };
    return { text: async () => JSON.stringify(result) };
  },
  loadTopCfg: async () => {
    if (window.sessionId === topGate?.sid) {
      topGate.entered.resolve();
      await topGate.release.promise;
    }
  },
};
const { followLive, logSetLive, settleLiveHistory, switchSession } = await import('../public/ui/chat.js');
// The real list renderer uses the same hint element for empty state.
window.sessHint = { classList };

function gate(sid) {
  return { sid, entered: deferred(), release: deferred() };
}
function assertHistory(sid) {
  assert.equal(window.sessionId, sid);
  assert.equal(window.__logState.sid, sid);
  assert.deepEqual(window.__logState.turns, [{ text: `history-${sid}` }]);
}

const timeout = setTimeout(() => {
  console.error('Session switch regression timed out');
  process.exit(1);
}, 5000);
try {
  topGate = gate('B');
  const b = switchSession('B');
  await topGate.entered.promise;
  assert.equal(await switchSession('C'), true);
  topGate.release.resolve();
  await b;
  assertHistory('C');

  topGate = gate('D');
  const d = switchSession('D');
  await topGate.entered.promise;
  badId = 'missing';
  assert.equal(await switchSession(badId), false);
  topGate.release.resolve();
  await d;
  assertHistory('D');

  liveGate = gate('E');
  const e = switchSession('E');
  await liveGate.entered.promise;
  assert.equal(await switchSession('F'), true);
  liveGate.release.resolve();
  await e;
  assertHistory('F');
  assert.equal(window.busy, false);
  console.log('通过：旧历史、失败切换、延迟发送状态三种交错顺序');

  const originalFetch = globalThis.fetch;
  const started = deferred();
  const history = deferred();
  const oldLive = { sessionId: 'F', running: true, turnId: 'old', startedAt: 10, items: [{ k: 'text', t: '上一轮内容' }] };
  assert.equal(logSetLive('F', oldLive), true);
  globalThis.fetch = (url) => {
    assert.equal(url, '/api/sessions/select');
    started.resolve();
    return history.promise.then((turns) => ({ json: async () => ({ session: { id: 'F', turns } }) }));
  };
  const oldSettlement = settleLiveHistory('F', { sessionId: 'F', running: false, turnId: 'old', startedAt: 10 });
  await started.promise;
  assert.equal(window.__logState.live, oldLive, '等待历史期间保留上一轮直播');
  const nextLive = { sessionId: 'F', running: true, turnId: 'next', startedAt: 20, items: [] };
  assert.equal(logSetLive('F', nextLive), true);
  history.resolve([{ role: 'assistant', turn: 'old', text: '上一轮内容' }]);
  assert.equal(await oldSettlement, false, '旧轮历史回包不会结束新轮');
  assert.equal(window.__logState.live, nextLive);
  let requests = 0;
  const nextHistory = deferred();
  globalThis.fetch = (url) => {
    assert.equal(url, '/api/sessions/select');
    requests++;
    return nextHistory.promise.then((turns) => ({ json: async () => ({ session: { id: 'F', turns } }) }));
  };
  const ended = { sessionId: 'F', running: false, turnId: 'next', startedAt: 20 };
  const first = settleLiveHistory('F', ended);
  const duplicate = settleLiveHistory('F', { ...ended });
  nextHistory.resolve([{ role: 'assistant', turn: 'next', text: '本轮完成' }]);
  assert.deepEqual(await Promise.all([first, duplicate]), [true, true]);
  assert.equal(requests, 1, '同轮并发收尾共享一次历史请求');
  assert.equal(window.__logState.live, null);
  assert.equal(window.__logState.turns[0].text, '本轮完成');
  console.log('通过：缺 items 的结束能交接历史，旧轮回包不会清掉新轮');

  const { getSnapshot, pushPendingUser, setHistory } = await import('../src-ui/store.js');
  const { buildMerged } = await import('../src-ui/items.js');
  const nativeSetTimeout = globalThis.setTimeout;
  const nativeSetInterval = globalThis.setInterval;
  let poll;
  globalThis.setTimeout = (callback, delay, ...args) => nativeSetTimeout(callback, delay === 700 ? 0 : delay, ...args);
  globalThis.setInterval = (callback) => { poll = callback; return callback; };
  window.followingBySession = new Map();
  window.stopFollow = (id) => window.followingBySession.delete(id);
  try {
    const response = (turns) => ({ json: async () => ({ session: { id: 'F', turns } }) });
    const startRound = (turnId, startedAt) => {
      const snapshot = { sessionId: 'F', running: true, turnId, startedAt, items: [{ k: 'text', t: `回复-${turnId}` }] };
      assert.equal(logSetLive('F', snapshot), true);
      return { snapshot, terminal: { sessionId: 'F', running: false, turnId, startedAt } };
    };
    const initial = startRound('initial-empty', 30);
    let calls = 0;
    globalThis.fetch = async () => response(++calls === 1 ? [] : [{ role: 'assistant', turn: 'initial-empty', text: '回复-initial-empty' }]);
    assert.equal(await settleLiveHistory('F', initial.terminal), true);
    assert.equal(calls, 2, '首读空数组后等待真正落盘');
    assert.equal(getSnapshot().live, null);

    for (const [turnId, stale] of [['old-history', true], ['fetch-error', false]]) {
      const { snapshot, terminal } = startRound(turnId, stale ? 40 : 50);
      pushPendingUser({ text: `提问-${turnId}` });
      window.turnsInFlight.set('F', { adopted: true });
      window.busy = true;
      let hidden = 0;
      let synced = 0;
      window.hideSending = () => { hidden++; };
      window.syncSendBtn = () => { synced++; };
      calls = 0;
      globalThis.fetch = async (url) => {
        if (url.startsWith('/api/chat/live?')) return { json: async () => terminal };
        assert.equal(url, '/api/sessions/select');
        calls++;
        if (!stale) throw new Error('模拟网络断开');
        return response([{ role: 'assistant', turn: 'previous', text: snapshot.items[0].t }]);
      };
      const settled = deferred();
      window.refreshSessions = async () => settled.resolve();
      const otherEntry = settleLiveHistory('F', terminal);
      followLive('F', 0);
      await poll();
      assert.equal(await otherEntry, true);
      await settled.promise;
      const screen = getSnapshot();
      assert.equal(calls, 6, '两个入口共用六次重试');
      assert.equal(screen.live.running, false);
      assert.equal(screen.live.awaitingHistory, true);
      assert.equal(screen.live.items, snapshot.items, '历史落后或请求失败仍保留已显示正文');
      const rendered = buildMerged(screen);
      const replies = rendered.items.filter((item) => item.kind === 'assistant' && item.bubbles?.includes(snapshot.items[0].t));
      assert.equal(replies.length, 1, '消息列表中已有输出只出现一次');
      assert.equal(replies[0].isLive, false, '已结束的回复不再显示流式动画');
      assert.equal(rendered.running, false);
      assert.ok(screen.pendingUser.some((item) => item.text === `提问-${turnId}`));
      assert.equal(window.busy, false);
      assert.equal(window.turnsInFlight.has('F'), false);
      assert.equal(window.followingBySession.has('F'), false);
      assert.equal(hidden, 1);
      assert.equal(synced, 1);
      if (stale) {
        setHistory('G', []);
        assert.equal(getSnapshot().live, null, '暂存回复不进其他会话');
        setHistory('F', []);
        assert.equal(getSnapshot().live, screen.live, '切回时恢复未完成历史交接的回复');
      }
      globalThis.fetch = async () => response([
        { role: 'user', turn: turnId, text: `提问-${turnId}` },
        { role: 'assistant', turn: turnId, text: snapshot.items[0].t },
      ]);
      assert.equal(await settleLiveHistory('F', terminal), true);
      assert.equal(getSnapshot().live, null, '完整历史接管后移除静态直播');
      assert.equal(getSnapshot().pendingUser.length, 0);
    }

    const switched = startRound('switching', 60);
    const waiting = deferred();
    globalThis.fetch = (url, options) => url === '/api/sessions/select'
      ? waiting.promise : originalFetch(url, options);
    const obsolete = settleLiveHistory('F', switched.terminal);
    assert.equal(await switchSession('G'), true);
    waiting.resolve(response([{ role: 'assistant', turn: 'switching', text: '回复-switching' }]));
    assert.equal(await obsolete, false, '切会话后无法写入旧轮历史');
    assertHistory('G');
  } finally {
    globalThis.setTimeout = nativeSetTimeout;
    globalThis.setInterval = nativeSetInterval;
    globalThis.fetch = originalFetch;
  }
  console.log('通过：空历史后接管、连续旧历史、请求失败、并发跟播收尾和切会话');

  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  function inline(name) {
    const match = html.match(new RegExp(`^async function ${name}\\([^\\n]*\\{[\\s\\S]*?^\\}`, 'm'));
    assert.ok(match, `找不到内联函数 ${name}`);
    return match[0];
  }
  const sent = [];
  const insertReply = deferred();
  const interjectContext = {
    sessionId: 'A', busy: true, input: { value: '' }, attachments: [{ path: 'new-draft.txt' }],
    turnsInFlight: new Map([['A', {}]]), pendingRewindBubble: null, pendingResume: false,
    lastInterjectText: '', _sendFeedbackAt: 0, document: { querySelectorAll: () => [] },
    syncSendBtn: noop, autosizeInput: noop, renderAttachBar: noop,
    fetch: (url, options) => {
      assert.equal(url, '/api/interject');
      sent.push(JSON.parse(options.body));
      return insertReply.promise;
    },
    runTurn: (args) => sent.push(JSON.parse(JSON.stringify(args))),
  };
  runInNewContext(inline('interject'), interjectContext);
  const insertion = interjectContext.interject({ text: '', atts: [{ path: 'queued.txt' }] });
  insertReply.resolve({ json: async () => ({ ok: true, running: false }) });
  await insertion;
  assert.deepEqual(sent.map((item) => item.sessionId || item.resume), ['A', true]);
  assert.equal(sent[0].attachments[0].path, 'queued.txt');
  assert.equal(interjectContext.attachments[0].path, 'new-draft.txt');
  console.log('通过：轮末纯附件插话只提交一次，接着回答并保留新草稿');

  const badge = {};
  const replies = [];
  let cfgStarted;
  const ctx = {
    sessionId: 'A', currentIdentityName: '', identityBadgeRequest: 0,
    topCfgRequest: 0, cfgState: {}, cfgMenuFor: null,
    document: { getElementById: () => badge }, paintTopCfg: noop, closeCfgMenu: noop,
    alert: () => assert.fail('旧会话的错误不应打断当前会话'),
    fetch: (url, options) => {
      const reply = deferred();
      const pending = { url, options, reply };
      if (url.startsWith('/api/session-config?')) cfgStarted.resolve(pending);
      else replies.push(pending);
      return reply.promise.then((data) => {
        if (data instanceof Error) throw data;
        return { json: async () => data };
      });
    },
  };
  runInNewContext(inline('refreshIdentityBadge') + '\n' + inline('loadTopCfg') + '\n' + inline('setSessionCfg'), ctx);
  const oldIdentity = ctx.refreshIdentityBadge();
  ctx.sessionId = 'B';
  const newIdentity = ctx.refreshIdentityBadge();
  replies.pop().reply.resolve({ ok: true, current: 'b', identities: [{ id: 'b', name: '身份 B' }] });
  await newIdentity;
  replies.pop().reply.resolve(new Error('旧会话请求失败'));
  await oldIdentity;
  assert.equal(ctx.currentIdentityName, '身份 B');

  ctx.refreshIdentityBadge = async () => {};
  ctx.sessionId = 'D';
  ctx.cfgState = { sessionId: 'D' };
  const staleSet = ctx.setSessionCfg({ level: 'high' });
  const staleSetReply = replies.pop();
  assert.equal(staleSetReply.url, '/api/session-config/set');
  assert.deepEqual(JSON.parse(staleSetReply.options.body), { sessionId: 'D', level: 'high' });
  ctx.sessionId = 'E';
  cfgStarted = deferred();
  const newSessionCfg = ctx.loadTopCfg();
  const newSessionReply = await cfgStarted.promise;
  const selectedCfg = { sessionId: 'E', levels: [{ id: 'auto' }] };
  newSessionReply.reply.resolve(selectedCfg);
  await newSessionCfg;
  staleSetReply.reply.resolve({ sessionId: 'D', levels: [{ id: 'high' }] });
  await staleSet;
  assert.deepEqual(ctx.cfgState, selectedCfg);
  console.log('通过：旧会话设置迟到回包不会覆盖当前会话');

  ctx.sessionId = 'B';
  cfgStarted = deferred();
  const oldCfg = ctx.loadTopCfg();
  const oldReply = await cfgStarted.promise;
  assert.match(oldReply.url, /sessionId=B$/);
  ctx.sessionId = 'C';
  cfgStarted = deferred();
  const newCfg = ctx.loadTopCfg();
  const newReply = await cfgStarted.promise;
  assert.match(newReply.url, /sessionId=C$/);
  newReply.reply.resolve({ model: 'C' });
  await newCfg;
  oldReply.reply.resolve({ model: 'B' });
  await oldCfg;
  assert.equal(ctx.cfgState.model, 'C');
  console.log('通过：内联身份请求迟到失败、配置成功回包乱序');
} finally {
  clearTimeout(timeout);
}

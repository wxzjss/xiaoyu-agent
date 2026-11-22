#!/usr/bin/env node
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from './_cdp-connect.mjs';
import { openBrowser } from './_test-instance.mjs';
import { makeTempDir } from './_tmp.mjs';

const data = makeTempDir('xy-steer-and-models-');
const workspace = join(data, 'workspace');
mkdirSync(workspace);
writeFileSync(join(data, '.env'), '');

const before = '插话前的回复';
const after = '插话后的回复';
const turnText = '开始插话回归';
const turnModel = 'qa-steer';
const ownerText = '主人中途补充';
const mateText = '小鲸中途补充';
const credentials = { chat: 'qa-private-chat-key', image: 'qa-private-image-key', explicit: 'qa-private-manual-key' };
const ids = { chat: ['qa-chat-only'], image: ['qa-image-a', 'qa-image-z'], explicit: ['qa-explicit-only'] };
const discovery = [];
let testStreamStarted = false;
const continueReply = Promise.withResolvers();
const finishReply = Promise.withResolvers();
const upstream = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url?.endsWith('/models')) {
    if (req.url === '/slow/v1/models') return;
    if (req.url === '/missing/v1/models' || req.url === '/fallback/v1/models') return res.writeHead(404).end();
    if (req.url === '/missing/models') return res.writeHead(401).end('测试凭据被拒绝');
    const auth = req.headers.authorization;
    const kind = Object.keys(credentials).find((k) => auth === `Bearer ${credentials[k]}`);
    if (kind) discovery.push({ path: req.url, kind });
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ data: (ids[kind] ?? []).map((id) => ({ id })) }));
  }
  if (req.method !== 'POST' || req.url !== '/steer/v1/chat/completions') return res.writeHead(404).end();
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (!body.stream) return res.end(JSON.stringify({ choices: [{ message: { content: '本地测试回复' }, finish_reason: 'stop' }] }));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
  const hasUserText = (text) => body.messages.some((msg) => msg.role === 'user' && typeof msg.content === 'string' && msg.content.includes(text));
  if (body.model === turnModel && hasUserText(turnText) && !hasUserText(ownerText)) {
    testStreamStarted = true;
    // 使用完整段落，确保流式解析器暂存段尾时，可见标记已经到达界面。
    emit({ content: before + '。这是分段发送的第一段正文，现在还在等主人补充信息。收到补充之前，本地模型会保持这次连接，供测试读取直播快照和屏幕。' });
    await continueReply.promise;
    emit({ content: after + '。这是分段发送的第二段正文，写完后才会结束这一轮。结束前，本地模型保持连接，供测试读取两段回复和中间的插话。' });
    await finishReply.promise;
  } else if (!hasUserText(ownerText)) {
    emit({ content: '本地测试回复' });
  }
  emit({}, 'stop');
  res.end('data: [DONE]\n\n');
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');
const upstreamBase = `http://127.0.0.1:${upstream.address().port}`;
const turnBase = upstreamBase + '/steer/v1';

async function until(probe, label) {
  const deadline = Date.now() + 10_000;
  do {
    const result = await probe();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error('等待超时：' + label);
}

let server, browser, cdp;
let failed = false;
try {
  Object.assign(process.env, {
    MINI_AGENT_DATA: data, MINI_AGENT_QUIET: '1', XY_TEST_INSTANCE: '1', WORKSPACE: workspace,
    BASE_URL: turnBase, MODEL: turnModel, API_KEY: 'qa-steer',
  });
  const { startServer } = await import('../src/server.mjs');
  globalThis.window = {};
  const { buildMerged } = await import('../src-ui/items.js');
  server = await startServer({ port: 0, quiet: true, selfCheck: false });
  async function api(route, payload) {
    const res = await fetch(server.url + route, {
      signal: AbortSignal.timeout(15_000),
      ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
    assert.ok(res.ok, `${route} 返回 ${res.status}`);
    return res.json();
  }
  // 测试只验证现场插话。开机续跑定时器可能读到当前轮刚写入的断点账。
  const restart = await api('/api/features/set', { id: 'selfRestart', enabled: false });
  assert.equal(restart.on, false);
  const { session: { id } } = await api('/api/sessions/new', { title: '插话行为回归', opening: false, agentIds: ['xiaoyu'] });
  const { model: savedTurnModel } = await api('/api/models/save', { baseURL: turnBase, model: turnModel, kind: 'chat', apiKey: 'qa-steer' });
  const bound = await api('/api/session-config/set', { sessionId: id, modelId: savedTurnModel.id });
  assert.equal(bound.modelId, savedTurnModel.id, '测试会话使用显式绑定的回环模型');
  const live = () => api('/api/chat/live?sessionId=' + encodeURIComponent(id));
  browser = await openBrowser({ url: server.url, profile: makeTempDir('xy-steer-browser-') });
  cdp = await connect({ port: browser.cdpPort, match: server.url });
  await until(() => cdp.eval(`if (typeof booted === 'undefined') return false; await booted; return sessionId === ${JSON.stringify(id)} && !!window.__logStore;`), '会话页面就绪');
  await cdp.eval(`window.__qaTurn = runTurn({ text: ${JSON.stringify(turnText)} });`);
  await until(() => testStreamStarted, '测试轮到达已绑定的假模型');
  const liveHasText = async (text) => {
    const snapshot = await live();
    return snapshot.items?.some((item) => item.k === 'text' && item.t.includes(text)) ? snapshot : null;
  };
  await until(() => liveHasText(before), '首段直播正文');
  const rowSelector = '#log .msg';
  const screen = () => cdp.eval(`return [...document.querySelectorAll(${JSON.stringify(rowSelector)})].map((row) => row.textContent);`);
  await until(async () => (await screen()).some((row) => row.includes(before)), '屏幕出现首段正文');
  await cdp.eval(`await interject({ text: ${JSON.stringify(ownerText)} });`);
  await until(async () => (await screen()).some((row) => row.includes(ownerText)), '没有后续模型事件时主人插话仍立即显示');
  await api('/api/identity/set', { id: 'whale', sessionId: id });
  const queued = await api('/api/interject', { sessionId: id, message: mateText, atChars: before.length });
  assert.equal(queued.steered, true);
  assert.equal(queued.running, true);
  continueReply.resolve();

  const snapshot = await until(() => liveHasText(after), '第二段直播正文');
  assert.equal(snapshot.running, true);
  assert.deepEqual(snapshot.events.filter((ev) => ev.type === 'steer').map(({ text, who }) => [text, who]), [
    [ownerText, '主人'], [mateText, '小鲸'],
  ], '每次发送只产生一条带实际身份的插话事件');
  const projected = buildMerged({ sid: id, turns: [], live: snapshot }).items.flatMap((row) => {
    if (row.steer) return [[row.kind, row.text, row.who, row.tag]];
    if (row.kind !== 'assistant') return [];
    return row.bubbles.flatMap((bubble) => [before, after].filter((text) => bubble.includes(text)).map((text) => ['assistant', text]));
  });
  assert.deepEqual(projected, [
    ['assistant', before], ['user', ownerText, '主人', '插话'], ['mate', mateText, '小鲸', '插话'], ['assistant', after],
  ], '两个身份的插话在直播投影中只出现一次并夹在两段回复之间');
  const displayed = await until(async () => {
    const rows = await screen();
    return rows.some((row) => row.includes(after)) && rows.some((row) => row.includes(mateText)) ? rows : null;
  }, '屏幕出现第二段正文和小鲸插话');
  assert.deepEqual(displayed.flatMap((row) => [before, ownerText, mateText, after].filter((text) => row.includes(text))),
    [before, ownerText, mateText, after], '浏览器没有重复或错位的插话气泡');
  finishReply.resolve();
  await cdp.eval('await window.__qaTurn;');
  console.log('通过：插话立即显示、按身份署名、夹在回复中间且不双画');

  const modelBase = upstreamBase + '/v1';
  for (const kind of ['chat', 'image']) {
    const saved = await api('/api/models/save', { baseURL: modelBase, model: `qa-${kind}`, kind, apiKey: credentials[kind] });
    assert.ok(saved.model?.id, `已保存 ${kind} 夹具模型`);
  }
  for (const [kind, key, count] of [['chat', '', 2], ['image', '', 2], ['explicit', credentials.explicit, 1]]) {
    const start = discovery.length;
    const result = await api('/api/models/discover', { base: upstreamBase + '/', kind: kind === 'chat' ? 'chat' : 'image', key });
    assert.equal(result.ok, true);
    assert.deepEqual(result.ids, ids[kind]);
    assert.equal(result.keyCount, count);
    assert.deepEqual(discovery.slice(start), [{ path: '/v1/models', kind }], '规范化地址并使用正确的单个 Bearer 凭据');
  }
  const fallback = await api('/api/models/discover', { base: upstreamBase + '/fallback', key: credentials.explicit });
  assert.equal(fallback.url, upstreamBase + '/fallback/models');
  assert.deepEqual(fallback.ids, ids.explicit);
  const denied = await api('/api/models/discover', { base: upstreamBase + '/missing', key: credentials.explicit });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /401/);
  const timedOut = await api('/api/models/discover', { base: upstreamBase + '/slow/v1', key: credentials.explicit });
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.error, /太久|超时/);
  const log = readFileSync(join(data, '.state', 'diag.log'), 'utf8');
  for (const key of Object.values(credentials)) assert.ok(!log.includes(key), '诊断日志未写入完整凭据');
  console.log('通过：模型发现使用单个 Key，支持类型优先、显式覆盖、地址回退及超时');

  const form = await cdp.eval(`
    const base = document.getElementById('mdlBase');
    const key = document.getElementById('mdlKey');
    const model = document.getElementById('mdlModel');
    const picker = document.getElementById('mdlModelPreset');
    const hint = document.getElementById('mdlModelHint');
    const button = document.getElementById('mdlDiscoverBtn');
    const options = () => [...picker.options].map((option) => option.value).filter(Boolean);
    const fillBase = (value) => {
      base.value = value;
      base.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const pull = async () => {
      button.click();
      const deadline = Date.now() + 5000;
      while (button.disabled && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
      if (button.disabled) throw new Error('模型发现按钮没有恢复');
      return { ids: options(), hint: hint.textContent, model: model.value };
    };
    document.getElementById('mdlKindImage').click();
    if (key.value) key.value = '';
    model.value = '';
    fillBase(${JSON.stringify(modelBase)});
    const presets = options();
    const discovered = await pull();
    key.value = ${JSON.stringify(credentials.explicit)};
    const explicit = await pull();
    fillBase(${JSON.stringify(upstreamBase + '/missing')});
    const otherPresets = options();
    const missing = await pull();
    return { presets, discovered, explicit, otherPresets, missing };
  `);
  assert.ok(form.presets.length > 0 && form.otherPresets.length > 0, '模型下拉有厂商预设兜底');
  assert.deepEqual(form.discovered.ids, ids.image, '出图表单下拉只显示所选 Key 的真实模型');
  assert.equal(form.discovered.model, ids.image[0]);
  /* 【2026-11-22 改·文案跟着实现走】
   * 现在的提示是「N 个模型（用已保存的 image Key（尾 -key） 拉的）」——
   * 比原来那句「当前 Key 1 把」信息量更大：说了是哪一类 key、末尾几位是什么。
   * 这条断言的目的是「界面说清了这次用的是哪把 key」，别再钉死旧措辞。 */
  assert.match(form.discovered.hint, /用已保存的.+Key（尾 .{1,4}）/, form.discovered.hint);
  assert.deepEqual(form.explicit.ids, ids.explicit, '同地址改填显式 Key 后，下拉换成该 Key 的真实列表');
  assert.deepEqual(form.missing.ids, form.otherPresets, '切换地址后，拉取失败仍显示该地址的预设');
  assert.match(form.missing.hint, /没拉到/);
  console.log('通过：浏览器模型下拉、同地址 Key 提示和失败回退');
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  continueReply.resolve();
  finishReply.resolve();
  cdp?.close();
  await browser?.close();
  await server?.close();
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
}
process.exit(failed ? 1 : 0);

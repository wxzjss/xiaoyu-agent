#!/usr/bin/env node
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { makeTempDir } from './_tmp.mjs';

const data = makeTempDir('xy-sentfile-dedupe-');
const workspace = join(data, 'workspace');
const fileA = join(workspace, 'a', '报告.txt');
const fileB = join(workspace, 'b', '报告.txt');
for (const dir of ['a', 'b']) mkdirSync(join(workspace, dir), { recursive: true });
writeFileSync(fileA, '第一份');
writeFileSync(fileB, '第二份');
writeFileSync(join(data, '.env'), '');

// 老直播日志只有路径。一张卡更新时应移到正文之后，同名的另一张仍在。
const replayId = 'sentfile-replay';
const journalDir = join(data, '.state', 'live');
mkdirSync(journalDir, { recursive: true });
const legacyFile = (path, size) => ({ type: 'sentfile', file: { path, size, name: '报告.txt' } });
const journal = [legacyFile(fileA, 1), legacyFile(fileB, 2), { type: 'text', text: '中间的话' }, legacyFile(fileA, 3)];
writeFileSync(join(journalDir, replayId + '.jsonl'), [
  { k: 'head', sid: replayId, startedAt: Date.now() },
  ...journal.map((ev) => ({ k: 'ev', ev })),
].map((row) => JSON.stringify(row)).join('\n') + '\n');

const ready = Promise.withResolvers();
const release = Promise.withResolvers();
const calls = [fileA, null, fileA, fileB, fileA];
let step = 0;
const upstream = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end();
  for await (const _ of req) { /* 只需消费请求，回复由步骤决定。 */ }
  const index = step++;
  const file = calls[index];
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
  if (file) {
    emit({ tool_calls: [{ index: 0, id: `send-${index}`, type: 'function', function: {
      name: 'send_file', arguments: JSON.stringify({ path: file, note: `交付 ${index}` }),
    } }] });
    emit({}, 'tool_calls');
  } else {
    if (index === calls.length) {
      ready.resolve();
      await release.promise;
    }
    emit({ content: index === 1 ? '第一次交付' : '第二次交付' });
    emit({}, 'stop');
  }
  res.end('data: [DONE]\n\n');
});
upstream.listen(0, '127.0.0.1');
await once(upstream, 'listening');

let server;
let failure = false;
try {
  Object.assign(process.env, {
    MINI_AGENT_DATA: data, MINI_AGENT_QUIET: '1', XY_TEST_INSTANCE: '1', WORKSPACE: workspace,
    BASE_URL: `http://127.0.0.1:${upstream.address().port}/v1`, MODEL: 'qa-sentfile', API_KEY: 'qa-sentfile',
  });
  const { startServer } = await import('../src/server.mjs');
  globalThis.window = {};
  const { buildMerged } = await import('../src-ui/items.js');
  server = await startServer({ port: 0, quiet: true, selfCheck: false });
  async function request(route, payload) {
    const res = await fetch(server.url + route, {
      signal: AbortSignal.timeout(20_000),
      ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
    assert.ok(res.ok, `${route} 返回 ${res.status}`);
    return route === '/api/chat' ? res.text() : res.json();
  }
  const live = (id) => request('/api/chat/live?sessionId=' + id);
  const replay = await live(replayId);
  assert.deepEqual(replay.items.map((item) => [item.k, item.path ?? item.t, item.size ?? null]), [
    ['file', fileB, 2], ['text', '中间的话', null], ['file', fileA, 3],
  ], '恢复日志按路径合并重复文件，保留同名异路径文件及中间正文');
  console.log('通过：重放文件卡');

  const { session: { id } } = await request('/api/sessions/new', { title: '文件卡回归', opening: false, agentIds: ['xiaoyu'] });
  const chat = (message) => request('/api/chat', { sessionId: id, message });
  const history = async () => (await request('/api/sessions/select', { id })).session.turns;
  const landed = () => JSON.parse(readFileSync(join(data, '.state', 'sessions', id + '.json'), 'utf8')).messages;
  const first = await chat('第一次发报告');
  assert.match(first, /"type":"done"/);
  const firstTurns = await history();
  assert.deepEqual(landed().flatMap((msg) => msg._out ?? []).map((file) => file.path), [fileA], '初次发送已写入磁盘');

  const second = chat('发两份报告，再重发第一份');
  try {
    await Promise.race([ready.promise, second.then(() => { throw new Error('文件尚未按指定顺序发送，当前轮已经结束'); })]);
    const snapshot = await live(id);
    assert.equal(snapshot.running, true);
    assert.deepEqual(snapshot.events.filter((ev) => ev.type === 'sentfile').map((ev) => ev.file.path), [fileA, fileB, fileA]);
    const cards = snapshot.items.filter((item) => item.k === 'file');
    assert.deepEqual(cards.map((item) => item.path), [fileB, fileA], '增量只保留最新位置的重复卡，保留同名异路径卡');
    assert.ok(cards.every((item) => item.name === '报告.txt'));
    console.log('通过：直播重复发送');

    const turns = [...firstTurns, { role: 'user', text: '发两份报告，再重发第一份', turn: snapshot.turnId }];
    const merged = buildMerged({ sid: id, turns, live: snapshot }).items;
    /* 【2026-12-30 收窄】跨轮同文件两张都留（主人报发送后老图沉底）：
     * 第一轮那张历史卡原位不动，第二轮直播的两张照常只留最新位置的 ——
     * 总共三张：[历史A, 直播B, 直播A]。同轮内去重一字没动。 */
    assert.deepEqual(merged.filter((item) => item.kind === 'file').map((item) => [item.path, item.isLive]), [
      [fileA, false], [fileB, true], [fileA, true],
    ], '跨轮同文件：历史卡原位、直播只留最新位置（各在自己轮位）');
    assert.ok(merged.some((item) => item.kind === 'assistant' && item.bubbles.includes('第一次交付')), '旧回复继续显示');
    console.log('通过：历史与直播合并');
  } finally {
    release.resolve();
    await second;
  }
  assert.match(await second, /"type":"done"/);
  const messages = landed();
  const finalFiles = messages.flatMap((msg) => (msg._out ?? []).map((file) => [msg.content, file.path]));
  assert.deepEqual(finalFiles.map(([, path]) => path).sort(), [fileA, fileB].sort(), '轮末落盘清除前轮的重复卡，保留两条独立路径');
  assert.ok(finalFiles.every(([text]) => text !== '第一次交付'), '前轮消息不再挂同一批文件');
  const reopened = buildMerged({ sid: id, turns: await history() }).items;
  assert.deepEqual(reopened.filter((item) => item.kind === 'file').map((item) => item.path).sort(), [fileA, fileB].sort());
  console.log('通过：磁盘落盘及历史回读');
} catch (error) {
  failure = true;
  console.error(error);
} finally {
  await server?.close();
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
}
// 服务端的后台定时器不属于这项检查。
process.exit(failure ? 1 : 0);

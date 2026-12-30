#!/usr/bin/env node
/**
 * 【2026-12-25 主人报】电脑版：她发两张一模一样的图（同一份字节、两份路径）时，
 * 这一轮说完后两张卡都堆在回复最下面 —— 应该只留一张。
 *
 * 旧去重只认 outbox key（sha1(path:mtime) 前 10 位）：两次生成/另存出来的同一张图
 * 路径不同 → key 不同 → 直播清单、轮末 _out 落盘、前端 dedupeFileCards 全都放过。
 * 现在按文件内容 sha1 再认一次（fsig / sig）。这个脚本钉住四条路：
 *   ① 重放旧日志（只有路径、没有 key）：同内容只留最新一张，不同内容照留；
 *   ② 直播：一轮里发两份内容相同的文件 → 清单只多一张卡；
 *   ③ 轮末落盘：_out 只有一条（最新那份），files 事件也只推一条；
 *   ④ 前端合并：历史与直播各一张同内容卡（不同 key/path）→ 屏幕只剩一张。
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { makeTempDir } from './_tmp.mjs';

const data = makeTempDir('xy-same-image-dedupe-');
const workspace = join(data, 'workspace');
const SAME = Buffer.from('PNG-SAME-CONTENT-一二三四五');
const fileA = join(workspace, 'a', '图.png');
const fileB = join(workspace, 'b', '图-副本.png');
const fileC = join(workspace, 'c', '另一张.png');
for (const dir of ['a', 'b', 'c']) mkdirSync(join(workspace, dir), { recursive: true });
writeFileSync(fileA, SAME);
writeFileSync(fileB, SAME);
writeFileSync(fileC, Buffer.from('PNG-OTHER-CONTENT-不同'));

// ① 重放旧直播日志：只有路径，没有 key
const replayId = 'same-image-replay';
const journalDir = join(data, '.state', 'live');
mkdirSync(journalDir, { recursive: true });
const legacy = (path, size) => ({ type: 'sentfile', file: { path, size, name: '图.png' } });
const journal = [
  legacy(fileA, SAME.length),
  { type: 'text', text: '中间的话' },
  legacy(fileB, SAME.length),
  legacy(fileC, 10),
];
writeFileSync(join(journalDir, replayId + '.jsonl'), [
  { k: 'head', sid: replayId, startedAt: Date.now() },
  ...journal.map((ev) => ({ k: 'ev', ev })),
].map((row) => JSON.stringify(row)).join('\n') + '\n');

const ready = Promise.withResolvers();
const release = Promise.withResolvers();
const calls = [fileA, fileB, null];
let step = 0;
const upstream = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end();
  for await (const _ of req) { /* 消费请求，按步骤回 */ }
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
    ready.resolve();
    await release.promise;
    emit({ content: '都发好了' });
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
    BASE_URL: `http://127.0.0.1:${upstream.address().port}/v1`, MODEL: 'qa-same-image', API_KEY: 'qa-same-image',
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
  assert.deepEqual(replay.items.map((item) => [item.k, item.path ?? item.t]), [
    ['text', '中间的话'], ['file', fileB], ['file', fileC],
  ], '重放旧日志：内容相同的后一张顶掉前一张，内容不同的照留');
  console.log('通过：重放同内容去重');

  const { session: { id } } = await request('/api/sessions/new', { title: '同图去重回归', opening: false, agentIds: ['xiaoyu'] });
  const chat = (message) => request('/api/chat', { sessionId: id, message });
  const history = async () => (await request('/api/sessions/select', { id })).session.turns;
  const landed = () => JSON.parse(readFileSync(join(data, '.state', 'sessions', id + '.json'), 'utf8')).messages;

  const p = chat('把这两张图发我');
  try {
    await Promise.race([ready.promise, p.then(() => { throw new Error('这一轮提前结束了'); })]);
    const snapshot = await live(id);
    assert.equal(snapshot.running, true);
    const sent = snapshot.events.filter((ev) => ev.type === 'sentfile').map((ev) => ev.file.path);
    assert.deepEqual(sent, [fileA, fileB], '两个事件确实都发出去了（路径不同、内容相同）');
    const cards = snapshot.items.filter((item) => item.k === 'file');
    assert.equal(cards.length, 1, '直播清单：同内容只留一张卡');
    assert.equal(cards[0].path, fileB, '留下的是最新那一张');
    assert.ok(cards[0].fsig, '带上了内容签名');
    console.log('通过：直播同内容只留一张');
  } finally {
    release.resolve();
    await p;
  }
  assert.match(await p, /"type":"done"/);

  const out = landed().flatMap((msg) => msg._out ?? []);
  assert.equal(out.length, 1, '轮末落盘：_out 只有一条');
  assert.equal(out[0].path, fileB, '落盘留下的是最新那一张');
  assert.ok(out[0].sig, '落盘条目带内容签名');
  const reopened = buildMerged({ sid: id, turns: await history() }).items;
  assert.equal(reopened.filter((item) => item.kind === 'file').length, 1, '历史回读只有一张卡');
  console.log('通过：落盘与历史回读');

  // ④ 前端合并兜底：上一轮历史卡（另一条路径/key，但 fsig 相同）与新一轮直播卡同时在
  //    【2026-12-30 收窄】跨轮同图两张都留 —— 老轮原位、新轮在底。
  //    旧断言「只剩最新一张」正是主人报的发送后沉底元凶，已同步改口径。
  const snap = {
    sid: id,
    turns: [
      { role: 'user', text: '上一轮问题', rewindId: 0 },
      {
        role: 'assistant', text: '画好了', rewindId: 1, out: [{
          path: fileA, name: '图.png', size: SAME.length, kind: 'image', key: 'old-key-a', sig: 'sig-same',
        }], at: 1,
      },
      { role: 'user', text: '下一轮问题', rewindId: 2 },
    ],
    live: {
      running: true,
      startedAt: 2,
      items: [{ k: 'file', fkey: 'new-key-b', fsig: 'sig-same', name: '图-副本.png', size: SAME.length, kind: 'image', path: fileB, dir: 'out' }],
    },
    pendingUser: [{ id: 'p-same-img', text: '下一轮问题', pushLen: 3 }],
    notes: [],
    windowStart: 0,
  };
  const merged = buildMerged(snap).items.filter((item) => item.kind === 'file');
  assert.equal(merged.length, 2, '跨轮同内容两张都留（老轮原位、新轮在底）');
  assert.equal(merged[0].path, fileA, '老轮那张原位不动');
  assert.equal(merged[1].path, fileB, '新轮那张是最新那张');
  console.log('通过：历史 + 直播同内容合并（跨轮不藏）');
} catch (error) {
  failure = true;
  console.error(error);
} finally {
  await server?.close();
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
}
process.exit(failure ? 1 : 0);

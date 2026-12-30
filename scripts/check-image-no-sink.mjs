#!/usr/bin/env node
/**
 * 【2026-12-30 主人报】电脑版一轮停下后，所有图片都挤在最下面，而不是在该呆着的地方。
 *
 * 【病根】图有三条管道：
 *   ① send_file / 工具回图 / 生图 —— stashFile 当场挂到「当时那条 assistant」 ✓ 位置对
 *   ② 内联大图（模型正文里的 base64 图）—— 只攒进 sentFiles 数组，轮末才统一挂 ✗
 *   ③ outbox 兜底 —— 同②，轮末挂到「最后一条 assistant」 ✗
 * 而历史渲染（items.js turnToItems）按「正文 → _out → tools」画，挂到最后一条
 * 就等于把中途的图拖到整轮底部。修法：内联图一到手就 stashNow 当场挂（判据同
 * stashFile：turnStart 封底），轮末只兜底真没挂上的（已挂的按 _cell 留在原位）。
 *
 * 这个脚本照 check-same-image-dedupe.mjs 的样子真起服务：
 *   假上游第一请求回一段正文带内联图 + 一个工具调用 send_file(真图)；
 *   第二请求回最终正文。断言：轮末落盘后，内联图那张的 _out 挂在「带工具调用的
 *   assistant」上（发生点），而不是挂在最后一条 assistant 上。
 *
 * 【隔离】MINI_AGENT_DATA 指向 makeTempDir，必须先自证 config.dataDir === 目标。
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { makeTempDir } from './_tmp.mjs';

const data = makeTempDir('xy-image-no-sink-');
const workspace = join(data, 'workspace');
const { mkdirSync, writeFileSync } = await import('node:fs');
mkdirSync(workspace, { recursive: true });
const pngFile = join(workspace, '真图.png');
writeFileSync(pngFile, Buffer.from('PNG-REAL-CONTENT-真图字节'));

// 48×48 真 PNG（同 check-inline-image.mjs），base64 内联进正文
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAAZElEQVR4nO3PMQ0AIADAMJSgE7F4AREcDcmO/d2Ya5+fGxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAxrQgAY0oAENaEADGtCABjSgAQ1oQAMa0IAGNKABDWhAAAACg==';
const INLINE = `第一段话，然后一张内联图 data:image/png;base64,${PNG_B64} 图说完了。`;

const portP = new Promise((r) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
});
const upstreamPort = await portP;

let upstreamReq = 0;
const upstream = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end();
  for await (const _ of req) { /* 消费请求 */ }
  upstreamReq++;
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const emit = (delta, finish = null) => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n');
  if (upstreamReq === 1) {
    emit({ content: INLINE });
    emit({ tool_calls: [{ index: 0, id: 'sink-1', type: 'function', function: { name: 'send_file', arguments: JSON.stringify({ path: pngFile, note: '真图' }) } }] });
    emit({}, 'tool_calls');
  } else {
    emit({ content: '最终回复，图都发完了。' });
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
    BASE_URL: `http://127.0.0.1:${upstream.address().port}/v1`, MODEL: 'qa-image-no-sink', API_KEY: 'qa-image-no-sink',
  });
  // 隔离自证（9a）：config.dataDir 必须等于目标目录，否则退非零——不许拿真数据当靶子
  const cfg = await import('../src/config.mjs');
  assert.equal(cfg.config.dataDir, data, `隔离失败：config.dataDir=${cfg.config.dataDir} ≠ 目标 ${data}`);
  const { startServer } = await import('../src/server.mjs');
  server = await startServer({ port: 0, quiet: true, selfCheck: false });

  const request = async (route, payload) => {
    const res = await fetch(server.url + route, {
      signal: AbortSignal.timeout(30_000),
      ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
    assert.ok(res.ok, `${route} 返回 ${res.status}`);
    return route === '/api/chat' ? res.text() : res.json();
  };

  const { session: { id } } = await request('/api/sessions/new', { title: '图片不跑偏回归', opening: false, agentIds: ['xiaoyu'] });
  const out = await request('/api/chat', { sessionId: id, message: '先发内联图再发真图' });
  assert.match(out, /"type":"done"/, '这一轮跑完了');

  const landed = JSON.parse(readFileSync(join(data, '.state', 'sessions', id + '.json'), 'utf8')).messages;
  const withOut = landed.map((m, i) => ({ m, i })).filter(({ m }) => Array.isArray(m._out) && m._out.length);
  assert.ok(withOut.length >= 2, `至少有两条消息带图，实测 ${withOut.length} 条：` + withOut.map(({ i, m }) => i + ':' + (m._out || []).map((o) => o.path || o.key).join(',')).join(' | '));

  // 内联图（genimg/inline-*.png 之类）必须挂在「带工具调用那条」上——发生点，
  // 不能全挤到最后那条（最终回复那条）。
  const toolOwnerIdx = landed.findIndex((m) => m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length);
  assert.ok(toolOwnerIdx >= 0, '找到带工具调用的 assistant（发生点）');
  const lastAssistantIdx = [...landed].map((m, i) => i).reverse().find((i) => landed[i].role === 'assistant' && !landed[i].context);
  assert.notEqual(toolOwnerIdx, lastAssistantIdx, '发生点和最后一条是两条不同的消息（否则断言测的是空气）');

  const inlineOwner = withOut.find(({ m }) => (m._out || []).some((o) => /inline/i.test(String((o && o.path) || ''))));
  assert.ok(inlineOwner, '内联图确实落盘并挂上了');
  // 发生点 = 图出现那一刻「当前那条 assistant」：stashNow 时本轮还没有已落盘的
  // assistant，就新建一条空条挂图（idx=3）；下一段正文才接到带工具调用那条（idx=4）。
  // 判据：挂在工具调用条「之前或就是那条」，且绝不在最后一条（最终回复）上。
  assert.ok(inlineOwner.i <= toolOwnerIdx && inlineOwner.i !== lastAssistantIdx,
    `内联图挂在发生点前段（idx=${inlineOwner.i} ≤ 工具条 ${toolOwnerIdx}），不是最后一条（idx=${lastAssistantIdx}）`);
  assert.equal(withOut.filter(({ m }) => (m._out || []).some((o) => /inline/i.test(String((o && o.path) || '')))).length, 1,
    '内联图只挂一处（没有被轮末兜底再复制一份）');
  console.log(`通过：内联图在发生点前段（idx=${inlineOwner.i}），没被拖到底部（最后一条 idx=${lastAssistantIdx}）`);

  // 真图（send_file）也只该出现一次，且不许同时挂两条
  const realHits = withOut.flatMap(({ i, m }) => (m._out || []).filter((o) => o && o.path === pngFile).map(() => i));
  assert.equal(realHits.length, 1, `真图只挂一处，实测 ${realHits.length} 处 @ ` + realHits.join(','));
  console.log('通过：真图只挂一处');
} catch (e) {
  failure = true;
  console.error(e);
} finally {
  await server?.close();
  upstream.closeAllConnections();
  await new Promise((r) => upstream.close(r));
}
process.exit(failure ? 1 : 0);

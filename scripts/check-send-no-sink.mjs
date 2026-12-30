#!/usr/bin/env node
/**
 * 【2026-12-30 主人报】「我发送一个消息后，以前的图片全都跑最下面来了」
 *
 * 【真因】前端 dedupeFileCards 是**全局**只留最后一张同 fkey/fsig 的卡。
 * 鲸模鱼这种长任务常把同一份图（参考图/缩图/渲染图）反复重发 —— 新一轮直播里
 * 再发到那张图，旧轮的历史卡就被删掉，只剩新轮最底下那张，看着像「全沉底」。
 * （隔离探针实测：发送前历史图第 4 位，发送后消失；盘上 _out 落点全程没动过。）
 *
 * 【钉法】纯函数 buildMerged（真代码，不启浏览器）：
 *   ① 发送前：历史图在自己轮位；
 *   ② 发送新消息 + 新轮重发同内容不同路径的图 → 老轮那张**一字不动**、
 *      新轮那张照留 —— 两张都在（跨轮不比）；
 *   ③ 同轮交接对照：历史↔直播同一轮同图 → 仍只留最新一张（收窄没把去重拆了）。
 */
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.window = globalThis.window || {};
const { buildMerged } = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);

const fileA = 'D:/probe/a/图.png';
const fileB = 'D:/probe/b/图-副本.png';
const crossTurns = [
  { role: 'user', text: 'q1', rewindId: 0 },
  {
    role: 'assistant', text: 'A1', rewindId: 1,
    out: [{ path: fileA, name: '图.png', size: 10, kind: 'image', key: 'hist-key-a', sig: 'sig-cross' }],
  },
  { role: 'user', text: 'q2', rewindId: 2 },
];

const fileIdx = (items, pick) => items.map((x, i) => [i, x]).filter(([, x]) => x.kind === 'file' && pick(x)).map(([i]) => i);

/* ① 发送前 */
const before = buildMerged({ sid: 's1', turns: crossTurns, live: null, pendingUser: [], notes: [] }).items;
const beforeIdx = fileIdx(before, () => true);
assert.deepEqual(beforeIdx, [2], '发送前历史图在原位（user/assistant/file 第 2 位）');
console.log('通过：发送前历史图在原位');

/* ② 发送新消息 + 新轮重发同内容（新路径、新 key、同 fsig） */
const after = buildMerged({
  sid: 's1',
  turns: crossTurns,
  live: {
    running: true,
    turnId: 'cross-live',
    startedAt: 9,
    items: [{ k: 'file', fkey: 'live-key-b', fsig: 'sig-cross', name: '图-副本.png', size: 10, kind: 'image', path: fileB, dir: 'out' }],
  },
  pendingUser: [{ id: 'p-cross', text: 'q3 再看一眼', pushLen: 3 }],
  notes: [],
  windowStart: 0,
}).items;
const histAfter = fileIdx(after, (x) => !x.isLive);
const liveAfter = after.filter((x) => x.kind === 'file' && x.isLive);
assert.deepEqual(histAfter, beforeIdx, '发送新消息后历史图下标一字不漂（跨轮不藏）');
assert.equal(liveAfter.length, 1, '新一轮那张同图照留');
assert.equal(liveAfter[0].path, fileB, '新轮卡是最新那张');
assert.equal(after.filter((x) => x.kind === 'file').length, 2, '一共两张，各自在自己轮位');
console.log('通过：跨轮同图不藏（发送后老轮原位、新轮在底，两张都在）');

/* ③ 对照：同一轮交接（历史旧卡 + 直播同图）仍只留最新一张 */
const sameRound = buildMerged({
  sid: 's1',
  turns: [
    { role: 'user', text: 'q1', rewindId: 0 },
    {
      role: 'assistant', text: 'A1', rewindId: 1,
      out: [{ path: fileA, name: '图.png', size: 10, kind: 'image', key: 'hist-key-a', sig: 'sig-same-round' }],
    },
  ],
  live: {
    running: true,
    turnId: 'same-round-live',
    startedAt: 9,
    items: [{ k: 'file', fkey: 'live-key-b', fsig: 'sig-same-round', name: '图-副本.png', size: 10, kind: 'image', path: fileB, dir: 'out' }],
  },
  pendingUser: [],
  notes: [],
  windowStart: 0,
}).items;
const sameFiles = sameRound.filter((x) => x.kind === 'file');
assert.equal(sameFiles.length, 1, '同轮交接同图仍只留一张（去重没被拆）');
assert.equal(sameFiles[0].path, fileB, '留下最新那张');
assert.ok(sameFiles[0].isLive, '留的是直播那张');
console.log('通过：同轮去重仍在（收窄只放行跨轮）');

console.log('全部通过');
process.exit(0);

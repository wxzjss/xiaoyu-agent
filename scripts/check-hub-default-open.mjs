#!/usr/bin/env node
/**
 * check-hub-default-open.mjs — 【柜子默认必须收起，而且不许被旧账顶开】
 *
 * 主人连问两次：
 *   ①「为什么所有柜子都展开了？」
 *   ②「为什么小鱼Agent发的新消息柜子还是默认开着的？」
 *
 * 真因有两层，这条门禁两层都钉：
 *
 * 【第一层·默认值】ToolCard 里柜子的 useOpen 默认值必须是 false（收起）。
 *   历史上被写成 true 过一次 —— 结果所有历史柜子全摊开，满屏工具卡。
 *
 * 【第二层·旧账顶开（第二次呐喊的真因）】
 *   live 柜子的 key 是 `hub-l-<轮内下标>`，每一轮都从 l-0 重数；
 *   而 openMap 里的展开态是**按会话永久存、从不清理**的。
 *   于是上一轮点开过 → openMap 记 `sid|hub-l-0 = true`
 *   → 下一轮新柜子还叫 hub-l-0 → useOpen 一读初值就是 true
 *   → **新柜子一出生就开着**，改默认值完全没用。
 *   必须有一句「直播柜子换了内容就把旧账划掉」，否则这条永远修不掉。
 *
 * 跑法：node scripts/check-hub-default-open.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('柜子默认收起 / 不许被旧账顶开');

const src = fs.readFileSync(path.join(ROOT, 'src-ui/ToolCard.jsx'), 'utf8');

/* ── 第一层：默认值必须是 false ── */
const m = /const\s+\[open,\s*onToggle\]\s*=\s*useOpen\(\s*(_hubKey|'hub-'[^,]*)\s*,\s*([^)]+)\)/.exec(src);
t.ok('找到柜子的 useOpen 调用', !!m, m ? '' : 'ToolCard.jsx 里没找到 useOpen(柜子 key, 默认值)');

if (m) {
  const defArg = String(m[2] || '').trim();
  t.ok('默认值是 false（收起）—— 不许再写死 true',
    defArg === 'false',
    '实际是：' + defArg + '（写 true 就是「所有柜子都展开」那个 bug；写变量则会被旧账绕过）');
}

/* ── 第二层：必须有「换内容就划掉旧账」这一句 ── */
t.ok('引入了 openMap（要能主动划掉旧账）',
  /import\s*\{[^}]*openMap[^}]*\}\s*from\s*'\.\/store\.js'/.test(src),
  '没从 store.js 引入 openMap');

t.ok('有「直播柜子换了内容 → 清掉自己的旧开合记录」的逻辑',
  /openMap\.delete\(\s*_hubKey\s*\)/.test(src),
  '没有 openMap.delete(_hubKey) —— 旧账会一直把新柜子顶成展开');

t.ok('清旧账只针对直播柜子（历史柜子要保住主人点开的状态）',
  /if\s*\(!_hubLive\)\s*\{[^}]*return/.test(src),
  '没看到「非直播就提前返回」—— 会把历史柜子的开合也一起清掉');

t.ok('用内容签名判断「是不是换了新的一轮」',
  /_liveSig/.test(src) && /_sigRef/.test(src),
  '没有 _liveSig / _sigRef —— 没法判断内容换没换');

process.exit(t.done());

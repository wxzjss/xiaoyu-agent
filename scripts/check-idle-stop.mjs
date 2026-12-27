#!/usr/bin/env node
/**
 * check-idle-stop.mjs — 【不许再有「空转自动停」】回归门禁
 *
 * 2026-12-27 主人实测：没空转，却被判「这一轮我原地转了一阵子：连续 25 圈、约 10 分钟…
 * （工具调了 40 次）。判断是空转，自动停在这儿了」—— 误刹。主人下令把这道闸连同提示一起删掉。
 *
 * 本门禁反向守：谁再把「按圈数 + 时间猜空转」的自动停接回来就红。
 *   ① src/harness/idle-stop.mjs 已删（或不再导出）
 *   ② harness/index.mjs 不再导出 idle-stop
 *   ③ agent.mjs 不再建守卫 / 不再 beginRound/check / 不再有 idleStopped 返回
 *   ④ src/ 与 public/ 里不许再出现空转提示文案
 *   ⑤ 长任务的时间闸（TURN_WALL_LIMIT_MS）还在（只删空转闸，不连带删时间上限）
 */
import './_isolate-env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('不许空转自动停');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

/* ── ① 模块已删 ── */
t.ok('src/harness/idle-stop.mjs 已删除', !fs.existsSync('src/harness/idle-stop.mjs'));

/* ── ② 不再导出 ── */
{
  const idx = fs.readFileSync('src/harness/index.mjs', 'utf8');
  t.ok('harness/index.mjs 不再导出 idle-stop', !/idle-stop/.test(idx));
}

/* ── ③ agent.mjs 不再接线 ── */
{
  const code = strip(fs.readFileSync('src/agent.mjs', 'utf8'));
  t.ok('agent 不再 import 空转守卫', !/createIdleGuard|idleStopConfig|buildIdleStopNote|IDLE_WRITE_TOOLS/.test(code));
  t.ok('agent 不再有 _idleGuard 调用', !/_idleGuard/.test(code));
  t.ok('agent 不再返回 idleStopped', !/idleStopped/.test(code));
  t.ok('agent 不再记 idle_stop 结局', !/idle_stop/.test(code));
  t.ok('长任务时间闸（TURN_WALL_LIMIT_MS）仍在', /TURN_WALL_LIMIT_MS/.test(code));
}

/* ── ④ 全仓 src/public 不再出现空转提示文案 ── */
{
  const roots = ['src', 'public'];
  const bad = [];
  const re = /判断是空转|原地转了一阵子|空转刹停/;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue; }
      if (!/\.(mjs|js|html|css|json)$/.test(e.name)) continue;
      if (re.test(fs.readFileSync(p, 'utf8'))) bad.push(p);
    }
  };
  for (const r of roots) if (fs.existsSync(r)) walk(r);
  t.ok('src/public 里不再有空转自动停的提示文案', bad.length === 0, bad.join(', '));
}

t.done();

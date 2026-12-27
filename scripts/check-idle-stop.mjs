#!/usr/bin/env node
/**
 * check-idle-stop.mjs — 【空转自动停已整道删除】反向守门禁（2026-12-27 第三次删）
 *
 * 旧版（1.1.47 前）：「连续 25 圈、约 10 分钟无进展」—— 没空转却被误刹 → 1.1.47 删除。
 * v2（1.1.48）：按主人新口径加回——只认反复读同一文件 / 连说同一句，
 *               检测到提醒写文件自证，提醒满次仍不写才停。
 * 主人判定 v2「还是会误检测」（正常长活里反复读同一文件、状态句重样被误刹）→ 本轮再次整道删除。
 *
 * 本门禁守四件事：
 *   ① harness/idle-stop.mjs 模块文件已删，harness/index.mjs 不再导出它；
 *   ② agent.mjs 不再 import / 不再接线（createIdleGuard / _idleGuard / idleStopped 全无）；
 *   ③ src 与 public 静态代码里不得再出现空转自动停的文案（判空转 / 自动停在这儿了 / 空转刹停等）
 *      —— 注释里「已删除」说明除外（stripped 后的注释不算）；
 *   ④ 时间闸 TURN_WALL_LIMIT_MS 仍在（跑太久由它停，与「空转检测」是两回事）；
 *      repeat-guard 三道「只提醒不否决」仍在（精确重复 / 近似循环 / 结果指纹空转）。
 */
import './_isolate-env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('空转自动停已整道删除（反向守）');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

const readSafe = (rel) => {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; }
};

/* ── ① 模块文件与导出已删 ── */
t.ok('① harness/idle-stop.mjs 模块文件已不存在', !fs.existsSync(path.join(ROOT, 'src', 'harness', 'idle-stop.mjs')));
{
  const idx = readSafe('src/harness/index.mjs') || '';
  t.ok('①b harness/index.mjs 不再导出 idle-stop', !/idle-stop/.test(strip(idx)));
}

/* ── ② agent.mjs 不再接线 ── */
{
  const code = strip(readSafe('src/agent.mjs') || '');
  t.ok('② agent 不再 import 空转守卫', !/IdleGuard|idleStop|IdleWarn|IdleStop|IDLE_WRITE_TOOLS/.test(code));
  t.ok('②b agent 没有 _idleGuard 记账/轮首判停', !/_idleGuard/.test(code));
  t.ok('②c agent 不再返回 idleStopped', !/idleStopped/.test(code));
}

/* ── ③ 空转自动停的文案不得再回潮（注释里的删除说明不算） ── */
{
  const bad = /判断[一方个]?\s*空转|原地转了一阵子|空转刹停|空转自动停|转了一阵子|至少随便写一次文件证明|提醒.*次还没写.*自动停/;
  const files = [
    'src/agent.mjs',
    'public/index.html',
  ];
  for (const rel of files) {
    const body = strip(readSafe(rel) || '');
    const hit = body.match(bad);
    t.ok('③ ' + rel + ' 静态代码里不再出现空转自动停文案', !hit, hit ? hit[0] : '');
  }
}

/* ── ④ 时间闸与三道只提醒检测仍在 ── */
{
  const code = strip(readSafe('src/agent.mjs') || '');
  t.ok('④ 长任务时间闸 TURN_WALL_LIMIT_MS 仍在', /TURN_WALL_LIMIT_MS/.test(code));
  t.ok('④b 重复检测三道仍在（checkRepeat / checkFutileResult / noteToolResult）',
    /checkRepeat/.test(code) && /checkFutileResult/.test(code) && /noteToolResult/.test(code));
  const rg = readSafe('src/harness/repeat-guard.mjs') || '';
  t.ok('④c repeat-guard 模块仍在（三道检测在；1.1.57 起精确道可拦单次但不杀整轮）',
    /checkFutileResult/.test(rg) && /checkRepeat/.test(rg));
}

t.done();

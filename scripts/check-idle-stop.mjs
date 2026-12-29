#!/usr/bin/env node
/**
 * check-idle-stop.mjs — 【空转自动停已整道删除】反向守门禁（2026-12-27 第三次删）
 *
 * 旧版（1.1.47 前）：「连续 25 圈、约 10 分钟无进展」—— 没空转却被误刹 → 1.1.47 删除。
 * v2（1.1.48）：按主人新口径加回——只认反复读同一文件 / 连说同一句，
 *               检测到提醒写文件自证，提醒满次仍不写才停。
 * 主人判定 v2「还是会误检测」（正常长活里反复读同一文件、状态句重样被误刹）→ 本轮再次整道删除。
 *
 * 【1.1.69 全面重做后补守】重复守卫四道叠加判定（精确重复 / 近似循环 / 结果指纹 /
 * plan 状态冷却）已连坐全删，新机制是单本账 + 三规则 + 统一拦单次
 * （harness/repeat-guard.mjs 的 checkBeforeCall / noteResult）。
 *
 * 【1.1.111 整道拆除·主人判定】正常工作（plan/list_dir 同参第 3 次）被重复守卫
 * 连环拦单次，模型转述成「操作额度用光」——判空转的标准不可靠，repeat-guard 与
 * 整轮看门狗双双整删，本门禁 ④ 段改反向守。
 *
 * 本门禁守：
 *   ① harness/idle-stop.mjs 模块文件已删，harness/index.mjs 不再导出它；
 *   ② agent.mjs 不再 import / 不再接线（createIdleGuard / _idleGuard / idleStopped 全无）；
 *   ③ src 与 public 静态代码里不得再出现空转自动停的文案（判空转 / 自动停在这儿了 / 空转刹停等）
 *      —— 注释里「已删除」说明除外（stripped 后的注释不算）；
 *   ④ 时间闸 TURN_WALL_LIMIT_MS 仍在（跑太久由它停，与「空转检测」是两回事）；
 *      repeat-guard 已整道删除（反向守：模块不存在、agent/server/subagent 无接线）。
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

/* ── ④ 时间闸仍在；重复守卫整道已删（反向守）；旧四道不得回潮 ── */
{
  const code = strip(readSafe('src/agent.mjs') || '');
  t.ok('④ 长任务时间闸 TURN_WALL_LIMIT_MS 仍在', /TURN_WALL_LIMIT_MS/.test(code));
  t.ok('④b agent 静态代码无重复守卫接线（checkBeforeCall/noteResult/noteUserMessage）',
    !/checkBeforeCall|noteResult|noteUserMessage/.test(code));
  t.ok('④c repeat-guard 模块文件已不存在',
    !fs.existsSync(path.join(ROOT, 'src', 'harness', 'repeat-guard.mjs')));
  const srvCode = strip(readSafe('src/server.mjs') || '');
  const subCode = strip(readSafe('src/subagent.mjs') || '');
  t.ok('④d server/subagent 静态代码无重复守卫接线',
    !/forgetRepeatSession|checkBeforeCall|noteResult/.test(srvCode)
      && !/checkBeforeCall|noteResult/.test(subCode));
  /* 旧四道函数名不得在 agent 静态代码里回潮（checkRepeat 子串会误命中 checkBeforeCall 吗？
   * checkRepeat 不是 checkBeforeCall 的子串，安全） */
  t.ok('④e agent 里旧四道判据名全无（checkRepeat 等不得回潮）',
    !/checkRepeat\b|checkFutileResult|checkPlanEmptyStreak|checkFutileStreak|noteToolResult/.test(code));
}

t.done();

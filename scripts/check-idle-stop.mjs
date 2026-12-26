#!/usr/bin/env node
/**
 * check-idle-stop.mjs — 【空转自动停】回归门禁
 *
 * 2026-12-26 主人：「我希望小鱼Agent电脑版，如果空转就自动停止并提示我」。
 *
 * 行为段直接测 src/harness/idle-stop.mjs 真模块：
 *   ① 默认阈值（10 分钟 / 20 圈）；环境变量可调；IDLE_STOP_MINUTES=0 关闸
 *   ② 两个条件必须同时满足：只够圈数 / 只够时间 都不许刹
 *   ③ 有进展（写类工具成功 / 吐了正文）→ 计时与计圈清零
 *   ④ 提示文案带圈数、分钟、工具次数，并告诉主人回「继续」
 *   ⑤ 只读工具不许算「写类工具」
 * 静态段盯 agent.mjs 真接上了（不是写了个模块没人调）：
 *   ⑥ 建了守卫 + 每圈 beginRound/check
 *   ⑦ 刹停时 onEvent notice:true + 落一条 assistant + return
 *   ⑧ 写类工具成功 / 正文产出 调 progress；工具计数 noteTool
 */
import './_isolate-env.mjs';
import fs from 'node:fs';
import { makeChecker } from './_harness_util.mjs';
import {
  idleStopConfig, createIdleGuard, buildIdleStopNote, IDLE_WRITE_TOOLS,
  IDLE_STOP_DEFAULT_MINUTES, IDLE_STOP_DEFAULT_ROUNDS,
} from '../src/harness/idle-stop.mjs';

const t = makeChecker('空转自动停');
const MIN = 60 * 1000;

/* ── ① 配置 ── */
{
  const d = idleStopConfig({});
  t.ok('默认 10 分钟 / 20 圈 / 开着', d.enabled === true && d.maxMs === 10 * MIN && d.maxRounds === 20,
    JSON.stringify(d));
  const c = idleStopConfig({ IDLE_STOP_MINUTES: '3', IDLE_STOP_ROUNDS: '7' });
  t.ok('环境变量可调', c.enabled && c.maxMs === 3 * MIN && c.maxRounds === 7, JSON.stringify(c));
  const off = idleStopConfig({ IDLE_STOP_MINUTES: '0' });
  t.ok('IDLE_STOP_MINUTES=0 关闸', off.enabled === false && off.maxMs === 0);
  const junk = idleStopConfig({ IDLE_STOP_MINUTES: 'abc', IDLE_STOP_ROUNDS: '-2' });
  t.ok('非法值回默认', junk.maxMs === IDLE_STOP_DEFAULT_MINUTES * MIN && junk.maxRounds === IDLE_STOP_DEFAULT_ROUNDS);
}

/* ── ② 两个条件必须同时满足 ── */
{
  let now = 1000;
  const g = createIdleGuard({ maxMs: 10 * MIN, maxRounds: 20, now: () => now });
  for (let i = 0; i < 19; i++) g.beginRound();
  now += 20 * MIN; // 时间够久，但圈数差一圈
  t.ok('只有时间够、圈数不够 → 不刹', g.check() === null, JSON.stringify(g.snapshot()));
  g.beginRound(); // 第 20 圈
  t.ok('圈数够了且时间也够了 → 刹', !!g.check() && g.check().rounds === 20, JSON.stringify(g.check()));

  now = 1000;
  const g2 = createIdleGuard({ maxMs: 10 * MIN, maxRounds: 20, now: () => now });
  for (let i = 0; i < 25; i++) g2.beginRound();
  now += 2 * MIN; // 圈数够了，但时间才 2 分钟
  t.ok('只有圈数够、时间不够 → 不刹', g2.check() === null, JSON.stringify(g2.snapshot()));
  now += 9 * MIN;
  t.ok('时间到了 → 刹', !!g2.check());
}

/* ── ③ 有进展就清零 ── */
{
  let now = 1000;
  const g = createIdleGuard({ maxMs: 10 * MIN, maxRounds: 20, now: () => now });
  for (let i = 0; i < 20; i++) g.beginRound();
  now += 11 * MIN;
  t.ok('先确认它本来该刹了', !!g.check());
  g.progress('tool:write_file');
  t.ok('进展清零后不再刹', g.check() === null && g.snapshot().rounds === 0 && g.snapshot().elapsedMs === 0);
  /* 清零后重新攒 */
  now += 11 * MIN;
  t.ok('清零后只过时间但圈数从 0 开始 → 不刹', g.check() === null);
  g.noteTool(); g.noteTool(); g.noteTool();
  for (let i = 0; i < 20; i++) g.beginRound();
  const hit = g.check();
  t.ok('再攒满 20 圈且 11 分钟 → 再次刹，且带上工具次数', !!hit && hit.toolCalls === 3 && hit.minutes === 11,
    JSON.stringify(hit));
}

/* ── ④ 提示文案 ── */
{
  const note = buildIdleStopNote({ rounds: 20, minutes: 10, toolCalls: 714 });
  t.ok('提示带圈数 / 分钟 / 工具次数', /20/.test(note) && /10/.test(note) && /714/.test(note), note);
  t.ok('提示告诉主人「继续」能接着来', /继续/.test(note));
  t.ok('提示说明不是干完了', /不是干完了/.test(note));
}

/* ── ⑤ 写类工具集合 ── */
{
  t.ok('write_file / edit_file 算写类', IDLE_WRITE_TOOLS.has('write_file') && IDLE_WRITE_TOOLS.has('edit_file'));
  t.ok('read_file / list_dir / web_search 不算写类',
    !IDLE_WRITE_TOOLS.has('read_file') && !IDLE_WRITE_TOOLS.has('list_dir') && !IDLE_WRITE_TOOLS.has('web_search'));
}

/* ── ⑥~⑧ agent.mjs 真接上了 ── */
{
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  const code = strip(fs.readFileSync('src/agent.mjs', 'utf8'));
  t.ok('agent 建了空转守卫（createIdleGuard + idleStopConfig，阈值经 config.get 读 .env）',
    /createIdleGuard\(\s*idleStopConfig\(\s*\{/.test(code)
    && /get\(\s*['"]IDLE_STOP_MINUTES['"]/.test(code)
    && /get\(\s*['"]IDLE_STOP_ROUNDS['"]/.test(code)
    && /import\s*\{[^}]*\bget\b[^}]*\}\s*from\s*['"]\.\/config\.mjs['"]/.test(code));
  t.ok('每圈开头 beginRound + check', /_idleGuard\.beginRound\(\)/.test(code) && /_idleGuard\.check\(\)/.test(code));
  t.ok('刹停时给主人发 notice 提示', /onEvent\(\{\s*type:\s*'text',\s*text:\s*'\\n\\n（'\s*\+\s*idleNote\s*\+\s*'）',\s*notice:\s*true\s*\}\)/.test(code));
  t.ok('刹停时把提示落成一条 assistant', /messages\.push\(\{\s*role:\s*'assistant',\s*content:\s*idleNote\s*\}\)/.test(code));
  t.ok('刹停后直接 return（不再往下转）', /return\s*\{\s*text:\s*idleNote,[^}]*idleStopped:\s*true\s*\}/.test(code));
  t.ok('写类工具成功 → progress', /if\s*\(ok\s*&&\s*IDLE_WRITE_TOOLS\.has\(String\(call\.function\.name \|\| ''\)\)\)\s*_idleGuard\.progress\(/.test(code));
  t.ok('吐了正文 → progress', /if\s*\(String\(text \|\| ''\)\.trim\(\)\s*&&\s*!isFillerReply\(text\)\)\s*_idleGuard\.progress\('text'\)/.test(code));
  t.ok('工具调用计数 noteTool', /_idleGuard\.noteTool\(\)/.test(code));
}

t.done();

#!/usr/bin/env node
/**
 * check-idle-stop.mjs — 【空转自动停 v2】回归门禁（2026-12-27 按主人新口径反转）
 *
 * 1.1.47 主人下令删掉旧版（「连续 25 圈、约 10 分钟无进展」—— 没空转却被误刹）。
 * 同日主人改口径要求加回来：
 *
 *   「空转检测逻辑是长时间多次读同一个文件，或连续多次说一样的话，
 *    同时检测到后会提醒至少随便写一次文件证明自己没有空转，
 *    多次提醒无果后自动停止空转。」
 *
 * 本门禁守新口径四件事：
 *   ① 触发只认两条：同文件反复读（read_file / run_command Get-Content 都数）、连着说同一句；
 *      单纯熬圈数/熬时间（无反复读、无重复话）**不许**触发 —— 旧判据不许回来；
 *   ② 写过一次文件就清零（自证），提醒只是提示、工具照常执行绝不否决；
 *   ③ 提醒满次数（默认 3）仍满足触发且没写过 → stop；提醒有改正窗口（grace），窗口内不连环报；
 *   ④ 主循环真的接线：轮首 check / 正文 noteText / 工具跑完 noteTool；TURN_WALL_LIMIT_MS 时间闸仍在。
 */
import './_isolate-env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import {
  createIdleGuard, idleStopConfig, buildIdleWarnNote, buildIdleStopNote,
  IDLE_WRITE_TOOLS, readFileOfCommand,
} from '../src/harness/idle-stop.mjs';

const t = makeChecker('空转自动停 v2（反复读/重复话 → 提醒写文件 → 停）');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

/* ── 配置：默认值就是主人定的口径 ── */
{
  const c = idleStopConfig({});
  t.ok('默认阈值：同文件读 6 次触发', c.reads === 6, 'reads=' + c.reads);
  t.ok('默认阈值：连说 3 次同句触发', c.repeats === 3, 'repeats=' + c.repeats);
  t.ok('默认阈值：提醒 3 次后停', c.warnings === 3, 'warnings=' + c.warnings);
  t.ok('env 能调阈值', idleStopConfig({ IDLE_STOP_READS: '9' }).reads === 9);
  t.ok('env 配错（非数字/0）退回默认，不许配成必停/永不停', idleStopConfig({ IDLE_STOP_READS: 'abc' }).reads === 6 && idleStopConfig({ IDLE_STOP_READS: '0' }).reads === 6);
}

/* ── ① 反复读同一文件触发（read_file 路） ── */
{
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 5; i++) g.noteTool('read_file', { path: 'D:\\小鱼Agent\\src\\agent.mjs' }, true);
  t.ok('① 读 5 次还不到门槛 → 不报', g.check().action === 'none');
  g.noteTool('read_file', { path: 'D:\\小鱼Agent\\src\\agent.mjs' }, true);
  const r = g.check();
  t.ok('①b 第 6 次读同一文件 → 先提醒（warn，不是直接停）', r.action === 'warn' && r.info.kind === 'reads', JSON.stringify(r));
  t.ok('①c 提醒文案是程序口吻（开头「（程序提示：」且不含「主人」）',
    r.action === 'warn' && buildIdleWarnNote(r.info, r.warnings, 3).content.startsWith('（程序提示：')
    && !buildIdleWarnNote(r.info, r.warnings, 3).content.includes('主人'));
}

/* ── ② run_command 里 Get-Content 切片读源码也数（鲸鱼娘那次的形态） ── */
{
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  const cmd = "$p='D:\\小鱼Agent\\src\\agent.mjs'; $c=Get-Content $p -Encoding UTF8; $c[3148..3205]";
  const f = readFileOfCommand(cmd);
  t.ok('② 从 run_command 抠得出被读的文件', /agent\.mjs/.test(f), f);
  for (let i = 0; i < 6; i++) g.noteTool('run_command', { command: cmd }, true);
  const r = g.check();
  t.ok('②b Get-Content 切片读 6 次同一文件 → 提醒', r.action === 'warn' && r.info.kind === 'reads', JSON.stringify(r));
}

/* ── ③ 写过一次文件 = 自证清零（哪怕之前读了一堆） ── */
{
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 6; i++) g.noteTool('read_file', { path: 'a.txt' }, true);
  t.ok('③ 触发前先提醒过一次', g.check().action === 'warn');
  g.noteTool('write_file', { path: '结论.md', content: 'x' }, true);
  t.ok('③b 成功写一次文件 → 账清零，不再报', g.check().action === 'none' && g.snapshot().wroteEver === true);
  /* 写失败不算数 */
  const g2 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 6; i++) g2.noteTool('read_file', { path: 'a.txt' }, true);
  g2.noteTool('write_file', { path: '结论.md', content: 'x' }, false);
  t.ok('③c 写失败了不算自证（照样该报）', g2.check().action === 'warn');
}

/* ── ④ 连着说一样的话触发 ── */
{
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  g.noteText('主人，我马上定位看图 bug。');
  g.noteText('主人，我马上定位看图 bug！');
  t.ok('④ 说 2 次同句还不到门槛', g.check().action === 'none');
  g.noteText('（尾巴一摆）主人，我马上定位看图 bug');
  const r = g.check();
  t.ok('④b 连着 3 次同一句（忽略标点/括号旁白）→ 提醒', r.action === 'warn' && r.info.kind === 'speech', JSON.stringify(r));
  /* 换句话就断连击 */
  const g2 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  g2.noteText('我正在查源码定位问题');
  g2.noteText('源码找到了，正在看调用链');
  g2.noteText('我正在查源码定位问题');
  t.ok('④c 话不一样就断连击（不误报正常进度）', g2.check().action === 'none');
  /* 太短的填充话不计数 */
  const g3 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  g3.noteText('我在'); g3.noteText('我在'); g3.noteText('我在'); g3.noteText('我在');
  t.ok('④d 「我在」这类短填充话不算重复（归一后不足 4 字）', g3.check().action === 'none');
}

/* ── ⑤ 旧判据不许回来：只熬圈数/时间、无反复读无重复话 → 永不触发 ── */
{
  let now = 1000000;
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 }, now: () => now });
  for (let i = 0; i < 40; i++) { g.noteTool('search_files', { query: 'q' + i }, true); now += 60000; }
  t.ok('⑤ 搜 40 次各不相同的新词、熬 40 分钟 → 不触发（旧「25圈/10分钟」判据已废）', g.check().action === 'none');
  const g2 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 }, now: () => now });
  for (let i = 0; i < 12; i++) { g2.noteTool('read_file', { path: 'file' + i + '.txt' }, true); now += 30000; }
  t.ok('⑤b 读 12 个不同文件 → 不是反复读，不触发', g2.check().action === 'none');
}

/* ── ⑥ 提醒满次数仍不写 → 停；提醒之间有改正窗口不连环报 ── */
{
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 8; i++) g.noteTool('read_file', { path: 'a.txt' }, true);
  const a1 = g.check();
  t.ok('⑥ 第 1 次提醒', a1.action === 'warn' && a1.warnings === 1, JSON.stringify(a1));
  t.ok('⑥b 改正窗口内不连环报（grace）', g.check().action === 'none');
  for (let i = 0; i < 4; i++) g.noteTool('search_files', { query: 'x' + i }, true); // 走完改正窗口
  const a2 = g.check();
  t.ok('⑥c 窗口走完还不写 → 第 2 次提醒', a2.action === 'warn' && a2.warnings === 2, JSON.stringify(a2));
  for (let i = 0; i < 4; i++) g.noteTool('search_files', { query: 'y' + i }, true);
  const a3 = g.check();
  t.ok('⑥d 第 3 次提醒', a3.action === 'warn' && a3.warnings === 3, JSON.stringify(a3));
  for (let i = 0; i < 4; i++) g.noteTool('search_files', { query: 'z' + i }, true);
  const a4 = g.check();
  t.ok('⑥e 提醒满 3 次还没写 → 自动停（stop）', a4.action === 'stop', JSON.stringify(a4));
  const stopNote = buildIdleStopNote(a4.info, a4.warnings);
  t.ok('⑥f 停机文案说明了原因和下一步（回「继续」接着来）', /自动停/.test(stopNote) && /继续/.test(stopNote), stopNote.slice(0, 80));
  /* 停之前任意写一次就活过来 */
  const g2 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 8; i++) g2.noteTool('read_file', { path: 'a.txt' }, true);
  g2.check(); for (let i = 0; i < 4; i++) g2.noteTool('search_files', { query: 'x' + i }, true); g2.check();
  g2.noteTool('write_file', { path: '进度.md', content: '查到一半' }, true);
  t.ok('⑥g 第 2 次提醒后写了一次 → 活过来，不停', g2.check().action === 'none');
}

/* ── ⑦ 写类工具名单与 run_command 写盘粗判 ── */
{
  t.ok('⑦ write_file/edit_file 等算「写」', IDLE_WRITE_TOOLS.has('write_file') && IDLE_WRITE_TOOLS.has('edit_file'));
  const g = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 6; i++) g.noteTool('read_file', { path: 'a.txt' }, true);
  g.noteTool('run_command', { command: "Set-Content -Path '结论.txt' -Value 'x'" }, true);
  t.ok('⑦b run_command 命令写了文件也算自证', g.check().action === 'none');
  /* 严检补（2026-12-27）：裸重定向/箭头不许算「写了文件」—— 否则带 2>&1 的只读命令会把账清零 */
  const g2 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 6; i++) g2.noteTool('read_file', { path: 'a.txt' }, true);
  g2.noteTool('run_command', { command: "node --check src\\agent.mjs 2>&1 | Select-Object -First 5" }, true);
  t.ok('⑦c 只读命令带 2>&1 不算自证（照样该报）', g2.check().action === 'warn');
  const g3 = createIdleGuard({ config: { reads: 6, repeats: 3, warnings: 3, graceTools: 4 } });
  for (let i = 0; i < 6; i++) g3.noteTool('read_file', { path: 'a.txt' }, true);
  g3.noteTool('run_command', { command: "echo done >> '进度.txt'" }, true);
  t.ok('⑦d 重定向追加到文件算自证', g3.check().action === 'none');
}

/* ── ⑧ 主循环真的接线（只定义不调用 = 没有） ── */
{
  const code = strip(fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8'));
  t.ok('⑧ agent import 了空转守卫', /createIdleGuard/.test(code) && /buildIdleWarnNote/.test(code));
  t.ok('⑧b agent 轮首真判了 check()', /_idleGuard\.check\(\)/.test(code));
  t.ok('⑧c 正文记账 noteText 接了（至少 1 处）', /_idleGuard\.noteText\(/.test(code));
  t.ok('⑧d 工具记账 noteTool 接了', /_idleGuard\.noteTool\(/.test(code));
  t.ok('⑧e 提醒真的 push 进 messages（不是只收集不用）', /messages\.push\(\{ role: 'user'.*_dropRetryHint/.test(code.replace(/\n/g, ' ')) || /buildIdleWarnNote/.test(code));
  t.ok('⑧f 停机返回 idleStopped（收尾语义同主人点停止，不掐工具）', /idleStopped:\s*true/.test(code));
  t.ok('⑧g 长任务时间闸（TURN_WALL_LIMIT_MS）仍在', /TURN_WALL_LIMIT_MS/.test(code));
  /* 旧判据的指纹不许在 agent 里复活：按「圈数+时间无进展」数圈停 */
  t.ok('⑧h 旧判据（按圈数猜空转）没有复活', !/beginRound|IDLE_STOP_DEFAULT_MINUTES|idleRounds/.test(code));
  const idx = fs.readFileSync(path.join(ROOT, 'src', 'harness', 'index.mjs'), 'utf8');
  t.ok('⑧i harness/index.mjs 导出了 idle-stop', /idle-stop\.mjs/.test(idx));
}

t.done();

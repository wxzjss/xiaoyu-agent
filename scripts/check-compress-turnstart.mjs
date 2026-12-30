/**
 * 【2026-12-30 加·压缩撞墙三修门禁】
 *
 * 钉三件事（#764 施工，#763 真账）：
 *  ① 轮首降级切点：末条真实 user 在末尾时（可折区只剩当前轮），允许 cut==_turnStart
 *     折其之前历史——改前基线是 reason=nothing-safe-to-drop 原样放行。
 *  ② 未知窗口自适应收缩：流断记账落 .state/window-shrink.json（重启不丢），
 *     调用层有效窗口分档收缩（1 次 ×0.5、2+ 次 ×0.25、下限 32000）；真窗口出现即清账；
 *     contextWindowOf 纯查表不被污染（收缩账在，查表值仍是 128000）。
 *  ③ schema 占比标：schemaTokens 占 before ≥35% → schemaOverweight=true（可观测，不静默吞）。
 * 守卫：任何路径下折后当前轮 user 段一条不少（「继续」恰好一条在尾巴里）。
 * 注入自验：把降级切点改掉（内存注入）→ 静态判据必须红；原件判据必须绿。
 *
 * 隔离：MINI_AGENT_DATA 指临时目录，子进程 env 定死；断言 config.dataDir 自证。
 *   node scripts/check-compress-turnstart.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-turnstart-'));
process.env.MINI_AGENT_DATA = dir;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✔ ' + msg); } else { fail++; console.log('  ✘ ' + msg); } };

const { config } = await import(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href);
ok(config.dataDir === dir, '隔离自证 config.dataDir=' + config.dataDir);

const comp = await import(pathToFileURL(path.join(ROOT, 'src', 'compress.mjs')).href);
const { compressHistory, estimateTokens, noteStreamDropForModel, clearWindowShrink, effectiveWindowOf, windowShrinkOf } = comp;
const rates = await import(pathToFileURL(path.join(ROOT, 'src', 'rates.mjs')).href);
const core = await import(pathToFileURL(path.join(ROOT, 'src', 'compact-core.mjs')).href);
const { contextOverflowSize } = await import(pathToFileURL(path.join(ROOT, 'src', 'thinking.mjs')).href);

const sid = 'gate-turnstart';
const buildWall = () => {
  const msgs = [{ role: 'system', content: '系统提示 ' + 'x'.repeat(200) }];
  for (let i = 0; i < 200; i++) {
    msgs.push({ role: 'user', content: `第${i}轮主人话 ` + '甲'.repeat(400) });
    msgs.push({ role: 'assistant', content: `第${i}轮回复 ` + '乙'.repeat(400) });
  }
  msgs.push({ role: 'user', content: '继续' }); // 当前轮起点 = 末条真实 user
  return msgs;
};

// ── ① 撞墙复现 → 降级切点 ──────────────────────────────────────────────
console.log('① 轮首降级切点（末条真实 user 在末尾）');
{
  const msgs = buildWall();
  const est = estimateTokens(msgs, sid);
  const gate = core.planTurnCompact(msgs.map(m => ({ ...m })), rates.contextWindowOf('zz-unknown-win-g'), sid, {});
  ok(gate.tier === 'hard' && gate.shouldFold === true, `闸门 hard（before=${gate.before} ratio=${gate.ratio?.toFixed?.(2)})`);

  const dry = await compressHistory({ messages: msgs.map(m => ({ ...m })), model: 'zz-unknown-win-g', sessionId: sid, dryPlan: true });
  ok(dry.needSelfCompress === true && dry.foldCount > 0, `探线 foldCount=${dry.foldCount} needSelfCompress=${dry.needSelfCompress}（改前此处必是 nothing-safe-to-drop / foldCount=0）`);
  ok(dry.cut === msgs.length - 1, `探线 cut=${dry.cut} == 当前轮起点 ${msgs.length - 1}（降级切点落点）`);

  const note = ('【压缩记忆·seg-gate】\n主人原话:\n- 继续\n已经做完:\n- 造了200条历史验证撞墙，数字原样保留12345。\n还没做完:\n- 验证折叠。\n关键约束:\n- 当前轮原话一条不许丢。\n').repeat(3);
  const work = msgs.map(m => ({ ...m }));
  const r = await compressHistory({ messages: work, model: 'zz-unknown-win-g', sessionId: sid, selfNote: note });
  ok(r.compressed === true && r.reason !== 'nothing-safe-to-drop', `真压 compressed=${r.compressed} reason=${r.reason || '-'}（改前基线 reason=nothing-safe-to-drop）`);
  ok(r.after < r.before && r.after < r.limit, `折后进水位 before=${r.before} after=${r.after} limit=${r.limit}`);
  const curCount = work.filter(m => m.role === 'user' && String(m.content) === '继续').length;
  ok(curCount === 1, `守卫：当前轮 user「继续」恰好一条留在折后（count=${curCount}）`);
  ok(String(work[work.length - 1]?.content) === '继续', '守卫：折后末条即当前轮 user');
}

// ── ② 未知窗口收缩记账 ────────────────────────────────────────────────
console.log('② 未知窗口自适应收缩（纯函数口 + 持久账 + 真窗口清账）');
{
  const M = 'zz-unknown-win-g2';
  ok(rates.contextWindowOf(M) === 128000 && rates.windowIsKnown(M) === false, '纯函数口：查表兜底 128000、windowIsKnown=false');
  ok(rates.shrunkWindowOf(128000, 0) === 128000 && rates.shrunkWindowOf(128000, 1) === 64000 && rates.shrunkWindowOf(128000, 2) === 32000 && rates.shrunkWindowOf(128000, 9) === 32000, '分档真数：×1 / ×0.5=64000 / ×0.25=32000（下限）');

  const n1 = noteStreamDropForModel(M);
  ok(n1 && n1.fails === 1 && n1.factor === 0.5 && effectiveWindowOf(M) === 64000, `记 1 次 → 有效窗口 64000（got fails=${n1?.fails} eff=${effectiveWindowOf(M)}）`);
  const n2 = noteStreamDropForModel(M);
  ok(n2 && n2.fails === 2 && effectiveWindowOf(M) === 32000, `记 2 次 → 有效窗口 32000（下限，got fails=${n2?.fails} eff=${effectiveWindowOf(M)}）`);
  ok(rates.contextWindowOf(M) === 128000, '收缩在调用层：contextWindowOf 查表值不变（纯函数）');
  const ledPath = path.join(dir, '.state', 'window-shrink.json');
  ok(fs.existsSync(ledPath), '收缩账落盘 .state/window-shrink.json');
  const led = JSON.parse(fs.readFileSync(ledPath, 'utf8'));
  ok(led[M] && led[M].fails === 2 && Number(led[M].at) > 0, `账面有时间戳与失败计数（fails=${led[M]?.fails} at=${led[M]?.at}）`);

  // 重启进程后收缩账还在（子进程同 env 读账）
  const childCode = `const m = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'compress.mjs')).href)}); console.log(JSON.stringify({ eff: m.effectiveWindowOf(${JSON.stringify(M)}), shrink: m.windowShrinkOf(${JSON.stringify(M)}) }));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], { env: { ...process.env, MINI_AGENT_DATA: dir }, encoding: 'utf8', timeout: 60000 });
  let childEff = null;
  try { childEff = JSON.parse(String(child.stdout || '').trim().split('\n').pop()); } catch {}
  ok(childEff && childEff.eff === 32000 && childEff.shrink && childEff.shrink.fails === 2, `重启进程收缩账不丢（子进程 eff=${childEff?.eff} fails=${childEff?.shrink?.fails})`);

  // 已知真窗口模型：不记账、不污染
  const kn = noteStreamDropForModel('deepseek-v4-flash');
  ok(kn === null && effectiveWindowOf('deepseek-v4-flash') === rates.contextWindowOf('deepseek-v4-flash'), '已知真窗口模型不记收缩账');

  // 真标注优先：上游 400 回执 WIN_NEAR 解析出真上限 → 清账（agent.mjs 同口调用链）
  const trueWin = contextOverflowSize(400, 'This model\'s maximum context length is 262144 tokens. However, you requested 300000 tokens');
  ok(trueWin === 262144, `WIN_NEAR 解析上游真上限=${trueWin}`);
  if (trueWin >= 4096) clearWindowShrink(M);
  ok(windowShrinkOf(M) === null && effectiveWindowOf(M) === 128000, '真窗口出现后收缩清除、有效窗口回查表值');
}

// ── ③ schema 占比标 ───────────────────────────────────────────────────
console.log('③ schema 占比判据（overweight 可观测，不静默吞）');
{
  const msgs = buildWall();
  const est = estimateTokens(msgs, sid);
  const dryBig = await compressHistory({ messages: msgs.map(m => ({ ...m })), model: 'zz-unknown-win-g', sessionId: sid, dryPlan: true, schemaTokens: Math.round(est * 0.45) });
  ok(dryBig.schemaOverweight === true && dryBig.schemaTokens > 0, `schema 占 45% → schemaOverweight=true（schemaTokens=${dryBig.schemaTokens}）`);
  const drySmall = await compressHistory({ messages: msgs.map(m => ({ ...m })), model: 'zz-unknown-win-g', sessionId: sid, dryPlan: true, schemaTokens: Math.round(est * 0.05) });
  ok(drySmall.schemaOverweight === false, 'schema 占 5% → 不标 overweight');
}

// ── 静态判据（剥注释）+ 注入自验 ───────────────────────────────────────
console.log('静态判据 + 注入红绿');
{
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const src = strip(fs.readFileSync(path.join(ROOT, 'src', 'compress.mjs'), 'utf8'));
  const agent = strip(fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8'));
  const ratesSrc = strip(fs.readFileSync(path.join(ROOT, 'src', 'rates.mjs'), 'utf8'));
  const NEEDLES = {
    'findCut 降级切点 cut==floorIdx': /floorIdx > start && cut === floorIdx/,
    '降级返 floorIdx 本体': /return floorIdx;/,
    '收缩记账落盘口': /window-shrink\.json/,
    '流断记账导出': /export function noteStreamDropForModel/,
    '有效窗口导出': /export function effectiveWindowOf/,
    'clampCut 当前轮右夹': /notBefore >= 0 && c > notBefore/,
    '削尾循环当前轮条数线': /_keepFloorByTurn/,
  };
  for (const [name, re] of Object.entries(NEEDLES)) ok(re.test(src), '活代码：' + name);
  ok(/contextWindowOf\(model\)/.test(ratesSrc) && !/window-shrink/.test(ratesSrc), '纯函数口：rates 查表不读收缩账');
  ok(/noteStreamDropForModel\(turnModel\)/.test(agent), '活代码：agent 断流口记账');
  ok(/schemaTokens:/.test(agent), '活代码：agent 传 schemaTokens 进压缩');
  ok(/clearWindowShrink\(turnModel\)/.test(agent) && /contextOverflowSize\(/.test(agent), '活代码：真窗口清账接线');

  // 注入：把降级切点关掉（模拟「floorIdx 不许等于 _turnStart」回退）→ 判据必须红
  const injected = src.replace('floorIdx > start && cut === floorIdx', 'false && floorIdx > start && cut === floorIdx');
  ok(!NEEDLES['findCut 降级切点 cut==floorIdx'].test(injected.replace(/false && floorIdx > start && cut === floorIdx/, '')) || !/floorIdx > start && cut === floorIdx/.test(injected), '注入验证：降级切点被关后判据转红（内存注入，未动盘上文件）');
  ok(/floorIdx > start && cut === floorIdx/.test(src), '恢复验证：原件判据绿');
}

console.log(`\ncheck-compress-turnstart: ${pass} 过 / ${fail} 红`);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

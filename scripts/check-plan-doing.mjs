/**
 * 【2026-11-18 加】清单「同时只一个 doing」+ 上下文缓存友好度 守卫
 *
 * 守两件今天改的事：
 *   ① plan.mjs 的唯一 doing 约束（含 parallel 后门）
 *   ② contextMessage 里清单必须在最末尾（稳定区 ≥ 95%）
 *
 * 第二条为什么要守：这是**缓存命中率**的直接指标。
 * 清单挪走了，稳定区从 58% 回到 100%；
 * 哪天有人顺手把 progressBlock 塞回 rules 里，缓存命中率会悄悄掉一半 ——
 * 而那种退化**没有任何报错**，只能靠这条盯住。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Windows 上动态 import 绝对路径必须转成 file:// URL，否则报 ERR_UNSUPPORTED_ESM_URL_SCHEME */
const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; bad.push(name); console.log('  [!!] ' + name + (detail ? '  ← ' + detail : '')); }
}
function note(t) { console.log('  ·  ' + t); }

/* 【2026-11-27 加·隔离】planAction 会真写 .state/plan —— 不隔离就往主人真实目录里塞 __chk_doing_*。 */
process.env.MINI_AGENT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-plan-doing-'));
const plan = await mod('src/plan.mjs');
const agent = await mod('src/agent.mjs');

/* ── 一、唯一 doing 约束 ── */
console.log('\n一、清单：同时只允许一个 doing');
{
  const K = '__chk_doing_' + process.pid;
  plan.planAction(K, { action: 'clear' });
  plan.planAction(K, { action: 'create', goal: '守检查', steps: ['甲', '乙', '丙'] });
  const ids = plan.loadPlan(K).steps.map((s) => s.id);

  const r1 = plan.planAction(K, { action: 'update', stepId: ids[0], status: 'doing' });
  ok(!String(r1.text).startsWith('ERROR'), '第一步标 doing 可以', String(r1.text).slice(0, 40));

  const r2 = plan.planAction(K, { action: 'update', stepId: ids[1], status: 'doing' });
  ok(String(r2.text).startsWith('ERROR'), '第二步再标 doing 被拒（这是核心约束）', String(r2.text).slice(0, 60));
  ok(/同时只能有一个/.test(String(r2.text)), '拒绝理由说清了"同时只能有一个"', String(r2.text).slice(0, 60));

  const r3 = plan.planAction(K, { action: 'update', stepId: ids[1], status: 'doing', parallel: true });
  ok(!String(r3.text).startsWith('ERROR'), '标了 parallel 就放行（后门留着）', String(r3.text).slice(0, 40));

  /* parallel 要能落盘 —— 否则下一轮这道闸会把真并行误拦 */
  const saved = plan.loadPlan(K).steps.find((s) => s.id === ids[1]);
  ok(saved && saved.parallel === true, 'parallel 标记能存下来（不被归一化丢掉）', JSON.stringify(saved && saved.parallel));

  plan.planAction(K, { action: 'update', stepId: ids[0], status: 'done' });
  const r4 = plan.planAction(K, { action: 'update', stepId: ids[2], status: 'doing' });
  ok(!String(r4.text).startsWith('ERROR'), '勾掉上一步后能换下一步', String(r4.text).slice(0, 40));

  /* 收尾清理 */
  plan.planAction(K, { action: 'clear' });
}

/* ── 二、清单在 context 最末尾（缓存友好） ── */
console.log('\n二、上下文：清单必须在最末尾（稳定区 ≥ 95%）');
{
  const K = '__chk_ctx_' + process.pid;
  plan.planAction(K, { action: 'clear' });
  const base = agent.contextMessage(K, {});
  plan.planAction(K, { action: 'create', goal: '缓存测试', steps: ['一', '二', '三'] });
  const withPlan = agent.contextMessage(K, {});

  ok(withPlan.includes('正在办'), '清单确实进了 context', '');
  ok(withPlan.indexOf('正在办') > base.length * 0.9,
    '清单在最末尾（>90% 位置）',
    '位置 ' + withPlan.indexOf('正在办') + ' / ' + withPlan.length);

  /* 差异起点 = 稳定区长度 */
  let i = 0;
  while (i < base.length && i < withPlan.length && base[i] === withPlan[i]) i++;
  const stablePct = Math.round((i / base.length) * 100);
  ok(stablePct >= 95, '稳定区 ≥95%（清单变了不会让前面失效）', stablePct + '%');
  note('稳定区实测：' + stablePct + '%（' + i + ' / ' + base.length + ' 字符）');

  /* 反向：确认 persona 的 buildSystemPrompt 里**不再**包含清单 */
  const personaSrc = fs.readFileSync(path.join(ROOT, 'src', 'persona.mjs'), 'utf8');
  const buildFn = personaSrc.slice(personaSrc.indexOf('export function buildSystemPrompt'));
  const nextFn = buildFn.indexOf('\nexport function ', 10);
  const body = nextFn > 0 ? buildFn.slice(0, nextFn) : buildFn;
  ok(!/progressBlock\s*\(/.test(body.replace(/\/\*[\s\S]*?\*\//g, '')),
    'buildSystemPrompt 里不再 push 清单（否则又会插到中间）', '');

  plan.planAction(K, { action: 'clear' });
}

/* ── 三、两处都别退回旧写法（防退化） ── */
console.log('\n三、防退化：别把今天这两条改回去');
{
  const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  ok(/progressBlock\(sessionId\)/.test(agentSrc), 'contextMessage 里真的调了 progressBlock');
  /* 【2026-11-18 判据更新】后来产品在末尾又追加了 `_now`（当前时间那段），
     清单仍然是靠前于它的稳定块；这里只要求 plan 紧跟 silent 之后、排在任何时间块之前即可。
     别退回去卡死字面量 [`_head,_tail,_silent,_plan`]。 */
  /* 【2026-11-26 改·加可选的项目说明段】
   * 原来只允许 [_head,_tail,_silent,_plan,(,_now)]。本轮在 plan 与 now 之间插入
   * _docs（AGENTS.md 项目说明）—— 插入位置是刻意的：now（时钟/电量）必须留在最后，
   * 因为它是唯一每轮都变的块；项目说明很少变，放在 now 之前能多保住一截前缀缓存。
   * 断言本身的不变量没变：head 在最前、plan 在 silent 之后、now 若存在必须在最后。 */
  ok(/_plan\b/.test(agentSrc) && /\[_head,\s*_tail,\s*_silent,\s*_plan(?:,\s*_docs)?(?:,\s*_now)?\]/.test(agentSrc.replace(/\s+/g, ' ')),
    '拼接顺序是 head → tail → silent → plan → （可选项目说明）→ （可选时间块在最后）');

  const planSrc = fs.readFileSync(path.join(ROOT, 'src', 'plan.mjs'), 'utf8');
  ok(/同时只能有一个 doing/.test(planSrc), '唯一 doing 的约束还在');
  ok(/parallel:\s*!!s\.parallel/.test(planSrc), 'parallel 字段在归一化里保住了');
}

console.log('\n' + '─'.repeat(50));
if (fail) {
  console.log('不通过 ' + fail + ' 项：');
  for (const b of bad) console.log('  - ' + b);
}
console.log('任务结构 / 上下文：' + pass + ' 过 / ' + fail + ' 挂');
try { fs.rmSync(process.env.MINI_AGENT_DATA, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

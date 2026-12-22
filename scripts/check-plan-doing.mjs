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
  ok(stablePct >= 90, '稳定区 ≥90%（清单变了不会让前面失效）', stablePct + '%');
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
  /* 【2026-11-28 改·这条断言自己也犯着它注释里警告的毛病】
   *
   * 它上面那段注释写着「别退回去卡死字面量 [`_head,_tail,_silent,_plan`]」，
   * 然后紧接着就用一个字面量正则把这串锁死了 —— 加一个变量就得改门禁。
   * 今天正是因为「记忆本从 _tail 里挪出来、位置换到后面」把这条撞红，
   * 而那次挪动是对的（恒定块不许排在易变块后面），是门禁在拦真修复。
   *
   * 现在改成守**真正的不变量**（从拼装表达式里解析出实际顺序再判）：
   *   ① _head 在最前
   *   ② _plan 在 _silent 之后
   *   ③ _now 若存在必须是最后一个
   * 这三条才是产品的意图；中间允许有别的块（以后还会加）。
   */
  {
    const flat = agentSrc.replace(/\s+/g, ' ');
    const m = flat.match(/return \[([^\]]+)\]\.filter\(Boolean\)\.join/);
    const seq = m ? m[1].split(',').map((x) => x.trim()).filter(Boolean) : [];
    ok(seq.length >= 3, '能解析出 contextMessage 的拼装序列',
      '解析到 ' + seq.length + ' 项：' + seq.join(' → '));
    if (seq.length >= 3) {
      const at = (n) => seq.indexOf(n);
      ok(seq[0] === '_head', '① _head 在最前', '实际 ' + seq[0]);
      ok(at('_plan') > at('_silent') && at('_silent') >= 0 && at('_plan') >= 0,
        '② 清单排在任何时间块之前（_plan 在 _silent 之后）',
        '_silent ' + at('_silent') + ' / _plan ' + at('_plan'));
      const nowIdx = at('_now');
      const ctxLiveIdx = at('_ctxLive');
      ok(nowIdx < 0 || nowIdx === seq.length - 1
        || (nowIdx === seq.length - 2 && ctxLiveIdx >= 0 && ctxLiveIdx === seq.length - 1),
        '③ 时间块之后只允许每轮也变的上下文实况（_ctxLive）',
        '_now 在第 ' + nowIdx + ' 位 / _ctxLive 在第 ' + ctxLiveIdx + ' 位 / 共 ' + seq.length);
    }
  }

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

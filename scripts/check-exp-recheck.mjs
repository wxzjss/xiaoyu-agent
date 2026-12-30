/**
 * check-exp-recheck.mjs —— 读时复验：经验过期当场发现并就地改（2026-12-30 主人追问）
 *
 * 钉五件事（全在隔离临时目录真跑，不碰真数据）：
 *   ① 长期记忆 memoryText：盘上写进一条当时为真的路径、随后文件被删 →
 *      读出来带【过期·路径不存在】标；真路径不误标。
 *   ② 知识卡 digestForAgent(精读)：过期路径带标，且盘上卡已被就地回写（再读不叠标）。
 *   ③ 手路 knowSearch：过期路径带标，且盘上 steps 已回写。
 *   ④ 技能 readSkill（用户目录份）：过期路径带标，盘上 SKILL.md 已回写；
 *      操作步骤不误标【无依据】（读面只查路径）。
 *   ⑤ 幂等：标过的再读一遍不叠标。
 *
 * 注入验证（脚本外手工做，不写进本文件）：
 *   把 exp-guard.mjs 的 recheckExperienceText 改成恒等函数 → ①②③④ 全红 → 改回 → 全绿。
 */
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  OK  ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? '  ← ' + d : '')); } };

const tmp = mkdtempSync(join(tmpdir(), 'exp-recheck-'));
process.env.MINI_AGENT_DATA = tmp;

const doomed = join(tmp, 'gone-file.txt');       // 先存在、后删（模拟过期路径）
writeFileSync(doomed, 'x');
const keep = join(tmp, 'keep-file.txt');          // 全程存在（不误标对照）
writeFileSync(keep, 'x');

try {
  /* ── ② 知识卡 ── */
  console.log('\n[②知识卡]');
  const kb = await import('../src/knowledge.mjs');
  const c1 = kb.saveCard({ title: '复验探针卡', author: 'probe', content: '路径 ' + doomed + ' 已验能用（x.txt:1）；真路径 ' + keep + ' 也在。', tags: ['probe'] });
  ok(c1.ok === true, 'saveCard 建卡时路径都在（落盘不标）', JSON.stringify(c1).slice(0, 100));
  ok(!/【(待核实|过期)/.test(String(c1.card?.content || '')), '建卡当刻两条路径都真，不标');
  rmSync(doomed);
  const d1 = kb.digestForAgent('', c1.card.id);
  ok(/过期·路径不存在/.test(d1), '② 精读时过期路径被标【过期·路径不存在】', d1.slice(0, 160));
  ok(!new RegExp('过期·路径不存在：[^\\n]*keep-file').test(d1), '② 真路径不误标');
  const d2 = kb.digestForAgent('', c1.card.id);
  ok((d2.match(/过期·路径不存在/g) || []).length === 1, '⑤ 再读不叠标（盘上已回写，恰 1 处）', String((d2.match(/过期·路径不存在/g) || []).length));
  const onDisk = kb.getCard(c1.card.id);
  ok(/过期·路径不存在/.test(String(onDisk?.content || '')), '② 盘上卡已就地回写');

  /* ── ③ 手路 ── */
  console.log('\n[③手路]');
  const know = await import('../src/know.mjs');
  writeFileSync(doomed, 'x');                      // 手路步骤里先写存在路径
  const k1 = know.knowAdd({ trigger: 'probe复验手路', steps: '第一步打开 ' + doomed + ' 改这行；第二步看 ' + keep + '。', source: 'probe' });
  ok(k1.ok === true, 'knowAdd 记手路（路径当时真）');
  rmSync(doomed);
  const found = know.knowSearch('probe复验手路', 3);
  const steps1 = String(found?.[0]?.steps || '');
  ok(/过期·路径不存在/.test(steps1), '③ knowSearch 读出手路带过期标', steps1.slice(0, 140));
  const found2 = know.knowSearch('probe复验手路', 3);
  ok((String(found2?.[0]?.steps || '').match(/过期·路径不存在/g) || []).length === 1, '⑤ 手路再搜不叠标（已回写）');

  /* ── ④ 技能（用户目录）── */
  console.log('\n[④技能]');
  const sk = await import('../src/skills.mjs');
  writeFileSync(doomed, 'x');
  const s1 = sk.saveSkill({ name: 'probe-recheck', description: '复验探针技能', body: '第一步打开 ' + doomed + ' 改这行。\n第二步看 ' + keep + '，跑命令验证。' });
  ok(s1.ok === true, 'saveSkill 存（路径当时真）');
  rmSync(doomed);
  const rd = sk.readSkill('probe-recheck');
  ok(rd.ok === true && /过期·路径不存在/.test(String(rd.text || '')), '④ readSkill 读出带过期标', String(rd.text || '').slice(0, 140));
  ok(!/无依据·待复验/.test(String(rd?.text || '')), '④ 操作步骤不误标【无依据】');
  const skillDisk = readFileSync(join(tmp, 'skills', 'probe-recheck', 'SKILL.md'), 'utf8');
  ok(/过期·路径不存在/.test(skillDisk), '④ 用户目录技能盘上已回写');
  const rd2 = sk.readSkill('probe-recheck');
  ok((String(rd2?.text || '').match(/过期·路径不存在/g) || []).length === 1, '⑤ 技能再读不叠标');

  /* ── ① 长期记忆 ── */
  console.log('\n[①长期记忆]');
  const mm = await import('../src/my-memory.mjs');
  writeFileSync(doomed, 'x');
  mm.appendRolling('决定先看 ' + doomed + ' 这条已验（gone.txt:1）');
  rmSync(doomed);
  const mt = mm.memoryText();
  ok(/过期·路径不存在/.test(mt), '① memoryText 读出过期路径带标', mt.slice(0, 200));
  ok(!/过期·路径不存在：[^\n]*keep-file/.test(mt), '① 无真路径误标（本条没写真路径对照走卡/手路面）');
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  ok(!existsSync(tmp), '临时目录已清（existsSync 复核）');
}

console.log(`\n结果：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

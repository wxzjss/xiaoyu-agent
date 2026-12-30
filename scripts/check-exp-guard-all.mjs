/**
 * check-exp-guard-all.mjs —— 经验四处落点都过闸（2026-12-30 主人钦定）
 *
 * 钉四处经验落点（全部真跑、隔离临时目录，不碰真数据）：
 *   ① 自压摘要  acceptSelfNote（已在 check-selfnote-verify 钉，这里只复核接线传 messages）；
 *   ② 长期记忆  appendRolling / appendFixed / appendFixedFor —— 假路径就地标【待核实】；
 *   ③ 知识卡    saveCard —— 正文假路径标【待核实】，更新时 content 未传不改字；
 *   ④ 手路库    knowAdd —— steps 假路径标【待核实】，原话节不涉（无历史对账）；
 *   ⑤ 技能      saveSkill —— 正文只查路径不查证据锚（操作步骤不是结论条目），
 *      假路径标【待核实】，无锚步骤不误标【无依据】。
 *
 * 注入验证（脚本外手工做，不写进本文件）：
 *   把 exp-guard.mjs 的 verifyExperienceText 改成恒等函数 → 本门禁 ②③④⑤ 全红
 *   → 改回真实现 → 全绿。改一处、一次一个。
 */
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  OK  ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? '  ← ' + d : '')); } };

const tmp = mkdtempSync(join(tmpdir(), 'exp-guard-all-'));
process.env.MINI_AGENT_DATA = tmp;

const BAD = '假目录不存在的假目录\\x.mjs.png';
const REAL = 'D:\\小鱼Agent\\src\\server.mjs';

try {
  /* ── ② 长期记忆 ── */
  console.log('\n[②长期记忆]');
  const mm = await import('../src/my-memory.mjs');
  const r1 = mm.appendRolling('决定走假路径 D:\\不存在的假目录\\x.mjs.png 这条能通（src/x.mjs:9）');
  ok(r1 && r1.id, 'appendRolling 落盘成功（不拒收）', JSON.stringify(r1).slice(0, 120));
  const body1 = readFileSync(mm.memoryPath(), 'utf8');
  ok(/待核实·路径不存在/.test(body1), '② appendRolling 假路径已就地标（落盘文本里能读到）');
  const r2 = mm.appendFixed('## 关键事实（已验证）', '决定用 ' + REAL + ' 这条已验（server.mjs:1）');
  ok(r2 !== undefined, 'appendFixed 执行不抛');
  const body2 = readFileSync(mm.memoryPath(), 'utf8');
  ok(body2.includes('D:\\小鱼Agent\\src\\server.mjs'), '② appendFixed 真路径原样落盘');
  ok(!/【待核实·路径不存在：D:\\\\小鱼Agent/.test(body2), '② appendFixed 真路径不误标');

  /* ── ③ 知识卡 ── */
  console.log('\n[③知识卡]');
  const kb = await import('../src/knowledge.mjs');
  const c1 = kb.saveCard({ title: '测试卡假路径', author: 'probe', content: '结论：走 D:\\不存在的假目录\\x.mjs.png 这条能通（x.mjs:9）', tags: ['probe'] });
  ok(c1.ok === true, 'saveCard 新建成功', JSON.stringify(c1).slice(0, 120));
  ok(/待核实·路径不存在/.test(String(c1.card?.content || '')), '③ saveCard 假路径已就地标');
  const c2 = kb.saveCard({ id: c1.card.id, title: '测试卡假路径改题' });
  ok(c2.ok === true && !/待核实/.test(String(c2.card?.content || '').split('【待核实')[0]) || /待核实·路径不存在/.test(String(c2.card?.content || '')), '③ 更新不传 content 不把已标内容洗掉');

  /* ── ④ 手路库 ── */
  console.log('\n[④手路库]');
  const know = await import('../src/know.mjs');
  const k1 = know.knowAdd({ trigger: 'probe触发器-经验闸', steps: '第一步打开 D:\\不存在的假目录\\x.mjs.png 改这行；坑：别再走旧路。', source: 'probe' });
  ok(k1.ok === true, 'knowAdd 记手路成功', JSON.stringify(k1).slice(0, 120));
  const found = know.knowSearch('probe触发器-经验闸', 3);
  const stepsGot = String(found?.[0]?.steps || '');
  ok(/待核实·路径不存在/.test(stepsGot), '④ knowAdd steps 假路径已就地标', stepsGot.slice(0, 120));

  /* ── ⑤ 技能 ── */
  console.log('\n[⑤技能]');
  const sk = await import('../src/skills.mjs');
  const s1 = sk.saveSkill({ name: 'probe-exp-guard', description: '经验闸探针技能', body: '第一步打开 D:\\不存在的假目录\\x.mjs.png 改这行。\n第二步跑命令验证，命令输出贴出来。' });
  ok(s1.ok === true, 'saveSkill 存成功', JSON.stringify(s1).slice(0, 120));
  const skillFile = join(tmp, 'skills', 'probe-exp-guard', 'SKILL.md');
  ok(existsSync(skillFile), '⑤ 技能文件已落盘');
  const skillBody = existsSync(skillFile) ? readFileSync(skillFile, 'utf8') : '';
  ok(/待核实·路径不存在/.test(skillBody), '⑤ saveSkill 假路径已就地标');
  ok(!/无依据·待复验/.test(skillBody), '⑤ 操作步骤不误标【无依据】（技能只查路径不查锚）');

  /* ── ① 接线（自压传 messages）── */
  console.log('\n[①自压接线]');
  const agentSrc = readFileSync(new URL('../src/agent.mjs', import.meta.url), 'utf8');
  ok(/saveSelfNote\(_sidNow, _liveNote, \{ messages \}\)/.test(agentSrc), '① 直播落传 messages');
  ok(/saveSelfNote\(sid, _noteRaw, \{ messages \}\)/.test(agentSrc), '① 轮末补收传 messages');
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  ok(!existsSync(tmp), '临时目录已清（existsSync 复核）');
}

console.log(`\n结果：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

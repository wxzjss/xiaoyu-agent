/**
 * 【1.1.92 哨兵·blender-skills 随包接入】
 *
 * 钉死本批接入 blender-skills 的几个关键面（隔离 MINI_AGENT_DATA 真跑 skills.mjs，
 * 不碰主人真身数据）：
 *   ① 索引只露 blender-director 一条，hidden 的 94 份专科不进索引（防提示词预算撑爆）；
 *      ② hidden 技能按名 use_skill 能直读（readSkill 走全量扫描）；
 *      ③ blender-director 正文完整（不被 MAX_BODY 截断到没法路由）；
 *      ④ 共享 references/ 与每份技能的 references/ 都在盘上（正文里 ../references/ 已改成 references/，
 *         read_file 路径要能对得上）；
 *      ⑤ 94 份技能头 hidden:true 齐全（防以后有人批量删了头又把 94 条顶进索引）；
 *      ⑥ checkSkills 不把没有 SKILL.md 的 references/ 目录当问题报。
 *
 * 跑法：在仓库根 cwd 的 PowerShell 里 `node scripts/check-blender-skills.mjs`。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.MINI_AGENT_DATA = mkdtempSync(join(tmpdir(), 'xy-blender-skills-'));
process.env.APPDATA = process.env.MINI_AGENT_DATA;

const { listSkills, readSkill, checkSkills, skillIndexBlock } = await import('../src/skills.mjs');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label); }
}

try {
  const listed = listSkills({ force: true });
  const names = listed.map((s) => s.name);
  ok(names.includes('blender-director'), '索引里有 blender-director 总指挥');
  ok(!names.includes('hard-surface'), '索引里没有 hard-surface（hidden 专科不进索引）');
  ok(!names.includes('animation'), '索引里没有 animation（hidden 专科不进索引）');
  ok(listed.length < 20, '可见技能总数 <20（没把 94 条顶进索引）实际 ' + listed.length);

  const block = skillIndexBlock();
  ok(block.includes('blender-director'), 'skillIndexBlock 含 blender-director');
  /* 【2026-12-29】索引必须带路：专科按名直读、不要以为没有（治「她说没有」） */
  ok(/按名 use_skill 直读/.test(block) || /按名.*直读/.test(block), 'skillIndexBlock 带路：专科按名直读');
  ok(!block.includes('- hard-surface：'), 'skillIndexBlock 不把 hard-surface 列为索引行（带路句里点名举例不算）');

  const hd = readSkill('hard-surface');
  ok(hd.ok === true, 'hidden 的 hard-surface 能按名直读');
  ok(hd.ok && hd.text.includes('Hard Surface'), 'hard-surface 正文读到（首行含 Hard Surface）');

  const dir = readSkill('blender-director');
  ok(dir.ok === true, 'blender-director 能读');
  ok(dir.ok && dir.text.length >= 10000, 'blender-director 正文读到主体（实际 ' + (dir.text ? dir.text.length : 0) + ' 字，total=' + (dir.total || '?') + '；截断与否见 readSkill.truncated=' + dir.truncated + '）');
  /* 【2026-12-29】总指挥正文必须写明专科按名直读（hidden 专科真实存在） */
  ok(dir.ok && dir.text.includes('hidden'), 'blender-director 正文写了 hidden 专科说明');

  // ⑤ 盘上检查：94 份 hidden 头齐全
  // 【2026-12-29 修】原写 join(process.cwd(), 'skills')：从 WorkBuddy 影子 cwd 跑
  // 会 ENOENT 炸掉（skills 在仓库根）。改按本脚本位置算根（fileURLToPath + '..'）。
  const { fileURLToPath } = await import('node:url');
  const skillsRoot = join(fileURLToPath(new URL('../skills/', import.meta.url)));
  const entries = readdirSync(skillsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  const blenderDirs = entries.filter((n) => n !== 'references' && !['before-claiming-done', 'debug-first', 'jury', 'unstick', 'weekly-report'].includes(n));
  let hiddenCount = 0, missingHead = [];
  for (const d of blenderDirs) {
    const f = join(skillsRoot, d, 'SKILL.md');
    if (!existsSync(f)) { missingHead.push(d + ':缺SKILL.md'); continue; }
    const t = readFileSync(f, 'utf8');
    if (d === 'blender-director') continue;
    if (/^hidden:\s*true/m.test(t)) hiddenCount++;
    else missingHead.push(d);
  }
  ok(hiddenCount >= 90, 'hidden:true 的专科 ≥90（实际 ' + hiddenCount + '）');
  ok(missingHead.length === 0, 'hidden 头缺失清单为空' + (missingHead.length ? '：' + missingHead.slice(0, 5).join('、') : ''));

  // ④ references 在盘
  ok(existsSync(join(skillsRoot, 'references', 'asset-pipeline.md')), '共享 references/asset-pipeline.md 在盘');
  ok(existsSync(join(skillsRoot, 'hard-surface', 'SKILL.md')), 'hard-surface SKILL.md 在盘');
  const refCount = readdirSync(join(skillsRoot, 'references')).filter((f) => f.endsWith('.md')).length;
  ok(refCount >= 9, '共享 references 文件 ≥9（实际 ' + refCount + '）');

  // ⑥ checkSkills 不把 references/ 当问题
  const probs = checkSkills();
  ok(!probs.some((p) => String(p).includes('references')), 'checkSkills 不报 references 目录问题');

  // 原有 5 份老技能不在 hidden 里（误伤回归，含 jury 等）
  // 【2026-12-29 补】用户目录那 5 份（data/skills，如 jury）不在仓库 skills_root 里，不在本段核。
  for (const n of ['before-claiming-done', 'debug-first', 'jury', 'unstick', 'weekly-report']) {
    const f = join(skillsRoot, n, 'SKILL.md');
    const t = existsSync(f) ? readFileSync(f, 'utf8') : '';
    ok(!/^hidden:\s*true/m.test(t), '老技能 ' + n + ' 没有 hidden:true（可见面不丢）');
  }
} finally {
  try { rmSync(process.env.MINI_AGENT_DATA, { recursive: true, force: true }); } catch {}
}

console.log('\ncheck-blender-skills: ' + pass + ' 过 / ' + fail + ' 败');
process.exit(fail ? 1 : 0);

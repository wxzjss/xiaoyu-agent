/**
 * check-skills-merge.mjs —— 随包新增的技能，老用户也得看得见
 *
 * 病根：`skillsDir()` 是**二选一** —— 用户目录里有东西就只读用户那份，
 * 出厂 `skills/` 整份被忽略。这台机器上 <dataDir>/skills/ 早在 11-05 就有 5 份，
 * 于是**之后随包新加的技能一个都进不来**：打包带了也没用，索引里不出现，
 * 表现就是「明明加了技能，她好像不会」。
 *
 * 钉住三件事：
 *   ① 两份都扫，同名以用户那份为准（用户复制一份出来改，仍然能覆盖出厂版）；
 *   ② readSkill 从命中那一份所在的目录读正文（不能拿用户目录去读出厂文件名）；
 *   ③ 出厂技能目录确实在打包清单里（不然新技能发不出去）。
 */
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0;
let fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')); }
};

/* 造一个假数据目录：用户目录里放一份「同名但被改过」的技能 + 一份独有的技能 */
const tmp = mkdtempSync(join(tmpdir(), 'xy-skills-'));
const userDir = join(tmp, 'skills');
mkdirSync(join(userDir, 'weekly-report'), { recursive: true });
writeFileSync(join(userDir, 'weekly-report', 'SKILL.md'),
  '---\nname: 写周报\ndescription: 用户改过的那一份\n---\n\n正文：用户版\n', 'utf8');
mkdirSync(join(userDir, 'my-own'), { recursive: true });
writeFileSync(join(userDir, 'my-own', 'SKILL.md'),
  '---\nname: 我自己写的\ndescription: 只在我的目录里\n---\n\n正文：独有\n', 'utf8');

process.env.MINI_AGENT_DATA = tmp;

const mod = await import('../src/skills.mjs');
const all = mod.listSkills({ force: true });
const byDir = Object.fromEntries(all.map((s) => [s.dirName, s]));

console.log('\n[合并] 两份都扫');
if (!all.length) {
  console.log('  （读不到技能目录，跳过带环境的断言）');
} else {
  ok(byDir['my-own'] !== undefined, '用户目录独有的技能在');
  ok(byDir['weekly-report'] !== undefined, '出厂技能仍然在（不再被用户目录整份盖掉）');

  /* 同名覆盖 */
  const wr = byDir['weekly-report'];
  if (wr) {
    ok(/用户改过/.test(wr.description), '同名时用户那份赢', wr.description);
    const r = mod.readSkill('写周报');
    ok(r.ok && /用户版/.test(r.text), 'readSkill 读的是用户那一份的正文', r.ok ? '' : r.error);
  }
  /* 出厂独有（my-own 之外的那些）能从出厂目录读出来 */
  const builtinOnly = all.find((s) => s.dirName === 'unstick');
  if (builtinOnly) {
    const r = mod.readSkill('卡住了别硬顶');
    ok(r.ok && r.text.length > 500, '出厂独有技能能被 readSkill 读到', r.ok ? 'len=' + r.text.length : r.error);
    ok(r.ok && /假设/.test(r.text), '读到的确实是那份正文');
  }
}

console.log('\n[静态] 别再退回二选一');
{
  const src = readFileSync(join(ROOT, 'src', 'skills.mjs'), 'utf8');
  ok(/function skillDirs\(/.test(src), 'skillDirs 存在（多目录）');
  ok(/for \(const dir of skillDirs\(\)\)/.test(src), 'listSkills 遍历多个目录');
  ok(/if \(seen\.has\(n\)\) continue;/.test(src), '同名去重（用户在前 → 用户赢）');
  ok(/hit\.dir \|\| skillsDir\(\)/.test(src), 'readSkill 用命中项自己的目录');
}

console.log('\n[发布] 出厂技能要能发出去');
{
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const files = (pkg.build && pkg.build.files) || [];
  ok(files.some((f) => String(f).startsWith('skills/')), 'package.json 的 build.files 含 skills/**', files.join(','));
}

console.log('\n[实物] 新技能在仓库里');
{
  ok(existsSync(join(ROOT, 'skills', 'unstick', 'SKILL.md')), 'skills/unstick/SKILL.md 在');
  ok(existsSync(join(ROOT, 'skills', 'jury', 'SKILL.md')), 'skills/jury/SKILL.md 在');
  const u = readFileSync(join(ROOT, 'skills', 'unstick', 'SKILL.md'), 'utf8');
  ok(/^---\nname: /m.test(u) && /description:/.test(u), 'unstick 有 frontmatter（name/description）');
  ok(/假设/.test(u) && /最便宜|十秒钟|十秒/.test(u), 'unstick 讲的是「找共同假设 + 最便宜探针」');
  const j = readFileSync(join(ROOT, 'skills', 'jury', 'SKILL.md'), 'utf8');
  ok(/独立/.test(j) && /异口同声/.test(j), 'jury 讲的是「独立评审 + 只看异口同声」');
  ok(/四轮/.test(j), 'jury 有轮数上限');
}

try { rmSync(tmp, { recursive: true, force: true }); } catch {}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

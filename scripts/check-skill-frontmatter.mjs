#!/usr/bin/env node
/**
 * 门禁：技能 frontmatter 的解析，尤其是 YAML 折叠块写法。
 *
 * 【为什么要有这个】
 * 2026-11-27 想把 CLI-Anything（HKUDS，6.6 万 star）生成的 SKILL.md 直接拿来用，
 * 结果发现小鱼的解析器把 YAML 折叠块读成了**字面量 `>-`**：
 *
 *     ---
 *     name: >-
 *       cli-anything-gimp
 *     description: >-
 *       Command-line interface for Gimp ...
 *     ---
 *
 *   老解析器 → meta.name === '">-"'、meta.description === '">-"'。
 *
 * 后果不是「少读一个字段」，是**这个技能在索引里叫 `>-`、描述也是 `>-`** ——
 * 她看到的是一行没有意义的乱码，等于这个技能根本没装上。
 * 而且 checkSkills 也不会报错（name 和 description 都「有值」，只是值错了），
 * 属于「指针说假话」的第 N 次复发：索引里写着有这个技能，实际调不到。
 *
 * 【判据钉在哪】
 * 不钉函数名、不钉正则。钉**行为**：把各种真实写法喂进去，看解析出来的值对不对。
 * 并且必须有一条「老写法一个字都不能变」——改解析器最容易顺手弄坏老技能。
 *
 * 用法：node scripts/check-skill-frontmatter.mjs
 */
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

let pass = 0;
let fail = 0;
const t = {
  ok(cond, name, extra = '') {
    if (cond) { pass += 1; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
    else { fail += 1; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
  },
};

const TMP = mkdtempSync(join(tmpdir(), 'xy-skillfm-'));
process.env.MINI_AGENT_DATA = TMP;
const SKILLS = join(TMP, 'skills');
mkdirSync(SKILLS, { recursive: true });

/** 在隔离目录里装一份技能，返回 listSkills 看到的那条 */
function install(dirName, content) {
  const d = join(SKILLS, dirName);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'SKILL.md'), content, 'utf8');
  return d;
}

const sk = await import(pathToFileURL('D:/小鱼Agent/src/skills.mjs').href + '?t=' + Date.now());

const BODY = '\n\n# 正文标题\n\n第一步做这个，第二步做那个。\n';

console.log('\n── ① YAML 折叠块（CLI-Anything 的写法）──');
{
  install('folded-dash', [
    '---',
    'name: >-',
    '  cli-anything-gimp',
    'description: >-',
    '  Command-line interface for Gimp - A stateful command-line interface',
    '  for image editing, built on Pillow.',
    '---',
    BODY,
  ].join('\n'));
  const list = sk.listSkills({ force: true });
  const hit = list.find((s) => s.name === 'cli-anything-gimp');
  t.ok(!!hit, '① ★折叠块 `>-` 的 name 必须解析成真名', hit ? '' : '实际索引里是: ' + list.map((s) => JSON.stringify(s.name)).join(','));
  t.ok(!list.some((s) => s.name === '>-'), '① 不许出现名字叫 `>-` 的技能');
  t.ok(hit && /Command-line interface for Gimp/.test(String(hit.description || '')),
    '① 折叠块的 description 也要解析对',
    hit ? String(hit.description).slice(0, 40) : '');
  t.ok(hit && /for image editing/.test(String(hit.description || '')),
    '① 多行 description 必须接成一句（不是只取第一行）');
}

console.log('\n── ② `|` 字面块（保留换行）──');
{
  install('literal-block', [
    '---',
    'name: 字面块测试',
    'description: |',
    '  第一行描述',
    '  第二行描述',
    '---',
    BODY,
  ].join('\n'));
  const list = sk.listSkills({ force: true });
  const hit = list.find((s) => s.name === '字面块测试');
  t.ok(!!hit, '② `|` 块的 name 能解析');
  t.ok(hit && String(hit.description).includes('\n'), '② `|` 块保留换行（这是它跟 `>` 的区别）');
}

console.log('\n── ③ 老写法一个字都不能变 ──');
{
  /* 完全照抄现有 skills/ 里的真实形态（含长中文描述、单引号包裹） */
  install('old-plain', [
    '---',
    'name: 开工前先对齐',
    'description: 接到活先确认三件事：要解决的是哪个问题、怎么算做完、有没有更简单的路。别一上来就闷头写。',
    'when: 主人给了一个任务但没说清',
    '---',
    BODY,
  ].join('\n'));
  install('old-quoted', [
    '---',
    'name: "带引号的技能"',
    'description: \'单引号也行\'',
    '---',
    BODY,
  ].join('\n'));
  const list = sk.listSkills({ force: true });
  const a = list.find((s) => s.name === '开工前先对齐');
  t.ok(!!a, '③ 老的单行写法照常解析');
  t.ok(a && String(a.description).startsWith('接到活先确认三件事'), '③ 描述没被改动或截断');
  t.ok(a && String(a.description).length > 40, '③ 长中文描述完整保留');
  const q = list.find((s) => s.name === '带引号的技能');
  t.ok(!!q, '③ 引号包裹的老写法照常去掉引号');
  t.ok(q && String(q.description) === '单引号也行', '③ 单引号也处理对');
}

console.log('\n── ④ 没有 frontmatter / 畸形，不许炸 ──');
{
  install('no-fm', '# 光有正文\n\n没有 frontmatter。\n');
  install('empty-fm', '---\n---\n\n正文。\n');
  install('only-name', '---\nname: 只有名字\n---\n\n正文。\n');
  let threw = null;
  try { sk.listSkills({ force: true }); } catch (e) { threw = e; }
  t.ok(!threw, '④ 畸形 frontmatter 不许抛异常', threw ? String(threw.message) : '');
  const probs = sk.checkSkills();
  /* 缺 description 的必须被 checkSkills 指出来，别装看不见 */
  t.ok(probs.some((p) => /only-name/.test(p)),
    '④ 缺 description 的技能必须被 checkSkills 报出来',
    probs.filter((p) => /only-name/.test(p)).join(' / '));
}

console.log('\n── ⑤ 真的能用 use_skill 读到正文 ──');
{
  /**
   * 【这两条假红修过两次，都记下来】
   *
   * ① 原来写 `r.text.length > 1000` —— 可第 ① 组的测试数据 BODY 只有几十字。
   *    断言钉了一个跟测试数据无关的数字 = 假红（MEMORY 第 18 条同款：
   *    判据要钉危害本身）。改成拿**磁盘上的原文**去比，这才叫"完整读出来"。
   * ② `const d = ...` 在 `existsSync(join(d,...))` 之后才声明 → TDZ 报错。
   * ③ 最坑的一条：**目录名 ≠ 技能名**。第 ① 组把技能装进 `folded-dash/`，
   *    但它的 frontmatter 里 `name: cli-anything-gimp`。我原先按
   *    `join(SKILLS,'cli-anything-gimp','SKILL.md')` 去找文件 → ENOENT，
   *    还差点误判成"readSkill 把文件删了"。
   *    以后一律按 listSkills 给的 `dirName` 定位，不手猜目录名。
   */
  const list = sk.listSkills({ force: true });
  const hit = list.find((s) => s.name === 'cli-anything-gimp');
  t.ok(!!hit, '⑤ 找得到这条技能');
  const file = hit ? join(hit.dir || SKILLS, hit.dirName, 'SKILL.md') : '';
  const r = sk.readSkill('cli-anything-gimp');
  t.ok(r.ok === true, '⑤ 按名字能读到（ok=true）');
  t.ok(r.text && /# 正文标题/.test(r.text), '⑤ 读到的确实是正文不是 frontmatter');
  t.ok(r.text && r.text.includes('第一步做这个'), '⑤ 正文最后一句话也在（没被截断）');
  t.ok(!/>-/.test(r.text || ''), '⑤ 正文里不许混进 `>-` 这种解析残渣');
  t.ok(file && existsSync(file), '⑤ 文件本身还在（只读不改）', file ? '' : '定位不到');
  /* 最硬的一条：读出来的正文必须**就是**磁盘上那一段 */
  if (file && existsSync(file)) {
    const onDisk = (await import('node:fs')).readFileSync(file, 'utf8');
    const diskBody = onDisk.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
    t.ok(String(r.text || '').trim() === diskBody,
      '⑤ ★读出来的正文必须逐字等于磁盘上那一段',
      String(r.text || '').trim() === diskBody ? '' : '不一致');
  } else {
    t.ok(false, '⑤ ★读出来的正文必须逐字等于磁盘上那一段', '文件定位失败，没法比');
  }
}

console.log('\n── ⑥ 索引文本里不许出现解析残渣 ──');
{
  const idx = sk.skillIndexBlock();
  t.ok(!/：>-\s*$/m.test(idx), '⑥ 索引里不许有「name：>-」这种行');
  t.ok(/cli-anything-gimp/.test(idx), '⑥ 索引里必须有真名');
  t.ok(idx.length < 4000, '⑥ 索引不许撑爆 system', idx.length + ' 字');
}

try { rmSync(TMP, { recursive: true, force: true }); } catch { /* 见下 */ }
if (existsSync(TMP)) console.warn('[warn] 临时目录没删干净: ' + TMP);

console.log('\n' + '─'.repeat(36));
console.log(fail === 0
  ? `✔ 技能 frontmatter 解析：${pass}/${pass} 全过`
  : `✗ 技能 frontmatter 解析：${pass} 过 / ${fail} 挂`);
process.exitCode = fail === 0 ? 0 : 1;

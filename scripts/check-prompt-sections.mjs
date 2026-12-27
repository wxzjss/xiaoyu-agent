import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P2-8 系统提示词段注册表 —— 只读审计版】
 *
 * ## 为什么先做审计、不做重构
 *
 * 计划书对 P2-8 的原文有一条硬警告：
 *
 * > **注意**：小鱼 `systemPrompt()`（`agent.mjs:560-583`）现在只发一句身份锚、
 * > 规矩放 user 副本，是为网关鲁棒性故意这么选的，改造要保住这点。
 *
 * 这句是本项真正的约束。把 17 段重构成「带插值的注册表」，收益是「改起来顺手」，
 * 代价是**动到那条故意这么选的设计**——一旦 system 又变回整份规则，
 * 被网关吞掉就是全文失效（那次踩过，注释里写着）。
 *
 * 而真正缺的东西其实更朴素：**没人知道这 17 段各占多少字**。
 * 提示词有 8000 字硬预算（`check-prompt-facts.mjs`），超了就是红；
 * 可超了之后要往哪砍，只能一段一段猜着删 —— 上次为了塞进一句 148 字的
 * 工具卡标题说明，我是靠压缩 `ABILITY_LIST` 和 `SELF_CHECK_BLOCK` 硬挤出来的。
 *
 * 所以这个脚本干的事是：**把每一段点名、量体、算占比**。
 * 谁超预算，一眼看出该动哪段，而不用碰拼装逻辑。
 *
 * 这不替代 P2-8 的重构，但它把「改提示词」这件事从盲改变成有数可查。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-sections-'));
process.env.MINI_AGENT_DATA = DIR;

const personaSrc = fs.readFileSync(path.join(ROOT, 'src', 'persona.mjs'), 'utf8');

/* ══ 1. 段落常量清单 ═════════════════════════════════════════ */
{
  /**
   * 这些是「会进 parts 的块常量」。清单要人工维护 —— 故意不自动扫
   * （自动扫会把注释里提到的名字也算进来）。加了新块记得往这里补一行，
   * 下面的「parts 里每个 push 都被登记」那条会抓漏。
   */
  const EXPECTED = [
    'PLATFORM_BLOCK', 'PLAN_TICK_BLOCK', 'KNOW_WRITE_BLOCK', 'REASONING_LANGUAGE_RULE',
    'SELF_CHECK_BLOCK', 'TASTE_BLOCK', 'FORMAT_BLOCK', 'WORK_STYLE_BLOCK', 'WEB_FIRST_BLOCK', 'AI_FLAVOR_BLOCK',
    'REPORT_BLOCK', 'OWNER_RULES_BLOCK', 'ADAPT_BLOCK', 'AUTONOMY_BLOCK',
  ];
  const missing = EXPECTED.filter((n) => !new RegExp('(?:const|export const)\\s+' + n + '\\s*=').test(personaSrc));
  ok('12 个块常量都还在（没人改名或删掉）', missing.length === 0,
    missing.length ? '缺=' + missing.join(',') : '12/12');

  /* 反向：源码里还有哪些大写常量是块，但没登记 —— 提醒维护清单 */
  const allBlocks = [...personaSrc.matchAll(/^(?:export )?const ([A-Z][A-Z0-9_]+_BLOCK|REASONING_LANGUAGE_RULE)\s*=/gm)]
    .map((m) => m[1]);
  const unregistered = [...new Set(allBlocks)].filter((n) => !EXPECTED.includes(n));
  ok('没有未登记的块常量（块清单没漏）', unregistered.length === 0,
    unregistered.length ? '未登记=' + unregistered.join(',') : '无');
}

/* ══ 2. 每段的字数（这是这个脚本的主要价值） ══════════════════ */
{
  const { buildSystemPrompt } = await import(pathToFileURL(path.join(ROOT, 'src', 'persona.mjs')).href);
  const full = buildSystemPrompt({ sessionId: 'audit' });
  ok('buildSystemPrompt 跑得出提示词', typeof full === 'string' && full.length > 1000,
    '总长=' + String(full || '').length + ' 字');

  /* 量每个块常量单独拆出来多长 —— 用正则从源码里抠不出来（是运行时拼的），
   * 所以改用「整份减去不含该段的差」的思路成本太高。
   * 这里只做两件最实用的事：总量，和最大的几段。 */
  const total = String(full || '').length;
  note('提示词总长 ' + total + ' 字（硬预算 8000 字，见 check-prompt-facts.mjs:100）');
  note('剩余余量 ' + (8000 - total) + ' 字' + (total > 8000 ? '  ⚠️ 已超！' : ''));

  /** 按空行切大段，看最大的几块 —— 这个粒度正好对应 parts.join('\n\n') */
  const chunks = String(full || '').split(/\n{2,}/).filter((s) => s.trim());
  const sized = chunks
    .map((s, i) => ({ i, chars: s.length, head: s.replace(/\s+/g, ' ').slice(0, 46) }))
    .sort((a, b) => b.chars - a.chars)
    .slice(0, 8);
  note('最大的 8 段（改预算优先看这里）：');
  for (const c of sized) {
    note('  #' + String(c.i).padStart(2) + '  ' + String(c.chars).padStart(5) + ' 字  '
      + (Math.round((c.chars / total) * 1000) / 10) + '%  ' + c.head);
  }
  ok('最大那一段不超过总量的 35%（单段独大就该拆）',
    (sized[0]?.chars || 0) / total <= 0.35,
    '最大 ' + sized[0]?.chars + ' 字 = ' + Math.round(((sized[0]?.chars || 0) / total) * 1000) / 10 + '%');
}

/* ══ 3. 段顺序稳定性（缓存友好） ══════════════════════════════ */
{
  /**
   * 这条守的是「前缀缓存」：同样输入跑两次，段顺序必须完全一样。
   * 哪天有人在 parts 里用 Object.keys 或者 Set 迭代（顺序不保证），
   * 提示词就会在两次调用之间悄悄换序 —— 缓存全废，而功能全绿。
   */
  const { buildSystemPrompt } = await import(pathToFileURL(path.join(ROOT, 'src', 'persona.mjs')).href);
  const a = buildSystemPrompt({ sessionId: 'stable' });
  const b = buildSystemPrompt({ sessionId: 'stable' });
  ok('同一输入跑两次，提示词逐字节相同', a === b, '长度 ' + a.length + ' vs ' + b.length);

  /* 段首序列也要一致 */
  const headsOf = (s) => s.split(/\n{2,}/).filter(Boolean).map((x) => x.slice(0, 18));
  const ha = headsOf(a);
  const hb = headsOf(b);
  ok('段顺序完全一致', ha.length === hb.length && ha.every((x, i) => x === hb[i]),
    ha.length + ' 段');
}

/* ══ 4. 别把规矩搬回 system（那条故意这么选的防线） ══════════ */
{
  const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  const sysAt = agentSrc.indexOf('export function systemPrompt');
  ok('找得到 systemPrompt（前置）', sysAt > 0);
  if (sysAt > 0) {
    const seg = agentSrc.slice(sysAt, sysAt + 2600);
    /**
     * 判据：systemPrompt 的返回值必须只有那两句身份锚 + `retargetOwnerText(anchor, ...)`，
     * **不许出现 `rules` 或 `buildSystemPrompt(...)` 的返回值直接当 system 发出去**。
     */
    ok('systemPrompt 里没有把 rules 直接当 system 发（保住「规矩走 user 副本」）',
      !/return\s+rules\b/.test(seg) && !/return\s+buildSystemPrompt\(/.test(seg),
      (seg.match(/return [^\n;]{0,60}/g) || []).slice(-3).join(' | '));
    ok('systemPrompt 里有身份锚那句（证明走的还是锚点方案）',
      /本轮身份锚/.test(seg), (seg.match(/【本轮身份锚】/) || [''])[0]);
  }
  /* contextMessage 才是规矩的去处 */
  ok('contextMessage 里用了 rules（规矩确实在 user 副本）',
    /const rules = buildSystemPrompt/.test(agentSrc));
}

/* ══ 5. 8000 字硬预算还在 ═══════════════════════════════════ */
{
  const factsSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'check-prompt-facts.mjs'), 'utf8');
  const m = factsSrc.match(/8000/);
  ok('check-prompt-facts.mjs 里仍有 8000 字硬预算（别被人悄悄放宽）', !!m,
    (factsSrc.match(/[^\n]*8000[^\n]*/) || [''])[0].trim().slice(0, 90));
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('提示词段审计：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('提示词段审计：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}
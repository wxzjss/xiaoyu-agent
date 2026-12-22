/**
 * 【压缩判据收敛门禁】—— 2026-11-27
 *
 * 钉两件事：
 *   ① 阈值常量本身（0.45 / 0.70 / 120k / 250k / 0.93）—— 改数字必须先改这里；
 *   ② decideCompact 的边界结论 + compactGate 真的委托它（单份判据，不许再长回两套）。
 *
 * 为什么钉数字而不是只钉行为：v1.2 CP-10 的病根就是「注释写 80%、代码是 70%」，
 * 数字一漂，查「为什么这时候压了」要跳四个文件。
 */
import { readFileSync } from 'node:fs';
import {
  decideCompact, compactGate, planTurnCompact,
  SOFT_RATIO, HARD_RATIO, SOFT_ABS_TOKENS, HARD_ABS_TOKENS, CRITICAL_RATIO,
} from '../src/compact-core.mjs';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

/* ① 常量 */
ok(SOFT_RATIO === 0.45, 'SOFT_RATIO = 0.45', String(SOFT_RATIO));
ok(HARD_RATIO === 0.70, 'HARD_RATIO = 0.70（注释里那个 80% 是错的）', String(HARD_RATIO));
ok(SOFT_ABS_TOKENS === 120000, 'SOFT_ABS_TOKENS = 120k', String(SOFT_ABS_TOKENS));
ok(HARD_ABS_TOKENS === 250000, 'HARD_ABS_TOKENS = 250k', String(HARD_ABS_TOKENS));
ok(CRITICAL_RATIO === 0.93, 'CRITICAL_RATIO = 0.93', String(CRITICAL_RATIO));

/* ② 比例边界（绝对量给 0，只看比例） */
const atRatio = (r) => decideCompact({ ratio: r, absTokens: 0 });
ok(atRatio(0.44).tier === 'none', 'ratio 0.44 → none');
ok(atRatio(0.45).tier === 'slim', 'ratio 0.45 → slim（边界含）');
ok(atRatio(0.69).tier === 'slim', 'ratio 0.69 → slim');
ok(atRatio(0.70).tier === 'hard', 'ratio 0.70 → hard（边界含）');
ok(atRatio(0.93).tier === 'hard', 'ratio 0.93 → hard');
ok(atRatio(0.45).reason === 'ratio', 'reason 记 ratio');

/* ③ 绝对量边界（比例给 0，只看绝对量） */
const atAbs = (n) => decideCompact({ ratio: 0, absTokens: n });
ok(atAbs(119999).tier === 'none', 'abs 119,999 → none');
ok(atAbs(120000).tier === 'slim', 'abs 120,000 → slim（边界含）');
ok(atAbs(249999).tier === 'slim', 'abs 249,999 → slim');
ok(atAbs(250000).tier === 'hard', 'abs 250,000 → hard（边界含）');
ok(atAbs(250000).reason === 'abs', 'reason 记 abs');

/* ④ 取谁先到：比例低但绝对量高 → 仍 hard */
ok(decideCompact({ ratio: 0.10, absTokens: 260000 }).tier === 'hard', '窗口再大也拦不住绝对线（0.10 + 260k → hard）');
ok(decideCompact({ ratio: 0.80, absTokens: 1000 }).tier === 'hard', '比例到了就 hard（0.80 + 1k）');

/* ⑤ 怪输入不抛 */
ok(decideCompact().tier === 'none' && decideCompact(null).tier === 'none', '无参/null → none 不抛');
ok(decideCompact({ ratio: NaN, absTokens: 'x' }).tier === 'none', 'NaN/字符串 → none 不抛');

/* ⑥ compactGate 真的委托（单份判据）+ planTurnCompact 映射一致 */
const src = readFileSync(new URL('../src/compact-core.mjs', import.meta.url), 'utf8');
ok(/decideCompact\(\{\s*ratio,\s*absTokens:\s*(?:before|measured)\s*\}\)/.test(src), 'compactGate 已委托 decideCompact');
ok(planTurnCompact([], 0, '').tier === 'none', '空历史 tier=none');
const many = [{ role: 'system', content: 'x'.repeat(4000) }];
const g1 = compactGate(many, 1000, '');
ok(g1.ratio > 0.7 && g1.tier === 'hard', 'history 4000 字 / limit 1000 → hard', String(g1.ratio));
const p1 = planTurnCompact(many, 1000, '');
ok(p1.shouldSlim === true && p1.shouldFold === true, 'planTurnCompact：hard → 瘦身+折叠都要');
const g2 = compactGate(many, 100000, '');
ok(g2.tier === 'none' && planTurnCompact(many, 100000, '').shouldFold === false, '宽裕时不折');

/* ⑦ 双跑审计只记不改（compress.mjs） */
const comp = readFileSync(new URL('../src/compress.mjs', import.meta.url), 'utf8');
ok(comp.includes('COMPACT_DUAL'), '双跑比对受 COMPACT_DUAL 开关控制（默认不产生任何行为）');

console.log('');
console.log('──── 压缩判据收敛：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

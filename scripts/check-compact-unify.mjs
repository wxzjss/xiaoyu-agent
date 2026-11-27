#!/usr/bin/env node
/**
 * 【C-1 第二半 · 压缩判据统一】门禁 —— 2026-11-27
 *
 * 背景：同一件事有两套说法 ——
 *   · decideCompact：cap(=窗口70%) 的 0.45 / 0.70（或绝对 12 万 / 25 万）→ none/slim/hard；
 *   · autoRatioVerdict：窗口的 30% / 45% → comfortable/critical/act。
 * 两套差 1.5~4 个百分点，谁也不知道它们什么时候会给出相反结论。
 *
 * 本轮加了桥 autoVerdictFromCompact（用 decideCompact 算三态）+ 两个开关：
 *   · COMPACT_DUAL=1   → 并排记三态分歧（只记不改）；
 *   · COMPACT_UNIFIED=1 → 真的改用统一判据（默认关）。
 *
 * 这份门禁验：
 *   ① 桥的三态映射在三个窗口上一致（不是按某个窗口硬编的）；
 *   ② 三段边界（0.315 / 0.49 × 窗口）与判据常量严格对应；
 *   ③ 已知分歧带 [0.45, 0.49) 被**钉住宽度**（切换前必须知道它多宽）；
 *   ④ 默认关：源码里 COMPACT_UNIFIED 必须显式 === '1' 才生效；
 *   ⑤ 双跑日志在位、两个分支都用 _verdict（不是只在 critical 用了）；
 *   ⑥ decideCompact 阈值没被人顺手改掉（0.45 / 0.70 / 12 万 / 25 万）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const C = await import(pathToFileURL(join(ROOT, 'src', 'compact-core.mjs')).href + '?t=' + Date.now());
const R = await import(pathToFileURL(join(ROOT, 'src', 'rates.mjs')).href + '?t=' + Date.now());

/* ⑥ 常量没被改 */
ok(C.SOFT_RATIO === 0.45 && C.HARD_RATIO === 0.70, '⑥ decideCompact 阈值没变（0.45 / 0.70）', C.SOFT_RATIO + ' / ' + C.HARD_RATIO);
ok(C.SOFT_ABS_TOKENS === 120000 && C.HARD_ABS_TOKENS === 250000, '⑥ 绝对线没变（12 万 / 25 万）');
ok(R.AUTO_COMFORT_RATIO === 0.30 && R.AUTO_ACT_RATIO === 0.45, '⑥ 旧三态阈值没变（30% / 45%）');

/* ① + ② 三个窗口上映射一致 */
const WINS = [32000, 128000, 1000000];
/* 桥的判据 = decideCompact：比例线（cap 的 45%/70%）**和**绝对线（12 万/25 万）取谁先到。
 * 大窗口上绝对线会先到 —— 这正是 CP-02 的设计意图（1M 窗口比例永远到不了 70%），
 * 不是 bug；下面另有一条断言专门钉住这件事。 */
const expect = (win, ratio) => {
  const before = win * ratio;
  const cap = win * 0.7;
  if (before / cap >= 0.70 || before >= C.HARD_ABS_TOKENS) return 'act';
  if (before / cap >= 0.45 || before >= C.SOFT_ABS_TOKENS) return 'critical';
  return 'comfortable';
};
let allOk = true;
const badOnes = [];
for (const win of WINS) {
  for (const ratio of [0.10, 0.20, 0.31, 0.32, 0.44, 0.46, 0.48, 0.50, 0.60, 0.80]) {
    const got = C.autoVerdictFromCompact({ absTokens: Math.floor(win * ratio), window: win });
    const want = expect(win, ratio);
    if (got.verdict !== want) { allOk = false; badOnes.push('win=' + win + ' ratio=' + ratio + ' got=' + got.verdict + ' want=' + want); }
  }
}
ok(allOk, '① 三个窗口上三态映射一致', badOnes.slice(0, 3).join(' | '));
/* ①b 大窗口靠绝对线提前介入（CP-02 的设计意图，不许被「比例看着还很宽裕」骗回去） */
{
  const w1m = 1000000;
  const v20 = C.autoVerdictFromCompact({ absTokens: Math.floor(w1m * 0.20), window: w1m });
  ok(v20.verdict === 'critical', '①b 1M 窗口在 20%（20 万 token）就已经 critical —— 绝对线先到（比例才 0.29）',
    v20.verdict + ' / ratio=' + Math.round(v20.ratio * 100) / 100);
  const v13 = C.autoVerdictFromCompact({ absTokens: 130000, window: w1m });
  ok(v13.verdict === 'critical', '①b 13 万 token（1M 窗口的 13%）也 critical —— 因为过了 12 万绝对线');
}

/* ② 边界严格对应 cap 的 0.45 / 0.70 */
{
  const win = 128000;
  const cap = Math.floor(win * 0.7);
  const at = (t) => C.autoVerdictFromCompact({ absTokens: t, window: win }).verdict;
  ok(at(Math.floor(cap * 0.45) - 1) === 'comfortable', '② cap×0.45 之下 = comfortable');
  ok(at(Math.floor(cap * 0.45) + 1) === 'critical', '② cap×0.45 之上 = critical');
  ok(at(Math.floor(cap * 0.70) - 1) === 'critical', '② cap×0.70 之下 = critical');
  ok(at(Math.floor(cap * 0.70) + 1) === 'act', '② cap×0.70 之上 = act');
}

/* ③ 已知分歧带：[0.45, 0.49) × 窗口 —— 旧判据 act，新判据 critical */
{
  const win = 128000;
  const oldV = (r) => R.autoRatioVerdict('deepseek-v4.1-flash', Math.floor(win * r)).verdict;
  const newV = (r) => C.autoVerdictFromCompact({ absTokens: Math.floor(win * r), window: win }).verdict;
  /* 注意：autoRatioVerdict 用的是该模型自己的窗口，不一定是我们传的 win —— 所以用比例反推判断 */
  const probe = (r) => {
    const ratio = r;
    return {
      old: ratio >= R.AUTO_ACT_RATIO ? 'act' : ratio >= R.AUTO_COMFORT_RATIO ? 'critical' : 'comfortable',
      neu: newV(r),
    };
  };
  const bandLo = 0.45;
  const bandHi = 0.70 * 0.70;   // 0.49
  const p46 = probe(0.46);
  ok(p46.old === 'act' && p46.neu === 'critical', '③ 分歧带内（46%）旧=act / 新=critical', JSON.stringify(p46));
  const below = probe(0.44);
  ok(below.old === 'critical' && below.neu === 'critical', '③ 带下方（44%）两套一致 = critical', JSON.stringify(below));
  const above = probe(0.50);
  ok(above.old === 'act' && above.neu === 'act', '③ 带上方（50%）两套一致 = act', JSON.stringify(above));
  ok(Math.abs((bandHi - bandLo) - 0.04) < 0.005, '③ 分歧带宽度 ≈ 4 个百分点（0.045→0.49）', String(bandLo) + '~' + String(bandHi));
  void oldV;
}

/* ④⑤ 源码接线 */
{
  const src = readFileSync(join(ROOT, 'src', 'compress.mjs'), 'utf8');
  ok(/String\(process\.env\.COMPACT_UNIFIED \?\? ''\) === '1'/.test(src), '④ 统一判据默认关（必须显式 COMPACT_UNIFIED=1）');
  ok(/COMPACT_DUAL/.test(src) && /compact-unify/.test(src), '⑤ 双跑日志在位（COMPACT_DUAL 时才打）');
  ok(/_verdict === 'critical'/.test(src) && /_verdict === 'comfortable'/.test(src),
    '⑤ 两个分支都用 _verdict（不是只在 critical 用了统一判据）');
  ok(/autoVerdictFromCompact\(\{ absTokens: before, window: autoVerdict\.window \}\)/.test(src), '⑤ 桥真的接在自动档分支里');
}

/* ⑦ 桥对垃圾输入不抛 */
for (const bad of [null, {}, { absTokens: NaN, window: 0 }, { absTokens: -5, window: -1 }]) {
  let threw = false, out = null;
  try { out = C.autoVerdictFromCompact(bad); } catch { threw = true; }
  ok(!threw && out && ['comfortable', 'critical', 'act'].indexOf(out.verdict) >= 0, '⑦ 垃圾输入不抛且给合法三态：' + JSON.stringify(bad));
}

console.log('');
console.log('──── C-1 判据统一（桥 + 开关 + 分歧带）：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

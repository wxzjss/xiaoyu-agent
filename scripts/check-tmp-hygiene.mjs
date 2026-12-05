import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 临时目录卫生守卫（2026-11-18）
 *
 * 【为什么要有这条】
 *
 * 查「全量检查一轮比一轮慢」时翻出来：`%TEMP%` 里堆了 **536 个**目录
 * （`xy-*` 80 个、`plan-id-*` 67 个、`resume-lock-*` **456 个**）。
 * 全是检查脚本 `mkdtempSync` 建的、跑完没删。
 *
 * 后果不只是占空间：目录越堆越多 → 下一次 mkdtemp/遍历/杀进程都变慢 →
 * **慢会被误读成"某项检查挂了"**（那一轮 4 个"环境干扰"的红里就有这个因素）。
 * 清完之后冒烟从 120 秒回到 98 秒。
 *
 * 治法是 `scripts/_tmp.mjs` 的 `makeTempDir()`：建了就登记，进程退出时统一删。
 *
 * 这条守卫只做一件事：**不许再有人直接调 mkdtempSync**。
 * 静态扫比"跑一遍看有没有残留"可靠 —— 后者要真跑十几分钟，而且
 * 被 taskkill 强杀那次钩子本来也跑不到。
 *
 * 例外：`_tmp.mjs` 自己（它就是干这个的）。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = HERE;

let pass = 0;
let fail = 0;
const bad = [];
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (extra ? ' —— ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

console.log('一、不许「建了不删」（要么走 makeTempDir，要么自己 rmSync）');
{
  /**
   * 【判据放宽过一次】
   *
   * 第一版写成「出现 mkdtempSync 就算红」，结果扫出 29 个 —— 但那里面大多数
   * 自己写了 rmSync/rmdirSync，本来就收干净。红的是**判据**，不是代码。
   *
   * 真正要抓的是「建了、但文件里根本没有删的动作」：
   *   · 有 makeTempDir        → 好（_tmp.mjs 统一收）
   *   · 有 rmSync/rmdirSync   → 也好（自己收）
   *   · 两个都没有            → 红（这就是那 7 个 + 536 个残留目录的来源）
   */
  const offenders = [];
  const bySweepOnly = [];
  /* 清扫器认哪些前缀 —— 这是「漏了会不会有人收」的判据来源 */
  let SWEEP_PREFIXES = [];
  try {
    const m = await import('file://' + path.join(SCRIPTS, '_sweep-tmp.mjs').replace(/\\/g, '/'));
    SWEEP_PREFIXES = m.tmpPrefixes();
  } catch {}
  /* 本文件的 ok 是 (cond, name, extra)，跟别的门禁相反 —— 别传反 */
  ok(SWEEP_PREFIXES.length >= 40,
    '清扫器能报出它认的前缀列表（不然「系统兜底」这条判不了）',
    '只拿到 ' + SWEEP_PREFIXES.length + ' 个');
  const files = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith('.mjs') && f !== '_tmp.mjs'
    /* 【2026-12-05 加】_sweep-tmp.mjs 是**清扫器本身**，它的「mkdtemp」只出现在
     * 用来识别 mkdtemp 的正则字面量里（`/mkdtemp(?:Sync)?\s*\(.../`），
     * 它一个临时目录都不建。判成「建了不删」是门禁在误判自己。
     * 这条豁免写死在这里，不是靠 `keep-tmp:` 注释 —— 因为它确实不建目录，
     * 不属于「设计上就该留」。 */
    && f !== '_sweep-tmp.mjs');
  for (const f of files) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    if (!/mkdtempSync\s*\(/.test(src)) continue;
    const usesHelper = /makeTempDir\s*\(/.test(src);
    /**
     * 【2026-12-05 重写·判据要盯「漏了有没有人收」，不是「文件里有没有那个词」】
     *
     * 旧判据只看文本有没有 `rmSync` 这个词 → 82 个门禁里 79 个被判「好」。
     * 可那 79 个都是**行尾 rmSync**：中途抛 / 断言挂 / 超时被 taskkill / Ctrl-C
     * 就跑不到那一行。门禁恰恰最常半路挂 —— 于是 C 盘 1.7GB + D 盘 501MB。
     *
     * 现在判「有没有兜底」，三条任一条成立即可：
     *   ① 走 makeTempDir（_tmp.mjs 统一挂 exit/SIGINT/SIGTERM）
     *   ② 自己挂了 exit 钩子
     *   ③ **它的前缀被 `_sweep-tmp.mjs` 认出来** —— 系统级兜底：
     *      这一轮挂了没人收，下一轮 `run-all-checks` 开跑时扫掉
     * ①② 是这个脚本自己的责任，③ 是系统责任。不想让 81 个文件各挂一遍钩子
     * （那正是 _tmp.mjs 注释里反对的「81 处重复代码」），所以 ③ 也算数。
     *
     * 但 ③ 有个前提必须验：**清扫器真的认得出这个前缀**。下面会 import 清扫器逐条核。
     */
    const hasExitHook = /process\.on\(\s*['"]exit['"]/.test(src)
      || /process\.once\(\s*['"]exit['"]/.test(src);
    const keepByDesign = /keep-tmp:/.test(src);
    /* 这个文件用到的 mkdtemp 前缀（剥注释后扫）
     *
     * 【2026-12-05 改·三次】
     * 第一版只认 `join(tmpdir(), 'x')`，`join(TMPROOT,'live-')` 这类提取不到 → 假红。
     * 第二版写成 `/mkdtemp(...\(([^;\n]*?)\))/`，可参数里本来就有 `()` ——
     * `join(tmpdir(), 'xy-bom-')` 会在 `tmpdir()` 的 `)` 处被截断 → 又假红。
     *
     * 索性不猜了：**直接问清扫器「这个前缀你认不认」**。
     * 候选串从 `mkdtemp(` 到本行行尾之间抠，任何「够长的字符串字面量」都算候选，
     * 只要**有一个**被清扫器认出来，就算这个文件有系统兜底。
     * 判据盯的是「漏了会不会有人收」，不是「能不能精确解析语法」。
     */
    const clean = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const pre = [];
    for (const line of clean.split('\n')) {
      if (!/mkdtemp(?:Sync)?\s*\(/.test(line)) continue;
      const lit = /(['"`])([^'"`$]{4,})\1/g;
      let x;
      while ((x = lit.exec(line))) pre.push(x[2]);
    }
    if (usesHelper || hasExitHook || keepByDesign) continue;
    const coveredBySweep = pre.length > 0 && pre.some((x) => SWEEP_PREFIXES.includes(x));
    if (!coveredBySweep) {
      const onlyInline = /rmSync\s*\(|rmdirSync\s*\(/.test(src);
      offenders.push(f + (onlyInline ? '（只有行尾 rmSync，且清扫器不认它的前缀）' : '（完全没删）'));
    } else {
      bySweepOnly.push(f);
    }
  }
  ok(offenders.length === 0,
    '没有「建了临时目录却没人收」的脚本',
    offenders.length ? offenders.join(', ') : '');
  console.log('    · 扫了 ' + files.length + ' 个脚本');
  console.log('    · 其中 ' + bySweepOnly.length + ' 个只靠系统兜底（行尾 rmSync + 清扫器认它的前缀）');
}

console.log('\n二、_tmp.mjs 本身是好的');
{
  const p = path.join(SCRIPTS, '_tmp.mjs');
  ok(fs.existsSync(p), '_tmp.mjs 在');
  const src = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  ok(/export function makeTempDir/.test(src), '导出 makeTempDir');
  ok(/export function cleanup/.test(src), '导出 cleanup');
  /* 钩子必须在 —— 不然「跑一半抛错」那种情况就漏了 */
  ok(/process\.on\('exit'/.test(src), '挂了进程退出钩子');
  ok(/SIGINT/.test(src) && /SIGTERM/.test(src), '挂了 Ctrl-C / taskkill 的信号钩子');
  /* 调试逃生门：真要看现场时不能删 */
  ok(/XY_KEEP_TMP/.test(src), '有 XY_KEEP_TMP 逃生门（想看现场时保留）');
}

console.log('\n三、改了的那 7 个脚本确实走新路子');
{
  const seven = [
    'check-no-spontaneous-dup.mjs', 'check-page-errors.mjs', 'check-plan-id.mjs',
    'check-presend-e2e.mjs', 'check-real-enhance.mjs', 'check-resume-lock.mjs',
    'check-slim-archive.mjs',
  ];
  for (const f of seven) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    ok(/from '\.\/_tmp\.mjs'/.test(src) && /makeTempDir\(/.test(src),
      f + ' 用 makeTempDir');
  }
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
process.exit(fail ? 1 : 0);

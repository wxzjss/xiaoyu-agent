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
  const files = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith('.mjs') && f !== '_tmp.mjs');
  for (const f of files) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    if (!/mkdtempSync\s*\(/.test(src)) continue;
    const usesHelper = /makeTempDir\s*\(/.test(src);
    const cleansItself = /rmSync\s*\(|rmdirSync\s*\(/.test(src);
    /* 【2026-11-20】产物目录豁免：publish.mjs 用 mkdtempSync 造的是
     * dist/release-* 发布包，本来就该留着，不是「临时目录漏删」。
     * 要豁免必须自己写一行 `keep-tmp:` 注释说明理由，不许偷偷加白名单。 */
    const keepByDesign = /keep-tmp:/.test(src);
    if (!usesHelper && !cleansItself && !keepByDesign) offenders.push(f);
  }
  ok(offenders.length === 0,
    '没有「建了临时目录却不删」的脚本',
    offenders.length ? offenders.join(', ') : '');
  console.log('    · 扫了 ' + files.length + ' 个脚本');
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

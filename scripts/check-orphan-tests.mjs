/**
 * 门禁：测试文件不许「藏在套件扫不到的地方」
 *
 * 【这条门禁在防什么·2026-11-30 真发现】
 *
 * `scripts/run-all-checks.mjs` 收集规则是：
 *   `fs.readdirSync('scripts').filter(f => /^check-.*\.mjs$/.test(f))`
 * —— 只看 `scripts/` 一层、只认 `check-` 前缀。
 *
 * 于是 `src/read-track.test.mjs`（25 条断言：环形封顶、会话隔离、总字数封顶、
 * 先读后写升档…）**从来没被跑过**。没人跑 = 退化了也没人知道。
 * 发现问题那一刻我才去看，它还是全过的 —— 这次是运气，不是纪律。
 *
 * 【这条门禁的判据：不是「有没有 test 文件」，是「漏没漏在套件外」】
 *
 * 分两类，分开判：
 *   ① 有 `npm test` 的独立工程（package.json 里自己带 scripts.test）→ 合法。
 *      它们的归属是那个工程自己的 `npm test`，不该由主套件越俎代庖。
 *      （v1/ 就是这样：`node --test test/*.test.mjs`）
 *   ② 没有归属的游离测试 → 必须是「被某个 scripts/check-*.mjs 显式跑起来」的。
 *      光有文件不算数，得有壳。
 *
 * 【为什么判据要这么绕】
 *
 * 第 18 条规矩：断言要盯「真正的危害」，不是「我不习惯的变化」。
 * 危害不是「src/ 下有个 test 文件」（那完全正常），
 * 危害是「它存在，但没有任何一条路径会执行它」。
 * 所以不能只查文件存在性，要真去找「谁跑它」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('游离测试');

/* 扫的时候跳过这些 —— 不是源码，也不该管它们的测试 */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'backup', 'dump', 'logs', '_runlogs',
  '_tmp', '_tmp2', '_wt_head', 'runtime', 'undefined', '_apk', 'vendor',
  'sandbox', 'playground', 'memory', 'notes',
]);

const TEST_RE = /\.(test|spec)\.(mjs|cjs|js)$/;

function walk(dir, depth, out) {
  if (depth > 4) return;             // 再深就是第三方或产物了
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      walk(path.join(dir, e.name), depth + 1, out);
    } else if (TEST_RE.test(e.name)) {
      out.push(path.relative(ROOT, path.join(dir, e.name)).replace(/\\/g, '/'));
    }
  }
}

const found = [];
walk(ROOT, 0, found);

/* ① 找「这个测试自己属于哪个独立工程」：往上找 package.json 带 scripts.test
 *
 * 【不能只看「有没有 scripts.test」—— 2026-11-30 第一版就这么误判了】
 * 根目录 package.json 的 test 是 `node scripts/check-smoke.mjs`，
 * 它**一条 test 文件都不跑**。可第一版只查「有没有 test 命令」，
 * 于是 src/read-track.test.mjs 一路往上找到根 package.json 就被判成「有归属」，
 * 整条门禁当场变成恒绿的空转（输出里「独立工程 3 个 · 有壳 0 个」就是这个 bug 的指纹）。
 *
 * 改成两条都要满足：
 *   · **必须是子目录的工程**（根 package.json = 主工程本身，不算「独立工程」）；
 *   · test 命令**真的会 glob 到这类文件**（含 `test/` 或 `*.test` 或该文件名）。
 */
function owningProject(rel) {
  const testBase = path.basename(rel);
  let d = path.dirname(rel);
  for (let i = 0; i < 4; i++) {
    if (d === '.' || d === '' || d === ROOT) return null;   // 到根了还没找到子工程
    const pj = path.join(ROOT, d, 'package.json');
    if (fs.existsSync(pj)) {
      try {
        const j = JSON.parse(fs.readFileSync(pj, 'utf8'));
        const cmd = j?.scripts?.test || j?.scripts?.check || '';
        if (!cmd) return null;                                 // 有 package.json 但不带 test
        // test 命令必须真能跑到这个文件，否则「有 test 命令」只是空话
        const covers = cmd.includes('test/') || cmd.includes('*.test')
          || cmd.includes('*.spec') || cmd.includes(testBase);
        return covers ? { dir: d, cmd } : null;
      } catch { return null; }
    }
    d = path.dirname(d);
  }
  return null;
}

/* ② 找「谁跑它」：scripts/ 下所有 check-*.mjs 的全文里有没有提到这个文件名
 *
 * 【2026-11-30 第二次踩第 17 条规矩，记下来】
 * 第一版判据是 `s.text.includes(base)`。注入验证时我把壳
 * `check-read-track.mjs` 删了，门禁**照样全绿** —— 因为
 * **门禁自己的源码里就写着 "read-track.test.mjs"**（注释里、断言里都有），
 * 于是它把自己当成了壳。
 *
 * 第 17 条的原文：「任何『内容里出现某个标记』的判据，都要假设内容
 * 可能是解释这个标记的代码。」这次正中靶心。
 *
 * 现在三层收紧：
 *   · 排除门禁自己（selfFile）；
 *   · **先剥注释**再找（注释里提到不算数）；
 *   · 要求是**被当字符串字面量执行的**（引号包着），不是随口一提。
 */
function stripComments(src) {
  // 够用了：块注释 + 行注释。不追求完备解析，只求「注释里提到」不算数。
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ')
    .replace(/([^:'"\\])\/\/[^\n]*/g, '$1 ');
}
const selfFile = 'check-orphan-tests.mjs';

/** 这个壳是不是真的把 target 当脚本执行了 */
function shellsTarget(text, targetBase) {
  const body = stripComments(text);
  // 必须是被引号包起来的字面量（'x.test.mjs' / "x.test.mjs" / `...x.test.mjs...`）
  const quoted = new RegExp('[\'"`][^\'"`]*' + targetBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^\'"`]*[\'"`]');
  if (!quoted.test(body)) return false;
  // 并且要有「执行」的痕迹，光 import 常量不算
  return /\bspawn\w*\s*\(|\bexec\w*\s*\(|import\s*\(|spawnSync/.test(body);
}

const shellDir = path.join(ROOT, 'scripts');
let shellTexts = [];
try {
  shellTexts = fs.readdirSync(shellDir)
    .filter((f) => /^check-.*\.mjs$/.test(f) && f !== selfFile)   // 自己不算壳
    .map((f) => {
      try { return { file: f, text: fs.readFileSync(path.join(shellDir, f), 'utf8') }; }
      catch { return { file: f, text: '' }; }
    });
} catch { shellTexts = []; }

const unowned = [];
for (const rel of found) {
  const proj = owningProject(rel);
  if (proj) continue;                 // ① 独立工程自己会跑 → 合法

  const base = path.basename(rel);
  const runner = shellTexts.find((s) => shellsTarget(s.text, base));
  if (runner) continue;               // ② 有壳真在执行它 → 合法

  unowned.push(rel);
}

t.ok('扫得到测试文件（扫描本身没坏）', found.length > 0,
  found.length ? '共 ' + found.length + ' 个' : '一个都没扫到，多半是 SKIP_DIRS 或 walk 写坏了');

t.ok(
  '没有「存在但没人跑」的游离测试',
  unowned.length === 0,
  unowned.length
    ? '这些测试没有任何执行路径：' + unowned.join(', ')
      + '\n    两条合法出路：① 在该目录的 package.json 里加 scripts.test；'
      + '② 新建 scripts/check-xxx.mjs 壳去跑它（见 check-read-track.mjs）'
    : '共 ' + found.length + ' 个测试都有归属',
);

/* 反向自检：确认「有归属」这条路真的走通了，不是因为有归属判据永远返回真 */
const withProject = found.filter((r) => owningProject(r)).length;
const withShell = found.filter((r) => {
  if (owningProject(r)) return false;
  const base = path.basename(r);
  return shellTexts.some((s) => shellsTarget(s.text, base));
}).length;

t.ok(
  '判据不是恒真（能数出确实有归属的测试）',
  found.length === 0 || (withProject + withShell) > 0,
  '独立工程 ' + withProject + ' 个 · 有壳 ' + withShell + ' 个 · 游离 ' + unowned.length + ' 个',
);

/* 钉住这次的教训本身：read-track 必须还在，且必须有壳真在跑 */
const rtShell = shellTexts.find((s) => shellsTarget(s.text, 'read-track.test.mjs'));
t.ok(
  'src/read-track.test.mjs 确实被壳跑着（这次的教训不许回退）',
  Boolean(rtShell),
  rtShell ? '壳是 ' + rtShell.file : '没有任何 check-*.mjs 在执行它',
);

t.done();
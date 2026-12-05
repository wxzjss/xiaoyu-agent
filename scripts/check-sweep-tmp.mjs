#!/usr/bin/env node
/**
 * check-sweep-tmp.mjs —— 临时目录清扫器必须「自己知道该扫什么」
 *
 * ══ 为什么要有它（2026-12-05）══
 *
 * 全量回归跑着，我看顺手量了一下临时区，结果：
 *   · C:\...\Temp 里 328 个 xy* 目录 / **1.7GB**（11-22 改到 D 盘之前的遗留）
 *   · D:\临时 里 124 个 xy* 目录 / 501.7MB
 *   · 合计 452 个目录 / 2.2GB，从 11-25 一直漏到今天
 *
 * 清扫器（_sweep-tmp.mjs）明明有，`run-all-checks` 也明明调了它，为什么一个都没收？
 * 三层都是自己找的：
 *
 *   ① **白名单是手写的**（20 个前缀），源码里实际有 84 个。
 *      漏得最多的两个正好是最大的：xy-maintsch-（83 个）、xy-sessmodel-（71 个）。
 *      —— 新增一个门禁就多一个前缀，没人记得回来加。这是 MEMORY 第 16c 条：
 *      **读结构，不读名单**。
 *
 *   ② **只扫 os.tmpdir() 一个根**。11-22 之后临时文件搬到 `D:\临时`，
 *      而搬之前留在 C 盘的一个都没人管。清扫器只管新家，旧家的垃圾永远在。
 *
 *   ③ **`'D:\临时'` 会被当相对路径**。`D:` 在 Windows 上既可以是「D 盘根」也可以
 *      是「D 盘的当前目录」，`fs.statSync('D:\\临时')` 在 cwd=D:\小鱼Agent 时
 *      报 `ENOENT: 'D:\小鱼Agent\临时'`。而那个 catch 一个字都不打 ——
 *      **「扫不到」和「没东西可扫」长得一样**（MEMORY 第 5 条）。
 *
 * 还有第四层，更根：**82 个门禁用 mkdtemp，0 个走 makeTempDir**。
 * `check-tmp-hygiene` 之所以全绿，是因为它只问「文件里有没有 `rmSync` 这个词」，
 * 有就算「自己会收」。可 79 个都是**只在最后一行删**：
 * 中途抛错 / 断言挂掉 / 被 taskkill / 被 SIGINT 掐 → 那一行永远跑不到。
 * 门禁恰恰是最常半路挂的东西 —— 所以它漏得比谁都多。
 *
 * 验什么：
 *   ① ★★★ 前缀必须从源码推导（不许再手写白名单当唯一来源）
 *   ② ★★ 推导要剥注释（否则我自己注释里的 `'xxx-'` 示例会变成真前缀）
 *   ③ ★★ 两个根都要扫（系统 tmp + D:\临时），且中文路径用 resolve 钉成绝对
 *   ④ ★★★ 真造一个孤儿目录 → 真能收掉（不是只认名单）
 *   ⑤ ★★ 十分钟内动过的不许收（保护正在跑的）
 *   ⑥ ★★★ 源码里每个 mkdtemp 前缀都能被清扫器认出来（不留漏网的）
 *   ⑦ 反向：不许把别人的目录当自己的收（'xxx-' / 'xy-foo-' 这类示例不许进名单）
 *
 * 用法：node scripts/check-sweep-tmp.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SWEEP = path.join(HERE, '_sweep-tmp.mjs');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

const made = [];
function mkTemp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  return d;
}

/**
 * 【2026-12-05 加·模块只 import 一次，而且 import 失败也要往下跑完】
 *
 * 踩过：把 `await import(...)` 写在 ③ 里面，某个注入让 `rootsToScan` 没了，
 * 那一节直接抛 TypeError —— 于是 ④⑤⑥⑦ 一节都没跑，最后只报「1 项没过」。
 * **门禁自己中途死掉，跟「全绿」在退出码上一样难看（都是 ≠0），但信息量完全不同**：
 * 后面四节的结论一个字都没得出，却被算进「只挂了 1 项」。
 * 现在顶部 import 一次，失败就立刻记红，然后各节照跑（用空对象兜住）。
 */
let M = null;
let importErr = '';
try {
  M = await import('file://' + SWEEP.replace(/\\/g, '/'));
} catch (e) {
  importErr = (e && e.message) || String(e);
}
const api = () => {
  if (M) return M;
  /**
   * 模块起不来时**不抛**，返回一个空壳。
   *
   * 抛异常会让那一节后面的断言连同再后面几节一起停跑 —— 结果只报「1 项没过」，
   * 而实际上四节的结论一个字都没得出。空壳让每条断言自己变红：
   *   前缀列表空 → 「源码里的前缀一个都没漏」自然红；
   *   根列表空   → 「系统 tmp 在根列表里」自然红。
   * 红得具体，而且红的条数对得上破的东西。
   */
  return {
    tmpPrefixes: () => [],
    rootsToScan: () => [],
    sweepTmpDirs: () => ({ scanned: 0, removed: 0, kept: 0, failed: 0 }),
  };
};
ok('⓪ 清扫器模块能 import', !!M, importErr);

/* ══════════════════════════════════════════════════════════
 * ① 前缀从源码推导，不是手写名单
 * ══════════════════════════════════════════════════════════ */
console.log('\n① ★★★ 前缀必须从源码推导（不许再手写白名单当唯一来源）');
{
  const src = fs.readFileSync(SWEEP, 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('① 有从源码读前缀的函数', /function\s+prefixesFromSource|prefixesFromSource\s*\(/.test(code));
  ok('① ★★ 真去读了 scripts/ 和 src/ 两个目录',
    /scan\(\s*path\.join\(ROOT,\s*['"]scripts['"]\)\s*\)/.test(code)
    && /scan\(\s*path\.join\(ROOT,\s*['"]src['"]\)\s*\)/.test(code));
  ok('① ★★ 用 mkdtemp 的正则去抠前缀', /mkdtemp\(\?:Sync\)\?/.test(code),
    '没找到 mkdtemp 匹配');
  /* 反方向：不许再出现「20 个前缀写死在数组里」那种形态当唯一来源 */
  const hardcoded = /export\s+const\s+TMP_PREFIXES\s*=\s*\[([\s\S]*?)\]/.exec(code);
  ok('① ★★★ 反向：旧的写死 TMP_PREFIXES 数组已经没有了',
    !hardcoded, hardcoded ? '还有 ' + (hardcoded[1].match(/'/g) || []).length / 2 + ' 个手写前缀' : '');
}

/* ══════════════════════════════════════════════════════════
 * ② 推导必须剥注释
 * ══════════════════════════════════════════════════════════ */
console.log('\n② ★★ 推导要剥注释（注释里的示例不许变成真前缀）');
{
  const src = fs.readFileSync(SWEEP, 'utf8');
  /* 函数体内必须先去注释再去匹配 */
  const fn = (/function\s+prefixesFromSource[\s\S]*?\n\}/.exec(src) || [''])[0];
  const stripAt = fn.indexOf("replace(/\\/\\*[\\s\\S]*?\\*\\//");
  const matchAt = fn.indexOf('mkdtemp');
  ok('② ★★★ 先剥注释再匹配（剥注释的位置在匹配之前）',
    stripAt > 0 && matchAt > 0 && stripAt < matchAt,
    'stripAt=' + stripAt + ' matchAt=' + matchAt);

  /* 行为层：把我两个示例串真的写进临时文件，看会不会被扫进名单 */
  const probeDir = mkTemp('xy-probe-src-');
  fs.writeFileSync(path.join(probeDir, 'fake.mjs'),
    "/* 示例：mkdtempSync(join(tmpdir(), 'xxx-')) */\n"
    + "// 示例：mkdtempSync(join(tmpdir(), 'yyy-'))\n"
    + "const a = mkdtempSync(join(tmpdir(), 'real-prefix-'));\n", 'utf8');
  /* 直接复刻推导逻辑，但只扫 probeDir（不污染真实名单） */
  let s = fs.readFileSync(path.join(probeDir, 'fake.mjs'), 'utf8');
  s = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const re = /mkdtemp(?:Sync)?\s*\(\s*(?:path\.)?join\(\s*(?:os\.)?tmpdir\(\)\s*,\s*(['"`])([^'"`$]+)\1/g;
  const got = [];
  let m;
  while ((m = re.exec(s))) got.push(m[2]);
  ok('② ★★★ 注释里的示例前缀不会被扫进来', !got.includes('xxx-') && !got.includes('yyy-'),
    JSON.stringify(got));
  ok('② 真代码里的前缀照样扫得到', got.includes('real-prefix-'), JSON.stringify(got));
}

/* ══════════════════════════════════════════════════════════
 * ③ 两个根都扫，中文路径用 resolve
 * ══════════════════════════════════════════════════════════ */
console.log('\n③ ★★ 两个根都要扫，中文路径必须 resolve');
{
  const src = fs.readFileSync(SWEEP, 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('③ 导出了 rootsToScan', /export\s+function\s+rootsToScan/.test(code));
  ok('③ ★★ 用 path.resolve 钉绝对路径（不许原样拿相对串去 stat）',
    /path\.resolve\(c\)/.test(code));
  ok('③ ★★★ 反向：不许 `statSync(c)` 直接用原始字符串', !/fs\.statSync\(\s*c\s*\)/.test(code),
    'D:\\临时 会被当成 D:\\<cwd>\\临时');

  const m = api();
  const roots = m.rootsToScan();
  ok('③ ★★★ 系统 tmp 在根列表里', roots.some((r) => path.resolve(r) === path.resolve(os.tmpdir())),
    JSON.stringify(roots));
  ok('③ ★★ D:\\临时 也在根列表里（存在时必须扫）',
    roots.some((r) => r.includes('临时')),
    JSON.stringify(roots));
  ok('③ 根目录都是绝对路径', roots.every((r) => path.isAbsolute(r)), JSON.stringify(roots));
}

/* ══════════════════════════════════════════════════════════
 * ④ 真造一个孤儿 → 真能收掉
 * ══════════════════════════════════════════════════════════ */
console.log('\n④ ★★★ 真造一个孤儿目录 → 真能收掉（不是只认名单）');
{
  const m = api();
  /* 造一个「源码里有、但旧白名单里没有」的前缀：xy-maintsch- */
  const d = mkTemp('xy-maintsch-');
  fs.writeFileSync(path.join(d, 'junk.txt'), 'x'.repeat(1024), 'utf8');
  /* 把 mtime 拨老，绕开 10 分钟保护 */
  const old = new Date(Date.now() - 3 * 3600 * 1000) / 1000;
  try { fs.utimesSync(path.join(d, 'junk.txt'), old, old); } catch {}
  try { fs.utimesSync(d, old, old); } catch {}
  const r = m.sweepTmpDirs({ verbose: false });
  ok('④ ★★★ 旧白名单漏掉的 xy-maintsch- 被收掉了', !fs.existsSync(d),
    '还在：' + d + '  removed=' + r.removed);
  ok('④ 这一轮确实删了东西', r.removed >= 1, JSON.stringify(r));

  /* 再验一个：xy-sessmodel- */
  const d2 = mkTemp('xy-sessmodel-');
  fs.writeFileSync(path.join(d2, 'j.txt'), 'y'.repeat(512), 'utf8');
  try { fs.utimesSync(path.join(d2, 'j.txt'), old, old); } catch {}
  try { fs.utimesSync(d2, old, old); } catch {}
  m.sweepTmpDirs();
  ok('④ ★★ xy-sessmodel- 也收掉了（也是旧白名单漏的）', !fs.existsSync(d2), '还在：' + d2);
}

/* ══════════════════════════════════════════════════════════
 * ⑤ 十分钟内动过的不许收
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑤ ★★ 十分钟内动过的不许收（保护正在跑的）');
{
  const m = api();
  /**
   * 【2026-12-05 修·这一节原来测的是空气】
   *
   * 第一版用 `xy-fresh-probe-` 这个前缀造目录，然后断言「它还在」。
   * 可这个前缀**根本不在源码里**，清扫器本来就不会碰它 ——
   * 把 `KEEP_MS` 改成 0（等于取消全部保护）再跑，**照样全绿**。
   * 也就是说这条断言守的不是「十分钟保护」，是「清扫器不认识这个名字」。
   *
   * 现在必须满足两个条件才算真测到：
   *   ① 前缀**真在名单里**（清扫器本来会删它）—— 否则测不到保护逻辑
   *   ② 同时造一个同前缀、mtime 拨老 3 小时的对照组，证明「同前缀确实会删」
   * 只有 ①② 同时成立，「新的没被删」才说明是保护在起作用。
   */
  const prefixes = m.tmpPrefixes();
  const P = 'xy-gc-';
  ok('⑤ 场景自证：用的前缀真在清扫名单里（不然测的是空气）',
    prefixes.includes(P), '名单里没 ' + P + '，这个场景测不到保护逻辑');

  const old = new Date(Date.now() - 3 * 3600 * 1000) / 1000;

  /* 对照组：同前缀 + 老 mtime → 必须被删（证明这个前缀清扫器是认的） */
  const stale = mkTemp(P);
  fs.writeFileSync(path.join(stale, 'old.txt'), 'old', 'utf8');
  try { fs.utimesSync(path.join(stale, 'old.txt'), old, old); } catch {}
  try { fs.utimesSync(stale, old, old); } catch {}

  /* 被测组：同前缀 + 刚建 → 必须留 */
  const fresh = mkTemp(P);
  fs.writeFileSync(path.join(fresh, 'live.txt'), 'running', 'utf8');

  const r = m.sweepTmpDirs();
  ok('⑤ ★★★ 对照组（老的同前缀目录）被删了 —— 证明前缀确实在扫描范围内',
    !fs.existsSync(stale), '还在：' + stale);
  ok('⑤ ★★★ 刚建的那个不许删（可能正在被另一个进程用）', fs.existsSync(fresh),
    '被删了：' + fresh);
  ok('⑤ 它被算进「留存」而不是「删掉」', r.kept >= 1, JSON.stringify(r));
}

/* ══════════════════════════════════════════════════════════
 * ⑥ 源码里每个 mkdtemp 前缀都能被认出来
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑥ ★★★ 源码里每个 mkdtemp 前缀都要被清扫器认出来（不留漏网的）');
{
  const m = api();
  const prefixes = m.tmpPrefixes();
  const found = [];
  const scanDir = (dir) => {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (!/\.(mjs|cjs|js)$/.test(n)) continue;
      let src = '';
      try { src = fs.readFileSync(path.join(dir, n), 'utf8'); } catch { continue; }
      src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const re = /mkdtemp(?:Sync)?\s*\(\s*(?:path\.)?join\(\s*(?:os\.)?tmpdir\(\)\s*,\s*(['"`])([^'"`$]+)\1/g;
      let x;
      while ((x = re.exec(src))) if (x[2].length >= 4) found.push({ file: n, p: x[2] });
    }
  };
  scanDir(path.join(ROOT, 'scripts'));
  scanDir(path.join(ROOT, 'src'));
  const miss = found.filter((f) => !prefixes.includes(f.p));
  ok('⑥ ★★★ 源码里的 mkdtemp 前缀一个都没漏',
    miss.length === 0,
    miss.length ? '漏了 ' + miss.length + ' 个: ' + miss.slice(0, 5).map((x) => x.p + '(' + x.file + ')').join(', ') : '');
  ok('⑥ 扫到的前缀数量够多（不是 0 个也算过）', found.length >= 40, 'found=' + found.length);
  console.log('    · 源码里 ' + found.length + ' 处 mkdtemp，去重后清扫器认 ' + prefixes.length + ' 个前缀');
}

/* ══════════════════════════════════════════════════════════
 * ⑦ 反向：别人的目录不许收
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑦ ★★ 反向：别人的目录不许当成自己的收');
{
  const m = api();
  const prefixes = m.tmpPrefixes();
  /* 注释里的示例如果漏进名单，就会拿注释去删人家目录 */
  ok('⑦ ★★★ 注释示例 xxx- 不在名单里', !prefixes.includes('xxx-'));
  ok('⑦ ★★★ 注释示例 xy-foo- 不在名单里', !prefixes.includes('xy-foo-'));
  ok('⑦ 太短的前缀（<4 字符）不在名单里',
    prefixes.every((p) => p.length >= 4), JSON.stringify(prefixes.filter((p) => p.length < 4)));
  /* 真造一个「别人」的目录，名字像我们但不是（前缀不在名单里） */
  const alien = mkTemp('otherproj-');
  fs.writeFileSync(path.join(alien, 'a.txt'), 'z', 'utf8');
  const old = new Date(Date.now() - 3 * 3600 * 1000) / 1000;
  try { fs.utimesSync(path.join(alien, 'a.txt'), old, old); } catch {}
  try { fs.utimesSync(alien, old, old); } catch {}
  m.sweepTmpDirs();
  ok('⑦ ★★★ 不是我们的目录（otherproj-）一个字节都没动', fs.existsSync(alien), '被删了：' + alien);
}

for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
process.exit(fail ? 1 : 0);
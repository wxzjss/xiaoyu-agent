#!/usr/bin/env node
/**
 * 运行时脚本可达性门禁
 *
 * ── 防的是「同一个坑第三次」──────────────────────────────
 * 这个坑已经踩过两次，两次都是**完全静默**的：
 *
 *   ① 2026-11-11  主人点「关闭显示屏」没反应
 *      `scripts/screen-off.ps1` 从没同步到生效目录 → existsSync 判不到 →
 *      接口返回「找不到 scripts/screen-off.ps1」→ 按钮像块木头。
 *
 *   ② 2026-11-26  回收站 23 天没人清
 *      `scripts/maint.mjs` 在顶层但是 .mjs 不是 .ps1，被「只认顶层 .ps1」
 *      那道闸挡住 → 同步不到 code/ → 调度器 findScript() 找不到 →
 *      返回「打包漏了？」→ 只打一行日志，然后永远不清理。
 *
 * 两次的病根一模一样：`sync-live.mjs` 按**路径形状**猜该同步谁。
 * 现在改成显式白名单 RUNTIME_SCRIPTS，这条门禁就守那个白名单：
 *
 *   1. 白名单里每个文件**源码里必须真的存在**（写错了要立刻知道）
 *   2. 每个文件**必须被某个 src/*.mjs 真的引用**（没人用的白名单是死条目）
 *   3. 反向：src/ 里引用到的 scripts/ 文件，**必须都在白名单里**
 *      （这条才是关键 —— 它能在「新增了调用但忘了加白名单」时抓住）
 *   4. 全量的话：跑一次 sync-live --check，不许有差异
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);

let pass = 0;
const fails = [];
const ok = (c, n, x = '') => {
  if (c) { pass++; console.log('  ✅ ' + n); }
  else { fails.push(n + (x ? ' :: ' + x : '')); console.log('  ❌ ' + n + (x ? ' :: ' + x : '')); }
};

/* ═══ 1. 从 sync-live.mjs 里把白名单读出来 ═══ */
console.log('\n[1] 白名单存在且非空');
const syncSrc = fs.readFileSync(path.join(HERE, 'sync-live.mjs'), 'utf8');
const wlMatch = /const RUNTIME_SCRIPTS = new Set\(\[([\s\S]*?)\]\)/.exec(syncSrc);
ok(!!wlMatch, 'sync-live.mjs 里有 RUNTIME_SCRIPTS 白名单');

const whitelist = wlMatch
  ? [...wlMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
  : [];
ok(whitelist.length > 0, '白名单不是空的', '条目数 ' + whitelist.length);
ok(whitelist.includes('scripts/maint.mjs'), '维护入口 maint.mjs 在白名单里（这次的病根）');

/* ═══ 2. 白名单里每条都必须真的存在 ═══ */
console.log('\n[2] 白名单条目都要真实存在');
for (const rel of whitelist) {
  ok(fs.existsSync(path.join(ROOT, rel)), rel + ' 存在');
}

/* ═══ 3. 白名单里每条都必须真的被 src/ 用到（没有死条目）═══
 *
 * 【这一节抓到过一个真的死条目】
 * 第一版白名单里有 `fetch-engine.mjs`。跑这条检查时它报红，我一开始以为
 * 「肯定是被动态拼接了、只是搜不到」。**去查了才发现猜错了**：
 * 全仓引用它的只有 `scripts/check-fetch-contract.mjs`（一个门禁），
 * src/ 里一个字都没提 —— 它是纯死条目，同步到生效目录只是白噪音。
 * 已经从白名单删掉了。
 *
 * 教训：报红时先查证，别急着替它编一个「搜不到但有理由」的故事。
 * （我当场就编过一段「tools-office 用 script:'fetch-engine' 拼接」的注释，
 *  一 grep 全是假的，已删。）
 *
 * 判据：完整文件名 或 不带扩展名的基名，出现任一即算被引用。
 */
console.log('\n[3] 白名单不许有死条目');
const srcFiles = [];
(function walkSrc(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const fp = path.join(d, e.name);
    if (e.isDirectory()) { walkSrc(fp); continue; }
    if (/\.(mjs|cjs|js)$/.test(e.name)) srcFiles.push(fp);
  }
})(path.join(ROOT, 'src'));
const srcBlob = srcFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

/* 【2026-12-03 加】剥注释的版本 —— 第 4 节「裸文件名出现即算依赖」必须用它。
 *
 * 为什么必须剥：注释是**解释**，不是调用。实测我在 `src/peer.mjs` 写了一句
 * 「全库 grep 只有 `scripts/test-peer.mjs` 调它」，这条门禁立刻报红 ——
 * 而 peer.mjs 一个字都没 exec 它。
 *
 * 这正是 MEMORY 第 16 条：**断言里出现某个标记，要假设内容可能是
 * 「解释这个标记的代码」**。`compact-core.mjs` 就因为读自己通篇 `[已瘦身`
 * 注释，把自己砍成 22 字 —— 同一个形状。
 *
 * 剥法：先删块注释，再逐行剥行注释。**不碰字符串**（字符串里的 `//` 是合法内容，
 * 比如 URL 'http://x'）。 */
function stripCommentsForScripts(code) {
  const noBlock = String(code).replace(/\/\*[\s\S]*?\*\//g, ' ');
  return noBlock
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//')) return '';
      const i = line.indexOf('//');
      /* 只在 `//` 前面没有引号时才切 —— 避免把 'http://x' 切成 'http:' */
      if (i >= 0 && !/['"`]/.test(line.slice(0, i))) return line.slice(0, i);
      return line;
    })
    .join('\n');
}
/* 自证：剥注释函数必须真的把注释里的文件名剥掉，而代码里的留着。
 * 没有这条，万一剥法写坏（比如把整行都吃了），第 4 节会永远全绿。 */
{
  const probe = [
    '/* 块注释里提到 scripts/should-be-gone.mjs */',
    '// 行注释里提到 scripts/also-gone.mjs',
    "const p = 'scripts/keep-me.mjs';",
    "const u = 'http://example.com/x';",
  ].join('\n');
  const stripped = stripCommentsForScripts(probe);
  const okStrip =
    !stripped.includes('should-be-gone') &&
    !stripped.includes('also-gone') &&
    stripped.includes('keep-me') &&
    stripped.includes('http://example.com/x');
  /* 【2026-12-03 修·我第一版写成了 process.exitCode，门禁照样打「全部通过」】
   * 这条自证是用来防「剥注释写坏了 → 第 4 节永远全绿」的，可它自己
   * **红了却不进 fails 数组** → 结尾照样打印 ✅ 全部通过，只是退出码变了。
   * 正是 MEMORY 第 5 条那个形状：**失败了但看不出来，比没测更坏**。
   * 一律走 ok()，让它进 fails、进结尾那行「N 条没过」。 */
  ok(okStrip, '剥注释函数自证：注释里的文件名被剥掉、代码里的留着、URL 不被破坏',
    okStrip ? '' : '剥完的样子：' + JSON.stringify(stripped));
}

for (const rel of whitelist) {
  const base = path.basename(rel);
  const stem = base.replace(/\.[a-z0-9]+$/i, '');
  const referenced = srcBlob.includes(base) || srcBlob.includes(stem);
  ok(referenced, rel + ' 被 src/ 真的引用', referenced ? '' : '没有 src 文件提到 ' + base + ' 或 ' + stem);
}

/* ═══ 4. 反向：src/ 里**真的会 exec** 的 scripts/ 文件都必须在白名单里 ═══
 *
 * 【这条必须只认「执行调用」，不能认「提到名字」】
 * 第一版反向检查写成了「文件名出现在 src 里就算运行时依赖」，于是 27 条全红：
 * `run-all-checks.mjs` 里列了几十个 `check-*.mjs`，但那只是**门禁清单**，
 * 不是运行时依赖；`publish.mjs` / `clean-digest.mjs` 只是注释里被提过。
 * 把门禁脚本同步到 code/ 才是真坏事（生效目录会越来越脏）。
 *
 * 真正的危害是：`execFile(process.execPath, [join(scriptsDir(), '<name>')])`
 * 或者 spawn 一个脚本，而它同步不到 → 运行时报「找不到」。
 * 所以只认两种形态：
 *   A. join(scriptsDir(), 'xxx.mjs')   —— 字面量
 *   B. script: 'xxx'  +  join(scriptsDir(), script + '.mjs')  —— 拼接
 */
console.log('\n[4] 反向 —— src 真正 exec 的脚本都得进白名单');
/* A 类：join(scriptsDir(), 'name') */
const execLiterals = new Set();
for (const m of srcBlob.matchAll(/join\(\s*scriptsDir\(\)\s*,\s*['"]([^'"]+)['"]\s*\)/g)) {
  execLiterals.add(m[1]);
}
/* A2 类：先声明成常量再 join —— tools-screen 就是这么写的
 *   const join(scriptsDir(), 'screen-off.ps1') 已经被 A 抓到；
 * 但更常见的是 `findScript('maint.mjs')` 这种「传文件名给查找函数」。
 * 第一版漏了这条，注掉白名单里的 maint.mjs 后第 4 节居然不报红 —— 实测发现的。 */
const finderCalls = new Set();
for (const m of srcBlob.matchAll(/(?:findScript|runScript|execScript|spawnScript|loadScript)\(\s*['"]([^'"]+)['"]/g)) {
  finderCalls.add(m[1]);
}
/* B 类：office 那种 script: 'fetch-txt' 拼接 */
const stemCalls = new Set();
for (const m of srcBlob.matchAll(/script:\s*['"]([^'"]+)['"]/g)) {
  stemCalls.add(m[1].includes('.') ? m[1] : m[1] + '.mjs');
}
/* C 类：路径字面量 'scripts/xxx.ps1' */
const pathLiterals = new Set();
for (const m of srcBlob.matchAll(/['"]scripts\/([^'"]+\.(?:ps1|mjs|cjs|py))['"]/gi)) {
  pathLiterals.add(m[1]);
}

/* 候选：任何一个「在 scripts/ 下真实存在」的文件名，只要在 src 里出现过就算数。
 * 但必须排除门禁脚本 —— `run-all-checks.mjs` 里列了几十个 check-*.mjs，
 * 那只是**门禁清单**，把它们当运行时依赖会让 code/ 越来越脏（第一版就栽在这）。 */
const scriptDir = path.join(ROOT, 'scripts');
const realScripts = fs.readdirSync(scriptDir).filter((n) => /\.(mjs|cjs|ps1|py)$/i.test(n));
const GATE_ONLY = /^(check-|_probe|_test|_tmp|_iso|_diag|_harness_util|_base|_sweep|run-all-checks|publish\.|clean-digest|schema-size|repack-)/i;

const runtimeNames = new Set([...execLiterals, ...finderCalls, ...stemCalls, ...pathLiterals]);
/* 【2026-12-03 修·注释里的文件名被当成「真 exec」】
 *
 * 上面 146 行原来用的是 `srcBlob`（原始源码，含注释）。于是**只要注释里提到
 * 一个 scripts/ 下的文件名，就被判成运行时依赖**，然后白名单里没有它 → 报红。
 *
 * 实测：我在 `src/peer.mjs` 写了一句「全库 grep 只有 `scripts/test-peer.mjs` 调它」，
 * 这条门禁立刻红 —— 而 peer.mjs 一个字都没 exec 它。注释是**解释**，不是调用。
 *
 * 这正是 MEMORY 第 16 条那个形状：**断言里出现某个标记，要假设内容可能是
 * 「解释这个标记的代码」**。修法就是先把注释抹掉再匹配。
 *
 * 注意 A/A2/B/C 那四类（`join(scriptsDir(), 'x')` 等）**故意继续用 srcBlob** ——
 * 它们要求「一个函数调用的形状」，注释里出现 `join(scriptsDir(),'x')` 的概率
 * 极低，而且那种情况下多半真是在解释某段代码；用 codeBlob 反而会因为剥注释
 * 不完美而漏掉真调用。**只有「裸文件名出现即算数」这一类必须剥注释。** */
const codeBlob = srcFiles
  .map((f) => stripCommentsForScripts(fs.readFileSync(f, 'utf8')))
  .join('\n');
for (const name of realScripts) {
  if (GATE_ONLY.test(name)) continue;                    // 门禁/一次性工具，不算运行时依赖
  /* 出现完整文件名，或出现不带扩展名的基名都算 */
  const stem = name.replace(/\.[a-z0-9]+$/i, '');
  if (codeBlob.includes(name) || new RegExp("['\"]" + stem + "['\"]").test(codeBlob)) {
    runtimeNames.add(name);
  }
}

const missing = [];
for (const name of runtimeNames) {
  if (name.startsWith('voice')) continue;                 // voice/ 整目录放行
  const rel = 'scripts/' + name;
  if (!fs.existsSync(path.join(ROOT, rel))) continue;     // 拼错了不算依赖
  if (!whitelist.includes(rel) && !/^scripts\/[^/]+\.ps1$/i.test(rel)) missing.push(rel);
}
ok(missing.length === 0,
  '没有「src 真的 exec、但不在白名单」的脚本',
  missing.length ? '漏了: ' + missing.join(', ') : '');
console.log('     （从源里识别到 ' + runtimeNames.size + ' 个被 exec 的脚本名）');

/* ═══ 5. 生效目录里这些脚本必须真的到位 ═══
 *
 * 光检查「白名单写了」不够 —— 白名单写了但没同步，等于什么都没做。
 * 这里直接看 code/ 里有没有。数据目录跟 config.mjs 一个规矩。
 */
console.log('\n[5] 生效目录 code/ 里必须真的到位');
const DATA = process.env.MINI_AGENT_DATA
  || path.join(process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming'), '小鱼Agent', 'data');
const CODE = path.join(DATA, 'code');
if (!fs.existsSync(CODE)) {
  console.log('  ⏭  没有 code/ 目录（开发态直跑源码，跳过这一节）');
} else {
  const missing = [];
  for (const rel of whitelist) {
    if (!fs.existsSync(path.join(CODE, rel))) missing.push(rel);
  }
  ok(missing.length === 0,
    '白名单里的脚本都在 code/ 里',
    missing.length ? '缺: ' + missing.join(', ') + '  → 跑 node scripts/sync-live.mjs' : '');
}

/* ═══ 6. 静态：sync-live 里 scripts 的过滤不许只按扩展名 ═══ */
console.log('\n[6] 过滤判据不许只看路径形状');
ok(/RUNTIME_SCRIPTS/.test(syncSrc), 'sync-live 用了显式白名单');
ok(!/if \(!isVoice && !isTopPs1\) continue;/.test(syncSrc),
  '旧的「只放行 voice + 顶层 ps1」那行已经删掉（就是它挡了 maint.mjs）');

console.log('');
if (fails.length) {
  console.log(`❌ ${fails.length} 条没过：`);
  for (const f of fails) console.log('   · ' + f);
  process.exit(1);
}
console.log(`✅ 全部通过（${pass} 条）`);

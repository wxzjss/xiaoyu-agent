#!/usr/bin/env node
/**
 * 【门禁卫生 · 不许写主人的真实数据】—— 2026-11-27
 *
 * 为什么要有这条：今天修 check-maint-schedule 时发现它拿「真实账本文件多久没动」当判据，
 * 在任何活跃机器上都会假红。更要紧的是同一类风险的另一半：**门禁自己写真实数据**。
 * 一个 check 脚本如果没设 MINI_AGENT_DATA 就去 write/rename/rm 真实目录，
 * 跑一次回归就可能改写主人的会话/清单/记忆 —— 而且它长得像一个测试，没人会防。
 *
 * 判据（保守，宁可误报）：
 *   · 只要脚本里出现写盘调用（writeFileSync / appendFileSync / renameSync / copyFileSync /
 *     unlinkSync / rmSync / mkdirSync / createWriteStream），就要求它满足下面之一：
 *       ① 设了 MINI_AGENT_DATA（隔离到临时目录）；
 *       ② 用了 mkdtemp/tmpdir（自己造临时目录）；
 *       ③ 在**显式修复工具**白名单里（带 --fix、默认只读、写前备份 —— 逐条登记理由）。
 *   · 白名单条目必须仍然成立：登记时写的理由关键词还得在源码里，否则视为白名单腐烂。
 *
 * 用法：node scripts/check-gates-isolate.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPTS = join(ROOT, 'scripts');

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

/* 显式修复工具白名单：默认只读，--fix 才写，且写前有备份。理由必须能在源码里找到 */
const REPAIR_TOOLS = [
  { name: 'check-plan-dup.mjs', why: '--fix', note: '清单去重修复：默认只读，--fix 才写真实 plan 目录' },
  { name: 'check-summary-not-empty.mjs', why: '--fix', note: '空摘要重建：--fix 前先 copyFileSync 备份 .bak-emptysummary' },
];
/* 只写临时目录 / 仓库内路径的门禁：写盘调用存在，但不碰主人真实 data。每条都要写理由。 */
const TEMP_ONLY = new Map([
  ['check-think-dom.mjs', '只写/删临时浏览器 profile（Temp/edge-xy-think-dom）'],
  ['check-inline-image.mjs', '只清自己造的临时图片文件'],
  ['check-gates-self.mjs', '锁文件在仓库内 sandbox/（不是主人 App 数据）'],
  ['check-sendfile.mjs', '探针写在仓库根 _sf_probe.txt，测完删'],
  ['check-slim-prune-nonblocking.mjs', 'unlinkSync 只出现在正则/字符串里，没有真写盘'],
  ['check-write-track.mjs', 'noteFileRead/noteFileWrite 只写 read-track 的内存 Map，不落盘'],
  ['check-reset.mjs', '活实例门禁：必须用隔离实例自己的数据目录（smoke 设的），不能再换一份'],
]);

const WRITE_RE = /\b(writeFileSync|appendFileSync|renameSync|copyFileSync|unlinkSync|rmSync|mkdirSync|createWriteStream)\s*\(/;
/**
 * 【2026-11-27 补·只看脚本自己写盘是不够的】
 * 实测真实目录里攒了上千份 __probe_compact_note_* 和 6MB 的 slim 探针目录 ——
 * 那些门禁自己一行 writeFileSync 都没有，是**调了会写盘的入口**（saveSelfNote / planAction /
 * saveSlimOriginal …），隔离缺失时它们直接把探针写进主人的 .state。
 * 所以再补一条：调了这些写入口、又没隔离的，同样算违规。
 */
const WRITE_API_RE = /\b(saveSelfNote|acceptSelfNote|appendDigest|planAction|savePlan|archivePlan|pruneSlimDir|saveSlimOriginal|slimHistory|noteFileWrite|saveSession|setOverride|saveSettings|appendJournal|noteWorker|finishWorker|sendWorkerMail|saveOversize)\s*\(/;

const all = readdirSync(SCRIPTS).filter((f) => f.startsWith('check-') && f.endsWith('.mjs')).sort();
ok(all.length > 100, '① 扫到足够多的门禁脚本（≥100）', String(all.length));

const violations = [];
const writeRisk = new Set();
let writers = 0;

/**
 * 【2026-12-04 修·「字符串里的样本」被当成了真写盘】
 *
 * 第 ③ 条原来只看「源码里有没有 `renameSync(` 这种字面」。可门禁自己经常
 * **把一段残缺样本写成字符串**去撞判据 —— 那些样本里当然有 `renameSync(`。
 *
 * 现场：`check-session-forget` 里有一条反向自证，样本是
 *     const badCore = strip(`
 *       export function deleteSession(id) { ... renameSync(f, join(TRASH, ...)); }
 *     `);
 * 这段是**测试样本**，一行都不执行。可它让第 ③ 条判成红。
 *
 * 这正是 MEMORY 第 16 条：**断言里出现某个标记，要假设内容可能是
 * 「解释这个标记的代码」**。同一个坑在 `check-runtime-scripts` 已经栽过一次。
 *
 * 修法：判「真写盘」之前，先把**字面量字符串**抹成空串占位（`""`）。
 * 注意不能连真调用一起抹掉 —— `renameSync(f, "x")` 里的 `renameSync(` 是代码，
 * 参数才是字符串，所以只抹引号包住的那一段，语法位置保留。
 */
function stripStrings(code) {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      i += 1;
      while (i < code.length) {
        if (code[i] === '\\') { i += 2; continue; }
        if (code[i] === q) { i += 1; break; }
        i += 1;
      }
      out += '""';       // 用空串占位，保住语句结构
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

for (const f of all) {
  const src = readFileSync(join(SCRIPTS, f), 'utf8');
  /* 先剥注释，再剥字面量字符串 —— 两步都要，顺序不能反：
   * 反过来的话 `// "x"` 里的引号会把后面的代码串进「字符串」里。 */
  const code = stripStrings(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''));
  const writesDirect = WRITE_RE.test(code);
  const callsWriter = WRITE_API_RE.test(code);
  if (!writesDirect && !callsWriter) continue;
  writers += 1;
  writeRisk.add(f);
  if (TEMP_ONLY.has(f)) continue;
  /* 【2026-12-04 修·这四条隔离判据必须看**原文**，不能看剥过字符串的 `code`】
   *
   * 踩到的现场：`check-test-instance-cleanup.mjs` 只写 `tmpRoot()`（系统临时目录），
   * 但它引用隔离实例的方式是**字符串路径**
   *     const SRC = join(ROOT, 'scripts', '_test-instance.mjs');
   * 抹掉字符串之后 `_test-instance` 就没了 → `isoInstance` 判成 false → 假红。
   *
   * 判据的目的是「这个脚本有没有能力隔离」，**提到了隔离手段就算**；
   * 至于那个手段是写成代码还是写成一个路径字符串，跟隔不隔离没关系。
   * 所以这四条一律用 `src`（剥过注释的原文就够，注释里提到不算数）。
   *
   * 反过来，上面 `WRITE_RE` / `WRITE_API_RE`（判「真的写盘了」）必须用 `code` ——
   * 那两条是在判「有没有执行」，字符串里的样本不执行。两组判据方向相反，别混。 */
  const safeSrc = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  /* 【2026-12-27 补·`import './_isolate-env.mjs'` 也算隔离】
   * 隔离引导会在静态 import 之前就建临时目录覆写 MINI_AGENT_DATA；门禁源码里只有那一行
   * import，没有显式的 MINI_AGENT_DATA 字样 → 原来判成「没隔离」。真实例子：check-cc-image.mjs
   * （1.1.42 新加的）只写了 `import './_isolate-env.mjs'`，被 ③ 判红。 */
  const isolates = /_isolate-env\.mjs/.test(safeSrc) || /MINI_AGENT_DATA/.test(safeSrc);
  const tempDir = /mkdtemp|mkdtempSync|tmpdir\(|makeTempDir|tmpRoot\(/.test(safeSrc);
  /* 用隔离实例（_test-instance 的 startIsolated）也算隔离 —— 它自己起临时数据目录 + 无头浏览器，
   * 测试结束时全杀；这类脚本不需要再手写 MINI_AGENT_DATA。 */
  const isoInstance = /startIsolated|_test-instance/.test(safeSrc);
  if (isolates || tempDir || isoInstance) continue;
  const repair = REPAIR_TOOLS.find((x) => x.name === f);
  /* 白名单理由要在**原文**里找，不能用剥过字符串的 `code` ——
   * 理由本身就是一段字符串字面（`'--fix'`），抹掉就永远找不到，
   * 于是「理由还在」这条自证会假红（2026-12-04 实测踩到）。 */
  if (repair && src.indexOf(repair.why) >= 0) continue;
  violations.push(f + (repair ? '（白名单理由已不成立：缺 ' + repair.why + '）' : ''));
}
ok(writers > 0, '② 确实找到了写盘的门禁（判据有牙，不是空跑）', String(writers) + ' 个写盘脚本');
ok(violations.length === 0, '③ 没有「写真实数据又不隔离」的门禁', violations.join(' | '));

/* ③b 禁止「继承来的 MINI_AGENT_DATA 当真」的写法：
 * 本会话环境里它已经被设成主人真实目录，`process.env.MINI_AGENT_DATA || 临时目录` 等于直接写真数据。 */
const inherited = [];
for (const f of all) {
  if (TEMP_ONLY.has(f)) continue;    // 已登记豁免（理由见上表）
  const src3 = readFileSync(join(SCRIPTS, f), 'utf8');
  if (!writeRisk.has(f)) continue;   // 只读的门禁不算风险（读真实数据是允许的）
  if (!/process\.env\.MINI_AGENT_DATA\s*\|\|/.test(src3)) continue;
  /* 只要它先 import 了隔离引导（_harness_util / _isolate-env），继承值就已经被换成临时目录，
   * `||` 兜底拿到的也是临时目录 —— 安全。只有「没引导 + 直接吃继承值」才危险。 */
  const bootstrapped = /_harness_util|_isolate-env/.test(src3);
  if (!bootstrapped) inherited.push(f);
}
ok(inherited.length === 0, '③b 没有「MINI_AGENT_DATA || 兜底」的写法（那是把继承值当真）', inherited.join(' | '));

/* 白名单不能烂：条目必须存在，理由关键词必须还在 */
for (const x of REPAIR_TOOLS) {
  const exists = all.indexOf(x.name) >= 0;
  let stillOk = false;
  if (exists) {
    const s = readFileSync(join(SCRIPTS, x.name), 'utf8');
    stillOk = s.indexOf(x.why) >= 0;
  }
  ok(exists && stillOk, '④ 白名单条目仍成立：' + x.name + '（' + x.note + '）');
}

console.log('');
console.log('──── 门禁卫生（不许写真实数据）：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

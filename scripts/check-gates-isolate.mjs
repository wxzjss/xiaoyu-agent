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
for (const f of all) {
  const src = readFileSync(join(SCRIPTS, f), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const writesDirect = WRITE_RE.test(code);
  const callsWriter = WRITE_API_RE.test(code);
  if (!writesDirect && !callsWriter) continue;
  writers += 1;
  writeRisk.add(f);
  if (TEMP_ONLY.has(f)) continue;
  const isolates = /MINI_AGENT_DATA/.test(code);
  const tempDir = /mkdtemp|mkdtempSync|tmpdir\(|makeTempDir/.test(code);
  /* 用隔离实例（_test-instance 的 startIsolated）也算隔离 —— 它自己起临时数据目录 + 无头浏览器，
   * 测试结束时全杀；这类脚本不需要再手写 MINI_AGENT_DATA。 */
  const isoInstance = /startIsolated|_test-instance/.test(code);
  if (isolates || tempDir || isoInstance) continue;
  const repair = REPAIR_TOOLS.find((x) => x.name === f);
  if (repair && code.indexOf(repair.why) >= 0) continue;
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

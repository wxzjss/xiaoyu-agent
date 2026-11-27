#!/usr/bin/env node
/**
 * 调度层门禁（src/maint-schedule.mjs）
 *
 * ── 这条门禁防的是什么 ─────────────────────────────────
 * 11-08 把维护块 `if (false)` 停掉，注释写「要跑就单独起脚本」——
 * 脚本没建，于是 23 天里回收站一个文件都没被清（11898 个 / 60MB）。
 * 这个病的特点是**完全静默**：不报错、不告警、日志里连一行都没有。
 *
 * 所以这里要断言的不是「跑得通」，而是：
 *   · 主进程侧**只拉起、不等待**（不能被维护任务拖住）
 *   · 一天只跑一次（别每次启动都来一遍）
 *   · 找不到脚本要**说出来**，不许静默跳过
 *   · 账本坏了也不能崩
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

/* ── 隔离 ── */
const ISO = await fsp.mkdtemp(path.join(os.tmpdir(), 'xy-maintsch-'));
process.env.MINI_AGENT_DATA = ISO;
delete process.env.XIAOYU_DATA_DIR;
const REAL_MARK = path.join(process.env.APPDATA || os.homedir(), '小鱼Agent', 'data', '.state', '.last-maint');
/*
 * 【2026-11-27 修·这条判据原来是假红制造机】
 * 原来写的是「真实账本必须不存在、或超过 1 小时没动」。可主人 App 正在跑，
 * 真维护也会写这个文件 —— 于是门禁在任何活跃机器上都会红，而它想验的「测试没写真实账本」
 * 一点都没验到（时间判断只能测出『最近有人写过』，分不清是测试还是真 App）。
 * 现在改成**前后快照比对**：开跑前记下字节，跑完必须逐字节相同。这才是要防的那件事。
 */
const realMarkBefore = fs.existsSync(REAL_MARK) ? fs.readFileSync(REAL_MARK, 'utf8') : null;

const mod = await import(new URL('../src/maint-schedule.mjs', import.meta.url).href);

let pass = 0;
const fails = [];
const ok = (c, n, x = '') => {
  if (c) { pass++; console.log('  ✅ ' + n); }
  else { fails.push(n + (x ? ' :: ' + x : '')); console.log('  ❌ ' + n + (x ? ' :: ' + x : '')); }
};

/* ═══ 0. 隔离先验证 ═══ */
console.log('\n[0] 隔离生效');
await fsp.mkdir(path.join(ISO, '.state'), { recursive: true });
ok(path.resolve(ISO) !== path.resolve(path.dirname(path.dirname(REAL_MARK))), '临时目录 != 真实目录');

/* ═══ 1. 必须找到 maint.mjs ═══ */
console.log('\n[1] 脚本可定位');
/* 用 fileURLToPath，别自己拼 pathname —— Windows 上 pathname 是
 * /D:/小鱼Agent/... ，直接当路径用会找不到文件（这条我自己先踩了一次）。 */
const { fileURLToPath } = await import('node:url');
const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'maint.mjs');
ok(fs.existsSync(scriptPath), 'scripts/maint.mjs 存在', scriptPath);

/* ═══ 2. 拉起是「立刻返回」，不等子进程 ═══ */
console.log('\n[2] 拉起后立刻返回（不阻塞）');
const t0 = Date.now();
const r1 = mod.kickMaintenance({ force: true, days: 2, maxFiles: 1 });
const elapsed = Date.now() - t0;
ok(r1.started === true, 'kickMaintenance 报 started', JSON.stringify(r1));
ok(elapsed < 1500, '调用耗时 < 1.5s（真在等子进程会久得多）', elapsed + 'ms');

/* ═══ 3. 一天只跑一次 ═══ */
console.log('\n[3] 一天只一次');
/* 先把 [2] 里那次留下的账本读出来，确认它真的落在隔离目录 */
const markPath = path.join(ISO, '.state', '.last-maint');
ok(fs.existsSync(markPath), '账本落在**临时**目录（不是真实目录）', markPath);
ok(fs.existsSync(REAL_MARK) ? fs.readFileSync(REAL_MARK, 'utf8') === realMarkBefore : realMarkBefore === null,
  '真实账本没有被这次测试改写（前后逐字节相同）',
  'before=' + String(realMarkBefore).slice(0, 24) + ' after=' + (fs.existsSync(REAL_MARK) ? String(fs.readFileSync(REAL_MARK, 'utf8')).slice(0, 24) : 'null'));

const r2 = mod.kickMaintenance({});
ok(r2.started === false, '同一天第二次不跑', JSON.stringify(r2));
ok(r2.reason === '今天已经跑过', '理由说清楚是「今天已经跑过」', String(r2.reason));

/* ═══ 4. force 能绕过一天一次 ═══ */
console.log('\n[4] force 能强制');
const r3 = mod.kickMaintenance({ force: true, maxFiles: 1 });
ok(r3.started === true, 'force 时即使今天跑过也拉起');

/* ═══ 5. 子进程里再拉会被挡住（防递归） ═══ */
console.log('\n[5] 子进程不许递归拉');
process.env.XY_MAINT_CHILD = '1';
const r4 = mod.kickMaintenance({ force: true });
ok(r4.started === false, '已经是子进程时不再拉起', JSON.stringify(r4));
ok(r4.reason === '已经是子进程', '理由正确', String(r4.reason));
delete process.env.XY_MAINT_CHILD;

/* ═══ 6. 账本坏了不许崩 ═══ */
console.log('\n[6] 账本损坏要能兜住');
await fsp.writeFile(path.join(ISO, '.state', '.last-maint'), 'not-a-number');
const r5 = mod.kickMaintenance({});
ok(r5.started === true, '账本乱码时当作「该跑」（宁可多跑一次）', JSON.stringify(r5));

/* ═══ 7. 关键：源码里不许再有「拉起后同步等待」 ═══ */
console.log('\n[7] 源码静态检查');
const src = await fsp.readFile(new URL('../src/maint-schedule.mjs', import.meta.url), 'utf8');
ok(!/execFileSync|spawnSync|execSync/.test(src), '不含任何 *Sync 子进程调用（会堵主进程）');
ok(/detached:\s*true/.test(src), '用 detached 起子进程');
ok(/unref\(\)/.test(src), '调了 unref()（主进程不等它）');
ok(/stdio:\s*'ignore'/.test(src), 'stdio ignore（不接管道，不然父进程会被拖住）');
ok(/CODEBUDDY_SAFE_DELETE_ENABLED/.test(src), '子进程里关了 safe-delete（回收站里套回收站没意义，还慢 300 倍）');

/* ═══ 8. server.mjs 里那段不再是 if(false) ═══ */
console.log('\n[8] server.mjs 真的接上了');
const serverSrc = await fsp.readFile(new URL('../src/server.mjs', import.meta.url), 'utf8');
ok(/scheduleMaintenance\s*\(/.test(serverSrc), 'server.mjs 调了 scheduleMaintenance');
ok(!/if \(false\) \{\s*\n\s*const t = compactTrash/.test(serverSrc),
  '原来那个 if(false) + compactTrash 的块已经没了');
ok(/from '\.\/maint-schedule\.mjs'/.test(serverSrc), 'import 路径正确');

/* ═══ 收尾 ═══ */
try { await fsp.rm(ISO, { recursive: true, force: true }); } catch {}

console.log('');
if (fails.length) {
  console.log(`\n❌ ${fails.length} 条没过：`);
  for (const f of fails) console.log('   · ' + f);
  process.exit(1);
}
console.log(`✅ 全部通过（${pass} 条）`);

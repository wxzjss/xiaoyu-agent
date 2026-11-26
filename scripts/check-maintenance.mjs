#!/usr/bin/env node
/**
 * 维护内核门禁（src/maintenance.mjs）
 *
 * ── 为什么要有这一条 ────────────────────────────────────
 * 第一版有两个真 bug，都不是「跑挂了」，都是「跑得好好的、数字也对、但意思错了」：
 *
 *  ① **配额用光伪装成干净**：memory 先吃掉全部配额，轮到 sessions 时
 *     `slice(0, 0)` 返回 []，日志打「0 个 / 0KB」，跟「已经清干净了」
 *     一模一样 → 调度层当成做完，5875 个永不再试。
 *     （MEMORY.md 第 10 条同一个病：先算容量再动老的，容量不够必须显式说）
 *
 *  ② **核对查得太早**：删完立刻 existsSync，报出 2951/3000「没删掉」，
 *     而实际净减就是 3000。shim 把 unlink 转成异步「丢回收站」，
 *     立刻查测的是自己的时序。
 *
 * 这两条都只能靠断言打出来 —— 光看日志「0 个」看不出是 bug 还是没事。
 *
 * ── 盲区（实测过，别以为已经覆盖了）────────────────────
 * bug② **本门禁测不出来**。我注入回去实测过：在 os.tmpdir() 下 shim 把
 * `shouldBypassSafeDelete` 判为真 → 走原生 unlink（1ms/个，同步生效），
 * 所以「删完立刻核对」在临时目录里也是对的，门禁全绿。
 * 它只在**真实数据目录**才复现（322ms/个，丢回收站是异步搬迁）。
 * 也就是说：这条门禁能防 bug①，防不了 bug②；
 * bug② 的真实回归验证只能靠「拿真实目录小批量跑一次，看 failed 是不是 0」
 * （2026-11-26 实测：修前 2951/3000 假失败，修后 0）。
 *
 * ── 隔离 ──────────────────────────────────────────────
 * 变量名是 **MINI_AGENT_DATA**（XIAOYU_DATA_DIR 只是兼容别名，会刷警告）。
 * 按 MEMORY.md 第 8 条：先造一条测试数据、断言它**没有**出现在真实目录里，
 * 再往下跑任何一条断言。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

const REAL_DATA = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), '小鱼Agent', 'data');

/* ── 隔离：所有写入都指向一个临时 MINI_AGENT_DATA ─────────── */
const ISO = await fsp.mkdtemp(path.join(os.tmpdir(), 'xy-maint-'));
process.env.MINI_AGENT_DATA = ISO;
delete process.env.XIAOYU_DATA_DIR;

const stateDir = path.join(ISO, '.state');
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const mod = await import(new URL('../src/maintenance.mjs', import.meta.url).href);

let pass = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ❌ ' + name + (extra ? ' :: ' + extra : '')); }
}

async function mkTrash(rel, count, ageDays, content = 'x') {
  const dir = path.join(stateDir, rel.replace(/\//g, path.sep));
  await fsp.mkdir(dir, { recursive: true });
  const made = [];
  for (let i = 0; i < count; i++) {
    const p = path.join(dir, `s${String(i).padStart(5, '0')}-${Date.now()}-${i}.md`);
    await fsp.writeFile(p, content.repeat(20) + ' #' + i);
    const t = new Date(Date.now() - ageDays * 86400000);
    await fsp.utimes(p, t, t);
    made.push(p);
  }
  return made;
}

/* ═══════════════════════════════════════════════════════════
 * 0. 隔离必须先验证（MEMORY.md 第 8 条：血案两次）
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[0] 隔离生效验证');
const probe = path.join(stateDir, 'memory', '.trash', '__probe_iso_check.md');
await fsp.mkdir(path.dirname(probe), { recursive: true });
await fsp.writeFile(probe, 'probe');
ok(fs.existsSync(probe), '探针文件写进了临时目录');
const realProbe = path.join(REAL_DATA, '.state', 'memory', '.trash', '__probe_iso_check.md');
ok(!fs.existsSync(realProbe), '探针**没有**漏进真实数据目录');
ok(path.resolve(ISO) !== path.resolve(REAL_DATA), '临时目录 != 真实目录');
await fsp.rm(probe, { force: true });

/* ═══════════════════════════════════════════════════════════
 * 1. 配额用光必须显式报「延后」，不许伪装成干净
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[1] 配额用光不许伪装成「干净」');
await mkTrash('memory/.trash', 30, 5);
const sessFiles = await mkTrash('sessions/.trash', 30, 5);

const rLimited = await mod.runMaintenance({ days: 2, maxFiles: 30, dryRun: true });
const memItem = rLimited.items.find((x) => x.dir === 'memory/.trash');
const sessItem = rLimited.items.find((x) => x.dir === 'sessions/.trash');
ok(!!sessItem, 'sessions/.trash 在结果里（不是被静默跳过）');
ok(
  sessItem && sessItem.skippedByBudget === true,
  'sessions 被配額截断时必须标 skippedByBudget',
  JSON.stringify(sessItem),
);
ok(
  sessItem && sessItem.expired === 30,
  'sessions 的 expired 要如实报 30（不是 0）',
  sessItem ? 'expired=' + sessItem.expired : 'missing',
);
ok(
  sessItem && sessItem.deferred === 30,
  'sessions 的 deferred 要报 30（留到下一轮）',
  sessItem ? 'deferred=' + sessItem.deferred : 'missing',
);
ok(
  sessItem && !!sessItem.note && sessItem.note.includes('配额'),
  'sessions 要有说明「配额已用完」',
  sessItem ? String(sessItem.note) : 'missing',
);

/* dry-run 一个文件都不许动 */
ok(fs.existsSync(sessFiles[0]), 'dryRun 时 sessions 文件原封不动');

/* ═══════════════════════════════════════════════════════════
 * 2. dryRun 绝不删东西
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[2] dryRun 不动一个字');
const rDry = await mod.runMaintenance({ days: 2, maxFiles: 1000, dryRun: true });
ok(rDry.packed === 0 && rDry.failed === 0, 'dryRun 的 packed/failed 都是 0');
const remainingMem = (await fsp.readdir(path.join(stateDir, 'memory', '.trash'))).filter((f) => f.endsWith('.md'));
ok(remainingMem.length === 30, 'memory 的 30 个文件还在', '还剩 ' + remainingMem.length);
ok(!fs.existsSync(path.join(stateDir, 'memory', '.trash', '_packed')), 'dryRun 没生成 _packed 目录');

/* ═══════════════════════════════════════════════════════════
 * 3. 真跑：打包成功才删；包能还原出原文
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[3] 真跑 —— 打包成功才删，且可还原');
const rReal = await mod.runMaintenance({ days: 2, maxFiles: 1000 });
ok(rReal.packed === 60, '两个目录 60 个全部打包', 'packed=' + rReal.packed);
ok(rReal.failed === 0, 'failed 必须是 0（第一版这里报过 2951 假失败）', 'failed=' + rReal.failed);

const packedDir = path.join(stateDir, 'memory', '.trash', '_packed');
ok(fs.existsSync(packedDir), 'memory 的 _packed 目录存在');
const gzs = fs.existsSync(packedDir) ? fs.readdirSync(packedDir).filter((f) => f.endsWith('.jsonl.gz')) : [];
ok(gzs.length >= 1, '至少打出一个 .jsonl.gz', '实际 ' + gzs.length);
ok(!gzs.some((f) => f.includes('.tmp-')), '没有残留 .tmp 半成品');

const leftMem = (await fsp.readdir(path.join(stateDir, 'memory', '.trash'))).filter((f) => f.endsWith('.md'));
const leftSess = (await fsp.readdir(path.join(stateDir, 'sessions', '.trash'))).filter((f) => f.endsWith('.md'));
ok(leftMem.length === 0, 'memory 过期文件已清空', '还剩 ' + leftMem.length);
ok(leftSess.length === 0, 'sessions 过期文件已清空', '还剩 ' + leftSess.length);

/* 包必须能解开，且每行是合法 JSON、带 path + text */
if (gzs.length) {
  const zlib = await import('node:zlib');
  const raw = zlib.gunzipSync(fs.readFileSync(path.join(packedDir, gzs[0]))).toString('utf8');
  const rows = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  ok(rows.length > 0, '包里有内容', 'rows=' + rows.length);
  ok(rows.every((r) => typeof r.path === 'string' && typeof r.text === 'string'),
    '每行都有 path 和 text（能还原）');
  ok(rows.some((r) => r.text.includes('xxxxxxxx')), '正文确实被完整存进去了（不是空壳）');
}

/* ═══════════════════════════════════════════════════════════
 * 4. 保护期内的文件不许碰
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[4] 保护期内不许碰');
await fsp.rm(path.join(stateDir, 'memory', '.trash'), { recursive: true, force: true });
await fsp.rm(path.join(stateDir, 'sessions', '.trash'), { recursive: true, force: true });
const fresh = await mkTrash('memory/.trash', 10, 0.5);   // 半天前
const rFresh = await mod.runMaintenance({ days: 2, maxFiles: 1000 });
ok(rFresh.packed === 0, '半天的文件不打包', 'packed=' + rFresh.packed);
ok(fresh.every((p) => fs.existsSync(p)), '10 个新文件全在原地');

/* 老文件 + 新文件混着：只动老的 */
const older = await mkTrash('memory/.trash', 5, 5);
const rMix = await mod.runMaintenance({ days: 2, maxFiles: 1000 });
ok(rMix.packed === 5, '只打包 5 个老的', 'packed=' + rMix.packed);
ok(fresh.every((p) => fs.existsSync(p)), '新的 10 个仍然不动');
ok(older.every((p) => !fs.existsSync(p)), '老的 5 个已清');

/* ═══════════════════════════════════════════════════════════
 * 5. .gz 不许被打包（防止压垃圾）
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[5] 已打包的 .gz 不再碰');
const gzDir = path.join(stateDir, 'memory', '.trash', '_packed');
const gzBefore = fs.existsSync(gzDir) ? fs.readdirSync(gzDir).filter((f) => f.endsWith('.gz')) : [];
await fsp.mkdir(gzDir, { recursive: true });
const fakeGz = path.join(gzDir, 'old-thing.jsonl.gz');
await fsp.writeFile(fakeGz, 'not really gzip but old');
const t = new Date(Date.now() - 30 * 86400000);
await fsp.utimes(fakeGz, t, t);
await mod.runMaintenance({ days: 2, maxFiles: 1000 });
ok(fs.existsSync(fakeGz), '老 .gz 原地不动（不被二次打包）');
ok(!fs.readdirSync(gzDir).some((f) => f.endsWith('.tmp-')), '没有 .tmp 残留');

/* ═══════════════════════════════════════════════════════════
 * 6. 绝不碰 memory/ 和 sessions/ 本体
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[6] 本体一个字都不许动');
const memBody = path.join(stateDir, 'memory', 'real-memory.md');
const sessBody = path.join(stateDir, 'sessions', 'abc123.json');
await fsp.mkdir(path.dirname(memBody), { recursive: true });
await fsp.mkdir(path.dirname(sessBody), { recursive: true });
await fsp.writeFile(memBody, '# 主人的记忆本');
await fsp.writeFile(sessBody, '{"id":"abc123"}');
await fsp.utimes(memBody, t, t);
await fsp.utimes(sessBody, t, t);
await mod.runMaintenance({ days: 2, maxFiles: 1000 });
ok(fs.existsSync(memBody), 'memory/*.md 本体还在');
ok(fs.readFileSync(memBody, 'utf8') === '# 主人的记忆本', 'memory 内容一字未改');
ok(fs.existsSync(sessBody), 'sessions/*.json 本体还在');

/* ═══════════════════════════════════════════════════════════
 * 7. 递归子目录也要清（_orphans-* 那种）
 * ═══════════════════════════════════════════════════════════ */
console.log('\n[7] 递归清子目录');
const sub = path.join(stateDir, 'memory', '.trash', '_orphans-2026-01-01');
await fsp.mkdir(sub, { recursive: true });
const subFile = path.join(sub, 'orphan.md');
await fsp.writeFile(subFile, 'orphan content here aaaaaaaaaa');
await fsp.utimes(subFile, t, t);
await mod.runMaintenance({ days: 2, maxFiles: 1000 });
ok(!fs.existsSync(subFile), '子目录里的孤儿也被清掉了');

/* ═══════════════════════════════════════════════════════════
 * 收尾
 * ═══════════════════════════════════════════════════════════ */
try { await fsp.rm(ISO, { recursive: true, force: true }); } catch {}
ok(!fs.existsSync(ISO), '临时目录已清掉');

console.log('');
if (fails.length) {
  console.log(`\n❌ ${fails.length} 条没过：`);
  for (const f of fails) console.log('   · ' + f);
  process.exit(1);
}
console.log(`✅ 全部通过（${pass} 条）`);

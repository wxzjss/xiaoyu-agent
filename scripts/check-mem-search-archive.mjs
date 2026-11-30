#!/usr/bin/env node
/**
 * 门禁：memory_search 必须搜得到归档。
 *
 * 【这条门禁在防什么】
 *
 * 注入横幅和工具描述都写着「这里只给最近 22 条，共 80 条 —— **更早的用
 * memory_search 查**」。滚动超 80 条时，最旧的会被 `archiveOverflow`
 * 写进 `.state/memory-archive/YYYY-MM-DD.md`。
 *
 * 2026-11-27 之前的实现里，`searchMemory()` 只读 `activeFile()`，
 * **从头到尾没碰过归档目录** —— 也就是说那句话是假的：她照着去查，
 * 永远查不到。真数据佐证：本子滚动区 59 条 + 归档 49 条，那 49 条
 * 对 memory_search 完全不可见。
 *
 * 【为什么必须盯"最老那条能搜到"，而不是盯"代码里有没有 readdir"】
 *
 * 代码里加个 readdir 太容易了，加完之后能不能真搜出来是另一回事
 * （路径拼错、正则没匹配上、按天数窗口筛掉了、排序把老的挤到 limit 外……）。
 * 所以主打断言一律走**端到端行为**：造 100 条 → 让前 20 条滚进归档 →
 * 搜第 1 条，必须搜得到。
 */
import { mkdirSync, rmSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Windows 上绝对路径直接 import 会报 ERR_UNSUPPORTED_ESM_URL_SCHEME，必须转成 file:// */
const url = (p) => pathToFileURL(p).href;

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TMP = join(ROOT, '.tmp-gate-mem-archive');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
process.env.MINI_AGENT_DATA = TMP;

let pass = 0;
let fail = 0;
const t = {
  ok(cond, msg, detail) {
    if (cond) { pass += 1; console.log('  ✓ ' + msg); }
    else { fail += 1; console.log('  ✗ ' + msg + (detail ? '  ← ' + detail : '')); }
  },
};

const { config } = await import(url(join(ROOT, 'src/config.mjs')));

// ---------------------------------------------------------------- 0 隔离自检
/**
 * 【先确认隔离真的生效·MEMORY 第 8 条】
 * 隔离写错一次就会往主人真实目录写假清单。判据不是「设了环境变量」，
 * 而是「dataDir 真的指到 tmp」。
 */
const isolated = String(config.dataDir).replace(/\\/g, '/').toLowerCase()
  .includes('.tmp-gate-mem-archive');
console.log('\n[隔离] dataDir =', config.dataDir);
if (!isolated) {
  console.error('!! 隔离没生效，拒绝往下跑（会污染真实记忆本）');
  process.exit(2);
}
console.log('[隔离] ✓ 指向临时目录\n');

const mem = await import(url(join(ROOT, 'src/my-memory.mjs')));
/* 【2026-11-30 修·和 check-mem-inject-budget 同一处问题】
 * 原来写死 `C:/Users/35453/AppData/Roaming/…/data/.state`。这是**防护**断言
 * （验「跑完真实归档目录没多文件」），不能删；但写死会让换机后静默失效。
 * 改成从 `XIAOYU_REAL_DATA` 现拿，没有就跳过（不装绿）。 */
const REAL_STATE = process.env.XIAOYU_REAL_DATA ? join(process.env.XIAOYU_REAL_DATA, '.state') : '';
const realFile = REAL_STATE ? join(REAL_STATE, 'my-memory.md') : '';
const realBefore = realFile && existsSync(realFile) ? statSync(realFile).mtimeMs : 0;
const realArchBefore = REAL_STATE && existsSync(join(REAL_STATE, 'memory-archive'))
  ? readdirSync(join(REAL_STATE, 'memory-archive')).length : -1;

// ---------------------------------------------------------------- 1 造 100 条
console.log('【一】造 100 条，前 20 条必须滚进归档');
for (let i = 1; i <= 100; i += 1) {
  mem.appendRolling('第' + i + '条 GATEZQ' + String(i).padStart(3, '0') + ' 这件事');
}
const memFile = mem.memoryPath();
const info = mem.memoryInfo();
t.ok(info.totalRoll === 80, '① 库里滚动区恰好 80 条（TURN_LIMIT）', '实际 ' + info.totalRoll);
t.ok(info.keptRoll === 22, '② 注入侧恰好 22 条（INJECT_ROLL，设计如此不算缺陷）', '实际 ' + info.keptRoll);

const archDir = join(config.dataDir, '.state', 'memory-archive');
const archFiles = existsSync(archDir) ? readdirSync(archDir) : [];
t.ok(archFiles.length > 0, '③ 归档目录真的生成了文件', '目录里 ' + archFiles.length + ' 个');

let archText = '';
for (const f of archFiles) archText += readFileSync(join(archDir, f), 'utf8');
t.ok(archText.includes('GATEZQ001'), '④ 第 1 条确实在归档文件里（前提成立，不然下面等于白测）');
t.ok(archText.includes('GATEZQ020'), '⑤ 第 20 条确实在归档文件里');
t.ok(!archText.includes('GATEZQ021'), '⑥ 第 21 条不该在归档里（边界对齐）');

// ---------------------------------------------------------------- 2 核心：搜得到
console.log('\n【二】核心断言：归档里的最老那条必须能搜到');
const h1 = mem.searchMemory('GATEZQ001');
t.ok(h1.length >= 1, '⑦ ★搜第 1 条（已滚进归档）必须搜得到 —— 这是本条门禁的主断言', '实际 ' + h1.length + ' 条');
t.ok(h1.some((x) => String(x.text).includes('GATEZQ001')), '⑧ 而且命中的确实是那一条', JSON.stringify(h1[0] || {}).slice(0, 120));
t.ok(h1.some((x) => /归档/.test(String(x.kind))), '⑨ 命中要标出来自归档（她才知道这是老记录，不是刚记的）',
  'kind = ' + (h1[0] ? h1[0].kind : '无'));

const h20 = mem.searchMemory('GATEZQ020');
t.ok(h20.length >= 1, '⑩ 第 20 条（归档里最新那条边界）也要搜得到', '实际 ' + h20.length + ' 条');

// ---------------------------------------------------------------- 3 本子里的还正常
console.log('\n【三】本子里的不能被改坏');
const h100 = mem.searchMemory('GATEZQ100');
t.ok(h100.length >= 1, '⑪ 本子里最新那条照常搜得到', '实际 ' + h100.length + ' 条');
t.ok(h100.some((x) => !/归档/.test(String(x.kind))), '⑫ 本子里的不该被错标成归档');

const h50 = mem.searchMemory('GATEZQ050');
t.ok(h50.length >= 1, '⑬ 中间那条（在本子里）搜得到', '实际 ' + h50.length + ' 条');

// ---------------------------------------------------------------- 4 边界
console.log('\n【四】边界');
t.ok(mem.searchMemory('').length === 0, '⑭ 空查询返回空（不许把整本倒出来）');
t.ok(mem.searchMemory('   ').length === 0, '⑮ 纯空白查询也返回空');
t.ok(mem.searchMemory('这个肯定不存在ZZZZQQ').length === 0, '⑯ 无命中返回空');
t.ok(mem.searchMemory('GATEZQ001', 1).length === 1, '⑰ limit 生效');
t.ok(mem.searchMemory('GATEZQ001', 999).length <= 30, '⑱ limit 有上限（不许一次倒 30 条以上）');

// ---------------------------------------------------------------- 5 跨本子
console.log('\n【五】跨本子（换过人设后旧本也该搜得到）');
const stateDir = join(config.dataDir, '.state');
mkdirSync(join(stateDir, 'my-memory'), { recursive: true });
writeFileSync(join(stateDir, 'my-memory', '别的人设-gate1.md'),
  '# 小鱼的记忆\n\n# 固定记忆\n\n- 2026-10-01 另一本里记的 GATEOTHER 规矩\n\n# 滚动摘要\n\n'
  + '- R0001 [2026-10-01 10:00] 摘要：另一本的 GATEOTHER 条目\n', 'utf8');
const ho = mem.searchMemory('GATEOTHER');
t.ok(ho.length >= 1, '⑲ ★其它人设本子里的记忆也要搜得到（换人设不该等于失忆）', '实际 ' + ho.length + ' 条');
t.ok(ho.some((x) => /别的人设/.test(String(x.kind))), '⑳ 跨本命重要标出是哪一本',
  'kind = ' + (ho[0] ? ho[0].kind : '无'));

// ---------------------------------------------------------------- 6 天数窗口与性能
console.log('\n【六】归档只读最近窗口，且不许扫太慢');
for (let d = 0; d < 30; d += 1) {
  const day = '2026-08-' + String(d + 1).padStart(2, '0');
  const lines = ['# 记忆归档 · ' + day, ''];
  for (let i = 0; i < 300; i += 1) {
    lines.push('- R' + String(i).padStart(4, '0') + ' [2026-08-01] 摘要：第' + i + '条 BULK' + d);
  }
  writeFileSync(join(archDir, day + '.md'), lines.join('\n') + '\n', 'utf8');
}
writeFileSync(join(archDir, '2019-01-01.md'),
  '# 记忆归档 · 2019-01-01\n\n- R0001 [2019-01-01] 摘要：很久以前的 OLDONLY\n', 'utf8');

const t0 = Date.now();
const bulk = mem.searchMemory('BULK7');
const dt = Date.now() - t0;
t.ok(bulk.length >= 1, '㉑ 大批归档里也搜得到', '实际 ' + bulk.length + ' 条');
t.ok(dt < 1500, '㉒ 9000 条归档搜一次要够快（<1.5s）', dt + 'ms');

/**
 * 【㉓ 这一条以前是反着写的，是假指针的第五次】
 *
 * 旧断言：「超出天数窗口的超老归档不读 —— 这是有意的取舍，不是 bug」，
 * 守的是 `ARCHIVE_SCAN_DAYS = 30` 只扫最近 30 个归档文件。
 *
 * 可归档横幅对她说的是「更早的用 memory_search 查」——
 * **横幅承诺能力，实现只扫 30 天**，两个多月前的记忆就是这么"查得到"却查不到的。
 * 实测（修之前）：造 60 天归档，第 1/5/30 天全部 0 条，第 31 天才命中。
 *
 * 现在改成两段式：热段（最近 30 天）没命中才往前补扫冷段（最多 600 个文件）。
 * 下面是新的正确语义 —— 老归档必须搜得到，同时不许慢。
 */
const tOld = Date.now();
const old1 = mem.searchMemory('OLDONLY');
const dtOld = Date.now() - tOld;
t.ok(old1.length >= 1,
  '㉓ ★超出 30 天窗口的超老归档也要搜得到（横幅说"更早的用 memory_search 查"，就得真能查）',
  '实际 ' + old1.length + ' 条 —— 0 条等于横幅在说假话');
t.ok(old1.some((x) => String(x.text).includes('OLDONLY')), '㉓b 命中的确实是那条老归档');
t.ok(old1.some((x) => /归档/.test(String(x.kind))), '㉓c 老归档命中也得标出来自归档',
  'kind = ' + (old1[0] ? old1[0].kind : '无'));
t.ok(dtOld < 1500, '㉓d 补扫冷段也不许太慢（<1.5s）', dtOld + 'ms');

// ---------------------------------------------------------------- 8 详细区被挤出去也得进归档
/**
 * 【这一组防的是第二个"隐式丢失"】
 *
 * `memory_add` 有个可选 `detail` 参数，工具描述对她说「想留得更细一点就写在这儿」。
 * 但详细区只留 `DETAIL_LIMIT(5)` 条 —— 第 6 轮开始时最老那条被 `slice` 直接砍掉，
 * **不进归档、也搜不到**。摘要还在、细节没了，而且没有任何提示。
 *
 * 实测（修之前）：12 轮之后第 1~7 轮的 detail 搜出来全是 0 条，而摘要条条都在。
 * 她照那句话写了细节，过 6 轮就再也翻不到 —— 跟"假指针"是同一个病：
 * **以为记下了，其实只剩一句摘要。**
 */
console.log('\n【八】详细区被挤出 DETAIL_LIMIT 的，也必须能在归档里搜到');
const TMP2 = join(ROOT, '.tmp-gate-mem-detail');
rmSync(TMP2, { recursive: true, force: true });
mkdirSync(TMP2, { recursive: true });

/* 用子进程重开一个干净数据目录 —— 同一个进程里 config 已经定死了，换不了 dataDir */
const { execFileSync } = await import('node:child_process');
const subScript = `
import { mkdirSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = ${JSON.stringify(ROOT)};
const TMP = ${JSON.stringify(TMP2)};
process.env.MINI_AGENT_DATA = TMP;
const { config } = await import(pathToFileURL(join(ROOT, 'src/config.mjs')).href);
const mem = await import(pathToFileURL(join(ROOT, 'src/my-memory.mjs')).href);
const out = { ok: true };
for (let i = 1; i <= 12; i += 1) {
  mem.appendRolling('第' + i + '轮摘要 DTL' + String(i).padStart(2, '0'),
    { detail: '第' + i + '轮独特细节 DETAILDETAIL' + String(i).padStart(2, '0') });
}
out.hits = [];
for (const i of [1, 4, 7, 8, 12]) {
  const tag = 'DETAILDETAIL' + String(i).padStart(2, '0');
  out.hits.push({ i, n: mem.searchMemory(tag).length });
}
const archDir = join(config.dataDir, '.state', 'memory-archive');
out.archText = '';
if (existsSync(archDir)) for (const f of readdirSync(archDir)) out.archText += readFileSync(join(archDir, f), 'utf8');
out.detailLimit = mem.DETAIL_LIMIT;
out.memRaw = readFileSync(mem.memoryPath(), 'utf8');
console.log(JSON.stringify(out));
`;
let subOut = null;
try {
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', subScript], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  });
  subOut = JSON.parse(String(raw).trim().split('\n').pop());
} catch (e) {
  t.ok(false, '㉖ 子进程没跑起来（下面几条无从判断）', String((e && e.message) || e).slice(0, 200));
}
if (subOut) {
  t.ok(subOut.detailLimit === 5, '㉖ 前提：DETAIL_LIMIT 确实是 5', String(subOut.detailLimit));
  t.ok(!subOut.memRaw.includes('DETAILDETAIL01'),
    '㉗ 前提：第 1 轮 detail 确实已被挤出详细区（不然下面等于白测）');
  t.ok(subOut.memRaw.includes('DETAILDETAIL12'),
    '㉘ 对照：最新那轮 detail 还在详细区里');

  for (const h of subOut.hits) {
    const tag = 'DETAILDETAIL' + String(h.i).padStart(2, '0');
    const gone = h.i <= 7;
    t.ok(h.n >= 1,
      (gone ? '㉙ ★' : '㉚ ') + '第 ' + h.i + ' 轮 detail（' + tag + '，'
      + (gone ? '已被挤出去' : '还在详细区') + '）必须搜得到',
      '实际 ' + h.n + ' 条');
  }

  t.ok(subOut.archText.includes('DETAILDETAIL01'),
    '㉛ 被挤出去的 detail 要真的落进归档文件（不是只让搜索函数假装能查）');
}
rmSync(TMP2, { recursive: true, force: true });

// ---------------------------------------------------------------- 9b 归档里的裸行也得搜得到
/**
 * 【2026-11-28 第七处·写进归档了却搜不出来】
 *
 * 上面 ㉖~㉛ 只测了 `appendRolling` 那条路 —— 它写详细区时自带 `- R0001 [时间] ` 前缀，
 * 归档里形状规整，所以一直是绿的。
 *
 * 可 `splitDetailOverflow` 挤出来的详细区行是**原样搬**进归档的。
 * 详细区出现裸行（没有 `- `）是常事：主人手工编辑本子、别的会话整文件写回把格式冲掉、
 * 老版本写入后格式改过。而搜索的行过滤只认 `- ` 开头两种形状 →
 * **归档文件里逐字节都有，`memory_search` 返回 0 条**。
 *
 * 比根本没写进去更坏：归档索引写着（N 条），看着像"记着了"。
 *
 * 这里守两条：①新写进去的裸行要补成列表项；②存量裸行（修复前落进去的）也要能搜到。
 */
const TBARE = join(ROOT, '.tmp-gate-mem-bare');
rmSync(TBARE, { recursive: true, force: true });
mkdirSync(TBARE, { recursive: true });
const bareScript = `
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = ${JSON.stringify(ROOT)};
const TMP = ${JSON.stringify(TBARE)};
process.env.MINI_AGENT_DATA = TMP;
const { config } = await import(pathToFileURL(join(ROOT, 'src/config.mjs')).href);
const mem = await import(pathToFileURL(join(ROOT, 'src/my-memory.mjs')).href);
const st = join(config.dataDir, '.state');
const ad = join(st, 'memory-archive');
mkdirSync(ad, { recursive: true });
const out = { ok: true };

/* 存量归档：模拟修复前落进去的裸行 */
writeFileSync(join(ad, '2026-09-01.md'),
  ['# 记忆归档 · 2026-09-01', '',
   '- R0001 [2026-09-01 10:00] 摘要：正常老行 BAREOK01',
   '老版本写进来的裸行 BAREBARE02',
   '> 引用块 BAR EQUOTE03',
   '# 标题行 BAREHEAD04'].join('\\n'), 'utf8');

/* 写入口：详细区混裸行，压爆预算让它被挤进归档 */
const detail = [
  '- R0001 [2026-11-01 10:00] 带前缀 NEWDET01',
  'R0002 没有前缀的裸行 NEWDET02',
  '纯文字一行 NEWDET03',
  '- R0004 [2026-11-01 10:00] 带前缀 NEWDET04',
  '- R0005 [2026-11-01 10:00] 带前缀 NEWDET05',
  '- R0006 [2026-11-01 10:00] 带前缀 NEWDET06',
  '- R0007 [2026-11-01 10:00] 带前缀 NEWDET07',
  '- R0008 [2026-11-01 10:00] 带前缀 NEWDET08',
];
writeFileSync(mem.memoryPath(), [
  '# 固定记忆（永久保留）', '', '## 待办', '- 干活', '',
  '# 滚动摘要（最多 80 条）', '',
  ...Array.from({ length: 80 }, (_, i) => '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 00:00] 摘要：第' + (i + 1) + '条'),
  '', '# 最近详细区（最近 5 轮写细一点，不占上面的名额）', '', detail.join('\\n'), '',
  '# 归档索引', '', '（暂无）', ''].join('\\n'), 'utf8');

mem.composeMemory(4000);

let archAll = '';
for (const f of readdirSync(ad)) archAll += readFileSync(join(ad, f), 'utf8');

out.newArch = archAll.includes('NEWDET02') ? '有' : '无';
out.newHit = mem.searchMemory('NEWDET02').length;
out.newHit3 = mem.searchMemory('NEWDET03').length;
out.newHit1 = mem.searchMemory('NEWDET01').length;
out.oldBare = mem.searchMemory('BAREBARE02').length;
out.oldOk = mem.searchMemory('BAREOK01').length;
out.oldQuote = mem.searchMemory('BAREQUOTE03').length;
out.oldHead = mem.searchMemory('BAREHEAD04').length;
/* 归档里裸行是否被补成列表项（看 NEWDET02 那一行的样子） */
const m = /^(.*NEWDET02.*)$/m.exec(archAll);
out.newLine = m ? m[1] : '';
console.log(JSON.stringify(out));
`;
let bare = null;
try {
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', bareScript], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  });
  bare = JSON.parse(String(raw).trim().split('\n').pop());
} catch (e) {
  /* 把子进程的 stderr 也打出来 —— 只打 e.message 会被「Command failed」吞掉真因 */
  const errTxt = String((e && (e.stderr || e.message)) || e).replace(/\s+/g, ' ').slice(0, 400);
  t.ok(false, '㉛b 裸行子进程没跑起来', errTxt);
}
if (bare) {
  t.ok(bare.newArch === '有', '㉛c 前提：裸行确实被挤进归档了（不然下面等于白测）', '归档里 = ' + bare.newArch);
  t.ok(bare.newLine.trim().startsWith('- '),
    '㉛d ★写进归档的裸行要补成列表项（存的时候就存整齐）', '实际 = ' + JSON.stringify(bare.newLine));
  t.ok(bare.newHit >= 1, '㉛e ★裸行被挤进归档后必须搜得到', '实际 ' + bare.newHit + ' 条');
  t.ok(bare.newHit3 >= 1, '㉛f ★纯文字行同理（连 R 编号都没有的）', '实际 ' + bare.newHit3 + ' 条');
  t.ok(bare.newHit1 >= 1, '㉛g 对照：带前缀的那行照常搜得到', '实际 ' + bare.newHit1 + ' 条');
  t.ok(bare.oldBare >= 1,
    '㉛h ★存量归档里的裸行也要搜得到（修复前落进去的，不能只修新数据）', '实际 ' + bare.oldBare + ' 条');
  t.ok(bare.oldOk >= 1, '㉛i 对照：存量正常行照常搜得到', '实际 ' + bare.oldOk + ' 条');
  t.ok(bare.oldQuote === 0 && bare.oldHead === 0,
    '㉛j 引用块和标题行仍然跳过（放宽不等于把整份文件倒出来）',
    '引用 ' + bare.oldQuote + ' 条 / 标题 ' + bare.oldHead + ' 条');
}
rmSync(TBARE, { recursive: true, force: true });

// ---------------------------------------------------------------- 10 composeMemory 挤掉 detail 也不许丢
/**
 * 【第三轮严检抓到的第三个隐式丢失，同一族】
 *
 * `composeMemory` 超字数时有两圈挤：
 *   ① `while (keptRoll…) { evicted.push(keptRoll[0]); keptRoll = keptRoll.slice(1) }` — 进归档 ✓
 *   ② `while (keptDetail…) { keptDetail = keptDetail.slice(1) }` — **裸 slice，直接蒸发** ✗
 *
 * 实测（造 80 条 + 最后 5 轮带 3000 字 detail + 固定区压爆）：调一次
 * composeMemory → FE76/FE77 的 detail 正文**本子没有、归档没有、搜不到**。
 * 摘要还在，细节没了，没有任何提示。
 *
 * 【第一版探针是假通过 —— 这个教训必须记在这儿】
 * 它判的是「tag 还在不在」。可摘要行和 detail 行**共用同一个 R 编号**，
 * tag 出现在磁盘上完全可能是"摘要还在、detail 早没了"。
 * 判据必须判 detail **独有的正文**。这跟 MEMORY 第 17 条同源：
 * 判据要钉危害本身，不要钉一个顺带还在的痕迹。
 */
console.log('\n【十】composeMemory 因字数挤掉 detail，也不许凭空消失');
const TMP3 = join(ROOT, '.tmp-gate-mem-cmdetail');
rmSync(TMP3, { recursive: true, force: true });
mkdirSync(TMP3, { recursive: true });

const subScript2 = `
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = ${JSON.stringify(ROOT)};
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP3)};
const { config } = await import(pathToFileURL(join(ROOT, 'src/config.mjs')).href);
const mem = await import(pathToFileURL(join(ROOT, 'src/my-memory.mjs')).href);
const RE = (n) => 'CXDET' + String(n).padStart(2, '0');
/** detail 独有的正文签名：摘要行里绝不会出现这一串 */
const sig = (i) => '细 ' + RE(i) + ' ' + 'D'.repeat(200);

for (let i = 1; i <= 80; i += 1) {
  mem.appendRolling('第' + i + '轮 ' + RE(i),
    i > 75 ? { detail: '细 ' + RE(i) + ' ' + 'D'.repeat(3000) } : {});
}
const before = readFileSync(mem.memoryPath(), 'utf8');
mem.appendFixed('任务目标', Array.from({ length: 200 }, () => '- 填充 ' + 'x'.repeat(80)).join('\\n'));
const r = mem.composeMemory();
const after = readFileSync(mem.memoryPath(), 'utf8');
const archDir = join(config.dataDir, '.state', 'memory-archive');
let arch = '';
if (existsSync(archDir)) for (const f of readdirSync(archDir)) arch += readFileSync(join(archDir, f), 'utf8');

const out = { beforeHas: [], result: { evicted: r.evicted, evictedDetail: r.evictedDetail }, rows: [] };
for (let i = 76; i <= 80; i += 1) {
  out.beforeHas.push(before.includes(sig(i)));
  const inMem = after.includes(sig(i));
  const inArch = arch.includes(sig(i));
  const searchable = mem.searchMemory('细 ' + RE(i)).some((h) => String(h.text).includes(sig(i)));
  out.rows.push({ i, inMem, inArch, searchable });
}
out.movedOutOfMem = out.rows.filter((x) => !x.inMem).length;
console.log(JSON.stringify(out));
`;
let sub2 = null;
try {
  const raw2 = execFileSync(process.execPath, ['--input-type=module', '-e', subScript2], {
    cwd: ROOT, encoding: 'utf8', timeout: 90000,
  });
  sub2 = JSON.parse(String(raw2).trim().split('\n').pop());
} catch (e) {
  t.ok(false, '㉜ 子进程没跑起来（本条无从判断）', String((e && e.message) || e).slice(0, 200));
}
if (sub2) {
  t.ok(sub2.beforeHas.every(Boolean),
    '㉜ 前提：压爆之前 5 条 detail 确实都在本子里（不然等于白测）',
    JSON.stringify(sub2.beforeHas));
  t.ok(sub2.movedOutOfMem > 0,
    '㉝ 前提：这次确实把 detail 挤出去了（不然测不到那条路）',
    '挤出 ' + sub2.movedOutOfMem + ' 条');

  for (const row of sub2.rows) {
    if (row.inMem) continue;
    const where = row.inArch ? '归档' : (row.searchable ? '搜索' : '**哪都没有**');
    t.ok(row.inArch && row.searchable,
      '㉞ ★被挤掉的 detail（第 ' + row.i + ' 轮）正文必须还找得回来',
      '本子=否 归档=' + row.inArch + ' 搜得=' + row.searchable + ' → ' + where);
  }
}
rmSync(TMP3, { recursive: true, force: true });

// ---------------------------------------------------------------- 9 真实目录没被碰
console.log('\n【九】真实数据目录必须毫发无伤');
if (!REAL_STATE || realArchBefore < 0) {
  console.log('  （没有 XIAOYU_REAL_DATA 或真实 .state，跳过 —— 不装绿）');
} else {
  const realAfter = existsSync(realFile) ? statSync(realFile).mtimeMs : 0;
  const realArchAfter = existsSync(join(REAL_STATE, 'memory-archive'))
    ? readdirSync(join(REAL_STATE, 'memory-archive')).length : 0;
  t.ok(realBefore === realAfter, '㉔ 真实 my-memory.md 没被改过');
  t.ok(realArchBefore === realArchAfter, '㉕ 真实 memory-archive 没多出文件',
    realArchBefore + ' → ' + realArchAfter);
}

/* 【2026-11-30 修·清理失败不许把整条门禁带红，也不许静默】
 *
 * 本机 `fs.rmSync` 被 sandbox 的 node-safe-delete-shim 换成了「丢回收站」，
 * 一次删 58 个条目会撞 `SAFE_DELETE_BULK_CONFIRM_REQUIRED`（阈值 50）并抛错。
 * 原来这里裸 `rmSync` → 断言全过、进程却非零退出，看着像「门禁挂了」。
 *
 * 两个规矩要同时守：
 *   · 第 4 条：清理失败不许静默 —— 必须打一行日志说清楚删到哪、为什么失败；
 *   · 收尾清理不是被测行为 —— 它失败不该改变门禁结论（上面 fail 才是结论）。
 */
try {
  rmSync(TMP, { recursive: true, force: true });
  if (existsSync(TMP)) console.log('[清理] 目录还在（shim 部分失败）：' + TMP + ' —— 可手动删');
} catch (e) {
  console.log('[清理] 没删干净（不影响上面的结论）：' + TMP);
  console.log('[清理] 原因：' + String((e && e.message) || e).slice(0, 160));
}

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条）\n');
process.exit(fail === 0 ? 0 : 1);

#!/usr/bin/env node
/**
 * check-mem-detail-overflow.mjs — 【详细区超员，一条都不许静默消失】
 *
 * 背景（2026-11-28 严检）：
 *
 * 2026-11-27 修过「滚动区净蒸发 58 条」：写回时只拿注入用的 `keptRoll` 当整本，
 * 前面那段既不在文件也不在归档。同一个形状在**详细区**还剩三处没修，
 * 全是裸 `slice(-DETAIL_LIMIT)`，而且**每一条都是"直接消失"**——
 * 不进归档、`memory_search` 搜不到（搜索只读本子 + 归档）、也没有任何提示。
 *
 * 三处（+ 2026-11-28 收拢的第四处手写实现）：
 *   · `composeMemory()`   —— 超字数写回（最常走，每轮都调）
 *   · `appendFixed()`     —— 钉一条固定事实时顺带重渲染整本
 *   · `mergeMemoryText()` —— 两本合并（`a.detail + b.detail` 最多 10 行）
 *   · `appendRolling()`   —— 每轮写摘要时挤掉最旧的 detail
 *
 * 实测（隔离目录，详细区 8 行独有正文）：
 *   composeMemory    修前：本子 5 行、归档 0 条，**前 3 行永久消失**
 *   appendFixed      修前：本子只剩 marker4~8，**marker1/2/3 既不在本子也不在归档**
 *   mergeMemoryText  修前：新本 8 行全灭、旧本丢 1/2/3
 *
 * 这条门禁钉的四件事：
 *   ① 静态：四条路径都不许再出现裸 `slice(-DETAIL_LIMIT)` 截断
 *   ② 真跑：四条路径各造 8 行超员，**逐条比正文**（不许拿"tag 还在"当通过）
 *   ③ 反向：把实现换回裸 slice，必须变红 —— 否则这条门禁是白写的
 *   ④ 预算兜底：非法 `maxChars`（0 / -5 / null / 字符串）不许写坏本子
 *
 * 跑法：node scripts/check-mem-detail-overflow.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src', 'my-memory.mjs');
const TMPROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'memdetail-'));

let pass = 0;
let fail = 0;
const ok = (cond, msg, detail) => {
  if (cond) { pass += 1; console.log('  ✓ ' + msg); }
  else { fail += 1; console.log('  ✗ ' + msg + (detail ? '  ← ' + detail : '')); }
};

const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

/* ────────────────────────────────────────────────────────────
 * ① 静态：四条路都不许再裸 slice 详细区
 * ──────────────────────────────────────────────────────────── */
console.log('\n【一】静态：详细区截断只许走 splitDetailOverflow');
{
  const src = fs.readFileSync(SRC, 'utf8');
  /**
   * 只数「实际执行到的」裸 slice —— 注释里提到它的不算。
   * 判据：`slice(-DETAIL_LIMIT)` 出现在代码行里（不是 `//` 或 `*` 开头的行）。
   */
  const codeLines = src.split('\n').filter((l) => {
    const t = l.trim();
    return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
  });
  const naked = codeLines.filter((l) => /\.slice\(\s*-?\s*DETAIL_LIMIT/.test(l));
  /* renderMemory 里那一处是「纯渲染函数的最后防线」，允许存在（它只告警不归档），
     但必须是 detailAll 而不是别人传进来的原始字符串 —— 而且只能有它一处。 */
  ok(naked.length <= 1, '① 代码里裸 slice(-DETAIL_LIMIT) 只剩 renderMemory 那一道防线',
    '实际 ' + naked.length + ' 处：' + naked.map((l) => l.trim().slice(0, 70)).join(' | '));

  ok(/function splitDetailOverflow\(/.test(src), '② splitDetailOverflow 存在（唯一截断规则）');
  const calls = (src.match(/splitDetailOverflow\s*\(/g) || []).length;
  ok(calls >= 4, '③ 四条路径都调它（含函数自身定义前至少 4 个调用点）', '实际 ' + calls + ' 次出现');
  ok(!/const isPlainSummaryCopy = \(/.test(src),
    '④ isPlainSummaryCopy 不许再有局部副本（同一件事两份实现是这批 bug 的共同形状）');
}

/* ────────────────────────────────────────────────────────────
 * ② 预算兜底：非法 maxChars 不许写坏本子
 * ──────────────────────────────────────────────────────────── */
console.log('\n【二】预算兜底：composeMemory 收到非法 maxChars 不许写坏本子');
{
  const TMP = fs.mkdtempSync(path.join(TMPROOT, 'budget-'));
  const sub = `
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP)};
const M = await import(pathToFileURL(${JSON.stringify(SRC)}).href);
const st = join(${JSON.stringify(TMP)}, '.state');
mkdirSync(st, { recursive: true });
const f = join(st, 'my-memory.md');
const roll = Array.from({ length: 54 }, (_, i) =>
  '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 00:00] 摘要：第' + (i + 1) + '条').join('\\n');
const seed = () => ['# 固定记忆（永久保留）', '', '## 待办', '- 干活', '',
  '# 滚动摘要（最多 80 条）', '', roll, '', '# 最近详细区（最近 5 轮）', '',
  '- R0054 [2026-11-01 00:00] 细节', '', '# 归档索引', '', '（暂无）', ''].join('\\n');
const cnt = (t) => (t.match(/^- R\\d{4}\\s+\\[/gm) || []).length;
const out = [];
for (const arg of [undefined, '记忆正文', NaN, 0, -5, null, Infinity, 1, 99999]) {
  writeFileSync(f, seed(), 'utf8');
  const before = cnt(readFileSync(f, 'utf8'));
  let text = -1, err = '';
  try { text = M.composeMemory(arg).text.length; } catch (e) { err = String(e && e.message || e); }
  const after = cnt(readFileSync(f, 'utf8'));
  out.push({ arg: String(arg), before, after, text, err });
}
const r2 = (() => { try { return M.composeMemory(12000, 12345).text.length; } catch (e) { return -1; } })();
/* renderMemory 的 roll 传错形状：不许抛错 */
let renderBadRoll = false; let renderBadRollErr = '';
try {
  const out = M.renderMemory({ fixed: '## 待办\\n- x', roll: '- R0001 [t] 单条', detail: '', archive: [] });
  renderBadRoll = typeof out === 'string' && out.length > 0;
} catch (e) { renderBadRollErr = String(e && e.message || e); }
console.log(JSON.stringify({ out, secondArg: r2, MIN: M.MIN_COMPOSE_BUDGET, renderBadRoll, renderBadRollErr }));
`;
  try {
    const raw = execFileSync(process.execPath, ['--input-type=module', '-e', sub],
      { cwd: ROOT, encoding: 'utf8', timeout: 90000 });
    const r = JSON.parse(String(raw).trim().split('\n').pop());
    const bad = r.out.filter((x) => x.after < x.before);
    ok(bad.length === 0, '⑤ ★任何非法预算都不许把本子写少',
      bad.length ? bad.map((x) => '传 ' + x.arg + '：' + x.before + '→' + x.after).join('；') : '');
    ok(r.out.every((x) => x.text > 0), '⑥ 每个非法预算都还能读出一段内容（不是返回空）',
      r.out.filter((x) => !(x.text > 0)).map((x) => '传 ' + x.arg).join(','));
    ok(r.secondArg > 0, '⑦ file 参数传错也要能读（不许静默变成「没有记忆」）', '长度 ' + r.secondArg);
    ok(typeof r.MIN === 'number' && r.MIN >= 3000, '⑧ 有明确的预算下限常量', 'MIN_COMPOSE_BUDGET=' + r.MIN);
    /**
     * 【renderMemory 的 roll 传错形状不许崩】
     * 实测传 `roll: '- R0001 [t] 单条'`（字符串）→ `roll.slice(...).map is not a function`
     * 直接抛错，整份记忆渲染崩掉。detail 早就做过「可能是字符串也可能是数组」的分流，
     * roll 没做 —— 又是「同一件事只修了一份」。
     */
    ok(r.renderBadRoll === true, '⑧b ★renderMemory 收到非数组 roll 不许抛错（按空处理 + 留日志）',
      r.renderBadRoll === true ? '' : ('抛错：' + (r.renderBadRollErr || '')));
  } catch (e) {
    ok(false, '⑤ 子进程没跑起来', String((e && e.message) || e).slice(0, 200));
  }
}

/* ────────────────────────────────────────────────────────────
 * ③ 真跑四条路径：造 8 行超员，逐条比正文
 * ──────────────────────────────────────────────────────────── */
const MARK = (tag, n) => '- R' + String(n).padStart(4, '0') + ' [2026-11-01 00:00] ' + tag + n;
const DETAIL8 = (tag) => Array.from({ length: 8 }, (_, i) => MARK(tag, i + 1)).join('\n');
const ROLL30 = Array.from({ length: 30 }, (_, i) =>
  '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 00:00] 摘要：第' + (i + 1) + '条').join('\n');
const BIGFIXED = '## 用户约束/偏好\n'
  + Array.from({ length: 90 }, (_, i) => ('- 固定第' + i + '条 ').padEnd(60, 'x')).join('\n');

const seedOf = (tag) => ['# 固定记忆（永久保留）', '', BIGFIXED, '',
  '# 滚动摘要（最多 80 条）', '', ROLL30, '',
  '# 最近详细区（最近 5 轮）', '', DETAIL8(tag), '',
  '# 归档索引', '', '（暂无）', ''].join('\n');

/* 判「丢没丢」只认那条独有的正文（tag+序号），不认 R 编号 ——
   摘要行和 detail 行共用同一个 R 编号，光看编号会出现假绿。 */
const grabTag = (txt, tag) => {
  const re = new RegExp(tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)', 'g');
  const s = new Set();
  let m;
  while ((m = re.exec(txt)) !== null) s.add(m[1]);
  return s;
};
const archText = (dir) => {
  try {
    return fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  } catch { return ''; }
};
const findLost = (book, arch, tag) => {
  const a = grabTag(book, tag);
  const b = grabTag(arch, tag);
  return Array.from({ length: 8 }, (_, i) => String(i + 1)).filter((n) => !a.has(n) && !b.has(n));
};

/* ────────────────────────────────────────────────────────────
 * ③b 合并两本时**滚动区**超员也要归档（同形第五处）
 *
 * 这条是修完详细区四处之后「再严检一次」抓到的：
 * `mergeMemoryText` 里 `[...a.roll, ...b.roll].slice(-TURN_LIMIT)` ——
 * 两本各 60 条、合并 120 条、只留 80，**最前面 40 条直接扔掉**，
 * 不进归档、搜索也搜不到。跟详细区那四处是同一个形状。
 * ──────────────────────────────────────────────────────────── */
console.log('\n【三b】合并两本：滚动区超员（120 条 → 80）也必须进归档');
{
  const TMP = fs.mkdtempSync(path.join(TMPROOT, 'merge-roll-'));
  const mkBook = (tag, n) => {
    const roll = Array.from({ length: n }, (_, i) =>
      '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 00:00] 摘要：' + tag + '第' + (i + 1) + '条').join('\n');
    return ['# 固定记忆（永久保留）', '', '## 待办', '- 干活', '',
      '# 滚动摘要（最多 80 条）', '', roll, '',
      '# 最近详细区（最近 5 轮）', '', '- R0001 [2026-11-01 00:00] ' + tag + '细节', '',
      '# 归档索引', '', '（暂无）', ''].join('\n');
  };
  const sub = `
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP)};
const M = await import(pathToFileURL(${JSON.stringify(SRC)}).href);
const st = join(${JSON.stringify(TMP)}, '.state');
mkdirSync(join(st, 'my-memory'), { recursive: true });
const mkBook = ${mkBook.toString()};
const OLD = { id: 'mr-old', name: '滚动旧名' };
const NEW = { id: 'mr-new', name: '滚动新名' };
const from = M.memoryFileFor(OLD), target = M.memoryFileFor(NEW);
writeFileSync(from, mkBook('旧甲', 60), 'utf8');
writeFileSync(target, mkBook('新乙', 60), 'utf8');
const mv = M.moveMemoryOnRename('滚动旧名', NEW);
const book = readFileSync(target, 'utf8');
const rollSec = (book.split('# 滚动摘要')[1] || '').split('# 最近详细区')[0];
let arch = '';
try { for (const f of readdirSync(join(st, 'memory-archive'))) arch += readFileSync(join(st, 'memory-archive', f), 'utf8'); } catch {}
console.log(JSON.stringify({
  merged: !!(mv && mv.merged),
  kept: (rollSec.match(/摘要：/g) || []).length,
  archRoll: (arch.match(/摘要：/g) || []).length,
}));
`;
  try {
    const raw = execFileSync(process.execPath, ['--input-type=module', '-e', sub],
      { cwd: ROOT, encoding: 'utf8', timeout: 90000 });
    const r = JSON.parse(String(raw).trim().split('\n').pop());
    ok(r.merged === true, '⑨b 滚动合并分支确实跑到了', r.merged ? '' : '没走 merge，这条断言没意义');
    ok(r.kept === 80, '⑨c 合并后滚动区留 80 条（TURN_LIMIT）', '实际 ' + r.kept);
    ok(r.kept + r.archRoll === 120,
      '⑨d ★两本各 60 条合并，120 条必须一条不少（本子 ' + r.kept + ' + 归档 ' + r.archRoll + '）',
      (r.kept + r.archRoll) === 120 ? '' : '★蒸发了 ' + (120 - r.kept - r.archRoll) + ' 条');
  } catch (e) {
    ok(false, '⑨b 合并滚动区的子进程没跑起来', String((e && e.message) || e).slice(0, 200));
  }
}

/* 每条路径单独跑一个子进程：模块级常量 / 文件句柄都干净，互不干扰。 */
function runPath(label, body, tag) {
  const TMP = fs.mkdtempSync(path.join(TMPROOT, label + '-'));
  const sub = `
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP)};
const M = await import(pathToFileURL(${JSON.stringify(SRC)}).href);
const st = join(${JSON.stringify(TMP)}, '.state');
mkdirSync(join(st, 'my-memory'), { recursive: true });
${body}
`;
  try {
    const raw = execFileSync(process.execPath, ['--input-type=module', '-e', sub],
      { cwd: ROOT, encoding: 'utf8', timeout: 90000 });
    const r = JSON.parse(String(raw).trim().split('\n').pop());
    const lost = findLost(r.book || '', r.arch || '', tag);
    ok(lost.length === 0, '⑨-' + label + ' 详细区超员 0 丢失（本子留 ' + (r.kept || '-') + '，归档 ' + (r.arcCount ?? '-') + ' 条）',
      lost.length ? '★丢了 ' + lost.join(',') : '');
    return r;
  } catch (e) {
    ok(false, '⑨-' + label + ' 路径没跑起来', String((e && e.message) || e).slice(0, 200));
    return null;
  }
}

console.log('\n【三】四条路径真跑：详细区 8 行超员，逐条比正文');
const TAG_A = '独有A';
runPath('composeMemory', `
const f = join(st, 'my-memory.md');
writeFileSync(f, ${JSON.stringify(seedOf('独有A'))}, 'utf8');
const r = M.composeMemory(M.MIN_COMPOSE_BUDGET);
const book = readFileSync(f, 'utf8');
const arch = (() => { try { return readFileSync(join(st, 'memory-archive', new Date().toISOString().slice(0,10) + '.md'), 'utf8'); } catch { return ''; } })();
const det = (book.split('# 最近详细区')[1] || '').split('# 归档索引')[0];
console.log(JSON.stringify({ book, arch, kept: (det.match(/独有A\\d+/g) || []).length, arcCount: (arch.match(/独有A\\d+/g) || []).length }));
`, TAG_A);

const TAG_B = '独有B';
runPath('appendFixed', `
const f = join(st, 'my-memory.md');
writeFileSync(f, ${JSON.stringify(seedOf('独有B'))}, 'utf8');
M.appendFixed('用户约束/偏好', '钉一条新事实 ' + Date.now());
const book = readFileSync(f, 'utf8');
const arch = (() => { try { return readFileSync(join(st, 'memory-archive', new Date().toISOString().slice(0,10) + '.md'), 'utf8'); } catch { return ''; } })();
const det = (book.split('# 最近详细区')[1] || '').split('# 归档索引')[0];
console.log(JSON.stringify({ book, arch, kept: (det.match(/独有B\\d+/g) || []).length, arcCount: (arch.match(/独有B\\d+/g) || []).length }));
`, TAG_B);

const TAG_C = '独有C';
runPath('mergeMemoryText', `
import { writeFileSync as wf, mkdirSync as md, existsSync as ex } from 'node:fs';
/**
 * 【这条原来假绿】第一版写的是 moveMemoryOnRename('不存在的旧名xyz', WHO) ——
 * 源本子不存在，函数在 existsSync(from) 就直接 return，mergeMemoryText 压根没跑，
 * 本子原样留 8 行、归档 0 条、判"0 丢失"。测的是一条死路。
 *
 * 真改名要：源本子存在 + 目标本子也存在 → 才走 mergeMemoryText。
 * 两本各 8 行，合并后最多 16 行，必须归档 11 行。
 */
const OLD = { id: 'merge-old', name: '旧名字甲' };
const NEW = { id: 'merge-new', name: '新名字乙' };
const from = M.memoryFileFor(OLD);
const target = M.memoryFileFor(NEW);
md(join(st, 'my-memory'), { recursive: true });
wf(from, ${JSON.stringify(seedOf('独有C'))}, 'utf8');
wf(target, ${JSON.stringify(seedOf('独有C'))}, 'utf8');
if (!ex(from) || !ex(target)) throw new Error('两本源本子没造出来');
const mv = M.moveMemoryOnRename('旧名字甲', NEW);
if (!mv || mv.moved !== true || mv.merged !== true) throw new Error('没走合并分支：' + JSON.stringify(mv));
const book = readFileSync(target, 'utf8');
const arch = (() => { try { return readFileSync(join(st, 'memory-archive', new Date().toISOString().slice(0,10) + '.md'), 'utf8'); } catch { return ''; } })();
const det = (book.split('# 最近详细区')[1] || '').split('# 归档索引')[0];
console.log(JSON.stringify({ book, arch, kept: (det.match(/独有C\\d+/g) || []).length, arcCount: (arch.match(/独有C\\d+/g) || []).length }));
`, TAG_C);

const TAG_D = '独有D';
runPath('appendRolling', `
const f = join(st, 'my-memory.md');
writeFileSync(f, ${JSON.stringify(seedOf('独有D'))}, 'utf8');
M.appendRolling('新的一轮摘要');
const book = readFileSync(f, 'utf8');
const arch = (() => { try { return readFileSync(join(st, 'memory-archive', new Date().toISOString().slice(0,10) + '.md'), 'utf8'); } catch { return ''; } })();
const det = (book.split('# 最近详细区')[1] || '').split('# 归档索引')[0];
console.log(JSON.stringify({ book, arch, kept: (det.match(/独有D\\d+/g) || []).length, arcCount: (arch.match(/独有D\\d+/g) || []).length }));
`, TAG_D);

/* ────────────────────────────────────────────────────────────
 * ④ 反向：换回裸 slice，必须变红
 * ──────────────────────────────────────────────────────────── */
console.log('\n【四】反向验证：把实现换回裸截断，门禁必须能抓到');
{
  const src = fs.readFileSync(SRC, 'utf8');
  /**
   * 反向要**每条路径都验**，只验 composeMemory 是不够的 ——
   * 四条路径是四个独立入口，某一个回退了、另三个还对着，
   * 只验一条就发现不了那一个。
   */
  const CASES = [
    {
      label: 'composeMemory',
      needle: 'const _detailTrim = splitDetailOverflow(detailLines, DETAIL_LIMIT);',
      repl: 'const _detailTrim = { kept: detailLines.slice(-DETAIL_LIMIT), overflow: [] };',
      tag: '独有A',
      drive: `M.composeMemory(M.MIN_COMPOSE_BUDGET);
const BOOK = f;`,
      seedTag: '独有A',
    },
    {
      label: 'appendFixed',
      needle: 'const _dt = trimDetailKeepingArchive(detail, DETAIL_LIMIT);',
      repl: 'const _dt = { kept: String(detail ?? "").split("\\n").filter((l) => l.trim() !== "").slice(-DETAIL_LIMIT), overflow: [], hook: null };',
      tag: '独有B',
      drive: `M.appendFixed('用户约束/偏好', '反向钉一条 ' + Date.now());
const BOOK = f;`,
      seedTag: '独有B',
    },
    {
      label: 'mergeMemoryText',
      /**
       * 【必须用正则，不能写字面量】
       * 这个文件在 Windows 上是 **CRLF**（`\r\n`），我照编辑器里看到的写
       * `'...(\n    [a.detail...'` 实参只有 `\n` → 一个字都匹配不上 →
       * ⑩-mergeMemoryText 报「锚点失效」。改成 `\r?\n` 才两边都吃。
       */
      needle: /const _dt = trimDetailKeepingArchive\(\s*\r?\n\s*\[a\.detail, b\.detail\][\s\S]*?\r?\n\s*\);/,
      repl: '  const _dt = { kept: (a.detail + "\\n" + b.detail).split("\\n").filter((l) => l.trim() !== "").slice(-DETAIL_LIMIT), overflow: [], hook: null };',
      tag: '独有C',
      drive: `const OLD = { id: 'rv-old', name: '反向旧名' };
const NEW = { id: 'rv-new', name: '反向新名' };
const from = M.memoryFileFor(OLD); const target = M.memoryFileFor(NEW);
md(join(st, 'my-memory'), { recursive: true });
wf(from, SEED, 'utf8'); wf(target, SEED, 'utf8');
M.moveMemoryOnRename('反向旧名', NEW);
/**
 * 【必须读 target，不是默认那本】
 * 改名合并后本子在 target 路径，默认 my-memory.md 还是最初那份 SEED 原封不动。
 * 第一版这里读默认那本 → 反向版本判"一条没丢"，拿正派留下的旧文件当证据，纯假绿。
 */
const BOOK = target;`,
      seedTag: '独有C',
    },
    {
      label: 'appendRolling',
      needle: '  const _dt = splitDetailOverflow(withNew, DETAIL_LIMIT);',
      repl: '  const _dt = { kept: withNew.slice(-DETAIL_LIMIT), overflow: [] };',
      tag: '独有D',
      drive: `M.appendRolling('反向新的一轮');
const BOOK = f;`,
      seedTag: '独有D',
    },
  ];

  for (const c of CASES) {
    const broken = src.replace(c.needle, c.repl);
    if (broken === src) {
      ok(false, '⑩-' + c.label + ' 反向注入失败：源码里找不到锚点（门禁锚点失效了）',
        c.needle.replace(/\n/g, '\\n').slice(0, 80));
      continue;
    }
    /**
     * 【必须放在 src/ 同目录】坏文件里写的是 `import { config } from './config.mjs'`，
     * 放临时目录会 ERR_MODULE_NOT_FOUND —— 第一版就是这么红的。
     * 用完立刻删，命名加下划线前缀，run-all-checks 不会误当成门禁。
     */
    const BROKEN = path.join(ROOT, 'src', '_broken-check-mem-detail.mjs');
    fs.writeFileSync(BROKEN, broken, 'utf8');
    try {
      const TMP = fs.mkdtempSync(path.join(TMPROOT, 'reverse-' + c.label + '-'));
      const sub = `
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP)};
const M = await import(pathToFileURL(${JSON.stringify(BROKEN)}).href);
const st = join(${JSON.stringify(TMP)}, '.state');
const md = mkdirSync;
const wf = writeFileSync;
mkdirSync(st, { recursive: true });
const SEED = ${JSON.stringify(seedOf(c.seedTag))};
const f = join(st, 'my-memory.md');
writeFileSync(f, SEED, 'utf8');
${c.drive}
/**
 * 【读哪本得听每条路径自己报】
 * 「改名合并」那条路本子会**搬到 target 路径**，默认那本原封不动躺在原处
 * （里面还是最初的 8 行 SEED）。第一版这里写死读默认本子 →
 * 反向版本判"一条没丢"，实际是拿正派的旧文件当证据，纯假绿。
 *
 * 所以约定：每条 drive 末尾必须赋一个 BOOK 常量 = 真正该看的那本。
 */
const book = readFileSync(BOOK, 'utf8');
const arch = (() => { try { return readFileSync(join(st, 'memory-archive', new Date().toISOString().slice(0,10) + '.md'), 'utf8'); } catch { return ''; } })();
console.log(JSON.stringify({ book, arch, bookPath: BOOK }));
`;
      const raw = execFileSync(process.execPath, ['--input-type=module', '-e', sub],
        { cwd: ROOT, encoding: 'utf8', timeout: 90000 });
      const r = JSON.parse(String(raw).trim().split('\n').pop());
      const lost = findLost(r.book, r.arch, c.tag);
      ok(lost.length > 0, '⑩-' + c.label + ' ★反向（裸截断）必须丢东西 —— 丢了才证明门禁钉的是危害',
        lost.length ? '' : '反向版本也一条没丢 → 这条路径的门禁是白写的');
      if (lost.length) console.log('     （' + c.label + ' 反向丢了 ' + lost.join(',') + '，正向没丢 —— 判据有效）');
    } catch (e) {
      ok(false, '⑩ 反向子进程没跑起来', String((e && e.message) || e).slice(0, 200));
    } finally {
      try { fs.rmSync(BROKEN, { force: true }); } catch {}
      // 删完必须核对：本机 rmSync 被 shim 换成「丢回收站」，可能返回成功但文件还在
      if (fs.existsSync(BROKEN)) {
        try { fs.rmSync(BROKEN, { force: true, maxRetries: 3 }); } catch {}
      }
      if (fs.existsSync(BROKEN)) console.log('  [!!] 反向坏文件没删掉：' + BROKEN);
    }
  }
}

/* ────────────────────────────────────────────────────────────
 * 【2026-11-30 加·归档日期口径必须一致】
 *
 * 病根：归档文件是 `memory-archive/<day>.md`，而 `day` 有**两种口径**在同时用 ——
 *   · `appendRolling`      取 `stamp.slice(0,10)`  → **本地**日期
 *   · 另外三条            取 `toISOString()`      → **UTC** 日期
 * 本机 UTC+8，于是本地 00:00~08:00 这 8 小时里两者不同名：同一天被挤出去的记忆
 * 被拆进两个归档文件，索引出现两行、条数各算一半。
 *
 * 怎么露出来的（这就是「偶发」的真相）：全量回归跑到这条时本地 07:46 / UTC 前一日
 * 23:46，门禁照 UTC 日期读文件 → 读不到 → 判「丢了 1,2,3,4」；单独跑时本地 08:13
 * 跟 UTC 同日 → 全绿。**同一条断言在两个时刻给两个答案，就不是偶发。**
 *
 * 这里钉两件事：
 *   ⑦ 静态：所有产出 `archiveOverflow(...)` 的 day 都必须是同一个口径
 *      （源码里不许再出现 `const day = stamp.slice` 这种本地日期）
 *   ⑧ 真跑：把进程时钟伪装成本地 07:00 / UTC 前一日 23:00，
 *      归档必须落进**同一个**文件名，不许分裂
 * ──────────────────────────────────────────────────────────── */
console.log('\n【五】归档日期口径：同一天的归档不许被拆成两个文件');
{
  const src = fs.readFileSync(SRC, 'utf8');
  ok(!/const\s+day\s*=\s*stamp\.slice/.test(src),
    '⑦a 源码里没有 `day = stamp.slice` 这种本地日期口径',
    '还在拿本地日期当归档文件名 —— 本地 0~8 点会跟 UTC 分叉');

  /* 找出所有 archiveOverflow 调用点用的 day 变量，口径必须都是 toISOString */
  const isoCount = (src.match(/toISOString\(\)\.slice\(0,\s*10\)/g) || []).length;
  ok(isoCount >= 1, '⑦b 归档 day 至少有一处走 UTC（toISOString）', '实际 ' + isoCount + ' 处');

  /* ⑧ 真跑：**必须用假时钟**。
   *
   * 【第一次写这条时假绿了，记下来】
   * 最初的版本直接跑 `appendRolling` + `appendFixed`，比两者落点是否同名。
   * 可本机大多数时候「本地日期 == UTC 日期」（只有本地 0~8 点才不同），
   * 于是**即使实现真的用本地日期，两者也同名** —— 断言恒绿，等于没写。
   * 实测：把 `day` 改回 `stamp.slice(0,10)`，这条照样打勾。
   *
   * 正确做法：在子进程里把时钟钉到「本地 06:00」—— 那一刻 UTC 是前一日 22:00，
   * 本地与 UTC **必然**不同日，两种口径的分歧才会显形。
   * 只伪造 `Date`（模块里取时间只走 `new Date()`），不碰 `Date.prototype`。 */
  const TMP2 = fs.mkdtempSync(path.join(TMPROOT, 'dayalign-'));
  const sub = `
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
process.env.MINI_AGENT_DATA = ${JSON.stringify(TMP2)};

/* ── 假时钟：把「现在」钉在本地 06:00（UTC 必然还是前一日 22:00）──
 * 取一个本地 06:00 的绝对时刻：用今天 00:00 本地 + 6 小时。
 * 这样不论跑门禁时是几点，跨日这个前提都成立。 */
const REAL = Date;
const base = new REAL();
base.setHours(6, 0, 0, 0);          // 本地今天 06:00
const FIXED = base.getTime();
class FakeDate extends REAL {
  constructor(...a) { if (a.length === 0) super(FIXED); else super(...a); }
  static now() { return FIXED; }
}
globalThis.Date = FakeDate;

const localDay = (() => { const d = new REAL(FIXED); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); })();
const utcDay = new REAL(FIXED).toISOString().slice(0, 10);
if (localDay === utcDay) {
  /* 跨日前提没造出来 —— 不能假装过了 */
  console.log(JSON.stringify({ fatal: '假时钟没造出跨日：local=' + localDay + ' utc=' + utcDay }));
} else {
const M = await import(pathToFileURL(${JSON.stringify(SRC)}).href);
const st = join(${JSON.stringify(TMP2)}, '.state');
mkdirSync(join(st, 'my-memory'), { recursive: true });

/* 造一本详细区超员的书，走 appendRolling（原来用本地日期） */
const MARK = (t, n) => '- R' + String(n).padStart(4, '0') + ' [2026-11-01 00:00] ' + t + n;
const D8 = Array.from({ length: 8 }, (_, i) => MARK('口径', i + 1)).join('\\n');
const R30 = Array.from({ length: 30 }, (_, i) =>
  '- R' + String(i + 1).padStart(4, '0') + ' [2026-11-01 00:00] 摘要：第' + (i + 1) + '条').join('\\n');
const seed = ['# 固定记忆（永久保留）', '', '## 用户约束/偏好', '- 一条', '',
  '# 滚动摘要（最多 80 条）', '', R30, '',
  '# 最近详细区（最近 5 轮）', '', D8, '',
  '# 归档索引', '', '（暂无）', ''].join('\\n');
writeFileSync(join(st, 'my-memory.md'), seed, 'utf8');
M.appendRolling('走 appendRolling 的一轮');

/* 再走 appendFixed（一直用 UTC 日期）。它也会重渲染整本 → 详细区超员照样归档。
 * 上一版这条假绿了：滚动区没超员、详细区又被 appendRolling 消化干净了，
 * appendFixed 一次归档都没触发 → fixedIn 恒为空 → 「两边都是空」被判相等。
 * 现在再造一本超员的书，保证它确实归档。 */
writeFileSync(join(st, 'my-memory.md'), seed, 'utf8');
M.appendFixed('用户约束/偏好', '钉一条 ' + Date.now());

let files = [];
try { files = readdirSync(join(st, 'memory-archive')).filter((f) => /\\.md$/.test(f)); } catch {}
const detailIn = files.filter((f) => {
  try { return readFileSync(join(st, 'memory-archive', f), 'utf8').includes('口径1'); } catch { return false; }
});
/* 固定区那条**本来就不归档**（固定记忆永久保留，永不被挤）。
 * 要验的是「它顺带重渲染时，详细区溢出也落进同一个归档文件」。
 * 上一版拿「钉一条」去匹配 fixedIn —— 那判断依据本身就是错的，永远匹配不到。 */
const fixedIn = files.filter((f) => {
  try { return readFileSync(join(st, 'memory-archive', f), 'utf8').includes('口径'); } catch { return false; }
});
console.log(JSON.stringify({ files, utcDay, localDay, detailFiles: detailIn, fixedFiles: fixedIn }));
}
`;
  try {
    const raw = execFileSync(process.execPath, ['--input-type=module', '-e', sub],
      { cwd: ROOT, encoding: 'utf8', timeout: 90000 });
    const r = JSON.parse(String(raw).trim().split('\n').pop());
    /* 假时钟没造出跨日 = 这条断言没有意义，必须喊出来，不许静默当绿 */
    ok(!r.fatal, '⑧0 假时钟真的造出了「本地/UTC 不同日」', r.fatal || '');
    ok((r.detailFiles || []).length === 1,
      '⑧a appendRolling 挤出的详细区确实写进了归档文件（只落一处）',
      '落在 ' + JSON.stringify(r.detailFiles || []) + ' 个文件里（应为 1）'
        + '；本地 ' + r.localDay + ' / UTC ' + r.utcDay);
    ok((r.detailFiles || [])[0] === r.utcDay + '.md',
      '⑧b 归档落点就是 UTC 那个文件（跟另外三条路径同一个口径）',
      '落在 ' + JSON.stringify(r.detailFiles) + '，应是 ' + r.utcDay + '.md');
    ok((r.fixedFiles || []).join() === (r.detailFiles || []).join(),
      '⑧c 两条路径（appendRolling / appendFixed）落在同一个归档文件',
      'appendRolling→' + JSON.stringify(r.detailFiles) + '，appendFixed→' + JSON.stringify(r.fixedFiles));
  } catch (e) {
    ok(false, '⑧ 日期口径子进程跑起来了', String((e && e.message) || e).slice(0, 200));
  }
  try { fs.rmSync(TMP2, { recursive: true, force: true }); } catch {}
  if (fs.existsSync(TMP2)) console.log('  [!!] 日期口径临时目录还在：' + TMP2);
}

/* ── 收尾 ── */
try { fs.rmSync(TMPROOT, { recursive: true, force: true }); } catch (e) {
  console.log('  [!!] 临时目录删除抛错：' + String(e && e.message));
}
if (fs.existsSync(TMPROOT)) console.log('  [!!] 临时目录还在：' + TMPROOT);

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条）\n');
process.exit(fail === 0 ? 0 : 1);
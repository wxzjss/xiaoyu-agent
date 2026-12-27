/**
 * 门禁：read_file 改成 Claude Code 风格的呈现（1.1.41）。
 *
 * 守六件事：
 *   ① formatReadPage：行号「     1→」格式、起始行号正确、末尾空行不多算。
 *   ② 超长单行截到 2000 字并留话；普通行原样。
 *   ③ 真跑 read_file：文本输出带行号；翻页（offset）后行号接着数，不重头来。
 *   ④ 空文件 → 明说空；目录 → 列项 + 提示用 list_dir；二进制 → 明说不是文本。
 *   ⑤ 图片照旧走多模态（返回 images，不变成行号文本）。
 *   ⑥ 源码层：tools.mjs 接了 cc-read.mjs 并且返回用的是 formatReadPage 的 text。
 *
 * 跑法：node scripts/check-cc-read.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('读文件 Claude Code 风格（行号 / 截断 / 目录 / 二进制）');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

const { formatReadPage, looksBinary, READ_LINE_MAX } = await import('../src/cc-read.mjs');
const pick = (r) => {
  const v = (r && typeof r === 'object' && r.output !== undefined) ? r.output : r;
  if (v && typeof v === 'object') return String(v.text ?? v.content ?? '');
  return String(v ?? '');
};
const pickObj = (r) => ((r && typeof r === 'object' && r.output !== undefined) ? r.output : r);

console.log('\n── ① formatReadPage 纯函数 ──');
{
  const r = formatReadPage('alpha\nbeta\ngamma\n', 1);
  t.ok('1a. 行号右对齐 6 位 + →', r.text.startsWith('     1→alpha'), JSON.stringify(r.text.split('\n')[0]));
  t.ok('1b. 三行行号 1/2/3', r.lines === 3 && r.text.includes('     2→beta') && r.text.includes('     3→gamma') && r.endLine === 3);
  t.ok('1c. 末尾换行不多出一个空行号', !/     4→/.test(r.text));

  const r2 = formatReadPage('x\ny', 10);
  t.ok('1d. 起始行号 10 → 第一行就是 10', r2.text.startsWith('    10→x') && r2.text.includes('    11→y') && r2.startLine === 10 && r2.endLine === 11);

  const empty = formatReadPage('', 1);
  t.ok('1e. 空内容给明确提示不是空串', empty.text.includes('空') && empty.lines === 0);

  const long = 'a'.repeat(READ_LINE_MAX + 500);
  const r3 = formatReadPage('short\n' + long + '\nend', 1);
  t.ok('1f. 超长单行被截并留话', r3.truncatedLines === 1 && r3.text.includes('这一行太长') && r3.text.includes('     3→end'));
  t.ok('1g. 截断后该行长度 ≈ 上限 + 提示', r3.text.split('\n')[1].length < READ_LINE_MAX + 100);
}

console.log('\n── ② looksBinary ──');
{
  t.ok('2a. .exe 拓展名判二进制', looksBinary('a.exe', Buffer.from('MZ')) === true);
  t.ok('2b. 带 NUL 的判二进制', looksBinary('data.txt', Buffer.from([1, 2, 0, 3, 0, 4])) === true);
  t.ok('2c. 普通文本不是二进制', looksBinary('a.txt', Buffer.from('hello world\n')) === false);
}

console.log('\n── ③ 真跑 read_file ──');
{
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'xy-ccread-'));
  const txt = path.join(dir, 'a.txt');
  await fsp.writeFile(txt, 'line one\nline two\nline three\n', 'utf8');
  const { runTool } = await import('../src/tools.mjs');

  const full = pick(await runTool('read_file', { path: txt }, '__gate_ccread__'));
  t.ok('3a. 文本输出带行号', full.includes('     1→line one') && full.includes('     3→line three'), full.slice(0, 120));

  const part = pick(await runTool('read_file', { path: txt, offset: 9, limit: 200 }, '__gate_ccread__'));
  t.ok('3b. 从第 2 行第 1 个字符开始读 → 行号从 2 起', part.includes('     2→') && !part.includes('     1→line one'), part.slice(0, 160));

  const emptyF = path.join(dir, 'empty.txt');
  await fsp.writeFile(emptyF, '', 'utf8');
  const e = pick(await runTool('read_file', { path: emptyF }, '__gate_ccread__'));
  t.ok('3c. 空文件明说空', e.includes('[空文件]') && e.includes('0 字节'));

  const dirOut = pick(await runTool('read_file', { path: dir }, '__gate_ccread__'));
  t.ok('3d. 目录 → 列项 + 提示用 list_dir', dirOut.includes('[目录]') && dirOut.includes('a.txt') && dirOut.includes('list_dir'));

  const binF = path.join(dir, 'blob.bin');
  await fsp.writeFile(binF, Buffer.from([0, 1, 2, 3, 0, 0, 5, 0]));
  const b = pick(await runTool('read_file', { path: binF }, '__gate_ccread__'));
  t.ok('3e. 二进制明说不是文本（不吐乱码）', b.includes('[二进制文件，不是文本]'));

  // 图片仍走多模态
  const png = path.join(dir, 'tiny.png');
  const pngBuf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await fsp.writeFile(png, pngBuf);
  const img = pickObj(await runTool('read_file', { path: png }, '__gate_ccread__'));
  t.ok('3f. 图片照旧返回 images 多模态', !!(img && Array.isArray(img.images) && img.images.length === 1));

  // 翻页：大文件第二页行号接着数
  const bigF = path.join(dir, 'big.txt');
  const lines = Array.from({ length: 300 }, (_, i) => 'row-' + (i + 1)).join('\n');
  await fsp.writeFile(bigF, lines, 'utf8');
  const p1 = pick(await runTool('read_file', { path: bigF, offset: 0, limit: 500 }, '__gate_ccread__'));
  t.ok('3g. 第一页从第 1 行起', p1.includes('     1→row-1'));
  const p2 = pick(await runTool('read_file', { path: bigF, offset: 500, limit: 500 }, '__gate_ccread__'));
  const m = p2.match(/^\s*(\d+)→/m);
  t.ok('3h. 第二页行号接着数（不是重头 1）', !!m && Number(m[1]) > 1, m ? '首行号=' + m[1] : p2.slice(0, 120));

  /* ── 【2026-12-27 加·按行读】治「把行号当字符 offset」── */
  const pLines = pick(await runTool('read_file', { path: bigF, start_line: 100, line_limit: 5 }, '__gate_ccread__'));
  t.ok('3i. 按行读：start_line=100 → 第一行就是第 100 行', pLines.includes('   100→row-100'), pLines.slice(0, 160));
  t.ok('3j. 按行读：只给 5 行（99→ 不该出现）', !pLines.includes('    99→') && !pLines.includes('   105→'), pLines.slice(0, 160));
  const pNext = pick(await runTool('read_file', { path: bigF, start_line: 105, line_limit: 3 }, '__gate_ccread__'));
  t.ok('3k. 按行读续读：从第 105 行起接着数', pNext.includes('   105→row-105'), pNext.slice(0, 160));
  const pPast = pick(await runTool('read_file', { path: bigF, start_line: 9999, line_limit: 5 }, '__gate_ccread__'));
  t.ok('3l. 按行读超过末尾 → 明说超过末尾', pPast.includes('已经超过末尾了'), pPast.slice(0, 160));
  t.ok('3m. 字符页脚同时给出下一段行号锚点 start_line', p1.includes('start_line=') || pLines.includes('start_line=') || p2.includes('start_line='), (p1.slice(-200) + ' | ' + pLines.slice(-200)));

  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
}

console.log('\n── ④ 源码层 ──');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'tools.mjs'), 'utf8');
  t.ok('4a. tools.mjs 导入 cc-read.mjs', /from '\.\/cc-read\.mjs'/.test(src));
  t.ok('4b. read_file 返回用 formatReadPage 的 text', /_fmt\.text/.test(src) && /formatReadPage\(page\.content/.test(src));
  t.ok('4c. 说明写了带行号', src.includes('每行前面带行号'));
  t.ok('4d. 有目录/空文件/二进制三条入口体检', src.includes('[目录]') && src.includes('[空文件]') && src.includes('[二进制文件，不是文本]'));
  t.ok('4e. 工具说明写明 offset 是字符不是行号、定位用 start_line', /不是行号/.test(src) && /start_line/.test(src));
  t.ok('4f. 有按行读的实现入口 readTextPageByLines', /readTextPageByLines/.test(src) && /start_line/.test(src));
}

t.done();

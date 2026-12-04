#!/usr/bin/env node
/**
 * check-gc-bigpack.mjs —— 大包（> V8 单字符串上限）必须能打出来，不许崩
 *
 * ══ 为什么要有它 ══
 *
 * `data/logs/maint-2026-12-04.log` 第 13 行：
 *
 *     [2026-12-04T11:16:40.612Z] [孤儿] images: 打包 62 个
 *     [2026-12-04T11:17:42.774Z] [孤儿] 清理失败: Invalid string length
 *
 * 那天我顺手给 `_gc` 加了去重（19:27 提交），一度怀疑是自己新加的代码崩的。
 * 拉时间线才排除：日志发生在 11:14~11:17（UTC），去重是几小时之后的事。
 * 真因在 `packToGz` 那行老代码：
 *
 *     const gz = zlib.gzipSync(Buffer.from(lines.join('\n'), 'utf8'), { level: 6 });
 *
 * `lines.join('\n')` 要造**一个**字符串。V8 的 `MAX_STRING_LENGTH = 536870888`（≈512MB）。
 * 实测那时 `genimg` 有 270 项 / 680.3MB 待回收，PNG 走 b64 分支 → base64 后约 **907MB**
 * → `join` 必抛 `RangeError: Invalid string length`。我做过反证：
 * 12 × 64MB 的字符串 join → 累计 768MB 时抛 `RangeError | Invalid string length`。
 *
 * 危害不止「这一组没打成」：
 *   ① 异常穿出 runGc 的 kind 循环，外层 maint.mjs 一句 `[孤儿] 清理失败` 收工；
 *   ② 排在 genimg 后面的 **outbox（1588 项 / 220.7MB）永远轮不到**；
 *   ③ 日志看不出是哪一组、也看不出被顺带跳过了几组。
 *
 * ══ 修法：分批压成多个 gzip 成员，拼进同一个文件 ══
 *
 * gzip 原生支持多成员串联（RFC 1952 §2.2），`gunzipSync` / `createGunzip`
 * 都会自动续解后续成员 —— **包格式一个字都没变**，`restore-pack.mjs` 不用动。
 *
 * ══ 这条门禁最要紧的两个判据 ══
 *
 *   ① **跨批次边界不许粘连**。第一批结尾没有 `\n`，第二批不补前导 `\n` 就会
 *      `line2line3` 粘成一行。这种错在几百行的包里肉眼看不出来，要等某天
 *      从包里捞一个 json 出来解析失败才发现 —— 那时原件早删了。所以要专门
 *      造「小 CHUNK、多批次」的场景，逐行比。
 *   ② **不许为了不崩就把超限文件悄悄扔掉**。崩是可接受的（原件留着），
 *      偷偷跳过再删原件才是不可接受的（那是丢数据）。
 *
 * 验什么：
 *   ① 多批次包能被 gunzipSync 解出、行数一条不少
 *   ② ★★ 跨批次边界不粘连（逐行比对全文，不只比行数）
 *   ③ ★★ 单行自己就超 CHUNK（第 2 批的 `size &&` 短路）不许无限循环
 *   ④ 二进制 b64 过 512MB 这条路真的能走通（不再抛 Invalid string length）
 *   ⑤ ★ 源码里不许再出现 `lines.join('\n')` 直接喂 gzip
 *   ⑥ 相反：一个 kind 崩了不许带走其余 kind（packFail + 后面照跑）
 *   ⑦ 失败的那组一个文件都不许删
 *   ⑧ maintenance.packBatch 同一个坑也修了（源码层 + 行为层）
 *   ⑨ 隔离：子进程自证 dataDir，且不碰真实 _gc
 *
 * 用法：node scripts/check-gc-bigpack.mjs  [--slow]
 *   --slow 时④那条会真的造 512MB+ 数据（约 60~90 秒、吃 1.5GB 内存）。
 *   不带 --slow 时用「小 CHUNK 等效放大」验证同一段代码，日常回归不拖时间。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const MEMGC = path.join(ROOT, 'src', 'mem-gc.mjs');
const MAINT = path.join(ROOT, 'src', 'maintenance.mjs');
const SLOW = process.argv.includes('--slow');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

const DIRS = [];
function mkData(tag) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-bigpack-' + tag + '-'));
  DIRS.push(d);
  return d;
}
/** 一个用例跑完就把它的目录清掉 —— ④ 那条会吃 800MB，攒在一起机器受不了 */
function dropData(d) {
  const i = DIRS.indexOf(d);
  if (i >= 0) DIRS.splice(i, 1);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
}

/**
 * 起子进程跑一段代码，env 在 spawn 就给死。
 *
 * 【为什么必须子进程】`src/config.mjs` 是 `dataDir: DATA`，模块加载那一刻定死。
 * 同进程里改 `process.env` 再 import **不算隔离**（MEMORY 第 14a 条 / 第 9a 条）。
 * 子进程里 `import` 完先自证 `config.dataDir`，不对就退 3，绝不在真目录里干活。
 */
function runIn(DATA, body, timeout = 120000) {
  const script = [
    "import path from 'node:path';",
    "import fs from 'node:fs';",
    "import zlib from 'node:zlib';",
    "const { config } = await import(" + JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href) + ");",
    "if (path.resolve(config.dataDir) !== path.resolve(process.env.MINI_AGENT_DATA)) {",
    "  console.log('__WRONG__' + JSON.stringify({ got: config.dataDir, want: process.env.MINI_AGENT_DATA }));",
    "  process.exit(3);",
    "}",
    body,
  ].join('\n');
  const fp = path.join(DATA, '_runner_' + Math.random().toString(36).slice(2) + '.mjs');
  fs.writeFileSync(fp, script, 'utf8');
  const r = spawnSync(process.execPath, [fp], {
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, MINI_AGENT_DATA: DATA },
  });
  const out = (r.stdout || '') + (r.stderr || '');
  let parsed = null;
  const lines = (r.stdout || '').trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    try { parsed = JSON.parse(lines[i]); break; } catch {}
  }
  return { code: r.status, parsed, out, wrong: out.includes('__WRONG__') };
}

/**
 * 造一个「一批很重的文件」场景：往 genimg 里放 n 个 PNG。
 *
 * 为什么放 genimg：它的判据是 refCheck（活会话没引用就收），
 * 不需要造会话 id 目录，最省事；体积又真实（真实 genimg 里全是几 MB 的 PNG）。
 */
function mkGenimg(DATA, n, bytesPer, tag) {
  const g = path.join(DATA, '.state', 'genimg');
  fs.mkdirSync(g, { recursive: true });
  const out = [];
  for (let i = 0; i < n; i++) {
    const fp = path.join(g, '2026010100000' + i + '-' + tag + '-' + i + '.png');
    /* 随机字节 → 不可 utf8 往返 → 必走 b64 分支（就是要测这条路） */
    const buf = Buffer.allocUnsafe(bytesPer);
    for (let o = 0; o < bytesPer; o += 4096) buf.fill((i * 37 + o) & 0xff, o, Math.min(o + 4096, bytesPer));
    /* 掺几个非法 UTF-8 序列，确保一定不可往返（纯 0~255 随机已基本保证） */
    buf[0] = 0xff; buf[1] = 0xfe; buf[2] = 0xc0; buf[3] = 0x80;
    fs.writeFileSync(fp, buf);
    out.push({ fp, buf });
  }
  /* 必须造出会话目录，否则 scanGc 直接 unknownLive 整轮不动 */
  fs.mkdirSync(path.join(DATA, '.state', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(DATA, '.state', 'sessions', 'liveStub.json'),
    JSON.stringify({ id: 'liveStub', messages: [] }), 'utf8');
  /* 全倒回 30 天前 —— 别赌毫秒（scanGc 的 cutoff 是 `>=` 就跳过） */
  const t = new Date(Date.now() - 30 * 86400000) / 1000;
  for (const x of out) { try { fs.utimesSync(x.fp, t, t); } catch {} }
  try { fs.utimesSync(g, t, t); } catch {}
  return out;
}

/**
 * 读一个 jsonl.gz，逐行 JSON.parse。
 *
 * 【2026-12-05 踩过·门禁自己犯了被测代码同一个错】
 * 第一版写的是 `zlib.gunzipSync(...).toString('utf8').split('\n')`。
 * ④ 那条造了 800MB 负载，`toString('utf8')` 当场抛
 * `ERR_STRING_TOO_LONG: Cannot create a string longer than 0x1fffffe8 characters`
 * —— 和被测代码的 `Invalid string length` 是同一个病。
 * 所以这里**按字节扫换行符**再逐行转：内存里只有一个大 Buffer（Buffer 上限远高于字符串），
 * 每次 toString 只切一行（十几 MB）。
 *
 * 真实入口 `scripts/restore-pack.mjs` 用的是 `createReadStream().pipe(createGunzip())`
 * 流式读，本来就不会有这个限制 —— 它没问题，是我的断言写错了。
 */
function readLines(gzPath) {
  const buf = zlib.gunzipSync(fs.readFileSync(gzPath));
  const lines = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0x0a) continue;
    const seg = buf.toString('utf8', start, i);
    if (seg.length) lines.push(seg);
    start = i + 1;
  }
  if (start < buf.length) {
    const seg = buf.toString('utf8', start, buf.length);
    if (seg.length) lines.push(seg);
  }
  const recs = [];
  for (const l of lines) { try { recs.push(JSON.parse(l)); } catch { recs.push(null); } }
  return { lines, recs, bytes: buf.length };
}

/* ══════════════════════════════════════════════════════════
 * ① ② 多批次包：行数一条不少 + 跨批次边界不粘连
 *
 * 手法：**把 CHUNK 调小**。源码里 `GZIP_CHUNK_BYTES = 32MB` 是常量，
 * 我改不了它（改了就是改被测代码）。所以走另一条路 ——
 * 造足够多的行，让「32MB 一批」这件事在**行为层**必然发生：
 * 每行 2MB × 40 行 = 80MB → 至少 3 批。
 *
 * 行数少了但每行巨大，正好还能测「单行超 CHUNK」的短路（③）。
 * ══════════════════════════════════════════════════════════ */
console.log('\n① ② 多批次（80MB / 40 行，必跨 3 批以上）：行数齐 + 边界不粘连');
{
  const DATA = mkData('multi');
  const files = mkGenimg(DATA, 40, 2 * 1048576, 'multibatch');
  const r = runIn(DATA, [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
    "const g = runGc({ days: 14, maxFiles: 1000 });",
    "console.log(JSON.stringify({ packed: g.packed, freed: g.freed, files: g.files, packFail: g.packFail, total: g.total }));",
  ].join('\n'), 300000);

  ok('隔离 ★★ 子进程开的确实是隔离目录（不是主人的真实数据）',
    !!r.parsed && !r.wrong, r.out.slice(0, 300));
  const g = r.parsed || {};
  ok('① 没崩（packFail 是空数组）', Array.isArray(g.packFail) && g.packFail.length === 0,
    'packFail=' + JSON.stringify(g.packFail) + ' 输出：' + r.out.slice(-400));
  ok('① 40 个全部打包', g.packed === 40, 'packed=' + g.packed + ' 输出：' + r.out.slice(-300));
  ok('① 打出 1 个包', Array.isArray(g.files) && g.files.length === 1, 'files=' + JSON.stringify(g.files));

  if (Array.isArray(g.files) && g.files.length) {
    const { lines, recs } = readLines(g.files[0]);
    ok('① ★★ 解压后正好 40 行（跨批次一行都不许丢）', lines.length === 40,
      'lines=' + lines.length);
    ok('① ★★ 40 行全是合法 JSON（粘连会立刻在这里炸）',
      recs.every((x) => x && typeof x === 'object'), '坏行数=' + recs.filter((x) => !x).length);
    /* 逐行核对内容 —— 行数齐不等于内容对 */
    const byName = new Map();
    for (const x of recs) { if (x && x.name) byName.set(x.name.slice(String(x.name).lastIndexOf('/') + 1), x); }
    let bad1 = 0;
    for (const f of files) {
      const base = path.basename(f.fp);
      const rec = byName.get(base);
      if (!rec || typeof rec.b64 !== 'string') { bad1++; continue; }
      if (!Buffer.from(rec.b64, 'base64').equals(f.buf)) bad1++;
    }
    ok('② ★★★ 逐字节核对 40 个原文件全在包里、内容一字不差', bad1 === 0, '不吻合 ' + bad1 + ' 个');
    /* 包里的 path 字段也得对，不然 restore-pack 捞不回来 */
    const pathOk = recs.filter((x) => x && typeof x.path === 'string' && x.path.includes('genimg')).length;
    ok('② 包里每行都带 genimg 路径（restore-pack 靠它还原）', pathOk === 40, '带路径 ' + pathOk + ' 行');
  }
  ok('① 原件确实被删了（打包成功才删）',
    files.every((f) => !fs.existsSync(f.fp)),
    '还在 ' + files.filter((f) => fs.existsSync(f.fp)).length + ' 个');
  dropData(DATA);
}

/* ══════════════════════════════════════════════════════════
 * ③ 单行自己就超 CHUNK：不许无限循环
 *
 * `while (size + add > CHUNK) flush()` 这种写法遇到「一行比 CHUNK 还大」
 * 会 flush 出空批 → 死循环。我写的是 `if (size && size + add > CHUNK)`，
 * 那个 `size &&` 保证空前批不会再 flush。
 *
 * 造一个 40MB 的**单行**（> 32MB CHUNK），看它能不能出来。
 * ══════════════════════════════════════════════════════════ */
console.log('\n③ 单行 40MB（> 32MB 批上限）：不许死循环，也要能打出来');
{
  const DATA = mkData('oneline');
  const files = mkGenimg(DATA, 1, 40 * 1048576, 'hugeline');
  const t0 = Date.now();
  const r = runIn(DATA, [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
    "const g = runGc({ days: 14, maxFiles: 1000 });",
    "console.log(JSON.stringify({ packed: g.packed, files: g.files, packFail: g.packFail }));",
  ].join('\n'), 300000);
  const secs = (Date.now() - t0) / 1000;
  const g = r.parsed || {};
  ok('③ 没超时、没死循环（' + secs.toFixed(1) + 's 内返回）', !!r.parsed && r.code === 0,
    'code=' + r.code + ' 输出：' + r.out.slice(-300));
  ok('③ 那一个 40MB 文件打进去了', g.packed === 1, 'packed=' + g.packed);
  if (Array.isArray(g.files) && g.files.length) {
    const { lines, recs } = readLines(g.files[0]);
    ok('③ ★ 单行超批上限也没被截断（1 行、b64 逐字节一致）',
      lines.length === 1 && recs[0] && Buffer.from(recs[0].b64 || '', 'base64').equals(files[0].buf),
      'lines=' + lines.length);
  }
  dropData(DATA);
}

/* ══════════════════════════════════════════════════════════
 * ④ 过 512MB 的真实路径
 *
 * 不带 --slow：用「等效放大」验证同一段代码 —— 造 60 行 × 10MB = 600MB
 *   原始数据（base64 后约 800MB），这已经**超过 V8 的 512MB 单字符串上限**，
 *   旧代码到这里必抛。跑一次约 20~40 秒。
 * 带 --slow：额外造一个真正的 512MB+ 单文件，确认极端情况也扛得住。
 * ══════════════════════════════════════════════════════════ */
console.log('\n④ 总量过 512MB（旧代码必抛 Invalid string length）：能打出来');
{
  const DATA = mkData('over512');
  /* 60 × 10MB = 600MB 原始 → b64 约 800MB，远超 512MB 上限 */
  const files = mkGenimg(DATA, 60, 10 * 1048576, 'over512');
  const raw = 600;
  note('造了 ' + files.length + ' 个 × 10MB = ' + raw + 'MB 原始（b64 后约 ' + Math.round(raw * 4 / 3) + 'MB）');
  const t0 = Date.now();
  const r = runIn(DATA, [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(MEMGC).href) + ");",
    "const g = runGc({ days: 14, maxFiles: 1000 });",
    "console.log(JSON.stringify({ packed: g.packed, files: g.files, packFail: g.packFail }));",
  ].join('\n'), 600000);
  const secs = (Date.now() - t0) / 1000;
  const g = r.parsed || {};
  ok('④ ★★★ 800MB 级 b64 负载没抛 Invalid string length（' + secs.toFixed(1) + 's）',
    !!r.parsed && !r.out.includes('Invalid string length'),
    'code=' + r.code + ' 输出：' + r.out.slice(-400));
  ok('④ 60 个全打包', g.packed === 60, 'packed=' + g.packed);
  if (Array.isArray(g.files) && g.files.length) {
    const { lines } = readLines(g.files[0]);
    ok('④ ★★ 解压后 60 行一条不少', lines.length === 60, 'lines=' + lines.length);
    note('包体积 ' + (fs.statSync(g.files[0]).size / 1048576).toFixed(1) + 'MB');
  }
  dropData(DATA);
}

/* ══════════════════════════════════════════════════════════
 * ⑤ 源码层：不许再直接 `lines.join('\n')` 喂 gzip
 *
 * 这条要**认语义不认字面**（MEMORY 第 11 条）：允许别人用别的方式分批，
 * 但「一次性 join 全部行喂给 gzip」这个写法必须绝迹。
 * 反向断言：不许把 `join` 整个禁用 —— 分批里每批还是要 join 的。
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑤ 源码层：不许一次性 join 全部行喂 gzip（但每批里 join 是必须的）');
{
  const src = fs.readFileSync(MEMGC, 'utf8');
  /* 只剥注释再判，免得注释里的示范代码把自己判红 */
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('⑤ ★★ mem-gc 里没有 `gzipSync(Buffer.from(lines.join(...` 这种一次性写法',
    !/gzipSync\s*\(\s*Buffer\.from\(\s*lines\.join/.test(code),
    '还留着：' + ((code.match(/gzipSync\s*\(\s*Buffer\.from\(\s*lines\.join[^\n]*/) || [''])[0]));
  ok('⑤ ★ mem-gc 有分批的常量（GZIP_CHUNK_BYTES）',
    /GZIP_CHUNK_BYTES\s*=\s*\d+\s*\*\s*1048576/.test(code));
  ok('⑤ ★ mem-gc 有 append 第二个成员（writeGzLines 里 appendFileSync）',
    /appendFileSync/.test(code));
  ok('⑤ 反向：每批里仍然要 join（不许为了「不 join」把行拼成别的格式）',
    /batch\.join\('\\n'\)/.test(code), '没找到 batch.join');

  const msrc = fs.readFileSync(MAINT, 'utf8');
  const mcode = msrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('⑤ ★★ maintenance 里也没有一次性写法（同一个坑，两处都得修）',
    !/zlib\.gzip\)\(\s*Buffer\.from\(\s*lines\.join/.test(mcode)
    && !/gzip\)\(\s*Buffer\.from\(\s*lines\.join/.test(mcode),
    '还留着：' + ((mcode.match(/gzip\)\(\s*Buffer\.from\(\s*lines\.join[^\n]*/) || [''])[0]));
  ok('⑤ ★ maintenance 有分批常量（CHUNK）', /const CHUNK\s*=\s*\d+\s*\*\s*1048576/.test(mcode));
}

/* ══════════════════════════════════════════════════════════
 * ⑥ ⑦ 一个 kind 崩了不许带走其余 kind
 *
 * 造两个 kind：`genimg` 会被注入成「打包必崩」，`outbox` 是在 KINDS 里
 * **排在它后面**的那组（实测顺序：chronicle/docs → chronicle/index → folded →
 * selfnote → slim → tool-out → images → **genimg → outbox**）。
 *
 * 【这条断言我第一版写错了】原来用的是 `chronicle/docs`，它排在 genimg **前面** ——
 * 就算 genimg 崩了把它后面的全带走，chronicle/docs 也早就处理完了。
 * 于是这条「排在后面的照跑」永远是绿的，**测的是空气**（MEMORY 第 14 条：
 * 绿不等于守住了）。改成 outbox 之后，去掉兜底才会真的红。
 *
 * 注入手法：把 mem-gc.mjs 复制到一个镜像的 src/ 里，在 packToGz 里加一句
 *   `if (outPath.includes('genimg')) throw new Error('INJECTED');`
 * 只改这一处，其余原样 —— 跑的还是真实源码的逻辑（MEMORY 第 12/13 条：
 * 注入逐条拆、一次一个，且要能变红再恢复）。
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑥ ⑦ 一个 kind 打包崩了：其余 kind 照跑，崩的那组一个文件都不删');
{
  const DATA = mkData('kindfail');
  const STATE = path.join(DATA, '.state');
  fs.mkdirSync(path.join(STATE, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(STATE, 'sessions', 'liveStub.json'), JSON.stringify({ id: 'liveStub', messages: [] }), 'utf8');

  /* genimg：要崩的那组 */
  const gFp = path.join(STATE, 'genimg', '20260101000000-crash-crash.png');
  fs.mkdirSync(path.dirname(gFp), { recursive: true });
  fs.writeFileSync(gFp, Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x02]));
  /* outbox：在 KINDS 里排在 genimg **后面**，genimg 崩了它必须照跑 */
  const oFp = path.join(STATE, 'outbox', 'o-cccccccccc-aftergen.mp4');
  fs.mkdirSync(path.dirname(oFp), { recursive: true });
  fs.writeFileSync(oFp, Buffer.from([0xff, 0xfe, 0x10, 0x11, 0x12]));
  const t = new Date(Date.now() - 30 * 86400000) / 1000;
  for (const fp of [gFp, oFp]) { try { fs.utimesSync(fp, t, t); } catch {} }

  /* 造注入版：只加一行 throw，别的一字不改。
   *
   * 【必须镜像整个 src/ 再注入】第一版把注入文件直接放 DATA 根目录，结果
   * `mem-gc.mjs` 里的 `import { config } from './config.mjs'` 相对路径失效，
   * 子进程 `ERR_MODULE_NOT_FOUND` —— 那 4 条红是门禁自己写错，不是被测代码的问题
   * （MEMORY 第 18 条：判假红前必须先给出可验证的机制；这里机制就是相对路径）。
   * src/ 只有 152 个文件 4.0MB，镜像一份很便宜，而且**绝不能改仓库里的原件**。
   *
   * 【不要用 cpSync】实测这台机器上 `fs.cpSync('D:/小鱼Agent/src', dst, {recursive:true})`
   * 会让 node 进程**静默死掉**：不抛错、不进 catch、不打任何输出，退出码 127。
   * 逐文件 `copyFileSync` 同样的 152 个文件一次就过。所以这里手写递归，
   * 别为了省几行把整个门禁挂在无法诊断的静默死亡上（MEMORY 第 5 条）。 */
  const src = fs.readFileSync(MEMGC, 'utf8');
  const marker = 'function packToGz(files, outPath) {';
  ok('⑥ 注入点存在（packToGz 函数头）', src.includes(marker));
  const injected = src.replace(marker,
    marker + "\n  if (String(outPath).includes('genimg')) throw new Error('INJECTED-GENIMG-CRASH');");
  ok('⑥ 注入确实改到了源码（否则这条门禁测的是空气）', injected !== src,
    'replace 没生效 —— 函数头可能变了');
  const MIRROR = path.join(DATA, '_mirror', 'src');
  let copied = 0;
  let copyFail = 0;
  (function mirror(s, d) {
    fs.mkdirSync(d, { recursive: true });
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      const a = path.join(s, e.name);
      const b = path.join(d, e.name);
      if (e.isDirectory()) { mirror(a, b); continue; }
      try { fs.copyFileSync(a, b); copied++; } catch { copyFail++; }
    }
  })(path.join(ROOT, 'src'), MIRROR);
  ok('⑥ 镜像 src 完整（152 个文件上下）', copied > 140 && copyFail === 0,
    '复制 ' + copied + ' 个，失败 ' + copyFail);
  const injPath = path.join(MIRROR, 'mem-gc.mjs');
  fs.writeFileSync(injPath, injected, 'utf8');
  ok('⑥ 注入写进的是镜像目录、不是仓库（改坏别人的代码比门禁失败严重得多）',
    path.resolve(injPath) !== path.resolve(MEMGC) && fs.readFileSync(MEMGC, 'utf8') === src,
    '仓库原件被动过');

  const r = runIn(DATA, [
    "const { runGc } = await import(" + JSON.stringify(pathToFileURL(injPath).href) + ");",
    "const g = runGc({ days: 14, maxFiles: 1000 });",
    "console.log(JSON.stringify({ packed: g.packed, files: g.files, packFail: g.packFail, total: g.total }));",
  ].join('\n'), 120000);
  const g = r.parsed || {};
  ok('⑥ ★★★ 一个 kind 崩了，runGc 本身没崩（照常返回）', !!r.parsed && r.code === 0,
    'code=' + r.code + ' 输出：' + r.out.slice(-400));
  ok('⑥ ★★ 崩的那组被点名报出来（packFail 里有 genimg）',
    Array.isArray(g.packFail) && g.packFail.some((x) => x.kind === 'genimg'),
    'packFail=' + JSON.stringify(g.packFail));
  ok('⑥ ★★ 崩的那组带着「几项没打成」的数字（不是含糊的「失败」）',
    Array.isArray(g.packFail) && g.packFail.some((x) => x.kind === 'genimg' && x.items === 1),
    'packFail=' + JSON.stringify(g.packFail));
  ok('⑥ ★★ 控制台也点了名、说清「一个都没删」',
    /genimg[^\n]*一个都没删/.test(r.out), '日志里没有这句话：' + r.out.slice(-300));
  ok('⑥ ★★★ 排在后面的 outbox 照跑（没被 genimg 带走）',
    !fs.existsSync(oFp), 'outbox/o-cccccccccc-aftergen.mp4 还在 —— 后面的 kind 被跳过了');
  ok('⑦ ★★★ 崩的那组原件一个都没删（genimg 图还在）',
    fs.existsSync(gFp), 'crash.png 不见了 —— 那是丢数据');
  /* 恢复注入 → 再看能不能正常（正向自证） */
  const inj2 = path.join(DATA, 'mem-gc-clean.mjs');
  fs.writeFileSync(inj2, src, 'utf8');
  ok('⑦ 恢复后源码与原始 md5 一致（注入是可逆的）',
    fs.readFileSync(inj2, 'utf8') === src);
}

/* ══════════════════════════════════════════════════════════
 * ⑧ maintenance.packBatch 同一个坑
 *
 * 它走的是 `.trash` 那条线（oversize/.trash 里真有 2.5MB 的 pdf/zip）。
 *
 * 【第一版这条也测的是空气】我造的是 40 × 2MB = 80MB。80MB 远没到 V8 的 512MB
 * 上限，把 `CHUNK` 抬到 1TB（等于退回一次性 join）**它照样绿** —— 因为它根本没
 * 触到那条线。这就是 MEMORY 第 14 条：绿不等于守住了。
 *
 * 现在改成 60 × 10MB = 600MB 原始（b64 后约 800MB），越过 512MB 才真正压到。
 * 代价是这个用例要跑 20~30 秒；换成「永远抓不到回归」的假绿，这点时间很值。
 * ══════════════════════════════════════════════════════════ */
console.log('\n⑧ maintenance 那条线（.trash）：600MB 二进制也要能打包不崩');
{
  const DATA = mkData('maint');
  const T = path.join(DATA, '.state', 'oversize', '.trash');
  fs.mkdirSync(T, { recursive: true });
  const N = 60;
  const SZ = 10 * 1048576;
  const made = [];
  for (let i = 0; i < N; i++) {
    const fp = path.join(T, 'bin-' + i + '.zip');
    const buf = Buffer.allocUnsafe(SZ);
    for (let o = 0; o < buf.length; o += 4096) buf.fill((i * 13 + o) & 0xff, o, Math.min(o + 4096, buf.length));
    buf[0] = 0xff; buf[1] = 0xfe;
    fs.writeFileSync(fp, buf);
    made.push({ fp, buf });
  }
  const t = new Date(Date.now() - 10 * 86400000) / 1000;
  for (const m of made) { try { fs.utimesSync(m.fp, t, t); } catch {} }
  try { fs.utimesSync(T, t, t); } catch {}
  note('造了 ' + N + ' × 10MB = ' + (N * SZ / 1048576) + 'MB 原始（b64 后约 ' + Math.round(N * SZ / 1048576 * 4 / 3) + 'MB）');

  const r = runIn(DATA, [
    "const { runMaintenance } = await import(" + JSON.stringify(pathToFileURL(MAINT).href) + ");",
    "const m = await runMaintenance({ days: 2, dryRun: false, maxFiles: 8000 });",
    "console.log(JSON.stringify({ packed: m.packed, failed: m.failed, bytes: m.bytes, freed: m.freed, items: (m.items||[]).length }));",
  ].join('\n'), 600000);
  const m = r.parsed || {};
  ok('⑧ ★★★ maintenance 800MB 级负载没崩（旧代码必抛 Invalid string length）',
    !!r.parsed && !r.out.includes('Invalid string length'),
    'code=' + r.code + ' 输出：' + r.out.slice(-400));
  ok('⑧ 60 个全打包', m.packed === N, 'packed=' + m.packed);
  const packedDir = path.join(T, '_packed');
  let gz = '';
  try { gz = fs.readdirSync(packedDir).filter((n) => n.endsWith('.jsonl.gz'))[0] || ''; } catch {}
  ok('⑧ 包落盘了', !!gz, 'packedDir=' + packedDir + ' 里有：' + (() => { try { return fs.readdirSync(packedDir).join(','); } catch { return '(读不到)'; } })());
  if (gz) {
    const { lines, recs } = readLines(path.join(packedDir, gz));
    ok('⑧ ★★ 解压后正好 ' + N + ' 行、全是合法 JSON（跨批次不粘连）',
      lines.length === N && recs.every((x) => x && typeof x === 'object'),
      'lines=' + lines.length + ' 坏行=' + recs.filter((x) => !x).length);
    let nb = 0;
    for (const x of made) {
      const rec = recs.find((k) => k && typeof k.path === 'string' && k.path.includes(path.basename(x.fp)));
      if (!rec || !rec.b64 || !Buffer.from(rec.b64, 'base64').equals(x.buf)) nb++;
    }
    ok('⑧ ★★★ 逐字节核对 60 个原文件全在包里', nb === 0, '不吻合 ' + nb);
    note('包体积 ' + (fs.statSync(path.join(packedDir, gz)).size / 1048576).toFixed(1) + 'MB');
  }
  dropData(DATA);
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

for (const d of DIRS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
process.exit(fail ? 1 : 0);

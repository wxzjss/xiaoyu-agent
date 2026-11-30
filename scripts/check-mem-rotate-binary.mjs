import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【记忆压缩系统严检 · 2026-11-30】归档轮转 / 回收站打包：二进制必须逐字节活着
 *
 * 为什么单独一个门禁：
 *   `mem-gc.mjs` 的 packToGz 在 2026-11-30 修过「按 utf8 读二进制 = 静默毁数据」，
 *   **但 `mem-rotate.mjs` 里是同一个函数名的另一份实现，一份没动**。
 *   两份实现分居两个文件，只修其中一份，另一份照样毁数据，而且谁都看不出来。
 *
 * 这条路上真的会有二进制：
 *   compactTrash 管 `sessions/.trash`，而 sessions 目录实测躺着 66 个 .json、
 *   一堆 `.bak-*`、1 个 .txt、1 个 .md —— 今天没炸只是 30 天阈值还没到。
 *
 * 判据不认扩展名，只认「包里存的东西逐字节等于原文件」：
 *   解包出来 → 按 (name, path) 找回对应记录 → text 就取其 utf8 字节，b64 就 base64 解回来
 *   → 跟原文件 Buffer 比 equals。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

/* 隔离数据目录 —— 必须用 MINI_AGENT_DATA（XIAOYU_DATA_DIR 只是兼容别名，会刷警告） */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-rotate-'));
process.env.MINI_AGENT_DATA = DIR;

const R = await import(pathToFileURL(path.join(ROOT, 'src', 'mem-rotate.mjs')).href);

const STATE = path.join(DIR, '.state');

/* ══ 0. 隔离验明正身 ════════════════════════════════════════
 * MEMORY 第 8 条：任何会落盘的门禁，第一件事是验「隔离真的生效」。
 * 造一条测试数据、断言它没出现在真实目录里，再往下跑。 */
{
  const probeFile = path.join(STATE, 'memory-archive', '_probe-iso.md');
  fs.mkdirSync(path.dirname(probeFile), { recursive: true });
  fs.writeFileSync(probeFile, 'PROBE', 'utf8');
  const realDir = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'memory-archive', '_probe-iso.md');
  ok('隔离生效：测试文件只落在临时目录', fs.existsSync(probeFile) && !fs.existsSync(realDir),
    fs.existsSync(realDir) ? '竟然写进了真实目录：' + realDir : '临时目录 ✓');
  try { fs.unlinkSync(probeFile); } catch {}
}

/* ── 工具：按 90 天前的时间戳写一个文件 ── */
const OLD = Date.now() - 200 * 86400000;
function putOld(rel, content) {
  const p = path.join(STATE, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  try { fs.utimesSync(p, new Date(OLD), new Date(OLD)); } catch {}
  return p;
}

/* ── 工具：读回 .jsonl.gz，建立 name → 记录 ── */
function readPack(file) {
  const raw = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
  const map = new Map();
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    map.set(rec.name, rec);
  }
  return map;
}

/* ── 工具：从记录还原原始字节 ── */
function bytesOf(rec) {
  if (!rec) return null;
  if (typeof rec.b64 === 'string') return Buffer.from(rec.b64, 'base64');
  if (typeof rec.text === 'string') return Buffer.from(rec.text, 'utf8');
  return null;
}

/* ══ 1. compactTrash：二进制必须逐字节活下来 ═══════════════════
 *
 * 造一张真 PNG（有效 8 字节魔数 + 随机字节，含非法 UTF-8 序列），
 * 走 compactTrash 打成一包，解包后逐字节比对。 */
{
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
    Buffer.from([0xff, 0xfe, 0xfd, 0x80, 0x81, 0xc0, 0xc1, 0xf5]),  // 非法 UTF-8 序列
    Buffer.from([0x00, 0x01, 0x02, 0x03, 0x7f, 0x80, 0xbf, 0xe0]),
  ]);
  /* 先自证这张图按 utf8 往返确实会变 —— 否则测不出毛病 */
  const roundTripped = Buffer.from(png.toString('utf8'), 'utf8');
  ok('造出来的样本按 utf8 往返确实会变（不是白造）', !roundTripped.equals(png),
    '原 ' + png.length + 'B → utf8 往返 ' + roundTripped.length + 'B');

  const p = putOld('sessions/.trash/old-shot.png', png);
  ok('样本文件先写进去了', fs.existsSync(p));

  const res = R.compactTrash({ days: 30, dryRun: false });
  const sess = res.find((x) => x.dir === 'sessions/.trash');
  ok('compactTrash 认到了 sessions/.trash 这一项', !!sess, sess ? 'packed=' + sess.packed : '没这一项');
  ok('确实打包了（packed > 0）', !!sess && sess.packed > 0, sess ? 'packed=' + sess.packed : '');

  /* 找到刚生成的包 */
  const packedDir = path.join(STATE, 'sessions', '.trash', '_packed');
  const packs = fs.existsSync(packedDir)
    ? fs.readdirSync(packedDir).filter((n) => n.endsWith('.gz')).map((n) => path.join(packedDir, n))
    : [];
  ok('生成了打包文件', packs.length > 0, packs.map((x) => path.basename(x)).join(' ') || '没有');

  const allRecs = new Map();
  for (const f of packs) for (const [k, v] of readPack(f)) allRecs.set(k, v);
  const rec = allRecs.get('old-shot.png');
  ok('包里找得到这张图', !!rec);

  const back = bytesOf(rec);
  ok('还原出来逐字节等于原文件',
    !!back && back.equals(png),
    back ? '原 ' + png.length + 'B / 还原 ' + back.length + 'B / equals=' + back.equals(png) : '还原不出来');

  /* 存的是 b64 而不是被毁掉的 text —— 这条独立于「比 len」，
     防「碰巧长度相同但内容变了」那种假绿 */
  ok('二进制存成 b64 字段（不是 text）', !!rec && typeof rec.b64 === 'string',
    rec ? '字段：' + Object.keys(rec).join(',') : '');

  ok('原文件已被回收', !fs.existsSync(p));
}

/* ══ 2. 纯文本仍然存 text（别为了修二进制把老格式全改了）═══ */
{
  const txt = '# 记忆\n这是纯文本，应该原样存成 text 字段。\n';
  putOld('sessions/.trash/old-note.md', txt);
  R.compactTrash({ days: 30, dryRun: false });

  const packedDir = path.join(STATE, 'sessions', '.trash', '_packed');
  const packs = fs.existsSync(packedDir)
    ? fs.readdirSync(packedDir).filter((n) => n.endsWith('.gz')).map((n) => path.join(packedDir, n))
    : [];
  const allRecs = new Map();
  for (const f of packs) for (const [k, v] of readPack(f)) allRecs.set(k, v);
  const rec = allRecs.get('old-note.md');
  ok('纯文本还是存 text 字段（包格式跟以前一样，老包可读）',
    !!rec && typeof rec.text === 'string' && rec.b64 === undefined,
    rec ? '字段：' + Object.keys(rec).join(',') : '没找到');
  ok('纯文本内容一个字不差', !!rec && rec.text === txt);
}

/* ══ 3. rotateArchive：.md 归档仍然按 text 走 ═════════════════ */
{
  const md = '## 2026-08-01\n很久以前的一条记忆。\n';
  putOld('memory-archive/2026-08-01.md', md);
  const res = R.rotateArchive({ days: 90, dryRun: false });
  ok('rotateArchive 认到并打包了', res.packed > 0, 'packed=' + res.packed + ' file=' + (res.file || ''));
  ok('归档文件生成了', !!res.file && fs.existsSync(res.file));

  const recs = res.file && fs.existsSync(res.file) ? readPack(res.file) : new Map();
  const rec = recs.get('2026-08-01.md');
  ok('归档里找得到这一天的记忆', !!rec);
  ok('归档内容按 text 存、一字不差', !!rec && rec.text === md,
    rec ? '字段：' + Object.keys(rec).join(',') : '');
  ok('原 .md 已回收', !fs.existsSync(path.join(STATE, 'memory-archive', '2026-08-01.md')));
}

/* ══ 4. 新建的包不许覆盖老的（同月轮转两次）═══════════════════ */
{
  putOld('memory-archive/2026-08-02.md', '第二批\n');
  const r2 = R.rotateArchive({ days: 90, dryRun: false });
  ok('同月第二次轮转生成了另一个文件（不覆盖）',
    !!r2.file && /-\d+\.jsonl\.gz$/.test(path.basename(r2.file)),
    r2.file ? path.basename(r2.file) : '');
  ok('第二次的包也在', !!r2.file && fs.existsSync(r2.file));
}

/* ══ 5. 未到期的一个都不动 ═══════════════════════════════════ */
{
  const fresh = path.join(STATE, 'sessions', '.trash', 'fresh.json');
  fs.mkdirSync(path.dirname(fresh), { recursive: true });
  fs.writeFileSync(fresh, '{"still":"here"}', 'utf8');
  const res = R.compactTrash({ days: 30, dryRun: false });
  ok('没到 30 天的不打包', fs.existsSync(fresh), '文件还在 ✓');
  const sess = res.find((x) => x.dir === 'sessions/.trash');
  ok('这一轮 packed=0 或者没认到新文件', !sess || sess.packed === 0,
    sess ? 'packed=' + sess.packed : '没这一项');
}

/* ══ 6. 三份实现的静态判据：谁都不许无条件按 utf8 读 ══════════
 *
 * 这个功能（把一批文件打成 .jsonl.gz、打稳了再删原件）在仓里有**三份实现**：
 *   ① src/mem-gc.mjs        packToGz（同步，回收 KINDS 里那些目录）
 *   ② src/mem-rotate.mjs    packToGz（同步，归档 .md + 旧的 compactTrash）
 *   ③ src/maintenance.mjs   packBatch（异步，**生产上真跑的就是这份**）
 *
 * 我自己就栽过：只修了 ②、跑了 ①的门禁，以为收工了 ——
 * 而 ③ 才是 maint 子进程实际调的那一份。
 * 「同一件事三份实现，修了一份忘了另两份」是这个项目最常见的形状，
 * 所以这里不去重写三遍行为测试，而是用一条静态判据把三份都钉住：
 * **函数体里只要出现 utf8 读取，就必须同时出现「字节往返」的判据**。
 */
{
  const IMPLS = [
    { file: 'src/mem-gc.mjs', fn: 'packToGz' },
    { file: 'src/mem-rotate.mjs', fn: 'packToGz' },
    { file: 'src/maintenance.mjs', fn: 'packBatch' },
  ];

  /** 按花括号配平抠函数体 */
  const bodyOf = (src, name) => {
    const at = src.search(new RegExp('function\\s+' + name + '\\s*\\('));
    if (at < 0) return '';
    const start = src.indexOf('{', at);
    if (start < 0) return '';
    let depth = 0;
    for (let i = start; i < src.length; i += 1) {
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(at, i + 1); }
    }
    return '';
  };
  /** 剥注释 —— 不剥的话「注释里解释这个缺陷」会被误判成缺陷（MEMORY 第 17/25 条） */
  const strip = (s) => String(s)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//')) return '';
      const i = line.indexOf('//');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');

  for (const im of IMPLS) {
    const src = fs.readFileSync(path.join(ROOT, im.file), 'utf8');
    const raw = bodyOf(src, im.fn);
    ok('⑥' + im.file + ' 里找得到 ' + im.fn + '()', !!raw, raw ? raw.length + ' 字符' : '没找到');
    if (!raw) continue;
    const body = strip(raw);

    /* 有 utf8 读取吗（同步或异步都算） */
    const readsUtf8 = /readFile(?:Sync)?\s*\([^)]*['"]utf8['"]\s*\)/.test(body);
    /* 有没有「字节往返」判据 */
    const hasByteCheck = /\.equals\s*\(\s*Buffer\.from\s*\(/.test(body);
    /* 有没有 b64 兜底字段 */
    const hasB64 = /b64\s*[:=]/.test(body);

    ok('⑥' + im.file + ' 不用无条件的 utf8 读取二进制',
      !readsUtf8,
      readsUtf8 ? '还在 readFile(..., "utf8") —— 非法字节会被换成 U+FFFD' : '没有裸 utf8 读取 ✓');
    ok('⑥' + im.file + ' 有「字节能否原样往返」的判据', hasByteCheck,
      hasByteCheck ? 'buf.equals(Buffer.from(asText,"utf8")) 在' : '没有 equals 比对 —— 判不出毁没毁');
    ok('⑥' + im.file + ' 有 b64 兜底字段', hasB64,
      hasB64 ? 'b64 在' : '没有 b64 —— 二进制无处可去');
  }

  /* 自证：判据抓得住「无条件 utf8 读」这种写法 */
  const badSample = strip(`function packBatch(files, out) {
    for (const f of files) lines.push({ path: f.relpath, text: await fsp.readFile(f.path, 'utf8') });
  }`);
  ok('⑥判据自证：无条件的 utf8 读取会被抓到',
    /readFile(?:Sync)?\s*\([^)]*['"]utf8['"]\s*\)/.test(badSample) && !/\.equals\s*\(\s*Buffer\.from\s*\(/.test(badSample));
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('记忆归档打包：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('记忆归档打包：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exitCode = 1;
}
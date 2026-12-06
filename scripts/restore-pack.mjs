#!/usr/bin/env node
/**
 * restore-pack.mjs —— 从 `_packed/*.jsonl.gz` 里把文件捞回来
 *
 * ══ 为什么要有它 ══
 *
 * 2026-12-04 我把 `.state/oversize/` 里 4 份孤儿原文（10.07MB）搬进了 `.trash`，
 * 并在旁边写了一张 `_orphans-2026-12-04.json` 说「怎么恢复：从 .trash 移回上一级即可」。
 *
 * 那句话**只管得住下一轮维护来之前**。
 *
 * 维护任务（`src/maintenance.mjs`，TARGETS 含 `oversize/.trash`）按 mtime 判过期，
 * 默认 2 天。那 4 份的 mtime 是 11-24 / 11-25，今天 12-04 —— **已经过期 9~10 天**，
 * 下一轮维护就会把它们压进 `_packed/trash-<日期>-N.jsonl.gz` 并**删掉原件**。
 *
 * 而全库**没有任何解包入口**。`src/mem-gc.mjs:376` 自己就写着：
 *   「目前**没有自动解包入口**（还原靠人工 `gunzip` + 逐行读）」
 *
 * 也就是说：我留的「恢复路径」在下一轮维护之后就变成一句空话 ——
 * 主人想找回自己那句话，得先知道有这么个 .gz、知道是 gzip、知道每行是一个 JSON、
 * 知道文本在 `text` 字段、二进制在 `b64` 字段。**那不叫恢复路径，那叫考古。**
 *
 * ══ 包格式（两个打包器写出来的东西）══
 *
 * 全库有两个地方在写 `_packed/*.jsonl.gz`，字段名**不一样**，这里必须都认：
 *   · `src/maintenance.mjs`  packBatch：  { path: <相对 base>, text | b64 }
 *   · `src/mem-gc.mjs`       packBatch：  { name: <文件名>, path: <相对 base>, text | b64 }
 * 共同点：`path` 都是**相对 `.trash` 目录**的路径；文本在 `text`、二进制在 `b64`(base64)。
 * 老包只有 `text`（2026-12-03 之前不存二进制），照样能读。
 *
 * ══ 用法 ══
 *
 *   node scripts/restore-pack.mjs --list                        # 列出所有包和里面的文件
 *   node scripts/restore-pack.mjs --list --grep oversize         # 只列路径含 oversize 的
 *   node scripts/restore-pack.mjs --find smwcwq8lbz3ly           # 按文件名找
 *   node scripts/restore-pack.mjs --get oversize/smwcwq8lbz3ly-532-1795499822587.txt
 *   node scripts/restore-pack.mjs --all --out D:/临时/捞回来的     # 整个包全导出来
 *
 * 默认**只读**：不加 --out 就只打印内容/摘要，一个字节都不写盘。
 * 加 --out 才落盘，而且**绝不覆盖**已存在的文件（冲突时自动加 .1 .2 后缀）。
 */
import { createReadStream, existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { join, dirname, basename, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/* ── 参数 ───────────────────────────────────────────────── */
const argv = process.argv.slice(2);
const has = (k) => argv.includes(k);
const val = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : '';
};

if (has('--help') || has('-h') || (!argv.length)) {
  console.log(`从 _packed/*.jsonl.gz 里把文件捞回来（默认只读）

  --list                      列出所有包与包内路径
  --grep <片段>               配合 --list，只列路径含该片段的
  --find <片段>               按文件名找，打印在哪个包里
  --get <包内相对路径>         把那一份的内容打到屏幕上（不写盘）
  --all                       把选中的包里所有文件导出来（要配 --out）
  --out <目录>                导出到哪里（不给就只打印，不写盘）
  --data <目录>               数据目录（默认跟程序一致：%APPDATA%\\小鱼Agent\\data）
  --pack <文件>               只看某一个包（不扫描整个 _packed 目录）

判据方向：默认只读，--out 才写，而且绝不覆盖。`);
  process.exit(0);
}

/* ── 数据目录 ───────────────────────────────────────────────
 * 跟 MEMORY 第 9 条一个规矩：**不许有兜底**。
 * 本会话里 MINI_AGENT_DATA 可能已经被设成隔离目录，`||` 兜底会把「隔离」变成「写真数据」。
 * 所以：显式 --data 优先；否则用环境变量；都没有才用程序默认目录，
 * 而且这个默认值要**打印出来**，让人看得见自己在动哪里。 */
function dataDir() {
  const explicit = val('--data');
  if (explicit) return resolve(explicit);
  const env = process.env.MINI_AGENT_DATA || process.env.XIAOYU_DATA_DIR;
  if (env) return resolve(env);
  const appdata = process.env.APPDATA;
  if (!appdata) {
    console.error('找不到数据目录：请用 --data <目录> 指定');
    process.exit(2);
  }
  return join(appdata, '小鱼Agent', 'data');
}

const DATA = dataDir();
const STATE = join(DATA, '.state');

/* ── 收包 ───────────────────────────────────────────────── */
/* 【2026-12-04 修·漏扫 `_gc`，22 个包看不见】
 * 上一版只扫三个 `_packed/`，那是 `maintenance.mjs` 的地盘。
 * 可是 mem-gc（`.state/_gc/<kind>/gc-<日期>.jsonl.gz`）才是**回收量最大的那一路**
 * ——实测 22 包 125MB，占整个 `.state` 的四成。上一版 `--list` 报「扫到 99 个包」，
 * 而 `_gc` 里还有 22 个它根本不认识。
 *
 * 更糟的是 `mem-gc.mjs:376` 那句注释（我上一轮亲手改的）写着
 * 「解包入口已经有了，两种包格式都能吃」—— **对 `_gc` 的包是句假话**：
 * 格式能吃，路径压根没被扫到。这就是 MEMORY 第 44 条说的那种毛病：
 * 说「留了恢复路径」，没当场跑一次给它看。
 *
 * 所以现在返回的不再是裸路径，而是 `{ file, prefix }`：
 *   · `_packed` 包  → prefix ''（包里 path 已经是干净的相对路径）
 *   · `_gc` 包      → prefix `_gc/<kind>/`（包里 path 形如 `\slim\<sid>\x.txt`，
 *                     不带 `.trash`，得靠前缀说清它是从哪个收纳盒出来的）
 * 加前缀还有一个好处：`--get` 时不会跟 `.trash` 里同名文件撞车。 */
function collectPacks() {
  const only = val('--pack');
  if (only) {
    const p = resolve(only);
    if (!existsSync(p)) return [];
    return [{ file: p, prefix: prefixOf(p) }];
  }
  const out = [];
  /* 三个 _packed 目录（TARGETS 里那三个 .trash 各自的 _packed） */
  for (const rel of ['memory/.trash', 'sessions/.trash', 'oversize/.trash']) {
    const dir = join(STATE, rel, '_packed');
    if (!existsSync(dir)) continue;
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (n.endsWith('.jsonl.gz')) out.push({ file: join(dir, n), prefix: '' });
    }
  }
  /* mem-gc 的收纳盒：`_gc/<kind>/gc-<日期>[-N].jsonl.gz`，kind 可能带子目录
   * （`chronicle/docs`、`chronicle/index`）—— 所以是两层 + 不限层地收。 */
  const gcRoot = join(STATE, '_gc');
  if (existsSync(gcRoot)) {
    for (const dir of walkDirs(gcRoot)) {
      let names = [];
      try { names = readdirSync(dir); } catch { continue; }
      for (const n of names) {
        if (!n.endsWith('.jsonl.gz')) continue;
        const file = join(dir, n);
        out.push({ file, prefix: prefixOf(file) });
      }
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** 递归列目录（`_gc` 底下是 `<kind>/` 再套 `<kind>`，层数不写死） */
function walkDirs(root, acc) {
  const out = acc || [];
  let ents = [];
  try { ents = readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (!e.isDirectory()) continue;
    const fp = join(root, e.name);
    out.push(fp);
    walkDirs(fp, out);
  }
  return out;
}

/** 从包路径反推它该用的前缀（`--pack` 单指一个包时也要对） */
/* 为什么 `_gc` 只加 `_gc/` 而不是 `_gc/<kind>/`：
 * mem-gc 包的 `path` 是 `String(f.path).replace(base, '')`，base 是**数据根目录**，
 * 于是它本来就带着 kind —— 实测 `\slim\<sid>\x.txt`、`\genimg\a.png`、`\chronicle\docs\y.jsonl`。
 * 再加一层 kind 会变成 `_gc/slim/slim/<sid>/...`。加 `_gc/` 只是为了「跟 `.trash` 里的同名文件分开」，
 * 让人一眼看出这份是从收纳盒里捞的、不是刚被删的。 */
function prefixOf(file) {
  const norm = file.replace(/\\/g, '/');
  return /\/\.state\/_gc\//.test(norm) ? '_gc/' : '';
}

/** 逐行读一个包（流式，内存友好 —— 包可能有几百 MB）。 */
async function eachRecord(gzPath, fn, prefix) {
  const pre = prefix || '';
  const stream = createReadStream(gzPath).pipe(createGunzip());
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  let lineno = 0;
  for await (const line of rl) {
    lineno += 1;
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; /* 坏行跳过，不炸整包 */ }
    /* 两种包字段不同：maintenance 只写 path；mem-gc 写 name + path。
     * 统一成一个 rel，后面的逻辑只认 rel。
     *
     * 【路径前缀要把两种都剥掉】实测：
     *   · maintenance：`path` = `path.relative(base, fp)` → 已经是干净的 `xxx.txt`
     *     （注：`memory/.trash` / `sessions/.trash` 那批写的是 `\memory\.trash\xxx`，
     *      `oversize/.trash` 那批写的是干净的 `xxx.txt` —— 两种都在，剥离逻辑得两边都容）
     *   · mem-gc：    `path` = `String(f.path).replace(base, '')`，而它的 base 是
     *                 **数据根目录**（不是 `.trash`），于是存成 `\slim\<sid>\x.txt`
     * 第一版没剥 `.trash`，`--get new-b.txt` 一条都匹配不上 —— 门禁当场抓出来。 */
    let rel = String(rec.path || rec.name || '').replace(/^[\\/]+/, '');
    rel = rel.replace(/^.*?\.trash[\\/]+/i, '');     // 去掉 `.trash` 之前的一切（含它本身）
    rel = rel.replace(/^[\\/]+/, '');
    if (!rel) continue;
    /* 收纳盒出来的那份加个 `_gc/` 前缀：一来 `--get` 不会跟 `.trash` 同名文件撞车，
     * 二来导出时自动还原成 `_gc/<kind>/...` 的原始布局。 */
    if (pre) rel = pre + rel.replace(/\\/g, '/');
    const isBin = typeof rec.b64 === 'string';
    await fn({
      rel,
      isBin,
      bytes: isBin ? Buffer.from(rec.b64, 'base64') : Buffer.from(String(rec.text ?? ''), 'utf8'),
      lineno,
    });
  }
}

/* ── 动作 ───────────────────────────────────────────────── */
const grep = val('--grep');
const find = val('--find');
const getPath = val('--get');
const wantAll = has('--all');
const outDir = val('--out');
const packs = collectPacks();

if (!packs.length) {
  console.error('没找到任何 .jsonl.gz。数据目录：' + DATA);
  process.exit(1);
}

if (has('--list') || find) {
  console.log('数据目录：' + DATA);
  console.log('扫到 ' + packs.length + ' 个包\n');
  let total = 0;
  for (const pk of packs) {
    const p = pk.file;
    const st = statSync(p);
    const rows = [];
    await eachRecord(p, (r) => { rows.push(r); }, pk.prefix);
    const hit = rows.filter((r) => (!grep || r.rel.includes(grep)) && (!find || r.rel.includes(find)));
    total += hit.length;
    const tag = rows.length === hit.length ? '' : ('  （共 ' + rows.length + ' 条，命中 ' + hit.length + '）');
    console.log('▪ ' + relative(DATA, p) + '  ' + (st.size / 1024).toFixed(0) + 'KB' + tag);
    const show = hit.slice(0, 60);
    for (const r of show) {
      console.log('    ' + r.rel + (r.isBin ? '  [二进制 b64]' : '  [文本]') + '  ' + r.bytes.length + ' 字节');
    }
    if (hit.length > show.length) console.log('    …还有 ' + (hit.length - show.length) + ' 条');
    console.log('');
  }
  console.log('合计命中 ' + total + ' 个文件。要正式捞出来用 --get <相对路径> 或 --all --out <目录>');
  process.exit(0);
}

if (getPath) {
  const want = getPath.replace(/\\/g, '/').replace(/^[\\/]+/, '');
  let found = false;
  for (const pk of packs) {
    await eachRecord(pk.file, async (r) => {
      if (found) return;
      if (r.rel.replace(/\\/g, '/') !== want) return;
      found = true;
      console.log('找到：' + want);
      console.log('来自：' + relative(DATA, pk.file) + '  第 ' + r.lineno + ' 行');
      console.log('大小：' + r.bytes.length + ' 字节' + (r.isBin ? '（二进制，原始内容在 b64 字段）' : ''));
      console.log('─'.repeat(60));
      if (r.isBin) {
        /* 二进制不往终端上喷，落盘才有意义 */
        if (outDir) {
          const dst = safeOut(outDir, want);
          writeFileSync(dst, r.bytes);
          console.log('已写出：' + dst);
        } else {
          console.log('（二进制内容不打印。加 --out <目录> 落盘）');
        }
      } else {
        console.log(r.bytes.toString('utf8'));
        if (outDir) {
          const dst = safeOut(outDir, want);
          writeFileSync(dst, r.bytes);
          console.log('─'.repeat(60));
          console.log('已写出：' + dst);
        }
      }
    }, pk.prefix);
    if (found) break;
  }
  if (!found) {
    console.error('没找到：' + want + '\n先跑 --list 看看有哪些路径。');
    process.exit(1);
  }
  process.exit(0);
}

if (wantAll) {
  if (!outDir) {
    console.error('--all 必须配 --out <目录>（默认只读，不给你随便写盘）');
    process.exit(2);
  }
  let n = 0;
  let skipped = 0;
  let collided = 0;
  for (const pk of packs) {
    await eachRecord(pk.file, async (r) => {
      if (grep && !r.rel.includes(grep)) return;
      if (find && !r.rel.includes(find)) return;
      /* 【不再塞 `basename(trash)` 那一层】`_packed` 的包的 rel 已经是 `.trash` 内部的相对路径，
       * 再套一层只是把三个 trash 混在一起也分不清。现在 rel 自带来源：
       *   `_packed` 包 → `xxx.md` / `sessions/sid.json`
       *   `_gc` 包     → `_gc/slim/<sid>/x.txt`、`_gc/genimg/a.png`
       * 导出来就是原目录布局，直接能对回去。 */
      const dst = safeOut(outDir, r.rel);
      /* 同一个文件在多个包里出现（同日重复打包）—— 内容一样就别重复写。
       * 但**不能只看大小**：大小一样内容不同的事故见过。比字节。 */
      if (existsSync(dst) && statSync(dst).size === r.bytes.length) {
        let same = false;
        try { same = readFileSync(dst).equals(r.bytes); } catch { same = false; }
        if (same) { skipped += 1; return; }
        collided += 1;
      }
      writeFileSync(dst, r.bytes);
      n += 1;
    }, pk.prefix);
  }
  console.log('导出 ' + n + ' 个文件到 ' + resolve(outDir));
  if (skipped) console.log('（' + skipped + ' 份内容完全相同，已有同份，跳过）');
  if (collided) console.log('（' + collided + ' 份同路径但内容不同，按 .1 .2 分开存了）');
  process.exit(0);
}

console.error('没说做什么。用 --help 看用法。');
process.exit(2);

/**
 * 落盘路径的安全化：**绝不覆盖已存在的文件**（mem-rotate 那次教训：
 * renameSync 静默盖掉一批记忆，一句话都没报）。
 * 冲突就加 `.1` `.2` … 绝不返回一个已经存在的路径。
 */
function safeOut(base, rel) {
  const clean = rel.replace(/\.\./g, '_').replace(/^[\\/]+/, '');
  let dst = join(base, clean);
  mkdirSync(dirname(dst), { recursive: true });
  if (!existsSync(dst)) return dst;
  const m = /^(.*?)(\.[^.]*)?$/.exec(basename(dst));
  const stem = m ? m[1] : basename(dst);
  const ext = (m && m[2]) || '';
  const dir = dirname(dst);
  for (let i = 1; i < 1000; i += 1) {
    const cand = join(dir, stem + '.' + i + ext);
    if (!existsSync(cand)) return cand;
  }
  return dst;   // 999 个都撞上了，认命（不会发生）
}
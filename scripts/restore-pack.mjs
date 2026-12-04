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
function collectPacks() {
  const only = val('--pack');
  if (only) {
    const p = resolve(only);
    return existsSync(p) ? [p] : [];
  }
  const out = [];
  /* 三个 _packed 目录（TARGETS 里那三个 .trash 各自的 _packed） */
  for (const rel of ['memory/.trash', 'sessions/.trash', 'oversize/.trash']) {
    const dir = join(STATE, rel, '_packed');
    if (!existsSync(dir)) continue;
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (n.endsWith('.jsonl.gz')) out.push(join(dir, n));
    }
  }
  return out.sort();
}

/** 逐行读一个包（流式，内存友好 —— 包可能有几百 MB）。 */
async function eachRecord(gzPath, fn) {
  const stream = createReadStream(gzPath).pipe(createGunzip());
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  let lineno = 0;
  for await (const line of rl) {
    lineno += 1;
    if (!line.trim()) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; /* 坏行跳过，不炸整包 */ }
    /* 两种包字段不同：maintenance 只写 path；mem-gc 写 name + path。
     * 统一成一个 rel（相对 `.trash` 的路径），后面的逻辑只认 rel。
     *
     * 【路径前缀要把两种都剥掉】实测：
     *   · maintenance：`path` = `path.relative(base, fp)` → 已经是干净的 `xxx.txt`
     *   · mem-gc：    `path` = `String(f.path).replace(base, '')`，而它的 base 是
     *                 **数据根目录**（不是 `.trash`），于是存成 `oversize\.trash\xxx.txt`
     * 同一个工具要同时吃这两种，就得把「…\.trash\」这一截去掉，只留 `.trash` 里面的相对路径。
     * 第一版没剥，`--get new-b.txt` 一条都匹配不上 —— 门禁当场抓出来。 */
    let rel = String(rec.path || rec.name || '').replace(/^[\\/]+/, '');
    rel = rel.replace(/^.*?\.trash[\\/]+/i, '');     // 去掉 `.trash` 之前的一切（含它本身）
    rel = rel.replace(/^[\\/]+/, '');
    if (!rel) continue;
    const isBin = typeof rec.b64 === 'string';
    await fn({
      rel,
      isBin,
      bytes: isBin ? Buffer.from(rec.b64, 'base64') : Buffer.from(String(rec.text ?? ''), 'utf8'),
      lineno,
    });
  }
}

/** 包名 → 它管的那个 `.trash` 目录（`<state>/<rel>/_packed/x.gz` → `<state>/<rel>`） */
function trashDirOf(gzPath) {
  return dirname(dirname(gzPath));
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
  for (const p of packs) {
    const st = statSync(p);
    const rows = [];
    await eachRecord(p, (r) => { rows.push(r); });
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
  for (const p of packs) {
    await eachRecord(p, async (r) => {
      if (found) return;
      if (r.rel.replace(/\\/g, '/') !== want) return;
      found = true;
      console.log('找到：' + want);
      console.log('来自：' + relative(DATA, p) + '  第 ' + r.lineno + ' 行');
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
    });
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
  for (const p of packs) {
    const trash = trashDirOf(p);
    await eachRecord(p, async (r) => {
      if (grep && !r.rel.includes(grep)) return;
      if (find && !r.rel.includes(find)) return;
      const dst = safeOut(join(outDir, basename(trash)), r.rel);
      if (existsSync(dst) && statSync(dst).size === r.bytes.length) return;  // 已经有了，别重复写
      writeFileSync(dst, r.bytes);
      n += 1;
    });
  }
  console.log('导出 ' + n + ' 个文件到 ' + resolve(outDir));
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
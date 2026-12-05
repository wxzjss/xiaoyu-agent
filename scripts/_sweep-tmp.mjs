/**
 * _sweep-tmp.mjs — 回归临时目录磁盘闸
 *
 * 背景：被掐断的回归会留 xy-* 目录，攒多了 C 盘 ENOSPC，所有回归起不来。
 * 用法：sweepTmpDirs({ verbose: true }) → { scanned, removed, kept, failed }
 * 规矩（宁可漏删，绝不误删正在用的）：最近 10 分钟内有改动的目录一律保留。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

/**
 * 【2026-12-05 重写·白名单是手写的，注定追不上】
 *
 * 原来这里是一串手挂的前缀（20 个）。实测（2026-12-05）：
 *   · D:\临时 里 124 个 xy* 目录 / 501.7MB，其中 xy-maintsch-（83 个）、
 *     xy-sessmodel-（71 个）**一个都不在白名单里**；
 *   · C:\...\Temp 里还压着 328 个 / 1.7GB（11-22 改位置之前的遗留），同样扫不到；
 *   · 而源码里真正用到的前缀有 **84 个**。
 *
 * 手写白名单的宿命：新增一个门禁就多一个前缀，没人记得回来加。
 * 所以改成**从源码里读**：谁 `mkdtemp(join(tmpdir(), 'xxx-'))`，谁的前缀就进名单。
 * 这是 MEMORY 第 16c 条——**读结构，不读名单**。
 *
 * 只收「字符串字面量前缀」（不含 ${}），动态拼的宁可漏收也不猜错。
 */
function prefixesFromSource() {
  const out = new Set();
  const scan = (dir) => {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (!/\.(mjs|cjs|js)$/.test(n)) continue;
      let src = '';
      try { src = fs.readFileSync(path.join(dir, n), 'utf8'); } catch { continue; }
      /**
       * 【2026-12-05 必须剥注释再扫】
       *
       * 第一版直接全文正则，结果把**我自己注释里的示例**扫成了真前缀：
       *   `'xy-foo-'`（我写的示例）、`'xxx-'`（我刚写的示例）都进了名单。
       * 拿这名单去 rmSync 别人的 `xxx-*` 目录，就是凭着一段注释删人家的文件。
       * 剥掉块注释和行注释再扫。
       */
      src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      /* mkdtempSync(join(tmpdir(), 'xy-foo-')) 以及 mkdtemp(...) 两种都收 */
      const re = /mkdtemp(?:Sync)?\s*\(\s*(?:path\.)?join\(\s*(?:os\.)?tmpdir\(\)\s*,\s*(['"`])([^'"`$]+)\1/g;
      let m;
      while ((m = re.exec(src))) {
        const p = m[2];
        /* 太短的前缀会误伤（'xy-' 会碰到别人），至少 4 个字符 */
        if (p && p.length >= 4) out.add(p);
      }
      /**
       * 【2026-12-05 加·还有两条路建临时目录，光扫 mkdtemp 抓不到】
       *
       * ① `makeTempDir('chk-deleted-')` —— 走 _tmp.mjs 统一收尾。
       *    它虽然挂了 exit 钩子，但**被 taskkill /F 强杀时钩子跑不到**，
       *    残留还是要靠清扫器。实测 D:\临时 里躺着一批 chk-deleted-*。
       * ② `mkdtemp(join(TMPROOT, 'live-'))` / `join(process.env.TEMP, 'xxx-')`
       *    —— 根不是 `tmpdir()` 而是别名变量，上面的正则匹配不到。
       *
       * 两条都补上：前者认第一个字符串字面量，后者放宽「mkdtemp 行里任何够长的字面量」。
       */
      const reHelper = /makeTempDir\s*\(\s*(['"`])([^'"`$]+)\1/g;
      while ((m = reHelper.exec(src))) {
        if (m[2] && m[2].length >= 4) out.add(m[2]);
      }
      for (const line of src.split('\n')) {
        if (!/mkdtemp(?:Sync)?\s*\(/.test(line)) continue;
        if (/tmpdir\(\)/.test(line)) continue;      // 上面已收
        const lit = /(['"`])([^'"`$]{4,})\1/g;
        let x;
        while ((x = lit.exec(line))) out.add(x[2]);
      }
    }
  };
  scan(path.join(ROOT, 'scripts'));
  scan(path.join(ROOT, 'src'));
  return out;
}

/**
 * 固定保留的「族前缀」——这些是不带 mkdtemp 字面量、但我们自己造的：
 *   xyiso-（隔离环境）、edge-boot-（Edge 启动器）、xyfin-、_wb_asar（打包临时）
 * 另外 `xy-check-` 是老叫法，源码里可能已经没了，但历史上留着一堆。
 */
const EXTRA_PREFIXES = [
  'xy-check-', 'xyiso-', 'edge-boot-', 'xyfin-', '_wb_asar',
];

/**
 * 【2026-12-05 加·写成 `mkdtemp(join(TMPROOT, 'xxx-'))` 的那批】
 *
 * 源码里还有一批不用 `tmpdir()` 而用别名变量的，正则扫不到：
 *   · `TMPROOT` / `_TMP_ROOT`  —— 都是 `tmpRoot()` 的返回值（D:\临时）
 *   · `process.env.TEMP`       —— check-gc-dedupe 这么写的
 *   · `base` / `parent`        —— 局部变量，指向的也还是临时区
 * 这些目录确实落在临时区（有人手抽验过），清扫器必须认。
 * 名字都是具体的、够长，不会误伤。
 */
const ALIAS_PREFIXES = [
  'live-', 'blocked-', 'budget-', 'merge-roll-', 'reverse-', 'dayalign-',
  'xy-gcdup-', 'xy-project-docs-', 'xy-runall-logs-', 'release-',
];

/**
 * 兜底族：**这一条是给「源码里也没写、但确实是我们的」留的**。
 * 判据用 `xy` + 一个分隔符，故意收得比白名单宽一点点：
 * 所有我们自己造的目录都以 `xy` 开头，且紧跟 `-` 或字母。
 * 但**绝不**收裸 `xy` 或超短名字（那是别人的）。
 */
const FAMILY_RE = /^xy[-_a-zA-Z0-9]/;

let _cache = null;

export function tmpPrefixes() {
  if (_cache) return _cache;
  const fromSrc = prefixesFromSource();
  for (const p of EXTRA_PREFIXES) fromSrc.add(p);
  for (const p of ALIAS_PREFIXES) fromSrc.add(p);
  _cache = [...fromSrc].sort();
  return _cache;
}

const KEEP_MS = 10 * 60 * 1000; // 最近 10 分钟动过的视为正在用

function dirMtime(dir) {
  let latest = 0;
  try {
    const st = fs.statSync(dir);
    latest = st.mtimeMs;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      try {
        const s = e.isDirectory() ? fs.statSync(p) : fs.statSync(p);
        if (s.mtimeMs > latest) latest = s.mtimeMs;
      } catch {}
    }
  } catch {}
  return latest;
}

/**
 * 该扫哪些根目录。
 *
 * 【2026-12-05 加】原来只扫 `os.tmpdir()`。但 11-22 之后临时文件搬到了
 * `D:\临时`，而**搬之前留在 C 盘的 328 个一个都没人管**（1.7GB）。
 * 现在两个都扫：系统的 + 我们自己的。
 */
export function rootsToScan() {
  const roots = new Set();
  roots.add(os.tmpdir());
  for (const c of [process.env.XY_TMP, 'D:\\临时', 'D:/临时']) {
    if (!c) continue;
    /**
     * 【2026-12-05 必须 resolve，不能用原样字符串】
     *
     * 踩过：`fs.statSync('D:\\临时')` 报 `ENOENT: 'D:\小鱼Agent\临时'` ——
     * **`'D:\临时'` 被当成了相对路径拼到 cwd 上**（`D:` 在这里被理解成
     * 「D 盘当前目录」而不是「根」）。结果旧的清扫器一次都没真扫过 D 盘，
     * 而它自己一个字都不报（try/catch 吞了）——「扫不到」和「没东西可扫」长得一样。
     * 用 resolve 钉成绝对路径。 */
    let abs;
    try { abs = path.resolve(c); } catch { continue; }
    try { if (fs.statSync(abs).isDirectory()) roots.add(abs); } catch {}
  }
  return [...roots];
}

export function sweepTmpDirs({ verbose = false } = {}) {
  const prefixes = tmpPrefixes();
  let scanned = 0, removed = 0, kept = 0, failed = 0;
  const now = Date.now();
  for (const tmp of rootsToScan()) {
    let names = [];
    try {
      const all = fs.readdirSync(tmp);
      names = all.filter((n) => prefixes.some((p) => n.startsWith(p)) || FAMILY_RE.test(n));
    } catch (e) {
      if (verbose) console.log('  [sweep-tmp] 扫不动 ' + tmp + '：' + e.message);
      continue;
    }
    for (const n of names) {
      const p = path.join(tmp, n);
      scanned++;
      if (now - dirMtime(p) < KEEP_MS) { kept++; continue; }
      try {
        fs.rmSync(p, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
        removed++;
      } catch { failed++; }
    }
  }
  if (verbose && scanned) {
    console.log(`  [sweep-tmp] 前缀 ${prefixes.length} 个，扫 ${scanned} 个测试临时目录：`
      + `删 ${removed}，留存(正在用) ${kept}，删不掉 ${failed}`);
  }
  return { scanned, removed, kept, failed };
}
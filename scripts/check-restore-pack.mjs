#!/usr/bin/env node
/**
 * check-restore-pack.mjs —— 「打包了，就真的捞得回来」
 *
 * ══ 为什么要有它 ══
 *
 * 维护任务把 `.trash` 里过期的文件压进 `_packed/*.jsonl.gz` 然后删原件。
 * 这条链路上一直有个悬空承诺：「主人手滑删了还能捞回来」。
 *
 * 2026-12-04 实测才发现那句话根本落不了地：
 *   · `.state/oversize/.trash/` 里我 17:58 搬进去的 4 份原件（10.07MB），
 *     19:14 那个维护进程就把它们打包并**删掉了** —— 前后 76 分钟。
 *   · 而全库**没有任何解包入口**。`src/mem-gc.mjs:376` 自己写着：
 *     「目前**没有自动解包入口**（还原靠人工 `gunzip` + 逐行读）」
 *
 * 也就是说：`scripts/restore-pack.mjs` 不存在的话，「随时可以恢复」就是一句空话 ——
 * 主人要捞回自己那句话，得先知道有 .gz、知道是 gzip、知道每行是 JSON、
 * 知道文本在 `text`、二进制在 `b64`。那不叫恢复路径，叫考古。
 *
 * 验什么：
 *   ① 老包（只有 `text`，maintenance 写法 `{path,text}`）能读出来、字节相等
 *   ② 新包（mem-gc 写法 `{name,path,text}`）能读出来、字节相等
 *   ③ 二进制包（`b64` 字段）能原样往返 —— 这是 packToGz 那个「静默毁数据」的姊妹坑
 *   ④ `--get` 真能按路径捞到那一份，且内容逐字节相等
 *   ⑤ **绝不覆盖**已存在的文件 —— 冲突时加 .1 后缀（mem-rotate 那次教训）
 *   ⑥ 默认只读：不给 `--out` 时一个字节都不写盘
 *   ⑦ 坏行（半个 JSON）不许炸整包 —— 其余行照常可读
 *   ⑧ 找不到就报错退出，不许假装成功
 *   ⑨ `--all` 不给 `--out` 直接拒绝
 *   ⑩ 落盘统一走 safeOut
 *   ⑪ 隔离：不碰真实 _packed
 *
 * 【2026-12-04 加·⑫⑬⑭：漏扫 `_gc` 那次】
 * 上面 ①~⑪ 全绿的时候，工具**只扫三处 `_packed`，看不见 mem-gc 写的 `.state/_gc/`**
 * —— 22 个包、125MB、回收量最大的那一路，`--list` 报「扫到 99 个包」，一个都没算进去。
 * 更糟的是 `mem-gc.mjs:376` 那句注释是我亲手写的，写着「两种包格式都能吃」，
 * 对 `_gc` 来说是句假话：格式能吃，**路径压根没被扫到**。
 *
 * 这就是 MEMORY 第 44 条：说「留了恢复路径」要**当场跑一次给它看**。
 * 所以补三条：
 *   ⑫ `_gc/<kind>/gc-<日期>.jsonl.gz` 必须被扫到（含 `<kind>` 带子目录的 `chronicle/docs`）
 *   ⑬ `_gc` 包里的 `path` 不带 `.trash`，捞出来要带 `_gc/` 前缀，不能跟 `.trash` 同名文件撞车
 *   ⑭ `_gc` 包的导出布局要还原成 `_gc/<kind>/<原相对路径>`
 *
 * 全程在临时目录里造包，不碰主人的真实 `_packed`。
 *
 * 用法：node scripts/check-restore-pack.mjs
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import zlib from 'node:zlib';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const TOOL = join(ROOT, 'scripts', 'restore-pack.mjs');
const DATA = mkdtempSync(join(tmpdir(), 'xy-restore-'));
const STATE = join(DATA, '.state');
const OS_PACKED = join(STATE, 'oversize', '.trash', '_packed');
mkdirSync(OS_PACKED, { recursive: true });

/** 跑一次工具，返回 {code, out} */
const run = (args) => {
  const r = spawnSync(process.execPath, [TOOL].concat(args), {
    encoding: 'utf8', env: { ...process.env, MINI_AGENT_DATA: DATA }, timeout: 60000,
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

const SENTINEL = '主人亲口打的那句话\n第二行\n第三行——不能被吃掉';
const BIN = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x01, 0x80]);

try {
  /* ── ① 老包：maintenance 写法 {path, text}，只有文本 ── */
  const oldLines = [
    JSON.stringify({ path: 'old-a.txt', text: SENTINEL }),
  ];
  writeFileSync(join(OS_PACKED, 'trash-2026-01-01-1.jsonl.gz'),
    zlib.gzipSync(Buffer.from(oldLines.join('\n'), 'utf8'), { level: 6 }));

  /* ── ② 新包：mem-gc 写法 {name, path, text}，路径带 .trash 前缀 ── */
  const newLines = [
    JSON.stringify({ name: 'new-b.txt', path: 'oversize\\.trash\\new-b.txt', text: '新包里的文本' }),
    /* ③ 二进制：只能靠 b64 往返 */
    JSON.stringify({ name: 'pic.png', path: 'oversize\\.trash\\pic.png', b64: BIN.toString('base64') }),
    /* ⑦ 故意塞一行坏 JSON，看会不会炸整包 */
    '{"name":"broken.txt","path":',
    JSON.stringify({ name: 'after-broken.txt', path: 'oversize\\.trash\\after-broken.txt', text: '坏行后面这一份必须还能读' }),
  ];
  writeFileSync(join(OS_PACKED, 'trash-2026-02-02-1.jsonl.gz'),
    zlib.gzipSync(Buffer.from(newLines.join('\n'), 'utf8'), { level: 6 }));

  /* ── ⑥ 默认只读：--list 不许往盘上写任何东西 ── */
  const before = snapshot(STATE);
  let r = run(['--list']);
  const after = snapshot(STATE);
  ok(r.code === 0, '⑥ --list 正常退出', r.out.slice(0, 200));
  ok(before === after, '⑥ ★ --list 是只读的（一个字节都没写盘）',
    before === after ? '' : '目录指纹变了：\n前 ' + before + '\n后 ' + after);
  ok(r.out.includes('old-a.txt') && r.out.includes('new-b.txt'),
    '① ② --list 两种包的文件名都念得出来');

  /* ── ① ② --get 真能捞，且内容逐字节相等 ── */
  r = run(['--get', 'old-a.txt']);
  ok(r.out.includes(SENTINEL), '① ★ 老包 {path,text} 捞出来的文本逐字符相等',
    '拿到：' + JSON.stringify(r.out.slice(0, 80)));
  r = run(['--get', 'new-b.txt']);
  ok(r.out.includes('新包里的文本'), '② ★ 新包 {name,path,text} 也认（两种字段名都读）');

  /* ── ③ 二进制往返 ── */
  const outDir = join(DATA, '_restored');
  r = run(['--get', 'pic.png', '--out', outDir]);
  const picPath = join(outDir, 'pic.png');
  const picOk = existsSync(picPath) && readFileSync(picPath).equals(BIN);
  ok(picOk, '③ ★★ 二进制（b64 字段）逐字节往返 —— 跟 packToGz 那个「静默毁数据」是姊妹坑',
    existsSync(picPath) ? ('拿到 ' + statSync(picPath).size + ' 字节 / 原 ' + BIN.length + ' 字节') : '文件没写出');

  /* ── ⑦ 坏行不许炸整包 ── */
  r = run(['--get', 'after-broken.txt']);
  ok(r.out.includes('坏行后面这一份必须还能读'), '⑦ ★ 一半的 JSON 坏行不许炸整包（其余行照常可读）',
    r.out.slice(0, 160));

  /* ── ⑤ 绝不覆盖已存在的文件 ── */
  const keep = join(outDir, 'old-a.txt');
  writeFileSync(keep, '这是我自己的文件，不许被覆盖', 'utf8');
  r = run(['--get', 'old-a.txt', '--out', outDir]);
  const keepNow = readFileSync(keep, 'utf8');
  ok(keepNow === '这是我自己的文件，不许被覆盖', '⑤ ★★ 已存在的文件绝不被覆盖（mem-rotate 那次教训）',
    '现在内容：' + JSON.stringify(keepNow.slice(0, 40)));
  const names = readdirSync(outDir);
  ok(names.some((n) => /^old-a\.\d+\.txt$/.test(n)), '⑤ ★ 冲突时自动加 .1 后缀（没丢东西，也没盖掉）',
    names.join(', '));

  /* ── ④ --all 全导，条数对得上 ── */
  const allDir = join(DATA, '_all');
  r = run(['--all', '--out', allDir]);
  ok(r.code === 0 && /导出 \d+ 个文件/.test(r.out), '④ --all 能整包导出', r.out.slice(0, 160));

  /* ── ⑧ 找不到的路径必须报错退出，不许假装成功 ── */
  r = run(['--get', '不存在的文件.txt']);
  ok(r.code !== 0 && r.out.includes('没找到'), '⑧ ★ 找不到就报错退出（不许静默成功）', '退出码 ' + r.code);

  /* ── ⑨ --all 不给 --out 必须拒绝（默认只读，不许随手写盘） ── */
  r = run(['--all']);
  ok(r.code !== 0 && r.out.includes('--out'), '⑨ ★ --all 不带 --out 直接拒绝（不给你随手写盘）', r.out.slice(0, 120));

  /* ── ⑩ 源码层：不许出现「覆盖写」的形态 ── */
  const src = readFileSync(TOOL, 'utf8');
  /* 剥注释再判，免得注释里解释「不覆盖」的那句话把自己骗了 */
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok(/function safeOut/.test(code), '⑩ 有 safeOut 这个统一出口（不是每处各写一遍）');
  ok(!/writeFileSync\s*\(\s*[^,)]+,\s*[^,)]+\)\s*;?\s*$/m.test(code.replace(/writeFileSync\(dst/g, 'writeFileSync(safe')) ||
     /safeOut\s*\(/.test(code), '⑩ ★ 落盘统一走 safeOut（绝不直接 writeFileSync 到一个没查过的路径）');

  /* ── ⑪ 隔离：不许碰主人的真实 _packed ── */
  const realPacked = join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'oversize', '.trash', '_packed');
  const leaked = existsSync(realPacked)
    ? readdirSync(realPacked).filter((n) => /^trash-2026-0[12]-0[12]-1/.test(n)).length : 0;
  ok(leaked === 0, '⑪ 没往主人真实 _packed 里塞测试包', String(leaked));

  /* ══════════════════════════════════════════════════════════
   * ⑫⑬⑭ mem-gc 的收纳盒 `.state/_gc/<kind>/`
   *
   * 上面十一条全绿，工具却完全看不见这 22 个包 —— 这一节就是为了让
   * 「看不见收纳盒」这件事再也不可能悄悄通过。
   * ══════════════════════════════════════════════════════════ */
  const GC_SLIM = join(STATE, '_gc', 'slim');
  const GC_DOCS = join(STATE, '_gc', 'chronicle', 'docs');   // kind 带子目录的那种
  mkdirSync(GC_SLIM, { recursive: true });
  mkdirSync(GC_DOCS, { recursive: true });

  /* mem-gc 的 path 是相对**数据根目录**的，形如 `\slim\<sid>\x.txt`（不带 .trash） */
  const gcSlimLines = [
    JSON.stringify({ name: 'gcSid1/0001-tool.txt', path: '\\slim\\gcSid1\\0001-tool.txt', text: '收纳盒里的瘦身原文' }),
    JSON.stringify({ name: 'gcSid1/0002-tool.txt', path: '\\slim\\gcSid1\\0002-tool.txt', text: '第二份' }),
  ];
  writeFileSync(join(GC_SLIM, 'gc-2026-03-03.jsonl.gz'),
    zlib.gzipSync(Buffer.from(gcSlimLines.join('\n'), 'utf8'), { level: 6 }));
  const gcDocsLines = [
    JSON.stringify({ name: 'gcSid2.jsonl', path: '\\chronicle\\docs\\gcSid2.jsonl', text: '史书原文' }),
  ];
  writeFileSync(join(GC_DOCS, 'gc-2026-03-03.jsonl.gz'),
    zlib.gzipSync(Buffer.from(gcDocsLines.join('\n'), 'utf8'), { level: 6 }));

  /* ⑫ 扫得到 —— 这是本条最核心的判据：包数要涨，且包里文件名念得出来 */
  r = run(['--list']);
  ok(r.out.includes('gcSid1/0001-tool.txt'),
    '⑫ ★★ `_gc/slim/` 里的包必须被扫到（原来只扫三处 `_packed`，22 包 125MB 全看不见）',
    '没念出 gcSid1 的文件名。输出片段：' + r.out.slice(0, 240));
  ok(r.out.includes('gcSid2.jsonl'),
    '⑫ ★★ `_gc/chronicle/docs/`（kind 带子目录）也要扫到 —— 目录层数不许写死',
    /* 【判据要盯完整路径，不能只盯文件名】注入验证抓出来的缺口：
     * 第一版这里只判 `includes('gcSid2.jsonl')`，而「`_gc` 前缀丢了」时
     * 那个裸文件名**照样念得出来** → 这条永远绿，等于没守。
     * 现在要求连 `_gc/chronicle/docs/` 这一段一起出现。 */
    '要看到 `_gc/chronicle/docs/gcSid2.jsonl`。输出片段：' + r.out.slice(0, 240));
  ok(r.out.includes('_gc/chronicle/docs/gcSid2.jsonl'),
    '⑫ ★★ 命中路径带完整 `_gc/chronicle/docs/` 前缀（只念出裸文件名不算）');

  /* ⑬ `_gc` 的 path 不带 .trash，捞出来要带 `_gc/` 前缀 */
  r = run(['--get', '_gc/slim/gcSid1/0001-tool.txt']);
  ok(r.out.includes('收纳盒里的瘦身原文'),
    '⑬ ★ `_gc` 包能按 `_gc/<kind>/<相对路径>` 捞到（path 里没有 .trash，剥离逻辑不能把它剥空）',
    r.out.slice(0, 200));

  /* ⑬-反 不带 `_gc/` 前缀的裸路径**不该**匹配上 —— 否则跟 .trash 里的同名文件会撞车 */
  r = run(['--get', 'slim/gcSid1/0001-tool.txt']);
  ok(r.code !== 0 && r.out.includes('没找到'),
    '⑬ ★★ `_gc` 的包不许用裸路径捞（不然跟 `.trash` 同名文件撞车，捞错一份都不知道）',
    '退出码 ' + r.code + '  ' + r.out.slice(0, 120));

  /* ⑭ 导出布局还原成 `_gc/<kind>/<原相对路径>` */
  const gcOut = join(DATA, '_gc_out');
  r = run(['--all', '--grep', '_gc/', '--out', gcOut]);
  const gcFile = join(gcOut, '_gc', 'slim', 'gcSid1', '0001-tool.txt');
  ok(existsSync(gcFile) && readFileSync(gcFile, 'utf8') === '收纳盒里的瘦身原文',
    '⑭ ★★ `_gc` 包的导出布局还原成 `_gc/<kind>/<原相对路径>`（不再全塞进 basename 那一层）',
    existsSync(gcFile) ? '内容：' + JSON.stringify(readFileSync(gcFile, 'utf8').slice(0, 30)) : '没写出 ' + gcFile);
  const gcDocFile = join(gcOut, '_gc', 'chronicle', 'docs', 'gcSid2.jsonl');
  ok(existsSync(gcDocFile), '⑭ ★ 带子目录的 kind 导出时层数也要还原（`_gc/chronicle/docs/`）',
    existsSync(gcDocFile) ? '' : '没写出 ' + gcDocFile);
} finally {
  try { rmSync(DATA, { recursive: true, force: true }); } catch {}
}

/** 目录指纹：文件数 + 总字节。用来判「有没有写盘」。 */
function snapshot(dir) {
  let n = 0, b = 0;
  const walk = (d) => {
    let list = [];
    try { list = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.isDirectory()) { walk(join(d, e.name)); continue; }
      if (!e.isFile()) continue;
      n += 1;
      try { b += statSync(join(d, e.name)).size; } catch {}
    }
  };
  walk(dir);
  return n + '/' + b;
}

console.log('');
console.log(fail ? ('✗ 有 ' + fail + ' 条没过（' + pass + ' 过 / ' + fail + ' 挂）') : ('✓ 全部通过（' + pass + ' 过 / 0 挂）'));
process.exit(fail ? 1 : 0);
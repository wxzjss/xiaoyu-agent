#!/usr/bin/env node
/**
 * check-gc-dedupe.mjs —— `_gc` 收纳盒里的重复包要收，但**只收内容完全一样的**
 *
 * ══ 为什么要有它 ══
 *
 * `mem-gc.mjs:481` 那句 `if (e.name.startsWith('_')) continue;` 让 `_gc` 永远不被自己扫到
 * —— 收纳盒不该套娃，这条理由成立。但「永远不扫」被当成了「永远不清」：
 * 实测 22 包 125MB，最老 11-18 的，**没有任何上限**。这个模块只管往里搬，从不管搬多少。
 *
 * 里面有三对 md5 完全相同的重复包，成因是 `scripts/maint.mjs` 原来**无并发锁**：
 * 两轮同时在对方删完之前扫到同一批孤儿，各自打了一份包。锁已补，但历史重复包还在。
 *
 * ══ 这条判据最难的地方：不许把「不同内容」当成重复 ══
 *
 * 同名不同内容是最危险的情况（mem-rotate 那次：renameSync 静默盖掉一批记忆）。
 * 所以判「重复」要**两道都比**：压缩后字节 + 解压后文本。
 *
 * ══ 【隔离必须用子进程，不能在同进程里改 env】══
 *
 * `src/config.mjs:146` 是 `dataDir: DATA`，在**模块加载那一刻**就求值定死。
 * 我这个门禁第一版写的是「先 `process.env.MINI_AGENT_DATA = DATA`，再 `await import`」——
 * 看着像隔离好了，实际 `config.mjs` 可能早在别的 import 链上被加载过，`DATA` 还是默认真目录；
 * 就算没被加载过，只要顺序差一步就写真数据（MEMORY 第 14a/94 条同一个病）。
 * 症状：门禁 ①⑥⑦ 全挂、`dropped=0`，我自己先怀疑压缩不确定、怀疑分组键，
 * 兜了一圈才发现是**根本没在隔离目录里干活**。
 *
 * 现在的做法：每个用例起一个**子进程**，env 在 spawn 时就给死，子进程里
 * `import` 完立刻读 `config.dataDir` 自证「我开的是哪个目录」，不对就自己退 1。
 *
 * 验什么：
 *   ① 内容完全相同的两份 → 搬走一份，留最老的（mtime 最早的）
 *   ② **内容不同（哪怕只差一个字节）→ 一份都不动** ← 这条最重要
 *   ③ 只有一份时（没有重复）→ 一份都不动
 *   ④ 走 `.trash`，不是 unlink（主人规矩「不删，只压缩」）
 *   ⑤ 不同 kind 的包就算碰巧一样也**不许互删**（两套独立回收线）
 *   ⑥ dryRun 只报不动（前后目录指纹相同）
 *   ⑦ 单组三个包（1 基准 + 2 重复）→ 只搬 2 份，基准留住
 *   ⑧ 搬完必须 `existsSync` 复核
 *   ⑨ 读不出来的包不参与（读不出 ≠ 空 ≠ 可删）
 *   ⑩ **明确不做按天数淘汰**：源码里不许出现按 mtime 判超期的删除逻辑
 *   ⑪ 隔离：子进程自己报出 dataDir，且不碰真实 `_gc`
 *
 * 用法：node scripts/check-gc-dedupe.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const MOD = path.join(ROOT, 'src', 'mem-gc.mjs');

const mkData = () => fs.mkdtempSync(path.join(process.env.TEMP || 'D:/临时', 'xy-gcdup-'));
const mk = (GC, rel, recs) => {
  const fp = path.join(GC, rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, zlib.gzipSync(Buffer.from(recs.map((r) => JSON.stringify(r)).join('\n'), 'utf8'), { level: 6 }));
  return fp;
};
const age = (fp, days) => {
  const t = new Date(Date.now() - days * 86400000);
  try { fs.utimesSync(fp, t, t); } catch {}
};

/** 起子进程跑 dedupeGcPacks，返回 {ok, dataDir, res, err} */
const runDedupe = (DATA, dryRun) => {
  const script = [
    "import path from 'node:path';",
    "const { config } = await import(" + JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href) + ");",
    "/* 自证：我开的到底是不是隔离目录 */",
    "if (path.resolve(config.dataDir) !== path.resolve(process.env.MINI_AGENT_DATA)) {",
    "  console.log(JSON.stringify({ wrong: true, got: config.dataDir, want: process.env.MINI_AGENT_DATA }));",
    "  process.exit(3);",
    "}",
    "const { dedupeGcPacks } = await import(" + JSON.stringify(pathToFileURL(MOD).href) + ");",
    "const res = dedupeGcPacks({ dryRun: " + (dryRun ? 'true' : 'false') + " });",
    "console.log(JSON.stringify({ dataDir: config.dataDir, res }));",
  ].join('\n');
  const fp = path.join(DATA, '_runner.mjs');
  fs.writeFileSync(fp, script, 'utf8');
  const r = spawnSync(process.execPath, [fp], {
    encoding: 'utf8', timeout: 60000,
    env: { ...process.env, MINI_AGENT_DATA: DATA },
  });
  let parsed = null;
  try { parsed = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch {}
  return { code: r.status, parsed, out: (r.stdout || '') + (r.stderr || '') };
};

const dirs = [];
try {
  /* ══════════ ①④ 内容完全相同 → 搬走较新的那份 ══════════ */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const a1 = mk(GC, 'folded/gc-2026-01-01.jsonl.gz', [{ name: 'a.txt', path: '\\folded\\a.txt', text: '主人那句话\n第二行' }]);
    const a2 = mk(GC, 'folded/gc-2026-01-01-2.jsonl.gz', [{ name: 'a.txt', path: '\\folded\\a.txt', text: '主人那句话\n第二行' }]);
    age(a1, 10); age(a2, 9);
    const r = runDedupe(DATA, false);
    /* 先自证隔离 —— 这一条不过，后面全都没意义 */
    ok(r.parsed && r.parsed.dataDir && path.resolve(r.parsed.dataDir) === path.resolve(DATA),
      '隔离 ★★★ 子进程开的确实是隔离目录（config.dataDir 在加载时就定死，同进程改 env 无效）',
      r.out.slice(0, 300));
    const res = (r.parsed && r.parsed.res) || {};
    ok(res.dropped === 1, '① 内容完全相同的两份 → 搬走 1 份', 'dropped=' + res.dropped + ' ' + r.out.slice(0, 200));
    ok(fs.existsSync(a1), '① ★ 留最老的那份（mtime 最早的当基准）');
    ok(!fs.existsSync(a2), '① ★ 较新的重复包被搬走');
    ok(fs.existsSync(path.join(GC, 'folded', '.trash', 'gc-2026-01-01-2.jsonl.gz')),
      '④ ★★ 走 `.trash`，不是 unlink（主人规矩「不删，只压缩」）');
    ok(!fs.existsSync(path.join(GC, 'folded', '.trash', 'gc-2026-01-01.jsonl.gz')),
      '④ ★ 基准那份**没有**被搬进 .trash（只搬重复的，不是无脑清目录）');
  }

  /* ══════════ ② 内容差一个字节 → 一份都不动 ══════════ */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const b1 = mk(GC, 'slim/gc-2026-02-02.jsonl.gz', [{ name: 'b.txt', path: '\\slim\\b.txt', text: '内容一模一样' }]);
    const b2 = mk(GC, 'slim/gc-2026-02-02-2.jsonl.gz', [{ name: 'b.txt', path: '\\slim\\b.txt', text: '内容一模一样!' }]);
    age(b1, 10); age(b2, 9);
    const res = (runDedupe(DATA, false).parsed || {}).res || {};
    ok(res.dropped === 0 && fs.existsSync(b1) && fs.existsSync(b2),
      '② ★★★ 内容差一个字节 → 一份都不许动（同名不同内容是最危险的情况）',
      'dropped=' + res.dropped + ' b1=' + fs.existsSync(b1) + ' b2=' + fs.existsSync(b2));
  }

  /* ══════════ ③ 只有一份 → 不动 ══════════ */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const c1 = mk(GC, 'tool-out/gc-2026-03-03.jsonl.gz', [{ name: 'c.txt', path: '\\tool-out\\c.txt', text: '独一份' }]);
    const res = (runDedupe(DATA, false).parsed || {}).res || {};
    ok(res.dropped === 0 && fs.existsSync(c1), '③ 只有一份 → 一份都不动', 'dropped=' + res.dropped);
  }

  /* ══════════ ⑤ 不同 kind 碰巧一样 → 不许互删 ══════════ */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const d1 = mk(GC, 'folded/gc-2026-04-04.jsonl.gz', [{ name: 'x.txt', path: '\\x.txt', text: '相同内容' }]);
    const d2 = mk(GC, 'slim/gc-2026-04-04.jsonl.gz', [{ name: 'x.txt', path: '\\x.txt', text: '相同内容' }]);
    const res = (runDedupe(DATA, false).parsed || {}).res || {};
    ok(res.dropped === 0 && fs.existsSync(d1) && fs.existsSync(d2),
      '⑤ ★★ 不同 kind 的包内容碰巧一样也不许互删（两个目录是两套独立回收线）',
      'dropped=' + res.dropped);
  }

  /* ══════════ ⑥⑦⑧ dryRun 只报不动 / 三包只搬两份 ══════════ */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const e1 = mk(GC, 'folded/gc-2026-05-05.jsonl.gz', [{ name: 'e.txt', path: '\\e.txt', text: '重复内容' }]);
    const e2 = mk(GC, 'folded/gc-2026-05-05-2.jsonl.gz', [{ name: 'e.txt', path: '\\e.txt', text: '重复内容' }]);
    age(e1, 10); age(e2, 9);
    const s1 = snap(GC);
    const dry = (runDedupe(DATA, true).parsed || {}).res || {};
    const s2 = snap(GC);
    ok(dry.groups === 1 && dry.dropped === 0, '⑥ ★ dryRun 能报出「有 1 组重复」且 dropped=0', 'groups=' + dry.groups + ' dropped=' + dry.dropped);
    ok(s1 === s2, '⑥ ★★ dryRun 一个字节都不动（目录指纹前后相同）', s1 === s2 ? '' : '前 ' + s1.slice(0, 100) + ' 后 ' + s2.slice(0, 100));

    const e3 = mk(GC, 'folded/gc-2026-05-05-3.jsonl.gz', [{ name: 'e.txt', path: '\\e.txt', text: '重复内容' }]);
    age(e3, 8);
    const res = (runDedupe(DATA, false).parsed || {}).res || {};
    ok(res.dropped === 2 && fs.existsSync(e1), '⑦ ★ 1 基准 + 2 重复 → 只搬 2 份，基准留住', 'dropped=' + res.dropped);
    ok(!fs.existsSync(e2) && !fs.existsSync(e3), '⑧ ★ 原件目录里真没了（不是「报了成功其实还在」）');
    ok(fs.existsSync(path.join(GC, 'folded', '.trash', 'gc-2026-05-05-2.jsonl.gz'))
      && fs.existsSync(path.join(GC, 'folded', '.trash', 'gc-2026-05-05-3.jsonl.gz')),
      '⑧ ★ 两份都在 `.trash` 里（真搬走了，不是删了）');
  }

  /* ══════════ ⑨ 读不出来的包不参与判定 ══════════ */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const f1 = mk(GC, 'folded/gc-2026-06-06.jsonl.gz', [{ name: 'f.txt', path: '\\f.txt', text: '正常' }]);
    const f2 = path.join(GC, 'folded', 'gc-2026-06-06-2.jsonl.gz');
    fs.mkdirSync(path.dirname(f2), { recursive: true });
    fs.writeFileSync(f2, Buffer.from('这不是 gzip，是坏文件'));
    age(f1, 10); age(f2, 9);
    const res = (runDedupe(DATA, false).parsed || {}).res || {};
    ok(fs.existsSync(f1) && fs.existsSync(f2), '⑨ ★★ 读不出来的包不许参与判定（读不出 ≠ 空 ≠ 可删）',
      'dropped=' + res.dropped + ' f2=' + fs.existsSync(f2));
  }

  /* ══════════ ⑩ 源码层：不许按天数淘汰，必须真有内容比对 ══════════ */
  {
    const src = fs.readFileSync(MOD, 'utf8');
    const fnSeg = (/export function dedupeGcPacks\s*\([\s\S]*?\n\}/.exec(src) || [''])[0];
    const fnCode = fnSeg.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    ok(fnCode.length > 200, '⑩ 抠到了 dedupeGcPacks 函数体', 'len=' + fnCode.length);
    ok(!/cutoff|86400000|days\s*\*/.test(fnCode),
      '⑩ ★★ dedupeGcPacks 里不许出现按天数判超期的逻辑（那些包是唯一副本，超期≠没人要）',
      '函数体里找到了 cutoff/days 字样');
    /**
     * 【2026-12-05 改·这条原来锁的是字面量，把真修复拦死了】
     *
     * 原来写的是 `/keepBuf/ && /keepText/` —— 要求必须有个叫 `keepText` 的变量。
     * 而这次的真实缺陷恰恰出在「解压成文本」这件事上：`_gc/genimg/` 那对包
     * 解压后 **951MB**，`toString('utf8')` 抛 `Cannot create a string longer than
     * 0x1fffffe8 characters`，被 catch 吞掉 → `groups=0`，两对 668.8MB 的重复包永远收不到。
     * 我把第二道比对改成纯字节（`gunzipSync(x).equals(...)`）之后，
     * `keepText` 这个变量名消失了，这条断言就会红 —— 而它红的方向是错的：
     * 我修好了，它却说我不对。（MEMORY 第 11 条：守语义不守字面。）
     *
     * 现在的判据是**它要保证的事**：
     *   · 有两道比对（第二道只在压缩字节不同时才跑）；
     *   · 第二道比的是**字节**，函数体里**不许出现 toString**（那才是真危害）。
     */
    ok(/keepBuf/.test(fnCode) && /keepRaw/.test(fnCode),
      '⑩ ★★ 真有「压缩字节 + 解压字节」两道比对（不是只看文件名后缀）',
      'keepBuf=' + /keepBuf/.test(fnCode) + ' keepRaw=' + /keepRaw/.test(fnCode));
    ok(!/toString\s*\(\s*['"]utf8/.test(fnCode),
      '⑩ ★★★ 比对过程一个字符串都不造（解压后 951MB 的包 toString 必抛，然后被 catch 吞掉）',
      '函数体里出现了 toString(utf8)：' + ((fnCode.match(/[^\n]*toString\s*\(\s*['"]utf8[^\n]*/) || [''])[0]));
    ok(/gunzipSync\([^)]*\)\.equals\(|\.equals\(\s*keepRaw/.test(fnCode),
      '⑩ ★★ 第二道是字节级 equals（不是文本相等）');
    ok(/renameSync/.test(fnCode) && !/unlinkSync/.test(fnCode),
      '⑩ ★★ 只 renameSync 进 .trash，函数里**没有** unlinkSync（不直删）',
      /unlinkSync/.test(fnCode) ? '函数体里出现了 unlinkSync' : '');
    ok(/skipped/.test(fnCode),
      '⑩ ★★ 读不出/解不开的包要计数上报（不然「没有重复」和「比不出来」长得一样）');
  }

  /* ══════════ ⑪ 隔离：没往真实 _gc 塞测试包 ══════════ */
  {
    const realGc = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', '_gc');
    const marks = ['2026-01-01', '2026-02-02', '2026-03-03', '2026-04-04', '2026-05-05', '2026-06-06'];
    let leak = 0;
    for (const d of marks) {
      for (const kind of ['folded', 'slim', 'tool-out']) {
        const fp = path.join(realGc, kind, 'gc-' + d + '.jsonl.gz');
        if (fs.existsSync(fp)) leak += 1;
      }
    }
    ok(leak === 0, '⑪ 没往主人真实 `_gc` 里塞测试包', String(leak));
  }

  /**
   * ══════════ ⑫ ★★★ 大包（解压后超 512MB）也必须能比出来 ══════════
   *
   * 【为什么补这条】⑩ 那组全是**几十字节**的小包，怎么比都绿。而真实故障在
   * `_gc/genimg/`：两个 md5 完全相同的包，压缩后各 668.8MB、**解压后 951MB**。
   * 旧代码第二道比 `gunzipSync(buf).toString('utf8')` → 抛
   * `Cannot create a string longer than 0x1fffffe8 characters` → 被 catch 吞 →
   * `groups=0`，主人看到的是「收纳盒没有重复包」。
   *
   * 这条就是拿同一份 951MB 的规模去压它：两个 gzip 字节完全相同的**大包**，
   * 必须报出 1 组、搬走 1 份。
   *
   * 负载：600MB 的不可 utf8 往返数据（b64 后约 800MB，解压后肯定越 512MB）。
   * 跑一次约 30~50 秒。这时间值 —— 上一版这条要是存在，线上那两对就不会白躺。
   */
  {
    const DATA = mkData(); dirs.push(DATA);
    const GC = path.join(DATA, '.state', '_gc');
    const bigDir = path.join(GC, 'genimg');
    fs.mkdirSync(bigDir, { recursive: true });

    /* 造一份 600MB 的负载（分 60 条，每条 10MB），写进一个包 */
    const lines = [];
    for (let i = 0; i < 60; i++) {
      const buf = Buffer.allocUnsafe(10 * 1048576);
      for (let o = 0; o < buf.length; o += 4096) buf.fill((i * 17 + o) & 0xff, o, Math.min(o + 4096, buf.length));
      buf[0] = 0xff; buf[1] = 0xfe;
      lines.push(JSON.stringify({ name: 'big-' + i + '.png', path: '\\genimg\\big-' + i + '.png', b64: buf.toString('base64') }));
    }
    /* 分批压，别在门禁自己这里造出 800MB 单字符串 */
    const gzParts = [];
    for (let i = 0; i < lines.length; i += 10) {
      gzParts.push(zlib.gzipSync(Buffer.from(lines.slice(i, i + 10).join('\n'), 'utf8'), { level: 6 }));
    }
    const gzBuf = Buffer.concat(gzParts);
    const a1 = path.join(bigDir, 'gc-2026-01-01.jsonl.gz');
    const a2 = path.join(bigDir, 'gc-2026-01-01-2.jsonl.gz');
    fs.writeFileSync(a1, gzBuf);
    fs.writeFileSync(a2, gzBuf);
    age(a1, 3); age(a2, 2);
    const rawMB = Math.round(zlib.gunzipSync(gzBuf).length / 1048576);
    console.log('    · 造了两个完全相同的包：压缩后 ' + (gzBuf.length / 1048576).toFixed(1) + 'MB，解压后 ' + rawMB + 'MB');

    const r = runDedupe(DATA, false);
    const res = (r.parsed && r.parsed.res) || {};
    /* 【注意】本文件的 ok 签名是 (cond, label, extra)，与其它门禁的 (name, cond, detail) 相反。
     * 我第一版按别处的习惯传了 (label, cond)，结果标签打印成「true」、
     * pass 计数成了字符串 —— 断言看似全过，其实标签全是「true」，等于没看。
     * 以后往这个文件加断言，条件在前、标签在后。 */
    ok(res.groups === 1, '⑫ ★★★ 解压后 ' + rawMB + 'MB（越 512MB）的重复包，仍然报出 1 组',
      'groups=' + res.groups + ' 输出：' + r.out.slice(-400));
    ok(res.dropped === 1, '⑫ ★★★ 而且是真搬走了 1 份（不是「找到了但一份没搬」）',
      'dropped=' + res.dropped);
    ok(fs.existsSync(a1) && !fs.existsSync(a2)
      && fs.existsSync(path.join(bigDir, '.trash', 'gc-2026-01-01-2.jsonl.gz')),
      '⑫ ★★ 最老的那份留着、较新的进了 .trash',
      'a1=' + fs.existsSync(a1) + ' a2=' + fs.existsSync(a2));
    ok(res.skipped === 0, '⑫ ★★★ 没有包因为「解不开」被静默跳过（skipped 必须是 0）',
      'skipped=' + res.skipped);
    /* 反向：这一条不许靠「把所有包都跳过」蒙过去 */
    ok(res.groups > 0 && res.dropped > 0, '⑫ 反向：两组数都非零，证明不是「全跳过」蒙对的');
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
  }
} finally {
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
}

/** 目录指纹：路径 → 大小的有序串 */
function snap(dir) {
  const out = [];
  const walk = (d) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) { out.push('D ' + path.relative(dir, fp)); walk(fp); continue; }
      try { out.push('F ' + path.relative(dir, fp) + ' ' + fs.statSync(fp).size); } catch {}
    }
  };
  walk(dir);
  return out.join('|');
}

console.log('');
console.log(fail ? ('✗ 有 ' + fail + ' 条没过（' + pass + ' 过 / ' + fail + ' 挂）') : ('✓ 全部通过（' + pass + ' 过 / 0 挂）'));
process.exit(fail ? 1 : 0);

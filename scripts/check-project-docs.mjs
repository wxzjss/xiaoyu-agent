#!/usr/bin/env node
/**
 * check-project-docs.mjs — 【分层项目指令（AGENTS.md / CLAUDE.md）门禁】
 *
 * 对应计划书 §P0-2。这个功能的风险不是「算错」而是「算多了」：
 *   · 主人没写约定文件时，上下文里多一个字 → 前缀缓存全废（她每轮都变慢）；
 *   · 同名文件注入两遍 / 子目录里的 AGENTS.md 被递归捡进来 → 她读到一堆无关说明；
 *   · 文件是二进制 / 1MB 日志 → 解码出乱码喂给模型，比不注入更糟；
 *   · 读盘抛错把整轮打挂 → 为了一个可选的说明书把主链路搞死。
 * 所以这里每条断言都在钉「不该发生的注入」和「不该冒出来的异常」。
 *
 * 为什么不并进别的门禁：分层发现 / 预算 / 缓存只有一份实现，单独一条脚本才能逐条钉住；
 * 并进 check-prompt-* 之类会让那条门禁一红就分不清是格式化坏了还是项目说明多注入了。
 *
 * 它验的开关（脚本自己临时改、测完还原，不污染真实环境）：
 *   PROJECT_DOCS（关掉零注入）、PROJECT_DOC_MAX_BYTES（预算）、PROJECT_DOCS_CACHE_MS（TTL）、
 *   PROJECT_DOCS_UNTRUSTED（整层跳过）、PROJECT_DOCS_MAX_FILE_BYTES（单文件上限）。
 *
 * 隔离：全部在 os.tmpdir() 下造三层目录，显式传 roots，绝不碰真实 .state / 工作区，
 * 也绝不创建仓库根下的 AGENTS.md（那是主人的文件）。
 *
 * 失败时的行为：只影响这条门禁（exit 1、逐条 [FAIL]、不静默吞）；临时目录无论成败都删，
 * 不改任何产品数据 —— 门禁红是给人看的，不是让主链路出事的。
 * 跑法：node scripts/check-project-docs.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverProjectDocs, projectDocsBlock, clearProjectDocsCache, PROJECT_DOCS_TITLE,
} from '../src/harness/project-docs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_KEYS = ['PROJECT_DOCS', 'PROJECT_DOC_MAX_BYTES', 'PROJECT_DOCS_CACHE_MS',
  'PROJECT_DOCS_MAX_FILE_BYTES', 'PROJECT_DOCS_UNTRUSTED'];
const SAVED_ENV = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));

let n = 0;
let bad = 0;
function ok(name, cond, extra) {
  n++;
  if (!cond) bad++;
  console.log((cond ? '  [ok] ' : '  [FAIL] ') + name + (extra ? '  ' + extra : ''));
}

/** 临时根：TEMP 可能没配（DSH 的裸环境就没有），逐个退，最后才报错 */
function makeTmp() {
  const bases = [process.env.TMP, process.env.TEMP, os.tmpdir(), os.homedir()].filter(Boolean);
  let lastErr = null;
  for (const base of bases) {
    try {
      fs.mkdirSync(base, { recursive: true });
      return fs.mkdtempSync(path.join(base, 'xy-project-docs-'));
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error('找不到可写临时目录：' + (lastErr && lastErr.message));
}

const TMP = makeTmp();
const w = (p, s) => fs.writeFileSync(p, s, 'utf8');

/** 造一组「外层 ⊃ 中间 ⊃ 内层」的嵌套目录（嵌套才能顺带验段头的相对路径） */
function fresh(label) {
  const outer = path.join(TMP, label, 'outer');
  const mid = path.join(outer, 'mid');
  const inner = path.join(mid, 'inner');
  fs.mkdirSync(inner, { recursive: true });
  return { outer, mid, inner, roots: [outer, mid, inner] };
}

function run() {
  /* ① 三层顺序：外层先、内层后（内层更具体，必须后出现，模型才不会把外层当覆盖） */
  {
    const t = fresh('order');
    w(path.join(t.outer, 'AGENTS.md'), 'OUTER-约定');
    w(path.join(t.mid, 'CLAUDE.md'), 'MID-约定');
    w(path.join(t.inner, 'AGENTS.override.md'), 'INNER-约定');
    const r = discoverProjectDocs({ roots: t.roots });
    const i1 = r.text.indexOf('OUTER-约定');
    const i2 = r.text.indexOf('MID-约定');
    const i3 = r.text.indexOf('INNER-约定');
    ok('三层顺序：外层在前、内层在后', i1 >= 0 && i1 < i2 && i2 < i3, '位置 ' + i1 + ',' + i2 + ',' + i3);
    ok('段头标的是相对路径（能看出这条来自哪一层）',
      r.text.includes('## mid/CLAUDE.md') && r.text.includes('## mid/inner/AGENTS.override.md'));
  }

  /* ② 跨层**拼接**，不按文件名覆盖（Codex agents_md.rs 的语义：目录间整链拼接，
   *   override 只作用于同一目录）。第一版这里是"内层覆盖外层"，被 reviewer-b R1-05 判错，
   *   已按 Codex 原文改正 —— 断言也一起改，否则门禁会锁住错误语义。 */
  {
    const t = fresh('shadow');
    w(path.join(t.outer, 'AGENTS.md'), 'OLD-OUTER');
    w(path.join(t.inner, 'AGENTS.md'), 'NEW-INNER');
    const r = discoverProjectDocs({ roots: t.roots });
    ok('跨层同名文件两份都在（外层不被内层吃掉）',
      r.files.length === 2 && r.text.includes('OLD-OUTER') && r.text.includes('NEW-INNER'));
    ok('外层仍排在内层之前（后出现的更具体）',
      r.text.indexOf('OLD-OUTER') < r.text.indexOf('NEW-INNER'));
    ok('不因为同名而记 skipped（拼接不是覆盖）',
      !r.skipped.some((s) => String(s).includes('覆盖')));
  }

  /* ③ 同层 override 优先 */
  {
    const t = fresh('override');
    w(path.join(t.inner, 'AGENTS.md'), 'PLAIN');
    w(path.join(t.inner, 'AGENTS.override.md'), 'OVERRIDE-WINS');
    const r = discoverProjectDocs({ roots: [t.inner] });
    ok('同目录 AGENTS.override.md 优先于 AGENTS.md',
      r.files.length === 1 && r.files[0].kind === 'OVERRIDE'
      && r.text.includes('OVERRIDE-WINS') && !r.text.includes('PLAIN'));
  }

  /* ④ CLAUDE.md 兜底；有 AGENTS.md 时一层只取一份 */
  {
    const t = fresh('claude');
    w(path.join(t.outer, 'CLAUDE.md'), 'CLAUDE-FALLBACK');
    const r = discoverProjectDocs({ roots: [t.outer] });
    ok('CLAUDE.md 作为 AGENTS.md 缺失时的兜底',
      r.files.length === 1 && r.files[0].kind === 'CLAUDE' && r.text.includes('CLAUDE-FALLBACK'));
    w(path.join(t.outer, 'AGENTS.md'), 'AGENTS-WINS');
    const r2 = discoverProjectDocs({ roots: [t.outer] });
    ok('有 AGENTS.md 时不再取同层 CLAUDE.md',
      r2.files.length === 1 && r2.files[0].kind === 'AGENTS' && !r2.text.includes('CLAUDE-FALLBACK'));
  }

  /* ⑤ 字节预算：截断必须有注记、必须不切坏中文 */
  {
    const t = fresh('budget');
    w(path.join(t.outer, 'AGENTS.md'), 'A'.repeat(10000));
    const r = discoverProjectDocs({ roots: [t.outer], maxBytes: 4000 });
    ok('超预算：截断且注入字节数落在预算内',
      r.truncated && r.bytes === 4000 && r.totalBytes === 10000, 'bytes=' + r.bytes);
    ok('截断文案写明还有多少字节没注入（不许静默丢）',
      r.text.includes('[已截断：还有 6000 字节未注入，用 read_file 看原文]'));
    const cn = fresh('budget-cn');
    w(path.join(cn.outer, 'AGENTS.md'), '中文约定'.repeat(1000));
    const rc = discoverProjectDocs({ roots: [cn.outer], maxBytes: 4001 });
    ok('按字节截断不切坏中文（不出现替换符）',
      rc.truncated && rc.bytes <= 4001 && !rc.text.includes('\uFFFD'));
  }

  /* ⑥ 没文件 → 空串（前缀零变化），且不抛 */
  {
    const t = fresh('nofile');
    ok('没有任何说明文件 → projectDocsBlock() 返回空串', projectDocsBlock({ roots: t.roots }) === '');
    const d = discoverProjectDocs({ roots: t.roots });
    ok('没有说明文件 → text/files 都空、truncated=false',
      d.text === '' && d.files.length === 0 && d.truncated === false);
  }

  /* ⑦ 空数组 roots：不抛、返回空串 */
  {
    let threw = false;
    let block = null;
    let found = null;
    try {
      block = projectDocsBlock({ roots: [] });
      found = discoverProjectDocs({ roots: [] });
    } catch {
      threw = true;
    }
    ok('roots 传空数组 → 空串且不抛', !threw && block === '' && found.text === '');
  }

  /* ⑧ 开关：PROJECT_DOCS=0 零注入，改回来立刻生效 */
  {
    const t = fresh('off');
    w(path.join(t.outer, 'AGENTS.md'), 'SHOULD-NOT-APPEAR');
    const before = projectDocsBlock({ roots: [t.outer] });
    process.env.PROJECT_DOCS = '0';
    let off = null;
    try {
      off = projectDocsBlock({ roots: [t.outer] });
    } finally {
      if (SAVED_ENV.get('PROJECT_DOCS') === undefined) delete process.env.PROJECT_DOCS;
      else process.env.PROJECT_DOCS = SAVED_ENV.get('PROJECT_DOCS');
    }
    ok('PROJECT_DOCS=0 → 零注入（关掉后立刻空串）',
      before.includes('SHOULD-NOT-APPEAR') && off === '');
    ok('PROJECT_DOCS 还原后重新生效', projectDocsBlock({ roots: [t.outer] }).includes('SHOULD-NOT-APPEAR'));
  }

  /* ⑨ 坏文件：非 UTF-8 不抛、跳过、留痕 */
  {
    const t = fresh('badutf8');
    fs.writeFileSync(path.join(t.outer, 'AGENTS.md'),
      Buffer.from([0x23, 0x20, 0xc3, 0x28, 0xff, 0xfe, 0x00, 0x81]));
    let threw = false;
    let r = null;
    try {
      r = discoverProjectDocs({ roots: [t.outer] });
    } catch {
      threw = true;
    }
    ok('非 UTF-8 文件不抛、跳过、记进 skipped',
      !threw && r.files.length === 0 && r.text === '' && r.skipped.some((s) => s.includes('UTF-8')));
  }

  /* ⑩ 超大文件：>256KB 直接不读 */
  {
    const t = fresh('huge');
    fs.writeFileSync(path.join(t.outer, 'AGENTS.md'), Buffer.alloc(256 * 1024 + 1, 0x61));
    const r = discoverProjectDocs({ roots: [t.outer] });
    ok('>256KB 文件跳过（记 skipped，不进上下文）',
      r.files.length === 0 && r.text === '' && r.skipped.some((s) => s.includes('上限')));
  }

  /* ⑪ 段头形状：固定标题 + 空行规矩 */
  {
    const t = fresh('shape');
    w(path.join(t.outer, 'AGENTS.md'), '第一条\n第二条');
    const block = projectDocsBlock({ roots: [t.outer] });
    ok('段头是固定标题', block.startsWith(PROJECT_DOCS_TITLE + '\n\n'));
    ok('标题常量与约定一字不差', PROJECT_DOCS_TITLE === '【项目说明（主人写在工作区里的约定）】');
    ok('空行格式正常（无连续空行、无首尾空行）',
      !block.includes('\n\n\n') && block === block.trim() && block.includes('## AGENTS.md\n第一条'));
  }

  /* ⑫ 缓存：两次一致；清掉后一致；TTL 内改文件也能立刻生效（先 stat 比签名） */
  {
    const t = fresh('cache');
    const f = path.join(t.outer, 'AGENTS.md');
    w(f, 'CACHE-V1');
    const a = projectDocsBlock({ roots: [t.outer] });
    const b = projectDocsBlock({ roots: [t.outer] });
    ok('缓存：连续两次调用结果一致', a === b && a.includes('CACHE-V1'));
    clearProjectDocsCache();
    ok('clearProjectDocsCache 后结果仍一致（重算不漂）', projectDocsBlock({ roots: [t.outer] }) === a);
    w(f, 'CACHE-V2-CHANGED');
    ok('TTL 内改文件也能立刻生效（命中判断先 stat 比签名）',
      projectDocsBlock({ roots: [t.outer] }).includes('CACHE-V2-CHANGED'));
  }

  /* ⑬ 不递归：子目录里的 AGENTS.md 不许被捡进来 */
  {
    const t = fresh('norecurse');
    fs.mkdirSync(path.join(t.outer, 'dump'));
    w(path.join(t.outer, 'dump', 'AGENTS.md'), 'NESTED-SHOULD-NOT-APPEAR');
    const r = discoverProjectDocs({ roots: [t.outer] });
    ok('不递归：子目录里的 AGENTS.md 不捡',
      r.files.length === 0 && !r.text.includes('NESTED-SHOULD-NOT-APPEAR'));
  }

  /* ⑭ AGENTS.md 是目录（不是文件）时不许误读，退回下一优先级 */
  {
    const t = fresh('dircase');
    fs.mkdirSync(path.join(t.outer, 'AGENTS.md'));
    w(path.join(t.outer, 'CLAUDE.md'), 'FALLBACK-AFTER-DIR');
    const r = discoverProjectDocs({ roots: [t.outer] });
    ok('AGENTS.md 是目录时不误读，退回 CLAUDE.md',
      r.files.length === 1 && r.files[0].kind === 'CLAUDE' && r.text.includes('FALLBACK-AFTER-DIR'));
  }

  /* ⑮ CRLF 归一：Windows 记事本写出来一定是 CRLF，不归一前缀字节会抖 */
  {
    const t = fresh('crlf');
    w(path.join(t.outer, 'AGENTS.md'), '第一行\r\n第二行\r\n');
    const r = discoverProjectDocs({ roots: [t.outer] });
    ok('CRLF 归一成 LF', !r.text.includes('\r') && r.text.includes('第一行\n第二行'));
  }

  /* ⑯ 空文件：跳过，不许产生空段 */
  {
    const t = fresh('emptyfile');
    w(path.join(t.outer, 'AGENTS.md'), '   \r\n\r\n');
    const r = discoverProjectDocs({ roots: [t.outer] });
    ok('空文件跳过（不产生空段）',
      r.files.length === 0 && r.text === '' && r.skipped.some((s) => s.includes('空文件')));
  }

  /* ⑰ 默认预算 16384：不传 maxBytes 时生效 */
  {
    const t = fresh('defaultbudget');
    w(path.join(t.outer, 'AGENTS.md'), 'B'.repeat(20000));
    delete process.env.PROJECT_DOC_MAX_BYTES;
    let r = null;
    try {
      r = discoverProjectDocs({ roots: [t.outer] });
    } finally {
      if (SAVED_ENV.get('PROJECT_DOC_MAX_BYTES') !== undefined) {
        process.env.PROJECT_DOC_MAX_BYTES = SAVED_ENV.get('PROJECT_DOC_MAX_BYTES');
      }
    }
    ok('默认预算 16384（不传 maxBytes 时生效）',
      r.truncated && r.bytes === 16384 && r.totalBytes === 20000);
  }

  /* ⑱ untrusted：整层跳过（对应 Codex is_untrusted），也支持 trusted:false 全关 */
  {
    const t = fresh('untrusted');
    w(path.join(t.outer, 'AGENTS.md'), 'UNTRUSTED-DOC');
    const r = discoverProjectDocs({ roots: t.roots, untrustedRoots: [t.outer] });
    ok('untrusted 根整层跳过（含其下嵌套层）',
      r.text === '' && r.skipped.some((s) => s.includes('不可信')));
    const r2 = discoverProjectDocs({ roots: [t.outer], trusted: false });
    ok('trusted:false → 整段不注入', r2.text === '' && r2.files.length === 0);
  }

  /* ⑲ files 元数据形状：绝对路径、order 递增、kind 合法 */
  {
    const t = fresh('meta');
    w(path.join(t.outer, 'AGENTS.md'), 'A1');
    w(path.join(t.inner, 'CLAUDE.md'), 'C1');
    const r = discoverProjectDocs({ roots: t.roots });
    ok('files 里是绝对路径、order 从 0 递增、kind 合法',
      r.files.length === 2 && r.files.every((f, i) =>
        path.isAbsolute(f.path) && f.order === i && ['AGENTS', 'OVERRIDE', 'CLAUDE'].includes(f.kind)));
  }

  /* ⑳ 不传 roots 时现算三层根：不抛（内容取决于真实工作区，这里只钉不崩） */
  {
    let threw = false;
    let block = null;
    try {
      block = projectDocsBlock();
    } catch {
      threw = true;
    }
    ok('不传 roots 时现算根、不抛（结果随真实工作区）',
      !threw && typeof block === 'string');
  }
}

try {
  run();
} catch (e) {
  bad++;
  n++;
  console.log('  [FAIL] 检查脚本自身异常：' + (e && e.stack ? e.stack : e));
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {
    console.warn('[check-project-docs] 临时目录没删干净：' + (e && e.message));
  }
  clearProjectDocsCache();
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

console.log('── 项目说明（AGENTS.md 分层）：' + (n - bad) + '/' + n + (bad ? ' 有失败' : ' 全过') + '──');
process.exit(bad ? 1 : 0);

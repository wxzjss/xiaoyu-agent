#!/usr/bin/env node
/**
 * check-mem-atomic-write.mjs — 【记忆原子写：绝不许自己调自己、绝不许留垃圾 tmp】
 *
 * 背景（2026-11-27 严检抓出来的 P0）：
 *   session-memory.mjs / whale-memory.mjs 的 `writeMemAtomic` 在 rename 失败时
 *   写的是 `writeMemAtomic(file, text)` —— **又调自己一遍**。
 *   而它进函数第一件事还是「写 tmp + rename」，rename 要是被占着
 *   （Windows 上杀毒扫描 / 资源管理器预览锁文件是常事），就无限自调用：
 *     - 最终 RangeError: Maximum call stack size exceeded
 *     - 每次递归都在目录里多留一个 .tmp-mem-xxx 垃圾
 *   记忆写盘是最不能崩的路径之一：本子写不进去 = 下一个「我」完全失忆。
 *
 *   同一个仓里 my-memory.mjs 早就写对了（退回直接整份写），
 *   这两本是后来照着「差不多」抄的，抄漏了那一步。
 *
 * 三类断言：
 *   静态（①②）：函数体里不许有自调用 + 退回路径必须是 writeFileSync(file, ...)
 *   行为（③④）：把 config.dataDir 指到临时目录，真写一次会话记忆，内容必须落盘、不许留垃圾
 *   反例（⑤）  ：让写盘必失败（.state/memory 被建成普通文件），必须抛普通错误，
 *                绝不许 RangeError —— 这一条就是钉「递归爆栈」的
 *
 * 跑法：node scripts/check-mem-atomic-write.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('记忆原子写 / 不许递归爆栈、不许留垃圾 tmp');

const TMPROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'mematomic-'));
const MEM_FILES = ['src/my-memory.mjs', 'src/session-memory.mjs', 'src/whale-memory.mjs'];

const toUrl = (rel) => 'file:///' + path.join(ROOT, rel).replace(/\\/g, '/');

/** 抠 writeMemAtomic 的函数体（按花括号配平） */
function bodyOf(src, name) {
  const at = src.indexOf('function ' + name + '(');
  if (at < 0) return '';
  const start = src.indexOf('{', at);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(at, i + 1); }
  }
  return '';
}

/**
 * 剥掉注释再判「有没有自调用」。
 *
 * 【为什么必须剥·2026-11-27 自己踩的】
 * 修 whale-memory 时我在注释里写了「原来这里写的是 `writeMemAtomic(file, text)`」，
 * 门禁当场把我自己的修复报成红的 —— 跟 MEMORY 第 17 条一模一样的坑：
 * **任何「内容里出现某个标记」的判据，都要假设内容可能是在解释这个标记。**
 *
 * 实现保守：只认 /* … *\/ 和行首 // ；不处理字符串里的假注释（那会把代码撕坏，
 * 而这里的源码里没有「字符串里含注释符」的写法）。
 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/([^:\\])\/\/.*$/gm, '$1 ');
}

function listTmpJunk(dir) {
  try {
    return fs.readdirSync(dir).filter((n) => n.startsWith('.tmp-mem-'));
  } catch { return []; }
}

/* ── ①② 静态：不许自调用、退回路径必须直写目标文件 ── */
for (const f of MEM_FILES) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const rawBody = bodyOf(src, 'writeMemAtomic');
  if (!rawBody) { t.ok('①②' + f + ' 有 writeMemAtomic', false, '找不到函数'); continue; }
  /* 判「自调用」必须剥注释，否则「注释里解释这个缺陷」会被误报成缺陷本身 */
  const body = stripComments(rawBody);

  /* 声明本身算一处，函数体里再出现就是自调用 */
  const calls = [...body.matchAll(/writeMemAtomic\s*\(/g)].length;
  t.ok('①' + f + ' 函数体里不自己调自己', calls <= 1,
    calls <= 1 ? '只有声明那处' : '还有 ' + (calls - 1) + ' 处自调用 —— rename 一失败就是栈溢出');

  const hasDirect = /writeFileSync\s*\(\s*file\s*,/.test(body);
  t.ok('②' + f + ' rename 失败有直写兜底', hasDirect,
    hasDirect ? 'writeFileSync(file, ...) 在' : '没有 writeFileSync(file, ...) —— rename 失败就无路可走');
}

/* ── ③④ 行为：真写一次会话记忆 ── */
{
  const dir = fs.mkdtempSync(path.join(TMPROOT, 'live-'));
  const cfg = await import(toUrl('src/config.mjs'));
  const origData = cfg.config.dataDir;
  cfg.config.dataDir = dir;
  const sm = await import(toUrl('src/session-memory.mjs'));

  let okWrite = false;
  let err = '';
  try {
    sm.writeMemory('checkmematomic', '# 会话记忆\n\n正文 ABC\n', { force: true });
    const p = path.join(dir, '.state', 'memory', 'checkmematomic.md');
    okWrite = fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes('正文 ABC');
  } catch (e) { err = String(e && (e.code || e.message)); }
  t.ok('③会话记忆 writeMemory 真把内容写进去了', okWrite, err || '');
  t.ok('③会话记忆 写完之后目录里没有垃圾 tmp',
    listTmpJunk(path.join(dir, '.state', 'memory')).length === 0,
    listTmpJunk(path.join(dir, '.state', 'memory')).join(',') || '干净');

  /* 覆盖写：第二次必须把旧内容换掉，而不是「读不到就当写了」 */
  let okOver = false;
  try {
    sm.writeMemory('checkmematomic', '# 会话记忆\n\n正文 DEF\n', { force: true });
    const cur = fs.readFileSync(path.join(dir, '.state', 'memory', 'checkmematomic.md'), 'utf8');
    okOver = cur.includes('正文 DEF') && !cur.includes('正文 ABC');
  } catch { /* 上面已经报过 */ }
  t.ok('④覆盖写把旧内容换掉了（不是只报成功）', okOver, '');

  cfg.config.dataDir = origData;
}

/* ── ⑤ 反例：写盘必失败时必须抛普通错误，不许栈溢出 ── */
{
  const dir = fs.mkdtempSync(path.join(TMPROOT, 'blocked-'));
  fs.mkdirSync(path.join(dir, '.state'), { recursive: true });
  /* 把 .state/memory 建成普通文件 → 往它里面写/rename 任何东西都 ENOTDIR */
  fs.writeFileSync(path.join(dir, '.state', 'memory'), 'not a dir', 'utf8');

  const cfg = await import(toUrl('src/config.mjs'));
  const origData = cfg.config.dataDir;
  cfg.config.dataDir = dir;
  const sm = await import(toUrl('src/session-memory.mjs'));

  let rangeErr = false;
  let other = '';
  const t0 = Date.now();
  try {
    sm.writeMemory('checkblocked', 'xyz', { force: true });
    other = '（没抛错，可能静默失败）';
  } catch (e) {
    if (e instanceof RangeError || /Maximum call stack/i.test(String(e && e.message))) rangeErr = true;
    else other = String(e && (e.code || e.message));
  }
  const ms = Date.now() - t0;

  cfg.config.dataDir = origData;
  t.ok('⑤写不进去时抛普通错误，不是 RangeError 栈溢出', !rangeErr,
    rangeErr ? 'Maximum call stack —— 就是自己调自己' : other);
  /* 递归爆栈会耗好几秒甚至几十秒；正常 ENOTDIR 是立刻返回 */
  t.ok('⑤而且立刻失败（<3 秒），不是撞在递归里', ms < 3000, ms + 'ms');
}

/* ── 收尾：删临时目录（本机 rmSync 被 shim 换成丢回收站，必须核对真的没了） ── */
try {
  fs.rmSync(TMPROOT, { recursive: true, force: true });
} catch (e) {
  console.log('  [!!] 临时目录删除抛错：' + String(e && e.message));
}
if (fs.existsSync(TMPROOT)) console.log('  [!!] 临时目录还在（rmSync 被 shim 拦了？）：' + TMPROOT);

t.done();
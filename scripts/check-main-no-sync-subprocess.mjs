#!/usr/bin/env node
/**
 * check-main-no-sync-subprocess.mjs — 【主进程窗口链路里不许同步等子进程】
 *
 * 为什么要有这条：这类缺陷**永远不会报错**。
 *   `execFileSync('powershell', …, {timeout: 8000})` 在窗口正要显示的那一帧里
 *   硬等 PowerShell 起进程 + Add-Type 编译 C#（实测 656ms，机器忙时最长 8 秒）。
 *   那一下整个主进程不转 —— 页面白、点不动、看起来像卡死。
 *   但进程没崩、日志没红、退出码 0，谁都不会发现。所以必须机器盯着。
 *
 * 【2026-11-28 的真实现场】
 *   记忆本 11-25 写着「clearWindowBorderColor 的 execFileSync 已改异步」，
 *   实际只改了 500 行那个 sweepOrphanWelcome，964 行这处**漏了**，
 *   一直到 11-28 才被抓出来 —— 门禁没覆盖，就等于没改。
 *
 * 两条断言（都盯「危害」，不盯「写法习惯」）：
 *   ① `clearWindowBorderColor` 必须是异步 execFile，且带 windowsHide + timeout，
 *      且失败要留一行日志（静默吞掉 = 下次再坏没人知道）。
 *   ② `electron/main.cjs` 里任何同步子进程调用，只允许出现在 `if (_xyCdp)` 那个
 *      诊断开关块里（排查用，主人自己开，平时不开）。
 *
 * ⚠️ 匹配前必须先剥注释（记忆本第 17 条）：这个文件的注释里就写着
 *    「原来这里是 execFileSync」，不剥注释会自己把自己判红。
 *
 * ⚠️ electron/ 目录不进 scripts/sync-live.mjs —— 这里改完必须重新打包才生效。
 *
 * 跑法：node scripts/check-main-no-sync-subprocess.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('主进程 / 窗口链路不许同步等子进程');

const RAW = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');

/** 剥注释但保留长度与换行（下标仍对得上原文，方便报行号） */
function stripComments(src) {
  let out = '';
  let i = 0;
  let mode = 'code'; // code | line | block | sq | dq | tpl
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (mode === 'code') {
      if (c === '/' && n === '/') { mode = 'line'; out += '  '; i += 2; continue; }
      if (c === '/' && n === '*') { mode = 'block'; out += '  '; i += 2; continue; }
      if (c === "'") mode = 'sq';
      else if (c === '"') mode = 'dq';
      else if (c === '`') mode = 'tpl';
      out += c; i += 1; continue;
    }
    if (mode === 'line') {
      if (c === '\n') { mode = 'code'; out += '\n'; i += 1; continue; }
      out += ' '; i += 1; continue;
    }
    if (mode === 'block') {
      if (c === '*' && n === '/') { mode = 'code'; out += '  '; i += 2; continue; }
      out += c === '\n' ? '\n' : ' '; i += 1; continue;
    }
    // 字符串内部：原样保留，只处理转义与收尾
    if (c === '\\') { out += c + (n ?? ''); i += 2; continue; }
    if ((mode === 'sq' && c === "'") || (mode === 'dq' && c === '"') || (mode === 'tpl' && c === '`')) {
      mode = 'code';
    }
    out += c; i += 1;
  }
  return out;
}

const CODE = stripComments(RAW);
const lineOf = (idx) => CODE.slice(0, idx).split('\n').length;

/** 从 `openIdx` 那个 `{` 开始，返回配对的 `}` 下标（跳过字符串） */
function matchBrace(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 取函数体（到配对的 `}`） */
function bodyOf(src, fnName) {
  const at = src.indexOf('function ' + fnName + '(');
  if (at < 0) return { body: '', at: -1 };
  const open = src.indexOf('{', at);
  if (open < 0) return { body: '', at: -1 };
  const close = matchBrace(src, open);
  if (close < 0) return { body: '', at: -1 };
  return { body: src.slice(open, close + 1), at };
}

/* ══════════════════════════════════════════════════════════════
   ① clearWindowBorderColor：必须异步、必须留日志
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ① clearWindowBorderColor（窗口显示链路）===');

const fn = bodyOf(CODE, 'clearWindowBorderColor');
t.ok('函数还在（没被整段删掉）', fn.at >= 0 && fn.body.length > 100, fn.at >= 0 ? '行 ' + lineOf(fn.at) : '');

const fbody = fn.body;
t.ok('① 函数体里没有 execFileSync（同步等 PowerShell）', !/execFileSync\s*\(/.test(fbody));
t.ok('① 函数体里没有 execSync / spawnSync', !/execSync\s*\(|spawnSync\s*\(/.test(fbody));
t.ok('② 改用了异步 execFile', /\bexecFile\s*\(\s*'powershell'|execFile\s*\(\s*"powershell"|execFile\s*\(\s*'powershell\.exe'/.test(fbody));
t.ok('③ 带 windowsHide（不然黑框一闪）', /windowsHide\s*:\s*true/.test(fbody));
t.ok('④ 带 timeout（PowerShell 卡住不能陪它）', /timeout\s*:\s*\d+/.test(fbody));
t.ok('⑤ 失败要留一行日志（静默吞掉 = 再坏没人知道）',
  /if\s*\(\s*!\s*err\s*\)\s*return|if\s*\(\s*err\s*\)/.test(fbody) && /console\.(log|warn)/.test(fbody));

/* ══════════════════════════════════════════════════════════════
   ② 全文件同步调用只许待在那个诊断开关里
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ② 其余同步子进程只许待在 XY_CDP 诊断块里 ===');

// 定位 `if (_xyCdp) {` 那个允许区
const cdpAt = CODE.indexOf('if (_xyCdp)');
const cdpOpen = cdpAt >= 0 ? CODE.indexOf('{', cdpAt) : -1;
const cdpClose = cdpOpen >= 0 ? matchBrace(CODE, cdpOpen) : -1;
t.ok('找得到 XY_CDP 诊断块（诊断开关被删了就要重新划允许范围）', cdpOpen >= 0 && cdpClose > cdpOpen,
  cdpOpen >= 0 ? '行 ' + lineOf(cdpOpen) : '');

const SYNC_RE = /\b(execSync|execFileSync|spawnSync)\s*\(/g;
const hits = [];
for (const m of CODE.matchAll(SYNC_RE)) {
  if (/^\s*(function|const|let|var)\b/.test(CODE.slice(Math.max(0, m.index - 12), m.index))) continue;
  hits.push({ idx: m.index, name: m[1], line: lineOf(m.index) });
}

const outside = hits.filter((h) => !(cdpOpen >= 0 && h.idx > cdpOpen && h.idx < cdpClose));
t.ok('没有同步子进程跑到诊断块外面',
  outside.length === 0,
  outside.length ? outside.map((h) => `${h.name} @${h.line} 行`).join('，') : `（块内 ${hits.length} 处，诊断用，主人自己开）`);

// 诊断块里那处也要有 timeout —— 排查工具卡住同样会僵住主进程
const inCdp = hits.filter((h) => !outside.includes(h));
const cdpText = cdpOpen >= 0 && cdpClose > cdpOpen ? CODE.slice(cdpOpen, cdpClose) : '';
t.ok('诊断块里的同步调用也带 timeout', inCdp.length === 0 || /timeout\s*:\s*\d+/.test(cdpText));

/* ══════════════════════════════════════════════════════════════
   ③ 别把「异步」写回「挪到 setImmediate」（记忆本既有教训）
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ③ 不许用 setImmediate 假装异步 ===');
t.ok('clearWindowBorderColor 没有拿 setImmediate 包装同步调用',
  !/setImmediate[\s\S]{0,200}?exec(File)?Sync/.test(fbody));

/* ══════════════════════════════════════════════════════════════
   ④ 【2026-12-25】端口防劫持：绑之前查 127.0.0.1 有人没、绑之后验首页是不是自己
   —— 现场：残留的 node 静态站占了 127.0.0.1:8788，本机 0.0.0.0:8788 能同时绑上，
   窗口一加载就成了别人的网站。用剥了注释的 CODE 判，别被注释里的字骗过。
   ══════════════════════════════════════════════════════════════ */
console.log('\n=== ④ 端口被别的程序占着 127.0.0.1 时不许硬用 ===');
t.ok('有回环占用探测 loopbackAnswers（先连 127.0.0.1:p 再决定要不要用）',
  /const\s+loopbackAnswers\s*=\s*\(p\)\s*=>/.test(CODE) && /127\.0\.0\.1/.test(CODE));
t.ok('有绑后自证 loopbackIsUs（首页标题必须是「小鱼Agent」）',
  /const\s+loopbackIsUs\s*=\s*\(p\)\s*=>/.test(CODE) && /<title>小鱼Agent<\/title>/.test(CODE));
t.ok('startServer 循环里先探再绑、绑完复验，不对就换下一个端口',
  /await\s+loopbackAnswers\(p\)/.test(CODE)
  && /serverInfo\s*=\s*await\s+run\(\{\s*port:\s*p/.test(CODE)
  && /await\s+loopbackIsUs\(serverInfo\.port\)/.test(CODE)
  && /serverInfo\.close/.test(CODE));

t.done();
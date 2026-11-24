#!/usr/bin/env node
/**
 * check-write-track.mjs — 【P1-4 门禁：写文件也要进压缩后文件提示】
 *
 * 背景：压缩把旧工具结果折进摘要后，模型接着改文件时以为手里内容还是自己
 * 上次写的样子，凭记忆整份重写 —— 旧历史里别轮的改动全被冲掉。
 * read-track.mjs 原来只记「看过」，2026-11-24 起也记「改过」（mode: 'write'），
 * 回灌时改过的排最前、叮嘱是「先重读再改」。
 *
 * 锁六件事：
 *   ① tools.mjs 写文件成功会记账（noteFileWrite 接线在）；
 *   ② 记账条件是「成功才记」（失败那次文件没变，不该记）；
 *   ③ read-track 有 mode 字段且 write 不被 read 降级；
 *   ④ restoreHint 两段式：改过的段在最前、叮嘱是「先重读」；
 *   ⑤ 没写过时不输出「改过」空段；
 *   ⑥ 封顶常量没被悄悄改（RESTORE_TOTAL 仍 10000、不新增封顶）。
 *
 * 只读源码做静态断言 + 直接调模块做行为断言，不动任何文件。
 * 跑法：node scripts/check-write-track.mjs
 */
import fs from 'node:fs';
import { makeChecker } from './_harness_util.mjs';
import { noteFileRead, noteFileWrite, restoreHint, _clearAll, _dump, _limits } from '../src/read-track.mjs';

const t = makeChecker('压缩 / 写文件版本对账（P1-4）');
const tools = fs.readFileSync('src/tools.mjs', 'utf8');

/* 只看真代码，注释里写旧写法不算违规（注释要留着讲历史） */
const stripComments = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/^\s*\/\/.*$/gm, ' ');
const toolsCode = stripComments(tools);

/* ── ① 接线 ── */
const at = toolsCode.indexOf('async function clipToolResult');
const fnEnd = toolsCode.indexOf('\n}', at);
const clipBody = at >= 0 ? toolsCode.slice(at, fnEnd) : '';
t.ok('clipToolResult 里接了 noteFileWrite', /noteFileWrite\(/.test(clipBody));
t.ok('写文件走 write 分支', /name === 'write_file'[^]*?noteFileWrite/.test(clipBody) || clipBody.includes("name === 'write_file'"));

/* ── ② 成功才记 ── */
t.ok('记账条件含 r.ok（成功才记）', /&&\s*r\s*&&\s*r\.ok/.test(clipBody));

/* ── ③ mode 语义 ── */
const track = fs.readFileSync('src/read-track.mjs', 'utf8');
const trackCode = stripComments(track);
t.ok('noteFileWrite 是独立导出', /export function noteFileWrite/.test(trackCode));
t.ok('write 不被 read 降级', /mode === 'write'/.test(trackCode));

/* 行为断言：直接调模块 */
_clearAll();
noteFileWrite('ck1', 'demo.mjs', 10);
t.ok('行为：write 记成 write', _dump('ck1')[0].mode === 'write');
noteFileRead('ck1', 'demo.mjs', 99);
t.ok('行为：先写后读不降级', _dump('ck1')[0].mode === 'write' && _dump('ck1').length === 1);

/* ── ④ 两段式 ── */
_clearAll();
noteFileRead('ck2', 'read-only.mjs', 5);
noteFileWrite('ck2', 'wrote.mjs', 7);
const hint = restoreHint('ck2');
t.ok('行为：改过的排最前', hint.indexOf('wrote.mjs') < hint.indexOf('read-only.mjs'), hint);
t.ok('行为：改过段的叮嘱含「重读」', /改过[\s\S]*重读/.test(hint), hint);

/* ── ⑤ 没写不输出空段 ── */
_clearAll();
noteFileRead('ck3', 'plain.mjs', 3);
const hint3 = restoreHint('ck3');
t.ok('行为：没写过 → 提示里没有「改过」字样', !hint3.includes('改过'), hint3);
t.ok('行为：没写过 → 看过段还在', hint3.includes('plain.mjs'));

/* ── ⑥ 封顶没被悄悄改 ── */
t.ok('RESTORE_TOTAL 仍是 10000（不新增封顶）', _limits.RESTORE_TOTAL === 10000);
t.ok('RESTORE_FILES 仍是 5', _limits.RESTORE_FILES === 5);
_clearAll();

t.done();

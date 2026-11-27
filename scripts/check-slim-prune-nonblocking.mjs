#!/usr/bin/env node
/**
 * check-slim-prune-nonblocking.mjs — 【slim 原文回收不许按住事件循环】
 *
 * 主人 2026-11-25 报：「为什么发消息，甚至切换会话时都会出现"未响应"」。
 *
 * 日志证据（不是猜的）：
 *   · diag.log 里一天几十次 `[boot-lag] 事件循环卡了 126681ms / 135692ms / 215124ms`
 *   · boot-cpu.cpuprofile 火焰图：`stat` 独占 **128 秒**，调用方是 pruneSlimDir
 *   · 现场：单会话 slim 目录 16958 个文件（才 37MB，离 128MB 上限老远，
 *     所以按体积永远删不到 → 只会一直涨）
 *
 * 三个缺陷，缺一条都会复发：
 *   ① 只按体积管、没有条数上限 → 小文件堆成万级永不回收
 *   ② 每写一条原文就同步 readdirSync + 逐文件 statSync 整目录一遍
 *   ③ 清理走同步 unlink，删几千个又是一次长阻塞
 *
 * 这条回归钉住「结构」，行为（实测耗时）由 scripts/_tmp-prune-bench 那类临时脚本验，
 * 不进仓库 —— 因为造 2000 个文件太慢，不适合当门禁。
 *
 * 跑法：node scripts/check-slim-prune-nonblocking.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('slim 原文回收 / 不许卡事件循环');

const src = fs.readFileSync(path.join(ROOT, 'src/compact-core.mjs'), 'utf8');

/** 取出 pruneSlimDir 函数体（到下一个顶层 `}` 收尾） */
function bodyOf(name) {
  const at = src.indexOf('function ' + name + '(');
  if (at < 0) return '';
  const start = src.indexOf('{', at);
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(at, i + 1);
    }
  }
  return '';
}

const prune = bodyOf('pruneSlimDir');

t.ok('pruneSlimDir 还在（没被改名/删掉）', prune.length > 200, '长度 ' + prune.length);

/* ── ① 条数上限必须存在 ── */
t.ok('有「每会话最多留几个文件」的常量（只按体积管会堆成万级）',
  /SLIM_KEEP_MAX_FILES\s*=/.test(src),
  '没有 SLIM_KEEP_MAX_FILES —— 小文件永远回收不到，目录会涨到万级');

/* ── ② 不许同步全目录扫 ── */
t.ok('pruneSlimDir 里没有 readdirSync（必须异步）',
  !/readdirSync/.test(prune),
  '发现 readdirSync：16958 个文件的目录同步读一遍就够卡死界面了');
t.ok('pruneSlimDir 里没有 statSync（逐个同步 stat 是 128 秒的元凶）',
  !/statSync/.test(prune),
  '发现 statSync：本机 stat 一次约 7.5ms，扫一千个就是 7 秒白卡');
t.ok('pruneSlimDir 里没有 unlinkSync（删几千个不许同步）',
  !/unlinkSync/.test(prune),
  '发现 unlinkSync：删几千个文件会再卡一次');
t.ok('用的是异步 fs（fsp.readdir / fsp.stat / fsp.unlink）',
  /fsp\.readdir\(/.test(prune) && /fsp\.unlink\(/.test(prune),
  '没看到异步调用');

/* ── ③ 节流：不是每条都扫 ── */
t.ok('有节流间隔常量（同一会话不许每条原文都扫一遍）',
  /SLIM_PRUNE_MIN_GAP_MS\s*=/.test(src),
  '没有节流常量 —— 一轮续跑存几十条原文 = 几十次全目录扫');
t.ok('节流真的用上了（不是定义了没用）',
  /__slimPruneAt/.test(prune) && /SLIM_PRUNE_MIN_GAP_MS/.test(prune),
  '定义了间隔但函数里没读它');
t.ok('有防重入（同一会话不许并发扫）',
  /__slimPruneBusy/.test(prune),
  '并发重入会互相扫到半删状态');

/* ── ④ 调用点不许再套 setImmediate 假装异步 ── */
const save = bodyOf('saveSlimOriginal');
t.ok('saveSlimOriginal 直接调 pruneSlimDir（不再用 setImmediate 拖一拍）',
  /pruneSlimDir\(sessionId\)/.test(save) && !/setImmediate\([^)]*pruneSlimDir/.test(save),
  'setImmediate 只是把同步阻塞推迟一拍，该卡还是卡');

/* ── ⑤ 顺序：先落盘再清理，不许反过来丢原文 ── */
const iWrite = save.indexOf('writeFileSync(file');
const iPrune = save.indexOf('pruneSlimDir(sessionId)');
t.ok('先把原文写盘、再触发回收（顺序不能反）',
  iWrite >= 0 && iPrune > iWrite,
  'write@' + iWrite + ' prune@' + iPrune);

process.exit(t.done());

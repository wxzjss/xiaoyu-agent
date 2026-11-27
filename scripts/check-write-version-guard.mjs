#!/usr/bin/env node
/**
 * check-write-version-guard.mjs — 【P1-2 门禁：写文件覆盖前版本对账】
 *
 * 背景：模型凭「上次读到的样子」整份重写文件，而那个文件在读完之后被
 * 别人/别轮改过 —— 旧改动被无声盖掉。P1-2 的做法是**不拦**（一次性整份生成
 * 是正常用法），只在 write_file 覆盖「读过且已被外部改动」的文件时，
 * 给结果附一行「⚠️ 在你上次读之后被改过，本次是直接覆盖」。
 *
 * 锁六件事（对应总计划书 P1-2 验收表）：
 *   1. 新建文件不提示
 *   2. 读过且未变 → 不提示
 *   3. 读过但被外部改过 → 有提示
 *   4. 没读过就覆盖已存在文件 → 不提示
 *   5. 提示文案含「被改过」
 *   6. 工具照常成功返回（绝不能变失败）
 *
 * 端到端：直接调 runTool('read_file'/'write_file')，走真实工具链。
 * 用独立会话 id（sid 前缀 ck-p12-）落 sandbox/sessions/<sid>/，测完清理。
 *
 * 跑法：node scripts/check-write-version-guard.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('工具 / 写文件覆盖前对账（P1-2）');
/*
 * 【2026-11-27 加·隔离】以前 runTool 用的是真实 config.dataDir → workspaceFor(SID) 落在
 * 主人真实 .state/sessions/<SID>/ 里（还带 go 的 p12-target.txt 探针）。虽然 finally 会清，
 * 但中途被掐就会留一份假会话。现在先指到临时目录再 import 工具链。
 */
process.env.MINI_AGENT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-write-guard-'));

/* 源码级断言 */
const toolsSrc = fs.readFileSync(path.join(ROOT, 'src', 'tools.mjs'), 'utf8');
const trackSrc = fs.readFileSync(path.join(ROOT, 'src', 'read-track.mjs'), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
t.ok('tools.mjs 引了 lastReadStat', stripComments(toolsSrc).includes('lastReadStat'));
t.ok('read-track.mjs 导出 lastReadStat', /export function lastReadStat/.test(stripComments(trackSrc)));
t.ok('write_file 对账只附提醒、不拦（不 throw）', !/throw new Error\([^)]*被改过/.test(toolsSrc));

/* 端到端行为断言 */
const { runTool } = await import(pathToFileURL(path.join(ROOT, 'src', 'tools.mjs')).href);
const { restoreHint, forgetSession } = await import(pathToFileURL(path.join(ROOT, 'src', 'read-track.mjs')).href);
const ws = await import(pathToFileURL(path.join(ROOT, 'src', 'workspace.mjs')).href);

const SID = 'ck-p12-' + Date.now().toString(36);
/**
 * 【2026-11-24 修·路径必须问工具要，不能硬编码】
 *
 * 第一版是 `ROOT/sandbox/sessions/<SID>`，本机直接跑没问题；
 * 可全量自检跑在**隔离实例**里（`_test-instance.mjs` 把数据目录换成 mkdtemp 出的临时目录，
 * 工作区落在 `<temp>/workspace/sessions/<SID>`），硬编码那条根本不存在 →
 * `fs.statSync` 直接 ENOENT，报出来却像「产品坏了」。
 *
 * 现在一律用 `workspaceFor(sid)` 求路径 —— 工具内部解释相对路径用的就是这套，
 * 测试跟着它走才不会两步走岔。
 */
const W = ws.workspaceFor(SID);
const P = 'p12-target.txt';
const ABS = path.join(W, P);

/**
 * 【2026-11-24 修·别用 `_clearAll()` 清账本 —— 它是全局的】
 *
 * `_clearAll()` 是 `book.clear()`，把**所有会话**的读文件账本一起清空。
 * 单跑没问题；全量回归里几十个门禁跑在同一个模块实例上，
 * 这边刚读完、那边一调 `_clearAll()` 就把本会话的记录抹了 →
 * write_file 看账本发现"没读过" → 不附「被改过」提示 → 第 3/5 条假红。
 *
 * 这里要的只是「本会话账本干净」，`forgetSession(SID)` 正好只删自己那一条。
 */
const _resetMine = () => { try { forgetSession(SID); } catch {} };

try {
  // ── 1. 新建文件不提示 ──
  _resetMine();
  let r = await runTool('write_file', JSON.stringify({ path: P, content: 'created by gate' }), SID);
  t.ok('1. 新建 → 工具成功', r.ok !== false && /wrote/.test(String(r.output)), r.output);
  t.ok('1. 新建 → 无「被改过」提示', !String(r.output).includes('被改过'), r.output);

  // ── 4. 没读过就覆盖已存在文件 → 不提示 ──
  r = await runTool('write_file', JSON.stringify({ path: P, content: 'overwrite blind' }), SID);
  t.ok('4. 盲覆盖已有文件 → 成功', r.ok !== false, r.output);
  t.ok('4. 盲覆盖 → 无提示', !String(r.output).includes('被改过'), r.output);

  // ── 2. 读过且未变 → 不提示 ──
  _resetMine();
  r = await runTool('read_file', JSON.stringify({ path: P }), SID);
  t.ok('2. 前置：读到内容', r.ok !== false && /overwrite blind/.test(String(r.output)), r.output);
  r = await runTool('write_file', JSON.stringify({ path: P, content: 'same-session rewrite' }), SID);
  t.ok('2. 读过且未变 → 覆盖成功', r.ok !== false, r.output);
  t.ok('2. 读过且未变 → 无提示', !String(r.output).includes('被改过'), r.output);

  // ── 3. 读过但被外部改过 → 有提示 ──
  _resetMine();
  r = await runTool('read_file', JSON.stringify({ path: P }), SID);
  t.ok('3. 前置：读到内容', r.ok !== false, r.output);
  /**
   * 【2026-11-24 修·别靠真实时钟】
   *
   * 原来写完直接比 mtime，可「读」和「外部改动」可能落在**同一毫秒**里，
   * 而判据有个 `+ 1` 的容差（防文件系统时间粒度抖动）→ 差异被判成「没变」→ 漏报。
   * 单跑时靠运气能过，全量跑（机器更忙、时序更挤）就红 —— 全量自检第一次跑正是这么挂的。
   *
   * 现在用 utimesSync 把 mtime **显式**推到「读时刻 + 2 秒」，不依赖真实时钟。
   */
  const readAt = fs.statSync(ABS).mtimeMs;
  fs.writeFileSync(ABS, 'external change while reading', 'utf8');   // 模拟外部（别会话/主人）改动
  fs.utimesSync(ABS, new Date(), new Date(readAt + 2000));           // 把 mtime 明确推后 2 秒
  r = await runTool('write_file', JSON.stringify({ path: P, content: 'model rewrites on stale memory' }), SID);
  t.ok('6. 被外部改过 → 工具仍成功（绝不失败）', r.ok !== false && /wrote/.test(String(r.output)), r.output);
  t.ok('3/5. 有提示且文案含「被改过」', String(r.output).includes('被改过'), r.output);
  t.ok('3. 提示说明「覆盖」事实', String(r.output).includes('覆盖'), r.output);

  // ── 附带：读过被外部改过的文件，write 成功后账本里是 write（不降级）──
  const hint = restoreHint(SID);
  t.ok('附带：写完仍出现在压缩提示里', hint.includes(P), hint);
} finally {
  /**
   * 【2026-11-24 修·清理别用递归删】
   *
   * `fs.rmSync(dir, { recursive: true })` 会撞上运行环境的「批量删除守卫」
   * （safe-delete shim：一轮里删够一定数量就要求确认）——
   * 全量自检跑到这里直接抛 SAFE_DELETE_BULK_CONFIRM_REQUIRED，整条挂掉，
   * 报的却是「脚本失败」，看着像产品坏了。
   *
   * 这条脚本本来只产生**一个文件 + 一个空目录**：逐个 unlink + 非递归 rmdir 就够，
   * 不需要递归删。删不掉也不该让门禁失败（写在 finally 里，异常吞掉并提示路径）。
   */
  try { fs.unlinkSync(ABS); } catch { /* 没写成功过就没有 */ }
  try { fs.rmdirSync(W); } catch { /* 目录非空 / 已被别人动过，留着无妨 */ }
  if (fs.existsSync(W)) {
    try { console.log('  [--] 清理：' + W + ' 没删干净（不影响结论）'); } catch {}
  }
}

/* 隔离目录用完就删（check-tmp-hygiene 会盯「建了临时目录却不删」）。 */
try { fs.rmSync(process.env.MINI_AGENT_DATA, { recursive: true, force: true }); } catch {}

t.done();

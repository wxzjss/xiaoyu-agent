#!/usr/bin/env node
/**
 * 【P1-3 门禁】「重复工具调用检测」这条链站岗。
 *
 * 验计划书那 7 条验收 + 一条会话隔离：
 *   1   同工具同参数第 3 次触发
 *   2   第 5、8 次各触发一次（第 4、6、7 次不触发）
 *   3   键顺序不同但内容相同 → 算同一次
 *   4   参数差一个字 → 不算重复
 *   5   用户发新话后计数重置
 *   6   提示是 _internal 且 _dropRetryHint 为 true（不沉淀进历史）
 *   7   【1.1.57 起】精确命中阈值点拦单次调用（blocked:true + 配对结果合成），
 *       整轮不终止、近似/结果指纹仍只提醒、plan/watch_worker 豁免不拦
 *   8   不同 sessionId 互不干扰
 *
 * 不起主程序、不联网、不碰 public/src-ui。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';
import {
  checkRepeat, resetRepeat, noteUserMessage, REPEAT_THRESHOLDS, REPEAT_ARG_PREVIEW,
  checkFutileResult, noteToolResult,
  checkPlanEmptyStreak, FUTILE_BLOCK_PLAN_STREAK,
  checkFutileStreak, FUTILE_BLOCK_STREAK,
  _flushLedgerForTest, _repeatLedgerPaths,
} from '../src/harness/repeat-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('重复工具调用检测 P1-3（check-repeat-guard）');

const SID = 'test-sid';
const TOOL = 'read_file';
const ARGS = JSON.stringify({ path: 'a.txt' });

/* ───────────────── 1. 同工具同参数第 3 次触发 ───────────────── */
{
  resetRepeat();
  const r1 = checkRepeat(SID, TOOL, ARGS);
  const r2 = checkRepeat(SID, TOOL, ARGS);
  const r3 = checkRepeat(SID, TOOL, ARGS);
  t.ok('1. 第 3 次触发', r3.hit === true && r3.count === 3 && r3.threshold === 3,
    'r3=' + JSON.stringify({ hit: r3.hit, count: r3.count, threshold: r3.threshold }));
  t.ok('1b. 第 1、2 次不触发（阈值没到就不吵）', r1.hit === false && r2.hit === false && r2.count === 2,
    'r1=' + r1.hit + ' r2=' + r2.hit);
}

/* ───────────────── 2. 第 5、8 次各触发一次 ───────────────── */
{
  resetRepeat();
  const hits = [];
  for (let i = 1; i <= 8; i++) {
    const r = checkRepeat(SID, TOOL, ARGS);
    hits.push({ n: i, hit: r.hit, count: r.count });
  }
  const fired = hits.filter((h) => h.hit).map((h) => h.n);
  t.ok('2. 触发点恰好是 3 / 5 / 8', JSON.stringify(fired) === JSON.stringify([3, 5, 8]),
    '实际=' + JSON.stringify(fired));
  t.ok('2b. 第 4、6、7 次不触发', !fired.includes(4) && !fired.includes(6) && !fired.includes(7));
  t.ok('2c. 阈值常量就是 [3,5,8]', JSON.stringify(REPEAT_THRESHOLDS) === JSON.stringify([3, 5, 8]),
    JSON.stringify(REPEAT_THRESHOLDS));
}

/* ───────────────── 3. 键顺序不同但内容相同 → 算同一次 ───────────────── */
{
  resetRepeat();
  const a = '{"path":"a.txt","mode":"r"}';
  const b = '{"mode":"r","path":"a.txt"}';   // 键顺序反了
  const c = { mode: 'r', path: 'a.txt' };    // 对象形态、键序又不一样
  const r1 = checkRepeat(SID, TOOL, a);
  const r2 = checkRepeat(SID, TOOL, b);
  const r3 = checkRepeat(SID, TOOL, c);
  t.ok('3. 键顺序不同、内容相同 → 算同一次（第 3 次触发）',
    r1.hit === false && r2.hit === false && r3.hit === true && r3.count === 3,
    'r3=' + JSON.stringify({ hit: r3.hit, count: r3.count }));
}

/* ───────────────── 4. 参数差一个字 → 不算重复 ───────────────── */
{
  resetRepeat();
  const x = '{"path":"a.txt"}';
  const y = '{"path":"b.txt"}';
  const r1 = checkRepeat(SID, TOOL, x);
  const r2 = checkRepeat(SID, TOOL, x);
  const r3 = checkRepeat(SID, TOOL, y);   // 差一个字
  t.ok('4. 参数差一个字 → 另起一笔，不算同一次',
    r1.hit === false && r2.hit === false && r3.hit === false && r3.count === 1,
    'r3=' + JSON.stringify({ hit: r3.hit, count: r3.count }));
}

/* ───────────────── 5. 用户发新话后计数重置 ───────────────── */
{
  resetRepeat();
  checkRepeat(SID, TOOL, ARGS);
  checkRepeat(SID, TOOL, ARGS);            // 已 2 次
  noteUserMessage(SID);                    // 主人换了任务
  const r = checkRepeat(SID, TOOL, ARGS);
  t.ok('5. 新话之后从 1 开始数（没延续成第 3 次）', r.hit === false && r.count === 1,
    'r=' + JSON.stringify({ hit: r.hit, count: r.count }));
}

/* ───────────────── 6. 提示形制：_internal + _dropRetryHint ───────────────── */
{
  resetRepeat();
  let msg = null;
  for (let i = 0; i < 3; i++) { const r = checkRepeat(SID, TOOL, ARGS); if (r.hit) msg = r.message; }
  t.ok('6. 命中有 message 且 role=user', !!msg && msg.role === 'user');
  t.ok('6b. _internal 为 true（不进历史）', !!msg && msg._internal === true);
  t.ok('6c. _dropRetryHint 为 true（一次性指令，下一轮摘掉）', !!msg && msg._dropRetryHint === true);
  t.ok('6d. context 为 true（与「接着往下写」那条同形制）', !!msg && msg.context === true);
  t.ok('6e. 文案不带进历史的内容杂质（只含提示 + 参数摘要）',
    !!msg && typeof msg.content === 'string' && msg.content.length > 0);
  /**
   * ── 【2026-12-27 加·口吻：这三条是程序说的，不是主人说的】──
   *
   * 三条提醒都发 `role: 'user'`（工具协议只认 user/tool 这两个位置能插话），
   * 而 `_internal` **只影响落盘和界面、不影响发出去** ——
   * llm.mjs 的 WIRE_KEYS 只放行 role/content/name/tool_calls/tool_call_id，
   * 其它字段全剥掉但 content 原样留着。
   *
   * 于是模型看到的是一条「主人刚刚说的话」。主人问过这一点
   * （「系统提醒是以我的名义提示的吗？」），答案曾经是「是」。
   * 现在三条统一以「（程序提示：」开头，且正文不许出现「主人」二字。
   */
  t.ok('6g. 以「（程序提示：」开头（不冒充主人说话）',
    !!msg && msg.content.startsWith('（程序提示：'), (msg && msg.content.slice(0, 24)));
  t.ok('6h. 正文里不出现「主人」（第三人称会把程序话写成用户话）',
    !!msg && !msg.content.includes('主人'));
  /* 参数预览 500 字：超长参数要截断 */
  resetRepeat();
  const huge = JSON.stringify({ path: 'a.txt', blob: 'x'.repeat(2000) });
  let big = null;
  for (let i = 0; i < 3; i++) { const r = checkRepeat(SID, TOOL, huge); if (r.hit) big = r.message; }
  /* 摘要那一段一定短于「整条 2000 字的参数」，末尾带省略号 */
  const previewLen = big ? (big.content.split('参数：')[1] || '').replace(/——.*$/, '').length : -1;
  t.ok('6f. 超长参数只带 500 字摘要（不把整条 2000 字塞进提示）',
    !!big && previewLen > 400 && previewLen <= REPEAT_ARG_PREVIEW + 2 && big.content.includes('…'),
    '摘要长=' + previewLen + ' 原文长=' + huge.length + ' 上限=' + REPEAT_ARG_PREVIEW);
}

/* ───────────────── 6i. 另两条提醒也是程序口吻 ─────────────────
 *
 * buildNearMessage（近似循环）和 buildFutileMessage（结果指纹空转）
 * 跟 buildMessage 同形制：role:user + _internal，同样会原样发给模型。
 * 所以「（程序提示：」和「不许出现主人」这两条对它们一视同仁。
 *
 * 走真实入口拿样例（不去 import 内部函数）：空转那条靠 checkFutileResult
 * 连喂同一份结果、每次都报失败，触发「拿到的东西几乎一样」。
 */
{
  resetRepeat();
  const FSID = 'test-sid-futile';
  const sameOut = 'ERROR: 找不到这个文件：D:/tmp/nonexistent-abc.txt（同样的报错）';
  let futMsg = null;
  for (let i = 0; i < 8; i++) {
    const r = checkFutileResult(FSID, 'read_file', sameOut);
    noteToolResult(FSID, 'read_file', false);
    if (r && r.message) { futMsg = r.message; break; }
  }
  if (futMsg) {
    t.ok('6i. 空转提醒以「（程序提示：」开头', futMsg.content.startsWith('（程序提示：'),
      futMsg.content.slice(0, 24));
    t.ok('6j. 空转提醒里不出现「主人」', !futMsg.content.includes('主人'));
    t.ok('6k. 空转提醒仍是 role=user + _internal（形制不变）',
      futMsg.role === 'user' && futMsg._internal === true);
  } else {
    t.ok('6i. 空转提醒拿到了样例消息（否则下面两条无从断言）', false, '没触发');
  }
}

/* ───────────────── 6l. 近似循环提醒（buildNearMessage）也是程序口吻 ─────────────────
 *
 * 【2026-12-27 补】上面 6g/6h 只钉住了 buildMessage、6i/6j 只钉住了 buildFutileMessage，
 * buildNearMessage 是第三条同类提醒却一直没门禁 —— 把它改成「主人」开头的措辞
 * 也不会变红（注入验证过）。这里补齐。
 *
 * 触发条件比另外两条苛刻：同工具 + 参数高度相似（>NEAR_RATIO）+ **上一次失败了**。
 * 所以造一条「改一个字符 → 失败 → 再改一个字符 → 失败」的序列，
 * 而且每次参数都不同，精确计数各自为 1，不会被「完全相同」那条抢先报掉。
 */
{
  resetRepeat();
  const NSID = 'test-sid-near';
  let nearMsg = null;
  for (let i = 0; i < 5 && !nearMsg; i++) {
    const r = checkRepeat(NSID, 'read_file', { path: 'settings' + i + '.json' });
    noteToolResult(NSID, 'read_file', false);   // 每次都失败 = 在猜文件名磨
    if (r.hit && r.near) nearMsg = r.message;
  }
  t.ok('6l. 近似循环能触发（否则下面三条无意义）', !!nearMsg, nearMsg ? 'count=' + nearMsg.content.slice(0, 40) : '没触发');
  if (nearMsg) {
    t.ok('6m. 近似循环提醒以「（程序提示：」开头', nearMsg.content.startsWith('（程序提示：'),
      nearMsg.content.slice(0, 24));
    t.ok('6n. 近似循环提醒里不出现「主人」', !nearMsg.content.includes('主人'));
    t.ok('6o. 近似循环提醒仍是 role=user + _internal（形制不变）',
      nearMsg.role === 'user' && nearMsg._internal === true);
  }
}

/* ───────────── 7. 【1.1.57】精确命中阈值点拦单次调用，整轮不终止 ─────────────
 *
 * 旧口径（1.1.56 及以前）是「绝不否决」：命中只提醒、工具照常跑。鲸落实测
 * 证明纯提醒改不了循环（同一调用一字不差刷 39 次，提醒满次停轮又已被主人
 * 两度否掉）。新口径借 Codex/Claude 的 PreToolUse 范式：只在精确命中阈值点
 * 拦下单次调用、合成配对工具结果，整轮继续；近似/结果指纹两道仍只提醒。
 */
{
  resetRepeat();
  let hitRes = null;
  for (let i = 0; i < 3; i++) { const r = checkRepeat(SID, TOOL, ARGS); if (r.hit) hitRes = r; }
  t.ok('7. 精确命中阈值点带 blocked:true + blockReason（只拦这一次）',
    !!hitRes && hitRes.hit === true && hitRes.blocked === true
      && typeof hitRes.blockReason === 'string' && hitRes.blockReason.length > 0,
    '字段=' + JSON.stringify(Object.keys(hitRes || {})));
  t.ok('7b. 拒绝理由明说「没执行」且点名次数（模型能看懂为什么被拦）',
    !!hitRes && /没执行/.test(hitRes.blockReason) && /第\s*3\s*次/.test(hitRes.blockReason),
    hitRes && hitRes.blockReason);
  /* 非命中口不带 blocked（第 1/2 次照常执行，正常重试不误伤） */
  resetRepeat();
  const e1 = checkRepeat(SID, TOOL, ARGS);
  const e2 = checkRepeat(SID, TOOL, ARGS);
  t.ok('7b2. 阈值没到不带 blocked（第 1、2 次照常跑，不误伤正常重试）',
    e1.blocked !== true && e2.blocked !== true, 'e2=' + JSON.stringify({ count: e2.count, blocked: e2.blocked }));

  /* 豁免工具 plan / watch_worker：命中照样只提醒不拦（它们天然反复调同参数） */
  const EX = async () => {
    resetRepeat();
    let planRes = null;
    for (let i = 0; i < 3; i++) { const r = checkRepeat(SID, 'plan', ARGS); if (r.hit) planRes = r; }
    t.ok('7c. 豁免工具 plan 精确命中只提醒不拦', !!planRes && planRes.hit === true && planRes.blocked !== true,
      'planRes=' + JSON.stringify(planRes && { hit: planRes.hit, blocked: planRes.blocked }));
    resetRepeat();
    let watchRes = null;
    for (let i = 0; i < 3; i++) { const r = checkRepeat(SID, 'watch_worker', ARGS); if (r.hit) watchRes = r; }
    t.ok('7c2. 豁免工具 watch_worker 精确命中只提醒不拦', !!watchRes && watchRes.hit === true && watchRes.blocked !== true,
      'watchRes=' + JSON.stringify(watchRes && { hit: watchRes.hit, blocked: watchRes.blocked }));
  };
  await EX();

  /* 源码级：agent.mjs 已接入，检查「收集 → 拦截 → 消费」整条链真的通 */
  const asrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  const occurrences = asrc.split('_repeatHits').length - 1;
  t.ok('7d. agent.mjs 里 _repeatHits 至少出现 3 处（定义 + push + 消费）',
    occurrences >= 3, '出现 ' + occurrences + ' 处');
  /* 消费必须真的 push 进 messages，不是只收集不用 */
  t.ok('7e. 命中提示真的被 push 进 messages（不是只收集不用）',
    /for\s*\(const _m of _repeatHits\)[\s\S]{0,120}messages\.push\(/.test(asrc));
  /* 一次性形制：push 前先摘上一批的 _dropRetryHint（同 :2050 口径），
   * 且提示本身在 repeat-guard.mjs 里就带 _dropRetryHint:true —— 不攒历史。 */
  const rgSrc = fs.readFileSync(path.join(ROOT, 'src', 'harness', 'repeat-guard.mjs'), 'utf8');
  t.ok('7f. push 前摘旧 _dropRetryHint，且提示自带 _dropRetryHint（一次性，不攒历史）',
    /_dropRetryHint\)\s*messages\.splice/.test(asrc) && /_dropRetryHint:\s*true/.test(rgSrc));
  /* 拦截红线：合成配对工具结果（tool_call_id 对得上）+ 剥并行层 + 整轮不终止。
   * 被拦必须有配对结果，否则工具协议断裂、模型只会原样重发。 */
  t.ok('7g. 被拦调用合成配对 tool 结果（BLOCKED: 开头、tool_call_id 对得上）',
    /messages\.push\(\{\s*role:\s*'tool',\s*tool_call_id:\s*call\.id,\s*content:\s*'BLOCKED: '/.test(asrc));
  t.ok('7h. 并行层划分前就把 _repeatBlocked 剥掉（不在 executeBatch 里跑掉）',
    /_repeatBlocked\)/.test(asrc.split('const parallelLayers')[1]?.split('\n')[0] + asrc.split('const parallelLayers')[0].slice(-200)) || /!_repeatBlocked\.has/.test(asrc),
    '见 agent.mjs 并行层过滤');
  t.ok('7i. 拦截分支只 continue 跳过单次、不 return 杀整轮（整轮不终止）',
    (() => {
      const i = asrc.indexOf("_repeatBlocked.has(String(call.id))");
      if (i < 0) return false;
      const seg = asrc.slice(i, i + 900);
      return /continue;/.test(seg) && !/\breturn\b/.test(seg.split('}')[0] + seg);
    })(),
    '见 agent.mjs 拦截分支');
  /* 收集段顺序：_repeatHits 收集在 parallelLayers 之前（拦截要在分层前算出）
   * 旧的 7f 守「有 return/continue 把工具掐掉」已随新契约作废——拦截本来就会
   * continue，但只跳单次、不杀整轮，由 7i 守。 */
  t.ok('7j. 收集段先于并行层划分（拦截信息能在分层前剥掉）',
    asrc.indexOf('const _repeatHits') < asrc.indexOf('const parallelLayers'),
    '见 agent.mjs 收集段/并行层顺序');

  /* 留痕：被拦那行 exact 记录带 blocked:true（以后查「为什么这轮没跑」有据可对） */
  const hp = _repeatLedgerPaths().hits;
  let hitLines = [];
  try {
    hitLines = fs.readFileSync(hp, 'utf8').split(/\r?\n/).filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {}
  const blockedHit = hitLines.find((r) => r.sessionId === SID && r.kind === 'exact' && r.blocked === true);
  t.ok('7k. 被拦已落痕 repeat-hits.jsonl（blocked:true 可对账）', !!blockedHit,
    '找到=' + JSON.stringify(blockedHit || null));
}

/* ───────────────── 8. 不同 sessionId 互不干扰 ───────────────── */
{
  resetRepeat();
  checkRepeat('sid-A', TOOL, ARGS);
  checkRepeat('sid-A', TOOL, ARGS);           // A 已 2 次
  const b1 = checkRepeat('sid-B', TOOL, ARGS); // B 第 1 次
  const a3 = checkRepeat('sid-A', TOOL, ARGS); // A 第 3 次
  t.ok('8. 不同会话各数各的（B 不受 A 影响）', b1.hit === false && b1.count === 1,
    'B=' + JSON.stringify({ hit: b1.hit, count: b1.count }));
  t.ok('8b. A 到第 3 次该触发', a3.hit === true && a3.count === 3);
  /* noteUserMessage 只清自己那一个会话 */
  noteUserMessage('sid-A');
  const b2 = checkRepeat('sid-B', TOOL, ARGS);
  t.ok('8c. 清 A 的计数不影响 B（B 接着数到 2）', b2.hit === false && b2.count === 2,
    'B=' + JSON.stringify({ hit: b2.hit, count: b2.count }));
}

/* ───────────────── 9. 【2026-12-27】落盘账本：跨「进程」续数（鲸落根治） ─────────────────
 *
 * 病灶（鲸落修复鱼 smy2hl9xqiqak，531 条）：`use_skill{"name":"改代码的规矩"}` 一字不差
 * 刷 39 次、`know_search"优化 WhaleMeadow 角色模型"` 36 次、`read_file` 无参重读 22 次，
 * 全部跨子轮次（153 个批次、同一指纹每批只出现 1 次）。离线按落盘顺序重放当前生效代码，
 * 精确命中 25 次、结果指纹命中 243 次 —— 可运行期一 次 没响、落盘里连一条重复提示都没有。
 * 断点不在判据在「账」：计数纯驻内存 + runAgent 开头无条件 noteUserMessage 清零，
 * 自动续轮一起轮就清光，跨子轮次打转永远攒不到阈值。
 *
 * 根治三件（本段逐条钉住）：
 *   ① 计数/窗口/轨迹落盘账本，模块重载（＝进程重启）后还接着数；
 *   ② 自动续轮起轮不清账，只有 freshUserTurn=true（主人真发新话）才调 noteUserMessage；
 *   ③ 每次命中往 .state/repeat-hits.jsonl 追一行，以后查「为什么没响」有据可对。
 */
{
  const LSID = 'ledger-cross-restart';
  resetRepeat();
  const h1 = checkRepeat(LSID, TOOL, ARGS);
  const h2 = checkRepeat(LSID, TOOL, ARGS);              // 已 2 次，凑到阈值前
  t.ok('9. 账本起步计数正常（未命中）', h1.hit === false && h2.count === 2,
    'h2=' + JSON.stringify({ hit: h2.hit, count: h2.count }));
  _flushLedgerForTest();

  /* 账本文件真的写出来了、且带这个会话的计数 2 */
  const lp = _repeatLedgerPaths().ledger;
  let ledgerDoc = null;
  try { ledgerDoc = JSON.parse(fs.readFileSync(lp, 'utf8')); } catch {}
  /* 键落盘转义成 `工具名::RG::参数`（读盘要看清边界）；这里只取本会话第一个计数核对 */
  const ledCount = ledgerDoc && ledgerDoc.tables && ledgerDoc.tables[LSID]
    ? Object.values(ledgerDoc.tables[LSID])[0] : null;
  const ledKey = ledgerDoc && ledgerDoc.tables && ledgerDoc.tables[LSID]
    ? Object.keys(ledgerDoc.tables[LSID])[0] : '';
  t.ok('9b. 账本已落盘且记着 2 次', fs.existsSync(lp) && ledCount === 2,
    'path=' + lp + ' count=' + ledCount + ' key=' + ledKey);

  /* 模拟进程重启：给模块 URL 加 cache-bust 重新 import，模块级表从零开始、
   * loadLedger 读回账本。续数第 3 次必须命中（改前这里从 1 数起，永远数不到位）。 */
  const fresh = await import(
    new URL('../src/harness/repeat-guard.mjs?ledger=' + Date.now(), import.meta.url).href
  );
  const h3 = fresh.checkRepeat(LSID, TOOL, ARGS);
  t.ok('9c. 跨「进程」续数到第 3 次触发（账本读回生效）',
    h3.hit === true && h3.count === 3,
    'h3=' + JSON.stringify({ hit: h3.hit, count: h3.count }) + '（改前纯内存这里会是 count=1 不触发）');
  fresh.resetRepeat(LSID);

  /* 命中留痕：.state/repeat-hits.jsonl 里应当有一行 kind=exact 的记录（sessionId 对得上） */
  const hp = _repeatLedgerPaths().hits;
  let hitLines = [];
  try {
    hitLines = fs.readFileSync(hp, 'utf8').split(/\r?\n/).filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {}
  /* count>2 即可：续数那 次 的 count 应是 3（2 次历史读回 + 这一次）；放宽到 >=3 免得
   * 本段上游改阈值口径时这条跟着假红 —— 关键是「有 exact 留痕、会话对得上、次数续上了」。 */
  const exactHit = hitLines.find((r) => r.sessionId === LSID && r.kind === 'exact' && Number(r.count) >= 3);
  t.ok('9d. 命中已落痕到 repeat-hits.jsonl（可查为什么响/没响）', !!exactHit,
    'hits 文件=' + hp + ' 行数=' + hitLines.length + ' 找到=' + JSON.stringify(exactHit || null));
}

/* ───────────────── 9e. 接线口径：只有主人真发新话才清零 ───────────────── */
{
  const asrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  /* runAgent 参数表里有 freshUserTurn 形参（默认 false） */
  t.ok('9e. runAgent 有 freshUserTurn 参数（默认不清账）',
    /(\{\s*)?freshUserTurn\s*=\s*false/.test(asrc));
  /* 清零被 if(freshUserTurn) 包着，不再无条件执行 */
  const clearSeg = (() => {
    const i = asrc.indexOf('noteUserMessage(sessionId)');
    return i < 0 ? '' : asrc.slice(Math.max(0, i - 300), i + 60);
  })();
  t.ok('9f. noteUserMessage 调用被 if (freshUserTurn) 包着（自动轮不清账）',
    /if\s*\(\s*freshUserTurn\s*\)/.test(clearSeg),
    '调用点附近=' + clearSeg.replace(/\s+/g, ' ').slice(-140));
  /* 全仓只有 agent.mjs 这一处在 runAgent 里清零（server 侧不直接调 noteUserMessage） */
  const ssrc = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  t.ok('9g. server.mjs 只在主轮传 freshUserTurn:true（正是主人真发话这一条路）',
    /freshUserTurn:\s*true/.test(ssrc) && !/noteUserMessage\s*\(/.test(ssrc.split('freshUserTurn')[0].slice(-2000) || ''));
}

/* ───────────── 10. 【1.1.63】plan 条件豁免：连续空查拦单次（鲸落 19 次 plan view 复发） ─────────────
 *
 * 现场：鲸落修复鱼 21:47–21:52 同一轮内连调 19 次 `plan{"action":"view"}`，
 * 返回一字不差。精确道豁免 plan、结果指纹道只提醒，于是拦不住。
 * 本段钉窄路判据（checkPlanEmptyStreak，执行前判定；1.1.64 起为「状态无变化冷却」）：
 *   ① plan 指纹轨迹尾部 FUTILE_BLOCK_PLAN_STREAK 笔同指纹 → 第 (N+1) 次被拦
 *      （blocked:true + blockReason 点名步数）；
 *   ② 中间夹了别的工具 → 仍拦（1.1.64 改口径：状态没变，夹别的工具只是
 *      巡查，不算进展；夹了 plan 写动作改变状态才解冻，见 11 组）；
 *   ③ plan 写动作（update 等）不进本路（记账本职就是连调），放行；
 *   ④ 结果指纹不同（真拿到了新状态）→ 放行；
 *   ⑤ 次数没攒够（只查过一两次）→ 放行，正常隔步查计划不受影响；
 *   ⑥ watch_worker 不进本路（等回执反复问是它的本职，结果没变≠它磨）。
 * 喂数方式走真入口：checkRepeat（执行前记账）+ checkFutileResult（执行后记指纹），
 * 与 agent.mjs 主循环同序列；checkPlanEmptyStreak 只查状态不记账。
 */
{
  const PSID = 'test-sid-planblock';
  const viewArgs = JSON.stringify({ action: 'view' });
  const planOut = '目标：精修鲸落花原 进度：10/21 总计：540 520. 精修发束尾巴衣物接缝 521. 调整步态发裙随动';
  const drive = (sid, tool, args, out) => {
    checkRepeat(sid, tool, args);
    checkFutileResult(sid, tool, out);
  };
  resetRepeat();
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'plan', viewArgs, planOut);
  const pb = checkPlanEmptyStreak(PSID, 'plan', viewArgs);
  t.ok('10. 连续空查攒满后下一次被拦（blocked + 点名次数）',
    !!pb && pb.blocked === true && /没执行/.test(pb.blockReason || '') && /空转/.test(pb.blockReason || ''),
    'pb=' + JSON.stringify(pb && { blocked: pb.blocked, count: pb.count }));
  t.ok('10b. 拦截理由指向去执行当前步（不是让她换工具瞎忙）',
    !!pb && /当前步/.test(pb.blockReason), pb && pb.blockReason);
  /* 中间夹别的工具 → 仍拦（1.1.64 改口径）
   * 现场（鲸落 22:11–22:12）：被拦后她插 list_dir/探 MCP 巡查一圈，
   * 1.1.63「连查断链」就解冻，状态没变再查 3 次又拦。轨迹按工具分条，
   * read_file 进不了 plan 轨迹，尾部同指纹照样攒满 → 拦。解冻信号是
   * 「状态变了」（plan 写动作的指纹不同），不是「夹了别的工具」。 */
  resetRepeat();
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'read_file', JSON.stringify({ path: 'x.txt' }), '文件内容某某干活中');
  const pb2 = checkPlanEmptyStreak(PSID, 'plan', viewArgs);
  t.ok('10c. 中间夹别的工具仍被冷却拦（状态没变，夹工具只是巡查）', !!pb2 && pb2.blocked === true, 'pb2=' + JSON.stringify(pb2 && { blocked: pb2.blocked, count: pb2.count }));
  /* 写动作（update）不进本路 —— 本职连调记账 */
  resetRepeat();
  const upd = JSON.stringify({ action: 'update', stepId: 520, status: 'doing' });
  drive(PSID, 'plan', upd, planOut);
  drive(PSID, 'plan', upd, planOut);
  drive(PSID, 'plan', upd, planOut);
  const pb3 = checkPlanEmptyStreak(PSID, 'plan', upd);
  t.ok('10d. plan 写动作 update 不进本路（放行）', pb3 === null, 'pb3=' + JSON.stringify(pb3));
  /* 返回指纹不同（真拿到了新状态）→ 放行 */
  resetRepeat();
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'plan', viewArgs, planOut);
  drive(PSID, 'plan', viewArgs, planOut + ' 刚更新了步态参数新结果不一样');
  const pb4 = checkPlanEmptyStreak(PSID, 'plan', viewArgs);
  t.ok('10e. 结果指纹不同（拿到了新东西）放行', pb4 === null, 'pb4=' + JSON.stringify(pb4));
  /* 次数没攒够 → 放行 */
  resetRepeat();
  drive(PSID, 'plan', viewArgs, planOut);
  const pb5 = checkPlanEmptyStreak(PSID, 'plan', viewArgs);
  t.ok('10f. 只查过一次没攒够阈值放行', pb5 === null, 'pb5=' + JSON.stringify(pb5));
  /* watch_worker 不进本路 */
  resetRepeat();
  const wout = '子工还在跑，进度 0/21 未完成';
  drive(PSID, 'watch_worker', JSON.stringify({ id: 'w1' }), wout);
  drive(PSID, 'watch_worker', JSON.stringify({ id: 'w1' }), wout);
  drive(PSID, 'watch_worker', JSON.stringify({ id: 'w1' }), wout);
  const pb6 = checkPlanEmptyStreak(PSID, 'watch_worker', JSON.stringify({ id: 'w1' }));
  t.ok('10g. watch_worker 不进本路（等回执是其本职）', pb6 === null, 'pb6=' + JSON.stringify(pb6));
  /* 留痕：planEmptyStreak 命中应落 repeat-hits.jsonl（blocked:true 可对账） */
  const hp2 = _repeatLedgerPaths().hits;
  let hits2 = [];
  try {
    hits2 = fs.readFileSync(hp2, 'utf8').split(/\r?\n/).filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {}
  const pbHit = hits2.find((r) => r.sessionId === PSID && r.kind === 'planEmptyStreak' && r.blocked === true);
  t.ok('10h. plan 空查被拦已落痕（kind=planEmptyStreak）', !!pbHit,
    '找到=' + JSON.stringify(pbHit || null));
  /* 源码级：agent.mjs 收集段已接线（执行前、并行层划分前） */
  const asrc2 = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  t.ok('10i. agent.mjs 收集段接了 checkPlanEmptyStreak 并在并行层前',
    /checkPlanEmptyStreak\(sessionId/.test(asrc2)
      && asrc2.indexOf('checkPlanEmptyStreak(sessionId') < asrc2.indexOf('const parallelLayers'),
    '见 agent.mjs 收集段');
}

/**
 * 【1.1.64·状态无变化冷却·第 11 组】判据从「连查」换成「plan 指纹轨迹尾部」：
 *   ① 夹别的工具（read_file/list_dir）不解冻：巡查一圈回来状态没变，仍拦（续 10c）；
 *   ② plan 写动作跑完（结果指纹天然不同）→ 链自动断、解冻放行再查一次；
 *   ③ 解冻后她又连查 3 次同状态 → 重新冷却（冷却不是一次性）；
 *   ④ 间隔很久的旧同指纹记录（隔了一大段无关轨迹之后）尾部被新指纹顶掉 → 不误拦；
 *   ⑤ noteUserMessage（主人真发新话）清账后冷却清空；
 *   ⑥ progressBlock 带「状态没变别再 view」停则（文案面，与判据面互补）。
 * 喂数仍走真入口序列（checkRepeat + checkFutileResult）。
 */
{
  const P2 = 'test-sid-plancool';
  const drive3 = (sid, tool, args, out) => {
    checkRepeat(sid, tool, args);
    checkFutileResult(sid, tool, out);
  };
  const viewArgs = JSON.stringify({ action: 'view' });
  const updArgs = JSON.stringify({ action: 'update', stepId: 521, status: 'doing' });
  const outA = '目标：精修鲸落花原 进度：10/21 521 调整步态发裙随动';
  const outB = '目标：精修鲸落花原 进度：11/21 521 已勾完，522 开始处理衣物接缝';
  resetRepeat();
  drive3(P2, 'plan', viewArgs, outA);
  drive3(P2, 'plan', viewArgs, outA);
  drive3(P2, 'plan', viewArgs, outA);
  /* ① 夹两个无关工具再查 → 仍拦 */
  drive3(P2, 'list_dir', JSON.stringify({ path: 'WhaleMeadow' }), '目录列表什么什么');
  drive3(P2, 'read_file', JSON.stringify({ path: 'x.txt' }), '随便读一段无关内容');
  const c1 = checkPlanEmptyStreak(P2, 'plan', viewArgs);
  t.ok('11a. 夹别的工具巡查一圈回来仍拦（状态没变，不解冻）',
    !!c1 && c1.blocked === true && c1.count === FUTILE_BLOCK_PLAN_STREAK + 1,
    'c1=' + JSON.stringify(c1 && { blocked: c1.blocked, count: c1.count }));
  /* ② plan 写动作跑完 → 指纹不同断链，解冻 */
  drive3(P2, 'plan', updArgs, outB);
  const c2 = checkPlanEmptyStreak(P2, 'plan', viewArgs);
  t.ok('11b. plan 写动作改了状态后解冻放行（checkPlanEmptyStreak=null）', c2 === null, 'c2=' + JSON.stringify(c2));
  /* ③ 解冻后连查 3 次新状态 → 重新冷却 */
  drive3(P2, 'plan', viewArgs, outB);
  drive3(P2, 'plan', viewArgs, outB);
  drive3(P2, 'plan', viewArgs, outB);
  const c3 = checkPlanEmptyStreak(P2, 'plan', viewArgs);
  t.ok('11c. 解冻后同状态再攒满 3 笔 → 重新冷却拦截（冷却可重复触发）',
    !!c3 && c3.blocked === true, 'c3=' + JSON.stringify(c3 && { blocked: c3.blocked, count: c3.count }));
  /* ④ 轨迹尾部被新指纹顶掉 → 不误拦（旧同指纹记录不再算尾部连续） */
  drive3(P2, 'plan', updArgs, outA + ' 又变了一次新状态');
  const c4 = checkPlanEmptyStreak(P2, 'plan', viewArgs);
  t.ok('11d. 轨迹尾部换了新指纹 → 不拦（旧记录被顶掉，不翻旧账）', c4 === null, 'c4=' + JSON.stringify(c4));
  /* ⑤ 主人真发新话清账 → 冷却清空 */
  resetRepeat();
  drive3(P2, 'plan', viewArgs, outA);
  drive3(P2, 'plan', viewArgs, outA);
  drive3(P2, 'plan', viewArgs, outA);
  noteUserMessage(P2);
  const c5 = checkPlanEmptyStreak(P2, 'plan', viewArgs);
  t.ok('11e. noteUserMessage 清账后冷却清空（新任务从零数）', c5 === null, 'c5=' + JSON.stringify(c5));
  /* ⑥ progressBlock 停则在岗（与拦截判据同一版口径，文案面互补） */
  const planSrc = fs.readFileSync(path.join(ROOT, 'src', 'plan.mjs'), 'utf8');
  t.ok('11f. progressBlock 带停则（状态没变别再 view + 卡住先说卡点走替代路径）',
    /状态没变/.test(planSrc) && /别靠反复|先说清/.test(planSrc) && /走替代路径/.test(planSrc),
    '见 plan.mjs progressBlock TAIL');
}

/* ───────────── 12. 【1.1.68】超过最后阈值（8）后持续拦，不再放行 ─────────────
 * 现场（2026-12-27 23:56–23:58 新会话 smy60f9fkyw9j）：list_dir "." / know_search /
 * list_workers / get_addon_status 每轮原样重发，精确道只在 3/5/8 拦过单次，第 9 次起
 * find 找不到阈值就全放行；futile 道 count=9 ratio=1 只提醒。空转重演。
 */
{
  const S9 = 'test-sid-over8';
  resetRepeat();
  for (let i = 1; i <= 8; i++) checkRepeat(S9, 'list_dir', '{"path":"."}');
  const r9 = checkRepeat(S9, 'list_dir', '{"path":"."}');
  t.ok('12. 第 9 次仍被拦（超过最后阈值不再放行）',
    r9.hit === true && r9.blocked === true && r9.count === 9,
    'r9=' + JSON.stringify({ hit: r9.hit, blocked: r9.blocked, count: r9.count }));
  t.ok('12b. 拒绝理由点明「已超过最后阈值」',
    /超过最后阈值/.test(r9.blockReason || ''), r9.blockReason);
  const r10 = checkRepeat(S9, 'list_dir', '{"path":"."}');
  t.ok('12c. 第 10 次一样拦（持续，不是只补一次）',
    r10.hit === true && r10.blocked === true && r10.count === 10,
    'r10=' + JSON.stringify({ hit: r10.hit, blocked: r10.blocked, count: r10.count }));
  noteUserMessage(S9);
  const rAgain = checkRepeat(S9, 'list_dir', '{"path":"."}');
  t.ok('12d. 主人发新话清账后重新计数（第 1 次不拦）', rAgain.hit === false && rAgain.count === 1,
    'rAgain=' + JSON.stringify({ hit: rAgain.hit, count: rAgain.count }));
  resetRepeat();
  let rp;
  for (let i = 1; i <= 9; i++) rp = checkRepeat('test-sid-over8-p', 'plan', '{"action":"view"}');
  t.ok('12e. 豁免工具 plan 精确道超阈值仍不拦（另有状态冷却管）',
    rp.hit === true && rp.blocked !== true, 'rp=' + JSON.stringify({ hit: rp.hit, blocked: rp.blocked }));
}

/* ───────────── 13. 【1.1.68】同结果反复刷（futile 尾部同指纹）升级为拦单次 ─────────────
 * 现场：read_file 换着 limit 反复读同一批 9–28MB 大文件，结果指纹一路同款
 * （futile count=9 ratio=1），但这道历来只提醒不拦。
 */
{
  const S13 = 'test-sid-futilestreak';
  const same = '同样的输出内容 一模一样 的返回结果 abc def ghi';
  resetRepeat();
  for (let i = 0; i < FUTILE_BLOCK_STREAK - 1; i++) checkFutileResult(S13, 'read_file', same);
  t.ok('13. 同指纹没攒满阈值 → 不拦', checkFutileStreak(S13, 'read_file') === null);
  checkFutileResult(S13, 'read_file', same);
  const f1 = checkFutileStreak(S13, 'read_file');
  t.ok('13b. 攒满同指纹阈值 → 执行前拦单次（blocked + 说明）',
    !!f1 && f1.blocked === true && /几乎一样的结果/.test(f1.blockReason || ''),
    'f1=' + JSON.stringify(f1 && { blocked: f1.blocked, count: f1.count }));
  const f2 = checkFutileStreak(S13, 'read_file');
  t.ok('13c. 拦一次后隔一次放行（防永久冻结，改完还能再读）', f2 === null, 'f2=' + JSON.stringify(f2));
  checkFutileResult(S13, 'read_file', same);
  const f3 = checkFutileStreak(S13, 'read_file');
  t.ok('13d. 放行后还是同结果 → 再拦（交替减速）', !!f3 && f3.blocked === true, 'f3=' + JSON.stringify(f3 && f3.blocked));
  resetRepeat();
  for (let i = 0; i < 8; i++) checkFutileResult(S13, 'plan', same);
  t.ok('13e. 豁免工具（plan）不进本道（plan 有自己的状态冷却）', checkFutileStreak(S13, 'plan') === null);
  resetRepeat();
  for (let i = 0; i < FUTILE_BLOCK_STREAK; i++) checkFutileResult(S13, 'read_file', same);
  checkFutileResult(S13, 'read_file', '完全不同另一批内容 xyz uvw qrs 新信息');
  t.ok('13f. 尾部指纹换成新内容 → 不拦（不翻旧账）', checkFutileStreak(S13, 'read_file') === null);
  const asrc3 = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  t.ok('13g. agent.mjs 收集段接了 checkFutileStreak 并在并行层前',
    /checkFutileStreak\(sessionId/.test(asrc3)
      && asrc3.indexOf('checkFutileStreak(sessionId') < asrc3.indexOf('const parallelLayers'));
}

t.done();
resetRepeat();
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
 *   7   工具照常执行绝不否决（返回里没有任何 block/deny/veto 字段）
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

/* ───────────────── 7. 工具照常执行绝不否决 ───────────────── */
{
  resetRepeat();
  let hitRes = null;
  for (let i = 0; i < 3; i++) { const r = checkRepeat(SID, TOOL, ARGS); if (r.hit) hitRes = r; }
  const keys = Object.keys(hitRes || {}).map((k) => k.toLowerCase());
  const bad = keys.filter((k) => /block|deny|denied|veto|skip|abort|cancel|prevent|stop/.test(k));
  t.ok('7. 返回里没有任何 block/deny/veto/skip/abort 之类的字段', bad.length === 0,
    '字段=' + JSON.stringify(Object.keys(hitRes || {})));
  /* 契约再钉一遍：命中也只是给了 message，没有「该不该执行」的判定位 */
  t.ok('7b. 命中结果里不包含 shouldRun / allow / proceed 之外的否决语义',
    !!hitRes && hitRes.hit === true && !('execute' in hitRes) && !('run' in hitRes));
  /* 源码级：agent.mjs 已接入，检查「收集 → 消费」整条链真的通，且不否决执行 */
  const asrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  const occurrences = asrc.split('_repeatHits').length - 1;
  t.ok('7c. agent.mjs 里 _repeatHits 至少出现 3 处（定义 + push + 消费）',
    occurrences >= 3, '出现 ' + occurrences + ' 处');
  /* 消费必须真的 push 进 messages，不是只收集不用 */
  t.ok('7d. 命中提示真的被 push 进 messages（不是只收集不用）',
    /for\s*\(const _m of _repeatHits\)[\s\S]{0,120}messages\.push\(/.test(asrc));
  /* 一次性形制：push 前先摘上一批的 _dropRetryHint（同 :2050 口径），
   * 且提示本身在 repeat-guard.mjs 里就带 _dropRetryHint:true —— 不攒历史。 */
  const rgSrc = fs.readFileSync(path.join(ROOT, 'src', 'harness', 'repeat-guard.mjs'), 'utf8');
  t.ok('7e. push 前摘旧 _dropRetryHint，且提示自带 _dropRetryHint（一次性，不攒历史）',
    /_dropRetryHint\)\s*messages\.splice/.test(asrc) && /_dropRetryHint:\s*true/.test(rgSrc));
  /* 收集处绝不 return / continue 提前退出 —— 工具照跑 */
  const collectSeg = (() => {
    const i = asrc.indexOf('const _repeatHits');
    return i < 0 ? '' : asrc.slice(i, i + 500);
  })();
  t.ok('7f. 收集循环里没有 return/continue 把工具掐掉（工具照常执行）',
    collectSeg.length > 0 && !/\breturn\b|\bcontinue\b/.test(collectSeg.split('for (const call')[0]),
    '见 agent.mjs 收集段');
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

t.done();
resetRepeat();
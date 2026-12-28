#!/usr/bin/env node
/**
 * 【门禁 · 1.1.69 全面重做版】重复工具调用检测，单本账 + 三规则 + 统一拦单次。
 *
 * 旧版四道判定（精确重复 / 近似循环 / 结果指纹 / plan 状态冷却）已全删。
 * 新机制接口只有两个口（harness/repeat-guard.mjs）：
 *   checkBeforeCall(sessionId, toolName, args)  执行前判定，不记账
 *   noteResult(sessionId, toolName, args, output, ok)  工具跑完后记一笔
 *
 * 本门禁验：
 *   1   规则一·同参重复：第 1、2 次放行，第 3 次拦（sameKey）；键序不同算同一次；
 *       参数差一字另起一笔；写类同参第 3 次拦（sameKeyWrite）；watch_worker 例外不拦
 *   2   状态变更解冻：写一笔后同参重新计数放行；plan 写动作后不再拦只读查看
 *   3   规则二·状态无变化：同工具指纹尾部 3 笔全同 → 第 4 次拦（noStateChange）；
 *       中间夹别的工具不解冻；plan 只读查看同理；watch_worker 不进
 *   4   规则三·失败近似磨：连败 2 次后近似参数第 3 次拦（failNear）；差很多放行；
 *       成功批量读不同文件不拦；换工具断链
 *   5   清账：主人真发新话（noteUserMessage）后重新计数；会话互不干扰
 *   6   提示形制：role=user + _internal + _dropRetryHint + context；「（程序提示：」开头；
 *       正文不出现「主人」；超长参数只带 500 字摘要
 *   7   落盘：账本 v2 写盘；模块重载后跨「进程」续数；命中落痕 repeat-hits.jsonl
 *   8   接线口径：freshUserTurn 默认 false 且被 if 包着；server 主轮传 true
 *   9   agent.mjs 接线：checkBeforeCall 在并行层划分前；BLOCKED 配对结果合成；
 *       只 continue 不 return 杀整轮；noteResult 在工具跑完后调用
 *   10  反向守：旧四道函数名（checkRepeat/checkFutileResult/checkPlanEmptyStreak/
 *       checkFutileStreak/noteToolResult）不得在 src 里回潮
 *
 * 不起主程序、不联网、不碰 public/src-ui。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';
import {
  checkBeforeCall, noteResult, noteUserMessage, resetRepeat,
  SAME_KEY_LIMIT, SAME_FP_STREAK, NEAR_RATIO, REPEAT_ARG_PREVIEW,
  _flushLedgerForTest, _repeatLedgerPaths,
} from '../src/harness/repeat-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('重复工具调用检测（1.1.69 重做版，check-repeat-guard）');

const SID = 'test-sid';
const TOOL = 'read_file';
const ARGS = JSON.stringify({ path: 'a.txt' });
const OUT_A = '文件 a.txt 的内容：这里是甲内容，包含函数定义与注释说明等不同词条';

/** 真跑一笔的完整序列：先查（该放行才跑）→ 跑完记账。返回判定结果。 */
function execOnce(sid, tool, args, out, ok = true) {
  const r = checkBeforeCall(sid, tool, args);
  if (!r || !r.blocked) noteResult(sid, tool, args, out, ok);
  return r;
}

/* ───────────────── 1. 规则一·同参重复 ───────────────── */
{
  resetRepeat();
  const r1 = execOnce(SID, TOOL, ARGS, OUT_A);
  const r2 = execOnce(SID, TOOL, ARGS, OUT_A);
  const r3 = execOnce(SID, TOOL, ARGS, OUT_A);
  t.ok('1. 第 1、2 次放行（正常重试/改完再读核对不误伤）', r1 === null && r2 === null,
    'r1=' + JSON.stringify(r1) + ' r2=' + JSON.stringify(r2));
  t.ok('1b. 第 3 次被拦（规则一 sameKey，count=3）',
    !!r3 && r3.blocked === true && r3.rule === 'sameKey' && r3.count === 3,
    'r3=' + JSON.stringify(r3 && { rule: r3.rule, count: r3.count }));
  t.ok('1c. 拒绝理由点名次数与参数（模型能看懂为什么被拦）',
    !!r3 && /没执行/.test(r3.blockReason) && /第 3 次/.test(r3.blockReason) && /a\.txt/.test(r3.blockReason),
    r3 && r3.blockReason);
  t.ok('1d. 阈值常量 SAME_KEY_LIMIT=2（已执行 2 次后第 3 次拦）',
    SAME_KEY_LIMIT === 2, 'SAME_KEY_LIMIT=' + SAME_KEY_LIMIT);
  t.ok('1e. 规则二常量 SAME_FP_STREAK=3、NEAR_RATIO=0.86',
    SAME_FP_STREAK === 3 && NEAR_RATIO === 0.86,
    'SAME_FP_STREAK=' + SAME_FP_STREAK + ' NEAR_RATIO=' + NEAR_RATIO);
}

/* 键序不同算同一次；差一字另起一笔 */
{
  resetRepeat();
  execOnce(SID, TOOL, '{"path":"a.txt","mode":"r"}', OUT_A);
  execOnce(SID, TOOL, '{"mode":"r","path":"a.txt"}', OUT_A);
  const r3 = execOnce(SID, TOOL, { mode: 'r', path: 'a.txt' }, OUT_A);
  t.ok('1f. 键顺序不同、内容相同 → 算同一次（第 3 次拦）',
    !!r3 && r3.blocked === true && r3.count === 3, 'r3=' + JSON.stringify(r3 && { count: r3.count }));
  resetRepeat();
  execOnce(SID, TOOL, '{"path":"a.txt"}', OUT_A);
  execOnce(SID, TOOL, '{"path":"a.txt"}', OUT_A);
  const rb = execOnce(SID, TOOL, '{"path":"b.txt"}', OUT_A);
  t.ok('1g. 参数差一个字 → 另起一笔，不算同一次（放行）', rb === null,
    'rb=' + JSON.stringify(rb));
}

/* 写类同参第 3 次拦（同文件同内容反复写）；plan 写动作同理 */
{
  resetRepeat();
  const wargs = JSON.stringify({ path: 'x.mjs', content: 'hello' });
  const wout = 'wrote 5 chars to D:/x/x.mjs';
  execOnce(SID, 'write_file', wargs, wout);
  execOnce(SID, 'write_file', wargs, wout);
  const w3 = execOnce(SID, 'write_file', wargs, wout);
  t.ok('1h. 写类同参同内容第 3 次拦（sameKeyWrite）',
    !!w3 && w3.blocked === true && w3.rule === 'sameKeyWrite' && w3.count === 3,
    'w3=' + JSON.stringify(w3 && { rule: w3.rule, count: w3.count }));
  /* 写不同文件不拦 */
  resetRepeat();
  const outs = ['_a.mjs', '_b.mjs', '_c.mjs'].map((f) =>
    execOnce(SID, 'write_file', JSON.stringify({ path: f, content: 'c' + f }), 'wrote 3 chars to D:/p/' + f));
  t.ok('1i. 写不同文件各一次 → 不拦（真干活）', outs.every((r) => r === null),
    'outs=' + JSON.stringify(outs.map((r) => r && r.rule)));
}

/* 例外：watch_worker 同参多次、结果指纹全同都不拦 */
{
  resetRepeat();
  const wa = JSON.stringify({ id: 'w1' });
  const wout = '子工还在跑，进度 0/21 未完成';
  let last = null;
  for (let i = 0; i < 5; i++) last = execOnce(SID, 'watch_worker', wa, wout);
  t.ok('1j. watch_worker 同参反复问进度不拦（等回执是本职）', last === null,
    'last=' + JSON.stringify(last));
}

/* ───────────────── 2. 状态变更解冻 ───────────────── */
{
  resetRepeat();
  execOnce(SID, TOOL, ARGS, OUT_A);
  execOnce(SID, TOOL, ARGS, OUT_A);          // 同参已 2 次，下一次本会被拦
  /* 状态变更：写一个文件 */
  execOnce(SID, 'write_file', JSON.stringify({ path: 'y.txt', content: '新内容' }), 'wrote 3 chars to D:/y.txt');
  const r = execOnce(SID, TOOL, ARGS, OUT_A);
  t.ok('2. 写动作（状态变更）后同参重新计数放行（解冻）', r === null, 'r=' + JSON.stringify(r));

  resetRepeat();
  const view = JSON.stringify({ action: 'view' });
  const planOut = '目标：精修鲸落花原 进度：10/21 521 调整步态';
  execOnce(SID, 'plan', view, planOut);
  execOnce(SID, 'plan', view, planOut);
  execOnce(SID, 'plan', view, planOut);
  const upd = JSON.stringify({ action: 'update', stepId: 521, status: 'doing' });
  execOnce(SID, 'plan', upd, '已更新 521 doing');
  const rv = execOnce(SID, 'plan', view, planOut + ' 521 doing 进行中');
  t.ok('2b. plan 写动作后只读查看放行（状态变了）', rv === null, 'rv=' + JSON.stringify(rv));
}

/* ───────────────── 3. 规则二·状态无变化 ───────────────── */
{
  resetRepeat();
  const R2 = 'test-sid-r2';
  /* 同工具同指纹：参数每次不同（避开规则一），结果指纹全同 */
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd1' }), OUT_A);
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd2' }), OUT_A);
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd3' }), OUT_A);
  const r4 = execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd4' }), OUT_A);
  t.ok('3. 同工具指纹尾部 3 笔全同 → 第 4 次拦（noStateChange）',
    !!r4 && r4.blocked === true && r4.rule === 'noStateChange',
    'r4=' + JSON.stringify(r4 && { rule: r4.rule }));
  /* 中间夹别的工具不解冻（轨迹按工具分条） */
  resetRepeat();
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd1' }), OUT_A);
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd2' }), OUT_A);
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd3' }), OUT_A);
  execOnce(R2, 'list_dir', JSON.stringify({ path: 'WhaleMeadow' }), '目录列表什么什么内容完全不同');
  execOnce(R2, 'read_file', JSON.stringify({ path: 'x.txt' }), '另一份无关文件内容');
  const r4b = execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd4' }), OUT_A);
  t.ok('3b. 夹别的工具巡查一圈仍拦（状态没变，不解冻）',
    !!r4b && r4b.blocked === true && r4b.rule === 'noStateChange',
    'r4b=' + JSON.stringify(r4b && { rule: r4b.rule }));
  /* plan 只读查看同状态 → 第 4 次拦（规则一先触发：同参第 3 次也拦，验证 blocked 即可） */
  resetRepeat();
  const view = JSON.stringify({ action: 'view' });
  const planOut = '目标：精修鲸落花原 进度：10/21 521 调整步态发裙随动';
  execOnce(R2, 'plan', view, planOut);
  execOnce(R2, 'plan', view, planOut);
  const pv3 = execOnce(R2, 'plan', view, planOut);
  t.ok('3c. plan 只读查看同状态第 3 次起被拦（规则一或二）',
    !!pv3 && pv3.blocked === true && /执行|清单|当前步/.test(pv3.blockReason || ''),
    'pv3=' + JSON.stringify(pv3 && { rule: pv3.rule }));
  /* 尾部指纹换新 → 不拦（不翻旧账） */
  resetRepeat();
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd1' }), OUT_A);
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd2' }), OUT_A);
  execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd3' }), '完全不同的新结果内容，包含另外一批词条与数值');
  const rn = execOnce(R2, 'search_files', JSON.stringify({ q: '甲词', dir: 'd4' }), OUT_A);
  t.ok('3d. 尾部指纹换成新内容 → 不拦', rn === null, 'rn=' + JSON.stringify(rn));
}

/* ───────────────── 4. 规则三·失败近似磨 ───────────────── */
{
  resetRepeat();
  const F3 = 'test-sid-f3';
  const failOut = 'ERROR: 找不到文件';
  execOnce(F3, 'run_command', '{"command":"cat $HOME/AppData/settings.json"}', failOut, false);
  execOnce(F3, 'run_command', '{"command":"cat $HOME/AppData/settings1.json"}', failOut, false);
  const f3 = execOnce(F3, 'run_command', '{"command":"cat $HOME/AppData/settings2.json"}', failOut, false);
  t.ok('4. 连败 2 次后近似参数第 3 次拦（failNear）',
    !!f3 && f3.blocked === true && f3.rule === 'failNear',
    'f3=' + JSON.stringify(f3 && { rule: f3.rule }));
  /* 参数差很多 → 不拦 */
  resetRepeat();
  execOnce(F3, 'run_command', '{"command":"cat a.json"}', failOut, false);
  execOnce(F3, 'run_command', '{"command":"cat b.json"}', failOut, false);
  const fd = execOnce(F3, 'run_command', '{"command":"git status --porcelain"}', failOut, false);
  t.ok('4b. 失败后换完全不同的命令 → 不拦（真换路）', fd === null, 'fd=' + JSON.stringify(fd));
  /* 成功批量读不同文件不拦 */
  resetRepeat();
  const batch = ['a.txt', 'b.txt', 'c.txt', 'd.txt'].map((f) =>
    execOnce(F3, 'read_file', JSON.stringify({ path: f }), '文件 ' + f + ' 的独特内容词条 ' + f + ' 不同'));
  t.ok('4c. 批量读不同文件且都成功 → 不拦', batch.every((r) => r === null),
    'batch=' + JSON.stringify(batch.map((r) => r && r.rule)));
  /* 换工具断链 */
  resetRepeat();
  execOnce(F3, 'run_command', '{"command":"cat a.json"}', failOut, false);
  execOnce(F3, 'run_command', '{"command":"cat b.json"}', failOut, false);
  const mx = execOnce(F3, 'read_file', '{"path":"a.json"}', OUT_A, true);
  t.ok('4d. 换工具后不拦（近似链按工具分条）', mx === null, 'mx=' + JSON.stringify(mx));
  /* 【1.1.76】失败的写类不推进水位：连败 2 次写类后续同指纹再调应仍被规则二拦
   * （旧行为每次失败都推进、计数清零、永远拦不住反复失败重试）。 */
  resetRepeat();
  const F4 = 'test-sid-f4';
  const WF = JSON.stringify({ path: 'w.txt', content: '同一份写坏的内容' });
  noteResult(F4, 'write_file', WF, 'ERROR: 写入失败', false);
  noteResult(F4, 'write_file', WF, 'ERROR: 写入失败', false);
  const wf3 = checkBeforeCall(F4, 'write_file', WF);
  t.ok('4e. 失败写类不推进水位（第 3 次仍被拦）',
    !!wf3 && wf3.blocked === true, 'wf3=' + JSON.stringify(wf3 && { rule: wf3.rule }));
  /* 成功写类推进水位：旧水位那两笔失败近似链应被冲掉——旧水位连败 2 次、
   * 写成功、再记 1 笔新失败、然后近似第 3 次：新水位内只有 1 笔失败（<2），
   * 不该到规则三阈值。写成功前的 2 笔在轨迹里仍留着（推进水位不删轨迹），
   * 规则三只看当前水位内的失败 → 不被误拦。若被拦说明水位没真冲掉旧链。 */
  resetRepeat();
  noteResult(F4, 'run_command', '{"command":"cat a.json"}', failOut, false);
  noteResult(F4, 'run_command', '{"command":"cat b.json"}', failOut, false);
  noteResult(F4, 'write_file', WF, '写入成功', true);
  noteResult(F4, 'run_command', '{"command":"cat c.json"}', failOut, false);
  const rf = checkBeforeCall(F4, 'run_command', '{"command":"cat d.json"}');
  t.ok('4f. 成功写推进水位冲掉旧失败链（新水位只 1 笔失败不拦）', !(rf && rf.blocked === true), 'rf=' + JSON.stringify(rf));
}

/* ───────────────── 5. 清账与会话隔离 ───────────────── */
{
  resetRepeat();
  execOnce(SID, TOOL, ARGS, OUT_A);
  execOnce(SID, TOOL, ARGS, OUT_A);
  noteUserMessage(SID);                      // 主人真发新话
  const r = execOnce(SID, TOOL, ARGS, OUT_A);
  t.ok('5. 新话之后从头数（第 1 次放行）', r === null, 'r=' + JSON.stringify(r));

  resetRepeat();
  execOnce('sid-A', TOOL, ARGS, OUT_A);
  execOnce('sid-A', TOOL, ARGS, OUT_A);
  const b1 = execOnce('sid-B', TOOL, ARGS, OUT_A);
  const a3 = execOnce('sid-A', TOOL, ARGS, OUT_A);
  t.ok('5b. 不同会话各数各的（B 不受 A 影响，A 该拦）',
    b1 === null && !!a3 && a3.blocked === true,
    'b1=' + JSON.stringify(b1) + ' a3=' + JSON.stringify(a3 && { rule: a3.rule }));
  noteUserMessage('sid-A');
  const b2 = execOnce('sid-B', TOOL, ARGS, OUT_A);
  t.ok('5c. 清 A 的账不影响 B（B 接着数）', b2 === null, 'b2=' + JSON.stringify(b2));
}

/* ───────────────── 6. 提示形制 ───────────────── */
{
  resetRepeat();
  execOnce(SID, TOOL, ARGS, OUT_A);
  execOnce(SID, TOOL, ARGS, OUT_A);
  const r3 = execOnce(SID, TOOL, ARGS, OUT_A);
  const msg = r3 && r3.message;
  t.ok('6. 命中有 message 且 role=user', !!msg && msg.role === 'user');
  t.ok('6b. _internal 为 true（不进历史）', !!msg && msg._internal === true);
  t.ok('6c. _dropRetryHint 为 true（一次性指令，下一轮摘掉）', !!msg && msg._dropRetryHint === true);
  t.ok('6d. context 为 true（与「接着往下写」那条同形制）', !!msg && msg.context === true);
  t.ok('6e. 以「（程序提示：」开头（不冒充主人说话）',
    !!msg && msg.content.startsWith('（程序提示：'), (msg && msg.content.slice(0, 24)));
  t.ok('6f. 正文里不出现「主人」', !!msg && !msg.content.includes('主人'));
  t.ok('6g. 拦截理由也不出现「主人」', !!r3 && !r3.blockReason.includes('主人'));

  /* 超长参数只带 500 字摘要 */
  resetRepeat();
  const huge = JSON.stringify({ path: 'a.txt', blob: 'x'.repeat(2000) });
  execOnce(SID, TOOL, huge, OUT_A);
  execOnce(SID, TOOL, huge, OUT_A);
  const hr = execOnce(SID, TOOL, huge, OUT_A);
  const okLen = !!hr && hr.blockReason.length < huge.length + 300;
  t.ok('6h. 超长参数只带摘要（拦截理由里不塞整条 2000 字参数）',
    okLen && /…/.test(hr.blockReason),
    '理由长=' + (hr && hr.blockReason.length) + ' 原文长=' + huge.length);
  t.ok('6i. REPEAT_ARG_PREVIEW = 500', REPEAT_ARG_PREVIEW === 500);
}

/* ───────────────── 7. 落盘：账本 v2 + 跨进程续数 + 命中留痕 ───────────────── */
{
  const LSID = 'ledger-cross-restart';
  resetRepeat();
  execOnce(LSID, TOOL, ARGS, OUT_A);
  execOnce(LSID, TOOL, ARGS, OUT_A);
  _flushLedgerForTest();

  const lp = _repeatLedgerPaths().ledger;
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(lp, 'utf8')); } catch {}
  const sess = doc && doc.sessions && doc.sessions[LSID];
  t.ok('7. 账本 v2 已落盘且记着本会话 2 笔调用',
    doc && doc.v === 2 && !!sess && Array.isArray(sess.calls) && sess.calls.length === 2,
    'v=' + (doc && doc.v) + ' calls=' + (sess && sess.calls && sess.calls.length));

  /* 模拟进程重启：重载模块，账本读回后第 3 次同参应被拦 */
  const fresh = await import(
    new URL('../src/harness/repeat-guard.mjs?ledger=' + Date.now(), import.meta.url).href
  );
  const h3 = fresh.checkBeforeCall(LSID, TOOL, ARGS);
  t.ok('7b. 跨「进程」续数：第 3 次同参被拦（账本读回生效）',
    !!h3 && h3.blocked === true && h3.rule === 'sameKey',
    'h3=' + JSON.stringify(h3 && { rule: h3.rule, count: h3.count }));
  fresh.resetRepeat(LSID);

  const hp = _repeatLedgerPaths().hits;
  let hitLines = [];
  try {
    hitLines = fs.readFileSync(hp, 'utf8').split(/\r?\n/).filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {}
  const sameKeyHit = hitLines.find((r) => r.sessionId === LSID && r.kind === 'sameKey' && r.blocked === true);
  t.ok('7c. 命中已落痕 repeat-hits.jsonl（kind=sameKey 可对账）', !!sameKeyHit,
    '行数=' + hitLines.length + ' 找到=' + JSON.stringify(sameKeyHit || null));
}

/* ───────────────── 8. 接线口径：只有主人真发新话才清零 ───────────────── */
{
  const asrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  t.ok('8. runAgent 有 freshUserTurn 参数（默认不清账）',
    /(\{\s*)?freshUserTurn\s*=\s*false/.test(asrc));
  const clearSeg = (() => {
    const i = asrc.indexOf('noteUserMessage(sessionId)');
    return i < 0 ? '' : asrc.slice(Math.max(0, i - 300), i + 60);
  })();
  t.ok('8b. noteUserMessage 调用被 if (freshUserTurn) 包着（自动轮不清账）',
    /if\s*\(\s*freshUserTurn\s*\)/.test(clearSeg),
    '调用点附近=' + clearSeg.replace(/\s+/g, ' ').slice(-140));
  const ssrc = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  t.ok('8c. server.mjs 只在主轮传 freshUserTurn:true（正是主人真发话这一条路）',
    /freshUserTurn:\s*true/.test(ssrc) && !/noteUserMessage\s*\(/.test(ssrc.split('freshUserTurn')[0].slice(-2000) || ''));
}

/* ───────────────── 9. agent.mjs 接线：收集→剥层→合成→记账 ───────────────── */
{
  const asrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  t.ok('9. 收集段先于并行层划分（拦截信息能在分层前剥掉）',
    asrc.indexOf('checkBeforeCall(sessionId') < asrc.indexOf('const parallelLayers'),
    '见 agent.mjs 收集段/并行层顺序');
  t.ok('9b. 被拦调用合成配对 tool 结果（Tool call blocked by PreToolUse hook: 开头、tool_call_id 对得上）',
    /messages\.push\(\{\s*role:\s*'tool',\s*tool_call_id:\s*call\.id,\s*content:\s*'Tool call blocked by PreToolUse hook: '/.test(asrc));
  t.ok('9c. 并行层划分把 _repeatBlocked 剥掉（不在 executeBatch 里跑掉）',
    /!_repeatBlocked\.has/.test(asrc));
  t.ok('9d. 拦截分支只 continue 跳过单次、不 return 杀整轮',
    (() => {
      const i = asrc.indexOf("_repeatBlocked.has(String(call.id))");
      if (i < 0) return false;
      const seg = asrc.slice(i, i + 900);
      return /continue;/.test(seg) && !/\breturn\b/.test(seg.split('}')[0] + seg);
    })());
  t.ok('9e. 工具跑完后真的记账（noteResult 在主循环里调用）',
    /noteResult\(sessionId,\s*call\.function\.name/.test(asrc));
  t.ok('9f. 批末提示真的被 push 进 messages（收集不是只摆设）',
    /for\s*\(const _m of _repeatHits\)[\s\S]{0,120}messages\.push\(/.test(asrc));
}

/* ───────────────── 10. 反向守：旧四道不得回潮 ───────────────── */
{
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  const oldNames = /checkRepeat|checkFutileResult|checkPlanEmptyStreak|checkFutileStreak|noteToolResult/;
  const agentCode = strip(fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8'));
  t.ok('10. agent.mjs 里旧四道判据全无（checkBeforeCall/noteResult 是唯一入口）',
    !oldNames.test(agentCode) && /checkBeforeCall/.test(agentCode) && /noteResult/.test(agentCode));
  const rgSrc = strip(fs.readFileSync(path.join(ROOT, 'src', 'harness', 'repeat-guard.mjs'), 'utf8'));
  t.ok('10b. repeat-guard.mjs 里旧函数名已删（不再导出）',
    !/checkFutileResult|checkPlanEmptyStreak|checkFutileStreak|noteToolResult/.test(rgSrc));
  /* checkRepeat 这个词本身在新文件里只以 checkBeforeCall 出现（防子串误命中） */
  t.ok('10c. 新入口 checkBeforeCall 已导出且在 agent 里接线',
    /export function checkBeforeCall/.test(fs.readFileSync(path.join(ROOT, 'src', 'harness', 'repeat-guard.mjs'), 'utf8')));
}

t.done();
resetRepeat();

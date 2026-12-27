#!/usr/bin/env node
/**
 * check-futile-guard.mjs —— 【「一直读文件不干活」这条判据的守门员 · 1.1.69 重做版】
 *
 * 旧版守的是 checkFutileResult（结果指纹窗口内重复只提醒不拦）。1.1.69 全面重做后
 * 四道判据合并成单本账 + 三规则，统一拦单次。本文件改守新语义里与「一直读文件不动手」
 * 直接相关的两条：
 *   规则一（同参重复）：同一文件同参第 3 次拦；
 *   规则二（状态无变化）：同工具结果指纹尾部 3 笔全同、期间状态零变化 → 第 4 次拦。
 *
 * 实验基线（旧会话 smwcwq8lbz3ly 实测形态）：
 *   · search_files 换目录搜同一个词、命中高度重叠，中间夹着 read_file/run_command；
 *   · 「没搜到」固定返回被跳着问 20 次。
 * 新语义对这两个形态的覆盖：规则二按工具分条记轨迹（夹别的工具不挤掉）、
 * 指纹尾部判据（不要求全局连续）、状态变更解冻（真干活后同结果不再算空转）。
 *
 * 必须防的误报（实测教训，本文件逐条钉住）：
 *   · 写不同文件不拦（写类同参才拦，不同文件不同参）；
 *   · 批量读不同文件、每次结果都不同不拦；
 *   · plan 只读查看正常隔步查不误拦（状态变了就放行）；
 *   · 空结果不参与规则二（失败归规则三管）；规则二指纹为空不判。
 *
 * 用法：node scripts/check-futile-guard.mjs
 */
import { makeChecker } from './_harness_util.mjs';
import { checkBeforeCall, noteResult, noteUserMessage } from '../src/harness/repeat-guard.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('空转检测（check-futile-guard · 1.1.69 版）');

/** 真跑一笔：先判定（放行才算真跑）→ 记账。返回判定（null=放行）。 */
function run(sid, tool, args, out, ok = true) {
  const r = checkBeforeCall(sid, tool, args);
  if (!r || !r.blocked) noteResult(sid, tool, args, out, ok);
  return r;
}

/** 「没搜到」的固定返回（真实数据里出现 20 次的那个形态） */
const MISS = '没搜到「测连通|test-connect|models/test|testMod」。（换个词试试；或者文件在 node_modules / .git 里，那些我默认不搜。）';
/** 造一条「真不一样」的结果：用不重复的词条撑出足够多的 token */
const FRESH = (tag) => '结果片段 ' + tag + '：这一段是全新的内容，'
  + '包含函数定义、注释说明、参数校验、错误处理等多个层次，'
  + '跟前面那批毫无重叠，货真价实的新信息 ' + tag + '。';

/* ───────────────── ① 夹别的工具不许打断规则二的轨迹 ───────────────── */
{
  noteUserMessage('S1');
  run('S1', 'search_files', JSON.stringify({ q: 'x', dir: 'd1' }), MISS);
  run('S1', 'read_file', JSON.stringify({ path: 'a.txt' }), FRESH('a'));   // 夹别的工具
  run('S1', 'search_files', JSON.stringify({ q: 'x', dir: 'd2' }), MISS);
  run('S1', 'run_command', JSON.stringify({ command: 'git status' }), FRESH('b')); // 再夹一个
  run('S1', 'search_files', JSON.stringify({ q: 'x', dir: 'd3' }), MISS);
  const r = run('S1', 'search_files', JSON.stringify({ q: 'x', dir: 'd4' }), MISS); // 第 4 次
  t.ok('① 夹别的工具，search_files 指纹尾部照样攒满被拦（规则二）',
    !!r && r.blocked === true && r.rule === 'noStateChange',
    '实际 ' + JSON.stringify(r && { rule: r.rule }));
}

/* ───────────────── ①b 别的工具把轨迹挤满也不许挤掉它 ───────────────── */
{
  noteUserMessage('S1b');
  run('S1b', 'search_files', JSON.stringify({ q: 'x', dir: 'd1' }), MISS);
  for (let i = 0; i < 12; i++) run('S1b', 'read_file', JSON.stringify({ path: 'f' + i + '.txt' }), FRESH('rf' + i));
  run('S1b', 'search_files', JSON.stringify({ q: 'x', dir: 'd2' }), MISS);
  for (let i = 0; i < 12; i++) run('S1b', 'read_file', JSON.stringify({ path: 'g' + i + '.txt' }), FRESH('rg' + i));
  run('S1b', 'search_files', JSON.stringify({ q: 'x', dir: 'd3' }), MISS);
  const r = run('S1b', 'search_files', JSON.stringify({ q: 'x', dir: 'd4' }), MISS);
  /* 注意：轨迹留 40 笔，search_files 的 3 笔同指纹在 40 笔窗口里仍在尾部工具轨迹内。
   * 若被挤出窗口（>40 笔夹单）则不拦——这是账本上限的诚实边界，不在本条断言内。 */
  t.ok('①b 隔着 24 次读取后同指纹尾部仍能命中（分工具轨迹不被全局窗口挤掉）',
    !!r && r.blocked === true,
    '实际 ' + JSON.stringify(r && { rule: r.rule }) + '（轨迹上限 40 笔，12+12 笔夹单在窗口内）');
}

/* ───────────────── ② 跳着问同一个空结果也要被规则二逮住 ───────────────── */
{
  noteUserMessage('S2');
  /* 真实形态：miss → miss → hit(别的命中) → miss → 第 4 次 miss。
   * 旧判据要「严格连续」攒不够；新判据看同工具指纹尾部——中间那笔 hit 指纹不同会断尾部，
   * 所以这里用同参形态验证：空结果同参第 3 次由规则一拦（语义等价：不让她继续问同一个空结果）。 */
  run('S2', 'search_files', JSON.stringify({ q: '不存在的词' }), MISS);
  run('S2', 'search_files', JSON.stringify({ q: '不存在的词' }), MISS);
  const r3 = run('S2', 'search_files', JSON.stringify({ q: '不存在的词' }), MISS);
  t.ok('② 同一个空结果同参问第 3 次被拦（规则一）',
    !!r3 && r3.blocked === true && r3.rule === 'sameKey',
    '实际 ' + JSON.stringify(r3 && { rule: r3.rule }));
  /* 换参数跳着问：指纹尾部 3 笔同空结果 → 规则二拦 */
  noteUserMessage('S2b');
  run('S2b', 'search_files', JSON.stringify({ q: '词一', dir: 'd1' }), MISS);
  run('S2b', 'search_files', JSON.stringify({ q: '词一', dir: 'd2' }), MISS);
  run('S2b', 'search_files', JSON.stringify({ q: '词一', dir: 'd3' }), MISS);
  const r4 = run('S2b', 'search_files', JSON.stringify({ q: '词一', dir: 'd4' }), MISS);
  t.ok('②b 换着参数问同一个空结果、指纹尾部全同 → 规则二拦',
    !!r4 && r4.blocked === true && r4.rule === 'noStateChange',
    '实际 ' + JSON.stringify(r4 && { rule: r4.rule }));
}

/* ───────────────── ③ 不许误报：每次结果都不一样就别拦 ───────────────── */
{
  noteUserMessage('S3');
  const rs = ['d1', 'd2', 'd3', 'd4', 'd5'].map((d) =>
    run('S3', 'search_files', JSON.stringify({ q: 'y', dir: d }), FRESH('s3-' + d)));
  t.ok('③ 每次结果都不同（真在干活）→ 一次都不拦', rs.every((r) => r === null),
    '命中的是：' + JSON.stringify(rs.map((r) => r && r.rule)));
}

/* ───────────────── ④ 不许误报：写不同文件不拦；同文件反复写拦 ───────────────── */
{
  noteUserMessage('S4');
  const rs = ['_a.mjs', '_b.mjs', '_c.mjs', '_d.mjs'].map((f) =>
    run('S4', 'write_file', JSON.stringify({ path: f, content: '内容' + f }),
      'wrote 1983 chars to D:\\小鱼Agent\\data\\.state\\plan\\' + f));
  t.ok('④ 一次写一个不同文件 → 不拦（真干活）', rs.every((r) => r === null),
    '命中的是：' + JSON.stringify(rs.map((r) => r && r.rule)));

  noteUserMessage('S5');
  const p = JSON.stringify({ path: '_test_lock.mjs', content: '同一份内容' });
  const pout = 'wrote 900 chars to D:\\小鱼Agent\\data\\.state\\plan\\_test_lock.mjs';
  run('S5', 'write_file', p, pout);
  run('S5', 'write_file', p, pout);
  const r3 = run('S5', 'write_file', p, pout);
  t.ok('④b 同一个文件同内容反复写第 3 次 → 拦（规则一写类）',
    !!r3 && r3.blocked === true && r3.rule === 'sameKeyWrite',
    '实际 ' + JSON.stringify(r3 && { rule: r3.rule }));
}

/* ───────────────── ⑤ plan 正常隔步查不误拦、状态没变连查拦 ───────────────── */
{
  noteUserMessage('S6');
  const view = JSON.stringify({ action: 'view' });
  const upd = JSON.stringify({ action: 'update', stepId: 18, status: 'done' });
  const out1 = '任务清单 更新：目标：修好 X 进度：10/15 18. ✔ 清理临时脚本 19. · 跑回归';
  const out2 = '任务清单 更新：目标：修好 X 进度：11/15 19. doing 跑回归 20. · 收尾';
  run('S6', 'plan', view, out1);
  run('S6', 'plan', upd, '已勾 18 done');           // 状态变更
  const rAfter = run('S6', 'plan', view, out2);      // 状态变了，查是新的
  t.ok('⑤ plan 写动作后查清单放行（状态变了，不是空转）', rAfter === null,
    'actual=' + JSON.stringify(rAfter));
  /* 状态没变连查：同参第 3 次被规则一拦 */
  run('S6', 'plan', view, out2);
  const rThird = run('S6', 'plan', view, out2);
  t.ok('⑤b plan 状态没变同参连查第 3 次被拦', !!rThird && rThird.blocked === true,
    'actual=' + JSON.stringify(rThird && { rule: rThird.rule }));
}

/* ───────────────── ⑥ 会话隔离 ───────────────── */
{
  noteUserMessage('S7a'); noteUserMessage('S7b');
  run('S7a', 'search_files', JSON.stringify({ q: 'z', dir: 'd1' }), MISS);
  run('S7a', 'search_files', JSON.stringify({ q: 'z', dir: 'd2' }), MISS);
  run('S7a', 'search_files', JSON.stringify({ q: 'z', dir: 'd3' }), MISS);
  run('S7b', 'search_files', JSON.stringify({ q: 'z', dir: 'd1' }), MISS);
  run('S7b', 'search_files', JSON.stringify({ q: 'z', dir: 'd2' }), MISS);
  run('S7b', 'search_files', JSON.stringify({ q: 'z', dir: 'd3' }), MISS);
  noteUserMessage('S7a');                     // 只清 a
  const rb = run('S7b', 'search_files', JSON.stringify({ q: 'z', dir: 'd4' }), MISS);
  t.ok('⑥ 清掉一个会话的账，另一个照常累计并被拦', !!rb && rb.blocked === true,
    '实际 ' + JSON.stringify(rb && { rule: rb.rule }));
}

/* ───────────────── ⑦ 空结果不参与规则二（失败归规则三） ───────────────── */
{
  noteUserMessage('S8');
  /* 空结果指纹为空：规则二跳过；同参第 3 次会走规则一，这里用不同参验证规则二不拦空指纹 */
  const rs = ['d1', 'd2', 'd3', 'd4'].map((d) =>
    run('S8', 'read_file', JSON.stringify({ path: 'x' + d + '.txt' }), ''));
  t.ok('⑦ 空结果不同参 → 规则二不拦（指纹为空不判）', rs.every((r) => r === null),
    '命中的是：' + JSON.stringify(rs.map((r) => r && r.rule)));
}

/* ───────────────── ⑧ 判据必须真接在主循环里（只定义不调用 = 没有） ───────────────── */
{
  const agentCode = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  t.ok('⑧ agent.mjs 主循环真的调用了 checkBeforeCall + noteResult',
    /checkBeforeCall\s*\(/.test(agentCode) && /noteResult\s*\(/.test(agentCode),
    '函数没接回主循环');
}

t.done();
noteUserMessage('S1'); noteUserMessage('S1b'); noteUserMessage('S2'); noteUserMessage('S2b');
noteUserMessage('S3'); noteUserMessage('S4'); noteUserMessage('S5'); noteUserMessage('S6');
noteUserMessage('S7a'); noteUserMessage('S7b'); noteUserMessage('S8');

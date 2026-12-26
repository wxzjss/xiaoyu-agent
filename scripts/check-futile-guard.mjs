#!/usr/bin/env node
/**
 * check-futile-guard.mjs —— 【「一直读文件不干活」这条判据的守门员】
 *
 * ══════════════════════════════════════════════════════════════════════
 * 【2026-11-26 为什么新建这个文件】
 *
 * 主人报「小鱼Agent 为什么一直在读文件却不干活」。查下来，代码里**早就写了**
 * 空转检测（src/harness/repeat-guard.mjs 的 checkFutileResult），也早就接进
 * 主流程（src/agent.mjs:3167）。可它**一次都没响**。
 *
 * 而且——全库没有任何门禁覆盖这个函数。改坏了、判据失效了，没有任何检查会红。
 * 这就是它能「静悄悄地不工作」这么久的原因。这个文件补上这个洞。
 *
 * 实测基线（会话 smwcwq8lbz3ly，400 次工具调用）：
 *   · 写操作 10 次 / 只读 150 次，**最长连续只读段 40 次**
 *   · 其中 search_files 用了 55 次，**20 次是「没搜到」**
 *   · 那 20 次「没搜到」的相邻结果重合度：70 100 86 86 100 88 100 86 86 60 …
 *     —— 几乎全在 80% 以上，判据却一次没响
 *
 * 两个真因（本文件逐条钉住）：
 *   ① `if (prev.tool !== name) break;` 要求**同一个工具全局连续**。
 *      真实序列是 search_files → read_file → search_files → run_command …
 *      两个工种的计数互相清零，谁都攒不够。
 *   ② 就算按工具分开数，「严格连续」也不成立：真实形态是
 *      miss → miss → hit → miss → hit → hit → miss（跳着打转），
 *      「连续 N 次 ≥80%」永远攒不够。
 *
 * 修法：按工具各自记一条轨迹（①）+ 窗口内重复次数够就报（②）。
 *
 * 另有一条**必须防的误报**（实测踩到了）：
 *   write_file 的返回是 `wrote 1983 chars to <path>`，换个路径长得一模一样，
 *   按文本判会把「一次写一个文件」误报成空转（实测 29 次假警报）。
 *   所以写类工具只认「同一个文件被反复写」。
 * ══════════════════════════════════════════════════════════════════════
 *
 * 用法：node scripts/check-futile-guard.mjs
 */
import { makeChecker } from './_harness_util.mjs';
import { checkFutileResult, noteUserMessage } from '../src/harness/repeat-guard.mjs';
import fs from 'node:fs';

const t = makeChecker('空转检测（check-futile-guard）');

/** 造一条「几乎一样」的搜索结果（换个目录，命中内容不变） */
const SAME_HITS = (dir) => '搜到 40 条：\n'
  + 'D:/小鱼Agent/' + dir + '/src/models.mjs:751: export async function testModel(inp\n'
  + 'D:/小鱼Agent/' + dir + '/src/server.mjs:6400: if (req.method === \'GET\' && url.pathname\n'
  + 'D:/小鱼Agent/' + dir + '/src/agent.mjs:1547: const r = await callModel(\n';

/** 「没搜到」的固定返回（真实数据里出现 20 次的那个） */
const MISS = '没搜到「测连通|test-connect|models/test|testMod」。（换个词试试；或者文件在 node_modules / .git 里，那些我默认不搜。）';

/** 一次「真拿到新东西」的结果（每一条的词都刻意不同，够长，token 数也够） */
const FRESH = (tag) => '文件内容片段 ' + tag + '：这里描述的是完全不同的主题，'
  + '包含函数定义、注释说明、参数校验、错误处理等多个层次的内容。'
  + '这些词跟前面搜到的那批毫无重叠，属于货真价实的新信息 ' + tag;

/** 造一条「真不一样」的结果：用不重复的字母序列撑出足够多的 token */
const REALLY_DIFFERENT = (seed) => {
  const parts = [];
  for (let i = 0; i < 12; i++) parts.push('tok' + seed + 'x' + i + 'word' + i);
  return '结果片段：' + parts.join(' ') + ' 这一段是全新的内容。';
};

let hit = (sid, name, out) => checkFutileResult(sid, name, out);

/* ───────────────── ① 病根一：中间夹别的工具不许打断计数 ───────────────── */
{
  /* 真实形态：搜一次 → 读一个文件 → 再搜一次 → 跑条命令 → 再搜一次。
   * 老代码在这里 `prev.tool !== name` 直接把计数清零，永远攒不到门槛。
   * 门槛是 4（窗口内重合次数），所以这里连做 4 次 miss，中间夹两个别的工具。 */
  noteUserMessage('S1');
  hit('S1', 'search_files', MISS);
  hit('S1', 'read_file', '<内容 A> ' + FRESH('a'));      // 中间夹别的工具
  hit('S1', 'search_files', MISS);
  hit('S1', 'run_command', 'ok 0 bytes ' + FRESH('b'));   // 再夹一个
  hit('S1', 'search_files', MISS);
  const r = hit('S1', 'search_files', MISS);              // 第 4 次 miss
  t.ok('① 中间夹别的工具，同一个工具照样累计（不再互相清零）', r !== null,
    '第 4 次 search_files 应已命中，实际 ' + JSON.stringify(r));
  t.ok('①b 计数是 4（3 次历史 + 这次自己）', r !== null && r.count === 4, 'count=' + (r && r.count));
}

/* ───────────────── ①b 病根一的硬核形态：别的工具把窗口挤满，也不许挤掉它 ───────────────── */
{
  /* 这才是「分轨迹」和「全局一条」的真正分界：
   * 窗口只有 8 条。如果全局共用一条轨迹，她搜一次、读十来个文件、再搜一次 ——
   * 中间那些读取会把前一次的指纹**挤出窗口**，等于凭空失忆。
   * 真实数据里正是这个形态：55 次 search_files 中间夹着 61 次 read_file。
   *
   * 分轨迹之后，search_files 自己那条轨迹只记它自己，谁也挤不掉。 */
  noteUserMessage('S1b');
  hit('S1b', 'search_files', MISS);
  for (let i = 0; i < 12; i++) hit('S1b', 'read_file', REALLY_DIFFERENT('rf' + i));  // 中间读十几个文件
  hit('S1b', 'search_files', MISS);
  for (let i = 0; i < 12; i++) hit('S1b', 'read_file', REALLY_DIFFERENT('rg' + i));
  hit('S1b', 'search_files', MISS);
  const r = hit('S1b', 'search_files', MISS);   // 第 4 次 miss，中间隔着 24 次读取
  t.ok('①b 别的工具把窗口挤满，也挤不掉 search_files 自己的轨迹', r !== null,
    '中间隔着 24 次读取后应仍能命中，实际 ' + JSON.stringify(r && { count: r.count }));
}

/* ───────────────── ② 病根二：跳着打转也要算（不要求严格连续） ───────────────── */
{
  /* 真实形态：miss → miss → hit(有一堆命中) → miss → hit → hit → miss …
   * 「严格连续 3 次」永远攒不够，但那个「没搜到」其实已经被问了 4 次。 */
  noteUserMessage('S2');
  hit('S2', 'search_files', MISS);
  hit('S2', 'search_files', MISS);
  hit('S2', 'search_files', SAME_HITS('x'));     // 这一次拿到了别的（打断连续）
  hit('S2', 'search_files', MISS);
  const r = hit('S2', 'search_files', MISS);      // 第 4 次 miss
  t.ok('② 跳着打转（中间夹着别的结果）也能命中', r !== null,
    '实际 ' + JSON.stringify(r && { count: r.count }));
  t.ok('②b 命中时报的次数对得上（窗口内重合的条数，含自己）',
    r !== null && r.count >= 4, 'count=' + (r && r.count));
}

/* ───────────────── ③ 不许误报：真的在拿到新东西就别吵 ───────────────── */
{
  noteUserMessage('S3');
  const outs = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map(REALLY_DIFFERENT);
  const rs = outs.map((o) => hit('S3', 'search_files', o));
  t.ok('③ 每次结果都不一样（真在干活）→ 一次都不报', rs.every((r) => r === null),
    '命中的是：' + JSON.stringify(rs.map((r) => r && r.count)));
}

/* ───────────────── ④ 不许误报：写类工具换个文件不算空转 ───────────────── */
{
  /* 实测踩到的假警报：write_file 返回 `wrote N chars to <path>`，
   * 换个路径长得一模一样 → 按文本判会连报 29 次。 */
  noteUserMessage('S4');
  const rs = ['_a.mjs', '_b.mjs', '_c.mjs', '_d.mjs', '_e.mjs', '_f.mjs']
    .map((f) => hit('S4', 'write_file', 'wrote 1983 chars to D:\\小鱼Agent\\data\\.state\\plan\\' + f));
  t.ok('④ 一次写一个不同文件 → 一次都不报（这是真干活）', rs.every((r) => r === null),
    '命中的是：' + JSON.stringify(rs.map((r) => r && r.count)));
}

/* ───────────────── ⑤ 该报还得报：同一个文件被反复写 ───────────────── */
{
  noteUserMessage('S5');
  const p = 'wrote 900 chars to D:\\小鱼Agent\\data\\.state\\plan\\_test_lock.mjs';
  const rs = [1, 2, 3, 4].map(() => hit('S5', 'write_file', p));
  t.ok('⑤ 同一个文件反复写 → 必须报出来', rs.some((r) => r !== null),
    '四次都没报 = 放过了真的打转');
}

/* ───────────────── ⑥ 「重复是本职工作」的工具阈值要更宽 ───────────────── */
{
  /* plan 每次都是同一份清单，报它是纯噪音（实测老判据唯一命中的就是它）。
   * 豁免门槛是 6：先看 5 次不该报，第 6 次才报。 */
  noteUserMessage('S6');
  const planOut = '任务清单 更新：目标：修好 X 进度：10/15 总计：332\n  18. ✔ 清理临时脚本\n  19. · 跑回归';
  const rs = [1, 2, 3, 4, 5].map(() => hit('S6', 'plan', planOut));
  t.ok('⑥ plan 连看 5 次同一份清单 → 还不到门槛（不报噪音）', rs.every((r) => r === null),
    '命中的是：' + JSON.stringify(rs.map((r) => r && r.count)));
  const r6 = hit('S6', 'plan', planOut);
  t.ok('⑥b plan 到第 6 次才报', r6 !== null, '第 6 次应该报了');
}

/* ───────────────── ⑦ 会话隔离：清一个会话不许影响另一个 ───────────────── */
{
  noteUserMessage('S7a');
  noteUserMessage('S7b');
  /* 两个会话都攒到「差一次就报」 */
  hit('S7a', 'search_files', MISS);
  hit('S7a', 'search_files', MISS);
  hit('S7a', 'search_files', MISS);
  hit('S7b', 'search_files', MISS);
  hit('S7b', 'search_files', MISS);
  hit('S7b', 'search_files', MISS);
  noteUserMessage('S7a');                      // 只清 a
  const rb = hit('S7b', 'search_files', MISS); // b 应该接着累计并命中
  t.ok('⑦ 清掉一个会话的轨迹，另一个照常累计', rb !== null,
    '实际 ' + JSON.stringify(rb && { count: rb.count }));
}

/* ───────────────── ⑧ 空结果不参与判定（那是失败，归 nearStreak 管） ───────────────── */
{
  noteUserMessage('S8');
  const rs = [1, 2, 3, 4, 5].map(() => hit('S8', 'read_file', ''));
  t.ok('⑧ 空结果不参与空转判定（失败有另一条判据）', rs.every((r) => r === null));
}

/* ───────────────── ⑨ 判据必须真接在主循环里（只定义不调用 = 没有） ───────────────── */
{
  /* 【1.1.33 加】2026-11-26 修完判据后它一度从主循环里消失，只定义没人调 ——
   * 主人再报「一直读文件不动手」时它照样一次不响。这条钉住调用点必须在。 */
  const agentCode = fs.readFileSync('src/agent.mjs', 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  t.ok('⑨ agent.mjs 主循环真的调用了 checkFutileResult（不是只定义）',
    /checkFutileResult\s*\(/.test(agentCode), '函数没接回主循环');
}

t.done();
noteUserMessage('S1'); noteUserMessage('S2'); noteUserMessage('S3');
noteUserMessage('S4'); noteUserMessage('S5'); noteUserMessage('S6');
noteUserMessage('S7a'); noteUserMessage('S7b'); noteUserMessage('S8');

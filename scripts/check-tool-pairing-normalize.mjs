#!/usr/bin/env node
/**
 * 门禁：出门前必须把 tool 配对理顺（孤儿丢掉、悬空补齐）。
 *
 * 【为什么必须有这条 —— 2026-11-27 第五轮严检】
 *
 * 扫描主人 66 个真实会话，发现 **41 条孤儿 tool 消息**散落在 4 个会话里
 * （最大的一个 383 条里有 41 条连续孤儿）。它们是这样来的：
 * 压缩把带 `tool_calls` 的那条 assistant 整块折走了，可它下面那一大串
 * `role:'tool'` 响应留下了。
 *
 * OpenAI 兼容协议要求每条 `role:'tool'` 必须紧跟在声明它的 `tool_calls` 后面，
 * 不满足就整个请求 400 —— 而且这条畸形消息在历史里**每轮都重发**，
 * 于是那个会话从此一句话都发不出去（2026-11-01 主人就报过这个）。
 *
 * `src/llm.mjs` 的 `normalizeToolPairing()` 已经修了这件事，实测对那个
 * 383 条的会话有效（41 条孤儿 → 0）。**但它之前没有任何门禁守着** ——
 * 现有的 check-wire-args-json 只管"参数是不是合法 JSON"，
 * check-msg-time 只是顺手造了配对完整的夹具。
 *
 * 这条门禁专门盯「配对」这一件事，而且主断言走**真实畸形的形状**：
 * 一大段连续孤儿、中间夹着纯文本、再来一组正常配对。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0;
let fail = 0;
const t = {
  ok(cond, msg, detail) {
    if (cond) { pass += 1; console.log('  ✓ ' + msg); }
    else { fail += 1; console.log('  ✗ ' + msg + (detail ? '  ← ' + detail : '')); }
  },
};

const llm = await import(pathToFileURL(join(ROOT, 'src/llm.mjs')).href);
const { normalizeToolPairing } = llm;

/**
 * 审计一条消息序列的配对情况。
 * 【判据必须把 tool_call_id 统一成字符串再比】
 * 我这轮栽过一次：第一版直接拿 `m.tool_call_id` 去 `Set.has()`，
 * 而有些消息里它是 null/undefined，跟 `t.id` 永远不相等 ——
 * 于是把「已经配好对」的序列报成 179 条悬空，假红。
 */
function audit(ms) {
  const pend = new Set();
  let orphan = 0;
  let noId = 0;
  for (const m of ms) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (tc && tc.id != null && String(tc.id) !== '') pend.add(String(tc.id));
      }
    } else if (m.role === 'tool') {
      const id = m.tool_call_id == null ? '' : String(m.tool_call_id);
      if (!id) { noId += 1; orphan += 1; continue; }
      if (!pend.has(id)) orphan += 1;
      else pend.delete(id);
    }
  }
  return { orphan, dangling: pend.size, noId };
}

const call = (id, name = 'read_file', args = '{"path":"a.txt"}') => ({
  id, type: 'function', function: { name, arguments: args },
});

// ---------------------------------------------------------------- 1 核心：真实畸形的形状
console.log('\n【一】核心：整段 assistant(tool_calls) 被折走，只留 tool 响应');
/**
 * 造的就是真实数据的形状（照着 smwvqqcfxur12 那个会话的样子）：
 *   普通对话 → 【压缩点：assistant 的 tool_calls 整块消失】→ 一大串 tool 响应
 * → 普通对话 → 一组正常配对
 */
const ghost = [];
ghost.push({ role: 'user', content: '帮我读几个文件' });
ghost.push({ role: 'assistant', content: '先看看第 21 章。' });
for (let i = 0; i < 12; i += 1) {
  ghost.push({ role: 'tool', tool_call_id: 'chatcmpl-tool-ghost' + i, content: '第 ' + i + ' 个文件的内容' });
}
ghost.push({ role: 'assistant', content: '读完了。' });
ghost.push({ role: 'user', content: '再看看 b.txt' });
ghost.push({ role: 'assistant', content: '', tool_calls: [call('real-1')] });
ghost.push({ role: 'tool', tool_call_id: 'real-1', content: 'b.txt 的内容' });
ghost.push({ role: 'assistant', content: 'b 也读完了。' });

const beforeGhost = audit(ghost);
t.ok(beforeGhost.orphan === 12, '① 前提：造出来的序列确实有 12 条孤儿（不然等于白测）',
  '实际 ' + beforeGhost.orphan);

const fixedGhost = normalizeToolPairing(ghost);
const afterGhost = audit(fixedGhost);

t.ok(afterGhost.orphan === 0, '② ★归一之后一条孤儿都不许剩',
  '还剩 ' + afterGhost.orphan);
t.ok(afterGhost.dangling === 0, '③ ★也不许留下悬空的 tool_calls',
  '剩 ' + afterGhost.dangling);
t.ok(afterGhost.noId === 0, '④ 不许出现没有 tool_call_id 的 tool 消息', String(afterGhost.noId));
t.ok(fixedGhost.length === ghost.length - 12,
  '⑤ 丢掉的正好是那 12 条孤儿，别的消息一条不少',
  ghost.length + ' → ' + fixedGhost.length);
t.ok(fixedGhost.some((m) => m.role === 'tool' && m.tool_call_id === 'real-1'),
  '⑥ 正常配对的那条必须留着（别把好的也一起丢了）');
t.ok(fixedGhost.filter((m) => m.role === 'assistant' && m.content === '读完了。').length === 1,
  '⑦ 普通文本消息一条都不许动');

// ---------------------------------------------------------------- 2 悬空 call 要补齐
console.log('\n【二】有 tool_calls 但没等到响应');
const half = [
  { role: 'user', content: '跑一下' },
  { role: 'assistant', content: '', tool_calls: [call('d-1'), call('d-2')] },
  { role: 'tool', tool_call_id: 'd-1', content: '第一条结果' },
  /* d-2 的响应丢了 */
  { role: 'assistant', content: '好了' },
];
const beforeHalf = audit(half);
t.ok(beforeHalf.dangling === 1, '⑧ 前提：确实有 1 个悬空 call', String(beforeHalf.dangling));
const fixedHalf = normalizeToolPairing(half);
const afterHalf = audit(fixedHalf);
t.ok(afterHalf.dangling === 0, '⑨ ★悬空的 call 必须补一条占位响应', '剩 ' + afterHalf.dangling);
t.ok(fixedHalf.some((m) => m.role === 'tool' && m.tool_call_id === 'd-2'),
  '⑩ 而且补的这条要带正确的 tool_call_id');
t.ok(fixedHalf.length === half.length + 1, '⑪ 补一条，不多补',
  half.length + ' → ' + fixedHalf.length);

// ---------------------------------------------------------------- 3 不许改入参
console.log('\n【三】只动发出去的这一份，入参一个字节都不许变');
const beforeStr = JSON.stringify(ghost);
normalizeToolPairing(ghost);
t.ok(JSON.stringify(ghost) === beforeStr,
  '⑫ ★原数组没被改（改了就会写回磁盘，主人的会话文件被污染）');

// ---------------------------------------------------------------- 4 空壳 assistant
console.log('\n【四】空 shell assistant 要丢掉（上游会 400）');
const shell = [
  { role: 'user', content: '在吗' },
  { role: 'assistant', content: '' },
  { role: 'assistant', content: '在的' },
];
const fixedShell = normalizeToolPairing(shell);
t.ok(!fixedShell.some((m) => m.role === 'assistant' && !String(m.content || '').trim()
  && !(Array.isArray(m.tool_calls) && m.tool_calls.length)),
  '⑬ 既无内容也无工具调用的 assistant 必须丢掉');

// ---------------------------------------------------------------- 5 真实会话回归
console.log('\n【五】真实会话回归（主人自己的会话文件，只读）');
const SDIR = 'C:/Users/35453/AppData/Roaming/小鱼Agent/data/.state/sessions';
if (existsSync(SDIR)) {
  const files = readdirSync(SDIR).filter((f) => f.endsWith('.json'));
  let checked = 0;
  let stillOrphan = 0;
  let stillDangling = 0;
  let rawOrphan = 0;
  for (const f of files) {
    let j;
    try { j = JSON.parse(readFileSync(join(SDIR, f), 'utf8')); } catch { continue; }
    const ms = Array.isArray(j.messages) ? j.messages : [];
    if (!ms.length) continue;
    checked += 1;
    const a = audit(ms);
    rawOrphan += a.orphan;
    const b = audit(normalizeToolPairing(ms));
    stillOrphan += b.orphan;
    stillDangling += b.dangling;
  }
  t.ok(checked > 0, '⑭ 确实读到了真实会话', checked + ' 个');
  console.log('     （原始畸形：孤儿 ' + rawOrphan + ' 条 —— 证明这个问题在真实数据里真的存在）');
  t.ok(stillOrphan === 0, '⑮ ★归一之后真实会话里一条孤儿都不剩', '还剩 ' + stillOrphan);
  t.ok(stillDangling === 0, '⑯ ★也不许剩悬空 call', '还剩 ' + stillDangling);
} else {
  console.log('  （没有真实会话目录，跳过）');
}

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条）\n');
process.exit(fail === 0 ? 0 : 1);

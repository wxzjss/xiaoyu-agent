/** 回归压缩真空档：抵达 HARD 后，缺少自写摘要也要实际折叠。 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = readFileSync(new URL('../src/agent.mjs', import.meta.url), 'utf8');
/* 剥掉块注释/整行注释再匹配结构：1.1.111 在 `if (_canCompressNow...) {` 与 `try {` 之间
 * 插入了「压缩中亮灯」注释块和 compressing 事件，旧正则写死 `{ \s*try {` 直接被注释顶炸，
 * 导致后面 17-81 行行为用例一条都没跑。这里断言活代码语义，不钉空白/注释排版。 */
const agentCode = source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^[ \t]*\/\/.*$/gm, '');
let checks = 0;
const A = {
  equal: (a, b, m) => { checks++; assert.equal(a, b, m); },
  deepEqual: (a, b, m) => { checks++; assert.deepEqual(a, b, m); },
  ok: (c, m) => { checks++; assert.ok(c, m); },
  match: (s, re, m) => { checks++; assert.match(s, re, m); },
  doesNotMatch: (s, re, m) => { checks++; assert.doesNotMatch(s, re, m); },
};
A.match(agentCode, /const _needFold = _gate\.shouldFold && !selfNote && _canCompressNow\(\);/, '兜底由折叠闸门决定（本轮还能压才算）');
A.doesNotMatch(agentCode, /if \(!selfNote && _gate\.ratio >= CRITICAL_RATIO\) \{/, '兜底不能只在紧急线开启');
A.match(agentCode, /if \(_needFold\) \{\s*try \{\s*_rescueNote = buildRescueNote\(messages, \{ planText \}\);/, '达到折叠闸门后应生成兜底摘要');
A.match(agentCode, /if \(_rescueNote && _gate\.ratio >= CRITICAL_RATIO\) \{/, '保留紧急线分支');
A.match(agentCode, /const _noteToUse = selfNote \|\| _rescueNote;/, '自写摘要优先，缺少时使用兜底摘要');
A.match(agentCode, /if \(_canCompressNow\(\) && _noteToUse && _gate\.shouldFold && !_breakerOpen\) \{[\s\S]{0,1500}?compressed = await compressHistory\(\{[\s\S]{0,1000}?selfNote: _noteToUse \|\| undefined,/, '折叠时必须把摘要传给压缩内核');
A.match(agentCode, /if \(compressed\.compressed\) \{[\s\S]{0,2000}?warnedRec\.tier = 0;/, '压缩成功后复位量线');

const dataDir = mkdtempSync(join(tmpdir(), 'compress-vacuum-'));
const previousDataDir = process.env.MINI_AGENT_DATA;
const originalFetch = globalThis.fetch;
let networkCalls = 0;
try {
  // 空白配置挡住资源目录 .env 回退。必须在导入应用模块前设置数据目录。
  writeFileSync(join(dataDir, '.env'), '');
  process.env.MINI_AGENT_DATA = dataDir;
  globalThis.fetch = () => {
    networkCalls++;
    throw new Error('压缩回归禁止网络请求');
  };

  const { config } = await import('../src/config.mjs');
  A.equal(config.dataDir, dataDir, '应用必须使用临时数据目录');
  const { CRITICAL_RATIO, buildRescueNote, estTokens, planTurnCompact } = await import('../src/compact-core.mjs');
  const { compressHistory, currentCalibration } = await import('../src/compress.mjs');
  const { autoLimitFor, contextWindowOf } = await import('../src/rates.mjs');
  /* 【1.1.79】folded.mjs 只剩 currentSegId（存盘/读段已删）；本门禁改验「不存盘也能折成」。 */
  const { currentSegId } = await import('../src/folded.mjs');
  const window = contextWindowOf('');
  A.equal(CRITICAL_RATIO, 0.93, '紧急线应保持在 93%');

  // HARD 现为 70%。分别覆盖边界、历史真空档和紧急线。
  let foldCases = 0;
  for (const [percent, expectedFold] of [[55, false], [69, false], [70, true], [79, true], [80, true], [85, true], [92, true], [93, true], [98, true]]) {
    const sessionId = `synthetic-vacuum-${percent}`;
    const count = 64;
    const overhead = estTokens([{ role: 'user', content: '' }], sessionId);
    const charsPerToken = 1.5 / currentCalibration(sessionId);
    const chars = Math.ceil((window * percent / 100 / count - overhead) * charsPerToken);
    const messages = Array.from({ length: count }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      content: `合成对话第 ${i + 1} 条，验证折叠时保留原始内容。`.padEnd(chars, '测'),
      at: i + 1,
    }));
    const gate = planTurnCompact(messages, window, sessionId);
    A.ok(gate.ratio >= percent / 100 && gate.ratio < percent / 100 + 0.002, `${percent}% 合成历史水位`);
    A.equal(gate.shouldFold, expectedFold, `${percent}% 折叠闸门`);
    if (expectedFold) {
      foldCases++;
      const original = structuredClone(messages);
      const selfNote = buildRescueNote(messages);
      // 使用默认模型的自动水位，与正常调用使用相同的窗口和折叠判断。
      const result = await compressHistory({ messages, sessionId, selfNote, limit: autoLimitFor('') });
      A.ok(result.compressed, `${percent}% 应实际折叠，结果 ${result.reason ?? '未知'}`);
      A.ok(result.estAfter < result.estBefore && messages.length < original.length, `${percent}% 折叠后历史应缩小（est ${result.estBefore}→${result.estAfter}）`);
      A.ok(messages.some((m) => m.summary && m.context && m.content.includes('合成对话')), `${percent}% 应留下取自原话的摘要`);
      A.deepEqual(messages.at(-1), original.at(-1), `${percent}% 应保留最近一条原文`);
      const segA = currentSegId(original, sessionId);
      const segB = currentSegId(original, sessionId);
      A.ok(/^seg-\d+-[0-9a-f]{10}$/.test(segA) && segA === segB, `${percent}% 段号指纹应可复现`);
      A.ok(!messages.some((m) => m && m._fromFold), `${percent}% 不应有恢复回来的原文`);
    }
    console.log(`  [ok] ${percent}% ${expectedFold ? '已折叠' : '未到硬线'}`);
  }
  A.equal(foldCases, 7, '7 个到线折叠用例必须全部真跑');
  A.ok(checks >= 60, `断言执行条数必须 >0 且覆盖运行段（实际 ${checks} 条）`);
  A.equal(networkCalls, 0, '压缩回归不应尝试网络请求');
  console.log(`PASS 压缩真空档回归通过（执行断言 ${checks} 条，折叠用例 ${foldCases} 个）`);
} finally {
  globalThis.fetch = originalFetch;
  if (previousDataDir === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = previousDataDir;
  rmSync(dataDir, { recursive: true, force: true });
}

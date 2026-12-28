/** 回归压缩真空档：抵达 HARD 后，缺少自写摘要也要实际折叠。 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = readFileSync(new URL('../src/agent.mjs', import.meta.url), 'utf8');
assert.match(source, /const _needFold = _gate\.shouldFold && !selfNote && _canCompressNow\(\);/, '兜底由折叠闸门决定（本轮还能压才算）');
assert.doesNotMatch(source, /if \(!selfNote && _gate\.ratio >= CRITICAL_RATIO\) \{/, '兜底不能只在紧急线开启');
assert.match(source, /if \(_needFold\) \{\s*try \{\s*_rescueNote = buildRescueNote\(messages, \{ planText \}\);/, '达到折叠闸门后应生成兜底摘要');
assert.match(source, /if \(_rescueNote && _gate\.ratio >= CRITICAL_RATIO\) \{/, '保留紧急线分支');
assert.match(source, /const _noteToUse = selfNote \|\| _rescueNote;/, '自写摘要优先，缺少时使用兜底摘要');
assert.match(source, /if \(_canCompressNow\(\) && _noteToUse && _gate\.shouldFold && !_breakerOpen\) \{\s*try \{\s*compressed = await compressHistory\(\{[\s\S]*?selfNote: _noteToUse \|\| undefined,/, '折叠时必须把摘要传给压缩内核');
/* 【1.1.77】compressedThisTurn 与 warnedRec.tier 复位之间现在插着「压缩后世界
 * 状态强制重渲染」块（约 20 行）——窗口放宽到 2000，语义不变：仍守「真压成
 * 才复位量线、复位紧跟压缩成功标记」。 */
assert.match(source, /if \(compressed\.compressed\) \{[\s\S]{0,2000}?warnedRec\.tier = 0;/, '压缩成功后复位量线');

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
  assert.equal(config.dataDir, dataDir, '应用必须使用临时数据目录');
  const { CRITICAL_RATIO, buildRescueNote, estTokens, planTurnCompact } = await import('../src/compact-core.mjs');
  const { compressHistory, currentCalibration } = await import('../src/compress.mjs');
  const { autoLimitFor, contextWindowOf } = await import('../src/rates.mjs');
  /* 【1.1.79】folded.mjs 只剩 currentSegId（存盘/读段已删）；本门禁改验「不存盘也能折成」。 */
  const { currentSegId } = await import('../src/folded.mjs');
  const window = contextWindowOf('');
  assert.equal(CRITICAL_RATIO, 0.93, '紧急线应保持在 93%');

  // HARD 现为 70%。分别覆盖边界、历史真空档和紧急线。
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
    assert.ok(gate.ratio >= percent / 100 && gate.ratio < percent / 100 + 0.002, `${percent}% 合成历史水位`);
    assert.equal(gate.shouldFold, expectedFold, `${percent}% 折叠闸门`);
    if (expectedFold) {
      const original = structuredClone(messages);
      const selfNote = buildRescueNote(messages);
      // 使用默认模型的自动水位，与正常调用使用相同的窗口和折叠判断。
      const result = await compressHistory({ messages, sessionId, selfNote, limit: autoLimitFor('') });
      assert.ok(result.compressed, `${percent}% 应实际折叠，结果 ${result.reason ?? '未知'}`);
      assert.ok(result.after < result.before && messages.length < original.length, `${percent}% 折叠后历史应缩小`);
      assert.ok(messages.some((m) => m.summary && m.context && m.content.includes('合成对话')), `${percent}% 应留下取自原话的摘要`);
      assert.deepEqual(messages.at(-1), original.at(-1), `${percent}% 应保留最近一条原文`);
      /* 【1.1.79】不再有折叠归档可读回（Codex 式）——只断言：段号指纹可复现、且历史里确实没有 folded 残留标记。 */
      const segA = currentSegId(original, sessionId);
      const segB = currentSegId(original, sessionId);
      assert.ok(/^seg-\d+-[0-9a-f]{10}$/.test(segA) && segA === segB, `${percent}% 段号指纹应可复现`);
      assert.ok(!messages.some((m) => m && m._fromFold), `${percent}% 不应有恢复回来的原文`);
    }
    console.log(`  [ok] ${percent}% ${expectedFold ? '已折叠（不存盘）' : '未到硬线'}`);
  }
  assert.equal(networkCalls, 0, '压缩回归不应尝试网络请求');
  console.log('PASS 压缩真空档回归通过');
} finally {
  globalThis.fetch = originalFetch;
  if (previousDataDir === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = previousDataDir;
  rmSync(dataDir, { recursive: true, force: true });
}

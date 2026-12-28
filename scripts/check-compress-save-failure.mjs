#!/usr/bin/env node
/**
 * 【1.1.79 改·删折叠存盘后这条门禁的语义翻转】
 *
 * 原来守的是「存折叠原文失败 → 整轮不压、原文保留」（archive-failed-keep-original）。
 * 1.1.79 起折叠原文不再存盘（Codex 式：摘要接管窗口、原文不落盘），
 * 所以「存不上」这个失败点不存在了——压缩该成还是成，摘要照样换窗。
 *
 * 这条现在守新语义：把原先用来注入失败的 `folded` 假文件摆上，
 * 断言压缩**不受影响**（compressed=true、历史已换成摘要），
 * 且假文件这个目录根本没被当成存盘目标用（不被写成目录、不产生 seg 文件）。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'compress-no-archive-'));
process.env.MINI_AGENT_DATA = dataDir;

try {
  const stateDir = join(dataDir, '.state');
  mkdirSync(stateDir, { recursive: true });
  // 原来用来挡 saveSegment 建目录的假文件——现在留着它，压缩必须照常成功。
  writeFileSync(join(stateDir, 'folded'), 'not a directory');

  const { compressHistory } = await import('../src/compress.mjs');
  const messages = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `message-${i}: ${'original content '.repeat(40)}`,
    at: i + 1,
  }));
  const result = await compressHistory({
    messages,
    sessionId: 'no-archive-test',
    limit: 1200,
    keepTokens: 200,
    selfNote: '主人原话:\n- 保留原始历史。\n主人要什么:\n- 验证归档故障时不覆盖原文。\n切点=10',
  });

  assert.equal(result.compressed, true, '不再存盘后，假 folded 文件不许拦住压缩');
  assert.ok(messages.length < 24, '历史已换成摘要（条数减少）');
  assert.ok(messages.some((m) => m.summary && m.context), '留下摘要条');
  // 假文件原样还在，没被当成目录写进去任何东西
  assert.equal(readFileSync(join(stateDir, 'folded'), 'utf8'), 'not a directory');
  assert.ok(!existsSync(join(stateDir, 'folded', 'no-archive-test')), '没有再建折叠存盘目录');
  console.log('通过：不存盘后归档故障不存在，压缩照常换摘要');
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}

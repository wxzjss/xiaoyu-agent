#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'compress-archive-failure-'));
process.env.MINI_AGENT_DATA = dataDir;

try {
  const stateDir = join(dataDir, '.state');
  mkdirSync(stateDir, { recursive: true });
  // 阻止 saveSegment 创建折叠目录，稳定注入归档写入失败。
  writeFileSync(join(stateDir, 'folded'), 'not a directory');

  const { compressHistory } = await import('../src/compress.mjs');
  const messages = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `message-${i}: ${'original content '.repeat(40)}`,
    at: i + 1,
  }));
  const original = structuredClone(messages);
  const result = await compressHistory({
    messages,
    sessionId: 'archive-failure-test',
    limit: 1200,
    keepTokens: 200,
    selfNote: '主人原话:\n- 保留原始历史。\n主人要什么:\n- 验证归档故障时不覆盖原文。\n切点=10',
  });

  assert.equal(result.compressed, false);
  assert.equal(result.reason, 'archive-failed-keep-original');
  assert.deepEqual(messages, original);
  console.log('通过：归档失败后不压缩，原 messages 完整保留');
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}

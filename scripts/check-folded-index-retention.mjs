#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'folded-index-retention-'));
process.env.MINI_AGENT_DATA = dataDir;

try {
  const { dumpAll, listSegments, readSegment, saveSegment } = await import('../src/folded.mjs');
  const sessionId = 'index-retention-test';
  let firstId = '';

  for (let i = 0; i < 201; i++) {
    const segment = saveSegment({
      sessionId,
      fromIndex: i,
      toIndex: i + 1,
      messages: [{ role: 'user', content: `archive-message-${i}` }],
      tokens: 1,
      summary: `summary-${i}`,
      reason: 'retention-test',
    });
    assert.ok(segment, `第 ${i + 1} 段应成功归档`);
    if (i === 0) firstId = segment.id;
  }

  const listed = listSegments(sessionId);
  assert.equal(listed.length, 201);
  assert.equal(listed[0].id, firstId);

  const earliest = readSegment(sessionId, firstId);
  assert.equal(earliest.ok, true);
  assert.match(earliest.text, /archive-message-0/);

  const dumped = dumpAll(sessionId);
  assert.equal(dumped.count, 201);
  assert.match(dumped.text, /archive-message-0/);
  console.log('通过：201 段索引均可列出，最早归档可读取和导出');
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}

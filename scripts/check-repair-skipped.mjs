#!/usr/bin/env node
/** 关口组③门禁：noteRepairSkipped 落盘、开关、dropped>0 才记（静态）。 */
import './_isolate-env.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('repair-skipped 计数落 telemetry（关口组）');
const agentSrc = readFileSync(new URL('../src/agent.mjs', import.meta.url), 'utf8');

const gateAt = agentSrc.indexOf('function assertTopology(');
const gateBody = gateAt >= 0 ? agentSrc.slice(gateAt, gateAt + 900) : '';
t.ok('关口 helper 内 dropped>0 条件才调 noteRepairSkipped',
  /if \(dropped > 0\) \{[\s\S]{0,200}noteRepairSkipped\(/.test(gateBody));

const { noteRepairSkipped } = await import('../src/harness/telemetry.mjs');
t.ok('noteRepairSkipped 导出存在', typeof noteRepairSkipped === 'function');

const file = join(process.env.MINI_AGENT_DATA, '.state', 'harness-metrics.jsonl');
const readRows = () => (existsSync(file)
  ? readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : []);
const waitFor = async (pred, ms = 3000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const hit = readRows().find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
};

delete process.env.XIAOYU_REPAIR_METRICS;
noteRepairSkipped({ sessionId: 's1', where: 'attempt-top', dropped: 3 });
const row = await waitFor((r) => r.t === 'repair-skipped');
t.ok('写出 t=repair-skipped 行', !!row, row ? JSON.stringify(row) : '（没有）');
t.ok('三字段正确 sessionId/where/dropped',
  !!row && row.sessionId === 's1' && row.where === 'attempt-top' && row.dropped === 3,
  row ? JSON.stringify(row) : '（没有）');

const before = readRows().filter((r) => r.t === 'repair-skipped').length;
process.env.XIAOYU_REPAIR_METRICS = '0';
noteRepairSkipped({ sessionId: 's-off', where: 'attempt-top', dropped: 9 });
await new Promise((r) => setTimeout(r, 400));
const after = readRows().filter((r) => r.t === 'repair-skipped').length;
t.ok('XIAOYU_REPAIR_METRICS=0 时不写', after === before, 'before=' + before + ' after=' + after);
delete process.env.XIAOYU_REPAIR_METRICS;

t.done();

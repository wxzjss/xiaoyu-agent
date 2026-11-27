import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P2-1】工具 schema 开销 + 缓存命中率看板 —— 门禁
 *
 * 要守的不是「能不能算出来」—— 算不出来才奇怪 —— 而是**这三个数以后还准不准**：
 *
 *   · `toolSchemaTokens`  工具 schema 每轮吃多少（这是固定开销，每轮都付）
 *   · `toolSchemaRatio`   它占 prompt 的比例（回答「是不是工具太多把上下文挤爆了」）
 *   · `promptCacheHitRate` 缓存命中率（真值，不是那个 98% 的估值）
 *
 * 以前这三个数一个都没有：`schema-size.mjs` 只是人工量一次，没人把它接进每轮指标。
 * 于是「工具是不是太多了」永远停留在感觉层面。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

/* 隔离数据：指标会落盘（.state/harness-metrics.jsonl），别写进主人真实目录 */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-schemacost-'));
process.env.MINI_AGENT_DATA = DIR;

const telem = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'telemetry.mjs')).href);
const audit = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'prefix-audit.mjs')).href);

/* ── 1. roughSchemaTokens 量级正确 ─────────────────────────────── */
{
  const { roughSchemaTokens } = audit;
  ok('roughSchemaTokens 是导出函数', typeof roughSchemaTokens === 'function');

  const empty = roughSchemaTokens([]);
  ok('空 schema 算 0', empty === 0, '实际=' + empty);

  /* 纯 ASCII：350 个字符 ≈ 100 token（3.5 字/token） */
  const ascii = roughSchemaTokens('a'.repeat(350));
  ok('350 个 ASCII ≈ 100 token', Math.abs(ascii - 100) <= 2, '实际=' + ascii);

  /* 纯中文：100 字 ≈ 100 token（1 字 1 token） */
  const cjk = roughSchemaTokens('中'.repeat(100));
  ok('100 个汉字 ≈ 100 token', Math.abs(cjk - 100) <= 2, '实际=' + cjk);

  /* 传数组要能自己 stringify（调用方直接甩 enabledToolSchemas 的结果） */
  const arr = roughSchemaTokens([{ function: { name: 'read_file' } }]);
  ok('传数组也能算（自动 stringify）', arr > 0, '实际=' + arr);

  /* 真表量级：90 个工具应该在万级（schema-size.mjs 量出来是 38836 字符 ≈ 1.1 万 token） */
  const tools = await import(pathToFileURL(path.join(ROOT, 'src', 'tools.mjs')).href);
  const real = roughSchemaTokens(tools.toolSchemasForRequest(''));
  ok('实际发出的 schema 是万级 token（量级自检）', real > 5000 && real < 40000, '实际=' + real);
  note('实际发出的 schema 估算 ' + real + ' token');
}

/* ── 2. meter 真的会记这三个数 ────────────────────────────────── */
{
  const m = telem.createTurnMeter('sess-cost');
  ok('meter 有 noteSchemaTokens', typeof m.noteSchemaTokens === 'function');

  m.startRound();
  m.noteSchemaTokens(12000);
  m.endRound({
    modelMs: 100,
    toolCount: 2,
    usage: { prompt_tokens: 40000, prompt_cache_hit_tokens: 30000, prompt_cache_miss_tokens: 10000 },
  });
  const s = m.summary();

  ok('toolSchemaTokens 记下来了', s.toolSchemaTokens === 12000, '实际=' + s.toolSchemaTokens);
  ok('toolSchemaRatio 是比例（12000/40000=0.3）', s.toolSchemaRatio === 0.3, '实际=' + s.toolSchemaRatio);
  ok('promptCacheHitRate 是比例（30000/40000=0.75）', s.promptCacheHitRate === 0.75, '实际=' + s.promptCacheHitRate);

  /* 区间自检：两个 rate 都必须在 [0,1]，不能是百分数也不能超 1 */
  ok('命中率在 0~1 之间（不是百分数）', s.promptCacheHitRate >= 0 && s.promptCacheHitRate <= 1);
  ok('schema 占比在 0~1 之间', s.toolSchemaRatio >= 0 && s.toolSchemaRatio <= 1);
}

/* ── 3. 没数据时不编数 ───────────────────────────────────────── */
{
  const m = telem.createTurnMeter('sess-nodata');
  m.startRound();
  m.endRound({ modelMs: 1, toolCount: 0, usage: null });
  const s = m.summary();
  ok('没 usage 时命中率为 0（不编 98%）', s.promptCacheHitRate === 0, '实际=' + s.promptCacheHitRate);
  ok('没 schema 时占比为 0', s.toolSchemaRatio === 0, '实际=' + s.toolSchemaRatio);
  /* 除零保护这条最实在：prompt_tokens 是 0 却硬算 ratio，会得 Infinity/NaN */
  ok('除零不会算出 Infinity/NaN', Number.isFinite(s.toolSchemaRatio) && Number.isFinite(s.promptCacheHitRate));
}

/* ── 4. 缓存只报 hit 不报 miss 也算得出来 ───────────────────── */
{
  const m = telem.createTurnMeter('sess-hitonly');
  m.startRound();
  m.noteSchemaTokens(1000);
  m.endRound({ modelMs: 1, toolCount: 0, usage: { prompt_tokens: 5000, prompt_cache_hit_tokens: 5000 } });
  const s = m.summary();
  ok('只报 hit 没报 miss → 命中率 1', s.promptCacheHitRate === 1, '实际=' + s.promptCacheHitRate);
}

/* ── 5. 指标真的落进 jsonl，字段都在 ───────────────────────── */
{
  const m = telem.createTurnMeter('sess-persist');
  m.startRound();
  m.noteSchemaTokens(9000);
  m.endRound({ modelMs: 5, toolCount: 1, usage: { prompt_tokens: 30000, prompt_cache_hit_tokens: 20000, prompt_cache_miss_tokens: 10000 } });
  m.finish({ outcome: 'done' });

  /* appendMetrics 走 setImmediate，等一拍再读 */
  await new Promise((r) => setTimeout(r, 120));
  const recent = telem.recentMetrics(5);
  const rec = recent.find((x) => x && x.sessionId === 'sess-persist');
  ok('落盘里能找到这一轮', !!rec);
  if (rec) {
    ok('落盘记录有 toolSchemaTokens', rec.toolSchemaTokens === 9000, '实际=' + rec.toolSchemaTokens);
    ok('落盘记录有 toolSchemaRatio', typeof rec.toolSchemaRatio === 'number');
    ok('落盘记录有 promptCacheHitRate', typeof rec.promptCacheHitRate === 'number');
  }
}

/* ── 6. 接线自检：agent.mjs 里真的调了这两个 note ─────────────── */
{
  const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  /**
   * 这一条是**防「写了模块没接上」**：P2-1 最容易的失败不是算错，
   * 而是模块躺在 harness 里、agent.mjs 一个字没调，指标永远是 0 ——
   * 那种静默失败没有任何运行时现象。
   */
  ok('agent.mjs 调了 _meter.noteSchemaTokens', /_meter\.noteSchemaTokens\s*\(/.test(agentSrc));
  ok('agent.mjs 调了 _meter.notePrefix', /_meter\.notePrefix\s*\(/.test(agentSrc));
  ok('agent.mjs import 了 auditPrefix', /auditPrefix/.test(agentSrc));
}

/* ── 收尾 ───────────────────────────────────────────────────── */
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('schema 成本看板：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('schema 成本看板：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}
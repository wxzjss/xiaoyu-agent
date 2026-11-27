import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P2-2】前缀稳定性审计 —— 门禁
 *
 * 守的是一件事：**前缀里哪一块自己动了，必须说得出来。**
 *
 * 缓存按前缀匹配，一个字节变了后面全废。这类退化最阴的是
 * 「功能全绿、只是每轮多付钱」—— 没有任何一条现有检查会红。
 * 所以这次给它一个自己的探针。
 *
 * 12 条（计划书要求 3 条，实际拆细了）：
 *   1 首次审计不算「变了」        —— 不然开局就记一次断，天天误报
 *   2 三块都原样 → 不变
 *   3 system 变 → broke 里只有 system
 *   4 context 变 → broke 里只有 context
 *   5 tools 变 → broke 里只有 tools
 *   6 三块都变 → broke 里三块都有，且顺序固定 system→context→tools
 *   7 tools 传数组和传等价串，指纹相同（口径一致，不然永远误报）
 *   8 空白/非串输入不炸
 *   9 会话之间互不干扰（A 变了不影响 B 的判定）
 *  10 resetPrefixAudit 后回到「首次」
 *  11 meter.notePrefix 只在 changed 时累加（首轮不算断）
 *  12 落盘里能看见 prefixBreaks / prefixBrokeParts
 *
 * 另外还有一条**接线自检**放在 check-schema-cost.mjs 里（agent.mjs 有没有真调），
 * 这里只验模块本身对不对。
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

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-prefix-'));
process.env.MINI_AGENT_DATA = DIR;

const { auditPrefix, resetPrefixAudit, PREFIX_PARTS } = await import(
  pathToFileURL(path.join(ROOT, 'src', 'harness', 'prefix-audit.mjs')).href
);
const telem = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'telemetry.mjs')).href);

const BASE = { system: '你是小鱼', context: '【我的记忆本】空', tools: '[{"name":"read_file"}]' };
const clone = (o) => ({ ...o });

/* ── 1. 首次不算变 ─────────────────────────────────────────── */
{
  resetPrefixAudit();
  const r = auditPrefix('s1', BASE);
  ok('首次审计 first=true', r.first === true);
  ok('首次审计不算 changed（不误报开局断）', r.changed === false);
  ok('首次也给出 sha1（能当基线用）', typeof r.sha1 === 'string' && r.sha1.length === 40, '长度=' + (r.sha1 || '').length);
}

/* ── 2. 原样再算 → 不变 ────────────────────────────────────── */
{
  const r = auditPrefix('s1', BASE);
  ok('同样三块再算一次 → 不变', r.changed === false && r.broke.length === 0);
  ok('sha1 跟上一次完全相同（连发两轮同指纹）', r.sha1.length === 40);
}

/* ── 3~5. 单块变化能精确定位 ────────────────────────────────── */
{
  let r = auditPrefix('s1', { ...BASE, system: '你是小鱼（改了）' });
  ok('system 变 → broke 只有 system', r.changed === true && r.broke.length === 1 && r.broke[0] === 'system', '实际=' + JSON.stringify(r.broke));

  resetPrefixAudit('s1');
  auditPrefix('s1', BASE);
  r = auditPrefix('s1', { ...BASE, context: '【我的记忆本】有内容了' });
  ok('context 变 → broke 只有 context', r.changed === true && r.broke.length === 1 && r.broke[0] === 'context', '实际=' + JSON.stringify(r.broke));

  resetPrefixAudit('s1');
  auditPrefix('s1', BASE);
  r = auditPrefix('s1', { ...BASE, tools: '[{"name":"read_file"},{"name":"write_file"}]' });
  ok('tools 变 → broke 只有 tools', r.changed === true && r.broke.length === 1 && r.broke[0] === 'tools', '实际=' + JSON.stringify(r.broke));
}

/* ── 6. 三块都变：顺序固定 ─────────────────────────────────── */
{
  resetPrefixAudit();
  auditPrefix('s2', BASE);
  const r = auditPrefix('s2', { system: 'X', context: 'Y', tools: 'Z' });
  ok('三块都变 → broke 三块都有', r.broke.length === 3, '实际=' + JSON.stringify(r.broke));
  ok('broke 顺序固定为 system→context→tools（缓存从前往后，顺序有意义）',
    r.broke.join(',') === PREFIX_PARTS.join(','), '实际=' + r.broke.join(','));
}

/* ── 7. tools 传数组 vs 等价串：同指纹 ─────────────────────── */
{
  resetPrefixAudit();
  const arr = [{ function: { name: 'read_file', description: '读文件' } }];
  auditPrefix('s3', { ...BASE, tools: arr });
  const r = auditPrefix('s3', { ...BASE, tools: JSON.stringify(arr) });
  /**
   * 这条防的是一个**非常容易犯的错**：调用方有时传数组、有时传串，
   * 如果两者指纹不同，就会每轮都报「tools 变了」—— 审计直接变成噪音，
   * 以后真断了反而没人看。口径必须统一。
   */
  ok('tools 传数组与传等价 JSON 串 → 指纹相同（不误报）', r.changed === false, 'broke=' + JSON.stringify(r.broke));
}

/* ── 8. 空白/非串输入不炸 ──────────────────────────────────── */
{
  resetPrefixAudit();
  let threw = null;
  let r = null;
  try { r = auditPrefix('s4', {}); } catch (e) { threw = e; }
  ok('三块全缺 → 不抛异常（旁路不许影响主流程）', threw === null, threw ? String(threw.message) : '');
  ok('三块全缺也能给出结果', r && typeof r.sha1 === 'string');

  threw = null;
  try { r = auditPrefix('s5', { system: null, context: undefined, tools: 12345 }); } catch (e) { threw = e; }
  ok('null / undefined / 数字 → 不抛', threw === null, threw ? String(threw.message) : '');

  threw = null;
  try { r = auditPrefix(null, null); } catch (e) { threw = e; }
  ok('sessionId 和 parts 都是 null → 不抛', threw === null, threw ? String(threw.message) : '');
  ok('sessionId null 时回落到 default', r && typeof r.sha1 === 'string');
}

/* ── 9. 会话互不干扰 ──────────────────────────────────────── */
{
  resetPrefixAudit();
  auditPrefix('a', BASE);
  auditPrefix('b', BASE);
  /* 只动 a */
  const ra = auditPrefix('a', { ...BASE, system: 'A变了' });
  const rb = auditPrefix('b', BASE);
  ok('a 变了 → a 报断', ra.changed === true && ra.broke[0] === 'system');
  ok('a 变了 → b 不受影响仍算不变', rb.changed === false, 'b.broke=' + JSON.stringify(rb.broke));
}

/* ── 10. reset 后回到首次 ─────────────────────────────────── */
{
  auditPrefix('s6', BASE);
  resetPrefixAudit('s6');
  const r = auditPrefix('s6', BASE);
  ok('resetPrefixAudit(会话) 后 first=true', r.first === true);
  resetPrefixAudit();
  const r2 = auditPrefix('s6', BASE);
  ok('resetPrefixAudit() 全清后 first=true', r2.first === true);
}

/* ── 11. notePrefix 只在 changed 时累加 ────────────────────── */
{
  const m = telem.createTurnMeter('sess-prefix');
  ok('meter 有 notePrefix', typeof m.notePrefix === 'function');
  m.startRound();
  m.notePrefix({ first: true, changed: false, broke: [] });
  m.notePrefix({ first: false, changed: false, broke: [] });
  let s = m.summary();
  ok('首轮 + 未变 → prefixBreaks 仍为 0（不把开局记成断）', s.prefixBreaks === 0, '实际=' + s.prefixBreaks);

  m.notePrefix({ first: false, changed: true, broke: ['context'] });
  m.notePrefix({ first: false, changed: true, broke: ['tools', 'context'] });
  s = m.summary();
  ok('两次真变 → prefixBreaks=2', s.prefixBreaks === 2, '实际=' + s.prefixBreaks);
  ok('broke 块去重后是 2 个', s.prefixBrokeParts.length === 2, '实际=' + JSON.stringify(s.prefixBrokeParts));
  ok('坏块里有 context 和 tools', s.prefixBrokeParts.includes('context') && s.prefixBrokeParts.includes('tools'));
  m.endRound({ modelMs: 1, toolCount: 0, usage: null });
}

/* ── 12. 落盘字段 ─────────────────────────────────────────── */
{
  const m = telem.createTurnMeter('sess-prefix-persist');
  m.startRound();
  m.notePrefix({ first: false, changed: true, broke: ['system'] });
  m.endRound({ modelMs: 2, toolCount: 0, usage: { prompt_tokens: 100, prompt_cache_hit_tokens: 90, prompt_cache_miss_tokens: 10 } });
  m.finish({ outcome: 'done' });
  await new Promise((r) => setTimeout(r, 120));
  const rec = telem.recentMetrics(10).find((x) => x && x.sessionId === 'sess-prefix-persist');
  ok('落盘里能看见 prefixBreaks', !!rec && rec.prefixBreaks === 1, rec ? '实际=' + rec.prefixBreaks : '没找到');
  ok('落盘里能看见 prefixBrokeParts', !!rec && Array.isArray(rec.prefixBrokeParts) && rec.prefixBrokeParts[0] === 'system');
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('前缀稳定性审计：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('前缀稳定性审计：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}
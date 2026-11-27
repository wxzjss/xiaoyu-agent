/**
 * 【记忆注入观测门禁 · B1-3】
 *
 * 守三件事：
 *   一、noteMemoryInjection 写得进、字段齐、关掉开关一条不写、传怪值不抛；
 *   二、memoryBlock 挂上观测之后 **返回的文本逐字节没变**（前缀缓存和主人看到的内容都不许动）；
 *   三、观测真接上了：开一次开关就多一条 memory/inject，且 chars 等于返回文本长度。
 *
 * 轻量：只用 node: 内置模块 + 被测源码，不 spawn / 不 fetch / 不连 CDP / 单次等待不超过 500ms。
 * 数据目录必须用**真名** MINI_AGENT_DATA 指到临时目录，且要在 import 被测模块之前设 ——
 * config.mjs 在 import 那一刻就把 dataDir 定死了（写成 XIAOYU_DATA_DIR 会静默落到真实目录）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('memory / 注入观测');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = (p) => pathToFileURL(path.join(ROOT, p)).href;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-mem-metrics-'));
process.env.MINI_AGENT_DATA = DIR;
/* 外部可能真把开关设成 0（主人关指标）。门禁开头先清掉、末尾还原，
 * 否则「开着就该写」那几条会被外部环境搞成假红。 */
const prevEnv = process.env.XIAOYU_MEM_METRICS;
delete process.env.XIAOYU_MEM_METRICS;
const METRICS = path.join(DIR, '.state', 'harness-metrics.jsonl');
const lines = () => { try { return fs.readFileSync(METRICS, 'utf8').split(/\r?\n/).filter(Boolean); } catch { return []; } };
const parsed = () => lines().map((l) => { try { return JSON.parse(l); } catch { return null; } });
/* 指标走 setImmediate 异步落盘（telemetry.mjs 的 flush），所以每次写完等一拍再读。 */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const { noteMemoryInjection } = await import(url('src/harness/telemetry.mjs'));
const REC = { sessionId: 'mm-check', chars: 4321, blocks: { fixed: 100, roll: 200, detail: 10, archive: 50 }, keptRoll: 2, totalRoll: 2, keptDetail: 1, evicted: 0 };

/* ══ 1. 正常写两次 → 两行、能 parse、字段齐 ═══════════════════ */
noteMemoryInjection(REC);
noteMemoryInjection(REC);
await wait(400);
t.ok('调两次 → 指标文件正好两行', lines().length === 2, lines().length + ' 行');
t.ok('每一行都是合法 JSON', parsed().length === 2 && parsed().every(Boolean), '坏行 ' + parsed().filter((x) => !x).length);
const first = parsed()[0] || {};
const KEYS = ['t', 'at', 'sessionId', 'chars', 'keptRoll', 'totalRoll'];
t.ok('字段齐全：' + KEYS.join('/'), KEYS.every((k) => first[k] !== undefined && first[k] !== null), JSON.stringify(first).slice(0, 150));
t.ok('值对得上（t=memory/inject、at 是时间戳、chars=4321）', first.t === 'memory/inject' && Number.isFinite(first.at) && first.chars === 4321);
t.ok('嵌套 blocks 一起写进去了', JSON.stringify(first.blocks) === JSON.stringify(REC.blocks), JSON.stringify(first.blocks));

/* ══ 2. 开关关掉 → 一条都不写（函数内现读 env，不是模块顶层固化） ══ */
process.env.XIAOYU_MEM_METRICS = '0';
noteMemoryInjection(REC);
noteMemoryInjection(REC);
await wait(400);
t.ok('XIAOYU_MEM_METRICS=0 时一条都不写', lines().length === 2, lines().length + ' 行');
delete process.env.XIAOYU_MEM_METRICS; // 回到「开」那档，接着验第 4 段

/* ══ 3. 怪值不抛 + 缺字段省略（不写 null） ════════════════════ */
const cyc = { sessionId: 'cyc', chars: 1 };
cyc.blocks = cyc; // 循环引用
let threw = '';
for (const [name, v] of [['null', null], ['超长字符串', 'x'.repeat(200000)], ['循环引用', cyc], ['数字', 42]]) {
  try { noteMemoryInjection(v); } catch (e) { threw = name + ' → ' + String((e && e.message) || e); }
}
t.ok('传 null / 超长字符串 / 循环引用 / 数字都不抛', threw === '', threw);
noteMemoryInjection({ sessionId: 'mm-minimal' }); // 只给 id：其余字段该省略
await wait(400);
const rows = parsed();
t.ok('怪值之后每一行仍是合法 JSON（队列没被带坏）', rows.every(Boolean), rows.length + ' 行，坏 ' + rows.filter((x) => !x).length);
const minimal = rows.filter((x) => x && x.sessionId === 'mm-minimal').pop();
t.ok('缺的字段是省略，不是写 null',
  !!minimal && !('chars' in minimal) && !('keptRoll' in minimal) && !('blocks' in minimal) && Object.values(minimal).every((v) => v !== null),
  JSON.stringify(minimal));

/* ══ 4. 最要紧：memoryBlock 的返回文本，开关开/关逐字节相同 ═══ */
const SID = 'mm-byte';
const { writeMemory, SKELETON } = await import(url('src/session-memory.mjs'));
/* 造一本有内容的本子：固定区有字、滚动区两条、上一段想过什么一行、归档一条 ——
 * 这样分区计数不会全是 0，量出来的东西才有得验。 */
writeMemory(SID, SKELETON
  + '- R0001 [2026-11-27 09:00] 摘要：主人让量一下记忆注入的字数。\n'
  + '- R0002 [2026-11-27 09:01] 摘要：第二条滚动摘要，用来验 keptRoll。\n'
  + '\n## 上一段想过什么\n先把 memoryBlock 的出口量清楚，再挂观测。\n'
  + '\n## 归档\n- R0000 [2026-11-01 10:00] 摘要：更早的一条，已经折叠进归档。\n');
const { buildSystemPrompt } = await import(url('src/persona.mjs'));
/* memoryBlock 是 persona 内部函数（没导出）。从整份提示词里把它原样切出来：
 * 起点是它的首行标记，终点是紧随其后的下一个大段（技能索引 / 自压缩规矩）；
 * 切掉 parts.join 补的那两个换行，剩下的就是它的返回值。 */
const AFTER = ['【你还会这些（按需翻）】', '【上下文太长的时候'];
function memoryBlockText(sessionId) {
  const full = buildSystemPrompt({ sessionId });
  const at = full.indexOf('【这个会话的记忆本子】');
  if (at < 0) return null;
  const cuts = AFTER.map((h) => full.indexOf(h, at)).filter((i) => i > 0);
  const seg = full.slice(at, cuts.length ? Math.min(...cuts) : full.length);
  return seg.endsWith('\n\n') ? seg.slice(0, -2) : seg;
}
const before = lines().length;
const on = memoryBlockText(SID);
await wait(400);
const added = parsed().slice(before).filter(Boolean);
const recOn = added.find((x) => x.t === 'memory/inject' && x.sessionId === SID);
t.ok('开关开着时 memoryBlock 真记了一笔', !!recOn, added.length + ' 行新增');
t.ok('观测里的 chars 就是返回文本的字数', !!recOn && recOn.chars === (on || '').length, (recOn && recOn.chars) + ' vs ' + (on || '').length);
t.ok('分区字数都量到了（固定/滚动/详细/归档）', !!recOn && ['fixed', 'roll', 'detail', 'archive'].every((k) => Number.isFinite(recOn.blocks && recOn.blocks[k])), JSON.stringify(recOn && recOn.blocks));
/* 本子里一共 3 条编号摘要（滚动 2 + 归档 1），整本原样注入 → kept 必须等于 total。
 * 相等本身就是结论：**这里现在还没有长度上限**，一条都没被挤出去。 */
t.ok('keptRoll=totalRoll=3、evicted=0（这正说明还没有长度上限）', !!recOn && recOn.keptRoll === 3 && recOn.totalRoll === 3 && recOn.evicted === 0, JSON.stringify({ keptRoll: recOn && recOn.keptRoll, totalRoll: recOn && recOn.totalRoll }));
process.env.XIAOYU_MEM_METRICS = '0';
const beforeOff = lines().length;
const off = memoryBlockText(SID);
await wait(400);
t.ok('开关关掉时 memoryBlock 一条都不写', lines().length === beforeOff, (lines().length - beforeOff) + ' 行新增');
if (prevEnv === undefined) delete process.env.XIAOYU_MEM_METRICS; else process.env.XIAOYU_MEM_METRICS = prevEnv;
t.ok('memoryBlock 返回文本在开关开/关下逐字节相同', typeof on === 'string' && on === off, '长度 ' + (on || '').length + ' vs ' + (off || '').length);

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
t.done();

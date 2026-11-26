#!/usr/bin/env node
/**
 * check-journal-verify.mjs —— 影子日志【读取侧】的门禁
 * ====================================================
 *
 * 被测模块：src/harness/journal-verify.mjs（+ scripts/journal-verify.mjs 的静态只读检查）
 *
 * ## 为什么这些断言长这样
 * 读侧的价值是「能在真出事时说实话」，所以门禁不能只测「读得出来」，必须钉住：
 *   · 闭合的日志 → ok:true 且计数逐个对得上（不能多也不能少）；
 *   · 真缺口 → 报出正确 kind 且**带 id**（只报「有几处」没法查）；
 *   · 半截 JSON / 空目录 / 不存在的会话 → 不抛、不误报、计数全 0；
 *   · 多分片 → 顺序按 generation（.2 → .1 → 当前）、跨片配对要成功；
 *   · 没有可比 ts 时**不许**误报 order（假阳性比漏报更伤信任）；
 *   · 读多少次都不改盘上任何字节（mtime 也不许动）—— 这模块是拿来看真实数据的。
 *
 * ## 隔离
 * 全程 MINI_AGENT_DATA=临时目录 + 每个调用再显式传 dataDir（双保险），绝不碰真实 .state。
 * 之后还会断言 config.dataDir 确实落在临时目录里 —— 防「变量名写错但自己不知道」
 * （check-plan-id / check-peer-mail-ack / check-mem-gc 都在这上面栽过）。
 *
 * ## 轻量
 * 只用 node: 内置模块 + 被测模块，不 spawn / 不 fetch / 不连调试端口 / 不长等，
 * 所以 check-smoke 不会把它判成重型。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  [ok] ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  [FAIL] ' + name + (detail ? ' —— ' + detail : '')); }
}

/* ── 隔离数据目录：必须在 import 被测模块之前设好（config.dataDir 是导入时算死的） ── */
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-jv-'));
process.env.MINI_AGENT_DATA = DATA;
const JV = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'journal-verify.mjs')).href);

const JOURNALS = path.join(DATA, '.state', 'journals');
fs.mkdirSync(JOURNALS, { recursive: true });
const D = (o = {}) => ({ dataDir: DATA, ...o });

/** 造一条日志记录 —— 字段照抄写侧 journal.mjs 的真实行格式 */
const rec = (sid, ts, type, payload) => JSON.stringify({ ts, sessionId: sid, type, payload }) + '\n';
/** 写一个分片（suffix 为空 = 当前那份；'.1' / '.2' = 旧份） */
function shard(sid, suffix, lines) {
  const f = path.join(JOURNALS, sid + '.jsonl' + (suffix || ''));
  fs.writeFileSync(f, lines.join(''), 'utf8');
  return f;
}
/** 12 类事件的完整一轮（闭合） */
function closedTurn(sid, t0) {
  return [
    rec(sid, t0 + 1, 'turn/start', { agentId: '', refreshSystem: false, safeMode: false, msgCount: 3 }),
    rec(sid, t0 + 2, 'step/start', { round: 1, attempt: 0, msgCount: 3 }),
    rec(sid, t0 + 3, 'user/message', { chars: 12, who: '主人', attachments: 0 }),
    rec(sid, t0 + 4, 'assistant/message', { round: 1, chars: 5, toolCalls: 1, final: false }),
    rec(sid, t0 + 5, 'tool/call', { id: 'c1', name: 'read_file', argsChars: 10 }),
    rec(sid, t0 + 6, 'tool/result', { id: 'c1', name: 'read_file', ok: true, outChars: 42, ms: 3 }),
    rec(sid, t0 + 7, 'tools/changed', { first: false, total: 9, added: ['note'] }),
    rec(sid, t0 + 8, 'compaction/start', { before: 1000, hasSelfNote: false, model: 'm' }),
    rec(sid, t0 + 9, 'compaction/end', { ok: true, before: 1000, after: 400, reason: '' }),
    rec(sid, t0 + 10, 'error', { kind: 'tool', id: 'c1', message: '无关紧要的一条' }),
    rec(sid, t0 + 11, 'step/end', { round: 1, toolCalls: 1, final: false }),
    rec(sid, t0 + 12, 'turn/end', { outcome: 'done', rounds: 1, chars: 5, hasFiles: false }),
  ];
}

/* ══ 1. 闭合的一轮：ok + 计数逐个对得上 ═══════════════════════ */
const S1 = 'sess-closed';
const f1 = shard(S1, '', closedTurn(S1, 1_700_000_000_000));
{
  const files = JV.listJournalFiles(S1, D());
  ok('listJournalFiles 找到当前分片', files.length === 1 && path.basename(files[0]) === S1 + '.jsonl',
    files.map((f) => path.basename(f)).join(','));
  ok('分片路径就在 <dataDir>/.state/journals 下',
    path.dirname(files[0]) === JOURNALS, path.dirname(files[0]));

  const rj = JV.readJournal(S1, D());
  ok('readJournal 读出 12 条事件、0 坏行、12 行', rj.events.length === 12 && rj.badLines === 0 && rj.totalLines === 12,
    rj.events.length + '/' + rj.totalLines + '/' + rj.badLines);
  ok('每条事件补了 _file / _line（且行号从 1 起）',
    rj.events.every((e) => e._file === S1 + '.jsonl' && Number.isInteger(e._line))
    && rj.events[0]._line === 1 && rj.events[11]._line === 12,
    rj.events[0]._file + ':' + rj.events[0]._line + ' … ' + rj.events[11]._line);
  ok('readJournal 原始字段没被改写（ts/type/payload 都在）',
    rj.events[0].type === 'turn/start' && typeof rj.events[0].ts === 'number' && !!rj.events[0].payload);

  const lim = JV.readJournal(S1, D({ limit: 5 }));
  ok('limit=5 只留最后 5 条，且最后一条是 turn/end',
    lim.events.length === 5 && lim.events[4].type === 'turn/end', '实际 ' + lim.events.length);
  ok('limit 不截断 totalLines（总数还是 12）', lim.totalLines === 12, String(lim.totalLines));

  const v = JV.verifyJournal(S1, D());
  ok('闭合的一轮：ok:true 且 0 缺口', v.ok === true && v.gaps.length === 0,
    'ok=' + v.ok + ' gaps=' + v.gaps.length);
  ok('计数逐项对得上（turn1 step1 工具1 失败0 压缩1 错误1）',
    v.counts.turns === 1 && v.counts.steps === 1 && v.counts.tools === 1 && v.counts.toolErrors === 0
    && v.counts.compactions === 1 && v.counts.errors === 1,
    JSON.stringify(v.counts));
  ok('badLines / totalLines 出现在 counts 里', v.counts.badLines === 0 && v.counts.totalLines === 12);

  const sum = JV.summarizeJournal(S1, D());
  ok('summarize 与 verify 的计数一致（同源）',
    sum.turns === 1 && sum.steps === 1 && sum.tools === 1 && sum.compactions === 1
    && sum.toolErrors === 0 && sum.errors === 1, JSON.stringify(sum));
  ok('summarize 给了 ISO 时间且先小后大',
    /^\d{4}-\d{2}-\d{2}T/.test(String(sum.firstAt)) && Date.parse(sum.firstAt) <= Date.parse(sum.lastAt),
    sum.firstAt + ' → ' + sum.lastAt);

  const txt = JV.formatVerify(v, { sessionId: S1 });
  ok('formatVerify 非空且含「完整」字样', txt.length > 0 && txt.includes('完整'), txt.split('\n')[0]);
  ok('JSON.stringify 能序列化校验结果且可还原',
    (() => {
      try {
        const s = JSON.stringify(v);
        const back = JSON.parse(s);
        return back.ok === v.ok && back.gaps.length === 0 && s.length > 0;
      } catch (e) { return false; }
    })());
  ok('verdictExitCode：完整 → 0', JV.verdictExitCode(v) === 0, String(JV.verdictExitCode(v)));
}

/* ══ 2. 缺一条 tool/result → tool-no-result，且带 id ═══════════ */
const S2 = 'sess-tool-missing';
{
  const evs = closedTurn(S2, 1_700_000_100_000).filter((l) => !l.includes('"tool/result"'));
  shard(S2, '', evs);
  const v = JV.verifyJournal(S2, D());
  ok('删掉 tool/result → ok:false', v.ok === false);
  const g = v.gaps.filter((x) => x.kind === 'tool-no-result');
  ok('报出 tool-no-result 且正好一条', g.length === 1, JSON.stringify(v.gaps.map((x) => x.kind)));
  ok('缺口带着被挂住的调用 id（c1）和定位',
    !!g[0] && g[0].id === 'c1' && g[0].detail.includes(S2 + '.jsonl:5'), g[0] && g[0].detail);
  ok('verdictExitCode：有缺口 → 1', JV.verdictExitCode(v) === 1);
  ok('formatVerify 含「缺口」并列出 kind',
    JV.formatVerify(v, { sessionId: S2 }).includes('缺口') && JV.formatVerify(v).includes('tool-no-result'));
}

/* ══ 3. 结果早于调用 → result-before-call ═════════════════════ */
const S3 = 'sess-result-first';
{
  shard(S3, '', [
    rec(S3, 1000, 'turn/start', { msgCount: 1 }),
    rec(S3, 1001, 'tool/result', { id: 'c9', name: 'read_file', ok: false }),
    rec(S3, 1002, 'turn/end', { outcome: 'aborted' }),
  ]);
  const v = JV.verifyJournal(S3, D());
  const g = v.gaps.filter((x) => x.kind === 'result-before-call');
  ok('结果早于调用 → 报 result-before-call', v.ok === false && g.length === 1, JSON.stringify(v.gaps.map((x) => x.kind)));
  ok('result-before-call 带 id=c9', g[0] && g[0].id === 'c9', g[0] && g[0].id);
  ok('这条 tool/result 的 ok:false 仍然计入 toolErrors', v.counts.toolErrors === 1, String(v.counts.toolErrors));
}

/* ══ 4. 半截 JSON：只计坏行，不抛，其余照读 ═══════════════════ */
const S4 = 'sess-badline';
{
  const lines = closedTurn(S4, 1_700_000_200_000);
  /* 半截行放在**最末尾且不带换行** —— 这才是 append 被 kill 时的真实形态；
   * 塞在中间会把下一行粘进来，那测的就不是「坏行跳过」而是「串行」了 */
  lines.push('{"ts":1700000200999,"sessionId":"' + S4 + '","type":"assistant/mess');
  shard(S4, '', lines);
  let threw = null;
  let v = null;
  try { v = JV.verifyJournal(S4, D()); } catch (e) { threw = e; }
  ok('遇到坏行不抛异常', threw === null, threw ? String(threw.message) : '');
  const rj = JV.readJournal(S4, D());
  ok('坏行计入 badLines=1，其余 12 条照读',
    rj.badLines === 1 && rj.events.length === 12 && rj.totalLines === 13,
    'bad=' + rj.badLines + ' events=' + rj.events.length + ' lines=' + rj.totalLines);
  ok('坏行不影响结构判定（这里仍然 ok:true）', v.ok === true && v.counts.badLines === 1,
    JSON.stringify(v.counts));
  ok('verdictExitCode：有坏行默认算不完整 → 1', JV.verdictExitCode(v) === 1, String(JV.verdictExitCode(v)));
  ok('显式 tolerateBadLines 时不因坏行判红 → 0',
    JV.verdictExitCode(v, { tolerateBadLines: true }) === 0);
  ok('formatVerify 把坏行数写出来', JV.formatVerify(v).includes('坏行 1'));
}

/* ══ 5. 多分片：generation 顺序 + 跨片配对 ═════════════════════ */
const S5 = 'sess-multi';
{
  shard(S5, '.1', [
    rec(S5, 1000, 'turn/start', { msgCount: 1 }),
    rec(S5, 1001, 'tool/call', { id: 'x1', name: 'read_file' }),
  ]);
  shard(S5, '', [
    rec(S5, 1002, 'tool/result', { id: 'x1', name: 'read_file', ok: true }),
    rec(S5, 1003, 'turn/end', { outcome: 'done' }),
  ]);
  const files = JV.listJournalFiles(S5, D());
  ok('两个分片按老→新列出（.1 在前，当前在后）',
    files.length === 2 && files[0].endsWith('.jsonl.1') && files[1].endsWith('.jsonl'),
    files.map((f) => path.basename(f)).join(' → '));
  const rj = JV.readJournal(S5, D());
  ok('事件按「旧片行 → 新片行」顺序拼起来',
    rj.events.length === 4 && rj.events[0].type === 'turn/start' && rj.events[3].type === 'turn/end'
    && rj.events[1]._file.endsWith('.jsonl.1') && rj.events[2]._file.endsWith('.jsonl'),
    rj.events.map((e) => e.type).join(','));
  const v = JV.verifyJournal(S5, D());
  ok('跨分片配对成功（tool/call 在旧片、result 在新片）→ ok:true',
    v.ok === true && v.gaps.length === 0, JSON.stringify(v.gaps));
  ok('跨片配对后 tool 计数与失败数正确', v.counts.tools === 1 && v.counts.toolErrors === 0);
}

/* ══ 6. 分片之间 ts 倒退 → order（且不误报别的） ══════════════ */
const S6 = 'sess-order';
{
  shard(S6, '.1', [
    rec(S6, 2000, 'turn/start', { msgCount: 1 }),
    rec(S6, 2001, 'turn/end', { outcome: 'done' }),
  ]);
  shard(S6, '', [
    rec(S6, 1000, 'tool/call', { id: 'y1', name: 'note' }),
    rec(S6, 1001, 'tool/result', { id: 'y1', name: 'note', ok: true }),
  ]);
  const v = JV.verifyJournal(S6, D());
  ok('分片 ts 倒退 → 报 order', v.ok === false && v.gaps.some((g) => g.kind === 'order'),
    JSON.stringify(v.gaps.map((g) => g.kind)));
  ok('order 缺口里点了两个分片名与时间',
    v.gaps.filter((g) => g.kind === 'order').every((g) => /\.jsonl/.test(g.detail) && /T/.test(g.detail)));
  ok('order 之外没有多报（正好 1 处缺口）', v.gaps.length === 1, JSON.stringify(v.gaps.map((g) => g.kind)));
}

/* ══ 7. 没有可比 ts → 不许误报 order ══════════════════════════ */
const S7 = 'sess-no-ts';
{
  shard(S7, '.1', [
    JSON.stringify({ sessionId: S7, type: 'turn/start', payload: { msgCount: 1 } }) + '\n',
    JSON.stringify({ sessionId: S7, type: 'step/start', payload: { round: 1 } }) + '\n',
  ]);
  shard(S7, '', [
    JSON.stringify({ sessionId: S7, type: 'step/end', payload: { round: 1 } }) + '\n',
    JSON.stringify({ sessionId: S7, type: 'turn/end', payload: { outcome: 'done' } }) + '\n',
  ]);
  const v = JV.verifyJournal(S7, D());
  ok('没有 ts 可比时 order 一率不报（宁可漏报不误报）',
    v.gaps.filter((g) => g.kind === 'order').length === 0, JSON.stringify(v.gaps.map((g) => g.kind)));
  ok('没有 ts 时结构仍闭合 → ok:true', v.ok === true, JSON.stringify(v.gaps));
  ok('没有 ts 时 firstAt/lastAt 是 null（不塞 0 假时间）', v.firstAt === null && v.lastAt === null);
}

/* ══ 8. 三片命名顺序（.2 最老） ═══════════════════════════════ */
const S8 = 'sess-three';
{
  shard(S8, '.2', [rec(S8, 1000, 'turn/start', { msgCount: 1 })]);
  shard(S8, '.1', [rec(S8, 1001, 'step/start', { round: 1 })]);
  shard(S8, '', [rec(S8, 1002, 'turn/end', { outcome: 'done' })]);
  const files = JV.listJournalFiles(S8, D());
  ok('三片按 .2 → .1 → 当前 列出',
    files.length === 3 && files[0].endsWith('.jsonl.2') && files[1].endsWith('.jsonl.1') && files[2].endsWith('.jsonl'),
    files.map((f) => path.basename(f)).join(' → '));
}

/* ══ 9. 空日志 / 不存在的会话 ═════════════════════════════════ */
{
  const EMPTY = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-jv-empty-'));
  const v = JV.verifyJournal('never-existed', { dataDir: EMPTY });
  ok('会话不存在 → ok:true 且 counts 全 0',
    v.ok === true && Object.values(v.counts).every((n) => n === 0) && v.gaps.length === 0,
    JSON.stringify(v.counts));
  ok('会话不存在 → files 为空数组、时间为 null',
    Array.isArray(v.files) && v.files.length === 0 && v.firstAt === null && v.lastAt === null);
  ok('会话不存在 → readJournal 空结果不抛',
    JV.readJournal('never-existed', { dataDir: EMPTY }).events.length === 0);
  ok('空日志的 formatVerify 也含「完整」', JV.formatVerify(v).includes('完整'));
  ok('dataDir 不存在（连 journals 目录都没有）也不抛',
    JV.verifyJournal('x', { dataDir: path.join(EMPTY, 'no-such-sub') }).ok === true);
  try { fs.rmSync(EMPTY, { recursive: true, force: true }); } catch (e) { console.warn('[check] 清临时目录失败：' + e.message); }
}

/* ══ 10. 开关：XIAOYU_JOURNAL_VERIFY=0 → 一律报完整、退 0 ═════ */
{
  process.env[JV.VERIFY_ENV] = '0';
  const v = JV.verifyJournal(S2, D());          // S2 是有缺口的
  ok('开关关掉 → disabled:true 且 ok:true、无缺口',
    v.disabled === true && v.ok === true && v.gaps.length === 0);
  ok('开关关掉 → verdictExitCode 0（不把门禁拖红）', JV.verdictExitCode(v) === 0);
  ok('开关关掉 → formatVerify 说明被关了', JV.formatVerify(v).includes('关闭'));
  delete process.env[JV.VERIFY_ENV];
  ok('开关恢复后立刻重新生效（不缓存）', JV.verifyJournal(S2, D()).ok === false);
}

/* ══ 11. sessionId 消毒：读侧不能钻出 journals 目录 ═══════════ */
{
  const cases = ['../../evil', '..\\..\\evil', 'C:\\Windows\\evil', 'a/b', '..', ''];
  const leaked = cases.filter((c) => {
    const files = JV.listJournalFiles(c, D());
    return files.some((f) => {
      const rel = path.relative(JOURNALS, f);
      return rel.startsWith('..') || path.isAbsolute(rel);
    });
  });
  ok('危险 sessionId 读不到 journals 目录外面', leaked.length === 0, leaked.join(','));
  ok('safeSessionId 与写侧同规则（.. 不原样返回）', JV.safeSessionId('..') !== '..', JV.safeSessionId('..'));
  ok('config.dataDir 确实被 MINI_AGENT_DATA 隔离到临时目录（不是真实 .state）',
    JV.journalDir({}) === JOURNALS, JV.journalDir({}));
}

/* ══ 12. 只读：跑完所有读函数，盘上一个字节都不许变 ═══════════ */
{
  const snap = () => {
    const out = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir).sort()) {
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        if (st.isDirectory()) walk(p);
        else out.push(name + '|' + st.size + '|' + st.mtimeMs);
      }
    };
    walk(DATA);
    return out.join('\n');
  };
  const before = snap();
  for (const sid of [S1, S2, S3, S4, S5, S6, S7, S8]) {
    JV.readJournal(sid, D());
    JV.summarizeJournal(sid, D());
    const v = JV.verifyJournal(sid, D());
    JV.formatVerify(v, { sessionId: sid });
    JV.verdictExitCode(v);
  }
  JV.verifyJournal('never-existed', D());
  const after = snap();
  ok('跑完 read/summarize/verify/format 后文件数、大小、mtime 全不变',
    before === after, before.split('\n').length + ' 个文件');
  ok('期间没有多出任何文件（数据目录内容完全一致）', before.split('\n').length === after.split('\n').length);
}

/* ══ 13. CLI 静态门禁：结构性只读 + 参数齐全 ══════════════════ */
{
  const cliSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'journal-verify.mjs'), 'utf8');
  const imports = (cliSrc.match(/^\s*import\s+[^;]+;/gm) || []).join('\n');
  ok('CLI 没有 import node:fs（结构上就不具备写盘能力）',
    !/node:fs/.test(imports), imports.replace(/\n/g, ' ').slice(0, 120));
  ok('CLI 支持 --all / --json / --limit=N 三个开关',
    /--all/.test(cliSrc) && /--json/.test(cliSrc) && /--limit=/.test(cliSrc));
  ok('CLI 退出码逻辑复用模块（不自己另写一套）', /verdictExitCode/.test(cliSrc));
}

/* ══ 14. 退出码边角：读失败必须 fail-closed ══════════════════ */
{
  ok('fatal 结果 → 退出码 2（不许把「查不了」当绿）', JV.verdictExitCode({ ok: true, gaps: [], counts: {}, fatal: 'boom' }) === 2);
  ok('垃圾入参 → 退出码 2', JV.verdictExitCode(null) === 2 && JV.verdictExitCode(undefined) === 2);
}

/* ── 收尾 ── */
try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { console.warn('[check] 清临时目录失败：' + e.message); }

console.log('');
console.log('影子日志读取侧：' + pass + '/' + (pass + fail) + (fail ? ' 通过，' + fail + ' 条红' : ' 全过'));
for (const b of bad) console.log('  · ' + b);
if (fail) process.exit(1);

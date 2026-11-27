/**
 * 【直播日志·每条事件都必须带编号】—— 门禁
 *
 * ══ 为什么需要这一条 ══
 *
 * 2026-11-26 我去查「两轮并发写同一文件」，顺手统计了一遍落盘的 live 日志：
 * `smvwf26l5ap3c.jsonl` 里 57 条 ev 事件，**54 条没有 seq/rev** ——
 * text 21/21 全无、reasoning 33/34 无，而 tool_end / peer_mail 这些条条都有。
 *
 * 差别在 `appendLiveCacheRaw` 的分支：
 *   · 走「push 新事件」的那支：`ev.seq = ...; ev.rev = ...` → 有编号；
 *   · 走「并进上一条」的那支：只把**数组里那条**补了 rev，返回的原始 ev 从头到尾
 *     没盖过号 → 落盘的是裸事件。
 *
 * 【它骗的不是前端】SSE 增量读的是内存 `events[i].rev`（那条确实有），
 * 所以屏幕没出过问题。它骗的是**来读日志的人**（我自己就被骗了一轮，
 * 一度以为「13195 条事件永远拉不到增量」）。数据本身该自洽 ——
 * 排查时最贵的就是「怀疑一个根本不存在的病」。
 *
 * ══ 验什么 ══
 * ① 源码：`journalLiveEvent` 落盘前有兜底补号，且补不出来时**宁可跳过**；
 * ② 行为（真跑）：造一个真实的 live 缓存，喂一串 text/reasoning 让它们走合并分支，
 *    再把它落盘读回来，逐条断言 `typeof seq === 'number' && typeof rev === 'number'`；
 * ③ 反向守卫：真的注掉兜底 → 合并分支那边的裸事件必须被这条门禁抓到。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('直播日志·编号自洽');

/* 【隔离必须在最前面】任何会落盘的门禁，第一件事是验隔离生效 ——
 * 开关真名是 MINI_AGENT_DATA（XIAOYU_DATA_DIR 只是兼容别名，会刷警告）。 */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-livenum-'));
process.env.MINI_AGENT_DATA = DIR;

const src = fs.readFileSync('src/server.mjs', 'utf8');

/* 【必须剥注释再判】—— 这个坑我踩过一次：注释里就写着 `ev.seq = ...` 当说明，
 * 拿整份源码正则去匹配，注掉真代码照样「通过」，门禁成了摆设。
 * （跟第 17 条同一个教训：内容里出现某个标记，可能是解释这个标记的代码。） */
function stripComments(s) {
  return String(s)
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1'); // 行注释（躲开 http:// 那种）
}
/** 从 `start` 处的函数签名起，按大括号配平截出整个函数体 */
function sliceBlock(s, startToken) {
  const i = s.indexOf(startToken);
  if (i < 0) return '';
  const b = s.indexOf('{', i);
  if (b < 0) return '';
  let depth = 0;
  for (let k = b; k < s.length; k++) {
    const c = s[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return s.slice(i, k + 1); }
  }
  return '';
}

/* ── 一、源码：落盘点有兜底（剥注释后判） ────────────────────── */
{
  const body = stripComments(sliceBlock(src, 'function journalLiveEvent('));
  t.ok('落盘函数里会检查 seq 是不是数字', /typeof\s+_?ev\.seq\s*!==\s*'number'/.test(body),
    body.length + ' 字');
  t.ok('落盘函数里会检查 rev 是不是数字', /typeof\s+_?ev\.rev\s*!==\s*'number'/.test(body));
  /* 【精确到外层那个组合条件】只判「出现过 typeof ... !== 'number'」太松：
   * 把外层整句改成 `if (false)` 注掉兜底，里层那个 `if (typeof _ev.seq !== 'number')`
   * 还在，上面两条照样绿 —— 我就这么被自己骗过一次。所以这里要求
   * **seq 与 rev 用 `||` 连在同一个 if 里**，这才是「兜底真的开着」的样子。 */
  t.ok('兜底的外层条件真的在（seq 与 rev 用 || 连在同一个 if 里）',
    /if\s*\(\s*typeof\s+_?ev\.seq\s*!==\s*'number'\s*\|\|\s*typeof\s+_?ev\.rev\s*!==\s*'number'\s*\)/.test(body));
  /* 补 seq 要靠「它在 events 里的位置」；找不到位置就得放弃落盘 */
  t.ok('找不到位置时宁可跳过（不写无编号的坏数据）',
    /if\s*\(\s*_i\s*<\s*0\s*\)\s*return/.test(body), '必须有 `_i < 0 → return`');
  t.ok('补 seq 用的是事件在 events 里的下标', /seq:\s*_i/.test(body));
  t.ok('补 rev 用的是 live.rev', /rev:\s*Number\(live\.rev\)/.test(body));
}

/* ── 二、源码：合并分支自己也盖号了（双重保险） ──────────────── */
{
  /* 取 `if (_sameKind) {` 那个块，剥注释后判 —— 注释里写着 `ev.seq = ...` 是当说明用的，
   * 不剥就会把「解释」当成「实现」。 */
  const raw = sliceBlock(src, 'if (_sameKind)');
  const body = stripComments(raw);
  t.ok('合并分支会给返回的 ev 盖 seq', /_?ev\.seq\s*=/.test(body), body.length + ' 字');
  t.ok('合并分支会给返回的 ev 盖 rev', /_?ev\.rev\s*=/.test(body));
}

/* ── 三、行为：**真跑源码里那两个函数**，不搞复刻 ────────────── */
{
  /**
   * 【2026-11-27 换掉复刻版·复刻会骗人】
   *
   * 第一版这里是「结构等价的最小复刻」——自己手抄一份合并逻辑，再验那份抄件。
   * 问题：抄件永远是对的，真代码改坏了它也不会红。这跟「只看代码说修好了」没区别。
   *
   * 现在改成：把 `server.mjs` 里的 `journalLiveEvent` / `appendLiveCacheRaw` /
   * `appendLiveCache` **原样抠出来**（按括号配平截整函数），配上最小桩依赖跑。
   * 这样跑的就是线上真代码 —— 它坏了这里必红。
   *
   * 【踩过的坑·空集上的断言永远真】
   * 第一版探针直接调 `appendLiveCacheRaw`，绕过了会落盘的 `appendLiveCache`，
   * 于是落盘 0 条、断言「无编号 0 条」→ 绿得漂亮，其实什么都没验。
   * 所以下面第一条就是**「必须真落到了盘」**，落盘条数不够直接判红。
   */
  function sliceFn(s, token) {
    const i = s.indexOf(token);
    if (i < 0) return '';
    const b = s.indexOf('{', i);
    if (b < 0) return '';
    let depth = 0;
    for (let k = b; k < s.length; k++) {
      if (s[k] === '{') depth++;
      else if (s[k] === '}') { depth--; if (depth === 0) return s.slice(i, k + 1); }
    }
    return '';
  }

  const fJournal = sliceFn(src, 'function journalLiveEvent(');
  const fRaw = sliceFn(src, 'function appendLiveCacheRaw(');
  const fCache = sliceFn(src, 'function appendLiveCache(');
  t.ok('三个函数都从源码里抠出来了（不是复刻）',
    fJournal.length > 300 && fRaw.length > 1000 && fCache.length > 100,
    `journal=${fJournal.length} raw=${fRaw.length} cache=${fCache.length}`);

  /* 最小桩：只补这三个函数用到的外部符号 */
  const STUB = `
const LIVE_MAX_EVENTS = 500;
const LIVE_SOFT_MAX = 400;
const LIVE_CAP_NOTICE_TEXT = '(cap)';
const liveJournalHeads = new WeakSet();
const __OUT = [];
function appendLiveItem() {}
function startLiveJournal() {}
function liveJournalFor(sid) { return sid; }
function __diagAppend(_p, line) { __OUT.push(JSON.parse(line.trim())); }
function maybeNudgeProgress() {}
`;
  const mod = STUB + '\n' + fJournal + '\n' + fRaw + '\n' + fCache + '\n'
    + 'export { appendLiveCache, appendLiveCacheRaw, __OUT };\n';

  const tmpMod = path.join(DIR, 'probe-real.mjs');
  fs.writeFileSync(tmpMod, mod, 'utf8');

  const M = await import(pathToFileURL(tmpMod).href);
  const live = { sessionId: 'probe', events: [], items: [], rev: 0 };
  const fed = [
    { type: 'text', text: 'A' },
    { type: 'text', text: 'B' },            // 合并分支
    { type: 'text', text: 'C' },            // 合并分支
    { type: 'tool_start', id: 'c1', name: 'read_file' },
    { type: 'reasoning', text: 'R1' },
    { type: 'reasoning', text: 'R2' },      // 合并分支
  ];
  /* 走真链路：appendLiveCache（→ 落盘）→ appendLiveCacheRaw */
  const ret = fed.map((e) => M.appendLiveCache(live, e));
  const journal = M.__OUT;

  /* 【先验「真的落盘了」】不然后面全是空集上的漂亮话 */
  t.ok('真的落到了盘（6 条事件 → 6 条日志，不是空集）', journal.length === 6,
    '实际 ' + journal.length + ' 条');

  const bad = journal.filter((o) => !(o && o.ev
    && typeof o.ev.seq === 'number' && typeof o.ev.rev === 'number'));
  t.ok('落盘的每一条都有数字 seq 和 rev（真代码跑出来的）', bad.length === 0,
    bad.length ? bad.map((o) => (o.ev && o.ev.type) + ':seq=' + (o.ev && o.ev.seq)).join(' ') : '6/6');

  const texts = journal.filter((o) => o.ev.type === 'text').map((o) => o.ev);
  t.ok('合并分支那两条（B/C）也带编号，不再吐裸事件',
    texts.length === 3 && texts.every((e) => typeof e.seq === 'number'),
    texts.map((e) => `seq=${e.seq},rev=${e.rev}`).join(' '));
  t.ok('三条 text 的 seq 相同（它们表达同一条累积事件）',
    texts.length === 3 && new Set(texts.map((e) => e.seq)).size === 1,
    texts.map((e) => e.seq).join(','));
  t.ok('rev 严格递增（增量游标靠它推进）',
    journal.every((o, i) => i === 0 || o.ev.rev > journal[i - 1].ev.rev),
    journal.map((o) => o.ev.rev).join(','));

  /* 返回值这条路也要有号（它是 journalLiveEvent 的入参） */
  const okRet = ret.filter(Boolean);
  t.ok('函数返回的每个 ev 也都带号（落盘取的正是它）',
    okRet.length === 6 && okRet.every((e) => typeof e.seq === 'number' && typeof e.rev === 'number'),
    okRet.length + ' 个返回，' + okRet.filter((e) => typeof e.seq === 'number').length + ' 个有 seq');
}

/* ── 四、真数据体检：生效目录里最近那份日志 ──────────────────── */
{
  /* 只读不写。老日志本来就有裸事件（修好之前写下的），所以这里**不断言全过**，
   * 只把比例打出来当参考 —— 断言它反而会永远红，那种门禁没意义。 */
  const liveDir = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'live');
  if (!fs.existsSync(liveDir)) {
    t.skip('生效目录里没有直播日志（跳过真数据体检）');
  } else {
    const files = fs.readdirSync(liveDir).filter((f) => f.endsWith('.jsonl'));
    let tot = 0;
    let noNum = 0;
    for (const f of files) {
      const raw = fs.readFileSync(path.join(liveDir, f), 'utf8');
      for (const l of raw.split(/\r?\n/)) {
        if (!l.trim()) continue;
        let o = null;
        try { o = JSON.parse(l); } catch { continue; }
        if (!o || o.k !== 'ev' || !o.ev) continue;
        tot++;
        if (typeof o.ev.seq !== 'number' && typeof o.ev.rev !== 'number') noNum++;
      }
    }
    console.log('    · 现存日志 ' + files.length + ' 份 / ' + tot + ' 条 ev，其中无编号 ' + noNum
      + '（修好之前写下的，属历史遗留）');
    t.ok('体检跑得通（不断言归零，只做可见性）', true);
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

t.done();

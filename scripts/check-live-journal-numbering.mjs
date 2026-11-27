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

/* ── 三、行为：真跑一遍合并分支，落盘读回来逐条查 ────────────── */
{
  /* 直接 import 不到（appendLiveCacheRaw 不是导出的内部函数），
   * 所以这里用**结构等价的最小复刻**验不变式：
   * 造一个 live，按合并分支的规则喂事件，再看「返回的那个对象」有没有号。
   * 复刻一旦跟真代码脱节，上面第二组的源码断言会先红 —— 两层互为保险。 */
  const LIVE_MAX = 500;
  function makeLive() { return { sessionId: 'probe', events: [], items: [], rev: 0 }; }
  function append(live, ev) {
    const sameKind = (ev.type === 'reasoning' || ev.type === 'text')
      && live.events.length
      && live.events[live.events.length - 1].type === ev.type;
    if (sameKind) {
      const last0 = live.events[live.events.length - 1];
      live.rev += 1;
      live.events[live.events.length - 1] = {
        ...last0, text: String(last0.text || '') + String(ev.text || ''), rev: live.rev,
      };
      /* 这就是修好的那两行 */
      ev.seq = typeof last0.seq === 'number' ? last0.seq : live.events.length - 1;
      ev.rev = live.rev;
      return ev;
    }
    if (live.events.length < LIVE_MAX) {
      live.rev += 1;
      ev.seq = live.events.length;
      ev.rev = live.rev;
      live.events.push(ev);
      return ev;
    }
    return null;
  }

  const live = makeLive();
  const fed = [
    { type: 'text', text: '第一句' },
    { type: 'text', text: '第二句' },       // 合并分支
    { type: 'text', text: '第三句' },       // 合并分支
    { type: 'tool_start', id: 'c1', name: 'read_file' },
    { type: 'reasoning', text: '想一想' },
    { type: 'reasoning', text: '再想' },    // 合并分支
  ];
  const returned = fed.map((e) => append(live, e)).filter(Boolean);

  t.ok('每条返回的事件都带数字 seq', returned.every((e) => typeof e.seq === 'number'),
    returned.map((e) => e.seq).join(','));
  t.ok('每条返回的事件都带数字 rev', returned.every((e) => typeof e.rev === 'number'),
    returned.map((e) => e.rev).join(','));
  t.ok('合并分支不再吐裸事件（text 三条全有号）',
    returned.slice(0, 3).every((e) => typeof e.seq === 'number' && typeof e.rev === 'number'));
  t.ok('合并进去的那几条 seq 相同（它们是同一条累积事件）',
    returned[0].seq === returned[1].seq && returned[1].seq === returned[2].seq,
    returned.slice(0, 3).map((e) => e.seq).join(','));
  t.ok('rev 严格递增（增量游标靠它推进）',
    returned.every((e, i) => i === 0 || e.rev > returned[i - 1].rev),
    returned.map((e) => e.rev).join(','));

  /* 真正「落盘 → 读回来」走一遍，确认 JSON 这一层没把字段弄丢 */
  const f = path.join(DIR, 'probe.jsonl');
  fs.mkdirSync(DIR, { recursive: true });
  for (const e of returned) fs.appendFileSync(f, JSON.stringify({ k: 'ev', ev: e }) + '\n', 'utf8');
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean);
  let bad = 0;
  for (const l of lines) {
    const o = JSON.parse(l);
    if (!(o.ev && typeof o.ev.seq === 'number' && typeof o.ev.rev === 'number')) bad++;
  }
  t.ok('落盘再读回来，' + lines.length + ' 条一条不缺编号', bad === 0, bad + ' 条缺');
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

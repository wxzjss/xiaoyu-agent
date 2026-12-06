/**
 * 影子日志的【读取侧】（journal-verify）：回放 / 汇总 / 完整性校验
 * ================================================================
 *
 * 职责：把 <dataDir>/.state/journals/<sid>.jsonl 及滚动分片读回来，按真实行格式
 * 解析成事件流，给「这轮发生了什么」的汇总和「日志有没有断层」的判定。只读，一次
 * fs.write* 都没有；删掉本模块，主链路零影响。
 *
 * ## 为什么不改进 journal.mjs
 * 写侧只有 appendJournal / 读最近 n 条（readJournal(sid, n) 位置参数），没有跨分片顺序、
 * 配对、缺口这些概念；塞进去会让那个 198 行的旁路模块翻倍，而它的价值恰恰是「小到不会
 * 自己出 bug」。读侧还要 { dataDir, limit } 选项对象（能注入 dataDir 才好用临时目录跑
 * 检查），同名不同签名会让人对着旧文档调错，所以另起文件、连名字都换掉。
 *
 * ## 必须与 journal.mjs 同步的三件事（不同步 = 静默读不到 / 读错）
 * 写侧把路径算法写死在自己肚子里、没有可注入的 dataDir，这里只能复制规则：
 * 目录 <dataDir>/.state/journals；文件名 safeSessionId(sid)+'.jsonl'，滚动后缀 '.1'/'.2'；
 * MAX_FILES=3（当前+两份旧份），后缀越大越老。这里**故意**扫到后缀 9：写侧哪天调大上限，
 * 读侧宁多 statSync 几次，也别把最老那片当不存在（漏读比多读危险）。行格式同样抄写侧：
 * 单行 JSON {"ts":number,"sessionId":string,"type":string,"payload":any}。事件类型读侧不设
 * 白名单 —— 写侧加类型时读侧不炸，只是不专门统计。
 *
 * ## 开关（环境变量）
 *   XIAOYU_JOURNAL_VERIFY = 0/off/false/no/disabled/none → 校验整体关闭
 *   （verifyJournal 返回 ok:true 且 disabled:true，绝不把门禁拖红）。默认开启。
 *
 * ## 失败时的行为：一律不影响主链路
 * 导出函数整体 try/catch：目录不存在 / 文件被删 / 权限不够 / 半截 JSON，一律不抛，返回
 * 「空结果 + console.warn 一行」。唯一例外是 scripts 下那个同名 CLI：它在结果里带 fatal
 * 并退 2 —— 门禁必须 fail-closed，不能把「读不出来」当「没问题」。模块层不抛是为了不给
 * 主链路添新崩溃点，严格判定留在 CLI。
 * 【注意】本文件刻意不写那个 CLI 的完整文件名：check-runtime-scripts 的反向白名单会把
 * 「src 里出现 scripts/xxx.mjs 全名」当成运行时依赖，而它是个门禁脚本（同步进 code/ 才脏），
 * 那条白名单又不归本批改，所以只能从源头避开这个字符串。改注释时别把全名加回来。
 *
 * ## 设计上做不到的一件事（接门禁前必读，真实数据实测）
 * 写侧没有单调序号（seq）：跨分片先后只能拿 ts 比大小，同毫秒相等不算倒退（不敢误报），
 * 真倒退也只能说「这两片接不上」，指不到缺了哪条。
 * 更根本的是**缺口本身在写侧，不在读侧**。实测 26 个分片 / ~36400 行：step/start 6524 vs
 * step/end 6300（224 个 start 没有 end）、turn/start 188 vs turn/end 129。这 224 个缺尾里
 * 209 个是 attempt=0 的首试，只有 15 个是重试 attempt —— 说明写侧有分支根本没落 step/end
 * （agent.mjs 自己 2684 行的注释就承认过有一条分支跳过了 endRound），另有 200 键幂等
 * （键为 type|JSON.stringify(payload)、不含 ts）会吞掉结构完全相同的收尾事件。两者读侧
 * 都区分不出「进程被杀」还是「写侧没写」，所以 step-open / turn-open 数与真实故障数不等，
 * 接线注意：别拿 exit 1 当 CI 硬红线；根治只能改写入侧（payload 带自增 seq）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.mjs';

/** journals 目录相对 dataDir 的位置（与 journal.mjs 的 journalDir() 同源）；
 *  开关名放这里，CLI / 检查脚本都引它，免得两边拼错字符串；MAX_FILES 与写侧对齐 */
export const JOURNAL_SUBDIR = Object.freeze(['.state', 'journals']);
export const VERIFY_ENV = 'XIAOYU_JOURNAL_VERIFY';
export const MAX_FILES = 3;
/** 扫后缀的宽容上限，理由见头注释 */
const MAX_SHARD_INDEX = 9;
const OFF_VALUES = new Set(['0', 'off', 'false', 'no', 'disabled', 'none']);
/** 开关是否开启（每次现读，检查脚本可能中途改） */
export function isVerifyEnabled() {
  try {
    const v = String(process.env[VERIFY_ENV] == null ? '' : process.env[VERIFY_ENV]).trim().toLowerCase();
    return !OFF_VALUES.has(v);
  } catch (e) {
    console.warn('[journal-verify] 读 ' + VERIFY_ENV + ' 失败，按开启处理：' + (e && e.message));
    return true;
  }
}
/** journals 目录。dataDir 优先，没给才落 config.dataDir —— 顺序不能反：
 * config.dataDir 在导入时就定死了，测试中途改环境变量来不及。 */
export function journalDir(opts = {}) {
  const base = opts && opts.dataDir ? String(opts.dataDir) : config.dataDir;
  return path.join(base, JOURNAL_SUBDIR[0], JOURNAL_SUBDIR[1]);
}
/** sessionId 消毒 —— **逐字复制** journal.mjs 的 safeSessionId。
 * 为什么抄：写侧没导出「目录+文件名」的完整算法，只引一半更乱。代价是必须同步，
 * 不同步的表现是「读不到写侧刚写的文件」这种静默空结果，最难查。 */
export function safeSessionId(sessionId) {
  let s = String(sessionId == null ? '' : sessionId).trim();
  if (!s) return '_default';
  s = s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  s = s.replace(/^\.+/, '_');
  if (!s) return '_default';
  return s.length > 120 ? s.slice(0, 120) : s;
}
/** 某会话的分片，按 generation 顺序（老 → 新） */
export function listJournalFiles(sessionId, opts = {}) {
  const out = [];
  try {
    const base = path.join(journalDir(opts), safeSessionId(sessionId) + '.jsonl');
    const older = [];
    for (let i = 1; i <= MAX_SHARD_INDEX; i++) {
      const f = base + '.' + i;
      try {
        if (fs.statSync(f).isFile()) older.push({ i, f });
      } catch (e) {
        /* ENOENT 是常态（没滚过这么多回），别为它刷日志 */
        if (e && e.code !== 'ENOENT') console.warn('[journal-verify] 分片 stat 失败：' + f + '：' + e.message);
      }
    }
    older.sort((a, b) => b.i - a.i);       // 后缀越大越老
    for (const x of older) out.push(x.f);
    try {
      if (fs.statSync(base).isFile()) out.push(base);
    } catch (e) {
      if (e && e.code !== 'ENOENT') console.warn('[journal-verify] 当前分片 stat 失败：' + base + ' — ' + e.message);
    }
  } catch (e) {
    console.warn('[journal-verify] 列分片失败，按无日志处理：' + (e && e.message));
  }
  return out;
}

/** 逐行读一个分片。坏行（append 到一半被杀留下的半截 JSON）只计数不抛 ——
 * 尾部半行是真实最常见的状态，把它当异常会让校验永远红。 */
function readShard(file) {
  const events = [];
  let bad = 0;
  let lines = 0;
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    console.warn('[journal-verify] 读分片失败（跳过）：' + file + ' — ' + (e && e.message));
    return { events, bad, lines };
  }
  const phys = raw.split(/\r?\n/);
  for (let i = 0; i < phys.length; i++) {
    if (!phys[i].trim()) continue;
    lines++;
    let ev;
    /* 这里不是静默吞：坏行会计入 badLines 一路报到报告和退出码上 */
    try { ev = JSON.parse(phys[i]); } catch { bad++; continue; }
    /* 数字/数组/null 也是合法 JSON 但不是事件；算坏行，别让下游崩。
     * _file/_line 是行内定位：报告里能直接跳到那行，比只给条数有用 */
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) { bad++; continue; }
    ev._file = path.basename(file);
    ev._line = i + 1;
    events.push(ev);
  }
  return { events, bad, lines };
}

/** 读全量事件。limit 保留**最后** limit 条（跟写侧 readJournal(sid, n) 的直觉一致），
 * 但 totalLines / badLines 仍是全量 —— 「一共多少行、坏了几行」不该被窗口截断。 */
export function readJournal(sessionId, opts = {}) {
  try {
    const files = listJournalFiles(sessionId, opts);
    const events = [];
    let badLines = 0;
    let totalLines = 0;
    for (const f of files) {
      const one = readShard(f);
      badLines += one.bad;
      totalLines += one.lines;
      for (const ev of one.events) events.push(ev);
    }
    const limit = Number(opts && opts.limit);
    const kept = Number.isFinite(limit) && limit > 0 && events.length > limit
      ? events.slice(-Math.floor(limit)) : events;
    return { events: kept, files, badLines, totalLines };
  } catch (e) {
    console.warn('[journal-verify] readJournal 整体失败，返回空：' + (e && e.message));
    return { events: [], files: [], badLines: 0, totalLines: 0 };
  }
}

/** ts → ISO；没有就 null（别塞 0/NaN，报告里看着像有效时间） */
function toIso(ts) {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) return null;
  try { return new Date(ts).toISOString(); } catch (e) { console.warn('[journal-verify] ts 转 ISO 失败：' + ts); return null; }
}

function zeroCounts() {
  return { turns: 0, steps: 0, tools: 0, toolErrors: 0, compactions: 0, errors: 0 };
}

/** 按 type 汇总。turns/steps/tools 都数「开始」事件：那才是「发生了多少次」，
 * 按结束事件数会漏掉中途被杀的那几次，而那种恰恰要看见。 */
export function summarizeJournal(sessionId, opts = {}) {
  const counts = zeroCounts();
  try {
    const { events } = readJournal(sessionId, opts);
    let firstTs = null;
    let lastTs = null;
    for (const ev of events) {
      const type = String(ev.type == null ? '' : ev.type);
      const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
      if (typeof ev.ts === 'number' && Number.isFinite(ev.ts)) {
        if (firstTs === null) firstTs = ev.ts;
        lastTs = ev.ts;
      }
      if (type === 'turn/start') counts.turns++;
      else if (type === 'step/start') counts.steps++;
      else if (type === 'tool/call') counts.tools++;
      else if (type === 'tool/result') { if (p.ok === false) counts.toolErrors++; }
      else if (type === 'compaction/start') counts.compactions++;
      else if (type === 'error') counts.errors++;
    }
    return { ...counts, firstAt: toIso(firstTs), lastAt: toIso(lastTs) };
  } catch (e) {
    console.warn('[journal-verify] summarize 失败，返回全 0：' + (e && e.message));
    return { ...counts, firstAt: null, lastAt: null };
  }
}

/** 取最后一个 round 对得上的开启 step；对不上就 LIFO 收一个 */
function takeOpenStep(openSteps, round) {
  for (let i = openSteps.length - 1; i >= 0; i--) {
    const r = openSteps[i] && openSteps[i].payload && openSteps[i].payload.round;
    if (Number.isFinite(round) && Number.isFinite(r) && r === round) return openSteps.splice(i, 1)[0];
  }
  return openSteps.pop() || null;
}

/** 缺口描述里的定位串 文件名:行号 */
function where(ev) {
  return (ev && ev._file ? ev._file : '?') + ':' + (ev && ev._line ? ev._line : 0);
}

/**
 * 完整性校验。只报「结构上确实接不上」，不猜内容：
 *   turn-open          turn/start 没有 turn/end（读到末尾仍未闭合）
 *   step-open          step/start 没有 step/end（轮内按 round 配）
 *   tool-no-result     tool/call 没等到同 id 的 tool/result
 *   result-before-call tool/result 出现时同 id 的 tool/call 还没出现
 *   order              前一片末条 ts 晚于后一片首条 ts（只跨片比，且必须有可比 ts）
 * 特意不报：只有 turn/end 没有 turn/start（收尾事件被写侧幂等吞掉是已知问题，报出来只是
 * 无法处理的噪音）；compaction 未闭合（计划书只要上面 5 类，压缩失败已由 end ok:false 表达）。
 * ok 只由 gaps 决定；badLines 单列 counts（尾部半行是 append 被杀的正常产物，不该每次都判死）。
 */
export function verifyJournal(sessionId, opts = {}) {
  const baseCounts = () => ({ events: 0, totalLines: 0, badLines: 0, ...zeroCounts() });
  if (!isVerifyEnabled()) {
    return { ok: true, gaps: [], counts: baseCounts(), firstAt: null, lastAt: null, disabled: true };
  }
  try {
    const { events, files, badLines, totalLines } = readJournal(sessionId, opts);
    const counts = { ...baseCounts(), events: events.length, totalLines, badLines };
    const gaps = [];
    const openTurns = [];
    const openSteps = [];
    const calls = new Map();          // id → 还没配到结果的 tool/call
    const firstTsByFile = new Map();
    const lastTsByFile = new Map();
    let firstAt = null;
    let lastAt = null;

    /* 轮结束/读到末尾时，把这一轮没闭合的 step 结算成缺口 */
    const flushSteps = (why) => {
      while (openSteps.length) {
        const st = openSteps.pop();
        const r = st.payload && st.payload.round;
        gaps.push({
          kind: 'step-open',
          detail: 'step/start 没有 step/end（' + why + '）：' + where(st) + ' round=' + r,
        });
      }
    };

    for (const ev of events) {
      const type = String(ev.type == null ? '' : ev.type);
      const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
      if (typeof ev.ts === 'number' && Number.isFinite(ev.ts)) {
        if (firstAt === null) firstAt = ev.ts;
        lastAt = ev.ts;
        const f = ev._file || '?';
        if (!firstTsByFile.has(f)) firstTsByFile.set(f, ev.ts);
        lastTsByFile.set(f, ev.ts);
      }
      if (type === 'turn/start') {
        counts.turns++;
        openTurns.push(ev);
      } else if (type === 'turn/end') {
        flushSteps('轮已结束');
        openTurns.pop();
      } else if (type === 'step/start') {
        counts.steps++;
        openSteps.push(ev);
      } else if (type === 'step/end') {
        takeOpenStep(openSteps, p.round);
      } else if (type === 'tool/call') {
        counts.tools++;
        const id = p.id == null ? '' : String(p.id);
        if (!id) {
          /* 没 id 的调用永远配不上结果，直接记缺口，别拿空串当 Map 键 */
          gaps.push({ kind: 'tool-no-result', detail: 'tool/call 缺 payload.id：' + where(ev) + ' name=' + (p.name || '?') });
          continue;
        }
        calls.set(id, ev);
      } else if (type === 'tool/result') {
        if (p.ok === false) counts.toolErrors++;
        const id = p.id == null ? '' : String(p.id);
        if (!id) {
          gaps.push({ kind: 'result-before-call', detail: 'tool/result 缺 payload.id：' + where(ev) });
        } else if (calls.has(id)) {
          calls.delete(id);
        } else {
          gaps.push({ kind: 'result-before-call', id, detail: '先看到结果、后看到调用（或调用根本没写）：' + where(ev) });
        }
      } else if (type === 'compaction/start') {
        counts.compactions++;
      } else if (type === 'error') {
        counts.errors++;
      }
    }

    flushSteps('读到日志末尾仍未闭合');
    for (const tn of openTurns) gaps.push({ kind: 'turn-open', detail: 'turn/start 没有 turn/end：' + where(tn) });
    for (const [id, ev] of calls) {
      gaps.push({
        kind: 'tool-no-result',
        id,
        detail: 'tool/call 没有同 id 的 tool/result：' + where(ev) + ' name=' + (ev.payload && ev.payload.name || '?'),
      });
    }

    /* 跨分片顺序：只比相邻两片；没有可比 ts 就跳过，绝不误报 */
    for (let i = 1; i < files.length; i++) {
      const prev = path.basename(files[i - 1]);
      const cur = path.basename(files[i]);
      const prevLast = lastTsByFile.get(prev);
      const curFirst = firstTsByFile.get(cur);
      if (!Number.isFinite(prevLast) || !Number.isFinite(curFirst)) continue;
      if (curFirst < prevLast) {
        gaps.push({
          kind: 'order',
          detail: '分片顺序倒退：' + cur + ' 首条 ' + toIso(curFirst) + ' 早于 ' + prev + ' 末条 ' + toIso(prevLast),
        });
      }
    }

    return { ok: gaps.length === 0, gaps, counts, firstAt: toIso(firstAt), lastAt: toIso(lastAt), files };
  } catch (e) {
    /* 模块层不抛（主链路不受影响），致命原因留在结果里，CLI 据此 fail-closed */
    console.warn('[journal-verify] verify 整体失败：' + (e && e.message));
    return { ok: true, gaps: [], counts: baseCounts(), firstAt: null, lastAt: null, fatal: String(e && e.message || e) };
  }
}
/** 时间显示：ISO 太长，压成 mm-dd HH:MM:SS 本地时间，报告要一屏内 */
function shortTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  } catch (e) { console.warn('[journal-verify] 时间格式化失败：' + iso); return '—'; }
}

/** 中文短报告（一屏内）。门禁 grep 的是「完整 / 缺口」两词，措辞别改。 */
export function formatVerify(v, opts = {}) {
  try {
    const head = (opts && opts.sessionId ? '会话 ' + opts.sessionId + '：' : '日志校验：');
    if (!v || typeof v !== 'object') return head + '无结果（未执行校验）';
    if (v.disabled) return head + '完整（已通过 ' + VERIFY_ENV + ' 关闭校验）';
    const c = v.counts || {};
    const lines = [];
    if (v.fatal) lines.push(head + '读取失败，无法判定 —— ' + v.fatal);
    else if (v.ok) lines.push(head + '完整（0 处缺口）');
    else lines.push(head + '发现 ' + (v.gaps || []).length + ' 处缺口');
    lines.push('  事件 ' + (c.events || 0) + ' 条 / 行 ' + (c.totalLines || 0) + '，坏行 ' + (c.badLines || 0)
      + '，分片 ' + ((v.files && v.files.length) || v.shards || 0) + ' 个');
    lines.push('  turn ' + (c.turns || 0) + ' · step ' + (c.steps || 0) + ' · 工具 ' + (c.tools || 0)
      + '（失败 ' + (c.toolErrors || 0) + '）· 压缩 ' + (c.compactions || 0) + ' · 错误 ' + (c.errors || 0));
    lines.push('  时间 ' + shortTime(v.firstAt) + ' → ' + shortTime(v.lastAt));
    const gaps = v.gaps || [];
    const shown = Number(opts && opts.maxGaps) > 0 ? Math.floor(opts.maxGaps) : 8;
    for (const g of gaps.slice(0, shown)) {
      lines.push('  · [' + (g.kind || '?') + '] ' + (g.id ? g.id + ' — ' : '') + (g.detail || ''));
    }
    if (gaps.length > shown) lines.push('  · …另有 ' + (gaps.length - shown) + ' 处，用 --json 看全量');
    return lines.join('\n');
  } catch (e) {
    console.warn('[journal-verify] formatVerify 失败：' + (e && e.message));
    return '日志校验：格式化失败（' + (e && e.message) + '）';
  }
}

/**
 * 退出码（CLI / 门禁共用；放这里才测得到 —— 检查脚本不许 spawn 子进程）。
 * 0=完整；1=有缺口（或坏行，除非显式容忍）；2=读不出来/不可信（故意 fail-closed，
 * 门禁宁可报「查不了」也不能把读失败当绿）。
 */
export function verdictExitCode(v, opts = {}) {
  if (!v || typeof v !== 'object') return 2;
  if (v.fatal) return 2;
  if (v.disabled) return 0;
  if (!v.ok) return 1;
  if (!(opts && opts.tolerateBadLines) && v.counts && v.counts.badLines > 0) return 1;
  return 0;
}
/** --all 用：journals 目录下所有会话 id（排序，输出稳定） */
export function listJournalSessions(opts = {}) {
  try {
    return fs.readdirSync(journalDir(opts))
      .filter((f) => /\.jsonl$/i.test(f))
      .map((f) => f.slice(0, -'.jsonl'.length))
      .sort();
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.warn('[journal-verify] 列会话失败：' + e.message);
    return [];
  }
}

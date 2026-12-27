/**
 * 读文件分流：小文件直接读，大文件分块派子 Agent 读完再汇报。
 *
 * 【2026-12-28 主人要求】
 *   「要求读文件，小文件可以直接读取，大文件按程度分一个或多个子Agent读取后总结汇报给主智能体。」
 *
 * 病根（前几轮反复踩到）：read_file 一次只回一页（READ_PAGE_MAX=16000 字），
 * 大文件就变成主智能体自己一页一页翻 —— 每翻一页都是一整段原文进主上下文，
 * 翻到第五页上下文就满了，接着被压缩、忘了前面读过什么，再从头猜 offset 重读
 * （见 read-track.mjs 顶部 smwcwq8lbz3ly 那 12 次乱序重读）。
 *
 * 现在按文件大小分档：
 *   · ≤ 一页（READ_PAGE_MAX 字）→ 小文件，read_file 照旧直接给原文，不动。
 *   · > 一页 → 大文件，不把原文往主上下文里倒；按页切成连续块，
 *     派 1 个（≤3 页）或最多 MAX_WORKERS 个子 Agent，各自读自己那一段，
 *     只把「这一段讲了什么」的摘要汇报回来。主智能体拿到的是摘要，不是原文。
 *
 * 边界：
 *   · 子 Agent 自己读时用 read_file 带 offset/limit —— 带 offset/limit 是「我要原文这一段」，
 *     read_file 那边不会再分流（防无限套娃）；另外这里也查 subagentDepth()，子 Agent 内不触发。
 *   · 显式传 offset 或 limit 的调用 = 主智能体明确要原文某一段，照旧直读，不分流。
 *   · 环境变量 READ_SPLIT=0 可整体关掉（退回旧的一页一页读）。
 *   · 分流失败（子 Agent 全没起来 / 全超时）→ 返回 ok:false，read_file 退回正常分页，不影响可用性。
 */
import { noteReadRange } from './read-track.mjs';

/** 门禁注入用：替掉真正的 runSubagent，别让检查脚本真去调模型。 */
let _testRunner = null;
export function __setSplitRunnerForTest(fn) { _testRunner = typeof fn === 'function' ? fn : null; }
export function __resetSplitRunnerForTest() { _testRunner = null; }

/** 一次派几个子 Agent 的上限。再多就是抢资源，也快不了。 */
export const MAX_WORKERS = 6;
/** 页数不超过这个数就只派 1 个子 Agent 顺序读完（没必要为两三页开一排）。 */
export const SINGLE_WORKER_PAGES = 3;
/** 单个子 Agent 回传的摘要上限（字）—— 子 Agent 容易写长篇，主上下文吃不下。 */
export const REPORT_LIMIT = 6000;
/** 单个子 Agent 的轮数上限基数（按它要读的页数再加）。 */
const ROUNDS_BASE = 8;
/** 单个子 Agent 的超时（毫秒）。 */
const TIMEOUT_MS = 300_000;

/**
 * 把 total 字的文件按 pageMax 切成连续块，决定派几个子 Agent、每个读哪段。
 * 纯函数，方便门禁直接验。
 *
 * @returns {{needed:boolean, pages:number, workers:Array<{index:number,start:number,end:number,fromPage:number,toPage:number}>}}
 */
export function planReadSplit(total, pageMax = 16000) {
  const T = Math.max(0, Math.floor(Number(total) || 0));
  const P = Math.max(1, Math.floor(Number(pageMax) || 16000));
  const pages = Math.max(1, Math.ceil(T / P));
  if (T <= P) return { needed: false, pages, workers: [] };
  const n = pages <= SINGLE_WORKER_PAGES ? 1 : Math.min(MAX_WORKERS, pages);
  const base = Math.floor(pages / n);
  const rem = pages % n;
  const workers = [];
  let p = 0;
  for (let i = 0; i < n; i++) {
    const cnt = base + (i < rem ? 1 : 0);
    const start = p * P;
    const end = Math.min(T, (p + cnt) * P);
    workers.push({ index: i + 1, start, end, fromPage: p + 1, toPage: p + cnt });
    p += cnt;
  }
  return { needed: true, pages, workers };
}

/** 给某个子 Agent 的派活原文。写清读哪一段、怎么读、交什么。 */
export function buildSplitTask({ path, total, w, pageMax = 16000 }) {
  const span = w.end - w.start;
  const pagesInSpan = Math.max(1, Math.ceil(span / pageMax));
  const readHint = pagesInSpan === 1
    ? `用 read_file 读它，参数 path="${path}"、offset=${w.start}、limit=${span}（一次读完这一段）。`
    : `用 read_file 读它，参数 path="${path}"，从 offset=${w.start} 开始、每次 limit=${pageMax}，依次把 offset 往后加 ${pageMax}，直到把第 ${w.start}~${w.end} 字全部读完（共 ${pagesInSpan} 次）。不要读这一段以外的内容。`;
  return [
    `请读文件「${path}」（全文共 ${total} 字），你只负责其中第 ${w.start}~${w.end} 字这一段（第 ${w.fromPage}~${w.toPage} 页）。`,
    readHint,
    '',
    '读完后把这一段**总结汇报**给派你干活的主智能体，要求：',
    '1. 这一段讲了什么（结构 / 主题 / 要点，按顺序列）',
    '2. 关键事实、数字、结论、代码里的函数名/接口名等一眼要用的信息，照原文准确写，别改数',
    '3. 原文里最要紧的原句，可以短引用（每处不超过 80 字）',
    '4. 如果这一段读不了 / 有乱码 / 有省略，照实说哪一段没读到',
    `5. 只交摘要，别贴大段原文；整份汇报控制在 1500 字以内。`,
  ].join('\n');
}

/**
 * 分流读大文件：派子 Agent 分块读，汇总它们的汇报。
 *
 * @param {object} o
 * @param {string} o.abs      绝对路径（给子 Agent 用）
 * @param {string} o.path     原始路径（展示用）
 * @param {number} o.total    全文总字数
 * @param {string} o.sid      主会话 id
 * @param {AbortSignal} [o.signal]
 * @param {Function} [o.push] 事件推送（界面上的子任务卡）
 * @param {number} [o.pageMax]
 * @param {Function} [o.runner] 默认走 subagent.mjs 的 runSubagent；门禁可注入假实现
 * @returns {Promise<{ok:boolean, text:string, workers:number}>}
 */
export async function splitReadWithSubagents({
  abs, path, total, sid = '', signal = null, push = null, pageMax = 16000, runner = null,
}) {
  const plan = planReadSplit(total, pageMax);
  if (!plan.needed) return { ok: false, text: '', workers: 0 };

  let run = runner || _testRunner;
  if (typeof run !== 'function') {
    const mod = await import('./subagent.mjs');
    run = mod.runSubagent;
  }
  if (typeof run !== 'function') return { ok: false, text: '', workers: 0 };

  const tag = 'readsplit-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  const pushEv = (kind, text, extra) => {
    if (typeof push !== 'function') return;
    try { push(Object.assign({ type: 'worker', kind, text: String(text || '') }, extra || {})); } catch {}
  };

  const jobs = plan.workers.map((w) => {
    const nick = '读-' + w.index;
    const wid = tag + '-' + w.index;
    const task = buildSplitTask({ path: abs, total, w, pageMax });
    return (async () => {
      pushEv('start', `读第 ${w.start}~${w.end} 字（第 ${w.fromPage}~${w.toPage} 页）`, {
        wid, name: nick, startedAt: Date.now(),
      });
      const maxRounds = ROUNDS_BASE + Math.max(1, w.toPage - w.fromPage + 1) * 3;
      let r = null;
      try {
        r = await run({
          task,
          name: nick,
          sessionId: sid,
          maxRounds,
          timeoutMs: TIMEOUT_MS,
          allowWrite: false,
          signal: signal || undefined,
          onProgress: (line) => pushEv('step', line, { wid, name: nick }),
          onToolStep: (st) => pushEv('toolstep', '', { wid, name: nick, meta: st }),
        });
      } catch (e) {
        r = { ok: false, text: '子智能体没起来：' + String(e?.message ?? e) };
      }
      const raw = String(r?.text || '').trim();
      const okW = r?.ok !== false && !!raw;
      pushEv('end', '', {
        wid, name: nick, status: okW ? 'ok' : 'err', note: raw.slice(0, 400), endedAt: Date.now(),
      });
      return { w, nick, ok: okW, text: raw };
    })();
  });

  let results;
  try {
    results = await Promise.all(jobs);
  } catch (e) {
    return { ok: false, text: '', workers: plan.workers.length };
  }

  const good = results.filter((x) => x.ok);
  if (!good.length) return { ok: false, text: '', workers: plan.workers.length };

  // 记成「整份已读」：主智能体已经拿到摘要，进度页脚别再催她从头翻
  try { if (sid) noteReadRange(sid, path, 0, total, total); } catch {}

  const parts = results.map((x) => {
    const span = `第 ${x.w.start}~${x.w.end} 字（第 ${x.w.fromPage}~${x.w.toPage} 页）`;
    if (!x.ok) {
      return `【${x.nick}｜${span}】没读成：${x.text ? x.text.slice(0, 300) : '（它没交汇报）'}`;
    }
    const t = x.text.length > REPORT_LIMIT
      ? x.text.slice(0, REPORT_LIMIT) + `\n…（这段摘要太长，截到 ${REPORT_LIMIT} 字）`
      : x.text;
    return `【${x.nick}｜${span}】\n${t}`;
  });

  const head = `[已读完并汇总：${path}（全文 ${total} 字，共 ${plan.pages} 页），由 ${plan.workers.length} 个子 Agent 分块读取后汇报。`
    + `这里给的是摘要；要看原文某一段，用 read_file 带 offset/limit 直接读那一段。]`;

  return {
    ok: true,
    workers: plan.workers.length,
    text: head + '\n\n' + parts.join('\n\n'),
  };
}

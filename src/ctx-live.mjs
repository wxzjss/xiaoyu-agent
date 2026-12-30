/* 上下文实况 —— 让 AI 每一轮都看得见「现在用了多少 token / 这个模型窗口多大 / 已经压过几次」。
 *
 * 【为什么单独一个模块，不塞进 agent.mjs】
 * agent.mjs 已经 3700 行。这块要能被门禁单独 import 出来验，不能绑在 3 万行的
 * 循环里 —— 绑进去就只能「跑一轮看看」，验不出「数字到底真不真」。
 *
 * 【主人 2026-12-06 的原话，改的时候别忘】
 * 「要求 ai 能实时看到当前会话的上下文情况以及当前模型的上下文上限
 *  （这一点绝对要是真实的，不要出问题）」
 *
 * 所以这里有三条硬规矩：
 *   ① 真实值就是真实值：只有网关回执里的 prompt_tokens 才算真数，
 *      本地字符估算一律标「估」，**绝不混成同一个数**（numbers 分开存，文案分开写）。
 *   ② 窗口认不出来就说认不出来：rates.mjs 的 contextWindowOf 认不出会兜 128000，
 *      那是个猜的值。这里必须调 windowIsKnown 分开说，不许拿兜底值冒充官方窗口。
 *   ③ 估算不能当真实值往外报（前端那个「（估）」标记被抹掉，是同一个病）。
 *
 * 【为什么压缩账要单独记】
 * 主人点名的病：「系统连续提醒压缩了好几次还提醒压缩」。
 * 光看当前水位看不出这件事 —— 得知道「刚刚压过几次、压完降了多少」。
 * 所以每次压缩成功都记一笔 {at, before, after, limit}，攒够三条就能判出
 * 「压了没用还在压」，然后由 AI 自己决定要不要跟主人说。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { config } from './config.mjs';
import { contextWindowOf, windowIsKnown, FALLBACK_WINDOW } from './rates.mjs';

const DIR = join(config.dataDir, '.state', 'ctx-live');

/** 每个会话最近一条**真实**用量。键是 sessionId。 */
const _usage = new Map();

/**
 * 真值「作废」标记：这个会话的历史被压过（或者被截断过）之后，
 * 上一次请求的 prompt_tokens 就**不再代表当前上下文**了。
 *
 * 【2026-12-07 修·我自己引入的回归】
 *
 * 量线原来是 `estimateTokens(messages)` —— 压缩真的改小了 messages，
 * 估出来的数立刻变小，所以压完不会马上又喊一遍。
 *
 * 我把它改成「优先用真实 prompt_tokens」之后，埋了一个必然复发的老症状：
 * 真值回答的是「**上一次请求**发出去多大」，而压缩是之后才发生的。
 * 于是压完这一圈：messages 已经小了，_usage 还是压前那个大数 →
 * 量线还挂在最高档 → 档位刚被压成功清成 0 → **立刻再喊一次「70% 极限」**。
 * 主人点名的病就是这句：「系统连续提醒压缩了好几次还提醒压缩」。
 *
 * 所以压缩成功/截断之后必须把真值标成 stale，让调用方回落到本地估算
 * （估算此时才是「压制后的真实大小」的合理代表），一直等到下一次请求回执
 * 把真值刷新回来为止。
 */
const _stale = new Set();
/** 每个会话的压缩账（最近 KEEP 条）。 */
const _log = new Map();
/** 已经从盘上找过真实用量的会话 —— 只找一次，别每轮都读整个会话文件。 */
const _seeded = new Set();

const MAX_SESSIONS = 400;
const KEEP_LOG = 12;

function sidOf(v) {
  return String(v || 'default');
}

function trimMap(map, max = MAX_SESSIONS) {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function ledgerPath(sid) {
  const safe = sidOf(sid).replace(/[^\w.-]/g, '_');
  return join(DIR, `${safe}.json`);
}

/**
 * 记一条**真实**用量。
 *
 * 只认网关回执里的 prompt_tokens。传 0 或负数一律当没拿到，不覆盖上一条 ——
 * 覆盖会把「真数」换成「0」，界面上就成了「上下文突然空了」。
 *
 * @param {string} sessionId
 * @param {{tokens:number, model?:string, at?:number}} [info]
 */
export function noteUsage(sessionId, info = {}) {
  const sid = sidOf(sessionId);
  const tokens = Number(info && info.tokens);
  if (!Number.isFinite(tokens) || tokens <= 0) return false;
  _usage.delete(sid);           // 重新 set 一次 = 挪到 Map 末尾（当 LRU 用）
  _usage.set(sid, {
    tokens: Math.round(tokens),
    model: String((info && info.model) || ''),
    at: Number(info && info.at) || Date.now(),
  });
  /* 新回执来了 → 它代表的就是**刚发出去的那一份**，历史没再动过，作废标记撤掉。 */
  _stale.delete(sid);
  _seeded.add(sid);
  trimMap(_usage);
  return true;
}

/**
 * 把真值标成「过期」：历史刚被改小（压缩 / 截断），上一次回执不再是当前大小。
 *
 * 谁该调：任何真的动过 messages 长度的地方 —— 现在只有 agent.mjs 压缩成功那一处。
 * 不调的话症状就是量线在压完之后立刻再喊一嗓子最高档（见 _stale 上的注释）。
 */
export function markUsageStale(sessionId) {
  const sid = sidOf(sessionId);
  if (_usage.has(sid)) _stale.add(sid);
  return _stale.has(sid);
}

/** 这条真值现在还能不能当真（被压过之后就不能了）。 */
export function usageIsStale(sessionId) {
  return _stale.has(sidOf(sessionId));
}

/**
 * 取这个会话「上一次请求回来的真实上下文大小」。
 *
 * 没有就返回 null —— **绝不返回估算值冒充**。调用方自己决定怎么讲。
 * 第一次取不到时从盘上找一次（会话消息里的 `_usage.context_tokens` 是落过盘的），
 * 找到就记住，之后不再读盘。
 *
 * @returns {{tokens:number, at:number, model:string}|null}
 */
export function realUsageOf(sessionId) {
  const sid = sidOf(sessionId);
  const hit = _usage.get(sid);
  if (hit && hit.tokens > 0) return hit;
  if (_seeded.has(sid)) return null;
  _seeded.add(sid);
  try {
    const found = _readFromSessionFile(sid);
    if (found) {
      _usage.set(sid, found);
      trimMap(_usage);
      return found;
    }
  } catch {
    // 读不到就算了：这一轮顶多显示「还没有真实用量」，不影响干活
  }
  return null;
}

/**
 * 取真值，但**只在这条值仍然能代表当前历史时**才给。
 *
 * 跟 realUsageOf 的区别：这个给"拿它做判断"的地方用（量线、实况里的余量），
 * 历史刚被压过时一律返回 null —— 让调用方回落到本地估算。
 * 显示「上次请求多大」这种事仍然该用 realUsageOf（那个数没变，只是不代表现在）。
 */
export function freshUsageOf(sessionId) {
  const sid = sidOf(sessionId);
  if (_stale.has(sid)) return null;
  return realUsageOf(sid);
}

/**
 * 从会话文件里倒着找最近一条带 `_usage.context_tokens` 的消息。
 *
 * 为什么值得读一次盘：程序重启之后内存里什么都没有，但「上一条消息的上下文有多大」
 * 其实一直躺在会话文件里（server.mjs 存用量时写进去的）。不读它，
 * 重启后头几轮只能说「不知道」，白白丢掉一个真数。
 */
function _readFromSessionFile(sid) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(sid)) return null;
  const p = join(config.dataDir, '.state', 'sessions', `${sid}.json`);
  if (!existsSync(p)) return null;
  const raw = JSON.parse(readFileSync(p, 'utf8'));
  const ms = Array.isArray(raw && raw.messages) ? raw.messages : [];
  for (let i = ms.length - 1; i >= 0; i--) {
    const u = ms[i] && ms[i]._usage;
    if (!u || typeof u !== 'object') continue;
    const n = Number(u.context_tokens);
    if (Number.isFinite(n) && n > 0) {
      return { tokens: Math.round(n), at: Number(ms[i].at) || Number(raw.updatedAt) || 0, model: String(u.model || '') };
    }
  }
  return null;
}

/**
 * 记一次压缩。
 *
 * @param {string} sessionId
 * @param {{before:number, after:number, limit?:number, tier?:string, at?:number}} [info]
 */
export function noteCompress(sessionId, info = {}) {
  const sid = sidOf(sessionId);
  const before = Number(info && info.before) || 0;
  const after = Number(info && info.after) || 0;
  if (before <= 0) return false;
  /**
   * 【2026-12-07】存两对数，各有各的用途，不能混：
   *   before / after       —— 名义大小（可能一半真数一半估算），给「现在多大」看
   *   estBefore / estAfter —— **同一把尺子**量的一对，给「这次压了降多少」判断
   * 只有后者能做比值。混着算过一次：拿真数 76,603 除以估算 30,000，
   * 得出「压完还剩 39%」，而实际是 61% —— 结论直接反了。
   */
  const estBefore = Number(info && info.estBefore) > 0 ? Number(info.estBefore) : before;
  const estAfter = Number(info && info.estAfter) > 0 ? Number(info.estAfter) : (after > 0 ? after : before);
  const list = _log.get(sid) || [];
  list.push({
    at: Number(info && info.at) || Date.now(),
    before: Math.round(before),
    after: Math.round(after > 0 ? after : before),
    estBefore: Math.round(estBefore),
    estAfter: Math.round(estAfter),
    limit: Number(info && info.limit) || 0,
    tier: String((info && info.tier) || ''),
  });
  _log.set(sid, list.slice(-KEEP_LOG));
  /* 【2026-12-07】压过之后真值就过期了 —— 上一次回执是压前那个大数，
   * 拿它继续算余量/喊量线，就是「压了还喊、喊了又压」那个死循环。
   * 这里顺手标掉：压缩账和真值过期本来就是同一件事，别指望调用方两处都记得。 */
  markUsageStale(sid);
  try { _persist(sid); } catch { /* 记账挂了不影响压缩本身 */ }
  return true;
}

/** 这个会话的压缩账（老到新）。 */
export function compressLogOf(sessionId) {
  const sid = sidOf(sessionId);
  if (_log.has(sid)) return _log.get(sid).slice();
  const fromDisk = _loadFromDisk(sid);
  return fromDisk;
}

function _loadFromDisk(sid) {
  try {
    const p = ledgerPath(sid);
    if (!existsSync(p)) return [];
    const j = JSON.parse(readFileSync(p, 'utf8'));
    const list = Array.isArray(j && j.log) ? j.log : [];
    const clean = list
      .filter((x) => x && Number(x.before) > 0)
      .map((x) => ({
        at: Number(x.at) || 0,
        before: Math.round(Number(x.before) || 0),
        after: Math.round(Number(x.after) || 0),
        /* 老账没有 estBefore/estAfter（那一版还没这一对）—— 退回名义值，
         * 别让整段历史变成「没成对所以不许判断」，那等于把老会话的报警能力删了。 */
        estBefore: Math.round(Number(x.estBefore) > 0 ? Number(x.estBefore) : Number(x.before) || 0),
        estAfter: Math.round(Number(x.estAfter) > 0 ? Number(x.estAfter) : Number(x.after) || 0),
        limit: Number(x.limit) || 0,
        tier: String(x.tier || ''),
      }))
      .slice(-KEEP_LOG);
    if (clean.length) _log.set(sid, clean);
    return clean;
  } catch {
    return [];
  }
}

/** 原子写：先写 .tmp 再 rename，写到一半被杀也不会留一份坏 JSON。 */
function _persist(sid) {
  const list = _log.get(sid) || [];
  if (!list.length) return;
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
  const p = ledgerPath(sid);
  const tmp = `${p}.tmp`;
  writeFileSync(tmp, JSON.stringify({ sessionId: sid, updatedAt: Date.now(), log: list }), 'utf8');
  renameSync(tmp, p);
}

/** 门禁/测试用：只清内存，不动盘。 */
export function _resetForTest() {
  _usage.clear();
  _log.clear();
  _seeded.clear();
}

/**
 * 删会话时清这个会话的实况账。
 *
 * 【为什么必须有这个函数 —— 2026-12-06 门禁 check-session-forget 当场抓出来的】
 *
 * 这里按 `sessionId` 存了两个东西：内存里的两份 Map，和盘上
 * `.state/ctx-live/<会话id>.json`（压缩史）。**第七/第八种「按会话 id 命名」的存储形态**
 * —— 跟 `.state/peers/`、`.state/plan/` 是同一个形状。
 *
 * 不接进统一清理入口的话，删掉的会话会在这里留一个永久孤儿；
 * 更要紧的是 **id 一旦被复用**，新会话一上来就继承上一个会话的压缩史，
 * 实况块会说「你已经压过 5 次」—— 她根本没压过。这正是 MEMORY 第 16 条那个病。
 *
 * 盘上那份走**软删**（搬进 .trash），不直接 unlink：那是「这个会话什么时候压过、
 * 压掉多少」的唯一记录，主人事后想查还在。
 */
export function forgetCtxLive(sessionId) {
  const sid = sidOf(sessionId);
  _usage.delete(sid);
  _log.delete(sid);
  _seeded.delete(sid);
  const p = ledgerPath(sid);
  if (!existsSync(p)) return false;
  const trash = join(DIR, '.trash');
  try {
    if (!existsSync(trash)) mkdirSync(trash, { recursive: true });
    renameSync(p, join(trash, `${sidOf(sid).replace(/[^\w.-]/g, '_')}.${Date.now()}.json`));
    return true;
  } catch (e) {
    /* 不许静默：删会话清不掉 = 将来 id 复用时串账，必须留一行 */
    try { console.warn('[ctx-live] 压缩史没清掉 ' + sid + '：' + String((e && e.message) || e)); } catch {}
    return false;
  }
}

function thousands(n) {
  const v = Math.round(Number(n) || 0);
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function hhmmss(at) {
  const d = new Date(Number(at) || Date.now());
  const p2 = (x) => String(x).padStart(2, '0');
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/**
 * 这几次压缩是不是「压了没用还在压」。
 *
 * 判据不是「压过几次」—— 长任务里压三次很正常。真问题是**压完几乎没降**：
 * 三次里每次 after/before 都还在 0.85 以上，说明压的根本不是该压的那部分，
 * 或者压完立刻又长回去了。这种情况才值得开口。
 */
function _compressLooksStuck(log) {
  if (!Array.isArray(log) || log.length < 3) return null;
  const last3 = log.slice(-3);
  /* 【2026-12-07】用 estBefore/estAfter 这一对（同一把尺子）。
   * 用 before/after 会撞上「一半真数一半估算」，比值本身没有意义。 */
  const bad = last3.filter((x) => {
    const b = Number(x.estBefore) > 0 ? Number(x.estBefore) : Number(x.before);
    const a = Number(x.estAfter) > 0 ? Number(x.estAfter) : Number(x.after);
    return b > 0 && a / b >= 0.85;
  });
  if (bad.length < 3) return null;
  return last3;
}

/**
 * 拼「上下文实况」那一段。
 *
 * @param {string} sessionId
 * @param {{model?:string, limit?:number, estimate?:number}} [opts]
 *   model    这一轮真正在用的模型名（窗口按它算）
 *   limit    这一轮的压缩水位（不传就按窗口 70% 算）
 *   estimate 当前历史的本地估算（只在没有真实值时作为「估」的参考）
 * @returns {string} 拿不到任何东西时返回空串（这种情况下宁可不写，也不写一段假的）
 */
export function ctxLiveText(sessionId, opts = {}) {
  const sid = sidOf(sessionId);
  const model = String((opts && opts.model) || '');
  if (!model) return '';

  const real = realUsageOf(sid);
  /* 【2026-12-07】余量/占比要用「现在」的数，不能用「上次请求」的数。
   * 历史刚被压过时真值已过期 —— 拿它算余量会说出「已经超了 20 万」这种
   * 明明刚压完的假话，她照着这句去跟主人汇报就是错的。
   * 这种情况下宁可用本地估算（它至少是照着当前 messages 算的），并明写是估的。 */
  const fresh = _stale.has(sid) ? null : real;
  const known = windowIsKnown(model);
  let win = 0;
  try { win = contextWindowOf(model) || 0; } catch { win = 0; }
  if (!(win > 0)) win = FALLBACK_WINDOW;
  /* 水位三种可能（见 settings.mjs 的 effectiveContextLimit）：
   *   Infinity = 主人把压缩关了；正数 = 就是这个水位；没传 = 按窗口 70% 算。
   * Infinity 不能掉进「正数」那个分支，否则下面会打出「水位 Infinity」。 */
  const rawLimit = Number(opts && opts.limit);
  const off = rawLimit === Infinity;
  const limit = off
    ? Infinity
    : (Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : Math.max(32000, Math.floor(win * 0.7)));
  const log = compressLogOf(sid);

  const lines = ['【上下文实况 · 每轮自动刷新，只给你自己看，界面上不显示】'];

  if (fresh && fresh.tokens > 0) {
    lines.push('· 这个会话现在占着：' + thousands(fresh.tokens) + ' token'
      + '（**真数** —— 上一次请求网关回报的 prompt_tokens，' + hhmmss(fresh.at) + '）');
  } else if (Number(opts && opts.estimate) > 0) {
    lines.push('· 这个会话现在占着：约 ' + thousands(opts.estimate) + ' token'
      + '（**本地估算，不是真数** —— '
      + (real && real.tokens > 0
        ? '上次请求是真数 ' + thousands(real.tokens) + ' token，但历史之后被压过，那个数不再代表现在'
        : '这一轮还没拿到网关回执')
      + '，别把它当真值用）');
  } else {
    lines.push('· 这个会话现在占着：还不知道（这一轮还没拿到网关回执，也没有本地估算）');
  }

  if (known) {
    lines.push('· 这个模型：' + model + '，上下文窗口 ' + thousands(win) + ' token（官方标注）');
  } else {
    lines.push('· 这个模型：' + model + '，窗口**认不出来**（价目表和窗口表里都没有这个名字），'
      + '按 ' + thousands(win) + ' 保守估 —— **这个窗口不是真值**，拿它算余量别当真');
  }

  /* 【2026-12-07】余量只能用「当前」那个数算 —— 过期真值要落回估算。
   * 否则刚压完就会说成「已经超了 N 万」，她照着念给主人听就是错的。 */
  const used = fresh && fresh.tokens > 0 ? fresh.tokens : Number(opts && opts.estimate) || 0;
  if (off) {
    lines.push('· 自动压缩：**关着**（主人把这个会话的压缩关闭了）——'
      + '但窗口上限照样有，用超了就是网关直接报错，你自己留意着点');
  } else if (used > 0) {
    const left = limit - used;
    const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
    lines.push('· 自动压缩水位：' + thousands(limit) + ' token（窗口的 '
      + Math.round((limit / win) * 100) + '%）'
      + '；' + (left >= 0
        ? '还剩 ' + thousands(left) + ' token 才到线（已用 ' + pct + '%）'
        : '**已经超了 ' + thousands(-left) + ' token**（已用 ' + pct + '%）'));
  } else {
    lines.push('· 自动压缩水位：' + thousands(limit) + ' token（窗口的 '
      + Math.round((limit / win) * 100) + '%）');
  }

  if (log.length) {
    /* 【2026-12-07】这里也必须用成对值 —— before 可能是真数、after 恒为估算，
     * 直接写「920,000→300,000」看起来像压掉了 67%，而按同一把尺子量其实是 67% 之外的另一个数。
     * 她自己会拿这行去判断「上次压得管不管用」，给的必须是可比的。 */
    const tail = log.slice(-3).map((x) => {
      const b = Number(x.estBefore) > 0 ? Number(x.estBefore) : Number(x.before);
      const a = Number(x.estAfter) > 0 ? Number(x.estAfter) : Number(x.after);
      const pct = b > 0 ? Math.round((1 - a / b) * 100) : 0;
      return hhmmss(x.at) + ' ' + thousands(b) + '→' + thousands(a) + '（降 ' + pct + '%）';
    }).join('、');
    lines.push('· 这个会话已经压过 ' + log.length + ' 次；最近几次（同一把尺子量的）：' + tail);
  } else {
    lines.push('· 这个会话还没压过');
  }

  const stuck = _compressLooksStuck(log);
  if (stuck) {
    lines.push('· ⚠ 你自己看一眼：最近三次压缩，压完几乎没变少（都没降到原来的 85% 以下）——'
      + '这不是你在偷懒，是压的东西不对或者压完立刻又长回去了。'
      + '这种情况**该跟主人说一句**，别闷着继续压。');
  }

  lines.push('· 判断权在你：上面这些数就是你能看到的全部依据。'
    + '觉得哪里不对（水位一直顶、压了不降、真实值和你的感觉差太远、窗口明明是猜的），'
    + '**直接说出来**，不用等主人问。');
  lines.push('· 但平时聊天干活时照旧：这些数字不许念出来，也不许说「压缩」「量线」这类词 ——'
    + '只有当它真的出问题时才开口，而且说人话（「我这边上下文快满了，压了几次都不太管用」）。');

  return lines.join('\n');
}

/**
 * 一行版实况（#797）：给「没有整段实况块的组装点」用 —— 子 Agent（subagent.mjs）那边
 * 没有 contextMessage，那一趟发给模型的上下文里原本一个 token 数字都没有。
 *
 * 口径跟主路工具后尾巴【完全一致】（agent.mjs 3628 行那段）：
 *   · 当前占用：优先 fresh 真数（调用方显式传 realTokens，或本模块 freshUsageOf ——
 *     历史被压过失效的真值绝不算）→ 标「真数：上次网关回执」；没有就用调用方现算的
 *     estimate → 标「本地估算，不是真数」。**绝不把估算说成真数。**
 *   · 模型窗口：contextWindowOf(model)；windowIsKnown 为真才标「官方标注」，
 *     认不出就照实写「认不出，按兜底 128,000 估，不是真值」—— 不许拿兜底冒充真值。
 *   · 占比 = 已用 / 窗口。
 * 量不出（没模型、没真数、没估算）返回空串跳过；整段包 try，绝不打断干活。
 * 不新加独立消息：调用方把它挂进既有消息（systemPrompt 尾 / 工具结果末尾）。
 *
 * @param {string} sessionId
 * @param {{model?:string, estimate?:number, realTokens?:number, battery?:object|null}} [opts]
 *        battery：#802 电量段。显式传对象/null 用它（门禁喂合成数据用）；
 *        不传则组装那一刻现算 readBatteryNow()（≤500ms，取不到标「电量未知」）。
 * @returns {string} 一行（≤256 字），量不出时为空串
 */
/* ══════════════════════════════════════════════════════════════════
 * 【#802·电量像时间一样实时同步给 AI】
 *
 * 取电量源（以盘面为准）：Electron 的 powerMonitor 只有 suspend/resume/onBattery/
 * onAc 事件，**没有直接的电量百分比 API**（见 electron/main.cjs:562 那段），所以
 * 走系统命令回退，跟 src/sysinfo.mjs 的 BAT_SCRIPT 同一套口径：
 *   ① root\WMI BatteryStatus.RemainingCapacity / BatteryFullChargedCapacity
 *      自己算百分比（Win32_Battery.EstimatedChargeRemaining 放电时会卡住不动，
 *      2026-12-25 那次过期事故就是它）；
 *   ② 容量读不到才退回 Win32_Battery.EstimatedChargeRemaining + BatteryStatus。
 * Electron 主进程没把这个值传进 Node 侧（main.cjs 只挂电源事件），这里现算现查、
 * **绝不读缓存旧值**：每次组装实况行那一刻同步起一次 powershell（timeout 500ms），
 * 超时/失败/台式机无电池 → 返回 null，文案标「电量未知」，绝不编 0 或假数字。
 * 实测本机冷启动约 530ms 会超时——按未知处理是设计口径，不是 bug：组装点是同步
 * 路径，宁可标未知也不卡住发消息。
 * 「约剩X分钟」只在 Win32_Battery.EstimatedRunTime 是有限正数时写（放电中）；
 * 插着电时那个值是 71582788 分钟级哨兵，不写。
 * 低电量阈值（写死，不可调）：**≤20% 且放电** → 追加「低电量，长任务先跟主人
 * 说一声」。判据：20% 是笔记本还能干十来分钟的黄线，再低就该先说清，长任务
 * 中途断电比慢一点更糟。
 */
const BAT_SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '$r = Get-CimInstance -Namespace root/WMI -ClassName BatteryStatus | Select-Object -First 1',
  '$f = Get-CimInstance -Namespace root/WMI -ClassName BatteryFullChargedCapacity | Select-Object -First 1',
  'if ($r -and $f) { "CAP=$($r.RemainingCapacity)|$($f.FullChargedCapacity)|$([int]$r.Charging)|$([int]$r.Discharging)|$([int]$r.PowerOnline)" }',
  '$b = Get-CimInstance Win32_Battery | Select-Object -First 1',
  'if ($b) { "W32=$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)|$($b.EstimatedRunTime)" }',
].join(';');

const LOW_BATTERY_PCT = 20;

/** Windows 电池状态码粗分（CAP 路径缺状态时用） */
function _batStatusKind(code, online) {
  const c = Number(code);
  if (c === 2 || c === 3) return 'online';
  if (c === 1 || c === 4 || c === 5) return 'discharging';
  if (c === 6 || c === 7 || c === 8 || c === 9 || c === 11) return 'charging';
  if (online === true) return 'online';
  if (online === false) return 'discharging';
  return '';
}

/**
 * 现算一次电量（同步，≤500ms）。解析跟 sysinfo._batteryFromOutput 同口径，
 * 但**不读 sysinfo 的 30 秒缓存**——那是给轮首 contextMessage 用的旧值播种，
 * 这里要的是组装那一刻的真值。
 * @returns {{pct:number, kind:'charging'|'discharging'|'online'|'', remainMin:number}|null}
 *          取不到（台式机无电池/命令失败/超时）返回 null
 */
export function readBatteryNow(timeoutMs = 500) {
  try {
    if (process.platform !== 'win32') return null;
    const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', BAT_SCRIPT],
      { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
    return _batteryParse(String(out || ''));
  } catch {
    return null;
  }
}

/** 解析 BAT_SCRIPT 输出。导出来给门禁喂合成数据验口径。 */
export function _batteryParse(raw) {
  let cap = null;
  let w32 = null;
  for (const line of String(raw || '').split(/\r?\n/)) {
    const s = line.trim();
    if (s.startsWith('CAP=')) {
      const p = s.slice(4).split('|').map((x) => Number(String(x).trim()));
      if (p.length >= 5 && p.every((x) => Number.isFinite(x))) {
        cap = { rem: p[0], full: p[1], charging: p[2] === 1, discharging: p[3] === 1, online: p[4] === 1 };
      }
    } else if (s.startsWith('W32=')) {
      const p = s.slice(4).split('|').map((x) => Number(String(x).trim()));
      if (p.length >= 3 && Number.isFinite(p[0])) w32 = { pct: p[0], status: p[1], runTime: p[2] };
    }
  }
  let pct = null;
  let kind = '';
  if (cap && cap.full > 0 && cap.rem >= 0) {
    pct = Math.max(0, Math.min(100, Math.round(cap.rem / cap.full * 100)));
    if (cap.discharging) kind = 'discharging';
    else if (cap.charging && pct < 100) kind = 'charging';
    else if (cap.online) kind = pct >= 100 ? 'online' : 'online';
    else if (cap.charging) kind = 'charging';
  } else if (w32 && w32.pct >= 0) {
    pct = Math.max(0, Math.min(100, Math.round(w32.pct)));
    kind = _batStatusKind(w32.status);
  }
  if (pct === null) return null;
  /* 约剩分钟：只有放电且 EstimatedRunTime 是 1..1440 分钟的正常值才给（插电哨兵 71582788 不用） */
  let remainMin = 0;
  if (kind === 'discharging' && w32 && Number.isFinite(w32.runTime) && w32.runTime > 0 && w32.runTime <= 1440) {
    remainMin = Math.round(w32.runTime);
  }
  return { pct, kind, remainMin };
}

/**
 * 电量段文案（≤80 字）：「电量62%（充电中）」/「电量18%（放电中，约剩47分钟）」
 * /「电量未知」。低电量（≤20% 且放电）追加提醒句。取不到绝不编数。
 * @param {{pct:number, kind:string, remainMin:number}|null|undefined} b
 */
export function batterySeg(b) {
  try {
    if (!b || !Number.isFinite(Number(b.pct))) return '电量未知';
    const pct = Math.max(0, Math.min(100, Math.round(Number(b.pct))));
    const kind = String(b.kind || '');
    let seg = '电量' + pct + '%';
    if (kind === 'charging') seg += '（充电中）';
    else if (kind === 'discharging') {
      seg += '（放电中';
      const rm = Number(b.remainMin);
      /* 双挡：解析层已挡（≤1440），这里再挡一次哨兵值（71582788=插电时的假剩余） */
      if (Number.isFinite(rm) && rm > 0 && rm <= 1440) seg += '，约剩' + Math.round(rm) + '分钟';
      seg += '）';
    } else if (kind === 'online') seg += '（接着电）';
    /* 低电量阈值 ≤20% 且放电：长任务先跟主人说一声（判据见文件头 #802 注释） */
    if (pct <= LOW_BATTERY_PCT && kind === 'discharging') seg += '。低电量，长任务先跟主人说一声';
    return seg;
  } catch {
    return '电量未知';
  }
}

export function ctxLiveLine(sessionId, opts = {}) {
  try {
    const sid = sidOf(sessionId);
    const model = String((opts && opts.model) || '');
    if (!model) return '';
    let win = 0;
    try { win = contextWindowOf(model) || 0; } catch { win = 0; }
    if (!(win > 0)) win = FALLBACK_WINDOW;
    let known = false;
    try { known = windowIsKnown(model); } catch { known = false; }
    /* 真数口径 = _freshTokensForGate 同款：调用方给的 realTokens 必须是「本趟拿到过回执
     * 且没被压过期」的；没给就自己查 freshUsageOf（内部已挡 stale）。 */
    let used = 0;
    let real = false;
    const rt = Number(opts && opts.realTokens);
    if (Number.isFinite(rt) && rt > 0) { used = Math.round(rt); real = true; }
    else {
      try {
        const f = freshUsageOf(sid);
        if (f && f.tokens > 0) { used = f.tokens; real = true; }
      } catch { /* 落回估算 */ }
    }
    if (!real) {
      const est = Number(opts && opts.estimate);
      if (Number.isFinite(est) && est > 0) used = Math.round(est);
    }
    if (!(used > 0)) return '';
    const pct = Math.round((used / win) * 100);
    const line = '〔程序实况〕当前上下文约 ' + thousands(used) + ' token'
      + (real ? '（真数：上次网关回执）' : '（本地估算，不是真数）')
      + ' / 模型窗口 ' + thousands(win) + ' token'
      + (known ? '（官方标注）' : '（认不出，按兜底 ' + thousands(FALLBACK_WINDOW) + ' 估，不是真值）')
      + '，已用约 ' + pct + '%。'
      + ' ' + batterySeg(opts && opts.battery !== undefined ? opts.battery : readBatteryNow()) + '。';
    return line.length <= 256 ? line : line.slice(0, 256);
  } catch {
    return '';
  }
}

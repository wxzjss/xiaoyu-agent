/**
 * 【P1-3 重复工具调用检测】
 *
 * 她有时候会卡住：同一个工具、同一组参数，一遍一遍地调 —— 反复读同一个文件、
 * 反复查同一个目录，读出来的东西早就够了，可她还在一圈一圈地重来。
 *
 * 这里只做一件事：**数**。同一组 `{工具名 + 深排序后的参数}` 在一个会话里
 * 出现到 3 / 5 / 8 次时，产出一条提示，让下一轮请求里她能看到
 * 「你已经在反复读同一个东西了」。
 *
 * 三条底线，任何改动都不许破：
 *   1. **只在阈值点拦下单次重复调用，绝不终止整轮** —— 1.1.57 之前是纯提醒：
 *      精确重复命中 3/5/8 只产出提示，调用照常执行。可鲸落那种一字不差刷
 *      39 次的局面里，提醒（还有每次被合成结果冲动留痕的本批）根本改不了循环。
 *      现在精确命中时额外返回 `blocked:true + blockReason`，调用方**只拦下这一次**
 *      （不执行、合成对应 tool_call_id 的结果明说已重复 N 次、整轮继续往下走）；
 *      近似这道仍只提醒不拦；结果指纹这道大多只提醒，但 1.1.63 起 plan 有
 *      一条条件豁免窄路（checkPlanEmptyStreak）：计划状态没变（轨迹尾部指纹
 *      全同）还反复只读查看时拦单次并让她去执行当前步。1.1.64 起判据由
 *      「连查」改「状态无变化冷却」——中间夹别的工具不再断链解冻，只有计划
 *      状态真变了（或她调了 plan 写动作）才放行再查。
 *      整轮自动停（1.1.47/1.1.52 已删）不许回来。
 *      拦单次的前提是它真的是「一字不差」—— 参数一字不差第 3 次，正常工程里
 *      几乎不存在误伤口子（改文件再读核对是第 2 次，阈值点之后才拦）。
 *   2. 提示的形制复用现有的「接着往下写」那条：
 *      `{ role:'user', content, _internal:true, _dropRetryHint:true, context:true }`
 *      —— `_internal` 不进历史，`_dropRetryHint` 是一次性的，下一轮重试前会被摘掉，
 *      所以「读 8 次」不会在历史里攒出 8 条提示。
 *   3. 【2026-12-27 改·落盘账本】原来纯驻内存，进程重启就清零。每起一轮计数归零，
 *      自动续轮/断流重续把账清光，跨轮次打转永远攒不到阈值（三道全哑）。
 *      改成落盘账本（`.state/repeat-ledger.json`）：计数、近似窗口与结果指纹跨轮次/
 *      跨重启都不丢，由 `noteUserMessage` 在主人真发新话时整段清零（见下）。
 *
 * 【根治边界 · 这一刀只做「账不断」，不碰别的】：
 *   · 阈值、判据、提示文案一字不动；提示照样只在下一轮以一次性 `_dropRetryHint` 出现，不落历史。
 *   · 不恢复任何自动停轮 —— 账本只是「记得连续刷了几次」，提醒满次停轮的那套（1.1.47/1.1.52 已删）不回来。
 *   · 落盘是旁路铁律：账本写坏、读不到、打不开目录，一律退回纯内存计数继续跑，绝不抛、绝不拖垮干活。
 *
 * 纯函数 + 一个模块级内存表，方便单测（见 scripts/check-repeat-guard.mjs）。
 */

/**
 * 命中这些次数时各提醒一次。常量可配，但改之前先想清楚：太密会变成噪音。
 *
 * 【2026-11-25 复核 P1-8 时决定：**这个值不动，仍然 [3, 5, 8]**】
 * 原本想加一个 2（"第 2 次原样再试就该提醒"），复核后否掉了，两个理由：
 *   ① 「完全相同连做 2 次」在**正常工程行为**里太常见 —— 瞬态失败重试一次、
 *      改完文件再读回来核对，都是 2 次一模一样。在这里报警会变成噪音，
 *      而噪音的下场是模型学会无视提示，比不提醒更糟。
 *   ② 这条链已经由 `check-repeat-guard.mjs` 23/23 钉住，改阈值要连带改那条门禁，
 *      等于用「改坏一个已验证的东西」去换一点边际收益 —— 不划算。
 * 「试 2 次不通就换路」这件事由**提示词 + 近似检测**去做，不由这条硬阈值做。
 */
export const REPEAT_THRESHOLDS = [3, 5, 8];

/**
 * 【2026-11-25 加·P1-8】近似循环阈值。
 *
 * 为什么光有「完全相同」不够 —— 这是本项目实测出来的，不是抄的：
 * `persona.mjs:1104-1106` 的原始注释就描述过病灶：她想读一个 settings.json，
 * 拿命令拼路径，变量+引号+中文目录一凑就挂；「挂了又不知道挂在哪，就改一点点再试，
 * 一路磨下去」。这种磨法**参数每次都不一样**，老的指纹（一字不差才算同一次）
 * 永远数不到它，阈值 3/5/8 一次都不会触发。
 *
 * 业界的证据更硬：IBM 的无监督 futile-cycle 检测（arXiv:2511.10650）实测
 * 纯结构（完全相同）去重 F1 只有 **0.08**，纯语义 0.28，两者混合 **0.72**。
 * 也就是说只做完全匹配几乎等于没做。
 */
export const NEAR_THRESHOLD = 3;

/** 近似判定的相似度门槛。0.86 跟 `plan.mjs` 的 `findSameStep` 同一档，全项目一个口径。 */
export const NEAR_RATIO = 0.86;

/** 提示文案里参数摘要的最大字数 —— 够看出「是同一个东西」，又不至于把提示撑爆。 */
export const REPEAT_ARG_PREVIEW = 500;

/**
 * 【2026-12-28 加·1.1.57·拦单次重复调用的豁免名单】
 *
 * 精确重复命中阈值点时拦，不拦截也得记账。豁免工具（与结果指纹 `FUTILE_EXEMPT`
 * 同口径）只提醒不拦，因为它们天然就是「反复调同一组参数」的工作方式：
 *   · plan：同一计划项反复记账/更新状态，一字不差重复出现是她在推进里顺手
 *     补记，不是在磨；
 *   · watch_worker：盯着同一个子工在等结果回执，反复问进度是它唯一的活。
 * 这两个工具就算真打转，也靠结果指纹那道（只提醒）去兜，不在这里拦。
 */
export const REPEAT_BLOCK_EXEMPT = new Set(['plan', 'watch_worker']);

/**
 * 【2026-12-27 加·1.1.63·plan 条件豁免：连续空查拦单次】
 *
 * 鲸落修复鱼实测复发：21:47–21:52 同一轮内连调 19 次 `plan{"action":"view"}`，
 * 返回文本一字不差。精确道被上面的豁免名单放行，结果指纹道只提醒不拦，
 * 于是提醒刷了 10 行、循环照转。豁免的理由（plan 天然反复查状态）成立，
 * 但「完全豁免」不成立 —— 正常查计划是「查一次、夹着别的工具干活、隔几步再查」，
 * 磨的是「连着查、中间不夹别的、拿到的东西一点没变」。
 *
 * 所以给 plan 单开一条窄路（不走 checkFutileResult 的窗口重合计数，那道是
 * 只提醒的全局轨迹）：
 *   · 只认 plan 的只读查看动作（action 缺省/view/show/list）—— create/update/add/
 *     clear 是记账动作，天然要连调更新状态，本路不碰；
 *   · 【1.1.64 改】看「状态」不看「相邻」：plan 结果指纹轨迹尾部连续
 *     FUTILE_BLOCK_PLAN_STREAK 笔指纹全同 = 状态没变过。中**间夹别的工具
 *     不再断链**（1.1.63 的连查口径正是栽在这：被拦后插一下 list_dir 就
 *     解冻，巡查一圈回来状态照样没变再查 3 次）。fp 有值才比，读不回来
 *     就没有指纹、宁可漏报不误报。plan 写动作的结果指纹天然不同，天然
 *     断链解冻——「有没有真改状态」由指纹本身回答，不用再猜相邻性；
 *   · 已执行满 FUTILE_BLOCK_PLAN_STREAK（3）笔同指纹只读查看时，这一次
 *     **不执行**，合成提示让她去执行当前步（或说清卡点走替代路径）。
 *     注意这是执行前判定（第 4 次同状态查看被拦），checkFutileResult 的
 *     第 6 次提醒门槛是执行后判定，两条不冲突。
 *
 * watch_worker 不进这条路：它等的是子工回执、没回执时反复问是它唯一的活，
 * 结果没变恰恰是因为对方没动，拦它等于逼她去干别的正事 —— 不对口。
 * 红线不变：只拦单次、合成配对结果、整轮继续；绝不终止整轮。
 */
const FUTILE_BLOCK_PLAN = new Set(['plan']);
/** plan 只读查看动作（缺省 action 时 plan.mjs 自己也当 view，见 plan.mjs: action 默认 'view'） */
const PLAN_READONLY_ACTIONS = new Set(['view', 'show', 'list']);
/** 状态无变化时已执行几笔只读查看之后拦下一次：3 = 第 4 次同状态查看被拦（前 3 次正常跑完）。 */
export const FUTILE_BLOCK_PLAN_STREAK = 3;

/** plan 的参数是不是「只读查看」：解析不出 action 就当缺省查看（与 plan.mjs 同口径）。 */
function isPlanReadonlyView(args) {
  try {
    let a = args;
    if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return true; } }
    const act = String((a && a.action) || '').trim().toLowerCase();
    return !act || PLAN_READONLY_ACTIONS.has(act);
  } catch { return true; }
}

/**
 * 【2026-12-27 加·落盘账本与命中留痕】
 *
 * 病灶（鲸落修复鱼 smy2hl9xqiqak 实测，531 条消息）：
 *   · `use_skill{"name":"改代码的规矩"}` 一字不差刷 **39 次**、`know_search "优化 WhaleMeadow 角色模型"` **36 次**、
 *     `read_file{"path":"WhaleMeadow/交接说明.md"}` 无参从头重读 **22 次**，全部跨多个子轮次
 *     （153 个批次，每批最多 7 个，同一指纹每批只出现 1 次）。
 *   · 离线用当前生效代码按落盘顺序重放，三道判据全该响：精确命中 **25 次**、结果指纹命中 **243 次**。
 *   · 可运行期一次都没响，落盘里连一条「（程序提示：…重复」都没有。
 *
 * 断点不在判据，在「账」：计数纯驻内存，而 `runAgent` 开头无条件 `noteUserMessage` 清零。
 * 自动续轮 / 断流重续 / 排队接续 / 重启续答每起一次就把三道账清光，跨子轮次打转永远攒不到阈值。
 * 叠加计数不落盘，进程一重启更是一笔勾销 —— 离线重放能数到、运行期数不到，正是这个形状。
 *
 * 根治（本节三件，只动「账」不动判据）：
 *   ① 计数表 `_tables`、近似窗口 `_recent`、结果指纹轨迹 `_futile` 落盘到
 *      `.state/repeat-ledger.json`（节流写 + 命中强制写），启动时读回，跨轮次/跨重启都不丢。
 *   ② 清零收回 `noteUserMessage` 本身：只有**主人真发新话**这一条路能清（`runAgent` 的
 *      `freshUserTurn` 参数，见 agent.mjs）；自动轮起轮不再清账 —— 它们动的本就不是新任务。
 *   ③ 每次命中往 `.state/repeat-hits.jsonl` 追一行（sessionId/工具/次数/判据），
 *      再出「一直刷却没人管」直接翻这行对账，不用再靠离线重放猜。
 *
 * 守则（与 journal.mjs 同规矩，旁路）：
 *   · 一切落盘整体 try/catch，坏账/读不到/写不进一律退回纯内存，绝不抛；
 *   · 账本是**账**不是历史：整份覆盖写（量小），单文件上限 2MB，超了整段重置从零数；
 *   · 命中日志 append 有上限：单文件 8MB 滚动最多 3 份（同 journal 口径）；
 *   · 结果指纹的 token 集合可能很大（整本读几千词），落盘只存**哈希指纹**逐条比对，
 *      不存原文 token 全集 —— 见 `fingerprintTokens`。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from '../config.mjs';

/* 【2026-12-27 修·声明顺序】三道账表与近似窗口必须声明在 loadLedger() 调用之前。
 * 原先这三张表声明在本节末尾之后，启动时 loadLedger() 先跑、碰到未初始化的 const
 * 直接抛错，又被 loadLedger 自己的「坏账当空账」吞错接住 —— 账本文件写得好好的
 * 却永远读不回来（门禁 9c 实测：重载后 count 从 1 数起）。挪到这里：表先就位，
 * 第 302 行附近的 loadLedger() 才能真正把跨重启的账读回来。下面各判据原先声明
 * 位置只留说明注释，不再重复声明。 */
const _tables = new Map();   // sessionId → Map(调用指纹 → 出现次数)
const _recent = new Map();   // sessionId → 最近几次「工具名+参数原文」（近似检测窗口）
const _futile = new Map();   // 「会话\0工具」→ 最近几次结果指纹轨迹
const NEAR_WINDOW = 5;       // 近似检测看最近几条（留 5 条够判「连续 3 次都差不多」）

/** 账本与命中日志的路径（每次现算，方便测试换 dataDir） */
function ledgerPath() {
  return path.join(config.dataDir, '.state', 'repeat-ledger.json');
}
function hitsPath() {
  return path.join(config.dataDir, '.state', 'repeat-hits.jsonl');
}

/** 账本写盘节流：合并同轮多次记账，200ms 内至多写一次；命中时强制写（见 flushLedger）。
 * 【2026-12-27 修·进程重启丢最后一批】节流窗口内的记账若进程在此刻被杀就丢了。
 * 判据全在内存里跑，丢的只是「最近 200ms 内那几笔」—— 可跨重启续数正是为重启丢账而设，
 * 窗口内丢的那几笔恰好是最新的。改成同步直写：账本身小（整本序列化也就几十 KB），
 * 每笔工具调用多一次同步写盘的代价远小于「重启后从零数」这个真 bug。节流常量删掉，
 * 不留一个看着在生效、其实没人读的陷阱。 */
let _ledgerDirty = false;

/** 账本单文件上限（字节）。超了就整段重置：账本是「这一阵子的状态」，宁可从零数也不让它无限长 */
const LEDGER_MAX_BYTES = 2 * 1024 * 1024;
/** 命中日志单文件上限 8MB（与 journals 同口径），滚动最多 3 份 */
const HITS_MAX_BYTES = 8 * 1024 * 1024;
const HITS_MAX_FILES = 3;

function ensureStateDir() {
  try {
    const dir = path.dirname(ledgerPath());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch { /* 建目录失败不致命：退回纯内存 */ }
}

/** 把内存三道账序列化成账本对象（键里的 \u0000 用 _K 转义，JSON 键本身也支持 \u0000，但落盘可读性差） */
/* 账本键里的 \u0000 落盘转义：一串可读标记，读回时原样还原（JSON 键本身支持 \u0000，
 * 但肉眼读盘文件时是个看不见的字符，排查时分不出工具名与参数边界）。 */
const LEDGER_SEP = '::RG::';
function ledgerKeyEncode(k) {
  return String(k).split('\u0000').join(LEDGER_SEP);
}
function ledgerKeyDecode(k) {
  return String(k).split(LEDGER_SEP).join('\u0000');
}

function serializeLedger() {
  const tables = {};
  for (const [sid, table] of _tables) {
    const o = {};
    for (const [k, v] of table) o[ledgerKeyEncode(k)] = v;
    tables[sid] = o;
  }
  const recent = {};
  for (const [sid, arr] of _recent) {
    recent[sid] = arr.map((e) => ({ tool: e.tool, args: e.args, failed: e.failed }));
  }
  const futile = {};
  for (const [key, arr] of _futile) {
    futile[key] = arr.map((e) => ({
      fp: e.fp || fingerprintTokens(e.tokens),
      at: e.at || 0,
      ...(e.target ? { target: e.target } : {}),
    }));
  }
  return { v: 1, savedAt: Date.now(), tables, recent, futile };
}

/** 读回账本进内存表。坏账/缺字段一律当空账，绝不抛。返回读回的会话数（给日志/门禁看）。 */
function loadLedger() {
  try {
    const file = ledgerPath();
    if (!fs.existsSync(file)) return 0;
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return 0;
    const doc = JSON.parse(raw);
    if (!doc || doc.v !== 1) return 0;
    let n = 0;
    if (doc.tables && typeof doc.tables === 'object') {
      for (const [sid, o] of Object.entries(doc.tables)) {
        if (!o || typeof o !== 'object') continue;
        const m = new Map();
        for (const [k, v] of Object.entries(o)) {
          const c = Number(v);
          if (Number.isFinite(c) && c > 0) m.set(ledgerKeyDecode(k), Math.floor(c));
        }
        if (m.size) { _tables.set(String(sid), m); n++; }
      }
    }
    if (doc.recent && typeof doc.recent === 'object') {
      for (const [sid, arr] of Object.entries(doc.recent)) {
        if (!Array.isArray(arr)) continue;
        const a = arr.slice(-NEAR_WINDOW).map((e) => ({
          tool: String((e && e.tool) || ''),
          args: String((e && e.args) || ''),
          failed: (e && e.failed) ? true : (e && e.failed === null ? null : false),
        }));
        if (a.length) { _recent.set(String(sid), a); n++; }
      }
    }
    if (doc.futile && typeof doc.futile === 'object') {
      for (const [key, arr] of Object.entries(doc.futile)) {
        if (!Array.isArray(arr)) continue;
        const a = arr.slice(-8).map((e) => ({
          tokens: null,               // 读回时没有原文 token 集，只留指纹（见 fingerprintTokens 比对口径）
          fp: String((e && e.fp) || ''),
          at: Number((e && e.at) || 0),
          ...((e && e.target) ? { target: String(e.target) } : {}),
        })).filter((e) => e.fp || e.target);
        if (a.length) { _futile.set(String(key), a); n++; }
      }
    }
    return n;
  } catch {
    return 0;
  }
}

/**
 * 同步直写账本（记账后调；force 参数保留只为调用点语义，实际不再节流）。
 * 写失败就标 dirty 留在内存里下次再试，绝不抛。
 *
 * 【为什么去掉节流】节流窗口（200ms）里被杀进程 = 最后那几笔丢了，而续数要的
 * 恰恰是最新那几笔。账本整本才几十 KB，同步写一次的代价可忽略；用节流换
 * 「重启后从零数」这个真 bug 不划算。（门禁 9c 实测抓到：节流下重载读不到最新账。）
 */
function flushLedger(force = false) {
  void force;
  try {
    ensureStateDir();
    const file = ledgerPath();
    const text = JSON.stringify(serializeLedger());
    if (Buffer.byteLength(text, 'utf8') > LEDGER_MAX_BYTES) {
      /* 超限：整段重置。账本量取决于活跃会话数与工具种类，正常永远到不了；
       * 真到了说明有异常在猛涨，宁可清零重数也不让账本变成第二个吃磁盘的东西。 */
      _tables.clear(); _recent.clear(); _futile.clear();
      try { fs.writeFileSync(file, JSON.stringify(serializeLedger()), 'utf8'); } catch {}
      _ledgerDirty = false;
      return;
    }
    fs.writeFileSync(file, text, 'utf8');
    _ledgerDirty = false;
  } catch {
    /* 旁路：写坏不影响判据继续在内存里数 */
    _ledgerDirty = true;
  }
}

/**
 * 【指纹比对口径 · 落盘后没有原文 token 集，怎么比重合度】
 *
 * 结果指纹判据比的是「当前这批 token 有多少在历史几条里出现过」（overlapRatio = |cur ∩ prev| / |cur|）。
 * 落盘时若存每条的 token 全集，整本读结果几千个词，账本会爆。所以只存每条的
 * **指纹**（排序后 token 串的 sha256 前 16 hex）。读回后历史条没有 token 集，
 * 只能退化成「指纹相等才算重合」—— 这是保守口径：漏报一点，绝不误报。
 * 内存里尚未落盘的条仍走精确集合比对；一旦落盘读回（重启后），用指纹相等近似。
 * 这条权衡写死在这里：账本的目标是「跨重启至少记得刷了几次」，精确重合度是内存里的事。
 */
function fingerprintTokens(tokens) {
  try {
    if (!tokens) return '';
    const arr = tokens instanceof Set ? [...tokens] : (Array.isArray(tokens) ? tokens : []);
    if (!arr.length) return '';
    arr.sort();
    return createHash('sha256').update(arr.join('\u0001')).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

/** 一条历史指纹与当前结果的重合判定：优先内存精确比对，读回的条（无 token 集）走指纹相等。 */
function futileOverlap(entry, curTokens, curFp) {
  try {
    if (entry && entry.tokens && entry.tokens.size && curTokens && curTokens.size) {
      return overlapRatio(entry.tokens, curTokens);
    }
    if (entry && entry.fp && curFp && entry.fp === curFp) return 1;
    return 0;
  } catch {
    return 0;
  }
}

/** 命中留痕：往 `.state/repeat-hits.jsonl` 追一行。append-only，带滚动上限，整体吞错不抛。 */
function noteRepeatHit(payload) {
  try {
    ensureStateDir();
    const file = hitsPath();
    /* 滚动：超 8MB 就把旧份挪 .1/.2，最老的丢掉（与 journals 同口径） */
    try {
      if (fs.existsSync(file)) {
        const st = fs.statSync(file);
        if (st.size > HITS_MAX_BYTES) {
          for (let i = HITS_MAX_FILES - 1; i >= 1; i--) {
            try { fs.unlinkSync(file + '.' + i); } catch {}
            try { fs.renameSync(file + '.' + (i - 1), file + '.' + i); } catch {}
          }
          try { fs.renameSync(file, file + '.1'); } catch {}
        }
      }
    } catch { /* 滚动失败不影响追加 */ }
    const rec = { ts: Date.now(), ...payload };
    fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
  } catch { /* 留痕失败绝不连累干活 */ }
}

/* 启动时把账本读回来（进程刚起来三道表是空的；读不到就从零数，行为与改前一致） */
loadLedger();

/* _tables / _recent / NEAR_WINDOW 已在文件上方账本节开头统一声明（见「声明顺序」注解），
 * 这里不再重复声明 —— 它们必须在 loadLedger() 执行前就位，读回的账才有地方落。 */

/**
 * 【2026-11-25 加·P1-8】近似窗口为什么不复用 `_tables`：那张表的 key 是**指纹**
 * （一字不差才算同一个），而近似检测要看的是「最近几次到底长什么样」——
 * 指纹表天然丢掉了「写法上的差异」，恰恰是我们要找的东西。
 * 所以单开一个滑动窗口（`_recent`，只留最近 NEAR_WINDOW 条），按会话分键，互不干扰。

/**
 * 字符二元组 Dice 相似度。纯函数，O(n)。
 *
 * 为什么用 Dice 而不是编辑距离：
 *   · 编辑距离对「长度」敏感 —— 参数里改一个路径，编辑距离会很大，但其实这就是
 *     典型的「改一点点再试」，该判相似；
 *   · Dice 对「共同片段」敏感，长短不一的两条也能算出合理相似度；
 *   · 而且它跟 `plan.mjs:findSameStep` 已有的近似判定是同一套思路，不引入第二套口径。
 *
 * 永远返回 0..1，不抛。
 */
function diceSimilarity(a, b) {
  const s1 = String(a ?? '');
  const s2 = String(b ?? '');
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  /* 太短的串（比如只有几个字符）用二元组会失真，直接按完全相同判。 */
  if (s1.length < 4 || s2.length < 4) return 0;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const g1 = grams(s1);
  const g2 = grams(s2);
  let inter = 0;
  for (const [g, n] of g1) {
    const m = g2.get(g);
    if (m) inter += Math.min(n, m);
  }
  const total = (s1.length - 1) + (s2.length - 1);
  return total > 0 ? (2 * inter) / total : 0;
}

/** 深键排序：键顺序不同但内容相同，排序后必须一模一样（否则「同一次」判不出来）。 */
function deepSort(value) {
  if (Array.isArray(value)) return value.map(deepSort);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = deepSort(value[k]);
    return out;
  }
  return value;
}

/**
 * 参数归一成「可比对的字符串」。
 *
 * 正常情况是 JSON 字符串 → 解析 → 深排序 → 重新序列化。
 * 解析不了（半截、非 JSON）就退回原始字符串 —— 至少「一字不差」还算同一次，
 * 差一个字就不算。绝不为难调用方：这里永不抛。
 */
function normalizeArgs(args) {
  if (typeof args === 'string') {
    try {
      return JSON.stringify(deepSort(JSON.parse(args)));
    } catch {
      return args;
    }
  }
  try {
    return JSON.stringify(deepSort(args ?? {}));
  } catch {
    return String(args);
  }
}

/** 调用指纹：工具名 + 归一后的参数。 */
export function repeatKey(toolName, args) {
  return String(toolName || '') + '\u0000' + normalizeArgs(args);
}

/** 参数摘要（给提示文案看的那一小段），一律截到 REPEAT_ARG_PREVIEW 字。 */
export function argPreview(args) {
  let s;
  try {
    s = typeof args === 'string' ? args : JSON.stringify(args ?? {});
  } catch {
    s = String(args);
  }
  s = String(s ?? '');
  return s.length > REPEAT_ARG_PREVIEW ? s.slice(0, REPEAT_ARG_PREVIEW) + '…' : s;
}

/**
 * 拼提示正文。形制跟「接着往下写」一致，只是内容不同。
 *
 * 【2026-12-27 改·口吻：这是程序说的，不是主人说的】
 *
 * 这三条（buildMessage / buildNearMessage / buildFutileMessage）发的都是
 * `role: 'user'` 的消息 —— 因为工具的调用协议只认 user/tool 这两种位置能插话。
 * 可 `_internal` 这个标记**只影响落盘和界面，不影响发出去**（见 llm.mjs 的
 * WIRE_KEYS：它只放行 role/content/name/tool_calls/tool_call_id，其它字段一律剥掉，
 * 而 content 原样保留）。
 *
 * 于是模型看到的是一条**主人刚刚说的话**：
 *     user: 这已经是你第 4 次用完全相同的参数调它了…
 * 她分不清这是程序催的、还是主人在催 —— 主人问过这一点
 * （「系统提醒是以我的名义提示的吗？」），答案是「是」，而这不该是。
 *
 * 现在统一成程序口吻：开头写明「（程序提示：」，句尾不再出现「主人」二字。
 * 手机版 1.1.33 早就是这个写法，两台对齐。
 */
function buildMessage(toolName, args, count, threshold) {
  const why = count === threshold
    ? '你第 ' + count + ' 次用完全相同的参数调这个工具了。'
    : '已经第 ' + count + ' 次了（第 ' + threshold + ' 次提醒点），参数跟前面一模一样。';
  return {
    role: 'user',
    content: '（程序提示：' + why
      + '如果是在反复读同一个东西 ——「' + String(toolName || '') + '」参数：'
      + argPreview(args)
      + ' —— 先停一下：手上的结果是不是已经够用了？够了就往下做事，别一直重读同一个东西。）',
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}

/**
 * 【2026-11-25 加·P1-8】近似循环检测：同工具 + 参数高度相似 + **上一次失败了**。
 *
 * 为什么必须有「上一次失败了」这个前提 —— 这是被一条门禁逼出来的关键区分：
 *   · `read_file a.txt` → `read_file b.txt` → `read_file c.txt`：这是**批量干活**，天经地义；
 *   · `cat settings.json`（挂）→ `cat settings1.json`（挂）→ `cat settings2.json`：这是**猜名字磨**。
 * 两者在参数文本上长得几乎一样（相似度都能到 0.9+），**单看参数永远分不开**。
 * 唯一的区别是：后者每一次都失败了。所以近似链只在「失败之后再改」时才算数。
 * 少了这个前提，这个功能会变成「批量读文件就报你打转」的纯噪音。
 *
 * @returns {{count:number, ratio:number}|null} 够门槛就返回，否则 null
 */
function nearStreak(sid, toolName, argsStr) {
  const arr = _recent.get(sid) || [];
  const name = String(toolName || '');
  let n = 1;              // 含当前这次
  let minRatio = 1;
  /* 从最近一条往回比。断链条件三个：
   * ① 工具名不同（换工具了 = 真换路）
   * ② 相似度不够（真换了做法）
   * ③ **上一次没失败**（正常干活，不是磨）—— 这条最关键，见上面注释 */
  for (let i = arr.length - 1; i >= 0; i--) {
    const prev = arr[i];
    if (prev.tool !== name) break;
    if (!prev.failed) break;
    const r = diceSimilarity(prev.args, argsStr);
    if (r < NEAR_RATIO) break;
    n++;
    minRatio = Math.min(minRatio, r);
  }
  return n >= NEAR_THRESHOLD ? { count: n, ratio: minRatio } : null;
}

/**
 * 【2026-11-26 根治·「成功的徒劳」全部漏判】
 *
 * 上面那个 `nearStreak` 只在「失败之后改参数」时才数，这是为了不误报批量读 a/b/c.txt。
 * 但它有个**致命的盲区**：有一类打转是**每一步都成功的**。
 *
 * 实测证据（检查鱼会话，主人亲自撞上的那 58 次）：
 *   搜「查看改动」→ 命中 37 条（成功）→ 下次换个目录再搜 → 命中 50 条（成功）→ …
 *   58 次跨 9 个目录，**181/182 次返回成功**。`nearStreak` 因为「没失败」一次都没响，
 *   精确计数因为 path 每次都不同也一次都没到 3 —— 两道门禁全程空转。
 *
 * 真判据不是成败，是**「这次拿到的和上次拿到的有多少是新的」**：
 *   · 批量读 a.txt / b.txt / c.txt → 内容互不相同 → 每次都有新信息 → 不是打转；
 *   · 同一个词换 9 个目录搜 → 命中高度重叠 → 拿到的还是那批东西 → 是打转。
 *
 * 所以这里补一条独立判据：**结果指纹**。工具跑完把结果的「特征 token 集合」记下来，
 * 连续同工具、且**这次的结果有 8 成以上在之前几次里已经见过**，就算空转。
 * 参数像不像、成不成功，都不看 —— 只看「有没有拿到新东西」。
 */
const FUTILE_RATIO = 0.8;     // 结果重合度 ≥ 80% 视为「没拿到新东西」
/* 【2026-11-26】FUTILE_THRESHOLD 已由下面的 FUTILE_REPEAT 取代
 * （判据从「严格连续」放宽成「窗口内重复」，见 checkFutileResult 的注释）。
 * 常量留在这里只会成为一个「看着在生效、其实没人读」的陷阱，删掉。 */

/** 把工具结果归一成一撮特征 token：够区分「同不同」，又不至于被行号/时间戳搞乱。 */
function resultTokens(output) {
  let s = '';
  if (typeof output === 'string') s = output;
  else if (output && typeof output === 'object') {
    s = String(output.text ?? output.output ?? '');
    if (!s) { try { s = JSON.stringify(output); } catch { s = ''; } }
  }
  s = String(s || '');
  /* 行号、时间戳、纯数字这些每次都会变，先抹掉再取 token ——
   * 否则「同一批命中的行号错位」会被当成「新内容」。 */
  s = s.replace(/\b\d{4,}\b/g, '#').replace(/:\d+:/g, ':#:').replace(/\s+/g, ' ');
  const toks = new Set();
  for (const w of s.split(/[^\p{L}\p{N}_./-]+/u)) {
    if (w && w.length >= 3 && w !== '#') toks.add(w.toLowerCase());
  }
  return toks;
}

/**
 * 【2026-11-26 加·「这次到底有没有产出」——写类工具专用的第二判据】
 *
 * 实测踩到的误报（会话 smvuysskzgrs6，`write_file` 连报 29 次空转）：
 * 它的返回值是 `wrote 1983 chars to C:\...\data\.state\plan\_test_lock.mjs`。
 * 取 token 之后几乎只剩「wrote chars to 路径的各个片段」——
 * **每次写不同文件，返回值的词几乎一模一样**，重合度轻松破 80%，
 * 于是被当成「反复拿同一批结果」。
 *
 * 可那是真干活：一次一个文件、内容各不同。只靠结果文本判不出来。
 *
 * 所以写类工具单独看**它写了哪里**：把返回里那个目标路径提出来，
 * 路径**一样**才算重复（那是真的在原地打转：同一个文件反复写）。
 * 路径不同 = 每一次都是新产出，直接判为「不是空转」。
 */
const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'apply_patch', 'str_replace', 'create_file']);

/** 从写类工具的返回里抠出目标路径（抠不到就返回空串，退回按结果文本判）。 */
function writtenTarget(output) {
  let s = '';
  if (typeof output === 'string') s = output;
  else if (output && typeof output === 'object') {
    s = String(output.text ?? output.output ?? '');
    if (!s) { try { s = JSON.stringify(output); } catch { s = ''; } }
  }
  s = String(s || '');
  /* 各家写法：「wrote 123 chars to <path>」「wrote <path>」「已写入 <path>」。
   * 路径以盘符或 / 开头，取到空白/换行为止。 */
  const m = /(?:wrote\s+\d+\s+chars\s+to|wrote|已写入|已保存到)\s+([A-Za-z]:[\\/][^\r\n]+|\/[^\r\n]+)/i.exec(s);
  if (m) return m[1].trim().toLowerCase().replace(/\\/g, '/');
  return '';
}


/** 两个 token 集合的重合度（后者被前者覆盖的比例，0..1）。 */
function overlapRatio(prev, cur) {
  if (!prev || !prev.size || !cur || !cur.size) return 0;
  let hit = 0;
  for (const t of cur) if (prev.has(t)) hit++;
  return hit / cur.size;
}

/**
 * 记结果指纹 + 判「连续空转」。
 *
 * 每次工具跑完调一次。返回命中信息（够门槛才返回），否则 null。
 * 本道只提醒不拦（【1.1.57】拦截面只挂精确命中那一道，豁免 plan/watch_worker）。
 *
 * ══════════════════════════════════════════════════════════════════════
 * 【2026-11-26 修·「一直读文件却什么都不响」的第二个真因：按全局连续数，一夹就断】
 *
 * 主人报「小鱼Agent 为什么一直在读文件却不干活」。实测这个会话（搭建鱼）353 次工具调用：
 *   · 写操作只有 10 次，只读 150 次，**最长连续只读段 40 次**
 *   · 空转判据（这个函数）**总共只命中 5 次，且全是 `plan`**，全是「本来就该重复」的清单查询
 *   · 真正磨的 `search_files` / `run_command` **一次都没命中**
 *
 * 为什么没命中：老判据里这一句 `if (prev.tool !== name) break;`
 * 要求「**同一个工具全局连续**」。可真实的干活序列本身就交替：
 *     search_files search_files search_files read_file search_files
 *     run_command run_command search_files search_files run_command search_files read_file …
 * search_files 后面常跟 read_file，read_file 后面又跟 run_command ——
 * 两个工种的连续计数**互相清零**，谁都攒不到 3 次。
 * 而「换个目录搜同一个词」这种磨，恰恰是夹在别的工具之间发生的。
 *
 * 改法：**按工具各自记一条独立轨迹**，不要求全局连续。
 * 判据变成「这个工具最近的几次里，有没有连着 N 次拿到几乎一样的结果」——
 * 中间夹别的工具不再打断它（那本来就是正常的「搜一下、读一下、再搜」）。
 * 这样 `plan` 那种「本来就该重复」的调用会更容易命中，所以下面对内置重复型工具
 * 单列一份更严的阈值（见 FUTILE_EXEMPT），免得把噪声当磨。
 * ══════════════════════════════════════════════════════════════════════
 */
export function checkFutileResult(sessionId, toolName, output) {
  const sid = String(sessionId || 'default');
  const name = String(toolName || '');
  const cur = resultTokens(output);
  /* 空结果（比如纯 ERROR 或空数组）不参与判定：那属于「失败」，nearStreak 管。 */
  if (!cur.size) return null;

  /* 按「会话 + 工具」各自一条轨迹：中间夹别的工具不打断。
   * 老版是全局一条、靠 `prev.tool !== name` 判断 —— 那正是「夹一下就断」的根源。 */
  const key = sid + '\u0000' + name;
  let arr = _futile.get(key);
  if (!arr) { arr = []; _futile.set(key, arr); }

  /**
   * 【2026-11-26 再改·「跳着打转」也算，不要求严格连续】
   *
   * 先按「严格连续」改过一版，实测还是抓不到。真实序列是这样的：
   *     miss(53字) → miss(53字) → hit(110字) → miss → hit(591) → hit → miss …
   * 她搜一个不存在的词（没搜到 53 字），再搜一个存在的词（上百字），
   * 再回到那个不存在的词 —— 相邻重合度就在 0 和 100% 之间来回跳，
   * 「连续 N 次 ≥80%」永远攒不够。
   *
   * 但语义上这仍然是空转：那个「没搜到」她问了 20 次，一个字都没多拿到。
   *
   * 所以判据从「连续」放宽成「窗口内重复」：
   *   在最近 FUTILE_WINDOW 条里，**跟当前结果重合 ≥80% 的至少出现 FUTILE_REPEAT 次**。
   * 中间夹着别的结果（包括搜到了真东西）不算洗清 ——
   * 因为「同一个空结果反复拿」这件事本身就已经是信号了。
   *
   * 代价：更容易误报。所以下面两档阈值都比原来严一点
   * （3 次 → 4 次起报），并且给「重复是本职工作」的工具单列豁免。
   */
  const need = FUTILE_EXEMPT.has(name) ? FUTILE_REPEAT_EXEMPT : FUTILE_REPEAT;
  /**
   * 【2026-11-26 加·写类工具换判据：看「写了哪儿」，不看返回文本像不像】
   *
   * 见上面 writtenTarget 的注释：`wrote N chars to <path>` 这种返回，
   * 换个路径也长得一模一样，按文本判会把「一次一个文件」误报成空转。
   * 所以写类工具只认「**同一个文件**被反复写」。
   */
  const isWrite = WRITE_TOOLS.has(name);
  const curTarget = isWrite ? writtenTarget(output) : '';
  const curFp = fingerprintTokens(cur);
  let same = 0;
  let worst = 1;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (isWrite) {
      /* 写类：目标路径一样才算重复；抠不到路径就跳过（宁可漏报，不许误报） */
      if (curTarget && arr[i].target && arr[i].target === curTarget) { same++; worst = Math.min(worst, 1); }
      continue;
    }
    const r = futileOverlap(arr[i], cur, curFp);
    if (r >= FUTILE_RATIO) {
      same++;
      worst = Math.min(worst, r);
    }
  }
  const count = same + 1;   /* 算上这一次自己 */

  arr.push({ tokens: cur, fp: curFp, at: Date.now(), ...(isWrite ? { target: curTarget } : {}) });
  while (arr.length > FUTILE_WINDOW) arr.shift();
  flushLedger();   /* 【2026-12-27】记账落盘（节流）：轨迹跨轮次/跨重启不丢 */

  if (count >= need) {
    noteRepeatHit({ sessionId: sid, tool: name, kind: 'futile', count, ratio: worst });
    flushLedger(true);   /* 命中立刻把账写死，下次起轮/读回能续上 */
    return { count, ratio: worst, message: buildFutileMessage(toolName, count, worst) };
  }
  return null;
}

/** 空转判据的滑动窗口：记住这个工具最近几次结果，够看出「反复拿同一批」。 */
const FUTILE_WINDOW = 8;

/**
 * 【2026-11-26 定】窗口内「跟当前结果几乎一样」的次数门槛。
 *
 * 3 → 4：判据从「严格连续」放宽成「窗口内重复」之后会更容易命中，
 * 门槛抬一档，免得把「搜两个词、各搜两次」这种正常动作报成空转。
 * 实测那 20 次「没搜到」在同一窗口里能攒到 5~7 次，4 这个门槛抓得住、又不吵。
 */
const FUTILE_REPEAT = 4;

/**
 * 【2026-11-26 加】「重复是它本职工作」的工具：阈值放宽，别把正常调用报成空转。
 *
 * 实测证据：改判据之前这个函数唯一命中的就是 `plan` 连 3~4 次重合 81~93% ——
 * 那是在**反复看同一份清单**，本来就是该重复的动作，报出来是噪音。
 * 这类工具给更高的门槛，免得修好一个洞又制造一堆假警报。
 */
const FUTILE_EXEMPT = new Set(['plan', 'watch_worker']);
const FUTILE_REPEAT_EXEMPT = 6;

/**
 * 【1.1.68 加·同结果反复刷：升级成拦单次】
 *
 * 现场（2026-12-27 23:56–23:58 鲸落修复鱼新会话 smy60f9fkyw9j）：同一批工具每 ~10 秒
 * 重发，list_dir/know_search/list_workers/get_addon_status 同参重复到 9 次（futile
 * count=9 ratio=1），read_file 换着 limit 反复读同一批 9–28MB 大文件——精确道到 8 次
 * 就放行（本批一并修），futile 道历来只提醒不拦，于是照样转。
 *
 * 这里补第二道执行前拦截：结果指纹轨迹尾部连续 FUTILE_BLOCK_STREAK 笔完全同指纹
 * （且都在 FUTILE_BLOCK_WINDOW_MS 以内，避免把几小时前偶发同结果当循环）→ 拦下单次。
 * 豁免 plan/watch_worker（plan 有自己的状态冷却；watch_worker 反复问是本职）。
 * 「隔一次再拦」：拦完那一次打 blockedOnce 标记，下一次同调用放行（被拦不执行、
 * 不喂指纹，若每次都拦会永久冻结这个工具，连改完再读都做不到）；下次执行若还是
 * 同结果就再拦——交替减速，防死锁。
 */
export const FUTILE_BLOCK_STREAK = 6;
const FUTILE_BLOCK_WINDOW_MS = 10 * 60 * 1000;

export function checkFutileStreak(sessionId, toolName) {
  try {
    const sid = String(sessionId || 'default');
    const name = String(toolName || '');
    if (!name || FUTILE_EXEMPT.has(name)) return null;
    const traj = (_futile.get(sid + '\u0000' + name) || []).filter((e) => e && e.fp);
    if (traj.length < FUTILE_BLOCK_STREAK) return null;
    const last = traj[traj.length - 1];
    const t0 = Number(last.at || 0);
    let streak = 0;
    for (let i = traj.length - 1; i >= 0; i--) {
      const e = traj[i];
      if (!e || e.fp !== last.fp) break;
      if (t0 && e.at && (t0 - Number(e.at)) > FUTILE_BLOCK_WINDOW_MS) break;
      streak++;
    }
    if (streak < FUTILE_BLOCK_STREAK) return null;
    if (last.blockedOnce === true) { last.blockedOnce = false; return null; }
    last.blockedOnce = true;
    noteRepeatHit({ sessionId: sid, tool: name, kind: 'futileStreak', count: streak + 1, threshold: FUTILE_BLOCK_STREAK, blocked: true });
    return {
      hit: true,
      blocked: true,
      count: streak + 1,
      blockReason: '这一次没执行：你连着 ' + streak + ' 次用「' + name + '」拿到了几乎一样的结果（重合度很高）——'
        + '再换着读一遍还是同样的东西，空转解决不了问题。换工具、换参数、换角度，或者先去做别的一步。',
      message: buildFutileStreakMessage(name, streak),
    };
  } catch { return null; }
}

function buildFutileStreakMessage(toolName, streak) {
  return {
    role: 'user',
    content: '（程序提示：你连着 ' + streak + ' 次从「' + String(toolName || '') + '」拿到了几乎一样的结果，刚才那次已经拦下没执行。'
      + '别换着参数再读同一批东西了——换工具/换角度，或者先去做别的一步。）',
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}

/**
 * 【1.1.63·plan 条件豁免的执行前判定；1.1.64 改「状态无变化冷却」】执行前看：
 * 这一次 plan 只读查看，在计划**状态没变**的前提下是不是第 N 次重复。
 *
 * 判定全满足才拦（缺一放行）：
 *   ① 工具是 plan 且参数是只读查看（action 缺省/view/show/list）；
 *      create/update/add/clear 等写动作直接放行 —— 它们是记账，本职就是连调；
 *   ② plan 结果指纹轨迹（_futile 里 plan 那条）**尾部**连续
 *      FUTILE_BLOCK_PLAN_STREAK 笔指纹全都有值、且彼此相同 —— 即状态一点
 *      没变的只读查看已攒满一轮。**中间夹别的工具不打断**（1.1.63 的连查
 *      口径就是断在这里：插一下 list_dir 就解冻，过一会又查 3 次）；
 *      轨迹按工具分条，别的工具本就进不了这条轨迹。
 *   ③ 写动作复位保险：最近一笔 plan 调用是写动作（她刚亲手改过状态），
 *      放行一次再查（写动作结果指纹天然不同时本就断链，这条只兜指纹
 *      碰巧相同的边角）。
 * 满足 → blocked:true + blockReason（合成配对结果由 agent.mjs 做）；
 * 命中留痕 kind='planEmptyStreak'。
 * 只查状态、不记账（指纹轨迹只在 checkFutileResult 跑完时记，拦下这一次
 * 不执行、也不喂指纹，和精确道拦单次同先例）。
 */
export function checkPlanEmptyStreak(sessionId, toolName, args) {
  try {
    const sid = String(sessionId || 'default');
    const name = String(toolName || '');
    if (!FUTILE_BLOCK_PLAN.has(name)) return null;
    if (!isPlanReadonlyView(args)) return null;
    /* 【1.1.64·状态无变化冷却】从「连查」改「指纹尾判据」。
     *
     * 1.1.63 版看 _recent 尾部连查：中间夹一个别的工具就断链解冻。实测
     * （鲸落修复鱼 22:10–22:12）她被拦一次就插 list_dir/探 MCP，链一断
     * 再查 3 次又拦——「插一下别的工具」本身也是巡查，不是进展。
     * 真正的量该按**计划状态**算，不按相邻性算：轨迹（_futile 里 plan
     * 那条）尾部 FUTILE_BLOCK_PLAN_STREAK 笔指纹全同 = 状态没变过；
     * 中间夹别的工具不打断（轨迹本来就按工具分条，别的工具进不了这条）。
     * plan 写动作（create/update/add/clear）跑完后其结果指纹天然不同，
     * 尾部同指纹链自动断掉 = 解冻；再加显式复位保险：只要 _recent 里
     * 最近一笔 plan 调用是写动作、且它之后没有新的只读查看，放行。
     * 误伤面：正常「查计划→干活→再查」每查之间状态必变（干活必然伴随
     * update 勾步），尾部同指纹攒不满 3 笔；攒满 3 笔同指纹的只读查看，
     * 语义上就是「对着同一份清单看了三遍、中间状态零变化」。 */
    const key = sid + '\u0000' + name;
    const trajFull = _futile.get(key) || [];
    const traj = trajFull.filter((e) => e && e.fp);
    if (traj.length < FUTILE_BLOCK_PLAN_STREAK) return null;
    const lastFp = traj[traj.length - 1].fp;
    let streak = 0;
    for (let i = traj.length - 1; i >= 0; i--) {
      if (traj[i].fp !== lastFp) break;
      streak++;
    }
    if (streak < FUTILE_BLOCK_PLAN_STREAK) return null;
    /* 写动作复位保险：最近一笔 plan 调用若是写动作且其后没有新只读查看，
     * 说明状态刚刚被她亲手改过（哪怕写动作结果指纹恰好没变）——放行再查一次。 */
    const recent = _recent.get(sid) || [];
    for (let i = recent.length - 1; i >= 0; i--) {
      const e = recent[i];
      if (!e || e.tool !== name) continue;
      if (!isPlanReadonlyView(e.args)) {
        /* 写动作是 plan 的最近一笔调用：她改过状态了，但轨迹尾部仍全同
         * 只可能是写动作的输出与查看输出碰巧同指纹（或写动作没记进轨迹）。
         * 这时宁可放行一次再查——下一次查看若仍同指纹，冷却照常生效。 */
        return null;
      }
      break; /* 最近一笔 plan 是只读查看，走正常拦截判定 */
    }
    noteRepeatHit({ sessionId: sid, tool: name, kind: 'planEmptyStreak', count: streak + 1, threshold: FUTILE_BLOCK_PLAN_STREAK + 1, blocked: true });
    return {
      hit: true,
      blocked: true,
      count: streak + 1,
      blockReason: '这一次没执行：计划状态一点没变（最近 ' + streak + ' 次只读查看「' + name + '」返回完全相同）'
        + '—— 中间有没有夹别的工具不重要，状态没变，查了也白查，空查解决不了问题。'
        + '当前步该干什么就去干当前步：读文件、改文件、跑验证、说清卡点走替代路径都可以，别再对着清单空转。'
        + '（等你用 plan 写动作改了状态——建步/更新/勾步——再查就是新的，放行。）',
      message: buildPlanEmptyMessage(streak + 1),
    };
  } catch { return null; }
}

/** plan 空查被拦时同批注入的提醒（一次性形制，与 buildMessage 同款，不落历史）。 */
function buildPlanEmptyMessage(count) {
  return {
    role: 'user',
    content: '（程序提示：计划状态没变，你刚又只读查看了第 ' + count + ' 次，返回内容完全相同。'
      + '刚才那一次已经拦下没执行。状态没变就别再查清单了 —— 插别的工具巡查一圈也不算进展；'
      + '直接去执行当前步，或者先说清卡在哪、走替代路径。用 plan 写动作改状态后，随时可以再查。）',
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}


/* _futile 已在文件上方账本节开头统一声明（见「声明顺序」注解），这里不再重复声明。 */

function buildFutileMessage(toolName, count, ratio) {
  return {
    role: 'user',
    content: '（程序提示：你已经连着 ' + count + ' 次用「' + String(toolName || '') + '」拿到了**几乎一样的东西**'
      + '（重合度 ' + Math.round(ratio * 100) + '%）。参数可能每次都不一样，但你**没有拿到新信息**。\n'
      + '这是空转，不是干活。三选一：\n'
      + '① 换个角度 —— 你现在缺的是「结论」还是「更多同类结果」？如果是前者，别再搜了，去读那几处命中的上下文；\n'
      + '② 换个工具 —— 搜不出来就用 read_file 直接读那个文件，或者 list_dir 看结构；\n'
      + '③ 已经有了就往下走 —— 手上的结果够支撑下一步就直接动手，别追求「搜全」。\n'
      + '\n（提醒一次，不影响你继续调工具。）',
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}

/** 往滑动窗口里记一条（给下一次判定用）。failed 先留空，等结果回来再补。记完落盘（节流）。 */
function pushRecent(sid, toolName, argsStr) {
  const arr = _recent.get(sid) || [];
  arr.push({ tool: String(toolName || ''), args: String(argsStr ?? ''), failed: null });
  while (arr.length > NEAR_WINDOW) arr.shift();
  _recent.set(sid, arr);
  flushLedger();
}

/**
 * 【2026-11-25 加·P1-8】记一次工具结果。
 *
 * 必须在工具**跑完之后**调（`checkRepeat` 是在跑之前调的，那时还不知道成败）。
 * 只标最近那条同工具的记录 —— 失败之后再改参数重试，才叫「磨」。
 */
export function noteToolResult(sessionId, toolName, ok) {
  const sid = String(sessionId || 'default');
  const arr = _recent.get(sid);
  if (!arr || !arr.length) return;
  const name = String(toolName || '');
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].tool === name) { arr[i].failed = !ok; flushLedger(); return; }
  }
}

/**
 * 【2026-11-25 加·P1-8】近似循环的提示文案。
 *
 * 跟「完全相同」那条语气不同：完全相同是「你别重读了」，
 * 近似是「你在改一点点再试 —— 停下，要么换路要么说清卡在哪」。
 * 后者才是主人说的「一根筋」正面像。
 */
function buildNearMessage(toolName, args, near) {
  return {
    role: 'user',
    content: '（程序提示：你已经连着 ' + near.count + ' 次用**几乎一样**的参数调「'
      + String(toolName || '') + '」了（相似度 '
      + Math.round(near.ratio * 100) + '%）。最近这次参数：' + argPreview(args)
      + '\n这是典型的「改一点点再试，一路磨下去」。**别再磨了** —— 三选一：'
      + '\n① 换工具（比如命令拼路径挂了就换 read_file / list_dir）；'
      + '\n② 换思路（拆小、绕路、找现成脚本）；'
      + '\n③ 真的都不通了，就用 plan action:"replan" 换路，或者直接说清卡在哪。'
      + '\n原样再试第四次是浪费时间。）',
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}

/**
 * 记一次调用，看是否命中阈值。
 *
 * @param {string} sessionId 会话键（空则退化为 'default'，各会话仍分开）
 * @param {string} toolName  工具名
 * @param {string|object} args 参数（原始 JSON 字符串或对象都行）
 * @returns {{hit:false,count:number}|{hit:true,count:number,threshold:number,message:object,blocked?:true,blockReason?:string}}
 *
 * 【1.1.57 起】精确命中（阈值 3/5/8）且工具不在豁免名单（plan/watch_worker）里时，
 * 返回多带 `blocked:true + blockReason`——调用方据此**只拦下这一次调用**、合成配对
 * 工具结果说明已重复 N 次，整轮不终止、不无声跳过。近似与结果指纹两道不带 blocked，
 * 仍只是提醒。被拦下那一次照样计数留痕，正是因为它会再撞上阈值点才需要拦截。
 */
export function checkRepeat(sessionId, toolName, args) {
  const sid = String(sessionId || 'default');
  let table = _tables.get(sid);
  if (!table) { table = new Map(); _tables.set(sid, table); }

  const key = repeatKey(toolName, args);
  const count = (table.get(key) || 0) + 1;
  table.set(key, count);

  /* 【2026-11-25 加·P1-8】先算近似链：完全相同的会先命中阈值，但近似链要独立记账。
   * 顺序有讲究 —— 近似判定必须在 pushRecent 之前跑，否则当前这次会跟自己比。 */
  const near = nearStreak(sid, toolName, normalizeArgs(args));
  pushRecent(sid, toolName, normalizeArgs(args));

  let threshold = REPEAT_THRESHOLDS.find((t) => t === count);
  /**
   * 【1.1.68 修·超过最后阈值后持续拦】
   *
   * 2026-12-28 00:00 鲸落修复鱼新会话（smy60f9fkyw9j）实测：同一批调用
   * （list_dir "." / know_search / list_workers / get_addon_status）每一轮原样重发，
   * 精确道只在 3/5/8 三个点拦过单次，第 9 次起 `find(t => t === count)` 找不到
   * 阈值就 `hit:false` 全放行 —— 留痕里 futile 计数到 9、ratio=1 还在刷。
   * 阈值点是「第一次提醒」的节奏，不是「第 9 次之后就合法」；过了最后阈值
   * 仍按最后一个阈值（8）持续判、持续拦单次，直到主人发新话清账为止。
   */
  const _lastT = REPEAT_THRESHOLDS[REPEAT_THRESHOLDS.length - 1];
  if (!threshold && count > _lastT) threshold = _lastT;
  if (!threshold) {
    /* 【2026-11-25 修·近似别抢精确的活】
     * 完全相同已经数到 NEAR_THRESHOLD 次以上时，精确那条账本本来就在管
     * （3/5/8 各报一次），近似再报就变成「第 4、6、7 次也报」—— 纯噪音。
     * 所以：精确计数已经够得着近似门槛，就说明这是「原样重试」而不是
     * 「改一点点再试」，交给精确那条路去管，这里闭嘴。
     */
    if (near && count < NEAR_THRESHOLD) {
      noteRepeatHit({ sessionId: sid, tool: String(toolName || ''), kind: 'near', count, threshold: NEAR_THRESHOLD, ratio: near.ratio });
      flushLedger(true);
      return { hit: true, count, threshold: NEAR_THRESHOLD, near: true, message: buildNearMessage(toolName, args, near) };
    }
    return { hit: false, count };
  }
  const _blocked = !REPEAT_BLOCK_EXEMPT.has(String(toolName || ''));
  noteRepeatHit({
    sessionId: sid, tool: String(toolName || ''), kind: 'exact', count, threshold,
    ...( _blocked ? { blocked: true } : {}),
  });
  flushLedger(true);
  const _out = { hit: true, count, threshold, message: buildMessage(toolName, args, count, threshold) };
  if (_blocked) {
    _out.blocked = true;
    _out.blockReason = '这一次没执行：你已经用完全相同的参数调「' + String(toolName || '') + '」'
      + '第 ' + count + ' 次了（' + (count > threshold
        ? '已超过最后阈值 ' + threshold + '，同参数重发不再放行'
        : '前面第 ' + threshold + ' 次提醒点就已经说过「别再重读同一东西了」') + '）。'
      + '手上那几份结果够用就往下做事；不够用就换个角度/换个参数/换个工具，别再原样重发。';
  }
  return _out;
}

/**
 * 主人发新话：这个会话的计数从头来过（她换了任务，旧账不再算）。
 *
 * 【2026-12-27 改·清零收口】这一刀之后**只有这条路能清账**：
 * `runAgent` 开头那句无条件 `noteUserMessage` 已改成「只在 `freshUserTurn` 时才调」
 * （见 agent.mjs）。自动续轮（断流重续 / 排队接续 / 重启续答 / peer 叫醒）起轮不走这里，
 * 账本跨子轮次累加 —— 这正是鲸落那种「每子轮一个、跨轮刷几十次」要的口径。
 * 清是真清：内存删 + 账本立刻重写（force），读回也不会把旧账复活。
 */
export function noteUserMessage(sessionId) {
  const sid = String(sessionId || 'default');
  _tables.delete(sid);
  /* 【2026-11-25 加】近似窗口也要清 —— 主人换了任务，之前那串「近乎一样的调用」
   * 是上一个任务的，拿去判新任务会冤枉她。 */
  _recent.delete(sid);
  /* 【2026-11-26 加】结果指纹同理：上一轮搜的东西跟这一轮没关系，
   * 不清的话「换个任务接着搜另一个词」会被算成「还在搜同一批」。
   * 【2026-11-26 改】键已改成 `sid\0工具名`，一个会话有多条轨迹，得按前缀全清。 */
  dropFutileOf(sid);
  flushLedger(true);
}

/** 【2026-11-26 加】按会话前缀清掉结果指纹轨迹（键是 `sid\0工具名`，不能只删裸 sid）。 */
function dropFutileOf(sid) {
  const p = String(sid) + '\u0000';
  for (const k of [..._futile.keys()]) {
    if (k === String(sid) || k.startsWith(p)) _futile.delete(k);
  }
}

/** 测试 / 收尾用：不给 sessionId 就全清，给了就清那一个会话。清内存的同时强制落盘，
 *  免得下次 loadLedger 又把旧账读回来串到别的测试上。 */
export function resetRepeat(sessionId) {
  if (sessionId === undefined || sessionId === null) {
    _tables.clear();
    _recent.clear();
    _futile.clear();
  } else {
    const sid = String(sessionId);
    _tables.delete(sid);
    _recent.delete(sid);
    dropFutileOf(sid);
  }
  flushLedger(true);
}

/** 【测试/收尾用】把当前内存账强制落盘（与 resetRepeat 的 flush 同一口气，给门禁断言用） */
export function _flushLedgerForTest() {
  try { flushLedger(true); } catch {}
}

/** 【测试/收尾用】账本与命中日志的绝对路径（门禁要核对落盘实况） */
export function _repeatLedgerPaths() {
  return { ledger: ledgerPath(), hits: hitsPath() };
}
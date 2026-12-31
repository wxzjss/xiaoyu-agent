/**
 * 压缩内核（2026-11 全面重做）
 *
 * ============ 为什么推倒重来 ============
 *
 * 老路子（compress.mjs 里那一千五百多行）的病根只有一个：
 * **「什么时候该压」这件事交给了我自己判断。**
 *
 * 具体是这样的：每轮开头程序偷偷跑一次 dryPlan 探线，超线了就往对话里塞一句
 * 「【该你自己压了】」，等我下一轮看见它、想起来、动手写压缩记忆、再下一轮才真压。
 * 中间任何一环掉链子（我忙着跑命令没看见 / 写了我没存 / 存了没读回来），
 * 历史就一路涨到网关打回 400，整个会话当场死掉。
 * 主人看到的「工作鱼2 撑到 2.3 倍、工作鱼3 撑到 3.0 倍」全是这么来的。
 *
 * 所以新内核把职责劈成两半：
 *   · **什么时候压** —— 程序说了算，到线就动手，一次都不等我。
 *   · **压什么、留什么** —— 我说了算，只认我亲手写的压缩记忆，程序一个字不代笔。
 *
 * ============ 三层，从便宜到贵 ============
 *
 *   L1 出门截断     tools.mjs 的 clipToolResult：工具输出超长就落盘、只回头尾。
 *                   （已上线，见提交 f26c105）
 *   L2 历史瘦身     slimHistory：把旧的工具结果、超长的旧正文换成一行占位，
 *                   原文全部落盘可查。**不改条数、不改 id、不改顺序、不拆 tool 配对。**
 *                   不需要我参与，不花钱，随时能跑，跑一百遍结果一样。
 *   L3 真折叠       由 compress.mjs 的老流程负责（清单 + 存档 + 回退点重映射都还在），
 *                   只认我亲手写的 selfNote。
 *
 * ============ 为什么 L2 敢不经我同意就动 ============
 *
 * 因为它**不销毁任何东西**。占位行里写着原文存在哪个文件、一共多少字，
 * 我（或者主人）随时能 read_file 翻回来。真正不可逆的只有 L3，那一步必须我亲手写。
 *
 * 而实测表明 L2 一个人就能干掉绝大部分体积：老会话里工具结果常年占 53%~62%，
 * 而其中九成以上是「三个月前跑的一条命令」—— 我根本不会再去看它，
 * 但它每一轮都在吃 token 和钱。
 */
import { mkdirSync, writeFileSync, existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
/* 【2026-11-25 加】回收 slim 原文改走异步 IO：同步 statSync 全目录一遍
 * 在 16958 个文件的会话上要 128 秒，事件循环被按住 = 主人看到的「未响应」。 */
import { promises as fsp } from 'node:fs';
/* 【2026-11-27 修·identifiers 抓到的真 bug】resolve 用了却没导入 —— 摘要归档那条路会 ReferenceError。 */
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.mjs';
import { currentCalibration } from './compress.mjs';

/** 一条消息本身的固定开销（role、分隔符这些），跟老 compress.mjs 保持一个口径。 */
const PER_MESSAGE_OVERHEAD = 4;

/** 落盘形态的图片只记了路径、还没 inflate，按保守值估一笔，宁可高估。 */
const IMAGE_ESTIMATE_CHARS = 10000;

/**
 * 三层闸门。
 *
 * SOFT 定 0.55 是拿实测数字倒推的，不是随手挑的：
 *   · 这个程序的历史里工具结果常年占 53%~62%，而其中九成以上是三个月前跑的命令；
 *   · 一轮里我可能连着跑十几个工具，每跑一个体积就跳一格，跳十几格就是十来个点；
 *   · 老代码在 40% 就开始擦工具过程（`thinHistory`），跑下来没出过事，
 *     说明 40% 动手是安全的 —— 55% 比它晚，但擦得更彻底（连参数一起收）。
 *
 * 等到 1.0 再动手的教训是现成的：工作鱼3 撑到 3.0 倍、code:11115，
 * 就是「以为还宽裕」的代价 —— LLM 的窗口是硬上限，越线不是变慢，是当场死。
 *
 * HARD 0.80 是「不能再拖」的线：这时候 L2 已经跑过，还超说明旧工具结果这条路
 * 已经榨干，剩下能动的只有整段对话 —— 那一步必须我亲手写摘要。
 * 留 20% 缓冲给「折叠本身」，折完落回 0.3~0.5 才有意义。
 */
/**
 * 【2026-11-07 根治·把瘦身线提前】
 *
 * 原来 SOFT 0.55 / HARD 0.80。实测代价是：大会话一直撑到 40 万 token 才动手，
 * 而**每一轮、每一次工具调用都要重新背上这一整坨**。翻真实会话，工具结果占了
 * 上下文的 91%~97% —— 也就是说每多跑一轮，多背的都是旧命令的原文。
 *
 * 现在 0.45 / 0.70：
 *   · SOFT 提前到 45% —— 早一点把旧工具结果擦成结论，别让它们跟着跑一晚上；
 *   · HARD 提前到 70% —— 留 30% 缓冲给折叠本身（折完落回 0.3~0.5 才有意义）。
 *
 * 为什么不怕「改历史废缓存」：slimHistory 是**幂等**的（瘦过的带标记，下一轮不再动）。
 * 所以它只在跨线那一刻改一次历史、废一次缓存，之后前缀重新稳定、缓存照常命中。
 * 反过来，拖着不瘦，是每一轮都在为那些旧原文付钱。
 */
export const SOFT_RATIO = 0.45;
export const HARD_RATIO = 0.7;

/**
 * 【2026-11-07 加·绝对线：不管窗口开多大，背这么多就已经慢了】
 *
 * 只按比例判是不够的 —— 主人在界面里把模型切成了「自动档」，
 * 那个模型窗口 **1,000,000 token**，45% 就是 45 万。
 * 于是会话一路涨到 43 万 token，按比例算还是很「宽裕」，一次都不瘦身。
 *
 * 可「不会死」和「不慢」是两件事：每一轮、每一次工具调用都要把这一整坨
 * 重新发一遍，token 越多首字越慢、越贵。窗口再大也改不了这件事。
 *
 * 所以再加一条按绝对量算的线：
 *   · 12 万 token 起就开始把旧工具结果擦成结论（SOFT）；
 *   · 25 万 token 就是「必须折」了（HARD）。
 * 这两条跟比例取「谁先到」，窗口大也拦不住它提前瘦。
 *
 * 【2026-11-26 严检·确认这是有意的，不改】
 * 实测触发点：32K 窗口 47% / 128K 45% / 512K 24% / 1M 12%。
 * 我第一反应是「1M 窗口 12% 就压 = 过度压缩」，差一点就把它改成「绝对线不许早于比例线」。
 * 但**注释已经写明了理由**：每轮、每次工具调用都要把整段历史重发一遍，
 * token 越多首字越慢越贵，窗口再大也改不了这件事 —— 12 万 token 起擦旧结果是**故意**的。
 * 而且主人报的「越压越碎（一轮压 41 次）」是另一个病，已经由 `compressedThisTurn` 治掉了。
 * **教训：看到数字不合直觉，先去读它旁边那段理由，再决定是不是 bug。**
 */
export const SOFT_ABS_TOKENS = 120_000;
export const HARD_ABS_TOKENS = 250_000;

/**
 * 【保命线】到了这条线，就不等我了。
 *
 * 主人 2026-10-30 的死命令是「压缩必须我自己写，不许外包给模型」，我一直照办 ——
 * 但四个会话死在同一件事上：**我忙着干活，忘了写**。工作鱼2 撑到 2.3 倍、
 * 工作鱼3 撑到 3.0 倍（code:11115 prompt is too long）当场终态，会话再也发不出请求。
 *
 * 「被程序折一次、事后我自己看清楚」和「会话当场死亡」之间，只能是前者。
 * 所以 93% 时程序自己动手 —— 但用的是**从我自己的话里摘下来的**机械摘要，
 * 不是叫模型代笔（那才是主人真正不许的事）。
 */
export const CRITICAL_RATIO = 0.93;

/** L2：工具结果超过这么多字就换成占位。 */
export const SLIM_TOOL_CHARS = 3000;
/** L2：assistant 正文超过这么多字就掐头保尾。 */
export const SLIM_TEXT_CHARS = 6000;
/** L2：跑命令那类工具的结果，头尾各留多少。 */
const SLIM_HEAD = 1400;
const SLIM_TAIL = 800;
/** L2：最后这么多条一个字都不碰（近况最要紧，模型下一句就靠它）。 */
export const SLIM_KEEP_TAIL = 14;
/** L2：tool_calls 里的 arguments 超过这个就截。 */
const SLIM_ARGS_CHARS = 2000;

/**
 * 【分级砍，2026-11 实测后加的 —— 这一条比上面所有阈值加起来都重要】
 *
 * 拿「干活鱼」这个真实会话（1477 条 / 685K token）量出来：
 *
 *   正文 tool          353,412 tok（51.6%）
 *   tool_calls 参数    270,311 tok（39.4%）
 *   助手正文            53,752 tok（ 7.8%）
 *
 * 可「超 3000 字的工具结果」加起来只有 46,246 tok —— 也就是说，
 * **它根本不是靠几条巨无霸撑起来的，是几百条两千多字的短结果堆出来的。**
 * 按固定字数设阈值（3000）只捞到 12.8%，剩下 87% 一滴不落地躺在上下文里。
 *
 * 所以改成按「年龄」分级：越靠前的历史砍得越狠。太老的那些本来也只剩
 * 「跑过一条命令」这个事实有用，具体输出早就不看了。
 */
export const SLIM_TOOL_NEAR = 400;
export const SLIM_TOOL_FAR = 120;
const SLIM_ARGS_NEAR = 500;
const SLIM_ARGS_FAR = 150;
/** 越靠前越狠的界线：历史前四成算「老」。 */
const SLIM_OLD_SHARE = 0.4;
/**
 * 【TimeBased·2026-12-27 加】光看索引比例判老有个盲区：一整轮工作只有十几条、
 * 又是三天前跑完的 —— 按比例全在「近档」里，永远压不到 2 档，只能留着残片每轮重发。
 * 所以补一条按真实时间的判定（OR）：消息没有更新超过这么久，就算「老」，直接按老档降。
 *
 * 30 分钟这个数：仓里没有现成的「多久算旧」时间口径可对齐 —— slim 原文回收走的是
 * 体积(128MB)+条数上限，不是时间窗（见 pruneSlimDir）；所以自定一条，理由是
 * 「一轮干活中途不会空等半小时」—— 超过半小时没再碰过这条结果，它就只剩档案价值了。
 * 本轮保护区（turnStart 之后）不受这条影响，红线在 slimHistory 里先判、这里只是放宽判老。
 */
export const SLIM_AGE_MS = 30 * 60 * 1000;
/** 近况区默认按窗口的两成半留 —— 到线时 55%，留 25%，压完落回 30% 上下。 */
export const SLIM_KEEP_TOKENS_RATIO = 0.25;

/**
 * 估 token。
 *
 * 口径跟老 compress.mjs 一致（中文 1.5 字/token），**故意估大不估小**：
 * 估小了会以为「还没到线」，等网关打回来就晚了；估大了最多多压一次。
 *
 * 图片单独算：base64 是 dataUrl 就按真实长度，只有路径就按保守常量 ——
 * 这一步以前漏过，带图的会话永远判「没超线」，一路堆到网关打回。
 */
export function estTokens(messages, sessionId) {
  let total = 0;
  /**
   * 【2026-11-01 严检：判定口径必须和量线一致】
   *
   * 原来这里一律按 1.5 字/token 硬算，而 compress.mjs 的 estimateTokens
   * 会乘一个「拿真实 usage 反校出来的 calibRatio」（实测约 1.6）。
   * 同一份历史：量线报 69.6%，这里报 43.7% —— 一个说快爆了，一个说还早，
   * 结果量线一直在催，压缩判定永远 tier=none，**永远不压**，直到撑爆。
   *
   * 现在统一走校准口径。拿不到系数就退回 1.5，绝不把这一轮带崩。
   */
  let perToken = 1.5;
  try {
    const k = Number(currentCalibration(sessionId) || 0);
    if (Number.isFinite(k) && k >= 1 && k <= 8) perToken = 1.5 / k;
  } catch { /* 读不到就用 1.5 */ }
  if (!(perToken > 0.1)) perToken = 1.5;
  for (const m of messages) {
    if (!m) continue;
    total += PER_MESSAGE_OVERHEAD;
    const raw = m.content;
    let textChars = 0;
    let imageChars = 0;
    if (Array.isArray(raw)) {
      for (const p of raw) {
        if (!p) continue;
        if (typeof p.text === 'string') textChars += p.text.length;
        else if (p.type === 'image_url') {
          const url = p.image_url && p.image_url.url;
          imageChars += typeof url === 'string' && url.startsWith('data:') ? url.length : IMAGE_ESTIMATE_CHARS;
        }
      }
    } else if (typeof raw === 'string') {
      textChars = raw.length;
    }
    if (Array.isArray(m._images) && m._images.length) {
      imageChars += m._images.length * IMAGE_ESTIMATE_CHARS;
    }
    if (textChars) total += Math.ceil(textChars / perToken);
    /* 【2026-11-05 修·两套口径对不上，导致「喊该压、压不动」】
     *
     * 图片原来也除 perToken（= 1.5/k），而 compress.mjs 那边明确**不乘**这个系数，
     * 理由是它拿「文字字符/token」实测反校出来的，套到 base64 上会把系数带偏。
     * 结果：带图会话里闸门算出的比例比真压判定高约 k 倍（实测 1.6 倍）——
     * 一边喊「到 80% 该折了」，另一边算出来只有 50%，compressHistory 返回
     * under-trigger，每轮都判定该压、每轮都压不动。
     *
     * 现在图片跟 compress 一样不乘系数：**两边算的是同一件事**。
     * 文字和 tool_calls 照旧乘（那边也是乘的）。
     */
    if (imageChars) total += Math.ceil(imageChars / 1.5);
    if (Array.isArray(m.tool_calls)) {
      let callChars = 0;
      for (const tc of m.tool_calls) {
        const f = tc && tc.function;
        if (!f) continue;
        if (typeof f.name === 'string') callChars += f.name.length;
        if (typeof f.arguments === 'string') callChars += f.arguments.length;
      }
      if (callChars) total += Math.ceil(callChars / perToken);
    }
  }
  return total;
}

/**
 * 头部有几条动不得。
 *
 * system 是设定，紧跟的那条 context user 是「规矩副本」。
 * **摘要不算头部** —— 它带 context 标记但可以再被折叠，当成头部就会永久冻在最前面，
 * 越压前面堆的摘要越多（这个坑老代码里踩过，注释还在 compress.mjs:222-229）。
 */
export function headLength(messages) {
  let n = messages[0] && messages[0].role === 'system' ? 1 : 0;
  if (messages[n] && messages[n].context && !messages[n].summary) n += 1;
  return n;
}

/**
 * 这一段历史现在处在哪一档。
 *
 * @returns {{before:number, limit:number, ratio:number, tier:'none'|'slim'|'hard'}}
 */
/**
 * 【2026-11-27 加·判据收敛成一份纯函数】
 *
 * 为什么：v1.2 的 CP-01/CP-10 指出「到线判据有两套、注释还写错数字」。
 * 这里把「比例 + 绝对量取谁先到」抽成纯函数：compactGate 调它，门禁直接枚举边界值钉死它。
 * 语义与改造前逐字等价：
 *   · ratio >= 0.70 或 abs >= 250,000  → hard（要 L3 折叠）
 *   · ratio >= 0.45 或 abs >= 120,000  → slim（只做 L2 瘦身）
 *   · 其余 → none
 * cap<=0（不限）时 ratio 记 0、只剩绝对量两条线 —— 既有行为，别改。
 *
 * @param {{ratio?:number, absTokens?:number}} [input]
 * @returns {{tier:string, reason:string, ratio:number, absTokens:number}}
 */
export function decideCompact(input) {
  const o = input && typeof input === 'object' ? input : {};
  const ratio = Number.isFinite(Number(o.ratio)) ? Number(o.ratio) : 0;
  const absTokens = Number.isFinite(Number(o.absTokens)) ? Number(o.absTokens) : 0;
  if (ratio >= HARD_RATIO) return { tier: 'hard', reason: 'ratio', ratio, absTokens };
  if (absTokens >= HARD_ABS_TOKENS) return { tier: 'hard', reason: 'abs', ratio, absTokens };
  if (ratio >= SOFT_RATIO) return { tier: 'slim', reason: 'ratio', ratio, absTokens };
  if (absTokens >= SOFT_ABS_TOKENS) return { tier: 'slim', reason: 'abs', ratio, absTokens };
  return { tier: 'none', reason: 'none', ratio, absTokens };
}

/**
 * 【#825 C 线·P0-3 单一压缩判据出口】
 *
 * 原先 agent 轮首 planTurnCompact / 批末 L2 decideCompact 与 compressHistory 内部的
 * autoRatioVerdict（30%/45%）及 cap×0.45/0.70 双跑各算各的：闸门已经 hard 喊折，
 * compressHistory 却用另一把尺子判线；闸门口径与压缩落点目标也不一致。
 *
 * 现在压缩侧的 L2/L3 档位与折叠触发线统一由本函数给出：
 *   · 底层阈值只委托 decideCompact（ratio = absTokens / window，或绝对线 12 万 / 25 万）；
 *   · tier none/slim/hard 一一对应 verdict comfortable/critical/act；
 *   · shouldFold 只在 hard 为真（L3 折叠）；slim 只触发 L2 瘦身；
 *   · foldTrigger 与 shouldFold 等价（窗口比例线与绝对线谁先到谁生效）；
 *   · judgeLine / targetAfter 是压完落点参照，不再拿临界放行的 trigger=0 当落点。
 * planTurnCompact 与 compress.mjs 的自动档分支都调它（compress.mjs 同名再导出）。
 */
export function compactDecision(input = {}) {
  const o = input && typeof input === 'object' ? input : {};
  const winNum = Number(o.window);
  const limNum = Number(o.limit ?? o.cap);
  const window = Number.isFinite(winNum) && winNum > 0 ? winNum : (Number.isFinite(limNum) && limNum > 0 ? limNum : 0);
  const rawAbs = Number(o.absTokens ?? o.tokens);
  const absTokens = Number.isFinite(rawAbs) && rawAbs > 0 ? Math.floor(rawAbs) : 0;
  const ratio = window > 0 ? absTokens / window : 0;
  const d = decideCompact({ ratio, absTokens });
  const tier = d.tier;
  const verdict = tier === 'hard' ? 'act' : tier === 'slim' ? 'critical' : 'comfortable';
  const foldTrigger = window > 0
    ? Math.max(1, Math.min(Math.floor(window * HARD_RATIO), HARD_ABS_TOKENS))
    : HARD_ABS_TOKENS;
  const slimTrigger = window > 0
    ? Math.max(1, Math.min(Math.floor(window * SOFT_RATIO), SOFT_ABS_TOKENS))
    : SOFT_ABS_TOKENS;
  const targetAfter = window > 0 ? Math.max(1, Math.floor(window * 0.15)) : 0;
  return {
    tier,
    verdict,
    tierReason: d.reason,
    reason: d.reason,
    ratio,
    window,
    absTokens,
    trigger: foldTrigger,
    foldTrigger,
    slimTrigger,
    judgeLine: slimTrigger,
    targetAfter,
    shouldSlim: tier !== 'none',
    shouldFold: tier === 'hard',
    shouldCompress: tier === 'hard',
  };
}

/**
 * 【2026-12-07 改·闸门也要能用真数】
 *
 * 量线（agent.mjs）已经改成「优先用网关回执的真实 prompt_tokens」。
 * 而这里原来只会 `estTokens`（纯本地按字符估）—— 两边口径不同，就会回到
 * 那个老症状：**量线喊「70% 极限」，闸门却算出「还没到 hard」，于是压不动**。
 * 实测两边差 1.6 倍，这种分歧一点都不小。
 *
 * 所以加一个 `realTokens` 入参：调用方手里有**仍然有效**的真值时传进来，
 * 闸门就用它判，跟量线说的是同一个数。没有真值就照旧估 —— 这时候两者又是同一个口径。
 *
 * @param {{realTokens?:number}} [opts]
 */
export function compactGate(messages, limit, sessionId, opts) {
  const before = estTokens(messages, sessionId);
  const real = Number(opts && opts.realTokens);
  /* 真值优先，但它只该替换「大小」这一件事；估出来的值照样算（下面日志要对比）。 */
  const measured = Number.isFinite(real) && real > 0 ? real : before;
  const cap = Number(limit) || 0;
  const ratio = cap > 0 ? measured / cap : 0;
  /* 【2026-11-27】判据只在 decideCompact 里写一份；这里只负责「量」。 */
  const d = decideCompact({ ratio, absTokens: measured });
  return { before: measured, estimated: before, realTokens: measured === before ? 0 : measured, limit: cap, ratio, tier: d.tier, tierReason: d.reason };
}

/**
 * 占位行长这样，靠它判断「这条已经瘦过了」，保证幂等。
 *
 * 【2026-11-26 根治·压缩做负功】原来标记是 `[已瘦身·原文 N 字，整份在 <完整绝对路径>，要原文用 read_file 读它]`，
 * 光标记本身就 121 字。而老档只留 72 字头 + 100 字尾 ——
 * **标记比它保住的内容还长**，实测 157 条压完比原文更长：
 *   原文 149 字 → 压完 284 字；原文 478 字 → 压完 613 字。
 * 压缩做了负功，还占着上下文不放。所以标记必须整条瘦下来：
 * 路径改存相对 dataDir 的短径，说明性废话全删。老档压完 250 字上下，标记只占 40。
 *
 * 前缀保留 `[已瘦身`，是为了让历史里已经写成 `[已瘦身·原文` 的老残骸照样被认出来。
 */
const SLIM_MARK = '[已瘦身';

/**
 * 拼占位标记。level=2 表示「只留指针、正文一个字不留」的狠档。
 *
 * 为什么要带 level：原来的幂等判据是 `includes(SLIM_MARK) 就跳过`，
 * 于是**一旦在近档被瘦成 1039 字的残骸，就永远是 1039 字** ——
 * 哪怕它后来变成最老的那批，也不会再被压一次。
 * 实测那个会话 528 条残骸平均 1039 字，共 54.8 万字符，
 * 占了上下文 93% 的 token，比没压过的原文（227 条平均 174 字）还占地方。
 * 带上 level 之后，「近档瘦过」的东西进了老档还能再降一级。
 */
/**
 * 【2026-12-30 加·瘦身狠档也要留一句结论】
 *
 * 旧病：2 档把工具结果正文一个字不留（只剩「已清空 N 字」），而「这条跑过得到了什么」
 * 在她脑子里只剩字数——下一轮不知道结论，就回去重读原文补证据（鲸模鱼 1532 处旧占位
 * 只剩字数、同一文件被连读 12 次就是这么来的）。信息不是被省掉，是被搬家时丢了包裹。
 * 现在降 2 档时先从原文摘一句最像结论的话（末行优先、含成败词次之、否则首行）压成 ≤90 字，
 * 拼进占位行当「结论：…」。只摘不写、零新编；摘不到就不拼（判据见 slimConclusionOf）。
 * 1 档本来就留着正文残片（头尾样本），结论已在其中，不重复拼——省 token 且不改变 1 档形制。
 */
function slimConclusionOf(s) {
  const raw = String(s || '');
  if (raw.length < 300) return '';
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 8 && l.length <= 240 && !l.startsWith('[已瘦身'));
  if (!lines.length) return '';
  /* 【判据要点】不能只认「含成败词」——真结论行与填充行都可能含「完成/结果」二字
   * （探针第37行填充含「完成」撞中）。真结论行的形状：较短(≤80)且成败信息密度高。
   * 打分：命中成败词 +2、含数字结论(共N/生成N/×N) +2、行长≤80 +1、靠后 +0.5；
   * 取最高分行（平手取靠后者）。原 PICK 词表保留（作 +2 的来源），但不再是唯一判据。 */
  const PICK = /成功|完成|已生成|已保存|已写入|已创建|输出|结果|共\s*\d+|找到|命中|不存在|没找到|失败|报错|错误|ENOENT|不存在的路径|无此|拒绝|超时|exit|code/i;
  const score = (l, i, n) => {
    let s = 0;
    if (PICK.test(l)) s += 2;
    if (/共\s*\d+|生成|保存到|已保存|完成，|成功[:：]|失败[:：]|exit\s*code|截断|省略/.test(l)) s += 2;
    if (l.length <= 80) s += 1;
    s += (i / Math.max(1, n)) * 0.5;
    return s;
  };
  let pick = '', best = -1;
  for (let i = 0; i < lines.length; i++) { const sc = score(lines[i], i, lines.length); if (sc > best) { best = sc; pick = lines[i]; } }
  if (!pick) pick = lines[lines.length - 1];
  const flat = pick.replace(/\s+/g, ' ').trim();
  return flat.length > 90 ? flat.slice(0, 90) + '…' : flat;
}

function slimNote(file, origLen, level, dead = false) {
  let rel = '';
  if (file) {
    try {
      /* 只存从 `.state` 开始的那一段（形如 `.state/slim/<sid>/0007-tool-xxx.txt`），
       * **不要相对 dataDir 拼** —— 那会拼出 `../../Roaming/小鱼Agent/data/.state/...`，
       * 往上跳三层，换个工作目录就失效，而且占字数。
       * 拼不出来（老 dataDir 布局变了）就退回存全名，总比没有强。 */
      const norm = String(file).replace(/\\/g, '/');
      const k = norm.lastIndexOf('/.state/');
      rel = k >= 0 ? norm.slice(k + 1) : norm;
    } catch { rel = ''; }
  }
  /* ══ 【2026-11-26 根治·假指针】写标记之前必须确认「这个文件真的还在」 ══
   *
   * 实测那个会话：528 条残骸里 **520 条的指针指向的文件早就被 pruneSlimDir 回收删掉了**
   * （slim 目录按条数上限滚动覆盖，1.6 小时就把 1 小时前存的原文全删了）。
   * 可标记还写着「整份 .state/slim/x/0367-tool-xxx.txt，要原文用 read_file 读它」——
   * 这是一句**假话**：下一个「我」照它去读，只会拿到 ENOENT，然后以为原文丢了。
   *
   * 更糟的是这些假指针本身还占着 54.6 万字符（92% 的上下文 token），
   * 它们是「既没有内容、又指向空气」的纯负担。
   *
   * 所以：文件不在，就别提「整份 xxx」。宁可不写路径，也不能写一条骗人的。
   * 检查用 existsSync —— 单次 stat 成本约 0.05ms，而压一次省下的是几万 token。
   */
  let alive = false;
  if (file) {
    try { alive = existsSync(file); } catch { alive = false; }
  }
  /**
   * 措辞必须分清三种状态，不能混：
   *   · 指针有效    → 「整份 .state/slim/x/0007-tool.txt，要原文用 read_file 读它」
   *   · 原文已回收  → 「原文已回收（超过保留上限）」  ← 别写「仅留指针」，它压根没指针了
   *   · 根本没存下  → 「存盘失败」
   * 早前 level=2 一律写「仅留指针」，配上已回收的原文就是**自相矛盾的假话**。
   */
  /**
   * ══ 【2026-12-27 改·占位行不许再教她回去读】══
   *
   * 原来这里写的是「，要原文用 read_file 读它」。实测后果（会话 smwcwq8lbz3ly
   * 第 525 步起）：同一个 9000 字的文件被连续读了 12 次，offset 乱序重叠，
   * 一次都没读完、一个字都没改 —— 因为**占位行本身就写着「去读它」**。
   * 程序等于每压一次就发一张「请回来重读」的请柬，她照着办了整晚。
   *
   * 工具结果的价值是**当时的发现**，而发现早被后来的结论吸收进 assistant 正文
   * 和记忆本了（这也是 level=2「正文一个字不留」的理由）。既然正文都不留了，
   * 就该明说「这一条已经看过了、别再翻」—— 而不是给一条通往原文的路。
   *
   * 路径仍然留着（人/程序排查要用），但**不配动词**：
   * 只写「存于 xxx」，不写「用 read_file 读它」。查得到 ≠ 被邀请去读。
   */
  let tail;
  if (alive) {
    /* 【2026-12-27 幂等】1 档必须留一句「这一条已经看过了」的叮嘱，
     * 2 档只留冷冰冰的路径 —— 两档长度自然拉开，降档才真的变短。
     * 原来 1 档是「整份 x，要原文用 read_file 读它」、2 档是「整份 x」，
     * 靠那句动词拉开的差距；把动词删了之后两档等长，连跑两轮才算稳定
     * （check-slim-dead-pointer ⑥ 当场抓到）。
     * 现在 1 档换成一句提醒（它本来也该有：近档留着正文残片，最容易被当成完整原文），
     * 2 档什么都不加。差距保住了，措辞也不再邀请重读。 */
    tail = '，存于 ' + rel + (level >= 2 ? '' : '（这条已经看过了）');
  } else if (dead) {
    /* 【2026-11-26】死残骸要压到**最短**，别在这行上浪费字数 ——
     * 实测 28 条死残骸只有 256 字，而完整标记约 90 字，压完还剩 90 字；
     * 既然原文已经永远拿不回来了，这句话就该只有一句。 */
    return SLIM_MARK + '·已清空 ' + origLen + ' 字，原文已回收]';
  } else {
    tail = '，存盘失败';
  }
  const kind = (level >= 2) ? (alive ? '仅留指针' : '已清空') : '原文';
  return SLIM_MARK + '·' + kind + ' ' + origLen + ' 字' + tail + ']';
}

/**
 * 只算「整份在哪」那半句 —— 给**参数分支**用（2026-11-28 加）。
 *
 * 为什么单独抽出来而不是让参数分支也调 slimNote：
 * 参数那条标记的措辞不一样（`[已瘦身·参数原文 N 字，整份 ...]`，
 * 没有「原文/仅留指针」那两档的概念），但**下半句的判据必须一模一样**：
 * 短路径（不能把本机用户名/盘符写进上下文）+ existsSync（文件没了就不许写路径）。
 *
 * 上一版参数分支自己拼 `'，整份在 ' + file`，两个判据一个都没有 —— 实测会产出
 * 指着已回收文件的假指针，而且带绝对路径。同一件事只许有一份实现。
 *
 * @returns {string} 形如 `，整份 .state/slim/x/0007-args-xxx.txt，要原文用 read_file 读它`
 *                   或 `，原文已回收` 或 `，存盘失败`
 */
function slimNoteTail(file) {
  if (!file) return '，存盘失败';
  let rel = '';
  try {
    const norm = String(file).replace(/\\/g, '/');
    const k = norm.lastIndexOf('/.state/');
    rel = k >= 0 ? norm.slice(k + 1) : norm;
  } catch { return '，存盘失败'; }
  let alive = false;
  try { alive = existsSync(file); } catch { alive = false; }
  if (!alive) return '，原文已回收';
  /* 【2026-12-27 同正文那条路】不配动词：只写「存于」，不写「用 read_file 读它」。 */
  return '，存于 ' + rel;
}

/**
 * 这条消息已经被瘦到第几档。没有标记 → 0（没瘦过）。
 *
 * 老格式（`[已瘦身·原文 N 字，整份在 ...`）一律当 1 档 —— 它确实只瘦了一级，
 * 该进老档的时候还得再降一级，不能因为「格式老」就永久占位。
 *
 * ══ 【2026-11-26 根治·假阳性】光 `includes` 判不出来，必须看**位置** ══
 *
 * 踩过的坑：`read_file src/compact-core.mjs` 读回来的就是本文件源码，
 * 里面通篇是 `[已瘦身` 的注释和字符串常量 —— 只要 includes 就命中，
 * 这条工具结果当场被判成「1 档残骸」，然后走降级分支被砍成一句话。
 * **读自己的源码 = 内容被删**，这是最恶劣的一种误杀（凶手把自己杀了）。
 *
 * 真实残骸的标记有两重特征，必须**同时**满足才认：
 *   ① 结构：`[已瘦身·原文 N 字...]` / `[已瘦身·仅留指针 N 字...]` / `[已瘦身·已清空 N 字...]`
 *      —— 光有 `[已瘦身` 三个字不算，源码里那是个字符串常量。
 *   ② 位置：2 档整条就是这一句；1 档它挂在**最末尾**，前面紧挨着截断说明。
 */
const SLIM_RE = /\[已瘦身·(?:(?:参数)?原文|仅留指针|已清空)\s*(?:(?:参数)?原文\s*)?\d+\s*字[^\]]*\]/;

function slimLevelOf(text) {
  const s = String(text || '');
  if (!s.includes(SLIM_MARK)) return 0;
  const tail = s.length > 300 ? s.slice(-300) : s;
  const m = SLIM_RE.exec(tail);
  /* 结构不对 → 不是残骸（读源码、日志里提到这个字面量都属于这种） */
  if (!m) return 0;
  /* 位置不对 → 也不是：标记必须贴在末尾 */
  const base = s.length > 300 ? s.length - 300 : 0;
  const end = base + m.index + m[0].length;
  /**
   * 【2026-12-03 修·容差 3 被 JSON 包裹吃掉】
   *
   * 判据是「标记必须贴在末尾」，容差写死 3 个字符。这个数对**纯文本残骸**成立
   * （末尾可能是 `]` 或换行），可对**参数残骸**不成立：
   * 2 档参数是 `{"_note":"[已瘦身·仅留指针 ... 要原文用 read_file 读它]"}`
   * —— 标记后面还跟着 `]"}`, 一共 3 个字符，**刚好卡在容差边缘**，
   * 实测 `levelOf` 返回 0。
   *
   * 后果不是「多压一次」这么轻：`_argsLvl=0` 于是走「正常瘦身」分支，
   * 又被 `argsLimit` 拦住 `continue` ——**降档后自己认不出来，下一轮也不会再动它**，
   * 但也不是「稳定的 2 档」，而是「一个判据看不见的 2 档」。
   *
   * 修法：把容差按**结构**算，而不是按字符数猜：
   *   · 纯文本：标记后允许 `]` / 换行 / 空白（原来 3 个字符的意图）
   *   · JSON 包裹：标记外还包着 `"}` 或 `"}]}`，一并认
   * 判据只要「标记之后没有实质正文」即可 —— 正文没了就是没了，包几个括号不影响。
   */
  const afterEnd = s.slice(end);
  /**
   * 【2026-12-03 再修·「尾部只剩结构字符」要比字符集更宽】
   *
   * 第一版写成 `/^[\s"\}\]]*$/`，只认 空白 / 引号 / 大括号 / 方括号。
   * 可真实的 JSON 包裹形态不止一种：
   *   · `{"_note":"..."}`            → 结尾 `"}`
   *   · `{"_note":"...","n":1}`      → 结尾 `","n":1}`   ← 多字段，含 `,` `:` 数字
   *   · `{"a":[{...}]}`              → 结尾 `]}]}`
   * 第二形态实测被判 0 档 —— 而这正是「参数对象除了 _note 还带别的键」的情形，
   * 也就是**最普通的那种参数**。
   *
   * 放宽到「JSON 结构字符 + 数字 + 常见键名字母」：只要求「标记之后没有任何
   * 能构成正文句子的东西」。判据重点从来不是「后面有几个字符」，而是
   * **「后面还有没有正文」** —— 正文里必然出现中文或长串自然语言。
   * 所以这里直接反向判：只要后面**没有任何中文**，就认为正文已经没了。
   */
  const justTrailer = !/[\u4e00-\u9fa5]/.test(afterEnd);
  if (!justTrailer) return 0;
  /**
   * 标记前面那一段（严格讲是「2 档=空」或「1 档=抽样内容 + 换行」）：
   *   · 2 档整条就是这一句 → before 为空
   *   · 1 档两种截法都以换行收尾 → before 以 '\n' 结尾
   * 【为什么不再要求「…（中间省略 N 字）…」】等距抽样那条路留的是
   * 「…（共 N 行，等距保留了 M 行…）…」，老格式残骸前面还可能是原文片段，
   * 要求特定措辞会把它们全判成「不是残骸」，然后**再压一遍**（存一份残骸当原文）。
   */
  const before = s.slice(0, end - m[0].length);
  /**
   * ══ 【2026-11-28 修·参数分支的换行是「字面 \n」不是真换行】══
   *
   * tool / assistant 正文是真字符串，`clipMiddle(...) + '\n' + slimNote(...)`
   * 拼出来的是**真换行（码点 10）**，`endsWith('\n')` 一下就中。
   *
   * 可 tool_calls 的 `f.arguments` 里装的是 **JSON 源码**，换行被转义成
   * `\\n`（两字节：92 + 110）。实测码点：`...88,88,92,110`。
   * 于是同一个判据在参数这条路上永远失败 → slimLevelOf 返回 0 →
   *   · 参数残骸不算残骸，永远不会被降档；
   *   · isDeadPointer 第一行就 `return false`，**死指针清理永远轮不到参数**。
   *
   * 这就是探针实测到的「原文删光、标记纹丝不动」的真因。
   * 判据放宽成「真换行 或 字面 \n」——两边都是「上一段结束了」的同一个语义。
   */
  const beforeEndsLine = before.endsWith('\n') || before.endsWith('\\n');
  /**
   * 【2026-12-03 修·JSON 外壳前缀不算「正文」】
   *
   * 2 档参数长这样：`{"_note":"[已瘦身·仅留指针 ... ]"}`
   * 标记前面那一段是 `{"_note":"` —— 既不是空、也不以换行收尾，
   * 于是被这一行判成「前面有正文、不算残骸」，`levelOf` 返回 0。
   *
   * 可 `{"_note":"` 是**我们自己加的壳**，不是正文。把它当成正文，
   * 就等于「写出去 2 档、自己看不见」—— 实测 107 条降档产物全部如此。
   *
   * 判据：前缀里只有 JSON 结构字符和 `_note` 键名 → 视为空。
   * 用白名单而不是黑名单，避免把真正文（含正常字符）误放行。
   */
  const jsonShellOnly = /^\s*\{\s*"_note"\s*:\s*"?\s*$/.test(before);
  if (before.trim() !== '' && !beforeEndsLine && !jsonShellOnly) return 0;
  /* 「已清空」＝原文已回收、正文只剩一句话，这是最深一档，不能再降了。 */
  if (s.includes('已清空')) return 2;
  if (s.includes('仅留指针')) return 2;
  return 1;
}

/**
 * 这条瘦身残骸的原文**还在不在**。
 *
 * 【为什么单独抽出来】降档逻辑要用它，近档的死残骸回收也要用它，
 * 两处判据必须完全一致，否则会出现「一边认为在、一边认为不在」的鬼故事。
 *
 * 标记里记的路径有三种历史形态（升级期间会同时存在）：
 *   ① 老绝对路径  `整份在 C:\Users\...\.state\slim\x\0007-tool.txt`
 *   ② 新短径      `整份 .state/slim/x/0007-tool.txt`
 *   ③ 早期相对    `../../Roaming/.../.state/slim/x/0007-tool.txt`
 * 三种都要能还原成真实绝对路径，还原不出来就当「已经不在」——
 * 宁可让它降档（少占地方），也不要写一句「要原文用 read_file 读它」骗下一个「我」。
 */
function slimPointerPath(text) {
  const s = String(text || '');
  /**
   * ══ 【2026-11-26 修·P0：首次匹配会把活指针判死，真丢内容】 ══
   *
   * 老写法是 `/整份(?:在)?\s*([^，\]]+)/.exec(s)` —— 没有 g，取的是**全文第一次**
   * 出现「整份」的位置。而残骸正文里「整份」完全可能先出现在讲解文字里，
   * 例如「整份写回去的时候要小心」。这时抓到的是半句中文而不是路径 →
   * looksLikePath 判否 → 返回空 → isDeadPointer 的 `if (!p) return true` 判死 →
   * **活指针被清成「原文已回收」，原文从此变成没人指得到的孤儿。**
   *
   * 实测规模：1758 条待清残骸里 **19 条的原文文件其实还在（误杀）**。
   * 样本 smwj7l4twjoa7：第 107 位就命中「整份」，真指针在 260 字处的末尾。
   *
   * 修法：只认**最后一处标记内部**。标记永远贴在末尾（slimNote 就是这么写的），
   * 所以从 `lastIndexOf(SLIM_MARK)` 往后看，既躲开了讲解文字，
   * 又同时兼容老格式（`[已瘦身 N 字，整份在 …]`）和新格式（`[已瘦身·原文 N 字，整份 …]`）。
   * 标记里没有「整份」= 压根没写路径（存盘失败 / 已回收），返回空才是对的。
   */
  const tail = s.length > 400 ? s.slice(-400) : s;
  const at = tail.lastIndexOf(SLIM_MARK);
  if (at < 0) return '';
  /**
   * 【2026-12-27 改】新措辞是「，存于 <路径>」（不再写「整份…要原文用 read_file 读它」，
   * 理由见 slimNote 注释）。解析必须两种都认 —— 盘上躺着的几十万条老残骸
   * 全是「整份」形态，只认新措辞会把它们**全部判成死指针**（比不修还糟：
   * 原文还在，却被清成「原文已回收」）。
   * 顺序：先认老的「整份」，再认新的「存于」。
   */
  const seg = tail.slice(at);
  const m = /(?:整份(?:在)?|存于)\s*([^，\]]+)/.exec(seg);
  if (!m) return '';
  const p = m[1].trim();
  if (!p || p.includes('存盘失败') || p.includes('已回收')) return '';
  /**
   * 【2026-11-26 加·路径形状必须是路径】
   *
   * 实测踩到的：`整份` 这两个字在**正常中文里也会出现** ——
   * 「整份写回去；父目录不存在会自动建」这种讲解文字，被 `整份(?:在)?\s*`
   * 一把抓成一个「路径」，然后 `resolve()` 拼出一个绝对不存在的文件，
   * 于是 isDeadPointer 认为它是死指针。
   *
   * 危害不是「多清了一条」—— 真正的危害是**反向的**：这段讲解正文本身
   * 并没有瘦身标记，slimLevelOf 会返回 0，所以 sweep 不会碰它。
   * 但只要哪天有别的调用方直接用 slimPointerPath，就会把讲解文字当路径。
   * 所以这里必须要求它**看起来真的是个文件路径**（含分隔符 + 像扩展名），
   * 否则一律返回空 —— 拿不到路径就是「死」的，判据安全侧。
   */
  const looksLikePath = /[\\/]/.test(p) && /\.[A-Za-z0-9]{1,8}$/.test(p.slice(0, 300));
  if (!looksLikePath) return '';
  try {
    if (/^[A-Za-z]:[\\/]/.test(p)) return p;
    if (p.startsWith('.state/')) return join(config.dataDir, p);
    return resolve(config.dataDir, p);
  } catch { return ''; }
}

function isDeadPointer(text) {
  const s = String(text || '');
  /* 只认真正的残骸（标记在头或尾），别把「源码里提到这个字面量」当成残骸 ——
   * 同 slimLevelOf 的坑：读 compact-core.mjs 自己的源码就会进来。 */
  if (slimLevelOf(s) === 0) return false;
  /* 已经标过「原文已回收」的，就是死的，不用再 stat 一次（热路径） */
  if (s.includes('原文已回收')) return true;
  const p = slimPointerPath(s);
  if (!p) return true;          /* 连路径都还原不出来 → 当死 */
  try { return !existsSync(p); } catch { return true; }
}

function slimDir(sessionId) {
  const sid = String(sessionId || 'unknown').replace(/[^\w-]/g, '_');
  return join(config.dataDir, '.state', 'slim', sid);
}

/**
 * 【2026-11-07 根治·瘦身只落盘不清理】
 *
 * 以前每个会话的 slim 原文只增不减，单会话能攒到 7695 个文件、拖慢启动扫描。
 * 现在每写一条就顺手裁。删的是「已瘦身的旧工具输出副本」，会话 json 里本来就有
 * 截断版，工具重跑也能重生 —— 不会丢失任何对话内容。
 *
 * 【2026-11-17 改·按体积回收，不再按个数一刀切】
 *
 * 原来写死「每会话只留最近 300 个文件」。跟文件头那句承诺对不上：
 * 「原文全部落盘可查、随时能翻回来」—— 长会话跑到第 301 条，最早的原文
 * 就被悄悄回收了，而且删的时候**不看大小、不看重要程度，只看 mtime**。
 *
 * 更糟的是反过来：300 这个大数字对「一条 2KB 的小输出」太浪费，
 * 对「一条 30MB 的构建日志」又可能撑爆磁盘。个数根本不是一个好的计量单位。
 *
 * 现在按**体积**管，配一个保底条数：
 *   · SLIM_KEEP_MAX_BYTES：这个会话的原文存档总量上限（默认 128MB，环境变量可调）；
 *   · SLIM_KEEP_MIN_FILES：不管多大，最近这么多份永远留着（默认 60）——
 *     保证「刚才那几步的原文」一定翻得回来，不会因为一条巨型日志就把它们挤没。
 * 从最新往旧累加，落到上限就停；超出的删掉。
 */
/**
 * 【2026-11-07 根治·瘦身只落盘不清理】
 *
 * 以前每个会话的 slim 原文只增不减，单会话能攒到 7695 个文件、拖慢启动扫描。
 * 现在每写一条就顺手裁。删的是「已瘦身的旧工具输出副本」，会话 json 里本来就有
 * 截断版，工具重跑也能重生 —— 不会丢失任何对话内容。
 *
 * 【2026-11-17 改·按体积回收，不再按个数一刀切】
 *
 * 原来写死「每会话只留最近 300 个文件」。跟文件头那句承诺对不上：
 * 「原文全部落盘可查、随时能翻回来」—— 长会话跑到第 301 条，最早的原文
 * 就被悄悄回收了，而且删的时候**不看大小、不看重要程度，只看 mtime**。
 *
 * 更糟的是反过来：300 这个大数字对「一条 2KB 的小输出」太浪费，
 * 对「一条 30MB 的构建日志」又可能撑爆磁盘。个数根本不是一个好的计量单位。
 *
 * 现在按**体积**管，配一个保底条数：
 *   · SLIM_KEEP_MAX_BYTES：这个会话的原文存档总量上限（默认 128MB，环境变量可调）；
 *   · SLIM_KEEP_MIN_FILES：不管多大，最近这么多份永远留着（默认 60）——
 *     保证「刚才那几步的原文」一定翻得回来，不会因为一条巨型日志就把它们挤没。
 *
 * 【2026-11-25 修·只按体积管会爆，而且「未响应」就是它】
 *
 * 主人在 19:37 报「发消息、甚至只切会话都未响应」。日志证据（diag.log / boot-cpu.cpuprofile）：
 *   `[boot-lag] 事件循环卡了 126681ms / 135692ms / 215124ms` —— 一天里几十次；
 *   火焰图里 `stat` 独占 **128 秒**，调用方就是本函数。
 * 现场：单会话 slim 目录 **16958 个文件**，34 个会话合计数万。
 *
 * 三个叠加的缺陷：
 *   ① **只按体积管，没有条数上限** → 16958 个文件才 37MB，离 128MB 上限老远，
 *      所以它们**一个都不会被删**，只会一直涨。体积和条数是两个维度，缺一不可。
 *   ② **每写一条原文就整目录 statSync 一遍**（原来挪到 setImmediate 只是让开一拍，
 *      该堵还是堵：16958 次同步 stat 在一个 tick 里干完）。
 *   ③ 清理本身同步 unlink，删几千个又是一次长阻塞。
 *
 * 现在：条数上限 + 节流（不是每条都扫）+ 全程异步（readdir/unlink 用异步版），
 * 事件循环一次都不许被它按住。
 */
const SLIM_KEEP_MAX_BYTES = (() => {
  const raw = process.env.SLIM_KEEP_MAX_MB;
  const v = Number(raw);
  const mb = Number.isFinite(v) && v > 0 ? v : 128;
  return Math.floor(mb * 1024 * 1024);
})();
const SLIM_KEEP_MIN_FILES = 60;
/**
 * 【条数上限】体积之外的第二道闸。
 *
 * 为什么必须有：小文件（几百字节的工具输出）攒到几万个也压不到 1MB 的上限，
 * 光靠体积永远回收不到，而 scandir/stat 的成本是**随条数线性涨**的。
 *
 * 【2026-11-26 改·1500 → 6000，因为「原文随时能翻回来」这句承诺是假的】
 *
 * 实测主人那个长会话（11000+ 条历史）：slim 目录稳稳停在 1500 个文件、共 1.89MB，
 * **跨度只有 1.6 小时**；历史里 528 条带指针的占位符，**520 条的原文已经被删了**。
 * 也就是说占位符上写着「要原文用 read_file 读它」，那个文件早就不在了 ——
 * 下一轮的她照着去读，读到 ENOENT，只能重新搜一遍。
 * 这就是「压缩把发现弄丢了」最后一环，比标记太长更坑：标记至少还留着残骸。
 *
 * 为什么敢放宽：体积闸是 128MB，而实测平均一条只有 1.3KB ——
 * 按这个平均值 128MB 能装 **10 万个**。旧的 1500 条把体积闸架空了 68 倍，
 * 真正决定「能翻回多久」的是条数，不是体积，这跟设计本意完全反了。
 *
 * 6000 条 ≈ 8MB，离体积闸还有 16 倍余量，同时把可翻回窗口从 1.6 小时拉到 6 小时以上。
 * 而当初定 1500 的唯一理由是「同步 stat 全目录会卡 128 秒」——
 * 那个问题 2026-11-25 已经用「全异步 + 20 秒节流 + 文件名时间戳排序」根治了
 * （见 check-slim-prune-nonblocking.mjs 11 条门禁），条数闸不必再替它背锅。
 */
const SLIM_KEEP_MAX_FILES = (() => {
  const raw = process.env.SLIM_KEEP_MAX_FILES;
  const v = Number(raw);
  return Number.isFinite(v) && v > SLIM_KEEP_MIN_FILES ? Math.floor(v) : 6000;
})();
/**
 * 【节流】同一个会话最多每 20 秒扫一次目录。
 *
 * 原来「每写一条就扫一遍」，一轮续跑存几十条原文 = 几十次全目录扫描。
 * 攒着扫不影响正确性：上限是软的，晚 20 秒回收不会让磁盘爆。
 */
const SLIM_PRUNE_MIN_GAP_MS = 20000;
const __slimPruneAt = new Map();   // sessionId → 上次真正扫描的时间戳
const __slimPruneBusy = new Set(); // 正在扫的会话，别并发重入
/**
 * 【2026-11-27 加】死指针清理的「已扫水位」：sessionId → { len, fp }。
 * 详情见 sweepDeadPointers 里那段注释。这个 Map 只在进程内有效，
 * 重启后第一轮全量扫一次 —— 那一次是必要的，正好把积压清掉。
 */
const __deadSweepMark = new Map();

/**
 * 异步回收超编的原文副本。**不返回 Promise 给调用方等** —— 存盘路径不该被它拖住。
 *
 * 关键设计：先 readdir（拿到 dirent，不用逐个 stat），
 * 只在**确定要删**的时候才去碰文件；条数超了就纯按 mtime/名字裁，连 size 都不用读。
 */
function pruneSlimDir(sessionId, opts) {
  const sid = String(sessionId || 'unknown');
  /* ── 节流：刚扫过就跳过 ── */
  if (!(opts && opts.force)) {
    const last = __slimPruneAt.get(sid) || 0;
    if (Date.now() - last < SLIM_PRUNE_MIN_GAP_MS) return;
  }
  if (__slimPruneBusy.has(sid)) return;
  __slimPruneAt.set(sid, Date.now());
  __slimPruneBusy.add(sid);

  let dir;
  try { dir = slimDir(sid); } catch { __slimPruneBusy.delete(sid); return; }

  // withFileTypes：一次 readdir 拿到名字+类型，不必对每个文件 stat
  fsp.readdir(dir, { withFileTypes: true }).then((ents) => {
    const names = [];
    for (const e of ents) {
      if (e.isFile() && e.name.endsWith('.txt')) names.push(e.name);
    }
    if (!names.length) return [];

    /* 文件名形如 `0012-tool-1730000000000.txt`，末尾时间戳就是写入顺序，
     * 比 stat().mtime 便宜一个数量级（不碰 inode）。
     *
     * ══ 【2026-11-26 根治·一颗老鼠屎坏一锅粥】 ══
     *
     * 老代码是 `if (!names.every((n) => stampOf(n) > 0)) return [];` ——
     * **只要目录里有一个文件名不含 10 位时间戳，整个目录从此一条都不回收。**
     * 实测后果：`.state/slim/__probe_slim__`（11-21 那版门禁没做隔离，把探针写进真实目录）
     * 里面 75 个文件混着不同年代的命名形态，只要混进一个认不出的名字，
     * 这个目录就永远涨、永远不回收。任何一次手工排查、任何一次命名规则调整
     * 留下的旧文件，都会把回收锁死。
     *
     * 修法：**逐个判**，认得出时间戳的才参与排序回收；认不出的原地不动
     * （不动比误删安全）。这样一颗老鼠屎只保住它自己，不会连累整锅粥。
     */
    const stampOf = (n) => {
      const m = /-(\d{10,})\.txt$/.exec(n);
      return m ? Number(m[1]) : 0;
    };
    /* 认不出时间戳的单独留出来，绝不参与删除 —— 万一是别人的东西，宁可占点地方 */
    const known = names.filter((n) => stampOf(n) > 0);
    if (known.length <= SLIM_KEEP_MIN_FILES) return [];

    known.sort((a, b) => stampOf(b) - stampOf(a));   // 新的在前

    /* 两道闸取「更严的那个」：
     *   条数闸 —— 留 SLIM_KEEP_MAX_FILES 个（2026-11-25 补，防小文件堆成万级）
     *   体积闸 —— 从新往旧累加，超过 SLIM_KEEP_MAX_BYTES 停手
     * 体积要 size，但**只 stat 通过条数闸的那 ≤1500 个，而且走异步**：
     * 本机同步 stat 一次约 7.5ms（杀毒软件在拦），1500 次同步 = 11 秒白卡，
     * 异步并发虽然总耗时相近，但不占事件循环 —— 界面照常响应。 */
    const byCount = Math.min(known.length, SLIM_KEEP_MAX_FILES);
    const head = known.slice(0, byCount);
    return Promise.all(head.map((n) => fsp.stat(join(dir, n)).then((st) => ({ n, size: Number(st.size) || 0 })).catch(() => ({ n, size: 0 }))))
      .then((infos) => {
        let bytes = 0;
        let keep = 0;
        for (let i = 0; i < infos.length; i += 1) {
          const underMin = keep < SLIM_KEEP_MIN_FILES;
          if (!underMin && bytes + infos[i].size > SLIM_KEEP_MAX_BYTES) break;
          bytes += infos[i].size;
          keep += 1;
        }
        /* 只从 known 里挑要删的；unknown 一律不碰（宁可占点地方，也不误删来历不明的文件） */
        return known.slice(Math.max(keep, SLIM_KEEP_MIN_FILES));
      });
  }).then((drop) => {
    if (!drop || !drop.length) return;
    /* 异步 unlink 一批：删几千个也不占事件循环（本机 rmSync 还被 shim 换成丢回收站，更慢） */
    return Promise.all(drop.map((n) => fsp.unlink(join(dir, n)).catch(() => {})));
  }).catch(() => {}).finally(() => { __slimPruneBusy.delete(sid); });
}

/**
 * 把要被换掉的那段原文存盘，返回可读路径。
 *
 * 存不下来也照样瘦 —— 存盘是加分项，不能因为它失败就把整轮卡住。
 * 但一定要**在改消息之前**存，改完手上就没这个东西了。
 */
function saveSlimOriginal(sessionId, index, role, text) {
  try {
    const dir = slimDir(sessionId);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, String(index).padStart(4, '0') + '-' + role + '-' + Date.now() + '.txt');
    writeFileSync(file, String(text), 'utf8');
    /* 【2026-11-13 修·重启慢（boot-cpu 火焰图第二热点）】每次存原文都全目录
     * statSync 排一遍队再删超编的 —— 开机续跑一轮要存几十条原文，就是几十次
     * 全目录 stat（火焰图里 0.94s，全部砸在「窗口还没画完」的启动窗口里）。
     * 挪到 setImmediate：存盘的关键路径（不丢原文）照旧，清理让一步。 */
    try {
      if (typeof setImmediate === 'function') setImmediate(() => { try { pruneSlimDir(sessionId); } catch {} });
      else pruneSlimDir(sessionId);
    } catch {}
    return file;
  } catch {
    return '';
  }
}

/**
 * 掐头保尾地截一段文本。
 *
 * 【为什么必须保尾巴】报错原文全在最后：node 的 `Error: ... at ...`、
 * python 的 Traceback、编译器最后那句 `2 errors`。只留开头等于把最要命的那几行扔了。
 */
function clipMiddle(s, head, tail) {
  const str = String(s);
  if (str.length <= head + tail + 40) return str;
  const cut = str.length - head - tail;
  return str.slice(0, head) + '\n…（中间省略 ' + cut + ' 字）…\n' + str.slice(str.length - tail);
}

/**
 * ══ 【2026-11-28 修·技能正文被当成列表抽成残句】 ══
 *
 * 上面那条「按行等距抽样」修好的是**列表型**结果（搜索结果 / 目录清单），
 * 但快照里还有第二类东西长得很像列表、含义完全相反：**有顺序的步骤文档**。
 * 最典型的就是 `use_skill` 读进来的技能正文 —— 它一行一句、行多行短、
 * 不缩进也不以 `{` `;` 结尾，`clipLinesEvenly` 的三个结构特征全都击中。
 *
 * 实测（真实技能 coding-discipline，5858 字 / 169 行，走真实 slimHistory）：
 *
 *   老档：5858 → **82 字**（只剩一句占位），7 个章节标题 **0/7** 保住
 *   近档：5858 → **603 字**，7 个章节标题 **1/7**，代码围栏 **0/2**（配不成对）
 *
 * 这比「没读到」更糟：历史里明明有一次 `use_skill` 的调用记录，
 * 她以为自己读过这门手艺，实际拿到的是一堆互不相连的碎片 ——
 * 于是照着碎片瞎做，或者（更常见的）再 `use_skill` 一遍，白烧一轮上下文。
 *
 * 「列表」和「步骤文」的区别不在长短，而在**行的可交换性**：
 *   · 搜索结果第 3 条和第 7 条互换，信息一点不少 → 抽样是对的
 *   · 步骤文档「第二步」和「第四步」互换，顺序就废了 → 抽样等于毁掉它
 *
 * 纯结构怎么分出来？不看工具名（工具名会变），看三件事：
 *   ① 有没有 Markdown 标题（`## ` 开头）—— 步骤文的骨架
 *   ② 有没有代码围栏（```）—— 列表不会用
 *   ③ 行的长度是否**参差**：步骤文有一句话一行、也有整段解释；
 *      列表型（`path:line: text`、目录项）的每行长度高度接近
 *
 * 判据的偏向：**认错方向要偏向「不动它」**。
 * 把列表误判成步骤文 → 走掐头保尾（老行为，能读，只是丢中间）；
 * 把步骤文误判成列表 → 抽出残句（难读，且看起来像读过）。后者危害大得多。
 *
 * @returns {boolean} true = 这份东西是「有顺序的文档」，不该按行抽样
 */
function looksOrderedDoc(lines, str) {
  if (lines.length < 8) return false;

  /* ① 有 Markdown 标题：步骤文的强信号。列表型结果里几乎不会出现 `## xxx`。 */
  let headings = 0;
  /* ② 有代码围栏 */
  let fences = 0;
  /* ③ 行长方差：参差 = 文档，接近 = 列表 */
  const lens = [];
  for (const l of lines) {
    if (/^#{1,6}\s+\S/.test(l)) headings += 1;
    if (/^\s*```/.test(l)) fences += 1;
    const t = l.trim();
    if (t) lens.push(t.length);
  }

  /* 标题 ≥2 个基本可以断定是有结构的文档（一个标题可能是巧合） */
  if (headings >= 2) return true;
  /* 有代码围栏的，按行抽必然把块抽碎 */
  if (fences >= 2) return true;

  /* 方差判据：有内容的行，长度分布有多散。
   * 列表型 `a/b/c.js:12: xxx` 每行都差不多长 → 变异系数低；
   * 文档型「一句话」「一整段解释」混排 → 变异系数高。
   * 阈值 0.85 是量出来的：真实技能 1.15~1.6，真实搜索结果 0.2~0.6。 */
  if (lens.length >= 8) {
    const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
    if (mean > 0) {
      const varc = lens.reduce((a, b) => a + (b - mean) * (b - mean), 0) / lens.length;
      const cv = Math.sqrt(varc) / mean;
      if (cv >= 0.85) return true;
    }
  }

  /* ④ 兜底：单行平均长度两极化也不像列表 —— 列表型的均行长度通常落在 20~120 之间，
   * 文档型要么很短（一行一句话）要么有超长行（整段解释）。 */
  const avg = str.length / Math.max(1, lines.length);
  const longest = lens.length ? Math.max(...lens) : 0;
  if (longest > avg * 6 && avg < 40) return true;

  return false;
}

/**
 * 【2026-11-26 根治·压缩把「发现」砍掉了】
 *
 * 这是主人问「压缩会不会把不该删的删了」的正面答案：**会，而且砍的正是最值钱的部分。**
 *
 * 实测证据（检查鱼那个会话）：
 *   搜「查看改动」返回 37/50 条「文件:行号:那一行」，她用 clipMiddle 压完之后
 *   留下的是头 200 字（无关的函数开头）+ 尾 100 字（半句话），
 *   **中间 672 字里 `pvResolveKey` 的 key 前缀解析逻辑整段没了**。
 *   下次她回头看历史，只看到半截代码 —— 不记得查到过什么，于是再搜一遍。
 *   同一个词搜了 58 次，跨 9 个目录。
 *
 * 为什么 clipMiddle 天然不适合这类内容：它的假设是「结论在头、报错在尾、中间是细节」，
 * 这对**单一长文本**（源码、日志、报错）成立；但**列表型结果**（搜索结果、目录列表、
 * grep 输出）的有效信息是**均匀分布**在每一行上的，砍掉中间等于砍掉一半发现。
 *
 * 所以列表型内容单开一条路：**按行等距抽样**，让留下的每一行都代表一段被省掉的区间。
 * 判断是不是列表型用「行数多 + 每行都短」这个纯结构特征，不看工具名
 * （工具名会变，结构特征不会）。
 *
 * @returns {{text:string, dropped:number}} dropped>0 表示确实抽掉了东西
 */
function clipLinesEvenly(s, budget) {
  const str = String(s);
  if (str.length <= budget) return { text: str, dropped: 0 };
  const lines = str.split('\n');
  /* 只有「至少 8 行、且平均每行 ≤ 160 字」才算列表型。
   * 一条 5000 字的单行 minified JS 走这里就糟了 —— 它一行都抽不掉。 */
  const avg = str.length / Math.max(1, lines.length);
  if (lines.length < 8 || avg > 160) return { text: '', dropped: 0 };
  /**
   * ══ 【2026-11-26 修·源码按行抽 = 抽成残句】 ══
   *
   * 「≥8 行 + 均行 ≤160 字」这个判据对**源码**同样成立（1430 行、均行 33 字），
   * 但源码的行**不是独立记录**：抽出来是
   *     `/**` / `function slimLevelOf(text) {` / `* 实测…` / `return Promise.all(…`
   * 十几行互不相连的碎片，比「掐头保尾」还难读。
   * 实测 compact-core.mjs 自己：47495 字 → 582 字，留下 16 行全是残句。
   *
   * 而真正的列表（搜索结果 `path:line: text`、目录清单）每行都是一条完整记录，
   * 抽样是对的 —— 而且正好解决「砍中间把发现砍没了」那个老问题。
   *
   * 所以要能分清这两类。**阈值不是猜的，是量出来的**（真实库 158 条 3KB~200KB 工具结果）：
   *
   *   信号「行尾是结构符号（{ } [ ] ; , ) ]）的行数占比」：
   *     源码类     p10=0.258  中位=0.656  p90=0.898
   *     搜索结果类 p90=0.050  ← 最高只有 5%
   *   辅助信号「缩进行占比」：
   *     源码类     p10=0.000  中位=0.478  p90=0.973
   *     搜索结果类 p90=0.000
   *
   * 取 0.15 / 0.35 两道：搜索结果两个信号都远低于它，
   * 源码 p10 就已经 0.258 超过上限。**判错的方向是想安全的那边**——
   * 把列表误判成源码只是退回掐头保尾（老行为，能读），
   * 把源码误判成列表却是抽出一堆残句（难读）。
   */
  {
    let indented = 0;
    let endStruct = 0;
    let nonEmpty = 0;
    for (const l of lines) {
      if (!l.trim()) continue;
      nonEmpty += 1;
      if (/^[ \t]{2,}\S/.test(l)) indented += 1;
      if (/[{}\[\];,)\]]\s*$/.test(l)) endStruct += 1;
    }
    if (nonEmpty >= 8) {
      const endRatio = endStruct / nonEmpty;
      const indentRatio = indented / nonEmpty;
      if (endRatio >= 0.15 || indentRatio >= 0.35) return { text: '', dropped: 0 };
    }
  }

  /* 【2026-11-28 修·技能正文被当列表抽成残句】
   * 上面两道只把「源码」挡在外面，挡不住「有顺序的步骤文档」——
   * 它以短句为主、不缩进、行尾不带结构符，恰好长得像列表。
   * 但它的行是**有顺序**的，抽掉「第二步」等于毁掉整份手艺。
   * 判据见 looksOrderedDoc 的注释。返回空 → 调用方退回掐头保尾。 */
  if (looksOrderedDoc(lines, str)) return { text: '', dropped: 0 };

  const perLine = Math.max(40, Math.floor(budget / Math.min(lines.length, 40)));
  const keep = [];
  /* 能留几行：按预算倒推，但至少留 6 行，否则抽样没意义 */
  const canKeep = Math.max(6, Math.min(lines.length, Math.floor(budget / (perLine + 1))));
  const step = (lines.length - 1) / Math.max(1, canKeep - 1);
  for (let i = 0; i < canKeep; i++) {
    const idx = Math.round(i * step);
    const ln = lines[idx];
    keep.push(ln.length > perLine ? ln.slice(0, perLine) + '…' : ln);
  }
  const dropped = lines.length - canKeep;
  return {
    text: keep.join('\n') + '\n…（共 ' + lines.length + ' 行，等距保留了 ' + canKeep + ' 行，省掉 ' + dropped + ' 行）…',
    dropped,
  };
}

/**
 * 参数残骸的死指针：压成一句话，**但必须是合法 JSON**。
 *
 * ══ 【2026-11-28 再修·「已清空」写成裸标记 = 又一种非法 JSON】══
 *
 * 上一版两处（slimHistory 与 sweepDeadPointers）写的都是：
 *     f.arguments = '[已瘦身·已清空 参数原文 N 字，原文已回收]'
 * ——**一段以 `[` 开头、没有闭合括号的裸文本**。JSON.parse 必挂。
 *
 * 于是「死指针清理」这件事本身在制造新的坏参数：实测清扫器处理 1614 条，
 * 清扫后仍有 **1282 条非法**（比清扫前的 1279 还多 3 条）。
 * 而 llm.mjs 出门前会把所有非法参数**无差别换成同一句占位**，
 * 也就是说我费劲写进去的「参数原文 N 字 / 原文已回收」那句话，
 * **模型一个字都看不到** —— 全被兜底吞了。
 *
 * 正确形态：合法 JSON 对象，把这句话放进 `_note`。
 * 这样既不 400，模型也真的能读到「这份参数原文没了、原来多大」。
 * 数字照旧报**原始参数**大小（从旧标记里抠），不是残骸长度。
 *
 * @param {string} prevArgs 当前（已经不可能再变短的）残骸
 * @returns {string|null} 更短的合法 JSON；压不动返回 null（调用方保持原文不动）
 */
function deadArgsNote(prevArgs) {
  const s = String(prevArgs || '');
  const mOrig = /参数原文\s*(\d+)\s*字/.exec(s);
  const origLen = mOrig ? Number(mOrig[1]) : s.length;
  /**
   * ══ 【2026-12-03 修·写出去连自己都认不出来】══
   *
   * 原来这里是 `SLIM_MARK.slice(1)` —— **故意砍掉开头的 `[`**，产出：
   *     {"_note":"已瘦身·已清空 参数原文 336 字，原文已回收]"}
   * 而 `SLIM_RE` 要求 `\[已瘦身...`（带左括号）。
   *
   * 于是这条 2 档产物 `slimLevelOf` 永远返回 0，等于「不存在」：
   *   · 它不是残骸 → `isDeadPointer` 第一行就 `return false`，永远清不掉；
   *   · 下一轮又按「没瘦过」走正常瘦身分支，再把 108 字的它压成 37 字，
   *     每轮重复一次 —— 实测压 2 轮就有 107 条这样反复变形。
   *
   * 为什么当初要 `slice(1)`：想避开「裸标记产出半截 `[...`」那个坑（见下面
   * slimArgsKeepingJson 的长注释）。那个坑是真的，但解法应当是**整条包进 JSON**
   * （`_note` 已经包了），而不是把标记本身砍成不完整形态 ——
   * 砍掉 `[` 之后，标记既不是合法 JSON 片段、也不再是能识别的标记，两头落空。
   */
  const next = JSON.stringify({
    _note: SLIM_MARK + '·已清空 参数原文 ' + origLen + ' 字，原文已回收]',
  });
  /* 铁闸：压完不更短就别压（MEMORY 第 11 条）。短残骸本来就没多少油水，
   * 硬换成一个更长的合法 JSON 反而亏。 */
  if (next.length >= s.length) return null;
  return next;
}

/**
 * 【2026-11-05 修·会把整个会话钉死的那条】
 *
 * tool_calls 的 arguments 本来是**一整段 JSON 字符串**。以前直接对它做 clipMiddle，
 * 历史里就留下 `{"path":"a.md","content":"abc…（中间省略 12000 字）…xyz` 这种半截 JSON。
 *
 * 后果分两种，都不轻：
 *   · 校验参数的网关（Azure / 部分中转）：整个请求 400，而且**每轮都 400**，
 *     会话从此发不出话；
 *   · 不校验的模型：读到自己"参数被撕断"的调用记录，照着编下去。
 *
 * 现在：先 JSON.parse，只截长字段，再 stringify 回去 —— 参数仍然合法。
 *
 * ══ 【2026-11-28 再修·「只截白名单字段」等于大部分工具压根没得截】══
 *
 * 上一版的 `touched === 0` 分支是 `clipMiddle(orig) + mark` —— **对整段 JSON 源码
 * 做字符串截断再拼标记**。也就是说：只要没有命中 BIG_ARG_KEYS，产出的就**必然是非法 JSON**。
 * 而 BIG_ARG_KEYS 里只有 content / old_string / text 那几个，真实的参数键长这样：
 *   · `run_command` → `command`（不在名单里）
 *   · `plan`        → `steps`（数组，walk 只递归对象、根本不走数组）
 *   · `edit_file`   → `edits`（数组）
 * 实测（拿 66 个真实会话跑一遍 slimHistory 前后逐条 JSON.parse）：
 * **937 条本来合法的参数被这一个分支改成了非法 JSON，0 条被改好。**
 * 这正是 llm.mjs 里那段「撕断的 arguments 会让整个会话永久 400」的病理 ——
 * 我以为早修了，其实只是把触发条件从「所有参数」缩小到了「不命中白名单的参数」。
 *
 * 修法两条，缺一不可：
 *   ① **不设白名单**：递归进数组和对象，任何长度的字符串字段都可以截。
 *      长度门槛自己会保护短字段（`head + tail + 40`），不需要名单帮忙。
 *   ② **兜底不许破坏 JSON**：没有可截的字段就**原样返回**，
 *      绝不退回「字符串截断 + 拼接」。名字叫 keepingJson，就不许有不 keeping 的分支。
 *
 * 还有第三个洞（同一轮实测发现）：241 字的参数被压成 331 字 —— 压缩做负功。
 * 那属于调用方的铁闸（压完不更短就不压），见 slimHistory 里那段。
 */
const BIG_ARG_KEYS = new Set([
  'content', 'old_string', 'new_string', 'text', 'body', 'patch',
  'data', 'value', 'code', 'script', 'prompt', 'html', 'json',
]);

/**
 * 截长字段，**保证返回的仍是合法 JSON**。
 *
 * @returns {string} 压短了的合法 JSON；压不动就原样返回 `orig`（绝不返回半截 JSON）
 */
function slimArgsKeepingJson(orig, { head, tail, note }) {
  const mark = '\n' + note;
  let obj = null;
  try { obj = JSON.parse(orig); } catch { obj = null; }
  /**
   * ══ 【2026-12-03 修·自己写出去的残骸自己也读不回来】══
   *
   * 1 档残骸的格式是：`{...合法 JSON...}\n[已瘦身·原文 参数原文 N 字，整份在 ...]`
   * ——**整体不再是合法 JSON**。
   *
   * 而下面第一句是 `if (!obj || typeof obj !== 'object') return orig;`
   * 于是对**自己上一轮写出去的残骸**，这个函数永远原样返回。
   * 后果不是"少压一点"，是**参数这条路彻底锁死**：
   *
   *   实测 smw0jyzki7gbc 压 4 轮，参数逐轮：
   *     第0轮 714 条 / 163,959 字  档位 [0:502 1:212 2:0]
   *     第1~4轮 完全不动，2 档**永远是 0 条**
   *   其中老档（该降到 2 档的）有 106 条 1 档残骸、合计 45,780 字，
   *   每一条的 JSON.parse 都报 `Unexpected non-whitespace character after JSON`。
   *
   * 更糟的是这跟 2026-11-28 「参数原文」那批老残骸的格式一模一样 ——
   * 也就是说这个格式**生产上已经存在很久了**，从来没能再往下降过一档。
   *
   * 修法：解析失败时，先按「JSON 主体 + 尾巴标记」切开，只对主体解一次。
   *   · 能切开且主体是合法对象 → 用主体继续走降档逻辑，最后把**新标记**拼回去；
   *   · 切不开（真不是 JSON）→ 保持原来的「别碰」行为。
   * 判据用「最后一行以 `[已瘦身` 开头」而不是任何位置出现 —— 因为参数正文里
   * 完全可能**恰好含有**这个字符串（改压缩系统自己的代码时必中，MEMORY 第 16 条）。
   */
  let tailMark = '';
  if (!obj || typeof obj !== 'object') {
    const lineStart = orig.lastIndexOf('\n');
    const maybeMark = lineStart >= 0 ? orig.slice(lineStart + 1) : '';
    if (maybeMark.startsWith('[已瘦身')) {
      const body = orig.slice(0, lineStart);
      try {
        const inner = JSON.parse(body);
        if (inner && typeof inner === 'object') {
          obj = inner;
          tailMark = maybeMark;   // 旧的标记行，最后会被新标记替掉
        }
      } catch { /* 主体也坏了 → 保持不碰 */ }
    }
  }
  /* 本来就不是 JSON —— 别碰。这种参数 llm.mjs 出门前会换成合法占位，
   * 在这里再砍一刀只会让「它到底是什么」更难还原。 */
  if (!obj || typeof obj !== 'object') return orig;

  const cut = (v) => clipMiddle(v, head, tail) + mark;
  const minLen = head + tail + 40;
  let touched = 0;
  /**
   * ══ 【2026-11-28 修·固定深度上限 6 会让深嵌套参数完全压不动】══
   *
   * 原判据是 `depth > 6` 就放弃。边界严检实测：一层套一层的参数
   * （`{a:{b:{c:{...}}}}` 里塞 30000 字）**一个字都没压**，30050 字原样留在上下文。
   * 深度限制本意是防「宽而深的对象把 walk 拖慢」，可它挡住的是**真的需要压的那类**：
   * 工具参数天然爱嵌套（`edits[].old_string`、`steps[].files[]`、MCP 的 `params.args`）。
   *
   * 修法：判据改成**节点预算**而不是固定层数。
   *   · 深层但窄 → 照样走到底（这种不费时间）；
   *   · 宽又深   → 预算耗尽就停（这才是原判据真正想拦的）。
   * 上限 20000 个节点，正常参数几百个，实际不会触发；
   * 触发说明参数异常巨大，那时停手也合理 —— 而且此时通常已经 touched 过了。
   */
  const MAX_NODES = 20000;
  let nodes = 0;
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object') return;
    /* ══ 【2026-11-28 再修·节点预算不能连「当前层」一起放弃】══
     *
     * 上一版写的是 `if (depth > 40 || nodes > MAX_NODES) return;`
     * —— 超额就整个 return，连**当前这层的字符串**都不处理了。
     * 极端形状实测：一个 5000 键、227781 字的宽对象 **一个字都没压**。
     * 而「宽」恰恰是大参数最常见的形态（配置对象、批量 map）。
     *
     * 正确语义：预算管的是「还能不能往下钻」，不是「这一层还处不处理」。
     *   · 层深超限 → 不再深入子对象
     *   · 预算耗尽 → 不再深入子对象
     *   · **但当前层的字符串照样截**（这步与深度无关，成本是 O(本层键数)）
     * 截断本身很便宜（就是 slice），真正的成本在递归。 */
    const canDescend = depth <= 40 && nodes <= MAX_NODES;
    if (canDescend) nodes += 1;
    if (Array.isArray(o)) {
      for (let i = 0; i < o.length; i += 1) {
        const v = o[i];
        if (typeof v === 'string') {
          if (v.length > minLen) { o[i] = cut(v); touched += 1; }
        } else if (canDescend && v && typeof v === 'object') {
          walk(v, depth + 1);
        }
      }
      return;
    }
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string') {
        if (v.length > minLen) { o[k] = cut(v); touched += 1; }
      } else if (canDescend && v && typeof v === 'object') {
        walk(v, depth + 1);
      }
    }
  };
  walk(obj, 0);

  /* 没有够长的字符串字段，但整体还是很长 —— 两种形状，各有各的砍法：
   *
   *   ① 「一大串短元素」的数组（plan 的 steps、edit_file 的 edits）
   *      → 砍中间几项、留一句标记，**仍然是合法 JSON 数组**。
   *   ② 「一大堆中等长度值」的对象（配置对象、批量 map）
   *      → 每个值几十字，够不到 minLen，可几百个加起来几十万字。
   *        这种以前**完全没有处理**：极端形状实测 5000 键 / 227781 字、
   *        800 键 / 247891 字，**一个字都没压**，原样占着上下文。
   *        砍法：只留前若干个小键，其余换成一个 _note —— 仍是合法 JSON 对象。
   *
   * 两种都不处理的话，「宽」类参数永远压不动，而宽正是大参数最常见的形态。 */
  if (!touched) {
    /* ② 先试宽对象（键多、值是标量）—— 这类的绝对损失通常更大 */
    const keys = Object.keys(obj);
    const scalarish = keys.filter((k) => {
      const v = obj[k];
      return !(v && typeof v === 'object');
    });
    if (scalarish.length > 12) {
      /* 留前 8 个标量键，其余全折进一句说明。数字要报清丢了多少。
       * 用 _note 而不是数组标记 —— 它是对象，得加在对象里。 */
      const droppedKeys = scalarish.slice(10);
      let saved = 0;
      for (const k of droppedKeys) {
        try { saved += JSON.stringify(obj[k]).length + k.length + 4; } catch { /* 忽略 */ }
      }
      const keepNote = '\n' + note;
      if (saved > keepNote.length + 80) {
        for (const k of droppedKeys) delete obj[k];
        obj._dropped_note = note;
        touched += 1;
      }
    }
    /* ① 再试宽数组 */
    if (!touched) {
      let biggest = null;
      const find = (o, depth) => {
        if (!o || typeof o !== 'object') return;
        if (depth > 40 || nodes > MAX_NODES) return;
        if (Array.isArray(o)) {
          if (o.length > 6 && (!biggest || o.length > biggest.length)) biggest = o;
          for (const v of o) if (v && typeof v === 'object') find(v, depth + 1);
          return;
        }
        for (const k of Object.keys(o)) {
          const v = o[k];
          if (v && typeof v === 'object') find(v, depth + 1);
        }
      };
      find(obj, 0);
      if (biggest) {
        const keepN = 3;
        const headPart = biggest.slice(0, keepN);
        const tailPart = biggest.slice(-keepN);
        const dropped = biggest.length - keepN * 2;
        if (dropped > 0) {
          const marker = '\n' + note;
          const nextArr = [...headPart, marker, ...tailPart];
          biggest.length = 0;
          biggest.push(...nextArr);
          touched += 1;
        }
      }
    }
  }

  if (!touched) return orig;                 // 压不动就原样还回去（不是半截 JSON）
  try { return JSON.stringify(obj); } catch { return orig; }
}

/**
 * L2：历史瘦身。
 *
 * 把**旧的**工具结果和**超长的**旧正文换成一行占位，原文落盘。
 *
 * 三条铁律（照抄 ctx-guard 的思路，也是我反复踩坑换来的）：
 *   ① 条数一条不改 —— dsh/小鱼Agent 内部靠下标记账（rewind、回退点、tool 配对），
 *      删一条就可能把账弄断，断了比撑爆还惨；
 *   ② tool_call_id 和 tool_calls 的 id 一个不动 —— 上游按 OpenAI 协议校验，
 *      配不上直接 502；
 *   ③ 幂等 —— 已经瘦过的（带 SLIM_MARK）跳过，跑一百遍结果一样。
 *
 * @returns {{changed:number, before:number, after:number, saved:string[], keepFrom:number}}
 */
export function slimHistory(messages, { sessionId = '', keepTail = SLIM_KEEP_TAIL, keepTokens = 0, now } = {}) {
  /* TimeBased 判老的「现在」：生产缺省真实时钟；门禁传 opts.now 喂假时钟做纯函数断言。
   * 只认有限正数，传坏了（NaN/字符串/负数）退回 Date.now()，不让调用方一个错参把判老打哑。 */
  const _now = Number.isFinite(Number(now)) && Number(now) > 0 ? Number(now) : Date.now();
  const before = estTokens(messages, sessionId);
  const head = headLength(messages);

  /**
   * 【2026-12-26 修·本轮刚读/刚写的东西，这一轮里不许瘦成指针】
   *
   * 病根（裙摆鱼会话实测）：slimHistory 每轮都跑（过 45% 就动手），尾巴只保最近 14 条。
   * 她那一轮 1000 多条工具往返：read_file 分 580/1080 字段读 actor.js，
   * 下几轮前面几段就被降到 2 档「仅留指针」、正文一个字不剩 → 她以为没读到，
   * 只好重读；重读的又很快变指针 —— 「读了被擦、擦掉重读」死循环。
   *
   * 判据：从尾部往前找**本轮起点** —— 真人 user 消息（不带 context / _sysNote /
   * _internal / summary 这些注入形制），或者本轮中途 L3 折叠产生的摘要
   * （折完真人 user 已被折进摘要，从摘要之后算本轮剩余段）。
   * 起点及其之后的都是「本轮」→ 一律不降档、不掐残、不动参数。
   * 等主人下一句话进来，这一轮变成旧历史，slimHistory 再照常收拾它。
   *
   * 找不到起点（全是工具填充的合成历史 / 门禁用例）→ turnStart = messages.length，
   * 保持老行为，一个不豁免。
   */
  let turnStart = messages.length;
  for (let i = messages.length - 1; i >= head; i--) {
    const m = messages[i];
    if (!m) continue;
    if (m.summary) { turnStart = i; break; }
    if (m.role === 'user' && !m.context && !m._sysNote && !m._internal) { turnStart = i; break; }
  }

  /**
   * 尾巴从哪儿开始不动：近况是模型下一句的落脚点，一个字都不能碰。
   *
   * 【两套算法，token 预算优先】
   *
   * 给了 keepTokens 就按「从最新往回攒，攒够这么多 token 就停」来划 —— 这才是对的：
   * 一条 2 万字的工具结果和一条 200 字的，凭什么占一样的位子？
   *
   * 没给就退回按条数（`keepTail`），并且**最多让出三成历史**：
   * 一开始写的是 `messages.length - keepTail`，结果短会话完全不瘦身 ——
   * 一个只有 5 条、里面塞了一条 2 万字工具结果的会话（超线恰恰就是这么造成的），
   * 5 - 14 是负数，切点被夹到 1，循环一次都不进，越该压的越压不动。
   */
  let keepFrom;
  if (keepTokens > 0) {
    let acc = 0;
    keepFrom = messages.length;
    for (let i = messages.length - 1; i >= head; i--) {
      const t = estTokens([messages[i]], sessionId);
      // 至少保住最后两条，再多就超预算也不管了 —— 模型下一句全靠它
      if (acc + t > keepTokens && messages.length - i > 2) break;
      acc += t;
      keepFrom = i;
    }
    keepFrom = Math.max(head, keepFrom);
  } else {
    const keepN = Math.max(1, Math.min(keepTail, Math.floor(messages.length * 0.3)));
    keepFrom = Math.max(head, messages.length - keepN);
  }

  /**
   * 年龄分档：历史前四成算「老」。
   * 「老」那批工具结果只留 300 字、「近」那批留 1200 字 —— 越远的事实越不值钱，
   * 但**条数和 id 一个不少**，需要的时候还能按占位里记的原图路径回查。
   */
  /**
   * 本轮豁免：起点之后的一条都不动（见上面 turnStart 那段）。
   * 尾巴保护区和本轮豁免取更靠前的那个当终点。
   */
  const stop = Math.min(keepFrom, turnStart);
  const span = Math.max(1, stop - head);
  const oldLine = head + Math.floor(span * SLIM_OLD_SHARE);

  let changed = 0;
  const saved = [];

  for (let i = head; i < stop; i++) {
    const m = messages[i];
    if (!m) continue;
    // 摘要和规矩副本不动：它们是压缩的产物/边界，改了会把压缩链路弄乱
    if (m.summary || m.context) continue;

    // ⓪ 图片：最贵的一块。生图那个会话 8 条消息 601K token，99% 全是 base64 图。
    //   图不落在对话里，落在 .state/images/ 里，上下文只留一行「图在哪儿、多大」。
    if (Array.isArray(m.content)) {
      const n = slimImages(m, sessionId);
      if (n > 0) changed++;
      continue; // 数组形态的正文不走下面那三条（它们都是针对纯字符串的）
    }

    /* 【TimeBased·2026-12-27】判老 = 索引比例老 OR 时间戳老（OR 关系，两条并存）：
     *   · 索引老：前四成历史（oldLine 之前）—— 长会话靠它一直成立；
     *   · 时间老：这条消息落盘后超过 SLIM_AGE_MS（30 分钟）没再被动过 —— 补索引比例的盲区：
     *     一整轮工作只有十几条、又是几小时前跑完的，按比例全在近档里压不下去，
     *     时间一到就按老档降（工具结果直接 2 档只留指针）。
     * 时间戳口径只认 bot 落盘真实字段（数字毫秒）：`at`（server 给 user/assistant 盖的）
     * 与 `_at`（agent 给 assistant 收尾盖的）二选一，取先有的那个 —— 同仓 edit.mjs:78、
     * server.mjs:594 都是 `at ?? _at` / `at || _at` 一个口径，这里跟它们对齐。
     * 读回经 sessions-core.sanitizeLoadedMessages 时是整条透传（只洗 content、不删字段），
     * 所以落盘的 at/_at 读回还在。ISO 字符串不在口径里（仓内落盘从不用 ISO 当消息戳），
     * 非数字一律当无戳。
     *
     * 无戳回退：没有 at/_at 的消息（工具结果在 agent.mjs push 时根本不盖戳、老存量、
     * 合成历史）时间判老直接不成立，只按索引比例判 —— 语义与改前逐字一致，不误降。
     * 注意这条只放宽「判老」一格：head..stop 作用域、本轮保护区、降档动作本身全不动，
     * 本轮刚产生的时间再老（假时钟/老消息被本轮引用）也进不来——stop 已在 turnStart 切断。 */
    const _msgTs = Number.isFinite(Number(m.at ?? m._at)) && Number(m.at ?? m._at) > 0 ? Number(m.at ?? m._at) : 0;
    const isOld = (i < oldLine) || (_msgTs > 0 && _now - _msgTs >= SLIM_AGE_MS);
    const toolLimit = isOld ? SLIM_TOOL_FAR : SLIM_TOOL_NEAR;
    const argsLimit = isOld ? SLIM_ARGS_FAR : SLIM_ARGS_NEAR;

    // ① 工具结果：最肥的一块
    if (m.role === 'tool' && typeof m.content === 'string') {
      const s = m.content;
      const lvl = slimLevelOf(s);
      /**
       * ══ 【2026-11-26 根治·死残骸比门槛还短】先判死指针，再判长度 ══
       *
       * 顺序错了会漏掉一整类：实测有 28 条死残骸只有 256~340 字，
       * **比近档门槛 400 还短** → `s.length <= toolLimit` 直接 continue，
       * 后面所有降档逻辑一次都碰不到它。
       *
       * 它没内容（原文已回收）、还挂着假指针、却因为「够短」被当成处理过了。
       * 死指针的判据跟长度、年龄都无关 —— 只要翻不回原文，就该降到最深一档，
       * 哪怕它只有 200 字。
       */
      const _deadPtr = lvl > 0 && isDeadPointer(s);
      if (!_deadPtr && s.length <= toolLimit) continue;
      /**
       * 【2026-11-26 根治·两级瘦身】老逻辑 `lvl > 0 就跳过` 是「压过一次就永不回收」，
       * 实测有 528 条残骸平均 1039 字，占上下文 93% token。
       * 现在按档位决定还能不能往下压：
       *   · 近档(400 字门槛)：没瘦过 → 瘦到 1 档；已经 1 档就够短了，跳过（1 档上限约 620 字，
       *     比近档门槛大，所以这里必须允许它再来一次，否则 400~620 这个区间永远卡着）；
       *   · 老档(120 字门槛)：只要还没到 2 档，一律降到 2 档（只留指针，正文不留）。
       * 这样「越老越狠」才真正生效，而不是老逻辑的「压一次就定型」。
       */
      /**
       * ══ 【2026-11-26 根治·死指针残骸】原文已回收的残骸，无论在哪一档都该降到底 ══
       *
       * 这是主人那个问题最深的一层，也是我上一轮修完「两级降档」之后**还剩 20% 没压动**的原因。
       *
       * 病理：slim 原文目录是按条数上限滚动的（SLIM_KEEP_MAX_FILES），
       * 一个会话跑得够久，1 小时前存的原文就会被后来的顶掉删掉。
       * 而那条消息的正文早就是 1 档残骸了（约 1051 字），标记里还写着
       * 「整份 .state/slim/x/0367-tool.txt，要原文用 read_file 读它」。
       *
       * 关键是：它落在**近档**。近档的判据是 `lvl === 0` 才压，
       * 而它 lvl 已经是 1 了 → continue → **永远不再碰它**。
       * 实测 520 条这样的死残骸，共 54.6 万字符 = 92% 的上下文 token，
       * 全是「既没内容、又指不到原文」的纯负担。
       *
       * 判据必须放在 canShrink 之前：只要「有瘦身标记 + 原文文件不存在」，
       * 就无视档位直接把 level 提到 2（只留一句「原文已回收」）。
       * 这一条不看年龄 —— 死指针放在近档一样没用，越早清掉越好。
       */
      const canShrink = isOld ? lvl < 2 : lvl === 0;
      if (!_deadPtr && !canShrink) continue;
      /**
       * 【必须 lvl===0 才存原文】已经瘦过一轮的消息，正文本就是残骸；
       * 再存一次等于**用残骸覆盖真原文的指针** —— 原来那份 "整份在 xxx.txt"
       * 会被换成一份只含 600 字的假原件，然后再也翻不回真东西。
       * 所以只在第一次瘦身时落盘，降级时沿用原来那条指针（slimNote 里 rel 为空即可）。
       */
      let file = '';
      if (lvl === 0) {
        file = saveSlimOriginal(sessionId, i, 'tool', s);
        if (file) saved.push(file);
      } else if (_deadPtr) {
        /* 死指针残骸：原文已经没了，没必要再去解析路径、更不能再存一份残骸。
         * file 留空，slimNote 会写成「原文已回收（超过保留上限）」。 */
        file = '';
      } else {
        /**
         * 已经存过：把原来那条标记里的路径原样搬过来，**不重新存**。
         *
         * 【2026-11-26 严检抓到的坑】这里必须同时认两种格式，否则升级的一瞬间
         * 会把历史里 224 条老残骸的指针全部弄丢（真原文再也指不回来）：
         *   · 老格式：`整份在 C:\Users\...\0007-tool.txt`（"整份" + "在" + 空格）
         *   · 新格式：`整份 .state/slim/x/0007-tool.txt`（"整份" + 空格）
         * 老正则 `整份\s+([^，\]]+)` 对老格式匹配不上（"整份在" 中间夹了个"在"），
         * 于是 file 为空、slimNote 写成「存盘失败」—— 指针没了，原文沉底。
         * 现在用 `整份(?:在)?\s*` 两种都能吃。
         */
        /* 【2026-12-27】新措辞是「，存于 <路径>」，两种都要认（见 slimPointerPath） */
        const mRel = /(?:整份(?:在)?|存于)\s*([^，\]]+)/.exec(s);
        if (mRel) {
          const p = mRel[1].trim();
          /* 三种形态都要认（升级期间历史里会同时存在）：
           *   ① 老格式绝对路径   C:\Users\...\.state\slim\x\0007-tool.txt
           *   ② 新的短径         .state/slim/x/0007-tool.txt   ← 以 .state/ 开头
           *   ③ 早期相对形态     ../../Roaming/.../.state/...   ← 往上跳，要归一
           */
          if (/^[A-Za-z]:[\\/]/.test(p)) file = p;
          else if (p.startsWith('.state/')) file = join(config.dataDir, p);
          else file = resolve(config.dataDir, p);
        }
        /**
         * 拿不到原来的指针就**不许降级** —— 宁可不压，也不能让原文变孤儿。
         * 这条比「省 token」重要得多：占位行如果写不出「原文在哪」，
         * 这条记录就彻底没价值了，还占着位置。
         */
        if (!file) continue;
      }
      const level = _deadPtr ? 2 : (isOld ? 2 : 1);
      /* 先算出「打算换成什么」，**验完再落地** —— 见下面那道铁闸。 */
      let next = '';
      if (level >= 2) {
        /* 狠档：正文不留全篇，只留「这条工具跑过、原文在哪」+ 一句结论摘句（见 slimConclusionOf）。
         * 旧注释假设「发现早被 assistant 正文吸收」——可正文自己也会被 slim/折叠掉，
         * 假设不成立时占位只剩字数，她只能回去重读。结论摘句 ≤90 字，不改变「压完必须更短」铁闸，
         * 且只在真降 2 档（原文够长）时才拼。 */
        const _conc = slimConclusionOf(s);
        next = slimNote(file, s.length, 2, _deadPtr) + (_conc ? ' 结论：' + _conc : '');
      } else {
        /* 近档：优先走「按行等距抽样」（列表型结果，比如 search_files 的命中列表、
         * list_dir 的目录清单）—— 保住每一段被省掉的区间各有一个代表，
         * 而不是把中间整段挖空。抽不了（不是列表）才退回掐头保尾。 */
        const noteStr = slimNote(file, s.length, 1);
        const budget = Math.max(200, toolLimit * 2) - noteStr.length;
        const even = clipLinesEvenly(s, budget);
        if (even.dropped > 0) {
          next = even.text + '\n' + noteStr;
        } else {
          /* 非列表型（单一长源码 / 长日志）：结论在头、报错在尾，掐头保尾是对的。
           * 但头要留够 —— 老代码老档把头夹到 200 又乘 0.6 只剩 72 字，
           * 连一个函数签名都装不下。 */
          const keepHead = Math.max(120, Math.floor(toolLimit * 0.6));
          next = clipMiddle(s, keepHead, 100) + '\n' + noteStr;
        }
      }
      /**
       * ══ 铁闸：压完不比原文短，就**别压** ══
       *
       * 这是主人那个问题的最后一道保险，也是我这次改完还要再验一遍才发现的漏网：
       *
       * 前面几处已经把「标记从 121 字瘦到约 100 字」「老档降到只留指针」补齐了，
       * 但**门槛附近**还有个夹缝：原文 435 字、近档门槛 400 —— 只超 35 字，
       * 照样走瘦身流程，而占位标记本身就有约 100 字。
       * 实测这 11 条压完 437 字，比原文多 2 字。**压缩又做了一次负功。**
       *
       * 为什么不靠「把门槛提到 500」这种调参去躲：
       *   门槛是死的，标记长度会随路径长度浮动（用户目录深一点，标记长十几字），
       *   任何固定门槛都会有一条边界刚好卡在那儿。而「压完必须更短」是**恒成立的判据**
       *   —— 不管门槛怎么调、标记多长，它都能当场拦住。
       *
       * 拦下来之后：原文一个字不动（连标记都不写），下一轮还是原样，
       * 等它真的变老、或者门槛变了再处理。幂等性由 lvl 判定保证，不会反复重试。
       */
      if (next.length >= s.length) continue;
      m.content = next;
      changed++;
      continue;
    }

    // ② assistant 的长正文：结论通常在前、细节在中、最后的补充在后
    if (m.role === 'assistant' && typeof m.content === 'string') {
      const s = m.content;
      if (s.length > SLIM_TEXT_CHARS && slimLevelOf(s) === 0) {
        const file = saveSlimOriginal(sessionId, i, 'assistant', s);
        if (file) saved.push(file);
        const next = clipMiddle(s, SLIM_TEXT_CHARS - SLIM_TAIL, SLIM_TAIL)
          + '\n' + slimNote(file, s.length, 1);
        /* 铁闸同理：压完不比原文短就别压（虽然 6000 字门槛下几乎不可能，但判据要一致）。 */
        if (next.length < s.length) {
          m.content = next;
          changed++;
        }
      }
      /* 【2026-11-05 修】原来这里是无条件 continue：只要是 assistant 消息，
       * 正文不长就直接跳下一条。可**带工具调用的 assistant，content 经常是空串**，
       * 于是下面第 ③ 条（瘦 tool_calls 参数）一次都没执行到 ——
       * 那条规则写在那儿形同虚设，长参数一直原样占着上下文。
       * 现在正文和参数各管各的，互不挡路。 */
    }

    // ③ tool_calls 的参数：一条 write_file 的参数能有几万字
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        const f = tc && tc.function;
        if (!f || typeof f.arguments !== 'string') continue;
        /**
         * ══ 【2026-11-28 修·参数分支原来**没有**死指针清理这条路】══
         *
         * 原来这一行是 `if (f.arguments.length <= argsLimit || f.arguments.includes(SLIM_MARK)) continue;`
         * —— 只要带上标记就直接跳过。于是 tool / assistant 正文那条路有的
         * 「原文被回收了就把残骸压到最短、别再写假路径」，参数这条路**一步都没有**。
         *
         * 实测（探针跑过）：20029 字参数瘦到 435 字 → 删掉原文文件 → 再瘦一遍，
         * 标记**纹丝不动**，照旧写着「整份 .state/slim/argx/0001-args-xxx.txt，
         * 要原文用 read_file 读它」。下一个「我」照着读只会 ENOENT。
         * 而且这比正文那条更隐蔽：参数里塞的是完整文件内容，「看起来像有原文」。
         *
         * 现在拆成两条：
         *   · 没瘦过 → 正常瘦（走下面的逻辑）；
         *   · 瘦过但成了**死指针** → 压到最短，绝不留路径。
         * 已经是残骸且指针还活着 → continue（幂等，不反复重压）。
         */
        /**
         * ══ 【2026-11-28 再修·判「压过没有」不许只看字面量】（MEMORY 第 17 条第五次）══
         *
         * 上一版写的是 `f.arguments.includes(SLIM_MARK)` —— 只要参数里出现
         * `[已瘦身` 四个字，就直接被当成「已经是残骸」，**一个字都不压**。
         *
         * 实测（探针跑过）：把 `compact-core.mjs` 自己的源码当 write_file 参数，
         * 53444 字里全是 `SLIM_MARK` 的注释和字符串常量 → 瘦身后**仍然是 53444 字**。
         * 这不是极端个例，而是「改压缩系统的代码 / 改计划书 / 改这个门禁」时必中，
         * 而这恰好是最需要瘦身的长参数。
         *
         * 正确判据跟正文那条一样：**结构 + 位置**（slimLevelOf 要求标记贴末尾、
         * 前面以换行收尾）。`includes` 只留作便宜的预筛 —— 不含标记的一定没瘦过，
         * 但含了的不一定瘦过，这个方向不能反。
         */
        const _argsLvl = f.arguments.includes(SLIM_MARK) ? slimLevelOf(f.arguments) : 0;
        /**
         * ══ 【2026-12-03 修·参数只降一次档，之后永不回收】══
         *
         * 原来这里是：
         *     if (_argsLvl > 0) { if (!isDeadPointer) continue; ...压成一句...; continue; }
         * 语义是「已经瘦过一次的参数就再也不动它」—— 正好是正文那条路 2026-11-26
         * 修过的同一个病（「压过一次就永久定型」），只是**参数这条路当时没跟着改**。
         *
         * 实测（smw0jyzki7gbc，压 4 轮逐轮记）：
         *   第0轮 参数 714 条 / 163,959 字，档位 [0档 502, 1档 212, 2档 0]
         *   第1轮 参数 714 条 / 163,186 字，档位没变
         *   第2~4轮 完全不动，2 档**永远是 0 条**
         * 同一时刻 tool 正文正常反复降档（553,713 → 335,915 字），两条路不对称。
         *
         * 后果：212 条参数残骸停在 336~762 字（平均约 430），合计约 9 万字 ≈ 6 万 token
         * 一直占着上下文，而且**越老越占** —— 跟正文那条路「越老越狠」的设计正好相反。
         *
         * 修法：跟正文对齐，按档位判还能不能往下压：
         *   · 老档：没到 2 档就一律降到 2 档（只留指针）；
         *   · 近档：1 档够短了（约 400 字）就不再重复压，避免每轮做无用功；
         *   · 死指针：无论哪一档都直接压成一句「原文已回收」。
         */
        if (_argsLvl > 0) {
          const _argsDead = isDeadPointer(f.arguments);
          /* 老档且还没到 2 档 → 继续往下降；近档已经 1 档 → 够了；死指针 → 一律清掉。
           * 注意 isOld 是按**消息索引**分的老/近档，与 index 同源，判据自洽。 */
          const _canShrinkArgs = _argsDead || (isOld ? _argsLvl < 2 : false);
          if (!_canShrinkArgs) continue;
          if (_argsDead) {
            /* 死指针：压成一句「原文已回收」。**必须是合法 JSON** —— 写成裸标记
             * 会产出半截 `[...`，llm.mjs 出门前无差别兜底，那句话模型一个字都看不到。
             * 详见 deadArgsNote 上面那段注释。 */
            const dead = deadArgsNote(f.arguments);
            if (dead) { f.arguments = dead; changed++; }
            continue;
          }
          /* 老档的活指针，降到 2 档：**整个参数折成一句指针**，正文一个字不留。
           * 同正文那条路的 2 档语义一致（`slimNote(..., 2)`）。
           *
           * 【2026-12-03 修·别走 slimArgsKeepingJson 那条通用路径】
           * 通用路径是「按字段逐个 clipMiddle」，它有两道门槛会在这类残骸上集体失灵：
           *   · `minLen = head + tail + 40`，传 head:60/tail:40 时门槛 140 字 ——
           *     实测那些 336 字参数的单个字段（如 `command`）剪完反而变长，touched=0；
           *   · 就算剪动了，剪的是「字段值」，参数里那条**旧标记行**原样留着，
           *     于是新旧两个标记叠在一起（2026-11-28 那次「·原文 参数原文」的翻版）。
           * 2 档的语义本来就是「只留指针」，直接构造比通用剪枝更准确也更省事。
           *
           * 仍用 `_note` 包一层保证是合法 JSON —— 裸标记会被 llm.mjs 整段兜底掉。
           */
          /* 【2026-12-27】同上：认「整份」和新的「存于」 */
          const mRel2 = /(?:整份(?:在)?|存于)\s*([^，\]]+)/.exec(f.arguments);
          if (!mRel2) continue;   // 拿不到原指针就不许降级，宁可不压
          const p2 = mRel2[1].trim();
          let file2 = '';
          if (/^[A-Za-z]:[\\/]/.test(p2)) file2 = p2;
          else if (p2.startsWith('.state/')) file2 = join(config.dataDir, p2);
          else file2 = resolve(config.dataDir, p2);
          /**
           * ══ 【2026-12-03 修·别把「上一版残骸的大小」当成「原始参数的大小」══
           *
           * 第一版写的是 `f.arguments.length` —— 那是**当前残骸**的长度（433 字），
           * 而这条参数**原本是 20029 字**。产出：
           *     [已瘦身·仅留指针 参数原文 433 字 ...]
           * 数字错了整整 46 倍，而且方向最坏：它让下一个「我」以为这份参数
           * 本来就只有 433 字、没什么可惜的。
           *
           * 这正是 MEMORY 第 22 轮那条规矩的原话 ——
           * 「字数报**原始参数**大小（从旧标记抠 `参数原文 N 字`），不是上次残骸的
           *  —— 报残骸大小会让下一个「我」以为这条本来只有 435 字」。
           * 那条规矩当时只落实在 `deadArgsNote`（死指针那条路），
           * 这次新加的降档路又漏了一遍，同一个坑第三次。
           *
           * 现在跟 deadArgsNote 一个口径：先抠旧标记里的原始大小，抠不到才退回当前长度。
           */
          const mOrig2 = /参数原文\s*(\d+)\s*字/.exec(f.arguments);
          const origLen2 = mOrig2 ? Number(mOrig2[1]) : f.arguments.length;
          const note2 = SLIM_MARK + '·仅留指针 参数原文 ' + origLen2 + ' 字'
            + slimNoteTail(file2) + ']';
          const next2 = JSON.stringify({ _note: note2 });
          if (next2.length < f.arguments.length) { f.arguments = next2; changed++; }
          continue;
        }
        if (f.arguments.length <= argsLimit) continue;
        const orig = f.arguments;
        const file = saveSlimOriginal(sessionId, i, 'args', orig);
        if (file) saved.push(file);
        const keepHead = isOld ? 200 : SLIM_ARGS_NEAR - 400;
        /**
         * ══ 【2026-11-28 修·参数分支也会写假指针】══
         *
         * 原来这里自己拼一句：
         *     `[已瘦身 参数原文 N 字，整份在 C:\Users\<本机用户名>\AppData\...\0001-args-xxx.txt]`
         * 两个问题，全被实测证实（探针跑过）：
         *   ① **绝对路径**。tool / assistant 那条路走 slimNote，会把路径压成
         *      `.state/slim/<sid>/...`；这里没走，于是把本机用户名、盘符一起写进了
         *      上下文 —— 别的机器上照着读必然读不到，还白占字数。
         *   ② **不检查文件还在不在**。slim 目录是滚动回收的（SLIM_KEEP_MAX_FILES），
         *      1 小时前的原文就被 pruneSlimDir 删了，可标记还写着「整份在 xxx」——
         *      下一个「我」照它 read_file 只会拿到 ENOENT，然后以为原文丢了。
         *      实测：存盘 → 删文件 → 历史里的标记纹丝不动，照旧写着那个路径。
         *
         * 这正是 MEMORY 第 16 条（假指针）换了个分支复发。修法不是再写一遍三种状态，
         * 而是**直接复用 slimNote** —— 那里已经做对了：短路径 + existsSync + 三态措辞。
         * 同一件事只许有一份实现（计划书第 17 轮那条教训）。
         */
        const argsNote = SLIM_MARK + '·参数原文 ' + orig.length + ' 字'
          + slimNoteTail(file) + ']';
        const nextArgs = slimArgsKeepingJson(orig, {
          head: keepHead,
          tail: isOld ? 100 : 400,
          note: argsNote,
        });
        /**
         * ══ 【2026-11-28 加·铁闸：压完不更短就不压】══
         *
         * MEMORY 第 11 条的通用教训，这里又中了一次，而且形状更丢人：
         * `note` 里那句标记本身就有一百多字（含短路径 + 「要原文用 read_file 读它」），
         * keepHead 在近档是 `SLIM_ARGS_NEAR - 400 = 100`，头尾加起来还没标记长。
         * 实测：**241 字的参数压成 331 字**，200 字压成 290 字 —— 压缩做负功。
         *
         * 修法不是「把门槛提到比标记长」：门槛是死的，标记长度随路径浮动，
         * 永远有一条边界卡在中间（实测原文 300 字 / 门槛 250 的夹缝照样膨胀）。
         * 唯一恒成立的判据是：**压完不更短就别压，原文一个字不动**。
         * 代价是这些短参数不产生残骸 —— 那本来也不需要残骸，它自己就够短。
         */
        if (nextArgs.length >= orig.length) continue;
        f.arguments = nextArgs;
        changed++;
      }
    }
  }

  const after = estTokens(messages, sessionId);
  return { changed, before, after, saved, keepFrom };
}

/** 图片文件名的安全化（会话 id 里可能有点号、中文）。 */
function sidSafe(sessionId) {
  return String(sessionId || 'default').replace(/[^\w-]/g, '_').slice(0, 60) || 'default';
}

/** 从图片字节里读宽高（PNG 读 IHDR，JPEG 扫 SOF 段），读不出就 0。 */
function imageSize(buf) {
  try {
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let p = 2;
      while (p + 9 < buf.length) {
        if (buf[p] !== 0xff) { p++; continue; }
        const mk = buf[p + 1];
        const len = buf.readUInt16BE(p + 2);
        if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) {
          return { height: buf.readUInt16BE(p + 5), width: buf.readUInt16BE(p + 7) };
        }
        p += 2 + len;
      }
    }
  } catch { /* 读不出来就 0，不影响落盘 */ }
  return { width: 0, height: 0 };
}

/**
 * 把一张 base64 图从上下文里摘出来，存成磁盘文件。
 *
 * **为什么一定要做这件事**：生图那个会话只有 8 条消息，却占 601K token，
 * 其中 595K（99%）全是 base64。它一次都没超线只是运气好，第八张图就爆了。
 * 而 base64 进了上下文还有个更隐蔽的害处：**模型并不能真"看"它花钱买来的那 60 万
 * token**，它只是在为一张自己解析不了的字符串付全额。
 *
 * 用内容 sha1 前 16 位当文件名，同一张图重复出现只存一份。
 */
function saveImageFile(sessionId, b64, mime) {
  try {
    const buf = Buffer.from(String(b64).replace(/\s+/g, ''), 'base64');
    if (!buf.length) return null;
    const ext = /jpe?g/.test(mime) ? '.jpg' : /webp/.test(mime) ? '.webp' : /gif/.test(mime) ? '.gif' : '.png';
    const h = createHash('sha1').update(buf).digest('hex').slice(0, 16);
    const dir = join(config.dataDir, '.state', 'images', sidSafe(sessionId));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, h + ext);
    if (!existsSync(file)) writeFileSync(file, buf);
    const sz = imageSize(buf);
    return { file, bytes: buf.length, width: sz.width, height: sz.height };
  } catch {
    return null;
  }
}

/**
 * slimImages 落盘时写进上下文的那一句话。
 *
 * 【2026-12-27 修·这句话以前等于在邀请重读】
 * 原来是「图本身不进上下文，要看得用工具打开这个文件」。问题不只在措辞：
 * read_image 自己的正文又说「图已经直接给你了，看就行」，两句话自相矛盾 ——
 * 模型看到「已经给你了」可手里根本没有图，只能再调一次 read_image。
 * 现在把「为什么没进、该怎么办」说清楚，并且明确「再调一次会进」。
 */
function slimImageNote(info) {
  return '[图片已落盘：'
    + (info ? info.file + '（' + info.width + '×' + info.height + '，'
        + Math.round(info.bytes / 1024) + ' KB）' : '存盘失败')
    + '。这一张没有进上下文（这一轮图太多 / 窗口装不下，只留了最新的几张）。'
    + '要用它：用 read_image 或 read_file 打开这个路径就会给你看；'
    + '若你没看见图、只看到这行字，多半是当前模型不支持看图或图已被预算挤掉，'
    + '换支持看图的模型再调一次；别对着这行字猜图里画了什么]';
}

/** 把一条消息里的 dataUrl 图换成「图在哪儿」的文字（幂等：换完就不再是 data: 了）。 */
function slimImages(m, sessionId, opts = {}) {
  const arr = m.content;
  if (!Array.isArray(arr)) return 0;
  // maxChars > 0 时只收「大图」：比它小的原样留着（给模型真看）
  const maxChars = Number(opts.maxChars) > 0 ? Number(opts.maxChars) : 0;
  /* 【2026-12-27 加】slimIdx：只压这一条消息里指定的那几个位置。
   * 原来要么整条全留、要么整条全压 —— video_sheet 一条带 4 张图，
   * 只要总长超限就 4 张全没，一张都看不见。现在可以按张挑。 */
  const only = opts.slimIdx instanceof Set ? opts.slimIdx : null;
  let hit = 0;
  let imgChars = 0;
  for (let k = 0; k < arr.length; k++) {
    if (only && !only.has(k)) continue;
    const p = arr[k];
    if (!p || p.type !== 'image_url') continue;
    const url = p.image_url && p.image_url.url;
    if (typeof url !== 'string' || !url.startsWith('data:')) continue; // 外链/已落盘的不动
    if (maxChars > 0 && url.length <= maxChars) continue; // 小图放行，留给模型看
    const mm = /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/.exec(url);
    if (!mm) continue;
    imgChars += url.length;
    const info = saveImageFile(sessionId, mm[2], mm[1]);
    arr[k] = { type: 'text', text: slimImageNote(info) };
    hit++;
  }
  // 全换成文字之后压平成字符串：数组形态本身也要花钱，能省一点是一点
  if (hit > 0 && arr.every((p) => p && p.type === 'text')) {
    m.content = arr.map((p) => p.text).join('\n');
  }
  return hit;
}

/**
 * 【工具回图预算护栏】（原名「图片永不进上下文」2026-11-01，1.1.62 改叙事）
 *
 * 2026-12-27 复核：生图结果那条 base64 灌正文的路已在生成侧修好（gen-image 落盘、
 * 媒体轮挂路径、流式内联收集器、落盘前剥离三道闸），主人发的图本来就只存路径。
 * 现在只剩工具回图（read_image / video_sheet / 截图）现场编码成 image_url 进历史，
 * 仍要这道护栏：历史图落盘成本轮按预算留（单张 ≤ 窗口 50%、总量 ≤ 60%、最新优先，
 * 见下面 1975 行后的预算段）。函数名保留，三支图片门禁守的就是这层预算。
 *
 * 头部的 system 也扫 —— system 里塞图的写法不是没有。
 *
 * @param {Array} messages 完整历史
 * @param {string} sessionId 落盘目录用
 * @returns {{changed:number, saved:number}} 改了几条消息、落了几张图
 */
export function stripImages(messages, sessionId = '', opts = {}) {
  let changed = 0;
  let saved = 0;
  if (!Array.isArray(messages)) return { changed, saved };
  /**
   * 【修·2026-11-06 主人发图我看不见】
   * 原来这里一律全扫全换 —— 主人这一轮刚贴的截图，还没送到模型手上就被换成一行
   * 「图本身不进上下文」，我永远看不见。防的是 base64 堆在历史里把窗口撑爆，
   * 不是防「主人现在给我的这张图」。
   *
   * 所以：**这一轮（最后一条 user 起往后）原样留着，只换历史里的。**
   * 下一轮它自己就进了历史，照样会被换掉，不会再堆积。
   *
   * opts.keepFromUser = true（默认）就按上面的规矩来；
   * 传 false 退回老行为（全扫全换）。
   */
  /**
   * 【2026-12-03 修·保护窗把 tool 消息里的大图一起保下来了】
   *
   * 这个 `cut` 的本意是「主人这一轮刚贴的图别动，不然我看不见」。
   * 但它只按**位置**划界（最后一条 user 起往后整段都保护），于是这段里的
   * `tool` / `assistant` 消息也一并受保护 —— 而**主人不可能是 tool 的发送者**。
   *
   * 实测三张卡死的图，三张全挂在 tool 上：
   *   · smwk93jgsai69 msg[382] tool 1,043,638 字符（cut=189，在保护窗内）
   *   · smwu887itkpna msg[17]/[18] tool 各 216,462 字符（同一张图存了两份）
   *   · smwgjfw3gggro msg[26] tool 115,162 字符（cut=29，不在窗内 → 正常落盘）
   * 前两个被保护窗放行，第三个正常落盘 —— 正好就是判据本身。
   *
   * 而且这批消息 slimHistory 也管不到：它们落在尾巴保留区（`keepFrom` 之后），
   * 两条防线各自都漏同一批消息，于是 104 万字符的图能躺到会话结束。
   *
   * 修法：保护窗**只对 user 生效**。非 user 的消息不管在第几位，图一律落盘。
   */
  const keepFromUser = opts.keepFromUser !== false;
  let cut = messages.length;
  if (keepFromUser) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      /* 【2026-11-06 修·我把主人的话全排掉了】
       *
       * 上一版写的是 `!m._who`，本意是「跳过别人插话」。可实际上**主人自己说的每一句
       * 都带 `_who: '主人'`** —— 于是这个条件把主人全部排掉，cut 退化成 messages.length，
       * 「保留段」长度为 0，整轮所有消息都被当成历史、图被无门限地全换成文字。
       * 后果就是：主人发图我看不见，read_file 读图也看不见。
       *
       * 正确的判据：只排两类 ——
       *   · `_sysNote`  ：程序自己插的量线提醒，不是人话
       *   · `context`   ：程序拼的早期摘要/引子，不是这一轮的新话
       * 其余 `role === 'user'` 一律算主人的发言（`_who` 是「谁说的」，主人也带）。
       */
      if (m && m.role === 'user' && !m._sysNote && !m.context) { cut = i; break; }
    }
  }
  for (let i = 0; i < cut; i++) {
    const m = messages[i];
    if (!m || !Array.isArray(m.content)) continue;
    const n = slimImages(m, sessionId);
    if (n > 0) {
      changed++;
      saved += n;
    }
  }
  /**
   * 【2026-12-03 修】保护窗里**只放过 user**，其余角色照常落盘。
   * 详见上面 `keepFromUser` 那段：tool/assistant 上的图不可能是「主人刚贴的」，
   * 没有任何理由让它们跟着一起躲过清理——但它们要按下面的本轮预算留一部分给模型看，
   * 不是无条件全落盘（12-20 主人拍板改，见下一段）。
   */
  let winSaved = 0;
  /* 【2026-12-20 主人拍板改】工具读进来的图（read_file / read_image 返回的 base64）
   * 当轮也得让模型看见：cut 之前的历史照旧全落盘；本轮内的图按阈值放行，
   * 单张 ≤ 窗口 50% 且本轮总量 ≤ 窗口 60% 的留给模型看，其余照样落盘。
   *
   * ══ 【2026-12-27 修·「谁先来谁占座」把最新的图挤掉了】══
   *
   * 现场（smy52p38npo4o【装MCP鱼】08:14:28 → 08:24:38 那一轮，47 圈 52 次调用）：
   *   · 这一轮开头 look_screen（10.4 万字符）+ 图版（14.2 万字符）两张就把
   *     27.5 万字符的本轮工具图预算吃到只剩 ~3 万；
   *   · 之后 20 次 read_image 几乎全被压成「图本身不进上下文」—— 模型其实没看到图，
   *     却读到「图已经直接给你了，看就行」，以为没看见，于是再读一次：f05.jpg 3 次、
   *     s2.jpg 2 次、sheet_01 3 次…… 20 次读图耗在循环里，一句正文没写、没写盘 →
   *     空转闸按规则刹停。
   *   · 根子不是预算太小，是**分配方向反了**：从旧往新发预算，先来的大图占满座位，
   *     最新这张（她刚刚要看的那一张）反而进不去。她越看不到越要读。
   *
   * 修法：从**最新往回**分预算 —— 先给最新那张留座，旧的让位（超预算的旧图落盘成文字）。
   * 这样「刚调 read_image 就一定能看到这一张」，循环从源头断掉。
   * 同时改成**按张**分配（不再一条消息一票否决）：video_sheet 一条带 4 张图，
   * 以前总长超限就 4 张全没；现在装不下几张就留几张最新的，其余落盘。
   */
  const _imgCtx = Number(process.env.CONTEXT_LIMIT) || 131072;
  const TOOL_IMAGE_CHARS = Math.round(_imgCtx * 0.5 * 3.5);
  const TOOL_IMAGE_BUDGET = Math.round(_imgCtx * 0.6 * 3.5);
  const _toolImgs = [];               // [msgIndex, partIndex, chars] 按出现顺序
  for (let i = cut; i < messages.length; i++) {
    const m = messages[i];
    if (!m || !Array.isArray(m.content)) continue;
    if (m.role === 'user') continue;  // 主人的新图走下面 user 那段的 15% 阈值
    for (let k = 0; k < m.content.length; k++) {
      const p = m.content[k];
      if (p && p.type === 'image_url' && p.image_url && typeof p.image_url.url === 'string'
        && p.image_url.url.startsWith('data:')) {
        _toolImgs.push([i, k, p.image_url.url.length]);
      }
    }
  }
  const _keepImg = new Set();
  let toolKeptChars = 0;
  for (let t = _toolImgs.length - 1; t >= 0; t--) {   // 最新的先分
    const [i, k, len] = _toolImgs[t];
    if (len <= TOOL_IMAGE_CHARS && toolKeptChars + len <= TOOL_IMAGE_BUDGET) {
      toolKeptChars += len;
      _keepImg.add(i + ':' + k);
    }
  }
  const _slimMap = new Map();          // msgIndex -> Set(partIndex) 要落盘的那几张
  for (const [i, k] of _toolImgs) {
    if (_keepImg.has(i + ':' + k)) continue;
    let s = _slimMap.get(i);
    if (!s) { s = new Set(); _slimMap.set(i, s); }
    s.add(k);
  }
  for (let i = cut; i < messages.length; i++) {
    const m = messages[i];
    if (!m || !Array.isArray(m.content)) continue;
    if (m.role === 'user') continue;  // 主人的新图走下面 user 那段的 15% 阈值
    const set = _slimMap.get(i);
    if (!set || !set.size) continue;
    const n = slimImages(m, sessionId, { slimIdx: set });
    if (n > 0) { changed++; saved += n; winSaved += n; }
  }
  /**
   * 【2026-11-06 本轮的新图也别无限留】
   * 小截图留着没问题（一张几万字符，值）；可主人要是贴一张几 MB 的照片，
   * 一轮里工具调十几次，同一张图就被重发十几次 —— 那才是真撑爆窗口的东西。
   * 所以本轮只留「不算大的」；超大图照样落盘，我照样能用 read_file 打开看。
   *
   * 【2026-12-03 注】这一段现在**只管 user 了**：tool/assistant 上的图在上一段
   * 已经无门限全落盘（它们不可能是「主人刚贴的」）。剩下的判断仍然必要 ——
   * 主人真贴一张巨图时，还是得拦下来，不能因为「是这一轮」就整条塞进上下文。
   */
  /**
   * ══ 【2026-12-03 修·这条防线从来没触发过一次】══
   *
   * 原来这里写的是 `{ maxChars: 4000000 }`，语义「小于 4M 字符的图原样留着给模型看」。
   *
   * 数字本身不算错，错的是**它在物理上不可能达到**：
   *   · 窗口 CONTEXT_LIMIT = 131072 token
   *   · base64 约 3.5 字符/token
   *   · 4,000,000 字符 ≈ 1,142,857 token ≈ 窗口的 8.7 倍
   * 一条消息只要能进上下文，它就永远小于 4M 字符 —— 于是**4/4 张图全部被放行**，
   * 全库 1,591,724 字符 ≈ 455k token 的 base64 一直躺在上下文里。
   *
   * 实测最惨的一张（smwk93jgsai69）：单张 1,043,638 字符 ≈ 298,182 token，
   * 是窗口的 227%。那个会话压 3 轮仍然占 604%，根子就是这一张图 ——
   * 而且它一旦续跑，**第一句话就超窗口、必然被上游 400**。
   *
   * 修法：阈值改成「窗口的 15%」，并**由窗口反算**，不写死。
   *   131072 token × 15% × 3.5 字符/token ≈ 68,812 字符
   * 选 15% 的理由：一张图占掉窗口 15% 还算「值得让模型真看一眼」；
   * 再多就不如落盘 + 用 read_file 打开看 —— 反正模型看 base64 也是看个热闹。
   * 主人这一轮刚贴的普通截图（几十万字符以内）照旧原样留着，体验不变。
   */
  const BIG_IMAGE_CHARS = Math.round((Number(process.env.CONTEXT_LIMIT) || 131072) * 0.15 * 3.5);
  let bigSaved = 0;
  for (let i = cut; i < messages.length; i++) {
    const m = messages[i];
    if (!m || !Array.isArray(m.content)) continue;
    /* 只对 user 用这个阈值 —— 非 user 已经在上一段无门限清过了（现在再跑一次也是 0，
     * 但显式跳过能让意图写明白，也省掉一次遍历内容数组）。 */
    if (m.role !== 'user') continue;
    bigSaved += slimImages(m, sessionId, { maxChars: BIG_IMAGE_CHARS });
  }
  return { changed, saved, kept: messages.length - cut, bigSaved, winSaved };
}

/**
 * 【保命】上下文快撑爆、我自己又没顾上写压缩记忆时，程序替我留的底。
 *
 * 三条规矩：
 *   ① **不许叫模型写** —— 只从已经发生过的话里摘（我自己的结论、主人的原话、清单），
 *      一个字都不生成。这是「机械摘要」，不是「另找个人替我回忆」；
 *   ② **必须能被 acceptSelfNote 收下** —— 带编号、够长、没有顾问腔，否则折完等于没折；
 *      【2026-12-30 经验闸】收单现在还会过 verifyExperienceText 标三类旗（假路径/抄错原话/无锚结论）。
 *      兜底摘要全是原文切片：路径都是历史上真出现过的（可能已过期，节标题已写「用前核实」，
 *      过闸时不存在的绝对路径会被标【待核实·路径不存在】——这正是想要的，过期线索降级不删）；
 *      主人原话节是原样摘抄，对账必过；坑节是「我自己说过不通的行」原话，带 PIT 词但无锚会被标
 *      【无依据】——口径上勉强，也是想要的：没证据的坑下一轮先复验再信。三类旗都只标不拒，收得下。
 *   ③ **必须标明是兜底的** —— 摘要里第一行就写明白，好让下一次的我看清
 *      「这一段不是我写的，可信度要打折，关键处回查原文」。
 *
 * 【2026-11-22 修·兜底段只剩尾巴（主人报「修理鱼反复失忆」）】
 *
 * 现场：30 万 token 的一段历史，兜底段只摘出 1758 字，而且**全是最末尾那几句**。
 * 因为老写法只取 `talks.slice(-6)` / `users.slice(-6)` —— 只看得见尾巴。
 * 于是一段活开头定的目标、中途被证明不通的路、动过的文件路径，压完全没了。
 * 下一次的我看那份记忆，只剩「最后六句话」，自然接不上，只能从头再干一遍。
 *
 * 现在按「任务交接单」的顺序取，不再只取尾巴：
 *   目标（开头主人要什么）→ 坑（试过不通的）→ 关键路径 → 主人原话（头 + 尾）
 *   → 我做完了什么（尾）→ 清单 → 断在哪。
 *
 * 仍然是**只摘不写**：每一节都是原文切片，没有一句是新编的。
 *
 * @param {Array} messages 当前完整历史
 * @param {{planText?:string, segId?:string}} opts 清单原文、段号
 */
export function buildRescueNote(messages, { planText = '', segId = '' } = {}) {
  const head = headLength(messages);
  const body = messages.slice(head).filter(Boolean);
  const out = [];
  out.push('【压缩记忆 · 程序兜底段' + (segId ? ' ' + segId : '') + '】');
  out.push('这一份不是我写的：上下文已到保命线，我这一轮没顾上写压缩记忆，程序从我自己的话里摘了下面这些，保住这一段不丢。关键处请回查原文。');

  const one = (s, n) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, n);

  const talks = body.filter(
    (m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim().length > 20,
  );
  /**
   * 【2026-11-17 加·兜底也要把主人的原话抄下来】
   *
   * 这份是「她没顾上写」时程序替她留的底。以前只摘她自己说过的话 ——
   * 可真正不可再生的恰恰是**主人的原话**：他定的规矩、改口纠正过的地方、
   * 说过的数字。她的旁白可以重编，主人的话编不出来。
   */
  /* 【1.1.125 修】_sysNote 程序注记（量线提醒、该你自己压了、程序提示）也是 role:user
   * 且不少没带 context:true —— 旧过滤只排 context，把它们当成「最新主人要求」抄进摘要目标，
   * 模型压完后只看到一条量线提醒当最新任务、完全不知道主人要什么（实测 11:58 兜底摘要）。
   * 只认主人真说的：排除 context 与 _sysNote。 */
  const users = body.filter(
    (m) => m.role === 'user' && !m.context && m._sysNote !== true && typeof m.content === 'string'
      && m.content.trim().length > 0,
  );

  /* ① 目标 —— 这一段开头主人要什么 + 段尾最新主人要求（时效最高，盖过开头旧目标）。
   *
   * 【2026-12-30 根治·旧目标污染】实测鲸模鱼：1598 条折叠段的开头两条是早已结束的
   * StudioTwin 建模原话，她醒来先对旧目标自证、把当前 197–200 任务当背景，空转一小时。
   * 旧写法只抄开头两条并写死「这一段开头主人要的，照抄」——等于命令她以旧目标为准。
   * 现在：目标节先抄开头（保留出处），再抄段尾最后 2 条主人原话，并明写以最新一条为准；
   * 最新要求与开头不同时，旧目标只作背景不得再当当前任务去自证/核查。零新编，仍是原话切片。
   * ④「主人原话」节照旧头2尾5，两处可重合（头尾各一份，防任一节被瘦身/截断丢掉关键句）。 */
  if (users.length) {
    out.push('## 目标（段开头的旧目标 + 段尾最新主人要求）');
    out.push('- 【段开头·旧目标背景】' + users.slice(0, 2).map((m) => one(m.content, 260)).join('；'));
    const _tailU = users.slice(-2);
    out.push('- 【最新主人要求·以这条为准，盖过上面旧目标】' + _tailU.map((m) => one(m.content, 260)).join('；'));
    out.push('- 时效规矩：若最新要求与段开头旧目标不是同一件事，旧目标只作背景——不许再按旧目标自证、核查或重做；当前要干什么以最新要求 + 现在的清单为准。');
  }

  /**
   * ② 坑 —— 整段里我自己承认过「不通/报错/没成」的那些行。
   *
   * 为什么值钱：这三条比「做过什么」重要得多 —— 做过的事下一轮可以重做，
   * 走过的死路下一轮要是不知道，会原样再撞一次。
   * 只认「我自己说过的话里的行」，仍然不生成。
   */
  const PIT = /不通|报错|失败|不行|没成|挂了|跑挂|修不了|死路|别再试|禁止|不能这么|是错的|没生效|没同步/;
  const pits = [];
  for (const m of talks) {
    for (const raw of String(m.content).split(/\r?\n/)) {
      const line = raw.replace(/^[\s>*\-·]+/, '').trim();
      if (line.length < 8 || line.length > 140) continue;
      if (!PIT.test(line)) continue;
      if (pits.includes(line)) continue;
      pits.push(line);
    }
  }
  if (pits.length) {
    out.push('## 坑（试过不通的，照抄我的原话）');
    for (const line of pits.slice(-8)) out.push('- ' + line);
  }

  /* ③ 关键路径 —— 整段里出现过的文件路径 / 命令，去重后留前 10 条。 */
  const textAll = body
    .map((m) => (typeof m.content === 'string' ? m.content : ''))
    .join('\n');
  const paths = [];
  const pushPath = (s) => {
    const v = String(s).trim();
    if (v.length < 4 || v.length > 120) return;
    if (paths.includes(v) || paths.length >= 10) return;
    paths.push(v);
  };
  for (const m of textAll.matchAll(/[A-Za-z]:[\\/][^\s"'`，。、；：）)】]{3,110}/g)) pushPath(m[0]);
  for (const m of textAll.matchAll(/(?:^|[\s"'`（(])((?:src|scripts|public|skills|persona|mobile|docs|dist)\/[A-Za-z0-9_.\-\/]{2,100})/g)) pushPath(m[1]);
  if (paths.length) {
    /* 【1.1.67 改】原来写「照抄，不许改写」—— 摘要里的路径可能是旧工作区的，
     * 实测她照抄已不存在的 D:\WhaleMeadow 连撞 5 次 ENOENT。改成「线索，用前核实」。 */
    out.push('## 关键路径（线索：可能已过期，用前先核实是否存在；不在就按工作区相对路径找）');
    for (const p of paths) out.push('- ' + p);
  }

  /* ④ 主人原话 —— 开头两条 + 末尾五条。头部的硬要求比尾部更容易被丢掉。 */
  if (users.length) {
    const pickedU = users.length <= 7
      ? users
      : users.slice(0, 2).concat(users.slice(-5));
    const lines = [];
    let total = 0;
    const seen = new Set();
    for (const m of pickedU) {
      const key = one(m.content, 60);
      if (seen.has(key)) continue;
      seen.add(key);
      const line = '- ' + one(m.content, 200);
      if (total + line.length > 1600) break;
      lines.push(line);
      total += line.length + 1;
    }
    if (lines.length) {
      out.push('主人原话（照抄，最关键的就是这些）：');
      out.push(...lines);
    }
  }

  /* ⑤ 我做完了什么 —— 末尾六条（这条只关心最新进展，取尾巴是对的）。 */
  const picked = talks.slice(-6);
  if (picked.length) {
    out.push('我做完了什么（从我自己的话里摘）：');
    for (const m of picked) out.push('- ' + one(m.content, 80));
  }

  if (planText && String(planText).trim()) {
    out.push('清单：');
    out.push(String(planText).trim().slice(0, 1200));
    out.push('（这份清单是兜底那一刻的快照，步号/状态可能已变；以当前清单为准，别按这份快照回退重做已完成的步。）');
  }

  out.push('还没做完的事：按上面清单逐条对，别信我这里的摘录，回原文查。');
  return out.join('\n');
}

/**
 * 一轮里该怎么压 —— 一次性给全，调用方照着做就行。
 *
 * **这个函数的存在就是为了让 agent.mjs 不再自己判断。**
 * 老代码里 agent 先探一次线、再自己决定要不要塞提醒、再决定要不要真压，
 * 三处判断各写一遍，任何一处写错就出现「压了没效果」或者「不该压的时候乱压」。
 */
/**
 * 【2026-11-27 加·C-1 第二半：把「到线判据」映射成自动档三态】
 *
 * 同一件事现在有两套说法：
 *   · decideCompact：cap(=窗口 70%) 的 0.45 / 0.70，或绝对 12 万 / 25 万 → none/slim/hard；
 *   · autoRatioVerdict：窗口的 30% / 45% → comfortable/critical/act。
 * 两套其实在说同一件事（0.45×0.7≈0.315、0.70×0.7≈0.49），只差了 1.5~4 个百分点。
 *
 * 这个桥用**同一份判据**（decideCompact）算三态，让压缩路径可以按开关切过来；
 * 默认关 —— 先靠 COMPACT_DUAL 的双跑日志量化分歧，攒够样本再切（C-1 的纪律：先看数再动）。
 *
 * 已知分歧带：[0.45, 0.49)×窗口 —— 旧判据说 act（该压），新判据说 critical（问小鲸）。
 * 这不是 bug，是两套阈值的历史差；切换前必须知道它有多宽（门禁会钉死这一点）。
 */
export function autoVerdictFromCompact(input) {
  const o = input && typeof input === 'object' ? input : {};
  const win = Number(o.window) || 0;
  const before = Number(o.absTokens) || 0;
  const cap = win > 0 ? Math.max(1, Math.floor(win * 0.7)) : 0;
  const d = decideCompact({ ratio: cap > 0 ? before / cap : 0, absTokens: before });
  const verdict = d.tier === 'hard' ? 'act' : d.tier === 'slim' ? 'critical' : 'comfortable';
  return { ratio: win > 0 ? before / win : 0, window: win, verdict, tier: d.tier, reason: d.reason };
}
export function planTurnCompact(messages, limit, sessionId, opts) {
  const gate = compactGate(messages, limit, sessionId, opts);
  /* P0-3：档位与 L3 折叠映射统一走 compactDecision（分母 limit 即调用方给的窗口口径）。 */
  const dec = compactDecision({ absTokens: gate.before, window: Number(limit) || 0, limit });
  return {
    ...gate,
    tier: dec.tier,
    tierReason: dec.tierReason,
    verdict: dec.verdict,
    foldTrigger: dec.foldTrigger,
    targetAfter: dec.targetAfter,
    /** 要不要跑 L2（历史瘦身） */
    shouldSlim: dec.shouldSlim,
    /**
     * 要不要真折叠（L3）：与 compressHistory 自动档共用 compactDecision 判据。
     */
    shouldFold: dec.shouldFold,
  };
}

/* 【2026-11-17 加】给守卫用：归档回收策略要能真跑验证。
 * 这两个常量本来是内部实现细节，但「按体积回收」这件事必须被钉住 ——
 * 它关系到「原文随时能翻回来」这句承诺还算不算数。 */
export const __slimPolicy = {
  maxBytes: SLIM_KEEP_MAX_BYTES,
  minFiles: SLIM_KEEP_MIN_FILES,
  pruneSlimDir,
  slimDir,
  /**
   * 【2026-11-26 加】把指针解析器暴露出来，专供门禁验「判据会不会误伤活指针」。
   *
   * looksLikePath 那道判据是收紧（要求「像路径」才认），收紧就有反向风险：
   * 万一真实指针写法不符合它，可读的原文会被判成死指针清掉 —— 那是真丢内容。
   * 门禁必须能直接调这个函数验三种历史格式，否则判据收紧也没人发现。
   */
  pointerPath: slimPointerPath,
  /**
   * 【2026-11-28 加】残骸档位判据也暴露出来。
   *
   * 这条判据已经踩过两次「只认自己这一版写出去的格式」：
   *   · 参数里换行是字面 `\n`，真换行判据判不出来；
   *   · 旧格式 `·原文 参数原文 N 字` 两个原文叠着，正则匹配不上。
   * 两次的后果都是同一句：**旧残骸永远判不成残骸，于是永远清不掉。**
   * 门禁必须能直接喂各种历史格式给它，否则下一次改正则还是没人发现。
   */
  levelOf: slimLevelOf,
  /**
   * 【2026-11-26 加】等距抽样器也暴露出来。
   *
   * 它有两个相反方向的风险，都得钉住：
   *   · 抽得太宽 → 把源码抽成一堆互不相连的残句（实测 47495 字 → 16 行碎片）
   *   · 抽得太紧 → 真正的搜索结果列表退回掐头保尾，中间那几条发现又没了
   * 判据是量出来的阈值（行尾结构符号占比 ≥0.15 或缩进占比 ≥0.35 就当源码），
   * 阈值这种东西最容易被后人随手改，必须有门禁盯着。
   */
  clipLinesEvenly,
};

/**
 * ══ 【2026-11-26 加·死指针清理不能等闸门】 ══
 *
 * 这是主人那句「记忆压缩系统一直在冒问题」里最隐蔽的一层。
 *
 * 死指针残骸（正文只剩一句「原文已回收」，还挂着一条指不到的路径）的清理逻辑
 * 一直写在 slimHistory 里 —— 而 slimHistory **只在上下文到窗口 55% 时才跑**。
 * 于是：一个 600KB、撑死 30% 的会话，它那 267 条死指针可以躺一辈子。
 * 实测：32 个会话共 4233 条指针，**1010 条是死的（23.9%）**，
 * 其中 smvz8jydm27z1 是 267/267 全死、smw0k6befzivt 是 228/228 全死。
 *
 * 为什么必须单独一个入口：
 *   · 死指针**不是压缩**。它不产生新内容、不删原文、不动顺序，
 *     只是把「一句假话」改成「一句真话」——「原文已回收」。
 *   · 所以它不该受 55% 闸门约束，也不该占压缩配额。它跟「图上有没有灰」一个性质：
 *     看到了就该擦，跟上下文满不满没关系。
 *   · 它还有个隐形收益：**每一条死残骸约 1051 字**，1010 条就是 100 万字符。
 *     这些字每一轮都在吃 token 和钱，却一个字的信息都没有。
 *
 * 幂等性：已经标过「原文已回收」的（isDeadPointer 里第一个判断）直接跳过，
 * 所以连跑一百遍结果一样，不会每轮都真干活。
 *
 * @returns {{scanned:number, cleaned:number, freedChars:number}}
 */
export function sweepDeadPointers(messages, { sessionId = '' } = {}) {
  const out = { scanned: 0, cleaned: 0, freedChars: 0 };
  if (!Array.isArray(messages) || !messages.length) return out;
  const head = headLength(messages);

  /**
   * 【2026-11-27 加·已扫水位，别再每轮全量扫一遍】
   *
   * 这个函数现在**每一轮都跑**（挂在 agent 的固定流程里，不等 55% 闸门）。
   * 可它每次都要从 head 扫到末尾、对每条残骸 stat 一次文件 ——
   * 单会话 1313 条残骸实测 20~29ms/次，而且一轮里 round 循环会转好几圈，
   * 等于把「清死指针」这件一次性的活变成了每圈都重付的税。
   *
   * 关键观察：**已经处理过的条目不会变回去**。
   *   · 清过的：正文变成「原文已回收」，后面第一句就 skip；
   *   · 活着的：指针文件还在，这一轮没删它，下一轮也不会突然变成死的。
   * 所以按消息条数记一个水位：水位之前的都不再 stat。
   *
   * 什么情况必须让水位失效：
   *   ① 消息变短了（压缩把历史砍了，下标整体错位）→ 水位作废，重头扫。
   *      判据用 `messages.length < mark.len`，因为压缩只会让它变短。
   *   ② 换了会话 → 不同会话的水位不能混用。
   *
   * 这里只记条数不记内容，所以就算判断保守（多扫几轮）也只是慢一点，
   * **绝不会漏清**。宁可多扫，不许漏 —— 漏了那条假话就永远躺在那儿。
   */
  const mark = __deadSweepMark.get(sessionId);
  /**
   * 水位还作不作数 —— 两个都要满足：
   *   ① 条数没缩（压缩砍历史会让下标整体错位）
   *   ② 水位前最后几条的「role + 内容长度」没变（压缩也可能条数不变但换掉内容）
   *
   * 指纹只读 role 和 length，不读内容、不算哈希 —— 这函数每轮每圈都跑，
   * 指纹必须便宜到可以忽略。判错方向选安全侧：**宁可多扫一遍，绝不漏清**。
   */
  const fpOf = (arr, upTo) => {
    const hi = Math.min(upTo, arr.length);
    let s = '';
    for (let i = Math.max(0, hi - 8); i < hi; i += 1) {
      const x = arr[i];
      s += (x && x.role ? String(x.role).slice(0, 1) : '_') + (x && typeof x.content === 'string' ? x.content.length : 0) + ',';
    }
    return s;
  };
  let from = head;
  if (mark && mark.len <= messages.length && mark.fp === fpOf(messages, mark.len)) {
    from = Math.max(head, mark.len);   // 水位落在 head 前就当没有
  }

  for (let i = from; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m) continue;
    /**
     * ══ 【2026-11-28 补·这个清扫器原来只看 content，不看 tool_calls 参数】══
     *
     * 现场：`slimHistory` 早就把参数也瘦了（第 ③ 条），可擦灰这套只扫 `m.content`。
     * 于是「参数里的原文被回收了、标记还指着空气」这一类，**历史里存量一份都没人管** ——
     * 它们不占压不压缩的配额，也不进任何闸门，就静静躺着骗下一个读它的「我」。
     *
     * 实测（见 check-args-pointer）：原文删掉后参数标记 433 字纹丝不动。
     * 修完 slimHistory 那条路只解决「以后新产生的」，**存量得靠这里擦**。
     *
     * 判据跟正文那条完全一样（slimLevelOf / isDeadPointer / 铁闸），不另写一套 ——
     * 这正是本轮三层缺陷的共同形状：同一件事有两条实现，修了一条忘了另一条。
     */
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        const f = tc && tc.function;
        if (!f || typeof f.arguments !== 'string') continue;
        const a = f.arguments;
        if (!a.includes('整份') && !a.includes(SLIM_MARK)) continue;
        if (slimLevelOf(a) === 0) continue;
        out.scanned += 1;
        if (a.includes('原文已回收')) continue;
        if (!isDeadPointer(a)) continue;
        /* 字数报原始参数大小（从旧标记里抠），不是当前残骸长度 —— 理由同 slimHistory。
         * 产出必须是**合法 JSON**，理由见 deadArgsNote。 */
        const nextArgs = deadArgsNote(a);
        if (!nextArgs) continue;
        f.arguments = nextArgs;
        out.cleaned += 1;
        out.freedChars += a.length - nextArgs.length;
      }
    }
    if (typeof m.content !== 'string') continue;
    const s = m.content;
    /* 便宜的预筛：连「整份」两个字都没有，不可能是瘦身残骸 */
    if (!s.includes('整份') && !s.includes(SLIM_MARK)) continue;
    if (slimLevelOf(s) === 0) continue;       // 不是残骸，别碰
    out.scanned += 1;
    /* 已经标过「原文已回收」= 已经是最深一档，跳（这条保证幂等） */
    if (s.includes('原文已回收')) continue;
    if (!isDeadPointer(s)) continue;
    /* 死指针：正文一个字不留，只写一句真话。
     * level 传 2 + dead=true，slimNote 会写「原文已回收（超过保留上限）」。 */
    const next = slimNote('', s.length, 2, true);
    /* 铁闸照旧：压完不更短就不压（死残骸通常一千多字，必然更短，但判据要一致） */
    if (next.length >= s.length) continue;
    m.content = next;
    out.cleaned += 1;
    out.freedChars += s.length - next.length;
  }

  /**
   * 记水位：下次从这儿接着扫。
   * 必须放在**循环之后**，且指纹要取「当前状态」——
   * 因为上面可能刚改过 m.content（长度变了），用改之前的指纹下一轮必然对不上，
   * 水位就白记了（每轮都重扫，等于没做）。
   */
  try {
    __deadSweepMark.set(sessionId, { len: messages.length, fp: fpOf(messages, messages.length) });
  } catch { /* 记不上就下轮重扫，不影响正确性 */ }
  return out;
}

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
 *   1. **工具照常执行，绝不否决** —— 本模块只返回提示，不返回任何拦截指令，
 *      调用方拿到 hit 也必须继续跑工具。缺了这条，它就从「提醒」变成了「闸」，
 *      而卡住的时候最怕的就是把工具闸掉（她连试都试不了了）。
 *   2. 提示的形制复用现有的「接着往下写」那条：
 *      `{ role:'user', content, _internal:true, _dropRetryHint:true, context:true }`
 *      —— `_internal` 不进历史，`_dropRetryHint` 是一次性的，下一轮重试前会被摘掉，
 *      所以「读 8 次」不会在历史里攒出 8 条提示。
 *   3. 仅驻留内存，不落盘。进程重启就清零 —— 这不是长期记忆，是这一阵子的状态。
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
 * sessionId → Map(调用指纹 → 已出现次数)。
 * 按会话分键：两个会话各读各的同一个文件，互不干扰。
 */
const _tables = new Map();

/**
 * 【2026-11-25 加·P1-8】sessionId → 最近几次调用的「工具名 + 参数原文」。
 *
 * 为什么不复用上面的 `_tables`：那张表的 key 是**指纹**（一字不差才算同一个），
 * 而近似检测要看的是「最近几次到底长什么样」—— 指纹表天然丢掉了「写法上的差异」，
 * 恰恰是我们要找的东西。所以单开一个滑动窗口，只留最近 NEAR_WINDOW 条。
 */
const _recent = new Map();

/** 近似检测看最近几条。留 5 条够判断「连续 3 次都差不多」，又不至于把很久前的翻出来。 */
const NEAR_WINDOW = 5;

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

/** 拼提示正文。形制跟「接着往下写」一致，只是内容不同。 */
function buildMessage(toolName, args, count, threshold) {
  const why = count === threshold
    ? '这已经是你第 ' + count + ' 次用完全相同的参数调它了。'
    : '到第 ' + count + ' 次了（第 ' + threshold + ' 次提醒点），参数跟前面一模一样。';
  return {
    role: 'user',
    content: '（' + why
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
const FUTILE_THRESHOLD = 3;   // 连着这么多次没新东西就提醒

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
 * 只提醒、不否决 —— 跟本模块其他判据一个契约。
 */
export function checkFutileResult(sessionId, toolName, output) {
  const sid = String(sessionId || 'default');
  const name = String(toolName || '');
  const cur = resultTokens(output);
  /* 空结果（比如纯 ERROR 或空数组）不参与判定：那属于「失败」，nearStreak 管。 */
  if (!cur.size) return null;

  let arr = _futile.get(sid);
  if (!arr) { arr = []; _futile.set(sid, arr); }

  /* 连着几次都是「这一批 token 之前见过」 */
  let streak = 1;
  let worst = 1;
  for (let i = arr.length - 1; i >= 0; i--) {
    const prev = arr[i];
    if (prev.tool !== name) break;
    const r = overlapRatio(prev.tokens, cur);
    if (r < FUTILE_RATIO) break;
    streak++;
    worst = Math.min(worst, r);
  }

  arr.push({ tool: name, tokens: cur });
  while (arr.length > FUTILE_WINDOW) arr.shift();

  if (streak >= FUTILE_THRESHOLD) {
    return { count: streak, ratio: worst, message: buildFutileMessage(toolName, streak, worst) };
  }
  return null;
}

/** 空转判据的滑动窗口（跟近似检测同宽，够看出「连着三次」，又不至于翻太旧）。 */
const FUTILE_WINDOW = 6;

/** sessionId → 最近几次调用各自的结果指纹。 */
const _futile = new Map();

function buildFutileMessage(toolName, count, ratio) {
  return {
    role: 'user',
    content: '（停一下：你已经连着 ' + count + ' 次用「' + String(toolName || '') + '」拿到了**几乎一样的东西**'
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

/** 往滑动窗口里记一条（给下一次判定用）。failed 先留空，等结果回来再补。 */
function pushRecent(sid, toolName, argsStr) {
  const arr = _recent.get(sid) || [];
  arr.push({ tool: String(toolName || ''), args: String(argsStr ?? ''), failed: null });
  while (arr.length > NEAR_WINDOW) arr.shift();
  _recent.set(sid, arr);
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
    if (arr[i].tool === name) { arr[i].failed = !ok; return; }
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
    content: '（注意：你已经连着 ' + near.count + ' 次用**几乎一样**的参数调「'
      + String(toolName || '') + '」了（相似度 '
      + Math.round(near.ratio * 100) + '%）。最近这次参数：' + argPreview(args)
      + '\n这是典型的「改一点点再试，一路磨下去」。**别再磨了** —— 三选一：'
      + '\n① 换工具（比如命令拼路径挂了就换 read_file / list_dir）；'
      + '\n② 换思路（拆小、绕路、找现成脚本）；'
      + '\n③ 真的都不通了，就用 plan action:"replan" 换路，或者直接跟主人说清卡在哪。'
      + '\n原样再试第四次是浪费时间，主人明确不希望这样。）',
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
 * @returns {{hit:false,count:number}|{hit:true,count:number,threshold:number,message:object}}
 *
 * **返回里没有、也永远不会有** block / deny / veto 之类的字段 —— 这是「只提醒不否决」的契约。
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

  const threshold = REPEAT_THRESHOLDS.find((t) => t === count);
  if (!threshold) {
    /* 【2026-11-25 修·近似别抢精确的活】
     * 完全相同已经数到 NEAR_THRESHOLD 次以上时，精确那条账本本来就在管
     * （3/5/8 各报一次），近似再报就变成「第 4、6、7 次也报」—— 纯噪音。
     * 所以：精确计数已经够得着近似门槛，就说明这是「原样重试」而不是
     * 「改一点点再试」，交给精确那条路去管，这里闭嘴。
     */
    if (near && count < NEAR_THRESHOLD) {
      return { hit: true, count, threshold: NEAR_THRESHOLD, near: true, message: buildNearMessage(toolName, args, near) };
    }
    return { hit: false, count };
  }
  return { hit: true, count, threshold, message: buildMessage(toolName, args, count, threshold) };
}

/** 主人发新话：这个会话的计数从头来过（她换了任务，旧账不再算）。 */
export function noteUserMessage(sessionId) {
  const sid = String(sessionId || 'default');
  _tables.delete(sid);
  /* 【2026-11-25 加】近似窗口也要清 —— 主人换了任务，之前那串「近乎一样的调用」
   * 是上一个任务的，拿去判新任务会冤枉她。 */
  _recent.delete(sid);
  /* 【2026-11-26 加】结果指纹同理：上一轮搜的东西跟这一轮没关系，
   * 不清的话「换个任务接着搜另一个词」会被算成「还在搜同一批」。 */
  _futile.delete(sid);
}

/** 测试 / 收尾用：不给 sessionId 就全清，给了就清那一个会话。 */
export function resetRepeat(sessionId) {
  if (sessionId === undefined || sessionId === null) {
    _tables.clear();
    _recent.clear();
    _futile.clear();
  } else {
    _tables.delete(String(sessionId));
    _recent.delete(String(sessionId));
    _futile.delete(String(sessionId));
  }
}
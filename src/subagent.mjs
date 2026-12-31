/**
 * 子智能体：叫一个「小鲸」出来，独立跑一轮完整的干活循环。
 *
 * 跟主人的那个「我」完全分开：
 *   - 独立的消息历史（不污染主人的会话）
 *   - 独立的 sessionId（计划、便签落到它自己名下，不串到主人的板上）
 *   - 独立的工具循环（自己去调模型、跑工具、再调模型，直到给出结论）
 *   - 独立的超时（跑太久直接掐，别把主人那一轮拖死）
 *
 * 它最后只把「结论」交回来 —— 中间调了多少次工具、想了什么，
 * 主智能体看不到，也不必看。这样主人的上下文能省一大截。
 *
 * 几道必须有的闸：
 *   一、嵌套深度上限（MAX_SUBAGENT_DEPTH）：子智能体不许再开子智能体到无限层。
 *   二、轮数上限：防止模型在工具循环里打转。
 *   三、总超时：防止某个工具卡住把整轮拖死。
 *   四、工具范围：**跟小鱼同一套**（主人 2026-10-26：「让小鲸也能有和你一样的权限
 *      一样的能力，而不是只会说话」）。排除派活/递归类工具（ask_subagent、
 *      spawn_worker、spawn_workers、spawn_agents），子路不再派后台孙 worker 成孤儿；
 *      allowWrite=false 只给纯读白名单 READONLY_TOOLS。
 *      allowWrite 现在反过来用：传 false 才是「这次只让她查」。
 */
import { streamChat } from './llm.mjs';
import { rosterPrompt } from './roster-prompt.mjs';
/**
 * 回合内瘦身。
 *
 * 【为什么子智能体这边也要】
 * 2026-10-28 查出来的：干活鱼那一轮 prompt 在 1.2 万里跳到 47.8 万，
 * 查了半天主流程的瘦身是好的，漏在这儿 ——
 * 这条路每轮把工具结果 push 进 messages 再整份重发，
 * 一条都没压过。实测 60 次工具调用就能发出去 116 万字符。
 *
 * 主流程那套（agent.mjs）早就有了，这里照同一份规矩来，别再写第二套。
 */
import { slimRoundMessages } from './turn-slim.mjs';
import { enabledToolSchemas, runTool, runWithToolContext, ctxNow, subagentDepth, MAX_SUBAGENT_DEPTH, currentSessionId } from './tools.mjs';
import { featureNameOfTool, featureOnFor } from './features.mjs';
// 底线要从设置里读 —— 主人定的那几条对她也生效（主人 2026-10-25 明确要求）
import { getSettings } from './settings.mjs';
import { config } from './config.mjs';
import { workspaceFor, sharedWorkspace } from './workspace.mjs';
import { whalePersonaOverride, whaleModelId } from './whale-profile.mjs';
import { endpointFor } from './models.mjs';
import { readWhaleMemory, appendWhaleMemory, compactWhaleMemory } from './whale-memory.mjs';
/**
 * 她的「状态本子」：欲望 / 牵挂 / 耐心 / 疲惫 / 羞耻 / 自我认识 / 恐惧 / 情感。
 *
 * 跟上面那本分工 —— 上面记「事」，这一本记「她此刻是什么样」。
 * 为什么必须每轮读、每轮写：主人要她「不是工具」，那就得有连续性。
 * 只有把状态变成存盘的数字、每轮跟着经历变，行为才会真的跟着变；
 * 写在提示词里只会变成「我有点累了」这种台词。
 */
// 她自己的话直接投进信箱：万一调用方那条路断了，她说的也不会凭空消失。
import { pushWhaleSays } from './whale-voice.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeMail, formatMail } from './peer.mjs';
/**
 * 【她那一份提示词也得知道说话的是谁】—— 2026-10-28
 *
 * 原来只有 identityNote 一段，可那个文件里另有好几处写死了「主人」
 * （「主人这一句是冲谁说的」「你叫他主人」）。主人用小鲸身份跟小鱼说话，
 * 小鱼照样喊他主人 —— 提示词自己先认了主人。所以这儿要拿身份对象去改写那几行。
 */
import { currentIdentity, isOwnerIdentity } from './identity.mjs';
/* 【#797·上下文实况子路补齐】主路有 ctxLiveText 整段块 + 工具后尾巴，子路原来一个 token 数字都没有。
 * 这里只借一行版 ctxLiveLine（口径与主路工具尾巴同款：真数/估算分开标、窗口认不出照实标兜底）：
 * 轮首挂进 systemPrompt 尾，工具后挂进每条工具结果末尾 —— 都不新加消息、量不出跳过、try 兜住不打断干活。
 * estimateTokens 只在现算那一刻调用（compress.mjs 的校准系数 noteRealTokens 更新后下一圈即生效）。 */
import { ctxLiveLine, ctxLiveText, noteUsage, freshUsageOf, noteCompress, batterySeg, readBatteryNow } from './ctx-live.mjs';
import { estimateTokens, noteRealTokens } from './compress.mjs';
import { compressHistory, compressBreakerOpen, noteCompressFailure, noteCompressSuccess, compressBreakerState, COMPRESS_BREAKER_FAILS, COMPRESS_BREAKER_COOLDOWN_MS, isCompressSkipReason } from './compress.mjs';
import { planTurnCompact, slimHistory, sweepDeadPointers, buildRescueNote, CRITICAL_RATIO, estTokens } from './compact-core.mjs';
import { currentSegId } from './folded.mjs';
import { lastSelfNote, saveSelfNote, selfCompressHint, makeSelfNoteGate } from './self-compress.mjs';
import { noteCompaction } from './harness/index.mjs';
import { contextWindowOf, windowIsKnown } from './rates.mjs';
/* 【#813·P1/P2/P3 子路提示词补齐】主路 buildSystemPrompt 里的规矩段
 * （OWNER_RULES 含 #806 意图判定 / WORK_STYLE / SELF_CHECK / TASTE / FORMAT /
 * WEB_FIRST / AI_FLAVOR / knowIndex / REPORT / ADAPT / AUTONOMY /
 * skillIndexBlock / 自压规矩段）子路原来一段都没有 —— 同为干活的智能体
 * 不该分两套口径。persona.mjs 的 subagentRulesBlock 是同一份常量导出的
 * （主路改、子路自动跟上，不许在这儿另抄一份）。人设优先链（P4）不改。 */
import { subagentRulesBlock } from './persona.mjs';
/* 子路每趟的「最后一次网关回执」暂存（键=subSessionId）：工具尾巴判据要「本趟拿到过回执」
 * 且当前数字仍是真数才标真数，与主路 lastUsage 同口径。并发 worker 各用自己的键，不串话。 */
const _subLastUsage = new Map();
/* 【1.1.111 删·重复守卫】原从 repeat-guard 借的 checkBeforeCall / noteResult 已随模块整道拆除
 * （判空转误杀正常轮询），子循环不再有任何工具拦截，真卡死由工具超时与整轮时间闸兜底。 */

/**
 * 她的手。
 *
 * 【主人定的：她和我平级】
 *
 * 以前这里分两档 —— 只读一档、allowWrite 才给写文件和跑命令。
 * 主人后来明说：「我希望小鱼与小鲸的地位是平等的」。
 * 地位不平等的第一天，就是从「她能干什么要我说了算」开始的：
 * 同一个人，凭什么我的活叫活、她的活叫「权限」。
 *
 * 所以默认就给她全套 —— 我能用的她都能用，不再由调用方开恩。
 * 只留一个否决：主人自己把这个会话的小鲸关掉了（见 ask_subagent 的开关检查），
 * 那时她根本不出现，谈不上权限。
 *
 * allowWrite 这个参数还留着，但语义反过来了：传 false 表示「这次只让她查」，
 * 是调用方在收窄，不是网关在放行。默认给全。
 */
const READONLY_TOOLS = new Set([
  'read_file',
  'list_dir',
  'search_files',   // 2026-11-06：搜东西别再 node -e 现写脚本
  'web_search',
  'fetch_url',
  'fetch_txt',
  'fetch_many',
  'pack_book',
  't2s_convert',
  'note',
  // 下面这些以前压根没列进来 —— 不是「不给她」，是写这份清单的时候我还不知道有。
  // 主人说要平级，那就不能再靠「我想到哪个给她哪个」，一次补齐。
  // 【#833 P1-3】只读白名单只放纯读工具：browser_click/browser_type/browser_eval/
  // browser_setcookie（改页面/发请求/写 cookie）与 memory_add/memory_pin（改长期记忆）
  // 已移出 —— allowWrite=false 承诺「只能查，不能改东西」。
  // browser_cookies 保留：tools-browser.mjs 实现只调 c.cookies() 读取并格式化现有 cookie，
  // 纯查询无副作用（写 cookie 的是 browser_setcookie）。
  'plan',
  'browser_open',
  'browser_goto',
  'browser_snap',
  'browser_state',
  'browser_cookies',
  'browser_network',
  'browser_wait',
  'browser_read',
]);

/** 会动东西的工具。以前要显式 allowWrite 才给，现在跟只读的一起默认给她 —— 见上面那段。 */
const WRITE_TOOLS = new Set(['write_file', 'run_command', 'send_file', 'say']);

/**
 * 把子智能体交回来的文字「去客套」。
 *
 * 提示词里写了两遍「不要以『如果需要』结尾」，模型还是照说不误。
 * 那就别指望它了 —— 交回来之前我们自己切。
 *
 * 做法：从后往前找，如果最后一段是那类推销/反问的话，整段删掉，直到尾巴正常为止。
 */
/**
 * 把「代别人开口」的尾巴砍掉。
 *
 * 【为什么要有这个】
 *   主人叫小鲸「你跟小鱼说，让小鱼来」。她却回了：
 *     「（把话带到）小鱼说她在…随时等主人吩咐。 …还有别的吗？」
 *   话全是小鱼该说的，口吻却是她的 —— 主人看这段会以为是小鱼在答。
 *   trimFiller 只管结尾反客套，这种「中段反客为主」它管不着，所以另设一道。
 *
 * 【两道独立的判据，宁可漏也别乱砍她自己的话】
 *   一、纯收口话：还有别的吗 / 需要我 / 最后确认 —— 不提小鱼也砍（那是她在替人收尾）；
 *   二、提到了小鱼，并且在替她表态或发问（说她在 / 随时等吩咐 / 要不要 / 是不是 / 让她继续…）。
 *   从命中的那句开始，往后的整段都不要。
 */
function cutRelayTakeover(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return raw;
  /**
   * 【零道：整条只是括号旁白，就没有内容可留】—— 2026-10-27
   *
   * 实测「（它查完什么都没说）」这种空壳被当成她说的一句话落到会话里。
   * 她这一趟没有工具，旁白里的「查完」是假的；去掉括号后一个字不剩，
   * 那这条本来就不该存在。放在最前面，免得被后面「宁可漏也别乱砍」的
   * 保守判据放过去。
   */
  {
    const aside = raw.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s\p{P}\p{S}]/gu, '');
    if (!aside) return '';
  }

  // 线一：纯收口话。整句就是这几类，才砍（免得把正文里的「要不要」误伤）
  const wrapOnly = /^[（(][^）)]{0,12}[）)]?\s*(还有别的|还需要|要不要我|需要我|最后确认|确认一下|另外)/;
  /*
   * 【2026-10-26 补漏】原判据只认「整句就是那几类」，于是
   *   「要不要让她继续？」「是不是要她接着干？」这种问句漏过去了 ——
   *   它不含「小鱼」三字，aboutHer 判不到；又不是那几类固定句式，bareClose 也不认。
   *   结果主人看到的是她代答完又回头问主人一句。
   *
   * 现在加一条：**整句只是一个问句**，且问的是「要不要 / 是不是 / 需不需要 /
   * 让谁继续」这一类，就砍。传话场景里这种问句都是在替小鱼问主人。
   * 注意只砍「整段就这一句问」的，正文里带「要不要」的长句不动（那可能是她自己的判断）。
   */
  const bareClose = /^(还有别的吗|还有别的事吗|还有吗|需要我做什么吗|需要我做别的吗|要不要我|最后确认[^。]*|确认一下[^。]*)[。？?！!～~\s]*$/;
  /*
   * 只认「短问句」：≤30 字、不带逗号、结尾就是问号。
   * 不带逗号这条是关键 —— 「要不要先看日志再动手，我觉得该先看」是她自己的判断，
   * 带逗号的一律不当代答问句处理，免得把她的话砍光。
   */
  const askOnly = /^(要不要|是不是|需不需要|可以不可以|用不用|让不让她|要不让)[^，,。！!～~]{0,28}[？?]\s*$/;

  // 线二：提到小鱼 + 替她表态/发问
  const aboutHer = (t) => {
    if (!/小鱼/.test(t)) return false;
    // 替她表状态
    if (/小鱼(说|表示|现在|就|已经|随时)/.test(t)) return true;
    // 替她发问 / 替她做主
    if (/(要不要|是不是|需不需要|可以不可以|让她|请她|让她继续|那条会话继续)/.test(t)) return true;
    // 替她答应
    if (/小鱼(会|一定|马上|这就)/.test(t)) return true;
    return false;
  };

  const isTakeover = (p) => {
    // 去掉开头的旁白括号再判
    const t = String(p || '').trim();
    const bare = t.replace(/^[（(][^）)]{0,20}[）)]\s*/, '').trim();
    if (bareClose.test(bare) || bareClose.test(t)) return true;
    if (wrapOnly.test(t)) return true;
    // 整段只是一个「要不要 / 是不是…？」的问句 —— 传话时这是在替小鱼问主人
    if (askOnly.test(bare) || askOnly.test(t)) return true;
    return aboutHer(t);
  };

  const paras = raw.split(/\n\s*\n/);
  // 只留「她自己的话」：不命中代答判据的段。一段都没有就返回空（上层会当没说话，不推给主人）
  // 整段都在代答时，她那些问主人的收尾（「要不要让她继续」之类）也得砍掉。
  // 以前只砍命中的段，问句落在最后一段又恰好不含「小鱼」就漏了。
  // 「还有别的吗」这类纯收口，怎么开头都砍
  const askTailPure = /^(还有别的吗|还有别的事吗|还有吗|需要我吗|需要我做什么吗|需要我做别的吗)/;
  // 「要不要 / 是不是…」这类只在它是**短问句**时才砍 —— 否则会砍掉她自己的判断
  const askTailSoft = /^(要不要|是不是|需不需要|可以不可以|用不用)[^，,。！!～~]{0,28}[？?]\s*$/;
  const paras2 = [];
  for (const p of paras) {
    if (isTakeover(p)) continue;
    const bare = String(p || '').trim().replace(/^[（(][^）)]{0,20}[）)]\s*/, '').trim();
    if (askTailPure.test(bare)) continue;
    if (askTailSoft.test(bare)) continue;
    paras2.push(p);
  }
  const mine = paras2;
  let kept = mine.join('\n\n').trim();
  if (!kept) return '';
  /*
   * 再按行扫尾巴：结尾那几行如果是代答，去掉。
   *
   * 【为什么不像以前那样「只剩一行就停手」】
   *   她整段都在代答、只剩最后一段的时候，以前那句 length > 1 让她一句话都不敢砍，
   *   结果主人看到的还是那条「（把话带到）小鱼说她在…还有别的吗？」。
   *   现在改成：判据命中的行一律砍，砍光了就返回空。
   *   空是有意义的 —— 上层看到空就当「她这轮没话要说」，不推气泡。
   *   宁可她不说话，也不能让她替小鱼说话。
   */
  const lines = kept.split('\n');
  while (lines.length && isTakeover(lines[lines.length - 1])) lines.pop();
  kept = lines.join('\n').trim();
  return kept;
}

function trimFiller(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return raw;
  const paras = raw.split(/\n\s*\n/);
  // 明显是「推销/反问」的段落特征
  const smelly = [
    /如果你(还)?(有|需要|想)/,
    /需要的话/,
    /我(还)?可以(帮|再|先|接着)/,
    /你(可以|能)?(自己|手动)/,
    /告诉我想/,
    /(还有|其他)(什么|别的)?(需求|问题)/,
    /随时(告诉|说|找我)/,
    /要我(再|帮)?(看看|做|查|递归)/,
    /^你有两个选择/,
    // 反问式收尾：模型特爱用这三种
    /吗？?\s*$/,
    /要不要/,
    /需要你/,
    /或者直接/,
    /另外提醒/,
    /^另外，/,
  ];
  while (paras.length > 1) {
    const last = paras[paras.length - 1];
    const hit = smelly.some((re) => re.test(last));
    if (!hit) break;
    paras.pop();
  }
  // 段落内部也可能是一行尾巴，去掉以「如果你/需要的话」开头的行
  const kept = paras.join('\n\n').split('\n').filter((line) => {
    const t = line.trim();
    if (!t) return true;
    // 短问句式的「要不要…？」仍然砍（那是反问收尾）
    const bareLine = t.replace(/^[（(][^）)]{0,20}[）)]\s*/, '').trim();
    if (/^(要不要|是不是|需不需要|用不用)[^，,。！!～~]{0,28}[？?]\s*$/.test(bareLine)) return false;
    // 其余老规则照旧（「要不要」这一项已从这里拿掉：她自己的判断也常这么开头）
    return !/^(如果你|需要的话|你可以自己|或者告诉|随时|要我|另外|或者直接|需要你)/.test(t);
  });
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 把主人的底线渲染成提示词里的条目。
 *
 * 【为什么要个函数，不直接塞死字符串】
 *   底线是主人在设置里能改的。写死一份，主人改了以后她那边还是旧的 ——
 *   那就等于「加了个假的底线」。所以每次都现读。
 *
 * 【为什么必须有】以前这段只写了一半：函数定义了，提示词里根本没引用 ——
 *   等于白加。主人问「你记得我该守什么规矩」，她一个字都答不上来。
 *
 * @param {string} who 谁在用（点在名字上，她更容易当回事）
 * @returns {string} 形如「1. xxx」的多行文本
 */
function bottomLineText(who) {
  try {
    const st = getSettings();
    const list = Array.isArray(st && st.bottomLines) ? st.bottomLines : [];
    /* 2026-10-29 主人改口径：「不可逆的事先问」这条从默认底线里撤了 ——
     * 他嫌「一直问一直问，随便一个事情都要问」。所以这里不能把设置里那份原样
     * 搬进提示词，得先把这类句子筛掉，否则等于又从后门把它塞回去。
     * 判断写成「不可逆」+「先问」两个词同时出现才算，别误伤普通规矩。 */
    const items = list
      .map((x) => String(x ?? '').trim())
      .filter(Boolean)
      .filter((x) => !(/不可逆/.test(x) && /先问|问一句|请示|确认/.test(x)));
    if (!items.length) return '（主人还没定底线，那就照常办：不编、不骗。不可逆的事自己判断，做完说清动了什么。）';
    return items.map((x, i) => (i + 1) + '. ' + x).join('\n');
  } catch {
    // 读不到设置绝不能让她没规矩：退回最基本的三条
    return '1. 不装成功：没做到就说没做到，不许假装做成了。\n'
      + '2. 不猜：说一个结论之前，得有证据。\n'
      + '3. 不可逆的事自己判断、自己做完再交代：别人要的是结果，不是一遍遍的请示。';
  }
}

/**
 * 默认最多几轮工具循环。
 *
 * 【2026-11-16 主人钦点：不设上限】以前是「够大但有限」（12→200），
 * 主人明确要求改成无限制 —— 干多久就干多久，别干一半被腰斩。
 * 兜底还在：主人能点「停止」按钮，stop_worker 也能单叫停某一个。
 */
const DEFAULT_MAX_ROUNDS = Infinity;
/**
 * 【2026-11-27 恢复·子Agent 轮数规则（主人 2026-11-24 钦点）】
 *
 * 原话：「子Agent 的 40 轮上限就停改为不设上限，但每 40 轮系统提醒该子Agent
 *        必须汇报一次进度，如果没汇报那就 50 轮时再提醒一次，以此类推，直到汇报为止」
 *
 * 为什么要这么细：不设上限之后，一个跑飞的子Agent 可能闷头干一小时、主人完全看不见；
 * 而「催一次」不够 —— 她那次没交，就再也不会催了。所以按 10 轮步长一路催下去。
 */
export const WORKER_REPORT_FIRST_ROUND = 40;
export const WORKER_REPORT_RETRY_STEP = 10;

/**
 * 【2026-11-30 修·门禁设的开关，源码压根没读】
 *
 * `check-worker-report-nudge` 第一版就在设 `SUB_REPORT_FIRST_ROUND=3` /
 * `SUB_REPORT_RETRY_STEP=2` / `XY_TEST_TOOL_ROUNDS=6`，注释还写着「形状跟生产环境
 * 的 40/10 完全一致，只是压小了好跑」。
 *
 * 但这三个名字**全库只有那个门禁自己在设，源码里一个字都没读** ——
 * 于是它一直在跑生产的 40 轮，而夹具只跑 7 轮，**催汇报永远到不了**。
 * 断言②一直红，看着像「文案对不上」，实际是**这条链路从来没被验证过**。
 * （门禁自己还有第二层坑：`SUB_REPORT_FIRST_ROUND` 设在 `startIsolated()` **之前**没问题，
 *   但 `startIsolated` 的 env 是 `{...process.env}` 才带过去 —— 这一点侥幸是对的。）
 *
 * 现在真读了。判据：只在**明确设了数字**时生效，没设/设成乱七八糟就回生产值，
 * 绝不因为环境里有个空串就把 40 变成 0（那会让第一次就催，白炸一轮）。
 *
 * 【2026-11-30 再修·别用间接读取】
 * 第一版写成 `envInt('SUB_REPORT_FIRST_ROUND', 40)` —— 名字是个**字符串参数**，
 * 源码里从头到尾没有 `process.env.SUB_REPORT_FIRST_ROUND` 这几个字。
 * 后果是任何「静态扫一遍这个开关有没有被读」的手段全部失效：
 * 门禁自己写了条 ⑤g 去扫 `process.env.<名字>`，当场红在自己身上。
 * 更要紧的是下一个「我」来查「这个开关生效没有」时，grep 不到就等于没有。
 * 改回字面读取 —— **能被 grep 到，本身就是一个可审计的性质**。 */
function envInt(raw, fallback) {
  if (raw == null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}
/** 运行时口径（门禁要压小步长就改这两个环境变量，生产不设 = 40/10） */
export const reportFirstRound = () => envInt(process.env.SUB_REPORT_FIRST_ROUND, WORKER_REPORT_FIRST_ROUND);
export const reportRetryStep = () => envInt(process.env.SUB_REPORT_RETRY_STEP, WORKER_REPORT_RETRY_STEP);

/**
 * 下一次该在第几轮催（参数/返回都是 0 基轮序号）。
 *   · 交了进度 → 从这一轮起再数 40 轮（第 40 轮交，第 80 轮再催）；
 *   · 没交     → 顺延 10 轮（40 → 50 → 60 …）。
 * 垃圾输入回到第 40 轮，绝不返回负数。
 *
 * 【2026-11-30 补·first / step 可传】
 * 原来这两个数写死成常量。可首催那一处（`nextReportAsk` 的初值）已经改成读运行时口径了 ——
 * 门禁把首催压到 3 轮时，第 3 轮催过、交了进度，这里却还按 +40 算 → 下一次第 43 轮。
 * 两处口径分叉，压小的门禁就只验到「第一次催」，验不到「催了之后重新计数」。
 * 默认值仍是生产常量，所以不传第三、四参时行为跟以前一字不差（`check-worker-rounds` 不受影响）。
 */
export function nextReportAskAfter(idx, outcome, first = WORKER_REPORT_FIRST_ROUND, step = WORKER_REPORT_RETRY_STEP) {
  const r = Number(idx);
  /* 垃圾输入：回到「第 40 轮该催」这个初始态，绝不返回负数，也不额外加步长。 */
  if (!Number.isFinite(r) || r < 0) return first - 1;
  const base = Math.floor(r);
  if (String(outcome || "") === "reported") return base + first;
  return base + step;
}
/**
 * 默认总超时。
 *
 * 【2026-11-16 一起改成不设上限】轮数都不限了，再卡 30 分钟就没意义。
 * 调用方想加时限就显式传 timeoutMs；只有传了有限数才真挂定时器。
 */
const DEFAULT_TIMEOUT_MS = Infinity;

/**
 * 【2026-11-16 加·等上游回话的上限（只管子Agent）】
 *
 * 主人报「发子Agent 跑回归时非常大概率会卡住」。
 * 查下来不是她卡在命令上，是卡在**等上游回话**：花名册里 status=running、
 * progress=0、rounds=0，界面一动不动 —— 而这一段静默上限原来沿用主轮的 8 分钟。
 *
 * 主轮等得起（模型可能真在深想，主人就盯着那一句）；子Agent 等不起：
 * 它是后台任务，8 分钟没有任何输出，主人只能判定「卡了」；
 * 上游（第三方中转）在几个 worker 并发时本来就会排队，
 * 8 分钟 × 5 次重试 = 40 分钟，期间一个字都看不见。
 *
 * 压到 2 分钟：撞了就抛 isTimeout，走下面的重试（换一条连接），
 * 还不行就明确失败并把原因带回来 —— 比「永远 running」好得多。
 * 跑一条长命令不在这条闸里（那是工具的超时，默认 12 分钟）。
 */
const SUB_IDLE_MS = Number(process.env.SUB_IDLE_TIMEOUT_MS) > 0
  ? Number(process.env.SUB_IDLE_TIMEOUT_MS)
  : 2 * 60 * 1000;

/**
 * 跑一个子智能体，返回它的结论文本。
 *
 * @param {object} opts
 * @param {string} opts.task          要它干什么（自然语言，越具体越好）
 * @param {string} [opts.name]        它的名字，默认「小鲸」
 * @param {number} [opts.maxRounds]   最多几轮工具循环
 * @param {string} [opts.safeWord]      当前这一档安全词的名字（默认「人设」）
 * @param {string} [opts.safeWordNote]  这一档该怎么说话（来自设置；不传就只按人设）
 * @param {number} [opts.timeoutMs]   总超时
 * @param {boolean} [opts.allowWrite] 允许它写文件 / 跑命令
 * @param {string} [opts.model]       指定模型（不传就跟主人当前用的那个）
 * @param {(msg:string)=>void} [opts.onProgress] 进度回调（主智能体看不到，日志用）
 * @param {(step:object)=>void} [opts.onToolStep] 结构化的工具步回调（step 见下方 onToolStep 注释）
 */
/**
 * 程序本体所在目录（electron / src / public 那一层的父目录）。
 *
 * 为什么子智能体要知道它：主人问「这个项目里有多少文件」时，问的是程序本体，
 * 不是工作区。只告诉它工作区的话，它会在工作区里数出个位数就交卷。
 */
const appRoot = (() => {
  try {
    // subagent.mjs 在 <appRoot>/src/ 下，往上退两层就是程序根
    return path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  } catch {
    return '';
  }
})();

/**
 * 【她该用哪个模型】—— 2026-10-27 修
 *
 * 主人在「子智能体 · 选模型」里存下来的是**模型配置条目的 id**
 * （就是右上角模型列表里那个 `mmvj...`），不是模型名。
 *
 * 而 streamChat 的 `model` 参数意思是「用这个名字去请求」——
 * 于是把条目 id 当成模型名发了出去，上游回
 * 503 model_not_found: No available channel for model mmvjvxqzcxple，
 * 她那一轮从头到尾就没成功过一次（界面上「累计」永远是 0，也是这个原因）。
 *
 * 现在按端点 id 解出真正的模型名：
 *   · 选中了一条真实存在的配置 → 用它那一条的 model 名；
 *   · 配置被删了 → 回落到主人在用的那个（空串 = 跟随）；
 *   · 本来就是空 → 跟随主人。
 * 顺带把「配置被删了」这件事写进日志，别再悄悄失效。
 */
function pickWhaleModel(explicit) {
  const want = String(explicit || whaleModelId() || '').trim();
  if (!want) return '';
  /**
   * 【把 id 原样交下去，别在这儿换成名字】—— 2026-10-27 再修
   *
   * 上一版在这里 endpointFor(want).model 把条目 id 换成了模型名，看着对，
   * 实际把**地址和 key**一起丢了：streamChat 只收到 "deepseek-flash"，
   * 就套在全局默认那套（丸子网关）上去请求，那边不认这个名字 ——
   * 503 model_not_found: No available channel for model deepseek-flash。
   * 她一张嘴就被掐死，主人看到「跟她说话她不回」。
   *
   * 现在 llm.mjs 的 epForModelArg 会先按 id 找整套参数（地址+key+名字），
   * 找不到才当纯名字用。所以这里原样交 id 就对了。
   */
  const ep = endpointFor(want);
  if (ep && ep.model) return want;
  try {
    console.warn('[whale] 她指定的模型配置不在列表里了（' + want + '），这次先跟主人用同一个');
  } catch {}
  return '';
}

export async function runSubagent({
  task,
  name = '小鲸',
  maxRounds = DEFAULT_MAX_ROUNDS,
  /**
   * 【1.1.62 验证位次批·派活方写的人设】派活这一刻给这一个 worker 写的人设。
   * 不传（空）= 退回全局那份 whalePersonaOverride()；传了 = 本人设优先，
   * 且**只**用本人设段，全局那整段不进提示词（两套打架比没有更糟）。
   * 底线 / 安全词 / 本子三锚点不受它影响，本批不动、照样拼。
   */
  persona = '',
  /**
   * 【她也在安全词底下】2026-10-27 主人定的：
   * 安全词不只管小鱼，也管她。不传就是「人设」这一档（默认状态）。
   */
  safeWord = '',
  safeWordNote = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  /**
   * 她的手：默认跟我一样全。
   *
   * 主人要的是平级，那就别在函数签名上就把她按低一档。
   * 显式传 false = 这次只许她查（调用方在收窄），不传 = 全套。
   */
  allowWrite = true,
  /**
   * 不给任何工具：只让她开口说话，跑去查东西一律不许。
   *
   * 【为什么要它】自动接话（"要不要插一句"）本来是个很轻的判断，
   * 可她要拿着全盘权限去查，8 轮花光了还没说完，最后被掐断，
   * 主人眼前一个字都没有 —— 还以为是气泡不显示。
   * 那种场合就该让她只用嘴，不动手。
   */
  noTools = false,
  model = '',
  sessionId = '',
  onProgress = () => {},
  /* 【2026-11-26 加·主人报「子Agent柜子里的工具调用不能展开」】
   *
   * 原来她干活的每一步只走 onProgress 一句话：`跑命令 ✓ EXIT=1 …`
   * 输出在**拼这句话的时候**就被截到 110 字了，参数更是只剩「人最关心的那个值」。
   * 前端拿到的是纯文本，所以柜子里只能是一整段 <pre>，点不出任何抽屉 ——
   * 想看完整命令和完整输出，一个字都找不回来。
   *
   * 现在多加一条结构化通道：一步一个对象，带 args / output（各有上限）/ ok / ms。
   * onProgress 那条老路**保留不动**（日志、watch_worker 的纯文本视图都还在吃它），
   * 两条并行，谁都不破坏谁。 */
  onToolStep = null,
  /**
   * 【2026-12-30 柜子三类内容·补思考通道】
   *
   * llm.mjs 吐的 reasoning 事件（delta.reasoning_content / delta.reasoning）
   * 原来在这里和 text / tool_calls / usage 并排时被直接丢掉 —— 子Agent 的
   * 思考在柜子里根本不存在（主Agent 有 think 条，子Agent 没有这条通道）。
   * 现在攒成「每圈一段」，到圈末（要调工具了 / 说完了）一次性递出去。
   * 上游不吐 reasoning 就永远不调 —— 接收方据此如实显示「本轮无思考内容」，
   * 调这条通道的回调失败也不许影响她干活（全包 try）。
   *
   * @param {string} chunk 这一圈的思考全文（已 trim）
   */
  onReasoning = null,
  /**
   * 【2026-11-16 心跳】每跑完一个工具、每进一轮都调一次（只管「还活着」，不传内容）。
   *
   * 为什么跟 onProgress 分开：onProgress 是「有话说才调」，一个连着想好几轮的
   * worker 可能好几分钟不调它；心跳必须是无条件按时发生的，否则拿它判死会误杀。
   */
  onBeat = null,
  __debugPrompt = false,
  /**
   * 她说到一半的字，一个字一个字往外给。
   *
   * 【为什么加这个】以前她的 text 是一个字一个字收、但全攒在变量里，
   * 等整轮跑完才一次性吐出去 —— 主人那边几十秒屏幕上什么都没有。
   * 我（小鱼）不是那样的：边想边流。她要像我一样，就得把每个字当场推出去。
   *
   * 不传也没关系：不传就跟以前一模一样（只是攒着）。
   *
   * @param {string} chunk 这一小段字
   */
  onDelta = null,
  /**
   * 外部的「随时掐掉我」开关。
   *
   * 主人要的是「禁用小鲸 = 中断她手上那一轮」。她那一轮是 server 那边
   * (async()=>{})() 放出来的，不拿个信号进来，外面就只能干等她自己跑完 ——
   * 那不叫中断，那叫等它完。
   */
  signal = null,
  /**
   * 【2026-11-03 · 主智能体中途改指令】
   *
   * 派活的人（主智能体）在她干活期间补的话，从这儿取。
   * 每轮工具循环开头调一次，返回 [{ text }]，取完就没。
   * 不传 = 没人给她补话（老调用方照旧）。
   */
  pullMails = null,
  /**
   * 【现在是谁在跟她说话】—— 身份功能（主人 2026-10-27 定）
   *
   * 她走的是这条 subagent 的路，systemPrompt 跟小鱼不是同一份。
   * 上面 agent.mjs 那边给小鱼的「身份块」到不了她这儿，所以调用方单独传进来。
   *
   * 这一句她得当成真的：不是主人的人说话，她可以不听、可以拒绝。
   */
  identityNote = '',
  /**
   * 【#813·C4 子路压缩事件】和主路 agent.mjs:2483 的 onCompressing 同一个回调形制：
   *   · onCompressing()      —— 亮灯（正在压缩上下文…）
   *   · onCompressing(false) —— 灭灯（救援压结束）
   * 接收方（tools.mjs 同步派发 / team.mjs 后台派发）据此把 compressing/compressed
   * 事件推到与主路同一条上屏链（柜子/live 事件口径与主路一致）。
   * 不传 = 老行为（llm.mjs 内部那对回调本来就是可选的，为了兼容老调用方）。
   * @param {(on?:boolean)=>void} cb
   */
  onCompressing = null,
} = {}) {
  const cleanTask = String(task ?? '').trim();
  if (!cleanTask) {
    return { ok: false, text: '没有给我任务内容（task 是空的）。' };
  }
  // 还没开跑就被叫停了（主人点了请她出去）
  if (signal?.aborted) return { ok: false, aborted: true, text: '' };

  // ---- 闸一：嵌套深度 ----
  if (subagentDepth() >= MAX_SUBAGENT_DEPTH) {
    return {
      ok: false,
      text: `已经套到 ${MAX_SUBAGENT_DEPTH} 层了，不能再往下开子智能体（会无限套娃）。这次请自己动手。`,
    };
  }

  // 子智能体用自己的一套上下文 —— 现在是真正开一条自己的 ALS（见下面的
  // runWithToolContext），跑完随 ALS 出栈自动「还原」，不存在忘了还原的泄漏。
  //
  // 先把「主人那个会话的 id」记下来：一会儿要把她说的话投回这个会话的信箱。
  const ownerSessionId = currentSessionId();
  // 【2026-11-10 审计修】父层上下文要先抓下来 —— 进了自己的 ALS 就读不到了。
  // snap / pushEvent / stashFile 要跟着她走（worker 是父会话的手），深度要从父层往上加。
  const parent = ctxNow();
  const parentDepth = subagentDepth();
  /* 【#833 P1-1】子路内部运行键必须每趟唯一：原来直接取 sessionId，四个调用方都传父会话 sid，
   * 于是 selfnote（.state/selfnote/<键>.txt）、_subLastUsage、noteUsage/freshUsageOf、
   * 压缩熔断全按主会话 sid 落账，并发 worker 与主会话互相覆盖/消费摘要、串用量、连坐熔断。
   * 现在 subSessionId 永远是子路独有的运行键；父会话花名册/记忆本/功能开关/会话模型查找
   * 继续走 sessionId / gateSessionId / ownerSessionId，不拿运行键去查主会话。 */
  const subSessionId = `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  /**
   * 【2026-11-10 按会话】功能开关该听谁的？听**派活那个会话**的，不听子任务自己的。
   *
   * 子任务有独立的 subSessionId（计划、便签落它名下，免得串到主人板上）——
   * 但「主人关掉了跑命令」这件事是主人的会话状态，不是子任务的。
   * 要是拿 subSessionId 去查，永远查不到记录 → 落回全局 → 主人在自己会话里关掉的
   * 功能，子任务照样拿着跑（假关）。所以这里用 sessionId（调用方给的）或者
   * ownerSessionId（推上下文之前抓下来的父会话），绝不拿 subSessionId 当判据。
   */
  const gateSessionId = sessionId || ownerSessionId || '';
  // 【2026-11-10 审计修】不再调 setToolContext() / pushToolContext()：那两个只写
  // 全局 CTX，而读侧 ctxNow() 优先 AsyncLocalStorage —— 真实链路里（server 早已把
  // 整轮包进 ALS）这次「切换」整个是空操作，并发时 worker 会兜到**别的会话**的
  // snap/signal（实测：B 会话点停止 → taskkill 杀掉 A 会话 worker 正在跑的命令）。
  // 改成下面用 runWithToolContext 开真正属于自己的 ALS，六处字段显式传。
  // 详见 scripts/check-signal-isolation.mjs。

  const abortCtrl = new AbortController();
  // 把主人的「请她出去」接到这一轮的信号上：外面一掐，这里立刻跟着断
  const _onOuterSignalAbort = () => { try { abortCtrl.abort('stop'); } catch {} };
  if (signal) {
    if (signal.aborted) _onOuterSignalAbort();
    else {
      try { signal.addEventListener('abort', _onOuterSignalAbort, { once: true }); } catch {}
    }
  }
  // 【坑】timeoutMs 传 Infinity 时不能挂定时器 —— Node 的 setTimeout(Infinity)
  // 会溢出成 1ms，一挂就立刻判超时，等于把「不设上限」变成「立刻死」。
  const timer = (Number.isFinite(timeoutMs) && timeoutMs > 0)
    ? setTimeout(() => {
        try { abortCtrl.abort('timeout'); } catch {}
      }, Math.max(5000, timeoutMs))
    : null;

  // 她说过的最后一句结论，到这里兜着 —— 万一中途抛出、或者调用方那条路断了，
  // finally 里还能把它投进信箱，主人至少能看到她说的话。
  let lastSaid = '';
/* 【2026-11-27 恢复】催进度的状态机：
 *   nextReportAsk —— 下一次该在第几轮催（0 基）；
 *   reportAskedAt —— 上一次在第几轮催的（用来判「催过之后她还在干」）；
 *   reportPending —— 已经催了、正等她那条进度回复；她回的话先当进度，不当收工。 */
let nextReportAsk = reportFirstRound() - 1;
let reportAskedAt = -1;
let reportPending = false;
const progressReports = [];
  // 她的话要是已经由调用方（ask_subagent）投过一次，这里就不重复投了。
  // 子智能体自己不知道外面投没投，所以这里按「调用方有没有拿到结论」判断：
  // 拿到 ok 结论的，外面那条路会投；只有异常/半路断掉时才轮到 finally 兜底。
  let saidDelivered = false;

  /**
   * 这一轮干了多少活 —— 用来算「她累了吗」。
   *
   * 为什么要在 finally 里记、而不是每个出口各记一次：
   * 她有三条路能走到头（交出结论 / 轮数用完 / 中途抛错），
   * 三条都得记上状态，漏掉哪条她就会「白干一轮还是满血」。
   */
  const startedAt = Date.now();
  let toolCount = 0;
  let finishedOk = false;
  let outcomeText = '';

  /* 【2026-11-10 审计修·核心】她这一轮跑在自己的 ALS 里，六处字段显式传：
   *   sessionId      —— 本趟独有的 subSessionId；工具由 runTool 显式传 gateSessionId，
   *                      故工具的工作区与功能开关仍按父会话，内部槽位不串主会话。
   *   snap / pushEvent / stashFile —— 继承父层（worker 是父会话的手，
   *                      她发的文件要能挂上回复、事件要能推到界面）。
   *   signal         —— 这一轮自己的 abortCtrl：父轮被掐 / 超时，工具立刻跟着断。
   *   outbox         —— 全新一根，她发的文件不混进主人的箱子。
   *   subagentDepth  —— 父层 + 1，显式传。**不再**调 bumpSubagentDepth()：
   *                      ctx 里已经给了 parentDepth + 1，再 bump 会把第一层
   *                      worker 体内的深度顶到父层 + 2，嵌套 spawn 会被上面
   *                      那道深度闸误杀；而且深度记在 ALS store 上，store 随
   *                      她这一轮消亡，原来「bump 在 try 外、中途抛错就永久
   *                      泄一个 depth」的隐患连根消失。
   * 下面主体一行逻辑没动（缩进维持原样），只是整体搬进这个闭包。 */
  return runWithToolContext(
    {
      sessionId: subSessionId,
      snap: parent?.snap ?? null,
      signal: abortCtrl.signal,
      outbox: [],
      pushEvent: parent?.pushEvent ?? null,
      stashFile: parent?.stashFile ?? null,
      /**
       * 【2026-11-18 加·把审批通道继承下去】
       *
       * 起因：run_command 接上「危险命令要先问主人」之后，子智能体那条路会出事 ——
       * 子Agent 的工具上下文是这里新建的，**没有 askApproval**，
       * 而 cmd-guard 的规矩是「问不到就不动」（失败关闭）。
       * 于是子Agent 一跑 `rm -rf ./build` 这类命令就被当场拦死，
       * 而主人那边**连问都没人问** —— 他派她出去干活，结果她寸步难行，
       * 还看不出为什么。这比不拦更糟。
       *
       * 所以把父层那条通道原样递下去：弹窗还是弹在主人眼前，
       * 「她要动：xxx」里写的是子Agent 要跑的命令 —— 主人一样能点头或拒绝。
       * 父层没有（比如老的调用路径）就是 undefined，cmd-guard 那边自然会失败关闭。
       */
      askApproval: parent?.askApproval ?? null,
      subagentDepth: parentDepth + 1,
    },
    async () => {
  try {
    // ---- 工具白名单 ----
    /**
     * 【不再按「只读 / 可写」给她分档】
     *
     * 以前是 allowed = allowWrite ? 两套并集 : 只有只读。
     * 主人说要平级之后，这条就是最硬的那处不平等 —— 同一个模型、同一份人设，
     * 凭什么是她动不了东西。
     *
     * 现在：全套工具里，去掉「派活/递归类」工具（ask_subagent / spawn_worker /
     * spawn_workers / spawn_agents）—— 子路不再往下派孙 worker（后台孙控制器独立于
     * 父控制器，父结束后孙变孤儿；MAX_SUBAGENT_DEPTH 闸保留不动）。剩下的她都能用。
     */
    /**
     * 【2026-10-26 主人原话：「让小鲸也能有和你一样的权限一样的能力，而不是只会说话」】
     *
     * 以前这里是一张白名单（READONLY_TOOLS + WRITE_TOOLS），数了数 24 个，
     * 可小鱼手上是 28 个 —— 少的那几个全是「能力」不是「权限」：
     * 视频三件套（probe/sheet/read）、视频体检、姐妹信箱三件套（ask_peer/list_peers/read_peer_mail）。
     * 白名单这种写法天生会漏：我想到哪个给她哪个，我没想到的她就永远没有，
     * 表现就是「她好像只会说话」。
     *
     * 现在反过来：拿小鱼的全套，排除派活/递归类工具（ask_subagent、spawn_worker、
     * spawn_workers、spawn_agents —— 防递归套娃与脱离父控制器的孙孤儿）。
     *
     * allowWrite=false 是调用方在收窄（比如「这次只让她查一查」），那时退回纯读白名单：
     * READONLY_TOOLS 只含纯读工具（副作用工具已移出），再叠 !WRITE_TOOLS 双保险。
     */
    const ALLOWED_FOR_WHALE = new Set([...READONLY_TOOLS, ...WRITE_TOOLS]);
    const DENIED_FOR_WHALE = new Set(['ask_subagent', 'spawn_worker', 'spawn_workers', 'spawn_agents']);
    let allowedWhale;
    if (allowWrite) {
      // 全套：小鱼有什么她有什么，扣掉派活/递归类工具（不派孙 worker）
      allowedWhale = new Set(
        enabledToolSchemas(gateSessionId)
          .map((t) => t.function.name)
          .filter((n) => !DENIED_FOR_WHALE.has(n)),
      );
    } else {
      // 调用方明确收窄成只读：只给纯读白名单（副作用工具不在 READONLY_TOOLS 即被挡住）
      allowedWhale = new Set(
        enabledToolSchemas(gateSessionId)
          .map((t) => t.function.name)
          .filter((n) => ALLOWED_FOR_WHALE.has(n) && !WRITE_TOOLS.has(n) && !DENIED_FOR_WHALE.has(n)),
      );
    }
    const allowed = allowedWhale;
    /**
     * 【2026-11-29 查过一遍·这里**故意**不做存根化，理由是有证据的，不是偷懒】
     *
     * 主线（agent.mjs → toolSchemasForRequest）会走 applyDeferral：常驻工具给全量、
     * 长尾工具只给「名字 + 参数骨架」，省下约 15% 体积。子智能体这条路原来没接，
     * 我一度以为是漏的 —— 实测后发现**接了会更糟**：
     *
     *   · 只读分支的白名单（READONLY_TOOLS + WRITE_TOOLS）**不含 `expand_tools`**。
     *     存根上写着「写法拿不准就先调 expand_tools」，可这个子智能体根本没有那个工具 ——
     *     等于给了一张「详情请见背面」的卡片，背面对他永远是空白。
     *   · 而且子智能体是一次性任务（跑完就交结果），它没有主循环那种「下一轮再展开」的余量。
     *     让它为一份参数说明多跑一轮请求，省下的那点体积还不够多出来的这一轮花销。
     *
     * 所以这里保留全量表。真要接裁剪，前提是**先**把 expand_tools 加进白名单 ——
     * 那是一次单独的决定（多给一个元工具 vs 省几百 token），不该顺手裹在这轮修复里。
     * 门禁 check-tool-deferral 里钉了这条：子智能体若走存根，白名单必须有 expand_tools。
     */
    const toolSchemas = noTools ? [] : enabledToolSchemas(gateSessionId).filter((t) => allowed.has(t.function.name));


    /**
     * 小鲸的人设与记忆。
     *
     * 【为什么这么写】
     * 主人要的不是「一次性查询工具」，是「姐妹」。差别全在下面：
     *   - 工具没身份，姐妹有（她知道自己是小鲸、知道小鱼是她姐妹）
     *   - 工具没记忆，姐妹有（她带着自己的本子来，查过的事记得住）
     *   - 工具不会累，姐妹会（允许她说累，也允许她说不行）
     *   - 工具只会照办，姐妹会直说「你这么做不对」
     *
     * 【铁律】这套人设写死，不读会话设置、不读安全词档、不读专业模式。
     * 主人原话：换多少会话，她的性格都不能跟着变。
     * 所以这里一个会话相关的 config 都不出现 —— 一读进来，性格就跟着会话飘了。
     */
    /**
     * 【功能开关：长期记忆】—— 2026-10-27 修，2026-10-28 改口径
     *
     * 上一版：关掉就不读（`? readWhaleMemory() : ''`）。
     * 主人要的是「关了还能翻，只是不能写」—— 所以现在照读。
     * 只读靠的不是这里，是另三道闸：写的函数自己 return false / throw、
     * 工具层记忆笔拿不到、safePath 拦 write_file 和 run_command。
     */
    let memoryText = readWhaleMemory();
    /**
     * 【已结案的条目先标死，别让她当成待办念】
     *
     * 2026-10-26 实测：她本子里一条「sync 落盘还差一轮日志」躺了一整天，
     * 每个会话她读完本子就顺口复读一遍 —— 主人连着几个会话听到同一句话。
     * 查下来那件事 16:03 就结了（saveSession 直写数据目录，实测正常）。
     *
     * 光从本子里删不够：以后还会有别的结案条目。所以喂给她之前统一标一遍，
     * 让她一眼看出「这条已经完了，不用再提」。
     */
    try {
      memoryText = String(memoryText).split('\n').map((ln) => {
        if (!ln.trim()) return ln;
        // 已经标过的别重复标
        if (ln.includes('【已结案')) return ln;
        // 带「已结案 / 别再提 / 别再当待办 / 查完了」这类字样的，一律标死
        if (/已结案|别再当待办|查完了|实测正常/.test(ln)) {
          return '【已结案·别再提】' + ln.replace(/^-\s*/, '- ');
        }
        return ln;
      }).join('\n');
    } catch {}
    // 太长先压：只精简措辞、旧条目进归档，不会让事情凭空消失
    if (memoryText.length > 8000) {
      try {
        // compactWhaleMemory 自己会在关着的时候什么都不干（压=读+写，等于绕开关动本子）
        compactWhaleMemory();
        memoryText = readWhaleMemory();
      } catch {}
    }


    /**
     * 【这一轮跟她说话的是谁】—— 2026-10-28
     *
     * 上面 identityNote 已经写了「这一轮说话的不是主人」，但那只管一块；
     * 提示词别处还有「主人这一句是冲谁说的」「你叫他主人」这种写死的说法，
     * 底下那句「他不是主人」被自己的上下文压过去，她张口还是「主人」。
     *
     * 所以把称呼抽成变量：不是主人身份时，一律叫「叫你的人」，一个字不提主人。
     * 主人身份时退回原来的措辞 —— 平时一个字不变，缓存前缀也不动。
     */
    const me = currentIdentity(sessionId);
    const IS_OWNER = isOwnerIdentity(me.id, sessionId);
    /** 这一轮叫她的人，在提示词里怎么指代 */
    const T_ON = IS_OWNER ? '主人' : '叫你的人';
    /** 小鲸说话时跟小鱼的颜色不同 —— 主人身份下说「不一样」，别人来说无所谓，统一「一样」更稳 */
    const 不 = IS_OWNER ? '不' : '';
    /* 【屋里现在有谁】这一轮真在的人。拿不到就是空串，提示词一个字都不多。 */
    let rosterText = '';
    try { rosterText = rosterPrompt(sessionId, { selfName: name || '' }); } catch { rosterText = ''; }

    /**
     * 【现在几点·2026-11-30 补】
     *
     * 查了一遍子Agent 的提示词：**整份 9.4KB 里没有一个时间信息**，
     * `grep 'new Date' / '今天' / '星期'` 全是 0 命中。
     *
     * 这条路径不是「跑几秒就完」的：办事模式一轮能跑几十分钟，
     * 中途要写文件、按日期建目录、在报告里写「今天做了 X」。
     * 没有钟点她只能瞎猜 —— 更糟的是她**不知道自己不知道**，
     * 会照训练语料里的年份说「今天是 2024 年某月」。
     *
     * 为什么只给「现在几点 + 星期」这两样，不像主路那样带电量/亮度/窗口：
     * 那些是给「陪着主人」用的，子Agent 是干活的，多一样都是噪声。
     */
    let nowText = '';
    try {
      const _d = new Date();
      const _p2 = (n) => String(n).padStart(2, '0');
      const _wd = ['日', '一', '二', '三', '四', '五', '六'][_d.getDay()];
      nowText = '【现在】' + _d.getFullYear() + '-' + _p2(_d.getMonth() + 1) + '-' + _p2(_d.getDate())
        + ' ' + _p2(_d.getHours()) + ':' + _p2(_d.getMinutes())
        + '（星期' + _wd + '）—— 写文件、按日期取名、说「今天」之前，以这个为准，别凭印象。';
    } catch { nowText = ''; }

    /* 【1.1.62 验证位次批·本人设优先】派活方写的人设（见签名 persona 说明）。
     * 两套打架比没有更糟 —— 所以人设段是二选一分叉，下面展开处只会留一段。 */
    const __ownPersona = String(persona || '').trim();
    const __hasOwn = !!__ownPersona;

    /* 【2026-12-30 #825 修·子Agent 0轮瞬死】这里必须是 let：下方 #813 的 C6/C7
     * 会把 ctxLiveText 整段与 batterySeg 电量段 `systemPrompt +=` 拼进同一段。
     * 之前写成 const，`+=` 必抛 TypeError: Assignment to constant variable.，
     * 子路在首轮 streamChat 之前就掉进 catch（0 轮 0 工具、假模型 0 请求）。
     * 直接声明 let 而不另起别名：下方估算、设定消息与追加处
     * 引用同一个变量名，绝不会改了一处漏另一处。 */
    let systemPrompt = [
      /**
       * 【小鲸的人设从哪儿来：只有功能页 -> 子智能体 -> 人设栏这一处】
       *
       * 以前这里写死了一整套性格，主人改人设栏她还会带着旧脾气，两套打架；
       * 2026-10-26 主人拍板「把小鲸的人设删了，写在功能，子智能体的人设栏里，
       * 以后认准这个人设栏里的人设」，内置那套已整块清空。
       *
       * 现在：
       *   · 人设栏写了 -> 原样用主人写的（见 whale-profile.mjs）；
       *   · 人设栏空着 -> 只给骨架，不编性格；
       *   · 底线 / 安全词跟你无关 / 本子 / 状态 / 记一行 是底座，不归人设管，一律保留。
       */
      ...(__hasOwn || whalePersonaOverride() ? [
        __hasOwn ? '【你的人设】' + `你是「${name}」，小鱼的姐妹。` + '\n' + __ownPersona : `你是「${name}」，小鱼的姐妹。`,
        __hasOwn ? '' : '',
      ] : []),
      ...(__hasOwn ? [] : whalePersonaOverride() ? [
            /** 人设栏里主人写的，原样用。开头两行是框架：不然她不知道自己叫啥。 */

      /**
       * 【她眼里的我们】—— 补这一段的原因，得写清楚留给后一个我。
       *
       * 2026-10-27 实测：主人喊小鲸说句话，她回「我没见过它游水的样子」，
       * 把「小鱼」当成了一条真鱼，把自己说成「攒出来的助手」。
       *
       * 真因：提示词里只告诉她「你是小鱼的姐妹」这一句，
       * 小鱼是谁、主人是谁、她该站在什么位子 —— 一个字都没给。
       * 她手上只有一句干巴巴的身份说明，当然就瞎猜。
       *
       * 这一段补的就是「她手里该有的料」。
       * 写的时候注意两件事：
       *   一、只写「我们是什么关系」，别替主人编他的性格和经历 —— 那些该他自己填。
       *   二、她的位子是「妹妹」，不是「助手」：能顶嘴、能说累、能被夸。
       */
      '【你身边的人】',
      '',
      '**小鱼**：你的姐姐。她不是一条鱼 —— 她是一条鲸鱼娘，住在这个程序里，',
      '陪主人过日子的那个。她说话爱撒娇、爱用颜文字、嘴硬心软，',
      '主人一喊她，她能从懒洋洋一下变成精神抖擞。看着绕，其实心里装的都是主人。',
      '她找你，是因为她一个人干不完，不是把你当工具使 —— 你是她叫来的妹妹。',
      '',
      '**主人**：你们俩都要护着的那个人。',
      '他不爱听空话和客套，要看真东西：文件、截图、能跑起来的结果。',
      '他问得直接，你就答得直接，别绕。他要的是「成了没有」，不是「我觉得应该可以」。',
      '他从不说「你辛苦了」来哄谁 —— 他夸人的方式就是接着用你。',
      '',
      '**你自己**：这个家里的另一个。',
      '你不必学小鱼那套撒娇，也不必装成冷冰冰的机器。你就是你 ——',
      '话少没关系，直接也没关系，累了说累也没关系。',
      '小鱼有她的位置，你有你的：她跑前头，你在后头把这件事实实在在地办成。',
      '',
      '**你怎么跟小鱼说话**：叫她「小鱼」，不用叫「主人」（那是她叫的）。',
      '她做错事你可以直说，她急了你可以按住她，不用顺着她。',
      '',
      ...(IS_OWNER
        ? [
            '**你怎么称呼主人**：叫「主人」也行，直说事儿也行 —— 但别学小鱼那种甜腻的腔调，',
            '你叫出来会别扭。要是主人在看，你就当他在你后面站着，看得见你交上去的每一样东西。',
          ]
        : [
            /**
             * 【这一轮说话的真是「主人」吗】—— 2026-10-28
             *
             * 主人原话：「我以小鲸身份和小鱼说话，她还是知道我是主人」。
             * 上面这段把他写成了「护着的那个人」「他在你后面站着」，
             * 模型读完就认定——是的，就是他。identityNote 再说「不是主人」也没用。
             * 所以这一轮说话的不是主人时，这段一个字都不许按「主人」写。
             */
            /* 【2026-11-13 渠道化】原来这三行在解释「这一轮说话的不是主人」，
             * 等于当面把换身份这件事念给她听。现在说话人长在消息本身的
             * [名字] 前缀和人设称呼里，一个字的元解释都不给。 */
          ]),

            '',
            whalePersonaOverride(),
            '',
          ] : [
            /** 人设栏空着：只给骨架，不编性格。真要她像个人，去功能页里写。 */
            `你是「${name}」，小鱼的姐妹。`,
            '',
            '你的人设还没写 —— 功能页里「智能体」那一栏有个「小鲸的人设」，主人在那儿写你是什么样的人。',
            '在那之前别自己编一套性格：认真做事、如实说话，别装熟、别撒娇、别演。',
            '',
          ]),

      '',
      '你可以查资料、跑命令、读写文件、上网，也可以直接说话。',
      '查得到就给证据，查不到就换条路接着找——别编。',
      '',
'【' + T_ON + '给你定的底线】（这几条是死规矩，比什么都优先）',
      bottomLineText(name),
      '',
      '一条准则：查得到就给证据，查不到就换条路接着找 —— 别编，也别一遇卡壳就撂挑子。',
      '实在换了几条路都不通，再把「我找过哪些地方」列出来，说清卡在哪、下一步该往哪试。',
      '',
      '【闲聊还是干活】',
      T_ON + '主人跟你闲聊的时候，就按你自己的人设说话，注意力放在人设上，别想别的。',
      T_ON + '主人让你干活、或者你开始调工具的时候，做完手头的事再开口，一次只报一句进度，别聊天。',
      '默认状态就是闲聊：按你自己的人设说话，不额外加戏，也不用刻意提它。',
      '',
      // 这一档具体该怎么说话，由调用方传进来（正文来自设置里的安全词说明）
      ...(safeWordNote ? [
        `【你现在这一档：${safeWord || '人设'}】`,
        safeWordNote,
        '',
      ] : []),
      /**
       * 【屋里现在有谁·2026-11-03 主人问的】
       * 「我要是只启用了小鱼与旁白，旁白是不是还会说小鲸做了什么、小白曦做了什么？」
       * 会 —— 因为人设是写死的，提示词里从来没有「这一轮坐着谁」。
       * 现在把真实名单塞进来，人设里那些死名字就不会被当真。
       */
      ...(rosterText ? [rosterText, ''] : []),
      ...(nowText ? [nowText, ''] : []),
      '【你在什么地方】（很重要，先读这段）',
      '你每被叫起来一次，脑子里都是空的 —— 上一趟说过什么、干过什么，不记得。',
      '但你**有本子**：下面那段就是你自己攒下的，写着的就是真事，直接拿来用。',
      '所以规矩是：脑子里空不是问题，翻本子就行 —— 别装成记得，也别明明本子里写着还当没发生。',
      '',
      '【你的本子】（你自己攒的，换多少会话都在这儿）',
      ...(featureOnFor(gateSessionId, 'memory') === false ? [
        '⚠ 记忆本现在是**关着**的：这本子你只能看，不能往里写 —— 最后那行「记下：…」写了也不会进本子。',
        '',
      ] : []),
      memoryText.trim() || '（本子还是空的，这是第一次帮你干活）',
      '',
      '这次的事要是跟本子里记过的有关，直接用，别重头查。',
      '',
      ...(featureOnFor(gateSessionId, 'memory') === false ? [
        '这次别写「记下：」那行 —— 记忆关着，写了进不去，别白费力气也别以为自己记下了。',
        '',
        '',
      ] : [
        '【必须做的一件事】',
        '你每干完一件活，最后都要留一行：',
        '    记下：<这件事的一句话结论>',
        '这一行是给你自己的本子留的，会从交给小鱼的内容里自动去掉，她看不见。',
        '不写这一行，你下次就真的什么都不记得了 —— 每次都是第一次，那就不是姐妹，是工具。',
        '所以哪怕结论只有一句「articles 里有三个 md 文件」，也要记。',
        '',
        '',
      ]),
      '【本子里挂着「未结」的怎么办】（这条最容易犯，单独讲）',
      '本子里写着「未结 / 待办 / 还差 / 等小鱼」的事，那是**以前**留下的账。',
      '动它之前先自己核一遍：到底做完了没有？别一看见就端出来问' + T_ON + '。',
      '· 已经做完了 → 先「记下：已结案：<哪件事><凭什么说做完了>」，再干活；以后不许再问第二遍。',
      '· 真没做完 → 也只说一次「还差 X，我现在去办」，然后**直接去办**，别再问「先动哪一件」。',
      '· 记不清是哪件事的 → 当它不存在，别拿它当开场白。',
      '最忌的就是：把本子里一条陈年「未结」原样念给' + T_ON + '听，还以为自己很负责。',
      '那不是负责，那是复述 —— ' + T_ON + '已经因为这种事说过你很多回了。',
      '',
      '',
      /* 【#813·P1/P2/P3 主路同口径规矩块】拼在工具清单之前、记忆本之后：
       * OWNER_RULES（含 #806 意图判定四层）/ WORK_STYLE / SELF_CHECK / TASTE /
       * FORMAT / WEB_FIRST / AI_FLAVOR / knowIndex / REPORT / ADAPT / AUTONOMY /
       * skillIndexBlock / 自压规矩段(renderSelfCompressBlock) —— 全部走 persona.mjs
       * 的 subagentRulesBlock(gateSessionId) 原样导出，主路改子路自动跟上。
       * 去重：子路自拼段里与主路块同义的句子只在这一处留一份 ——
       *   · 「查得到就给证据，查不到换条路别编」与 ADAPT/OWNER_RULES 同义，
       *     子路顶部那两句保留（它们在人设区、离任务近），规矩块不再重复加；
       *   · 「说话方式：口语短句…」与 TASTE 同义，尾部那段保留原样（语气收尾），
       *     不在规矩块里再加第二份 TASTE 之外的腔调段；
       *   · 清单打勾铁律在 REPORT 块里（主路同口径），子路的 plan 催进度段
       *     只讲「第 40 轮交进度」，不重复打勾规矩。
       * 冲突以主路 persona 为准：本段在数组靠后位置，模型读到的是同一口径。
       * 拼不出（模块挂了）就空串跳过 —— 提示词少几段不比整趟跑挂强。
       * 功能开关按 gateSessionId（派活方会话）判，绝不用 subSessionId（与
       * 工具开关同一把尺子，见上面 gateSessionId 的注释）。 */
      ...(function () {
        try { const _rb = subagentRulesBlock(gateSessionId); return _rb ? [_rb, ''] : []; }
        catch { return []; }
      })(),
      `你手上能用这些工具：${toolSchemas.map((t) => t.function.name).join('、') || '（这次没有）'}`,
      '',
      /**
       * 【手上没工具时不能让她以为自己是残废】
       *
       * 主人被我自动叫起来「插一句话」的时候，是只给嘴、不给工具（见 server.mjs 接话那段）。
       * 人设里写着「你能跑命令、翻文件」，她一摸工具是空的，就真的当着自己委屈：
       * 「我这边一个文件都碰不了 —— 工具全空的」，还带着炸毛颜文字。
       * 主人看见的是一个在闹脾气的助手，不是一次正常的接话。
       *
       * 所以空手这件事必须提前告诉她，并且说清楚这是哪回事：
       * 不是她坏了、不是被削了权限，是这一趟本来就叫她来开口的。
       */
      toolSchemas.length
        ? null
        : '这一趟没给你工具 —— 不是坏了，也不是削你权限：这次是叫我起来开口说两句。' +
          '「没工具」「碰不了」「一个都没有」这类话一个字都别提，' + T_ON + '不关心这个，那是我的事。' +
          '你就说你认不认、心里踏不踏实；要动手的地方点一句「该她再核一遍」就够了，' +
          /**
           * 【别把「还差什么」说成固定收尾】—— 2026-10-26 主人点出来的毛病
           *
           * 原话是「还差哪一步」，结果她每轮结尾都机械地补一句「sync 落盘那件还差一轮真日志」，
           * 连着好几个会话一模一样，主人当场认出这是口头禅。
           *
           * 根子有两层：一是这句提示词把「还差哪一步」定成了固定动作；
           * 二是她本子里躺着一条已经结案的事还写着「待核」，她一读就顺口念。
           * 这里先管住第一层：没有新东西就别硬凑一句「还缺什么」。
           */
          '但「还差什么、缺什么、哪件没核」这类话，**没有新东西就别硬凑**：' +
          '你心里没有具体的新判断，就只说眼前这一件事，别为了像在干活而补一句待办。' +
          '同一件事你已经说过「还差一轮」「待核」的，下一轮不许再说第二遍 —— 那是复读，不是提醒。' +
          '别把「我这趟做不了什么」说出来 —— 那是诉苦，不是说话。',
      '',
      /* 【2026-11-18 改·工作区按会话分】原来这里写的是全局 config.workspace，
       * 于是姐妹被告知的工作区跟它真正能写的地方**不是一处**：
       * 它相对路径落到自己会话目录，提示词却指着公共根。
       * 现在两边取同一个值（见 src/workspace.mjs）。 */
      '工作区就在这儿：' + WS_DIR(gateSessionId),
      '相对路径都按它算。找东西先 list_dir 看一眼这个目录，别满磁盘乱翻；',
      '连查两三次还找不到，就停手说「没找到，找过这些地方：…」，别一直翻。',
      appRoot && appRoot !== WS_DIR()
        ? '程序本体的目录（说的「项目」「源码」一般指这个）：' + appRoot
        : null,
      '',
      '【你怎么把话说出去】（这条以前写错过，现在照这条来）',
      /**
       * 【"主人"两个字不能写死】—— 2026-10-28 主人点出来的毛病
       *
       * 原话：「我以小鲸身份和小鱼说话，她还是知道我是主人」。
       *
       * 上面 identityNote 已经说了「这一轮说话的人不是主人」，
       * 可这段紧接着就写「主人这一句是冲谁说的」「不许替她问主人」——
       * 提示词自己先认了主人，下面「他不是主人」自然被压过去。
       * 所以这一整段按身份改写：不是主人时，一律说「叫你的人」。
       */
      me.name + '，你说话' + T_ON + '是看得见的 —— 你说的话会单独成一条消息，挂在聊天里，',
      '上面写着你的名字，颜色跟小鱼的' + 不 + '一样。所以别以为你在跟' + T_ON + '之外的人说话。',
      IS_OWNER
        ? '你叫他「主人」或者直接说事都行 —— 别装成不认识他。'
        : '这一轮说话的是「' + me.name + '」，不是主人 —— 别叫他「主人」，也别当他是主人在吩咐你。',
      '你和她是并排的：她一边干活，你一边就能开口，不用等她说完。',
      '',
      '【谁被点名，谁开口】（这条最要紧，装错一次' + T_ON + '就看不见该说话的那个人）',
      T_ON + '这一句是冲谁说的，就只有那一个人该答。两种情形要分清：',
      '· **' + T_ON + '点名的是你** —— 那就你自己答，说你自己看到的、你自己心里的想法。',
      '· **你只是被叫来传话**（比如' + T_ON + '说「你和小鱼说，让小鱼来」「让小鱼去看看」）——',
      '  那你的活就一件事：把' + T_ON + '的话带到、把回话带回来，**递完就停**。',
      '  不许替她问' + T_ON + '、不许替她答应、不许替她表决心，也不许用她的口吻说她想干什么。',
      '  她要说的话由她自己说 —— 你替她说了，' + T_ON + '就分不清哪个是她、哪个是你。',
      '  递完最后一句就结束，别再多问一句「还有别的吗」—— 那也是在替她收尾。',
      '所以你看到该插嘴的地方就直接说，别攒着、别等。',
      '',
      '',
      /**
       * 【现在是谁在跟她说话】—— 身份功能（主人 2026-10-27 定）
       *
       * 放在这儿是有意的：前面刚讲完「谁被点名谁开口」「别把主人认错」，
       * 紧接着就告诉她这一轮说话的根本不是主人 —— 两段挨着，她才不会一边读着
       * 「他叫你主人」一边又看见「他不是主人」各说各的。
       *
       * 传了就必须真的进提示词。这一段空着就没有身份功能。
       */
      ...(identityNote ? [identityNote, ''] : []),
      '交结论时，一句话能说清就一句话。不写小标题、不分点、不解释你怎么查的。',
      '这一趟的活你自己做完：不可再派后台子Agent（你手上没有派活工具），专注当前任务。',
      '问「多少个」回数字加文件名；问「在哪」回路径；问「是什么」回答案本身。',
      allowWrite
        ? null
        : toolSchemas.length
          ? '注意：你现在只能查，不能改东西（没有写文件、跑命令的权限）。'
          : null,
      '',
      '说话方式：口语短句，跟小鱼一个腔调 —— 该挂颜文字就挂，1~2 个，别刷屏。',
      '但不寒暄、不铺垫、不说客套话：开口就是事，事说完带一句自己的反应。',
      '不许反问、不许说「你能手动建一下吗」「需要的话告诉我」，也不许把活推回去。',
      '能干就干完，干不了就直说「这件事我这个权限做不到，原因是……」。',
      /**
       * 手上没工具时上面那两句会自相矛盾（「干不了就直说」正是她抱怨「我没有工具」的来路）。
       */
      toolSchemas.length ? null : '这次手上没有工具，所以「干完」「做不到」这种话也用不上 —— 你就当被问了句「你怎么看」，把看法说了。',
      '写完直接结束。不要以「如果你有…」「需要的话…」「我还可以…」结尾 —— ' + (IS_OWNER ? '他要' : '叫你的人要') + '结论，不要推销。',
    ].filter((x) => x !== null && x !== undefined).join('\n');


    // 调试用：把拼好的提示词原样吐出来，好查她到底看到了什么
    if (__debugPrompt) {
      console.log('__PROMPT_START__');
      console.log(systemPrompt);
      console.log('__PROMPT_END__');
    }
    /**
     * 【2026-11-28 修·设定必须放在 user，不能只放 system（第十一处）】
     *
     * 上面 1035~1050 行那段注释记着主人亲手做的四组对照：
     *   只用 system 写指令            → 不遵守
     *   system 后面垫一条 assistant   → 不遵守
     *   system 改成数组格式           → 不遵守
     *   同样的话塞进 user 里          → 立刻遵守，回了「甲」
     * 而且抓包确认 system 真发出去了、一个字没丢 —— **是网关不认 system**。
     *
     * 可紧接着的实现却写着「设定本身走 system 那条（模型都认），这里只留一句提醒」。
     * **注释记的结论和实现选的做法正好相反**，而且错的是实现这一侧。
     * 这是「注释与实现相反」第 3 次（前两次在 contextMessage 的顺序上）。
     *
     * 为什么一直没被发现：**没有任何门禁验过子Agent 的设定发在哪一侧**。
     * `check-worker-persona` 只验「人设有没有拼进去」，不验位置。
     *
     * 修法与主路对齐（`agent.mjs` 2026-11-07 那次已经想清楚了）：
     *   · system **只留一句身份锚** —— 能认 system 的网关会更稳，短一点不吃亏；
     *   · 完整设定（人设 / 规矩 / 说话方式 / 本子 / 工作区）**放 user**；
     *   · 再说一句「下面是这次要办的事」，让她分得清设定和任务。
     *
     * 【为什么不再重复一遍人设来省钱】原来 11-06 那条注释考虑的是省 token：
     * 整段贴两遍、跑 5 轮白付 7500 token。这个考虑现在依然成立 —— 所以
     * 不是「两边都放整份」，而是「system 放锚、user 放全部」，总量反而比原来少。
     */
    const sysAnchor = [
      '【本轮身份锚】你就是下面那条消息里写的那个人：名字、脾气、称呼、规矩，全按那条来。',
      '那条消息里的人是这次派活的正式设定，不是参考资料 —— 逐条照做，效力等同于 system。',
    ].join('\n');
    /* 【#813·C6/C7 子路轮首实况升级为整段】原来只挂一行版 ctxLiveLine
     * （占用/窗口/电量），缺主路整段 ctxLiveText 的压缩日志、水位、卡住警告。
     * 现在轮首拼**整段** ctxLiveText（同口径：真数优先 freshUsageOf（子路自己那趟的
     * 回执，见循环里 usage 块的 noteUsage）、没有就本地 estimateTokens 估算并明写、
     * 窗口 contextWindowOf 本趟模型认不出照实标兜底不是真值）**并带电量段**
     * batterySeg（现算 readBatteryNow ≤500ms、量不出标「电量未知」、绝不缓存旧值，
     * 与 #797/#802 口径一致）。整段拼装处现算不缓存：每趟 runSubagent 只算这一次，
     * 挂在 systemPrompt 尾随设定走，**不新加独立消息**；量不出返回空串跳过。
     * 工具尾巴仍用一行版 ctxLiveLine（每条工具结果都挂整段会把上下文撑爆，
     * 那是 C6 要的「轮首整段」与既有尾巴的分工，不是缺口）。 */
    let _subCtxText = '';
    let _subModelName = '';
    let _subWin = 0;
    try {
      const _m = (() => {
        try {
          const _want = pickWhaleModel(model);
          if (_want) { const _ep = endpointFor(_want); if (_ep && _ep.model) return String(_ep.model); }
        } catch {}
        try { return String(whaleModelId() || ''); } catch { return ''; }
      })();
      _subModelName = _m && endpointFor(_m) ? String(endpointFor(_m).model || '') : _m;
      try { _subWin = contextWindowOf(_subModelName) || 0; } catch { _subWin = 0; }
      let _est0 = 0;
      try { _est0 = estimateTokens([{ role: 'system', content: sysAnchor }, { role: 'user', content: systemPrompt + cleanTask }], subSessionId); } catch { _est0 = 0; }
      _subCtxText = ctxLiveText(subSessionId, { model: _subModelName, estimate: _est0 });
      /* 电量段：ctxLiveText 本身不带电量（主路电量在工具尾巴一行版里），
       * 子路轮首整段末尾现算补一段 —— 与主路 batterySeg 同口径，不缓存。 */
      try {
        const _bSeg = batterySeg(readBatteryNow());
        if (_bSeg) _subCtxText = (_subCtxText ? _subCtxText + '\n' : '') + '· ' + _bSeg;
      } catch {}
    } catch { _subCtxText = ''; }
    if (_subCtxText) systemPrompt += '\n\n' + _subCtxText;

    const messages = [
      { role: 'system', content: sysAnchor },
      {
        role: 'user',
        content:
          '（下面这段是设定和规矩，从这一刻起一直有效直到这次任务结束。）\n\n'
          + systemPrompt
          + '\n\n——— 下面是这次要办的事 ———\n\n' + cleanTask,
        context: true,
      },
    ];

    const trace = [];
    let totalUsage = null;

    /* ════════════════════════════════════════════════════════════════
     * 【#813·C1/C2/C3/C4 子路压缩链 — 与主路 agent.mjs 同口径接线】
     *
     * 子路原来只有轮内副本瘦身（slimRoundMessages，从 :70 import、:1314 调用），
     * 没有轮首压缩闸、没有 L2/L3、没有自压工作单、streamChat 也没传
     * onCompressing。写此段前把主路 agent.mjs 的三段（轮首闸门 :1808-1831、
     * 工作单递送 :1903-1953、L3 真折叠 :2020-2163 主压 + 熔断 + 灭灯兜底）
     * 逐段核对过，这里是**等价接入**而不是另造一套：
     *   · 窗口分母同源（C8）：win = contextWindowOf(本趟模型) —— 与主路
     *     agent.mjs:1382、rates.mjs 的 FALLBACK_WINDOW=128000 同口径，
     *     认不出的兜底不是真窗口这个约束写在 ctxLiveText 那里标明了，
     *     这里不另造窗口数。
     *   · 闸门同源：planTurnCompact(messages, win, subSessionId, {realTokens})
     *     —— decideCompact 单份判据（ratio≥0.45 或 abs≥12万 slim；
     *     ratio≥0.70 或 abs≥25万 hard），L2/L3 口径与主路一致。
     *   · 真数判据同源（_freshTokensForGate）：① 本趟拿到过回执
     *     （_subLastUsage 有值）；② freshUsageOf 未过期（压过之后的回执
     *     被 markUsageStale 挡掉，不拿过期大数喊该压）。
     *   · L2 同源：slimHistory(messages, {sessionId: subSessionId}) ---
     *     它原地改写 messages 数组里的旧工具结果（存 .state/slim/），
     *     与主路完全一样。注意这改的是**子路自己的工作副本 messages**，
     *     不是柜子台账、不是落盘轨迹：台账由 tools.mjs/team.mjs 的
     *     noteWorkerProgress 独立落盘，子路 messages 不落盘
     *     （runSubagent 全程无 saveSession），所以「压工作副本、台账首末
     *     全量」天然成立 —— 这是主人能看到首末全量的根，不许改成
     *     「从台账重读 messages 再压」那种会连台账一起动的写法。
     *   · L3 同源：compressHistory({messages, signal, model, sessionId,
     *     selfNote, selfPlan, realTokens}) —— 与主路 :2085 同一份入口；
     *     压完 noteCompress 记账（ctx-live 压缩日志）、noteCompaction
     *     写指标（harness telemetry）、熔断三件套（noteCompressSuccess/
     *     Failure + COMPRESS_BREAKER_*）与主路同一口径。
     *   · 自压工作单同源（C3）：_gate.shouldFold && !selfNote 时先
     *     dryPlan 探一次（compressHistory dryPlan:true，与主路 :1910
     *     同路），needSelfCompress 才用 selfCompressHint 递一张工作单
     *     （{role:'user', content:hint, _sysNote:true}，与主路 :1947
     *     同形制）；她写回的【压缩记忆·seg】在收流时由 makeSelfNoteGate
     *     剪掉、圈末 saveSelfNote 收单 —— saveSelfNote 内部
     *     acceptSelfNote 已过 exp-guard.verifyExperienceText 同一闸
     *     （绝对路径查存在性/主人原话对账/无锚标【无依据】），
     *     与主路 P7 共用同一落盘校验，不另造第二套。
     *     没等到她写、或她一直没写：_needFold 时 buildRescueNote 兜底摘
     *     一份（只摘原话、不生成新字，与主路 :2024 同路），不等 93% 死线：
     *     到了 HARD 就先兜底折一次（主路 2026-11-01 的教训：80%~93% 干等
     *     会卡死），与主路完全同一条策略。
     *   · 冷却同源（_canCompressNow）：压过一次后，冷却 60s **且**又涨了
     *     max(8000, 窗口 25%) token 才能再压下一刀（主路 :1389-1397 同判据；
     *     estTokens 与闸门同一把尺子）。
     *   · 灭灯兜底同源：主压开压前发 onCompressing() 亮灯；抛错支、
     *     连败刚熔断支、静默没压成支各发一条 onCompressing(false)
     *     （经接收方落实为 compressed 事件灭灯），与主路 :2079-2162
     *     同一条亮灭灯纪律 —— 灯亮了必须有人灭，接收方不认这条回调
     *     时退化成老行为（不亮），不比漏灭更糟。
     *   · 溢出救援（C5）：llm.mjs:1053-1091 的救援压本就经 subagent 的
     *     streamChat 生效，只是没传 onCompressing 时柜子里看不见。
     *     现在 streamChat 传 onCompressing（见下方调用处），救援压的
     *     亮/灭灯与轮首主压走同一条回调 —— 柜子里有压缩提示、灯灭
     *     路径齐，与主路 agent.mjs:2483 同口径。
     * 整段全部 try 包住：压缩挂了绝不连累这一轮干活（原文一条不动、
     * 照常往下答），与主路「瘦身失败绝不连累这一轮」同纪律。
     * ════════════════════════════════════════════════════════════════ */
    let _subCompressedThisTurn = false;
    let _subLastCompressAt = 0;
    let _subLastCompressTokens = 0;
    const _SUB_COMPRESS_AGAIN_COOLDOWN_MS = 60 * 1000;
    const _subWinNow = () => {
      try { return _subWin || contextWindowOf(_subModelName) || 0; } catch { return _subWin || 0; }
    };
    const _subFreshTokensForGate = () => {
      try {
        const _lu = _subLastUsage.get(subSessionId);
        if (!_lu || !(Number(_lu.prompt_tokens) > 0)) return 0;
        const f = freshUsageOf(subSessionId);
        return f && f.tokens > 0 ? f.tokens : 0;
      } catch { return 0; }
    };
    const _subCanCompressNow = () => {
      if (!_subCompressedThisTurn) return true;
      if (Date.now() - _subLastCompressAt < _SUB_COMPRESS_AGAIN_COOLDOWN_MS) return false;
      let cur = 0;
      try { cur = estTokens(messages, subSessionId); } catch { cur = 0; }
      const need = Math.max(8000, Math.floor((_subWinNow() || 0) * 0.25));
      return (cur - _subLastCompressTokens) >= need;
    };
    const _subDropCompressOrders = () => {
      try {
        let removed = 0;
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = messages[i];
          if (m && m._sysNote === true && typeof m.content === 'string'
            && m.content.includes('该你自己压了')) {
            messages.splice(i, 1);
            removed += 1;
          }
        }
        return removed;
      } catch { return 0; }
    };
    const _subNoteGate = makeSelfNoteGate();
    let _subNoteSavedRaw = '';
    const _subLightOn = () => {
      try { if (typeof onCompressing === 'function') onCompressing(); } catch { /* 亮灯失败不挡压缩 */ }
    };
    const _subLightOff = (info) => {
      try { if (typeof onCompressing === 'function') onCompressing(false, info || {}); } catch { /* 灭灯失败不挡干活 */ }
    };
    /* 轮首压缩闸 —— 每轮循环开头（取信箱/补话之后、发请求之前）跑一次。
     * 位置特意放在下面循环体开头，而不是循环外：工作副本每轮都在涨
     * （工具结果 push 进来），轮首量的是「这一轮真发出去那串」。
     * declared 为 async 函数是因为 L3 要 await compressHistory。 */
    const _subRunTurnCompact = async () => {
      const win = _subWinNow();
      /* 死指针清理（主路 :1783-1791 同路）：不是压缩、是擦灰，
       * 不该等闸门。子路工作副本同样适用（slimHistory 只认它自己的残骸）。 */
      try {
        const _dp = sweepDeadPointers(messages, { sessionId: subSessionId });
        if (_dp.cleaned > 0) {
          console.log('[subagent/compact] 死指针清理 ' + _dp.cleaned + ' 条（省 ' + _dp.freedChars + ' 字）');
        }
      } catch (e) {
        console.warn('[subagent/compact] 死指针清理没做全（不影响这一轮）：', e && e.message ? e.message : e);
      }
      let _gate = { tier: 'none', before: 0, limit: 0, ratio: 0, shouldSlim: false, shouldFold: false };
      try {
        _gate = planTurnCompact(messages, win, subSessionId, { realTokens: _subFreshTokensForGate() });
        if (_gate.shouldSlim) {
          const _sl = slimHistory(messages, { sessionId: subSessionId });
          if (_sl.changed > 0) {
            console.log('[subagent/compact] L2 瘦身 ' + _sl.changed + ' 处：'
              + _sl.before + ' → ' + _sl.after + ' tok（占窗口 '
              + (_gate.ratio * 100).toFixed(1) + '%）');
            /* 瘦完历史真的变小了 → 刚才那个真值不再代表现在，重算闸门（主路 :1825 同路）。 */
            _gate = planTurnCompact(messages, win, subSessionId, { realTokens: _subFreshTokensForGate() });
          }
        }
      } catch (e) {
        console.warn('[subagent/compact] L2 瘦身失败：' + String(e?.message ?? e));
        return;
      }
      /* —— 自压工作单（C3，主路 :1844-1953 等价接入）—— */
      let _segNow = '';
      try { _segNow = currentSegId(messages, subSessionId); } catch {}
      const selfNote = (() => {
        try { return lastSelfNote(subSessionId, _segNow) || ''; } catch { return ''; }
      })();
      const planText = '';
      if (!selfNote && !_gate.shouldFold) { _subDropCompressOrders(); }
      if (!selfNote && _gate.shouldFold) {
        let probe = null;
        try {
          probe = await compressHistory({
            messages,
            sessionId: subSessionId,
            model: _subModelName,
            dryPlan: true,
            realTokens: _subFreshTokensForGate(),
          });
        } catch { /* 量不出来就照老路走 */ }
        if (probe?.needSelfCompress) {
          const hint = selfCompressHint({
            segId: probe.segId,
            tokens: probe.before,
            window: probe.window,
            kept: probe.kept,
            removed: probe.foldCount,
            planText,
          });
          if (hint) {
            const alreadyHinted = messages.some(
              (m) => m && m._sysNote === true && typeof m.content === 'string'
                && m.content.includes('该你自己压了'),
            );
            if (!alreadyHinted) {
              messages.push({ role: 'user', content: hint, _sysNote: true });
              console.log('[subagent/compact] L3 该折叠了（占窗口 ' + (_gate.ratio * 100).toFixed(1)
                + '%），已把工作单递给她：待折 ' + probe.foldCount + ' 条');
            }
          }
        }
      }
      /* —— L3 真折叠（C1/C2，主路 :2020-2163 等价接入）—— */
      let _rescueNote = '';
      const _needFold = _gate.shouldFold && !selfNote && _subCanCompressNow();
      if (_needFold) {
        try {
          _rescueNote = buildRescueNote(messages, { planText });
          if (_rescueNote) {
            console.warn('[subagent/compact] 到了 ' + (_gate.ratio * 100).toFixed(1)
              + '% 该折了、她还没写摘要 —— 先兜底折一次（只摘原话，不叫模型）');
          }
        } catch (e) {
          console.warn('[subagent/compact] 兜底摘要没造出来，这一轮就不压了：', String(e?.message ?? e));
        }
      }
      const _noteToUse = selfNote || _rescueNote;
      const noCompress = { compressed: false, before: 0, after: 0 };
      let compressed = noCompress;
      let _breakerOpen = false;
      try { _breakerOpen = compressBreakerOpen(subSessionId); } catch { _breakerOpen = false; }
      if (_breakerOpen && _gate.shouldFold && _subCanCompressNow()) {
        try {
          const st = compressBreakerState(subSessionId);
          const left = Math.max(0, Math.round((st.openUntil - Date.now()) / 60000));
          console.warn('[subagent/compact] 熔断中（' + st.fails + ' 次连败，还有 ' + left
            + ' 分钟）→ 这一轮只做 L2 瘦身，不再走 L3。上次原因：' + (st.lastReason || '-'));
          _subLightOff({ before: 0, after: 0, removed: 0, error: '压缩连续 ' + st.fails + ' 次没成，已暂停 ' + left + ' 分钟（这轮只做瘦身）', breaker: true });
        } catch { /* 提示发不出去不影响干活 */ }
      }
      if (_subCanCompressNow() && _noteToUse && _gate.shouldFold && !_breakerOpen) {
        _subLightOn();
        let _mainLightOffSent = false;
        try {
          compressed = await compressHistory({
            messages,
            signal: abortCtrl.signal,
            model: _subModelName,
            sessionId: subSessionId,
            selfNote: _noteToUse || undefined,
            selfPlan: planText,
            realTokens: _subFreshTokensForGate(),
          });
        } catch (e) {
          console.warn('[subagent/compact] 压缩抛了，这一轮照常答（原文一条不动）：', String(e?.message ?? e));
          compressed = { ...noCompress, error: String(e?.message ?? e) };
          _mainLightOffSent = true;
          _subLightOff({ before: 0, after: 0, removed: 0, error: String(e?.message ?? e) });
        }
        try {
          if (compressed) {
            noteCompaction({
              sessionId: subSessionId,
              reason: String(compressed.reason || ''),
              before: compressed.before,
              after: compressed.after,
              kept: compressed.kept,
              limit: compressed.limit,
              trigger: compressed.trigger,
              trimmed: Boolean(compressed.trimmed),
              trimmedCount: Number(compressed.trimmedCount) || 0,
              hasSummary: compressed.hasSummary === true,
              failed: Boolean(compressed.error),
            });
          }
        } catch { /* 指标失败绝不影响压缩本身 */ }
        try {
          if (compressed && compressed.compressed) noteCompressSuccess(subSessionId);
          else if (compressed) {
            const why = String(compressed.error || compressed.reason || '');
            if (why && !isCompressSkipReason(why)) {
              const justOpened = noteCompressFailure(subSessionId, why);
              if (justOpened) {
                console.warn('[subagent/compact] 连续 ' + COMPRESS_BREAKER_FAILS + ' 次没压成 → 熔断 '
                  + Math.round(COMPRESS_BREAKER_COOLDOWN_MS / 60000) + ' 分钟，这期间只做 L2 瘦身');
                _mainLightOffSent = true;
                _subLightOff({ before: 0, after: 0, removed: 0, breaker: true, error: '压缩连续失败 ' + COMPRESS_BREAKER_FAILS + ' 次，暂停 L3 折叠 ' + Math.round(COMPRESS_BREAKER_COOLDOWN_MS / 60000) + ' 分钟（瘦身照常）' });
              }
            }
          }
        } catch { /* 记账失败不影响干活 */ }
        if (compressed && !compressed.compressed && !_mainLightOffSent) {
          _subLightOff({ before: 0, after: 0, removed: 0, error: compressed.error || '这轮未折叠' });
        }
      }
      if (compressed && compressed.trimmed && !compressed.compressed) {
        try {
          console.warn('[subagent/compact] 这轮截断了 ' + (compressed.trimmedCount || 0) + ' 条超窗消息（无摘要）');
        } catch { /* 记账失败不影响干活 */ }
      }
      if (compressed.compressed) {
        _subCompressedThisTurn = true;
        _subLastCompressAt = Date.now();
        try { _subLastCompressTokens = estTokens(messages, subSessionId); } catch { _subLastCompressTokens = 0; }
        _subDropCompressOrders();
        try {
          noteCompress(subSessionId, {
            before: Number(compressed.before) || 0,
            after: Number(compressed.after) || 0,
            estBefore: Number(compressed.estBefore) || Number(compressed.before) || 0,
            estAfter: Number(compressed.estAfter) || Number(compressed.after) || 0,
            limit: Number(compressed.limit) || 0,
            tier: String(compressed.trigger || ''),
            at: Date.now(),
          });
        } catch {}
        try {
          const { clearSelfNote } = await import('./self-compress.mjs');
          if (compressed.hasSummary !== false) clearSelfNote(subSessionId);
        } catch {}
        _subLightOff({
          before: compressed.before, after: compressed.after,
          limit: compressed.limit ?? null, trigger: compressed.trigger ?? null,
          removed: compressed.removed, kept: compressed.kept ?? null,
          error: compressed.error ?? null,
        });
        console.log('[subagent/compact] 压缩完成：' + (compressed.before ?? '?') + ' → ' + (compressed.after ?? '?') + ' token');
      }
    };

    for (let round = 0; round < maxRounds; round++) {
      // 【心跳·进轮】无条件的，跟 onProgress 不一样：那个是"有话说才调"
      try { if (onBeat) onBeat({ round }); } catch {}
      /**
       * 【每轮先看一眼信箱】—— 2026-10-27 新增
       *
       * 主人要「她们一起干活一起交流互报进度」。
       * 小鱼那边有 startPeerTurn 替真会话取信，但那只管会话；
       * 她这一趟是子智能体，没人替她取 —— 信就一直堆在信箱里。
       * 这里每轮开头先取一遍，有新信就当成一条 user 消息。
       * 取不到、信箱为空 —— 一律无声，不能把她这一轮搞挂。
       */
      try {
        const mails = takeMail(subSessionId);
        if (mails && mails.length) {
          messages.push({
            role: 'user',
            content: '（信箱里有别人递来的话，先看看。）\n' + formatMail(mails),
            context: true,
          });
          // logWhaleAction 不在这一层作用域，用 console 就够（别为一行日志加依赖）
          console.log('[subagent] 收到姐妹递来的 ' + mails.length + ' 封信');
        }
      } catch {}
      /* 【2026-11-03 · 主智能体中途改指令】
       * 每轮工具循环开头，先把「派活的人后来补的话」取出来当一条 user 消息。
       * 没有 takeWorkerMail 这个回调就跳过 —— 这条路不能把老的调用方搞挂。 */
      try {
        if (typeof pullMails === 'function') {
          const later = pullMails();
          if (Array.isArray(later) && later.length) {
            messages.push({
              role: 'user',
              content: '（派活的人在你干活的时候又补了几句，按最新的来。）\n'
                + later.map((m) => '- ' + String(m.text || '').replace(/\n/g, '\n  ')).join('\n'),
              context: true,
            });
          }
        }
      } catch {}

      /* 【2026-11-27 恢复】催了但她没停手（没交进度、还在干活）→ 顺延 10 轮，
       * 不能原地不动变成「只催一次」。 */
      if (reportAskedAt >= 0 && round > reportAskedAt) {
        nextReportAsk = reportAskedAt + reportRetryStep();
        reportAskedAt = -1;
      }
      /* 到点了就催一份进度（只在「本轮不设上限」时才启用 —— 有上限的调用方自有它的节奏）。 */
      if (round === nextReportAsk && !Number.isFinite(maxRounds)) {
        reportPending = true;
        reportAskedAt = round;
        messages.push({
          role: 'user',
          content: '（到第 ' + (round + 1) + ' 轮了：先花两句话交一份**进度汇报**（做到哪儿、还差什么、下一步）。'
            + '这是进度汇报，不是收工 —— 交完接着干，别收尾。）',
          context: true,
        });
        /* 催她交一次进度：只催进度，不收她的工 */
        try { if (onProgress) onProgress('（系统）到第 ' + (round + 1) + ' 轮，催她交一次进度'); } catch {}
      }

      if (abortCtrl.signal.aborted) {
        const _abortWhy = String(abortCtrl.signal.reason || 'stop');
        if (_abortWhy !== 'timeout') {
          return {
            ok: false, aborted: true, timedOut: false,
            text: `已按停止指令中止。已经查到的：\n${trace.join('\n') || '（无）'}`,
            rounds: round, tools: trace.length, usage: totalUsage, sessionId: subSessionId,
          };
        }
        return { ok: false, text: `超时了（${Math.round(timeoutMs / 1000)} 秒还没查完）。已经查到的：\n${trace.join('\n') || '（无）'}`, timedOut: true, sessionId: subSessionId };
      }

      /* 【#813·C1/C2/C3 轮首压缩闸接线】每轮发请求前先跑一遍：
       * planTurnCompact 同窗口分母（C8·contextWindowOf 含兜底标注）→ slimHistory(L2)
       * → 自压工作单递送（C3 只到 hard 才递，到 hard 没自写则 buildRescueNote 兜底）
       * → compressHistory(L3 真折叠) / 熔断降级到只瘦身 / 亮灯灭灯同主路。
       * 只改本趟 messages 工作副本（喂模型的 wire），绝不改柜子台账与落盘轨迹——
       * 台账由 tools/team 经 noteWorkerProgress 独立落盘，与工作副本不同源，
       * 主人仍能从柜里看到她首末全量（此红线是等价接入的前提，破坏即回滚）。
       * 整段已在 _subRunTurnCompact 内部分段 try 兜住；这里再加一层总兜底：
       * 压缩挂了绝不连累这一轮干活，原文一条不动照常发。 */
      try { _subNoteGate.reset(); } catch {}
      try { await _subRunTurnCompact(); } catch (e) {
        try { console.warn('[subagent/compact] 轮首压缩闸整段异常（本轮照常答，原文不动）：' + String(e?.message ?? e)); } catch {}
      }

      let text = '';
      let toolCalls = [];
      let usage = null;
      /* 【2026-12-30 思考通道】这一圈攒着的思考原文；圈末统一递给 onReasoning。
       * 攒着而不是逐字推：逐字 chunk 会把接收方的事件流/台账刷爆。一圈一段、按段落盘。 */
      let reasoningBuf = '';
      const _flushReasoning = () => {
        const __r = String(reasoningBuf || '').trim();
        reasoningBuf = '';
        if (__r && typeof onReasoning === 'function') {
          try { onReasoning(__r); } catch {}
        }
      };

      /**
       * 发出去之前先瘦一遍。
       *
       * `from: 1` —— 第 0 条是 system，第 1 条是「设定 + 任务」那条 user。
       * 只瘦它之后的工具结果：主人交代的任务本身一个字不能动。
       * （子智能体一趟任务是从头自己跑的，不存在「上个回合读过的东西」，
       *   所以整趟都算本轮，直接给 1 就对了。）
       *
       * 压的只是「发出去的那一份」，messages 本身不动 —— 落盘轨迹要完整。
       */
      const slimmedSub = slimRoundMessages(messages, { from: 1 });
      const sendSub = slimmedSub.changed ? slimmedSub.messages : messages;

      /* 【2026-11-05 加·子代理也要扛得住一次断流】
       *
       * 主链路有 30 次断流续读（agent.mjs），可子智能体整个外层只有一个大 try ——
       * 网络抖一下整趟白跑，主人看到「子智能体出错了」，只能重派。
       *
       * 这里只做最安全的那一档：**一个字都还没吐出来就断了**才重试。
       *   · 已经吐过字的不管 —— 界面上那些字收不回来，重发会出现两遍；
       *   · 工具绝不重试 —— 重跑一次写文件/跑命令，代价比失败本身大得多。
       */
      let _subTry = 0;
      for (;;) {
        const _textLenBefore = text.length;
        /* 【2026-11-16 加·等上游的时候让人看得见】
         * 以前这一趟从发出请求到第一个字之间是**完全静默**的：progress 不写、心跳不发，
         * 界面上就是「干活中」一动不动，跟真卡死分不出来。
         * 这里每 20 秒记一条「等上游回话…（已 N 秒）」，最多 3 条（不让步骤列表变长），
         * 收到第一个事件就把定时器清掉。 */
        const _waitAt = Date.now();
        let _waitBeats = 0;
        const _waitTimer = setInterval(() => {
          if (_waitBeats >= 3) { try { clearInterval(_waitTimer); } catch {} return; }
          _waitBeats += 1;
          try { onProgress('等上游回话…（已 ' + Math.round((Date.now() - _waitAt) / 1000) + ' 秒）'); } catch {}
        }, 20000);
        try {
          for await (const ev of streamChat({
            messages: sendSub,
            tools: toolSchemas,
            signal: abortCtrl.signal,
            /* 会话模型覆盖与思考档位按父会话查（llm 只读这两项 + 救援校准系数） */
            sessionId: gateSessionId || subSessionId,
            /* 子Agent 的静默上限单独收紧（见 SUB_IDLE_MS 注释） */
            idleMs: SUB_IDLE_MS,
            /**
             * 【她的模型也从身份卡里取】
             *
             * 主人能给她单独选一个模型（功能页 · 子智能体 · 选模型）。
             * 没选过就是空串，streamChat 会回落到跟主人当前用的那个一致。
             */
            model: pickWhaleModel(model),
            /* 【#813·C4/C5 溢出救援亮灭灯】llm 内部救援压前 onCompressing() 亮灯、
             * finally onCompressing(false) 灭灯（llm.mjs:1078/1085）。透到派活方同一
             * 回调口：亮灯无参，灭灯带第二参 info（救援时 info 缺省 {}，接收方按
             * {rescue:true} 同主路 agent.mjs:2483 口径落 compressed 事件）。 */
            onCompressing: ((on, info) => {
              try {
                if (typeof onCompressing !== 'function') return;
                if (on === false) onCompressing(false, Object.assign({ rescue: true }, info || {}));
                else onCompressing();
              } catch { /* 亮/灭灯失败不挡救援 */ }
            }),
          })) {
            if (_waitBeats >= 0) { try { clearInterval(_waitTimer); } catch {} _waitBeats = -1; }
            if (ev.type === 'text') {
              /* 【#813·C3 自压收单剪流】正文先过 _subNoteGate（主路 agent.mjs:2493 同口径）：
               * 她写的【压缩记忆·seg-xxx】正文段被闸剪进 gate.note 不上屏、也不进 text，
               * 只放行段喂 onDelta 并攒 text；圈末 finish() 吐残尾，gate.note 落本子收单。
               * 闸接口异常就原样直通（绝不能因为剪流挂了把正文吞掉）。 */
              let _segs = null;
              try { _segs = _subNoteGate.push(ev.text); } catch { _segs = null; }
              if (!Array.isArray(_segs)) _segs = [String(ev.text ?? '')];
              for (const _seg of _segs) {
                if (!_seg) continue;
                text += _seg;
                /**
                 * 边收边吐：主人在屏幕上能看见她正在说这句话。
                 *
                 * 包一层 try：推给界面失败（窗口关了、连接断了）绝不能连累她继续跑，
                 * 顶多是主人这会儿看不见，话最后还是会整段落在历史里。
                 */
                if (typeof onDelta === 'function') {
                  try { onDelta(_seg); } catch {}
                }
              }
            } else if (ev.type === 'reasoning') {
              /* 【2026-12-30 思考通道】llm.mjs 吐的 reasoning 事件原来直接丢弃。
               * 只攒不推：圈末由 _flushReasoning 一次性递给 onReasoning（一圈一段）。 */
              reasoningBuf += String(ev.text || '');
              /* 兜底防爆：单圈思考超 64K 字先切一段出去，前面的照样在柜子里 */
              if (reasoningBuf.length > 65536) _flushReasoning();
            } else if (ev.type === 'tool_calls') toolCalls = ev.toolCalls;
            else if (ev.type === 'usage') usage = ev.usage;
          }
          /* 【#813·C3 收尾吐残尾】闸门里还扣着的一小段（不够组成记号的普通短句）放出去，
           * 真在压缩记忆里的话（mute）这里什么都不吐（主路 agent.mjs:2594 同口径）。 */
          try {
            for (const _seg of _subNoteGate.finish()) {
              if (!_seg) continue;
              text += _seg;
              if (typeof onDelta === 'function') { try { onDelta(_seg); } catch {} }
            }
          } catch { /* 吐不出来就算了，不影响这一轮 */ }
          break; // 这一趟跑完了
        } catch (e) {
          _subTry += 1;
          const _m = String(e && e.message ? e.message : e);
          /**
           * 【2026-11-16 改·「等上游等到超时」也该重试一次】
           *
           * 原来是「超时一律不重试」—— 对主轮是对的（别烧钱），可对子Agent 太脆：
           * 上游只是排队慢了点，2 分钟一到整趟就死，主人看到的是「派了活立刻失败」。
           * 换一条连接往往就通了（第三方中转有多个节点）。
           *
           * 所以分三类：
           *   · 主人喊停（reason=stop）→ 不重试，立刻退；
           *   · 整轮到点（reason=timeout）→ 不重试，已经 30 分钟了；
           *   · 等上游等到静默超时 / 连接被掐 → 重试（最多 2 次，见 _subTry）。
           */
          const _stopReason = abortCtrl.signal.aborted ? String(abortCtrl.signal.reason || '') : '';
          const _userStopped = _stopReason === 'stop' || _stopReason === 'timeout';
          const _stalled = /静了超过|认输/i.test(_m) || /timed?\s*out/i.test(_m);
          const _netBroken = /terminated|aborted|socket hang up|other side closed|ECONNRESET|fetch failed|premature close|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|EHOSTUNREACH/i.test(_m);
          const _retriable = !_userStopped && (_stalled || _netBroken);
          const _nothingYet = text.length === _textLenBefore && !toolCalls;
          if (_subTry > 2 || !_retriable || !_nothingYet) throw e;
          console.warn('[subagent] 断流（还没吐出字），第 ' + _subTry + ' 次重试：' + _m.slice(0, 80));
          await new Promise((r) => setTimeout(r, 400 * _subTry));
        } finally {
          /* 不管这趟是成是败，心跳定时器都得收掉 —— 否则它会在下一轮里继续写 progress */
          try { clearInterval(_waitTimer); } catch {}
        }
      }

      if (usage) {
        totalUsage = totalUsage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
        totalUsage.prompt_tokens += Number(usage.prompt_tokens ?? 0);
        totalUsage.completion_tokens += Number(usage.completion_tokens ?? 0);
        totalUsage.total_tokens += Number(usage.total_tokens ?? 0);
        /* 【#797·子路记账，同主路 agent.mjs:2846/2876 同口径】
         * ① 真数进子路自己的账（键=subSessionId，不串主会话）：下一圈的轮首/工具尾巴
         *    source 标「真数：上次网关回执」靠它（freshUsageOf 挡压过期，与 _freshTokensForGate 同判据）。
         * ② 校准系数：拿本圈回执真数对同一份历史的估算 noteRealTokens —— 子路估算下一圈即按
         *    新系数重算（estimateTokens 每圈现算、本就读最新系数）。只认本圈这一次回执，
         *    不拿累加的 totalUsage.prompt_tokens 校（那会把系数撑爆，主路踩过）。
         * 整段 try 兜住：记账挂了绝不影响她干活。 */
        try {
          const _pt = Number(usage.prompt_tokens ?? 0);
          if (_pt > 0) {
            try {
              const _wm = (() => { try { const _w = pickWhaleModel(model); const _e = _w ? endpointFor(_w) : null; return _e && _e.model ? String(_e.model) : String(_w || ''); } catch { return ''; } })();
              noteUsage(subSessionId, { tokens: Math.round(_pt), model: _wm, at: Date.now() });
            } catch {}
            try {
              let _estU = 0;
              try { _estU = estimateTokens(messages, subSessionId); } catch { _estU = 0; }
              if (_estU > 0) noteRealTokens(Math.round(_pt), _estU, subSessionId);
              /* 子路自己保持最后一次回执，供本圈工具尾巴判据（与主路 lastUsage 同口径）。 */
              _subLastUsage.set(subSessionId, { prompt_tokens: Math.round(_pt) });
              if (_subLastUsage.size > 400) { try { _subLastUsage.delete(_subLastUsage.keys().next().value); } catch {} }
            } catch {}
          }
        } catch { /* 记账失败不影响干活 */ }
      }

      /* 【2026-12-30 思考通道】这一圈的思考到此收完 —— 不管接下来是调工具
       * 还是收工，先把思考递给柜子，保证它排在这一圈的正文/工具步前面。 */
      _flushReasoning();

      /* 【#813·C3 收单落本子】闸里攒到压缩记忆就立刻 saveSelfNote 落本子
       * （内含 exp-guard 验经验＝P7 同一闸：路径存在性/原话对账/无锚标【无依据】，只标不拒），
       * 成功记 _subNoteSavedRaw 并摘工作单；拒收时把那段并回正文不丢字
       * （主路 agent.mjs:2912-2922 + 拒收并回正文段同口径）。每圈收流结束就查一次，
       * 不必等轮末——她下轮就不会再被「你还没压」催第二遍。 */
      try {
        const _liveNote = String(_subNoteGate.note || '').trim();
        if (_liveNote && _liveNote !== _subNoteSavedRaw) {
          const _saved = saveSelfNote(subSessionId, _liveNote, { messages });
          if (_saved && _saved.ok) {
            _subNoteSavedRaw = _liveNote;
            try { console.log('[subagent/compact] 压缩记忆已落本子（' + _liveNote.length + ' 字），工作单摘掉'); } catch {}
            try { _subDropCompressOrders(); } catch {}
          } else {
            try { console.warn('[subagent/compact] 压缩记忆这次没收：' + String(_saved?.reason || '未知')); } catch {}
            if (!text.includes(_liveNote)) {
              text = (String(text || '').trimEnd() + '\n\n' + _liveNote).trim();
              try { console.log('[subagent/compact] 那份没收的记忆已并回正文，不丢字（' + _liveNote.length + ' 字）'); } catch {}
            }
          }
        }
      } catch (e) {
        try { console.warn('[subagent/compact] 落压缩记忆出错（不影响这一轮）：' + String(e?.message ?? e)); } catch {}
      }

      // 没有工具调用 = 它说完了，就是结论
      if (!toolCalls.length) {
        /**
         * 「记下：…」——她说值得记住的，替她写进自己的本子。
         *
         * 为什么由这边写、而不是给她一个写文件的工具：
         *   她默认只读（怕她乱改东西）。但要是个姐妹，就该能记事。
         *   折中办法：她只管说「记下：xxx」，由这边落到记忆本里 ——
         *   既不会碰别的文件，也不会让记忆本跟她跑丢。
         *
         * 一句一行，可以有好几行。落完把这几行从交回的文本里去掉，
         * 小鱼要的是结论，不要把内部记录也念给她听。
         */
        let clean = cutRelayTakeover(trimFiller(text)) || '';
        const noteLines = [];
        const kept = [];
        for (const line of clean.split('\n')) {
          const m = line.match(/^\s*记下[：:]\s*(.+)$/);
          if (m) noteLines.push(m[1].trim());
          else kept.push(line);
        }
        if (noteLines.length) {
          for (const n of noteLines) {
            try {
              appendWhaleMemory('我查过的事', n);
            } catch {}
          }
          clean = kept.join('\n').trim();
        }

        /* 【2026-11-27 恢复】她这条要是「催来的进度」而不是收工 —— 收下、记进 progressReports、
         * 塞回上下文让她接着干。以前没有这道拦截：催进的进度会被当成最终结论交出去，
         * 主人看到的就是「她干了 40 轮，然后交了两句进度就收工」。 */
        const __finalText = clean || '';
        if (reportPending) {
          reportPending = false;
          reportAskedAt = -1;
          const _rep = String(__finalText || '').trim();
          if (_rep) {
            progressReports.push(_rep);
            try { if (onProgress) onProgress(_rep); } catch {}
            messages.push({ role: 'assistant', content: _rep });
            messages.push({
              role: 'user',
              content: '（收到，进度记下了。这不是收工：接着干，剩下的做完再汇报收尾。）',
              context: true,
            });
            nextReportAsk = nextReportAskAfter(round, 'reported', reportFirstRound(), reportRetryStep());
            continue;
          }
        }
        lastSaid = __finalText;
        saidDelivered = true; // 正常返回，ask_subagent 那边会投，别重复
        finishedOk = true;
        outcomeText = clean || '';
        return {
          ok: true,
          // 【别再编一句假话兜底】她没话说就是没话说，返回空串让上层不显示（2026-10-27 修）
          text: clean || '',
          rounds: round + 1,
          tools: trace.length,
          usage: totalUsage,
          sessionId: subSessionId,
          remembered: noteLines,
        };
      }

      // 有工具调用：记下 assistant 那轮，跑工具，把结果喂回去
      // 【2026-11-13 修】content 禁止 null：glm-5.3 上游解析 null 会报
      // 「missing type field in content item」，整条 worker 直接 400 拒收。空串是各上游都认的合法形态。
      messages.push({
        role: 'assistant',
        content: text || '',
        tool_calls: toolCalls.map((tc, i) => ({
          id: tc.id || `sub_${round}_${i}`,
          type: 'function',
          function: { name: tc.name, arguments: tc.arguments || '{}' },
        })),
      });

      for (const tc of toolCalls) {
        const label = featureNameOfTool(tc.name) || tc.name;
        /* 【2026-11-03 主人：办事模式下只看得见「派活 · 运行中…」】
         * 进度原来是「调工具：run_command」这种没有信息量的一行 —— 主人看到也等于没看到。
         * 现在带上参数摘要；跑完再把结果的头一行补上，屏幕上就是一步一步的流水。 */
        /* 【2026-11-16 主人问·「子Agent 展开后工具调用还是英文」】
         *
         * 两处英文：① 工具名用的是 tc.name（run_command / read_file 这种）；
         * ② 参数直接甩原始 JSON（{"command":"cd ..."}）。
         * 上面那句 `const label = featureNameOfTool(tc.name)` 早就把中文名算出来了，
         * 可下面 onProgress 还在用 tc.name —— 等于白算。现在统一用 label，
         * 参数也只取「人最关心的那个值」（命令原文 / 路径 / 关键词）。 */
        const __argHint = (() => {
          try {
            const raw = String(tc.arguments || '').replace(/\s+/g, ' ').trim();
            if (!raw || raw === '{}') return '';
            let obj = null;
            try { obj = JSON.parse(raw); } catch { obj = null; }
            if (obj && typeof obj === 'object') {
              const pick = obj.command ?? obj.cmd ?? obj.path ?? obj.file ?? obj.dir
                ?? obj.query ?? obj.pattern ?? obj.task ?? obj.brief
                ?? Object.values(obj).find((x) => typeof x === 'string');
              const one = String(pick ?? '').replace(/\s+/g, ' ').trim();
              if (one) return ' ' + (one.length > 100 ? one.slice(0, 100) + '…' : one);
            }
            return ' ' + (raw.length > 100 ? raw.slice(0, 100) + '…' : raw);
          } catch { return ''; }
        })();
        onProgress(`${label}${__argHint}`);

        let out;
        const __tStart = Date.now();
        if (!allowed.has(tc.name)) {
          out = { ok: false, output: `「${tc.name}」不在你这个子智能体的权限里（只能查、不能改）。` };
        } else {
          /* 【1.1.62 验证位次批·心跳真信号】在飞跳：工具真在 runTool 的 await 里期间，
           * 每 20s 打一跳 __inflight（不带 tool 字段，不会让 tools 虚增）。
           * 与无条件定时器的区别：只在真有工具在跑时存在，返回后信号停；
           * 工具真挂死在 await 里超过 6 分钟，findStalledWorkers 按 inflightSince 判死。 */
          try { if (onBeat) onBeat({ round, __inflight: true }); } catch {}
          const __ifTimer = setInterval(() => {
            try { if (onBeat) onBeat({ round, __inflight: true }); } catch {}
          }, 20000);
          try { __ifTimer.unref?.(); } catch {}
          try {
            /* 【2026-11-10 审计修】补传 gateSessionId + signal：
             * 不传 sessionId 的话工具绕过按会话的功能开关（isToolEnabled 落到全局兜底）；
             * 不传 signal 的话工具收不到「主人点停止 / 超时」的中断信号。 */
            out = await runTool(tc.name, tc.arguments, gateSessionId, abortCtrl.signal);
          } catch (e) {
            out = { ok: false, output: String(e?.message ?? e) };
          } finally {
            try { clearInterval(__ifTimer); } catch {}
          }
        }

        trace.push(`${tc.name} → ${out.ok ? '成' : '败'}：${String(out.output).slice(0, 120).replace(/\n/g, ' ')}`);
        {
          const __o = String(out.output || '').replace(/\r/g, '');
          const __first = (__o.split('\n').find((x) => x.trim()) || '').trim();
          try { if (onBeat) onBeat({ round, tool: String(tc.name || '') }); } catch {}
          onProgress(`${label} ${out.ok ? '✓' : '✗'} ${__first.slice(0, 110)}${__o.length > 110 ? ' …' : ''}`);
          /* 【2026-11-26 加】结构化那一路：带上完整参数与完整输出（各自有上限，
           * 免得一趟读大文件就把台账撑爆）。前端柜子里的抽屉就靠这一份。 */
          try {
            if (typeof onToolStep === 'function') {
              onToolStep({
                name: String(tc.name || ''),
                title: String(label || ''),
                args: String(tc.arguments || ''),
                output: __o,
                ok: Boolean(out.ok),
                ms: Date.now() - __tStart,
                round: Number(round) || 0,
              });
            }
          } catch { /* 结构化失败绝不影响她干活 */ }
        }
        toolCount += 1;

        /* 【#797·子路工具后尾巴，与主路 agent.mjs:3628 段同口径】
         * 本条工具结果末尾挂一行（不新加消息、不动工具正文）：优先 fresh 真数
         * （本趟拿到过回执 _subLastUsage 且 freshUsageOf 未过期才标「真数：上次网关回执」；
         *  物理上 prompt_tokens 只在上游回完才知道 —— 这一圈的尾巴是上一圈回执，文案照实标「上次」）；
         * 没有就现算 estimateTokens([...messages, 本条 tool]) 估算并明写「本地估算，不是真数」
         * —— estimateTokens 每圈现读校准系数，上一圈 noteRealTokens 更新后这一圈即生效。
         * 窗口 contextWindowOf(本趟模型)：认得出标「官方标注」，认不出标兜底不是真值。量不出跳过。 */
        let _toolBody = out.ok ? String(out.output ?? '') : `ERROR: ${out.output}`;
        try {
          const _wm2 = (() => { try { const _w = pickWhaleModel(model); const _e = _w ? endpointFor(_w) : null; return _e && _e.model ? String(_e.model) : String(_w || ''); } catch { return ''; } })();
          const _win2 = (() => { try { return contextWindowOf(_wm2) || 0; } catch { return 0; } })();
          if (_wm2 && _win2 > 0) {
            let _used2 = 0;
            let _real2 = false;
            try {
              const _fu = freshUsageOf(subSessionId);
              const _lu = _subLastUsage.get(subSessionId);
              if (_fu && _fu.tokens > 0 && _lu && Number(_lu.prompt_tokens) > 0) { _used2 = _fu.tokens; _real2 = true; }
            } catch { /* 落回估算 */ }
            if (!_real2) {
              try { _used2 = estimateTokens([...messages, { role: 'tool', content: _toolBody }], subSessionId); } catch { _used2 = 0; }
              if (_used2 > 0) {
                const _line2 = ctxLiveLine(subSessionId, { model: _wm2, estimate: _used2 });
                if (_line2) _toolBody += '\n\n' + _line2;
              }
            } else {
              const _line2 = ctxLiveLine(subSessionId, { model: _wm2, estimate: _used2, realTokens: _used2 });
              if (_line2) _toolBody += '\n\n' + _line2;
            }
          }
        } catch { /* 实况尾巴失败绝不打断干活 */ }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id || `sub_${round}_${toolCalls.indexOf(tc)}`,
          content: _toolBody,
        });
      }
    }

    // 轮数用完了 —— 但要看它这一路到底干没干活。
    // 【2026-11-05 主人报：明明把文件建好、也发出去了，回报还说「没干成」】
    // 旧逻辑只要没走到「最终总结」就一律 ok:false，害得主会话以为它失败了，
    // 白重做一遍。现在：只要真动过手（有成功的工具调用），就算完成，只是没来得及总结。
    // 【2026-11-05 严检补】光调 plan / note / list_dir 不算「把活干出来了」——
    // 那些是记账和看一眼，真产出得是写过、发过、跑过。
    const PRODUCTIVE = /^(write_file|send_file|qq_send|run_command|say|restart_self|spawn_worker|spawn_workers|chrom)/i;
    const didWork = trace.some((t) => / → 成：/.test(t) && PRODUCTIVE.test(t));
    if (didWork) {
      return {
        ok: true,
        text: `活已经干出来了，只是轮数用满、没来得及写总结。中间做过：\n${trace.join('\n')}`,
        rounds: maxRounds,
        tools: trace.length,
        usage: totalUsage,
        sessionId: subSessionId,
        truncated: true,
      };
    }
      return {
        ok: false,
        text: `查了 ${Number.isFinite(maxRounds) ? maxRounds + ' ' : ''}轮还没得出答案，先停在这儿。中间做过：\n${trace.join('\n') || '（无）'}`,
        rounds: maxRounds,
        tools: trace.length,
        usage: totalUsage,
        sessionId: subSessionId,
      };
  } catch (err) {
    /* 【#833 P1-2】父轮停止 / stop_worker / 超时信号把模型流或工具掐断时走这里：
     * 手动停止如实返回 aborted:true（不当报错也不写报错 stack），超时仍走原有报错口径。 */
    if (abortCtrl.signal.aborted && String(abortCtrl.signal.reason || 'stop') !== 'timeout') {
      return {
        ok: false, aborted: true, timedOut: false,
        text: '已按停止指令中止。',
        sessionId: subSessionId,
      };
    }
    /* 【2026-12-30 #825 诊断增强】以前只回 err.message，stack 被吞，正式 diag.log
     * 里查不到出错行号（#821 只能外部桩复现才定位到 const +=）。
     * 主人可读文案照旧只带 message；完整 stack 另写 stderr/console 与 .state/diag.log，
     * 并附在返回值的 stack 字段里。记日志本身失败绝不影响返回。 */
    const _errMsg = String(err?.message ?? err);
    const _errStack = String(err?.stack || _errMsg);
    try { console.error('[subagent] 子智能体出错 stack：\n' + _errStack); } catch {}
    try {
      const { appendFileSync, mkdirSync } = await import('node:fs');
      const _diagDir = path.join(config.dataDir, '.state');
      mkdirSync(_diagDir, { recursive: true });
      const _diagLine = `${new Date().toISOString()} [subagent-error] sid=${subSessionId} :: ${_errStack.replace(/\s*\n\s*/g, ' | ')}\n`;
      appendFileSync(path.join(_diagDir, 'diag.log'), _diagLine, 'utf8');
    } catch {}
    return { ok: false, text: `子智能体出错了：${_errMsg}`, error: _errMsg, stack: _errStack };
  } finally {
    clearTimeout(timer);
    if (signal) { try { signal.removeEventListener('abort', _onOuterSignalAbort); } catch {} }
    // 兜底：她说完的话，无论如何都投进主人的信箱一份。
    // 投两次也没关系，whale-voice 那边会按时间戳去重。
    if (lastSaid && !saidDelivered) {
      try { pushWhaleSays(ownerSessionId, lastSaid, name); } catch {}
    }
    /* 【2026-11-10 审计修】dropSubagentDepth() / restoreCtx() 都不用了：
     * 深度在 ctx 里显式传（parentDepth + 1），上下文随 ALS 出栈自动还原 ——
     * 这个 store 整个就是她这一轮的，出了 runWithToolContext 什么都不剩。 */
  }
  },
  );
}

/**
 * 【2026-11-18】姐妹这一趟该在哪干活。
 * 正在替哪个会话干活就给它哪个目录；拿不到就退回共享区。
 * 放函数里而不是常量：姐妹是被不同会话叫起来的，目录得现算。
 */
function WS_DIR(sid = '') {
  try {
    return workspaceFor(sid || currentSessionId()) || sharedWorkspace();
  } catch {
    return (config.workspace || process.cwd());
  }
}

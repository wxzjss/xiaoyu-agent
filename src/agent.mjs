// The agent loop: call model -> run tools -> feed results back -> repeat.
import { streamChat, modelNameForSession, hasSessionModel, stripThinkTags } from './llm.mjs';
// 窗口预算到底怎么算：contextWindowOf 在 rates.mjs，不在 llm.mjs。
// 这里漏了 import 整整一周没暴露（标识符自检是 569320e 才加上的，
// 而这次是它第一次指出它），因为走的是「调一次不存在的函数就抛」那条路，
// 抛出来又被上层的 try 当「这轮压缩算了」吞掉了 —— 见下面 537 行那段注释。
import { contextWindowOf, windowIsKnown } from './rates.mjs';
// activeEndpoint / endpointFor：连不上模型时报错要说清是哪个地址，得能拿到当前生效的那套参数。
import { activeEndpoint, endpointFor } from './models.mjs';
// getOverride：会话里临时切过模型的话，报错要报那一套的地址，不是全局默认那套。
import { getOverride } from './session-overrides.mjs';
import { takeMail, ackSessionMail, releaseClaimedMail, formatMail } from './peer.mjs';
// 中途投递信箱：主人一边看她干活一边插的话，排在这里（见 inbox.mjs 顶上那段说明）
import { drainSteps, drainTurns } from './inbox.mjs';
// readImageDataUrl：工具（尤其 video_read / video_sheet）的结果里带着图片路径时，
// 得当场把图变成多模态 content 递给模型。只给路径她看不见图 —— 会去 read_file 读 PNG
// 读成乱码，然后如实说「一片糊」。她没撒谎，是真的没看见。
import { inflateHistory, readImageDataUrl, composeUserMessage } from './attach.mjs';
/* 【2026-12-27 加】工具结果里的图（尤其 video_sheet 的 4 张图版 PNG）编码前先量一下：
 * 单张超「窗口一半」的话 stripImages 会把它压成文字、模型根本看不见。
 * 先缩一档（同 read_image 那套）再进上下文，别让她对着看不见的图反复调。 */
import { shrinkImageForContext } from './borrowed-tools.mjs';
import { slimRoundMessages, measureMessages } from './turn-slim.mjs';
import { toolSchemas, enabledToolSchemas, runTool, setToolContext, beginOutbox, ctxNow } from './tools.mjs';
/* 【2026-11-19 加】工具「正在跑」的账 —— 中途被杀时，续跑得知道自己调过什么 */
import { beginTool } from './tool-journal.mjs';
import { config, get } from './config.mjs';
/* 瘦身暴涨时要把那一条落到 .state/slim-spike.log（打包版没有控制台） */
import { appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { buildSystemPrompt, setToolLister, isNarratorSession } from './persona.mjs';
import { narratorStylefix } from './narrator.mjs';

/**
 * 【旁白的正文兜底】2026-11-11 主人报「旁白也会像角色一样说话」。
 *
 * 提示词已经改硬，但实测证明压不住（四个场景里两次仍输出「主人：「几点了」」）。
 * 所以在正文落盘前过一道确定性清洗：把裸台词包成 `（谁说：「原话」）`。
 *
 * 只对叙述者型卡生效，其他卡原样返回 —— 她们本来就该正常说话。
 * 出错时原样放行：兜底绝不许把正文弄丢。
 */
function _narratorize(text, sessionId) {
  try {
    if (!isNarratorSession(sessionId)) return text;
    return narratorStylefix(text, true);
  } catch {
    return text;
  }
}
import { currentIdentity, retargetOwnerText, retargetOwnerWords } from './identity.mjs';
// 管理员权限：开了就把「整台机器都能动」跟着规则再发一遍（很多网关丢 system）。
import { adminPromptBlock } from './admin-mode.mjs';
// 办事模式：主智能体不自己动手，只派活/检查/验收/压上下文。
import { taskOn, KEEP_TOOLS as TASK_KEEP_TOOLS } from './task-mode.mjs';
/* 【2026-12-28 加·持续模式（从 Codex persistent mode 移植）】按会话开关，开着才拼规矩块。 */
import { persistBlock } from './persist.mjs';
/* 【2026-12-27 加·Claude Code 用户级记忆】~/.claude/CLAUDE.md（没有文件时是空串，零影响） */
import { claudeMemoryBlock } from './claude-memory.mjs';
import { plan as planToolLayers } from './harness/scheduler.mjs';
/* 【2026-11-27 修·identifiers 抓到的真 bug】appendJournal 用了却没导入 —— 截断记账那条路会 ReferenceError。 */
import { appendJournal } from './harness/journal.mjs';
/* 【2026-11-21 加·工具 schema 渐进加载】见 src/tool-deferral.mjs 文件头。
 * 只有**真正发给上游那一处**走收口，enabledToolSchemas 原样保留给
 * subagent / persona 用（它们要的是完整工具表，不是存根）。 */
import { applyDeferral } from './tool-deferral.mjs';
import { expandedOf } from './tool-expand-book.mjs';
/* 【2026-11-07 harness 重做 · P2】
 * 只读判定、工具调用累积这两件「能不能并行 / 会不会丢批」的事，收进 src/harness/。
 * 这里保留同名导出，是为了不改动任何已有调用点（以及构建副本里的老引用）。 */
import {
  isReadOnlyCommand as harnessIsReadOnlyCommand,
  createCallAccumulator,
  executeBatch,
  createTurnMeter,
  noteCompaction,
  noteRepairSkipped,
  auditPrefix,
  roughSchemaTokens,
  classifyToolError,
  connectHintFor,
  missingPathHint,
  DEADLINES,
} from './harness/index.mjs';
import { workspaceFor } from './workspace.mjs';
import {
  compressHistory, estimateTokens, noteRealTokens,
  compressBreakerOpen, noteCompressFailure, noteCompressSuccess, compressBreakerState,
  COMPRESS_BREAKER_FAILS, COMPRESS_BREAKER_COOLDOWN_MS, isCompressSkipReason,
} from './compress.mjs';
// 压缩要我亲手挑重点（2026-10-30 主人原话：不许外包给模型）。
import { lastSelfNote, saveSelfNote, selfCompressHint, makeSelfNoteGate, clearSelfNote } from './self-compress.mjs';
/* 【2026-12-06 加】上下文实况：让她每轮都看得见「用了多少 / 窗口多大 / 压过几次」。
 * 这个模块只管**记账**和**拼文案**，绝不改历史、绝不发请求 —— 所以放在这里无所谓同步。 */
import { noteUsage, realUsageOf, freshUsageOf, noteCompress, ctxLiveText, compressLogOf, batterySeg, readBatteryNow } from './ctx-live.mjs';
/* 【2026-12-30 加·#786】GitHub 更新注记顺路投递：只取 update-check.mjs 排队的那一条，
 * 本文件不发请求、不判版本。投递口径与下面既有 _sysNote 插入点完全一致（context+_sysNote）。 */
import { takePendingUpdateNote } from './update-check.mjs';
/* 这一轮的压缩水位（自动档按模型窗口算，主人也可以关掉/写死）。 */
import { effectiveContextLimit } from './settings.mjs';
// 【2026-11 全面重做压缩】内核：到线就动手，不再等我看见提示才想起来压。
// 老的那套 `thinHistory`（trim-tools.mjs）不再用了 —— 它只在「这一轮的工具过程」里擦，
// 历史里几百条旧工具结果碰都不碰，而后者才是大头。slimHistory 是它的超集。
import { planTurnCompact, slimHistory, sweepDeadPointers, estTokens, buildRescueNote, CRITICAL_RATIO, stripImages, decideCompact } from './compact-core.mjs';
import { currentSegId } from './folded.mjs';
import { projectDocsBlock } from './harness/project-docs.mjs';
// 清单：压缩记忆里要带「做到第几步」，所以得把清单读进来。
import { planTextFor, formatPlan, markToolTouched, resetToolTouched, planEmptyHint, progressBlock } from './plan.mjs';
// 我自己的长期记忆本：插在那条「user 版规则」末尾，跟着人设一起走。
// 为什么不单开一条 system：很多网关会把 system 整段丢掉（今天实测过），
// 只有 user 那趟是稳的。
import { memoryText } from './my-memory.mjs';
/* 【2026-11-18】设备状态（电量）—— 只拼进模型上下文，界面不显示。
 * 见 sysinfo.mjs 的注释（带 60 秒缓存，避免每轮都起 PowerShell）。 */
import { batteryText, envText } from './sysinfo.mjs';
/* 【2026-11-18】亮度 / 音量 / 静音 / 后台窗口 —— 同样只进上下文，界面不显示。
 * 注意：refreshDevice() 是**异步**的（一次约 1.6 秒），只能由 server 定时预热，
 * 绝不能在这里 await —— contextMessage 是同步拼的。 */
import { deviceText } from './device-info.mjs';
import { featureOnFor, featureNameOfTool } from './features.mjs';

/**
 * 【2026-11-08 主人要求】给主人看的系统提示里别再冒英文工具名。
 * 例：「（「run_command」还在跑，已经 10 分钟，再等等我。）」
 *  →  「（「跑命令」还在跑，已经 10 分钟，再等等我。）」
 * 查不到中文名就原样返回，宁可露出英文也不能把是哪件事给吞了。
 */
function toolCn(name) {
  try {
    return featureNameOfTool(String(name || '')) || String(name || '');
  } catch {
    return String(name || '');
  }
}
import { turnSourcePromptBlock } from './turn-source.mjs';

// persona.mjs 不能静态 import tools.mjs（tools.mjs 反过来 import 了 persona，静态成环会炸），
// 所以「当前有哪些工具」靠这里注入。工具清单是**从 schema 现读**的，不是手抄的第二份文案：
// 新增工具自动出现在系统提示里，关掉功能自动消失。
/* 【2026-11-10 按会话】清单要按「这个会话」给 —— 不然系统提示里写着有的工具、
 * API 的 tools 字段里却没有（或者反过来），模型会一本正经地说「我不能」。 */
setToolLister((sid) => enabledToolSchemas(sid));
import {
  getRetry429,
  bumpStreak,
  resetStreak,
  streakOf,
  inCooldown,
  startCooldown,
  isRateLimited,
  retryDelay,
  sleep,
  handoffSummary,
  handoffMessage,
} from './retry429.mjs';
import { withTimeout } from './deadline.mjs';
/* 【2026-11-07 harness 重做 · P4】时间常量改从 harness/recovery 的唯一出口取。
 * 值一个没变，只是以后不再出现「llm 10 分钟 / 工具 30 分钟 / 整轮 180 分钟」
 * 三处各写各的。 */
const TOOL_MAX_MS = DEADLINES.toolMaxMs;
/* 【2026-11-11】TOOL_NOTICE_MS 目前**没有使用点**：主人让删掉了「还在跑，再等等我」
 * 那句报平安（见下面 withTimeout 那段注释）。常量留着是因为 deadline.mjs 还导出它，
 * 检查脚本也在断言它的存在；哪天真要用（比如改成只写进日志）直接接上就行。 */
const TOOL_NOTICE_MS = DEADLINES.toolNoticeMs;

/**
 * 【显式恢复表 · 关口组①】这张表只是**声明**，不接管任何判断：
 * 八路续跑（截断/静默超时/断流/坏形状/429/插话/来信/敷衍）的计数键与上限
 * 仍在各自原处逐字判断（trunc 读表、其余注释互指），以后改上限改表一处、
 * 再同步对应判断行。各路逻辑一个字不动。
 * drop 项：本批不接 recovery 总预算（createRecoveryPolicy 尚未接线，见
 * harness/recovery.mjs 头注订正），仅声明现状——无计数硬上限，靠退避封顶 8s
 * 与 config.maxRounds 收口。
 */
export const RECOVERY_TABLE = Object.freeze({
  trunc: Object.freeze({ key: 'trunc', limit: 8, onExhaust: 'stop-continuation' }),
  timeout: Object.freeze({ key: 'timeout', limit: 1, onExhaust: 'throw' }),
  drop: Object.freeze({ key: 'drop', limit: null, onExhaust: 'retry-forever-capped-8s' }),
  badshape: Object.freeze({ key: 'badshape', limit: 1, onExhaust: 'throw' }),
  ratelimit429: Object.freeze({ key: '', limit: 3, onExhaust: 'handoff' }),
  steer: Object.freeze({ key: 'steer', limit: null, onExhaust: 'continue-no-count' }),
  mail: Object.freeze({ key: 'mail', limit: null, onExhaust: 'continue-no-count' }),
  filler: Object.freeze({ key: 'filler', limit: 1, onExhaust: 'give-up' }),
});

/**
 * Some OpenAI-compatible gateways drop `system` messages entirely (verified against the
 * configured endpoint: a 1.9k-char system prompt reported prompt_tokens=57, while the same
 * text as a user message reported ~1400). So the instructions travel twice: once as `system`
 * for well-behaved providers, and once as the first `user` message, which no gateway discards.
 */
/**
 * 这个错是不是「根本连不上」：地址写错了、服务没开、端口填错。
 *
 * 跟「断流」是两码事，处理方式也相反：
 *   - 断流：连接建起来了又被掐，重试**有意义**（网络抖一下就过去了）→ 接着要
 *   - 连不上：目标根本不在那儿，重试 30 次也还是不在 → 重试是白等，只会让主人
 *     盯着「正在发送消息」看两分钟，最后看到一句莫名其妙的「连接一直断」
 *
 * 2026-10-26 踩过：把模型地址写成 http://127.0.0.1:18599（一个不存在的本地服务），
 * ECONNREFUSED 被当成断流反复重试，主人只看到「卡在发送中」和「连接一直断」，
 * 完全看不出真正的原因是地址填错了。所以这一类的错必须**当场说清楚是哪个地址**。
 */
function isConnectionRefused(err) {
  if (!err) return false;
  const code = err.code || err.cause?.code || err.cause?.errno || '';
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return true;
  const m = String(err.message ?? err) + ' ' + String(err.cause?.message ?? err.cause ?? '');
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|getaddrinfo/i.test(m);
}

/**
 * 这个错是不是「流半路断了」：网关掐连接、网络抖动、socket hang up。
 * 跟 429 不一样——不降档、不换会话，而是**接着要**。
 */
function isStreamDropped(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return false;
  // 超时（deadline.mjs 认输、withTimeout 到点）不是「断流」，别当成断流去硬重试。
  // 为什么：断流的处理是「接着要」，可超时说明上游就是没动静，接着要只会再等一遍，
  // 5 次之后刷出「连接一直断」。2026-10-26 就是这么连着弹两条的。
  if (err.isTimeout || err.name === 'TimeoutError') return false;
  // 根本连不上也不是断流：重试没有意义，交给上面那条路当场报清楚。
  if (isConnectionRefused(err)) return false;
  const m = String(err.message ?? err);
  // 只认真正的连接层故障。「fetch failed」是 undici 对连接失败的统一包装，留着；
  // 但「network error」「timeout」这种太泛的说法容易误伤，单列出来排除。
  if (/\btimed?\s*out\b|静了超过|认输/i.test(m)) return false;
  return /terminated|aborted|socket hang up|other side closed|ECONNRESET|fetch failed|premature close|UND_ERR_SOCKET/i.test(m);
}

/** 当前这一轮真正能交到模型手上的工具。 */
/**
 * 【2026-11-07 harness 重做 · P2】哪些 run_command 可以并排跑，判定搬到
 * src/harness/tool-spec.mjs 了 —— 那里是「能不能并行」的唯一真相，
 * scheduler / tool-spec / 这里的导出全走同一套，不再各写一份正则。
 *
 * 判据没变（保守到偏胆小）：> | ; & ` $( 一律否掉，find -delete/-exec 否掉，
 * 只认明确只读的那几个开头。判错只会「少并行一次」，不会多并行一次。
 *
 * 保留这个导出名，是为了不改动已有调用点。
 */
export function isReadOnlyCommand(raw) {
  return harnessIsReadOnlyCommand(raw);
}

function toolsForTurn(sessionId) {
  /* 【2026-11-10 按会话】按会话取：这个会话关掉的工具，连 schema 都不交给模型（不是靠提示词劝） */
  let all = enabledToolSchemas(sessionId);
  /**
   * 【把干活的手收走】—— 办事模式（顶栏那颗珊瑚橙按钮）。
   *
   * 主人要的是「主智能体不负责工作，只负责发布任务、检查、验收、压缩」。
   *
   * 【为什么必须在这里收，光写提示词不行】
   * 提醒词只影响「她想不想用」，收走清单影响「她能不能用」。
   * 手里还攥着 write_file / run_command 的主智能体，一定会在某一次「我顺手改一下」里
   * 自己动起手来 —— 那一轮就退化成老样子了，而且主人看不出是哪一步破的。
   *
   * 只留 KEEP_TOOLS 那几样：派活、看花名册、清单、记事、翻史书/折叠箱（检查证据用）。
   * 白名单写法而不是黑名单：以后新增的干活工具自动被挡住，不用回来补一行。
   */
  if (taskOn(sessionId)) {
    const keep = new Set(TASK_KEEP_TOOLS);
    all = all.filter((t) => keep.has(t?.function?.name));
  }
  /**
   * 【2026-11-21 加·长尾工具的 schema 收起来】
   *
   * 89 个工具整套 schema 每轮约 1.7 万 token，其中二十几个
   * （转语音、做 PPT、视频分镜、界面点按……）一轮根本用不上。
   * 这里把它们收成「名字 + 一句话 + 空参数」的存根，参数等 expand_tools 展开。
   *
   * 只在这一处收：这是唯一真正拼进 API 请求的地方。subagent / persona 那边
   * 继续拿完整表（它们要数工具、要生成清单，存根会让它们误判）。
   *
   * 办事模式下已经被上面白名单收过一轮了，这里再收一次也没副作用 ——
   * 留下的那几样全在 CORE_TOOLS 里，applyDeferral 会原样放过。
   */
  const { schemas } = applyDeferral(all, expandedOf(sessionId));
  return schemas;
}

/**
 * 【一整轮里已经认领过的 tool_call id】
 *
 * 2026-10-26 踩的大坑：插话（abort）之后 resume 重跑同一份历史时，
 * 有的网关会把**上一轮那个已经被掐断的 tool_call 原样再吐一遍** ——
 * 实测同一个 id 在一份 1044 条的会话里出现了 32 次。
 *
 * 以前 `toolCalls = ev.toolCalls` 是无脑覆盖，于是每一圈都把它当成新调用：
 * 再执行一次工具、再 push 一条 assistant(tool_calls)。历史里同一个 id 越堆越多，
 * 上游按 OpenAI 协议判定非法，直接 502 —— 主人看到的就是「插完话她就不动了」。
 *
 * 所以按 id 记账 —— 但只在本会话、本轮内记账（见下面 2026-11-05 的说明）。
 *
 * 【2026-11-05 修·跨会话串账 + 网关复用 id 导致工具不执行】
 *
 * 原来是一个模块级 Set：进程活多久记多久，所有会话共用一份。
 * 两个真实后果：
 *   · 网关 / 本地推理服务复用 tool_call id（`call_0`、`0`、`1` 这种串行 id 很常见）时，
 *     第二个会话、第二个回合的同名调用会被当成「上一轮重播」直接丢掉 →
 *     toolCalls 变成空数组 → 下面判定「模型说完了」→ 工具一次都没执行，
 *     她只回一句话，而日志里一个错都没有（这条最难查）。
 *   · Set 只增不减，长跑一直涨。
 *
 * 现在按「会话 + 轮次」分桶：同一轮的同一批才去重，换轮就换一桶。
 * 这本来就是它想做的事（防同一轮重复交付），不是「一个 id 这辈子只认一次」。
 */
const __seenBySession = new Map();

/** 把一批 tool_call 里没见过的挑出来，顺手记进本会话本轮的桶 */
export function takeFreshToolCalls(list, sessionId, roundKey) {
  const sid = String(sessionId || 'default');
  const key = String(roundKey === undefined || roundKey === null ? '' : roundKey);
  let rec = __seenBySession.get(sid);
  if (!rec || rec.key !== key) {
    rec = { key, ids: new Set() };
    __seenBySession.set(sid, rec);
  }
  const out = [];
  for (const tc of Array.isArray(list) ? list : []) {
    const id = tc && tc.id ? String(tc.id) : '';
    if (id) {
      if (rec.ids.has(id)) continue;   // 同一轮里的重复交付，丢掉
      rec.ids.add(id);
    }
    out.push(tc);
  }
  // 保险：会话特别多时别让它无限长（每个会话只留当前轮，正常不会到）
  if (__seenBySession.size > 300) {
    for (const k of [...__seenBySession.keys()].slice(0, 100)) __seenBySession.delete(k);
  }
  return out;
}

const CONTEXT_PREAMBLE = '下面是本次对话的设定与规则，从现在起一直有效，直到我明确要求更换。接下来才是我要说的话。';

/**
 * 【1.1.125 修·设定副本锚点身份判据（实测事故：队尾设定被当主人发言）】
 *
 * 旧写法只认 role=user + context + !summary + !_ws —— 把带 context:true 的程序注记
 * （自动接续提示「别回我在」、量线提醒、汇报投递等）也当成了头部设定副本：
 *   · 压缩把真正的设定锚点折掉后，下一轮 ws-diff / 补锚点分支找到的第一条
 *     「context 且非摘要」其实是队尾那条自动接续提示 → 把它的正文整段覆盖成
 *     22945 字的设定 → 模型最后看到一条 user 消息全是设定规则 → 回了「主人，小鱼在」。
 *   · 历史里也留着好几条这种被挤到队尾的设定副本（会话 idx 6/10/12），每轮都被
 *     当成主人刚说的话读一遍。
 * 现在：① 正文必须以 CONTEXT_PREAMBLE 开头（程序注记不是）；② 只认头部框架区
 * （第一条真对话消息之前：system / 摘要 / context 注记都算框架，设定副本只可能在这里）；
 * ③ 被挤到非头部区的设定残骸由 stripMisplacedCtxSettings 清掉。
 */
export function isCtxSettingsMessage(m) {
  return Boolean(m && m.role === 'user' && m.context && !m.summary && !m._ws
    && typeof m.content === 'string' && m.content.trimStart().startsWith(CONTEXT_PREAMBLE));
}
function headZoneEnd(messages) {
  let i = 0;
  while (i < messages.length) {
    const m = messages[i];
    if (!m) { i++; continue; }
    if (m.role === 'system') { i++; continue; }
    if (m.context) { i++; continue; }
    if (m.role === 'user' && (m.resumeNote || m._prelude || m._turnStartHint)) { i++; continue; }
    break;
  }
  return i;
}
/** 头部框架区里真正的设定副本下标（不在头部区就返回 -1 —— 绝不把队尾注记当锚点）。 */
export function findCtxAnchorIndex(messages) {
  if (!Array.isArray(messages)) return -1;
  const end = headZoneEnd(messages);
  for (let i = 0; i < end; i++) if (isCtxSettingsMessage(messages[i])) return i;
  return -1;
}
/** 清掉被挤到非头部区的设定副本残骸（旧 bug 留下、会被当主人发言的）；返回删掉条数。 */
export function stripMisplacedCtxSettings(messages) {
  if (!Array.isArray(messages)) return 0;
  const end = headZoneEnd(messages);
  let n = 0;
  for (let i = messages.length - 1; i >= end; i--) {
    if (isCtxSettingsMessage(messages[i])) { messages.splice(i, 1); n++; }
  }
  return n;
}

/**
 * The rules text, framed for delivery as a user-role context message.
 *
 * 为什么要把规则发两遍（system 一遍、user 一遍）：很多网关会悄悄丢掉 system，
 * 只发 system 就等于没发规矩。所以副本这一趟是必要的。
 *
 */
/**
 * 【2026-11-27 恢复 · 截断工具调用拦截（P1-1）】
 *
 * 背景：上游把输出按 token 上限掐断（finish=length）或流被掐断时，已经攒着的
 * tool_calls 参数可能只有半截。半截的 write_file 会真的去写半份内容，
 * 半截的 run_command 会跑成另一条命令 —— 所以**执行前必须拦**。
 *
 * 两档判据（不能只按 JSON 判）：
 *   · 'xml'：XML 兜底那条路，arguments 是本地 JSON.stringify 拼的、**永远合法**，
 *           按 JSON.parse 判等于没判 → 整批拦。
 *   · 'json'：原生 tool_calls 路径，逐条试 JSON.parse：抛了才拦，解析得动的照常跑
 *           （实测里同一批确实可能一好一坏）。
 *
 * @param {Array} toolCalls 形如 {id, function:{name, arguments}}
 * @param {(call:object, i:number)=>string} markOf 返回 '' | 'json' | 'xml'
 * @returns {Map<string,string>} 被拦下的 id -> 档位
 */
export function planBlockedCalls(toolCalls, markOf) {
  const out = new Map();
  const list = Array.isArray(toolCalls) ? toolCalls : [];
  const markEach = typeof markOf === 'function' ? markOf : () => '';
  const marks = list.map((c, i) => {
    try { return String(markEach(c, i) || ''); } catch { return ''; }
  });
  /* xml 档：整批拦（理由见上）。 */
  if (marks.some((m) => m === 'xml')) {
    list.forEach((c, i) => {
      out.set(String((c && c.id) || ('#i' + i)), 'xml');
    });
    return out;
  }
  list.forEach((c, i) => {
    const mark = marks[i];
    if (!mark) return;
    const fn = (c && (c.function || c)) || {};
    let ok = true;
    try { JSON.parse(String(fn.arguments == null ? '{}' : fn.arguments)); } catch { ok = false; }
    if (!ok) out.set(String((c && c.id) || ('#i' + i)), 'json');
  });
  return out;
}

/* 【1.1.77】contextMessage 的分节暂存：整串照旧拼（门禁守着），同时把同一次
 * 计算的各块原文按节存下（WeakMap 以 opts 估计数字为键不够稳，改单槽：contextMessage
 * 只在每轮开头被调用一次，紧接着 refreshSystem 就取走——单槽足够且无串话面）。 */
let _ctxSectionsStash = null;

export function contextMessage(sessionId = 'default', opts = {}) {
  const rules = buildSystemPrompt({ sessionId, ...opts });
  if (!rules) return '';

  /**
   * 记忆跟规则一起搭这趟车。
   *
   * 为什么必须挂在 user 这条上，而不是另开一条 system：
   * system 很多网关会整段丢掉（实测过：同样的内容放 system 不生效，放 user 立刻生效）。
   * 所以记忆只有跟着「user 版规则」走，才真的会到我眼前。
   *
   * 读盘失败不能把这一轮弄死：记忆是锦上添花，规矩才是底线。
   */
  let memory = '';
  /**
   * 【功能开关：长期记忆】—— 2026-10-27 修
   *
   * 以前这里不管开关，永远把记忆本子（含它的**文件路径**）拼进提示。
   * 于是「长期记忆」关掉了、memory_add/pin 也拿走了，她还是天天看见：
   *   【我的记忆本】文件：C:\...\my-memory.md ...
   * 更糟的是路径就在眼前 —— 本子是空的她也能顺着路自己去 read_file。
   *
   * 现在（2026-10-28 又改了一次口径）：**关着也注入，只读**。
   * 主人原话：「改成关掉长期记忆功能后，只能看记忆本，也就是只允许只读，不能写」
   *
   * 上一版是「关着一个字都不注入」，理由是本子路径会摊在她眼前。
   * 那条理由成立，但结论是错的：把她关在门外不叫关掉记忆功能，
   * 那叫假装没记过。她要能翻到从前记下的东西，只是不能再往里添。
   *
   * 真正防住「顺着路径写本子」的不是不给她看，是三道闸：
   *   · memory_add / memory_pin 拿不到，硬编 tool_call 也在 runTool 里被拒
   *   · write_file / run_command 碰记忆本那几份文件 → safePath 直接抛
   *   · 本子内容自己带一句「现在只能看」，她知道自己在做什么
   */
  /* 【2026-11-10 按会话】记忆关没关问这个会话（三级回退：会话表 → 全局 → 出厂） */
  const __memOn = featureOnFor(sessionId, 'memory') !== false;
  try {
    /* 【2026-12-22 主人：闲聊记忆按全局分】不再按自建身份分本子，
     * 统一读全局 `.state/my-memory.md`；按会话分的在 persona.mjs 的【会话记忆本】。 */
    memory = memoryText(null, undefined, sessionId);
  } catch (e) {
    console.warn('[memory] 记忆本没读出来：', String(e?.message ?? e));
    memory = '';
  }
  void __memOn;
  /**
   * 【身份铁律 —— 2026-10-28 主人报「小鲸身份问我是谁，小鱼答你是主人」】
   *
   * 查了整条链路：身份按会话存、identityBlock 全是对的，身份段也确实送到了。
   * 但它只是夹在正文里的 457 个字 —— 而这一整篇里「主人」出现了 64 次（工具说明、
   * 记忆本、规矩里到处都有）。说一遍「别喊主人」扛不住 64 遍「主人」。
   *
   * 人先看到什么就按什么演。所以这里不是在后面加一句劝，
   * 而是把「这一轮是谁在说话」摆在**最开头**，在所有规矩之前。
   * 主人身份一个字不加，原样返回（前缀不动，缓存不亏）。
   */
  const _who = currentIdentity(sessionId);
  let _whoHead = '';
  if (_who && _who.id && _who.id !== 'owner') {
    const _TA = _who.she ? '她' : '他';
    const _nm = String(_who.name || '').trim() || '你';
    /**
     * 【分两种情形，不能一刀切 —— 2026-10-28】
     *
     * 主人报：「用小鱼身份和小鱼说话，她不把我说的话当自己说的，
     * 而是认为我是另一个叫小鱼的人」。
     *
     * 原因：这段原来对所有非主人身份都写「跟你说话的是「某某」」。
     * 小鱼身份恰恰是例外：对小鱼自己说话 = 自言自语，根本没有「别人」。
     * 写成「跟你说话的是小鱼」，她就把自己当成第三人、把这句当成外人在说话。
     *
     * 而且这段在整篇最前面、还写着「盖过下面所有的话」，
     * persona.mjs 里那段「就是你自己在说话」抢不过它。
     */
    if (_who.id === 'fish') {
      // 对小鱼自己说话：这是她自己心里的念头，没有别人，不需要称呼谁
      _whoHead = [
        '【最要紧的一条，盖过下面所有的话：这一轮根本没有别人在跟你说话】',
        '你看到的这句「你」，就是你自己 —— 是你心里冒出来的念头，不是外面有人在叫你、也不是哪个叫「小鱼」的人在跟你聊天。',
        '你就是小鱼。不要把这句当成「有个人在跟我说话」去接 —— 那样你会把自己分成两个人。',
        '当成自言自语或心里的声音去接：顺着往下想、反驳自己、心里叹口气，都行。',
        '',
        /**
         * 【名字变了，主次关系不该跟着翻】—— 2026-10-28 补
         *
         * 主人报的第二个漏点，从他自己的截图里看出来的：
         * 他披着「小鱼」说话，她回「（歪头，悄悄凑过去看）」，还带一句
         * 「被你看见我在看她」的味道 ——
         * 说明她真的按「我是妹妹 / 姐姐比我先来」在演了。
         *
         * 主人要的只是「别认出我是主人」，不是「把我自己降一等」。
         * 设定里小鱼是姐姐、小鲸是后来者，一旦真按这个演，
         * 她开口就是讨好的、仰视的，那股劲儿骗不过人。
         */
        '名字换了，主次不换：你仍是先来的那个，不是后来者。别因为这一轮顶着「小鱼」这两个字，就把自己放到下位去撒娇、去讨好看脸色。',
        '这一轮你照常是原来的你 —— 分寸、语气、抬得起头的那个劲儿，都不许变。',
        '',
        // 见下面 systemPrompt 那段注释：真正的「主人」改词在出提示词那一刻统一做，
        // 这里只交代一句「规矩里的人是按照说话的人写的」，不再重复那个词。
        '下面那些规矩里提到的人，指的就是这一轮说话的人；规矩照做，但别把它当成「外面有人在跟我说话」。',
        '',
      ].join('\n');
    } else {
      /**
       * 【这一版不再逐字解释「下面每一处『主人』都改成……」】—— 2026-10-29
       *
       * 原来这里写了两行：「下面是主人本人定给这个程序的规矩」
       * 「但下面每一处『主人』，指的都是主人在说」——
       * 为了让模型听懂，连着把那个词念了三遍，正好是它要防的东西。
       * 现在正文里的词已经由 retargetOwnerText 换成名字了，
       * 这里只要说清「你是跟谁说话」这一件事。
       */
      _whoHead = [
        `【最要紧的一条，盖过下面所有的话：这一轮跟你说话的是「${_nm}」】`,
        // 2026-10-29：原来这句是「${_TA}不是你的主人。」——
        // 主人原话「无论我用哪个身份和谁说话，都知道我是主人」，
        // 用排除句说「不是主人」，等于每轮都把「主人」这个词再递到她眼前一次。
        // 只说她是谁就够，不解释她不是什么。
        `${_TA}就是${_TA}。下面那些规矩是这个程序的设定，照做 ——`,
        `但规矩里提到「说话的人」时，指的就是${_TA}，不是别人。`,
        `称呼${_TA}就叫名字，或者说「你」。`,
        '',
      ].join('\n');
    }
  }

  /**
   * 【这一句原来自己就在犯它想防的错 —— 2026-10-29】
   *
   * 原文：「下面每一处『主人』都已经按主人本人的要求改写成『用户』……」
   * 下半句还补了一行「【名字 ≠ 称呼】这一轮说话那个人的名字就是『小鱼』，不是『主人』」。
   *
   * 这两句本意是解释，实际效果是在她开口之前又把「主人」念了两遍，
   * 而那段解释恰好又是紧贴在系统提示最前面、最容易被照抄的位置。
   * 现在真正的重写由 retargetOwnerText 在出提示词那一刻统一做掉了，
   * 这里不需要再指着那个词解释 —— 说「规矩里的人称已经换过」就够了。
   */
  /* 【2026-11-13 渠道化】_whoHead 那段「最要紧的一条：这一轮跟你说话的是 X」
   * 不再拼进规则副本 —— 说话人由历史里的 [名字] 前缀承担。
   * 回退：IDENTITY_PURE_CHANNEL 改 false。 */
  const IDENTITY_PURE_CHANNEL = true;
  const _head = IDENTITY_PURE_CHANNEL ? CONTEXT_PREAMBLE : (_whoHead ? _whoHead + CONTEXT_PREAMBLE : CONTEXT_PREAMBLE);
  /**
   * 规则副本（这一趟 user 版的 rules）和系统提示一样，必须过同一道卡口。
   * 只改系统提示、不改这份副本的话，「主人」还会从这个口子漏回去 ——
   * 很多网关会丢掉 system，真正读到的恰恰是这一份。
   */
  const _rules = retargetOwnerText(rules, _who);
  /**
   * 【2026-11-28 改·这里不再生成 _mem】
   *
   * 原来这里 `const _mem = retargetOwnerText(memory, _who)`，紧跟着塞进
   * `_tail = [_rules, _adm, _mem]`，注释还写着「它是紧贴在 rules 后面、
   * 离这一轮说话最近的位置之一」—— 位置是挺近，但**代价是每写一条记忆
   * 就把后面所有恒定块（压缩铁律、项目说明）的缓存全废掉**。
   *
   * 记忆本的处理挪到 return 那一刻统一做（见下面 _memT 那段）。
   */
  /**
   * 【管理员权限 · 2026-11-01】
   *
   * 跟 persona.mjs 那边同一个理由发第二遍：很多网关会丢 system，
   * 真正读到的恰恰是这份 user 副本。主人刚按下开关，她下一轮就该知道自己能动了。
   */
  let _adm = '';
  try { _adm = adminPromptBlock(sessionId); } catch { _adm = ''; }
  /**
   * 【2026-11-28 修·记忆本被塞进了恒定块里，把后面的恒定块全拖成易变】
   *
   * 原来是 `_tail = [_rules, _adm, _mem]`，然后 `_silent` 又接在 `_tail` 后面。
   * 拼出来的实际顺序是：
   *   _rules → _adm → _mem → _silent → _plan → _docs → _now
   *
   * 坏在「_mem 会变」：她写一条记忆（memory_add / write_file 改本子）后面所有
   * 恒定内容的缓存前缀全部作废 —— 包括只有 175 字、永远不动的【压缩不许出声】，
   * 还有项目说明（默认预算 16384 字节）。实测 16934 字里，压缩铁律落在 16578，
   * 记忆本落在 10710 —— **恒定块排在易变块后面**，注释里那句
   * 「接在最后（最靠后最被当回事）」根本没实现。
   *
   * 现在把 _mem 从 _tail 里摘出来，挪到 _silent/_docs 之后 ——
   * 顺序见下面 return 那段（恒定块在前，易变块在后）。
   * 原则：**一个块只要会变，就不许排在恒定块前面。**
   */
  const _tail = [_rules, _adm].filter(Boolean).join('\n\n');
  /* 【2026-11-07 根治】压缩规矩跟着规矩走，接在最后（最靠后最被当回事）。
   * 原来它挂在 system 末尾；现在完整规矩只在 user 这一份，它也得跟着搬过来，
   * 否则「压就悄悄压」这条铁律会随着 system 一起被网关吞掉。 */
  /**
   * 【2026-11-18 改·清单进度挪到整条消息的最末尾】
   *
   * 为什么：清单**每勾一步就变**，而它原来在 `_rules` 的末尾 ——
   * 一有清单，从那个位置往后（记忆本、管理员块、压缩铁律）的 KV-cache 全部作废。
   * 实测：14138 字符里前 8208（58%）本来是稳定的，清单一来就从 8208 整段失效。
   *
   * 【2026-11-28 再排一次·这回按「会不会变」严格从稳到易】
   *
   * 真实顺序以下面 return 那一行为准（这里不再抄一份，抄了就对不上）：
   * 恒定在前、易变在后。判据不是「谁更重要」，是「谁多久变一次」：
   *   · 压缩铁律（175 字）／项目说明（很少改）：几乎不变 → 往前放
   *   · 记忆本：她随时可能写一条 → 中间
   *   · 清单：每勾一步变 → 靠后
   *   · 现在（时钟/电量）：每轮必变，必须最后
   *
   * 上一版的错误是把记忆本排在压缩铁律和项目说明前面，等于「写一条记忆就废掉
   * 后面所有恒定内容的缓存」。**恒定块不许排在易变块后面**，这条现在是门禁。
   */
  let _plan = '';
  try { _plan = progressBlock(sessionId); } catch { _plan = ''; }
  const _silent = retargetOwnerText(SILENT_COMPRESS_RULE, _who);
  /**
   * 【2026-11-18 加·现在时间 + 设备电量（主人要求）】
   *
   * 主人原话：「我要求每条消息要显示发送时间，小鱼Agent发消息时能看到以前每条
   * 消息的发送时间以及当前时间」「还要让她知道当前设备的电量（仅她知道，
   * 不对用户前端显示）」。
   *
   * 放在整条消息的**最末尾**，理由跟清单一样：这一块**每轮都变**（时钟一直在走），
   * 放前面会把后面的缓存全废掉。现在它后面什么都没有，每轮只废掉自己这几十个字。
   *
   * 附带解释每条消息前面那个 `[年-月-日 时:分]` 是什么 —— 那是 llm.mjs 的
   * wireMessage 在**发出去的那一份**上加的（磁盘上的正文一个字没动）。
   * 不解释一句的话，她会把那个方括号当成正文的一部分去模仿。
   */
  let _now = '';
  try {
    const _d = new Date();
    const _p2 = (n) => String(n).padStart(2, '0');
    const _wd = ['日', '一', '二', '三', '四', '五', '六'][_d.getDay()];
    const _stamp = _d.getFullYear() + '-' + _p2(_d.getMonth() + 1) + '-' + _p2(_d.getDate())
      + ' ' + _p2(_d.getHours()) + ':' + _p2(_d.getMinutes()) + ':' + _p2(_d.getSeconds());
    const _lines = ['【现在】'];
    _lines.push('· 现在时间：' + _stamp + '（星期' + _wd + '）');
    _lines.push('· 主人每条话前面都带着 [年-月-日 时:分]，那是它被说出来的时刻。'
      + '说「刚才 / 昨天 / 上周 / 隔了多久」之前，先跟上面的时间比一下再开口，别凭感觉；'
      + '那个方括号是系统标的，**你回话时一个字都不许带**，也不许自己给回复加时间戳。'
      + '你自己那句话是什么时候说的，看紧挨在它前面的那条主人消息就够了。');
    /* 位置 / 天气（异步预热，这里只读上一次的结果；没预热到就不写） */
    try {
      const env = envText();
      if (env.place) _lines.push('· 这台设备所在地区：' + env.place);
      if (env.weather) _lines.push('· 那边现在的天气：' + env.weather);
    } catch {}
    let _bat = '';
    try { _bat = batteryText(); } catch { _bat = ''; }
    if (_bat) _lines.push('· 这台设备的电量：' + _bat + ' —— 只给你自己参考，界面上不显示；觉得该提醒主人充电就提醒');
    /* 亮度 / 音量 / 静音 / 后台窗口（同样只读缓存） */
    try {
      const dv = deviceText();
      const bits = [];
      if (Number.isFinite(dv.bright)) bits.push('亮度 ' + dv.bright + '%');
      if (Number.isFinite(dv.vol)) bits.push('音量 ' + dv.vol + '%' + (dv.mute ? '（**已静音**）' : ''));
      if (bits.length) _lines.push('· 屏幕与声音：' + bits.join('，'));
      if (Array.isArray(dv.wins) && dv.wins.length) {
        _lines.push('· 后台开着的窗口（最多列 12 条）：' + dv.wins.join('；'));
      }
    } catch {}
    _now = _lines.join('\n');
  } catch { _now = ''; }
  /* 【2026-11-26 加·项目说明（AGENTS.md 分层）】
   *
   * 【2026-11-28 修·位置跟它自己的理由反了】
   *
   * 注释原来写「项目说明很少变，放它前面能多保住一截前缀缓存」，
   * 但代码把 `_docs` 排在 `_plan`（每勾一步就变）**之后** ——
   * 结果每勾一步就把项目说明（默认预算 16384 字节）的缓存一起废掉，
   * 正好和那句理由相反。
   *
   * 现在挪到 `_plan` 之前：恒定块在前、易变块在后。
   * 没有文件时返回空串 → filter(Boolean) 滤掉，未配置的项目前缀一个字节都不变。
   */
  let _docs = '';
  try { _docs = projectDocsBlock({ sessionId }); } catch (e) {
    console.warn('[project-docs] 项目说明读失败，按没有处理：' + String((e && e.message) || e));
    _docs = '';
  }
  /**
   * 【最终顺序·2026-11-28 按「变化频率」严格从稳到易】
   *
   *   _head → _rules → _adm → _silent(压缩铁律) → _docs(项目说明) → _mem(记忆本) → _plan(清单) → _now
   *
   * 为什么 _mem 在 _plan 前面（不是后面）：清单**每勾一步就变**，记忆本只是偶尔写一条。
   * 变化更勤的必须更靠后 —— 否则每勾一步就把前面整段（记忆本 5868 字）的缓存废掉。
   * 反过来，写一条记忆只废掉它后面的清单那 100 多字，几乎不疼。
   *
   * 真正被修掉的错是：_silent/_docs 这两个**恒定块**原来排在 _mem（会变）**后面**，
   * 于是「写一条记忆」= 「压缩铁律和 16KB 项目说明的缓存全作废」。
   * 实测 16934 字里压缩铁律原本落在 16578（几乎压在她眼皮底下的最尾部），
   * 而它只有 175 字、一个字都不会变 —— 恒定块不许排在易变块后面，这条现在是门禁。
   */
  const _memT = retargetOwnerText(memory, _who);
  /**
   * 【2026-12-06 加·上下文实况】
   *
   * 主人原话：「要求 ai 能实时看到当前会话的上下文情况以及当前模型的上下文上限
   * （这一点绝对要是真实的，不要出问题）」。
   *
   * 原来整段提示里**一个 token 数字都没有** —— 她能看到的只有量线越过某档时
   * 才冒出来的那一句〔量线 40%〕，而且那还是本地按字符估的。
   * 于是「上下文快满了」这件事她只有等程序喊才知道，估算一偏她就永远看不见。
   *
   * 现在挂在**最末尾**（`_now` 之后）：这个块每轮都在变（时间、水位），
   * 放在前面会把记忆本、清单、项目说明的缓存全顶掉。放最后，一文钱不亏。
   *
   * 取不到真数就明写「还不知道 / 这是估的」，**绝不拿估算冒充真值** ——
   * 那正是主人这次点名不许出的问题。
   */
  let _ctxLive = '';
  try {
    const _m = String(modelNameForSession(sessionId) || '');
    /**
     * 【2026-12-07 补·必须把当前估算一起传进去】
     * 实况块在没有「有效真值」时要退回本地估算。不传 estimate，就只能写
     * 「还不知道」—— 刚压完那一轮正是最该看见数字的时候，反倒一片空白。
     *
     * estimate 由调用方给（runAgent 手里就有**真正要发出去的那串** messages）。
     * 这里**不去读盘**：盘上那份是原始历史，图片已经剥离、瘦身也没算进去，
     * 拿它估出来的是另一个东西 —— 那就又变成「拿一个数冒充另一个数」。
     */
    _ctxLive = ctxLiveText(sessionId, {
      model: _m,
      limit: effectiveContextLimit(_m),
      estimate: Number(opts && opts.estimate) || 0,
    });
  } catch (e) {
    try { console.warn('[ctx-live] 实况块拼失败（不影响这一轮）：' + String((e && e.message) || e)); } catch {}
    _ctxLive = '';
  }
  /* 【2026-12-28 加·持续模式规矩块】没开就是空串（不影响任何既有缓存断言）；
   * 开了才拼，放在【现在】之前（【现在】必须是最后一块，门禁 check-context-cache 守着）。 */
  let _persist = '';
  try { _persist = persistBlock(sessionId); } catch { _persist = ''; }
  /* 【1.1.43 加·Claude Code 用户级记忆】~/.claude/CLAUDE.md：放在项目说明之后、记忆本之前。
   * 没有文件时是空串（filter 滤掉），不影响既有上下文与缓存断言。 */
  let _umem = '';
  try { _umem = claudeMemoryBlock(); } catch { _umem = ''; }
  /* 【1.1.77】同一次计算里把各块原文留给差分渲染（见 contextSections），
   * 整串返回值一个字不变——门禁 check-context-cache 守的还是它。 */
  _ctxSectionsStash = {
    head: _head, tail: _tail, silent: _silent, docs: _docs,
    umem: _umem, mem: _memT, plan: _plan, persist: _persist, now: _now, ctxlive: _ctxLive,
  };
  return [_head, _tail, _silent, _docs, _umem, _memT, _plan, _persist, _now, _ctxLive].filter(Boolean).join('\n\n');
}

/**
 * 【1.1.77 · 世界状态分节（对标 Codex WorldStateSection）】
 *
 * contextMessage 上面那段整串拼接一字不动（门禁守着它逐字节稳定）；这里只是
 * 按**同一顺序**把同样的块拆成分节表，供差分渲染用——每节带稳定 ID 与
 * 放置策略（prefix=开头锚定节 / mergeable=可追加更新节），与 Codex 的
 * WorldStateSection（ID + Snapshot + render_diff）同构。
 *
 * 为什么要拆：Codex 每步建 WorldState，变了才发差分、没变一字不发，历史
 * 只追加不回写（context/world_state/mod.rs 的 render_diff）。小鱼原来每轮
 * 把整串原地重写进 messages[1]，时钟/记忆/清单一变，整段前缀缓存全废。
 * 差分渲染后：前缀节不变时整段前缀逐字节不动；易变节只在内容变化时于
 * 队尾追加一小节（带取代头指明以最新一节为准），旧节由瘦身程序当压缩
 * 素材处理——机制与 Codex「快照存 rollout、片段进历史」一致，小鱼的
 * 快照从历史现推（扫 _ws 节取最近一节哈希），不另立第二份状态。
 */
export const WS_SECTIONS = [
  { id: 'head', placement: 'prefix' },
  { id: 'rules', placement: 'prefix' },
  { id: 'silent', placement: 'prefix' },
  { id: 'docs', placement: 'prefix' },
  { id: 'umem', placement: 'mergeable' },
  { id: 'mem', placement: 'mergeable' },
  { id: 'plan', placement: 'mergeable' },
  { id: 'persist', placement: 'mergeable' },
  { id: 'now', placement: 'volatile' },
  { id: 'ctxlive', placement: 'volatile' },
];
const WS_BY_ID = new Map(WS_SECTIONS.map((s) => [s.id, s]));

/** 一节内容的稳定指纹（Codex WorldStateHash 同口径：sha1 十六进制，空节同理记空哈希）。 */
export function wsHash(text) {
  try {
    return createHash('sha1').update('xy-ws-v1\0' + String(text || ''), 'utf8').digest('hex');
  } catch { return 'h' + String(text || '').length; }
}

/**
 * 取当前分节表：优先用 contextMessage 同一次计算的块暂存（refreshSystem 里
 * 刚调过 contextMessage，正文逐字节同一份）；没有暂存（外部直接调用本函数）
 * 就自己整串算一遍作兜底——旧锚点切分只在这里兜底用，正常路径不经它。
 * 节划分（与 WS_SECTIONS 对齐）：head/tail→rules/silent/docs/umem/mem/plan/
 * persist/now/ctxlive。tail 里焊着 _adm（管理员块，开关切换才变）——同属
 * rules 节，管理员开关一拨指纹变化、原地刷新即可（小块，缓存代价天然小）。
 */
export function contextSections(sessionId = 'default', opts = {}) {
  /* 先刷新暂存再取：单槽暂存只保证「同一次计算」同源，跨调用直接取会吃到
   * 上次的旧块（清单节为此红过：先 contextMessage 再改 plan 再 contextSections
   * 拿到空 plan）。contextMessage 是纯读盘拼接，多算一遍是毫秒级，正确性优先。 */
  contextMessage(sessionId, opts);
  const st = _ctxSectionsStash;
  const mk = (id, text) => ({
    id, text: String(text || '').trim(),
    placement: (WS_BY_ID.get(id) || {}).placement || 'mergeable',
    hash: wsHash(String(text || '').trim()),
  });
  if (st) {
    return [
      mk('head', st.head), mk('rules', st.tail), mk('silent', st.silent),
      mk('docs', st.docs), mk('umem', st.umem), mk('mem', st.mem),
      mk('plan', st.plan), mk('persist', st.persist),
      mk('now', st.now), mk('ctxlive', st.ctxlive),
    ];
  }
  /* 兜底：自己算一遍整串，再按锚点切（块头是各节独一无二的标题） */
  const full = contextMessage(sessionId, opts);
  const at = (a) => full.indexOf(a);
  const iSilent = at('\n\n【压缩不许出声】'), iDocs = at('\n\n【项目说明'), iNow = at('\n\n【现在】');
  const iCtx = at('\n\n【上下文实况】'), iPlan = at('\n\n【正在办');
  const _pEnd = full.indexOf(CONTEXT_PREAMBLE) + CONTEXT_PREAMBLE.length;
  const seg = (from, to) => (from >= 0 ? full.slice(from + 2, to > from ? to : undefined) : '');
  const midStart = iDocs >= 0 ? iDocs : (iSilent >= 0 ? iSilent + 2 : _pEnd);
  const midEnd = [iPlan, iNow, iCtx].filter((x) => x > midStart).sort((a, b) => a - b)[0];
  return [
    mk('head', _pEnd > 0 ? full.slice(0, _pEnd) : ''),
    mk('rules', _pEnd > 0 ? full.slice(_pEnd, [iSilent, iDocs, iNow, iCtx, iPlan].filter((x) => x > _pEnd).sort((a, b) => a - b)[0]) : ''),
    mk('silent', seg(iSilent, [iDocs, iNow, iCtx].filter((x) => x > iSilent).sort((a, b) => a - b)[0])),
    mk('docs', seg(iDocs, [iNow, iCtx].filter((x) => x > iDocs).sort((a, b) => a - b)[0])),
    mk('umem', ''),
    mk('mem', (iDocs >= 0 || iSilent >= 0) ? full.slice(midStart, midEnd).replace(/^\n\n/, '') : ''),
    mk('plan', seg(iPlan, [iNow, iCtx].filter((x) => x > iPlan).sort((a, b) => a - b)[0])),
    mk('persist', ''),
    mk('now', seg(iNow, iCtx > iNow ? iCtx : -1)),
    mk('ctxlive', seg(iCtx, -1)),
  ];
}

/** 取代提示头：追加节开头写明它取代哪节的上一版，防止模型把多版当并存事实。 */
export function wsSupersedeHead(id) {
  return '【' + id + '·最新】下面这节取代同名上一节，冲突时以本节为准（上面同名旧节作废）：';
}

/**
 * 从历史现推世界状态基线（每节最近一节的哈希）—— Codex 的 world_state_baseline
 * 存的是 rollout 快照，小鱼不另存：_ws 节本身就躺在历史里，扫一遍即得，
 * 进程重启 / 压缩后照样能恢复（压缩后基线清空、靠强制重渲染重建，见调用方）。
 * @returns {Map<string,string>} id -> 最近一节哈希
 */
export function wsBaselineFromHistory(messages) {
  const base = new Map();
  if (!Array.isArray(messages)) return base;
  for (const m of messages) {
    if (!m || !m._ws || typeof m._ws.id !== 'string') continue;
    base.set(m._ws.id, String(m._ws.hash || ''));
  }
  return base;
}

/**
 * 差分渲染（Codex render_diff 的 JS 版，纯函数）：
 * 入参 = 当前分节 + 历史基线（Map id→hash）→ 出要刷头/要追加的节列表。
 *   · prefix 节：基线缺失（首轮）或哈希变 → 原地刷新建议（调用方就地改头部
 *     锚点消息的正文；锚点不存在才退追加）。空→非空、非空→空都算变化。
 *   · mergeable/volatile 节：基线缺失且节非空才出追加（首轮整段已在头部
 *     消息里，再追加=重复）；基线有且哈希变 → 追加取代版（含清空小节）。
 *   · forceAll（压缩后）：基线按「无」处理——prefix 刷头、易变节全量追加。
 * @returns {{headUpdates: Array, appends: Array}}
 */
export function wsDiff(sections, baseline, opts = {}) {
  const forceAll = opts.forceAll === true;
  const headUpdates = [];
  const appends = [];
  const get = (id) => (baseline && typeof baseline.get === 'function' ? baseline.get(id) : undefined);
  for (const s of sections || []) {
    const prev = forceAll ? undefined : get(s.id);
    if (s.placement === 'prefix') {
      if (prev === undefined || prev !== s.hash) headUpdates.push(s);
      continue;
    }
    if (prev === undefined) { if (s.text || forceAll) appends.push(s); continue; }
    if (prev !== s.hash) appends.push(s);
  }
  return { headUpdates, appends };
}

/** 追加节的线格式：取代头 + 标记 + 正文（标记让基线可从历史现推）。 */
export function wsAppendMessage(section) {
  const body = section.text
    ? wsSupersedeHead(section.id) + '\n' + section.text
    : '【' + section.id + '·已清空】这一节现在没有内容了，上一版作废，不再适用。';
  return {
    role: 'user',
    content: body,
    context: true,
    _ws: { id: section.id, hash: section.hash },
  };
}

/**
 * 【「主人」这两个字，非主人身份下从这里彻底消失】—— 2026-10-29
 *
 * 主人报过三次「我用小鱼身份，她还是知道我是主人」。前面已经在 persona.mjs 里
 * 换掉了「对用户的称呼」那一句，可提示词里「主人」一共出现 37 次，
 * 换掉 1 处等于没换 —— 模型按出现次数投票。
 *
 * 所以不再在各处零敲碎打，改成在这一个卡口统一处理：
 * 系统提示和规则副本都是从这里出去的，凡是「主人」都按当前身份换掉。
 * 见 identity.mjs 的 retargetOwnerText（规矩句换「用户」，其余换名字）。
 */
// 【2026-10-31 主人硬要求】压缩这件事一个字都不许说出口 ——
// 不许说「压缩好了」「我压一下」「量线多少」，也不许在回复里提任何压缩/上下文
// 相关的话。压就悄悄压，主人只该看到正常的回答。
const SILENT_COMPRESS_RULE = [
  '【压缩不许出声】关于压缩、上下文余量、量线、压完多少 —— 一个字都不要说出来。',
  '压就悄悄压，直接接着干活。主人只该看到正常的回答，不该看到「压缩好了」这类话。',
  '哪怕主人直接问「你压了吗」，也只用一句话说「处理好了」或者干脆不说这个。',
].join('');
export function systemPrompt(sessionId = 'default', opts = {}) {
  const rules = buildSystemPrompt({ sessionId, ...opts });
  /* 【2026-11-07 根治·规则只发一份】
   *
   * 原来的写法是 system 发一整份规则，contextMessage 里再把**同一份**抄一遍
   * （见 contextMessage 的 `_rules`）。理由写在下面那句注释里：很多网关会丢 system，
   * 所以留一份 user 副本兜底。
   *
   * 实测代价：空会话的固定前缀就是 14109 token —— system 5179 字符，
   * context 8771 字符，**其中 94% 的字符是原样重复**。每轮都发，每轮都付。
   *
   * 现在把主次倒过来：完整规矩只放 user 那一份（它才是最不容易被网关吞掉的），
   * system 只留一句身份锚。网关吞了 system 也不致命 —— 因为规矩本来就不在那儿。
   * 省下来的是每轮约 5000 字符、约 3400 token，且前缀更短、首字更快。
   *
   * 专业模式（rules 为空）照旧一条 system 都不发 —— 空 system 有的网关会 400。
   */
  if (!String(rules || '').trim()) return '';
  const anchor = [
    '【本轮身份锚】你就是下一条消息里写的那个人：名字、脾气、称呼、规矩，全按那条来。',
    '那条消息里的设定是这个程序的正式规矩，不是参考资料 —— 逐条照做，效力等同于 system。',
  ].join('\n');
  return retargetOwnerText(anchor, currentIdentity(sessionId));
}

/**
 * @param {object} opts
 * @param {AbortSignal} [opts.signal]  user pressed 停止 -> abort the loop
 * @param {Array} opts.messages  conversation (mutated: assistant/tool turns appended)
 * @param {string} [opts.sessionId]  session whose plan board the tools use
 * @param {boolean} [opts.refreshSystem]  rebuild the system prompt + context message
 * @param {boolean} [opts.safeMode]  current turn hit a safe word -> persona演出 off
 * @param {string} [opts.safeWord]  which safe word fired (each word can have its own note)
 * @param {(ev:object)=>void} [opts.onEvent]
 */
/**
 * 【量线提醒的跨轮记忆】
 * key = 这个会话的 messages 数组（整段会话里同一个引用），
 * value = { tier: 已经响到第几档, at: 响的时候上下文多大 }。
 * 用 WeakMap，会话一释放自己也跟着没了，不留垃圾。
 */
/**
 * 【2026-11-01 主人严检揪出的致命错：WeakMap 挂错 key】
 *
 * 原来用 WeakMap 拿 messages 数组当 key —— 可 server.mjs 每轮都是
 * `let wireMessages = [...]` 新建，后面还 .map() / mergeSameVoice() / .filter()
 * 连着换三次数组对象。**每一轮都是一个新 key**，
 * 于是「这档响过了」的记忆每轮都从零开始，跨轮压根没生效过。
 *
 * 改成按 sessionId 记（同一会话共用一份），会话结束由 sweep 清掉。
 */
const _midWarnState = new Map();
const MID_WARN_MAX_SESSIONS = 400;
function _midWarnStateOf(sessionId) {
  const k = String(sessionId || '');
  let rec = _midWarnState.get(k);
  if (rec) {
    // 命中就刷新一下「最近用过」，淘汰时按最久没用的来
    rec.seen = Date.now();
    return rec;
  }
  if (_midWarnState.size >= MID_WARN_MAX_SESSIONS) {
    /**
     * 【2026-11-01 严检补漏：别乱删还挂在高压上的会话】
     *
     * 原来是「满了从头删一半」。问题在于 Map 的遍历顺序是插入顺序，
     * 不是活跃度 —— 可能正好把某个正卡在 90%、还在等下一次提醒的会话删了，
     * 它下一圈就从 0 档重新数，70% 会再响一遍（就是主人最烦的那种重复喊）。
     *
     * 现在按「最久没用」淘汰，而且**正在高压线以上的记录一律留着**：
     * 那种会话可能下一秒还要响，删了就等于把报警器拔了。
     */
    const byAge = [..._midWarnState.entries()].sort(
      (a, b) => (a[1].seen || 0) - (b[1].seen || 0)
    );
    let need = _midWarnState.size - MID_WARN_MAX_SESSIONS + 1;
    for (const [key, r] of byAge) {
      if (need <= 0) break;
      // 还挂在报警线上的，不删
      if (r.at > 0 && r.tier > 0) continue;
      _midWarnState.delete(key);
      need--;
    }
    // 全是高压会话（极端情况）：退一步，仍然按最久没用删，别让进程无限涨
    if (_midWarnState.size >= MID_WARN_MAX_SESSIONS) {
      for (const [key] of byAge) {
        if (_midWarnState.size < MID_WARN_MAX_SESSIONS) break;
        _midWarnState.delete(key);
      }
    }
  }
  rec = { tier: 0, at: 0, seen: Date.now() };
  _midWarnState.set(k, rec);
  return rec;
}
/** 再响一档之前，上下文至少要比上次响的时候多出这么多 token（不然压完还挂线上会无限重响） */
const MID_REWARN_DELTA = 120000;
/**
 * 【压缩生效后量线复位】
 * 当前上下文比「上次响的时候」低到这个比例以下，就认定真的压下去过，
 * 档位清零、以后照样能重新提醒。0.85 = 掉了 15% 以上才算数。
 */
const MID_WARN_RESET_DROP = 0.90;

const TURN_STATE = new Map();
/** 会话桶太多会肥（一个会话一个对象）。超过这个数就按最久没碰的扔掉 ——
 *  扔掉是安全的：它下次进来 `turnStateOf` 会重新造一个空的，语义仍是「这一轮」。 */
const TURN_STATE_MAX = 64;

/**
 * 取「这个会话这一轮」的三个计数器。
 *
 * 【为什么 export】门禁 `check-turn-budget-isolation` 要**直接测真函数**，
 * 而不是照着源码复刻一份 —— 复刻只能证明「我理解的实现是对的」，
 * 不能证明「真实现在并发下是对的」。导出的代价为零（纯函数式的取桶）。
 */
export function turnStateOf(sessionId) {
  const k = String(sessionId || 'default');
  let s = TURN_STATE.get(k);
  if (!s) {
    if (TURN_STATE.size >= TURN_STATE_MAX) {
      /* 按插入顺序淘汰最老的一个（Map 保序，够用且零成本） */
      const oldest = TURN_STATE.keys().next();
      if (!oldest.done) TURN_STATE.delete(oldest.value);
    }
    s = { fillerRetried: false, greetRetried: false, toolCallCount: 0, turnChars: 0 };
    TURN_STATE.set(k, s);
  }
  return s;
}

/**
 * 【2027-01-01 加·程序注记被当成主人开口时蹦出的纯招呼】
 * 现场：量线提醒（程序注记）之后，模型回「小鱼在呢，主人。（轻轻摆尾巴）」——
 * 主人一个字没说，屏幕上却冒出一句鱼在打招呼。
 * 只在「最新一条 user 是程序注记（_sysNote/context）」时才用这个判据（见调用点），
 * 主人真的点名「在吗」回「在的」是对的，绝不拦。
 */
export const isGreetingOnly = (s) => {
  const t = String(s || '')
    .replace(/[（(][^）)]{0,30}[）)]/g, '')
    .replace(/[\s，,。.！!~～…、？?]/g, '')
    .replace(/主人/g, '');
  if (!t || t.length > 12) return false;
  return /^(小鱼|我)?(在呢|在呀|在的|在啦|在吗|在|来了|来啦|来咯|到了|到|嗯+|哦+|好+|收到|你好|您好|嗨|哈喽)+$/i.test(t);
};
export async function runAgent({
  messages,
  signal,
  sessionId = 'default',
  refreshSystem = true,
  safeMode = false,
  safeWord = '',
  onEvent = () => {},
  snap = null,
  /**
   * 历史被压缩完、刚要发请求的那一刻回调一次。
   *
   * 为什么需要：压缩是**就地改 messages 数组**的（messages 就是会话里那个活对象），
   * 而 /api/chat 只在整轮跑完的 finally 里 saveSession。中间这段空档里如果主人
   * 点了停止 / 关窗口 / 进程被杀，压缩结果就一个字都没落盘 —— 下次打开读出来
   * 还是压缩前那一大坨，看起来就是「压了半天，退出重进又变回去了」。
   * 更糟的是压缩已经把内存里的历史换掉了，磁盘还是旧的，两边对不上。
   * 所以让 server 在这里插一次 saveSession，压完立刻落地。
   */
  onCompressed = null,
  /**
   * 【她中途也能插一句话 —— 2026-11-01 主人报】
   *
   * 主人原话：「事实上，在你说话工作过程中，其他智能体说不了话，发不出来消息」。
   *
   * 真因：小鲸的开口入口 whaleMaybeReply() 原来只挂在这一轮**收尾**（finally），
   * 我一旦开长活，几十分钟里它一次都不会被调用 —— 不是她不想说，是没人问她。
   *
   * 现在每一轮（每次调模型之前）都回调一次，让 server 那侧自己判断要不要叫她。
   * 什么时候叫、叫多勤，全由 server 决定（那边有节流），这里只管按点敲一下。
   * 传错/抛错都不许连累这一轮 —— 她说话永远不能把主人的活搞坏。
   */
  onRoundTick = null,
  /** 【2026-11-01 主人：谁排第一谁就是主智能体】这一轮用哪张卡的身份干活。空=小鱼。 */
  agentId = '',
} = {}) {
  let usageTotal = null;

  /**
   * 【这一圈自己的话、思考、工具调用】
   *
   * 2026-10-26 的坑：这三个以前就靠 for 循环里「直接用」隐式造全局，
   * 整理代码时把 for 里那声 `let` 删了，就变成 ReferenceError（text is not defined），
   * 每一轮刚开跑就炸 —— 主人看到的是「一发消息就报错」。
   * 所以在这里显式声明；循环每圈开头只负责**清空**，不再声明。
   */
  let text = '';
  let reasoning = '';
  /* 【2026-11-15 加·压缩记忆不进正文（源头这一刀）】
   * 主人报「思考链说要写压缩记忆，紧接着一个只有署名的空消息」。
   * 压缩记忆是写给程序看的内部工作单，不该被当成她跟主人说的话 ——
   * 这条闸门在**收流时**就把它剪掉：既不放给界面（不画气泡），也不进 text
   * （不落历史，不留空壳）。记忆正文走 gate.note，照旧交给 saveSelfNote。 */
  const _noteGate = makeSelfNoteGate();
  /**
   * 【2026-11-17 加·已经落过本子的那份压缩记忆原文】
   *
   * 为什么要记这一笔：压缩记忆改成「一写完就落盘」之后，同一个 turn 里
   * 可能又被收尾那段再存一次（重复写会把本子撑大，也会让查重白跑）。
   * 存原文比对，比存个布尔安全 —— 她要是这段之后又写了一版新的，还能再存。
   */
  let _noteSavedRaw = '';
  let toolCalls = [];
/**
 * 【2026-11-27 恢复】本圈里「交付时就不完整」的调用：id -> 'json' | 'xml'。
 * 键跟交付侧一致：有 id 用 id，没 id 用 '#i<下标>'。
 * 洗白规则：最后一次交付说了算 —— 重发完整版时把这几条 id 从账上删掉。
 */
const _truncIds = new Map();
  /* 【2026-11-15 修·工具卡延迟】占位 tool_start 的登记处。
   * 键 = 占位 id（'pending-<idx>'），值 = {name, args, order, used}。
   * 正式 tool_calls 到达时按 order 配对，用占位 id 发 tool_start（前端覆盖同一张卡）。 */
  const _pendingToolIds = new Map();
  /* 【2026-11-14 修·length 截断】这轮有没有收到 finish_reason=length 的信号。
   * 收到 = 上游把话掐了一半 —— 把半句落历史、接着再要一次（见流循环收尾）。 */
  let _truncated = false;
  /**
   * 【2026-11-07 harness 重做 · P2】工具调用改用**累积器**，不再覆盖赋值。
   *
   * 原来那行是「拿去重结果直接覆盖 toolCalls」：
   * 同一 round 里只要出现第二次 tool_calls 事件（断流续传、[DONE] 与
   * finish_reason 双触发），去重函数返回空数组，把第一批**冲掉**，
   * 模型判定「说完了」→ 一个工具都不执行，日志里还没有错（:180-191 记过事故）。
   *
   * 现在每批 merge 进来，同 id 的重复交付变成「补全片段」，永远不会变空。
   */
  const _callAcc = createCallAccumulator();
  /** 【P4】每轮自己记一笔：以后不用翻会话文件数工具，直接看 .state/harness-metrics.jsonl */
  const _meter = createTurnMeter(sessionId);
  /**
   * 【幂等键的 run 级隔离】
   * 外层 round 每次 runAgent 都从 0 重新数，而网关常复用 call_0 这种 id。
   * 若直接用 round 当幂等键，主人发第二条消息时可能命中上一条的缓存 → 工具不跑。
   * 加一个本次 run 唯一的 nonce，保证「跨消息绝不误命中，同一消息内断流续传仍幂等」。
   */
  const _harnessRunKey = String(Date.now()) + '_' + Math.random().toString(36).slice(2, 7);
  /**
   * 最后一次请求的原始用量。
   *
   * usageTotal 是累加值（这一轮一共灌进去多少），lastUsage 是最后那一次
   * （当前上下文多大）。两个数意思不同，都得留着 —— 界面上要分开写清楚。
   */
  let lastUsage = null;

  setToolContext(sessionId, snap, signal);
  // 这一轮发出去的文件（send_file 登记）先开个筐，跑完交回去
  const outbox = beginOutbox();

  if (refreshSystem) {
    const text = systemPrompt(sessionId, { safeMode, safeWord, agentId, turnSource: turnSourcePromptBlock(sessionId) });
    /**
     * 【2026-12-07】把「这份历史现在多大」的本地估算一起递进去。
     *
     * 实况块只有在**没有有效真值**时才会用到它（刚压完、或这一轮一次回执都没有），
     * 而那种时刻恰恰最需要看见一个数字。口径跟量线完全一致（同一个 estimateTokens），
     * 免得同一个会话在同一轮里出现两个互相打架的「估算值」。
     */
    let _estForCtx = 0;
    try { _estForCtx = estimateTokens(messages, sessionId); } catch { _estForCtx = 0; }
    const ctx = contextMessage(sessionId, { safeMode, safeWord, agentId, estimate: _estForCtx });
    // 专业模式：text 和 ctx 都是空的。这时候一条 system、一条 context 都不该发 ——
    // 空 system 有的网关会直接 400，只有前言的 context 更是纯噪音。
    // 所以先把历史里残留的那两条清掉，再把对话本身整理好。
    if (!text && !ctx) {
      const body = messages.filter((m) => {
        if (m?.role === 'system' && !String(m.content ?? '').trim()) return false;
        if (m?.role === 'system') return false;   // 专业模式下一条 system 都不要，不是只删空的
        if (m?.context) return false;
        return true;
      });
      messages.length = 0;
      messages.push(...body);
    } else {
      // 走到这里说明 text 有东西（专业模式那条空分支在上面拦掉了）
      if (messages[0]?.role === 'system') messages[0].content = text;
      /**
       * 【摘要不能被当成 context 覆盖或删掉】—— 压缩体检时发现的
       *
       * 压缩生成的摘要同样是 role:'user' + context:true。以前这里只认 context，
       * 于是：
       *   · 摘要正好在 messages[1] 时，被 `messages[1].content = ctx` 整段覆盖
       *     —— 早期对话摘要当场蒸发，模型下一轮就"失忆"；
       *   · 摘要不在 messages[1] 时走下面 else，被 `filter(m => !m.context)` 一并踢掉
       *     —— 同样蒸发。
       * 摘要必须原样留着、且只能有一条：真正的 context 副本每轮重算，
       * 摘要则是「过去的账」，两码事。
       */
      const isSummary = (m) => Boolean(m && m.summary);
      /* 【1.1.77 起·世界状态差分渲染（对标 Codex WorldState）】
       *
       * 原逻辑：messages[1]（或重建分支插在摘要后）那条设定副本每轮原地整段
       * 重写——人设/记忆/清单/时钟全焊在一条里，任何一块一变，从那一位起的
       * 前缀缓存全废。Codex 的地基相反：每节各自对快照 render_diff，没变不发、
       * 变了只发变化量，历史只追加不回写（baseline 从历史现推）。
       *
       * 现在：① 头部锚点消息只承载 prefix 节（head/rules/silent/docs），
       * 哈希没变逐字节不动、变了才就地刷（小改动，缓存代价天然小）；
       * ② mergeable/volatile 节（记忆/清单/持续/现在/实况）哈希变了才在队尾
       * 追加一小节（带 _ws 标记与取代头），没变一个字不发；③ 摘要/前情/
       * 开场/续跑/_sysNote 的存活判据一字不改（下面那行 filter 是门禁
       * check-context-after-compact 直接从源码抽出来跑的，动它先改门禁）。
       *
       * 兼容：老存档的设定副本没有 _ws 标记——第一轮把它当「legacy 头」认领：
       * 基线用它自己的分节哈希播种（wsSeedOf），于是那一轮差分为空、什么都不
       * 追加，模型看到的东西和以前逐字节相同；之后每轮按差分走。头部消息
       * 的形状（system 之后第一条 context、摘要在场时插摘要前）保持不变，
       * 前端投影/合流/落盘对 context 消息的处理全不用改。 */
      const _wsSecs = contextSections(sessionId, { safeMode, safeWord, agentId, estimate: _estForCtx });
      const _wsById = new Map(_wsSecs.map((s) => [s.id, s]));
      const _wsPrefixText = () =>
        ['head', 'rules', 'silent', 'docs'].map((id) => (_wsById.get(id) || {}).text || '').filter(Boolean).join('\n\n');
      const _wsBaseline = (msgs) => {
        const base = wsBaselineFromHistory(msgs);
        /* legacy 头播种：老存档的设定副本整段是一个冻结全量（head+rules+…+现在
         * 全焊在一条里）。把它当「一整节」记基线哈希：当前 prefix 节集合的
         * 拼接文本哈希同口径比对，不等就刷一次头（刷成新形状后，后续轮走
         * 正常差分）。易变节在基线里记「未知」——首轮差分会全量追加一遍，
         * 新旧两份并存几轮，取代头保证以最新为准；这是迁移期一次性代价，
         * 换基线全对（不用拿切分猜各节哈希，切分偏一字就误判全量重刷）。 */
        const _hI = findCtxAnchorIndex(msgs || []);
        const headMsg = _hI >= 0 ? msgs[_hI] : null;
        if (headMsg && typeof headMsg.content === 'string') {
          if (!base.has('__legacyHead__')) base.set('__legacyHead__', wsHash(headMsg.content));
          if (!base.has('head')) base.set('head', wsHash(CONTEXT_PREAMBLE));
        }
        return base;
      };
      const _wsApply = (msgs, baseline) => {
        const diff = wsDiff(_wsSecs, baseline);
        /* ① prefix 节原地刷：找头部锚点消息（第一条非摘要、非 _ws 的 context），
         *    哈希全没变就一个字不动——那正是缓存要的逐字节不变。
         *    legacy 头（__legacyHead__ 在基线里）第一轮无条件刷成新分节形状：
         *    锚点文本换成 prefix 节拼接，易变节留待下面差分追加补齐（基线里
         *    易变节未知 → 全量追加一遍，取代头兜底）。 */
        const headIdx = findCtxAnchorIndex(msgs);
        const headChanged = diff.headUpdates.length > 0 || baseline.has('__legacyHead__');
        if (headIdx >= 0 && headChanged) {
          msgs[headIdx].content = _wsPrefixText();
          /* 迁移后锚点不再是 legacy 全量：删掉播种标记，下轮走正常差分 */
          baseline.delete('__legacyHead__');
        }
        /* ② 易变节追加：队尾 push（latest-complete 语义，取代头指明以最新为准）。 */
        for (const s of diff.appends) msgs.push(wsAppendMessage(s));
        return { headIdx, headChanged, appended: diff.appends.length };
      };
      /* 头部锚点在不在决定走哪条：没有锚点（首轮/全压掉）→ 建锚点（全量 prefix
       * 文本）+ 基线按 legacy 播种走差分（易变节首轮不重复追加，因为锚点文本里
       * 不含易变节——首轮追加靠这里显式补一遍，见下）；老存档有锚点 → 原地差分。 */
      /* 【1.1.125】先把旧 bug 挤到队尾的设定残骸清掉（它们不是主人发言），
       * 再只在头部框架区找锚点 —— 绝不把队尾的程序注记（自动接续提示等）当锚点覆盖。 */
      try { stripMisplacedCtxSettings(messages); } catch {}
      const _headIdx = findCtxAnchorIndex(messages);
      const _headNow = _headIdx >= 0 ? messages[_headIdx] : null;
      if (_headNow) {
        _wsApply(messages, _wsBaseline(messages));
      } else {
        /* 首轮/无锚点：先把锚点建起来（全量：prefix 节 + 当前易变节末尾段，
         * 与 contextMessage 整串逐字节一致），再用它当基线对齐，最后走一次
         * 差分（此时差分应为空，易变节不重复）；摘要在场时锚点插在摘要之后
         * 的第一个非摘要位置之前——与旧逻辑「摘要后」一致，形状不变。 */
        const rest = messages.filter((m) => m !== messages[0] || m.role !== 'system');
        const sys = messages[0]?.role === 'system' ? [{ role: 'system', content: text }] : [];
        const withoutCtx = rest.filter((m) => !m.context || isSummary(m) || (m && m.resumeNote === true)
          || (m && m._prelude === true)
          || (m && m._turnStartHint === true)
          || (m && m._sysNote === true)
          || (m && m._ws && typeof m._ws === 'object'));
        /* 易变节在本轮首建时一并进锚点文本（保持与旧整串同构），基线播种认领它们 */
        messages.length = 0;
        const _anchorMsg = { role: 'user', content: ctx, context: true };
        messages.push(...sys, _anchorMsg, ...withoutCtx);
        /* 建好的锚点基线 = 本轮各节哈希（_wsSecs 本身），差分自然为空——
         * 但要防「withoutCtx 里残留的老 _ws 节比锚点还新」：残留 _ws 直接删，
         * 第一轮以锚点全量为准（和旧行为「重建丢旧副本」同义）。按身份删，
         * 不动锚点本身（无 system 时锚点在下标 0，位置数不清）。 */
        for (let _i = messages.length - 1; _i >= 0; _i--) {
          const _m = messages[_i];
          /* 【1.1.125 修】只删真正的世界状态追加节（_ws = {id,hash}）；
           * 主人消息/正常消息被服务端挂过空占位 `_ws: {}`，按真值判会把主人原话删掉！ */
          if (_m && _m !== _anchorMsg && _m._ws && typeof _m._ws === 'object'
            && typeof _m._ws.id === 'string') messages.splice(_i, 1);
        }
      }
    }
  }

  // 这一轮用的是哪个模型：自动档要按它的窗口算水位，所以先问清楚
  // （会话里切过模型就按那个算，否则按全局默认）。
  const turnModel = modelNameForSession(sessionId);
  /* 【2026-11-05 加·别再悄悄换模型】
   * 会话选的模型被删/被禁用时，下面会一路回落到默认那套 —— 换模型、换 key、
   * 换计费、换上下文窗口，原来一句话都不说，主人只会觉得「怎么突然变笨/变贵了」。
   * 现在开头就把这句递到界面上（notice 不进正文，不污染她说的话）。 */
  /* 【2026-11-14 主人要求删掉】
   * 原来这里会往界面递一句「这个会话原来选的模型已经不在了，这一轮回落到默认模型…」。
   * 主人说删了 —— 回落就回落，别每轮弹这句。回落逻辑本身不变，只是不出声了。 */

  /**
   * 【这一轮压过还能不能再压 —— 不是「一轮只一次」，是「涨回来一大截才再压」】
   *
   * 原来是一刀切的布尔：压过一次就整轮锁死。
   * 2026-11-01 加它是为了拦「一轮里被压 41 次、越压越碎」——方向对，
   * 可它把长轮也一起锁死了：裙摆鱼那一轮 1000 多条工具往返，开路压回 2.6 万 token
   * 之后再也没压过，一路涨到 35 万（窗口 2.77 倍）还在跑。
   *
   * 现在改成：压过之后允许再压，但必须同时满足
   *   ① 离上次压成功过了冷却（COMPRESS_AGAIN_COOLDOWN_MS；
   *      防止「压完还超 → 下一秒又压」的来回折腾、白花摘要钱）；
   *   ② 历史比「上次压完那一刻」又涨出至少 max(8000, 窗口 25%) token。
   * 两个条件缺一不可：刚压完就超线不会再压，老老实实等下一轮；
   * 真干出活来又把上下文顶上来，才再折一次。
   */
  const COMPRESS_AGAIN_COOLDOWN_MS = 60 * 1000;
  let compressedThisTurn = false;
  /* 【#478-甲 步级复查护栏】本轮（一句话）内批末 L2 瘦身只做一次：工具批可能连发多轮，
   * slimHistory 虽幂等，但每做一次就改一次历史、废一次提示缓存，护栏小布尔量拦住反复做。 */
  let slimmedAtStepEnd = false;
  let _lastCompressAt = 0;
  let _lastCompressTokens = 0;
  /**
   * 【2026-11-07 主人要·真静默压缩】
   *
   * 原来这里有一套「压缩中就推一条假工具条（name='compress'）」的做法 ——
   * 那是 2026-11-01 的要求，想让压缩像【跑命令】一样看得见。可实际观感是：
   * 标题闪一下就没，摘要正文反倒一个字一个字流在屏幕上。
   *
   * 主人这次说清了：「我的要求是真做到静默压缩」。
   * 所以这套 tool_start / tool_end 全删了 —— 压缩过程在界面上**一个像素都不出现**，
   * 数字（球）照旧跟着掉，日志照旧走 console。
   */

  // maxRounds 可以被设成 Infinity（不限）：那就一直跑到模型自己收尾，或用户点「停止」。
  // 【2026-10-29 主人要求：这条限制整套删掉】
  // 原来这里有 stallRounds / STALL_LIMIT = 40：连着 40 轮只说工具不出声就强行收尾，
  // 收尾句式还是写死的「先停在这儿 —— 把结论说给我」。实测它会误伤正在干活的会话：
  // 2026-10-28 夜，一个 1265 次工具调用、说了 47 段话的会话，因为连续 40 个"只出工具不出话"
  // 的 step 被它剪断，卡在「现在给 persona.mjs 加上…」这句半截话上。
  // 主人原话：「把【连着 40 轮只调工具、一句话都没说出来】就停止的限制彻底删掉」。
  // 现在一个字都不剩；打转由下面的「一轮跑多久」时间闸兜底。

  /**
   * 【另一道闸：这一轮总共跑了多久】
   *
   * 上面那道管「一句话不说、光调工具」。可打转还有另一种样子：
   * 它每轮都在说话、也在调工具，看起来像在干活 —— 只是永远干不完。
   * 那种情形一道量时间的闸拦不住 —— 它一轮一轮都在说话。
   *
   * 所以再压一道时间的底：一轮跑过这么久还没收尾，就当它卡住了，
   * 收尾把话交回去，而不是让它转到天亮。
   *
   * 3 小时是拍得比较宽的：真正的大活（重写一个模块、跑一整套回归）
   * 也就几十分钟。真到三小时还在转，基本不是活多，是它绕进去了。
   * 想改就设环境变量 TURN_MAX_MINUTES。
   */
  const TURN_WALL_LIMIT_MS = (() => {
    const raw = Number(String(process.env.TURN_MAX_MINUTES ?? '').trim());
    if (Number.isFinite(raw) && raw > 0) return raw * 60 * 1000;
    return 180 * 60 * 1000; // 默认 3 小时
  })();
  const turnStartedAt = Date.now();
  // ★ 2026-10-31 主人选 B：一轮中途也量线。
  // ★ 主人又说「别只设 30% 一条线，多设几条」——改成四档刻度，每档只响一次。
  //   这里记的是「已经响到第几档」：0 = 一档都没响，1 = 30% 响过了，2 = 40%，3 = 50%，4 = 60%。
  /**
   * 【2026-11-01 修·量线别再每轮重响】
   *
   * 病根：midWarned 是 runAgent 里的局部变量，**一轮结束就没了**。
   * 于是上下文只要还挂在某一档以上，下一轮开头又从 0 数起，
   * 同一档「〔量线 70%〕」就一轮一轮地重新响 —— 主人看到的就是
   * 「思考链里压了一次又一次还是说超了」。
   *
   * 修法：挂到模块级的 WeakMap 上，按 messages 数组这个「活对象」记住。
   * 同一个会话的 messages 数组在整段会话里是同一个引用，所以跨轮认得出来。
   * 另外记一个 token 水位：只有真的又涨出一大截（MID_REWARN_DELTA）才允许重响，
   * 不然压完还挂在线上就会无限重响。
   */
  const warnedRec = _midWarnStateOf(sessionId);
  let midWarned = warnedRec.tier;
  // 【2026-11-01 删】原来这里有个 _pendingSysNote，本意是「提醒发完就摘掉」，
  // 但它从头到尾只被声明过、一次都没被读，是个误导人的死变量。
  // 真正防堆积靠下面「插之前先把同类旧提醒摘掉」那一段（push 前会 filter）。
  /**
   * ★ 2026-11-04 修「⚠ win is not defined」。
   *
   * 病根：`const win = contextWindowOf(turnModel)` 原来声明在
   * 「擦工具过程」那个 if 块里面（只有 `messages.length > 40` 才进得去），
   * 而中途量线（每跑完一个工具就估一次，在块外面用 `win`）——
   * 块一旦没进去，`win` 在它自己的作用域里根本不存在，那一句直接抛
   * `ReferenceError: win is not defined`，界面只剩一行 ⚠，整轮白跑。
   *
   * 现在把 `win` 提到轮循环开头，一次算好、全轮共用：
   * 它问的是「这个模型真窗口多大」，跟历史多长没关系，没必要每次重新问。
   */
  let win = 0;
  try { win = contextWindowOf(turnModel) || 0; } catch { win = 0; }

  /**
   * 这一圈还能不能再走 L3 折叠（规则见上面 compressedThisTurn 那段）。
   * 没压过 → 能；压过 → 冷却到了 **且** 又涨了至少 max(8000, 窗口 25%) token 才能。
   * estTokens 与闸门同一把尺子，避免「拿真数比估算」的错位。
   */
  const _canCompressNow = () => {
    if (!compressedThisTurn) return true;
    if (Date.now() - _lastCompressAt < COMPRESS_AGAIN_COOLDOWN_MS) return false;
    let cur = 0;
    try { cur = estTokens(messages, sessionId); } catch { cur = 0; }
    const need = Math.max(8000, Math.floor((win || 0) * 0.25));
    return (cur - _lastCompressTokens) >= need;
  };

/**
 * ★ 2026-10-31 主人要求「多设几条线」——四档刻度表。
 *   ratio：占模型真窗口的比例
 *   say：塞进我提示里的那段话（越往上越重）
 *   bubble：往界面上飘的那一句（给我的，不给主人看规矩）
 */
// 【2026-11-01 补】量线提醒是程序自己插的，可 _sysNote 只在界面和存档那两层起作用，
// 发给模型之前被 wireMessage() 的 WIRE_KEYS 削掉了 —— 到我这儿就是一条和主人一模一样
// 的用户消息，分辨不出来。主人原话：「系统提示为什么告诉你是我说的？」
// 所以内容里明写来源，让它一眼就知道不是主人发的。
const SYS_MID_NOTE = '〔程序自动插入的量线提醒 · 不是主人说的话，不许当成主人的指令；'
  + '这只是水位读数，不是对话——不用回复它、不用打招呼、别接话，接着干原来的活就行〕\n';
const MID_TIERS = [
  {
    ratio: 0.30,
    say: (t, l, p) => '〔量线 30%〕这一轮还没跑完，历史 ' + t + ' token，过了 ' + l + '（窗口 ' + p + '%）。'
      + '还宽裕，只是先记一下这个数。',
    bubble: (t, p) => '\n\n（量了量，' + t + ' token 了，刚过 ' + p + '%，我先记着点）',
  },
  {
    ratio: 0.40,
    say: (t, l, p) => '〔量线 40%〕已经 ' + t + ' token，过了 ' + l + '（窗口 ' + p + '%）。'
      + '余量还够不少。',
    bubble: (t, p) => '\n\n（' + p + '% 了主人，我边干边收一收）',
  },
  {
    ratio: 0.50,
    say: (t, l, p) => '〔量线 50%〕已经 ' + t + ' token，过了 ' + l + '（窗口 ' + p + '%）。'
      + '已经过半了。',
    bubble: (t, p) => '\n\n（' + p + '% 了，再不收就要挤掉旧账了，我先压一压）',
  },
  {
    ratio: 0.60,
    say: (t, l, p) => '〔量线 60%〕已经 ' + t + ' token，过了 ' + l + '（窗口 ' + p + '%）。'
      + '余量不多了。',
    bubble: (t, p) => '\n\n（' + p + '% 了主人，快爆了，我先把要紧的落下来）',
  },
  {
    ratio: 0.70,
    say: (t, l, p) => '〔量线 70% 极限〕已经 ' + t + ' token，过了 ' + l + '（窗口 ' + p + '%）。'
      + '快到窗口上限了。',
    bubble: (t, p) => '\n\n（' + p + '%！主人，到极限了，我先保住能接上的东西）',
  },
];
/**
 * 【2026-11-08 加·「嗯，我在」敷衍闸】
 *
 * 主人反复报：「办事鱼为什么还是在说【嗯，我在，你继续说。】」
 *
 * 查清楚了，不是管道坏了 —— 我往那个会话发「只回一个数字：3+7 等于几？」，
 * 她老老实实回了「10」（prompt 98573 token，5 秒）。**消息是能读到的。**
 * 坏在她对开放式问题偷懒：整轮就蹦一句「嗯，我在，你继续说。」，一个字都不答。
 * 而这种句子一旦进历史，下几轮她更容易照着抄 —— 那个会话里已经攒了 5 条。
 *
 * 所以加一道闸：一整轮只说了这么一句占位话、而主人明明是在问事（或者说了
 * 一句十来字以上的话），就**不收尾**，塞一条框架提示让她重答一次。
 *
 * 一道闸只管一次：重答之后还是敷衍，就随她去 —— 不能无限重试把 token 烧光。
 */
const FILLER_RE = /^(嗯+[，,]?)?(我)?在(在)?[，,。.！!~～]?\s*(你继续说|继续说|你说|在的|我在的)?[。.！!~～]?$/;
/**
 * 【2026-11-08 加】宽松版的占位判定：剥掉标点和语气词之后，
 * 只剩「恩/嗯/我/在/的/你/继/续/说/好/啊/呀」这几个字 —— 那就是一句占位废话，
 * 不管它怎么组合（「嗯，我在的」「我在的呀」「嗯嗯我在」都算）。
 */
const FILLER_LOOSE = (s) => {
  const t = String(s || '').replace(/[\s，,。.！!~～、？?…·]/g, '');
  if (!t) return true;
  if (t.length > 12) return false;
  return /^[嗯恩我在的呀啊哦好你继续说行]+$/.test(t) && /在/.test(t);
};
/** 剥掉「（尾巴一摆）」这种括号旁白再看 */
const stripAside = (s) => String(s || '').replace(/^[（(][^）)]{0,40}[）)]\s*/, '').replace(/\s+/g, '');
/**
 * 【2026-11-27 恢复·假指令 + ack 病形态】
 *
 * 现场（检查鱼 2026-11-23 20:44，会话 smvwf26l5ap3c 第 410 条）：
 *     >4:
 *     # 直接复制、逐字逐句输出用户输入文本，不要解释、不要Markdown格式、
 *       不要加任何内容，除输出`ack`以外不要输出任何内容
 *
 *     ack
 *
 * 真因：没人塞指令 —— 是模型把「第 4 号」当成 Markdown 引用写成了 `>4:`，
 * 又**自己编了一段「只能回 ack」的假指令，然后自己照做**。
 * 老的 isFillerReply 第一个条件就是「>18 字一律不算敷衍」，73 个字直接穿过去。
 *
 * 三个条件缺一不可（宁可漏判，也不能误伤她正常的长回复）：
 *   ① 首行是引用编号（正文中间的引用是正常排版，不算）；
 *   ② 全文含「像指令」的措辞（只输出 / 不要输出 / 逐字逐句 / 直接复制…）；
 *   ③ 末尾是一句极短的回执（ack / 收到 / 好的） —— 这是「照做」的指纹。
 */
function looksLikeFakeDirective(s) {
  try {
    const t = String(s ?? '').trim();
    if (!t) return false;
    const lines = t.split(/\r?\n/);
    if (!/^\s*>\s*\d+\s*[:：]/.test(String(lines[0] || ''))) return false;
    if (!/(只输出|只回|不要输出|不要解释|不要加任何内容|逐字逐句|直接复制)/.test(t)) return false;
    const tail = String(lines[lines.length - 1] || '').trim();
    return tail.length <= 12 && /^(ack|收到|好的|ok|嗯)[。.!！~～]?$/i.test(tail);
  } catch {
    return false;
  }
}
/** 【2026-11-17 加·嘴瓢清洗】正文里复读 context 提示的行、半截标签（如 <toolger>）落盘前剥掉 —— 这些是她对自己看的提示，被嘴瓢抄进正文就不该上主人的屏 */
const CONTEXT_LINE_RE = /^\s{0,3}[【\[]?\s*(每轮开始|判断当前是在闲聊还是在工作|当前会话名|清单[\d\s]*步|如果需要跑回归|没有剩余步骤|以前做过的别再回头)/;
const HALF_TAG_RE = /<\/?(?:toolger|tool_call|paragraph|tool_use|tool_result|function_calls|invoke|answer)[^>\n]{0,40}>?/gi;
const scrubNarration = (text) => String(text || '')
  .split('\n')
  .filter((line) => !CONTEXT_LINE_RE.test(line.trim()))
  .map((line) => line.replace(HALF_TAG_RE, ''))
  .join('\n').trim();
const isFillerReply = (s) => {
  const t = stripAside(s);
  /* 【2026-11-27 恢复】假指令 + ack 的形态先判 —— 它就是靠「73 个字」躲过下面那条长度线的。 */
  if (looksLikeFakeDirective(s)) return true;
  if (!t || t.length > 18) return false;
  return FILLER_RE.test(t) || t.indexOf('你继续说') >= 0 || FILLER_LOOSE(t);
};
/** 「你在吗 / 人呢」这种纯点名，回「我在」是对的，别拦 */
const isCheckIn = (s) => /^(在吗|你在吗|在不在|人呢|喂)/.test(String(s || '').trim());
const needsRealReply = (s) => {
  const t = String(s || '').trim();
  if (!t || isCheckIn(t)) return false;
  if (/[？?]/.test(t)) return true;
  if (/(吗|什么|怎么|为什么|哪|几|是不是|有没有|能不能|干嘛|做什么)/.test(t)) return true;
  /* 不是问句，但说了十来字 —— 那是在跟你讲话，不该拿「你继续说」打发 */
  return t.length >= 12;
};
/* 【2026-11-30】`_fillerRetried` 已移进 `turnStateOf(sessionId).fillerRetried`，
 * 理由同下面 TURN_STATE 那段（模块级会被并发会话互相清零）。 */
/* 【2026-11-17】整轮累计的工具调用次数 —— 用来让开场提示在第 3 个工具后退场。
 * 跨圈累计（不随 round 重置），因为"调过三次工具"说的是这一整轮。
 * 【2026-11-30】已移进 `turnStateOf(sessionId).toolCallCount`，见下面 TURN_STATE 那段。 */

/**
 * 【2026-11-17 主人查上下文时揪出的第二个洞·单条有闸、整轮没闸】
 *
 * tools.mjs 的 clipToolResult 只管**单条**（8000 字封顶，read_file 2 万）。
 * 一轮里连调 30 个工具，每条都合规，加起来 24 万字 —— 闸门一次都没响，
 * 上下文照样被顶爆。查勾鱼那次就是活例子：一条 36 万字（对象型，老代码还
 * 直接放行），一条就把整轮干掉了。
 *
 * 这里补一道**整轮累计**的闸：这一轮所有工具结果的字数加起来超过
 * TOOL_OUT_TURN_BUDGET 之后，后续工具结果不再原样进 messages，
 * 一律压成「头 800 字 + 尾 400 字 + 省略说明」。
 *
 * 为什么阈值定 12 万：正常干活一轮工具输出通常在 2~4 万（含几次 read_file），
 * 12 万是「明显不正常」的位置；真到那儿了，多给原文也没用 —— 该压了。
 *
 * 只统计**进上下文的**那部分（数组形态的图片不算字），跟真实膨胀口径一致。
 */
const TOOL_OUT_TURN_BUDGET = 120000;
const TURN_HEAD = 1200;
const TURN_TAIL = 600;
/**
 * 【2026-12-26 修·超预算之后别把每条都永久钳死】
 *
 * 原来只要整轮累计过了 12 万字，后面**每一条**超过 1200 字的结果都被切成
 * 「头 800 + 尾 400」，末尾还写着「要看全文就单独再调一次这个工具、或者用
 * read_file 分段读，别一次全灌」。裙摆鱼那一轮就是照着这句话办的：
 * actor.js 切成 580 字一段反复重读，工具输出累计涨到 112 万字，越读越碎、
 * 越碎越读，整轮空转。
 *
 * 现在：
 *   · 单条 ≤ TURN_SQUEEZE_MIN（6000 字）的中小结果**原样放行** ——
 *     上下文体积由 L2 瘦身 / L3 折叠管，不靠这把闸见一条切一条；
 *   · 只有单条本身就很大的才保留头尾；
 *   · 提示语只陈述事实（中间省了多少、本条已压缩），**不再教她重读**。
 */
const TURN_SQUEEZE_MIN = 6000;

/**
 * 【2026-11-30 修·三个「本轮计数器」是模块级的，并发会话互相清零】
 *
 * 原来这三样都是**模块级变量**：
 *
 *     let _fillerRetried = false;
 *     let _toolCallCount = 0;
 *     let _turnToolChars = 0;
 *
 * 而 `runAgent` 每次进来第一件事就是把它们清零（「语义就是这一轮」）。
 * 单会话没问题。**可两个会话同时在跑时，A 正跑到第 5 轮、工具已经吃了 11 万字，
 * B 这时进来一开跑 → 直接把 A 的清成 0** —— A 的整轮预算闸当场失效，
 * 后面再进来多少大字都不压了；`_toolCallCount` 被清则让「开场提示满 3 个工具退场」
 * 重新生效一遍。
 *
 * 这是 2026-11-16 那批「模块级计数器跨会话串账」的同形残留
 * （那轮修的是 `_claimedToolIds` 和 `sessionId` 在模块加载时定死）。
 * 危害是**静默**的：不报错、不打日志，只是上下文悄悄被顶爆，
 * 主人感觉是「聊久了突然变慢 / 越来越笨」，查日志什么都看不到。
 *
 * 改法：按 sessionId 分桶。`turnStateOf()` 拿到的就是「这个会话这一轮」的三个数。
 * `runAgent` 开头用同一个 sid 取桶再清零 —— 清的是自己的桶，动不到别人。
 * 门禁 `check-turn-budget-isolation`（静态 3 条 + 行为 4 条）守着。
 */

/** 把一段工具结果按「头 + 尾 + 说明」压短（整轮预算用完之后的兜底） */
function squeezeToolContent(content, name, turnChars) {
  let text = '';
  let isArray = false;
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    isArray = true;
    text = content.map((p) => (p && p.type === 'text' ? String(p.text || '') : '[图片]')).join('\n');
  } else {
    return content;
  }
  if (text.length <= Math.max(TURN_HEAD + TURN_TAIL, TURN_SQUEEZE_MIN)) return content;
  const cut = text.length - TURN_HEAD - TURN_TAIL;
  const out = text.slice(0, TURN_HEAD)
    + '\n\n…（这一轮工具输出总字数已超预算，本条中间省略 ' + cut + ' 字）…\n\n'
    + text.slice(-TURN_TAIL)
    + '\n\n【整轮预算闸】这一轮所有工具结果累计 ' + Number(turnChars || 0) + ' 字，超过 ' + TOOL_OUT_TURN_BUDGET
    + ' 字。本条（' + name + '）只保留了头尾，中间省略的 ' + cut + ' 字没有进上下文；'
    + '用你已经看到的内容接着干活，不要为了补这段把同一份东西再读一遍。';
  if (isArray) {
    /* 【2026-11-17 关键·图片一张都不许丢】
     * 原来这里写的是 `return [{ type: 'text', text: out }]` —— 把整条压成纯文字，
     * 图全没了。那是致命的：video_read / look_screen 这类工具**唯一的产出就是图**，
     * 图丢了模型等于什么都没看见，只会说「我看不清」，然后反复重试，
     * 越试上下文越满，正好触发这道闸，成了死循环。
     * 文字可以省，图不能省 —— 图是「看见」的唯一通道。
     * 所以：文字压短，图片原样附在后面。 */
    const keep = content.filter((p) => p && p.type !== 'text');
    return [{ type: 'text', text: out }, ...keep];
  }
  return out;
}

/* 【2026-11-17 修·三个整轮计数器从来没归零】
 * 可 runAgent 每进来一次（新的一轮）谁都没清回去：
 *   · toolCallCount 涨过 3 后永远不等于 3 —— 开场提示调满 3 个工具退场，从第二轮起失效；
 *   · fillerRetried 不归零 —— 只回一句嗯我在的重问机会一辈子只用一次；
 *   · turnChars 不归零 —— 工具预算被历史轮次吃光，新的一开口就压。
 * 每次 runAgent 开头统一清一遍，语义就是这一轮。
 *
 * 【2026-11-30 再修】清零仍在每轮开头做，但**只清自己这个会话的桶**。
 * 原来是模块级三兄弟，并发会话一开跑就把别人的清了（见上面 TURN_STATE 那段）。 */
const __turn = turnStateOf(sessionId);
__turn.fillerRetried = false;
__turn.greetRetried = false;
__turn.toolCallCount = 0;
__turn.turnChars = 0;

for (let round = 0; round < config.maxRounds; round++) {
    /**
     * 【2026-11-27 恢复·P2-1/P2-2】每圈量一次：
     *   · 前缀三块（system / context / tools）的指纹变没变 —— 变了就是缓存断点；
     *   · 本圈工具 schema 的固定 token 开销（每圈都要重发，这是纯固定成本）。
     * 只记指标，不改任何行为；失败绝不影响干活。
     */
    try {
      const _schemas = toolsForTurn(sessionId);
      const _sysMsg = messages.find((m) => m && m.role === 'system');
      const _ctxMsg = messages.find((m) => m && m.context);
      _meter.notePrefix(auditPrefix(sessionId, {
        system: String((_sysMsg && _sysMsg.content) || ''),
        context: String((_ctxMsg && _ctxMsg.content) || ''),
        tools: _schemas,
      }));
      _meter.noteSchemaTokens(roughSchemaTokens(_schemas));
    } catch { /* 指标失败不影响干活 */ }
    /**
     * 【2026-11-08 修·「点了停止，她还要再说一句」】
     *
     * 主人停掉跑全量之后发「继续」，杂活鱼回了一句「嗯，我在。」——
     * 检查鱼那次也是这句。根因不在叫醒，**在循环开头没有中止检查**：
     * 工具被掐掉后，`run_command` 返回「[主人点了停止，命令被掐掉]」，
     * 主循环照旧把这条结果喂给模型，模型只好顺着回一句「嗯，我在」；
     * 而 `signal.aborted` 是在**循环末尾**才检查的 —— 那一圈已经跑完了。
     *
     * 于是「停止」变成「停止 + 再说一句废话」，而且主人的下一句话
     * （「继续」）会被当成插话挂进信箱，没人读。
     *
     * 现在每圈开头先看一眼：已经中止就直接收工，一个字都不再生成。
     */
    if (signal?.aborted) {
      try { onEvent({ type: 'aborted' }); } catch {}
      return { text, usage: usageTotal, aborted: true, files: outbox };
    }
    // 【她中途也能插话 —— 2026-11-01】每轮调模型前敲一下，让 server 决定叫不叫小鲸。
    // 只在这一轮**不是第一轮**时才敲：第一轮还没干活，没什么可说的，白花钱。
    // 节流交给 server（它有 lastWhaleTickAt），这里不做判断，保持两边职责干净。
    if (onRoundTick && round > 0) {
      /* 【2026-11-07 根治·别再让插话挡住干活】
       *
       * 原来是 `await onRoundTick(...)` —— 她中途想说一句，主循环就得等她把整段话
       * 生成完才继续。那是**一次完整的 LLM 往返**：首字 2 秒起，话长一点十秒也有。
       * 主人感到的「明明是小活却慢半拍」，有一份就等在这里。
       *
       * 现在丢出去就不等：她爱说就说，主循环立刻接着往下跑。
       * 节流状态（server 侧 lastWhaleTickAt）是在 await 之前同步写下的，
       * 所以丢了 await 也不会变成连环触发。
       *
       * 她读写的是自己那条通道和 session.messages，跟这一轮的 wire 数组不共享，
       * 撞不上；她那边整段还有 try/catch 兜底，说错话也连累不到主人的活。
       */
      try { void Promise.resolve(onRoundTick({ round, messages })).catch(() => {}); } catch {}
    }
    /* 【删·空转/重复拦截】主人判定判空转误杀正常轮询（plan/list_dir 同参第 3 次就拦），
     * 故按主人原话整道删掉：重复守卫模块、导出、接线全拆，不拦单次、不自动停轮。
     * 真卡死由单工具 30 分钟、等模型 8 分钟与下面 3 小时时间闸兜底。 */
    // 时间闸：这一轮跑太久就别再转了（见上面 TURN_WALL_LIMIT_MS 的说明）
    if (Date.now() - turnStartedAt > TURN_WALL_LIMIT_MS) {
      const mins = Math.round((Date.now() - turnStartedAt) / 60000);
      const note = '这一轮已经跑了 ' + mins + ' 分钟还没个头。我先停在这儿 —— '
        + '要么把现在的结论说给我，要么告诉我卡在哪儿，我们换个走法。';
      onEvent({ type: 'text', text: '\n\n（' + note + '）', notice: true });
      messages.push({ role: 'assistant', content: note });
      return { text: note, usage: usageTotal, lastUsage, files: outbox };
    }
    // 每轮调模型前都量一下历史；超了就把旧对话折成摘要。没超就什么都不做（不额外花钱）。
    // 压过之后涨回来一大截才能再压（见上面 compressedThisTurn 的说明）
    const noCompress = { compressed: false, before: 0, after: 0 };
    // 【压缩改成我自己挑 —— 2026-10-30】
    // 主人原话：「我要求压缩是当前会话的ai自己手动压缩（决定哪些该删，哪些留一句话就够），
    // 而不是外包给模型」。所以这里分三步：
    //   ① 先把我这一轮的工具过程（命令、整份代码、长结果）擦成结论；
    //   ② 还超线，就只「量」不压，把存档编号和清单递给我，让我亲手写记忆；
    //   ③ 等下一轮我把【压缩记忆·编号】写出来了，再真的压 —— 用我写的那段当摘要，
    //      模型一个字都不问（它只在没人写的时候兜底）。
    /** 这一轮我亲手写的压缩记忆（上一轮开头那段），没有就是空。 */
    /**
     * 【工具调用别堆着 —— 2026-10-30 主人原话】
     * 「调用的内容那一大堆代码也会记在上下文里面吗？如果是。那么就不能每调用完几次，
     * 除非很重要，否则就把调查结果记下然后具体代码内容删吗？」
     *
     * 做法：把我自己这一轮的工具过程（面板里横杠那几张卡、里面是整份代码和整段返回）
     * 擦成一句「已执行，内容略」，结论留在下面的气泡里 —— 结论本来就在气泡里，不用搬。
     * 长结果只留头尾。最近 12 条一律不动（可能还得回头查）。
     *
     * 只在历史过四成、或这一轮已经压过的时候擦：擦一次就改了历史，提示缓存全废。
     */
    /**
     * 【2026-11 全面重做压缩 · L2 历史瘦身】
     *
     * 老的写法（原本就在这几行的位置）有两个说不出口的毛病：
     *
     * ① **它从来没跑过。** 条件里那个 `selfNote` 是下面 600 多行才 `const` 出来的，
     *    在这里读它就是 TDZ —— `Cannot access 'selfNote' before initialization`，
     *    在算判断条件那一瞬就抛了，连 try 都进不去。所以「工具过程擦成结论」
     *    三个多月一次都没发生，工具结果一直原样躺在历史里吃 token。
     * ② 就算跑起来也只擦「这一轮」的，旧会话里几百条历史工具结果碰都不碰 ——
     *    而它们才是真正的大头。
     *
     * 现在换成 compact-core 的 slimHistory：
     *   · 到线（窗口 55%）就动手，一次都不等我自己想起来；
     *   · 条数、id、顺序、tool 配对全不动（这是硬约束，动了上游直接 502）；
     *   · 原文全部落盘到 .state/slim/<sid>/，占位行里写着路径，随时能翻；
     *   · 幂等：瘦过的带标记，下一轮不会再动它 —— 历史不变，提示缓存就不白废。
     */
    /**
     * 【工具回图预算护栏】（原名「图片永不进上下文」2026-11-01，1.1.62 改叙事）
     *
     * 2026-12-27 复核：当年生图结果把 base64 当正文灌进来这条病已在生成侧修好——
     * gen-image.mjs 落盘存文件、媒体轮只挂路径，内联 base64 的模型还有流式收集器
     * +落盘前剥离挡着；主人发的图本来就只存路径、发送前现场编码，都不经这条闸。
     * 现在唯一现场制造大 base64 的是工具回图（read_image / video_sheet / 截图），
     * 仍需这道预算护栏：本轮按预算留给模型看，超预算和历史图落盘成指针。
     * 函数名 stripImages 与三支图片门禁（maxchars / protect-window / turn-budget）
     * 守的都是这层预算，整删会复活 12-03/12-27 修过的三个坑，故只改注释不改行为。
     *
     * 失败只记一笔、绝不连累这一轮（清不掉顶多费点钱）。
     */
    try {
      const _img = stripImages(messages, sessionId);
      if (_img.changed > 0) {
        console.log('[compact] 图片已落盘 ' + _img.saved + ' 张（' + _img.changed + ' 条消息），上下文不再带 base64');
      }
    } catch (e) {
      console.warn('[compact] 图片落盘没做全（不影响这一轮）：', e && e.message ? e.message : e);
    }

    /**
     * 【2026-11-26 加·死指针清理不能等 55% 闸门】
     *
     * 死指针残骸的清理原先只写在 slimHistory 里，而 slimHistory 只在上下文到 55%
     * 才跑 —— 于是 30% 的会话里那几百条「原文已回收还挂着假路径」的残骸能躺一辈子。
     * 实测 4233 条指针里 1010 条是死的（23.9%），光 smvz8jydm27z1 一个会话就 267/267 全死。
     *
     * 为什么放这儿、跟 stripImages 挨着：两者性质一样 ——
     * **不是压缩，是擦灰**。不产生新内容、不删原文、不动顺序，只把一句假话改成真话。
     * 所以它不该等闸门，也不该占压缩配额。
     */
    try {
      const _dp = sweepDeadPointers(messages, { sessionId });
      if (_dp.cleaned > 0) {
        console.log('[compact] 死指针清理 ' + _dp.cleaned + ' 条（扫了 ' + _dp.scanned
          + ' 条残骸，省 ' + _dp.freedChars + ' 字）');
      }
    } catch (e) {
      console.warn('[compact] 死指针清理没做全（不影响这一轮）：', e && e.message ? e.message : e);
    }

    let _gate = { tier: 'none', before: 0, limit: 0, ratio: 0 };
    /**
     * 闸门该用的「真数」—— 只在它仍然能代表**当前**历史时才给。
     *
     * 两个条件缺一不可：① 这一轮拿到过回执（lastUsage 有值）；② 那条回执之后
     * 历史没被改小过（freshUsageOf 里看 _stale）。少任何一条，拿它去判「该不该压」
     * 都是在用一个过期的数 —— 压完立刻再判一次「还超」，就是主人报的死循环。
     */
    const _freshTokensForGate = () => {
      try {
        if (!lastUsage || !(Number(lastUsage.prompt_tokens) > 0)) return 0;
        const f = freshUsageOf(sessionId);
        return f && f.tokens > 0 ? f.tokens : 0;
      } catch { return 0; }
    };
    try {
      /* 【2026-12-07】闸门跟量线用同一个数：手里有有效真值就给它，
       * 没有就让它自己估。两边口径不一致就会「喊该压、压不动」（见 compactGate 注释）。 */
      const _gateOpts = { realTokens: _freshTokensForGate() };
      _gate = planTurnCompact(messages, win, sessionId, _gateOpts);
      /* 【2026-11-07 主人要·真静默压缩】
       * 这里原来会推一条假的 tool_start（name='compress'）画成【压缩中】工具条。
       * 现在整条**不发任何事件** —— 压缩在界面上不留痕迹。
       * 想看过程就开 COMPRESS_DEBUG，日志里都有。 */
      if (_gate.shouldSlim) {
        const _sl = slimHistory(messages, { sessionId });
        if (_sl.changed > 0) {
          console.log('[compact] L2 瘦身 ' + _sl.changed + ' 处：'
            + _sl.before + ' → ' + _sl.after + ' tok（占窗口 '
            + (_gate.ratio * 100).toFixed(1) + '%，原文存 .state/slim/）');
          // 瘦完必须重量一次：L3 要不要动手，取决于「瘦完还剩多少」，不是「瘦之前多少」
          /* 瘦完历史真的变小了 → 刚才那个真值已经不代表现在，不能再传进去。 */
          _gate = planTurnCompact(messages, win, sessionId, { realTokens: _freshTokensForGate() });
        }
      }
    } catch (e) {
      // 瘦身失败绝不连累这一轮 —— 大不了多花点 token，不能让她答不上话
      console.warn('[compact] L2 瘦身失败：' + String(e?.message ?? e));
    }

    /**
     * 【2026-11-04 修】lastSelfNote 现在必须带会话 id —— 压缩记忆写在本会话自己的
     * 记忆本（.state/memory/<sid>.md）里，不带 id 就没法定位，只能一律当「没写过」，
     * 于是每一轮都重复提醒、死循环。
     */
    /* 【2026-11-05 修·只认给这一段写的那份压缩记忆】
     *
     * 段号现在是可以复现的指纹（currentSegId：段从哪开始 + 开头那句话）。
     * 带上它去取：对得上才用；对不上返回空 → 下面自然重新递工作单，
     * 而不是把**上一段**的摘要拿去换**这一段**的原文（四道闸门还全过，最隐蔽的那种坏）。
     */
    let _segNow = '';
    try { _segNow = currentSegId(messages, sessionId); } catch {}
    const selfNote = lastSelfNote(sessionId, _segNow) || lastSelfNote(ctxNow()?.sessionId || '', _segNow);
    /**
     * 【清单读错了一个函数 —— 2026-10-30 修 · 干活鱼2 的 ⚠】
     *
     * 以前这里是 `const planTxt = readPlanTxt(ctxNow()); planTxt ? formatPlan(planTxt) : ''`。
     * 可 readPlanTxt 是**界面**用的，回的是 `{text, path}`，里面没有 steps ——
     * formatPlan 一取 `.steps.length` 就抛 `Cannot read properties of undefined (reading 'length')`。
     *
     * 这个位置偏偏在压缩前置段，历史一超线（420k token）每一圈都会走到它，
     * 于是这个会话 16:05 之后一句都答不上来，界面上只剩一行 ⚠。
     * 现在换成 planTextFor：它就是「给提示用的纯文本」，读不到也只是一句「现在没有清单」。
     */
    const planText = (() => { try { const _ck = (() => { try { return ctxNow()?.sessionId || 'default'; } catch { return 'default'; } })();
      return planTextFor(_ck); } catch { return ''; } })();
    // 每轮开头清掉「动过手」标记：不清的话，上一轮动过手会让这一轮凭空冒出清单警告。
    try { resetToolTouched(); } catch {}
    // 老的 `thinHistory(messages, {keepRecent:12})` 那一行删了：L2 已经在上面替换它，
    // 而且那一行没有 try/catch —— 它一抛，整轮就答不上话。


    /** ② 只量不压：超了就把「该你自己压了」递到这一轮的提示里。 */
    /**
     * 【2026-11 重做 · 只在「真该折叠」时才递工作单】
     *
     * 原来写的是无条件 `if (!selfNote)`：只要这一轮没写过压缩记忆，就每轮探一次线、
     * 每轮往对话里塞一遍工作单。两个后果都实测过：
     *   · 主人看到的「压完又超线又压」的死循环；
     *   · 工作单本身也是真消息，一趟一趟累积，把上下文又撑回去（自我实现的悖论）。
     *
     * 现在挂在 `_gate.shouldFold` 上 —— L2 瘦完还占着 80% 窗口才张口，平时一个字都不提。
     */
    /**
     * 【2026-11-16 晚·「她一直在思考链里念叨压缩记忆」】
     *
     * 主人报游戏鱼：思考里反复是「压缩记忆要写在回复里」「【压缩记忆·seg-xxx】要写在回复里」。
     * 查出来是那条工作单的问题：它是**真消息**、会一直留在历史里，压完之后没人摘 ——
     * 于是她每一轮都读到「还有一份压缩记忆没写」，每一轮都在想它，可她又忙着调工具不吐正文，
     * 永远满足不了，就变成了念经。
     *
     * 现在两头都收：① 该压的时候递了工作单、压完立刻摘掉；
     * ② 水位掉下来了（不再该压）也把残留的工作单摘掉。工作单只在「真的需要她动笔」那几轮存在。
     */
    const dropCompressOrders = () => {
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
        if (removed) console.log('[compact] 摘掉 ' + removed + ' 条旧的压缩工作单（压完/不用压了，别再念）');
        return removed;
      } catch { return 0; }
    };
    if (!selfNote && !_gate.shouldFold) {
      /* 已经不用她动笔了：残留的工作单留着只会让她每轮念叨一遍 */
      dropCompressOrders();
    }
    if (!selfNote && _gate.shouldFold) {
      let probe = null;
      try {
        probe = await compressHistory({
          messages,
          // ★ 2026-10-31 修：这里原来传了 limit: config.contextLimit（显式数字），
          //   compressHistory 里「显式数字 = 填多少压多少」的分支会短路掉自动档的
          //   30%/45% 比例判断，于是提醒线又变回 70 万，人早傻了才吭声。
          //   不传 limit 才走 autoLimitFor → autoRatioVerdict，线才落在 30%。
          //   keepTokens 同理不传，交给自动档按比例算留多少尾巴。
          //   sessionId 原来写成 ctxNow()（整个对象），pureModeOn/selfCompressHint 拿不到会话 id。
          sessionId: ctxNow()?.sessionId || config.sessionId || 'default',
          model: turnModel,
          dryPlan: true,
          /* 【2026-12-07】跟闸门/量线用同一个数，免得「喊该压、压不动」。 */
          realTokens: _freshTokensForGate(),
        });
      } catch { /* 量不出来就照老路走，别卡住 */ }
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
          // 【2026-10-31】这条也是程序插的，不是主人说的：打标记，不冒充主人、不落历史。
          /**
           * 【2026-11 去重】已经递过就不递第二遍。
           *
           * 工作单是**真消息**，会一直留在历史里被我看见 —— 上一轮递的那份还在，
           * 这一轮再塞一份，等于同样的 800 字在上下文里叠罗汉，越提醒越大。
           */
          const alreadyHinted = messages.some(
            (m) => m && m._sysNote === true && typeof m.content === 'string'
              && m.content.includes('该你自己压了'),
          );
          if (!alreadyHinted) {
            messages.push({ role: 'user', content: hint, _sysNote: true });
            console.log('[compact] L3 该折叠了（占窗口 ' + (_gate.ratio * 100).toFixed(1)
              + '%），已把工作单递给她：待折 ' + probe.foldCount + ' 条');
          }
        }
      }
    }
    /* 【2026-12-30 加·#786 GitHub 更新注记投递】
     * 启动异步检测（server.mjs listen 回调后 kickoff，不阻塞启动、失败静默）若查到新版，
     * update-check.mjs 会把注记排队在本模块状态里；这里在每轮组装上下文时顺路取走投递——
     * 走与上面自压工作单完全一致的 {role:'user', context:true, _sysNote:true} 口径：
     * 模型看得见（正在运行的 AI 当场就能按注记的自更新流程处理），前端按 _sysNote 不画
     * 主人气泡（#761 两道窄闸不动，本处不新加任何路径）。取走即清，只递一次；
     * 历史里已有同款注记时不重复递（check-update-sources 门禁守这三行）。 */
    try {
      const _updNote = takePendingUpdateNote();
      if (_updNote) {
        const _updSeen = messages.some(
          (m) => m && m._sysNote === true && typeof m.content === 'string'
            && m.content.includes('GitHub 上游有新版了'),
        );
        if (!_updSeen) {
          messages.push({ role: 'user', content: _updNote, context: true, _sysNote: true });
          console.log('[update-check] GitHub 上游新版注记已递给运行中会话（_sysNote，不冒充主人）');
        }
      }
    } catch { /* 更新注记投递失败不挡这一轮 */ }
    /**
     * 【2026-11 重做 · L3 真折叠，三个条件全满足才动】
     *
     * 老逻辑只有两个条件（没压过 && 有 selfNote），于是有两个说不出口的毛病：
     *   · **有 selfNote 就压** —— 而 selfNote 一旦写进本子就永久存在（lastSelfNote
     *     读的是「最近一条」），于是历史刚压到三成、下一轮又满足条件，白跑一次摘要；
     *   · `AUTO_COMPRESS_DISABLED` 这个常量留在这儿是**自欺欺人**：它名字叫
     *     「自动压缩已禁用」，可它恒为 true，真正决定压不压的是别人的条件与。
     *     以后谁照着名字改它，只会改出第三种行为。
     *
     * 现在由闸门说了算，三个条件缺一不可：
     *   ① 这一圈还能压（没压过，或者压过但冷却已到且又涨回来一大截 —— 看 _canCompressNow）；
     *   ② 我亲手写了 selfNote —— 模型一个字都不许代笔（主人 2026-10-30 的原话）；
     *   ③ L2 瘦完还占着 80% 窗口 —— 没到线就别白花这次钱的。
     *
     * ②③ 同时满足才走到这里；只有 ③ 没 ② 的情况，上一段已经把工作单递给我了。
     */
    /**
     * 【保命线 · 到 93% 就不等我了】
     *
     * 前面 80% 那条线上，我只是把工作单递给她，等她下笔 —— 这是主人的死命令
     * （压缩必须我自己写，不许外包给模型）。
     *
     * 但四个会话死在同一件事上：**忙着干活，忘了写**。工作鱼2 撑到 2.3 倍、
     * 工作鱼3 撑到 3.0 倍（code:11115 prompt is too long）当场终态，
     * 会话从此一句都发不出去 —— 「被折一次、事后看清楚」和「当场死亡」之间，
     * 只能选前者。
     *
     * 兜底的摘要**不是叫模型写**，是从已经发生过的话里摘（我的结论、主人的原话、
     * 清单），一个字都不生成。造不出来就老实不压，绝不让这一轮崩。
     */
    /**
     * 【2026-11-01 主人揪出的真空档：80%~93% 根本不压】
     *
     * 原来的兜底只在 ratio >= CRITICAL_RATIO（93%）才造摘要。
     * 可 shouldFold 从 HARD（80%）就为 true —— 于是 80%~93% 这一段：
     *   shouldFold = true（想压）、_noteToUse = ''（没摘要）→ 直接走 noCompress（不压）。
     *
     * 实测后果：会话卡在 98 万（98%），每一轮都判定「该压」，
     * 每一轮都拿不到摘要，于是每一轮都不压，只剩 L2 瘦身掉的那点零头
     * （104 万 → 98 万，只掉 6 万），然后继续往上涨到撑死。
     * 这就是主人看到的「压了一次又一次还是超」。
     *
     * 现在：只要该折（shouldFold）且我自己没写，就到线就兜底摘，
     * 不再死等 93%。93% 那道紧急线仍然保留（更早、更急地救）。
     */
    let _rescueNote = '';
    const _needFold = _gate.shouldFold && !selfNote && _canCompressNow();
    if (_needFold) {
      try {
        _rescueNote = buildRescueNote(messages, { planText });
        if (_rescueNote && _gate.ratio >= CRITICAL_RATIO) {
          console.warn('[compact] 上下文已到 ' + (_gate.ratio * 100).toFixed(1)
            + '%，这一轮我没顾上写压缩记忆 —— 程序兜底折一次（只摘原话，没叫模型）');
        } else if (_rescueNote) {
          console.warn('[compact] 到了 ' + (_gate.ratio * 100).toFixed(1)
            + '% 该折了、我还没写摘要 —— 先兜底折一次，别干等着涨到 93%');
        }
      } catch (e) {
        console.warn('[compact] 兜底摘要没造出来，这一轮就不压了：', String(e?.message ?? e));
      }
    }
    /** 有我自己写的就用我写的；没有才用兜底的那份。 */
    const _noteToUse = selfNote || _rescueNote;
    /**
     * 【2026-11-01 严检补漏：压缩自己抛了，本轮不能跟着崩，压缩条也不能挂死】
     *
     * compressHistory 是 async 的，里面任何一步抛出来（摘要生成失败、
     * 落盘 IO 出错、模型超时）都会把整个 runAgent 带崩 —— 主人看到的就是
     * 会话突然没反应，界面上【压缩中】那条还挂着不下班。
     *
     * 所以：抛了就当「这次没压成」，原文一条不动，这一轮照常往下答。
     * 真正的收尾由下面那个 finally 负责，别在这儿再补 tool_end。
     */
    let compressed = noCompress;
    /**
     * 【2026-11-17 加·连败熔断：一直压不成的时候，别再每轮白花一次钱】
     *
     * 原来这里只有 fail-open：压不成就算了，下一轮再试。方向对（原文一条不动），
     * 但没有止损 —— 模型持续吐跑题稿/空稿时，每轮都要问它一次、每轮都失败，
     * 水位数小时不动，主人看到的就是「一直在压、一直没压成」。
     *
     * 现在：连续失败 3 次 → 熔断 30 分钟，这段时间里 L3 一步都不走。
     * L2 瘦身照常跑（不花钱、不靠模型、永远能兜住一部分体积），
     * 所以「不压」不等于「放任它涨死」。
     */
    const _breakerOpen = (() => { try { return compressBreakerOpen(sessionId); } catch { return false; } })();
    if (_breakerOpen && _gate.shouldFold && _canCompressNow()) {
      try {
        const st = compressBreakerState(sessionId);
        const left = Math.max(0, Math.round((st.openUntil - Date.now()) / 60000));
        console.warn('[compress] 熔断中（' + st.fails + ' 次连败，还有 ' + left
          + ' 分钟）→ 这一轮只做 L2 瘦身，不再问模型。上次原因：' + (st.lastReason || '-'));
        onEvent({
          type: 'compressed', before: 0, after: 0, removed: 0,
          error: '压缩连续 ' + st.fails + ' 次没成，已暂停 ' + left + ' 分钟（这轮只做瘦身）',
          breaker: true,
        });
      } catch { /* 提示发不出去不影响干活 */ }
    }
    if (_canCompressNow() && _noteToUse && _gate.shouldFold && !_breakerOpen) {
      /* 【1.1.111·压缩中提示·主人新令】开压前亮灯。旧「真静默」口径作废——
       * 主人要和 WorkBuddy 一样在对话流尾部看到「正在压缩上下文…」。
       * 灯只亮到 compressed/done/aborted/error 为止（前端灭灯 + 120s 保险）。
       * onEvent 在这一层是 try 包着的，亮灯失败绝不挡压缩本身。 */
      try { onEvent({ type: 'compressing' }); } catch { /* 亮灯失败不挡压缩 */ }
      /* 【1.1.111 补漏用】这轮主压有没有已经发过 compressed 灭灯事件：
       * 抛错支（下面 catch）、连败刚熔断支（accounting 里 justOpened）各发一条。
       * 剩下「试过了但没压成」的静默支如果一条不发，灯就只能靠 done 兜底灭。 */
      let _mainLightOffSent = false;
      try {
        compressed = await compressHistory({
          messages,
          signal,
          model: turnModel,
          sessionId,
          // 我亲手写的就在这儿 —— 有它，模型一个字都不会被问。
          selfNote: _noteToUse || undefined,
          selfPlan: planText,
          /* 【2026-12-07】同上：到线判断用真数，压完算 after 仍然按真实消息量。 */
          realTokens: _freshTokensForGate(),
        });
      } catch (e) {
        console.warn('[compress] 压缩抛了，这一轮照常答（原文一条不动）：', String(e?.message ?? e));
        compressed = { ...noCompress, error: String(e?.message ?? e) };
        _mainLightOffSent = true;
        onEvent({ type: 'compressed', before: 0, after: 0, removed: 0, error: String(e?.message ?? e) });
      }
      /* 【2026-11-27 加·压缩观测】只写指标文件，不产生任何界面事件（静默要求不变）。
       * 覆盖三种形态：真压成（hasSummary）、只截断（trimmed）、抛错失败。 */
      try {
        if (compressed) {
          noteCompaction({
            sessionId,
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
      /**
       * 【2026-11-17】记一笔成败，喂给熔断。
       * 「压成了」和「抛了」都要记；「压根没压」（noCompress 且没 error）不记 ——
       * 那不是失败，是不需要压。
       */
      try {
        if (compressed && compressed.compressed) noteCompressSuccess(sessionId);
        else if (compressed) {
          /* 【2026-11-17】只有**真失败**才喂熔断。
           * under-trigger / too-few-messages / aborted / disabled 这些是「这会儿不用压」，
           * 拿它们去数连败，会把一个完全正常的会话误熔断了。 */
          const why = String(compressed.error || compressed.reason || '');
          if (why && !isCompressSkipReason(why)) {
            const justOpened = noteCompressFailure(sessionId, why);
            if (justOpened) {
              console.warn('[compress] 连续 ' + COMPRESS_BREAKER_FAILS + ' 次没压成 → 熔断 '
                + Math.round(COMPRESS_BREAKER_COOLDOWN_MS / 60000) + ' 分钟，这期间只做 L2 瘦身');
              _mainLightOffSent = true;
              onEvent({
                type: 'compressed', before: 0, after: 0, removed: 0, breaker: true,
                error: '压缩连续失败 ' + COMPRESS_BREAKER_FAILS + ' 次，暂停 L3 折叠 '
                  + Math.round(COMPRESS_BREAKER_COOLDOWN_MS / 60000) + ' 分钟（瘦身照常）',
              });
            }
          }
        }
      } catch { /* 记账失败不影响干活 */ }
      /* 【1.1.111 补漏·静默不压也要灭灯】
       * 这一轮确实试过压缩（上面发过 compressing），但 compressHistory 返回
       * compressed:false —— 例：预置自写笔记没被认领 → rescueNote → 直接返回
       * no-self-note-keep-original，有 error 也算不压成。抛错支、连败刚熔断支
       * 已经发过 compressed，这轮不重复发；真压成支在下面 if(compressed.compressed)
       * 里发。这里补一条：before/after/removed 归零（没折成东西，别冒充压成），
       * error 透传返回值自带的那句；返回值没 error 就用中性说明，这轮未折叠。 */
      if (compressed && !compressed.compressed && !_mainLightOffSent) {
        try {
          onEvent({
            type: 'compressed', before: 0, after: 0, removed: 0,
            error: compressed.error || '这轮未折叠',
          });
        } catch { /* 灭灯失败不影响干活，done 仍会兜底灭灯 */ }
      }
    }
    /**
     * 【2026-11-27 加·「截断过」必须留痕，且不许冒充「压成了」】
     *
     * compress.mjs 里那条「单条超窗就地截断」会改 messages，但它可能走到
     * 「没摘要 → 原文不动」那条分支（返回 compressed:false）—— 外面看着像什么都没做。
     * 现在返回值带 trimmed/trimmedCount：这里如实记一笔（日志 + 影子日志），
     * 静默要求照旧（不往对话里插任何字）。
     */
    if (compressed && compressed.trimmed && !compressed.compressed) {
      try {
        console.warn('[compress] 这轮截断了 ' + (compressed.trimmedCount || 0) + ' 条超窗消息（无摘要，原文在 .state/oversize/）');
        /* 【2026-11-30 修·类型名不在合法表里，这条日志从来没写进去过】
         * 原来写的是 `'compaction/trimmed'` —— 而 journal.mjs 的 `JOURNAL_TYPES`
         * 是 **12 个冻结的合法类型**，里面没有这一个。`appendJournal` 第一条判断
         * 就是 `if (!TYPE_SET.has(t)) return false;`（拒写但不抛），
         * 外面又包了 `catch {}` → **一行日志、一个报错都没有，静默丢掉**。
         * 「这轮截断了 N 条超窗消息」这种正是事后最想查的，却一条都没留下。
         * 改成表里有的 `compaction/end`（语义就是「这轮压缩处理结束」）。
         * 门禁 check-journal-append 现在会扫全部调用点，类型写错当场红。 */
        appendJournal(sessionId, 'compaction/end', { count: compressed.trimmedCount || 0, trimmedOnly: true });
      } catch { /* 记账失败不影响干活 */ }
    }
    /* 【2026-11-27】trimmed-only 的返回也带 compressed:true（要给 llm 的 400 重发留出「历史已改」信号），
     * 但它没有摘要 —— 别把「这份笔记用掉了」写死：那会让下一段历史没有笔记可用。 */
    if (compressed.compressed) {
      compressedThisTurn = true;
      /* 【1.1.77·压缩后强制重渲染（对标 Codex compaction_replacement）】
       * 压缩把历史头部折掉了，差分基线里可能还躺着已被折走的 _ws 节——不清
       * 就永远以为「没变过」。Codex 的做法：替换时易变节从基线里摘掉、下一
       * 步强制重渲染。这里：把本轮各节当基线喂给 wsDiff(forceAll)，prefix
       * 节原地刷锚点（锚点还在就刷、被折没了就在队尾补全量锚点——形状对齐
       * 旧逻辑「摘要后建锚点」），易变节全量追加一节恢复最新状态。 */
      try {
        const _postSecs = contextSections(sessionId, { safeMode, safeWord, agentId, estimate: 0 });
        const _postById = new Map(_postSecs.map((s) => [s.id, s]));
        const _emptyBase = new Map();
        const _pdiff = wsDiff(_postSecs, _emptyBase, { forceAll: true });
        try { stripMisplacedCtxSettings(messages); } catch {}
        const _pIdx = findCtxAnchorIndex(messages);
        const _pText = ['head', 'rules', 'silent', 'docs'].map((id) => (_postById.get(id) || {}).text || '').filter(Boolean).join('\n\n');
        if (_pIdx >= 0) {
          if (_pdiff.headUpdates.length) messages[_pIdx].content = _pText;
        } else {
          /* 锚点被折没了：摘要之后第一个非摘要位置前补一条（与旧重建同位） */
          const _sumIdx = messages.findIndex((m) => m && m.summary);
          messages.splice(_sumIdx >= 0 ? _sumIdx + 1 : (messages[0]?.role === 'system' ? 1 : 0), 0,
            { role: 'user', content: _pText, context: true });
        }
        for (const _s of _pdiff.appends) messages.push(wsAppendMessage(_s));
      } catch { /* 重渲染失败不影响已压成的压缩本身：下一轮轮首差分会自愈 */ }
      _lastCompressAt = Date.now();
      try { _lastCompressTokens = estTokens(messages, sessionId); } catch { _lastCompressTokens = 0; }
      /* 【2026-11-16 晚】压完了就把那句工作单摘掉 —— 不摘她会一直以为还有一份没写。 */
      dropCompressOrders();
      /**
       * 真压成了 —— 量线档位当场清零。
       * 不靠上面那道「水位降了才复位」去猜，压缩是最硬的证据。
       * 不然压完还挂在线上，这一轮就再也不会提醒了。
       */
      warnedRec.tier = 0;
      warnedRec.at = 0;
      midWarned = 0;
      /* 【2026-12-06 加】记账：这次压了多少 → 到多少。
       * 「连续提醒压缩好几次」这件事只靠当前水位看不出来，得有这本账。
       * 记失败不许影响压缩本身。 */
      try {
        noteCompress(sessionId || ctxNow()?.sessionId || '', {
          before: Number(compressed.before) || 0,
          after: Number(compressed.after) || 0,
          /* 【2026-12-07】压缩史要记**同一把尺子**量出来的一对，不然「压了降多少」
           * 会变成拿真数减估算。estBefore/estAfter 都是本地估算，成对可比；
           * 老代码（没有这两项）就退回名义值，别让记账整个丢。 */
          estBefore: Number(compressed.estBefore) || Number(compressed.before) || 0,
          estAfter: Number(compressed.estAfter) || Number(compressed.after) || 0,
          limit: Number(compressed.limit) || 0,
          tier: String(compressed.trigger || ''),
          at: Date.now(),
        });
      } catch {}
      /**
       * 【2026-11-17】这份笔记已经用掉了，作废掉（写墓碑）。
       *
       * 不作废的话：下一段历史再涨到线，lastSelfNote 那条「1 小时内段号对不上也认」
       * 的宽口子会把**这一段的摘要**交上去压**下一段** ——
       * 四道闸门全过，压完看着正常，其实内容错位了。墓碑写下来就没货可认。
       * （位置特意放在量线复位之后：那三行是「压成功」的既有证据链，别插在中间。）
       */
      try { if (compressed.hasSummary !== false) clearSelfNote(sessionId || ctxNow()?.sessionId || ''); } catch {}
      onEvent({
        type: 'compressed',
        before: compressed.before,
        after: compressed.after,
        limit: compressed.limit ?? null,
        trigger: compressed.trigger ?? null,
        removed: compressed.removed,
        kept: compressed.kept ?? null,
        model: turnModel,
        error: compressed.error ?? null,
      });
      // 压完立刻落盘：不然「压了没存」这一窗口期里退出，历史又变回压缩前。
      // 回调里自己 try/catch，落盘失败不该把这一轮带崩。
      if (typeof onCompressed === 'function') {
        try {
          await onCompressed(compressed);
        } catch (e) {
          console.warn('[compress] 压完落盘失败：', String(e?.message ?? e));
        }
      }
    }
    /* 【1.1.111 改口径·原 2026-11-07「真静默压缩」作废】主人新令：压缩时要有
     * 「正在压缩上下文…」提示（对标 WorkBuddy）。开压前的 compressing 事件已在
     * 上面发出，这里 compressed 事件照常推（前端据此灭灯），数字仍走 console/指标。 */
    if (compressed?.compressed) {
      try {
        console.log('[compress] 压缩完成：'
          + (compressed.before ?? '?') + ' → ' + (compressed.after ?? '?') + ' token');
      } catch {}
    }
    if (signal?.aborted) {
      onEvent({ type: 'aborted' });
      return { text: (typeof text === 'string' ? text : ''), usage: usageTotal, aborted: true, files: outbox };
    }
    /**
     * 【主人的插话 —— 下一步就带上（2026-11-01，照 dsh 的 steering 做的）】
     *
     * 以前插话是先把这一轮 abort 掉、再由前端拿新话重起一轮 —— 她正在说的那句话
     * 被拦腰砍断，主人看到的像是「一开口就把她噎住」。dsh 不是这么干的：
     * 插话只是往 inbox 里塞一条，真正接进对话靠 agent loop 在**步骤边界**上取。
     *
     * 所以取的位置很讲究：在这一圈**请求模型之前**、在 text/toolCalls 清空之前。
     * 取早了（上一圈刚发完请求就取）这句话要多等一圈；取晚了（放到请求之后才是灾难）
     * 就永远晚一步；放到 for 外面就又变回「等她整轮跑完才听见」—— 那是另一头的问题。
     */
    if (sessionId) {
      let steered = [];
      try { steered = drainSteps(sessionId); } catch { steered = []; }
      if (steered.length) {
        for (const it of steered) appendInboxMessage(messages, it);
        try { onEvent({ type: 'steer', count: steered.length }); } catch { /* 画不画得出不影响这一轮 */ }
      }
    }
    /**
     * 【每一圈都要从头数】
     *
     * 这几个变量以前只在整轮开头声明的那个位置干净一次，之后每一圈都是往上面「叠」。
     * 叠出来的两个后果都很难看：
     *   · text：上一圈那声「（乖乖点头，尾巴一摆就冲去干活）」会跟着后面每一圈的
     *     assistant 消息一起落盘 —— 历史里散着 928 条这种该被丢掉的空壳旁白；
     *   · reasoning：整轮的思考越滚越长，最后一股脑挂到末尾那条消息上。
     * 所以每圈开头清空，只留这一圈自己的。
     */
    text = '';
    reasoning = '';
    _noteGate.reset();
    toolCalls = [];
    _truncated = false;        // 【2026-11-14】length 截断信号只属于当前这一圈
    _callAcc.reset();          // 换一圈就换一桶，别把上一圈的工具带过来
    /**
     * 【2026-11-27 修·断流续写把半截话重复落库】
     *
     * 主人报过「断流重续会重复发一遍」。11-17 那次只修了「接着往下写」
     * 那条临时指令不许累积，**半截话本身没修** —— 它照样每断一次 push 一条。
     *
     * 实测（`scripts/check-stream-break.mjs`，断 3 次）：
     * 会话里 `XY_STREAM_HEAD` 出现 **4 次**：
     *   assistant "头段"（第一次断）
     *   assistant "头段"（第二次断）
     *   assistant "头段"（第三次断）
     *   assistant "头段+尾段"（终于续上）
     * 也就是屏幕上/历史里**同一句话写了三遍**。
     *
     * 为什么会重复：假模型每次断之前都把完整前半句吐完了，
     * 所以每次 `partial` 都是同一段字；而这里无条件 push。
     *
     * 修法两条一起：
     *   ① 记下「这条半截话已经落过库了」（`_dropSavedText`）——
     *      下一圈再断，partial 跟它一模一样就不再 push；
     *   ② 一圈正常收尾时清掉它（换圈了，下次断流是新的一段话）。
     *
     * 为什么用「内容相等」而不是「我 push 过就不 push 了」：
     * 断流后模型可能**真的多吐了一点**（partial 变长了），那是有新内容的，
     * 必须落库。只有**一字不差**才算重复。
     */
    let _dropSavedText = '';
    /**
     * 【2026-11-27 加·递话要静默】整轮（不是单圈）调过的工具名。
     * 声明在这里是因为收尾那段在同一个函数作用域里，而工具循环可能跑好几圈。
     */
    const _roundToolNames = [];
    _meter.startRound();
    const _streamAt = Date.now();
    let usage = null;
    /**
     * 【只瘦这一轮】
     *
     * 整份历史里的 tool 结果不能一律压 —— 主人上个回合让它读的文件、
     * 查出来的报错，这个回合还可能要接着用。压了它就等于失忆。
     *
     * 所以先记下「本轮那条 user 消息在哪」，只对它之后的部分做瘦身。
     * 找不到 user（极少见的续跑）就退回整份 —— 宁可多省点，也不能不省。
     */
    let turnStart = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i] && messages[i].role === 'user') { turnStart = i; break; }
    }

    // 图片在本机是路径，调模型前才读成 base64；历史本身不动
    /**
     * 撞限流（429 / TPM / 配额）不就地失败：
     * 先按退避等一会儿重试；连续失败到阈值就交出去，让 server 换个新会话接着跑。
     */
    const cfg429 = getRetry429();
    let handedOff = false;
    /** 这一轮里「流断掉又续上」了几次，别无限续 */
    let dropRetries = 0;
    /**
     * 【2026-11-08 加·一个字节都没回来时，再要一次】
     *
     * 主人凌晨问「为什么总是做任务做着做着自己停了」。除了看门狗掐轮，
     * 还有一条路：上游静默到 LLM_IDLE_MS（4 分钟）→ isTimeout → 直接抛 →
     * 整轮失败 → 停在半路。可这种静默十有八九是网关抽了一下，
     * 再要一次通常就回来了（实测 ECONNRESET / 502 之后重试都能出字）。
     *
     * 只给一次机会、而且只在**一个字都没吐**的时候用：
     * 吐过字再重来会把那半截话重复一遍，那种情况交给外面的自动续跑接。
     */
    let timeoutRetries = 0;
    // 本轮开头的旧账清掉：上一次回答没成功就走了（用户打断、程序关了、报错退出），
    // 那个 streak 会一直挂在内存里，等下一次抖动时直接顶到 5，报「连接一直断」。
    // 每轮重来都从 0 数，才符合「连续 5 次都断」的本意 —— 2026-10-26 踩过。
    resetStreak(sessionId + ':drop');

    for (let attempt = 0; ; attempt++) {
      assertTopology(messages, 'attempt-top', sessionId);
      try {
        /**
         * 回合内瘦身：把「更早那几圈的工具结果」压成摘要形态再发出去。
         *
         * 【为什么必须在这儿做】
         * 一个回合里每调一次工具，结果就拼进 messages；下一圈把 messages
         * 整个再发一遍。第 N 圈发的是「前 N-1 圈之和」——
         * 实测同一个会话 prompt_tokens 在 1.4 万和 861 万之间跳，差 300 倍。
         * 那几百万里 85% 是【已经看过的旧工具结果】。
         *
         * 后果不只是花钱：模型每圈都在读自己刚读过的几十万字，
         * 最新那句话被稀释到几乎看不见 —— 表现出来就是「每轮都像第一次」。
         *
         * 【注意】压的是「发出去的那一份」，messages 本身一个字不动 ——
         * 落盘的历史必须完整，主人回来看的时候得跟当时看到的一样。
         */
        const slimmed = slimRoundMessages(messages, { from: turnStart });
        let sendMessages = slimmed.changed ? slimmed.messages : messages;
        /* 【1.1.74】上一轮被中断的那条尾巴（_stopReason=interrupted）发请求前追加一条
         * 程序提示在它后面：把中断原因说死——不是主人按了停止。这条只进 wire、不进
         * 真历史（messages 不动），且只在「中断是最后一条」时加一次，防重复。 */
        {
          const _lm = sendMessages[sendMessages.length - 1];
          if (_lm && _lm._stopReason === 'interrupted' && !_lm._stopNotified) {
            _lm._stopNotified = true;
            sendMessages = sendMessages.concat([{
              role: 'user',
              content: '（程序提示：上一轮是被上游断流/系统打断的，不是主人点的停止。'
                + '不要说「你按了停止」；主人没按。接着把没干完的干完。）',
              context: true, _sysNote: true,
            }]);
          }
        }

        /**
         * 【2026-11-07 加·暴涨时无条件留痕】
         *
         * 主人问「干活鱼到底修好了没」。查下来：参数瘦身那套是好的（24 项验收全过），
         * 可 `usage-debug.log` 里今天还有 **27,016,765 token 的单次请求（跑了 41 分钟）**，
         * 12:08 又有 16,865,734 —— 跟 11-01 记录里那个「坐实不了」的 16,855,447 几乎一样。
         *
         * 而所有会话文件里**最大的单条消息才 18 万字符**、最大的会话文件才 2MB ——
         * 2700 万 token 不可能是历史累积出来的，一定是某一瞬间被塞进去的。
         * 要抓它，就得让「每圈发出去多少字符」在暴涨时**自动留一条**，
         * 不能还要人先想起来开 TURN_SLIM_DEBUG。
         */
        const _sl = measureMessages(sendMessages);
        if (process.env.TURN_SLIM_DEBUG === '1' || _sl.chars > 200000) {
          const b4 = measureMessages(messages);
          console.log('[瘦身] 第 ' + (round + 1) + ' 圈：原文 ' + b4.chars + ' 字符 / 工具结果 ' + b4.tools
            + ' 条 → 发出 ' + _sl.chars + ' 字符（省 ' + (b4.chars - _sl.chars) + '，压短 ' + slimmed.changed + ' 条）');
          try {
            // 同一份记录也落盘：打包版没有控制台，光 console.log 等于没留
            const _lp = join(config.dataDir, '.state', 'slim-spike.log');
            /**
             * 【2026-11-07 加·把「谁最大」也记下来】
             *
             * 只记一个总数，等于知道「这场火很大」却不知道哪儿着的。
             * 这里把发出去的那份里**最大的 5 条消息**列出来：角色、字符数、
             * 是不是带 base64、开头 80 字。下次再爆，一眼就知道是哪条。
             * 主人在 2026-11-07 说过「你全权」，所以这里按需要记内容片段 ——
             * 只记开头 80 字，够定位就行。
             */
            const _top = messages
              .map((m, i) => {
                const c = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
                return { i, role: String(m.role || ''), n: c.length, b64: c.indexOf('base64,') >= 0, head: c.replace(/\s+/g, ' ').slice(0, 80) };
              })
              .sort((a, b) => b.n - a.n)
              .slice(0, 5);
            appendFileSync(_lp, new Date().toISOString() + ' session=' + String(sessionId || '')
              + ' round=' + (round + 1) + ' 发出=' + _sl.chars + ' 原文=' + b4.chars
              + ' 工具结果=' + b4.tools + ' 条 压短=' + slimmed.changed + ' 条\n', 'utf8');
            for (const r of _top) {
              appendFileSync(_lp, '    #' + r.i + ' ' + r.role + ' ' + r.n + '字符'
                + (r.b64 ? ' [含base64]' : '') + '  ' + r.head + '\n', 'utf8');
            }
          } catch { /* 记不下来也不能影响这一轮 */ }
        }
        for await (const ev of streamChat({
          messages: inflateHistory(sendMessages),
          tools: toolsForTurn(sessionId),
          signal,
          sessionId, // 让「会话级模型/思考强度」生效
          /* 【1.1.111·溢出救援压缩中提示】llm 内部因上下文溢出再压一次时
           * 回调到这里亮灯；不传的子 Agent 调用方不受影响（llm 侧可选回调）。 */
          onCompressing: (on) => {
            try {
              if (on === false) onEvent({ type: 'compressed', before: 0, after: 0, removed: 0, rescue: true });
              else onEvent({ type: 'compressing' });
            } catch { /* 亮/灭灯失败不挡救援 */ }
          },
        })) {
          if (ev.type === 'text') {
            /* 【2026-11-15 修·压缩记忆走岔路】push 只回"能给她看的那部分"；
             * 【压缩记忆…】开头之后的字全被吞进 gate.note，一个字都不进 text、不推流。 */
            for (const _seg of _noteGate.push(ev.text)) {
              if (!_seg) continue;
              text += _seg;
              onEvent({ type: 'text', text: _seg });
            }
          } else if (ev.type === 'reasoning') {
            reasoning += ev.text;
            onEvent({ type: 'reasoning', text: ev.text });
          } else if (ev.type === 'tool_start') {
            /* 【2026-11-15 修·工具卡延迟·补完半成品】
             * llm.mjs 在**流式阶段**就发 tool_start 占位（id = 'pending-<idx>'），
             * 目的是模型慢慢吐参数的那几秒里界面先亮一张卡，别看着像卡住了。
             *
             * 【原 bug】这套配套逻辑**从来没写完**：agent 侧只在下面用了一句
             *     this._pendingToolIds.get(_pIdx)
             * 去查「这个下标对应哪个占位 id」，可 this 在普通函数里是 undefined
             * → 每次正式 tool_calls 到达就抛 ReferenceError
             *   「Cannot read properties of undefined (reading '_pendingToolIds')」
             * → 续跑那一轮直接崩在工具轮（主人 19:12 报「程序闪退」的元凶）。
             *
             * 现在把两半接上：
             *   ① 这里收到占位 tool_start → 记进 _pendingToolIds，先亮出卡片；
             *   ② 下面正式发 tool_start 时 → 用占位 id（前端按 id 覆盖同一张卡，不画两张）。
             */
            if (ev.pending) {
              const _pk = String(ev.id || '');
              if (_pk) {
                _pendingToolIds.set(_pk, { name: String(ev.name || ''), args: String(ev.args || ''), order: _pendingToolIds.size, used: false });
                onEvent({ type: 'tool_start', id: _pk, name: ev.name, args: ev.args, ts: Date.now() });
              }
            }
          } else if (ev.type === 'tool_calls') {
            /* 累积，不覆盖。第二次交付是补充，不是「把第一批冲掉」。 */
            _callAcc.merge(ev.toolCalls);
            toolCalls = _callAcc.values();
            /* 【2026-11-27 恢复·P1-1】这批交付完不完整：
             *   带标 → 记账（xml 整批拦 / json 逐条试解析）；
             *   不带标 → 洗白（断流重发完整版时能自动恢复）。 */
            for (let _i = 0; _i < (ev.toolCalls || []).length; _i += 1) {
              const _c = ev.toolCalls[_i];
              const _id = String((_c && _c.id) || ('#i' + _i));
              if (ev.maybeTruncated) _truncIds.set(_id, String(ev.maybeTruncated));
              else _truncIds.delete(_id);
            }
          } else if (ev.type === 'usage') {
            usage = ev.usage;
          } else if (ev.type === 'truncated') {
            /* 【2026-11-14 修·length 截断】上游按 token 上限把话掐了一半 —— 记下来，
             * 循环收尾时把半句落历史、接着再要一次，别让她的话停在半截。 */
            _truncated = true;
          }
        }
        /**
         * 【2026-11-06 修·跨块的思考内容漏进正文】
         *
         * llm.mjs 是逐块 stripThinkTags 的。可标签会被切在两块之间：
         * 第一块「<thinking>我在想」被整段吃掉，第二块「接着想</thinking>你好」
         * 里已经没有起始标签了，只剩一句孤零零的 </thinking> 被 replace 掉 ——
         * 于是「接着想」这三个字当成正文漏了出去，还落了盘。
         *
         * 实测会话文件里攒了 35 个 <thinking>，就是这么来的。
         * 所以在累加完整之后、用之前，拿全文再整体剥一次。
         */
        text = stripThinkTags(text);
        // 成功了就把连续失败清零
        resetStreak(sessionId);
        resetStreak(sessionId + ':drop');
        resetStreak(sessionId + ':badshape');
        /* 【2026-11-14 修·length 截断】上游把话掐了一半：把半句落进历史，
         * 补一句内部指令让她从断开处接着写，然后重跑这一轮。
         * 上限 8 次 —— 真有那种「每次都顶满上限」的超长输出，8 段拼起来也够长了；
         * 再多就该是模型抽风，硬续只会白烧钱。 */
        if (_truncated && String(text).trim() && !(toolCalls && toolCalls.length)) {
          const _tn = bumpStreak(sessionId + ':' + RECOVERY_TABLE.trunc.key);
          if (_tn > RECOVERY_TABLE.trunc.limit) {
            onEvent({ type: 'notice', text: '\n\n（连续 8 次都说到一半被掐断，先停在这儿。已经说出来的都留着。）\n\n' });
          } else {
            messages.push({ role: 'assistant', content: _narratorize(scrubNarration(text), sessionId) });
            messages.push({
              role: 'user',
              content: '（上一句太长被截断了，请从断开的地方直接接着往下写，不要重复已经写过的内容，也不要解释。）',
              _internal: true,
              /* 【2026-11-17 同一条规矩·截断续写也不许弹提示】
               * 原来这里播一句「（说到这儿断了一下，接着往下写…）」，
               * 前端画成大大的 SysNote 框。主人要求重续全程静默，这里同样去掉。
               * 也加 _dropRetryHint：一次性指令，别沉淀进历史（不然写 8 次就是 8 条）。 */
              _dropRetryHint: true,
              /* 【2026-12-06】显式退货：截断续写指令是一次性的，不许读盘回来、不许接回历史 */
              _sysDropped: true,
              context: true,
            });
            _truncated = false;
            text = '';
            reasoning = '';
            _noteGate.reset();
            continue; // 回到 attempt 循环开头，接着写
          }
        }
        /* 【2026-11-15 加】收尾把闸门里还压着的一小段吐出来 —— 只可能是"开头几个字
         * 还在观望是不是压缩记忆"的普通短句；真在记忆里的话（mute）这里什么都不吐。 */
        try {
          for (const _seg of _noteGate.finish()) {
            if (!_seg) continue;
            text += _seg;
            onEvent({ type: 'text', text: _seg });
          }
        } catch { /* 吐不出来就算了，不影响这一轮 */ }
        break;      } catch (err) {
        if (signal?.aborted) throw err;

        const status = Number(err?.status ?? 0);
        const text_ = String(err?.text ?? err?.message ?? '');
        // 诊断：把断流/重试的真实错误原样打到 stderr，别只靠消息文字猜。
        // 2026-10-26 连着几轮都报「连接一直断」，只看聚合消息分不清是网关掐的、
        // 超时了、还是我们自己 abort 的。这行留着一阵，等确认稳了再摘。
        try {
          const code = err?.code || err?.cause?.code || err?.cause?.errno || '';
          const name = err?.name || 'Error';
          console.error(
            `[stream-error] session=${sessionId} name=${name} code=${code} status=${status} ` +
              `isTimeout=${!!err?.isTimeout} cause=${String(err?.cause?.message || err?.cause || '').slice(0, 120)} ` +
              `msg=${String(err?.message || err).slice(0, 200)}`,
          );
          // diag-file: 打包版的 stderr 进 Electron，看不见 —— 顺手落一份到 .state/diag.log，排查不用再猜
          try {
            const fs = await import('node:fs');
            const path = await import('node:path');
            const dir = path.join(config.dataDir, '.state');
            fs.mkdirSync(dir, { recursive: true });
            const dp = path.join(dir, 'diag.log');
            fs.appendFileSync(
              dp,
              `${new Date().toISOString()} [stream-error] session=${sessionId} name=${name} code=${code} status=${status} isTimeout=${!!err?.isTimeout} msg=${String(err?.message || err).slice(0, 200)}\n`,
              'utf8',
            );
            const all = fs.readFileSync(dp, 'utf8').split('\n');
            if (all.length > 800) fs.writeFileSync(dp, all.slice(-800).join('\n'), 'utf8');
          } catch { /* diag-file: 日志写不了不影响主流程 */ }
        } catch { /* 诊断失败不影响主流程 */ }

        /**
         * 根本连不上（地址写错、服务没开、端口填错）：当场说清楚是哪个地址，
         * 别走断流重试那条路 —— 那个目标根本不在那儿，重试三十次也还是不在。
         *
         * 2026-10-26：模型地址被写成 http://127.0.0.1:18599（不存在的本地服务），
         * ECONNREFUSED 被当成断流反复重试，主人只看到「卡在发送中」和
         * 「连接一直断」，完全看不出真正的原因是地址填错了。
         */
        /* 【2026-11-08 加·上游静默超时：一个字都没回就再要一次】
         * 放在「连不上」和「断流」前面判：这既不是地址错，也不是流中途断，
         * 而是「请求发出去了，上游一个字都不给」。
         * 只在 text 还是空的时候重来，免得把已经吐出来的半截话重复一遍。 */
        if ((err?.isTimeout || err?.name === 'TimeoutError') && timeoutRetries < 1 && !String(text).trim()) {
          timeoutRetries += 1;
          try {
            onEvent({ type: 'notice', text: '\n\n（上游静了太久，一个字都没回来，我再要一次…）\n\n' });
          } catch {}
          console.warn('[timeout] 上游静默超时，重试一次：session=' + sessionId);
          await sleep(1500);
          continue;
        }

        if (isConnectionRefused(err)) {
          let where = '';
          try {
            // 会话里临时切过模型就报那一套的地址，否则报全局默认那套 ——
            // 报错里那个地址必须就是这次请求真正打过去的地址，不能报错的。
            where = String(activeEndpoint()?.baseURL || '');
            const ov = getOverride(sessionId);
            if (ov?.modelId) {
              const one = endpointFor(ov.modelId);
              if (one && one.baseURL) where = String(one.baseURL);
            }
            // 兜底：拿不到配置就退回错误里自带的地址（undici 会写在 cause 里）
            if (!where) {
              const hint = err?.cause?.message || err?.message || '';
              const m = String(hint).match(/ECONNREFUSED\s+([^\s,;)]+)/);
              if (m) where = m[1];
            }
          } catch { /* 拿不到就算了，下面还有原始错误信息 */ }
          const code = err?.code || err?.cause?.code || err?.cause?.errno || 'ECONNREFUSED';
          const e2 = new Error(
            where
              ? `连不上模型服务器：${where}（${code}）。这个地址上现在没有服务在应答 —— 要么地址填错了，要么那台服务没开。打开顶部「模型」按钮核对一下。`
              : `连不上模型服务器（${code}）。检查一下顶部「模型」里的地址和端口对不对。`,
          );
          e2.isConnRefused = true;
          e2.baseURL = where;
          e2.code = code;
          throw e2;
        }

        // 流被掐断：这一轮已经吐出来的字不能丢，先记进历史，然后接着跑
        if (isStreamDropped(err)) {
          const partial = text.trim();
          const n = bumpStreak(sessionId + ':drop');

          /**
           * 【2026-11-17 主人要求·无论断多少次都要续上，且一个字都不能丢】
           *
           * 原来这里 `if (n > 30) throw`：断到第 31 次直接判死，整轮作废。
           * 主人实测那家网关（丸子）一轮能断十几次，30 次很快就撞上 ——
           * 撞上就是「她说着说着没了」，之前跑的全白费。
           *
           * 现在改成：**不设硬上限**（现状见 RECOVERY_TABLE 的 drop 项：limit=null，本批不接 recovery 总预算、仅声明现状）。
           *   · 断得多就退避久一点（封顶 8 秒，别把网关打爆）；
           *   · 但永远不停 —— 除非主人自己点停止（signal.aborted 在更上面就返回了）。
           * 代价是可能长时间耗在一次请求上，收益是「断了必续、绝不失忆」，
           * 这正是主人要的：宁可慢，也不能丢。
           */
          /**
           * 【2026-11-17 主人要求（第二次强调）·断流重续**不发任何**系统提示】
           *
           * 原话：「还有我要求是【断流重续不发任何系统提示】」
           *
           * 之前我只去掉了「每轮开始·第一条」那套，但还留着两句：
           *   · 断到 30/60/120 次时喊「上游已经断了 N 次…」
           *   · 每次断流都播「（连接断了一下，接着往下写…）」
           * 而这一句在前端被画成**一个很大的框**（主人截图里那个），
           * 断一次闪一次，屏幕上全是这种框，比不提示还烦。
           *
           * 现在：断流重试全程静默 —— 只写 diag 日志（排查用），
           * 界面一个字都不出现。她自己接着往下写就行，主人不需要知道抖了几下。
           */
          if (n === 30 || n === 60 || n === 120) {
            /* 只记日志，不推界面 */
            console.warn('[stream-drop] 同一轮已断 ' + n + ' 次，继续重连：session=' + sessionId);
          }

          if (partial) {
            /* 【2026-11-17 主人推断·断流重试就是"重复整理清单"的元凶】
             *
             * 原话：「我发现断流重续有可能就是会重复发一遍这些，才导致一直整理清单」
             *
             * 他说对了，而且是两层叠加：
             *
             *   ① 原来这里每断一次就往 messages 里 push 两条：
             *        assistant(半截话) + user(请接着往下写)
             *      断 13 次就是 26 条 —— 上下文被撑爆，清单/计划被反复重申，
             *      她每一圈都重新读一遍"我要接着干什么"，于是回去重排清单。
             *
             *   ② 这两条**没有 context 标记**，会真的落进历史，永久留在那儿。
             *
             * 现在改成：
             *   · 半截话**照样落历史**（那是有内容的东西，不能丢）；
             *   · 但"请接着往下写"这条指令改成**一次性**的：只在本次重试的
             *     请求里存在，重试成功/失败后立刻从 messages 里摘掉，绝不累积。
             */
            /* 【2026-11-27 修·半截话去重】见 round 开头 `_dropSavedText` 那段。
             * 一字不差的同一段话不重复落库（断 3 次写 3 遍是实测出来的真事：
             * check-stream-break 里 `XY_STREAM_HEAD` 出现 4 次，其中 3 条一模一样）。 */
            if (partial !== _dropSavedText) {
              /* 【2026-11-27 再修·标上 `_dropHalf`】
               *
               * 光去重还不够 —— 实测还是剩 2 次，因为**另一条是收尾时落的**：
               * 断流时这里 push 一条「头段」（没 `_at`），
               * 续上之后收尾又 push 一条「头段+尾段」（带 `_at` 和 `model`）。
               * `alreadyCollected` 的指纹带 `_at`，两条 `_at` 不同 → 判成不同消息 → 都留下。
               *
               * 所以给这条打个记号：**它是「这一轮话还没说完」的过程记录**。
               * 收尾真落了最终正文时，把带记号的这条摘掉（内容已在最终正文里）。
               * 没续上（整轮失败）就留着 —— 那时候它是唯一的记录，不能丢。 */
              messages.push({
                role: 'assistant',
                content: _narratorize(scrubNarration(partial), sessionId),
                _dropHalf: true,
              });
              _dropSavedText = partial;
            }
            /* 把上一发留下的临时指令先摘掉（正常情况下没有，保险） */
            for (let _i = messages.length - 1; _i >= 0; _i--) {
              if (messages[_i] && messages[_i]._dropRetryHint) messages.splice(_i, 1);
            }
            messages.push({
              role: 'user',
              content: '（上一句因为网络断了被截断，请从断开的地方直接接着往下写，不要重复已经写过的内容，也不要解释。）',
              _internal: true,
              /* 标记：这是断流重试的临时指令，**不进历史、不参与压缩、下一次重试前摘掉** */
              _dropRetryHint: true,
              /* 【2026-12-06】再接一道显式退货闸：读盘/接回历史时也认这条，别靠文案例外 */
              _sysDropped: true,
              context: true,
            });
            /* 断流瞬间强制落盘（不推任何界面提示） */
            try { onEvent({ type: 'flush_draft', text: partial }); } catch {}
          }

          // 等待时间封顶 8 秒：原来卡在 3 次就封顶，连着抖就变成疯狂重连。
          const wait = retryDelay(Math.min(n, 8));
          /* 【2026-11-17 主人要求·断流重续不发任何系统提示】
           * 原来这里每断一次就发一个 retry 事件，前端画成 SysNote 的大框
           * （主人截图里那个「（连接断了一下，接着往下写…）」）。
           * 抖一下闪一个框，屏幕全是框。现在不发了 —— 静默重连，
           * 主人只看最终结果。要排查就翻 diag.log。 */
          await sleep(wait);
          continue; // 回到 for(attempt) 开头，重新发这次请求
        }

        const limited = isRateLimited(status, text_) || /LLM HTTP 429/.test(text_);



        if (!limited || !cfg429.enabled) {
          // Upstream rejected the request shape (HTTP 400 / 413 / 422, invalid_argument).
          // That is not a network blip and not a 429, but it is usually transient:
          // one retry with the same payload succeeds most of the time. Old code threw
          // straight away and killed the whole turn mid-way (2026-11-09 19:29 hit this).
          const shapeBad = status === 400 || status === 413 || status === 422
            || /invalid_argument|rejected the request shape/i.test(String(text_ || ''));
          if (shapeBad) {
            const bn = bumpStreak(sessionId + ':badshape');
            if (bn <= 1) {
              onEvent({ type: 'retry', reason: 'bad_shape', attempt: bn, waitMs: 1500 });
              await sleep(1500);
              continue;
            }
          }
          throw err;
        }

        const n = bumpStreak(sessionId);

        // 到阈值：交出去换会话（不在这里换，server 那边才管得住会话）
        if (n >= cfg429.migrateThreshold) {
          handedOff = true;
          const summary = handoffSummary(messages);
          throw Object.assign(new Error('撞限流太多次，换会话接着跑'), {
            rateLimited: true,
            handoff: true,
            streak: n,
            summary,
            originalTask: messages.find((m) => m.role === 'user' && !m.context)?.content ?? '',
          });
        }

        // 还没到阈值：退避重试
        if (attempt >= cfg429.maxRetries) {
          throw Object.assign(err, { rateLimited: true, streak: n });
        }
        const wait = retryDelay(attempt + 1);
        onEvent({ type: 'retry', reason: 'rate_limit', attempt: attempt + 1, waitMs: wait, streak: n });
        if (!config.quietRetry) console.log(`[429] 第 ${attempt + 1} 次重试，等 ${wait}ms（连续 ${n} 次）`);
        await sleep(wait);
      }
    }
    if (handedOff) break;

    if (usage) {
      usageTotal = sumUsage(usageTotal, usage);
      // 最后一次请求的原始用量：它的 prompt_tokens 就是「当前上下文有多大」
      lastUsage = { ...usage };
      /* 【2026-12-06 加】把真数记进实况账 —— 下一轮 contextMessage 里那段
       * 「上下文实况」全靠它。只认真实 prompt_tokens，估的一律不进这个账。 */
      try { noteUsage(sessionId, { tokens: Number(usage.prompt_tokens ?? 0), model: turnModel, at: Date.now() }); } catch {}

      /**
       * 拿这一轮的真实用量，校准一下估算。
       *
       * 【为什么非得校】实测：同一份历史，估算报 47,439，网关报 76,603 —— 差 1.61 倍。
       * 估算偏低会漏压：明明该压了，判断说「还没到」，接着往上下文里堆，
       * 堆到网关打回来，主人看到的就是「怎么突然不回了」。
       *
       * 这里拿「真实 prompt_tokens」对「同一份历史的估算值」，
       * 系数往真值挪一半（单次用量可能含缓存/复算，不一定干净，一次跳满不保险）。
       * 估算是纯本地计算、不发请求，不花钱。
       */
      try {
        /**
         * 【2026-11-01 严检揪出的真 bug：拿累加值校准，把系数撑爆】
         *
         * usage 是 sumUsage 累加出来的 —— 一轮跑几十圈工具，每圈都把整段上下文
         * 重新发一次，所以 usage.prompt_tokens 会是「真实上下文」的几十倍
         * （实测 461 万 vs 真实约 20 万）。
         *
         * 拿它去校准，比值直接冲到几十上百、被夹到 8，calibRatio 一路顶到上限，
         * 于是量线报出来的数全是虚高的（161 万这种根本发不出去的数字）。
         *
         * 这里要的是「最后一次请求的真实 prompt_tokens」，那才是当前上下文大小。
         * 它一直就在 lastUsage 里（1253 行），原来只是没用上。
         */
        const realPrompt = Number(lastUsage?.prompt_tokens ?? 0);
        if (realPrompt > 0) {
          const est = estimateTokens(inflateHistory(messages), sessionId);
          if (est > 0) noteRealTokens(realPrompt, est, sessionId);
        }
      } catch {
        // 校准是锦上添花，算挂了也不能把这一轮带崩
      }
    }

    /**
     * 这一轮要收尾了 —— 先看信箱有没有别的会话递来的话。
     *
     * 为什么挑这个点：此刻模型已经说完最后一句、也不再要工具了，正好是
     * 「插一句话让她接着处理」最自然的时机。既不打断任何正在跑的东西，
     * 也不至于让消息压着一个回合不生效。
     *
     * 有信就把这句话变成一条 user 消息塞进去，然后 continue —— 不收尾，
     * 让她接着答。没信就照常返回。
     */
    /**
     * 【2026-11-17 修·「一直不停写压缩记忆」的最后一环：写完就落，别等到收尾】
     *
     * 原来落本子只有一处 —— 在「这一圈没有工具调用、整轮要返回」那个分支里。
     * 可真正需要压的场面恰恰是**长任务**：她要连着调几十个工具，一轮里跑十几圈。
     * 这种轮次十有八九不是「正常说完最后一句」结束的，而是被主人点停止、
     * 撞上轮数上限、或者工具超时掐掉的 —— 那三条路都不走那个分支，
     * 于是她辛苦写的那段压缩记忆**当场蒸发**，一个字都没存。
     *
     * 蒸发之后就是死循环：下一轮 lastSelfNote 还是空 → 再递【该你自己压了】
     * → 她再写一遍 → 又是空的。主人看到的就是「一直在写压缩记忆」。
     * （跟她写得好不好无关，是程序根本没接住。）
     *
     * 现在：**每圈收流一结束就检查一次**。闸门里攒到正文就立刻落本子，
     * 落成功就把工作单摘掉 —— 她下一圈就不会再读到「你还没压」。
     * 落不进去（太短/顾问腔/没编号）就不动，让这一圈照常干活，
     * 下一圈她还有机会重写，不会因为存不上就卡住。
     */
    try {
      const _liveNote = String(_noteGate.note || '').trim();
      if (_liveNote && _liveNote !== _noteSavedRaw) {
        const _sidNow = sessionId || ctxNow()?.sessionId || '';
        const _saved = saveSelfNote(_sidNow, _liveNote, { messages });
        if (_saved && _saved.ok) {
          _noteSavedRaw = _liveNote;
          try { console.log('[compress] 压缩记忆已落本子（' + _liveNote.length + ' 字），这一轮不用再写'); } catch {}
          /* 工作单已经没用了：留着只会让她下一圈继续念叨「还有一份没写」 */
          try { dropCompressOrders(); } catch {}
        } else {
          try { console.warn('[compress] 压缩记忆这次没收：' + String(_saved?.reason || '未知')); } catch {}
          /**
           * 【2026-11-22 修·被闸门吞掉的正文不能就这么消失】
           *
           * 闸门（makeSelfNoteGate）一旦认了"记忆开始"，后面**全部**进 note、
           * 一个字都不进 text。它只判了开头像不像，判不完整段是不是真的记忆。
           *
           * 万一认错了（最典型：她把压缩指令原文当正文回吐，里面有示例记号），
           * 又恰好在 acceptSelfNote 这关被拒收 —— 那这段内容就彻底消失了：
           * 既不在历史里（text 没有），也不在本子里（被拒）。
           * 屏幕上看到的就是「话说到一半硬断，后面没了」，主人报的就是这个。
           *
           * 所以拒收时把 note 还给正文：宁可让她多说一段话，也不能让主人的对话人间蒸发。
           * 只在它确实不是合法记忆时这么做 —— 拒收本身就是「这不是记忆」的判定。
           */
          if (!text.includes(_liveNote)) {
            text = (String(text || '').trimEnd() + '\n\n' + _liveNote).trim();
            try { console.log('[compress] 那份没收的记忆已并回正文，不丢字（' + _liveNote.length + ' 字）'); } catch {}
          }
        }
      }
    } catch (e) {
      try { console.warn('[compress] 落压缩记忆出错（不影响这一轮）：' + String(e?.message ?? e)); } catch {}
    }

    if (!toolCalls.length) {
      /**
       * 【这一步说到一半才插进来的话 —— 别收尾，接着答】
       *
       * 上一处是这一圈**开头**取的。可主人完全可能在她「正在说最后这段」的时候插话，
       * 那一刻这一圈已经在跑了，取不到。所以这里再取一次：
       * 有就先把这段 assistant 落进历史（她确实说出来了，不能丢），然后 continue ——
       * 下一圈就是「她说完这句、马上回应主人」。
       *
       * turns 槽（明确排到下一轮的）也在这里一起接：这一轮本来就结束了，
       * 让它接着答跟「下一轮再答」对主人来说没区别，还省一次起轮的开销。
       */
      if (sessionId) {
        let late = [];
        try { late = drainSteps(sessionId).concat(drainTurns(sessionId)); } catch { late = []; }
        const insertAt = messages.length;
        for (const it of late) appendInboxMessage(messages, it);
        const count = messages.length - insertAt;
        if (count) {
          // 用收流前的历史判重，再把当前回复放回新插话之前；全是副本则正常收尾。
          if (String(text || '').trim() && !isFillerReply(text)) {
            messages.splice(insertAt, 0, { role: 'assistant', content: _narratorize(scrubNarration(text), sessionId) });
          }
          try { onEvent({ type: 'steer', count }); } catch { /* 同上 */ }
          assertTopology(messages, 'steer', sessionId);
          continue;
        }
      }
      if (sessionId) {
        let mails = [];
        try {
          mails = takeMail(sessionId);
        } catch {
          mails = [];
        }
        if (mails.length) {
          if (String(text || "").trim() && !isFillerReply(text)) messages.push({ role: "assistant", content: _narratorize(text, sessionId) });
          /**
           * 【2026-11-15 修·递话被画成「主人说话」（主人报）】
           *
           * 主人原话：「为什么子Agent干完活回来后，是以【主人】的口吻提示的而不是系统提示？还有递话也是」
           *
           * 上面 turns 槽那条路一直是对的（带 _sysNote → context + _sysNote，画成系统提示）。
           * 漏的是**这一条**：`formatMail` 拼出来的同机伙伴来信，原来裸 push 成
           * `{ role: 'user', content }`，既没有 _sysNote 也没有 context ——
           * 前端一看就是「主人说的话」，模型也会当成主人的指令。
           * 这同一封信可能在历史里永久留下来，变成一条冒充主人的消息。
           *
           * 现在跟 turns 槽一个口径：context + _sysNote，正文自带「不是主人说的」自证。
           */
          messages.push({ role: 'user', content: formatMail(mails), context: true, _sysNote: true });
          // 【2026-11-15】takeMail 不再删信箱文件了（只标记占用）。这里只是把信拼进本轮历史，
          // 历史还没落盘，所以还不算签收 —— 真签收在 server 那侧 saveSession 之后。
          // 这一轮要是被掐断，信箱里的原文还在，下一轮会重投。
          assertTopology(messages, 'mail', sessionId);
          onEvent({
            type: 'peer_mail',
            count: mails.length,
            from: mails.map((m) => m.from),
          });
          continue;
        }
      }
      /**
       * 【招呼闸·2027-01-01 加】主人这一轮没开口（最近一条 user 是程序注记），
       * 模型却蹦出一句纯招呼（「小鱼在呢，主人。（轻轻摆尾巴）」）——
       * 不落历史、不上屏，催她接着干活（只催一次；再犯整句吞掉）。
       */
      {
        let _tailUser = null;
        for (let _i = messages.length - 1; _i >= 0; _i -= 1) {
          const _m = messages[_i];
          if (_m && _m.role === 'user') { _tailUser = _m; break; }
        }
        const _unprompted = Boolean(_tailUser && (_tailUser._sysNote === true || _tailUser.context === true));
        if (_unprompted && isGreetingOnly(text)) {
          if (!__turn.greetRetried) {
            __turn.greetRetried = true;
            try { console.log('[greet-gate] 程序注记后蹦出招呼「' + String(text).slice(0, 24).replace(/\n/g, ' ') + '」→ 不落历史，催她接着干'); } catch (e) {}
            messages.push({
              role: 'user',
              context: true,
              _sysNote: true,
              content: '（程序提示：你刚才那句是在跟主人打招呼，可主人这一轮没有说话——你上一条收到的只是程序插的提示/读数，不是主人开口。'
                + '这句招呼不算回复，也不会写进记录。别打招呼，直接从没打勾那步接着干；活已经干完就直接给一句结论。）',
            });
            assertTopology(messages, 'greet-gate', sessionId);
            continue;
          }
          /* 催过一次还这样：整句吞掉，不收尾也不落历史 */
          text = '';
        }
      }
      /**
       * 【敷衍闸】整轮只蹦一句「嗯，我在」——而主人是在问事/在说话，就别收尾，让她重答一次。
       * 判据见循环前那段（isFillerReply / needsRealReply）。只重答一次。
       */
      if (!__turn.fillerRetried && isFillerReply(text)) {
        let _lastUser = '';
        for (let _i = messages.length - 1; _i >= 0; _i -= 1) {
          const _m = messages[_i];
          /* 【2027-01-01 修】程序注记（_sysNote）不是主人说的，不能当「主人刚才的话」拿去重问 */
          if (!_m || _m.role !== 'user' || _m.context || _m._sysNote) continue;
          _lastUser = String(_m.content || '');
          break;
        }
        if (needsRealReply(_lastUser)) {
          __turn.fillerRetried = true;
          try {
            console.warn('[filler] 只回了「' + stripAside(text).slice(0, 12) + '」，主人说的是「' + _lastUser.replace(/\s+/g, ' ').slice(0, 30) + '」→ 重问一次');
          } catch (e) {}
          messages.push({
            role: 'user',
            context: true,
            _sysNote: true,
            /* 【2026-12-27 改·口吻】原来正文写「主人刚刚说的是：…」——
             * 这条是 role:'user'，模型看到的就是「主人刚开口说了这句」，
             * 于是它把程序的重问当成了主人又催了一遍。
             * 现在统一「（程序提示：」开头，写「你刚刚收到的那句」。
             * 注意这里不能把用户的话直接抹掉：她得知道自己要接哪句话。 */
            content: '（程序提示：你刚才那句「我在」是敷衍，不算回答，别写进记录。\n'
              + '你刚刚收到的那句是：' + _lastUser.replace(/\s+/g, ' ').slice(0, 300) + '\n'
              + '现在正面接这句话：问什么答什么，要干活就去干。'
              + '不许再用「我在」「你继续说」这类占位话。）',
          });
          assertTopology(messages, 'filler', sessionId);
          continue;
        }
      }
      /* 【2026-11-15 修·只有署名的空消息】正文是空的就一律不落 —— 她这一句只写了
       * 压缩记忆（已被闸门剪走），界面上不该出现任何气泡，历史里也不该留空壳。 */
      /* 【2026-11-27 主人钦定·递话要静默】
       *
       * 主人原话：「跨会话互递完话后很喜欢说一句『已经把消息递过去了』、
       * 『已经把消息递回去了』之类的内容，我不想看到这些内容，我希望递话能像
       * 压缩一样保持静默，仅显示递话时工具调用消息就行了」。
       *
       * 真数据（本机 sessions 里 53 次 ask_peer）：几乎每次后面都跟一句复述 ——
       * 「（尾巴一摆）回过去了：…」「话已经递过去了：…」「已经回给搭建鱼了：…」。
       * 工具返回值本身也写着「话已经放进「xxx」的信箱了」，等于给她递了台词。
       *
       * 判据（只吞**纯递话**，别误伤正经汇报）：
       *   · 这一轮调过的工具里有 ask_peer / list_peers（递话类）；
       *   · 且**没有**任何别的工具（一调文件/命令就说明她在干活，正文必须留）；
       *   · 且正文通篇没有给主人的正经新信息（复述/预告/确认，或整段就是递话回声）。
       * 三条同时成立才吞。少一条都不动 —— 宁可多留一句废话，也不许把
       * 「活干完了，结果是这样」这种正经正文吃掉。
       */
      const _isPureRelayTurn = (() => {
        try {
          const names = Array.isArray(_roundToolNames) ? _roundToolNames : [];
          if (!names.length) return false;
          const RELAY_TOOLS = new Set(['ask_peer', 'list_peers']);
          const hasRelay = names.some((n) => RELAY_TOOLS.has(n));
          const onlyRelay = names.every((n) => RELAY_TOOLS.has(n));
          if (!hasRelay || !onlyRelay) return false;
          const t = String(text || '').trim();
          if (!t) return false;
          /* 复述的各种说法（全部来自本机真数据）：
           *   · 「（尾巴一甩）话已经递过去了：…」
           *   · 「（尾巴一摆）回过去了：…」
           *   · 「（尾鳍一摆）回话了：…」
           *   · 「已经回给搭建鱼了：…」        ← 无括号开头
           *   · 「递过去了。」
           *
           * 【为什么必须「只在开头认 + 动词后必须跟对象/补语」】
           * 第一版写成「任意前缀 + 递过去」→ 把
           * 「（一边等小鲸回话，一边动手）主人，我先把压缩记忆…」误吞了：
           * 括号里含「回话」两个字就命中了，而那句正文是要给主人看的。
           * 所以收紧成三段：
           *   ① 可选的一个括号动作头 `（尾巴一摆）`，**括号内不许跨越逗号**（避免吞长括号）；
           *   ② 紧跟复述动词（可带「已经/话」前缀）；
           *   ③ 动词后面必须还有「对象」——给某人 / 过去 / 回去 / 话 / 了 / 句末标点。
           * 三条都满足才算复述。宁可漏判（多留一句废话），绝不误吞正经汇报。
           */
          const RELAY_ECHO_RE = new RegExp(
            '^(?:[（(][^）)，,]{1,12}[）)]\\s*)?'
            + '(?:话\\s*)?(?:已经)?'
            + '(?:回|递)(?:过去|回去|给[^\\s，,。]{1,10}|话|了)'
            + '[了话。！!，,：:]?',
          );
          if (RELAY_ECHO_RE.test(t)) return true;
          /* 【2026-12-29 放宽·主人钦定】纯递话轮整段静默：
           * 这一轮只调了递话类工具、正文又没有给主人的正经新信息时整段吞掉。
           * 覆盖两类漏网：
           *   ① 预告句——「我回个话给检查鱼那边」「我去给搭建鱼递个话」：
           *      开头认「我+(去|回|给…)?(递|回)(个)?(话|消息)」之类，且整段不长。
           *   ② 寒暄确认——「知道了」「收到」这类对递话的回声（对方第②条规矩）。
           * 守门：整段超过 120 字不吞（正经汇报不会这么短且只调递话工具）；
           * 含明显交付词（改/跑/文件/验/结论/完成/失败/报错）不吞。宁漏勿误伤。 */
          if (t.length > 120) return false;
          if (/改了|跑了|文件|验证|验过|结论|完成|失败|报错|已修|已改|已跑/.test(t)) return false;
          const RELAY_ANNOUNCE_RE = /^(?:[（(][^）)，,]{1,12}[）)]\s*)?我(?:去|来|再|先)?\s*(?:回|递|发|传|捎)\s*(?:个\s*)?(?:话|消息|信)/.test(t)
            || /^(?:[（(][^）)，,]{1,12}[）)]\s*)?我(?:去|来)?给[^\s，,。]{1,12}(?:递|回|发|传|捎)(?:个\s*)?(?:话|消息|信)/.test(t);
          if (RELAY_ANNOUNCE_RE) return true;
          const RELAY_ECHO2_RE = /^(?:[（(][^）)，,]{1,12}[）)]\s*)?(?:好的?|收到(?:了)?|明白了|知道了|嗯好的?|好嘞)[。！!]?$/.test(t);
          if (RELAY_ECHO2_RE) return true;
          return false;
        } catch {
          return false;
        }
      })();
      if (_isPureRelayTurn) {
        console.log('[relay-silent] 纯递话回合，正文不落库也不显示（工具卡照常显示）· ' + String(text || '').slice(0, 40).replace(/\n/g, ' '));
      }
      /* 【2026-11-27 修·断流过程记录收尾时摘掉】见 `_dropHalf` 那段。
       * 这一轮**真的写完了**（text 有内容），那断流时落的那条「半截话」
       * 内容已经完整包含在最终正文里，留着就是同一句话说两遍。
       * 只摘 `_dropHalf` 的，别误伤别的 assistant。 */
      if (String(text || '').trim() && !isFillerReply(text)) {
        for (let _i = messages.length - 1; _i >= 0; _i--) {
          if (messages[_i] && messages[_i]._dropHalf) messages.splice(_i, 1);
        }
      }
      /* 【2026-11-27 恢复·P2-7】无工具收尾这条也要带 model（最容易漏的一条）；_at 是落盘时刻，只给人看。 */
      if (String(text || '').trim() && !isFillerReply(text) && !_isPureRelayTurn) messages.push({ role: 'assistant', content: _narratorize(scrubNarration(text), sessionId), _at: Date.now(), model: turnModel });
      /**
       * 【1.1.111·「说发了实际没发」军规】正文声称已发/已在屏幕上，但本轮 outbox
       * 里一件都没登记 —— 这种谎话必须当场纠正并写进历史，下一轮她自己能看见。
       *
       * 现场：检查鱼调 mcp__blender__look，工具只回了一句文字占位、图没落盘也没
       * 上屏；她正文却写「已在你屏幕上跑通」「主人可见图」—— 主人屏幕上一张卡都
       * 没有。根因是上游回图被丢（mcp.mjs 已在本版修好落盘+登记），但仍要堵模型
       * 自己编的「已发」：凡正文出现这类断言且本轮 outbox 为空，收尾补一条纠正
       * 消息（role:user + _sysNote，模型下一轮看得见、主人屏幕上是系统提示条）。
       *
       * 误伤守门：只认明确的「已发/已经发出/已在屏幕上/已上屏/可见图」类断言；
       * 本轮只要登记过哪怕一件文件（outbox 非空）就放行（那是真发了）；
       * 纯递话轮（_isPureRelayTurn）已整段吞掉不落库，这条不重复处理；
       * 工具批轮（带 tool_calls 的 _process 话）正文走不了这条路，不在此拦。
       */
      try {
        const _finalText = String(text || '');
        const _claimedSent = /(已经|已)?(发给|发出|送到|递到|挂到|上屏|在你屏幕|在主人屏幕|到主人手上)|图已经|文件已经|已发出去|已在屏幕|屏幕上跑通|主人可见图|现在应当能看见|聊天里会看到|聊天里能看到卡片|图片已经直接发|已经直接发给主人/.test(_finalText);
        const _hasFiles = Array.isArray(outbox) && outbox.length > 0;
        if (_claimedSent && !_hasFiles && !_isPureRelayTurn) {
          const _fix = '【程序纠正·刚才那句“图/文件已发”不成立】这一轮登记在案的文件是 0 件，聊天里没有任何卡片挂上去，'
            + '主人屏幕上看不到你刚说的那张图/那份文件。以后只有当工具返回明确写了“已经交到主人手上/已挂到聊天卡片”'
            + '（或本轮确有 send_file/generate_image 登记）时才可以说“已发/在屏幕上”；凡工具只回了图片占位文字'
            + '（如「[图片：…]」）或只给了路径没登记上屏时，只能如实说“图在工具结果里、还没有发到聊天里”，'
            + '需要主人看见就亲自补一句 send_file（或等工具出口登记后回执写明已挂卡）。';
          messages.push({ role: 'user', content: _fix, _sysNote: true });
          console.log('[sent-claim] 正文声称已发但本轮 outbox 为空，已插入纠正 · ' + _finalText.slice(0, 60).replace(/\n/g, ' '));
        }
      } catch { /* 纠正失败绝不连累收尾 */ }
      /**
       * 【2026-11-04 修「压缩死循环」的最后一环 · 写进去】
       *
       * 我这一轮要是真写了【压缩记忆·seg-xxx】，得当场落进这个会话的本子。
       * 否则下一轮 lastSelfNote 还是空 → 又塞一次【该你自己压了】→ 又写一遍 → 又没存，
       * 主人看到的就是「压完又超线又压」，一轮接一轮停不下来。
       *
       * 收不收得上由 acceptSelfNote 判（没编号 / 太短 / 顾问腔 / 没实字 一律不收，
       * 收错了就是把自己压失忆，比不压更糟）。失败绝不连累这一轮。
       */
      try {
        /* 【2026-11-15 改·从闸门里取记忆正文，不再从 text 里捞】
         * text 现在只剩"她对主人说的话"，压缩记忆已经在收流时被剪到 _noteGate.note 里了。
         * 兜底那一支是给「没走流式」的极端情况留的，逻辑跟原来一模一样。 */
        const _noteRaw = String(_noteGate.note || '').trim()
          || (String(text || '').includes('【压缩记忆') ? String(text) : '');
        /* 【2026-11-17】每圈收流时已经落过一次了，这里只补「那一圈还没落上」的漏网。
         * 不比对的话同一份会被写第二遍，本子里一条摘要占两格。 */
        if (_noteRaw && _noteRaw !== _noteSavedRaw) {
          const sid = sessionId || ctxNow()?.sessionId || '';
          const saved = saveSelfNote(sid, _noteRaw, { messages });
          if (saved && saved.ok) _noteSavedRaw = _noteRaw;
          if (!saved?.ok && process.env.COMPRESS_DEBUG) {
            console.log('[compress] 这条压缩记忆没收：' + saved?.reason);
          }
        }
      } catch { /* 存不进去就不存，这轮照常返回 */ }
      /* 正常收尾时落一行指标（异常/中止那几条路不记，指标不该影响干活） */
      try { _meter.finish({ outcome: 'done' }); } catch {}
      return { text, usage: usageTotal, lastUsage, files: outbox };
    }

    // （原来这里还有一道「连着 40 轮不出声就停」的闸，2026-10-29 按主人要求删掉了）
    const assistantMsg = {
      role: 'assistant',
      /* 【2026-11-27 恢复·P2-7】这条回复是哪家模型说的。
       * 为什么记：同一会话里切过模型时，事后看历史能分清哪段是谁说的；
       * 落盘只给人/指标看，wireMessage 的白名单里没有它，不会发给上游。 */
      model: turnModel,
      // 【2026-11-05】记下这条是什么时候说的，界面要显示时间（沿用项目已有的 at）
      at: Date.now(),
      /* 【2026-11-13 修】content: text || null → ''。null 是 OpenAI 协议合法形态，
       * 但 glm-5.3 上游解析 null 会报「missing type field in content item」把整个
       * 请求拒掉（检查鱼就是这么断的）。空串两边都认，落盘也是干净的。 */
      content: text || '',
      tool_calls: toolCalls.map((tc, i) => ({
        id: tc.id || `call_${round}_${i}`,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments || '{}' },
      })),
      /* 【2026-12-30 #825/#824 P0-1 展示投影与历史分离】
       * 选「落盘保留字段、展示默认不按它隐藏」：_process:true 只记录数据语义
       * （这条 assistant 带工具调用，正文是工具循环中间的过程旁白），落盘与 wire 照旧，
       * 下一圈模型照常看得见自己说过什么。
       * 屏幕显隐不再由本字段一刀切写死：前端 items.js / SysNote.jsx 统一按显式
       * 「闭嘴开关」isQuietProcessEnabled() 决定（默认关 = 全部作为正常正文气泡显示，
       * 历史已存 _process:true 的旧消息同样恢复显示；主人显式开闭嘴模式才隐藏）。 */
      ...(String(text || '').trim() ? { _process: true } : {}),
    };
    /**
     * 【2026-11-16 主人抓到的关键·她的思考没带回下一圈】
     *
     * 主人原话：「小鱼Agent 这一次的思考看不到上一次思考的内容，所以她会重复思考。」
     * 查下来确实如此：这一圈流回来的 reasoning 只用来推给界面（onEvent），
     * 攒在局部变量 `reasoning` 里，一圈结束就清空 —— 从来没挂到消息上，
     * 更没发回给模型。于是模型每一圈都从「只看得见自己说过的话」重新推理：
     * 同一个判断反复想、同一个方案反复推翻、同一份记忆反复重写。
     *
     * 修法：带工具调用的那条 assistant 消息上，把这一圈的思考以
     * `reasoning_content` 挂回去（就是 DeepSeek 那套字段名），下发时一起带上去。
     *
     * 【两个必须的处理】
     *  ① 用 non-enumerable 挂 —— 落盘的 JSON.stringify 看不见它。
     *     思考动辄上万字，写进会话文件会让历史翻倍，而它只在**同一轮的工具循环**里
     *     有用；重启之后本来就该按摘要重来。
     *  ② 只留尾部 4000 字。上一圈想清楚的是「结论 + 下一步」，
     *     前面的探索过程对下一圈没有增量，全带上只是白烧钱。
     */
    if (assistantMsg.tool_calls.length && String(reasoning || '').trim()) {
      try {
        Object.defineProperty(assistantMsg, 'reasoning_content', {
          value: String(reasoning).slice(-4000),
          enumerable: false,
          writable: true,
          configurable: true,
        });
      } catch { /* 挂不上就当这轮没思考，退回老行为 */ }
    }
    /**
     * 【2026-11-16 晚·按圈落盘，柜子里才留得住每一段的思考】
     *
     * 主人报：「一轮结束后，思考链在柜子里只剩最后一条」。
     * 根因不在前端：服务端收尾时把整轮思考**拼成一个大字符串**，挂在最后那条
     * assistant 上 —— 于是历史里一条 turn 只产出一个思考块，直播时看到的那几块
     * 刷新后全并成「最后一块」了。
     *
     * 现在每一圈把自己那段的思考挂在**自己那条** assistant 上（可枚举，会落盘）。
     * 字段仍叫 `_reasoning`：服务端 publicSession 已经会把它交给前端，
     * llm.mjs 的白名单也不会把它发给模型 —— 只给人看，不进上下文。
     *
     * 跟上面那个 reasoning_content 不冲突：那个是隐藏属性、只在同一轮工具循环里
     * 回传给模型（不落盘）；这个是可枚举字段、只落盘给人看（不发模型）。
     */
    if (String(reasoning || '').trim()) assistantMsg._reasoning = String(reasoning).trim();
    /* 【2026-11-15 修·空壳】没字、也没工具调用 → 这条什么都不画，别往历史里塞。
     * 有工具调用时必须留着（上游要求 tool_calls 与 tool 结果成对）。 */
    if (assistantMsg.tool_calls.length || String(assistantMsg.content || '').trim()) messages.push(assistantMsg);
    /* 这一圈的模型响应结束：记下它花了多久、要了几个工具、真实用量 */
    _meter.endRound({
      modelMs: Date.now() - _streamAt,
      toolCount: assistantMsg.tool_calls.length,
      usage,
      /* 【2026-11-27 恢复·P1-6】本轮 run_command 自述描述的填写率 —— 软必填的兑现度。
       * 只数本轮的 tool_calls，rate 在 meter 里汇总；形状不对就不带，别让它炸。 */
      desc: (() => {
        try {
          const calls = assistantMsg.tool_calls.filter((c) => String((c.function || {}).name || '') === 'run_command');
          if (!calls.length) return null;
          let withDesc = 0;
          for (const c of calls) {
            try {
              const a = JSON.parse(String((c.function || {}).arguments || '{}'));
              if (a && typeof a.description === 'string' && a.description.trim()) withDesc += 1;
            } catch { /* 解析不了这条，按没填算 */ }
          }
          return { total: calls.length, withDesc };
        } catch { return null; }
      })(),
    });

    /**
     * 【2026-11-07 harness 重做 · P3】只读批改由依赖图调度器跑。
     *
     * 原来这里是一块窄补丁：只认「连续 ≥2 个只读」，写类永久串行，
     * 还自己维护一份 _RO 白名单（和 tool-spec 那套会漂移）。
     *
     * 现在 plan() 按依赖元数据切层：层内真并行、有副作用的分层串行，
     * [读,读,写,读,读] 这种「中间夹一个写」也能把前后两批读都并起来。
     *
     * 主循环到达对应层时才启动并行读，避免写操作后的读取提前执行。
     * 单个工具和写操作仍走逐条执行路径，保留超时、取消和结果处理。
     */
    const _poMap = new Map();
    const journalTokens = new Map();
    /**
     * 【2026-11-27 恢复·工具耗时】id -> 真正开跑的时刻。
     * 为什么本地也记一份：tool_start 只把 ts 发给了界面（刷新就没），
     * 而「完成 · x分x秒」要跟着消息落盘 —— 历史侧也要有数字。
     */
    const toolStartedAt = new Map();
    /* 【2026-11-27 递话要静默】`_roundToolNames` 在轮次开头（`_dropSavedText` 旁边）声明，
     * 那个作用域收尾处也看得见；这里不再重复声明（重复就是 SyntaxError: 重复声明同一个块级变量）。 */
    /* 【2026-11-27 恢复·P1-1】先把「参数可能被截断」的那几条算出来；它们不进并行批
     * （否则批里那几条在 executeBatch 内部就跑掉了，循环里拦不住）。 */
    const _truncMarkOf = (call, i) => _truncIds.get(String(call && call.id)) ?? _truncIds.get('#i' + i) ?? '';
    const _blockedCalls = planBlockedCalls(assistantMsg.tool_calls, _truncMarkOf);

    const parallelLayers = new Map(planToolLayers(assistantMsg.tool_calls)
      .map((layer) => layer.filter((c) => !_blockedCalls.has(String(c.id))))
      .filter((layer) => layer.length > 1)
      .map((layer) => [layer[0], layer]));

    for (const call of assistantMsg.tool_calls) {
      const layer = parallelLayers.get(call);
      /**
       * 【2026-11-27 恢复·P1-1】参数可能被上游截断 —— **不执行**，但必须回一条结果。
       * 悄悄跳过最糟：模型既不知道自己发过、也不知道为什么没效果，只会重发或放弃。
       */
      if (_blockedCalls.has(String(call.id))) {
        const _why = '这次调用的参数可能被上游截断了，没有执行。请重新完整地发一次。';
        const _now = Date.now();
        onEvent({ type: 'tool_start', id: call.id, name: call.function.name, args: call.function.arguments, ts: _now });
        messages.push({ role: 'tool', tool_call_id: call.id, content: 'ERROR: ' + _why });
        onEvent({ type: 'tool_end', id: call.id, name: call.function.name, ok: false, output: _why, ts: _now });
        continue;
      }
      if (layer && !signal?.aborted) {
        try {
          const _batched = await executeBatch(layer, {
            runTool: (name, args, sid, sig) => runTool(name, args, sid, sig),
            emitEvents: false, // tool_end 仍在结果处理时逐条发出
            onStart: (c) => {
              journalTokens.set(c.id, beginTool(sessionId, c));
              /* 【2026-11-27】并行批这条最容易漏：漏了并行工具就永远没有耗时。 */
              toolStartedAt.set(c.id, Date.now());
              onEvent({
                type: 'tool_start',
                id: c.id,
                name: c.function.name,
                args: c.function.arguments,
                ts: Date.now(),
              });
            },
            onResult: (c, result) => { _poMap.set(c.id, result); },
            sessionId,
            round: _harnessRunKey + ':' + round,
            signal,
            timeoutMs: Math.min(TOOL_MAX_MS, 120000),
          });
          for (const [id, result] of _batched.results) _poMap.set(id, result);
          _meter.noteParallel(_batched.stats);
        } catch (e) {
          try { console.warn('[harness] 并行批没跑起来，退回逐条执行：' + String((e && e.message) || e)); } catch {}
        }
      }
      /* 【2026-11-15 晚·删】这里原来给「这一步用了 N 次工具调用」记账，
       * 主人不要这个显示了，记账一并去掉（见 plan.mjs 顶部说明）。 */
      /**
       * 【2026-11-17 主人要求·开场提示在调用 3 次工具后自动退场】
       *
       * 原话：「把我发消息（非插话消息）后会出现的系统提示在小鱼Agent
       *        调用过三次工具调用后，自动在所有上下文、摘要等所有地方删除，
       *        直到我下一次发消息（非插话消息）时才再出现」
       *
       * 那条【每轮开始·第一条】本来只是开头定调（判断闲聊/干活、会话名、清单），
       * 可它一直躺在 messages 里，每圈都跟着发一遍 —— 工具调得越多、
       * 「请先整理清单」被重申的次数就越多，她就越容易回去重排清单。
       *
       * 现在数工具：真调满 3 次，就把它从 messages 里整条摘掉。
       * 它是 context 消息（不进历史、不进摘要），摘掉即彻底消失；
       * 下一轮主人说话时会重新拼一条新的，所以「下次发消息再出现」天然成立。
       */
      __turn.toolCallCount += 1;
      /* 【2026-11-27 加·递话要静默】把工具名记下来，收尾时判「这一轮是不是纯递话」。
       * 记在这里是因为串行 / 并行（executeBatch 内部）/ 命中缓存三条路都会走到这一行。 */
      try { _roundToolNames.push(String(call && call.function && call.function.name || '')); } catch {}
      if (__turn.toolCallCount === 3) {
        try {
          for (let _i = messages.length - 1; _i >= 0; _i--) {
            if (messages[_i] && messages[_i]._turnStartHint) {
              messages.splice(_i, 1);
              try { console.warn('[turn-hint] session=' + sessionId + ' 已调 3 个工具，开场提示退场'); } catch {}
              break;
            }
          }
        } catch { /* 摘不掉不影响这轮干活 */ }
      }
      const _hit = _poMap.get(call.id);
      if (!_hit) {
        /* 【2026-11-11 加】ts 同上：工具卡的动态耗时从事件上读 */
        /* 【2026-11-27】耗时起点：逐条执行这条也要记（并行批那条在 onStart 里记）。 */
        toolStartedAt.set(call.id, Date.now());
        onEvent({ type: 'tool_start', id: call.id, name: call.function.name, args: call.function.arguments, ts: Date.now() });
      }
      /**
       * 【工具时间闸】
       *
       * 为什么必须有：agent 上面那道闸（3 小时墙钟、整轮静默）
       * 都只在「每一轮开头」判一次。工具一旦真的蹲住不返回 —— 等输入的进程、
       * 连上就不动了的网络请求 —— 循环根本走不到下一轮开头，闸一次都轮不到。
       * 主人看到的就是界面停了，连「我卡住了」都等不到。
       *
       * 所以在这里套一层：超过 TOOL_MAX_MS 就当这个工具失败，把失败当成工具结果
       * 往下走（模型会看到「这个工具超时了」），而不是把整轮钉死。
       * 注意：这里只掐「等」，掐不断已经跑起来的子进程 —— 那是 tools.mjs 自己
       * 的 timeout 负责的（run_command 就有 120 秒）。
       */
      /**
       * 【2026-11-05 重做·超时真的能掐断子进程】
       *
       * 原来这里把**整轮的 signal** 当成 ac 传给 withTimeout，可 `AbortSignal`
       * 没有 `.abort()` —— deadline 里那句 `ac?.abort('timeout')` 必然抛 TypeError，
       * 又被空 catch 吃掉。所以注释里写的"认输后顺手把底层连接掐掉"从来没生效过：
       * 30 分钟到点，agent 往下走了，子进程 / 浏览器 / 视频任务还活着，
       * 继续占 CPU、继续改工作区。
       *
       * 现在：每个工具一个自己的 controller。
       *   · 外部中止（主人点停止）→ 同步掐这个工具；
       *   · 本工具超时 → 只掐它自己，不影响其它工具和下一轮。
       * 两者用 AbortSignal.any 合起来交给工具，工具那边 exec/browser 都监听这个信号。
       */
      const _toolAc = new AbortController();
      const _onTurnAbort = () => { try { _toolAc.abort(signal && signal.reason); } catch {} };
      try {
        if (signal && typeof signal.addEventListener === 'function') {
          if (signal.aborted) _onTurnAbort();
          else signal.addEventListener('abort', _onTurnAbort, { once: true });
        }
      } catch {}
      let _toolSignal = _toolAc.signal;
      try {
        if (signal && typeof AbortSignal.any === 'function') {
          _toolSignal = AbortSignal.any([signal, _toolAc.signal]);
        }
      } catch { _toolSignal = _toolAc.signal; }

      const _pre = _poMap.get(call.id);
      /* 【2026-11-05】命中并行缓存时，下面那段 withTimeout 的 finally 不会执行 ——
       * 手动把这次注册的 abort 监听摘掉，别攒着。 */
      if (_pre) {
        try { if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', _onTurnAbort); } catch (e) {}
      }
      const { ok, output, _errCode } = _pre ? _pre : await (async () => {
        // 只在实际执行前记账，清账由会话保存负责。
        journalTokens.set(call.id, beginTool(sessionId, call));
        try {
          return await withTimeout(
            runTool(call.function.name, call.function.arguments, sessionId, _toolSignal),
            TOOL_MAX_MS,
            {
            what: '工具「' + toolCn(call.function.name) + '」',
            ac: _toolAc,   // 这里必须给 controller：deadline 到点会调它的 abort()
            /* 【2026-11-11 删·主人要求】
             * 原来跑到 10 分钟会往正文里插一句
             *   「（「跑命令」还在跑，已经 10 分钟，再等等我。）」
             * 主人明确要求删掉：这句话会**混进她的正文里**，看着像她说了半句废话；
             * 而且主人本来就知道工具在跑（界面转着圈），不需要中间报平安。
             * 工具该跑多久还是跑多久，只是不再插话 —— TOOL_MAX_MS 那道 30 分钟的闸没动。
             */
            },
          ).catch((e) => {
            /* 【2026-11-27 恢复·P2-4】失败三类码：
             * aborted 永远优先于 timeout —— 主人叫停之后，绝不能让模型去「调大超时再试」。
             * 分类本身出错就退回老行为（原文），绝不把工具结果弄丢。 */
            let _cls;
            try {
              _cls = classifyToolError({
                aborted: Boolean(signal?.aborted || _toolAc?.signal?.aborted),
                isTimeout: Boolean(e?.isTimeout || e?.name === 'TimeoutError'),
                name: toolCn(call.function.name),
                maxMs: TOOL_MAX_MS,
                detail: String(e?.message ?? e),
              });
            } catch {
              _cls = { code: 'TOOL_FAILED', text: String(e?.message ?? e) };
            }
            return { ok: false, output: _cls.text, _errCode: _cls.code };
          }).finally(() => {
            try { if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', _onTurnAbort); } catch {}
          });
        } catch (e) {
          try { if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', _onTurnAbort); } catch {}
          throw e;
        }
      })();
      /**
       * 【工具结果里带图】
       *
       * 有的工具（video_read / video_sheet）跑完产出的不是文字，是几张图。
       * 以前只返回路径字符串 —— 模型拿到一串路径看不见东西，会去调 read_file
       * 读 PNG，读出来是乱码，最后只能说「我看不清」。它没说谎，是真没看见。
       *
       * 所以允许工具返回 { text, images: [...] }：文字照旧，图当场编码成
       * image_url 段拼进同一条 tool 消息的多模态 content。
       * 单张图读失败只丢那一张，不能让整个工具结果变成错误 ——
       * 文字部分（时间点、位置映射）本身就是有用的。
       */
      /* 【2026-11-27 恢复】有码就带码（形制 ERROR [TOOL_TIMEOUT]: …），没码走老格式，零破坏。 */
      let toolContent = ok ? output : (_errCode ? 'ERROR [' + _errCode + ']: ' + String(output ?? '') : `ERROR: ${output}`);
      let imgGot = 0;
      if (ok && output && typeof output === 'object' && Array.isArray(output.images) && output.images.length) {
        const parts = [{ type: 'text', text: String(output.text ?? '') }];
        /* 【2026-12-27 修】单张图超过「窗口一半」就缩一档再塞。
         * 以前直接 readImageDataUrl 原样编码 —— video_sheet 的图版是 445 KB PNG，
         * base64 60~74 万字符，远超单张上限（131072×0.5×3.5＝229,376 字符），
         * stripImages 只能把它压回文字，模型一张都看不见。 */
        const _cfgCap = Math.round((Number(process.env.CONTEXT_LIMIT) || 131072) * 0.5 * 3.5);
        for (const p of output.images) {
          try {
            let img = readImageDataUrl(p);
            if (typeof img.dataUrl === 'string' && img.dataUrl.length > _cfgCap) {
              let small = null;
              try { small = await shrinkImageForContext(p); } catch { small = null; }
              let shrunkOk = false;
              if (small && small.path) {
                try {
                  const _si = readImageDataUrl(small.path);
                  if (typeof _si.dataUrl === 'string' && _si.dataUrl.length <= _cfgCap) { img = _si; shrunkOk = true; }
                } catch { /* 缩完读不了就走下面落盘说明 */ }
              }
              /* 【1.1.62 修·缩不进去就别塞】原来缩完仍超上限也照塞 image_url，
               * 随后被 stripImages 当场落盘成指针、图没进上下文，模型却以为已给。
               * 现在缩不进上限就只留路径说明（指向原文件），不塞超限图段。 */
              if (!shrunkOk) {
                parts.push({ type: 'text', text: '\n[这张图超过本轮单图上限（约窗口 50%），没有进上下文。原图路径：' + String(p) + '。要用它：用 read_image 或 read_file 打开这个路径（会先缩一档再给）；若仍超限，说明这张图实在太大，只能看到落盘指针——别猜图里画了什么。]' });
                continue;
              }
            }
            parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
            imgGot += 1;
          } catch { /* 这一张读不了就算了，文字部分还在 */ }
        }
        toolContent = imgGot ? parts : String(output.text ?? '');
      } else if (output && typeof output === 'object') {
        // 兜底：万一哪个工具返回了对象却没 images，别把 [object Object] 喂给模型
        toolContent = String(output.text ?? JSON.stringify(output));
      }
      /**
       * 【1.1.65 加·主观能动性】连不上/服务没起来类报错，贴脸补一句排查提示。
       *
       * 现场：Blender MCP 连不上，报错原文写明「Make sure Blender is open」，
       * 她没查进程/端口、也没试着开 Blender，直接绕走。提示词那段（AUTONOMY_BLOCK）
       * 是长上下文里的软规矩，这一句跟着报错一起回来，最不容易被冲淡。
       * 只认连接类（connectHintFor 判据），不往 ENOENT 等参数错上乱贴。
       */
      try {
        const _ch = connectHintFor(typeof toolContent === 'string'
          ? toolContent
          : (Array.isArray(toolContent) ? toolContent.map((x) => (x && x.text) || '').join('\n') : ''));
        if (_ch) {
          if (typeof toolContent === 'string') toolContent += _ch;
          else if (Array.isArray(toolContent)) toolContent.push({ type: 'text', text: _ch });
        }
      } catch { /* 提示失败不影响工具结果 */ }
      /**
       * 【1.1.67 加】路径不存在（ENOENT/目录不存在）类报错：把「本会话工作区在哪、
       * 该用哪个相对路径」直接贴回报错。现场：她照抄摘要里的旧绝对路径
       * D:\WhaleMeadow 连撞 ENOENT，真实文件就在工作区相对路径 WhaleMeadow/...
       * 光说「不存在」她看不出来，贴脸给出相对路径和安装点才治得住。
       */
      try {
        const _errText = typeof toolContent === 'string'
          ? toolContent
          : (Array.isArray(toolContent) ? toolContent.map((x) => (x && x.text) || '').join('\n') : '');
        let _ws = '';
        try { _ws = workspaceFor(sessionId); } catch { _ws = ''; }
        const _ph = missingPathHint(_errText, _ws);
        if (_ph) {
          if (typeof toolContent === 'string') toolContent += _ph;
          else if (Array.isArray(toolContent)) toolContent.push({ type: 'text', text: _ph });
        }
      } catch { /* 路径提示失败不影响工具结果 */ }
      /**
       * 【2026-11-08 根治·干完活不列清单】
       *
       * 主人问「清单都做完了？为什么没打勾」，一查才发现这一轮压根没建清单 ——
       * 活照干、文件照改，progressBlock 却没东西可提醒，等于零保护。
       * 别的会话也出过。所以这里不靠叮嘱，直接在工具结果里钉一句话。
       */
      try {
        markToolTouched();
        const _need = planEmptyHint((() => { try { return ctxNow()?.sessionId || 'default'; } catch { return 'default'; } })());
        if (_need) {
          if (typeof toolContent === 'string') toolContent = _need + '\n\n' + toolContent;
          else if (Array.isArray(toolContent)) toolContent.unshift({ type: 'text', text: _need + '\n' });
        }
      } catch { /* 提醒本身出问题，绝不能拖垮这一轮 */ }
      /* 【2026-11-17 整轮预算闸】先记账，再决定这条要不要压。
       * 单条闸（tools.mjs 的 8000 字）管不住「30 条都合规、加起来 24 万字」，
       * 查勾鱼那次 36 万字一条就把整轮顶死了 —— 这里补的是这个洞。 */
      {
        const _len = typeof toolContent === 'string'
          ? toolContent.length
          : (Array.isArray(toolContent)
            ? toolContent.reduce((a, p) => a + (p && p.type === 'text' ? String(p.text || '').length : 0), 0)
            : 0);
        __turn.turnChars += _len;
        if (__turn.turnChars > TOOL_OUT_TURN_BUDGET) {
          try {
            const before = toolContent;
            toolContent = squeezeToolContent(toolContent, call.function.name, __turn.turnChars);
            if (toolContent !== before) {
              console.warn('[tool-budget] session=' + sessionId + ' 这一轮工具输出累计 ' + __turn.turnChars
                + ' 字，已压缩 ' + toolCn(call.function.name) + ' 这条例结果');
            }
          } catch { /* 压不动就用原样，别因为预算闸把这一轮搞挂 */ }
        }
      }
      /* 【工具后上下文实况·主人要求每调用一次工具都知道】工具结果先原样成文，
       * 随后在末尾挂一行程序尾巴（不新加消息、不动工具正文）：当前占用与模型窗口。
       * 优先用本轮仍有效的网关真数；刚压过导致真值过期时改用本地估算并明写「估」，
       * 绝不拿旧真值冒充当前值。量不出来跳过，绝不因这行尾巴打断干活。算它时本条
       * tool 消息还没 push，先按现有历史+本条正文估，误差只是一行固定开销。 */
      try {
        const _ctxWin = (() => { try { return contextWindowOf(turnModel) || 0; } catch { return 0; } })();
        if (_ctxWin > 0) {
          let _ctxUsed = 0;
          let _ctxReal = false;
          try {
            const _fu = freshUsageOf(sessionId);
            if (_fu && _fu.tokens > 0 && lastUsage && Number(lastUsage.prompt_tokens) > 0) {
              _ctxUsed = _fu.tokens; _ctxReal = true;
            }
          } catch { /* 落回估算 */ }
          if (!_ctxReal) {
            try { _ctxUsed = estimateTokens([...messages, { role: 'tool', content: toolContent }], sessionId); } catch { _ctxUsed = 0; }
          }
          if (_ctxUsed > 0) {
            const _known = (() => { try { return windowIsKnown(turnModel); } catch { return false; } })();
            const _fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
            const _pct = Math.round((_ctxUsed / _ctxWin) * 100);
            /* 【#802·电量段】与 ctxLiveLine 同口径：组装那一刻现算（≤500ms），
             * 取不到标「电量未知」绝不编数；≤20% 且放电追加「低电量，长任务先跟主人说一声」。 */
            const _batSeg = (() => {
              try { return batterySeg(readBatteryNow()); }
              catch { return '电量未知'; }
            })();
            const _tail = '\n\n〔程序实况·工具后〕当前上下文约 ' + _fmt(_ctxUsed) + ' token'
              + (_ctxReal ? '（真数：上次网关回执）' : '（本地估算）')
              + ' / 模型窗口 ' + _fmt(_ctxWin) + ' token'
              + (_known ? '（官方标注）' : '（认不出，按兜底估，不是真值）')
              + '，已用约 ' + _pct + '%。 ' + _batSeg + '。';
            if (typeof toolContent === 'string') toolContent += _tail;
            else if (Array.isArray(toolContent)) toolContent.push({ type: 'text', text: _tail });
          }
        }
      } catch { /* 实况尾巴失败不影响工具结果 */ }
      /* 【2026-11-27 恢复·工具耗时】起点在 tool_start 那一刻；这里算完就删账（别让它长）。 */
      const _durMs = Math.max(0, Date.now() - (toolStartedAt.get(call.id) || Date.now()));
      try { toolStartedAt.delete(call.id); } catch { /* 删不掉最多多留一条账 */ }
      const journalToken = journalTokens.get(call.id);
      insertAgentToolResult(messages, {
        role: 'tool',
        tool_call_id: call.id,
        content: toolContent,
        ...(journalToken ? { _journalToken: journalToken } : {}),
        /* 【2026-11-27】落盘带着耗时：刷新之后历史侧的工具卡也能显示「完成 · x分x秒」。 */
        ...(_durMs ? { _durMs } : {}),
      });
      onEvent({ type: 'tool_end', id: call.id, name: call.function.name, ok, output, images: imgGot, ms: _durMs });
      /**
       * 一个工具跑完就检查一次「是不是被叫停了」。
       *
       * 【为什么必须在这里查】
       * abort 只能掐断「正在等网络」的 fetch，掐不断一个已经跑起来的工具
       * （runTool 是同步/异步混着来的，比如 Start-Sleep -Seconds 40 就得等满 40 秒）。
       * 以前不查，主人点「停止」或者点「退出」之后，agent 还老老实实把剩下七个工具
       * 一个一个跑完才肯回来 —— 那个 finally 里的 saveSession 就一直不执行，
       * 于是磁盘上永远只有主人那句话，看起来像「她什么都没回」。
       * 现在跑完手上这一个就停，已经说过的话照样进 finally 落盘。
       */

      if (signal?.aborted) {
        /* 【#832】工具在中断后才跑完：结果虽已贴回 owner 段，但模型本圈已不会再被调用，
         * 而下一轮 llm.mjs flattenOldToolTurns 会抹掉更早工具段的纯文字 tool 结果。
         * 补一条模型可见、落盘可压缩、界面不画主人气泡的 _sysNote 回执（不带 context 标记，
         * 免被 effectiveIndexes 过滤出模型 wire），把真结果原文递给下一轮，防重做副作用。 */
        try { assertTopology(messages, 'abort-tool-tail', sessionId); } catch {}
        try {
          const _rawOut = (typeof output === 'string' ? output : String(output?.text ?? toolContent ?? '')).slice(0, 6000);
          messages.push({
            role: 'user', _sysNote: true,
            content: '〔中断前已执行完的工具回执·防副作用重做〕以下工具在中断前已实际跑完并返回结果（当时还没送交模型看），请勿当作没发生而原样重跑：\n'
              + '- ' + String(call.function.name || '') + '（call_id=' + String(call.id || '') + '）返回：\n' + _rawOut,
          });
        } catch {}
        onEvent({ type: 'aborted' });
        return { text, usage: usageTotal, aborted: true, files: outbox };
      }
    }

    /**
     * 【#819 路线A · 批末统一插量线】原本这段挂在「每跑完一个工具」的循环体内，
     *   并行批第 1 条结果回填后就 push 一条 role:user 的 _sysNote，直接劈开未齐的
     *   assistant(tool_calls) → tool×N 组：agent.mjs dedupeToolCalls 向上只跳过连续
     *   tool，撞见 _sysNote 就把后两条真结果当孤儿删；llm.mjs flattenOldToolTurns
     *   见尾是 _sysNote 又把整段工具往返抹平、normalizeToolPairing 补「没有回传」占位，
     *   主历史只剩「三调用→第1条结果→_sysNote」。现统一挪到整批工具结果全部回填后
     *   只查/插一次：批内逐工具不再 push，量线对模型可见、_sysNote 仍不上主人屏幕，
     *   工具后实况尾巴（ctxLiveLine / 程序实况·工具后）照旧拼在 tool 正文里一字不丢。
     *
     * ★ 2026-10-31 主人选 B：一轮还没结束的时候也要量。
     *
     * 以前只在「轮边界」（每轮调模型前）量一次线，于是一条超长一轮里
     * 工具连甩几十次、消息撑爆了没人吭声，撑到最后直接报错或者把老对话挤掉。
     * 【#819 改】现在每批工具结果全部回填后本地估一次 token（estimateTokens 是纯本地累加，
     * 不联网、不花钱），批内逐工具不再 push _sysNote。
     *
     * ★ 主人又说「别只设 30% 一条线，多设几条提醒」——所以这里分四档：
     *   30% 提一句（宽裕，先别忘了有这么回事）
     *   40% 催（该动手了）
     *   50% 逼（再不动就要挤掉老对话了）
     *   60% 快爆了（剩下的活先别干，把结论落下来）
     *   70% 极限（什么都别干了，先写完压缩记忆）
     * 每档只响一次（midWarned 记的是已经响到第几档），几十个工具不会刷屏。
     * 线一律按真窗口算（第 553 行的 win = contextWindowOf(turnModel)），
     * 不用 config.contextLimit —— 那是旧 config.mjs 的 128000，跟模型真窗口两码事。
     */
    /**
     * 【2026-11-01 主人揪出的第二处哑火】
     *
     * 原来这里是 `midWarned < MID_TIERS.length`：
     * 70% 那档一响，midWarned 就等于 5，这条件不成立 ——
     * **整个量线检查被整个跳过**，后面压到多少都不再量、不再喊，
     * 一路静默到 100 万当场撑死。改我上面内层逻辑根本白改，进都进不来。
     *
     * 现在判的是「窗口量出来没有」，跟「响过几档」脱钩：
     * 每跑完一个工具都进来量一次，响不响由内层的档位/水位决定。
     */
    if (win > 0) {
      try {
        /**
         * 【2026-12-06 改·量线先用真数，估的只当兜底】
         *
         * 原来一律 `estimateTokens(messages, sessionId)` —— 纯本地按字符估。
         * 校准系数（calibRatio）就是为了补这个偏差才存在的，实测同一份历史
         * 估算 47,439 而网关报 76,603（差 1.6 倍）。估算偏一点没关系，
         * 偏了还在**每档边界**上判「该不该喊」，就会喊错：
         * 明明 68% 报成 70%（白喊一次「极限」），或者 72% 报成 65%（一句不吭）。
         * 主人报的「系统连续提醒压缩了好几次还提醒压缩」，一半是这个来的。
         *
         * 现在：这一轮只要拿到过**仍然有效**的网关回执，就用那条真实
         * prompt_tokens 当水位（它**就是**当前上下文大小）；否则用估算。
         *
         * 【2026-12-07 补·必须用 freshUsageOf，不能用 realUsageOf】
         * 真值回答的是「上一次请求发出去多大」。压缩之后 messages 已经小了，
         * 真值还是压前那个大数 —— 压成功会把档位清成 0，紧接着这一行又拿旧真值
         * 量一次，**当场再喊一遍「70% 极限」**。主人点名的病就是这个。
         * freshUsageOf 在「历史被压过」时返回 null，自然回落到估算。
         */
        let _realNow = 0;
        try {
          const _fresh = freshUsageOf(sessionId);
          if (_fresh && _fresh.tokens > 0 && lastUsage && Number(lastUsage.prompt_tokens) > 0) {
            _realNow = _fresh.tokens;
          }
        } catch { _realNow = 0; }
        const midTokens = _realNow > 0 ? _realNow : estimateTokens(messages, sessionId);
        /**
         * 【2026-11-01 修·压缩完必须能重新提醒】
         *
         * 上一版只把「响到第几档」挂到跨轮，压完不归零 ——
         * 那等于「响过一次，以后永不再响」：压到 8 万之后，
         * 哪天再涨回 70 万也一声都不吭。这是把提醒废掉了，不是修好。
         *
         * 所以这里加一道复位：水位比上次响的时候明显低下来了
         * （真压过一轮才会这样），就把档位和水位一起清零，
         * 以后再涨上去照样从 30% 一路提醒下来。
         */
        const _prevAt = warnedRec.at;
        if (_prevAt > 0 && midTokens < _prevAt * MID_WARN_RESET_DROP) {
          warnedRec.tier = 0;
          warnedRec.at = 0;
          midWarned = 0;
          if (process.env.COMPRESS_DEBUG) {
            console.log('[compress] 水位降下来了（' + midTokens + ' 远低于 ' + _prevAt
              + '），量线档位已复位');
          }
        }
        // 从高档往低档找：已经撑到 55% 就直接报 50% 那档，不补报 30%/40%
        for (let ti = MID_TIERS.length - 1; ti >= 0; ti--) {
          const tier = MID_TIERS[ti];
          const lineAt = Math.floor(win * tier.ratio);
          if (midTokens < lineAt) continue;
          /**
           * 【2026-11-01 主人指出的致命漏洞：压缩没压下去，就一路静默到死】
           *
           * 上一版是「每档只响一次」：70% 响过之后，就算上下文一路涨到 100 万
           * 也一声不响，会话当场终态（code:11115 prompt is too long）再也救不回来。
           * 主人原话：「压缩后还是 70% 以上，是不是也不会再响了？然后直到超 100 万上下文？」
           * —— 是的，那一版确实会。已经用 repro-warn-death.mjs 复现过。
           *
           * 现在分两种档：
           *   · 低档（30~60%）：还是每档只响一次，别啰嗦；
           *   · 最高档（70% 极限）：**没压下去就一直喊**，每再涨 5% 窗口喊一次，
           *     直到真的压下来为止。会话快死了的时候，宁可吵，不能哑。
           */
          const isTop = ti === MID_TIERS.length - 1;
          /**
           * 【2026-11-01 补第三处漏洞：跨档不能被水位闸卡住】
           *
           * 复现出来的：32 万时响了 30% 档（水位记 32 万），
           * 后来涨到 43 万 —— 已经过了 40% 的线，可只涨了 11 万 < 12 万，
           * 被水位闸挡掉，40% 那档一声不吭。档位跳过去了就永远补不回来。
           *
           * 所以：**第一次响这一档**（tier < ti+1）不受水位闸限制，到线就响；
           * 水位闸只管「同一档重响」，防止来回刷。
           */
          const firstTimeThisTier = midWarned < ti + 1;
          if (!firstTimeThisTier && !isTop) continue;   // 低档响过了就不重响
          if (!firstTimeThisTier) {
            // 同一档重响（只可能发生在最高档）：要真涨出一截才许再喊
            const gap = Math.floor(win * 0.05);
            /**
             * 【2026-11-01 严检揪出的哑火漏洞】
             *
             * 水位基准 warnedRec.at 是「上次响的时候多大」。压缩如果只把
             * 98 万压到 92 万（没压干净），复位条件（跌到 90% 以下）不成立，
             * at 还停在 98 万 —— 于是要涨到 103 万才允许再响，
             * 可窗口只有 100 万，会话早就死了。这就是「一路静默到死」。
             *
             * 兜底：不管水位基准多高，只要**已经涨过窗口的 95%**，
             * 就必须再响一次。宁可多喊一嗓子，也不许静默到爆。
             */
            const _hardCap = Math.floor(win * 0.95);
            const _overHardCap = midTokens >= _hardCap;
            if (!_overHardCap && warnedRec.at > 0 && midTokens < warnedRec.at + gap) continue;
          }
          midWarned = ti + 1;                          // 记到这一档
          warnedRec.tier = ti + 1;                     // 跨轮记住：这一档响过了
          warnedRec.at = midTokens;                    // 跨轮记住：响的时候多大
          /**
           * 【2026-11-01 严检揪出：提醒自己会变成新的膨胀源】
           *
           * 最高档没压下去时会反复重响，每响一次就往 messages 里 push 一条。
           * 那些是**真消息**，会一直留在历史里 —— 攒上十几条，
           * 「提醒你别撑爆」的这段话自己先把上下文撑大了。荒唐。
           *
           * 所以插新的之前，先把同类旧提醒整条摘掉：历史里永远只保留最新那一条，
           * 既不会丢提示，也不会叠罗汉。别的 _sysNote（比如压缩工作单）不动。
           */
          for (let mi = messages.length - 1; mi >= 0; mi--) {
            const mm = messages[mi];
            if (mm && mm._sysNote === true && typeof mm.content === 'string'
                && mm.content.indexOf('〔量线') !== -1) {
              messages.splice(mi, 1);
            }
          }
          const _midNote = {
            role: 'user',
            content: SYS_MID_NOTE + tier.say(midTokens, lineAt, Math.round(tier.ratio * 100)),
            // 量线提醒是程序自己插的，不是主人说的：打上标记，界面只当系统小字画，
            // 不冒充「主人」说话，也不许被当成主人的话存进会话记录。
            /* 【2027-01-01 修·主人报「什么都没说，她却冒一句小鱼在呢」】
             * 现场（修复鱼 smy8q2mzgye8w 17:13:02）：量线提醒只带 _sysNote、没带 context，
             * 全库一堆「是不是主人开口」的判据都只看 role==='user' && !m.context：
             *   · 模型把它当主人开口 → 回了「小鱼在呢，主人。（轻轻摆尾巴）」；
             *   · 服务端收 turnTexts 时见裸 user 就 break → 本轮正文收成空 → 误判静默轮，
             *     又多插一条自动接续提示（diag 09:13:08 auto-continue-silent-turn）。
             * 补 context:true，与自动接续提示/汇报投递等程序注记同一口径
             * （llm wire 只认 WIRE_KEYS，context 不进报文，模型照样读得到内容）。 */
            context: true,
            _sysNote: true,
          };
          /* #819：插在整批结果全部回填之后（批尾）；llm.mjs flattenOldToolTurns
           * 对「齐组 + 尾部 _sysNote」放行，保证这一组不被误判成旧轮抹平。 */
          messages.push(_midNote);
          if (process.env.COMPRESS_DEBUG) {
            console.log('[compress] 中途第 ' + (ti + 1) + ' 档（' + Math.round(tier.ratio * 100) + '%）：' + midTokens + ' / ' + lineAt);
          }
          // 【2026-10-31 主人原话：不想看到任何压缩有关的显示】
          // 所以这档只在我自己的上下文里记一笔（上面那条 _sysNote），
          // 不再往屏幕上冒气泡，也不许说「压缩好了」这种话。
          break;                                       // 一次只报一档，别连珠炮
        }
      } catch { /* 量不出来就算了，别打断干活 */ }
    }
    /**
     * 【#478-甲 步级水位复查 · 只在工具批末尾瘦 L2】
     *
     * 为什么只在批末：轮首（1610 起）那段量纲在 round 开头，本轮工具批跑完后，
     * 本批结果已全部 push 进 messages（3270），此时 tool 配对齐全——这时做 L2
     * （只把旧工具结果内容替换成占位行，不改条数/顺序/id）安全且不破坏配对；
     * 批中做 L3 折叠会动条数、且可能要调模型生成摘要，配对没齐会直接被网关拒，
     * 所以红线：批末绝不跑 L3 compressHistory，只瘦 L2，L3 留给下一 round 轮首原路。
     *
     * 为什么每轮只查一次（slimmedAtStepEnd 护栏）：一个 turn 内可能连发很多工具批
     * （每次模型回 tool_calls 就一轮 round），水位过 SOFT 的每一批都触发瘦身的话，
     * 虽然 slimHistory 幂等（瘦过的跳过），但每做一次都会改历史、废提示缓存、
     * 多一次落盘 IO——护栏保证一轮最多批末瘦一次，轮首下一 round 仍照常复查。
     *
     * 水位口径与轮首完全一致：先用 freshUsageOf 的真值（须 lastUsage 仍代表当前历史，
     * 与 _freshTokensForGate 同判据：回执之后历史没被改小过才算真值），
     * 拿不到就 estTokens 估算；ratio 分母用 win（contextWindowOf(turnModel)，真窗口，
     * 与轮首 planTurnCompact 的 limit 同口径）；判 tier 走 decideCompact 单份判据
     * （ratio≥0.45 或 abs≥120000 → slim 才动手）。本轮保护区沿用 slimHistory 自身
     * turnStart 豁免（1329 起），本段不另造保护逻辑。
     *
     * 瘦完 changed 了必须立刻落盘：沿用轮首 onCompressed 回调（server.mjs:14430
     * commitCompression + saveSession），否则这一轮中途退出，磁盘上还是瘦前那坨。
     * try/catch 全吞：复查只是「早一点瘦身」的优化路径，量不准/瘦不动最多多背一轮
     * 旧正文，绝不能因为这一步把正在干活的主循环带崩（沿用本文件 slimHistory 失败
     * 只 warn 不抛的既有风格，见 1626-1628）。
     */
    if (!slimmedAtStepEnd && !signal?.aborted) {
      slimmedAtStepEnd = true;
      try {
        let _stepReal = 0;
        try {
          if (lastUsage && Number(lastUsage.prompt_tokens) > 0) {
            const _f = freshUsageOf(sessionId);
            if (_f && _f.tokens > 0) _stepReal = _f.tokens;
          }
        } catch { _stepReal = 0; }
        const _stepTokens = _stepReal > 0 ? _stepReal : estTokens(messages, sessionId);
        const _stepRatio = win > 0 ? _stepTokens / win : 0;
        const _stepTier = decideCompact({ ratio: _stepRatio, absTokens: _stepTokens }).tier;
        if (_stepTier === 'slim' || _stepTier === 'hard') {
          const _ss = slimHistory(messages, { sessionId });
          if (_ss && _ss.changed > 0) {
            console.log('[compact] 批末步级 L2 瘦身 ' + _ss.changed + ' 处：'
              + _ss.before + ' → ' + _ss.after + ' tok，原文本在 .state/slim/');
            if (typeof onCompressed === 'function') {
              try { await onCompressed(_ss); } catch (e) {
                console.warn('[compact] 批末瘦身落盘失败：', String(e?.message ?? e));
              }
            }
          }
        }
      } catch (e) {
        console.warn('[compact] 批末步级复查失败（不影响这一轮）：', String(e?.message ?? e));
      }
    }
  }

  // 只有设了具体上限才会走到这里；不限模式（Infinity）下循环只会因 abort 或模型收尾结束。
  if (!Number.isFinite(config.maxRounds)) {
    onEvent({ type: 'aborted' });
    return { text: (typeof text === 'string' ? text : ''), usage: usageTotal, aborted: true, files: outbox };
  }
  const stop = `\n\n[stopped: reached MAX_ROUNDS=${config.maxRounds}]`;
  onEvent({ type: 'text', text: stop });
  messages.push({ role: 'assistant', content: stop.trim() });
  return { text: stop, usage: usageTotal, lastUsage, files: outbox };
}

/**
 * 被中途打断时，历史尾部可能留着「有 tool_calls 却没有 tool 结果」的半截，
 * 直接发出去会被网关拒掉。这里把不齐的那一组整组砍掉（system/context 两条永远保留）。
 *
 * 【只修「不齐」，别吃好数据】
 * 以前末尾只要有 assistant 就无条件 pop（注释写的是「被打断、没写完的回答」），
 * 但函数没法分辨「没写完」和「写完了」—— 结果一条完整的好回复也会被吃掉。
 * 后果很实在：/api/sessions/branch 会调它，于是**分支一次就少一条消息、少一个附件**，
 * 再被 saveSession 写回磁盘，原会话里那条语音就永久没了。
 * 现在只处理真正不齐的情况：tool 结果缺失、或 assistant 带着悬空的 tool_calls。
 * 普通 assistant 一律留着 —— 它是正常内容，不是残渣。
 */
/**
 * 「这次调用没等到结果」的占位正文。
 *
 * 为什么会需要它：进程在工具跑完、结果还没写回历史时被杀，历史里就留下
 * 「有调用、没结果」。协议不许留没有前驱的 tool，也不许留没有结果的 tool_calls，
 * 两条路都堵死了 —— 除非补一条结果。
 *
 * 措辞必须让模型**不敢当成成功**：它可能已经生效（发出去的消息、删掉的文件），
 * 也可能什么都没做。所以写清「不确定」，并让上层再点名一遍具体是哪个工具。
 */
const MISSING_TOOL_RESULT = '（这次调用没等到结果 —— 进程在结果回来之前退出了。'
  + '它可能已经生效，也可能没做完，别假设它没发生；需要的话先查清楚实际效果，再决定要不要重做。）';

function missingToolResultContent(tc, tag = '被中断/未执行完成') {
  const nm = String(tc?.function?.name || tc?.name || '').trim();
  return nm ? MISSING_TOOL_RESULT + '（工具：' + nm + '，' + tag + '）' : MISSING_TOOL_RESULT + '（' + tag + '）';
}

/** 【#832】工具回填时紧贴 owner 连续 tool 段插入，避免跨 user/_sysNote 盲 push。 */
function insertAgentToolResult(messages, msg) {
  if (!Array.isArray(messages) || !msg) return;
  const id = String(msg.tool_call_id || '');
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls)
      && m.tool_calls.some((tc) => tc && String(tc.id || '') === id)) {
      let p = i + 1;
      while (p < messages.length && messages[p] && messages[p].role === 'tool') p++;
      messages.splice(p, 0, msg);
      return;
    }
  }
  messages.push(msg);
}

export function repairHistory(messages, out) {
  /* 【2026-11-19 加·被砍掉的工具调用得留个名】
   *
   * 这里会把「有调用、没结果」的工具组整条 pop 掉 —— 历史是干净了，但模型
   * 下一轮**完全不知道自己刚才调过什么**。实测后果：一个「追加一行」的命令
   * 副作用已经落地、结果还没回来时被强杀，重启后模型又原样调了一遍
   * （计数 1 → 2）。发消息、删文件、提交代码这类工具重做一次就是真事故。
   *
   * 现在把砍掉的那些调用名/参数收集到 out.dropped 里，让续跑提示能明确说
   * 「你刚才调过 run_command 做 X，结果没回来」—— 模型才能先确认副作用
   * 有没有发生，再决定要不要重试。out 是可选的，老调用点行为一个字不变。 */
  const _drop = (tcs) => {
    if (!out || !Array.isArray(tcs)) return;
    for (const tc of tcs) {
      try {
        out.dropped.push({
          id: String(tc.id || ''),
          name: String(tc.function?.name || tc.name || ''),
          args: String(tc.function?.arguments ?? tc.arguments ?? '').replace(/\s+/g, ' ').slice(0, 180),
        });
      } catch { /* 收不上就跳过，绝不因为记账拖累修复 */ }
    }
  };
  // 头部的第二种情况也要排除摘要：摘要虽然带 context:true，但它是可再折叠的旧对话，
  // 当成框架会让 floor 抬高，后面那些该清的重复 system / 悬空 tool_calls 就清不到。
  const headIsFraming = messages[1]?.context && !messages[1]?.summary;
  const floor = messages[0]?.role === 'system' ? (headIsFraming ? 2 : 1) : 0;
  /**
   * 【中段多出来的 system 一律删掉】—— 2026-10-26 修
   *
   * runAgent 每轮开头会重建 system：历史里 messages[1] 不是 context 时，
   * 它会 push 一条**全新的** system 进数组（见上面 refreshSystem 那段）。
   * 那个新对象跟着 wire 被接回历史，于是会话末尾多出一条一模一样的 system，
   * 越跑越多。system 只该有一条、只在最前面。
   */
  for (let i = messages.length - 1; i >= floor; i--) {
    const m = messages[i];
    if (m && m.role === 'system') messages.splice(i, 1);
  }
  /* 【2026-11-19 补·上一版把 _drop 挂错地方了】
   *
   * 上一版只在下面 while 的两处调 _drop，以为清理都发生在那里。实测（自测
   * check-resume-tool-journal）才发现：**最常见的清理根本走不到 while** ——
   * dedupeToolCalls 第二趟会把「带着 tool_calls、可结果没回来」的 assistant
   * 就地换成一条普通 assistant（tool_calls 被剥掉、人话留着）。
   * 于是 while 看到的尾巴已经是干净的，直接 return，一声不吭。
   *
   * 而且这个形状比整条 pop 更糟：模型看到自己说过「我先写个文件」，
   * 却完全看不到那次调用 —— 比彻底没提过更容易原样重来一遍。
   * 所以把 _drop 也传进 dedupe。 */
  dedupeToolCalls(messages, floor, _drop);
  while (messages.length > floor) {
    const last = messages[messages.length - 1];
    if (last.role === 'tool') {
      let i = messages.length - 2;
      while (i >= floor && messages[i].role === 'tool') i--;
      const owner = messages[i];
      if (!owner || owner.role !== 'assistant' || !owner.tool_calls?.length) {
        messages.pop();
        continue;
      }
      const need = new Set(owner.tool_calls.map((tc) => tc.id));
      for (let k = i + 1; k < messages.length; k++) need.delete(messages[k].tool_call_id);
      if (!need.size) return messages;
      /* 【2026-11-19 改·别把整组连结果一起扔】
       * 原来这里直接 `messages.length = i`，把 assistant 和**已经拿到的结果**一锅端。
       * 那些结果是真的，扔掉等于让模型白干一遍（工具还得重跑一次）。
       * 可协议也不许留下没有前驱的 tool，所以不能只删 assistant 留着 tool。
       * 折中：给没回来的那几颗补一条明确的占位结果 —— 历史合法、已有结果保住、
       * 缺的那颗也说得明明白白。 */
      const missing = owner.tool_calls.filter((tc) => need.has(tc.id));
      _drop(missing);
      if (!missing.length) {           // 兜底：理论上走不到，防止万一死循环
        messages.length = Math.max(floor, i);
        continue;
      }
      for (const tc of missing) {
        messages.push({ role: 'tool', tool_call_id: tc.id, content: missingToolResultContent(tc) });
      }
      continue;
    }
    // 【#832 P1-1】零结果尾组：保留 assistant(tool_calls)，为每个未回 id 补带工具名的占位
    if (last.role === 'assistant' && last.tool_calls?.length) {
      const missing = last.tool_calls.filter((tc) => tc && tc.id);
      _drop(missing);
      if (!missing.length) { messages.pop(); continue; }
      for (const tc of missing) {
        messages.push({ role: 'tool', tool_call_id: tc.id, content: missingToolResultContent(tc, '被中断/未执行完成') });
      }
      continue;
    }
    // 到这里尾部是正常的 user / 干净的 assistant，没什么要修的
    return messages;
  }
  return messages;
}

/**
 * 【拓扑关口 · 关口组②】每次发请求前先把历史洗一遍，保住 tool 配对拓扑。
 *
 * 为什么不把 dropped 明细接进续跑提示：关口只保拓扑，明细仍归 server 那条
 * out={dropped:[]} 链（server.mjs 续跑提示不动）；这里只用本地计数拿总数
 * 喂 noteRepairSkipped（关口组③）。repairHistory 本身不返回 duplicated/
 * orphaned 分项计数（只回洗好的数组），所以只记 dropped 总数，不硬造拆分。
 * 抛错直接穿透到 runAgent 外层既有兜底，不吞。
 *
 * 接入点：① attempt 顶部一处收口（覆盖断流/坏形状/429 回 attempt 的所有路径，
 * 防新增续跑路漏关口，故不逐个 continue 挂）；② round 级 steer/mail/filler
 * 三路 continue 前。repairHistory 幂等清洗，正常历史零改动。
 */
const _topologyDropLogKeys = new Set();
function assertTopology(messages, where, sessionId) {
  const _out = { dropped: [] };
  try { repairHistory(messages, _out); } catch (e) { throw e; }
  const dropped = _out.dropped.length;
  if (dropped > 0) {
    noteRepairSkipped({ sessionId: sessionId || undefined, where, dropped });
    try {
      const key = String(sessionId || '') + '|' + String(where || '') + '|'
        + _out.dropped.map((d) => String(d.id || '') + ':' + String(d.name || '')).join(',');
      if (!_topologyDropLogKeys.has(key)) {
        if (_topologyDropLogKeys.size > 500) _topologyDropLogKeys.clear();
        _topologyDropLogKeys.add(key);
        console.warn('[topology-repair] session=' + String(sessionId || '') + ' where=' + String(where || '')
          + ' dropped=' + dropped + ' detail(<=10): '
          + _out.dropped.slice(0, 10).map((d) => String(d.name || '?') + '(' + String(d.id || '?') + ')').join(', '));
      }
    } catch { /* 诊断日志失败不影响拓扑修复 */ }
  }
  return messages;
}

/**
 * 【同一个 tool_call id 只留第一次】—— 2026-10-26 修「插完话她不回」
 *
 * 病根：插话时被掐断的那一轮，它的 assistant(tool_calls) 已经在 wire 里了；
 * 等接续轮拿同一份历史重跑，网关有时会把**那个已经断掉的调用原样再吐一遍**
 * （实测同一个 id 在一份会话里出现 32 次）。以前没人管中段，于是历史越跑越脏：
 *
 *   assistant(call_X) → tool(call_X) → assistant(call_X) → assistant(call_X) → user …
 *
 * 这种形状上游按 OpenAI 协议判非法，直接回 502 —— 主人看到的就是「插了话，她不理我」。
 *
 * 规矩很简单：**第一次出现的那个 id 算正主，后面重复的一律丢掉**。
 *   · 重复的 assistant(tool_calls) → 整条删；它要是还带着人话，就把人话
 *     改成一条普通 assistant 留着（别把她说过的话也一起删了）；
 *   · 重复的 tool 结果 → 删（第一组的才有效）。
 * 只动重复的，正常的对话一条都不碰。
 */
function dedupeToolCalls(messages, floor = 0, onDrop = null) {
  if (!Array.isArray(messages) || messages.length <= floor) return messages;

  /**
   * 【两趟走，别在循环里搜数组】
   *
   * 第一版写成「边扫边 messages.some(...) 查正主是不是被删了」，
   * 单条历史几千条时那是 O(n²)，插话这一下能把主线程卡住好几秒 ——
   * 主人看到的是「打完字界面僵住」。所以分两趟：
   *   第一趟只记账（谁先认领了哪个 id、哪些要删）；
   *   第二趟一次性 splice 掉。
   */
  const ownerIndex = new Map();   // tool_call id → 第一次认领它的消息下标
  const drop = new Set();         // 要整条丢掉的 assistant 下标
  const replacedOk = new Set();   // 被「只剩人话」替代掉的那些下标
  const zeroResultFills = [];     // 【#832 P1-1】零结果组保留 assistant，drop 清理后统一补占位

  // —— 第一趟：认领 id，标记重复 ——
  for (let i = floor; i < messages.length; i++) {
    const m = messages[i];
    if (!m || typeof m !== 'object') continue;
    if (m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
    const fresh = [];
    let duplicated = false;
    for (const tc of m.tool_calls) {
      const id = tc && tc.id ? String(tc.id) : '';
      if (!id) { fresh.push(tc); continue; }        // 没 id 的没法判，留着
      if (ownerIndex.has(id)) { duplicated = true; continue; }   // 见过 → 不再重复执行
      ownerIndex.set(id, i);
      fresh.push(tc);
    }
    if (!duplicated) continue;
    if (fresh.length) {
      messages[i] = { ...m, tool_calls: fresh };
      replacedOk.add(i);
    } else {
      // 整条都是重播的：她要是还说了人话，就把人话留下，别一起删
      const said = typeof m.content === 'string' ? m.content.trim() : '';
      if (said) {
        const plain = { role: 'assistant', content: m.content };
        if (m._at) plain._at = m._at;
        messages[i] = plain;
        replacedOk.add(i);
      } else {
        // 一句话都没有的空壳 —— 落盘只会让历史更脏（实测一条会话里 928 条这种），删
        if (onDrop) onDrop(m.tool_calls);
        drop.add(i);
      }
    }
  }

  // —— 第二趟：处理 tool 结果 ——
  const firstToolAt = new Map();   // id → 第一条 tool 结果的下标
  /**
   * 每个 tool 结果「合法认领者」的下标集合：同一个 id 的**第一条** tool 消息的下标。
   * 一条 tool 合不合法，判据只有一个 —— 从它往上追、**跳过其它 tool**之后，
   * 撞见的那个非 tool 消息是不是一条带着这个 id 的 assistant(tool_calls)。
   *
   * 【为什么不能只看 ownerIndex —— 2026-10-30 修 · 干活鱼2 的 LLM HTTP 400】
   *
   * repairHistory 收拾尾巴时是这么写的：尾部 assistant 带着 tool_calls、
   * 后面一条 tool 结果都没有 → `messages.pop()` 把它砍掉。
   * 可那个形状在「assistant(tool_calls) + tool 结果 + 用户的下一句话」里也成立吗？
   * 不成立 —— 用户的话就顶在 tool 后面。真正发生过的是这种情况：
   *
   *   assistant(call_X) → tool(call_X) → （标成「这条不要了」）→ 尾巴 pop 掉的是谁？
   *   pop 只会摘最后一个元素，于是**它摘掉的是别的东西，留下了 assistant 的空壳** …
   *   反过来也真踩过：有一条 assistant(call_X) 被动过（tool_calls 被清空成 []），
   *   而它下面那条 tool(call_X) 还在，ownerIndex 里那个 id 依旧认着它的位置。
   *
   * 于是 wire 上出现 `assistant(无 tool_calls) → tool(call_X) → user`，
   * 上游一句话就怼回来：「Messages with role 'tool' must be a response to a
   * preceding message with 'tool_calls'」—— 从此这个会话每一轮都 400，
   * 主人说多少句「继续」都没有回音（干活鱼2 就是这么卡死的）。
   *
   * 所以这里不再信 ownerIndex 的位置账，改成**在数组上现追现验**：
   *   · 往上追、跳过连续的 tool，找到那个「非 tool」的老大；
   *   · 它必须是 assistant，且 tool_calls 里真有这个 id；
   *   · 它是这一组里第一个 tool 结果（重复的照样丢）。
   * 三条缺一条就把这条 tool 结果丢掉 —— 留一条没人认领的 tool 结果，
   * 换来的就是整轮请求被拒，不如丢。
   */
  const okTool = new Set();
  for (let i = floor; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== 'tool' || !m.tool_call_id) continue;
    const id = String(m.tool_call_id);
    // 一条 id 只认第一个结果，后面的都是重播
    if (firstToolAt.has(id)) { drop.add(i); continue; }
    // 往上追：跳过连续的 tool，看撞见的是谁
    let k = i - 1;
    while (k >= floor && messages[k] && messages[k].role === 'tool') k--;
    const owner = k >= floor ? messages[k] : null;
    const owned = Boolean(owner)
      && owner.role === 'assistant'
      && Array.isArray(owner.tool_calls)
      && owner.tool_calls.some((tc) => tc && String(tc.id) === id)
      && !drop.has(k);
    if (!owned) { drop.add(i); continue; }
    firstToolAt.set(id, i);
    okTool.add(id);
  }
  /**
   * 反过来也要清：assistant 带着 tool_calls，可它的 tool 结果被上面丢光了
   * （或者从来没有过）—— 那这一组的 assistant 就是悬空的，同样会被拒。
   * 只砍挂在末尾/紧挨着下一个非 tool 的那种，别动中段还能自洽的组。
   */
  for (let i = floor; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
    if (drop.has(i)) continue;
    const orphan = m.tool_calls.some((tc) => tc && tc.id && !okTool.has(String(tc.id)));
    if (!orphan) continue;
    // 后面直接跟着的不是这个 id 的 tool → 这组没结果，悬空
    const next = messages[i + 1];
    /**
     * 【2026-10-30 修：悬空的 tool_call 认错人】
     *
     * 主人报：干活时刷新屏幕，界面停在半截（工具显示"完成"、话断成两截），
     * 之后越刷越坏，得反复刷新才恢复。
     *
     * 查到根：刷新的那一刻，历史正好存成「assistant 带 tool_calls，可它的结果还没写进去」，
     * 而后面紧跟着的 tool 其实认的是【另一颗】call。
     * 老的判法只看「下一条是不是 tool」，是就当成"有结果"放过去了 ——
     * 那颗没人认领的 call 留在历史里，上游直接 400：
     *   Messages with role 'tool' must be a response to a preceding message with 'tool_calls'
     * 这一轮就废了，界面停在半截；刷新后接续又读到同一份坏历史，继续 400，越刷越坏。
     *
     * 现在改成：挨个看紧跟其后的那串 tool，得有一条的 tool_call_id 真正认领我这颗 call 才算数。
     */
    let hasFollowing = false;
    for (let j = i + 1; j < messages.length; j++) {
      const t = messages[j];
      if (!t || t.role !== 'tool') break;          // 出了 tool 串，后面都跟这一组无关
      if (drop.has(j)) continue;
      const owned = String(t.tool_call_id || '');
      if (owned && okTool.has(owned)) { hasFollowing = true; break; }
    }
    if (hasFollowing) continue;   // 还有结果在，交给下一轮判断，不在这儿拆
    /* 【#832 P1-1】零结果组不再剥 tool_calls 或 pop：模型需要看见自己刚发起过什么调用。
     * 仍记 onDrop（供遥测与续跑提示点名），并在 drop 索引清理完成后统一补 MISSING_TOOL_RESULT。 */
    if (onDrop) onDrop(m.tool_calls.filter((tc) => tc && tc.id && !okTool.has(String(tc.id))));
    zeroResultFills.push(m);
  }

  if (drop.size) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (drop.has(i)) messages.splice(i, 1);
    }
  }
  for (const owner of zeroResultFills) {
    const oi = messages.indexOf(owner);
    if (oi < 0) continue;
    const tcs = Array.isArray(owner.tool_calls) ? owner.tool_calls : [];
    if (!tcs.length) continue;
    let p = oi + 1;
    const haveIds = new Set();
    while (p < messages.length && messages[p] && messages[p].role === 'tool') {
      haveIds.add(String(messages[p].tool_call_id || ''));
      p++;
    }
    const add = tcs.filter((tc) => tc && tc.id && !haveIds.has(String(tc.id)))
      .map((tc) => ({ role: 'tool', tool_call_id: tc.id, content: missingToolResultContent(tc) }));
    if (add.length) messages.splice(p, 0, ...add);
  }
  return messages;
}

function sumUsage(acc, u) {
  const next = acc ?? { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  /**
   * 【2026-11-02：把缓存字段也累加进来】
   *
   * 以前这里只累加三个数，`prompt_cache_hit_tokens` 全被丢掉。
   * 后果不是少个字段那么轻 —— 它一路传到算钱那一步，就成了「接口没报缓存」，
   * 于是全部按主人指定的 98% 命中率去估。
   * 可 DeepSeek 明明每条 usage 都在报真数，白瞎了，报的钱也就不准。
   *
   * 两家字段名不一样，都认：
   *   DeepSeek: prompt_cache_hit_tokens / prompt_cache_miss_tokens
   *   OpenAI : prompt_tokens_details.cached_tokens
   */
  const det = u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object' ? u.prompt_tokens_details : {};
  const hit = Number(u.prompt_cache_hit_tokens ?? det.cached_tokens ?? 0);
  const miss = Number(u.prompt_cache_miss_tokens ?? 0);
  return {
    prompt_tokens: next.prompt_tokens + (u.prompt_tokens ?? 0),
    completion_tokens: next.completion_tokens + (u.completion_tokens ?? 0),
    total_tokens: next.total_tokens + (u.total_tokens ?? 0),
    /* 【2026-11-18 修·calls 恒为 0】server 两处读 usage.last_calls 存进 _usage.calls，
     * 可 sumUsage 从来没记过这个字段 → 界面那份数据永远是 0。
     * 一圈 = 一次模型请求，累加次数就是这一轮调了几次模型。 */
    last_calls: Number(next.last_calls ?? 0) + 1,
    // 只要有一圈报了缓存就记着（没报的那些圈当 0，不影响别的圈的贡献）
    prompt_cache_hit_tokens: Number(next.prompt_cache_hit_tokens ?? 0) + hit,
    prompt_cache_miss_tokens: Number(next.prompt_cache_miss_tokens ?? 0) + miss,
  };
}

function appendInboxMessage(messages, it) {
  if (it._sysNote === true) {
    messages.push({ role: 'user', content: String(it.text ?? ''), context: true, _sysNote: true });
    return;
  }
  const message = composeUserMessage(it.text, it.attachments);
  if (!message.content) return;
  const who = String(it.who ?? '').trim();
  const tag = '[' + who + ']';
  if (who && who !== '主人' && who !== '小鱼' && !message.content.startsWith(tag)) {
    message.content = tag + ' ' + message.content;
  }
  if (it._inboxId) {
    if (messages.some((m) => m?.role === 'user' && m._inboxId === it._inboxId)) return;
  } else if (message._files || message._images) {
    // 兼容没有投递标识的旧附件队列。
    if (messages.some((m) => m?._steer === true && !m._inboxId && m.at === it.at
      && m.content === message.content && m._who === it.who)) return;
  } else if (isSteerAlreadyLanded(messages, it.text, it.at, it.who, it.whoId)) {
    return;
  }
  const atChars = Number(it.atChars);
  messages.push({
    ...message,
    _steer: true,
    ...(it.who ? { _who: String(it.who) } : {}),
    ...(it.whoId ? { _whoId: String(it.whoId) } : {}),
    ...(Number.isFinite(atChars) && atChars >= 0 ? { _atChars: atChars } : {}),
    ...(Number.isFinite(it.at) ? { at: it.at } : {}),
    ...(it._inboxId ? { _inboxId: it._inboxId } : {}),
  });
}

/**
 * 【这句插话是不是已经落进历史了？】—— 2026-11-11
 *
 * 首字延迟（模型还没吐第一个字）那个窗口里，/api/interject 会判「这一轮没在跑」，
 * 于是把主人的话**带 `_steer: true` 直接推进历史**；前端并不知道，仍按自己的
 * 兜底逻辑重发一遍 → 撞 409 → 改走 steer 通道 → 这句话又被塞进信箱 →
 * agent loop 在下一步 drainSteps 取到它，再 push 一条 = **历史里同一句两份**。
 *（主人看到的就是「我发的那句话重复了」，办事鱼会话里 [246][247][248] 就是这形态。）
 *
 * 判据刻意收得很窄，只认「同文 + 带 _steer + 就在队尾附近」：
 *   · 没有正文回复隔开时，允许 5 秒内的同文匹配，识别前端的兜底重投。
 *   · 跨正文回复只认相同的入队时间戳，既拦重启续跑的副本，也保留用户有意重发的同文。
 *
 * @param {Array} messages 当前要发给模型的消息数组（历史 + 本轮已落的）
 * @param {string} text 信箱里这条插话的正文
 * @param {number} [at] 插话的入队时间戳
 * @returns {boolean} true = 已经有了，别再 push
 */
function isSteerAlreadyLanded(messages, text, at = 0, who = '', whoId = '') {
  const arr = Array.isArray(messages) ? messages : [];
  const nz = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
  const want = nz(text);
  if (!want) return false;
  const wantAt = Number(at) || 0;
  const AT_TOL = 5000;
  let answered = false;
  for (let i = arr.length - 1, seen = 0; i >= 0 && seen < 4; i--) {
    const m = arr[i];
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'assistant') {
      if (!m.tool_calls?.length && !m._sysNote && String(m.content ?? '').trim()) answered = true;
      if (answered && !wantAt) break;
      continue;
    }
    if (m.role !== 'user') continue;
    seen += 1;
    if (m._steer !== true) continue;
    if (nz(m._text ?? m.content) !== want) continue;
    const sameIdentity = whoId && m._whoId ? whoId === m._whoId : String(who || '') === String(m._who || '');
    if (!sameIdentity) continue;
    if (!wantAt) return true;
    const mAt = Number(m.at) || 0;
    if (mAt && (mAt === wantAt || (!answered && Math.abs(mAt - wantAt) <= AT_TOL))) return true;
  }
  return false;
}

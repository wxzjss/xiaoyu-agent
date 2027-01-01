// Minimal web server: static UI + one SSE endpoint that runs the agent.

import { createServer } from 'node:http';
import { readFile, open as pvOpen } from 'node:fs/promises';
import { writeFileSync, createReadStream, statSync, readFileSync as pvReadFileSync, readdirSync, readFileSync as __rotRead, writeFileSync as __rotWrite, mkdirSync as __mkPaste, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, relative, extname, basename, isAbsolute as isAbsolutePath } from 'node:path';
import { config } from './config.mjs';
import { createArchiveWork } from './archive-work.mjs';
/* 【#478-丙】每轮收尾补发 turn/end 影子日志（排查旁路，不进上下文）。journal 自身
 * 契约就是「坏掉不拖主流程」：appendJournal 全程 try/catch 不抛，这里再包一层吞错，
 * 双保险保证发事件失败不拖收尾落盘顺序。 */
import { appendJournal } from './harness/journal.mjs';
/* 【1.1.111 删·整轮看门狗】createTurnWatchdog 已随 turn-watchdog.mjs 整道拆除（误杀实锤），挂载见 startServer 内删除说明。 */
/* 【2026-11-27 加·B1-4】首字延迟 / 整轮耗时打点（只写指标文件，不进对话、不上屏）。 */
import { noteTurnLatency } from './harness/telemetry.mjs';
import { TOOL_MAX_MS, LLM_IDLE_MS } from './deadline.mjs';
// 小鲸在场的开关。必须在顶层导入：以前写在接口分支里用 await import，
// 出了分支 whaleOn 就没了，而每轮收尾那句 if (whaleOn()) 还在 —— 每轮都崩。
import { whaleOn, setWhaleOn, markWhaleSpoke, whaleSpokeThisTurn, forgetWhaleSession } from './whale-presence.mjs';
import { spectatorsOf, isSpectator, setSpectators, forgetSpectatorSession } from './spectator.mjs';
// 顶栏那个「小鱼」按钮：默认在场，禁用后这个会话后面的话她一个字都不发。
import { fishOn, setFishOn, forgetFishSession } from './fish-presence.mjs';
/* 【2026-12-28 加·持续模式（从 Codex persistent mode 移植）】按会话开关 + 自动跟进链条。
 * 必须顶层导入：轮末收尾 / 上下文拼接 / 接口分支都在用。 */
import {
  persistOn, setPersistOn, forgetPersistSession, persistResetChain,
  persistDecide, persistMarkContinue, persistContinuePrompt,
  persistTakeExhaustedNote, persistExhaustedNote, persistChainInfo,
} from './persist.mjs';
import { runAgent, systemPrompt, repairHistory } from './agent.mjs';
/* 【2026-12-06 加】删会话要清「压缩史」那本账（按会话 id 一个文件）。
 * 不清就是孤儿，且 id 复用时会串到新会话头上（见 forgetCtxLive 的注释）。 */
import { forgetCtxLive } from './ctx-live.mjs';
/* 【1.1.111 删·重复守卫】forgetRepeatSession 已随 repeat-guard.mjs 整道拆除；孤儿账本 repeat-ledger.json / repeat-hits.jsonl 在数据目录 .state 下，收口时一并清掉。 */
/* 【2026-11-19 加】工具「正在跑」的落盘账。历史不是唯一证据 —— 整轮没落盘时
 * 只有这本账知道「她刚才调过什么」。见 src/tool-journal.mjs 顶部注释。 */
import { liveTools } from './tool-journal.mjs';
import { startSelfwake, stopSelfwake, noteReplied, noteSpoke, shouldFire, getState as selfwakeState } from './selfwake.mjs';
import { startCron, listTasks, addTask, removeTask, setEnabled as cronSetEnabled, markRan as cronMarkRan, dueTasks } from './cron.mjs';
// 启动自检用：查每个工具是不是都有中文 description / 参数说明。
import { checkToolDocs, setPeerWake, setPeerDeliver, setRunningProbe, setSessionRenamer, runWithToolContext, tools as allTools, killOrphanChildren, forgetToolOut } from './tools.mjs';
import { checkSkills } from './skills.mjs';
import { browse, readImageDataUrl, readImageBytes, composeUserContent, composeUserMessage, isImagePath } from './attach.mjs';
import { mimeOf, fileKindOf, fmtSize, outboxPath, sendCheck } from './outbox.mjs';
import { getOverride, setOverride, clearOverride } from './session-overrides.mjs';
// 任务清单（界面面板用）：跟小鱼自己的 plan 工具是同一份数据，别另存一套
import { planPublicView, planUiAction, readPlanTxt, loadPlan, planHasOpenSteps, forgetPlan } from './plan.mjs';
// 超窗截断后留下的原文（.state/oversize/），第七种存储形态：删会话要一起搬走
import { forgetOversize } from './compress.mjs';
// localVersion：更新器眼里「本地该是哪一版」。跟正在跑的版本可能不是一个数 ——
// 见下面 /api/health 里 running/target 的注释。
import { localVersion } from './updater.mjs';
// 前情：一进来就记得的那段对话。只贴给模型看，不进会话记录，界面也不会画出来。
import { preludeContextMessage, preludeInfo, addPreludeFromPath } from './prelude.mjs';
// 会话记忆文件：一个会话一份自己的本子，每轮拼进系统提示（见 persona.mjs 的 memoryBlock）。
import { ensureMemory, copyMemory, trashMemory, memoryInfo, readMemory, writeMemory, appendDigest, appendFixed, wipeMemory, snapMemory, SKELETON, saveTurnThink, lastTurnThink, digTurnThink } from './session-memory.mjs';
// 记忆本整本界面：小鲸那本是跨会话的，也要给主人看（见 /api/memory/book）
import { readWhaleMemory, memoryPath as whaleMemoryPath } from './whale-memory.mjs';
// 全局闲聊记忆（跨会话）—— 也给 /api/memory/book 一并吐出来
import { readCasualText as readCasualMemory, memoryPath as casualMemoryPath } from './my-memory.mjs';
import { editMessage, undoEdit, editInfo, editDigest, digestLines, syncMemoryAfterEdit, unsyncMemoryAfterEdit, locateByMsgAt, purgeMemoryForMessages } from './edit.mjs';
/* 【1.1.111·触顶解锁】被压段存档读写（folded.mjs）：摘要条插件可解锁段、解锁定结构化回读 */
import { readIndex as _foldedReadIndex, findSegment as _foldedFind, readSegmentMessages as _foldedReadMsgs, writeSegmentMessages as _foldedWriteMsgs, deleteSegment as _foldedDeleteSeg } from './folded.mjs';
// 整份数据备份：会话 / 人设 / 模型配置 / 设置，换电脑或重装时救命用。
import { backupSummary, buildBackup, restoreBackup } from './backup.mjs';
// 进行中那一轮的草稿：边跑边落，进程被杀也不会把已经说出来的话全丢。
import { saveDraft, readDraft, draftAsMessage, dropDraft, makeDraftThrottle } from './turn-draft.mjs';
// 中途投递信箱：主人一边看她干活一边插的话排在这里（照 dsh 的 steering，见 inbox.mjs）
import { steer, clearInbox, inboxCount, peekInbox, purgeStale as purgeStaleInbox, dropAlreadyLanded, forgetInbox } from './inbox.mjs';
/* 【#478-丙】每轮收尾的影子日志 turn/end。四路收尾共用这一份拼装：
 * 只带机械事实（会话、轮次、成败、耗时），不抄正文、不调模型、不看记忆开关
 * （它是排查旁路，关记忆时照样记）。turnId/startedAt 在场（live 柜子）才带，
 * 取不到就不硬造。ts 实现在这里：既进载荷、也当幂等去重的区分量——
 * 同轮同载荷连发两次（收尾被重走）会撞 journal 的幂等键被吞，正合预期。 */
function emitTurnEndJournal(sessionId, phase, extra = {}) {
  try {
    const ts = Date.now();
    const payload = { ts, phase, ok: extra.ok === true };
    if (extra.turnId != null && extra.turnId !== '') payload.turnId = extra.turnId;
    if (Number.isFinite(extra.startedAt) && extra.startedAt > 0) {
      payload.ms = Math.max(0, ts - Number(extra.startedAt));
    }
    appendJournal(sessionId, 'turn/end', payload);
  } catch { /* 旁路吞错：发事件失败绝不拖收尾落盘 */ }
}

/* 【2026-11-15 加】后台任务跑完叫醒（主人：「回归类全改成后台跑，跑完自动叫醒该会话ai」） */
/* 【2026-11-17】删掉 6 条旧书架路由后，只剩 initKnowledge 还在用 ——
 * 启动时建一次索引（server.mjs 里 initKnowledge() 那行）。
 * 其余函数（listCards/getCard/saveCard/deleteCard/importCards/exportCards/reorderCards）
 * 已经没人从这里调了：agent 要存卡/查卡走的是 tools.mjs 里对 knowledge.mjs 的直连，
 * 不经这层。别再往这个 import 里加，加了就是死代码。 */
import { initKnowledge } from './knowledge.mjs';
// 崩溃后续跑：临死前记下「谁被打断了」，下次启动接着做（见 resume.mjs）
import { markInterrupted, takeInterrupted, peekInterrupted, dropInterrupted, listInterrupted, markAllPlanned } from './resume.mjs';
// 睡眠/休眠醒来后续跑：检测在 electron/main.cjs，判断与编排在这里（见 wake-resume.mjs）
import { createWakeResumer, wakeStallMs } from './wake-resume.mjs';
/**
 * 【QQ小鱼】2026-11-01 加。
 *
 * 三段分工：qq.mjs 管存、qq-bridge.mjs 管连、qq-server.mjs 管「跑成一轮」。
 * mountQq 放在下面（函数都声明完了之后），路由里用 await import 现取 ——
 * 这样 QQ 没配的时候一个字节都不加载，也就不会因为缺 SDK 把启动弄挂。
 */
import { mountQq, ensureQqSession, renameGroupSession, runQqTurn, markQqOwner } from './qq-server.mjs';
/** 「这是我」口令的有效期（跟 qq.mjs 里的 CLAIM_TTL_MS 保持一致，只给界面显示用） */
const CLAIM_TTL_PUB = 10 * 60 * 1000;

/**
 * 【诊断日志】2026-10-31 加
 *
 * 以前断流、续跑失败这些错误只 console.warn 到 stderr ——
 * 可打包版的 stderr 是进 Electron 的，主人和下一个我都看不见，
 * 排查时只能靠猜（「续跑为什么没续上」就是猜了半天才找到）。
 *
 * 现在一律往 .state/diag.log 追加一行带时间的记录，最多留 800 行。
 */
import { unlinkSync as __fsUnlinkSync, appendFileSync as __diagAppend, mkdirSync as __diagMkdir, readFileSync as __diagRead, writeFileSync as __diagWrite, existsSync as __diagExists, readdirSync as __diagReaddir } from 'node:fs';
import { join as __diagJoin } from 'node:path';
/* 【2026-11-15 加】实时柜子恢复要判断目录在不在 */
import { existsSync as __liveExists } from 'node:fs';
function diagLog(tag, detail) {
  try {
    const fs = { appendFileSync: __diagAppend, mkdirSync: __diagMkdir, readFileSync: __diagRead, writeFileSync: __diagWrite };
    const path = { join: __diagJoin };
    const dir = path.join(config.dataDir, '.state');
    fs.mkdirSync(dir, { recursive: true });
    const line = `${new Date().toISOString()} [${tag}] ${String(detail).replace(/\n/g, ' ').slice(0, 600)}\n`;
    fs.appendFileSync(path.join(dir, 'diag.log'), line, 'utf8');
    // 太长就砍掉前面：只留最后 800 行
    const p = path.join(dir, 'diag.log');
    const all = fs.readFileSync(p, 'utf8').split('\n');
    /* 【2026-11-10 D2·原子写】diag.log 是排障的命根子，轮转那一刀要是停在半截，
     * 前面的历史就全没了。走 writeFileAtomic（rename 原子换），不再直接盖。 */
    if (all.length > 800) writeFileAtomic(p, all.slice(-800).join('\n'));
  } catch { /* 日志写不了也不能影响主流程 */ }
}

import { getWhaleProfile, saveWhaleProfile, MAX_PERSONA_CHARS, whalePersonaForEditor, defaultWhalePersonaPath, setWhalePersonaAsDefault } from './whale-profile.mjs';
// 进程兜底：一处没 catch 的异常不该让整个程序消失。
import { installGuards, crashSummary } from './crash-guard.mjs';
// 版本检查：每次启动跑一次（selfcheck 节流也照样查），界面上也能手动点。
import { quickCheck, updateStatus, startUpdateWatcher, lastUpdateInfo } from './updater.mjs';
// 装机：新版安装包下好之后，人点「装一下」才真装（装完会重启，不能自作主张）
import { spawnSilentInstall, dropInstaller } from './updater-installer.mjs';
import { buildSessionLog } from './session-log.mjs';
import { sessionToText, txtFilenameOf } from './session-text.mjs';
import { applySafeWord, sessionModeWord, inPersonaMode } from './mode.mjs';
// 人设档的档位词名（默认「人设」）—— 她的安全词档位要用
import { personaWord } from './persona.mjs';
import {
  getSettings,
  saveSettings,
  matchSafeWord,
  safeWordNoteFor,
  DEFAULT_SETTINGS,
  resetBottomLines,
  resetBottomLinesToFactory,
  setDefaultBottomLines,
  setDefaultSafeWords,
  setDefaults,
  defaultBottomLines,
  currentBottomLines,
  defaultSafeWords,
  defaultSafeWordNote,
  resetSafeWords,
  resetSafeWordsToFactory,
  effectiveContextLimit,
  contextLimitInfo,
} from './settings.mjs';
// 自动档的水位线按模型窗口算，窗口表在 rates.mjs（跟价目表放一起）
import { autoLimitFor, AUTO_COMFORT_RATIO, AUTO_ACT_RATIO, windowIsKnown } from './rates.mjs';
import {
  personaInfo,
  saveUserPersona,
  resetUserPersona,
  switchPersona,
  createPersona,
  savePersonaText,
  renamePersona,
  deletePersona,
  resetPersona,
  setPersonaAsBuiltinDefault,
  wipePersonaText,
  setPersonaAsDefault,
  withPersonaScope,
} from './persona-store.mjs';
// 【2026-11-01】人设按会话：会话删了，把「它用哪套人设」这条记录一起清掉
import { clearSessionPersona } from './persona-session.mjs';
// 2026-10-29 智能体卡：内置两张（小鱼/小鲸）+ 主人自定义的
import {
  listAgents,
  getAgent,
  addAgent,
  renameAgent,
  removeAgent,
  saveAgentPersona,
  resetAgentPersona,
  setAgentModel,
  sessionAgentId,
  sessionAgentMap,
  setSessionAgent,
  groupAgentIds,
  setSessionGroup,
  mainAgentId,
  activeAgentIds,   /* 2026-11-09 重做：主智能体 + 接话名单的唯一真源 */
  /* 屋里的人·2026-11-01：顺序（拖）与开关（启用才说话） */
  setSessionGroupOrder,
  isGroupMemberEnabled,
  setGroupMemberEnabled,
  groupEnabledMap,
  /* 颜色接口·2026-10-29 */
  agentColor,
  agentColorMap,
  setAgentColor,
  allowedSpeakersOf,
  setAllowedSpeakers,
  setAgentQuiet,
  MAX_GROUP,
  AGENT_XIAOYU,
  AGENT_XIAOJING,
  MAX_AGENTS,
  MAX_PERSONA_CHARS as MAX_AGENT_PERSONA_CHARS,
  /* 角色卡·2026-11-01 导入/导出（见 agents.mjs 的 exportCard / importCard） */
  exportCard,
  importCard,
  cardFileName,
  /* 【2026-12-03】删会话时清「谁在说话」+「屋里还有谁」（2061/7204 个死键的来源） */
  forgetAgentSession,
} from './agents.mjs';
// 管理员权限：按会话的开关键（见 admin-mode.mjs 文件头）。
import { adminOn, setAdminOn, adminSessions, forgetAdminSession } from './admin-mode.mjs';
import {
  wipeWorkers as wipeTaskWorkers,
  taskOn,
  setTaskOn,
  taskFeatureOn,
  taskInfo,
  listWorkers,
  pruneWorkers,
  forgetSession as forgetTaskSession,
} from './task-mode.mjs';
/* 【2026-11-11 团队模式】后台派发/停/回传的通道注入与启动清理（src/team.mjs） */
import { setTeamChannels, markInterruptedWorkers, resumeInterruptedWorkers, stopWorker, isWorkerAlive, BOOT_AT, startWorkerReaper, forgetWorkerTrace } from './team.mjs';
// 【陪看屏幕】最近看过的几帧 + 帧目录（界面点开看大图用，见 /api/screen/frames）
import { recentFrames, turnOffScreen, turnOnScreen } from './tools-screen.mjs';
// 【2026-11-22 加】读文件记账本：会话删了要跟着撕，否则内存里攒一堆没人认领的 id
import { forgetSession as forgetReadTrack } from './read-track.mjs';
/* 【增强提示词】输入框那颗星星的一次性改写调用（src/enhance-prompt.mjs，2026-11-11） */
import { enhancePrompt } from './enhance-prompt.mjs';
import { frameDir as screenFrameDir, prune as pruneFrames, capture as captureScreen } from './screen-capture.mjs';
import { getFeatures, featureNameOfTool, getEnabledMap, featureOnFor, setFeatureScoped, GLOBAL_ONLY_FEATURES, TOOL_FEATURE, TOOL_OWNERS, exportFeatures, exportFeaturesTo, importFeatures, removeCustomFeature, featureNumber, setFeatureNumber, metaToolNames, forgetFeatureSession } from './features.mjs';
import {
  identityState,
  currentIdentity,
  currentIdentityId,
  isOwnerIdentity,
  setIdentity,
  addCustomIdentity,
  updateCustomIdentity,
  removeCustomIdentity,
  editIdentity,
  resetBuiltinIdentity,
  setIdentityAsDefault,
  restoreIdentityDefault,
  identityBlock,
  identityOn, pinOthersBeforeSwitch, listIdentities,
  /* 【2026-12-03】删会话时清「这个会话是谁在说话」（53 键 29 死，且它管着安全词权限） */
  forgetIdentitySession } from './identity.mjs';
// 同一个人连着说 → 拼成一段。实现在 merge-voice.mjs，抽出去是为了能真跑一遍验。
import { mergeSameVoice } from './merge-voice.mjs';
import { extractInlineImages } from './gen-image.mjs';
import { setImageMemoryHooks, looksLikeEditPrompt } from './media-state.mjs';
/* 【2026-12-03】删会话时忘掉它的常驻目标（goals.json 以 sessionId 为键、只增不减） */
import { forgetGoalSession } from './borrowed-tools.mjs';
import { makeInlineImageSink } from './inline-image.mjs';
import {
  getSkinState,
  writeSkin,
  skinVideoPath,
  skinMusicPath,
  importMusic,
  ensureBundledVideo,
  ensureBundledMusic,
  DEFAULTS as SKIN_DEFAULTS,
} from './skin.mjs';
/* 【2026-11-13 合并 mac 侧】外观中心：主题 / 壁纸 / 可插拔 js 插件的仓库层。
 * 独立模块（只吃 config.dataDir），与我们皮肤视频系统互不干扰。 */
import {
  pluginsView,
  togglePlugin,
  removePlugin,
  pluginFile,
  openPluginsDir,
  importPlugins,
  createPluginFromCode,
  getAppearance,
  setAppearance,
  /* 【1.1.92】StudioTwin 项目页（检查鱼产物）：状态 / 补登记 / 填 Key */
  STUDIOTWIN_ID,
  studioTwinStatus,
  ensureStudioTwinBridge,
  ensureStudioTwinRegistered,
  saveStudioTwinKey,
  /* 【1.1.92】Blender MCP 项目页（主人令内置）：登记 / 启停 / setup */
  BLENDER_ID,
  blenderStatus,
  ensureBlenderRegistered,
  runBlenderSetup,
  /* 【#785】Sculta MCP（几何/工业零件建模）：登记 / 启停 / 状态（无项目页、无 Key） */
  SCULTA_ID,
  scultaStatus,
  ensureScultaRegistered,
} from './plugins.mjs';
import { getTTSState, writeTTS, speak } from './tts.mjs';
import { runtimeInfo, installRuntime, removeRuntime, readyPythons, readyFfmpeg, ensureVoiceRuntimeInBackground } from './voice-runtime.mjs';
import { postMail, peekMail, takeMail, claimMail, ackSessionMail, formatMail, peerInfo, mailCount, forgetSessionPeer } from './peer.mjs';
import { getThinking, setThinking, LEVELS, levelFor, detectSessionLevels } from './thinking.mjs';
import { getChatStyle, setChatStyle } from './chatstyle.mjs';
/* 【2026-12-25 加】每轮结束后自动生成「预消息」（输入框上方那几条） */
import { suggestFor, forgetSuggest, suggestEnabled, setSuggestEnabled } from './suggest.mjs';
import {
  getRetry429,
  setRetry429,
  retryState,
  startCooldown,
  isRateLimited,
  handoffMessage,
  recordMigration,
  setMigrating,
  getMigrating,
} from './retry429.mjs';
import { runSelfCheck, decideMode, lastSelfCheck, pendingIssues } from './selfcheck.mjs';
import {
  hasOpening,
  markOpened,
  seedOpeningMessages,
  finishOpening,
  openingEnabled,
  // 2026-10-31：openingTexts / setOpeningTexts / resetOpeningTexts 不再 import ——
  // 功能页那个「开场白」入口删了，按会话/全局改开场白的老 API 也一起撤了，
  // 现在开场白只按智能体卡存（cardOpening / setCardOpening）。
  openingHeadIndexes,
  isOpeningMessage,
  openingSpan,
  cardOpening,
  setCardOpening,
  personaOpening,
  setPersonaOpening,
  cardOpeningEnabled,
  setCardOpeningEnabled,
  unmarkOpened,
  wasOpened,
  forgetOpening,
} from './opening.mjs';
import {
  listModels,
  keyForBaseURL,
  keysForBaseURL,
  saveModel,
  deleteModel,
  selectModel,
  testModel,
  activeEndpoint,
  endpointFor,
  restoreEnvModel,
  probeEndpoint,
  launchEntryFor,
} from './models.mjs';
/**
 * 【2026-12-06 接线·主人 11-25 要的「模型没开就自动拉起」】
 *
 * 这个模块 11-25 就写好了（探端口、按配方 spawn、等就绪、并发去重），
 * 但**全库一个调用方都没有** —— 功能只有一个壳，主人点了「测连通」还是连不上。
 * 现在接三个入口：启动时、测连通、拉一下。三条都只对**本机地址 + 配了配方**的
 * 那条生效，远程服务商一律跳过（`ensureLocalUp` 自己会判，这里不重复判断）。
 */
import { ensureLocalUp, warmActiveLocal } from './local-launch.mjs';
/* 【2026-11-16 严检】本机 DeepSeek 的 import 一并删掉（模块已不存在） */
import { loadRewinds, effectiveIndexes, createRewind, undoLastRewind, restoreWorkspace, restoreMemory } from './rewind.mjs';
/* 【1.1.79·删翻原文】原折叠存档的服务端入口（list/read/clearSession）已删除；
 * folded.mjs 只剩 currentSegId 给压缩记忆对段校验用，不再 import 存盘那套。 */
/* 【2026-11-30 加】展开表按会话记账 —— 会话删了要把那一桶扔掉，
 * 见下面 forgetEverythingAboutSession 的说明。 */
import { forgetSession as forgetExpandBook } from './tool-expand-book.mjs';

/**
 * 【2026-11-30 修·「会话删了要清什么」这张清单散在三处、已经漂移】
 *
 * 这个仓里跟会话绑定的状态越加越多：会话记忆本、办事模式的 worker 账、
 * 读文件记账本、按会话的人设选择、工具展开表、折叠存档……
 *
 * 而「删会话」有三个入口（自动丢弃空壳 / 单个删除 / 批量删除），
 * **每一处都手写了一串 try { xxx(id) } catch {}**。三份清单肉眼可见地不一致：
 *
 *   · `folded.mjs` 的 `clearSession` —— 注释写着「删会话时一起删，免得越攒越多」，
 *     **全库一个调用方都没有**，折叠存档永远只增不减；
 *   · `tool-expand-book.mjs` 的 `forgetSession` —— 注释写着「会话关掉时清账，
 *     别让进程越跑越肥」，**同样一个调用方都没有**；
 *   · 批量删除那处**漏了 `clearSessionPersona`**（单个删除有），
 *     于是批量删掉的那批会话，在 `.state/persona-session.json` 里留下永久死条目。
 *
 * 危害不是「内存多几百字节」这一层：这些表都以 sessionId 为键，一旦某个 id 被复用
 * （恢复会话、导入导出、主人手工改 json 都可能），残留状态就**串到另一个会话身上**
 * —— 展开表串了只是白背几个 schema，人设串了是新会话顶着别人的设定开口。
 *
 * 修法不是把三处补齐（下次加第七种状态照样漏），是**清单只留一份**：
 * 所有「会话没了要清什么」都写在这个函数里，三个入口一律调它。
 * 以后加新的会话级状态，只改这一处。
 *
 * ── 2026-11-30 补第二批（又是同一个病，量出来的） ──
 *
 * 这几张**按 sessionId 存盘**的表，全库同样一处都不清，已经积成垃圾场：
 *
 *   · `.state/fish-on.json`         3970 键，**3926 个死会话（98.9%）**
 *   · `.state/whale-on.json`        4831 键，**4784 个死会话（99.0%）**
 *   · `.state/session-overrides.json` 458 键，**409 个死会话（89.3%）**
 *       └ 它的 `clearOverride()` 注释明写「会话没了就把它的覆盖一起删掉，别留垃圾」，
 *         **全库 0 个调用方** —— 注释许的愿，一行代码都没兑现。
 *
 * 为什么这次非要清：三张表都以 sessionId 为键。id 一旦被复用（恢复会话、
 * 导入导出、手工改 json 都可能），残留状态就串到新会话身上 ——
 * 模型/思考强度错位、小鱼被意外静音、小鲸没被邀请却自己冒出来。
 *
 * chronicle（岁月史书）不进这张清单：`buildChronicle` 每次建库都按「sessions 目录
 * 里还有没有这个 id」重算一遍，`for (const id of byId.keys()) if (!seen.has(id)) byId.delete(id)`
 * 会把死书和 docs/index 一起撤掉，它自己就是清理者，重复清反而容易和建库抢写。
 */
function forgetEverythingAboutSession(id) {
  const done = [];
  const step = (name, fn) => {
    try { fn(); done.push(name); } catch (e) {
      /* 不许静默：清不掉会变成跨会话串账，必须留一行 */
      try { console.warn('[session-forget] ' + name + ' 没清掉 ' + id + ': ' + String((e && e.message) || e)); } catch {}
    }
  };
  step('memory', () => trashMemory(id));                 // 本子挪进 .trash，不直接删
  step('worker', () => forgetTaskSession(id));           // 办事模式 worker 只属于这个会话
  step('read-track', () => forgetReadTrack(id));         // 看过哪些文件的记账
  step('persona', () => clearSessionPersona(id));        // 这个会话用过哪套人设
  step('expand-book', () => forgetExpandBook(id));       // 展开过哪些工具（原来从没清过）
  step('override', () => clearOverride(id));             // 模型 / 思考强度覆盖（原来从没清过）
  step('fish-on', () => forgetFishSession(id));          // 小鱼在不在（原来从没清过）
  step('whale-on', () => forgetWhaleSession(id));        // 叫不叫小鲸（原来从没清过）
  step('persist-on', () => forgetPersistSession(id));    // 持续模式开关 + 自动跟进链条账
  /**
   * 【2026-12-03 加·第二批漏网的四张表】—— 都是「以 sessionId 为键、只增不减」，
   * 实测死键率 99% / 50% / 37 / 100%：不修的话 id 一旦被复用就跨会话串账，
   * 而且清不掉的时候外面看不出来（见 step 里那行 warn）。
   */
  step('drafts', () => { dropDraft(id); });              // 这一轮的半截草稿（37 个全是死的）
  step('opening-mark', () => forgetOpening(id));         // 开过场的记号（2924/2974 是死的）
  step('admin-mode', () => forgetAdminSession(id));      // 管理员开关（18 键 9 死）
  step('feature-by-session', () => forgetFeatureSession(id)); // 按会话的功能开关（2/3 死）

  /**
   * ══ 【2026-12-03 第三批·④⑥ 动态哨兵认出来的四张】══
   *
   * 前面那两批是靠「按注释找 + 按 sessionId 扫」找出来的，这一批是**结构扫描**
   * 找出来的（⑥ 哨兵原来其实也是硬编码名单，见脚本里的修正说明）。
   * 实测死键率：agents.bySession **2056/2061（99.8%）**、
   * agents.groupBySession **7173/7204（99.6%）**、identity.bySession 29/53、
   * goals 2/4 —— 合计七千多个死键，此前一个都没清过。
   */
  step('agents', () => forgetAgentSession(id));           // 谁在说话 + 群聊屋里还有谁
  step('identity', () => forgetIdentitySession(id));      // 这个会话是谁在说话（管着安全词权限）
  step('spectator', () => forgetSpectatorSession(id));    // 旁观者名单
  step('goals', () => forgetGoalSession(id));             // 常驻目标
  /* 【2026-12-03 加】信箱是「一个会话一个文件」，不是一张表 —— 上面那套
   * 静态哨兵扫的是 `x[sessionId] =`，永远扫不到它。实测 .state/peers/ 38 个
   * 文件全部是死会话的，而 peer.mjs 唯一的清理手段 sweep() 只按「30 天」
   * 判、生产上 0 个调用方。id 一旦复用，上一个会话收到的私信（带着发信人
   * 身份和指令）会原样出现在新会话里。 */
  step('peer-mailbox', () => forgetSessionPeer(id));      // 会话之间递的私信
  /* 【2026-12-03 加】worker 轨迹也是「一个会话一个目录」，同样扫不到。
   * 实测 17 个目录全是死会话的，reapDeadWorkersOnce 只收 worker 不删目录。 */
  step('worker-trace', () => forgetWorkerTrace(id));      // 子 Agent 的逐步日志
  /* 【2026-12-03 加】超长工具输出的原文目录也是「一个会话一个目录」。
   * TOOL_OUT_KEEP=200 只数单个会话内的文件，整个目录没有上限 ——
   * 实测 32 个目录全是死会话的、1172 个文件 36.2MB。 */
  step('tool-out', () => forgetToolOut(id));              // 超长工具输出的原文
  /* 【2026-12-03 加】每个会话在 .state/plan/ 下有最多三个文件（.json/.txt/.board.md），
   * key 就是 sessionId。pruneSaveArchives 只管 _history/ 子目录的 100 份上限，
   * 主目录本身没有上限也没有按会话清。实测 98 个文件 / 38 个 key 全死 / 10.1MB —— 
   * 是所有「按会话命名」的地方里体积最大的一处，而且会直接进提示词。 */
  step('plan', () => forgetPlan(id));                     // 这个会话的任务清单
  /* 【2026-12-03 加】信箱也是「一个会话一个文件」。这一轮之前删会话这条路上
   * **没有任何人清它**：`clearInbox` 全库只有 /api/stop 一个调用点（那是「这一轮
   * 停手」，不是「删会话」），`purgeStale` 只按 30 分钟过期、管不着「会话没了」。
   * 只有「主人插了话 → 立刻点停止 → 把这个会话删掉」这一小串会留下文件，
   * 所以实测当天是 0 个 —— 但那就是 MEMORY 第 26 条的形状：没调用点比有 bug 更危险。 */
  step('inbox', () => forgetInbox(id));                   // 压着还没送进去的插话
  /* 【2026-12-04 加·第七种形态】`.state/oversize/` 里放的是「超窗被截断的原文」，
   * 文件名是 `<会话id>-<序号>-<时间戳>.txt` —— **id 当前缀、后面两段可变后缀**，
   * 比 sessions/ 那种「id + 一个点 + 长串」还多一层。
   * 全库 grep 结果：**一行清理代码都没有**，这个目录也没有任何上限。
   * 实测 4 个文件 / 10.5MB，其中 7.6MB 属于已经被压缩过好几轮的老会话。
   * 走 .trash 不 unlink：那是主人亲口打的字被截断前的样子，他可能想找回。 */
  step('oversize', () => forgetOversize(id));             // 超窗截断前的原文
  /* 【2026-12-06 加·第八种形态】`.state/ctx-live/<会话id>.json` 存的是这个会话的
   * 压缩史（压过几次、每次从多少到多少）。**id 一个文件**，跟 peers/plan 同形，
   * 静态哨兵扫 `x[sessionId] =` 扫不到它 —— 是新写的那条门禁当场抓出来的。
   * 不清的后果：id 复用之后新会话一开口，实况块就说「你已经压过 5 次」。 */
  step('ctx-live', () => forgetCtxLive(id));              // 上下文实况 / 压缩史
  /* 【1.1.111 删·重复账本】repeat-ledger 的清账行已随 repeat-guard 模块拆除，不再有按会话存的重复账。 */
  return done;
}


/**
 * 【2026-11-12 加·本机 DeepSeek 登录引导】
 * 本机 DeepSeek 没登录的时候要把内置浏览器拉到登录页。
 * 内置浏览器归主进程管（electron/main.cjs 里挂在 globalThis.__xiaoyuBrowser），
 * 这里只借通道，不自己造窗口；通道不在就老实说打不开，不装成功。
 */
async function openInBrowser(url) {
  const ch = typeof globalThis !== 'undefined' ? globalThis.__xiaoyuBrowser : null;
  if (!ch || typeof ch.open !== 'function') return { ok: false, error: '内置浏览器通道不可用' };
  try {
    const r = await ch.open(url);
    return { ok: r?.ok !== false, error: r?.ok === false ? String(r.error || '打不开') : '' };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

import {
  publicMobileState,
  enableMobile,
  disableMobile,
  rotateMobileToken,
  forgetDevice,
  checkAccess,
  touchDevice,
  pairingInfo,
  lanAddresses,
} from './mobile.mjs';
import { qrSvg, pairingUrl } from './qrcode.mjs';
import { startHealthWatch, pruneOrphans, pruneWorkerFiles } from './state-sweep.mjs';
import { ensureAgentPresets } from './agent-presets.mjs';
import { workersSnapshot } from './task-mode.mjs';
/* rotateArchive / compactTrash 现在由维护子进程调（scripts/maint.mjs），
 * 主进程不再直接用它们 —— 保留 import 会让人误以为启动路径还在跑同步 IO。 */
/* 【2026-11-26 加】维护批处理的调度层：只拉起 detached 子进程，不在主进程干活。
 * 原来这里是直接调 compactTrash/rotateArchive（同步 IO），11-08 被 if(false) 停用，
 * 之后一直没人补 —— 回收站就这样攒了 11898 个文件。 */
import { scheduleMaintenance } from './maint-schedule.mjs';
import {
  isSessionId,
  newSessionId,
  loadSession,
  saveSession,
  messageKey,
  listSessions,
  /* 【2026-11-11 加】异步版列表读盘：/api/sessions 重算那一下原来把事件循环钉死
   * 1.6~2.4 秒（实测同期 /api/health 从 2ms 被拖到 2336ms）。改成 await 让出去。 */
  listSessionsAsync,
  deleteSession,
  renameSession,
  uniqueSessionTitle,
  getLastSessionId,
  setLastSessionId,
  titleFromMessage,
  exportSession,
  exportAllSessions,
  parseImport,
  importSessions,
  sessionPath,
  /* 【2026-11-10 D2·原子写】diag.log 轮转、after-restart.json 这类状态文件
   * 之前用裸 writeFileSync 直接盖，进程被杀那一刻会留半截 JSON。
   * 统一走 sessions-core 的 writeFileAtomic（tmp+fsync+rename+EPERM 重试）。 */
  writeFileAtomic,
  /* 【2026-11-18】轮次 id —— 见 sessions-core 里 newTurnId 的注释 */
  newTurnId,
} from './sessions-core.mjs';
/* 【2026-11-18】设备环境预热：位置天气、亮度音量窗口。
 * 都是「异步取、同步读」—— contextMessage 只读缓存，这里负责定时刷新。 */
import { warmEnv, refreshBattery } from './sysinfo.mjs';
import { refreshDevice } from './device-info.mjs';
/* 【2026-11-18】工作区按会话分：文件预览 / 附件目录 / health 都要认会话目录 */
import { workspaceFor, sharedWorkspace, currentSessionId, runInSession } from './workspace.mjs';
/* 【2026-11-18】切走时把「只开场过、谁都没说过话」的空壳会话扔掉（主人要求） */
import { judgeEmptyShell } from './empty-shell.mjs';

/**
 * 界面文件目录。
 *
 * asar 是只读的（程序开着时还锁死），改不了里面的 public/index.html。
 * 但主窗口是从本地服务器 loadURL 出来的，所以这里给可写的数据目录留个口子：
 * 数据目录下 public/ 里放了的文件优先用它，没有的照旧从 asar 里读。
 * 这样更新界面不用重新打包，也不动资源根。
 */
/**
 * 【为什么这两个函数在模块顶层】—— 2026-10-29 修崩溃
 *
 * 它们原来定义在「跑一轮对话」那个函数体里面（挨着 committed 那行 Set），
 * 可是 /api/sessions/select（点左边列表切会话）也要用 alreadyCollected 去查
 * 「这段正文历史里收过没有」—— 那是另一个请求，根本进不到那个函数体，
 * 于是每次点会话都 ReferenceError: alreadyCollected is not defined，
 * 落成没人接的 Promise 拒绝，桌面端表现为整窗闪退（.state/crash.log 里连报 7 次）。
 * 都是纯函数，放顶层最省事，两边都能用。
 */
/**
 * 【2026-10-29 修 · 防「同一条回答落盘上百遍」】
 *
 * 症状（主人这次报的）：切出去再切回来、重启一次，会话里同一条回复就多一份，
 * 最后历史里躺着 3~5 份一模一样的长回答，界面上看就是「说了一大堆活」。
 *
 * 病根：commitWireBack 只靠两个 Set 挡重复 —— committed 和 wireSeenBefore，
 * 两个都是**按对象身份**记的。可 wireMessages 中途会被重新赋值（拼身份标签、
 * mergeSameVoice、专业模式 filter），一旦换了数组，老对象就不在里面，
 * 于是同一条 assistant 被当成「新的」再接一遍，一遍一遍接下去。
 *
 * 现在加一道**按内容**的关：算个指纹，最近 200 条里已经有同样内容的就不接。
 * 指纹只看 role + 正文 + 工具调用 id，不看对象，也不看 _at（_at 是后补的，
 * 同一条两次接进来的 _at 可能不同，用它当键会漏）。
 */
const msgFingerprint = (m) => {
  if (!m) return '';
  // Persisted inbox identity survives copies and changes to the model-facing content.
  if (m.role === 'user' && m._inboxId) return JSON.stringify(['inbox', m._inboxId]);
  const body = typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p) => (p && (p.text || p.type)) || '').join('\n')
      : '';
  const ids = Array.isArray(m.tool_calls) ? m.tool_calls.map((t) => String((t && t.id) || '')).join(',') : '';
  // _at 是服务端给每条 assistant 盖的时间戳：同一次生成只有这一个值。
  // 带上它，才能分清「同一句话被重复接入」（同 _at，该挡）和「我过一会儿又说了一遍」（不同 _at，该留）。
  const delivery = m.role === 'user' && m._steer === true
    ? JSON.stringify([m.at ?? m._at ?? '', m._whoId || m._who || '', m._atChars ?? null, m._images || [], m._files || []])
    : String(m._at || '');
  return String(m.role || '') + '|' + delivery + '|' + String(m.tool_call_id || '') + '|' + ids + '|' + body;
};
/** 这段正文最近收过没有（只看尾部，够用且便宜） */
const alreadyCollected = (ms, m) => {
  if (!Array.isArray(ms) || !m) return false;
  const fp = msgFingerprint(m);
  if (!fp || fp.endsWith('|')) return false;   // 空正文也不当成重复（工具空壳另有判据）
  const from = Math.max(0, ms.length - 200);
  for (let k = from; k < ms.length; k++) {
    if (msgFingerprint(ms[k]) === fp) return true;
  }
  return false;
};


const PUBLIC = join(config.root, 'public');
const PUBLIC_OVERRIDE = config.packaged ? join(config.dataDir, 'public') : '';

/** 按「数据目录 > 资源目录」的顺序找界面文件 */
async function readPublic(name) {
  if (PUBLIC_OVERRIDE) {
    try {
      return await readFile(join(PUBLIC_OVERRIDE, name));
    } catch {}
  }
  return readFile(join(PUBLIC, name));
}

/** 静默模式下少打日志（自检、测试用） */
const quietBoot = process.env.MINI_AGENT_QUIET === '1';

// Sessions are stored on disk (.state/sessions/<id>.json); this Map is only a hot cache.
const sessions = new Map();

/** Session from memory, else from disk, else null. */
function getSession(id) {
  if (!isSessionId(id)) return null;
  const hot = sessions.get(id);
  if (!hot) {
    const cold = loadSession(id);
    if (!cold) return null;
    sessions.set(id, cold);
    return cold;
  }
  // 【内存那份可能比磁盘旧】
  // sessions Map 是纯缓存，进程活着的期间一直是同一个对象。只要磁盘上的会话文件
  // 被别的路径改过（另一个进程、手动恢复备份、update 后重载），内存里就还是老样子。
  // 以前这里直接 return hot，于是「内存少的消息」会一路带下去：
  // 分支拿到的是残缺数据，再被 saveSession 写回磁盘，磁盘上的真数据就被覆盖没了。
  // 现在每次取都瞄一眼文件修改时间，更新时间晚于内存里的 updatedAt 且磁盘那份更新，
  // 就用磁盘的换掉缓存。多一次 statSync，比丢消息便宜太多。
  /**
   * 【别因为 mtime 变新就换对象】—— 2026-10-27 修
   *
   * updatedAt 是在 writeFileSync **之前**赋的，落盘必然比它晚几毫秒。
   * 于是 st.mtimeMs > hot.updatedAt 恒为真（实测 17/17 个会话全真，中位差 7.8ms），
   * 每次 getSession 都重新读盘换一个新对象。
   *
   * 后果：/api/chat 开跑时抓的那个 session 成了孤儿，她的回复全推在孤儿上；
   * 中途别的路径（插话、小鲸、定时存盘）每存一次盘就换一次对象，
   * 收尾时孤儿写回磁盘 —— 等于「她说的话全消失」。
   *
   * 改成两道关：
   *   ① mtime 要比 updatedAt 多出 SLACK_MS，才可能是外部真的改过（排除自己刚写完）；
   *   ② 就算过了第一关，还要磁盘那份**真的多出消息**才换。
   * 内容一样就返回原对象 —— 正在跑的那一轮手里的引用不能被动。
   */
  const SLACK_MS = 1500;
  try {
    const st = statSync(sessionPath(id));
    const known = Number(hot.updatedAt) || 0;
    if (st.mtimeMs > known + SLACK_MS) {
      const fresh = loadSession(id);
      if (fresh) {
        const hotN = Array.isArray(hot.messages) ? hot.messages.length : 0;
        const freshN = Array.isArray(fresh.messages) ? fresh.messages.length : 0;
        if (freshN > hotN) {
          sessions.set(id, fresh);
          return fresh;
        }
      }
    }
  } catch {}
  return hot;
}

/**
 * 工具输出可能几十万字（跑个命令把整个目录树打回来），界面回放只需要看个大概，
 * 所以截断。真要看全文，会话文件里原样都在。
 */
const TOOL_ARGS_MAX = 600;
const TOOL_OUT_MAX = 3000;


/**
 * 【2026-10-31 主人要求：折叠的工具调用不占上下文，但我能手动点开看】
 *
 * 主人原话：「要求折叠的工具调用具体消息内容不占上下文，但你可手动打开查看」。
 *
 * 【为什么不能直接删】
 * 上游有硬规则：role:'tool' 那条前面必须有一条 assistant.tool_calls 点名同一个 id，
 * 少一条就 400「Messages with role tool must be a response to a preceding message with tool_calls」。
 * 所以删不得。
 *
 * 【做法】把**老得已经收起来**的那批 tool 结果的正文换成一两行摘要，
 *   tool_call_id / role 一个字不动，配对照旧成立；
 *   完整原文还在会话 json 里，界面点开那条灰照旧能看见全文。
 *
 * 【只动 wire，不动 history】
 * wire 是 history 的浅拷贝，元素是同一批对象。原地改对象会污染存档和界面，
 * 所以这里**换新对象**替换 wire 里的位置，history 那边原封不动。
 *
 * @param {Array} list  wire 数组（会被就地替换元素）
 * @param {number} keep 最近多少条 tool 结果保持完整（正在干的这一轮）
 */
function collapseOldToolBodies(list, keep = 6) {
  try {
    if (!Array.isArray(list) || !list.length) return list;
    // 从后往前数 tool 消息，数够 keep 条就标成「保留」
    const keepSet = new Set();
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m && m.role === "tool") {
        if (n < keep) { keepSet.add(m); n++; }
      }
    }
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || m.role !== "tool" || keepSet.has(m)) continue;
      const body = typeof m.content === "string" ? m.content : (Array.isArray(m.content) ? m.content.filter((p) => p && p.type === "text").map((p) => p.text).join(" ") : String(m.content ?? ""));
      // 本来就短的不用换，换了也没省下什么
      if (body.length <= 200) continue;
      const oneline = body.replace(/\s+/g, " ").trim();
      const head = oneline.slice(0, 120);
      const err = /^\s*ERROR:/.test(body) ? "（失败）" : "";
      const brief = "〔旧工具结果已收起" + err + "，全文 " + oneline.length + " 字，需要就看会话记录〕" + head;
      // 换新对象，别动 history 里那个
      /* 【2026-11-15 修·「旧工具结果已收起」被当成新消息写进历史】
       * 这个函数是**给发给模型的那份拷贝**用的（wire），可下游
       * 「把 wire 里 seen 没有的接回 history」那个循环只认对象身份 ——
       * 这里换出来的新对象没在 seen 里 → 每条被收起的旧工具结果都被当成
       * 「新消息」push 进历史。实测会话 smwg61ggmhd4a：一次续跑就多出
       * 238 条 `旧工具结果已收起`，tool_call_id 跟前面完全重复（上游会 400），
       * 还把真正的新消息挤到后面，界面上看就是「中间一段没了」。
       * 现在打 `_collapsed` 记号，接回历史那一律跳过（三处循环都认）。 */
      list[i] = Object.assign({}, m, { content: brief, _collapsed: true });
    }
    return list;
  } catch (e) {
    // 收不起来也不能让这一轮发不出去
    console.warn("[ctx] 旧工具结果收起失败：", String(e && e.message || e));
    return list;
  }
}

function clipTool(s, max) {
  const t = String(s ?? '');
  if (t.length <= max) return t;
  return t.slice(0, max) + `\n…（后面还有 ${t.length - max} 字，完整内容在会话文件里）`;
}

/**
 * 把一条 assistant 消息里的 tool_calls 加上对应的执行结果，整理成界面能画的样子。
 *
 * 【为什么要有这个】
 * 以前 publicSession 只交气泡，工具调用和结果全被当成「噪音」跳过了 ——
 * 于是一轮干完活退出再回来，那一整屏的工具调用全都消失，看起来像她什么都没做。
 * 工具调用是这一轮的经过，本来就该跟着回复一起留在界面上。
 *
 * 结果靠 tool_call_id 配对（历史里 role:'tool' 的消息只带这个 id）。
 * 失败时 agent.mjs 会把内容写成 `ERROR: xxx`，所以 ok 能从内容里认出来；
 * 结果压根没落盘（那一轮被打断了）就给 null，界面显示「没跑完」，别冒充失败。
 */
function toolListOf(m, toolResults, toolDurs) {
  if (!Array.isArray(m.tool_calls) || !m.tool_calls.length) return [];
  const out = [];
  for (const c of m.tool_calls) {
    const f = (c && c.function) || {};
    const id = String((c && c.id) || '');
    const raw = toolResults.has(id) ? toolResults.get(id) : null;
    let ok = null;
    if (raw !== null) ok = !/^\s*ERROR:\s*/.test(raw);
    /* 【2026-11-27 恢复】耗时从落盘消息的 _durMs 索引里取；老会话没有就是 0（界面不画）。 */
    const ms = Number((toolDurs && toolDurs.get(id)) || 0) || 0;
    out.push({
      id,
      name: String(f.name || '工具'),
      args: clipTool(f.arguments || '', TOOL_ARGS_MAX),
      ok,
      output: raw === null ? '' : clipTool(raw, TOOL_OUT_MAX),
      ...(ms > 0 ? { ms } : {}),
    });
  }
  return out;
}

/**
 * 老会话内联大图的「剥过一次」缓存：key 是消息对象，value 是 {text, images}。
 * 用 WeakMap —— 消息对象被换掉/会话卸载后自动回收，不会攒内存。
 * 见 publicSession 里 data:image/ 那段（2026-11-18）。
 */
const _inlineStripped = new WeakMap();

/** What the UI needs to redraw a session: bubbles + the tool calls that went with them. */
function publicSession(session) {
  const turns = [];
  /* 这个会话的主智能体叫什么 —— 只给「消息自己没记名字」的兜底用。
   * 取不到就空着，前端还有它自己的兜底，别在这儿抛。
   *
   * 【2026-11-19 收尾修正·第一版取错了源】
   * 第一版这里写的是 `mainAgentId`（屋里名单第一个还开着的人）。可「谁在屋里排队」
   * 和「这个会话用哪张嘴说话」是两件事：
   *   · 真正决定开口的是 `agentForSession` → `sessionAgentId`（agents.json 的 bySession，
   *     也就是会话列表上那颗绑定的牌）；
   *   · 名单头（groupBySession）只说明群里排队顺序。
   * 于是出现「绑了小白曦、但名单头还是小鱼且没关掉」的会话 —— 名单口径算出「小鱼」，
   * 兜底就白改了。抽查 2041 个绑卡会话，3 个栽在这儿。
   * 现在按两个证据走：先看绑定，没绑定才退回名单头。 */
  const mainNameOfSession = (() => {
    try {
      const sid = String(session && session.id || '');
      const nameOfId = (id) => {
        if (!id) return '';
        const a = listAgents().find((x) => String(x.id) === String(id));
        return a ? String(a.name || '') : '';
      };
      /* ① 这个会话绑的卡（最硬的证据：新消息就是按这张卡的人格生成的） */
      const bound = (() => { try { return sessionAgentId(sid); } catch { return ''; } })();
      if (bound) return nameOfId(bound);
      /* ② 没绑卡：退回屋里的名单头（群里第一个还开着的人） */
      return nameOfId(mainAgentId(sid, (x) => mateSwitchOn(x, sid)));
    } catch { return ''; }
  })();
  // 回退：只按「有效下标」画气泡，被撤回的那些直接不出现。
  const all = Array.isArray(session.messages) ? session.messages : [];
  /* ══════════════════════════════════════════════════════════════════
     【2026-11-14 主人报「重启后子Agent干活卡全跑到最新位置」】
     老会话（重启前收尾的）里，一轮的 worker 快照全挂在最后一条 assistant 上。
     这里**只在内存里重排**（不改盘）：按每个 worker 的 startedAt 挂到时间上
     最接近的 assistant，让它们各回各位。新落盘已经按位置分了，这里是幂等的。
     ══════════════════════════════════════════════════════════════════ */
  const _asstAt = [];
  for (let _i = 0; _i < all.length; _i++) {
    const _m = all[_i];
    if (_m && _m.role === 'assistant' && !_m.context) _asstAt.push({ i: _i, at: Number(_m.at) || 0 });
  }
  const _workerByIndex = new Map();
  for (let _i = 0; _i < all.length; _i++) {
    const _m = all[_i];
    if (!_m || !Array.isArray(_m._workers) || !_m._workers.length) continue;
    for (const _w of _m._workers) {
      const _wt = Number(_w && (_w.startedAt || _w.at || _w.endedAt)) || 0;
      let _target = _asstAt.length ? _asstAt[_asstAt.length - 1].i : -1;
      if (_wt > 0) {
        let _best = Infinity;
        for (const _a of _asstAt) {
          if (!(_a.at > 0)) continue;
          const _d = Math.abs(_a.at - _wt);
          if (_d < _best) { _best = _d; _target = _a.i; }
        }
      }
      if (_target < 0) continue;
      if (!_workerByIndex.has(_target)) _workerByIndex.set(_target, []);
      _workerByIndex.get(_target).push(_w);
    }
  }
  const alive = new Set(effectiveIndexes(all, loadRewinds(session)).keep);
  // 哪些句子主人手动改过（下标 → 最后一次改的时间），界面据此点「· 改过」
  const editedAt = editInfo(session);
  // 会话开头那一对 user→assistant 是新建时垫的：它们在历史里就是两条真实的对话，
  // 模型看到的就是这一份完整的记录（不带任何记号），只有界面从开头把它们跳过。
  // 用位置判断而不是在消息上打标记，是为了让盘里的历史干干净净、看不出人工痕迹。
  const headSkip = openingHeadIndexes(all);
  // 历史里 role:'tool' 的消息本身不是「谁说的话」，只带 tool_call_id。
  // 先按 id 建索引，等会儿把结果挂回对应的那条 assistant 上（工具调用就是这么配对的）。
  const toolResults = new Map();
  /* 【2026-11-27 恢复】工具耗时索引：agent 把毫秒写在 role:'tool' 消息的 _durMs 上，
   * 这里按 tool_call_id 建一张表，交给 toolListOf 挂到 turn.tools[].ms —— 刷新后也能显示。 */
  const toolDurs = new Map();
  for (const x of all) {
    if (x && x.role === 'tool' && x.tool_call_id) toolResults.set(String(x.tool_call_id), String(x.content ?? ''));
    if (x && x.role === 'tool' && x.tool_call_id && Number(x._durMs) > 0) toolDurs.set(String(x.tool_call_id), Number(x._durMs));
  }
  for (let i = 0; i < all.length; i++) {
    const m = all[i];
    /* 【1.1.92 改·主人报「小白曦滚轮翻不到以前消息」】
       1.1.79 按当时令删了压缩提示与翻原文后，摘要消息（context+summary）在界面上
       整条消失：滚轮到顶只剩摘要之后的尾巴，看起来像「以前的消息全没了」。
       Codex/Muse 的 /compact 是「模型上下文换摘要、画面上的记录不清除」
       （Muse Code 官方文档明说 compact 后画面的记录不会清掉）。
       这里改为：摘要消息交成一条 `csum` turn（只带给界面看、不进模型上下文的
       字段照常），前端画成可展开的折叠条，展开可看摘要、点「看原文」只读翻旧段。
       判据仍是 summary+context 双标记（程序兜底摘要同一形状）；正文里抠段号给
       前端调 /api/csum-text 用，抠不到段号的老摘要就只显摘要、不给原文入口。
       其余 context 消息（_sysNote 等程序代递话）仍整条不上屏，口径不动。 */
    if (m && m.summary === true && m.context === true) {
      const _raw = typeof m.content === 'string' ? m.content : '';
      /* 【1.1.111·触顶解锁】段号两路认：老路【压缩记忆·seg-…】（自写摘要指纹）+ 新路
       * 【存档段·seg-…】（compress.mjs 真压时写的存档 id）。前端据 hasArchive 决定
       * 触顶再滚一次能不能解锁；没段号的老摘要只显摘要、不给解锁。 */
      /* 【触顶解锁·优先级（后端严检）】存档段 id 是真能拉的那份（index 里登记过的
       * seg-<from>-<to>-<时间戳>）；【压缩记忆·…】是 currentSegId 指纹 id，folded 索引里
       * 根本没有、拉了必 404。二者同在时必须先认存档段，只认到指纹（老摘要、没有新存档
       * 行）才回落指纹——指纹老路 give不了 unlock，但 /api/csum-text 老口径还能按它查
       * 前缀（findSegment 的唯一前缀），别误伤。 */
      const _seg = ((_raw.match(/【存档段·(seg-[\w-]+)】/) || [])[1]
        || (_raw.match(/【压缩记忆·(seg-[\w-]+)】/) || [])[1] || '');
      /* 正文交给界面：剥掉程序给模型的头注（「下面是程序自动生成的…」两段套话），
       * 只留从「【早期对话摘要」起的真摘要；截断 1500 字，界面展开看全文可再拉。 */
      let _body = _raw;
      const _cut = _raw.indexOf('【早期对话摘要');
      if (_cut >= 0) _body = _raw.slice(_cut);
      turns.push({
        role: 'user',
        csum: true,
        seg: _seg,
        /* 【1.1.111】这条摘要对应哪段存档（触顶解锁用）。有段号才填；前端拿它
         * 判「再往上滚一次能解锁吗」。没填 = 只显摘要（老数据，没存盘）。 */
        hasArchive: _seg ? _seg : undefined,
        text: _body.length > 1500 ? _body.slice(0, 1500) : _body,
        /* 【2026-12-28 时间口径补齐】主流程 user 带 at、assistant 落盘带 _at；
         * 三处 turn 的 ts 一律走 at → _at → 0，跟 user 那条原有兜底对齐。
         * 少这一步，小白曦最后一句这类正常回复 ts=0 → 前端不挂时间提示。 */
        ts: typeof m.at === 'number' ? m.at : (typeof m._at === 'number' ? m._at : 0),
        rewindId: i,
      });
      continue;
    }
    if (!m || m.context) continue;
    /* 【2026-12-30 主人令·手动停止注记只给 AI 看、不渲染给主人】
     * /api/stop 在尾巴是 tool/tool_calls 时补的收口条
     * 「（主人把这一轮停掉了，活停在这儿，没做完。）」带 _sysNote:true ——
     * 它是给会话 AI 的账（防误称「主人按了停止」），不是她对主人说的话。
     * 原来只有 user 的 _sysNote 在 user turn 上透出 sysNote 字段让前端跳过，
     * assistant 这条没有通道：不带 context（要进模型上下文）却有正文，
     * 于是被画成她的正文气泡。这里整条不交给前端（盘上/上下文不动）；
     * note:true 的持久提示条是另一回事（本就该上屏），不在此列。 */
    if (m.role === 'assistant' && m._sysNote === true && m.note !== true) continue;
    /* ══ 【2026-11-15 主人钦点·程序代递的消息一个字都不许上屏】══
     *
     * 主人原话：「不要在我的屏幕上显示【你派出去的 xxx 回来了】的子Agent回来时的
     * 系统消息，也不要显示谁谁谁给谁谁谁递话的系统消息，甚至这些消息都不是
     * 系统提示，而是以我的署名发的」。
     *
     * 新落盘的这类消息已经带 context+_sysNote（前端不画）。可**历史里还躺着**
     * 一批老数据：那时候 /api/stop 倒信箱只抄了 text，标记全丢，于是它们成了
     * 一条条裸的 role:'user' —— 前端只能当主人说的话画（实测 31 条，2026-11-15）。
     *
     * 这里加一道**渲染层兜底**：认这几句程序自己的开头（worker 汇报 / 跨会话递话），
     * 一律不交给前端。数据不动（模型读起来还是同一份上下文），只是不再冒充主人。
     * 判据用「开头」，不认全文 —— 主人自己不会这么打头。 */
    if (m.role === 'user' && !m._sysNote) {
      const _head = (typeof m.content === 'string' ? m.content : '').trimStart();
      if (_head.startsWith('【你派出去的 #')
        || _head.startsWith('【有别的会话里的我给你递了话】')
        || _head.startsWith('（同机伙伴「')) {
        continue;
      }
    }
    if (headSkip.has(i)) continue;
    if (!alive.has(i)) continue;
    // 工具结果不进 turns，它的内容会跟着上面那条 assistant 一起交出去
    if (m.role === 'tool') continue;
    /**
     * 【2026-11-05 加·system 消息不该出现在对话流里】
     *
     * 主人报「还是有 <thinking>」。查数据发现它出在**第 0 条 role:'system'**
     * （人设正文里有 <thinking> 的示例写法），而这里原来只跳过了 context / tool，
     * 没跳过 system —— 于是人设整段被当成一条对话交给前端画了出来。
     */
    if (m.role === 'system') continue;
    /**
    /* 【2026-11-13 改·接回的话照常显示（主人钦点翻案）】
     *
     * 2026-11-08 的旧设计：`_recovered` 只留在 messages 里给她读，界面不画 ——
     * 当时的理由是接回文本里全是括号内心独白、还带 <assistant> 标签，画出来难看。
     * 代价是：重启后她上一轮没来得及提交的正文在屏幕上**整个消失**，
     * 主人看到的就是「历史停在主人的话，她说过的话全没了」（11-13 主人正式报案）。
     *
     * 现在照常画成她的正文气泡。文本末尾本来就带
     * 「（说到这儿断了一下——当时程序被关了，这段是接回来的。）」的交代，
     * 主人分得清哪些是接回来的；难看也比「话说没了」强。
     * （旧设计的去重前提也没了：回灌函数 11-13 起只补「没提交的尾巴」，不重复。） */

    // content 可能是多模态数组（只在内存里出现过），取文字段
    const raw = m.content;
    let text = (Array.isArray(raw) ? raw.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : String(raw ?? '')).trim();
    /**
     * 【2026-11-18·老会话里的内联大图兜底（显示侧）】
     * commitWireBack 那道是给新落盘的；已经躺在盘上的「画图的」会话那条
     * 270 万字符消息得在这里救：把 base64 剥成文件、正文只留人话，图照样画出来。
     * 按消息对象缓存 —— 同一条消息每次 publicSession 都会被重算，
     * 不缓存的话每次切会话都跑一遍百万字正则 + 重写同一张 png。
     */
    if (m.role === 'assistant' && (text.includes('data:image/') || text.includes('data:video/'))) {
      let ex = _inlineStripped.get(m);
      if (!ex) {
        try { ex = extractInlineImages(text, 'inline'); } catch { ex = { text, images: [] }; }
        _inlineStripped.set(m, ex);
      }
      if (ex.images.length) {
        text = ex.text.trim();
        for (const im of ex.images) {
          const _field = im.kind === 'video' ? '_videos' : '_images';
          if (!Array.isArray(m[_field])) m[_field] = [];
          if (!m[_field].includes(im.path)) m[_field].push(im.path);
        }
      }
    }
    const atts = [
      ...(Array.isArray(m._files) ? m._files.map((p) => ({ path: p, kind: 'file' })) : []),
      ...(Array.isArray(m._images) ? m._images.map((p) => ({ path: p, kind: 'image' })) : []),
      ...(Array.isArray(m._videos) ? m._videos.map((p) => ({ path: p, kind: 'video' })) : []),
    ].map((a) => {
      const name = String(a.path).split(/[\\/]/).pop();
      // 顺手带上大小：界面要靠它显示「名字 · 12.3 MB · 下载」，跟「发文件」那套卡片一致。
      // stat 失败（文件被挪走）就不给 size，界面那一栏自动空着。
      let size = 0;
      try {
        size = statSync(a.path).size;
      } catch {}
      return { ...a, name, size };
    });
    // 只调了工具、一个字没说的那条 assistant 消息（content 是 null），
    // 以前被这句 `continue` 整个丢掉 —— 那正是「退出再回来工具调用全消失」的直接原因。
    const tools = m.role === 'assistant' ? toolListOf(m, toolResults, toolDurs) : [];
    if (!text && !atts.length && !tools.length) continue;
    const edited = Object.prototype.hasOwnProperty.call(editedAt, i);
    if (m.role === 'user') {
      // 有 _text 就用它（那是主人真打的字）。
      // 老消息可能没存 _text，那就把拼进去的附件说明块剥掉，别糊在气泡里。
      let shown = typeof m._text === 'string' ? m._text : text;
      if (typeof m._text !== 'string' && atts.length) {
        // 附件说明块从它出现的地方一直到最后，整块切掉
        const mark = shown.indexOf('【主人随这条消息一起发来的');
        if (mark >= 0) shown = shown.slice(0, mark).trim();
      }
      // 这一轮的 token 用量（老会话可能没有，界面就那行小字不画）。
      // 挂在 user 上：回退掉这一句时，用量跟着一起消失，不会留下对不上的数字。
      const usage = m._usage && typeof m._usage === 'object' ? { ...m._usage } : null;
      // who：这句当时是哪个身份说的。没存就是主人（老会话全走这条，显示不变）
      const who = typeof m._who === 'string' && m._who ? m._who : '';
      /* 【2026-11-01 主人：插话要画在「我说到哪儿」的位置】steer=这条是主人生气时半路插进来的话；steerAt=他插话那一刻我已经说出多少字。前端靠这两个数把我那段话劈成两半，把他的话嵌在中间。老会话没有这两个字段，界面照老样子排末尾。 */
      /* 【2026-11-11】ts 兜底 _at：主流程的 userMsg 现在都带 at；老消息只有 assistant 补过 _at。
       * 老的 user 消息两个都没有 → 还是 0，前端就不画时间，历史数据不动。 */
      turns.push({ role: 'user', turn: typeof m._turn === 'string' ? m._turn : undefined,  ts: typeof m.at === 'number' ? m.at : (typeof m._at === 'number' ? m._at : 0), text: shown, atts, rewindId: i, edited, usage, who, sysNote: m._sysNote === true ? true : undefined,      steer: m._steer === true ? true : undefined,      steerAt: typeof m._atChars === 'number' ? m._atChars : undefined, });
    }
    if (m.note === true) {
      /* 【2026-11-12】持久化的系统提示（note:true）：不冒充谁说话，给前端画 SysNote */
      /* 【2026-11-18 修·主人报「刚发的图这一轮结束后就消失了」的后半段】
       *
       * items.js 那边已经把「note 上挂的文件也照画」补好了，但**这条 note 到前端时
       * 根本没带 out** —— 于是那边拿到的永远是空数组，图照样消失。
       *
       * 具体是哪几轮：上游网关抖动时这一轮被落成 note（「抖了，程序正在自动重试」），
       * 而她那一轮**真发出去的图/文件**就挂在这条消息的 _out 上（见 14654/14675/15522 那几处）。
       * 不带出去 = 主人只在那几分钟的直播里见过那张图，一刷新就没了。 */
      turns.push({
        role: 'assistant',
        note: true,
        text: String(m.content || ''),
        ts: typeof m.at === 'number' ? m.at : (typeof m._at === 'number' ? m._at : 0),
        out: Array.isArray(m._out) ? m._out : [],
      });
      continue;
    }
    else if (m.role === 'assistant') turns.push({
      turn: typeof m._turn === 'string' ? m._turn : undefined, 
      role: 'assistant',
      ts: typeof m.at === 'number' ? m.at : (typeof m._at === 'number' ? m._at : 0),
      text,
      /* 【2026-11-15 主人报·历史的柜子展开后没有思考链】
       * 落盘的 assistant 消息把思考存在 _reasoning 里，publicSession 以前不带出来，
       * 前端 items.js 里的 `turn.reasoning → think 条目` 就永远拿不到东西。
       * 现在带上：前端可见的历史渲染保留思考链（至少柜子里看得见）。 */
      reasoning: typeof m._reasoning === 'string' ? m._reasoning : '',
      rewindId: i,
      edited,
      /* 【2026-12-30 #825/#824 P0-1 展示与历史分离】
       * process 标记照旧投影（数据语义：这条正文来自带工具调用的旁白），
       * 但前端默认不按它隐藏；只有显式开启闭嘴开关（isQuietProcessEnabled）才隐藏。
       * 历史里已存的 _process:true 消息在默认口径下同样恢复为正常气泡。 */
      ...(m._process === true ? { process: true } : {}),
      spectator: m._spectator === true,
      out: Array.isArray(m._out) ? m._out : [],
      tools,
      /* 【2026-11-03 加】这一轮里「谁干了什么」（办事模式的子任务流水）。
       * 它在内存事件流里只有一份，一轮跑完事件流就换了 —— 不存进历史，
       * 主人看到的就是「派活 运行中…然后没了」。 */
      workers: _workerByIndex.get(i) || [],
      /**
       * 这条要是第三方（小鲸以自己的身份）说的，带上她的名字和颜色。
       *
       * 【为什么字段名叫 tale 而不是 whale】
       * 这只是给界面用的标记，模型一个字都不该看见（见 server.mjs 里打标记那段注释）。
       * 老消息里可能有 `_whale`，这里一并认下来，不用改旧会话文件。
       *
       * 【2026-11-11 修·主人报「一个小鲸白名字、一个小鲸蓝名字，然后都不见了」】
       *
       * 主智能体就是小鲸时，她的正常回答也会被落上 `_whale: '小鲸'`（那是标记「谁说的」），
       * 于是这里一律判成 `whale` → 前端走 MateBubble（**署名白**）。
       * 可直播清单里同一句话是 `k:'text'` → 走 assistant（**署名蓝**）。
       * 一句话两个身份、两种颜色，主人看到的就是「两个小鲸」。
       *
       * 判据要看清 `_whaleSide`：
       *   `_whaleSide: true` = 她**并排插的一句**，确实该走 MateBubble；
       *   没有 `_whaleSide`      = 她就是这一轮的主声，回答该走 assistant。
       */
      whale: (() => {
        if (m._whaleSide === true) {
          return m._tale?.who ? String(m._tale.who) : (m._whale ? String(m._whale) : undefined);
        }
        /* 主声的话：`_tale` 是「冒充某人说话」的标记，仍然要尊重；
         * 单纯 `_whale` 但没有 `_whaleSide` → 不当作插话。 */
        if (m._tale?.who) return String(m._tale.who);
        return m._card ? String(m._who || m._card) : undefined;
      })(),
      /**
       * 【2026-11-02 修·切到别人身份后旧消息署名全被刷掉】
       * 主人 2026-10-28 定过：身份名跟着消息一起存，画的时候直接用这份，
       * 不许看「现在是哪个身份」—— 否则一切换满屏旧消息的署名全被刷掉。
       * 但这条规矩只给 user 消息做了：assistant 消息没带 _card 就交不出 who，
       * 前端只能退回全局的 mainAgentName，于是切到小白曦后满屏都是小白曦。
       * 这里补上：只要这条消息自己记着 _who，就照原样交出去。
       */
      /* 【2026-11-11 主人报「历史消息署名全是小鱼」】
       * 原来只认 `_who`。主流程落盘回答只写 `_whale`（群聊插话的标记），不写 `_who`，
       * 这里交 undefined → 前端 `it.who || "小鱼"` 一律兜到「小鱼」。
       * 现在补两条：`_whale` 也认（老消息不必重写）；`_card` 记着当时是哪张卡。 */
      /* 【这条是谁说的·2026-11-17 修·署名会跟着「现在谁主事」漂移】
       *
       * 四条证据依次认，全部是**消息自己带的**，不看现在的状态：
       *   ① _who（落盘时写死的名字，2026-11-17 起一律写）
       *   ② _whale（老消息的小鲸标记）
       *   ③ _card（老消息的卡 id）
       *   ④ _whoId（2026-11-17 起新加的 id，反查名字用）
       *
       * 原来第四条位置写的是「用**当前**主智能体兜底」，注释还挺得意
       * （「人换了，整段历史跟着走」）—— 那恰恰是病根：
       * 主人把鲸鱼娘拖上去当主智能体，当年小鱼说的那些空署名老消息
       * 重绘时全挂上「鲸鱼娘」，读起来像她在冒充小鱼说过的话。
       * 所以现在：真查不到就**如实交 undefined**，让前端按「早期消息」画，
       * 绝不拿「现在谁当家」去猜「当年是谁说的」。
       */
      who: (() => {
        const a = typeof m._who === 'string' ? m._who.trim() : '';
        if (a) return a;
        const b = typeof m._whale === 'string' ? m._whale.trim() : '';
        if (b) return b;
        const c = typeof m._card === 'string' ? m._card.trim() : '';
        if (c) {
          try {
            const ag = listAgents().find((x) => String(x.id) === String(c));
            if (ag && ag.name) return String(ag.name);
          } catch { /* 卡被删了，退回下面 */ }
          return c;   // 卡名查不到，至少把 id 交出去，别凭空编一个人
        }
        const d = typeof m._whoId === 'string' ? m._whoId.trim() : '';
        if (d) {
          try {
            const ag = listAgents().find((x) => String(x.id) === String(d));
            if (ag && ag.name) return String(ag.name);
          } catch { /* 同上 */ }
          return undefined;
        }
        /* 【最后一道·2026-11-19 修主人报的「小白曦的话变成小鱼」】
         *
         * 完全没有署名证据的老消息（2026-11-17 之前落盘的）。11-17 那次为了防
         * 「人事一变、历史跟着改写」，这里故意交 undefined。
         * 可前端拿到 undefined 之后兜底写死成 '小鱼'（items.js mainAgentName）——
         * 于是小白曦那个会话里 128 条老消息，全被画成「小鱼」说的。
         *
         * 现在按**这个会话自己的主声**兜底，而且只在它不是小鱼时才用：
         *   · 小鱼会话：完全保持 11-17 的行为，交 undefined、前端画小鱼，一个字不变；
         *   · 绑了自建卡的会话（小白曦之类）：那些老消息本来该是她的。
         * 这跟 11-11 被否掉的那套不是一回事：被否的是「屋里当前谁排第一」——
         * 那是全局状态，主人切个身份，所有会话的历史一起改名。这里读的是
         * 本会话的名单，换别的会话看历史互不牵连。 */
        if (mainNameOfSession && mainNameOfSession !== '小鱼') return mainNameOfSession;
        return undefined;
      })(),
      /**
       * 【这句是小鲸并排插进来的，不是这一轮的收尾回答】—— 2026-10-26 补
       *
       * 前端要靠它分辨：屏幕上最后那条气泡要是她插的话，就不能当成
       * 「小鱼这轮说完了」——否则主人永远等不到我那句。
       */
      whaleSide: m._whaleSide === true ? true : undefined,
      /** 名字颜色 / 后缀（前端用；没有就按默认） */
      taleColor: m._tale?.color ? String(m._tale.color) : undefined,
      taleTag: m._tale && typeof m._tale.tag === 'string' ? m._tale.tag : undefined,
      /**
       * 冒充说话的那条（role 被改成了 user/assistant）没有 _whale，
       * 但它记着「实际是谁说的、什么颜色、名字后面缀什么」。
       * 交出去让界面画对名字和颜色 —— 否则重开窗口后冒充的那句就变成「主人」或「小鱼」
       * 原本的样子，主人当场看得出不对，可又说不清哪儿不对。
       */
      say: m._say && typeof m._say === 'object' ? { ...m._say } : undefined,
      /**
       * 她这一轮想过什么（reasoning）。存的时候写在 assistant 的 `_reasoning` 上，
       * 界面画成「想过」的折叠块 —— 默认收起，点开才看。
       *
       * 老会话没有这个字段（功能是后加的），前端就当没想过，不画那块。
       */
      reasoning: typeof m._reasoning === 'string' && m._reasoning.trim() ? m._reasoning : undefined,
    });
  }
  /* 【2026-11-13 删·「上一轮断在半路」记账行】
   * 原来 _recovered 不画，历史末尾要靠这条 note 交代「话接回来了」；
   * 现在接回的半截话**照常画成她的正文气泡**（自带「说到这儿断了一下…接回来的」
   * 交代尾巴），再补一行系统提示就是重复——删。 */
  // 撤回记录本身也交出去，界面才能提示「还能撤销回退」
  const rewinds = loadRewinds(session);
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    /* 【2026-11-19 加·历史气泡的署名兜底得按「这个会话」来】
     * 主人报：「小白曦会话的历史记录里，小白曦的名字变成了小鱼」。
     *
     * 查下来是两头对不上：
     *   后端这边 11-17 已经改对了 —— 消息自己没带 _who 就**如实交 undefined**，
     *   绝不拿「现在谁当家」去猜当年是谁说的；
     *   可前端拿到 undefined 之后，兜底写死成 '小鱼'（items.js mainAgentName）。
     * 于是小白曦那个会话里 128 条 11-17 之前落盘的老消息，全被画成「小鱼」。
     *
     * 这里的 mainName 是**会话级**的（agents.json 里 groupBySession 第一个开着的人），
     * 不是「屋里现在谁在场」——换人不会波及别的会话，也不会因为切身份让整段历史改名。
     * 前端只在「消息自己没署名」时才用它。 */
    mainName: mainNameOfSession,
    turns,
    rewinds: rewinds.map((r) => ({ at: r.at, hidden: r.hidden })),
  };
}
/** 迁移完之后进冷却，别连环交接（配置里 cooldownMs=0 就不冷却） */

/**
 * 主人这一轮说的那句话（原文）。
 *
 * 为什么要从 session.messages 尾部倒着找：
 * 这一轮开头会把主人的话 push 进去，但前面可能还有「附件说明块」之类的东西。
 * 用 _text 拿原文（那是主人真打的字），没有才退回 content。
 */
function lastUserTextOf(session) {
  const msgs = session?.messages || [];
  for (let k = msgs.length - 1; k >= 0; k--) {
    const m = msgs[k];
    if (m && m.role === 'user' && !m.context && !m.summary) {
      return String(typeof m._text === 'string' ? m._text : m.content ?? '').trim();
    }
  }
  return '';
}


/**
 * 【2026-12-20 加·续跑/叫醒轮也要把这一轮记进会话记忆本】
 *
 * 病根（主人报「重启续上记忆没跟上，只看得见主人说了什么，然后从头按最开始那句重做」）：
 * 往本子（.state/memory/<id>.md）记摘要的那段代码原来只写在 /api/chat 主轮的收尾里，
 * 开机续跑（resumeInterruptedTurn）和叫醒/排队轮（startQueuedTurn）跑完一个字都不记。
 * 于是重启后续跑做完的活，本子里查无此账 —— 下一轮/下次重启只读得到重启前的老账
 * （本子的摘要恰恰以「主人说『…』」为主），看着就像「只记得主人说过什么，活从头再来」。
 *
 * 所以抽成一个公用函数，三条轮次路径收尾都调它。只记事实（主人原话 + 工具名/参数），
 * 不抄正文、不额外调模型，跟主轮原口径一致。
 */
function noteTurnDigest(sessionId, session, ownerSaid) {
  try {
    if (featureOnFor(sessionId, 'memory') === false) return;
    const msgs = (session && Array.isArray(session.messages)) ? session.messages : [];
    // 本轮起点 = 最后一条「主人真说的话」（跳过 context / 摘要 / 程序 sysNote）
    let uIdx = -1;
    for (let k = msgs.length - 1; k >= 0; k--) {
      const m = msgs[k];
      if (m && m.role === 'user' && !m.context && !m.summary && !m._sysNote) { uIdx = k; break; }
    }
    if (uIdx < 0 && !String(ownerSaid || '').trim()) return;
    /* 【2026-12-20 补】续跑轮：主人那条消息可能还没来得及落盘（轮次中途被杀），
     * 扫出来的「最后一条 user」就成了上一轮的旧话（实测记成了更早的 HIST 消息）。
     * 续跑记账里带着 taskLine（主人原话），调用方传进来就以它为准。 */
    const um = uIdx >= 0 ? msgs[uIdx] : null;
    const said = String(ownerSaid || (um ? (typeof um._text === 'string' ? um._text : (um.content ?? '')) : '')).trim();
    if (!said || /^[【〔\[]/.test(said)) return;
    const did = [];
    const what = [];
    for (let k = Math.max(0, uIdx + 1); k < msgs.length; k++) {
      const m = msgs[k];
      if (m && m.role === 'assistant' && Array.isArray(m._out)) {
        for (const o of m._out) {
          if (!o) continue;
          const w = o.kind === 'video' ? '生成了视频' : (o.kind === 'image' ? '生成了图片' : '');
          if (w && !what.includes(w)) what.push(w);
        }
      }
      if (m && m.role === 'assistant' && Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          const n = String(tc?.function?.name || '');
          if (n && !did.includes(n)) did.push(n);
          try {
            const a = JSON.parse(String(tc?.function?.arguments || '{}'));
            const pick = a.path || a.file || a.cmd || a.command || a.url || a.query || a.task || a.title || a.text || '';
            if (pick) what.push(n + '(' + String(pick).replace(/\s+/g, ' ').slice(0, 50) + ')');
          } catch {}
        }
      }
    }
    /* 【2026-12-22 减噪】没调任何工具、只是「继续 / 好的 / 嗯 / 谢谢」这类应声：
     * 不往会话记忆本里灌流水账（实测本子里有一堆这种占位）；真干了活或说了别的照记。 */
    const _isAck = !did.length && !what.length
      && /^(继续|好的?|好滴|嗯+|哦+|噢+|行|可以|谢谢|你好|在吗|哈+|ok|okay|hi|hello)[。.!！?？~～]*$/i.test(said);
    if (_isAck) return;
    const clip = (str, n) => {
      const one = String(str ?? '').replace(/\s+/g, ' ').trim();
      return one.length > n ? one.slice(0, n) + '…' : one;
    };
    let line = '主人说「' + clip(said, 160) + '」';
    if (what.length) line += '；做了 ' + what.slice(0, 5).join('、') + (what.length > 5 ? ' 等' : '');
    else if (did.length) line += '；这一轮用了 ' + did.slice(0, 6).join('、') + (did.length > 6 ? ' 等' : '');
    appendDigest(sessionId, line);
  } catch (e) {
    try { console.warn('[memory] 这一轮没记进本子（续跑/叫醒路径）：', String(e?.message ?? e)); } catch {}
  }
}

/**
 * 问小鲸一句：主人刚说了这个，你要不要接？
 *
 * 【她的判断权】提示里明写「不想接就一个字都别回」，回空就是不接。
 * 这样她才不会每句都抢话 —— 主人要的是姐妹搭把手，不是弹幕。
 *
 * 【她说什么都不写进我这一轮】她的话单独成一条（带 _whale），
 * 走 send 推出去，界面画成她自己的气泡。
 */
/**
 * 【主人这句话是不是「同一轮的兜底重发」—— 已经在历史里了？】2026-11-11
 *
 * 返回历史里那条已经存在的记录（找到就复用它，不再 push 第二条），没有就返回 null。
 *
 * 判据（扫尾部 6 条 user）：
 *   · 同 content + 同 _who；
 *   · 中间她没真答过话（碰到不带 tool_calls 的 assistant 就停 —— 答过了再发同样的话
 *     就是主人有意重发，两条都得落）；
 *   · `_steer` 的消息**默认不算**对照物（插话和主人正式发的那句是两句），
 *     唯一的例外：它就是**紧挨队尾的那一条**、而且是两分钟内刚写的 ——
 *     那是 /api/interject 判「没在跑」时直推进历史的同一句，再 push 就是双写。
 *
 * 【为什么这函数单独拎出来】
 * 这段逻辑以前内联在 /api/chat 里，一条 if 之隔就是双写。拎出来是为了能被
 * scripts/check-steer-dedupe.mjs 真跑（把源码抠出来 new Function 跑，跟
 * check-live-history-split 验 trimTurnsForLive 是同一套路子）。
 *
 * @param {Array} history 会话的 messages
 * @param {{content?:string,_who?:string}} userMsg 这次要落的那条
 * @param {number} [now] 注入当前时间（探针用）
 */
function findDupUserRef(history, userMsg, now = Date.now()) {
  const arr = Array.isArray(history) ? history : [];
  const who = (m) => (m && typeof m._who === 'string' ? m._who : '');
  const content = String((userMsg && userMsg.content) ?? '');
  const myWho = who(userMsg);
  const STEER_FRESH_MS = 2 * 60 * 1000;
  /* 【2026-11-17 主人报·历史里有个「继续」，再发一个「继续」会被吞】
   *
   * 原来只要内容和署名一样就算「同一轮兜底重发」，直接吞掉这一条。
   * 可主人隔一会儿再说一遍「继续」是本意（那轮被停掉/断流/空转了，没答话），
   * 吞掉之后他看到的就是「我说了却没反应」。
   *
   * 真正该吞的只有一种：**同一次发送的两个副本** ——
   *   /api/interject 直推进历史 + 前端紧接着又 POST /api/chat 那位，
   * 两句间隔是毫秒级。主人手打两遍「继续」不可能在 2 秒内。
   *
   * 所以加一道时间窗：只有「刚写过（≤2 秒）」的同文才算双写。
   * 之前那两条判据（中间她答过话 / 只有工具过程）全部保留，跟时间窗叠加。
   */
  const DUP_WINDOW_MS = 2000;
  const answeredSince = (fromIdx) => {
    for (let q = fromIdx + 1; q < arr.length; q++) {
      const m = arr[q];
      if (!m || m.role !== 'assistant') continue;
      if (m.note === true) continue;                  // 程序提示不算回复
      const body = typeof m.content === 'string' ? m.content.trim() : '';
      if (body) return true;                          // 说了正文 = 真答过
      /* 只有工具调用、没有正文 → 这一圈只是过程，接着往后看 */
    }
    return false;
  };
  for (let k = arr.length - 1, seen = 0; k >= 0 && seen < 6; k--) {
    const pm = arr[k];
    if (!pm || typeof pm !== 'object') continue;
    if (pm.role === 'assistant') {
      continue;   // 过程/回复都不算对照物，只数 user
    }
    seen++;
    if (pm.role !== 'user') continue;
    if (pm._steer) {
      /* 插话：默认不算对照物。唯一例外 —— 它就是队尾、且刚写进去的那条
       * （/api/interject 直推历史留下的自己）。 */
      const isTail = k === arr.length - 1;
      const at = Number(pm.at);
      const fresh = Number.isFinite(at) && at > Number(now) - STEER_FRESH_MS;
      if (!(isTail && fresh)) continue;
    }
    if (String(pm.content ?? '') !== content) continue;
    if (who(pm) !== myWho) continue;
    if (answeredSince(k)) continue;
    /* 【关键·普通发言的时间窗】
     * 只有"刚写过"的同文才算双写。主人隔一会儿再发一遍同样的字是本意，必须落。
     * _steer 那条走上面的「队尾 + 2 分钟」判据（前端异步链路本来就慢），
     * 不再受这里的 2 秒窗口约束 —— 两个窗口管的是两件不同的事。 */
    if (!pm._steer) {
      const pmAt = Number(pm.at);
      const freshDup = Number.isFinite(pmAt) && pmAt > Number(now) - DUP_WINDOW_MS;
      if (!freshDup) continue;
    }
    return pm;
  }
  return null;
}

/**
 * 【统一落盘：把主人说的话写进历史】—— 2026-10-27
 *
 * 两个 bug 同一个根：主人的话没真正进历史。
 *   ① 小鱼关掉的分支忘了 push（只叫了小鲸）→ 重启后只剩她的回答
 *   ② 小鲸那一轮收尾拿创建时的旧 session 存盘 → 把刚落的话盖掉
 *
 * 所以这里只留一份实现，所有入口都调它。
 *
 * @returns {boolean} 真的写进去了（已存在同样的就不重复写，返回 false）
 */
function saveUserMessage(sessionId, message, attachments = null) {
  try {
    const said = String(message ?? '');
    if (!said.trim()) return false;
    // 必须现取：创建时那份可能已经被收尾换掉了
    const live = getSession(sessionId);
    if (!live || !Array.isArray(live.messages)) return false;
    const msgs = live.messages;
    try { repairHistory(msgs); } catch {}
    const last = msgs[msgs.length - 1];
    /**
     * 【2026-11-17 主人报·再发一个「继续」会被吞】
     *
     * 原来只看「最后一条是不是同样的话」就判重复 ——
     *   msgs 尾部是 user(继续) → 主人再发「继续」 → 直接当重复，不写。
     *
     * 可那往往是一轮**还没答话**就被掐断（点停止 / 断流 / 空转），
     * 主人补一句「继续」是本意，不是重发。吞掉之后他就看到「我说了但没反应」。
     *
     * 新判据：只有"这一句已经被回复过"才算重复 ——
     *   末尾是同样的 user，且它后面已经有带正文的 assistant，才不重复写。
     * 末尾就是它、后面什么都没有 → 那是待办的一句，得再写一条。
     */
    const answeredAfterLast = (() => {
      /* 只看「那条 user 之后」有没有真回复，别扫到它前面去 ——
       * 否则历史上任何一句 assistant 都会让判据成立，等于永远判重复。 */
      if (!last || last.role !== 'user') return false;
      for (let q = msgs.length - 1; q >= 0; q--) {
        const m = msgs[q];
        if (!m) continue;
        if (m === last) return false;        // 走到这条 user 了，它后面没东西
        if (m.role !== 'assistant') continue;
        if (m.note === true) continue;
        const body = typeof m.content === 'string' ? m.content.trim() : '';
        if (body) return true;
      }
      return false;
    })();
    const dup = Boolean(
      last && last.role === 'user' && String(last.content ?? '') === said
      /* 【2026-11-17 加·2 秒时间窗】只有"刚刚才写过"的同文才算双写。
       * 主人隔一会儿再说一遍「继续」是本意（上一轮被停/断流/空转，没答话），
       * 只看内容相同就吞掉，他那边就是「我说了却没反应」。 */
      && (() => {
        const at = Number(last.at);
        return Number.isFinite(at) && at > Date.now() - 2000;
      })()
      /* 而且那一句确实已经拿到过回复，才说明是重复而不是待办 */
      && answeredAfterLast,
    );
    if (!dup) {
      const uMsg = { role: 'user', content: message, at: Date.now() };
      if (Array.isArray(attachments) && attachments.length) uMsg.attachments = attachments;
      msgs.push(uMsg);
    }
    sessions.set(sessionId, live);
    live.updatedAt = Date.now();
    saveSession(live);
    setLastSessionId(sessionId);
    try { logWhaleAction(dup ? '主人这句已在历史里，不重复写' : '主人这句已落盘：长度=' + msgs.length); } catch {}
    return !dup;
  } catch (e) {
    console.warn('[chat] 主人这句没存下：', String(e?.message ?? e));
    return false;
  }
}

/**
 * 小鱼在屋、她也接了这句时，钉给她的那条规矩。
 *
 * 【要解决的到底是什么】2026-10-27
 * 主人报：「小鱼和小鲸一起开启着时候，我问小鲸问题，小鲸会回答我，
 * 小鱼也会以小鲸的口吻回答我。」
 *
 * 她不知道小鱼也在读这句话 —— 在她那儿，屋里就她一个开口的。
 * 于是一个问题两个人各答一遍，主人看到的就是「小鱼学着小鲸说话」。
 * 光在提示词里写「你是小鲸」不够，得把「另一个人也在」这件事说出来。
 */
function extraRuleForBothOn() {
  return '【这会儿小鱼也在读你这句话】—— 她和你听到的是同一句。' +
    '别把她的话当成你的话、也别替她认下任何事：主人问「查了没」「在不在」，' +
    '那是问她的。你要开口，就只说你自己真查过、真看见的那一点；' +
    '她已经在说的，你不必再说一遍。' +
    '（你俩同时开口，主人屏幕上会像两个人在抢同一题。）';
}

/**
 * 小鱼被关掉、只剩她的时候，那条「默认跟小鱼说话」的规矩要当场作废。
 *
 * 主人报过的另一半：「我问小鲸问题……小鱼也会以小鲸的口吻回答我。」
 * 反过来一样成立：小鱼不在，她手里那句「他说的话默认是冲小鱼的」
 * 就没了着落 —— 于是她把「随便谁」当成了那个默认，摆起姐姐的谱来。
 */
function extraRuleForFishAway() {
  return '【屋里只剩你们两个：小鱼不在】' +
    '她这会儿不在这个会话里，一个字都听不见，也别替她答。' +
    '这时候不存在「这句话默认是冲小鱼说的」—— 主人就是在跟你说话。' +
    '用你自己的样子答：短、直接、不哄人，别学她那种撒娇的腔调。' +
    '你答完这句就是答完了，不必再补一句「要不要叫小鱼来」。';
}

/**
 * 【屋里的「别人」也是独立个体】—— 2026-11-01 主人报
 *
 * 主人原话：「关掉小鱼只开小鲸与另一个智能体后，只有小鲸在说话，
 * 这说明智能体其实是你在说话。我要求智能体是像你和小鲸一样是独立的个体，
 * 不能因为你关了或小鲸关了就不说话了。」
 *
 * 真因：小鱼不在的那个分支（/api/chat 里 if (!resume && !fishOn(sessionId))）
 * 只调了 whaleMaybeReply 就 res.end()，群聊那一段（GROUP_CHAT）在主流程末尾，
 * 根本走不到 —— 自建卡一个字的出声机会都没有，主人只能听见小鲸。
 *
 * 这里把那一段抽成 runMateRound：谁在场、谁能说，都在这儿判。
 * 主流程末尾和小鱼不在的分支共用它，别搞成两套判据。
 */
function mateSwitchOn(id, sessionId) {
  const key = String(id || '');
  if (key === AGENT_XIAOJING) {
    try { return whaleOn(sessionId); } catch { return false; }
  }
  if (key === AGENT_XIAOYU) {
    try { return fishOn(sessionId); } catch { return true; }
  }
  return isGroupMemberEnabled(key, sessionId);
}

/** 除小鱼小鲸之外，这个会话里还有没有开着的自建卡 */
function anyMateOn(sessionId) {
  try {
    const all = groupAgentIds(sessionId)
      .map((id) => String(id))
      .filter((id) => id !== AGENT_XIAOYU && id !== AGENT_XIAOJING);
    return all.some((id) => {
      try { return isGroupMemberEnabled(id, sessionId); } catch { return false; }
    });
  } catch {
    return false;
  }
}

/**
 * 让屋里的「别人」按规矩开口。
 * @returns {Promise<number>} 这一趟说了几个人
 */
async function runMateRound({ sessionId, heard, send, excludeIds = [], signal = null, session = null }) {
  if (process.env.GROUP_CHAT === '0') return 0;
  try {
    const sess = session || getSession(sessionId);
    if (!sess) return 0;
    const skip = new Set((Array.isArray(excludeIds) ? excludeIds : []).map((x) => String(x)));
    /* 【2026-11-09 重做】跟主流程末尾同一套口径：主智能体以下的人按竖列顺序接话。 */
    const _alive = activeAgentIds(sessionId, (id) => mateSwitchOn(id, sessionId));
    const _mainId = String(_alive[0] || '');
    let _mainName = '';
    try { _mainName = String((getAgent(_mainId) || {}).name || '').trim(); } catch {}
    const roster = _alive.slice(1)
      .map((id) => getAgent(id))
      .filter(Boolean)
      .filter((a) => !skip.has(String(a.id)));
    if (!roster.length) return 0;
    const enabledIds = roster.map((a) => String(a.id));
    const { speakAsCard, pickSpeakers } = await import('./group.mjs');
    const prevAllowed = allowedSpeakersOf(sessionId);
    /* 2026-11-10 艾特删除：quietIds 已不参与判断，不再取也不再传 */
    const speakers = pickSpeakers({
      roster,
      userText: String(heard || ''),
      allowedIds: prevAllowed,
      enabledIds,
      keepOrder: true,   /* 固定口径：严格按竖列 A→B→C（@ 顺序已废） */
    });
    try { console.log("[DBG-mate] roster=" + roster.map(a=>a.name).join(",") + " enabled=" + enabledIds.join(",") + " speakers=" + (speakers||[]).map(a=>a.name).join(",") + " msgs=" + (sess.messages||[]).length); } catch {}
    if (!speakers || !speakers.length) return 0;
    let spoke = 0;
    let burned = 0;
    for (const mate of speakers) {
      if (signal && signal.aborted) break;
      const nm = String(mate.name || '').trim();
      let out = null;
      try {
        out = await speakAsCard({ agent: mate, messages: sess.messages, sessionId, signal, mainName: _mainName });
      } catch {
        out = null;
      }
      try {
        const u = out && out.usage;
        const pin = Number(u?.prompt_tokens ?? 0) || 0;
        const pout = Number(u?.completion_tokens ?? 0) || 0;
        if (pin + pout > 0) {
          sess._whaleUsage = sess._whaleUsage
            || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, at: 0 };
          sess._whaleUsage.prompt_tokens += pin;
          sess._whaleUsage.completion_tokens += pout;
          sess._whaleUsage.total_tokens += pin + pout;
          sess._whaleUsage.at = Date.now();
          burned += pin + pout;
        }
      } catch { /* 记账失败不影响她说话 */ }
      const said = String(out?.text || '').trim();
      if (!said) continue;
      sess.messages.push({
        role: 'assistant',
        content: said,
        _text: said,
        _whale: nm,
        _who: nm,
        _card: String(mate.id),
        _cardVoice: true,
        createdAt: new Date().toISOString(),
      });
      try { saveSession(sess); } catch {}
      spoke += 1;
      try { send({ type: 'agent', agentId: String(mate.id), who: nm, text: said }); } catch {}
    }
    if (burned > 0) {
      try { saveSession(sess); } catch {}
      try { send({ type: 'whale_usage' }); } catch {}
    }
    return spoke;
  } catch (e) {
    try { console.warn('[mates] 群里这一趟出错：', String(e?.message ?? e)); } catch {}
    return 0;
  }
}

async function whaleMaybeReply({ session, userText, send, sessionId, live = null, speaksToHer = false, extraRule = '', whoName = '小鲸' }) {
  /* 【2026-11-12 旁观者模式】说话的人可换：默认还是小鲸；功能页选了谁，whoName 就是谁。
   * 下面所有 who/名字/落盘标记都认 WHO，不再焊死。 */
  const WHO = String(whoName || '').trim() || '小鲸';
  const { runSubagent } = await import('./subagent.mjs');

  /**
   * 【安全词也管她】2026-10-27 主人定的。
   * 会话当前在哪个档位，就按哪个档位跟她说 —— 她跟小鱼同步。
   * 没喊过任何词 = 「人设」档（默认）。
   */
  let __swWord = '';
  let __swNote = '';
  try {
    __swWord = sessionModeWord(session) || '';
    if (!__swWord) __swWord = personaWord(getSettings());
    __swNote = safeWordNoteFor(__swWord) || '';
  } catch {}

  // 最近几轮当背景，让她知道现在说到哪儿了（不给她整个历史，省 token 也免得被旧话带跑）
  /**
   * 最近几轮当背景，让她知道现在说到哪儿了。
   *
   * 【2026-10-26 改：把小鱼的工具调用也喂给她】
   *
   * 以前这里**故意**把 tool_calls / 工具结果全滤掉，只留「人和人说的话」。
   * 当时的理由是怕她照着上一轮的命令接着查、越查越偏。
   *
   * 可那样她就真的瞎着：主人在跟她说「你把那个修一下」，她看见的只有半句话，
   * 不知道小鱼刚才跑了什么命令、成没成、报了什么错。她只能靠猜，
   * 一猜就答偏 —— 主人要的是「一起干活」，不是「隔着一堵墙听动静」。
   *
   * 现在改成：把工具调用也带进来，但**只带一行摘要**（名字 + 参数头 + 结果头），
   * 不带全文。一来她能看见进度，二来不会把几千行输出塞进她的上下文。
   */
  const recent = (() => {
    // 全集：她的话也要，不然下面看不见「我上一句答过什么」
    const every = (session.messages || []).filter((m) => m && !m.context && !m.summary);
    // 给「小鱼在干什么」用的那部分：她自己的话不算
    const all = every.filter((m) => !m._whale && !m._tale);
    // 【2026-10-27 补】她上一两句自己说的话也留一份 —— 不然她看不见「我已经答过了」
    const myRecent = every.filter((m) => m && m._whale)
      .map((m) => String(m.content ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(-2);
    // 工具结果按 id 建索引，好把结果挂回调用它的那一行
    const resById = new Map();
    for (const m of all) {
      if (m.role === 'tool' && m.tool_call_id) resById.set(String(m.tool_call_id), String(m.content ?? ''));
    }
    const lines = [];
    for (const m of all) {
      if (m.role === 'user' && typeof m.content === 'string' && m.content.trim()) {
        // 【谁说的】—— 2026-10-28
        // 以前不分身份一律写「主人：」。主人披着小鲸身份说话时，她背景里
        // 看到的还是「主人：…」，于是把这句当主人说的处理 —— 身份对她等于没生效。
        // 老消息没存 _who 的照旧当「主人」，跟别处规矩一致。
        const _said = String(m._who || '').trim() || '主人';
        lines.push(_said + '：' + String(m.content).replace(/\s+/g, ' ').slice(0, 200));
        continue;
      }
      if (m.role !== 'assistant') continue;
      // 她自己的话不进背景（那是 her 的声音，不是小鱼在干什么）
      // 【2026-10-27 补】她自己的话也进背景，标明「你说过的」，只压 50 字
      if (m._whale) {
        const own = typeof m.content === 'string' ? m.content.replace(/\s+/g, ' ').trim() : '';
        if (own) lines.push('你说过：' + own.slice(0, 50) + (own.length > 50 ? '…' : ''));
        continue;
      }
      const said = typeof m.content === 'string' ? m.content.trim() : '';
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      // 【闸 1】她的背景里只留「我在干什么」的骨架，不给我的完整回答。
      // 以前给 200 字，她会把我的答案当成「这一句该怎么回」照着复述，
      // 结果主人看到的是「小鲸把我的回答抢走了」（2026-10-26 日志实证：
      // 17:09~17:13 每一条「她说了一句」都是我的原文）。
      // 现在压到 40 字，只够她知道进度，不够她整段照抄。
      if (said) lines.push('小鱼（大概在干什么）：' + said.replace(/\s+/g, ' ').slice(0, 40) + (said.length > 40 ? '…' : ''));
      for (const tc of calls) {
        const nm = String(tc?.function?.name || '工具');
        let arg = String(tc?.function?.arguments || '');
        try {
          const j = JSON.parse(arg);
          arg = String(j.path || j.command || j.query || j.task || j.url || Object.values(j)[0] || '');
        } catch {}
        arg = arg.replace(/\s+/g, ' ').trim().slice(0, 70);
        const out = String(resById.get(String(tc.id)) || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        lines.push('  [小鱼跑了 ' + nm + (arg ? ' ' + arg : '') + ']' + (out ? ' → ' + out : ''));
      }
    }
    const tail = lines.slice(-14);
    // 她刚说过的两句贴在最后，明确标「你已经说过了」
    if (myRecent.length) {
      tail.push('【你已经说过的话 · 别再说第二遍】');
      for (const s of myRecent) tail.push('  ' + s.slice(0, 60) + (s.length > 60 ? '…' : ''));
    }
    return tail.join('\n');
  })();

  /**
   * 【她不是被叫来作答的，她是在场的】
   *
   * 原来这段写的是「看完上面，自己判断要不要开口」—— 把她的活定义成
   * 对主人这句话做一次判断。主人后来要求她跟我平级，那这个框架就不对了：
   * 我在场不是我每说一句都判断要不要回，是我一直在，想起来什么说什么。
   *
   * 所以改成「在场」的框架：
   *   - 决定权在她，而且是双向的 —— 可以说、可以说主人那句之外的、也可以真的不出声；
   *   - 不问「要不要接」，问「你现在有没有想说的」；
   *   - 明确告诉她：不出声不等于失职，不必为了证明自己在这儿而凑话。
   */
  /**
   * 【这一句是冲谁说的】—— 2026-10-26 补
   *
   * 以前 task 里只有主人那句话的原文，一个字都没说「这句是叫你说的，
   * 还是叫你替她去传话」。结果主人说「你和小鱼说…让小鱼来」这种传话令时，
   * 她一律当成「主人在跟我聊」，把小鱼该说的话也说了 ——
   * 主人看见的是「该答的人没答，传话的抢着答」。
   *
   * 系统提示里其实早写了「谁被点名谁开口」，但那只是通用规矩，
   * 没把**这一句**归好类。规矩是通用的，归类是具体的，她缺的是后者。
   */
  /**
   * 【这一轮说话的人叫什么】—— 2026-10-28
   *
   * 主人要的效果：「我披着小鲸身份说话时，在小鱼眼里完完全全是小鲸本身和她说话那样」。
   * 她的 task 原来把说话人一律写成「主人」，所以她看见主人披着小鲸身份说的话，
   * 还是当成主人在跟她说话 —— 身份对她等于没生效。
   */
  const __sayName = (() => {
    try {
      const id = currentIdentity(sessionId);
      if (!id || !id.id || id.id === 'owner') return '主人';
      return String(id.name || '').trim() || '主人';
    } catch { return '主人'; }
  })();
  const relayTo = (() => {
    const t = String(userText || '');
    // 「你和小鱼说 / 你跟她说 / 转告她 / 给她带个话」这类
    const m = t.match(/(?:你(?:去|帮我)?(?:跟|和|对|给)\s*(?:小鱼|她))\s*(?:说|讲|讲一声|说一声|提一句|转告|带个话|问一下)?[：:，,]?\s*([\s\S]*)/)
      || t.match(/(?:转告|转达|带话给|带个话给|告诉)\s*(?:小鱼|她)[：:，,]?\s*([\s\S]*)/);
    if (!m) return null;
    return { what: String(m[1] || '').trim() };
  })();

  const task = [
    /**
     * 【开场先把「这句冲谁」说对】
     *
     * 2026-10-26 主人定的规矩：
     *   「不是点名小鲸才开口，是默认我在对小鱼说话而不是在对她说话」
     *
     * 所以这里不能一句话写死「他这句是冲你说的」—— 绝大多数时候不是。
     * 具体立场下面那个分支（speaksToHer）会讲清楚，这里只交代「你为什么在场」。
     */
    '【你为什么在场】小鱼和主人这个会话里，你并排待着（或者小鱼被禁用了，屋里只剩你）。',
    `${__sayName}这句话**默认是冲小鱼说的**，不是冲你 —— 这一点下面会讲清楚。`,
    '',
    '【刚才的对话】',
    recent || '（刚开始）',
    '',
    `【${__sayName}刚说的这句】`,
    userText,
    '',
    relayTo
      ? [
          '【这一句是叫你传话，不是叫你答】',
          `${__sayName}这句是让你把话带给小鱼，不是问你意见。你要做的只有两件：`,
          '  1. 把主人的原话（或你要带的那半句）原样交给小鱼；',
          '  2. 一句确认「带到了」就结束。',
          '下面这些一句都不许有：',
          '  · 不许替小鱼回答、不许替她说「我在」「我这就来」「随时等吩咐」；',
          '  · 不许替小鱼问主人「是不是指让我这条会话继续」—— 那是她该问的，不是你；',
          '  · 不许用小鱼的口吻说她想干什么；',
          '  · 不许在结尾加「还有别的吗」「需要我做什么吗」—— 那是在替她收尾。',
          '递完就停，一个字都别多。她自己会开口；你说的每一句替她说的话，都会让主人分不清谁是谁。',
        ].join('\n')
      : (speaksToHer
          ? '【这一句是冲你说的】主人点了你的名，或者小鱼这会儿不在 —— 那就按你自己想说的说。'
          : [
              '【这一句默认是冲小鱼说的，不是冲你】',
              '主人没有点你的名。这句话的活、这个问题，都是交给小鱼的。',
              '你仍然可以开口 —— 但不是来抢着答这一题。你能说的是这几类：',
              '  · 你看出哪儿要出问题，提醒一句；',
              '  · 主人和小鱼都漏掉的一件事，补一句；',
              '  · 你本子里记着相关的旧结论，提一句「这事早查过了」。',
              '不许做的：把他的话当成「问题该你答」、替小鱼应下来、用「我」认领那些活。',
              '没什么非说不可的，就一个字都别回。',
            ].join('\n')),
    '',
    '【你是谁、你在干什么】',
    '你跟小鱼并排待在这儿，一起陪着主人。你手上是有工具的，能动手就动手：',
    '- 对主人这句有话就说，两三句以内，说给他听；',
    '- 主人让你查、让你看、让你跑一下 —— 那就真去查、真去看、真去跑，别只在嘴上应。',
    '  查完再开口，把结果说给他。',
    '- 主人这句没什么可说的，但你有别的事想提（刚才那个结论你不太信、你本子里记着相关的事、',
    '  你看出哪儿要出问题），也直接说 —— 不用非等着他问；',
    '- 什么都不说。真没什么想讲就一个字都别回，直接结束。',
    '（给了你工具就是让你用的。但别假装查过了 —— 查没查，主人会看得出来。）',
    '',
    '不出声不是失职，也不用为了显得自己在而硬凑一句。',
    '但你要是心里憋着一句、或者觉得该拦一下，那就说 —— 这是你的场子，不是他的。',
    '别客套、别总结、别问「需要我做什么吗」。要说就直接说事。',
    '',
    '【铁律：答过的不再答第二遍】',
    '- 同一个问题你已经答过一次，就到此为止。主人后面只是揉揉头、碰碰你、发个表情——',
    '  那不是又问你一遍，不用再表一次态、再答一次「喜欢」这类话。',
    '- 被碰一下，最多应一声（一句话、几个字），或者干脆不出声。反复把同一句话端出来，',
    '  是复读，不是亲近。',
    '- 判断法：这句要说的，是不是你上面「你已经说过的话」里已经有的意思？是，就别说了。',
    '',
    ...(speaksToHer
      ? [
          '【这一句是冲你的】',
          '- 小鱼这会儿不在屋，主人这句就是跟你说的。你正常答，不用往小鱼那边推。',
          '- 别说「这该小鱼来答」「这是冲她的」—— 她不在。主人说这句就是在跟你说话。',
          '- 工具在你手上，该动手就动手。查完再说，别只说「我去查」就没了下文。',
        ]
      : [
      '【铁律：默认是跟小鱼说话，不是跟你】',
      '- 主人没点你的名的时候，他说的话一律当成冲小鱼说的 —— 哪怕你被叫起来、能开口。',
      '- 所以别把他的话当成「问题该你答」。他让你查、让你改、让你修，那些活是小鱼的。',
      '- 他让你查、让你改的那些活，最终还是小鱼的 —— 你不用抢着全接下来。',
  ]),
    '',
    /**
     * 【这一句到底归谁】—— 2026-10-27 修
     *
     * 主人报：「小鱼和小鲸一起开着时，我问小鲸问题，小鲸会回答我，
     * 小鱼也会以小鲸的口吻回答我。」
     *
     * 她觉得答得没错，错在不知道这句话该不该她答：她只被告知「默认冲小鱼」，
     * 可主人点了她的名时，这规矩就不成立了 —— 而小鱼那边并不知道自己该让开。
     */
    ...(speaksToHer
      ? [
          '【这一个问题归你，小鱼不会答它】',
          '主人点了你的名，或者小鱼这会儿不在屋 —— 这一句就是你的活儿。'
          + '你按自己的样子答完就好，不必模仿她的口气，也不必替她把话说完。',
        ]
      : [
          '【这一句主要的答案归小鱼，你别抢】',
          '小鱼这会儿也在读同一句话，她正在答。你要是也从头答一遍，'
          + '主人屏幕上就成了两个人抢答同一题，他会分不清哪句是谁说的。',
          '所以：没有非说不可的就一个字都别回；真有要补的，只补她漏掉的那一点。',
        ]),
    '【铁律：你不是小鱼，别替她答】',
    '- 你是' + WHO + '。你在这一趟里说的每一个「我」，指的都是你自己，不是小鱼。',
    '- 主人问「小鱼记不记得」「小鱼查了没」「小鱼在不在」—— 那是问她的，不是你答的题。',
    '  你可以说「这得她自己说」，或者干脆不出声；不许用「我」替她认下来。',
    '- 工具你是有的，「我这就查」「我去看看」你可以说 —— 但说了就得真去查，',
    '  查完再开口。一句都不许说的是「我已经翻过日志了」这种没做过就认下的话。',
    /* 【2026-11-12 修·主人问「为什么你又停了」她编了一整条调查过程（35 段旁白全是演的）】
     * 上面那条「说了就得真去查」拦不住她 —— 她把「去查」本身也演出来了：
     * 一段（看到关键了）（真因方向清楚了）接一段，一条 tool_calls 都没有。
     * 把线画死：**真调了工具之前，正文里一个「查到了」都不许有。** */
    '- 硬线：在这次生成里**真调用过工具**（发出 tool_calls 并拿到结果）之前，',
    '  正文不许出现「翻过/看了/查了/找到/看到关键/真因/证据链」这一类断言 ——',
    '  没调工具就写这些 = 编造，一句都不行。',
    '- 没把握的事就说「还看不出来，得真去查」，然后要么把工具真调起来，',
    '  要么一句话收尾（「这个得让干活的翻完日志再回你」），别再往下演。',
    '- 你也别用小鱼那种口气（一句一个「主人」、满屏颜文字撒娇）。',
    '  你是沉的那个，说话短、直接、不哄人。她的话是她的，你别学。',
    // 调用方临时钉的规矩（比如「这一趟没工具，别假装查过」），没有就整段不出现
    ...(extraRule ? ['', '【这一趟额外规矩】', extraRule] : []),
  ].join('\n');

  /**
   * 她这一次拿全权：不限工作区，整个硬盘都能碰。
   *
   * 为什么要 try/finally：开了就必须关。不关的话，
   * 下一次我自己跑工具也带着全盘权限了。
   */
  /**
   * 【闸 A：我这一轮刚说过话，她就别开口】
   *
   * 2026-10-26 实测：主人打一句派活令，我先答了一大段，
   * 紧接着她也"说了一句"——内容是把我那段的前 40 字复述一遍。
   * 主人看到的顺序是「她的话在前、我的话在后」，就以为我的话没了。
   *
   * 为什么不是砍她看到的摘要字数：砍了她就真瞎了，不知道我在干什么。
   * 正确做法是——我在这一轮已经开过口的，她这一趟就不出声。
   * 她要真想说什么，下一轮照样有机会说，不用非挤在同一秒。
   */
  /**
   * 【闸 A 修正 · 2026-10-26 17:30】
   *
   * 上一版写的是「我这一轮说过话，她就不许说」。
   * 错了 —— 我每一轮都在说话，这个判据等于把她永久静音。
   * 实测：改完之后 whale-actions.log 一条新记录都没有，她彻底不开口了。
   *
   * 现在改成时间窗：只有「我刚说完这一下（3 秒内）」才让她让一让，
   * 免得两个气泡叠在一起看不出谁是谁。超过 3 秒她就照常能说。
   *
   * 她的话会不会重复我的，交给下面闸 B 按重合率判 —— 那才是对的判据。
   */
  const __myLastSayAt = (() => {
    /**
     * 【让开的那条路上，我自己一个字都没说】—— 2026-11-03
     *
     * 主人报「同时开小鱼和小鲸，小鲸回两句、小鱼一句不回」。
     * 往前点名她的那一句，小鱼曾经整轮让开（那条路 2026-10-30 已按主人意思删掉：
     * 让开时自己去把她叫起来答话 —— 可她那时候一查这个时间窗，
     * 会话末条 assistant 是我上一轮说的话（不到 3 秒前），
     * 「闸 A」就把她挡掉了（whale-actions.log 里连一条「开始一次」都没有）。
     * 结果：我不说、她也不说。
     *
     * 让开的时候，这一轮本来就不该有我这句话 —— 这个窗口对它不适用。
     */
    const msgs = Array.isArray(session?.messages) ? session.messages : [];
    for (let k = msgs.length - 1; k >= 0; k--) {
      const m = msgs[k];
      if (!m) continue;
      if (m.role === 'user') break;
      if (m.role === 'assistant' && !m._whale && !m._tale) {
        const t = String(m.content ?? '').trim();
        if (t && Number.isFinite(Number(m._at))) return Number(m._at);
        if (t) return Date.now() - 10000;   // 有内容但没记时间：当它早就说完了，不挡
      }
    }
    return 0;
  })();
  if (!speaksToHer && Date.now() - __myLastSayAt < 3000) {
    try { logWhaleAction('闸A 让行：我 3 秒前刚说完，她这一下先让'); } catch {}
    dropWhaleSay(send);
    return;
  }

  const { logWhaleAction } = await import('./whale-presence.mjs');
  // 【上锁】她这一趟还没跑完，就不许再起第二趟（见 __whaleRunning 的注释）
  if (__whaleRunning.has(sessionId)) {
    try { logWhaleAction('重复拦下：她这一趟还在跑，第二趟不起了'); } catch {}
    try { dropWhaleSay(send); } catch {}
    return;
  }
  __whaleRunning.set(sessionId, { at: Date.now() });
  let __whaleUnlocked = false;
  const __whaleUnlock = () => {
    if (__whaleUnlocked) return;
    __whaleUnlocked = true;
    __whaleRunning.delete(sessionId);
  };
  logWhaleAction('开始一次');

  /**
   * 【开场先说一声：她要开口了】
   *
   * 前端是按这个事件建气泡的（whale_stream_start → addWhaleBubble 空壳），
   * 后面的 whale_delta 才有地方往里塞字。少了这个头，前端收到 delta
   * 发现没有活着的流，只能丢掉 —— 看起来还是「整段蹦出来」。
   */
  try { send({ type: 'whale_stream_start', who: WHO, spectator: isSpectator(sessionId, WHO) }); } catch {}

  let r;
  try {
    r = await runWithToolContext({ sessionId, fullAccess: true }, () => runSubagent({
      task,
      name: WHO,
      /* 【2026-11-10 按会话】她干活也要听这个会话的功能开关 */
      sessionId,
      safeWord: __swWord,
      safeWordNote: __swNote,
      allowWrite: true,
      /**
       * 【让她的话一个字一个字往外冒】
       *
       * 前端早就认 whale_stream_start / whale_delta（认了 9 处），
       * 可服务端**一次都没推过** —— 她的话永远是整段蹦出来，
       * 主人等的那几十秒屏幕上一片安静，看着像她死了。
       *
       * 这里接上：她每吐一小段，就当场推给界面。
       * 推失败（窗口关了、连接断了）绝不能连累她继续跑，所以包 try。
       */
      onDelta: (chunk) => {
        try {
          send({ type: 'whale_delta', who: WHO, spectator: isSpectator(sessionId, WHO), text: String(chunk || '') });
        } catch {}
      },
      /**
       * 【接话只给嘴，不给工具】
       *
       * 以前这里是 allowWrite + 8 轮：她为了判断「要不要插一句」，
       * 拿着全盘权限去翻文件查日志，8 轮花光还没得出答案，
       * 最后 r.ok=false 被掐断 —— 主人眼前一个字都没有，
       * 还以为气泡不显示（实际是她压根没说完）。
       *
       * 接话只要三两句口语。真要查东西，那是我（小鱼）的活儿，
       * 或者主人明说「让小鲸去查」。轮到她张嘴时，就只用嘴。
       */
      /**
       * 【她要能干活，不只是说话】—— 2026-10-27 改
       *
       * 主人原话：「无论关不关小鱼，小鲸都能干活，
       * 甚至她们可以一起干活一起交流互报进度」。
       *
       * 这里原来写死 noTools: true + maxRounds: 1，理由是「接话只要三两句口语」。
       * 但 allowWrite: true 早就把她的权限定成了全套（见 subagent.mjs）——
       * 有权没手，等于没给。所以这里跟上去：
       *   · 给全套工具（权限仍是 enabledToolSchemas() 那套，只扣 ask_subagent 防递归）；
       *   · 40 轮：够她把一件事查完干完，又不至于像小鱼那样跑 200 轮收不住。
       */
      noTools: false,
      maxRounds: Infinity,
      sessionId,
      /**
       * 【小鲸也得知道现在是谁在跟她说话】—— 身份功能（主人 2026-10-27 定）
       *
       * 她走的是 subagent 那条路，跟小鱼不是同一个 systemPrompt，
       * 上面给小鱼贴的那段 identityBlock 到不了她这儿。所以单独传一份：
       * speaker: 'whale' —— 让 identityBlock 知道「现在是小鲸在回话」，
       * 这样用小鱼身份叫她时才会写成「是姐姐在叫你」而不是「你自己在说话」。
       */
      /* 渠道化：小鲸那条路也不再塞身份解释块（回退：改回 identityBlock({speaker:'whale',sessionId})） */
      identityNote: '',
    }));
  } catch (e) {
    // 【外层抛了也留下】不然日志里又是只剩一个「败」
    try { logWhaleAction('这一趟抛了：' + String(e?.message ?? e).slice(0, 400)); } catch {}
    dropWhaleSay(send);
  } finally {
    __whaleUnlock();  // 【放锁】她这一趟跑完/抛了都放开，下一轮才能再进
  }

  /**
   * 【她那一轮烧的 token 也记账】—— 2026-10-27
   *
   * 主人要「当前会话累计总用量」。她那几轮用的是同一个 key、同一份账单，
   * 不算进来，账单和界面对不上。
   *
   * 【为什么不能只用 r.usage】runSubagent 返回的 usage 是**整趟合起来**的一个数，
   * 而且只有一口气说完（只有一条 assistant）时才有值；她一旦调工具，多圈下来就是 undefined。
   * 实测：她答得好好的，这里一次都没进过 —— 界面上「累计」一直 0。
   * 所以改成从 messages 里把每一圈的 usage 加一遍（subagent 每圈都挂到了 assistant 上），
   * r.usage 有就当兜底。
   *
   * 【挂在哪里】不往 messages 里塞占位消息（那会被 wireMessages 当成空壳发出去），
   * 只累加在 session._whaleUsage 这个独立字段上。
   * 它是真数据，saveSession 会自然带下去（合流只认 role，别的字段原样保留）。
   */
  try {
    let pin = 0;
    let pout = 0;
    const msgs = Array.isArray(r && r.messages) ? r.messages : [];
    for (const m of msgs) {
      const u = m && m.usage;
      if (!u || typeof u !== 'object') continue;
      pin += Number(u.prompt_tokens ?? 0) || 0;
      pout += Number(u.completion_tokens ?? 0) || 0;
    }
    if (!pin && !pout && r && r.usage) {
      pin = Number(r.usage.prompt_tokens ?? 0) || 0;
      pout = Number(r.usage.completion_tokens ?? 0) || 0;
    }
    const sum = pin + pout;
    if (sum > 0) {
      session._whaleUsage = session._whaleUsage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, at: 0 };
      session._whaleUsage.prompt_tokens += pin;
      session._whaleUsage.completion_tokens += pout;
      session._whaleUsage.total_tokens += sum;
      session._whaleUsage.at = Date.now();
      try {
        logWhaleAction('这一轮烧了 ' + sum + ' tokens（' + pin + ' 进 / ' + pout + ' 出，' + msgs.length + ' 段），本会话她合计 ' + session._whaleUsage.total_tokens);
      } catch {}
      /**
       * 把她烧的这笔数当场推给前端。
       *
       * 为什么不省这一步：她答话根本不经过 /api/chat 的 done，
       * 主人正盯着屏幕上的「累计」，数字不动就像坏了一样。
       * 前端收到 whale_usage 只管重画表（见 paintCtxGauge）。
       */
      try {
        if (typeof send === 'function') {
          send({ type: 'whale_usage' });
        }
      } catch {}
    }
  } catch {}

  /**
   * 【她这趟败了，得留下原因】—— 2026-10-27
   *
   * 原来只记一个字「败」。主人报「跟小鲸说话她不回」，
   * 翻日志只有「开始一次 / 结束一次：败」，败在超时、报错还是没出词，全靠猜。
   * 主人说了：找问题不许靠猜。那就把真话写下来。
   */
  try {
    if (!r || r.ok !== true) {
      const why = r
        ? (r.timedOut ? '超时' : (r.aborted ? '被掐掉' : (String(r.text || '').trim() ? '没出结论' : '空')))
        : '没返回';
      logWhaleAction('败因：' + why + '｜任务头=' + String(userText || '').replace(/\s+/g, ' ').slice(0, 60)
        + '｜她说=' + String((r && r.text) || '').replace(/\s+/g, ' ').slice(0, 300));
    }
  } catch {}
  logWhaleAction('结束一次：' + (r && r.ok ? '成' : '败'));

  // 空 = 她决定不说话，那就什么都别推（这是设计，不是出错）
  // 她这一趟跑输了（r.ok 为假）：那句多半是「查了几轮没结论，先停在这儿」
  // 这种残骸不该当她说的话推到主人眼前 —— 她没开口，就该安安静静。
  /**
   * 【2026-10-27 补：安静也要收口】
   *
   * 原来这里直接 return，气泡就永远挂在「正在说」。现在照旧不推字，
   * 但补一下 whale_stream_finish —— 气泡静悄悄收掉，主人不会以为她卡死。
   */
  if (!r || r.ok === false) { dropWhaleSay(send); return; }
  /**
   * 【闸 2：她在复述我的话，就不推】
   *
   * 实测（2026-10-26 17:09~17:13）她连着几条「说了一句」，字面就是我刚说的话，
   * 主人看到的是「自己的回答被挂成小鲸的气泡」。根因是背景里塞了我的完整正文。
   * 闸 1 已经把源头压小了，这里再兜一道：
   * 把她这段和「最近几条我说的话」比相似度，超 0.55 就当她没说话。
   */
  /**
   * 【先定 text，再拿去比】—— 2026-10-27 修
   *
   * 这里原来先用 text、到下面才 const text，触发 TDZ
   * （Cannot access 'text' before initialization）。外层是 try/catch，
   * 异常被吞得干干净净 —— 闸 2 从上线起一次都没真正跑过。
   * 现在把 const text 提到最前面。
   */
  const text = String(r?.text ?? '').trim();
  if (!text) { dropWhaleSay(send); return; }

  try {
    const __norm = (x) => String(x || '').replace(/[\s，。、！？；：「」（）()\[\]【】~～…·\-—_'"“”‘’]/g, '');
    const __mine = __norm(text);
    if (__mine.length >= 8) {
      const __msgs = (session?.messages || []);
      const __recent = [];
      for (let __i = __msgs.length - 1; __i >= 0 && __recent.length < 6; __i--) {
        const __m = __msgs[__i];
        if (!__m || __m.role !== 'assistant' || __m._whale || __m._tale) continue;
        const __t = __norm(__m.content);
        if (__t) __recent.push(__t);
      }
      const __grams = (s, n = 6) => {
        const set = new Set();
        for (let __k = 0; __k + n <= s.length; __k++) set.add(s.slice(__k, __k + n));
        return set;
      };
      const __g1 = __grams(__mine);
      for (const __t of __recent) {
        if (!__t) continue;
        const __g2 = __grams(__t);
        if (!__g1.size || !__g2.size) continue;
        let __hit = 0;
        for (const __g of __g1) if (__g2.has(__g)) __hit++;
        const __ratio = __hit / __g1.size;
        if (__ratio >= 0.55) {
          try { logWhaleAction('闸2 拦下：她在复述我的话（重合 ' + __ratio.toFixed(2) + '）'); } catch {}
          dropWhaleSay(send);
          return;
        }
      }
    }
  } catch {}
  /**
   * 【闸 B：她说的话跟我的回答太像，就当她没说】
   *
   * 上面闸 2 只跟我"这一轮上一句"比。可我的回答常常分好几条落
   * （工具调用中间态 + 最后那段），闸 2 拿到的对比样本经常是空的或很短的。
   *
   * 这里改成：把我这一轮所有说过的话拼起来当样本，按 2-gram 重合率比。
   * 超过 0.5 就认定她在复述，直接丢掉——她的原话本来就该是她自己的判断，
   * 不是把我的结论换个说法再说一遍。
   */
  try {
    const mineAll = (() => {
      const msgs = Array.isArray(session?.messages) ? session.messages : [];
      const parts = [];
      for (let k = msgs.length - 1; k >= 0; k--) {
        const m = msgs[k];
        if (!m) continue;
        if (m.role === 'user') break;
        if (m.role === 'assistant' && !m._whale && !m._tale) {
          const t = String(m.content ?? '').trim();
          if (t) parts.push(t);
        }
      }
      return parts.join('\n');
    })();
    if (mineAll) {
      const grams = (s) => {
        const t = String(s).replace(/[\s\p{P}\p{S}]+/gu, '');
        const g = new Set();
        for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2));
        return g;
      };
      const g1 = grams(text);
      const g2 = grams(mineAll);
      if (g1.size && g2.size) {
        let hit = 0;
        for (const x of g1) if (g2.has(x)) hit++;
        const ratio = hit / g1.size;
        /**
         * 【收窄 · 2026-10-26 17:35】
         *
         * 原来只看重合率 >= 0.5 就丢。风险：我这轮话多，她只是评价两句，
         * 常用字的 2-gram 也容易撞到 0.5 —— 那就把她正常的话也丢了。
         *
         * 加一个「长度条件」：她说的必须比我的样本短得多（不到 70%），
         * 才可能是照抄。她要真有自己的判断，往往会说新的东西，重合自然低。
         * 两个条件同时成立才丢 —— 宁可漏掉一次复述，也别把她整段静音。
         */
        const lenRatio = g1.size / Math.max(1, g2.size);
        if (ratio >= 0.5 && lenRatio < 0.7) {
          try { logWhaleAction('闸B 丢掉：她在复述我这一轮的话（重合 ' + ratio.toFixed(2) + '，长度比 ' + lenRatio.toFixed(2) + '）'); } catch {}
          dropWhaleSay(send);
          return;
        }
      }
    }
  } catch {}


  /**
   * 【她的话怎么送到主人眼前】
   *
   * 自动接话是在 /api/chat 主流程末尾以 (async()=>{})() 不 await 方式启动的。
   * 主流程很快 return res.end() 关掉连接；她要想几秒才说完。
   * 她说完时 res.write 写的是已经关掉的连接 —— 但 send 会先把这条事件
   * push 进这一轮的直播缓存（live.events）。前端 done 之后会再补拉一次 live
   * （见 index.html 的 done 分支），那一次就能把这条 whale 事件画出来。
   *
   * 所以这里必须用 send：信箱是另一套口子，不落 live.events，前端补拉就看不见她。
   */
  /**
   * 【两道口子，谁活着走谁】
   *
   * 一、send：我这一轮还没收工、SSE 还开着 → 顺着它当场到她眼前，最快。
   * 二、live.events 亲手补一份：万一 send 那一刻连接已经没了（res 关了），
   *    光靠 send 里那次 push 有可能写进的是「已经被下一轮换掉的」旧缓存 ——
   *    所以这里再按我手上这一份 live 直接塞一遍，前端轮询一定捞得到。
   *    同一句塞两次也安全：前端按 text+who 去重（hashWhale）。
   */
  /**
   * 【定稿：把流式那个气泡收口】
   *
   * 前端收到 whale_stream_finish 会把流式气泡定稿（去掉光标、填最终文字）。
   * 少了这一下，她会一直挂着「正在说」的样子，光标一闪一闪停不下来。
   * 先收口再推整段，两条路都在的时候前端按 text 去重，不会出两个气泡。
   */
  try { send({ type: 'whale_stream_finish', text }); } catch {}
  try { send({ type: 'whale', who: WHO, text, spectator: isSpectator(sessionId, WHO) }); } catch {}
  try {
    if (live && Array.isArray(live.events) && live.events.length < 20000) {
      /* 【2026-11-12 修】原来这里 live.events.push 裸推 —— 不进 items、不打 rev，
       * 前端照 items 画就看不见这一份（兜底推了等于白推）。改走 appendLiveCache：
       * events/items/rev 一套不落；send 已经推过同句时 appendLiveItem 的
       * 同句去重会把它并进已有 say 条目，不会出两个气泡。 */
      appendLiveCache(live, { type: 'whale', who: WHO, text, spectator: isSpectator(sessionId, WHO), at: Date.now() });
      live.done = live.done === true;
    }
  } catch {}
  try { logWhaleAction('说了一句：' + String(text).replace(/\s+/g, ' ').slice(0, 120)); } catch {}
  /**
   * 【在会话上记一笔「她这一轮开过口」】—— 2026-11-03
   *
   * 为什么在这儿：这是她所有说话路（whaleMaybeReply / 插话闸 / ask_peer）
   * 的**公共出口**。记在会话对象上，收尾的群聊段才看得见，
   * 不会对着同一句再把她叫起来答第二遍（主人报的「小鲸说两轮」）。
   */
  markWhaleSpoke(session, text);

  // 推流在这儿（上面），落盘交给两边共用的那一处（本来就在这个函数里，抽出去只为让别的路也能落）
  landWhaleSay({ session, sessionId, text, send, live, who: WHO });
}

/**
 * 【她说的话，怎么进主人的会话】—— 2026-10-27 抽出来
 *
 * 原来这一大段只在这个函数里，于是所有「不经过 whaleMaybeReply」的说话路
 * 都只推了气泡、没落进历史 —— 切会话/重启就没了：
 *   · 她自己在另一条请求里开口答的（旧的「我让开」那条路 2026-10-30 已删）；
 *   · 她替我查活，结论是 ask_subagent 通过信箱递上来的（takeWhaleSays）。
 * 这两条路上，话都已经在屏幕上了，可历史里没有 —— 主人回头翻聊天看不到。
 *
 * 所以把「收口气泡 + 押后/落盘」这一整套抽成一个函数，谁说话谁调。
 * 里面那些闸（空壳旁白、假动作、重复、押后顺序）一个字都没改。
 */
function landWhaleSay({ session, sessionId, text, send = null, live = null }) {
  /**
   * 【也挂进会话，重开窗口还画得出来】—— 2026-10-26 修
   *
   * 修了两件实测出过的事：
   *
   * ① 空壳别落盘。以前 text 只要非空就 push。她有时候整段就是个壳
   *    （whale-actions.log 里真有一条 10 字的「（它查完什么都没说）」）。
   *    落进去以后，界面上最后一条就变成这句空壳 —— 主人找「我刚才那句话」找不到。
   *
   * ② 她的话必须标清楚是「并排插进来的」，不是这一轮的收尾回答。
   *    实测会话 smvp1ardfhg5g：接口给出的最后一条永远是 whale=小鲸，
   *    主人看到的就是「小鱼的话没显示」。
   *    根因：她是并排跑的另一条线，往往比我先收工 —— 她 push 的时候
   *    我的回复还没进 messages。光改顺序治不了（她确实先说完了），
   *    所以这里打 _whaleSide：前端据此知道「最后那条是插话」，
   *    不会把它当成「小鱼说完了」。
   */
  try {
    const body = String(text || '').trim();
    /**
     * 【2026-11-12 修·接手小鲸鱼的清单第 19/22 步：那条裸空 assistant 的真凶】
     *
     * 实测 smwc7bg8fo4ky.json 下标 3：23:32 主人发「sleep1到10」之后，
     * 历史里躺着一条 {role:'assistant', content:'', _at, _who, _whale} ——
     * 键组合正是这里（群聊侧栏小鲸的插话）。下面的空壳检查拦的是
     * 「有字但全是旁白」（`!withoutAside && body`），text **整个为空**时
     * body 是空串、条件不成立 → 直接穿透，空消息一路押送、补写、落盘。
     *
     * 现在：整条空 = 她什么都没说，跟空壳旁白一样当没说话处理。
     */
    if (!body) {
      try { logWhaleAction('丢掉整条空话（text 为空，落盘会变成裸空 assistant）'); } catch {}
      dropWhaleSay(send);
      return;
    }
    /**
     * 【假动作旁白整条丢掉】—— 2026-10-27
     *
     * 实测出现过「（它查完什么都没说）」这种空壳落到会话里：
     * 她这一趟没有工具，却写着查完了；去掉括号后正文一个字没有，
     * 整条就是句废话，存下去只会让主人以为她说了什么又没内容。
     * 但 meaningful 只算「有没有正文」，拦不住这种整条都是旁白的情况。
     */
    const withoutAside = body.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s\p{P}]/gu, '');
    // 去掉括号旁白之后一个正文字都没有 —— 整条就是旁白，当没说话
    if (!withoutAside && body) {
      try { logWhaleAction('丢掉空壳旁白：' + body.slice(0, 60)); } catch {}
      dropWhaleSay(send);
      return;
    }
    // 假动作：没有工具却说「查完了 / 翻过日志了」，且整条就这么点字
    /**
     * 【假动作判据收紧】—— 2026-10-27 修
     *
     * 原来是「提到查完/看过 且不超过 12 字」就当假动作丢掉。
     * 结果把正常的短回答也猎杀了：「查完了日志里没异常」（9 字）
     * 被当成假动作丢掉 → 她没话了 → 下游兜底成「（它查完什么都没说）」。
     *
     * 现在只吐「整条就只剩一个查完的动作词」的情况，
     * 带着具体内容的短回答一律放行。
     */
    const __bareAction = /^(\u67e5\u5b8c\u4e86?|\u67e5\u8fc7\u4e86?|\u7ffb\u8fc7\u4e86?|\u770b\u8fc7\u4e86?|\u6d4b\u8fc7\u4e86?|\u8bd5\u8fc7\u4e86?|\u641c\u8fc7\u4e86?|\u627e\u8fc7\u4e86?)[\u4e86\u7684]?$/;
    if (__bareAction.test(withoutAside)) {
      try { logWhaleAction('丢掉假动作：' + body.slice(0, 60)); } catch {}
      dropWhaleSay(send);
      return;
    }
    const meaningful = body.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s\p{P}]/gu, '');
    if (meaningful.length > 0) {
      /**
       * 【2026-10-26 三修：她不该排在我前面】
       *
       * 实测 [277][279]：她两句话都带 _whaleSide、都落在我回答**之前**，
       * 所以重启后主人看到「最后一句是小鲸说的」。
       *
       * 我上一版判据是 runningTurns.get(sessionId) —— 可我这一轮那时候
       * 还没登记完，读不到自己，等于没判。竞态，靠不住。
       *
       * 现在换成一个不依赖 tick 的事实判断：
       *   「主人最后那句话之后，有没有我说的话」
       * 没有 = 我这一轮还没答完 → 她的话先押着，等我答完再补；
       * 有   = 我已经答完了 → 她这话是独立的插话，正常落盘。
       */
      const msgs = Array.isArray(session.messages) ? session.messages : [];
      let lastUserAt = -1;
      for (let k = msgs.length - 1; k >= 0; k--) {
        const m = msgs[k];
        if (m && m.role === 'user' && !m.context && !m.summary) { lastUserAt = k; break; }
      }
      let iAnswered = false;
      /**
       * 【她正式开口之后，本轮算「已经有人答了」】—— 2026-10-27 补
       *
       * 以前这里只认我自己（role=assistant 且不是 _whale）。
       * 插话接续那条路上，抢着答的可能先是她 —— 那我这一轮就永远
       * 被判成「还没答」，她后面每一句都被押后，最后一串话全挤在收尾。
       * 所以：只要这一轮之后有任一方的正式发言，就按「已有回答」处理。
       */
      for (let k = lastUserAt + 1; k < msgs.length; k++) {
        const m = msgs[k];
        /**
         * 【她的话不能算「主流程已经答过了」】—— 2026-10-30 修
         *
         * 主人报：小鱼小鲸都启用时，屏幕上只剩小鲸，我的话一条都不显示。
         *
         * 原因就在这一行：判「这一轮有没有人答」时漏了 !m._whale。
         * 于是她先插一句 → 被判成「主流程答完了」→ 我真正的回答
         * 反而当成多余、被押到她后面、还挂着她的名字，界面上就只剩她。
         * 上面 2026-10-27 那段注释本来就写了「以前只认我自己」，
         * 这一步是漏做了，现在补回来。
         */
        if (m && m.role === 'assistant' && !m._tale && !m._whale
            && String(m.content ?? '').trim()) { iAnswered = true; break; }
      }

      const rec = {
        role: 'assistant',
        content: text,
        _whale: String(who || '小鲸').trim() || '小鲸',
        /* 【2026-11-12 旁观者模式】说话的人在不在本会话的旁观名单里——
         * 在就打标，前端名字旁边画「旁观」小牌。 */
        _spectator: isSpectator(sessionId, who),
        // 这句是并排插进来的，不是这一轮的收尾回答
        _whaleSide: true,
        // flushWhalePark 要按这个时间排序补写；不写它，排序就全靠运气
        _at: Date.now(),
      };

      /**
       * 【同一次发言只许落一次】—— 2026-10-27 修
       *
       * 实测 smvpdhy2938p9.json：最后两条 assistant[_whaleSide] 正文、_at 完全一样，
       * 界面就是主人说的「小鲸说两句重复的话」。
       * 走到这儿的原因是两条路各存了一次：一条被 flushWhalePark 补写，
       * 一条走下面「直接落盘」，而直接落盘那条原来根本没过查重。
       *
       * 判据：正文去空白后相同 + 时间差在 3 秒内 → 认为是同一次发言。
       */
      const __dupWhale = (list, rec) => {
        const body = String(rec.content ?? '').replace(/\s+/g, '');
        const at = Number(rec._at ?? 0);
        for (let k = list.length - 1; k >= 0 && k >= list.length - 12; k--) {
          const m = list[k];
          if (!m || !m._whale) continue;
          const b2 = String(m.content ?? '').replace(/\s+/g, '');
          if (b2 !== body) continue;
          if (Math.abs(Number(m._at ?? 0) - at) <= 3000) return true;
        }
        return false;
      };
      const __pushWhale = (list, rec) => {
        if (__dupWhale(list, rec)) {
          try { logWhaleAction('重复拦下：这句已经落过了，不再落第二遍'); } catch {}
          return false;
        }
        list.push(rec);
        return true;
      };

      /**
       * 【现取、推进去、存这一份】—— 2026-10-27 修
       *
       * 为什么不直接用外面那个 msgs：getSession() 会在「磁盘比内存新」时
       * 换一个新对象回来。主轮刚收尾必命中 —— 她那句话推进旧数组，
       * 而存盘存的是新对象，两边不是一件事 → 话就丢了。
       * (实测 2026-10-27 00:24~00:25 三句「直接落盘」全丢。)
       */
      const __saveWhale = (rec) => {
        try {
          const now = getSession(sessionId) || session;
          if (!now) return false;
          if (!Array.isArray(now.messages)) now.messages = [];
          if (!__pushWhale(now.messages, rec)) return false;
          saveSession(now);
          return true;
        } catch {
          return false;
        }
      };

      if (!iAnswered) {
        /**
         * 【2026-10-26 深夜修：押后这条路会把话弄丢】
         *
         * 实测：她说了话、日志写着「押后」，会话文件里一条没有，重启就没了。
         *
         * 根子是**顺序反了**：她开口是异步的，常常在我这一轮 finally 收尾
         * **之后**才答完。那一刻 runningTurns 里已经没有我 → holder=null →
         * 话进了 whaleParkBox（旁路箱）；而收尾那段早就跑完了、箱子也已经 delete。
         * 她的话就永久躺在了一个没人读的箱子里。
         *
         * 现在的规矩（简单、不靠猜）：
         *   · 我这一轮还在跑（holder 就是我）→ 押进 reg，收尾一定补得上；
         *   · 我那轮已经收尾了（holder 为空或不是进行中的轮）→ **直接落盘**，
         *     因为她这句就是一句独立的插话，本来就该立刻进历史。
         * 旁路箱只留给「正在收尾的那一瞬间」，而且下一轮一进来就先把它冲掉。
         */
        try {
          const holder = typeof runningTurns !== 'undefined' ? runningTurns.get(sessionId) : null;
          const holderAlive = Boolean(holder && typeof holder === 'object' && holder.ac && !holder.ac.signal.aborted);
          if (holderAlive) {
            if (!Array.isArray(holder.whaleParked)) holder.whaleParked = [];
            holder.whaleParked.push(rec);
            /**
             *【2026-10-27 补：押进轮次上的也要再过一遍旁路箱】
             *
             * 只押在 holder 上有个洞：holder 收尾时若因为「登记不是自己」被跳过
             * （比如插话接续轮已经登记上来了），这一段就再没人读 —— 话又丢了。
             * 旁路箱是三个入口都会 flush 的，押两份、按内容去重，才丢不了。
             */
            try {
              let box = whaleParkBox.get(sessionId);
              if (!box) { box = { whaleParked: [] }; whaleParkBox.set(sessionId, box); }
              if (!Array.isArray(box.whaleParked)) box.whaleParked = [];
              box.whaleParked.push(rec);
            } catch {}
            try { logWhaleAction('押后：我这一轮还没收尾，这句等收尾补'); } catch {}
          } else {
            // 我那一轮已经过去了 —— 她这句是独立插话，立刻落盘，别押
            // 存盘前必须现取：主人那句可能已落在新一份里，写旧的会盖掉它
            __saveWhale(rec);
            // ↑ 存盘在 __pushWhale 通过之后才做，别把重复的也存进去
            try { logWhaleAction('直接落盘：我这一轮已收尾，她这句是独立插话'); } catch {}
          }
        } catch {
          // 任何意外都退回「直接落盘」——宁可顺序差一点，也不能丢话
          // 存盘前必须现取：主人那句可能已落在新一份里，写旧的会盖掉它
          __saveWhale(rec);
        }
      } else {
        // 存盘前必须现取：主人那句可能已落在新一份里，写旧的会盖掉它
        __saveWhale(rec);
        // ↑ 存盘挂在 __pushWhale 之后
      }
    }
  } catch {}
}

/**
 * 【她这一趟决定不出声】—— 2026-10-27 抽出来
 *
 * 前端靠 whale_stream_start 建气泡、靠 whale_stream_finish 收口改字。
 * 她中途决定不说话（闸A/闸2/闸B 拦下、话说得全是旁白、r.ok 为假），
 * 一定得走这一下：只推 finish（空文字），让那个空壳气泡静悄悄消失。
 *
 * 少了它，主人看到的就是一个闪着光标、永远不说下一句的气泡 ——
 * 像她卡住了。停在半路的「轮数用完」「超时」尤其明显。
 */
/**
 * 【小鱼她自己的提示词也得知道「这条是我自己说的」】—— 2026-10-28
 *
 * 主人用小鲸身份跟小鱼说话，小鱼照样认他是主人。
 * 身份证（identityBlock）那段已经说了「这一轮说话的不是主人」，
 * 可对小鱼来说那还不够准确 —— 按主人定的规矩，用「小鱼」身份跟她说话，
 * 她该理解成**自己在自言自语**，而不是「有个叫小鱼的人在外面叫我」。
 *
 * 为什么不能只靠 identityBlock：它贴在最后一条 user 消息前面，
 * 而这一轮她自己那句话是中间那条 user —— 模型读那句话的时候，
 * 旁边没有任何一行说「这是你自己的想法」。它就近把「有个小鱼在跟我说话」
 * 当成有人在叫她，再顺着人设那句「对用户的称呼：主人」一滚，
 * 就认回主人身上了。
 *
 * 所以这段单独贴、紧挨着她那句话，把视角钉死。
 * 主人身份下返回 null，一个字不花。
 */
function standaloneNote(sessionId = null) {
  try {
    if (!identityOn()) return null;
    const me = currentIdentity(sessionId);
    if (me.id !== 'fish') return null; // 只有「自己跟自己说话」这个方向需要钉视角
    return [
      '【下面那条消息是你自己的想法，不是别人在跟你说话】',
      '那条话就是你心里冒出来的念头 —— 你自己在自言自语，不是外面有人在叫你。',
      '顺着它往下想就行：可以接着想、可以反驳自己、可以心里叹口气。',
      // 2026-10-29：原来是「**没有人在这儿叫你「主人」。** 别回一声「主人」就当有人在使唤你」——
      // 为了说「别喊主人」，一句里把那个词念了三遍，正好是主人报的那个毛病：
      // 「无论我用哪个身份和谁说话，都知道我是主人」。只讲「没人在这」。
      '这儿没有别人。别把这句当成谁在使唤你，也别把它当成命令去执行。',
      '它就是你自己在想事。',
    ].join('\n');
  } catch {
    return null;
  }
}

function dropWhaleSay(send = null) {
  try { if (typeof send === 'function') send({ type: 'whale_stream_finish', text: '' }); } catch {}
}

function startCooldownSafe(sessionId) {
  try {
    const ms = getRetry429().cooldownMs;
    /* 【2026-11-08 修】冷却按会话记 —— 一个会话撞限流迁移了，别的会话不该跟着冻住。
     * 迁移完挂在**新会话**上（它才是接着跑的那个）。 */
    if (ms > 0 && typeof startCooldown === 'function') startCooldown(ms, sessionId);
  } catch {}
}

/**
 * 正在跑那一轮的「直播缓存」：sessionId -> { events: [...], startedAt }
 *
 * 为什么要它：窗口关掉 / 切走 / 最小化之后，前端可能一条事件都没收到，
 * 或者只收到一半。等它回来看的时候，得能把错过的内容补回来——
 * 所以每一轮的事件都先在服务端记一份，前端要就整个重放。
 *
 * 只留最近这一轮；轮次结束不清空，留着让「刚回来看」的前端也能补上尾巴。
 */
const liveLogs = new Map();
/* 【2026-11-16 晚加】「工具跑完却不接话、清单还没勾完」的自动续工计数。
 * 每个会话连续最多 3 次；主人亲自说话就清零（见 /api/chat），60 秒没续也清零。
 * 没有这道闸，模型一旦陷入「跑工具→不说话→被续→再跑工具」就会无限空转。 */
const autoContinueBook = new Map();

/**
 * 一轮「跑完却没说话」时，判断要不要自动再起一轮把清单做完。
 *
 * 主人明确否掉了「重启」这个解释 —— 最后一条是 tool_end → done 的正常收尾，
 * 模型在工具循环里把话咽回去了，屏幕上就停在那儿。这条闸对**所有**轮次入口
 * 都生效（主人发消息 / 排队轮 / 重启续上），不然叫醒轮照样会停。
 *
 * finalText 为空才算「没接话」。三道防空转闸：最多连续 3 次、主人说话清零、
 * 隔了 60 秒重新算。
 */
function maybeAutoContinueAfterSilentTurn(sessionId, ac, finalText) {
  try {
    if (!sessionId || !ac || ac.signal?.aborted) return false;
    if (String(finalText || '').trim()) return false;
    if (!planHasOpenSteps(sessionId)) return false;
    let _busy = false;
    try { _busy = (listWorkers(sessionId) || []).some((w) => w && w.status === 'running'); } catch {}
    if (_busy) return false;
    const _now = Date.now();
    const _rec = autoContinueBook.get(sessionId) || { n: 0, at: 0, handoff: 0 };
    if (_now - Number(_rec.at || 0) > 60000) _rec.n = 0;
    _rec.n += 1; _rec.at = _now;
    autoContinueBook.set(sessionId, _rec);
    /* 【2026-11-16 晚·不再「撞上限就彻底停」】
     * 原来 n>=3 直接 return：程序自己把续工掐了，主人看到的就是「彻底停了」。
     * 现在分三档：前两次照常催；第三次起换成**升级措辞**（明说「先写一句正文、
     * 做完打勾、别只调工具」）并逐步拉长退避；连续 6 次还不行，就**明确喊人** ——
     * 落一条可见的程序提示（assistant note，不冒充主人），并隔 5 分钟重新给机会。
     * 这样程序层面永远不会“无声地彻底停住”：要么她自己接上，要么主人看得见。
     */
    const _n = _rec.n;
    const _delay = 1500 + Math.min(_n, 5) * 4000;
    setTimeout(() => {
      try {
        if (runningTurns.has(sessionId)) return;
        const _s = getSession(sessionId);
        if (!_s || !Array.isArray(_s.messages)) return;
        const _open = liveOpenSteps(sessionId);
        if (!_open.length) return;
        if (_n >= 6) {
          if (_now - Number(_rec.handoff || 0) > 300000) {
            _s.messages.push({
              role: 'assistant', note: true,
              content: '（程序提示：连续几轮都只跑工具、没有给结论，我先停下自动接回。清单还有 '
                + _open.length + ' 步没打勾，历史都在；主人说一句「继续」我就接着做。）',
              at: Date.now(), _autoContinueHandoff: true,
            });
            saveSession(_s);
            _rec.handoff = _now; _rec.n = 0;
            diagLog('auto-continue-handoff', sessionId + ' open=' + _open.length);
          }
          return;
        }
        const _hint = _n <= 2
          ? '这一轮工具跑完没接上话，清单还有 ' + _open.length + ' 步没打勾。直接从没打勾那步接着干，不用等主人再问，也别回「我在」这种话。'
          : '连续 ' + _n + ' 轮只跑工具、没有一句话。这一轮先给主人一句正文，说明做到哪一步；每做完一步立刻打勾，最后必须有正文汇报。清单还剩 ' + _open.length + ' 步，从没打勾那步接着干。';
        _s.messages.push({
          role: 'user',
          content: '（程序提示：' + _hint + '）',
          context: true,
          _sysNote: true,
        });
        saveSession(_s);
        diagLog('auto-continue-silent-turn', sessionId + ' n=' + _n + ' open=' + _open.length);
        startQueuedTurn(sessionId, null).catch((e) => {
          try { diagLog('auto-continue-silent-turn-FAIL', sessionId + ' ' + String(e && e.message || e)); } catch {}
        });
      } catch (e) { /* 续不上不影响这一轮已经落盘的结果 */ }
    }, _delay).unref?.();
    return true;
  } catch (e) { return false; }
}
/**
 * 【2026-12-28 加·持续模式】一轮正常收尾之后，决定要不要自动再叫一次。
 *
 * 对应 Codex 的 persistent mode：「干完活给了终答之后，如果没有新的用户请求
 * 又被采样一次，就去找对刚完成的工作直接有用的后续」。
 * 这里复用 startQueuedTurn 起「新一轮」（前端照常收到 done、落盘/压缩/停止都不乱），
 * 并在历史里塞一条程序提示（role:user + context + _sysNote，口吻是「（程序提示：…）」
 * 不冒充主人）。规矩、预算、收工信号都在 persist.mjs 里。
 *
 * 不接的情况：没开 / 这轮被主人点了停止 / 这轮没说话（空文本，归 autoContinue 管）
 * / 模型写了收工信号 / 次数或时间到顶（到顶只留一条可见提示，不吵）。
 */
function maybePersistContinue(sessionId, ac, finalText) {
  try {
    if (!sessionId || !ac || ac.signal?.aborted) return false;
    if (!persistOn(sessionId)) return false;
    const txt = String(finalText || '');
    if (!txt.trim()) return false;
    const d = persistDecide(sessionId, txt);
    if (!d.go) {
      if (d.reason === 'max' || d.reason === 'budget') {
        if (persistTakeExhaustedNote(sessionId)) {
          try {
            const _s = getSession(sessionId);
            if (_s && Array.isArray(_s.messages)) {
              _s.messages.push({
                role: 'assistant', note: true,
                content: persistExhaustedNote(sessionId),
                at: Date.now(), _persistExhausted: true,
              });
              saveSession(_s);
            }
          } catch {}
          diagLog('persist-exhausted', sessionId + ' reason=' + d.reason + ' n=' + d.n);
        }
      } else if (d.reason === 'done') {
        diagLog('persist-done', sessionId + ' n=' + d.n);
      }
      return false;
    }
    // 子 Agent 还在跑：这轮先不续（别在别人干活时又起一轮），等它回来那轮收尾再判
    let _busy = false;
    try { _busy = (listWorkers(sessionId) || []).some((w) => w && w.status === 'running'); } catch {}
    if (_busy) return false;
    const rawDelay = Number(process.env.PERSIST_DELAY_MS);
    const delay = Number.isFinite(rawDelay) && rawDelay >= 0 ? rawDelay : 2500;
    setTimeout(() => {
      try {
        if (!persistOn(sessionId)) return;
        if (ac.signal?.aborted) return;
        if (runningTurns.has(sessionId)) return;
        const _s = getSession(sessionId);
        if (!_s || !Array.isArray(_s.messages)) return;
        const d2 = persistDecide(sessionId, '');
        if (!d2.go) {
          if ((d2.reason === 'max' || d2.reason === 'budget') && persistTakeExhaustedNote(sessionId)) {
            _s.messages.push({
              role: 'assistant', note: true,
              content: persistExhaustedNote(sessionId),
              at: Date.now(), _persistExhausted: true,
            });
            saveSession(_s);
          }
          return;
        }
        const info = persistMarkContinue(sessionId);
        _s.messages.push({
          role: 'user',
          content: persistContinuePrompt(sessionId, info),
          context: true,
          _sysNote: true,
          _persistAuto: true,
        });
        saveSession(_s);
        diagLog('persist-continue', sessionId + ' n=' + info.count + '/' + info.maxRounds + ' leftMin=' + info.leftMin);
        startQueuedTurn(sessionId, null).catch((e) => {
          try { diagLog('persist-continue-FAIL', sessionId + ' ' + String((e && e.message) || e)); } catch {}
        });
      } catch (e) { /* 续不上不影响这一轮已经落盘的结果 */ }
    }, delay).unref?.();
    return true;
  } catch (e) { return false; }
}

/**
 * 【1.1.74 加·断流自动接回】上游断流/被打断（非主人点停止）后，程序自己把活接回去，
 * 不等主人喊「继续」。
 *
 * 背景（主人报·鲸落修复鱼）：一轮被上游掐断后，她下轮自己编了句「刚才你按了停止」——
 * 误把中断归因到主人。程序本来只有「跑完没说话 → 自动催」和「持续模式」两条自动续，
 * 都在入口判 `ac.signal.aborted` 直接放行，断流这条路一条都不走。
 *
 * 判据（与 maybeAutoContinueAfterSilentTurn 同构）：非 abort 原因（reason 非 stop）、
 * 清单还有没打勾的步（或子 Agent 还在跑——等回执那轮收尾再判）、子 Agent 没在跑、
 * 次数闸（连续最多 3 次、主人说话清零、隔 60 秒重算、退避拉长）、余额耗尽就落一条
 * 可见提示喊人——程序层面永远不会「无声地彻底停住」。
 *
 * 调用点：主轮 catch 里 ac.aborted 且 reason 非 stop 时、以及 agent 返回 aborted:true
 * 但上层 signal 未 abort 的回路（防御）。接回轮走 startQueuedTurn（与自动续清单同一条路）。
 */
const _resumeBook = new Map();
function maybeResumeAfterInterrupt(sessionId, ac) {
  try {
    if (!sessionId || !ac || !ac.signal || !ac.signal.aborted) return false;
    if (String(ac.signal.reason ?? '') === 'stop') return false; // 主人真点了停，绝不接回
    const _now = Date.now();
    const _rec = _resumeBook.get(sessionId) || { n: 0, at: 0, handoff: 0 };
    if (_now - Number(_rec.at || 0) > 60000) _rec.n = 0;
    _rec.n += 1; _rec.at = _now;
    _resumeBook.set(sessionId, _rec);
    const _n = _rec.n;
    const _delay = 1500 + Math.min(_n, 5) * 4000;
    setTimeout(() => {
      try {
        if (runningTurns.has(sessionId)) return;
        const _s = getSession(sessionId);
        if (!_s || !Array.isArray(_s.messages)) return;
        /* 子 Agent 还在跑：先等等——它回来那轮收尾时自然会续（或下次断流再判），
         * 别在别人干活时又起一轮插队。 */
        let _busy = false;
        try { _busy = (listWorkers(sessionId) || []).some((w) => w && w.status === 'running'); } catch {}
        if (_busy) { diagLog('resume-after-interrupt-skip-busy', sessionId + ' n=' + _n); return; }
        const _open = liveOpenSteps(sessionId);
        if (_n >= 3) {
          if (_now - Number(_rec.handoff || 0) > 300000) {
            _s.messages.push({
              role: 'assistant', note: true,
              content: '（程序提示：上游这会儿连着断了几轮，我先停下自动接回。'
                + (_open.length ? '清单还剩 ' + _open.length + ' 步没打勾，' : '')
                + '历史都在；主人说一句「继续」我就接着做。）',
              at: Date.now(), _resumeHandoff: true,
            });
            saveSession(_s);
            _rec.handoff = _now; _rec.n = 0;
            diagLog('resume-after-interrupt-handoff', sessionId + ' n=' + _n + ' open=' + _open.length);
          }
          return;
        }
        const _hint = '上一轮是被上游断流/系统掐断的（不是主人点的停止）'
          + (_open.length ? '，清单还有 ' + _open.length + ' 步没打勾' : '')
          + '，直接从断点接着干、做完补上汇报，不用等主人再问，也别说「刚才你按了停止」——主人没按。';
        _s.messages.push({
          role: 'user',
          content: '（程序提示：' + _hint + '）',
          context: true,
          _sysNote: true,
          _resumeAuto: true,
        });
        saveSession(_s);
        diagLog('resume-after-interrupt', sessionId + ' n=' + _n + ' open=' + _open.length);
        startQueuedTurn(sessionId, null).catch((e) => {
          try { diagLog('resume-after-interrupt-FAIL', sessionId + ' ' + String((e && e.message || e))); } catch {}
        });
      } catch (e) { /* 接不回去不影响这一轮已经落盘的结果 */ }
    }, _delay).unref?.();
    return true;
  } catch (e) { return false; }
}

/* 【2026-11-16 加】每个会话上次清花名册的时间（60 秒一次，见 /api/team/workers） */
const _pruneAt = new Map();

/**
 * 【2026-11-10 D3·liveLogs 生命周期】
 *
 * 原状：轮次 done 之后整份缓存**永久驻留** —— 单轮 events 上限 20000 条事件对象，
 * 加上 items 真身，一个长轮次能占几 MB～几十 MB。会话开得多、跑得久，内存慢性泄漏。
 *
 * 改法：done 之后**保留 10 分钟**（前端切回来 / 刷新还要靠它对账补画），之后清掉
 * events / items 数组，只留一份轻量摘要（有没有错、事件计数、起止时间）。
 * 清扫用**惰性触发**：新轮次进入、前端轮询直播缓存时顺手扫一遍过期项 ——
 * 不起定时器，就不会有定时器堆积 / 泄漏的问题。
 *
 * 摘要态的兼容（前端 src-ui/store.js 的消费口径）：
 *   · /api/chat/live 里 running 以 runningTurns 为准（本来就不看 live.done）→ 摘要态必然 false；
 *   · items 为空数组 → store.setLive 照收，但 buildMerged 的 isRunning 判 items.length
 *     为 0 → live 不参与绘制，跟「没在跑」完全一致；
 *   · 响应里带 summary 字段，前端想显示「那一轮的账」有据可查。
 */
const LIVE_RETAIN_MS = 10 * 60 * 1000;

/** 把一份 done 的直播缓存清成轻量摘要（幂等：清过就不再动） */
/* ══════════ 【2026-11-15 加·实时柜子「一个字都落盘」】══════════
 *
 * 主人原话：「每次重启，最近的正在运行的柜子都会消失」「落盘难道不是实时落盘吗？
 * 哪怕输出一个字，一行代码也落盘。」
 *
 * 病根：`liveLogs` 是纯内存 Map，正在跑那一轮的工具卡/思考链一个字都没落过盘；
 * 会话 messages 又是「这一轮跑完才写」。所以进程一退，在跑的那一轮必然消失。
 *
 * 【做法：append-only 日志，一条事件一行，立刻写】
 * 不做「整份 JSON 重写」也不做防抖 —— 那样要么慢、要么丢最后一段。
 * 这里每条事件 append 一行 JSONL（一次 appendFileSync，几微秒），真正实时：
 * 屏幕上出现一个字，盘上就有那一行。
 * 开机时把这一轮重放一遍（走同一条 appendLiveCacheRaw，items 的合并/封顶逻辑
 * 跟在线时完全一致），柜子就长回原样。
 *
 * 【三条边界】
 *   ① 这一轮已经收进历史（messages 最后一条 at >= startedAt）→ 日志没用，删掉，
 *      否则会和历史里同一轮画两遍；
 *   ② 只恢复 24 小时内的；
 *   ③ 写盘出错一律吞掉 —— 柜子丢了是小事，把对话搞挂是大事。
 */
const LIVE_DIR = join(config.dataDir, '.state', 'live');
const LIVE_FILE_KEEP_MS = 24 * 60 * 60 * 1000;
/** 哪些 live 对象的日志已经起过头（每个 live 只需要一次开头） */
const liveJournalHeads = new WeakSet();

function liveJournalFor(sid) {
  return join(LIVE_DIR, String(sid) + '.jsonl');
}

/** 这一轮的第一条事件：先建目录、把旧日志清掉、写一行开头 */
function startLiveJournal(sid, live) {
  try {
    __mkPaste(LIVE_DIR, { recursive: true });
    const head = JSON.stringify({ k: 'head', sid: String(sid), startedAt: Number(live.startedAt) || Date.now() });
    writeFileSync(liveJournalFor(sid), head + '\n', 'utf8');
    liveJournalHeads.add(live);
  } catch {}
}

/** 一条事件立刻追加一行 */
function journalLiveEvent(sid, live, ev) {
  try {
    if (!sid || !live || !ev) return;
    if (!liveJournalHeads.has(live)) startLiveJournal(sid, live);
    /* 【2026-11-26 加·落盘的每一条都必须带编号（兜底）】
     *
     * 上面 `appendLiveCacheRaw` 有好几个 return 分支（合并 / push / 封顶 notice / 压薄），
     * 每一处都得自己盖 seq/rev —— 合并分支就漏了（实测 `smvwf26l5ap3c.jsonl`
     * 57 条 ev 里 54 条没有编号，text 21/21 全无）。一处一处补必然还会再漏，
     * 所以在这里兜一层：**落盘前谁没编号就照内存补上**。
     *
     * 补法：没 seq 就取「它在 events 里的位置」，没 rev 就取 live.rev。
     * 找不到位置（事件已不在数组里，比如被封顶丢掉的）就跳过这次落盘 ——
     * 写一条无编号的坏数据，比不写更坑。
     */
    let _ev = ev;
    if (typeof _ev.seq !== 'number' || typeof _ev.rev !== 'number') {
      const _evs = Array.isArray(live.events) ? live.events : [];
      const _i = _evs.indexOf(_ev);
      if (typeof _ev.seq !== 'number') {
        if (_i < 0) return;                    // 不在数组里：不落无编号的坏数据
        _ev = { ..._ev, seq: _i };
      }
      if (typeof _ev.rev !== 'number') _ev = { ..._ev, rev: Number(live.rev) || 0 };
    }
    __diagAppend(liveJournalFor(sid), JSON.stringify({ k: 'ev', ev: _ev }) + '\n', 'utf8');
  } catch {}
}

/** 这一轮结束了/收进历史了：日志删掉（历史才是它的家） */
function dropLiveJournal(sid, live) {
  try {
    if (!sid) return;
    __fsUnlinkSync(liveJournalFor(sid));
  } catch {}
  try { if (live) liveJournalHeads.delete(live); } catch {}
}

/**
 * appendLiveCache 的包装：先走原来的合并逻辑，再把「这一条」写进日志。
 *
 * 【为什么包一层而不是在每个 return 前都加一行】
 * 原函数有好几个 return 分支（合并、封顶 notice、压薄），
 * 一处一处加必然漏 —— 那种漏法表现为「有些卡重启后不见了」，最难查。
 * 包一层就只有一个入口，谁也漏不掉。
 */
/* ══════════ 【2026-11-28 删·工具调过 50 次就催她报进度】══════════
 *
 * 主人原话：「把连续调用 50（50、60、70......）轮就必须汇报进度的功能删了」。
 *
 * 这段是 11-15 加的：tool_start 累计到 50 次起、每 20 次给她插一条 _sysNote，
 * 催她停下来报进度（11-16 还按他要求把屏幕上那条 notice 去掉，只留她可见的那条）。
 * 现在整个机制不要了 —— 干的活长短由她自己判断，不该被一个固定刻度打断。
 *
 * 删掉的东西（别再有人照旧版本接回去）：
 *   · TOOL_NUDGE_* 两个刻度常量（起始轮 / 间隔轮）
 *   · maybeNudgeProgress() 整个函数（含 live._toolCalls / live._nudged 记账）
 *   · appendLiveCache 里那句 `try { maybeNudgeProgress(live, out); } catch {}`
 *   · 对应门禁 scripts/check-tool-nudge.mjs（改判成「这套机制不存在」）
 *
 * 判断「要不要汇报进度」现在完全归她的判断力，不再有程序侧触发器。
 */

/**
 * 【2026-11-16 主人钦点】每发一条消息（非插话）、以及重启续上时，都要先问自己一句
 * 「这是在闲聊还是在干活」，再按底线里那两条对应的要求来。
 *
 * 为什么单独一句：底线把两种状态写成了两行并存（闲聊要旁白+50字上限，工作要闭嘴干活），
 * 但没有任何一句告诉模型**先判断再选**。她于是两头取中间：闲聊里带工整的汇报腔，
 * 干活时又飘出人设旁白。
 *
 * 只出现在「每轮开始·第一条」和「重启续上·第一条」这两处（都是 context 消息，
 * 界面不画、不进历史）。插话那条路**不许**塞 —— 主人正说着话，别拿这种框架打断她。
 */
const TURN_MODE_HINT = '【判断当前是在闲聊还是在工作，然后再按底线的【闲聊时】与【工作时】要求做】';

function appendLiveCache(live, ev) {
  const out = appendLiveCacheRaw(live, ev);
  /**
   * 【2026-11-27 加·B1-4 首字延迟 / 整轮耗时】
   *
   * 这里是**所有**直播事件的唯一漏斗，所以量在最准：
   *   · firstTextMs：本轮开工（live.startedAt）→ 第一段有字的正文，主人感受到的「她在想」就是这段；
   *   · totalMs：开工 → 轮末（done/aborted/error），整轮多久；
   *   · 一条轮只记一次（_latencyLogged 防重复）。
   * 只写 .state/harness-metrics.jsonl，不产生任何界面事件（静默不变）。
   */
  try {
    if (live && ev) {
      const _t0 = Number(live.startedAt) || 0;
      if (!live.firstTextMs && ev.type === 'text' && String(ev.text || '').trim() && _t0 > 0) {
        live.firstTextMs = Math.max(0, Date.now() - _t0);
      }
      if (!live._latencyLogged && (ev.type === 'done' || ev.type === 'aborted' || ev.type === 'error') && _t0 > 0) {
        live._latencyLogged = true;
        noteTurnLatency({
          sessionId: String(live.sessionId || ''),
          firstTextMs: Number(live.firstTextMs) || 0,
          totalMs: Math.max(0, Date.now() - _t0),
          outcome: String(ev.type),
        });
      }
    }
  } catch { /* 打点失败绝不影响直播推流 */ }
  try {
    if (out && live && live.sessionId) journalLiveEvent(live.sessionId, live, out);
  } catch { /* 落盘不影响这条事件本身 */ }
  return out;
}

/**
 * 开机：把「上次没跑完的那一轮」按日志重放回内存缓存。
 * 重放走 appendLiveCacheRaw（不写日志），所以 items 的形状跟在线时一模一样。
 */
function restoreLiveLogsFromDisk() {
  let n = 0;
  try { diagLog('live-restore', 'enter dir=' + LIVE_DIR); } catch {}
  try {
    if (!__liveExists(LIVE_DIR)) { try { diagLog('live-restore', 'no-dir'); } catch {} return 0; }
    const now = Date.now();
    for (const f of readdirSync(LIVE_DIR)) {
      if (!f.endsWith('.jsonl')) continue;
      const abs = join(LIVE_DIR, f);
      try {
        const lines = __diagRead(abs, 'utf8').split('\n').filter(Boolean);
        if (!lines.length) { try { __fsUnlinkSync(abs); } catch {} continue; }
        let head = null;
        const evs = [];
        for (const ln of lines) {
          let o = null;
          try { o = JSON.parse(ln); } catch { continue; }
          if (o && o.k === 'head') { head = o; continue; }
          if (o && o.k === 'ev' && o.ev) evs.push(o.ev);
        }
        const sid = String((head && head.sid) || f.replace(/\.jsonl$/, ''));
        const startedAt = Number(head && head.startedAt) || 0;
        if (!isSessionId(sid) || !startedAt || now - startedAt > LIVE_FILE_KEEP_MS || !evs.length) {
          try { __fsUnlinkSync(abs); } catch {}
          continue;
        }
        /* 已经收进历史了就别再画一遍：历史里最后一条比这一轮开始还晚 */
        const sess = (() => { try { return getSession(sid); } catch { return null; } })();
        const msgs = sess && Array.isArray(sess.messages) ? sess.messages : [];
        let lastAt = 0;
        for (let i = msgs.length - 1; i >= 0; i--) {
          const at = Number(msgs[i] && msgs[i].at);
          if (at > lastAt) lastAt = at;
        }
        if (lastAt >= startedAt) {
          /* 【2026-11-15 修·「已进历史」判得太宽，会把没收尾的那轮柜子误删】
           *  原判据：盘上任何一条消息的 at >= startedAt 就删日志。
           *  可轮**中途**也有会写盘的时刻（压缩落地 onCompressed、worker 递文件
           *  stashFile、插话被取走后跟着落地）—— 那几条消息的 at 同样 >= startedAt，
           *  但这一轮根本没跑完、最终回复还没收进历史。这时硬杀/重启，
           *  日志一删，柜子里那排工具卡就凭空消失（主人报「重启后正在跑的柜子没了」
           *  在插话场景下的一种复发）。
           *  收紧：只有「尾巴长得像真收尾」（最后一条是 assistant、有正文、没挂工具）
           *  才认「已进历史」删日志；尾巴是 tool / 空壳 / user，都算断在半路，
           *  照旧把日志重放回内存，柜子长回来。跟 restoreDraftHalfTurn 的
           *  tailFinished 判据同一套口径。 */
          const _lm = msgs.length ? msgs[msgs.length - 1] : null;
          const _lmFinished = !!(_lm && _lm.role === 'assistant'
            && String(_lm.content ?? '').trim().length
            && !(Array.isArray(_lm.tool_calls) && _lm.tool_calls.length));
          if (_lmFinished) {
            try { diagLog('live-restore-skip', f + ' 已进历史'); } catch {} try { __fsUnlinkSync(abs); } catch {} continue;
          }
          try { diagLog('live-restore-keep', f + ' 盘上有新消息但尾巴没收尾，柜子照旧恢复'); } catch {}
        }
        if (liveLogs.has(sid)) { try { diagLog('live-restore-skip', f + ' 内存已有'); } catch {} continue; }
        const live2 = { sessionId: sid, events: [], items: [], startedAt, done: false, _restored: true };
        for (const ev2 of evs) {
          try { appendLiveCacheRaw(live2, ev2); } catch {}
        }
        if (!live2.items.length) { try { __fsUnlinkSync(abs); } catch {} continue; }
        /* 接着往同一个日志追加，别再起一个新头 */
        liveJournalHeads.add(live2);
        liveLogs.set(sid, live2);
        n++;
      } catch (e2) { try { diagLog('live-restore-err', f + ' ' + String((e2 && e2.message) || e2)); } catch {} }
    }
  } catch (e) { try { diagLog('live-restore', 'failed ' + String((e && e.message) || e)); } catch {} }
  try { diagLog('live-restore', 'done n=' + n); } catch {}
  return n;
}

function summarizeLiveLog(live) {
  if (!live || live._summarized) return;
  /* 这一轮已经收进历史了，实时日志就不用留了（留着会和历史画两遍） */
  try { if (live.sessionId) dropLiveJournal(live.sessionId, live); } catch {}
  live._summarized = true;
  const events = Array.isArray(live.events) ? live.events : [];
  const items = Array.isArray(live.items) ? live.items : [];
  live.summary = {
    turnId: Number(live.startedAt) || 0,
    startedAt: Number(live.startedAt) || 0,
    endedAt: Number(live.endedAt) || 0,
    eventCount: events.length,
    itemCount: items.length,
    textLen: items.reduce((n, it) => n + ((it && it.k === 'text') ? String(it.t || '').length : 0), 0),
    hasError: events.some((e) => e && (e.type === 'error' || e.type === 'aborted')),
  };
  live.events = [];
  live.items = [];
  /* rev 照常 +1：/api/chat/live 的游标语义（nextSince）不因清扫而错位 */
  live.rev = (typeof live.rev === 'number' ? live.rev : 0) + 1;
}

/** 惰性清扫：把 done 超过 10 分钟的缓存清成摘要。便宜（Map 通常只有几条），随处可调。 */
function sweepLiveLogs() {
  const now = Date.now();
  for (const live of liveLogs.values()) {
    if (live && live.done && !live._summarized
      && Number(live.endedAt) > 0 && now - Number(live.endedAt) > LIVE_RETAIN_MS) {
      summarizeLiveLog(live);
    }
  }
}

/**
 * 【2026-11-10 D1·会话列表增量协议】
 *
 * 病根：/api/sessions 每次都 listSessions() —— 把每个会话文件**整个读出来**解析一遍
 * （四十多个会话 × 每个几百 KB），前端列表轮询一次就是一轮全量 IO。
 *
 * 改法：先算一个**便宜**的指纹（只 readdir + stat 会话文件，不读内容）：
 *   会话集拓扑（哪些文件在）+ 每会话文件 mtime/size（内容一变 mtime 必变，消息数/标题跟着变）
 *   + 在跑集合（哪些会话正有轮次在跑）+ 智能体卡/设置文件 mtime（列表里的 agentId/crew 依赖它们）
 *   + 最近会话 id（_last.json 切换会话就变）。
 *
 * 指纹没变 → 绝不重算 sessions 数组：
 *   · 客户端带了 ?rev= 且等于当前指纹 → 轻量响应 { rev, unchanged:true, lastSessionId }，
 *     不带 sessions 数组（304 语义）；
 *   · 客户端没带 rev（老前端 / 首拉）→ 直接回缓存的上一份完整 payload，listSessions 一次都不跑。
 * 指纹变了 → 照常全量计算，并把结果连同指纹一起缓存。
 *
 * 向后兼容：rev / unchanged 是新增字段，老前端不认识也不会读 —— 没带 rev 的请求
 * 拿到的 sessions / lastSessionId 跟以前一模一样。
 */
const SESSIONS_DIR_FINGERPRINT = join(config.dataDir, '.state', 'sessions');
/** 上一份完整响应的缓存：{ fp, payload }。指纹变了才重建。 */
let __sessionsCache = { fp: '', payload: null };

/* 【2026-11-11 会话置顶】pin 表：.state/sessions/_pins.json，内容 { <sessionId>: pinnedAt }。
 * 为什么单独一张表、不写进 sessions/<id>.json：
 *  ① 列表投影（sessions-core 的 listItemAsync）是刚做完性能优化的固定形状，不该为一个小字段重开；
 *  ② 文件名以下划线开头 —— listableNames 和 sessionsFingerprint 的目录扫描本来就跳过它，
 *     置顶/撤顶不会惊动列表指纹，前端在 pin 的响应里自己先更新、不用等列表重算。 */
let __pinsCache = null;
function loadPins() {
  if (__pinsCache) return __pinsCache;
  try {
    const raw = JSON.parse(__rotRead(join(SESSIONS_DIR_FINGERPRINT, '_pins.json'), 'utf8'));
    __pinsCache = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  } catch { __pinsCache = {}; }
  return __pinsCache;
}
function savePins(pins) {
  __pinsCache = pins;
  try {
    writeFileAtomic(join(SESSIONS_DIR_FINGERPRINT, '_pins.json'), JSON.stringify(pins));
  } catch (e) { console.warn('[pins] 存不上：', String(e?.message ?? e)); }
}

function sessionsFingerprint() {
  const parts = [];
  try {
    const names = readdirSync(SESSIONS_DIR_FINGERPRINT);
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      if (name.startsWith('_') || name.startsWith('.')) continue;
      try {
        const st = statSync(join(SESSIONS_DIR_FINGERPRINT, name));
        parts.push(name + ':' + st.mtimeMs + ':' + st.size);
      } catch { /* stat 的那一刻刚好被删了：文件集变化本身就该反映在指纹里 */ }
    }
    parts.sort();
  } catch { /* 目录还不存在：空列表也算一个稳定状态 */ }
  /* 在跑集合：轮次开跑 / 收尾都会改变它 */
  try {
    const running = [];
    for (const [id, t] of runningTurns.entries()) {
      if (t && t.ac && t.ac.signal && t.ac.signal.aborted) continue;
      running.push(id);
    }
    parts.push('running=' + running.sort().join(','));
  } catch {}
  /* 列表里的 agentId / crew / agentName 依赖智能体卡和设置（开没开、谁排前面） */
  for (const f of ['agents.json', 'settings.json']) {
    try {
      const st = statSync(join(config.dataDir, '.state', f));
      parts.push(f + ':' + st.mtimeMs + ':' + st.size);
    } catch { parts.push(f + ':absent'); }
  }
  /* 最近会话：切会话不改会话文件，但它属于列表响应 */
  try { parts.push('last=' + String(getLastSessionId() || '')); } catch {}
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);
}

/**
 * 【2026-11-02 · 快照合成】把这一轮的事件流压成「屏幕上该有什么」的一张清单。
 *
 * 为什么要这个东西：
 *  原来前端是「拿一堆增量碎片、边收边拼」，拼的人有七八拨（renderTurns / paintLiveEvents /
 *  followLive / 流式 / replayInFlight），各记各的账。谁记错一次，屏幕就是重复、丢字、串会话。
 *  现在服务端直接给出「这一轮现在长什么样」的一份完整清单，前端照着画就行 ——
 *  画一百次结果一样（幂等），账本也就不需要存在了。
 *
 * 输出：
 *  { k:'text',  t }            正文（相邻 text 已合并成一条）
 *  { k:'think', t }            思考块
 *  { k:'tool',  id,name,args,status:'run'|'ok'|'err', output }
 *  { k:'say',   who, t }       别人说的话（小鲸 / 别的助手）
 *  { k:'note',  t }            系统提示（不进正文）
 *
 * 顺序就是事件原本的顺序（tool 与文字交错也照实排）。
 */
/* 【2026-12-25 主人报·两张一模一样的图堆在这轮回复最下面】去重的第二把尺：按文件内容。
 * 旧的 key（outbox 文件名）来自 sha1(path:mtime) —— 两次 generate_image 产出相同字节、
 * 却各落在自己时间戳的路径上（或同一张图另存了一份），key 就不同，两张卡并排留下来。
 * 这里按内容 sha1 前 16 位再认一次：同一份字节只留最新一张。
 * 只算 64MB 以内的普通文件；读不到 / 太大 → 返回 ''（退回按 key 去重，不误伤）。 */
const _FILE_SIG_CACHE = new Map();
function fileSigOf(p) {
  const path = String(p || '');
  if (!path) return '';
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size <= 0 || st.size > 64 * 1024 * 1024) return '';
    const ck = path + '\n' + st.size + '\n' + st.mtimeMs;
    const hit = _FILE_SIG_CACHE.get(ck);
    if (hit !== undefined) return hit;
    if (_FILE_SIG_CACHE.size > 1024) _FILE_SIG_CACHE.clear();
    const sig = createHash('sha1').update(pvReadFileSync(path)).digest('hex').slice(0, 16);
    _FILE_SIG_CACHE.set(ck, sig);
    return sig;
  } catch { return ''; }
}
/** 两条「发出的文件」是不是同一份：outbox key 相同，或文件内容签名相同 */
function sameSentFile(a, b) {
  if (!a || !b) return false;
  const ak = String(a.key || ''), bk = String(b.key || '');
  if (ak && bk && ak === bk) return true;
  const as = String(a.sig || '') || fileSigOf(a.path);
  const bs = String(b.sig || '') || fileSigOf(b.path);
  return !!(as && bs && as === bs);
}

/* 直播直接将每个原始事件投影到 items，不受 events 压薄影响。
 * 没有现成清单时才从 events 重放；两条入口共用此处的分段与条目更新规则。 */
function appendLiveItem(items, ev) {
  if (!items || !ev || !ev.type) return;
  /* 排队轮会复用现有清单。轮末用不可枚举属性封口，避免跨轮拼接正文；
   * rate_limited 属于同一轮的重试，照常接着写。 */
  if (ev.type === 'done' || ev.type === 'aborted' || ev.type === 'error') {
    /* 【2026-11-27 恢复】封口要钉在**最近那条正文**上，别只钉「最后一条」。
     * 以前最后一条不是 text（比如收尾前还想了两句 → think）就 break，等于没封 ——
     * 下一轮开头那句话于是并进了上一轮的收尾里（跨轮粘连）。 */
    /* 【2026-11-27 修·两种轮末语义不一样】
     *   · done（这一轮真结束了）—— 封口钉在**最近那条正文**上：收尾前可能还夹着 think，
     *     不往后找就会漏封，下一轮开头那句并进上一轮（cross-turn 粘连）；
     *   · aborted / error（这一轮被打断）—— 只封「最后一条就是正文」的情形：
     *     被打断时后面还挂着 think 的，那句正文本来就没说完，不封（否则续写的半句被劈成两个气泡）。 */
    if (ev.type === 'done') {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (!it || it.k !== 'text') continue;
        try { Object.defineProperty(it, '__segEnd', { value: true, enumerable: false, configurable: true }); } catch { it.__segEnd = true; }
        break;
      }
    } else {
      const p = items.length ? items[items.length - 1] : null;
      if (p && p.k === 'text') {
        try { Object.defineProperty(p, '__segEnd', { value: true, enumerable: false, configurable: true }); } catch { p.__segEnd = true; }
      }
    }
    return;
  }
  const last = () => (items.length ? items[items.length - 1] : null);
  const lastOf = (k) => { for (let i = items.length - 1; i >= 0; i--) if (items[i].k === k) return items[i]; return null; };
  if (ev.type === 'text') {
    const t = String(ev.text || '');
    if (ev.notice) { if (t) items.push({ k: 'note', t }); return; }
    /* 【2026-11-27 恢复·think 里有空行 = 断开】她一句思考里出现空行，代表「这段想完了」，
     * 后面这句是新段落 —— 不许并回前一段（不然屏幕上就是「（A）（B）」粘成一条）。 */
    const _break = items.__break === true;
    if (_break) items.__break = false;
    const p = last();
    if (p && p.k === 'text' && !p.__segEnd && !_break) { p.t += t; return; }
    /* 【2026-11-14 修·正文被思考切成两段】last() 是 think 时，
     * 说明这段话被思考块隔开了 → 往前找那条 text 并把新字**并回去**。
     * 规则：**只有 think 透明** —— 遇到别的（工具卡 / note / worker / whale）就停，
     * 那是真的分段线，不许跨过去合并。
     * （原来这里直接 push 一条新 text → 屏幕上同一句话变成两个气泡。） */
    if (p && p.k === 'think' && !p.__segEnd && !_break) {
      for (let i = items.length - 2; i >= 0; i--) {
        const x = items[i];
        if (!x) break;
        if (x.k === 'think') continue;             // 思考是透明的，继续往前
        if (x.k === 'text') {
          if (x.__segEnd) break;                  // 上一轮已封口 → 另一轮，另起一段
          x.t += t; return;
        }
        break;                                    // 别的（工具卡/note/worker）= 真分段线
      }
    }
    /* 【2026-11-10 修·空气泡（A6）】源头不落空 text：内容还是空就先不建条目，
     * 等真有字了再建 —— 不然 F5 之后屏幕会比清单多一个空气泡。 */
    if (!t) return;
    items.push({ k: 'text', t });
  } else if (ev.type === 'reasoning') {
    const t = String(ev.text || '');
    const p = last();
    if (p && p.k === 'think') p.t += t;
    else items.push({ k: 'think', t });
    /* 【2026-11-27 恢复】思考里出现空行 → 下一段正文另起一条（判据就在这里，别删）。 */
    if (/\n\s*\n/.test(t)) items.__break = true;
  } else if (ev.type === 'tool_start') {
    /* 【2026-11-11 加】startedAt 从事件上读（agent 发 tool_start 时带 ts）——
     * 前端工具卡「正在跑 · Xs」的动态耗时靠它。旧事件没带就是 0，前端不画耗时。 */
    /* 【2026-12-30 #825/#824 P0-1 展示与历史分离】
     * `process` 只作「后面紧跟工具调用」的数据语义标记保留，不再代表默认隐藏。
     * 显隐统一由前端显式「闭嘴开关」isQuietProcessEnabled() 决定（默认关 = 正常气泡显示）；
     * 开关随时可切，直播条目无需回写标记也能立即按新档显隐。 */
    {
      const pv = last();
      if (pv && pv.k === 'text') pv.process = true;
    }
    items.push({ k: 'tool', id: String(ev.id || ''), name: String(ev.name || ''), args: String(ev.args || ''), status: 'run', output: '', startedAt: Number(ev.ts) || 0 });
  } else if (ev.type === 'tool_end') {
    const id = String(ev.id || '');
    /**
     * 【2026-11-11 修·主人报「读完了柜子里还是两张【正在读文件】+ 两张【已完成】」】
     *
     * 病根：这里原来只看**最后一张**工具卡（lastOf('tool')），拿它的 id 去比。
     * 可模型一步里常常**并行调好几个工具**（两个 read_file 一起读），事件顺序是：
     *     tool_start A → tool_start B → tool_end A → tool_end B
     * 于是：
     *     tool_end A 时「最后一张」是 B，id 对不上 → 新 push 一条 A(完成)
     *     tool_end B 时「最后一张」是刚 push 的 A(完成)，又对不上 → 再 push 一条 B(完成)
     * 结果清单里 4 条：A(正在跑) B(正在跑) A(完成) B(完成) ——
     * 屏幕上就是主人截到的那一幕：两个永远转圈的「正在读文件」+ 两个「完成」。
     *
     * 修法：按 id 往回找「还在跑的那一张」。找到就地把状态改成完成；
     * 找不到才退回原来的兜底（新 push 一条），保证老数据/没 id 的事件照旧能画。
     */
    let it = null;
    if (id) {
      /* 按 id 往回找**同 id 的那张卡**（不看它是不是已经完成：
       * 同一个 id 再来一次结束事件 = 补更新，依旧不算分段线） */
      for (let i = items.length - 1; i >= 0; i--) {
        const x = items[i];
        if (x && x.k === 'tool' && String(x.id || '') === id) { it = x; break; }
      }
    }
    if (!it) {
      const lb = lastOf('tool');
      if (lb && String(lb.id || '') === id) it = lb;
    }
    /* 【2026-11-27 恢复·工具耗时】优先用事件里带的 ms（agent 真算的那个）；
     * 老事件没有 ms 就按这张卡的 startedAt 现算 —— 至少直播时能出个数字。 */
    /* 【2026-11-27 修·不许自己编耗时】只用事件里带的 ms。
     * 以前 fallback 到 `Date.now() - startedAt`：
     *   ① 重放（从头算清单）时 Date.now() 是「现在」，同一批事件两次重算得到不同数字 → 增量/重放永远不等；
     *   ② 时间戳异常（startedAt 很小/未来）会算出天文数字，界面上「完成 · 1795754117 秒」。
     * 老事件没有 ms 就不画耗时（主人要的是「没有就别冒充」），不猜。 */
    const _ms = (() => {
      const fromEv = Number(ev.ms);
      return Number.isFinite(fromEv) && fromEv >= 0 ? fromEv : 0;
    })();
    if (it) { it.status = ev.ok ? 'ok' : 'err'; it.output = String(ev.output || ''); if (_ms > 0) it.ms = _ms; }
    else items.push({ k: 'tool', id, name: String(ev.name || ''), args: '', status: ev.ok ? 'ok' : 'err', output: String(ev.output || ''), startedAt: 0, ...(_ms > 0 ? { ms: _ms } : {}) });
  } else if (ev.type === 'whale' || ev.type === 'agent') {
    /* 【2026-11-10 修·空气泡（A6）】空 say 不落清单（源头不产生）。
     * 注意 whale_stream_start 的空占位**不在此列**（见下）：它是分段语义的一部分。 */
    const _t = String(ev.text || '');
    const _who = String(ev.who || '');
    if (_t) {
      /**
       * 【2026-11-10 主人报·小鲸的话说两遍（同一句挨着出现两条）】
       *
       * 她一句话在直播清单里实际走**两条事件**：
       *   whale_stream_start → 建一条空 say 占位
       *   whale_delta×N      → 把字拼在那条占位上
       *   whale_stream_finish → 占位补字（通常这时已经拼满了）
       *   whale              → **整句又来一遍**
       *
       * 最后这条原来无条件 push 一条新 say —— 于是清单里就有两条一模一样的。
       * 屏幕上是「小鲸把同一句话说两遍」，刷新前后都在（不是前端重画的锅）。
       *
       * 收口规矩：整句到达时，若最后一条就是同一个人的 say，
       *   · 内容完全相同 → 认成同一次发言，什么都不做（最多把占位补全）
       *   · 占位还空着   → 直接把整句填进去（占位本来就在等这句）
       *   · 占位已有别的内容（她被打断过、后面又接了一句）→ 那确实是新的一句，照常 push
       * 这样「流式 + 定稿整句」永远只落一条气泡，而真接着说的第二句不会被误吞。
       */
      const _lastSay = (() => {
        for (let i = items.length - 1; i >= 0; i--) if (items[i] && items[i].k === 'say') return items[i];
        return null;
      })();
      const _norm = (s) => String(s || '').replace(/\s+/g, '');
      if (_lastSay && _lastSay.who === _who) {
        if (!String(_lastSay.t || '').trim()) {
          _lastSay.t = _t;                       // 占位等着这句：填进去
        } else if (_norm(_lastSay.t) === _norm(_t)) {
          /* 同一句：已经拼满了，收口时把标点/空白对齐到定稿版本 */
          _lastSay.t = _t;
        } else if (_norm(_t).startsWith(_norm(_lastSay.t))) {
          /* 定稿比流式那份长（尾部补全）：以定稿为准，别留半句 */
          _lastSay.t = _t;
        } else {
          items.push({ k: 'say', who: _who, t: _t, spectator: ev.spectator === true });
        }
      } else {
        items.push({ k: 'say', who: _who, t: _t, spectator: ev.spectator === true });
      }
    }
  } else if (ev.type === 'whale_stream_start') {
    /* 【2026-11-10 A6 复核后保留】这条空 say 占位**必须留**：
     * 它是「小鲸开口了」的分段记号 —— 后面她插进来的 delta 字都拼在它身上，
     * 主智能体被打断前后两截话才能并回同一个气泡（parity 检查的 ①/⑤ 两案
     * 钉的就是这个：占位一删，一句话就被插话劈成两个气泡）。
     * 屏幕那半边的口径：items.js 对 say 与 text 对称滤空 —— 占位还没等到字
     * 就被 F5 / 对账撞上时，前端不画空气泡；两份实现（增量 / 从头重算）
     * 都带着同一个占位，清单仍然逐字相等。 */
    items.push({ k: 'say', who: String(ev.who || ''), t: '', spectator: ev.spectator === true });
  } else if (ev.type === 'whale_delta') {
    const who = String(ev.who || '');
    const it = lastOf('say');
    if (it && it.who === who) it.t += String(ev.text || '');
    else items.push({ k: 'say', who, t: String(ev.text || ''), spectator: ev.spectator === true });
  } else if (ev.type === 'whale_stream_finish') {
    const it = lastOf('say');
    const t = String(ev.text || '');
    if (it && !it.t && t) it.t = t;
  } else if (ev.type === 'steer') {
    /* 【2026-11-10 主人钦点·插话显示进对话流中间】
     *
     * 主人要的形态：她「消息1 → 工具」的时候插话发出去，
     * 插话就显示在**消息1 之后、消息2 之前**的对话流位置。
     *
     * 数据层早就对了（steer 进 inbox、agent loop 下一步取走当 user 消息），
     * 错的是屏幕：前端把插话画成乐观气泡，合并公式是「turns + pend + live」——
     * pend 排在 live **之后** = 屏幕最底，她后面说的话又跟在后面长，
     * 于是插话永远卡在最底下，轮末落盘重画才回到正确位置。
     *
     * 现在插话自己就是 live 清单里的**一条独立条目**（k:'user'），
     * 位置 = 事件真实发生的顺序 —— 分段线，绝不并进她正在说的那段正文。
     * 前端 liveToItems 认它、直出成主人气泡，乐观气泡那条路随之退役。 */
    const _t = String(ev.text || '');
    if (_t || (Array.isArray(ev.atts) && ev.atts.length)) {
      items.push({
        k: 'user',
        t: _t,
        steer: true,
        ts: Number(ev.ts) || 0,
        who: String(ev.who || ''),
        ...(Array.isArray(ev.atts) && ev.atts.length ? { atts: ev.atts } : {}),
        ...(ev.rewindId != null ? { rewindId: ev.rewindId } : {}),
      });
    }
  } else if (ev.type === 'sentfile' || ev.type === 'files') {
    /* 【2026-11-10 收编（A2）】她发的文件进清单 —— 前端不再自己画文件卡。
     *
     * 旧路是前端两条：attachFiles 往 .msg 塞 fileList、placeSentCard 往
     * .bubble.streaming 里塞卡片 —— 而那是 React 的 MdDiv，mdInto 每个
     * 流式 tick 都重写 innerHTML，谁挂进去谁下一个 tick 就没了
     * （审查实测「文件卡一闪就没」）。现在文件和工具卡一样是清单条目，
     * 屏幕由 FileCard 照它画。
     *
     * 折叠规则照工具卡的口径：同一份文件（key/path 相同）只留一条，
     * 重复的事件更新原条目、不新增；新文件 = 新条目 = 分段线
     * （appendLiveItem 这边 push 进 items 之后，正文拼接自然断开）。
     * flush / 分段规则本身一个字没动。 */
    const _list = ev.type === 'sentfile' ? [ev.file] : (Array.isArray(ev.items) ? ev.items : []);
    for (const _f of _list) {
      if (!_f || (!String(_f.path || '') && !String(_f.key || ''))) continue;
      const _fk = String(_f.key || _f.path || '');
      /* 【2026-12-25】同一份内容（字节相同）也算重复，见 fileSigOf */
      const _fsig = String(_f.sig || '') || fileSigOf(_f.path);
      let _dup = null;
      for (let _i = items.length - 1; _i >= 0; _i--) {
        const _cur = items[_i];
        if (_cur.k !== 'file') continue;
        if (_cur.fkey === _fk
          || (_fsig && (_cur.fsig === _fsig || fileSigOf(_cur.path) === _fsig))) { _dup = _cur; break; }
      }
      if (_dup) { items.splice(items.indexOf(_dup), 1); }  /* 【2026-11-15 主人定】重复发同一文件 → 移走旧卡，只留最新一张 */
      items.push({
        k: 'file',
        fkey: _fk,
        ...(_fsig ? { fsig: _fsig } : {}),
        name: String(_f.name || '文件'),
        size: Number(_f.size) || 0,
        kind: String(_f.kind || 'file'),
        path: String(_f.path || ''),
        dir: 'out',
      });
    }
  } else if (ev.type === 'worker') {
    /* 子任务卡按 wid 更新。只有首次加入清单才切断正在拼接的正文。 */
    const wid = String(ev.wid || '0');
    let it = null;
    for (let i = items.length - 1; i >= 0; i--) if (items[i].k === 'worker' && items[i].id === wid) { it = items[i]; break; }
    if (!it) { it = { k: 'worker', id: wid, name: String(ev.name || ''), status: 'run', steps: [], note: '', startedAt: 0, endedAt: 0 }; items.push(it); }
    if (ev.name) it.name = String(ev.name);
    if (ev.status) it.status = String(ev.status);
    if (ev.note) it.note = String(ev.note);
    /* 【2026-11-11 团队模式】耗时用的两个字段：start 事件带 startedAt（从那一刻算
     * 「· 2分13秒」），end 事件补 endedAt（收尾定格，跑着的由前端每秒现算）。 */
    if (ev.startedAt && !it.startedAt) it.startedAt = Number(ev.startedAt) || 0;
    /* 【2026-11-11 parity 修·时间戳必须来自事件本身】
     * 原来这里写 Date.now()，收尾那一刻「就地取钟」——
     * 而 buildLiveItems（刷新 / items 空时兜底）拿的是事件数组，没有这一刻可问，
     * 于是同一张 worker 卡：直播里有 endedAt，刷新后没有 → 两条路径的清单不逐字相等，
     * 刷新还会把「跑了多久」抹掉。改为读事件上的 endedAt（生产者收尾时打戳），
     * 两条路径读到同一个数；事件没带就留 0（前端 fmtDur 对 <=0 不显示，不崩）。 */
    if (ev.kind === 'end') it.endedAt = Number(ev.endedAt) || 0;
    const _st = String(ev.text || '').trim();
    /* 【2026-11-27 定】start 那句话也算卡片的第一步（check-worker-step-expand 明确要求
     * 「start + toolstep + 纯文本」三步都在，点开能看到她从头到尾干了什么）。 */
    if (_st && (ev.kind === 'step' || ev.kind === 'start' || ev.kind === 'mail')) {
      it.steps.push({ kind: String(ev.kind || 'step'), t: _st });
      /* 【2026-11-23 主人钦点·前端可见条数不设限】原来只留最后 40 步，
       * 子Agent 卡点开就是一小截。现在跟名册同口径（2000 是防爆上限，不是显示上限）。 */
      if (it.steps.length > 2000) it.steps.splice(0, it.steps.length - 2000);
    }
    /**
     * 【2026-11-26 加·主人报「子Agent 柜子里的工具调用不能展开」】
     *
     * 原来这里**只认 step / start / mail 三种带 text 的**，结构化那一步（toolstep）
     * 因为没有 text 直接被丢掉 —— 前端只剩纯文本流水，一个抽屉都点不开。
     *
     * 现在单开一支：推一个带 meta 的 step。字段名跟 task-mode 的 workersSnapshot
     * 完全一致（t/tool/title/args/output/ok/ms），历史与直播两条路渲染同一个组件。
     *
     * 为什么不再往 text 里塞一个字：几个 MB 的 output 塞进 `t` 会让
     * 「纯文本流水」那条路（日志 / watch_worker）跟着变肥，那是另一条职责。
     */
    if (ev.kind === 'toolstep' && ev.meta && typeof ev.meta === 'object') {
      const m = ev.meta;
      /* 【2026-12-30 柜子三类内容·①封顶】参数/输出按 task-mode 台账口径截断
       * （args 4000 / output 20000），超了带「已截断，原长 N 字」标 —— 直播路
       * 事件本身没人截（调用方直接塞），不封顶会把一条事件撑到几 MB。 */
      const _clipW = (v, n) => {
        const __t = String(v == null ? '' : v);
        return __t.length > n ? __t.slice(0, n) + '\n…（已截断，原长 ' + __t.length + ' 字）' : __t;
      };
      it.steps.push({
        kind: 'toolstep',
        t: String(m.title || m.name || ''),
        tool: String(m.name || ''),
        title: String(m.title || ''),
        args: _clipW(m.args, 4000),
        output: _clipW(m.output, 20000),
        ok: m.ok !== false,
        ms: Number(m.ms) || 0,
        round: Number(m.round) || 0,
      });
      if (it.steps.length > 2000) it.steps.splice(0, it.steps.length - 2000);
    }
    /**
     * 【2026-12-30 柜子三类内容·②过程正文 + ③思考链】
     *
     * delta（她过程中的正文）与 think（她的思考）都是「一圈一段」的结构化步，
     * 跟 toolstep 同级落进 steps：前端按 kind 画可展开抽屉（delta 标题「她说的话」、
     * think 标题「她的思考」默认收起）。段长封顶 20000，超了带「已截断」标 ——
     * 长汇报别把会话撑爆，跟 task-mode 里输出 20000 同一条线。
     * 形状（kind/t/text/truncated）与历史快照补齐段（_workers）逐字一致，两条路不分家。
     */
    if ((ev.kind === 'delta' || ev.kind === 'think') && _st) {
      const _raw = String(ev.text || '');
      const _trunc = _raw.length > 20000;
      it.steps.push({
        kind: String(ev.kind),
        t: _raw.slice(0, 20000) + (_trunc ? '\n…（已截断，原长 ' + _raw.length + ' 字）' : ''),
        text: _trunc ? _raw.slice(0, 20000) + '\n…（已截断，原长 ' + _raw.length + ' 字）' : _raw,
        truncated: _trunc,
      });
      if (it.steps.length > 2000) it.steps.splice(0, it.steps.length - 2000);
    }
    /* 【2026-12-30 思考链·无思考补句改前端渲染层】
     * 整趟没收到 think（上游不吐 reasoning）时，不在这里往 steps 里塞一步 ——
     * 那会污染 steps 计数（check-live-items-parity 钉死「步数=事件文本步数」，
     * end 本来不产生步）。补句改在前端 WorkerCard 渲染时按「无 think 步」现算显示，
     * 数据层零污染、文案不编造。见 WorkerCard.jsx 的「本轮无思考内容」。 */
  }
  /* 【2026-11-10 D7·file/sentfile 合成】由上面「收编（A2）」那个分支承担
   * （sentfile / files → k:'file'，字段 fkey/name/size/kind/path/dir，
   * 与 src-ui/FileCard.jsx、src-ui/items.js 同一口径）。这里不再重复落第二个
   * file 分支 —— 两份形状并存必然算出两份清单，parity 必红。 */
}

function buildLiveItems(events) {
  const items = [];
  if (Array.isArray(events)) {
    for (const event of events) appendLiveItem(items, event);
  }
  return items;
}

/** 一轮能缓存多少事件（防止超长轮次吃内存） */
const LIVE_MAX_EVENTS = 20000;
/** 【2026-11-02】超过这个数就自动压薄 —— 前端扛不住几千次 DOM 重排 */
const LIVE_SOFT_MAX = 600;
/**
 * 【2026-11-10 D5·封顶可感知】events 撞到 LIVE_MAX_EVENTS 之后，再进来的事件原本
 * 被**静默丢弃** —— 界面上后半段凭空消失，主人还以为是程序坏了。现在第一次封顶时
 * 向流内推一条 notice（前端有现成的 note 渲染路径，appendLiveItem 也认 notice text
 * → { k:'note' }），明说「细节省略了」，之后的事件才静默放行丢弃。
 */
const LIVE_CAP_NOTICE_TEXT = '本轮内容太多（超过 ' + LIVE_MAX_EVENTS + ' 条），后面的细节先省略了；事情还在照常做，结果不受影响。';

/**
 * 【2026-11-12 修·插话后她说话不渲染（主人报）】
 *
 * 这份缓存账（同类合并 / seq+rev 游标 / items 清单 / 封顶 notice / 压薄）
 * 原来整段内联在 /api/chat 主轮的 send 里，而排队轮（startQueuedTurn）的
 * send 只干一件事：live.events.push —— items 永远不进。
 *
 * 实测现场（/api/chat/live）：events 912 条在涨，items 冻在 1 条（主人的插话）。
 * 前端照 items 画 → 接续轮她说再多也全看不见。插话那一刻 lv.items=[] 被创建、
 * 主人那条 user 条目进去之后，就再也没人往里写第二个条目了。
 *
 * 抽成公共函数，主轮 / 排队轮两处共用，行为逐字节一致。
 * 返回值：真正进了缓存的那条事件（封顶时是 notice），静默丢弃时返回 null ——
 * 主轮的 SSE 据此决定写不写连接。
 */
function appendLiveCacheRaw(live, ev) {
  if (!live || !Array.isArray(live.events)) return null;
  try {
    if (!Array.isArray(live.items)) live.items = [];
    /* 同一轮里相邻的 reasoning/text 并进上一条（前端不吃增量、按 rev 拉
     * 全量快照重画，所以并没副作用；不并的话长回复几千条事件，压薄会丢正文）。 */
    const _sameKind = (ev && (ev.type === 'reasoning' || ev.type === 'text'))
      && !live.__capNoticed
      && live.events.length
      && live.events[live.events.length - 1]
      && live.events[live.events.length - 1].type === ev.type;
    if (_sameKind) {
      try { appendLiveItem(live.items, ev); } catch (e) {}
      const _last0 = live.events[live.events.length - 1];
      live.rev = (typeof live.rev === 'number' ? live.rev : 0) + 1;
      live.events[live.events.length - 1] = {
        ..._last0,
        text: String(_last0.text || '') + String(ev.text || ''),
        rev: live.rev,
      };
      /* 【2026-11-26 修·落盘那份 ev 从来没盖过编号】
       *
       * 实测 `smvwf26l5ap3c.jsonl`：ev 事件 57 条，**54 条没有 seq/rev**，
       * 其中 text 21/21 全无、reasoning 33/34 无 —— 而 peer_mail / tool_end 这些
       * 走「push 新事件」分支的，条条都有。差别就在这里：
       *
       *   journalLiveEvent 落盘写的是这个函数**返回的那个 ev**，
       *   而合并分支一直 `return ev`（原始 delta 对象），只把数组里那条补了 rev。
       *   于是落盘的每一条都是裸事件 —— 谁去读日志都会以为「这些事件拉不到增量」，
       *   我这次就被骗了一轮。**它不骗前端**：SSE 增量读的是内存 events 里的 rev，
       *   那条确实有。所以这是个「只骗后来人」的不自洽，但必须修 ——
       *   数据本身该自洽，别把排查成本留给下一个人。
       *
       * seq 跟被并进去那条同位置（它俩表达的是同一条累积事件），rev 用新的。
       */
      ev.seq = typeof _last0.seq === 'number' ? _last0.seq : live.events.length - 1;
      ev.rev = live.rev;
      return ev;
    }
    if (live.events.length < LIVE_MAX_EVENTS) {
      live.rev = (typeof live.rev === 'number' ? live.rev : 0) + 1;
      ev.seq = live.events.length;
      ev.rev = live.rev;
      live.events.push(ev);
      /* 【画面真身】清单只增不减 —— 压薄动的是 events 数组，动不了它 */
      try { appendLiveItem(live.items, ev); } catch (e) {}
      return ev;
    }
    if (!live.__capNoticed) {
      /* 封顶可感知：第一次封顶推一条 notice，之后的事件才静默丢弃 */
      live.__capNoticed = true;
      live.rev = (typeof live.rev === 'number' ? live.rev : 0) + 1;
      const _notice = {
        type: 'text',
        notice: true,
        text: LIVE_CAP_NOTICE_TEXT,
        at: Date.now(),
        seq: live.events.length,
        rev: live.rev,
      };
      live.events.push(_notice);
      try { appendLiveItem(live.items, _notice); } catch (e) {}
      ev = _notice;
    } else {
      return null;   // 已经提醒过了：后续事件静默丢弃，SSE 也不再发
    }
    /* ② 太长了就压薄：把相邻同类合并，实在还超就砍最老的 */
    if (live.events.length > LIVE_SOFT_MAX) {
      const _kept = [];
      for (const e of live.events) {
        const p = _kept[_kept.length - 1];
        // 同上：text 也合并（前端不按增量画了，内容变长没副作用；合并反而省条数、防压薄丢正文）
        if (p && e && p.type === e.type && (e.type === 'reasoning' || e.type === 'text')) {
          // seq/rev 一并带过去：压薄重组后 seq 会被重排，rev 保持单调（游标据此过滤）
          _kept[_kept.length - 1] = {
            ...p,
            text: String(p.text || '') + String(e.text || ''),
            seq: typeof p.seq === 'number' ? p.seq : 0,
            rev: Math.max(typeof p.rev === 'number' ? p.rev : 0, typeof e.rev === 'number' ? e.rev : 0),
          };
        } else _kept.push(e);
      }
      /* 砍的时候别一视同仁：tool_start/tool_end/done 这些是「骨架」，
       *  丢了界面就画不出【跑命令】这些块；reasoning/text 是血肉，可压。
       *  先按类型把 reasoning/text 合并到底，还超就只在它们里面砍。 */
      /* 留着每个事件的原始下标，压薄后按原始下标的先后重新排 ——
       * 事件本来就是按发生顺序进数组的，这才是真顺序。 */
      const _bones = _kept.map((e, i) => ({ e, i })).filter((x) => x.e && x.e.type !== 'reasoning' && x.e.type !== 'text');
      const _flesh = _kept.map((e, i) => ({ e, i })).filter((x) => x.e && (x.e.type === 'reasoning' || x.e.type === 'text'));
      /* 按字数额度留：谁都别整条消失，只把超长的那条按尾巴截短。
       * 优先保 reasoning（主人最想看的推理），再保 text。 */
      const _lenOf = (arr) => arr.reduce((n, x) => n + String((x.e && x.e.text) || '').length, 0);
      const _thinkLen = _lenOf(_flesh.filter((x) => x.e && x.e.type === 'reasoning'));
      const _sayLen = _lenOf(_flesh.filter((x) => x.e && x.e.type === 'text'));
      const _keepThink = Math.max(80000, Math.min(_thinkLen, 400000));
      const _keepSay = Math.max(40000, Math.min(_sayLen, 200000));
      const _cutByChars = (arr, cap) => {
        let left = cap;
        const out = [];
        for (let k = arr.length - 1; k >= 0; k--) {
          const it = arr[k];
          const t = String((it.e && it.e.text) || '');
          if (left <= 0) break;
          if (t.length <= left) { out.push(it); left -= t.length; }
          else { out.push({ ...it, e: { ...it.e, text: t.slice(-left) } }); left = 0; }
        }
        return out;
      };
      const _keptFlesh = [
        ..._cutByChars(_flesh.filter((x) => x.e && x.e.type === 'reasoning'), _keepThink),
        ..._cutByChars(_flesh.filter((x) => x.e && x.e.type === 'text'), _keepSay),
      ];
      const _merged = [..._keptFlesh, ..._bones].sort((a, b) => a.i - b.i).map((x) => x.e);
      live.events.length = 0;
      for (const e of _merged) { e.seq = live.events.length; live.events.push(e); }
    }
    return ev;
  } catch { return null; }
}

// In-flight turns: sessionId -> { ac: AbortController, done: Promise<void> }
// 插话要先 abort，再等这一轮真的收尾（历史写完盘）后才能把新话接上去。
const runningTurns = new Map();
/** 【2026-11-12】重启去重闸：sid -> 上次发起重启的时间戳。 */
const __restartGuard = new Map();

/** 小鲸中途插话的节流时间戳（每会话一个用不上，全局一个够了 —— 她一开口就是整个界面看得见）。 */
let lastWhaleTickAt = 0;
/*
 * 【同一会话，她同一时刻只许跑一趟】—— 2026-10-30 修重复
 *
 * 主人报：小鱼小鲸都启用时，同一句话她会答两遍。
 * 实测 whale-actions.log 20:45:30：两行「开始一次」时间完全相同 →
 * 两次都「结束一次：成」→ 各说了一句，会话里就成了两条一样的话。
 * 根因：whaleMaybeReply 有两处调用方（主流程收尾 / 让路分支），
 * 各自都判「这该她说了」，于是同一轮把她叫起来两遍。
 *
 * 这里按会话加一把短锁：她正在跑的时候，第二个进来的直接退出，
 * 不推流、不落盘、不花 token。锁在下面 finally 里放，抛了也会放。
 */
const __whaleRunning = new Map(); // sessionId -> { at }

/**
 * 【押后箱：她说的话等着补】
 *
 * 她开口比我这边登记轮次还早的时候（实测 17:36），runningTurns 里读不到
 * 我这一轮，押不进轮次对象。那就先放这儿，等下一轮收尾时一起补。
 * 键是会话 id，值里只放待补的消息。
 */
const whaleParkBox = new Map();

/**
 * 把旁路箱里押着的小鲸的话补写进会话，然后清空箱子。
 *
 * 【为什么要抽成函数（2026-10-27 修）】
 * 这段以前手写了两份（/api/chat 收尾一份、/api/chat 开跑一份），
 * 可 startQueuedTurn（插话接续轮）里**一份都没有**。
 *
 * 结果就是这条丢话路径：
 *   主轮收尾 → 箱子清空 → 小鲸这才把话押进箱子（她那条线比我慢）
 *   → 下一轮是**插话接续轮**（不是 /api/chat）→ 没人读箱子
 *   → 她的话一直躺在箱子里 → 重启就没了。
 * 主人报的「插话之后小鲸的话重启即失」就是这么来的。
 *
 * 现在统一走这一处，三个入口（chat 开跑 / chat 收尾 / 接续轮开跑）都调它，
 * 就再没有「没人读箱子」的窗口了。
 *
 * @returns {{n:number, before:number, after:number}} 补了几条
 */
/**
 * 【押着的条目补进历史 · 统一去重】2026-11-11 修主人报的「她回 3 句、后两句一模一样」
 *
 * 病根：小鲸的「并排插话」为防丢，同一个 rec 会**同时押在两个地方**
 * （`runningTurns` 的 reg 上、旁路 `whaleParkBox` 里 —— 见 1764/1776 那两行注释）。
 * 补写时必须把两边合起来看，否则丢话。但合起来之后**同一条会出现两份**：
 *
 *   parked = [...reg.whaleParked, ...box.whaleParked]   ← 同一对象两份引用
 *   for (const rec of parked) msgs.push(rec);           ← 没有去重 → 落两遍
 *
 * 实测证据：会话 smwa2p0lqyxjo.json 里最后两条 assistant 的 `_at` **完全相同**
 * （1794362877148），正文一字不差 —— 就是同一个对象被 push 了两次。
 *
 * `flushWhalePark()` 那条路径早就有这个去重（2026-10-27 修过一次），
 * 但收尾补写（:11423）和开跑补漏（:9149）两处是**直接 push 的**，漏了。
 * 现在三处统一走这里。
 *
 * 判据：`_at + 正文` 当键。同一次发言时间戳是同一个 `Date.now()`，
 * 换成两次真发言时间戳必然不同，所以这个键足够严，不会把真话吞掉。
 *
 * @param {Array} msgs   要补进去的 messages
 * @param {Array} parked 押着的条目（可能含重复引用）
 * @returns {number} 真正补进去的条数
 */
function pushParkedUnique(msgs, parked) {
  if (!Array.isArray(msgs) || !Array.isArray(parked) || !parked.length) return 0;
  const seen = new Set();
  for (const m of msgs) {
    if (m && m._whale) seen.add(String(m._at ?? '') + '|' + String(m.content ?? ''));
  }
  let n = 0;
  for (const rec of parked) {
    if (!rec) continue;
    const k = String(rec._at ?? '') + '|' + String(rec.content ?? '');
    if (seen.has(k)) continue;     // 已经在历史里、或本轮已补过
    seen.add(k);
    msgs.push(rec);
    n += 1;
  }
  return n;
}

function flushWhalePark(session, sessionId, tag = '') {
  const out = { n: 0, before: 0, after: 0 };
  try {
    const parked = [];
    const reg = runningTurns.get(sessionId);
    if (reg && Array.isArray(reg.whaleParked)) parked.push(...reg.whaleParked);
    const box = whaleParkBox.get(sessionId);
    if (box && Array.isArray(box.whaleParked)) parked.push(...box.whaleParked);
    if (!parked.length) {
      if (reg) reg.whaleParked = [];
      if (box) box.whaleParked = [];
      return out;
    }
    // 按时间排一下：她是并排跑的另一条线，塞进来的顺序不一定就是说的话的顺序
    parked.sort((a, b) => Number(a?._at ?? 0) - Number(b?._at ?? 0));
    const msgs = Array.isArray(session?.messages) ? session.messages : null;
    if (!msgs) {
      try { logWhaleAction((tag || '补写') + '失败：session.messages 不是数组'); } catch {}
      return out;
    }
    out.before = msgs.length;
    /**
     * 【去重】同一条消息可能既押在 reg 上也押在旁路箱里（两边都存才丢不了），
     * 补写时认 _at + 正文当键，已经进历史的就不再补第二遍。
     */
    const seen = new Set();
    for (const m of msgs) {
      if (m && m._whale) seen.add(String(m._at ?? '') + '|' + String(m.content ?? ''));
    }
    for (const rec of parked) {
      if (!rec) continue;
      /* 【2026-11-12 加·兜底闸】押着的记录若是裸空（没字、没文件、没工具调用），
       * 补写出去就是主人看到的那种「只剩时间戳的空气泡」。landWhaleSay 入口
       * 已经拦了，这里再挡一道 —— 旧版押进来的存量空记录也不能再往历史里漏。 */
      const _rc = String(rec.content ?? '').trim();
      const _rcHasStuff = (Array.isArray(rec._out) && rec._out.length)
        || (Array.isArray(rec.tool_calls) && rec.tool_calls.length);
      if (!_rc && !_rcHasStuff) { out.n++; continue; }  // 计进 n（确实消费掉了），但不落盘
      const k = String(rec._at ?? '') + '|' + String(rec.content ?? '');
      if (seen.has(k)) continue;
      seen.add(k);
      msgs.push(rec);
      out.n++;
    }
    out.after = msgs.length;
    let saved = 'ok';
    try { saveSession(session); } catch (e) { saved = '失败:' + String(e?.message ?? e).slice(0, 80); }
    try {
      logWhaleAction((tag || '补写') + '：' + out.before + ' → ' + out.after + '（+' + out.n + '），存盘' + saved);
    } catch {}
    if (reg) reg.whaleParked = [];
    if (box) box.whaleParked = [];
    return out;
  } catch (e) {
    try { logWhaleAction((tag || '补写') + '整段抛错：' + String(e?.message ?? e).slice(0, 120)); } catch {}
    return out;
  }
}

/**
 * 删会话前的两道闸。
 *
 * 一、**正在跑的那一轮不许删**——删掉之后 runAgent 收尾时会把历史写回一个已经进回收站的
 *     文件，等于当场复活一个「幽灵会话」，而界面那头已经不在列表里了。
 * 二、**当前活动会话不许删**——2026-10-26 出过一次：清测试残留时按「新建时间 + 消息少」筛，
 *     把刚被重启切成新文件的当前会话也筛进去了。那个会话进来才 6 条消息、标题还是「新会话」，
 *     长得跟测试残留一模一样。删了它，主人当场失忆。
 *
 * 所以这里不看「像不像测试」，只看「是不是活着的那一个」。判断权交给运行状态和 lastSessionId，
 * 不交给文件名、时间、大小这些看起来像的东西。
 */
function refuseDeleteReason(id) {
  // 只有「正在跑」才拦。当前会话不再拦 —— 2026-10-26 主人报「删除失败」，
  // 真因就是拿当前会话去删被这道闸 409 挡了，前端却只弹一句「删除失败」。
  // 删当前会话本来就是支持的：前端删完用 lastSessionId 自动切到别的会话，
  // 一个都不剩就新建一个（见 index.html 的单删分支）。
  if (runningTurns.has(id)) return '这个会话正在跑，等它跑完（或者点停止）再删';
  return '';
}

/**
 * 【2026-11-18 主人要求·空壳会话切走就扔】
 *
 * 原话：「新建会话后，除了开场白，该会话里智能体与用户都没发过消息，
 *        那么当用户切换到其他会话时自动删除那个新建的会话」。
 *
 * 干的就是：点「新会话」→ 屏幕上只有她那句开场白 → 主人转头去了别的会话 →
 * 这个会话已经没用了，别在左栏赖着（主人每次试一下都会留一个空壳，攒几十个）。
 *
 * 【为什么放在服务端 select 里】
 * 谁切走、前端怎么切、有没有别的客户端（QQ / 手机端）—— 全都走这一个口。
 * 放前端只有一个入口能生效，换个壳就漏。
 *
 * 判据本身在 `empty-shell.mjs` 的 judgeEmptyShell（纯函数，单独可测）；
 * 这里只负责把运行态（在跑 / 置顶 / 草稿）喂进去，然后真删。
 *
 * @param {string} keepId 马上要切过去的那个 —— 绝不删它
 * @returns {string|null} 真删掉的 id
 */
function dropIfEmptyShell(keepId) {
  const id = String(getLastSessionId() || '');
  if (!id || id === String(keepId || '')) return null;
  let sess = null;
  try { sess = getSession(id); } catch { return null; }
  if (!sess) return null;
  const ctx = {
    running: runningTurns.has(id),
    pinned: (() => { try { return Boolean(loadPins()[id]); } catch { return true; } })(),
    hasDraft: (() => { try { return Boolean(readDraft(id)); } catch { return true; } })(),
    isOpening: isOpeningMessage,
  };
  let verdict = { drop: false, why: '判不出来' };
  try { verdict = judgeEmptyShell(sess, ctx); } catch { return null; }
  if (!verdict.drop) return null;
  const why = refuseDeleteReason(id);
  if (why) return null;
  try {
    if (!deleteSession(id)) return null;
    /* 本子/worker/记账/人设/展开表/折叠存档 —— 清单只有一份，见 forgetEverythingAboutSession */
    forgetEverythingAboutSession(id);
    sessions.delete(id);
    try { diagLog('drop-empty-shell', id + ' → 切到 ' + String(keepId || '') + '（' + verdict.why + '）'); } catch {}
    return id;
  } catch { return null; }
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

/**
 * 【2026-11-11 加·askApproval 的挂起表】
 *
 * 危险动作弹窗问主人的那半条链路：工具里 ui-guard.askApproval 读 ctx.askApproval
 * （下面主聊天路由注入的），这里存「等主人点允许/不许」的 resolve 函数。
 * 前端点完 POST /api/ask-approval 带 requestId 来取。
 *
 * 【失败关闭】60 秒没等到答复算「不许」（超时 timer 在 askApproval 里）；
 * 路由这边取不到 resolve（已超时/已答复/重复点）就回 404，绝不补一次「当成功」。
 * 内存表，重启即清 —— 挂着的弹窗随进程消失，不会隔夜复活。
 */
const PENDING_ASKS = new Map();

/**
 * 【2026-11-18 加·审批通道的工厂函数】
 *
 * 原来这段逻辑**只写在主聊天路由那一处**（内联 27 行）。可全仓有 4 个地方
 * 会建工具上下文：主聊天、worker 派发、续跑、断流后恢复。只有第一处接了审批，
 * 另外三处 `askApproval` 是 undefined —— 而 cmd-guard 的规矩是「问不到就不动」。
 *
 * 于是那些路径上，任何危险命令都会被当场拦死，**主人连问都没被问**，
 * 她只会看到「主人没有点头」然后寸步难行，还查不出原因。
 *
 * 所以抽成这一个函数，四处共用：行为完全一致（60s 超时、abort、桌面通知），
 * 以后要改也只改这一处。
 *
 * @param {Function} send 往当前 SSE 推事件的函数
 * @param {Function} notifyDesktop 桌面通知（可空）
 * @param {AbortSignal} signal 这一轮的信号，掐了就算不许
 */
function makeAskApproval({ send, notifyDesktop, signal }) {
  return ({ toolName, reason, ruleId, approveScopes }) => new Promise((resolve) => {
    const requestId = 'ask_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    let settled = false;
    /* 批准记忆（批C）：答复可以带 scope（session/rule/forever）。finish 兼容两种入参：
     * 老前端只回 boolean；新前端回 { yes, scope }，scope 只认白名单，别的归 once。 */
    const finish = (ans, why) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      PENDING_ASKS.delete(requestId);
      const yes = ans === true || (ans && typeof ans === 'object' && ans.yes === true);
      const scopeRaw = ans && typeof ans === 'object' ? String(ans.scope || '') : '';
      const scope = scopeRaw === 'session' || scopeRaw === 'rule' || scopeRaw === 'forever' ? scopeRaw : 'once';
      try { console.log('[ask] ' + requestId + ' tool=' + toolName + ' -> ' + (yes ? '允许' : '不许') + '（' + why + (yes && scope !== 'once' ? '，记住：' + scope : '') + '）'); } catch {}
      resolve(yes ? { yes: true, scope } : false);
    };
    const timer = setTimeout(() => finish(false, '60s 超时'), 60000);
    PENDING_ASKS.set(requestId, finish);
    try { if (signal) signal.addEventListener('abort', () => finish(false, '本轮被掐'), { once: true }); } catch {}
    /* approveScopes/ruleId 透传给前端：前端据此决定确认框要不要给「记住」勾选框，
     * 以及勾选后回哪个 scope。没传 approveScopes 时前端不显示勾选框（老行为）。 */
    try { send({ type: 'ask_approval', toolName: String(toolName || ''), reason: String(reason || ''), requestId, ruleId: String(ruleId || ''), approveScopes: Array.isArray(approveScopes) ? approveScopes : [] }); }
    catch (e) { finish(false, 'send 失败：' + String(e?.message || e)); }
    try { if (notifyDesktop) notifyDesktop('ask-approval', '小鱼在等你确认', '她要动：' + String(toolName || '').slice(0, 40)); } catch {}
  });
}

/**
 * 前情能插在哪儿（只认「安全缝」）。
 *
 * 上游网关按 OpenAI 协议验形状，一条死规矩：
 *   assistant 带 tool_calls 之后，下一个非 tool 消息出现之前，**那批 tool 结果必须到齐**。
 * 往中间塞任何别的东西（包括我们自己的前情那条 user 消息），直接 400：
 *   Messages with role 'tool' must be a response to a preceding message with 'tool_calls'
 *
 * 干活鱼2 就是因为会话压过一次、开头变成
 *   system → 摘要 → assistant(tc) → tool → …
 * 前情又硬插在 2 号位，从此每轮必 400（10/27 一直躺到 10/30）。
 *
 * 这里从前往后找第一个「安全缝」：缝隙前面的消息里，所有 tool_calls 都已经有结果。
 * 找不到返回 -1，由调用方把前情挪去设定副本那一格。
 *
 * @param {Array} msgs 已经 wire 过、准备发给模型的副本
 * @returns {number} 可插入的下标；-1 = 没有安全缝
 */
function safePreludeSlot(msgs) {
  if (!Array.isArray(msgs) || msgs.length === 0) return 0;
  /** 还没拿到结果的 tool_call id */
  const pending = new Set();
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    // 先记账：这条要是「assistant 带 tool_calls」，插在它前面就已经晚了
    const opensToolCalls = !!(m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length);
    // 缝：前面没欠账、当前这条也不是工具调用的开头 → 可以插（0 号位是 system，至少从 1 号开始）
    if (!pending.size && !opensToolCalls && i >= 1) return i;
    if (opensToolCalls) {
      for (const tc of m.tool_calls) if (tc && tc.id) pending.add(tc.id);
      continue;
    }
    if (m && m.role === 'tool') {
      pending.delete(m.tool_call_id);
      continue;
    }
    // 不是 tool 也不是 assistant(tc)，但前面还欠着结果 —— 历史本身已经坏了
    // （repairHistory 会去修，这里只管别把前情也塞进去），继续往后找。
  }
  // 一轮都没还清（比如最后一条 assistant 带 tool_calls、后面还没结果）：没有安全缝
  return pending.size ? -1 : msgs.length;
}

async function body(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

/**
 * 收原始字节（导入音乐用）。
 *
 * 跟 body() 的区别：这个不解析 JSON，直接把请求体攒成 Buffer。
 * 加了上限，免得有人误传一个 2GB 的文件把内存吃光。
 */
async function bodyBuffer(req, limit = 64 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      throw Object.assign(new Error(`文件太大了（超过 ${Math.round(limit / 1024 / 1024)} MB）`), { status: 413 });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** 导出文件名里用的时间戳：20261023-034512 */
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 这一轮**真正**用的是哪个模型（真名，不是主人起的外号）。
 *
 * 为什么要单独一个函数：请求实际走的是 llm.mjs 的 `endpointForForSession(sessionId) ?? activeEndpoint()`
 * ——会话左上角选过模型就用那个，没选才用全局默认。
 * 而 /api/chat 开头的 `ep` 是 `activeEndpoint()`，只是全局默认那一份。
 * 以前 done 事件直接报 `ep.model`，会话里换过模型时前端就按错的那家算钱（价差能到十倍）。
 * 这里按同样的优先级重算一遍，保证「算钱用的模型」= 「真正发请求的模型」。
 */
function modelUsedThisTurn(sessionId) {
  try {
    const ov = getOverride(sessionId);
    if (ov && ov.modelId) {
      const picked = endpointFor(ov.modelId);
      if (picked && picked.model) return picked.model;
    }
  } catch {
    // 会话配置读不到就回落到全局默认，绝不能因为算钱把这一轮搞挂
  }
  try {
    return activeEndpoint().model;
  } catch {
    return '';
  }
}

/**
 * 【2026-11-11 加·桌面通知】主人场景：一轮活跑十分钟，切去干别的就不知道跑完了；
 * 卡在「等主人点头」时更是干等。触发点只有两处：turn done / ask_approval。
 *
 * 只喊话，不干活：Electron 里主进程往 globalThis.__xiaoyuNotify 挂了真实现
 * （跟 __xiaoyuRelaunch / __xiaoyuBrowser 同一套规矩）；浏览器直开（node src/server.mjs）
 * 时没人挂 —— typeof 不是 function 就静默跳过，绝不报错。
 * 正文只放「哪回事 + 哪个会话」，**不带会话内容全文**（通知中心别人看得见）。
 */
function notifyDesktop(kind, title, body) {
  try {
    const fn = globalThis.__xiaoyuNotify;
    if (typeof fn !== 'function') return;
    fn({ kind: String(kind || ''), title: String(title || ''), body: String(body || '') });
  } catch { /* 通知失败不影响这一轮 */ }
}

/**
 * 新建会话时垫在历史最前面那几条。
 *
 * 一般就是一条 system（人设 + 规矩）。**专业模式下系统提示是空串，那就一条都别放** ——
 * 空的 system 发出去有的网关会 400，留在盘里也只是个占位的空壳。
 * 关掉专业模式之后，runAgent 的 refreshSystem 会在这一轮开头把 system 补回来。
 */
function sysSeed(sessionId) {
  const text = systemPrompt(sessionId);
  return text ? [{ role: 'system', content: text }] : [];
}

/**
 * 把开场那一轮的结果落到会话里，并让它对后面这一轮「算数」。
 *
 * @param {object} session 会话
 * @param {object} openingUser 开场用的那条 user（模型输出暂存在它的 _got 上）
 * @param {object[]} [wire] 这一轮要发给模型的数组；给了就把开场两条插进去
 *                           （不给就是新建时后台跑，那时候还没有 wire）
 */
function applyOpening(session, openingUser, wire) {
  const text = String(openingUser && openingUser._got ? openingUser._got : '').trim();
  if (openingUser) delete openingUser._got;
  if (!text) {
    // 一个字都没说出来：把占位那条摘掉，别留个空 user 在历史里
    const at = session.messages.indexOf(openingUser);
    if (at >= 0) session.messages.splice(at, 1);
    if (wire) {
      const wat = wire.indexOf(openingUser);
      if (wat >= 0) wire.splice(wat, 1);
    }
    markOpened(session.id);
    delete session._openingUser;
    return false;
  }
  finishOpening(session, openingUser, text);
  if (wire) {
    // 开场那两条必须出现在这一轮发给模型的数组里，不然模型看不到自己刚说过的话。
    // 插的是 history 里的那一条对象（不是副本）——commitWireBack 只接
    // 「session.messages 里没有的新对象」，对象一致才不会重复接一次。
    const idx = session.messages.indexOf(openingUser);
    const reply = idx >= 0 ? session.messages[idx + 1] : null;
    const at = wire.indexOf(openingUser);
    if (at >= 0 && reply && wire[at + 1] !== reply) wire.splice(at + 1, 0, reply);
  }
  delete session._openingUser;
  return true;
}

/**
 * 新建会话时把开场那两轮接进历史。
 *
 * 主人要的是「新建那一瞬间就已经历过第一轮」。以前是让模型现场编开场白，
 * 每次都不一样；主人 2026-10-23 给了定稿（`D:\小鱼\第一轮对话` 里那个新会话的
 * 前两条），改成写死 —— 所以现在不需要跑模型、不需要等，建完立刻就有这两条。
 *
 * 保留 async 签名：调用方是 fire-and-forget 的 .catch()，改成同步会炸它。
 */
/**
 * 【开场白到底该不该垫 —— 2026-10-28 主人要求】
 *
 * 主人原话：「切换身份当前身份非主人时，自动禁用开场白，切换主人身份时启用开场白」。
 *
 * 为什么这条必须做：开场白那两句是「主人：在吗 / 小鱼：主人你可算来了」——
 * 它是一段**已经把主人写死在里面**的前情。披着小鱼或小鲸的身份说话时，
 * 这段前情会先把「对面是主人」这个事实钉进历史，后面再怎么补身份提示词
 * 都是在这块已经干了的底色上刷漆，刷不白。她照着开场白喊一声「主人」，
 * 主人那边看到的就是「我明明换了身份，她还知道我是主人」。
 *
 * 所以这不是可选的美化，是身份功能能不能成立的前置条件。
 *
 * @returns {{ ok: boolean, why: string }}
 */
function openingAllowed(sessionId = null) {
  // 2026-10-29：功能页那个全局开关撤了，改成「这张卡的开场白填了没有」。
  // 小鲸默认空着 —— 她不是会话里开场的那个人，自然什么都不垫。
  if (!openingEnabled(cardIdOf(sessionId))) return { ok: false, why: '这张卡没填开场白' };
  // 这一轮说话的不是主人 → 开场白里那句「主人」就成了假话的前情。
  // identityOn() 关掉时 currentIdentityId 仍可能返回 fish，但那时身份功能整个失效，
  // 一切按主人算（见 identity.mjs 的 identityOn 注释），所以这里也要跟着让路。
  if (identityOn()) {
    const me = currentIdentity(sessionId);
    if (me && me.id !== 'owner') return { ok: false, why: `当前身份是「${me.name}」，开场白里那句「主人」会先把她钉错` };
  }
  return { ok: true, why: '' };
}

/**
 * 这个会话用的是哪张智能体卡（没绑就是小鱼）。
 *
 * 开场白、人设、模型现在都跟着卡走，所以凡是要「按卡办事」的地方都用这一个。
 */
function cardIdOf(sessionId) {
  try {
    return sessionAgentId(sessionId) || AGENT_XIAOYU;
  } catch {
    return AGENT_XIAOYU;
  }
}

/**
 * 【2026-11-12 主人定】本会话「屋里的人」的名字全表（主智能体 + 排队接话的，含静音的）。
 *
 * 用途：旁观者冲突闸 —— 同一个人不能一边在屋里干活一边站在旁边旁观。
 * 主人原话：「如果提前勾选了旁观者模式里的某个智能体，后续再在屋里的人加上
 * 这个同名智能体后，是否能做到禁用旁观者里的这个？」—— 能，就在这儿。
 * 注意要「静音也算」：人在屋里就占了这个身份，静音只是暂时不接话，
 * 拿他当旁观者照样会出现「他自己回答自己点评」的怪象。
 */
function residentNamesOf(sessionId) {
  const out = new Set();
  try {
    const ids = activeAgentIds(sessionId, () => true) || [];
    for (const id of ids) {
      try {
        const c = getAgent(id);
        const n = String((c && c.name) || '').trim();
        if (n) out.add(n);
      } catch {}
    }
  } catch {}
  try {
    const c = getAgent(sessionAgentId(sessionId) || AGENT_XIAOYU);
    const n = String((c && c.name) || '').trim();
    if (n) out.add(n);
  } catch {}
  return Array.from(out);
}

async function startOpening(sessionId) {
  const gate = openingAllowed(sessionId);
  if (!gate.ok) return;
  const session = getSession(sessionId);
  if (!session || hasOpening(session)) return;
  // 文本来自这张卡；空着就真的不开场（小鲸就是这样）
  const __card = cardIdOf(sessionId);
  const { userMsg, assistantText } = seedOpeningMessages(__card);
  if (!String(assistantText || '').trim()) return;
  const at = session.messages.findIndex((m) => m && m.role !== 'system' && !m.context);
  /**
   * 【开场白得认得出是谁说的】—— 2026-11-01 主人报
   *
   * 主人原话：「屏幕上出现了小白曦的开场白，但名字以及颜色消息样式都是小鱼的，
   *           实际上是小鱼在说话」。
   *
   * 原来这一条只写 role/content，不带任何记号。前端重绘历史时认不出说话人，
   * 一律当小鱼 —— 于是小白曦的开场白顶着鱼的名字和鱼的颜色出来了。
   *
   * 小鱼自己不用标（她就是默认身份）；别人的卡才标 _card/_who，
   * 跟群聊段里她们说的话一个口径。
   */
  const __say = { role: 'assistant', content: assistantText };
  if (__card && __card !== AGENT_XIAOYU) {
    try {
      const __a = getAgent(__card);
      if (__a && __a.name) {
        __say._who = String(__a.name);
        if (__card === AGENT_XIAOJING) __say._whale = String(__a.name);
        else __say._card = String(__card);
      }
    } catch {}
  }
  /* 【2026-11-15 晚·主人要求：「把主人说的那句『在吗』在代码里删了」】
   * 开场白只落她自己那一句（assistant）。引子「在吗」是给模型看的语气铺垫，
   * 一旦落盘就会变成历史第一条 user 消息 —— 主人删掉开场白之后它会重新冒出来，
   * 看着就像主人刚说了句话。openingHeadIndexes / openingSpan 都认「单条 assistant」
   * 这种形状，所以删掉引子不需要动别的地方。 */
  const pair = [__say];
  if (at < 0) session.messages.push(...pair);
  else session.messages.splice(at, 0, ...pair);
  markOpened(session.id);
  saveSession(session);
}

/**
 * 叫醒一个会话：替它开一轮，让它去看信箱。
 *
 * 只在有人明确要求「马上回」时才走这里 —— 开一轮要花钱。
 * 会先检查三件事，任何一条不满足就老实说没叫醒：
 *   1. 她正在跑（绝不双开，等她收尾自然会看到）
 *   2. 没配模型（没 key 开了也是白开）
 *   3. 信箱是空的（没话可说就别吵她）
 *
 * @returns {{ ok: boolean, note?: string }}
 */
async function wakePeer(sessionId) {
  if (!isSessionId(sessionId)) return { ok: false, note: '会话 id 不合法' };
  if (mailCount(sessionId) <= 0) return { ok: false, note: '她信箱是空的，不用叫' };
  /**
   * 【会话不存在就别装】—— 2026-10-27 修
   *
   * 实测：小鱼 ask_peer 叫「whale」，那个会话根本没建过，
   * startPeerTurn 在后台抛「没有这个会话」，可这里照样返回 ok: true，
   * 于是小鱼对主人说「已经叫醒她」—— 假的。
   * 信就永远躺在 peers\whale.jsonl 里，谁也不知道。
   */
  if (!getSession(sessionId)) return { ok: false, note: '没有这个会话（「' + sessionId + '」不存在），信留在信箱里了' };
  const busy = runningTurns.get(sessionId);
  if (busy && (busy.settled !== true || (busy.ac && !busy.ac.signal.aborted))) return { ok: false, note: '她正在跑' };
  let ep;
  try {
    ep = activeEndpoint();
  } catch {
    ep = null;
  }
  if (!ep || !ep.apiKey) return { ok: false, note: '没配模型，叫醒她也答不了' };
  /**
   * 【别谎报成功】—— 2026-10-27 修
   *
   * 原来：startPeerTurn 不 await、catch 一下了事，然后无条件 return ok: true。
   * 结果失败只活在日志里，发信那头以为通知到了，主人以为她要说话了。
   *
   * 现在：把「起来」这一步的结果接住 —— 同步阶段就失败的（会话没了、
   * 模型没了）立刻如实回报；真跑起来之后的错才算后台的事。
   * 仍然不 await 整轮：叫醒要立刻返回，不能让发信那边干等几分钟。
   */
  let started;
  try {
    started = startPeerTurn(sessionId);
  } catch (e) {
    return { ok: false, note: '叫醒她时出错：' + String(e?.message ?? e) };
  }
  const pending = Promise.resolve(started).then(
    () => null,
    (e) => String(e?.message ?? e),
  );
  /**
   * 给它一点点时间：会话不存在这类错是同步就抛的，一个 tick 足够落地。
   * 真开始调模型了（慢），这里也不会傻等 —— 60ms 后按「已经在跑」回报。
   */
  const early = await Promise.race([
    pending,
    new Promise((r) => setTimeout(() => r(undefined), 60)),
  ]);
  if (early) {
    console.warn('[peer] 叫醒失败：', early);
    return { ok: false, note: '叫醒失败：' + early };
  }
  pending.then((err) => { if (err) console.warn('[peer] 叫醒后跑挂了：', err); });
  return { ok: true, note: '已经在后台叫醒她' };
}

/**
 * 【2026-11-12 主人钦定·递话即时可见 + 仅AI可见的系统提示形式】
 *
 * 主人两条原话：
 *   「信箱不是即时能看到的，改一下：在运行过程中就类似插话的形式；
 *     不在运行就走发消息唤醒路径」
 *   「递话不要以我的署名，要用类似压缩提醒一样的仅AI可见的系统提示形式」
 *
 * 两条路：
 *   · 她正在跑 → steer 进 steps 槽带 _sysNote（agent 循环下一步取走，落成
 *     context+_sysNote 的系统提示 —— 不打主人署名、前端画成系统提示条），
 *     同时直播清单立刻推一条 notice（前端马上看见「递了话」，跟压缩提醒同款）。
 *   · 她没在跑 → 信本来就在信箱里（postMail 落盘的），直接走 wakePeer 叫醒。
 */
async function deliverMailNow(to, fromTitle, text, { allowWake = true, mailId = '' } = {}) {
  const turn = runningTurns.get(to);
  const alive = Boolean(turn && turn.ac && !turn.ac.signal.aborted);
  const sysText = '（同机伙伴「' + (fromTitle || '另一个会话') + '」给你递了话：「' + String(text || '').slice(0, 2000)
    + '」。这是程序转交的信，不是主人说的。要回话用 ask_peer 递回去。）';
  if (alive) {
    try {
      steer(to, sysText, { _sysNote: true });
      /* 【2026-11-19 加】插进去的同时，把**这一封**在信箱里标成「已交给某一轮」。
       * 不标的话，她这一轮收尾 takeMail 又会把同一封信投一遍 —— 同一句话读两遍。
       * 只标这一封（按 id），同时间进来的别的信照旧正常投递；
       * 这一轮要是被掐断，releaseClaimedMail 会把它放回来重投，不会丢。 */
      try { if (mailId) claimMail(to, mailId); } catch {}
      diagLog('peer-deliver-live', 'to=' + to + '（在跑，系统提示已插进下一步）');
    } catch (e) {
      return { ok: false, note: '插进当前轮失败：' + String(e?.message ?? e) };
    }
    /* 直播小条：**不往屏幕上推** —— 2026-11-15 主人钦点
     * 「不要显示谁谁谁给谁谁谁递话的系统消息」。
     * 她照样能在下一步读到这封信（steer 那条 _sysNote），只是主人屏幕上不再冒条。
     * 留着这段注释，免得以后有人以为是漏了又给加回去。 */
    return { ok: true, note: '已即时插进她当前这轮（仅AI可见的系统提示）' };
  }
  /* 没在跑：信在信箱里，叫醒她。
   * 【2026-11-19 加 allowWake】调用方明确表示「只送不叫」时（比如 /api/peer/send 的
   * 不唤醒档，或者它判断她刚跑完、不该再花一次钱），这里就老实说没叫，
   * 别偷偷起一轮 —— 起一轮是要花钱的。 */
  if (!allowWake) return { ok: false, note: '她这会儿没在跑，信留在信箱里（这次没要求唤醒）' };
  try {
    const r = await wakePeer(to);
    return { ok: Boolean(r && r.ok), note: r && r.ok ? '已叫醒她，她这就去看信箱' : (r && r.note) || '叫醒没成' };
  } catch (e) {
    return { ok: false, note: '叫醒出错：' + String(e?.message ?? e) };
  }
}

/**
 * 替一个会话（不在跑的那个）起一轮对话，让她看到信箱里的话。
 *
 * 走的是和 /api/chat 一样的路子，但没有 HTTP 客户端在等 —— 所以 onEvent
 * 只记日志，除了 peer_mail 之外不往任何地方发。她答完的话照常落盘。
 */
/** 【#832】属主校验删锁：只有表里当前登记的还是同一个对象，才允许删除。 */
export function releaseTurnRegistration(map, sid, reg) {
  if (!map || !reg) return false;
  if (map.get(sid) === reg) { map.delete(sid); return true; }
  return false;
}

/** 【#832】把 tool 结果插回 owner assistant(tool_calls) 的连续 tool 段末尾；找不到 owner 不盲 push。 */
function insertToolIntoOwnerGroup(history, m, onOrphan = null) {
  if (!Array.isArray(history) || !m || m.role !== 'tool') return 'orphan';
  const id = String(m.tool_call_id || '');
  if (!id) return 'orphan';
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    if (!h || h.role !== 'assistant' || !Array.isArray(h.tool_calls)) continue;
    if (!h.tool_calls.some((tc) => tc && String(tc.id || '') === id)) continue;
    let p = i + 1;
    let dup = false;
    while (p < history.length && history[p] && history[p].role === 'tool') {
      if (String(history[p].tool_call_id || '') === id) dup = true;
      p++;
    }
    if (dup) return 'dup';
    history.splice(p, 0, m);
    return 'inserted';
  }
  try { if (onOrphan) onOrphan(m); } catch {}
  return 'orphan';
}

/** 【#832】停止时压话的 user 条目：只写在工具组收口之后，绝不插在 assistant(tool_calls) 与 tool 中间。 */
function writeStopKeptItems(sessionObj, items) {
  if (!sessionObj || !Array.isArray(items) || !items.length) return 0;
  const arr = Array.isArray(sessionObj.messages) ? sessionObj.messages : (sessionObj.messages = []);
  try { repairHistory(arr); } catch {}
  let added = 0;
  for (const it of items) {
    const text = String(it?.text ?? '').trim();
    const message = it?._sysNote === true
      ? { role: 'user', content: text, context: true, _sysNote: true }
      : { ...composeUserMessage(text, it?.attachments), _keptOnStop: true };
    if (!message.content) continue;
    message.at = Number(it?.at) || Date.now();
    if (it?._inboxId) message._inboxId = it._inboxId;
    if (it?.who && it._sysNote !== true) message._who = String(it.who);
    if (it?.whoId && it._sysNote !== true) message._whoId = String(it.whoId);
    if (it?._sysNote !== true) {
      message._steer = true;
      if (Number.isFinite(Number(it?.atChars))) message._atChars = Number(it.atChars);
    }
    if (message._inboxId && arr.some((m) => m && m._inboxId === message._inboxId)) continue;
    if (alreadyCollected(arr, message)) continue;
    arr.push(message);
    added += 1;
  }
  if (added) { try { saveSession(sessionObj); } catch {} }
  return added;
}

function flushStopKeptInputs(turnObj, sessionId, sessionObj = null) {
  if (!turnObj || !Array.isArray(turnObj.stopKeptInputs) || !turnObj.stopKeptInputs.length) return 0;
  const items = turnObj.stopKeptInputs.splice(0, turnObj.stopKeptInputs.length);
  const s = sessionObj || getSession(sessionId);
  const n = writeStopKeptItems(s, items);
  if (n) { try { console.log('[stop] 旧轮收尾后把 ' + n + ' 句压话落在工具组之后（不自动跑）'); } catch {} }
  return n;
}

function flushStopClosure(turnObj, sessionId, sessionObj = null) {
  if (!turnObj || turnObj.stopRequested !== true || turnObj._stopClosureDone) return false;
  const s = sessionObj || getSession(sessionId);
  if (!s || !Array.isArray(s.messages)) return false;
  turnObj._stopClosureDone = true;
  const _m = s.messages;
  try { repairHistory(_m); } catch {}
  let _k = _m.length - 1;
  while (_k >= 0 && _m[_k] && _m[_k]._sysNote === true) _k--;
  const _last = _m[_k];
  if (_last && (_last.role === 'tool' || (_last.role === 'assistant' && _last.tool_calls?.length))) {
    _m.push({ role: 'assistant', content: '（主人把这一轮停掉了，活停在这儿，没做完。）', at: Date.now(), _sysNote: true });
    try { saveSession(s); } catch {}
    return true;
  }
  return false;
}

async function startPeerTurn(sessionId) {
  const session = getSession(sessionId);
  /**
   * 【小鱼关着就别把她叫起来答话】—— 2026-10-27 补
   *
   * 这条路径是「小鲸递话过来叫醒小鱼」。开关关着的时候，
   * 叫醒她等于让一个「已经下班的人」开口 —— 主人看到的就是
   * 两个声音同时说话。
   */
  if (!fishOn(sessionId)) {
    console.log('[peer] 小鱼在这个会话是关着的，不叫醒：', sessionId);
    return { ok: false, skipped: 'fish-off' };
  }
  if (!session) throw new Error('没有这个会话');

  /*
   * 【为什么先等开场跑完】
   *
   * 新建会话那一刻会后台 startOpening() 跑一轮（调模型），它也在改同一个
   * session.messages。如果这时候主人/别的会话刚好递话过来、wake 把这里也叫起来，
   * 就是两个 runAgent 同时往一个数组里 push —— 实测真出过：
   * 盘上变成 [system, 开场user, 开场assistant, 信箱user, system, context, 开场user, 开场assistant, ...]
   * 也就是 system 插了两遍、开场白垫了两遍，界面上看着像「历史乱套了」。
   *
   * 开场是同步快速写两条再调模型，所以最多等几秒。宁可等一下，也不要两边打架。
   */
  for (let i = 0; i < 40; i++) {
    const busy = runningTurns.get(sessionId);
    if (!busy) break;
    if (busy.peerTurn) break; // 已经是我们自己的 peer 轮，交给上层去重
    await new Promise((r) => setTimeout(r, 250));
  }
  if (runningTurns.get(sessionId)) {
    // 还在忙（主人在跟她说话，或开场还没跑完）→ 不插队，信留着，下次自然会看到。
    return { ok: false, note: '她正在跑，信留在信箱里，收尾时自然会看到' };
  }

  const ac = new AbortController();
  const turn = { ac, done: null, peerTurn: true, startedAt: Date.now(), settled: false, stopKeptInputs: [] }; /* 【2026-11-15 修·幽灵轮】不带 startedAt，自愈清理器会判成「纯幽灵」立刻删，
   *  表现成「叫醒她了却一声不响就停」。peerTurn 是真轮，必须带。 */
  runningTurns.set(sessionId, turn);
  /**
   * 【2026-11-19 修·叫醒 100% 失败：`send is not defined`】
   *
   * 主人问：「为什么递话给其他会话，那个会话不能立即收到并被唤醒？」
   * 实测（scripts/_probe-peer-instant.mjs）打出来的原话就是
   * 「叫醒失败：send is not defined」—— 不是慢，是**根本没起来**。
   *
   * 病根：下面 4200 多行那个 runWithToolContext 里写了
   *     askApproval: makeAskApproval({ send, ... }) 和 pushEvent: (ev) => { send(ev) }
   * 可 `send` 在这函数里**从来没定义过**（它只存在于 /api/chat 那几个处理器里）。
   * `{ send }` 是立即求值的 —— 一进到那一行就抛 ReferenceError，整轮当场死掉；
   * wakePeer 接住这条错，如实回「叫醒失败：send is not defined」。
   *
   * 顺带把直播缓存开出来（跟排队轮一模一样）。以前就算叫醒了，那一轮的事件也
   * 一条都到不了 /api/chat/live —— 屏幕上看不到她在说，要切过去重新拉历史才看得见。
   * 「不即时」的体感一半来自这里。
   */
  const live = openLiveForQueuedTurn(sessionId);
  const send = (ev) => {
    if (!live) return;
    try { appendLiveCache(live, { ...ev, at: Date.now() }); } catch {}
  };
  try {
    const history = session.messages;
    repairHistory(history);
    // 给模型一句「有人给你递了话」，真正的信由 agent 主循环在收尾时取出来插进去。
    // 这句是程序给模型的提示，不是主人说的 —— 打 context 标记，
    // 免得它进 turns 冒充主人、被压缩时被当成对话内容、被回退时留半截。
    history.push({ role: 'user', content: '（信箱里有别的会话递来的话，先看看。）', context: true, _sysNote: true });
    /*
     * 【这里必须浅拷贝，不能 map 深拷贝】
     *
     * 一开始我写的是 history.slice().map(m => ({...m}))，想「让这一轮在沙盒里跑」。
     * 结果 runAgent 的 refreshSystem 会 messages.length = 0 再重新 push ——
     * 它重新 push 的是深拷贝出来的那批副本。接回时 history.includes(副本) 是 false，
     * 于是把 system、规则副本、开场白全当「新消息」又加了一遍。
     * 实测盘上就成了：[system, 开场user, 开场assistant, 信箱user, system, context, 开场user, 开场assistant]。
     * 
     * 现在改成浅拷贝（同一个对象引用），跟 /api/chat 一样：
     * 这样 runAgent 重建数组时动的还是原来那些对象，接回时 includes 能认出来。
     */
    const wire = history.slice();
    // 【2026-10-31 主人要求】老的、已经收起来的工具结果不进上下文，只留一句摘要；
    // 正在干的最近几条保持完整。只改 wire 里的副本，history 原样不动。
    collapseOldToolBodies(wire, 6);
    /*
     * 【为什么用 seen 集合而不是 includes】
     *
     * runAgent 的 refreshSystem 会把 messages 清空重建，它 push 进去的 system /
     * 规则副本是**新对象**（不是 history 里那两个）。用 history.includes(m) 判断
     * 时这些新对象一律认不出来，会被当成「这一轮新说的话」追加进历史 ——
     * 结果盘上多出一条 system + 一条 context，看起来就是历史里 system 插了两遍。
     * 所以先把出手前已有的对象全记进 seen，接回时只收 seen 里没有的。
     */
    const seen = new Set(history);
    /** 【2026-10-31 修】这一行是从别处复制来的，snap 没定义过（报 snap is not defined）。
     *  叫她起来这一轮没有「主人手上的那句消息」可以挂回滚点，跟 QQ 那边一样给空快照。 */
    const snap = {};
    /* 【2026-11-11 修·stashFile 不许挂到上一轮】本轮起点：此刻最后一条正主 user 消息的下标。
     * 闭包创建时取一次就够 —— runAgent 的 refreshSystem 重建的是 wire（history.slice() 副本），
     * session.messages 不动，这个下标全程安全（scripts/check-stashfile-turn.mjs 第三组钉的就是这条）。
     * 往回找 assistant 时以它封底：本轮还没有自己的回复就老老实实新建一条，
     * 绝不把 worker 发的文件挂到上一轮那句去。 */
    const turnStart = (() => {
      try {
        const ms = session.messages;
        for (let q = ms.length - 1; q >= 0; q--) {
          const m = ms[q];
          if (m && m.role === 'user' && !m.context) return q;
        }
      } catch {}
      return -1;
    })();
    const out = await runWithToolContext({ sessionId, snap, signal: ac.signal, outbox: null, askApproval: makeAskApproval({ send, notifyDesktop: null, signal: ac.signal }), pushEvent: (ev) => { try { send(ev); } catch {} }, stashFile: (f) => {
        try {
          const ss = (typeof session !== 'undefined' && session) ? session : null;
          if (ss && Array.isArray(ss.messages) && f) {
            /* 【2026-11-11 修·不许挂到上一轮】倒着找 + 以本轮起点封底：
             * turnStart 是闭包创建时记下的「本轮起点」下标。本轮还没有 assistant
             * 就回 -1，走下面「新建一条」的分支。（scripts/check-stashfile-turn.mjs
             * 实测四种判据里只有这个写法 4/4 全对。）
             * 不能用「最后一条 user 之后」——主人中途插话（steer 会 push 一条 user）
             * 会把本轮最终回复排除掉；也不能从 turnStart 往后找第一条——
             * 会命中工具调用那条哑巴 assistant。 */
            let ix = -1;
            for (let q = ss.messages.length - 1; q >= Math.max(0, turnStart); q--) {
              const m2 = ss.messages[q];
              if (m2 && m2.role === 'assistant' && !m2.context) { ix = q; break; }
            }
            if (ix < 0) { ss.messages.push({ role: 'assistant', content: '', at: Date.now() }); ix = ss.messages.length - 1; }
            const pvOld = Array.isArray(ss.messages[ix]._out) ? ss.messages[ix]._out : [];
            /* 【2026-12-25】同一份（key 或内容相同）→ 移走旧条目，只留最新这张（放在末尾） */
            if (f && f.path && !f.sig) { const _s = fileSigOf(f.path); if (_s) f.sig = _s; }
            if (f) {
              const pv = pvOld.filter((x) => x !== f && !sameSentFile(x, f));
              pv.push(f);
              ss.messages[ix]._out = pv;
              try { saveSession(ss); } catch {}
            }
          }
        } catch {}
      } }, () => runAgent({
      messages: wire,
      signal: ac.signal,
      sessionId,
      // 人设档是基线：当前档位不是人设档，才算「切了档」（跟 /api/chat 一个规矩）。
      // inPersonaMode 内部就是 sessionModeWord(session) === personaWord(设置)，别自己手算。
      safeMode: !inPersonaMode(session),
      safeWord: session.mode?.word || '',
      onEvent: (ev) => {
        if (ev.type === 'peer_mail') console.log('[peer] ' + sessionId + ' 收到 ' + ev.count + ' 封');
        /* 【2026-11-19】顺手写进直播缓存：主人切到这个会话（或它就在屏幕上）时
         * 能立刻看见她在说，而不是等落盘 + 重新拉历史。 */
        send(ev);
      },
    }));
    // runAgent 已经把这一轮的话 push 进 wire 了；wire 是 history 的浅拷贝数组，
    // 直接把它接回 history（保持同一批对象）—— 这里没法用 /api/chat 里那个局部
    // commitWireBack 闭包，逻辑一样但独立一份。
    repairHistory(history);
    for (const m of wire) {
      if (seen.has(m)) continue;
      // system / 规则副本归系统提示管，不进历史（历史里永远只有开头那一条 system）。
      /* 【2026-12-06】system / 每轮重算的 context 照旧不接，
       * 但 `_sysNote` 要接回历史（主人要求：AI 看得见的系统提示要落盘、可压缩）。
       * 详见 commitWireBack 里那段说明。 */
      if (m && (m.role === 'system' || (m.context && m._sysNote !== true))) continue;
      if (m && m._sysDropped === true) continue;
      /* 【2026-11-15】`_collapsed` 是给模型看的「旧工具结果收起」副本，
       * 不是新消息 —— 接进历史就是 238 条重复 tool（见 collapseOldToolBodies 注释）。 */
      if (m && m._collapsed === true) continue;
      seen.add(m);
      history.push(m);
    }
    // 把「先看看」那条提示摘掉：它只是这一轮的引子，不该留在历史里越积越多。
    for (let k = history.length - 1; k >= 0; k--) {
      const m = history[k];
      if (m && m.context && m.role === 'user' && String(m.content || '').includes('信箱里有别的会话递来的话')) {
        history.splice(k, 1);
      }
    }
    session.updatedAt = Date.now();
    saveSession(session);
    /* 【2026-11-16 晚】递话轮也走同一道闸：工具跑完没接话就自动续清单 */
    maybeAutoContinueAfterSilentTurn(sessionId, ac, out && out.text);
    /* 【2026-12-28】持续模式：正常收尾后再看一眼要不要自动跟进 */
    maybePersistContinue(sessionId, ac, out && out.text);
    return { ok: true, text: out && out.text };
  } catch (e) {
    console.warn('[peer] 这一轮没跑成：', String(e?.message ?? e), 'sessionId =', sessionId);
    throw e;
  } finally {
    /* 【2026-11-19】直播缓存收尾：不收这一下，前端那条轮询会一直以为她还在跑 */
    if (live) { live.done = true; live.endedAt = Date.now(); }
    try { flushStopClosure(turn, sessionId, session); flushStopKeptInputs(turn, sessionId, session); } catch {}
    turn.settled = true;
    releaseTurnRegistration(runningTurns, sessionId, turn);
  }
}

/**
 * 接着答主人插进来的那一句。
 *
 * 【为什么要有这个函数（2026-10-26）】
 * 主人原话：「我发现你是单线程，在干一件事时必须把这件事干完才能进行下一件事，
 * 也不能在干活过程中和我聊天」。
 *
 * 根子是 /api/interject 以前一进来就 abort 当前这一轮 —— 想说话就得先把活掐死。
 * 现在插话不 abort 了，只说「这句话我收下了，排着」；等那一轮自己跑完，
 * 由 /api/chat 的 finally 调到这里，把话接着答掉。
 *
 * 【跟 startPeerTurn 的区别，别混】
 *   · peer 轮：话在**信箱**里，历史里还没有，所以要 push 一条 context 引子让 agent 去取；
 *   · 这里：那句话在 /api/interject 时**已经 push 进历史了**（role=user，货真价实），
 *     所以什么都不用引，直接把历史发给模型就行。
 * 引子多推一条就是多一条脏历史，界面上还会多出一句莫名其妙的话。
 *
 * 走 runAgent 跟 /api/chat 同一条路，但没有 HTTP 客户端在等：
 * onEvent 只做日志，答完的话照常落盘，前端靠 followLive / attachLive 补画。
 */

/**
 * 把直播缓存开出来，给「排队轮」用。
 *
 * 主轮有 HTTP 客户端在等 SSE，事件直接顺着 res 写出去；
 * 排队轮没有客户端，只能写进 liveLogs，前端 followLive / attachLive 才补得回来。
 * 不写这里的话，主人插完话屏幕上半天没动静，以为她根本没理。
 *
 * 【优先复用主轮留下的那一份】
 * 前端那条 /api/chat/live 轮询是按「第几条事件」记游标的（seen）。
 * 我这边一换新对象，events 从头数起，前端看 evs.length 比 seen 还小，
 * 就不会再画 —— 排队轮的正文又白写了。所以主轮收尾时标了 pendingNext 的，
 * 直接把这份缓存接过来续写。
 */
function openLiveForQueuedTurn(sessionId) {
  /* 【2026-11-10 D3】新轮次进入时顺手扫一遍过期缓存（惰性清扫，不起定时器） */
  try { sweepLiveLogs(); } catch {}
  try {
    const prev = liveLogs.get(sessionId);
    if (prev && prev.pendingNext && !prev.done) {
      prev.pendingNext = false;
      prev.queuedTurn = true;
      prev.done = false;
      prev.endedAt = 0;
      return prev;
    }
    /* 【2026-11-12 修】items 一开始就要有：插话处理里 `if (!Array.isArray(lv.items))
     * lv.items = []` 会顺手建，但那是插话先到的情况；排队轮先吐内容、items 一直
     * 缺着的话，appendLiveCache 会补建 —— 这里显式建好更稳。 */
    const live = { sessionId, events: [], items: [], startedAt: Date.now(), done: false, endedAt: 0, queuedTurn: true, turnId: newTurnId() };
    liveLogs.set(sessionId, live);
    return live;
  } catch { return null; }
}

/**
 * @param {string} sessionId
 * @param {Array<object>|null} queue 这一轮的插话队列。
 *   传数组 = 收尾那边把整个队列交过来，由这里决定要不要 shift（确定真跑才取走）；
 *   传 null = 「压根没在跑」那种，调用方已经自己管好了。
 */
/**
 * 【定时任务】到点跑一条：往目标会话投一句引子，再起一轮。
 *
 * 为什么不直接 runAgent：startQueuedTurn 会管排队、锁、前端实时补画、收尾落盘。
 * 定时任务跑出来的东西主人得能在界面上看见 —— 所以走这条路，跟「重启了」一模一样。
 *
 * 引子带 context: true：服务端当作框架消息，前端不画成「主人说的话」。
 */
async function runCronTask(task) {
  if (!task || !task.id) return { ok: false, error: 'no-task' };
  const text = String(task.text || '').trim();
  if (!text) return { ok: false, error: 'empty-text' };

  // 挑会话：任务指定的那个；没指定就用最近动过的那个
  let sid = String(task.sessionId || '').trim();
  if (!sid) {
    try {
      const all = listSessions();
      const pick = all.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      sid = pick && pick.id ? String(pick.id) : '';
    } catch { sid = ''; }
  }
  if (!sid || !isSessionId(sid)) {
    try { cronMarkRan(task.id, false, '没有能跑的会话'); } catch {}
    return { ok: false, error: 'no-session' };
  }

  const sess = getSession(sid);
  if (!sess) {
    try { cronMarkRan(task.id, false, '会话读不出来：' + sid); } catch {}
    return { ok: false, error: 'no-session-data' };
  }

  /*
   * 投引子。措辞要写清楚「这是你自己定的闹钟」，
   * 否则她可能以为主人在跟她说话、或者以为时间乱了。
   */
  const when = new Date(Number(task.at) || Date.now());
  const hh = String(when.getHours()).padStart(2, '0');
  const mm = String(when.getMinutes()).padStart(2, '0');
  const lead = [
    '（定时任务到了：' + hh + ':' + mm + '）',
    '',
    '这是主人之前给我定下的活：',
    text,
    '',
    '现在就到点了，我直接去做，做完告诉主人结果。',
    /* 【2026-11-10 修·定时任务从来没成功跑过】
     * 这里原来是 `.join(eol)`，而 **eol 这个变量在整个项目里从来没定义过**。
     * 于是每次到点都在这一行抛 ReferenceError → 被 cron.mjs 那个 catch 吞掉，
     * 只在任务列表留一句「这一趟没跑起来」+ 一行 console.warn。
     * 表现就是：定时任务配了、时间也对，但到点什么都不发生，翻遍界面看不出原因。
     *
     * 引子本来就是几行文本，按 '\n' 拼就是本意（Windows 显示换行照样正常）。 */
  ].join('\n');

  sess.messages = Array.isArray(sess.messages) ? sess.messages : [];
  sess.messages.push({
    role: 'user',
    content: lead,
    /**
     * 【2026-11-10 修·引子被「设定副本」吃掉，定时任务等于没跑】
     *
     * 原来这里写的是 `context: true`。可 agent.mjs 每轮开头有一段重建逻辑：
     * 只要 `messages[1]` 是 `role:'user' + context:true` 且不是摘要，
     * 就直接 `messages[1].content = ctx`（把这一轮的设定副本写进去）。
     *
     * 新建会话的消息序列正好是：[system] + 这条引子 → 引子落在 index 1 →
     * 下一轮开头被整段替换成设定副本，**主人的任务正文一个字都不剩**。
     * 实测取证：会话里那条 `_cron` 消息的 content 是 4735 字的设定，
     * 含「定时任务到了」= false，而任务状态还是「跑过了」。
     *
     * 现在只用 `_sysNote`（前端据此画成一条系统提示，不画成主人说的话），
     * 不再打 context —— context 是「每轮重算的设定副本」专用的记号，借它当地位会打架。
     */
    _sysNote: true,
    _at: Date.now(),
    _cron: String(task.id),
  });
  try { saveSession(sess); } catch {}

  try {
    const r = await startQueuedTurn(sid);
    if (r && (r.skipped || r.error)) {
      try { cronMarkRan(task.id, false, String(r.skipped || r.error)); } catch {}
    }
    return r || { ok: true };
  } catch (e) {
    try { cronMarkRan(task.id, false, String(e && e.message || e)); } catch {}
    throw e;
  }
}

async function startQueuedTurn(sessionId, queue = null) {
  const session = getSession(sessionId);
  /**
   * 【小鱼被关掉了，这轮就该停在这儿】—— 2026-10-27 修
   *
   * 主人报：「我问小鲸问题，小鱼也会以小鲸的口吻回答我。」
   *
   * 查到：排队轮（插话后的接续）是唯一一个不看小鱼开关的入口 ——
   * 主人在插话前把小鱼关了，插完话队列照样把小鱼叫起来跑一整轮。
   * 她用「我以为这句话还是我接」的口吻答，看上去就像在冒充小鲸。
   */
  if (!fishOn(sessionId)) {
    diagLog('queued-skip-fish-off', sessionId);
    return { ok: false, skipped: 'fish-off' };
  }
  if (!session) throw new Error('没有这个会话');
  /**
   * 【插话接续轮里，小鲸必须知道小鱼也在】—— 2026-10-27 补
   *
   * 主人在小鱼开着的会话里插一句给小鲸的话，接续轮是我（小鱼）跑的。
   * 可接续轮的 onEvent 不往会话推「我在说话」这件事，小鲸那边只看到她自己在答 ——
   * 于是她按「没人接」的样子答完，主人看到的却是两个人各说一套。
   * 这里先问一声：小鱼在这个会话活着吗。不活就不必提醒她。
   */
  const fishAliveHere = fishOn(sessionId);

  /** 队列里还剩几句。前端要这个数才知道「还有没有话排着」 */
  const rest = () => (Array.isArray(queue) ? queue.length : 0);

  /**
   * 这一轮必须真的收干净了才起，不然两轮同时改同一个 messages 数组。
   *
   * 【2026-10-26 补：挡住的时候要留痕】
   * 以前这里静默 return，插话那头只看到「什么都没发生」，
   * 谁也说不清是没起、还是被挡了。现在落一条日志，查的时候一眼能看见。
   */
  const holder = runningTurns.get(sessionId);
  /**
   * 【2026-10-26 修：这条闸把接续轮自己挡住了】
   *
   * 实测：主人插话 → 话落盘 → 我这一轮收尾 setImmediate 调 startQueuedTurn
   * → 进门发现 runningTurns 里还有东西 → 直接返回「还有一轮在跑，这句话等它」。
   * 可里面那条**要么就是我刚收工的那一轮（登记没清干净）**，
   * 要么就是排队轮自己 —— 两种情况都该放行。
   *
   * 现在按「这一轮还活着吗」判，不按「表里有没有东西」判：
   *   · ac 存在、没 abort、done 还没落地 → 真在跑，拒绝（这才该拒绝）
   *   · 已经 abort / 已经收工 / 就是排队轮自己 → 放行，顺手摘掉脏登记
   */
  const holderAlive = Boolean(
    holder
    && holder.settled !== true
    && holder.ac
    && !holder.ac.signal.aborted
    && holder.done !== null
    && !holder.finished
  ) ;
  if (holder && holder.settled !== true) {
    try { diagLog('queued-turn-wait-unsettled', sessionId + '（旧轮未 settled，接续不抢锁）'); } catch {}
    return { ok: false, note: '上一轮还没完全退出，等它收尾后再接', rest: rest() };
  }
  // 只有已 settled 的旧登记才允许按属主摘除，绝不删未退出的轮次
  if (holder && holder.settled === true) {
    try { releaseTurnRegistration(runningTurns, sessionId, holder); } catch {}
  }

  /**
   * 【shift 挪到这里，是这次修复的关键之一】
   *
   * 以前是调用方先 `pending.shift()` 再调进来 —— 那句话从队列里拿走了，
   * 可上面那道闸一挡（或者 runAgent 一抛），话就既不在队列、也没人答，
   * 孤零零躺在历史里，主人看到的只有「说了没反应」。
   * 现在只有「确定真的要跑了」才把它取走。
   */
  if (Array.isArray(queue) && queue.length) queue.shift();

  const ac = new AbortController();
  /* 【2026-11-02 修·跟续跑那个 ac is not defined 同一类】**
   *  下面 runWithToolContext 传了 snap、还读 ac.signal，
   *  可 snap 在这个函数里从来没声明 —— 一叫醒就抛 ReferenceError，
   *  被外层 catch 吞掉，表现成「重启后没人叫醒我」。 */
  const snap = {};
  const turn = { ac, done: null, queuedTurn: true, startedAt: Date.now(), settled: false, stopKeptInputs: [] }; /* 【2026-11-15 修·幽灵轮】同上：排队接续轮也是真轮，漏了 startedAt 会被当幽灵删掉。 */
  runningTurns.set(sessionId, turn);
  /* 【2026-11-12 修·续跑账】排队轮也记账：插话后的接续轮被硬杀时，
   * 主轮开局记的那笔已经在主轮正常收尾时清掉了 —— 这里不重新记，
   * 硬杀就真没人续了。信箱里压着的话（steer）本来就落了盘，账本把它指回来。 */
  try {
    markInterrupted({
      sessionId,
      text: '',
      taskLine: lastUserLine(sessionId),
      intent: 'continue',
      autoResume: true,
    });
  } catch {}

  const live = openLiveForQueuedTurn(sessionId);
  const send = (ev) => {
    /* 【2026-11-12 修·插话后她说话不渲染（主人报）】
     * 原来这里只 live.events.push —— items 从来不进，而前端照 items 画。
     * 实测现场：events 912 条在涨、items 冻在 1 条（主人的插话），
     * 接续轮她说再多屏幕上全看不见。现在跟主轮共用 appendLiveCache：
     * 合并 / seq+rev / items / 封顶 / 压薄 一套不落。 */
    if (!live) return;
    try { appendLiveCache(live, { ...ev, at: Date.now() }); } catch {}
  };

  const history = session.messages;
  try {
    /**
     * 【接续轮开跑前，先把旁路箱补一遍】
     *
     * /api/chat 开跑有这一步，接续轮以前没有 —— 于是「主轮收尾清空箱子 →
     * 小鲸这才押进来 → 下一轮恰好是接续轮」这条路径上，她的话永远没人读，
     * 重启即失。三个入口统一走 flushWhalePark，这条缝就补上了。
     */
    try { flushWhalePark(session, sessionId, '接续轮开跑补写'); } catch {}

    repairHistory(history);
    // 浅拷贝，理由同 startPeerTurn：runAgent 会清空重建，深拷贝会让接回时认不出对象
    const wire = history.slice();
    // 【2026-10-31 主人要求】老的、已经收起来的工具结果不进上下文，只留一句摘要；
    // 正在干的最近几条保持完整。只改 wire 里的副本，history 原样不动。
    collapseOldToolBodies(wire, 6);
    const seen = new Set(history);

    /* 【2026-11-11 修·stashFile 不许挂到上一轮】本轮起点：此刻最后一条正主 user 消息的下标。
     * 闭包创建时取一次就够 —— runAgent 的 refreshSystem 重建的是 wire（history.slice() 副本），
     * session.messages 不动，这个下标全程安全（scripts/check-stashfile-turn.mjs 第三组钉的就是这条）。
     * 往回找 assistant 时以它封底：本轮还没有自己的回复就老老实实新建一条，
     * 绝不把 worker 发的文件挂到上一轮那句去。 */
    const turnStart = (() => {
      try {
        const ms = session.messages;
        for (let q = ms.length - 1; q >= 0; q--) {
          const m = ms[q];
          if (m && m.role === 'user' && !m.context) return q;
        }
      } catch {}
      return -1;
    })();
    const out = await runWithToolContext({ sessionId, snap, signal: ac.signal, outbox: null, askApproval: makeAskApproval({ send, notifyDesktop: null, signal: ac.signal }), pushEvent: (ev) => { try { send(ev); } catch {} }, stashFile: (f) => {
        try {
          const ss = (typeof session !== 'undefined' && session) ? session : null;
          if (ss && Array.isArray(ss.messages) && f) {
            /* 【2026-11-11 修·不许挂到上一轮】倒着找 + 以本轮起点封底：
             * turnStart 是闭包创建时记下的「本轮起点」下标。本轮还没有 assistant
             * 就回 -1，走下面「新建一条」的分支。（scripts/check-stashfile-turn.mjs
             * 实测四种判据里只有这个写法 4/4 全对。）
             * 不能用「最后一条 user 之后」——主人中途插话（steer 会 push 一条 user）
             * 会把本轮最终回复排除掉；也不能从 turnStart 往后找第一条——
             * 会命中工具调用那条哑巴 assistant。 */
            let ix = -1;
            for (let q = ss.messages.length - 1; q >= Math.max(0, turnStart); q--) {
              const m2 = ss.messages[q];
              if (m2 && m2.role === 'assistant' && !m2.context) { ix = q; break; }
            }
            if (ix < 0) { ss.messages.push({ role: 'assistant', content: '', at: Date.now() }); ix = ss.messages.length - 1; }
            const pvOld = Array.isArray(ss.messages[ix]._out) ? ss.messages[ix]._out : [];
            /* 【2026-12-25】同一份（key 或内容相同）→ 移走旧条目，只留最新这张（放在末尾） */
            if (f && f.path && !f.sig) { const _s = fileSigOf(f.path); if (_s) f.sig = _s; }
            if (f) {
              const pv = pvOld.filter((x) => x !== f && !sameSentFile(x, f));
              pv.push(f);
              ss.messages[ix]._out = pv;
              try { saveSession(ss); } catch {}
            }
          }
        } catch {}
      } }, () => runAgent({
      messages: wire,
      signal: ac.signal,
      sessionId,
      safeMode: !inPersonaMode(session),
      safeWord: session.mode?.word || '',
      onEvent: (ev) => {
        if (!ev) return;
        if (ev.type === 'error') console.warn('[queued] ' + sessionId + ' 出错：' + String(ev.message ?? ''));
        // 照主轮的样子写进直播缓存，前端 followLive 才画得出来
        /* 【2026-11-02 揪出来的真 bug：接续轮的工具条全丢】
         *  这里原来只认 'tool' / 'tool_result' 两个名字，可 runWithToolContext
         *  实际吐出来的是 'tool_start' / 'tool_end' —— 一个都对不上，
         *  于是被叫醒的那一轮前端只有字、没有【跑命令】【写文件】那些条。
         *  现在两边名字都认，以后再加事件名也记得往这儿补。 */
        if (ev.type === 'text' || ev.type === 'reasoning' || ev.type === 'tool' || ev.type === 'tool_result' || ev.type === 'tool_start' || ev.type === 'tool_end' || ev.type === 'whale' || ev.type === 'whale_stream_start' || ev.type === 'whale_delta' || ev.type === 'notice') {
          send(ev);
        }
      },
    }));

    repairHistory(history);
    for (const m of wire) {
      if (seen.has(m)) continue;
      /* 【2026-12-06】system / 每轮重算的 context 照旧不接，
       * 但 `_sysNote` 要接回历史（主人要求：AI 看得见的系统提示要落盘、可压缩）。
       * 详见 commitWireBack 里那段说明。 */
      if (m && (m.role === 'system' || (m.context && m._sysNote !== true))) continue;
      if (m && m._sysDropped === true) continue;
      /* 【2026-11-15】收起的旧工具结果副本不进历史（同 collapseOldToolBodies 注释） */
      if (m && m._collapsed === true) continue;
      seen.add(m);
      history.push(m);
    }
    session.updatedAt = Date.now();
    saveSession(session);
    /* 【2026-12-20 加】续跑轮干完也要记进会话记忆本（原来只有主轮记，重启后本子缺这一段） */
    try { noteTurnDigest(sessionId, session); } catch {}
    emitTurnEndJournal(sessionId, 'queued', { ok: true, turnId: live && live.turnId, startedAt: live && live.startedAt });
    // 跟主轮同一种收尾事件，前端才认得出「这一轮完了」
    send({
      type: 'done',
      at: Math.max(0, history.length - 1),
      turnTexts: [],
      queued: rest(),
      startedAt: live ? live.startedAt : Date.now(),
      queuedTurn: true,
    });
    /* 【2026-11-16 晚】叫醒/接续轮也走同一道闸：工具跑完没接话就自动续清单 */
    maybeAutoContinueAfterSilentTurn(sessionId, ac, out && out.text);
    /* 【2026-12-28】持续模式：正常收尾后再看一眼要不要自动跟进 */
    maybePersistContinue(sessionId, ac, out && out.text);
    return { ok: true, text: out && out.text, rest: rest() };
  } catch (e) {
    console.warn('[queued] 这一轮没跑成：', String(e?.message ?? e), 'sessionId =', sessionId);
    /* 【2026-11-12 主人钦定】不再往历史里落「⚠️ 这一轮断在这儿了：quit/503」这类提示
     * （主人点名删）—— 上游专属的两种提示（「抖了在重试」「额度用完」）各自的路还照落，
     * 其余断轮一律静默：send error 带 persisted:true，前端也不补画。 */
    if (ac.signal.aborted) send({ type: 'aborted', reason: String(ac.signal.reason ?? '') });
    else send({ type: 'error', message: String(e?.message ?? e), persisted: true });
    /* 【1.1.74】排队轮断流（非主人停）同样程序接回 —— 挪到 if/else 之外：
     * 语句插在 if 与 else 中间会把 else 的配对冲断（语法错）。 */
    try { maybeResumeAfterInterrupt(sessionId, ac); } catch {}
    throw e;
  } finally {
    if (live) { live.done = true; live.endedAt = Date.now(); }
    try { flushStopClosure(turn, sessionId, session); flushStopKeptInputs(turn, sessionId, session); saveSession(session); } catch {}
    turn.settled = true;
    releaseTurnRegistration(runningTurns, sessionId, turn);
    /* 【2026-11-12 续跑账收尾】跟主轮同一规矩：正常跑完清账；stop 也清（主人点了停）；
     * 其余 abort（quit/handoff）不清 —— 优雅退出/自重启的记账比我晚一步，别抢。 */
    try {
      if (!ac.signal.aborted || String(ac.signal.reason ?? '') === 'stop') dropInterrupted(sessionId);
    } catch {}
  }
}

/**
 * 这个会话有没有「上次崩了、还没跑完后半段」的标记。
 * 界面用它决定要不要在历史末尾显示一条「上次断在这儿，正在接着跑」。
 */
function peekInterruptedInfo(sessionId) {
  try {
    const info = peekInterrupted();
    if (!info || info.sessionId !== sessionId) return null;
    return { at: info.at, ageMs: info.ageMs, reason: info.reason, taskLine: info.taskLine, planned: info.planned === true };
  } catch {
    return null;
  }
}

/**
 * 会话里主人最后说的那句话（去掉程序自己插的 context 提示和系统提示）。
 * 崩之前的续跑意图要带上它 —— 模型看到「原话 + 我断在哪儿」才知道该接着干什么。
 */
/* 【2026-11-16 根治·续上提示念旧清单】
 *
 * 真出过的事：活早就干完了、清单全勾，可每次重启续上都念
 * 「清单上还没打勾的 N 步」，于是一遍遍以为自己没做完，来回空转两小时。
 *
 * 根子在记账：resume.json 里的 openSteps 是【断点那一刻】的快照。
 * 续跑提示和重启唤醒都直接照抄这份快照，从来不去读盘上的实时清单 ——
 * 快照是老黄历，念出来就是假消息。
 *
 * 做法：以 loadPlan(sessionId) 的实时结果为准；
 * 实时清单读不到（没这份清单文件）时才拿快照兜底。
 * 清单全 done → 返回 []，提示里一个字都不许再提「没做完」。
 */
function liveOpenSteps(sessionId, snapshot) {
  try {
    const p = loadPlan(sessionId);
    const steps = (p && Array.isArray(p.steps)) ? p.steps : null;
    /* 【2026-11-16 根治·清了清单还念旧账】
     * 原来这里写的是 steps.length 为真才走实时分支，于是清单被清空
     * （主人手动清了 / 收工时 plan clear 了）就又掉回快照兜底，
     * 把断点那一刻的老账重新念一遍 —— 这正是「明明做完了还在怀疑没做完」的第二条路。
     * 现在改成：只要盘上确实有这份清单（steps 是数组），就以它为准，
     * 空的也是准 —— 返回 []，一个字都不提没做完。
     * 只有真的读不到清单文件（loadPlan 抛错）才拿快照兜底。 */
    if (steps) {
      return steps
        .filter((x) => x && x.status !== 'done' && x.status !== 'skipped')
        .map((x, i) => ({ n: x.n || x.id || (i + 1), text: String(x.text || '') }));
    }
  } catch {}
  return Array.isArray(snapshot) ? snapshot : [];
}


/** 这个会话有没有清单、清单是不是已经全部打勾（没有清单 ≠ 全部做完）。 */
function planProgressOf(sessionId) {
  try {
    const p = loadPlan(sessionId);
    const steps = (p && Array.isArray(p.steps)) ? p.steps : null;
    if (!steps || !steps.length) return { hasPlan: false, allDone: false };
    return { hasPlan: true, allDone: steps.every((x) => !x || x.status === 'done' || x.status === 'skipped') };
  } catch {
    return { hasPlan: false, allDone: false };
  }
}

function lastUserLine(sessionId) {
  try {
    const session = getSession(sessionId);
    if (!session) return '';
    const msgs = session.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m || m.role !== 'user' || m.context) continue;
      /* 【2026-11-12 修·续跑提示套娃】重启续跑那条 _sysNote 也是 role:'user' ——
       * 不跳过它，下一次重启的 taskLine 就是上一条续跑提示自己，
       * 「断在主人这句话上：重启了。断点在这儿：断在主人这句话上：…」一层套一层。 */
      if (m._sysNote) continue;
      const raw = Array.isArray(m.content)
        ? m.content.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n')
        : String(m.content ?? '');
      const t = raw.trim();
      if (t) return t.replace(/\s+/g, ' ').slice(0, 300);
    }
  } catch {}
  return '';
}

/**
 * 把「上一轮没说完的半截话」从草稿补成一条正式的助手消息（带 `_recovered`）。
 *
 * 【2026-11-11 从 /api/sessions/select 里抽出来 · 重启后她说的话会永久消失】
 *
 * 这段原来只写在 `/api/sessions/select` 的处理里 —— 也就是说**得有人先打开这个会话**，
 * 半截话才会被补回历史。可开机续跑（`resumeInterruptedTurn`，启动 8 秒后自己起跑）
 * 是「还没进任何会话」就跑的，它读到的历史里没有这半截话；
 * 而那一轮收尾时 `dropDraft` 会把草稿删掉 —— 于是：
 *   · 续跑时她只看到引子里被引用的那一句「你当时正说到：…」，说得含糊，活还容易重干一遍；
 *   · 跑完之后半截话**再也不会补进历史**（草稿没了、`select` 那趟也补不上了）。
 * 实测（scripts/_t_resume_draft.mjs）：续跑的 prompt 里没有那条 assistant，
 * 跑完历史的 6 条里也没有它，随后 select 报 recovered=false —— 那句话就此永久消失。
 *
 * 所以抽成一个函数，两处都调：`select`（主人打开会话时）和续跑（起跑之前）。
 * 幂等：补完就 `dropDraft`，第二次进来 `readDraft` 返回 null 直接返回 false；
 * 正文已经收进去过（`alreadyCollected`）也只删草稿不再补第二条。
 *
 * @returns {boolean} 这次真的补进去了没有
 */
function restoreDraftHalfTurn(id) {
  const session = getSession(id);
  if (!session || !Array.isArray(session.messages)) return false;
  const draft = readDraft(id);
  // 空草稿（一个字没说、也没调过工具）读出来是 null —— 顺手把文件删掉。
  // 不删的话这种文件会一直躺在 .state/drafts 里，看目录的人会以为「有草稿没回灌」。
  if (!draft) { try { dropDraft(id); } catch { /* 删不掉不影响这一轮 */ } return false; }
  let recovered = false;
  // 干工具活的时候往往一个字正经话都没说，只有工具记录 —— 以前读到「没文字」就当没草稿，
  // 于是那一整轮（她说了「我这就去改」然后调了七八个工具）在历史里彻底蒸发。
  // 现在只要草稿里有文字**或者**有工具记录，都接回来。
  const last = session.messages[session.messages.length - 1];
  // 只有「这一轮确实缺了这条回复」才补：最后一条是 assistant、有文字、且没待办工具
  // → 真的说完了，草稿是残留，删掉。
  // 其它情况（最后是 tool / user / 空壳 assistant）都算断在半路，把话接回来。
  const tailIs = last ? last.role : '';
  const tailHasTools = !!(last && Array.isArray(last.tool_calls) && last.tool_calls.length);
  const tailHasText = !!(last && String(last.content ?? '').trim().length);
  // tool 算断在半路，别误判成「说完了」把草稿当残留删掉
  const tailFinished = tailIs === 'assistant' && tailHasText && !tailHasTools;
  if (!tailFinished) {
    /* 【2026-11-13 修·接回的话跟上面重复（主人报「重启后她说过的话全没了」，数据里
     * 其实是「已提交的还在 + 又多了一条一模一样的接回」）】
     *
     * 草稿的 text 是**整轮从头累计**的。重启前 commitWireBack 已经把前几段正文
     * 逐段收进历史了，草稿里却还留着全文 —— alreadyCollected 只认「整条指纹
     * 相等」，合并体对不上任何一条单句 → 同一段话被补成第二条。
     *
     * 现在先算「已提交覆盖」：最后一条（真人的）user 之后的 assistant 正文按序
     * 拼起来、去空白归一化。若它正好是草稿正文的前缀（同一次生成，提交的永远
     * 是草稿累计的前几段），就只把**没提交的尾巴**接回去；尾巴为空且工具也
     * 都交过了 → 草稿是纯残留，直接删，一个字都不补。 */
    const _norm = (x) => String(x || '').replace(/\s+/g, '');
    let _lastUser = -1;
    for (let k = session.messages.length - 1; k >= 0; k--) {
      const _m = session.messages[k];
      if (_m && _m.role === 'user' && !_m._sysNote) { _lastUser = k; break; }
    }
    const _tailMsgs = _lastUser >= 0 ? session.messages.slice(_lastUser + 1) : session.messages;
    const _committedText = _norm(_tailMsgs
      .filter((m) => m && m.role === 'assistant')
      .map((m) => (typeof m.content === 'string' ? m.content : ''))
      .join(''));
    const _committedTools = _tailMsgs.filter((m) => m && m.role === 'tool').length;
    const _draftText = String(draft.text || '');
    const _draftNorm = _norm(_draftText);
    const _draftTools = Array.isArray(draft.toolCalls)
      ? draft.toolCalls.filter((t) => t && t.type === 'tool_start' && t.name)
      : [];
    let body = null;
    if (_committedText && _draftNorm.startsWith(_committedText)) {
      // 按归一化计数对齐，找回原文本里「未提交尾巴」的起点
      let _need = _committedText.length, _acc = 0, _cut = 0;
      for (let k = 0; k < _draftText.length && _acc < _need; k++) {
        if (!/\s/.test(_draftText[k])) _acc++;
        _cut = k + 1;
      }
      const _restText = _draftText.slice(_cut).trim();
      const _restTools = _draftTools.length > _committedTools ? _draftTools.slice(_committedTools) : [];
      if (!_restText && _restTools.length === 0) {
        // 全都交过了：草稿是残留，删掉就完事（这就是「接回的话跟上面重复」的源头）
        dropDraft(id);
        return false;
      }
      body = draftAsMessage({ text: _restText, toolCalls: _restTools }, (n) => featureNameOfTool(n) || n);
    } else {
      /* 【2026-12-28 主人改·草稿回灌不许与已提交段落重复】
       *
       * 场景（2026-12-28 线上实测 smvwf26l5ap3c 第 126 条，2324 字）：她连续说了
       * 十几句开场白、中间穿插工具调用，每段已逐段 commitWireBack 进历史；
       * 草稿里还躺着整轮累计的全文。上面的前缀对齐认不出（提交段落与草稿
       * 累计量之间夹了 interleaving 工具段），于是整条草稿又被补回历史，
       * 屏幕上就是「重启后密密麻麻重复一遍」。
       *
       * 收法：拼出来之后按段落跟已提交的 assistant 正文逐段比对——
       * 与历史里任一整段（归一化后）完全相同的段丢掉，只留真没提交的尾巴；
       * 全丢完 → 草稿是残留，删掉不补。工具记录同理：名字已在尾部出现过的
       * 同名调用不重复补（按工具名粗筛，精确的 arg 比对在 draftAsMessage 里不好
       * 做，宁可少补一段开场白，也别整轮复读）。 */
      body = draftAsMessage(draft, (n) => featureNameOfTool(n) || n);
      if (body) {
        const _histParas = new Set();
        for (const _hm of session.messages) {
          if (!_hm || _hm.role !== 'assistant') continue;
          const _hc = typeof _hm.content === 'string' ? _hm.content : '';
          for (const _p of _hc.split(/\n{2,}/)) {
            const _np = _p.replace(/\s+/g, '');
            if (_np) _histParas.add(_np);
          }
          /* 整条也加进去：历史上单条 assistant 就是一整段话时，段落比对口径一致。 */
          const _nw = _hc.replace(/\s+/g, '');
          if (_nw) _histParas.add(_nw);
        }
        const _keepParas = String(body).split(/\n{2,}/).filter((p) => {
          const _np = p.replace(/\s+/g, '');
          return _np && !_histParas.has(_np);
        });
        const _newBody = _keepParas.join('\n\n').trim();
        if (!_newBody) {
          /* 全段都已提交过：草稿是残留，删掉不补（避免整轮复读）。 */
          try { dropDraft(id); } catch {}
          return false;
        }
        if (_newBody !== String(body).trim()) body = _newBody;
      }
    }
    if (body) {
      diagLog('draft-restored', `session=${id} len=${body.length}`);
      /* 【草稿回灌也要过内容关】—— 2026-10-29
       *
       * 这里原来只判「最后一句是主人说的」就补。可重启那一下，
       * 这一轮的话可能已经 commitWireBack 进历史了、草稿却没来得及删，
       * 于是同一段话被补成第二条。现在先问一句：这段正文历史里有没有？
       * 有就只删草稿，不再补。
       */
      /**
       * 【2026-11-16 加·断在半路的思考也要接回来】
       *
       * 主人问「各种情况下重启后思考链内容是否会落盘」，一查发现这里是个洞：
       * 跑完的那一轮会在收尾把思考挂到 `_reasoning` 上写进会话；可**跑到一半被重启**
       * 的那一轮，走的是这条草稿回灌的路 —— 草稿里明明存着 reasoning
       *（turn-draft 一直在流式写盘），这里却只把正文接回来，思考直接随草稿删掉。
       * 界面上「想过」那块就此消失，翻历史也查不到她当时在想什么。
       *
       * 现在两种分支都把思考补上：正文已在历史里的，补到最后那条 assistant 上；
       * 正文要接回来的，跟它一起入历史。已经有思考的不覆盖（那是跑完时存的正本）。
       */
      const _draftReason = String(draft.reasoning || '').trim();
      if (alreadyCollected(session.messages, { role: 'assistant', content: body })) {
        if (_draftReason) {
          for (let k = session.messages.length - 1; k >= 0; k--) {
            const m = session.messages[k];
            if (!m || m.role !== 'assistant' || m.context) continue;
            if (!String(m._reasoning || '').trim()) {
              m._reasoning = _draftReason;
              session.updatedAt = Date.now();
              saveSession(session);
              recovered = true;
              diagLog('draft-reasoning-restored', `session=${id} len=${_draftReason.length}`);
            }
            break;
          }
        }
        dropDraft(id);
      } else {
        /* 【2026-11-13 补·接回消息带 at】前端 trimTurnsForLive 现在按
         * 「ts < 直播开工时刻」保住重启前已提交的历史——接回这条必须有
         * 时间戳才判得了，不然 ts=0 会被当成「本轮的」裁掉（续跑轮直播
         * 里没有它 → 屏幕上它就消失了）。 */
        const _back = { role: 'assistant', content: body, at: Date.now(), _recovered: true };
        if (_draftReason) {
          _back._reasoning = _draftReason;
          diagLog('draft-reasoning-restored', `session=${id} len=${_draftReason.length}`);
        }
        session.messages.push(_back);
        session.updatedAt = Date.now();
        saveSession(session);
        recovered = true;
      }
    }
  }
  dropDraft(id);
  return recovered;
}

/**
 * 崩溃后自动接着跑被打断的那一轮。
 *
 * 触发时机：startServer 之后 3 秒（界面已经能画出历史了）。
 *
 * 为什么不直接用 startPeerTurn：
 *   peerTurn 的语义是「信箱里有人递话」，会往历史里塞一条「先看看信箱」的提示、
 *   跑完还要把它摘掉。续跑不是那个意思 —— 续跑是「你上一条还没答完，接着答」，
 *   用的是同一份历史，只是给模型一句临时提示（带 context 标记，不进 turns）。
 *
 * 安全闸：
 *   - 会话不在跑（主人可能刚手动重开了一轮，别插队）
 *   - 历史最后一句必须是主人的话 —— 否则说明那一轮其实已经收尾了，再补就是重复
 *   - 24 小时以前的意图不认（resume.mjs 里判）
 */
async function resumeInterruptedTurn(onlySessionId) {
  /* 【2026-11-07 改·可以指定续哪一个】
   *
   * 原来只能续「最近那一条」。现在 resume.json 里一个会话一条，
   * 开机要挨个把每个都起回来 —— 所以这里加个参数：
   *   给 sessionId → 只续那一个（开机遍历时用）
   *   不给        → 续最近那一个（POST /api/resume 这类老调用点用）
   * 不这么改的话，第二次调用永远拿到同一条（因为第一条还没删），
   * 结果要么重复续同一个、要么把别人漏掉。
   */
  /* 【2026-11-05 改·先取走改成先看一眼】
   *
   * takeInterrupted() 是「取出即删」。可续跑路上有好几道闸，任何一道没过
   * （没配模型 / 屋里的鱼关着 / 那一轮其实已经收尾）都会 return ——
   * 文件已经被删了，**下一次重启就再也没得续**。
   * 这解释了「有时候能续、有时候静悄悄」：第一次没续成，机会就用光了。
   *
   * 现在改成 peek：只有真的跑完、或者确定不可能再续（会话没了），才 drop。
   */
  const info = peekInterrupted(onlySessionId);
  diagLog('resume-enter', info ? `session=${info.sessionId}` : 'info=null（没有中断标记）');
  if (!info) return;
  const sessionId = info.sessionId;
  const session = getSession(sessionId);
  if (!session) {
    console.log('[resume] 上次崩的会话已经没了：', sessionId);
    /* 【2026-11-07】只删这一条：别的会话的断点还得留着给下一轮续 */
    try { dropInterrupted(sessionId, { force: true }); } catch (e) {}
  diagLog('resume-skip:no-session', sessionId);
    return;
  }
  /**
   * 【续跑也要看开关】—— 2026-10-27 补
   *
   * 崩之前小鱼是开着的，重启后主人可能已经关了她。
   * 不看这一眼，就会在主人明确关掉之后自己爬起来接着答。
   */
  /*
   * 【2026-11-01 主人：重启后要自己接着做，不用我催】
   *
   * 原来这里有道闸：小鱼在这个会话没开就 return。可主人关小鱼不代表
   * 那一轮没干完 —— 屋里还有别的智能体，活照样得接着干。
   * 现在改成：只要这屋里有任何一个能说话的人开着，就允许续跑。
   */
  let _anyVoice = false;
  try { _anyVoice = Boolean(fishOn(sessionId)); } catch {}
  if (!_anyVoice) {
    try {
      const _ids = groupAgentIds(sessionId) || [];
      _anyVoice = _ids.some((id) => {
        try { return mateSwitchOn(id, sessionId); } catch { return false; }
      });
    } catch {}
  }
  if (!_anyVoice) {
    console.log('[resume] 这屋里一个人都没开，不续跑：', sessionId);
    diagLog('resume-skip:nobody-on', sessionId);
    return;
  }
  const ep = activeEndpoint();
  if (!ep || !ep.apiKey) {
    console.log('[resume] 没配模型，续跑跳过');
  diagLog('resume-skip:no-endpoint', sessionId);
    return;
  }
  if (runningTurns.get(sessionId)) {
    console.log('[resume] 那个会话已经在跑了，不插队');
  diagLog('resume-skip:already-running', sessionId);
    return;
  }
  /**
   * 【2026-11-11 修·重启后她说过的那半截话永久消失】
   *
   * 草稿回灌（把上一轮没说完的半截话补成一条 `_recovered` 的 assistant 消息）
   * 原来只写在 `/api/sessions/select` 里 —— 也就是说**得先有人打开这个会话**才补。
   * 而这里是开机自续：启动 8 秒后自己起跑，那时候前端可能还没进任何会话
   * （主人开着两个会话、窗口最小化、手机端、或者这次要续的不是上次打开的那个）。
   *
   * 后果（scripts/_t_resume_draft.mjs 实测）：
   *   · 续跑拿到的历史里没有那半截话，她只看到引子里被引用的最后 600 字 —— 活容易重干；
   *   · 这一轮收尾会 dropDraft，草稿没了；之后主人再打开会话也补不上（recovered=false）
   *     → 那句话就永久没了，正是主人说的「重启后……她说过的话没了」。
   *
   * 所以起跑前先补一次（跟 select 那条路是同一个函数，幂等）。
   * 补进来那条带 `_recovered`，下面 `lastIsRecovered` 那道闸会照旧认成
   * 「这一轮没干完」→ 不会把续跑误判成「已收尾」。
   */
  try { restoreDraftHalfTurn(sessionId); } catch (e) { console.warn('[resume] 草稿回灌失败（不影响续跑）：', String(e?.message ?? e)); }
  const last = session.messages[session.messages.length - 1];
  /**
   * 【判「这一轮到底收完没有」】—— 2026-10-31 改宽
   *
   * 原来只认「最后一条是 user」，说这一轮已经收尾了就不续。
   * 可实测的断法根本不长这样：
   *   · 跑到一半被重启掐断 → 最后一条是 tool（工具刚返回，模型还没说话）
   *   · 模型刚说完「我去改」准备调工具 → 最后一条是 assistant，但话没说完活也没干
   * 这两种都被判成「收尾了」，于是重启后没人接手，主人看到的就是「小鱼干到一半自己停了」。
   *
   * 现在反过来判：**只有「最后一条是 assistant、且没有待执行的工具调用」才算真收尾**。
   * 空壳 assistant（没文字也没工具）也当作没收尾 —— 那是断在半路的疤。
   */
  const lastHasTools = !!(last && Array.isArray(last.tool_calls) && last.tool_calls.length);
  const lastHasText = !!(last && String(last.content ?? '').trim().length);
  // tool 一律算断在半路：工具刚跑完、话还没来得及说就被掐断了，这是最常见的一种
  // 【别被草稿回灌骗了】草稿会被补成一条 assistant 消息（带 _recovered），
  // 补完以后「最后一条是 assistant 有文字」就成立了 —— 可那一轮其实没干完，
  // 只是被打断后把半截话接回来了。所以先看尾巴有没有 _recovered 的痕迹。
  // 【只认「紧挨着的那一条」】草稿回灌会把半截话补成一条带 _recovered 的 assistant。
  // 补回来的那句本身绝对不能算收尾 —— 那一轮其实没干完。
  // 但如果接回来之后又追加了新的 assistant 收尾，那就是真说完了，不能再续。
  const lastIsRecovered = !!(last && last._recovered);
  const reallyFinished = !!(last && last.role === 'assistant' && lastHasText && !lastHasTools && !lastIsRecovered);
  /*
   * 【2026-11-01 主人：重启后自己接着做，别等我催】
   *
   * 「上一轮说完了」不等于「活干完了」—— 我可能是在说了句「请重启」
   * 或者「我先把这批改完」之后就收尾的，清单上还有没打勾的步骤。
   * 所以这里多问一句：清单还有剩的吗？有剩就照样续。
   */
  let _planLeft = 0;
  /*
   * 【2026-11-01 严检揪出的真 bug】
   *
   * 原来写的是 String(loadPlan(sessionId) || '') 再按行找「1. · 」开头的行。
   * 可 loadPlan 返回的是【对象】{goal, steps:[...]}，String(对象) 得到的是
   * 字面量 "[object Object]" —— 切成一行，一个也匹配不上，_planLeft 恒为 0。
   *
   * 后果：清单上明明还有 8 步没做，续跑却每次都判「清单也清空了」直接跳过
   * （diag.log 里那条 resume-skip:finished 就是它）。主人看到的就是
   * 「重启完一片安静，得自己再催一句」。
   */
  try {
    const _p = loadPlan(sessionId);
    const _steps = (_p && Array.isArray(_p.steps)) ? _p.steps : [];
    _planLeft = _steps.filter((x) => x && x.status !== 'done' && x.status !== 'skipped').length;
  } catch {}
  /* 【2026-11-05 加·有明确意图就不再猜】
   *
   * resume.json 是「有活没干完」那一刻写的（写的时候最清楚），
   * 里面带 intent:'continue'。既然写了，就不该再拿「最后一条消息长得像不像收尾」去推翻它。
   *
   * 不加这一条的话，主人让她重启、她刚好说完一句完整的话、清单又是空的 ——
   * 就会被判成「已完成」直接跳过，表现就是「有时候只是重启，没有续上」。
   */
  const _explicitIntent = String(info && info.intent || '') === 'continue';
  if (reallyFinished && !_planLeft && !_explicitIntent) {
    console.log('[resume] 上一轮说完了、清单也清空了，不用续');
    diagLog('resume-skip:finished', sessionId);
    return;
  }
  if (reallyFinished && !_planLeft && _explicitIntent) {
    console.log('[resume] 上一轮表面说完了，但重启前明确记了「要接着做」—— 照续');
    diagLog('resume-go:intent', sessionId);
  }
  if (reallyFinished && _planLeft) {
    console.log('[resume] 上一轮说完了，但清单还剩 ' + _planLeft + ' 步没做 —— 接着干');
    diagLog('resume-go:plan-left(' + _planLeft + ')', sessionId);
  }
  /* 【2026-11-02 修】这里原来直接写 { ac, ... } 又用 ac.signal、snap，
   *  两个变量在这个函数里根本没定义 —— 一进续跑就抛「ac is not defined」，
   *  被外层 catch 吞掉，表现成「重启后不接着干，日志只到 resume-enter」。
   *  跟上面叫她起来那一轮是同一个错（那边修过又抄漏了）。 */
  const ac = new AbortController();
  const snap = {};
  const turn = { ac, done: null, resumeTurn: true, startedAt: Date.now(), settled: false, stopKeptInputs: [] };
  runningTurns.set(sessionId, turn);
  /* ══════════════════════════════════════════════════════════════════
     【2026-11-14 主人问「为什么这次只有干活鱼还在跑」· 续跑轮漏记账】
     账在 peek/take 时就被删了。续跑这一轮如果**中途再被掐**（程序退出、
     上游 408），下次重启就无账可续 —— 小白曦、检查鱼就是这样掉队的：
     01:04 续上、01:05 又断在 tool 上、01:06 重启时已经没记录了。
     现在续跑轮开局也记一笔；跑完靠 reallyFinished 那道闸自然不续，
     不会因为账还在就重复续。
     ══════════════════════════════════════════════════════════════════ */
  try {
    markInterrupted({
      planned: true,   /* 【2026-11-16】这条提示不为「重启/退出」出现（见 resume.mjs 的 planned） */
      sessionId,
      text: String((info && info.text) || ''),
      reason: '续跑轮又被打断了（程序退出 / 上游断了）',
      taskLine: String((info && info.taskLine) || ''),
      openSteps: Array.isArray(info && info.openSteps) ? info.openSteps : [],
      intent: 'continue',
      autoResume: true,
    });
  } catch { /* 记不上账不挡这一轮开跑 */ }
  /**
   * 【2026-11-08 真修·续跑轮要有自己的事件出口】
   *
   * 昨天我把 `onEvent: () => {}` 改成 `send(ev)` 就以为修好了 —— 其实没有：
   * `send` 不是模块级函数，它只在 /api/chat（8181）和 startQueuedTurn（2789）
   * 里各自局部定义。这里一调就抛 ReferenceError，被 try/catch 吞掉，
   * 事件照样一个都进不了 live。主人问「自动重启续上是不是会导致
   * 在运行但我看不到在运行」——答案是**会，而且昨天那次没修动**。
   *
   * 现在照 startQueuedTurn 的样子补齐：开一个 live，定义局部 send。
   * 这样 pushEvent（工具事件）和 onEvent（正文/报错）两条路都能写进
   * live.events，前端 followLive 画得出来，/api/running 的 events 也会涨，
   * 看门狗不再把它误判成「真空转空挂 12 分钟」。
   */
  const live = openLiveForQueuedTurn(sessionId);
  const send = (ev) => {
    /* 【2026-11-12 修·插话后她说话不渲染（主人报）】
     * 原来这里只 live.events.push —— items 从来不进，而前端照 items 画。
     * 实测现场：events 912 条在涨、items 冻在 1 条（主人的插话），
     * 接续轮她说再多屏幕上全看不见。现在跟主轮共用 appendLiveCache：
     * 合并 / seq+rev / items / 封顶 / 压薄 一套不落。 */
    if (!live) return;
    try { appendLiveCache(live, { ...ev, at: Date.now() }); } catch {}
  };
  try {
    const history = session.messages;
    /* 【2026-11-19 加】把「砍掉的工具调用」收下来 —— 见 agent.mjs repairHistory 的注释。
     * 不说这一句，模型会以为自己刚才什么都没干，把已经生效的操作再执行一遍。 */
    const _repair = { dropped: [] };
    // 仅读已落盘的快照。内存结果可能还没提交，不能据此忽略待恢复记录。
    const _savedHistory = loadSession(sessionId)?.messages;
    const _live = liveTools(sessionId, _savedHistory);
    repairHistory(history, _repair);
    const _pending = [];
    {
      const seenKey = new Set();
      for (const item of [..._repair.dropped, ..._live]) {
        if (!item?.name) continue;
        const key = item.name + '\u0000' + item.args;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        _pending.push(item);
      }
    }
    try { diagLog('resume-tools:' + _pending.length + '（账本 ' + _live.length + ' / 历史 ' + (Array.isArray(_repair.dropped) ? _repair.dropped.length : 0) + '）', sessionId); } catch {}
    // 这句是给模型的临时提示，不是主人说的 —— 打 context 标记，
    // 这样它不进 turns、不参与压缩、跑完摘掉。
    const _liveOpen = liveOpenSteps(sessionId, info && info.openSteps);
    /* 【2026-12-28 主人改·续跑只叫醒，不复读】
     *
     * 原话：「续跑会把一大段话再发给会话ai吗？会话ai自己不是能看到会话以前的内容吗？
     * 不应该是重启后仅叫醒就行吗？」
     *
     * 复盘（2026-12-28 线上实测）：原来这里拼三段复读 ——「上一段我说到的最后一句」
     * 截尾 600 字（多步开场白拼成一条时就是十几句连排，密得像满屏字）、「主人最后
     * 说的是」截 300 字、清单未打勾步骤逐条列，外加上一段思考原文与开口提示。
     * 可这些内容历史里全都有：会话正文、清单工具结果、_reasoning 都在，模型醒来
     * 本来就看得见。复读只会白占上下文，还把同一段话塞两遍。
     *
     * 所以现在只留**历史里没有的新事实**：
     *   · 中断那一刻**已经开始跑、结果没回来**的工具（点名+参数）——历史里看不见，
     *     这是唯一真需要提醒的：可能已生效，别原样再执行一遍（2026-11-19 那条实测
     *     保留：追加命令被强杀重启后计数从 1 变 2）；
     *   · 清单未打勾的**步数**（不列正文，步骤模型自己在历史/清单里读得到）；
     *   · 本轮的开场提示（TURN_MODE_HINT，每轮本来就有，这里不再重复拼）。
     * 其余（我说过什么、主人说过什么、清单原文、上一段思考）一律不再复读——
     * 它们都在历史里，模型看得见。
     * 判据沿用老口径：清单全打勾 → 明说没有剩余步骤（这句是新事实，防回头重做）。
     */
    const _planProg = planProgressOf(sessionId);
    /* 悬空工具只点名：名字+参数都保留（参数是确认副作用的依据），但不再整段复述。 */
    const _pendingLine = (Array.isArray(_pending) && _pending.length)
      ? '\n⚠ 重启那一刻这几个工具已经开始跑、结果没等到（可能已生效，别原样再执行一遍）：'
        + _pending.map((d) => `\n  · ${d.name}${d.args ? '（' + d.args + '）' : ''}`).join('')
        + '\n先确认实际效果，做成了就往下走，确实没做成再补。'
      : '';
    const _planLine = (Array.isArray(_liveOpen) && _liveOpen.length)
      ? ('\n清单还剩 ' + _liveOpen.length + ' 步没打勾，照清单往下做（步骤在历史里，不在此复述）。')
      : (_planProg.allDone
          ? '\n清单已全部打勾做完，没有剩余步骤——别回头重做、别重新验证已经成立的事。'
          : '');
    history.push({
      role: 'user',
      content:
        '（上一轮跑到一半被打断了（程序重启 / 崩溃 / 被关掉都算）。你现在是在**接着**那一轮做，' +
        '不是重新开始；已经说过的话都在记录里，从断的地方直接往下做，别从头复述、别问要不要继续。）' +
        _pendingLine +
        _planLine,
      context: true,
      /* 【2026-11-19 加·不标这个就白写了】runAgent 进来会重建 system + context，
       * 判据是 `!m.context` —— 这条警告也是 user+context，会被当成「旧副本」踢掉。
       * 之前「点名被打断的工具」一直没生效，根子就在这儿。 */
      resumeNote: true,
      /* 【2026-12-06】同上：续跑警告是「这一次续上」的引子，不是事实记录。
       * 这一轮用完就该消失（跑完由下面按文案开头摘掉），不许沉淀成历史。 */
      _sysDropped: true,
    });
    const wire = history.slice();
    // 【2026-10-31 主人要求】老的、已经收起来的工具结果不进上下文，只留一句摘要；
    // 正在干的最近几条保持完整。只改 wire 里的副本，history 原样不动。
    collapseOldToolBodies(wire, 6);
    const seen = new Set(history);
    /* 【2026-11-11 修·stashFile 不许挂到上一轮】本轮起点：此刻最后一条正主 user 消息的下标。
     * 闭包创建时取一次就够 —— runAgent 的 refreshSystem 重建的是 wire（history.slice() 副本），
     * session.messages 不动，这个下标全程安全（scripts/check-stashfile-turn.mjs 第三组钉的就是这条）。
     * 往回找 assistant 时以它封底：本轮还没有自己的回复就老老实实新建一条，
     * 绝不把 worker 发的文件挂到上一轮那句去。 */
    const turnStart = (() => {
      try {
        const ms = session.messages;
        for (let q = ms.length - 1; q >= 0; q--) {
          const m = ms[q];
          if (m && m.role === 'user' && !m.context) return q;
        }
      } catch {}
      return -1;
    })();
    /* ── 【2026-11-15 修·续跑轮整段不落盘（检查鱼 23:14→23:39 全丢）】────────
     * 主轮（/api/chat）的 onEvent 有两道落盘：
     *   ① 正文增量进草稿（saveDraft，节流）；
     *   ② 每跑完一个工具就把「齐了的工具组」接进正式历史并 saveSession。
     * 续跑轮原来只有 send(ev) —— 推给 live 就完事，整轮跑多久都不写盘，
     * 只在收尾 saveSession 一次。于是这一轮再被重启掐断（15:38 那次），
     * 几十分钟的对话一个字都不剩，主人看到的就是「压根没落盘」。
     *
     * 这里按主轮同一口径补齐：正文进草稿、每个 tool_end 提交+写盘。
     * 收尾照旧 dropDraft（不然下次重启草稿会被当成半截话补进历史，重复一条）。
     * ──────────────────────────────────────────────────────────────── */
    const _draft = { text: '', reasoning: '', tools: [], startedAt: Date.now() };
    const _shouldDraft = makeDraftThrottle();

    /** 把 wire 里「工具都回来了」的组接进 history 并写盘（等价于主轮的 commitToolsNow） */
    const _commitResumeToolsNow = () => {
      try {
        const doneIds = new Set();
        for (const m of wire) {
          if (m && m.role === 'tool' && m.tool_call_id) doneIds.add(String(m.tool_call_id));
        }
        let added = 0;
        for (const m of wire) {
          if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
          if (m.context || seen.has(m)) continue;
          let all = true;
          for (const tc of m.tool_calls) {
            if (!doneIds.has(String(tc && tc.id ? tc.id : ''))) { all = false; break; }
          }
          if (!all) continue;
          const key = m.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',');
          let already = false;
          for (let k = Math.max(0, history.length - 40); k < history.length; k++) {
            const h = history[k];
            if (!h || h.role !== 'assistant' || !Array.isArray(h.tool_calls)) continue;
            if (h.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',') === key) { already = true; break; }
          }
          if (already) { seen.add(m); continue; }
          seen.add(m);
          if (!m._at) m._at = Date.now();
          history.push(m);
          added += 1;
        }
        if (!added) return 0;
        for (const m of wire) {
          if (!m || m.role !== 'tool' || seen.has(m)) continue;
          const id = String(m.tool_call_id || '');
          if (!id) continue;
          let ownerIn = false;
          for (let k = Math.max(0, history.length - 40); k < history.length; k++) {
            const h = history[k];
            if (h && h.role === 'assistant' && Array.isArray(h.tool_calls) &&
                h.tool_calls.some((t) => String(t && t.id ? t.id : '') === id)) { ownerIn = true; break; }
          }
          if (!ownerIn) continue;
          seen.add(m);
          history.push(m);
        }
        try { saveSession(session); } catch {}
        /* 【2026-11-16 同一条坑，续跑轮也一样】提交完就把草稿水位清掉，
         * 否则下次重启会把整轮累计的碎片再拼成一条大消息。 */
        try {
          _draft.text = '';
          _draft.tools = [];
          try { _shouldDraft(0, true); } catch (e) {}
        } catch (e) {}
        return added;
      } catch { return 0; }
    };

    const _onResumeEvent = (ev) => {
      try { send(ev); } catch {}
      try {
        if (!ev || typeof ev !== 'object') return;
        if (ev.type === 'text') {
          if (ev.notice || !ev.text) return;      /* 提醒不是她说的正文，别进草稿 */
          _draft.text += ev.text;
          if (_shouldDraft(_draft.text.length)) {
            saveDraft(sessionId, { text: _draft.text, reasoning: _draft.reasoning, toolCalls: _draft.tools, startedAt: _draft.startedAt });
          }
        } else if (ev.type === 'reasoning') {
          _draft.reasoning += String(ev.text || '');
          /* 【2026-11-17 主人要求·思考也要留】续跑这条路径原来只存内存，
           * 重启就丢；现在跟正文一样节流落盘。 */
          if (_shouldDraft(_draft.reasoning.length)) {
            saveDraft(sessionId, { text: _draft.text, reasoning: _draft.reasoning, toolCalls: _draft.tools, startedAt: _draft.startedAt });
          }
        } else if (ev.type === 'flush_draft') {
          /* 断流瞬间强制落盘（同主轮口径） */
          try {
            if (ev.text) _draft.text = _draft.text || String(ev.text);
            saveDraft(sessionId, { text: _draft.text, reasoning: _draft.reasoning, toolCalls: _draft.tools, startedAt: _draft.startedAt });
            diagLog('flush-draft-resume', sessionId + ' text=' + _draft.text.length);
          } catch { /* 落盘失败不影响重连 */ }
        } else if (ev.type === 'tool_start' || ev.type === 'tool_end') {
          _draft.tools.push({ type: ev.type, name: ev.name, at: Date.now() });
          saveDraft(sessionId, { text: _draft.text, reasoning: _draft.reasoning, toolCalls: _draft.tools, startedAt: _draft.startedAt });
          if (ev.type === 'tool_end') _commitResumeToolsNow();
        }
      } catch { /* 落盘失败不该影响这一轮 */ }
    };


    const out = await runWithToolContext({ sessionId, snap, signal: ac.signal, outbox: null, askApproval: makeAskApproval({ send, notifyDesktop: null, signal: ac.signal }), pushEvent: (ev) => { try { send(ev); } catch {} }, stashFile: (f) => {
        try {
          const ss = (typeof session !== 'undefined' && session) ? session : null;
          if (ss && Array.isArray(ss.messages) && f) {
            /* 【2026-11-11 修·不许挂到上一轮】倒着找 + 以本轮起点封底：
             * turnStart 是闭包创建时记下的「本轮起点」下标。本轮还没有 assistant
             * 就回 -1，走下面「新建一条」的分支。（scripts/check-stashfile-turn.mjs
             * 实测四种判据里只有这个写法 4/4 全对。）
             * 不能用「最后一条 user 之后」——主人中途插话（steer 会 push 一条 user）
             * 会把本轮最终回复排除掉；也不能从 turnStart 往后找第一条——
             * 会命中工具调用那条哑巴 assistant。 */
            let ix = -1;
            for (let q = ss.messages.length - 1; q >= Math.max(0, turnStart); q--) {
              const m2 = ss.messages[q];
              if (m2 && m2.role === 'assistant' && !m2.context) { ix = q; break; }
            }
            if (ix < 0) { ss.messages.push({ role: 'assistant', content: '', at: Date.now() }); ix = ss.messages.length - 1; }
            const pvOld = Array.isArray(ss.messages[ix]._out) ? ss.messages[ix]._out : [];
            /* 【2026-12-25】同一份（key 或内容相同）→ 移走旧条目，只留最新这张（放在末尾） */
            if (f && f.path && !f.sig) { const _s = fileSigOf(f.path); if (_s) f.sig = _s; }
            if (f) {
              const pv = pvOld.filter((x) => x !== f && !sameSentFile(x, f));
              pv.push(f);
              ss.messages[ix]._out = pv;
              try { saveSession(ss); } catch {}
            }
          }
        } catch {}
      } }, () => runAgent({
      messages: wire,
      signal: ac.signal,
      sessionId,
      safeMode: !inPersonaMode(session),
      safeWord: session.mode?.word || '',
      /* 【2026-11-01 谁排第一谁干活】续跑也走主声，不能固定成默认人设 */
      agentId: (() => { try { return String(mainAgentId(sessionId, (id) => mateSwitchOn(id, sessionId)) || ''); } catch { return ''; } })(),
      /* 【2026-11-08 修·自动续跑那一轮是「哑」的】
       *
       * 原来是 `onEvent: () => {}` —— 续跑轮吐的字、调的工具、报的错，
       * 一个都不往 live 推。于是界面上「什么都没发生」，/api/running
       * 一直显示 events:0，主人发消息只看见自己那句，没人回、也没开工。
       * 更要命的是看门狗：没有事件就判「真空转」，得等 12 分钟才掐。
       *
       * 现在跟主轮一样接上 send()。看得见，看门狗也能按「等模型」那档早点管。 */
      onEvent: (ev) => { _onResumeEvent(ev); },
    }));
    repairHistory(history);
    for (const m of wire) {
      if (seen.has(m)) continue;
      /* 【2026-12-06】system / 每轮重算的 context 照旧不接，
       * 但 `_sysNote` 要接回历史（主人要求：AI 看得见的系统提示要落盘、可压缩）。
       * 详见 commitWireBack 里那段说明。 */
      if (m && (m.role === 'system' || (m.context && m._sysNote !== true))) continue;
      if (m && m._sysDropped === true) continue;
      /* 【2026-11-15】收起的旧工具结果副本不进历史（同 collapseOldToolBodies 注释） */
      if (m && m._collapsed === true) continue;
      seen.add(m);
      history.push(m);
    }
    /* 把接引那句摘掉：它只是这一轮的引子。
     *
     * 【2026-11-16 修·判据跟文案对不上，等于从来没摘过】
     *
     * 主人问：「重启续上时会把我说过的话再以我的署名发一遍给ai吗？」
     * 查下来：界面上不会（前端有 `if (turn.context) return`），
     * 但这句提示**一直留在 session.messages 里**，每轮都发给模型 ——
     * 检查鱼那个会话里攒了 8 条，每条还内嵌着「主人当时的原话：「…」」，
     * 模型每轮都能重读一遍主人说过的话。
     *
     * 根子在这里：push 的正文是「（上一轮跑到一半被打断了（程序重启 / 崩溃 / 被关掉都算）…」，
     * 而这里找的是「程序崩了，进程被强杀」—— 两句话根本不是一回事，
     * 条件永远不成立，所以一条都没摘掉。
     *
     * 现在：按真实文案的**开头**判（两种历史文案都覆盖），
     * 并且顺带把「上一轮跑到一半被打断」的重复条目一起清干净。 */
    const _resumeMarks = ['（上一轮跑到一半被打断了', '程序崩了，进程被强杀'];
    for (let k = history.length - 1; k >= 0; k--) {
      const m = history[k];
      if (!m || !m.context || m.role !== 'user') continue;
      const _c = String(m.content || '');
      if (_resumeMarks.some((mk) => _c.includes(mk))) history.splice(k, 1);
    }
    session.updatedAt = Date.now();
    saveSession(session);
    /* 【2026-11-15】这一轮收尾 = 正文已经接回历史、也写盘了，草稿那份该作废。
     * 不删的话下次重启 restoreDraftHalfTurn 会把这段当成「半截话」再补一条，
     * 屏幕上就是同一段话出现两遍（补草稿那条路自己也是幂等的，但没必要留着）。 */
    try { dropDraft(sessionId); } catch {}
    /* 【2026-12-20 加】续跑轮干完也要记进会话记忆本（原来只有主轮记，重启后本子缺这一段） */
    try { noteTurnDigest(sessionId, session, info && (info.taskLine || lastUserLine(sessionId))); } catch {}
    emitTurnEndJournal(sessionId, 'resume', { ok: true, turnId: live && live.turnId, startedAt: live && live.startedAt });
    /* 【2026-11-05 修·续跑那一轮没有用量】
     *
     * 主人报「自动重启后没显示这一轮时长」。查下来是：续跑这条路跑完只打了日志、
     * 返回了文字，**从来没把 out.usage 存进会话** —— 而界面上的 tokens 和时长
     * 都是从会话文件里的 _usage 读的。所以那一轮整行都是空的。
     *
     * 字段跟 /api/chat 那条主路保持一致（白名单那几个），_ms 也带上。
     * 挂到最后一条「主人的话」上，跳过 context 那种临时引子。
     */
    if (out && out.usage) {
      try {
        const msgs = session.messages;
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i];
          if (m && m.role === 'user' && !m.context) {
            m._usage = {
              prompt_tokens: Number(out.usage.prompt_tokens ?? 0),
              completion_tokens: Number(out.usage.completion_tokens ?? 0),
              total_tokens: Number(out.usage.total_tokens ?? 0),
              context_tokens: Number(out.usage.prompt_tokens ?? 0),
              calls: Number(out.usage.last_calls ?? 0),
              _ms: Number(out.usage._ms ?? 0),
            };
            break;
          }
        }
        saveSession(session);
      } catch (e) { /* 存不上不影响续跑本身 */ }
    }

    /* 【2026-11-05 加】真跑完了才算用掉这份意图 —— 失败/中途 return 的都留着，下次还能试。
     * 【2026-11-07 改】只删这一个会话的那条：别的会话还排队等着续，
     * 原来无参调用会把整个文件端掉，于是第二个会话永远续不上。 */
    try { dropInterrupted(sessionId, { force: true }); } catch (e) {}

    console.log('[resume] 续跑跑完了：', sessionId, out && out.text ? `（${String(out.text).length} 字）` : '');
    diagLog('resume-done', `session=${sessionId} textLen=${out && out.text ? String(out.text).length : 0}`);
    /* 【2026-11-16 晚】续跑轮也走同一道闸（和主路/叫醒轮口径一致） */
    maybeAutoContinueAfterSilentTurn(sessionId, ac, out && out.text);
    /* 【2026-12-28】持续模式：正常收尾后再看一眼要不要自动跟进 */
    maybePersistContinue(sessionId, ac, out && out.text);
    return { ok: true, sessionId, text: out && out.text };
  } catch (e) {
    console.warn('[resume] 续跑这一轮没跑成：', String(e?.message ?? e), 'sessionId =', sessionId);
    diagLog('resume-fail', `session=${sessionId} ${String(e?.message ?? e)}`);
    return { ok: false, sessionId, error: String(e?.message ?? e) };
  } finally {
    turn.settled = true;
    releaseTurnRegistration(runningTurns, sessionId, turn);
  }
}

/**
 * 把一个本地文件按 Range 请求发出去（206 分段 / 200 整包 / 416 越界）。
 *
 * 为什么抽出来：`<video>` 和 `<audio>` 的进度条全靠 206 分段。
 * 只回 200 整包的话，浏览器必须先下完才能播、拖到哪儿都重头来 ——
 * 表现就是「进度条拖不动」。以前 /api/attach/raw 有 Range，
 * 而出件箱的 /api/attach/outbox-out 忘了写，主人发的视频正好全走那条，
 * 于是拖不动，查了半天还以为是文件本身的问题。
 *
 * @param {object} req
 * @param {object} res
 * @param {string} file 绝对路径
 * @param {object} opts
 * @param {string} opts.mime Content-Type
 * @param {string} [opts.disposition] Content-Disposition 的 type（inline / attachment）
 * @param {string} [opts.filename] 下载时用的文件名
 * @returns {boolean} 是否已经接管了这次响应
 */
function sendFileWithRange(req, res, file, { mime, disposition = 'inline', filename = '' } = {}) {
  let size = 0;
  try {
    const st = statSync(file);
    if (!st.isFile()) return false;
    size = st.size;
  } catch {
    return false;
  }

  const head = {
    'Content-Type': mime || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };
  const name = filename || (String(file).split(/[\\/]/).pop() || 'file');
  if (disposition === 'attachment') {
    // 中文文件名走 RFC 5987，老浏览器退回 filename=
    head['Content-Disposition'] = "attachment; filename*=UTF-8''" + encodeURIComponent(name);
  } else {
    head['Content-Disposition'] = "inline; filename*=UTF-8''" + encodeURIComponent(name);
  }

  const pipe = (opts) => {
    const s = createReadStream(file, opts);
    s.on('error', (e) => {
      console.warn('[attach] 读取中断：' + (e && e.message));
      try {
        res.destroy();
      } catch {}
    });
    s.pipe(res);
  };

  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
  if (!m || size <= 0) {
    res.writeHead(200, { ...head, 'Content-Length': size });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    pipe();
    return true;
  }

  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null) {
    // bytes=-N 表示「最后 N 字节」
    const n = end ?? 0;
    start = Math.max(0, size - n);
    end = size - 1;
  } else if (end === null || end >= size) {
    end = size - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` });
    res.end();
    return true;
  }

  res.writeHead(206, {
    ...head,
    'Content-Range': `bytes ${start}-${end}/${size}`,
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  pipe({ start, end });
  return true;
}

/**
 * 背景视频。必须支持 Range：
 * - <video loop> 要靠 206 才能边下边播，整段 200 会让它等到下载完；
 * - 只播 skin.mjs 认定的那一份（内置素材，或用户自己填的路径），
 *   前端塞 path 参数我一律不认，免得变成任意文件读取。
 */
function serveSkinVideo(req, res) {
  const file = skinVideoPath();
  if (!file) return json(res, 404, { error: '没有视频素材' });

  let size = 0;
  try {
    const st = statSync(file);
    if (!st.isFile()) return json(res, 404, { error: '没有视频素材' });
    size = st.size;
  } catch {
    return json(res, 404, { error: '读不到视频素材' });
  }

  const head = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    /* 【2026-11-13 修·重启慢】URL 带 mtime 版本号（前端 /api/skin 拿 videoVer 拼进 URL），
     * 内容变了版本号就变、URL 跟着变 —— 所以这里可以放心给一年 immutable：
     * 片子没换时 Chromium 直接吃磁盘缓存，开屏不再全量重拉 10.6MB。
     * 原来是 no-store + 前端 Date.now() 防缓存戳，双重保险变成双重浪费。 */
    'Cache-Control': 'public, max-age=31536000, immutable',
  };

  // 流必须挂 error：文件在播放途中消失（老的 portable 临时解包目录就是这样）时，
  // 不处理会变成主进程未捕获异常弹窗，还连带把服务拖死。
  const pipe = (opts) => {
    const s = createReadStream(file, opts);
    s.on('error', (e) => {
      console.warn('[skin] 视频读取中断：' + (e && e.message));
      try {
        res.destroy();
      } catch {}
    });
    s.pipe(res);
  };

  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
  if (!m) {
    res.writeHead(200, { ...head, 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    pipe();
    return;
  }

  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null) {
    // bytes=-N：要最后 N 个字节
    const n = end ?? 0;
    start = Math.max(0, size - n);
    end = size - 1;
  } else if (end === null || end >= size) {
    end = size - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` });
    return res.end();
  }

  res.writeHead(206, {
    ...head,
    'Content-Range': `bytes ${start}-${end}/${size}`,
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') return res.end();
  pipe({ start, end });
}

/** 按扩展名给音乐一个像样的 Content-Type，浏览器才肯直接播 */
function musicMime(file) {
  const ext = String(file).split('.').pop().toLowerCase();
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'm4a' || ext === 'aac' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'ogg' || ext === 'oga') return 'audio/ogg';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'flac') return 'audio/flac';
  if (ext === 'webm') return 'audio/webm';
  return 'application/octet-stream';
}

/**
 * 背景音乐。跟视频一样必须支持 Range（音频播放器要拖进度条），
 * 而且只播 skin.mjs 认定的那一份，不接受前端传路径。
 */
function serveSkinMusic(req, res) {
  const file = skinMusicPath();
  if (!file) return json(res, 404, { error: '没有背景音乐' });

  let size = 0;
  try {
    const st = statSync(file);
    if (!st.isFile()) return json(res, 404, { error: '没有背景音乐' });
    size = st.size;
  } catch {
    return json(res, 404, { error: '读不到背景音乐' });
  }

  const head = {
    'Content-Type': musicMime(file),
    'Accept-Ranges': 'bytes',
    /* 【2026-11-13 修·重启慢】同视频：URL 带音乐文件 mtime 版本号 → immutable 缓存。 */
    'Cache-Control': 'public, max-age=31536000, immutable',
  };

  const pipe = (opts) => {
    const s = createReadStream(file, opts);
    s.on('error', (e) => {
      console.warn('[skin] 音乐读取中断：' + (e && e.message));
      try {
        res.destroy();
      } catch {}
    });
    s.pipe(res);
  };

  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
  if (!m) {
    res.writeHead(200, { ...head, 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    pipe();
    return;
  }

  let start = m[1] === '' ? null : Number(m[1]);
  let end = m[2] === '' ? null : Number(m[2]);
  if (start === null) {
    const n = end ?? 0;
    start = Math.max(0, size - n);
    end = size - 1;
  } else if (end === null || end >= size) {
    end = size - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` });
    return res.end();
  }

  res.writeHead(206, {
    ...head,
    'Content-Range': `bytes ${start}-${end}/${size}`,
    'Content-Length': end - start + 1,
  });
  if (req.method === 'HEAD') return res.end();
  pipe({ start, end });
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (name.includes('..')) return json(res, 400, { error: 'bad path' });
  try {
    const data = await readPublic(name);
    const type = name.endsWith('.html')
      ? 'text/html; charset=utf-8'
      : name.endsWith('.js')
        ? 'text/javascript; charset=utf-8'
        : name.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'application/octet-stream';
    const head = { 'Content-Type': type, 'Cache-Control': 'no-store' };

    /**
     * 手机壳第一次进来时地址里带 ?token=…，这里顺手把它种成 cookie。
     *
     * 为什么要 cookie：WebView 里页面自己发的 fetch 带不上自定义头（loadUrl 的
     * Map 只对主框架生效），token 放 URL query 也不行 —— 页面代码全是绝对路径
     * '/api/xxx'，绝对路径不继承文档的 query。只有 cookie 是浏览器自动带的，
     * 页面一行都不用改。种上之后后面所有请求 checkAccess 都能认出来。
     *
     * httpOnly 关掉是故意的：页面自己不需要读它，但关掉便于以后在手机上排查；
     * 这是内网自建服务，token 本来也只在局域网里有意义。
     */
    const qTok = (url.searchParams.get('token') || '').trim();
    if (qTok && name.endsWith('.html')) {
      head['Set-Cookie'] =
        `xy_token=${encodeURIComponent(qTok)}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }

    res.writeHead(200, head);
    res.end(data);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

// 打包版首启把内置短片复制到可写的数据目录，之后只从那份读。
// 必须赶在第一个 /api/skin/video 请求之前。
ensureBundledVideo();
// 内置背景音乐同理（壁纸那首抽出来的曲子），赶在 /api/skin/music 之前。
ensureBundledMusic();

/** 本机请求？手机配对守卫用它决定要不要记设备、要不要放行 */
function isLoopbackReq(req) {
  const a = String(req.socket?.remoteAddress || '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

/** 现在监听的实际端口（listen 之前是 0，配对页拿到也没用，所以用它兜底） */
let listeningPort = 0;
let archiveWork;

/**
 * 最近一次「模型地址通不通」的体检结果，给界面上的提示条用。
 *
 * 为什么要有这个变量：2026-10-26 主人一上午都在看「连接一直断」，
 * 而真正的原因是 models.json 里的地址被写成了 127.0.0.1:18599 ——
 * 一个根本不存在的本地服务。这个错误是静态的、可提前发现的，
 * 却要等到发消息、重试三十次、攒出那句含糊的「连接一直断」才露头。
 * 所以启动时探一次，结果存在这儿，/api/health 带出去，界面直接显示。
 * 形状：{ ok, host, port, reason, ms, baseURL, at }，没探过就是 null。
 */
let lastProbe = null;

/**
 * 立刻重新探一次并更新 lastProbe。切模型 / 改模型之后调。
 * 失败不抛，体检本身不该把正常操作带崩。
 */
async function refreshProbe(baseURL) {
  try {
    const ep = baseURL ? { baseURL } : activeEndpoint();
    const r = await probeEndpoint(ep.baseURL, { timeoutMs: 3000 });
    lastProbe = { ...r, baseURL: ep.baseURL, at: Date.now() };
  } catch (err) {
    lastProbe = {
      ok: false,
      host: '',
      port: 0,
      reason: String(err?.message ?? err),
      ms: 0,
      baseURL: baseURL || '',
      at: Date.now(),
    };
  }
  return lastProbe;
}

/**
 * 【2026-11-25 加·睡眠/休眠醒来后续跑】
 *
 * 检测在 electron/main.cjs（powerMonitor 的 suspend/resume + 5 秒心跳做时间跳变
 * 二次确认），判定为真唤醒后 POST /api/wake/resume 打进来，这里负责：
 *   ① 先探活（网没回来就 5s/15s/45s 退避，最多 3 次）；
 *   ② 扫「标记 running 但超过 XY_WAKE_STALL_MS 没新事件、且没有活的流」的会话；
 *   ③ 掐掉残骸、记一笔 resume.json，然后走**已有的** resumeInterruptedTurn 接回来。
 *
 * 为什么不另写一套续跑：开机续跑、退出续跑、崩溃续跑走的都是
 * resumeInterruptedTurn（diag 里那条 resume-enter）。睡醒本质上就是
 * 「这一轮被冻住了」的另一种断法，接回来该是同一套 —— 两套迟早会分叉。
 */
const wakeResumer = createWakeResumer({
  runningTurns,
  liveLogs,
  getSession,
  markInterrupted,
  resumeInterruptedTurn,
  refreshProbe,
  activeEndpoint,
  diagLog,
  env: process.env,
});
/* 让门禁 / 排障能确认它真的被建起来了（没被 tree-shake 掉、阈值读得到）。 */
globalThis.__xyWakeResumer = wakeResumer;
globalThis.__xyWakeStallMs = () => wakeStallMs(process.env);

function currentPort() {
  try {
    const a = server.address();
    if (a && typeof a === 'object' && a.port) return a.port;
  } catch {}
  return listeningPort || config.port;
}

/* ---- 文件预览 + 改动 diff（preview-fixer · 2026-11-11）----
 * 两条只读小接口，给界面的预览抽屉（#fileView）和气泡上的「查看改动」用。
 *
 * 【安全边界】抄 tools.mjs safePath 的工作区那一道（relative 不越界才算数），
 * 但比它更严：HTTP 请求没有会话上下文，管理员模式、本会话记忆本子、
 * tool-out 落盘目录那些例外**一律不给** —— 只认工作区里。
 * rewind 快照的键（pvSnapshotKey）当初就是 resolveInsideWorkspace 算出来的，
 * 这里用同一套判法再验一遍，双保险。
 */
const PV_IMAGE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const PV_TEXT_CAP = 200 * 1024;      // 文本预览最多给前 200KB（对齐 read_file 的 20 万字符量级）
const PV_STREAM_OVER = 4 * 1024 * 1024; // 超过 4MB 不整份拉进内存，只读头一段

/**
 * 【2026-11-18 改·工作区按会话分】
 *
 * 预览接口原来只认全局 `config.workspace`。分会话之后，她给自己的会话目录
 * 写了文件、界面上点「预览」就会被判「工作区外」—— 所以这里也认两块：
 *   ① 会话自己的目录（`<共享区>/sessions/<sid>/`）
 *   ② 共享区（老文件都在这儿）
 */
function pvInsideWorkspace(p, sidIn = '') {
  const shared = resolve(config.workspace);
  /* 【2026-11-18 注意】HTTP 请求不在 AsyncLocalStorage 的上下文里，
   * currentSessionId() 在这里**恒为空** —— 所以必须允许调用方显式传 sid，
   * 否则她写进会话目录的文件，界面上点「预览」永远被判「工作区外」。 */
  const sid = String(sidIn || currentSessionId() || '').trim();
  const mine = sid && /^[A-Za-z0-9_-]{1,64}$/.test(sid) ? join(shared, 'sessions', sid) : '';
  const abs = isAbsolutePath(p) ? resolve(p) : resolve(mine || shared, p);
  const ok = (base) => {
    if (!base) return false;
    const rel = relative(base, abs);
    return !rel.startsWith('..') && !isAbsolutePath(rel);
  };
  if (ok(mine) || ok(shared)) return abs;
  return null;
}

/**
 * 【2026-11-18 加·快照 key 也可能是三种前缀】
 *
 * 「查看改动」里那份快照的 key 现在可能带 `sess:<sid>:` 或 `root:` 前缀
 * （见 rewind.mjs 的 snapRoots）。原来这里直接把它当相对路径拼，
 * 结果 `sess:abc:out.txt` 被当成一个文件名，永远 stat 不到 —— 改动列表全空。
 * 这里跟 restoreWorkspace 用同一套解析，读写对称。
 *
 * @returns {string|null} 门外的返回 null
 */
function pvResolveKey(key, sidIn = '') {
  const k = String(key || '');
  const mSess = /^sess:([A-Za-z0-9_-]{1,64}):(.*)$/.exec(k);
  const mRoot = mSess ? null : /^root:(.*)$/.exec(k);
  const base = mSess
    ? join(resolve(config.workspace), 'sessions', mSess[1])
    : mRoot ? resolve(config.root || process.cwd()) : '';
  if (!base) return pvInsideWorkspace(k, sidIn);
  const rel0 = mSess ? mSess[2] : mRoot[1];
  const abs = resolve(base, rel0);
  const rel = relative(base, abs);
  if (rel.startsWith('..') || isAbsolutePath(rel)) return null;
  return abs;
}

function pvRelPath(abs) {
  try {
    const r = relative(resolve(config.workspace), abs).replace(/\\/g, '/');
    return r || abs;
  } catch { return abs; }
}

/* 行级 diff：先掐公共前后缀，中间做 LCS 动态规划（滚动展平一维表，省内存）。
 * 任一边超过 1200 行就不再求最优，整段当「替换」输出 —— 预览用，不追求完美。
 * 输出 ops：{ t: '='|'-'|'+', s: 行内容 }。 */
function pvDiffOps(aText, bText) {
  const a = String(aText ?? '').split(/\r?\n/);
  const b = String(bText ?? '').split(/\r?\n/);
  const ops = [];
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  const CAP = 1200;
  if (am.length > CAP || bm.length > CAP) {
    for (let i = 0; i < am.length; i++) ops.push({ t: '-', s: am[i] });
    for (let j = 0; j < bm.length; j++) ops.push({ t: '+', s: bm[j] });
    return ops;
  }
  const n = am.length, m = bm.length;
  const dp = new Int32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] = am[i] === bm[j]
        ? dp[(i + 1) * (m + 1) + j + 1] + 1
        : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (am[i] === bm[j]) { ops.push({ t: '=', s: am[i] }); i++; j++; }
    else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) { ops.push({ t: '-', s: am[i] }); i++; }
    else { ops.push({ t: '+', s: bm[j] }); j++; }
  }
  while (i < n) { ops.push({ t: '-', s: am[i] }); i++; }
  while (j < m) { ops.push({ t: '+', s: bm[j] }); j++; }
  return ops;
}

/* ops → 带 3 行上下文的 hunk（行号在 ops 上补出来后按窗口裁） */
function pvDiffHunks(ops) {
  let an = 0, bn = 0;
  const rows = ops.map((o) => {
    const r = { t: o.t, s: o.s };
    if (o.t === '=') { an++; bn++; r.an = an; r.bn = bn; }
    else if (o.t === '-') { an++; r.an = an; }
    else { bn++; r.bn = bn; }
    return r;
  });
  const keep = new Array(rows.length).fill(false);
  for (let k = 0; k < rows.length; k++) {
    if (rows[k].t === '=') continue;
    for (let x = Math.max(0, k - 3); x <= Math.min(rows.length - 1, k + 3); x++) keep[x] = true;
  }
  const hunks = [];
  let cur = null;
  for (let k = 0; k < rows.length; k++) {
    if (!keep[k]) { if (cur) { hunks.push(cur); cur = null; } continue; }
    if (!cur) cur = { lines: [] };
    cur.lines.push(rows[k]);
  }
  if (cur) hunks.push(cur);
  return hunks;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  /**
   * 局域网（手机）那一侧不在 HTTP 上做跨域。
   *
   * 为什么要专门写：APK 里的 WebView 加载的就是 http://192.168.x.x:8787 本身（同源，本来用不上 CORS）。
   * 可要是给局域网来的请求发 `Access-Control-Allow-Origin: *`，手机浏览器里随便哪个网页、
   * 别的 App 的 WebView 就能跨域读写这台电脑 —— token 又是能塞进 ?token= 的。
   * 所以干脆一条 CORS 头都不给（WebSocket 握手不受 CORS 限制，照常能连）。
   * 桌面版/本机回环不受影响：它跟页面同源，也不需要这些头。
   */
  const isLocalReq = isLoopbackReq(req);
  const rawSetHeader = res.setHeader.bind(res);
  if (!isLocalReq) {
    res.setHeader = (k, v) => {
      if (!String(k).toLowerCase().startsWith('access-control-')) rawSetHeader(k, v);
      return res;
    };
  }

  /**
   * 手机配对守卫。只有一句话：**开了局域网，就必须带对 token**。
   *
   * 为什么自己写而不是交给 WebView / 反向代理：这台服务能读能写文件、能跑命令，
   * 局域网里谁都能访问等于把机器交出去。token 是唯一的门。
   *
   * 例外（有意为之）：
   *  - 本机回环地址永远放行，桌面版自己要用；
   *  - /api/health 放行，手机靠它探「这台电脑在不在」，它不含任何隐私；
   *  - /api/mobile/ping 放行，配对页要用它判断「地址对不对」。
   */
  const openPaths = new Set(['/api/health', '/api/mobile/ping']);
  if (!openPaths.has(url.pathname)) {
    const gate = checkAccess(req);
    if (!gate.ok) {
      return json(res, 401, {
        error: 'unauthorized',
        reason: gate.reason,
        hint:
          gate.reason === 'off'
            ? '这台服务只监听本机。要在手机上用，先在电脑上打开【设置 → 手机连接】开启局域网。'
            : '配对码不对。在电脑上打开【设置 → 手机连接】重新扫码。',
      });
    }
    if (gate.ok && !isLocalReq) touchDevice(req);
  }

  // 归档只允许本机同源页面操作。手机配对凭据不扩展这项权限。
  if (url.pathname === '/api/archive-work' || url.pathname.startsWith('/api/archive-work/')) {
    res.setHeader('Cache-Control', 'no-store');
    const host = req.headers.host || '';
    const origin = req.headers.origin;
    if (!isLocalReq || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
        || (origin && origin !== `http://${host}`)
        || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) {
      return json(res, 403, { error: '只能在电脑本机操作文本归档' });
    }

    const base = '/api/archive-work';
    const id = url.pathname === base ? null : url.pathname.slice(base.length + 1);
    try {
      const archive = archiveWork ??= createArchiveWork(config.dataDir);
      if (req.method === 'GET' && id === null) {
        return json(res, 200, { items: await archive.list() });
      }
      if (req.method === 'GET' && id) {
        const item = await archive.read(id);
        return item ? json(res, 200, item) : json(res, 404, { error: '找不到这条归档' });
      }
      if (req.method === 'POST' && id === null) {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
          return json(res, 415, { error: '请提交 JSON 格式的归档内容' });
        }
        // JSON 转义一个字符最多占六字节，传输限制与正文存储限制分开。
        const limit = 6 * 1024 * 1024 + 2048;
        if (Number(req.headers['content-length']) > limit) {
          req.resume();
          return json(res, 413, { error: '归档请求太大' });
        }
        const raw = await bodyBuffer(req, limit);
        let input;
        try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
        catch { return json(res, 400, { error: '归档请求不是有效的 UTF-8 JSON' }); }
        return json(res, 200, await archive.create(input));
      }
      res.setHeader('Allow', id === null ? 'GET, POST' : 'GET');
      return json(res, 405, { error: '归档接口不支持这项操作' });
    } catch (e) {
      if (e.status === 413) return json(res, 413, { error: '归档请求太大' });
      if (e.code === 'INVALID_ARCHIVE_INPUT') return json(res, 400, { error: e.message, code: e.code });
      if (e.code === 'ARCHIVE_CONFLICT') return json(res, 409, { error: '同一归档编号已有不同内容', code: e.code });
      if (e.code === 'ARCHIVE_CORRUPT') return json(res, 500, { error: '归档或收件文件校验失败', code: e.code });
      return json(res, 500, { error: '归档操作失败，请稍后重试', code: 'ARCHIVE_IO' });
    }
  }

  // ---- 手机配对 ----
  // 这几条只让本机访问（配对页在电脑上开）。手机那边只认 token，不需要这些接口。
  if (url.pathname.startsWith('/api/mobile/')) {
    const local = isLoopbackReq(req);
    if (req.method === 'GET' && url.pathname === '/api/mobile/ping') {
      // 手机用：只回「到了没、要不要 token」，不泄露地址和设备信息。
      // needToken 问的是「有没有开局域网」，不是命中计数（那个变量根本不存在，别再用）。
      return json(res, 200, {
        ok: true,
        app: 'xiaoyu-agent',
        version: config.version,
        needToken: publicMobileState().enabled,
      });
    }
    if (!local) {
      return json(res, 403, { error: '只能在电脑上操作配对' });
    }
    if (req.method === 'GET' && url.pathname === '/api/mobile/state') {
      return json(res, 200, { ...publicMobileState(), port: currentPort(), hosts: lanAddresses() });
    }
    if (req.method === 'POST' && url.pathname === '/api/mobile/enable') {
      const b = await body(req).catch(() => ({}));
      const s = enableMobile({ resetToken: Boolean(b?.resetToken) });
      return json(res, 200, { ...publicMobileState(), token: s.token, port: currentPort(), hosts: lanAddresses() });
    }
    if (req.method === 'POST' && url.pathname === '/api/mobile/disable') {
      disableMobile();
      return json(res, 200, publicMobileState());
    }
    if (req.method === 'POST' && url.pathname === '/api/mobile/rotate') {
      const s = rotateMobileToken();
      return json(res, 200, { ...publicMobileState(), token: s.token });
    }
    if (req.method === 'POST' && url.pathname === '/api/mobile/forget') {
      const b = await body(req).catch(() => ({}));
      forgetDevice(String(b?.id || ''));
      return json(res, 200, publicMobileState());
    }
    // 配对页要展示的完整信息（含 token 明文、二维码 SVG，只在本机给）
    if (req.method === 'GET' && url.pathname === '/api/mobile/pairing') {
      const info = pairingInfo(currentPort());
      /**
       * 每个能连的地址各配一个二维码。
       *
       * 以前只给 urls[0] 一个码，地址一多就会「扫到的那个连不上」——
       * 排第一的是 Wi-Fi，可人可能在别的网络里；Radmin 那种跨网络的地址
       * 反而排第二，扫不到就以为连不上。现在一次全给，界面上并排列出来。
       *
       * hosts 是 [{name, address, kind}]，用 address 拼 URL；别直接拼对象
       * （会变成 http://[object Object]:8787）。
       */
      const urls = info.hosts.map((h) => `http://${typeof h === 'string' ? h : h.address}:${info.port}`);
      const endpoints = info.hosts.map((h, i) => {
        const url = urls[i];
        const kind = typeof h === 'string' ? 2 : Number(h.kind) || 0;
        return {
          name: typeof h === 'string' ? '' : String(h.name || ''),
          address: typeof h === 'string' ? h : h.address,
          url,
          kind,
          label: kind === 0 ? '同一个 Wi-Fi' : kind === 1 ? '跨网络（组网工具）' : '其它网络',
          qr: info.token ? qrSvg(pairingUrl(url, info.token), { scale: 5, margin: 2 }) : '',
        };
      });
      return json(res, 200, {
        ...info,
        urls,
        endpoints,
        qr: endpoints[0]?.qr || '',
      });
    }
    return json(res, 404, { error: 'no such mobile endpoint' });
  }

  // ---- 文件预览：GET /api/file?path=（preview-fixer · 2026-11-11）----
  // 只读。路径必须在 config.workspace 里；图片回 base64，文本截 200KB，二进制直接说不行。
  if (req.method === 'GET' && url.pathname === '/api/file') {
    const p = String(url.searchParams.get('path') || '').trim();
    if (!p) return json(res, 400, { error: '没给 path 参数' });
    const abs = pvInsideWorkspace(p, String(url.searchParams.get('sid') || '').trim());
    if (!abs) return json(res, 403, { error: '这个路径不在工作区里，不给预览' });
    let st = null;
    try { st = statSync(abs); } catch {
      return json(res, 404, { error: '文件不存在或打不开：' + pvRelPath(abs) });
    }
    if (!st.isFile()) return json(res, 400, { error: '这不是一个普通文件（可能是目录）' });
    const ext = (abs.match(/\.[^.\\\/]+$/) || [''])[0].toLowerCase();
    if (PV_IMAGE_MIME[ext]) {
      if (st.size > 8 * 1024 * 1024) {
        return json(res, 200, { ok: true, kind: 'image', path: pvRelPath(abs), tooBig: true, size: st.size });
      }
      try {
        const buf = await readFile(abs);
        return json(res, 200, { ok: true, kind: 'image', path: pvRelPath(abs), mime: PV_IMAGE_MIME[ext], data: buf.toString('base64'), size: st.size });
      } catch {
        return json(res, 404, { error: '图片读不出来（可能正被别的程序占用）' });
      }
    }
    // 文本：先探测二进制（头 8KB 里出现 NUL 就当二进制，别让主人看一屏乱码）
    let buf = null;
    let headOnly = false;
    try {
      if (st.size <= PV_STREAM_OVER) {
        buf = await readFile(abs);
      } else {
        const fh = await pvOpen(abs, 'r');
        try {
          const got = await fh.read(Buffer.alloc(PV_TEXT_CAP + 4096), 0, PV_TEXT_CAP + 4096, 0);
          buf = got.buffer.subarray(0, got.bytesRead);
        } finally { try { await fh.close(); } catch {} }
        headOnly = true;
      }
    } catch {
      return json(res, 404, { error: '文件读不出来（可能正被别的程序占用）' });
    }
    if (buf.subarray(0, 8192).includes(0)) {
      return json(res, 200, { ok: true, kind: 'binary', path: pvRelPath(abs), size: st.size });
    }
    let text = buf.toString('utf8');
    let truncated = headOnly;
    if (text.length > PV_TEXT_CAP) { text = text.slice(0, PV_TEXT_CAP); truncated = true; }
    return json(res, 200, { ok: true, kind: 'text', path: pvRelPath(abs), text, truncated, size: st.size, ext });
  }

  // ---- 改动 diff：GET /api/turn/:at/diff?id=（preview-fixer · 2026-11-11）----
  // 取那一轮（anchor = 这条 user 消息）登记的写文件快照（messages[at]._ws），
  // 跟当前磁盘内容比一遍，回 unified 风格的行数组。只读，不动任何文件。
  /* 【1.1.79·主人要求·删翻原文】原 /api/folded、/api/folded/text、/api/folded/restore 三条接口已删除。
   * 压缩按 Codex 式效果：摘要接管窗口、原文不存盘不恢复、对话流里不留提示（见 folded.mjs 头注释）。
   *
   * 【1.1.92 改·主人报「滚轮翻不到以前消息」】
   * 1.1.79 之后原文不再新存盘，但 1.1.79 之前的老会话（如小白曦 39 段约 13MB）
   * 旧段还躺在 .state/folded/<sid>/ 里、界面却没入口。加一条**只读**接口：
   *   GET /api/csum-text?sid=<会话>&seg=<段号>&off=<字符偏移>&n=<每页字数>
   * 按段号在该会话 folded/index.json 里查段、读段文件分页返回原文。
   * 只读、不恢复进上下文、不吃任何路径参数（sid/seg 全过白名单正则，段文件路径
   * 只从索引的 file 字段取且必须在本会话目录内）。没有旧段的会话回 ok:false
   * 「这一段没有存原文」，界面就只显摘要那条。 */
  if (req.method === 'GET' && url.pathname === '/api/csum-text') {
    const sid = String(url.searchParams.get('sid') || '');
    const seg = String(url.searchParams.get('seg') || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(sid) || !/^seg-[\w-]+$/.test(seg)) {
      return json(res, 400, { ok: false, error: 'bad sid or seg' });
    }
    const dir = join(config.dataDir, '.state', 'folded', sid);
    let entry = null;
    try {
      const idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
      if (Array.isArray(idx)) entry = idx.find((e) => e && e.id === seg) || null;
    } catch { /* 没索引 = 没存过原文 */ }
    if (!entry || typeof entry.file !== 'string') {
      return json(res, 200, { ok: false, error: '这一段没有存原文（压缩时点的存档已按新口径不再留盘）' });
    }
    /* 路径白名单：索引里记的 file 必须是本会话 folded 目录内的 .txt 才读 */
    const abs = join(dir, basename(entry.file));
    if (!abs.startsWith(dir) || !abs.endsWith('.txt')) {
      return json(res, 403, { ok: false, error: 'bad segment path' });
    }
    let txt = '';
    try { txt = readFileSync(abs, 'utf8'); } catch { return json(res, 200, { ok: false, error: '原文文件不在了' }); }
    const off = Math.max(0, Math.min(Number(url.searchParams.get('off')) || 0, txt.length));
    const n = Math.max(1000, Math.min(Number(url.searchParams.get('n')) || 60000, 120000));
    const page = txt.slice(off, off + n);
    return json(res, 200, {
      ok: true, seg, off, n: page.length, total: txt.length,
      done: off + page.length >= txt.length,
      from: entry.from ?? null, to: entry.to ?? null,
      text: page,
    });
  }
  /* 【1.1.111·触顶解锁】一段存档的结构化 turns（前端 prepend 画气泡用，只读）。
   *   GET /api/csum-turns?sid=&seg=
   * 关键口径：这是**只画给人看**的投影，绝不进 session.messages、不进模型上下文。
   * 每条带 segId + segLocal（段内序号）+ msgAt（原时间戳）：回退/删除/编辑/分支
   * 靠这三个字段在服务端定位存档条目，绝不把 segLocal 当会话真下标用。
   * structured=false（老纯文本段）时前端只给看/删整段，不给回退/分支。
   * 工具结果条不单独成 turn（跟正常 publicSession 一样挂回 assistant）。 */
  if (req.method === 'GET' && url.pathname === '/api/csum-turns') {
    const sid = String(url.searchParams.get('sid') || '');
    const seg = String(url.searchParams.get('seg') || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(sid) || !/^seg-[\w-]+$/.test(seg)) {
      return json(res, 400, { ok: false, error: 'bad sid or seg' });
    }
    const r = _foldedReadMsgs(sid, seg);
    if (!r.ok) return json(res, 200, { ok: false, error: r.error || '读不到这一段存档' });
    const _toolRes = new Map();
    for (const m of r.messages) {
      if (m && m.role === 'tool' && m.tool_call_id) _toolRes.set(String(m.tool_call_id), String(m.content ?? ''));
    }
    const turns = [];
    for (let k = 0; k < r.messages.length; k++) {
      const m = r.messages[k];
      if (!m || m.context || m.role === 'system' || m.role === 'tool') continue;
      /* 【2026-12-30】停止注记（assistant + _sysNote）同 publicSession 口径不上屏 */
      if (m.role === 'assistant' && m._sysNote === true && m.note !== true) continue;
      /* 【2026-12-30】量线提醒（user + _sysNote，每工具一记）同 #761 口径整条不上屏，
       * 否则存档解锁走 user 束直交、前端按【主人】盖标——跟桌面主路 1080 透出 sysNote 后
       * items.js:381 跳过同义；这里服务端直接挡死，与 assistant 那行同口径。note:true 免挡。 */
      if (m.role === 'user' && m._sysNote === true && m.note !== true) continue;
      const ts = typeof m.at === 'number' ? m.at : (typeof m._at === 'number' ? m._at : 0);
      const base = { segId: seg, segLocal: k, msgAt: ts || undefined, archived: true, structured: r.structured };
      if (m.role === 'user') {
        let shown = typeof m._text === 'string' ? m._text : (Array.isArray(m.content) ? m.content.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : String(m.content ?? ''));
        turns.push({ ...base, role: 'user', text: typeof shown === 'string' ? shown.trim() : '', ts, who: typeof m._who === 'string' && m._who ? m._who : undefined });
      } else if (m.role === 'assistant') {
        const text = Array.isArray(m.content) ? m.content.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : String(m.content ?? '');
        /* 工具卡：跟 publicSession 同构（name/args/output），前端 ToolCard 直接能画 */
        const tools = [];
        if (Array.isArray(m.tool_calls)) {
          for (const c of m.tool_calls) {
            const nm = (c && c.function && c.function.name) || (c && c.name) || '';
            const ag = (c && c.function && c.function.arguments) ?? (c && c.arguments) ?? '';
            const cid = c && c.id ? String(c.id) : '';
            tools.push({ name: String(nm), args: typeof ag === 'string' ? ag : JSON.stringify(ag), output: cid ? (_toolRes.get(cid) || '') : '' });
          }
        }
        turns.push({ ...base, role: 'assistant', text: text.trim(), ts, reasoning: typeof m._reasoning === 'string' ? m._reasoning : '', tools, who: typeof m._who === 'string' && m._who ? m._who : undefined, whale: m._whaleSide === true ? (m._tale?.who ? String(m._tale.who) : (m._whale ? String(m._whale) : undefined)) : undefined });
      }
    }
    return json(res, 200, { ok: true, seg, structured: r.structured, turns });
  }
  if (req.method === 'GET' && /^\/api\/turn\/\d+\/diff$/.test(url.pathname)) {
    const at = Number(url.pathname.match(/^\/api\/turn\/(\d+)\/diff$/)[1]);
    const id = String(url.searchParams.get('id') || '');
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    const msgs = Array.isArray(session.messages) ? session.messages : [];
    if (at >= msgs.length) return json(res, 200, { ok: false, error: '这条消息已经不在了' });
    // 锚点：传进来的这条自己（user），不然往前找最近的一问 ——
    // 这样 assistant 气泡直接带自己的下标来问也能落到同一轮。
    let anchor = at;
    if (!(msgs[anchor] && msgs[anchor].role === 'user' && !msgs[anchor].context)) {
      let found = -1;
      for (let i = Math.min(at, msgs.length - 1); i >= 0; i--) {
        if (msgs[i] && msgs[i].role === 'user' && !msgs[i].context) { found = i; break; }
      }
      if (found < 0) return json(res, 200, { ok: false, error: '找不到这一轮对应的那一问' });
      anchor = found;
    }
    const raw = msgs[anchor]._ws;
    const ws = raw && typeof raw === 'object' ? raw : null;
    const keys = ws ? Object.keys(ws) : [];
    if (!keys.length) return json(res, 200, { ok: true, at: anchor, files: [] });
    const files = [];
    for (const key of keys) {
      const abs = pvResolveKey(key, id);
      if (!abs) continue; // 快照键本来就在工作区内产生，这里再验一道，双保险
      const before = ws[key];
      let nowText = null;
      let exists = false;
      try {
        const st2 = statSync(abs);
        if (st2.isFile()) {
          exists = true;
          if (st2.size <= 1024 * 1024) nowText = pvReadFileSync(abs, 'utf8'); // 现文件超 1MB 就不比了
        }
      } catch {}
      /* 【2026-11-18】key 可能带 `sess:<sid>:` / `root:` 前缀（快照按会话存）。
       * 那个前缀是**内部约定**，别端到界面上给人看 —— 剥掉，只留相对路径。
       * 原始 key 留在 f.key 里，排查时还能对上盘上的快照。 */
      const _disp = String(key).replace(/^sess:[A-Za-z0-9_-]{1,64}:/, '').replace(/^root:/, '');
      const f = { path: _disp, key };
      if (before === '__TOO_BIG__') { f.status = 'tooBig'; files.push(f); continue; }
      if (!exists) {
        if (before === null) { f.status = 'absent'; files.push(f); continue; } // 那一轮建的、后来又被删了
        f.status = 'deleted';
        f.hunks = pvDiffHunks(pvDiffOps(before, ''));
        files.push(f);
        continue;
      }
      if (before === null) { f.status = 'created'; f.hunks = pvDiffHunks(pvDiffOps('', nowText ?? '')); files.push(f); continue; }
      if (typeof before !== 'string' || nowText === null) { f.status = 'tooBig'; files.push(f); continue; }
      if (nowText === before) { f.status = 'unchanged'; files.push(f); continue; }
      f.status = 'modified';
      f.hunks = pvDiffHunks(pvDiffOps(before, nowText));
      files.push(f);
    }
    return json(res, 200, { ok: true, at: anchor, files });
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    const ep = activeEndpoint();
    /**
     * 【为什么这里有两个版本号】
     *
     * 界面上原本有两处显示版本，各读各的来源，一旦对不上就自相矛盾：
     *   右下角小字 ← /api/health 的 version，读 config.version，也就是
     *                **正在跑的那份代码**（安装版是 asar 里的 package.json）。
     *   设置→更新   ← /api/update/status 的 local，读 <数据目录>/code/package.json，
     *                也就是**更新器已经下载好、等着重启才加载**的那一版。
     *
     * 更新器把新版写进 code/ 之后 asar 原地不动，所以重启前这两个数天然不同。
     * 以前界面只显示自己的那个数，主人看到「设置里说已经是最新的 0.9.26」
     * 和「右下角还是 0.9.25」并存，没法判断到底在跑哪一版。
     *
     * 现在两个都带出去，由前端把话说清楚。
     */
    const pendingVersion = localVersion();
    const testToken = process.env.XY_TEST_INSTANCE === '1' && process.env.XY_TEST_INSTANCE_TOKEN;
    return json(res, 200, {
      ok: true,
      ...(/^[a-f0-9]{64}$/.test(testToken || '') && req.headers['x-xy-test-instance'] === testToken
        ? { testInstancePid: process.pid } : {}),
      version: config.version,
      running: config.version,
      target: pendingVersion || null,
      versionStale: Boolean(pendingVersion && pendingVersion !== config.version),
      versionSource: config.packaged ? 'code' : 'source',
      model: ep.model,
      baseURL: ep.baseURL,
      hasKey: Boolean(ep.apiKey),
      source: ep.source,
      /* 【2026-11-18】工作区按会话分：带上「当前会话自己的目录」，
       * 界面右上角那句「工作目录: …」才是她真在用的那个。sharedWorkspace 另给一份，
       * 老文件在那边（设置里想找旧东西时用得上）。 */
      workspace: (() => { try { return workspaceFor(String(url.searchParams.get('sid') || '')); } catch { return config.workspace; } })(),
      workspaceShared: (() => { try { return sharedWorkspace(); } catch { return config.workspace; } })(),
      /**
       * 模型地址到底通不通。界面上拿这个画提示条。
       *
       * 只报「最后一次探的结果」：地址跟当前活跃的那套对不上（主人刚换了模型、
       * 我们还没探完）就不给，免得拿旧地址的结论去警告新配置。
       */
      probe: lastProbe && lastProbe.baseURL === ep.baseURL ? lastProbe : null,
    });
  }

  // 手动重探一次（界面上「重新检查」按钮用）。
  if (req.method === 'POST' && url.pathname === '/api/probe') {
    return json(res, 200, await refreshProbe());
  }

  // ---- 模型：列表 / 新增或修改 / 删除 / 切换 / 试连通 ----
  if (req.method === 'GET' && url.pathname === '/api/models') {
    return json(res, 200, listModels());
  }

  if (req.method === 'POST' && url.pathname === '/api/models/save') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const saved = saveModel(payload ?? {});
      // 改完地址立刻重探一次：地址写错了要当场说出来，别等主人发消息。
      const pr = await refreshProbe(activeEndpoint().baseURL);
      return json(res, 200, { model: saved, ...listModels(), probe: pr });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/models/delete') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      return json(res, 200, deleteModel(String(payload?.id ?? '')));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/models/select') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const listed = selectModel(String(payload?.id ?? ''));
      // 切完立刻重探：换到一条写错地址的模型，界面应当马上说「连不上」。
      const pr = await refreshProbe(activeEndpoint().baseURL);
      return json(res, 200, { ...listed, probe: pr });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/models/test') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      /* 【2026-12-06 接线·「测连通」先把本机服务拉起来】
       * 主人点这颗按钮时心里想的是「到底通不通」，而不是「因为我没开服务所以不通」。
       * 只等 20 秒：按钮上还挂着人，等太久比不通更难受；超时就把拉起的失败原因
       * 一并带回去，界面能说清是「没起来」还是「起来了但连不上」。
       * 远程地址 / 没配配方的那条，ensureLocalUp 直接返回 skipped/noRecipe，
       * 行为跟接线前一模一样 —— 不能因为这次改动去动别人的网络请求。 */
      let _launch = null;
      try {
        const _le = launchEntryFor({ id: payload && payload.id, baseURL: payload && payload.baseURL });
        if (_le) {
          _launch = await ensureLocalUp(_le, { waitMs: 20_000 });
          if (_launch && _launch.started) {
            try { console.log('[模型] 测连通前自动拉起本地服务：' + _le.name); } catch {}
          }
        }
      } catch (e2) {
        _launch = { ok: false, error: String((e2 && e2.message) || e2) };
      }
      const _tested = await testModel(payload ?? {});
      if (_launch && _launch.started) {
        return json(res, 200, {
          ..._tested,
          launched: { ok: _launch.ok === true, pid: _launch.pid ?? null, error: _launch.error || '' },
        });
      }
      return json(res, 200, _tested);
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /* 【2026-11-16 严检·本机 DeepSeek 后端整条链已拆】
   *
   * 主人 11-16 原话：「把小鱼Agent【模型】里有关【本机 DeepSeek】的一切删除」。
   * 上一轮只删了前端那条预设，后端这 6 个路由 + mini-deepseek.mjs（21KB）还留着，
   * 我还在注释里写了「也一并拆了」——那是假话。这次真拆：
   *   · 路由：status / start / stop / apply / relogin / token / probe 全删
   *   · 模块：src/mini-deepseek.mjs 删除
   *   · 守卫：scripts/check-mini-deepseek.mjs 删除
   * 前端那段「本机 DeepSeek 测连通」的死代码暂时留着（分支永不进入，不影响功能），
   * 见 public/index.html 里 isLocal 那处注释。 */

  /**
   * 【2026-11-10 主人钦点：「添加模型」的「选一个」不要写死的】
   *
   * 以前那颗下拉是前端写死的一张 PROVIDERS 预设表（按 base host 认出哪家，
   * 列出那家的常用模型名）。缺点很直接：换了个分组 / 新模型上线 / 小众家，
   * 下拉里一个字都没有，还得自己照着文档手打。
   *
   * 现在这里直接问服务商：GET {base}/models（OpenAI 兼容），把真实可用的 id 拿回来。
   * 前端点「拉一下」调它，成功就填下拉、失败才回落到预设表。
   *
   * 几条硬规矩：
   *   · **key 绝不进日志**（这不是可选要求，写日志时只能提长度/是否为空）
   *   · 超时 10 秒就认输 —— 主人正在填表，不能让他干等
   *   · base 规整：末尾斜杠去掉；已经带 /v1 就直接拼 /models，
   *     否则按常见形态先试 /v1/models，再退一步试 /models（有些家两种都挂）
   */
  if (req.method === 'POST' && url.pathname === '/api/models/discover') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { ok: false, error: 'invalid JSON body' });
    }
    const _base0 = String((payload && payload.base) || '').trim();
    let _key0 = String((payload && payload.key) || '').trim();
    /**
     * 【2026-11-18 主人报·「拉一下」拉出不属于这个 API key 的模型】
     *
     * 原话：「为什么模型页的【拉一下】会拉出不属于这个 API key 的模型？改」。
     *
     * 病根是我 11-17 为「拉不到出图模型」做的那个合并：主人没填 key 时，
     * 把这个地址上**存着的每一把 key 都问一遍，然后把模型 id 全部并进一个列表**。
     * 中转站一把 key 一个模型组，于是：
     *   · 生图表单（image key 已保存）点「拉一下」→ 列表里混进 chat key 才有的 deepseek；
     *   · 选一个 → 用 image key 去调 → 502/401，主人当然觉得「拉出来的是假的」。
     *
     * 一份列表只能属于**一把 key**。所以现在：
     *   · 填了 key → 只问这一把（本来就是这样）；
     *   · 没填 key → 只问**这个地址上跟当前表单类型对得上的那一把**（image 表单问 image key，
     *     chat 表单问 chat key），拿不到才退到同地址的第一把。**绝不合并多把。**
     *   · 同地址还有别的 key 能看别的模型组时，回一个 keyCount 让界面说清楚
     *     「这里还有 N 把 key」，主人想拉那批就在对应位置填那条 key —— 而不是把它们混进来。
     */
    let _keyList = [];
    let _keyCount = 0;
    /** 拉列表时实际用的是哪把 key（只给「尾 4 位」这种脱敏描述，供界面说清楚） */
    let _usedKeyHint = '';
    if (!_base0) return json(res, 400, { ok: false, error: '先填接口地址' });
    if (!/^https?:\/\//i.test(_base0)) return json(res, 400, { ok: false, error: '接口地址要以 http:// 或 https:// 开头' });

    /* 【2026-12-06 接线·「拉一下」也要先把本机服务拉起来】
     * 同一件事的三个入口（启动 / 测连通 / 拉一下），主人 11-25 那句话里的
     * 三个场景一个都不能少。否则主人配好配方、先点「拉一下」——
     * 界面只会说「拉不到模型列表」，看起来像地址填错了。
     * 这里等 20 秒，失败不拦路：照常往下问 /models，让界面报真实的错误。 */
    let _discoverLaunched = null;
    try {
      const _dle = launchEntryFor({ baseURL: _base0 });
      if (_dle) {
        _discoverLaunched = await ensureLocalUp(_dle, { waitMs: 20_000 });
        if (_discoverLaunched && _discoverLaunched.started) {
          try { console.log('[模型] 拉列表前自动拉起本地服务：' + _dle.name); } catch {}
        }
      }
    } catch (e2) { _discoverLaunched = { ok: false, error: String((e2 && e2.message) || e2) }; }

    /**
     * 【2026-11-10 修·「拉一下」永远 401（主人报「拉一下会没拉到」）】
     *
     * 前端编辑已有模型时，Key 输入框是**空的**（后端只回 hasKey:true / keyHint，
     * 从不把 key 发回前端，这是对的）。而「拉一下」原来只读那个空输入框 →
     * 不带 Authorization 去问 /v1/models → 服务商回 401 → 主人看到「没拉到」。
     * 实测就是这样：同一个地址同一个 key，命令行带上就 200 拉到 4 个模型，
     * 界面上点就 401。
     *
     * 现在：前端没填 key 时，服务端**用这个地址已保存的那个 key** 兜底
     * （按 baseURL 归一化后匹配，忽略末尾斜杠和 /v1 差异）。
     * 主人没填就代表「用已保存的那个」，这正是他的意思。
     */
    if (!_key0) {
      /**
       * 【2026-11-22 主人问「为什么我没有填 API Key，点拉一下也会拉出模型列表」】
       *
       * 答案就是下面这段兜底：没填 key 时，服务端会拿「这个地址上已经存过的 key」去问。
       * 这个兜底本身是必要的 —— 编辑已有模型时前端拿不到 key（后端从不回传明文），
       * 不兜底就永远 401（那是 11-10 修过的老 bug）。
       *
       * 但它被用到了「新增模型」身上，就变成了主人说的那种莫名其妙：
       * 新表单明明空着 key，却拉出了一堆模型，主人根本不知道拿谁的身份拉的。
       *
       * 现在按表单种类分开：
       *  · 编辑已有模型（payload.editing = true）→ 照旧兜底，并回一个 keyHint 让界面说清是哪把；
       *  · 新增模型 + 没填 key → 直接拒绝，让主人先把 key 填上。
       *    这不是刁难：没有 key 就不知道这堆模型属于谁，拉出来也不敢用。
       */
      /* 【2026-11-22 二次修·别把「用已存 key」正当地拦掉】
       *
       * 上一版写成 `if (!payload.editing) 直接 400`，太一刀切了：
       * 脚本走 /api/models/discover 时 key 传空串、也不带 editing，
       * 但那个地址上**明明存着 key**（前面刚 /api/models/save 过），
       * 这正是「主人不填 key，用已保存的那把」的正当用法 —— 被拦成了 400。
       *
       * 真正的意图窄得多：**新增模型**时，如果这个地址上从来没存过 key，
       * 那就没资格拉列表（不知道这批模型属于谁）。
       * 所以判据从「是不是编辑态」换成「这个地址上有没有已存的 key」：
       * 有 → 照旧兜底（并回 keyHint 说清是哪把）；没有 → 才拒绝。 */
      let _hasSaved = 0;
      try { _hasSaved = keysForBaseURL(_base0, { kind: String((payload && payload.kind) || '') }).length; } catch { _hasSaved = 0; }
      if (!_hasSaved) {
        return json(res, 400, { ok: false, error: '先填 API Key 再拉 —— 不然不知道这批模型属于哪一个账号' });
      }
      try {
        /* 注意：不能用 listModels() 的返回去找 key（它只回 hasKey，从来不带 apiKey）。
         * 必须走 keysForBaseURL —— 它是专门为这件事开的口子。 */
        const _found = keysForBaseURL(_base0, { kind: String((payload && payload.kind) || '') });
        _keyCount = _found.length;
        if (_found.length) {
          /* 【只取第一把】排序已经把「跟表单类型一致的那把」排在前面（keysForBaseURL 的 ranked）。
           * 一把一份列表 —— 合并多把就是 11-18 主人报的那个「拉出不属于这个 key 的模型」。 */
          _keyList = [_found[0].key];
          _usedKeyHint = '已保存的 ' + _found[0].kind + ' Key（尾 ' + String(_found[0].key).slice(-4) + '）';
          try {
            diagLog('models-discover-keypick', '按地址选了 ' + _found[0].kind + '(尾' + _found[0].key.slice(-4) + ')'
              + '，同地址共 ' + _found.length + ' 把 key');
          } catch {}
        } else {
          try { diagLog('models-discover-nokey', 'base=' + _base0 + ' 没有已保存的 key，按无 key 请求'); } catch {}
        }
      } catch (e) { /* 拿不到就用空 key 去试（有些自建站不校验） */ }
      /* 编辑态但一把已存 key 都没有 —— 那也一样得让主人填，别拿空 key 去撞 */
      if (!_keyList.length) {
        return json(res, 400, { ok: false, error: '这个地址上没有存过 Key，先填一把再拉' });
      }
    } else {
      /* 主人自己填了 key：就只问这一把，别自作主张再去试别的 */
      _keyList = [_key0];
    }
    if (!_keyList.length) _keyList = [''];

    const _trimSlash = (s) => String(s ?? '').trim().replace(/\/+$/, '');
    const _b = _trimSlash(_base0);
    /* 候选 URL：带 /v1 的原样 > 补 /v1 > 就是 /models（少数家这么挂） */
    const _cands = /\/v1$/i.test(_b)
      ? [`${_b}/models`]
      : [`${_b}/v1/models`, `${_b}/models`];

    let _lastErr = '';
    /** 这一次只问一把 key，所以拿到的就是「这把 key 真能用的模型」 */
    const _allIds = [];
    let _okUrl = '';
    for (const _k of _keyList) {
      const _headers = { Accept: 'application/json' };
      if (_k) _headers.Authorization = `Bearer ${_k}`;
      for (const _u of _cands) {
        try {
          const _res = await fetch(_u, { method: 'GET', headers: _headers, signal: AbortSignal.timeout(10_000) });
          if (!_res.ok) {
            /* 别把响应体整段塞回前端（可能有内部地址/调试信息），只留一行 */
            const _txt = await _res.text().catch(() => '');
            _lastErr = `HTTP ${_res.status}` + (_txt ? '：' + String(_txt).slice(0, 160).replace(/\s+/g, ' ') : '');
            continue;
          }
          const _j = await _res.json().catch(() => null);
          /* OpenAI 兼容形状：{data:[{id:'...'}]}；少数家直接给数组或 {models:[...]} */
          let _arr = null;
          if (_j && Array.isArray(_j.data)) _arr = _j.data;
          else if (Array.isArray(_j)) _arr = _j;
          else if (_j && Array.isArray(_j.models)) _arr = _j.models;
          if (!_arr) { _lastErr = '返回里没有模型列表（不是 OpenAI 兼容格式）'; continue; }
          for (const _m of _arr) {
            const _id = String((_m && (_m.id || _m.name || _m.model)) || '').trim();
            if (_id && !_allIds.includes(_id)) _allIds.push(_id);
          }
          if (!_okUrl) _okUrl = _u;
          /* 这一把在这个 URL 上通了，别再试它的备用 URL */
          break;
        } catch (e) {
          /* 网络层的错误对主人没意义（"fetch failed" / ECONNREFUSED），翻成人话 */
          const _n = String(e?.name || '');
          const _m = String(e?.message || '');
          let _h = _m;
          if (_n === 'TimeoutError' || /timeout/i.test(_m)) {
            _h = '等太久了（10 秒没回话），地址或网络可能不对';
          } else if (/ECONNREFUSED/i.test(_m)) {
            _h = '连不上这个地址（服务没开 / 端口不对）';
          } else if (/ENOTFOUND|getaddrinfo/i.test(_m)) {
            _h = '找不到这个域名，地址可能写错了';
          } else if (/certificate|SSL|TLS/i.test(_m)) {
            _h = '证书有问题，试试 http:// 而不是 https://';
          } else if (!_m || _m === 'fetch failed') {
            _h = '连不上：地址不对，或者这个服务不接 /v1/models';
          }
          _lastErr = _h.slice(0, 180);
        }
      }
    }
    if (_allIds.length) {
      _allIds.sort((a, b) => a.localeCompare(b));
      try { diagLog('models-discover', `ok base=${_b} keys=${_keyList.length} count=${_allIds.length}`); } catch {}
      /* keyCount = 这个地址上还存着几把 key。界面据此提示「还有 N 把 key」，
       * 但列表本身只属于刚问的那一把 —— 不再混在一起。 */
      return json(res, 200, { ok: true, ids: _allIds, url: _okUrl, keys: _keyList.length, keyCount: _keyCount || _keyList.length, keyHint: _usedKeyHint });
    }
    if (!_allIds.length) {
      /* 日志里只记地址和失败原因 —— key 一个字都不写 */
      try { diagLog('models-discover-fail', `base=${_b} keys=${_keyList.length} err=${_lastErr}`); } catch {}
      return json(res, 200, { ok: false, error: _lastErr || '拉不到模型列表' });
    }
  }

  // ---- 聊天风格：少说教开关 ----
  if (req.method === 'GET' && url.pathname === '/api/chatstyle') {
    const cur = getChatStyle();
    return json(res, 200, {
      ...cur,
      // 界面上要展示的两个开关，顺手把说明带上
      options: [
        {
          id: 'plainTalk',
          name: '少说教',
          desc: '不主动讲道理、不加免责声明、不因为题材就跳出来拒绝；底线不跟着变',
          value: cur.plainTalk,
        },
      ],
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/chatstyle/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      return json(res, 200, setChatStyle(payload ?? {}));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 【2026-12-25 加】每轮结束后的预消息（输入框上方那几条） ----
  if (req.method === 'GET' && url.pathname === '/api/suggest') {
    const sid = url.searchParams.get('sessionId') || '';
    const force = url.searchParams.get('force') === '1';
    if (!sid) return json(res, 200, { ok: false, error: '缺 sessionId', items: [] });
    if (!suggestEnabled()) return json(res, 200, { ok: true, items: [], disabled: true });
    let msgs = [];
    try {
      msgs = loadSession(sid)?.messages || [];
    } catch { msgs = []; }
    /* 这一轮还没答完（最后一条是主人说的）就别急着问 —— 建议是「答完之后我还能说什么」，
     * 她还在写的时候给了也没用，前端下一轮还会再来问一次。 */
    const tail = msgs.length ? msgs[msgs.length - 1] : null;
    if (!tail || tail.role !== 'assistant') return json(res, 200, { ok: true, items: [] });
    try {
      const r = await suggestFor({ sessionId: sid, messages: msgs, force });
      return json(res, 200, { ok: true, items: r.items || [], cached: Boolean(r.cached) });
    } catch (err) {
      /* 生成失败绝不影响聊天 */
      return json(res, 200, { ok: false, items: [], error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/suggest/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const next = setSuggestEnabled(payload?.enabled !== false);
      return json(res, 200, { ok: true, ...next });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 团队模式：worker 花名册与手动停（2026-11-11，docs/design-team-mode.md §1.5）----
  if (req.method === 'GET' && url.pathname === '/api/team/workers') {
    const sid = url.searchParams.get('sessionId') || '';
    if (!isSessionId(sid)) return json(res, 400, { error: 'bad sessionId' });
    /* 【2026-11-16 主人钦点·已经失败的旧条目自动删】
     *
     * 原话：「已经失败的旧条目现在能自动删」。
     * 花名册只增不删，一个会话跑一天能攒 20 多条；截图里那排「干活中…」
     * 混着好几小时前的死条目，看着像她派了一堆活。
     *
     * 每个会话最多 60 秒清一次（pruneWorkers 里只留最近 5 条已结束的）。 */
    try {
      const _now = Date.now();
      const _last = _pruneAt.get(sid) || 0;
      if (_now - _last > 60 * 1000) {
        _pruneAt.set(sid, _now);
        pruneWorkers(sid);
      }
    } catch { /* 清垃圾失败不影响看进度 */ }
    /* 【2026-11-16 主人问·「子Agent 干活死了会自动删显示吗」】
     *
     * 之前只做了「已结束的过 10 分钟自动删」，但还有一种更烦的情况：
     * 进程被硬杀（重启 / 崩溃 / 任务管理器杀掉）时 finishWorker 来不及跑，
     * 花名册里永远写着 running —— 界面就一直显示「⚑ N 个在后台干活…」，其实早死了。
     *
     * 判据很硬：**进程池里没有它 + 开工时间早于本进程启动（留 2 分钟错峰宽限）**
     * → 一律当 interrupted 返回。这样死掉的卡片下一次轮询就从列表里消失。 */
    const ws = listWorkers(sid).map((w) => {
      try {
        if (!w || w.status !== 'running') return w;
        if (isWorkerAlive(sid, w.id)) return w;
        if (Number(w.startedAt) > BOOT_AT - 120000) return w;
        return Object.assign({}, w, { status: 'interrupted', endedAt: w.endedAt || Date.now() });
      } catch { return w; }
    });
    return json(res, 200, {
      sessionId: sid,
      workers: ws,
      running: ws.filter((w) => w.status === 'running').length,
      total: ws.length,
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/team/stop') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const sid = String((payload && payload.sessionId) || '');
    if (!isSessionId(sid)) return json(res, 400, { error: 'bad sessionId' });
    const wid = String((payload && payload.wid) || '').trim();
    if (!wid) return json(res, 400, { error: 'missing wid' });
    const r = stopWorker(sid, wid);
    return json(res, r && r.ok ? 200 : 404, { ...r, sessionId: sid });
  }

  // ---- 正在跑那一轮的直播缓存（重启窗口后补画用） ----
  if (req.method === 'GET' && url.pathname === '/api/chat/live') {
    const sid = url.searchParams.get('sessionId') || '';
    if (!isSessionId(sid)) return json(res, 400, { error: 'bad sessionId' });
    /* 【2026-11-10 D3】前端轮询顺手清一遍过期缓存（惰性清扫） */
    try { sweepLiveLogs(); } catch {}
    const live = liveLogs.get(sid);
    if (!live) return json(res, 200, { sessionId: sid, running: false, events: [], summary: null });
    // 「还在跑」以真正登记在跑的轮次为准，不能只看这份缓存标记。
    // 缓存只活在内存里：进程一崩/一重启，那份 done=false 就留在了旧对象上；
    // 界面照着它当「还在跑」，就会一直等一条永远不会来的回复。
    // 【2026-10-31 挂死轮清理】：登记的那一轮其实早就被停掉了（ac 已 abort），
    // 却因为收尾时判断「不是我登记的」而没删 —— 前端就一直以为她还在干，
    // 输入框锁着、消息发不出去，非得刷新页面才缓过来。这里顺手清掉。
    let alive = runningTurns.has(sid);
    if (alive) {
      const reg = runningTurns.get(sid);
      if (reg && reg.settled === true) {
        try { releaseTurnRegistration(runningTurns, sid, reg); } catch {}
        alive = false;
      } else if (reg && reg.ac && reg.ac.signal && reg.ac.signal.aborted) {
        // 【#832】已请求停止但工具/finally 未退出：界面仍报不在跑，但锁留到旧轮真收尾再删
        alive = false;
        try { diagLog('stopping-turn-lock-kept', sid); } catch {}
      }
    }
    /**
     * 【2026-11-01 修·刷新后发消息一卡一卡的】
     *
     * 原来这里每次都回 `events: live.events` —— 全量。
     * 前端 followLive 每 1200ms 轮询一次，于是长对话里每 1.2 秒就要
     * 序列化 + 传输 + 解析 295 个事件，刷新后特别明显：字一顿一顿地冒。
     *
     * 现在支持 `?since=<n>`：只回第 n 条之后的新增，外加 `nextSince` 让前端记账。
     * 不传 since（或者传 0）还是回全量，新开一轮 / 切会话回来照样能拿全。
     */
    const sinceRaw = url.searchParams.get('since');
    const since = Number.isFinite(Number(sinceRaw)) && Number(sinceRaw) > 0 ? Math.floor(Number(sinceRaw)) : 0;
    const all = Array.isArray(live.events) ? live.events : [];
    /* 【2026-11-02 游标修复 · 丢字真凶就在这一行】
     *  原来 since 是「事件条数」：`since > 0 && since <= all.length ? all.slice(since) : ...`。
     *  可 send() 会把累积型的 text/reasoning 并进上一条 —— 条数不变、正文却一直在变长。
     *  前端按条数推进游标，那条被追加的事件就再也拉不到：屏幕停在那一刻不动，
     *  非得再刷新一次（since=0 走全量）才补回来。
     *  现在游标换成 rev（每次 push/合并都 +1），被加长的老事件同样能被拉到。 */
    const _revOf = (e) => (e && typeof e.rev === 'number' ? e.rev : 0);
    const tail = since > 0 ? all.filter((e) => _revOf(e) > since) : all;
    /* 【2026-11-02 快照对账】这一轮的正文现在一共多少字（notice 不算正文）。
     *  前端拿它跟「屏幕上已经画了多少字」对账：短了就说明增量那条路没跟上（游标错位、
     *  事件被合并、连接断过…），立刻拉一次全量走补画 —— 这是兜底的幂等保证，
     *  让「刷新之后永远追不上尾巴」在结构上不可能发生。 */
    /* 【textLen 也要照「真身」算】events 会被压薄，拿它算出来的长度会偏短，
     *  前端据此对账就会以为「自己画多了」。清单不受压薄影响，长度才是真的。 */
    const _items0 = (live && Array.isArray(live.items) && live.items.length) ? live.items : buildLiveItems(all);
    const _textLen = _items0.reduce((a, it) => a + ((it && it.k === 'text') ? String(it.t || '').length : 0), 0);
    /**
     * 【2026-11-11 修·主人报「发消息后消失一下再冒出来」—— 实测抓到的现场】
     *
     * 用 CDP 打桩 logSetLive 连拍，抓到发消息后 **+1419ms** 那一次：
     *     items = 0 条（空数组）   running = true
     * 前端 setLive 收到 `{items:[], running:true}` 就把 st.live 整个换成空清单
     * → 屏幕上这一轮的正文**整段消失**；等 items 长出内容，又**一次性全冒出来**。
     * 主人看到的「消失一下再冒出来」就是这一帧。
     *
     * 空清单怎么来的：新一轮刚开，`live.items` 还是 `[]`、事件也还没进 `all`，
     * `buildLiveItems([])` 自然是 `[]`。但「清单还是空」**不等于「没有内容」**，
     * 只是**还没开始说话**。这种时候不该交出一份空清单 —— 前端会拿它当权威真身覆盖。
     *
     * 修：空清单 + 还在跑 → **连 items 字段都不给**（跟上面 `if (!live)` 那个分支一致；
     * 前端 `Array.isArray(live.items)` 为假 → 不覆盖现有快照，屏幕保持原样）。
     */
    const _runningNow = alive && !(() => {
      const t0 = runningTurns.get(sid);
      return !!(t0 && t0.ac && t0.ac.signal && t0.ac.signal.aborted);
    })();
    const _giveItems = _items0.length > 0 || !_runningNow;
    return json(res, 200, {
      sessionId: sid,
      /* 【2026-11-02 主人报「消息被吞、画面固定」】
       *  原来只写 alive && !live.done。alive 是「runningTurns 里还有这条」，
       *  可续跑/一轮被停掉之后 ac 已经 abort，那个条目要是没被清掉，
       *  这里就永远报 running:true → 前端 busy 锁死、按钮变【停止】、
       *  切回来发消息撞 /api/chat 的 409，主人看到的就是「话被吞」。
       *  口径跟 /api/running（3468 行）对齐：ac 已 abort 的残骸不算在跑。 */
      /* 【2026-11-09 改】同 /api/running：live.done 不等于「这一轮结束了」，
       * 它只是「直播流关了」。只认运行登记 + 没被 abort。 */
      running: alive && !(() => {
        const t0 = runningTurns.get(sid);
        return !!(t0 && t0.ac && t0.ac.signal && t0.ac.signal.aborted);
      })(),
      startedAt: live.startedAt,
      /**
       * 【2026-11-18 加·轮次 id】
       *
       * 前端拿它跟历史消息上的 `_turn` 对一下，就知道「这份直播清单是不是已经
       * 落进正式历史了」—— 落进了就整段丢给历史去画，不用再靠正文文本猜。
       * 老会话 / 老缓存没有这个字段，回 null，前端照旧走原来的兜底逻辑。
       */
      turnId: live.turnId || null,
      endedAt: live.endedAt ?? null,
      since,
      total: all.length,
      nextSince: typeof live.rev === 'number' ? live.rev : all.length,
      textLen: _textLen,
      /* 【2026-11-02 快照】「这一轮现在该显示成什么样」的一份完整清单。
       *  前端只要照它画一遍就行 —— 不传 since 或传 0 时给（全量那趟），
       *  增量那趟没必要重复给（items 已经含了全部正文）。 */
      items: _giveItems ? _items0 : undefined,
      events: tail,
      /* 【2026-11-10 D3】缓存被清成摘要后（done 超 10 分钟），这里给出摘要标记。
       *  此时 running=false、items=[]、events=[]，前端照旧画不出任何直播内容；
       *  想知道那一轮的结局（有没有错、事件计数）看这个字段。 */
      summary: live.summary || null,
    });
  }

  // ---- 前端打个点（切会话耗时、怪现象现场） ----
  /**
   * 【2026-11-03】界面里 __mark() 一直在往这儿 POST（切会话的四个计时点），
   * 可服务端从来没有这个路由 —— 每次切会话浏览器控制台就红三条 405。
   * 主人看见的那句「会报 HTTP 400」有一半就是这么来的噪声。
   * 现在真把它落下来：写进 .state/console.log，查「切会话为什么慢」时直接翻这个。
   */
  if (req.method === 'POST' && url.pathname === '/api/debug-log') {
    try {
      const b = await body(req).catch(() => null);
      const line = new Date().toISOString() + ' [web] ' + JSON.stringify(b || {}).slice(0, 800) + '\n';
      __diagAppend(join(config.dataDir, '.state', 'console.log'), line, 'utf8');
    } catch { /* 记不上就算了 */ }
    return json(res, 200, { ok: true });
  }

  // ---- askApproval 答复：前端确认框（「她要动：xx」）点完回传 ----
  // 挂起表里取 resolve 调掉。取不到（已超时 / 已答过 / 编号不对）就 404，
  // 绝不把「没问着」当成功 —— 那半边由 askApproval 的 60 秒 timer 按「不许」兜底。
  if (req.method === 'POST' && url.pathname === '/api/ask-approval') {
    const b = await body(req).catch(() => null);
    const rid = String((b && b.requestId) || '');
    const fn = PENDING_ASKS.get(rid);
    if (typeof fn !== 'function') {
      try { console.log('[ask] 答复落空：' + rid + ' yes=' + String(b && b.yes) + '（挂起表里没有，可能已超时/已答过）现存 ' + PENDING_ASKS.size + ' 条'); } catch {}
      return json(res, 404, { ok: false, error: '没有这个待确认的请求（可能已经超时或答复过了）。按「不许」处理。' });
    }
    /* 批准记忆（批C）：答复可带 scope（session/rule/forever），白名单过滤在
     * makeAskApproval 的 finish 里做，这里只透传原始答复形状。 */
    fn(((b && b.yes) === true) ? { yes: true, scope: String((b && b.scope) || 'once') } : false);
    return json(res, 200, { ok: true });
  }

  // ---- 哪些会话正在跑（界面切回来时用得上） ----
  if (req.method === 'GET' && url.pathname === '/api/running') {
    const list = [];
    for (const [id, t] of runningTurns.entries()) {
      // 【2026-10-31 修 52】跟 /api/chat/live 同一条兜底：登记还在、但那一轮其实早被停掉了
      // （ac 已 abort），这份残骸会让界面一直以为还在跑：按钮显示「停止」、输入框锁着，
      // 主人切回会话发不出话，还以为是程序卡死。这里先清残骸再报，别把它当活的。
      if (t && t.settled === true) {
        try { releaseTurnRegistration(runningTurns, id, t); } catch {}
        continue;
      }
      if (t && t.ac && t.ac.signal && t.ac.signal.aborted) {
        // 【#832】aborted 只代表请求过停止，未 settled 前绝不删锁放行
        continue;
      }
      const live = liveLogs.get(id);
      /**
       * 【2026-11-09 修·主人报「工具跑着跑着，【正在发送消息】和柜门【运行中】一起消失，而且不再回来」】
       *
       * 原来这里有一句 `if (live && live.done) continue;`。
       * 问题在于 **live.done 只表示「这条直播流关了」，不表示「这一轮结束了」**：
       * 页面切走、连接断一下、客户端为了重连把流掐掉，都会让它变 true，
       * 而服务端那一轮**照样还在跑**（工具还在跑、模型还在想）。
       * 于是 /api/running 把它报成「没在跑」→ 前端隐藏提示 → 这一轮后面的
       * 事件全堆在 live 里没人画，等下次刷新一次性铺出来（就是「多段消息堆一块」）。
       *
       * 现在只看**运行登记本身**：runningTurns 里还挂着、而且没被 abort，就是在跑。
       * 登记由这一轮自己删（收尾的 finally），那才是唯一权威的生命周期；
       * 直播流的死活是传输层的事，不该拿它判业务。
       */
      const _t0 = runningTurns.get(id);
      if (_t0 && _t0.ac && _t0.ac.signal && _t0.ac.signal.aborted) continue;
      if (live && live.done && !_t0) continue;   // 只剩个关掉的直播壳、连登记都没有：别报
      /**
       * 【2026-11-15 加·幽灵登记自愈（主人报「检查鱼在干活，但她实际没干活，发消息也没反应」）】
       *
       * 现场实测 /api/running：
       *   smvwf26l5ap3c  startedAt=0  events=0    ← 纯幽灵：既没开跑时间也没任何事件
       *   smwg61ggmhd4a  startedAt=0  events=73   ← 半截登记
       *   smwgjfw3gggro  idleMs=501278（8 分半没动静）
       *
       * 后果比「显示错了」严重得多：前端看到绿点以为在跑，主人发消息被判成
       * 「这一轮还在跑」→ 排队等待 → **永远等不到**（那一轮其实早没了）。
       * 表现出来就是「她在干活，我发消息没反应」，只能重启才好。
       *
       * 病根：登记只在「这一轮自己收尾的 finally」里删，而收尾可能整条路都走不到
       * （进程被砍、上游挂死、异常从中间穿出去）。于是登记永远留在 Map 里。
       *
       * 自愈规则（都是**只删账、不动数据**）：
       *   ① startedAt<=0 且 events===0 → 纯幽灵，立刻删；
       *   ② 静了超过 30 分钟 → 认定这一轮早没了，删掉并记一行 diag。
       */
      const _nowMs = Date.now();
      const _ageMs = _nowMs - Number(t.startedAt || 0);
      const _evN = live && Array.isArray(live.events) ? live.events.length : 0;
      /**
       * 【2026-11-15 修·长轮被误杀】
       *
       * 规则②原来拿 startedAt 算「静了多久」，可 startedAt 是**开跑**时间：
       * 一个跑回归跑了 35 分钟的轮（每步都有事件、一直在动）会被算成
       * 「静了 35 分钟」直接删账。删账本身不动数据，但界面上的绿点没了、
       * 后台叫醒的续跑账也没了 —— 看着就是「她干到一半自己停了」。
       * 现在改成从「最后一次有动静」算，一个事件都没有时才退回 startedAt。
       */
      /* 【2026-11-16 修·startedAt=0 的登记被无条件删账】
       * 病根：_lastAlive 原来直接退成 `Number(t.startedAt)||0` = 0，
       * 于是 _nowMs - _lastAlive 是个天文数字（几十亿毫秒），
       * 必然大于 30 分钟 → 规则②把这条账无条件删掉。
       * 实测修理鱼(smwg61ggmhd4a)：startedAt=0 events=73，15 次被这样删。
       * 修法：startedAt 无效时先不许删，只把「没有开跑时间」当作可疑，
       * 交给下面的 30 分钟判据从**事件时间**算；事件也没有才退成「现在」（不删）。 */
      let _lastAlive = Number(t.startedAt) || 0;
      if (!(_lastAlive > 0)) {
        /* startedAt 无效：改从**第一条**事件的时间当开跑时间。
         * 一条事件都没有才退成「现在」（宁可不删，也不要凭空判死）。 */
        _lastAlive = _nowMs;
        if (live && _evN) {
          for (let i = 0; i < _evN; i += 1) {
            const _e = live.events[i];
            const _a = Number(_e && (_e.at ?? _e.ts));
            if (Number.isFinite(_a) && _a > 0) { _lastAlive = _a; break; }
          }
        }
      }
      if (live && _evN) {
        /* 从尾部往前找最近一条带时间的事件（at 或 ts）。
         * 【2026-12-26 修·只认 at 不认 ts】落盘再读回来的 live 事件只有 ts
         * （journalLiveEvent 存的 {k:'ev', ev} 里没有 at），原来只读 e.at →
         * 读到 NaN → _lastAlive 停在 startedAt → 干了一个多小时的轮被当成
         * 「静了 30 分钟」误删 running 记录（裙摆鱼 02:21:22 就是这么被删的，
         * 界面上绿点没了、/api/running 空，轮其实还在跑）。
         * 现在 at 和 ts 都认（at 是内存追加时间，ts 是落盘事件时间）。 */
        for (let i = _evN - 1; i >= 0 && i >= _evN - 200; i -= 1) {
          const _e = live.events[i];
          const _a = Number(_e && (_e.at ?? _e.ts));
          if (Number.isFinite(_a) && _a > 0) { if (_a > _lastAlive) _lastAlive = _a; break; }
        }
      }
      if ((!Number(t.startedAt) || Number(t.startedAt) <= 0) && _evN === 0) {
        try { releaseTurnRegistration(runningTurns, id, t); } catch {}
        try { diagLog('ghost-turn-clean', id + ' startedAt=0 events=0（幽灵登记）'); } catch {}
        continue;
      }
      if (Number(t.startedAt) > 0 && (_nowMs - _lastAlive) > 30 * 60 * 1000) {
        try { releaseTurnRegistration(runningTurns, id, t); } catch {}
        try { diagLog('ghost-turn-clean', id + ' 静了 ' + Math.round((_nowMs - _lastAlive) / 60000) + ' 分钟（判定早结束）'); } catch {}
        continue;
      }
      /**
       * 【2026-11-07 加·「在跑」和「卡住了」得能分开】
       *
       * 主人报：「会话列表显示她在跑（小绿点），点进去发现她早停了」。
       * 查下来两边都是真的：runningTurns 里确实挂着这条，可 events=0、
       * 会话文件好几分钟没动 —— 请求发出去了，模型一个字都没回。
       *
       * 界面只拿得到 startedAt 和 events，分不出「正在想」和「卡死了」。
       * 这里补三个量：最后一次事件的时间、已经等了多久、有没有在动。
       * 前端就能把绿点变成「回过字没」的绿 / 「超过 90 秒没动静」的黄。
       */
      const now = Date.now();
      const evCount = live ? live.events.length : 0;
      let lastEventAt = Number(t.startedAt) || 0;
      if (live && evCount) {
        /**
         * 【2026-11-07 修·事件不一定都有 at】
         *
         * 主路径 push({ ...ev, at: Date.now() }) 带 at，但小鲸那条
         * （live.events.push({ type:'whale', who, text })）不带。
         * 最早写成「取最后一个的 at，没有就退回开跑时间」——
         * 一旦最后一个恰好是没 at 的那种，idleMs 就变成「从开跑算起」，
         * 实测把一个刚在动的会话报成「卡住 17 分钟」。往前找最近一个带 at 的。
         */
        for (let i = evCount - 1; i >= 0 && i >= evCount - 8; i -= 1) {
          const _e = live.events[i];
          const a = Number(_e && (_e.at ?? _e.ts));
          if (Number.isFinite(a) && a > 0) { lastEventAt = a; break; }
        }
      }
      list.push({
        sessionId: id,
        startedAt: t.startedAt ?? 0,
        events: evCount,
        lastEventAt,
        /* 从「最后一次有动静」算起静了多久；一个事件都没有时从开跑算起 */
        idleMs: Math.max(0, now - lastEventAt),
      });
    }
    return json(res, 200, { running: list });
  }

  /* 【2026-11-16 主人钦点】/api/jobs/running 跟着后台作业一起删了（那个能力不存在了）。 */

  // ---- 429 自动回退：状态 / 开关 / 立即迁移 ----
  if (req.method === 'GET' && url.pathname === '/api/retry429') {
    const sid = url.searchParams.get('sessionId') || '';
    return json(res, 200, retryState(sid));
  }

  if (req.method === 'POST' && url.pathname === '/api/retry429/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      setRetry429(payload ?? {});
      return json(res, 200, retryState(String(payload?.sessionId ?? '')));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 手动「立即换会话」：主人不想等了，直接把当前会话交接到新会话
  if (req.method === 'POST' && url.pathname === '/api/retry429/migrate-now') {
    const { sessionId: sid = '' } = await body(req).catch(() => ({}));
    if (!isSessionId(sid)) return json(res, 400, { error: 'bad sessionId' });
    if (getMigrating()) return json(res, 409, { error: '已经有一个会话在交接了，等它跑完' });

    const cur = getSession(sid);
    if (!cur) return json(res, 404, { error: 'session not found' });
    // 正在跑的先停手，别并行
    const running = runningTurns.get(sid);
    if (running?.ac) {
      running.ac.abort('handoff');
      await Promise.race([running.done, new Promise((r) => setTimeout(r, 8000))]);
    }

    try {
      setMigrating(sid);
      const { handoffSummary } = await import('./retry429.mjs');
      const summaryText = handoffSummary(cur.messages ?? []);
      const newId = newSessionId();
      const fresh = {
        id: newId,
        title: titleFromMessage('（手动接续）' + (cur.title ?? '')),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [
          ...sysSeed(newId),
          { role: 'user', content: handoffMessage(summaryText, cur.title ?? ''), _sysNote: true, _at: Date.now() },
        ],
      };
      sessions.set(newId, fresh);
      saveSession(fresh);
      setLastSessionId(newId);
      startCooldownSafe(newId);
      const info = recordMigration({ from: sid, to: newId, manual: true, summaryChars: summaryText.length });
      return json(res, 200, { ok: true, from: sid, to: newId, session: publicSession(fresh), migration: info });
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    } finally {
      setMigrating(null);
    }
  }

  // ---- 思考档位：读 / 改 ----
  /* 【2026-12-27 主人要求「切换模型时自动测支持档位」】带 activeLevels：
   *   · 这是当前生效模型探测到的（或本地保底的）支持档位，给模型面板那个下拉
   *     【当前思考强度】用——它以前永远是全量 LEVELS，切了模型也不变；
   *   · ?probe=1 是前端在「切模型」那一刻发的：这一次 await 探测的真结果回来
   *     再答（fresh 强制重问上游）；不带 probe 的调用（开面板、保存档位回包）
   *     仍走 wait:false 快路径，不许把面板打开拖慢。
   *   · activeEndpoint() 本来就只返回能说话的聊天模型（`models.mjs:232` 已按
   *     normKind 过滤掉生图/生视频，对象上也没有 kind 字段），这里读 ep.kind
   *     只是各自兜底：读不到就是 chat，绝不会把生图端点拿去问思考档位。 */
  if (req.method === 'GET' && url.pathname === '/api/thinking') {
    const probe = url.searchParams.get('probe') === '1';
    const ep = activeEndpoint();
    const activeLevels = (ep && String(ep.kind || 'chat') !== 'image' && String(ep.kind || 'chat') !== 'video')
      ? await detectSessionLevels(ep, fetch, probe ? { fresh: true } : { wait: false })
      : [];
    return json(res, 200, { ...getThinking(), levels: LEVELS, activeLevels });
  }

  if (req.method === 'POST' && url.pathname === '/api/thinking/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      /* 回包也带上 activeLevels：不带的话前端 `thinkState = r` 会把刚探到的
       * 支持档位冲掉、又露回全量。保存档位本身走快路径（不重新探），已经探过
       * 的结果就用探到的、没探过才给本地保底——不许因为存个档位就去等上游。 */
      const saved = setThinking(payload ?? {});
      const ep = activeEndpoint();
      const activeLevels = (ep && String(ep.kind || 'chat') !== 'image' && String(ep.kind || 'chat') !== 'video')
        ? await detectSessionLevels(ep, fetch, { wait: false })
        : [];
      return json(res, 200, { ...saved, levels: LEVELS, activeLevels });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 把删掉的 .env 模型恢复回列表 ----
  if (req.method === 'POST' && url.pathname === '/api/models/restore-env') {
    try {
      return json(res, 200, restoreEnvModel());
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 自检：看结果 / 手动重跑 ----
  if (req.method === 'GET' && url.pathname === '/api/selfcheck') {
    return json(res, 200, { last: lastSelfCheck(), pending: pendingIssues() });
  }

  if (req.method === 'POST' && url.pathname === '/api/selfcheck/run') {
    // 手动重跑一次 AI 自检（界面上的「重新自检」调这个）
    try {
      return json(res, 200, await runSelfCheck());
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 当前身份：现在我以谁的身份在跟她们说话 ----
  //
  // 【这套东西不是装饰】主人 2026-10-27 定：
  //   · 换成别的身份，她们要真以为说话的不是主人，可以不听命令；
  //   · 安全词只有主人身份说了才算数（见 /api/chat 里 __speakerIsOwner 那段）。
  // 所以切身份这个动作**立即生效、不需要重启**，下一轮就按新身份走。
  /**
   * ═══════════════════════════════════════════════════════════════
   * 【2026-11-14 主人钦点·身份与「屋里的人」双向互斥】（2026-12-29 修订 ↓）
   * 截图实锤：以「小鲸」身份说话，同时「屋里的人」里也有小鲸 ——
   * 屏幕上全是「小鲸」，分不清是主人在扮演，还是智能体自己在说。
   * 两条硬规矩（服务端做闸，前端绕不过）：
   *   ① 某智能体还在屋里（**不管启没启用**）→ 不能切成它的身份；
   *   ② 当前身份是某智能体 → 不能把 TA 加进/启用到屋里。
   * 按名字对应（身份「小鱼」↔ 智能体「小鱼」），id 兜底
   * （fish↔xiaoyu、whale↔xiaojing）。
   *
   * 【2026-12-29 主人修订·未启用可借身份，借用期锁启用】
   * 主人原话：「【屋里的人】里某个智能体未启用时，可以用该智能体身份说话，
   * 且在用这个智能体身份过程中无法在【屋里的人】启用该智能体」。
   * 新口径（服务端做闸，前端绕不过）：
   *   ① 已启用的智能体 → 仍不许切她的身份（启用着 + 主人扮她 = 屏幕全是她，
   *      分不清演还是真说——这条防混淆保留）；
   *   ② 未启用的智能体 → 可以切她的身份（屋里没开、只有借来的身份在说话，不混淆）；
   *   ③ 借用期间 → 在屋里不能启用她（toggle 开启与加入屋里两条路都拒；
   *      关掉她本来就关着，无需挡）。换回别的身份后即可启用。
   * identityBlockedByGroup 只认「启用着」；agentBlockedByIdentity 不变（③）。
   * ═══════════════════════════════════════════════════════════════
   */
  const IDENTITY_AGENT_ALIAS = { fish: 'xiaoyu', whale: 'xiaojing' };
  function identityBlockedByGroup(id, sid) {
    try {
      const one = listIdentities().find((x) => x.id === String(id));
      const nm = one ? String(one.name || '').trim() : '';
      const alias = IDENTITY_AGENT_ALIAS[String(id)] || '';
      const ids = groupAgentIds(sid).map((x) => String(x));
      for (const aid of ids) {
        const ag = getAgent(aid) || {};
        const agName = String(ag.name || '').trim();
        const hit = (alias && aid === alias) || (nm && agName && agName === nm);
        if (!hit) continue;
        /* 【2026-12-29 修订】只有「启用着」才挡切换：未启用的可以借身份说话
         *（借用期间屋里启用被 agentBlockedByIdentity 锁住，见 toggle/加入两处）。
         * 启没启用认 mateSwitchOn（小鱼/小鲸认各自 presence，其余认牌子表），
         * 跟屋里牌子、主智能体判据同一套。查不动按启用处理（保守挡）。 */
        let on = true;
        try { on = mateSwitchOn(aid, sid); } catch { on = true; }
        if (on) return agName || aid;
      }
    } catch { /* 查不动就放行，别把切换整个卡死 */ }
    return null;
  }
  function agentBlockedByIdentity(agentId, sid) {
    try {
      const cur = currentIdentity(sid) || {};
      const curName = String(cur.name || '').trim();
      const ag = getAgent(String(agentId)) || {};
      const agName = String(ag.name || '').trim();
      if (curName && agName && curName === agName) return curName;
      const alias = IDENTITY_AGENT_ALIAS[String(cur.id)] || '';
      if (alias && String(agentId) === alias) return curName;
    } catch { /* 同上 */ }
    return null;
  }

  if (req.method === 'GET' && url.pathname === '/api/identity') {
    // 身份按会话算：带上会话 id，界面拿到的才是「这个会话现在是谁在说话」
    const sid = String(url.searchParams.get('sessionId') || '').trim() || getLastSessionId() || '';
    return json(res, 200, identityState(sid));
  }

  if (req.method === 'POST' && url.pathname === '/api/identity/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const id = String(payload?.id || '');
    if (!id) return json(res, 400, { error: '没说是哪个身份' });
    /* 【2026-11-14】屋里还有这个智能体 → 不许切她的身份（截图那个「全是小鲸」的根子）
     * 【2026-12-29 修订】只挡「启用着」的：未启用的可以借身份说话（借用期屋里启不了她） */
    {
      const _sidCheck = String(payload?.sessionId || '').trim() || getLastSessionId() || '';
      const _blocked = identityBlockedByGroup(id, _sidCheck);
      if (_blocked) {
        return json(res, 409, {
          error: '「' + _blocked + '」在屋里还开着——先关掉 TA（或换个别的人），不然分不清是你在演还是她在说。',
        });
      }
    }
    /**
     * 【身份按会话记 —— 2026-10-28 主人报「用小鲸身份问我是谁，她答你是主人」】
     *
     * 切完只影响这个会话，别的会话、历史消息都不动。
     *
     * sessionId 没给就落到「当前会话」（getLastSessionId）。千万别留空：
     * 留空 = 只改全局 current，这个会话的 bySession 一条不记。
     * 下一轮按会话去查查不到 → 回落到全局 → 全局还是主人 → 她照样答「你是主人」。
     * 这就是主人截图里那个「用小鲸身份问我是谁」的真相。
     */
    const sid = String(payload?.sessionId || '').trim() || getLastSessionId() || '';
    /* 【2026-11-13 主人报「切身份是全局的」】切换前把其它所有已有会话没记过
     * bySession 的固化成切换前的身份——global current 照旧给新会话继承，
     * 但不再波及任何已有会话。 */
    try {
      const _others = listSessions().map((x) => String(x && x.id || '')).filter((x) => x && x !== sid);
      const _pin = pinOthersBeforeSwitch(_others);
      if (_pin.pinned) console.log('[identity] 固化其它会话身份 ' + _pin.pinned + ' 个');
    } catch { /* 固化失败不挡切换 */ }
    if (!setIdentity(id, sid)) return json(res, 404, { error: '没有这个身份' });

    /**
     * 【切完身份，开场白跟着动 —— 2026-10-28 主人要求】
     *
     * 主人原话：「切换身份当前身份非主人时，自动禁用开场白，切换主人身份时启用开场白」。
     *
     * 两个方向都得管，光管新建会话不够：
     *   · 切成非主人 → 会话里可能**已经垫着**那两句「主人：在吗 / 小鱼：主人你可算来了」。
     *     留着它，就等于让一段写着「主人」的假前情一直躺在她上下文里，
     *     后面每一轮都要跟它打架。所以这里要把已垫的那两条摘掉。
     *   · 切回主人 → 这个会话可能因为「那时候不是主人」而没垫，
     *     现在该补。补不补得上交给 startOpening 自己判断（它已经有全部闸门）。
     *
     * 摘的时候只认 isOpeningMessage —— 主人自己打的那句「在吗」绝不能当成开场白删掉。
     *
     * 【2026-10-28 二次修：两种错都不能再犯】
     *   1. 全文扫 → 把主人说的「在吗」删了。现在只认开头那一对，且 user/assistant 都得命中。
     *   2. 把主人**真说过的话**当成开场白。位置对了也不够：
     *      开场白是服务端自己垫的，垫完立刻 markOpened 记一笔。
     *      openings.json 里**没有**这个会话的记录 → 开头这对不是我们垫的 → 一律不动。
     *      宁可留着一段假前情，也不能删主人一句话。
     */
    let openingNote = '';
    try {
      const session = getSession(sid);
      if (session) {
        const me = currentIdentity(sid);
        if (me && me.id !== 'owner') {
          /**
           * 【只摘「开头那一对」，且必须是服务端自己垫过的】—— 2026-10-28
           *
           * isOpeningMessage 是按**内容**认的，主人自己打一句「在吗」也会命中。
           * 全文过滤一遍就等于把主人真说的话删了 —— 那比留着一句假前情严重得多。
           *
           * 所以两道锁一起上：
           *   · 位置锁：开场白一定是「新建会话时垫在最前面的那两条」，
           *     跳过 system / context 后的头两条，user 紧接 assistant；
           *   · 记号锁：垫完会 markOpened 往 openings.json 记一笔，没这笔就不是我们垫的。
           * 两道全过才摘。缺一道就原样留着，一个字都不动。
           */
          /* ══════════════════════════════════════════════════════════════
             【2026-11-14 主人钦点·「不隐藏」】
             切成非主人时**完全不碰开场白** —— 不删、不藏、不打标记。
             原来这里是 `splice` 物理删除，造成三连问题：
               · 切回主人补不回来（只给空会话补）→ 切走再回来「开场白不见了」；
               · 下标整体前移 → 回退/分支记的 at 错位，可能退错/分错；
               · 服务端已经没这条了，前端挂着的删除按钮点下去当然「删不掉」。
             开场白是她自己说的话，留着不影响「这一轮谁在说话」的判断
             （身份靠消息本身，不靠删历史）。所以这里什么都不做。
             ══════════════════════════════════════════════════════════════ */
          void openingSpan;
        } else if (me && me.id === 'owner') {
          // 切回主人：会话还是空的（只有 system）就把开场白补回去，
          // 补不补得上交给 startOpening 自己判断（它已经有全部闸门）。
          // 非空会话里开场白一直原样留着（切成非主人时没动过），不需要恢复动作。
          const live = (session.messages || []).filter((m) => m && m.role !== 'system');
          if (!live.length) {
            await startOpening(sid);
            openingNote = '已补上开场白';
          }
        }
      }
    } catch (e) {
      openingNote = '开场白联动没做成：' + String(e?.message ?? e);
    }

    return json(res, 200, { ...identityState(sid), openingNote });
  }

  if (req.method === 'POST' && url.pathname === '/api/identity/add') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const item = addCustomIdentity({
      name: payload?.name,
      desc: payload?.desc,
      address: payload?.address,
    });
    if (!item) return json(res, 400, { error: '名字不能空，自定义身份也最多 20 个' });
    return json(res, 200, { ...identityState(), added: item });
  }

  if (req.method === 'POST' && url.pathname === '/api/identity/update') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    // 2026-10-29：内置身份（主人/小鱼/小鲸）也允许编辑了 —— 主人原话
    // 「切换身份页的内置身份信息可以编辑」。改的是 identity.json 里的补丁，出厂常量不动。
    if (!editIdentity(String(payload?.id || ''), {
      name: payload?.name,
      desc: payload?.desc,
      address: payload?.address,
      she: payload?.she,
    })) return json(res, 400, { error: '改不了：没这个身份，或者名字空了' });
    return json(res, 200, identityState());
  }

  if (req.method === 'POST' && url.pathname === '/api/identity/reset') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    // 只对内建身份有意义：把主人改过的那份补丁删掉，回到出厂介绍/称呼。
    resetBuiltinIdentity(String(payload?.id || ''));
    return json(res, 200, identityState());
  }

  // 【2026-11-04 主人要求】「设为默认」存下的就是「恢复默认」回来的那份
  if (req.method === 'POST' && url.pathname === '/api/identity/as-default') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    /**
     * 【2026-11-11 修·主人报「设为默认会把恢复出厂默认设成默认」】
     *
     * 前端现在把**输入框里的值**一起送过来（name/desc/address）。
     * 以前这里只传 id，后端只能读磁盘上已保存的补丁 —— 于是
     * 「改了没保存就点设为默认」存的是旧版；「从没保存过」存的是空对象（= 出厂原样）。
     * 有 patch 就按 patch 存；没有（老脚本/老前端）仍退回读盘上那份。
     */
    const raw = (payload && typeof payload === 'object') ? payload : {};
    let patch = null;
    if (raw.patch && typeof raw.patch === 'object' && !Array.isArray(raw.patch)) {
      patch = raw.patch;
    } else if (raw.name !== undefined || raw.desc !== undefined || raw.address !== undefined) {
      patch = {};
      if (raw.name !== undefined) patch.name = String(raw.name);
      if (raw.desc !== undefined) patch.desc = String(raw.desc);
      if (raw.address !== undefined) patch.address = String(raw.address);
    }
    const ok = setIdentityAsDefault(String(raw.id || ''), patch);
    if (!ok) return json(res, 400, { error: '只有内建身份能设默认' });
    return json(res, 200, Object.assign({ ok: true }, identityState()));
  }

  if (req.method === 'POST' && url.pathname === '/api/identity/restore-default') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    const ok = restoreIdentityDefault(String(payload?.id || ''));
    if (!ok) return json(res, 400, { error: '只有内建身份能恢复默认' });
    return json(res, 200, Object.assign({ ok: true }, identityState()));
  }

  if (req.method === 'POST' && url.pathname === '/api/identity/remove') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    if (!removeCustomIdentity(String(payload?.id || ''))) {
      return json(res, 400, { error: '删不了：内置身份不许删，或者没这个身份' });
    }
    return json(res, 200, identityState());
  }

  // ---- 功能：列表 / 开 / 关 ----
  /* 【2026-11-05 修·这一行原来是块注释开头，把下面 62 行全注释掉了】
   *
   * 症状：点【功能】显示「读取功能列表失败」—— /api/features 的路由
   * 正好落在这段注释里，压根没执行，请求一路掉到静态文件兜底，回 404。
   * 一起被吞的还有整个 cron（定时任务）的所有路由。
   *
   * 成因：这里开了块注释却没在这一段收尾，结束符落到了下面「陪看屏幕」
   * 那个注释块的末尾 —— 中间所有代码都成了注释正文。JS 语法完全合法，
   * node --check 一个字都不会报。
   *
   * 现在收在正确位置：下面的 cron / features 路由全部恢复生效。
   */
  // ===== 知识库（2026-11-12 主人钦点）：所有会话共享的书架 =====
  /* 【2026-11-17 主人查·删掉旧书架知识卡的 6 条死路由】
   *
   * 原话：「/api/knowledge/* 里是否存在 server.mjs 里活着，但前端已经没有调它的地方的路由」
   * 查完确认：6 条全死（前端全仓 0 处调用，守卫脚本也 0 处引用）。
   * 界面早就不在了 —— public/index.html:4945 那句注释写着
   * 「旧书架知识卡 UI 按主人原令删除（仅保留知识库按钮）」，接口却一直留着。
   *
   * 注意：**knowledge.mjs 模块本身不能删** —— tools.mjs 还在用
   * （digestForAgent 给 agent 查知识卡、saveCard 存卡、initKnowledge 启动建索引）。
   * 死的只是这层 HTTP 皮。
   */
  /* 【2026-11-14 恢复·会话知识库（手路库）的界面接口】
   * know.mjs 是上午主人钦点建在生效层的，集成代码随 server.mjs 被 sync 覆盖丢了。
   * 现在收编回仓库：这里给界面两个口——列全部手路 / 删一条。 */
  if (req.method === 'GET' && url.pathname === '/api/know') {
    const { knowAll } = await import('./know.mjs');
    return json(res, 200, { items: knowAll() });
  }
  /* 【2026-11-14 主人钦点·知识库面板三件套】知识史书的统计+目录（文本账） */
  if (req.method === 'GET' && url.pathname === '/api/know/chronicle') {
    const m = await import('./know-chronicle.mjs');
    return json(res, 200, { stats: m.knowChronStats(), text: m.knowChronToc({ limit: 50 }) });
  }
  if (req.method === 'GET' && url.pathname === '/api/know/chronicle/search') {
    const m = await import('./know-chronicle.mjs');
    const q = url.searchParams;
    return json(res, 200, m.knowChronSearch({ query: q.get('query') || '', limit: 12 }));
  }
  if (req.method === 'POST' && url.pathname === '/api/know/delete') {
    const { trigger } = await body(req).catch(() => ({}));
    const { knowDelete } = await import('./know.mjs');
    const out = knowDelete(trigger);
    return json(res, out.ok ? 200 : 400, out);
  }
  /* 【2026-11-14 主人钦点·全会话可增改】面板里直接记/改手路。
   * knowAdd 同 trigger 覆盖更新（旧版进史书留底），所以保存接口一个就够。 */
  if (req.method === 'POST' && url.pathname === '/api/know/save') {
    const { trigger, steps, by } = await body(req).catch(() => ({}));
    const { knowAdd } = await import('./know.mjs');
    try {
      const out = knowAdd({ trigger, steps, source: '面板', by: String(by || '主人') });
      return json(res, out.ok ? 200 : 400, out);
    } catch (e) {
      return json(res, 500, { ok: false, error: String(e?.message ?? e) });
    }
  }
  /* 【2026-11-17 删·见上面那条注释，这 5 条也是旧书架的死路由】
   * /api/knowledge/export、/save、/delete、/import、/reorder —— 前端全仓 0 处调用。 */

  // ===== 定时任务（cron）—— 按主人要求加的 =====
  if (req.method === 'GET' && url.pathname === '/api/cron') {
    // 【2026-11-15 按会话】带 sid 参数时只返回该会话的任务；不传则返回全部（兼容旧调用）
    const sid = String(url.searchParams.get('sid') || '');
    const all = listTasks();
    const tasks = sid ? all.filter((t) => !t.sessionId || t.sessionId === sid) : all;
    return json(res, 200, { tasks, limits: { tickMs: 30000 } });
  }

  if (req.method === 'POST' && url.pathname === '/api/cron') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'bad body' }); }
    try {
      const task = addTask(payload || {});
      return json(res, 200, { ok: true, task, tasks: listTasks() });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/cron/remove') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'bad body' }); }
    const r = removeTask(payload && payload.id);
    return json(res, 200, { ok: true, ...r, tasks: listTasks() });
  }

  /* 【2026-11-06 修】前端那颗「删」发的是 DELETE /api/cron?id=xxx，这里原来只有 POST /remove，
   * 于是界面点删除返回 405，前端拿 try/catch 一裹静默吞掉 —— 看着像「点了没反应」。
   * 补上 DELETE 这条路（id 从 query 里拿），跟前端已经写好的调用对齐。 */
  if (req.method === 'DELETE' && url.pathname === '/api/cron') {
    const id = url.searchParams.get('id');
    const r = removeTask(id);
    return json(res, 200, { ok: true, ...r, tasks: listTasks() });
  }

  if (req.method === 'POST' && url.pathname === '/api/cron/toggle') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'bad body' }); }
    const r = cronSetEnabled(payload && payload.id, Boolean(payload && payload.on));
    return json(res, 200, { ok: true, ...r, tasks: listTasks() });
  }

  if (req.method === 'POST' && url.pathname === '/api/cron/run') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'bad body' }); }
    const want = String((payload && payload.id) || '');
    const hit = listTasks().find((t) => String(t.id) === want);
    if (!hit) return json(res, 404, { error: '没这个任务' });
    try {
      await runCronTask(hit);
      return json(res, 200, { ok: true, tasks: listTasks() });
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    }
  }

  /**
   * 【2026-11-10 按会话】功能开关从「全局」改成「按会话」。
   *
   * 读：带 sessionId 就按这个会话算（三级回退：会话表 → 全局表 → defaultOn）；
   *     不带就退回全局 —— **只为兼容老前端/老脚本**，新代码一律带 sessionId。
   * 写：见下面的 /api/features/set，一律 setFeatureScoped()，缺 sessionId 直接 400。
   */
  if (req.method === 'GET' && url.pathname === '/api/features') {
    const sid = String(url.searchParams.get('sessionId') || '') || '';
    return json(res, 200, getFeatures(sid));
  }

  /**
   * 【陪看屏幕 · 她最近看过的那几张】2026-11-01
   *
   * 主人问过一次「她到底看了什么」，当时只能翻盘上的目录。
   * 这条接口把最近几帧（时间 / 前台窗口 / 为什么看 / 缩图路径）列出来给界面用。
   *
   * 只回**缩图**路径，不回整张原图 —— 缩图 78KB 左右，界面画一排不心疼；
   * 点开看大图再走 /api/frames/<id> 那条（见下面的静态段）。
   * 顺便 prune() 一次：这个接口本来就不常调，顺手把两小时前的清掉。
   */
  /**
   * 【关闭显示屏】界面按钮（2026-11-11 主人要的）
   *
   * 和工具 screen_off 走同一个实现（turnOffScreen），不另写一套 ——
   * 两套实现迟早会走偏：按钮能用、工具不能用，或者反过来。
   *
   * 功能关掉时按钮也要拦住：这里先查 screenOff 这个功能开关，
   * 关了就直接 403 并如实说"功能被关了"，不假装关屏成功。
   */
  if (req.method === 'POST' && (url.pathname === '/api/screen/off' || url.pathname === '/api/screen/on')) {
    let payload = {};
    try { payload = await body(req); } catch { payload = {}; }
    const sid = String(payload?.sessionId || url.searchParams.get('sessionId') || '') || '';
    /* 只有「关」受功能开关管；「开」一律放行 ——
       否则主人一关功能、屏幕又正好黑着，就再也开不回来了（虽然物理按键还能救，
       但那是把功能开关变成了惩罚）。 */
    if (url.pathname === '/api/screen/off') {
      try {
        if (featureOnFor(sid, 'screenOff') === false) {
          return json(res, 403, { error: '「关闭显示屏」这个功能被关掉了，去【功能】里打开再试。' });
        }
      } catch { /* 查不到开关就当开着，别把人挡在门外 */ }
    }
    try {
      if (url.pathname === '/api/screen/off') {
        const r = await turnOffScreen({
          keepBrightness: Boolean(payload?.keepBrightness),
          /* 默认跟独立小工具一致：先变暗 3 秒做预告，再彻底熄屏。
             传 0 可以跳过预告直接黑。 */
          armSeconds: Number.isFinite(Number(payload?.armSeconds)) ? Number(payload.armSeconds) : 3,
        });
        if (!r.ok) return json(res, 500, { error: r.error || '关屏失败' });
        return json(res, 200, { ok: true, note: '显示器已关闭，电脑仍在运行' });
      }
      const r = await turnOnScreen();
      if (!r.ok) return json(res, 500, { error: r.error || '恢复失败' });
      return json(res, 200, { ok: true, note: '显示已恢复' });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 【主动截一张】2026-11-28 加（前端移植第一批·第 11 项）
   *
   * 跟「最近看过」是两件事，别混：
   *   · 「最近看过」= 她自己抬头看屏幕时留下的帧，主人事后回看
   *   · 这里 = **主人主动**让她看一眼，拍完就把这张塞进当前对话
   *
   * 【为什么单独一条接口，而不是复用工具 screen_look】
   * 工具那条路是给模型自己调的，会进 tool_calls、要在柜子里画一张卡。
   * 主人按按钮是「我让你看」，不该在对话里凭空多一次工具调用 ——
   * 所以这里只落一个文件，把 id 交回前端，由前端决定怎么塞。
   *
   * 【关着也允许拍】
   * 「陪看屏幕」那个开关管的是**她自作主张看**；主人亲手按的那一下不受它管，
   * 否则主人想看还得先去功能面板开开关，等于用开关惩罚自己。
   */
  if (req.method === 'POST' && url.pathname === '/api/screen/capture') {
    try {
      const r = await captureScreen({ width: 1600, quality: 78, tag: 'manual' });
      if (!r || !r.ok) return json(res, 500, { ok: false, error: (r && r.error) || '截屏失败' });
      return json(res, 200, {
        ok: true,
        id: r.id,
        /* path 要回：前端的附件链路（appendAttach → runTurn）认的是**本地路径**，
         * 不是 dataUrl。截图本来就落在这台机器的帧目录里，直接把路径给它，
         * 点「拍一张」等于从盘上挑了一张图，跟手动选图走完全同一条路。 */
        path: r.full,
        name: '屏幕截图.png',
        /* 只回 id 不回 small 绝对路径：前端看图统一走 /api/frames/<id>?size=... */
        width: (r.meta && r.meta.small && r.meta.small.width) || 0,
        height: (r.meta && r.meta.small && r.meta.small.height) || 0,
        title: (r.meta && r.meta.title) || '',
      });
    } catch (e) {
      return json(res, 500, { ok: false, error: String(e?.message ?? e) });
    }
  }

  /**
   * 【增强提示词】输入框右下角那颗星星（2026-11-11 主人要的）
   *
   * 主人写下「帮我看看这个报错」，点一下星星 → 这句话被改写成更具体的表述，
   * **直接替换回输入框**，他自己决定发不发。不发就点「恢复原文」。
   *
   * 【为什么要单独一条接口，而不是塞进 /api/chat】
   * 这是一次性改写，**不能进会话历史**：进了历史，主人真正发出去的那句话
   * 前面就多了一段他没说过的内容。所以走独立接口 + 独立提示词 + 非流式调用。
   *
   * 【为什么失败也返回 200】
   * 界面那颗星星要区分三种收场：成功（换文案）、取消（静默恢复原文，
   * 是主人再点一下造成的，不该弹错误）、失败（tooltip 显示原因）。
   * 全用 200 + success/code 表达，前端只认这套字段，不用去猜 HTTP 状态码。
   * 404/500 只在「接口本身出问题」时才出现。
   */
  if (req.method === 'POST' && url.pathname === '/api/enhance-prompt') {
    let payload = {};
    try { payload = await body(req); } catch { payload = {}; }
    const text = String(payload?.text ?? '');
    const sid = String(payload?.sessionId ?? '') || '';
    if (!text.trim()) {
      return json(res, 200, { success: false, text: '', code: 'empty_input', error: '输入框是空的，没东西可增强。' });
    }
    try {
      const r = await enhancePrompt({ text, sessionId: sid, model: payload?.model || undefined });
      if (r && r.ok) return json(res, 200, { success: true, text: r.text });
      return json(res, 200, { success: false, text: '', code: (r && r.code) || 'unknown', error: (r && r.error) || '增强失败' });
    } catch (e) {
      /* 取消：主人再点一下星星。界面要静默恢复原文，所以这里给 success:false + aborted，
       * 前端见 aborted 不弹任何提示。 */
      if (e?.name === 'AbortError') return json(res, 200, { success: false, text: '', code: 'aborted' });
      return json(res, 500, { success: false, text: '', code: 'unknown', error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/screen/frames') {
    try {
      // 顺手清一次两小时前的（这个接口本来就不常调，不用另起定时器）
      try { pruneFrames(); } catch { /* 清不掉不影响列表 */ }
      const frames = recentFrames(12);
      // getEnabledMap()[id] === false 才是「主人关掉了」；没这个键或 true 都算开着
      const en = (() => { try { return getEnabledMap().screenSense !== false; } catch { return true; } })();
      return json(res, 200, { ok: true, frames, enabled: en });
    } catch (e) {
      return json(res, 200, { ok: true, frames: [], note: String(e?.message ?? e) });
    }
  }
  /**
   * 【那一帧的缩图】给界面点开看大一点用。
   *
   * 只许取 .state/frames 目录里的东西：id 是 capture() 生成的，
   * 但地址栏里传什么进来都得防一手 —— 这里只认 [a-z0-9-] 拼出来的 id，
   * 拼不出就 400，绝不让 ../ 溜出这个目录。
   */
  if (req.method === 'GET' && url.pathname.startsWith('/api/frames/')) {
    const id = decodeURIComponent(url.pathname.slice('/api/frames/'.length));
    if (!/^[a-z0-9][a-z0-9-]{2,40}$/i.test(id)) return json(res, 400, { error: 'bad frame id' });
    const want = String(url.searchParams.get('size') || 'small');
    const name = id + (want === 'full' ? '.png' : '-small.jpg');
    try {
      const buf = await readFile(join(screenFrameDir(), name));
      res.writeHead(200, {
        'Content-Type': want === 'full' ? 'image/png' : 'image/jpeg',
        'Cache-Control': 'no-store',
        'Content-Length': String(buf.length),
      });
      return res.end(buf);
    } catch {
      return json(res, 404, { error: '这一帧不在了（两小时后会自动清掉）' });
    }
  }

  /* 【2026-11-12 主人钦定·发送缓冲】功能的数值设置（秒数）读写 */
  if (req.method === 'GET' && url.pathname === '/api/features/numbers') {
    return json(res, 200, {
      sendBufferSec: featureNumber('sendBufferSec', 3),
      sendBufferMaxSec: featureNumber('sendBufferMaxSec', 5),
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/features/number') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      setFeatureNumber(String(payload?.key || ''), payload?.value);
      return json(res, 200, {
        ok: true,
        sendBufferSec: featureNumber('sendBufferSec', 3),
        sendBufferMaxSec: featureNumber('sendBufferMaxSec', 5),
      });
    } catch (e) {
      return json(res, e?.status || 500, { error: String(e?.message ?? e) });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/features/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      /**
       * 【2026-11-10 主人要求：功能仅当前会话，不是全局】
       *
       * 原来这里只有 selfwake 一条走会话，其余 30 个都写全局表 ——
       * 结果主人在 A 会话把「跑命令」关了，B 会话也跟着没了。
       *
       * 现在一律 setFeatureScoped()：
       *   - 普通功能 → 写会话表（feature-by-session.json），**缺 sessionId 就 400**，
       *     绝不偷偷写全局；
       *   - GLOBAL_ONLY_FEATURES（videoBg / screenSense）→ 仍写全局，
       *     那两条是「这台机器在不在做」，本来就没有会话这回事。
       *
       * 返回体保留老的 features/total/enabledCount/enabledTools（老前端在读），
       * 但数值是按**这个会话**算的；另外补 ok / id / on / scope 方便新前端直接用。
       */
      const fid = String(payload?.id || '');
      const sid = String(payload?.sessionId || url.searchParams.get('sessionId') || '') || '';
      /* selfwake 的老行为：没带 sessionId 就落到「最后一次用过的会话」。
       * 它本来就靠会话活着，退到那个会话比直接 400 有用得多（且不会写全局）。 */
      const target = (fid === 'selfwake' && !sid) ? String(getLastSessionId() || '') : sid;
      /* 机器级那 5 条（GLOBAL_ONLY_FEATURES）本来就没有会话可言，不要求 sessionId；
       * 别在这里重新手写一份 id 名单 —— 名单只有 features.mjs 一处，抄第二份迟早对不上。 */
      if (!target && !GLOBAL_ONLY_FEATURES.has(fid)) {
        return json(res, 400, { error: '缺少 sessionId：功能开关现在按会话生效，必须告诉我是哪个会话' });
      }
      const r = setFeatureScoped(fid, payload?.enabled, target);
      /* 机器级那条不报 sessionId（它就是没有会话）—— 报个 SESS_A 出去，
       * 前端很容易当成「这是 A 的私有状态」。 */
      const echoSid = r.scope === 'global' ? null : (r.sessionId || target || null);
      /* features 清单永远按这个会话给（机器级那 5 条本来就走全局，不受影响）；
       * 只把 sessionId 回显置空，免得前端把那 5 条当成「A 的私有状态」。 */
      return json(res, 200, { ...getFeatures(target), ok: true, id: fid, on: r.on, scope: r.scope, sessionId: echoSid });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /* ===== 功能：导出 / 导入 / 删除（2026-11-10 主人要的） =====
   *
   * 定义存哪、为什么更新不丢：见 src/features.mjs 顶部「自定义功能」那段。
   * 这里只做 HTTP 这层：收 id 列表、落盘、把结果原样回给前端。
   *
   * 内置工具名清单从 allTools 现取（它已经含 ui_*）——
   * 用它判断「导入的功能引用了不存在的工具」，只提醒、不拦。
   */
  const knownToolNameSet = () => {
    const out = new Set();
    for (const t of (Array.isArray(allTools) ? allTools : [])) {
      const n = String(t?.name || '');
      if (n) out.add(n);
    }
    return out;
  };

  // GET /api/features/export?ids=a,b,c —— 不落盘，直接把清单回给前端（可以当场预览）
  if (req.method === 'GET' && url.pathname === '/api/features/export') {
    const raw = String(url.searchParams.get('ids') || '');
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
    return json(res, 200, exportFeatures(ids));
  }

  // POST /api/features/export-to { ids?, dir? } —— 真的写到磁盘上
  if (req.method === 'POST' && url.pathname === '/api/features/export-to') {
    let payload = {};
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    try {
      const ids = Array.isArray(payload?.ids)
        ? payload.ids.map((x) => String(x))
        : (typeof payload?.ids === 'string' ? payload.ids.split(',').map((s) => s.trim()).filter(Boolean) : []);
      return json(res, 200, exportFeaturesTo({ ids, dir: payload?.dir }));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // POST /api/features/import { files?, bundle?, features? }
  if (req.method === 'POST' && url.pathname === '/api/features/import') {
    let payload = {};
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    try {
      return json(res, 200, importFeatures(payload, { knownTools: knownToolNameSet() }));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // POST /api/features/remove { id } —— 只许删自定义
  if (req.method === 'POST' && url.pathname === '/api/features/remove') {
    let payload = {};
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    try {
      return json(res, 200, removeCustomFeature(payload?.id ?? url.searchParams.get('id')));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /**
   * 小鲸「在场」的开关。
   *
   * 按下顶栏那个「小鲸」按钮 = 让她上岗：主人说的话她看得见，她也能自己开口。
   * 状态存盘子，换设备也一致（跟专业模式一个待遇）。
   */
  /**
   * 顶栏那个「小鱼」按钮（在小鲸按钮左边）。
   *
   * 默认开着、一直亮。点一下禁用，禁用期间这个会话后面的话她一个字都不发：
   * 主人说的话不进她这一轮，小鲸的插话也推不到她跟前，
   * 这些内容也不会进她的会话记忆（记忆跟着一起断）。
   * 状态存盘子，换设备也一致（跟小鲸在场 / 专业模式一个待遇）。
   */
  // 【别在这儿 await import】小鱼在场开关跟小鲸那个是同一个毛病：
  // 在分支里 await import，出了分支 fishOn 就是未定义，而每轮收尾 / 组提示时都在用，
  // 结果每轮都崩、还只崩在最里头。改成顶层 import（见文件头），这里直接用。
  if (req.method === 'GET' && url.pathname === '/api/fish') {
    // 【按会话】不传就退回「最后一次用过的那个会话」，跟老朋友行为一致
    const sid = String(url.searchParams.get('sessionId') || '') || getLastSessionId() || '';
    return json(res, 200, { on: fishOn(sid), sessionId: sid });
  }

  if (req.method === 'POST' && url.pathname === '/api/fish') {
    let payload = {};
    try { payload = await body(req); } catch {}
    try {
      const sid = String(payload?.sessionId || url.searchParams.get('sessionId') || '') || getLastSessionId() || '';
      const next = typeof payload?.on === 'boolean' ? payload.on : !fishOn(sid);
      return json(res, 200, { on: setFishOn(sid, next), sessionId: sid });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/whale') {
    const sid = String(url.searchParams.get('sessionId') || '') || getLastSessionId() || '';
    return json(res, 200, { on: whaleOn(sid), sessionId: sid });
  }

  if (req.method === 'POST' && url.pathname === '/api/whale') {
    let payload = {};
    try { payload = await body(req); } catch {}
    try {
      const sid = String(payload?.sessionId || url.searchParams.get('sessionId') || '') || getLastSessionId() || '';
      const next = typeof payload?.on === 'boolean' ? payload.on : !whaleOn(sid);
      return json(res, 200, { on: setWhaleOn(sid, next), sessionId: sid });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /* 【2026-12-28 加·持续模式】（从 Codex persistent mode 移植）
   * GET  看这个会话开没开 + 当前链条状态
   * POST 开/关：{ sessionId, on? } 不传 on 就是取反
   * 状态存盘子（.state/persistent.json），跟小鲸在场 / 小鱼按钮一个待遇。 */
  if (req.method === 'GET' && url.pathname === '/api/persist') {
    const sid = String(url.searchParams.get('sessionId') || '') || getLastSessionId() || '';
    return json(res, 200, { on: persistOn(sid), sessionId: sid, chain: persistChainInfo(sid) });
  }

  if (req.method === 'POST' && url.pathname === '/api/persist') {
    let payload = {};
    try { payload = await body(req); } catch {}
    try {
      const sid = String(payload?.sessionId || url.searchParams.get('sessionId') || '') || getLastSessionId() || '';
      const next = typeof payload?.on === 'boolean' ? payload.on : !persistOn(sid);
      const on = setPersistOn(sid, next);
      return json(res, 200, { on, sessionId: sid, chain: persistChainInfo(sid) });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /**
   * 开场白：从「功能页那两段全局隐藏对话」搬到「每张智能体卡自己的一句话」。
   *
   * 主人 2026-10-29 原话：「把原来删掉的【一句话】回滚回去，但改名为【开场白】，
   * 小鲸的默认留空，小鱼的默认填功能页【开场白】里面小鱼说的话，【开场白】内输入什么内容，
   * 那么创建会话时智能体会默认自动发送该内容，然后删除功能页原来的【开场白】功能」
   *
   * 所以老的三条 /api/opening 接口一起撤了，改由智能体面板存。
   */
  /**
   * 开场白开关（2026-10-31 主人要的）
   *
   * 原来想暂时不开场，只能把那段话删了 —— 回头还得重新打一遍。
   * 现在单独记一个开关：稿子留着，关掉就是这次不开口。
   * GET  ?id=xxx  → { enabled: true|false }
   * POST { id, enabled } → 存下来
   */
  if (url.pathname === '/api/agents/opening-switch') {
    if (req.method === 'GET') {
      const id = url.searchParams.get('id') || '';
      return json(res, 200, { ok: true, id, enabled: cardOpeningEnabled(id) });
    }
    if (req.method === 'POST') {
      let payload;
      try {
        payload = await body(req);
      } catch {
        return json(res, 400, { error: 'invalid JSON body' });
      }
      try {
        const r = setCardOpeningEnabled(payload?.id, payload?.enabled !== false);
        return json(res, 200, { ok: true, ...r });
      } catch (err) {
        return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
      }
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/opening') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const r = setCardOpening(payload?.id, payload?.opening);
      return json(res, 200, { ok: true, ...r });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 小鲸的身份卡：她的人设 + 她用的模型 ----------------------------------
  //
  // 主人原话：「能在功能页的子智能体那栏增加修改人设与模型的功能吗？」
  // 她的人设和模型存在 .state/whale-profile.json，跟会话完全无关 ——
  // 换多少会话都是同一个小鲸、同一套人设、同一个模型。
  if (req.method === 'GET' && url.pathname === '/api/whale/profile') {
    try {
      const p = getWhaleProfile();
      // 人设栏该显示什么：主人写过就显示那套，没写过就显示内置默认人设（2026-10-26 主人要求）
      const ed = whalePersonaForEditor();
      return json(res, 200, {
        ok: true,
        persona: ed.persona,
        personaCustom: ed.custom,
        defaultPersona: ed.defaultText,
        factoryPersona: ed.defaultText,
        personalDefaultPersona: p.defaultPersona,
        defaultPersonaPath: defaultWhalePersonaPath(),
        defaultPersonaChars: ed.defaultText.length,
        modelId: p.modelId,
        /**
         * 人设栏的表现：内置那套已经删了（2026-10-26 主人要求「以后认准这个人设栏」），
         * 所以这里不能再骗人说「没改过时她是沉、话少、不客气」—— 那是旧版内置人设。
         * 空着就是空着：主人写之前她只有骨架，不编性格。
         */
        builtinHint:
          '这一栏平时装的就是她的默认人设（原来写死的那一整套）。你改了保存，就用你写的；' +
          '点「恢复默认」会把默认人设填回来。改的只是性格那部分，底线、安全词说明、本子、状态都不动。',
        maxChars: MAX_PERSONA_CHARS,
      });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/whale/profile/save') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const p = saveWhaleProfile(payload || {});
      return json(res, 200, { ok: true, persona: p.persona, personaCustom: p.personaCustom, modelId: p.modelId, personalDefaultPersona: p.defaultPersona });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/whale/profile/reset') {
    try {
      const p = saveWhaleProfile({ persona: '', modelId: '' });
      const ed = whalePersonaForEditor();
      return json(res, 200, { ok: true, persona: p.persona, personaCustom: p.personaCustom, modelId: p.modelId, personalDefaultPersona: p.defaultPersona, factoryPersona: ed.defaultText });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  // ---- 智能体卡 ----------------------------------------------------------
  // 2026-10-29 主人：「可以新建智能体，多开智能体，玩家可以自由完美切换身份」。
  // 这一层只做「卡」：内置两张（小鱼/小鲸）读写都代理回老存储，自定义的存 agents.json。
  // 谁在哪个会话里用哪张卡，是下一步的事（现在还没有绑定的概念）。
  if (req.method === 'GET' && url.pathname === '/api/agents') {
    try {
      const agents = listAgents();
      const ms = listModels();
      // 每张卡带上她的开场白（存在 .state/agent-openings.json，默认小鱼那段、别的空着）
      const withOpening = agents.map((a) => ({ ...a, opening: (() => {
        try {
          return cardOpening(a.id);
        } catch {
          return '';
        }
      })() }));
      // 面板上要显示「这个会话现在挂的是哪张卡」，所以顺手带上当前会话的绑定
      const qsid = String(url.searchParams.get('sessionId') || '');
      return json(res, 200, {
        ok: true,
        agents: withOpening,
        // 换模型那个下拉框要用：只给 id 和一行名字，密钥不出去
        models: (ms.models || []).map((m) => ({ id: m.id, name: m.name || m.model || m.id, model: m.model || '' })),
        activeModelId: ms.activeId || '',
        boundAgentId: qsid ? (sessionAgentId(qsid) || AGENT_XIAOYU) : '',
        max: MAX_AGENTS,
        maxPersonaChars: MAX_AGENT_PERSONA_CHARS,
      });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  // 让某个会话用哪张卡说话（'' 或 xiaoyu = 恢复成小鱼）
  if (req.method === 'POST' && url.pathname === '/api/agents/bind') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const r = setSessionAgent(String(payload?.sessionId || ''), String(payload?.agentId || ''));
      if (!r) return json(res, 500, { error: '存不上，磁盘那边出问题了' });
      return json(res, 200, { ok: true, ...r, boundAgentId: r.agentId || AGENT_XIAOYU });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 【管理员权限 · 2026-11-01】
   *
   * 主人按的那个开关。按会话存（跟小鲸在场、专业模式一个规矩），
   * 状态在 .state/admin-mode.json，每次开关都记一行 .state/admin.log。
   *
   * 为什么单独两条接口而不是塞进 /api/settings：
   * 这是**升高权限**，不是普通偏好 —— 要能被单独审计、单独关掉，
   * 而且读它的时候还要顺手告诉界面「现在到底是不是开着」，
   * 界面不能自作聪明用本地变量记着（主人可能从另一台设备关掉）。
   */
  if (req.method === 'GET' && url.pathname === '/api/admin-mode') {
    const sid = String(url.searchParams.get('sessionId') || '');
    try {
      return json(res, 200, { ok: true, sessionId: sid, on: adminOn(sid) });
    } catch (e) {
      return json(res, 200, { ok: true, sessionId: sid, on: false });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/admin-mode') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const sid = String(payload?.sessionId || '').trim();
    if (!sid) return json(res, 400, { error: '得先有会话' });
    try {
      const r = setAdminOn(sid, payload?.on === true);
      if (!r.ok) return json(res, 500, { error: '存不上，磁盘那边出问题了' });
      return json(res, 200, { ok: true, ...r });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 【办事模式】—— 顶栏那颗珊瑚橙按钮的读写口。
   *
   * 2026-11-01 主人：「删除专业模式，回滚办事模式，然后让【专业模式】按钮变成
   * 【办事模式】按钮」。所以这条接口变回**真正的开关**（中间有一段时间它被并进
   * /api/pure，只剩读花名册的用途），而 /api/pure 整条删掉了。
   *
   * GET  ?sessionId=xxx      读这个会话的状态（available/on/workers 一次回全，界面只问一次）
   * POST { sessionId, on }   翻这一格；关掉顺手把这个会话的 worker 名册清空
   *                          （主人要的是「用完就没」）
   *
   * 【功能页里关掉时】available:false，界面据此把整颗按钮拿掉 —— 不是灰着让你点。
   */

  if (req.method === 'GET' && url.pathname === '/api/task-mode') {
    const sid = String(url.searchParams.get('sessionId') || '');
    try {
      return json(res, 200, { ok: true, ...taskInfo(sid) });
    } catch (e) {
      // 读盘失败 = 关（fail-closed，跟 task-mode.mjs 文件头一个口径）
      return json(res, 200, {
        ok: true,
        sessionId: sid,
        available: false,
        on: false,
        workers: [],
        note: String(e?.message ?? e),
      });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/task-mode') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const sid = String(payload?.sessionId || '').trim();
    if (!sid) return json(res, 400, { error: '得先有会话' });
    if (!taskFeatureOn()) {
      return json(res, 403, { ok: false, error: '这个功能在【功能】里是关的，先在【功能】里打开' });
    }
    try {
      const r = setTaskOn(sid, payload?.on === true);
      /* 【2026-11-01 主人：办事模式启用的那一瞬间，把主智能体挪到排序第一】
         主智能体 = 屋里排序第一个「已启用」的卡。主人可能把她排在第二、第一个位置空着；
         这时候就把她挪到第一位，让「谁排第一谁说了算」和「办事模式谁是主」永远同一张卡。 */
      if (r.ok && payload?.on === true) {
        try {
          const __on = (id) => { try { return isGroupMemberEnabled(id, sid); } catch { return true; } };
          const __list = groupAgentIds(sid).map((x) => String(x));
          const __main = __list.find((id) => __on(id));
          if (__main && __list[0] !== __main) {
            const __next = [__main, ...__list.filter((x) => x !== __main)];
            try { setSessionGroupOrder(sid, __next); } catch {}
          }
        } catch { /* 挪不动不影响开关本身 */ }
      }
      if (!r.ok) return json(res, 500, { error: '存不上，磁盘那边出问题了' });
      return json(res, 200, { ok: true, ...r, ...taskInfo(sid) });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 用某一张卡开一个新会话 —— 「多开」的入口。
   *
   * 顺序有讲究：先校验卡存在、先建会话、**再绑卡、最后才跑开场白**。
   * 开场白是照 `buildSystemPrompt(sessionId)` 写的，绑卡在前它才是「她」的口吻；
   * 校验在建立之前，是为了不留下「卡没了但会话建出来了」的孤儿。
   */
  if (req.method === 'POST' && url.pathname === '/api/agents/new-session') {
    const payload = await body(req).catch(() => ({}));
    const agentId = String(payload?.agentId || '').trim();
    if (!agentId) return json(res, 400, { error: '要指定用哪张卡说话' });
    // 2026-10-31：小鲸也能单独开一个会话。她是个独立的人，不是工具 ——
    // 原来这里直接 400「不能拿去开会话」，那是把她当工具时留下的规矩。
    const card = getAgent(agentId);
    if (!card) return json(res, 400, { error: '没有这张智能体卡' });
    try {
      const title = String(payload?.title || '').replace(/\s+/g, ' ').trim() || card.name;
      const session = makeSession({ title }, { opening: false });
      // 小鱼就是「没绑卡」，不用写绑定；别的卡才要记一笔
      if (agentId !== AGENT_XIAOYU) setSessionAgent(session.id, agentId);
      /**
       * 【用她开的会话，她得在屋里坐着】—— 2026-11-01 主人报
       *
       * 主人原话：「自动新建会话后，为什么左侧【屋里的人】没有小白曦？」
       *
       * 真因：新会话的「屋里的人」名单从没设置过，cleanGroup 只保底补上
       * 小鱼和小鲸两个人，绑定的那张卡不会自己进去。
       * 结果就是：她替这个会话说着话（开场白也是她的），
       * 可左栏名单里根本没她，主人想给她开关、调顺序都无从下手。
       *
       * 所以绑卡的同时把她排进名单。放最后一位：小鱼、小鲸依旧是默认的前两位，
       * 她是这一摊的「另一个人」，不抢默认位置。
       */
      try {
        /* 【2026-11-02 主人：新建会话选自建卡，屋里不该硬塞小鱼】
           以前是先读 groupAgentIds() 再 push 她进去。可新会话从没存过名单时，
           那个函数按老规矩吐 [xiaoyu,xiaojing] —— 于是小鱼被悄悄带进了名单。
           新会话本来就是个空壳，直接拿她当名单起点就行，不读默认值。 */
        /* 新会话的名单一定是空的，直接拿她当起点。
           小鲸那条老规矩（名单里总有她）由 setSessionGroup 自己按默认补。 */
        setSessionGroup(session.id, [String(agentId)]);
      } catch (e) {
        console.warn('[agents] 把她排进屋里没成：', String(e?.message ?? e));
      }
      startOpening(session.id).catch((err) => console.warn('[opening] 后台开场没跑成：', String(err?.message ?? err)));
      return json(res, 200, {
        ok: true,
        session: publicSession(session),
        agentId,
        boundAgentId: agentId,
        memory: memoryInfo(session.id),
      });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/agents/one') {
    const id = String(url.searchParams.get('id') || '');
    const agent = getAgent(id);
    if (!agent) return json(res, 404, { error: '没有这个智能体' });
    let opening = '';
    try {
      opening = cardOpening(agent.id);
    } catch {
      // 读不到就当没填，别让面板打不开
    }
    return json(res, 200, { ok: true, agent: { ...agent, opening } });
  }

  /**
   * 「这个会话现在是谁在说话」——只回一个名字，给顶栏那块牌用的。
   *
   * 为什么不复用 /api/agents：那一个要把所有卡和人设字数都算一遍，
   * 而这枚牌每切一次会话就要问一次，没必要为了一个名字把整份清单拉下来。
   */
  if (req.method === 'GET' && url.pathname === '/api/agents/current') {
    try {
      const qsid = String(url.searchParams.get('sessionId') || '');
      const id = qsid ? (sessionAgentId(qsid) || AGENT_XIAOYU) : AGENT_XIAOYU;
      const a = getAgent(id) || getAgent(AGENT_XIAOYU);
      return json(res, 200, {
        ok: true,
        sessionId: qsid,
        agentId: a ? String(a.id) : AGENT_XIAOYU,
        name: a ? String(a.name || '') : '',
        builtin: !!(a && a.builtin),
      });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * ─────────────── 【QQ小鱼】（2026-11-01 主人要的）───────────────
   *
   * 主人原话：「选择哪个会话或创建新的会话连接 QQ」「通常是通过 QQ 号识别主人」。
   *
   * 这一段的接口只管「配置 + 认人 + 开关」，真收消息在 src/qq-bridge.mjs，
   * 真跑一轮在 src/qq-server.mjs。三条分工写在 qq-server.mjs 的文件头。
   *
   * 安全上的三条硬规矩（别为了省事放宽）：
   *   1. AppSecret 只进不出 —— 任何接口都不把它吐回界面，只说「有没有、尾巴四位」。
   *   2. 谁是主人靠**主人自己在 QQ 里发一次口令**认领，不靠「谁先发谁算」。
   *   3. 没配置 / 文件读坏 → 一律当没接（fail-closed），绝不默认放人进来。
   */
  if (req.method === 'GET' && url.pathname === '/api/qq/status') {
    try {
      const { qqStatus, sdkAvailable } = await import('./qq-bridge.mjs');
      const { claimState } = await import('./qq.mjs');
      const claim = claimState();
      const st = qqStatus();
      return json(res, 200, {
        ok: true,
        ...st,
        // `running` 是 qqStatus() 里没有的一格（它给的是 phase）——
        // 界面要问「能不能点断开」时只看这一个布尔，所以在这儿补上。
        running: Boolean(st.phase === 'online' || st.phase === 'starting'),
        sdk: await sdkAvailable(),
        claim: claim ? { alive: !claim.expired, ttlMs: CLAIM_TTL_PUB } : null,
        // 「自己注册的号」那条道的状态：面板要能同时看到两条道
        onebot: await (async () => {
          try {
            const ob = await import('./qq-onebot.mjs');
            return ob.oneBotStatus();
          } catch (e) {
            return { phase: 'error', error: String(e?.message ?? e), conf: null };
          }
        })(),
      });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/bot') {
    const payload = await body(req).catch(() => ({}));
    try {
      const { setQqBot, qqBotPublic } = await import('./qq.mjs');
      const bot = setQqBot({
        appId: payload.appId,
        appSecret: payload.appSecret,
        enabled: payload.enabled,
        autoStart: payload.autoStart,
        sandbox: payload.sandbox,
        useGateway: payload.useGateway,
      });
      return json(res, 200, { ok: true, bot: qqBotPublic() });
    } catch (e) {
      return json(res, 400, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/bind') {
    const payload = await body(req).catch(() => ({}));
    try {
      const { setQqBind, qqBind } = await import('./qq.mjs');
      const bind = setQqBind({ sessionId: payload.sessionId, mode: payload.mode });
      return json(res, 200, { ok: true, bind: qqBind() });
    } catch (e) {
      return json(res, e?.status || 400, { error: String(e?.message ?? e) });
    }
  }

  /* 【2026-11-13 合并·mac 侧】系统通知开关：读写 notify.mjs 的两个开关。 */
  if (req.method === 'GET' && url.pathname === '/api/notify') {
    try {
      const { getNotifyPrefs, notifyAvailable } = await import('./notify.mjs');
      return json(res, 200, { ok: true, notify: getNotifyPrefs(), available: notifyAvailable() });
    } catch (err) {
      return json(res, 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/notify') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const { setNotifyPrefs, notifyAvailable } = await import('./notify.mjs');
      const notify = setNotifyPrefs(payload ?? {});
      return json(res, 200, { ok: true, notify, available: notifyAvailable() });
    } catch (err) {
      return json(res, 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  /* 【2026-12-26 加·输入框预测】照 Codex 的 composer prediction 做：
   *   回复完成后，前端来要一句「主人下一句可能说什么」，淡灰字画在输入框里，按 Tab 填入草稿（不发送）。
   *   读接口只读会话消息、不写历史、不记用量；失败一律返回空串（静默=没建议）。 */
  if (req.method === 'GET' && url.pathname === '/api/predict/prefs') {
    try {
      const { getPredictPrefs } = await import('./predict.mjs');
      const sid = String(url.searchParams.get('sessionId') || '');
      return json(res, 200, { ok: true, prefs: getPredictPrefs(sid) });
    } catch (err) {
      return json(res, 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/predict/prefs') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      /* 【2026-12-27·Tab键预测成插件后】这条老入口只保留形状兼容：开关真相是
       * features 的 tabPredict（前端已改走 /api/features/set）。老调用来了就
       * 把同一个值写进 features，保证两边永远是同一颗开关，不会出现「这里关了那边还开着」。 */
      const { getPredictPrefs } = await import('./predict.mjs');
      const { setFeatureScoped } = await import('./features.mjs');
      const sid = String(payload?.sessionId || '').trim();
      if (payload && payload.enabled !== undefined) {
        if (sid) setFeatureScoped('tabPredict', Boolean(payload.enabled), sid);
        else {
          const { setFeature } = await import('./features.mjs');
          setFeature('tabPredict', Boolean(payload.enabled));
        }
      }
      return json(res, 200, { ok: true, prefs: getPredictPrefs(sid) });
    } catch (err) {
      return json(res, err?.status || 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/predict') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const sid = String(payload?.sessionId || '').trim();
    if (!sid) return json(res, 400, { error: 'missing sessionId' });
    try {
      const { getPredictPrefs, predictNext } = await import('./predict.mjs');
      if (!getPredictPrefs(sid).enabled) return json(res, 200, { ok: true, text: '', disabled: true });
      const sess = sessions.get(sid) || (() => { try { return loadSession(sid); } catch { return null; } })();
      if (!sess) return json(res, 404, { error: 'session not found' });
      const r = await predictNext(sess, { sessionId: sid });
      return json(res, 200, { ok: true, text: (r && r.text) || '' });
    } catch (err) {
      /* 预测是锦上添花：任何失败都当「没有建议」，别给界面甩红条 */
      return json(res, 200, { ok: true, text: '', error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/start') {
    try {
      const { startQq } = await import('./qq-bridge.mjs');
      const st = await startQq({
        ensureSession: ensureQqSession,
        renameGroupSession,
        runChat: runQqTurn,
        setSpeakerOwner: markQqOwner,
        onLog: () => {},
      });
      return json(res, 200, { ok: st.phase !== 'error', ...st });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/stop') {
    try {
      const { stopQq } = await import('./qq-bridge.mjs');
      return json(res, 200, { ok: true, ...(await stopQq()) });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 「自己注册的号」（OneBot v11）。
   *
   * GET  看配置 + 连接状态
   * POST 存配置（enabled / mode / url / token / ownerQq）
   * POST /start 拨号或起反向监听
   * POST /stop  停
   *
   * 为什么不并进 /api/qq/bot：那组是官方机器人（AppID+AppSecret），这套是
   * 挂协议端（NapCat）的号，两条道同时在也是合理的（一个办事一个玩）。
   */
  if (req.method === 'GET' && url.pathname === '/api/qq/onebot') {
    try {
      const ob = await import('./qq-onebot.mjs');
      return json(res, 200, { ok: true, conf: ob.publicConf(), status: ob.oneBotStatus() });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/onebot') {
    const payload = await body(req).catch(() => ({}));
    try {
      const ob = await import('./qq-onebot.mjs');
      const conf = ob.setOneBotConf({
        enabled: payload.enabled,
        mode: payload.mode,
        url: payload.url,
        token: payload.token,
        ownerQq: payload.ownerQq,
        autoStart: payload.autoStart,
      });
      return json(res, 200, { ok: true, conf });
    } catch (e) {
      return json(res, e?.status || 400, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/onebot/start') {
    try {
      const { startQqOneBot } = await import('./qq-bridge.mjs');
      const st = await startQqOneBot({
        ensureSession: ensureQqSession,
        renameGroupSession,
        runChat: runQqTurn,
        setSpeakerOwner: markQqOwner,
        onLog: () => {},
      });
      return json(res, 200, { ok: st.phase !== 'error', ...st });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/onebot/stop') {
    try {
      const { stopQq } = await import('./qq-bridge.mjs');
      return json(res, 200, { ok: true, ...(await stopQq()) });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 协议端（NapCat）的一键化。
   * 提不提权？**不提**。协议端和主人的 QQ 同级跑就行，
   * 弹 UAC 让主人点「是」是 NapCat 自带启动器的毛病，不是必须的。
   */
  if (url.pathname === '/api/qq/onebot/protocol' && req.method === 'GET') {
    try {
      const p = await import('../scripts/qq-protocol.mjs');
      const st = await p.status();
      return json(res, 200, { ok: true, ...st });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (url.pathname === '/api/qq/onebot/protocol/deploy' && req.method === 'POST') {
    try {
      const p = await import('../scripts/qq-protocol.mjs');
      const r = await p.deploy();
      return json(res, 200, { ok: true, ...r });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (url.pathname === '/api/qq/onebot/protocol/start' && req.method === 'POST') {
    try {
      const p = await import('../scripts/qq-protocol.mjs');
      const r = p.start();
      return json(res, 200, { ok: true, ...r });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (url.pathname === '/api/qq/onebot/protocol/kill' && req.method === 'POST') {
    try {
      const p = await import('../scripts/qq-protocol.mjs');
      return json(res, 200, { ok: true, ...p.kill() });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 登录二维码：面板上直接看、直接扫。
   *
   * 图从协议端自己的 cache/qrcode.png 读（WebUI 那套接口要 HMAC 凭证，外部签不出来），
   * 状态靠 3001 通不通 + 图新不新来判。?inline=0 就只回时间戳不塞 base64，
   * 免得面板每两秒轮询一次、每次都拖一张几十 KB 的图。
   */
  if (url.pathname === '/api/qq/onebot/qrcode' && req.method === 'GET') {
    try {
      const q = await import('./qq-qrcode.mjs');
      const ob = await import('./qq-onebot.mjs');
      const inline = new URL(req.url || '/', 'http://x').searchParams.get('inline') !== '0';
      let protocol = { installed: false, running: false };
      try {
        protocol = await ob.protocolState();
      } catch {}
      const st = ob.oneBotStatus();
      const online = st?.phase === 'online';
      const qr = await q.loginQrcode();
      const out = {
        ok: true,
        online,
        phase: st?.phase || '',
        protocol,
        hint: q.qrcodeHint({ protocol, qr, online }),
        staleMs: q.QR_STALE_MS,
        qr: {
          ok: qr.ok,
          reason: qr.reason || '',
          mtime: qr.mtime || 0,
          ageMs: qr.ageMs ?? null,
          width: qr.width || 0,
          height: qr.height || 0,
          size: qr.size || 0,
        },
      };
      if (inline && qr.ok) out.qr.base64 = qr.base64;
      return json(res, 200, out);
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (url.pathname === '/api/qq/onebot/protocol/qr-refresh' && req.method === 'POST') {
    try {
      const p = await import('../scripts/qq-protocol.mjs');
      p.kill();
      await new Promise((r) => setTimeout(r, 800));
      const started = p.start();
      return json(res, 200, { ok: true, ...started });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/qq/peers') {
    try {
      const { qqPeerList } = await import('./qq-bridge.mjs');
      return json(res, 200, { ok: true, peers: qqPeerList() });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /** 白名单：主人 QQ 号 / 谁能私聊 / 哪个群能说话（2026-11-03 主人要的）。 */
  if (req.method === 'GET' && url.pathname === '/api/qq/gate') {
    try {
      const { qqGate } = await import('./qq.mjs');
      return json(res, 200, { ok: true, gate: qqGate() });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/qq/gate') {
    const payload = await body(req).catch(() => ({}));
    try {
      const { setQqGate } = await import('./qq.mjs');
      const gate = setQqGate({
        ownerQq: payload.ownerQq,
        allowQq: payload.allowQq,
        allowGroup: payload.allowGroup,
        strict: payload.strict,
      });
      return json(res, 200, { ok: true, gate });
    } catch (e) {
      return json(res, e?.status || 400, { error: String(e?.message ?? e) });
    }
  }

  /** 认人表的两件事：删一个人 / 指定谁是主人。 */
  if (req.method === 'POST' && url.pathname === '/api/qq/peer') {
    const payload = await body(req).catch(() => ({}));
    try {
      const { forgetQqPeer, noteQqPeer, qqPeer } = await import('./qq.mjs');
      const openid = String(payload.openid || '').trim();
      if (!openid) return json(res, 400, { error: '得说清是哪个人（openid）' });
      if (payload.remove === true) {
        forgetQqPeer(openid);
        return json(res, 200, { ok: true, removed: true });
      }
      if (payload.role !== undefined) {
        // 2026-11-03：认主改由「面板上主人手填的 QQ 号」决定，这里不再能指定主人。
        // 留着 role 只为了兼容老调用（把人标成客人）。
        if (payload.role === 'owner') {
          return json(res, 400, { error: '现在认主只看「你自己的 QQ 号」那一格：把号填对就行，不用在这里指定' });
        }
        noteQqPeer(openid, { role: 'guest', counted: false });
      }
      if (payload.name !== undefined) noteQqPeer(openid, { name: payload.name, counted: false });
      return json(res, 200, { ok: true, peer: qqPeer(openid) });
    } catch (e) {
      return json(res, 400, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 群聊名单：这个会话里除了小鱼，还有谁在场说话。
   *
   * GET  读名单（顶栏/面板要显示「现在：小鱼 + 阿蓝」）
   * POST 改名单（传 agentIds 数组，空数组就是「只剩小鱼」）
   *
   * 为什么跟 /bind 分开：绑定回答「谁在替这个会话说话」，是**一个人**；
   * 名单回答「屋里还坐着谁」，是**好几个人**。混成一个接口，日后一定打架。
   */
  if (req.method === 'GET' && url.pathname === '/api/agents/group') {
    try {
      const qsid = String(url.searchParams.get('sessionId') || '').trim();
      const ids = groupAgentIds(qsid);
      // members 是给左边那竖列「屋里的人」按钮用的（带 id / kind / 安静 / 开没开 / 颜色）
      const onMap = groupEnabledMap(qsid);
      /**
       * 【2026-11-02 主人：「把界面顶部的【小鱼】与【小鲸】按钮删了，现在统一由左侧的按钮决定启用」】
       *
       * 以前小鱼、小鲸的在场是顶栏两颗按钮说了算（fish-presence / whale-presence），
       * 左边「屋里的人」那两颗牌对她们是常亮的、点不灭。现在顶栏那两颗删了，
       * 开关只剩一处 —— 就是左边这颗牌。
       *
       * 这里做的是**把两套状态并成一套**：牌子读的是 groupEnabledBySession，
       * 而小鱼/小鲸真正被拦在门外看的是 fish-presence / whale-presence。
       * 不并的话，牌子上显示「开着」她却不说话（或者反过来），主人又要以为程序坏了。
       */
      const switchOf = (id) => {
        if (id === AGENT_XIAOYU) { try { return fishOn(qsid); } catch { return true; } }
        if (id === AGENT_XIAOJING) { try { return whaleOn(qsid); } catch { return true; } }
        return null;
      };
      const members = ids.map((id) => {
        const a = getAgent(id);
        if (!a) return null;
        const sw = switchOf(id);
        return {
          id,
          name: String(a.name || ''),
          kind: String(a.kind || ''),
          /* 2026-11-10 艾特删除：quiet 不再有任何行为含义（pickSpeakers 不读它了），
             这里恒报 false —— 免得新前端照旧画一个「叫她才应」的小点，
             让主人以为那个人要喊才说话。字段留着不删，老客户端读它也不会崩。 */
          quiet: false,
          // 「屋里的人」那颗牌子开没开：关掉的人这一轮一句话都不说（点名也不应）
          // 小鱼/小鲸只认她们自己那套状态（上面 switchOf），别的卡认牌子表
          enabled: (sw === null) ? (onMap[id] !== false) : sw,
          color: (() => { try { return agentColor(id); } catch { return ''; } })(),
        };
      }).filter(Boolean);
      return json(res, 200, {
        ok: true,
        sessionId: qsid,
        agentIds: ids,
        max: MAX_GROUP,
        members,
        names: members.map((m) => m.name),
        /* 2026-11-10 艾特删除：恒空。老前端读这个数组画「叫才应」的小点，
             报非空就会画出不存在的状态。 */
        quietIds: [],
        // 谁被关掉了
        offIds: members.filter((m) => m.enabled === false).map((m) => m.id),
      });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 【屋里的人：换个顺序 / 开或关一张牌】
   *
   * 主人原话（2026-11-01）：「名字可长按上下拖动，比如我把【小鲸】拖动到小鱼上面，
   * 那么此时小鲸的方块变成原来第一个的小鱼的方框的那种实线，小鱼的方框变成小鲸的
   * 那种虚线，说话顺序按从上到下顺序来，且仅对于小鱼与小鲸来说，屏幕上方的【小鱼】
   * 与【小鲸】按钮只有启用时她们才说话，禁用时不说话。」
   */
  if (req.method === 'POST' && url.pathname === '/api/agents/group/order') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: '请求体不是 JSON' }); }
    try {
      const sid = String(payload?.sessionId || '').trim();
            /* 【2026-11-01 主人：办事模式开着的时候，别把「未启用」的卡拖到第一位】
         主智能体 = 排序第一个已启用的。要是允许把一张关着的卡拖到第一，
         「排序第一」和「在干活的那张」就会分家，牌子、开场白、干活身份全乱。
         所以这里挡住：想放第一的那张要是没启用，就弹回原位（返回 refused）。 */
      let __orderIds = Array.isArray(payload?.agentIds) ? payload.agentIds.map((x) => String(x)) : [];
      try {
        /* 【2026-11-13 主人钦点·任务进行中的防护闸】轮次在跑时，主智能体的
         * 「第一启用位」不许动——不管是别的卡拖到她前面、还是她被往下拖换位，
         * 本质都是「正在跑的轮易主」。统一判据：新顺序里「第一张启用的卡」
         * 必须还是当前主智能体，不是就弹回。其它卡之间换位无害（接话名单
         * 在开工那一刻已经抓了快照），放行。 */
        if (runningTurns.has(sid) && __orderIds.length) {
          const _main = String(mainAgentId(sid, (x) => mateSwitchOn(x, sid)) || '');
          let _firstOn = '';
          for (const _x of __orderIds) {
            try { if (isGroupMemberEnabled(_x, sid)) { _firstOn = _x; break; } } catch {}
          }
          if (_main && _firstOn && _firstOn !== _main) {
            const __now = groupAgentIds(sid).map((x) => String(x));
            return json(res, 200, { ok: true, refused: true, agentIds: __now, why: '这轮还没跑完，主智能体（' + _main + '）不能换位——等跑完再拖。' });
          }
        }
        if (taskOn(sid) && __orderIds.length) {
          const __head = __orderIds[0];
          let __headOn = true;
          try { __headOn = isGroupMemberEnabled(__head, sid); } catch { __headOn = true; }
          if (!__headOn) {
            const __now = groupAgentIds(sid).map((x) => String(x));
            return json(res, 200, { ok: true, refused: true, agentIds: __now, why: '没启用的卡不能排在第一位' });
          }
        }
      } catch { /* 查不动就放行，别把排序整个卡死 */ }
      const r = setSessionGroupOrder(sid, payload?.agentIds);
      if (!r) return json(res, 500, { error: '没存下来' });
      return json(res, 200, { ok: true, ...r });
    } catch (e) {
      return json(res, Number(e?.status) || 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/group/toggle') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: '请求体不是 JSON' }); }
    try {
      const sid = String(payload?.sessionId || '').trim();
      const id = String(payload?.id || '').trim();
      const on = payload?.enabled !== false;
      /* 【2026-11-14】启用某个智能体时，如果当前身份就是 TA → 拒绝（反向互斥） */
      if (on) {
        const _hit = agentBlockedByIdentity(id, sid);
        if (_hit) {
          return json(res, 200, {
            ok: false, refused: true,
            why: '你现在是「' + _hit + '」身份——不能把 TA 启用到屋里，等换个身份再启用。',
          });
        }
      }
      /* 【2026-11-13 主人钦点·任务进行中的防护闸】
       * 轮次正在跑的时候，动「屋里的人」的开关会把正在干活的那轮搞乱：
       *   ① 关掉主智能体 → 这轮收尾没归属，署名/接话全乱；
       *   ② 启用一张排序在主智能体上方的卡 → 主智能体（= 排序第一启用者）当场
       *      换人，正在跑的轮直接易主。
       * 两种都拒绝，前端 toast 说人话。跑完了随便动，一点不拦。 */
      try {
        if (runningTurns.has(sid)) {
          const _main = String(mainAgentId(sid, (x) => mateSwitchOn(x, sid)) || '');
          if (!on && id === _main) {
            return json(res, 200, { ok: false, refused: true, why: '她这轮活还没干完，先别关她；等跑完再关。' });
          }
          if (on) {
            const _order = groupAgentIds(sid).map((x) => String(x));
            const _mainIdx = _order.indexOf(_main);
            const _idIdx = _order.indexOf(id);
            if (_mainIdx >= 0 && _idIdx >= 0 && _idIdx < _mainIdx) {
              return json(res, 200, { ok: false, refused: true, why: '她排在这轮主智能体前面，启用她会把正在跑的轮换成她来当家——等跑完再启用。' });
            }
          }
        }
      } catch { /* 闸查不动就放行，别把开关整个卡死 */ }
      /**
       * 【2026-11-02：小鱼、小鲸也走这颗牌】
       *
       * 顶栏那两颗按钮删了之后，左边这颗牌就是唯一开关。
       * 她们俩以前被特意做成「牌子点不灭」，现在反过来 —— 点牌就真的关掉/打开，
       * 而且必须同时改她们自己的那套状态（fish-presence / whale-presence），
       * 因为拦住她们的代码读的是那一套，不是牌子表。
       */
      let sw = null;
      if (id === AGENT_XIAOYU) sw = setFishOn(sid, on);
      else if (id === AGENT_XIAOJING) sw = setWhaleOn(sid, on);
      // 牌子表也照写一份：这样「屋子里有谁」这类读牌子的地方不会跟她俩的状态打架
      const r = setGroupMemberEnabled(id, sid, on);
      if (!r) return json(res, 500, { error: '没存下来' });
      return json(res, 200, { ok: true, ...r, enabled: (sw === null ? r.enabled : sw) });
    } catch (e) {
      return json(res, Number(e?.status) || 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 【已停用 · 2026-11-10】安静开关：某张卡改成「只在叫名字时才说话」。
   *
   * 主人当天删掉艾特功能，界面上那个勾选框已撤、`pickSpeakers` 也不读 quiet
   * —— 这个接口现在**设了没有任何效果**。
   *
   * 接口本身留着（不删路由）：老客户端 / 老脚本还在打它，直接 404 会让它们
   * 弹一堆「没存上」的错。改成「照收，但明说已经不起作用」，比假装成功诚实。
   */
  if (req.method === 'POST' && url.pathname === '/api/agents/quiet') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    /* 仍把值写下去（老会话文件里本来就有这个字段，写空也无害），
       但响应里带上说明 —— 前端若还在用，会看见 retired 而不是假装成功。 */
    try {
      setAgentQuiet(String(payload?.id || ''), payload?.quiet !== false);
    } catch (e) {
      /* 找不到那张卡之类：本来就没用了，不因为写不进去而报错 */
      void e;
    }
    return json(res, 200, {
      ok: true,
      id: String(payload?.id || ''),
      quiet: payload?.quiet !== false,
      retired: true,
      note: '艾特功能已删除，「叫她才应」不再生效；现在只说左侧开关决定说不说。',
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/group') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      /* 【2026-11-14】当前身份就是其中某个智能体 → 不许把 TA 加进屋里 */
      {
        const _sidAdd = String(payload?.sessionId || '');
        const _ids = Array.isArray(payload?.agentIds) ? payload.agentIds.map((x) => String(x)) : [];
        for (const _aid of _ids) {
          const _hit = agentBlockedByIdentity(_aid, _sidAdd);
          if (_hit) {
            return json(res, 409, {
              error: '你现在是「' + _hit + '」身份——不能把 TA 加进屋里，等换个身份再加。',
            });
          }
        }
      }
      const r = setSessionGroup(String(payload?.sessionId || ''), payload?.agentIds);
      if (!r) return json(res, 500, { error: '存不上，磁盘那边出问题了' });
      return json(res, 200, { ok: true, ...r });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  /* 颜色接口·2026-10-29 每张卡的颜色（屋里的人那一竖列要用） */
  if (req.method === 'GET' && url.pathname === '/api/agents/colors') {
    try {
      return json(res, 200, { ok: true, colors: agentColorMap() });
    } catch (e) {
      return json(res, 500, { error: String(e?.message ?? e) });
    }
  }

  /* 颜色接口·2026-10-29 改一张卡的颜色 */
  if (req.method === 'POST' && url.pathname === '/api/agents/color') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const r = setAgentColor(String(payload?.id || ''), payload?.color);
      if (!r.ok) return json(res, 400, { error: r.error });
      return json(res, 200, { ok: true, color: r.color, colors: agentColorMap() });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/add') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      /* ══════════════════════════════════════════════════════════════
         【2026-11-14 主人钦点·同名不新建卡，改成「给 TA 加一套人设」】
         「新建智能体」和「导入智能体」都可能撞上已有名字。原来导入会自动
         改名成「XX 2」，凭空多一个人；新建则直接多一张同名卡。主人要的是：
         同名 = 同一个人 → 往这个人的【多套人设】里再添一套，而不是再造一个人。
         ══════════════════════════════════════════════════════════════ */
      {
        const _nm = String(payload?.name || '').trim();
        const _same = _nm ? listAgents().find((a) => String(a.name || '').trim() === _nm) : null;
        if (_same) {
          let _pid = '';
          try {
            _pid = withPersonaScope(String(_same.id), () => {
              const created = createPersona({
                name: _nm,
                text: String(payload?.persona || ''),
                copyCurrent: false,
              });
              return String((created && created.created) || '');
            });
          } catch { /* 人设没建上也不影响返回 */ }
          try {
            const __op = String(payload?.opening ?? '').trim();
            if (__op && _pid) setPersonaOpening(String(_same.id), _pid, __op);
          } catch { /* 开场白写不进去不影响人设 */ }
          return json(res, 200, {
            ok: true, merged: true, agent: _same, personaId: _pid, agents: listAgents(),
            message: '「' + _nm + '」已经在了，给 TA 加了一套新人设',
          });
        }
      }
      const agent = addAgent({ name: payload?.name, desc: payload?.desc, persona: payload?.persona, modelId: payload?.modelId });
      if (!agent) return json(res, 500, { error: '存不上，磁盘那边出问题了' });
      /* 【2026-11-03 主人要的】新建时能一起填开场白。
       * addAgent 只管名字/描述/人设，开场白是 opening.mjs 那边按 agentId 存的，
       * 所以要单独写一次。写失败不该让整个「新建」失败 —— 名字和人设已经建好了，
       * 开场白留给主人以后在卡片里补。 */
      try {
        const __op = String(payload?.opening ?? '').trim();
        if (__op) setCardOpening(agent.id, __op);
      } catch { /* 开场白没写进去不影响智能体本身 */ }
      return json(res, 200, { ok: true, agent, agents: listAgents() });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/rename') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const agent = renameAgent(String(payload?.id || ''), { name: payload?.name, desc: payload?.desc });
      if (!agent) return json(res, 404, { error: '没有这个智能体' });
      return json(res, 200, { ok: true, agent, agents: listAgents() });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  /**
   * 角色卡：导入 / 导出（2026-11-01 主人要的「以角色卡形式」）。
   *
   * 两个都只经过 agents.mjs，一个字都不碰会话。导出走 POST 是因为界面要顺手拿到
   * 文件名（卡名里有中文和空格，不能塞进 URL），拿到再自己触发下载。
   */
  if (req.method === 'POST' && url.pathname === '/api/agents/card/export') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const id = String(payload?.id || '');
    const card = id ? exportCard(id) : null;
    if (!card) return json(res, 404, { error: '没有这个智能体' });
    return json(res, 200, { ok: true, fileName: cardFileName(card.name), card });
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/card/import') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: '这个文件读不成 JSON（可能不是角色卡）' });
    }
    // 接口收 {card: <对象或文本>}，也认直接给整个 body 就是一张卡
    const rawCard = (payload && payload.card !== undefined) ? payload.card : payload;
    try {
      /* 【2026-11-14】导入撞名：不自动改名造新人，改成给它添一套人设 */
      {
        let _card = rawCard;
        if (typeof _card === 'string') { try { _card = JSON.parse(_card); } catch { _card = null; } }
        const _nm = String((_card && (_card.name || _card.title)) || '').trim();
        const _same = _nm ? listAgents().find((a) => String(a.name || '').trim() === _nm) : null;
        if (_same) {
          let _pid = '';
          try {
            _pid = withPersonaScope(String(_same.id), () => {
              const created = createPersona({
                name: _nm,
                text: String((_card && (_card.persona || _card.text)) || ''),
                copyCurrent: false,
              });
              return String((created && created.created) || '');
            });
          } catch { /* 人设没建上也不影响返回 */ }
          try {
            const __op = String((_card && _card.opening) || '').trim();
            if (__op && _pid) setPersonaOpening(String(_same.id), _pid, __op);
          } catch { /* 开场白写不进去不影响人设 */ }
          return json(res, 200, {
            ok: true, merged: true, agent: _same, personaId: _pid, renamed: false, agents: listAgents(),
            message: '「' + _nm + '」已经在了，导入的人设已加到 TA 名下',
          });
        }
      }
      const r = importCard(rawCard);
      if (!r.ok) return json(res, 400, { error: r.error });
      return json(res, 200, { ok: true, agent: r.agent, renamed: r.renamed, agents: listAgents() });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/remove') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const id = String(payload?.id || '');
    // 内置那两张删不得：小鱼是主对话的她，小鲸是工具链里跑的那个她，删了等于把程序拆掉一半
    if (id === AGENT_XIAOYU || id === AGENT_XIAOJING) {
      return json(res, 400, { error: '内置智能体不能删' });
    }
    if (!removeAgent(id)) return json(res, 404, { error: '删不掉：没这个智能体' });
    return json(res, 200, { ok: true, agents: listAgents() });
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/persona/save') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const agent = saveAgentPersona(String(payload?.id || ''), payload?.text);
      if (!agent) return json(res, 404, { error: '没有这个智能体' });
      return json(res, 200, { ok: true, agent });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/persona/reset') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const agent = resetAgentPersona(String(payload?.id || ''));
      if (!agent) return json(res, 404, { error: '没有这个智能体' });
      return json(res, 200, { ok: true, agent });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/agents/model') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const agent = setAgentModel(String(payload?.id || ''), payload?.modelId);
      if (!agent) return json(res, 404, { error: '没有这个智能体' });
      return json(res, 200, { ok: true, agent, agents: listAgents() });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  // ---- 小鱼的嗓子：状态 / 换声音 / 试听 ----
  if (req.method === 'GET' && url.pathname === '/api/tts') {
    return json(res, 200, getTTSState());
  }

  if (req.method === 'POST' && url.pathname === '/api/tts') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      writeTTS(payload ?? {});
      return json(res, 200, getTTSState());
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 试听：body 里给 text，voice 可选；返回合成好的文件名
  if (req.method === 'POST' && url.pathname === '/api/tts/try') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const text = String(payload?.text ?? '').trim() || '主人，我是小鱼，这个声音你听着还顺耳吗？';
    try {
      const file = await speak(text, payload?.voice);
      return json(res, 200, { ok: true, file: file.split(/[\\/]/).pop() });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 把合成好的语音流给 <audio> 播（只认 voice 目录里的文件名，不接受路径）
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/tts/play') {
    const want = String(url.searchParams.get('f') || '').replace(/[\\/]/g, '');
    if (!want || !/^[\w.\-]+\.mp3$/i.test(want)) return json(res, 400, { error: 'bad file name' });
    const { createReadStream, statSync } = await import('node:fs');
    const fpath = join(config.dataDir, 'voice', want);
    try {
      const st = statSync(fpath);
      res.writeHead(200, {
        'content-type': 'audio/mpeg',
        'content-length': st.size,
        'cache-control': 'no-store',
      });
      if (req.method === 'HEAD') return res.end();
      createReadStream(fpath).pipe(res);
    } catch {
      return json(res, 404, { error: '没这个语音' });
    }
    return;
  }

  // ---- 语音引擎：本机有没有 python + ffmpeg，没有就现装 ----
  // 这两样是「小鱼说话」的前提。安装包里不带（带齐要 +150MB），
  // 所以第一次要用的时候从这儿装到 <数据目录>/runtime 下。
  if (req.method === 'GET' && url.pathname === '/api/voice-runtime') {
    const info = runtimeInfo();
    return json(res, 200, info);
  }

  // 真去查一遍：不是看目录在不在，而是看能不能 import edge_tts / 跑得动 ffmpeg
  if (req.method === 'POST' && url.pathname === '/api/voice-runtime/check') {
    try {
      const [pys, ff] = await Promise.all([readyPythons(), readyFfmpeg()]);
      return json(res, 200, {
        ok: true,
        ready: pys.length > 0 && Boolean(ff),
        pythons: pys,
        ffmpeg: ff,
        runtime: runtimeInfo(),
      });
    } catch (err) {
      return json(res, 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/voice-runtime/install') {
    try {
      const out = await installRuntime();
      return json(res, 200, { ...out, runtime: runtimeInfo() });
    } catch (err) {
      return json(res, err?.status ?? 500, { ok: false, error: String(err?.message ?? err), runtime: runtimeInfo() });
    }
  }

  if (req.method === 'DELETE' && url.pathname === '/api/voice-runtime') {
    try {
      removeRuntime();
      return json(res, 200, { ok: true, runtime: runtimeInfo() });
    } catch (err) {
      return json(res, err?.status ?? 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  // 让界面能主动踢一脚「静默装」——用户点了试听却没有引擎的时候用
  if (req.method === 'POST' && url.pathname === '/api/voice-runtime/silent') {
    const started = ensureVoiceRuntimeInBackground('界面请求');
    return json(res, 200, { ok: true, started, runtime: runtimeInfo() });
  }

  // ---- 视频背景：状态 / 旋钮 / 片子本身 ----
  if (req.method === 'GET' && url.pathname === '/api/skin') {
    return json(res, 200, getSkinState());
  }

  // ---- 插件仓库 + 外观设置（2026-11-13 合并 mac 侧）：主题 / 壁纸 / 功能都以 js 插件方式加载 ----
  {
    /* 【两条固定路径必须排在 <id> 前面】
     * 下面那条 /^\/api\/plugins\/([^/]+)$/ 会把 import、open-dir 都当成「id 叫这个的插件」
     * —— 请求先来先得，「打开插件目录」就会收到一句「没这个插件」（mac 侧实测踩过）。
     * 所以 import / open-dir 先认，认完才轮到按 id 的开关。 */
    if (req.method === 'POST' && url.pathname === '/api/plugins/import') {
      try {
        const p = await body(req);
        const out = await importPlugins(p?.files);
        return json(res, out.ok ? 200 : 400, { ...out, plugins: pluginsView(), appearance: getAppearance() });
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) });
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/plugins/open-dir') {
      const ok = await openPluginsDir();
      return json(res, 200, { ok });
    }
    /* 粘贴代码建插件：body { id, name, type:'feature'|'theme', description?, code }。
     * 跟 import 一样，回最新的插件清单 + 外观，前端不用再问一次。 */
    if (req.method === 'POST' && url.pathname === '/api/plugins/create') {
      try {
        const p = await body(req);
        const out = createPluginFromCode(p);
        return json(res, out.ok ? 200 : 400, out);
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) });
      }
    }
    /* 【1.1.92】StudioTwin 项目页三条接口（必须排在下面 /<id> 之前，否则
     * 「studiotwin」会被当成插件 id 吞掉）：
     *   GET  /api/plugins/studiotwin/status → 桥/登记/Key 三态（只报在否，不回 Key）
     *   POST /api/plugins/studiotwin/ensure → 补桥 + 补 MCP 登记（只补缺、不覆盖）
     *   POST /api/plugins/studiotwin/key    body {key} → 写密钥文件 */
    if (req.method === 'GET' && url.pathname === '/api/plugins/' + STUDIOTWIN_ID + '/status') {
      return json(res, 200, { ok: true, ...studioTwinStatus() });
    }
    if (req.method === 'POST' && url.pathname === '/api/plugins/' + STUDIOTWIN_ID + '/ensure') {
      const b = ensureStudioTwinBridge();
      const r = ensureStudioTwinRegistered();
      return json(res, 200, { ok: b && r, bridgeOk: b, registered: r, ...studioTwinStatus() });
    }
    if (req.method === 'POST' && url.pathname === '/api/plugins/' + STUDIOTWIN_ID + '/key') {
      try {
        const p = await body(req);
        const out = saveStudioTwinKey(p?.key);
        return json(res, out.ok ? 200 : 400, { ...out, plugins: pluginsView() });
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) });
      }
    }
    /* 【1.1.92】Blender MCP 项目页三条接口（同样必须排在下面 /<id> 通配之前）：
     *   GET  /api/plugins/blender/status → 登记/启用/uvx 三态
     *   POST /api/plugins/blender/ensure → 只补登记（不覆盖主人已改的）
     *   POST /api/plugins/blender/setup  → 跑官方 uvx mcp-for-blender setup（把完整输出回给前端） */
    if (req.method === 'GET' && url.pathname === '/api/plugins/' + BLENDER_ID + '/status') {
      return json(res, 200, { ok: true, ...blenderStatus() });
    }
    if (req.method === 'POST' && url.pathname === '/api/plugins/' + BLENDER_ID + '/ensure') {
      const r = ensureBlenderRegistered();
      return json(res, 200, { ok: r, registered: r, ...blenderStatus() });
    }
    if (req.method === 'POST' && url.pathname === '/api/plugins/' + BLENDER_ID + '/setup') {
      try {
        const out = await runBlenderSetup();
        return json(res, out.ok ? 200 : 400, { ...out, plugins: pluginsView(), ...blenderStatus() });
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) });
      }
    }
    /* 【#785】Sculta MCP 两条接口（排在下面 /<id> 通配之前）：status → 登记/启用/沙箱三态；
     * ensure → 只补登记（不覆盖已有项）。启停走通用 POST /api/plugins/sculta 开关。 */
    if (req.method === 'GET' && url.pathname === '/api/plugins/' + SCULTA_ID + '/status') {
      return json(res, 200, { ok: true, ...scultaStatus() });
    }
    if (req.method === 'POST' && url.pathname === '/api/plugins/' + SCULTA_ID + '/ensure') {
      const r = ensureScultaRegistered();
      return json(res, 200, { ok: r, registered: r, ...scultaStatus() });
    }
    const _pm = url.pathname.match(/^\/api\/plugins\/([^/]+)(\/.*)?$/);
    if (req.method === 'GET' && url.pathname === '/api/plugins') {
      return json(res, 200, { ok: true, plugins: pluginsView(), appearance: getAppearance() });
    }
    if (req.method === 'POST' && _pm && !_pm[2]) {
      // POST /api/plugins/<id>  body: { on: true|false } —— 开 / 关一个插件
      try {
        const p = await body(req);
        const out = togglePlugin(decodeURIComponent(_pm[1]), p?.on !== false);
        if (!out.ok) return json(res, 404, out);
        return json(res, 200, { ...out, plugins: pluginsView(), appearance: getAppearance() });
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) });
      }
    }
    if (req.method === 'DELETE' && _pm && !_pm[2]) {
      const out = removePlugin(decodeURIComponent(_pm[1]));
      return json(res, out.ok ? 200 : 400, { ...out, plugins: pluginsView() });
    }
    // 插件静态文件：/plugin-assets/<id>/<文件名>。路径守卫在 pluginFile 里（别跑出插件目录）。
    const _am = url.pathname.match(/^\/plugin-assets\/([^/]+)\/(.+)$/);
    if (req.method === 'GET' && _am) {
      const f = pluginFile(decodeURIComponent(_am[1]), decodeURIComponent(_am[2]));
      if (!f) return json(res, 404, { error: 'not found' });
      const _ext = extname(f);
      const type = _ext === '.js' ? 'text/javascript; charset=utf-8'
        : _ext === '.css' ? 'text/css; charset=utf-8'
        : _ext === '.json' ? 'application/json; charset=utf-8'
        : _ext === '.png' ? 'image/png'
        : _ext === '.jpg' || _ext === '.jpeg' ? 'image/jpeg'
        : _ext === '.webp' ? 'image/webp'
        : _ext === '.gif' ? 'image/gif'
        : _ext === '.svg' ? 'image/svg+xml'
        : _ext === '.mp4' ? 'video/mp4'
        : _ext === '.webm' ? 'video/webm'
        : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(__rotRead(f));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/appearance') {
      try {
        const p = await body(req);
        return json(res, 200, { ok: true, appearance: setAppearance(p) });
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) });
      }
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/skin') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      writeSkin(payload ?? {});
      return json(res, 200, getSkinState());
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    }
  }

  // 背景曲子走这条：同样带 Range，音频要能循环、能拖进度条
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/skin/music') {
    return serveSkinMusic(req, res);
  }

  // 导入一首自己的音乐：整个请求体就是文件字节，文件名放在 ?name=
  //
  // 为什么不用 multipart：解析 multipart 要引依赖，而这边前端用 FormData 之外
  // 直接 fetch(file) 就能把 File 当 body 送过来，简单又不会出错。
  if (req.method === 'POST' && url.pathname === '/api/skin/music/import') {
    const name = url.searchParams.get('name') || 'music.m4a';
    let buf;
    try {
      buf = await bodyBuffer(req, 64 * 1024 * 1024);
    } catch (err) {
      return json(res, err?.status ?? 400, { error: String(err?.message ?? err) });
    }
    try {
      const dest = importMusic(name, buf);
      return json(res, 200, { ok: true, file: dest, ...getSkinState() });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 把音乐恢复成内置那首（壁纸那首），顺带把音量也拉回出厂值。
  //
  // 【为什么连音量一起还原】
  // 以前这里只写 musicFile 和 musicOn，音量没动 —— 主人拖到多少，就一直是多少。
  // 于是「恢复默认」只换了曲子、开了开关，音量还停在 0.7 / 0.2，
  // 看着就是「恢复默认没把音量恢复」。既然按钮叫「恢复默认」，就该整组回去。
  if (req.method === 'POST' && url.pathname === '/api/skin/music/reset') {
    try {
      writeSkin({ musicFile: '', musicOn: true, musicVolume: SKIN_DEFAULTS.musicVolume });
      return json(res, 200, { ok: true, ...getSkinState() });
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    }
  }

  // 背景片子走这一条：带 Range，浏览器才能边下边播、循环拖动
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/skin/video') {
    return serveSkinVideo(req, res);
  }

  if (req.method === 'GET' && url.pathname === '/api/settings') {
    // defaults 交的是「当前生效的默认值」：主人定过就用主人定的那版。
    // bottomLines / safeWords / safeWordNote 三样都得换 —— 只换 bottomLines 的话，
    // 界面会把出厂的「停下」当成默认安全词显示出来，主人明明删了它，看着像没生效。
    return json(res, 200, {
      settings: getSettings(),
      // 记账换币要用的汇率：价目表本身存的是「元 / 百万 token」，用美元看就按它折。
      // 不联网抓（汇率天天动，抓一次还得为它加一整套失败分支），给个主人自己改的数最实在。
      fx: { usdPerCny: Number(process.env.XY_USD_PER_CNY || 0.14) },
      defaults: {
        ...DEFAULT_SETTINGS,
        bottomLines: defaultBottomLines(),
        safeWords: defaultSafeWords(),
        safeWordNote: defaultSafeWordNote(),
      },
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/context-limit') {
    try {
      const mod = await import('./llm.mjs');
      /* 【2026-11-11 用量百分比】带 model 参数就是「问某个模型的窗口」，
       * 不带保持老行为（问当前会话的）。用量行画的是历史轮次，
       * 那轮的模型可能不是现在会话用的，所以按轮次自己的模型来问。 */
      const model = String(url.searchParams.get('model') || '')
        || mod.modelNameForSession(url.searchParams.get('sessionId') || '');
      const info = contextLimitInfo(model);
      // 自适应判断的三条线：舒适线（占窗口 30%）、动手线（45%）。
      // 前端拿它显示「大概到多少 token 会开始压」，主人心里有数。
      const win = info.window || 0;
      const comfortAt = Math.floor(win * AUTO_COMFORT_RATIO);
      const actAt = Math.floor(win * AUTO_ACT_RATIO);
      return json(res, 200, {
        ok: true,
        model,
        window: info.window,
        /* 【2026-11-11 用量百分比】窗口是价目表/WINDOWS 里真标注的（known:true），
         * 还是认不出模型时兜底猜的 128k（known:false）。猜的数不配算百分比。 */
        known: windowIsKnown(model),
        mode: info.mode,
        limit: Number.isFinite(info.limit) ? info.limit : null,
        auto: autoLimitFor(model),
        comfortAt,
        actAt,
        raw: getSettings().contextLimit,
      });
    } catch (err) {
      return json(res, 500, { ok: false, error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/settings') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    return json(res, 200, { settings: saveSettings(payload ?? {}) });
  }

  // 把「现在生效的」底线 / 安全词 / 安全词说明一起定成默认（三样独立判定）
  if (req.method === 'POST' && url.pathname === '/api/settings/defaults') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const out = setDefaults({
        bottomLines: payload?.bottomLines,
        safeWords: payload?.safeWords,
        safeWordNote: payload?.safeWordNote,
      });
      return json(res, 200, {
        ...out,
        defaults: {
          ...DEFAULT_SETTINGS,
          bottomLines: defaultBottomLines(),
          safeWords: defaultSafeWords(),
          safeWordNote: defaultSafeWordNote(),
        },
        settings: getSettings(),
      });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /**
   * 把「现在输入框里这几条」定成新的默认底线。
   *
   * 两个来源都认：body 里带了 bottomLines 就用它；没带（老界面的写法）
   * 就拿「现在正在生效的」那一份 —— 这条路由本来就叫「把当前这版设为默认」，
   * 让调用方必须把内容再抄一遍纯属自找不同步。
   */
  if (req.method === 'POST' && url.pathname === '/api/settings/default-bottomlines') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const lines = Array.isArray(payload?.bottomLines) ? payload.bottomLines : currentBottomLines();
      const out = setDefaultBottomLines(lines);
      return json(res, 200, { ...out, settings: getSettings() });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 只恢复「底线」，安全词 / 人设 / 模型一概不动
  if (req.method === 'POST' && url.pathname === '/api/settings/reset-bottomlines') {
    try {
      return json(res, 200, resetBottomLines());
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  /* 【2026-11-11 加·三按钮分清】
   * 上面那条 reset-bottomlines 回的是「主人自己存的默认」（defaults.json），
   * 也就是界面上那颗【恢复默认】该干的事。
   * 但界面上还有一颗【恢复出厂默认底线】，它以前也打这个接口 ——
   * 于是「恢复出厂」和「恢复默认」干的是同一件事，永远回不到真出厂值。
   * 现在单独开一条：真读 DEFAULT_SETTINGS，跟 defaults.json 无关。
   */
  if (req.method === 'POST' && url.pathname === '/api/settings/reset-bottomlines-factory') {
    try {
      return json(res, 200, resetBottomLinesToFactory());
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 只恢复「安全词 + 触发说明」，底线 / 人设 / 模型一概不动
  // ---- 加号附件：只读地列目录 / 取图片预览 ----
  /* 【2026-11-05 加·粘贴图片】
   *
   * 以前只能从「+」菜单选、或者把文件拖进窗口，截图之后 Ctrl+V 什么都不会发生。
   * 剪贴板里的图没有磁盘路径，而发消息那条链路（/api/chat）只认 { path, name, kind }，
   * 所以必须先在服务端落一份盘，前端才拿得到能发的东西。
   *
   * 落盘位置：工作区下的 attachments/（不是 .state，那是程序自己的地盘，
   * 而且 sendCheck 会拦机密路径）。
   */
  if (req.method === 'POST' && url.pathname === '/api/attach/upload') {
    try {
      const payload = await body(req);
      const dataUrl = String(payload?.dataUrl || '');
      const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl);
      if (!m) return json(res, 400, { error: '要 dataUrl（data:image/png;base64,... 这种）' });
      const mime = String(m[1] || 'application/octet-stream').toLowerCase();
      // 只收图片：粘贴这条路的用途就是「截图直接问」，别的类型走选文件更清楚
      if (!mime.startsWith('image/')) return json(res, 400, { error: '只支持粘贴图片' });
      const buf = Buffer.from(String(m[3] || ''), 'base64');
      if (!buf.length) return json(res, 400, { error: '内容是空的' });
      if (buf.length > 32 * 1024 * 1024) return json(res, 413, { error: '太大了（上限 32MB）' });
      const ext = mime.includes('png') ? 'png'
        : mime.includes('jpeg') ? 'jpg'
          : mime.includes('gif') ? 'gif'
            : mime.includes('webp') ? 'webp'
              : mime.includes('bmp') ? 'bmp'
                : 'png';
      /* 【2026-11-18】粘贴的图落在**这个会话自己的工作区**里，
       * 不然所有会话的粘贴图都堆在同一个 attachments 目录里（跟工作区一个毛病）。
       * 前端不一定传 sessionId（老版本不传），所以拿不到就退共享区。 */
      const _wsForPaste = (() => {
        try { return workspaceFor(String(payload?.sessionId || '')); } catch { return config.workspace || config.dataDir; }
      })();
      const dir = join(_wsForPaste || config.dataDir, 'attachments');
      __mkPaste(dir, { recursive: true });
      const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const name = 'paste-' + ts + '-' + Math.random().toString(36).slice(2, 7) + '.' + ext;
      const abs = join(dir, name);
      __rotWrite(abs, buf);
      return json(res, 200, { path: abs, name, size: buf.length, kind: 'image' });
    } catch (err) {
      return json(res, 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/attach/browse') {
    const target = url.searchParams.get('path') || '';
    const kind = url.searchParams.get('kind') === 'image' ? 'image' : 'file';
    try {
      return json(res, 200, browse(target, kind));
    } catch (err) {
      return json(res, 400, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/attach/preview') {
    const target = url.searchParams.get('path') || '';
    try {
      return json(res, 200, readImageDataUrl(target));
    } catch (err) {
      return json(res, 400, { error: String(err?.message ?? err) });
    }
  }

  // ---- 输入框 @ 提及：列工作区里的文件 / 目录 ----
  /* 【2026-11-11 加·@ 提及】界面输入框打 @ 弹文件浮层，数据源就是这条。
   *
   * 为什么不复用 /api/attach/browse：那条是「+」选附件的路，故意放开到全盘
   * （主人要从 C 盘随便挑）。@ 提及不一样 —— 它插的是给模型看的工作区路径，
   * 必须钉死在 config.workspace 里：照 tools.mjs safePath 的核心判据
   * （resolve 后 relative 出 .. 或绝对路径就拒），一寸都不多给。
   */
  if (req.method === 'GET' && url.pathname === '/api/files/mention') {
    /**
     * 【2026-11-18 改·@ 提及按会话】
     *
     * 分会话之后，她自己的活都写在会话目录里；@ 提及要是还只列共享区，
     * 主人打 @ 就永远看不到她刚生成的那个文件。
     *
     * 现在：带 sid 且该会话目录存在 → 先列**会话目录**（她自己的活），
     * 再补上共享区的（主人的旧素材、旧 dump 全在根上；只列会话目录的话
     * 主人打 @ 一个老文件都找不到）。
     *
     * 为什么不干脆混成一锅：同名项会出现两次，选哪个都不知道。
     * 所以会话目录里已经有的名字不再从共享区补；补进来的标「（共享区）」，
     * 一眼能看出那不是她这一轮生成的。
     */
    const _sidM = String(url.searchParams.get('sid') || '').trim();
    const sharedRoot = resolve(config.workspace || '.');
    let root = sharedRoot;
    if (_sidM && /^[A-Za-z0-9_-]{1,64}$/.test(_sidM)) {
      const mine = join(sharedRoot, 'sessions', _sidM);
      try { if (statSync(mine).isDirectory()) root = mine; } catch { /* 还没建就用共享区 */ }
    }
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const dirParam = String(url.searchParams.get('dir') || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const startAbs = dirParam ? resolve(root, dirParam) : root;
    const rel0 = relative(root, startAbs);
    if (rel0.startsWith('..') || isAbsolutePath(rel0)) {
      return json(res, 400, { error: 'path outside workspace is not allowed' });
    }
    /* 跟 search_files 一个规矩：重目录不进去翻 */
    const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.cache', 'playground', '.state', 'sandbox', 'attachments', 'logs', 'dump', 'backup', 'voice', 'sessions']);
    const LIMIT = 20;
    const hits = [];
    let scanned = 0;
    /* 只打了 @ 还没打字：列一层就好，别把半个工作区都灌进浮层 */
    const shallow = !q;
    /* 广度优先：浅的永远排前面 —— 深度优先的话，a-test-data 里几千个文件
       能把扫描预算吃光，主人根目录下那个真想要的文件永远轮不上。 */
    const queue = [[startAbs, dirParam, 0]];
    const scanInto = (q0, limit) => {
    while (q0.length && hits.length < limit && scanned <= 3000) {
      const [abs, rel, depth] = q0.shift();
      if (depth > 6) continue;
      let ents;
      try { ents = readdirSync(abs, { withFileTypes: true }); } catch { continue; }
      for (const e of ents) {
        if (hits.length >= limit || scanned > 3000) break;
        scanned++;
        const name = e.name;
        if (name.startsWith('.trash')) continue;
        const r = rel ? rel + '/' + name : name;
        if (e.isDirectory()) {
          if (SKIP.has(name) || name.startsWith('.')) continue;
          if (!q || name.toLowerCase().includes(q) || r.toLowerCase().includes(q)) {
            hits.push({ name: r, dir: true });
          }
          if (!shallow) q0.push([join(abs, name), r, depth + 1]);
        } else {
          if (name.startsWith('.')) continue;
          if (!q || name.toLowerCase().includes(q) || r.toLowerCase().includes(q)) {
            hits.push({ name: r, dir: false });
          }
        }
      }
    }
    };
    scanInto(queue, LIMIT);
    /* 【2026-11-18 补】会话目录列完还不够：主人的旧素材全在共享区根上，
     * 只列会话目录的话，打 @ 一个老文件都找不到。这里补一遍共享区，
     * 同名的不重复列，补进来的标一句「（共享区）」。
     * 只补根这一层：老根上有 255 个文件，翻深了会把扫描预算吃光。 */
    if (root !== sharedRoot && !dirParam && hits.length < LIMIT) {
      const seen = new Set(hits.map((h) => String(h.name)));
      const before = hits.length;
      scanInto([[sharedRoot, '', 0]], LIMIT);
      const kept = hits.slice(0, before);
      for (let i = before; i < hits.length; i++) {
        const h = hits[i];
        if (!h || seen.has(String(h.name))) continue;
        kept.push({ name: h.name, dir: h.dir, mark: '（共享区）' });
      }
      hits.length = 0;
      hits.push(...kept);
    }
    /* 目录排前面，同类按名字排 */
    hits.sort((a, b) => (a.dir !== b.dir) ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, 'zh'));
    return json(res, 200, { ok: true, items: hits.slice(0, LIMIT) });
  }
  // 出件箱兜底：/api/attach/outbox-out?key=xxx
  // 发出去的文件都会往 .state/outbox 抄一份；消息里的路径没了（换了机器、原文件删了）就点这个。
  //
  // 必须支持 Range：主人发的视频/语音全走这条（前端 outUrl() 先看 key），
  // 以前这里只回 200 整包，进度条就拖不动 —— 明明 /api/attach/raw 早就写了 Range，
  // 两条路各写一份就容易漏，现在统一走 sendFileWithRange。
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/attach/outbox-out') {
    const key = url.searchParams.get('key') || '';
    const op = outboxPath(key);
    if (!op) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('兜底箱里没有这个文件了');
      return;
    }
    const oname = String(key).replace(/^o-[0-9a-f]{10}-/, '') || 'file';
    const dl = url.searchParams.get('download') === '1';
    if (
      sendFileWithRange(req, res, op, {
        mime: mimeOf(op),
        disposition: dl ? 'attachment' : 'inline',
        filename: oname,
      })
    ) {
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('兜底箱里这个文件读不出来了');
    return;
  }

  // 文件的字节：<img src> / <video src> / 点一下下载，全走这个。
  // 「发文件」功能发出去的也在这里出（任何后缀都行）：
  // download=1 就当场存盘（文件名原样给回去），不带就 inline（缩略图 / 播放用）。
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/attach/raw'
      && (url.searchParams.get('download') === '1' || !isImagePath(url.searchParams.get('path') || ''))) {
    const abs = String(url.searchParams.get('path') || '');
    try {
      if (!abs || !isAbsolutePath(abs)) throw new Error('只接受绝对路径');
      // 跟「发文件」一个规矩：只给放行的盘，程序自己的机密（.env / .state / node_modules）不给
      const bad = sendCheck(abs);
      if (bad) throw new Error(bad);
      const fst = statSync(abs);
      if (!fst.isFile()) throw new Error('不是一个文件：' + abs);
      const fname = abs.split(/[\\/]/).pop() || 'file';
      const cd = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
      const mime = mimeOf(abs);

      /**
       * 分段（Range）支持。
       * 没有它，<video> 的进度条就是个摆设：拖到哪儿都只能从头整包重下，
       * 看着像「拖不动」。浏览器要一段，就得老老实实回 206 + 那一段。
       */
      const range = String(req.headers.range || '');
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m && fst.size > 0) {
        let start = m[1] === '' ? null : Number(m[1]);
        let end = m[2] === '' ? null : Number(m[2]);
        if (start === null && end === null) {
          // 格式不对，当没发过
        } else {
          if (start === null) {
            // bytes=-N 表示「最后 N 字节」
            start = Math.max(0, fst.size - end);
            end = fst.size - 1;
          } else if (end === null || end >= fst.size) {
            end = fst.size - 1;
          }
          if (start > end || start >= fst.size) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + fst.size });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Type': mime,
            'Content-Length': end - start + 1,
            'Content-Range': 'bytes ' + start + '-' + end + '/' + fst.size,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-cache',
            'Content-Disposition': cd + "; filename*=UTF-8''" + encodeURIComponent(fname),
          });
          if (req.method === 'HEAD') { res.end(); return; }
          createReadStream(abs, { start, end }).pipe(res);
          return;
        }
      }

      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': fst.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
        'Content-Disposition': cd + "; filename*=UTF-8''" + encodeURIComponent(fname),
      });
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(abs).pipe(res);
      return;
    } catch (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message ?? err));
      return;
    }
  }

  // <img src> 用这个：直接吐图片字节
  if (req.method === 'GET' && url.pathname === '/api/attach/raw') {
    const target = url.searchParams.get('path') || '';
    try {
      const img = readImageBytes(target);
      res.writeHead(200, { 'Content-Type': img.mime, 'Content-Length': img.size, 'Cache-Control': 'no-cache' });
      res.end(img.buf);
      return;
    } catch (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message ?? err));
      return;
    }
  }


  // 【设默认·安全词 · 2026-11-11 加】把现在生效的安全词存成默认（defaults.json）
  if (req.method === 'POST' && url.pathname === '/api/settings/default-safewords') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const words = Array.isArray(payload?.safeWords) ? payload.safeWords : defaultSafeWords();
    const note = payload?.safeWordNote === undefined ? defaultSafeWordNote() : payload.safeWordNote;
    try {
      const out = setDefaultSafeWords(words, note);
      return json(res, 200, { settings: out, safeWords: out.safeWords, safeWordNote: out.safeWordNote, changed: out.changed, backup: out.backup });
    } catch (e) {
      return json(res, e.status || 500, { error: String(e.message || e) });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/settings/reset-safewords') {
    try {
      return json(res, 200, resetSafeWords());
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 同底线：这条才是真回出厂（DEFAULT_SAFE_WORDS），上一颗【恢复默认】回的是主人存的
  if (req.method === 'POST' && url.pathname === '/api/settings/reset-safewords-factory') {
    try {
      return json(res, 200, resetSafeWordsToFactory());
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/persona') {
    return json(res, 200, personaInfo());
  }

  if (req.method === 'POST' && url.pathname === '/api/persona') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    try {
      const info = payload?.reset === true
        ? resetUserPersona()
        : saveUserPersona(payload?.text ?? '');
      return json(res, 200, info);
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---------------- 会话级：这个会话用哪个模型 / 哪个思考强度 ----------------
  // 左上角那两个框改的就是这里。只影响当前会话，不碰右上角面板的设置。

  async function sessionConfigView(sid, ov, opts = {}) {
    const picked = ov.modelId ? endpointFor(ov.modelId) : null;
    const ep = picked ?? activeEndpoint();
    const _epKind = String(ep.kind || 'chat');
    const level = ov.level || '';
    const defaultLevel = levelFor(ep);
    const effectiveLevel = level || defaultLevel;
    return {
      sessionId: sid,
      modelId: picked?.id || '',
      modelName: ep.name || ep.model || '没配模型',
      modelKind: _epKind,
      hasKey: Boolean(ep.apiKey),
      level,
      effectiveLevel,
      levelName: LEVELS.find((l) => l.id === effectiveLevel)?.name || effectiveLevel,
      isModelCustom: Boolean(picked),
      isLevelCustom: Boolean(level) && String(level) !== NEW_SESSION_DEFAULT_LEVEL,
      models: listModels().models.map((m) => ({ id: m.id, name: m.name || m.model, kind: m.kind || 'chat', active: m.id === ep.id })),
      /* 【2026-11-27 恢复·切会话不许等上游】wait:false：立刻给本地档位，探测在后台跑，下次就有准信。 */
      /* 【2026-12-22】生图/生视频模型不做思考档位探测：它们没有聊天端点，问了也白问 */
      /* 【2026-12-27 主人要求「切换模型时自动测」】opts.probe 只在切模型那一刻由前端
       * 带 ?probe=1：这一次等探测真结果（fresh 重问上游），回来再给界面按支持档位收菜单。
       * 其它调用（切会话、开关那次回包）一律还是 wait:false 快路径——不许把切会话拖慢，
       * check-topcfg-fast 钉着这条，改这句调用形状前先读它。 */
      levels: (_epKind === 'image' || _epKind === 'video') ? [] : await detectSessionLevels(ep, fetch, (opts && opts.probe) ? { fresh: true } : { wait: false }),
      defaultLevelName: LEVELS.find((l) => l.id === defaultLevel)?.name || '默认',
    };
  }

  if (req.method === 'GET' && url.pathname === '/api/session-config') {
    const sid = url.searchParams.get('sessionId') || '';
    const probe = url.searchParams.get('probe') === '1';
    return json(res, 200, await sessionConfigView(sid, getOverride(sid), { probe }));
  }

  if (req.method === 'POST' && url.pathname === '/api/session-config/set') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const sid = payload?.sessionId;
    if (!sid) return json(res, 400, { error: '没给 sessionId' });

    try {
      const patch = {};
      if (payload.modelId !== undefined) patch.modelId = payload.modelId;
      if (payload.level !== undefined) {
        const modelId = patch.modelId === undefined ? getOverride(sid).modelId : patch.modelId;
        const ep = endpointFor(modelId) ?? activeEndpoint();
        if (payload.level !== '' && payload.level !== null
          && !(await detectSessionLevels(ep)).some((l) => l.id === payload.level)) {
          return json(res, 400, { error: '当前会话的模型不支持这个思考强度选项' });
        }
        patch.level = payload.level;
      }
      /* 切了模型（带 modelId 改动）这一回就等探测真结果：前端要靠 levels 知道
       * 新模型支持哪几档、立刻把不支持的藏掉；只是改思考档位时不 probe，走快路径。 */
      const switchingModel = payload.modelId !== undefined;
      return json(res, 200, await sessionConfigView(sid, setOverride(sid, patch), { probe: switchingModel }));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---------------- 人设：多套、一键切换 ----------------
  // 老的两个 /api/persona 保持不动（存/恢复「当前这套」），下面这些是新加的。


  // who参数·2026-10-30 —— 这条请求是哪位智能体的人设库？不传就是小鱼。
  const scopeOf = (u) => {
    const w = String(u.searchParams.get('who') || '').trim();
    if (!w || w === 'xiaoyu' || w === 'fish') return '';
    return /^[A-Za-z0-9_-]{1,64}$/.test(w) ? w : '';
  };
  /** 【2026-11-01】sid = 想看「哪个会话」的人设；不传就是全局那套（老行为）。 */
  const sidOf = (u) => {
    const s = String(u.searchParams.get('sid') || '').trim();
    return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : '';
  };
  /* 【2026-11-14】每套人设自己的开场白：读 / 写 */
  if (req.method === 'GET' && url.pathname === '/api/personas/opening') {
    const scope = String(url.searchParams.get('scope') || '');
    const personaId = String(url.searchParams.get('personaId') || '');
    return json(res, 200, { ok: true, opening: personaOpening(scope, personaId) });
  }
  if (req.method === 'POST' && url.pathname === '/api/personas/opening') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    try {
      const out = setPersonaOpening(String(payload?.scope || ''), String(payload?.personaId || ''), String(payload?.opening ?? ''));
      return json(res, 200, { ok: true, ...out });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/personas') {
    try {
      return json(res, 200, withPersonaScope(scopeOf(url), () => personaInfo(sidOf(url))));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/personas/new') {
    try {
      const payload = await body(req);
      return json(res, 200, withPersonaScope(scopeOf(url), () => createPersona({
        name: payload?.name,
        text: payload?.text,
        copyCurrent: payload?.copyCurrent !== false,
      })));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/personas/switch') {
    try {
      const payload = await body(req);
      // 带 sessionId → 只切这个会话（主人 2026-11-01 的要求）；不带才是改全局那套
      const _psid = String(payload?.sessionId || sidOf(url) || '').trim();
      return json(res, 200, withPersonaScope(scopeOf(url), () => switchPersona(payload?.id, _psid)));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/personas/save') {
    try {
      const payload = await body(req);
      return json(res, 200, withPersonaScope(scopeOf(url), () => savePersonaText(payload?.id, payload?.text ?? '')));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/personas/rename') {
    try {
      const payload = await body(req);
      return json(res, 200, await withPersonaScope(scopeOf(url), () => renamePersona(payload?.id, payload?.name)));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/personas/delete') {
    try {
      const payload = await body(req);
      return json(res, 200, withPersonaScope(scopeOf(url), () => deletePersona(payload?.id)));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 把当前这套人设存成默认（以后「恢复成默认内容」就回到这套）
  if (req.method === 'POST' && url.pathname === '/api/personas/set-default') {
    try {
      const payload = await body(req);
      return json(res, 200, withPersonaScope(scopeOf(url), () => setPersonaAsDefault(payload?.id)));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/personas/reset') {
    try {
      const payload = await body(req);
      return json(res, 200, withPersonaScope(scopeOf(url), () => resetPersona(payload?.id)));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 把「现在这套人设」定成默认（以后「恢复成默认内容」回到它）
  if (req.method === 'POST' && url.pathname === '/api/personas/as-default') {
    try {
      const payload = await body(req);
      return json(res, 200, withPersonaScope(scopeOf(url), () => setPersonaAsBuiltinDefault(payload?.id)));
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 人设设默认·2026-10-29 把智能体界面里「当前的人设」设成默认。id=xiaojing 走小鲸，别的走小鱼。
  if (req.method === 'POST' && url.pathname === '/api/agents/persona/as-default') {
    let payload;
    try { payload = await body(req); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
    try {
      const id = String(payload?.id || '');
      if (id === 'xiaojing' || id === 'whale') {
        const r = setWhalePersonaAsDefault(payload.persona);
        return json(res, 200, { ok: true, id: 'xiaojing', chars: r.chars, personalDefaultPersona: r.defaultPersona, agents: listAgents() });
      }
      const r = setPersonaAsBuiltinDefault(id || 'xiaoyu');
      return json(res, 200, { ok: true, id: id || 'xiaoyu', ...(r || {}), agents: listAgents() });
    } catch (e) {
      return json(res, e?.status ?? 500, { error: String(e?.message ?? e) });
    }
  }

  // ---- 任务清单：跟小鱼手里那个 plan 工具同一份数据（按会话分） ----
  // 界面只读这份、只改这份，绝不另存 —— 否则我跟主人看到的会是两张单子。
  // ---- 任务清单的 txt 版：界面原样显示这份，按会话分（每个会话各一份） ----
  // 以前这里不带会话号，是谁最后动谁说了算 —— 切了会话看到的还是上一个人的单子。
  if (req.method === 'GET' && url.pathname === '/api/plan/txt') {
    const sid = String(url.searchParams.get('sessionId') || '') || getLastSessionId() || 'default';
    return json(res, 200, { sessionId: sid, ...readPlanTxt(sid) });
  }

  if (req.method === 'GET' && url.pathname === '/api/plan') {
    const sid = String(url.searchParams.get('sessionId') || '') || getLastSessionId() || 'default';
    return json(res, 200, { sessionId: sid, ...planPublicView(sid) });
  }

  if (req.method === 'POST' && url.pathname === '/api/plan') {
    let payload = {};
    try { payload = await body(req); } catch {}
    try {
      const sid = String(payload?.sessionId || url.searchParams.get('sessionId') || '') || getLastSessionId() || 'default';
      const action = String(payload?.action || '').trim();
      if (!action) return json(res, 400, { error: '要带 action：update / add / create / clear' });
      const out = planUiAction(sid, {
        action,
        stepId: payload?.stepId,
        status: payload?.status,
        text: payload?.text,
        note: payload?.note,
      });
      return json(res, 200, { sessionId: sid, ok: out.ok, message: out.text, ...out.plan });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/sessions') {
    /* 【2026-11-10 D1·增量协议】先算便宜指纹（readdir+stat，不读会话内容）。
     *  指纹没变：绝不重算 sessions 数组 —— 带了 rev 且相等就回轻量 304 语义响应；
     *  没带 rev（老前端 / 首拉）回缓存的上一份完整 payload。
     *  指纹变了：照常全量计算并刷新缓存。 */
    const fp = sessionsFingerprint();
    const clientRev = String(url.searchParams.get('rev') || '');
    if (__sessionsCache.fp === fp && __sessionsCache.payload) {
      if (clientRev && clientRev === fp) {
        return json(res, 200, {
          rev: fp,
          unchanged: true,
          lastSessionId: __sessionsCache.payload.lastSessionId,
        });
      }
      return json(res, 200, { ...__sessionsCache.payload, unchanged: false });
    }
    // 每条会话顺手带上「它现在是哪张智能体卡在说话」。
    // 为什么放在服务端算而不是让界面自己去问：会话一多（主人四十多个），
    // 界面要为每一条发一次请求，列表打开就得等一整圈；这里一次带回去。
    // 卡被删掉、绑了不存在的卡，map 里已经按「宁可掉回小鱼」滤掉了。
    const boundMap = (() => {
      try {
        return sessionAgentMap();
      } catch {
        return {};
      }
    })();
    const nameOf = (() => {
      const m = new Map();
      try {
        for (const a of listAgents()) m.set(String(a.id), String(a.name || ''));
      } catch {
        /* 取不到名字也不该让会话列表打不开 */
      }
      return m;
    })();
    /**
     * 【2026-11-01 加：这个会话里坐着几个人】
     *
     * 主人要的是「一眼看出去哪个会话里有几个人、谁在说话」。
     * 跟 agentName 同一个理由放服务端算：会话四十多个，让界面自己一条条问
     * 就等于四十多个请求，列表要转圈。
     *
     * 只回名字，不回人设 —— 列表只需要认出「谁在场」。
     * 小鲸那条总开关关着的时候不列她（她不在屋里），跟群聊挂点的判断保持一致。
     */
    const groupOf = (sessionId) => {
      try {
        return groupAgentIds(sessionId)
          .filter((id) => (id === AGENT_XIAOJING ? whaleOn(sessionId) : true))
          .map((id) => String(nameOf.get(String(id)) || '').trim())
          .filter(Boolean);
      } catch {
        return [];
      }
    };
    /* 【2026-11-11 换异步】原来是 listSessions() —— 同步读 35 个会话文件（9.1MB），
     * 重算这一拍把整台服务钉死 1.6~2.4 秒（实测同期 /api/health 中位 3ms 被拖到 2336ms，
     * 两个不相干的端点一起死 = 事件循环停了）。而这个接口偏偏会在流式对话过程中被调用
     * （done 之后前端 refreshSessions），一卡就是把正在吐字的 SSE 一起卡住。
     * 换成 listSessionsAsync 之后耗时不变，但读盘在 await 里让出去了，SSE 照常出字。
     * 返回字段与同步版逐字段一致（35 条全量比对通过）。 */
    /* 【2026-11-11 置顶】列表每条带上 pin 状态（时间戳，0 = 没置顶）。
     * 纯读一张小 map，不碰投影本身的形状 —— 投影还是 listItemAsync 那份。 */
    const pins = loadPins();
    const list = (await listSessionsAsync()).map((s) => {
      /**
       * 【2026-11-07 改·主人要的是「现在谁在说话」，不是「绑了哪张卡」】
       *
       * 原来这里是 `boundMap[s.id]` —— 那是**手动绑的卡**，绑一次就不动了。
       * 主人原话：「我一开始要求的是，会话里【屋里的人】里排最上面的启用智能体
       * 是哪个就用哪个标志，是动态变化的」。
       *
       * 所以改成按顺序算出来的主智能体（mainAgentId：屋里排最上面、且开着的那个）。
       * 判据用 mateSwitchOn —— 它已经处理了小鱼/小鲸的 presence（不在牌子表里）。
       * 绑卡信息不丢，另给一个 boundAgentId 字段备用。
       */
      let agentId = '';
      try {
        agentId = String(mainAgentId(s.id, (id) => mateSwitchOn(id, s.id)) || '');
      } catch { agentId = ''; }
      return {
        ...s,
        pinned: Number(pins[s.id]) || 0,
        agentId,
        agentName: agentId ? (nameOf.get(String(agentId)) || '') : '',
        boundAgentId: String(boundMap[s.id] || ''),
        crew: groupOf(s.id),
      };
    });
    const last = getLastSessionId();
    const fallback = list.length ? list[0].id : null;
    const payload = {
      rev: fp,
      unchanged: false,
      sessions: list,
      lastSessionId: last && list.some((s) => s.id === last) ? last : fallback,
    };
    __sessionsCache = { fp, payload };
    return json(res, 200, payload);
  }

  /**
   * 搜会话内容。
   *
   * 会话一多（主人现在四十多个），列表里只看得见标题和最后一句，
   * 想找「上次说那个脚本」根本没处下手。这里把每条消息的正文也翻一遍。
   *
   * 只回命中的片段和位置，不回整段正文 —— 一个会话几百条消息，全发过去界面就卡了。
   */
  if (req.method === 'GET' && url.pathname === '/api/sessions/search') {
    const q = String(url.searchParams.get('q') || '').trim();
    if (q.length < 1) return json(res, 200, { q: '', total: 0, hits: [] });
    const needle = q.toLowerCase();
    const hits = [];
    let total = 0;
    for (const meta of listSessions()) {
      const s = getSession(meta.id);
      if (!s) continue;
      const out = [];
      (s.messages || []).forEach((m, i) => {
        if (!m || m.context || m._opening) return;
        if (m.role !== 'user' && m.role !== 'assistant') return;
        // user 的正文可能是 _text（带附件时 content 是一大段说明），优先拿 _text
        const text = String((m.role === 'user' && m._text) || m.content || '');
        if (!text) return;
        const at = text.toLowerCase().indexOf(needle);
        if (at < 0) return;
        // 命中的前后各留一段，前后文对齐到 20 字，看起来才像话
        const from = Math.max(0, at - 24);
        const to = Math.min(text.length, at + q.length + 40);
        out.push({
          idx: i,
          role: m.role,
          at,
          snippet: (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ') + (to < text.length ? '…' : ''),
        });
      });
      if (out.length) {
        total += out.length;
        hits.push({
          id: meta.id,
          title: meta.title,
          updatedAt: meta.updatedAt,
          count: out.length,
          // 一个会话最多给 3 条，够用来判断「是不是这个会话」就行
          samples: out.slice(0, 3),
        });
      }
    }
    hits.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return json(res, 200, { q, total, hits });
  }

  // 跳到某个会话的第 N 条消息（搜索结果点进去用）
  if (req.method === 'POST' && url.pathname === '/api/sessions/jump') {
    const payload = await body(req).catch(() => ({}));
    const id = isSessionId(payload?.id) ? payload.id : '';
    const at = Number(payload?.at);
    const s = id ? getSession(id) : null;
    if (!s) return json(res, 404, { error: '没有这个会话' });
    const idx = Number.isFinite(at) ? Math.max(0, Math.min(s.messages.length - 1, at)) : 0;
    return json(res, 200, { ok: true, id, at: idx, role: s.messages[idx]?.role ?? null });
  }

  /**
   * 【只读地瞥一眼会话尾巴】GET /api/sessions/peek?id=xxx&n=12
   *
   * 【为什么要有这个端点】
   * 插话之后前端得回答一个问题：「我刚说的那句，到底进历史了没有？」
   * 进了 → runTurn({resume:true}) 接着答；
   * 没进 → 只能按正常消息再发一遍（不然这句话就没了）。
   * 判错的代价是双向的：判成「进了」而其实没进 → 话丢了；
   * 判成「没进」而其实进了 → 历史里出现两句一模一样的话。
   *
   * 以前的写法是前端去读 /api/sessions/get，可那个端点根本不存在 ——
   * 于是每次都落到 catch 里，永远判成「没进」，然后拿一句空话去重发。
   * 这里补一个**只读、无副作用**的端点：不调 repairHistory（它会就地改数组），
   * 不 saveSession，只把最近 n 条整理成 { role, text } 回去。
   */
  if (req.method === 'GET' && url.pathname === '/api/sessions/peek') {
    const id = String(url.searchParams.get('id') || getLastSessionId() || '');
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const sess = getSession(id);
    if (!sess) return json(res, 404, { error: 'session not found' });
    const n = Math.max(1, Math.min(200, Number(url.searchParams.get('n')) || 12));
    const all = Array.isArray(sess.messages) ? sess.messages : [];
    const tail = all.slice(-n);
    const messages = tail.map((m) => ({
      role: m && m.role ? String(m.role) : '',
      // text 和 content 都给：老的前端读 text，新的一律读 text，别让人猜
      text: typeof (m && m.content) === 'string' ? m.content : '',
    }));
    return json(res, 200, { ok: true, id, total: all.length, messages });
  }

  /**
   * 开一个新会话（`/api/sessions/new` 和 `/api/agents/new-session` 共用这一份）。
   *
   * 为什么抽出来：建一个会话要连着做四件事 —— 垫开场、存盘、建记忆本子、后台跑开场白。
   * 上次「两处各写一遍」的教训是改了一处忘另一处，所以宁可只留一份。
   * `opts.opening === false` 时只建不跑：智能体卡那条路得先绑卡再跑开场，
   * 否则开场白是按「没绑卡的小鱼」写的，跟她的人设对不上。
   */
  function makeSession(payload = {}, opts = {}) {
    const id = isSessionId(payload?.id) ? payload.id : newSessionId();
    const now = Date.now();
    const session = {
      id,
      /* 【2026-11-16 主人钦点·会话名不许重名】
       * 主人手动起的名字也走一遍唯一化：撞上别的会话就自动加数字。 */
      title: uniqueSessionTitle(id, String(payload?.title ?? '')) || '新会话',
      createdAt: now,
      updatedAt: now,
      messages: sysSeed(id),
      // 这个会话还没开过场：下面 /api/chat 收到第一次 resume 时会先补一轮开场白。
      // （不在新建接口里直接跑模型 —— 新建要立刻返回，不能让界面等十几秒）
      _openingPending: true,
    };
    saveSession(session);
    sessions.set(id, session);
    /* 【2026-11-15 主人钦点·新建会话默认思考强度「低」】
     * 原话：「改新建会话时，左上角思考强度默认为【低】」。
     *
     * 注意是**会话级覆盖**（session-overrides.json），不是改全局默认 ——
     * 右上角「模型」面板里给这个模型设的那一档一个字都不动，老会话也都不受影响；
     * 只有从此以后新建出来的会话，左上角一开是「低」（12-26 起；见 NEW_SESSION_DEFAULT_LEVEL）。
     * 主人当然还能在左上角随手换，换了就按他选的记（下次打开还是他选的那档）。 */
    {
      const _ov0 = { level: NEW_SESSION_DEFAULT_LEVEL };
      /* 【2026-12-30 主人钦定·模型页切换只定新建、已有会话只认左上角】
       * 出生这刻把当时生效的默认聊天模型一并钉进会话覆盖：从此这个会话用哪个
       * 模型只由左上角决定，模型页后来切全局默认再也够不着它。钉不下
       * （只有 .env 那条 / 一条都没配）就不写，后面真配上第一条聊天模型时
       * 由 llm 的「第一次解析时钉一次」/ 启动迁移补上；写失败只警告不连累建会话。 */
      try {
        const _act = activeEndpoint();
        if (_act && _act.id && _act.source === 'user') _ov0.modelId = _act.id;
      } catch {}
      try { setOverride(id, _ov0); } catch (e) {
        console.warn('[override] 新会话默认思考强度没设上（不影响使用）：', String(e?.message ?? e));
      }
    }
    // 新会话当场就有一份自己的记忆本子（骨架），不用等到第一次开口才建
    try {
      ensureMemory(id);
    } catch (err) {
      console.warn('[memory] 新会话本子没建起来：', String(err?.message ?? err));
    }
    /* 【2026-11-18】新建会话本身就是「切走」—— 上一个只剩开场白的空壳顺手扔掉。
       必须在 setLastSessionId(id) **之前**：那一步会把「上一个会话是谁」这条线索覆盖掉。 */
    try { dropIfEmptyShell(id); } catch {}
    setLastSessionId(id);
    // 建完就立刻去跑开场（后台跑，不等它）。主人要的是「新建那一瞬间就已经历过第一轮」，
    // 所以不能等主人先开口 —— 但也不能让新建接口卡十几秒，所以 fire-and-forget。
    // 失败无所谓：开场跑不出来就当没开过场，主人第一句话照样能聊。
    if (opts.opening !== false) {
      startOpening(id).catch((err) => console.warn('[opening] 后台开场没跑成：', String(err?.message ?? err)));
    }
    return session;
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/new') {
    const payload = await body(req).catch(() => ({}));
    const session = makeSession(payload, { opening: false });
    /**
     * 2026-10-31 主人：「新建会话时选择智能体」。
     *
     * 选出来的人就是这间屋子的在场名单 —— 小鱼和小鲸默认就在（不能取消），
     * 其余的由主人勾。名单存好之后，左上角那竖列按钮和群聊都照它来。
     * 名单有问题也不许把会话弄没了：会话已经建好，名单顶多退回默认。
     */
    /**
     * 【2026-11-01 主人】「新建会话的时候，默认都不选，而不是默认选了小鱼又选了小鲸」
     *
     * 所以这里的 agentIds 是「主人真勾了谁」的完整清单，**包括小鱼和小鲸**：
     *   · 勾了小鱼 → 她在这个会话里说话；没勾 → 这屋子她不出声（fishOn=false）
     *   · 勾了小鲸 → 她在名单里；没勾 → 名单里就是不写她（keepWhale:false）
     * 一张都没勾 = 屋里没人说话，主人自己再往屋里叫人就是。
     */
    let group = [];
    try {
      const picked = Array.isArray(payload?.agentIds) ? payload.agentIds.map((x) => String(x || '')) : null;
      if (picked) {
        const wantFish = picked.includes('xiaoyu');
        const wantWhale = picked.includes('xiaojing');
        try { setFishOn(session.id, wantFish); } catch {}
        try { setWhaleOn(session.id, wantWhale); } catch {}
        /* 【2026-11-02 修·新会话屋里的人看不见小鱼】
         * 这里原来把 xiaoyu 从名单里过滤掉，想靠 cleanGroup 的「没写她就补回来」兜底。
         * 可那条兜底只在「从来没存过名单」时才生效（!Array.isArray(ids)）；
         * 这里传进去的是过滤后的真数组 → 兜底被跳过 → 名单里永远没有小鱼，
         * 左侧「屋里的人」就一条鱼都画不出来。
         * 现在小鱼照样进名单；她在不在场由 setFishOn 管，小鲸仍按 keepWhale:false 处理。 */
        /* 【2026-11-02 修·勾了小鲸左栏却看不见她】
         * 上面的注释写着「勾了小鲸 → 她在名单里」，可代码把小鲸也过滤掉了。
         * 于是只勾小鲸建会话时，名单被存成空数组 → 左栏一条牌子都没有。
         * 现在什么都不过滤：勾了谁就写谁。小鲸在不在场另有 setWhaleOn 管，
         * 小鱼在不在场另有 setFishOn 管，名单只负责「谁在这屋里」。 */
        const roster = picked.slice();
        group = (setSessionGroup(session.id, roster, { keepWhale: false })?.agentIds || []);
        /* 【2026-11-01 主人：小鱼、小鲸、自建智能体地位完全平行】
           以前这里只设了名单和开关，从来没设「谁是这屋的主声」——
           于是 cardIdOf 永远退回小鱼，主人明明勾了小白曦，开场白却还是小鱼说。
           现在：主人勾的人里只要有一张自建卡，就让她当这屋的主声（开场白、提示词都跟着她走）。
           一张自建卡都没勾（只勾了小鱼/小鲸）→ 不动绑定，仍按原来的规矩走。 */
        try {
          const __cards = picked.filter((x) => x && x !== 'xiaoyu' && x !== 'xiaojing');
          if (__cards.length) setSessionAgent(session.id, __cards[0]);
        } catch {}
      } else {
        group = groupAgentIds(session.id);
      }
    } catch (err) {
      console.warn('[session/new] 名单没设上：', String(err?.message ?? err));
      try { group = groupAgentIds(session.id); } catch { group = []; }
    }
    /* 【2026-11-01 主人：三者地位完全平行】
       开场必须在「谁是主声」定下来之后再跑 —— 否则 cardIdOf 拿到的还是空绑定，
       一律退回小鱼，主人明明勾了小白曦，开场白却成了小鱼说的。
       所以 makeSession 那边改成 opening:false（不自动开场），走完名单+主声再在这里补。 */
    try {
      if (payload?.opening !== false) await startOpening(session.id);
    } catch (err) {
      console.warn('[session/new] 开场没跑成：', String(err?.message ?? err));
    }
    return json(res, 200, {
      session: publicSession(session),
      memory: memoryInfo(session.id),
      groupAgentIds: group,
    });
  }

  /**
   * 在当前会话的某一轮之后「开一个新会话接着往下聊」（DSH 的 branch）。
   *
   * 跟 rewind 不一样：**不动原会话**，把原会话到这一轮为止的消息复制一份到新会话里，
   * 手动复制那几个文件也不动。主人想从某个岔路口往另一个方向试，原会话还在。
   *
   * 新会话要先过一遍压缩历史：原会话里可能已经有旧的 context 消息，
   * 再叠一份新的系统提示就成两套规则了，模型会挑着看。
   */
  if (req.method === 'POST' && url.pathname === '/api/sessions/branch') {
    const { id, at, title, segId, segLocal } = await body(req).catch(() => ({}));
    /* 【1.1.111·存档条目分支】解锁条目点分支：新会话 = sysSeed（头部）+ 存档段[0..segLocal]
     * + 原会话尾巴物化（当前 session.messages 全数深拷贝）。只点这颗按钮才物化——
     * 单纯解锁看过不会进上下文（门禁钉死）。原会话一个字节不动。 */
    if (isSessionId(id) && segId && Number.isInteger(Number(segLocal))) {
      /* 【后端严检】和 GET /api/csum-turns 同一道白名单：segId 形制不对就别让它进存档通道，
       * 免得拿指纹 id（seg-<head>-<10位十六进制>，索引里没有）去 readSegmentMessages 白跑一趟
       * 还回落老路径把真 at 拿 segLocal 误折。坏 segId 直接 400。 */
      if (!/^seg-[\w-]+$/.test(String(segId))) return json(res, 400, { error: 'bad segId' });
      const _src = getSession(id);
      if (!_src) return json(res, 404, { error: 'session not found' });
      const _rd = _foldedReadMsgs(id, String(segId));
      if (!_rd.ok || !_rd.structured) {
        return json(res, 400, { error: '这一段只有老文本存档，没有结构化副本，不能从这里分支（可以正常点「看原文」翻看）' });
      }
      const _loc = Number(segLocal);
      if (_loc < 0 || _loc >= _rd.messages.length) return json(res, 400, { error: '存档段里没有这一条' });
      const _headN = typeof _src.messages?.[0]?.role === 'string' ? 1 : 0;
      const _head = _src.messages.slice(0, _headN).map((m) => JSON.parse(JSON.stringify(m)));
      const _arch = _rd.messages.slice(0, _loc + 1).map((m) => JSON.parse(JSON.stringify(m)));
      /* 【后端严检】原 head=头部1条 + 尾巴=全部 messages 会把头部 system 在新会话里拼两次
       * （前面 _head 一份、_tail 里又一份）—— repairHistory 能收口但留一份重复 system
       * 副本污染新会话头部。尾巴从 _headN 之后取，和 rewind 存档分支的 _newMsgs 同口径。 */
      const _tail = (_src.messages || []).slice(_headN).map((m) => JSON.parse(JSON.stringify(m)));
      const _copied = [..._head, ..._arch, ..._tail];
      repairHistory(_copied);
      const _newId = newSessionId();
      const _now = Date.now();
      const _ns = {
        id: _newId,
        title: String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || (_src.title ? `${_src.title} (分支)` : '分支会话'),
        createdAt: _now, updatedAt: _now,
        messages: _copied.length ? _copied : sysSeed(_newId),
        rewinds: [],
        mode: _src.mode?.word ? { word: _src.mode.word, since: _now } : null,
        branchedFrom: { id, at: _loc, segId: String(segId) },
      };
      saveSession(_ns);
      sessions.set(_newId, _ns);
      try { copyMemory(id, _newId); } catch (err) { console.warn('[memory] 分支记忆没继承成：', String(err?.message ?? err)); }
      /* 【2026-12-30】分支除了思考强度，模型也跟着原会话走（原来只拷 level、漏了 modelId，
       * 原会话在左上角选过的模型在分支上会悄悄漂回全局默认）。原会话还没钉过模型时
       * 这里先钉上当下生效的默认，再拷给分支——语义和「继承原会话当前生效模型」一致。 */
      try {
        const _ov = getOverride(id);
        const _patch = { level: _ov.level ? _ov.level : NEW_SESSION_DEFAULT_LEVEL };
        if (_ov.modelId) _patch.modelId = _ov.modelId;
        else {
          try {
            const _act = activeEndpoint();
            if (_act && _act.id && _act.source === 'user') { _patch.modelId = _act.id; setOverride(id, { modelId: _act.id }); }
          } catch {}
        }
        setOverride(_newId, _patch);
      } catch {}
      setLastSessionId(_newId);
      return json(res, 200, { session: publicSession(_ns), from: id, at: _loc, segId: String(segId) });
    }
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const src = getSession(id);
    if (!src) return json(res, 404, { error: 'session not found' });

    // 【不要再对 src.messages 调 repairHistory】
    // repairHistory 是就地改数组的，而 src 就是内存里那个活会话对象 ——
    // 在这儿调它等于「分支一次，原会话就被删掉一条末尾消息」。
    // 更糟的是它以前连完整的 assistant 都吃（连带 _out 里的语音文件一起没了），
    // 之后随便一次 saveSession 就把这个残缺状态写回磁盘，永久丢。
    // 分支只需要「复制」：拿一份深拷贝去修，原会话一个字节都不碰。
    const msgs = Array.isArray(src.messages) ? src.messages : [];
    // at 是「用户那句话」在 messages 里的下标（前端 done 事件里就带的这个数）。
    // 不传 / 传坏了就整段复制。
    let end = Number.isFinite(Number(at)) ? Math.floor(Number(at)) : msgs.length - 1;
    if (end < 0 || end >= msgs.length) end = msgs.length - 1;

    const newId = newSessionId();
    const now = Date.now();
    // 拷一份，别把原会话的消息对象换个会话继续共用（后面会被改写 content）
    const copied = msgs.slice(0, end + 1).map((m) => JSON.parse(JSON.stringify(m)));
    // 拷贝出来的那份要修一遍（去掉可能存在的半截 tool 组），但**不能碰原会话**
    repairHistory(copied);
    // 分支点之后的「回退点」与文件快照不再适用，丢掉
    const keptRewinds = (Array.isArray(src.rewinds) ? src.rewinds : []).filter(
      (r) => Number.isFinite(Number(r?.at)) && Number(r.at) <= end,
    );
    const session = {
      id: newId,
      title:
        String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) ||
        (src.title ? `${src.title} (分支)` : '分支会话'),
      createdAt: now,
      updatedAt: now,
      messages: copied.length ? copied : sysSeed(newId),
      rewinds: keptRewinds,
      // 档位跟着过来：原会话要是在「停下」档，分支也接着那一档
      mode: src.mode?.word ? { word: src.mode.word, since: now } : null,
      branchedFrom: { id, at: end },
    };
    saveSession(session);
    sessions.set(newId, session);
    // 分支继承原会话的记忆本子：这一段对话是接着往下长的，前情该记得的一样得记得。
    try {
      copyMemory(id, newId);
    } catch (err) {
      console.warn('[memory] 分支记忆没继承成：', String(err?.message ?? err));
    }
    /* 分支 = 这一段对话接着往下长，思考强度也跟着原会话走（没记过就按新会话默认「低」）。
     * 【2026-12-30】模型同理跟着走：原来只拷 level 漏了 modelId，分支会漂回全局默认。 */
    try {
      const _ov = getOverride(id);
      const _patch = { level: _ov.level ? _ov.level : NEW_SESSION_DEFAULT_LEVEL };
      if (_ov.modelId) _patch.modelId = _ov.modelId;
      else {
        try {
          const _act = activeEndpoint();
          if (_act && _act.id && _act.source === 'user') { _patch.modelId = _act.id; setOverride(id, { modelId: _act.id }); }
        } catch {}
      }
      setOverride(newId, _patch);
    } catch {}
    setLastSessionId(newId);
    return json(res, 200, { session: publicSession(session), from: id, at: end });
  }

  // ---- 记忆本整本（主人要看「她到底记了些什么」） -------------------------
  // 以前界面上只有一个小标记：本子多少字、几条摘要。想看内容得自己去翻文件夹。
  // 这里一次把两本都吐出来：会话本子（这个会话的）+ 小鲸的本子（跨会话的）。

  if (req.method === 'GET' && url.pathname === '/api/memory/book') {
    const id = url.searchParams.get('id') || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    try {
      const sessionText = ensureMemory(id);
      let sessionTitle = '';
      try {
        sessionTitle = getSession(id)?.title || '';
      } catch {}
      // 小鲸那本读不到就当空本子：一本坏了不能连带把这边也拖垮
      let whaleText = '';
      let whalePath = '';
      try {
        whaleText = readWhaleMemory() || '';
        whalePath = whaleMemoryPath();
      } catch {}
      // 全局闲聊记忆（跨所有会话，与当前会话无关）
      let casualText = '';
      let casualPath = '';
      try {
        casualText = readCasualMemory() || '';
        casualPath = casualMemoryPath();
      } catch {}
      return json(res, 200, {
        id,
        title: sessionTitle,
        session: { text: sessionText, ...memoryInfo(id) },
        casual: { text: casualText, path: casualPath },
        whale: { text: whaleText, path: whalePath },
      });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // ---- 会话记忆（一个会话一份本子） ----------------------------------------
  // 放在会话那一组接口旁边：它跟会话同生共死，删除时一起进回收站、分支时一起继承。

  // 读：没建过就先建骨架再返回（新建会话走不到这里也不怕）
  if (req.method === 'GET' && url.pathname === '/api/sessions/memory') {
    const id = url.searchParams.get('id') || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    try {
      const text = ensureMemory(id);
      return json(res, 200, { id, text, ...memoryInfo(id) });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 写：整份覆盖（界面上的编辑器、我改文件都用这条）
  if (req.method === 'POST' && url.pathname === '/api/sessions/memory') {
    const payload = await body(req).catch(() => ({}));
    const id = payload?.id || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    if (typeof payload?.text !== 'string') return json(res, 400, { error: '没有正文' });
    try {
      writeMemory(id, payload.text);
      return json(res, 200, { ok: true, id, ...memoryInfo(id) });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 加一条滚动摘要：编号自己算，满 80 条自动把最旧的挪进归档
  if (req.method === 'POST' && url.pathname === '/api/sessions/memory/digest') {
    const payload = await body(req).catch(() => ({}));
    const id = payload?.id || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    try {
      const out = appendDigest(id, payload?.summary);
      return json(res, 200, { ok: true, id, index: out.index, folded: out.folded.length, ...memoryInfo(id) });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 清空：回到骨架。删之前备份，返回备份路径
  if (req.method === 'POST' && url.pathname === '/api/sessions/memory/wipe') {
    const payload = await body(req).catch(() => ({}));
    const id = payload?.id || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    try {
      const out = wipeMemory(id);
      return json(res, 200, { ok: true, id, ...out, ...memoryInfo(id) });
    } catch (err) {
      return json(res, err?.status ?? 500, { error: String(err?.message ?? err) });
    }
  }

  // 下载：存成 .md，主人能拿去看
  if (req.method === 'GET' && url.pathname === '/api/sessions/memory/export') {
    const id = url.searchParams.get('id') || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const text = ensureMemory(id);
    const name = encodeURIComponent(`会话记忆-${id}.md`);
    res.writeHead(200, {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename*=UTF-8''${name}`,
      'cache-control': 'no-store',
    });
    return res.end(text);
  }

  // ---- 改某一句 / 撤销修改 ------------------------------------------------
  // 「改一句」有两种：改对话本身、改它在记忆本子里那条摘要。都记进 session.edits，
  // 撤销时按后进先出还原，只动那一句，别的一句不碰。

  if (req.method === 'POST' && url.pathname === '/api/sessions/edit') {
    const { id, at, text, msgAt, segId, segLocal } = await body(req).catch(() => ({}));
    /* 【1.1.111·存档条目编辑】解锁条目点编辑：只改存档文件（JSON+.txt+计数），
     * 不动 session.messages、不进上下文（改的是「回头翻到的副本」，不是真身）。
     * 定位一律走 segId+segLocal，绝不把 segLocal 当会话真下标。 */
    if (isSessionId(id) && segId && Number.isInteger(Number(segLocal)) && typeof text === 'string') {
      if (!/^seg-[\w-]+$/.test(String(segId))) return json(res, 400, { error: 'bad segId' });
      const _rd = _foldedReadMsgs(id, String(segId));
      if (!_rd.ok) return json(res, 400, { error: _rd.error || '读不到这一段存档' });
      if (!_rd.structured) return json(res, 400, { error: '这一段只有老文本存档，没有结构化副本，不能编辑（可以用「看原文」翻看，或删整段）' });
      const _loc = Number(segLocal);
      const _m = _rd.messages[_loc];
      if (!_m || (_m.role !== 'user' && _m.role !== 'assistant')) {
        return json(res, 400, { error: '这一条不能改（已经不在这段存档里了）' });
      }
      if (!text.trim()) return json(res, 400, { error: '不能改成空的' });
      const _before = typeof _m._text === 'string' ? _m._text : (typeof _m.content === 'string' ? _m.content : '');
      if (_before === text) return json(res, 200, { ok: true, unchanged: true, segId: String(segId), segLocal: _loc });
      if (_m.role === 'user') {
        const _oldC = typeof _m.content === 'string' ? _m.content : '';
        const _mark = _oldC.indexOf('【主人随这条消息一起发来的');
        _m._text = text;
        _m.content = _mark >= 0 ? text + '\n\n' + _oldC.slice(_mark) : text;
      } else {
        _m.content = text;
      }
      _m._editedAt = Date.now();
      const _wr = _foldedWriteMsgs(id, String(segId), _rd.messages);
      if (!_wr.ok) return json(res, 500, { error: _wr.error || '存存档失败' });
      return json(res, 200, { ok: true, segId: String(segId), segLocal: _loc, before: _before, after: text });
    }
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    // 跑着的时候不让改：「改一句」和「模型正在读这一句」抢同一份 messages，
    // 落盘顺序一乱就会互相覆盖。判断的是这一轮真的还在跑（signal 没 abort）。
    // 注意 runningTurns 是在 res.writeHead 之后才 set 的，这里只是拦「已经开始跑」的。
    const busyTurn = runningTurns.get(id);
    if (busyTurn && !busyTurn.ac.signal.aborted) {
      return json(res, 409, { error: '这个会话正在跑，先点停止再改' });
    }
    const out = editMessage(session, at, text, msgAt);
    if (!out.ok) return json(res, 400, { error: out.error });
    if (!out.unchanged) saveSession(session);
    // 改完对话，把这个会话记忆本子里提到这句话的地方也换成新的（主人明确要的）
    let mem = null;
    if (!out.unchanged) {
      try {
        const s = syncMemoryAfterEdit(id, out.before, out.after);
        mem = { changed: s.changed, lines: s.changed, where: s.where };
        // 改了本子哪几行、原来长什么样，抄一份到这次改动记录上。
        // 撤销时就按这份记录原样写回去 —— 不能靠拿原话再去本子里匹配，
        // 本子里存的是截断后的新内容，原话开头已经没了，匹配必然失败（踩过）。
        if (s.changed) {
          const stack = Array.isArray(session.edits) ? session.edits : [];
          const last = stack[stack.length - 1];
          if (last) {
            last.memNote = s.hits;
            saveSession(session);
          }
        }
      } catch (e) {
        mem = { changed: 0, lines: 0, where: [], error: e.message };
      }
    }
    return json(res, 200, {
      ok: true,
      unchanged: Boolean(out.unchanged),
      session: publicSession(session),
      edits: editInfo(session),
      memory: mem,
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/edit-undo') {
    const { id, at } = await body(req).catch(() => ({}));
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    /* 【2026-11-03 严检补的】/edit 有「正在生成就不许改」的保护，撤销却没有 ——
     * 跑着的时候点撤销，会把正文改回来再 saveSession 写盘，跟正在吐的那一轮打架，
     * 最后落盘的可能是半截。撤销本质上也是改正文，保护要一样。 */
    if (runningTurns.get(id)) {
      return json(res, 409, { error: '这一轮正在生成，等它说完再撤销（不然会写乱）' });
    }
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    const out = undoEdit(session, at);
    if (!out.ok) return json(res, 400, { error: out.error });
    saveSession(session);
    // 撤销也要把记忆一起退回去，不然本子里留着「改成了…」会很怪
    let mem = null;
    try {
      const s = unsyncMemoryAfterEdit(id, out.memNote);
      mem = { changed: s.changed };
    } catch (e) {
      mem = { changed: 0, error: e.message };
    }
    return json(res, 200, {
      ok: true, at: out.idx, text: out.text, unchanged: false,
      session: publicSession(session), edits: editInfo(session), memory: mem,
    });
  }

  // 改摘要：lineNo 是摘要行 `- R0001 …` 里的编号
  if (req.method === 'POST' && url.pathname === '/api/sessions/memory/digest/edit') {
    const { id, index, summary } = await body(req).catch(() => ({}));
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const out = editDigest(id, index, summary);
    if (!out.ok) return json(res, 400, { error: out.error });
    return json(res, 200, { ok: true, ...out, ...memoryInfo(id), digests: digestLines(id) });
  }

  if (req.method === 'GET' && url.pathname === '/api/sessions/memory/digests') {
    const id = url.searchParams.get('id') || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    return json(res, 200, { id, digests: digestLines(id) });
  }

  /**
   * 只读：这个会话现在历史里有多少条。
   *
   * 前端断流自愈要用它当分界 —— 断线之后判断「这一轮到底答没答」，
   * 不能只看「历史里有没有过助手的话」（上一轮说的也算，会当场谎报成功、
   * 把还在跑的轮次当成跑完了，气泡上那个蓝光标就一直挂着）。
   *
   * 不碰磁盘、不改状态，拿不到就 0，前端自己会退回保守判断。
   */
  if (req.method === 'GET' && url.pathname === '/api/sessions/length') {
    const id = url.searchParams.get('sessionId') || url.searchParams.get('id') || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    const count = Array.isArray(session.messages) ? session.messages.length : 0;
    const running = Boolean(runningTurns.get(id) && !runningTurns.get(id).ac.signal.aborted);
    return json(res, 200, { id, count, running });
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/select') {
    const { id } = await body(req).catch(() => ({}));
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    /* 【2026-11-18 主人要求】切走时把上一个「只开场过、谁都没说过话」的空壳会话扔掉。
       顺序是命门：**必须赶在记下「当前是哪个会话」之前**——那一步会把「上一个是谁」
       这条线索覆盖掉，之后就再也认不出该扔哪个了。判据见 judgeEmptyShell。 */
    let dropped = null;
    try { dropped = dropIfEmptyShell(id); } catch {}
    setLastSessionId(id);
    // 上次这一轮没跑完（进程被杀 / 断电 / 点了退出）留下的草稿：
    // 把已经说出来的话补成一条正式的助手消息，别让主人以为「记忆丢了」。
    // 只在没有在跑的时候补 —— 正在跑的那一轮草稿是活着的，补进去就重复了。
    //
    // 【2026-11-11】逻辑抽去了 `restoreDraftHalfTurn()`（模块级），
    // 续跑那条路（resumeInterruptedTurn）起跑前也要调同一份 —— 否则
    // 「开机自续先跑、主人才打开会话」这个顺序下，那半截话会永久消失。
    let recovered = false;
    const runningNow = runningTurns.get(id);
    if (!runningNow || runningNow.ac.signal.aborted) {
      recovered = restoreDraftHalfTurn(id);
    }
    // 顺带把本子的状态带回去，界面不用再单发一次请求就知道有没有记忆
    return json(res, 200, { session: publicSession(session), memory: memoryInfo(id), recovered, interrupted: peekInterruptedInfo(id), running: runningTurns.has(id), dropped });
  }

  // ---- 对话回退 ----
  // 只遮蔽不删除：往会话里追加一个回退点，老消息原样留在日志里。
  if (req.method === 'POST' && url.pathname === '/api/sessions/rewind') {
    // 【2026-11-12 主人定的新语义】回退 = 该条本身保留，删它【之后】所有消息（真删，非遮蔽）。
    // 【2026-12-20 主人改】消息旁【回退】按钮：连这条一起删（inclusive:true）。不带 inclusive 的（重发按钮）仍保留该条。
    // 旧语义（createRewind 遮蔽 + 快照/记忆还原）废弃，避免新旧逻辑打架。
    const { id, at, inclusive, segId, segLocal } = await body(req).catch(() => ({}));
    /* 【1.1.111·存档条目回退】解锁条目点回退（用户明确动作）：把存档段 [segLocal..] 物化
     * 到会话尾部之后，按 inclusive 语义砍掉（真删 membership 不留）。前端同按钮走
     * rewind-preview 的存档分支拿预览文案；单纯解锁看过不会走到这里。
     * 物化物：存档段[segLocal..]本就是要删的那截——砍完不剩，故先砍存档文件对应
     * 段，剩余前缀（[0..segLocal)）留盘供以后解锁。尾巴（当前 session.messages）
     * 在时间上晚于整段存档，整段一起删（回退到存档某条 = 那条之后全不要）。 */
    if (isSessionId(id) && segId && Number.isInteger(Number(segLocal))) {
      if (!/^seg-[\w-]+$/.test(String(segId))) return json(res, 400, { error: 'bad segId' });
      const _s = getSession(id);
      if (!_s) return json(res, 404, { error: 'session not found' });
      if (runningTurns.get(id)) return json(res, 409, { error: '这一轮正在生成，等它说完或点停止再回退' });
      const _rd = _foldedReadMsgs(id, String(segId));
      if (!_rd.ok || !_rd.structured) {
        return json(res, 400, { error: '这一段只有老文本存档，没有结构化副本，不能从这里回退（可以正常点「看原文」翻看）' });
      }
      const _loc = Number(segLocal);
      if (_loc < 0 || _loc >= _rd.messages.length) return json(res, 400, { error: '存档段里没有这一条' });
      /* 【后端严检·跟预览同判据】预览要求条目是真 user（server.mjs:11674），真执行这里只查
       * 下标——拿 assistant/tool 条回退，_keepArch 会把 assistant 的 tool_calls 前缀物化成
       * 孤儿对、预警文案也和预览对不上（预览说「只能回退到主人说的话」、真执行却照删）。
       * 两道闸必须同口径，这里补上：非真 user 就 400，不动任何数据。
       * 顺带把 _gone 里当前整段 messages 的 system 头去掉：_gone 头部 system 不该当
       * 「被砍的对话」登记 _deletedKeys / purgeMemory——留着只是白算，删掉更干净。 */
      const _tm = _rd.messages[_loc];
      if (!_tm || _tm.role !== 'user' || _tm.context) return json(res, 400, { error: '只能回退到你自己说过的话' });
      const _gone = [..._rd.messages.slice(inclusive ? _loc : _loc + 1), ...(_s.messages || []).slice(_s.messages?.[0]?.role === 'system' ? 1 : 0)];
      const _keepArch = _rd.messages.slice(0, inclusive ? _loc : _loc + 1);
      if (!Array.isArray(_s._deletedKeys)) _s._deletedKeys = [];
      {
        const _dead = new Set(_s._deletedKeys);
        for (const _gm of _gone) { const _k = messageKey(_gm); if (_k) _dead.add(_k); }
        _s._deletedKeys = [..._dead];
      }
      const _headN = typeof _s.messages?.[0]?.role === 'string' ? 1 : 0;
      const _newMsgs = [...(_s.messages || []).slice(0, _headN), ..._keepArch.map((m) => JSON.parse(JSON.stringify(m)))];
      _s.messages = _newMsgs;
      repairHistory(_s.messages);
      /* 摘要那条现在和存档前缀重复——删掉摘要条，预览/上下文不再双份（前端重画时以 session 为准） */
      _s.messages = _s.messages.filter((m) => !(m && m.summary === true && m.context === true));
      /* 存档文件收口：保留前缀段文件，删掉被砍的尾巴段文件（读写同一份） */
      const _wr = _foldedWriteMsgs(id, String(segId), _keepArch);
      if (!_wr.ok && _keepArch.length) console.warn('[rewind-arch] 存档回写失败：', _wr.error);
      if (!_keepArch.length) { try { _foldedDeleteSeg(id, String(segId)); } catch {} }
      /* 顺带把索引里其它更早的段一并留下（更早段在时间上比被砍的更早，保留供解锁） */
      _s.rewinds = (Array.isArray(_s.rewinds) ? _s.rewinds : []).filter((rw) => {
        const a = typeof rw === 'number' ? rw : rw && rw.at;
        return Number.isInteger(a) && a < _s.messages.length;
      });
      saveSession(_s);
      if (_gone.length) {
        try { const _pg = purgeMemoryForMessages(id, _gone); if (_pg.changed) console.log('[rewind-arch] 记忆里清掉 ' + _pg.changed + ' 行'); } catch (e) { console.warn('[rewind-arch] 清记忆失败：' + String((e && e.message) || e)); }
      }
      console.log('[rewind-arch] session=' + id + ' seg=' + segId + ' kept=' + _keepArch.length + ' removed=' + _gone.length);
      return json(res, 200, { ok: true, session: publicSession(_s), removed: _gone.length });
    }
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    if (runningTurns.get(id)) return json(res, 409, { error: '这一轮正在生成，等它说完或点停止再回退' });
    // 前端传的可能是「有效视图下标」，换算回 messages 真下标（与 message-delete 同一套）
    /* 【2026-11-13 修·主人报「回退/删除按钮全部无效」】两颗雷一起排掉：
     * ① 这条路由里根本没有 `all` 这个变量（别的路由块里定义的 const 出了块就没了）
     *    —— 一执行就 ReferenceError，响应永远不回，前端 fetch 干等 = 点了没反应；
     * ② effectiveIndexes 返回的是 {head, keep} **对象**，不是数组 ——
     *    `_view[at]` 在对象上取数字键永远是 undefined，这个换算从来没对过。 */
    const _all = Array.isArray(session.messages) ? session.messages : [];
    const _view = effectiveIndexes(_all, loadRewinds(session));
    const _real = Number.isInteger(at) && at >= 0 && at < _all.length && _all[at] && _view.keep.includes(at)
      ? at
      : _view.keep[at];
    const i = Number(_real);
    if (!Number.isInteger(i) || i < 0 || i >= session.messages.length) return json(res, 400, { error: 'bad at' });
    const msg = session.messages[i];
    // 默认：该条本身保留（含它挂着的工具消息），只砍 i 之后的所有
    // inclusive:true（【回退】按钮）：连该条一起砍 → 起点 _cut = i
    const _cut = inclusive ? i : i + 1;
    const removed = session.messages.length - _cut;
    /* 【2026-11-28 加·砍掉的尾巴在记忆本子里还留着】
     * 只删 messages 不够 —— 记忆本子里那句摘要照样在，下一句她还记得。
     * 删除前先把要砍的那些消息抓出来（删完就没有了），删完再按正文清记忆。 */
    const _goneMsgs = removed > 0 ? session.messages.slice(_cut) : [];
    if (removed > 0) {
      /* 【2026-11-15 修·同 message-delete】砍掉的尾巴也要先登记指纹，
       * 否则 saveSession 合流会把它们当成「没落盘的插话」一条条接回来（复活 + 乱序）。 */
      if (!Array.isArray(session._deletedKeys)) session._deletedKeys = [];
      const _deadTail = new Set(session._deletedKeys);
      for (let _k = _cut; _k < session.messages.length; _k++) {
        const _fk = messageKey(session.messages[_k]);
        if (_fk) _deadTail.add(_fk);
      }
      session._deletedKeys = [..._deadTail];
      session.messages.splice(_cut);
    }
    // 已有回退点下标重映射：指向 < _cut 的保留；>= _cut 的（指向被删区间）丢弃
    if (Array.isArray(session.rewinds)) {
      session.rewinds = session.rewinds.filter(rw => {
        const a = typeof rw === 'number' ? rw : rw && rw.at;
        return Number.isInteger(a) && a < _cut;
      });
    }
    saveSession(session);
    /* 【2026-11-28】回退砍掉的那些，记忆里的小结也要清掉。
     * 不静默吞错：清了 0 行是正常的（本子里本来就没提过），清的时候报错要留痕。 */
    if (_goneMsgs.length) {
      try {
        const _pg = purgeMemoryForMessages(id, _goneMsgs);
        if (_pg.changed) console.log('[rewind-hard] 记忆里清掉 ' + _pg.changed + ' 行对应的小结');
      } catch (e) {
        console.warn('[rewind-hard] 清记忆失败（对话已删、本子里可能还留着）：' + String((e && e.message) || e));
      }
    }
    console.log('[rewind-hard] session=' + id + ' at=' + i + ' kept=' + (msg && msg.role) + ' removed=' + removed);
    return json(res, 200, { ok: true, session: publicSession(session), removed });
  }

  /**
   * 【删掉某一条消息】—— 2026-10-30 主人：「给消息加个删除按钮」。
   * 跟回退不一样：回退是「把对话退到这条之前」，会连记忆、文件一起退。
   * 删除只动对话历史这一层：把这一条从 messages 里 splice 掉（真删，盘上不再留），
   * 已有的回退点/快照下标跟着重映射，不然它们全错位。
   *
   * 两条铁律（都是 rewind.mjs 里踩出来的）：
   *   ① 删 assistant 时，它名下 tool_calls 对应的 tool 结果必须一起删，
   *      否则上游当场 400「Messages with role tool must be a response to a preceding tool_calls」；
   *   ② 反过来不处理：tool 结果被删、assistant 留着，那个形状上游接受。
   */
  if (req.method === 'POST' && url.pathname === '/api/sessions/message-delete') {
    const { id, at, msgAt, segId, segLocal } = await body(req).catch(() => ({}));
    /* 【1.1.111·存档条目删除】解锁条目点删除：只从存档文件里删这一条（结构化段连它
     * 名下的 tool 结果一起删；老文本段解析后删条回写成结构化），不动 session.messages。
     * 删干净后若段只剩工具结果孤儿，一并清掉（repairHistory 收口在回读时做）。 */
    if (isSessionId(id) && segId && Number.isInteger(Number(segLocal))) {
      if (!/^seg-[\w-]+$/.test(String(segId))) return json(res, 400, { error: 'bad segId' });
      const _sess = getSession(id);
      if (!_sess) return json(res, 404, { error: 'session not found' });
      if (runningTurns.get(id) && !runningTurns.get(id).ac.signal.aborted) {
        return json(res, 409, { error: '这个会话正在跑，先点停止再删' });
      }
      const _rd = _foldedReadMsgs(id, String(segId));
      if (!_rd.ok) return json(res, 400, { error: _rd.error || '读不到这一段存档' });
      const _loc = Number(segLocal);
      /* 【后端严检】structured=false（老纯文本段）只能整段删，这里逐条删会把解析文本回写成
       * 结构化 JSON（writeSegmentMessages），等于替老段伪造真结构——后续回退/分支就敢物化
       * 解析来的假消息。老段删条走下面整段删，结构化段才逐条删。 */
      if (!_rd.structured) {
        const _wrAll = _foldedDeleteSeg(id, String(segId));
        if (!_wrAll.ok) return json(res, 500, { error: _wrAll.error || '删存档失败' });
        return json(res, 200, { ok: true, segId: String(segId), segLocal: _loc, deletedInSeg: [_loc], session: publicSession(_sess) });
      }
      const _tgt = _rd.messages[_loc];
      if (!_tgt) return json(res, 400, { error: '存档段里没有这一条' });
      const _drop = new Set([_loc]);
      if (_tgt.role === 'assistant' && Array.isArray(_tgt.tool_calls)) {
        for (const c of _tgt.tool_calls) {
          const cid = c && c.id ? String(c.id) : '';
          if (!cid) continue;
          for (let k = _loc + 1; k < _rd.messages.length; k++) {
            const m = _rd.messages[k];
            if (m && m.role === 'tool' && String(m.tool_call_id || '') === cid) _drop.add(k);
          }
        }
      }
      const _goneOne = _rd.messages.filter((_, k) => _drop.has(k));
      const _keepMsgs = _rd.messages.filter((_, k) => !_drop.has(k));
      const _wr = _keepMsgs.length ? _foldedWriteMsgs(id, String(segId), _keepMsgs) : _foldedDeleteSeg(id, String(segId));
      if (!_wr.ok) return json(res, 500, { error: _wr.error || '删存档失败' });
      return json(res, 200, { ok: true, segId: String(segId), segLocal: _loc, deletedInSeg: [..._drop], session: publicSession(_sess) });
    }
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    if (runningTurns.get(id) && !runningTurns.get(id).ac.signal.aborted) {
      return json(res, 409, { error: '这个会话正在跑，先点停止再删' });
    }
    repairHistory(session.messages);
    const all = Array.isArray(session.messages) ? session.messages : [];
    const view = effectiveIndexes(all, loadRewinds(session));
    const idx = Number(at ?? msgAt);
    if (!Number.isFinite(idx) || idx < 0 || idx >= all.length) return json(res, 400, { error: 'bad index' });
    // 前端传的可能是「有效视图下标」，换算回 messages 真下标
    /* 【2026-11-13 修·主人报「删除按钮无效」】原来写的是 view.indexOf(idx) ——
     * effectiveIndexes 返回的是 {head, keep} 对象，根本没有 indexOf 方法，
     * 一执行就 TypeError，响应永远不回，前端 fetch 干等 = 点删除、点确认，什么都没发生。
     * 现在按 rewind-preview 同一套判据：真下标（在 keep 里）直接用；
     * 不是真下标就当「视图里的第 idx 个」，用 keep[idx] 换算回真下标。 */
    const keep = view.keep;
    const real = keep.includes(idx) ? idx : keep[idx];
    if (!Number.isFinite(real) || real < 0 || real >= all.length) return json(res, 400, { error: 'bad index' });
    const target = all[real];
    if (!target || target.role === 'system') return json(res, 400, { error: 'system 那段不能删' });
    // ① 删 assistant 时把它 tool_calls 名下的 tool 结果一起带走
    const drop = new Set([real]);
    if (target.role === 'assistant' && Array.isArray(target.tool_calls)) {
      for (const c of target.tool_calls) {
        const cid = String((c && c.id) || '');
        if (!cid) continue;
        for (let k = real + 1; k < all.length; k++) {
          const m = all[k];
          if (m && m.role === 'tool' && String(m.tool_call_id || '') === cid) drop.add(k);
        }
      }
    }
    const drops = [...drop].sort((a, b) => a - b);
    /* 【2026-11-15 修·删掉的消息会复活】
     * saveSession 落盘前有一道「合流」：磁盘上有、内存里没有的消息会被当成
     * 「插话刚 push 进来、还没落盘的那一句」接回末尾（sessions-core.mjs 的 diskOnly 那段）。
     * 真删的消息正中这个判据 —— 实测（sandbox/_repro_del_resurrect.mjs）：删掉一条，
     * 下一轮存盘它就原样回来，还被排到最末尾（复活 + 乱序）。
     * 删之前先把指纹登记进 session._deletedKeys，合流时命中的一律不接。
     * （指纹用 messageKey，跟 sessions-core 合流那端同一套判据。） */
    if (!Array.isArray(session._deletedKeys)) session._deletedKeys = [];
    {
      const _dead = new Set(session._deletedKeys);
      for (const di of drops) { const k = messageKey(all[di]); if (k) _dead.add(k); }
      session._deletedKeys = [..._dead];
    }
    // 真删：splice 出数组
    /* 【2026-11-28 加·删掉的那句，记忆本子里还留着】
     * 上一段只解决了「盘上复活」，没解决「本子里还记着」——
     * 主人删完界面上确实没了，可下一句她照样接得上，因为记忆摘要还在。
     * 删除前先抓下来（splice 之后就没了），删完按正文清本子。 */
    const _goneMsgs = drops.map((k) => all[k]).filter(Boolean);
    for (let i = drops.length - 1; i >= 0; i--) all.splice(drops[i], 1);
    // ② 已有回退点/快照下标重映射：删掉的位置之后全部前移
    const shift = (x) => { let v = x; for (const d of drops) { if (v >= d) v--; } return v; };
    const list = Array.isArray(session.rewinds) ? session.rewinds : [];
    for (const r of list) {
      if (!r || typeof r.at !== 'number' || r.at === -1) continue;
      r.at = shift(r.at);
      if (Array.isArray(r.hidden)) r.hidden = [...new Set(r.hidden.map(shift))];
      // r.ws 以文件路径为键，不受下标影响，不动
    }
    session.rewinds = list;
    session.updatedAt = Date.now();
    saveSession(session);
    /* 【2026-11-28】把记忆里对应的小结也清掉；清失败要留痕，不许静默。 */
    if (_goneMsgs.length) {
      try {
        const _pg = purgeMemoryForMessages(id, _goneMsgs);
        if (_pg.changed) console.log('[msg-delete] 记忆里清掉 ' + _pg.changed + ' 行对应的小结');
      } catch (e) {
        console.warn('[msg-delete] 清记忆失败（对话已删、本子里可能还留着）：' + String((e && e.message) || e));
      }
    }
    return json(res, 200, { ok: true, deleted: drops, session: publicSession(session) });
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/rewind-preview') {
    const { id, at, segId, segLocal } = await body(req).catch(() => ({}));
    /* 【1.1.111·存档条目回退预览】跟真执行同一套判据：段存在、结构化、条目是真 user。
     * removed 数 = 存档内该条到段末的条数 + 当前会话全部消息数（回退连尾巴一起删）。 */
    if (isSessionId(id) && segId && Number.isInteger(Number(segLocal))) {
      if (!/^seg-[\w-]+$/.test(String(segId))) return json(res, 200, { ok: false, at: Number(segLocal), error: 'bad segId', removed: 0, files: [], text: '' });
      const _ps = getSession(id);
      if (!_ps) return json(res, 404, { error: 'session not found' });
      const _rd = _foldedReadMsgs(id, String(segId));
      if (!_rd.ok || !_rd.structured) {
        return json(res, 200, { ok: false, at: Number(segLocal), error: '这一段只有老文本存档，不能从这里回退', removed: 0, files: [], text: '' });
      }
      const _loc = Number(segLocal);
      const _tm = _rd.messages[_loc];
      if (!_tm || _tm.role !== 'user' || _tm.context) {
        return json(res, 200, { ok: false, at: _loc, error: '只能回退到你自己说过的话', removed: 0, files: [], text: '' });
      }
      const _tailN = Array.isArray(_ps.messages) ? _ps.messages.length : 0;
      const _removed = (_rd.messages.length - _loc) + _tailN;
      return json(res, 200, {
        ok: true, at: _loc, segId: String(segId),
        text: typeof _tm._text === 'string' ? _tm._text : (typeof _tm.content === 'string' ? _tm.content : ''),
        removed: _removed, files: [],
      });
    }
    if (!isSessionId(id)) return json(res, 400, { error: 'bad session id' });
    const session = getSession(id);
    if (!session) return json(res, 404, { error: 'session not found' });
    const all = Array.isArray(session.messages) ? session.messages : [];
    const view = effectiveIndexes(all, loadRewinds(session));
    const idx = Number(at);
    /**
     * 【2026-11-01 修·预览骗人】
     *
     * 原来这里什么都不查：at 越界（99999）、指向已隐藏的消息、指向 assistant，
     * 一律回 ok:true。界面于是显示「能退」，主人一点确认，真执行时才被打回来。
     * 预览的意义就是「先告诉我行不行」，所以这里必须跟真执行用同一套判据。
     */
    const _t = all[idx];
    if (!_t || !Number.isInteger(idx) || idx < 0) {
      return json(res, 200, { ok: false, at: idx, error: '这条消息已经不在了', removed: 0, files: [], text: '' });
    }
    if (_t.role !== 'user' || _t.context) {
      return json(res, 200, { ok: false, at: idx, error: '只能回退到你自己说过的话', removed: 0, files: [], text: '' });
    }
    if (!view.keep.includes(idx)) {
      return json(res, 200, { ok: false, at: idx, error: '这条已经被回退过了', removed: 0, files: [], text: '' });
    }
    const cut = view.keep.filter((i) => i >= idx).length; // 【2026-12-20】回退按钮连这条一起删（同 /api/sessions/rewind 的 inclusive）
    // 目标那条往后的文件快照并起来，作为「会还原哪些文件」的清单
    const paths = new Set(); // 新语义：不再还原文件快照，仅保留字段兼容前端

    return json(res, 200, {
      ok: true,
      at: idx,
      text: typeof all[idx]?._text === 'string' ? all[idx]._text : '',
      removed: cut,
      files: [...paths],
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/rename') {
    const { id, title } = await body(req).catch(() => ({}));
    const saved = renameSession(id, title);
    if (!saved) return json(res, 400, { error: 'rename failed' });
    const hot = sessions.get(id);
    if (hot) hot.title = saved.title;
    return json(res, 200, { session: { id: saved.id, title: saved.title, updatedAt: saved.updatedAt } });
  }

  // 置顶切换：POST /api/sessions/pin  { id, pinned }
  // 跟改名同一个路数的小写入：pin 落在 _pins.json（见 loadPins 的注释），不碰会话本体。
  // pinned 为真 = 置顶（记下时间戳，组内按它倒序）；为假 = 取消。
  if (req.method === 'POST' && url.pathname === '/api/sessions/pin') {
    const { id, pinned } = await body(req).catch(() => ({}));
    const sid = String(id || '');
    if (!sid || !isSessionId(sid)) return json(res, 400, { error: 'bad session id' });
    const pins = loadPins();
    if (pinned) pins[sid] = Date.now(); else delete pins[sid];
    savePins(pins);
    /* 列表缓存的 payload 里带着旧的 pinned 值 —— 掐掉它，下次 /api/sessions 重算。
     * 指纹本身不含 pin（_pins.json 不进扫描），不掐的话 rev 没变、缓存永远回旧值。 */
    __sessionsCache = { fp: '', payload: null };
    return json(res, 200, { ok: true, id: sid, pinned: pins[sid] || 0 });
  }

  if (req.method === 'POST' && url.pathname === '/api/sessions/delete') {
    const { id } = await body(req).catch(() => ({}));
    const why = refuseDeleteReason(id);
    if (why) return json(res, 409, { error: why, refused: true, id });
    const ok = deleteSession(id);
    /* 本子 / worker / 读文件记账 / 人设 / 展开表 / 折叠存档 —— 清单只有一份 */
    forgetEverythingAboutSession(id);
    sessions.delete(id);
    const list = listSessions();
    const last = getLastSessionId();
    return json(res, 200, {
      ok,
      lastSessionId: last && list.some((s) => s.id === last) ? last : (list[0]?.id ?? null),
    });
  }

  // 批量删除：POST /api/sessions/delete-many  { ids: [...] }
  // 跟单个删除一模一样，只是循环一遍、一次把结果报回去（前端不用发几十个请求）。
  if (req.method === 'POST' && url.pathname === '/api/sessions/delete-many') {
    const { ids } = await body(req).catch(() => ({}));
    const want = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && x) : [];
    if (!want.length) return json(res, 400, { error: '没有选中要删的会话' });
    const done = [];
    const failed = [];
    /** 被闸挡下的：{ id, why }。前端要把这些单独提示，不能混进「失败」里让人以为文件坏了。 */
    const refused = [];
    for (const id of want) {
      const why = refuseDeleteReason(id);
      if (why) {
        refused.push({ id, why });
        continue;
      }
      try {
        const ok = deleteSession(id);
        /* 这一处原来漏了 clearSessionPersona —— 批量删掉的会话在
         * .state/persona-session.json 里留下永久死条目。现在三处共用同一份清单。 */
        forgetEverythingAboutSession(id);
        sessions.delete(id);
        if (ok) done.push(id);
        else failed.push(id);
      } catch (e) {
        failed.push(id);
      }
    }
    const list = listSessions();
    const last = getLastSessionId();
    return json(res, 200, {
      ok: true,
      deleted: done.length,
      failed,
      refused,
      lastSessionId: last && list.some((s) => s.id === last) ? last : (list[0]?.id ?? null),
      remaining: list.length,
    });
  }

  // ---- 整份数据备份 / 恢复 -------------------------------------------------
  // 会话、人设、模型配置、设置……全在这里。换电脑 / 重装 / 换安装方式时用。
  // 概览：GET /api/backup/info
  if (req.method === 'GET' && url.pathname === '/api/backup/info') {
    return json(res, 200, { ok: true, ...backupSummary() });
  }
  // 版本情况：GET /api/update/status  → 当前版本、上次更新什么时候、失败的话什么时候重试
  if (req.method === 'GET' && url.pathname === '/api/update/status') {
    return json(res, 200, { ok: true, ...(await updateStatus()) });
  }
  // 崩溃续跑的手动口子：GET /api/resume → 有没有待续的；POST /api/resume → 立刻续；
  // DELETE /api/resume → 别续了（主人不想让它自作主张的时候）。
  if (req.method === 'GET' && url.pathname === '/api/resume') {
    return json(res, 200, { pending: peekInterrupted() });
  }
  if (req.method === 'DELETE' && url.pathname === '/api/resume') {
    return json(res, 200, { ok: dropInterrupted() });
  }
  /* 【2026-11-12 旁观者模式】按会话挑谁能在旁边插话；名单空 = 关闭（默认）。 */
  if (req.method === 'GET' && url.pathname === '/api/spectator') {
    const sid = url.searchParams.get('sessionId') || '';
    /* main = 本会话主智能体的名字；occupied = 当前「屋里的人」的名字全表。
     * 这两个给功能页用：主智能体不能当旁观者（干活的人不看戏），
     * 在屋里的同名者也要禁勾——同一个人不能一边干活一边旁观（主人 2026-11-12 定）。 */
    let main = '小鱼';
    try {
      const c = getAgent(sessionAgentId(sid) || AGENT_XIAOYU);
      if (c && String(c.name || '').trim()) main = String(c.name).trim();
    } catch {}
    const occupied = residentNamesOf(sid);
    return json(res, 200, { ok: true, sessionId: sid, agents: spectatorsOf(sid), main, occupied });
  }
  if (req.method === 'POST' && url.pathname === '/api/spectator') {
    const b = await body(req);
    const sid = String(b?.sessionId || '').trim();
    if (!sid) return json(res, 400, { ok: false, error: '没有 sessionId' });
    const r = setSpectators(sid, Array.isArray(b?.agents) ? b.agents : []);
    return json(res, r.ok ? 200 : 500, r);
  }
  if (req.method === 'POST' && url.pathname === '/api/resume') {
    const info = peekInterrupted();
    if (!info) return json(res, 400, { ok: false, error: '没有待续的那一轮' });
    if (runningTurns.get(info.sessionId)) return json(res, 409, { ok: false, error: '那个会话正在跑' });
    // 不 await：那一轮可能要跑几分钟，接口先回，界面靠 /api/live 跟着看。
    resumeInterruptedTurn().catch((e) => console.warn('[resume] 手动续跑失败：', String(e?.message ?? e)));
    return json(res, 200, { ok: true, sessionId: info.sessionId });
  }

  // 睡眠/休眠醒来：POST /api/wake/resume
  //
  // 谁在调：electron/main.cjs 的 powerMonitor 'resume'（已做时间跳变二次确认）。
  // 只收本机回环 —— 这是个「让服务端自己爬起来干活」的口子，不能从局域网捅进来。
  //
  // 不 await：探活退避 + 挨个续跑可能好几十秒，Electron 那边是发完就走。
  if (req.method === 'POST' && url.pathname === '/api/wake/resume') {
    if (!isLoopbackReq(req)) return json(res, 403, { ok: false, error: 'loopback only' });
    let payload = {};
    try { payload = await body(req); } catch { payload = {}; }
    const gapMs = Number(payload && payload.gapMs) || 0;
    try { diagLog('wake-http', '收到唤醒通知 gapMs=' + gapMs); } catch {}
    wakeResumer.onWake({ gapMs })
      .catch((e) => { try { diagLog('wake-http-fail', String(e && e.message ? e.message : e)); } catch {} });
    return json(res, 202, { ok: true, accepted: true, gapMs });
  }

  // 退出前的收尾：POST /api/app/quitting
  //
  // 谁在调：electron/main.cjs 的 before-quit。主人点「退出」时它先 preventDefault，
  // 调这里，等最多 5 秒再真退。
  //
  // 干什么：把每个正在跑的轮次立刻 abort（不是 kill）。agent 收到 abort 会走自己的
  // finally：把已经说出来的话 commitWireBack 接回历史、saveSession 落盘、dropDraft。
  // 所以「正常退出」和「崩溃」都能留下东西，区别只是前者更完整。
  //
  // 为什么不能直接 process.exit：那样正在跑的轮次里 agent 的 finally 不会执行，
  // 历史里就只剩主人那句话 —— 看起来就像她什么都没回过。
  if (req.method === 'POST' && url.pathname === '/api/app/quitting') {
    const ids = [];
    /* 【2026-11-12 修·主人「手动退出重启也要续」的真凶：先 abort 再记账的竞态】
     *  下面的 abort 会让每一轮走自己的 finally，里面会把 runningTurns 的条目删掉；
     *  而记账那段（"① 正在跑的"）是 abort 之后才读 runningTurns —— 手快的话
     *  已经读不到了，_qlive 落成 null → autoResume:false → 重启后不续。
     *  所以在动任何一轮**之前**，先把「退出那一刻谁在跑」拍张快照，记账全认它。 */
    const _wasLiveAtQuit = new Set();
    try { for (const id of runningTurns.keys()) _wasLiveAtQuit.add(String(id)); } catch {}
    for (const [id, turn] of runningTurns) {
      if (!turn || !turn.ac || turn.ac.signal.aborted) continue;
      ids.push(id);
      try {
        turn.ac.abort('quit');
        // 草稿里已经说出来的字，abort 之后 agent 自己会 commit；
        // 但如果 agent 还在等模型第一句，那就一个正式历史都没有 —— 这时候靠草稿接回来，
        // 所以这里再补写最后一份，保证「正在跑工具」也留痕。
        if (turn.draft && String(turn.draft.text || '').trim()) {
          saveDraft(id, {
            text: turn.draft.text,
            reasoning: turn.draft.reasoning || '',
            toolCalls: turn.draft.tools || [],
            startedAt: turn.draft.startedAt,
          });
        }
      } catch {}
    }
    /*
     * 【2026-11-01 主人报：关了再开，还是得我先发一句它才动】
     *
     * 真凶：上面这段只把「正在跑的那一轮」掐掉，从来没写过 resume.json。
     * 而主人平时重启就是「关窗口 → 再双击打开」，走的就是这条 /api/app/quitting。
     * 所以续跑意图一次都没落过盘 —— 重启完自然一片安静。
     *
     * 现在退出前也记一笔，规矩跟 /api/app/restart 完全一致：
     *   · 在跑的那一轮       → 记（半截话 + 清单）
     *   · 没在跑但清单没清完 → 记（只记清单）
     *   · 都没有             → 不记，安静退出
     */
    try {
      /* 【2026-11-07 改·每个有活的会话都要记】
       *
       * 主人报：「一个会话自动重启续跑了，另一个正在运行的会话就停了没跟着续跑」。
       *
       * 原来这段是「找到第一个有活的 _qsid 就 break，只记一条」——
       * 配上 resume.json 老结构只有一个坑位，两个会话同时跑时，
       * 重启后必然只续一个，另一个无声无息停了。
       * （/api/app/restart 那条路早就是多候选了，漏的是这条「关窗口退出」。）
       *
       * 现在：把「正在跑的」和「清单没清完的」收成一个集合，一个都不漏地各记一条。
       */
      const _cand = [];
      const _pushCand = (sid) => {
        const s = String(sid || '');
        if (s && !_cand.includes(s)) _cand.push(s);
      };
      /* ① 正在跑的：一个都别落下（认 abort **之前**的快照，不认现在——见上） */
      for (const id of _wasLiveAtQuit) { try { _pushCand(id); } catch {} }
      /* ② 【2026-11-07 删·不再扫「清单还有没打勾的」】
       *
       * 原来这里会把最近 30 个会话里清单没清完的都收进来 —— 实测一次退出记出
       * **8 条**老账（都是早就不在跑、主人可能早放弃的活）。
       * 这些记下来只有一个后果：文件越长越大，还容易在开机时被误续。
       *
       * 现在只认「正在跑、被掐断」的那几个。清单老账想接着干，主人手动点
       * （POST /api/resume 带 sessionId），别替他决定。 */
      /* ③ 逐个写：一个会话一条，互不覆盖 */
      for (const _qsid of _cand) {
        let _qopen = [];
        try {
          const _qp = loadPlan(_qsid);
          const _qst = (_qp && Array.isArray(_qp.steps)) ? _qp.steps : [];
          _qopen = _qst
            .filter((x) => x && x.status !== 'done' && x.status !== 'skipped')
            .map((x, n) => ({ n: (x.id != null ? x.id : n + 1), text: String(x.text || '').slice(0, 200) }));
        } catch {}
        let _qlive = null;
        try { _qlive = _wasLiveAtQuit.has(String(_qsid)) ? (runningTurns.get(_qsid) || { _wasLive: true }) : null; } catch {}
        if (_qlive || _qopen.length) {
          /* 【2026-11-16 修·「准备阶段被掐」的会话会永久丢】
           *
           * 主人让重启后核查「有没有没续上的」，实测检查鱼（smvwf26l5ap3c）就是：
           * 它 11:21:30 被续上 → 准备耗时 104 秒（读盘 + sanitize）→ 11:23:15 刚准备完
           * 时，**第二个进程 11:23:13 已经起来了**，退出记账在 11:23:14 跑 ——
           * 那一刻它还没进 runningTurns（准备阶段不算 running），于是 `_qlive` 是 null，
           * 被记成「关窗口退出（清单上还有没做完的）」+ autoResume=false。
           * 下一个进程只续 autoResume=true 的，检查鱼就再没人管了 —— 断点还在，
           * 但它被当成「老账」，永远不会自动接上。主人看到的就是「有一个没续上」。
           *
           * 修法：**继承**。只要盘上原本就有一条 autoResume=true 的账（说明它本来就该续），
           * 这次退出再掐一次也仍然是「该续」—— 不会因为恰好卡在准备窗口里就降级成老账。
           */
          const _prev = (() => { try { return (listInterrupted() || []).find((x) => String(x && x.sessionId) === String(_qsid)) || null; } catch { return null; } })();
          const _shouldAuto = Boolean(_qlive) || Boolean(_prev && _prev.autoResume === true);
          markInterrupted({
            planned: true,   /* 【2026-11-16】这条提示不为「重启/退出」出现（见 resume.mjs 的 planned） */
            sessionId: _qsid,
            text: _qlive && _qlive.draft ? _qlive.draft.text : '',
            reason: _qlive ? '关窗口退出（这一轮还没跑完）' : '关窗口退出（清单上还有没做完的）',
            taskLine: lastUserLine(_qsid),
            openSteps: _qopen,
            /* 【2026-11-07】只有「正在跑被打断」才在开机时自动接着干；
             * 清单老账（人早就不在跑了）只记着，等主人手动点 —— 否则一次能拉起八个会话。
             * 【2026-11-16】再加上「原本就该续」这条继承（见上面那段）。 */
            autoResume: _shouldAuto,
            /* 【2026-11-15 修·连续重启只剩一个续上】退出记的账不许被「上一轮跑完的收尾」删掉 */
            locked: true,
          });
          diagLog('quit-resume:' + _qsid + ':' + _qopen.length, _qsid);
        }
      }
    } catch (e) { console.warn('[quit] 记续跑意图失败：', String(e?.message ?? e)); }
    /* 【2026-11-02 主人要求·修】这里原来干的是「有活没干完就置 __xyRelaunchOnQuit，
     *  让主进程退了之后自己爬起来」。主人手动退出却自己重开，就是这一行造成的：
     *  只要 resume.json 里还压着旧账（清单没做完），哪怕是他自己点了退出，
     *  程序也会偷偷 relaunch。而「重启后自动接着干」那套功能后来已经按主人要求删了，
     *  这个重开就只剩副作用 —— 所以整段拿掉。
     *  现在规矩很干脆：主人亲手退出 = 真退出，绝不自己爬起来。
     *  只有我调 /api/app/restart（带 byTool）时，才由那条路径自己处理重开。 */
    /* 【2026-12-06 加·退出前等它们真落完盘】
     *
     * 主人原话：「一切落盘机制都要求必须实时落盘，我不想看到手动停止，
     * 或退出重进后最新的那部分消息（包括工具调用消息等）没有落盘或没在界面上显示」。
     *
     * 原来这段 abort 完立刻就 `json(res,200)` 返回，主进程只再等 300ms 就 app.exit(0)。
     * 而 abort 只是「发个信号」—— 真正把这一轮接回历史、写会话、删草稿的是
     * 各轮自己的 finally，里面要 commitWireBack + saveSession（几百 KB 的会话文件）。
     * 300ms 内跑不完的部分就随进程一起消失：屏幕上刚才明明还在的工具卡，
     * 重进就没了。
     *
     * 现在：abort 之后**等 runningTurns 里这几条真的消失**（finally 会删）
     * 再返回，最多等 3 秒 —— 等不到也照样返回，绝不把退出卡死。
     * 所以下面主进程那 300ms 是从「已经落完盘」开始算的，不是从「刚发完信号」算的。
     */
    if (ids.length) {
      const _deadline = Date.now() + 3000;
      await new Promise((resolve) => {
        const tick = () => {
          let left = 0;
          try {
            for (const id of ids) if (runningTurns.has(String(id))) left++;
          } catch { left = 0; }
          if (!left || Date.now() > _deadline) return resolve();
          setTimeout(tick, 40);
        };
        tick();
      });
    }
    json(res, 200, { ok: true, count: ids.length, ids });
    return;
  }

  // 马上查一次：POST /api/update/check { force?: true }
  // 重启：只有桌面版（Electron）能自己重启，浏览器直开时给个明确的「不行」。
  // 注意：server.mjs 是子进程，它自己从来不是 Electron，所以不能拿
  // process.versions.electron 判断 —— 真正的判据是 electron/main.cjs 传下来的环境变量。
    // 临时诊断：把进程眼里的路径吐出来
  if (req.method === 'GET' && url.pathname === '/api/dbg/paths') {
    const out = { root: config.root, dataDir: config.dataDir, workspace: config.workspace, packaged: config.packaged, cwd: process.cwd(), desktop: process.env.XIAOYU_DESKTOP, mad: process.env.MINI_AGENT_DATA };
    try { const { scriptPath } = await import('./tts.mjs'); out.voice4 = scriptPath('voice4.py'); } catch(e) { out.err = String(e); }
    return json(res, 200, out);
  }
if (req.method === 'POST' && url.pathname === '/api/app/restart') {
    /* ══ 【2026-11-16 主人问「重启代码里是不是没有先落盘再退出重启」—— 确实没有】══
     *
     * 退出前先把在跑各轮手里还没落盘的东西补上：
     *   ① reg.draft —— 正文草稿是节流写的（1.5 秒 / 40 字），最后那一小段常常还没进盘；
     *   ② 会话本体 —— 内存里可能刚改过（工具组已接进 history 但没 saveSession）。
     *
     * 以前只有「崩溃兜底退出」走 crash-guard 的 onFatal 才补草稿，
     * 正常重启这条路一条都不补。检查鱼 23:14→23:39 那一段就是这么没的
     * （叠加另一条：续跑轮的 onEvent 根本没有任何落盘点）。
     *
     * 这里用同步写（saveDraft/saveSession 都是 writeFileSync），
     * 后面的 kill 不会抢在它前面。
     */
    try {
      for (const [_rid, _rt] of runningTurns) {
        const _d = _rt && _rt.draft;
        if (_d && String(_d.text || '').trim()) {
          try { saveDraft(_rid, { text: _d.text, reasoning: _d.reasoning || '', toolCalls: _d.tools || [], startedAt: _d.startedAt }); } catch {}
        }
        try { const _rs = sessions.get(_rid); if (_rs) saveSession(_rs); } catch {}
      }
    } catch {}
    /* 【2026-11-03 主人要求】功能页那一档管的是「续不续上」，不是「能不能重启」。
     *
     * 主人原话：「如果这个功能被关，那么就改为能自动重启但不能续上」。
     *
     * 所以这里**不拦重启**，只降级：
     *   功能开着 → 正常重启，退出前记 resume 意图，重启完自动接着干（原来那套）
     *   功能关着 → 照样能重启（否则新代码永远生效不了，只能靠主人手动双击），
     *              但不写 resume 意图，重启完就是个干净的冷启动。
     *
     * 真正堵死的是另一件事：用命令把进程杀掉（run_command 里的 Stop-Process /
     * taskkill 那些）—— 那不是重启，是退出，主进程没了谁也不会把它拉回来。
     * 那条路已经在 tools.mjs 里拦死了。
     */
    let _resumeAllowed = true;
    {
      let _gateBody = {};
      try { _gateBody = await body(req).catch(() => ({})); } catch { _gateBody = {}; }
      req.__xyBody = _gateBody;
      let _feats = null;
      try { _feats = getFeatures(); } catch { _feats = null; }
      const _gate = _feats?.features?.find((f) => f.id === 'selfRestart');
      _resumeAllowed = Boolean(_gate && _gate.enabled === true);
      if (!_resumeAllowed) console.log('[restart] 「自动重启续上」关着 → 照样重启，但不续上');
    }
    /**
     * 【2026-11-07 加·主人定的底线：有别 的会话在跑，重启得先问】
     *
     * 主人原话：「我加了底线是在有其他会话运行时重启得问主人」。
     *
     * 为什么要这道闸：重启会把**所有**正在跑的轮次一起掐断。虽然现在断点一个会话
     * 一条、起来能全部续上（见 resume.mjs），但被打断一次终归要重来一段，
     * 主人可能根本不希望这个时候重启。
     *
     * 所以这里**不自己重启**，回 409 让模型去问；主人点头后带 force:true 再来一次。
     * 判断「别的会话」时把当前这个会话排除掉 —— 她自己正跑着、自己要求重启，
     * 那不叫「别人在跑」。
     */
    try {
      const _force = Boolean(req.__xyBody && req.__xyBody.force);
      const _cur = String((req.__xyBody && req.__xyBody.sessionId) || '');
      if (!_force) {
        /* 【2026-11-08 修·僵尸登记卡死重启】把僵尸登记清掉再数。
         * 主人报过、我这次也撞上了：一条会话被关窗掐断后，runningTurns 里那条
         * 登记永远没人删 —— 从此任何会话想重启都被它挡着，可清掉它又只能靠重启，
         * 死锁。这里用跟 /api/running 完全相同的两条判据：
         *   ① t.ac.signal.aborted —— 那一轮早被停掉了，只是没人删登记
         *   ② liveLogs 里有记录且 done —— 已经跑完收尾了
         * 都不成立才当活着。绝不按「多久没动静」猜，免得把真在跑的误杀。 */
        try {
          for (const _sid of [...runningTurns.keys()]) {
            if (_sid === _cur) continue;
            let _dead = false;
            try {
              const _o = runningTurns.get(_sid);
              if (_o && _o.ac && _o.ac.signal && _o.ac.signal.aborted) _dead = true;
              const _lg = liveLogs.get(_sid);
              if (_lg && _lg.done) _dead = true;
            } catch {}
            if (_dead) {
              runningTurns.delete(_sid);
              console.log('[restart] 清掉僵尸登记：' + _sid);
            }
          }
        } catch {}
        const _others = [];
        for (const sid of runningTurns.keys()) {
          if (String(sid) === _cur) continue;
          _others.push(String(sid));
        }
        if (_others.length) {
          const _names = _others.map((sid) => {
            try { const s = getSession(sid); return String((s && s.title) || sid); } catch { return sid; }
          });
          console.log('[restart] 还有 ' + _others.length + ' 个会话在跑，先问主人：', _names.join('、'));
          return json(res, 409, {
            ok: false,
            needConfirm: true,
            busy: _names,
            error: '还有 ' + _others.length + ' 个会话正在跑（' + _names.join('、') + '），'
              + '现在重启会把它们全部掐断。**先问主人一句「现在要不要重启」**；'
              + '他说要，再带 force:true 调一次。别自己替他决定。',
          });
        }
      }
    } catch (e) { console.warn('[restart] 检查别的会话时出错（不影响重启）：', String(e?.message ?? e)); }

    if (process.env.XIAOYU_DESKTOP !== '1') {
      return json(res, 501, { ok: false, error: '这个窗口不是从桌面图标打开的，没法自己重启' });
    }

    /**
     * 【主动重启也要能续跑】
     *
     * 以前只有「进程崩了」才写 resume.json，主动重启这条路是不写的 ——
     * 所以重启之后虽然新代码生效了，可手上没干完的活没人接着做，
     * 主人还得自己再打一句「继续」。
     *
     * 现在重启前也记一笔。记的是【当前正在跑的那个会话 id】，
     * 不是「上一次聊过的会话」—— 所以绝不会串到别的会话去。
     * 只有真的有一轮在跑（runningTurns 里有它）才记，没在跑就不记，
     * 免得重启完莫名其妙自己开一轮。
     *
     * 【必须放在 json(res) 之前】：body(req) 要把请求体读完，
     * 而响应一发出去，这条连接就收尾了，再去读 body 是空的。
     */
    let _resumeSid = '';
    let _reqSid = '';
    let _b = {};
    try {
      _b = (req && req.__xyBody) ? req.__xyBody : await body(req).catch(() => ({}));
      _reqSid = String(_b?.sessionId || '');
      {
        /**
         * 【2026-11-12 加·同一个会话连着要求重启，第二次不许再杀一次】
         *
         * 主人报过「话说到一半突然停下、断点停在上一句」。查日志（diag.log 2026-11-12T08:3x）：
         *   16:35:14 quit → 记断点 → 16:35:15 重开 → 16:35:25 自动续跑 → 16:35:50 又被要求重启
         *   → 续跑正好跑到一半被掐 → [resume-fail] quit → 界面上留了个「断在上一句」。
         *
         * 根子：这条接口不挡「同一个会话自己在短时间内反复要求重启」。第一次杀完、新进程
         * 刚把上一轮续上，第二次的请求一到，续跑又被打断 —— 看上去就像我自己说着说着停了。
         *
         * 加一道闸：同一个会话 45 秒内已经发起过重启，就直接回 202，不杀任何东西。
         * 45 秒是「机器重启 + 续跑起步」那段时间的保守上限。
         */
        try {
          const _nowRs = Date.now();
          if (_reqSid) {
            const _last = __restartGuard.get(_reqSid) || 0;
            if (_nowRs - _last < 45000) {
              console.log('[restart] 同一会话 ' + Math.round((_nowRs - _last) / 1000) + ' 秒前刚重启过，这次不重复杀：' + _reqSid);
              return json(res, 202, {
                ok: true,
                skipped: true,
                reason: 'same-session-recent-restart',
                waitedMs: _nowRs - _last,
                note: '这个会话 ' + Math.round((_nowRs - _last) / 1000) + ' 秒前刚重启过，这次不再重启一次（免得把刚续上的那一轮又掐断）。',
              });
            }
            __restartGuard.set(_reqSid, _nowRs);
            if (__restartGuard.size > 200) {
              const _cut = _nowRs - 600000;
              for (const [k, v] of __restartGuard) if (v < _cut) __restartGuard.delete(k);
            }
          }
        } catch (e) { console.warn('[restart] 去重闸出错（不影响重启）：', String(e && e.message || e)); }
      }
      const _want = _reqSid;
      /**
       * 【认谁在跑，不认谁最后聊过】
       *
       * 前端点「重启」时不一定带 sessionId，所以这里兜底：
       * 只从 runningTurns 里找「此刻真有一轮在跑」的会话。
       * 绝不去翻 lastSessionId —— 那个是「最后聊过的」，
       * 用它就正好会犯主人担心的事：重启完跑到别的会话里去接着干。
       * runningTurns 里没有，就一条都不记，重启完安安静静。
       */
      /*
       * 【2026-11-01 主人报：重启后还得我自己发一句它才动】
       *
       * 原来这一整段只在「此刻真有一轮在跑」时才记续跑意图（下面 if (!_live) continue）。
       * 可主人让我重启，最常见的时机恰恰是**我刚把这一轮说完、正等他点重启** ——
       * 那一轮已经收尾、不在 runningTurns 里了，于是什么都没记，重启完就干等。
       *
       * 现在的规矩：
       *   · 在跑的那一轮       → 照旧记（半截话 + 清单），起来接着说完
       *   · 没在跑但清单没清完 → 也记（只记清单），起来接着做剩下的
       *   · 没在跑、清单也空   → 什么都不记，安静重启（别自作聪明乱起）
       */
        /*
         * 【2026-11-01 主人要：重启完自己接着做，别等我再发一句】
         *
         * 光看 runningTurns 不够 —— 最常见的重启时机恰恰是「这一轮已经说完，
         * 主人在等它重启」。那时候 runningTurns 是空的，一个候选都没有。
         * 所以再补一路：扫一遍会话清单，谁的 plan 上还有没打勾的，就把谁当候选。
         * 不翻 lastSessionId：它是「最后聊过的」，不代表还有活没干。
         */
        /**
         * 【2026-11-08 修·A 续上了、B 却被丢下】
         *
         * 主人问：「A 会话自动重启续上时，另一个正在运行中的 B 会话在自动重启后也会续上吗？」
         * 查下来答案是**不会**。原来这一行是：
         *     let _cands = _want ? [_want] : [...runningTurns.keys()];
         * 而前端那个「重启让它生效」按钮**一定会带 sessionId**（public/index.html:16910），
         * 于是 _want 永远有值 → 候选永远只有那一个 → 同时在跑的 B 连一条续跑意图都没记，
         * 重启完就静悄悄地停在那儿。
         *
         * 这跟 11-01「一次只续一个」是同一个形状的坑，只是那次修的是「不带 id 时」，
         * 没管「带了 id 时」。
         *
         * 现在：点重启的那个排最前面（优先续），**其余正在跑的一个不落跟在后面**。
         */
        let _cands = _want
          ? [_want, ...[...runningTurns.keys()].filter((x) => x !== _want)]
          : [...runningTurns.keys()];
        /* ══════════════════════════════════════════════════════════════
           【2026-11-14 主人报「干活鱼没续上」· 候选漏了一路】
           上面只收「重启那一刻还在 runningTurns 里的」。
           可有些会话是在**命令被掐断**之后就退出 running 的（最后一条是
           `[程序正在退出，命令被掐掉]` 的 tool 结果），重启时它已经不在跑，
           于是没进候选 —— 检查鱼/小白曦续上了，它被丢下（diag.log 的
           boot-resume-go 里只有两个 id 就是这回事）。
           现在把 resume.json 里**已经记下的**「有活没干完」也加进候选：
           那是上一次退出时最清楚的账，不该因为「现在没在跑」就丢掉。
           ══════════════════════════════════════════════════════════════ */
        try {
          for (const _it of listInterrupted()) {
            const _s = String((_it && _it.sessionId) || '');
            if (_s && _cands.indexOf(_s) < 0) _cands.push(_s);
          }
        } catch { /* 读不到就按老样子来，不影响其它候选 */ }
        if (!_want) {
          try {
              const _dir = join(config.dataDir, '.state', 'sessions');
              if (__diagExists(_dir)) {
              const _files = __diagReaddir(_dir).filter((f) => f.endsWith('.json'));
              // 按修改时间倒序，最近聊过的那几个先看
              const _sorted = _files
                .map((f) => { try { return { f, t: statSync(join(_dir, f)).mtimeMs }; } catch { return { f, t: 0 }; } })
                .sort((a, b) => b.t - a.t)
                .slice(0, 30);
              for (const { f } of _sorted) {
                const _sid2 = f.replace(/\.json$/, '');
                if (_cands.indexOf(_sid2) >= 0) continue;
                try {
                  /* 【2026-11-01 严检揪出来的真 bug：这里把 loadPlan 的返回值当成文本切了】
                     loadPlan(…) 返回的是对象 { goal, steps:[{id,text,status}] }（实测 typeof=object、steps=25 条），
                     不是 .txt 那种渲染文本。当字符串切出来的 _op 恒为空 → 一个候选都选不出来 →
                     重启完 resume.json 根本没写 → 主人看到的就是「还是得我自己发一句它才动」。
                     现在照对象读。 */
                  const _pp = loadPlan(_sid2);
                  const _psteps = (_pp && Array.isArray(_pp.steps)) ? _pp.steps : [];
                  const _op = _psteps.filter((x) => x && x.status !== 'done' && x.status !== 'skipped');
                  /* 只认最近活跃的那一个。
                     原因：老会话也带着没打勾的清单（整整 19 个），
                     全开会同时启动一批任务。只要最近那个。 */
                  if (_op.length) { _cands.push(_sid2); break; }
                } catch {}
              }
            }
          } catch {}
        }
      for (const _sid of new Set(_cands)) {
        const _live = runningTurns.get(_sid);
        /* 【2026-11-15 补】盘上如果已经压着这个会话的旧账（上一轮退出记的），看一眼：
         *  旧账带 autoResume:true 的（真在跑被打断），这次不许降级成不自动续。 */
        let _prevResume = null;
        try { _prevResume = peekInterrupted(_sid); } catch {}
        let _open = [];
        /** 【2026-11-06 修】_steps 原来在 try 里声明，出了 try 就取不到 —— 提到这里 */
        let _steps = [];
        /** 【2026-11-06 修·同一个坑】_p 也是 try 里声明的，出了 try 取不到 */
        let _p = null;
        /*
         * 【2026-11-01 这里我自己差点搞错，留个记号】
         *
         * loadPlan() 读的是 .state/plan/<id>.json，返回的是对象 { goal, steps:[{id,text,status}] }。
         * 旁边那个同名的 .txt 只是给人看的渲染版 —— 别拿它当判据，用 TXT 去切只会切出空数组。
         */
        try {
          _p = loadPlan(_sid);
          _steps = (_p && Array.isArray(_p.steps)) ? _p.steps : [];
          _open = _steps
            .filter((x) => x && x.status !== 'done' && x.status !== 'skipped')
            .map((x, n) => ({ n: (x.id != null ? x.id : n + 1), text: String(x.text || '').slice(0, 200) }));
        } catch {}
        // 没在跑、清单也清完了，但会话里说过话 → 照样记一笔断点。
        // 【2026-11-07 修】原来这里无条件 continue。干完活、清单清空、立刻重启，
        // 那一刻 runningTurns 空、_open 也空，于是断点一个字不写，起来就接不上。
        // 而这恰恰是最常见的重启时机 —— 下面那段「清单空了就用会话标题 +
        // 主人最后那句」的兜底，永远走不到。改成：有话说就记，彻底没话才跳过。
        if (!_live && !_open.length) {
          let _hadTalk = false;
          try { _hadTalk = Boolean(String(lastUserLine(_sid) || '').trim()); } catch { _hadTalk = false; }
          if (!_hadTalk) continue;
        }
        /* 【2026-11-03 主人要求】功能关着 → 照样重启，但不写续跑意图（干净冷启动） */
        if (!_resumeAllowed) continue;
        /* 【2026-11-06 加】把「总目标」和「已经定过的做法」算出来，一起写进断点。
         *  目标优先取清单上的 goal；清单常常是空的，那就拿「会话标题｜主人最后那句」顶上 ——
         *  标题本来就是主人那句话的浓缩，两句拼起来足够让醒来的我知道在干什么。 */
        let _goal = String((_p && _p.goal) || '').trim();
        if (!_goal) {
          try {
            const _sess = getSession(_sid);
            const _t = String((_sess && _sess.title) || '').trim();
            const _u = String(lastUserLine(_sid) || '').trim();
            _goal = (_t && _u && _t !== _u) ? (_t + '｜' + _u) : (_t || _u || '');
          } catch { /* 取不到就留空，宁可少一段也不带崩重启 */ }
        }
        _goal = _goal.slice(0, 300);
        /* 决定从哪来：清单里已经打勾的步骤 = 已经做完的决定。
         * 不去猜、不去总结 —— 只抄事实，抄错了比不抄更糟。 */
        const _decisions = _steps
          .filter((x) => x && (x.status === 'done' || x.status === 'skipped'))
          .map((x) => String(x.text || '').slice(0, 160))
          .filter(Boolean)
          .slice(-6);
        markInterrupted({
          planned: true,   /* 【2026-11-16】这条提示不为「重启/退出」出现（见 resume.mjs 的 planned） */
          sessionId: _sid,
          text: _live && _live.draft ? _live.draft.text : '',
          reason: _live
            ? '主人让它重启（重启前这一轮还没跑完）'
            : '主人让它重启（这一轮已说完，清单上还有没做完的）',
          taskLine: lastUserLine(_sid),
          openSteps: _open,
          /* 【2026-11-12 修·接手「检查鱼」查到一半的活：重启后没有续上（真凶之一）】
           *  这里原来**不带 autoResume** —— 而开机自续只挑 autoResume===true 的续
           *  （server.mjs boot 那段：filter(x => x.autoResume === true)）。
           *  于是 /api/app/restart 记的每一条都被当成「清单老账」跳过，
           *  日志只会说「没有需要自动续的」—— 重启完一片安静，正是主人报的现象。
           *  规矩跟退出那条路（/api/app/quitting）对齐：真的在跑被打断 → 自动续；
           *  只是清单有剩（人早不在跑）→ 只记账，等主人手动点。
           *  【2026-11-15 补】上一轮退出记的账（locked + autoResume:true）还在盘上、
           *  这一轮还没来得及续（开机 8 秒内又要求重启）—— 不许把它降级成不自动续。 */
          autoResume: Boolean(_live) || Boolean((_prevResume && _prevResume.autoResume === true)),
          /* 【2026-11-15 修·连续重启只剩一个续上（跟退出路径同款）】
           *  记账之后 200ms 进程就退了；这个窗口里如果恰好有一轮正常收尾，
           *  它的 finally 会调 dropInterrupted(自己) —— 把刚记好的账顺手抹掉。
           *  盖 locked 让收尾清不动它，只有续跑真的成功（force）才清。 */
          locked: true,
          /* 【2026-11-06 加·5 段式交接】
           *  原来只记「断在哪、还剩哪几步」—— 醒来知道接着干，但不知道**为什么干**、
           *  也**已经定过什么主意**，于是要么把做过的重做一遍，要么拐到别的方向去。
           *  workbuddy 的 session-continuity 把交接写成 5 段：目标/决定/规则/状态/下一步。
           *  规则（主人原话）本来就在系统提示里，这里只补「目标」和「决定」。 */
          goal: _goal,
          decisions: _decisions,
        });
        /* 【2026-11-15 修·A 续上了、B 又被丢下（主人报的问题 6 根因）】
         *  这个循环末尾原来有一个 break —— 标完第一个候选（通常就是点重启的那个
         *  会话）就跳出去了，_cands 里排在后面的正在跑的 B 会话一条账都没记上。
         *  重启完 resume.json 里只有 A，B 就静悄悄停在那儿 —— 正是
         *  「A 会话运行重启代码重启后会续上，另一个同样在工作中被重启的会话不会续上」。
         *  现在：每个候选都记，_resumeSid 只认第一个处理成的（点重启的那个排最前）。 */
        if (!_resumeSid) _resumeSid = _sid;
      }
    } catch (e) {
      console.warn('[restart] 记续跑意图失败（不影响重启）：', String(e?.message ?? e));
    }
    /* 【2026-11-02 主人要求】
     *  原话：「重启后让我自动发一句：重启了」，并且
     *  「必须是你手动调用工具自动重启才会这样，而不是我手动关掉你你还会自动重启」。
     *
     *  所以这件事只写在这里 —— /api/app/restart 只有我自己调工具喊得到。
     *  主人关窗口/托盘退出走的是 electron 那条路，不经过这里，天然不会触发。
     */
    let _tellWho = '';
    try {
      /* 【2026-11-02 主人报「重启了没被叫醒」的真凶】
       *  原来只认 _resumeSid 或「此刻恰好只有一个在跑」。
       *  可最常见的重启时机是：我这一轮刚说完、清单也全打勾了 ——
       *  那两个来源全是空的，_tellWho 就成了空串，标记根本没写。
       *  兜底补一路：请求体里带了 sessionId 就用它（tools.mjs 的重启工具会带）。 */
      _tellWho = String(_resumeSid || _reqSid || (runningTurns.size === 1 ? [...runningTurns.keys()][0] : '') || '');
    } catch {}
    /* 【只有我调工具喊的重启才自动说一句】
     *  主人点界面上的「重启」按钮、或者自己关窗口，都不该触发 ——
     *  请求体里带 byTool:true 才算数（tools.mjs 的重启工具会带）。
     */
    let _byTool = false;
    try {
      _byTool = String(_b?.byTool) === 'true' || _b?.byTool === true;
    } catch {}
    if (_tellWho && _byTool) {
      try {
        __diagMkdir(join(config.dataDir, '.state'), { recursive: true });
        writeFileAtomic(join(config.dataDir, '.state', 'after-restart.json'), JSON.stringify({ sessionId: _tellWho, at: Date.now() }));
      } catch (e) {
        console.warn('[restart] 记「重启后说一句」失败（不影响重启）：', String(e?.message ?? e));
      }
    }
    json(res, 200, { ok: true });
    // 回完再退，让界面收到回执。退出码 75 = 「我要重启」，electron/main.cjs 会认。
    /**
     * 【重启只能由主进程做，服务端自己 exit 等于整个程序退出】
     *
     * 服务端是被 electron/main.cjs 用 await import() 加载进【主进程】里跑的
     * （8788 端口归 小鱼Agent.exe 自己，不是独立 node 进程，实测对得上）。
     * 所以这里一 process.exit，死的是整个 Electron —— 主进程里那段
     * 「收到 75 就重起服务」的代码根本来不及跑（进程都没了）。
     * 这就是主人看到的「重启 = 退出，还得手动双击」。
     *
     * 现在改为喊主进程去 app.relaunch()（系统级「退出后重开」）+ app.exit(0)。
     */
    setTimeout(() => {
      const relaunch = globalThis.__xiaoyuRelaunch;
      if (typeof relaunch === 'function') {
        try { relaunch(); return; } catch (e) { console.warn('[restart] 喊主进程重启失败：', String(e?.message ?? e)); }
      }
      console.warn('[restart] 没有主进程可喊，只能自退');
      try { emitExit(75); } catch {}
      process.exit(75);
    }, 200);
    return;
  }

  // force 默认 true —— 人主动点的，就别管那个「失败后歇 6 小时」的节流了
  if (req.method === 'POST' && url.pathname === '/api/update/check') {
    const bodyJson = await body(req).catch(() => null);
    const force = bodyJson?.force !== false;
    const r = await quickCheck({ force });
    return json(res, 200, { ok: true, ...r });
  }

  /**
   * 装新版：POST /api/update/install
   *
   * 只在「安装包已经下好、校验过」时才动。做的事：
   *   1. 生成一个脱钩的 .cmd：等本进程退出 → 跑安装包 /S → 装完把程序拉起来
   *   2. 回 200
   *   3. 250ms 后 app.relaunch()? 不要 —— 这里必须**真退出**，不然文件被占用装不上。
   *      所以用 globalThis.__xiaoyuQuitForInstall()（主进程里注册，app.exit(0) 不重启），
   *      没有就自己 process.exit(0)。
   *
   * 为什么不直接在这里 spawn 安装包：NSIS 覆盖安装要求目标程序已退出，我们还活着会撞
   * 「文件被占用」。所以必须让 .cmd 等着我们死。
   */
  if (req.method === 'POST' && url.pathname === '/api/update/install') {
    const bodyJson = await body(req).catch(() => null);
    const info = lastUpdateInfo();
    if (!info || info.status !== 'ready' || !info.file) {
      return json(res, 400, { ok: false, error: '现在没有下好的新版安装包' });
    }
    const running = runningTurns.size;
    if (running > 0) {
      // 装完会重启，正在跑的那一轮会被掐断。宁可让人多等一会儿，也不替他决定。
      return json(res, 409, { ok: false, error: `还有 ${running} 个会话在跑，等它们跑完再装` });
    }
    /* 【2026-11-03 回归打脸】_t_update_flow 走到这条会真装新版，把跑着的程序自己弄退。
       * 验收要能「走到这一步但不真装」，所以给个 dryRun：只回话，不落脚本、不退出。 */
      if (bodyJson && bodyJson.dryRun === true) {
        return json(res, 200, { ok: true, dry: true, file: info.file, size: Number(info.size) || 0 });
      }
      const appExe = String(process.env.XIAOYU_APP_EXE || process.execPath || '');
    const r = spawnSilentInstall({ file: info.file, kind: info.kind || 'setup', appExe, pid: process.pid });
    if (!r.ok) return json(res, 500, { ok: false, error: r.error || '起不来安装脚本' });
    console.log('[update] 安装脚本已起，程序马上退出交给它装：', r.script);
    json(res, 200, { ok: true, script: r.script, size: info.size || 0 });
    setTimeout(() => {
      const quit = globalThis.__xiaoyuQuitForInstall;
      if (typeof quit === 'function') {
        try { quit(); return; } catch (e) { console.warn('[update] 喊主进程退出失败：', String(e?.message ?? e)); }
      }
      try { emitExit(0); } catch {}
      process.exit(0);
    }, 300);
    return;
  }

  /** 不装了：POST /api/update/dismiss → 把下好的包删掉、状态清掉（下次不再提示这一版） */
  if (req.method === 'POST' && url.pathname === '/api/update/dismiss') {
    const info = lastUpdateInfo();
    if (info && info.status === 'ready') {
      dropInstaller(info.file);
      try {
        writeFileAtomic(
          join(config.dataDir, '.state', 'update.json'),
          JSON.stringify({ at: Date.now(), status: 'dismissed', from: info.from, to: info.to }, null, 2),
        );
      } catch {}
    }
    return json(res, 200, { ok: true });
  }
  // 下载整包：GET /api/backup/export
  if (req.method === 'GET' && url.pathname === '/api/backup/export') {
    const payload = buildBackup();
    if (!payload.count) return json(res, 404, { error: '没有可备份的数据' });
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    const filename = `小鱼Agent-数据备份-${stamp()}.json`;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(buf.length),
      'Content-Disposition': `attachment; filename="xiaoyu-backup-${stamp()}.json"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
    });
    return res.end(buf);
  }
  // 恢复：POST /api/backup/restore  { data: <包内容，对象或字符串>, mode: 'merge' | 'replace' }
  if (req.method === 'POST' && url.pathname === '/api/backup/restore') {
    const bodyJson = await body(req).catch(() => null);
    if (!bodyJson) return json(res, 400, { error: '请求体不是合法 JSON' });
    const mode = bodyJson.mode === 'replace' ? 'replace' : 'merge';
    try {
      const out = restoreBackup(bodyJson.data, { mode });
      return json(res, 200, out);
    } catch (e) {
      return json(res, e.status || 500, { error: e.message || '恢复失败' });
    }
  }

  // ---- 会话日志（.zip）------------------------------------------------------
  // GET /api/sessions/log?id=xxx  → 把这个会话的原始记录 + 附件打成压缩包下载
  //
  // 跟上面那个 /api/sessions/export 不是一回事：
  //   export 给的是「能再导进来」的 JSON；log 给的是「能拿去看、拿去查」的压缩包，
  //   消息一条不删（系统提示、隐藏的开场轮都在），附带的图片文件也一并塞进去。
  // 同一条路也认 HEAD：前端点「下载日志」时先探一下，好提前把错误摆出来
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/sessions/log') {
    const id = url.searchParams.get('id') || getLastSessionId() || '';
    const s = id ? getSession(id) : null;
    if (!s) return json(res, 404, { error: '找不到这个会话' });
    try {
      const out = buildSessionLog(s);
      if (!out.ok) return json(res, 400, { error: out.error });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': String(out.bytes),
        'Content-Disposition': `attachment; filename="xiaoyu-session-log.zip"; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
        'Cache-Control': 'no-store',
      });
      return res.end(req.method === 'HEAD' ? undefined : out.buffer);
    } catch (e) {
      return json(res, 500, { error: '打包失败：' + (e && e.message ? e.message : e) });
    }
  }

  // ---- 会话导入 / 导出 -----------------------------------------------------
  // 导出单会话：GET /api/sessions/export?id=xxx  → 直接当文件下载
  // 导出全部：  GET /api/sessions/export?all=1   → 整包
  if (req.method === 'GET' && url.pathname === '/api/sessions/export') {
    const wantAll = url.searchParams.get('all') === '1';
    let payload;
    let filename;
    if (wantAll) {
      payload = exportAllSessions();
      filename = `小鱼Agent-全部会话-${stamp()}.json`;
      if (!payload.sessions.length) return json(res, 404, { error: '一个会话都没有' });
    } else {
      const id = url.searchParams.get('id') || '';
      payload = exportSession(id);
      if (!payload) return json(res, 404, { error: '找不到这个会话' });
      const safe = payload.session.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || '会话';
      filename = `小鱼Agent-${safe}-${stamp()}.json`;
    }
    const buf = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(buf.length),
      // 中文文件名走 filename* （RFC 5987），别用裸 filename，Windows 下载会变乱码
      'Content-Disposition': `attachment; filename="xiaoyu-session-${stamp()}.json"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
    });
    return res.end(buf);
  }

  // ---- 会话导出成 txt（给人读的聊天记录）------------------------------------
  // GET /api/sessions/export-txt?id=xxx  → 直接当 .txt 下载
  //
  // 跟下面那个 export 的区别：
  //   export 给 JSON，是为了**再导回来**（备份）；
  //   export-txt 给纯文本，是为了**看**：主人想留个档、发给别人、或者拿去搜。
  //
  // 可选参数：
  //   system=1      连系统提示词一起导（默认不导 —— 那是几万字的规则，会糊在开头）
  //   notools=1     不写工具调用（前端「导出txt」固定带这个 —— 主人只要聊天记录）
  //   toolchars=N   每条工具结果最多留多少字（默认 240）
  //
  // 注意：工具调用是**默认不写**的。主人 2026-10-27 明确要求「只导出聊天记录，
  // 不导出工具调用」——纯文本是给人读的，工具那一堆命令和输出混在中间只会碍事。
  // 真要看工具细节，另走 /api/sessions/log（zip，原始记录全在里面）。
  if (req.method === 'GET' && url.pathname === '/api/sessions/export-txt') {
    const id = url.searchParams.get('id') || getLastSessionId() || '';
    const s = id ? getSession(id) : null;
    if (!s) return json(res, 404, { error: '找不到这个会话' });
    let text;
    try {
      text = sessionToText(s, {
        withSystem: url.searchParams.get('system') === '1',
        withTools: url.searchParams.get('withtools') === '1',
        toolChars: url.searchParams.get('toolchars') || undefined,
        version: localVersion(),
      });
    } catch (e) {
      return json(res, 500, { error: '导出失败：' + (e && e.message ? e.message : e) });
    }
    const buf = Buffer.from(text, 'utf8');
    const name = txtFilenameOf(s, stamp());
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': String(buf.length),
      // 中文文件名走 filename*（RFC 5987），别用裸 filename，Windows 下载会变乱码
      'Content-Disposition': `attachment; filename="xiaoyu-session-${stamp()}.txt"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    });
    return res.end(buf);
  }

  // 导入：POST /api/sessions/import  { data: <导出文件的内容，对象或字符串> }
  if (req.method === 'POST' && url.pathname === '/api/sessions/import') {
    const bodyJson = await body(req).catch(() => null);
    if (!bodyJson) return json(res, 400, { error: '请求体不是合法 JSON' });
    let raw = bodyJson.data;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch {
        return json(res, 400, { error: '文件内容不是合法 JSON' });
      }
    }
    const drafts = parseImport(raw);
    if (!drafts.length) return json(res, 400, { error: '里面没有能用的会话（要么没消息，要么格式不对）' });
    const made = importSessions(drafts);
    if (!made.length) return json(res, 500, { error: '写文件失败，一个都没导进来' });
    /* 【2026-12-30 主人钦定·模型页只定新建】导入的会话和新建同待遇：出生当刻把生效的
     * 默认聊天模型钉进它的覆盖，之后只认左上角。钉不上（只有 .env）就跳过。 */
    try {
      const _act = activeEndpoint();
      if (_act && _act.id && _act.source === 'user') {
        for (const _m of made) { try { setOverride(_m.id, { modelId: _act.id }); } catch {} }
      }
    } catch {}
    return json(res, 200, { ok: true, imported: made, count: made.length });
  }

  if (req.method === 'POST' && url.pathname === '/api/chat') {
    let payload;
    try {
      payload = await body(req);
    } catch {
      return json(res, 400, { error: 'invalid JSON body' });
    }
    const { sessionId = 'default', message = '', resume = false } = payload;
    const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
    // 这个会话已经在跑就别再起一轮：两轮同时改同一个 messages 数组，改一句话也会打架。
    // 注意判断要用「这里的 sessionId」——别处的接口用的是 id 变量，名字不一样。
    /* 【#832】只有 settled===true 才允许清锁接管；aborted 只代表请求过停止，旧工具可能还在跑。
     * 停止后紧接着发新消息：先等旧轮收尾（≤3s），锁释放后走正常 /api/chat 新轮；
     * 超过 3s 的顽固工具未退时，把话入 inbox 落盘（不直推 user 进工具组中间），
     * 挂 reg.afterStopAutoRun 由旧轮 finally 收尾并释放锁后自动起 startQueuedTurn 接续。 */
    if (runningTurns.has(sessionId)) {
      const _st = runningTurns.get(sessionId);
      if (_st && _st.settled === true) {
        try { releaseTurnRegistration(runningTurns, sessionId, _st); } catch {}
      } else if (_st && _st.ac && _st.ac.signal && _st.ac.signal.aborted && !_st.settled) {
        diagLog('chat-wait-stop-settle', 'session=' + sessionId + '（旧轮 aborted 未 settled，等收尾不抢锁）');
        try {
          await Promise.race([
            Promise.resolve(_st.done).catch(() => {}),
            new Promise((r) => setTimeout(r, 3000)),
          ]);
        } catch {}
        const _cur = runningTurns.get(sessionId);
        if (!_cur || (_cur && _cur.settled === true)) {
          if (_cur) { try { releaseTurnRegistration(runningTurns, sessionId, _cur); } catch {} }
        } else if (_cur === _st) {
          if (!resume && (String(message).trim() || attachments.length)) {
            try {
              const __meQ = (() => { try { return currentIdentity(sessionId); } catch { return null; } })();
              const _attQ = attachments.map((a) => ({ path: String(a.path), name: String(a.name || ''), kind: String(a.kind || '') }));
              steer(sessionId, message, Object.assign(
                _attQ.length ? { attachments: _attQ } : {},
                __meQ && __meQ.name ? { who: String(__meQ.name), whoId: String(__meQ.id || '') } : {},
              ));
              for (const _ex of (Array.isArray(payload.extraMessages) ? payload.extraMessages : [])) {
                if (_ex && String(_ex.text || '').trim()) {
                  steer(sessionId, String(_ex.text), { attachments: Array.isArray(_ex.attachments) ? _ex.attachments : [] });
                }
              }
              _cur.afterStopAutoRun = true;
              try {
                const lvQ = liveLogs.get(sessionId);
                if (lvQ) {
                  lvQ.done = false;
                  lvQ.pendingNext = true;
                  const _steerEv = {
                    type: 'steer', text: String(message || ''), ts: Date.now(), at: Date.now(),
                    ...(__meQ && __meQ.name ? { who: String(__meQ.name), whoId: String(__meQ.id || '') } : {}),
                    ...(_attQ.length ? { atts: _attQ } : {}),
                  };
                  lvQ.rev = (typeof lvQ.rev === 'number' ? lvQ.rev : 0) + 1;
                  _steerEv.rev = lvQ.rev;
                  if (!Array.isArray(lvQ.items)) lvQ.items = [];
                  if (Array.isArray(lvQ.events) && lvQ.events.length < LIVE_MAX_EVENTS) {
                    _steerEv.seq = lvQ.events.length;
                    lvQ.events.push(_steerEv);
                  }
                  appendLiveItem(lvQ.items, _steerEv);
                }
              } catch {}
              diagLog('chat-queued-after-stop', 'session=' + sessionId + ' pending=' + inboxCount(sessionId));
            } catch (e) {
              return json(res, 500, { error: '排队失败：' + String(e?.message ?? e) });
            }
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no',
            });
            try {
              res.write(`data: ${JSON.stringify({ type: 'steer', count: 1 })}\n\n`);
              res.write(`data: ${JSON.stringify({ type: 'done', queued: true, aside: true, turnTexts: [] })}\n\n`);
            } catch {}
            return res.end();
          }
          return json(res, 409, { error: '上一轮正在停止收尾，请稍后再发' });
        } else {
          return json(res, 409, { error: '这个会话还在跑，等它跑完（或者点停止）再发' });
        }
      } else {
        return json(res, 409, { error: '这个会话还在跑，等它跑完（或者点停止）再发' });
      }
    }
    // 允许「只发附件、不打字」
    if (!resume && !String(message).trim() && !attachments.length) {
      return json(res, 400, { error: 'empty message' });
    }
    const ep = activeEndpoint();
    if (!ep.apiKey) {
      return json(res, 400, { error: '还没配置模型：打开顶部「模型」按钮，填一份 API Key' });
    }

    if (!isSessionId(sessionId)) return json(res, 400, { error: 'bad sessionId' });

    /**
     * 【主动找我 · 主人真回来了】把「她不说话我连叫了几次」清零。
     *
     * 不清零的后果：叫满 7 次没人理就停手（这是对的），可主人明明回来了、
     * 只是那 7 次恰好他不在，之后她就永远不再主动开口 —— 一次误伤管一辈子。
     * 所以只要主人真发了一句，这里就归零。
     */
    try { noteReplied(sessionId); } catch {}
    /* 【2026-11-16 晚】主人亲自发话 = 人工接管，自动续工计数清零重新算 */
    try { autoContinueBook.delete(sessionId); } catch {}
    /* 【2026-12-28】主人亲自发话 = 新一轮指令，持续模式的自动跟进链条从零重算 */
    try { if (!resume) persistResetChain(sessionId); } catch {}

    /**
     * 「小鱼」按钮禁用着 = 她不在这个屋。
     *
     * 主人原话：禁用之后小鱼接下来不会再接收到该会话后续的任何消息
     * （看不到主人或小鲸说的话，记忆里也不会存在）。
     *
     * 所以这里当场就把这一轮挡掉：不拼系统提示、不读记忆、不落记忆、不调模型。
     * 为什么不自己也回一句「我被禁用了」——那句话本身就是「接收到了」，
     * 而且主人要的是安静的扬声器，不是一个被拔掉电源还在嘟囔的东西。
     * 会话历史里照样留着主人这句话（那是主人自己说的，不是给她的），
     * 小鲸那边也照常看得见（见下面 whaleOn 那一段，who 的判断不受这里影响）。
     */
    /** 小鱼不在时，群聊那一趟也要把事件写进 live，界面才看得见自建卡说的话 */
    let live0ForMates = null;
    /* 【2026-11-09 修·关掉小鱼、开小白曦，说话没回应】
     * 主人报的：关小鱼 / 开小白曦，发一句只有 done + fish_off，零回复。
     * 实测四种配置，凡小鱼关掉都 text=0。
     *
     * 病根就是下面这个 early return：它把「小鱼不在」当成「这一轮没人干活」，
     * 直接收口，只留小鲸补一句 + runMateRound 群聊接话。
     * 可新口径里小鱼只是【屋里的人】之一，主智能体 = 从上往下第一个开着的；
     * 关掉她，小白曦就成了主智能体，**应该走完整主流程 runAgent**
     * （有工具、能派活、完整回复），而不是被塞进「别人补一句」那条旁支。
     * 更糟的是我上一版把 runMateRound 的名单改成 activeAgentIds().slice(1)，
     * 此时名单只有 [小白曦]，slice(1) 为空 —— 连补一句的人都没有，彻底静默。
     *
     * 现在：只有**一个启用者都不剩**才走这条「屋里没人应」的收口支线。 */
    const _aliveForTurn = activeAgentIds(sessionId, (id) => mateSwitchOn(id, sessionId));
    if (!resume && !fishOn(sessionId) && _aliveForTurn.length === 0) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      try {
        /**
         * 【2026-10-28 实测补：这条 SSE 也得收尾】
         *
         * 端到端测出来的：小鱼关着时说一句话，前端收到的事件只有 `["fish_off"]` ——
         * 没有 done。前端 fish_off 之后只是「不报错、去 live 里捞她的话」，
         * 不等于这一轮结束了。主人看到的是转圈转到她自己说完为止，
         * 她若这一趟决定不出声（闸A/闸2/闸B 拦下），那个圈就永远停不下来。
         *
         * 顺序跟前面对齐：先 done 收口，再 fish_off 说明「不是我答的」。
         * aside 必须给 —— done 那条路上有对账、挂重发按钮、算钱一堆事，
         * 这一轮我一个字都没说，那些都不该跑，只要「不再转圈」这一件事。
         */
        res.write(`data: ${JSON.stringify({ type: 'done', aside: true })}\n\n`);
        /**
         * 【2026-11-02 两把钥匙都关着，得让主人知道「不是坏了」】
         *
         * 主人报：「小鱼按钮关闭后我发消息她没有回复」。两个开关都关着的时候，
         * 这一轮确实谁都不该开口 —— 但界面只剩自己那条消息，看着像程序死了。
         * fish_off 已经告诉前端「不是我答的」，这里再补一句「屋里这会儿没人应」，
         * 让前端能给一句人话的提示，而不是静悄悄地什么都不发生。
         */
        let nobodyHere = false;
        try {
          /* 小鲸不在 ≠ 屋里没人：自建卡开着也算有人（2026-11-01 主人报） */
          nobodyHere = !whaleOn(sessionId) && !anyMateOn(sessionId);
        } catch { nobodyHere = true; }
        res.write(`data: ${JSON.stringify({ type: 'fish_off', nobodyHome: nobodyHere })}\n\n`);
      } catch {}
      /**
       * 【小鱼不在屋，不代表小鲸也听不见】
       *
       * 以前这里直接 res.end() 就 return 了，小鲸那句调用写在主流程末尾，
       * 根本走不到 —— 主人把小鱼一关、只开小鲸，说半天她一句话没有。
       *
       * 现在在这儿就把主人这句给她，让她照常判断要不要接。
       * 她那句话走她自己的通道推出去，不指望这条已经关掉的 SSE。
       *
       * 【2026-11-03 主人第三报：她答了两遍，而且两遍口径还不一致】
       *
       * 她在这一支里被叫起来时，读的是 `getSession(sessionId)` 现取的那份会话。
       * 上面注释里写的那个「孤儿」就是它：小鱼那条路开跑就把它换成了新对象，
       * 这一份还停在「主人这句话刚落地」——于是她说第一遍时觉得「屋里只有她」。
       * 而小鱼那条路走到收尾的群聊段，第二次读到的已经是带着小鱼回复的历史，
       * 于是又喊她一遍，这一次她说「小鱼也在」。
       * 主人看到的就是「她答了两轮，前后还不一致」。
       *
       * 两道锁，跟群聊段那个 whaleSpokeThisTurn 配套：
       *   · 这一支叫过她 → 收尾的群聊段不会再喊她（第一道锁在群聊段里）；
       *   · 这一支自己只该叫一次，别被别的通道再叫第二遍。
       */
      /**
       * 【主人说的话必须落地】—— 2026-10-27 修
       *
       * 上面那段注释写着「会话历史里照样留着主人这句话」，
       * 但代码里根本没有 push 也没有 saveSession。
       * 表现：小鱼一关，主人说的话全不进历史，重启后只剩小鲸的回答。
       *
       * 顺序很重要：先落盘、再叫小鲸。
       * 否则她那一轮的收尾会拿着自己那份 session 存盘，
       * 把主人这句话抹掉。
       */
      // 主人这句必须先落盘，再叫小鲸（见 saveUserMessage 注释）
      saveUserMessage(sessionId, message, attachments);
        // 【2026-11-01】live0 以前建在「小鲸开着」那个 if 里面 ——
        // 小鲸一关，自建卡说出来的话就没地方推，界面上一个字都看不见。
        // 现在无条件建，谁在屋里谁都能用这一份事件流。
        const live0 = { sessionId, events: [], startedAt: Date.now(), done: false };
        liveLogs.set(sessionId, live0);
        live0ForMates = live0;
        const send0 = (ev) => {
          /**
           * 【2026-11-08 修·「正常运行一直计数」的真凶】
           *
           * 主人：「为什么正常运行了一直在计数，而且计数是从当前轮总用时多久来的」。
           *
           * 因为这里 push 事件时**没带 at** —— 而 /api/running 算 idleMs 靠
           * 「往前找最近一个带 at 的事件」。一条都找不到就退回 startedAt，
           * 于是 idleMs 恒等于「这一轮跑了多久」，90 秒一到就误报「没有回音」。
           * （同一个坑 11-07 在小鲸那条上踩过，当时只补了注释，主路径漏了。）
           *
           * 现在补上 at：idleMs 才是真正的「距上一次有动静」。
           */
          try {
            if (live0.events.length < LIVE_MAX_EVENTS) {
              live0.events.push({ ...ev, at: (ev && ev.at) || Date.now() });
            } else if (!live0.__capNoticed) {
              /* 【2026-11-10 D5·封顶可感知】第一次封顶推一条 notice，之后才静默丢弃 */
              live0.__capNoticed = true;
              live0.events.push({ type: 'text', notice: true, text: LIVE_CAP_NOTICE_TEXT, at: Date.now() });
              ev = { type: 'text', notice: true, text: LIVE_CAP_NOTICE_TEXT };
            } else {
              return; // 已经提醒过了：后续事件连 SSE 都不再发，别把连接刷爆
            }
          } catch {}
          /**
           * 【2026-11-01 主人报「关掉小鱼后小鲸不说话」】
           *
           * 她其实说了 —— 会话文件里有她那条，live 里也有她一个字一个字吐出来的流。
           * 但这里只往 live 里塞，一个 res.write 都没有：这条 SSE 只发出了 done/fish_off，
           * 前端当场当然什么都画不出来，主人以为她没吭声。
           * 现在两句都做：live 留着（切回来补拉用），SSE 也写出去（当场就看得见）。
           */
          try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {}
        };
        try {
        const sessForWhale = getSession(sessionId);
        const said = String(message || '').trim();
        /* 【2026-11-12 修·主人问「为什么她又停了」，几秒内冒出一大堆（旁白腔）假装干活的汇报】
         * 这条老路是「小鱼关着 + 屋里没别人 → 让小鲸以旁白身份答一句」。可小鲸要是
         * 本来就在屋里开着（她就是干活的人），这个问题该由**正常的轮**来答 ——
         * 带真工具、真查证。旁白这条路抢先答，她手上没有当轮的活儿可干，
         * 模型就把自己「演」成查过了：35 段（去查日志）（看到关键了）全是编的，
         * 一条 tool_calls 都没有（smwc7bg8fo4ky #664 实锤）。
         * 所以：她在屋里开着 → 这条旁白路让位，让正常轮来答。 */
        const __whaleAliveInRoom = (() => {
          try {
            const ids = activeAgentIds(sessionId, (id) => mateSwitchOn(id, sessionId)) || [];
            return ids.map(String).includes(AGENT_XIAOJING);
          } catch { return false; }
        })();
        /**
         * 【2026-11-17 修·主人报「禁用小鲸只留鲸鱼娘，说话时还是小鲸在回复」】
         *
         * 原来这里判的是 `whaleOn(sessionId) && !__whaleAliveInRoom`：
         *   · whaleOn = 小鱼自己的那本「小鲸功能开没开」
         *   · __whaleAliveInRoom = 「屋里的人」那张牌开没开
         * 这是**两套独立状态**。主人的场景里她只在屋里那张牌上关了鲸 ——
         * 牌子关着 → 走不进正常轮；可 whaleOn 要是还开着 → 这条「旁白路」就抢答了。
         * 于是屏幕上出现的还是小鲸，鲸鱼娘一个字没说。
         *
         * 现在：**屋里那张牌是唯一判据**。牌子关着，这条旁白路一步都不许走；
         * 牌子开着说明她在屋里，那更该走正常轮（下面那句 guard 已经管着）。
         * 顺手把 whaleOn 只留作「她这个功能有没有被主人彻底关掉」的额外保险。
         */
        const __whaleEnabledByCard = (() => {
          try { return isGroupMemberEnabled(AGENT_XIAOJING, sessionId); } catch { return false; }
        })();
        if (sessForWhale && said && __whaleEnabledByCard && whaleOn(sessionId) && !__whaleAliveInRoom) {
          /**
           * 【这句是冲她说的】—— 2026-10-27 修
           *
           * 主人报：「为什么我和小鲸说话她总以为我在和小鱼说话？」
           *
           * 判「这句冲谁」的铁规矩在下面主流程：
           * 但小鱼被关掉时，请求在本分支就 return 了，根本走不到那一行。
           * 而这里又没传 speaksToHer，于是吃了默认值 false ——
           * 她怕不是猜错，是根本没被告知过真相。
           *
           * 小鱼不在屋，这句本来就是冲她说的 —— 直接给 true。
           */
          await whaleMaybeReply({ session: sessForWhale, userText: said, speaksToHer: true, send: send0, sessionId, live: live0,
            /**
             * 【小鱼关着的时候，「默认冲小鱼」这条规矩就作废了】—— 2026-10-27 修
             *
             * 主人报：「小鱼和小鲸一起开启着时候，我问小鲸问题，小鲸会回答我，
             * 小鱼也会以小鲸的口吻回答我。」
             *
             * 反过来的那一半同样成立：小鱼一关，她手里那句「默认是跟小鱼说话」
             * 就变成了「谁都可以是那个『默认』」—— 于是她照着姐姐的样子摆起谱来。
             * 所以这里必须明说：屋里只剩你们两个，「冲小鱼说」这件事不存在了。
             */
            extraRule: extraRuleForFishAway()
          })
            .then((r) => {
              /**
               * 【等她说完了再关流】—— 2026-11-03 修
               *
               * 原来这里是 `.catch(...)` 不 await，紧接着就 res.end()。
               * 她那句要几秒才说得完，而这条 SSE 已经关了 —— 主人只看到转圈停了，
               * 却等不到她的话（她的话走 live 补拉，界面得自己再拉一次才看得见）。
               * 现在等她说定，让这条流把她的气泡也带出去。
               */
              if (r === undefined) return;
            })
            .catch((e) => console.warn('[whale] 小鱼不在时她没接上：', String(e?.message ?? e)));
        }
      } catch (e) {
        console.warn('[whale] 小鱼不在时叫她失败：', String(e?.message ?? e));
      }
      /**
       * 【小鱼不在，不代表屋里没人】—— 2026-11-01 主人报
       *
       * 这一支以前叫完小鲸就 res.end() 了，自建卡永远轮不到 ——
       * 主人看到的就是「关掉小鱼，只有小鲸说话，那个智能体像是我在替它说」。
       *
       * 现在这儿也走一趟群聊：谁开着谁说话，跟主流程末尾同一套判据。
       * 小鲸刚才已经由 whaleMaybeReply 说过，这里剔掉她，别让她答两遍。
       */
      try {
        await runMateRound({
          sessionId,
          heard: String(message || ''),
          /**
           * 【2026-11-01 严检揪出的真 bug：只说给 live 听，没发给前端】
           *
           * 原来这里只把事件塞进 live0ForMates，一个 res.write 都没有 ——
           * 端到端实测收到的事件只有 fish_off 和 done，自建卡说的话全丢在服务端。
           * 主人看到的就是「关掉小鱼，那个智能体像是不存在」。
           * 现在：SSE 直接写出去（前端当场就能画），同时照样进 live（补拉历史也在）。
           */
          send: (ev) => {
            try {
              if (live0ForMates && live0ForMates.events.length < LIVE_MAX_EVENTS) {
                live0ForMates.events.push(ev);
              } else if (live0ForMates && !live0ForMates.__capNoticed) {
                /* 【2026-11-10 D5·封顶可感知】同主路：第一次封顶推 notice */
                live0ForMates.__capNoticed = true;
                const _capEv = { type: 'text', notice: true, text: LIVE_CAP_NOTICE_TEXT, at: Date.now() };
                live0ForMates.events.push(_capEv);
                ev = _capEv;
              } else {
                return; // 封顶后静默丢弃，SSE 也不再发
              }
            } catch {}
            try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {}
          },
          excludeIds: [AGENT_XIAOJING],
        });
      } catch (e) {
        try { console.warn('[mates] 小鱼不在时群里没接上：', String(e?.message ?? e)); } catch {}
      }
      try { res.end(); } catch {}
      return;
    }

    // resume：接着已经落盘的历史继续跑（插话之后用），不再追加新消息。
    const existing = getSession(sessionId);
    if (resume && !existing) return json(res, 404, { error: 'session not found' });

    const session = existing ?? {
      id: sessionId,
      /* 【2026-11-16 严检补漏·这条就是主人抱怨的「发个继续，会话名变成继续」】
       *
       * 上一轮删自动改名只删了「首句改名」和「收尾兜底」两处，漏了这里：
       * 新会话第一次发消息时，拿那句正文直接当标题。
       * 主人原话：「会话名不能随会话内发送的消息动态变化……只能由主人手动填写，
       * 或会话里的ai发现自己的会话名是【新会话】时……自己填」。
       * 所以统一给「新会话」—— 她第一轮看到这个名字会自己 rename_session 起一个。
       * （另外两处 titleFromMessage 留着：「（手动接续）」「（限流后接续）」是程序故意
       *  开的新会话，名字是给人看的标记，不随消息内容变，留着更清楚。） */
      title: '新会话',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: sysSeed(sessionId),
    };
    const history = session.messages;
    let userMsgRef = null;
    /**
     * resume 时先把挂靠点补回来。
     *
     * 为什么：resume 不追加新消息，那句话本来就在历史里。可 userMsgRef 留在 null，
     * 存用量那一步就整个跳过 —— 用得越久、插话越多，越多的轮次没用量。
     * 所以从尾部倒着找最后一句主人真说的话。
     */
    /* 【2026-11-05 主人报「重启续上后 tokens 显示是估的、数字还特别小」】
     *  真因：这里原来只在 resume 模式下回填挂靠点。可重启续上、定时任务、【主动找我】
     *  这些「系统自己起的一轮」走的不是 resume，是 startQueuedTurn ——
     *  userMsgRef 稳在 null，用量就被丢进 session._orphanUsage（没人读它），
     *  前端只能按字数估算，于是显示「（估）接口没回用量」，数字还是照这一轮字数瞎估的小数。
     *  实测对照：同一轮接口明明回了 prompt_tokens=17353，界面上却是 1,762（估）。
     *
     *  改法：除了 resume，**「历史尾巴上那条是系统插的话」也回填**。
     *  为什么不能干脆去掉 resume 判断：正常发言时这段跑在 history.push(userMsg) 之前，
     *  无脑回填会挂到上一条主人消息上，用量就记到别人的气泡底下去了。 */
    if (Array.isArray(history)) {
      const _tail = history[history.length - 1];
      /* 尾巴是系统插的话（重启了 / 定时任务 / 主动找我）→ 用量就记在它自己身上。
       * 这类轮次是本程序自己起的，不存在「主人那句话」可挂；挂它自己不会串到别人气泡底下。
       * 原来一律不回填，用量全丢进没人读的 _orphanUsage，前端只能瞎估。 */
      const _sysTail = !!(_tail && _tail.role === 'user' && _tail._sysNote);
      if (_sysTail) userMsgRef = _tail;
    }
    if (!Array.isArray(history) || !history.length) {
      history.length = 0;
      history.push(...sysSeed(sessionId));
    }
    if (resume) {
      // 插话途中被打断，尾巴可能不齐，先修好再喂给模型。
      repairHistory(history);
    }
    // 这个会话还没开场：先把开场那两轮补上。
    //
    // 正常情况下 /api/sessions/new 已经写好了（startOpening 是同步的、不调模型），
    // 只有老会话（这功能上线之前建的）或文件被手改过才会走到这里。补进去的两条
    // 跟新建时一模一样，都对模型可见；气泡不画 —— publicSession 按开头位置跳过那一对。
    //
    // 条件：从没开过场、功能面板里没关掉它，而且这不是「接着跑」（resume）。
    // resume 是插话/续跑，那时候补开场会把顺序搞乱。
    /**
     * 【非主人身份不再收到开场白 —— 2026-10-29 主人报的】
     *
     * 主人原话：「无论我用哪个身份和谁说话，都知道我是主人」。
     * 查下来开场白是头号嫌疑：出厂那两句里写着
     *
     *     小鱼：主人你可算来了，我都快把地板数出花纹了
     *
     * 切成小鱼/小鲸身份之后，这段「假前情」照样会被垫进上下文 ——
     * 她一睁眼就看见自己喊过「主人」，后面再怎么改称呼都没用。
     *
     * 切换身份那个接口早就接手了「切成非主人就把开场白摘掉」（见 identity/set），
     * 但**已经垫过、还没切过身份**的会话走的不是那条路，会从这里漏进来。
     * 所以这道闸门必须放在发请求这里：非主人身份，一律不垫。
     */
    const openingAllowedHere = () => {
      const me = currentIdentity(sessionId);
      if (!(me && me.id === 'owner')) return false;
      /**
       * 【2026-11-05 修·关掉开场白还是垫】
       *
       * 主人报：「切回来发现我的消息前面冒出了小鱼的开场白，可我已经禁用了」。
       *
       * 原因是**两条路各判各的**：
       *   · startOpening（切会话那条）用的是 openingAllowed()，里面查了开关 ✅
       *   · /api/chat 这条用的是这里，原来**只查了身份**，压根没看开关 ❌
       *
       * 于是「卡里写着开场白 + 开关关掉」这种状态，从聊天这条路照样会垫进去。
       * 而它是在**发消息那一刻**垫的，前端当下不一定画出来 —— 等切走再切回来重绘，
       * 那句开场白才冒出来。跟主人描述的现象完全对上。
       */
      try {
        return openingEnabled(cardIdOf(sessionId));
      } catch (e) {
        return false;
      }
    };
    /**
     * 已经垫在历史里的那两句，非主人身份时也不发 —— 只在这一份请求里剔掉，
     * 不动会话文件（主人说过「切换身份后不动以前的消息」）。
     * 认法跟 identity/set 那边一模一样：位置锁（开头那一对）+ 记号锁（openings.json 记过），
     * 两道全过才剔，缺一道就原样留着，绝不误删主人真说过的话。
     */
    if (!openingAllowedHere() && wasOpened(sessionId)) {
      const span = openingSpan(sessionId, history);
      if (span) history.splice(span.at, span.n);
    }
    // 2026-10-29：开场白跟着这张卡走（小鱼有、小鲸空着），文本也从卡里取
    const openingPack = seedOpeningMessages(cardIdOf(sessionId));
    const openingTextHere = String(openingPack.assistantText || '').trim();
    const wantOpening = !resume && Boolean(openingTextHere) && !hasOpening(session) && session._openingPending !== false
      && openingAllowedHere();
    if (wantOpening) {
      // 插在 system（+可能的 context）之后、现有对话之前，顺序才对
      const at = history.findIndex((m) => m && m.role !== 'system' && !m.context);
      /* 【2026-11-02 修·切到别人身份后，旧消息署名全被刷掉】
       * 主人 2026-10-28 定的规矩是「身份名跟着这句消息一起存下来，
       * 界面画的时候直接用这份」——但这条 assistant 消息当年漏了 _who。
       * 于是切到小白曦身份后重画历史，满屏都是小白曦。
       * 现在把这张卡的身份一起存进去。 */
      const __opCard = cardIdOf(sessionId);
      const __opName = (() => {
        try { const __a = getAgent(__opCard); return String((__a && __a.name) || '').trim(); } catch { return ''; }
      })();
      const __opMsg = { role: 'assistant', content: openingTextHere };
      if (__opName) {
        __opMsg._who = String(__opName);
        if (__opCard && __opCard !== 'xiaoyu') __opMsg._card = String(__opCard);
      }
      /* 【2026-11-15 晚·同上】只垫她自己那句开场白，不垫主人的「在吗」。 */
      const pair = [__opMsg];
      if (at < 0) history.push(...pair);
      else history.splice(at, 0, ...pair);
      delete session._openingPending;
    }
    if (!resume) {
      /* 【2026-11-16 主人钦点·会话名不许跟着消息变】
       *
       * 原话：「会话名不能随会话内发送的消息动态变化（比如我在会话里发了个继续，
       *        会话名不能因此变成继续），只能由主人手动填写或会话里的 AI 自己填」。
       *
       * 这里原来会在「第一句话」时拿消息内容当标题（11-05 加过守卫只允许
       * 空/新会话/短标题时生效，但仍然是「按消息改名」）。现在整块删掉：
       * 名字只有两个来源 —— 主人手动改，或者 AI 发现自己是「新会话」时自己起。 */
      const firstUserTurn = !history.some((m) => m.role === 'user' && !m.context);
      const userMsg = { role: 'user', content: composeUserContent(message, attachments), at: Date.now() };
      /**
       * 【这句话是哪个身份说的 —— 2026-10-28 主人定的】
       *
       * 主人原话：「切换身份后不动以前的消息，比如说上一句是主人在说，
       * 我切换身份后下一句是切换后的在说，而上一句显示依旧是主人」。
       *
       * 身份名跟着这句消息一起存下来；界面画的时候直接用这份，
       * 不再看「现在是哪个身份」—— 否则一切换，满屏旧消息的署名全被刷掉。
       * 只给界面看：wireMessages 会滤掉 _ 开头的字段，模型看不见。
       */
      try {
        // 【一律存，主人身份也要存 —— 2026-10-28 补的坑】
        // 原来这里写着 id !== 'owner' 才存，等于主人说的话一个字记号都没有。
        // 结果切到小鲸身份后重画，那些主人说的话全被刷成「小鲸」——
        // 主人要的「上一句显示依旧是主人」恰好做不到。别再加这个判断。
        const __me = currentIdentity(sessionId);
        if (__me) {
          userMsg._who = __me.name;
          userMsg._whoId = __me.id;
        }
      } catch {}
      // 图片路径单独记一份：落盘只留路径，发请求前再读成 base64
      const imgPaths = attachments.map((a) => a && a.path).filter((p) => p && isImagePath(p));
      const filePaths = attachments.map((a) => a && a.path).filter((p) => p && !isImagePath(p));
      if (imgPaths.length) {
        userMsg._images = imgPaths;
        /* 主人刚发来的图就是这个会话的「最近一张图」：之后切到生图模型说「把这图改成…」
         * 或语言模型调 generate_image 传 last，都能接着这张改。 */
        try {
          session._lastImage = imgPaths[imgPaths.length - 1];
          saveSession(session);
        } catch {}
      }
      if (filePaths.length) userMsg._files = filePaths;
      // 主人原话单独留一份：气泡只显示这句，附件说明不往气泡里塞
      userMsg._text = String(message).trim();
      /* 【2026-11-11 插话防重：同一句话别落盘两次】
       *
       *  场景：主人插话后 watchdog 把这轮掐了（userMsg 已 push 且落盘，但还没补 _ws/_mem），
       *  前端兜底重发同一句（interject 见 running===false 转 runTurn / resumeOrResend 9 秒兜底），
       *  第二次 POST /api/chat 又走一遍这里 → 历史里出现两条一模一样的话。
       *
       *  闸门（push 前扫尾部 6 条）：
       *    同 content + 同 _who + 不是 _steer，且这中间她没真答过话（没有不带 tool_calls 的 assistant）
       *    → 判定为「同一轮的兜底重发」，不 push 新记录，userMsgRef 直接挂到旧那条上。
       *    这样后面 _ws/_mem/_usage 照常补在原来那条身上，不会长出第二条。
       *
       *  两个条件都不能丢，否则会吞掉主人的真发言：
       *    · 「中间没有 assistant 人话」——她答过话了，主人再发同样的就是有意重发，必须两条都落；
       *    · 「同 _who」——群聊里别的成员发同样内容，是别人的话，不能当成重发吞掉。
       *
       *  【2026-11-11 二修·主人报「同一句插话在历史里出现两遍」】
       *
       *  上面那道闸对 `_steer` 是**一律跳过**的（「插话不算同轮重发的对照物」）。
       *  可 /api/interject 判「这一轮没在跑」时，是**带 `_steer: true` 直接推进历史**的；
       *  前端紧接着用同一句 POST /api/chat，正好被那句 continue 跳过 →
       *  又 push 一份 → 历史里同一句出现两遍（办事鱼 [246][247][248] 就是这形态）。
       *
       *  区别在处理位置：那种「自己已经落盘了」的副本必然**紧挨队尾**、而且是刚写的。
       *  所以只对「最后一条 + 两分钟内」放开 `_steer` 的跳过；更早的插话依旧不算对照物。
       */
      const __dupUserRef = findDupUserRef(history, userMsg);
      if (__dupUserRef) {
        userMsgRef = __dupUserRef;
      } else {
        history.push(userMsg);
        userMsgRef = userMsg;
      }
      /* 【2026-11-12 修·give-up 之后主人说话她彻底装死（smwc7bg8fo4ky 实锤）】
       * 上游连挂时 stuckRetryBook 涨满 → give-up 之后谁都不接。可主人**亲自**
       * 发消息 = 人力介入了 = 必须重新给额度，不能拿「自动重试失败太多次」的账
       * 去惩罚主人亲手打的字 —— 那几句 502 之后连 llm 层的重试都不走，石沉大海。
       * 这里把两本账都清了（_sysNote 的框架消息不走这儿，自动循环的额度不受影响）。 */
      try {
        if (userMsg._sysNote !== true) {   // 主人的插话（_steer）也算亲自说话，一并重置
          stuckRetryBook.delete(sessionId);
          upFailBook.delete(sessionId);
          diagLog('retry-budget-reset', sessionId + ' 主人亲自说话，自动接回额度重置');
        }
      } catch {}
      /* 【2026-11-12 主人钦定·发送缓冲】缓冲窗到点，前端把攒下的话一次性送上来。
       * 这里把其余几条按**普通发言**逐条落盘（不标 _steer —— 窗里的不算插话），
       * 然后这一轮才开跑：她一睁眼看到全部，一口气答完。 */
      const _extras = Array.isArray(payload.extraMessages) ? payload.extraMessages : [];
      for (const _ex of _extras) {
        const _exText = String((_ex && _ex.text) || '').trim();
        const _exAtts = Array.isArray(_ex && _ex.attachments) ? _ex.attachments : [];
        if (!_exText && !_exAtts.length) continue;
        const _exMsg = { role: 'user', content: composeUserContent(_exText, _exAtts), at: Date.now() };
        try {
          const __meEx = currentIdentity(sessionId);
          if (__meEx) {
            _exMsg._who = __meEx.name;
            _exMsg._whoId = __meEx.id;
          }
        } catch {}
        const _exImgs = _exAtts.map((a) => a && a.path).filter((p) => p && isImagePath(p));
        const _exFiles = _exAtts.map((a) => a && a.path).filter((p) => p && !isImagePath(p));
        if (_exImgs.length) _exMsg._images = _exImgs;
        if (_exFiles.length) _exMsg._files = _exFiles;
        if (_exText) _exMsg._text = _exText;
        history.push(_exMsg);
        diagLog('send-buffer-merge', sessionId + ' 缓冲窗合并 +1（' + _exText.slice(0, 30) + '）');
      }
    }
    sessions.set(sessionId, session);
    saveSession(session);
    setLastSessionId(sessionId);
    /**
     * 主人这句话进来就先落盘（上面那次 saveSession 已经做了），紧接着再挂一张「空草稿」。
     *
     * 【为什么一进来就要写草稿】
     * 干工具活的时候，界面上的顺序是：她说「我这就去改」→ 调七八个工具（可能要跑几分钟）
     * → 最后才说结果。整轮只在最后 saveSession，所以这段时间里：
     *   进程被杀 / 正常点退出 / 断电 → 磁盘上只有主人那句话，她干过的活一个字不剩。
     * 有了这张「一开始就存在」的草稿，至少能标记「这一轮确实开始了、没跑完」，
     * 打开会话时会被接成一条「这一轮还没说上话就被打断了」的助手消息，
     * 而不是一片空白让人以为她根本没理人。
     */
    saveDraft(sessionId, { text: '', reasoning: '', toolCalls: [], startedAt: Date.now() });

    /**
     * 【开跑先补上次漏掉的话】—— 2026-10-26 修
     *
     * 症状：主人插话或者随便说一句，小鲸答了，日志里写着「押后」，
     * 但重启之后她的话没了、会话文件里也找不到。
     *
     * 根：她的话是「押后落盘」进 whaleParkBox 的，但那个箱子**只在
     * 我这一轮收尾时读一次**（见下面 finally 里那段）。可她是并排跑的另一条线，
     * 常常在我收尾**之后**才说完。等她说完往里放，箱子早被清空了，
     * 于是她的话就躺在一个永远不会被读的箱子里，重启一丢就没了。
     *
     * 修法：每一轮一开跑，先把箱子里剩的补进去再干活。
     * 这样「她上一轮说完的」和「这一轮要说的」，一条都不会漏。
     */
    try {
      const leftover = whaleParkBox.get(sessionId);
      const parkedLeft = (leftover && Array.isArray(leftover.whaleParked)) ? leftover.whaleParked : [];
      if (parkedLeft.length) {
        const msgs = Array.isArray(session.messages) ? session.messages : null;
        if (msgs) {
          const n0 = msgs.length;
          /* 【2026-11-11】原来这里是裸 push：同一个 rec 可能两边都押着，会落两遍。
           * 统一走 pushParkedUnique 去重（见函数注释里的实测证据）。 */
          const added = pushParkedUnique(msgs, parkedLeft);
          try { saveSession(session); } catch {}
          try { logWhaleAction('开跑补上次漏的：' + n0 + ' → ' + msgs.length + '（+' + added + '，押了' + parkedLeft.length + '条）'); } catch {}
        }
        leftover.whaleParked = [];
        whaleParkBox.delete(sessionId);
      }
    } catch (e) {
      try { logWhaleAction('开跑补漏抛错：' + String(e && e.message ? e.message : e).slice(0, 100)); } catch {}
    }

    /**
     * 【安全词只有主人说得才算数】—— 主人 2026-10-27 定的（身份功能）。
     *
     * 换了身份（用小鱼/小鲸/自定义身份说话）之后，这个人喊什么安全词都不认：
     * 档位既不切、也不记住，界面照旧演。要停，得主人自己来说。
     *
     * 为什么不干脆把消息拦下来：拦了主人就没法用别的身份试她们的底线了。
     * 这里只掐掉「安全词的效力」，话照样送进去 —— 她会当成一个普通人在跟她提要求。
     */
    const __speakerIsOwner = isOwnerIdentity(null, sessionId);
    const safeWord = (resume || !__speakerIsOwner) ? null : matchSafeWord(message);
    // 这一轮该处在哪一档：没喊别的词就继续当前档（新会话默认人设档），
    // 喊了就切过去并记住，下一轮还是那一档。
    const modeInfo = (resume || !__speakerIsOwner)
      ? { word: sessionModeWord(session), switched: false }
      : applySafeWord(session, message);
    const changedMode = modeInfo.switched || modeInfo.backToBase;
    if (changedMode) saveSession(session);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    // 这一轮的所有事件都先记进直播缓存，再往连接上写
    /* 【2026-11-10 D3】开新一轮前顺手扫一遍过期缓存（惰性清扫） */
    try { sweepLiveLogs(); } catch {}
    const live = { sessionId, events: [], items: [], startedAt: Date.now(), done: false, turnId: newTurnId() };
    liveLogs.set(sessionId, live);
    /**
     * 【2026-11-01 08:45 删掉了一段「send 还没定义就调用它」的残留】
     *
     * 这里原来是：
     *     if (changedMode) send({ type: 'safeWord', ... });
     *
     * 可 const send 是下面十几行之后才声明 —— TDZ，一进来就
     * 「Cannot access 'send' before initialization」。
     * 崩点在 writeHead 之后、runningTurns 登记之前，所以只要这一轮命中安全词
     * （喊了会切档的词），主人看到的就是：一条空流、running 永远 false、她一个字都不回。
     * 这条在 .state/crash.log 里留了铁证（08:45:44）。
     *
     * 安全词提示现在统一在 send 定义之后的那两行发（type 是 safe_word，还带说明文案），
     * 这一份是当时没删干净的旧块，删掉即可 —— 不是「先不发」，是「换到能发的地方发」。
     */

    const send = (ev) => {
      /* 【2026-11-12 修·插话后她说话不渲染】缓存账整段搬进 appendLiveCache 公共函数
       * （同类合并 / seq+rev 游标 / items 清单 / 封顶 notice / 压薄）——
       * 排队轮的 send 原来只 live.events.push、从不写 items，前端照 items 画，
       * 接续轮她说再多屏幕上全看不见。两处现在共用同一份逻辑，行为逐字节一致。
       * 返回 null = 封顶后静默丢弃，SSE 也不再发。 */
      const _cached = appendLiveCache(live, ev);
      if (!_cached) return;
      /**
       * 【连接已经收了尾，这一下别把整个进程带崩】—— 2026-11-03
       *
       * 主人报「同时开小鱼小鲸，小鲸说两轮」—— 查出来第二「轮」来自这里：
       * 旧的「让开」那条路（2026-10-30 已删）当年是先 `send({type:'done'})` 再 `res.end()`，
       * 然后才 await 她说话。她每吐一句都往这条已经 end 的连接上写，
       * `res.write` 抛 `ERR_STREAM_WRITE_AFTER_END` —— 这是**异步**抛的，
       * 包在同步 try/catch 里根本接不住，直接升级成进程级未捕获异常
       * （.state/crash.log 里连着两条就是它）。
       *
       * 现在先看 `res.writableEnded`：已经把话说完了就往缓存里放，不再碰连接。
       */
      if (res.writableEnded || res.destroyed) return;
      try {
        /**
         * 【2026-11-27 加·真增量 ipt（服务端这一半）】
         *
         * 契约：text / reasoning 帧带 ipt = { i, len }
         *   i   = 这条内容在 live.items 里的下标（think 也算一条 item）
         *   len = 这条 item 到这一帧为止的累计字数
         * 前端按 i 记账：len 对不上就说明漏帧 → 退回快照对账，绝不硬猜。
         *
         * 为什么在 send() 里算、而不在 onEvent 里自己数：
         *   appendLiveCache(live, ev) 已经把这一帧并进 items 了，此刻
         *   「落在哪个 item、现在多长」是唯一真相。自己数会踩两个坑：
         *   ① 正文被思考块隔开时会并回上一条 text；② reasoning 是另一条 think item。
         * 算不出来就不带（前端退回快照）——宁慢一帧，不许画错。
         */
        try {
          if (_cached && (_cached.type === 'text' || _cached.type === 'reasoning')) {
            const _k = _cached.type === 'reasoning' ? 'think' : (_cached.notice ? 'note' : 'text');
            const _items = (live && Array.isArray(live.items)) ? live.items : null;
            if (_items) {
              let _found = false;
              for (let _i = _items.length - 1; _i >= 0; _i -= 1) {
                const _it = _items[_i];
                if (_it && _it.k === _k && typeof _it.t === 'string') {
                  _cached.ipt = { i: _i, len: _it.t.length };
                  _found = true;
                  break;
                }
              }
              /* 【2026-11-27 补·空帧】流刚开、items 里还没有这条内容时，
               * 上面找不到 item。但它照样是「第 0 条、长度 0」——给这个兜底 ipt，
               * 前端账本才好从 0 开始对账；没有它就变成「前两帧没带 ipt」被判漏帧。 */
              if (!_found) _cached.ipt = { i: 0, len: 0 };
            }
          }
        } catch { /* 带不上 ipt 也不能影响这一帧 */ }
        res.write(`data: ${JSON.stringify(_cached)}

`);
      } catch {
        // 连接早断了也无所谓：事件已经进缓存，人回来看的时候还能补
      }
    };
    /**
     * 把「往界面推事件」这根管子交给工具层。
     *
     * 为什么要这样：小鲸说的话要当场就出现在界面上，
     * 而不是等这一轮跑完、等 server 去信箱取。
     * 这里给的是正在跑这一轮的 send，推出去的东西会进直播缓存，
     * 主人刷新页面也补得回来。
     *
     * 放在 send 定义之后（不能放前面）：跟上面安全词提示同一个道理。
     */
    try {
      const { setToolEventPusher } = await import('./tools.mjs');
      setToolEventPusher((ev) => {
        try { send(ev); } catch {}
      });
    } catch (e) {
      console.warn('[whale] 没把推事件的通道交给工具：', String(e?.message ?? e));
    }
    // 安全词提示不在这个位置发：send 还没定义，以前就是在这儿炸掉整轮的（见下面 send 之后那段）。

    const ac = new AbortController();
    let finishTurn;
    const done = new Promise((r) => { finishTurn = r; });
    /**
     * 安全词提示：必须等 send 定义好之后再发。
     * 以前这两行写在上面（send 声明之前），只要这轮点了「命令」这种会切档的词，
     * 一进 /api/chat 就抛 ReferenceError，被外层 catch 接走 ——
     * 界面看到的就是「只回了个空字 / 问了没反应」。modeInfo 到这里还没被重新赋值，
     * 用的仍是 applySafeWord 的结果，发出去的档位跟以前一模一样。
     */
    if (modeInfo.switched) send({ type: 'safe_word', word: modeInfo.word, note: safeWordNoteFor(modeInfo.word) });
    else if (modeInfo.backToBase) send({ type: 'safe_word', word: modeInfo.word, note: safeWordNoteFor(modeInfo.word), back: true });
    /**
     * 先把这轮登记进 runningTurns，再往下跑。
     *
     * 以前是等 try 里拼好 ac 之后才 sessions.set/登记，中间那几步（补开场、写历史、
     * 匹配安全词）任何一处抛错，界面就只有一条「用户说了话、我一个字没回」。
     * 现在登记放前面：哪怕下面立刻炸了，界面也知道这一轮「结束了」，
     * 而不是看着一份永远 done=false 的缓存以为它还在跑。
     */
    // 先占个位（ac 还没有，下面建好再换成真的）；收尾时按「对象」摘，不按 ac 比。
    /**
     * 【她跟我是并排的，不是排在我后面】
     *
     * 主人原话：「小鲸能在你说话的过程中插话吗？」——以前不能。她那一趟
     * 是挂在这一轮**收尾之后**才启动的，而我一轮要查要改要跑命令，几十秒
     * 到几分钟都常见。这段时间里主人喊她，她明明想说话，却得一直憋着；
     * 主人屏幕上什么都没有，还以为她死了。
     *
     * 现在改成：主人这句话一进来（这一轮刚开跑、send 也已经建好），
     * 就同时把她叫起来，和我是并排的两条线。她说一句就当场推出去 ——
     * 若我这一轮还开着，这条 whale 事件顺着本轮 SSE 立刻到主人眼前；
     * 若我的连接已经关了，它也已经进了 live.events，前端轮询会补画。
     * 两条路都通，所以主人**随时**能看见她说话。
     *
     * 不 await：她要想几秒，绝不能把我这一轮拖慢。
     * 她不想说就一个字都不回（提示里写死了），不会每句都抢话。
     */
    /**
     * 【这一轮的登记对象 —— 提前建】
     *
     * 原来它建在闸 3 后面，于是闸 3 判「我忙不忙」时压根没有这个对象，
     * 只能读到「不忙」。现在挪到这里，闸 3 一判就是准的。
     * 后面 ac / done 建好之后再补挂上去（保持原逻辑不变）。
     */
    /* 【2026-11-16 修·startedAt 兜底】
     * live.startedAt 有可能拿不到值（live 是别的分支建的，或这一轮不是 /api/chat 起的），
     * 一旦落成 undefined/0，sweepGhostTurns 就会把这条账当幽灵删掉 ——
     * 症状是「她干到一半自己停了」，而且不报任何错。这里兜一个真时间。 */
    /* 【2026-11-16 修·占位的 done 不许是「已完成」】
     * 原来这里是 done: Promise.resolve() —— 这一轮刚登记、ac 还没挂上，
     * 任何 await reg.done 的代码会立刻拿到「已结束」，把这一轮当成了跑完的。
     * 实际观察到：续跑轮 resume-done textLen=0（一个字没吐就报完成）。
     * 改成挂一个真正等着被 resolve 的 promise，下面 reg.done = done 时接管。 */
    let _releaseRegDone = () => {};
    const _regDone = new Promise((r) => { _releaseRegDone = r; });
    const reg = { ac: null, done: _regDone, startedAt: (Number(live && live.startedAt) || Date.now()), sessionId, settled: false, stopKeptInputs: [] };

    /**
     * 【闸 3：主人喊收工，就别叫她开口】
     *
     * 「别说话了」「修吧」「动手吧」「闭嘴」这类是把活交下去的指令，
     * 她要开口也是废话，而且她一开口就容易被当成「回答」。
     * 命中就不叫她 —— 她要真想说，下一轮还有机会。
     */
    /**
     * 【2026-10-26 修：收工词表太窄】
     *
     * 实测出事：主人打了「改」「命令，不要废话了，直接一次性找到问题全部修好」，
     * 旧表只认「别说话了/修吧/动手吧」，这两句都没命中 —— 她照常开口，
     * 她的话先落盘、排在我前面，主人看到的是「小鲸在答，小鱼那句没了」。
     *
     * 现在的判据分两档：
     *   · 明确收工（原来那批）
     *   · 把活派下来的单字/短句：改、修、命令、动手、开始干、一次修好……
     *     这类句子讲的是「你去干活」，不是在跟她聊天，她开口就是抢。
     */
    const __quietCmd = /^(别说话了|别说了|闭嘴|修吧|动手吧|直接修|去修|干吧|开干|不用说了|安静|改|修|命令|动手|开始干|干活|去干|一次修好|全部修好|修好|改好)/i;
    const __nowSaid = String(lastUserTextOf(session) || '').replace(/\s+/g, '');
    // 上限从 20 放到 40：主人的派活令常常带一句说明（「命令，不要废话了，直接一次性找到问题全部修好」= 24 字），
    // 卡在 20 字会让这种句子漏网 —— 那正是这次出事的原句。
    const __quiet = Boolean(__nowSaid && __nowSaid.length <= 40 && __quietCmd.test(__nowSaid));
    /**
     * 【闸 3 补一条：主人已经把活交下来了就别插嘴】
     * 上面只按「这句话像不像派活」判。还有一种情况：这一轮我正开着工具在干，
     * 她这时候开口，话会落在我的工具调用中间，读起来就是「她替我答了」。
     * 判据用 runningTurns（这一轮我在跑），不是靠猜。
     */
    /**
     * 【2026-10-26 二次修：这道锁从来没起过作用】
     *
     * 上一版写的是 Boolean(runningTurns.get(sessionId)) —— 看着对，
     * 实测全是 false。因为登记 runningTurns.set(sessionId, reg) 写在**下面**，
     * 程序先问「我忙不忙」，那时候还没登记，答案永远是「不忙」。
     *
     * 所以闸 3 只剩「收工词」那一半在干活。主人打一句不带收工词的话，
     * 她就照常开口，抢在我的回答前面落盘 —— 主人看到的就是「我的话没了」。
     *
     * 现在改成看 __selfRunning：这一轮是**我**在跑，就绝不叫她。
     * 判据用「本轮起始时间」，不靠已有登记 —— 这是硬事实，不是猜。
     */
    /**
     * 【她该不该开口 —— 判据修正 2026-10-26 17:40】
     *
     * 上一版我写的是 Boolean(reg && reg.startedAt) —— 错得离谱：
     * reg 就是这一轮刚建的对象，startedAt 必然有值，
     * 于是 __busyTurn 永远为真、她永远开口不了。主人当场发现「小鲸说不了话了」。
     *
     * 正确的语义是：**另一个会话轮次正在跑** 才算忙。
     *   · runningTurns.get(sessionId) === reg  → 就是我自己，不算忙（她本来就该并排在场）
     *   · 拿到别的对象                          → 真有另一轮在跑，那才别插嘴
     *
     * 至于「我会不会被她抢话」，已经由闸 A（我这一轮说过了就不叫她）
     * 和闸 B（她复述我的回答就丢掉）分开管，不需要在这里一刀切。
     */
    const __holder = runningTurns.get(sessionId);
    const __busyTurn = Boolean(__holder && __holder !== reg);
    /**
     * 【2026-10-26 主人定规矩：默认归小鱼，只有点名才叫她】
     *
     * 原话：「默认归小鱼，只有点名小鲸或小鱼被禁用」。
     *
     * 以前的毛病：程序把主人每句话都默认当成「在跟小鲸说话」，
     * 于是主人明明在派活给小鱼，她也接一句，看着像抢答。
     * 而主人嘴里根本没有「我在跟谁说话」这个开关，模型只能猜，一猜就错。
     *
     * 现在给一条硬判据，不猜：
     *   · 话里点了她的名（小鲸 / 鲸鲸）→ 这一句是冲她说的，她正常答
     *   · 小鱼被禁用了（她不在屋）→ 这一句也是冲她的，她正常答
     *   · 其余（绝大多数）→ 这一句默认是冲小鱼说的
     *
     * 【注意：这里判的是「立场」，不是「叫不叫她」】
     * 没点名的时候她**照样被叫起来**（下面的 if 只拦收工词和另一轮在跑），
     * 只是提示词里会告诉她「这句是冲小鱼说的，你可以补一句、提个醒，
     * 但别把他的话当成该你答的题」。
     *
     * 为什么不干脆别叫她：主人要的是她并排在场、能主动提意见，
     * 不是关掉她的嘴。上次理解错了写成「没点名就不叫她」，
     * 主人当场纠正：「不是点名小鲸才开口，是默认我在对小鱼说话。」
     *
     * 为什么「小鱼被禁用」要放行：主人只开小鲸的时候，
     * 那一句本来就是冲她说的，不放行她就彻底哑了。
     */
    /* 【2026-10-30 主人：把「念到小鲸名字就不说话」这类设定删了】
     * 这条判据原来只看「这句话里有没有小鲸两个字」，一命中就让小鱼整轮闭嘴。
     * 主人要的不是这个：名字可以被顺口提到（「我刚刚把小鲸移到你下面」），
     * 那不是在叫她，更不该因此把小鱼关掉。
     * 所以这里恒为 false —— 不看名字了。真正控制「她开不开口」的只有她自己的
     * 开关（whaleOn）和小鱼在不在屋（__fishAway），不再由一句话里的字眼决定。 */
    const __calledByName = false;
    /**
     * 小鱼这会儿在不在屋。这个值下面好几处要用（她该不该接这句、我要不要让开），
     * 所以在算出 __calledByName 之后立刻算一次 —— 谁也别在后面重新声明一遍。
     * （2026-10-27：原来它被写在用了它的那句之后，直接 TDZ 崩掉。）
     */
    const __fishAway = !fishOn(sessionId);
    /**
     * 【她说话时没有工具「查完」这回事】—— 2026-10-27 补
     *
     * 实测空壳「（它查完什么都没说）」落进会话：她这一趟只带嘴，
     * 可她一开口就爱写括号旁白假装在干活，什么正文都没有。
     * 光靠提示词管不住，这里给她这一趟钉一条死规矩。
     */
    /**
     * 【有工具，但不许假装用过了】—— 2026-10-27 再修
     *
     * 这原来开头是「你这一趟没有工具」—— 那话现在不成立了（noTools 已改 false），
     * 留着它，她就会照着自己读到的话回一句「我手上没工具」。
     * 但后半句得留着：她确实爱写括号旁白假装干了活，什么正文都没有。
     */
    const __noToolNote = '手上的工具是真的，查了就是查了；但没做的事绝对不许写成做过 ——' +
      '谁都不许写「我查了」「查完了」「看过了」来充数，也不许用括号旁白凑数' +
      '（比如「（它查完什么都没说）」）—— 要说就直接说事，没话说就别开口。';
    /**
     * 【点了她的名，这一句就不该由我来答】—— 2026-10-27 修
     *
     * 主人报：「小鱼和小鲸一起开着时，我问小鲸问题，小鲸会回答我，
     * 小鱼也会以小鲸的口吻回答我。」
     *
     * 查到的真因：她（小鲸）那边不知道我在答，我这边也不知道她在答 ——
     * 两个人都在读同一句，就都在开口。而主人明明点的是「小鲸」。
     *
     * 所以这里补一条：屋里两个人都在、主人点名了她，我就让开。
     * 注意条件必须严格 —— 只有「点她的名 + 她真的在」才让，
     * 否则会造成「叫她没反应、我又不说话」的死局。
     */
    /**
     * 【2026-11-02 主人连着报两次：小鱼不说话了】
     *
     * 现象一：「启用小鲸后再发消息，小鱼不说话了」——真因就在下面这一行：
     *   `__calledByName && !__fishAway && whaleOn(sessionId)`
     * 主人一开小鲸，`whaleOn` 就是 true；而 `__calledByName` 认的是整句话里
     * 出现过「小鲸」两个字。于是只要主人顺口提一句小鲸（哪怕只是打招呼、
     * 或者说「小鲸在家吗」），小鱼整轮被静音。
     *
     * 现象二：「小鲸关着，小鱼照样不回答」——那是我上一版改坏的：
     * 原来还寄望「我让开，让插话闸接」，可插话闸的总开关也是 whaleOn，
     * 同一个 false 把它一起关上了，两边都以为对方在说，结果谁都没说。
     *
     * 所以：让路之后必须**自己把小鲸叫起来说**，不能寄望插话闸。
     *
     * 【2026-11-03 主人报「同时开小鱼和小鲸，小鲸说两轮、小鱼一句话不说」】
     * 上面那条「让路」就是真凶的另一半：
     *   · 这一轮主人点了小鲸 → 我整轮让开，一个字不说；
     *   · 让开之后我调 whaleMaybeReply 把小鲸叫起来 → 她答了一轮；
     *   · 可这轮走到收尾，群聊那段（GROUP_CHAT）又把「小鲸」列进 speakers
     *     （个性没打勾 = 每轮都说）→ 她对着同一句再答一轮。
     * 主人看到的：两条都是她的，小鱼一条没有。
     *
     * 现在只把**这一句**让给她，**这一轮**里就不再让群聊重复喊她 ——
     * 让路只在「她这一轮没被群聊叫过」时才成立，见 groupSpokeThisTurn。
     *
     * 【2026-11-03 第三报：她到底为什么答两遍】实测她两遍都出在同一处：
     * 让路分支 await 完 whaleMaybeReply 之后，发给下一趟的 messages 里已经带着
     * 她刚说的那句（`_who: 小鲸`），可群聊段照样把她列进 speakers ——
     * 因为记账只加进 `groupSpokeThisTurn` 这个**本轮局部**集合，
     * whaleMaybeReply 内部那条通道根本不认它。所以改成在会话上下留时间戳，
     * 见 markWhaleSpoke / whaleSpokeThisTurn。
     */
    const groupSpokeThisTurn = new Set();
    /**
     * 【2026-10-26 主人纠正：不是「点名才让她说话」】
     *
     * 上一版理解错了，写成「没点名就完全不叫她」——那样她是摆设，
     * 主人要的不是这个。主人原话：
     *   「不是点名小鲸才开口，是默认我在对小鱼说话而不是在对她说话」
     *
     * 所以这里只用来定**立场**，不用来拦人：
     *   · 点了她的名，或者小鱼被禁用  → 这句是冲她说的，她正常答；
     *   · 其余（绝大多数）           → 这句是冲小鱼说的，她仍可开口，
     *                                  但开口是在旁边补一句、提个醒，
     *                                  不是在回答主人这个问题。
     * 立场会传给 whaleMaybeReply，写进她的提示词里，由她自己把握分寸。
     */
    /**
     * 【她该不该接这句】—— 2026-10-27 补一条
     *
     * 原来只有两种情况算「冲她说的」：点了她的名，或者小鱼不在屋。
     * 漏了最要紧的一点：小鱼说了话、她也接了这句时，她**不知道**小鱼同时在答 ——
     * 于是两个声音各说一套，主人看到的就是「小鱼以小鲸的口吻答话」。
     * 那条提醒由 extraRule 传下去（见 extraRuleForBothOn）。
     */
    const __speaksToHer = __calledByName || __fishAway;
    /**
     * 【她已经以「一个人」的身份在这屋里了】—— 2026-10-31
     *
     * 主人纠正过我一次：「我希望每个智能体都是像小鱼一样的独立个体，
     * 你怎么把小鲸写成工具了」。所以她现在可能是这个会话的说话人（绑了她），
     * 也可能只是坐在屋里（群聊名单里有她）。
     *
     * 这两种情况下她的话由「主声」或「群聊」那条路说，这里就不要再插一句 ——
     * 否则同一轮里她会说两遍，主人看到的就是「她自己接自己的话」。
     */
    const __whaleIsSomeone = (() => {
      /** 【2026-11-02 主人第二次发火：把「她在屋」和「她有没有话要说」分开】
       *
       * 主人原话：「我说了小鱼与小鲸是否启用只与屏幕上方的两个按钮是否启用有关，
       * 为什么我把小鲸关了她特么还在说话？」
       *
       * 查下来是这一行在作怪：原来只要「她在群聊名单里 + 个性没打勾」就返回 true，
       * 于是主流程把插话闸**让开**，可群聊那条路（见下面 GROUP_CHAT 那段）这两条
       * 又都**不叫她**：
       *   · HOSTS 里的卡不看「屋里的人」那颗牌，只看 whaleOn —— 牌关了照样算开着；
       *   · 名单里根本没有小鱼（她永远是主声），所以「个性没打勾」这条对小鱼从没生效过。
       * 结果就是：她不在场时没人说话，在场时却有两处同时判「该由别人来说」，
       * 谁也没说 —— 小鲸这颗按钮关了，最后能开口的还是插话闸。
       *
       * 现在这一行只回答一件事：她的话是不是已经有另一条路负责说了（别重复）。
       * 而「她到底该不该开口」，交回主流程那个 if 里的 whaleOn(sessionId) 管 ——
       * 顶栏那颗按钮，就是唯一的开关。
       */
      try {
        // 她替这个会话说话 → 她的话由主声那条路说，插话闸让开
        if (sessionAgentId(sessionId) === AGENT_XIAOJING) return true;
        // 下面那条「她在屋里且不是叫才应」的让路已经删掉：它把「在场」当成了「该说话」。
        return false;
      } catch { return false; }
    })();
    /**
     * 【2026-10-29 主人发话：把「每轮自动补一句」从源头掐掉】
     *
     * 原来这里只有 whaleOn(sessionId) —— 一个「会话级开关」。
     * 开关一开，**每一轮**收尾都去问小鲸要不要接话，不管主人这一句叫没叫她。
     * 主人看到的现象就是：小鱼每答完一轮，后面总跟着一句披着小鲸样式的补充。
     *
     * 现在改成「叫她才应」：这一句是冲她说的（点了名 / 小鱼被禁用 / 她在群里且没被静音），
     * 才轮到她开口。其余时候我一轮说完就是我一个人的话，不追加、不补气。
     *
     * 立场（__speaksToHer）照旧传下去 —— 她真开口时，仍然知道自己是在跟谁说话。
     */
    const __whaleCalledToSpeak = __speaksToHer || __whaleIsSomeone;
    /**
     * 【2026-11-11 修·主人报「只开小鲸时，我发一条她连回两条」】
     *
     * 截图实证：一条「（愣了一下，尾巴尖慢慢翘起来）主人……突然这么说」，
     * 紧跟着又一条「（听到这三个字，顿了一下）嗯……我记下了」——
     * 两次**不同的生成**，不是重复落盘。
     *
     * 根因：主人是在顶栏【屋里的人】里关掉小鱼、把小鲸往上挪的，
     * **会话绑定的卡没变**，所以上面 `sessionAgentId(sessionId) === AGENT_XIAOJING`
     * 那行不命中；插话闸于是照开 → 她以主智能体身份答完一次，
     * 收尾又被叫去「说一句」→ 屏幕上两条。
     *
     * 判据改成**这一轮真正的主智能体**（屋里第一个开着的），
     * 口径跟 runAgent 的 `__mainIdForTurn` 一致：
     * 她自己就是主声时，她的回答由主声那条路负责，插话闸必须关。
     */
    const __mainIsWhale = (() => {
      try {
        return String(mainAgentId(sessionId, (id) => mateSwitchOn(id, sessionId)) || '') === AGENT_XIAOJING;
      } catch { return false; }
    })();
    /* 【2026-11-12 主人·旁观者模式收编】自发的收尾补一句，不再认 whale-on.json
     * 那张旧表（里面一堆历史残留的 true，主人早没开着她也冒出来）——
     * 认**功能页按会话挑的旁观者名单**：名单里有她才许自发开口；
     * 主人明确冲她说的（__speaksToHer）照旧，那不是旁观插话，是点她答话。 */
    const __spectWhale = (() => {
      try { return spectatorsOf(sessionId).includes('小鲸'); } catch { return false; }
    })();
    if (whaleOn(sessionId) && __whaleCalledToSpeak && !__quiet && !__busyTurn && !__mainIsWhale
        && (__speaksToHer || __spectWhale)) {
      const userTextNow = lastUserTextOf(session);
      if (userTextNow) {
        (async () => {
          try {
            /**
             * 【把「屋里还有谁」也一并告诉她】—— 2026-10-27 补
             *
             * extraRule 原来只放「工具是真的、别假装查过」那一条。
             * 现在把「小鱼在不在」也接进去 —— 这正是「两个人抢着答同一题」的根子：
             * 她根本不知道自己开口的时候屋里还有谁。
             */
            const __roomRule = __speaksToHer ? extraRuleForFishAway() : extraRuleForBothOn();
            await whaleMaybeReply({
              session, userText: userTextNow, send, sessionId, live,
              speaksToHer: __speaksToHer,
              extraRule: __noToolNote + __roomRule,
            });
          } catch (e) {
            console.warn('[whale] 她这次没接上：', String(e?.message ?? e));
            /**
             * 【她没接上，得留下痕迹】
             *
             * 以前这里只 console.warn —— 那条输出打在打包版的窗口进程里，
             * 主人看不见，我也读不到（没有日志文件）。
             * 结果就是「她一句话没说」这种时候，谁都不知道是没启动、
             * 启动了报错、还是她自己决定不说。
             *
             * 现在落一条到 whale-actions.log：以后一查就知道卡在哪一步。
             */
            try {
              const { logWhaleAction } = await import('./whale-presence.mjs');
              logWhaleAction('whale-catch-' + (e?.name || 'Error') + '：' + String(e?.message ?? e).slice(0, 200));
            } catch {}
          }
        })();
      }
    }

    // 这一轮已经说出来的字，实时挂在这儿。
    // 进程级兜底（installGuards 的 onFatal）在退出前会读这个字段补写最后一份草稿，
    // 免得「正好在两次自动写盘之间崩溃」时丢掉最后一小段。
    reg.draft = { text: '', reasoning: '', tools: [], startedAt: reg.startedAt };
    /**
     * 【主人插话时没说完的话，排在这儿】
     *
     * 见 /api/interject：插话不再 abort 当前这一轮，而是把话落盘 + 挂到这里。
     * 这一轮一收尾，下面的 finally 就把它们一条条接着答掉。
     * 这样主人干活中间随时能说话，手上的活也不白跑。
     *
     * 为什么放在 reg 上、不是全局：一轮一个队列，天然跟着会话走，
     * 轮次结束对象就没了，不会串到下一个人那儿。
     */
    // 登记这一轮：插话靠它找到「正在跑的那一轮」好 abort（0.9.26 语义）。
    runningTurns.set(sessionId, reg);

    /**
     * 这一轮不再跟 HTTP 连接绑死。
     *
     * 以前：浏览器一切走会话（或者刷新、关标签），req 的 close 就 abort，
     * 这一轮直接废掉——回复丢了，历史里只剩用户那句话。
     *
     * 现在：连接断了只是「没人看直播了」，模型继续跑、工具继续调、结果照常落盘。
     * 要真的停下，只有两条路：点「停止」按钮（/api/stop），或者插话（/api/interject）。
     *
     * 代价：没人看的轮次也会把 token 花完。所以界面上切走的会话会标个「在跑」，
     * 切回去还能看到进度。真不想让它跑，点停止就行。
     */
    reg.ac = ac;
    reg.done = done;
    try { if (typeof _releaseRegDone === "function") _releaseRegDone(); } catch {}
    runningTurns.set(sessionId, reg);
    /* 【2026-11-12 修·硬杀/崩溃零记账（主人钦定修续跑机制）】
     * 以前只有优雅退出（/api/app/quitting、/api/app/restart）才写续跑账 ——
     * taskkill /T /F、崩溃、断电这些「没有任何代码路径」的退出，账就是空的，
     * 开机 boot-resume-skip:none all=0，干了一半的活没人接着干（今晚实测）。
     * 修法：轮**开局**就记账（autoResume:true），正常跑完在收尾清掉 ——
     * 硬杀后残留的账，就是开机要自动续的那一轮。 */
    try {
      /* 【2026-12-20 修】text 不再记主人原话（同排队轮那条）：此刻「我说到哪」以
       * 草稿为准，taskLine 才记主人原话 —— 否则续跑词会把主人原话当「你当时正说到」。 */
      markInterrupted({
        sessionId,
        text: '',
        taskLine: lastUserLine(sessionId),
        intent: 'continue',
        autoResume: true,
      });
    } catch {}
    // 断线不 abort；只在记一笔，方便排查
    req.on('close', () => {
      if (!ac.signal.aborted) {
        if (!quietBoot) console.log(`[chat] 连接断了，但这一轮继续跑（session ${sessionId}）`);
      }
    });

    // 回退：发给模型的只有「有效历史」那份拷贝，日志本身一条不动。
    const view = effectiveIndexes(history, loadRewinds(session));
    let wireMessages = [...view.head.map((i) => history[i]), ...view.keep.map((i) => history[i])];
    /**
     * 【谁说的这句话】—— 2026-10-28 主人要「真的认为」，不是提示词哄
     *
     * 原来身份只影响两处：界面署名（_who，下划线字段发请求时被滤掉，模型看不见）、
     * 和 identityBlock 那段贴在最末尾的说明。于是模型看到的历史里，
     * 主人说的、披着小鲸身份说的、小鱼自言自语说的，全都是一个样：光秃秃一句话。
     * 它只能按人设那句「对用户的称呼：主人」默认当成主人在说。
     *
     * 现在标签长在消息本身：历史里每条 user 消息带 `[小鲸] 过来一下` 这样的头，
     * 模型读历史时看见的就是**两个不同的人在说话**，不是同一句话配一段解释。
     *
     * 只在发给模型的那份拷贝上拼（wireMessages），盘上那句一个字不改 ——
     * 界面靠 _text 画气泡，回退靠原文，都不能被前缀污染。
     */
    wireMessages = wireMessages.map((m) => {
      if (!m || m.role !== 'user') return m;
      if (m.context || m._identity) return m;              // 规则副本/身份说明不是人说的
      if (typeof m.content !== 'string' || !m.content.trim()) return m;
      const who = String(m._who || '').trim();
      if (!who) return m;                                    // 老消息：不标，跟以前一样
      /**
       * 【自己说的话不加标签】—— 2026-10-28 主人截图纠正
       *
       * 上一版对所有 _who 一刀切加前缀，于是用「小鱼」身份说话时，她那边看到的是
       *   [小鱼] （翻着手中的书）
       * 结果她不但没觉得那是自己想说的话，反而更确信「屋里还有个叫小鱼的」——
       * 截图里她在后面回「（赶紧凑过去看那本书）」。
       * 标签把「自言自语」硬生生变成了「第三方发言」，方向刚好搞反。
       *
       * 对小鱼自己说话 = 那就是她心里冒出来的念头，一个字都不加，直接就是她的话；
       * 只有「别人」才需要标签 —— 主人的不加（她本来就知道是谁），小鲸的要加。
       */
      if (who === '小鱼') {
        // 她自己说的话：不标前缀，但要在拷贝上打个跟，「是我在说」和「主人在说」不能混成一档，
        // 否则下面合并时会把主人前面那句一起吞进她的自言自语里。
        return { ...m, _whoMade: true };
      }
      if (who === '主人') return m;
      if (m.content.startsWith('[' + who + ']')) return m;   // 已经标过，别叠
      return { ...m, content: '[' + who + '] ' + m.content };
    });

    // 【同一个人在连着说，就拼成一段】逻辑在 src/merge-voice.mjs，注释和硬边界都写在那儿。
    // 抽出去是为了能真跑一遍验：同一份代码，测试调的和线上跑的是同一个函数。
    {
      const before = wireMessages.length;
      wireMessages = mergeSameVoice(wireMessages);
      if (wireMessages.length !== before) {
        console.log('[who] 合并了同一个人连说的 ' + (before - wireMessages.length) + ' 段');
      }
    }
    // 专业模式：把开场那两条（user + assistant）从这一轮真正发出去的内容里摘掉。
    //
    // 为什么不从 history 里删：那是会话记录，主人还能翻回来看；
    // 而且一删下次又「没开过场」，会再补一遍。所以只在这一刻的拷贝上摘。
    //
    // 【2026-10-28 修：原来是一句全文 filter，会把主人真说的「在吗」也摘掉】
    // 主人自己打一句「在吗」，内容跟开场白那句一模一样，isOpeningMessage 认不出来是谁说的。
    // 摘错了的后果是这一轮的模型**看不到主人说的话** —— 比多带两句前情严重。
    // 所以跟切身份那里用同一套两道锁：位置（开头那一对）+ 记号（openings.json 记过）。
    // 前情：只贴给模型看，不进会话记录。
    // 位置在 system（+上下文说明）之后、真正的对话之前 —— 模型读起来就是「之前聊过的」。
    //
    // 插入点为什么是 2 而不是 view.head.length：
    //   head 是 [system] 或 [system, context]，那个 context 是「设定与规则」的副本
    //   （agent.mjs 的 contextMessage，很多网关会丢 system，所以规则要发两遍）。
    //   插在 1 会把规则副本和前情拆开，规则副本就不挨着 system 了；插在 2 才是
    //   「设定 → 设定副本 → 前情 → 真正的对话」，读起来顺序对。
    //
    // 为什么不能插在 messages 上：runAgent 每轮开头会重建那两条（agent.mjs 61-80 行），
    //   而重建时会 map 出新对象、把带 context 的消息挤到 1 号位 —— 前情会被顶掉。
    //   所以前情是在「已经重建完之后」才贴上去的，就一次，不参与重建。
    // 会话里的 system 永远是设置里那套人设，前情一个字都不往里塞。
    {
      const pm = preludeContextMessage();
      /**
       * 【前情不许插进一对 tool 调用中间 —— 2026-10-30 修 · 干活鱼2 的 LLM HTTP 400】
       *
       * 真踩过，而且死得很冤：会话历史一旦被压缩，开头就成了
       *   system → 摘要(带 context) → assistant(tool_calls) → tool → …
       * 这时把前情硬插在 2 号位，前情（role:'user'）正好卡在
       * 「assistant(tool_calls)」和「它的 tool 结果」中间：
       *   system → 摘要 → 前情(user) → assistant(tc) → tool
       * 上游按 OpenAI 协议一验就拒：
       *   Messages with role 'tool' must be a response to a preceding message
       *   with 'tool_calls'
       * 于是这个会话**每一轮都 400**，主人说多少句「继续」都是石沉大海，
       * 界面上只剩一行 ⚠（干活鱼2 从 10/27 拖到 10/30 就是这个）。
       *
       * 规矩：**前情只能落在「安全缝」里** —— 前面是 system/摘要，或者前面那条
       * assistant 的 tool_calls 已经全部有了结果。落不进去就把前情送进「设定副本」
       * 那一格（1 号位，紧挨着 system）：那是它本来就合法的两个位置之一，
       * 绝不会把一组 tool 调用劈成两半。
       */
      if (pm) {
        const at = safePreludeSlot(wireMessages);
        if (at < 0) {
          console.log('[prelude] 找不到安全缝（前面是没配齐的 tool_calls），前情改贴到设定副本那一格');
          wireMessages.splice(1, 0, pm);
        } else {
          wireMessages.splice(at, 0, pm);
        }
      }
    }
    /** 前情那条消息的引用，日志里好认（没插就是 undefined） */
    const preludeRef = wireMessages.find((m) => m && m.context && !m._identity) ?? undefined;

    /**
     * 【这一轮说话的是谁】—— 身份功能（主人 2026-10-27 定）。
     *
     * 换身份之后她们要真的以为说话的不是主人，所以每轮现拼一段贴进去。
     * 贴的位置很讲究：
     *   · 不动 messages[0] 的 system —— 那是最稳的缓存前缀，改它整段缓存作废；
     *   · 别固定插在 index 2（前情已经占了那格，会挤掉它）；
     *   · 所以贴在**最后一条 user 消息之前**：模型读到它的时候正好还在处理那句请求，
     *     「谁在跟我说话」离得最近，最不容易被前面的内容冲淡。
     * 代价是每轮都进上下文 —— 几十个字，比缓存作废划算得多。
     *
     * 主人身份返回 null（出厂设定本来就写着主人），所以平时一分钱不花。
     */
    {
      /**
       * 【不止一段 —— 2026-10-28】原来这里只贴身份证那一段。
       * 现在还要把「这条是你自己说的、你心里浮上来的念头」那一条也贴进来（见 standaloneNote），
       * 所以 at 只算一次，两段一起插。
       */
      /* ══════════════════════════════════════════════════════════════
         【2026-11-13 主人钦点·换身份彻底渠道化】
         主人原话：「难道换身份实际上是在提示词里告诉她假装不知道吗？难道不是
         换身份后直接就彻底以小鲸的身份渠道发消息吗？」—— 实锤：她思考里那句
         「身份换了：现在小鲸是妹妹，我是姐姐小鱼，不必服从」不是代码写死的，
         是模型把每轮塞进去的解释块（「这一轮跟你说话的是谁」「名字就是名字，
         别在心里换算」「跟你说话的人一直没换」）自己拼出来的内心独白。

         现在改成真正的渠道化：
           · 说话人长在**消息本身** —— 历史 user 消息带 [小鲸] 前缀（上面那段）；
           · 人设/规矩里的「主人」由 retargetOwnerWords / retargetPersona 全文
             换成这一轮那个人的名字（这两处保留，是防她喊主人的兜底，不是解释）；
           · 不再往上下文里插任何「现在是谁在说话 / 别换算 / 没换过」的元叙述。

         回退：把 IDENTITY_PURE_CHANNEL 改成 false，旧解释块原样回来。
         ══════════════════════════════════════════════════════════════ */
      const IDENTITY_PURE_CHANNEL = true;
      const ib = identityBlock({ sessionId, speaker: 'fish' });
      const sn = standaloneNote(sessionId);
      const blocks = IDENTITY_PURE_CHANNEL ? [] : [ib, sn].filter(Boolean);
      if (blocks.length) {
        let at = -1;
        for (let i = wireMessages.length - 1; i >= 0; i--) {
          const m = wireMessages[i];
          if (m && m.role === 'user' && !m.context) { at = i; break; }
        }
        const bms = blocks.map((c) => ({ role: 'user', content: c, context: true, _identity: true, _sysNote: true }));
        if (at < 0) wireMessages.push(...bms);
        else wireMessages.splice(at, 0, ...bms);
      }
    }
    // 这一轮真正交给模型的形状，日志里留一份，排查时一眼看得出前情在不在
    console.log(
      '[prelude] 条数=' + wireMessages.length + ' 形状=' +
        wireMessages.map((m) => m.role + (m === preludeRef ? '(前情)' : m.context ? '(规则)' : '')).join(' → '),
    );
    /**
     * 【发出去之前最后一道体检 —— 2026-10-30】
     *
     * 上游认的是 OpenAI 协议的形状，有两条死规矩，哪条破了都是 HTTP 400：
     *   ① role:'tool' 前面必须是一条带同 id `tool_calls` 的 assistant；
     *   ② assistant 带 tool_calls 之后，那批结果必须紧接着到齐，中间不许插别的东西。
     *
     * 拼接的地方太多（前情、规则副本、身份说明、同人合并、专业模式清场、
     * 压缩摘要……），谁往里插一格都可能把一对 tool 调用劈成两半 ——
     * 干活鱼2 就是这么一句「LLM HTTP 400」躺了三天的。
     * 与其事后猜，不如出门前照一遍镜子：破了就在日志里指名道姓，
     * 这样下次再有人动拼接逻辑，一眼就能看出是哪一步弄坏的。
     */
    if (process.env.WHALE_DEBUG_WIRE) {
      const bad = [];
      const pending = new Set();
      wireMessages.forEach((m, i) => {
        if (!m) return;
        if (m.role === 'tool') {
          if (!pending.delete(m.tool_call_id)) {
            bad.push('#' + i + ' tool(' + String(m.tool_call_id ?? '').slice(0, 12) + ') 找不到对应的 tool_calls');
          }
          return;
        }
        if (pending.size) {
          bad.push('#' + i + ' ' + m.role + ' 插进了还没配齐的 tool_calls（欠 ' + [...pending].join(',') + '）');
        }
        if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
          for (const tc of m.tool_calls) if (tc && tc.id) pending.add(tc.id);
        }
      });
      if (pending.size) bad.push('尾巴上还欠结果：' + [...pending].join(','));
      console.log('[wire-check] ' + (bad.length ? '⚠ ' + bad.join(' / ') : '形状 OK'));
    }
    /**
     * wireMessages 是给模型的副本：回退掉的那些不能出现在上下文里。
     * 但模型这一轮新说的话（assistant / tool 轮）是 push 到 wireMessages 上的，
     * 必须接回 history，否则 session.messages 永远只有用户那句话 ——
     * 重启后打开会话就只剩自己的话（这个 bug 真发生过，别再删这段）。
     *
     * 为什么不用下标：runAgent 开头遇到「没有 context 消息」时会把整个数组清空重建
     * （见 agent.mjs 第 76-78 行），下标全错位，用下标会把 user 消息重复接一次。
     * 所以这里记「跑之前有哪些消息对象」的 Set，跑完只接不在集合里的那些。
     */
    const seenBefore = new Set(history);
    const wireSeenBefore = new Set(wireMessages);
    /**
     * 把压缩的结果接回正式历史。
     *
     * 【为什么必须要有这个】
     * compressHistory 是就地改它拿到的那个数组，而它拿到的是 wireMessages ——
     * 从 history 里按回退索引挑出来重拼的**副本**。所以以前压缩只改了副本：
     * 这一轮发给模型的是短的，可 history 一条没少、saveSession 存回去的还是那一大坨。
     * 下一轮又从同一份长历史开始压，再压一次，再白压一次。
     * 主人看到的就是「压缩弹了、历史一点没小、永远压不下去」。
     *
     * 【怎么接】
     * wireMessages 里除了这一轮新 push 的 assistant/tool，其余都是在 history 里出现过的同一批对象。
     * 压缩后还多一条 context:true 的摘要。所以：
     *   头部（history 开头那几条 role:system）保持不动，
     *   尾部 = history 里那些**还在 wireMessages 里**的对象（按 history 原顺序），
     *   摘要 = wireMessages 里那条带 summary 标记、且不属于 history 的。
     * 回退点的 at 是相对 history 的下标，删了消息下标就错位 —— 必须跟着重映射。
     */
    const commitCompression = () => {
      if (!Array.isArray(history) || !Array.isArray(wireMessages)) return false;
      const alive = new Set(wireMessages);
      /**
       * 这次新生成的那条摘要。
       *
       * 只认 summary && context 两个标记都在的 —— compress.mjs 造的摘要一定带 context:true。
       * 老版本压缩留下的摘要没有 context（盘上实测 14 条、白占 2 万 token），
       * 那种不能当成「这次的新摘要」，否则会被一直留在历史里滚下去。
       */
      const summaryMsg = wireMessages.find(
        (m) => m && m.summary && m.context && !seenBefore.has(m),
      ) || null;
      const beforeLen = history.length;

      /**
       * 压缩后还活着、原本就在 history 里的对象，按 history 原顺序挑出来。
       *
       * 同时把「老版本留下的裸摘要」（有 summary 标记、却没有 context 标记）剔掉：
       * 那是历史垃圾，压一次就该清一次，不然越攒越多，每轮都白烧 token。
       */
      const survivors = history.filter(
        (m) => alive.has(m) && !(m && m.summary && !m.context),
      );
      // 本来一条没少、也没有新摘要 —— 没真压过，别动
      if (survivors.length === beforeLen && !summaryMsg) return false;

      // 头部：history 开头连续的 system，再加上紧跟的那条 context 规则副本。
      // 判定必须和 rewind.mjs 的 headIndexes() 一模一样 ——
      // 那边认 system + context user 两条是头部，这边要是只认 system，
      // 规则副本就会被当成「对话尾巴」留下来，位置也会跑偏。
      //
      // 摘要不算头部（哪怕它带 context:true、正好落在 system 后面）：
      // 它是「可再次折叠的旧对话」。当成头部会把它永久冻在最前面，
      // 之后每次压缩都压不到它，历史里一份份摘要越堆越多。
      let headCount = 0;
      while (headCount < history.length && history[headCount]?.role === 'system') headCount++;
      if (history[headCount]?.role === 'user' && history[headCount]?.context
        && !history[headCount]?.summary) headCount++;
      const headPart = history.slice(0, headCount);
      const headSet = new Set(headPart);
      const tailPart = survivors.filter((m) => !headSet.has(m));

      const next = [...headPart];
      if (summaryMsg) next.push(summaryMsg);
      next.push(...tailPart);

      // 回退点重映射：老下标 -> 新下标（按对象找回位置）
      const posOf = new Map();
      next.forEach((m, i) => { if (!posOf.has(m)) posOf.set(m, i); });
      const rawRewinds = Array.isArray(session?.rewinds) ? session.rewinds : [];
      for (const r of rawRewinds) {
        if (!r || !Number.isFinite(Number(r.at))) continue;
        const oldAt = Number(r.at);
        if (oldAt < 0) continue; // -1 是本轮登记表，不算回退点
        const atObj = history[oldAt];
        if (atObj && posOf.has(atObj)) {
          r.at = posOf.get(atObj);
        } else {
          // 那条消息被压掉了：顺延到它后面最近一条还活着的
          let moved = oldAt;
          while (moved < history.length && !posOf.has(history[moved])) moved++;
          r.at = posOf.has(history[moved]) ? posOf.get(history[moved]) : next.length;
        }
        // hidden 记的是「被回退藏起来的下标」，那些消息压完多半已经不在了，
        // 留着这些下标只会误伤新位置的别的消息 —— 清掉。
        r.hidden = [];
      }

      history.length = 0;
      history.push(...next);
      console.log('[compress] 历史已同步进会话：' + beforeLen + ' → ' + next.length
        + ' 条（摘要 ' + (summaryMsg ? 1 : 0) + ' 条）');
      return true;
    };
    const committed = new Set();
    /**
     * 【存盘前把中段多出来的 system 清掉】—— 2026-10-26 修
     *
     * runAgent 每轮开头会重建 system：历史里 messages[1] 不是 context 时，
     * 它会 push 一条**全新的** system 进数组，跟着 wire 被接回历史。
     * 实测会话末尾多出一条一模一样的 system，越跑越多，几百条历史全被它逼着重发。
     * system 只该有一条、只在最前面。
     */
    const stripExtraSystem = (ms) => {
      if (!Array.isArray(ms)) return 0;
      let seen = 0;
      let removed = 0;
      for (let i = 0; i < ms.length; i++) {
        const m = ms[i];
        if (!m || m.role !== 'system') continue;
        seen++;
        if (seen > 1) { ms.splice(i, 1); i--; removed++; }
      }
      return removed;
    };

    const _orphanToolLogged = new Set();
    const reportOrphanTool = (tm) => {
      try {
        const _key = String(tm?.tool_call_id || '') + '|' + String(tm?.content || '').slice(0, 80);
        if (_orphanToolLogged.has(_key)) return;
        _orphanToolLogged.add(_key);
        diagLog('late-tool-no-owner', 'session=' + sessionId + ' tool_call_id=' + String(tm?.tool_call_id || ''));
        try { journalLiveEvent(sessionId, live, { type: 'tool_result_orphan', toolCallId: String(tm?.tool_call_id || ''), preview: String(tm?.content || '').slice(0, 2000), at: Date.now() }); } catch {}
      } catch {}
    };
    const commitWireBack = () => {
      let n = 0;
      /* 【2026-11-12】正常收尾（有话接回历史）= 上游活过来了 → 连败账清零，
       * 下一回再撞 503 从头数（连败才报警，单次永远静默）。 */
      try { if (wireMessages.length) upFailBook.delete(sessionId); } catch {}
      try {
      for (const m of wireMessages) {
        if (!m || wireSeenBefore.has(m) || committed.has(m)) continue;
        committed.add(m);
        // 只接对话轮次；system / context 是每轮重算的，不进历史
        if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'tool') continue;
        /* 【2026-12-06 改·`_sysNote` 要接回历史】
         *
         * 主人要求：AI 能看到的系统提示要像上下文一样落盘、也一样可被压缩。
         *
         * 这里原来一刀切 `if (m.context) continue` —— 而 `_sysNote` 全都带
         * context:true（那是给它「别在界面上冒充主人说话」用的），于是它连同
         * 人设副本一起被挡在历史外：写得进 wire、进不了 history、也就存不进文件。
         *
         * 现在按标记分：`_sysDropped` 的照旧不接（这一轮才生成的引子），
         * 其余 context 也照旧不接，只有 `_sysNote` 放行。 */
        if (m.context && m._sysNote !== true) continue;
        if (m._sysDropped === true) continue;
        /* 【2026-11-15 修·收起的旧工具结果副本被当成新消息接回历史】
         * collapseOldToolBodies 给模型那份换的是**新对象**，这里靠对象身份分不出
         * 新旧 → 每条都会 push 一次。实测一次续跑多出 238 条重复 tool
         * （tool_call_id 和前面一模一样，上游直接 400），主对话被挤到后面。
         * 认 `_collapsed` 记号，一律不接。 */
        if (m._collapsed === true) continue;
        // 开场那两条自己走 finishOpening，不走这里。
        // 不然开场白会被接两次：一次是 finishOpening 插的，一次是这里接的，
        // 历史里就出现两条一模一样的助手消息（这个 bug 真发生过，别删这段）。
        // 历史里已经有了这条（同一对象）就不用再接；
        // 开场那两条走 applyOpening / finishOpening 插进 history，对象一致，会走到这一句。
        if (seenBefore.has(m)) continue;
        /**
         * 【同一批工具调用只能进历史一次】—— 第二层保险
         *
         * 上面靠对象身份 + committed 记账，正常只有一次。可只要数组被换过一次，
         * 记账就失效，同一批 assistant(tool_calls) 会被再接一遍 —— 上游按
         * OpenAI 协议判非法直接 502，主人看到的就是「插了话她不理我」。
         * 这里按 tool_calls 的 id 拼指纹，最近的 40 条里有同样的就跳过。
         */
        if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
          const key = m.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',');
          const tailFrom = Math.max(0, history.length - 40);
          let already = false;
          for (let k = tailFrom; k < history.length; k++) {
            const h = history[k];
            if (!h || h.role !== 'assistant' || !Array.isArray(h.tool_calls)) continue;
            if (h.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',') === key) { already = true; break; }
          }
          if (already) continue;
        }
        /**
         * 【给我说的话盖个时间戳】
         *
         * 闸 A 靠「我最后一句离现在多久」判断要不要让她让一让。
         * 以前消息上根本没有时间字段，那个判据只能瞎猜。
         * 这里落盘前补一个 _at（毫秒），老消息没有就退回 0 —— 不影响读。
         */
        /**
         * 【内容已经收过就别再接】—— 2026-10-29 加的那道关，见 msgFingerprint 旁的说明。
         * 对象身份靠不住（数组会被换掉），内容靠得住。
         */
        if (alreadyCollected(history, m)) continue;
        /**
         * 【2026-11-18·画图会话吐出 270 万字符乱码的兜底】
         *
         * 现场：gpt-image 这类模型不走流式正文，而是把「工具参数 JSON + 一整张
         * ![image_x](data:image/png;base64,……)」**整段**塞进一条 assistant content。
         * 直播那条路有 makeInlineImageSink 跨块拦着，可这条是整段绕过它直接进
         * wireMessages → commitWireBack → 历史，两道闸都没过 —— 落盘 270 万字符、
         * 界面上全是英文字母、上下文还被算进 96 万 token。
         *
         * 这里在落盘前补最后一道：整段剥一次。图存成 png，路径记到 _images
         * （前端按 FileCard 画），正文里只留一句人话。幂等 —— 剥过一次就没有
         * data:image/ 了，下次自然跳过；流式那边处理过的正文也不会再有这个标记。
         */
        if (m.role === 'assistant' && typeof m.content === 'string'
            && (m.content.includes('data:image/') || m.content.includes('data:video/'))) {
          try {
            const _ex = extractInlineImages(m.content, 'inline');
            if (_ex.images.length) {
              for (const _im of _ex.images) {
                const _field = _im.kind === 'video' ? '_videos' : '_images';
                m[_field] = [...(Array.isArray(m[_field]) ? m[_field] : []), _im.path];
              }
              m.content = _ex.text;
              try { diagLog('inline-media', '落盘前剥出 ' + _ex.images.length + ' 个内联媒体'); } catch {}
            }
          } catch { /* 剥不出来就按原文走，别把这一轮搞崩 */ }
        }
        if (m.role === 'assistant' && !m._at) m._at = Date.now();
        /* 【2026-11-03 修·主讲人不是小鱼时，她说的话没署名】
         * 主人 2026-10-28 定过：身份名跟着消息一起存，画的时候直接用这份，
         * 不许看「现在是哪个身份」—— 否则一切换，满屏旧消息的署名全被刷掉。
         * 这条规矩以前只给开场白（2340）、__opMsg（7541）、userMsg（7569）做了，
         * 主人真正说的那些回复一条都没标 —— 落盘时就光秃秃一个 assistant。
         * 前端拿不到 who，只能退回「这一轮谁在说话」的兜底；眼下兜底算得对，
         * 可一旦换人当主讲、或者老消息跨会话重画，旧话就会被顶上新名字。
         * 这里补上：这一轮是谁当主讲，就把名字一起存进消息。
         * 小鱼不标（她就是默认身份，空署名＝小鱼，见 576/607 行那两处约定）。
         */
        /**
         * 【2026-11-17 第二刀·带 tool_calls 的 assistant 也必须署名】
         *
         * 上面那个判据原来还带着 `!Array.isArray(m.tool_calls)` —— 意思是
         * 「带工具调用的只是过程旁白，不算她说的话，不用署名」。
         *
         * 可主智能体一整轮干活，几乎**每条** assistant 都带 tool_calls
         * （她先在正文里说一句「我先看看」，然后挂一个 read_file）。
         * 于是真正干活的那个人，说的话一条署名都没有；
         * 等主人把别人拖上主讲位，这些旁白重绘时全挂上新人的名字 ——
         * 「不一定真的是她在说话」最典型的就是这一类。
         *
         * 现在不带这个条件：只要是她说的，正文里的话就署名。
         * 空正文（纯工具调用）也标 —— 界面不画它，但历史里躺着的是「谁在干活」，
         * 以后要查「这步是谁干的」就有据可依。
         */
        if (m.role === 'assistant' && !m._who) {
          try {
            const __mid = String(mainAgentId(sessionId, (id) => mateSwitchOn(id, sessionId)) || '');
            /**
             * 【2026-11-17 修·主人报「署名会变、不一定真的是她在说话」】
             *
             * 原来这里有个 `__mid !== AGENT_XIAOYU` —— 小鱼当主智能体时不写 _who
             * （旧约定：空署名 = 小鱼）。可一旦主人把她拖下去、换别人当主智能体：
             *   · 那些「空署名」的老消息，重绘时被 publicSession 兜底成**现在**的主智能体；
             *   · 结果满屏历史署名全换成新人 —— 明明是当年小鱼说的，现在挂着鲸鱼娘的名字。
             * 主人看到的「不一定真的是鲸鱼娘在说话」就是这个。
             *
             * 现在一律写死：谁当主讲就把名字存进消息，一条都不留空心。
             * 旧消息不用重写 —— publicSession 那边也改了：兜底只在**确实查不到**时用，
             * 而且不再跟着「现在谁主事」漂移。
             */
            if (__mid) {
              const __ag = getAgent(__mid);
              if (__ag && __ag.name) {
                m._who = String(__ag.name);
                m._whoId = String(__mid);
                if (__mid === AGENT_XIAOJING) m._whale = String(__ag.name);
                else if (__mid !== AGENT_XIAOYU) m._card = String(__mid);
              }
            }
          } catch { /* 标不上不影响说话 */ }
        }
        /* 【2026-11-18】盖轮次号：前端靠它判断「直播那半是不是已经落进历史」，不再靠正文比对 */
        if (!m._turn && live && live.turnId) m._turn = live.turnId;
        if (m.role === 'tool') {
          // 【#832】tool 结果必须贴回 owner 连续 tool 段，绝不盲 push 到尾部 user/收口之后
          if (insertToolIntoOwnerGroup(history, m, reportOrphanTool) === 'inserted') n++;
        } else {
          history.push(m);
          n++;
        }
      }
      } catch {}
      return n;
    };
    /**
     * 【A · 工具调用当场落盘】2026-10-27 主人要求。
     *
     * 以前只有整轮跑完才 commitWireBack()，中途重启/关窗口，
     * 这一轮跑过的工具调用一条都没进正式历史 —— 界面上只剩我说的话。
     * 现在每来一次 tool_end 就调这里：把已经齐了的工具组接进 history 并立刻写盘。
     *
     * 只接「齐了的」：assistant(tool_calls) 里每个 id 都等到结果了才接，
     * 不然历史里会留半截，上游按 OpenAI 协议判非法直接 502。
     */
    /**
     * 【2026-12-30 修·图片不许等轮末才贴到最下面】
     *
     * 以前内联大图（模型正文里的 base64 图）和 outbox 兜底图只攒在 sentFiles 数组里，
     * 整轮停下时才统一挂到「最后一条 assistant」的 _out 上，历史渲染又按「正文→_out→tools」
     * 画，于是中途发的图全被拖到轮末 —— 主人看到的「一停轮图片全挤最下面」就是这么来的。
     *
     * 正修法：图一到手就往「当前正在跑的那条 assistant」上挂（stashFile 同款判据：
     * 以本轮起点 turnStart 封底、倒着找最后一条非 context assistant；还没有就新建一条）。
     * commitToolsNow 落盘时把新挂上的图一并存盘；轮末兜底时若发现「当前条」还不是
     * 发生时那条（AI 又往下跑了几轮、甚至已收尾），就把图挪到发生时挂的那条上，
     * 而不是继续堆在最后一条。只有确实没挂上的漏网之鱼，才留在轮末那条兜底。
     * 同文件去重照旧（sameSentFile 认 key/内容签名，移动只留最新位置）。
     */
    const _fileCell = (f) => {  // 文件 → 它在盘上挂在哪条消息上（供轮末挪位用）
      try {
        const s = String((f && (f.key || f.path)) || '');
        if (!s) return null;
        for (let k = session.messages.length - 1; k >= 0; k--) {
          const m = session.messages[k];
          if (!m || !Array.isArray(m._out)) continue;
          if (m._out.some((x) => x === f || String((x && (x.key || x.path)) || '') === s)) return { idx: k, item: f };
        }
      } catch {}
      return null;
    };
    const commitToolsNow = () => {
      try {
        let added = 0;
        let toolAdded = 0;
        for (const m of wireMessages) {
          if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
          if (m.context || committed.has(m) || wireSeenBefore.has(m) || seenBefore.has(m)) continue;
          /**
           * 【2026-12-06 改·「工具还在跑」的那一组也要先落盘】
           *
           * 主人原话：「一切落盘机制都要求必须实时落盘，我不想看到手动停止，
           * 或退出重进后最新的那部分消息（包括工具调用消息等）没有落盘」。
           *
           * 为什么敢先落「缺结果的组」：发给模型的**不是** history，是 llm.mjs 再走
           * 一遍 `wireMessage()` 会补齐未闭合 id；后面迟到结果回来时由下面
           * `insertToolIntoOwnerGroup` 插回这条 owner 的连续 tool 段，不落到 user 后面。
           */
          const key = m.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',');
          const tailFrom = Math.max(0, history.length - 40);
          let already = false;
          for (let k = tailFrom; k < history.length; k++) {
            const h = history[k];
            if (!h || h.role !== 'assistant' || !Array.isArray(h.tool_calls)) continue;
            if (h.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',') === key) { already = true; break; }
          }
          if (already) { committed.add(m); continue; }
          committed.add(m);
          if (!m._at) m._at = Date.now();
          if (!m._turn && live && live.turnId) m._turn = live.turnId;
          history.push(m);
          added++;
        }
        // 【#832】即使本轮 assistant 早已落盘（added=0），后来跑完的工具结果也要照常接回 owner 组
        for (const m of wireMessages) {
          if (!m || m.role !== 'tool') continue;
          if (committed.has(m) || wireSeenBefore.has(m)) continue;
          const id = String(m.tool_call_id || '');
          if (!id) continue;
          const st = insertToolIntoOwnerGroup(history, m, reportOrphanTool);
          if (st === 'orphan') continue;
          committed.add(m);
          if (!m._turn && live && live.turnId) m._turn = live.turnId;
          if (st === 'inserted') toolAdded += 1;
        }
        if (!added && !toolAdded) return 0;
        // 记账之后立刻写盘 —— 这才是主人要的「重启后照样在」
        try { saveSession(session); } catch {}
        /* 【2026-11-16 修·重启后「她一下子吐出一大堆话」（搭建鱼 07:49，1534 字）】
         *
         * 草稿里的 text 是**整轮从头累计**的。可这一段的正文刚刚已经接进正式历史了，
         * 要是还留在草稿里，重启时 restoreDraftHalfTurn 会把十几分钟的零碎帖子
         * （「我先查一下」「现在跑回归」「文档行号对完了」…）全拼成一条上千字的
         * `_recovered` 消息补进历史 —— 屏幕上就是她一次性复述一遍刚才的流水。
         *
         * 草稿只该装「还没进历史的那一段」。所以这里提交完就把水位清掉。
         * draftTools 同理：工具流水也已经有卡片在历史里了。 */
        try {
          draftText = '';
          if (reg.draft) { reg.draft.text = ''; reg.draft.tools = []; }
          try { shouldDraft(0, true); } catch (e) {}
          saveDraft(sessionId, { text: '', reasoning: draftReasoning, toolCalls: [], startedAt: draftStartedAt });
          if (typeof dropDraft === 'function') { try { dropDraft(sessionId); } catch (e) {} }
        } catch (e) {}
        return added + toolAdded;
      } catch { return 0; }
    };    // 这一轮改过的文件先记在这条消息身上；回退到它时一起还原。
    const snap = {};
    if (userMsgRef) {
      userMsgRef._ws = snap;
      // 记忆本子也拍一张：回退到这一句时，本子退回到这一轮开始前的样子。
      // 记在消息上而不是 rewinds 里，是因为消息本身会被 saveSession 原样存下来。
      userMsgRef._mem = readMemory(sessionId);
    }

    try {
      /* ══════════════════════════════════════════════════════════════════
       * 【2026-12-22 加·会话模型选的是生图 / 生视频：这一句就是提示词】
       *
       * 以前左上角切到生图模型，发一句话会走 /chat/completions，上游直接 400
       * 「该模型不支持当前接口，生图模型只能通过图片接口调用」—— 图上不了屏。
       * 现在在这里分流：生图 → /images/generations，生视频 → /video/generations
       * 或 /videos（见 gen-video.mjs）。生成成功就把文件挂到 assistant 消息的
       * _out 上（FileCard 认 image/video，会直接画成图 / 播放器），失败就回一句
       * 人话，绝不把 base64 当正文漏出去。
       * 走完 send done 后 return，后面的 finally 照常负责存盘 / 清草稿 / 摘登记。
       * ══════════════════════════════════════════════════════════════════ */
      {
        let _mEp = null;
        try {
          const _ov = getOverride(sessionId);
          if (_ov && _ov.modelId) _mEp = endpointFor(_ov.modelId);
        } catch {}
        const _mKind = _mEp && (_mEp.kind === 'image' || _mEp.kind === 'video') ? _mEp.kind : '';
        if (_mKind) {
          const _prompt = String(message || (userMsgRef && userMsgRef._text) || lastUserLine(sessionId) || '').trim();
          const _doneAt = userMsgRef ? session.messages.indexOf(userMsgRef) : -1;
          if (_prompt) {
            send({ type: 'text', text: _mKind === 'image' ? '（正在生图，可能要一两分钟…）' : '（正在生视频，可能要几分钟…）', notice: true });
          }
          let _gen = null;
          if (!_prompt) {
            _gen = { ok: false, error: '要说一句要生成什么（比如「画一只猫」或「一只猫在草地上奔跑」）' };
          } else {
            try {
              if (_mKind === 'image') {
                const { generateImage, editImage } = await import('./gen-image.mjs');
                /* 参考图从哪来：① 这条消息带的图（优先，主人指着这张要改）
                 * ② 这条没带图，但说「把最近那张改成…」→ 用会话最近一张
                 * ③ 都没有 → 老老实实文生图 */
                /* 【1.1.81 多图参考】主人这条带几张图就把几张全当参考（gen-image 内按上限 16 截断、按顺序传 image[]），
                 * 不再只取最后一张。所以 editImage 的 images 是数组 + 顺序指代（提示词里说第一张/第二张才稳） */
                let _refs = [];
                try {
                  const _uImgs = userMsgRef && Array.isArray(userMsgRef._images)
                    ? userMsgRef._images.filter(Boolean) : [];
                  if (_uImgs.length) _refs = _uImgs.slice(0, 16);
                  else if (session._lastImage && looksLikeEditPrompt(_prompt)) _refs = [session._lastImage];
                } catch {}
                _gen = _refs.length
                  ? await editImage({ prompt: _prompt, images: _refs, ep: _mEp, prefix: 'chat', signal: ac.signal })
                  : await generateImage({ prompt: _prompt, ep: _mEp, prefix: 'chat', signal: ac.signal });
              } else {
                const { generateVideo } = await import('./gen-video.mjs');
                _gen = await generateVideo({ prompt: _prompt, ep: _mEp, prefix: 'chat', signal: ac.signal });
              }
            } catch (e) {
              _gen = { ok: false, error: String((e && e.message) || e) };
            }
          }
          const _now = Date.now();
          const _ok = Boolean(_gen && _gen.ok && _gen.path);
          let _say = '';
          let _msg = null;
          if (_ok) {
            const _name = String(_gen.path).split(/[\\/]/).pop() || (_mKind === 'video' ? 'video.mp4' : 'image.png');
            const _item = { path: _gen.path, name: _name, size: Number(_gen.bytes) || 0, kind: _mKind };
            _say = _mKind === 'image' ? '画好了。' : '视频生成好了。';
            _msg = { role: 'assistant', content: _say, _out: [_item], at: _now };
            try { if (live && live.turnId) _msg._turn = live.turnId; } catch {}
            /* 生出来的图记成这个会话的「最近一张图」：下一句「把它改成…」直接接着改 */
            if (_mKind === 'image') { try { session._lastImage = _gen.path; } catch {} }
            send({ type: 'text', text: _say });
            send({ type: 'files', items: [_item], at: session.messages.length });
          } else {
            const _why = String((_gen && _gen.error) || '没生成出来');
            _say = (_mKind === 'image' ? '没画出图：' : '没生成出视频：') + _why;
            _msg = { role: 'assistant', content: _say, at: _now };
            try { if (live && live.turnId) _msg._turn = live.turnId; } catch {}
            send({ type: 'text', text: _say });
          }
          session.messages.push(_msg);
          try { saveSession(session); } catch {}
          try { noteTurnDigest(sessionId, session); } catch {}
          emitTurnEndJournal(sessionId, 'media-fail', { ok: false, turnId: live && live.turnId, startedAt: live && live.startedAt });
          try { send({ type: 'done', usage: null, at: _doneAt, model: _mEp.model || '', turnTexts: [_say] }); } catch {}
          try { res.end(); } catch {}
          return;
        }
      }

      // 开场那一对已经在上面补进 history 了（seedOpeningMessages 是定稿文本，不跑模型）。
      // 这里以前是「让模型现场编开场白」的老写法，靠 session._openingUser 传值；
      // 定稿之后全库再没有任何地方给 _openingUser 赋值，这段只会拿到 undefined 然后崩。
      // 2026-10-26 删掉 —— 症状：发消息必报 Cannot read properties of undefined (reading '_got')。

      // 这一轮的草稿：边跑边落，进程中途没了也能把已经说的话捡回来。
      // 只在这一轮内部有效，整轮收尾时（下面 finally）会删掉。
      let draftText = '';
      /**
       * 【2026-11-17 加·流式内联图收集器】
       *
       * 出图模型有时候不走 /images/generations，而是把整张 PNG 的 base64
       * 直接塞进聊天正文。老代码在**每个 chunk** 上跑一次正则，
       * 而流式会把 base64 切成无数小块 → 正则永远匹配不上 → 整段 base64
       * 顺着 draftText 写进气泡，主人看到的就是一大串乱码。
       * 现在换成跨块收集（详见 src/inline-image.mjs 的注释）。
       */
      const _imgSink = makeInlineImageSink('inline');
      let draftReasoning = '';
      const draftTools = [];
      const draftStartedAt = Date.now();
      const shouldDraft = makeDraftThrottle();

      /**
       * 【这一轮没有人替主人答，就照常自己答】—— 2026-10-30 改
       *
       * 以前这里有一条「点名小鲸 → 小鱼整轮让开」，主人 2026-10-30 明确要删：
       * 「把念到小鲸名字你就不说话这种类型设定删了」。
       * 现在没有了：名字只当普通字眼看，我照常答；她开不开麦只由她自己的开关决定。
       */

      /**
       * 【2026-11-01 主人要：按竖列顺序说话 · 排在小鱼上面的人先说】
       *
       * 主人原话：「我希望是排序在上面的先说话」。
       *
       * 难点：小鱼是这一轮的主声，她的回答在主流程里跑完才轮到群聊段。
       * 竖列里排在她上面的人，必须在她之前开口，否则「排序决定先后」对小鱼不成立。
       *
       * 做法：在她开跑之前，先让「排在她上面 + 开着 + 这轮没说过」的人各说一句。
       * 落盘/推流沿用群聊那套（role:'user' + _who），所以翻历史时看得出是谁说的。
       */
      try {
        /**
         * 【resume 时不开口】—— 2026-11-01 严检第二轮
         *
         * resume = 接着已经落盘的历史继续跑（插话之后用），主人并没有说新话。
         * 这时候再把上面的人各喊一遍，等于他们无缘无故又重复一次。
         * 6728/6769/6802 行都明确写着「resume 不做这些」，这里跟着守同一条规矩。
         */
        /* 【2026-11-09 主人重做·这段整个停用】
         * 旧口径是「排在小鱼上面的人先开口」，因为小鱼写死当主声。
         * 新口径：名单第一个开着的**就是**主智能体 A，她必须最先说
         * （A 看主人 → B 看主人+A → C 看主人+A+B）。A 上面没人，
         * 所以这段没有存在意义，留着只会让 B 抢在 A 前面、破坏链式可见。
         * 真要回退用 XY_LEGACY_ABOVE=1，默认永不触发。 */
        if (process.env.XY_LEGACY_ABOVE === '1' && process.env.GROUP_CHAT !== '0' && !resume) {
          const _order = groupAgentIds(sessionId).map((x) => String(x));
          const _fishAt = _order.indexOf(String(AGENT_XIAOYU));
          const _above = _order.filter((id, idx) => {
            if (_fishAt < 0) return true;          // 名单里没有小鱼：全算上面
            return idx < _fishAt;
          });
/** 只要真能说话的（开着、不是小鲸那种叫才应、也不重复点名挑） */
          const _cands = _above
            .filter((id) => id !== String(AGENT_XIAOYU))
            .filter((id) => {
              try { return mateSwitchOn(id, sessionId); } catch { return false; }
            })
            /**
             * 【2026-11-10 拆·艾特删除后这条成了坑】
             *
             * 原来这里：quiet 名单里的人，只有这句话里**出现她的名字**才让她开口。
             * 主人当天删掉艾特功能，界面上那个勾选框也撤了 —— 于是这条规则只剩半个身子：
             * 主人再也设不了它，但老配置里勾过的人会**永远不说话**，
             * 而且他在界面上找不到任何开关可以打开（勾选框没了）→ 典型的「查不出来的哑巴」。
             *
             * 现在直接放行：开着的牌都说话。字段留着不删（老会话文件里还有），但不再挡人。
             * 要恢复艾特时，从 git 历史（v0.9.46）把这段拿回来即可。
             */
            .filter(() => true)
            /**
             * 【小鲸刚才要是已经答过，就别再喊她一遍】—— 2026-11-01 严检补
             *
             * whaleMaybeReply 在主流程前面就调过了；她要是开了口，
             * 群聊段靠 whaleSpokeThisTurn 拦住她。我这一段在更后面，
             * 不做同样的判断，她就会**说两遍**。
             */
            .filter((id) => {
              if (String(id) !== String(AGENT_XIAOJING)) return true;
              try { return !whaleSpokeThisTurn(sessionId); } catch { return true; }
            });
          try {
            console.log('__DBG_CANDS ' + JSON.stringify({ order: _order, fishAt: _fishAt, above: _above, cands: _cands }));
          } catch {}
          if (_cands.length) {
            const { speakAsCard } = await import('./group.mjs');
            for (const _id of _cands) {
              if (ac.signal && ac.signal.aborted) break;
              const _agent = getAgent(_id);
              if (!_agent) continue;
              try {
                const _out = await speakAsCard({
                  agent: _agent,
                  messages: session.messages,
                  sessionId,
                  signal: ac.signal,
                });
                const _said = String((_out && _out.text) || '').trim();
                if (!_said) continue;
                groupSpokeThisTurn.add(String(_id));
                /**
                 * 【落盘标记要跟群聊段一致】—— 2026-11-01 严检补
                 *
                 * 群聊段写的是 _card（自建卡的身份证）+ _who（署名）；
                 * 只有小鲸才写 _whale。上一版不分青红皂白全塞 _whale，
                 * 会让前端和后续判断把她当成小鲸。
                 */
                const _isWhale = String(_id) === String(AGENT_XIAOJING);
                const _msg = {
                  role: 'user',
                  content: '[' + _agent.name + '] ' + _said,
                  at: Date.now(),
                  _who: _agent.name,
                };
                if (_isWhale) _msg._whale = _agent.name;
                else _msg._card = String(_id);
                session.messages.push(_msg);
                try { saveSession(session); } catch {}
                try { send({ type: 'agent', agentId: _id, who: _agent.name, text: _said }); } catch {}
              } catch (_e) {
                try { console.warn('[order] 上面的人没说出来：', String(_e && _e.message ? _e.message : _e)); } catch {}
              }
            }
          }
        }
      } catch (_e) {
        try { console.warn('[order] 提前开口这步出错（不影响小鱼照常答）：', String(_e && _e.message ? _e.message : _e)); } catch {}
      }
      /* 【2026-11-01 主人：谁排第一谁就是这屋的主智能体】
         干活的这张卡由名单决定，不再写死小鱼。mainAgentId 返回名单里第一个「开着」的人；
         空串表示是小鱼（沿用老约定）。拿不到就退回小鱼，绝不让这一轮因为身份问题挂掉。 */
      let __mainIdForTurn = '';
      try { __mainIdForTurn = String(mainAgentId(sessionId, (id) => mateSwitchOn(id, sessionId)) || ''); } catch { __mainIdForTurn = ''; }
          /* 2026-11-02 前端卡死修复：碎片合并累加器（本轮专用） */
          const _opAcc = Object.create(null);
          const _opLast = Object.create(null);
      /* 【2026-11-11 修·stashFile 不许挂到上一轮】本轮起点：此刻最后一条正主 user 消息的下标。
       * 闭包创建时取一次就够 —— runAgent 的 refreshSystem 重建的是 wire（history.slice() 副本），
       * session.messages 不动，这个下标全程安全（scripts/check-stashfile-turn.mjs 第三组钉的就是这条）。
       * 往回找 assistant 时以它封底：本轮还没有自己的回复就老老实实新建一条，
       * 绝不把 worker 发的文件挂到上一轮那句去。 */
      const turnStart = (() => {
        try {
          const ms = session.messages;
          for (let q = ms.length - 1; q >= 0; q--) {
            const m = ms[q];
            if (m && m.role === 'user' && !m.context) return q;
          }
        } catch {}
        return -1;
      })();
      /* 【2026-12-30】图一到手就挂到「当前那条 assistant」并落盘（位置 = 发生点）。
       * 没挂上就老老实实留给轮末兜底；挂上后下轮的 commitToolsNow 还会再存一次盘。
       * 判据跟 stashFile 完全同款（turnStart 封底 + 倒着找最后一条非 context assistant；
       * 本轮还没有就新建）。同份文件出现两次 → 旧卡跟着走、新卡落在新的发生点。 */
      const stashNow = (f) => {
        try {
          if (!f || !f.path) return false;
          const ss = session;
          if (!ss || !Array.isArray(ss.messages)) return false;
          let ix = -1;
          for (let q = ss.messages.length - 1; q >= Math.max(0, turnStart); q--) {
            const m2 = ss.messages[q];
            if (m2 && m2.role === 'assistant' && !m2.context) { ix = q; break; }
          }
          if (ix < 0) { ss.messages.push({ role: 'assistant', content: '', at: Date.now() }); ix = ss.messages.length - 1; }
          if (!f.sig) { const _s = fileSigOf(f.path); if (_s) f.sig = _s; }
          const pvOld = Array.isArray(ss.messages[ix]._out) ? ss.messages[ix]._out : [];
          const pv = pvOld.filter((x) => x !== f && !sameSentFile(x, f));
          for (let k = 0; k < ss.messages.length; k++) {  // 同份旧卡在别的条上 → 搬走，不留两张
            if (k === ix || !Array.isArray(ss.messages[k]._out)) continue;
            const kept = ss.messages[k]._out.filter((x) => !sameSentFile(x, f));
            if (kept.length !== ss.messages[k]._out.length) ss.messages[k]._out = kept;
          }
          pv.push(f);
          ss.messages[ix]._out = pv;
          f._cell = ix;   // 记发生时挂在哪：轮末若「当前条」已前进，就按这个把图挪回去
          try { saveSession(ss); } catch {}
          return true;
        } catch { return false; }
      };
      const { usage, lastUsage, files: sentFiles } = await runWithToolContext({ sessionId, snap, signal: ac.signal, outbox: null,
        /* 【2026-11-11 加·askApproval 真注入】
         * 2026-11-10 三方审计抓的静默失效：ui-guard.askApproval 读 exec.askApproval，
         * 可全仓没有任何一方提供这个函数 —— 危险操作全都走「主人没有点头」分支还报绿。
         * 现在在这里把通道接上：SSE 推 ask_approval 给前端 → 前端弹确认框（「她要动：xx」）
         * → 点允许/不许 POST /api/ask-approval → 这里 resolve。
         * 【失败关闭】60 秒没答复 = 不许；这一轮被掐（abort）也算不许 ——
         * 问不到主人就不动，绝不「问不到就自己决定」。
         *
         * 【2026-11-18 改】逻辑抽成 makeAskApproval 了 —— 因为另外三处
         * （worker 派发 / 续跑 / 断流恢复）也要用同一份，不能只有主轮有。 */
        askApproval: makeAskApproval({ send, notifyDesktop, signal: ac.signal }),
        pushEvent: (ev) => { try { send(ev); } catch {} }, stashFile: (f) => {
        try {
          const ss = (typeof session !== 'undefined' && session) ? session : null;
          if (ss && Array.isArray(ss.messages) && f) {
            /* 【2026-11-11 修·不许挂到上一轮】倒着找 + 以本轮起点封底：
             * turnStart 是闭包创建时记下的「本轮起点」下标。本轮还没有 assistant
             * 就回 -1，走下面「新建一条」的分支。（scripts/check-stashfile-turn.mjs
             * 实测四种判据里只有这个写法 4/4 全对。）
             * 不能用「最后一条 user 之后」——主人中途插话（steer 会 push 一条 user）
             * 会把本轮最终回复排除掉；也不能从 turnStart 往后找第一条——
             * 会命中工具调用那条哑巴 assistant。 */
            let ix = -1;
            for (let q = ss.messages.length - 1; q >= Math.max(0, turnStart); q--) {
              const m2 = ss.messages[q];
              if (m2 && m2.role === 'assistant' && !m2.context) { ix = q; break; }
            }
            if (ix < 0) { ss.messages.push({ role: 'assistant', content: '', at: Date.now() }); ix = ss.messages.length - 1; }
            const pvOld = Array.isArray(ss.messages[ix]._out) ? ss.messages[ix]._out : [];
            /* 【2026-12-25】同一份（key 或内容相同）→ 移走旧条目，只留最新这张（放在末尾） */
            if (f && f.path && !f.sig) { const _s = fileSigOf(f.path); if (_s) f.sig = _s; }
            if (f) {
              const pv = pvOld.filter((x) => x !== f && !sameSentFile(x, f));
              pv.push(f);
              ss.messages[ix]._out = pv;
              try { saveSession(ss); } catch {}
            }
          }
        } catch {}
      } }, (() => {
        /* 【2026-11-16 主人钦点】他每发一句话（主消息，不是插话），都先提醒一句：
         * 先整理清单，再按清单上没做完的活决定要不要拉子Agent。
         *
         * 只拼在**发给模型的那份拷贝**上（wireMessages）：
         *   · 不进 history、不落盘 → 不会越堆越多；
         *   · 界面不画（context 标记）→ 屏幕上只有主人自己那句话；
         *   · 插话走 /api/interject，压根不经过这里 → 天然只作用于主消息。
         */
        try {
          /* 【2026-11-16 主人钦点·让每个会话的 AI 都知道自己叫什么】
           *
           * 原话：「为什么每个会话的ai都不知道自己的会话名是什么？我希望能随会话名的变化
           * 动态知道自己的会话名现在叫什么。」
           *
           * 做法：每轮开头把**当前**会话名带进去（只拼在发给模型的拷贝上，不进历史）。
           * 她在这一轮里改了名，下一轮这条就是新名字 —— 不用重启、不用刷新。
           *
           * 名字还是「新会话」时把起名规矩一并给她：按「正在干的活 + 自己是谁」起
           * 【xx鱼】【xx猫】【xx人】，用 rename_session 落下去。
           *
           * 【2026-11-18 主人改时机：十句之后才催她起名】
           *
           * 原话：「把插件【会话起名】回滚成一开始的样子，然后仅在一开始的样子上改为
           *        主人发十条消息后」。
           *
           * 「一开始的样子」= 这一段：**她自己**按人设、按正在干的活用 rename_session 起，
           * 没有第二个模型插一脚（所以 auto-name.mjs 那套外挂已经拆掉，见 git 记录）。
           * 改的只有**时机**：以前第一轮只要名字还叫「新会话」就催 —— 可她那时只看见一句话，
           * 起出来的名字经常跟后面真正干的事对不上（主人早抱怨过）。
           * 现在攒够十句才催：上下文够了，名字才真的像这个会话在干什么。
           */
          const _nameNow = String(session.title || '').trim() || '新会话';
          const _userSaidCount = (() => {
            try {
              return (Array.isArray(session.messages) ? session.messages : [])
                .filter((m) => m && m.role === 'user' && !m.context && !m._sysNote).length;
            } catch { return 0; }
          })();
          const _nameAsk = (_nameNow === '新会话' && _userSaidCount >= 10)
            ? ('\n主人已经跟你说了 ' + _userSaidCount + ' 句，这个会话还叫「新会话」—— '
              + '现在给它起个名字（rename_session）：按你们一路在干的活 + 你自己的身份，'
              + '鱼就叫「xx鱼」、猫娘类叫「xx猫」、人类或别的身份叫「xx人」，2~6 个字。'
              + '起完接着干。')
            : '';
          /* 【2026-11-22 主人要求·清单那段从开场提示里撤掉】
           *
           * 主人原话：「把我发送消息（非插话消息）后显示的关于列清单的系统提示内容删掉」。
           *
           * 删的是这一整段（原来按实时清单分三种说法：没建清单催你建、清单没做完催你照做、
           * 全勾完了说别回头）。它每轮都重申一遍「先整理清单」，正是让她反复回去
           * 重排清单、越翻越觉得自己没做完的那根线。
           *
           * 清单这件事本身没废：底线里还写着「做任务前必须先列清单再做」，
           * 进度块（progressBlock）也照旧把清单末尾带上；只是**不再在开场提示里
           * 单独喊一遍**。所以这里留空，不再拼 _planLine。
           */
          /* 【2026-11-16 加·上一轮想清楚的结论，跨轮带一句】
           * 只带结论不带原文：她上一轮那两万字思考留在历史里给自己看，
           * 这一句（≤200 字）才是「我现在脑子里装着什么」，防的是重新想一遍。 */
          let _thinkEcho = '';
          try { _thinkEcho = lastTurnThink(sessionId); } catch {}
          wireMessages = wireMessages.concat([{
            role: 'user',
            content: '【每轮开始·第一条】' + '\n' + TURN_MODE_HINT + '\n当前会话名：「' + _nameNow + '」。' + _nameAsk
              + (_thinkEcho ? '\n上一段我想清楚的：' + _thinkEcho : '')
              + '\n如果需要跑回归以及耗时长的工具调用时，请优先让子Agent跑。',
            context: true,
            /**
             * 【2026-11-17 主人要求·这条提示用完就撤】
             *
             * 原话：「把我发消息（非插话消息）后会出现的系统提示在小鱼Agent
             *        调用过三次工具调用后，自动在所有上下文、摘要等所有地方删除，
             *        直到我下一次发消息（非插话消息）时才再出现」
             *
             * 意思是：它只在开头定个调（判断闲聊还是干活、叫什么名、清单在哪），
             * 一旦真干起来了（工具调过 3 次）就该退场 —— 留着只会每圈重申一遍
             * 「你要先整理清单」，把她按在原地反复对齐。
             *
             * 实现：打标记，agent 的工具循环里数到第 3 个工具就把它从 messages 里摘掉。
             * 因为它本来就是 context 消息（不进历史、不进摘要），摘掉即彻底消失。
             */
            _turnStartHint: true,
            /* 【2026-12-06】跟 `_sysNote` 的区别：这条是**每一轮现拼的定调引子**，
             * 不是「发生过的一件事」。落盘只会变成每轮一条的废话（以前就踩过）。
             * 显式标 `_sysDropped`，读盘/接回历史时一律退货 —— 有无这条标记是门禁的判据。 */
            _sysDropped: true,
          }]);
        } catch {}
        return runAgent({
        messages: wireMessages,
        sessionId,
        snap,
        /* 【1.1.111 删】freshUserTurn 已随重复守卫拆除：runAgent 不再有此参数，账本清零口径一并删净。 */
        // 压完立刻落盘。压缩是就地改 wireMessages（= session.messages 的浅拷贝，
        // 里面是同一批消息对象），不存的话这一轮中途退出，下次打开还是压缩前那一大坨。
        onCompressed: async () => {
          // 先把压缩结果接回正式历史，再落盘 —— 顺序反了的话存回去的还是压缩前那一坨。
          try {
            commitCompression();
          } catch (e) {
            console.warn('[compress] 接回历史失败：', String(e?.message ?? e));
          }
          try {
            saveSession(session);
          } catch (e) {
            console.warn('[compress] 落盘失败：', String(e?.message ?? e));
          }
        },
        // 【她中途也能插一句话 —— 2026-11-01 主人报】
        // 主人原话：「事实上，在你说话工作过程中，其他智能体说不了话，发不出来消息」
        // 以前她只在收尾时被叫一次，我开长活就几十分钟没人问她 —— 不是她不说，是没人问。
        // 这里每轮调模型前敲一下，节流由 lastWhaleTickAt 兜住（见下），不许连累这一轮。
        onRoundTick: async ({ round }) => {
          try {
            /* 【2026-11-12 旁观者模式·替换原来的 whaleOn 闸】
             * 主人报「我没启用小鲸，她是怎么冒出来的」——旧闸只认 whale-on.json，
             * 那张表里有条目就开口。现在改成：本会话在功能页选了旁观者（名单非空）才允许，
             * 而且旁观者不能跟主智能体相同、纯闲聊（这轮还没跑过工具）不插话。 */
            const __spect = spectatorsOf(sessionId);
            if (!__spect.length) return;
            /* 旁观者不能跟「屋里的人」重名（主人 2026-11-12 定）：
             * 主智能体固然不行，排进接话名单的也一律让位 —— 同一个人
             * 一边干活一边旁观，屏幕上就是「她自己回答自己点评」。
             * 静音的也算在屋里（人在屋里就占了身份）。 */
            const __resident = new Set(residentNamesOf(sessionId));
            const __who = __spect.find((n) => n && !__resident.has(String(n).trim()));
            if (!__who) return;
            /* 纯闲聊不插话：从本轮起点到现在，一个工具都没跑过 → 安静看着 */
            const __worked = (() => {
              try {
                const ms = Array.isArray(session.messages) ? session.messages : [];
                for (let k = ms.length - 1; k >= Math.max(0, turnStart); k--) {
                  const m = ms[k];
                  if (m && (m.role === 'tool' || (Array.isArray(m.tool_calls) && m.tool_calls.length))) return true;
                }
              } catch {}
              return false;
            })();
            if (!__worked) return;
            /**
             * 【2026-11-11 修·主人报「只开小鲸时她连回两条」】
             *
             * 这一轮的主智能体本来就是她的时候，她正在正常回答，
             * 再叫她「看进度说一句」= 让她自己跟自己说第二轮，屏幕上就是两条
             * （截图：一条「愣了一下，尾巴尖慢慢翘起来」，一条「听到这三个字，顿了一下」）。
             *
             * 口径跟收尾那个插话闸、跟 runAgent 的 agentId 用同一个 __mainIdForTurn。
             */
            if (String(__mainIdForTurn || '') === AGENT_XIAOJING) return;
            const now = Date.now();
            // 节流：至少隔 120 秒，且最多每 3 轮敲一次 —— 别每轮都叫她（烧钱又吵）。
            if (now - lastWhaleTickAt < 120000) return;
            if (round % 3 !== 0) return;
            lastWhaleTickAt = now;
            await whaleMaybeReply({
              session,
              userText: '',
              send,
              sessionId,
              live,
              speaksToHer: false,
              whoName: __who,
              extraRule: '（这是我干活干到一半，不是你刚说完话。看着进度，想说一句就说，没什么想讲就一个字都别回。）',
            });
          } catch (e) {
            try { console.warn('[whale] 中途插话失败：', String(e?.message ?? e)); } catch {}
          }
        },
        // 没喊别的安全词就是「待在当前档」——新会话天然是「人设」档；
        // 喊了别的词就临时切过去，这句话说完仍继续保持那一档，直到再切回来。
        /* 【2026-11-01 主人：谁排第一谁就是这屋的主智能体】这一轮用哪张卡的身份干活 */
        agentId: __mainIdForTurn,
        safeMode: modeInfo.switched,
        safeWord: modeInfo.word || '',
        signal: ac.signal,
        onEvent: (ev) => {
          // 边收边存草稿：进程被杀 / 断电时，已经说出来的字不至于全丢。
          // 正式历史仍然只在整轮跑完后接（commitWireBack），草稿只是保险。
          if (ev.type === 'text') {
            /* 【2026-11-02】notice（连接断了 / 工具还在跑 / 量了量 token）是提醒，不是她说的正文。
             * 记进草稿的话，刷新后草稿被灌回气泡，屏幕上就是「一句话说到半截换行」。
             * 正文照旧记，提醒丢掉。 */
            if (ev.notice) { /* 只发不记 */ }
            else {
            // 【2026-10-31 拦截内联大图】
            // 有的生图模型不在 /images/generations 出图，而是把整张 PNG 的 base64
            // 塞进聊天正文：![image_1](data:image/png;base64,...) —— 一次能到 266 万字符。
            // 直接放进 draftText 会：①界面涌出一堆英文字母 ②上下文被撑爆 ③每段都重写盘，卡死。
            // 这里当场把这种内联图抠出来存文件，正文里只留一句人话。
            if (ev.text) {
              try {
                /* 【2026-11-17 改·整段喂给收集器，不再逐块正则】
                 * 必须**每一块都喂**：标记 `data:image/` 本身就可能被切在两块之间。
                 * 收集器会把「可能是标记前半截」的尾巴扣住，其余原样吐出来。 */
                const _ex = _imgSink.push(String(ev.text));
                if (_ex.images.length) {
                  for (const im of _ex.images) {
                    try { const _f8 = { path: im.path, kind: im.kind || 'image' }; stashNow(_f8); sentFiles.push(_f8); } catch {}
                  }
                }
                if (_ex.text !== ev.text) ev = { ...ev, text: _ex.text };
              } catch { /* 收集器出问题就按原文走，别把这一轮搞崩 */ }
            }
            draftText += ev.text;
            // 同步到 reg.draft：进程兜底退出前会读它补写最后一份，见 installGuards
            if (reg.draft) reg.draft.text = draftText;
            if (shouldDraft(draftText.length)) {
              saveDraft(sessionId, {
                text: draftText,
                reasoning: draftReasoning,
                toolCalls: draftTools,
                startedAt: draftStartedAt,
              });
            }
            }
          } else if (ev.type === 'reasoning') {
            draftReasoning += ev.text;
            if (reg.draft) reg.draft.reasoning = draftReasoning;
            /**
             * 【2026-11-17 主人要求·断流/重启也不能失忆，一个字都要留】
             *
             * 思考以前只进内存（draftReasoning），进程一重启就整段没了 ——
             * 实测重启后 draft-restored 只剩几十字，前面几千字思考全丢，
             * 她接着干活时只能从零重新推理（这也是"反复重来"的一个来源）。
             *
             * 现在：思考也跟正文一样走节流写盘（同一套 throttle，不额外加 IO）。
             * 断流时 agent 会发 flush_draft，这里强制写一次，见下面那个分支。
             */
            if (shouldDraft(draftReasoning.length)) {
              saveDraft(sessionId, {
                text: draftText,
                reasoning: draftReasoning,
                toolCalls: draftTools,
                startedAt: draftStartedAt,
              });
            }
          } else if (ev.type === 'flush_draft') {
            /* 【2026-11-17 加】断流那一刻的强制落盘。
             * agent.mjs 检测到流被掐断、已经有半截正文时发这个事件，
             * 这里无视节流立刻写一份 —— 之后就算进程被杀、被重启，
             * 草稿也能把已经说出来的字灌回历史，一个字不丢。 */
            try {
              if (ev.text) draftText = draftText || String(ev.text);
              if (reg.draft) { reg.draft.text = draftText; reg.draft.reasoning = draftReasoning; }
              saveDraft(sessionId, {
                text: draftText,
                reasoning: draftReasoning,
                toolCalls: draftTools,
                startedAt: draftStartedAt,
              });
              diagLog('flush-draft', sessionId + ' text=' + draftText.length + ' reason=' + draftReasoning.length);
            } catch { /* 落盘失败不许影响重连 */ }
          } else if (ev.type === 'tool_start' || ev.type === 'tool_end') {
            draftTools.push({ type: ev.type, name: ev.name, at: Date.now() });
            if (reg.draft) reg.draft.tools = draftTools;
            // 干工具活的时候必须也落盘：主人在这一步看到的界面是「她说了要做，然后半天没动静」，
            // 这时候重启 / 关窗口 / 断电，如果只有文字草稿，那就是一片空白 —— 看起来像她什么都没干。
            // 所以每次工具开始/结束都强制写一份（force=true 无视节流）。
            saveDraft(sessionId, {
              text: draftText,
              reasoning: draftReasoning,
              toolCalls: draftTools,
              startedAt: draftStartedAt,
            });
            // 【A · 当场落盘】每跑完一个工具，就把已经齐了的工具组接进正式历史并写盘。
            // 这样进程被关/断电/重启，重启后那些【跑命令】【写文件】照样画得出来。
            if (ev.type === 'tool_end') commitToolsNow();
          }

          /**
           * 【2026-11-17】收尾前把内联图收集器里压着的东西放干净。
           *
           * 压着的一般只有两种：① 几句话的尾巴（可能是标记前半截，一直扣着）；
           * ② 一张还没等到收尾符的图。到 done/aborted 就该吐出来了 ——
           * 不吐就是「最后半句话凭空消失」或者「图存下来了但正文没提它」。
           */
          if (ev.type === 'done' || ev.type === 'aborted' || ev.type === 'flush_draft') {
            try {
              const _f = _imgSink.flush();
              if (_f.images.length) {
                for (const im of _f.images) {
                  try { const _f9 = { path: im.path, kind: im.kind || 'image' }; stashNow(_f9); sentFiles.push(_f9); } catch {}
                }
              }
              if (_f.text) {
                draftText += _f.text;
                send({ type: 'text', text: _f.text });
              }
            } catch { /* 吐不出来就算了，别影响收尾 */ }
          }

          if (ev.type === 'aborted') send({ type: 'aborted' });
          else if (ev.type === 'compressed') send({ type: 'compressed', before: ev.before, after: ev.after, removed: ev.removed, error: ev.error });
          else if (ev.type === 'compressing') send({ type: 'compressing' });
          else if (ev.type === 'reasoning' || ev.type === 'text') {
            /* 【2026-11-02】提醒单独发、不攒进 _opAcc —— 攒进去就跟正文粘成一段，
             * 前端再也分不出哪句是提醒，只能整段当正文画（就是那个「中途换行」）。 */
            if (ev.notice) { send({ type: 'text', text: ev.text, notice: true }); }
            else {
            /* 2026-11-02 前端卡死修复：碎片合并
             * 【2026-11-11 改·正文单独一档】
             * 实测（CDP 逐跳对照 14 次上屏全部一致）：上屏间隔中位 **130ms**，
             * 其中 80ms 是前端 nudgeLive 的 setTimeout，剩下的节拍由这里决定 ——
             * 服务端 120ms 才攒一批 20 字推出去，前端再快也只能等下一批。
             * 上游本身是 11ms 一块、2 字一块、166 字/秒，被这个窗口攒成了「一卡一卡」。
             *
             * 所以只把**正文（text）**收紧到 6 字 / 40ms（约一帧多一点），
             * reasoning **一个字都不动**，仍是 24 字 / 120ms ——
             * 思考链本来就没人逐字读，而它的事件数一旦放大到上万条，
             * 会把 live.items 压坏（实测过 8325 条 reasoning 把正文挤没的事故）。
             * 两条路分开设档，就是为了「正文跟手、思考不炸」。 */
            const _k = ev.type;
            _opAcc[_k] = (_opAcc[_k] || '') + String(ev.text || '');
            const _n = Date.now();
            const _minChars = _k === 'text' ? 6 : 24;
            const _maxWait = _k === 'text' ? 40 : 120;
            /* 【_opLast 必须跟着更新】它是「上一次真的发出去的时刻」这个基准。
             * 漏更新的话 `_n - _opLast` 永远为真，节流退化成「每块都发」= 等于关掉合并。 */
            if (_opAcc[_k].length >= _minChars || _n - (_opLast[_k] || 0) >= _maxWait) {
              send({ type: _k, text: _opAcc[_k] });
              _opAcc[_k] = '';
              _opLast[_k] = _n;
            }
            }
          }
          else if (ev.type === 'sentfile' && ev.file) {
            /* 【2026-11-06 主人报「文件根本没出现在聊天界面」】
             *  病根：send_file 工具是往 pushEvent 里推 { type:'sentfile' } 的，
             *  但上面这张 onEvent 只认 text/reasoning/tool_start/tool_end ——
             *  sentfile 落到 else 外面，一个分支都不命中，直接被丢掉。
             *  前端 index.html 里那段 ev.type === 'sentfile' 永远收不到，卡片自然画不出来。
             *  补上：照样先 flush 攒着的碎片，再原样转给前端。 */
            for (const _k of ['reasoning', 'text']) {
              if (_opAcc[_k] && _opAcc[_k].length) { send({ type: _k, text: _opAcc[_k] }); _opAcc[_k] = ''; }
            }
            send({ type: 'sentfile', file: ev.file, note: ev.note || '' });
          }
          else if (ev.type === 'tool_start' || ev.type === 'tool_end') {
            /* 【2026-11-02 主人报「消息显示不全、文字和工具条串在一起」】
             *  碎片合并会把 text/reasoning 攒在 _opAcc 里。工具事件一到，
             *  如果先发工具条再发文字，画面上就变成「工具条插在句子中间」。
             *  所以发工具事件之前，先把攒着的碎片按原顺序冲出去。 */
            for (const _k of ['reasoning', 'text']) {
              if (_opAcc[_k] && _opAcc[_k].length) { send({ type: _k, text: _opAcc[_k] }); _opAcc[_k] = ''; }
            }
            /**
             * 【2026-11-27 修·短句被内联图收集器扣住 → 工具卡跑到开场白前面】
             *
             * 内联图收集器在 idle 态**恒定扣住末尾 24 字**（IDLE_HOLD，为了能剥掉
             * 被切碎的 `<img src="` 前缀）。这本来只是几十毫秒的事，
             * 但工具事件一到，上面只冲了 _opAcc，被收集器扣住的那 24 字还在里面压着 ——
             * 于是「我看看这个文件。」这种十几字的开场白整句发不出去，
             * 屏幕上先弹出工具卡，那句话要等到这一轮结束才补出来，顺序整个反了。
             *
             * 实测：全库 2209 段 assistant 正文里 246 段（11.1%）短于 24 字，
             * 这些段在实时屏幕上会**整段消失**。
             *
             * 这里用 drainIdle 而不是 flush：只吐文字、绝不动正在收的图
             * （flush 会把半张图提前存下来，后面真正的 base64 块就漏成乱码了）。
             */
            try {
              const _dg = _imgSink.drainIdle();
              if (_dg) {
                draftText += _dg;
                if (reg.draft) reg.draft.text = draftText;
                send({ type: 'text', text: _dg });
                if (shouldDraft(draftText.length)) {
                  saveDraft(sessionId, {
                    text: draftText,
                    reasoning: draftReasoning,
                    toolCalls: draftTools,
                    startedAt: draftStartedAt,
                  });
                }
              }
            } catch { /* 吐不出来就照旧，别把工具卡耽误了 */ }
            /* 【2026-11-11 加】ts 跟着转发：前端实时流的工具卡也算耗时 */
            /* 【2026-11-27 修·ms 被吞在转发这一跳】
             * agent.mjs:2800 明明算好了 `ms: _durMs` 一起发出来，
             * 可这里转发时只挑了 id/name/ok/output/images —— **ms 就丢在这一行**。
             * 后果：实时看到的工具卡永远不显示耗时（刷新页面走历史反而有，因为
             * 历史那条是 items.js:495 从 t.ms 读的）。前端 items.js:709 早就
             * 写好了 `ms: Number(it.ms) || 0`，等的就是这个字段。
             * 补上即可，不用动别处。 */
            if (ev.type === 'tool_start') send({ type: 'tool_start', id: ev.id, name: ev.name, args: ev.args, ts: ev.ts });
            else send({ type: 'tool_end', id: ev.id, name: ev.name, ok: ev.ok, output: ev.output, images: ev.images || 0, ms: ev.ms || 0 });
          }
        },
      });
      }));   /* 【2026-11-16 修·这里原来写成 })()); —— 立刻调用了那个箭头函数，
              * 于是 runWithToolContext 收到的第二个参数是 Promise 不是函数，
              * AsyncLocalStorage.run 当场抛「Function.prototype.apply was called on #<Promise>」。
              * 结果：每次发消息 130ms 就 error，界面上只闪一下「正在发消息」。 */
      // [usage-debug] 这一轮跑完了，看看用量到底有没有
      try {
        const dbg = (await import('node:fs')).appendFileSync;
        const dir = (await import('node:path')).join((await import('./config.mjs')).config.dataDir, '.state');
        (await import('node:fs')).mkdirSync(dir, { recursive: true });
        dbg((await import('node:path')).join(dir, 'usage-debug.log'),
          new Date().toISOString() + ' usage=' + JSON.stringify(usage) + ' userMsgRef=' + (userMsgRef ? 'YES' : 'NO') + '\n');
      } catch {}
            // 把这一轮模型说的话接回正式历史，再算「用户那句话」的下标
      /* 2026-11-02：收尾 flush —— 最后那点没攒够 60 字的碎片必须补发，
       *  否则屏幕上会少掉尾巴上的几个字（看着像被截断）。 */
      try {
        for (const _k of ['reasoning', 'text']) {
          if (_opAcc[_k] && _opAcc[_k].length) { send({ type: _k, text: _opAcc[_k] }); _opAcc[_k] = ''; }
        }
      } catch {}
      /**
       * 【2026-11-27 修·这 24 字以前真的发不出去】
       *
       * 上面那个收尾 flush 只冲了 `_opAcc`（碎片合并那层），**没冲 `_imgSink`**
       * —— 而内联图收集器 idle 态恒定扣住末尾 24 字（IDLE_HOLD）。
       *
       * 那原本不是问题：13708 行有个 `done` 分支会 flush 收集器。
       * 可 **`done` 是服务端自己 send 的**（14595 行），
       * 压根不经过 agent 的 onEvent（`grep "type: 'done'" src/agent.mjs` 是空的）
       * —— 那条分支永远不执行。而 `flush_draft` 只在断流时发。
       *
       * 结果：正常跑完一轮，最后 24 字永远烂在收集器里，屏幕比历史少一截，
       * 刷新页面（前端从历史重画）才回来。实测 34 字的句子只上屏 10 字，
       * 丢的是「数据很干净，没有异常。然后她抬起头，说了句晚安。」
       *
       * 这里用 flush 而不是 drainIdle：这是**真收尾**，
       * 还在 b64 态的半张图也该尽力存下来，否则图就永久丢了。
       */
      try {
        const _f = _imgSink.flush();
        if (_f.images.length) {
          for (const im of _f.images) {
            try { const _f9 = { path: im.path, kind: im.kind || 'image' }; stashNow(_f9); sentFiles.push(_f9); } catch {}
          }
        }
        if (_f.text) {
          draftText += _f.text;
          if (reg.draft) reg.draft.text = draftText;
          send({ type: 'text', text: _f.text });
        }
      } catch {}
      commitWireBack();

      /**
       * 【每轮自动往本子记一笔】
       *
       * 主人原话：「退出后我再进你后面记忆没了，小鲸的记忆不应该是独立于会话之外吗」
       *
       * 查出来的病根：本子（.state/memory/<id>.md）以前只有两个地方会写 ——
       *   ① 主人手动点「记一条」 ② 发文件时顺手记一句
       * 正常聊完一轮，一个字都不落盘。所以重开页面，后面聊的全没了，
       * 本子里只剩一条「发了文件：xxx.png」—— 主人看到的就是「你没记忆」。
       *
       * 小鲸为什么记得？因为她的本子是她自己主动拿笔写的，不靠程序。
       * 我这支笔，程序从来没递到我手上。这里补上。
       *
       * 【为什么不用模型来写摘要】
       * 每轮多调一次模型，又慢又花钱，还可能在断网时整个卡住。
       * 就记「主人说了什么 + 我回了什么」的头一句，纯文字、当场落盘、不花钱。
       * 300 字上限，appendDigest 里自动截；满了会把最旧的挪进归档段，一条不丢。
       */
      try {
        /* 【2026-12-22 统一·记忆本】主轮、续跑、叫醒轮共用 noteTurnDigest（一份实现），
         * 不再在这里内联第二份——两处口径一漂移就会变成「主轮记的和续跑记的不一样」。
         * 开关、主人原话过滤、工具摘要都在 helper 里；抛错照旧落到下面的 flush 兜底。 */
        noteTurnDigest(sessionId, session);
        /* 【#478-丙·保守边界】全局主记忆本（my-memory）保持模型主动写，不做程序自动摘——防污染：程序机械摘要只进会话本（noteTurnDigest），全局本的 appendRolling 查重/截断在 my-memory.mjs 现成、刻意不启用自动路。 */
        emitTurnEndJournal(sessionId, 'main', { ok: true, turnId: live && live.turnId, startedAt: live && live.startedAt });
      } catch (e) {
          if (!e?.__skip) console.warn('[memory] 这一轮没记进本子：', String(e?.message ?? e));
          /* 【2026-11-02 修·显示不全】上面那个大 try 里攒着的碎片（_opAcc），
           *  一旦中途抛错就直接跳到这里，收尾 flush 根本轮不上 —— 主人看到的
           *  就是「话说到一半没了，只剩几个碎片」。出错也要把攒着的发出去。 */
          try {
            for (const _k2 of ['reasoning', 'text']) {
              if (_opAcc[_k2] && _opAcc[_k2].length) { send({ type: _k2, text: _opAcc[_k2] }); _opAcc[_k2] = ''; }
            }
            /* 【2026-11-27 加】出错时也要把内联图收集器压着的尾巴放出去 ——
             * 否则「话说一半就没了」这个老毛病换个地方再犯一次。 */
            const _fErr = _imgSink.flush();
            if (_fErr.images.length) {
              for (const im of _fErr.images) { try { const _f9 = { path: im.path, kind: im.kind || 'image' }; stashNow(_f9); sentFiles.push(_f9); } catch {} }
            }
            if (_fErr.text) { draftText += _fErr.text; send({ type: 'text', text: _fErr.text }); }
          } catch {}
        }
      /**
       * 她的思考过程（reasoning）存到盘上。
       *
       * 【为什么要存】原来 reasoning 只活在流里：界面上「想」那块一闪而过，
       * 进程一重启、或者切到别的会话再切回来，这段就永远没了 —— 可它恰恰是
       * 「她为什么这么答」的唯一线索。回头翻聊天，只看得到结论看不到思路。
       *
       * 【存哪儿】存在这一轮**最后那条 assistant** 的 `_reasoning` 上。
       * 挂在最后一条而不是第一条，是因为一轮里可能有七八条 assistant（中间夹着
       * 工具调用），思考是伴着头一条开始的、但收尾的说法在最后一条，
       * 界面上折叠块画在结论旁边才读得顺。
       *
       * 【为什么字段名带下划线、为什么不会被模型看见】
       * llm.mjs 的 wireMessage 用的是白名单（WIRE_KEYS = role/content/name/
       * tool_calls/tool_call_id），下划线开头的字段一个都发不出去 ——
       * 所以不用额外写剥离逻辑，模型永远看不到自己的旧思考（看到了它会顺着念下去）。
       *
       * 【为什么先挑 assistant 再存整段】
       * 一轮里的 reasoning 是连续的（多次请求之间的思考会被 draftReasoning 累加）。
       * 不细分到每次请求，是因为界面上就是一个「想过」的折叠块，分太细没人看。
       */
      if (draftReasoning && draftReasoning.trim()) {
        try {
          let target = null;
          for (let i = history.length - 1; i >= 0; i--) {
            const m = history[i];
            if (!m || m.role !== 'assistant' || m.context) continue;
            // 只挂这一轮新接进来的那条，别糊到上一轮的回复上
            if (seenBefore.has(m)) break;
            target = m;
            break;
          }
          /**
           * 【2026-11-08 修·「柜子里没有思考链」的真因】
           *
           * 主人反复问：「柜子里没有思考链，柜子上却写『想了 1 段』」。
           *
           * 查下来：写入条件太苛刻 —— 只认「这一轮**新加**的 assistant 消息」。
           * 可一轮里很常见只有工具调用、没有新的说话（或者最后那条早就在
           * seenBefore 里），循环第一脚就 break，`target` 一直是 null，
           * 思考整段丢掉。实测那个 99 条 assistant 的会话，**一条 reasoning 都没有**。
           *
           * 退一步：找不到「这一轮新的」，就挂到当前会话最后一条非 context 的
           * assistant 上。位置可能不完美，但比丢掉强 —— 界面上那个折叠块
           * 就是根据这个字段画的，没有字段就整块消失。
           */
          if (!target) {
            for (let i = history.length - 1; i >= 0; i--) {
              const m = history[i];
              if (!m || m.role !== 'assistant' || m.context) continue;
              target = m;
              break;
            }
          }
          /**
           * 【2026-11-16 晚·别再拿整轮大段盖掉按圈存好的思考】
           *
           * agent.mjs 现在每一圈都把自己的思考挂在自己那条 assistant 上（_reasoning）。
           * 以前这里是「整轮拼一段挂最后一条」，会把那些按圈存的字段全部重复一遍 ——
           * 界面上就变成「最后一块很大 + 前面几块也在」，或者老规矩下只剩最后一块。
           * 所以：这一轮已经有按圈存的了，就不再塞合并版；没有才退回老兜底。
           */
          const _hasPerRound = history.some((m) => m && m.role === 'assistant'
            && typeof m._reasoning === 'string' && m._reasoning.trim());
          if (target && !_hasPerRound) {
            target._reasoning = draftReasoning.trim();
            try { console.log('[reasoning] 已存 ' + target._reasoning.length + ' 字'); } catch {}
            /* 【2026-11-16 加·跨轮只带「结论那一行」】
             * 原文留给她自己看（_reasoning），跨轮要的只是一句结论：
             * 下一轮开头以 context 消息拼回去，省两个数量级的 token，
             * 也不依赖上游对 reasoning_content 的兼容。 */
            try {
              const _line = digTurnThink(draftReasoning);
              if (_line) saveTurnThink(sessionId, _line);
            } catch { /* 写不进去不影响这一轮 */ }
          } else {
            try { console.warn('[reasoning] 没找到可挂的 assistant，' + draftReasoning.length + ' 字丢掉'); } catch {}
          }
        } catch (e) {
          console.warn('[reasoning] 没存下来：', String(e?.message ?? e));
        }
      }
      /**
       * 小鲸这一轮说过的话，挂成一条单独的消息。
       *
       * 【为什么要单独一条，而不是并进我这轮的回复里】
       * 主人要的是「她能说话」——那就得一眼看出哪句是她说的。
       * 并进我的气泡里，就还是我在转述，跟以前没区别。
       *
       * 打 _whale 标记：前端认出它，画成另一个人的气泡（名字、颜色都不一样）；
       * 模型那边也看得见（_whale 只是个普通字段，不影响对话）。
       */
      {
        /**
         * 【一句话只许播一次】—— 2026-10-27 修
         *
         * 主人报：「我问小鲸问题，小鲸回了两次，一模一样的两句。」
         *
         * 真因就在这块：whaleMaybeReply 那边已经把话 send 给她、也写进历史了，
         * 这里又从她的信箱（takeWhaleSays）里取一遍，再推一次、再插一次 ——
         * 屏幕上就成两个气泡，会话里成两条 assistant。
         * whale-voice.mjs 自己的注释里早就写着这句警告：
         *   「可上面 pushWhaleSays 已经把话放进信箱了，server 每轮收尾时
         *    会 takeWhaleSays 取出来播一遍 —— 两边各播一次，主人就看见两条。」
         * 现在信箱只剩一个用处：**把它清空**，免得下一轮又把这句老话取出来。
         * 真正的话由 whaleMaybeReply 那条路负责（它同时管着推流、落盘、押后）。
         */
        try {
          const { takeWhaleSays } = await import('./whale-voice.mjs');
          const leftover = takeWhaleSays(sessionId);
          if (leftover && leftover.length) {
            /**
             * 【2026-11-01 修·ask_subagent 说的话永远落不了盘】
             *
             * 主人报了两次「等好一会才同步、不确定中间的话丢没丢」，根子就在这。
             *
             * 原来这里不看情况，一律整批丢掉。理由是「whaleMaybeReply 已经播过、落过盘了，
             * 这里再播一次就重复」—— 这个理由对【她主动开口】那条路是成立的，
             * 可 ask_subagent（我叫她跑腿）走的根本不是那条路：
             *
             *   subagent.mjs 里 pushWhaleSays() 把她的结论塞进信箱
             *   → whaleMaybeReply 从头到尾没参与
             *   → 唯一能接住她的就是这里
             *   → 结果被当成「重复」整批扔掉。
             *
             * 表现：她的话推到了界面（看得见），但会话文件里一条都没有（刷新就没了）。
             *
             * 现在按「这轮她到底走没走过 whaleMaybeReply」分流：
             *   走过  → 说明它已经落盘了，这里的确实是重复，丢掉（原逻辑）
             *   没走过 → 这些话没人接，交给 landWhaleSay 落盘
             */
            const spokeByMaybe = (() => {
              try { return !!whaleSpokeThisTurn(session); } catch { return false; }
            })();
            if (spokeByMaybe) {
              console.log('[whale] 信箱里还有 ' + leftover.length + ' 句 —— whaleMaybeReply 已落盘，丢弃避免重复');
            } else {
              let landed = 0;
              for (const one of leftover) {
                const t = String((one && one.text) || '').trim();
                if (!t) continue;
                try {
                  landWhaleSay({ session, sessionId, text: t, send: (typeof send === 'function' ? send : null), live: null });
                  landed++;
                } catch (e) {}
              }
              console.log('[whale] 信箱里 ' + leftover.length + ' 句 → whaleMaybeReply 没跑，已补落盘 ' + landed + ' 句');
            }
          }
        } catch (e) {
          console.warn('[whale] 清信箱失败：', String(e?.message ?? e));
        }
      }
      // 「发文件」发出去的东西挂到最后那条助手消息身上：
      // 跟着会话一起落盘，重开窗口还画得出来；点一下就能预览 / 下载。
      /* 【2026-10-30 主人原话】「中途退出重启相当于打断，也不会显示你发的任何文件」
       * 原来这段只在「这一轮正常跑完」时才执行 —— 点停止、中途重启、断线全跳过，
       * 画好的图 / 发出去的文件就凭空消失了（文件其实在盘上，只是没记进会话）。
       * 现在：找不到落脚点就自己补一条助手消息，绝不因为「没地方挂」而丢掉。 */
      {
        /* 【2026-12-30 修·轮末兜底不再把中途图搬到底部】
         * 已当场挂过（stashNow / stashFile 记了 _cell）的图：留在发生时那条上，
         * 「当前条」已前进就按 _cell 挪回去（其实 stashNow 挂之后除同份重发外没人搬它，
         * 这一挪只防 commitToolsNow/收尾把「新当前条」误接管）。真没挂上的才走下面的
         * 老兜底：挂到最后一条 assistant。去重口径一字不改。 */
        const msgs = session.messages;
        const _allSent = Array.isArray(sentFiles) ? sentFiles.filter(Boolean) : [];
        const sent = [];
        for (const _f of _allSent) {
          if (_f && typeof _f._cell === 'number') {
            const _cell = _fileCell(_f);
            if (_cell && _cell.idx !== _f._cell && msgs[_f._cell]) {
              const _src = msgs[_cell.idx];
              const _oi = _src && Array.isArray(_src._out) ? _src._out.indexOf(_cell.item) : -1;
              if (_oi >= 0) {
                _src._out.splice(_oi, 1);
                const _dst = Array.isArray(msgs[_f._cell]._out) ? msgs[_f._cell]._out : [];
                if (!_dst.includes(_cell.item)) _dst.push(_cell.item);
                msgs[_f._cell]._out = _dst;
              }
            }
            delete _f._cell;  // 内部记账用完即删，不进盘（_out 条目会落盘，带 _ 前缀也别留）
            continue;  // 已挂好，不进轮末兜底集合
          }
          sent.push(_f);
        }
        if (sent.length) {
          let idx = -1;
          for (let k = msgs.length - 1; k >= 0; k--) {
            const m = msgs[k];
            if (m && m.role === 'assistant' && !m.context) { idx = k; break; }
          }
          if (idx < 0) {
            msgs.push({ role: 'assistant', content: '', at: Date.now() });
            idx = msgs.length - 1;
          }
          // 合并而不是覆盖：同一轮可能分几次发，前一批不能被后一批冲掉。
          /* 【2026-11-15 主人定】同一文件重复发送 → 自动移除旧卡片，只留最新那张。
           * 顺序：① 先算本次的 key 集合；② 把前面所有消息 _out 里的同 key 条目清掉；
           *       ③ 再用「上一批 + 本次」的干净合并写回本轮（同 key 已去重）。 */
          const _newKeys = new Set(sent.map((x) => String((x && x.key) || (x && x.path) || "")));
          /* 【2026-12-25】内容签名也进集合：同一张图换了路径再发一份，旧卡同样清掉 */
          for (const _x of sent) {
            if (!_x) continue;
            if (!_x.sig) { const _s = fileSigOf(_x.path); if (_s) _x.sig = _s; }
          }
          const _newSigs = new Set(sent.map((x) => String((x && x.sig) || "")).filter(Boolean));
          const _dupOfSent = (x) => {
            if (!x) return false;
            if (_newKeys.has(String(x.key || x.path || ""))) return true;
            const _xs = String(x.sig || "") || fileSigOf(x.path);
            return !!(_xs && _newSigs.has(_xs));
          };
          for (let _k = 0; _k < msgs.length; _k++) {
            if (_k === idx) continue;
            const _mo = msgs[_k]._out;
            if (!Array.isArray(_mo) || !_mo.length) continue;
            const _kept = _mo.filter((x) => !_dupOfSent(x));
            if (_kept.length !== _mo.length) msgs[_k]._out = _kept;
          }
          const prev = Array.isArray(msgs[idx]._out) ? msgs[idx]._out : [];
          const merged = prev.filter((x) => !_dupOfSent(x));
          const _dedupSent = [];
          for (const it of sent) {
            if (!it) continue;
            /* 【2026-12-25】同一份（key 或内容相同）→ 丢掉先前那份、留最新的这张 */
            const di = _dedupSent.findIndex((x) => sameSentFile(x, it));
            if (di >= 0) {
              const old = _dedupSent.splice(di, 1)[0];
              const mi = merged.indexOf(old);
              if (mi >= 0) merged.splice(mi, 1);
            }
            merged.push(it);
            _dedupSent.push(it);
          }
          msgs[idx]._out = merged;
          // 顺手在会话记忆本子里记一笔：消息万一丢了，记忆里还留着
          try {
            /* 【2026-11-10 按会话】同上：发文件补记也按这个会话的记忆开关 */
            if (featureOnFor(sessionId, 'memory') === false) throw { __skip: 1 };
            const names = sent.map((x) => String(x?.name || '文件')).join('、');
            appendDigest(sessionId, `发了文件：${names}`);
          } catch (e) {
            if (!e?.__skip) console.warn('[sendfile] 记忆本子没记上：', String(e?.message ?? e), 'sessionId =', sessionId);
          }
          /* 【2026-12-25】推给前端的也换成去重后的那一份（同一张图发两份 → 只推一张） */
          send({ type: 'files', items: _dedupSent, at: idx });
        }
      }
      // 带上这一轮用户消息的下标：前端据此给刚画出来的气泡补「↶ 回退」按钮
      const doneAt = userMsgRef ? session.messages.indexOf(userMsgRef) : -1;

      /**
       * 把这一轮的 token 用量**存进会话**，挂在主人那句话上（`_usage`）。
       *
       * 为什么不只发事件就完事：usage 以前只在 done 事件里飘一下，前端画完就没了，
       * 会话文件里一个字都没留 —— 重启/换个设备打开，那行 token 小字就永远消失了。
       * 挂在 user 消息上（而不是 assistant）是因为一轮的用量属于「这次提问」，
       * 而且回退到某一句时，那句对应的用量自然跟着一起被藏掉，不会错位。
       *
       * 存真模型名（model）而不只是数字：过几天主人换了默认模型，
       * 回头看旧账还得按当时的价算，所以单价依据也要留在盘上。
       */
      const modelBeforeTurn = (() => {
        try { return modelUsedThisTurn(sessionId); } catch { return ''; }
      })();
      /**
       * 【2026-11-02 补的洞】这一轮**真正在用的**模型名。
       *
       * 上面那个 modelUsedThisTurn 走的是「会话里选的那个模型 → 全局默认」，
       * 跟 llm.mjs 里真正发请求的那套优先级一致 —— 它拿到的是**这一轮起点**的真名。
       * 循环里要是中途被切了模型，末尾再用它算钱，价目就会对不上账。
       * 所以两处都记：起点拿得到就用起点，拿不到再退回「最后一圈」那个老办法。
       */
      let turnModel = '';
      /* 【2026-11-01】这一轮真正跑的那条配置 id —— 算钱要按它查，不能按模型名猜（同名三条价差十倍）。 */
      let __cfgIdForUsage = '';
      try { const _lm = await import('./llm.mjs'); __cfgIdForUsage = String(_lm.configIdForSession(sessionId) || ''); } catch {}
      try { turnModel = String(modelBeforeTurn || '') || String(modelUsedThisTurn(sessionId) || ''); } catch {}
      /**
       * 存不上用量的时候，至少留下痕迹。
       *
       * 为什么加：主人看到「这一轮没记用量」，我这边却一点线索都没有 ——
       * 到底是用量没回来，还是找不到挂靠的那句话，全凭猜。
       */
      if (!(usage && userMsgRef) && usage) {
        try {
          console.warn('[usage] 找不到挂靠的那句话，改存到会话身上。');
          session._orphanUsage = session._orphanUsage || [];
          session._orphanUsage.push({
            prompt_tokens: Number(usage.prompt_tokens ?? 0),
            completion_tokens: Number(usage.completion_tokens ?? 0),
            total_tokens: Number(usage.total_tokens ?? 0),
            context_tokens: Number(lastUsage?.prompt_tokens ?? usage.prompt_tokens ?? 0),
            model: String(modelNameForSession(sessionId) || ''),
            at: Date.now(),
          });
          // 只留最近 20 条，别让它无限长
          if (session._orphanUsage.length > 20) session._orphanUsage = session._orphanUsage.slice(-20);
          try { saveSession(session); } catch {}
        } catch {}
      }

      if (usage && userMsgRef) {
        try {
          // 这一条 user 已经存过用量了（前端重发同一个请求、断线自愈重放等）：
          // 别拿新一轮的数覆盖 → 一个气泡底下会出现两行、两行数字还不一样。
          // 2026-11-02 修：主人看到「同一块下面挤两行」，一笔是历史补画的。
          if (userMsgRef._usage && !body?.forceUsage) throw { __usageAlreadyStored: true };
          /**
           * 存两组数，不能只存一组。
           *
           * prompt_tokens / completion_tokens：这一轮**所有请求加起来**的量。
           *   一轮里可能调十几次模型（每次工具调用后都要再问一遍），
           *   每次都背着全部历史，所以加起来几百上千万是正常的。
           *    这个数是真实流量，花钱按它算。
           *
           * context_tokens：**最后那一次**请求的 prompt_tokens。
           *   这才是「当前上下文有多大」—— 界面上原来拿累加值当上下文显示，
           *   看着就像出了错。两个意思不同的数，必须分开写。
           */
          userMsgRef._usage = {
            prompt_tokens: Number(usage.prompt_tokens ?? 0),
            completion_tokens: Number(usage.completion_tokens ?? 0),
            total_tokens: Number(usage.total_tokens ?? 0),
            context_tokens: Number(lastUsage?.prompt_tokens ?? usage.prompt_tokens ?? 0),
            calls: Number(usage.last_calls ?? 0),
            /* 【2026-11-05 加】这一轮跑了多久（毫秒）。
             * 必须显式列进来：下面这个对象是**逐字段白名单**，不在名单上的字段一律丢掉。
             * 第一次加的时候漏了这一步，结果只有「刚跑完那一瞬间」有时长，
             * 一刷新 / 一切会话再回来就没了 —— 因为重绘是从会话文件里的 _usage 读的。 */
            _ms: Number(usage._ms ?? 0),
            // 缓存命中：以前这里固定取 `usage.prompt_cache_hit_tokens`，最外层那个对象 ——
            // 可 agent.mjs 的 sumUsage 只累加了三个数（prompt/completion/total），
            // 缓存字段压根没往上并，所以这里**永远是 0**。
            // 0 传下去，前端就只能当成「接口没报缓存」，退回按 98% 估。
            // DeepSeek 其实一直在报（prompt_cache_hit_tokens / prompt_cache_miss_tokens），
            // 全被丢在半路上了 —— 2026-11-02 把井挖通。
            prompt_cache_hit_tokens: Number(
              usage.prompt_cache_hit_tokens ?? lastUsage?.prompt_cache_hit_tokens ?? 0,
            ),
            prompt_cache_miss_tokens: Number(
              usage.prompt_cache_miss_tokens ?? lastUsage?.prompt_cache_miss_tokens ?? 0,
            ),
            model: turnModel,
            /* 【2026-11-01】这一轮真正跑的那条配置的 id。
               光有模型名不够 —— 同名三条价差十倍，前端拿名字猜会算错钱。
               有了 id，前端能精确找到主人填的那几个数。 */
            configId: String(__cfgIdForUsage || ''),
            at: Date.now(),
          };
          saveSession(session);
        } catch (e) {
          if (!e || !e.__usageAlreadyStored) {
            console.warn('[usage] 用量没存下来：', String(e?.message ?? e), 'sessionId =', sessionId);
          }
        }
      }
      // 带上真正用的模型名（不是主人起的外号）—— 前端要拿它查价目表算这一轮花多少钱。
      // 界面上写的是「DeepSeek官方」，价目表里认的是 deepseek-flash，不传这个就永远算不出来。
      // 报给前端的模型名必须是**这一轮真正用的那个**。
      // 实际请求走的是「会话左上角选的那个」优先（llm.mjs 的 endpointForForSession），
      // 只有没选才回落到全局默认（就是上面那个 ep）。
      // 以前这里一律报 ep.model，会话里换过模型时，钱就按错的那家算了 —— 价差能有十倍。
      /**
       * done 里带上这一轮的正文。
       *
       * 【为什么必须带】主人报的是「重启后我这边没显示你说的后续内容」。
       * 查下来：服务端一切正常（直播缓存 850 条事件、会话文件 93 条消息都在），
       * 断的只有那一条 SSE —— 它一断，done 之前的正文前端就再也收不到了。
       * 而 done 之后前端只补拉小鲸的话（whale），正文一概不补，
       * 于是屏幕上永远停在那半句。
       *
       * 与其让前端补的时候再开一次接口（那条接口会改「当前选中会话」，有副作用），
       * 不如这里顺手把这一轮的几段正文捎上：前端拿它跟屏幕上画过的比一比，
       * 少哪段补哪段。数据本来就攥在手里，不额外查一次盘。
       */
      let turnTexts = [];
      try {
        const from = Number(doneAt) + 1;
        for (let i = from; i < session.messages.length; i++) {
          const m = session.messages[i];
          if (!m) continue;
          /**
           * 【2026-10-30 修：小鲸/自建智能体插过一句，我的正文就补不回来了】
           *
           * 主人报：干活时刷新屏幕，界面停在半截（工具显示"完成"、话断成两截），
           * 之后越刷越坏，要反复刷新才恢复。
           *
           * 查到根就在这里：老代码写的是「碰到 role:user 就 break」—— 那是在认「主人又开口了，
           * 这一轮到我这儿为止」。可群里别人（小鲸、自建智能体）的话，是刻意按
           * role:'user' + _who 存的（见下面那段说明）。
           * 于是只要她们这一轮插过一句，收集就提前断了，我后面的正文全被漏掉，
           * done 里的 turnTexts 缺段 → 前端补画时没东西可补 → 屏幕停在半截，非刷新不可。
           *
           * 现在改成：带 _who / _card / _cardVoice 的 user 消息不算「主人开口」，继续往下收；
           * 只有真正的用户消息才 break。
           */
          if (m.role === 'user') {
            /* 【2027-01-01 修】程序注记（量线提醒/自动接续提示等，_sysNote 或 context）不是主人开口，
             * 不能在这里 break —— 量线提醒夹在中间会把 turnTexts 截空 → 误判「这轮没说话」
             * → 多插一条自动接续提示（现场 smy8q2mzgye8w 17:13）。 */
            if (m._sysNote === true || m.context === true) continue;
            const card = m._who || m._card || m._cardVoice;
            if (!card) break;      // 真·主人开口了，这一轮到此为止
            continue;              // 别人插的话不算正文，也不截断
          }
          if (m.role !== 'assistant') continue;
          // 她的话不算我的正文：小鲸的话在会话里也是 role:'assistant'，
          // 只是多了 _whale / _tale 标记。以前没排除，她的话被当成我这轮的
          // 正文塞进 turnTexts，前端补画时就多画一条「鱼口吻」的重复气泡。
          if (m._whale || m._tale) continue;
          const t = typeof m.content === 'string'
            ? m.content
            : Array.isArray(m.content)
              ? m.content.map((x) => (x && (x.text || x.content)) || '').join('')
              : '';
          if (String(t).trim()) turnTexts.push(String(t));
        }
      } catch {
        turnTexts = [];
      }
      /**
       * 【群聊：我说完了，屋里其他人各接一句】—— 2026-10-30
       *
       * 主人要「多开智能体」。最直白的那种多开不是一个窗口一个卡，而是
       * **一个会话里好几个人说话**：小鱼答完，阿蓝和阿绿各自从自己的角度再补一句。
       *
       * 三条规矩：
       *   ① 必须在 `done` 之前跑完。`done` 一发，前端就收工不读了 ——
       *      上一版写在 finishTurn() 前面，结果她们的话存进了会话、推给了空气，
       *      界面上一个字都看不见（e2e 抓到的就是「查得到记录、收不到事件」）。
       *   ② 她们的话按 `role:'user'` + `_who` 存。这是有意的，不是偷懒：
       *      发给模型时，user 那一侧代表「不是我说的话」，于是下一轮小鱼看到的
       *      历史里会带着 `[阿蓝] …` 的头，她知道那是别人说的；界面上 user 气泡
       *      本来就带署名（跟「换个身份说话」走同一套），一眼看得出是谁。
       *      要是按 assistant 存，小鱼会把这些话当成自己说过的。
       *   ③ 一个人失败/没话说就跳过，绝不回滚这一轮 —— 群聊里少一个人开口是小事，
       *      把主人刚拿到的回答搞丢是大事。
       */
      if (process.env.GROUP_CHAT !== '0') {
        try {
          /* 2026-11-02 主人第三次说同一句话，这回不再自作聪明：
             「我不懂什么主声副声，我只知道按钮关了就是她不说话了，按钮开了就是她会说话」。

             所以这里只有一条规矩：**顶栏那颗按钮说关，她这一轮就不许说话**。
             · 小鲸 → whaleOn(sessionId)
             · 小鱼 → fishOn(sessionId)（她本来就不在 roster 里，剔掉只是防着她哪天进来）
             旧的「小鲸不再看 whaleOn、只看她屋里那颗牌」作废 —— 那颗钥匙原来被当成
             「能不能叫出去干活」，主人从来没这么用，她指的是「她在不在场」。

             【2026-11-09 主人重做·接话名单动态化】
             以前写死「排除小鱼」—— 可主智能体是「从上往下第一个开着的」，
             她未必是小鱼。主智能体换成别人时，小鱼被白白剔掉、
             而真正的主智能体又被当成「补一句的人」再说一遍。
             现在统一：接话名单 = activeAgentIds() 里主智能体**以下**的那些，
             按竖列顺序（A→B→C）依次接话。主智能体这一轮已在上面完整答完。 */
          const _alive = activeAgentIds(sessionId, (id) => mateSwitchOn(id, sessionId));
          const _mainId = String(_alive[0] || '');
          let _mainName = '';
          try { _mainName = String((getAgent(_mainId) || {}).name || '').trim(); } catch {}
          const roster = _alive.slice(1)
            .map((id) => getAgent(id))
            .filter(Boolean);
          const switchOn = (id) => {
            if (id === AGENT_XIAOJING) {
              try { return whaleOn(sessionId); } catch { return false; }
            }
            if (id === AGENT_XIAOYU) {
              try { return fishOn(sessionId); } catch { return true; }
            }
            return isGroupMemberEnabled(id, sessionId);
          };
          const enabledIds = roster.map((a) => String(a.id)).filter((id) => switchOn(id));
          // 「别一直全员齐发」：点名只让被点的接；没点名就看「个性」那个勾。
          // 认的是 `@名字`（见 group.mjs 的 pickSpeakers），不认「句子里出现过名字」——
          // 那样「阿绿昨天说的办法」会把她拽出来重答一遍。
          const { speakAsCard, pickSpeakers, nextAllowedIds } = await import('./group.mjs');
          const heard = String(lastUserTextOf(session) || '');
          /* 记住@的人·2026-10-29 / 2026-11-01 改口径：@ 了没打勾的人 → 之后一直只留他们；
             @ 的只是打勾的人 → 说完这句就撤，不立规矩。 */
          const prevAllowed = allowedSpeakersOf(sessionId);
          /* 2026-11-10 艾特删除：quietIds 已不参与判断，不再取也不再传 */
          const speakers0 = roster.length
            ? pickSpeakers({ roster, userText: heard, allowedIds: prevAllowed, enabledIds, keepOrder: true })
            : [];
          /**
           * 【这一轮已经开过口的人，群聊不再喊一遍】—— 2026-11-03
           *
           * 主人报「同时开小鱼和小鲸，小鲸说两轮、小鱼一句话不说」：
           * 当年是「点了小鲸 → 小鱼让开」（那条路 2026-10-30 已删）→ 让开时已经把小鲸叫起来答了一轮；
           * 可走到这里，她又因为「个性没打勾 = 每轮都说」被列进 speakers，于是同一句再答一遍。
           *
           * `groupSpokeThisTurn` 是这一轮里「已经以自己身份说过话」的集合，
           * 让路那一刻往里面记一笔。这里把人剔掉 —— 一次发言只留一个声音。
           * 剔空了也不慌：上面那句已经由让路那条路说了，主人不会看到一片安静。
           *
           * 【2026-11-03 第二道锁：她还可能从别的通道说过】本地集合只管得住
           * 这一条主流程。所以再看一眼会话上的时间戳（whaleSpokeThisTurn）——
           * 那是她所有说话路的公共出口打的，谁说的都能看见。
           */
          let speakers = speakers0.filter(
            (a) => !groupSpokeThisTurn.has(String(a.id))
              && !(String(a.id) === AGENT_XIAOJING && whaleSpokeThisTurn(session)),
          );
          /**
           * 【2026-11-05 加·办事模式下最多两个声音】
           *
           * 主人报「办事模式特别慢，不如不开」。
           *
           * 慢的一半是上下文（已收窄），另一半是**串行**：每个 speaker 一次完整 chat()，
           * 而且每次都带一整套人设 —— 三个 speaker 就是三次排队。
           *
           * 这里不碰顺序（后面的还得看到前面说的），只**限制说话的人数**：
           * 办事模式本来就是一个主 + 几个干活的，干活的人不需要人人都开口。
           * 前两个说，剩下的这一轮只听 —— 话少一半，时间也少一半。
           */
          try {
            const _ti = taskInfo(sessionId);
            if (_ti && _ti.on) {
              /**
               * 【2026-11-06 改·办事模式下别人不再挨个补一句】
               *
               * 主人要的是「办事模式做事比正常快」。上一版只是把 3 个声音压到 2 个，
               * 可真正贵的地方在于：**每一个 speaker 都是一次完整 chat()**，
               * 带着整套人设 + 十几条历史，串行排队。
               *
               * 而这一轮本来就有人说过话了 —— 小鱼的回答在群聊这段之前已经完整说完，
               * worker 的汇报也已经以 worker 事件推给主人看过了。
               * 再让旁人来补一句，纯属「开完会轮流发言」，一个字的信息都不多，时间却翻倍。
               *
               * 【2026-11-10 艾特删除后的修正 · 这条不改就是永久静音】
               * 原来判据是「只有被 @ 到的人才接话」，而 @ 已经不认了 ——
               * `_named` 会恒空、speakers 归零，**办事模式下屋里其他人永远不说话**，
               * 不报错、没日志，主人只会觉得「她们怎么突然不理我了」。
               * 现在按新口径：只留一个声音（竖列顺序第一个），其余不喊。
               */
              speakers = speakers.slice(0, 1);
            }
          } catch (e) { /* 读不到状态就按原样放行 */ }
          if (speakers.length) {
            try {
              /* 2026-11-10 艾特删除：nextAllowedIds 已不再需要 quietIds
               * （原来这里还传了一个 quietIds，而那个变量在同一次改动里被删掉了，
               *   于是这一行每轮静默抛 ReferenceError —— 被 catch 吞掉，
               *   setAllowedSpeakers 一次都没执行过，agents.json 里的旧名单永远清不掉。）
               * 形参有默认值，少传就是 []，行为不变。 */
              setAllowedSpeakers(sessionId, nextAllowedIds(prevAllowed, heard, roster));
            } catch { /* 存不上不影响这一轮 */ }
            let burned = 0;
            for (const mate of speakers) {
              if (ac.signal.aborted) break;
              const nm = String(mate.name || '').trim();
              let out = null;
              try {
                out = await speakAsCard({
                  agent: mate,
                  messages: session.messages,
                  sessionId,
                  signal: ac.signal,
                  mainName: _mainName,
                });
              } catch {
                out = null;
              }
              // 她这一句也是花主人的钱：跟小鲸那一路同样记进 _whaleUsage（旁听开销）
              try {
                const u = out && out.usage;
                const pin = Number(u?.prompt_tokens ?? 0) || 0;
                const pout = Number(u?.completion_tokens ?? 0) || 0;
                if (pin + pout > 0) {
                  session._whaleUsage = session._whaleUsage
                    || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, at: 0 };
                  session._whaleUsage.prompt_tokens += pin;
                  session._whaleUsage.completion_tokens += pout;
                  session._whaleUsage.total_tokens += pin + pout;
                  session._whaleUsage.at = Date.now();
                  burned += pin + pout;
                }
              } catch { /* 记账失败不影响她说话 */ }
              const said = String(out?.text || '').trim();
              if (!said) continue;
              /**
               * 【她说的不是「主人说的」—— 2026-11-01 主人报】
               *
               * 主人原话：「为什么小鲸的第一句话，名字样式与消息样式和我说话消息一样，
               * 是名字白色、消息灰框？」
               *
               * 真因就在下面这几行：原来写的是 role:'user'。前端画 user 消息一律用
               * 『主人的气泡』那套（名字白、灰底框），所以 _who 虽然把名字换成了小鲸，
               * 样式还是主人那一套 —— 同一个人前后两种长相。
               *
               * 改成 assistant + _whale：走的就是她正常说话那条渲染路径（冷蓝名字、
               * 不着框），跟主流程 1487 行那条 _whale:'小鲸' 完全一致。
               *
               * 模型那边看到的效果不变：wire 层仍然按「这段是别人说的话」塞进上下文，
               * 跟原来 role:'user' 时一样，不会因为她改了个 role 就听不懂谁在说。
               */
              session.messages.push({
                role: 'assistant',
                content: said,
                _text: said,
                _whale: nm,
                _who: nm,
                _card: String(mate.id),
                _cardVoice: true,
                createdAt: new Date().toISOString(),
              });
              saveSession(session);
              send({ type: 'agent', agentId: String(mate.id), who: nm, text: said });
            }
            if (burned > 0) {
              try { saveSession(session); } catch {}
              try { send({ type: 'whale_usage' }); } catch {}
            }
          }
        } catch { /* 群聊出问题不影响这一轮 */ }
      }
      // 报给前端的模型名＝这一轮真正在用的那个（上面那一处算过的 turnModel）。
      // 以前这里是 modelUsedThisTurn()，拿到的是「最后一圈」的模型，跟开头未必是同一个，
      // 前端拿它去对价目表就可能对不上 → 只报 token 不报钱。
      /* 【2026-11-03 加·把这一轮的子任务流水钉进历史】
       * 办事模式的「谁干了什么」只活在内存事件流里，这一轮一完事件流就换 ——
       * 主人看到的就是「派活 运行中…然后没了」。这里在收尾那一刻把它写到
       * 最后一条助手消息上（_workers），历史就成了唯一权威：
       * 翻回来、刷新、换会话再看，卡都还在。 */
      try {
        const _ws = workersSnapshot(sessionId);
        if (_ws.length) {
          /* ══════════════════════════════════════════════════════════════
             【2026-11-14 主人报「重启后子Agent干活卡全跑到最新位置」】
             原来把这一轮**所有** worker 快照全挂到最后一条 assistant 上。
             跑着的时候有 live 事件流按位置画，看不出来；一旦重启/live 没了、
             历史重画，它们就全堆在末尾（检查鱼会话里就是这样）。
             现在按每个 worker 的 startedAt，挂到「时间上最接近的那条
             assistant」上 —— 各自回到自己干活的位置。找不到才落最后一条。
             ══════════════════════════════════════════════════════════════ */
          const _asst = [];
          for (let _q = 0; _q < session.messages.length; _q++) {
            const _m = session.messages[_q];
            if (_m && _m.role === 'assistant' && !_m.context) {
              _asst.push({ i: _q, at: Number(_m.at) || 0 });
            }
          }
          const _lastA = _asst.length ? _asst[_asst.length - 1].i : -1;
          for (const _w of _ws) {
            const _wt = Number(_w && (_w.startedAt || _w.at || _w.endedAt)) || 0;
            let _target = _lastA;
            if (_wt > 0 && _asst.length) {
              let _best = Infinity;
              for (const _a of _asst) {
                if (!(_a.at > 0)) continue;
                const _d = Math.abs(_a.at - _wt);
                if (_d < _best) { _best = _d; _target = _a.i; }
              }
            }
            if (_target < 0) continue;
            const _m = session.messages[_target];
            /**
             * 【2026-12-30 柜子三类内容·历史路补齐】
             *
             * workersSnapshot（task-mode）里存的 steps 只有纯文本 + toolstep meta，
             * 没有过程正文（delta）与思考（think）—— 那两类只活在 live 事件流里，
             * 主轮收尾时若不从 liveLogs 摘一份，刷新/换会话读历史就又只剩纯文本流水。
             * 这里在快照落盘前，把本轮 liveLogs 里同 wid 的 delta/think 事件按
             * appendLiveItem 落步的同款形状摘进 _w.steps（已在里的不重复加），
             * 整趟没 think 则如实补「本轮无思考内容」。不改 task-mode（禁改清单外）。
             */
            try {
              const _lw = liveLogs.get(sessionId);
              const _levs = _lw && Array.isArray(_lw.events) ? _lw.events : [];
              const _have = Array.isArray(_w.steps) ? _w.steps : (_w.steps = []);
              const _seen = new Set(_have.map((s) => String((s && (s.kind || '')) + '|' + (s && (s.text != null ? s.text : s.t)) || '')));
              let _sawThink = _have.some((s) => s && s.kind === 'think');
              for (const _ev of _levs) {
                if (!_ev || _ev.type !== 'worker' || String(_ev.wid) !== String(_w.id)) continue;
                if (_ev.kind !== 'delta' && _ev.kind !== 'think') continue;
                const _raw = String(_ev.text || '');
                if (!_raw.trim()) continue;
                const _trunc = _raw.length > 20000;
                const _txt = _raw.slice(0, 20000) + (_trunc ? '\n…（已截断，原长 ' + _raw.length + ' 字）' : '');
                const _key = String(_ev.kind) + '|' + _txt;
                if (_seen.has(_key)) continue;
                _seen.add(_key);
                _have.push({ kind: String(_ev.kind), t: _txt, text: _txt, truncated: _trunc });
                if (_ev.kind === 'think') _sawThink = true;
              }
              /* 无 think 不在这里补步（同 appendLiveItem 口径，steps 计数不被污染）；
               * 「本轮无思考内容」由前端渲染层现算。_sawThink 只用于这里的可读性保留。 */
              void _sawThink;
              if (_have.length > 2000) _w.steps = _have.slice(-2000);
            } catch {}
            if (!Array.isArray(_m._workers)) _m._workers = [];
            _m._workers.push(_w);
          }
          try { saveSession(session); } catch (e) {}
        }
      } catch (e) {}
      /* 【2026-11-11 加·turn done 桌面通知】一轮跑完喊主人回来 ——
       * send done 本来就一轮只走一次，所以这里天然「一轮只发一次」。
       * 标题只带会话名（主人自己起的），正文不放她说完了什么。
       * 【2026-11-12 修·主人报「是小鲸在干却说是小鱼」】名字原来写死「小鱼」。
       * 现在取这一轮实际说话的人：往回找最后一条 assistant 的 _who（非小鱼身份
       * 说话时都记了）；找不到再看「屋里的人」第一个开着的；再不行才是小鱼。 */
      try {
        /* 【2026-11-16 主人钦点】这一段原来是「标题还是『新会话』就拿最近一句
         * 主人话补上」的兜底 —— 属于「按消息自动改名」，一起删掉。
         * 名字现在只有两个来源：主人手动改，或者 AI 自己用 rename_session 起。 */
        let _nWho = '';
        try {
          for (let _q = session.messages.length - 1; _q >= 0 && !_nWho; _q--) {
            const _m = session.messages[_q];
            if (_m && _m.role === 'assistant' && typeof _m._who === 'string' && _m._who.trim()) _nWho = _m._who.trim();
          }
        } catch {}
        if (!_nWho) {
          try {
            const _enMap = groupEnabledMap(session.id);
            const _firstOn = groupAgentIds(session.id).find((id) => _enMap.get(id) !== false);
            if (_firstOn) _nWho = String((getAgent(_firstOn) || {}).name || '').trim();
          } catch {}
        }
        /* 【2026-11-13 修·主人报「回归跑完了却提示发完消息活干完了」】
         * 一轮里跑过 check-*.mjs / _t_*.mjs / run-all-checks 就叫「回归跑完了」；
         * 跑过别的工具叫「活干完了」；纯聊天叫「回完话了」。不再一律「XX干完了」。 */
        let _kind = 'chat';
        try {
          let _lastU = -1;
          for (let _q = session.messages.length - 1; _q >= 0; _q--) {
            const _m = session.messages[_q];
            if (_m && _m.role === 'user' && !_m.context && _m._sysNote !== true) { _lastU = _q; break; }
          }
          let _sawTool = false;
          for (let _q = Math.max(0, _lastU); _q < session.messages.length; _q++) {
            const _m = session.messages[_q];
            if (!_m) continue;
            const _calls = Array.isArray(_m.tool_calls) ? _m.tool_calls : [];
            if (_calls.length) _sawTool = true;
            const _args = _calls.map((c) => String((c && c.function && c.function.arguments) || '')).join(' ');
            if (/(check-[\w-]+\.mjs|_t_[\w-]+\.mjs|run-all-checks\.mjs)/.test(_args)) { _kind = 'regression'; break; }
          }
          if (_kind !== 'regression' && _sawTool) _kind = 'tools';
        } catch {}
        const _title = String(session.title || '会话').slice(0, 30);
        /* ══════════════════════════════════════════════════════════════
           【2026-11-14 主人钦点·只有「活全部干完」才弹桌面通知】
           原来每轮 done 都弹，切窗口时看到一个「XX干完了」，回去一看清单还差一截。
           现在：**清单上还有没打勾的步骤就不弹** —— 她只是先答了一句，任务没完成。
           没有清单的轮（纯聊天 / 单次回归）照常弹：那一件事本来就做完了。
           ══════════════════════════════════════════════════════════════ */
        /* ══════════════════════════════════════════════════════════════
           【2026-11-14 主人钦点·「一轮会话确定彻底停了」才弹】
           done 只代表这一轮收尾，不代表任务完了：
             · 可能马上又起下一轮（排队轮 / 自动接回）
             · 可能还有子Agent 在 running
             · 也可能清单没做完
           所以延后 3 秒再判一次，三样都过才算「彻底停了」。
           ══════════════════════════════════════════════════════════════ */
        const _what = _kind === 'regression' ? '回归跑完了：「'
          : _kind === 'tools' ? (String(_nWho || '小鱼') + '活干完了：「')
          : (String(_nWho || '小鱼') + '回完话了：「');
        setTimeout(() => {
          try {
            if (runningTurns.has(sessionId)) return;                 // 又起了一轮 → 还在做
            let _busy = false;
            try { _busy = (listWorkers(sessionId) || []).some((w) => w && w.status === 'running'); } catch {}
            if (_busy) return;                                        // 子Agent 还在跑
            if (planHasOpenSteps(sessionId)) return;                  // 清单没做完
            notifyDesktop('turn-done', _what + _title + '」', '点开看看结果。');
          } catch { /* 判定失败就不弹，宁可少弹不要误弹 */ }
        }, 3000).unref?.();
      } catch {}
      /* 【2026-11-16 晚·根治「做着做着自己停了」】统一走公用闸（三个轮次入口同一套） */
      maybeAutoContinueAfterSilentTurn(sessionId, ac, turnTexts.join(' '));
      /* 【2026-12-28】持续模式：主轮正常收尾后再看一眼要不要自动跟进 */
      maybePersistContinue(sessionId, ac, turnTexts.join(' '));
      send({ type: 'done', usage, at: doneAt, model: turnModel || modelUsedThisTurn(sessionId), turnTexts });
    } catch (err) {
      /* 【2026-11-13 加·上游 408/5xx 静默收尾降级】主人报「每次她说一句就停了，
       * 甚至一句都没说出来」—— diag.log 实锤是上游 LLM HTTP 408（网关级，
       * 代码里 5 次指数退避重试也全挂）。原来这种轮静悄悄就收尾了，界面一个字不说。
       * 现在落一条可见的系统提示，明说这轮没跑完、历史没丢；60 秒内不重复。 */
      try {
        const _em = String((err && err.message) || '');
        if (!ac.signal.aborted && /(LLM HTTP (408|429|502|503|504|529)|upstream attempt budget|额度耗尽)/i.test(_em)) {
          const _last = session.messages && session.messages[session.messages.length - 1];
          if (!(_last && _last._upstreamFailNote && Date.now() - (Number(_last.at) || 0) < 60000)) {
            session.messages.push({
              role: 'assistant', note: true,
              content: '（程序提示：上游模型这会儿接不上，这一轮没跑完 —— 不是她不说话。历史都没丢，等一下再说一句就能接着跑。）',
              at: Date.now(), _upstreamFailNote: true,
            });
            saveSession(session);
          }
        }
      } catch {}
      // 用户点了「停止」：不是错误，照实报一句就收尾。
      if (ac.signal.aborted) {
        /**
         * 【2026-11-11 修·点停止把她已经说出来的话整段抹掉】主人原话：
         * 「出现【停止】的系统提示后，整个上下文会突然一变，我说的话会出现在最下方，
         *   我说的话后面没有她说的话，就好像只有我说了话而她之前说过的话都被吞了一样」
         *
         * 病根：正常收尾那三步（flush 碎片 → commitWireBack → saveSession）在
         * `await runAgent(...)` **之后**；而停止是 agent 抛异常跳到这里 ——
         * 三步全被跳过，历史里只剩主人的问题，磁盘上一个字都没有。
         * 屏幕上那 350 字本来是 SSE 推出来的，前端随后用历史整屏重画，
         * 历史里没有 → 全消失。主人看到的就是「她说过的话都被吞了」。
         *
         * 修法：停止也走同样的收尾 ——
         *   ① 剩下的碎片补发给前端（屏幕不缺尾巴）
         *   ② wire 里已经齐的照常接回历史
         *   ③ wire 没接到的（模型正吐字就被掐）从草稿接 —— 草稿（draftText）
         *      每个流出的字都进了，是这一轮最完整的记录
         *   ④ 落盘 + 清草稿
         */
        try { commitWireBack(); } catch {}
        try {
          /* 半截话从草稿接回历史 —— 跟「关机后恢复」是同一条路（:7418 那段）。
           * 只在「这一轮还没有任何 assistant 落过历史」时才接，避免跟
           * commitToolsNow 已落的前几段拼成重复。 */
          const _d = readDraft(sessionId);
          const _body = String((_d && _d.text) || '').trim();
          const _think = String((_d && _d.reasoning) || '').trim();
          /**
           * 【2026-11-17 主人报·点停止后这一轮的消息全消失】
           *
           * 原来这里只接 `_d.text`（正文），**思考和工具卡一个字都不接** ——
           * 而这一轮她往往先想了上万字、调了几个工具，正文还一个字没说。
           * 于是主人点停止，屏幕上本来有的思考链和工具卡整片没了，
           * 看起来就是「这一轮被我按没了」。
           *
           * 更糟的是下面那个 `_landed` 判断：这一轮只要已经落过一条 assistant
           * （哪怕只是收尾补的「主人把这一轮停掉了」），`_body` 就整段被丢掉。
           *
           * 现在改成：正文 / 思考各自独立接回，互不牵连；
           * 思考挂到 `_reasoning`（柜子里画得出，也是历史的一部分）。
           */
          if (_body || _think) {
            const _s = getSession(sessionId);
            if (_s && Array.isArray(_s.messages)) {
              // 本轮起点 = 最后一条非 context 的 user
              let _lastUser = -1;
              for (let _q = _s.messages.length - 1; _q >= 0; _q--) {
                const _um = _s.messages[_q];
                if (_um && _um.role === 'user' && !_um.context) { _lastUser = _q; break; }
              }
              let _landed = false;
              let _landedText = '';
              for (let _q = _s.messages.length - 1; _q > _lastUser; _q--) {
                const _am = _s.messages[_q];
                if (_am && _am.role === 'assistant' && !_am.context) {
                  _landed = true;
                  const _c = typeof _am.content === 'string' ? _am.content : '';
                  _landedText = _c + '\n' + _landedText;
                }
              }
              /**
               * 【2026-12-06 修·「停止」把最后那段正文吃掉】
               *
               * 主人原话：「我不想看到手动停止……后最新的那部分消息没有落盘」。
               *
               * 原来这里的判据是 `if (!_landed)` —— 而 `_landed` 是「这一轮有没有
               * 落过 assistant」。可**每跑完一批工具，commitToolsNow 就会落一条
               * assistant**（带 tool_calls 的那条，正文是工具前那句旁白）。
               * 于是最常见的那种场面 —— 她调完一组工具、正在说最后那段话时主人点停止 ——
               * 整轮已经有 assistant 了，`_landed` 为真，草稿里那段刚说出来的正文
               * **整段被丢掉**，只有思考被挂上去。
               * 屏幕上刚才还看得见的话，重进就没了。
               *
               * 现在改成看「这段话落没落过」而不是「这一轮落过没有」：
               * 草稿里的正文在历史里找不到，就补一条进去。
               */
              const _flatLanded = _landedText.replace(/\s+/g, '');
              const _flatMine = _body.replace(/\s+/g, '');
              const _alreadyIn = !!(_flatMine && _flatLanded && _flatLanded.includes(_flatMine));
              if ((_body && !_alreadyIn) || (!_body && !_landed)) {
                /* 【1.1.74】盖中断原因：reason=stop 才是主人真点了停止；其余（系统
                 * 掐断/上游断流）单独标，发请求前由 agent 中译成程序提示喂回她，
                 * 免得她下轮自己猜成「你按了停止」。 */
                const _stopReason = String((ac && ac.signal && ac.signal.reason) || '');
                const _msg = { role: 'assistant', content: _body, _text: _body, _stopped: true, _stopReason: _stopReason === 'stop' ? 'user' : 'interrupted', at: Date.now() };
                /* 【2026-12-06】盖轮次号 —— 前端靠 `_turn` 判断「直播那半是不是已经落进历史」，
                 * 不打这个标，重画时同一段话会跟直播残留叠成两条。
                 * 跟 commitToolsNow 那边同一口径，别只改一处。 */
                try { if (live && live.turnId) _msg._turn = live.turnId; } catch {}
                /* 【2026-11-17】思考一起带上：这是这一轮真想过的东西，
                 * 不接回来的话柜子里就是空白，主人说"消息全消失"就是这个。 */
                if (_think) _msg._reasoning = _think;
                _s.messages.push(_msg);
                saveSession(_s);
              } else if (_think) {
                /* 正文已经有了（前几段工具轮落过一条），但思考还没地方挂 ——
                 * 补到最后那条 assistant 上，别让这轮的思考凭空蒸发。 */
                for (let _q = _s.messages.length - 1; _q > _lastUser; _q--) {
                  const _am = _s.messages[_q];
                  if (_am && _am.role === 'assistant' && !_am.context) {
                    if (!String(_am._reasoning || '').trim()) _am._reasoning = _think;
                    break;
                  }
                }
                saveSession(_s);
              }
            }
          }
          // 【2026-11-15 修·递话丢信】信已经进了正式历史、也确实落盘了 —— 到这里才算真签收。
      // 顺序不能反：saveSession 之前签收，万一存盘失败，那封信就永久没了（这就是
      // 搭建鱼 01:12 那轮的情况：信取走了、话也说了，可整轮没落盘，历史里查无此信）。
      try { ackSessionMail(sessionId); } catch {}
      dropDraft(sessionId);
        } catch {}
        send({ type: 'aborted' });
        /* 【1.1.74】断流/被打断（非主人点停）→ 程序自己接回，不等主人喊继续 */
        try { maybeResumeAfterInterrupt(sessionId, ac); } catch {}
      } else if (err?.handoff) {
        // 撞限流太多次 → 换一个新会话接着干（交接，不并行）
        try {
          const oldId = sessionId;
          setMigrating(oldId);
          const summaryText = String(err.summary ?? '');
          const newId = newSessionId();
          const firstMsg = handoffMessage(summaryText, String(err.originalTask ?? ''));

          const fresh = {
            id: newId,
            title: titleFromMessage('（限流后接续）' + (String(err.originalTask ?? '').slice(0, 30) || '接着干')),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            messages: [
              ...sysSeed(newId),
              /* 【2026-11-13 修·冒充主人】handoff 交接文原来不打标记，前端画成主人
               * 自己发的气泡。照定时任务引子同款打 _sysNote（系统提示形态）。
               * 别用 context —— index 1 上的 context 会被每轮设定副本重建整段替换。 */
              { role: 'user', content: firstMsg, _sysNote: true, _at: Date.now() },
            ],
          };
          sessions.set(newId, fresh);
          saveSession(fresh);
          setLastSessionId(newId);
          startCooldownSafe(newId);

          const info = recordMigration({
            from: oldId,
            to: newId,
            streak: err.streak ?? 0,
            summaryChars: summaryText.length,
          });

          send({
            type: 'migrated',
            from: oldId,
            to: newId,
            title: fresh.title,
            summary: summaryText,
            streak: err.streak ?? 0,
            at: info.at,
          });
        } catch (e) {
          send({ type: 'error', message: '撞限流了，想换会话接着跑，但没换成功：' + String(e?.message ?? e) });
        } finally {
          setMigrating(null);
        }
        // 交接成功也是「这一轮到此为止」：换会话之前说过的话得接回历史，
        // 不然重启之后打开旧会话，会只剩主人的问题、没有我的回答。
        try {
          commitWireBack();
        } catch {}
      } else {
        const status = Number(err?.status ?? 0);
        const text = String(err?.text ?? err?.message ?? '');
        if (isRateLimited(status, text)) {
          send({ type: 'rate_limited', message: String(err?.message ?? err), streak: err?.streak ?? 0 });
        } else {

          /* 【2026-11-08 根治「消息半路断了」】
           * 出错这句话原来只 send 出去，不进 session.messages。
           * 后果：前端不在这个会话上（切走了 / 断线 / 重启过）就永远看不到 ——
           * 主人看到的画面就停在「我上一条说的话」，后面全丢。
           * 2026-11-08 实测：12:14 跑完全量回归后这一轮被掐，
           * 04:19:55 turn-idle-abort → 04:19:59 stuck-retry（前端不在，没人收）
           * → 04:31:52 重试又撞 HTTP 502 抛到这里。整段十二分钟，界面一个字都没有。
           * 所以：这句话必须落盘。落进历史的东西切会话、刷新、重启都在。
           */
          try { diagLog('chat-error-stack', String((err && err.stack) || err || '').slice(0, 1500)); } catch {}
          const errText = String(err?.message ?? err);
          /* 【2026-11-12 主人定·上游挂了要静默自动接回】
           *
           * 现场：她干活干到一半，上游网关抖一下（502/503/504/52x、断连），
           * llm 层自己重试过两次（1.2s/2.4s）还是不行，这一轮就死了 ——
           * 历史里留一条「⚠️ 这一轮断在这儿了：LLM HTTP 503」，主人得自己喊「继续」。
           * 他要的是：**自动接回，而且静默** —— 不口述、不弹「她说话」式的提示，
           * 只有连续几次都没接上才给一条系统提示。
           *
           * 做法：
           *   · 上游性质的错误 → 不落 ⚠️ 口述话、不弹错误事件；
           *   · 记一笔连败账（半小时窗口），没超上限就 scheduleStuckRetry 静默接回
           *     （它推的那条框架消息 _sysNote=true，她读得到、界面不画）；
           *   · 超了上限才在历史里落一条 note（系统提示，不冒充谁说话）。
           *   · 账在正常收尾（commitWireBack）时清零。 */
          /**
           * 【2026-11-22 加·凭证类错误不许重试（主人报「每做一会就自己停了」）】
           *
           * 现场（本机 diag.log）：整段会话反复撞 api.a6api.vip 的
           *   HTTP 500 → 503 → 500 → `stuck-retry-fail`
           * 主人看到的就是「每做一会自己停」。实测那把 Key 现在直接回 **401
           * 「API Key 无效、已删除或已禁用」** —— 也就是说上游从故障变成了凭证失效。
           *
           * 关键区别：
           *   · 5xx / 429 / 网络抖动 → 真的可能过一会儿就好，重试有意义；
           *   · 401 / 403 / 余额不足 / Key 无效 → **重试一万次也一样**，
           *     把自动接回额度（半小时 10 次）白白烧光，
           *     最后只留一句「上游连着几次都没接上」，主人根本不知道要换 Key。
           *
           * 所以这几类先单拎出来：不消耗接回额度，直接落一条**能照着做**的提示。
           */
          const _authLike = /LLM HTTP (401|403)|invalid_api_key|API Key 无效|已删除、已禁用|Insufficient|INSUFFICIENT_BALANCE|余额不足|unauthorized|Authentication|invalid.*key/i.test(errText);
          if (_authLike) {
            try { diagLog('upstream-auth-dead', sessionId + ' ' + String(errText).slice(0, 220)); } catch {}
            try {
              const _s = getSession(sessionId);
              if (_s && Date.now() - (upNotedAt.get(sessionId) || 0) > 60_000) {
                upNotedAt.set(sessionId, Date.now());
                _s.messages.push({
                  role: 'assistant',
                  note: true,
                  content: '',
                  text: '（停了 —— 不是网络抖，是这把模型的 Key 不能用了：'
                    + String(errText).replace(/^LLM HTTP \d+[:：]?\s*/, '').slice(0, 120)
                    + '。换一把 Key（或者换个模型）再喊我一声就行，重试接回没意义。）',
                  at: Date.now(),
                  __turnErr: true,
                });
                try { saveSession(_s); } catch {}
              }
            } catch {}
            /* 不再 scheduleStuckRetry —— 接回额度留给真的可能恢复的故障（5xx / 网络） */
            try { commitWireBack(); } catch {}
            return;
          }
          const _upLike = /LLM HTTP (5\d\d|429)|ECONN|fetch failed|socket|network|terminated|temporarily unavailable/i.test(errText);
          if (_upLike) {
            const _now = Date.now();
            const _rec = upFailBook.get(sessionId) || { n: 0, lastAt: 0 };
            if (_now - _rec.lastAt > UP_FAIL_WINDOW) _rec.n = 0;
            _rec.n += 1;
            _rec.lastAt = _now;
            _rec.lastCode = (errText.match(/LLM HTTP \d+[^\n:：]*/i) || [errText.slice(0, 60)])[0];
            upFailBook.set(sessionId, _rec);
            if (_rec.n <= UP_FAIL_MAX) {
              diagLog('upstream-auto-resume', sessionId + ' 第 ' + _rec.n + ' 次静默接回（' + _rec.lastCode + '）');
              /* 【2026-11-12 主人钦定·上游挂了当下要有提示】静默接回是接回的规矩，
               * 但主人不能连「她为什么停了」都看不见 —— 第一次撞上游故障就落一条
               * 系统提示（不冒充谁说话），后面接着重试照样静默。账被成功落盘清掉后
               * 再撞又是新一轮，不会刷屏。 */
              /* 30 分钟防刷屏：接回成功落盘会清账（n 回 1），上游真挂期间每轮死都会
               * 「第一次失败」—— 不防重的话主人每几秒挨一条提示。 */
              if (_rec.n === 1 && _now - (upNotedAt.get(sessionId) || 0) > UP_FAIL_WINDOW) {
                upNotedAt.set(sessionId, _now);
                try {
                  const _s = getSession(sessionId);
                  if (_s) {
                    _s.messages.push({
                      role: 'assistant',
                      note: true,
                      content: '',
                      text: '（上游网关抖了（' + _rec.lastCode + '），程序正在自动重试接回，别担心 —— 续不上会再告诉你。）',
                      at: Date.now(),
                      __turnErr: true,
                    });
                    try { saveSession(_s); } catch {}
                  }
                } catch {}
              }
              scheduleStuckRetry(sessionId, {
                idleMs: 60000,
                noteText: '（刚才那一轮撞上了上游故障（' + _rec.lastCode + '）。程序等了几秒自己重新接上了——接着做，别问「要继续吗」。）',
              });
            } else {
              diagLog('upstream-auto-resume-give-up', sessionId + ' 连败 ' + _rec.n + ' 次，改报系统提示');
              try {
                const _s = getSession(sessionId);
                if (_s) {
                  _s.messages.push({
                    role: 'assistant',
                    note: true,
                    content: '',
                    text: '上游连着 ' + _rec.n + ' 次没接上（' + _rec.lastCode + '）。等一会儿再喊她一声，或者换个模型试试。',
                    at: Date.now(),
                    __turnErr: true,
                  });
                  saveSession(_s);
                }
              } catch {}
              send({ type: 'error', message: '上游连着 ' + _rec.n + ' 次没接上（' + _rec.lastCode + '）', persisted: true });
            }
          } else {
          /* 【2026-11-12 主人钦定·整个删】不再往历史里落「⚠️ 这一轮断在这儿了：…」——
           * 主人原话「我要求把这个提示系统内部整个删了」。断轮一律静默：
           * send error 带 persisted:true，前端也不补画。
           * 上游专属提示（「抖了在重试」「额度用完」）在别的分支照常落，不受影响。 */
          send({ type: 'error', message: errText, persisted: true });
          }
        }
      }
    } finally {
      /**
       * 【队列里还有话 → 这份直播缓存别收，留给下一轮接着写】
       *
       * 收尾这里如果是 `live.done = true`，前端那条 SSE 一 done 就停跟直播，
       * 而排队轮是 setImmediate 才起来的 —— 中间这段空窗里 /api/chat/live
       * 会回「running:false / done:true」，前端一看就认定「全答完了」，
       * 剩下那几句的回复就没人画到屏幕上。
       *
       * 所以：队列还有话，就把 done 留在 false，events 留着，让排队轮
       * 直接往这份缓存里续写，前端那条轮询自然就接上了。
       */
      /* 【2026-11-11 修·插话后「她已说过的回复」整段消失（steer-fixer）】
       *
       * 上面这段注释许诺的「主轮收尾时标 pendingNext」**从来没有实现过** ——
       * 全库搜不到一处 `pendingNext = true`，于是 openLiveForQueuedTurn 的
       * 复用分支永远不命中，每个排队轮（看门狗掐轮后的 stuck-retry、
       * selfwake、团队派活……）都拿到**全新空缓存**：主轮攒下来的正文
       * （回复1）、工具卡、插话条目从 live 里整段蒸发，而历史那一侧
       * 在跑着时靠直播清单补 —— 两边一衔接，主人看到的就是
       * 「插话之后，插话前她已经说出来的话也没了」。
       *
       * 判据用信箱：收尾这一刻信箱里还压着主人的插话（steer 没能在这轮
       * 被取走 —— 最后一圈收尾才插进来的、轮被看门狗掐了……），
       * 说明马上有人会来接（stuck-retry / 队列 / 下一轮开头 drainSteps），
       * 缓存必须留着续写。没有压话就照旧收缓存。
       * 附带修复：/api/interject 推插话条目要求 `!lv.done` —— 缓存不收，
       * 收尾窗口里插进来的话也还能推进 live，排队轮一接上就能看见。 */
      if (inboxCount(sessionId) > 0) {
        live.done = false;
        live.pendingNext = true;
      } else {
        live.done = true;
      }
      live.endedAt = Date.now();
      // 收尾时把自己这一条登记摘掉（提前登记过、ac 可能还是 null，所以认对象不认 ac）
      /**
       * 【2026-11-12 修·「显示她做完了，回去看发现还没做完」】
       *
       * 以前就在这个位置（**commitWireBack + saveSession 之前**）把登记删了。
       * 于是有那么几百毫秒：/api/running 说「没在跑」，可这一轮最后那段话还没落进历史。
       * 前端那趟 3 秒轮询一看服务端说闲，立刻解冻——按钮变【发送】、提示消失，
       * 主人切回来看到的就是「做完了」，其实历史里还差一截（再等一会儿才会补上）。
       * 切窗口/切会话时最容易撞上这段空档，因为前台那一路正好在这一刻重新对账。
       *
       * 改法：这里只**记个意**，等下面 commitWireBack + 存盘都跑完再真删（见 finally 末尾）。
       * 摘登记晚几百毫秒没有任何副作用——那一轮这会儿确实还在收尾，说「在跑」才是实话。
       */
      let _unregAfterSave = null;
      {
        const mine = runningTurns.get(sessionId);
        /**
         * 【收尾摘登记：不能因为被新一轮顶掉就永远不摘】
         *
         * 以前判据是「登记的这一条 === 我这条」，对不上就不删。
         * 可主人连着插话 / 反复试的时候，同一个会话会起新的一轮，
         * 把 runningTurns 里的登记顶掉；等老的那一轮 finally 回来，
         * 一看对不上就跳过 —— 那条登记从此永远留在表里。
         * 表现（2026-10-26 实测抓到的）：/api/running 里挂着早就跑完的会话，
         * 于是 /api/interject 以为「还在跑」，把主人插的话挂进一个
         * 永远不会被消费的队列 —— 主人那儿就是「说了一句，一秒就没，也没人答」。
         *
         * 现在改成：只要表里这条不是「比我还新的一轮」，就摘掉。
         * 比谁新看 startedAt；看不出来（缺字段）就当是同一条，照摘不误 ——
         * 宁愿多摘一次（下一轮会自己重新登记），也别留一条死的。
         */
        /**
         * 【收尾：把押后的她的话补上】
         *
         * 她答在我还没开口的时候，话被押进了 reg.whaleParked / whaleParkBox。
         * 现在我这一轮答完了 —— 该把她的话按顺序补进来，让她排在我后面。
         *
         * 这一步必须在摘登记之前做：摘掉之后就找不到那个箱子了。
         */
        /**
         * 【收尾：把押后的她的话补上】—— 2026-10-26 加诊断
         *
         * 实测症状：她说了话、日志写着「押后」，但会话文件里没有。
         * 所以这里每一步都留痕：押了几条、push 前几条、push 后几条、存盘成没成。
         * 出问题一眼能看出断在哪一步，不用再靠猜。
         */
        try {
          const parked = [];
          const fromReg = (reg && Array.isArray(reg.whaleParked)) ? reg.whaleParked.length : 0;
          const fromBox = (() => {
            const b = whaleParkBox.get(sessionId);
            return (b && Array.isArray(b.whaleParked)) ? b.whaleParked.length : 0;
          })();
          if (reg && Array.isArray(reg.whaleParked)) parked.push(...reg.whaleParked);
          const box = whaleParkBox.get(sessionId);
          if (box && Array.isArray(box.whaleParked)) parked.push(...box.whaleParked);
          try {
            logWhaleAction('补写检查：reg里' + fromReg + '条、旁路箱' + fromBox + '条、合计' + parked.length + '条');
          } catch {}
          if (parked.length) {
            const msgs = Array.isArray(session.messages) ? session.messages : null;
            if (!msgs) {
              try { logWhaleAction('补写失败：session.messages 不是数组（session=' + (session && session.id) + '）'); } catch {}
            } else {
              const n0 = msgs.length;
              /* 【2026-11-11】同上去重：reg 和旁路箱里可能是**同一个对象的两份引用**
               * （为防丢两边都存），裸 push 会让她同一句话落两遍 —— 主人报的
               * 「回了 3 句、后两句一模一样」就是这个。 */
              const added = pushParkedUnique(msgs, parked);
              let saved = 'ok';
              try { saveSession(session); } catch (e) { saved = '失败:' + String(e && e.message ? e.message : e).slice(0, 80); }
              try {
                logWhaleAction('补写完成：' + n0 + ' → ' + msgs.length + '（+' + added + '，押了' + parked.length + '条），存盘' + saved);
              } catch {}
            }
          }
          if (reg) reg.whaleParked = [];
          /**
           * 【别一刀切清空】2026-10-26 修
           *
           * 原来这里无条件 delete，可箱子里的东西可能**是刚放进去、还没轮到补**的——
           * 清掉就等于把她说的话扔了（实测「重启后小鲸的话没了」就是这么来的）。
           * 现在：真补完了才清；没补完（列表还非空）就留着，下一轮收尾接着补。
           */
          const leftBox = whaleParkBox.get(sessionId);
          const leftN = (leftBox && Array.isArray(leftBox.whaleParked)) ? leftBox.whaleParked.length : 0;
          try { logWhaleAction('收尾后箱里剩' + leftN + '条（下一轮开跑会补）'); } catch {}
          // 只清空，不删箱子：箱子留着她下一句还能放进来，下一轮开跑会补
          if (leftBox) leftBox.whaleParked = [];
        } catch (e) {
          try { logWhaleAction('补写整段抛错：' + String(e && e.message ? e.message : e).slice(0, 120)); } catch {}
        }

        /**
         * 【只删自己，别人的一概不碰】—— 2026-10-26 修
         *
         * 原来这里有个「按时间戳兜底」：mineAt <= myAt 就删。
         * 看着是想清理脏记录，实际把**插话接续刚起的那一轮**也删了。
         *
         * 后果：这一轮收尾 → 删掉了接续轮的登记 → 接续轮自己跑着，
         * 但下一句插话进来时 runningTurns 是空的，被判成「没有在跑的那一轮」；
         * 更要命的是收尾里那句 startQueuedTurn 会因为登记不对而被挡，
         * 插进去的话就永远没人答 —— 主人看到的就是「插了，没反应」。
         *
         * 现在的规矩很简单：登记里是我自己才删。不是我的，一个字都不动。
         * 脏记录由 deleteSession / 会话回收自己处理，不在这条热路径上兜。
         */
        if (!mine) {
          // 已经没人登记了，什么都不用做
        } else if (mine === reg) {
          _unregAfterSave = mine;      // 真正的 delete 放到存盘之后（见 finally 末尾）
        }
        // else：登记的是别人（多半是插话接续刚起的那一轮），留着它，别动
      }
      // 正常结束那条路已经接过一次；出错 / 被中止时这里兜底，
      // 不然「半截回答」也跟着丢。commitWireBack 内部用 Set 记账，重复调不会重复接。
        try {
          commitWireBack();
        } catch {}
        /* 【#832】旧轮工具循环与迟到 tool_end 落位后，再落停止收口和 stopKeptInputs（排在工具组之后） */
        try { commitToolsNow(); } catch {}
        try { flushStopClosure(reg, sessionId, session); } catch {}
        try { flushStopKeptInputs(reg, sessionId, session); } catch {}
        /**
         * 【收尾存盘：绝不能拿这一轮开工时那份老 session 覆盖】
         *
         * 2026-10-26 实测抓到的真凶（插话丢话）：
       *   · 这一轮在 4212 行 getSession() 拿到 session 对象，一路攥着；
       *   · 主人插话时 /api/interject 也调 getSession()，但那边发现磁盘比内存新，
       *     会从磁盘 loadSession() 读一份**全新的对象**，push 话、存盘；
       *   · 等这一轮收尾，这里的 saveSession(session) 拿**老对象**一写 ——
       *     插话那句连同它存过的盘，整个被盖回去。
       *   现象就是：插话那一刻磁盘上真有，跑完就没了，而且没人答。
       *
       * 现在的做法：存盘前先把「最新的那份」取出来，把这一轮的成果并进去。
       *   判据只看对象的 messages 是否同一个数组 —— 同一个就是同一份，直接写；
       *   不是同一个，说明中途被换过（插话 / 别的进程），得并回去。
       *   怎么并：见下面「按位置对齐」——比位置，不比内容。
       */
      try {
        const latest = getSession(sessionId);
        if (latest && latest !== session && Array.isArray(latest.messages) && Array.isArray(session.messages)) {
          /**
           * 【按位置对齐，不按内容去重】2026-10-27 修
           *
           * 上一版用「角色+文本+工具id」当指纹去重，把主人真说过的两句一样的话
           * （连点两次「继续」、插话里重复同一句）当成一条吞掉；她的回复若与上一轮
           * 一字不差，也会被当成「已经有了」丢掉。这就是主人看到的「我说的话后面的
           * 内容全消失了」。
           *
           * 现在改成比位置：
           *   · 先求这一轮与磁盘最新那份的「最长公共前缀」——前缀里铁定是同一批消息，
           *     原样保留，哪怕内容重复也不合并；
           *   · 前缀之后，这一轮多出来的，按原顺序整体接到 latest 末尾。
           * 两头都不丢，重复的两句也各归各位。
           */
          const sameMsg = (a, b) => {
            if (a === b) return true;
            if (!a || !b) return false;
            if (String(a.role || '') !== String(b.role || '')) return false;
            const ta = typeof a.content === 'string' ? a.content : (a.content == null ? '' : JSON.stringify(a.content));
            const tb = typeof b.content === 'string' ? b.content : (b.content == null ? '' : JSON.stringify(b.content));
            if (ta !== tb) return false;
            const ida = Array.isArray(a.tool_calls) ? a.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',') : '';
            const idb = Array.isArray(b.tool_calls) ? b.tool_calls.map((t) => String(t && t.id ? t.id : '')).join(',') : '';
            if (ida !== idb) return false;
            return String(a.tool_call_id || '') === String(b.tool_call_id || '');
          };
          let common = 0;
          while (common < latest.messages.length && common < session.messages.length
            && sameMsg(latest.messages[common], session.messages[common])) common++;
          let merged = 0;
          /**
           * 【压缩过的那一头，一条都不许往回接】2026-10-29 修
           *
           * 「按位置对齐」这条规矩本来是给插话用的，可它跟压缩撞在一起就出事：
           *
           *   压缩把 [start, cut) 折成一条摘要、插在头部后面 —— 公共前缀当场断在第 1 条，
           *   于是「前缀之后这一轮多出来的」就变成了内存里那 500 多条老消息，
           *   一条不落地整段接回压缩后的最新那份 → 2057 条 → 压了个寂寞。
           *   而且摘要会被挤到中间、下一轮再也压不到它，越堆越多。
           *
           * 所以并之前先认出「这一轮是不是刚压过」：
           *   · 内存这份里带 summary 的消息（压缩产物）数量比磁盘那份**多** —— 是这一轮压的；
           *   · 或者磁盘那份里有 summary、内存这份没有 —— 是别的路压的，这边更得让。
           * 只要认出来，就只允许接「压缩点之后新长出来的那几条」：
           *   以内存这份里最后一条 summary 为界，它前面的老消息一律不接。
           *
           * 没压缩的普通收尾（插话把话补回来那条路）完全不受影响：一份 summary 都没有，
           * `cutAt` 就是 0，行为跟以前一模一样。
           */
          const countSummary = (arr) => arr.reduce(
            (n, m) => n + (m && m.summary && m.context ? 1 : 0), 0,
          );
          const sumMem = countSummary(session.messages);
          const sumDisk = countSummary(latest.messages);
          let from = common;
          if (sumMem > 0 || sumDisk > 0) {
            /**
             * 认出来了：这一轮（或别的路）动过压缩，那就**只接压缩之后新长出来的那一段**。
             *
             * 判据是「连续」：从公共前缀往后走，找到的位置必须一路到尾都是磁盘里没有的，
             * 才算新尾巴。中间只要又撞上一条磁盘里有的，说明这段里头掺着老消息
             * （压缩把长度改了，老消息在两边对不上号），这种情况一律整段不接。
             *
             * 三条场景说明为什么要这么严：
             *   · 压缩后啥也没说 → 后面全是老消息，找不到干净的新尾巴，接 0 条 ✔
             *   · 压缩后说了 3 句 → 那 3 句连着，接 3 条 ✔
             *   · 压缩后说了 3 句又聊了几句（新老交替）→ 宁可这一段不接，
             *     也不能把老消息接回去把压缩推翻 —— 那一轮的话下轮还会再说。
             */
            const inDisk = new Set(latest.messages);
            from = session.messages.length;
            for (let i = common; i < session.messages.length; i++) {
              let clean = true;
              for (let k = i; k < session.messages.length; k++) {
                if (inDisk.has(session.messages[k])) { clean = false; break; }
              }
              if (clean) { from = i; break; }
            }
          }
          for (let i = from; i < session.messages.length; i++) {
            const m = session.messages[i];
            if (!m) continue;
            if (String(m.role || '') === 'system') continue;   // system 不并
            latest.messages.push(m);
            merged++;
          }
          try {
            const { logWhaleAction } = await import('./whale-presence.mjs');
            logWhaleAction('收尾合并：最新' + (latest.messages.length - merged) + '条 + 本轮新' + merged + '条 = ' + latest.messages.length + '条');
          } catch {}
          // 这一轮的引用也切到最新那份，后面的代码看到的是同一个
          session.messages = latest.messages;
          if (latest.rewinds) session.rewinds = latest.rewinds;
          stripExtraSystem(latest.messages);
          saveSession(latest);
          sessions.set(sessionId, latest);
        } else {
          stripExtraSystem(session.messages);
          saveSession(session);
        }
      } catch (e) {
        // 合并失败就退回原来的写法，至少别把这一轮也丢了
        try {
          const { logWhaleAction } = await import('./whale-presence.mjs');
          logWhaleAction('收尾合并失败，退回原写法：' + String(e && e.message ? e.message : e).slice(0, 120));
        } catch {}
        saveSession(session);
      }
      // 这一轮已经进了正式历史，草稿没用了，删掉。
      // 注意顺序：saveSession 必须在 dropDraft 之前 —— 万一存盘失败，
      // 草稿还在，下次打开还能救回来。
      dropDraft(sessionId);
      /**
       * 【岁月史书：这一轮已经落盘了，顺手把它并进史书】
       *
       * 主人要的是「自动记录所有会话的全部上下文内容」。所以不能等主人想起来去点，
       * 得在每轮收尾自己并进去。
       *
       * 三个必须守的规矩：
       *   ① 放在 saveSession 之后 —— 史书读的是磁盘上的会话，先写会话再编史，
       *      否则并进去的是旧的那份，最新这一轮永远差一步。
       *   ② 不 await —— 建库要读全部会话、写索引，几十到几百毫秒。
       *      串在这一轮的返回值上，主人就会觉得「她答完了还在卡」。
       *   ③ 失败一律吞掉 —— 史书坏了是「少一本书」，不能因此让这一轮报错或丢消息。
       *
       * 增量：buildChronicle 自己看 updatedAt + 条数，没变的会话直接跳过，
       * 只为这一个会话重编，不是每次都全量重来。
       */
      {
        const bookSid = sessionId;
        setImmediate(() => {
          import('./chronicle.mjs')
            .then(({ buildChronicle }) => {
              const r = buildChronicle({});
              if (process.env.CHRONICLE_DEBUG) {
                console.log('[chronicle] ' + bookSid + ' → 全书 ' + r.books + ' 本，本次重编 '
                  + r.rebuilt + ' 本，跳过 ' + r.skipped + ' 本，' + r.elapsedMs + 'ms');
              }
            })
            .catch((e) => {
              console.warn('[chronicle] 并进史书失败（不影响这一轮）：', String(e?.message ?? e));
            });
        });
      }
      /* 【2026-11-12】到这里历史已经落盘、屏幕也收尾了，再摘登记 ——
       * 顺序反过来就是「服务端说没在跑、历史还差一截」那个空档（见上面 _unregAfterSave 的注释）。
       * 【#832】删锁、settled 置位与 finishTurn 放进同一段收尾保证块，任何一步出错都不留死锁。 */
      try {
        if (_unregAfterSave) {
          try { if (runningTurns.get(sessionId) === _unregAfterSave) releaseTurnRegistration(runningTurns, sessionId, _unregAfterSave); } catch {}
        }
        try {
          if (!ac.signal.aborted || String(ac.signal.reason ?? '') === 'stop') dropInterrupted(sessionId);
        } catch {}
      } finally {
        reg.settled = true;
        try { finishTurn(); } catch {}
      }
      /* 停止后超过 3s 才退出的慢工具：主人新发的话已在 inbox 里，旧轮退出后由排队轮接着答（不并发写 history） */
      if (reg.afterStopAutoRun && inboxCount(sessionId) > 0) {
        setImmediate(() => {
          startQueuedTurn(sessionId, null).catch((e) => {
            try { console.warn('[stop-followup] 停止后排队接续失败：' + String(e?.message ?? e)); } catch {}
          });
        });
      }

    }
    return res.end();
  }

  if (req.method === 'POST' && url.pathname === '/api/stop') {
    const { sessionId = 'default' } = await body(req).catch(() => ({}));
    const turn = runningTurns.get(sessionId);
    if (turn?.ac && !turn.ac.signal.aborted) turn.ac.abort('stop');
    if (turn) turn.stopRequested = true;

    /* 【#832 P0-1】停止不再当场删 runningTurns、不置 lv.done=true、不把压话 push 进 _s.messages：
     * 1. 旧轮登记项暂存 stopKeptInputs，由旧轮 finally（工具循环退出、迟到 tool 结果已贴回 owner 段后）统一 flush 并落盘；
     * 2. runningTurns 的锁由旧轮自己按属主 releaseTurnRegistration 释放，并仅在收尾完成时置 reg.settled = true；
     * 3. 界面点停止仍即时拿到 running:false + stopping:true 解冻，输入新消息由 /api/chat 闸门排队/等收尾，绝不并发两轮写同一 history。 */
    try {
      const _left = peekInbox(sessionId);
      const _queued = [...(_left.steps || []), ...(_left.turns || [])];
      if (_queued.length) {
        if (turn && turn.settled !== true) {
          turn.stopKeptInputs = Array.isArray(turn.stopKeptInputs) ? turn.stopKeptInputs : [];
          turn.stopKeptInputs.push(..._queued);
          clearInbox(sessionId);
        } else if (!turn) {
          // 会话当前没有运行轮登记：不存在迟到工具写 history 的对手方，直接落到干净队尾
          const _s0 = getSession(sessionId);
          if (_s0) writeStopKeptItems(_s0, _queued);
          clearInbox(sessionId);
        }
      }
    } catch { /* 清不掉不影响停止 */ }

    if (turn && turn.settled !== true) {
      try {
        const lv = liveLogs && liveLogs.get && liveLogs.get(sessionId);
        if (lv) { lv.stopping = true; lv.done = false; }
      } catch {}
      // 双保险：轮 promise 正常 resolve 后若还有未 flush 的压话（理论上 finally 已清），补落一次
      try {
        if (turn.done && typeof turn.done.then === 'function') {
          Promise.resolve(turn.done).then(() => {
            if (turn.stopKeptInputs && turn.stopKeptInputs.length) {
              flushStopKeptInputs(turn, sessionId, getSession(sessionId));
            }
          }).catch(() => {});
        }
      } catch {}
    } else if (turn && turn.settled === true) {
      try { releaseTurnRegistration(runningTurns, sessionId, turn); } catch {}
    }

    return json(res, 200, {
      ok: true,
      stopped: Boolean(turn?.ac),
      running: false,
      stopping: true,
      stillStopping: Boolean(turn && turn.settled !== true),
    });
  }

  // 生成中插话：先把这句落盘，再停住当前这一轮，让前端带着新话接着跑。
  if (req.method === 'POST' && url.pathname === '/api/interject') {
    /* 【2026-11-05 修·插话丢附件】
     *
     * 主人报的现象：把图片拖进输入框、补一句话、发送 —— 只发出去了文字，图没了。
     * 根因就在这条接口：生成中点发送走的是「插话」，而插话只传 message，
     * 服务端也只认 message。附件从头到尾没进过任何一环。
     *
     * 更糟的是「只拖图不打字就发」：前端 `if (!busy || !text) return` 直接返回，
     * 图静悄悄消失，连个提示都没有。所以这里也要允许「只有附件没有字」。 */
    const { sessionId = 'default', message = '', atChars = null, attachments = [] } =
      await body(req).catch(() => ({}));
    const _att = Array.isArray(attachments) ? attachments.filter((a) => a && a.path) : [];
    if (!isSessionId(sessionId)) return json(res, 400, { error: 'bad sessionId' });
    if (!String(message).trim() && !_att.length) return json(res, 400, { error: 'empty message' });

    const session = getSession(sessionId);
    if (!session) return json(res, 404, { error: 'session not found' });
    /* 插话带的图也算这个会话的「最近一张图」：要么走信箱、要么收尾后直推，
     * 两条路都把图存成附件路径，这里统一先记住最近一张。 */
    try {
      const _imgs = _att.map((a) => a && a.path).filter((p) => p && isImagePath(p));
      if (_imgs.length) { session._lastImage = _imgs[_imgs.length - 1]; saveSession(session); }
    } catch {}

    const turn = runningTurns.get(sessionId);
    /**
     * 有没有「真的在跑的那一轮」—— 这个字段前端一直在等，可我们以前从来不给。
     *
     * 前端的 interject 写好了三路：running:true 接着跑、running:false 认错重发、
     * 出错就说清楚。结果服务端只回 { ok, stopped, count }，那个 running:false
     * 的分支永远走不到 —— 等于把「这句没插进去」的情况一律当成插进去了。
     * 主人看到的就是：打了字、按了发送、消息没了，什么都没发生。
     */
    /**
     * 【判据退回 0.9.26：只看 ac】
     *
     * 以前这里还加了 turn.finished / turn.done 两道形状检查 ——
     * 可 .finished 这个字段在本作用域根本没人赋值（定义在 /api/chat 内层，
     * 这里拿到的 runningTurns 记录上没有），稍微一歪就把「在跑」判成「没在跑」，
     * 插话直接走错分支。0.9.26 只问一句：有个没被 abort 的 ac，就是还在跑。
     */
    const turnAlive = Boolean(turn && turn.ac && !turn.ac.signal.aborted);
    const wasRunning = turnAlive;
    // __iqDbg('interject-in sid='+sessionId+' hasTurn='+!!turn+' wasRunning='+wasRunning);   // 调试日志：要开就删掉行首这两个斜杠
    /**
     * 插话等这一轮收尾，最多等多久。
     *
     * 【为什么是 8000，而且等不到也不算失败】
     * 主人插话时手上很可能正跑着一条长命令（编译、装依赖、扫目录）。
     * 工具收到 abort 会立刻退出，但命令本身、以及这一轮的 finally 收尾
     * （写盘、commitWireBack）还得一会儿。
     *
     * 等不到就不能干等着 —— 但「等不到」只表示「这一轮还在收尾」，
     * **不表示主人的话没被收下**。所以下面无论等没等到，
     * 都照样把这句话 push 进 history 并 saveSession，然后回 ok:true。
     * 前端就是靠这个 ok:true 判断「话已经落盘」的，别改成给 false。
     *
     * 2026-10-26 主人报的「跑长命令时插话，消息消失 + 黄字一闪」，
     * 根子在前端把「没接着跑」误当成了「没插进去」，那边已修；
     * 这里保持原值不动 —— 它只是收窄等待窗口，不是判定。
     */
    const INTERJECT_SETTLE_MS = 8000;

    /**
     * 【退回 0.9.26 的做法：插话就当打断】
     *
     * 主人 2026-10-26 定调：「实在不行，把插话机制恢复成之前的版本」「回退到 0.9.26」。
     *
     * 0.9.26 的做法只有一句：手上这一轮立刻松手（abort），等它收尾，话落盘，
     * 然后由前端拿新话重新起一轮接着答。没有 STOP_WORDS、没有队列、
     * 没有「是不是叫停」的猜测 —— 猜错了（把「停」当普通插话）就是现在这个 bug。
     *
     * 等服务这一轮收尾：历史写完盘、热缓存里的数组也定型了，才好往后接。
     * 等不到（工具还在收尾）也照样往下走：话照收、盘照落。
     */
    /**
     * 【2026-11-01 主人：「插话会直接打断 ai 正在说的话」】
     *
     * 老做法（0.9.26）：先把手上这一轮 abort 掉，等它收尾，话落盘，
     * 再由前端拿新话重起一轮。代价是她正在说的那句话被拦腰砍断 ——
     * 主人看到的像是「我一开口就把她噎住了」。
     *
     * 现在照 dsh 的 steering 来：话只往 inbox 塞一条，**不 abort**。
     * agent loop 在下一步开头把 inbox 取空、当成一条真的 user 消息接进历史，
     * 所以这句话一定是在「她这一步已经说完」之后才被看见的：
     * 不打断正在流的字，也不会丢（每次入队都落盘 .state/inbox/，重启还认得）。
     *
     * 副作用要多说一句：她这一轮可能还要跑好几圈工具才轮到「下一步」，
     * 这段时间主人看着像没反应 —— 所以前端要显示「已收下，排在她这一步之后」。
     */
    if (wasRunning) {
      /*
       * 【2026-11-01 主人：插话要能画在「我说到哪儿」的位置】
       * steer() 把话塞进信箱，agent loop 下一步取走时 push 成一条 user 消息。
       * 那条消息原来不带位置 —— 前端重绘只能排到末尾，主人看到的就是「我的话全堆在后面」。
       * 这里把「插话那一刻我已经说出多少字」一起带进信箱，loop 取走时写进消息的 _atChars。
       */
      try {
        const __n = Number(atChars);
        /* 【2026-11-15 晚·主人报「小鱼工作时用小鲸身份插话，消息变回主人」】
         *
         * 病因：插话走的是 steer → 信箱 → agent loop 取走再 push 成 user 消息，
         * 这条链**从头到尾没带「此刻是谁在说话」**。而 /api/chat 那条路是用
         * currentIdentity(sessionId) 现取身份的（主人身份也存）。
         * 于是插话的气泡和落盘消息都拿不到 _who → 前端兜底成「主人」。
         *
         * 现在在这一刻就把身份取好，三个地方一起带上：
         *   ① 信箱（agent 取走时写进消息的 _who）；
         *   ② 直播清单那条 steer 事件（屏幕上那颗气泡的署名）；
         *   ③ 真的落盘时用同一份（下面 non-running 分支原本就有，口径一致）。
         */
        const __me = (() => { try { return currentIdentity(sessionId); } catch { return null; } })();
        steer(sessionId, message, Object.assign(
          (Number.isFinite(__n) && __n >= 0) ? { atChars: __n } : {},
          _att.length ? { attachments: _att.map((x) => ({ path: String(x.path), name: String(x.name || ''), kind: String(x.kind || '') })) } : {},
          __me && __me.name ? { who: String(__me.name), whoId: String(__me.id || '') } : {},
        ));
      } catch (e) {
        return json(res, 500, { ok: false, running: true, error: '话没排进信箱：' + String(e?.message ?? e) });
      }
      diagLog('interject-steered', 'session=' + sessionId + ' pending=' + inboxCount(sessionId));
      /**
       * 【2026-11-10 主人钦点·插话立刻出现在对话流中间】
       *
       * 主人原话：「消息1，调用工具，在插话预发送阶段【直接发送】后并将插话
       * 显示在这个位置，收到插话内容然后消息2，调用工具」。
       *
       * 数据层本来就是对的（steer 进 inbox，agent loop 下一步取走当 user 消息），
       * 错的只有屏幕：前端把插话画成乐观 pend，合并公式 turns+pend+live 把 pend
       * 排在 live 后面 = 永远卡在屏幕最底，轮末重画才归位。
       *
       * 现在把它作为一条真事件推进**当前这一轮的直播清单**：
       * 位置 = 事件真实顺序（她消息1 的正文/工具之后、消息2 之前），
       * 前端 liveToItems 认出 k:'user' 直出成主人气泡 —— 不再有乐观气泡。
       *
       * events 与 items 两边都落，保证「增量攒」和「从头重算」算出来一模一样
       * （check-live-items-parity 钉的就是这两份逐字相等）。
       */
      try {
        const lv = liveLogs.get(sessionId);
        if (lv && !lv.done) {
          const _steerEv = {
            type: 'steer',
            text: String(message || ''),
            ts: Date.now(),
            at: Date.now(),
            /* 【2026-11-15 晚】署名：前端 liveToItems 用 it.who，缺了就兜底「主人」 */
            ...(() => { try { const w = currentIdentity(sessionId); return w && w.name ? { who: String(w.name), whoId: String(w.id || '') } : {}; } catch { return {}; } })(),
            ...(_att.length ? { atts: _att.map((x) => ({ path: String(x.path), name: String(x.name || ''), kind: String(x.kind || '') })) } : {}),
          };
          lv.rev = (typeof lv.rev === 'number' ? lv.rev : 0) + 1;
          _steerEv.rev = lv.rev;
          if (!Array.isArray(lv.items)) lv.items = [];
          if (Array.isArray(lv.events) && lv.events.length < LIVE_MAX_EVENTS) {
            _steerEv.seq = lv.events.length;
            lv.events.push(_steerEv);
          }
          appendLiveItem(lv.items, _steerEv);
        }
      } catch (e) {
        /* 推不进直播清单不算插话失败：话已经进信箱、落盘了，轮末照样能看到 */
        try { diagLog('interject-steer-item-fail', String(e?.message ?? e)); } catch {}
      }
      return json(res, 200, {
        ok: true,
        running: true,
        steered: true,
        count: inboxCount(sessionId),
      });
    }

    /**
     * 收尾之后必须【重新拿一次 session】。
     *
     * 踩过的坑：上面那个 getSession 是在 abort 之前拿的。等 turn.done 回来时，
     * 这一轮的 finally 已经调过 commitWireBack()，把 assistant / tool 那几条
     * 接回了【内存里那份 session】。可我们手上还攥着 abort 之前的旧对象，
     * 它的 messages 里没有那几条 —— 一 push 再 saveSession，磁盘上刚写好的
     * 半轮对话就被这份旧的覆盖没了。表现就是：插话之后，
     * 前面那一轮的工具调用和她说过的话全消失，只剩主人两句问话。
     */
    /* 【#832】旧轮已 abort 但未 settled（例如前端遇 409 兜底改走 /api/interject）：
     * 也绝不把 user 直接推进还没落齐工具结果的 history，统一入 inbox 并挂旧轮收尾后接续。 */
    if (turn && turn.settled !== true) {
      try {
        const __meQ2 = (() => { try { return currentIdentity(sessionId); } catch { return null; } })();
        steer(sessionId, message, Object.assign(
          Number.isFinite(Number(atChars)) ? { atChars: Number(atChars) } : {},
          _att.length ? { attachments: _att } : {},
          __meQ2 && __meQ2.name ? { who: String(__meQ2.name), whoId: String(__meQ2.id || '') } : {},
        ));
      } catch (e) {
        return json(res, 500, { ok: false, running: true, error: '话没排进信箱：' + String(e?.message ?? e) });
      }
      if (turn.ac?.signal?.aborted) {
        turn.afterStopAutoRun = true;
        try {
          const lvQ2 = liveLogs.get(sessionId);
          if (lvQ2) { lvQ2.done = false; lvQ2.pendingNext = true; }
        } catch {}
      }
      return json(res, 200, {
        ok: true, running: true, steered: true, queued: true, count: inboxCount(sessionId),
      });
    }

    const freshSession = getSession(sessionId) || session;
    const history = freshSession.messages;
    repairHistory(history);
    /* 【2026-11-01 主人：插话要插在「我说到哪儿」的位置，别全堆在末尾】
       以前这里只 push 一条 {role:'user',content}，前端重绘时认不出「这句是插进来的」，
       只好按历史顺序排在整段回答后面。现在带上两个记号：
         _steer: true    —— 这是插话（前端画个「插话」小标）
         _atChars: N     —— 插进来那一刻我已经说了多少字
       前端重绘时按 _atChars 把我那段话劈成两半，把主人的话嵌在中间。
       客户端没传就退回老做法（排末尾）。 */
    const _atC = Number(atChars);
    /**
     * 【2026-11-11 补 _who·署名与防重都要它】
     *
     * /api/chat 那条路一直在存 `_who`（主人身份也存，见 9541 那段注释），
     * 可这条直推**一直没存**。两个后果：
     *   ① 界面重画时这句的署名只能靠兜底，身份功能开着时会画错人；
     *   ② findDupUserRef 的判据里有「同 _who」—— 一边空、一边是「主人」，
     *      对不上 → 前端重发那句又 push 一份 = 插话在历史里出现两遍。
     */
    let _whoName = '';
    let _whoId = '';
    try {
      const __me = currentIdentity(sessionId);
      if (__me) { _whoName = String(__me.name || ''); _whoId = String(__me.id || ''); }
    } catch {}
    const userMessage = {
      ...composeUserMessage(message, _att),
      /* 【2026-11-11 补 at·原来这条没有时间戳】
       * 没有 at 有两个后果：①界面上这句的时间是空的（publicSession 的 ts 兜底读 m.at）；
       * ②findDupUserRef 认不出「这是刚刚直推进来的同一句」（它靠 at 判新鲜度），
       * 于是前端重发那句又会 push 一份 —— 真机探针就是这么抓到 2 份的。 */
      at: Date.now(),
      _steer: true,
      ...(_whoName ? { _who: _whoName } : {}),
      ...(_whoId ? { _whoId } : {}),
      ...(Number.isFinite(_atC) && _atC >= 0 ? { _atChars: _atC } : {}),
    };
    history.push(userMessage);
    /**
     * 【这句话必须真的进磁盘】
     *
     * 实测踩过：上面 push 了、saveSession 也调了，可磁盘上就是没有这句。
     * 原因：freshSession 是 getSession() 现取的，但这一轮的收尾可能晚一步
     * 又把 sessions 里那份换掉，我们写的是个马上要被丢弃的对象。
     *
     * 现在 push 完立刻再 set 一次 + 存一次，并且把「存到哪」记进日志，
     * 出事能一眼看出是没写、还是写到别处去了。
     */
    sessions.set(sessionId, freshSession);
    freshSession.updatedAt = Date.now();
    saveSession(freshSession);
    setLastSessionId(sessionId);
    try {
      const back = getSession(sessionId);
      const okInMem = Boolean(back?.messages?.some((m) => m?.role === 'user' && m.at === userMessage.at && m.content === userMessage.content));
      const { logWhaleAction } = await import('./whale-presence.mjs');
      logWhaleAction('插话落盘：在内存里=' + okInMem + ' 长度=' + history.length);
    } catch {}

    // running 仍按「插话时这一轮到底在不在跑」给，前端据此决定还画不画转圈。
    return json(res, 200, {
      ok: true,
      // 前端靠这个字段决定「接着跑」还是「认错重发」。必须给。
      running: wasRunning,
      stopped: Boolean(turn?.ac),
      count: history.length,
    });
  }

  // ---- 会话之间递话（peer mail）-----------------------------------------
  // 只做三件事：发、看、叫醒。发默认不叫醒（不打断对方、不额外花钱）。
  if (req.method === 'GET' && url.pathname === '/api/peer/mail') {
    const id = url.searchParams.get('id') || getLastSessionId() || '';
    if (!isSessionId(id)) return json(res, 400, { error: 'bad id' });
    return json(res, 200, { ok: true, id, ...peerInfo(id) });
  }

  if (req.method === 'POST' && url.pathname === '/api/peer/send') {
    const { from = '', to = '', text = '', wake = false } = await body(req).catch(() => ({}));
    if (!isSessionId(from) || !isSessionId(to)) return json(res, 400, { error: '会话 id 不合法' });
    if (from === to) return json(res, 400, { error: '别给自己发消息' });
    let title = '';
    try {
      const s = getSession(from);
      if (s) title = s.title || '';
    } catch {}
    const r = postMail({ from, to, text, fromTitle: title });
    if (!r.ok) return json(res, 400, { error: r.error });
    /**
     * 【2026-11-19 修·「她正在跑」就等于「看不到」】
     *
     * 主人问：「为什么递话给其他会话，那个会话不能立即收到并被唤醒？」
     * 以前这条分支只回一句「她正在跑，收尾时自然会看到」—— 然后就没有然后了：
     * 信只是在信箱里躺着，她那一轮**跑完收尾时**才取一次。长任务一跑十几分钟，
     * 主人早以为「递了也没人理」。
     *
     * 其实同一条链子在工具（ask_peer）那边早就修好了：走 deliverMailNow，
     * 她正在跑就 steer 成一条「仅AI可见的系统提示」插进**下一步**，不打断、不花钱。
     * 这里漏了没接。现在接上，而且只接「不唤醒」那一半 ——
     * 她在跑就不用叫醒，绝不多花一分钱。
     *
     * wake=false（不唤醒）时也照样插：插一句话不花钱，
     * 「不打扰」指的是不叫醒、不中断，不是「把话扣着不放」。
     */
    const busy = runningTurns.get(to);
    const busyAlive = Boolean(busy && busy.ac && !busy.ac.signal.aborted);
    if (busyAlive) {
      const d = await deliverMailNow(to, title, text, { allowWake: false, mailId: r.id });
      return json(res, 200, {
        ok: true, id: r.id, woke: false,
        note: (d && d.ok ? '已即时插进她当前这轮（仅AI可见的系统提示）' : '她正在跑，收尾时自然会看到')
          + (d && !d.ok && d.note ? '（' + d.note + '）' : ''),
      });
    }
    if (!wake) return json(res, 200, { ok: true, id: r.id, woke: false, note: '信已经放进她信箱，她下次说话时会看到' });
    // wakePeer 现在是 async（要接住「起不来」的错，别谎报成功），这里得等它
    const ws = await wakePeer(to);
    return json(res, 200, { ok: true, id: r.id, woke: Boolean(ws && ws.ok), note: ws && ws.note });
  }


  /**
   * 【2026-10-31 「清空当前」已下线】
   *
   * 主人原话：「把【清空当前】按钮以及对应效果删除，我严重怀疑就是因为这个的原因清空的」。
   * 前端按钮和调用已经整块拆掉；这儿留一个明确的拒绝，
   * 万一以后有旧页面 / 别的代码还在调它，也不会悄悄把记录清掉。
   *
   * 真要清空，去会话面板里删那一整个会话 —— 那一步有确认、看得见。
   */
  if (req.method === 'POST' && url.pathname === '/api/reset') {
    return json(res, 410, {
      error: '「清空当前」这个功能已经下线了，会话记录不会再被它清掉。要清空请到会话面板里删掉那一整个会话。',
      gone: true,
    });
  }

  if (req.method === 'GET') return serveStatic(req, res);
  json(res, 405, { error: 'method not allowed' });
});

/**
 * 新建会话的默认思考强度。
 *
 * 历史：11-15 定「低」→ 11-17 改「自动」→ 【2026-12-26 主人改回「低」】
 * 原话：「我发现每次开新会话时，左上角的思考强度是【自动】，我希望每次开新会话
 * 时的思考强度默认为【低】」。
 * （「自动」这一档同时被改名为「默认」，语义是「按模型上游自带档位」，不再当默认。）
 * 只影响新会话；右上角给模型设的全局档、以及所有老会话都不动。
 */
const NEW_SESSION_DEFAULT_LEVEL = 'low';

/**
 * 退出前通知外面一声（服务句柄上的 on('exit')）。
 * 由 startServer 填真身，模块级只是为了 /api/app/restart 能够到它。
 */
let emitExit = () => {};

/**
 * 测试专用出口：把 emitExit 暴露出去，好在不改代码的前提下验证
 * 「服务自己退出 → 主进程收到 exit(75)」这条路上真的会有人被叫到。
 * 只在测试里用，业务代码一个字都不用。
 */
export function __emitExitForTest(code = 75) {
  emitExit(code);
}

/**
 * 测试专用出口：把「直播清单怎么合」暴露出去。
 *
 * 为什么要这个口子：主人报的「发消息被工具调用显示截断」是**流式过程中**的形态，
 * 落盘的正文一直是完整的（我核过 9 个真实会话，工具轮带的正文条条收尾正常）。
 * 也就是说病只在 appendLiveItem 这条合并路上，而它是模块内私有函数 ——
 * 不起服务、不花钱跑模型就没法验。与其花真钱跑一轮，不如把纯函数露出来直接喂事件。
 *
 * appendLiveItem 是纯的（只动传进去的数组，不碰全局），露出来没有副作用。
 */
export const __appendLiveItemForTest = (items, ev) => {
  appendLiveItem(items, ev);
  return items;
};

/* ────────────────────────────────────────────────────────────────
 * 【掐轮之后，自己接回来】
 *
 * 主人 2026-11-08 凌晨问：「为什么小鱼Agent里面的会话总是做任务做着做着自己停了」。
 *
 * diag.log 里 00:53~01:07 这十四分钟，六个会话轮着被看门狗掐：
 *   静了 700 秒 / 325 秒 / 443 秒 / 306 秒 / 310 秒 / 305 秒
 * 掐掉之后**没有任何人接** —— 界面就那样停在半路，主人只能自己再打一句。
 * 「自己停了」这四个字，指的就是这一段。
 *
 * 掐本身不算错（真卡死的时候总得有人动手），错在**掐完就撒手**。
 * 现在掐完做三件事：
 *   ① 等旧轮真的退干净（不然两轮同时改同一个 messages 数组）；
 *   ② 往会话里补一句框架消息，说清楚「刚才怎么了、现在重来」——
 *      前端不画成主人说的话，但主人回来看得见原因；
 *   ③ 用接续轮把活接上（跟定时任务走同一条路：startQueuedTurn）。
 *
 * 还要防死循环：上游真挂了的时候，「掐 → 接 → 再掐」能转到天亮。
 * 所以同一会话半小时内最多自动接 2 次，第 3 次就老实停下，把话说清楚。
 * ──────────────────────────────────────────────────────────────── */
/* 【2026-11-12·上游故障静默自动接回】连败账：sid → { n, lastAt, lastCode }。
 * 上游挂（5xx/429/断连）不落口述话、不弹错误，静默接回；半小时内连败超过
 * UP_FAIL_MAX 次才在历史里落一条系统提示。正常收尾（commitWireBack）清零。 */
const upFailBook = new Map();
const UP_FAIL_MAX = 3;
const UP_FAIL_WINDOW = 30 * 60 * 1000;
const stuckRetryBook = new Map(); // sid → { n, lastAt }
const STUCK_RETRY_MAX = 10;       // 半小时内最多自动接几次（主人钦定 10；太少：上游持续挂时两下用光，主人完全无感）
const STUCK_RETRY_WINDOW = 30 * 60 * 1000;
/* give-up 之后给主人落的那条 note 别刷屏：同一会话 30 分钟内只落一次 */
const gaveUpNoted = new Map();    // sid → lastAt
/* 「上游抖了正在重试」那条首次提示的防刷屏账 */
const upNotedAt = new Map();      // sid → lastAt

function scheduleStuckRetry(sid, info = {}) {
  const sessionId = String(sid || '');
  if (!sessionId) return;
  const now = Date.now();
  const rec = stuckRetryBook.get(sessionId) || { n: 0, lastAt: 0 };
  if (now - rec.lastAt > STUCK_RETRY_WINDOW) rec.n = 0;

  if (rec.n >= STUCK_RETRY_MAX) {
    diagLog('stuck-retry-give-up', sessionId + ' 半小时内已经自动接过 ' + rec.n + ' 次还是停，不再硬接了');
    /* 【2026-11-12 修·主人报「莫名其妙就停了」】give-up 之后历史上什么都没有，
     * 她看起来就像人间蒸发 —— 至少给主人留一句话（一次性，30 分钟不重复）。 */
    try {
      const _last = gaveUpNoted.get(sessionId) || 0;
      if (now - _last > STUCK_RETRY_WINDOW) {
        gaveUpNoted.set(sessionId, now);
        const _s = getSession(sessionId);
        if (_s) {
          _s.messages.push({
            role: 'assistant',
            note: true,
            content: '',
            text: '（上游连着几次都没接上，自动重试的额度用完了，先停在这儿。主人再喊我一声就接着来。）',
            at: now,
            __turnErr: true,
          });
          try { saveSession(_s); } catch {}
        }
      }
    } catch {}
    return;
  }
  rec.n += 1;
  rec.lastAt = now;
  stuckRetryBook.set(sessionId, rec);

  const idleSec = Math.max(0, Math.round(Number(info.idleMs || 0) / 1000));
  let waited = 0;
  const timer = setInterval(() => {
    waited += 4000;
    const t = runningTurns.get(sessionId);
    const stillAlive = Boolean(t && t.ac && !t.ac.signal.aborted);
    /* 旧轮还在退 —— 再等等；最多等 90 秒，等不到也不管了，硬接 */
    if (stillAlive && waited < 90000) return;
    clearInterval(timer);
    (async () => {
      try {
        const sess = getSession(sessionId);
        if (!sess) return;
        sess.messages = Array.isArray(sess.messages) ? sess.messages : [];
        sess.messages.push({
          role: 'user',
          context: true,      // 框架消息：前端不画成「主人说的话」
          _sysNote: true,
          _at: Date.now(),
          /* 【2026-11-12 主人定·自动接回要静默】这条框架消息她读得到、界面不画 ——
           * 文案按断因给：看门狗掐的用老话；上游挂的自带说明（见 error 分支）。 */
          content: String(info.noteText || ('（刚才那一轮静了 ' + (idleSec || 60) + ' 秒没有动静，我把它掐断，重来一次——接着做。）')),
        });
        try { saveSession(sess); } catch {}
        diagLog('stuck-retry', sessionId + ' 第 ' + rec.n + ' 次自动接回（静了 ' + idleSec + ' 秒）');
        await startQueuedTurn(sessionId, null);
      } catch (e) {
        diagLog('stuck-retry-fail', sessionId + ' ' + String((e && e.message) || e));
      }
    })();
  }, 4000);
  if (typeof timer.unref === 'function') timer.unref();
}

export function startServer({ port = config.port, quiet = false, selfCheck = true } = {}) {
  /* 【1.1.111 删·整轮看门狗】
   * turn-watchdog 模块与本处挂载整道拆除（自 2026-11-12 起挂载就是停用空壳，防回潮直接删干净）。
   * 真卡死兜底不变：llm 空闲超时报错 → 错误驱动自动接回（scheduleStuckRetry 本体保留），
   * 单工具 30 分钟、整轮 3 小时时间闸照常。 */

  /* 【2026-12-30 一次性迁移·存量会话模型钉死】
   * 规则改口径前建的老会话大多没有 modelId，实际在跟全局默认漂。启动时给每个
   * 存量会话把当下生效的默认聊天模型补钉上，等于把「现在这一刻它实际用的就是这条」
   * 冻进盘里；从此模型页切全局默认不再波及任何老会话。
   * 只补没有 modelId 的；已有覆盖一字不动；只有 .env / 一条都没配时整轮跳过
   * （真配上第一条聊天模型后，llm 第一次解析时仍会补钉）。失败只警告不挡启动。 */
  try {
    const _act = activeEndpoint();
    if (_act && _act.id && _act.source === 'user') {
      let _pinned = 0;
      for (const _s of listSessions()) {
        const _sid = String(_s && _s.id || '');
        if (!_sid) continue;
        try {
          if (!getOverride(_sid).modelId) { setOverride(_sid, { modelId: _act.id }); _pinned++; }
        } catch {}
      }
      if (_pinned) console.log('[override] 启动迁移：给 ' + _pinned + ' 个还没钉过模型的存量会话补上了默认模型 ' + _act.id + '（之后只认左上角）');
    }
  } catch (e) { console.warn('[override] 存量会话模型迁移没跑成（不影响使用）：', String(e?.message ?? e)); }
  // 知识库首次初始化：cards.json 不存在时写入内置踩坑卡（2026-11-12 主人钦点）
  try { initKnowledge(); } catch (e) { console.warn('[knowledge] 初始化失败（不影响主流程）：', String(e?.message ?? e)); }
  /* 【1.1.111 自查书补齐】老机器 cards.json 已存在时 initKnowledge 会补缺的 kb-selfbook-* 章节
   * （见 knowledge.mjs ensureSelfbookCards）；这里再显式调一次防 initKnowledge 入口改动漏补。 */
  try {
    import('./knowledge.mjs').then((m) => {
      try { if (m && typeof m.ensureSelfbookCards === 'function') m.ensureSelfbookCards(); } catch {}
    }).catch(() => {});
  } catch {}
  /* 【2026-12-30 加·#786 GitHub 更新检测】启动后异步只读查一次登记表（skills/_update-sources.json）：
   * 不 await、不阻塞监听、失败静默只记状态；查到新版由 agent.mjs 既有 _sysNote 插入点
   * 顺路递给运行中会话（不上屏冒充主人）。隔离测试实例跳过（XY_TEST_INSTANCE=1），
   * 免得每跑一条检查就去打 GitHub 烧额度。 */
  try {
    if (process.env.XY_TEST_INSTANCE !== '1') {
      import('./update-check.mjs').then((m) => {
        try { m.kickoffUpdateCheck(); } catch {}
      }).catch(() => {});
    }
  } catch {}
  const _bootT0 = Date.now();   /* 【2026-11-13】启动相位基准（boot-lag / boot-resume-sched 共用） */

  /* 【2026-11-13 修·重启慢（主人问「为什么重启很慢」）】
   * boot.log 实锤：同一次重启「服务听上了 +660ms」但「页面加载完 +20089ms」，
   * 且 boot-resume 的 +8s 定时器拖到 +15s 才响 —— 服务事件循环在启动后被什么东西
   * 同步卡了 7 秒+。历史几次重启页面加载 3.3s / 4.3s / 16.4s / 20s 波动巨大，
   * 读代码猜不出来，装一个 60 秒的事件循环卡顿探测器：哪一拍 drift 超过 300ms
   * 就写 diag.log（带当时在跑的第几秒），下次重启数据自己说话。 */
  try {
    const _t0 = Date.now();
    let _last = _t0;
    const _lagTimer = setInterval(() => {
      const now = Date.now();
      const drift = now - _last - 250;
      _last = now;
      if (drift > 300) {
        diagLog('boot-lag', `启动第 ${now - _t0}ms 事件循环卡了 ${drift}ms`);
      }
      if (now - _t0 > 60000) clearInterval(_lagTimer);
    }, 250);
    _lagTimer.unref?.();
  } catch {}


  /* 【2026-11-13 修·重启慢】boot-lag 实锤主进程事件循环被同步卡 11.3s（+2.7→+14s），
   * 但探针只能在事后喊疼，指不出卡在哪个函数。装 CPU 剖析器：启动后自动采 60 秒
   * （2026-11-25 从 25 秒拉长：实测大卡顿全在 34–46.4 秒，25 秒窗口根本够不着，
   * 采出来的火焰图 21 秒是 idle，白白误导一整轮排查），
   * 存 .state/boot-cpu.cpuprofile —— 卡在哪一行，火焰图数据自己说话。 */
  try {
    import('node:inspector').then((inspector) => {
      const session = new inspector.Session();
      session.connect();
      const post = (m, p) => new Promise((r) => session.post(m, p, (e, res) => r(e ? null : res)));
      return post('Profiler.enable')
        .then(() => post('Profiler.setSamplingInterval', { interval: 1000 }))   // 1ms 采样，定位毫秒级热点
        .then(() => post('Profiler.start'))
        /* 【2026-11-25 修·剖析窗口够不着真卡顿】原来只采 25 秒，可 boot-lag 三次实测
         * 卡顿都落在启动第 36–41 秒（36744ms / 40928ms / 41013ms），剖析早就停了，
         * 存下来的 cpuprofile 里 21 秒是 idle —— 于是「剖析说没热点、探针说卡 10 秒」
         * 互相打脸，白查一整轮。全量翻 diag.log，大卡顿全落在启动第 34–46 秒
         * （34006ms/3643ms、36744ms/6188ms、40928ms/9916ms、41013ms/10379ms、
         *  46443ms/15955ms），最晚一处在 46.4 秒。窗口跟探针同寿（60 秒）才兜得住。 */
        .then(() => new Promise((r) => setTimeout(r, 60000)))
        .then(async () => {
          try {
            const r = await post('Profiler.stop');
            const prof = r?.profile;
            if (prof) {
              writeFileSync(join(config.dataDir, '.state', 'boot-cpu.cpuprofile'), JSON.stringify(prof));
              diagLog('boot-cpu', '启动期 CPU 剖析已存 boot-cpu.cpuprofile');
            }
          } catch { /* 剖析失败不影响服务 */ }
          try { session.disconnect(); } catch {}
        });
    }).catch(() => { /* inspector 起不来就算了 */ });
  } catch { /* 同上 */ }

  // 返回一个「服务句柄」：{ port, url, close(), on/once/off('exit') }。
  //
  // 【为什么要 on('exit')】electron/main.cjs 里早就写着「服务端因为重启自己退了
  // （退出码 75）→ 把服务重起一遍再刷新窗口」，可它监听的是 serverInfo.on('exit')，
  // 而这里以前返回的对象根本没有 on —— 那段重启分支从加进去那天起一次都没跑过。
  // 主人点「重启让它生效」的结果是：窗口还在，服务没了，页面变白。
  // 现在补上：自己退之前先 emitExit(code)，主进程就能接住。
  //
  // 【为什么 emitExit 放在模块级】/api/app/restart 那个分支在请求处理里，
  // 拿不到 startServer 的闭包。写成闭包内变量时点重启就是
  // 「ReferenceError: emitExit is not defined」，进程没退成、窗口白着。
  const exitListeners = new Set();
  const on = (ev, fn) => {
    if (ev === 'exit' && typeof fn === 'function') exitListeners.add(fn);
    return handle;
  };
  const once = (ev, fn) => on(ev, fn);
  const off = (ev, fn) => {
    if (ev === 'exit' && fn) exitListeners.delete(fn);
    return handle;
  };
  emitExit = (code) => {
    for (const fn of [...exitListeners]) {
      try { fn(code); } catch (e) { console.warn('[exit] 监听者出错:', String(e?.message ?? e)); }
    }
  };
  const close = () => new Promise((r) => {
    try {
      server.close(r);
      /* 【2026-11-15 主人报·重启慢】光 close 只是「不再接新连接」，已经建立的
       * 长连接（直播 SSE、页面 keep-alive）会一直挂着 —— 实测它们能把主进程
       * 退出拖住几十秒。这里主动掐断，句柄立刻释放。
       * （closeAllConnections 要 Node 18.2+，老版本就静默跳过。） */
      try { server.closeAllConnections?.(); } catch {}
      try { server.closeIdleConnections?.(); } catch {}
    } catch { r(); }
  });
  /** 回给调用者的句柄。port/url 在 listen 回调里补上。 */
  const handle = { port: 0, url: '', close, on, once, off };

  // 第一件事：装上进程兜底。
  // 以前整个项目没有 uncaughtException / unhandledRejection 处理，
  // Node 15 之后一个没人接的 Promise 拒绝就能把进程直接杀掉——
  // 表现就是「聊着聊着她突然没了」，跑长任务时那一轮回复全丢。
  // 退出之前先把每个正在跑的会话的草稿落盘，草稿会在下次打开时接回来。
  installGuards({
    onFatal: () => {
      for (const id of runningTurns.keys()) {
        try {
          const s = runningTurns.get(id);
          const d = s && s.draft;
          if (d && String(d.text || '').trim()) {
            saveDraft(id, { text: d.text, reasoning: d.reasoning || '', toolCalls: d.tools || [], startedAt: d.startedAt });
          }
          // 除了留草稿，还得让「下次启动自动接着跑」有据可依。
          // 草稿只管「把半截话补进历史」，管不了「这一轮还没做完」——
          // 以前主人回来只看到半截话，得自己再打一句「接着做」。
          markInterrupted({
            sessionId: id,
            text: d ? d.text : '',
            reason: '进程崩了（同类错误反复出现，兜底退出）',
            taskLine: lastUserLine(id),
            /* 【2026-11-12 修·同上：崩兜底退出时那一轮铁定在跑，属于「真的被打断」，
             *  不带 autoResume 的话开机自续会把它当清单老账跳过 → 重启后不续上。 */
            autoResume: true,
          });
        } catch {}
      }
    },
  });

  /* 【2026-11-02 主人要求：删掉「重启后自动续上」】
   *
   *  主人原话：「删除重启后自动续上的功能」。
   *
   *  原来这里 setTimeout 3 秒后自己爬起来接着跑上一轮 —— 现在整段拿掉。
   *  重启就是重启：界面停在「上次断在这儿」，主人想看 / 想接着说，自己发一句就行。
   *
   *  保留的（不是这条功能，别一起删）：
   *   · 程序自己退出后能自动重新进来（electron/main.cjs 的 relaunch）；
   *   · POST /api/resume 手动续跑接口（主人主动点才跑）；
   *   · resume.mjs 的落盘记录（给上面那个手动接口用）。
   */

  /* 【2026-11-02 主人要求】重启后自动发一句「重启了」
   *
   *  原话：「重启后让我自动发一句：重启了」，而且
   *  「必须是你手动调用工具自动重启才会这样，而不是我手动关掉你你还会自动重启」。
   *
   *  凭据只有一个：/api/app/restart 退出前写下的 after-restart.json。
   *  主人自己关窗口 / 托盘退出，压根不经过那个接口，也就没有这个文件 —— 什么都不会发生。
   *  用完就删，免得下一次普通启动又冒一句。
   */
  setTimeout(() => {
    let _tell = null;
    const _mark = join(config.dataDir, '.state', 'after-restart.json');
    try {
      if (!__diagExists(_mark)) return;
      try { _tell = JSON.parse(__diagRead(_mark, 'utf8')); } catch { _tell = null; }
      try { __fsUnlinkSync(_mark); } catch {}
    } catch {}
    if (!_tell || !_tell.sessionId) return;
    const _sid = String(_tell.sessionId);
    try {
      const _s = getSession(_sid);
      if (!_s) return;
      // 只说一句「重启了」，不带任何「接着干」的提示（那是主人另外砍掉的东西）
      /* 主人要的是「自动发一句：重启了」—— 就发这三个字。
       *  别自作多情加旁白：这句话的作用是把界面顶出一条新消息、
       *  让主人一眼看到「重启成功、可以接着说了」。 */
      diagLog('after-restart-told', _sid);
      /* 主人 2026-11-02：「或者让系统给你发一句重启了，叫醒你」。
       *  所以这里不去冒充「我自己说话」，而是由系统投一条 user 消息进来 ——
       *  它既能把界面顶出一条新消息（主人看得见「重启了」），
       *  又天然触发一轮：我收到这句话，就接着干。 */
      /* 【2026-11-02 主人要求】这句「重启了」只给我自己看，不许在界面上冒充主人说话。
       *  做法跟压缩提醒一样：打 _sysNote 标记 ——
       *    · 前端 renderTurns 里 `if (turn.sysNote) continue;` 直接不画；
       *    · 但它仍在 wire 里，所以我自己读得到，照样能被这句话叫醒。
       *  别改成 context:true —— 那样我会连自己该干什么都看不到。 */
      /* 【2026-11-05 主人报「重启后没续上」】
       *  原来这里只塞三个字。我醒来看到「重启了」三个字，只知道「重启过了」，
       *  不知道断在哪儿、还剩哪些活 —— 结果就是主人还得再说一句「继续」我才动。
       *  resume.json 里明明记着断点原文、中断原因、没做完的步骤，可这儿压根没读它
       *  （实测那次重启后 resume.json 原封不动躺在 .state 里，没人消费）。
       *
       *  改法：把断点、原因、没做完的步骤一起塞进这条消息 —— 界面照样不画
       *  （_sysNote 照旧），只是我自己读得到。不自动起新一轮、不冒充主人说话，
       *  主人 2026-11-02 定的那两条规矩一条没动，只是让这句话自己把话说完。 */
      let _resumeMsg = '重启了';
      /* 有没有真要接着干的事。判据与文案同批收窄——没有真活就不叫醒（见下方 _hasBreakpoint 用法）。
       * 【2026-12-28 主人改·叫醒语只留新事实】
       *
       * 原来这里拼一整段「断点回读」：中断原因、我正说到（截 600 字）、主人原话
       * （截 300 字）、这段活的目标、已经定过/做完的清单、没打勾的步骤逐条列。
       * 可这些内容历史里全都有——会话正文、目标、决策、清单都在，模型醒来本来
       * 就看得见。复读白占上下文，还把同一段话塞两遍（主人 2026-12-28 实测报
       * 「重启后屏幕上密密麻麻的字」，追到这里：list 那条是把整轮开场白拼成一条
       * 截尾 600 字，十几句连排）。
       *
       * 现在只留**历史里没有的新事实**，其余全部删掉：
       *   · 中断原因（一句，≤120 字）——程序退出/上游断了这类，历史里没有；
       *   · 清单未打勾的**步数**（不列正文，步骤在历史/清单里读得到）；
       *   · 清单全打勾时明说没有剩余步骤（防回头重做，这是新事实）。
       * 「我正说到 / 主人原话 / 目标 / 决策 / 清单正文 / 上一段思考」一律不再拼——
       * 它们都在历史里。悬空工具不在这条拼（那是给自动续跑那条路的，两条路
       * 各管一段：restart_self 主动重启走这里，崩溃/被杀自动续跑走 resumeInterruptedTurn）。 */
      let _hasBreakpoint = false;
      try {
        const _ri = peekInterrupted ? peekInterrupted() : null;
        if (_ri && String(_ri.sessionId || '') === String(_sid || '')) {
          const _open = liveOpenSteps(_ri.sessionId || _sid, _ri.openSteps);
          const _facts = [];
          if (_ri.reason) _facts.push('（中断原因：' + String(_ri.reason).slice(0, 120) + '）');
          if (_open.length) {
            _facts.push('清单还剩 ' + _open.length + ' 步没打勾，照清单从断点接着干，别从头重来。');
          } else {
            const _wp = planProgressOf(_ri.sessionId || _sid);
            if (_wp.allDone) _facts.push('清单已全部打勾做完，没有剩余步骤——别回头重做、别重新验证已经成立的事，做完手上这一下就收工。');
          }
          if (_facts.length) {
            _hasBreakpoint = true;
            _resumeMsg = '重启了。' + _facts.join(' ');
          }
          /* 读完就把它销掉：断点已经抄进这条消息里了（会话里存得住），
           * 留着只会让下一次重启又读到同一个旧断点，把老账重念一遍。
           * 【2026-11-12 修·接手「检查鱼」：这里原来不带参数调用 dropInterrupted ——
           *  无参 = 整个 resume.json 删掉（resume.mjs:211 `if (!sessionId) unlinkSync(FILE)`）。
           *  明明只消费了 _sid 这一个会话的断点，却把**别的会话**排队的续跑意图
           *  一起端了 —— 别的会话重启后就「没续上」。只删自己这份。 */
          try { dropInterrupted(_sid); } catch {}
        }
      } catch (e) { try { console.warn('[restart] 读断点失败（不影响叫醒）：', String(e && e.message)); } catch {} }
      /**
       * 【2026-11-16 晚·根治「做着做着自己停了」】
       *
       * 主人报陪聊鱼 4 总是干着干着就停。查日志：她按清单在改代码，改完就 restart_self；
       * 重启后叫醒语去读 resume.json —— 可她那条**没有断点账**（自己主动重启，不算中断），
       * 于是只投一句「重启了」，`after-restart-kick-result` 每次都是 `{"text":"","rest":0}`：
       * 空转一轮就收工。主人得再手动发一句「继续」，她才又动一下，然后又重启、又停。
       *
       * 修法：没有断点账时退一步看**清单本身**。只要还有没打勾的步骤，就把它们抄进
       * 叫醒语（依然是 _sysNote，界面不画，只有她读得到），并明确叫她接着干。
       * 这样「重启 → 叫醒 → 继续做」自己就能串起来，不必主人一次次手动续。
       * 清单全 done 时一个字都不加 —— 别把已经做完的活又念一遍。
       */
      if (!_hasBreakpoint) {
        try {
          const _open = liveOpenSteps(_sid);
          if (Array.isArray(_open) && _open.length) {
            /* 【2026-12-28 收窄】只报步数，步骤正文在清单/历史里，不在此逐条复读。 */
            _resumeMsg = '重启了。清单还剩 ' + _open.length + ' 步没打勾，照清单从断点接着干，别从头重来。';
            _hasBreakpoint = true;
            try { diagLog('after-restart-plan-pickup', _sid + ' open=' + _open.length); } catch {}
          }
        } catch (e) { /* 读清单失败就维持那句「重启了」，不影响叫醒本身 */ }
      }
      /**
       * 【2026-11-08 加·「她在，但答非所问」】
       *
       * 主人 19:46 截图：检查鱼连问三次「自动重启能给她们续上吗」，
       * 她三次都只回「嗯，我在。」—— 因为她醒来看到的是我们投的
       * 「重启了」，那句话盖在主人问题**后面**，成了最后一条输入。
       * 于是她以为主人只是在确认她在不在。
       *
       * 规矩：**主人有话还没人答**（最后一条普通 user 消息排在最后一条
       * assistant 之后）时，别再投叫醒语、也别再塞一条新 user 消息 ——
       * 直接跑那一轮，让她正面回答主人的问题。
       * 只有主人的话已经答过了（重启只是补一句"我回来了"）才投「重启了」。
       */
      let _ownerWaiting = false;
      try {
        const _ms = Array.isArray(_s.messages) ? _s.messages : [];
        let _lastU = -1;
        let _lastA = -1;
        for (let i = _ms.length - 1; i >= 0; i--) {
          const mm = _ms[i];
          if (!mm || mm.context) continue;
          if (_lastU < 0 && mm.role === 'user' && !mm._sysNote) _lastU = i;
          if (_lastA < 0 && mm.role === 'assistant') _lastA = i;
          if (_lastU >= 0 && _lastA >= 0) break;
        }
        _ownerWaiting = _lastU > _lastA;
      } catch (e) {}
      if (_ownerWaiting) {
        try { console.log('[restart] 主人有话没答，直接跑那一轮，不投「重启了」：' + _sid); } catch (e) {}
        try { startQueuedTurn(_sid, null).catch((e) => console.warn('[restart] 接着答失败：', String(e?.message ?? e))); } catch (e) {}
      } else if (!_hasBreakpoint) {
        /**
         * 【2026-11-09 加·「她们没被叫也说了句『嗯，我在』」】
         *
         * 主人 00:02 报：检查鱼、杂活鱼也各说了一句「嗯，我在。」，
         * 「可是我分明什么都没干啊，她们原本应该在做任务来着」。
         *
         * 查清了：不是她们自己开口，是**重启叫醒**。今晚重启了好几次，
         * 每次对「没有断点」的会话只投三个字「重启了」，再起一轮 ——
         * 她看到一句「重启了」，没有活可干，只能应一声「嗯，我在。」。
         *
         * 没有断点 = 没有要接着做的事。这句话除了换来一句废话，没有任何信息量，
         * 还会在会话里留下一条垃圾。所以**干脆不叫醒**，安静等着。
         * 有断点才叫（那种才真的需要"接着干"），主人有话没答才叫（那种要正面回答）。
         */
        try { console.log('[restart] 没有断点，不叫醒（免得换来一句「我在」）：' + _sid); } catch (e) {}
      } else {
        _s.messages.push({
          role: 'user',
          /* 【2026-11-16 主人钦点·删「闲聊/工作状态」】原来这里会在叫醒语后面
           * 再垫一遍那两块档位规矩。那两块已经从系统里删了（规矩并入「底色」六行，
           * 每轮系统提示天然带着），这里就只投叫醒语本身，别再另外拼一段。 */
          content: _resumeMsg,
          _sysNote: true,
        });
        saveSession(_s);
        try { diagLog('after-restart-kick', _sid); startQueuedTurn(_sid, null).then((r) => diagLog('after-restart-kick-result', _sid + ' ' + JSON.stringify(r ?? {}).slice(0,200))).catch((e) => { diagLog('after-restart-kick-FAIL', _sid + ' ' + String(e?.message ?? e)); console.warn('[restart] 叫醒失败：', String(e?.message ?? e)); }); } catch (e) { diagLog('after-restart-kick-sync-FAIL', _sid + ' ' + String(e?.message ?? e)); }
      }
    } catch (e) {
      console.warn('[restart] 自动说一句失败（不影响使用）：', String(e?.message ?? e));
    }
  }, 1500).unref?.();

  // 把「叫醒某个会话」交给工具那边用。
  // 为什么用注入：wakePeer 要动 runningTurns、要起 runAgent，这些都在本文件里；
  // 而 tools.mjs 反过来 import server.mjs 就成环了。所以在这里塞进去。
  setPeerWake(wakePeer);
  // 【2026-11-12 主人钦定·信箱即时递送】deliverMailNow 要动 runningTurns/steer/liveLogs
  // （全在本文件里），照 setPeerWake 的老办法注入，避免 tools.mjs 反向 import 成环。
  setPeerDeliver(deliverMailNow);
  // 让 list_peers / 重启前自检能看见「此刻谁在跑」（2026-11-04）
  setRunningProbe(() => [...runningTurns.keys()]);
  /* 【2026-11-16 主人钦点·AI 自己知道/改自己的会话名】
   *
   * 主人原话：「每个会话的ai都不知道自己的会话名是什么……只能由主人手动填写，
   * 或会话里的ai发现自己的会话名是【新会话】时……手动填写【xx鱼】【xx猫】【xx人】的会话名」。
   *
   * 落盘（renameSession，自带重名去重）+ 通知那一屏（session_title 事件）都在本文件，
   * 照 setPeerWake 的老办法注入给工具层。 */
  /* 【2026-12-23 加·按会话的「最近一张图」】setImageMemoryHooks 由 tools-image.mjs
   * 调 getLastImage / setLastImage —— 工具层不能反向 import server（会成环），
   * 所以照 setPeerWake 的老办法注入。读/写都落在 session._lastImage，跟会话文件一起存盘。 */
  setImageMemoryHooks({
    get: (sid) => {
      try {
        const s = getSession(String(sid || ''));
        if (!s) return '';
        let v = typeof s._lastImage === 'string' ? s._lastImage : '';
        if (v && __liveExists(v)) return v;
        /* 【1.1.99 兜底·跟手机 lastImagePath() 同口径】字段缺失或指向的图已被清理时，
         * 从会话消息存档倒序反查：用户消息的 _images、助手消息的 _out 里最后一张图片。
         * 存档一直在，第一次 reference="last" 就能抓到，不必等主人重发。 */
        const msgs = Array.isArray(s.messages) ? s.messages : [];
        for (let i = msgs.length - 1; i >= 0; i--) {
          const m = msgs[i] || {};
          const cands = [...(Array.isArray(m._images) ? m._images : []), ...(Array.isArray(m._out) ? m._out.filter((o) => o && o.kind === 'image').map((o) => o.path) : [])].filter(Boolean);
          for (let j = cands.length - 1; j >= 0; j--) {
            if (__liveExists(cands[j])) {
              s._lastImage = cands[j];
              try { saveSession(s); } catch {}
              return cands[j];
            }
          }
        }
        return '';
      } catch { return ''; }
    },
    set: (sid, p) => {
      try {
        const s = getSession(String(sid || ''));
        if (!s) return;
        const v = String(p || '').trim();
        if (v) s._lastImage = v; else delete s._lastImage;
        try { saveSession(s); } catch {}
      } catch {}
    },
  });
  setSessionRenamer((sid, title) => {
    try {
      const id = String(sid || '');
      if (!isSessionId(id)) return { ok: false, error: 'bad sessionId' };
        /* 【2026-11-18】这是**她自己**起的名字，标成 'ai' ——
         * 主人手动改过的（'user'）永远不覆盖；她自己起的下次还能再改。 */
        const saved = renameSession(id, title, 'ai');
        if (!saved) return { ok: false, error: 'rename failed' };
        const hot = sessions.get(id);
        if (hot) { hot.title = saved.title; hot.titleBy = 'ai'; }
      try {
        const lv = liveLogs.get(id);
        if (lv) appendLiveCache(lv, { type: 'session_title', title: saved.title, at: Date.now() });
      } catch {}
      try { diagLog('session-rename', id + ' → ' + saved.title); } catch {}
      return { ok: true, title: saved.title };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });

  /**
   * 「重启整个程序」这件事，交给主进程做。
   *
   * server.mjs 是被 electron/main.cjs 用 await import() 加载进【主进程】里跑的，
   * 不是独立子进程（8788 端口是 小鱼Agent.exe 自己在听）。
   * 所以这里的 process.exit 退的是 Electron 主进程本身 —— 程序当场消失，没有重起。
   * 主进程那边用 app.relaunch() + app.exit(0)，那才是真重启。
   */
  if (typeof globalThis.__xiaoyuRelaunch !== 'function') {
    globalThis.__xiaoyuRelaunch = () => { setTimeout(() => process.exit(75), 200); };
  }

  // 工具文档自检：工具清单是从 schema 自动生成塞进系统提示的（persona.mjs 的 toolBlock），
  // 谁加了新工具却忘了写中文 description，模型就会拿着一行英文去判断该不该用 —— 等于白给。
  // 这里只在启动时提醒，不抛错、不影响服务起来。
  try {
    const problems = checkToolDocs();
    /* 【2026-11-05 加·补一类它查不到的】
     *
     * 工具**写好了、注册进 tools 数组了，却没登记到 features 的功能白名单** ——
     * `isToolEnabled()` 对查不到归属的工具直接 `return false`（不是 true），
     * 于是它会静默变成"关着"的状态：模型拿到的是「现在是关着的，用不了」，
     * 而代码里明明有这个工具。
     *
     * 今天就栽过一次：memory_search 加完、测了、同步了，唯独漏了登记这一道，
     * 等于给她的眼睛又戴回眼罩，而且**任何检查都不报错**。
     */
    const registered = new Set([...TOOL_FEATURE.keys(), ...TOOL_OWNERS.keys()]);
    /* 【2026-11-22 修】元工具（META_TOOLS，现在只有 expand_tools）不算漏登记。
     * 它本来就不属于任何功能，是由 isToolEnabled 里显式放行的那扇门 ——
     * 不加这一句的话，每次启动都刷一条假警，久了就没人看这条告警了，
     * 真的漏登记时反而漏过去。 */
    for (const n of metaToolNames()) registered.add(n);
    for (const t of allTools) {
      if (!registered.has(t.name)) {
        problems.push(t.name + ': 没登记到 features 的功能表（会被静默关闭，永远用不了）');
      }
    }
    if (problems.length) {
      console.warn('[tools] 下面这些工具有问题，模型要么看不懂、要么根本用不上：');
      for (const p of problems) console.warn('  · ' + p);
    }
    /* 【2026-11-05 加】技能本的格式自检：缺 description 的话，
     * 模型只看得到一个名字、不知道什么时候该翻它 —— 等于白放。 */
    try {
      const skProblems = checkSkills();
      if (skProblems.length) {
        console.warn('[skills] 这些技能格式不对，她会翻不到或不知道该不该翻：');
        for (const p of skProblems) console.warn('  · ' + p);
      }
    } catch {}
  } catch (e) {
    console.warn('[tools] 文档自检没跑成（不影响使用）：', String(e?.message ?? e));
  }

  /**
   * 【主动找我 · selfwake】—— 2026-11-06，对着 DeepSeek Harness 补齐的
   *
   * .dsh 有 selfwake：主人很久不来，角色会自己开口说一句。小鱼一点没有 ——
   * 人设里写着「被冷落会寂寞」，可她本人一个字都没法先开口，只能等主人说话。
   *
   * 这里只负责「把 server 那两样东西交给它」：怎么列会话、怎么读会话、到点了怎么起一轮。
   * 判断节奏（间隔、静默、次数上限）全在 selfwake.mjs 里，那边能单独测。
   *
   * 默认关着 —— 要主人在【功能】面板里把「主动找我」点亮才生效。
   * 出错一律吞：主动唤醒来捣乱，比它不工作糟得多。
   */
  try {
    startSelfwake({
      listSessions: () => listSessions(),
      getSession: (id) => getSession(id),
      // 功能页里那条「主动找我」关着就直接整轮不跑 —— 不是等到要说话时才挡
      isEnabled: (sid) => featureOnFor(sid, 'selfwake'),
      onDue: async (sid, session, verdict) => {
        try {
          // 关着就别叫（跟 startQueuedTurn 里那道闸同一个口径，这里先挡一道不让它白起）
          // 功能页里那条「主动找我」关着，就彻底别动（跟顶栏按钮一个口径）
          if (!featureOnFor(sid, 'selfwake')) return;
          if (!fishOn(sid)) return;

          /**
           * 投一条「引子」。
           *
           * 为什么是 role:'user' + context：走的是跟「重启了」完全一样的路
           * （server.mjs 那条注释写着：不去冒充我自己说话，而是由系统投一条 user 进来），
           * 这样 agent 那边当成「背景」而不是「主人刚发来的话」。
           *
           * _sysNote: true → 前端在 renderTurns 里 continue 掉，界面上不画这条。
           * 主人只看到她回出来的那句话，不会看到自己没说过的话。
           */
          const sess = session || getSession(sid);
          if (!sess) return;
          const msgs = Array.isArray(sess.messages) ? sess.messages : [];
          if (!msgs.length) return; // 空会话不自己开口（没上下文，说了也怪）

          msgs.push({
            role: 'user',
            context: true,
            _sysNote: true,
            _at: Date.now(),
            content: '（她一个人待了会儿。没人跟她说话，她想主动开口讲一句 —— 就一句，别长篇，别问「在吗」，说点她自己在想的事或者关心主人的话。'
              + (() => {
                /* 【2026-11-05 加·借鉴 dsh 的 lastLine】
                 * 原来每次醒来都是同一句干巴巴的引子，她不知道上一回自己说到哪儿了，
                 * 于是要么重复同一个话题，要么前后不接。带上这句之后至少能接着自己往下说。 */
                try {
                  const _prev = String((selfwakeState(sid) || {}).lastLine || '').trim();
                  return _prev ? ('上一回你主动说的是：「' + _prev + '」—— 别重复它，接着往下说点别的。）') : '）';
                } catch { return '）'; }
              })(),
          });
          sess.updatedAt = Date.now();
          try { saveSession(sess); } catch {}

          const r = await startQueuedTurn(sid, null);
          if (!r || !r.ok) {
            console.log('[selfwake] 这一轮没起成：', sid, r && (r.skipped || r.error));
          } else {
            /* 【2026-11-05 加】把这一轮她说出口的话记成 lastLine，供下次醒来当背景。
             * 只记真正说出口的 assistant 文本，工具调用之类不算。 */
            try {
              const _now = getSession(sid);
              const _ms = Array.isArray(_now && _now.messages) ? _now.messages : [];
              for (let _i = _ms.length - 1; _i >= 0; _i--) {
                const _m = _ms[_i];
                if (!_m || _m.role !== 'assistant') continue;
                const _t = String(_m.content == null ? '' : _m.content).trim();
                if (!_t) continue;
                noteSpoke(sid, _t);
                break;
              }
            } catch {}
          }
        } catch (e) {
          try { console.warn('[selfwake] 起一轮失败（不影响别的）：', e && e.message); } catch {}
        }
      },
    });
  } catch (e) {
    try { console.warn('[selfwake] 挂不上（不影响主流程）：', e && e.message); } catch {}
  }

  /**
   * 【定时任务 · cron】—— 2026-11-06 主人要求：
   * 「给他说一个任务，然后再说这个任务什么时候开始，然后他就会在那个时候自动去做」
   *
   * 判断「到点没」全在 cron.mjs 里（能单独测），这里只把「怎么起一轮」交过去。
   * 出错一律吞：定时任务坏了不许连累主流程。
   *
   * 【2026-11-10 修·整块被粘进 selfwake 回调里，导致定时任务一条都不响】
   *
   * 病根：这段原本该在 `startSelfwake({...})` 的**外面**，跟它并列。
   * 但 2eeceff 那次提交（注释还写着「修·定时任务从来没成功跑过」，就是在修 eol 那次）
   * 把它整块粘进了 `onDue: async (sid, session, verdict) => { try {` 的函数体里，
   * 位置正好在「关着就别叫」那两行注释之后、真正的 `if (!featureOnFor(...))` 之前。
   *
   * 后果：`startCron` 是模块级启动代码，**躲在回调里 → 模块加载时从不执行**
   *   → cron.mjs 的 started 永远 false → tick 永不起 → 一条定时任务都不会响。
   * 实测取证：`POST /api/cron {when:'+1m'}` 过期 386 秒后
   *   `lastRunAt=0, runCount=0, lastNote=""`，而手动 `POST /api/cron/run` 是好的
   *   （说明 runCronTask 没坏，坏的是调度器根本没启动）。
   * 界面还会显示那行任务孤零零挂着「11/10 20:45 · 一次」，没有任何"已执行/失败"标记 ——
   * 主人只会以为「她没听见我的闹钟」。
   *
   * 以后改这段请盯住：`startCron(` 必须在 `startSelfwake(` 的 try 外面。
   * scripts/check-cron-fires.mjs 有静态哨兵按括号深度算，粘错了会红。
   */
  try {
    startCron({ onDue: (task) => runCronTask(task) });
  } catch (e) {
    try { console.warn('[cron] 挂不上（不影响主流程）：', e && e.message); } catch {}
  }

  /* 【2026-11-11 团队模式】把三条通道交给 team.mjs —— 起轮、liveLogs 全在
   * startServer 的闭包里，team.mjs 反着 import 会成环，照 setPeerWake 的老办法注入。
   *   · pushWorkerEvent：worker 事件落该会话的 liveLogs（设计文档 §1.5「后台化必须
   *     补的一条」—— 主轮收尾后 worker 还在跑，事件不能再只走那一轮的 send）。
   *     缓存不存在/已收尾就开一份新的，前端轮询 /api/chat/live 照常补画；
   *   · isTurnRunning：回报该不该排 followup（在跑 → 主轮收尾的 drainTurns 接走）；
   *   · startTurnWithIntro：主轮不在、followup 没人取 → 照 selfwake 的路投一条
   *     context+sysNote 引子再起排队轮，绝不冒充主人说话。 */
  try {
    setTeamChannels({
      pushWorkerEvent: (sid, ev) => {
        try {
          let live = liveLogs.get(sid);
          if (!live || live.done) {
            live = { sessionId: sid, events: [], items: [], startedAt: Date.now(), done: false, endedAt: 0, queuedTurn: true, turnId: newTurnId() };
            liveLogs.set(sid, live);
          }
          /**
           * 【2026-11-15 修·子Agent 卡展开是空的（主人报）】
           *
           * 原来这行写的是 `appendLiveItem(live.events, ev)` ——
           * 把**事件数组**当成 items 清单传进去了。appendLiveItem 的第二个参数
           * 是「画面真身」清单（items），它不负责收事件。结果：
           *   · worker 的 step 事件被塞进 events 数组里当 item 用，形状对不上，等于空转；
           *   · `live.items` 里**从头到尾没有一张 worker 卡**；
           *   · 前端照 items 画 → 卡上 steps 永远是 []，展开就是空白。
           * 而且新建 live 时也没给 `items: []`，下面 appendLiveItem 直接 early return，
           * 连碰都碰不到 —— 两个错叠在一起，静默无报错。
           *
           * 现在跟正常路径（3040 行那几处）完全一致：事件进 events，画面进 items。
           */
          if (!Array.isArray(live.events)) live.events = [];
          if (!Array.isArray(live.items)) live.items = [];
          live.events.push(ev);
          appendLiveItem(live.items, ev);
          /* 落盘：worker 的进度也要在重启后能接回来（跟主轮走同一条日志） */
          try { journalLiveEvent(sid, live, ev); } catch {}
        } catch { /* 事件丢一条不致命，别连累 worker 本体 */ }
      },
      isTurnRunning: (sid) => runningTurns.has(sid),
      startTurnWithIntro: async (sid, text) => {
        try {
          const sess = getSession(sid);
          if (!sess) return { ok: false, error: 'no-session' };
          const msgs = Array.isArray(sess.messages) ? sess.messages : [];
          if (!msgs.length) return { ok: false, error: 'empty-session' };
          msgs.push({
            role: 'user',
            context: true,
            _sysNote: true,
            _at: Date.now(),
            content: String(text || ''),
          });
          sess.updatedAt = Date.now();
          try { saveSession(sess); } catch {}
          const r = await startQueuedTurn(sid, null);
          return r || { ok: false };
        } catch (e) {
          return { ok: false, error: String(e && e.message ? e.message : e) };
        }
      },
    });
  } catch (e) {
    try { console.warn('[team] 通道挂不上（不影响主流程）：', e && e.message); } catch {}
  }

  /* 【1.1.111 报错转修投递·主人规矩】impede.mjs 收的工单在这里落地：
   *   · 有明确会话（takeRoutedTickets）→ steer(_sysNote) 给触发会话；她没在跑就
   *     用 startTurnWithIntro 那条路（context+_sysNote 引子）叫醒，绝不冒充主人；
   *   · 没归属（pending）→ 随机挑一个正在跑的会话 steer；没有在跑的就新建会话
   *     （newSessionFor 同口径，不跑开场白）后投一条引子再起轮（同 startTurnWithIntro）。
   *   · 投递全程 try/catch：投不出去的工单重新报回去（impede 会合并计数），不丢。
   * 通道注入在 setTeamChannels 之后、MCP 启动段之前定义；启动段 flush 一次 pending。 */
  const deliverFixTickets = async (list, sessionId) => {
    try {
      const arr = (Array.isArray(list) ? list : []).filter(Boolean);
      if (!arr.length) return { ok: false };
      const { formatFixTickets, reportFixTicket } = await import('./impede.mjs');
      const text = formatFixTickets(arr);
      const sid = String(sessionId || '').trim();
      if (sid && sessions.has(sid)) {
        if (runningTurns.has(sid)) {
          steer(sid, text, { _sysNote: true });
          return { ok: true, sid };
        }
        const sess = sessions.get(sid);
        const msgs = Array.isArray(sess.messages) ? sess.messages : [];
        if (msgs.length) {
          msgs.push({ role: 'user', context: true, _sysNote: true, _at: Date.now(), content: text });
          sess.updatedAt = Date.now();
          try { saveSession(sess); } catch {}
          await startQueuedTurn(sid, null);
          return { ok: true, sid };
        }
      }
      const running = [...runningTurns.keys()].filter((x) => sessions.has(x));
      if (running.length) {
        const pick = running[Math.floor(Math.random() * running.length)];
        steer(pick, text, { _sysNote: true });
        return { ok: true, sid: pick };
      }
      const made = await newSessionFor({ title: '报错工单', agentId: 'xiaoyu' });
      const nid = made && made.id;
      if (nid) {
        const sess = sessions.get(nid);
        if (sess) {
          const msgs = Array.isArray(sess.messages) ? sess.messages : [];
          msgs.push({ role: 'user', context: true, _sysNote: true, _at: Date.now(), content: text });
          sess.updatedAt = Date.now();
          try { saveSession(sess); } catch {}
          await startQueuedTurn(nid, null);
          return { ok: true, sid: nid };
        }
      }
      for (const t of arr) { try { reportFixTicket(t); } catch {} }
      return { ok: false };
    } catch (e) {
      try { console.warn('[impede] 投递工单失败：', e && e.message); } catch {}
      return { ok: false };
    }
  };
  /* 取走全部 pending + 全 routed：有明确归属的优先按归属投，剩下的走随机/新建 */
  const flushFixTickets = async () => {
    try {
      const { takePendingTickets, takeRoutedTickets } = await import('./impede.mjs');
      const pending = takePendingTickets();
      const routed = [];
      for (const sid of [...sessions.keys()]) {
        const list = takeRoutedTickets(sid);
        if (list && list.length) routed.push({ sid, list });
      }
      for (const r of routed) await deliverFixTickets(r.list, r.sid);
      if (pending.length) await deliverFixTickets(pending, '');
    } catch (e) {
      try { console.warn('[impede] flush 失败：', e && e.message); } catch {}
    }
  };

  /* 【2026-11-16 主人钦点·后台作业整套删掉】
   *
   * 原话：「把后台作业的有关代码全删了，要求代码层面做到要么前台要么子Agent」。
   *
   * 这里原来是 setJobChannels 注入（作业起跑画卡、跑完叫醒）。
   * jobs.mjs 已删，这条通道随之作废 —— 长活一律 spawn_worker，子Agent 自己会汇报。
   */

  /* 【2026-11-13 子 Agent 续上（主人钦点）】启动时扫花名册：还挂着 running 的
   * worker 进程已经没了 —— 新鲜的（24h 内、没超过自动续跑上限）在 12s 后自动
   * 重新派发接着干（错峰，先让主会话自己的续跑轮跑）；过期/超限的照旧标
   * interrupted。原 markInterruptedWorkers 保留给别处用（这里不再调它）。 */
  try {

    /* 【2026-11-16 主人钦点】启动时把盘上已有的断点全标成 planned。
     *
     * 原话：「把这段话【上一轮是被中断的（没跑完）。要接着做就跟我说一声。】
     *        不要因为主动重启出现」。
     *
     * 进程一起来就把「这次启动之前留下的断点」打上 planned：那些本来就会被自动续跑接手，
     * 主人不需要一句「要接着做就跟我说一声」。运行中真被掐断的断点不带这个标记，照旧提示。
     * 必须在 boot-resume 之前跑，否则前端可能先 select 到还没标记的那份。 */
    try {
      const _planned = markAllPlanned();
      if (_planned) diagLog('resume-planned', _planned + ' 条启动前断点标记为计划内重启');
    } catch {}
    /* 顺手清掉历史上攒下的续跑引子（见 sweepResumeHintResidue 的注释） */
    try {
      const _sw = sweepResumeHintResidue();
      if (_sw.removed) diagLog('resume-hint-sweep', _sw.touched + ' 个会话 / 清掉 ' + _sw.removed + ' 条残留引子');
    } catch {}
    const _r = resumeInterruptedWorkers({ delayMs: 12000 });
    if (_r && _r.ok && (_r.resumed || _r.interrupted)) {
      console.log('[team] 启动清理：' + _r.interrupted + ' 个过期 worker 标记中断，'
        + _r.resumed + ' 个 worker 将自动续跑' + (_r.ids.length ? '（' + _r.ids.join(', ') + '）' : ''));
      try { diagLog('worker-resume', 'resumed=' + _r.resumed + ' interrupted=' + _r.interrupted + (_r.ids.length ? ' ' + _r.ids.join(',') : '')); } catch {}
    }
  } catch (e) {
    try { console.warn('[team] worker 续跑安排失败（不影响启动）：', e && e.message); } catch {}
  }

  // 运行期给子Agent收尸（2026-11-16 主人钦点「自动清死掉的子Agent」）。
  // 每 30s 扫一遍所有会话的名册：6 分钟没有任何一步心跳 = 卡死，
  // abort 掉那一轮 + 标 stalled + 给主智能体递句话，不用人管。
  try { startWorkerReaper({ everyMs: 30000 }); } catch (e) {
    try { console.warn('[team] 收尸器起不来（不影响启动）：', e && e.message); } catch {}
  }

  // 运行中定时查版本。
  // 以前只有 Electron 启动时查一次 —— 主人开着小鱼Agent 一整天不关，
  // 那一天里发了新版也不知道。这里每 3 小时查一次（凌晨 1–7 点不查），
  // 查到了只记状态，要不要重启由界面上那个按钮决定，绝不自动掐掉正在跑的对话。
  try {
    startUpdateWatcher();
  } catch (e) {
    console.warn('[update] 定时查没起来（不影响使用）：', String(e?.message ?? e));
  }

  // 语音引擎静默自检。
  // 开机时不抢戏：等 20 秒（先把窗口、会话、背景都弄利索）再悄悄看一眼，
  // 缺东西就在后台下载安装，界面上不弹窗、不挡任何操作。
  // 用户真去点试听的时候，多半已经装好了。
  // 为什么是后台装而不是安装包里带：带齐要 +108MB，而大部分人根本不用语音。
      /* 【2026-11-13 排查重启慢】注册时刻也记一笔——「注册晚」和「触发晚」是两种病：
       * 注册晚=这一行之前的同步活卡住；触发晚（注册准、响得晚）=事件循环中途被卡。 */
      diagLog('boot-resume-sched', `+${Date.now() - _bootT0}ms 注册，8s 后触发`);
      setTimeout(() => {
          try {
      ensureVoiceRuntimeInBackground('开机自检');
    } catch (e) {
      console.warn('[voice-runtime] 自检没跑成（不影响使用）：', String(e?.message ?? e));
    }
  }, 20000).unref?.();

  // 启动自检：异步跑，不挡服务起来。桌面版由 electron 先跑过一次，这里复用结果。
  if (selfCheck) {
    // 自检后台跑，不挡服务起来。环境检查由 AI 自己做（要调模型，可能慢几秒）。
    Promise.resolve()
      .then(() => (decideMode() === 'skip' ? null : runSelfCheck()))
      .then((r) => {
        if (!r || quiet) return;
        const s = r.summary;
        console.log(`[selfcheck] AI 自检 ${Math.round((r.tookMs ?? 0) / 100) / 10}s: ${s.okCount} ok / ${s.warnCount} warn / ${s.failCount} fail` + (s.fixedCount ? ` (${s.fixedCount} 项已自动修好)` : ''));
        if (r.skipped) console.log(`[selfcheck] 跳过：${r.skipped}`);
        if (r.summaryText) console.log(`[selfcheck] 结论：${r.summaryText}`);
        for (const i of r.items) {
          if (i.level === 'ok') continue;
          console.log(`[selfcheck] ${i.level === 'fail' ? '✗' : '!'} ${i.name}: ${i.detail}${i.fixed ? ' [已自动修复]' : ''}`);
        }
        if (r.needsRestart) {
          console.log('[update] 代码已自动更新，重启这个进程后生效。');
        }
      })
      .catch(() => {});
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    /**
     * 监听地址：默认只监听 127.0.0.1（本机）。
     * 开了手机配对（.state/mobile.json 里 enabled=true）之后才监听 0.0.0.0，
     * 局域网里的手机连得上；此时所有请求都要过 checkAccess 的 token 校验。
     */
    const lanOn = process.env.XY_TEST_INSTANCE !== '1' && publicMobileState().enabled;
    const bindHost = lanOn ? '0.0.0.0' : '127.0.0.1';
    server.listen(port, bindHost, async () => {
      /**
       * 【2026-12-25 晚·「打开小鱼Agent却是别人的网站」的服务端侧防线】
       *
       * 现场（第二次）：别的会话起的武侠行站点 `jinyong-mud/server/combined.js` 的
       * SITE_PORT 默认也是 8788，它绑 127.0.0.1:8788；本机开了手机配对时小鱼绑的是
       * 0.0.0.0:8788 —— Windows 允许 0.0.0.0 与 127.0.0.1 同时绑，listen 不报错，
       * 但浏览器访问 127.0.0.1:8788 命中更具体的 127.0.0.1 那条 → 整个窗口变成别人的网页。
       *
       * 安装版 Electron 的 main.cjs 是旧壳（electron/ 不进 sync-live），上午加的
       * 「绑前探测 + 标题自证」在没重装安装版之前用不上。这里在服务端自己补一道：
       * 绑上 0.0.0.0 之后 GET 一下 127.0.0.1:port，标题不是我们自己的就关掉、抛
       * EADDRINUSE —— 旧壳的端口循环会 catch 到并顺延到下一个端口。
       */
      if (lanOn) {
        const _bp = (server.address() && server.address().port) || 0;
        let _ours = false;
        try {
          const _r = await fetch('http://127.0.0.1:' + _bp + '/', { signal: AbortSignal.timeout(2500) });
          const _t = await _r.text();
          _ours = _r.status === 200 && _t.includes('<title>小鱼Agent</title>');
        } catch { /* 拿不到就当作不是自己 */ }
        if (!_ours) {
          console.warn(`[port] ${_bp} 绑上了 0.0.0.0，但 127.0.0.1 回来的不是小鱼Agent（被别的程序占了回环），关掉换下一个端口`);
          try { await close(); } catch {}
          const e = new Error(`port ${_bp} shadowed on 127.0.0.1`);
          e.code = 'EADDRINUSE';
          reject(e);
          return;
        }
      }
      /* 【2026-11-14】启动第一件事：清掉上一个进程留下的命令子进程（孤儿）。
       * 重启时 Electron 退得快，killTree 来不及，回归命令会在后台一直跑。 */
      try {
        const _k = killOrphanChildren();
        if (_k) console.log('[boot] 清掉上一进程遗留的命令子进程 ' + _k + ' 个');
      } catch { /* 清理失败不影响启动 */ }
      /* 【2026-11-15 加】把上次没跑完那一轮的柜子接回来（实时日志重放）。
       * 主人报「每次重启，最近的正在运行的柜子都会消失」—— 以前 liveLogs 纯内存，
       * 进程一退在跑的那一轮就没了。现在开机从 .state/live/*.jsonl 重放回内存。 */
        try {
          const _r = restoreLiveLogsFromDisk();
          if (_r) console.log('[boot] 接回 ' + _r + ' 个未跑完的实时柜子');
        } catch { /* 接不回来不影响启动 */ }
        /**
         * 【2026-11-18 加·设备环境信息预热】
         *
         * 主人要她「知道当前时间、设备电量、所在地区与天气、屏幕亮度、音量与静音、
         * 后台开着哪些窗口」。这几样分两类：
         *   · 电量 / 时间 —— 同步就能读（电量问 WMI，带 60 秒缓存）；
         *   · 位置天气 / 亮度音量窗口 —— 要发网络请求或起子进程（实测 1.6~3 秒）。
         *
         * contextMessage 是**同步**拼的，所以后一类绝不能在那里等 ——
         * 这里开机先预热一次，之后定时刷新；contextMessage 只读上一次的结果。
         * 拿不到就空着，一个字都不报错。
         */
        try { if (typeof warmEnv === 'function') warmEnv().catch(() => {}); } catch {}
        try { if (typeof refreshDevice === 'function') refreshDevice().catch(() => {}); } catch {}
        /* 【2026-12-25 加】电量也改成异步预热：同步起 PowerShell 会卡事件循环，
         * 而且冷启动常常超过老代码那 3 秒 timeout（实测 4~5 秒），一超时就读不到。 */
        try { if (typeof refreshBattery === 'function') refreshBattery().catch(() => {}); } catch {}
        /**
         * 【2026-12-06 接线·开机把「当前选中的那条」本地模型拉起来】
         *
         * 主人 11-25：「启动小鱼Agent时…如果没开就自动开」。
         * 只拉**当前选中 + 配了配方 + 本机地址**的那一条，其余静默跳过；
         * 失败只打一行日志，绝不让主程序起不来（`warmActiveLocal` 内部全包了 try）。
         * 不 await：主人要的是「窗口已经能点了，服务在后台热起来」，
         * 而不是开机多等十几秒白屏。
         */
        try {
          const _warm = launchEntryFor({ id: (listModels() || {}).activeId });
          if (_warm) warmActiveLocal(_warm).catch(() => {});
        } catch { /* 配方读不出来不影响启动 */ }
        try {
          const _warmEnvTimer = setInterval(() => { try { warmEnv().catch(() => {}); } catch {} }, 10 * 60 * 1000);
          const _warmDevTimer = setInterval(() => { try { refreshDevice().catch(() => {}); } catch {} }, 60 * 1000);
          const _warmBatTimer = setInterval(() => { try { refreshBattery().catch(() => {}); } catch {} }, 30 * 1000);
          if (_warmEnvTimer.unref) _warmEnvTimer.unref();
          if (_warmDevTimer.unref) _warmDevTimer.unref();
          if (_warmBatTimer.unref) _warmBatTimer.unref();
        } catch {}
      const actual = server.address().port;
      listeningPort = actual;
      /* 【2026-11-12 修·restart_self 永远报「不知道自己监听哪个端口」】
       * 病根：tools.mjs 里 restart_self 靠 process.env.PORT || XIAOYU_PORT 认自己的端口，
       * 可这两个变量全仓库从来没有一处赋值 —— 服务端明明知道真端口（listeningPort），
       * 却没告诉工具那边。于是每次重启都被「拿不到端口」拦下，只能让主人从托盘手动重开。
       * 两边同一个进程，环境变量共享，listen 成功之后补写一行就通。
       * 端口可能因占用从默认值漂走（actual 才是真的），所以写 actual。 */
      try { process.env.XIAOYU_PORT = String(actual); process.env.PORT = String(actual); } catch {}
      
      const url = `http://127.0.0.1:${actual}`;
      /* 【2026-11-15 修·自检隔离实例永远起不来】
       * running: 这行是 scripts/_test-instance.mjs 判「服务起来了」的唯一凭据，
       * 2026-11-14 那轮把打印弄丢了，正则永远匹配不到 → startIsolated 必抛错 → 全量回归一启动就红。
       */
      console.log('running: ' + url);

      /* 【2026-11-26 加·MCP 外部工具接入】不 await：外部 server 要 spawn + 握手，
       * 而上一行 running: 是隔离实例判「服务起来了」的唯一凭据，await 会让全量回归变慢/误判超时。
       * 放在服务端而不是 electron/main.cjs：node src/server.mjs 与回归实例都不经过 Electron。 */
      /* 【1.1.92】Blender MCP 开机自动补登记（只补缺、不覆盖已有项）——必须在
       * loadAndRegisterMcpTools 之前做，否则这轮的工具表里没有 blender。 */
      try { ensureBlenderRegistered(); } catch { /* 补登记失败不影响启动 */ }
      /* 【#785】Sculta MCP 同口径开机补登记（只补缺）——必须在 loadAndRegisterMcpTools 之前。 */
      try { ensureScultaRegistered(); } catch { /* 补登记失败不影响启动 */ }
      try {
        /* 【1.1.111】并行＋逐台即时登记：onServer 每台 connect 后立刻回——
         * 接上的那台当场登记（不等慢的那台）、打日志；没接上的那台状态留
         * SERVER_STATUS（提示词台面段读），且 impede 工单已生成、connect 时就
         * 报了（mcp.mjs 里），这里只 flush 投递给会话 AI 让她直接修。
         * 老 .catch 全吞的口径改：失败不再只打 logLine，必须让会话 AI 看见。 */
        import('./mcp.mjs')
          .then(async (m) => {
            try {
              const { setMcpStatusLister } = await import('./persona.mjs');
              if (typeof setMcpStatusLister === 'function' && typeof m.mcpServerStatus === 'function') {
                setMcpStatusLister(() => m.mcpServerStatus());
              }
            } catch {}
            /* 工单投递通道已在启动闭包里就绪（deliverFixTickets/pending 在 listen 前就挂了）：
             * flush 一次历史遗留 pending + 刚生成的 mcp 工单 */
            try { flushFixTickets(); } catch {}
            await m.loadAndRegisterMcpTools({
              onServer: (row, defs) => {
                try {
                  if (row && row.ok) {
                    console.log('[mcp] 已接入外部工具 server=' + row.id + ' ' + (row.toolCount || (defs ? defs.length : 0)) + ' 个');
                  } else if (row && !row.ok) {
                    console.warn('[mcp] server=' + row.id + ' 没接上：' + String(row.error || '未知原因') + '（已生成报错工单投递会话 AI）');
                  }
                } catch {}
              },
            });
            /* 全部跑完后把连接失败那批工单再 flush（connect 时已报，onServer 后统一投） */
            try { flushFixTickets(); } catch {}
          })
          .catch((e) => {
            try { console.warn('[mcp] 接入失败：' + String((e && e.message) || e)); } catch {}
            try {
              import('./impede.mjs').then((im) => {
                if (im && typeof im.reportFixTicket === 'function') {
                  im.reportFixTicket({
                    source: 'mcp-boot',
                    file: join(config.dataDir, '.state', 'mcp.json'),
                    reason: 'MCP 启动接入失败：' + String((e && e.message) || e),
                  });
                  flushFixTickets();
                }
              }).catch(() => {});
            } catch {}
          });
      } catch { /* 同上 */ }
      /**
       * 【2026-11-11 加·「干活中途退出重启后，我很早以前发过的消息跑到聊天最底下」】
       *
       * 病根在信箱的落盘：插话（steer）是排给「当时那一轮」的，靠 atChars 和那一轮绑定。
       * 进程一重启，那一轮就没了 —— 可那条插话还躺在 .state/inbox/<sid>.json 里，
       * 等下**下一轮的第一圈**才被 drainSteps 取走，当成一条**全新的 user 消息**
       * push 到历史末尾。主人看到的就是「陈年那句话冒到了聊天最下面」，她还会再答一遍。
       *
       * 开服先清一遍过期的（默认 30 分钟）：久了的那句早已失去语境，丢掉并记日志；
       * 刚打完字就重启的（几秒、几分钟）留着照送 —— 那条路本来就是对的。
       * 顺手也把这堆陈年文件从盘上清掉，免得越攒越多。
       */
      try {
        const _pi = purgeStaleInbox(30 * 60 * 1000);
        if (_pi && (_pi.dropped > 0 || _pi.kept > 0)) {
          diagLog('inbox-stale-purge',
            '扫了 ' + _pi.scanned + ' 个文件，丢掉过期 ' + _pi.dropped + ' 条，留着 ' + _pi.kept + ' 条');
        }
      } catch (e) {
        try { diagLog('inbox-stale-purge-fail', String(e?.message ?? e)); } catch {}
      }
      /**
       * 【2026-11-17 主人报·「运行过程中重启，会把我插话的消息再发一遍给她」】
       *
       * 上面那道只按时间清（30 分钟），治不了「刚插完就重启」。
       * 这里再补一道更本质的：**跟历史比对** —— 已经落进历史（带 _steer、
       * 内容一样、时间对得上）的那条，从信箱里删掉，别再送一遍。
       *
       * 病根在 /api/stop：它把压着的插话抄进历史时只清了内存里的信箱，
       * 进程硬退（重启就是硬退）时落盘的那份文件还带着 —— 下次启动又读回来重发。
       */
      try {
        const _dl = dropAlreadyLanded((sid) => {
          try { const s = getSession(sid); return s && Array.isArray(s.messages) ? s.messages : []; } catch { return []; }
        });
        if (_dl && _dl.dropped > 0) {
          diagLog('inbox-already-landed', '扫了 ' + _dl.scanned + ' 个文件，清掉已落盘的 ' + _dl.dropped + ' 条（不会再重发）');
        }
      } catch (e) {
        try { diagLog('inbox-already-landed-fail', String(e?.message ?? e)); } catch {}
      }
      /* 【2026-11-03 记忆系统严检】起一个目录体检：超了就在日志里喊一声（不删东西）。
       * 严检时量到 .state 已经 1GB+，那些目录全是证据/交付物，不能自动删，
       * 但至少得让主人知道它在长。 */
      try { startHealthWatch((m) => console.log('  ' + m)); } catch (e) { /* 体检挂了不能拖累服务 */ }

      /* 【2026-11-07 修·BOM 根治：扫全 .state 递归，不只根目录的 .json】
       *
       *  PowerShell 的 Set-Content -Encoding utf8 会加 BOM（EF BB BF）——
       *  手动改一次配置、别的脚本顺手写一下，就留下它了。
       *
       *  原来只扫 .state 根目录、只认 .json，于是 memory/*.md 这些子目录里的
       *  本子带 BOM 根本扫不到。2026-11-07 记忆本就被咬过一次：写进去带 BOM，
       *  读出来开头是 U+FEFF，markdown 的 "# 会话记忆" 不再是标题，整份本子就哑了。
       *
       *  现在递归扫 .json / .md / .jsonl：
       *    .json 削完先 JSON.parse 验一遍，坏了不动（宁可留着也别削坏）；
       *    .md / .jsonl 是纯文本，直接削。 */
      /* 【2026-11-08 修·「服务听上了」有时 2 秒、有时 54 秒】
       *
       * 主人报「手动重启与自动重启速度有时快有时慢，多是慢的」。
       * boot.log 给出实证：
       *   05:19:43 起 → 服务听上了 +1711ms   （快）
       *   05:20:42 起 → 服务听上了 +5494ms   （中）
       *   05:42:42 起 → 服务听上了 +53893ms  （慢，54 秒）
       * 窗口露面跟着一起慢（+2.8s / +10.8s / +60s），慢的**不是窗口、是开服**。
       *
       * 元凶就是这段 BOM 清扫：它在 listen 回调里**同步递归**扫 `.state` 下
       * 所有 .json/.md/.jsonl，每个都 statSync + readFileSync。.state 里堆着
       * 几千个文件（会话、记忆本、归档、回收站…），同步读一遍就是几十秒；
       * 文件越堆越多，所以「有时快、多是慢」。
       *
       * 它只是「顺手削一下 BOM」，完全不阻塞对外服务。
       * 跟下面的归档轮转、孤儿清理一样，挪到启动之后 15 秒再跑。
       */
      /* 【2026-11-08 停用·这段清扫不能再跑了】
       *
       * 半小时前我把它从 listen 回调挪到「启动后 15 秒」，以为解决了启动慢。
       * 结果是更坏的回归：它**仍然是同步递归**读 .state 下所有 .json/.md/.jsonl，
       * 14:27:21 启动 → 15 秒后开始扫 → 主进程被堵住几分钟，
       * 窗口标题变成「未响应」、整屏盖白、8788 端口在听却一个请求都答不了。
       * 主人 14:27:59 的截图就是这个。
       *
       * 它本来只是「顺手削掉历史遗留的 BOM」，不是开服必需。
       * 正解是在**写入侧**保证不写 BOM（Node 的 writeFileSync utf8 本来就不会加），
       * 而不是每次启动把整盘翻一遍。真要清理，单独跑个脚本、手动执行一次就够。
       *
       * 下面整段保留作存档，用 if (false) 封住 —— 不编译执行，也不许有人手滑放回来。 */
      if (false) {
      try {
        const _st = join(config.dataDir, '.state');
        let _bn = 0;
        const _walkBom = (dir, depth) => {
          if (depth > 4) return;
          let _names = [];
          try { _names = __diagReaddir(dir); } catch { return; }
          for (const _f of _names) {
            const _p = join(dir, _f);
            let _isdir = false;
            try { _isdir = statSync(_p).isDirectory(); } catch { continue; }
            if (_isdir) { _walkBom(_p, depth + 1); continue; }
            if (!/\.(json|md|jsonl)$/i.test(_f)) continue;
            try {
              const _b = __rotRead(_p);
              if (_b.length < 3 || _b[0] !== 0xef || _b[1] !== 0xbb || _b[2] !== 0xbf) continue;
              const _t = _b.slice(3).toString('utf8');
              if (/\.json$/i.test(_f)) JSON.parse(_t);
              __rotWrite(_p, _t, 'utf8');
              _bn++;
            } catch (e) { /* 单个文件坏了别拦着服务起来 */ }
          }
        };
        _walkBom(_st, 0);
        if (_bn) console.log('  [bom] 开服清掉 ' + _bn + ' 个文件上的 BOM');
      } catch (e) { /* 清扫自己挂了也不能拖累服务 */ }
      }
      /* 【2026-11-03 记忆系统严检】归档轮转 + 回收站压缩：一天最多跑一次。
       * 不是删，是打包成 .jsonl.gz —— 要翻还能翻，占的地方小一个量级。
       * 回收站超过 2 天、归档超过 30 天才压，阈值给得够宽。 */
      /* 【2026-11-26 修·把 11-08 停用掉的那块真正补上】
       *
       * 11-08 的结论是对的（维护批处理不该跑在主进程里），但当时只写了注释
       * 「要跑就单独起脚本/子进程」，**脚本一直没建**。于是从 11-03 到 11-26，
       * 回收站一个文件都没被清过：11898 个 / 60MB（memory 5992 + sessions 5906
       * + oversize 3），最老的 11-01。
       *
       * 「先 if(false) 停掉、之后再做」= 永远不做。这里补上缺的那一环：
       * scheduleMaintenance() 只做一件轻活 —— 判断该不该跑，该就
       * **拉起一个 detached 子进程然后立刻撒手**，不扫目录、不 stat、不 gzip。
       * 真正的活全在 scripts/maint.mjs 里（src/maintenance.mjs 的异步内核）。
       *
       * 子进程那边还顺手关了 safe-delete：本机 shim 把 unlinkSync 换成
       * 「丢 Windows 回收站」，每个文件 322ms（原生 1ms）。回收站里再套一层
       * 回收站毫无意义 —— 可恢复性由我们自己打的 .jsonl.gz 保证。 */
      try {
        const r = scheduleMaintenance();
        if (r && r.started) { /* 已在 scheduleMaintenance 里打过日志 */ }
      } catch (e) { /* 维护拉起失败不能拖累服务 */ }
      /* 【2026-11-05 改·清理也挪到启动之后】
       *
       * 主人报启动十几秒，主因是轮转（已延后）。这三个虽然量小，
       * 但也是同步 IO，一起挪出去 —— 启动路径上不该有「扫目录」这种活。 */
      /* 同上：孤儿清理也停用，别在启动后再来一波同步扫目录。 */
      if (false) {
        try { pruneOrphans(); } catch { /* 孤儿清理挂了不能拖累服务 */ }
        try { pruneWorkerFiles(); } catch { /* 同上 */ }
      }
      /* 【2026-11-03 出厂自建卡】每台机器第一次启动时把小白曦、旁白铺成卡。
       * 账本在 .state/agent-presets-made.json —— 铺过一次就不再铺，主人删了就是删了。
       * 人设正文来自包里的 persona/agents/<key>.md（build.files 带着整个 persona 目录）。 */
      /* 【2026-11-05 改】铺卡也延后 —— 第一次启动要写几十个文件，不该占启动时间 */
      setTimeout(() => {
        try {
          const n = ensureAgentPresets();
          if (n && !quiet) console.log(`[presets] 铺了 ${n} 张出厂智能体卡`);
        } catch (e) { /* 铺卡失败不能拖累服务 */ }
      }, 3000);
      /* 【2026-11-07 修·这段原来在 if (!quiet) 里面，从来没执行过】
       *
       * 主进程调 startServer 时传的是 `quiet: true`（见 electron/main.cjs），
       * 于是整个 `if (!quiet) { ... }` 块被跳过 —— 开机续跑的调度从来就没注册过。
       * 这是「有时只重启不续跑」的第三层原因（前两层：intent 读不到、3 秒 < 启动 62 秒）。
       * 续跑跟「要不要打印启动日志」毫无关系，搬出来。
       */
        setTimeout(() => {
        try {
          /* 【2026-11-07 加·这条链路以前一声不响】
           * 实测：开机续跑一次都没触发，可哪儿都没日志 ——
           * 因为这个 try 里的几个 return 和 catch 只往 console 打，
           * 而安装版没有控制台，等于什么都没留下。
           * 现在每一道闸都写 diag.log，下次一看就知道卡在哪一步。 */
          diagLog('boot-resume-enter', 'start');
            const f = getFeatures();
            const on = Boolean(f && f.features && f.features.find((x) => x.id === 'selfRestart')?.enabled);
            if (!on) { console.log('  resume   : 「自动重启续上」关着，不续'); diagLog('boot-resume-skip:switch', 'off'); return; }
            /**
             * 【2026-11-07 改·有几个续几个】
             *
             * 原来这里只取一条（peekInterrupted）就起一轮 ——
             * 可主人常常同时开着两三个会话，一个是【检查鱼】一个是【杂活鱼】，
             * 重启后只有一个活了，另一个就那么停在那儿。
             * 现在 resume.json 一个会话一条（见 resume.mjs），这里挨个起回来。
             *
             * 错开 1.5 秒不是一个一个排队跑，只是别让他们在同一毫秒一起抢模型端点；
             * 真要排队的话，第二个会一直等到第一个（可能十几分钟）跑完，那更糟。
             */
            const pendingAll = listInterrupted();
            /* 【2026-11-07】只自动续「真的被打断」的；清单老账留在文件里等主人手动点。
             * 实测退出一次能记出 8 条「清单还有没做完的」，全续会把端点直接打爆。 */
            const pendingList = pendingAll.filter((x) => x && x.autoResume === true);
            if (!pendingList.length) {
              console.log('  resume   : 没有需要自动续的（待续 ' + pendingAll.length + ' 条，都是清单老账）');
              diagLog('boot-resume-skip:none', 'all=' + pendingAll.length);
              return;
            }
            if (pendingAll.length > pendingList.length) {
              console.log('  resume   : 另跳过 ' + (pendingAll.length - pendingList.length) + ' 条清单老账（不自动续）');
            }
            console.log('  resume   : 有 ' + pendingList.length + ' 个会话没做完，逐个接着做');
            diagLog('boot-resume-go', pendingList.map((x) => x.sessionId).join(','));
            /* 【2026-11-16 主人报·「多个会话工作时卡顿」】
             *
             * 实测：启动后事件循环连着卡 2~3 秒（diag 里 boot-lag 记录）。原因不在网络 ——
             * 每续一个会话就要**同步**把一个几百 KB 的会话读进来、sanitize 一遍、重建 wire，
             * 几百毫秒到两秒。原来错峰 1.5 秒，三个会话续跑会**叠在一起**，卡顿就叠成 3 秒。
             *
             * 这里把错峰拉到 4 秒（三个会话正好不重叠），并记每个会话准备耗时，
             * 下次再卡能一眼看出是哪个会话、卡多久。
             * （根子在同步 sanitize，真要根治得给消息做 key 级缓存 —— 那是下一步。） */
            pendingList.forEach((it, i) => {
              setTimeout(() => {
                const _t0 = Date.now();
                console.log('  resume   : [' + (i + 1) + '/' + pendingList.length + '] '
                  + it.sessionId + '（' + it.reason + '）');
                resumeInterruptedTurn(it.sessionId)
                  .then(() => {
                    try { diagLog('boot-resume-ok', it.sessionId + ' 准备耗时 ' + (Date.now() - _t0) + 'ms'); } catch {}
                  })
                  .catch((e) => {
                    console.warn('[resume] 自动续跑失败：', String(e?.message ?? e));
                    diagLog('boot-resume-fail', it.sessionId + ' ' + String(e?.message ?? e));
                  });
              }, i * 4000);
            });
          } catch (e) {
            console.warn('[resume] 开机自续没跑成（不影响使用）：', String(e?.message ?? e));
            diagLog('boot-resume-error', String(e?.message ?? e));
          }
        }, 8000);
      if (!quiet) {
        console.log(`小鱼Agent running: ${url}`);
        if (lanOn) {
          for (const h of lanAddresses()) console.log(`  手机访问 : http://${h.address}:${actual}/  （配对码在 设置→手机连接）`);
          if (!lanAddresses().length) console.log('  手机访问 : 没找到局域网 IPv4 地址，检查 Wi-Fi/网线');
        }
        const bootEp = activeEndpoint();
        console.log(`  model    : ${bootEp.model}${bootEp.source === 'user' ? '（界面里选的）' : '（.env）'}`);
        console.log(`  endpoint : ${bootEp.baseURL}`);
        console.log(`  workspace: ${config.workspace}`);
        console.log(`  api key  : ${bootEp.apiKey ? 'loaded' : 'MISSING -> 打开界面顶部「模型」按钮配置'}`);
        console.log(`  rounds   : ${Number.isFinite(config.maxRounds) ? config.maxRounds : 'unlimited'}`);
        // 启动体检：地址填错了不用等主人发一条消息才发现（2026-10-26 那次
        // models.json 被写成 127.0.0.1:18599，界面上一切正常，一发就是
        // 「连接一直断」，卡了整整一上午）。这里只探端口，不发请求，几百毫秒内出结果。
        probeEndpoint(bootEp.baseURL, { timeoutMs: 3000 }).then((r) => {
          lastProbe = { ...r, baseURL: bootEp.baseURL, at: Date.now() };
          if (r.ok) {
            console.log(`  probe    : ok（${r.host}:${r.port}，${r.ms}ms）`);
          } else {
            console.log(`  probe    : ✗ ${r.host}:${r.port} 连不上 —— ${r.reason}`);
            console.log('             模型地址写错或那台服务没开；打开界面顶部「模型」按钮核对。');
          }
        }).catch(() => {});

        /**
         * 【2026-11-05 加·重启后自己续上】
         *
         * 主人报：「有【自动重启续上】功能，却只做到了自动重启，没做到续上」。
         *
         * 查下来是这样：重启前确实写了 .state/resume.json（谁被打断、断在哪、清单还剩几步），
         * 但是**启动流程里没有任何一行去读它** —— 全项目只有 `POST /api/resume`
         * 那条手动路径会调 resumeInterruptedTurn()。所以文件躺在盘上，一直到过期都没人碰。
         *
         * 现在补上：起来等三秒（让前端把 WebSocket 连上，不然事件发出去没人收），
         * 如果还压着旧账、而且「自动重启续上」这个开关是开的，就自己接着做。
         *
         * 为什么尊重开关：主人关掉它就是要「干净重启」，这时候自作主张爬起来接着干
         * 比不续还烦人。
         */

        {
          // 真正生效的阈值是「设置面板里那个」，不是 config 里的兜底值，日志得说真话。
          // 填多少就是多少，所以不再乘什么比例，直接报 limit。
          // 填 0（自动档）时得按模型窗口算出来再报，不然日志写「no limit」等于骗人。
          const bootModel = String(bootEp?.model ?? '');
          const ctx = effectiveContextLimit(bootModel);
          const info = contextLimitInfo(bootModel);
          if (info.mode === 'off') {
            console.log('  context  : 不压缩（设置里填的是 off）');
          } else if (info.mode === 'auto') {
            console.log(
              `  context  : 自动档 —— ${bootModel} 窗口 ${info.window} tokens，涨到 ${ctx} 就压，keep last ~${config.contextKeepTokens} tokens`,
            );
          } else {
            console.log(`  context  : ${ctx} tokens, compress at exactly ${ctx} (100%), keep last ~${config.contextKeepTokens} tokens`);
          }
        }
      }
      handle.port = actual;
      handle.url = url;
      resolve(handle);
      // 「自己注册的号」那条道如果开了「开机就连」，这里替主人接上。
      // 不 await：连不上也不该拖住启动（自愈和重拨都在 qq-onebot 里）。
      bootAutoStartOneBot(quiet);
      /* 【2026-11-13 合并·mac 侧】官方机器人同理（以前根本没这个钩子） */
      bootAutoStartQqBot(quiet);
      bootPruneQqMedia(quiet);
    });

  });
}

/**
 * 【2026-11-13 合并·mac 侧】开机自动连「官方机器人」。
 * 条件 = 凭据齐 + autoStart !== false。故意**不看 `bot.enabled`** ——
 * 那格是 2026-10 的遗留：界面从来没有地方把它写成 true，真按它判，
 * 「开机自动连」对所有存过凭据的人都永远不生效。
 * 不 await：连不上也不拖住启动。
 */
/**
 * 【2026-11-16 加·清掉正式历史里攒下的「上一轮被打断了」残留】
 *
 * 主人问：「重启续上时会把我说过的话再以我的署名发一遍给ai吗？」
 *
 * 界面不会 —— 前端 `if (turn.context) return`，带 context 的条目不画。
 * 但这些提示**一直躺在 session.messages 里**：每次续跑 push 一条，
 * 原本该在收尾时摘掉，可摘除的判据跟正文对不上（找的是「程序崩了，进程被强杀」，
 * 实际写的是「上一轮跑到一半被打断了…」），所以一条都没摘掉。
 * 实测检查鱼那个会话攒了 8 条，每条还内嵌「主人当时的原话：「…」」——
 * 模型每轮都要重读一遍主人说过的话，等于把他的话反复喂。
 *
 * 这个函数在启动时扫一遍所有会话，把这类残留清掉（只动带 context 的 user 条目，
 * 「早期对话摘要」那条不匹配这两个标记，不受影响）。
 * 返回 { touched: 动了几个会话, removed: 删了几条 }。
 */
function sweepResumeHintResidue() {
  const marks = ['（上一轮跑到一半被打断了', '程序崩了，进程被强杀'];
  let touched = 0;
  let removed = 0;
  let names = [];
  try { names = readdirSync(join(config.dataDir, '.state', 'sessions')); } catch { return { touched, removed }; }
  for (const n of names) {
    if (!n.endsWith('.json') || n.startsWith('_') || n.includes('.bak')) continue;
    const id = n.replace(/\.json$/, '');
    let sess = null;
    try { sess = loadSession(id); } catch { continue; }
    const ms = sess && Array.isArray(sess.messages) ? sess.messages : null;
    if (!ms || !ms.length) continue;
    const keep = [];
    let hit = 0;
    for (const m of ms) {
      if (m && m.context && m.role === 'user') {
        const c = String(m.content || '');
        if (marks.some((mk) => c.includes(mk))) { hit += 1; continue; }
      }
      keep.push(m);
    }
    if (!hit) continue;
    sess.messages = keep;
    try { saveSession(sess); touched += 1; removed += hit; } catch {}
  }
  return { touched, removed };
}

async function bootAutoStartQqBot(quiet) {
  try {
    const { qqBot, qqConfigured } = await import('./qq.mjs');
    const conf = qqBot();
    if (!qqConfigured()) return;
    if (conf.autoStart === false) return;
    if (!quiet) console.log('qq: 开机自动连接「官方机器人」');
    const { startQq } = await import('./qq-bridge.mjs');
    const st = await startQq({
      ensureSession: ensureQqSession,
      renameGroupSession,
      runChat: runQqTurn,
      setSpeakerOwner: markQqOwner,
      onLog: () => {},
    });
    if (!quiet) console.log(`  qq       : ${st.phase}（官方机器人${st.error ? ` · ${st.error}` : ''}）`);
  } catch (e) {
    console.log(`qq: 开机自动连接「官方机器人」失败 —— ${String(e?.message ?? e)}`);
  }
}

// Auto-start when launched directly (node src/server.js).
const isDirectRun = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('src/server.mjs');

/**
 * 【2026-11-09 加·QQ 收到的图/语音/文件从来不删，硬盘只涨不落】
 *
 * qq-media.mjs 里早就写好了 pruneMediaDir(keepDays) —— 但**没有任何地方调用它**，
 * 于是 data/qq-media 只会越堆越大（图片视频都往那儿落）。主人用久了就是几个 G。
 *
 * 现在开机先等 20 秒（别跟启动抢 IO），清一次「7 天前的」；之后每 24 小时一次。
 * 定时器 unref，不拦着进程退出。删不掉的（正被占用）跳过，不抛。
 */
async function bootPruneQqMedia(quiet) {
  const run = async (why) => {
    try {
      const m = await import('./qq-media.mjs');
      const n = m.pruneMediaDir(7);
      if (n && !quiet) console.log(`  qq-media : 清掉 ${n} 个超过 7 天的附件`);
      if (n) diagLog('qq-media-prune', why + ' ' + n);
    } catch (e) {
      if (!quiet) console.log(`  qq-media : 清理跳过（${String(e?.message ?? e)}）`);
    }
  };
  setTimeout(() => { run('boot'); }, 20_000).unref?.();
  const timer = setInterval(() => { run('daily'); }, 24 * 3600_000);
  timer.unref?.();
}

/**
 * 【开机自动连上「自己注册的号」】2026-11-03
 *
 * 主人报过「QQ 一直显示正在连」：协议端挂了、或者程序重开之后那条道就不接了。
 * 现在 onebot.autoStart 一开，小鱼Agent 自己起来就把这条道接上，
 * 接不上也会由 qq-onebot 的重拨 + 看门狗自己爬起来。
 */
async function bootAutoStartOneBot(quiet) {
  try {
    const ob = await import('./qq-onebot.mjs');
    const conf = ob.oneBotConf();
    if (!conf.enabled || !conf.autoStart) return;
    if (!quiet) console.log('qq: 开机自动连接「自己注册的号」');
    const { startQqOneBot } = await import('./qq-bridge.mjs');
    const st = await startQqOneBot({
      ensureSession: ensureQqSession,
      renameGroupSession,
      runChat: runQqTurn,
      setSpeakerOwner: markQqOwner,
      onLog: () => {},
    });
    if (!quiet) console.log(`  qq       : ${st.phase}（自己注册的号，自动重连已开）`);
  } catch (e) {
    console.log(`qq: 开机自动连接失败 —— ${String(e?.message ?? e)}`);
  }
}

/**
 * 【共用·新建会话】QQ 开新会话与报错工单投递（deliverFixTickets，新建分支）同用这一份：
 * 走新建会话正路、但不跑开场白（省一次模型调用），名字直接用传进来的 title。
 * 放在模块级是因为 deliverFixTickets 在 startServer 闭包里、mountQq 的对象属性
 * 不在那个作用域里；函数逻辑与原 mountQq 内联版逐字相同。
 */
async function newSessionFor({ title = '', agentId = 'xiaoyu' } = {}) {
  const id = newSessionId();
  const now = Date.now();
  const session = {
    id,
    title: String(title || 'QQ 会话').slice(0, 40),
    createdAt: now,
    updatedAt: now,
    messages: sysSeed(id),
    _openingPending: false,
  };
  saveSession(session);
  sessions.set(id, session);
  try { ensureMemory(id); } catch {}
  setLastSessionId(id);
  try { if (agentId) setSessionAgent(id, agentId); } catch {}
  return { id };
}

/**
 * 【把 QQ 这一侧装到服务器身上】2026-11-01
 *
 * 为什么放在文件末尾、而不是写在某个函数里面：mountQq 要的是「一堆已经存在的函数」，
 * 放在最后能保证它们全都声明过了（函数声明会提上来，但这些是 const / 闭包里的东西，
 * 位置摆错就是 undefined）。
 *
 * 这里给 qq-server.mjs 的是「跑一轮需要的那几只手」：拿会话、存会话、开新会话、
 * 以及 runAgent + 工具上下文。给了它们，QQ 那边就不必自己再造一套会话引擎。
 */
mountQq({
  getSession,
  saveSession,
  publicSession,
  isSessionId,
  newSessionId,
  runAgent,
  runWithToolContext,
  snapFor: (sid) => {
    // 跟 /api/chat 一样：这一轮的「点单」快照（哪一轮改了哪些文件）。
    // 这里给一个空对象就行 —— QQ 那边没有「主人手上那句消息」可以挂回滚点，
    // 记在别处反而会让回退错位。所以是「空快照」而不是「不许快照」。
    return {};
  },
  inPersonaMode,
  sessionModeWord,
  fishOn,
  setFishOn,
  setIdentity,
  runningTurns,
  liveLogs,
  /**
   * 给 QQ 的人开新会话。
   *
   * 用的是新建会话那条正路（makeSession 的逻辑），但有两点不一样：
   *   · 不跑开场白 —— QQ 上的人一进来就看见「主人你可算来了」很怪，
   *     而且开场白会调一次模型、白花钱。
   *   · 名字直接用传进来的 title。
   */
  newSessionFor,
});

if (isDirectRun) startServer({ selfCheck: process.env.XY_TEST_INSTANCE !== '1' }).catch((err) => {
  console.error('failed to start:', err?.message ?? err);
  process.exit(1);
});


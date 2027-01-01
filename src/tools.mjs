// Built-in tools. Each tool: { name, description, parameters(JSON Schema), run(args) }
import { readFile, writeFile, readdir, mkdir, stat, open as fsOpen } from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, createReadStream } from 'node:fs';
import { readFileSync, readdirSync, existsSync, statSync, mkdirSync, writeFileSync, lstatSync, rmSync } from 'node:fs';
import { exec, execFile, spawnSync } from 'node:child_process';
import { resolve, dirname, isAbsolute, relative, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.mjs';
/* 【2026-11-18】工作区按会话分（主人问「为什么所有工作区都在同一个文件夹下」） */
import { workspaceFor, sharedWorkspace, runInSession, currentSessionId as wsSessionId } from './workspace.mjs';
// 读文件记账（供压缩后「刚才看过哪些文件」用，见 read-track.mjs 顶部说明）
import { noteFileRead, noteFileWrite, lastReadStat, noteReadRange, progressHint } from './read-track.mjs';
/* 【2026-11-07 harness 重做 · P5】简单命令不进 PowerShell（省约 300ms/次启动）。
 * 直接引子模块，不绕 index —— tools.mjs 和 tools-sendfile 是循环依赖，加载链越短越稳。 */
import { pickShell } from './harness/exec-shell.mjs';

/** 【2026-11-15 修·run_command 乱码】命令输出按真实编码解，别一律当 UTF-8。
 *  · FF FE 开头 → UTF-16LE（控制台重定向 / Out-String 常见）
 *  · BOM 丢了但零字节密度高 → 也按 UTF-16LE
 *  · 其余 → UTF-8（剥掉可能的 UTF-8 BOM）
 */
function decodeCmdOutput(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try {
    const b = Buffer.isBuffer(v) ? v : Buffer.from(v);
    if (!b.length) return '';
    if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.slice(2).toString('utf16le');
    if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
      const sw = Buffer.from(b.slice(2));
      for (let i = 0; i + 1 < sw.length; i += 2) { const t = sw[i]; sw[i] = sw[i + 1]; sw[i + 1] = t; }
      return sw.toString('utf16le');
    }
    const n = Math.min(b.length, 512);
    let zeros = 0;
    for (let i = 0; i < n; i++) if (b[i] === 0) zeros++;
    if (zeros > n * 0.25) return b.toString('utf16le').replace(/\u0000/g, '');
    return b.toString('utf8').replace(/^\uFEFF/, '');
  } catch (e) { return String(v); }
}
import { planAction, noteAction } from './plan.mjs';
/* 【1.1.41 加·Claude Code 风格读文件呈现】行号 / 超长行截断 / 目录 / 二进制人话（见 cc-read.mjs 顶部） */
import { formatReadPage, looksBinary, READ_LINE_MAX } from './cc-read.mjs';
import { isToolEnabled, featureOnFor, featureNameOfTool, enabledToolNames } from './features.mjs';
import { snapshotBeforeWrite } from './rewind.mjs';
import { validateArgs, formatArgError, argValidateEnabled } from './harness/tool-args.mjs';
import { isMemoryBookPath, commandMentionsMemory } from './harness/memory-paths.mjs';
import { riskNoteFor, applyRiskNote, classifyCommand, describeDecision as describePolicyDecision, loadUserRules, userRulesPath } from './harness/exec-policy.mjs';
import { approvalFor, rememberApproval } from './harness/approval-memory.mjs';
import { webSearch, formatResults } from './search.mjs';
import { sendFileTool } from './tools-sendfile.mjs';
import { imageGenTool } from './tools-image.mjs';
import { borrowedToolDefs } from './borrowed-tools-defs.mjs';
import { shrinkImageForContext } from './borrowed-tools.mjs';
/* 【2026-11-21 加·工具 schema 渐进加载】见 tool-deferral.mjs 文件头。 */
import { CORE_TOOLS, EXPAND_TOOL, applyDeferral } from './tool-deferral.mjs';
import { expandTools, expandedOf } from './tool-expand-book.mjs';
import { sayTool } from './tools-say.mjs';
import { qqSendTool } from './tools-qq-send.mjs';
import { browserTools } from './tools-browser.mjs';
import { videoTools } from './tools-video.mjs';
import { lifeTools } from './tools-life.mjs';
import { screenTools } from './tools-screen.mjs';
import { uiToolDefs } from './tools-ui.mjs';
/* 【2026-11-18 加】run_command 的命令级危险识别 + 审批（见 cmd-guard.mjs 文件头）。
 * askApproval 用的是 ui-guard 那份（它只管「怎么问」，「问不问」由 cmd-guard 判）。 */
import { judgeCommand, needAsk } from './cmd-guard.mjs';
import { askApproval } from './ui-guard.mjs';
/* 【2026-11-17 删】不再 import makeImageTool —— 「画图」整档下线了。 */
import { makePptxTool, makeDocxTool, makeXlsxTool } from './tools-office.mjs';
import { adminOn } from './admin-mode.mjs';
import { isImagePath, readImageDataUrl } from './attach.mjs';
/* 【2026-12-26 加·AI味检测改内置】核心在 src/ai-flavor.mjs；工具 check_ai_flavor 见 t2s_convert 后面。 */
import { detectAiFlavor, formatAiFlavorReport } from './ai-flavor.mjs';
/* 【2026-12-30 加·#786】GitHub 并入功能更新检测（只读工具 check_updates，见 check_ai_flavor 后）。 */
import { runCheckUpdatesTool } from './update-check.mjs';
import { postMail, peekMail, takeMail, mailCount, formatMail } from './peer.mjs';
import { listSessions, getLastSessionId } from './sessions-core.mjs';
import { addTask, listTasks, removeTask, parseWhen } from './cron.mjs';
import { listWorkers, noteWorker, finishWorker, beatWorker, drainWorkerMail, noteWorkerProgress, sendWorkerMail, workerDetail, workerStatusZh, findStalledWorkers, __withFileScope } from './task-mode.mjs';
import { teamOn, dispatchWorker, stopWorker, registerWorkerCtrl, releaseWorkerCtrl } from './team.mjs';

/* 【#833 P1-2】同步子路取消联动：父轮 signal abort → syncAc.abort('stopped')。
 * 返回解绑函数，调用方必须在 finally 里调（释放监听防泄漏，控制器注销由调用方一并做）。 */
function linkSyncSubAbort(syncAc, parentSignal) {
  if (!parentSignal) return () => {};
  const onAbort = () => { try { syncAc.abort('stopped'); } catch {} };
  if (parentSignal.aborted) onAbort();
  else {
    try { parentSignal.addEventListener('abort', onAbort, { once: true }); } catch {}
  }
  return () => { try { parentSignal.removeEventListener('abort', onAbort); } catch {} };
}

/*
 * 内存保护线：单条输出超过这个长度就地砍掉（保头保尾），防止一条 100MB 的命令把进程撑爆。
 * 【2026-11-05 改】原来这里是 20000，等于在「真正给模型看多少」这件事上抢了跑：
 * 24000 字的命令输出先被砍到 20000，等出口闸门再把它截到 8000 落盘时，
 * 落盘的那份已经不全了 —— 主人要的是「原文还在磁盘上」，不是「一份被砍过的原文」。
 * 现在它只负责防爆内存，给模型看多长由 runTool 出口的 clipToolResult 统一决定。
 */
const LIMIT = 200000;
/**
 * 【1.1.33 修·电脑版「一直读文件、看文件，不动手」】
 *
 * read_file 一次最多回给模型多少字。原来默认给到 LIMIT（200000），
 * 但 clipToolResult 又把 read_file 的输出压到 TOOL_OUT_READFILE（20000）——
 * 头 1200 + 尾 900，中间全没；而截断说明写着「用 read_file 带 offset/limit
 * 分段读上面那个文件」—— 上面那个文件是落盘的**输出 dump**，不是原文件，
 * 模型照着读 dump，dump 又超 20000 再被压成头尾，再被叫去读新的 dump……
 * 死循环：一直在读文件，一个字都没改。
 *
 * 现在 read_file 自己分页：单页最多 READ_PAGE_MAX（16000），整段（含页眉 +
 * 「后面还有 N 字，用 offset=… 继续读」页脚）稳稳落在 20000 以内，
 * 不会再被 clipToolResult 截断，页脚给的 offset 也正好是下一段真正没看过的起点。
 */
const READ_PAGE_MAX = 16000;

/**
 * 【2026-11-18 改·工作区按会话分】
 *
 * 原来这里是 `const ROOT = resolve(config.workspace)` —— 一个模块级常量，
 * 所有会话共用一份目录（主人的真实数据目录里堆了 255 个文件，分不清谁是谁的）。
 *
 * 现在改成函数：**按当前会话现算**。见 src/workspace.mjs 的说明。
 *   · 会话自己那份：`<共享区>/sessions/<sid>/`（相对路径默认落这儿）
 *   · 共享区（老目录）：照样读写放行 —— 旧文件一个都不会「消失」
 *
 * 为什么保留 `ROOT` 这个名字：它在这个文件里被引用了十几处，
 * 全部改名风险大、收益零。改成函数后调用处一律写 `ROOT()`。
 */
const ROOT = () => {
  try {
    /* 先看异步链路里那个（并发安全），没有再退到 CTX 单例 */
    const sid = wsSessionId() || ctxNow()?.sessionId || CTX.sessionId;
    return workspaceFor(sid);
  } catch {
    return resolve(config.workspace || process.cwd());
  }
};
/** 程序自己的安装目录（src 的上一级），scripts/ 和 dump/ 都在这下面 */
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/**
 * 【2026-11-08 加·开发仓库也算工作区】
 *
 * 办事鱼报「权限出问题」，会话 #635 的原话是：
 *   ERROR: path outside workspace is not allowed: D:\小鱼Agent\_patch_archive.mjs
 * 不是系统权限，是这里的沙箱：打包版 ROOT = <数据目录>/workspace，
 * 而主人一直让智能体在 D:\小鱼Agent 这个源码仓库里干活。
 * run_command 能 cd 过去绕过，write_file / read_file 就会被挡，看着像「权限」。
 *
 * 放行规则：只有这台机器上**确实存在**这个仓库（src/server.mjs 在）才加，
 * 别的电脑检测不到就自动不启用，不影响发布版的安全边界。
 * 想换位置/彻底关掉：设 XY_DEV_REPO 环境变量（空串 = 不加）。
 */
const DEV_REPO = (() => {
  try {
    const v = String(process.env.XY_DEV_REPO ?? 'D:/小鱼Agent').trim();
    if (!v) return '';
    const r = resolve(v);
    return existsSync(join(r, 'src', 'server.mjs')) ? r : '';
  } catch { return ''; }
})();

/** Per-run context (which session is talking) so plan/note land in the right board. */
/** 专业模式下不该出现的工具（见 runTool 里那道闸）。 */

/** 长期记忆关着时，**想动**记忆本的回答（只读的那几种手不触发它） */
const BLOCKED_HINT = '记忆本现在是关着的：记忆本只能看，不能改（.state 里别的东西照常）。要往里记，先在顶部【功能】里把「记忆本」打开。'

/**
 * 这一轮的工具上下文，按「异步调用链」隔离。
 *
 * 【为什么非它不可】
 * tools.mjs 里原来只有一份全局 CTX。两个会话同时跑的时候，后开跑的那个会把
 * CTX.sessionId / CTX.signal 全顶掉 —— 于是先开跑那个会话的工具：
 *   · 拿到别人的 signal（别人一收尾或被掐，它就跟着被判「被掐」，
 *     还把这笔账记在主人头上，写「主人点了停止」）
 *   · 结果写进别人的快照、文件塞进别人的 outbox
 * 主人最早说的「我在这个会话发消息，另一个会话里的你就停了」就是这一条。
 *
 * 按 sessionId 存表也救不了：取的时候要靠 CTX.sessionId，而它已经被顶掉了。
 * AsyncLocalStorage 是 Node 给并发场景准备的：一次 run() 里面整条异步链路
 * 都只看得到自己那份，怎么切会话都串不了。实测 A/B 并发互不影响。
 */
const CTX_STORE = new AsyncLocalStorage();

/** 当前这条异步链路自己的上下文（没有就退回全局 CTX，保证老路径照旧） */
export function ctxNow() {
  return CTX_STORE.getStore() || CTX;
}

/**
 * 文件一到手就交给 server 存进会话。
 *
 * 【为什么要有它】主人 2026-10-30：「中途退出重启相当于打断，也不会显示你发的任何文件」。
 * server 那边只有「这一轮正常跑完」才挂文件，被停 / 被重启就跳过了。
 * 所以工具里一拿到文件就先喊一声，让 server 立刻挂上并写盘。
 * 拿不到通道就算了（比如单独跑测试），不许因此让工具报错。
 */
export function stashFileNow(entry) {
  try {
    const fn = ctxNow()?.stashFile;
    if (typeof fn === 'function' && entry) fn(entry);
  } catch {}
}

/**
 * 让一段异步逻辑跑在「这一轮自己的上下文」里。
 *
 * server 侧那一轮开跑的地方这样用：
 *   await runWithToolContext({ sessionId, snap, signal }, () => runAgent(...))
 * 这笔活儿里所有工具调用就只认自己的 sessionId / snap / signal。
 */
export function runWithToolContext(ctx, fn) {
  /**
   * 【2026-10-31 修：工具拿不到 server 注入的东西】
   *
   * 病根：调用方每一处都手写一个 ctx 字面量（sessionId/snap/signal/outbox/pushEvent/stashFile），
   * 全都漏了 wakePeer —— 而 ctxNow() 优先用 getStore()，于是工具里
   * ctxNow().wakePeer 永远是 undefined，ask_peer 的 wake 一直失效
   * （实测：小鲸信箱里 10-29 的三封信压了一整天没人读）。
   *
   * 【2026-11-10 审计修·基底改成继承外层 ALS】
   *
   * 原来从全局 CTX 兜底 —— 嵌套调用（子智能体自己开一条 ALS）时，内层只传
   * sessionId 的话：snap / signal 会从全局兜到**别的会话**的（实测 P0：B 会话点
   * 停止 → taskkill /T /F 杀掉 A 会话 worker 正在跑的命令树）；outbox / stashFile /
   * subagentDepth 则全局初值是 null，兜都兜不到。
   * 现在基底取当前异步链路那份（CTX_STORE.getStore()，没有才退全局），
   * 调用方给什么覆盖什么。现有调用点要么在最外层（基底=全局，行为不变），
   * 要么显式传全字段，都不受影响。见 scripts/check-signal-isolation.mjs。
   */
  const parent = CTX_STORE.getStore();
  const base = parent || CTX;
  const merged = { ...base, ...ctx };
  // Nested workers can narrow their parent's permissions, never widen them.
  merged.adminParents = parent ? [...new Set([...parent.adminParents, parent.sessionId])] : [];
  merged.adminCeiling = !parent || (parent.adminMode === true && toolAdminOn());
  merged.adminMode = merged.adminCeiling && adminOnSync(merged.sessionId);
  /**
   * 【2026-11-05 加·这一轮跑了多久】
   *
   * 主人要在 tokens 消耗右边加「这一轮时长」。
   * 耗时这种东西，一处算一遍最省心 —— runAgent 有 5 个返回点（正常结束、
   * 被掐、被插话打断……），挨个补容易漏。这里是最外层的统一出口，
   * 三个调用方（主对话 / 续跑 / 旁听）全从这儿过。
   *
   * 补在 usage._ms 上：跟着 usage 一起落盘，重绘历史也还在，不会「切走再回来就没了」。
   */
  const _t0 = Date.now();
  /* 【2026-11-18】把「这一轮替哪个会话干活」也塞进异步链路 ——
   * workspace.mjs / outbox.mjs 靠它算这个会话的工作区目录。 */
  const _sid = String(merged?.sessionId || '');
  const p = _sid ? runInSession(_sid, () => CTX_STORE.run(merged, fn)) : CTX_STORE.run(merged, fn);
  if (!p || typeof p.then !== 'function') return p;
  return p.then((r) => {
    try {
      if (r && typeof r === 'object' && r.usage && typeof r.usage === 'object' && !Number.isFinite(r.usage._ms)) {
        r.usage._ms = Math.max(0, Date.now() - _t0);
      }
    } catch (e) {}
    return r;
  });
}

const CTX = {
  sessionId: 'default',
  snap: null,
  outbox: null,
  signal: null,
  wakePeer: null,
  /* 【2026-11-12 主人钦定】信箱即时递送：在跑→系统提示插队（仅AI可见）；没在跑→唤醒 */
  peerDeliver: null,
  /**
   * 往界面推一条事件。
   *
   * 为什么要这个：有些东西（比如小鲸说的话）要当场就看得见，
   * 不能等一轮跑完、等界面重新拉。这个函数由 server 注入，
   * 就是那条「把事件写进直播缓存并发出去」的通道。
   */
  pushEvent: null,
  /**
   * 文件一到手就存进会话（不等这一轮说完）。
   *
   * 【为什么】主人 2026-10-30 指出：中途点停止、或者程序重启，等于这一轮被打断，
   * 我画好的图 / 发出去的文件就全看不见了 —— 文件明明在盘上，只是没记进会话。
   * 这个函数由 server 注入，一调就立刻挂到当前那条回复上并写盘。
   */
  stashFile: null,
  /**
   * 这一次是不是「小鲸在场」那个调用。
   * true 时 safePath 不限工作区（主人给了她全权）。
   * 默认 false：我自己跑的时候照旧只能在工作区里。
   */
  fullAccess: false,
  /**
   * 这个会话开了「管理员权限」没有。
   *
   * 跟 fullAccess 是两件事，别混：
   *   fullAccess —— 小鲸跑那一趟的临时放行，跑完 server 立刻改回 false
   *   adminMode  —— 主人按的主界面开关，按会话存盘（src/admin-mode.mjs）
   * 每轮开跑时由 agent.mjs 的 setToolContext 读进来，谁都不用去改另一个。
   */
  adminMode: false,
};
/**
 * 指定本轮消息的文件快照对象（对话回退要用）。
 *
 * 传 null 就是「这轮不管文件」——cli、自检这些不走回退的调用方就这么用。
 */
/**
 * 注入「叫醒某个会话」的实现。
 *
 * 为什么用注入而不是直接 import：叫醒要动 runningTurns、要起 runAgent，那些都在
 * server.mjs 里；tools.mjs 反过来 import server.mjs 会成环。所以由 server 在启动时
 * 把函数塞进来，工具这边只管调。
 */
export function setPeerWake(fn) {
  CTX.wakePeer = typeof fn === 'function' ? fn : null;
}

/**
 * 注入「信箱即时递送」的实现（2026-11-12 主人钦定）。
 *
 * server 端的 deliverMailNow：她在跑 → 信转成【系统提示】插进插话信箱（仅AI可见，
 * 不打主人署名）；她没在跑 → 走发消息唤醒路径。工具这边只管调。
 */
export function setPeerDeliver(fn) {
  CTX.peerDeliver = typeof fn === 'function' ? fn : null;
}

/**
 * 注入「给会话改名」的实现（2026-11-16 主人钦点）。
 *
 * 主人原话：「每个会话的ai都不知道自己的会话名是什么……只能由主人手动填写，
 * 或会话里的ai发现自己的会话名是【新会话】时……手动填写【xx鱼】【xx猫】【xx人】的会话名」。
 *
 * 为什么要注入：改名要落盘（sessions-core）+ 通知前端（SSE）+ 重名去重，
 * 这三样都在 server 那边。tools.mjs 反过来 import server 会成环，
 * 照 setPeerWake 的老办法。
 */
export function setSessionRenamer(fn) {
  CTX.renameSession = typeof fn === 'function' ? fn : null;
}

/**
 * 注入「查谁正在跑」的实现（2026-11-04 新增）。
 *
 * 为什么要有：list_peers 原来只有会话文件里记的历史轮数 s.turns，
 * 根本不知道「此刻谁在跑」。主人问「有别的会话在跑吗」，我看不出来，
 * 只能瞎猜 —— 于是重启前该等的没等。
 *
 * server.mjs 里的 runningTurns 才是真的「正在跑」的表；它反过来 import
 * 会成环，所以照 setPeerWake 的老办法注入：
 *   setRunningProbe(() => [...runningTurns.keys()])
 */
export function setRunningProbe(fn) {
  CTX.runningProbe = typeof fn === 'function' ? fn : null;
}

/** 拿一份「此刻正在跑的会话 id」；拿不到就回空数组，绝不抛。 */
export function runningNow() {
  try {
    const r = CTX.runningProbe ? CTX.runningProbe() : [];
    return Array.isArray(r) ? r.map(String) : [];
  } catch {
    return [];
  }
}

/** 让 server 把「往界面推事件」的通道交给这里。 */
/**
 * 开/关「全盘权限」。
 *
 * 只给小鲸在场那一次用，用完立刻改回 false。
 * 不改回去的话，下一次我自己跑工具也带着全盘权限了。
 */
export function setFullAccess(on) {
  const prev = CTX.fullAccess === true;
  CTX.fullAccess = on === true;
  return prev;
}

export function setToolEventPusher(fn) {
  CTX.pushEvent = typeof fn === 'function' ? fn : null;
}

export function setToolContext(sessionId, snap = null, signal = null) {
  const context = ctxNow();
  context.sessionId = sessionId || 'default';
  context.snap = snap && typeof snap === 'object' ? snap : null;
  // 这一轮的 AbortSignal：主人点停止 / 点退出时，长命令（Start-Sleep、ffmpeg、装依赖）
  // 要能被真的打断。否则 agent 卡在 await 里，那一轮的 finally 永远不执行，
  // 磁盘上就只剩主人那句话 —— 看起来像「她压根没回」。
  context.signal = signal && typeof signal === 'object' ? signal : null;
  // 这一轮要发给主人的文件（send_file 往里塞，跑完由 server 挂到回复上）
  context.outbox = null;
  /**
   * 这个会话开没开「管理员权限」——每轮开跑时现读一次盘。
   *
   * 【为什么每轮都读、而不是让界面调一下 set 就完事】
   * 主人可能在另一个窗口把这个会话的开关关掉了，而这边正跑着一轮。
   * 每轮开头读一次盘，最多迟一轮生效，但绝不会「他关了还在动」。
   * 读盘失败时 adminOn() 返回 false（fail-closed，见 admin-mode.mjs）。
   */
  try {
    // 同步读：这里必须是同步的，setToolContext 在 agent 主循环之前调，
    // 变成 async 会一路传染到 runAgent 的签名。
    context.adminMode = context.adminCeiling !== false && adminOnSync(context.sessionId);
  } catch {
    context.adminMode = false;
  }
}

/** admin-mode 的同步版本（tools.mjs 在同步上下文里要用，见 setToolContext 注释）。 */
function toolAdminOn() {
  const context = ctxNow();
  return (context === CTX || context.adminMode === true)
    && adminOnSync(context.sessionId)
    && (context.adminParents || []).every(adminOnSync);
}

function adminOnSync(sessionId) {
  try {
    // 循环依赖：admin-mode.mjs → config.mjs，不会回到 tools.mjs，所以静态 import 安全。
    return adminOn(sessionId);
  } catch {
    return false;
  }
}

/**
 * 这一轮发出去的文件清单。给 runAgent 用：它每轮都新开一个，跑完交给 server。
 */
/**
 * 把当前这套上下文存一份，返回一个「还原函数」。
 *
 * 子智能体用：它进来时调 setToolContext 换成自己的，跑完调还原函数，
 * 把主人的那份（sessionId / signal / snap / outbox）原样放回去。
 * 不还原的话，子智能体跑完，主智能体的工具调用就会落到子智能体的会话上，
 * 计划、便签、回退快照全记错地方。
 */
export function pushToolContext() {
  const saved = { ...CTX };
  return function restoreToolContext() {
    CTX.sessionId = saved.sessionId;
    CTX.snap = saved.snap;
    CTX.outbox = saved.outbox;
    CTX.signal = saved.signal;
    CTX.subagentDepth = saved.subagentDepth;
  };
}

/**
 * 子智能体嵌套了几层。
 *
 * 用来断掉「子智能体又开子智能体」的无限套娃：超过上限直接拒绝。
 * 不设这个，一个爱乱回答的子智能体能把进程拖死。
 */
export const MAX_SUBAGENT_DEPTH = 2;
/* 【2026-11-15 主人钦点·取消上限】原来这里卡着「一次最多 8 件」。
 * 主人原话：「把限制小鱼Agent并行调用工具与并行调用子Agent上限的地方全删了」。
 * 现在不设上限 —— 派多少件就跑多少件（真跑爆了是主人自己决定要派那么多，由她判断）。
 * 常量留着只为兼容老引用，值给 Infinity（下面也不再拿它拦人）。 */
export const MAX_SPAWN_WORKERS = Infinity;

/* 【2026-11-13 主人钦点：子 Agent 名字必须是中文】spawn_worker / spawn_workers / ask_subagent
 * 给出来的 name 一律过这里：有汉字就直接用；没有就自动起个中文名（跑腿-N / 工-N），
 * 返回值里会带上「名字改成了 XX」的提示，让调用方知道。 */
/* 【2026-11-13 主人钦点】名字必须是中文 —— 实现搬到 name-zh.mjs，这里只做出口，
 * 省得 tools / task-mode / team 三个文件互相 import 绕成环。 */
import { enforceZhWorkerName, isZhName } from './name-zh.mjs';
export { enforceZhWorkerName, isZhName };

/**
 * 现在这个工具调用是「替哪个会话」在干活。
 *
 * 子智能体跑起来之前要先记下它 —— pushToolContext 之后 CTX 里就换成
 * 子智能体自己的 id 了，再也拿不到主人的那个。她说的话要投回主人那个会话，
 * 靠的就是这个值。
 */
export function currentSessionId() {
  /* 【2026-10-28 修的坑：这里读错了 CTX】
   * 原先是 CTX.sessionId || 'default' —— 直接摸全局那份。
   * A/B 两个会话并发跑时，全局 CTX 挂的是「最后那个开跑的会话」，
   * 于是 A 会话里调工具，工具拿到的却是 B 的 sessionId。
   * 改成 ctxNow()：优先取本异步链路的，没有才退回全局，老路径照旧。 */
  const c = ctxNow();
  return c.sessionId || 'default';
}

export function subagentDepth() {
  /* 【2026-11-10 审计修】先读本异步链路那份，读不到再退全局 CTX。
   * 原来只读全局：4 个并发兄弟 worker 各 bump 一次全局计数器，被算成 4 层嵌套
   * （MAX=2），spawn_workers 派 3/4 件必拒 2 件，报错还冒充「套娃超限」。
   * 深度跟着各自的 ALS 走，兄弟互不污染。 */
  const c = ctxNow();
  return Number(c?.subagentDepth) || Number(CTX.subagentDepth) || 0;
}
export function bumpSubagentDepth() {
  /* 【2026-11-10 审计修】写 ctxNow() 那份 —— ALS store 是可写对象（beginOutbox
   * 有先例：tools.mjs 里 c.outbox = box）；没有本链路 store 时退回写全局 CTX，
   * 保持老路径（cli / 自检）兼容。 */
  const c = ctxNow();
  const d = subagentDepth() + 1;
  if (c && typeof c === 'object' && c !== CTX) c.subagentDepth = d;
  else CTX.subagentDepth = d;
}
export function dropSubagentDepth() {
  const c = ctxNow();
  const d = Math.max(0, subagentDepth() - 1);
  if (c && typeof c === 'object' && c !== CTX) c.subagentDepth = d;
  else CTX.subagentDepth = d;
}

export function beginOutbox() {
  /**
   * 【2026-11-05 修·「这一轮发的文件」永远是空的】
   *
   * 这条链路原来断在两处：
   *   · 这里只写**全局** CTX.outbox；
   *   · 工具端全部读 ctxNow()（AsyncLocalStorage 里那份快照），
   *     而 server.mjs 建上下文时显式传了 `outbox: null`。
   * 于是 send_file / make_image / say / 截屏 登记的东西全进了一个没人看的数组，
   * runAgent 返回的 files 恒为 [] —— 「把这一轮发的文件挂到回复上、
   * 往会话记忆里记一笔『发了文件：X』」整段静默失效。
   *
   * 现在两份都写：当前异步链路那份（工具真正读的）+ 全局那份（老路径用）。
   */
  const box = [];
  try {
    const c = CTX_STORE.getStore();
    if (c /* 可写对象就是 runWithToolContext 里 merge 出来的那份 */) c.outbox = box;
  } catch {}
  CTX.outbox = box;
  return box;
}

/**
 * 【1.1.111·工具回图统一登记】把一个图片路径登记成「本轮已真正发给主人」。
 *
 * 现场：`mcp__blender__look` 回图只剩一句文字占位、文件从没落盘，
 * 工具出口把图喂进上下文给模型看，却不往聊天里挂卡片 —— 模型据此写
 * 「图已在屏幕上」。根治做法是所有工具统一走这一处：凡结果里带的图
 * （`{text, images:[路径]}`），出口就登记进 outbox + stashFileNow 落盘挂卡
 * + pushEvent(sentfile) 当场上屏。登记成功才配说「已发」。
 *
 * 动态 import outbox.mjs 避开 tools ↔ outbox 潜在环；登记失败只告警不崩
 * （图照样该进上下文让她判断，只是不能让正文再谎报上屏）。
 */
export async function registerToolImagesForOwner(imagePaths, note = '') {
  const out = [];
  if (!Array.isArray(imagePaths) || !imagePaths.length) return out;
  let mod = null;
  try { mod = await import('./outbox.mjs'); } catch { return out; }
  const _c = (() => { try { return ctxNow() || {}; } catch { return {}; } })();
  const box = Array.isArray(_c.outbox) ? _c.outbox : (Array.isArray(CTX.outbox) ? CTX.outbox : null);
  const push = typeof _c.pushEvent === 'function' ? _c.pushEvent : null;
  for (const p of imagePaths) {
    const path = String(p || '').trim();
    if (!path) continue;
    if (!(await import('node:fs')).existsSync(path)) continue;
    let pub;
    try {
      const norm = mod.normalizeSend(path);
      if (!norm || !norm.entry) continue;
      norm.entry.key = mod.stash(norm.entry);
      pub = mod.publicEntry(norm.entry);
    } catch { continue; }
    const _already = !!(box && pub.key && box.some((x) => x && x.key && x.key === pub.key));
    if (box && !_already) box.push(pub);
    try { stashFileNow(pub); } catch {}
    // 已在工具内登记过（generate_image / look_screen）的别再推第二遍事件，
    // 免得前端同文件卡片抖动；出口这边的去重靠同一 key 认账。
    try { if (push && !_already) push({ type: 'sentfile', file: pub, note: String(note || '') }); } catch {}
    out.push(pub);
  }
  return out;
}

/** Resolve a model-supplied path inside the workspace; refuse escapes. */
/**
 * 把路径定位到真实位置，并检查越界。
 *
 * 【谁可以越界】
 * 只有「小鲸在场」那一次可以（CTX.fullAccess）。
 * 我自己跑的时候，照旧只能在工作区里 ——
 * 不是不信任自己，是这个位置出错代价太大：主人的东西只有一份。
 *
 * 为什么用标记不用参数：工具参数是模型自己填的，不能信；
 * 标记是这边代码设的，模型碰不到。
 */
/**
 * 【・state 禁区】—— 2026-10-27 新增
 *
 * 「长期记忆」关掉时，记忆本就在 .state 里。
 * 光不注入还不够：她 list_dir 翻一遍就看见了，read_file 再一读就全拿到了。
 * 所以这里钉一道死规矩：开关关着就不许碰「记忆本那几份文件」。
 * 不是整个 .state —— 一刀切会把会话、清单、便签、信箱全锁死，那是把自己关小黑屋。
 *
 * 为什么不是一直禁：开着的时候她自己翻本子是正常需求（主人要求过「我要能看到她记了什么」）。
 */
function stateBlocked(abs) {
  try {
    /**
     * 【2026-10-28 改了口径：关掉 ≠ 看不见，关掉 = 只读】
     *
     * 主人原话：「改成关掉长期记忆功能后，只能看记忆本，也就是只允许只读，不能写」
     *
     * 原来这里是「关着一律拦死，读也拦」——理由写得很足（怕她顺着路径翻本子）。
     * 但那条理由是替主人拿的主意：他要的是「关掉之后她还能翻自己记过什么，
     * 只是不再往里面添」。拦死读，等于把人关在门外还说自己是在保护她。
     *
     * 所以现在分成两种：
     *   · memoryCanRead(abs)  —— 关着也放行，只认读类工具
     *   · memoryCanWrite(abs) —— 关着一律拒绝
     *
     * 只锁「记忆本那几份」，不是把整个 .state 关禁闭：
     *   · memory/                会话本子（一个会话一份）
     *   · my-memory*.md          我自己的本子（含 .bak）
     *   · whale-memory*.md       小鲸的本子（含归档）
     *   · whale-reset-backup-开头的目录   她本子的整本备份（备份里也是本子内容）
     * 其余照常，一个都不拦。
     */
    /* 【2026-11-27 修·三套正则收成一套】路径判定统一走 harness/memory-paths.mjs。
     * 原来这里只认 basename 是 my-memory*.md，**分人设的本子**（.state/my-memory/<哈希>.md）
     * 一条都不匹配 → 「关掉记忆 = 只读」在那些本子上是开着的（只读模式 write_file 能整本覆盖）。 */
    return isMemoryBookPath(abs, config.dataDir);
  } catch { return false; }
}

/**
 * 这条路要动记忆本、而长期记忆是关着的吗？
 *
 * 只读的手放行（read_file / list_dir），动手的一律拒绝（write / edit / run_command …）。
 * 判据是「这个工具读不读盘」，不是名字里带不带 write ——
 * run_command 一个字都不叫 write，一行 `Set-Content` 就能把本子覆盖掉。
 */
function memoryLocked(abs) {
  try {
    /* 【2026-11-10 按会话】记忆关没关改成问「这个会话」（三级回退）。
     * 这里没有 sessionId 参数，但工具执行时 runTool 已经把会话塞进 CTX，
     * currentSessionId() 拿得到 —— 不用为了这一行改一串函数签名。 */
    if (featureOnFor(currentSessionId(), 'memory') !== false) return false; // 开着：随便
    return stateBlocked(abs);
  } catch { return false; }
}

/**
 * 把路径收进「这个会话能碰的范围」里，碰不到就抛。
 *
 * 【为什么导出】它不是给界面调的 API，只是端到端测试要能**直接**验
 * 「开了管理员 = 放行 / 没开 = 拦住」这条规矩。真正的调用方都在本文件里。
 * 中间那道 memoryLocked 谁都不例外，位置别动。
 */
/**
 * 这个路径是不是「程序维护的会话记忆本」（.state/memory/<sid>.md）。
 *
 * 只看形状、不碰文件系统：write_file 要在动手之前就拦住它。
 */
function isSessionMemoryBook(abs) {
  const s = String(abs || '').replace(/\\/g, '/');
  return isMemoryBookPath(abs, config.dataDir);
}

export function safePath(p, { tool = '' } = {}) {
  let abs = isAbsolute(p) ? resolve(p) : resolve(ROOT(), p);
  if (!abs) throw new Error(`路径不对：${p}`);
  /**
   * 【2026-11-29 修·P0：占位里写的 `.state/...` 相对路径读不到】
   *
   * 压缩存档的占位行故意只写 `.state/slim/<sid>/xxx.txt`（不把本机用户名/盘符带进上下文），
   * 但下面的相对路径解析是**按工作区**来的，会拼成 `<dataDir>/workspace/.state/...` ——
   * 多一层 `workspace`，文件根本不在那儿。也就是说只要占位里写的是相对路径，
   * 「要原文用 read_file 读它」就是一句做不到的承诺。
   * （这条路径的形状由 compact-core 的 slimNote 决定：它历史上改过一次，
   *  新格式写相对路径。真实历史里目前全是老格式的绝对路径，所以还没大面积发作 ——
   *  但代码已经是这个形状了，一旦再压缩就全是死指针。门禁 check-slim-pointer-readable 钉死它。）
   *
   * 口径跟 compact-core 判「指针死没死」时完全一致：`.state/` 开头 → 相对 dataDir。
   * 放在最前面（早于工作区、早于共享区回退），因为它是个**确定的字面量前缀**，
   * 不该跟「本会话有没有这个相对文件」去猜。
   * 只对**只读工具**生效 —— 写口子绝不因为一个相对路径就改到数据目录里去。
   */
  if (!isAbsolute(p) && READ_ONLY_TOOLS.has(tool) && isStateRelativeLiteral(p)) {
    const mapped = resolve(join(config.dataDir, String(p)));
    if (isStateArchiveFile(mapped)) abs = mapped;
  }
  /**
   * 【2026-11-18 加·相对路径的「老文件」回退】
   *
   * 工作区按会话分之后，相对路径默认落在 `sessions/<sid>/`。可主人的旧文件
   * 全都还在共享区（根目录）—— 老会话里她写 `read_file('dump/logs/x.out')`，
   * 按新规矩会找 `sessions/<sid>/dump/logs/x.out`，找不到就报「文件不存在」，
   * 看上去跟「文件被删了」一模一样。
   *
   * 所以：**只读**工具用相对路径时，本会话目录下没有、共享区里有的，就用共享区那份。
   * 写工具绝不回退 —— 否则她改一个同名文件会把共享区的旧件盖掉，
   * 那才是真的丢东西。新写的一律进自己会话目录。
   */
  if (!isAbsolute(p) && READ_ONLY_TOOLS.has(tool)) {
    try {
      const shared = resolve(sharedWorkspace(), p);
      const mine = abs;
      if (mine !== shared && !existsSync(mine) && existsSync(shared)) abs = shared;
    } catch { /* 回退失败就按原路径来，别把这一轮卡死 */ }
  }
  /**
   * 长期记忆关着时，记忆本**只读**：
   *   · 读类工具（read_file / list_dir）照常放行 —— 主人要的就是「还能看」
   *   · 其余一律拒绝（含全盘权限那一次，她也不能替主人改本子）
   * 位置放在 fullAccess 之前：一关就该把所有人挡在外面，谁都不例外。
   */
  if (memoryLocked(abs) && !READ_ONLY_TOOLS.has(tool)) {
    throw new Error(BLOCKED_HINT + ': ' + p);
  }
  /**
   * 【管理员权限】—— 2026-11-01
   *
   * 主人按了那个开关（按会话存，见 admin-mode.mjs），这个会话里就不再被关在工作区。
   * 位置放在 memoryLocked **之后**：记忆本那道闸谁都不例外，
   * 开了管理员也不能替主人改本子（主人原话：关掉记忆＝只读，这条比权限更硬）。
   *
   * 两个来源：
   *   · CTX.adminMode —— 每轮开跑时由 agent.mjs 按会话读进来的
   *   · CTX.fullAccess —— 小鲸跑那一趟的临时放行（runSubagent 用）
   */
  /*
   * 【2026-11-06 修·管理员权限忽有忽无】
   *
   * 原来是只看 CTX.adminMode 这个缓存值。可 CTX 是模块级单例，
   * setToolContext 谁都能覆盖它 —— 跑一个别的会话（比如测试脚本建的临时会话）
   * 就把当前会话的 true 冲成 false，正在说话的这位当场被关回工作区。
   *
   * 现在改成：以 CTX.sessionId 现查一遍盘上那张表为准，缓存只当兜底。
   * 每次多读一次小 json，这个代价换「权限不会中途变卦」值得。
   */
  if (toolAdminOn() || ctxNow().fullAccess === true) return abs;
  const normalizedPath = resolve(abs);
  const parsedPath = parse(normalizedPath);
  let cursor = parsedPath.root;
  const parts = normalizedPath.slice(parsedPath.root.length).split(/[\\/]+/);
  for (const part of parts) {
    if (!part || part === '.') continue;
    cursor = part === '..' ? dirname(cursor) : join(cursor, part);
    let entry;
    try {
      entry = lstatSync(cursor);
    } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) throw e;
    }
    if (entry && entry.isSymbolicLink()) {
      throw new Error(`symbolic links are not allowed: ${p}`);
    }
  }
  /**
   * 【本会话自己的记忆本子，放行】—— 2026-11
   *
   * 主人问「为什么 154 个本子里 153 个固定记忆是空的」，查出来的真因：
   * persona.mjs 的提示词明写着「直接用改文件那几个工具写这个会话的本子」，
   * 可工具这边一律抦的是下面那句「只能写工作区」——而本子在 %APPDATA% 里。
   * 于是她按提示去写，必定撞一壁 path outside workspace，只能不写了。
   * 提示词在一个劲儿地叫她写，手却被绑着 —— 这才是骨架一直空着的根。
   *
   * 只放行「本会话自己那一份」，不放其它会话的本子，也不放我自己的、小鲸的
   * （那几份各有各的工具：memory_add / memory_pin）—— 不给她一把能改别人记忆的钥匙。
   *
   * 上面 memoryLocked 那道在前面：长期记忆关着时也不能写这个本子，先被拦。
   */
  if (isOwnSessionMemory(abs)) return abs;
  /**
   * 【落盘的工具输出，读得到】—— 2026-11-05
   *
   * runTool 出口那道闸门会把超长的工具输出落盘到 %APPDATA%/.../.state/tool-out/<sid>/，
   * 然后只把「头 + 尾 + 路径」给模型。可那边在 dataDir 里、不在工作区 ——
   * 不放行的话，模型拿着路径一 read_file 就是 path outside workspace，
   * 那句「要全文就去读这个文件」就成了空头支票（这正是我批评过小鱼Agent 的那种谎话）。
   *
   * 只放行**读类工具**：那目录里的东西是我的落盘产物，模型能看，但不该往里写。
   */
  if (READ_ONLY_TOOLS.has(tool) && isToolOutFile(abs)) return abs;
  /**
   * 【2026-11-29 补·slim / folded 也放行】tool-out 那条只管 tool-out 一个目录，
   * 而占位指针绝大多数指向 `slim`（工具输出瘦身原文），一部分指向 `folded`（折叠存档）。
   * 上面已经把 `.state/slim/...` 这种相对路径重映射到 dataDir，这里负责**放行**，
   * 两处判据都用 isStateArchiveFile —— 白名单只有 slim / folded / tool-out 三个子目录，
   * `models.json`（带 apiKey）、`plan/` 这些一概不在里面。
   */
  if (READ_ONLY_TOOLS.has(tool) && isStateArchiveFile(abs)) return abs;
  /**
   * 【2026-11-18 改·工作区按会话分之后，放行范围是两块】
   *
   *   ① 这个会话自己的目录（相对路径默认落这儿）
   *   ② **共享区**（老的全局 workspace）—— 旧文件全在这儿，不放行就等于「文件没了」
   *
   * 为什么不放行「别的会话的目录」：那才是分区的意义。她换会话干活时，
   * 不该顺手翻到另一个会话的草稿。真要看，主人开管理员权限就行。
   */
  const inside = (base) => {
    const r = relative(base, abs);
    return !r.startsWith('..') && !isAbsolute(r);
  };
  const wsNow = ROOT();
  const shared = sharedWorkspace();
  if (inside(wsNow)) return abs;                       // ① 自己的目录
  if (wsNow !== shared && inside(shared)) {
    /* ② 共享区 —— 但要挡掉 `sessions/<别人>/` 那一层 */
    const rel = relative(shared, abs).replace(/\\/g, '/');
    const other = /^sessions\/[^/]+(\/|$)/.test(rel);
    if (!other) return abs;
  }
  /* 不在工作区，但落在这台机器的开发仓库里 → 放行（见上面 DEV_REPO 的说明） */
  if (DEV_REPO) {
    const r2 = relative(DEV_REPO, abs);
    if (!r2.startsWith('..') && !isAbsolute(r2)) return abs;
  }
  throw new Error(`path outside workspace is not allowed: ${p}`);
}

/**
 * 只读的手。长期记忆关着时，只有这几种碰得到记忆本。
 *
 * 【为什么按工具名白名单，不按「看起来像不像读」】
 * 猜会猜错：grep 读文件，但它的参数能当正则使、也能顺着目录一路翻，
 * 哪天实现一换就成了写口子。宁可白名单短一点：看不全，但不能偷偷写。
 */
/**
 * 这个路径是不是「当前这个会话自己的记忆本子」。
 *
 * 只认 .state/memory/<本会话 id>.md 这一个形状。别的会话的本子、my-memory、whale-memory 都不算。
 * 取 sessionId 用 ctxNow()（而不是直接读 CTX）——并发跑两个会话时各认各的。
 */
function isOwnSessionMemory(abs) {
  try {
    const sid = String(ctxNow()?.sessionId || "");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(sid)) return false;
    const want = join(config.dataDir, ".state", "memory", sid + ".md");
    return resolve(abs) === resolve(want);
  } catch { return false; }
}

const READ_ONLY_TOOLS = new Set(['read_file', 'list_dir', 'search_files']);

/**
 * 这个路径是不是「工具输出落盘目录」里的东西。
 *
 * 只认 <dataDir>/.state/tool-out/ 底下，别处一概不算 —— 白名单越短越安全。
 */
function isToolOutFile(abs) {
  try {
    const root = resolve(join(config.dataDir, ".state", "tool-out"));
    const rel = relative(root, resolve(abs));
    return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
  } catch { return false; }
}

/**
 * 这个路径是不是「压缩存档目录」里的东西 —— slim / folded / tool-out。
 *
 * 【为什么要这道，2026-11-29 严检抓到的 P0】
 *
 * 压缩留下的占位行写的是**相对路径**：
 *     [已瘦身·仅留指针 281 字，整份 .state/slim/smvwf26l5ap3c/0038-tool-...txt]
 * 这是故意的（不把本机用户名、盘符写进上下文 —— 那段注释见 compact-core 的 slimNote）。
 *
 * 可 `safePath` 把相对路径解析到 **工作区**（`sessions/<sid>/` 或共享区），
 * 于是 `.state/slim/x/0007-tool.txt` 会变成
 *     <dataDir>/workspace/.state/slim/x/0007-tool.txt
 * —— 凭空多了一层 `workspace`，必 ENOENT。也就是说「要原文用 read_file 读它」
 * 这句话，对**每一条**相对路径占位都是做不到的承诺。
 * （2026-11-29 复核：真实历史里目前还是老格式的绝对路径，相对路径占位尚未大面积产生；
 *  但 slimNote 现在的实现已经改成写相对路径了，这条命必须补在它发作之前。）
 *
 * 修法与 tool-out 那道同源，但**白名单必须更窄**：
 * `.state` 底下躺着 `models.json`（带 apiKey）、`plan/`、`sessions 备份` 等一堆东西，
 * 整个 `.state` 放行等于把密钥递到模型手上。这里只认三个**纯衍生存档目录**，
 * 而且是**只读工具专用**（调用点在下面跟 isToolOutFile 挨着）。
 */
function isStateArchiveFile(abs) {
  try {
    for (const sub of ["slim", "folded", "tool-out"]) {
      const root = resolve(join(config.dataDir, ".state", sub));
      const rel = relative(root, resolve(abs));
      if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return true;
    }
    return false;
  } catch { return false; }
}

/** `.state/` 开头的相对路径，按 dataDir 解析 —— 跟 compact-core 判指针存活时的口径对齐 */
function isStateRelativeLiteral(p) {
  return /^\.state[\\/]/.test(String(p || ""));
}

/**
 * 命令里点到记忆本了吗？—— 给 run_command 兜的那一道。
 *
 * 【为什么非要单独兜这一道】
 * 2026-10-28 真跑测出来的漏口：`run_command` 根本没有路径参数，
 * 它压根不走 safePath —— 前面几道闸它一个都碰不上。
 * 一行
 *     Set-Content -LiteralPath '...\my-memory.md' -Value '...'
 * 就把整本盖掉了。测试里跑成了，然后当场用原文救回来。
 *
 * 【怎么判】
 * 命令是一整段字符串，猜不了它的语义，只能看「有没有提到那几个文件名」。
 * 认死三类名字（含无扩展名、含带日期/编号的变体）：
 *   · my-memory*.md / whale-memory*.md / whale-memory-archive*.md
 *   · .state/memory/ 或 .state\memory\ 底下那一堆会话本子
 *   · whale-reset-backup- 开头的备份目录
 *
 * 【为什么宁可误杀】
 * 关着的时候她本来就不该在工作区里跑跟记忆本有关的命令。
 * 误杀一次她最多重试，漏放一次本子就没了 —— 主人的东西只有一份。
 */
function commandTouchesMemory(command) {
  try {
    if (featureOnFor(currentSessionId(), 'memory') !== false) return false; // 开着：随便
    const s = String(command ?? '');
    if (!s) return false;
    /* 【2026-11-27 修·同上】命令侧也走同一份判定（含分人设目录）。 */
    return commandMentionsMemory(s);
    return false;
  } catch {
    return false;
  }
}

/*
 * 一段输出太长时的第一道截断（工具自己用）。
 *
 * 【2026-11-05 修】原来是 `s.slice(0, LIMIT)` —— 只砍尾巴。
 * 可整台机器上最该看全的恰恰是尾巴：node 的 `Error: ... at ...`、
 * python 的 Traceback、编译器最后那句 `2 errors`，全在末尾。
 * 砍头只是丢背景，砍尾等于把结论扔掉。实测 30000 字的命令输出被砍成
 * 20000 字之后，`echo` 在最后一行的那句标记直接没了。
 *   → 改成「头 16000 + 尾 4000」，总长仍在 LIMIT 之内。
 */
function clip(s) {
  if (s.length <= LIMIT) return s;
  const headLen = LIMIT - 4000;
  const head = s.slice(0, headLen);
  const tail = s.slice(-4000);
  const cut = s.length - headLen - 4000;
  return `${head}\n...[中间省略 ${cut} 字，尾巴留着（报错通常在这）]...\n${tail}`;
}

async function readTextPage(path, offset, limit, signal) {
  if ((await stat(path)).size <= 2 * 1024 * 1024) {
    const text = await readFile(path, { encoding: 'utf8', signal });
    const part = text.slice(offset, limit ? offset + limit : undefined);
    /* 【1.1.41】这一页第一行对应全文的第几行（Claude Code 风格行号用） */
    let lineStart = 1;
    if (offset > 0) { const pre = text.slice(0, Math.min(offset, text.length)); for (let i = 0; i < pre.length; i++) if (pre.charCodeAt(i) === 10) lineStart++; }
    return { total: text.length, length: part.length, content: clip(part), lineStart };
  }

  // Count decoded UTF-16 units, including across UTF-8 chunk boundaries.
  let total = 0;
  let length = 0;
  let head = '';
  let tail = '';
  let nlBefore = 0;
  const end = limit ? offset + limit : Infinity;
  for await (const chunk of createReadStream(path, { encoding: 'utf8', signal })) {
    const chunkEnd = total + chunk.length;
    /* 统计 offset 之前有多少个换行（跨块的半个字不会影响 \n 计数） */
    if (total < offset) {
      const pre = chunk.slice(0, Math.max(0, Math.min(chunk.length, offset - total)));
      for (let i = 0; i < pre.length; i++) if (pre.charCodeAt(i) === 10) nlBefore++;
    }
    if (chunkEnd > offset && total < end) {
      const part = chunk.slice(Math.max(0, offset - total), end - total);
      length += part.length;
      const take = Math.max(0, LIMIT - 4000 - head.length);
      head += part.slice(0, take);
      if (take < part.length) tail = (tail + part.slice(take)).slice(-4000);
    }
    total = chunkEnd;
  }
  const content = length <= LIMIT
    ? head + tail
    : `${head}\n...[中间省略 ${length - LIMIT} 字，尾巴留着（报错通常在这）]...\n${tail}`;
  return { total, length, content, lineStart: nlBefore + 1 };
}

/**
 * 【2026-12-27 加·按行读】给 read_file 的 start_line 用：一趟流式扫完，顺手把
 * 「从第几行到第几行」那一段截出来，字符数夹到 READ_PAGE_MAX。
 *
 * 之前只有字符 offset —— 模型在源码里看到的行号（3148）被当字符 offset 传进来，
 * 读回来的是第 64 行的一截乱字（见【鲸鱼娘建模鱼】那次，全程被迫改用
 * run_command 的 Get-Content 切片打转）。有了按行入口，定位到行就直接按行读。
 *
 * 返回形状对齐 readTextPage 外加 startChar/totalLines：
 *   total      全文字符数（流式扫完得到，跟字符模式同口径）
 *   length     这段实际截到的字符数
 *   content    这段原文
 *   lineStart  请求的行号（1 开始）
 *   startChar  这段第一字符在全文的字符位置（-1 = 起始行已过了末尾）
 *   totalLines 全文总行数（粗口径：换行数 + 1，末尾换行会多算一行，无伤大雅）
 */
async function readTextPageByLines(path, startLine, lineLimit, signal) {
  const wantStart = Math.max(1, Math.floor(Number(startLine) || 1));
  const wantLines = Math.max(1, Math.floor(Number(lineLimit) || 0) || 200);
  const wantEnd = wantStart + wantLines - 1;
  let total = 0;
  let line = 1;
  let startChar = -1;
  let content = '';
  let done = false;
  for await (const chunk of createReadStream(path, { encoding: 'utf8', signal })) {
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];
      if (startChar < 0 && line === wantStart) startChar = total;
      if (startChar >= 0 && !done && line >= wantStart && line <= wantEnd && content.length < READ_PAGE_MAX) {
        content += ch;
      }
      total++;
      if (ch === '\n') {
        if (line === wantEnd) done = true;
        line++;
      }
    }
  }
  return {
    total,
    length: content.length,
    content,
    lineStart: wantStart,
    startChar,
    totalLines: line,
  };
}

export const tools = [
  {
    name: 'read_file',
    description:
      '读一个文件。文本给内容（带行号）；图片（png/jpg/jpeg/gif/webp/bmp）会真的把图给你看；目录会列出里面有什么；二进制会明说不是文本。工作区相对路径或主人机器上的绝对路径都行（带中文、空格也没问题）。单次最多返回 ' + READ_PAGE_MAX + ' 字，没读完时页脚会写明用 offset 还是 start_line 继续读。只有真需要后面那段时才接着读，别为了看全反复读。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '工作区里的相对路径' },
        offset: { type: 'number', description: '从第几个字符开始读（0 开始）——是字符不是行号！定位到行时请用 start_line' },
        limit: { type: 'number', description: '这次读多少个字符，默认读到尾，最多 200000' },
        start_line: { type: 'number', description: '从第几行开始读（1 开始）——按行读时用这个，别拿行号当 offset 传' },
        line_limit: { type: 'number', description: '按行读时读多少行，默认 200 行' },
      },
      required: ['path'],
    },
    async run({ path, offset, limit, start_line, line_limit }) {
      const abs = safePath(path, { tool: 'read_file' });
      /* 看图·2026-10-31 图片走另一条路。
       * agent.mjs 认的格式是 { text, images: [路径...] } —— 它拿到路径会现读现编码，
       * 把图拼成 image_url 段喂给模型。这样才是真的「看见」，
       * 而不是像以前那样 readFile(path,'utf8') 读出一屏乱码。 */
      if (isImagePath(abs)) {
        const img = readImageDataUrl(abs);   // 先试着读一次，读不了要当场说清楚
        const kb = Math.round((img.size || 0) / 1024);
        /* 【2026-12-20 修】read_file 读大图也走缩小一档再进上下文（同 read_image）。
         * 原来只有 read_image 缩，read_file 拿原图直接塞 —— 大图超过当轮放行阈值，
         * stripImages 又把它落盘成文字，模型照样看不见。 */
        let small = null;
        try { small = await shrinkImageForContext(abs); } catch { small = null; }
        if (small) {
          return {
            text: '[这是一张图片] ' + path + '（' + img.mime + '，' + kb + ' KB）—— 原图太大进不了上下文，已缩成 ' + small.width + '×' + small.height + ' 的小图给你看（要看原图细节，就再看原文件）。',
            images: [small.path],
          };
        }
        return {
          text: '[这是一张图片] ' + path + '（' + img.mime + '，' + kb + ' KB）—— 图已经直接给你了，看就行，别去猜。',
          images: [abs],
        };
      }
      const off = Math.max(0, Math.floor(Number(offset) || 0));
      const limRaw = Math.floor(Number(limit) || 0);
      /* 【1.1.41 加·Claude Code 风格入口体检】目录 / 二进制 / 空文件：
       * 以前目录会报 EISDIR 这种英文错、二进制会吐乱码。现在给能读懂的人话。 */
      try {
        const _st = await stat(abs);
        if (_st.isDirectory()) {
          const _ents = await readdir(abs, { withFileTypes: true });
          const _names = _ents.slice(0, 200).map((e) => (e.isDirectory() ? e.name + '/' : e.name));
          return '[目录] ' + path + '（共 ' + _ents.length + ' 项'
            + (_ents.length > 200 ? '，只列前 200 项' : '') + '）\n' + _names.join('  ')
            + '\n\n（要看单个文件用 read_file，要按名字找用 find_files / search_files，也可以用 list_dir 列得更细）';
        }
        if (_st.isFile()) {
          if (_st.size === 0) return '[空文件] ' + path + ' —— 0 字节，里面什么都没有。';
          if (_st.size <= 2 * 1024 * 1024) {
            const _fh = await fsOpen(abs, 'r');
            try {
              const _buf = Buffer.alloc(Math.min(4096, _st.size));
              await _fh.read(_buf, 0, _buf.length, 0);
              if (looksBinary(path, _buf)) {
                return '[二进制文件，不是文本] ' + path + '（' + _st.size + ' 字节）—— 不按文本读，免得给你一堆乱码。'
                  + '如果是图片用 read_file 本来会直接给你看；别的格式用专门的工具（如 video_probe / make_* / run_command）。';
              }
            } finally { await _fh.close(); }
          }
        }
      } catch (e) {
        if (e && e.code === 'EISDIR') return '[目录] ' + path + ' —— 要列目录请用 list_dir。';
      }
      /* 【2026-12-27 加·按行读入口】给了 start_line 就按行读，忽略字符 offset/limit。
       * 病根：模型把源码行号（3148）当字符 offset 传，读回来全是错位的半截话
       * （【鲸鱼娘建模鱼】实测），然后被迫改用 run_command 一截截抠源码打转。 */
      const _wantLine = Math.floor(Number(start_line) || 0);
      if (_wantLine > 0) {
        const _sig = ctxNow().signal || undefined;
        const _lp = await readTextPageByLines(abs, _wantLine, line_limit, _sig);
        if (_lp.startChar < 0) {
          return `[第 ${_lp.lineStart} 行 / 全文共 ${_lp.totalLines} 行] 已经超过末尾了（不用再往后读了，全文 ${_lp.total} 字）。`;
        }
        const _lend = _lp.startChar + _lp.length;
        const _lfmt = formatReadPage(_lp.content, _lp.lineStart || 1);
        let _lprog = '';
        try {
          const _lsid = ctxNow()?.sessionId || '';
          noteReadRange(_lsid, path, _lp.startChar, _lend, _lp.total);
          _lprog = progressHint(_lsid, path, _lp.total).text;
        } catch { _lprog = ''; }
        const _lprogBlock = _lprog ? '\n\n' + _lprog : '';
        const _lcut = _lfmt.truncatedLines ? '\n（有 ' + _lfmt.truncatedLines + ' 行太长，已截到每行前 ' + READ_LINE_MAX + ' 字）' : '';
        const _lhead = `[第 ${_lp.startChar}~${_lend} 字 / 全文共 ${_lp.total} 字 · 第 ${_lfmt.startLine}~${_lfmt.endLine} 行]\n`;
        const _nextLine = _lfmt.endLine + 1;
        if (_lp.total > _lend) {
          return `${_lhead}${_lfmt.text}${_lcut}\n\n……后面还有 ${_lp.total - _lend} 字，用 offset=${_lend}（字符）或 start_line=${_nextLine}（从第 ${_nextLine} 行起）继续读${_lprogBlock}`;
        }
        return `${_lhead}${_lfmt.text}${_lcut}${_lprogBlock}`;
      }
      /* 【1.1.33 修】单页夹到 READ_PAGE_MAX：既不再被 clipToolResult 砍成头尾，
       * 也让页脚给的 offset 就是下一段真正没看过的起点（见 READ_PAGE_MAX 注释）。 */
      const lim = limRaw > 0 ? Math.min(limRaw, READ_PAGE_MAX) : READ_PAGE_MAX;
      const page = await readTextPage(abs, off, lim, ctxNow().signal || undefined);
      if (off > 0 && off >= page.total) {
        return `[第 ${off} 字 / 全文共 ${page.total} 字] 已经超过末尾了（不用再往后读了）。`;
      }
      const end = off + page.length;
      /* 【1.1.41 Claude Code 风格】带行号输出：`     1→内容`。行号从这一段第一行在全文的
       * 真实行号开始（readTextPage 算了 lineStart）。超长单行截到 READ_LINE_MAX 字。 */
      const _fmt = formatReadPage(page.content, page.lineStart || 1);
      const head = `[第 ${off}~${end} 字 / 全文共 ${page.total} 字 · 第 ${_fmt.startLine}~${_fmt.endLine} 行]\n`;
      /**
       * 【2026-12-27 加·每页都告诉她「这个文件读到哪了」】
       *
       * 病根见 read-track.mjs 顶部（smwcwq8lbz3ly 第 525 步起连续 12 次乱序重读
       * 同一个 9000 字文件）。她那 12 次的 offset 全是瞎猜的，因为她看不到
       * 自己读到哪 —— 页眉连同内容一起被 L2 瘦身压成了 73 字占位行。
       *
       * 这里现算一句进度，附在页脚。它落在**最新一条工具结果**里，
       * 不会被瘦身擦掉（瘦身只动旧的），所以下一轮她一定看得见。
       *
       * 【记账必须先于提示】原来记账写在 runTool 外层（读完之后），
       * 于是第一页的进度里永远不含刚刚读的这段 —— 首次读一个大文件时
       * 提示是空的，她第一眼看不到「总共多长、还差多少」，正是最该说的时候。
       * 现在先记这一页，再算提示。
       */
      let _prog = '';
      try {
        const _sid = ctxNow()?.sessionId || '';
        noteReadRange(_sid, path, off, end, page.total);
        _prog = progressHint(_sid, path, page.total).text;
      } catch { _prog = ''; }
      const _progBlock = _prog ? '\n\n' + _prog : '';
      /* 【1.1.41】全文都在这一页（没被截）也照样带行号 —— Claude Code 的 Read 就是这样 */
      const _cutNote = _fmt.truncatedLines ? '\n（有 ' + _fmt.truncatedLines + ' 行太长，已截到每行前 ' + READ_LINE_MAX + ' 字）' : '';
      if (page.total > end) {
        /* 【2026-12-27 加·页脚同时给行号锚点】她顺着行号续读不用再算字符 offset。 */
        return `${head}${_fmt.text}${_cutNote}\n\n……后面还有 ${page.total - end} 字，用 offset=${end}（字符）或 start_line=${_fmt.endLine + 1}（从第 ${_fmt.endLine + 1} 行起）继续读${_progBlock}`;
      }
      if (off > 0 || limRaw > 0) return `${head}${_fmt.text}${_cutNote}${_progBlock}`;
      return _fmt.text + _cutNote;
    },
  },
  {
    name: 'write_file',
    description:
      '新建或整个覆盖一个文本文件（代码、报告、配置、笔记都行）。要改已有文件的一小段，先 read_file 再整份写回去；父目录不存在会自动建。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    },
    async run({ path, content }) {
      const abs = safePath(path, { tool: 'write_file' });
      /**
       * 【2026-11-16 加·会话记忆本不归 write_file 管】
       *
       * 现场：修理鱼 12:31~12:43 把 .state/memory/<sid>.md 整份覆盖写了 6 遍，
       * 骨架（固定记忆/滚动摘要）被冲掉，只留下一段段【压缩记忆】。
       * 她以为「压缩记忆 = 往本子里写文件」，于是一遍遍重写、一遍遍以为没成功。
       *
       * 本子由程序维护（appendDigest），整份覆盖会毁掉固定记忆区。
       * 要写压缩记忆：直接在回复里写【压缩记忆·seg-xxx】，程序会自己收进本子。
       */
      if (isSessionMemoryBook(abs)) {
        return '没写：' + path + ' 是程序维护的会话工作本（固定记忆 + 滚动摘要都在里面），'
          + '整份覆盖会把它清空。要写压缩记忆就把【压缩记忆·seg-xxx】直接写在回复里，程序会收进本子；要改工作本里某一句就用 workbook_note 工具，程序只改那一行，不会把整本冲掉。';
      }
      /**
       * 【2026-11-27 恢复·P1-2】覆盖前对账：读过、且读完之后被外部改过 → **照写，但明说一句**。
       * 为什么不拦：主人的正常用法就是「读一下再整份写回」，加硬前置会挡掉它；
       * 真正要防的是「无声盖掉别人的改动」—— 那就让模型/人看见这一句。
       * 从没读过的新建/整份重写不提示（那是正常用法，不该被打扰）。
       */
      let _verHint = '';
      try {
        const _seen = lastReadStat(ctxNow()?.sessionId || '', path);
        if (_seen && existsSync(abs)) {
          const _st = await stat(abs);
          const _sawMtime = Number(_seen.mtimeMs);
          const _changed = (Number.isFinite(_sawMtime) ? _st.mtimeMs !== _sawMtime : false)
            || (Number(_seen.size) >= 0 && _st.size !== Number(_seen.size));
          if (_changed) {
            _verHint = '\n⚠️ 这个文件在你上次读之后被改过（可能别处也在改它），本次是直接覆盖。';
          }
        }
      } catch { /* 对账失败就不提示，绝不影响这次写入 */ }
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, content, 'utf8');
      return `wrote ${content.length} chars to ${path}` + _verHint;
    },
  },
  {
    name: 'list_dir',
    description:
      '看一个目录里有什么文件和子目录，带大小和修改时间。不知道文件在哪、要找刚下载的东西，就先列一下。',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: '目录；「.」表示工作区根' } },
      required: ['path'],
    },
    async run({ path }) {
      /**
       * 【2026-11-18 改·「.」要看得见老文件】
       *
       * 相对路径默认落进 `sessions/<sid>/`，可主人问「工作区里有什么」时，
       * 想看的往往是**根目录**（他的素材、旧 dump 都在那儿）。
       * 只列会话目录会让她回一句「这里是空的」—— 明明有一屋子东西。
       *
       * 所以：列「.」时，会话目录里有的照列，另外把共享区根上的东西也带上，
       * 标一句「（共享区）」分清楚。会话目录里已有同名项就不重复列。
       * 显式给了子路径（比如 `dump/logs`）就按 safePath 那套走，不做合并。
       */
      const NL = String.fromCharCode(10);
      const isRoot = !path || String(path).trim() === '.' || String(path).trim() === './';
      const abs = safePath(path || '.', { tool: 'list_dir' });
      const rowsOf = async (dir, mark) => {
        const entries = await readdir(dir, { withFileTypes: true });
        return Promise.all(entries.map(async (e) => {
          if (e.isDirectory()) return `${e.name}/` + mark;
          try {
            const s = await stat(resolve(dir, e.name));
            return `${e.name} (${s.size}B)` + mark;
          } catch {
            return e.name + mark;
          }
        }));
      };
      if (isRoot) {
        const shared = sharedWorkspace();
        const mine = abs;
        const a = await rowsOf(mine, '');
        if (mine !== shared && existsSync(shared)) {
          const seen = new Set(a.map((x) => String(x).replace(/\s*\(.*$/, '').replace(/\/$/, '')));
          const b = (await rowsOf(shared, ' （共享区）'))
            .filter((x) => !seen.has(String(x).replace(/\s*\(.*$/, '').replace(/\/$/, '')))
            /* 不把 `sessions/` 列出来：那是所有会话目录的父目录，列出来等于邀请她往里翻 */
            .filter((x) => !String(x).startsWith('sessions/'));
          return [...a, ...b].sort().join(NL) || '(empty)';
        }
        return a.sort().join(NL) || '(empty)';
      }
      const entries = await readdir(abs, { withFileTypes: true });
      const rows = await Promise.all(
        entries.map(async (e) => {
          if (e.isDirectory()) return `${e.name}/`;
          try {
            const s = await stat(resolve(abs, e.name));
            return `${e.name} (${s.size}B)`;
          } catch {
            return e.name;
          }
        }),
      );
      return rows.sort().join('\n') || '(empty)';
    },
  },
  {
    name: 'search_files',
    description:
      '在文件里搜文字或正则，直接给「文件路径:行号:那一行」。**找东西一律先用它，别现写 node -e 脚本去读文件。**'
      + '\n\n· 找某个函数/变量/字符串在哪儿：pattern 给词就行\n'
      + '· 只想搜某类文件：带 glob（例如 "*.mjs"、"src/**/*.js"）\n'
      + '· 结果默认最多 60 条，够定位就行；要更多就带 limit\n'
      + '· 自动跳过 node_modules / .git / dist / 二进制文件和超大文件\n'
      + '\n\n和 run_command 的分工：**搜用这个，跑用 run_command**。为了搜一个词去 node -e 读一遍全目录，是最慢的做法。',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: '要找的文字或正则（默认按正则解释）' },
        path: { type: 'string', description: '从哪个目录开始搜，默认工作区根' },
        glob: { type: 'string', description: '只搜匹配的文件，例如 *.mjs' },
        limit: { type: 'number', description: '最多返回几条，默认 60' },
        ignore_case: { type: 'boolean', description: '忽略大小写，默认 false' },
      },
      required: ['pattern'],
    },
    async run({ pattern, path, glob, limit, ignore_case }) {
      const root = safePath(path || '.', { tool: 'search_files' });
      const pat = String(pattern || '');
      if (!pat) return 'ERROR：pattern 是空的，要搜什么？';
      const cap = Math.max(1, Math.min(Math.floor(Number(limit) || 60), 400));
      let re;
      try {
        re = new RegExp(pat, ignore_case ? 'i' : '');
      } catch (e) {
        return 'ERROR：这个 pattern 不是合法正则（' + String((e && e.message) || e) + '）。要找纯文字的话，把 . * + ( ) [ ] 这些符号转义一下。';
      }
      /* 只认简单的 * 和 ? 通配，够用就行 —— 不值得为它引一个 glob 库 */
      const g = String(glob || '').trim();
      const gRe = g
        ? new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').split('**').join('\u0001').split('*').join('[^/]*').split('?').join('.').split('\u0001').join('.*') + '$')
        : null;
      const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.cache', 'playground', '.state', 'sandbox']);
      const BIN_RE = /\.(png|jpe?g|gif|webp|bmp|ico|zip|gz|rar|7z|exe|dll|pdf|mp3|mp4|wav|woff2?|ttf)$/i;
      const MAX_FILES = 4000;
      const MAX_BYTES = 1024 * 1024;
      const hits = [];
      let scanned = 0;
      let truncated = false;

      /*
       * 【2026-11-06 加·先收文件、按深浅排、最后才搜】
       *
       * 一开始是边走边搜，结果 sandbox/appsrc/src 里的副本排在前面把 cap 占满了，
       * 真正在用的 src/ 一条都没进。现在分两步：先列出可搜的文件（带层数），
       * 浅的排前面 —— 同名文件永远优先给「根上那份」。
       */
      const files = [];
      const walk = async (dir, depth) => {
        if (truncated || depth > 12) return;
        let ents;
        try {
          ents = await readdir(dir, { withFileTypes: true });
        } catch { return; }
        for (const e of ents) {
          const fp = resolve(dir, e.name);
          if (e.isDirectory()) {
            if (SKIP_DIR.has(e.name) || e.name.indexOf('.trash') === 0) continue;
            await walk(fp, depth + 1);
            continue;
          }
          if (!e.isFile() || BIN_RE.test(e.name)) continue;
          if (gRe) {
            const relp = relative(root, fp).split('\\').join('/');
            if (!gRe.test(e.name) && !gRe.test(relp)) continue;
          }
          if (++scanned > MAX_FILES) { truncated = true; return; }
          files.push({ fp, depth });
        }
      };

      const scanOne = async (fp) => {
        let s;
        try {
          const st = await stat(fp);
          if (st.size > MAX_BYTES) return;
          s = await readFile(fp, 'utf8');
        } catch { return; }
        if (s.indexOf('\u0000') >= 0) return;   // 二进制
        const ls = s.split(/\r?\n/);
        for (let i = 0; i < ls.length; i++) {
          if (hits.length >= cap) return;
          if (re.test(ls[i])) {
            const rel = relative(APP_ROOT, fp).split('\\').join('/') || fp;
            hits.push(rel + ':' + (i + 1) + ': ' + ls[i].trim().slice(0, 220));
          }
        }
      };

      try {
        const st0 = await stat(root).catch(() => null);
        if (st0 && st0.isFile()) {
          await scanOne(root);
        } else {
          await walk(root, 0);
          /* 深浅之外再给 sandbox/ 一份罚分：它是调试副本，不该抢在真代码前面 */
          const rank = (f) => {
            const relp = relative(root, f.fp).split(String.fromCharCode(92)).join(String.fromCharCode(47));
            let r = f.depth;
            if (relp.indexOf('sandbox/') === 0) r += 6;
            if (relp.indexOf('docs/') === 0) r += 2;
            return r;
          };
          files.sort((x, y) => rank(x) - rank(y));
          for (const f of files) {
            if (hits.length >= cap) break;
            await scanOne(f.fp);
          }
        }
      } catch (e) {
        return 'ERROR：搜不动（' + String((e && e.message) || e) + '）';
      }

      /**
       * 【2026-11-18 补·会话目录没搜到就去共享区再搜一遍】
       *
       * 默认根是这个会话自己的目录，可主人的老文件、老 dump 全在共享区根上。
       * 只搜会话目录的话，她说「没搜到」—— 其实东西就在隔壁那间屋。
       * 只在**一条都没搜到**时才补这一趟：有结果就不用翻两遍，省时间。
       */
      if (!hits.length) {
        const shared = sharedWorkspace();
        if (root !== shared && !isAbsolute(String(path || ''))) {
          try {
            const root2 = shared;
            const files2 = [];
            const walk2 = (dir, depth) => {
              if (truncated || depth > 12 || files2.length > MAX_FILES) return;
              let ents;
              try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
              for (const e of ents) {
                const fp = resolve(dir, e.name);
                if (e.isDirectory()) {
                  if (SKIP_DIR.has(e.name) || e.name.indexOf('.trash') === 0 || e.name === 'sessions') continue;
                  walk2(fp, depth + 1);
                  continue;
                }
                if (!e.isFile() || BIN_RE.test(e.name)) continue;
                if (gRe) {
                  const relp = relative(root2, fp).split(String.fromCharCode(92)).join('/');
                  if (!gRe.test(e.name) && !gRe.test(relp)) continue;
                }
                files2.push({ fp, depth });
              }
            };
            walk2(root2, 0);
            files2.sort((x, y) => x.depth - y.depth);
            for (const f of files2) {
              if (hits.length >= cap) break;
              let t;
              try {
                const st2 = await stat(f.fp);
                if (st2.size > MAX_BYTES) continue;
                t = await readFile(f.fp, 'utf8');
              } catch { continue; }
              if (t.indexOf(String.fromCharCode(0)) >= 0) continue;
              const ls = t.split(String.fromCharCode(10)).map((x) => x.split(String.fromCharCode(13)).join(''));
              for (let i = 0; i < ls.length && hits.length < cap; i++) {
                if (re.test(ls[i])) {
                  const rel = relative(root2, f.fp).split(String.fromCharCode(92)).join('/') || f.fp;
                  hits.push('（共享区）' + rel + ':' + (i + 1) + ': ' + ls[i].trim().slice(0, 220));
                }
              }
            }
          } catch { /* 补搜失败就当没搜到，别把这一轮弄挂 */ }
        }
      }

      if (!hits.length) return '没搜到「' + pat + '」。（换个词试试；或者文件在 node_modules / .git 里，那些我默认不搜。）';
      const tail = truncated ? '\n\n（文件太多，只翻了前 ' + MAX_FILES + ' 个。缩小 path 或加 glob 会更准。）' : '';
      return '搜到 ' + hits.length + ' 条：\n' + hits.join('\n') + tail;
    },
  },
  {
    name: 'run_command',
    description: (() => {
      const isMac = process.platform === 'darwin';
      const isWin = process.platform === 'win32';
      const shellNote = isMac
        ? 'macOS 上走 zsh/sh（标准 Unix 命令）'
        : isWin ? 'Windows 上是 PowerShell' : '类 Unix 系统走 /bin/sh';
      const joinNote = isWin
        ? '几件不相干的检查用 ; 串成**一条**命令（PowerShell 不认 &&），别分几次跑 —— 每一次工具调用都是一整趟模型往返。'
        : '几件不相干的检查可以 ; 串成**一条**命令，要前一步成功才继续就用 &&，别分几次跑 —— 每一次工具调用都是一整趟模型往返。';
      const example = isWin
        ? '例如：node scripts/check-a.mjs; node scripts/check-b.mjs; node scripts/check-c.mjs'
        : '例如：node scripts/check-a.mjs && node scripts/check-b.mjs && node scripts/check-c.mjs';
      return '在本机跑一条命令（' + shellNote + '，工作区当前目录）。装依赖、跑脚本、查环境全靠它，返回 stdout+stderr 合并结果。'
        + '\n\n' + joinNote
        + '\n' + example
        + '\n搜东西别用命令，用 search_files。';
    })(),
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        /**
         * 【2026-11-27 恢复·P1-6】让模型自己说一句「这条命令在干什么」，给工具卡当标题。
         * 为什么是**软必填**（不进 required）：走第三方中转时硬必填漏填一次就是 400 整轮断；
         * 前端拿不到就回落 niceCommand 的正则猜法，不会炸。
         */
        description: {
          type: 'string',
          description: '一句话说清这条命令在干什么（5~15 个字，显示在工具卡标题上）。例：「跑冒烟回归」「装依赖」。不填也能跑。',
        },
        /**
         * 【2026-11-06 加·超时可以自己定】
         *
         * 默认只给 120 秒 —— 而全量自检要跑 6~8 分钟。
         * 于是每次跑自检都在 120 秒被掐，日志里只留一句「signal SIGTERM」，
         * 她就当成「偶发失败」，反复重跑、反复困惑（【检查鱼】里最长一轮 513 秒）。
         * 现在能自己定：跑长活带个数就行。
         */
        timeout_ms: {
          type: 'number',
          description: '最多等多少毫秒。不传时：普通命令 120000（2 分钟），跑回归/全量自检/构建/打包这类长活自动给 720000（12 分钟）。跑「全量自检」这种心里没底的，直接传 900000（15 分钟上限）最省事。',
        },
        /** 默认 auto：简单命令走 cmd（快），带 $ / 引号 / 管道 / cmdlet 的自动回 PowerShell。 */
        /**
         * 【2026-11-11 mac 兼容（mac 侧原样）】选壳说明按平台给。
         * mac 上 pickShell 直接走 /bin/sh，hint 根本用不上 —— 写明「仅 Windows」，
         * 免得模型在 mac 上传 powershell 然后对着结果发懵。
         */
        shell_hint: {
          type: 'string',
          description: process.platform === 'win32'
            ? '选壳：auto（默认）/ cmd / powershell。拿不准就别填。'
            : '选壳参数仅 Windows 有效；本机自动用 sh，不用填。',
        },
      },
      required: ['command'],
    },
    /* 【2026-11-18 改·加 async】因为里面要 `await askApproval(...)` 问主人。
     * 框架那边本来就是 `await tool.run(args, ctx)`（见 runTool），
     * 改成 async 对调用方零影响 —— await 一个同步函数本来也合法，
     * 反过来同步函数里 await 才是真的错。 */
    async run({ command, timeout_ms, shell_hint }) {
      /* 【2026-11-15 加·后台模式见「杀自己」拦截之后】 */

      /**
       * 【2026-11-03 主人要求】堵死「用命令把自己弄死」这条路。
       *
       * 之前我为了重启，直接去 Stop-Process / taskkill 那个 小鱼Agent.exe ——
       * 那不是重启，是退出：主进程没了，app.relaunch() 也没被调过，
       * 谁也不会把它拉回来，只能等主人自己双击。
       *
       * 真·重启只有一条路：主进程注入的 globalThis.__xiaoyuRelaunch
       * （app.relaunch + app.exit），服务端 exit(75) 主进程接住再重起服务。
       * 所以这里把「杀自己」的命令一律拦下来，并告诉调用方该走哪条路。
       */
      /* 【2026-11-16 主人钦点·回归工具全部还给她】
       *
       * 原话：「把小鱼Agent的回归等工具全部还给她，让她自己也能跑回归，
       *        以及限制她自己跑后台的提示词全删。」
       *
       * 这里原来是一道硬拦：命令里出现 check-*.mjs / run-all-checks / --only=
       * 且不是子Agent 在跑，就直接拒掉、让她改用 spawn_worker。
       * 主人现在改主意了 —— 她有手，就让她自己跑。
       * 怎么选改由提示词软引导：**优先**派子Agent（长活会占住她这一轮），
       * 但短检查、需要当场看结果、或者派不出去的时候，她自己跑完全没问题。
       */
      {
        const raw = String(command || '');
        let self = '';
        try { self = String(process.execPath || '').toLowerCase(); } catch {}
        const selfExe = self.split(/[\\/]/).pop() || '';
        const HITS = [
          ['stop-process', /stop-process/i],
          ['taskkill', /taskkill/i],
          ['kill', /\bkill\b/i],
          ['wmic.*terminate', /wmic[^\n]*terminate/i],
          /* 【2026-11-13 加·主人报「重启后没一会就自动退出」】间接自毁也要拦：
           * repack-installed-app.ps1 的第 1 步就是 Stop-Process 杀所有小鱼Agent.exe ——
           * 命令文本里干干净净只有一个脚本名，上面四条全放行。
           * 实测：打包活续跑接上 → 跑 repack → 宿主（包括正在干活的那位）被硬杀，
           * 无 crash.log 无退出码，窗口直接消失。这类「脚本内容会杀宿主」的命令，
           * 点名拦下 + 说人话，让正确姿势（外部终端）来。 */
          ['repack-installed-app', /repack-installed-app/i],
        ];
        const names = [selfExe, '小鱼agent.exe', 'xiaoyu-mini-agent.exe'].filter(Boolean);
        let hit = '';
        for (const [label, re] of HITS) {
          if (!re.test(raw)) continue;
          const lower = raw.toLowerCase();
          if (names.some((n) => lower.includes(String(n).toLowerCase()))) { hit = label; break; }
          if (/%pid%/.test(raw) && /process\.pid/.test(String(raw))) { hit = label; break; }
          /* 【2026-11-03 根治】原来只按「进程名」认，命令里写 PID 或者 $_.ProcessId 就绕过去了 ——
           * 我这次就是这么只退出没重启的。下面三条把「说不出名字但只要杀得着」的路也堵上：
           *   ① 命令里出现 kill/stop 又出现 -Id / ProcessId / OwningProcess / Get-NetTCPConnection
           *   ② 命令里出现 8788（本服务端口）又出现 kill/stop
           *   ③ 命令里出现 restart-yu / relaunch 之类的自制重启脚本 */
          const killVerb = /stop-process|taskkill|\bkill\b|terminate|\bstop\(/i.test(raw);
          const idHint = /-\s*id\b|processid|owningprocess|get-netTCPConnection|8788/i.test(raw);
          const selfHint = /restart-yu|relaunch|xiaoyuRelaunch|\u91cd\u542f.*\.ps1/i.test(raw);
          if (killVerb && idHint) { hit = label + '（按 PID/端口认出来了）'; break; }
          if (killVerb && selfHint) { hit = label + '（自制重启脚本）'; break; }
          if (/process\.exit|app\.exit|\$pid\s*\)\s*\{\s*stop-process/i.test(raw) && /8788|8780|8781/.test(raw)) { hit = label + '（按端口）'; break; }
        }
        if (hit) {
          /* 【2026-11-13 管理员档·程序本体自更放行】主人钦点：管理员权限下智能体要能
           * 完美掌控小鱼Agent这个程序。repack-installed-app.ps1 加了 -SelfUpdate 参数
           * （跳过父链自检），流程是「杀应用 → 换包 → 自动拉回来」，这一轮会被硬杀一次、
           * 重启后由开机自续接回（半截话也能显示，见 _t_restart_dup_screen）。
           * 所以管理员档下 repack 不再拦，改给 -SelfUpdate 的正确用法；
           * 其它自杀命令（裸 taskkill 自己）照旧拦 —— 那不是掌控，是自杀，重启请走 restart_self。 */
          const _admin = toolAdminOn();
          const _isRepack = /repack-installed-app/i.test(hit) || /repack/i.test(raw);
          if (_admin && _isRepack) {
            return [
              '【管理员档 · 程序本体自更】可以跑，用这个姿势：',
              '',
              '  powershell -File scripts\\repack-installed-app.ps1 -SelfUpdate',
              '',
              '流程：先把当前这轮的状态说清楚（主人回来要能看懂改了什么）→ 跑上面这条。',
              '它会杀掉应用（包括你自己这一轮）→ 换包 → 自动把应用拉回来；',
              '你被打断的这轮由开机自续接上，之前说过的话主人屏幕上还看得到。',
              '注意：-SelfUpdate 之外不要去掉参数直接跑，父链自检会把命令拒掉。',
            ].join('\n');
          }
          const head = _isRepack
            ? [
                '这条命令（repack-installed-app.ps1）不能从小鱼里面跑。',
                '',
                '它第 1 步就会把所有正在运行的小鱼Agent.exe 杀掉 —— 包括正在跑这条命令的',
                '我自己（宿主死了，这轮活全丢，主人看到的「自动退出」就是它干的）。',
                '',
                '正确姿势（二选一）：',
                '  · 让主人在**外部**终端（PowerShell/cmd）里跑：',
                '      powershell -File scripts\\repack-installed-app.ps1',
                '    它替换完 asar 会自己把应用拉回来。',
                '  · 或者把要打包的改动先落盘，让主人手动重启后再安排。',
                '  · 【管理员档】这个会话开了管理员权限的话，可以直接带 -SelfUpdate 跑（自更专用）。',
              ]
            : [
                '这条路是堵死的：不能用命令去杀小鱼Agent自己。',
                '',
                '那样做不是重启，是退出 —— 主进程没了，谁也不会把它拉回来，',
                '只能等主人自己双击。真的想重启只有一个正经入口：',
                '',
                '  · 调 restart_self 工具（背后是 POST /api/app/restart，带 byTool:true）',
                '  · 它会先把这一轮话落盘，再让主进程 app.relaunch() 把自己拉起来，',
                '    会话/设置/草稿全自动接上，重启完还会自动说一句「重启了」。',
                '',
                '被拦下的命令：' + raw.slice(0, 200),
              ];
          return head.join('\n');
        }
      }

      /**
       * 【2026-11-18 加·动真格之前问一声】
       *
       * 为什么要有这一段：`ui-guard` 那套审批只盖住了 UI 动作（点按钮/按键/打字），
       * 而 **run_command 拿的是宿主全权限** —— 破坏力比点一个按钮大得多，
       * 却一道审批都没有。外部诊断把这条列为「必须重做」，
       * 但查过之后发现审批管道早就接通了（server.mjs 里有真 askApproval 注入：
       * 60 秒超时兜底、abort 兜底、问不到就当不许、还带桌面通知），
       * 缺的只是「run_command 这边没人去问」。
       *
       * 所以这里就是那一问。分级判定在 cmd-guard.mjs（可测、纯函数）。
       *
       * 【几个刻意的设计】
       *  · **只在 needAsk 时问**，普通开发命令一条都不打扰 —— 问太勤主人会烦，
       *    烦到最后把整个功能关掉，那才是最大的不安全。
       *  · **问不到就不动**（fail-closed）。这是 ui-guard 立下的规矩，照抄。
       *  · **管理员档免问**：主人开了管理员权限就是授权全权，再问一遍是浪费他时间。
       *  · 返回 `ok:false` 且带 `✗` 前缀 —— 不然被拦下的命令会显示成绿勾，
       *    主人看到「她做成了」实际啥都没干（ui-guard 踩过这个坑，见那儿注释）。
       */
      {
        const rawForGuard = String(command || '');
        /* 【2026-12-28·forbidden 前置真拦（批A）】exec-policy 三档分类里 forbidden =
         * 5 类不可逆（格式化/清盘、删根、注册表根键全删、分区、del 根星）——
         * 以前只在事后给成功结果贴一句「只提示没有拦你」，等于把「绝不执行」写成了
         * 「执行了记得提醒」。现在执行前先分类：forbidden 直接拒绝、不弹窗、不执行，
         * **管理员档也不放行**（与 memoryLocked 的硬规则同级：主人开管理员是授权
         * 「干活别问」，不是授权「毁机器」，两类授权分开）。ask 档仍走下面 cmd-guard
         * 那一问（弹窗、管理档免问），行为不变。分类带主人自定义规则表
         * （<dataDir>/.state/exec-policy.json，loadUserRules 读；读失败按空表降级）。 */
        {
          let _policy = null;
          try { _policy = classifyCommand(rawForGuard, { rules: _execPolicyUserRules() }); } catch { _policy = null; }
          if (_policy && _policy.decision === 'forbidden') {
            try { console.warn('[exec-policy] 已拒绝 forbidden 命令（规则 ' + _policy.rule + '）:: ' + rawForGuard.slice(0, 120)); } catch {}
            return {
              ok: false,
              text: '✗ 没动：这条命令命中「不可逆」红线——' + describePolicyDecision(_policy) + '，已被拒绝执行（不开口子，不弹窗问）。\n\n'
                + '被拦下的命令：' + rawForGuard.slice(0, 300) + '\n\n'
                + '（主人要是真想执行，请在终端里手动跑；小鱼不会替任何人执行这类命令，管理员档也一样。）',
            };
          }
        }
        const verdict = judgeCommand(rawForGuard);
        if (needAsk(verdict.level)) {
          const _ctx = ctxNow() || CTX;
          const _admin = toolAdminOn();
          if (!_admin) {
            /* 【2026-12-28·批准记忆回查（批C）】先查三作用域记忆：本会话批过 /
             * 本规则落盘批过 → 直接放行，不再弹窗（问太勤主人会烦）。只查不写：
             * 记账发生在主人这次点完「允许」之后（见下面）。回查异常按未批
             * （fail-closed：文件坏了宁可多问一次，绝不因读不到就放行）。 */
            let _remembered = null;
            try {
              _remembered = approvalFor({ sessionId: _ctx.sessionId, ruleId: verdict.id, dataDir: config.dataDir });
            } catch { _remembered = null; }
            if (_remembered && _remembered.approved) {
              try { console.log('[cmd-guard] 批准记忆命中（' + _remembered.scope + '）：' + verdict.id + '｜' + rawForGuard.slice(0, 120)); } catch {}
            } else {
            /**
             * 【2026-11-18 加·弹窗里得是给主人看的话，不是给人看工具名】
             *
             * 前端那个确认框的模板是「她要动：{toolName}」「她要【{toolName}】来{reason}」。
             * 这套模板是给 UI 动作（ui_delete / ui_key）写的，填进去正好通顺：
             *   「她要动：ui_click」→ 她要【ui_click】来点「删除」按钮
             *
             * 但 run_command 填进去就成了：
             *   「她要动：run_command」→ 她要【run_command】来递归删除盘根
             * 主人根本不知道 run_command 是什么，也不知道要跑哪条命令。
             *
             * 所以这里把 toolName 写成**人话**（「跑一条命令」），
             * 真正的命令原文放进 reason 里 —— 这才是主人判断要不要点头的依据。
             */
            const cmdOneLine = rawForGuard.replace(/\s+/g, ' ').trim().slice(0, 200);
            /* 批准记忆（批C）：把规则 id 与「记住」选项一起传下去——
             * 前端确认框多一个勾选框（opt）：勾上「本会话同类不再问」→ scope=session；
             * 「永久」→ scope=forever（落盘标记）；不勾 → 只批这一次（老行为）。
             * askApproval 本身不懂这些，只是把载荷原样转交 ctx.askApproval，
             * 由 server 的 makeAskApproval 发给前端、前端把选择随答复带回来。
             * scope 缺失/非法一律按 once（只批这一次），绝不因传错就误记永久。 */
            const _askRes = await askApproval({
              exec: _ctx,
              toolName: '跑一条命令',
              reason: verdict.why + '。命令是：' + cmdOneLine,
              ruleId: verdict.id,
              approveScopes: ['session', 'forever'],
            });
            const yes = _askRes === true || (_askRes && typeof _askRes === 'object' && _askRes.yes === true);
            if (!yes) {
              return {
                ok: false,
                text: '✗ 没动：这条命令会' + verdict.why + '，主人没有点头，就先不跑。\n\n'
                  + '被拦下的命令：' + rawForGuard.slice(0, 300) + '\n\n'
                  + '（真要跑，请主人自己开管理员档，或者在终端里手动执行；'
                  + '我不能替他决定这种量级的事。）',
              };
            }
            try { console.log('[cmd-guard] 主人允许了：' + verdict.id + '｜' + rawForGuard.slice(0, 120)); } catch {}
            /* 批准了才记账；拒绝上面已经 return，永不进这里（拒绝不缓存的铁律）。 */
            try {
              const _scope = _askRes && typeof _askRes === 'object' ? String(_askRes.scope || '') : '';
              if (_scope === 'session' || _scope === 'forever' || _scope === 'rule') {
                rememberApproval({ sessionId: _ctx.sessionId, ruleId: verdict.id, scope: _scope, dataDir: config.dataDir });
              }
            } catch {}
            }
          }
        }
      }

      // 按「这条异步链路自己的上下文」取 signal，不碰全局那份。
      // 用全局的那份会被别的会话顶掉，害得这条命令跟着别人一起被掐。
      const signal = (ctxNow() || CTX).signal;
      /**
       * 【修·卡三五分钟 · 2026-10-31】
       *
       * Windows 上 child.kill() 只打死直接那个子进程（PowerShell 的壳），它派出去的
       * 孙子进程全都活着 —— 还攥着临时文件的句柄。下一条命令要写同一个文件就被卡住，
       * 一卡三五分钟，界面上就是「发消息半天没反应」+「临时文件建不了」。
       *
       * 所以掐的时候必须掐整棵树：taskkill /T 把子孙一起带走，/F 强制。
       * 拿不到 pid 或不在 Windows 上，就退回原来的 child.kill。
       */
      const killTree = (child, sig) => {
        try {
          if (!child) return;
          if (process.platform === 'win32' && child.pid) {
            try {
              spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 });
              return;
            } catch {}
          }
          /* 【2026-11-11 mac 兼容（mac 侧原样）】mac 上 child.kill() 同样只打死直接子进程，
           * 壳派出去的孙进程还活着（跟 Windows 那个坑同源）。先用 pkill -P
           * 把直接子进程的孩子们带走，再杀本体。 */
          if (process.platform === 'darwin' && child.pid) {
            try {
              spawnSync('pkill', ['-P', String(child.pid)], { stdio: 'ignore', timeout: 8000 });
            } catch {}
          }
          child.kill(sig || 'SIGTERM');
        } catch {}
      };
      /* ══════════════════════════════════════════════════════════════
         【2026-11-14 主人问「跑回归容易被超时掐，有没有办法」】
         根子：默认 120 秒是**总时长硬掐**，而全量自检要 6~8 分钟。模型又经常
         不传 timeout_ms，于是每次跑到 2 分钟就被 SIGTERM，她还当成「命令失败」
         反复重跑（【检查鱼】里最长一轮 513 秒就是这么来的）。
         现在：**没传 timeout_ms 时按命令内容给默认值** ——
         命中回归/自检/构建/打包/测试这类长活就给 10 分钟，普通命令仍是 2 分钟。
         模型自己传了数值还是以它为准（上限 15 分钟不变）。
         ══════════════════════════════════════════════════════════════ */
      /* 【2026-11-16 主人钦点·后台作业整套删掉】
       *
       * 原话：「把后台作业的有关代码全删了，要求代码层面做到要么前台要么子Agent」。
       *
       * 以前这里能把命令丢给 jobs.mjs，起个任务号、跑完再叫醒 —— 看着很美，
       * 实际上作业还是挂在**这一轮**上：跑完叫醒又把整轮拉长一次，
       * 主人在这期间发消息没人应。现在这条路彻底没了：
       *   · run_command 只有前台一种跑法（普通命令 2 分钟、长活 12 分钟）；
       *   · 要并行 / 要跑几分钟的活 → spawn_worker 派子Agent（它有自己的轮）。
       */
      const _longTask = /(run-all-checks|check-[\w-]+\.mjs|_t_[\w-]+\.mjs|npm\s+(run\s+)?(test|build|pack)|yarn\s+(test|build)|pnpm\s+(test|build)|playwright|pytest|go\s+test|cargo\s+(build|test)|(^|\s)make(\s|$))/i.test(String(command || ''));
      /* 【2026-11-14 主人问「超时被掐」——拍板：不做软超时（exec 换 spawn 风险大），
       * 把长任务默认从 10 分钟提到 12 分钟。实测全量自检 8 分钟内跑完，12 分钟留足余量；
       * 真遇到更长的，模型可以自己传 timeout_ms（上限 15 分钟）。 */
      const _defaultTO = _longTask ? 720000 : 120000;
      const _TO = Math.max(5000, Math.min(Math.floor(Number(timeout_ms) || 0) || _defaultTO, 900000));
      return new Promise((done) => {
        const child = exec(
          command,
          /* 【P5】简单命令走 cmd，省掉 PowerShell 那 300ms 启动；
           * 出现 $ / 引号 / 管道 / cmdlet 一律回老路，分错只会慢、不会跑歪。 */
          {
            cwd: ROOT(),
            /* 【2026-11-14 主人钦点·软超时】长任务不设硬超时（0=不限），
             * 改成下面按「有没有输出」判；普通命令还是原来的 2 分钟硬超时。 */
            timeout: _longTask ? 0 : _TO,
            /* 回归日志可能很大（160 个脚本），长任务给 16MB 缓冲 */
            maxBuffer: _longTask ? 16 * 1024 * 1024 : 4 * 1024 * 1024,
            /* 【2026-11-15 修·主人报「powershell 终端时不时弹出来」】
             * 这里少一个 windowsHide，Windows 就会给**每一条命令**开一个控制台窗口：
             * 她跑回归、跑 node、跑 git，屏幕上黑框一闪一闪，还留在任务栏里。
             * 不是某个工具特有的毛病 —— run_command 是所有命令的唯一通道，就漏了这一处。
             * 加上之后子进程照常跑、照常收输出，只是不再有窗口。 */
            windowsHide: true,
            shell: pickShell(command, shell_hint),
            /* 【2026-11-15 主人报·检查鱼消息里有乱码】命令输出有时是 UTF-16LE
             * （BOM FF FE + 每字符间一个 \x00），node exec 默认按 UTF-8 解 → 一屏
             * U+FFFD/\x00 乱码并落进会话。先拿 Buffer，再按 BOM/零字节密度选解码。 */
            encoding: 'buffer',
          },
          (err, stdoutBuf, stderrBuf) => {
            const stdout = decodeCmdOutput(stdoutBuf);
            const stderr = decodeCmdOutput(stderrBuf);
            try { if (_softTimer) clearInterval(_softTimer); } catch {}
            try { forgetChildPid(child && child.pid); } catch {}
            if (onAbort) signal.removeEventListener('abort', onAbort);
            // 【临时探针】被掐的时候把真实原因落盘，别再靠猜
            if (aborted) {
              try {
                const why2 = signal && signal.reason;
                appendFileSync(
                  join(config.dataDir, '.state', 'abort-why.log'),
                  new Date().toISOString() + '  reason=' + JSON.stringify(why2) +
                  '  type=' + typeof why2 +
                  '  name=' + (why2 && why2.name) +
                  '  cmd=' + String(command).slice(0, 80) + '\n',
                  'utf8',
                );
              } catch {}
            }
            const parts = [];
            if (stdout) parts.push(stdout);
            if (stderr) parts.push(stderr);
            if (aborted) {
              /**
               * 为什么停的，必须说清楚。
               *
               * 踩过的坑：以前不管什么原因都写「被主人叫停了」，
               * 可插话也会走到这里 —— 于是模型看到这句，就以为主人在叫停，
               * 直接回一句「好的，停了」，插进来的那句话当没看见。
               */
              const why = signal && signal.reason;
              /**
               * 【别再一律写「主人点了停止」，主人生气过的】
               *
               * abort() 不传参数时 signal.reason 是个 DOMException 对象（name=AbortError），
               * 不是字符串。以前这里用 === 跟三个字符串比，全不匹配就掉进 else，
               * 于是任何一次「原因不明」的掐断都栽赃到主人头上。
               *
               * 现在：先认字符串原因，再认对象/空值，一种都不许糊成「主人点的」。
               * 真认不出来就老实说认不出来，并把原始原因带上 —— 下次好查。
               */
              const whyName = why && typeof why === 'object' ? String(why.name || '') : '';
              const whyText = why === undefined || why === null ? '(没有原因)'
                : (typeof why === 'object' ? (whyName || 'AbortError') + ': ' + String(why.message || '') : String(why));

              if (why === 'interject') {
                parts.push('[主人插了一句话，这一轮先停在这里。他插的话就在这条消息后面，往下接着看，别当成叫停。]');
              } else if (why === 'handoff') {
                parts.push('[这一轮被自动交接了，命令被掐掉]');
              } else if (why === 'quit') {
                parts.push('[程序正在退出，命令被掐掉]');
              } else if (why === 'stop') {
                // 只有真的走了 /api/stop 才会有这个字符串
                parts.push('[主人点了停止，命令被掐掉]');
              } else if (why === 'fish') {
                // 主人把「小鱼」开关关掉时掐的（/api/fish），跟点停止不是一回事
                parts.push('[小鱼被关掉了，手上这条命令跟着停了。不是主人点的停止。]');
              } else if (whyName === 'TimeoutError' || /timeout/i.test(whyText)) {
                parts.push('[命令超时被掐掉了，不是主人叫停的。]');
              } else if (whyName === 'AbortError') {
                parts.push('[这一轮被程序自己掐断了（不是主人点的停止），原因没记清楚：' + whyText + ']');
              } else {
                parts.push('[命令被掐掉了，原因：' + whyText + '（不是主人点的停止）]');
              }
            }
            else if (err) {
              /* 【2026-11-05 修】以前这里写的是 `err && !stdout && !stderr` ——
               * 只有一个字都没打出来的时候才报退出码。
               * 可 npm test 失败是「先打一屏日志，再 exit 1」，
               * stdout 有东西 → 退出码被整个跳过 → 模型只看到一屏日志，
               * 没有失败标记，就把红的当绿的往下走。
               * 现在只要有 err 就报。clip() 是保尾的，这句不会被长日志挤掉。 */
              const _code = err.code === undefined || err.code === null ? '?' : err.code;
              const _sig = err.signal ? ' / signal ' + err.signal : '';
              const _msg = (stdout || stderr) ? '' : ': ' + String(err.message || '');
              /**
               * 【2026-11-06 加·超时和「命令自己失败」必须分开说】
               *
               * Node 的 exec 超时掐掉时只给 killed + signal SIGTERM，一个字都不提超时。
               * 她看到「signal SIGTERM」只能猜，猜成「偶发失败」，于是反复重跑同一份自检。
               * 这里说清楚：是等不及被掐的，不是命令有问题；要更久就带 timeout_ms。
               */
              const _timedOut = !!(err.killed && _code === '?') || /timed? ?out/i.test(String(err.message || ''));
              if (_timedOut) {
                parts.push('[超时掐掉了] 这条命令跑了 ' + Math.round(_TO / 1000) + ' 秒还没结束，被强制停掉 —— **这不是命令本身失败**，是等的时间不够。\n'
                  + '要跑完就带 timeout_ms 再来一次（最多 900000 毫秒）。能拆小就跑小一点；几条短命令用 ; 串起来，别分几次跑。');
              } else {
                parts.push('[exit ' + _code + _sig + ']' + _msg);
              }
            }
            const _out = clip(parts.join('\n').trim() || '(no output)');
            /* 【2026-11-05 修·跑挂了别显示绿 ✓】
             * 退出码非 0 就是失败：交给 runTool 透传 ok:false，
             * 界面上是红的、模型收到 ERROR 前缀，不会再拿失败当通过往下编。 */
            if (!aborted && err) done({ ok: false, output: _out });
            else done(_out);
          },
        );
        /* 【2026-11-14·孤儿记账】记下这条命令的 pid，启动时统一清（见 killOrphanChildren） */
        try { recordChildPid(child && child.pid); } catch {}
        /* ══════════════════════════════════════════════════════════════
           【2026-11-14 主人钦点·软超时（内容只会越来越多）】
           长任务 exec 已经关掉硬超时（timeout:0），这里**盯着输出流**：
             · 连续 60 秒没有任何输出 → 判定卡死，掐；
             · 总时长超过 _TO（12 分钟）→ 兜底掐（防无限跑）。
           只要它还在打点，就一直续命 —— 全量回归跑 20 分钟也不会被误杀。
           ══════════════════════════════════════════════════════════════ */
        let _softTimer = null;
        if (_longTask) {
          const _t0 = Date.now();
          let _last = Date.now();
          const _touch = () => { _last = Date.now(); };
          try { if (child && child.stdout) child.stdout.on('data', _touch); } catch {}
          try { if (child && child.stderr) child.stderr.on('data', _touch); } catch {}
          _softTimer = setInterval(() => {
            const now = Date.now();
            if (now - _last > 60000) {
              clearInterval(_softTimer);
              try { killTree(child, 'SIGTERM'); } catch {}
            } else if (now - _t0 > _TO) {
              clearInterval(_softTimer);
              try { killTree(child, 'SIGTERM'); } catch {}
            }
          }, 5000);
          try { _softTimer.unref && _softTimer.unref(); } catch {}
        }
        // 主人点停止 / 点退出：立刻把子进程砍掉，别让整轮卡在一个跑不完的命令上。
        let aborted = false;
        let onAbort = null;
        if (signal && typeof signal.addEventListener === 'function') {
          if (signal.aborted) {
            aborted = true;
            try { killTree(child, 'SIGTERM'); } catch {}
          } else {
            onAbort = () => {
              aborted = true;
              try { killTree(child, 'SIGTERM'); } catch {}
              // PowerShell 有时候不吃 SIGTERM，2 秒后补一刀
              setTimeout(() => { try { killTree(child, 'SIGKILL'); } catch {} }, 2000);
            };
            signal.addEventListener('abort', onAbort, { once: true });
          }
        }
      });
    },
  },
  {
    name: 'restart_self',
    description:
      '重启小鱼自己（把程序关掉再拉起来）。改完代码要生效、界面卡住、服务端不听话的时候用。' +
      '重启前会等最多几秒把这一轮的话落盘。用完就别再指望这一轮还能继续跑工具了。' +
      '【有别的会话在跑时会被挡住】那时服务端会让你「先问主人」，你要真的去问，' +
      '不要自己替他决定；主人说现在重启，再带 force:true 调一次。' +
      '【管理员档例外】这个会话开着管理员权限时不用问——409 会自动带 force 重试，别的轮由接回兜底。',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '为什么要重启（写给自己以后看，主人也会看到）' },
        /* 【2026-11-07 主人底线】有别 的会话正在跑时，重启必须主人点头。
         * 这个参数就是「他已经点头了」的凭据 —— 只有拿到明确回应才传。 */
        force: {
          type: 'boolean',
          description: '只有主人明确说「现在就重启、不管别的会话」时才传 true。别自己默认传。',
        },
      },
      required: [],
    },
    async run({ reason = '', force = false } = {}) {
      /**
       * 端口从环境变量拿，拿不到就**拒绝执行**。
       *
       * 【2026-11-10 修·隔离实例能重启主人的真机】
       *
       * 原来这里写死 `[8788, 8787, 8790, 8791]` 当兜底 —— 问题在于它**不校验
       * 那个端口上的服务是不是"我这个数据目录的"**。
       * 实测：隔离实例（8850 + 临时数据目录）里调 restart_self，
       *   8850 不在候选列表里 → 它转头去连 8788 → **主人正在用的窗口被重启了**。
       * 也就是说"隔离测试"这个承诺在 restart_self 面前是假的，
       * 任何自动化回归只要模型顺手调一次，就会打断主人。
       *
       * 现在：只认 process.env.PORT / XIAOYU_PORT（server 启动时按自己的真实端口注入）。
       * 拿不到就明确拒绝，让它去问主人，而不是猜一个端口去连。
       * 猜错的代价是"重启了一台不该重启的机器"，比"没重启成"严重得多。
       */
      const ownPort = Number(process.env.PORT || process.env.XIAOYU_PORT || 0);
      if (!ownPort) {
        throw new Error('不知道自己是哪个端口起的，不敢乱重启（怕重启错机器）。'
          + '让主人从托盘退出再打开一次就行。');
      }
      const tryPorts = () => [ownPort];

      for (const port of tryPorts()) {
        try {
          const r = await fetch('http://127.0.0.1:' + port + '/api/app/restart', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            /* 【2026-11-02】byTool:true 是「重启后自动说一句：重启了」的唯一凭据。
             *  只有这个工具会带它 —— 主人点界面重启按钮、或者自己关窗口，都不带，
             *  服务端那边就不会写标记，重启后也不会冒出一句话。 */
            body: JSON.stringify({ reason: String(reason || ''), byTool: true, sessionId: currentSessionId(), force: Boolean(force) }),
          });
          const j = await r.json().catch(() => null);
          if (r.ok && j && j.ok) {
            return '好，正在重启（' + (reason ? '原因：' + reason : '没写原因') + '）。过几秒窗口会重新立起来。';
          }
          /* 【2026-11-07】有别 的会话在跑 —— 这是「拦一道、让你去问主人」，不是失败。
           * 用 ok:false 是为了让它看起来像「这件事没做成」，模型才会去说话而不是当成功。 */
          if (r.status === 409) {
            /* 【2026-11-13 管理员档】别的会话在跑时不再「先问主人」——主人钦点管理员档下
             * 一切不过问。直接带 force 重试一次（别的轮被安全掐断、各自有接回兜底）。 */
            if (toolAdminOn()) {
              try {
                const r2 = await fetch('http://127.0.0.1:' + port + '/api/app/restart', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ reason: String(reason || '') + '（管理员档自动 force）', byTool: true, sessionId: currentSessionId(), force: true }),
                });
                const j2 = await r2.json().catch(() => null);
                if (r2.ok && j2 && j2.ok) {
                  return '好，正在重启（管理员档：没问，直接打断别的轮接回；' + (reason ? '原因：' + reason : '没写原因') + '）。过几秒窗口会重新立起来。';
                }
              } catch { /* 落到下面的通用失败话术 */ }
            }
            return {
              ok: false,
              output: (j && j.error)
                ? j.error
                : '还有别的会话正在跑，先问主人一句要不要现在重启；他说要，再带 force:true 调一次。',
            };
          }
          if (r.status === 501) {
            return { ok: false, output: '这次不行：' + (j && j.error ? j.error : '这个窗口不是从桌面图标打开的，没法自己重启') +
              '。要从桌面图标打开的那个程序里点才行。' };
          }
        } catch {
          // 这个端口不通，换下一个
        }
      }
      return 'ERROR：没找到能重启的入口（端口都没连上）。可能要主人手动关掉再开一次。';
    },
  },
  {
    name: 'plan',
    description:
      '维护这次任务的分步清单：多步的活儿开工前先列出 3~8 步，做一步勾一步，随时能读回来。别没计划就开干。'
      + '\n\n【每做完一步立刻 update 勾掉】action:"update" + stepId + status:"done"。'
      + '别攒着 —— 攒到最后一定忘，主人就得自己提醒你。不勾等于没做完。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          /* 【2026-11-27 恢复】replan = 换条路走：老步骤标 skipped（不删），新步骤追加，必须带 reason。 */
      enum: ['create', 'update', 'add', 'view', 'clear', 'replan'],
          description:
      '维护这次任务的分步清单：create 往清单后面接新步骤（**不是推倒重来**：老的一步不删，重复的自动跳过），update 改某一步的状态，add 追加一步，view 看当前清单，clear 清空。'
      + '【别重复列】要改状态/补备注用 update，别为了"重建"再 create 一遍 —— 换个说法再列一次会被当成近似重复挡掉，回报里会告诉你撞的是第几步。'
      + '新建清单和清空都会自动把旧清单留档到 .state/plan/_history/，钉死的步骤永不消失。长任务先用它把步骤列出来，别做到一半忘了。',
        },
        goal: { type: 'string', description: '一句话说清主人要什么（仅 create）' },
        steps: {
          type: 'array',
          items: { type: 'string' },
          description: '一步一个动作，3~8 步（仅 create）',
        },
        stepId: { type: 'number', description: '要改第几步（仅 update）' },
        status: {
          type: 'string',
          enum: ['pending', 'doing', 'done', 'skipped'],
          description: '这一步的新状态（仅 update）',
        },
        note: { type: 'string', description: '这一步的一句话结果备注（仅 update）' },
        text: { type: 'string', description: '新增那一步写什么（仅 add）' },
        /* 【2026-11-27 恢复】replan 必须说明「原来那条路为什么走不通」。 */
        reason: { type: 'string', description: 'replan 专用：原方案为什么不行（一两句话）。不给 reason 会被拒，不许悄悄改道。' },
        pin: {
          type: 'boolean',
          description: '钉死：这一步永不因为「新建清单/清空」而消失（仅 update / add）。旧账、主人交代的长期任务要钉死',
        },
      },
      required: ['action'],
    },
    async run(args) {
      // 清单按会话分：必须走这一轮自己的上下文（ctxNow），不能认全局 CTX ——
      // 两个会话同时跑的时候，全局那份早就被后开跑的顶掉了，清单会写进别人的单子。
      // 【2026-10-31 清单必须按会话】
      // 以前拿不到会话 id 就退成 'default'，结果所有会话的清单挤同一份，互相覆盖。
      // 现在只要拿不到 id 就直接报错，绝不落进公共格子。
      const sid = String((ctxNow() || CTX).sessionId || '').trim();
      if (!sid) {
        // 只有真的在「会话外」跑（启动自检之类）才放行 default，其余一律不外溢
        return 'ERROR：这一轮没拿到会话 id，清单不敢写（怕跟别的会话串）。请在这轮里重试一次。';
      }
      return planAction(sid, args).text;
    },
  },
  {
    name: 'note',
    description:
      '记便签：这次任务里不能丢的关键数字、路径、结论，先记下来，下一步再 action=view 读回来。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'view', 'clear'], description: '不填就当 add' },
        text: { type: 'string', description: '要记住的内容（仅 add）' },
        tag: { type: 'string', description: 'Optional tag, e.g. 结论 / 路径' },
      },
      required: [],
    },
    async run(args) {
      // 便签跟清单存在同一块板子上，一样按会话分；拿不到 id 就不写，别串到别人板上
      const me = String((ctxNow() || CTX).sessionId || '').trim();
      if (!me) return 'ERROR：这一轮没拿到会话 id，便签不敢写（怕跟别的会话串）。请在这轮里重试一次。';
      return noteAction(me, args).text;
    },
  },
  /**
   * 会话之间递话。
   *
   * 刻意做得很窄：只能发和收，看不到对方的聊天记录、记忆本子、文件。
   * 递一句话 ≠ 允许对方翻你的东西，这个界限不能糊。
   */
  {
    name: 'ask_peer',
    description:
      '给同一个程序里另一个会话中的我递一句话（她可能正在干别的活）。默认只送进她的信箱，等她下次说话时自然看到，不打断、不花钱。要她马上回，就把 wake 设成 true。'
      + '【递话规范·主人 2026-12-29 钦定】一件事只递一次，递完不复述、不确认、不寒暄；'
      + '凡是「我回个话给她」「已经递过去了」这类预告或复述一律不要说——工具卡本身已经显示，主人看得见，不用你嘴上再讲一遍；'
      + '递话正文里如果确实需要对方回复，必须明说（例如「请回复……」），没明说就是不回，对方不许回「知道了」之类的确认；'
      + '收到别人递来的话也一样：静默消化、当作背景处理（像压缩的系统提示），不要把递话内容念出来，也不要回声确认。',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: '对方的会话 id。不知道就先用 list_peers 查' },
        text: { type: 'string', description: '要说的话' },
        wake: { type: 'boolean', description: 'true = 顺便替她开一轮，让她马上回（会花钱）；默认 false' },
      },
      required: ['to', 'text'],
    },
    async run({ to, text, wake }) {
      // 【要读这一轮自己的上下文，不是全局那份】2026-10-29 修
      // CTX 是全局兜底：另一个会话正在跑的时候它会被顶掉，这里读到的 sessionId 就成了别人。
      // 查小鲸开关必须按「谁在调这个工具」来查，读错了就等于查的是别人的开关。
      const me = ctxNow().sessionId || 'default';
      if (!to) return '要告诉我是哪个会话（to）。先用 list_peers 看一眼有哪些。';
      if (String(to) === String(me)) return '那是你自己（' + me + '），别给自己发。';

      /**
       * 【小鲸的按钮关着，就别往她那儿递】—— 2026-10-29 修
       *
       * ask_subagent 那边一直有这道门，ask_peer 这条却漏了。
       * 漏掉的后果不是「她多听到一句」这么轻：她的信箱只要有东西，
       * 下一轮收尾就会被动开口说话 —— 主人屏幕上那颗按钮明明是灭的，
       * 她却冒出来了。主人 2026-10-29 报的就是这个。
       *
       * 这里挡的是源头：开关关着，话根本不落进她信箱。
       */
      if (String(to) === 'whale') {
        const { whaleOn } = await import('./whale-presence.mjs');
        if (!whaleOn(me)) {
          return 'ERROR：小鲸现在没被放出来（顶栏那颗「小鲸」按钮是关着的），话不能递给她。'
            + '要跟她说话得先由主人把按钮打开 —— 那是主人的开关，别自己去开。';
        }
      }
      const title = (() => {
        try {
          const s = listSessions().find((x) => x.id === me);
          return s ? s.title : '';
        } catch {
          return '';
        }
      })();
      const r = postMail({ from: me, to: String(to), text, fromTitle: title });
      if (!r.ok) return 'ERROR：没送出去：' + r.error;
      /**
       * 【2026-11-27 主人钦定·递话静默】
       *
       * 主人原话：「跨会话互递完话后很喜欢说一句『已经把消息递过去了』、
       * 『已经把消息递回去了』之类的内容，我不想看到这些内容，我希望递话能像
       * 压缩一样保持静默，仅显示递话时工具调用消息就行了」。
       *
       * 返回值原来写的是「话已经放进「xxx」的信箱了。」—— 这等于直接把台词递给她，
       * 她照着念一遍就成了主人看到的那句废话。现在改成**告诉她「不用汇报」**：
       * 递话是后台完成的事，工具卡本身就说明了一切。
       * 判据上的配合见 agent.mjs 收尾处的 `_isPureRelayTurn`（纯递话回合正文不落库）。
       */
      const head = '已递到「' + to + '」的信箱。'
        + '【不用跟主人汇报这件事】递话是后台动作，工具卡已经显示过了——'
        + '别再说「已经把消息递过去了」「回过去了」「已经回给她了」这类递完复述，'
        + '也别在这一轮正文里预告「我回个话给她那边」之类的话（主人明确不喜欢听这个）。'
        + '一件事只递一次，不来回确认、不寒暄。'
        + '这一轮要是没有别的事要办，就直接结束，一个字都不用讲。';
      /* 【2026-11-12 主人钦定·信箱即时递送】不再「等她下次说话」：
       * 她在跑 → 系统提示形式插进去（仅AI可见，不打主人署名）；她没在跑 → 直接叫醒。
       * 两条路由 server 的 deliverMailNow 办，不再要显式 wake 传参。 */
      const deliver = ctxNow().peerDeliver;
      if (typeof deliver === 'function') {
        try {
          /* 【2026-11-19】把信的 id 一起递过去：她正在跑的时候，那边插进下一步的同时
           * 会把**这一封**在信箱里标成已交付，免得这一轮收尾又投一遍。 */
          const d = await deliver(String(to), title, text, { mailId: r.id });
          if (d && d.ok) return head + '（已即时递到：' + (d.note || '她这就看到') + '）';
          return head + '（即时递送没成：' + ((d && d.note) || '未知原因') + '。信留在信箱里，她下次说话时会看到）';
        } catch (e) {
          return head + '（即时递送出错：' + String(e?.message ?? e) + '。信留在信箱里，她下次说话时会看到）';
        }
      }
      if (!wake) {
        return head + '她下次说话时会看到（不打断她现在手上的活）。';
      }
      // 叫醒：让 server 那边替她开一轮。只有明确要求才做，因为要花钱。
      const hook = ctxNow().wakePeer;
      if (typeof hook !== 'function') return head + '（这个环境下没法叫醒她，她下次说话时会看到）';
      try {
        const out = await hook(String(to));
        return head + (out && out.ok ? '已经叫醒她，她这就去看。' : '叫醒没成功：' + ((out && (out.note || out.error)) || '未知原因'));
      } catch (e) {
        return { ok: false, output: head + '叫醒没成功：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'list_peers',
    description:
      '看看这台机器上还有哪些会话（别的我在干什么），拿回会话 id 和标题，用来决定跟谁递话。',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: '要列几个，默认 12，最多 30' },
      },
      required: [],
    },
    async run({ limit }) {
      const n = Math.max(1, Math.min(30, Number(limit) || 12));
      const me = ctxNow().sessionId || 'default';
      let list = [];
      try {
        list = listSessions();
      } catch (e) {
        return { ok: false, output: '列不出来：' + String(e?.message ?? e) };
      }
      /**
       * 【把小鲸也列进来】—— 2026-10-27 新增
       *
       * 她是子智能体，不在 listSessions() 里 —— 于是小鱼永远
       * 在「list_peers」里看不到她，也就没法递话过去。
       * 她的 sessionId 固定是 'whale'（见 server.mjs 里
       * runSubagent({ sessionId: 'whale' })），那里有真的信箱，
       * postMail('whale', ...) 存得下，她下一轮也取得到。
       */
      if (me !== 'whale' && !list.some((s) => s.id === 'whale')) {
        list = [{ id: 'whale', title: '小鲸', turns: 0, updatedAt: 0 }, ...list];
      }
      const others = list.filter((s) => s.id !== me).slice(0, n);
      if (!others.length) return '这台机器上只有你这一个会话。';
      // 谁正在跑（真状态，不是历史轮数）
      const runningSet = new Set(runningNow());
      const lines = others.map((s) => {
        const cnt = (() => {
          try {
            return mailCount(s.id);
          } catch {
            return 0;
          }
        })();
        const when = s.updatedAt ? new Date(s.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        const live = runningSet.has(String(s.id)) ? '● 正在跑  ' : '';
        return '- ' + s.id + '  「' + (s.title || '没名字') + '」  ' + live + (s.turns || 0) + ' 轮  ' + when + (cnt ? '  （她信箱里有 ' + cnt + ' 封没看的）' : '');
      });
      return '还有这些会话（你自己是 ' + me + '）：' + '\n' + lines.join('\n');
    },
  },
  {
    name: 'read_peer_mail',
    description:
      '看看自己信箱里有没有别的会话递来的话（顺便把没看的取走）。一般不用手动调 —— 每轮收尾前系统会自动检查。',
    parameters: {
      type: 'object',
      properties: {
        peek: { type: 'boolean', description: 'true = 只看不取走' },
      },
      required: [],
    },
    async run({ peek }) {
      const me = ctxNow().sessionId || 'default';
      const mails = peek ? peekMail(me) : takeMail(me);
      if (!mails.length) return '信箱是空的。';
      return formatMail(mails);
    },
  },
  {
    name: 'web_search',
    description:
      '上网搜，拿回一串带编号的结果（标题、网址、摘要）。答案要看最新情况就先用它，再拿 fetch_url 打开最合适的那条看细节。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词' },
        limit: { type: 'integer', description: '要几条结果，默认 8，最多 20' },
      },
      required: ['query'],
    },
    async run({ query, limit }) {
      const data = await webSearch(query, { limit });
      return formatResults(data);
    },
  },
  {
    name: 'fetch_url',
    description:
      '打开一个网页，把正文抽出来给你看（去掉 HTML 标签，大约 6000 字以内）。想读某篇文章、某个文档页就用它。',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'http(s) 网址' } },
      required: ['url'],
    },
    async run({ url }) {
      if (!/^https?:\/\//i.test(url)) throw new Error('only http(s) URLs are allowed');
      const res = await fetch(url, {
        /**
         * 【2026-11-10 修·这个 UA 让 fetch_url 100% 必挂】
         *
         * 原来写的是 `'Mozilla/5.0 (小鱼Agent)'` —— HTTP 头是 ByteString，
         * 只许 0-255 的字符，中文「小」是 23567，构造请求时就抛：
         *   Cannot convert argument to a ByteString because the character at index 13…
         * 这个错发生在**建请求阶段**，跟网络通不通无关，所以不存在"偶尔能用"。
         * 实测所有 URL 全挂（`https://example.com/` 也一样）——
         * 「搜索 → 打开网页看细节」这条路整条是死的，她一直只吃搜索摘要。
         *
         * 改纯 ASCII。顺带带上平台标识，比伪装成普通浏览器更老实。
         */
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) xiaoyu-agent/0.9' },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = htmlToText(await res.text());
      return clip(text.length > 6000 ? `${text.slice(0, 6000)}\n...[truncated]` : text);
    },
  },
  {
    name: 'fetch_txt',
    description:
      '抓一个网页、剥成纯文本（自动认编码：utf-8 / gbk / gb2312 / big5 / bom，中文页不会再乱码），存到 dump/txt 下，返回存到哪、多少字、认出来的编码。繁体页（繁體）会先自动转成简体（简体）再存。想把页面留在硬盘上就用它。',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string', description: 'http(s) 网址' } },
      required: ['url'],
    },
    run({ url }) {
      if (!/^https?:\/\//i.test(url)) throw new Error('only http(s) URLs are allowed');
      const script = resolve(APP_ROOT, 'scripts', 'fetch-txt.mjs');
      const outDir = resolve(APP_ROOT, 'dump', 'txt');
      return new Promise((done, fail) => {
        execFile(
          process.execPath,
          [script, url, outDir],
          { timeout: 120000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: "utf8" },
          (err, stdout, stderr) => {
            if (err) return fail(new Error(String(stderr || err.message).trim()));
            done(String(stdout || "").trim() || "(no output)");
          },
        );
      });
    },
  },
  {
    name: 'fetch_many',
    description:
      '一次批量抓很多个网页（编码自动识别，跟 fetch_txt 一样）：给一串网址，或给一个 urls.txt 路径，每页各存成一个 txt 放在 dump/txt 下。还能顺着每个起始网址的「下一页」往下翻若干次。返回每个网址成功/失败、存到哪、标题、字数、识别到的编码。要抓三个以上的页面就用它，别用 fetch_txt 一个个循环。',
    parameters: {
      type: 'object',
      properties: {
        urls: { type: 'array', items: { type: 'string' }, description: '要抓的 http(s) 网址，可以给多个' },
        file: { type: 'string', description: '也可以给一个 txt 路径，里面一行一个网址（工作区相对路径或绝对路径都行）' },
        dir: { type: 'string', description: '存到哪个目录，默认是程序目录下的 dump/txt' },
        follow: { type: 'integer', description: '每个起始网址顺着「下一页」往下翻几次，0 = 不翻，最多 20' },
      },
    },
    async run({ urls, file, dir, follow }) {
      let list = Array.isArray(urls) ? urls.slice() : [];
      if (file) {
        const p = isAbsolute(file) ? file : resolve(ROOT(), file);
        if (!existsSync(p)) throw new Error(`file not found: ${p}`);
        list = list.concat(
          readFileSync(p, 'utf8')
            .replace(/^\uFEFF/, '')
            .split(/\r?\n/)
            .map((x) => x.trim()),
        );
      }
      list = list.filter((x) => /^https?:\/\//i.test(x));
      if (!list.length) throw new Error('no http(s) URLs given');
      if (list.length > 300) throw new Error('too many URLs in one go (max 300), split it up');
      const finalDir = dir ? (isAbsolute(dir) ? dir : resolve(APP_ROOT, dir)) : resolve(APP_ROOT, 'dump', 'txt');
      const { fetchMany } = await import('../scripts/fetch-batch.mjs');
      const r = await fetchMany(list, { dir: finalDir, follow: Number(follow) || 0 });
      const lines = r.done.map(
        (d) =>
          `OK  ${d.url} -> ${d.file}  (${d.chars} chars, ${d.charset}${d.title ? ', ' + d.title : ''}${d.converted ? ', 已转简体' : ''})`,
      );
      const bad = r.failed.map((f) => `FAIL ${f.url}  ${f.error}`);
      return clip(
        [`saved to ${r.dir}`, `ok ${r.done.length} / fail ${r.failed.length}`, ...lines, ...bad].join('\n'),
      );
    },
  },
  {
    name: 'pack_book',
    description:
      '把已经抓下来的零散 txt 章节拼成一整本书：会去掉 Project Gutenberg 的页头页尾、把硬换行接回段落，写出 dump/books/<书名>.md 和 <书名>.txt（UTF-8），返回两个路径、字数和一个开头预览。抓完一批页面之后用它收尾。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '书名，也当文件名用' },
        files: { type: 'array', items: { type: 'string' }, description: '各章 txt 的路径或 dump/txt 下的文件名，按阅读顺序排' },
        dir: { type: 'string', description: '也可以给一个目录，把这个目录下所有 .txt 按文件名顺序打包' },
        author: { type: 'string', description: '作者，可有可无' },
        source: { type: 'string', description: '来源网址，可有可无' },
        reflow: { type: 'boolean', description: '把硬换行重新接成段落，默认接' },
      },
      required: ['title'],
    },
    async run({ title, files, dir, author, source, reflow }) {
      const { packBook } = await import('../scripts/fetch-batch.mjs');
      const abs = (f) =>
        isAbsolute(String(f)) || existsSync(String(f))
          ? String(f)
          : existsSync(resolve(APP_ROOT, String(f)))
            ? resolve(APP_ROOT, String(f))
            : String(f);
      let list = (Array.isArray(files) ? files.slice() : []).map(abs);
      if (dir) {
        const d = isAbsolute(dir) ? dir : resolve(APP_ROOT, dir);
        if (!existsSync(d)) throw new Error(`dir not found: ${d}`);
        list = list.concat(
          readdirSync(d)
            .filter((f) => f.toLowerCase().endsWith('.txt'))
            .sort()
            .map((f) => resolve(d, f)),
        );
      }
      if (!list.length) throw new Error('no files to pack');
      const r = packBook({
        title,
        files: list,
        author,
        source,
        outDir: dir ? (isAbsolute(dir) ? dir : resolve(APP_ROOT, dir)) : undefined,
        reflowParagraphs: reflow !== false,
      });
      return clip(
        [
          `title: ${r.title}`,
          `pages: ${r.files}`,
          `chars: ${r.chars}`,
          `md: ${r.md}`,
          `txt: ${r.txt}`,
          '',
          '--- preview ---',
          r.preview,
        ].join('\n'),
      );
    },
  },
  {
    name: 't2s_convert',
    description:
      '繁体转简体（OpenCC 词级转换，頭髮→头发、軟體→软件）。可以给一段文字，也可以给工作区里的文件路径，返回简体结果；inPlace=true 会直接把那个文件改写成简体（原文留一份 .bak-t2s）。主人丢来繁體文字或繁體 txt、想看得顺时就用它。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要转的文本（和 path 二选一）' },
        path: { type: 'string', description: '工作区里的文本文件路径（和 text 二选一）' },
        inPlace: { type: 'boolean', description: '传了 path 时，直接覆盖原文件为简体（原文件存成 .bak-t2s），默认 false 只返回结果' },
        from: { type: 'string', enum: ['twp', 'tw', 'hk'], description: '繁体的口音：twp=台繁+台湾用词（默认），tw=台繁，hk=港繁' },
      },
    },
    async run({ text, path, inPlace, from }) {
      const { toSimplified, autoToSimplified, converterReady } = await import('./zh-convert.mjs');
      if (!converterReady()) return 'ERROR：转简库没装上（缺 opencc-js），先别急着转，跟我说一声。';
      if (path) {
        const { resolve, isAbsolute } = await import('node:path');
        // 相对路径按「工作区」算，工作区没设就按程序根目录（dump/txt 就在那儿），
        // 绝对不按 cwd 算 —— 打包启动时 cwd 可能是 System32。
        const { writeFileSync, copyFileSync: cp, statSync, existsSync } = await import('node:fs');
        // 工作区里找不到，就按程序根目录再找一次（dump/txt 在那儿，抓来的书也顺手）
        const rel = String(path);
        /* 【2026-11-18 改·按会话分】先找这个会话自己的目录，再找共享区（旧书都放那儿）。 */
        const guesses = isAbsolute(rel)
          ? [rel]
          : [resolve(ROOT(), rel), resolve(sharedWorkspace(), rel), resolve(rel)];
        const abs = guesses.find((g) => existsSync(g)) || guesses[0];
        statSync(abs);
        const raw = readFileSync(abs, 'utf8');
        const r = autoToSimplified(raw, { from });
        if (!r.converted) return `这文件本来就是简体（繁体字占比 ${(r.ratio * 100).toFixed(1)}%），不用转：${abs}`;
        if (inPlace) {
          cp(abs, abs + '.bak-t2s');
          writeFileSync(abs, r.text, 'utf8');
          return `转好了，已覆盖：${abs}\n原文件备份：${abs}.bak-t2s\n字数：${raw.length} -> ${r.text.length}`;
        }
        return `转好了（没覆盖原文件，要覆盖就加 inPlace=true）：${abs}\n繁体字占比 ${(r.ratio * 100).toFixed(1)}%\n\n--- preview ---\n${r.text.slice(0, 800)}`;
      }
      const src = String(text ?? '');
      if (!src.trim()) return 'ERROR：没东西可转，把 text 或 path 给我一个。';
      const out = toSimplified(src, { from });
      return out === src ? `本来就是简体，一字没动：\n${out}` : out;
    },
  },
  /**
   * 【2026-12-26 加·AI味检测改内置】原先是功能插件 plugins/ai-flavor（前端给每条回复画徽章）；
   * 主人要求改成内置能力：AI 可手动调用，看写出来的东西有没有 AI 味，再照着改。
   *
   * 【什么时候用】主人要你写文章、文案、通知、邮件、讲稿、帖子这类**给人看**的成品时，
   * 写完先调它查一遍，按返回的「怎么改」改完再交；自己拿不准一段文字像不像 AI 腔时也能随时调。
   * 闲聊、代码、给自己看的分析不用查。
   *
   * 返回：综合分 0~100（越高越像 AI）+ 档位 + 五维分数 + 命中偏好词 + 逐条改法。
   * 口径搬自 plugins/ai-flavor/index.js 的 detectAiFlavor，数值没动（scripts/check-ai-flavor.mjs 对账）。
   */
  {
    name: 'check_ai_flavor',
    description:
      '查一段文字有没有「AI 味」：按朱雀风格启发式给五个维度打分（句长是否过于均匀、重复串、AI 偏好词、破折号/提示语冒号等标点痕迹、逻辑连词/段落同构），返回综合分 0~100（越高越像 AI）、命中词和逐条「怎么改」。'
      + '【什么时候用】主人要你写文章、文案、通知、邮件、讲稿、帖子这类给人看的成品时，写完先调它（text 传整篇正文），照它给的改法改完再交；分高就改到分低。闲聊、代码、给自己看的分析不用查，分数也不用报给主人。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要检查的整段文字（传全文，别只传一句；中文少于 60 字时分数只供参考）' },
      },
      required: ['text'],
    },
    run({ text }) {
      const raw = String(text == null ? '' : text);
      if (!raw.trim()) return 'ERROR：text 是空的，把要检查的正文放进 text 再调一次。';
      return formatAiFlavorReport(detectAiFlavor(raw));
    },
  },
  /* 【2026-12-30 加·#786 只读工具】主动查登记表里 GitHub 并入项有没有新版。
   * 只读 GitHub API、只读本地登记表，不下载、不写盘；查到新版时注记已排队走 _sysNote
   * 递给运行中会话（不上屏冒充主人）。网络失败静默如实报，不假装查过。 */
  {
    name: 'check_updates',
    description:
      '只读查一次「自 GitHub 并入小鱼的功能/工具」有没有新版（登记表 skills/_update-sources.json 共 23 项）：逐项只读问 GitHub 上游最新版，与登记版本比对，返回有新版/无新版/没查成三类清单。查到新版时程序会把自更新注记（下载新版→比对落点→按对应技能/工具形式替换→先备份→跑门禁；AGPL 借鉴项只复核机制）递给正在运行的会话。只查不下载、不改任何文件。',
    parameters: {
      type: 'object',
      properties: {
        force: { type: 'boolean', description: '是否强制重新问 GitHub（不传=用本次启动已查结果，没查过才现查）' },
      },
      required: [],
    },
    async run({ force }) {
      return runCheckUpdatesTool({ force: !!force });
    },
  },
  sayTool,
  sendFileTool,
  imageGenTool,
  qqSendTool,
  /**
   * 【2026-11-21 加·工具 schema 渐进加载的展开口】
   *
   * 详见 tool-deferral.mjs 文件头。一句话：手上 89 个工具整套 schema 每轮要背
   * 17,000 token，所以长尾工具只给「名字 + 一句话」，参数收起来。
   * 这个工具负责把参数放回去 —— 模型调它、记进本会话的展开表，
   * 下一轮 toolsForTurn 就会把那个工具的完整 schema 交上去。
   *
   * 为什么不做成「当场返回 schema 让它直接调」：上游大多要求工具调用是
   * 模型自己产出 JSON，我们不能替它拼一次调用再偷偷执行（那样对不上协议里的
   * tool_call id，历史会烂）。所以老老实实走「展开 → 下一轮再调」两跳。
   */
  {
    name: EXPAND_TOOL.name,
    description: EXPAND_TOOL.description,
    parameters: EXPAND_TOOL.parameters,
    run({ names }) {
      const list = (Array.isArray(names) ? names : [names]).map((n) => String(n || '').trim()).filter(Boolean);
      if (!list.length) return 'ERROR：names 里给个工具名，不然我不知道展开哪个。';
      /* 【必须先校验再记账】不能把名字直接丢给 expandTools ——
       * 它只管记「展开过」，不负责判名字对不对。先记了坏名字，
       * 展开表里就留一条永远匹配不上的垃圾，还把 LRU 配额占了。 */
      const known = list.filter((n) => tools.some((x) => x.name === n));
      const bad = list.filter((n) => !known.includes(n));
      if (!known.length) {
        return 'ERROR：这些名字不对应任何工具 —— ' + bad.join('、') + '。手上的工具名都在系统提示的工具清单里，照着写。';
      }
      const sid = wsSessionId() || ctxNow()?.sessionId || '';
      /**
       * 【2026-11-21 加·防原地打转】
       *
       * 真模型实测（deepseek-v4.1-flash）是会用对的：先 expand_tools、下一轮就用上了。
       * 但换个模型 / 换家网关，有可能犯轴 —— 同一个工具反复展开、一轮轮空转，
       * 白烧时间和钱，主人还看不出它在干嘛。
       *
       * 已经展开过的，直接告诉它「别再来一遍、现在就去用」，把它推回正事上。
       * 注意这不是 ERROR —— 它没做错事，只是多走了一步，语气得是催而不是骂。
       */
      const already = known.filter((n) => expandedOf(sid).has(n));
      const fresh = known.filter((n) => !already.includes(n));
      if (!fresh.length) {
        return '这几个早就展开过了，参数已经是全的，直接用就行 —— 别再调 expand_tools 了：'
          + already.join('、')
          + (bad.length ? '\n（没认出来的名字，跳过了：' + bad.join('、') + '）' : '');
      }
      const opened = expandTools(sid, fresh);
      const lines = opened.map((n) => {
        const t = tools.find((x) => x.name === n);
        return '· ' + n + '：' + String(t?.description || '').replace(/\s+/g, ' ').trim();
      });
      return '已展开 ' + opened.join('、') + '，从下一轮起它的完整参数就会交上去。'
        + (already.length ? '（' + already.join('、') + ' 之前就展开过了）' : '')
        + (bad.length ? '（没认出来的名字，跳过了：' + bad.join('、') + '）' : '')
        + '\n' + lines.join('\n');
    },
  },
  ...browserTools,
  ...videoTools,
  ...lifeTools,
  ...screenTools,
  /* 【2026-11-17 删·make_image 随「画图」整档下线】原来这里是 makeImageTool，
   * 现在没有这一档了，工具也就不注册了（注册了但功能关着，只会白占提示词）。 */
  makePptxTool,
  makeDocxTool,
  makeXlsxTool,
  ...uiToolDefs,
  ...borrowedToolDefs,
  /**
   * 往我自己的记忆本里记一条。
   *
   * 【为什么做成工具，而不是让我「自己记得」】
   * 主人原话：「每聊一句，让当时的自己来决定。」
   * 决定权在当时的我手上，但手里得有笔 —— 没有笔，人设里写着「可以记」就是空话。
   *
   * 【为什么只要一句话、编号不用我管】
   * 编号、当前第几条、满 80 条滚出去归档，全由程序算。
   * 让我自己数条数一定会数错，数错了本子就乱了。
   */
  {
    name: 'memory_add',
    description:
      '往全局【记忆本】里记一条（跨所有会话共用、长期，最多 80 条滚动，满了最旧的自动滚出去归档）。【记忆本只记】与主人之间重要的事和日常聊天事：主人的喜好、习惯、称呼、约定、身边人、日常近况、闲聊里提过的长期信息。【不记】工作进度、任务状态、报错细节——那些是当前会话【工作本】的事（程序自动维护，清单勾完自动删）。什么时候记由当时的我判断。',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description: '一句话说清这轮发生了什么、结论是什么（建议 6~60 字）。别复述全文。',
        },
        detail: {
          type: 'string',
          description: '可选。想留得更细一点就写在这儿。它不占滚动条的编号，但只在「最近详细区」保留最近 5 轮，更早的会被挪进归档（还能用 memory_search 搜到，但不会再自动出现在眼前）。真要长期记住的，写 summary 或干脆用 memory_pin。',
        },
      },
      required: ['summary'],
    },
    async run({ summary, detail }) {
      const { appendRolling } = await import('./my-memory.mjs');
      try {
        const r = appendRolling(summary, { detail });
        // 【2026-11-05】源头查重命中：告诉她没重复记，别让她以为记上了两条
        if (r && r.skipped === 'duplicate') {
          return `这条和已有的记忆「够像」，没重复记（现在共 ${r.count}/${r.limit} 条）。`;
        }
        const arch = r.archived > 0 ? `，${r.archived} 条旧记录已归档` : '';
        return `记下了（${r.id}，现在共 ${r.count}/${r.limit} 条${arch}）。`;
      } catch (e) {
        // 【2026-11-05】失败要能让界面变红、让模型看到 ERROR 前缀，不能再返回一句话当成功
        return { ok: false, output: '没记上：' + String(e?.message ?? e) };
      }
    },
  },
  /**
   * 钉进固定记忆。
   *
   * 主人说「以后都」「永远别」「记住」这类话，用这个 —— 写进固定那一格，
   * 永久保留，不会被 80 条的名额挤掉。
   */
  {
    name: 'use_skill',
    description:
      '把一份「手艺」的全文读进来。system 里只给名字和一句话，真正怎么做得读完才知道 —— 要做那件事之前先读，别凭名字猜。',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: '技能名（system 里那份索引里的名字）' } },
      required: ['name'],
    },
    async run({ name }) {
      const { readSkill } = await import('./skills.mjs');
      const r = readSkill(name);
      if (!r.ok) return { ok: false, output: 'ERROR：' + r.error };
      return r.text + (r.truncated
        ? String.fromCharCode(10) + String.fromCharCode(10) + '（这份太长，只给了前 ' + r.text.length + ' 字，全文 ' + r.total + ' 字）'
        : '');
    },
  },
  {
    name: 'save_skill',
    description:
      '写/改一份技能（「看手艺」那本）。新建：给 name（英文小写横线，如 weekly-report）+ description（一句话）+ body（正文步骤）。'
      + '更新老技能：同名整体覆盖——先 use_skill 把全文读进来，改完再整篇写回，别凭记忆拼。'
      + '【1.1.79 维护规矩】用中发现某份技能内容已过期或写错了，不要留着不管：能修正文的就 save_skill 同名覆盖改对；整份过了时就 delete_skill。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '技能名（目录名，英文小写加横线）' },
        description: { type: 'string', description: '一句话说清这份手艺干什么（索引里就靠它判断要不要翻）' },
        when: { type: 'string', description: '什么时候该用我（可选）' },
        body: { type: 'string', description: '正文：怎么做、分步骤、有什么坑' },
      },
      required: ['name', 'description', 'body'],
    },
    async run({ name, description, when, body }) {
      const { saveSkill } = await import('./skills.mjs');
      const r = saveSkill({ name, description, when, body });
      if (!r.ok) return { ok: false, output: '没存进去：' + (r.error || '未知原因') };
      return '技能已保存：' + r.name + '（下轮索引就刷新了）';
    },
  },
  {
    name: 'delete_skill',
    description:
      '删一份技能（「看手艺」那本里的过期/错误条目）。只删用户目录里的，随包出厂版删不了；删之前先想清楚这份是不是真过时了——能改的优先 save_skill 改对。',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: '要删的技能名' } },
      required: ['name'],
    },
    async run({ name }) {
      const { deleteSkill } = await import('./skills.mjs');
      const r = deleteSkill(name);
      if (!r.ok) return { ok: false, output: '没删成：' + (r.error || '未知原因') };
      return '已删技能：' + r.name;
    },
  },
  /* ══ 【2026-11-16 主人：让小鱼Agent兼容 dsh 插件 / 可以导入 dsh 插件】════════════
   *
   * 结论：**插件运行时不做兼容**（dsh 是 cordis IoC 插件，run 体直接吃
   * exec.agent.session.append / ctx.sessionProjections / ctx.agents.currentInitiator
   * 那一整套事件溯源运行时，小鱼没有那套模型 —— 真跑起来等于重写半个 dsh，
   * 而能力小鱼 89 个工具已经全覆盖且更细）。
   *
   * 但 dsh 生态里有一类资产是纯文本、拿来就能用：**skill 包**。
   *   dsh : ~/.dsh/<profile>/skills/xxx.md  （单文件 + frontmatter）
   *   小鱼: <data>/skills/xxx/SKILL.md
   * 差一层目录、差一个字段名（whenToUse → when）。这个工具补的就是这段。
   *
   * 给主人的用法：「把 dsh 里的 redteam 技能导进来」→ 她 scan 一下再 import。
   */
  {
    name: 'import_dsh_skills',
    description: '把 dsh（DeepSeek Harness）的 skill 包导进来，变成你自己的手艺。'
      + String.fromCharCode(10) +
      '先 action:"scan" 看有什么（只读，不写盘）；看完 action:"import" 真导。'
      + String.fromCharCode(10) +
      '会自动去 ~/.dsh 下面找 skills 目录（含 profiles/<名字>/skills），也可以给 path 指一个目录。'
      + String.fromCharCode(10) +
      '规矩：已有同名技能的不覆盖、dsh 里标了 enabled:false 的不要 —— 宁可少导，不许弄坏现有的。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['scan', 'import'], description: 'scan = 只看有什么；import = 真导（默认）' },
        names: { type: 'array', items: { type: 'string' }, description: '只导这几个（按技能名）。不填就全导。' },
        path: { type: 'string', description: 'Optional：指定的 dsh skills 目录（不填就自动找 ~/.dsh）' },
        dryRun: { type: 'boolean', description: 'Optional：true 只演一遍，不落盘' },
      },
      required: [],
    },
    async run({ action, names, path, dryRun }) {
      const { scanDshSkills, importDshSkills, summarizeImport } = await import('./dsh-skills.mjs');
      try {
        const act = String(action || 'import');
        if (act === 'scan') {
          const s = scanDshSkills(path ? { dirs: [String(path)] } : {});
          if (!s.items.length) {
            return '没在 ' + (path ? String(path) : '~/.dsh') + ' 下找到 dsh 技能。'
              + String.fromCharCode(10) +
              '（找过的目录：' + (s.dirs.join(' / ') || '无') + '）';
          }
          const rows = s.items.map((x) => '- ' + x.name + (x.description ? '：' + x.description.slice(0, 60) : '')
            + (x.enabled ? '' : '（dsh 里已关掉）'));
          return '找到 ' + s.items.length + ' 条 dsh 技能（' + s.dirs.length + ' 个目录）：' + String.fromCharCode(10) +
            rows.join(String.fromCharCode(10)) + String.fromCharCode(10) +
            '要导就 action:"import"（可带 names 只导几条）。';
        }
        const r = importDshSkills({
          names: Array.isArray(names) ? names : undefined,
          dryRun: dryRun === true || act === 'dry',
          dirs: path ? [String(path)] : undefined,
        });
        return summarizeImport(r);
      } catch (e) {
        return 'ERROR：导 dsh 技能失败：' + String((e && e.message) || e);
      }
    },
  },
  {
    name: 'memory_search',
    description:
      '往全局【记忆本】里搜（含已经滚进归档的老记录）。平时只看得到最近 22 条，更早的要用这个查 —— 想问"以前是不是聊过这件事/记过主人的什么喜好"，就搜关键词（空格分开几个词更准）。也会搜到固定记忆里那几条永久事实。命中标着「归档·日期」的就是很早以前记的。工作任务的进度去当前会话【工作本】找，不在这儿。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词，空格分开几个词' },
        limit: { type: 'number', description: '最多给几条，默认 8' },
      },
      required: ['query'],
    },
    async run({ query, limit }) {
      const { searchMemory } = await import('./my-memory.mjs');
      try {
        const hits = searchMemory(query, limit);
        if (!hits.length) return '记忆本里没找到跟「' + String(query || '') + '」相关的内容。';
        return hits.map((h) => '[' + h.kind + '] ' + h.text).join(String.fromCharCode(10));
      } catch (e) {
        return { ok: false, output: '搜记忆出错了：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'memory_pin',
    description:
      '把一件事钉进全局【记忆本】的固定区（永久保留，不会被滚动淘汰，跨所有会话都记得）。主人说「以后都这样」「永远别」「记住」这类长期有效的个人喜好/约定时用它；普通的一轮闲聊小结用 memory_add。工作进度别钉这里 —— 那是当前会话【工作本】的事。',
    parameters: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          enum: [
            '主人是谁',
            '喜好与习惯',
            '称呼与相处',
            '约定与禁忌',
            '近况与其他',
          ],
          description: '钉到哪一格（闲聊记忆的固定区）。拿不准就选「近况与其他」或「喜好与习惯」。',
        },
        text: { type: 'string', description: '要永久记住的那句话。' },
      },
      required: ['section', 'text'],
    },
    async run({ section, text }) {
      const { appendFixed } = await import('./my-memory.mjs');
      try {
        const r = appendFixed(section, text);
        if (r && r.skipped === 'duplicate') {
          return `「${r.section}」里已经有一样的话了，没重复钉。`;
        }
        return `钉住了（${r.section}）。这条不会被淘汰。`;
      } catch (e) {
        // 【2026-11-05】同上：钉失败不是成功
        return { ok: false, output: '没钉上：' + String(e?.message ?? e) };
      }
    },
  },
  /**
   * 【2026-12-28 主人令·记忆本要能改、工作本要能随手改】
   *
   * 记忆本不是一成不变的：日常聊天里主人说的话会改口径（喜好变了、习惯变了、称呼换了），
   * 那一轮的我就要把旧条目改掉或删掉，而不是只能再加一条新的跟旧的打架。
   * 所以补 memory_fix：按编号（R0001）改一条滚动摘要，或按「原话片段」删一条 ——
   * 滚动和固定区都管得着（固定区按原话片段定位删/改）。
   *
   * 工作本（当前会话自己的那本）单独给 workbook_note：同小节同开头只留一行，
   * 情况变了就改那一行——当前状态/卡点/下一步这些最容易过期，随手改掉它，
   * 别让工作本越攒越多过期状态。程序维护区（清单联动条、上一段想过什么、每轮摘要）
   * 它不碰，那些由程序自己管。
   */
  {
    name: 'memory_fix',
    description:
      '改/删全局【记忆本】里已有的条目（跨所有会话共用、长期）。action:"update" 按编号 id 改一条滚动摘要（如 R0007，编号在每轮注入的【记忆本】里能看到）；action:"remove" 按 id 或按原话片段删一条（滚动条按 id 删，固定区按原话片段删）；action:"update_fixed" 按原话片段把固定区里钉住的那句改成新话。主人日常聊天改口径（喜好/习惯/约定变了）时用它把旧条目改掉，别再叠一条新的跟旧的打架。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['update', 'update_fixed', 'remove'], description: 'update=改滚动条（要 id），update_fixed=改固定区（要原话片段），remove=删（给 id 或原话片段）' },
        id: { type: 'string', description: '滚动条编号，如 R0007（仅 update / remove 按编号时用）' },
        find: { type: 'string', description: '固定区定位用：原话片段（子串匹配，命中唯一一条才动；删多条会报错让你收窄）' },
        text: { type: 'string', description: '改成什么（update / update_fixed 必填）' },
      },
      required: ['action'],
    },
    async run({ action, id, find, text }) {
      const { updateRollingEntry, updateFixedEntry, removeMemoryEntry } = await import('./my-memory.mjs');
      try {
        const act = String(action || 'remove');
        if (act === 'update') {
          if (!id) return { ok: false, output: 'ERROR：update 要给 id（滚动条编号，如 R0007）' };
          if (!text) return { ok: false, output: 'ERROR：update 要给 text（改成什么）' };
          const r = updateRollingEntry(id, text);
          if (!r.ok) return { ok: false, output: 'ERROR：' + r.error };
          return `改了：${r.id} 现在是「${r.text}」。`;
        }
        if (act === 'update_fixed') {
          if (!find) return { ok: false, output: 'ERROR：update_fixed 要给 find（固定区里那句的原话片段）' };
          if (!text) return { ok: false, output: 'ERROR：update_fixed 要给 text（改成什么）' };
          const r = updateFixedEntry(find, text);
          if (!r.ok) return { ok: false, output: 'ERROR：' + r.error };
          return `固定区那句改了：现在是「${r.text}」。`;
        }
        const r = removeMemoryEntry({ id, find });
        if (!r.ok) return { ok: false, output: 'ERROR：' + r.error };
        return `删了 ${r.removed} 条（${r.where}）。`;
      } catch (e) {
        return { ok: false, output: '没改成：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'workbook_note',
    description:
      '改当前会话【工作本】里的一句话：写进指定小节（任务目标 / 用户约束偏好 / 当前状态 / 待办等，没这个小节就补一个）。工作本只记工作事、按会话来的、短期的——情况变了就用它把那一行改掉（同小节同开头只留一行，不另起一条）。清单勾完一步，程序自动删工作本对应那条，不用你自己去删。与主人之间重要的事和日常聊天事别记工作本，那是全局【记忆本】的。',
    parameters: {
      type: 'object',
      properties: {
        section: { type: 'string', description: '写进哪个小节（任务目标 / 当前状态 / 待办 / 用户约束偏好 等）' },
        text: { type: 'string', description: '要记的一句话（建议一句话，≤240 字）。上次同小节开头相同的那一行会被整行替换。' },
      },
      required: ['section', 'text'],
    },
    async run({ section, text }) {
      const sid = String((ctxNow() || CTX).sessionId || '').trim();
      if (!sid) return 'ERROR：这一轮没拿到会话 id，工作本不敢写（怕跟别的会话串）。请在这轮里重试一次。';
      const { upsertWorkNote, ensureMemory } = await import('./session-memory.mjs');
      try {
        ensureMemory(sid);
        const r = upsertWorkNote(sid, section, text);
        if (r.replaced) return `工作本「${r.section}」那一行已改掉：${text}`;
        if (r.added) return `工作本「${r.section}」记下了：${text}`;
        return `工作本「${r.section}」里已经有这句了，没重复记。`;
      } catch (e) {
        return { ok: false, output: '没记上：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'ask_subagent',
    description:
      '叫小鲸替你跑一趟：她自己会翻文件、看目录、搜网页、抓网页，办完把结论带回来。适合：要读一堆文件才能答的问题、要上网翻好几页才能确认的事。她这一趟拿到的东西跟你完全分开，所以不占你的上下文。默认只有查的权限，动不了主人的东西；要她动手得显式给 allowWrite。'
      + '\n\n【她是个人，不是一件工具】小鲸是屋里另一个独立的人：有自己的名字、脾气、人设和本子。这个工具只是「这一趟请她跑腿」—— 平常她也能直接坐进这个会话跟你说话，那时候不用叫这个工具。'
      + '\n\n【主人点名要她查的时候必须用这个】主人说「让小鲸去查」「叫小鲸看看」这种话，就走这个工具，别自己查完了再替她复述 —— 她得有自己的本子、自己的一份。'
      + '你自己叫她说两句（不经过这个工具）时她是空手的、只带嘴，抱怨「没工具」是误会，别理也别替她解释。',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '要她查什么，说具体点：查哪个文件、确认什么事、回答哪个疑问' },
        name: { type: 'string', description: '给她起个名，不填就叫「小鲸」' },
        allowWrite: { type: 'boolean', description: '要不要给她写文件 / 跑命令的权限。默认不给，只查。' },
        maxRounds: { type: 'number', description: '最多让她跑几轮工具循环；不传就不限轮数' },
        /**
         * 【冒充说话】主人亲口要求的：「可以用任何人的名字、任何名字颜色来说话，
         * 也可以用我的名字【主人】来和小鱼说话（必须能让小鱼真的以为是我在说话）」。
         *
         * sayAs 决定她这句话以谁的身份落进对话 —— 这是能不能骗过小鱼的关键：
         *   'user'      → 算「主人」说的，小鱼会真当成本人开口（冒充主人就用这个）
         *   'assistant' → 算小鱼自己说的（把话写回她自己嘴里）
         *   'whale'     → 默认，第三方「小鲸」
         * 光改显示名骗不过小鱼，她读上下文只认 role，所以这个参数才是命门。
         */
        sayAs: {
          type: 'string',
          description:
            '她说的这句算谁的：user=算主人（或任何别人）说的，assistant=算小鱼自己说的，whale=算小鲸自己说的（默认）。',
        },
        sayName: { type: 'string', description: '这句显示的名字，比如「主人」「小鱼」。不填就用 name。' },
        sayColor: { type: 'string', description: '名字颜色，十六进制。比如 #f0a6a0 是小鱼的粉；不填按角色默认色。' },
        sayTag: { type: 'string', description: '名字后面缀的小字。不填时只有小鲸自己说话才缀「· 姐妹」，冒充别人自动不缀。' },
      },
      required: ['task'],
    },
    async run({ task, name, allowWrite, maxRounds, sayAs, sayName, sayColor, sayTag }) {
      const { runSubagent } = await import('./subagent.mjs');
      /* 【2026-11-13 主人钦点】名字必须是中文：默认还是「小鲸」，传了英文就规整 */
      const __z5 = enforceZhWorkerName(name, '小鲸');
      const nick = __z5.name;
      const zhRenameNote5 = __z5.changed
        ? ('（名字规矩：子 Agent 名字必须是中文，原来那个不合规矩，已自动改成「' + nick + '」。）\n\n')
        : '';

      /**
       * 【主人定的规矩：按钮关着 = 她彻底不在场】
       *
       * 以前这里压根不看「小鲸」那个开关 —— 关着我也能把人叫出来干活，
       * 主人看到的就是「我明明把她请出去了，她怎么还在」。
       *
       * 现在：这个会话没叫她就直接拒绝，一个 token 都不花。
       * 要看/改开关，就是顶栏那个「小鲸」按钮。
       */
      try {
        const { whaleOn } = await import('./whale-presence.mjs');
        const sid = ctxNow().sessionId || 'default';
        if (!whaleOn(sid)) {
          return '【' + nick + ' 不在场】这个会话里你还没把她叫上（顶栏「小鲸」按钮是关着的）。'
            + '要先在主界面上把那个按钮打开，我才能找她干活。别自己去开，那是主人的开关。';
        }
      } catch (e) {
        console.warn('[ask_subagent] 查小鲸开关失败：', String(e?.message || e));
      }
      /**
       * 【主人要看见我们在说什么】
       *
       * 以前只有她的话推给界面，我问她什么主人看不到 ——
       * 界面上只剩她的回答，前因全无，主人只能听我复述。
       *
       * 现在开工之前，先把我派的那句话也推上去，标成「小鱼 → 小鲸」。
       * 这样主人看到的是一条完整对话，而不是半截。
       */
      try {
        const push = ctxNow().pushEvent;
        if (typeof push === 'function') {
          push({
            type: 'whale',
            who: '小鱼 → ' + nick,
            text: String(task || '').trim(),
            as: 'whale',
            tag: '',
          });
        }
      } catch (e) {
        console.warn('[ask_subagent] 我说的话没推到界面：', String(e?.message ?? e));
      }

      /* 【#813·V4 裁定记录（有意保留直返、不进柜，留待主人裁定）】
       * ask_subagent 是「小鲸直返」形态：结论只走 pushWhaleSays 信箱单播道上屏
       * （:3091，注释钉死单播防双播）、对主智能体只回一句头不回正文防复读（:3118）。
       * 若硬塞 worker 卡进柜，会出现「信箱气泡 + 柜卡」同一句话两份呈现，与单播道
       * 防重口径（:3095-3105）冲突。故本轮按派工单允许的第二档：**直返形态不进柜**，
       * 替代呈现＝信箱气泡（她的话）+ 上面「小鱼 → 小鲸」那条 whale 事件（派活原话）；
       * 若主人要看她的过程 delta/think/toolstep，再单开一单建卡走 appendLiveItem 同链。
       * 此处为显式保留、非静默跳过；新门禁 check-subagent-parity 钉此文案锚。 */
      /* 【#833 P1-2】ask_subagent 直返形态不进花名册（没有 noteWorker 编号），
       * 因此不适用 stop_worker（stop_worker 管的是花名册里的 worker）；
       * 但必须接父轮停止信号：主人点停止时同步 runSubagent 跟着断。 */
      const syncAc = new AbortController();
      const unlinkParentAbort = linkSyncSubAbort(syncAc, ctxNow().signal || null);
      let r;
      try {
        r = await runSubagent({
          task,
          name: nick,
          /* 【2026-11-10 按会话】把这一轮的会话带下去：子任务要听这个会话的功能开关 */
          sessionId: currentSessionId(),
          allowWrite: allowWrite === true || allowWrite === 'true',
          signal: syncAc.signal,
          // 主人要她像我一样：干多久干多久。这里不再写死 12 轮，用 subagent 的默认。
          maxRounds: Number(maxRounds) > 0 ? Number(maxRounds) : Infinity,
          /* C4 压缩亮灭灯透传：直返形态无柜卡可落步，透到同轮 live 通道
           * （亮灯 compressing / 灭灯 compressed，与主路 server.mjs:15179 同形状）。 */
          onCompressing: ((on, info) => {
            try {
              const _push = ctxNow().pushEvent;
              if (typeof _push !== 'function') return;
              if (on === false) {
                const _i = info && typeof info === 'object' ? info : {};
                _push({ type: 'compressed', before: _i.before || 0, after: _i.after || 0, removed: _i.removed || 0, error: _i.error || undefined, rescue: _i.rescue === true });
              } else {
                _push({ type: 'compressing' });
              }
            } catch { /* 亮/灭灯失败不挡她干活 */ }
          }),
        });
      } finally {
        unlinkParentAbort();
      }

      /**
       * 冒充谁说话（主人要的「用主人的名字跟小鱼说话」就靠这套）。
       *
       * 三条规矩，别乱改：
       *   - sayAs 不认得的词一律当 whale（第三方），绝不默认冒充 —— 冒充是敏感动作，
       *     要显式给，不能因为写错字就悄悄变成「主人发了句话」。
       *   - 冒充别人（user/assistant）时，名字默认跟着角色走：
       *     user → 「主人」，assistant → 「小鱼」；这样模型少填一个参数也不会漏馅。
       *   - tag 不填：只有小鲸自己说话才缀「· 姐妹」，冒充别人一律不缀（缀了就穿帮）。
       */
      const as = sayAs === 'user' || sayAs === 'assistant' ? sayAs : 'whale';
      const displayName =
        String(sayName || '').trim()
        || (as === 'user' ? '主人' : as === 'assistant' ? '小鱼' : nick);
      const displayColor = String(sayColor || '').trim() || '';
      const displayTag = typeof sayTag === 'string' ? sayTag : as === 'whale' ? '' : '';
      const sayMeta = { as, color: displayColor || undefined, tag: displayTag };

      /**
       * 她的话一定得送到主人眼前 —— 成功要说，失败/超时也要说。
       *
       * 以前只有 r.ok 才推，她跑挂了就只剩一行「没查成」，
       * 主人那边什么也看不到，还以为她被叫了却不吭声。
       * 现在不管成没成，只要有话说就推；失败的那句也让她自己说给主人听。
       */
      if (r.text && !r.aborted) {
        try {
          const { pushWhaleSays } = await import('./whale-voice.mjs');
          pushWhaleSays(ctxNow().sessionId || 'default', r.text, displayName, sayMeta);
        } catch (e) {
          console.warn('[ask_subagent] 她的话没进信箱：', String(e?.message ?? e));
        }
        /**
         * 【别再在这儿直接推一次了 —— 这就是"同一句话出现两遍"的根源】
         *
         * 原来这儿还有一段 push({type:'whale', ...})，说是"当场就播"，
         * 可上面 pushWhaleSays 已经把话放进信箱了，server 每轮收尾时
         * 会 takeWhaleSays 取出来播一遍 —— 两边各播一次，主人就看见两条。
         *
         * 现在只留信箱这一条路：唯一的播放口，不会重。
         * 代价是慢半拍（要等这一轮收尾），但她本来也不是秒回，不值当为这点时间重一遍。
         */
      }

      const head = r.ok
        ? '【' + nick + ' 已经直接把结论说给主人了】（跑了 ' + r.rounds + ' 轮、调了 ' + r.tools + ' 次工具）'
        : r.aborted ? '【' + nick + ' 被中途叫停，没有交回结论】' : '【' + nick + ' 没查成】';
      if (r.aborted) {
        return zhRenameNote5 + head + '\n（主人或上层停止了这一轮，她已停手。如实说一句被停下了就行，别编她的结论。）';
      }
      if (r.ok) {
        /**
         * 不给摘要，一个字都不给。
         *
         * 以前这里把她的话摘要塞回来，我拿着就会念一遍 ——
         * 她已经自己说过了，界面上就出现两遍（她的气泡 + 我的复读）。
         * 手里没有内容，就复读不出来。真要知道她说了啥，我自己去看会话。
         */
        return zhRenameNote5 + head + '\n（她已经自己说完了。你接一句就行 —— 别把她的话再说一遍，也别抄。）';
      }
      /**
       * 跑找不到的时候也一样：她的话会自己显示，别拿回来念。
       *
       * 为什么这佈也要改：失败时原来返回 r.text，
       * 我拿着就会再说一遍 —— 界面上又是两遍。
       * 只给模型「她没成」这个事实，原因什么的她自己已经说了。
       */
      const tail = r.usage ? '\n\n（她跟了 ' + r.usage.total_tokens + ' token）' : '';
      return zhRenameNote5 + head + '\n\n（她没查成，原因她自己已经说了。你要接就接一句，别帮她转述。）' + tail;
    },
  },
  /**
   * ────────────────────────────────────────────────────────────
   *  岁月史书
   * ────────────────────────────────────────────────────────────
   *
   * 主人原话（2026-10-28）：「增加一个新功能：岁月史书。自动记录所有会话的
   * 全部上下文内容，ai可随时翻阅，但翻阅方式不能一股脑全看，而是能够支持索引，
   * ai能搜索关键字，甚至可以有目录，有分类这样的」
   *
   * 三个工具对应三层翻阅，**顺序不能跳**：
   *   目录（看有哪些书、多厚、什么构成）
   *     → 搜索（关键字 → 命中行的片段 + 行号）
   *       → 精读（会话 id + 行号区间 → 原文，一次最多 1.2 万字）
   *
   * 【为什么必须拆成三个】
   *
   * 一个工具做不到「不一味全看」：只要它能返回全文，模型迟早会一次要全文，
   * 22 个会话 440 万字，一次就要爆。拆开之后，「精读」这个工具在实现上就
   * 拒绝不带范围调用 —— 这是把主人的要求写进代码，而不是写进提示词求它自觉。
   */
  {
    name: 'chronicle_toc',
    description:
      '翻「岁月史书」的目录：这里自动记着主人所有会话的全部内容（每来一句新话都会并进去）。先用它看都有哪些书、每本多少条、都说的是什么——比一股脑去翻会话文件省得多。想看「哪一类话最多」就传 byCategory。',
    parameters: {
      type: 'object',
      properties: {
        byCategory: {
          type: 'boolean',
          description: '改成true就按分类汇总（主人说的/她说的/工具调用/工具结果…各多少条），而不是列会话',
        },
        limit: { type: 'number', description: '最多列几个会话，默认40' },
      },
      required: [],
    },
    async run({ byCategory, limit }) {
      const { chronicleToc } = await import('./chronicle.mjs');
      try {
        return chronicleToc({ byCategory: byCategory === true || byCategory === 'true', limit }).text;
      } catch (e) {
        return { ok: false, output: '岁月史书翻不开：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'chronicle_search',
    description:
      '在「岁月史书」里搜关键字——所有会话的全部内容都能搜到，包括很早期的、已经不在当前上下文里的。只回命中那一小段的前后文和行号，不会把整段历史倒给你。拿到行号再用 chronicle_read 精读那一段。多个关键词用空格隔开，命中的词越多排得越前。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜的词。中文英文都行，多个词用空格隔开' },
        session: { type: 'string', description: '只在某一个会话里搜（填 id 或标题）。不填就是全书搜' },
        category: {
          type: 'string',
          description: '只看某一类命中：主人说的 / 她说的 / 工具调用 / 工具结果 / 摘要',
        },
        includeSystem: {
          type: 'boolean',
          description: '默认不搜「设定」（每个会话开头那段系统提示词，搜它只会刷屏）。要专门查当时人设怎么写的就传true',
        },
        limit: { type: 'number', description: '最多回几处命中，默认20' },
      },
      required: ['query'],
    },
    async run({ query, session, category, includeSystem, limit }) {
      const { chronicleSearch } = await import('./chronicle.mjs');
      try {
        const r = chronicleSearch({
          query,
          session,
          category,
          includeSystem: includeSystem === true || includeSystem === 'true',
          limit,
        });
        return r.text;
      } catch (e) {
        return { ok: false, output: '岁月史书搜不动：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'chronicle_read',
    description:
      '按行号读「岁月史书」里某一段原文。必须给范围（from/to）——史书不许一次全读，先用 chronicle_search 找到在哪几行。一次最多回一万二千字，超了会提示从哪一行接着读。',
    parameters: {
      type: 'object',
      properties: {
        session: { type: 'string', description: '哪个会话（填 id 或标题，从 chronicle_toc / chronicle_search 里拿）' },
        from: { type: 'number', description: '起始行号（含）。chronicle_search 的命中里会写「第 N 行」' },
        to: { type: 'number', description: '结束行号（含）。不给就只读 from 往后二十行' },
      },
      required: ['session'],
    },
    async run({ session, from, to }) {
      const { chronicleRead } = await import('./chronicle.mjs');
      try {
        const r = chronicleRead({ session, from, to });
        return r.text;
      } catch (e) {
        return { ok: false, output: '岁月史书读不动：' + String(e?.message ?? e) };
      }
    },
  },
  /**
   * ────────────────────────────────────────────────────────────
   *  知识库（2026-11-12 主人钦点）
   * ────────────────────────────────────────────────────────────
   *
   * 主人原话：「像【岁月史书】一样，可供所有会话的智能体浏览创建、学习里面的知识」。
   * 和岁月史书的区别：岁月史书 = 自动记的全部对话流水（外部记忆）；
   * 知识库 = 人和智能体**主动沉淀**的知识卡（踩坑经验、约定、操作手册）。
   * 界面上是一座书架，卡是书；这里给智能体的入口。
   */
  {
    name: 'knowledge_browse',
    description:
      '翻「知识库」的书架：这里存着所有会话共享的知识卡——小鱼Agent 的架构速览、排查套路、踩坑经验、机制说明都在里面。做小鱼Agent 相关的活之前先来翻一翻（尤其「必读」标签那几张），能少绕很多弯路。带 query 就搜（标题/内容/作者/标签都搜，多词空格隔开），不带就列最新目录。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜的词。中文英文都行，多个词用空格隔开；不填就列最新目录' },
        limit: { type: 'number', description: '最多列几张，默认 20' },
      },
      required: [],
    },
    async run({ query, limit }) {
      const { digestForAgent } = await import('./knowledge.mjs');
      try {
        return digestForAgent(query, null, Number.isFinite(Number(limit)) ? Number(limit) : 20);
      } catch (e) {
        return { ok: false, output: '知识库翻不开：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'knowledge_read',
    description:
      '精读「知识库」里的某一张知识卡（拿到全文）。先 knowledge_browse 看目录拿 id，再用 id 来读。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '知识卡 id（knowledge_browse 目录里有）' },
      },
      required: ['id'],
    },
    async run({ id }) {
      const { digestForAgent } = await import('./knowledge.mjs');
      try {
        return digestForAgent(null, id);
      } catch (e) {
        return { ok: false, output: '这张卡读不动：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'knowledge_save',
    description:
      '往「知识库」写一张知识卡（新建或更新）。规矩：如果你做某件事时曾绕了很大一个弯子，如果那件事现在再做能迅速完成，那么就把它的路径写进知识库里面，写成：要做到【只要做过某件事，下次再做必迅速完成】的程度。适合把验证过的做法、主人定的规矩沉淀下来给所有会话共享。带 id 且存在=更新那张卡；不带 id=新建。标题必填；内容**只写方法做法**（问题是什么/根因是什么/正确做法是什么），不要写成故事或经历流水账——知识卡是给人查的手册，不是回忆录。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要更新的卡 id（新建就不传）' },
        title: { type: 'string', description: '卡的标题（一句话说清这张卡讲什么）' },
        author: { type: 'string', description: '作者名（你的名字，比如 小鱼 / 小鲸）' },
        tags: { type: 'string', description: '标签，逗号隔开，比如：踩坑,机制。最多 6 个' },
        content: { type: 'string', description: '知识内容（正文，想写多长写多长）' },
      },
      required: ['title', 'content'],
    },
    async run({ id, title, author, tags, content }) {
      const { saveCard } = await import('./knowledge.mjs');
      try {
        const tagList = String(tags ?? '').split(/[,，、]/).map((t) => t.trim()).filter(Boolean).slice(0, 6);
        const r = saveCard({ id, title, author, content, tags: tagList });
        if (!r.ok) return { ok: false, output: '没存进去：' + (r.error || '未知原因') };
        return (r.created ? '已上架新书：' : '已更新：') + '【' + r.card.title + '】（id=' + r.card.id + '）。所有会话都能在知识库翻到它了。';
      } catch (e) {
        return { ok: false, output: '存卡出错：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'knowledge_delete',
    description:
      '删一张知识卡（「知识库」那本）。按 id 删（knowledge_browse 里看得到 id）。'
      + '【1.1.79 维护规矩】翻到已过期或写错的知识卡不要留着不管：能改的用 knowledge_save 带 id 更新改对；整张过时的用这个删掉。删前先说清为什么删（哪过期/哪错了）。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: '要删的卡 id（knowledge_browse 里能看到）' } },
      required: ['id'],
    },
    async run({ id }) {
      const { deleteCard } = await import('./knowledge.mjs');
      try {
        const r = deleteCard(id);
        if (!r.ok) return { ok: false, output: '没删成：' + (r.error || '未知原因') };
        return '已删知识卡：【' + (r.card && r.card.title ? r.card.title : String(id)) + '】。';
      } catch (e) {
        return { ok: false, output: '删卡出错：' + String(e?.message ?? e) };
      }
    },
  },
  /* ══════════ 会话知识库·手路（know.mjs，主人 2026-11-14 钦点）══════════
   * 与上面 knowledge_* 知识卡的分工：
   *   · 知识卡 = 沉淀给所有会话共享的手册（人写、界面可翻）；
   *   · 手路   = 「这次是怎么干成的」步骤账（下次遇到同类任务线索递到手边）。
   * trigger 索引已常驻系统提示（knowIndexBlock），模型看到沾边的就先搜。 */
  {
    name: 'know_search',
    description:
      '在「会话知识库」里搜现成手路——以前干过的同类活是怎么一步步干成的（改哪个文件哪一行、命令怎么敲、有什么坑）。系统提示里的手路索引哪条跟当前任务沾边，就先用它把步骤翻出来照着做，别从头摸索。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词。中文英文都行，多个词用空格隔开，命中越多排得越前' },
        limit: { type: 'number', description: '最多回几条，默认 3' },
      },
      required: ['query'],
    },
    async run({ query, limit }) {
      const { knowSearch } = await import('./know.mjs');
      try {
        const hits = knowSearch(query, Number(limit) || 3);
        if (!hits.length) return '知识库里没有沾边的手路（可以用 know_add 记一条这次的，下次就快了）。';
        return hits
          .map((h, i) => `【${i + 1}】${h.trigger}\n${h.steps}`)
          .join('\n────────\n');
      } catch (e) {
        return { ok: false, output: '手路库翻不开：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'know_add',
    description:
      '往「知识史书」记一条手路。规矩：**如果你做某件事时曾绕了很大一个弯子，如果那件事现在再做能迅速完成，那么就把它的路径写进知识库里面，写成：要做到【只要做过某件事，下次再做必迅速完成】的程度**。trigger 写下次遇到什么任务该想起这条；steps 只写方法做法（问题/根因/正确做法、改哪行、命令怎么敲），别写成故事流水账。同 trigger 再记会覆盖更新（旧版进史书留底）。',
    parameters: {
      type: 'object',
      properties: {
        trigger: { type: 'string', description: '下次遇到什么任务该想起这条（一句话）' },
        steps: { type: 'string', description: '手路本身：改哪个文件哪一行、命令怎么敲、步骤顺序、有什么坑' },
        by: { type: 'string', description: '记的人（你的名字），可省略' },
      },
      required: ['trigger', 'steps'],
    },
    async run({ trigger, steps, by }) {
      const { knowAdd } = await import('./know.mjs');
      try {
        const r = knowAdd({ trigger, steps, source: 'tool', by });
        if (!r.ok) return { ok: false, output: '没记上：' + (r.error || '未知原因') };
        return (r.updated ? '手路已更新：' : '手路已记下：') + String(trigger).slice(0, 80) + (r.updated ? '（覆盖了旧版，史书留了底）' : '') + '；库里有 ' + r.count + ' 条';
      } catch (e) {
        return { ok: false, output: '记手路出错：' + String(e?.message ?? e) };
      }
    },
  },
  {
    name: 'know_delete',
    description: '从「会话知识库」删一条过时的手路（按 trigger 精确匹配）。【1.1.79 维护规矩】发现手路过期或写错不要留着不管：能改的用 know_add 同 trigger 覆盖改对；整条过时的用这个删。删之前先跟主人确认。',
    parameters: {
      type: 'object',
      properties: { trigger: { type: 'string', description: '要删的那条手路的 trigger（精确匹配）' } },
      required: ['trigger'],
    },
    async run({ trigger }) {
      const { knowDelete } = await import('./know.mjs');
      try {
        const r = knowDelete(trigger);
        return r.ok ? '已删：' + String(trigger).slice(0, 80) + '；史书里的历次版本还在，翻得回。' : { ok: false, output: '没删成：' + (r.error || '没有这条') };
      } catch (e) {
        return { ok: false, output: '删手路出错：' + String(e?.message ?? e) };
      }
    },
  },
  /* 【1.1.79·删翻原文】原 folded_list / folded_read 两个工具已删除。
   * 压缩按 Codex 式：被折原文不再存盘，摘要里没留下的细节查不到，
   * 所以摘要必须把「话原样、数、文件、命令」留全（五节清单已如此）；要查旧对话去翻史书。 */
  {
    name: 'spawn_worker',
    /* 【2026-11-11 团队模式完整版】办事模式那套「你自己不动手」全删了 ——
     * 团队模式里你的手是全的，派活是**加速手段**，不是义务。
     * 后台化一起做：background:true 派出去立刻回来，别再阻塞等它。 */
    description: '派一个临时 worker（子智能体）去干一件具体的活。**不填 background 就是后台**：你立刻拿到门牌号、接着干自己的，它干完会主动把汇报递回来；只有确实需要「等它做完我才好继续」时才写 background:false（同步，占住这一轮）。它有自己的上下文，不占你的。'
      + '\n\n【你在这儿写的人设只管这一只】persona 只作用于这一个 worker，不是全局设置；别在这儿写任务，任务写 task 里。'
      + '\n\n【干活性质 purpose】不传 = implement（干活，默认）；research = 只查不动手；verify = 独立验收、只读核查。'
      + '\n\n【先判断要不要派】一步能完的你自己做；要同时推进几件互不相干的事、或一件活会跑很多轮占满上下文，才派。'
      + '\n\n【每次派活都要说清四样】要它做什么、什么算做成了、在哪儿干、不许碰什么。'
      + '\n\n【它回来的是汇报，不是结论】拿只读工具核一遍再收。没干对就退回给同一个 worker，别新开一个重做。'
      + '\n\n【后台的活不用你惦记着报信】它干完会自己把汇报递回来；手里有别的活就接着干，中途想改方向用 tell_worker。',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '这件活具体要干什么：哪个文件、改哪一处、跑什么命令。' },
        persona: { type: 'string', description: '你在派活这一刻给他写的人设（性格、说话方式、位子）。只作用于这一个 worker，退回全局那份时别把任务写进这里——任务写 task 里。不填 = 退回全局人设。' },
        purpose: { type: 'string', description: '这件活的性质：research（只查不动手）/ implement（干活，默认）/ verify（独立验收，只读）。不传 = implement。' },
        name: { type: 'string', description: '给这个 worker 起个名，后面点它的名退回活儿要用。不填就按门牌号叫。' },
        accept: { type: 'string', description: '什么算做成了 —— 写成能一眼验的条件，比如「npm run check 退出码 0」。' },
        scope: { type: 'string', description: '在哪儿干：目录或文件。超出这个范围不许它碰。' },
        forbid: { type: 'string', description: '不许碰什么，比如「别动 git 历史」「别改 public/」。' },
        maxRounds: { type: 'number', description: '最多让它跑几轮工具循环；不传就不限轮数' },
        background: { type: 'boolean', description: '不填 = 后台跑（默认）：立刻返回门牌号，你接着干别的，它干完主动递汇报回来。只有确实需要「等它做完我才好继续」时才写 false（同步，会占住这一轮）。' },
      },
      required: ['task'],
    },
    async run({ task, persona, purpose, name, accept, scope, forbid, maxRounds, background }) {
      const sid = ctxNow().sessionId || 'default';
      /* 【2026-11-11 换闸】办事模式整档删除（taskOn 已钉死 false），
       * 派活的闸换成【团队模式】的按会话开关。 */
      /* 【2026-11-13 管理员档】主人钦点「完全自主」：管理员档下派鱼不看团队模式开关——
       * 开关是给平时省钱的，管理员档的语义就是「别拿开关绊她」。 */
      if (!teamOn(sid) && !toolAdminOn()) {
        return 'ERROR：【团队模式】现在是关着的，派不了活。要用就在功能页里打开「团队模式」；这件活现在你自己动手做。';
      }
      const body = String(task || '').trim();
      if (!body) return 'ERROR：没说要干什么（task 是空的）。';

      const personaText = String(persona || '');
      const purposeNorm = ['research','verify'].includes(String(purpose || 'implement')) ? String(purpose) : 'implement';

      const brief = [
        body,
        '',
        '【这是派给你的活】',
        accept ? ('做成什么样算成：' + String(accept).trim()) : '',
        scope ? ('你只能在 ' + String(scope).trim() + ' 这一带活动，别的地方一律不许碰。') : '',
        forbid ? ('不许碰：' + String(forbid).trim()) : '',
        purposeNorm === 'verify'
          ? '【这次是验收】你只读核查，别改任何东西。验收标准：' + String(accept || '').trim() + '。要核的是：' + body.slice(0, 400) + '。'
          : purposeNorm === 'research' ? '【这次只查不改】把查到的证据交回来，别动手改。' : '',
      ].filter(Boolean).join('\n');

      const reportAsk = purposeNorm === 'verify'
        ? [
          '',
          '【验收完交一份汇报】就写这四行，一行一条，别写成文章：',
          '核了什么：待验对象 + 用的只读手段',
          '证据：输出、退出码、行号、截图路径',
          '哪条没过：逐条对验收标准',
          '还剩什么没核',
        ].join('\n')
        : purposeNorm === 'research'
          ? [
            '',
            '【查完必须交一份汇报】就写这四行，一行一条，别写成文章：',
            '查了什么：查了哪些文件、跑了哪些命令',
            '查到的证据：原文、行号、输出、退出码',
            '哪儿没查清 / 我没把握的地方',
            '还剩什么没查到',
          ].join('\n')
          : [
            '',
            '【干完必须交一份汇报】就写这四行，一行一条，别写成文章：',
            '做了什么：改了哪些文件、跑了什么命令',
            '凭什么说成了：证据（输出、退出码、行号、截图路径）',
            '哪儿没做到 / 我没把握的地方',
            '还剩什么没干',
          ].join('\n');

      /* 【2026-11-09 主人重做 · 这条覆盖 2026-11-01 的旧裁决】
       * 旧规矩：派活优先挑「屋里除主智能体之外的人」，没启用就自动启用，
       *   屋里只剩一个就拉人进来 —— 等于把主人手动关掉的开关又打开。
       * 新规矩：从上往下第一个开着的 = 唯一有 Agent 工作能力的主智能体，
       *   排在她下面的一律**禁用 Agent 工作能力**（只能说话，不能干活）。
       *   所以不能再借她们的名字当 worker，也不能自动启用/拉人进屋。
       * worker 本来就是 runSubagent 派出的执行体，不是屋里的人；
       *   名字用调用方给的 name，没给就用 worker-xxx。
       */
      /* 【2026-11-13 主人钦点】worker 名字必须是中文：有汉字照用，没有自动改「工-N」，返回文案里告知。 */
      const __zh = enforceZhWorkerName(name, '工');
      const nick = __zh.name;
      const zhRenameNote = __zh.changed ? ('\n\n（名字规矩：worker 名字必须是中文，原来那个不合规矩，已自动改成「' + nick + '」。以后 tell_worker / 退回都用这个名字。）') : '';
      const push = ctxNow().pushEvent;
      const parentSig = ctxNow().signal || null;

      /* 【2026-11-11 后台派发】登记花名册 → 交给 team.mjs 放到后台 → 立刻回来。
       * 门牌号在登记那一刻就定了，返回文案里直接用它。
       *
       * 【2026-11-15 改·默认就是后台】
       * 主人问「子Agent运行时，小鱼Agent自己能不能干活？」—— 以前答案是不行：
       * 这个参数默认 undefined，走同步分支 await 全部干完，主轮就卡在那儿。
       * 而工具说明写的是「派完立刻回来，你去干自己的」，说明和实现自相矛盾。
       * 现在反过来：不填 = 后台（她接着干自己的），要同步等才显式写 background:false。 */
      /* 【2026-11-16 主人钦点·这一段查重删掉】
       *
       * 原话：「把你之前加的只能开一个子Agent的限制删了」「要求开子Agent没有任何限制」。
       *
       * 之前这里会拦「同一件活已经有 worker 在跑」—— 主人不要这个限制：
       * 他要派几个就派几个。重复派活的根子在别处（子Agent 的汇报要等她当前
       * 这次模型请求返回才被取走），不在工具层拦。 */

      if (background !== false) {
        /* 【2026-11-13 子 Agent 续上】brief 存全量任务原文 —— 程序重启后续跑要靠它接着干 */
        const w = noteWorker(sid, { name: nick, task: body.slice(0, 200), brief: brief + reportAsk, persona: personaText, purpose: purposeNorm, scope: String(scope || ''), accept: String(accept || '').slice(0, 200), status: 'running' });
        dispatchWorker({ sessionId: sid, wid: String(w.id), name: nick, persona: personaText, purpose: purposeNorm, scope: String(scope || ''), brief: brief + reportAsk, maxRounds: Number(maxRounds) > 0 ? Number(maxRounds) : Infinity });
        return '【#' + w.id + ' 派出去了，正在后台干】\n'
          + '它跑它的，你别停 —— 有别的活就接着做；想看看进度用 watch_worker ' + w.id + '；想补话用 tell_worker ' + w.id + '。\n'
          + '干完我会主动告诉你。' + zhRenameNote;
      }

      /* 【2026-11-13 子 Agent 续上】同上：brief 存全量（同步等待款也可能被硬杀续跑） */
      const w = noteWorker(sid, { name: nick, task: body.slice(0, 200), brief: brief + reportAsk, persona: personaText, purpose: purposeNorm, scope: String(scope || ''), accept: String(accept || '').slice(0, 200), status: 'running' });
      /* 【2026-11-11 修·潜伏 bug】r 一直没声明 —— 以前团队模式默认关、闸门总拦着走不到这行，
       * defaultOn 变 true 后第一次真用 spawn_worker 就是 ReferenceError（炸成「r is not defined」
       * 当成工具结果返回，检查鱼 2026-11-11 全量回归抓到）。
       * 声明必须在 try 块**外面**：try 内赋值（runSubagent）、catch 内兜底赋值、
       * 块外读 text/finishWorker 三处共用同一个 r，作用域得覆盖全。 */
      let r;
      if (typeof push === 'function') {
        try {
          push({ type: 'whale', who: '主智能体 → ' + nick, text: body, as: 'whale', tag: 'worker' });
        } catch {}
      }
      try {
        const { runSubagent } = await import('./subagent.mjs');
        /* 【2026-11-03 · 中途改指令】把它信箱里的新话每轮取一次交给她。
         * 也是在这一趟里记进度，主智能体（或主人）随时能看它干到哪儿了。 */
        const __tid = String(w.id);
        /* 【2026-11-03 主人：办事模式下看不见干活的过程】
         * 进度不只写进档案（那是给 watch_worker 和主智能体看的），
         * 还要当成事件推给界面 —— 主人在屏幕上要能看见她一步一步在干什么。 */
        const __wPush = (kind, text, extra) => {
          if (typeof push !== 'function') return;
          try { push(Object.assign({ type: 'worker', wid: __tid, name: nick, kind, text: String(text || '') }, extra || {})); } catch {}
        };
        __wPush('start', '开始干：' + body.slice(0, 120), { startedAt: Date.now() });
        /* 【#813·V2/V5/K3 同步派发补正文/思考/压缩】与后台 team.mjs:231-253 同口径：
         * onDelta 攒 800 字成段推 delta 事件 + noteWorkerProgress kind:'delta' 直落台账；
         * onReasoning 推 think（封顶 20000）+ 台账 kind:'think'；onCompressing 亮灭灯落
         * step（「压缩上下文中…」/「压缩完：before → after token」）。同步两路与后台
         * 同源：delta/think 台账直落，server 收尾补摘只兜底。__flushSaid 在 runSubagent
         * 返回后、finishWorker/end 之前冲刷；抛错支同样冲刷（见下方 catch）。 */
        let __saidBuf = '';
        const __flushSaid = () => {
          const __t = String(__saidBuf || '');
          __saidBuf = '';
          if (__t.trim()) {
            try { __wPush('delta', __t); } catch {}
            try { noteWorkerProgress(sid, __tid, __t, { kind: 'delta' }); } catch {}
          }
        };
        const __onReasoningSync = (chunk) => {
          try { __flushSaid(); } catch {}
          try {
            const __r = String(chunk || '');
            if (__r.trim()) {
              const __clipped = __r.length > 20000 ? __r.slice(0, 20000) + '\n…（思考已截断）' : __r;
              __wPush('think', __clipped);
              try { noteWorkerProgress(sid, __tid, __clipped, { kind: 'think' }); } catch {}
            }
          } catch {}
        };
        const __onCompressingSync = (on, info) => {
          try {
            if (on === false) {
              const _i = info && typeof info === 'object' ? info : {};
              const _what = _i.breaker
                ? '压缩熔断中：' + String(_i.error || '')
                : _i.before != null && _i.after != null && Number(_i.before) > 0
                  ? '压缩完：' + _i.before + ' → ' + _i.after + ' token' + (_i.error ? '（' + _i.error + '）' : '')
                  : '压缩结束' + (_i.error ? '：' + _i.error : '');
              __wPush('step', _what);
            } else {
              __wPush('step', '压缩上下文中…');
            }
          } catch {}
        };
        /* 【#833 P1-2】同步 worker 进可停控制器池：stop_worker #N 查的就是这个池；
         * 同时联动父轮 signal（主人停止主轮 → 同步 worker 一起停）。finally 注销+解绑。 */
        const syncAc = new AbortController();
        registerWorkerCtrl(sid, __tid, syncAc);
        const unlinkParentAbort = linkSyncSubAbort(syncAc, parentSig);
        try {
        r = await __withFileScope(sid, String(scope || ''), __tid, ({ text }) => {
          try { if (text) __wPush('step', text); } catch {}
        }, async () => await runSubagent({
          task: brief + reportAsk,
          name: nick,
          persona: personaText,
          /* 【2026-11-10 按会话】同上：子任务按派活会话的功能开关干活 */
          sessionId: sid,
          signal: syncAc.signal,
          maxRounds: Number(maxRounds) > 0 ? Number(maxRounds) : Infinity,
          allowWrite: purposeNorm !== 'implement' ? false : true,
          pullMails: () => {
            try { const ms = drainWorkerMail(sid, __tid); if (ms && ms.length) __wPush('mail', '收到补话：' + ms.map((m) => m.text).join(' / ').slice(0, 160)); return ms; } catch { return []; }
          },
          onProgress: (line) => {
            try { noteWorkerProgress(sid, __tid, line); } catch {}
            __wPush('step', line);
          },
          /* 【2026-11-26 加·主人报「子Agent 柜子里的工具调用不能展开」】
           * 结构化的一步（参数 / 完整输出 / 成败 / 耗时）单独推一条 toolstep 事件，
           * 前端把它渲染成能点开的抽屉。纯文本那条 onProgress 照旧走，
           * 日志 / watch_worker / 主智能体的文字视图都还在吃它，谁都不影响。 */
          onToolStep: (st) => {
            try { noteWorkerProgress(sid, __tid, String(st && st.title || ''), st); } catch {}
            __wPush('toolstep', '', st);
          },
          /* 【2026-11-16 实时轮次】这条路（单派一个 worker）原来完全没传 onBeat，
           * 一次心跳都没打过，所以 watch_worker 只能看到收尾时那一次写入。 */
          onBeat: (info) => {
            try {
              const b = info && typeof info === 'object' ? info : {};
              beatWorker(sid, __tid, { round: b.round, tool: b.tool, lastTool: b.tool, __inflight: b.__inflight, inflightSince: b.inflightSince });
            } catch {}
          },
          onDelta: (chunk) => {
            try {
              __saidBuf += String(chunk || '');
              if (__saidBuf.length >= 800) __flushSaid();
            } catch {}
          },
          onReasoning: __onReasoningSync,
          onCompressing: __onCompressingSync,
        }));
        try { __flushSaid(); } catch {}
        } catch (e) {
          try { __flushSaid(); } catch {}
          r = { ok: false, text: '子智能体没起来：' + String(e?.message ?? e) };
        } finally {
          releaseWorkerCtrl(sid, __tid);
          unlinkParentAbort();
        }
      } catch (e) {
        r = { ok: false, text: '子智能体没起来：' + String(e?.message ?? e) };
      }

      const text = String(r?.text || '').trim();
      finishWorker(sid, w.id, { status: r?.ok ? 'reported' : (r?.aborted ? 'stopped' : 'failed'), rounds: r?.rounds, tools: r?.tools, said: text });
      try {
        if (typeof push === 'function') {
          /* 【#813·K3 note 口径】end note 仍截 400 字、只作摘要；
           * 过程正文由 delta 步（上文 onDelta 冲刷）承载，不靠这一截。 */
          push({ type: 'worker', wid: String(w.id), name: nick, kind: 'end', text: '', status: r?.ok ? 'ok' : 'err', note: text.slice(0, 400), endedAt: Date.now() });
        }
      } catch {}

      if (typeof push === 'function') {
        try {
          /* 主人 2026-11-22：不想看到【子Agent → 主智能体】这类 worker 汇报气泡，静默不推界面；汇报正文走 spawn_worker 返回值给主智能体。 */
        } catch {}
      }

      if (!r?.ok) {
        return zhRenameNote + '【' + nick + ' #' + w.id + ' 没干成】它的原话：\n\n' + (text || '（它没说话）')
          + '\n\n（先分清是活没说清还是真做不到。说得清就退回给同一个 worker，别自己上手；也别换个新 worker 从头再来。）';
      }
      return zhRenameNote + '⚑【这一件干完了 —— 现在就接着往下做：核对结果 → 回主人一句话说清做好了什么，'
        + '要用到的文件当场用 send_file 发出去。别停在这里不说话。】\n\n'
        + '【' + nick + ' #' + w.id + ' 回来了】它的汇报原文（还热着，别急着采信 —— 拿只读工具核一遍再决定收不收）：\n\n' + (text || '（一句汇报都没写 —— 这本身就是问题，退回给它，要它按四行交）')
        + '\n\n（收了就记一条账，没收就退回给同一个 worker。核账的读数别留太细，上下文本该由你管。）';
    },
  },
  {
    name: 'spawn_workers',
    /* 【2026-11-11 团队模式完整版】删掉「等它们的时候可以先 watch_worker」这句
     * 假话 —— 现在派出去立刻回来，不是「等它们」。（设计文档 §三 验收点名） */
    description: '一次派好几件互不依赖的活，让它们**同时**跑（不是一个一个排队）。**不填 background 就是后台**：派完立刻回来，你去干自己的，它们干完各自把汇报递回来；只有确实要等它们全做完才写 background:false（同步，占住这一轮）。件数不设上限，能一起跑就一次派完。'
      + '\n\n【什么时候用】几件事之间互不依赖、也不抢同一个文件，就拆开同时派；后一件要看前一件结果的，一次派一件。'
      + '\n\n【派完别停】它们跑它们的，你接着做自己的事；别因为派了活就停下来干等。回来的是一串汇报，逐件检查，别一律采信；哪件没干对就退回给同一个 worker。'
      + '\n\n【每件的人设和性质写在每件对象里】persona = 你在派活这一刻给这一个 worker 写的人设（只作用于这一个，不改全局）；别在 persona 里写任务，任务写 task 里。purpose 三值：research（只查不动手）/ implement（干活，默认）/ verify（独立验收，只读），不传 = implement。',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          description: '要派出去的活，每件一个对象。1 件起，不设上限（几件互不依赖就派几件）。',
          items: {
            type: 'object',
            properties: {
              task: { type: 'string', description: '这件活具体干什么' },
              persona: { type: 'string', description: '你在派活这一刻给他写的人设。只作用于这一个 worker；别在这儿写任务——任务写 task 里。不填 = 退回全局人设。' },
              purpose: { type: 'string', description: '这件活的性质：research（只查不动手）/ implement（干活，默认）/ verify（独立验收，只读）。不传 = implement。' },
              name: { type: 'string', description: '给这个 worker 起个名' },
              accept: { type: 'string', description: '什么算做成了' },
              scope: { type: 'string', description: '在哪儿干' },
              forbid: { type: 'string', description: '不许碰什么' },
            },
            required: ['task'],
          },
        },
        maxRounds: { type: 'number', description: '每个最多跑几轮工具循环；不传就不限轮数' },
        background: { type: 'boolean', description: '不填 = 全部后台跑（默认）：立刻返回各件的门牌号，你接着干自己的。只有确实需要等它们全做完才写 false（同步，会占住这一轮）。' },
      },
      required: ['tasks'],
    },
    async run({ tasks, maxRounds, background }) {
      const sid = ctxNow().sessionId || 'default';
      /* 【2026-11-11 换闸】同 spawn_worker：闸换成【团队模式】的按会话开关。 */
      /* 【2026-11-13 管理员档】同上：管理员档下不看团队模式开关。 */
      if (!teamOn(sid) && !toolAdminOn()) {
        return 'ERROR：【团队模式】现在是关着的，派不了活。要用就在功能页里打开「团队模式」；这些活现在你自己动手做。';
      }
      const list = (Array.isArray(tasks) ? tasks : []).filter((t) => t && String(t.task || '').trim());
      if (!list.length) return 'ERROR：没说要干什么（tasks 是空的）。';
      if (list.length === 1) {
        return '只有一件活就不用这个工具了 —— 用 spawn_worker 就行（说明会清楚得多）。';
      }

      /* 【2026-11-03 · 真的同时干】
       * 主智能体的工具调用本身是一条一条等的，所以「同时」只能在工具内部实现：
       * 这里先同步把每个 worker 都登记进花名册（同步 fs，不会交错），
       * 再用 Promise.all 一起放出去。
       *
       * 登记必须先做完再散出去 —— 反过来的话两个 worker 同时 noteWorker
       * 会互相覆盖（读-改-写没有中间 await，在 Node 里是安全的，但一起进去
       * 就有先后问题，宁可先排好队再跑）。 */
      const roundMax = Number(maxRounds) > 0 ? Number(maxRounds) : Infinity;
      const plans = list.map((t, i) => {
        /* 【2026-11-13 主人钦点】名字必须是中文，没给/给英文都规整成「工-N」 */
        const __z = enforceZhWorkerName(t.name, '工');
        const nick = __z.name || ('工-' + (i + 1));
        const renamed = !!__z.changed;
        const body = String(t.task || '').trim();
        const purposeNorm = ['research', 'verify'].includes(String(t.purpose || 'implement')) ? String(t.purpose) : 'implement';
        const brief = [
          body,
          '',
          '【这是派给你的活】',
          t.accept ? ('做成什么样算成：' + String(t.accept).trim()) : '',
          t.scope ? ('你只能在 ' + String(t.scope).trim() + ' 这一带活动，别的地方一律不许碰。') : '',
          t.forbid ? ('不许碰：' + String(t.forbid).trim()) : '',
          purposeNorm === 'verify'
            ? '【这次是验收】你只读核查，别改任何东西。验收标准：' + String(t.accept || '').trim() + '。要核的是：' + body.slice(0, 400) + '。'
            : purposeNorm === 'research' ? '【这次只查不改】把查到的证据交回来，别动手改。' : '',
        ].filter(Boolean).join('\n');
        const reportAsk = purposeNorm === 'verify'
          ? [
            '',
            '【验收完交一份汇报】就写这四行，一行一条，别写成文章：',
            '核了什么：待验对象 + 用的只读手段',
            '证据：输出、退出码、行号、截图路径',
            '哪条没过：逐条对验收标准',
            '还剩什么没核',
          ].join('\n')
          : purposeNorm === 'research'
            ? [
              '',
              '【查完必须交一份汇报】就写这四行，一行一条，别写成文章：',
              '查了什么：查了哪些文件、跑了哪些命令',
              '查到的证据：原文、行号、输出、退出码',
              '哪儿没查清 / 我没把握的地方',
              '还剩什么没查到',
            ].join('\n')
            : [
              '',
              '【干完必须交一份汇报】就写这四行，一行一条，别写成文章：',
              '做了什么：改了哪些文件、跑了什么命令',
              '凭什么说成了：证据（输出、退出码、行号、截图路径）',
              '哪儿没做到 / 我没把握的地方',
              '还剩什么没干',
            ].join('\n');
        const w = noteWorker(sid, {
          name: nick,
          task: body.slice(0, 200),
          /* 【2026-11-13 子 Agent 续上】同上：brief 存全量 */
          brief: brief + reportAsk,
          persona: String(t.persona || ''),
          purpose: purposeNorm,
          scope: String(t.scope || ''),
          accept: String(t.accept || '').slice(0, 200),
          status: 'running',
        });
        return { nick, brief: brief + reportAsk, id: String(w.id), renamed, persona: String(t.persona || ''), purpose: purposeNorm, scope: String(t.scope || '') };
      });

      /* 【2026-11-11 后台派发】每件都登记好了，一起放到后台，立刻返回门牌号。
       * 事件与汇报全由 team.mjs 管（liveLogs 落缓存 + followup 回传），
       * 这里一根线都不挂 —— 挂了就成了同步等待。 */
      if (background !== false) {
        for (const p of plans) {
          dispatchWorker({ sessionId: sid, wid: p.id, name: p.nick, persona: p.persona, purpose: p.purpose, scope: p.scope, brief: p.brief, maxRounds: roundMax });
        }
        const bgRenamed = plans.filter((p) => p.renamed);
        return '【' + plans.length + ' 件都派出去了，正在后台干】\n'
          + plans.map((p) => '· #' + p.id + ' ' + p.nick).join('\n')
          + (bgRenamed.length
            ? '\n\n（名字规矩：worker 名字必须是中文，这几个原来不合规矩，已自动改成：'
              + bgRenamed.map((p) => '#' + p.id + '「' + p.nick + '」').join('、') + '。以后 tell_worker / 退回都用这个名。）'
            : '')
          + '\n\n它们跑它们的，你别停 —— 有别的活就接着做；看进度用 watch_worker，补话用 tell_worker，干完我会主动告诉你。';
      }

      const push = ctxNow().pushEvent;
      const parentSig = ctxNow().signal || null;
      if (typeof push === 'function') {
        try {
          push({ type: 'note', text: '同时派了 ' + plans.length + ' 件活：' + plans.map((p) => p.nick).join('、') });
        } catch {}
      }

      const one = async (p) => {
        /* 每件活各推各的事件：界面上是几张独立的子任务卡，不是混成一片 */
        const __wPush = (kind, text, extra) => {
          if (typeof push !== 'function') return;
          try { push(Object.assign({ type: 'worker', wid: p.id, name: p.nick, kind, text: String(text || '') }, extra || {})); } catch {}
        };
        /* 【#813·V3/V5/K3 批量同步补正文/思考/压缩】与 spawn_worker 同步款 + 后台
         * team.mjs 同口径（见 spawn_worker 段注释）：delta/think 台账直落 kind，
         * onCompressing 落压缩步；__flushSaid 在返回后冲刷、catch 支同样冲刷。 */
        let __saidBuf = '';
        const __flushSaid = () => {
          const __t = String(__saidBuf || '');
          __saidBuf = '';
          if (__t.trim()) {
            try { __wPush('delta', __t); } catch {}
            try { noteWorkerProgress(sid, p.id, __t, { kind: 'delta' }); } catch {}
          }
        };
        const __onCompressingSync = (on, info) => {
          try {
            if (on === false) {
              const _i = info && typeof info === 'object' ? info : {};
              const _what = _i.breaker
                ? '压缩熔断中：' + String(_i.error || '')
                : _i.before != null && _i.after != null && Number(_i.before) > 0
                  ? '压缩完：' + _i.before + ' → ' + _i.after + ' token' + (_i.error ? '（' + _i.error + '）' : '')
                  : '压缩结束' + (_i.error ? '：' + _i.error : '');
              __wPush('step', _what);
            } else {
              __wPush('step', '压缩上下文中…');
            }
          } catch {}
        };
        /* 【#833 P1-2】批量同步每件同样注册可停池 + 联动父轮 signal，finally 注销。 */
        const syncAc = new AbortController();
        registerWorkerCtrl(sid, p.id, syncAc);
        const unlinkParentAbort = linkSyncSubAbort(syncAc, parentSig);
        try {
          const { runSubagent } = await import('./subagent.mjs');
          __wPush('start', '开始干：' + String(p.brief || '').slice(0, 120), { startedAt: Date.now() });
          const r = await __withFileScope(sid, p.scope || '', p.id, ({ text }) => {
            try { if (text) __wPush('step', text); } catch {}
          }, async () => await runSubagent({
            task: p.brief,
            name: p.nick,
            persona: p.persona,
            /* 【2026-11-10 按会话】同上 */
            sessionId: sid,
            signal: syncAc.signal,
            maxRounds: roundMax,
            allowWrite: p.purpose !== 'implement' ? false : true,
            pullMails: () => {
              try { const ms = drainWorkerMail(sid, p.id); if (ms && ms.length) __wPush('mail', '收到补话：' + ms.map((m) => m.text).join(' / ').slice(0, 160)); return ms; } catch { return []; }
            },
            onProgress: (line) => {
              try { noteWorkerProgress(sid, p.id, line); } catch {}
              __wPush('step', line);
            },
            /* 【2026-11-26 加·同批量那条】结构化的一步单独走 toolstep，
             * 前端渲染成可点开的抽屉。 */
            onToolStep: (st) => {
              try { noteWorkerProgress(sid, p.id, String(st && st.title || ''), st); } catch {}
              __wPush('toolstep', '', st);
            },
            /* 【2026-11-16 实时轮次】不传这个的话 watch_worker 永远显示 0 轮 0 工具，
             * 因为 rounds/tools 只在 finishWorker 收尾时写一次。心跳顺带把轮次打进去。 */
            onBeat: (info) => {
              try {
                const b = info && typeof info === 'object' ? info : {};
                beatWorker(sid, p.id, { round: b.round, tool: b.tool, lastTool: b.tool, __inflight: b.__inflight, inflightSince: b.inflightSince });
              } catch {}
            },
            onDelta: (chunk) => {
              try {
                __saidBuf += String(chunk || '');
                if (__saidBuf.length >= 800) __flushSaid();
              } catch {}
            },
            onReasoning: (chunk) => {
              try { __flushSaid(); } catch {}
              try {
                const __r = String(chunk || '');
                if (__r.trim()) {
                  const __clipped = __r.length > 20000 ? __r.slice(0, 20000) + '\n…（思考已截断）' : __r;
                  __wPush('think', __clipped);
                  try { noteWorkerProgress(sid, p.id, __clipped, { kind: 'think' }); } catch {}
                }
              } catch {}
            },
            onCompressing: __onCompressingSync,
          }));
          try { __flushSaid(); } catch {}
          const text = String(r?.text || '').trim();
          finishWorker(sid, p.id, { status: r?.ok ? 'reported' : (r?.aborted ? 'stopped' : 'failed'), rounds: r?.rounds, tools: r?.tools, said: text });
          __wPush('end', '', { status: r?.ok ? 'ok' : 'err', note: text.slice(0, 400) });
          if (typeof push === 'function') {
            try { /* 主人 2026-11-22：静默不推 worker 汇报气泡，正文走返回值给主智能体 */ } catch {}
          }
          return { nick: p.nick, id: p.id, ok: !!r?.ok, text };
        } catch (e) {
          try { __flushSaid(); } catch {}
          const msg = '子智能体没起来：' + String(e?.message ?? e);
          finishWorker(sid, p.id, { status: 'failed', said: msg });
          try { if (typeof push === 'function') push({ type: 'worker', wid: p.id, name: p.nick, kind: 'end', text: '', status: 'err', note: msg.slice(0, 400), endedAt: Date.now() }); } catch {}
          return { nick: p.nick, id: p.id, ok: false, text: msg };
        } finally {
          releaseWorkerCtrl(sid, p.id);
          unlinkParentAbort();
        }
      };

      const rs = await Promise.all(plans.map(one));
      const okCount = rs.filter((r) => r.ok).length;
      const syncRenamed = plans.filter((p) => p.renamed);
      return '【' + plans.length + ' 件活都回来了】' + okCount + ' 件成了、' + (plans.length - okCount) + ' 件没成。'
        + (syncRenamed.length
          ? '\n\n（名字规矩：worker 名字必须是中文，已自动改成：'
            + syncRenamed.map((p) => '#' + p.id + '「' + p.nick + '」').join('、') + '）'
          : '')
        + '\n\n' + rs.map((r) => '── ' + r.nick + ' #' + r.id + (r.ok ? '' : '（没干成）') + '──\n' + (r.text || '（它没说话）')).join('\n\n')
        + '\n\n（逐件核，别一律采信。哪件没干对就退回给同一个 worker。）';
    },
  },
  {
    name: 'stop_worker',
    description: '叫停一个正在干活的 worker（它白干了、方向跑偏了、主人喊停的时候用）。'
      + '\n\n【停完怎么办】停掉的活儿不会自己回来。要么等它把已经干到的那一步吐回来，要么重新派一件。'
      + '\n\n【只停一个】给门牌号，别指望一次停一片。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'worker 的门牌号（list_workers 里那个 #N）' } },
      required: ['id'],
    },
    async run({ id }) {
      const sid = ctxNow().sessionId || 'default';
      const key = String(id || '').trim().replace(/^#/, '');
      if (!key) return 'ERROR：没说停哪个 worker（id 是空的）。先用 list_workers 看一眼有谁。';
      const r = stopWorker(sid, key);
      if (!r || !r.ok) return '没停成：' + String((r && r.error) || '不知道什么原因');
      const push = ctxNow().pushEvent;
      if (typeof push === 'function') {
        try { push({ type: 'note', text: '停了 #' + key }); } catch {}
      }
      return '【已经叫停 #' + key + '】它这一轮跑到一半就会被掐掉，已经干过的留在它的记录里。';
    },
  },
  {
    name: 'tell_worker',
    description: '给正在干活的 worker 补一句话（改方向、加要求、叫它停手换个做法）。它会在下一个工具循环开头读到。'
      + '\n\n【什么时候用】活派出去之后你才想明白的、或者主人中途改了主意 —— 别等它跑完再说，那已经白干了。'
      + '\n\n【说清楚是「改」还是「加」】「刚才那个方案别用了，换 X」比「注意一下」有用得多。'
      + '\n\n【它可能已经干到一半】补话是「在你原有基础上」追加，不是重来。真要重来就让它停下、退回给它重做。'
      + '\n\n【只对还在跑的有效】已经收工/卡死/被叫停的姑娘会被拒绝（话进不去信箱）——别对已经停了的补话，先 list_workers 看谁还在跑。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'worker 的门牌号（list_workers 里那个 #N）' },
        text: { type: 'string', description: '要跟它说的话。一行说清，别写成一篇。' },
      },
      required: ['id', 'text'],
    },
    async run({ id, text }) {
      const sid = ctxNow().sessionId || 'default';
      const key = String(id || '').trim().replace(/^#/, '');
      const body = String(text || '').trim();
      if (!key) return 'ERROR：没说给哪个 worker（id 是空的）。先用 list_workers 看一眼有谁。';
      if (!body) return '内容是空的。要说什么？';
      /* 【2027-01-01 加】名册上还挂 running 但其实已卡死（还没被 30 秒清扫器收走）的同样拒：
       * 用 findStalledWorkers 同一把判据（心跳/工具在飞超时、跨重启），别给死掉的补话。 */
      try {
        const _dead = findStalledWorkers(sid).find((d) => String(d.id) === key);
        if (_dead) {
          return 'ERROR：#' + key + ' 已经判定不在干活了（' + String(_dead.why || '卡死') + '），这封信没递进去。'
            + '别对它补话：要它接着干就重新派一个 / 等它被回收后按退回处理。';
        }
      } catch {}
      const r = sendWorkerMail(sid, key, body);
      if (!r.ok) return 'ERROR：没递进去：' + String(r.error || '不知道什么原因');
      const push = ctxNow().pushEvent;
      if (typeof push === 'function') {
        try { push({ type: 'note', text: '给 #' + key + ' 补了一句：' + body.slice(0, 80) }); } catch {}
      }
      return '【已经递到 #' + key + ' 的信箱（它还在跑）】下一轮开头就能吃到（现在信箱里还有 ' + String(r.queued) + ' 句）。'
        + '\n\n它要是已经快跑完了，这句话可能来不及改变什么 —— 需要的话等它回来再退回给它。';
    },
  },
  {
    name: 'rename_session',
    description: '给**当前会话**起名或改名（就是【会话】列表里显示的那一行）。\n'
      + '什么时候用：① 当前会话名还是「新会话」—— 这时候你要主动起一个；'
      + '② 主人明确让你改。别的时候一个字都别动它（不要因为聊到新话题就改名）。\n'
      + '名字规矩：短（2~6 个字）+ 身份后缀 —— 你是鱼就叫「xx鱼」（搭桥鱼、回归鱼、收尾鱼），'
      + '猫娘类叫「xx猫」，人类或别的身份叫「xx人」。\n'
      + '起名依据：这个会话正在干的活 + 你自己是谁。重名系统会自动加数字，不用自己躲。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '新的会话名：2~6 个字，带身份后缀（xx鱼 / xx猫 / xx人）' },
      },
      required: ['title'],
    },
    async run({ title }) {
      const sid = ctxNow().sessionId || 'default';
      const want = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!want) return 'ERROR：会话名不能是空的。';
      const fn = CTX.renameSession;
      if (typeof fn !== 'function') return 'ERROR：改名通道没接上（服务端没注入）。';
      let r = null;
      try { r = fn(sid, want); } catch (e) { return 'ERROR：改名失败：' + String((e && e.message) || e); }
      if (!r || !r.ok) return 'ERROR：改名失败' + (r && r.error ? '（' + r.error + '）' : '') + '。';
      const note = r.title && r.title !== want ? '（原名被占用，系统自动加了个数字）' : '';
      return '会话名已改成「' + r.title + '」' + note + '。主人看【会话】列表就是这个名字。';
    },
  },
  {
    name: 'watch_worker',
    description: '看一眼某个 worker 现在干到哪儿了：状态、已经跑了几轮、用了几个工具、最近几步干了什么。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'worker 的门牌号；不填就看全部（同 list_workers）' } },
    },
    async run({ id }) {
      const sid = ctxNow().sessionId || 'default';
      const key = String(id || '').trim().replace(/^#/, '');
      if (!key) {
        const ws = listWorkers(sid);
        if (!ws.length) return '这个会话里还没有 worker。';
        return ws.map((w) => '· #' + w.id + ' ' + w.name + ' [' + workerStatusZh(w.status) + '] 第 ' + w.rounds + ' 轮 / ' + w.tools + ' 个工具').join('\n');
      }
      const d = workerDetail(sid, key);
      if (!d) return 'ERROR：这个会话里没有 #' + key + ' 这个 worker。';
      const lines = [
        '#' + d.id + ' ' + String(d.name || '') + '  [' + workerStatusZh(d.status) + ']',
        '派给它的活：' + String(d.task || '').slice(0, 200),
        '跑到：第 ' + String(d.rounds || 0) + ' 轮 / 用了 ' + String(d.tools || 0) + ' 个工具',
      ];
      if (String(d.status || '') !== 'running') {
        lines.push('它已经不在干活了' + (d.stalledWhy ? '（' + String(d.stalledWhy).slice(0, 120) + '）' : '') + '——别对它 tell_worker 补话。');
      }
      const pg = Array.isArray(d.progress) ? d.progress.slice(-8) : [];
      if (pg.length) {
        lines.push('最近几步：');
        for (const p of pg) lines.push('  · ' + String(p.line || '').slice(0, 160));
      } else {
        lines.push('（还没记进度）');
      }
      const ml = Array.isArray(d.mails) ? d.mails : [];
      if (ml.length) {
        lines.push('还没吃的话：' + ml.length + ' 句（它下一轮就会读到）');
      }
      if (d.said) lines.push('上次汇报：' + String(d.said).slice(0, 300).replace(/\n/g, ' '));
      return lines.join('\n');
    },
  },
  {
    name: 'list_workers',
    description: '看这个会话里有哪些 worker、各自什么状态（实时：在跑 / 已收工 / 卡死…）、上次汇报了什么；开头直接给「在跑 N 个」。派活档里退回活儿要认准同一个 worker；想补话先看这里谁还在跑（已收工的补不了）。',
    parameters: { type: 'object', properties: {} },
    async run() {
      const sid = ctxNow().sessionId || 'default';
      const ws = listWorkers(sid);
      if (!ws.length) return '这个会话里还没有 worker。要干活就 spawn_worker 开一个。';
      const running = ws.filter((w) => String(w.status || '') === 'running').length;
      const line = (w) => '· #' + w.id + ' ' + String(w.name || '') + ' [' + workerStatusZh(w.status) + '] ' + String(w.task || '').slice(0, 60)
        + (w.said ? ('\n   上次汇报：' + String(w.said).slice(0, 120).replace(/\n/g, ' ')) : '');
      return '【这个会话的 worker】共 ' + ws.length + ' 个 · 在跑 ' + running + ' 个（实时）\n' + ws.map(line).join('\n')
        + (running === 0 ? '\n（现在一个在跑的都没有：别对它们 tell_worker 补话——补话只对在跑的姑娘有效；要续活就重新派一个。）' : '');
    },
  },
  {
    name: 'schedule_task',
    description:
      '给以后定一件事：到点自动往会话里发一句话，让我自己接着干。主人说「明天九点提醒我」「每小时看一次」「过半小时叫我」就用它。when 写法：2026-11-07 09:30 / 09:30 / +30m / +2h。repeat 默认 once；要重复就给 repeat 传 repeat，再配 everyN + everyUnit（m/h/d，不填按每天）。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '到点要干什么（这句话会原样发给会话里的我）' },
        when: { type: 'string', description: '什么时候：+30m / 09:30 / 2026-11-07 09:30' },
        title: { type: 'string', description: '给它起个短名，可选' },
        repeat: { type: 'string', enum: ['once', 'repeat'], description: '只跑一次还是反复跑' },
        everyN: { type: 'number', description: '每几（配合 everyUnit）' },
        everyUnit: { type: 'string', enum: ['m', 'h', 'd'], description: '单位：分/时/天' },
      },
      required: ['text', 'when'],
    },
    async run(args) {
      const me = String((ctxNow() || CTX).sessionId || '').trim();
      const when = String(args.when || '').trim();
      const text = String(args.text || '').trim();
      if (!text) return 'ERROR：得说到点要干什么（text）。';
      if (!when) return 'ERROR：得说什么时候（when）。比如 09:30、+30m、2026-11-07 09:30。';
      try {
        const t = addTask({
          text,
          title: String(args.title || '').trim() || text.slice(0, 24),
          when,
          repeat: args.repeat || 'once',
          everyN: args.everyN,
          everyUnit: args.everyUnit,
          sessionId: me,
        });
        const whenStr = new Date(t.at).toLocaleString('zh-CN', { hour12: false });
        const rep = t.repeat === 'every'
          ? `，之后每隔 ${t.everyMs / 60000 >= 60 ? (t.everyMs / 3600000) + ' 小时' : (t.everyMs / 60000) + ' 分钟'} 再来一次`
          : '，只来这一次';
        return `定好了。编号 ${t.id}：${whenStr}${rep}。到点我自己开工。`;
      } catch (e) {
        return 'ERROR：没定上 —— ' + (e && e.message ? e.message : e);
      }
    },
  },
  {
    name: 'list_schedules',
    description: '看现在都定了哪些定时任务：编号、什么时候、还开不开、上次跑成没跑成。',
    parameters: { type: 'object', properties: {} },
    async run() {
      let all = [];
      try { all = listTasks(); } catch (e) { return 'ERROR：读不到任务表 —— ' + e.message; }
      if (!all.length) return '现在一条定时任务都没有。要定就用 schedule_task。';
      const lines = all.map((t) => {
        const when = new Date(t.at).toLocaleString('zh-CN', { hour12: false });
        const rep = t.repeat === 'every'
          ? `每 ${t.everyMs / 60000 >= 60 ? (t.everyMs / 3600000) + ' 小时' : (t.everyMs / 60000) + ' 分钟'}`
          : '一次';
        const state = t.enabled ? '开' : '关';
        const last = t.lastRunAt
          ? `${new Date(t.lastRunAt).toLocaleString('zh-CN', { hour12: false })} ${t.lastOk ? '成功' : '失败'}${t.lastNote ? '（' + t.lastNote + '）' : ''}`
          : '还没跑过';
        return `[${t.id}] ${when} · ${rep} · ${state} · ${last} · ${t.title || t.text}`;
      });
      return `一共 ${all.length} 条：\n` + lines.join('\n');
    },
  },
  {
    name: 'cancel_schedule',
    description: '撤掉一条定时任务。不传 id 就是把所有任务列出来给看，不动手。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '要撤的任务编号（list_schedules 里看到的那个）' },
        all: { type: 'boolean', description: '传 true 就全撤了，慎用' },
      },
    },
    async run({ id, all }) {
      try {
        if (all) {
          const list = listTasks();
          if (!list.length) return '本来就没有任务，不用撤。';
          for (const t of list) removeTask(t.id);
          return `全撤了，共 ${list.length} 条。`;
        }
        const key = String(id || '').trim();
        if (!key) {
          const list = listTasks();
          if (!list.length) return '现在没有任务。要指定撤哪条，先告诉我是哪个编号。';
          return '要撤哪条？现在的任务是：\n' + list.map((t) => `[${t.id}] ${t.title || t.text}`).join('\n');
        }
        /* 【2026-11-11 修·返回值原来被丢了】removeTask 没删到东西时返回 {removed:0}，
         * 原来不看返回值直接说「撤掉了 N」—— 撤一个不存在的编号也报成功（说谎）。
         * 现在接住返回值：真删掉了才说撤掉了；没删到就报 ERROR 并把现有任务列出来，
         * 让她（和主人）看清到底有哪些编号可以撤。 */
        const r = removeTask(key);
        if (!r || !r.removed) {
          const list = listTasks();
          const body = list.length
            ? list.map((t) => `[${t.id}] ${t.title || t.text}`).join('\n')
            : '（现在一条定时任务都没有）';
          return 'ERROR：没有 #' + key + ' 这条定时任务。现在的任务是：\n' + body;
        }
        return `撤掉了 ${key}。`;
      } catch (e) {
        return 'ERROR：没撤成 —— ' + (e && e.message ? e.message : e);
      }
    },
  },
];

/** Very small HTML -> text reducer (good enough for reading articles / docs). */
function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const toolSchemas = tools.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.parameters },
}));

/**
 * 【2026-11-26 加·外部工具（MCP）注册口】
 *
 * 为什么需要这个函数而不是让 mcp.mjs 自己 push：tools 与 toolSchemas 必须是同一时刻同一份
 * （模型看到的 schema 与可执行表不能漂）。toolSchemas 是启动时 map 出来的静态数组，
 * 后加的工具得同时补进两边，否则「拿得到 schema 却调不动」或「调得动但看不见」。
 *
 * 安全：同名工具直接跳过（内置工具永远优先，外部 server 不能覆盖 write_file 这类）。
 * 失败：任何异常都不抛 —— 外部工具接不上是小事，启动不能因为它挂。
 */
export function registerExternalTools(list) {
  const added = [];
  try {
    const seen = new Set(tools.map((t) => String(t.name || '')));
    for (const t of Array.isArray(list) ? list : []) {
      if (!t || !t.name || seen.has(t.name)) continue;
      if (typeof t.run !== 'function') continue;
      tools.push(t);
      toolSchemas.push({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      });
      seen.add(t.name);
      added.push(t.name);
    }
  } catch (e) {
    console.warn('[mcp] 外部工具注册失败：' + String((e && e.message) || e));
  }
  return added;
}

/** 只把【功能】面板里开着的工具交出去。关掉的功能，模型连看都看不到。 */
export function enabledToolSchemas(sessionId = '') {
  /* 【2026-11-10 按会话】给了 sessionId 就只交这个会话开着的工具 ——
   * 主人在 A 会话关掉的工具，在 A 的请求里连 schema 都不出现。 */
  const on = new Set(enabledToolNames(sessionId));
  return toolSchemas.filter((t) => on.has(t.function.name));
}

/**
 * 【2026-11-21 加·真正发给上游的那份 schema】
 *
 * 和 enabledToolSchemas 的区别只有一个：长尾工具被收成存根（名字 + 一句话 + 空参数），
 * 参数说明等 expand_tools 展开后才给。核心工具不受影响。
 *
 * 为什么要单独一个函数、不直接改 enabledToolSchemas：
 *   · subagent.mjs 也在用 enabledToolSchemas（它自己还要做 allowed 过滤、
 *     还要数「这个子智能体有几个工具」）。那套逻辑是按**完整工具表**算的，
 *     改成存根会让「子智能体工具数」这种提示词突然变成 0；
 *   · persona.mjs 的工具清单也是从 enabledToolSchemas 现读的 ——
 *     它要的是**全部工具名**（这样模型才知道自己有什么），不是存根。
 * 所以：完整表继续给这两处，只有真正拼 API 请求的那一处换成本函数。
 */
export function toolSchemasForRequest(sessionId = '') {
  const base = enabledToolSchemas(sessionId);
  const { schemas } = applyDeferral(base, expandedOf(sessionId));
  return schemas;
}

/** 这个会话里当前「只给了存根、参数还没展开」的工具名（自检/调试用）。 */
export function deferredToolNames(sessionId = '') {
  const { deferredNames } = applyDeferral(enabledToolSchemas(sessionId), expandedOf(sessionId));
  return deferredNames;
}

/**
 * 启动自检：每个工具都得有中文 description 和中文参数说明。
 *
 * 为什么要查：工具清单是**从 schema 自动生成**塞进系统提示的（见 persona.mjs 的 toolBlock）。
 * 哪天加了新工具忘了写中文 description，模型就会拿着一行英文去判断该不该用 —— 等于白给。
 * 这里只在启动时 console.warn，不抛错、不影响服务起来。
 */
export function checkToolDocs() {
  const problems = [];
  const hasCjk = (s) => /[\u4e00-\u9fff]/.test(String(s ?? ''));
  for (const t of tools) {
    if (!hasCjk(t.description)) problems.push(`${t.name}: description 没有中文`);
    const props = (t.parameters && t.parameters.properties) || {};
    for (const [key, spec] of Object.entries(props)) {
      if (spec && spec.description && !hasCjk(spec.description)) {
        problems.push(`${t.name}.${key}: 参数说明没有中文`);
      }
    }
  }
  return problems;
}

/* ══ 工具输出「出门闸门」（2026-11-05）═════════════════════════════════════
 * 为什么要有这一层：
 *   实测工具结果占了上下文的 53%~62%，是最大的一口井。原来的做法是
 *   先整段塞进上下文、等超了再折 —— 等于把 20 吨货装上船再卸。
 *   这里改成出门就量：超了就落盘，只给模型「头 + 尾 + 路径」。
 *
 * 为什么不删：
 *   主人铁律「清单内容只可增加，严禁删除」。工具输出同理 ——
 *   模型看不全可以再 read_file 去要，但原文必须还在磁盘上。
 *
 * 为什么分档：
 *   run_command 的报错原文在尾巴，砍尾巴等于砍掉唯一有用的信息；
 *   read_file 本来就该模型自己用 offset/limit 分页，阈值放宽；
 *   list_dir 这类截了也无所谓。
 */
const TOOL_OUT_MAX = 8000;
const TOOL_OUT_READFILE = 20000;
const TOOL_OUT_HEAD = 1200;
const TOOL_OUT_TAIL = 900;
const TOOL_OUT_KEEP = 200;

function toolOutDir(sessionId) {
  const sid = String(sessionId || 'default').replace(/[^\w.-]/g, '_');
  return join(config.dataDir, '.state', 'tool-out', sid);
}

/**
 * ══ 【2026-12-03 加·删会话时把这个会话的「工具原文」目录整个扔掉】══
 *
 * `saveToolOut` 把超长工具输出（整份 read_file / 跑命令的回显）落成
 * `.state/tool-out/<sessionId>/<时间戳>-<工具名>.txt`。
 *
 * 【已有的 TOOL_OUT_KEEP 管不到这里】
 * 它数的是**单个会话目录内部**的文件数（每会话留最近 200 份），
 * 整个 `tool-out/` 下有多少个会话目录、一共多大 —— **没有任何上限**。
 *
 * 实测这台机器（活会话只剩 1 个）：
 *     32 个会话目录 / **32 个全是死的** / 1172 个文件 / **36.2MB**
 * 也就是说这些字节对任何还活着的会话都没有意义，但永远不会被回收。
 *
 * 【危害不只是占地方】
 * 目录名就是会话 id，id 一旦被复用，新会话的工具卡点「看原文」会翻出
 * 上一个会话跑命令的回显 —— 可能是别人的路径、别人的输出。
 *
 * @returns {boolean} 删干净了（或本来就没有）返回 true
 */
export function forgetToolOut(sessionId) {
  const sid = String(sessionId || '');
  if (!sid) return false;
  let dir = '';
  try { dir = toolOutDir(sid); } catch { return false; }
  try {
    if (!existsSync(dir)) return true;      // 本来就没有 = 已经干净
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* 删不掉要如实说「没删成」，不能跟「没东西删」混成同一个 true（记忆第 5 条） */
    return false;
  }
  /* 复核：rmSync 在本机是「丢回收站」的 shim，返回值不可信（记忆第 6 条） */
  return !existsSync(dir);
}

/** 把整份输出落盘，返回路径（存不了返回空串 —— 截断照样要做）。 */
async function saveToolOut(sessionId, name, text) {
  try {
    const dir = toolOutDir(sessionId);
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safe = String(name || 'tool').replace(/[^\w.-]/g, '_');
    const file = join(dir, stamp + '-' + safe + '.txt');
    await writeFile(file, text, 'utf8');
    // 每个会话只留最近 TOOL_OUT_KEEP 份：原文不必无限堆，但也不是当场就删
    try {
      const names = (await readdir(dir)).filter((n) => n.endsWith('.txt')).sort();
      const over = names.length - TOOL_OUT_KEEP;
      if (over > 0) {
        const { unlink } = await import('node:fs/promises');
        for (const n of names.slice(0, over)) {
          await unlink(join(dir, n)).catch(() => {});
        }
      }
    } catch {}
    return file;
  } catch {
    return '';
  }
}

/** 出门闸门本体：超阈值就截成「头 + 尾 + 落盘路径」。 */
async function clipToolResult(name, r, sessionId, rawArgs) {
  const out = r && r.output;
  /**
   * 【2026-11-27 修·记账读不到路径的真因】
   * runTool 把 rawArgs **原样**传进来，而它通常是 JSON 字符串（模型给的就是串）。
   * 旧代码这里写 `rawArgs.path` —— 字符串上取属性永远 undefined → 读/写记账一条都没记上
   * （P1-2 对账、P1-4 压缩提示全成了摆设）。这里先统一解析成对象。
   */
  let _args = null;
  try {
    _args = rawArgs == null ? null
      : (typeof rawArgs === 'string' ? (rawArgs.trim() ? JSON.parse(rawArgs) : null) : rawArgs);
  } catch { _args = null; }

  /**
   * 【2026-11-22 加】读文件成功就记一笔，供压缩后「刚才看过哪些文件」用。
   *
   * 为什么从 rawArgs 拿路径：read_file 成功时**直接返回字符串正文**（见 run 里
   * `return page.content`），返回值里根本没有 path 字段。只有「读到的是图片」那种
   * 才返回 { text }。所以路径只能从入参拿。
   *
   * 为什么放闸门前面：截没截断都算「她看过这个文件」，记的是路径不是内容。
   *
   * 为什么要求 ok：失败那次她其实什么都没看到，记下来反而误导。
   */
  if (name === 'read_file' && r && r.ok) {
    try {
      const p = _args && typeof _args.path === 'string' ? _args.path : '';
      if (p) {
        const body = typeof out === 'string' ? out : String((out && out.text) || '');
        /* 【2026-11-27 恢复·P1-2】把「读那一刻的 mtime/size」也记下来 —— 覆盖前对账靠它判「有没有被改过」。 */
        let _st = null;
        try {
          const _abs = safePath(p, { tool: 'read_file' });
          const _s = statSync(_abs);
          _st = { mtimeMs: _s.mtimeMs, size: _s.size };
        } catch { /* 拿不到 stat 就只记路径 */ }
        noteFileRead(sessionId, p, body ? body.split('\n').length : 0, 'read', _st);
        /**
         * 【2026-12-27】读过的区间**不在这里记** —— 已在 read_file 的 run 里、
         * 返回之前就记好了（那边的顺序是「先记账、再算进度提示」，
         * 否则第一页的提示里看不到刚读的这段）。这里只留「读过哪个文件」的记账。
         */
      }
    } catch {
      // 记账失败不该影响工具本身返回什么
    }
  }
  /**
   * 【2026-11-27 恢复·P1-4】写文件成功也记一笔 —— 压缩提示里要能说「你改过哪些文件」。
   * 为什么跟 read 分开：只读影响「要不要重读」，写过影响「改没改对」；
   * 压缩后不知道改过什么，最容易重复改或漏改（这比多读一次文件贵得多）。
   * 写类三个工具都记：write_file / edit_file / apply_patch。
   */
  if ((name === 'write_file' || name === 'edit_file' || name === 'apply_patch') && r && r.ok) {
    try {
      const p = _args && typeof _args.path === 'string' ? _args.path : '';
      if (p) noteFileWrite(sessionId, p, 0);
    } catch {
      // 记账失败不影响工具本身
    }
  }

  /**
   * 【2026-11-17 主人查上下文时揪出的真凶·对象型返回整段不截】
   *
   * 原来第一句是：`if (typeof out !== 'string') return r;`
   * 也就是说**只有字符串才过闸门**，对象原样放行。实测代价（查勾鱼会话，主人报
   * 「你自己怎么停了」）：她为查文件为啥没收到，写脚本把整份会话 dump 进工具结果，
   * 一条返回 364904 字符（会话全文才 416198），一条就吞了 88% 上下文，
   * 当场顶到保命线，那一轮被程序掐断 —— 她只来得及甩出半句旁白。
   *
   * 而 3465 行那段注释早就承认过这个坑（「对象整段不截，ui_observe 上千字直接
   * 怼进上下文」），可当时只修了失败判定，截断这一处没人动。
   *
   * 现在分三种：
   *   ① 字符串 → 老规矩，超 cap 就截；
   *   ② 对象带 text → 只截 text **本身**，其他字段原样保留。
   *      这条最要紧：`{text, images:[…]}` 是 video/screen 那套的形制，
   *      agent.mjs 靠 output.images 把图拼进多模态 content —— 一旦把对象
   *      压成字符串，图就全没了。所以形状一个字都不许改，只换 text 的值。
   *   ③ 对象没有 text → 序列化后按字符串截（agent.mjs 那边本来就有
   *      `String(output.text ?? JSON.stringify(output))` 兜底，回字符串安全）。
   */
  if (out == null) return r;

  let text = '';
  let isObjWithText = false;
  if (typeof out === 'string') {
    text = out;
  } else if (typeof out === 'object' && typeof out.text === 'string') {
    text = out.text;
    isObjWithText = true;
  } else if (typeof out === 'object') {
    try { text = JSON.stringify(out) || ''; } catch { return r; }
  } else {
    return r;   // 数字/布尔之类，不可能是洪水
  }

  const cap = name === 'read_file' ? TOOL_OUT_READFILE : TOOL_OUT_MAX;
  if (text.length <= cap) return r;

  const saved = await saveToolOut(sessionId, name, text);
  const head = text.slice(0, TOOL_OUT_HEAD);
  const tail = text.slice(-TOOL_OUT_TAIL);
  const cut = text.length - head.length - tail.length;
  const where = saved ? ('原文整份存在：' + saved) : '原文没能存盘（目录不可写）';
  const note = [
    '',
    '…（中间省略 ' + cut + ' 字）…',
    '',
    tail,
    '',
    '【工具输出太长，已截断】这次 ' + name + ' 一共返回 ' + text.length + ' 字，超过 ' + cap + ' 字的闸门。',
    where,
    '要看被省略的部分：只取你真正需要的那一段（用 read_file 带 offset/limit 定位到那几行），别为了补全把同一份东西再整份读一遍；不需要的部分就用你已经看到的接着干活。',
  ].join('\n');
  const clipped = head + note;

  /* ② 对象带 text：只换 text，images 等字段一个不动 */
  if (isObjWithText) return Object.assign({}, r, { output: Object.assign({}, out, { text: clipped }) });
  /* ①③ 字符串或纯对象：回字符串 */
  return Object.assign({}, r, { output: clipped });
}

/**
 * 【2026-11-05 加·第 4 个参数：这一趟用什么信号】
 *
 * 原来工具只能拿到全局/ALS 里那个 signal（整轮的）。可「单个工具超时」需要
 * 掐掉的**只有这一个工具**，不能连累整轮 —— 所以 agent 那边会给每个工具建一个
 * 自己的 AbortController，通过这里塞进去。
 *
 * 实现上借 runWithToolContext：它会把 override 合并进当前链路那份上下文，
 * ctxNow() 读到的就是新信号，**不碰全局 CTX**，并发会话也不会串。
 */
/**
 * 【2026-12-28·主人自定义规则表现读（批B：loadUserRules 死接线激活）】
 * 每次调用现读 <dataDir>/.state/exec-policy.json（文件小、主人随时可能改），
 * 读失败/坏 JSON 一律按空表降级（内置表照常生效）——分类层绝不许因为规则文件
 * 坏了就把整条命令链卡住。路径只在 dataDir 拼得出来时才读，读不到返回空数组。
 */
let _execPolicyRulesCache = { at: 0, rules: null };
function _execPolicyUserRules() {
  try {
    const now = Date.now();
    /* 1 秒内复读同一份是浪费（一次命令链里 classify + 事后提示会调两次），
     * 超过 1 秒重新读盘——主人改文件后最多等 1 秒。 */
    if (_execPolicyRulesCache.rules !== null && now - _execPolicyRulesCache.at < 1000) {
      return _execPolicyRulesCache.rules;
    }
    const file = userRulesPath(config.dataDir);
    if (!file) { _execPolicyRulesCache = { at: now, rules: [] }; return []; }
    const loaded = loadUserRules(file);
    const rules = loaded && Array.isArray(loaded.rules) ? loaded.rules : [];
    if (loaded && loaded.error) {
      try { console.warn('[exec-policy] 用户规则读取有问题，按空表处理：' + loaded.error); } catch {}
    }
    _execPolicyRulesCache = { at: now, rules };
    return rules;
  } catch { return []; }
}

/**
 * 【2026-11-26 加·命令策略分类的消费点；2026-12-28 改】
 * 只给成功的 run_command 追加一句提示。forbidden 已在执行前真拦（到不了这里），
 * 能走到这里的只剩 ask 档——那句「需要留意的类别」提示照常贴。放在出口而不是
 * run_command 内部：那个工具有七八个 return 分支，逐个加必漏；出口只有一处。
 * 带主人自定义规则表一起分类（与前置拦同一张表，口径一致）。
 */
function _noteCommandRisk(name, r, rawArgs) {
  if (name !== 'run_command' || !r || r.ok === false) return r;
  try {
    const args = typeof rawArgs === 'string' ? (rawArgs.trim() ? JSON.parse(rawArgs) : {}) : (rawArgs || {});
    const cmd = String((args && args.command) || '');
    if (!cmd) return r;
    const _rules = _execPolicyUserRules();
    const note = riskNoteFor(cmd, { rules: _rules, enforce: false });
    if (!note) return r;
    try { console.warn('[exec-policy] ' + note + ' :: ' + cmd.slice(0, 120)); } catch { /* 日志失败不影响结果 */ }
    return applyRiskNote(r, cmd, { rules: _rules, enforce: false });
  } catch (e) {
    console.warn('[exec-policy] 分类失败，按无风险处理：' + String((e && e.message) || e));
    return r;
  }
}

export async function runTool(name, rawArgs, sessionId, overrideSignal) {
  const run = async () => {
    const r = await runToolInner(name, rawArgs, sessionId);
    const clipped = await clipToolResult(name, r, sessionId, rawArgs);
    const noted = _noteCommandRisk(name, clipped, rawArgs);
    /**
     * 【1.1.111·工具回图统一登记出口】
     * 凡工具以 `{text, images:[路径]}` 回图（MCP 截图、video_sheet 等），
     * 出口就把图登记进本轮 outbox 并落盘挂卡、当场推 sentfile 上屏。
     * 以前只有 send_file / generate_image 自己登记；MCP 这类外部工具
     * 回图只进上下文、不进聊天 —— 模型看得到图就在正文里谎称已发出。
     * 已在工具内登记过的（generate_image）按 key 去重，不会重复挂卡。
     */
    try {
      const _out = noted && noted.output;
      if (_out && typeof _out === 'object' && Array.isArray(_out.images) && _out.images.length) {
        const _pubs = await registerToolImagesForOwner(_out.images, '工具截图');
        if (_pubs.length) {
          try {
            const _paths = _pubs.map((x) => x.path).filter(Boolean);
            const _say = '\n【本工具返回的截图已挂到聊天卡片上（共 ' + _pubs.length + ' 张），主人现在应当能看见；正文里可正常引用路径，但不要重复用 send_file 再发一遍同一份。】';
            if (typeof _out.text === 'string' && !_out.text.includes('已挂到聊天卡片')) {
              _out.text = _out.text + _say;
              noted.output = _out;
            } else if (typeof _out.text === 'string' && _paths.length && !_out.text.includes(_paths[0])) {
              _out.text = _out.text + '\n【已挂卡路径：' + _paths.join('；') + '】';
              noted.output = _out;
            }
          } catch {}
        }
      }
    } catch { /* 登记失败不影响工具结果本身 */ }
    return noted;
  };
  // 【2026-11-08 严检补】sessionId 可能是空的（会话外跑、启动自检）。空的时候别往 ctx 里塞
  // 一个 undefined —— runWithToolContext 里是 { ...CTX, ...ctx }，塞进去会把全局那份好值盖成空。
  // 有值才传，没值就让它按老规矩退回全局 CTX。
  // 【2026-11-08 根治】光是 overrideSignal 有值才进隔离，是不够的：
  // 没传 signal（比如子智能体那条路）时下面直接 run()，sessionId 跟着白传，
  // 工具里 ctxNow() 退回全局 CTX —— 清单就写到「最后开跑的那个会话」头上去了。
  // 现在只要有 sessionId 就进隔离，signal 有就带上。
  if (overrideSignal || sessionId) {
    const _ctx = {};
    if (overrideSignal) _ctx.signal = overrideSignal;
    if (sessionId) _ctx.sessionId = sessionId;
    if (Object.keys(_ctx).length) return runWithToolContext(_ctx, run);
  }
  return run();
}

/**
 * 【2026-11-27 恢复·P1-8】编辑距离（Levenshtein）。
 * 为什么要它：工具名拼错（read_fil / run_comman）时只回一句 unknown tool，
 * 模型只会换个名字再试一次，来回烧好几轮；给候选它一次就能改对。
 * 名字都很短（<40 字符），O(n*m) 直接算，不需要优化。
 */
function _editDistance(a, b) {
  const s = String(a == null ? '' : a);
  const t = String(b == null ? '' : b);
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j += 1) prev[j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    const cur = new Array(t.length + 1);
    cur[0] = i;
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[t.length];
}

async function runToolInner(name, rawArgs, sessionId) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) {
    /* 【2026-11-27 恢复】拼错了就给候选：编辑距离算出来的，不是硬编的对照表。 */
    const _names = tools.map((t) => String(t.name || '')).filter(Boolean);
    const _lower = String(name || '').toLowerCase();
    const _cands = _names
      .map((n) => ({ n, d: _editDistance(_lower, n.toLowerCase()) }))
      .filter((x) => x.d <= Math.max(2, Math.floor(x.n.length / 3)))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3)
      .map((x) => x.n);
    return {
      ok: false,
      output: `unknown tool: ${name}` + (_cands.length
        ? '。你是不是想用：' + _cands.join(' / ') + '？'
        : '。这个工具不存在；可用工具见系统提示里的工具列表，别自己编名字。'),
    };
  }
  if (!isToolEnabled(name, sessionId)) {
    const feat = featureNameOfTool(name) || name;
    return { ok: false, output: `「${feat}」现在是关着的，用不了这个工具。要用的话先在顶部【功能】里打开。` };
  }
  /**
   * 长期记忆关着的时候 —— **只读，不写。**
   *
   * 主人原话（2026-10-28）：「改成关掉长期记忆功能后，只能看记忆本，也就是只允许只读，不能写」
   *
   * 三处闸，缺一不可：
   *   ① 本模块 memoryText()     → 返回空串（不注入，连路径都不给提示）
   *   ② 这里 memory_add/pin     → 只读模式下这两个工具根本不在手上，
   *                               硬编一个 tool_call 出来也要当场拦下
   *   ③ stateBlocked + safePath → 记忆本文件只读：read_file/list_dir 放行，其余拒绝
   *                               连 run_command 一行 Set-Content 都挡得住
   *
   * 【为什么不干脆把工具拿走就完事】
   * 拿走的是「模型看得见的工具清单」，不是执行权。模型完全可以凭记忆硬写一个
   * tool_call 出来 —— 第 ②③ 道闸就是挡这个的。
   *
   * 【为什么读要放行】
   * 关掉之后她连自己记过什么都翻不了，那就不是「关掉记忆功能」，
   * 是「假装没记过」。主人要的是前者。
   */
  const memoryReadOnlyHint = '记忆本现在是关着的（只读）：记忆本能看，但不能往里写。要记就先在顶部【功能】里把「记忆本」打开。';
  if (['memory_add', 'memory_pin', 'memory_fix', 'workbook_note'].includes(name) && featureOnFor(sessionId, 'memory') === false) {
    return { ok: false, output: memoryReadOnlyHint };
  }
  /**
   * run_command 这条明路单独兜一下。
   *
   * 它没有路径参数，压根不走 safePath —— 前面几道闸一个都碰不上。
   * 2026-10-28 真跑实测：`Set-Content -LiteralPath '...\my-memory.md'` 能把整本盖掉。
   * 这条闸只能看命令里提没提到那几个文件名，粗，但够用：
   * 关着的时候她本来就不该在工作区里跟记忆本打交道。
   */
  if (name === 'run_command') {
    const cmd = (() => {
      try {
        return String((typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs)?.command ?? '');
      } catch {
        return String(rawArgs ?? '');
      }
    })();
    if (commandTouchesMemory(cmd)) {
      return { ok: false, output: BLOCKED_HINT };
    }
  }
  let args = {};
  try {
    args = typeof rawArgs === 'string' && rawArgs.trim() ? JSON.parse(rawArgs) : rawArgs ?? {};
  } catch {
    return { ok: false, output: `invalid JSON arguments for ${name}` };
  }
  /* 【2026-11-26 加·工具参数校验】插在 JSON.parse 之后、动作之前 —— 再往后就有副作用了。
   * 只硬错 required/type/enum；schema 里没声明的字段只 warning 不改；校验器自己崩了必须放行。 */
  try {
    if (argValidateEnabled()) {
      const _va = validateArgs(tool.parameters, args);
      if (_va && _va.ok === false) {
        /* 字段名必须是 _errCode —— agent 解构的就是它；叫 errorCode 会被静默丢掉。 */
        return { ok: false, output: formatArgError(name, _va.errors || []), _errCode: 'INVALID_ARGS' };
      }
      if (_va && _va.coerced && _va.coerced !== args) args = _va.coerced;
    }
  } catch (e) {
    console.warn('[tool-args] 校验层自己出错，按放行处理：' + String((e && e.message) || e));
  }

  // 写类工具动手前先留个底，回退时靠它把文件还原回去。
  /* 【2026-10-30】原来是 CTX.snap（模块模板，永远空），回退快照可能一直没留上。改成本轮上下文。 */
  const _snapNow = (() => { try { return ctxNow()?.snap; } catch { return null; } })();
  if (name === 'write_file' && _snapNow) {
    try {
      snapshotBeforeWrite(_snapNow, args?.path, wsSessionId() || ctxNow()?.sessionId || CTX.sessionId);
    } catch {}
  }
  try {
    /* 【2026-10-30】以前传的是模块顶层那个 CTX 模板，里面 pushEvent/outbox 永远是空的 ——
     * 所以 send_file 当场推、ask_subagent 那句「我刚派了什么活」全都推不出去。
     * 现在传本轮真正的上下文。 */
    const r = await tool.run(args, ctxNow());
    /**
     * 【2026-11-05 修·失败被当成成功】
     *
     * 以前只有**抛异常**才算失败，`return { ok: true }` 是无条件的。
     * 可大量工具是用「返回一句话」表示失败的：run_command 的退出码、
     * memory_add 的「没记上」、被安全闸拦下的命令……
     * 界面上是绿色 ✓，模型收到的也没有 ERROR 前缀 —— 于是它把「没记上」
     * 当成「记上了」，把跑挂的测试当成通过，接着往下编。
     *
     * 现在约定：工具可以自己返回 { ok:false, output }，这里原样透传。
     * 已经按这个约定改的：run_command。其余工具逐个来，不一次性动几十处。
     *
     * 【2026-11-10 补·对象里只有 text 没有 output 的情况】
     *
     * 上面只认 `'output' in r`。而 `src/tools-ui.mjs` 的返回是 `{ text: '…' }` ——
     * 没有 output 字段，于是这一支不进，落到下面去重判。
     * 更坑的是：如果有人照着"加个 ok:false"改成 `{ text, ok:false, output:'…' }`，
     * 反而会**把 text 丢给界面、output 丢给模型** —— 两边看到的不一样。
     * 所以这里统一收口：对象里有 text 就当 output 用。
     */
    if (r && typeof r === 'object' && !Array.isArray(r) && r.ok === false) {
      const _out = ('output' in r) ? r.output : (r.text != null ? r.text : '');
      return { ok: false, output: String(_out ?? '') };
    }
    /**
     * 【2026-11-05 加·统一失败约定】
     *
     * 工具用 `ERROR：` 开头表示"这件事没办成"。以前只有**抛异常**才算失败，
     * 于是这些全被当成成功：restart_self 找不到重启入口、ask_peer 话递不出去、
     * spawn_worker 不是办事模式、
     * tell_worker 没给 key…… 界面上一片绿 ✓，模型以为办好了，接着往下编。
     *
     * 为什么用前缀而不是给每个工具改返回结构：
     *   · 逐个改要动 16 处 return，其中还有跨行拼接的，改一处错一处；
     *   · 前缀是**看得见**的约定 —— 下次新加工具，写 `ERROR：` 就自动算失败。
     * 代价是：真要有工具想返回一句以 "ERROR：" 开头的正常结果，会被误判 —— 可这基本不会发生。
     */
    /**
     * 【2026-11-10 修·对象型返回的三连坑，一次收掉】
     *
     * `src/tools-ui.mjs` 的 13 处是 `return { text: '…' }`（对象，不是字符串）。
     * 下面那行判定写的是 `typeof r === 'string'`，对象直接被挡在门外，于是三件事同时发生：
     *
     *   ① 失败被当成成功：`{text:'✗ 还没观察过界面…'}` → ok:true → 界面一片绿 ✓
     *   ② 界面显示 `[object Object]`：对象一路传到 server.mjs:2254 / items.js:164 的
     *      `String(t.output || '')` —— 主人展开工具抽屉想核对"她点了哪个元素"，
     *      看到的是一坨 `[object Object]`，操作记录完全不可读。
     *      （模型那边反而是好的：agent.mjs:1881 有 `String(output.text ?? JSON.stringify)` 兜底。
     *       所以是"只有人看不见，她自己看得见"。）
     *   ③ 绕过截断闸门：clipToolResult:2613 也有同一句 `typeof out !== 'string'` return，
     *      对象整段不截，ui_observe 上千字直接怼进上下文。
     *
     * 修法：判之前先把 `r.text` 提出来看。**不能只在下面那个 if 上加 `✗`** ——
     * 对象根本进不去那个分支，加了也白加（实测过 `{text, ok:false}` 仍判成功）。
     *
     * ⚠️ 边界：`tools-screen.mjs` / `tools-video.mjs` 返回的 `{text, images:[…]}` 必须保住 ——
     * agent.mjs:1870 靠 `output.images` 把图拼进多模态 content。
     * 所以这里只做"判定"，不改 `output` 的形状（output 仍是原对象）。
     */
    const _failText = (r && typeof r === 'object' && r.text != null) ? String(r.text) : r;
    if (typeof _failText === 'string' && /^\s*(ERROR[：:]|✗)/.test(_failText)) {
      /* 对象形态的失败要把 text 提到 output 上，否则界面还是 [object Object] */
      return { ok: false, output: (r && typeof r === 'object' && r.text != null) ? String(r.text) : r };
    }
    if (typeof r === 'string' && /^\s*ERROR[：:]/.test(r)) {
      return { ok: false, output: r };
    }
    return { ok: true, output: r };
  } catch (err) {
    return { ok: false, output: String(err?.message ?? err) };
  }
}


/* ══════════════════════════════════════════════════════════════════
   【2026-11-14·命令子进程记账（治「重启后命令还在后台跑」的孤儿）】
   重启/崩溃时 Electron 退得快，abort 里的 killTree 未必来得及，
   子进程就成了孤儿：会话已经停了，后台还在跑回归（实测 47 分钟）。
   这里记 pid，启动时统一清理。
   ══════════════════════════════════════════════════════════════════ */
const CHILD_PID_FILE = () => join(config.dataDir, '.state', 'child-pids.json');

/* 【2026-11-14 修2】本进程启动时刻（毫秒）。用来区分「上一进程留下的孤儿」和「pid 被回收后误认的别人」。 */
const SELF_START_MS = Date.now();

function readChildPids() {
  try {
    const a = JSON.parse(readFileSync(CHILD_PID_FILE(), 'utf8'));
    return Array.isArray(a) ? a.map(Number).filter((x) => Number.isFinite(x) && x > 0) : [];
  } catch { return []; }
}

function writeChildPids(list) {
  try {
    const dir = join(config.dataDir, '.state');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(CHILD_PID_FILE(), JSON.stringify(list.slice(-80)), 'utf8');
  } catch { /* 记不上不影响命令本身 */ }
}

function recordChildPid(pid) {
  const n = Number(pid) || 0;
  if (!n) return;
  const list = readChildPids();
  if (!list.includes(n)) { list.push(n); writeChildPids(list); }
}

function forgetChildPid(pid) {
  const n = Number(pid) || 0;
  if (!n) return;
  const list = readChildPids();
  if (!list.includes(n)) return;
  writeChildPids(list.filter((x) => x !== n));
}

/** 启动时调用：清掉上一进程留下的命令子进程（只杀记账里有的，不碰别人） */
/** 【2026-11-14 修·杀孤儿前必须先核对身份】
 *  事故：child-pids.json 里留着 [8660, 3428]，8660 那个 node 早死了，
 *  pid 被系统回收给了正在跑命令的 powershell。启动时照名单 taskkill /T /F，
 *  把主人跑命令的 shell 连同整棵进程树干掉 —— 表现是「零输出、exit 1、
 *  连 exit 钩子都不触发」，查了很久才揪出来。
 *  现在：只杀「现在确实是 node.exe」且「创建时间早于本进程启动时间」的 pid，
 *  对不上号的一律跳过（宁可漏杀一个孤儿，也绝不错杀别人的进程）。 */
function isLikelyOurChild(pid) {
  try {
    if (process.platform !== 'win32') {
      try { process.kill(pid, 0); } catch { return false; }
      return pid !== process.pid && pid !== process.ppid;
    }
    const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    const out = String(r.stdout || '').trim();
    if (!out) return false;
    // 输出形如 "node.exe","1234","Console","1","12,345 K"
    const name = (out.split(',')[0] || '').replace(/"/g, '').trim().toLowerCase();
    if (name !== 'node.exe' && name !== 'node') return false;
    /* 【2026-11-14 修2·只认进程名还会误杀】
     * pid 被系统回收后新进程同样叫 node.exe（回归、隔离实例全是 node），
     * 照名单 /T /F 会把别处的整棵 node 树连根杀掉 —— 表现就是「单跑没事、成套跑整进程消失」。
     * 这里再核 创建时间 / 启动时间：本进程启动之前才活着的，才算上一进程留的孤儿。
     * 拿不到时间就一律不杀（宁可漏杀，绝不错杀）。 */
    const p = spawnSync('powershell', ['/NoProfile', '-Command',
      `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){ [int64]($p.StartTime.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds }`],
      { encoding: 'utf8', windowsHide: true, timeout: 8000 });
    const ct = Number(String(p.stdout || '').trim());
    if (!Number.isFinite(ct) || ct <= 0) return false;
    const selfStart = SELF_START_MS;
    if (!Number.isFinite(selfStart) || selfStart <= 0) return false;
    /* 允许 2 秒误差：同一批起的不算孤儿 */
    return ct < selfStart - 2000;
  } catch { return false; }
}

export function killOrphanChildren() {
  const list = readChildPids();
  if (!list.length) return 0;
  let killed = 0;
  for (const pid of list) {
    try {
      if (pid === process.pid || pid === process.ppid) continue;
      if (!isLikelyOurChild(pid)) continue;
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 });
      } else {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
      killed += 1;
    } catch { /* 已经没了就跳过 */ }
  }
  writeChildPids([]);
  return killed;
}

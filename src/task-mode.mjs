/**
 * 【办事模式】—— 主智能体不再自己干活，只发任务、检查、验收、压上下文（2026-11-03）。
 *
 * 主人原话：
 *   「将【办事模式】改为，启用后当前会话主智能体会根据任务复杂程度临时创建一个或多个
 *     子智能体（创建的子智能体仅当前会话可见与使用，用完或会话被删除后自动删除），
 *     当前会话的主智能体不负责工作，只负责给子智能体发布任务、检查、验收、压缩等。
 *     子智能体每完成一项任务都需要给主智能体汇报工作情况，让主智能体来检查、找问题
 *     并做出决定，且主智能体会决定如何删除该任务的不重要的占用上下文的内容，
 *     如何简洁摘要重要的内容等」
 *   「主智能体指左侧排序最靠前的已启用且未被禁用的智能体」
 *
 * ── 【2026-11-01 主人：「删除专业模式，回滚办事模式」】────────────────
 *
 * 中间有一段时间这一档被并进了专业模式（当成里面的一个「谁动手」选项）。
 * 主人否掉了那个形态：专业模式整块删掉，这一档回到独立的开关 —— 顶栏一颗
 * 「办事模式」按钮，按会话各开各的，存在 .state/task-mode.json。
 *
 * ── 这个文件里有什么 ──────────────────────────────────────────────
 *
 *   ① 开关：taskOn() / setTaskOn() / taskFeatureOn()；
 *   ② 花名册：每个会话开出来的 worker（.state/task-workers/<sid>.json）；
 *   ③ 派活规矩的正文 taskPromptBlock()（由 persona.mjs 拼进系统提示）；
 *   ④ 白名单 KEEP_TOOLS（由 agent.mjs 的 toolsForTurn 用来收工具）。
 *
 * 一句话：开关在这里，规矩在这里，谁动手只认 taskOn 一个来源。
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, appendFileSync, statSync, rmSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { config } from './config.mjs';
import { enforceZhWorkerName } from './name-zh.mjs';
import { featureOnFor } from './features.mjs';

/** 界面上显示的名字。改文案只改这里。 */
export const MODE_NAME = '办事模式';

/** 这一档下，主智能体手上**只留**这些工具。别的全拿走。 */
export const KEEP_TOOLS = [
  'spawn_worker',   // 派活 / 追问 / 收工
  'spawn_workers',  // 一次派好几件，让它们同时干
  'tell_worker',    // 干活途中补一句（改方向、加要求）
  'watch_worker',   // 看它现在干到哪儿了
  'list_workers',   // 看现在有哪几个在跑、干到哪儿了
  'plan',           // 记任务清单
  'note',           // 记事
  'chronicle_toc', 'chronicle_search', 'chronicle_read', // 翻史书（检查子智能体的说法对不对）
  /* 【2026-11-06 修·自相矛盾：让它去验收，却不给验收工具】
   *  提示词第 4 条写着「它说改了这个文件，你就真去读那一段」「用只读工具核」，
   *  可白名单里原来只有派活那几个 —— read_file / list_dir 全被收走了。
   *  结果是它要么凭汇报空口采信，要么违约自己跑去看（两样都比给只手糟）。
   *  只放两只「只读的手」回来：读文件、列目录。
   *  写文件、跑命令、改代码仍旧一概不给 —— 那才是「抢活」。 */
  'read_file',      // 验收：它说改了哪儿，真去看一眼
  'list_dir',       // 验收：它说在哪儿干，真去列一下
  /* 【2026-11-06 加·search_files】
   *  agent.mjs 的只读白名单里早就写了这个名字，可这个工具从来没被实现过 ——
   *  结果她为了搜一个词，只能 node -e 现写一小段脚本读全目录，
   *  一次搜索就是一次完整的模型往返。【检查鱼】那个会话里这种调用出现了 66 次。
   *  现在补上：搜东西有专门的手，验收也用它。 */
  'search_files',   // 搜：这个函数/字符串在哪儿
  /* 【2026-11-06 修·办事模式把「服务主人」的手也收走了】
   *  这三个不是「干活工具」，是「听主人话」用的：
   *   · restart_self —— 主人说重启，得能重启（这是重启的唯一正经入口）
   *   · send_file    —— 主人要文件，得发得出去
   *   · ask_peer     —— 要问屋里另一个人，得能问
   *  收走它们，等于办事模式下主人叫不动她，跟「只派活别动手」不是一回事。 */
  'restart_self', 'send_file', 'ask_peer',
  /* 【2026-11-21 加·expand_tools 必须留在办事模式里】
   *
   * 长尾工具的 schema 现在默认收起来了（见 tool-deferral.mjs）。
   * 办事模式下工具又被收窄到这个白名单 —— 如果 expand_tools 不在这儿，
   * 她就连「把某个工具展开」这一步都做不了，等于所有长尾工具在这一档下永久不可用。
   * 它本身不是干活的手（不写文件、不跑命令），只是一扇门，留着不违约。 */
  'expand_tools',
];

function file() {
  return join(config.dataDir, '.state', 'task-mode.json');
}

function logFile() {
  return join(config.dataDir, '.state', 'task.log');
}

function workersDir() {
  return join(config.dataDir, '.state', 'task-workers');
}

/** 读整张表：{ '<sessionId>': true }。坏文件一律当空表（= 全都没开）。 */
function readTable() {
  try {
    const f = file();
    if (!existsSync(f)) return {};
    /* 【2026-11-06 修·BOM 会让办事模式开关静默失效】
     *  PowerShell 的 Set-Content -Encoding utf8 会写 EF BB BF，
     *  JSON.parse 直接抛错，下面那句 catch 一吞就返回空表 ——
     *  表现是「明明开了办事模式，重开一次就没了」，还一句日志都没有。
     *  admin-mode.json 就这么丢过管理员权限。读之前先削 BOM。 */
    let _raw = readFileSync(f, 'utf8');
    if (_raw.charCodeAt(0) === 0xfeff) _raw = _raw.slice(1);
    const j = JSON.parse(_raw);
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {};
    // 两种形态都认：{version,on:{sid:true}} 和早年那版扁平的 {sid:true}。
    const src = (j.on && typeof j.on === 'object' && !Array.isArray(j.on)) ? j.on : j;
    const map = {};
    for (const [k, v] of Object.entries(src)) {
      if (k === 'version' || k === 'on') continue;
      if (v === true) map[k] = true;
    }
    return map;
  } catch {
    return {};
  }
}

function writeTable(map) {
  const f = file();
  try {
    mkdirSync(dirname(f), { recursive: true });
    const tmp = f + '.tmp';
    writeFileSync(tmp, JSON.stringify({ version: 1, on: map }, null, 2), 'utf8');
    renameSync(tmp, f);
    return true;
  } catch (e) {
    console.warn('[task-mode] 写不进盘：', String(e?.message ?? e));
    return false;
  }
}

/* 【2026-11-03 办事模式严检】日志超过 512KB 就轮转：老的改名 .1（只留一份），新日志重新开。
 * 原来这个文件只 append 不轮转，155KB 里 78% 都是「会话没了，忘掉它」这种清理记录，
 * 攒久了白占地方。只留一档不带时间戳，免得轮转本身又变成只增不减的目录。 */
const LOG_ROTATE_BYTES = 512 * 1024;

function rotateLogIfBig() {
  try {
    const f = logFile();
    if (!existsSync(f)) return;
    if (statSync(f).size < LOG_ROTATE_BYTES) return;
    const old = f + '.1';
    try { if (existsSync(old)) rmSync(old, { force: true }); } catch {}
    renameSync(f, old);
  } catch { /* 轮转失败就算了，绝不能影响功能 */ }
}

function log(line) {
  try {
    mkdirSync(dirname(logFile()), { recursive: true });
    rotateLogIfBig();
    appendFileSync(logFile(), `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch {
    /* 日志写不进去不影响功能 */
  }
}

/**
 * 【这个会话现在是不是办事模式】—— 【2026-11-11 整档删除·这里显式钉死 false】
 *
 * features.mjs 里那份「办事模式」定义已删，但主人机器上 .state/task-mode.json
 * 还可能残留着 `"<sid>": true` —— 下面的 readTable 对「记过就按记的」会照旧
 * 返回 true，光删定义关不掉它（老机器会诈尸：persona 又把「你只派活别动手」
 * 拼回提示词、agent.mjs 的 toolsForTurn 又把干活工具收走）。
 *
 * 团队模式有自己的闸（features.mjs 的 team 功能 + team.mjs 的 teamOn()），
 * 跟这张旧表再无关系。这里永远 false —— 想恢复办事模式，先把团队模式那套
 * 整个想清楚再动，别偷偷把这张表接回去。
 */
export function taskOn(sessionId) {
  return false;
}

/** 开 / 关。返回 { ok, sessionId, on }。 */
export function setTaskOn(sessionId, on) {
  const sid = String(sessionId || 'default');
  const map = readTable();
  const want = on === true;
  if (want) map[sid] = true;
  else delete map[sid];
  const ok = writeTable(map);
  log(`${want ? '开' : '关'} session=${sid} ok=${ok}`);
  /* 关掉这一档 = 这个会话的子智能体全部注销（主人要的是「用完就没」）。 */
  if (!want) wipeWorkers(sid);
  return { ok, sessionId: sid, on: want && taskOn(sid) };
}

/**
 * 【功能】页里「办事模式」这一档还开着吗。
 *
 * 关掉它 = 顶栏那颗按钮整块消失、POST 也拒掉（跟其它功能一个规矩：
 * 功能关着＝这个功能不存在，不是灰着让你点）。
 */
export function taskFeatureOn(sessionId = '') {
  try {
    /* 【2026-11-10 按会话】功能开关改成按会话之后，这一档也得问会话 ——
     * 不然主人在这个会话里已经把「办事模式」关掉，按钮还亮着（假关）。
     * 不带 sessionId 时走三级回退的第二级（全局值），老调用照样成立。 */
    /* 没有 sessionId 就传空串：三级回退会自动跳过会话表，直接看全局值、再退 defaultOn。
     * 跟原来 `getEnabledMap()['taskmode']` 逐字等价，但不再出现「裸读全局表」这种写法
     * （check-feature-readpaths 会把裸读当成假关的源头，一律不许）。 */
    /* 【2026-11-11 主人：「办事模式……删了」】
     *
     * 【办事模式】功能整档删掉了（features.mjs 里那份定义已删）。
     * 但主人机器上的功能表里还残留着 `taskmode: true` 这个键 ——
     * featureOnFor 对「不认识的 id」按老行为「记过就按记的」，会照旧返回 true，
     * 所以这里必须显式钉死 false，不能靠功能表。
     *
     * 派活工具（spawn_worker / spawn_workers）从此闸死，等【团队模式】
     * 上线后换新的闸。worker 花名册（writeWorkers 那套）保留不动 ——
     * 团队模式直接复用这层。 */
    return false;
  } catch {
    return false;
  }
}

/** 现在哪些会话开着。 */
export function taskSessions() {
  return Object.keys(readTable());
}

/* ── 子智能体花名册 ────────────────────────────────────────────────
 *
 * 主人要「创建的子智能体仅当前会话可见与使用，用完或会话被删除后自动删除」。
 * 所以不用全局表，每个会话一个文件：.state/task-workers/<sid>.json。
 * 好处是「会话被删」这件事天然就覆盖了 —— 列表文件跟着场景走，
 * 外面的清理逻辑按会话 id 删一个文件就行，不会漏也不会误伤别人。
 *
 * 记什么：id（子会话 id）、名字、派给它的任务、状态、开始时间、最后一句话、几轮几次工具。
 * 不记正文 —— 正文在子智能体自己的会话里，要看调 spawn_worker 的 query。
 */

function workerFile(sid) {
  const key = String(sid || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!key) return '';
  return join(workersDir(), key + '.json');
}

function readWorkers(sid) {
  try {
    const f = workerFile(sid);
    if (!f || !existsSync(f)) return [];
    /* 【2026-11-06 修·BOM 会让花名册整份读空】
     *  跟 readTable 同一个毛病：文件头带 UTF-8 BOM（EF BB BF）时
     *  JSON.parse 直接抛错，下面 catch 一吞就返回 []，
     *  于是「派出去的人在哪儿」一个都看不见，还没有任何日志。
     *  写盘用的是 JSON.stringify，不带 BOM；坏的只可能是被人手改过。
     *  读之前先削掉。 */
    let _raw = readFileSync(f, 'utf8');
    if (_raw.charCodeAt(0) === 0xfeff) _raw = _raw.slice(1);
    const j = JSON.parse(_raw);
    return Array.isArray(j && j.workers) ? j.workers : [];
  } catch {
    return [];
  }
}

/**
 * 【2026-11-10 加·花名册的读改写要串行化】
 *
 * 病根不是「没加锁」，是**更简单也更致命的一条**：`writeWorkers` 会
 * `JSON.stringify(整个列表)` 整份覆盖。而每个写函数的模式都是
 * 「readWorkers() → 改 → writeWorkers()」——
 * 两个 worker 并发 noteWorkerProgress 的时序：
 *   A 读（5 条）→ B 读（还是 5 条）→ A 写（6 条）→ B 写（6 条，A 那条被覆盖）
 * 结果：**后写的把先写的整个覆盖掉**。
 *
 * 实测复现（50 个并发 noteWorkerProgress，真时间错位）：
 *   progress 数组长度 = 1（期望 >0）、sendWorkerMail({to:'#9'}) → notHere=true
 * 也就是说「A 收尾后写回旧列表 → 覆盖掉 B 新写的进度/信件」。
 *
 * 为什么不用文件锁：Node 是单线程，进程内串行化就够，而且这个项目本来就单进程。
 * 跨进程（dev + 安装版同时开）情况下面这层也保不住，但那是另一个问题
 * （config.dataDir 不同就各跑各的；同 dataDir 双开本来就不该发生）。
 *
 * 修法：每个会话一条 promise 链，后一个写等前一个写完。
 *   · 失败也继续（`prev.then(fn, fn)`）—— 一个写挂了不能把整条队列堵死
 *   · 写完删 key，别让 Map 无限涨
 */
const _writeChain = new Map();
function withWriteLock(sid, fn) {
  const key = String(sid || 'default');
  const prev = _writeChain.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  _writeChain.set(key, next.catch(() => {}).then(() => {
    if (_writeChain.get(key) === next) _writeChain.delete(key);
  }));
  return next;
}

function writeWorkers(sid, list) {
  const f = workerFile(sid);
  if (!f) return false;
  try {
    mkdirSync(dirname(f), { recursive: true });
    /**
     * 【2026-11-10 修·并发写会撞同一个临时文件名】
     *
     * 原来是 `const tmp = f + '.tmp'` —— **固定名字**。
     * 多个 worker 同时 `noteWorkerProgress` 时，两个写会抢同一个 tmp：
     *   A 写 tmp → B 写 tmp（覆盖 A）→ A rename 走（搬走的是 B 的内容）→ B rename 时 tmp 已不存在 → ENOENT
     * 结果就是「进度丢行」+ 偶发写盘失败，而且丢了不报错。
     *
     * 照 sessions-core.mjs 的 `writeFileAtomic` 模板改：
     *   · 名字带 pid + 随机后缀 → 两个写天然分开
     *   · 以点开头 → listSessions 那类遍历天然跳过，不会把 tmp 当数据
     *   · 后缀不是 .json → 认错过的东西不会再认错
     *
     * ⚠️ 这只解决「撞 tmp 名」，**不解决「整份覆盖丢更新」** —— 后者靠上面的 withWriteLock。
     */
    const tmp = dirname(f) + '/.tmp-' + basename(f) + '-' + process.pid + '-' + Math.random().toString(36).slice(2, 8);
    writeFileSync(tmp, JSON.stringify({ sessionId: String(sid), workers: list }, null, 2), 'utf8');
    renameSync(tmp, f);
    return true;
  } catch (e) {
    console.warn('[task-mode] 花名册写不进盘：', String(e?.message ?? e));
    return false;
  }
}

/** 这个会话现有的子智能体（给界面和主智能体看）。 */
export function listWorkers(sessionId) {
  return readWorkers(String(sessionId || 'default'))
    .map((w) => ({
      id: String(w.id || ''),
      name: String(w.name || ''),
      task: String(w.task || ''),
      /* 【2026-11-13 子 Agent 续上】brief = 派活时的完整任务原文（含汇报要求），
       * 续跑要靠它接着干 —— task 只留了前 200 字，不够。accept/resumes 同理。 */
      brief: String(w.brief || ''),
      persona: String(w.persona || ''),
      purpose: String(w.purpose || 'implement'),
      scope: String(w.scope || ''),
      accept: String(w.accept || ''),
      resumes: Number(w.resumes) || 0,
      status: String(w.status || 'running'),
      startedAt: Number(w.startedAt) || 0,
      endedAt: Number(w.endedAt) || 0,
      lastBeatAt: Number(w.lastBeatAt) || 0,
      rounds: Number(w.rounds) || 0,
      tools: Number(w.tools) || 0,
      said: String(w.said || ''),
      /* 【2026-11-11 团队模式】进度行和信箱一起带出去 —— /api/team/workers
       * 的轮询要靠它画卡片上的「干到第几步」，不能再让前端一个一个 workerDetail。 */
      progress: Array.isArray(w.progress)
        ? w.progress.map((x) => ({ at: Number(x && x.at) || 0, line: String((x && x.line) || '') }))
        : [],
      mails: Array.isArray(w.mails) ? w.mails.length : 0,
      stalledWhy: String(w.stalledWhy || ''),
    }))
    .filter((w) => w.id);
}

/** 加一个进花名册（开跑前调）。 */
export function noteWorker(sessionId, worker) {
  const sid = String(sessionId || 'default');
  const list = readWorkers(sid);
  // 调用方不给 id 就自己发一个：门牌号是花名册的事，派活那边不该关心它长什么样。
  const given = String(worker && worker.id || '').trim();
  const used = new Set(list.map((w) => String(w.id)));
  let id = given;
  if (!id) {
    let n = 1;
    while (used.has(String(n))) n += 1;
    id = String(n);
  }
  const at = list.findIndex((w) => String(w.id) === id);
  const rec = {
    id,
    name: String(worker.name || ''),
    task: String(worker.task || ''),
    /* 【2026-11-13 子 Agent 续上】brief（完整任务原文）与 resumes（已被续跑几次，
     * 防崩溃循环：同一条活最多自动续 2 次，再挂就老实标 interrupted 等人来）。
     * 没显式传就继承旧记录 —— 改状态不许把这些抹了。 */
    brief: worker.brief !== undefined
      ? String(worker.brief || '')
      : (at >= 0 ? String(list[at].brief || '') : ''),
    /* 【1.1.62 验证位次批 persona】派活方这一刻给这一个 worker 写的人设：
     * 没显式传就继承旧记录 —— 改状态不许把它抹了。与 brief 同模式。 */
    persona: worker.persona !== undefined
      ? String(worker.persona || '')
      : (at >= 0 ? String(list[at].persona || '') : ''),
    purpose: worker.purpose !== undefined
      ? String(worker.purpose || 'implement')
      : (at >= 0 ? String(list[at].purpose || 'implement') : 'implement'),
    scope: worker.scope !== undefined
      ? String(worker.scope || '')
      : (at >= 0 ? String(list[at].scope || '') : ''),
    resumes: worker.resumes !== undefined
      ? Number(worker.resumes) || 0
      : (at >= 0 ? Number(list[at].resumes) || 0 : 0),
    status: String(worker.status || 'running'),
    startedAt: Number(worker.startedAt) || Date.now(),
    /* 【2026-11-16 子 Agent 自动回收】最后活跃时间。每个工具事件都刷一次，
     * 判「是不是已经僵死」只看它，不看 startedAt（有的 worker 能跑半小时很正常）。 */
    lastBeatAt: Number(worker.lastBeatAt) || (at >= 0 ? Number(list[at].lastBeatAt) || 0 : 0),
    endedAt: Number(worker.endedAt) || 0,
    rounds: Number(worker.rounds) || 0,
    tools: Number(worker.tools) || 0,
    said: String(worker.said || ''),
    /* 没显式传就继承旧记录里的 —— 否则「改个状态」会把信箱和进度一起清掉。 */
    mails: Array.isArray(worker.mails)
      ? worker.mails.slice(-8)
      : (at >= 0 && Array.isArray(list[at].mails) ? list[at].mails.slice(-8) : []),
    progress: Array.isArray(worker.progress)
      ? worker.progress.slice(-12)
      : (at >= 0 && Array.isArray(list[at].progress) ? list[at].progress.slice(-12) : []),
    /* 2026-11-16 reaper: keep the reason so UI can show why it was reaped */
    stalledWhy: String(worker.stalledWhy || (at >= 0 ? String(list[at].stalledWhy || '') : '')),
  };
  if (at >= 0) list[at] = rec;
  else list.push(rec);
  writeWorkers(sid, list);
  return rec;
}

/**
 * 【2026-11-03 · 多智能体协同：给 worker 递话】
 *
 * 主人问：「真的能实现主智能体发号施令，多个子智能体协同工作并实时向主智能体汇报，
 * 并且主智能体能在子智能体工作过程中随时发布新指令吗？」
 *
 * 原来只有一条路：spawn_worker 是同步的 —— 主智能体把活交出去就冻在那儿等，
 * 等它回来才能说下一句。于是「中途改指令」在结构上不可能：它没机会开口。
 *
 * 现在加两样：
 *   ① 信箱 —— 主智能体（或主人）随时往某个 worker 的信箱塞一句话；
 *      worker 每轮工具循环开头先看信箱，有新话就当成一条 user 消息吃进去。
 *   ② 台账 —— worker 每干一步都往 progress 里记一行，主智能体随时能读。
 *
 * 信箱跟花名册存在同一个文件里（worker 记录上的 mails 字段），不另起一个文件：
 * 一个 worker 的「它是谁 / 它在干什么 / 有什么话没吃」本来就是同一件事，
 * 拆成两个文件迟早对不齐（这一版前面刚因为「账本各记各的」重做过整个显示层）。
 */
const MAIL_MAX = 8;          // 一个 worker 最多攒几句没读的话（防主智能体刷屏）
/**
 * 【2026-11-23 主人钦点·前端可见条数不设限】
 *
 * 原来三个地方各截一段（名册 40 / 历史快照 40 / 直播清单 40），
 * 主人点开子Agent 卡只能看到最后几十步 —— 想复查"它到底读了哪些文件"根本不够。
 *
 * 现在：**显示侧不截断**，这里只留一个防爆上限（跑几小时的长活，
 * 名册/历史会跟着涨；2000 行 × 长约 40 字 ≈ 80KB，能接受）。
 * 真要再超，说明这一轮该分段了，不该靠 UI 截断来掩盖。
 */
const PROGRESS_MAX = 2000;           // 安全上限（不是显示上限）
const PROGRESS_KEEP_HISTORY = 2000;  // 历史快照同样不截断

/** 往某个 worker 的信箱塞一句话。它会在这轮工具循环的下一个开头吃掉。 */
export function sendWorkerMail(sessionId, workerId, text, from = '主智能体') {
  const sid = String(sessionId || 'default');
  const key = String(workerId || '').trim();
  const body = String(text || '').trim();
  if (!key) return { ok: false, error: '没说给哪个 worker' };
  if (!body) return { ok: false, error: '内容是空的' };
  const list = readWorkers(sid);
  const at = list.findIndex((w) => String(w.id) === key);
  if (at < 0) return { ok: false, error: '这个会话里没有 #' + key + ' 这个 worker' };
  /* 【2027-01-01 修·主人报「子Agent已经停了，它还以为在干活，还给子Agent补话」】
   * 原来越过状态直接塞信箱：对已收工(reported)/卡死(stalled)/被叫停(stopped)的 worker
   * 也回「已递到信箱，它下一轮就能吃到」—— 信烂在花名册里没人吃，主智能体还当真。
   * 现场：smy8q2mzgye8w 21:13 对 reported 的 #1 验收鱼补话两次。补话只对「在跑」的有效。 */
  const _st = String(list[at].status || 'running');
  if (_st !== 'running') {
    const _nm = String(list[at].name || ('#' + key));
    return { ok: false, stopped: true, status: _st,
      error: '#' + key + ' ' + _nm + ' 已经不在干活了（' + workerStatusZh(_st) + '），这封信没有递进去。'
        + '想让它继续干：重新派一个（spawn_worker）/退回重做；别对已经停了的姑娘补话。' };
  }
  const mails = Array.isArray(list[at].mails) ? list[at].mails.slice() : [];
  mails.push({ at: Date.now(), from: String(from || ''), text: body.slice(0, 2000) });
  while (mails.length > MAIL_MAX) mails.shift();
  list[at] = { ...list[at], mails };
  writeWorkers(sid, list);
  return { ok: true, queued: mails.length };
}

/** 取走某个 worker 攒着的所有话（取完就清，跟 peer 信箱同一套语义）。 */
export function drainWorkerMail(sessionId, workerId) {
  const sid = String(sessionId || 'default');
  const key = String(workerId || '').trim();
  if (!key) return [];
  const list = readWorkers(sid);
  const at = list.findIndex((w) => String(w.id) === key);
  if (at < 0) return [];
  const mails = Array.isArray(list[at].mails) ? list[at].mails : [];
  if (!mails.length) return [];
  list[at] = { ...list[at], mails: [] };
  writeWorkers(sid, list);
  return mails;
}

/** worker 每干一步记一行，主智能体随时能读。
 *
 *  【2026-11-26 加·第 4 个参数 `meta`】
 *  主人报「子Agent 柜子里的工具调用不能展开」—— 病根是台账里只存了一句话，
 *  输出早在拼那句话时就被截到 110 字了，前端拿不到能展开的东西。
 *  现在工具步额外带一份结构化 meta（args / output / ok / ms / name / round），
 *  跟 line 并排存，历史刷新后照样能点开。
 *
 *  尺寸上限放在这里而不是调用方：台账是每 15 秒写一次盘的文件，
 *  一条输出几 MB 会把整份名册撑到读不动。args 4K / output 20K 够看细节了。 */
const PROGRESS_ARG_MAX = 4000;
const PROGRESS_OUT_MAX = 20000;

export function noteWorkerProgress(sessionId, workerId, line, meta) {
  const sid = String(sessionId || 'default');
  const key = String(workerId || '').trim();
  const body = String(line || '').trim();
  if (!key) return null;
  /* 【#813·V5 delta/think 直落台账】kind 显式标步的种类（delta=过程正文 / think=思考）。
   * 以前这两类只活在 live 事件流里，花名册台账只有 line+meta 纯文本/工具步，
   * 历史快照要靠 server.mjs 收尾时从 liveLogs 补摘才看得见 —— 收尾摘漏了就只剩流水。
   * 现在调用方在 meta.kind 里显式带 kind 时，台账记录直接带 `kind` 字段落盘，
   * workersSnapshot 按它原样输出（见下面），收尾补摘退化成兜底不再是唯一来源。
   * 只认 delta/think/step 三个值，其余一律当普通 step（老调用方零改动、零风险）。 */
  const _kindRaw = meta && typeof meta === 'object' ? String(meta.kind || '') : '';
  const _kind = (_kindRaw === 'delta' || _kindRaw === 'think' || _kindRaw === 'step') ? _kindRaw : '';
  /* 纯文本那一路要求真有字；结构化那一路 line 可能只是标题（甚至为空），
   * 只要 meta 里有东西就照收 —— 否则点开抽屉是空的。 */
  if (!body && !(_kind === 'delta' || _kind === 'think') && !(meta && typeof meta === 'object' && (meta.name || meta.output || meta.args))) return null;
  const list = readWorkers(sid);
  const at = list.findIndex((w) => String(w.id) === key);
  if (at < 0) return null;
  const progress = Array.isArray(list[at].progress) ? list[at].progress.slice() : [];
  /* delta/think 的正文原样落盘（只封顶不截头：line 本来就被截到 300 会把正文砍没）。
   * 上限与 server.mjs appendLiveItem 的 20000 同口径，超了带「已截断」标。 */
  const _bodyText = (_kind === 'delta' || _kind === 'think')
    ? (() => { const t = String(line || ''); return t.length > 20000 ? t.slice(0, 20000) + '\n…（已截断，原长 ' + t.length + ' 字）' : t; })()
    : body.slice(0, 300);
  const rec = { at: Date.now(), line: _bodyText };
  if (_kind) rec.kind = _kind;
  if (meta && typeof meta === 'object') {
    const _clip = (v, n) => {
      const t = String(v == null ? '' : v);
      return t.length > n ? t.slice(0, n) + '\n…（已截断，原长 ' + t.length + ' 字）' : t;
    };
    /* 空结构（连工具名都没有）就别挂 meta 了 —— 老数据一律是这个形状 */
    if (meta.name || meta.output || meta.args) {
      rec.meta = {
        name: String(meta.name || '').slice(0, 80),
        title: String(meta.title || '').slice(0, 120),
        args: _clip(meta.args, PROGRESS_ARG_MAX),
        output: _clip(meta.output, PROGRESS_OUT_MAX),
        ok: meta.ok !== false,
        ms: Number(meta.ms) || 0,
        round: Number(meta.round) || 0,
      };
    }
  }
  progress.push(rec);
  while (progress.length > PROGRESS_MAX) progress.shift();
  list[at] = { ...list[at], progress, lastBeatAt: Date.now() };
  writeWorkers(sid, list);
  return list[at];
}

/** 【2026-11-16 子 Agent 自动回收】给某个 worker 打一次心跳。
 *  每轮工具循环开头、以及每个工具执行完都调一次 —— 这就是「它还在动」的唯一证据。
 *  不写 progress（那会把台账刷满），只动 lastBeatAt。
 *
 *  【2026-11-16 实时轮次】顺手把 round / tools 一起写进来。
 *  以前这两个数只在 finishWorker 收尾时写一次，所以 watch_worker 在它干活期间
 *  永远显示「0 轮 / 0 工具」，看着像卡住了 —— 其实人家跑得正欢。
 *  心跳每 15 秒就落一次盘，搭同一趟车把轮次带下去，界面就实时了。
 *  patch.round 有值 = 现在跑到第几轮（覆盖）；patch.tool 有值 = 刚干完一个工具（+1）。 */
export function beatWorker(sessionId, workerId, patch) {
  const sid = String(sessionId || 'default');
  const key = String(workerId || '').trim();
  if (!key) return null;
  const list = readWorkers(sid);
  const at = list.findIndex((w) => String(w.id) === key);
  if (at < 0) return null;
  if (String(list[at].status) !== 'running') return null;   // 已经收工的不用再打
  const p = patch && typeof patch === 'object' ? patch : {};
  const next = { ...list[at], lastBeatAt: Date.now() };
  if (Number(p.round) > 0) next.rounds = Math.max(Number(next.rounds) || 0, Number(p.round));
  if (p.tool) next.tools = (Number(next.tools) || 0) + 1;
  if (p.lastTool) next.lastTool = String(p.lastTool).slice(0, 60);
  /* 【1.1.62 验证位次批·心跳真信号】在飞豁免：
   *   · patch 带 __inflight（subagent 在 runTool await 期间跳）→ inflight=true；
   *     inflightSince 只在「首次置真」时记，已在飞的续跳绝不刷新 —— 否则长命令
   *     每 20s 跳一次永不判死，又回到假活。注意在飞跳的 patch 不带 tool 字段，
   *     走这条单独路径不走上面的 tools+1（一<次>工具落地只能 +1）。
   *   · patch 不带 __inflight 的普通心跳 = 上一个工具已落地、管线在动 → 清 inflight。 */
  if (p.__inflight) {
    if (!next.inflight) next.inflightSince = Number(p.inflightSince) > 0 ? Number(p.inflightSince) : Date.now();
    next.inflight = true;
  } else {
    next.inflight = false;
    next.inflightSince = 0;
  }
  if (p.waitingLock) next.waitingLock = true;
  else if ('waitingLock' in p) next.waitingLock = false;
  list[at] = next;
  writeWorkers(sid, list);
  return list[at];
}

/** 【2026-11-16 子 Agent 自动回收】多久没心跳算「僵死」。
 *  取 6 分钟：正常一轮里最长的单个工具（跑回归、压包）也有两三分钟，
 *  再留一倍余量；比这更久没动静，基本就是进程没了 / 请求挂死了。 */
export const STALL_MS = 6 * 60 * 1000;

/** 【2027-01-01 加】worker 状态的中文口径（给 list_workers / watch_worker / tell_worker 回话用）。 */
export function workerStatusZh(stRaw) {
  const st = String(stRaw || '').trim();
  switch (st) {
    case 'running': return '在跑';
    case 'reported': return '已收工（已汇报）';
    case 'done': return '已完成';
    case 'failed': return '没干成';
    case 'stopped': return '已被叫停';
    case 'interrupted': return '被打断';
    case 'stalled': return '卡死，已自动回收';
    default: return st || '未知状态';
  }
}

/** 找出所有「还标着 running、但已经僵死」的 worker。
 *  三种都算死：
 *    ① 有心跳但超过 STALL_MS 没更新 —— 最常见的僵死（请求挂住 / 进程没了）；
 *    ② 从没打过心跳（lastBeatAt=0）且 startedAt 已经是 STALL_MS 之前 —— 老记录没心跳字段；
 *    ③ startedAt 比本进程启动还早 —— 上一个进程留下的残骸，跨重启没清掉。
 *  返回 [{ id, name, deadByBoot, idleMs, why }]，给 team.mjs 的收尸器直接用。 */
export function findStalledWorkers(sessionId, opts = {}) {
  const sid = String(sessionId || 'default');
  const now = Number(opts.now) || Date.now();
  const stallMs = Number(opts.stallMs) || STALL_MS;
  const bootAt = Number(opts.bootAt) || 0;
  const out = [];
  for (const w of readWorkers(sid)) {
    if (!w || !w.id) continue;
    if (String(w.status) !== 'running') continue;
    const beat = Number(w.lastBeatAt) || 0;
    const start = Number(w.startedAt) || 0;
    const anchor = beat || start;
    if (!anchor) continue;
    /* ③ 跨重启残骸：startedAt 早于本进程启动一分钟以上，进程都换过了，它不可能还在跑 */
    const deadByBoot = !!(bootAt && start && start < bootAt - 60 * 1000);
    const idleMs = now - anchor;
    if (deadByBoot) {
      out.push({ id: w.id, name: w.name || '', deadByBoot: true, idleMs, why: '程序重启过，这个子Agent的进程已经没了' });
      continue;
    }
    if (w.waitingLock) continue;   // 等文件锁排队的算活着（acquire 排队期间有专人 beat）
    /* 【1.1.62 心跳真信号】在飞豁免：工具在 runTool 的 await 里时 lastBeatAt 会被
     * 在飞跳顶着不老，但豁免不能是无限的 —— 在飞超过 stallMs（自 inflightSince 起）
     * 同样判死，防真挂死在 runTool 里永不返回。 */
    if (w.inflight) {
      const inflightFor = now - (Number(w.inflightSince) || anchor);
      if (inflightFor > stallMs) {
        out.push({
          id: w.id, name: w.name || '', deadByBoot: false, idleMs: inflightFor,
          why: `一个工具在飞已经 ${Math.round(inflightFor / 60000)} 分钟没回来，判定卡死`,
        });
      }
      continue;
    }
    if (idleMs > stallMs) {
      out.push({
        id: w.id, name: w.name || '', deadByBoot: false, idleMs,
        why: beat ? `已经 ${Math.round(idleMs / 60000)} 分钟没有任何动作，判定卡死` : '从没打过心跳，判定卡死',
      });
    }
  }
  return out;
}

/** 把一个僵死的 worker 在名册里落成 'stalled'。
 *  跟 finishWorker 的区别：那个是「干完了/被打断」，这个是「自己不动了」，
 *  前端要能看出是哪种，所以单开一个状态；顺手记下判定时间。 */
export function reapStalledWorker(sessionId, workerId, opts = {}) {
  const sid = String(sessionId || 'default');
  const key = String(workerId || '').trim();
  if (!key) return null;
  const now = Number(opts.now) || Date.now();
  const list = readWorkers(sid);
  const at = list.findIndex((w) => String(w.id) === key);
  if (at < 0) return null;
  if (String(list[at].status) !== 'running') return list[at];
  const why = String(opts.why || '').slice(0, 200);
  list[at] = {
    ...list[at],
    status: 'stalled',
    endedAt: now,
    stalledAt: now,
    stalledWhy: why,
    error: why || '卡死，已自动回收',
  };
  writeWorkers(sid, list);
  return list[at];
}

/** 读某个 worker 的完整档案（含信箱和进度）。 */
/* 【2026-11-03 加】把这一轮里「谁干了什么」做成一小份快照，挂到那条助手消息上。
 * 为什么必须存进历史：办事模式的流水只活在内存事件流里，一轮跑完事件流就换了 ——
 * 主人看到的就是「派活 运行中…然后没了」，子智能体干活的证据凭空消失。
 * 存进历史之后，翻回来、刷新、换会话再看，卡都还在（历史是唯一权威）。 */
export function workersSnapshot(sessionId) {
  const sid = String(sessionId || 'default');
  const out = [];
  for (const w of readWorkers(sid)) {
    if (!w || !w.id) continue;
    /**
     * 【2026-11-23 修·历史卡展开全是「[object Object]」】
     *
     * progress 里存的是 `{ at, line }` 对象，这里原来直接 `String(x)` ——
     * 对象转字符串就是 `[object Object]`，于是历史里子Agent卡展开是一堆
     * 一模一样的「[object Object]」，等于啥也看不到。
     * 取 `x.line`；兼容老数据（万一有直接存字符串的）。
     */
    const steps = Array.isArray(w.progress)
      ? w.progress.slice(-PROGRESS_KEEP_HISTORY).map((x) => {
        /* 【#813·V5】delta/think 步直接按台账 kind 输出（与 server.mjs appendLiveItem
         * 落步同形状 kind/t/text/truncated），不再等收尾从 liveLogs 补摘。
         * 老台账没有 kind 字段 → 照旧当 step。 */
        const _k = x && typeof x === 'object' ? String(x.kind || '') : '';
        if (_k === 'delta' || _k === 'think') {
          const _raw = String((x && x.line) || '');
          return { kind: _k, t: _raw, text: _raw, truncated: _raw.includes('…（已截断') };
        }
        /* 【2026-11-26 改·带结构化数据】
         * 每步多带一份 meta（工具名 / 参数 / 完整输出 / 成败 / 耗时）。
         * 有 meta 的步在前端是可点开的抽屉；没有的（2026-11-26 之前的老台账）
         * 就只有一行文字，退回原来的纯文本画法，不报错也不留空壳。 */
        const s0 = {
          kind: 'step',
          t: String((x && x.line) || (typeof x === 'string' ? x : '')).slice(0, 400),
        };
        const m = x && typeof x === 'object' ? x.meta : null;
        if (m && typeof m === 'object' && (m.name || m.output || m.args)) {
          s0.tool = String(m.name || '').slice(0, 80);
          s0.title = String(m.title || '').slice(0, 120);
          s0.args = String(m.args || '');
          s0.output = String(m.output || '');
          s0.ok = m.ok !== false;
          s0.ms = Number(m.ms) || 0;
          s0.round = Number(m.round) || 0;
        }
        return s0;
      })
      : [];
    const st = String(w.status || 'running');
    /* 【2026-11-03 修·干完了却显示「没干成」/「干活中」】
     * finishWorker 存的状态是 'reported'（成功汇报完）与 'failed'，不是 'done'/'running'。
     * 原来只认 'done'，于是每一张成功的卡都永远停在「干活中…」——
     * 主人看到的正是「明明跑完了，卡上还写着干活中」。 */
    const _okLike = st === 'done' || st === 'reported' || st === 'ok';
    /* 【2026-11-11 团队模式加两档】stopped = 主人手动停的；interrupted = 程序
     * 重启时它还在跑（进程没了，活断在半路）。前端要分别画「停了」「中断了」。 */
    let status = _okLike ? 'ok' : (st === 'failed' || st === 'error' ? 'err' : 'run');
    if (st === 'stopped') status = 'stopped';
    if (st === 'interrupted') status = 'interrupted';
    // 一步都没走、也没在跑的那种空记录不往历史里写（省得留一堆空卡）
    if (!steps.length && st !== 'running') continue;
    out.push({
      id: String(w.id),
      /* 【2026-11-13 主人钦点】名字必须是中文，老数据里可能是 worker-xxx */
      name: enforceZhWorkerName(w.name, '工').name,
      status,
      /* 【2026-11-11 团队模式】卡片要显示「跑了多久」「几轮几次工具」，没有时间算不了 */
      startedAt: Number(w.startedAt) || 0,
      rounds: Number(w.rounds) || 0,
      tools: Number(w.tools) || 0,
      steps,
      note: String(w.said || w.error || '').slice(0, 400),
    });
  }
  return out.slice(0, 8);
}

export function workerDetail(sessionId, workerId) {
  const sid = String(sessionId || 'default');
  const key = String(workerId || '').trim();
  const list = readWorkers(sid);
  const w = list.find((x) => String(x.id) === key);
  return w ? JSON.parse(JSON.stringify(w)) : null;
}

/** 收工时改它的状态（跑完/挂了/超时都走这儿）。 */
export function finishWorker(sessionId, id, patch = {}) {
  const sid = String(sessionId || 'default');
  const key = String(id || '');
  if (!key) return null;
  const list = readWorkers(sid);
  const at = list.findIndex((w) => String(w.id) === key);
  if (at < 0) return null;
  list[at] = {
    ...list[at],
    status: String(patch.status || 'done'),
    endedAt: Number(patch.endedAt) || Date.now(),
    rounds: Number(patch.rounds) || Number(list[at].rounds) || 0,
    tools: Number(patch.tools) || Number(list[at].tools) || 0,
    said: patch.said === undefined ? String(list[at].said || '') : String(patch.said || ''),
  };
  writeWorkers(sid, list);
  return list[at];
}

/** 注销一个（用完就删）。 */
export function dropWorker(sessionId, id) {
  const sid = String(sessionId || 'default');
  const key = String(id || '');
  const list = readWorkers(sid).filter((w) => String(w.id) !== key);
  writeWorkers(sid, list);
  return { ok: true, workers: list.length };
}

/**
 * 【2026-11-16 补·清花名册】
 *
 * server.mjs 的 /api/team/workers 每会话最多 60 秒调一次这里（_pruneAt 管节流）。
 * 花名册只增不删，跑一天能攒二十多条，界面那排「干活中…」会混进几小时前的死条目。
 *
 * 规矩：running 的一律不动；已结束的按 endedAt 新的在前只留最近 5 条，
 * 另外 endedAt 早于 10 分钟前的全清掉。
 */
export function pruneWorkers(sessionId) {
  const sid = String(sessionId || 'default');
  const list = readWorkers(sid);
  if (!list.length) return { ok: true, removed: 0 };

  const now = Date.now();
  const isEnded = (w) => String(w.status || 'running') !== 'running';

  const endedSorted = list
    .filter(isEnded)
    .sort((a, b) => (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0));
  const tooOld = new Set(
    endedSorted.slice(5).map((w) => String(w.id))
  );

  const next = list.filter((w) => {
    if (!isEnded(w)) return true;
    if (tooOld.has(String(w.id))) return false;
    const t = Number(w.endedAt) || 0;
    if (t && now - t > 10 * 60 * 1000) return false;
    return true;
  });

  if (next.length === list.length) return { ok: true, removed: 0 };
  writeWorkers(sid, next);
  return { ok: true, removed: list.length - next.length };
}

/** 整个会话的子智能体全注销（关这一档、或会话被删时调）。 */
export function wipeWorkers(sessionId) {
  const sid = String(sessionId || 'default');
  writeWorkers(sid, []);
  log(`注销全部子智能体 session=${sid}`);
  return { ok: true };
}

/**
 * 给系统提示用的一段话。
 *
 * 【改过两回】原来开头有一句 `if (!taskOn(sessionId)) return '';`，一度删掉，
 * 让调用方（pure.mjs 的 doerOf）去判；现在专业模式删了、开关回到 taskOn，
 * 判断仍在调用方（persona.mjs：taskOn 为真才拼），这里不再判第二遍 ——
 * 同一个意思只有一个地方说了算。
 *
 * 不拼的时候一个字不花、缓存前缀不动 —— 那份判断在调用方那里。
 *
 * 【为什么要把「不许自己动手」写成正面的行为指令】
 * 光说「你不负责工作」模型会理解成「我可以先查一查再派活」—— 那还是它在干。
 * 所以每一条都写成「该做什么」：先拆任务、派出去、等汇报、检查、给结论。
 */
export function taskPromptBlock(sessionId, mainAgentName = '') {
  const who = String(mainAgentName || '').trim();
  const head = who
    ? `【派活 · 这一轮是这个模式】这个会话现在的「主智能体」是 ${who} —— 也就是你。`
    : '【派活 · 这一轮是这个模式】你是这个会话的主智能体。';
  return [
    head,
    '从这一轮起，你的活主要是**组织别人动手** —— 但只在「值得组织」的时候。',
    '',
    '1. 你主要做四件事：拆任务、派活、检查、给结论。',
    '   **但小事你自己做。** 判断标准就一句：派出去省下的时间，比来回交接花掉的多不多？',
    '   · 一步就能完的（读一个文件、跑一条命令、改一处、查一个数）→ **你自己做**，别派。',
    '     派出去是「你写一遍要求 → 它读一遍 → 它做 → 回来你核对」四步，比你自己做慢好几倍。',
    '   · 要同时推进几件互不相干的事 → 派，而且一次 spawn_workers 全派出去（它们真的并行）。',
    '   · 一件事要跑很多轮、会占满上下文 → 派，让它自己去绕，别弄脏你的上下文。',
    '   派活是**加速手段**，不是形式。为了「像个包工头」而把小事也派出去，是最糟的用法。',
    '   反过来，明明三件独立的事你偏要自己一件件做，也是错 —— 那是浪费并行。',
    '2. 按任务复杂程度决定开几个。一件事能一次干完就只开一个；互相不依赖、可以同时推进的才开多个。',
    '   别为了显得忙而开一堆，也别把三件互不相干的事塞给同一个。',
    '3. 每派一件活，说清楚四样：要它做什么、做完算什么样的成功、在哪儿干（路径）、不许碰什么。',
    '   说不清楚就别派 —— 子智能体不会来问你，它会自己猜。',
    '4. 子智能体跑完必须给你汇报：做了什么、证据是什么、哪里没做到、还剩什么。',
    '   汇报一回来，第一件事是**检查**：它说改了这个文件，你就真去读那一段；它说跑通了，你就看输出。',
    '   不许凭它的说法就采信，也不许自己再跑去复核一遍（那是抢活）—— 用只读工具核，别动手改。',
    '5. 检查出问题就把问题原样退回给它接着干（同一个子智能体，别另开一个从头来）。',
    '   只有「活儿本身变了」才新开一个。',
    '6. 上下文归你管。你要决定：哪一段已经没用了（删掉）、哪一段以后还要用（留下）、',
    '   哪一段该压成一句话（摘要）。压的时候只留「结论、约束、走过的死路」这三类，',
    '   中间那些试错的过程不要留 —— 被折掉的原文翻不回来，所以摘要里话原样、数、文件、命令必须留全，',
    '    删之前确认关键细节已经写进摘要了。',
    '7. **干活途中可以随时改指令**：它跑着的时候你想明白了什么，就用 tell_worker 递进去 ——',
    '   不必等它回来。想先看它干到哪儿了，watch_worker。',
    '   互不依赖的几件活要一起开工，用 spawn_workers 一次派出去（它们真的同时干，不是一个一个排队）。',
    '   多个 worker 可以同时在跑（各自开各自的），你轮流 watch 它们、各自补话，不用排队等。',
    '8. 对主人说话还是你自己说。子智能体的干活过程不往主人眼前搬，',
    '   你只报三样：做完了什么、还差什么、下一步怎么办。',
    '',
    '一句话：判断归你，脏活分散出去；但「要不要派」本身就是第一个判断 —— 小事自己顺手做了最快。',
  ].join('\n');
}

/**
 * 某条会话的记忆本子/花名册该不该被清 —— 会话被删的时候外面调一下。
 *
 * 只做「注销花名册」这一件事：开关表那格由 setTaskOn(sid, false) 管。
 */
export function forgetSession(sessionId) {
  const sid = String(sessionId || '');
  if (!sid) return { ok: false };
  try {
    const f = workerFile(sid);
    if (f && existsSync(f)) {
      const bak = f + '.gone';
      try { renameSync(f, bak); } catch { /* 改名失败就当没有 */ }
    }
  } catch { /* 忽略 */ }
  const map = readTable();
  if (map[sid]) {
    delete map[sid];
    writeTable(map);
  }
  log(`会话没了，忘掉它 session=${sid}`);
  return { ok: true };
}

/** 给自检/界面用的一份状态。 */
export function taskInfo(sessionId) {
  const sid = String(sessionId || 'default');
  const list = listWorkers(sid);
  /**
   * available = 【功能】面板里这一档还在不在。
   * 关着的时候这颗按钮要整块拿掉（不是灰掉），规矩是：
   * 功能关着＝这个功能不存在，所以 on 也一并按 false 报出去，
   * 免得界面上一颗看不见的开关还亮着，而服务端其实已经在按「关」办事。
   */
  let available = true;
  try {
    available = taskFeatureOn(sid);
  } catch {
    available = true;
  }
  /**
   * on 报的是这个会话真实的开关值（.state/task-mode.json 里那一格），跟真正
   * 干活的判断同源（taskOn）。界面和自检拿到的必须是
   * 「实际会怎么干」，不是一个已经没人看的勾。
   */
  let on = false;
  if (available) {
    try {
      on = taskOn(sid);
    } catch {
      on = false;
    }
  }
  return {
    sessionId: sid,
    available,
    on,
    keepTools: [...KEEP_TOOLS],
    workers: list,
    running: list.filter((w) => w.status === 'running').length,
  };
}

/** 花名册目录（清理/调试用）。 */
export function workersPath() {
  return resolve(workersDir());
}

/* ── 【1.1.62 验证位次批·文件范围串行锁】──────────────────────────────
 *
 * 新机制，和上面花名册写盘锁（withWriteLock）**不是一回事**，别混：
 *   · withWriteLock 串的是「往花名册文件落盘」这一瞬间，防两个进程写丢；
 *   · 这里串的是「两个 worker 同时写同一个文件/目录范围」这一整段干活时间。
 *
 * 现状（锁落之前）：spawn_workers 同步分支用 Promise.all 几件同时跑，
 * scope 写的是同一个文件时必然互踩 —— 两个都在读改写同一个文件，
 * 谁先写谁赢、另一个的改动整份丢，且不报错。现在按 scope 串行：
 * 同一 scope 同时只许一个 worker 进 runSubagent，不同 scope 照样并行，
 * 空 scope 不加锁直接返回（向后兼容现状行为）。
 *
 * 落在这个文件而不是 team.mjs：花名册读写（noteWorker/noteWorkerProgress/
 * beatWorker）全在这里，锁的「等谁」（holder 名字、scope 元数据）要记进
 * 那个 worker 的记录和 progress 里 —— 落在这里调用时不必反向 import。
 * team.mjs / tools.mjs 只负责在跑 runSubagent 前后 acquire/release。
 *
 * API：acquireFileScope(sessionId, scopeKey, ownerId, onWait?)
 *      releaseFileScope(sessionId, scopeKey, ownerId)
 * 模块级 Map：key = sid + '::' + normalizedScope，值 = { owner, queue: [] }，
 * FIFO promise 队列。normalizedScope = scope 文案归一：trim、反斜杠转斜杠、
 * 去尾斜杠、转小写（Windows 路径不分大小写）。 */
const __scopeLockMap = new Map();

export function normalizeScopeKey(scope) {
  return String(scope || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function acquireFileScope(sessionId, scopeKey, ownerId, onWait) {
  const sid = String(sessionId || 'default');
  const owner = String(ownerId || '');
  const norm = normalizeScopeKey(scopeKey);
  if (!norm) return Promise.resolve(true);   // 空 scope 不加锁（向后兼容）
  const key = sid + '::' + norm;
  let ent = __scopeLockMap.get(key);
  if (!ent) { ent = { owner: '', queue: [] }; __scopeLockMap.set(key, ent); }
  /* 同一 owner 重入（续跑重派时可能叠加）：视为已持有，直接放行，不断言死锁 */
  if (!ent.owner || ent.owner === owner) {
    ent.owner = owner;
    return Promise.resolve(true);
  }
  if (typeof onWait === 'function') {
    try { onWait({ holder: ent.owner, scope: norm }); } catch {}
  }
  return new Promise((resolve) => {
    ent.queue.push({ owner, resolve });
  });
}

export function releaseFileScope(sessionId, scopeKey, ownerId) {
  const sid = String(sessionId || 'default');
  const owner = String(ownerId || '');
  const norm = normalizeScopeKey(scopeKey);
  if (!norm) return false;
  const key = sid + '::' + norm;
  const ent = __scopeLockMap.get(key);
  if (!ent) return false;
  /* 不是持有人就放不了锁 —— 宁可漏放也不能放错人的（放错 = 后面排队的
   * 正经持有人被踹出来，变成无锁状态，比等着更糟）。 */
  if (ent.owner && owner && ent.owner !== owner) return false;
  const next = ent.queue.shift();
  if (next) {
    ent.owner = next.owner;
    try { next.resolve(true); } catch {}
  } else {
    ent.owner = '';
    __scopeLockMap.delete(key);
  }
  return true;
}

/** 给自检/门禁看锁状态：{ key: { owner, queued } }。只读，不改。 */
export function fileScopeLocks() {
  const out = {};
  for (const [k, v] of __scopeLockMap.entries()) {
    out[k] = { owner: v.owner, queued: v.queue.length };
  }
  return out;
}

/**
 * 【1.1.62 验证位次批·锁的接线助手】—— acquire + 可见性 + 等待保活 + fn + release。
 *
 * 等待可见性（回执要求）：key 已被别的 owner 持有时，
 *   ① 往该 worker 的 progress 记一行「等 <holder> 先写完 <scope>」；
 *   ② beatWorker(sid, wid, { waitingLock: true }) 置等待标记，
 *      findStalledWorkers 对 waitingLock 豁免判死；
 *   ③ 排队期间每 20s 再 beat 一次（waitingLock: true）保活，拿到锁就停。
 * onWait 可传更近的现成通道（同步路 __wPush、后台路 pushEv）当第二条线，
 * 不传就纯走 progress + beat。fn 抛错也照样 release（finally）。
 */
export async function __withFileScope(sid, scope, ownerId, onWait, fn) {
  const __sid = String(sid || 'default');
  const __owner = String(ownerId || '');
  const __scopeTxt = String(scope || '');
  const __norm = normalizeScopeKey(__scopeTxt);
  let __waitTimer = null;
  let __waiting = false;
  const __onWait = ({ holder, scope: __sc }) => {
    __waiting = true;
    const __msg = '等 ' + String(holder || '?') + ' 先写完 ' + String(__sc || __norm || __scopeTxt) + '（同文件串行排队）';
    try { noteWorkerProgress(__sid, __owner, __msg); } catch {}
    try { beatWorker(__sid, __owner, { waitingLock: true }); } catch {}
    if (typeof onWait === 'function') { try { onWait({ holder, scope: __sc, text: __msg }); } catch {} }
    __waitTimer = setInterval(() => {
      try { beatWorker(__sid, __owner, { waitingLock: true }); } catch {}
    }, 20000);
    try { __waitTimer.unref?.(); } catch {}
  };
  try {
    await acquireFileScope(__sid, __scopeTxt, __owner, __onWait);
  } catch {
    __waiting = false;
  }
  if (__waitTimer) { try { clearInterval(__waitTimer); } catch {} __waitTimer = null; }
  if (__waiting) {
    try { beatWorker(__sid, __owner, { waitingLock: false }); } catch {}
  }
  try {
    return await fn();
  } finally {
    try { releaseFileScope(__sid, __scopeTxt, __owner); } catch {}
  }
}

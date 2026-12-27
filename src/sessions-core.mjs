// Sessions on disk: .state/sessions/<id>.json + _last.json (最近会话).
// Every turn writes back to disk, so a reload/power-cut never loses the conversation.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync, openSync, writeSync, fsyncSync, closeSync, unlinkSync } from 'node:fs';
/* 【2026-11-11 加】会话列表要用异步读盘，别再拿 readFileSync 把事件循环钉住
 * （实测 /api/sessions 重算那一下会把整台服务卡 1.6~2.4 秒，见 listSessionsAsync 的注释）。 */
import * as fsp from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { config } from './config.mjs';
import { acknowledgeSavedTools } from './tool-journal.mjs';

const DIR = join(config.dataDir, '.state', 'sessions');
const TRASH = join(DIR, '.trash');
const LAST = join(DIR, '_last.json');
const PLAN_DIR = join(config.dataDir, '.state', 'plan');
const MAX_TITLE = 40;

const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function isSessionId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

function ensureDir(dir = DIR) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function fileFor(id) {
  return join(DIR, `${id}.json`);
}

/**
 * 睡一小会儿（同步版）。给下面的 rename 重试用 —— writeFileAtomic 是同步函数，
 * 里面不能 await，Atomics.wait 是同步阻塞里最省事、不烧 CPU 的睡法。
 */
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {}
}

/**
 * 原子写：先写同目录下的 .tmp，fsync 落盘，再 rename 覆盖目标。
 *
 * 【为什么不用 writeFileSync 直接盖】2026-10-29 修。
 * writeFileSync 是「打开目标 → 截断成 0 字节 → 往里写」，中间任何一刻进程被杀、
 * 断电、磁盘满，目标文件就停在「空的」或「半截 JSON」的状态 —— 整个会话当场没了，
 * 而且 JSON 坏掉之后 loadSession 只会当「这会话不存在」，连抢救的机会都没有。
 * rename 在同一分区上是原子的：要么还是旧的完整文件，要么就是新的完整文件。
 *
 * 【rename 撞 EPERM 不能就此罢手】2026-11-01 修 —— 那次真的丢了内容。
 *
 * 主人看到控制台红字：
 *   EPERM: operation not permitted, rename
 *   '...\sessions\smvv46rof8ijm.json.tmp-544' -> '...\sessions\smvv46rof8ijm.json'
 * 会话没写进盘 —— 磁盘上那份停在 00:59:59，进程 01:03 才重启，中间那几分钟的话全没了。
 *
 * Windows 上 rename 覆盖一个「正被别的句柄打开着」的文件会回 ERROR_ACCESS_DENIED，
 * Node 摊成 EPERM。打开它的通常不是我们自己（本项目读会话都是读完即关、不常驻 fd），
 * 而是杀毒软件扫刚写出来的文件、搜索索引器、备份/同步工具 —— 全是几百毫秒内的短暂占用。
 * 旧实现一次失败就 throw，撞上一次就丢一轮对话；而它偏偏在「文件刚被写大」时最容易撞上
 * （杀毒就是见新文件才扫），也就是内容最多的那几轮最危险。
 *
 * 现在的做法：
 *   ① tmp 文件名带 pid + 随机串 —— 同进程两处并发写不会再撞到同一个 tmp 路径；
 *   ② EPERM / EACCES / EBUSY 重试 6 次，退避 20→120ms（合计约半秒）；
 *   ③ 还换不上就退回「直接写目标文件」：原子性让一步，但这一轮的话必须留下。
 *      直接写是「截断再写」，那半毫秒里断电仍可能坏，属于极小概率；
 *      而 rename 被占是每次杀毒扫描都可能撞上的常事。两害相权，选留下内容。
 *
 * @returns {'rename'|'direct'} 怎么落下去的，只为了能记日志
 *
 * 【2026-11-10 D2 导出】原来只有本文件在用（会话存盘、_last.json）。
 * 但全仓还有几处状态文件在用裸 writeFileSync 直接盖：
 * thinking.json / models.json / session-overrides.json / diag.log 轮转 ——
 * 它们同样会「进程被杀时留半截 JSON」。导出复用，崩溃不再留半截状态文件。
 */
export function writeFileAtomic(file, text) {
  /**
   * tmp 名字：以 `.` 开头、且不伪装成 `.json` —— 2026-11-01 加。
   *
   * 原来叫 `<id>.json.tmp-<pid>`。任何「遍历会话目录」的代码（我们自己、测试、外部工具）
   * 都会把它当成一个会话文件抓走；等 rename 把它搬走，那边 stat 就 ENOENT。
   * 实测就是这么挂的：_t_select 复制目录时炸在
   *   stat ...\smvvr7pdnhyp4.json.tmp-30348-bsp77o
   * 现在的名字 `.<id>.json.tmp-<pid>-<随机>`：以点开头 —— listSessions 本来就跳过点开头的，
   * 别人的遍历也天然忽略；后缀不是 .json，认错过一次的东西不会再认错第二次。
   */
  const tmp = join(dirname(file), '.tmp-' + basename(file) + '-' + process.pid + '-' + Math.random().toString(36).slice(2, 8));
  let fd = null;
  try {
    fd = openSync(tmp, 'w');
    writeSync(fd, text);
    try { fsyncSync(fd); } catch {}
    closeSync(fd);
    fd = null;

    let lastErr = null;
    for (let i = 0; i < 6; i++) {
      try {
        renameSync(tmp, file);
        return 'rename';
      } catch (e) {
        lastErr = e;
        const code = e && e.code;
        if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw e;
        sleepSync(20 * (i + 1));
      }
    }

    // 重试到底也换不上：别再抛了，直接把内容写进目标文件。
    try {
      console.warn('[sessions] rename 连试 6 次都被占（' + String((lastErr && lastErr.code) || lastErr) + '），改为直接写目标文件：' + file);
    } catch {}
    writeFileSync(file, text);
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch {}
    return 'direct';
  } catch (e) {
    if (fd !== null) { try { closeSync(fd); } catch {} }
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch {}
    throw e;
  }
}

/**
 * 会话文件在磁盘上的完整路径。
 * 给外面（server.mjs）用：它靠 statSync 这个文件判断内存缓存是不是过期了。
 * 不导出的话外面只能自己拼一遍路径 —— 拼错了就悄悄失效，这类 bug 最难查。
 */
export function sessionPath(id) {
  return fileFor(id);
}

function cleanTitle(t) {
  return String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
}

/** First user line doubles as the session title. */
export function titleFromMessage(text) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return '新会话';
  const line = raw.split(/[。！？!?\n]/)[0].trim() || raw;
  return line.slice(0, MAX_TITLE);
}

export function newSessionId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 【2026-11-18 加·轮次 id】
 *
 * 为什么要有这个：以前「这一轮」只有隐含的定义（历史里最后一条 user 之后，
 * 或者 live.startedAt 之后），前端要把「直播那半」和「历史那半」对齐时
 * **只能靠正文文本比对 + 下标推算**（见 src-ui/items.js 的 _pendingNorm）。
 * 文本比对在四种情况下必然失效：连发两句一样的话、空格差异、
 * 长消息被截断、正文被压缩改写 —— 那正是主人看到的「偶尔重复 / 闪一下 / 顺序不对」。
 *
 * 现在每一轮起手就发一个 id，两边都带着它：
 *   · 直播：live.turnId（/api/chat/live 会回给前端）
 *   · 历史：这一轮接回历史的每条消息上挂 `_turn`
 * 前端只要问一句「这个 turnId 在历史里出现过吗」，就知道直播那半是不是已经落盘了 ——
 * 不用再猜文本。
 *
 * 前缀用 `t` 跟会话 id（`s`）区分，形状沿用 newSessionId 那套（时间戳 36 进制 + 随机尾巴），
 * 好处是**天然有序**：日志里一眼能看出哪一轮在前。
 */
export function newTurnId() {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 【2026-12-27 #478-丁1·逐条消息稳定 id】
 *
 * 形状学 newTurnId：'m' + 时间戳36进制 + 随机尾巴。但多一段单调计数：
 * 实测 newTurnId 同款（时间戳 + 4 位随机）在同毫秒紧连发 20 万个撞了 64 次
 * —— 逐条 id 要拿来当唯一身份（续接对齐、后续 JSONL append 定位），撞一次就是
 * 两条消息共用一个 id，比轮次 id 撞了的代价大得多，所以加进程内单调计数段
 * （36 进制、至少 3 位），同毫秒连发也绝不相同。计数溢出回绕要 46656×36^k 量级，
 * 实际用不到；就算回绕，时间戳 + 随机段还会变。
 *
 * 这个 id 只盖在落盘那一刻（saveSession）与读回补齐（shapeSession）两处，
 * 且**已有 _id 绝不重盖**——稳定是命门：续接对齐（直播↔历史）、后续逐条 append
 * 定位都靠「同一条消息在内存、磁盘、重读之后还是同一个 id」。重盖一次，
 * 这些对齐全断。老会话没有 _id，读回时在内存副本里补发（见 backfillMsgIds），
 * 下次 saveSession 从内存整份序列化时自然带上落盘，不需要读时立刻写盘。
 */
let _msgIdSeq = 0;
export function newMsgId() {
  _msgIdSeq += 1;
  const seq = _msgIdSeq.toString(36).padStart(3, '0');
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${seq}`;
}

/** 一条消息有没有可用的 _id：非空字符串才算数（空串/数字/缺失都当没有）。 */
function hasMsgId(m) {
  return !!(m && typeof m === 'object' && typeof m._id === 'string' && m._id);
}

/**
 * 落盘前统一盖章：给缺 _id 的消息就地补 _id，已有的原样保留（绝不重盖，理由见 newMsgId）。
 * 就地改是对的：saveSession 本来就要从 session.messages 序列化写盘（payload.messages），
 * 盖在内存对象上同-process 后续引用（getSession 缓存、下一轮续接）拿到的就是同一个 id，
 * 不会出现「盘上一个、内存一个」。对合流/去重无副作用：messageKey（role+tool_call_id+
 * tool_calls id+正文）与 messageIdentity（只看 tool_call_id/tool_calls id）都不读 _id，
 * 合流比的是指纹不是整对象 JSON，见 messageKey/messageIdentity 定义处。
 */
function stampMissingMsgIds(ms) {
  if (!Array.isArray(ms)) return 0;
  let n = 0;
  for (const m of ms) {
    if (m && typeof m === 'object' && !hasMsgId(m)) { m._id = newMsgId(); n++; }
  }
  return n;
}

/**
 * 读回补齐：老会话文件里的消息没有 _id，读进内存视图时补发一套（副本 {...m}，
 * 不动调用方手里的 raw 对象——raw 本就是刚 JSON.parse 的本地对象，但保持副本
 * 风格跟 sanitizeLoadedMessages 一致）。已有 _id 原样保留。补的 id 不立即写盘：
 * shapeSession 只产出内存视图，下次 saveSession 整份重写 messages 时随盖章路径
 * （stampMissingMsgIds 见到已有 _id 就跳过）自然落盘。sanitizeLoadedMessages
 * 没有字段白名单（清洗只做 `{...m, content}` 展开），_id 不会被 strip。
 */
function backfillMsgIds(ms) {
  if (!Array.isArray(ms)) return ms;
  return ms.map((m) => (m && typeof m === 'object' && !hasMsgId(m) ? { ...m, _id: newMsgId() } : m));
}

/**
 * 读历史时剔掉「伪装成主人说话的报错」。
 *
 * 【为什么要有】
 * 老版本在连接断掉 / 网关 502 时，会把 `⚠ terminated`、`⚠ LLM HTTP 502: {...}`
 * 当成一条 role:'user' 的消息写进历史。它们看着像主人发的，实际是系统告警。
 *
 * 危害有三个，都不小：
 * 1. 界面上这几个字显示成主人的气泡，主人会以为是自己说的；
 * 2. 每次继续对话都原样发给模型，模型以为主人真的说了这句，白费 token 还带偏判断；
 * 3. 502 重试那段逻辑会被自己造成的假 user 消息污染。
 *
 * 现在的写入路径已经不再这么干了（报错走前端提示条，不进历史），
 * 但磁盘上老会话里的那几条还在 —— 这里读的时候统一滤掉，不动物理文件，想回滚随时能回去。
 */
const ALERT_USER_RE = /^\s*⚠/;

/* 【2026-11-11 perf2 抽·sanitize 判据共用化】
 * 列表轻量投影（listItemAsync）必须和「打开会话」看到的内容一致，
 * 所以「哪些 user 消息会被丢掉」「正文怎么洗」不能抄两份 —— 抄两份迟早改一处漏一处。
 * 这里把 sanitizeLoadedMessages 的两条规则抽成函数，清洗和投影走同一份代码。 */

/**
 * 这条 user 消息会不会被 sanitize 丢掉。
 *
 * 【2026-12-06 主人要求·AI 能看到的系统提示要能落盘】
 *
 * 主人原话：「要求ai能看到的系统提示，系统提醒之类的内容要像上下文一样可以落盘，
 * 但也要像上下文一样可被压缩」。
 *
 * 原来的毛病很具体：`_sysNote` 的消息**写得进会话文件**（saveSession 原样写 messages），
 * 但读回来时这一条判据把它整个扔了 —— 于是「重启了」「程序提示：清单还剩 3 步」
 * 这类提醒只在那一轮存在，下次打开会话就再也看不见。她自己也就"记不起来有这个提示"。
 *
 * 现在把两件事拆开判（MEMORY 第 11 条：守语义不守字面）：
 *   · **要不要给模型看** → `_sysNote` 要留（它就是被设计成"仅 AI 可见"的）
 *   · **要不要当成主人说的话** → 仍然不算（数句数 / 预览 / 空壳判断都另有一套判据）
 *
 * 真正该死的是「冒充主人的东西」：`⚠` 开头的告警、老版本直接以主人口吻写进去的
 * 「〔量线…」「〔压缩…」。这两类照旧丢。
 *
 * 例外：`_sysDropped` 标记的一条都不留 —— 给「这一轮用完就该消失的引子」
 * （开场提示、续跑警告、断流重试指令）留一个显式的退货通道，别让它们沉淀成历史。
 * 见 agent.mjs refreshSystem 里的说明。
 */
function isDroppedUserMessage(m) {
  if (!m || m.role !== 'user') return false;
  // content 可能是字符串，也可能是 [{type:'text',text:...}, ...] 这种多段结构
  let head = '';
  if (typeof m.content === 'string') head = m.content;
  else if (Array.isArray(m.content)) {
    const t = m.content.find((x) => x && typeof x.text === 'string');
    head = t ? t.text : '';
  }
  /* 【2026-12-06】显式退货：这一轮才生成的引子，不许进历史、不许读回来。
   * 判据是标记而不是文案 —— 文案会改，这个标记是生成处自己打的。 */
  if (m._sysDropped === true) return true;
  if (ALERT_USER_RE.test(head)) return true; // 系统告警，不是主人说的话
  // 【2026-10-31 补】老会话里已经写进去的「〔量线／〔压缩」提醒也一并遮掉 —— 那是程序插的，不是主人说的。
  if (/^\s*〔(量线|压缩|程序自动插入)/.test(String(m.content || ''))) return true;
  /* 【2026-12-06】`_sysNote` 不再丢 —— 它要被读回来、继续发给模型。
   * 但注意：下面 pickPreview / count / empty-shell 那几处仍然各自排除 _sysNote，
   * 所以列表预览、句数、空会话判断都还是「主人说的才算」，不会因为这条改动跑偏。 */
  return false;
}

/**
 * 【2026-12-06 加·「主人说的话」和「AI 能看到的提示」是两件事】
 *
 * isDroppedUserMessage 那条判据现在回答的是「要不要读回来给模型看」，
 * 而列表预览 / 句数 / 空会话判断要问的是另一个问题：「这一条算不算主人说过话」。
 *
 * 以前两个问题共用一条判据（_sysNote 一律丢），所以混在一起不显。
 * 现在 _sysNote 要留下来，就必须把第二个问题单独问 —— 否则列表预览会变成
 * 「（程序提示：清单还剩 3 步）」，句数也会把提醒算成主人说的。
 */
function isOwnerSaid(m) {
  if (!m || m.role !== 'user' || m.context || m.summary) return false;
  if (m._sysNote === true) return false;   // 程序插的提示，不是主人打的字
  if (m._sysDropped === true) return false;
  if (ALERT_USER_RE.test(String(typeof m.content === 'string' ? m.content : ''))) return false;
  return true;
}

/** 正文清洗（剥 <thinking> / 角色标签 / 压缩记忆）。只在是字符串时才动，三条规则依序套用 —— 与 sanitize 逐步等价。 */
function cleanContentOf(m) {
  if (!m || typeof m.content !== 'string') return m ? m.content : m;
  let c = m.content;
  if (/<\/?(thinking|think|reasoning)[\s>]/i.test(c)) c = stripThinkTags(c);
  if (/<\/?(assistant|user|system)\s*>/i.test(c)) c = c.replace(/<\/?(?:assistant|user|system)\s*>/gi, '').trim();
  if (c.indexOf('【压缩记忆') >= 0) c = stripCompressMemory(c);
  // 剥掉模型嘴瓢漏出的 XML 伪标签（<paragraph> / </paragraph> / <toolger> 等），读盘即干净
  if (/<\/?(?:toolger|tool_call|paragraph|tool_use|tool_result|function_calls|invoke|answer)\s*>/i.test(c)) {
    c = c.replace(/<\/?(?:toolger|tool_call|paragraph|tool_use|tool_result|function_calls|invoke|answer)\s*>/gi, '').trim();
  }
  return c;
}

function sanitizeLoadedMessages(list) {
  if (!Array.isArray(list) || !list.length) return list || [];
  const out = [];
  const _seenToolIds = new Set();
  /* 【2026-11-05 修·const 被重新赋值，整个会话读不出来】
   *
   * 症状：重启后某个会话从列表里凭空消失（主人报「检查鱼不见了」）。
   *
   * 根因：下面为了剥掉正文里的 <thinking> 标签，写了一句 `m = { ...m, content: ... }`，
   * 可循环变量声明成了 `const m` —— 给常量赋值直接抛 TypeError，
   * 被 loadSession 的 catch 吞掉 → 返回 null → 界面上就少一条。
   * 而且**只有历史里带过 <thinking> 的会话才会中招**，所以是「有时候少一个」。
   *
   * 改成 let。另外那个 catch 也一并改成会打日志，别再让这种事查半天。
   */
  for (let m of list) {
    /**
     * 【2026-12-27 修·同一个 tool_call_id 只留一份】
     *
     * 存量会话里已经有「瘦身指针版在前、原文版在末尾」两份同 id 的工具结果
     * （合流把被瘦身改写正文的磁盘原文当「新消息」接回，见 messageIdentity）。
     * 读盘时按身份去重：留先出现的那一份（位置合法、紧跟它的 assistant tool_calls），
     * 丢掉后补的副本（尾部孤立 tool 消息，上游也会拒）。不动物理文件，落盘时再清。
     */
    if (m && m.role === 'tool' && m.tool_call_id) {
      const _tid = String(m.tool_call_id);
      if (_seenToolIds.has(_tid)) continue;
      _seenToolIds.add(_tid);
    }
    /* 【2026-11-13 修·null content 兜底】历史里已有 content:null 的 assistant 消息
     * （旧版 subagent 落盘留下的），整份重发给 glm-5.3 会报
     * 「missing type field in content item」→ 400 拒收。读盘时统一规整：
     * 只动 assistant 且 content 为 null/undefined 的条目，别的角色和数组形态不碰。 */
    if (m && m.role === 'assistant' && (m.content === null || m.content === undefined)) {
      m = { ...m, content: '' };
    }
    if (isDroppedUserMessage(m)) continue; // 系统告警 / 量线提醒 / 程序插的，不是主人说的话
    // 【2026-11-05】剥掉正文里的思考标签：有的网关把思考塞进 content，
    // 老会话里已经躺了一批这样的脏消息，读的时候一并清掉。
    /* 【2026-11-06 修·孤立结束标签清不掉】入参放宽成「有任一种标签就进」（详见 cleanContentOf / stripThinkTags 注释）。 */
    /* 【2026-11-07】角色标签不是正文；【2026-11-05】压缩记忆也不该出现在正文里 —— 都在 cleanContentOf 里。 */
    if (m && typeof m.content === 'string') {
      const c = cleanContentOf(m);
      if (c !== m.content) m = { ...m, content: c };
    }
    out.push(m);
  }
  return out;
}

/** raw JSON → 会话对象。同步/异步两条读盘路共用，吐出的字段必须完全一致。 */
function shapeSession(id, raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id,
    /* 【2026-11-18 加】格式版本：文件里没写 v = 1（1.0 之前的老会话）。
     * 见 SCHEMA_VERSION 上的说明 —— 读出来给上层判断，不参与渲染。 */
    schemaVersion: readSchemaVersion(raw),
    /* 没这个字段的老会话：当作「主人起的」，自动改名不去碰它 */
    titleBy: (raw.titleBy === 'ai' || raw.titleBy === 'auto') ? raw.titleBy : 'user',
    title: cleanTitle(raw.title) || '新会话',
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
    messages: backfillMsgIds(sanitizeLoadedMessages(Array.isArray(raw.messages) ? raw.messages : [])),
    // 回退点跟着会话一起落盘：只追加、从不改写老消息。
    rewinds: Array.isArray(raw.rewinds) ? raw.rewinds : [],
    // 【2026-11-15 修·撤销修改的栈也跟着落盘】（见 saveSession 里 edits 那段）
    edits: Array.isArray(raw.edits) ? raw.edits : [],
    // 老会话没有这个字段 -> 当人设档处理，不去补写盘
    mode: raw.mode && typeof raw.mode === 'object' && raw.mode.word ? { word: String(raw.mode.word), since: Number(raw.mode.since) || 0 } : null,
    // 这个会话最近一张图（生图/改图接着用）；没记过就是空串
    _lastImage: typeof raw._lastImage === 'string' ? raw._lastImage : '',
  };
}

export function loadSession(id) {
  if (!isSessionId(id)) return null;
  try {
    const raw = JSON.parse(readFileSync(fileFor(id), 'utf8'));
    return shapeSession(id, raw);
  } catch (e) {
    /* 【2026-11-05 加·别把错误吞掉】
     * 原来这里 `catch { return null }` —— 一个会话读不出来，界面上就凭空少一条，
     * 而且一点线索都没有（主人报「重启后某个会话不见了」，我查了半天都没方向）。
     * 现在至少把 id 和原因打到日志里。
     * 【2026-11-13 修·ENOENT 不是故障】文件不存在 = 会话还没建过（QQ 那条道会先探
     * 一眼），是正常态 —— 照原样警告的话，正常流程刷一屏假故障。只对真损坏出声。 */
    if (e && e.code !== 'ENOENT') {
      try { console.warn('[sessions] 读不出来，已跳过：' + id + ' —— ' + String(e && e.message ? e.message : e)); } catch (e2) {}
    }
    return null;
  }
}

/**
 * loadSession 的异步版：只把「读盘」换成 fs/promises，其余 shaping 逻辑
 * （cleanTitle / sanitizeLoadedMessages / mode 归一化）跟同步版**共用同一个 shapeSession**，
 * 保证两条路返回的对象逐字段一致。
 */
export async function loadSessionAsync(id) {
  if (!isSessionId(id)) return null;
  try {
    const raw = JSON.parse(await fsp.readFile(fileFor(id), 'utf8'));
    return shapeSession(id, raw);
  } catch (e) {
    if (e && e.code !== 'ENOENT') {   /* ENOENT=还没建过，正常态（见同步版注释） */
      try { console.warn('[sessions] 读不出来，已跳过：' + id + ' —— ' + String(e && e.message ? e.message : e)); } catch (e2) {}
    }
    return null;
  }
}

/**
 * 【2026-12-27 修·落盘前清掉「同一个 tool_call_id 的第二份工具结果」】
 *
 * 存量会话（smy52p38npo4o）里已有 94 对：前面是瘦身指针版、末尾是被合流
 * 误接回来的原文版。读盘（sanitizeLoadedMessages）已经按身份去重，这里再兜一层
 * 落盘：不管内存怎么绕，同一个 tool_call_id 只留先出现的那一份。
 * 只动 role==='tool'，先出现的保留（位置紧跟 assistant tool_calls）。
 */
function dropDupToolResults(ms) {
  if (!Array.isArray(ms) || ms.length < 2) return 0;
  const seen = new Set();
  const kill = [];
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    if (!m || m.role !== 'tool' || !m.tool_call_id) continue;
    const id = String(m.tool_call_id);
    if (seen.has(id)) { kill.push(i); continue; }
    seen.add(id);
  }
  kill.sort((a, b) => b - a);
  for (let n = 0; n < kill.length; n++) ms.splice(kill[n], 1);
  if (kill.length) {
    try { console.log('[dedupe] 落盘前清掉 ' + kill.length + ' 条重复 tool_call_id 的工具结果'); } catch {}
  }
  return kill.length;
}

/**
 * 【2026-10-29 修 · 存盘前把「同一次生成的同一句话」只留一份】
 *
 * 症状：切会话 / 重启几次之后，会话里同一条长回复躺着 3~5 份，界面上看着像
 * 「一口气说了一大堆活」。
 *
 * 病根：历史数组会被重新拼（wireMessages 换引用、合并、压缩回写），
 * 拼的时候同一条 assistant 可能被接两遍。commitWireBack 那边已经加了一道关，
 * 这里是**最后一道**：不管上面怎么绕，落盘之前过一遍。
 *
 * 判据用 role + _at + 正文 + 工具调用 id：
 *   · _at 是那次生成的时间戳，同一次只有一值 —— 同 _at 同正文 = 重复，删掉后面的；
 *   · 我过一会儿又认真说一遍（不同 _at）→ 不同键，留着。
 * 只动 assistant（带 tool_calls 的也不动），user / tool / 摘要一概不碰。
 */
function dropRepeatedTurns(ms, maxScan = 400) {
  if (!Array.isArray(ms) || ms.length < 2) return 0;
  const start = Math.max(0, ms.length - maxScan);
  const seen = new Set();
  const kill = [];
  // 倒序扫：同一次生成的重复，保留**最后（最新）**那条，删更早的（主人要求「不删最新」）
  for (let i = ms.length - 1; i >= start; i--) {
    const m = ms[i];
    if (!m || m.role !== 'assistant') continue;
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) continue;
    const body = typeof m.content === 'string'
      ? m.content
      : Array.isArray(m.content) ? m.content.map((p) => (p && (p.text || p.type)) || '').join('\n') : '';
    if (!body || body.trim().length < 80) continue;   // 短句（「好」「收到」）可能是真说了两遍
    const k = String(m._at || '') + '|' + body;
    if (seen.has(k)) { kill.push(i); continue; }
    seen.add(k);
  }
  kill.sort((a, b) => b - a);
  for (let n = 0; n < kill.length; n++) ms.splice(kill[n], 1);
  if (kill.length) {
    try { console.log('[dedupe] 落盘前清掉 ' + kill.length + ' 条重复的回复'); } catch {}
  }
  return kill.length;
}

/**
 * 【2026-11-15 修·同一个文件重复发，旧卡片自动撤掉】
 *  主人看到同一个文件挂了两张卡，要求「同一个文件只留最新那张」。
 *  _out（文件卡）挂在**发它的那条消息**上，跨轮重复发送时，旧那条消息里的
 *  _out 条目没人清，界面就一直挂着两张。
 *  落盘前按 key（文件指纹）全量兜底：同一个 key 只留**最后出现**的那一条，
 *  更早的全摘掉。只动 _out，别的一概不碰。
 */
function dropStaleFileCards(messages) {
  if (!Array.isArray(messages) || !messages.length) return;
  const lastAt = new Map(); // key -> 最后一次出现的消息下标
  for (let i = 0; i < messages.length; i++) {
    const out = messages[i] && messages[i]._out;
    if (!Array.isArray(out)) continue;
    for (const it of out) {
      const k = it && (it.key || it.fkey);
      if (typeof k === 'string' && k) lastAt.set(k, i);
    }
  }
  if (!lastAt.size) return;
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || !Array.isArray(msg._out)) continue;
    const kept = msg._out.filter((it) => {
      const k = it && (it.key || it.fkey);
      if (typeof k !== 'string' || !k) return true; // 没指纹的不动
      return lastAt.get(k) === i;
    });
    if (kept.length === 0) delete msg._out;
    else if (kept.length !== msg._out.length) msg._out = kept;
  }
}

/**
 * 一条消息的指纹：role + tool_call_id + tool_calls 的 id + 正文。
 *
 * 合流去重、以及「删掉的别再接回来」都靠它认人。原来是 saveSession 里的局部函数，
 * 2026-10-29 提到模块级：删消息的那一端（server.mjs 的 /api/reset）也得用它算指纹，
 * 两边各算一套迟早算出不一样的。
 */
export function messageKey(m) {
  if (!m || typeof m !== 'object') return null;
  const role = String(m.role || '');
  if (!role) return null;
  const txt = typeof m.content === 'string' ? m.content
    : (m.content == null ? '' : JSON.stringify(m.content));
  let tcId = '';
  if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
    tcId = m.tool_calls.map((x) => String(x && x.id ? x.id : '')).join(',');
  }
  const callId = m.tool_call_id ? String(m.tool_call_id) : '';
  return role + '|' + callId + '|' + tcId + '|' + txt;
}

/**
 * 消息的「身份」（不看正文）：role + 工具调用 id。
 *
 * 【2026-12-27 修·同一 tool_call_id 在会话里重复两遍】
 *
 * 现场（smy52p38npo4o，170 个 tool_call_id 里 94 个出现两次，早的 74 字是
 * `[已瘦身·仅留指针 …]`，末尾迟到的 2815 字是原文）：slimHistory 会把内存里
 * 旧工具结果的正文原地换成 `[已瘦身…]` 占位，而磁盘上那一份还是原文。
 * 合流按 messageKey（含正文）去重时，「瘦身版」和「原文版」指纹不同 →
 * 磁盘原文被当成「磁盘独有的新消息」接回末尾，同一个 tool_call_id 成了两份，
 * 上游按 OpenAI 协议判非法。tool_call_id 全局唯一，同一个 id 只能是同一条消息
 * 被改写过正文 —— 所以合流时要用不看正文的身份再判一次。
 */
export function messageIdentity(m) {
  if (!m || typeof m !== 'object') return null;
  const role = String(m.role || '');
  if (!role) return null;
  const callId = m.tool_call_id ? String(m.tool_call_id) : '';
  if (role === 'tool') return callId ? 'tool|' + callId : null;
  if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
    const tcId = m.tool_calls.map((x) => String(x && x.id ? x.id : '')).join(',');
    return tcId ? 'assistant|' + tcId : null;
  }
  return null;
}

/**
 * 【写完前先验内存还在不在】
 *
 * saveSession 会拿磁盘那份来合流（见下面「合流」那段）：磁盘上有、内存里没有的
 * 消息会被当成「插话刚 push 进来、还没落盘的那一句」接回末尾。
 *
 * 这条规矩本身是给插话用的，可它跟「删消息」撞在一起就翻车 ——
 * 删掉的消息在磁盘旧文件里还在，于是每一轮存盘都把它接回来一次，
 * 主人删了三次、它回来三次。2026-10-29 实测：/api/interject 插的那条测试消息，
 * 手工从磁盘删掉后，下一轮 saveSession 又写回来了（sandbox/_repro_wipe2.mjs）。
 *
 * 真正的病根是「凭记忆判断磁盘新不新」：这份 session 可能是这一轮开头就抓下来的
 * 旧副本，中途别人（插话、重置、压缩、另一轮）已经改过内存里那份真的了。
 * 拿旧副本去索引磁盘，必然把它判成「磁盘上多出来的新消息」。
 *
 * 所以在**读磁盘之前**记下内存那份的版本号，合流之后再验一次：
 * 变了 = 说明这次合流的前提已经作废，直接放弃、重来一次。
 */
function memStamp(session) {
  if (!session || typeof session !== 'object') return null;
  const m = session.messages;
  return (Array.isArray(m) ? m.length : -1) + '|' + String(session.updatedAt || 0);
}

/**
 * 【2026-11-18 加·会话文件格式版本】
 *
 * 为什么要加：1.0 之前，会话 json 里的 `messages` 是一堆**没有版本标识**的裸对象。
 * 结构靠代码里的约定维持（缺字段就在 shapeSession 里补默认值）。
 * 这在"只加字段"的年代够用，但 1.0 是「承诺数据格式不再随意变动」的版本 ——
 * 从这版起，一旦要改 message 的形状，**必须先有办法认出老数据**。
 *
 * 版本怎么读：
 *   · 文件里没有 `v` → 当作 **1**（1.0 之前所有会话都是这个形状）
 *   · `v === SCHEMA_VERSION` → 当前形状
 *   · `v > SCHEMA_VERSION` → 这是**更新版本的程序**写的（用户降级了）。
 *     不崩、不猜、按当前能认的字段读，同时打一行日志 —— 让降级这件事留下痕迹。
 *
 * 1 → 2 改了什么（只说形状）：
 *   · message 上多了 `_turn`（轮次 id，前端用来对齐直播和历史，见 newTurnId）
 *   · 这是**纯新增字段**，老程序读到会忽略它，所以 1 和 2 互相能读。
 *     之所以还是把版本号提上去：从 2 起，`_turn` 是**可依赖的** ——
 *     以后写迁移代码时可以按版本判断，不用再靠"有没有这个字段"猜。
 */
export const SCHEMA_VERSION = 2;

/** 读盘时把 `v` 归一成一个整数，认不出来的一律当 1（老数据） */
function readSchemaVersion(raw) {
  const v = Number(raw && raw.v);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 1;
}

export function saveSession(session, _attempt = 0) {
  // 落盘前最后一道：清掉同一次生成被接入多份的重复回复（见 dropRepeatedTurns 上的说明）
  try { if (session && Array.isArray(session.messages)) dropRepeatedTurns(session.messages); } catch {}
  // 【2026-12-27 修·同一 tool_call_id 的工具结果只留一份】见 dropDupToolResults 上的说明
  try { if (session && Array.isArray(session.messages)) dropDupToolResults(session.messages); } catch {}
  // 【2026-12-27 #478-丁1·逐条稳定 id 盖章】落盘前给缺 _id 的消息就地补 id，已有绝不重盖
  // （稳定是续接对齐的命门，见 newMsgId）。盖在去重之后：被删的副本不浪费 id。
  try { if (session && Array.isArray(session.messages)) stampMissingMsgIds(session.messages); } catch {}
  // 【2026-11-15】同一个文件重复发，更早的卡片全部摘掉，只留最新那张
  try { if (session && Array.isArray(session.messages)) dropStaleFileCards(session.messages); } catch {}
  /**
   * 【2026-11-02 历史迁移】旧版本投的「重启了」没带 _sysNote 标记，会在界面上冒充主人说话。
   *  主人要求这条只给我自己看（跟压缩提示同一个待遇）。
   *  判据：内容正好是「重启了」+ 前面紧跟一条 tool 结果 —— 系统投的那条永远接在
   *  「重启前最后一步工具」后面；主人自己手打的那两次，前面都是我的 assistant 回复，误伤不到。
   *  放在落盘前做，写下去的这份就是干净的，不用等重启。
   */
  try {
    const _ms = session && Array.isArray(session.messages) ? session.messages : [];
    for (let _i = 1; _i < _ms.length; _i++) {
      const _m = _ms[_i];
      if (!_m || _m.role !== 'user' || String(_m.content || '') !== '重启了') continue;
      if (_m._sysNote === true) continue;
      const _prev = _ms[_i - 1];
      if (_prev && _prev.role === 'tool') _m._sysNote = true;
    }
  } catch {}
  if (!session || !isSessionId(session.id)) return null;
  ensureDir();
  // 【合流之前先记下内存这份的样子】见 memStamp 上的说明（2026-10-29）
  // 注意这里先拍一拍「updatedAt 之前」的样子：updatedAt 每次存盘都要刷新，
  // 拿刷新后的值去比，等于永远相等，验了个寂寞。
  const stampBefore = memStamp(session);
  session.updatedAt = Date.now();
  if (!session.createdAt) session.createdAt = session.updatedAt;
  const payload = {
    /* 格式版本放最前面 —— 人和脚本打开文件第一眼就能看到这是哪一版。
     * 老程序读到这个字段会忽略，所以加了它也不破坏向后兼容。 */
    v: SCHEMA_VERSION,
    /* 【2026-12-27 #478-丁1·逐条 _id 的版本标记】独立字段 _idv，不动 SCHEMA_VERSION：
     * SCHEMA_VERSION(=2) 在 readSchemaVersion 里被判读（v>2 视为更新版本程序写的，
     * shapeSession 只取 schemaVersion 给上层判断）。若把常量升到 3，老程序/老判读会把
     * 现有 v=2 文件误判成「旧格式」，平滑升级口就断了。_idv 只做「这份文件起盖了逐条 id」
     * 的标记，老 loader 忽略未知字段照常读（shapeSession 按字段名取数、不做白名单校验）。 */
    _idv: 1,
    id: session.id,
    title: cleanTitle(session.title) || '新会话',
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messages: session.messages ?? [],
    rewinds: Array.isArray(session.rewinds) ? session.rewinds : [],
    /* 【2026-11-15 修·「撤销修改」重启后失灵】
     *  改一句的撤销栈（session.edits）原来只活在内存里 —— saveSession 的
     *  payload 根本不带它，shapeSession 读回来也没有。重启之后点「撤销修改」，
     *  edit.mjs 的 undoEdit 拿到空栈，永远回「没有可撤销的修改」。
     *  跟 rewinds 一样跟着会话落盘。 */
    edits: Array.isArray(session.edits) ? session.edits.slice(-200) : [],
    /* 【2026-11-18】名字是谁起的 —— 见 renameSession 的注释。
     * 只在有值时写，别给老会话平白多一个字段。 */
    ...(session.titleBy ? { titleBy: String(session.titleBy) } : {}),
    // 这个会话最近一张图（生图/改图接着用）。没记过就不写，老会话不多余字段。
    ...(session._lastImage ? { _lastImage: String(session._lastImage) } : {}),
  };
  /**
   * 【删过的指纹跟着落盘】2026-10-29
   *
   * 只留在内存里不够：会话刷新 / 重启之后 getSession 从磁盘读回来，_deletedKeys 就没了，
   * 这时候再来一份老副本合流，被删的照样会被接回。所以写进文件。
   * 没有就整个字段不写 —— 别给正常会话平白多一个空数组。
   */
  { const deletedKeys = Array.isArray(session._deletedKeys)
      ? session._deletedKeys.filter((k) => typeof k === 'string' && k)
      : [];
    if (deletedKeys.length) payload._deletedKeys = deletedKeys; }
  // 会话当前处在哪个安全词档位。没这个字段的老会话 = 人设档（见 mode.mjs），
  // 所以只在真的记过档位时才写，免得给所有会话塞一堆冗余字段。
  if (session.mode?.word) payload.mode = { word: session.mode.word, since: session.mode.since ?? Date.now() };
  // 【合流】写盘前先看一眼磁盘上那份：中途可能有别人（主人插话 / 另一轮）
  // 往里写了话，那这份内存里的 session 就是旧的。整份覆盖会把人家的话抹掉。
  // 做法：磁盘那份打底，把内存这份有、磁盘没有的接在后面，再去重写回。
  try {
    const raw = JSON.parse(readFileSync(fileFor(session.id), 'utf8'));
    const diskMsgs = Array.isArray(raw?.messages) ? raw.messages : [];
    const memMsgs = Array.isArray(payload.messages) ? payload.messages : [];
    if (diskMsgs.length) {
      /**
       * 【内存里的空摘要不许把磁盘上好的那份盖掉】—— 2026-11-16 修
       *
       * 现场：压缩折叠之后摘要正文是空的（表头 + 标签，一个字正文没有），
       * 界面不画 summary 那条，于是屏幕上像「消息全没了」。
       * check-summary-not-empty --fix 能从 folded 里把正文重建回来 —— 可那边刚修好，
       * 这边会话还在内存里跑，每次落盘都拿内存那条空摘要原样覆盖回去：
       * 修一次、空一次，冒烟怎么跑都红。
       *
       * 判据：都带 summary:true 的同一条摘要，内存那份正文几乎为空、磁盘那份有像样的正文
       * → 拿磁盘的正文补上（只补正文，别的字段不动）。
       */
      try {
        const bodyLen = (c) => {
          const t = String(c || '');
          const i = t.indexOf('【早期对话摘要');
          return (i >= 0 ? t.slice(i) : t).trim().length;
        };
        for (let _i = 0; _i < Math.min(memMsgs.length, 4); _i++) {
          const _m = memMsgs[_i];
          if (!_m || _m.summary !== true) continue;
          if (bodyLen(_m.content) > 80) continue; // 内存这份有正文，别动
          const _d = diskMsgs.find((x) => x && x.summary === true);
          if (!_d || bodyLen(_d.content) <= bodyLen(_m.content)) continue;
          _m.content = _d.content;
        }
      } catch {}
      /**
       * 【合流用指纹】—— 2026-10-26 重写
       *
       * 旧版只按「角色 + content 字符串」算，content 不是字符串就返回 null，
       * 然后被当成「磁盘/内存各自独有」—— 于是每存一次盘，content 为 null 的
       * assistant(tool_calls) 就被再追加一遍：一次插话能让同一个 tool_call id
       * 从 1 条变 3 条，上游按 OpenAI 协议判非法直接 502，
       * 主人看到的就是「插了话她不理我」。
       *
       * 新版指纹带上 tool_calls 的 id 和 tool_call_id，内容空也有身份；
       * 算不出指纹（不是对象 / 没角色）的才返回 null，那种一律不参与合并。
       */
      const key = (m) => messageKey(m);
      const memKeys = new Set(memMsgs.map(key).filter(Boolean));
      // 算不出指纹的不参与合并（见上）
      /**
       * 【system / context 不参与合流】—— 2026-10-26 修
       *
       * runAgent 每轮开头会把历史里 system 的 content 就地刷成最新的人设。
       * 于是磁盘上那份还是**旧人设**、内存这份已经变成新人设 —— 指纹不同，
       * 下面就会把旧 system 当成「磁盘独有的新消息」补到历史末尾。
       * 实测结果：每轮多一条一模一样的 system，越跑越多，几百条历史全被它
       * 逼着重发一遍，还挤掉了真正该带上去的对话。
       *
       * system 和 context 是每轮重算的框架，不属于对话内容，一律不补。
       */
      const isFraming = (m) => m && (m.role === 'system' || m.context);
      /**
       * 【2026-12-27 修·同一个 tool_call_id 不许接回第二份】
       *
       * slimHistory 把内存里旧工具结果的正文换成「[已瘦身…]」占位后，磁盘那份还是原文，
       * messageKey（含正文）两边不同 → diskOnly 把原文当「磁盘独有新消息」接回来，
       * 同一个 tool_call_id 出现两次（smy52p38npo4o 实测 94 对）。
       * tool_call_id 全局唯一：内存里已有同身份的，磁盘那份只是被改写过正文的同一件事，不接。
       */
      const memIdent = new Set();
      for (const m of memMsgs) {
        const idn = messageIdentity(m);
        if (idn) memIdent.add(idn);
      }
      const diskOnly = diskMsgs.filter((m) => {
        if (isFraming(m)) return false;
        const idn = messageIdentity(m);
        if (idn && memIdent.has(idn)) return false;
        const k = key(m);
        return k && !memKeys.has(k);
      });
      /**
       * 【两边都接：内存的打底，磁盘独有的补在后面】
       *
       * 内存这份是这一轮真正跑过的历史（已压缩、已回退、已去重），是主线；
       * 磁盘那份可能有内存里还没有的（插话刚 push 的那句、另一个进程写的），
       * 所以按指纹把磁盘独有的接在末尾，一条不丢。
       *
       * 关键在于指纹稳定：同一批 assistant(tool_calls) 在两边算出的 key 一样，
       * 就只会留一份 —— 这才是旧版真正缺的东西（旧版对 content=null 的消息
       * 算不出 key，于是两边都「独有」，每存一次盘就多几条）。
       */
      const merged = memMsgs.slice();
      const seenKey = new Set(merged.map(key).filter(Boolean));
      /**
       * 【压缩过的那份，磁盘上的老消息一条都不许接回来】—— 2026-10-31 修
       *
       * 上面那套「磁盘独有的接在末尾」是给插话用的：磁盘上可能有内存里还没有的
       * 那一句。可它跟压缩撞在一起就出大问题 ——
       *
       *   压缩把老消息折进摘要、从数组里移走了，磁盘上那份还是压缩前的。
       *   于是**每一条被压掉的老消息都算「磁盘独有」**，一条条接回末尾，
       *   内存里刚压好的 838 条，落盘又成了 2058 条。
       *
       * 这是压缩白做的第三处（前两处在 server.mjs：收尾合并、commitCompression
       * 之前的 history 副本）。实测：compressHistory 报 2057→838、commitCompression
       * 日志也写着「已同步进会话：2058 → 838」，可磁盘上还是 2059 条 ——
       * 就是这里接回去的。
       *
       * 判据跟 server.mjs 收尾合并那边保持一致：只要有一边带摘要（= 动过压缩），
       * 就只接「内存这份里、磁盘那份完全没有的」那几条真正的新话。
       * 压缩挪走的那些老消息（磁盘有、内存没有）一律视为「已经进摘要了」，不接。
       */
      /**
       * 【清空闸】—— 2026-10-31 加
       *
       * 「清空当前」要把这个会话的聊天记录原地擦干净、只留开场白。
       * 上面那套「磁盘独有的接在末尾」本来是给插话用的，可它跟清空撞在一起就完蛋：
       * 清空后内存里只剩 system + 开场白，磁盘上那份还满是旧对话，
       * 每一条旧对话都算「磁盘独有」，被一条条接回来 ——
       *
       * 实测：接口返回 kept=2 messages=3，磁盘上读回来还是 5 条，假消息全回来了。
       *
       * 判据：调用方把 session._wipe 置成 true，表示这次是整份替换，磁盘那份一个字都不接。
       */
      if (session && session._wipe === true) diskOnly.length = 0;

      /**
       * 【删掉的，不许再接回来】—— 2026-10-29 修
       *
       * 上面这套「磁盘独有的接在末尾」是给插话用的，但它分不清两种「磁盘有、内存没有」：
       *   ① 插话刚 push、还没落盘的那一句  → 该接
       *   ② 主人刚从历史里删掉的那一句      → 绝对不该接
       *
       * 实测（sandbox/_repro_wipe2.mjs）：插话写下的一条测试消息，从内存里删掉之后
       * 下一次 saveSession 就把它原样接回末尾 —— 删了三次回来三次。
       *
       * 判据：删消息的那一方在 session._deletedKeys 里登记指纹（字符串数组），
       * 合流时命中这些指纹的磁盘消息一律不接。用指纹而不是下标，因为删一条之后
       * 后面的下标全变了，按位置对必然对错。
       */
      const deletedKeys = Array.isArray(session && session._deletedKeys) ? session._deletedKeys : null;
      if (deletedKeys && deletedKeys.length) {
        const deadSet = new Set(deletedKeys);
        for (let i = diskOnly.length - 1; i >= 0; i--) {
          if (deadSet.has(key(diskOnly[i]))) diskOnly.splice(i, 1);
        }
      }

      const countSummary = (arr) => arr.reduce((n, m) => n + (m && m.summary && m.context ? 1 : 0), 0);
      const compressedAnywhere = countSummary(memMsgs) > 0 || countSummary(diskMsgs) > 0;
      if (compressedAnywhere) {
        /**
         * 【2026-11-15 修·「重启后这段时间的消息全消失」（主人报·修理鱼）】
         *
         * 现场：会话 smwg61ggmhd4a，20:13 和 21:43 两条之间整整一个半小时的
         * 对话在界面上没了。数据实锤：那段消息确实从 messages 里消失了，
         * 而盘上那份（折叠后）其实还有。
         *
         * 病根就是这个分支原来**一条 diskOnly 都不接**：
         *   「压缩过 → 磁盘独有的都是被折进摘要的老消息，跳过」。
         * 这个假设只在「内存这份比磁盘新」时成立。可一旦某个进程手里攥着
         * **压缩之前的旧副本**（重启过渡期、续跑轮、看门狗接回……），
         * 它保存时：磁盘那份已被压缩成 [system, 摘要, 尾巴]，
         * 内存那份还是压缩前的一大坨 —— 两边都有摘要（compressedAnywhere 为真），
         * 于是磁盘上**压缩之后新产生的那些消息**被当成「老消息」整段丢掉，
         * 写回去的还是那一大坨旧的。表现就是「重启一次，中间一段全没了」。
         *
         * 判据换成一个不会错的方向：**被折进摘要的只可能是「旧」消息**。
         *   磁盘上有、内存里没有、而且比内存最后一条还**新** → 那绝不可能是
         *   「已经折进摘要」的，只能是别人（另一轮 / 另一个进程）刚写的 —— 必须接。
         *   比内存最后一条还旧的，才按老规矩当「已折进摘要」跳过。
         *
         * 内存里没有可比的时间戳（全是 tool 之类）时，退回老行为（不接），
         * 宁可少接也不重复 —— 重复会直接把会话撑爆。
         */
        const lastMemAt = memMsgs.reduce((mx, m) => {
          const t = Number(m && (m.at ?? m._at) || 0);
          return t > mx ? t : mx;
        }, 0);
        if (lastMemAt > 0) {
          for (const m of diskOnly) {
            const t = Number(m && (m.at ?? m._at) || 0);
            /* tool 结果本身没有 at，靠它父级 assistant 的时间——那种一律按旧的处理 */
            if (!(t > lastMemAt)) continue;
            const k = key(m);
            if (!k || seenKey.has(k)) continue;
            seenKey.add(k);
            merged.push(m);
          }
        }
      } else {
        for (const m of diskOnly) {
          const k = key(m);
          if (!k || seenKey.has(k)) continue;
          seenKey.add(k);
          merged.push(m);
        }
      }
      payload.messages = merged;
    }
  } catch {}
  // 【合流之后回头验一遍：内存那份还是刚才那份吗】见 memStamp 上的说明（2026-10-29）
  // 变了 = 有人（插话 / 重置 / 压缩 / 另一轮）在我们读磁盘这几毫秒里改过真的那份，
  // 这次合流的前提已经作废 —— 写下去就会把人家刚删的接回来、或者把刚加的漏掉。
  // 放弃这次、重来（最多 3 次；之后照写，宁可慢一拍也不死循环）。
  if (stampBefore !== null && memStamp(session) !== stampBefore && _attempt < 3) {
    return saveSession(session, _attempt + 1);
  }
  writeFileAtomic(fileFor(session.id), JSON.stringify(payload));
  acknowledgeSavedTools(session.id, payload.messages);
  if (session._wipe) delete session._wipe;
  return session;
}

/**
 * 【2026-11-16 主人钦点·会话名不许重名】
 *
 * 原话：「【会话】页不能有同样的会话名，如果有同样的会话名，就自动在那个名字后面加一个数字」。
 *
 * 两个会话都叫「搭建鱼」，在会话页上根本分不清谁是谁 —— 而且他发现
 * 每个会话里的 AI 都不知道自己叫什么（那条另修）。这里先把「重名」堵在写入侧：
 * 改名、新建都经过它，撞上了就往后加数字（「搭建鱼 2」「搭建鱼 3」…）。
 *
 * 【为什么「新会话」不去重】那个名字是「还没起名」的占位，也是 AI 自动起名的
 * 触发条件（title === '新会话'）。给它加数字会变成「新会话 2」，
 * 于是判断失效、AI 再也不给自己起名 —— 反而更糟。
 */
export function uniqueSessionTitle(id, wantTitle) {
  const base = cleanTitle(wantTitle);
  if (!base) return '';
  if (base === '新会话') return base;
  let taken = null;
  try {
    taken = new Set(
      listSessions()
        .filter((x) => x && String(x.id) !== String(id))
        .map((x) => cleanTitle(x.title))
        .filter(Boolean),
    );
  } catch { taken = null; }
  if (!taken || !taken.has(base)) return base;
  /* 已经是「X 2」这种，先把尾巴数字剥掉再往上加，别变成「X 2 2」 */
  const m = /^(.*?)\s+(\d{1,3})$/.exec(base);
  const stem = String((m && m[1]) || base).slice(0, Math.max(1, MAX_TITLE - 5));
  for (let n = 2; n <= 999; n += 1) {
    const cand = stem + ' ' + n;
    if (!taken.has(cand)) return cand;
  }
  return (stem + ' ' + Date.now().toString(36).slice(-3)).slice(0, MAX_TITLE);
}

export function renameSession(id, title, by = 'user') {
  const s = loadSession(id);
  if (!s) return null;
  const next = uniqueSessionTitle(id, title);
  if (!next) return null;
  s.title = next;
  /**
   * 【2026-11-18 加·记下「这个名字是谁起的」】
   *
   * 主人要求：「用户累计发出十句消息后，如果用户没有手动改过会话名，
   * 就调当前会话 API 根据上下文给会话改名」。
   *
   * 要判断「有没有手动改过」，就得知道每次改名是谁发起的：
   *   · 'user' —— 主人在界面上改名（**最高优先级，永不被自动改名覆盖**）
   *   · 'ai'   —— 她自己用 rename_session 起的（第一轮常见，只凭一句话，往往不准）
   *   · 'auto' —— 十句之后按上下文自动起的
   * 老会话没这个字段 → 当作 'user'（宁可不改，也不要覆盖人家起好的名字）。
   */
  s.titleBy = (by === 'ai' || by === 'auto') ? by : 'user';
  /**
   * 【2026-11-17 主人要求·改完名要清掉之前弹过的起名提示】
   *
   * 原话：「改会话名的系统提示是只在当前会话名是【新会话】时才有的吗？
   *        且当会话名不是【新会话】后就不再弹出这个提示，
   *        且之前弹出过的提示也在上下文以及摘要等地方删除。」
   *
   * 起名提示本身是每轮现拼的（context 消息，不进历史），所以「不再弹」天然成立。
   * 但**压缩摘要会把它当主人原话抄进去**，那段摘要永久留在历史里 ——
   * 实测画图鱼的摘要第二条就钉着「当前会话名：「新会话」」，
   * 她每轮读到都以为还没起名，于是反复改名（12 次）。
   *
   * 所以这里改名成功后立刻扫一遍历史：凡是含「当前会话名：「新会话」」的行整行删掉。
   * 只动这一行，别的内容一个字不碰。
   */
  try {
    const msgs = Array.isArray(s.messages) ? s.messages : [];
    let cleaned = 0;
    for (const m of msgs) {
      if (!m || typeof m.content !== 'string') continue;
      if (!m.content.includes('新会话')) continue;
      const before = m.content;
      const after = before
        .split('\n')
        .filter((line) => !/当前会话名：「?新会话」?/.test(line)
          && !/还没有名字|先给自己起一个/.test(line))
        .join('\n');
      if (after !== before) { m.content = after; cleaned += 1; }
    }
    if (cleaned) {
      try { console.log('[rename] 清掉 ' + cleaned + ' 条消息里的「还没有名字」残留'); } catch {}
      saveSession(s);
    }
  } catch { /* 清扫失败不影响改名本身 */ }
  saveSession(s);
  return s;
}

/** 已 sanitize 的消息 → 预览（清洗路径）。 */
function previewOf(messages) {
  return pickPreview(messages, false);
}

/* 【2026-11-11 perf2 抽·raw 路径的预览】
 * 列表投影拿到的是**没过 sanitize** 的原始 messages。预览必须和打开会话后看到的一致：
 * ① sanitize 丢掉的那些 user 消息（告警/量线提醒）在列表里也必须看不见；
 * ② sanitize 洗过的正文（剥 <thinking> 等）在这里要现洗一遍 —— 走同一个 cleanContentOf。
 * 两个圈整体照抄 previewOf，只在 user 圈多一道丢弃判据、正文多一次现洗。
 * fromRaw=false 时行为与旧 previewOf 完全一致（内容已洗过，不再重复洗）。 */
function previewOfRaw(messages) {
  return pickPreview(messages, true);
}

function pickPreview(messages, fromRaw) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.role !== 'user' || m.context) continue;
    /* 【2026-12-06 改】以前这里问的是「sanitize 会不会丢掉它」，
     * 现在该问「算不算主人说的话」（见 isOwnerSaid 的说明）——
     * _sysNote 会保留下来了，但它不是主人打的字，照样不进预览。 */
    if (fromRaw && !isOwnerSaid(m)) continue;
    const raw = fromRaw ? cleanContentOf(m) : m.content;
    const body = Array.isArray(raw) ? raw.filter((p) => p && p.type === 'text').map((p) => p.text).join(' ') : raw;
    let text = String(body ?? '').replace(/\s+/g, ' ').trim();
    // 只有图没文字：拿附件名顶一下
    if (!text && Array.isArray(m._images) && m._images.length) text = '[图片] ' + m._images.map((p) => String(p).split(/[\\/]/).pop()).join(' ');
    /* 【2026-11-07 修·压缩过的会话预览是空的】
     * 程序自动插的提醒不是主人说的话，这里要跳过，继续往前找，
     * 不然整条会话的预览会变成「〔量线 30%〕…」这种废话。 */
    if (!text || /^〔|^【该你自己压了】|^（下面是程序自动生成/.test(text)) continue;
    return text.slice(0, 60);
  }
  /**
   * 【2026-11-07 加·兜底：主人原话被压缩折走之后】
   *
   * 上下文压过一次之后，messages 里原来的 user 消息被折叠成一条摘要，
   * 剩下的 user 全是程序插的量线提醒 —— 上面那圈一个都挑不出来。
   * 于是 preview 空、count 也是 0，**界面就把它当成「新建的空会话」画成灰的**，
   * 主人看到的是「我这个会话怎么废了」。
   *
   * 兜底：挑最后一条有文字的助手消息（或者那条压缩摘要）当前 60 字。
   * 会话里明明有一大堆内容，列表上就不该显示成空的。
   * （sanitize 从不丢非 user 消息，所以这一圈 raw 路径不用过滤，只差正文现洗。）
   */
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || (m.role !== 'assistant' && m.role !== 'system')) continue;
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) continue;
    const raw = fromRaw ? cleanContentOf(m) : m.content;
    const body = Array.isArray(raw) ? raw.filter((p) => p && p.type === 'text').map((p) => p.text).join(' ') : raw;
    const text = String(body ?? '').replace(/\s+/g, ' ').trim();
    /* 程序自己注入的那几条（身份锚等）不能当预览 —— 列表面上一行小字，
     * 写「【本轮身份锚】你就是下一条消息里写的那个人…」主人完全看不懂。 */
    if (!text || /^【本轮身份锚】|^【压缩记忆|^（下面是程序自动生成/.test(text)) continue;
    return text.slice(0, 60);
  }
  return '';
}

/** 会话文件 → 列表投影（同步/异步两条路共用同一份投影，字段一个都不能少） */
function listItemOf(s) {
  return {
    id: s.id,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    count: s.messages.filter((m) => m && m.role === 'user' && !m.context).length,
    preview: previewOf(s.messages),
    /* 【2026-11-07 加】判「空会话」不能只看 count / preview：
     * 压缩过的会话，主人原话全被折成一条摘要，count 变 0、preview 也得靠兜底 ——
     * 界面那边要是只认这两个字段，就会把一堆内容的会话画成灰色的「新会话」。 */
    hasContent: Array.isArray(s.messages) && s.messages.length > 0,
    // 会话列表里带一句当前档位，界面想显示「这会话被叫停过」就有数据可用
    mode: s.mode?.word || null,
  };
}

/** 列表要的会话文件名（跳过 _last / 点开头的临时件 / 非法 id） */
function listableNames() {
  let names = [];
  try {
    names = readdirSync(DIR);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const id = name.slice(0, -5);
    if (!isSessionId(id)) continue;
    out.push(id);
  }
  return out;
}

/** Newest first, for the 会话 picker. */
export function listSessions() {
  ensureDir();
  const out = [];
  for (const id of listableNames()) {
    const s = loadSession(id);
    if (!s) continue;
    out.push(listItemOf(s));
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

/**
 * 异步版 listSessions —— **返回值与 listSessions 逐字段相同**，只是不阻塞事件循环。
 *
 * 【为什么必须有一个异步版】2026-11-11 实测：
 * `/api/sessions` 走「重算」那条路时整台服务僵住 **1.6~2.4 秒**
 * （同期 /api/health 从 2ms 被拖到 2336ms，两个不相干端点一起死 = 事件循环停了）。
 * 病根就是下面这个同步循环：35 个会话、9.1MB，`readFileSync` + `JSON.parse`
 * 全在主线程上排队。而这个接口偏偏会在**对话流式过程中**被前端调用
 * （done 之后的 refreshSessions），一卡就是把正在吐的 SSE 一起卡住 ——
 * 主人看到的就是「字长到一半停住一两秒」。
 *
 * 改成 fs/promises 并发读之后，即使总耗时还是 130ms，**也是在 await 里让出去的**，
 * SSE 照常出字。这才是结构性修法（不是把调用挪晚那种掩盖）。
 *
 * 【并发度必须限】一次 Promise.all(35) 会同时开 35 个 fd；主人若哪天有 200 个会话就是灾难。
 * 这里按 8 个一批跑。
 *
 * 【坏一个不许整锅端】同步版里单个文件坏掉由 loadSession 内部 catch 掉返回 null；
 * 异步版走 listItemAsync，同样单条 catch，坏的跳过、其余照常返回。
 */

/* 【2026-11-11 perf2·列表轻量投影 + 按文件缓存】
 *
 * 前人量过：35 个会话 10093 条消息，全量 sanitizeLoadedMessages（每条 4 个正则）
 * ≈ 77ms，而列表只需要 count / preview / hasContent / mode 这几个字段。
 *
 * 但**不能简单跳过 sanitize**：前人试过「轻量投影跳过清理」→ count 差 2
 * （sanitize 会滤掉系统告警/量线提醒）、preview 差（脏内容要清理）。
 * 列表的数字必须和打开会话后看到的一致，这是硬约束。
 *
 * 所以 listItemAsync 是「只遍历但不改写」的投影：
 *  · count / hasContent 按同一套过滤规则**只计数不构造对象**（isDroppedUserMessage，
 *    与 sanitizeLoadedMessages 共用同一份代码）；
 *  · preview 从后往前扫、命中即停（previewOfRaw），只有被选中的那一条才现洗正文
 *    （cleanContentOf，与 sanitize 同源）；
 *  · title / createdAt / updatedAt / mode 直接取 raw JSON，规则与 shapeSession 逐字段对齐。
 *
 * 再加**按文件缓存**：key = mtimeMs + size（和 sessionsFingerprint 同款判据）。
 * 前端「发完一条消息刷列表」时通常只有当前会话的文件变了 —— 其余 34 个直接吃缓存，
 * 一次 readFile + JSON.parse 都不用跑。会话文件的任何写入都走 writeFileAtomic
 * （临时文件 + rename），mtime 必变，不存在「改了内容缓存还新鲜」的路径。
 * 竞态方向也想过了：若读盘时文件刚被改，key 用的是 stat 到的旧 mtime，下轮必 miss
 * 重算一次 —— 只浪费不致错。
 */
let __listProjCache = new Map(); // id -> { key: 'mtimeMs:size', item }

async function listItemAsync(id) {
  let raw = null;
  try {
    raw = JSON.parse(await fsp.readFile(fileFor(id), 'utf8'));
  } catch (e) {
    if (e && e.code !== 'ENOENT') {   /* ENOENT=还没建过，正常态 */
      try { console.warn('[sessions] 读不出来，已跳过：' + id + ' —— ' + String(e && e.message ? e.message : e)); } catch (e2) {}
    }
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  let count = 0;
  let dropped = 0;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== 'user' || m.context) continue;
    /* 【2026-12-06】句数只数主人说的（见 isOwnerSaid）；算「总条数 - 丢掉数」
     * 那个 hasContent 时，_sysNote 现在不丢了，所以它要算进「留着」的那一堆。 */
    if (!isOwnerSaid(m)) { dropped++; continue; }
    count++;
  }
  return {
    id,
    title: cleanTitle(raw.title) || '新会话',
    createdAt: Number(raw.createdAt) || 0,
    updatedAt: Number(raw.updatedAt) || 0,
    count,
    preview: previewOfRaw(messages),
    /* 压缩过的会话 count 可能是 0，但只要还有消息就不是空会话（见 listItemOf 的注释）。
     * sanitize 只丢 user 告警，其余全保留 → 剩余条数 = 总数 - 丢掉的。 */
    hasContent: messages.length - dropped > 0,
    // 会话列表里带一句当前档位；word 为空时与 shapeSession→listItemOf 同样归 null
    mode: raw.mode && typeof raw.mode === 'object' && raw.mode.word ? String(raw.mode.word) : null,
  };
}

export async function listSessionsAsync() {
  ensureDir();
  const ids = listableNames();
  const nextCache = new Map();
  const out = [];
  if (ids.length) {
    // 先并发 stat 一圈：跟指纹同款判据挑出「真变了」的文件，其余吃缓存
    const stats = await Promise.allSettled(ids.map((id) => fsp.stat(fileFor(id))));
    const missIdx = [];
    for (let i = 0; i < ids.length; i++) {
      const s = stats[i];
      const id = ids[i];
      if (s.status === 'fulfilled') {
        const key = s.value.mtimeMs + ':' + s.value.size;
        const hit = __listProjCache.get(id);
        if (hit && hit.key === key) { nextCache.set(id, hit); out.push(hit.item); continue; }
      }
      missIdx.push(i);
    }
    const BATCH = 8;
    for (let i = 0; i < missIdx.length; i += BATCH) {
      const slice = missIdx.slice(i, i + BATCH);
      // allSettled：一条炸了不影响同批其它条
      const got = await Promise.allSettled(slice.map(async (idx) => {
        const s = stats[idx];
        if (s.status !== 'fulfilled') return null; // stat 都拿不到 = 刚被删，按坏文件跳过
        const id = ids[idx];
        const item = await listItemAsync(id);
        if (item) nextCache.set(id, { key: s.value.mtimeMs + ':' + s.value.size, item });
        return item;
      }));
      for (const r of got) {
        if (r.status !== 'fulfilled' || !r.value) continue;
        out.push(r.value);
      }
    }
  }
  __listProjCache = nextCache; // 整表换代：消失的会话（删除/改名）自然出缓存
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

/** Soft delete: the file moves to .state/sessions/.trash instead of vanishing. */
export function deleteSession(id) {
  if (!isSessionId(id)) return false;
  const file = fileFor(id);
  if (!existsSync(file)) return false;
  ensureDir(TRASH);
  renameSync(file, join(TRASH, `${id}-${Date.now()}.json`));
  /* 【2026-11-08】会话没了，它的分步清单也得跟着走 ——
   * 否则 .state/plan 里会攒一堆指不到任何会话的孤儿清单，
   * check-plan-session 一跑就红，看着像代码坏了，其实是垃圾没清。 */
  try {
    const pf = join(PLAN_DIR, `${id}.json`);
    if (existsSync(pf)) renameSync(pf, join(TRASH, `${id}-plan-${Date.now()}.json`));
    // 【2026-11-15 主人新规矩】会话删除时，归档清单跟着一起走，不留孤儿档案
    try {
      const hdir = join(PLAN_DIR, '_history');
      if (existsSync(hdir)) {
        for (const n of readdirSync(hdir)) {
          if (n.startsWith(`${id}-`)) {
            try { renameSync(join(hdir, n), join(TRASH, `${n}`)); } catch {}
          }
        }
      }
    } catch {}
  } catch {}

  /**
   * ══ 【2026-12-04 加·「一个会话一堆文件」—— 第六种存储形态】══
   *
   * 上面只搬走了**正文那一个文件**（`<id>.json`）。可同一个会话在 sessions/ 里
   * 往往还挂着十几个派生物，它们的文件名都拿会话 id 打头、后面跟不同后缀：
   *     <id>.json.bak-emptysummary-<时间戳>     压缩摘要前留的底
   *     <id>.json.bak-<reason>-<数字>            各种清理/修复前留的底
   *     <id>.1415-anti-pollution.bak.json        旧版防污染的备份
   *     .tmp-<id>.json-<数字>                    写盘用的临时名
   * 这些**一个都没跟着走** —— 会话删了，它们全留在原地。
   *
   * 实测这台机器（51 个活会话）：sessions/ 里共 115 个条目，正经会话文件只有 51 个，
   * 另外 **64 个是残留、合计 51.9MB**（比全部正文 22.3MB 还多一倍多）。
   * 其中能归到「已删会话」名下的有 18 个 / 25.2MB。
   *
   * 【为什么之前的哨兵扫不到】`check-session-forget` 第三层判的是
   * 「`join(DIR, sidSafe(sessionId) + '.json')` 这种**精确文件名**」。
   * 这里的形状是「**id 是前缀**，后面还挂着一长串后缀」，路径在运行时才拼起来，
   * 源码里根本看不出 `sessionId` 参与了拼装 —— 判据形状不对，不是判漏了。
   *
   * 【修法为什么放在这里，不放进 forgetEverythingAboutSession】
   * `deleteSession` 是「把文件搬进 .trash」的那一步（软删，可恢复），
   * 而 `forgetEverythingAboutSession` 是「抹掉各种跨会话状态」。派生物是**文件**，
   * 跟正文同属一步；放进 forget 那套里会和「本子挪进 .trash」的语义打架。
   * 三处删会话的调用点都是 deleteSession + forget 配对，放这里三处都会走到。
   *
   * 【安全边界】只搬「**id 打头 + 紧跟一个分隔符**」的，绝不按 `includes(id)` 匹配 ——
   * id 是短串（`smwf26` 这种），`includes` 会误伤 id 里恰好含这个片段的**别的会话**。
   * 而且只动 sessions/ 下的直接子项，不下钻目录。
   */
  try {
    const prefix = `${id}.`;
    const tmpPrefix = `.tmp-${id}.json`;
    for (const name of readdirSync(DIR)) {
      if (name === `${id}.json`) continue;          // 正文已经搬过了
      if (name === '.trash') continue;              // 垃圾桶本身
      const isMine = name.startsWith(prefix) || name.startsWith(tmpPrefix);
      if (!isMine) continue;
      try {
        renameSync(join(DIR, name), join(TRASH, `${name}-${Date.now()}`));
      } catch {
        /* 单个搬不动不该让整个删除失败：正文已经进 .trash，会话在界面上确实没了。
         * 但**不许静默** —— 留一行，不然「搬失败了」和「本来就没有」又长得一样（第 5 条）。 */
        try {
          console.warn('[session-delete] 派生物没搬走 ' + name + '（会话 ' + id + '）');
        } catch {}
      }
    }
  } catch {
    /* readdir 失败（目录都不在）不算错误：说明本来就没东西可搬 */
  }

  const last = getLastSessionId();
  if (last === id) {
    const rest = listSessions();
    setLastSessionId(rest.length ? rest[0].id : null);
  }
  return true;
}

export function getLastSessionId() {
  try {
    const j = JSON.parse(readFileSync(LAST, 'utf8'));
    return isSessionId(j?.id) ? j.id : null;
  } catch {
    return null;
  }
}

export function setLastSessionId(id) {
  ensureDir();
  writeFileAtomic(LAST, JSON.stringify({ id: isSessionId(id) ? id : null, at: Date.now() }));
}

// ---- 导入 / 导出 -----------------------------------------------------------
/**
 * 导出格式（一个会话一个文件，纯 JSON，人类可读）：
 * {
 *   "kind": "xiaoyu-agent.session",
 *   "version": 1,
 *   "exportedAt": 1690000000000,
 *   "session": { id, title, createdAt, updatedAt, messages: [...], rewinds: [...] }
 * }
 * 消息里的附件只存路径（_images / _files），不内联二进制 —— 换台机器上那些路径可能不存在，
 * 这一点在 README 里写清楚了。要连附件一起搬，就把整个 .state 目录拷过去。
 */
export const EXPORT_KIND = 'xiaoyu-agent.session';
export const EXPORT_VERSION = 1;

/** 把一个会话包成可导出的对象；会话不存在返回 null。 */export function exportSession(id) {
  const s = loadSession(id);
  if (!s) return null;
  return {
    kind: EXPORT_KIND,
    version: EXPORT_VERSION,
    exportedAt: Date.now(),
    session: {
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messages: s.messages,
      rewinds: s.rewinds,
    },
  };
}

/** 全部会话一起导出（备份用），不含 .trash。 */
export function exportAllSessions() {
  const ids = listSessions().map((s) => s.id);
  return {
    kind: EXPORT_KIND + '.bundle',
    version: EXPORT_VERSION,
    exportedAt: Date.now(),
    sessions: ids.map((id) => exportSession(id)).filter(Boolean).map((x) => x.session),
  };
}

/**
 * 把一条消息洗成我们认的样子。认不出来的直接丢掉，不让脏数据进库。
 * 只保留用得到的字段：role / content / _images / _files / toolCallId / isError / context 等。
 */
function cleanMessage(m) {
  if (!m || typeof m !== 'object') return null;
  const role = String(m.role ?? '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out = { role };
  if (typeof m.content === 'string') out.content = m.content;
  else if (Array.isArray(m.content)) out.content = m.content;
  else out.content = '';
  for (const k of ['_images', '_files']) {
    if (Array.isArray(m[k])) out[k] = m[k].filter((x) => typeof x === 'string');
  }
  if (typeof m.toolCallId === 'string') out.toolCallId = m.toolCallId;
  if (typeof m.toolName === 'string') out.toolName = m.toolName;
  if (m.isError) out.isError = true;
  if (m.context) out.context = true;
  /* 【2026-11-02】导入会话时别把「这是我插的、别显示」的标记弄丢 —— 丢了就
   *  会在界面上冒充主人说话（「重启了」「量线提醒」都会露出来）。 */
  if (m._sysNote === true) out._sysNote = true;
  return out;
}

/**
 * 从导入的数据里抠出会话列表。同时认三种形状：
 *   1. 单会话导出：{ kind, session: {...} }
 *   2. 整包导出：  { kind, sessions: [...] }
 *   3. 裸会话对象：{ messages: [...] } —— 手写的、或从别处拷来的也能进
 *   4. 裸数组：    [ {...}, {...} ]
 * @returns {Array<object>} 干净的会话草稿（还没分配 id）
 */
export function parseImport(raw) {
  const list = [];
  const push = (s) => {
    if (!s || typeof s !== 'object') return;
    const messages = Array.isArray(s.messages) ? s.messages.map(cleanMessage).filter(Boolean) : [];
    if (!messages.length) return;
    list.push({
      title: cleanTitle(s.title) || titleFromMessage(textOf(messages)),
      createdAt: Number(s.createdAt) || Date.now(),
      updatedAt: Number(s.updatedAt) || Date.now(),
      messages,
      rewinds: Array.isArray(s.rewinds) ? s.rewinds : [],
    });
  };

  if (Array.isArray(raw)) {
    for (const x of raw) push(x && x.session ? x.session : x);
  } else if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.sessions)) for (const x of raw.sessions) push(x);
    else if (raw.session) push(raw.session);
    else push(raw);
  }
  return list;
}

function textOf(messages) {
  for (const m of messages) {
    if (m.role !== 'user' || m.context) continue;
    const raw = m.content;
    const body = Array.isArray(raw) ? raw.filter((p) => p && p.type === 'text').map((p) => p.text).join(' ') : raw;
    const t = String(body ?? '').trim();
    if (t) return t;
  }
  return '';
}

/**
 * 把导入的草稿真正写进 .state/sessions，每条都拿一个新 id（不会覆盖现有会话）。
 * @returns {Array<{id:string,title:string,count:number}>}
 */
export function importSessions(drafts) {
  ensureDir();
  const made = [];
  for (const d of drafts) {
    const session = {
      id: newSessionId(),
      title: d.title,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      messages: d.messages,
      rewinds: d.rewinds,
    };
    // 极端情况下生成的 id 撞了，就再摇一次
    let guard = 0;
    while (existsSync(fileFor(session.id)) && guard++ < 8) session.id = newSessionId();
    const saved = saveSession(session);
    if (!saved) continue;
    made.push({
      id: saved.id,
      title: saved.title,
      count: saved.messages.filter((m) => m && m.role === 'user' && !m.context).length,
    });
  }
  return made;
}

/** 剥掉正文里的思考标签（网关有时把思考塞进 content 而不是 reasoning_content）。 */
/**
 * 【2026-11-05 加·把「压缩记忆」从正文里切掉】
 *
 * 主人报：「还是会把【压缩记忆·seg-2-aeeae9ce15】写出来」。
 *
 * 提示词第 8 条已经明说「不许复述」，但模型有时候还是照写。
 * 这种事不能只靠劝 —— 这里做硬剥离：正文里只要出现【压缩记忆…】，从那儿切到结尾。
 *
 * 为什么切到结尾而不是精确配对：压缩记忆是她一轮收尾时写的东西，写在最后；
 * 真出现「压缩记忆 + 后面还有正常内容」的情况极少，宁可少显示，也不让主人看见这堆东西。
 */
function stripCompressMemory(s) {
  if (!s || typeof s !== 'string') return s;
  const i = s.indexOf('【压缩记忆');
  if (i < 0) return s;
  return s.slice(0, i).replace(/\s+$/, '');
}

function stripThinkTags(s) {
  if (!s || typeof s !== 'string') return s;
  /* 【2026-11-06 修·孤立结束标签】
   * 入口原来只认起始标签。可逐块剥留下的残渣往往只剩一个孤零零的 </thinking>，
   * 这种传进来会被这里直接 return 掉，一个字都不剥 —— 上面那道门放宽了也没用。
   * 改成结束标签也算数。 */
  if (!/<\/?(thinking|think|reasoning)[\s>]/i.test(s)) return s;
  return s
    .replace(/<(thinking|think|reasoning)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(thinking|think|reasoning)[^>]*>[\s\S]*$/gi, '')
    .replace(/<\/(thinking|think|reasoning)>/gi, '');
}

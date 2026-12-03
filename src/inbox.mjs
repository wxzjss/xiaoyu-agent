/**
 * 中途投递信箱 —— 照 dsh 的 steering 做的。
 *
 * 【为什么要这个东西】
 * 主人 2026-11-01：「我发消息时…我发现插话会直接打断 ai 正在说的话」
 * 「给小鱼Agent添加和 dsh 一样的消息预发送机制」。
 *
 * 以前小鱼Agent 的插话是 0.9.26 那套：一进来就把正在跑的那一轮 abort 掉，
 * 然后由前端拿新话重新起一轮。代价是**她正在说的那句话被拦腰砍断** ——
 * 主人看到的像是自己一开口就把她噎住了。
 *
 * dsh 不是这么做的。它把「用户又来话了」分成三档（见 @deepseek-ai/dsh-agent）：
 *
 *   steer(input)     → send(input, 'next-step', true)   排到**下一步**，并唤醒驱动器
 *   followup(input)  → send(input, 'next-turn', true)   排到**下一轮**
 *   inject(input)    → send(input, 'next-step', false)  排到下一步，但不唤醒（静默上下文）
 *
 * 三者都只是往一个 inbox 里塞，**不 abort**；真正把它接进对话的是 agent loop
 * 在每个步骤边界上去 drain 一次。所以那句话一定是在「她这一步已经说完」之后
 * 才被看见的 —— 不打断正在流的字，也不会丢。
 *
 * 这个文件就是那个 inbox。两个槽：
 *   steps：下一步就给她（主人的插话走这条）
 *   turns：下一轮再给她（她这一轮已经在收尾时用）
 *
 * 【为什么要落盘】
 * 只放内存的话，进程一重启那句话就没了 —— 主人打了字、按了发送、什么都没发生，
 * 这是最难查的一类 bug（以前真发生过）。所以每次入队/出队都写一份
 * `.state/inbox/<sessionId>.json`，重启后还认得。
 */
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { config } from './config.mjs';

const DIR = () => join(config.dataDir, '.state', 'inbox');

/** 会话 id 洗成能当文件名的样子（跟 compact-core 里 sidSafe 同一套规矩） */
function sidSafe(sessionId) {
  return String(sessionId || 'default').replace(/[^\w-]/g, '_').slice(0, 60);
}

function fileOf(sessionId) {
  return join(DIR(), sidSafe(sessionId) + '.json');
}

/** 内存里那一份：sessionId → { steps: [], turns: [] } */
const boxes = new Map();

function emptyBox() {
  return { steps: [], turns: [] };
}

function load(sessionId) {
  const id = sidSafe(sessionId);
  if (boxes.has(id)) return boxes.get(id);
  let box = emptyBox();
  try {
    const f = fileOf(sessionId);
    if (fs.existsSync(f)) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      box = {
        steps: Array.isArray(j?.steps) ? j.steps.filter((x) => x && typeof x.text === 'string') : [],
        turns: Array.isArray(j?.turns) ? j.turns.filter((x) => x && typeof x.text === 'string') : [],
      };
    }
  } catch {
    box = emptyBox();
  }
  boxes.set(id, box);
  return box;
}

function save(sessionId, box) {
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    const f = fileOf(sessionId);
    if (!box.steps.length && !box.turns.length) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
      return;
    }
    fs.writeFileSync(f, JSON.stringify({ sessionId: String(sessionId || ''), ...box }, null, 2), 'utf8');
  } catch {
    // 落盘失败不影响这一轮：内存里那份还在，最坏就是重启丢
  }
}

function push(sessionId, slot, text, extra = {}) {
  const t = String(text ?? '');
  const hasAttachments = Array.isArray(extra.attachments) && extra.attachments.some((a) => a && a.path);
  if (!t.trim() && !hasAttachments) return 0;
  const box = load(sessionId);
  const item = {
    text: t,
    at: Date.now(),
    ...extra,
    ...(extra._sysNote === true ? {} : { _inboxId: randomUUID() }),
  };
  box[slot].push(item);
  save(sessionId, box);
  return box[slot].length;
}

/**
 * 中途引导：排到下一步。
 * 这是「主人插话」该走的那一档 —— 她这一步说完、下一次请求模型时就会看见。
 */
export function steer(sessionId, text, extra = {}) {
  return push(sessionId, 'steps', text, extra);
}

/**
 * 排到下一轮：她这一轮马上就收尾了，别硬塞进去打断收尾。
 * 目前 /api/interject 不用它（一律走 steer），留给「明确知道自己要排下一轮」的场合。
 */
export function followup(sessionId, text, extra = {}) {
  return push(sessionId, 'turns', text, extra);
}

/** 取走「下一步」那批（取走即清空；agent loop 每圈开头调一次） */
export function drainSteps(sessionId) {
  const box = load(sessionId);
  const out = box.steps.slice();
  if (out.length) {
    box.steps.length = 0;
    save(sessionId, box);
  }
  return out;
}

/** 取走「下一轮」那批 */
export function drainTurns(sessionId) {
  const box = load(sessionId);
  const out = box.turns.slice();
  if (out.length) {
    box.turns.length = 0;
    save(sessionId, box);
  }
  return out;
}

/** 看看还有没有压着的（不改动） */
export function peekInbox(sessionId) {
  const box = load(sessionId);
  return { steps: box.steps.slice(), turns: box.turns.slice() };
}

/** 还有几条没送出去 */
export function inboxCount(sessionId) {
  const box = load(sessionId);
  return box.steps.length + box.turns.length;
}

/**
 * 【2026-11-17 主人报·「重启会把我插话的消息再发一遍」的真身是 worker 汇报刷屏】
 *
 * 实盘抓到：同一个会话的信箱里躺着 6 条，两两成对 ——
 *   #1「美术角色」被手动停下了 / #1「美术角色」程序重启过
 *   #2「美术道具」…            / #2「美术道具」…
 *   #3「音效师」…              / #3「音效师」…
 *
 * 原因：一个 worker 死掉会走**两条独立的通知路**
 *   · team.mjs stopWorker() 里的「被手动停下了」
 *   · team.mjs reapStalledWorker() 里的「程序重启过 / 卡死」
 * 两条都往信箱塞 _sysNote，主智能体就看到同一个子Agent 报了两遍
 * （体感就是「我说的话/我派出去的活，怎么又发一遍」）。
 *
 * 这里给一个按 worker 清旧通知的口子：塞新通知之前，先把同一个 worker
 * 之前那条**还没被取走**的通知删掉 —— 只留最新、最准的那一条。
 *
 * @param {string} sessionId 会话
 * @param {string} mark 用来认「是同一个 worker 的通知」的片段，例如 `#1「美术角色」`
 * @returns {number} 删掉几条
 */
export function dropWorkerNote(sessionId, mark) {
  const key = String(mark || '').trim();
  if (!key) return 0;
  const box = load(sessionId);
  const keep = (arr) => (Array.isArray(arr) ? arr.filter((x) => {
    if (!x || typeof x.text !== 'string') return true;
    /* 只删「带 _sysNote 且提到这个 worker」的 —— 主人亲手说的话一个字都不许碰 */
    return !(x._sysNote === true && x.text.includes(key));
  }) : []);
  const steps2 = keep(box.steps);
  const turns2 = keep(box.turns);
  const cut = (box.steps.length - steps2.length) + (box.turns.length - turns2.length);
  if (!cut) return 0;
  const next = { steps: steps2, turns: turns2 };
  boxes.set(sidSafe(sessionId), next);
  save(sessionId, next);
  return cut;
}

/**
 * 清空。
 *
 * 【点「停止」时要连着清】dsh 的 cancel 默认也清 inbox（`options.keepInbox` 才留）：
 * 主人点停止的意思是「这一轮到此为止」，那么压着的插话也不该在他停手之后突然冒出来
 * 接着跑 —— 那会变成「明明停了还在动」。
 */
export function clearInbox(sessionId) {
  boxes.set(sidSafe(sessionId), emptyBox());
  save(sessionId, emptyBox());
}

/**
 * 【2026-12-03 加·删会话时才该用的那个】
 *
 * 上面 `clearInbox` 是「这一轮停手」用的：清完继续服务同一个会话。
 * 但**删掉一个会话**是另一件事 —— 它连内存里那一格都不该留。
 * 这一轮之前，删会话这条路上没有任何人清信箱：
 *   · `clearInbox` 全库只有一个调用点，是 `/api/stop`（点停止）；
 *   · `purgeStale` 是按「30 分钟」过期，管不着「会话已经没了」；
 *   两条都到位的时候看起来没事（实测当天 0 个文件），但只要主人插了话就停手、
 *   接着把这个会话删了，文件就会留在 `.state/inbox/<sid>.json`。id 一旦被复用，
 *   那句陈年插话会直接进新会话的第一轮 —— 跟 peers 的信一个性质，只是更小。
 *
 * 判据跟另外三处一样：**删不掉要报 false，不许跟「本来就没有」混成同一个 true。**
 */
export function forgetInbox(sessionId) {
  const sid = String(sessionId || '');
  if (!sid) return false;              // 空 id 会被洗成 'default'，那是所有会话共用的名字
  let f = '';
  try { f = fileOf(sid); } catch { return false; }
  boxes.delete(sidSafe(sid));
  try {
    if (!fs.existsSync(f)) return true;   // 本来就没有 = 已经干净
    fs.unlinkSync(f);
  } catch {
    /* 不许静默：删失败和没东西删长得一样，是记忆第 5 条那个病 */
    return false;
  }
  /* 复核：本机 unlink 可能被换成「丢回收站」的 shim，返回值不可信（记忆第 6 条） */
  return !fs.existsSync(f);
}

/**
 * 【2026-11-11 加·「重启后我很早以前发过的那句话又冒到聊天最底下」的病根】
 *
 * 信箱是**落盘**的（.state/inbox/<sid>.json），重启还认得 —— 这一半是对的：
 * 刚打完字就重启，那句话不该丢。
 *
 * 但「过期」的那种必须扔。原因：
 *   · 插话（steer）的语义是「插在她这一句话说到一半的位置」——它靠 `atChars`
 *     和「当时那一轮」绑定。进程一重启，那一轮没了，这个语境也就没了。
 *   · 而 agent loop 是在**下一轮的第一圈开头**才 drainSteps 的（agent.mjs:1249）。
 *     也就是说这条陈年插话会被当成一条**全新的 user 消息**，push 到历史**末尾**。
 *   · 主人重启后看到的就是：「我很早以前发过的一句话，怎么跑到聊天最下面来了」，
 *     而且她还会把这句当新话再答一遍。
 *
 * 所以开服时按时间清一遍：`at` 早于 maxAgeMs 的丢掉（丢弃量写日志，不静默）；
 * 新鲜的留着照送（「关掉几秒又打开」那条路不受影响）。
 *
 * @param {number} maxAgeMs 多久算过期。默认 30 分钟。
 * @returns {{scanned:number, dropped:number, kept:number}}
 */
export function purgeStale(maxAgeMs = 30 * 60 * 1000) {
  const out = { scanned: 0, dropped: 0, kept: 0 };
  const cutoff = Date.now() - Math.max(0, Number(maxAgeMs) || 0);
  let names = [];
  try {
    names = fs.readdirSync(DIR());
  } catch {
    return out;   // 目录都还没有 = 从来没插过话
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    out.scanned += 1;
    const f = join(DIR(), name);
    let j = null;
    try {
      j = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      continue;   // 坏文件不碰（跟 load 一致：宁可留着也别削坏）
    }
    const pick = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && typeof x.text === 'string') : []);
    const steps = pick(j?.steps);
    const turns = pick(j?.turns);
    /* 没有 at 的老条目：当年写盘时就没记时间，无从判断 → 当过期处理（宁可丢一句
     * 陈年插话，也别让它几年后突然冒到聊天最底下） */
    const fresh = (x) => Number.isFinite(Number(x.at)) && Number(x.at) > cutoff;
    const steps2 = steps.filter(fresh);
    const turns2 = turns.filter(fresh);
    out.dropped += (steps.length - steps2.length) + (turns.length - turns2.length);
    out.kept += steps2.length + turns2.length;
    if (steps2.length === steps.length && turns2.length === turns.length) continue;
    const sid = String(j?.sessionId || '');
    const box = { steps: steps2, turns: turns2 };
    boxes.set(sidSafe(sid), box);
    save(sid, box);   // 空的两槽 → save 会把文件删掉
  }
  return out;
}

/**
 * 【2026-11-17 主人报·「运行过程中重启，会把我插话的消息再发一遍给她」】
 *
 * 上一版 purgeStale 只按**时间**判（30 分钟），治不了这一种：
 *   ① 主人插话 → inbox 存一条（落盘）；
 *   ② agent 在步骤边界 drainSteps 取走、push 成历史里一条 `_steer` 消息；
 *   ③ 可 inbox 里那条**在 drain 时已经被清掉了**——
 *      那为什么重启后还会重发？
 *
 * 实测的真实路径是这个：`/api/stop` 会把压着的插话**抄进历史**（带 `_steer: true`），
 * 但它抄的时候**只清了 inbox 的内存副本**；进程被强杀（重启就是硬退）时，
 * 落盘的那份 inbox 文件还带着那条——于是下次启动又读回来、又送一遍。
 * 另外 /api/interject 在「这一轮没在跑」的分支里也是**落历史 + 留 inbox**两条路都走。
 *
 * 带 `_inboxId` 的投递仅按历史用户消息的同一 ID 判重。
 * 旧条目继续按正文、身份和入队时间匹配；跨正文回复时要求入队时间一致。
 *
 * @param {(sid:string)=>Array} getMessages 取某会话的 messages
 * @returns {{scanned:number, dropped:number, kept:number}}
 */
export function dropAlreadyLanded(getMessages) {
  const out = { scanned: 0, dropped: 0, kept: 0 };
  if (typeof getMessages !== 'function') return out;
  const nz = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
  const AT_TOL = 5000;
  let names = [];
  try { names = fs.readdirSync(DIR()); } catch { return out; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    out.scanned += 1;
    const f = join(DIR(), name);
    let j = null;
    try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    const sid = String(j?.sessionId || '');
    if (!sid) continue;
    let msgs = [];
    try { msgs = getMessages(sid) || []; } catch { msgs = []; }
    if (!Array.isArray(msgs) || !msgs.length) continue;

    const landed = (item) => {
      if (item._inboxId) {
        return msgs.some((message) => message?.role === 'user' && message._inboxId === item._inboxId);
      }
      const want = nz(item.text);
      if (!want) return false;
      const wantAt = Number(item && item.at) || 0;
      let answered = false;
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m?.role === 'assistant' && !m.tool_calls?.length && !m._sysNote && String(m.content ?? '').trim()) {
          answered = true;
          if (!wantAt) break;
        }
        if (m?.role !== 'user' || m._steer !== true) continue;
        if (nz(m._text ?? m.content) !== want) continue;
        const sameIdentity = item.whoId && m._whoId
          ? item.whoId === m._whoId
          : String(item.who || '') === String(m._who || '');
        if (!sameIdentity) continue;
        if (!wantAt) return true;
        const mAt = Number(m.at) || 0;
        if (mAt && (mAt === wantAt || (!answered && Math.abs(mAt - wantAt) <= AT_TOL))) return true;
      }
      return false;
    };

    const pick = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && typeof x.text === 'string') : []);
    const steps = pick(j?.steps);
    const turns = pick(j?.turns);
    const steps2 = steps.filter((x) => !landed(x));
    const turns2 = turns.filter((x) => !landed(x));
    const cut = (steps.length - steps2.length) + (turns.length - turns2.length);
    out.dropped += cut;
    out.kept += steps2.length + turns2.length;
    if (!cut) continue;
    const box = { steps: steps2, turns: turns2 };
    boxes.set(sidSafe(sid), box);
    save(sid, box);
  }
  return out;
}

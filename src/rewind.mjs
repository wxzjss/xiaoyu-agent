// 对话回退（从 DSH 的 dsh-rewind-plugin 移植，只保留「对话」这一半）。
//
// 铁律：**只遮蔽，不删除**。
// 回退从不动老消息、不删日志，只在会话里多记一个「回退点」：
//
//   { at, hidden: [消息下标...], ws: { <下标>: { 路径: 改动前的内容 | null } } }
//
// - at     目标消息（那条用户消息）的下标；
// - hidden 已经作废、但还留在日志里的消息下标。回退到更早的位置时，后面那些
//          回退点藏起来的消息也要一起算进来（连续回退才对）；
// - ws     每条消息那一轮里被写过的文件：{ 相对路径: 原内容 | null }。
//          null 表示「原来不存在」→ 回退时删掉它。只记写过的、确实变过的。
// - mem    那一轮开始时这个会话的记忆本子（正文 | null）。回退时连记忆一起退回去，
//          不然对话退回去了、记忆还记着后来那些事，两边就对不上了。
//
// 真正发给模型的历史由 effectiveHistory() 实时算出来：
// 保留 system + 上下文两条，然后只留「最早那个回退点之前」的消息。
// 日志文件本身一条都不改，所以随时可以反悔——把回退点删掉，对话原样回来。
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { config } from './config.mjs';
import { readMemory, snapMemory } from './session-memory.mjs';

const DIR = join(config.dataDir, '.state', 'rewind');
const MAX_SNAPSHOT_BYTES = 1024 * 1024; // 单文件超过 1MB 就不备份（对齐 DSH：过大不备份）

/**
 * 头部两条：system + 带人设的上下文消息。它们永远不算对话。
 *
 * 【必须排除摘要】
 * 压缩生成的摘要也是 role:'user' + context:true，跟真正的上下文副本长得一模一样。
 * 老会话 / 回退之后历史里可能没有那条上下文，摘要就正好落到 messages[1]，
 * 于是被当成「头部」冻住：既不跟着再压缩，回退时也当它不可动。
 * 摘要属于「可再次被折叠的旧对话」，不是框架 —— 这里认出来剔掉。
 */
function headIndexes(messages) {
  if (!Array.isArray(messages) || messages[0]?.role !== 'system') return [];
  const isFraming = messages[1]?.role === 'user' && messages[1]?.context && !messages[1]?.summary;
  return isFraming ? [0, 1] : [0];
}

/** 会话里已有的回退点（按时间先后）。坏数据一律当没有。 */
export function loadRewinds(session) {
  // at:-1 是「本轮写文件登记表」，不是回退点，永远不算数。
  const list = Array.isArray(session?.rewinds) ? session.rewinds : [];
  return list
    .filter((r) => r && Number.isFinite(Number(r.at)))
    .map((r) => {
      const out = {
        at: Number(r.at),
        hidden: (Array.isArray(r.hidden) ? r.hidden : []).map(Number).filter(Number.isFinite),
        ws: r.ws && typeof r.ws === 'object' ? r.ws : {},
      };
      // mem 必须原样带出去：漏掉它，撤销回退时就拿不到记忆快照了。
      // 值是 null 也算有（意思「那一轮还没有本子」），所以用 'in' 判断。
      if (Object.prototype.hasOwnProperty.call(r, 'mem')) out.mem = r.mem;
      return out;
    });
}

/**
 * 现在还有效的消息下标（只算对话，不含 system / 上下文）。
 * 语义：取最近一次回退点的 at，它之前的都有效；再扣掉所有回退点藏起来的。
 */
export function effectiveIndexes(messages, rewinds) {
  const list = Array.isArray(messages) ? messages : [];
  const head = headIndexes(list);
  const hidden = new Set();
  /* 【2026-11-03 严检】老数据 / 手改过的会话里 r.hidden 可能不是数组，
   * 原来直接 for...of 会抛 TypeError，整个会话都打不开。 */
  const rwList = Array.isArray(rewinds) ? rewinds : [];
  for (const r of rwList) {
    if (!r || !Array.isArray(r.hidden)) continue;
    for (const i of r.hidden) if (Number.isInteger(i) && i >= 0) hidden.add(i);
  }
  // 【回退点自己那条也要藏起来】
  // createRewind 只把 at+1 之后塞进 hidden，at 那条不在里面 —— 因为回退的语义是
  // 「把对话回退到这条之前」，这条问话本身也不该再发给模型。
  // 以前这里用 cut = min(at) 一刀切「i >= cut 全砍」来实现，看着对，其实是个大坑：
  // 回退之后主人还会**接着说话**，那些新消息的下标必然大于 at，于是被一起砍掉 ——
  // 表现为「回退之后聊的每一句都石沉大海」。所以只能精确命中 at 那一个下标，
  // 绝不能再按「大于等于」截断尾部。
  const atSet = new Set();
  for (const r of rwList) if (r && Number.isFinite(r.at)) atSet.add(Number(r.at));

  /**
   * 【砍 assistant 就得连它的 tool 结果一起砍 —— 2026-10-30 修 · 干活鱼2 的 HTTP 400】
   *
   * 下标是精确剔的，可「assistant 带 tool_calls」和「它的 tool 结果」是**一对**：
   * 只剔掉老大、把小跟班留下，发出去就是孤儿 tool，上游当场拒：
   *   Messages with role 'tool' must be a response to a preceding message with 'tool_calls'
   *
   * 干活鱼2 里就有这么一条：回退点 at=2 精确命中了
   *   messages[2] = assistant(tool_calls:[call_…bC1378])
   * 而 messages[3] = tool(tool_call_id: call_…bC1378) 不在 hidden 里，
   * 于是每次发请求都带着一个孤儿 tool —— 从 10/27 一直 400 到 10/30。
   *
   * 规矩：被剔掉的 assistant 名下的所有 tool_call id，它后面的 tool 结果一律跟着剔。
   * 反过来（tool 结果被剔、assistant 留着）不用管：那种形状上游是接受的，
   * 而且 agent.mjs 的 repairHistory / dedupeToolCalls 每轮会再收拾一遍。
   */
  const dropped = new Set([...hidden, ...atSet]);
  const orphanIds = new Set();
  for (const i of dropped) {
    const m = list[i];
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) if (tc && tc.id) orphanIds.add(tc.id);
    }
  }
  if (orphanIds.size) {
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || m.role !== 'tool') continue;
      if (orphanIds.has(m.tool_call_id)) dropped.add(i);
    }
  }

  const keep = [];
  for (let i = head.length; i < list.length; i++) {
    if (dropped.has(i)) continue;
    keep.push(i);
  }
  return { head, keep, hidden };
}

/**
 * 真正发给模型的 history（新数组，不动原来的 session.messages）。
 * @param {object[]} messages
 * @param {object[]} rewinds
 */
export function effectiveHistory(messages, rewinds) {
  const list = Array.isArray(messages) ? messages : [];
  const { head, keep } = effectiveIndexes(list, rewinds);
  return [...head.map((i) => list[i]), ...keep.map((i) => list[i])];
}

/**
 * 新建一个回退点。
 * @param {object} session 会话对象（就地推一个回退点）
 * @param {number} at 目标用户消息在 messages 里的下标
 */
export function createRewind(session, at) {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  const idx = Number(at);
  if (!Number.isFinite(idx) || idx < 0 || idx >= messages.length) {
    return { ok: false, error: '这条消息已经不在了' };
  }
  const target = messages[idx];
  if (!target || target.role !== 'user' || target.context) {
    return { ok: false, error: '只能回退到你自己说过的话' };
  }

  const existing = loadRewinds(session);
  const alive = effectiveIndexes(messages, existing).keep.includes(idx);
  if (!alive) return { ok: false, error: '这条已经被回退过了' };

  // 藏起来 = 这条之后的全部对话 + 后面那些回退点本来藏着的
  const hidden = new Set();
  const head = headIndexes(messages).length;
  for (let i = idx + 1; i < messages.length; i++) hidden.add(i);
  for (const r of existing) if (r && Array.isArray(r.hidden)) for (const i of r.hidden) if (i >= idx) hidden.add(i);

  // 后面那些回退点记下的文件快照要并进来，否则文件会漏还原
  const ws = {};
  for (const r of existing) {
    if (r.at < idx) continue;
    for (const [k, v] of Object.entries(r.ws || {})) ws[k] = v;
  }
  // 目标那条自己那一轮的快照（这一轮的文件改动也要退回去）
  Object.assign(ws, target._ws || {});
  delete target._ws;

  // 记忆也一起退回这一轮开始时的样子（当时没有本子就记 null，回退时删掉）
  // 记忆也一起退回这一轮开始时的样子。用 'in' 判断而不是看值：
  // 那一轮开始时会话还没有本子时快照就是 null，null 也是有效快照（回退时要删掉本子）。
  const hasMem = Object.prototype.hasOwnProperty.call(target, '_mem');
  const mem = hasMem ? target._mem : undefined;
  delete target._mem;

  const rewind = { at: idx, hidden: [...hidden].sort((a, b) => a - b), ws };
  if (hasMem) rewind.mem = mem;
  session.rewinds = [...existing.filter((r) => r.at < idx), rewind];
  void head;
  return { ok: true, rewind };
}

/**
 * 撤销最近一次回退（摘掉最后一个回退点，对话原样回来）。
 *
 * 注意：撤销回退 = 让「回退」这件事没发生过，所以记忆也得回到「还没退」的样子。
 * 那个快照就存在被摘掉的那个回退点里，必须**在删之前**取出来 —— 一开始写的是
 * 先调这个函数再从 session.rewinds 里找，结果回退点已经没了，记忆永远还原不回来。
 */
export function undoLastRewind(session) {
  const list = loadRewinds(session);
  if (!list.length) return { ok: false, error: '没有可撤销的回退' };
  const last = list[list.length - 1];
  session.rewinds = list.slice(0, -1);
  return {
    ok: true,
    at: last.at,
    hasMem: Object.prototype.hasOwnProperty.call(last, 'mem'),
    mem: last.mem,
    ws: last.ws || {},
  };
}

/**
 * 【2026-11-15 修·「查看改动」永远是空的】
 *
 * 主人报：「消息上的【查看改动】按钮点了后的界面里空空如也。」
 *
 * 查下去不是前端没画，是**根本没有快照可画**：四个会话里 `_ws` 全是空对象。
 * 根因就在下面这个判断 —— 快照只认 `config.workspace`（开发机是 D:/小鱼Agent/sandbox），
 * 而她实际改的是仓库根下的 D:\小鱼Agent\src\...。每一笔写都被判成
 * 「工作区外，不归回退管」直接跳过，于是「这一轮改了什么」永远是空。
 *
 * 修法：允许两个根 —— workspace 和仓库根（config.root）。
 * 为了两者不撞车，key 带前缀：仓库根下的记 `root:src/x.mjs`，
 * 工作区里仍是不带前缀的旧格式（老数据不用迁移）。
 * restoreWorkspace 按同一个约定解析，读写对称。
 */
function snapRoots(sessionId = '') {
  /**
   * 【2026-11-18 改·工作区按会话分之后，快照要认三块】
   *
   *   ① 这个会话自己的目录（`<共享区>/sessions/<sid>/`）—— key 带 `sess:<sid>:` 前缀
   *   ② 共享区（老的全局 workspace）—— key 不带前缀（老数据不用迁移）
   *   ③ 仓库根（开发机才有）—— key 带 `root:` 前缀
   *
   * 为什么 ① 要带 sid：不同会话目录里可能有同名文件（`out.txt`），
   * 不带 sid 的话两个会话的快照 key 撞在一起，回退会互相覆盖。
   */
  const ws = resolve(config.workspace);
  const rt = resolve(config.root || process.cwd());
  const list = [];
  const sid = String(sessionId || '').trim();
  if (sid && /^[A-Za-z0-9_-]{1,64}$/.test(sid)) {
    const mine = join(ws, 'sessions', sid);
    list.push({ tag: 'sess:' + sid + ':', root: mine });
  }
  list.push({ tag: '', root: ws });
  if (rt !== ws) list.push({ tag: 'root:', root: rt });
  return list;
}

function resolveInsideWorkspace(p, sessionId = '') {
  /**
   * 【2026-11-18 改·相对路径先按会话目录算】
   *
   * 写类工具现在把相对路径落到 `<共享区>/sessions/<sid>/`，可这里原来只按共享区解析。
   * 于是 `write_file('out.txt')` 实际改了会话目录里那份，快照却去共享区根上拍 ——
   * 拍了个不存在的路径，回退时「这一轮改了什么」是空的。
   *
   * 现在候选两个：会话目录优先（跟工具一致），再退共享区（老文件）。
   */
  const raw = String(p ?? '');
  const cands = [];
  if (isAbsolute(raw)) cands.push(resolve(raw));
  else {
    const sid0 = String(sessionId || '').trim();
    if (sid0 && /^[A-Za-z0-9_-]{1,64}$/.test(sid0)) cands.push(resolve(config.workspace, 'sessions', sid0, raw));
    cands.push(resolve(config.workspace, raw));
  }
  /* 存的就挑「文件真在的那个」；都不在就按第一个（= 会话目录，跟工具一致）——
     不存在时也要拍，`null` 的含义是「原来没有」，这正是新建文件要记的。 */
  const abs = cands.find((c) => existsSync(c)) || cands[0];
  for (const { tag, root } of snapRoots(sessionId)) {
    const rel = relative(root, abs);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
    return { abs, key: tag + rel.replace(/\\/g, '/') };
  }
  return null;
}

/**
 * 拍一张「改之前」的快照。只被写类工具（write_file）调用。
 * @param {object} snap 那条消息的快照对象，就地补
 * @param {string} p 模型给的路径
 */
/**
 * 会话级的写文件登记表。
 *
 * 这里是踩过的坑：最早把快照挂在「这一轮的 user 消息」上（userMsg._ws），
 * 结果下一轮又换了新的 user 消息，旧快照没人管、回退时也翻不到。
 * 现在改成挂在会话上，key 是「这条消息刚发出去时文件长什么样」，
 * 由 server 在每轮开始/结束时 openTurn() / closeTurn() 收口。
 */
const TURN_MARK = -1; // 在 rewinds 里占位：at:-1 表示「进行中这一轮的改动」

export function openTurn(session) {
  const box = { files: {} };
  const rewinds = Array.isArray(session.rewinds) ? session.rewinds : (session.rewinds = []);
  // 这一轮开始时记忆本子长什么样。回退到这一轮时用它还原，别让对话退回去、记忆还往前跑。
  const mem = session?.id ? readMemory(session.id) : null;
  const entry = { at: TURN_MARK, hidden: [], ws: box.files, mem };
  const i = rewinds.findIndex((r) => Number(r.at) === TURN_MARK);
  if (i >= 0) rewinds[i] = entry;
  else rewinds.push(entry);
  return box;
}

/** 这一轮结束：把登记表里的改动挂到目标消息上，并撤掉 at:-1 占位。 */
export function closeTurn(session, targetIndex) {
  const rewinds = Array.isArray(session.rewinds) ? session.rewinds : [];
  const i = rewinds.findIndex((r) => Number(r.at) === TURN_MARK);
  if (i < 0) return {};
  const files = rewinds[i].ws || {};
  // 注意：mem 可能是 null（那一轮开始时会话还没有本子），null 也是有效快照，
  // 代表「回退到这儿就得把本子删掉」。所以判空必须用 'mem' in 而不是 !== undefined。
  const hasMem = Object.prototype.hasOwnProperty.call(rewinds[i], 'mem');
  const mem = rewinds[i].mem;
  rewinds.splice(i, 1);
  const n = Number(targetIndex);
  if (Number.isFinite(n)) {
    const hasFiles = Object.keys(files).length > 0;
    if (hasFiles || hasMem) {
      const hit = rewinds.find((r) => Number(r.at) === n);
      if (hit) {
        if (hasFiles) hit.ws = { ...(hit.ws || {}), ...files };
        // 已经有快照就别覆盖：那个才是这一轮开始时的样子
        if (hasMem && !Object.prototype.hasOwnProperty.call(hit, 'mem')) hit.mem = mem;
      } else {
        const entry = { at: n, hidden: [], ws: files };
        if (hasMem) entry.mem = mem;
        rewinds.push(entry);
      }
    }
  }
  return files;
}

/**
 * 回退时还原记忆。别的什么都不动，只让本子回到那个回退点记下的样子。
 * 找不到快照就什么都不做（老的回退点没有 mem 字段）。
 */
export function restoreMemory(session, rewind) {
  if (!session?.id || !rewind || !('mem' in rewind)) return null;
  try {
    return snapMemory(session.id, rewind.mem ?? null);
  } catch {
    return null;
  }
}

export function snapshotBeforeWrite(snap, p, sessionId = '') {
  if (!snap || typeof snap !== 'object') return;
  const hit = resolveInsideWorkspace(String(p ?? ''), sessionId);
  if (!hit) return; // 工作区外，本来就不归回退管
  if (Object.prototype.hasOwnProperty.call(snap, hit.key)) return; // 同一轮写过两次，只留第一次的原样
  try {
    const st = statSync(hit.abs);
    if (!st.isFile()) return;
    /* 【2026-11-03 严检抓到的真 bug】原来超大文件记成 null，
     * 而 null 在 restoreWorkspace 里的意思是「原来不存在 → 删掉」。
     * 于是改了一个 >1MB 的文件再回退 → 那个文件被直接删了。
     * 现在用哨兵 '__TOO_BIG__'，还原时认出这份没备份，跳过不动。 */
    snap[hit.key] = st.size > MAX_SNAPSHOT_BYTES ? '__TOO_BIG__' : readFileSync(hit.abs, 'utf8');
  } catch {
    snap[hit.key] = null; // 原来不存在 → 回退时删掉
  }
}

/**
 * 按快照把工作区还原回去。以快照为唯一标准，只动真正不一致的文件。
 */
export function restoreWorkspace(ws = {}) {
  const out = { restored: [], deleted: [], skipped: [], failed: [] };
  for (const [key, content] of Object.entries(ws || {})) {
    /* key 可能是三种：
     *   · `sess:<sid>:<相对路径>` —— 按会话分之后的会话目录（2026-11-18 加）
     *   · `root:<相对路径>`        —— 开发机的仓库根
     *   · 裸相对路径               —— 老格式，相对共享区 */
    const mSess = /^sess:([A-Za-z0-9_-]{1,64}):(.*)$/.exec(String(key || ''));
    const mRoot = mSess ? null : /^root:(.*)$/.exec(String(key || ''));
    const base = mSess
      ? join(resolve(config.workspace), 'sessions', mSess[1])
      : mRoot ? resolve(config.root || process.cwd()) : resolve(config.workspace);
    const relKey = mSess ? mSess[2] : mRoot ? mRoot[1] : String(key || '');
    const abs = resolve(base, relKey);
    const rel = relative(base, abs);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
    try {
      if (content === '__TOO_BIG__') {
        /* 这一份当时太大、没备份成。不能当 null 删掉，也不能假装还原了。 */
        out.tooBig = out.tooBig || [];
        out.tooBig.push(key);
      } else if (content === null) {
        if (existsSync(abs)) {
          unlinkSync(abs);
          out.deleted.push(key);
        } else out.skipped.push(key);
      } else if (typeof content === 'string') {
        const now = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
        if (now === content) out.skipped.push(key);
        else {
          mkdirSync(dirname(abs), { recursive: true });
          writeFileSync(abs, content, 'utf8');
          out.restored.push(key);
        }
      } else out.skipped.push(key);
    } catch (e) {
      out.failed.push({ path: key, error: String(e?.message ?? e) });
    }
  }
  return out;
}

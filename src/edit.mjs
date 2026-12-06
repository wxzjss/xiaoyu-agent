// 改一句话 · 撤销修改（会话内的手动编辑）
//
// 两种改法：
//   ① 改对话本身（user / assistant 说的话）—— 直接改 messages[idx].content，
//      下一轮发给模型的就是新内容。改之前留一份原件进 session.edits。
//   ② 只改这一句在「记忆本子」里留下的那条摘要 —— 本子是纯文本，一行一条
//      `- R0001 [时间] 摘要：…`，按行替换。
//
// 撤销：session.edits 是后进先出的栈，每条记下 { idx, role, before, after, at }，
// undo 就把 before 写回去。只动这一句，不碰别的。
import { readMemory, writeMemory } from './session-memory.mjs';
/* 【2026-11-28】登记「被改掉的原文」指纹要用它。
 * 必须和 saveSession 合流时算的是同一个函数，否则登记了也认不出来。 */
import { messageKey } from './sessions-core.mjs';

/** 滚动摘要那一行的样子 */
const DIGEST_LINE = /^-\s*R(\d{4})\s*\[[^\]]*\]\s*摘要：/;

/** 改动标记：改过的行尾巴上挂这句，撤销时按它认 */
const EDIT_NOTE = '（主人把这句话改成了：';

/** 一条消息可编辑的正文（user 用 _text，那才是主人真打的字） */
function contentOf(m) {
  if (!m || typeof m !== 'object') return '';
  if (m.role === 'user' && typeof m._text === 'string') return m._text;
  return typeof m.content === 'string' ? m.content : '';
}

/** 把新正文写回消息。user 只动 _text 还是不够：content 里可能拼着附件说明块，得留着它 */
function setContentOf(m, text) {
  const next = String(text ?? '');
  if (m.role === 'user') {
    const old = typeof m.content === 'string' ? m.content : '';
    const mark = old.indexOf('【主人随这条消息一起发来的');
    // 附件说明块保留在 content 尾巴上（模型要看得见），气泡只认 _text
    m._text = next;
    m.content = mark >= 0 ? next + '\n\n' + old.slice(mark) : next;
  } else {
    m.content = next;
  }
}

/** 这一句是不是能改的对话（system / 上下文 / 工具消息一律不让改） */
function editableMessage(session, idx) {
  const list = Array.isArray(session?.messages) ? session.messages : [];
  const n = Number(idx);
  if (!Number.isInteger(n) || n < 0 || n >= list.length) return null;
  const m = list[n];
  if (!m) return null;
  if (m.role !== 'user' && m.role !== 'assistant') return null;
  if (m.context) return null;   // 每轮重算的规则副本，改了也没用
  return m;
}

/**
 * 【2026-11-12 修·上下文整理后老下标全错位（主人报「改不了也删不了」）】
 *
 * 现场：会话被上下文压缩折叠（575 条折成 384 条），界面还画着折叠前的完整快照 ——
 * 气泡上挂的 rewindId 是**折叠前**的数组下标，主人对着旧气泡点改/删，
 * 老下标对到的早就是另一条消息（经常还是 system 段），于是
 * 「这句不能改」「system 段不能删」两头碰壁。
 *
 * 修法：请求带上这条消息的时间戳（msgAt，渲染时就在 turn.ts 里躺着），
 * 服务端按时间戳+role 找真实下标——下标会随折叠漂移，时间戳不会。
 * 同一毫秒批量写入时取离 hintIdx 近的那条。
 *
 * @returns {number} 真实下标；-1 = 没找到（调用方决定怎么报错）
 */
export function locateByMsgAt(list, msgAt, hintIdx) {
  const n = Number(msgAt);
  if (!Number.isFinite(n) || n <= 0) return -1;
  const hint = Number.isInteger(Number(hintIdx)) ? Number(hintIdx) : -1;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const at = Number(m.at || m._at || 0);
    if (!at || Math.abs(at - n) > 2) continue;   // at 与 _at 偶有 1ms 级出入
    const dist = hint >= 0 ? Math.abs(i - hint) : 0;
    if (dist < bestDist) { best = i; bestDist = dist; }
  }
  return best;
}

/** 改一句对话。msgAt = 这条消息的时间戳（界面气泡上带着），有它按时间戳定位，老下标只作提示。 */
export function editMessage(session, idx, text, msgAt) {
  const list = Array.isArray(session?.messages) ? session.messages : [];
  let n = Number(idx);
  const byTs = locateByMsgAt(list, msgAt, Number.isInteger(n) ? n : -1);
  if (byTs >= 0) n = byTs;
  /* 【2026-11-12 关键】带了时间戳却对不上 = 这条真的不在了 —— 千万别退回旧下标：
   * 折叠后的旧下标指向的是**另一条**消息，照着改就是改错人。 */
  const hasMsgAt = Number.isFinite(Number(msgAt)) && Number(msgAt) > 0;
  if (byTs < 0 && hasMsgAt) {
    return { ok: false, gone: true, error: '这条已经不在对话里了（上下文整理时收进了摘要），刷新界面后它就不再显示了' };
  }
  const m = editableMessage(session, n);
  if (!m) {
    return { ok: false, error: '这句不能改（系统消息、或者已经不存在了）' };
  }
  const before = contentOf(m);
  const after = String(text ?? '');
  if (!after.trim()) return { ok: false, error: '不能改成空的' };
  if (before === after) return { ok: true, before, after, editedAt: 0, unchanged: true };

    /**
   * 【2026-11-28 修·编辑掉的内容会复活】
   *
   * `saveSession` 合流时要判断「这条在盘上有没有」，判据是 `messageKey`（角色+工具 id+正文）。
   * 删消息的路由（message-delete / rewind）早就把被删的指纹登记进 `session._deletedKeys`，
   * 合流时命中的一律不接回来 —— 唯独**编辑**这条路没登记。
   *
   * 后果：改掉一句之后，如果盘上那份（或另一份更长的会话文件）还留着旧正文，
   * 合流会把它当成「一条没落盘的插话」原样接回来，**被改掉的原文就这么复活了**，
   * 而且新旧两条同时在场。主人把敏感内容改掉、以为改了，其实没改掉。
   *
   * ⚠ 顺序是关键：**必须在 setContentOf 之前**算指纹。
   * 算的是「被改掉的那份」的指纹，改完再算就是新正文的，登记了也没用（等于什么都没防）。
   * 用 `messageKey(m)` 而不是 `contentOf(m)` —— 必须跟 `saveSession` 那边算出同一串字符，
   * 否则登记了也认不出来（user 消息的正文在 `_text`，`messageKey` 看的是 `content`）。
   */
  if (typeof messageKey === 'function') {
    const _oldKey = messageKey(m);
    if (_oldKey) {
      if (!Array.isArray(session._deletedKeys)) session._deletedKeys = [];
      if (!session._deletedKeys.includes(_oldKey)) session._deletedKeys.push(_oldKey);
    }
  }
  setContentOf(m, after);
  m._editedAt = Date.now();
  if (!Array.isArray(session.edits)) session.edits = [];
  session.edits.push({
    idx: Number(idx),
    role: m.role,
    before,
    after,
    at: Date.now(),
  });
  return { ok: true, before, after, editedAt: m._editedAt };
}

/** 撤销最近一次改动（后进先出）。只还原这一句，别的一句不动。 */
export function undoEdit(session, idx) {
  const stack = Array.isArray(session?.edits) ? session.edits : [];
  if (!stack.length) return { ok: false, error: '没有可撤销的修改' };
  let pos = stack.length - 1;
  if (Number.isInteger(Number(idx))) {
    // 指定了这一句就找它最近那次
    for (let i = stack.length - 1; i >= 0; i--) {
      if (Number(stack[i].idx) === Number(idx)) { pos = i; break; }
    }
    if (Number(stack[pos].idx) !== Number(idx)) return { ok: false, error: '这一句没有改过的记录' };
  }
  const rec = stack[pos];
  const m = editableMessage(session, rec.idx);
  if (!m) return { ok: false, error: '这一句已经不在了' };
  /**
   * 【2026-11-28 修·撤销时对称登记】
   *
   * `editMessage` 把「被改掉的原文」登记成死指纹；撤销是反方向的动作，
   * 该登记的是「**即将被丢弃的那份新内容**」。
   *
   * 不登记会怎样：改 A→B，撤销回 A，B 的指纹谁都不认识 ——
   * 盘上若还留着 B，下次合流又把 B 一条条接回来。
   * 主人看到的是「撤销了，结果两句都在」，等于撤销了个寂寞。
   *
   * 同样必须在 setContentOf 之前算 —— 要抓的是即将作废的 B。
   *
   * ⚠ 会不会误伤？查过 `sessions-core.mjs:652` 那段：`_deletedKeys` **只用来剔除
   * 「磁盘上有、内存里没有」的那些**（diskOnly）。撤销后 A 在内存里真实存在，
   * 压根不进 diskOnly，所以登记了也不会把 A 删掉。
   * 这条推理有实测背书（scripts/check-edit-no-revive.mjs 的「撤销后 A 还在」那条）。
   */
  if (typeof messageKey === 'function') {
    const _curKey = messageKey(m);
    if (_curKey) {
      if (!Array.isArray(session._deletedKeys)) session._deletedKeys = [];
      if (!session._deletedKeys.includes(_curKey)) session._deletedKeys.push(_curKey);
    }
  }
  setContentOf(m, rec.before);
  delete m._editedAt;
  // 还有没有别的改动剩在这句上？没有就把「改过」标记也摘掉
  const stillEdited = stack.some((e, k) => k !== pos && Number(e.idx) === Number(rec.idx));
  stack.splice(pos, 1);
  return {
    ok: true,
    idx: rec.idx,
    text: rec.before,
    at: rec.at,
    stillEdited,
    memNote: rec.memNote || null,
  };
}

/** 这一句有没有改过、能不能撤销（界面要据此显示按钮） */
export function editInfo(session) {
  const stack = Array.isArray(session?.edits) ? session.edits : [];
  const map = {};
  for (const e of stack) map[Number(e.idx)] = e.at;
  return map;
}

// ---- 改对话 = 顺手把记忆本子里对应的那行也换掉 ------------------------------
//
// 主人要的是：「编辑好之后，这个会话的记忆也要跟着变成编辑后的内容」。
// 本子是纯文本，没存下标，所以只能按「原来那句话在不在这一行里」来认领：
//   · 先在滚动摘要里找（那是每轮记下来的、和某句最贴近的东西）
//   · 滚动摘要里找不到，再去固定记忆那几段里找
//   · 全都找不到就算了，别硬改 —— 本子里没有提到这句，改了反而是瞎编。

/** 把一句话压成一行，方便塞进本子 */
function oneLine(text, max = 160) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/**
 * 本子里某一行是不是这一句留下的。
 *
 * 以前要求「开头 6 字 + 结尾 6 字都在」，太脆：AI 记摘要时会在开头加称呼
 * （原话「我今天想吃红烧肉」，本子里写成「主人说他今天想吃红烧肉，晚上一起吃饭」），
 * 开头 6 字「我今天想吃红」立刻对不上，整行判负 —— 结果改完对话记忆根本没变（踩过）。
 *
 * 现在改成：从原句里滑一个窗口，任意一段够长的连续片段出现在那一行里就算命中。
 *   · 短句（≤12 字）整句出现就算，或者 6 字窗口命中
 *   · 长句用 10 字窗口滑一遍，命中任意一段就算
 * 误伤风险：只有很短又很常见的句子（「好的」「继续」）容易撞，所以短于 6 字直接判否；
 * 真撞上了也只是把那一行换成新内容，不算灾难 —— 聊胜于无。
 */
function lineMatches(line, text, next) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length < 6) return false;   // 太短，本子里根本不会留它
  const flat = String(line ?? '').replace(/\s+/g, ' ');
  if (!flat) return false;

  // 先看整句：最干脆的情况
  let hit = flat.includes(s);
  if (!hit) {
    // 再滑窗口。短句 6 字，长句 10 字 —— 窗口越长越不容易撞车
    const win = s.length <= 12 ? 6 : 10;
    for (let i = 0; i + win <= s.length; i++) {
      const seg = s.slice(i, i + win);
      if (flat.includes(seg)) { hit = true; break; }
    }
  }
  if (!hit) return false;

  // 改前改后只差一两个字（「好呀」→「好呀呀」）就别往本子里掺了，纯噪音
  const n = String(next ?? '').replace(/\s+/g, ' ').trim();
  if (n && n.length >= 2 && s.length >= 2) {
    let diff = 0;
    const max = Math.max(s.length, n.length);
    for (let i = 0; i < max; i++) if (s[i] !== n[i]) diff++;
    if (diff < 2) return false;
  }
  return true;
}

/**
 * 改完对话后同步记忆本子。
 * 返回 hits 是「改了哪几行、原来长什么样」，撤销时按它写回去。
 */
export function syncMemoryAfterEdit(sessionId, before, after) {
  const cur = readMemory(sessionId);
  if (cur === null || !cur.trim()) return { changed: 0, where: [] };
  if (String(before ?? '').replace(/\s+/g, ' ').trim().length < 6) return { changed: 0, where: [] };

  const lines = cur.split('\n');
  let changed = 0;
  const where = [];
  const hits = [];
  const note = `（主人把这句话改成了：${oneLine(after)}）`;

  let inArchive = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^#+\s*归档/.test(lines[i])) inArchive = true;
    // 已经被改过一次的行不再重复套娃（否则会变成「改成了…改成了…」）
    if (lines[i].includes(EDIT_NOTE)) continue;
    if (!lineMatches(lines[i], before, after)) continue;
    const old = lines[i];
    if (DIGEST_LINE.test(old)) {
      // 摘要行：保留 `- R0001 [时间] 摘要：` 这一截，后面换成新内容
      const head = old.slice(0, old.indexOf('摘要：') + 3);
      lines[i] = head + oneLine(after, 200) + note;
    } else {
      // 固定记忆里的正文行：原样换成新内容，缩进和列表符号留着
      const lead = old.match(/^[\s\-*]*/)[0];
      lines[i] = lead + oneLine(after, 200) + note;
    }
    // 记下「改之前这一行原样长什么样」。撤销时直接按行号写回去 ——
    // 不能靠拿原话再去匹配：写进本子的是截断版（oneLine），原话开头已经被换掉了，
    // 再匹配必然对不上（这个坑踩过，撤销时 changed 恒为 0）。
    hits.push({ line: i, old });
    changed++;
    where.push(inArchive ? '归档' : (DIGEST_LINE.test(old) ? '滚动摘要' : '固定记忆'));
  }

  if (!changed) return { changed: 0, where: [] };
  writeMemory(sessionId, lines.join('\n'));
  return { changed, where, hits };
}

/**
 * 【2026-11-28 加·删掉的消息，记忆里那条还在】
 *
 * 「删除」按钮删的是 `session.messages` 里的数组项；可她的**记忆本子**是另一份东西 ——
 * `- R0001 [时间] 摘要：…` 一行一条，躺着刚才那句话的摘要。
 * 所以主人的体验是：删了、界面上没了、**下一句她还记得**。
 * 门禁 `check-msg-ops-forget` 问的第③件事正是这个：
 * 「删除 —— 真删？删完 AI 还记不记得？」
 *
 * 做法：拿被删消息的正文去本子里逐行比对，命中的整行删掉。
 * 只删「这句确实是那条消息留下的痕迹」，别的一行不动。
 *
 * 比对的宽松度：
 *   · 正文先按 `oneLine()` 压成一行、剥空白，再比；
 *   · 太短的（< 6 字）不比 —— 「好的」「嗯」这种满本子都是，按它删会误伤一大片；
 *   · 命中要求「本子这一行 **包含** 这段正文的前 40 字」，跟 syncMemoryAfterEdit
 *     那边 `lineMatches` 同一个尺度，不另外发明一套。
 *
 * @param {string} sessionId
 * @param {Array<{role?:string, content?:string, _text?:string}>} msgs 被删掉的那些消息
 * @returns {{changed:number, removed:string[]}} 删了几行、删掉的行原文（前 60 字）
 */
export function purgeMemoryForMessages(sessionId, msgs) {
  const list = Array.isArray(msgs) ? msgs : [];
  if (!list.length) return { changed: 0, removed: [] };
  const cur = readMemory(sessionId);
  if (cur === null || !cur.trim()) return { changed: 0, removed: [] };

  /* 把要清的内容整理成「可比的片段」
   *
   * 【第一版是错的，记在这儿】
   * 第一版拿「正文前 40 字」去 `includes` 本子里的行 —— 一条也没删掉。
   * 因为**记忆摘要是对原话的改写，不是复制**：
   *   消息正文：`我的密码是 9683`
   *   本子里  ：`主人说他的密码是 9683，要记住`
   * 两者没有 40 字共同前缀，`includes` 永远 false。
   * （门禁就是这么造的数据 —— 而且这正是真实情况，摘要本来就会被模型改写。）
   *
   * 【改用什么判据】
   * 拿**高信息量的短片段**去匹配：
   *   · 连续数字 / 英文标识（`9683`、`4421`、`7月19日`）—— 撞车概率极低；
   *   · 正文里最长的那个中文词块（≥4 字）。
   * 任一命中就算这条消息在本子里留了痕。
   *
   * 反过来的风险是误伤（把别人的行删了），所以还加一道：
   * **命中片段太常见就不删**。比如「今天」「主人」这种，宁可不删 ——
   * 删对话是主人明确要求的，删记忆要保守：**宁可留一条，不可错删一片**。
   */
  const rawProbes = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const raw = (m.role === 'user' && typeof m._text === 'string') ? m._text : m.content;
    if (typeof raw !== 'string') continue;
    const flat = raw.replace(/\s+/g, ' ').trim();
    if (flat.length < 4) continue;

    const frags = new Set();
    /* ① 连续数字（≥2 位）与英文/型号标识 —— 最强的指纹 */
    for (const x of flat.match(/\d{2,}/g) || []) frags.add(x);
    for (const x of flat.match(/[A-Za-z][A-Za-z0-9_-]{2,}/g) || []) frags.add(x);
    /* ② 中文片段（≥4 字），按标点切成块，再取最长的两块 */
    const cjk = flat.split(/[，。、；：！？\s,.!?;:]+/).filter((x) => x.length >= 4);
    cjk.sort((a, b) => b.length - a.length);
    for (const x of cjk.slice(0, 2)) frags.add(x.slice(0, 24));
    /* ③ 整句也放进去（没被改写时直接命中，最准） */
    if (flat.length >= 8) frags.add(flat.slice(0, 40));

    /* 【别再把短片段一律丢掉】这一行原来是 `f.length >= 4`，
     * 结果 `19`（生日「7 月 19 日」里的那个）被当成"太短"扔掉，
     * 于是整条消息一个可用证据都不剩，本子里那条摘要也就永远删不掉。
     * 数字/英文标识只要 ≥2 位就该留 —— `19` 的区分度远高于任何 4 字中文块。 */
    for (const f of frags) {
      if (!f) continue;
      if (/^[A-Za-z0-9_\-]{2,}$/.test(f)) rawProbes.push(f);
      else if (f.length >= 4) rawProbes.push(f);
    }
  }
  if (!rawProbes.length) return { changed: 0, removed: [] };

  const lines = cur.split('\n');
  /* 【保守判据】哪些片段算「到处都是」，命中它们不算证据
   * 判据不靠词表（词表永远不全），靠**实测频率**：这个片段在本子里出现了 >3 次，
   * 说明它不是这条消息的特征 —— 拿它当证据会一片片误删。
   * 只有 ≥2 位的数字/英文标识例外：`9683` 出现 5 次也仍然是它。 */
  const countIn = (frag) => {
    let n = 0;
    for (const l of lines) if (l.includes(frag)) n += 1;
    return n;
  };
  const strong = (f) => /^[A-Za-z0-9_\-]{2,}$/.test(f);   // 数字/英文标识
  const probes = rawProbes.filter((f) => strong(f) || countIn(f) <= 3);
  if (!probes.length) return { changed: 0, removed: [] };

  const kept = [];
  const removed = [];
  for (const line of lines) {
    const t = String(line).replace(/\s+/g, ' ').trim();
    /* 只在本子里"有内容"的行上比对：空行、标题、归档索引那几行一律不动。
     * 归档索引写的是文件路径，里面当然不会有聊天正文，跳过也省事。 */
    const isContent = t !== '' && !t.startsWith('#') && !/^-\s*[A-Za-z]:[\\/]/.test(t);
    const hit = isContent && probes.some((p) => t.includes(p));
    if (hit) { removed.push(t.slice(0, 60)); continue; }
    kept.push(line);
  }
  if (!removed.length) return { changed: 0, removed: [] };

  writeMemory(sessionId, kept.join('\n'));
  return { changed: removed.length, removed };
}

/** 撤销修改时把记忆也退回去：按 syncMemoryAfterEdit 记下的行号把原行写回去 */
export function unsyncMemoryAfterEdit(sessionId, hits) {
  const list = Array.isArray(hits) ? hits : null;
  if (!list || !list.length) return { changed: 0 };
  const cur = readMemory(sessionId);
  if (cur === null || !cur.trim()) return { changed: 0 };
  const lines = cur.split('\n');
  let changed = 0;
  for (const h of list) {
    const i = Number(h.line);
    if (!Number.isInteger(i) || i < 0 || i >= lines.length) continue;
    // 只在这个位置确实还是「我们改过的那一行」时才回写。
    // 本子可能已经被 AI 自己又改过一遍（追加摘要会挪行），那就别硬盖回去。
    if (lines[i].indexOf(EDIT_NOTE) < 0) continue;
    lines[i] = h.old;
    changed++;
  }
  if (!changed) return { changed: 0 };
  writeMemory(sessionId, lines.join('\n'));
  return { changed };
}

// ---- 改某一句在记忆里留下的那条摘要 ----------------------------------------

/** 改摘要：lineNo 是 R 后面的编号。找不到就报错，别悄悄新建一条。 */
export function editDigest(sessionId, lineNo, summary) {
  const n = Number(lineNo);
  if (!Number.isFinite(n) || n < 1) return { ok: false, error: '摘要编号不对' };
  const one = String(summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!one) return { ok: false, error: '摘要不能是空的' };
  const cur = readMemory(sessionId);
  if (cur === null) return { ok: false, error: '这个会话还没有记忆本子' };
  const lines = cur.split('\n');
  let hit = -1;
  for (let i = 0; i < lines.length; i++) {
    const mt = lines[i].match(DIGEST_LINE);
    if (mt && Number(mt[1]) === n) { hit = i; break; }
  }
  if (hit < 0) return { ok: false, error: `找不到第 ${n} 条摘要` };
  const before = lines[hit];
  // 时间戳留着，只换「摘要：」后面那段
  const head = before.slice(0, before.indexOf('摘要：') + 3);
  lines[hit] = head + one;
  writeMemory(sessionId, lines.join('\n'));
  return { ok: true, before, after: lines[hit], index: n };
}

/** 读摘要列表（界面拿来做下拉 / 定位） */
export function digestLines(sessionId) {
  const cur = readMemory(sessionId);
  if (!cur) return [];
  return cur
    .split('\n')
    .map((line) => {
      const mt = line.match(DIGEST_LINE);
      if (!mt) return null;
      return { index: Number(mt[1]), line };
    })
    .filter(Boolean);
}

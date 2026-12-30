// 压缩后「刚才看过哪些文件」的记账本。
//
// 为什么要有这个东西：压缩把旧工具结果擦成结论以后，模型下一刻常常正要接着看
// 那份文件 —— 可它的原文已经被擦掉了，只好**再读一遍**。一次压缩省下的 token
// 转头又花回去，还多一次往返。这里记一笔「最近看过哪个文件、大概看到哪」，
// 压缩完把这几份的开头接在摘要后面，模型就不用从零再读。
//
// 【2026-11-24 加·P1-4】不光记「看过」，还记「改过」。
// 只说「看过」不说「改过」有个真风险：模型压完接着改文件时，以为手里那份
// 内容还是自己上次写的样子，凭记忆整份重写 —— 旧历史里别人/别轮的改动全被冲掉。
// 所以写文件成功也记一笔（mode: 'write'），回灌时**改过的排前面**，
// 提示词也分开写：「接着改前先重读」和「接着看就重读」是两种不同的叮嘱。
//
// 为什么不记文件内容：那样等于把压缩省下的 token 又塞回来，白压。只存路径，需要时再读。
// 为什么不落盘：这是「本次会话里她看过什么」的临时状态，冷启动接着用反而可能是过期的旧文件。
//
// 数字为什么比 Claude Code 小：它是 200K 窗口，敢恢复 5 个 × 5K。
// 我们窗口按供应商不同从 32K 起跳，所以 2K/个、最多 5 个、总 10K 封顶。

/** 最多记几条（环形，后来的盖掉最早的） */
const MAX_FILES = 8;
/** 压缩后最多回灌几份 */
const RESTORE_FILES = 5;
/** 回灌总字数上限 */
const RESTORE_TOTAL = 10000;

/** sessionId -> [{ path, lines, mode, at, mtimeMs, size }]，按时间从旧到新 */
const book = new Map();

/**
 * 记账本体。读写共用一本（同一个文件先读后写**只留一条**，mode 升为 write）。
 *
 * 升级规则：
 *   已有条目是 read，这次是 write → 升为 write（改过比看过重要）；
 *   已有条目是 write，这次是 read → **保持 write 不降级**（先写后读不抹掉「改过」这个事实）。
 */
function _note(sessionId, path, lines, mode, stat = null) {
  if (!sessionId || !path || typeof path !== 'string') return;
  const list = book.get(sessionId) || [];
  const at = list.findIndex((e) => e.path === path);
  if (at >= 0) {
    mode = list[at].mode === 'write' ? 'write' : mode;
    list.splice(at, 1);
  }
  list.push({
    path,
    lines: Number(lines) || 0,
    mode,
    at: Date.now(),
    // P1-2：读那一刻的 stat 快照（毫秒时间戳 + 字节数）。write 记账不带 stat
    // （写完是我们自己改的，下次写前跟「上次读」比才有意义）。
    mtimeMs: stat && Number.isFinite(stat.mtimeMs) ? stat.mtimeMs : null,
    size: stat && Number.isFinite(stat.size) ? stat.size : null,
  });
  while (list.length > MAX_FILES) list.shift();
  book.set(sessionId, list);
}

/**
 * 记一笔「这个会话看过这个文件」。
 *
 * 同一个文件再看一次**不新增条目**，只把时间挪到最后 —— 否则来回看三个文件就能把
 * 环形表刷满，真正重要的第四个反而被挤掉。
 *
 * @param sessionId 会话 id；空则不计（会话外跑、启动自检这类）
 * @param path      文件路径（原样记，不做规范化 —— 调用方给的就是模型见过的那个）
 * @param lines     这次读了多少行/多少字，只用于给模型一个「上次看到哪」的感觉，可以为 0
 * @param mode      'read'（默认）| 'write'；write 由 noteFileWrite() 进来，一般不手填
 * @param stat      { mtimeMs, size } 读那一刻的 stat（P1-2 覆盖前对账用）；没有就传 null
 */
export function noteFileRead(sessionId, path, lines, mode = 'read', stat = null) {
  _note(sessionId, path, lines, mode, stat);
}

/**
 * 记一笔「这个会话改过这个文件」（P1-4）。只有写**成功**才记 —— 失败那次
 * 文件根本没变，记下来反而让模型以为改过了。
 */
export function noteFileWrite(sessionId, path, lines = 0) {
  _note(sessionId, path, lines, 'write');
}

/**
 * 查「这个会话上次读这个文件」时记下的 stat（P1-2）。
 * 没读过 / 条目已被环形挤掉 / 当时没记 stat → 返回 null。
 * **write 条目不算**：写完的内容是我们自己放的，拿它对账等于自己跟自己比。
 */
export function lastReadStat(sessionId, path) {
  if (!sessionId || !path) return null;
  const list = book.get(sessionId) || [];
  const e = list.find((x) => x.path === path);
  if (!e || e.mode !== 'read') return null;
  if (e.mtimeMs == null && e.size == null) return null;
  return { mtimeMs: e.mtimeMs, size: e.size, at: e.at };
}

/**
 * 这个会话最近看过哪些文件（从旧到新）。内部用 —— 对外统一走 restoreHint()，
 * 免得外面拿这份原始数据自己拼提示，拼出格式不一致的东西。
 */
function recentFiles(sessionId) {
  if (!sessionId) return [];
  return (book.get(sessionId) || []).slice();
}

/** 会话删了就把本子撕了，别攒着没人认领的 id。 */
export function forgetSession(sessionId) {
  if (sessionId) book.delete(sessionId);
}

/**
 * 给压缩后的消息尾巴拼一小段「刚才看过/改过这些」。
 *
 * 两段式（P1-4）：
 *   「改过的」一段排最前 —— 接着改之前**必须**先重读，这是防覆盖旧改动的硬叮嘱；
 *   「看过的」一段排后面 —— 接着看就重读，语气轻一些。
 * 仍只给**路径**不给内容 —— 内容交给模型自己去读，读的是最新那份而不是压缩那一刻的快照。
 *
 * @param sessionId 会话 id
 * @returns 拼好的字符串；没记过任何文件时返回空串（纯聊天会话压缩后不该凭空多出一段）
 */
export function restoreHint(sessionId) {
  const list = recentFiles(sessionId);
  if (!list.length) return '';

  // 取最近的几份，**按时间从旧到新**输出 —— 和对话的时间顺序一致，模型读起来顺。
  // 注意：list 本身是从旧到新，所以「最近几份」是尾部那一段，用 slice(-N) 取出后
  // **不能再反转**。这里踩过一次坑：原来写的是从尾部倒着挑，结果最新读到的文件
  // 排到了最前面，跟注释说的正好相反（被 /tmp/t_order.mjs 抓到）。
  const picked = list.slice(-RESTORE_FILES);

  // 改过的排前面（同一份里时间新的在前）；封顶逻辑共用：两段加起来仍不超 RESTORE_TOTAL。
  const wrote = picked.filter((e) => e.mode === 'write');
  const reads = picked.filter((e) => e.mode !== 'write');

  const fmt = (e) => '- ' + e.path + (e.lines > 0 ? '（约 ' + e.lines + ' 行）' : '');
  const lines = [];
  let total = 0;
  const pushAll = (entries, header, footer) => {
    if (!entries.length) return;
    const head = header + '\n';
    if (total + head.length > RESTORE_TOTAL) return;
    lines.push(head);
    total += head.length;
    for (const e of entries) {
      const one = fmt(e);
      if (total + one.length > RESTORE_TOTAL) break;
      lines.push(one);
      total += one.length + 1;
    }
    const foot = footer + '\n';
    if (total + foot.length <= RESTORE_TOTAL) {
      lines.push(foot);
      total += foot.length;
    }
  };

  pushAll(
    wrote,
    '压缩前你**改过**的文件（改的内容可能已被折进摘要。要再改它，先整份重读拿最新内容，别凭记忆整份重写 —— 会把后面轮次的改动冲掉）：',
    '改之前必须先读。',
  );
  pushAll(
    reads,
    '压缩前你在看的文件（原文已随历史折起）：',
    /* 【2026-12-27 改】原来写「接着看就按路径重读」—— 一句「重读」正是
     * 「读文件不干活」的燃料（实测一个 9000 字文件被连读 12 次）。
     * 现在改成：read_file 的页脚会告诉你缺哪段，只取那段，看够了就动手。 */
    '真要接着看，read_file 的页脚会写明「已读过 N%、还缺哪几段」，只取缺的那段；够用就直接动手，别整份重读。',
  );

  if (!lines.length) return '';

  return [
    '压缩前后文件提示（原文已折进摘要；只补缺的那段，别整份重读）：',
    ...lines,
  ].join('\n');
}

/** 测试用：清空整个本子 */
export function _clearAll() {
  book.clear();
  ranges.clear();
  imgBook.clear();
}

/**
 * ══ 【2026-12-27 加·「读文件不干活」的真正病根：她没有「读到哪」的记忆】══
 *
 * 实测现场（会话 smwcwq8lbz3ly，第 525 步起连续 12 次 read_file）：
 *
 *   offset 序列 2100 → 1000 → 2800 → 4300 → 1600 → 2850 → 4100 → 1900 → 1450 → 2900 …
 *   目标全是同一个 9000 字的 D:\tmp\novel-now.txt
 *
 * 区间互相重叠、来回倒退，12 次都没读完 —— 这不是「懒得动手」，
 * 是**每次读回来 1200 字，下一轮就被 L2 瘦身压成 73 字的占位行**
 * （`[已瘦身·仅留指针 1500 字，整份 .state/slim/…]`）。
 * 于是读过的内容连同**分页页眉 `[第 2100~2800 字 / 全文共 6083 字]`** 一起没了。
 * 她根本不知道自己刚才读到哪、总共多长，只能瞎猜一个 offset 再来一次。
 *
 * 修法：progressHint() 把「这个文件在**本会话**里已经读过哪些区间、还缺哪」
 * 算成一句话，由 read_file 每页附在页脚。这句话是**现算的**，不占历史、
 * 也不会被瘦身擦掉（它在最新一条工具结果里）。
 *
 * 为什么按区间不按「读到第几个字」：实测她本来就会跳着读（先看结尾、再回中间），
 * 只记单点会把已经看过的区间算成没看，反而鼓励重读。
 */
const ranges = new Map(); // `${sessionId}\u0000${path}` -> [[from,to], ...]

/** 一个文件在历史上会被读很多次，区间数封顶，免得越攒越长 */
const MAX_RANGE_SEGS = 40;

/**
 * 记一笔「这次读了 [from, to) 这段」。重叠/相连的区间当场合并 ——
 * 不合并的话读三次同一个地方，提示里就会列三行「已读 100~200」，看着像有病。
 */
function _noteRange(sessionId, path, from, to) {
  if (!sessionId || !path || !(to > from)) return;
  const key = sessionId + '\u0000' + path;
  const list = ranges.get(key) || [];
  list.push([Math.max(0, from), to]);
  list.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const seg of list) {
    const last = merged[merged.length - 1];
    if (last && seg[0] <= last[1]) last[1] = Math.max(last[1], seg[1]);
    else merged.push([seg[0], seg[1]]);
  }
  while (merged.length > MAX_RANGE_SEGS) {
    /* 合并最紧的两段（省空间，但不丢「读过」这个事实） */
    let bestAt = 0, bestGap = Infinity;
    for (let i = 1; i < merged.length; i++) {
      const g = merged[i][0] - merged[i - 1][1];
      if (g < bestGap) { bestGap = g; bestAt = i; }
    }
    merged[bestAt - 1][1] = merged[bestAt][1];
    merged.splice(bestAt, 1);
  }
  ranges.set(key, merged);
}

/**
 * 这个文件在本会话里读到了什么程度 —— 给 read_file 的页脚用。
 *
 * @param {string} sessionId 会话 id
 * @param {string} path      文件路径（调用方给的原始形态）
 * @param {number} total     全文总字数
 * @returns {{text: string, covered: number, gaps: Array<[number,number]>}}
 *          text 是要拼在页脚的那句话；没有任何记录时 text 为空串
 */
export function progressHint(sessionId, path, total) {
  const empty = { text: '', covered: 0, gaps: [] };
  if (!sessionId || !path || !(total > 0)) return empty;
  const segs = (ranges.get(sessionId + '\u0000' + path) || []).filter((s) => s[0] < total);
  if (!segs.length) return empty;

  /* 只算落在 [0,total) 里的部分 —— 文件后来被改短了，旧的超界区间不能算数 */
  const clipped = segs.map(([a, b]) => [Math.min(a, total), Math.min(b, total)]).filter(([a, b]) => b > a);
  let covered = 0;
  for (const [a, b] of clipped) covered += b - a;

  /* 缺口：从头到尾扫一遍，没被覆盖的区间 */
  const gaps = [];
  let cursor = 0;
  for (const [a, b] of clipped) {
    if (a > cursor) gaps.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < total) gaps.push([cursor, total]);

  const pct = Math.round((covered / total) * 100);
  if (!gaps.length) {
    return {
      text: '（这个文件你**已经全部读过了**（全文 ' + total + ' 字），不用再读，直接用看到的内容干活。）',
      covered,
      gaps,
    };
  }
  /* 缺口最多列 3 段，再多就只说「还有 N 处没读」—— 列一长串反而没法用 */
  const showGaps = gaps.slice(0, 3)
    .map(([a, b]) => a + '~' + b)
    .join('、');
  const more = gaps.length > 3 ? '（还有 ' + (gaps.length - 3) + ' 处没读完）' : '';
  return {
    text: '（这个文件你**已经读过 ' + pct + '%**（' + covered + '/' + total + ' 字）。'
      + '还没读的只有：' + showGaps + more + '。'
      + '**别再读已经读过的区间了** —— 要接着看就只取上面这些没读的。'
      + '已经看到的内容够用的话，就直接动手，不要为了「看全」把整份再读一遍。）',
    covered,
    gaps,
  };
}

/** 会话删了，区间账一起撕（跟 book 同一个理由：别攒没人认领的 id） */
export function forgetRanges(sessionId) {
  if (!sessionId) return;
  const pre = sessionId + '\u0000';
  for (const k of [...ranges.keys()]) if (k.startsWith(pre)) ranges.delete(k);
}

/**
 * 对外记账入口：read_file 成功之后调一次。
 *
 * @param {string} sessionId 会话 id
 * @param {string} path      文件路径（调用方给的原始形态，必须跟 progressHint 一致）
 * @param {number} from      这一页的起始字符位置
 * @param {number} to        这一页的结束字符位置（不含）
 * @param {number} [_total]  全文总字数（暂未用到，留给以后判「读全了没」）
 */
export function noteReadRange(sessionId, path, from, to, _total = 0) {
  try { _noteRange(sessionId, path, from, to); } catch { /* 记账永不影响主流程 */ }
}

/**
 * 【2026-12-30 加·读图记账】read_image 成功看过哪张图，记一笔（同文件再看只更新时间）。
 * 图片没有「分页缺口」概念：看过就是看过。回执在 borrowed-tools-defs 的 run 里拼，
 * 这里只管记账 + 出一句「已看过」提示（同图第二次调才拼，避免首看回执变长占 token）。
 * 路径口径与 noteFileRead 一致：调用方传的原始形态（相对/绝对都记原样），
 * progressHint 那套区间账不适用图片，故单独一本 Map，不混进 ranges。
 */
const imgBook = new Map(); // sessionId -> Map(path -> {at, size})
export function noteImageRead(sessionId, path, size = 0) {
  try {
    if (!sessionId || !path || typeof path !== 'string') return false;
    let m = imgBook.get(sessionId);
    if (!m) { m = new Map(); imgBook.set(sessionId, m); }
    const had = m.has(path);
    m.set(path, { at: Date.now(), size: Number(size) || 0 });
    if (m.size > 40) { const k0 = m.keys().next().value; m.delete(k0); }
    return had;
  } catch { return false; }
}
export function imageReadHint(sessionId, path) {
  try {
    const m = imgBook.get(sessionId);
    const e = m && m.get(path);
    if (!e) return '';
    return '（这张图你**已经看过**了（' + new Date(e.at).toLocaleString('zh-CN', { hour12: false }) + '）。图里画了什么以你上次看到的为准，别再调 read_image 重看一遍了——除非文件已经被改过。已经看到够用的就直接动手。）';
  } catch { return ''; }
}

/** 测试用：看内部结构 */
export function _dump(sessionId) {
  return (book.get(sessionId) || []).map((e) => ({ ...e }));
}

export const _limits = { MAX_FILES, RESTORE_FILES, RESTORE_TOTAL };
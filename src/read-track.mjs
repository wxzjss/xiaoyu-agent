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
    '压缩前你在看的文件（原文已随历史折起，接着看就按路径重读，别凭记忆续写）：',
    '接着看只重读你缺的那段（read_file 带 offset/limit 只取需要的那部分），用已经看到的接着干活，别为了补全把整份再读一遍。',
  );

  if (!lines.length) return '';

  return [
    '压缩前后文件提示（原文都没给你，要看就重读）：',
    ...lines,
  ].join('\n');
}

/** 测试用：清空整个本子 */
export function _clearAll() {
  book.clear();
}

/** 测试用：看内部结构 */
export function _dump(sessionId) {
  return (book.get(sessionId) || []).map((e) => ({ ...e }));
}

export const _limits = { MAX_FILES, RESTORE_FILES, RESTORE_TOTAL };
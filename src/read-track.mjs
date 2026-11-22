// 压缩后「刚才看过哪些文件」的记账本。
//
// 为什么要有这个东西：压缩把旧工具结果擦成结论以后，模型下一刻常常正要接着看
// 那份文件 —— 可它的原文已经被擦掉了，只好**再读一遍**。一次压缩省下的 token
// 转头又花回去，还多一次往返。这里记一笔「最近看过哪个文件、大概看到哪」，
// 压缩完把这几份的开头接在摘要后面，模型就不用从零再读。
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

/** sessionId -> [{ path, lines, at }]，按时间从旧到新 */
const book = new Map();

/**
 * 记一笔「这个会话看过这个文件」。
 *
 * 同一个文件再看一次**不新增条目**，只把时间挪到最后 —— 否则来回看三个文件就能把
 * 环形表刷满，真正重要的第四个反而被挤掉。
 *
 * @param sessionId 会话 id；空则不计（会话外跑、启动自检这类）
 * @param path      文件路径（原样记，不做规范化 —— 调用方给的就是模型见过的那个）
 * @param lines     这次读了多少行/多少字，只用于给模型一个「上次看到哪」的感觉，可以为 0
 */
export function noteFileRead(sessionId, path, lines) {
  if (!sessionId || !path || typeof path !== 'string') return;
  const list = book.get(sessionId) || [];
  const at = list.findIndex((e) => e.path === path);
  if (at >= 0) list.splice(at, 1);
  list.push({ path, lines: Number(lines) || 0, at: Date.now() });
  while (list.length > MAX_FILES) list.shift();
  book.set(sessionId, list);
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
 * 给压缩后的消息尾巴拼一小段「刚才看过这些」。
 *
 * 只给**路径**和「要看得再去读」的指令，不给内容 —— 内容交给模型自己去读，
 * 这样它读的是最新的那份，而不是压缩那一刻的旧快照。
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
  const lines = [];
  let total = 0;
  for (const e of picked) {
    const one = '- ' + e.path + (e.lines > 0 ? '（上次读了约 ' + e.lines + ' 行）' : '');
    if (total + one.length > RESTORE_TOTAL) break;
    lines.push(one);
    total += one.length + 1;
  }
  if (!lines.length) return '';

  return [
    '压缩前你在看的文件（原文已随历史折起，接着看就按路径重读，别凭记忆续写）：',
    ...lines,
    '要看全文用读文件工具带 offset/limit 分段读，别一次全灌。',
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
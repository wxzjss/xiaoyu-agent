/**
 * 按会话的「最近一张图」存取口。
 *
 * 为什么单独一个小模块：
 *   · server.mjs 手里有内存里的会话对象（sessions Map），改完要 saveSession 落盘；
 *   · tools-image.mjs 在工具层执行，不能反向 import server（会成环）。
 * 所以照 setSessionRenamer / setRunningProbe 的老办法：server 启动时把
 * 「读/写某会话最近一张图」的两个函数注进来，工具层和媒体轮都调这里。
 *
 * 真身存在 session._lastImage（绝对路径）里 —— 跟着会话文件走，
 * 删会话时自动没了，mem-gc 扫活会话引用时也能看到它。
 */
let _get = () => '';
let _set = () => {};

/** server 启动时调用。没有注入时退回空实现（单测/脚本里不炸）。 */
export function setImageMemoryHooks(hooks = {}) {
  if (typeof hooks.get === 'function') _get = hooks.get;
  if (typeof hooks.set === 'function') _set = hooks.set;
}

/** 这个会话最近一张图（可能是主人发来的，也可能是刚生成/改出来的）；没有就是空串。 */
export function getLastImage(sessionId) {
  try {
    return String(_get(String(sessionId || '')) || '').trim();
  } catch {
    return '';
  }
}

/** 记下这个会话最近一张图。传空串 = 清掉。 */
export function setLastImage(sessionId, path) {
  try {
    _set(String(sessionId || ''), String(path || '').trim());
  } catch { /* 记不上不影响这一轮 */ }
}

/**
 * 这句话是不是在「改 / 参考已有图」，而不是画一张全新的。
 * 工具与生图模型会话共用同一份判据，避免两处口径漂移。
 *
 * 【1.1.89·主人令：没发图、只说文字要求「根据之前的图改」，也要能改】
 * 在生图会话里、且本会话已有最近图时，这句话默认就是在指代它——
 * 跟 ChatGPT/Gemini「上一张图在上下文里、模型自己消解指代」是同一体验的字面落地
 * （小鱼没有服务端 previous_response_id 状态，只能在客户端做指代判据）。
 * 判据分两层：
 *   ① 强「画新」表达优先否决：重新画一张新的/从头画/凭空画/不要参考上一张/全新一张…
 *      ——主人明说要新图时，绝不套上一张。
 *   ② 其余命中任一类即算改图：
 *      · 指代词：这张/那张/上一张/上张/刚画的/刚生成的那张/原图/原先那张/它/其…
 *      · 编辑动词：改/修/优化/调整/换成/变成/加上/去掉/删掉/移除/替换/改成…
 *      · 续接词：继续(改|修|调|完善)|接着(改|调)|再(改|调|修)一下|顺便…
 *      · 子句承接：句中含「把…改/换/调/修…」「让它…」式祈使承接
 *      · 对比调整：再大一点/小一点/亮一点/暗一点/清楚点/柔和点…（无主语的调整短语）
 *      · 英文：edit/modify/change/redraw/continue/this image/that image/previous/last image/the image…
 *   不命中全部才算纯文字画新图（「画一只鲸鱼」保持原样）。
 */
const FRESH_GEN_RE = /(重新画|重画|重新画一张|从头画|从零画|凭空画|全新(的|一张)|一张新的|不要参考|不参考(上一张|这张|那张)|别参考|不用参考|自由发挥|任意发挥|fresh|from scratch|brand new|new image)/i;
const EDIT_HINT_RE = /(改|修|优化|调整|换成|换为|变成|加上|加个|去掉|删除|移除|替换|改成|改一下|继续改|继续修|继续调|继续完善|接着改|接着调|接着完善|再改|再调|再修一下|这张|那张|上一张|上张|原图|刚(User|生成)|刚才那张|刚刚那张|最近那张|最近一张|最近的图|刚画的|刚生成的|图里|图中|背景|细节|它|其|顺便|make it|edit|modify|change|redraw|continue|this image|that image|previous|last image|the image)/i;
const EDIT_CLAUSE_RE = /(把|让|将)([^，。！？\n]{0,24})(改|换|调|修|变成|换成|调整|优化)/;
const EDIT_COMPARE_RE = /(再|更)(大|小|亮|暗|清楚|清晰|柔和|浓|淡|鲜艳|高|低)(一点|些)?/;

export function looksLikeEditPrompt(prompt) {
  const p = String(prompt || '');
  if (!p.trim()) return false;
  if (FRESH_GEN_RE.test(p)) return false;
  return EDIT_HINT_RE.test(p) || EDIT_CLAUSE_RE.test(p) || EDIT_COMPARE_RE.test(p);
}

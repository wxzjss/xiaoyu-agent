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
 */
export function looksLikeEditPrompt(prompt) {
  return /(改|修|优化|调整|换成|换为|变成|加上|加个|去掉|删除|移除|继续改|继续修|这张|那张|上一张|最近(那张|一张|的图)|刚才|刚刚|图里|图中|背景|细节|它|改一下|edit|modify|change|redraw|continue|this image|that image|previous|last image|the image)/i
    .test(String(prompt || ''));
}

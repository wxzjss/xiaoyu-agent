/**
 * folded.mjs —— 只剩一件事：给一段历史算一个可复现的段号（currentSegId）。
 *
 * 【1.1.79 改·主人要求「把翻原文删了，改成和 Codex 一样的效果」】
 *
 * 原来这个文件管三件事：被折原文落盘（saveSegment）、列段（listSegments）、
 * 读段（readSegment），外加界面「翻原文」弹窗、三个 /api/folded 接口、
 * folded_list / folded_read 两个工具、折叠箱特性开关。
 * 现在按 Codex 式压缩收口：**全部删掉**。压缩的效果与 Codex 一致——
 * 摘要接管窗口、原文不存盘、没有恢复回会话这回事、对话流里不留任何提示。
 * 被折掉的细节翻不回来，所以摘要五节清单必须留全（主人原话照抄、数、文件、命令原文）。
 * 要查旧对话原文，去翻史书（chronicle 系列），那是另一套账本。
 *
 * 【为什么 currentSegId 必须留】
 * 它不是存盘的编号，是「这一段历史」的指纹：段从哪开始 + 开头那句话。
 * 压缩记忆对段校验靠它（`【压缩记忆·seg-…】` 写的是哪个段）：
 * 号对得上才用这份摘要，对不上就重写——否则会拿上一段的摘要换这一段的原文。
 * dryPlan（探线）和真压隔几个小时算出来也必须一致，所以不能用时间戳、不能带随机数。
 */
import { createHash } from 'node:crypto';

/**
 * 给「这一段」算一个稳定指纹：段起始下标 + 开头那条消息的前 300 字。
 *
 * @param {Array} messages  整份历史（可为空）
 * @param {string} sessionId 会话 id（不同会话同位置不同内容时区分用）
 * @returns {string} `seg-<起始下标>-<10 位十六进制>`
 */
export function currentSegId(messages, sessionId) {
  try {
    const list = Array.isArray(messages) ? messages : [];
    let head = 0;
    if (list[0] && list[0].role === 'system') head = 1;
    if (list[head] && list[head].context && !list[head].summary) head += 1;
    const m = list[head] || {};
    const txt = typeof m.content === 'string'
      ? m.content
      : JSON.stringify(m.tool_calls || m.content || '');
    const h = createHash('sha1')
      .update(String(sessionId || '') + '|' + head + '|' + String(txt).slice(0, 300))
      .digest('hex')
      .slice(0, 10);
    return 'seg-' + head + '-' + h;
  } catch {
    return '';
  }
}

/**
 * Claude Code 风格的读文件输出（对标 Claude Code 的 Read 工具）。
 *
 * 为什么改：小鱼原来的 read_file 给的是「一坨无行号的原文 + 字符区间」，
 * 模型引用/回改时说不清第几行，压缩或乱序重读后也难对上位置。
 * Claude Code 的 Read 每条都带行号（`     1→...` 这种 cat -n 风格），
 * 长文件超限会明确说截断，空文件 / 目录 / 二进制都会给人话。
 *
 * 这里只做「怎么把读到的这一段呈现出来」的纯函数，不碰读写：
 *   · formatReadPage(content, startLine) —— 逐行加行号；超长单行截到 2000 字（照 Claude Code）
 *   · 空内容返回明确提示，而不是空串（空串在前端像「工具没返回」）
 *   · 目录 / 二进制在 read_file 入口处理（tools.mjs）
 */

/** 单行最长显示多少字（Claude Code 同款 2000 字符，超了截断并留话） */
export const READ_LINE_MAX = 2000;

/**
 * 给一段文本逐行加行号（cat -n 风格：右对齐 6 位 + →）。
 * @param {string} content 这一段原文（可能从某一行的中间开始，取决于 chars offset）
 * @param {number} startLine 第一行对应的行号（1 开始）
 * @returns {{ text: string, lines: number, startLine: number, endLine: number, truncatedLines: number }}
 */
export function formatReadPage(content, startLine = 1) {
  const src = String(content == null ? '' : content);
  const first = Math.max(1, Math.floor(Number(startLine) || 1));
  if (!src) {
    return {
      text: '[这一段是空的（文件为空，或 offset 正好落在末尾）]',
      lines: 0, startLine: first, endLine: first - 1, truncatedLines: 0,
    };
  }
  const raw = src.split(/\r?\n/);
  /* 末尾换行会 split 出一个空尾巴，保留它没意义，去掉最后那个空元素 */
  if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();
  let truncated = 0;
  const out = raw.map((line, i) => {
    let s = line;
    if (s.length > READ_LINE_MAX) {
      s = s.slice(0, READ_LINE_MAX) + ' …[这一行太长，只显示前 ' + READ_LINE_MAX + ' 字]';
      truncated++;
    }
    return String(first + i).padStart(6, ' ') + '→' + s;
  });
  return {
    text: out.join('\n'),
    lines: raw.length,
    startLine: first,
    endLine: first + raw.length - 1,
    truncatedLines: truncated,
  };
}

/** 一眼看上去是二进制吗？（NUL 字节占比高 / 常见二进制魔数） */
export function looksBinary(name, buf) {
  try {
    const ext = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
    const BIN_EXT = ['.exe', '.dll', '.so', '.dylib', '.bin', '.zip', '.gz', '.7z', '.rar', '.tar',
      '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.mp3', '.mp4', '.wav', '.ogg',
      '.docx', '.xlsx', '.pptx', '.class', '.jar', '.wasm', '.ico', '.ttf', '.woff', '.woff2'];
    if (BIN_EXT.includes(ext)) return true;
    const b = buf || Buffer.alloc(0);
    const n = Math.min(b.length, 4096);
    if (!n) return false;
    let nul = 0;
    for (let i = 0; i < n; i++) if (b[i] === 0) nul++;
    return nul / n > 0.05;
  } catch { return false; }
}

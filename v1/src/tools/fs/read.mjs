/** read_file —— 读文本或图片。 */
import { readFile } from 'node:fs/promises';
import { pathInfo, clip, isImagePath, readImageDataUrl, fail } from '../_kit.mjs';

export const name = 'read_file';
export const group = 'fs';
export const risk = 'read';
export const description =
  '读一个文件。文本文件给内容；图片（png/jpg/jpeg/gif/webp/bmp）会真的把图给你看。' +
  '默认最多 200000 字，大文件用 offset/limit 分段读（单位是字符，不是行号）。';

export const parameters = {
  type: 'object',
  properties: {
    path: { type: 'string', description: '相对工作区的路径，或绝对路径' },
    offset: { type: 'number', description: '从第几个字符开始，默认 0' },
    limit: { type: 'number', description: '读多少字符，默认到结尾，最多 200000' },
  },
  required: ['path'],
};

export async function run({ path, offset = 0, limit = 0 }) {
  if (!path) return fail('path 不能为空');
  const { abs, inside } = pathInfo(path);
  if (!inside) return fail(`路径在工作区外：${path}。先请主人确认。`);

  if (isImagePath(abs)) {
    try {
      const img = readImageDataUrl(abs);
      return {
        text: `[图片] ${path}（${img.mime}，${Math.round(img.size / 1024)} KB）— 图已经给你了，直接看。`,
        images: [abs],
      };
    } catch (e) {
      return fail('图片读不了：' + e.message);
    }
  }

  const whole = await readFile(abs, 'utf8');
  const off = Math.max(0, Math.floor(Number(offset) || 0));
  const limRaw = Math.floor(Number(limit) || 0);
  const lim = limRaw > 0 ? Math.min(limRaw, 200000) : 0;

  if (off > 0 || lim > 0) {
    const end = lim > 0 ? off + lim : undefined;
    const part = whole.slice(off, end);
    return { text: `[第 ${off}~${off + part.length} 字 / 共 ${whole.length} 字]\n` + clip(part) };
  }
  return { text: clip(whole) };
}

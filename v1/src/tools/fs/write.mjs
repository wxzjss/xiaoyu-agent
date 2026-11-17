/** write_file —— 新建或整份覆盖。 */
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathInfo, fail } from '../_kit.mjs';

export const name = 'write_file';
export const group = 'fs';
export const risk = 'write';
export const description =
  '新建或整个覆盖一个文本文件（代码、报告、配置、笔记）。父目录不存在会自动建。' +
  '改已有文件的一小段：先 read_file 再整份写回，不要瞎猜原文。';

export const parameters = {
  type: 'object',
  properties: {
    path: { type: 'string', description: '相对工作区的路径，或绝对路径' },
    content: { type: 'string', description: '完整文件内容' },
  },
  required: ['path', 'content'],
};

export async function run({ path, content = '' }) {
  if (!path) return fail('path 不能为空');
  const { abs, inside } = pathInfo(path);
  if (!inside) return fail(`路径在工作区外：${path}。需要主人确认（审批层会拦）。`);

  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, String(content), 'utf8');
  const bytes = Buffer.byteLength(String(content), 'utf8');
  return { text: `已写入 ${path}（${bytes} 字节）` };
}

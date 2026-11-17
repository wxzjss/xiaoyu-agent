/** send_file —— 把工作区里的文件发给主人。 */
import { putOutbox } from '../../store/attachments.mjs';
import { pathInfo } from '../_kit.mjs';
import { config } from '../../config.mjs';

export const name = 'send_file';
export const group = 'file';
export const risk = 'write';
export const description =
  '把一个文件发给主人（会在对话里显示成一张卡片，能点开或下载）。' +
  '只能发工作区里的文件；.env、密钥这类一律不许发。';

export const parameters = {
  type: 'object',
  properties: {
    path: { type: 'string', description: '工作区里的文件路径' },
  },
  required: ['path'],
};

export async function run({ path }, ctx = {}) {
  if (!path) return { text: '【失败】path 不能为空', isError: true };
  const { abs } = pathInfo(path);

  /* 会话自己的工作区优先 */
  const ws = ctx.workspace || config.workspace;

  try {
    const r = await putOutbox({ srcPath: abs, workspace: ws });
    const kb = (r.size / 1024).toFixed(1);
    return {
      text: `已发给你：${r.name}（${kb} KB）`,
      outbox: [r],
    };
  } catch (e) {
    return { text: '【失败】' + e.message, isError: true };
  }
}

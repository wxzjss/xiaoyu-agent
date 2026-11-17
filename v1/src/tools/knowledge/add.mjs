/** kb_add / kb_search / kb_list —— 知识库。 */
import * as kb from '../../store/knowledge.mjs';

/* ────────── 记一张 ────────── */

export const name = 'kb_add';
export const group = 'memory';
export const risk = 'write';
export const description =
  '把一件事记进「知识库」，以后所有会话都能翻到。' +
  '适合记：踩过的坑、验证过的做法、有用的命令、主人的偏好。' +
  '标题要短到一眼看懂（比如「npm 装 electron 卡住要先设镜像」）。';

export const parameters = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '一句话标题，短' },
    body: { type: 'string', description: '具体内容：现象、原因、怎么办' },
    category: { type: 'string', description: '分类：坑 / 做法 / 配置 / 命令 / 概念 / 偏好' },
    tags: { type: 'array', items: { type: 'string' }, description: '几个关键词，方便以后搜' },
  },
  required: ['title', 'body'],
};

export async function run(args, ctx = {}) {
  try {
    const r = await kb.add({ ...args, sessionId: ctx.sessionId });
    return { text: `${r.updated ? '已更新' : '已记下'}：「${r.card.title}」[${r.card.category}]` };
  } catch (e) {
    return { text: '【失败】' + e.message, isError: true };
  }
}

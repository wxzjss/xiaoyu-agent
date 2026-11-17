/** kb_list —— 看知识库里都有什么。 */
import * as kb from '../../store/knowledge.mjs';

export const name = 'kb_list';
export const group = 'memory';
export const risk = 'read';
export const description = '列知识库里的卡片目录。想不起有什么、该搜什么时先看这个。';

export const parameters = {
  type: 'object',
  properties: {
    category: { type: 'string', description: '只看某一类：坑 / 做法 / 配置 / 命令 / 概念 / 偏好' },
    limit: { type: 'number' },
  },
  required: [],
};

export async function run({ category = '', limit = 50 } = {}) {
  const [cards, st] = await Promise.all([kb.list({ category, limit }), kb.stats()]);
  if (!cards.length) return { text: category ? `「${category}」这一类还没有卡。` : '知识库还是空的。' };

  const head = `知识库共 ${st.total} 张` + (category ? `，这里显示「${category}」类 ${cards.length} 张` : '');
  const lines = cards.map((c) => `· ${c.title}${c.tags?.length ? ` #${c.tags.join(' #')}` : ''}\n  ${c.preview}`);
  return { text: `${head}：\n\n${lines.join('\n')}` };
}

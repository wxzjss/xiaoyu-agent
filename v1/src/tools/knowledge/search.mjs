/** kb_search —— 搜知识库。 */
import * as kb from '../../store/knowledge.mjs';

export const name = 'kb_search';
export const group = 'memory';
export const risk = 'read';
export const description =
  '在「知识库」里搜。干活之前先搜一下 —— 很多坑以前踩过，卡就在里面。';

export const parameters = {
  type: 'object',
  properties: {
    keyword: { type: 'string' },
    limit: { type: 'number' },
  },
  required: ['keyword'],
};

export async function run({ keyword, limit = 6 }) {
  const cards = await kb.search({ keyword, limit });
  if (!cards.length) return { text: `知识库里没有关于「${keyword}」的卡。` };

  const out = cards.map((c) => {
    const tags = c.tags?.length ? ` #${c.tags.join(' #')}` : '';
    return `【${c.title}】[${c.category}]${tags}\n${String(c.body).slice(0, 1500)}`;
  });
  return { text: `找到 ${cards.length} 张卡：\n\n${out.join('\n\n---\n\n')}` };
}

/** chronicle_search / chronicle_read —— 翻岁月史书。 */
import * as chronicle from '../../store/chronicle.mjs';

export const name = 'chronicle_search';
export const group = 'memory';
export const risk = 'read';
export const description =
  '翻「岁月史书」——你过去的全部对话记录（包括已经删掉的会话）。' +
  '用法：先想几个关键词搜，拿到片段和会话 id，再决定要不要读细。' +
  '【别一次性读一大堆】先搜，看中了再读那一段。';

export const parameters = {
  type: 'object',
  properties: {
    keyword: { type: 'string', description: '要搜的词' },
    limit: { type: 'number', description: '最多几条，默认 20' },
    sessionId: { type: 'string', description: '只在这个会话里搜（可选）' },
  },
  required: ['keyword'],
};

export async function run({ keyword, limit = 20, sessionId = '' }) {
  const hits = await chronicle.search({ keyword, limit, sessionId });
  if (!hits.length) return { text: `史书里没搜到「${keyword}」。` };

  const lines = hits.map((h) => {
    const d = new Date(h.at).toISOString().slice(0, 16).replace('T', ' ');
    return `【${d}】会话 ${h.sessionId}\n  ${h.snippet}`;
  });
  return { text: `搜到 ${hits.length} 条：\n\n${lines.join('\n\n')}` };
}

/** chronicle_read —— 细读史书里的某一段。 */
import * as chronicle from '../../store/chronicle.mjs';

export const name = 'chronicle_read';
export const group = 'memory';
export const risk = 'read';
export const description =
  '细读某个会话的历史。默认给最近 10 轮。' +
  '【读之前先搜或先看目录】不然不知道要读哪个。';

export const parameters = {
  type: 'object',
  properties: {
    sessionId: { type: 'string', description: '会话 id（从 chronicle_search 或 chronicle_catalog 拿到）' },
    limit: { type: 'number', description: '读几轮，默认 10' },
    from: { type: 'number', description: '从第几条开始（0 = 从头）' },
  },
  required: ['sessionId'],
};

export async function run({ sessionId, limit = 10, from = 0 }) {
  const rows = await chronicle.read({ sessionId, limit, from });
  if (!rows.length) return { text: '这个会话在史书里没有记录。' };

  const out = rows.map((r) => {
    const d = new Date(r.at).toISOString().slice(0, 16).replace('T', ' ');
    const parts = [`【${d}】`];
    if (r.user) parts.push(`主人：${String(r.user).slice(0, 600)}`);
    if (r.ai) parts.push(`我：${String(r.ai).slice(0, 900)}`);
    return parts.join('\n');
  });
  return { text: out.join('\n\n') };
}

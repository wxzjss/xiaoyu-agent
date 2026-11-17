/** memory_search —— 在本会话记忆里搜。 */
import { readFile } from 'node:fs/promises';
import { memoryPath } from './add.mjs';

export const name = 'memory_search';
export const group = 'memory';
export const risk = 'read';
export const description = '在这个会话的记忆本子里搜关键词，返回命中的行。';

export const parameters = {
  type: 'object',
  properties: {
    query: { type: 'string', description: '关键词' },
  },
  required: ['query'],
};

export async function run({ query = '' }, ctx = {}) {
  const q = String(query || '').trim();
  if (!q) return { text: '【失败】query 不能为空', isError: true };

  let text = '';
  try {
    text = await readFile(memoryPath(ctx.sessionId), 'utf8');
  } catch {
    return { text: '（这个会话还没有记忆）' };
  }

  const hits = text
    .split('\n')
    .filter((l) => l.includes(q))
    .slice(0, 30);

  if (!hits.length) return { text: `记忆里没有「${q}」` };
  return { text: hits.join('\n') };
}

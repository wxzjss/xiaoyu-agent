/** chronicle_catalog / chronicle_read —— 史书目录与细读。 */
import * as chronicle from '../../store/chronicle.mjs';

/* ────────── 目录 ────────── */

export const name = 'chronicle_catalog';
export const group = 'memory';
export const risk = 'read';
export const description =
  '看「岁月史书」的目录：列出版以前聊过的所有会话（含标题、时间、聊了几轮）。' +
  '想不起某件事在哪个会话里提过时，先看目录。';

export const parameters = { type: 'object', properties: { limit: { type: 'number' } }, required: [] };

export async function run({ limit = 60 } = {}) {
  const list = await chronicle.catalog({ limit });
  if (!list.length) return { text: '史书还是空的 —— 还没记下任何对话。' };

  const lines = list.map((s) => {
    const d = new Date(s.lastAt).toISOString().slice(0, 10);
    const kind = s.type === 'chat' ? '聊' : '工';
    return `${d} [${kind}] ${s.title}（${s.turns} 轮）\n  id: ${s.sessionId}`;
  });
  return { text: `史书目录（共 ${list.length} 个会话）：\n\n${lines.join('\n')}` };
}

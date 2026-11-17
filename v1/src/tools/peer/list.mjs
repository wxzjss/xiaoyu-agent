/** peer_list —— 列可递话的会话。 */
import * as peer from '../../store/peer.mjs';
import * as sessions from '../../store/sessions.mjs';

export const name = 'peer_list';
export const group = 'peer';
export const risk = 'read';
export const description = '看看有哪些会话能递话。也是「我有没有收到信」的入口。';

export const parameters = { type: 'object', properties: {}, required: [] };

export async function run(_args, ctx = {}) {
  const [list, mails] = await Promise.all([sessions.list(), peer.inbox({ to: ctx.sessionId })]);

  const others = (list.sessions || []).filter((s) => s.id !== ctx.sessionId).slice(0, 20);
  const parts = [];

  if (mails.length) {
    parts.push(`你有 ${mails.length} 封没看的信：`);
    for (const m of mails) {
      parts.push(`  · 来自「${m.fromTitle}」：${m.text.slice(0, 100)}`);
    }
    parts.push('');
  }

  if (others.length) {
    parts.push('可以递话的会话：');
    for (const s of others) {
      const kind = s.type === 'chat' ? '聊' : '工';
      parts.push(`  · [${kind}] ${s.title}（${s.messages} 条）  id: ${s.id}`);
    }
  } else {
    parts.push('除了你自己，暂时没有别的会话。');
  }

  return { text: parts.join('\n') };
}

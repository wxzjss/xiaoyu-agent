/** peer_read —— 读信并标记已读。 */
import * as peer from '../../store/peer.mjs';

export const name = 'peer_read';
export const group = 'peer';
export const risk = 'read';
export const description = '把收到的信读完。读过的不会再出现。';

export const parameters = { type: 'object', properties: {}, required: [] };

export async function run(_args, ctx = {}) {
  const mails = await peer.inbox({ to: ctx.sessionId });
  if (!mails.length) return { text: '没有未读的信。' };

  const out = mails.map((m) => {
    const d = new Date(m.at).toISOString().slice(0, 16).replace('T', ' ');
    return `【${d}】来自「${m.fromTitle}」（${m.from}）：\n${m.text}`;
  });

  await peer.markRead(mails.map((m) => m.id));
  return { text: `读了 ${mails.length} 封：\n\n${out.join('\n\n---\n\n')}` };
}

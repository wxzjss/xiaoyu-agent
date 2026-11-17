/** peer_send / peer_list / peer_read —— 会话互递话。 */
import * as peer from '../../store/peer.mjs';
import * as sessions from '../../store/sessions.mjs';

/* ────────── 发 ────────── */

export const name = 'peer_send';
export const group = 'peer';
export const risk = 'write';
export const description =
  '给「另一个会话里的自己」递句话。适合：一个会话在干 A、一个在干 B，需要通个气。' +
  '【只递话】对方看不到你的聊天记录和文件，只说这封信里写的东西。' +
  '要递给谁？先用 peer_list 看有哪些会话。';

export const parameters = {
  type: 'object',
  properties: {
    to: { type: 'string', description: '目标会话 id' },
    text: { type: 'string', description: '要说什么，简短点' },
  },
  required: ['to', 'text'],
};

export async function run({ to, text }, ctx = {}) {
  try {
    const me = ctx.sessionId ? await sessions.load(ctx.sessionId) : null;
    const m = await peer.send({
      from: ctx.sessionId,
      fromTitle: me?.title || ctx.sessionId,
      to,
      text,
    });
    return { text: `话递出去了（信件 ${m.id}）。等对方下次干活时就能看到。` };
  } catch (e) {
    return { text: '【失败】' + e.message, isError: true };
  }
}

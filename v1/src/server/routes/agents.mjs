/** /api/agents —— 聊天会话的角色（小鱼 / 小鲸）。 */
import { on } from '../router.mjs';
import { json, readBody } from '../http.mjs';
import * as agents from '../../store/agents.mjs';

on('GET', '/api/agents', async (req, res) => {
  json(res, 200, { ok: true, agents: await agents.list() });
});

on('GET', '/api/agents/:id', async (req, res, params) => {
  const text = await agents.get(params.id);
  if (!text) return json(res, 404, { ok: false, error: '没有这个角色' });
  json(res, 200, { ok: true, id: params.id, text });
});

on('POST', '/api/agents/:id', async (req, res, params) => {
  const b = await readBody(req);
  await agents.set(params.id, b.text || '');
  json(res, 200, { ok: true });
});

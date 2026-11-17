/** /api/sessions —— 会话增删改查。 */
import { on } from '../router.mjs';
import { json, readBody, noContent } from '../http.mjs';
import * as sessions from '../../store/sessions.mjs';

on('GET', '/api/sessions', async (req, res) => {
  json(res, 200, { ok: true, sessions: await sessions.list() });
});

on('POST', '/api/sessions', async (req, res) => {
  const b = await readBody(req);
  const s = await sessions.create({
    title: b.title || '新会话',
    model: b.model || '',
    type: b.type === 'chat' ? 'chat' : 'work',
    agentId: b.agentId || '',
  });
  json(res, 200, { ok: true, session: s });
});

on('GET', '/api/sessions/:id', async (req, res, params) => {
  const s = await sessions.load(params.id);
  if (!s) return json(res, 404, { ok: false, error: '没有这个会话' });
  json(res, 200, { ok: true, session: s });
});

on('DELETE', '/api/sessions/:id', async (req, res, params) => {
  const ok = await sessions.remove(params.id);
  json(res, ok ? 200 : 404, { ok });
});

on('POST', '/api/sessions/:id/rename', async (req, res, params) => {
  const b = await readBody(req);
  const s = await sessions.rename(params.id, b.title);
  json(res, s ? 200 : 404, { ok: !!s, session: s });
});

/** 清空上下文：保留会话本身，只清消息 */
on('POST', '/api/sessions/:id/clear', async (req, res, params) => {
  const s = await sessions.load(params.id);
  if (!s) return json(res, 404, { ok: false, error: '没有这个会话' });
  s.messages = [];
  await sessions.save(params.id, s);
  json(res, 200, { ok: true });
});

/** 改会话设置：思考档位 / 角色 / 工作区 */
on('POST', '/api/sessions/:id/config', async (req, res, params) => {
  const b = await readBody(req);
  const s = await sessions.load(params.id);
  if (!s) return json(res, 404, { ok: false, error: '没有这个会话' });
  if (b.thinking) s.thinking = b.thinking;
  if (b.agentId && s.type === 'chat') s.agentId = b.agentId;
  if (typeof b.workspace === 'string' && s.type === 'work') s.workspace = b.workspace;
  if (b.title) s.title = b.title;
  await sessions.save(params.id, s);
  json(res, 200, { ok: true, session: s });
});

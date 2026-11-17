/** /api/sessions —— 会话增删改查。 */
import { on } from '../router.mjs';
import { json, readBody, noContent } from '../http.mjs';
import * as sessions from '../../store/sessions.mjs';

on('GET', '/api/sessions', async (req, res) => {
  json(res, 200, { ok: true, sessions: await sessions.list() });
});

on('POST', '/api/sessions', async (req, res) => {
  const b = await readBody(req);
  const s = await sessions.create({ title: b.title || '新会话', model: b.model || '' });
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

/** /api/models —— 端点管理 + 连通测试。 */
import { on } from '../router.mjs';
import { json, readBody } from '../http.mjs';
import * as models from '../../store/models.mjs';

on('GET', '/api/models', async (req, res) => {
  json(res, 200, { ok: true, ...(await models.list()) });
});

on('POST', '/api/models', async (req, res) => {
  const b = await readBody(req);
  const ep = await models.upsert(b);
  json(res, 200, { ok: true, endpoint: { ...ep, apiKey: undefined } });
});

on('POST', '/api/models/select', async (req, res) => {
  const b = await readBody(req);
  const ok = await models.select(String(b.id || ''));
  json(res, ok ? 200 : 404, { ok });
});

on('DELETE', '/api/models/:id', async (req, res, params) => {
  await models.remove(params.id);
  json(res, 200, { ok: true });
});

on('POST', '/api/models/test', async (req, res) => {
  const b = await readBody(req);
  const ep = b.id ? { ...(await models.current()) } : null;
  const r = await models.test(ep || undefined);
  json(res, 200, { ok: r.ok, detail: r });
});

/** /api/traces —— 回看每一轮到底干了什么。 */
import { on } from '../router.mjs';
import { json } from '../http.mjs';
import { listTraces, readTrace } from '../../obs/trace.mjs';

on('GET', '/api/traces', async (req, res) => {
  json(res, 200, { ok: true, traces: listTraces(50) });
});

on('GET', '/api/traces/:id', async (req, res, params) => {
  const t = readTrace(params.id);
  if (!t) return json(res, 404, { ok: false, error: '没有这个 trace' });
  json(res, 200, { ok: true, steps: t });
});

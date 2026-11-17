/** /api/settings —— 底线 / 安全词 / 人设。 */
import { on } from '../router.mjs';
import { json, readBody } from '../http.mjs';
import * as settings from '../../store/settings.mjs';
import * as persona from '../../store/persona.mjs';

on('GET', '/api/settings', async (req, res) => {
  json(res, 200, { ok: true, rules: await settings.getRules(), persona: await persona.get() });
});

on('POST', '/api/settings/rules', async (req, res) => {
  const b = await readBody(req);
  await settings.setRules(b.text || '');
  json(res, 200, { ok: true });
});

on('POST', '/api/settings/persona', async (req, res) => {
  const b = await readBody(req);
  if (b.reset) {
    await persona.reset();
  } else {
    await persona.set(b.text || '');
  }
  json(res, 200, { ok: true, persona: await persona.get() });
});

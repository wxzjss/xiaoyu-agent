/** /api/health —— 存活探针 + 自述。 */
import { on } from '../router.mjs';
import { json } from '../http.mjs';
import { count as routeCount } from '../router.mjs';
import { toolNames } from '../../tools/index.mjs';
import { describeIsolation } from '../../safety/sandbox.mjs';
import { VERSION } from '../../version.mjs';

on('GET', '/api/health', async (req, res) => {
  json(res, 200, {
    ok: true,
    name: 'xiaoyu-agent-v1',
    version: VERSION,
    uptime: Math.round(process.uptime()),
    node: process.version,
    routes: routeCount(),
    tools: toolNames(),
    isolation: describeIsolation(),
  });
});

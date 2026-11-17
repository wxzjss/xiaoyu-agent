/** /api/tools —— 工具清单 + 审批自述。 */
import { on } from '../router.mjs';
import { json } from '../http.mjs';
import { toolCatalog, toolNames } from '../../tools/index.mjs';
import { pendingCount } from '../../safety/approval.mjs';

on('GET', '/api/tools', async (req, res) => {
  json(res, 200, { ok: true, tools: toolCatalog(), names: toolNames(), pendingApprovals: pendingCount() });
});

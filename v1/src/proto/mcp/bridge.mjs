/**
 * MCP 桥 —— 把外部 MCP server 的工具接进注册表。
 *
 * 命名规则：mcp__<server>__<tool>
 * 风险等级：一律 exec（保守）。MCP 工具干什么都有可能，
 *   不能因为「它说是只读」就放行 —— 那是 server 自述，不是我们验证过的。
 */
import { registerExternal } from '../../tools/index.mjs';
import { info } from '../../obs/log.mjs';

/**
 * @param {object} conn  client.mjs connect() 的返回值
 */
export function bridge(conn) {
  const prefix = `mcp__${sanitize(conn.name)}__`;
  let n = 0;

  for (const t of conn.tools) {
    const fullName = prefix + sanitize(t.name);
    registerExternal({
      name: fullName,
      group: 'mcp',
      risk: 'exec',
      description: `[MCP:${conn.serverInfo}] ${t.description || ''}`,
      parameters: t.parameters,
      async run(args) {
        const r = await conn.call(t.mcpName, args);
        return { text: r.text, isError: r.isError };
      },
    });
    n++;
  }

  info('mcp', 'bridged', { server: conn.name, tools: n });
  return n;
}

function sanitize(s) {
  return String(s || '').replace(/[^\w-]/g, '_');
}

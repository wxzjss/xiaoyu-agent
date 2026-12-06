#!/usr/bin/env node
/**
 * 【测试夹具 · 最小 MCP stdio server】
 *
 * 只用来验证 src/mcp.mjs 的握手 / tools/list / tools/call / isError / 崩溃路径，
 * **不是**给人用的工具。协议：换行分隔的 JSON-RPC 2.0。
 *
 * 参数：
 *   --die          启动后立刻退出（测"server 起不来"分支）
 *   --bad-init     initialize 返回非对象（测握手失败分支）
 */
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
if (argv.includes('--die')) {
  process.stderr.write('fixture: dying on purpose\n');
  process.exit(3);
}
const badInit = argv.includes('--bad-init');

const send = (obj) => { process.stdout.write(JSON.stringify(obj) + '\n'); };
const ok = (id, result) => send({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

const TOOLS = [
  {
    name: 'echo',
    description: 'Echo back the given text.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: '要回显的文字' } },
      required: ['text'],
    },
  },
  {
    name: 'add',
    description: 'Add two numbers.',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
  {
    name: 'boom',
    description: 'Always returns isError.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const s = String(line || '').trim();
  if (!s) return;
  let msg = null;
  try { msg = JSON.parse(s) } catch { return; }
  const { id, method, params } = msg || {};
  if (method === 'initialize') {
    if (badInit) { ok(id, 'not-an-object'); return; }
    ok(id, {
      protocolVersion: (params && params.protocolVersion) || '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'fixture-mcp', version: '1.0.0' },
    });
    return;
  }
  if (method === 'notifications/initialized') return;
  if (method === 'ping') { ok(id, {}); return; }
  if (method === 'tools/list') { ok(id, { tools: TOOLS }); return; }
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    if (name === 'echo') { ok(id, { content: [{ type: 'text', text: 'echo:' + String(args.text ?? '') }] }); return; }
    if (name === 'add') {
      const sum = Number(args.a || 0) + Number(args.b || 0);
      ok(id, { content: [{ type: 'text', text: 'sum=' + sum }] });
      return;
    }
    if (name === 'boom') { ok(id, { content: [{ type: 'text', text: 'kaboom' }], isError: true }); return; }
    err(id, -32601, 'unknown tool ' + name);
    return;
  }
  if (id !== undefined) err(id, -32601, 'method not found: ' + method);
});

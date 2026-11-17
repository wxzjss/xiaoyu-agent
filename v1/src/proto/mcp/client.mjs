/**
 * MCP 客户端 —— 连一个 server，列工具，调工具。
 *
 * 协议流程（照规范最小实现）：
 *   1. initialize（version + capabilities + clientInfo）
 *   2. notifications/initialized
 *   3. tools/list
 *   4. tools/call
 *
 * 设计原则：连不上就是连不上，不许假装成功。
 * 所有异常往上抛，由调用方决定「跳过这个 server」还是「整个平台别启动」。
 */
import { stdioTransport, httpTransport } from './transport.mjs';
import { info, warn, error as logError } from '../../obs/log.mjs';

const PROTOCOL_VERSION = '2025-06-18';

/**
 * 连一个 MCP server。
 * @param {object} cfg
 * @param {string} [cfg.name]     显示名
 * @param {string} [cfg.command]  stdio：可执行文件
 * @param {string[]} [cfg.args]
 * @param {object} [cfg.env]
 * @param {string} [cfg.url]      HTTP：服务地址
 */
export async function connect(cfg = {}) {
  const name = cfg.name || cfg.command || cfg.url || 'mcp';
  const tp = cfg.url ? httpTransport({ url: cfg.url, headers: cfg.headers }) : stdioTransport(cfg);

  try {
    const init = await tp.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { roots: { listChanged: false } },
      clientInfo: { name: 'xiaoyu-agent', version: '1.0.0' },
    });

    /* 规范要求客户端回一个 initialized 通知；stdio 才能发 */
    try {
      tp.send?.({ jsonrpc: '2.0', method: 'notifications/initialized' });
    } catch {
      /* HTTP 不支持通知，忽略 */
    }

    const listed = await tp.request('tools/list', {});
    const tools = (listed?.tools || []).map((t) => ({
      name: t.name,
      description: t.description || '',
      parameters: t.inputSchema || { type: 'object', properties: {} },
      /** MCP server 的原始名字，调用时要用它 */
      mcpName: t.name,
    }));

    info('mcp', 'connected', { name, tools: tools.length, protocol: init?.protocolVersion });
    return {
      name,
      serverInfo: init?.serverInfo?.name || name,
      tools,
      async call(toolName, args) {
        const r = await tp.request('tools/call', { name: toolName, arguments: args || {} });
        /* 结果是 content 数组，把文本拼起来；非文本给个占位 */
        const parts = (r?.content || []).map((c) => {
          if (c.type === 'text') return c.text;
          if (c.type === 'image') return '[图片]';
          if (c.type === 'resource') return `[资源] ${c.resource?.uri || ''}`;
          return `[${c.type}]`;
        });
        return { text: parts.join('\n') || '（没有输出）', isError: r?.isError === true };
      },
      close() {
        try {
          tp.close();
        } catch {
          /* noop */
        }
      },
    };
  } catch (e) {
    logError('mcp', 'connect_failed', { name, err: e });
    try {
      tp.close();
    } catch {
      /* noop */
    }
    throw e;
  }
}

/** 从配置文件读所有 MCP server 并连上（失败的跳过，不拖垮主流程）。 */
export async function connectAll(configs = []) {
  const out = [];
  for (const cfg of configs) {
    try {
      out.push(await connect(cfg));
    } catch (e) {
      warn('mcp', 'skip', { name: cfg?.name || '?', message: e.message });
    }
  }
  return out;
}

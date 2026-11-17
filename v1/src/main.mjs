/**
 * 进程入口 —— 可以被 Electron 直接 import，也可以 `node src/main.mjs` 单独跑。
 *
 * 端口策略（照 v0 的实用做法）：从 8787 起试，被占就 +1，最多试 4 个，
 * 成功后就钉住，界面里的地址不用改。
 */
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { config, ROOT, DATA_DIR, ensureDataDirs } from './config.mjs';
import { createApp } from './server/app.mjs';
import { info, warn, error as logError } from './obs/log.mjs';
import { VERSION } from './version.mjs';
import * as mcpStore from './store/mcp.mjs';
import { connect as mcpConnect } from './proto/mcp/client.mjs';
import { bridge } from './proto/mcp/bridge.mjs';
import * as sessions from './store/sessions.mjs';

/** UI 构建产物目录：优先 dist，退回源码目录（开发态）。 */
function pickUiDir() {
  const dist = join(ROOT, 'ui', 'dist');
  if (existsSync(join(dist, 'index.html'))) return dist;
  return join(ROOT, 'ui');
}

/**
 * 启动服务。
 * @param {object} [o]
 * @param {number} [o.port]
 * @returns {Promise<{url, port, server, close}>}
 */
export async function start(o = {}) {
  ensureDataDirs();
  const uiDir = o.uiDir || pickUiDir();
  const { server, routes } = createApp({ uiDir });

  /* ---- MCP：连外部工具（任何一个挂了都不影响启动） ---- */
  const mcpConns = [];
  if (o.mcp !== false) {
    try {
      const cfgs = await mcpStore.load();
      for (const cfg of cfgs) {
        try {
          const conn = await mcpConnect(cfg);
          bridge(conn);
          mcpConns.push(conn);
        } catch (e) {
          warn('main', 'mcp_skip', { name: cfg?.name || '?', message: e.message });
        }
      }
    } catch (e) {
      warn('main', 'mcp_config_failed', { message: e.message });
    }
  }

  const startPort = o.port || config.port;
  const maxTries = o.maxTries ?? config.portRange;

  for (let i = 0; i < maxTries; i++) {
    const port = startPort + i;
    try {
      await listen(server, port);
      /* port 传 0 时由系统分配，必须回读真实端口 */
      const actual = server.address()?.port ?? port;
      const url = `http://${config.host}:${actual}`;
      info('main', 'started', { version: VERSION, url, routes, dataDir: DATA_DIR });
      console.log(`\n  小鱼Agent v1 ${VERSION}`);
      console.log(`  ${url}`);
      console.log(`  工作区 ${config.workspace}`);
      console.log(`  路由 ${routes} 条\n`);

      /* 兜底清理：前端切走时删空会话是主路径，但程序崩过就漏了。
         启动时扫一遍，超过 24 小时的空壳全清掉。 */
      sessions
        .purgeEmpty(24 * 60 * 60 * 1000)
        .then((r) => {
          if (r.removed) info('main', 'purge_empty', { removed: r.removed });
        })
        .catch(() => {});

      return {
        url,
        port: actual,
        server,
        mcp: mcpConns,
        close: () =>
          new Promise((r) => {
            for (const c of mcpConns) {
              try {
                c.close();
              } catch {
                /* noop */
              }
            }
            server.close(() => r());
          }),
      };
    } catch (e) {
      if (e.code === 'EADDRINUSE' && i < maxTries - 1) continue;
      logError('main', 'listen_failed', { port, err: e });
      throw e;
    }
  }
  throw new Error('没有可用端口');
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onErr = (e) => {
      server.removeListener('listening', onOk);
      reject(e);
    };
    const onOk = () => {
      server.removeListener('error', onErr);
      resolve();
    };
    server.once('error', onErr);
    server.once('listening', onOk);
    server.listen(port, config.host);
  });
}

/* 直接跑：node src/main.mjs */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((e) => {
    console.error('启动失败：', e.message);
    process.exit(1);
  });
}

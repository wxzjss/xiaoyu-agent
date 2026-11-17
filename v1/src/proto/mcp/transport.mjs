/**
 * MCP transport —— stdio（本机子进程）与 streamable HTTP（远程）两种。
 *
 * 只用最必要的部分：JSON-RPC over newline（stdio）/ over POST（HTTP）。
 * 不实现 resources / prompts / sampling —— 那些等真用到再说，别提前抽象。
 */
import { spawn } from 'node:child_process';

/**
 * stdio 传输：起一个 MCP server 子进程，按行收发 JSON-RPC。
 */
export function stdioTransport({ command, args = [], env = {}, cwd } = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let buf = '';
  const waiters = new Map(); // id → {resolve, reject}
  const listeners = new Set();
  let nextId = 1;
  let closed = false;

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && waiters.has(msg.id)) {
        const w = waiters.get(msg.id);
        waiters.delete(msg.id);
        if (msg.error) w.reject(new Error(msg.error.message || 'MCP 错误'));
        else w.resolve(msg.result);
      } else {
        for (const fn of listeners) fn(msg);
      }
    }
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => {
    /* 子进程的 stderr 不能丢，但也不能吵 —— 交给调用方挂日志 */
    for (const fn of listeners) fn({ method: '$stderr', params: { text: String(d) } });
  });

  child.on('exit', (code) => {
    closed = true;
    for (const [, w] of waiters) w.reject(new Error('MCP 进程退出（code ' + code + '）'));
    waiters.clear();
  });

  function send(payload) {
    if (closed) throw new Error('MCP 连接已关闭');
    child.stdin.write(JSON.stringify(payload) + '\n');
  }

  return {
    kind: 'stdio',
    send,
    onMessage(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(id);
          reject(new Error(`MCP 请求超时：${method}`));
        }, 30000);
        waiters.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        try {
          send({ jsonrpc: '2.0', id, method, params });
        } catch (e) {
          waiters.delete(id);
          clearTimeout(timer);
          reject(e);
        }
      });
    },
    close() {
      closed = true;
      try {
        child.kill();
      } catch {
        /* noop */
      }
    },
    get alive() {
      return !closed;
    },
  };
}

/**
 * streamable HTTP 传输：每次请求 POST，响应可能是 JSON，也可能是 SSE。
 */
export function httpTransport({ url, headers = {} } = {}) {
  let nextId = 1;
  let sessionId = '';

  return {
    kind: 'http',
    async request(method, params) {
      const id = nextId++;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(30000),
      });

      const sid = res.headers.get('mcp-session-id');
      if (sid) sessionId = sid;

      if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);

      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/event-stream')) {
        /* 从 SSE 里挑出 id 对得上的那条 */
        const text = await res.text();
        for (const line of text.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try {
            const msg = JSON.parse(line.slice(5).trim());
            if (msg.id === id) {
              if (msg.error) throw new Error(msg.error.message || 'MCP 错误');
              return msg.result;
            }
          } catch {
            /* 继续找 */
          }
        }
        throw new Error('MCP SSE 里没找到对应响应');
      }

      const msg = await res.json();
      if (msg.error) throw new Error(msg.error.message || 'MCP 错误');
      return msg.result;
    },
    send() {
      throw new Error('HTTP 传输不支持单向 send');
    },
    onMessage() {
      return () => {};
    },
    close() {},
    get alive() {
      return true;
    },
  };
}

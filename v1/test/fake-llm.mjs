/**
 * 假 LLM —— 测试的地基。
 *
 * 起一个 OpenAI 兼容的 /chat/completions，按脚本吐 SSE。
 * 没有它，所有 Agent 测试都得真花钱、真联网、真不确定。
 */
import { createServer } from 'node:http';

/**
 * @param {object} o
 * @param {Array<{text?:string, toolCalls?:Array<{id?:string,name:string,args:object}>, usage?:object}>} o.script
 *        每次请求按顺序取一条；用完了就一直用最后一条。
 */
export function createFakeLLM({ script = [], delayMs = 0 } = {}) {
  let cursor = 0;
  const requests = [];

  const server = createServer(async (req, res) => {
    if (!req.url.includes('/chat/completions')) {
      res.writeHead(404).end('not found');
      return;
    }
    let raw = '';
    for await (const c of req) raw += c;
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      /* noop */
    }
    requests.push(body);

    const step = script[Math.min(cursor, script.length - 1)] || { text: '（空）' };
    cursor++;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));

    /* 文本：按 4 字一片发，模拟真实的流式分片 */
    if (step.text) {
      res.write(': hi\n\n');
      const chars = [...step.text];
      for (let i = 0; i < chars.length; i += 4) {
        send({ choices: [{ index: 0, delta: { content: chars.slice(i, i + 4).join('') } }] });
        if (delayMs) await new Promise((r) => setTimeout(r, 1));
      }
    }

    /* 工具调用：先给 id + name，再分批给 arguments */
    if (step.toolCalls?.length) {
      step.toolCalls.forEach((tc, i) => {
        send({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [{ index: i, id: tc.id || `call_${i}`, type: 'function', function: { name: tc.name, arguments: '' } }],
              },
            },
          ],
        });
      });
      step.toolCalls.forEach((tc, i) => {
        const json = JSON.stringify(tc.args || {});
        const half = Math.ceil(json.length / 2);
        send({
          choices: [{ index: 0, delta: { tool_calls: [{ index: i, function: { arguments: json.slice(0, half) } }] } }],
        });
        send({
          choices: [{ index: 0, delta: { tool_calls: [{ index: i, function: { arguments: json.slice(half) } }] } }],
        });
      });
    }

    send({ choices: [{ index: 0, delta: {}, finish_reason: step.toolCalls?.length ? 'tool_calls' : 'stop' }] });
    if (step.usage !== null) {
      send({
        choices: [],
        usage: step.usage || { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });

  return {
    server,
    requests,
    get callCount() {
      return cursor;
    },
    listen(port = 0) {
      return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
          const p = server.address().port;
          resolve({ url: `http://127.0.0.1:${p}`, port: p });
        });
      });
    },
    close() {
      return new Promise((r) => server.close(() => r()));
    },
  };
}

/**
 * OpenAI 兼容 provider —— /chat/completions 流式。
 *
 * 覆盖：OpenAI 官方、DeepSeek、Moonshot、MiniMax、通义、硅基流动、
 * 本地 vLLM / Ollama / LM Studio —— 只要说 /v1/chat/completions 就能用。
 */
import { sseJson } from '../sse.mjs';
import { withRetry, makeAbort, retryAfterMs } from '../retry.mjs';

/**
 * 组装请求体。导出是为了能单测（不联网也能验结构）。
 *
 * `reasoning` 是思考档位翻译过来的字段，形如 { reasoning_effort: 'high' }。
 * 注意：调用方在「关」档时**不会传这个** —— 见 core/thinking.mjs 的铁律 1。
 */
export function buildBody({ model, messages, tools, temperature, maxTokens, reasoning }) {
  const body = {
    model,
    messages: normalizeMessages(messages),
    stream: true,
    stream_options: { include_usage: true },
  };
  if (tools?.length) {
    body.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } },
    }));
    body.tool_choice = 'auto';
  }
  if (typeof temperature === 'number') body.temperature = temperature;
  if (typeof maxTokens === 'number') body.max_tokens = maxTokens;
  /* 思考档位：只有调用方明确给了才加，绝不给默认值 */
  if (reasoning && typeof reasoning === 'object') {
    Object.assign(body, reasoning);
  }
  return body;
}

/**
 * 对齐消息格式。主要做两件事：
 *   1. 把 tool 结果里的数组形态内容（图片）压成文本 —— 兼容性最好
 *   2. 丢掉空消息，避免上游 400
 */
export function normalizeMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    if (!m || !m.role) continue;
    const content = typeof m.content === 'string' ? m.content : stringifyContent(m.content);
    if (m.role === 'assistant' && m.tool_calls?.length) {
      out.push({ role: 'assistant', content: content || null, tool_calls: m.tool_calls });
      continue;
    }
    if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.tool_call_id, content: content || '' });
      continue;
    }
    if (!content && m.role !== 'assistant') continue;
    out.push({ role: m.role, content });
  }
  return out;
}

function stringifyContent(c) {
  if (Array.isArray(c)) {
    return c
      .map((p) => (typeof p === 'string' ? p : p?.text || (p?.type === 'image_url' ? '[图片]' : '')))
      .filter(Boolean)
      .join('\n');
  }
  return c == null ? '' : String(c);
}

/**
 * 发起流式请求。
 * @returns {Promise<{text, toolCalls, usage, finishReason}>}
 */
export async function stream(opts) {
  const { baseURL, apiKey, model, messages, tools, signal, onDelta, onUsage, onRequest, temperature, maxTokens, reasoning, fetchImpl } = opts;
  const f = fetchImpl || globalThis.fetch;
  const url = String(baseURL || '').replace(/\/+$/, '') + '/chat/completions';
  const body = buildBody({ model, messages, tools, temperature, maxTokens, reasoning });

  return withRetry(
    async () => {
      const res = await f(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const err = await makeHttpError(res);
        throw err;
      }

      onRequest?.({ provider: 'openai', model, url, bytes: JSON.stringify(body).length });

      let text = '';
      /** @type {Map<number, {id, name, args}>} */
      const calls = new Map();
      let usage = null;
      let finishReason = '';

      for await (const evt of sseJson(res.body)) {
        const choice = evt.choices?.[0];
        if (evt.usage) {
          usage = {
            input: evt.usage.prompt_tokens ?? 0,
            output: evt.usage.completion_tokens ?? 0,
            total: evt.usage.total_tokens ?? 0,
          };
          onUsage?.(usage);
        }
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const d = choice.delta;
        if (!d) continue;
        if (d.content) {
          text += d.content;
          onDelta?.(d.content);
        }
        if (Array.isArray(d.tool_calls)) {
          for (const tc of d.tool_calls) {
            const idx = tc.index ?? 0;
            const cur = calls.get(idx) || { id: '', name: '', args: '' };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.args += tc.function.arguments;
            calls.set(idx, cur);
          }
        }
      }

      if (signal?.aborted) throw makeAbort();

      const toolCalls = [...calls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([idx, c]) => ({
          id: c.id || `call_${idx}_${Math.random().toString(36).slice(2, 8)}`,
          name: c.name,
          arguments: safeJson(c.args),
        }))
        .filter((c) => c.name);

      return { text, toolCalls, usage: usage || { input: 0, output: 0, total: 0 }, finishReason };
    },
    { attempts: 4, signal, onRetry: opts.onRetry }
  );
}

async function makeHttpError(res) {
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 600);
  } catch {
    /* noop */
  }
  const e = new Error(`上游 ${res.status}${detail ? '：' + detail : ''}`);
  e.status = res.status;
  e.retryable = res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500;
  e.retryAfter = retryAfterMs(res.headers);
  return e;
}

function safeJson(s) {
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    return { __raw: s };
  }
}

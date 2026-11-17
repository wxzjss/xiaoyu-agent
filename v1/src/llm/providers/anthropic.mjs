/**
 * Anthropic provider —— /v1/messages 流式。
 *
 * 协议差异（这是 v0 完全没接的原因）：
 *   · system 是顶层字段，不能混在 messages 里
 *   · 工具结果是 role:user 里的 tool_result block，不是 role:tool
 *   · 工具调用是 content block 里的 tool_use，参数是流式 JSON 片段
 *   · thinking / text / tool_use 三类 block，要按 index 累积
 */
import { sseJson } from '../sse.mjs';
import { withRetry, makeAbort, retryAfterMs } from '../retry.mjs';

const DEFAULT_VERSION = '2023-06-01';

/** 把 OpenAI 风格的 messages 翻译成 Anthropic 的 system + messages。 */
export function convertMessages(messages) {
  const systemParts = [];
  const out = [];

  for (const m of messages || []) {
    if (!m || !m.role) continue;

    if (m.role === 'system') {
      systemParts.push(typeof m.content === 'string' ? m.content : stringify(m.content));
      continue;
    }

    if (m.role === 'tool') {
      /* 工具结果必须挂在 user 上，且必须是 tool_result block */
      const block = {
        type: 'tool_result',
        tool_use_id: m.tool_call_id,
        content: typeof m.content === 'string' ? m.content : stringify(m.content),
      };
      const last = out[out.length - 1];
      if (last && last.role === 'user' && Array.isArray(last.content)) last.content.push(block);
      else out.push({ role: 'user', content: [block] });
      continue;
    }

    if (m.role === 'assistant' && m.tool_calls?.length) {
      const blocks = [];
      const text = typeof m.content === 'string' ? m.content : stringify(m.content);
      if (text) blocks.push({ type: 'text', text });
      for (const tc of m.tool_calls) {
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.function?.name || tc.name, input: parseArgs(tc.function?.arguments ?? tc.arguments) });
      }
      out.push({ role: 'assistant', content: blocks });
      continue;
    }

    out.push({ role: m.role, content: typeof m.content === 'string' ? m.content : stringify(m.content) });
  }

  /* Anthropic 要求 user / assistant 交替，连续同角色要合并 */
  const merged = [];
  for (const m of out) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) {
      const a = Array.isArray(last.content) ? last.content : [{ type: 'text', text: last.content }];
      const b = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
      last.content = [...a, ...b];
    } else {
      merged.push({ ...m });
    }
  }

  return { system: systemParts.join('\n\n'), messages: merged };
}

function stringify(c) {
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p?.text || '')).filter(Boolean).join('\n');
  return c == null ? '' : String(c);
}

function parseArgs(v) {
  if (!v) return {};
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return { __raw: String(v) };
  }
}

export function buildBody({ model, messages, tools, temperature, maxTokens, system, reasoning }) {
  const conv = convertMessages(messages);
  const body = {
    model,
    max_tokens: maxTokens || 8192,
    messages: conv.messages,
    stream: true,
  };
  const sys = [system, conv.system].filter(Boolean).join('\n\n');
  if (sys) body.system = sys;
  if (tools?.length) {
    body.tools = tools.map((t) => ({
      name: t.name,
      description: t.description || '',
      input_schema: t.parameters || { type: 'object', properties: {} },
    }));
  }
  if (typeof temperature === 'number') body.temperature = temperature;
  /* 思考档位：Anthropic 用 thinking.budget_tokens，且必须小于 max_tokens */
  if (reasoning && reasoning.type === 'enabled') {
    const budget = Math.min(reasoning.budget_tokens || 4096, (maxTokens || 8192) - 1024);
    if (budget >= 1024) body.thinking = { type: 'enabled', budget_tokens: budget };
  }
  return body;
}

export async function stream(opts) {
  const { baseURL, apiKey, model, messages, tools, signal, onDelta, onUsage, onRequest, temperature, maxTokens, system, reasoning, fetchImpl } = opts;
  const f = fetchImpl || globalThis.fetch;
  const root = String(baseURL || 'https://api.anthropic.com').replace(/\/+$/, '');
  /* 允许用户填 https://api.anthropic.com 或 https://api.anthropic.com/v1 */
  const url = /\/v1$/.test(root) ? root + '/messages' : root + '/v1/messages';
  const body = buildBody({ model, messages, tools, temperature, maxTokens, system, reasoning });

  return withRetry(
    async () => {
      const res = await f(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey || '',
          'anthropic-version': DEFAULT_VERSION,
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) throw await makeHttpError(res);
      onRequest?.({ provider: 'anthropic', model, url, bytes: JSON.stringify(body).length });

      let text = '';
      /** index → { id, name, json } */
      const blocks = new Map();
      let usage = { input: 0, output: 0, total: 0 };
      let stopReason = '';

      for await (const evt of sseJson(res.body)) {
        switch (evt.type) {
          case 'message_start': {
            const u = evt.message?.usage;
            if (u) {
              usage.input = u.input_tokens ?? 0;
              usage.output = u.output_tokens ?? 0;
              usage.total = usage.input + usage.output;
            }
            break;
          }
          case 'content_block_start': {
            const b = evt.content_block;
            if (b?.type === 'tool_use') {
              blocks.set(evt.index, { id: b.id, name: b.name, json: '' });
            }
            break;
          }
          case 'content_block_delta': {
            const d = evt.delta;
            if (d?.type === 'text_delta' && d.text) {
              text += d.text;
              onDelta?.(d.text);
            } else if (d?.type === 'input_json_delta' && d.partial_json != null) {
              const cur = blocks.get(evt.index);
              if (cur) cur.json += d.partial_json;
            }
            break;
          }
          case 'message_delta': {
            if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
            if (evt.usage) {
              usage.output = evt.usage.output_tokens ?? usage.output;
              usage.total = usage.input + usage.output;
              onUsage?.(usage);
            }
            break;
          }
          case 'error': {
            const e = new Error('Anthropic 流内错误：' + (evt.error?.message || '未知'));
            e.retryable = evt.error?.type === 'overloaded_error';
            throw e;
          }
          default:
            break;
        }
      }

      if (signal?.aborted) throw makeAbort();

      const toolCalls = [...blocks.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([i, b]) => ({ id: b.id || `toolu_${i}`, name: b.name, arguments: parseArgs(b.json) }))
        .filter((c) => c.name);

      return { text, toolCalls, usage, finishReason: stopReason };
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
  e.retryable = res.status === 429 || res.status >= 500;
  e.retryAfter = retryAfterMs(res.headers);
  return e;
}

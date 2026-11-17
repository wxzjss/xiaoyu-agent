/**
 * Gemini provider —— streamGenerateContent 流式。
 *
 * 协议差异：
 *   · 角色只有 user / model，没有 system（system 走 systemInstruction）
 *   · 工具调用是 parts[].functionCall，没有 id
 *   · 工具结果要 functionResponse，且必须带 name（得从历史里回查）
 *   · key 走 query 参数或 x-goog-api-key 头，不走 Bearer
 */
import { sseJson } from '../sse.mjs';
import { withRetry, makeAbort, retryAfterMs } from '../retry.mjs';

/** 把 OpenAI 风格消息翻译成 Gemini 的 contents。 */
export function convertMessages(messages) {
  const sysParts = [];
  const contents = [];
  /** tool_call_id → 函数名，供 functionResponse 回查 */
  const id2name = new Map();

  for (const m of messages || []) {
    if (!m || !m.role) continue;

    if (m.role === 'system') {
      sysParts.push(textOf(m.content));
      continue;
    }

    if (m.role === 'assistant') {
      const parts = [];
      const t = textOf(m.content);
      if (t) parts.push({ text: t });
      for (const tc of m.tool_calls || []) {
        const name = tc.function?.name || tc.name;
        const id = tc.id || name;
        id2name.set(id, name);
        parts.push({ functionCall: { name, args: parseArgs(tc.function?.arguments ?? tc.arguments) } });
      }
      if (parts.length) contents.push({ role: 'model', parts });
      continue;
    }

    if (m.role === 'tool') {
      const name = id2name.get(m.tool_call_id) || m.name || 'tool';
      const part = {
        functionResponse: {
          name,
          response: { result: textOf(m.content).slice(0, 20000) },
        },
      };
      const last = contents[contents.length - 1];
      if (last && last.role === 'user') last.parts.push(part);
      else contents.push({ role: 'user', parts: [part] });
      continue;
    }

    contents.push({ role: 'user', parts: [{ text: textOf(m.content) }] });
  }

  return { systemInstruction: sysParts.length ? { parts: [{ text: sysParts.join('\n\n') }] } : undefined, contents };
}

function textOf(c) {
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

export function buildBody({ messages, tools, temperature, maxTokens, reasoning }) {
  const conv = convertMessages(messages);
  const body = { contents: conv.contents };
  if (conv.systemInstruction) body.systemInstruction = conv.systemInstruction;
  if (tools?.length) {
    body.tools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description || '',
          parameters: sanitizeSchema(t.parameters || { type: 'object', properties: {} }),
        })),
      },
    ];
  }
  const gen = {};
  if (typeof temperature === 'number') gen.temperature = temperature;
  if (typeof maxTokens === 'number') gen.maxOutputTokens = maxTokens;
  /* 思考档位：Gemini 用 thinkingConfig.thinkingBudget */
  if (reasoning && typeof reasoning.thinkingBudget === 'number') {
    gen.thinkingConfig = { thinkingBudget: reasoning.thinkingBudget };
  }
  if (Object.keys(gen).length) body.generationConfig = gen;
  return body;
}

/** Gemini 不认 $schema / additionalProperties 之类的字段，剔掉。 */
function sanitizeSchema(s) {
  if (!s || typeof s !== 'object') return { type: 'object', properties: {} };
  const clone = JSON.parse(JSON.stringify(s));
  const drop = ['$schema', 'additionalProperties', '$id', 'title', 'default', 'examples'];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const k of drop) delete o[k];
    for (const v of Object.values(o)) {
      if (v && typeof v === 'object') walk(v);
    }
  };
  walk(clone);
  return clone;
}

export async function stream(opts) {
  const { baseURL, apiKey, model, messages, tools, signal, onDelta, onUsage, onRequest, temperature, maxTokens, reasoning, fetchImpl } = opts;
  const f = fetchImpl || globalThis.fetch;
  const root = String(baseURL || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const url = `${root}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const body = buildBody({ messages, tools, temperature, maxTokens, reasoning });

  return withRetry(
    async () => {
      const res = await f(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey || '',
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) throw await makeHttpError(res);
      onRequest?.({ provider: 'gemini', model, url, bytes: JSON.stringify(body).length });

      let text = '';
      const calls = [];
      let usage = { input: 0, output: 0, total: 0 };

      for await (const evt of sseJson(res.body)) {
        if (evt.usageMetadata) {
          usage = {
            input: evt.usageMetadata.promptTokenCount ?? 0,
            output: evt.usageMetadata.candidatesTokenCount ?? 0,
            total: evt.usageMetadata.totalTokenCount ?? 0,
          };
          onUsage?.(usage);
        }
        const cand = evt.candidates?.[0];
        if (!cand) continue;
        for (const part of cand.content?.parts || []) {
          if (part.text) {
            text += part.text;
            onDelta?.(part.text);
          }
          if (part.functionCall) {
            calls.push({
              id: `call_${calls.length}_${Math.random().toString(36).slice(2, 6)}`,
              name: part.functionCall.name,
              arguments: part.functionCall.args || {},
            });
          }
        }
        if (cand.finishReason) var finishReason = cand.finishReason;
      }

      if (signal?.aborted) throw makeAbort();

      return { text, toolCalls: calls.filter((c) => c.name), usage, finishReason: finishReason || '' };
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

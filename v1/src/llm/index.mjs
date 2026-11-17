/**
 * LLM 路由层 —— 上层只认这一个入口，不认品牌。
 *
 * 契约：
 *   stream({ endpoint, messages, tools, ... }) → { text, toolCalls, usage }
 *
 * 上层（core/loop.mjs）永远不知道底下是 OpenAI 还是 Anthropic。
 * 加新 provider 只改这个文件和 providers/ 目录。
 */
import * as openai from './providers/openai.mjs';
import * as anthropic from './providers/anthropic.mjs';
import * as gemini from './providers/gemini.mjs';
import { info, error as logError } from '../obs/log.mjs';

const REGISTRY = { openai, anthropic, gemini };

/** 支持的 provider 列表（给界面下拉用）。 */
export function listProviders() {
  return Object.keys(REGISTRY);
}

/** 从 baseURL 猜 provider —— 用户只填地址时也能用。 */
export function guessProvider(baseURL = '') {
  const u = String(baseURL).toLowerCase();
  if (u.includes('anthropic')) return 'anthropic';
  if (u.includes('generativelanguage') || u.includes('gemini')) return 'gemini';
  return 'openai';
}

/**
 * 非流式调用：把流的文本收完一次性返回。
 *
 * 为什么不做真正的非流式请求：三个 provider 各写一遍非流式分支，
 * 和流式的字段处理会分叉，以后改一处忘一处。
 * 收完流只多花一点点流量，换来「只有一条代码路径」。
 *
 * @returns {Promise<{text:string, usage?:object}>}
 */
export async function complete(opts) {
  let text = '';
  let usage;
  const out = await stream({
    ...opts,
    onDelta: (d) => {
      text += d;
      opts.onDelta?.(d);
    },
    onUsage: (u) => {
      usage = u;
      opts.onUsage?.(u);
    },
  });
  return { text: text || out.text || '', usage: usage || out.usage, toolCalls: out.toolCalls };
}

/**
 * @param {object} opts
 * @param {object} opts.endpoint   { provider, baseURL, apiKey, model }
 * @param {Array}  opts.messages
 * @param {Array}  [opts.tools]
 * @param {AbortSignal} [opts.signal]
 * @param {Function} [opts.onDelta]
 * @param {Function} [opts.onUsage]
 */
export async function stream(opts) {
  const ep = opts.endpoint || {};
  const provider = ep.provider && REGISTRY[ep.provider] ? ep.provider : guessProvider(ep.baseURL);
  const impl = REGISTRY[provider];
  if (!impl) throw new Error(`不认识的 provider：${provider}`);

  const started = Date.now();
  info('llm', 'request', { provider, model: ep.model, msgs: (opts.messages || []).length, tools: (opts.tools || []).length });

  try {
    const out = await impl.stream({ ...opts, ...ep, provider });
    info('llm', 'done', {
      provider,
      model: ep.model,
      ms: Date.now() - started,
      chars: out.text?.length || 0,
      toolCalls: out.toolCalls?.length || 0,
      usage: out.usage,
    });
    return { ...out, provider };
  } catch (e) {
    logError('llm', 'failed', { provider, model: ep.model, ms: Date.now() - started, err: e });
    throw e;
  }
}

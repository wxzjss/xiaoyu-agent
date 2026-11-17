/**
 * Agent 循环 —— 想 → 做 → 看 → 再想。
 *
 * 设计约束（每一条都对应 v0 踩过的坑）：
 *   1. 状态全部走 turnState，模块顶层零 let（v0 并发串会话）
 *   2. 每次工具调用都记 trace（v0 出事只能翻聊天记录）
 *   3. 工具输出有单条 + 整轮双闸（v0 只挡单条，30 条合规输出照样顶爆）
 *   4. 中断可随时生效（v0 的 abort 要等一轮跑完）
 *   5. 循环上限可配，默认不限但会在 trace 里记账
 */
import { stream as llmStream } from '../llm/index.mjs';
import { buildSystemPrompt, estimateMessages } from './context.mjs';
import { compressMessages, squeezeToolOutput } from './compress.mjs';
import { createTurnState, addUsage } from './turn-state.mjs';
import { dispatch } from '../tools/index.mjs';
import { createTrace, newTurnId } from '../obs/trace.mjs';
import { info, warn } from '../obs/log.mjs';
import { EV, STOP } from './events.mjs';
import { config } from '../config.mjs';
import { resolve as resolveThinking, paramsFor, degrade, labelOf, isThinkingUnsupported } from './thinking.mjs';

/**
 * 跑一轮对话。
 *
 * @param {object} o
 * @param {string} o.sessionId
 * @param {Array}  o.messages        历史（含本轮用户消息）
 * @param {object} o.endpoint        { provider, baseURL, apiKey, model }
 * @param {Array}  [o.tools]         工具规格
 * @param {Array}  [o.enabledTools]  启用的工具名（null = 全开）
 * @param {Function} [o.emit]        事件回调 (event, payload) => void
 * @param {Function} [o.askFn]       审批询问 (req) => Promise<boolean>
 * @param {AbortSignal} [o.signal]
 * @param {string} [o.turnId]
 * @returns {Promise<{text, toolCalls, usage, rounds, stopReason, turnId, messages}>}
 */
export async function runTurn(o) {
  const turnId = o.turnId || newTurnId();
  const state = createTurnState({ sessionId: o.sessionId, turnId, endpoint: o.endpoint });
  const trace = createTrace(turnId, {
    session: o.sessionId,
    model: o.endpoint?.model,
    provider: o.endpoint?.provider,
    msgs: o.messages?.length || 0,
  });

  const emit = typeof o.emit === 'function' ? o.emit : () => {};
  const messages = [...(o.messages || [])];

  /* 工具上下文：一次创建，往下传，不共享全局 */
  state.toolCtx = {
    sessionId: state.sessionId,
    turnId,
    trace,
    askFn: o.askFn,
    signal: o.signal,
    approvalTimeout: o.approvalTimeout,
    /* 本轮审批记忆：同类命令问过一次就不再问，避免连等超时 */
    approvalMemo: new Map(),
  };

  let fullText = '';
  let stopReason = STOP.DONE;
  let round = 0;
  /* 自动档要用的两个信号：最后一条用户消息、上一轮工具调用次数 */
  const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.content || '';

  info('core.loop', 'turn.start', { turnId, session: state.sessionId, msgs: messages.length });
  emit(EV.TURN_START, { turnId, sessionId: state.sessionId });
  trace.step('turn.start', { session: state.sessionId, msgs: messages.length });

  try {
    const system = await buildSystemPrompt({
      sessionId: state.sessionId,
      tools: o.tools || [],
      agentId: o.agentId || '',
      type: o.type || 'work',
    });

    for (;;) {
      if (o.signal?.aborted) {
        stopReason = STOP.ABORTED;
        break;
      }
      if (config.maxRounds > 0 && round >= config.maxRounds) {
        stopReason = STOP.MAX_ROUNDS;
        warn('core.loop', 'max_rounds', { turnId, rounds: round });
        break;
      }
      round++;
      state.round = round;

      /* ---- 1. 上下文压缩 ---- */
      const packed = compressMessages(messages, { limit: config.contextLimit, keep: config.contextKeep });
      if (packed.dropped > 0) {
        emit(EV.COMPRESS, { before: packed.before, after: packed.after, dropped: packed.dropped });
        trace.step('context.compress', { before: packed.before, after: packed.after, dropped: packed.dropped });
      }

      const outbound = [{ role: 'system', content: system }, ...packed.messages];
      trace.step('llm.request', {
        round,
        estTokens: estimateMessages(outbound),
        provider: state.endpoint?.provider,
        model: state.endpoint?.model,
      });

      /* ---- 2. 调模型 ---- */
      const resolved = resolveThinking(o.thinking, {
        text: lastUserText,
        historyLen: messages.length,
        lastToolCalls: state.toolCalls || 0,
      });
      const gen = paramsFor(resolved, state.endpoint, { noReasoning: isNoReasoning(state.endpoint) });

      if (round === 0) {
        emit(EV.NOTICE, { level: 'info', message: `思考档位：${labelOf(o.thinking)}${o.thinking === 'auto' ? ` → ${labelOf(resolved)}` : ''}` });
        trace.step('thinking', { set: o.thinking, resolved });
      }

      const res = await callWithThinkingFallback({
        endpoint: state.endpoint,
        messages: outbound,
        tools: o.tools || [],
        gen,
        level: resolved,
        signal: o.signal,
        trace,
        emit,
        onDelta: (d) => {
          fullText += d;
          emit(EV.DELTA, { text: d });
        },
        onUsage: (u) => {
          addUsage(state, u);
          emit(EV.USAGE, u);
          trace.step('llm.usage', u);
        },
        onRequest: (r) => trace.step('llm.request.sent', r),
        onRetry: ({ attempt, wait, err }) => {
          warn('core.loop', 'llm.retry', { turnId, attempt, wait, err });
          trace.step('llm.retry', { attempt, wait, message: err?.message });
          emit(EV.NOTICE, { level: 'warn', message: `上游不稳，${Math.round(wait / 1000)} 秒后重试（第 ${attempt} 次）` });
        },
      });

      trace.step('llm.response', {
        round,
        chars: res.text?.length || 0,
        toolCalls: res.toolCalls?.length || 0,
        finishReason: res.finishReason,
      });

      /* ---- 3. 没有工具调用：这一轮结束 ---- */
      if (!res.toolCalls?.length) {
        if (res.text) messages.push({ role: 'assistant', content: res.text });
        break;
      }

      /* ---- 4. 有工具调用：记进 assistant 消息，逐个执行 ---- */
      messages.push({
        role: 'assistant',
        content: res.text || null,
        tool_calls: res.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {}) },
        })),
      });

      for (const tc of res.toolCalls) {
        if (o.signal?.aborted) {
          stopReason = STOP.ABORTED;
          break;
        }
        state.toolCalls++;
        emit(EV.TOOL_CALL, { id: tc.id, name: tc.name, args: tc.arguments });
        trace.step('tool.call', { id: tc.id, name: tc.name, args: safeArgs(tc.arguments) });

        const result = await dispatch({
          name: tc.name,
          args: tc.arguments || {},
          ctx: state.toolCtx,
        });

        /* 整轮预算闸 */
        state.toolChars += result.text?.length || 0;
        const text = squeezeToolOutput(result.text, { turnChars: state.toolChars });
        if (text.length !== (result.text || '').length) {
          trace.step('tool.squeezed', { name: tc.name, from: result.text.length, to: text.length });
        }

        emit(EV.TOOL_RESULT, {
          id: tc.id,
          name: tc.name,
          ok: !result.isError,
          blocked: result.blocked === true,
          chars: text.length,
          ms: result.ms,
          /* 她发出来的文件：前端渲染成下载卡片 */
          outbox: result.outbox,
          /* 预览要给前端：不然流式阶段点开卡片是空的，看起来像「展不开」 */
          preview: text.length > 8000 ? text.slice(0, 8000) + `\n…[还有 ${text.length - 8000} 字，会话结束后完整可见]` : text,
        });
        trace.step('tool.result', {
          id: tc.id,
          name: tc.name,
          ok: !result.isError,
          blocked: result.blocked === true,
          chars: text.length,
          ms: result.ms,
        });

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.name,
          content: text,
        });
      }

      if (stopReason === STOP.ABORTED) break;
    }
  } catch (e) {
    stopReason = STOP.ERROR;
    warn('core.loop', 'turn.error', { turnId, err: e });
    trace.step('turn.error', { message: e.message, name: e.name });
    emit(EV.TURN_ERROR, { message: e.message || String(e) });
    trace.close({ stopReason, ms: Date.now() - state.startedAt });
    throw e;
  }

  trace.step('turn.end', {
    stopReason,
    rounds: round,
    chars: fullText.length,
    usage: state.usage,
    ms: Date.now() - state.startedAt,
  });
  trace.close({ stopReason });
  info('core.loop', 'turn.end', { turnId, stopReason, rounds: round, usage: state.usage });

  emit(EV.TURN_END, { turnId, stopReason, rounds: round, usage: state.usage });

  return {
    turnId,
    text: fullText,
    toolCalls: state.toolCalls,
    usage: state.usage,
    rounds: round,
    stopReason,
    messages,
  };
}

function safeArgs(a) {
  try {
    const s = JSON.stringify(a || {});
    return s.length > 500 ? s.slice(0, 500) + '…' : s;
  } catch {
    return '[不可序列化]';
  }
}

/* ────────────────── 思考档位的降级链 ────────────────── */

/**
 * 已知「不认思考字段」的端点集合。
 * 试失败一次就记进来，以后对它一个思考字段都不发 —— 省一次 400 往返。
 */
const NO_REASONING = new Set();

function endpointKey(ep) {
  if (!ep) return '';
  try {
    return new URL(ep.baseURL || '').host + '/' + (ep.model || '');
  } catch {
    return (ep.baseURL || '') + '/' + (ep.model || '');
  }
}

export function isNoReasoning(ep) {
  return NO_REASONING.has(endpointKey(ep));
}

/**
 * 带降级的调用。
 *
 * 为什么要这个：xhigh / max 不是 OpenAI 官方值，遇到不认的网关直接 400。
 * 不能把 400 甩给用户，要自己往下降一档重试。
 * 降到最低还不行，就认定这个模型不吃思考字段，永久记下来。
 */
async function callWithThinkingFallback({ endpoint, gen, level, trace, emit, ...rest }) {
  let cur = gen;
  let curLevel = level;
  let attempts = 0;

  for (;;) {
    attempts++;
    try {
      return await llmStream({ endpoint, ...rest, maxTokens: cur.maxTokens, temperature: cur.temperature, reasoning: cur.reasoning });
    } catch (e) {
      /* 只处理「思考字段不被认」这一类，别的错误原样抛出 */
      const canRetry = isThinkingUnsupported(e) && attempts < 6;
      if (!canRetry) throw e;

      const next = degrade(curLevel);
      if (!next) {
        /* 已经降到「关」还报错 → 这个模型根本不支持，永久记住 */
        NO_REASONING.add(endpointKey(endpoint));
        trace.step('thinking.no_reasoning', { endpoint: endpointKey(endpoint), message: e.message });
        emit(EV.NOTICE, { level: 'warn', message: '这个模型不认思考参数，以后不再发送' });
        curLevel = 'off';
        cur = paramsFor('off', endpoint, {});
        continue;
      }

      trace.step('thinking.degrade', { from: curLevel, to: next, message: e.message });
      emit(EV.NOTICE, { level: 'warn', message: `这个模型不认「${labelOf(curLevel)}」档，自动降到「${labelOf(next)}」` });
      curLevel = next;
      cur = paramsFor(next, endpoint, {});
    }
  }
}

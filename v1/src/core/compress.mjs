/**
 * 压缩管线 —— 单一入口，不再有五个模块叠罗汉。
 *
 * 策略（按代价从低到高，逐级启用）：
 *   1. 折叠工具结果：把旧的工具输出换成「一句话结论 + 字数」
 *   2. 折叠陈旧对话：把很早的 user/assistant 对压成摘要行
 *   3. 保留最近 N token 原样
 *
 * 关键取舍：**不调模型做摘要**。
 *   v0 试过让模型自己压，结果是一压就丢信息、而且要多花一次调用。
 *   这里用确定性规则压，压掉了什么、剩了什么，都能算出来。
 */
import { config } from '../config.mjs';
import { estimateMessages, estimateTokens } from './context.mjs';

/**
 * 压缩消息数组。
 * @param {Array} messages 原消息（会被复制，不改原数组）
 * @param {object} opts
 * @returns {{messages:Array, before:number, after:number, dropped:number}}
 */
export function compressMessages(messages, opts = {}) {
  const limit = opts.limit ?? config.contextLimit;
  const keep = opts.keep ?? config.contextKeep;
  const src = [...(messages || [])];
  const before = estimateMessages(src);

  if (!limit || before <= limit) {
    return { messages: src, before, after: before, dropped: 0 };
  }

  /* 1. 从尾部往前数，先圈出「必须原样保留」的尾巴 */
  const keepFrom = findKeepStart(src, keep);

  /* 2. 尾巴之前的部分做折叠 */
  const head = src.slice(0, keepFrom);
  const tail = src.slice(keepFrom);

  const folded = foldHead(head);

  const out = [...folded, ...tail];
  const after = estimateMessages(out);

  return { messages: out, before, after, dropped: head.length - folded.length };
}

/** 从尾部往前累加，直到凑够 keep token。返回起点下标。 */
function findKeepStart(messages, keepTokens) {
  let acc = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    acc += estimateTokens(messages[i].content) + 4;
    if (acc >= keepTokens) return Math.max(0, i);
  }
  return 0;
}

/**
 * 折叠前半段：
 *   · 工具消息 → 一行「[工具] 名字：结论摘要」
 *   · 相邻的 user/assistant 往返 → 保留 user 的原话（那是意图），压缩 assistant
 */
function foldHead(head) {
  const out = [];
  for (const m of head) {
    if (m.role === 'tool') {
      const text = String(m.content || '');
      out.push({
        role: 'tool',
        tool_call_id: m.tool_call_id,
        content: `[旧工具结果已折叠] ${text.slice(0, 120).replace(/\n/g, ' ')}…（原文 ${text.length} 字）`,
      });
      continue;
    }

    if (m.role === 'assistant') {
      const text = String(m.content || '');
      if (text.length > 300) {
        out.push({ ...m, content: text.slice(0, 200) + `…（原文 ${text.length} 字，已折叠）` });
        continue;
      }
      out.push(m);
      continue;
    }

    out.push(m);
  }
  return out;
}

/**
 * 整轮输出预算闸：单条超限压头尾，整轮超限一律压。
 * 这是 v0 那条「单条有闸、整轮没闸」的教训。
 */
export function squeezeToolOutput(text, { turnChars = 0, single = config.toolOutSingle, turnLimit = config.toolOutTurn } = {}) {
  const t = String(text ?? '');
  if (t.length <= single && turnChars <= turnLimit) return t;
  const head = 800;
  const tail = 400;
  if (t.length <= head + tail) return t;
  return t.slice(0, head) + `\n…[压掉 ${t.length - head - tail} 字]…\n` + t.slice(-tail);
}

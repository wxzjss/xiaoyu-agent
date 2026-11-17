/**
 * 事件契约 —— 循环 / 服务 / 前端三方共用的唯一事件定义。
 *
 * 为什么单独一个文件：v0 里事件名散在 server.mjs 的字符串里，
 * 前端靠猜、后端靠记，改一个名字要全局搜。这里集中定死。
 */

/** 一轮的生命周期事件（SSE 推送 + trace 落盘共用）。 */
export const EV = {
  TURN_START: 'turn.start',
  TURN_END: 'turn.end',
  TURN_ERROR: 'turn.error',

  /** 模型流式增量：{ text } */
  DELTA: 'llm.delta',
  /** 模型请求已发出：{ provider, model, bytes } */
  LLM_REQUEST: 'llm.request',
  /** 用量的落地：{ input, output, total } */
  USAGE: 'llm.usage',

  /** 模型决定调工具：{ id, name, args } */
  TOOL_CALL: 'tool.call',
  /** 审批中：{ id, name, reason, risk } */
  TOOL_ASK: 'tool.ask',
  /** 审批结果：{ id, allowed } */
  TOOL_ANSWER: 'tool.answer',
  /** 工具执行完：{ id, name, ok, chars, ms } */
  TOOL_RESULT: 'tool.result',

  /** 上下文被压缩：{ before, after, dropped } */
  COMPRESS: 'context.compress',
  /** 提示：{ level, message } */
  NOTICE: 'notice',
};

/** 工具风险级别。 */
export const RISK = {
  READ: 'read',
  WRITE: 'write',
  EXEC: 'exec',
  NET: 'net',
};

/** 审批三态。 */
export const VERDICT = {
  ALLOW: 'allow',
  DENY: 'deny',
  ASK: 'ask',
};

/** 结束原因。 */
export const STOP = {
  DONE: 'done',
  MAX_ROUNDS: 'max_rounds',
  ABORTED: 'aborted',
  ERROR: 'error',
};

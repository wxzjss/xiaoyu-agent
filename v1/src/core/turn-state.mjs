/**
 * 每轮局部状态 —— 绝不放在模块顶层。
 *
 * v0 的教训（agent.mjs:909/912/934）：
 *   `let _toolCallCount = 0` 写在模块里，两个会话并发时互相清零。
 *   注释里自己都写了「模块级变量」，但没意识到并发下会串。
 *
 * 这里的铁律：所有「这一轮」的东西，都从 createTurnState() 里出，
 * 走参数往下传。模块顶层不许出现任何 let。
 */

let _seq = 0;

export function createTurnState({ sessionId, turnId, endpoint }) {
  return {
    /** 会话 id，工具和记忆要用 */
    sessionId: sessionId || 'default',
    /** 这一轮的唯一 id，trace 用它命名文件 */
    turnId,
    /** 模型端点快照：{ provider, baseURL, apiKey, model } */
    endpoint,

    /** 已跑轮数 */
    round: 0,
    /** 这一轮累计工具调用次数 */
    toolCalls: 0,
    /** 这一轮累计工具输出字符数（预算闸用） */
    toolChars: 0,
    /** 是否已经做过「空回复重试」 */
    fillerRetried: false,
    /** 累计用量 */
    usage: { input: 0, output: 0, total: 0 },
    /** 开始时间 */
    startedAt: Date.now(),
    /** 请求序号（日志里串起来用） */
    seq: ++_seq,

    /** 工具上下文：传给每个工具 */
    toolCtx: null,
  };
}

/** 累计用量。 */
export function addUsage(state, u) {
  if (!u) return;
  state.usage.input += u.input || 0;
  state.usage.output += u.output || 0;
  state.usage.total += u.total || 0;
}

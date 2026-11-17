/**
 * 思考档位 —— 三档，映射到模型参数。
 *
 * low    快答，短回复。适合闲聊、查一下、看一眼。
 * medium 默认。日常干活够用。
 * high   长思考，大输出。适合写代码、长文档、复杂分析。
 *
 * 注意：不是所有 provider 都支持 reasoning 参数，
 * 这里只做「能控制的都控制住」，不假装能控制模型内部。
 */

export const LEVELS = ['low', 'medium', 'high'];

export function normalize(level) {
  return LEVELS.includes(level) ? level : 'medium';
}

export function labelOf(level) {
  return { low: '快', medium: '中', high: '深' }[normalize(level)];
}

/**
 * 档位 → 请求参数。
 * @returns {{maxTokens:number, temperature?:number, reasoningEffort?:string}}
 */
export function paramsFor(level) {
  switch (normalize(level)) {
    case 'low':
      return { maxTokens: 2048, temperature: 0.7 };
    case 'high':
      return { maxTokens: 16384, reasoningEffort: 'high' };
    default:
      return { maxTokens: 8192 };
  }
}

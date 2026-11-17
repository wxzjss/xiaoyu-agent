/**
 * 思考档位 —— 七档，从「关」到「极限」，外加「自动」。
 *
 * ────────────────────────────────────────────────────────────────
 * 为什么不是简单的「一二三档」：
 * 不同模型对「思考」的说法完全不同，而且**发错字段会直接 400**。
 * 下面是 v0 实测出来的表（别再自己猜）：
 *
 *   | 档位值           | openai 方言      | anthropic        | gemini         |
 *   |-----------------|------------------|------------------|----------------|
 *   | off             | **不发字段**      | 不发             | 不发           |
 *   | low..high       | reasoning_effort | thinking.budget  | thinkingBudget |
 *   | xhigh / max     | reasoning_effort | 同上（拉满）     | 同上（拉满）   |
 *
 * ── 三条铁律 ─────────────────────────────────────────────────────
 * 1. **永不发 `reasoning_effort: 'off'` 字面值** —— 有的网关收到会 400。
 *    「关」的正确做法是一个思考字段都不发。
 * 2. `xhigh` / `max` 不是 OpenAI 官方值，是扩展。遇到不认的网关会 400，
 *    所以要能自动往下降（见 degrade）。
 * 3. 有些模型根本不是推理模型，发什么都会 400 —— 失败一次就记进
 *    noReasoning 列表，以后对它一个字段都不发。
 * ────────────────────────────────────────────────────────────────
 */

export const LEVELS = ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'];

/** 真正会发给模型的（auto 会先被解析成其中一个）。 */
const REAL_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh', 'max'];

/** 档位中文名 —— 界面直接显示这个。 */
export const LABELS = {
  off: '关',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '极限',
  auto: '自动',
};

export function normalize(level) {
  return LEVELS.includes(level) ? level : 'medium';
}

export function labelOf(level) {
  return LABELS[normalize(level)] || '中';
}

/** 各档的回复上限。注意这是「输出上限」，不是「思考预算」。 */
const MAX_TOKENS = {
  off: 2048,
  low: 4096,
  medium: 8192,
  high: 16384,
  xhigh: 32768,
  max: 65536,
};

/* ─────────────────────────── 自动档 ─────────────────────────── */

const HEAVY_WORDS = [
  '写代码', '重构', '分析', '为什么', '设计', '方案', '架构', '审查', 'review',
  '调试', 'debug', '优化', '性能', '算法', '证明', '推导', '对比', '评估',
];
const DEEP_WORDS = ['慢慢想', '想清楚', '仔细', '认真', '别急', '深入', '彻底'];
const LIGHT_WORDS = ['在吗', '你好', '哈喽', '早', '晚安', '谢谢', '嗯', '哦'];

/**
 * 自动档：按「这轮看起来有多难」挑一个档。
 * 判定从上往下，先命中先用。
 *
 * @param {object} o
 * @param {string} o.text           本轮用户输入
 * @param {number} o.historyLen     历史消息条数
 * @param {number} o.lastToolCalls  上一轮工具调用次数
 */
export function autoPick({ text = '', historyLen = 0, lastToolCalls = 0 } = {}) {
  const t = String(text);
  if (DEEP_WORDS.some((w) => t.includes(w))) return 'max';
  if (lastToolCalls >= 3) return 'xhigh';
  if (HEAVY_WORDS.some((w) => t.toLowerCase().includes(w))) return 'high';
  if (t.trim().length < 10 && LIGHT_WORDS.some((w) => t.includes(w))) return 'off';
  if (t.trim().length < 50 && historyLen < 6) return 'low';
  return 'medium';
}

/**
 * 把 auto 解析成真实档位。非 auto 原样返回。
 */
export function resolve(level, ctx = {}) {
  const lv = normalize(level);
  return lv === 'auto' ? autoPick(ctx) : lv;
}

/* ───────────────────── 档位 → 请求参数 ───────────────────── */

/**
 * @param {string} level    真实档位（应先过 resolve）
 * @param {object} endpoint { provider, model, baseURL }
 * @param {object} opts     { noReasoning: boolean }
 * @returns {{maxTokens:number, temperature?:number, reasoning?:object, skipReasoning?:boolean}}
 */
export function paramsFor(level, endpoint = {}, opts = {}) {
  const lv = REAL_LEVELS.includes(level) ? level : 'medium';
  const maxTokens = MAX_TOKENS[lv] || 8192;

  /* 已知不认 → 一个字段都不发 */
  if (opts.noReasoning) return { maxTokens, skipReasoning: true };

  /* 「关」= 不发字段。铁律 1。 */
  if (lv === 'off') return { maxTokens, skipReasoning: true, temperature: 0.7 };

  const provider = String(endpoint.provider || 'openai').toLowerCase();

  if (provider === 'anthropic') {
    /* Anthropic 用 thinking.budget_tokens，且必须 < max_tokens */
    const budget = Math.max(1024, Math.floor(maxTokens * 0.6));
    return { maxTokens, reasoning: { type: 'enabled', budget_tokens: budget } };
  }

  if (provider === 'gemini') {
    const budget = { low: 1024, medium: 4096, high: 8192, xhigh: 16384, max: 24576 }[lv] || 4096;
    return { maxTokens, reasoning: { thinkingBudget: budget } };
  }

  /* openai 方言 */
  return { maxTokens, reasoning: { reasoning_effort: lv } };
}

/** 降级一档。到底了返回 null。 */
export function degrade(level) {
  const idx = REAL_LEVELS.indexOf(level);
  if (idx <= 0) return null;
  return REAL_LEVELS[idx - 1];
}

/** 这个 400 是不是「思考字段不被认」。 */
export function isThinkingUnsupported(err) {
  const s = String(err?.message || err || '').toLowerCase();
  if (!s) return false;
  return (
    s.includes('reasoning') ||
    s.includes('thinking') ||
    s.includes('unsupported') ||
    s.includes('unknown parameter') ||
    s.includes('invalid parameter')
  );
}

/** 给界面用的档位表。 */
export function levelList() {
  return [
    { id: 'off', label: '关', desc: '不思考，直接答。闲聊、查一下' },
    { id: 'low', label: '低', desc: '想一点点，回得快' },
    { id: 'medium', label: '中', desc: '默认。日常够用' },
    { id: 'high', label: '高', desc: '认真想。写代码、理逻辑' },
    { id: 'xhigh', label: '超高', desc: '想久一点。复杂重构' },
    { id: 'max', label: '极限', desc: '能想多久想多久，烧 token' },
    { id: 'auto', label: '自动', desc: '按你这轮说的话自己挑档' },
  ];
}

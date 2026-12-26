// AI味检测 · 小鱼Agent 内置能力（供 check_ai_flavor 工具调用）
//
// 【干什么】
//   对一段文本按「朱雀风格启发式」五个维度打分：
//     1. 突发性 Burstiness —— 句长是否过于均匀（方差 < 5 高危）
//     2. 困惑度 Perplexity —— 可预测的重复串
//     3. 词汇分布 Vocab    —— AI 偏好词命中频率
//     4. 标点痕迹 Punct    —— 破折号 / 提示语冒号 / 引号
//     5. 逻辑明线 Logic    —— 显性逻辑连词密度 + 段落同构
//   综合 0~100（越高越像 AI）。
//
// 【口径来源】
//   移植自 deai-promax 的 zhuque_heuristic_check.py（主人认过的朱雀门口径），
//   权重 / 阈值 / 词典逐项照搬，便于跟脚本跑出来的数对账。是启发式近似，不是官方模型。
//
// 【来历】
//   2026-12-25 原先是功能插件 plugins/ai-flavor/index.js（前端给每条回复画徽章）；
//   2026-12-26 按主人要求改成内置能力：检测核心搬到 src/，由 AI 通过 check_ai_flavor
//   工具随时手动调用（写文章/文案等给人看的成品时先查再改）。前端徽章/明细面板已去掉。
//   数值口径一个字没改，scripts/check-ai-flavor.mjs 仍拿 Python 实跑值对账。

/* ============================ 检测核心 ============================ */

/* 蒸馏自 deai-promax 的 banned-words.md，跟 zhuque_heuristic_check.py 同一份清单 */
const AI_PREF_WORDS = [
  '此外', '然而', '因此', '与此同时', '总而言之', '事实上', '值得注意',
  '更关键', '更要命', '换句话说', '首先', '其次', '最后', '在这个过程中',
  '在此基础上', '至关重要', '关键性的', '不可或缺的', '深远影响', '标志着',
  '见证了', '彰显了', '充分体现了', '举足轻重', '里程碑', '深远意义',
  '行业报告显示', '观察者指出', '专家认为', '研究表明', '业内人士认为',
  '未来可期', '前景广阔', '充满希望', '毫无疑问', '综上所述', '本质上',
  '归根结底', '简单来说', '赋能', '闭环', '抓手', '落地', '重塑', '深耕',
  '洞察', '剖析', '解构', '聚焦', '驱动', '构建', '打造', '助力', '践行',
  '不由得', '霎时间', '殊不知', '良久', '恍然大悟', '稳稳', '猛地', '死死',
  '狠狠', '如同', '仿佛', '标志着', '不仅', '而且',
];

const PROMPT_COLON_HINTS = [
  '核心是', '关键在于', '原因在于', '原因如下', '结论是', '本质上',
  '换句话说', '一句话总结', '答案是', '问题是',
];

const LOGIC_WORDS = [
  '因此', '然而', '此外', '与此同时', '首先', '其次', '最后', '所以',
  '于是', '并且', '而且', '但是', '不过', '由此可见', '总而言之', '总之',
  '换言之', '换句话说',
];

const SENT_SPLIT = /[。！？!?；;\n]+/;
const NON_CN = /[^\u4e00-\u9fff]/g;

/** 非重叠计数（跟 Python 的 str.count 同口径） */
function countOf(hay, needle) {
  if (!hay || !needle) return 0;
  let n = 0;
  let i = 0;
  while ((i = hay.indexOf(needle, i)) !== -1) {
    n++;
    i += needle.length;
  }
  return n;
}

function sentences(text) {
  return String(text).split(SENT_SPLIT).map((s) => s.trim()).filter(Boolean);
}

function cnLen(s) {
  return String(s).replace(NON_CN, '').length;
}

function variance(xs) {
  const n = xs.length;
  if (n < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  return xs.reduce((a, x) => a + (x - m) * (x - m), 0) / n;
}

/** 长度 >= n 且出现 >= 2 次的重复子串种类数（只看汉字，去标点干扰） */
function countSubstrRepeats(text, n) {
  const clean = String(text).replace(NON_CN, '');
  if (clean.length < n * 2) return 0;
  const m = new Map();
  for (let i = 0; i + n <= clean.length; i++) {
    const k = clean.slice(i, i + n);
    m.set(k, (m.get(k) || 0) + 1);
  }
  let hits = 0;
  for (const v of m.values()) if (v >= 2) hits++;
  return hits;
}

/**
 * 对一段文本算 AI 味。
 * 返回字段与 zhuque_heuristic_check.py 的 detect_issues() 对齐（含 suggestions）。
 */
export function detectAiFlavor(text) {
  const raw = String(text == null ? '' : text);
  const t = raw.replace(/\r/g, '');
  const sents = sentences(t);
  const paras = t.split('\n').filter((p) => p.trim());

  const totalCn = cnLen(t);
  const nSent = sents.length;
  const nPara = paras.length;

  // 1) 突发性：句长方差
  const sentLens = sents.map(cnLen);
  const v = variance(sentLens);
  const maxLen = sentLens.length ? Math.max(...sentLens) : 0;
  const minLen = sentLens.length ? Math.min(...sentLens) : 0;
  let burstScore;
  if (v >= 25) burstScore = 5;
  else if (v <= 5) burstScore = 95;
  else burstScore = Math.max(0, Math.min(100, Math.trunc(((25 - v) / 25) * 100)));

  // 2) 困惑度：重复串
  const repeat12 = countSubstrRepeats(t, 12);
  const repeat8 = countSubstrRepeats(t, 8);
  const pplScore = Math.min(100, repeat12 * 25 + Math.max(0, repeat8 - repeat12) * 6);

  // 3) 词汇分布：AI 偏好词
  const aiWordHits = [];
  for (const w of AI_PREF_WORDS) {
    const c = countOf(raw, w);
    if (c) aiWordHits.push([w, c]);
  }
  const wordTotal = aiWordHits.reduce((a, x) => a + x[1], 0);
  const density = totalCn ? (wordTotal / totalCn) * 1000 : 0;
  const vocabScore = Math.min(100, Math.trunc(density * 10));

  // 4) 标点痕迹
  const emdash = countOf(raw, '——');
  const emdashDensity = totalCn ? (emdash / totalCn) * 1000 : 0;
  let promptColon = 0;
  for (const h of PROMPT_COLON_HINTS) {
    let idx = 0;
    while (true) {
      const i = raw.indexOf(h, idx);
      if (i === -1) break;
      const nxt = raw.slice(i + h.length, i + h.length + 5);
      if (nxt.includes('：') || nxt.includes(':')) promptColon++;
      idx = i + h.length;
    }
  }
  const engQuote = (raw.match(/["“”'‘’]/g) || []).length;
  const punctScore = Math.min(100, Math.trunc(
    emdashDensity * 25 + promptColon * 12 + (engQuote / Math.max(1, totalCn / 1000)) * 4,
  ));

  // 5) 逻辑明线 + 段落同构
  let logicHits = 0;
  for (const w of LOGIC_WORDS) logicHits += countOf(raw, w);
  const logicDensity = totalCn ? (logicHits / totalCn) * 1000 : 0;
  let paraIso = 0;
  for (const p of paras) {
    const ps = sentences(p);
    if (ps.length < 2) continue;
    for (let i = 0; i + 1 < ps.length; i++) {
      const a = ps[i];
      const b = ps[i + 1];
      const ca = countOf(a, '，') + countOf(a, ',');
      const cb = countOf(b, '，') + countOf(b, ',');
      const la = cnLen(a);
      const lb = cnLen(b);
      if (ca === cb && ca >= 2 && Math.abs(la - lb) <= 4) paraIso++;
    }
  }
  const logicScore = Math.min(100, Math.trunc(logicDensity * 12 + paraIso * 8));

  // 综合（加权，同脚本）
  const composite = Math.trunc(
    burstScore * 0.28 + pplScore * 0.24 + vocabScore * 0.22 + punctScore * 0.13 + logicScore * 0.13,
  );

  const scores = {
    burstiness: burstScore,
    perplexity: pplScore,
    vocab: vocabScore,
    punct: punctScore,
    logic: logicScore,
  };

  return {
    totalCn,
    nSent,
    nPara,
    sentVar: Math.round(v * 100) / 100,
    sentMax: maxLen,
    sentMin: minLen,
    repeat12,
    repeat8,
    aiWordHits,
    aiWordDensity: Math.round(density * 100) / 100,
    emdash,
    emdashDensity: Math.round(emdashDensity * 100) / 100,
    promptColon,
    engQuote,
    logicHits,
    logicDensity: Math.round(logicDensity * 100) / 100,
    paraIso,
    scores,
    composite,
    suggestions: suggestFrom({ scores, totalCn }),
  };
}

function suggestFrom(d) {
  const s = d.scores;
  const out = [];
  if (s.burstiness >= 60) out.push('句长过于均匀 → 极短句(≤5字)和长句交替着来，把句子拉出参差');
  if (s.perplexity >= 40) out.push('有可预测的重复串 → 换掉反复出现的说法，别让同一句骨架出现两遍');
  if (s.vocab >= 40) out.push('AI 偏好词偏多 → 删掉套话，换具体的人话');
  if (s.punct >= 40) out.push('标点痕迹明显 → 少用破折号，少用「核心是：」这种提示语冒号');
  if (s.logic >= 40) out.push('逻辑明线 / 段落同构 → 删掉大半逻辑连词，相邻句子别写成同一个模子');
  if (!out.length) out.push('五项都还算自然。启发式只是近似，最终还得人读一遍。');
  return out;
}

/* ============================ 给模型看的报告 ============================ */

const MIN_CN_TIP = 60;   // 少于这么多汉字只给「仅供参考」，别当硬判据

/** 档位：>=55 味重 / 35~54 有点味 / <35 还算自然（与旧插件徽章同阈值） */
export function aiFlavorTier(score) {
  if (score >= 55) return 'high';
  if (score >= 35) return 'mid';
  return 'low';
}

function tierName(tier) {
  return tier === 'high' ? 'AI 味重' : tier === 'mid' ? '有点味' : '还算自然';
}

/**
 * 把 detectAiFlavor() 的结果压成一段中文报告（check_ai_flavor 工具的返回值）。
 * 给模型看：综合分 + 档位 + 五维 + 命中词 + 「怎么改」，照着改就行。
 */
export function formatAiFlavorReport(d) {
  const r = d && typeof d === 'object' ? d : detectAiFlavor('');
  const tier = aiFlavorTier(r.composite);
  const s = r.scores || {};
  const lines = [];
  lines.push(`AI味 ${r.composite}/100（${tierName(tier)}；<35 自然 / 35~54 有点味 / ≥55 味重）`);
  lines.push(`样本：${r.totalCn} 个汉字 · ${r.nSent} 句 · ${r.nPara} 段`);
  if (r.totalCn < MIN_CN_TIP) {
    lines.push(`⚠️ 汉字少于 ${MIN_CN_TIP} 个，分数只供参考，别只凭分数下结论。`);
  }
  lines.push('五维分数（越高越像 AI）：');
  lines.push(`· 句长均匀度（突发性）${s.burstiness}/100 —— 句长方差 ${r.sentVar}（最短 ${r.sentMin} / 最长 ${r.sentMax} 字；方差 < 5 最像 AI）`);
  lines.push(`· 重复串（困惑度）${s.perplexity}/100 —— ≥12 字重复串 ${r.repeat12} 处 · ≥8 字 ${r.repeat8} 处`);
  lines.push(`· AI 偏好词 ${s.vocab}/100 —— 命中 ${r.aiWordHits.length} 类 · 密度 ${r.aiWordDensity}/千字`);
  lines.push(`· 标点痕迹 ${s.punct}/100 —— 破折号 ${r.emdash} 个（${r.emdashDensity}/千字）· 提示语冒号 ${r.promptColon} · 引号 ${r.engQuote}`);
  lines.push(`· 逻辑明线 / 同构 ${s.logic}/100 —— 逻辑词 ${r.logicHits} 次（${r.logicDensity}/千字）· 同构句 ${r.paraIso} 处`);
  if (Array.isArray(r.aiWordHits) && r.aiWordHits.length) {
    const chips = r.aiWordHits.slice(0, 24).map(([w, c]) => (c > 1 ? `${w}×${c}` : w));
    lines.push('命中的 AI 偏好词：' + chips.join('、'));
  } else {
    lines.push('命中的 AI 偏好词：无');
  }
  lines.push('怎么改：');
  for (const t of (Array.isArray(r.suggestions) ? r.suggestions : [])) lines.push('· ' + t);
  lines.push('（口径：deai-promax 朱雀启发式，近似值，不是官方模型）');
  return lines.join('\n');
}

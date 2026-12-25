// AI味检测 · 小鱼Agent 功能插件（feature）
//
// 【干什么】
//   每条助手回复（.msg.assistant 的正文气泡）按「朱雀风格启发式」五个维度打分：
//     1. 突发性 Burstiness —— 句长是否过于均匀（方差 < 5 高危）
//     2. 困惑度 Perplexity —— 可预测的重复串
//     3. 词汇分布 Vocab    —— AI 偏好词命中频率
//     4. 标点痕迹 Punct    —— 破折号 / 提示语冒号 / 引号
//     5. 逻辑明线 Logic    —— 显性逻辑连词密度 + 段落同构
//   综合 0~100（越高越像 AI），写在 .msg.assistant 的 data-aiflavor 上，
//   「小鱼」那行（.role）后面用 CSS ::after 画一枚小徽章；点那一行弹明细面板。
//
// 【口径来源】
//   移植自 deai-promax 的 zhuque_heuristic_check.py（主人认过的朱雀门口径），
//   权重 / 阈值 / 词典逐项照搬，便于跟脚本跑出来的数对账。是启发式近似，不是官方模型。
//
// 【为什么只加 data 属性、不往气泡里塞节点】
//   消息列表是 React 管的，往里插真实节点会在重渲染时被当成 React 自己的子节点对账；
//   加 data-* 属性 + 伪元素画徽章，零节点侵入。observer 不监听 attributes，不会自激。
//
// 【停用怎么清】
//   appearance.js 的 unloadFeature 会派发 window 事件 'xy:disable'（detail.id = 插件 id），
//   这里监听后自己拆干净（observer / 事件监听 / 样式 / 面板 / 所有 data-aiflavor）。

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

/* ============================ 前端挂载 ============================ */

const PLUGIN_ID = 'ai-flavor';
const STYLE_ID = 'xyAiFlavorCss';
const POP_ID = 'aiflavorPop';
const MIN_CN = 60;        // 少于这么多汉字不打徽章：短回复没多少可判的
const TIER_HIGH = 55;
const TIER_MID = 35;
const MAX_SCAN = 120;     // 只扫最近这么多条助手消息

const CSS = `
.msg.assistant[data-aiflavor] > .role::after {
  content: "AI味 " attr(data-aiflavor);
  margin-left: 8px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.6;
  border: 1px solid currentColor;
  cursor: pointer;
  vertical-align: 1px;
  letter-spacing: 0;
  opacity: .9;
}
.msg.assistant[data-aiflavor-tier="low"] > .role::after { color: #3fb950; }
.msg.assistant[data-aiflavor-tier="mid"] > .role::after { color: #d29922; }
.msg.assistant[data-aiflavor-tier="high"] > .role::after { color: var(--err, #f85149); }

#${POP_ID} {
  position: fixed;
  right: 22px;
  top: 72px;
  z-index: 9999;
  width: 330px;
  max-height: 74vh;
  overflow: auto;
  background: var(--panel, #171a21);
  color: var(--text, #e6e9ef);
  border: 1px solid var(--border, #262b36);
  border-radius: 12px;
  box-shadow: 0 10px 36px rgba(0, 0, 0, .45);
  padding: 13px 14px 11px;
  font-size: 12.5px;
  line-height: 1.6;
}
#${POP_ID} .afHead { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; }
#${POP_ID} .afTitle { font-size: 13px; font-weight: 600; flex: 1 1 auto; }
#${POP_ID} .afScore { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
#${POP_ID} .afScore.high { color: var(--err, #f85149); }
#${POP_ID} .afScore.mid { color: #d29922; }
#${POP_ID} .afScore.low { color: #3fb950; }
#${POP_ID} .afClose {
  background: transparent; border: 0; color: var(--dim, #8b95a7);
  font-size: 16px; line-height: 1; cursor: pointer; padding: 0 2px;
}
#${POP_ID} .afClose:hover { color: var(--text, #e6e9ef); }
#${POP_ID} .afMeta { color: var(--dim, #8b95a7); font-size: 11.5px; margin-bottom: 10px; }
#${POP_ID} .afRow { margin-bottom: 7px; }
#${POP_ID} .afRowTop { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; }
#${POP_ID} .afRowTop b { font-weight: 500; }
#${POP_ID} .afRowTop span { font-variant-numeric: tabular-nums; color: var(--dim, #8b95a7); }
#${POP_ID} .afBar { height: 4px; border-radius: 2px; background: var(--border, #262b36); margin-top: 3px; overflow: hidden; }
#${POP_ID} .afBar i { display: block; height: 100%; border-radius: 2px; background: var(--accent, #4f8cff); }
#${POP_ID} .afBar.hi i { background: var(--err, #f85149); }
#${POP_ID} .afBar.mid i { background: #d29922; }
#${POP_ID} .afNote { color: var(--dim, #8b95a7); font-size: 11px; margin-top: 1px; }
#${POP_ID} .afSec { margin-top: 11px; padding-top: 9px; border-top: 1px solid var(--border, #262b36); }
#${POP_ID} .afSecTitle { font-size: 11.5px; color: var(--dim, #8b95a7); margin-bottom: 4px; }
#${POP_ID} .afChip {
  display: inline-block; margin: 0 4px 4px 0; padding: 0 6px;
  border-radius: 5px; border: 1px solid var(--border, #262b36);
  font-size: 11.5px; color: var(--text, #e6e9ef);
}
#${POP_ID} ul { margin: 0; padding-left: 16px; }
#${POP_ID} li { font-size: 11.5px; margin-bottom: 3px; }
#${POP_ID} .afFoot { color: var(--dim, #8b95a7); font-size: 10.5px; margin-top: 10px; line-height: 1.5; }
`;

let st = null; // { style, observer, seen, timer, pop }

function tierOf(score) {
  if (score >= TIER_HIGH) return 'high';
  if (score >= TIER_MID) return 'mid';
  return 'low';
}

function tierName(tier) {
  return tier === 'high' ? 'AI 味重' : tier === 'mid' ? '有点味' : '还算自然';
}

/** 一条 .msg.assistant 的正文文本：只取正文气泡，排除思考段（.reasoningToggle） */
function textOfMsg(msg) {
  const parts = [];
  const bs = msg.querySelectorAll('.bubble');
  for (const b of bs) {
    if (b.classList.contains('reasoningToggle')) continue;
    parts.push(b.innerText || b.textContent || '');
  }
  return parts.join('\n');
}

function clearBadge(msg) {
  try {
    delete msg.dataset.aiflavor;
    delete msg.dataset.aiflavorTier;
    const role = msg.querySelector(':scope > .role');
    if (role) delete role.dataset.aiflavor;
    if (typeof msg.title === 'string' && msg.title.startsWith('AI味 ')) msg.removeAttribute('title');
  } catch {}
}

function scan() {
  if (!st) return;
  let msgs = document.querySelectorAll('.msg.assistant');
  if (msgs.length > MAX_SCAN) msgs = Array.prototype.slice.call(msgs, -MAX_SCAN);
  for (const msg of msgs) {
    // 还在吐字：等这轮说完再算（observer 会在收尾时再触发）
    if (msg.querySelector('.bubble.streaming')) continue;
    const raw = textOfMsg(msg);
    const prev = st.seen.get(msg);
    if (prev && prev.raw === raw) continue;
    const d = detectAiFlavor(raw);
    if (d.totalCn < MIN_CN) {
      st.seen.set(msg, { raw, score: -1, data: null });
      clearBadge(msg);
      continue;
    }
    st.seen.set(msg, { raw, score: d.composite, data: d });
    msg.dataset.aiflavor = String(d.composite);
    msg.dataset.aiflavorTier = tierOf(d.composite);
    // 伪元素 ::after 上的 attr(data-aiflavor) 读的是 .role 自己的属性，不是 .msg 的 ——
    // 只写 .msg 的话徽章只会显示「AI味 」（数字空着），实测踩过。
    const role = msg.querySelector(':scope > .role');
    if (role) role.dataset.aiflavor = String(d.composite);
    msg.title = `AI味 ${d.composite}/100，点「小鱼」这行看明细`;
  }
}

function schedule() {
  if (!st) return;
  clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    try { scan(); } catch (err) { console.warn('[ai-flavor] 扫描失败：', err); }
  }, 320);
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}

function row(pop, label, score, note) {
  const box = el('div', 'afRow');
  const top = el('div', 'afRowTop');
  top.append(el('b', '', label), el('span', '', `${score}/100`));
  const bar = el('div', 'afBar' + (score >= 60 ? ' hi' : score >= 40 ? ' mid' : ''));
  const fill = el('i');
  fill.style.width = Math.max(0, Math.min(100, score)) + '%';
  bar.append(fill);
  box.append(top, bar, el('div', 'afNote', note));
  pop.append(box);
}

function closePop() {
  if (!st) return;
  if (st.pop && st.pop.parentNode) st.pop.remove();
  st.pop = null;
}

function openPop(msg) {
  if (!st) return;
  const rec = st.seen.get(msg);
  const d = rec && rec.data;
  if (!d) return;
  closePop();
  const tier = tierOf(d.composite);

  const pop = el('div');
  pop.id = POP_ID;

  const head = el('div', 'afHead');
  const title = el('div', 'afTitle', 'AI味检测');
  const score = el('div', 'afScore ' + tier, String(d.composite));
  const close = el('button', 'afClose', '×');
  close.type = 'button';
  close.title = '关闭';
  close.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); closePop(); });
  head.append(title, score, close);
  pop.append(head);
  pop.append(el('div', 'afMeta', `${d.totalCn} 字 · ${d.nSent} 句 · ${d.nPara} 段 · ${tierName(tier)}`));

  const s = d.scores;
  row(pop, '句长均匀度（突发性）', s.burstiness,
    `句长方差 ${d.sentVar}（最短 ${d.sentMin} / 最长 ${d.sentMax} 字；方差 < 5 最像 AI）`);
  row(pop, '重复串（困惑度）', s.perplexity,
    `≥12 字重复串 ${d.repeat12} 处 · ≥8 字 ${d.repeat8} 处`);
  row(pop, 'AI 偏好词', s.vocab,
    `命中 ${d.aiWordHits.length} 类 · 密度 ${d.aiWordDensity}/千字`);
  row(pop, '标点痕迹', s.punct,
    `破折号 ${d.emdash} 个（${d.emdashDensity}/千字）· 提示语冒号 ${d.promptColon} · 引号 ${d.engQuote}`);
  row(pop, '逻辑明线 / 同构', s.logic,
    `逻辑词 ${d.logicHits} 次（${d.logicDensity}/千字）· 同构句 ${d.paraIso} 处`);

  if (d.aiWordHits.length) {
    const sec = el('div', 'afSec');
    sec.append(el('div', 'afSecTitle', '命中的 AI 偏好词'));
    for (const [w, c] of d.aiWordHits.slice(0, 24)) {
      sec.append(el('span', 'afChip', c > 1 ? `${w}×${c}` : w));
    }
    pop.append(sec);
  }

  const sec2 = el('div', 'afSec');
  sec2.append(el('div', 'afSecTitle', '怎么改'));
  const ul = el('ul');
  for (const t of d.suggestions) ul.append(el('li', '', t));
  sec2.append(ul);
  pop.append(sec2);

  pop.append(el('div', 'afFoot', '口径：deai-promax 朱雀启发式（近似，非官方模型）。短于 ' + MIN_CN + ' 字的回复不评分。'));

  document.body.appendChild(pop);
  st.pop = pop;
}

function onDocClick(ev) {
  if (!st) return;
  const t = ev.target;
  if (t && t.closest && t.closest('#' + POP_ID)) return;
  const role = t && t.closest ? t.closest('.msg.assistant[data-aiflavor] > .role') : null;
  if (role && role.parentElement) {
    ev.preventDefault();
    openPop(role.parentElement);
    return;
  }
  closePop();
}

function onKey(ev) {
  if (ev && ev.key === 'Escape') closePop();
}

function onDisable(ev) {
  const id = ev && ev.detail && ev.detail.id;
  if (!id || id === PLUGIN_ID) teardown();
}

function teardown() {
  if (!st) return;
  const cur = st;
  st = null;
  try { cur.observer.disconnect(); } catch {}
  clearTimeout(cur.timer);
  try { document.removeEventListener('click', onDocClick, true); } catch {}
  try { document.removeEventListener('keydown', onKey, true); } catch {}
  try { window.removeEventListener('xy:disable', onDisable); } catch {}
  try { if (cur.pop && cur.pop.parentNode) cur.pop.remove(); } catch {}
  try { cur.style.remove(); } catch {}
  try {
    document.querySelectorAll('.msg.assistant[data-aiflavor]').forEach((m) => clearBadge(m));
  } catch {}
}

/**
 * 插件入口。appearance.js 的 loadFeature 调它，传入 { root, api, toast }。
 * 幂等：启用 → 停用 → 再启用时 loadFeature 会再调一次，先 teardown 再挂。
 */
export default function mount(ctx) {
  try { teardown(); } catch {}
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  st = { style, observer, seen: new WeakMap(), timer: 0, pop: null };

  document.addEventListener('click', onDocClick, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('xy:disable', onDisable);

  schedule();
  try { if (ctx && typeof ctx.toast === 'function') ctx.toast('AI味检测已启用：看每条回复名字后面的小徽章'); } catch {}
}

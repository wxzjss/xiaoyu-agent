/**
 * 输入框预测（照 Codex 的输入框预测建议做的）。
 *
 * 官方行为（已查证）：
 *   · 模型回复**完成后**，输入框里出现一句淡灰色的建议（不是输入时补全、不逐字流式）；
 *   · 按 **Tab** 接受 —— 只是把整段建议填进输入框变成可编辑草稿，**不发送**；
 *   · 随时可以自己打字，建议直接忽略；
 *   · 设置里有开关；
 *   · 用当前会话上下文，不调工具、不动会话、不写历史。
 *
 * Codex 开源仓里能看到的做法（codex-rs）：
 *   · 预测走一个**临时 fork**（experimentalPredictionMode：ephemeral、继承父会话上下文、
 *     保留父会话工具声明但不启用 MCP、关闭自动压缩、单独覆盖思考强度），
 *     这样预测既不污染主对话、也不触发压缩/工具副作用；
 *   · 结果通过独立通知回来（ThreadPredictionUpdated），失败就是没有建议（Failed）。
 *
 * 我们这边没有分支会话那套设施，但同样的原则用更轻的办法实现：
 *   · 只读：从 session.messages 摘最近几条 user/assistant 文本，**不修改**会话对象；
 *   · 不传 tools，不走 agent 循环，只调一次非流式 chat()；
 *   · 失败 / 超时 / 空结果一律返回空串，静默当作没有建议；
 *   · 开关真相在 features 的 tabPredict（插件页「Tab键预测」，默认开）；
 *     .state/predict.json 只在升级那一刻当存量种子，之后不再读写判定。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

const FILE = join(config.dataDir, '.state', 'predict.json');

/* features 是开关真相（插件页「Tab键预测」），这里静态 import 它。
 * features.mjs 不 import predict.mjs（种子逻辑是直接读 predict.json 文件），
 * 所以这条边没有循环；真烧出循环时下面的 try/catch 会退回旧文件口径兜底。 */
import { featureOnFor, featureById } from './features.mjs';
const _featuresMod = { featureOnFor, featureById };

/** 程序自动塞进对话的「user」文本（系统提示、转达的话），不是主人自己说的 */
const SYS_USER_RE = /^〔程序自动插入|^（下面是程序自动生成|^【你派出去的 #|^【有别的会话里的我给你递了话】|^（同机伙伴「/;

export const DEFAULT_PREFS = { enabled: true };

function readPrefs() {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** 读开关：真相在 features 的 tabPredict（插件页开关，默认开）——见 features.mjs。
 *  .state/predict.json 只在升级那一刻当存量种子（getEnabledMap 里种进 features），
 *  种完就退役，这里不再拿它判定。features 读不到（坏文件等）时退回旧口径：
 *  predict.json 里 enabled===false 才算关，别因为新表坏了就把主人关过的开关顶成开。 */
export function getPredictPrefs(sessionId = '') {
  try {
    const { featureOnFor, featureById } = _featuresMod;
    if (featureById && featureById('tabPredict')) {
      return { enabled: featureOnFor(String(sessionId || ''), 'tabPredict') === true };
    }
  } catch { /* 落到旧口径兜底 */ }
  const raw = readPrefs();
  return { enabled: raw.enabled !== false };
}

/** 写开关（已退役的兼容入口）：只认 { enabled }，照写 predict.json 留观，
 *  但**不再生效** —— 界面读写都走 features 的 tabPredict（插件页/设置页共用一颗）。
 *  留着它只是为了老前端/老脚本不报错；谁再走这条路来关预测，是不会生效的。 */
export function setPredictPrefs(input = {}) {
  const cur = getPredictPrefs();
  const next = {
    enabled: input && input.enabled !== undefined ? Boolean(input.enabled) : cur.enabled,
  };
  try {
    const dir = join(config.dataDir, '.state');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  } catch (e) {
    const err = new Error('预测开关没存上：' + String(e?.message ?? e));
    err.status = 500;
    throw err;
  }
  return next;
}

/** 从一条消息里取纯文本（只取 user/assistant 的正文，工具/思考/系统块都不要） */
function textOfMessage(m) {
  if (!m || typeof m !== 'object') return '';
  if (m.role !== 'user' && m.role !== 'assistant') return '';
  if (m.context || m.summary) return '';
  let t = '';
  if (typeof m.content === 'string') t = m.content;
  else if (typeof m.text === 'string') t = m.text;
  else if (Array.isArray(m.parts)) {
    t = m.parts.map((p) => (p && typeof p === 'object' && p.type === 'text' ? String(p.text || '') : '')).join('');
  } else if (m.content && typeof m.content === 'object') {
    if (Array.isArray(m.content)) {
      t = m.content.map((p) => (p && p.type === 'text' ? String(p.text || '') : '')).join('');
    } else if (typeof m.content.text === 'string') {
      t = m.content.text;
    }
  }
  t = String(t || '').replace(/\r\n/g, '\n').trim();
  if (!t && typeof m.text === 'string') t = m.text.trim();
  if (!t) return '';
  if (m.role === 'user' && SYS_USER_RE.test(t)) return '';
  /* 附件占位这种东西对预测没帮助，但正文里夹着也不碍事，原样留着 */
  return t;
}

const SYSTEM_PROMPT = [
  '你是一个输入框预测器。下面是一段「主人」和「小鱼」的对话。',
  '请预测主人接下来最可能发送的一条消息。',
  '要求：',
  '1. 只输出这条消息本身 —— 不要引号、不要解释、不要加「主人：」前缀、不要多条。',
  '2. 用主人的口吻和语言（通常简体中文，可以带颜文字），像主人在聊天框里随手打的一句话。',
  '3. 尽量短：一般不超过 25 个字；顺着当前话题往下说（例如「继续」「把刚才那个改一下」「再看看日志」「好，就这样」）。',
  '4. 如果刚结束的是在问主人意见或等确认，就预测主人最自然的回应。',
  '5. 不要重复主人已经说过的话。',
].join('\n');

const END_PROMPT = '（请只输出主人接下来最可能发的那一条消息，不要解释。）';

/**
 * 从会话消息里拼出「预测用」的请求消息。纯只读，绝不改 session。
 * @returns {Array<{role:string, content:string}>|null} 没内容可预测时返回 null
 */
export function buildPredictMessages(session, opts = {}) {
  const maxMsgs = Number(opts.maxMsgs) > 0 ? Number(opts.maxMsgs) : 10;
  const all = Array.isArray(session?.messages) ? session.messages : [];
  const picked = [];
  for (let i = all.length - 1; i >= 0 && picked.length < maxMsgs; i--) {
    const text = textOfMessage(all[i]);
    if (!text) continue;
    picked.push({ role: all[i].role, content: text });
  }
  if (!picked.length) return null;
  picked.reverse();
  /* 单条太长就截尾部（最近的才有用），总量也有上限，别把预测变成一次大请求 */
  const trimmed = [];
  let budget = 4000;
  for (let i = picked.length - 1; i >= 0; i--) {
    const it = picked[i];
    const cap = it.role === 'assistant' ? 900 : 300;
    let c = it.content;
    if (c.length > cap) c = c.slice(-cap);
    if (c.length > budget) c = c.slice(-budget);
    if (!c) continue;
    budget -= c.length;
    trimmed.unshift({ role: it.role, content: c });
    if (budget <= 0) break;
  }
  if (!trimmed.length) return null;
  /* 第一条必须是 user（有些网关要求对话以 user 开头） */
  while (trimmed.length && trimmed[0].role !== 'user') trimmed.shift();
  if (!trimmed.length) return null;
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...trimmed,
    { role: 'user', content: END_PROMPT },
  ];
}

/** 把模型输出擦干净成「一句可以直接填进输入框的话」 */
export function cleanSuggestion(raw) {
  let s = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  if (!s) return '';
  /* 去掉整段包裹的代码围栏（模型爱把一句话包进 ``` 里） */
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  /* 有的模型会先来一句「预测：」或者带 markdown 引号，按行取第一行有内容的 */
  const lines = s.split('\n').map((x) => x.trim()).filter(Boolean);
  s = lines[0] || '';
  s = s.replace(/^(?:预测(?:结果)?|建议|下一条(?:消息)?|主人|用户)\s*[:：]\s*/i, '').trim();
  /* 剥掉成对包裹的引号 */
  for (let k = 0; k < 3; k++) {
    const next = s.replace(/^["'“”‘’「」『』]+/, '').replace(/["'“”‘’「」『』]+$/, '').trim();
    if (next === s) break;
    s = next;
  }
  s = s.replace(/^[-*•]\s+/, '').trim();
  if (/^[（(]?(没有预测|无建议|none|null)[）)]?$/i.test(s)) return '';
  /* 预测是一句短话；太长就截断，不把整段解释塞进输入框 */
  if (s.length > 60) s = s.slice(0, 60);
  return s;
}

/** 同会话并发保护：新的预测请求把旧的掐掉，旧结果也丢掉 */
const inflight = new Map();

/**
 * 真正去要一条预测。永远不抛（失败返回空串）。不改会话、不记用量、不调工具。
 * @param {object} session 会话对象（只读）
 * @param {{sessionId?:string, timeoutMs?:number}} [opts]
 * @returns {Promise<{text:string}>}
 */
export async function predictNext(session, opts = {}) {
  const sid = String(opts.sessionId || session?.id || '');
  const messages = buildPredictMessages(session);
  if (!messages) return { text: '' };
  if (sid && inflight.has(sid)) {
    try { inflight.get(sid).abort(); } catch {}
  }
  const ctl = new AbortController();
  if (sid) inflight.set(sid, ctl);
  const ms = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
  const timer = setTimeout(() => { try { ctl.abort(); } catch {} }, ms);
  try {
    const { chat } = await import('./llm.mjs');
    let res = null;
    try {
      res = await chat({
        messages,
        sessionId: sid,
        signal: ctl.signal,
      });
    } catch (e1) {
      /* 【2026-12-31 加·预测不跟着会话的「关」一起死】会话档位选了「关」而该模型
       * 不支持关思考（如 gpt-6.2-sol）时，主聊天会收到说人话的 400；预测这种
       * 锦上添花的调用不该陪葬——降到「低」重试一次（low 是各家支持列表里
       * 都有的档）。再失败就当没有建议，绝不给界面甩红条。 */
      const msg1 = String(e1?.message ?? e1);
      if (!/reasoning|effort|思考/i.test(msg1)) throw e1;
      try {
        console.warn('[predict] 会话档位不被上游认（' + msg1.slice(0, 120) + '），降到「低」重试一次');
        res = await chat({
          messages,
          sessionId: sid,
          signal: ctl.signal,
          level: 'low',
        });
      } catch { throw e1; }
    }
    /* 只要正文；content 空着就别拿思考链凑数（那是模型内心独白，不是建议） */
    const raw = res?.choices?.[0]?.message?.content ?? '';
    const text = cleanSuggestion(typeof raw === 'string' ? raw : '');
    return { text };
  } catch (e) {
    try { console.warn('[predict] 预测没成（当作没有建议）：', String(e?.message ?? e).slice(0, 160)); } catch {}
    return { text: '' };
  } finally {
    clearTimeout(timer);
    if (sid && inflight.get(sid) === ctl) inflight.delete(sid);
  }
}

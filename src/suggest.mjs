/**
 * 【2026-12-25 加·每轮结束后自动生成「预消息」】
 *
 * 主人原话：「我发现小鱼Agent电脑版开新会话时有一个很有用的功能是，输入框上方会自动
 * 跳出几个预消息，我在想能不能在每次ai回答完我的消息，结束这一轮时，都会有自动调用
 * 模型根据上下文弹出来一些这种预消息」。
 *
 * 做法：
 *   · 一轮结束后（前端收到 done），前端隔半秒来问 /api/suggest?sessionId=xxx；
 *   · 服务端拿这个会话最近的几条 user/assistant 正文，调一次**不带工具**的轻量 chat，
 *     让它吐 3~4 条「主人下一句可能想说什么」的短句；
 *   · 结果按会话缓存在内存里，同一轮再问直接给缓存（一次轮次只烧一次 token）。
 *
 * 几条硬约束（都是为了不把主流程搞坏）：
 *   · **绝不阻塞**：只在 GET 里顺手算，失败一律返回空数组，前端就什么都不显示；
 *   · **不进上下文**：生成用的 messages 是临时拼的，一个字节都不写回会话；
 *   · **不发光**：不产生气泡、不写 note、不计入 usage 展示；
 *   · **一轮一次**：缓存键带上「最后一条消息的下标 + 时间戳」，同一轮重复问不重复花钱；
 *   · **可关**：`.state/suggest.json` 里 enabled=false 就彻底不调模型（前端拿空数组）。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

const FILE = join(config.dataDir, '.state', 'suggest.json');

/** 进程内缓存：sessionId → { key, at, items } */
const CACHE = new Map();
/** 缓存多久算新鲜（毫秒）。同一轮次内前端可能问两三次，走缓存。 */
const FRESH_MS = 10 * 60 * 1000;
/** 同时最多跑几个生成（避免主人在多个会话里狂点换一批把上游打爆）。 */
const INFLIGHT = new Set();

function readRaw() {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

/** 开关：默认开；`.state/suggest.json` 里 {enabled:false} 可关。 */
export function suggestEnabled() {
  const raw = readRaw();
  return raw.enabled === undefined ? true : Boolean(raw.enabled);
}

export function setSuggestEnabled(on) {
  const next = { ...readRaw(), enabled: Boolean(on) };
  const dir = join(config.dataDir, '.state');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

/** 把会话消息压成「谁说了什么」的纯文本，只取最近的、只取正文。 */
function digest(messages, maxTurns = 8, maxChars = 4000) {
  const out = [];
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0 && out.length < maxTurns * 2; i--) {
    const m = list[i];
    if (!m || m.context || m.summary || m.note) continue;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    let text = typeof m.content === 'string' ? m.content : '';
    if (!text) continue;
    /* 工具调用那半截不算话；长的截一下，建议只需要知道在聊什么 */
    text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();
    if (!text) continue;
    out.push({ role: m.role, text: text.length > 1200 ? text.slice(0, 1200) : text });
  }
  out.reverse();
  let total = 0;
  const kept = [];
  for (let i = out.length - 1; i >= 0; i--) {
    total += out[i].text.length;
    if (total > maxChars && kept.length) break;
    kept.unshift(out[i]);
  }
  return kept;
}

const SYS = [
  '你在帮用户想「下一步可能会说什么」。',
  '看下面这段对话，给出 4 条**用户视角**的下一句，每条是一个可以直接发出去的短指令或追问。',
  '要求：',
  '· 每条不超过 18 个字，口语，像用户自己在打字；',
  '· 必须扣着这段对话的具体内容（提到具体的东西、具体的问题），不要空泛的「继续」「详细说说」；',
  '· 4 条要有不同方向：追问细节 / 让做下一步动作 / 换个角度 / 验收或收尾；',
  '· 只输出 JSON 数组，形如 ["…","…","…","…"]，不要任何解释、不要代码块围栏。',
].join('\n');

/** 从模型回复里把 JSON 数组抠出来（模型偶尔会包一层代码块或加一句话）。 */
export function parseItems(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  const tryParse = (t) => {
    try {
      const v = JSON.parse(t);
      if (Array.isArray(v)) return v.map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
    } catch { /* 继续试下一种 */ }
    return null;
  };
  const direct = tryParse(s);
  if (direct) return direct;
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    const v = tryParse(fence[1].trim());
    if (v) return v;
  }
  const arr = s.match(/\[[\s\S]*\]/);
  if (arr) {
    const v = tryParse(arr[0]);
    if (v) return v;
  }
  return [];
}

/** 洗一遍：去重、去序号、限长、最多 4 条。 */
export function cleanItems(items) {
  const seen = new Set();
  const out = [];
  for (const it0 of Array.isArray(items) ? items : []) {
    let t = String(it0 == null ? '' : it0)
      .replace(/^[\s\d.、)\]-]+/, '')
      .replace(/^["'「『]|["'」』]$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t) continue;
    if (t.length > 24) t = t.slice(0, 24);
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * 取这个会话的建议。
 *
 * @param {object} opts
 * @param {string} opts.sessionId
 * @param {Array}  opts.messages   会话的 messages（由调用方 loadSession 给，避免这里反向依赖）
 * @param {boolean} opts.force     true = 忽略缓存重新生成（「换一批」）
 * @returns {Promise<{items: string[], cached: boolean, disabled?: boolean}>}
 */
export async function suggestFor({ sessionId = '', messages = [], force = false } = {}) {
  if (!sessionId) return { items: [], cached: false };
  if (!suggestEnabled()) return { items: [], cached: false, disabled: true };

  const list = Array.isArray(messages) ? messages : [];
  const last = list.length ? list[list.length - 1] : null;
  /* 缓存键：最后一条消息的位置 + 时间 + 全长度。同一轮重复问必然命中。 */
  const key = [list.length, Number(last?.at) || 0, String(last?.content || '').length].join(':');
  const hit = CACHE.get(sessionId);
  if (!force && hit && hit.key === key && Date.now() - hit.at < FRESH_MS) {
    return { items: hit.items, cached: true };
  }

  const history = digest(list);
  if (!history.length) return { items: [], cached: false };
  /* 同一个会话已经在算了：这次别重复发请求，等它算完再说（前端会再问一次）。 */
  if (INFLIGHT.has(sessionId)) return { items: hit ? hit.items : [], cached: Boolean(hit) };

  INFLIGHT.add(sessionId);
  try {
    const { chat } = await import('./llm.mjs');
    const msgs = [
      { role: 'system', content: SYS },
      {
        role: 'user',
        content: history.map((m) => (m.role === 'user' ? '主人：' : '小鱼：') + m.text).join('\n\n'),
      },
    ];
    const res = await chat({ messages: msgs, sessionId });
    const raw = String(res?.choices?.[0]?.message?.content ?? '');
    const items = cleanItems(parseItems(raw));
    if (items.length) {
      CACHE.set(sessionId, { key, at: Date.now(), items });
      return { items, cached: false };
    }
    /* 没解析出来：保留旧缓存（有的话），别把屏幕上那几条擦掉 */
    return { items: hit ? hit.items : [], cached: Boolean(hit) };
  } catch {
    /* 上游挂了、超时了 —— 一律当没有建议，绝不把错误甩到界面上 */
    return { items: hit ? hit.items : [], cached: Boolean(hit) };
  } finally {
    INFLIGHT.delete(sessionId);
  }
}

/** 会话删了/切走了：把缓存扔掉，别让它串到别的会话身上。 */
export function forgetSuggest(sessionId) {
  if (sessionId) CACHE.delete(String(sessionId));
}

/** 新消息进来了：上一轮的候选已经过期（前端据此决定要不要等下一轮）。 */
export function dropSuggestCache(sessionId) {
  forgetSuggest(sessionId);
}

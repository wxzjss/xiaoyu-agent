/**
 * 多协议适配层（2026-12-30 #775 落码）。
 *
 * 内部口径永远是 OpenAI Chat 的 messages/tools 形态（llm.mjs 现有管线不动）；
 * 本模块只干三件事：
 *   ① 请求拼装：按目标协议把内部 messages/tools 转成上游报文、选端点/头；
 *   ② baseURL 规范化：三协议统一保证 /v1 前缀（已有不重复、尾斜杠不双写），
 *      只在请求拼装层做、**不改盘上 models.json**——存量条目如
 *      `https://wanzij.cc`（无 /v1）在这里被纠正成 `https://wanzij.cc/v1/...`，
 *      不再落到站点 SPA 首页去读 HTML；
 *   ③ 流式归一化：上游 delta 归一化成 llm.mjs 现有事件形制
 *      {type:'text'|'reasoning'|'tool_calls'|'usage'|'truncated'}，
 *      不新发明平行事件。
 *
 * 实测矩阵（2026-12-30，正式数据现成 key，astra=小鱼gpt-6.3-astra@wanzij.cc，
 * ds=丸子 deepseek 条目）：wanzij.cc 上 chat/responses/messages 三协议
 * 无工具最小流式与带 1 个 function tool 两轮全通（状态 200、首字 1.3–2.3s、
 * tool_calls 真触发）；丸子条目死址 napi.wanzij.cn/v1 三协议全 404 nginx，
 * 同 key 指 wanzij.cc/v1 后 chat 200——死因是域名不是协议。
 * 结论：三协议都实现（实测通才写），deepseek 官方域名对三协议的接受度
 * 未逐一实测，靠 fallbackProtocol 兜底，不在此假装。
 */

export const PROTOCOLS = ['chat', 'responses', 'messages'];

/** 协议值归一：认不出的（空/老条目）一律落 'chat'（现有口径）。 */
export function normProtocol(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return PROTOCOLS.includes(s) ? s : 'chat';
}

/**
 * 【2026-12-30 #778 主会话拍板①】备用协议缺省映射：条目没显式填 fallbackProtocol
 * （空/没这字段）时按主协议给一个缺省备用 —— chat→responses、responses→chat、
 * messages→chat。仅首字前失败才切、已吐字不切、400/401/403 不切，切了也不通时
 * 最终错误照常冒泡，最坏多一次请求。只在读出层用（models.mjs 内存里补），
 * 不回写盘上存量；用户显式选的值优先。
 */
export function defaultFallbackProtocol(protocol) {
  const p = normProtocol(protocol);
  if (p === 'responses') return 'chat';
  if (p === 'messages') return 'chat';
  return 'responses'; // chat 缺省备用 responses
}

/**
 * baseURL → 带 /v1 的基址（仅供请求拼装，不写盘）：
 *  · 去尾斜杠；
 *  · 已以 /v1 结尾（不含 /v1/chat/completions 等整路径）→ 不重复加；
 *  · 已带完整端点路径（…/chat/completions、…/responses、…/messages）→ 截掉路径再补 /v1；
 *  · 其余 → 拼 /v1。
 * 官方 DeepSeek（api.deepseek.com 无 /v1）与 /v1 两种形态实测都 200，统一补 /v1 安全。
 */
export function v1Base(baseURL) {
  let b = String(baseURL ?? '').trim().replace(/\/+$/, '');
  b = b.replace(/\/(chat\/completions|responses|messages)$/i, '');
  if (!/\/v1$/i.test(b)) b += '/v1';
  return b;
}

/** 某个协议打哪个端点（基于规范化后的基址）。 */
export function endpointPath(protocol, baseURL) {
  const p = normProtocol(protocol);
  return v1Base(baseURL) + (p === 'responses' ? '/responses' : p === 'messages' ? '/messages' : '/chat/completions');
}

/** 请求头：messages 协议是 x-api-key + anthropic-version，其余 Bearer。 */
export function protocolHeaders(protocol, ep) {
  const h = { 'Content-Type': 'application/json' };
  if (normProtocol(protocol) === 'messages') {
    if (ep?.apiKey) h['x-api-key'] = ep.apiKey;
    h['anthropic-version'] = '2023-06-01';
  } else if (ep?.apiKey) {
    h.Authorization = 'Bearer ' + ep.apiKey;
  }
  return h;
}

/* ───────── 请求转换：内部 messages → 目标协议报文 ───────── */

const textOfContent = (c) => {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : String(p?.text ?? p?.content ?? ''))).join('');
  return c == null ? '' : String(c);
};

const parseArgs = (a) => {
  if (a == null) return {};
  if (typeof a === 'object') return a;
  try { const j = JSON.parse(String(a)); return (j && typeof j === 'object') ? j : {}; } catch { return {}; }
};

/**
 * 【1.1.128 修·切 responses 后图片/文本内容块协议不认导致 400 停轮】
 * 实测（鹈鹕骑鱼 14:03/14:09）：read_file 读图片返回 [{type:'text'},{type:'image_url'}]，
 * chat 主协议失败切到 fallback=responses 后，内容块还是 chat 格式 type:'text'/'image_url'，
 * 上游直接 400：Invalid value: 'text'. Supported values are: 'input_text','input_image',...
 * 这里按目标协议转换内容块数组：responses 用 input_text/input_image（助手文本 output_text），
 * messages(Anthropic) 用 text / image(base64 或 url)；纯字符串内容原样不动。
 */
function toResponsesContent(role, content) {
  if (!Array.isArray(content)) return content;
  const out = [];
  const textType = role === 'assistant' ? 'output_text' : 'input_text';
  for (const p of content) {
    if (typeof p === 'string') { if (p) out.push({ type: textType, text: p }); continue; }
    if (!p || typeof p !== 'object') continue;
    const t = String(p.type || '');
    if (t === 'text' || t === 'input_text' || t === 'output_text') {
      out.push({ type: textType, text: String(p.text ?? '') });
    } else if (t === 'image_url' || t === 'input_image') {
      const u = typeof p.image_url === 'object' && p.image_url ? p.image_url.url : (typeof p.image_url === 'string' ? p.image_url : p.url);
      if (u) out.push({ type: 'input_image', image_url: String(u) });
    } else {
      out.push(p);
    }
  }
  return out.length ? out : content;
}
function toMessagesContent(content) {
  if (!Array.isArray(content)) return content;
  const out = [];
  for (const p of content) {
    if (typeof p === 'string') { if (p) out.push({ type: 'text', text: p }); continue; }
    if (!p || typeof p !== 'object') continue;
    const t = String(p.type || '');
    if (t === 'text' || t === 'input_text') {
      out.push({ type: 'text', text: String(p.text ?? '') });
    } else if (t === 'image_url' || t === 'input_image') {
      const u = String(typeof p.image_url === 'object' && p.image_url ? p.image_url.url : (typeof p.image_url === 'string' ? p.image_url : p.url || ''));
      const m = u.match(/^data:([^;,]+);base64,(.+)$/i);
      if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
      else if (/^https?:\/\//i.test(u)) out.push({ type: 'image', source: { type: 'url', url: u } });
    } else {
      out.push(p);
    }
  }
  return out.length ? out : content;
}

/** OpenAI 工具定义 → Responses 扁平形态（无 function 包裹层）。 */
export function toResponsesTools(tools) {
  return (tools || []).map((t) => {
    const f = t?.function || t || {};
    return { type: 'function', name: f.name, description: f.description, parameters: f.parameters || { type: 'object', properties: {} } };
  });
}

/** OpenAI 工具定义 → Anthropic Messages 形态（input_schema）。 */
export function toMessagesTools(tools) {
  return (tools || []).map((t) => {
    const f = t?.function || t || {};
    return { name: f.name, description: f.description, input_schema: f.parameters || { type: 'object', properties: {} } };
  });
}

/**
 * 内部 messages → Responses 的 input 数组：
 *  · system → {role:'developer'}（Responses 的系统位；无 instructions 时合并用这个）
 *  · assistant 带 tool_calls → 一条条 {type:'function_call'}（id/name/arguments 字符串）
 *  · tool 结果 → {type:'function_call_output', call_id, output}
 *  · 纯文本消息原样 {role, content}
 */
export function toResponsesInput(messages) {
  const out = [];
  for (const m of messages || []) {
    const role = m.role === 'system' ? 'developer' : m.role;
    if (m.role === 'tool') {
      out.push({ type: 'function_call_output', call_id: m.tool_call_id || m.id || '', output: textOfContent(m.content) });
      continue;
    }
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      if (textOfContent(m.content)) out.push({ role: 'assistant', content: textOfContent(m.content) });
      for (const tc of m.tool_calls) {
        out.push({
          type: 'function_call',
          call_id: tc.id || '',
          name: tc.function?.name || tc.name || '',
          arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? tc.arguments ?? {}),
        });
      }
      continue;
    }
    out.push({ role, content: toResponsesContent(role, m.content) });
  }
  return out;
}

/**
 * 内部 messages → Anthropic Messages 形态 {system, messages}：
 *  · system 消息合并进顶层 system 字段（Messages 协议没有 system role）；
 *  · assistant 带 tool_calls → content blocks（text + tool_use，入参转对象）；
 *  · tool 结果 → user 的 tool_result block（tool_use_id 对齐）；
 *  · content 数组里的图片等原样透传（Anthropic 认 image_url 块的网关形态才转得通，
 *    不认的会 400 —— 那走 fallback 或报错原路径，不在这里硬猜）。
 */
export function toMessagesPayload(messages) {
  const sys = [];
  const out = [];
  for (const m of messages || []) {
    if (m.role === 'system') { const t = textOfContent(m.content); if (t) sys.push(t); continue; }
    if (m.role === 'tool') {
      out.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.tool_call_id || m.id || '', content: textOfContent(m.content) }] });
      continue;
    }
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const blocks = [];
      const t = textOfContent(m.content);
      if (t) blocks.push({ type: 'text', text: t });
      for (const tc of m.tool_calls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id || '',
          name: tc.function?.name || tc.name || '',
          input: parseArgs(tc.function?.arguments ?? tc.arguments),
        });
      }
      out.push({ role: 'assistant', content: blocks });
      continue;
    }
    out.push({ role: m.role, content: toMessagesContent(m.content) });
  }
  return { system: sys.join('\n') || undefined, messages: out };
}

/* ───────── 流式归一化：上游事件 → 现有事件形制 ───────── */

/**
 * 一个协议的流式状态机。feed(json) 逐帧喂上游解析好的事件对象，
 * 返回归一化事件数组（没有可交付的就空数组）；finish() 收尾返回是否见到过正规收尾。
 * tool_calls 在这里攒齐后以现有形制一次性交出（与 chat 路径在 finish/[DONE] 交付一致）。
 */
export function createProtocolStream(protocol) {
  const p = normProtocol(protocol);
  let sawEnd = false;
  /* Responses：output_item.added 给 call_id/name，arguments.delta 拼参数，
   * response.completed 的 output 里有完整 function_call 兜底。 */
  const fc = new Map(); // item_id/call_id -> {id, name, arguments}
  const fcDone = new Set();
  /* Messages：content_block_start(tool_use) 给 id/name，input_json_delta 拼参数，
   * content_block_stop 时交付。 */
  const tu = new Map(); // index -> {id, name, input}
  const tuDone = new Set();

  const usageNorm = (u) => {
    if (!u || typeof u !== 'object') return null;
    /* Responses 的 usage 同时带 input/output 与 total_tokens —— 不能因 total 存在就原样放行，
     * 必须先归一成 prompt/completion（界面与计费只认这一套）。 */
    if (u.input_tokens !== undefined || u.output_tokens !== undefined) {
      const pt = Number(u.input_tokens ?? 0) || 0;
      const ct = Number(u.output_tokens ?? 0) || 0;
      return { prompt_tokens: pt, completion_tokens: ct, total_tokens: Number(u.total_tokens ?? pt + ct) || pt + ct };
    }
    if (u.prompt_tokens !== undefined || u.completion_tokens !== undefined || u.total_tokens !== undefined) return u;
    /* Responses/Messages 用 input_tokens/output_tokens —— 归一成现有 prompt/completion/total，界面不用改 */
    const pt = Number(u.input_tokens ?? u.prompt_tokens ?? 0) || 0;
    const ct = Number(u.output_tokens ?? u.completion_tokens ?? 0) || 0;
    if (!pt && !ct) return u;
    return { prompt_tokens: pt, completion_tokens: ct, total_tokens: Number(u.total_tokens ?? pt + ct) || pt + ct };
  };

  function feed(json) {
    const out = [];
    if (!json || typeof json !== 'object') return out;
    if (p === 'responses') {
      const t = String(json.type || '');
      if (t === 'response.output_text.delta' && typeof json.delta === 'string' && json.delta) out.push({ type: 'text', text: json.delta });
      else if (t === 'response.reasoning.delta' && typeof json.delta === 'string' && json.delta) out.push({ type: 'reasoning', text: json.delta });
      else if (t === 'response.reasoning_summary_text.delta' && typeof json.delta === 'string' && json.delta) out.push({ type: 'reasoning', text: json.delta });
      else if (t === 'response.output_item.added' && json.item?.type === 'function_call') {
        const it = json.item;
        fc.set(it.id || it.call_id, {
          id: it.call_id || it.id || '', name: it.name || '',
          arguments: typeof it.arguments === 'string' ? it.arguments : '',
        });
      } else if (t === 'response.function_call_arguments.delta' && typeof json.delta === 'string') {
        const key = json.item_id || json.call_id;
        let cur = fc.get(key);
        if (!cur) { cur = { id: json.call_id || key || '', name: '', arguments: '' }; fc.set(key, cur); }
        cur.arguments += json.delta;
      } else if (t === 'response.function_call_arguments.done') {
        const key = json.item_id || json.call_id;
        let cur = fc.get(key);
        if (!cur) { cur = { id: json.call_id || key || '', name: json.name || '', arguments: '' }; fc.set(key, cur); }
        if (json.name) cur.name = json.name;
        if (typeof json.arguments === 'string') cur.arguments = json.arguments;
      } else if (t === 'response.output_item.done' && json.item?.type === 'function_call') {
        const it = json.item;
        const key = it.id || it.call_id;
        let cur = fc.get(key);
        if (!cur || !cur.name) { cur = { id: it.call_id || it.id || '', name: it.name || '', arguments: typeof it.arguments === 'string' ? it.arguments : '' }; fc.set(key, cur); }
        if (it.name) cur.name = it.name;
        if (typeof it.arguments === 'string' && it.arguments) cur.arguments = it.arguments;
        if (cur.name && !fcDone.has(key)) {
          fcDone.add(key);
          out.push({ type: 'tool_calls', toolCalls: [{ id: cur.id || key, name: cur.name, arguments: cur.arguments || '{}' }] });
        }
      } else if (t === 'response.completed') {
        sawEnd = true;
        const u = usageNorm(json.response?.usage);
        if (u) out.push({ type: 'usage', usage: u });
        const items = json.response?.output || [];
        /* completed 兜底：output_item.done 没来得及交的 function_call 在这里补交 */
        for (const it of items) {
          if (it?.type !== 'function_call') continue;
          const key = it.id || it.call_id;
          if (fcDone.has(key)) continue;
          fcDone.add(key);
          out.push({ type: 'tool_calls', toolCalls: [{ id: it.call_id || it.id || '', name: it.name || '', arguments: typeof it.arguments === 'string' ? it.arguments : JSON.stringify(it.arguments ?? {}) }] });
        }
        if (json.response?.status === 'incomplete') out.push({ type: 'truncated' });
      } else if (t === 'response.incomplete' || t === 'response.failed') {
        sawEnd = true;
        const u = usageNorm(json.response?.usage);
        if (u) out.push({ type: 'usage', usage: u });
        out.push({ type: 'truncated' });
      } else if (t === 'error') {
        sawEnd = true;
        out.push({ type: 'truncated' });
      }
      return out;
    }
    if (p === 'messages') {
      const t = String(json.type || '');
      if (t === 'content_block_start' && json.content_block?.type === 'tool_use') {
        const b = json.content_block;
        tu.set(json.index ?? 0, { id: b.id || '', name: b.name || '', input: '' });
      } else if (t === 'content_block_delta') {
        const d = json.delta || {};
        if (d.type === 'text_delta' && typeof d.text === 'string' && d.text) out.push({ type: 'text', text: d.text });
        else if (d.type === 'thinking_delta' && typeof d.thinking === 'string' && d.thinking) out.push({ type: 'reasoning', text: d.thinking });
        else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          const cur = tu.get(json.index ?? 0);
          if (cur) cur.input += d.partial_json;
        }
      } else if (t === 'content_block_stop') {
        const idx = json.index ?? 0;
        const cur = tu.get(idx);
        if (cur && cur.name && !tuDone.has(idx)) {
          tuDone.add(idx);
          out.push({ type: 'tool_calls', toolCalls: [{ id: cur.id, name: cur.name, arguments: cur.input || '{}' }] });
        }
      } else if (t === 'message_delta') {
        const u = usageNorm(json.usage);
        if (u) out.push({ type: 'usage', usage: u });
        if (json.delta?.stop_reason === 'max_tokens') out.push({ type: 'truncated' });
      } else if (t === 'message_stop') {
        sawEnd = true;
      }
      return out;
    }
    return out; // chat 由 llm.mjs 原路径归一，本状态机不接管
  }

  return { feed, sawEnd: () => sawEnd };
}

/* ───────── 自动切换与熔断（进程内账，不落盘） ───────── */

/**
 * 熔断账：key = 模型配置 id（没有 id 时用 baseURL+model）+ 协议。
 * 同一模型同一协议连续失败 N 次（默认 3）后，本进程内对该协议降级：
 * 后续请求直接跳过它走备用协议（若配了），不再每次先撞一遍死端点。
 * 进程重启即重置 —— 与「只在首字前切换」的短请求口径一致，不做持久化状态机。
 */
export const PROTO_FAIL_DEGRADE_AT = 3;
const _failStreak = new Map();
export function protoKey(ep, protocol) {
  return String(ep?.id || (String(ep?.baseURL || '') + '|' + String(ep?.model || ''))) + '|' + normProtocol(protocol);
}
export function noteProtocolFail(ep, protocol) {
  const k = protoKey(ep, protocol);
  const n = (_failStreak.get(k) || 0) + 1;
  _failStreak.set(k, n);
  return n;
}
export function noteProtocolOk(ep, protocol) {
  _failStreak.delete(protoKey(ep, protocol));
}
export function protocolDegraded(ep, protocol) {
  return (_failStreak.get(protoKey(ep, protocol)) || 0) >= PROTO_FAIL_DEGRADE_AT;
}
/** 测试/排查用：清熔断账。 */
export function resetProtocolBreaker() { _failStreak.clear(); }

/**
 * 切换判据（全文只此一处，门禁盯它）：首字到达前失败才许切换。
 * 入参 emitted = 本轮已经吐出去的正文字数（>0 就不许切，防重复正文）；
 * status 非 0 时只有 404 与 5xx（及 408/429/529 这类可重试上游故障）算可切换，
 * 400/401/403 是「我们发错/ key 错」，换协议多半一样错，不许切走掩盖真错。
 */
export function shouldSwitchProtocol({ emitted = 0, status = 0, connectFailed = false, prematureClose = false } = {}) {
  if (Number(emitted) > 0) return false; // 已吐字：绝不切换（防重复正文）
  if (connectFailed || prematureClose) return true;
  const s = Number(status) || 0;
  if (s === 404) return true;
  if (s >= 500) return true;
  return s === 408 || s === 409 || s === 425 || s === 429 || s === 529;
}

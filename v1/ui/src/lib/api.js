/** 前端 API 封装 —— 只做请求，不管状态。 */

async function req(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  health: () => req('/api/health'),

  listSessions: () => req('/api/sessions'),
  /** newSession('标题') 或 newSession({ title, type, agentId }) */
  newSession: (opts) => req('/api/sessions', { method: 'POST', body: typeof opts === 'string' ? { title: opts } : opts || {} }),
  getSession: (id) => req('/api/sessions/' + encodeURIComponent(id)),
  deleteSession: (id) => req('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' }),
  delSession: (id) => req('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' }),
  renameSession: (id, title) =>
    req(`/api/sessions/${encodeURIComponent(id)}/rename`, { method: 'POST', body: { title } }),
  clearSession: (id) => req(`/api/sessions/${encodeURIComponent(id)}/clear`, { method: 'POST', body: {} }),
  setSessionConfig: (id, cfg) => req(`/api/sessions/${encodeURIComponent(id)}/config`, { method: 'POST', body: cfg }),
  listAgents: () => req('/api/agents'),

  models: () => req('/api/models'),
  saveModel: (ep) => req('/api/models', { method: 'POST', body: ep }),
  selectModel: (id) => req('/api/models/select', { method: 'POST', body: { id } }),
  testModel: () => req('/api/models/test', { method: 'POST', body: {} }),

  tools: () => req('/api/tools'),

  settings: () => req('/api/settings'),
  saveRules: (text) => req('/api/settings/rules', { method: 'POST', body: { text } }),
  savePersona: (text) => req('/api/settings/persona', { method: 'POST', body: { text } }),

  answerApproval: (id, yes, remember) => req('/api/ask-approval', { method: 'POST', body: { id, yes, remember: remember === true } }),
  upload: (sessionId, name, data) => req('/api/upload', { method: 'POST', body: { sessionId, name, data } }),
  stop: (sessionId) => req('/api/stop', { method: 'POST', body: { sessionId } }),
};

/**
 * 发起一次对话，返回一个可读的事件流句柄。
 * 用 fetch + ReadableStream 而不是 EventSource —— 因为要 POST。
 */
export function chat({ sessionId, text, onEvent, signal }) {
  const run = async () => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, text }),
      signal,
    });
    if (!res.ok || !res.body) {
      const t = await res.text().catch(() => '');
      throw new Error(t || `HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });

      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const evt = parseEvent(raw);
        if (evt) onEvent(evt.event, evt.data);
      }
    }
  };
  return run();
}

function parseEvent(raw) {
  let event = 'message';
  const dataLines = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return null;
  const s = dataLines.join('\n');
  try {
    return { event, data: JSON.parse(s) };
  } catch {
    return { event, data: s };
  }
}

/**
 * 模型端点存储 —— 多套端点，随时切。
 *
 * 关于 API Key：明文存在本地 JSON 里（和 v0 一样）。
 * 这是桌面单机应用的现实选择 —— 加密了也得把密钥放在同一台机器上，
 * 防不了能读文件的人。所以：不假装安全，只在文档里说清楚。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, config } from '../config.mjs';

const FILE = join(DATA_DIR, 'models.json');

const DEFAULT = {
  current: '',
  endpoints: [],
};

async function load() {
  try {
    return JSON.parse(await readFile(FILE, 'utf8'));
  } catch {
    return { ...DEFAULT };
  }
}

async function save(data) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

/** 列出端点。**不返回完整 key**，只给尾部四位。 */
export async function list() {
  const d = await load();
  return {
    current: d.current || '',
    endpoints: (d.endpoints || []).map((e) => ({
      id: e.id,
      name: e.name,
      provider: e.provider,
      baseURL: e.baseURL,
      model: e.model,
      keyTail: e.apiKey ? '****' + String(e.apiKey).slice(-4) : '',
      hasKey: !!e.apiKey,
    })),
  };
}

/** 取当前端点（**带完整 key**，只给后端用）。 */
export async function current() {
  const d = await load();
  const ep = (d.endpoints || []).find((e) => e.id === d.current) || d.endpoints?.[0];
  if (ep) return ep;
  /* 没有配置就退回 .env */
  return {
    id: 'env',
    name: '环境变量',
    provider: config.provider,
    baseURL: config.baseURL,
    model: config.model,
    apiKey: config.apiKey,
  };
}

/** 新增或更新一个端点。 */
export async function upsert({ id, name, provider, baseURL, model, apiKey }) {
  const d = await load();
  const key = id || 'm' + Date.now().toString(36);
  const idx = d.endpoints.findIndex((e) => e.id === key);
  const item = {
    id: key,
    name: name || model || '未命名',
    provider: provider || 'openai',
    baseURL: String(baseURL || '').replace(/\/+$/, ''),
    model: model || '',
    apiKey: apiKey || '',
  };
  if (idx >= 0) {
    /* 没传 key 就保留原来的（界面只显示尾四位，不能让它被清空） */
    if (!apiKey) item.apiKey = d.endpoints[idx].apiKey;
    d.endpoints[idx] = item;
  } else {
    d.endpoints.push(item);
    if (!d.current) d.current = key;
  }
  await save(d);
  return item;
}

/** 切换当前端点。 */
export async function select(id) {
  const d = await load();
  if (!d.endpoints.some((e) => e.id === id)) return false;
  d.current = id;
  await save(d);
  return true;
}

/** 删除。 */
export async function remove(id) {
  const d = await load();
  d.endpoints = d.endpoints.filter((e) => e.id !== id);
  if (d.current === id) d.current = d.endpoints[0]?.id || '';
  await save(d);
  return true;
}

/** 测连通：发一个最小请求，只看 HTTP 状态。 */
export async function test(ep) {
  const target = ep || (await current());
  const started = Date.now();
  try {
    const provider = target.provider || 'openai';
    let url;
    let headers = { 'Content-Type': 'application/json' };
    let body;

    if (provider === 'anthropic') {
      const root = String(target.baseURL || 'https://api.anthropic.com').replace(/\/+$/, '');
      url = /\/v1$/.test(root) ? root + '/messages' : root + '/v1/messages';
      headers['x-api-key'] = target.apiKey || '';
      headers['anthropic-version'] = '2023-06-01';
      body = { model: target.model, max_tokens: 4, messages: [{ role: 'user', content: 'hi' }] };
    } else if (provider === 'gemini') {
      const root = String(target.baseURL || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
      url = `${root}/v1beta/models/${encodeURIComponent(target.model)}:generateContent`;
      headers['x-goog-api-key'] = target.apiKey || '';
      body = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };
    } else {
      url = String(target.baseURL || '').replace(/\/+$/, '') + '/chat/completions';
      headers['Authorization'] = `Bearer ${target.apiKey || ''}`;
      body = { model: target.model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 4 };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const ms = Date.now() - started;
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      return { ok: false, ms, status: res.status, error: detail };
    }
    return { ok: true, ms, status: res.status };
  } catch (e) {
    return { ok: false, ms: Date.now() - started, error: e.message };
  }
}

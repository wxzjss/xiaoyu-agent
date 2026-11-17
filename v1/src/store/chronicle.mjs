/**
 * 岁月史书 —— 把会话内容记下来，让她能翻，但不是一股脑全塞。
 *
 * ────────────────────────────────────────────────────────────────
 * 要解决什么（主人原话）：
 *   「自动记录所有会话的全部上下文内容，ai可随时翻阅，
 *    但翻阅方式不能一股脑全看，而是能够支持索引，
 *    ai能搜索关键字，甚至可以有目录，有分类。」
 *
 * ── 为什么不能直接读会话 json ────────────────────────────────────
 * 会话文件是「当前状态」，会被压缩、回退、清空改掉。
 * 史书是「流水账」，写进去就不再变 —— 这是两本账，不能混。
 *
 * 存储：
 *   data/chronicle/index.json      索引（会话 → 标题/时间/条数）
 *   data/chronicle/<sessionId>.jsonl  正文，一行一条
 * ────────────────────────────────────────────────────────────────
 */
import { readFile, writeFile, appendFile, readdir, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DATA_DIR } from '../config.mjs';
import { info } from '../obs/log.mjs';

const DIR = join(DATA_DIR, 'chronicle');
const INDEX = join(DIR, 'index.json');

async function ensure() {
  if (!existsSync(DIR)) await mkdir(DIR, { recursive: true });
}

/**
 * 记一轮对话。
 * 幂等：同一轮的 msgId 已存在就不重复写。
 */
export async function record({ sessionId, sessionTitle, type, agentId, turnId, user, assistant }) {
  if (!sessionId || (!user && !assistant)) return { ok: false };
  await ensure();

  const stamp = Date.now();
  const line = JSON.stringify({
    t: stamp,
    turnId: turnId || '',
    user: String(user || '').slice(0, 4000),
    ai: String(assistant || '').slice(0, 8000),
  });

  /* turnId 已存在就跳过 —— 重试和回退会重复调用 */
  if (turnId && (await hasTurn(sessionId, turnId))) return { ok: false, reason: 'dup' };

  await appendFile(join(DIR, safeId(sessionId) + '.jsonl'), line + '\n', 'utf8');
  await touchIndex({ sessionId, sessionTitle, type, agentId, stamp });
  return { ok: true };
}

async function hasTurn(sessionId, turnId) {
  try {
    const text = await readFile(join(DIR, safeId(sessionId) + '.jsonl'), 'utf8');
    return text.includes(`"turnId":"${turnId}"`);
  } catch {
    return false;
  }
}

/** 更新索引里这一会话的元信息。 */
async function touchIndex({ sessionId, sessionTitle, type, agentId, stamp }) {
  const idx = await readIndex();
  const key = sessionId;
  const cur = idx.sessions[key] || { id: sessionId, turns: 0, firstAt: stamp };
  cur.title = sessionTitle || cur.title || '未命名';
  cur.type = type || cur.type || 'work';
  cur.agentId = agentId || cur.agentId || '';
  cur.turns = (cur.turns || 0) + 1;
  cur.lastAt = stamp;
  idx.sessions[key] = cur;
  idx.updatedAt = stamp;
  await writeFile(INDEX, JSON.stringify(idx, null, 2), 'utf8');
}

async function readIndex() {
  try {
    return JSON.parse(await readFile(INDEX, 'utf8'));
  } catch {
    return { version: 1, sessions: {}, updatedAt: 0 };
  }
}

/** 目录：列所有记过的会话。 */
export async function catalog({ limit = 100 } = {}) {
  const idx = await readIndex();
  const list = Object.values(idx.sessions || {})
    .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))
    .slice(0, limit)
    .map((s) => ({
      sessionId: s.id,
      title: s.title,
      type: s.type,
      agentId: s.agentId,
      turns: s.turns,
      firstAt: s.firstAt,
      lastAt: s.lastAt,
    }));
  return list;
}

/**
 * 搜索：关键词扫全部会话。
 * 返回带上下文的片段，不是整篇 —— 整篇会被 token 预算砍掉。
 */
export async function search({ keyword, limit = 20, sessionId = '' } = {}) {
  const kw = String(keyword || '').trim();
  if (!kw) return [];

  await ensure();
  const kwLower = kw.toLowerCase();
  const files = sessionId ? [safeId(sessionId) + '.jsonl'] : await listFiles();
  const hits = [];

  for (const f of files) {
    let text = '';
    try {
      text = await readFile(join(DIR, f), 'utf8');
    } catch {
      continue;
    }
    const sid = basename(f, '.jsonl');
    const lines = text.split('\n').filter(Boolean);
    for (const line of lines) {
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      const u = String(rec.user || '');
      const a = String(rec.ai || '');
      if (u.toLowerCase().includes(kwLower) || a.toLowerCase().includes(kwLower)) {
        hits.push({
          sessionId: sid,
          at: rec.t,
          /* 只给片段：关键词前后各 120 字 */
          snippet: makeSnippet(u, a, kwLower),
        });
        if (hits.length >= limit) return hits;
      }
    }
  }
  return hits;
}

function makeSnippet(user, ai, kw) {
  const src = ai.toLowerCase().includes(kw) ? ai : user;
  const idx = src.toLowerCase().indexOf(kw);
  if (idx < 0) return src.slice(0, 240);
  const from = Math.max(0, idx - 120);
  const to = Math.min(src.length, idx + kw.length + 120);
  return (from > 0 ? '…' : '') + src.slice(from, to) + (to < src.length ? '…' : '');
}

/** 读某个会话的某一段（按时间范围或最近 N 轮）。 */
export async function read({ sessionId, limit = 10, from = 0 } = {}) {
  try {
    const text = await readFile(join(DIR, safeId(sessionId) + '.jsonl'), 'utf8');
    const lines = text.split('\n').filter(Boolean);
    const slice = from > 0 ? lines.slice(from, from + limit) : lines.slice(-limit);
    return slice
      .map((l) => {
        try {
          const r = JSON.parse(l);
          return { at: r.t, user: r.user, ai: r.ai };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 统计（给界面用）。 */
export async function stats() {
  const idx = await readIndex();
  const sessions = Object.values(idx.sessions || {});
  return {
    sessions: sessions.length,
    turns: sessions.reduce((n, s) => n + (s.turns || 0), 0),
    lastAt: idx.updatedAt || 0,
  };
}

async function listFiles() {
  try {
    return (await readdir(DIR)).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return [];
  }
}

function safeId(id) {
  return String(id || '').replace(/[^\w-]/g, '_');
}

export const CHRONICLE_DIR = DIR;

/**
 * 会话信箱 —— 让不同会话里的她互相递话。
 *
 * ────────────────────────────────────────────────────────────────
 * 为什么是「信箱」不是「聊天」：
 * 两个会话各自在干活，直接打断对方等于把两边都搞乱。
 * 信箱是异步的：消息就放那儿，对方下次干活时顺手看一眼。
 *
 * ── 一条硬规矩 ─────────────────────────────────────────────────
 * **只递话，不递上下文**。收信方看不到发信方的聊天记录和文件，
 * 只能看到这封信本身。不然「递个话」就变成「全量同步」了。
 * ────────────────────────────────────────────────────────────────
 */
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const DIR = join(DATA_DIR, 'peer');
const FILE = join(DIR, 'mailbox.jsonl');

async function ensure() {
  if (!existsSync(DIR)) await mkdir(DIR, { recursive: true });
}

/** 发一封信。 */
export async function send({ from, fromTitle, to, text }) {
  const t = String(text || '').trim();
  if (!t) throw new Error('信不能是空的');
  if (!to) throw new Error('要写给谁？');
  if (to === from) throw new Error('不能给自己写信');

  await ensure();
  const mail = {
    id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    from,
    fromTitle: fromTitle || from,
    to,
    text: t.slice(0, 2000),
    at: Date.now(),
    read: false,
  };
  await appendFile(FILE, JSON.stringify(mail) + '\n', 'utf8');
  return mail;
}

/** 收信：某人收件箱里的未读（或全部）。 */
export async function inbox({ to, includeRead = false, limit = 20 } = {}) {
  await ensure();
  let text = '';
  try {
    text = await readFile(FILE, 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((m) => m && m.to === to && (includeRead || !m.read))
    .slice(-limit);
}

/** 标记已读。 */
export async function markRead(ids = []) {
  await ensure();
  let lines = [];
  try {
    lines = (await readFile(FILE, 'utf8')).split('\n').filter(Boolean);
  } catch {
    return 0;
  }
  const set = new Set(ids);
  let n = 0;
  const out = lines.map((l) => {
    try {
      const m = JSON.parse(l);
      if (set.has(m.id) && !m.read) {
        m.read = true;
        n++;
      }
      return JSON.stringify(m);
    } catch {
      return l;
    }
  });
  if (n) await writeFile(FILE, out.join('\n') + '\n', 'utf8');
  return n;
}

/** 谁给我发过信 / 我能写给谁 —— 需要会话列表，由调用方补上。 */
export async function contacts() {
  await ensure();
  let lines = [];
  try {
    lines = (await readFile(FILE, 'utf8')).split('\n').filter(Boolean);
  } catch {
    return [];
  }
  const seen = new Map();
  for (const l of lines) {
    try {
      const m = JSON.parse(l);
      seen.set(m.from, { id: m.from, title: m.fromTitle, at: m.at });
      if (!seen.has(m.to)) seen.set(m.to, { id: m.to, title: m.to });
    } catch {
      /* noop */
    }
  }
  return [...seen.values()];
}

export async function stats() {
  await ensure();
  let lines = [];
  try {
    lines = (await readFile(FILE, 'utf8')).split('\n').filter(Boolean);
  } catch {
    return { total: 0, unread: 0 };
  }
  let unread = 0;
  for (const l of lines) {
    try {
      if (!JSON.parse(l).read) unread++;
    } catch {
      /* noop */
    }
  }
  return { total: lines.length, unread };
}

export const PEER_DIR = DIR;

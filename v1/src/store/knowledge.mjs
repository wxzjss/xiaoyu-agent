/**
 * 知识库 —— 把踩过的坑固化成卡片。
 *
 * 为什么要这个（v0 的教训）：
 * 同一个坑踩三次 —— 因为第一次踩完只在当天的日志里写了一句，
 * 之后新会话从零开始，又把那个坑踩了一遍。
 *
 * 知识卡 = 一张能反复被翻到的「这事我遇到过」。
 * 和岁月史书的区别：史书是「当时聊了什么」，知识库是「学到什么」。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const DIR = join(DATA_DIR, 'knowledge');
const FILE = join(DIR, 'cards.json');

/** 卡片分类 —— 不给自由文本，避免「教程」「教学」「学习」三种写法并存。 */
export const CATEGORIES = ['坑', '做法', '配置', '命令', '概念', '偏好'];

async function ensure() {
  if (!existsSync(DIR)) await mkdir(DIR, { recursive: true });
}

async function readAll() {
  try {
    const j = JSON.parse(await readFile(FILE, 'utf8'));
    return Array.isArray(j.cards) ? j.cards : [];
  } catch {
    return [];
  }
}

async function writeAll(cards) {
  await ensure();
  await writeFile(FILE, JSON.stringify({ version: 1, cards, updatedAt: Date.now() }, null, 2), 'utf8');
}

/** 加一张卡。标题相同视为更新（不重复堆）。 */
export async function add({ title, body, category = '做法', tags = [], sessionId = '' }) {
  const t = String(title || '').trim();
  const b = String(body || '').trim();
  if (!t || !b) throw new Error('标题和内容都要有');

  const cards = await readAll();
  const cat = CATEGORIES.includes(category) ? category : '做法';
  const idx = cards.findIndex((c) => c.title === t);

  const card = {
    id: idx >= 0 ? cards[idx].id : 'k' + Date.now().toString(36),
    title: t,
    body: b.slice(0, 4000),
    category: cat,
    tags: Array.isArray(tags) ? tags.slice(0, 8).map(String) : [],
    from: sessionId || '',
    createdAt: idx >= 0 ? cards[idx].createdAt : Date.now(),
    updatedAt: Date.now(),
    hits: idx >= 0 ? cards[idx].hits || 0 : 0,
  };

  if (idx >= 0) cards[idx] = card;
  else cards.unshift(card);

  await writeAll(cards);
  return { ok: true, card, updated: idx >= 0 };
}

/** 列出来。 */
export async function list({ category = '', limit = 50 } = {}) {
  const cards = await readAll();
  const filtered = category ? cards.filter((c) => c.category === category) : cards;
  return filtered.slice(0, limit).map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    tags: c.tags,
    preview: String(c.body).slice(0, 100),
    updatedAt: c.updatedAt,
  }));
}

/** 搜。先按标签精确命中，再全文包含。 */
export async function search({ keyword, limit = 10 } = {}) {
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return [];
  const cards = await readAll();

  const scored = cards
    .map((c) => {
      let score = 0;
      if (c.title.toLowerCase().includes(kw)) score += 10;
      if ((c.tags || []).some((t) => String(t).toLowerCase().includes(kw))) score += 6;
      if (String(c.body).toLowerCase().includes(kw)) score += 3;
      /* 热度只在「真的命中了」之后当排序权重用。
         不能无条件加分 —— 否则搜什么都不相关的卡也会冒出来（实测踩过）。 */
      if (score > 0) score += Math.min(3, (c.hits || 0) / 5);
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  /* 记一次命中 —— 让有用的卡越用越靠前 */
  if (scored.length) {
    const cards2 = await readAll();
    for (const { c } of scored) {
      const t = cards2.find((x) => x.id === c.id);
      if (t) t.hits = (t.hits || 0) + 1;
    }
    await writeAll(cards2).catch(() => {});
  }

  return scored.map((x) => x.c);
}

/** 读全文。 */
export async function get(id) {
  const cards = await readAll();
  return cards.find((c) => c.id === id) || null;
}

/** 删。 */
export async function remove(id) {
  const cards = await readAll();
  const next = cards.filter((c) => c.id !== id);
  if (next.length === cards.length) return false;
  await writeAll(next);
  return true;
}

export async function stats() {
  const cards = await readAll();
  const byCat = {};
  for (const c of cards) byCat[c.category] = (byCat[c.category] || 0) + 1;
  return { total: cards.length, byCat };
}

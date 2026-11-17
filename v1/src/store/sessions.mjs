/**
 * 会话存储 —— 一个会话一个 JSON。
 *
 * 格式刻意做得扁平，方便用户自己用编辑器改：
 *   data/sessions/<id>.json
 */
import { readFile, writeFile, readdir, unlink, mkdir, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const DIR = join(DATA_DIR, 'sessions');

function fileOf(id) {
  const safe = String(id || '').replace(/[^\w-]/g, '_');
  if (!safe) throw new Error('会话 id 不合法');
  return join(DIR, safe + '.json');
}

async function ensure() {
  await mkdir(DIR, { recursive: true });
}

/**
 * 新建一个会话。
 *
 * type: 'work'（默认）| 'chat'
 *   work —— 有独立工作区，全套工具，用人设卡
 *   chat —— 没有工作区，只用聊天类工具，用 data/agents/<agentId>.md
 */
export async function create({ title = '新会话', model = '', type = 'work', agentId = '', workspace = '' } = {}) {
  await ensure();
  const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const now = Date.now();
  const kind = type === 'chat' ? 'chat' : 'work';
  const data = {
    kind: 'xiaoyu.session',
    version: 2,
    id,
    title,
    model,
    /** chat | work */
    type: kind,
    /** 聊天会话用哪个角色 */
    agentId: kind === 'chat' ? agentId || 'xiaoyu' : '',
    /** 工作会话的独立工作区（空 = 用全局默认） */
    workspace: kind === 'work' ? workspace || '' : '',
    /** 思考档位 */
    thinking: 'medium',
    /** 名字是不是 AI 起的 */
    titleAuto: false,
    /** 用户手动改过名 —— 锁死，AI 不许再动 */
    titleLocked: false,
    /** 自动命名试了几次（上限 3） */
    titleTries: 0,
    createdAt: now,
    updatedAt: now,
    messages: [],
    usage: { input: 0, output: 0, total: 0 },
  };
  await writeFile(fileOf(id), JSON.stringify(data, null, 2), 'utf8');
  return data;
}

/** 读一个会话（老的补默认字段）。 */
export async function load(id) {
  try {
    const s = JSON.parse(await readFile(fileOf(id), 'utf8'));
    /* 兼容 v1.0 的会话：没 type 的一律当工作会话 */
    if (!s.type) s.type = 'work';
    if (!s.agentId) s.agentId = '';
    if (!s.workspace) s.workspace = '';
    if (!s.thinking) s.thinking = 'medium';
    if (typeof s.titleAuto !== 'boolean') s.titleAuto = false;
    if (typeof s.titleLocked !== 'boolean') s.titleLocked = false;
    if (typeof s.titleTries !== 'number') s.titleTries = 0;
    return s;
  } catch {
    return null;
  }
}

/** 整份写回（会更新 updatedAt）。 */
export async function save(id, data) {
  await ensure();
  const next = { ...data, id, updatedAt: Date.now() };
  await writeFile(fileOf(id), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

/** 追加一条消息。 */
export async function appendMessage(id, msg) {
  const s = await load(id);
  if (!s) return null;
  s.messages.push(msg);
  return save(id, s);
}

/** 列表（只给元信息，不返回全部消息）。 */
export async function list() {
  await ensure();
  let files = [];
  try {
    files = await readdir(DIR);
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const s = JSON.parse(await readFile(join(DIR, f), 'utf8'));
      const st = await stat(join(DIR, f));
      out.push({
        id: s.id,
        title: s.title,
        model: s.model,
        type: s.type || 'work',
        agentId: s.agentId || '',
        messages: s.messages?.length || 0,
        updatedAt: s.updatedAt || st.mtimeMs,
      });
    } catch {
      /* 坏文件跳过 */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 删除。 */
export async function remove(id) {
  try {
    await unlink(fileOf(id));
    return true;
  } catch {
    return false;
  }
}

/** 改名。 */
/**
 * 手动改名 —— 顺便把名字锁上。
 *
 * 为什么要锁：用户一旦自己起过名，说明他在意这个名字。
 * 之后 AI 再自动改掉就是抢东西。
 */
export async function rename(id, title) {
  const s = await load(id);
  if (!s) return null;
  s.title = String(title || '').slice(0, 200) || s.title;
  s.titleLocked = true;
  s.titleAuto = false;
  return save(id, s);
}

/**
 * AI 自动改名 —— 只在「没锁 + 没超次数」时才写。
 * @returns {Promise<{ok:boolean, title?:string, reason?:string}>}
 */
export async function autoRename(id, title) {
  const s = await load(id);
  if (!s) return { ok: false, reason: 'no_session' };
  if (s.titleLocked) return { ok: false, reason: 'locked' };
  if (s.titleTries >= 3) return { ok: false, reason: 'tries_exhausted' };

  const clean = String(title || '').trim().slice(0, 60);
  if (!clean) {
    s.titleTries += 1;
    await save(id, s);
    return { ok: false, reason: 'empty' };
  }

  s.title = clean;
  s.titleAuto = true;
  s.titleLocked = false;
  s.titleTries += 1;
  await save(id, s);
  return { ok: true, title: clean };
}

/** 记一次失败尝试（模型没给出合格答案时用）。 */
export async function bumpTitleTries(id) {
  const s = await load(id);
  if (!s) return;
  s.titleTries = (s.titleTries || 0) + 1;
  await save(id, s);
}

/**
 * 清理空会话（兜底）。
 *
 * 为什么需要：前端切走时删是主路径，但程序崩了、强关机，
 * 前端来不及删，就会攒一堆空壳。
 *
 * @param {number} olderThanMs 只清创建时间早于这个的
 * @param {Set<string>} keep   要保留的会话 id（比如正在生成的）
 */
export async function purgeEmpty(olderThanMs = 24 * 60 * 60 * 1000, keep = new Set()) {
  await ensure();
  let files = [];
  try {
    files = await readdir(DIR);
  } catch {
    return { removed: 0 };
  }
  let removed = 0;
  const cutoff = Date.now() - olderThanMs;
  for (const f of files) {
    if (!f.endsWith('.json') || f.startsWith('_')) continue;
    const id = basename(f, '.json');
    if (keep.has(id)) continue;
    const s = await load(id);
    if (!s) continue;
    if ((s.messages?.length || 0) > 0) continue;
    if ((s.createdAt || 0) > cutoff) continue;
    try {
      await unlink(fileOf(id));
      removed++;
    } catch {
      /* noop */
    }
  }
  return { removed };
}

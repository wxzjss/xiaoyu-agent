/**
 * 会话存储 —— 一个会话一个 JSON。
 *
 * 格式刻意做得扁平，方便用户自己用编辑器改：
 *   data/sessions/<id>.json
 */
import { readFile, writeFile, readdir, unlink, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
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

/** 新建一个会话。 */
export async function create({ title = '新会话', model = '' } = {}) {
  await ensure();
  const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const now = Date.now();
  const data = {
    kind: 'xiaoyu.session',
    version: 2,
    id,
    title,
    model,
    createdAt: now,
    updatedAt: now,
    messages: [],
    usage: { input: 0, output: 0, total: 0 },
  };
  await writeFile(fileOf(id), JSON.stringify(data, null, 2), 'utf8');
  return data;
}

/** 读一个会话。 */
export async function load(id) {
  try {
    return JSON.parse(await readFile(fileOf(id), 'utf8'));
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
export async function rename(id, title) {
  const s = await load(id);
  if (!s) return null;
  s.title = String(title || '').slice(0, 200) || s.title;
  return save(id, s);
}

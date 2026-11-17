/**
 * 附件存储 —— 上传的东西先落盘，消息里只存引用。
 *
 * 为什么不把 base64 塞进消息：
 *   一个 5MB 的图 base64 之后 6.7MB，会话 json 直接爆掉，
 *   而且每次发给模型都要重传一遍。
 *
 * 目录：data/uploads/<sessionId>/<时间戳>-<安全文件名>
 */
import { writeFile, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const UPLOAD_DIR = join(DATA_DIR, 'uploads');
const OUTBOX_DIR = join(DATA_DIR, 'outbox');

/** 允许的类型（扩展名白名单）。 */
export const ALLOWED = new Set([
  // 图片
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg',
  // 文档
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.json', '.log',
  // 压缩包
  '.zip', '.7z', '.rar', '.tar', '.gz',
  // 视频
  '.mp4', '.mov', '.webm', '.mkv', '.avi',
  // 音频
  '.mp3', '.wav', '.m4a', '.ogg', '.flac',
]);

export const MAX_BYTES = 100 * 1024 * 1024; // 100MB

function safeName(name) {
  return String(name || 'file')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120);
}

/**
 * 存一个上传的文件。
 * @param {object} o
 * @param {string} o.sessionId
 * @param {string} o.name
 * @param {string} o.base64
 * @returns {Promise<{name,path,size,mime,kind}>}
 */
export async function save({ sessionId, name, base64 }) {
  const clean = safeName(name);
  const ext = extname(clean).toLowerCase();
  if (!ALLOWED.has(ext)) {
    throw new Error(`不支持这种文件类型：${ext || '（没有扩展名）'}`);
  }
  const buf = Buffer.from(String(base64 || ''), 'base64');
  if (!buf.length) throw new Error('文件是空的');
  if (buf.length > MAX_BYTES) throw new Error(`文件太大（${(buf.length / 1024 / 1024).toFixed(1)}MB），上限 100MB`);

  const sid = String(sessionId || 'default').replace(/[^\w-]/g, '_');
  const dir = join(UPLOAD_DIR, sid);
  await mkdir(dir, { recursive: true });

  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const file = join(dir, `${stamp}-${clean}`);
  await writeFile(file, buf);

  return {
    name: clean,
    path: file,
    size: buf.length,
    mime: mimeOf(ext),
    kind: kindOf(ext),
    url: `/api/uploads/${encodeURIComponent(sid)}/${encodeURIComponent(stamp + '-' + clean)}`,
  };
}

/** 读某个附件（给前端预览/下载）。 */
export function resolveUpload(sessionId, fileName) {
  const sid = String(sessionId || '').replace(/[^\w-]/g, '_');
  const f = safeName(fileName);
  const p = join(UPLOAD_DIR, sid, f);
  return existsSync(p) ? p : null;
}

/** 本会话的附件列表。 */
export async function list(sessionId) {
  const sid = String(sessionId || '').replace(/[^\w-]/g, '_');
  const dir = join(UPLOAD_DIR, sid);
  try {
    const files = await readdir(dir);
    const out = [];
    for (const f of files) {
      const st = await stat(join(dir, f)).catch(() => null);
      if (st) out.push({ file: f, size: st.size, at: st.mtimeMs });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 把 agent 要发的文件放进 outbox。
 * 只允许发工作区里的文件 —— 防止它把 .env / 密钥发出去。
 */
export async function putOutbox({ srcPath, workspace }) {
  const { resolve } = await import('node:path');
  const { relative, isAbsolute } = await import('node:path');
  const ws = resolve(workspace || '');
  const abs = isAbsolute(srcPath) ? resolve(srcPath) : resolve(ws, srcPath);

  const rel = relative(ws, abs);
  const inside = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  if (!inside) throw new Error('只能发工作区里的文件');

  /* 硬拦敏感文件：就算在工作区里也不许发 */
  const base = basename(abs).toLowerCase();
  const banned = ['.env', 'id_rsa', 'id_ed25519', '.npmrc', '.gitconfig', 'credentials'];
  if (banned.some((b) => base === b || base.startsWith(b + '.'))) {
    throw new Error('这类文件不允许外发');
  }

  const st = await stat(abs).catch(() => null);
  if (!st || !st.isFile()) throw new Error('文件不存在');

  await mkdir(OUTBOX_DIR, { recursive: true });
  const { copyFile } = await import('node:fs/promises');
  const name = safeName(base);
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const dst = join(OUTBOX_DIR, `${stamp}-${name}`);
  await copyFile(abs, dst);

  return {
    name,
    path: dst,
    size: st.size,
    mime: mimeOf(extname(name).toLowerCase()),
    url: `/api/outbox/${encodeURIComponent(stamp + '-' + name)}`,
  };
}

export function resolveOutbox(fileName) {
  const p = join(OUTBOX_DIR, safeName(fileName));
  return existsSync(p) ? p : null;
}

function mimeOf(ext) {
  return (
    {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.pdf': 'application/pdf',
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
      '.mp3': 'audio/mpeg',
      '.zip': 'application/zip',
      '.json': 'application/json',
      '.md': 'text/markdown',
      '.txt': 'text/plain',
    }[ext] || 'application/octet-stream'
  );
}

function kindOf(ext) {
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'].includes(ext)) return 'image';
  if (['.mp4', '.mov', '.webm', '.mkv', '.avi'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.m4a', '.ogg', '.flac'].includes(ext)) return 'audio';
  if (['.zip', '.7z', '.rar', '.tar', '.gz'].includes(ext)) return 'archive';
  return 'file';
}

export const UPLOAD_DIR_PATH = UPLOAD_DIR;
export const OUTBOX_DIR_PATH = OUTBOX_DIR;

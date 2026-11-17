/** search_files —— 按内容或文件名搜，直接给「路径:行号」。 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { pathInfo, fail } from '../_kit.mjs';

export const name = 'search_files';
export const group = 'fs';
export const risk = 'read';
export const description =
  '在目录里搜内容或文件名，返回「路径:行号: 那一行」。比 grep 快，不会把 node_modules 翻一遍。';

export const parameters = {
  type: 'object',
  properties: {
    query: { type: 'string', description: '要找的字符串（内容模式）或文件名片段（name 模式）' },
    path: { type: 'string', description: '从哪个目录开始，默认工作区根' },
    mode: { type: 'string', enum: ['content', 'name'], description: '默认 content' },
    maxResults: { type: 'number', description: '最多给多少条，默认 80' },
  },
  required: ['query'],
};

const SKIP_DIR = new Set(['node_modules', '.git', '.cache', 'dist', 'build', '.next', '.turbo', 'coverage']);
const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt', '.css', '.html', '.yml', '.yaml',
  '.sh', '.ps1', '.py', '.go', '.rs', '.java', '.c', '.h', '.cpp', '.sql', '.env', '.toml', '.ini',
]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

export async function run({ query, path = '.', mode = 'content', maxResults = 80 }) {
  const q = String(query || '');
  if (!q) return fail('query 不能为空');
  const { abs, inside } = pathInfo(path || '.');
  if (!inside) return fail(`目录在工作区外：${path}`);

  const limit = Math.min(Math.max(1, Number(maxResults) || 80), 500);
  const hits = [];
  let scanned = 0;

  async function walk(dir) {
    if (hits.length >= limit) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (hits.length >= limit) return;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIR.has(ent.name)) continue;
        await walk(full);
        continue;
      }
      if (mode === 'name') {
        if (ent.name.toLowerCase().includes(q.toLowerCase())) hits.push(full);
        continue;
      }
      /* content 模式：只读文本、限大小 */
      if (!TEXT_EXT.has(extname(ent.name).toLowerCase())) continue;
      let size = 0;
      try {
        size = (await stat(full)).size;
      } catch {
        continue;
      }
      if (size > MAX_FILE_BYTES) continue;
      scanned++;
      let text = '';
      try {
        text = await readFile(full, 'utf8');
      } catch {
        continue;
      }
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length && hits.length < limit; i++) {
        if (lines[i].includes(q)) hits.push(`${full}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
      }
    }
  }

  await walk(abs);
  if (!hits.length) return { text: `没找到「${q}」（扫了 ${scanned} 个文本文件）` };
  return { text: hits.join('\n') + (hits.length >= limit ? `\n…（到 ${limit} 条上限）` : '') };
}

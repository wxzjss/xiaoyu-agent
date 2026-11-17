/** list_dir —— 列目录。 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathInfo, fail } from '../_kit.mjs';

export const name = 'list_dir';
export const group = 'fs';
export const risk = 'read';
export const description = '列一个目录里的文件和子目录，带大小。跳过大目录（node_modules/.git 等）默认不展开。';

export const parameters = {
  type: 'object',
  properties: {
    path: { type: 'string', description: '目录路径，默认工作区根' },
    depth: { type: 'number', description: '展开几层，默认 1（只看当前层）' },
  },
  required: [],
};

const SKIP = new Set(['node_modules', '.git', '.cache', 'dist', 'build', '.next', '.turbo']);

export async function run({ path = '.', depth = 1 }) {
  const { abs, inside } = pathInfo(path || '.');
  if (!inside) return fail(`目录在工作区外：${path}`);

  const lines = [];
  const maxDepth = Math.min(Math.max(1, Number(depth) || 1), 3);
  let count = 0;

  async function walk(dir, level, prefix) {
    if (count > 500) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (e) {
      lines.push(`${prefix}[读不了：${e.message}]`);
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (count++ > 500) {
        lines.push(`${prefix}…（超过 500 项，已截断）`);
        return;
      }
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        lines.push(`${prefix}${ent.name}/`);
        if (level < maxDepth && !SKIP.has(ent.name)) await walk(full, level + 1, prefix + '  ');
      } else {
        let size = 0;
        try {
          size = (await stat(full)).size;
        } catch {
          /* noop */
        }
        lines.push(`${prefix}${ent.name}  ${fmtSize(size)}`);
      }
    }
  }

  await walk(abs, 1, '');
  return { text: lines.join('\n') || '（空目录）' };
}

function fmtSize(n) {
  if (n < 1024) return n + 'B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + 'K';
  return (n / 1024 / 1024).toFixed(1) + 'M';
}

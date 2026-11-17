/** note —— 往会话便签里追加一条。 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../../config.mjs';

export const name = 'note';
export const group = 'meta';
export const risk = 'write';
export const description = '记一条便签（想法、待办、临时结论）。按会话存，list 看全部。';

export const parameters = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['add', 'list'], description: '默认 add' },
    text: { type: 'string', description: 'add 时的内容' },
  },
  required: [],
};

const DIR = join(DATA_DIR, 'notes');

function fileOf(ctx) {
  const id = String(ctx?.sessionId || 'default').replace(/[^\w-]/g, '_');
  return join(DIR, id + '.md');
}

export async function run({ action = 'add', text = '' }, ctx = {}) {
  const file = fileOf(ctx);
  if (action === 'list') {
    try {
      const t = await readFile(file, 'utf8');
      return { text: t.trim() || '（没有便签）' };
    } catch {
      return { text: '（没有便签）' };
    }
  }

  const t = String(text || '').trim();
  if (!t) return { text: '【失败】text 不能为空', isError: true };

  await mkdir(DIR, { recursive: true });
  let old = '';
  try {
    old = await readFile(file, 'utf8');
  } catch {
    /* 新建 */
  }
  const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
  await writeFile(file, old + `\n- [${stamp}] ${t}\n`, 'utf8');
  return { text: '记下了' };
}

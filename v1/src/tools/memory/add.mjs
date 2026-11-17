/** memory_add —— 往会话记忆本子里写一条摘要。 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../../config.mjs';

export const name = 'memory_add';
export const group = 'memory';
export const risk = 'write';
export const description =
  '往这个会话的记忆本子里写一条。写「值得下轮还记得的结论」，不要写流水账。' +
  '记忆每轮都会拼进系统提示，所以它很贵 —— 只写真正有用的。';

export const parameters = {
  type: 'object',
  properties: {
    text: { type: 'string', description: '一句话摘要' },
    kind: { type: 'string', enum: ['fact', 'todo', 'state'], description: '默认 fact' },
  },
  required: ['text'],
};

const DIR = join(DATA_DIR, 'memory');
const MAX_LINES = 80;

export function memoryPath(sessionId) {
  const id = String(sessionId || 'default').replace(/[^\w-]/g, '_');
  return join(DIR, id + '.md');
}

export async function run({ text = '', kind = 'fact' }, ctx = {}) {
  const t = String(text || '').trim();
  if (!t) return { text: '【失败】text 不能为空', isError: true };

  const file = memoryPath(ctx.sessionId);
  await mkdir(DIR, { recursive: true });

  let old = '';
  try {
    old = await readFile(file, 'utf8');
  } catch {
    old = '# 会话记忆\n\n## 滚动摘要\n';
  }

  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const tag = kind === 'todo' ? '待办' : kind === 'state' ? '状态' : '摘要';
  const line = `- [${stamp}] ${tag}：${t}`;

  let next = old.trimEnd() + '\n' + line + '\n';

  /* 超过 80 条就把最旧的挪到归档段 */
  const lines = next.split('\n');
  const memLines = lines.filter((l) => /^- \[\d{4}-/.test(l));
  if (memLines.length > MAX_LINES) {
    const drop = memLines.slice(0, memLines.length - MAX_LINES);
    for (const d of drop) {
      next = next.replace(d + '\n', '');
    }
    next = next.trimEnd() + '\n\n## 归档\n' + drop.join('\n') + '\n';
  }

  await writeFile(file, next, 'utf8');
  return { text: `记下了（${memLines.length > MAX_LINES ? MAX_LINES : memLines.length} 条）` };
}

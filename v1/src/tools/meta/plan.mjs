/** plan —— 任务清单：先列后做，做完打勾。 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../../config.mjs';

export const name = 'plan';
export const group = 'meta';
export const risk = 'read';
export const description =
  '维护当前会话的任务清单。开始干复杂活之前先 add 列出来；做完一项就 done 打勾。' +
  'list 看现在有哪些。清单是给你自己用的，别拿它当汇报。';

export const parameters = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['add', 'done', 'list', 'clear'], description: '默认 list' },
    items: { type: 'array', items: { type: 'string' }, description: 'add 时的条目' },
    index: { type: 'number', description: 'done 时的序号（从 1 开始）' },
  },
  required: [],
};

const DIR = join(DATA_DIR, 'plans');

function fileOf(ctx) {
  const id = String(ctx?.sessionId || 'default').replace(/[^\w-]/g, '_');
  return join(DIR, id + '.json');
}

async function load(ctx) {
  try {
    return JSON.parse(await readFile(fileOf(ctx), 'utf8'));
  } catch {
    return { items: [] };
  }
}

async function save(ctx, data) {
  await mkdir(DIR, { recursive: true });
  await writeFile(fileOf(ctx), JSON.stringify(data, null, 2), 'utf8');
}

export async function run({ action = 'list', items = [], index = 0 }, ctx = {}) {
  const data = await load(ctx);

  if (action === 'clear') {
    await save(ctx, { items: [] });
    return { text: '清单已清空' };
  }

  if (action === 'add') {
    const arr = Array.isArray(items) ? items : [items];
    for (const it of arr) {
      const t = String(it || '').trim();
      if (t) data.items.push({ text: t, done: false });
    }
    await save(ctx, data);
    return { text: render(data) };
  }

  if (action === 'done') {
    const i = Number(index) - 1;
    if (!data.items[i]) return { text: `没有第 ${index} 项`, isError: true };
    data.items[i].done = true;
    await save(ctx, data);
    return { text: render(data) };
  }

  return { text: render(data) };
}

function render(d) {
  if (!d.items.length) return '（清单是空的。要干复杂活就先 add）';
  return d.items.map((it, i) => `${it.done ? '[x]' : '[ ]'} ${i + 1}. ${it.text}`).join('\n');
}

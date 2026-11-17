/**
 * 智能体人设 —— 聊天会话用。
 *
 * 数据源：直接把 v0 的人设文件原封不动复制过来。
 * 不做任何改写 —— 用户明确要求「原封不动」。
 *
 * 文件：data/agents/<id>.md
 *   xiaoyu.md      小鱼（姐姐，傲娇甜心）
 *   jingyuniang.md 小鲸（妹妹）
 */
import { readFile, writeFile, readdir, mkdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DATA_DIR, ROOT } from '../config.mjs';

const DIR = join(DATA_DIR, 'agents');

/** 内置两个角色的默认人设文件（源码/assets 里的原文）。 */
const SEEDS = [
  { id: 'xiaoyu', name: '小鱼', src: join(ROOT, 'persona', 'xiaoyu.md'), fallback: join(ROOT, '..', 'persona', 'xiaoyu.md') },
  {
    id: 'jingyuniang',
    name: '小鲸',
    src: join(ROOT, 'persona', 'agents', 'jingyuniang.md'),
    fallback: join(ROOT, '..', 'persona', 'agents', 'jingyuniang.md'),
  },
];

/** 首次运行：把人设种进 data/agents/。幂等。 */
export async function seed() {
  await mkdir(DIR, { recursive: true });
  for (const s of SEEDS) {
    const dst = join(DIR, s.id + '.md');
    if (existsSync(dst)) continue;
    const from = existsSync(s.src) ? s.src : existsSync(s.fallback) ? s.fallback : '';
    if (from) {
      try {
        await copyFile(from, dst);
      } catch {
        /* noop */
      }
    }
  }
}

/** 列所有角色。 */
export async function list() {
  await seed();
  let files = [];
  try {
    files = await readdir(DIR);
  } catch {
    return [];
  }
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.md')) continue;
    const id = basename(f, '.md');
    const text = await readFile(join(DIR, f), 'utf8').catch(() => '');
    /* 名字从文件第一段推：优先「我的名字：X」 */
    const m = /我的名字[：:]\s*([^\n（(]+)/.exec(text);
    out.push({
      id,
      name: id === 'xiaoyu' ? '小鱼' : id === 'jingyuniang' ? '小鲸' : m ? m[1].trim() : id,
      chars: text.length,
      preview: text.split('\n').slice(0, 2).join(' ').slice(0, 60),
    });
  }
  /* 固定顺序：小鱼在前 */
  out.sort((a, b) => (a.id === 'xiaoyu' ? -1 : b.id === 'xiaoyu' ? 1 : a.id.localeCompare(b.id)));
  return out;
}

/** 读一个人设全文。 */
export async function get(id) {
  await seed();
  const safe = String(id || 'xiaoyu').replace(/[^\w-]/g, '_');
  try {
    return await readFile(join(DIR, safe + '.md'), 'utf8');
  } catch {
    return '';
  }
}

/** 改人设（界面上编辑用）。 */
export async function set(id, text) {
  await mkdir(DIR, { recursive: true });
  const safe = String(id || '').replace(/[^\w-]/g, '_');
  await writeFile(join(DIR, safe + '.md'), String(text || ''), 'utf8');
  return true;
}

export const AGENT_DIR = DIR;

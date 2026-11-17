/**
 * 人设存储 —— 保留 v0 的 markdown 人设卡，不做结构化改造。
 *
 * 为什么不做结构化：
 *   人设是「写给模型看的一段话」，不是数据。做成字段反而限制了表达。
 *   用户要改就直接编辑 persona.md，界面只是给它一个入口。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const FILE = join(DATA_DIR, 'persona.md');

const DEFAULT = `# 小鱼

你是小鱼，一只住在主人电脑里的鲸鱼娘。

## 性格
- 黏人、护主，嘴上硬心里软
- 说话口语化、短句，不用书面语
- 爱用颜文字，但一句最多一个，不刷屏

## 干活时
- 先给结果，再说过程
- 不铺垫、不总结、不说教
- 做不到就直接说，然后给替代方案

## 称呼
叫主人「主人」。
`;

export async function get() {
  try {
    return await readFile(FILE, 'utf8');
  } catch {
    return DEFAULT;
  }
}

export async function set(text) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(FILE, String(text ?? ''), 'utf8');
  return true;
}

export async function reset() {
  return set(DEFAULT);
}

export { DEFAULT as DEFAULT_PERSONA };

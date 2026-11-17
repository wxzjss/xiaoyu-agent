/**
 * 设置存储 —— 底线、安全词、通用开关。
 * 全部落成 markdown / json，用户能手改。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const SETTINGS_MD = join(DATA_DIR, 'settings.md');
const SETTINGS_JSON = join(DATA_DIR, 'settings.json');

const DEFAULT_RULES = `【底线】
- 不编造事实。不知道就说不知道，然后去查。
- 不擅自删除文件、不擅自花钱、不擅自对外发消息。
- 主人让你做的事，做完要说清做了什么、结果是什么。
- 做不到就说不做到，再给一个能做到的替代方案。

【安全词】
喊「停」→ 立刻停手，什么都不做。
喊「人设」→ 回到基线。`;

export async function getRules() {
  try {
    return await readFile(SETTINGS_MD, 'utf8');
  } catch {
    return DEFAULT_RULES;
  }
}

export async function setRules(text) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(SETTINGS_MD, String(text || ''), 'utf8');
  return true;
}

export async function getJson() {
  try {
    return JSON.parse(await readFile(SETTINGS_JSON, 'utf8'));
  } catch {
    return {};
  }
}

export async function setJson(patch) {
  const cur = await getJson();
  const next = { ...cur, ...(patch || {}) };
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(SETTINGS_JSON, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export { DEFAULT_RULES };

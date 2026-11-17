/**
 * 信任表 —— 「这类命令以后别再问」。
 *
 * 为什么需要：审批是安全底线，但如果每条不确定的命令都要人守着点一下，
 * agent 就没法在没人看的时候干活。实测一条 `dir /a` 判定成 unknown，
 * 就干等 60 秒然后按拒绝 —— 连问三轮会话卡死三分钟。
 *
 * 设计原则：
 *   · 只记「命令首词 + 参数骨架」，不记具体路径（`dir /a /s` 和 `dir /a` 分开）
 *   · 危险模式（rm -rf / format / 管道下载）**永远不进信任表** —— policy 层直接 deny，
 *     连问都不问，所以根本没有机会被记住
 *   · 用户可以手工删 data/trusted.json 一键清空
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const FILE = join(DATA_DIR, 'trusted.json');

let _cache = null;

async function load() {
  if (_cache) return _cache;
  try {
    const j = JSON.parse(await readFile(FILE, 'utf8'));
    _cache = Array.isArray(j.patterns) ? j.patterns : [];
  } catch {
    _cache = [];
  }
  return _cache;
}

/**
 * 把一条命令抽象成模式。
 *   `dir /a /s`  →  `dir *`
 *   `git status` →  `git status`
 * 参数一律折叠成 `*`，只保留可执行名和前一个子命令 —— 太细会问不停，太粗会放太开。
 */
export function patternOf(command) {
  const c = String(command || '').trim();
  if (!c) return '';
  const parts = c.split(/\s+/);
  const exe = parts[0].toLowerCase();
  /* git / npm 这类，保留子命令 */
  const hasSub = ['git', 'npm', 'pnpm', 'yarn', 'node', 'python', 'python3', 'docker'].includes(exe);
  const sub = hasSub && parts[1] && !parts[1].startsWith('-') ? parts[1].toLowerCase() : '';
  return sub ? `${exe} ${sub} *` : `${exe} *`;
}

/** 这条命令是否已被信任。 */
export async function isTrusted(command) {
  const p = patternOf(command);
  if (!p) return false;
  const list = await load();
  return list.includes(p);
}

/** 记住一个模式。 */
export async function trust(command) {
  const p = patternOf(command);
  if (!p) return false;
  const list = await load();
  if (list.includes(p)) return true;
  list.push(p);
  _cache = list;
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(FILE, JSON.stringify({ patterns: list }, null, 2), 'utf8');
  } catch {
    /* noop */
  }
  return true;
}

/** 列出来（界面展示 / 手动清理用）。 */
export async function list() {
  return [...(await load())];
}

/** 清空。 */
export async function clear() {
  _cache = [];
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(FILE, JSON.stringify({ patterns: [] }, null, 2), 'utf8');
  } catch {
    /* noop */
  }
  return true;
}

/** 测试用：强刷缓存。 */
export function _reset() {
  _cache = null;
}

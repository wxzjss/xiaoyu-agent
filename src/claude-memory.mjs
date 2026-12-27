/**
 * Claude Code 风格「用户级记忆」：~/.claude/CLAUDE.md（1.1.43）。
 *
 * Claude Code 的记忆分两层：
 *   · 用户级：~/.claude/CLAUDE.md —— 对「所有项目」都生效的个人偏好/约定；
 *   · 项目级：工作区根 / 上级目录的 CLAUDE.md（或 AGENTS.md）—— 已由
 *     harness/project-docs.mjs 负责（2026-11-26 加的分层项目指令）。
 *
 * 这里补上用户级那一层：只在文件存在且非空时注入；不存在 -> 返回空串，
 * 上下文前缀一个字节都不变（对缓存和既有门禁零影响）。
 *
 * 环境变量 CLAUDE_USER_MEMORY_PATH 可指定别的路径（门禁用）。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CLAUDE_USER_MEMORY_TITLE = '【我的全局约定（~/.claude/CLAUDE.md · Claude Code 用户级记忆）】';
/** 注入上限：超了截断并留话（别把用户级约定变成上下文大头） */
export const CLAUDE_USER_MEMORY_MAX = 8000;

export function claudeUserMemoryPath() {
  const custom = String(process.env.CLAUDE_USER_MEMORY_PATH ?? '').trim();
  if (custom) return custom;
  try { return join(homedir(), '.claude', 'CLAUDE.md'); } catch { return ''; }
}

/**
 * 拼出用户级记忆块。没有文件 / 空文件 / 读失败 -> ''（不抛错、不注水）。
 * @returns {string}
 */
export function claudeMemoryBlock() {
  try {
    if (['0', 'false', 'off', 'no'].includes(String(process.env.CLAUDE_USER_MEMORY ?? '').trim().toLowerCase())) return '';
    const p = claudeUserMemoryPath();
    if (!p || !existsSync(p)) return '';
    const st = statSync(p);
    if (!st.isFile() || st.size === 0 || st.size > 512 * 1024) return '';
    let txt = readFileSync(p, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    if (!txt) return '';
    if (txt.length > CLAUDE_USER_MEMORY_MAX) {
      txt = txt.slice(0, CLAUDE_USER_MEMORY_MAX) + '\n……（后面还有 ' + (txt.length - CLAUDE_USER_MEMORY_MAX) + ' 字没放进来）';
    }
    return CLAUDE_USER_MEMORY_TITLE + '\n\n' + txt;
  } catch {
    return '';
  }
}

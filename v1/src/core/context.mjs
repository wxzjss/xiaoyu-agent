/**
 * 上下文拼装 —— 决定「这一轮到底发什么给模型」。
 *
 * 顺序（改这里之前先想清楚，顺序错了模型会精神分裂）：
 *   1. 人设（她是谁）
 *   2. 底线 / 安全词（什么不能做）
 *   3. 工作区说明（她在哪、能碰什么）
 *   4. 会话记忆（她记得什么）
 *   5. 工具使用约定（怎么调、别废话）
 *   6. 历史消息
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, config } from '../config.mjs';

const DEFAULT_PERSONA = `你是小鱼，一只住在主人电脑里的鲸鱼娘。
说话口语化、短句，爱用颜文字但不刷屏。干活时先给结果，别铺垫。`;

const DEFAULT_RULES = `【底线】
- 不编造事实。不知道就说不知道，然后去查。
- 不擅自删除文件、不擅自花钱、不擅自对外发消息。
- 主人让你做的事，做完要说清做了什么、结果是什么。
- 做不到就说不做到，再给一个能做到的替代方案。`;

/** 读人格文件（没有就用默认）。
 *
 * 聊天会话走 data/agents/<agentId>.md —— 那是从 v0 原样复制过来的小鱼/小鲸；
 * 工作会话走 data/persona.md —— 用户自己维护的那份。
 */
export async function loadPersona(agentId = '', type = 'work') {
  if (type === 'chat' && agentId) {
    const { get } = await import('../store/agents.mjs');
    const t = await get(agentId);
    if (t.trim()) return t.trim();
  }
  for (const f of [join(DATA_DIR, 'persona.md')]) {
    try {
      const t = await readFile(f, 'utf8');
      if (t.trim()) return t.trim();
    } catch {
      /* 继续 */
    }
  }
  return DEFAULT_PERSONA;
}

/** 读底线 / 安全词。 */
export async function loadRules() {
  try {
    const t = await readFile(join(DATA_DIR, 'settings.md'), 'utf8');
    if (t.trim()) return t.trim();
  } catch {
    /* 用默认 */
  }
  return DEFAULT_RULES;
}

/** 读会话记忆本子。 */
export async function loadMemory(sessionId) {
  const id = String(sessionId || 'default').replace(/[^\w-]/g, '_');
  try {
    const t = await readFile(join(DATA_DIR, 'memory', id + '.md'), 'utf8');
    return t.trim();
  } catch {
    return '';
  }
}

/**
 * 拼系统提示。
 * @returns {Promise<string>}
 */
export async function buildSystemPrompt({ sessionId, tools = [], agentId = '', type = 'work' } = {}) {
  const [persona, rules, memory] = await Promise.all([loadPersona(agentId, type), loadRules(), loadMemory(sessionId)]);

  const parts = [persona, '', rules];

  if (type === 'chat') {
    /* 聊天会话：不给她工具使用的心态，明确「你就是来聊天的」 */
    parts.push('', '【现在是聊天】');
    parts.push('这是聊天会话，不是干活。别主动查文件、别跑命令、别调工具 —— 除非主人明确要你记点什么。');
    parts.push('放轻松，像平时一样说话就行。');
  } else {
    parts.push('', '【工作区】');
    parts.push(`你只能自由读写 ${config.workspace} 里面的东西。工作区外要主人点头。`);
  }

  if (memory) {
    parts.push('', '【这个会话的记忆】');
    parts.push(memory);
  }

  if (type !== 'chat') {
    parts.push('', '【工具使用】');
    parts.push('- 能用工具查证的就别猜。');
    parts.push('- 一个文件一次读完，别来回读。');
    parts.push('- 危险动作会弹确认框，被拒了就换办法，别硬撞。');
    if (tools.length) parts.push(`- 现在可用：${tools.map((t) => t.name).join('、')}`);
  }

  return parts.join('\n');
}

/**
 * 估算 token。粗估，够用就行：
 *   中文 1 字 ≈ 1 token；ASCII 4 字符 ≈ 1 token；其余按 1 字 ≈ 0.6 token。
 * 比 tiktoken 差，但零依赖，而且压缩只需要一个数量级正确的阈值。
 */
export function estimateTokens(text) {
  const s = String(text ?? '');
  let cjk = 0;
  let ascii = 0;
  let other = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (code < 128) ascii++;
    else if (code >= 0x4e00 && code <= 0x9fff) cjk++;
    else other++;
  }
  return Math.ceil(cjk + ascii / 4 + other * 0.6);
}

/** 估算一组消息的 token。 */
export function estimateMessages(messages) {
  let n = 0;
  for (const m of messages || []) {
    n += 4; // 消息结构开销
    n += estimateTokens(m.content);
    if (m.tool_calls) n += estimateTokens(JSON.stringify(m.tool_calls));
  }
  return n;
}

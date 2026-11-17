/**
 * 自动命名 —— 会话聊到第 10 条还没名字，让 AI 自己起一个。
 *
 * ────────────────────────────────────────────────────────────────
 * 为什么要这个：
 * 会话一多，列表里全是「新会话」「在吗」「帮我看看」——
 * 三天后自己都认不出哪个是哪个。让 AI 读完内容起个名，
 * 比用户手动改更省事，而且它记得当时在聊什么。
 *
 * ── 三条防线 ─────────────────────────────────────────────────────
 * 1. 只触发一次（第 10 条用户消息时），不是每轮都试 —— 省钱且不烦
 * 2. 用户手动改过名就永久锁死 —— 那是他的东西
 * 3. 失败最多 3 次就放弃 —— 模型抽风时不能无限重试
 * ────────────────────────────────────────────────────────────────
 */
import { complete } from '../llm/index.mjs';
import * as sessions from '../store/sessions.mjs';
import * as agents from '../store/agents.mjs';
import { info, warn } from '../obs/log.mjs';

/** 触发阈值：用户发了这么多条才开始想起来起名。 */
export const TITLE_AFTER = 10;

/** 最多试几次。 */
export const MAX_TRIES = 3;

/**
 * 该不该自动命名这个会话。
 * @returns {{should:boolean, reason?:string}}
 */
export function shouldAutoName(session) {
  if (!session) return { should: false, reason: 'no_session' };
  if (session.titleLocked) return { should: false, reason: 'locked' };
  if ((session.titleTries || 0) >= MAX_TRIES) return { should: false, reason: 'tries_exhausted' };

  const userCount = (session.messages || []).filter((m) => m.role === 'user').length;
  if (userCount < TITLE_AFTER) return { should: false, reason: 'not_enough' };

  /* 已经起过一次就不重复起 —— 除非内容大变（这里不做，保持简单可预期） */
  if (session.titleAuto) return { should: false, reason: 'already_auto' };

  return { should: true };
}

/**
 * 让 AI 起名。
 *
 * 提示词按角色分两套 —— 小鱼和小鲸起名的语气不一样，
 * 这也是「同一个人设贯穿到底」的一部分。
 */
export async function suggestName(session, endpoint) {
  const msgs = (session.messages || []).filter((m) => m.role === 'user' || m.role === 'assistant').slice(-10);

  const lines = msgs.map((m) => `${m.role === 'user' ? '主人' : '我'}：${String(m.content || '').slice(0, 300)}`).join('\n');

  const who = session.type === 'chat' && session.agentId ? await agents.get(session.agentId) : '';
  const personaHint = who ? who.slice(0, 400) : '';

  const sys = [
    personaHint ? `【你的人设摘要】\n${personaHint}\n` : '',
    '你的任务是给这段对话起一个标题。',
    '',
    '要求：',
    '- 4 到 8 个字',
    '- 用【】包起来，比如【深夜改代码】【又在摸鱼】',
    '- 抓住这段对话最主要在干什么',
    '- 只输出标题本身，不要解释，不要引号，不要标点',
    '- 语气跟你的人设一致（你会撒娇就允许带一点）',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await complete({
    endpoint,
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: `这段对话：\n${lines}\n\n起个标题。` },
    ],
    maxTokens: 40,
    temperature: 0.8,
  });

  return cleanTitle(res.text);
}

/** 从模型输出里抠出标题。抠不出来返回空串。 */
export function cleanTitle(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';

  /* 优先取【】里的 */
  const m = /【([^】]{2,20})】/.exec(s);
  if (m) return `【${m[1].trim()}】`;

  /* 没有括号：取第一行，去掉引号和标点 */
  const first = s.split(/\r?\n/)[0].replace(/^["'「『]|["'」』。，,.:：]+$/g, '').trim();
  if (first.length >= 2 && first.length <= 20) return `【${first}】`;

  return '';
}

/**
 * 走一遍完整流程：判断 → 起名 → 写入。
 * 失败不抛异常（不能让起名把正常对话搞崩）。
 */
export async function maybeAutoName(session, endpoint) {
  const { should, reason } = shouldAutoName(session);
  if (!should) return { ok: false, reason };

  try {
    const title = await suggestName(session, endpoint);
    if (!title) {
      await sessions.bumpTitleTries(session.id);
      warn('autoName', 'empty_result', { session: session.id });
      return { ok: false, reason: 'empty_result' };
    }
    const r = await sessions.autoRename(session.id, title);
    info('autoName', 'done', { session: session.id, title, ok: r.ok });
    return r.ok ? { ok: true, title } : { ok: false, reason: r.reason };
  } catch (e) {
    await sessions.bumpTitleTries(session.id);
    warn('autoName', 'failed', { session: session.id, message: e.message });
    return { ok: false, reason: 'error', message: e.message };
  }
}

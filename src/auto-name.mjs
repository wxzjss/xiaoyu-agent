import { renameSession } from './sessions-core.mjs';
import { streamChat } from './llm.mjs';

/**
 * 十句之后按上下文自动起名。
 *
 * 【2026-11-18 主人要求】
 * 「把【会话起名】改为：当用户累计发出十句消息后，如果用户没有手动改过会话名，
 *   那么就调用当前会话 API 根据当前会话上下文内容给会话改名」
 *
 * 【为什么这么改】
 *
 * 现在的规矩是「第一轮看到『新会话』就自己起一个」—— 可她第一轮只看到**一句话**。
 * 一句话信息太少，起出来的名字经常跟后面真正干的事对不上（主人早前抱怨过这一点，
 * 2026-11-16 甚至把「按最后一句自动改名」那版删了）。十句之后上下文够了，
 * 这时候起的名字才真的像「这个会话在干什么」。
 *
 * 【谁说了算】
 *   · 主人手动改过（titleBy === 'user'）→ **永不覆盖**。这是他起的名字。
 *   · 她自己用 rename_session 起的（'ai'）→ 十句后可以被这次自动改名换掉。
 *   · 已经自动起过（'auto'）→ 不再重复起，免得每轮都调一次模型。
 *   · 老会话没有 titleBy → 读盘时当成 'user'，不动。
 *
 * 【为什么用「≥10 且没起过」而不是「正好第 10 句」】
 * 第 10 句那一轮可能被停掉 / 报错 / 进程被杀，正好撞上的话就永远错过去了。
 * 用「只要过了 10 句、还没自动起过」就补一次，漏不掉。
 */

export const AUTO_NAME_AFTER = 10;

/** 把模型吐出来的东西收拾成一个能当名字的短串 */
export function cleanName(raw) {
  let s = String(raw || '');
  /* 只取第一行 —— 它有时候会先解释一句再给名字 */
  s = s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '';
  /* 去掉常见包裹：引号、书名号、方括号、末尾标点 */
  s = s.replace(/^[「『"'“”‘’《【\[(]+/, '').replace(/[」』"'“”‘’》】\])]+$/, '');
  s = s.replace(/^名字[:：]\s*/, '');
  /* 它爱加 markdown 强调（**名字**），去掉星号和反引号 */
  s = s.replace(/[*`_~#]/g, '');
  s = s.replace(/[。．.!！?？,，;；:：]+$/, '');
  s = s.replace(/\s+/g, '').trim();
  /* 太长就截 —— 侧栏放不下，而且长名字会挤掉别的会话 */
  if (s.length > 12) s = s.slice(0, 12);
  /* 太短 / 明显是废话就不要 */
  if (s.length < 2) return '';
  if (/^(会话|名字|标题|无|未知|新会话)$/.test(s)) return '';
  return s;
}

/** 从会话里挑一段「能看出在干什么」的上下文（不是全量，太长没意义还费钱） */
function excerptOf(session, maxChars = 2400) {
  const ms = Array.isArray(session && session.messages) ? session.messages : [];
  const picked = [];
  for (const m of ms) {
    if (!m || m.context) continue;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (m._sysNote) continue;
    const body = typeof m.content === 'string' ? m.content.trim() : '';
    if (!body) continue;
    /* 每条掐一下：主人的长需求留前 300 字，她的回复留前 200 字 */
    const cap = m.role === 'user' ? 300 : 200;
    picked.push((m.role === 'user' ? '主人：' : '她：') + (body.length > cap ? body.slice(0, cap) + '…' : body));
  }
  /* 从后往前凑，凑够 maxChars 为止（后面的话更能代表当前在干什么） */
  const out = [];
  let total = 0;
  for (let i = picked.length - 1; i >= 0; i--) {
    if (total + picked[i].length > maxChars) break;
    out.unshift(picked[i]);
    total += picked[i].length;
  }
  return out.join('\n');
}

/** 问模型要一个名字（一次性、低温度、短输出） */
async function askName(sid, excerpt) {
  const messages = [
    {
      role: 'system',
      content: '你只做一件事：给一段对话起个名字。'
        + '只输出名字本身 —— 不要解释、不要引号、不要标点、不要换行。',
    },
    {
      role: 'user',
      content: '下面是这个会话的内容：\n\n' + excerpt
        + '\n\n给这个会话起个名字：2~8 个字，要让人一眼看出这段对话在干什么、在做什么东西。只回名字。',
    },
  ];
  /**
   * 【2026-11-18 加·超时】
   *
   * 实测踩到：上游慢的时候这次调用能挂到 **200 秒还没回**（探针直接被我掐了）。
   * 它是个后台任务（不 await），挂在那儿虽然不挡主人说话，但会一直占着一个连接、
   * 而且这一轮的名字就永远起不来了。
   *
   * 给 30 秒上限：够慢模型回完一句话，超了就放弃（下一轮还会再试）。
   */
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(); } catch {} }, 30000);
  let out = '';
  try {
    for await (const ev of streamChat({ messages, sessionId: sid, temperature: 0.2, signal: ac.signal })) {
      if (!ev) continue;
      if (ev.type === 'text') {
        out += ev.text;
        if (out.length > 80) break;   // 够了就停，别让它一直说
      }
    }
  } catch { return ''; } finally {
    clearTimeout(timer);
  }
  return cleanName(out);
}

/**
 * 主入口：够了就改名。
 *
 * @param {object} session 会话对象（内存里那份）
 * @param {string} sid
 * @param {(title:string)=>void} [onRenamed] 改完通知界面（发 session_title 事件）
 * @returns {Promise<string|null>} 新名字，没改返回 null
 */
export async function maybeAutoName(session, sid, onRenamed) {
  try {
    if (!session || !sid) return null;
    /* 主人手动改过 → 一个字母都不许动 */
    if (session.titleBy === 'user') return null;
    /* 已经自动起过 → 不重复花这个钱 */
    if (session.titleBy === 'auto') return null;

    const msgs = (Array.isArray(session.messages) ? session.messages : [])
      .filter((m) => m && m.role === 'user' && !m.context && !m._sysNote);
    if (msgs.length < AUTO_NAME_AFTER) return null;

    const excerpt = excerptOf(session);
    if (!excerpt) return null;

    /* 从这一刻起就算「正在起名」，避免同一轮被并发调两次 */
    session.titleBy = 'auto';

    const name = await askName(sid, excerpt);
    if (!name) {
      /* 没起出来：把标记让回去，下一轮再试（别占着 'auto' 让这条路永远断掉） */
      session.titleBy = 'ai';
      return null;
    }

    const saved = renameSession(sid, name, 'auto');
    if (!saved) { session.titleBy = 'ai'; return null; }

    session.title = saved.title;
    session.titleBy = 'auto';
    try { if (typeof onRenamed === 'function') onRenamed(saved.title); } catch {}
    return saved.title;
  } catch {
    return null;
  }
}

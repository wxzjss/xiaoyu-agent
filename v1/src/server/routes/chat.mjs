/**
 * /api/chat —— 主链路，SSE 流式。
 *
 * 请求：{ sessionId?, text, modelId? }
 * 响应：text/event-stream，事件见 core/events.mjs
 */
import { on } from '../router.mjs';
import { json, readBody, openSse } from '../http.mjs';
import * as sessions from '../../store/sessions.mjs';
import * as models from '../../store/models.mjs';
import { runTurn } from '../../core/loop.mjs';
import { maybeAutoName } from '../../core/autoname.mjs';
import * as chronicle from '../../store/chronicle.mjs';
import { toolSpecs } from '../../tools/index.mjs';
import { answer } from '../../safety/approval.mjs';
import { info, warn } from '../../obs/log.mjs';

/** 正在跑的轮次：sessionId → AbortController */
const RUNNING = new Map();

/** 聊天会话能用的工具 —— 权限白名单，写死在这里，不靠提示词约束。 */
const CHAT_TOOLS = ['plan', 'note', 'memory_add', 'memory_search', 'chronicle_search', 'chronicle_catalog', 'chronicle_read', 'kb_search', 'kb_list', 'peer_list', 'peer_read', 'peer_send'];

on('POST', '/api/chat', async (req, res) => {
  const body = await readBody(req);
  const text = String(body.text || '').trim();
  if (!text) return json(res, 400, { ok: false, error: 'text 不能为空' });

  /* 1. 会话：没有就新建 */
  let session = body.sessionId ? await sessions.load(body.sessionId) : null;
  if (!session) {
    session = await sessions.create({ title: text.slice(0, 30), type: body.type || 'work' });
  }

  /* 2. 端点 */
  const endpoint = body.modelId ? await models.current() : await models.current();

  /* 3. 中止之前的同会话轮次 */
  const prev = RUNNING.get(session.id);
  if (prev) {
    try {
      prev.abort();
    } catch {
      /* noop */
    }
  }
  const ac = new AbortController();
  RUNNING.set(session.id, ac);

  /* 4. 记用户消息 */
  session.messages.push({ role: 'user', content: text, at: Date.now() });
  await sessions.save(session.id, session);

  /* 5. 开 SSE */
  const sse = openSse(res);
  const emit = (event, payload) => sse.send(event, payload);

  /* 6. 审批通道：把询问变成 SSE 事件，前端答复走 /api/ask-approval */
  const askFn = ({ id, toolName, args, reason, risk }) =>
    new Promise((resolve) => {
      ASK_WAITERS.set(id, resolve);
      emit('tool.ask', { id, toolName, args, reason, risk });
      /* 超时由 approval.mjs 管，这里只负责挂上 */
      setTimeout(() => {
        if (ASK_WAITERS.has(id)) {
          ASK_WAITERS.delete(id);
          resolve({ yes: false, remember: false });
        }
      }, 60000);
    });

  /* 7. 跑 */
  try {
    /* 按会话类型过滤工具：聊天会话只有聊天类 */
    const allSpecs = toolSpecs();
    const specs = session.type === 'chat' ? allSpecs.filter((t) => CHAT_TOOLS.includes(t.name)) : allSpecs;

    const out = await runTurn({
      sessionId: session.id,
      messages: session.messages,
      endpoint,
      tools: specs,
      agentId: session.agentId,
      type: session.type,
      thinking: session.thinking,
      emit,
      askFn,
      signal: ac.signal,
    });

    /* 8. 落盘（把助手回复和工具消息都存下来） */
    const latest = await sessions.load(session.id);
    if (latest) {
      latest.messages = out.messages;
      if (out.usage) {
        latest.usage = {
          input: (latest.usage?.input || 0) + (out.usage.input || 0),
          output: (latest.usage?.output || 0) + (out.usage.output || 0),
          total: (latest.usage?.total || 0) + (out.usage.total || 0),
        };
      }
      await sessions.save(session.id, latest);
    }

    /* 9. 记进岁月史书 —— 这是「流水账」，写进去就不再改。
       失败不影响对话，史书是附加账本。 */
    chronicle
      .record({
        sessionId: session.id,
        sessionTitle: latest?.title || session.title,
        type: session.type,
        agentId: session.agentId,
        turnId: out.turnId,
        user: text,
        assistant: out.text,
      })
      .catch(() => {});

    /* 自动命名：聊到第 10 条还没名字，让 AI 起一个。
       放在回复之后做，不占用户等待时间；失败也不影响这轮对话。 */
    await maybeAutoName(latest || session, endpoint)
      .then((r) => {
        if (r.ok) sse.send('session.renamed', { id: session.id, title: r.title });
      })
      .catch(() => {});

    sse.send('turn.done', { sessionId: session.id, turnId: out.turnId, usage: out.usage });
  } catch (e) {
    if (e.name === 'AbortError') {
      sse.send('turn.aborted', { message: '已停止' });
    } else {
      warn('routes.chat', 'failed', { err: e });
      sse.send('turn.error', { message: e.message || String(e) });
    }
  } finally {
    RUNNING.delete(session.id);
    sse.close();
  }
});

/** 前端答复审批。 */
on('POST', '/api/ask-approval', async (req, res) => {
  const b = await readBody(req);
  const id = String(b.id || '');
  const yes = b.yes === true;
  const remember = b.remember === true;
  const fn = ASK_WAITERS.get(id);
  if (fn) {
    ASK_WAITERS.delete(id);
    fn({ yes, remember });
  }
  /* 也走一遍 approval 模块的挂起表（两条路都通） */
  answer(id, yes, remember);
  json(res, 200, { ok: true });
});

/** 停止当前会话的轮次。 */
on('POST', '/api/stop', async (req, res) => {
  const b = await readBody(req);
  const sid = String(b.sessionId || '');
  const ac = RUNNING.get(sid);
  if (ac) {
    ac.abort();
    info('routes.chat', 'stop', { sessionId: sid });
    return json(res, 200, { ok: true, stopped: true });
  }
  json(res, 200, { ok: true, stopped: false });
});

/** 哪些会话在跑。 */
on('GET', '/api/running', async (req, res) => {
  json(res, 200, { ok: true, sessions: [...RUNNING.keys()] });
});

/** 审批等待表：id → resolve */
const ASK_WAITERS = new Map();

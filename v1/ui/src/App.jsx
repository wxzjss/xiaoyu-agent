import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, chat } from './lib/api.js';
import Message from './components/Message.jsx';
import ToolCard from './components/ToolCard.jsx';
import Composer from './components/Composer.jsx';
import Approval from './components/Approval.jsx';
import Settings from './components/Settings.jsx';
import TitleBar from './components/TitleBar.jsx';
import VideoBg from './components/VideoBg.jsx';
import Music from './components/Music.jsx';
import PlusMenu from './components/PlusMenu.jsx';
import ThinkingPicker from './components/ThinkingPicker.jsx';
import { useFileDrop, DropOverlay } from './components/DropZone.jsx';

let _uid = 0;
const uid = () => 'tmp' + ++_uid;

export default function App() {
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [items, setItems] = useState([]); // {key, kind:'msg'|'tool'|'note', ...}
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [model, setModel] = useState('');
  const [ask, setAsk] = useState(null);
  const [notes, setNotes] = useState([]);
  const [thinking, setThinking] = useState('medium');
  const [sessionType, setSessionType] = useState('work');
  const [agentId, setAgentId] = useState('xiaoyu');
  const [attachments, setAttachments] = useState([]);

  /* 拖拽 / 粘贴上传 */
  const { dragging } = useFileDrop({
    sessionId,
    onUploaded: (f) => {
      setAttachments((prev) => [...prev, f]);
      pushNote('', `已添加附件：${f.name}`);
    },
    onError: (m) => pushNote('err', m),
  });

  const abortRef = useRef(null);
  const scrollRef = useRef(null);
  const streamRef = useRef({ key: null });

  /* ---------- 启动 ---------- */
  useEffect(() => {
    (async () => {
      try {
        const list = await api.listSessions();
        setSessions(list.sessions || []);
        if (list.sessions?.length) {
          await openSession(list.sessions[0].id);
        } else {
          const s = await api.newSession('新会话');
          setSessions([{ id: s.session.id, title: s.session.title, messages: 0, updatedAt: Date.now() }]);
          setSessionId(s.session.id);
          setItems([]);
        }
        const m = await api.models();
        const cur = (m.endpoints || []).find((e) => e.id === m.current);
        setModel(cur?.model || '未配置模型');
      } catch (e) {
        setNotes((n) => [...n, { key: uid(), level: 'err', text: '启动失败：' + e.message }]);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- 快捷键 ---------- */
  useEffect(() => {
    const onKey = (e) => {
      /* F11 真全屏 / Esc 退出 */
      if (e.key === 'F11') {
        e.preventDefault();
        window.desktop?.win?.fullscreen?.();
        return;
      }
      if (e.key === 'Escape') {
        /* 有弹窗时先关弹窗 */
        if (ask) return setAsk(null);
        if (showSettings) return setShowSettings(false);
        /* 否则退出全屏 */
        window.desktop?.win?.fullscreen?.();
        return;
      }
      /* Ctrl+N 新会话 */
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        newChat();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, showSettings]);

  /* ---------- 自动滚到底 ---------- */
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, notes]);

  const openSession = async (id) => {
    /* 空会话回收：没发过消息就切走 → 直接删掉，别攒一堆空壳。
       正在生成的会话不动（busy）。 */
    if (sessionId && sessionId !== id && !busy) {
      const cur = sessions.find((s) => s.id === sessionId);
      if (cur && cur.messages === 0) {
        try {
          await api.deleteSession(sessionId);
          setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        } catch {
          /* 删不掉就算了，后端有兜底清理 */
        }
      }
    }
    try {
      const r = await api.getSession(id);
      const s = r.session;
      setSessionId(id);
      setItems(toItems(s.messages || []));
      setNotes([]);
      setModel(s.model || model || '');
      setThinking(s.thinking || 'medium');
      setSessionType(s.type || 'work');
      setAgentId(s.agentId || 'xiaoyu');
    } catch (e) {
      pushNote('err', '打开会话失败：' + e.message);
    }
  };

  const pushNote = (level, text) => setNotes((n) => [...n, { key: uid(), level, text }]);
  const pushItems = (arr) => setItems((prev) => [...prev, ...arr]);

  /* ---------- 发消息 ---------- */
  const send = useCallback(
    async (text) => {
      const hasAtt = attachments.length > 0;
      if ((!text.trim() && !hasAtt) || busy) return;
      const atts = attachments;
      pushItems([{ key: uid(), kind: 'msg', role: 'user', content: text, attachments: atts }]);
      setAttachments([]);
      setBusy(true);
      setNotes([]);
      const ac = new AbortController();
      abortRef.current = ac;

      let sid = sessionId;
      if (!sid) {
        const s = await api.newSession(text.slice(0, 24));
        sid = s.session.id;
        setSessionId(sid);
        const list = await api.listSessions();
        setSessions(list.sessions || []);
      }

      try {
        const attachNote = hasAtt
          ? '\n\n【附件】\n' + atts.map((a) => `- ${a.name}（${(a.size / 1024).toFixed(0)}KB，${a.mime}）`).join('\n')
          : '';
        await chat({
          sessionId: sid,
          text: text + attachNote,
          signal: ac.signal,
          onEvent: (event, data) => {
            switch (event) {
              case 'llm.delta': {
                const key = streamRef.current.key || 'stream';
                streamRef.current.key = key;
                setItems((prev) => {
                  const idx = prev.findIndex((it) => it.key === key);
                  if (idx < 0) return [...prev, { key, kind: 'msg', role: 'assistant', content: data.text }];
                  const next = [...prev];
                  next[idx] = { ...next[idx], content: next[idx].content + data.text };
                  return next;
                });
                break;
              }
              case 'tool.call': {
                const key = 'tool:' + data.id;
                streamRef.current.key = null;
                pushItems([
                  {
                    key,
                    kind: 'tool',
                    id: data.id,
                    name: data.name,
                    args: data.args,
                    state: 'running',
                    output: '',
                  },
                ]);
                break;
              }
              case 'tool.result': {
                setItems((prev) =>
                  prev.map((it) =>
                    it.kind === 'tool' && it.id === data.id
                      ? {
                          ...it,
                          state: data.ok ? 'ok' : 'err',
                          ms: data.ms,
                          blocked: data.blocked,
                          chars: data.chars,
                          output: it.output || data.preview || '',
                        }
                      : it
                  )
                );
                break;
              }
              case 'tool.ask':
                setAsk(data);
                break;
              case 'session.renamed':
                setSessions((prev) => prev.map((s) => (s.id === data.id ? { ...s, title: data.title } : s)));
                pushNote('', `会话自动命名为「${data.title}」`);
                break;
              case 'turn.done':
              case 'turn.aborted':
                streamRef.current.key = null;
                break;
              case 'turn.error':
                pushNote('err', data.message || '出错了');
                streamRef.current.key = null;
                break;
              case 'notice':
                pushNote(data.level === 'warn' ? 'warn' : '', data.message);
                break;
              default:
                break;
            }
          },
        });

        /* 跑完重新拉一次，拿到工具消息的完整结果 */
        if (sid) {
          const r = await api.getSession(sid);
          if (r.session) {
            setItems((prev) => mergeToolOutputs(toItems(r.session.messages || []), prev));
            setModel(r.session.model || model);
          }
          const list = await api.listSessions();
          setSessions(list.sessions || []);
        }
      } catch (e) {
        if (e.name !== 'AbortError') pushNote('err', e.message || '发送失败');
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, sessionId, model]
  );

  const stop = async () => {
    try {
      abortRef.current?.abort();
      await api.stop(sessionId);
    } catch {
      /* noop */
    }
    setBusy(false);
  };

  const answer = async (yes, remember = false) => {
    const a = ask;
    setAsk(null);
    if (!a) return;
    try {
      await api.answerApproval(a.id, yes, remember);
    } catch {
      /* noop */
    }
  };

  /* ---------- 会话设置 ---------- */
  const changeThinking = async (l) => {
    setThinking(l);
    if (sessionId) api.setSessionConfig(sessionId, { thinking: l }).catch(() => {});
  };

  const switchAgent = async () => {
    if (sessionType !== 'chat') return;
    const next = agentId === 'xiaoyu' ? 'jingyuniang' : 'xiaoyu';
    setAgentId(next);
    if (sessionId) {
      await api.setSessionConfig(sessionId, { agentId: next }).catch(() => {});
      pushNote('', `现在和你说话的是「${next === 'xiaoyu' ? '小鱼' : '小鲸'}」`);
    }
  };

  const clearCtx = async () => {
    if (!sessionId) return;
    if (!window.confirm('清空这个会话的所有消息？记忆本子不会动。')) return;
    await api.clearSession(sessionId).catch(() => {});
    setItems([]);
    setNotes([]);
  };

  const exportSession = () => {
    const lines = [`# ${sessions.find((s) => s.id === sessionId)?.title || '会话'}`, ''];
    for (const it of items) {
      if (it.kind === 'msg') lines.push(`${it.role === 'user' ? '**主人**' : '**小鱼**'}：${it.content}`, '');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `xiaoyu-${sessionId || 'session'}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const newChat = async (type = 'work') => {
    const s = await api.newSession({
      title: type === 'chat' ? '聊天' : '新会话',
      type,
      agentId: type === 'chat' ? agentId : '',
    });
    const list = await api.listSessions();
    setSessions(list.sessions || []);
    setSessionId(s.session.id);
    setItems([]);
    setNotes([]);
    setSessionType(s.session.type || type);
    setAgentId(s.session.agentId || 'xiaoyu');
    setThinking(s.session.thinking || 'medium');
  };

  const delChat = async (id) => {
    await api.delSession(id);
    const list = await api.listSessions();
    setSessions(list.sessions || []);
    if (id === sessionId) {
      if (list.sessions?.length) await openSession(list.sessions[0].id);
      else await newChat();
    }
  };

  return (
    <div className="root">
      <VideoBg />
      <TitleBar title="小鱼Agent" />
      <div className="app">
        <aside className={'sidebar' + (collapsed ? ' collapsed' : '')}>
        <div className="sidebar-head">
          <button onClick={() => newChat('work')} style={{ flex: 1 }} title="有工作区、全套工具">
            + 工作
          </button>
          <button onClick={() => newChat('chat')} style={{ flex: 1 }} title="纯聊天、只能用聊天类工具">
            + 聊天
          </button>
        </div>
        <div className="sidebar-list">
          {sessions.map((s) => (
            <div
              key={s.id}
              className={'session-item' + (s.id === sessionId ? ' active' : '')}
              onClick={() => openSession(s.id)}
              title={s.title}
            >
              <span className="t">{s.title || '未命名'}</span>
              <span className="n" title={s.type === 'chat' ? '聊天会话' : '工作会话'}>
                {s.type === 'chat' ? '聊' : '工'}
                {s.messages}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  delChat(s.id);
                }}
                title="删除"
                style={{ padding: '0 6px', background: 'transparent', border: 'none', color: 'var(--dim)' }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button onClick={() => setCollapsed((v) => !v)} title="收起/展开">
            ☰
          </button>
          <span className="title">小鱼Agent</span>
          <span className="spacer" />
          <span className="model" title={model}>
            {model}
          </span>
          <ThinkingPicker value={thinking} onChange={changeThinking} />
          <Music />
          <button onClick={() => setShowSettings(true)}>设置</button>
        </header>

        <div className="messages" ref={scrollRef}>
          {!items.length && !notes.length && (
            <div className="empty">
              说点什么吧。
              <br />
              <span style={{ fontSize: 12 }}>她能读文件、跑命令、上网查、记事情。</span>
            </div>
          )}

          {items.map((it) =>
            it.kind === 'tool' ? (
              <ToolCard key={it.key} item={it} />
            ) : (
              <Message key={it.key} role={it.role} content={it.content} attachments={it.attachments} />
            )
          )}

          {notes.map((n) => (
            <div key={n.key} className={'sysnote ' + (n.level || '')}>
              {n.text}
            </div>
          ))}
        </div>

        {attachments.length > 0 && (
          <div className="pending-atts">
            {attachments.map((a, i) => (
              <span key={i} className="pending-att">
                {a.kind === 'image' ? '🖼' : '📄'} {a.name}
                <b
                  onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}
                  title="移除"
                >
                  ×
                </b>
              </span>
            ))}
          </div>
        )}
        <Composer
          onSend={send}
          busy={busy}
          onStop={stop}
          canSendEmpty={attachments.length > 0}
          leftSlot={
            <PlusMenu
              sessionType={sessionType}
              onPickFiles={() => pushNote('', '文件上传下一版接，先用拖拽')}
              onClear={clearCtx}
              onExport={exportSession}
              onOpenSettings={() => setShowSettings(true)}
              onSwitchAgent={switchAgent}
            />
          }
        />
      </main>

      {showSettings && (
        <Settings
          onClose={() => setShowSettings(false)}
          onModelChange={(m) => {
            setModel(m);
            setShowSettings(false);
          }}
        />
      )}

      {ask && <Approval data={ask} onAnswer={answer} />}
      <DropOverlay show={dragging} />
      </div>
    </div>
  );
}

/* ---------- 数据转换 ---------- */

function toItems(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ key: uid(), kind: 'msg', role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      if (m.content) out.push({ key: uid(), kind: 'msg', role: 'assistant', content: m.content });
    } else if (m.role === 'tool') {
      out.push({
        key: 'tool:' + (m.tool_call_id || uid()),
        kind: 'tool',
        id: m.tool_call_id,
        name: m.name || 'tool',
        args: null,
        state: 'ok',
        output: typeof m.content === 'string' ? m.content : '',
      });
    }
  }
  return out;
}

/** 把重新拉到的工具输出补进已有卡片，避免闪烁 */
function mergeToolOutputs(fresh, prev) {
  const map = new Map(prev.filter((p) => p.kind === 'tool').map((p) => [p.key, p]));
  return fresh.map((f) => {
    if (f.kind !== 'tool') return f;
    const old = map.get(f.key);
    return old ? { ...f, args: old.args ?? f.args } : f;
  });
}

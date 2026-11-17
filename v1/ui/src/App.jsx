import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, chat } from './lib/api.js';
import Message from './components/Message.jsx';
import ToolCard from './components/ToolCard.jsx';
import Composer from './components/Composer.jsx';
import Approval from './components/Approval.jsx';
import Settings from './components/Settings.jsx';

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

  /* ---------- 自动滚到底 ---------- */
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, notes]);

  const openSession = async (id) => {
    try {
      const r = await api.getSession(id);
      const s = r.session;
      setSessionId(id);
      setItems(toItems(s.messages || []));
      setNotes([]);
      setModel(s.model || model || '');
    } catch (e) {
      pushNote('err', '打开会话失败：' + e.message);
    }
  };

  const pushNote = (level, text) => setNotes((n) => [...n, { key: uid(), level, text }]);
  const pushItems = (arr) => setItems((prev) => [...prev, ...arr]);

  /* ---------- 发消息 ---------- */
  const send = useCallback(
    async (text) => {
      if (!text.trim() || busy) return;
      pushItems([{ key: uid(), kind: 'msg', role: 'user', content: text }]);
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
        await chat({
          sessionId: sid,
          text,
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
                      ? { ...it, state: data.ok ? 'ok' : 'err', ms: data.ms, blocked: data.blocked }
                      : it
                  )
                );
                break;
              }
              case 'tool.ask':
                setAsk(data);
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

  const newChat = async () => {
    const s = await api.newSession('新会话');
    const list = await api.listSessions();
    setSessions(list.sessions || []);
    setSessionId(s.session.id);
    setItems([]);
    setNotes([]);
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
    <div className="app">
      <aside className={'sidebar' + (collapsed ? ' collapsed' : '')}>
        <div className="sidebar-head">
          <button onClick={newChat} style={{ flex: 1 }}>
            + 新会话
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
              <span className="n">{s.messages}</span>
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
              <Message key={it.key} role={it.role} content={it.content} />
            )
          )}

          {notes.map((n) => (
            <div key={n.key} className={'sysnote ' + (n.level || '')}>
              {n.text}
            </div>
          ))}
        </div>

        <Composer onSend={send} busy={busy} onStop={stop} />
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

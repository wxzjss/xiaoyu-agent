import React, { useRef, useState } from 'react';

/** 输入区：Enter 发送，Shift+Enter 换行。 */
export default function Composer({ onSend, busy, onStop, leftSlot, canSendEmpty = false }) {
  const [text, setText] = useState('');
  const ref = useRef(null);

  const submit = () => {
    const t = text.trim();
    if ((!t && !canSendEmpty) || busy) return;
    setText('');
    onSend(t);
    if (ref.current) ref.current.style.height = 'auto';
  };

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="composer">
      <div className="composer-inner">
        {leftSlot}
        <textarea
          ref={ref}
          value={text}
          placeholder={busy ? '她在干活…' : '说点什么（Enter 发送，Shift+Enter 换行）'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          rows={1}
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = 'auto';
            el.style.height = Math.min(180, el.scrollHeight) + 'px';
          }}
        />
        {busy ? (
          <button className="send stop" onClick={onStop}>
            停止
          </button>
        ) : (
          <button className="send" onClick={submit} disabled={!text.trim() && !canSendEmpty}>
            发送
          </button>
        )}
      </div>
      <div className="hint">
        <span>危险动作会先问你</span>
        <span>文件读写限在工作区</span>
      </div>
    </div>
  );
}

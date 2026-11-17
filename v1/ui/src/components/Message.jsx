import React from 'react';

const ICON = {
  image: '🖼',
  video: '🎬',
  audio: '🎵',
  archive: '📦',
  file: '📄',
};

/** 一条对话气泡。用户右侧、AI 左侧 —— 这是 v0 的布局，保留。 */
export default function Message({ role, content, attachments }) {
  const isUser = role === 'user';
  return (
    <div className={'msg ' + (isUser ? 'user' : '')}>
      <div className="avatar">{isUser ? '我' : '🐳'}</div>
      <div className="bubble">
        {content ? <div className="msg-text">{content}</div> : null}
        {attachments?.length > 0 && (
          <div className="att-list">
            {attachments.map((a, i) => (
              <a key={i} className="att" href={a.url} target="_blank" rel="noreferrer" title={a.name}>
                {a.kind === 'image' ? (
                  <img className="att-thumb" src={a.url} alt={a.name} />
                ) : (
                  <span className="att-icon">{ICON[a.kind] || ICON.file}</span>
                )}
                <span className="att-name">{a.name}</span>
                <span className="att-size">{fmt(a.size)}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function fmt(n) {
  if (!n) return '';
  if (n < 1024) return n + 'B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + 'KB';
  return (n / 1024 / 1024).toFixed(1) + 'MB';
}

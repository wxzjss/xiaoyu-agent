import React from 'react';

/** 一条对话气泡。用户右侧、AI 左侧 —— 这是 v0 的布局，保留。 */
export default function Message({ role, content }) {
  const isUser = role === 'user';
  return (
    <div className={'msg ' + (isUser ? 'user' : '')}>
      <div className="avatar">{isUser ? '我' : '🐳'}</div>
      <div className="bubble">{content}</div>
    </div>
  );
}

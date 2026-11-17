import React from 'react';

/** 审批弹窗 —— 危险动作的唯一出口。默认聚焦「不许」。 */
export default function Approval({ data, onAnswer }) {
  const { toolName, reason, args } = data || {};
  return (
    <div className="modal-mask">
      <div className="modal">
        <h3>她要动一下</h3>
        <div className="reason">
          {toolName ? <b>{toolName}</b> : '未知工具'}
          {reason ? ' — ' + reason : ''}
        </div>
        {args ? <div className="preview">{preview(args)}</div> : null}
        <div className="actions">
          <button className="no" onClick={() => onAnswer(false)} autoFocus>
            不许
          </button>
          <button className="yes" onClick={() => onAnswer(true)}>
            允许这一次
          </button>
        </div>
      </div>
    </div>
  );
}

function preview(args) {
  try {
    const s = typeof args === 'string' ? args : JSON.stringify(args, null, 2);
    return s.length > 1200 ? s.slice(0, 1200) + '…' : s;
  } catch {
    return String(args);
  }
}

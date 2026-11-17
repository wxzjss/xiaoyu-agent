import React from 'react';

/**
 * 审批弹窗 —— 危险动作的唯一出口。默认聚焦「不许」。
 *
 * 第三个按钮「以后这类别问」只对命令类出现：
 * 没人守着界面时，每条不确定的命令都干等超时，agent 就没法无人值守干活。
 */
export default function Approval({ data, onAnswer }) {
  const { toolName, reason, args } = data || {};
  const isCmd = toolName === 'run_command';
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
          <button className="no" onClick={() => onAnswer(false, false)} autoFocus>
            不许
          </button>
          {isCmd && (
            <button className="no" onClick={() => onAnswer(true, true)} title="记进信任表，以后这类命令直接放行">
              允许，以后别问
            </button>
          )}
          <button className="yes" onClick={() => onAnswer(true, false)}>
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

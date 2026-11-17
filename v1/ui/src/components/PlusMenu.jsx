import React, { useEffect, useRef, useState } from 'react';

/**
 * 加号菜单 —— 输入框左边那个 +。
 *
 * 六项（ADR-109）：
 *   上传文件 / 截图 / 切换角色 / 清空上下文 / 导出会话 / 会话设置
 *
 * 截图这项说明一下：Electron 里要截别的东西得用户先按系统截图键，
 * 所以这里给的是「怎么截」的提示，不是假装能一键截屏（那需要额外权限和 native 代码）。
 */
export default function PlusMenu({ onPickFiles, onClear, onExport, onOpenSettings, sessionType, onSwitchAgent }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);

  const item = (label, hint, fn, disabled) => (
    <button
      key={label}
      className="plus-item"
      disabled={disabled}
      onClick={() => {
        setOpen(false);
        fn?.();
      }}
    >
      <span className="plus-item-label">{label}</span>
      {hint ? <span className="plus-item-hint">{hint}</span> : null}
    </button>
  );

  return (
    <div className="plus-wrap" ref={boxRef}>
      <button className={'plus-btn' + (open ? ' on' : '')} onClick={() => setOpen((v) => !v)} title="更多">
        +
      </button>
      {open && (
        <div className="plus-menu">
          {item('上传文件', '图片 / 文档 / 压缩包 / 视频', onPickFiles)}
          {sessionType === 'chat' ? item('切换角色', '小鱼 ⇄ 小鲸', onSwitchAgent) : null}
          {item('截图', '按 Win+Shift+S 然后 Ctrl+V 粘进来')}
          {item('清空上下文', '保留会话，清掉消息', onClear)}
          {item('导出会话', '存成 .md', onExport)}
          {item('会话设置', '工作区 / 思考档位 / 外观', onOpenSettings)}
        </div>
      )}
    </div>
  );
}

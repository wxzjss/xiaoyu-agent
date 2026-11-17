import React, { useEffect, useState } from 'react';

/**
 * 自绘标题栏 —— 无边框窗口之后必须有这个，否则窗口既拖不动也关不掉。
 *
 * 关键点（踩过才知道）：
 *   1. 整条设 -webkit-app-region: drag，但按钮必须设 no-drag，否则点不动
 *   2. 双击拖拽区 = 最大化/还原，这是 Windows 用户的本能
 *   3. 浏览器里跑（没有 window.desktop）要降级成一根装饰条
 */
export default function TitleBar({ title = '小鱼Agent' }) {
  const [maxed, setMaxed] = useState(false);
  const hasNative = typeof window !== 'undefined' && window.desktop?.win;

  useEffect(() => {
    if (!hasNative) return;
    let alive = true;
    const tick = async () => {
      try {
        const s = await window.desktop.win.state();
        if (alive) setMaxed(!!s.maximized);
      } catch {
        /* noop */
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [hasNative]);

  const acts = hasNative
    ? {
        min: () => window.desktop.win.minimize(),
        max: () => window.desktop.win.maximize(),
        close: () => window.desktop.win.close(),
      }
    : { min: () => {}, max: () => {}, close: () => {} };

  return (
    <div className="titlebar" onDoubleClick={() => acts.max()}>
      <div className="titlebar-left">
        <span className="app-dot" />
        <span className="app-name">{title}</span>
      </div>
      <div className="titlebar-drag" />
      <div className="titlebar-actions" onDoubleClick={(e) => e.stopPropagation()}>
        <button className="wbtn" onClick={acts.min} title="最小化" aria-label="最小化">
          <svg width="10" height="10" viewBox="0 0 10 10">
            <path d="M2 5h6" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </button>
        <button className="wbtn" onClick={acts.max} title={maxed ? '还原' : '最大化'} aria-label="最大化">
          {maxed ? (
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="2.5" y="1.5" width="5" height="5" fill="none" stroke="currentColor" strokeWidth="1.1" />
              <rect x="1.5" y="3" width="5" height="5" fill="none" stroke="currentColor" strokeWidth="1.1" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10">
              <rect x="1.5" y="1.5" width="7" height="7" fill="none" stroke="currentColor" strokeWidth="1.1" />
            </svg>
          )}
        </button>
        <button className="wbtn close" onClick={acts.close} title="关闭" aria-label="关闭">
          <svg width="10" height="10" viewBox="0 0 10 10">
            <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/**
 * 一行系统提示（报错 / 限流 / 断线），后面可能挂一颗按钮。
 *
 * 刻意不挂 `.msg` / `.bubble`：它不是对话内容，不该被当成谁说的话。
 */
import { useState } from 'react';
import { isQuietProcessEnabled } from './items.js';

export default function SysNote({ it, sid }) {
  const acts = Array.isArray(it.actions) ? it.actions : [];
  /**
   * 【2026-12-30 #825 默认显示过程正文】
   *
   * 与 items.js 历史/直播两处同一「显式闭嘴开关」口径（默认关）：
   * 默认开关关时不按 process 隐藏（走到这里的兜底文本照常显示）；
   * 只有显式开启闭嘴模式才返回 null。真系统提示不带 process，两档都照常显示。
   */
  if ((it.process === true || it._process === true) && isQuietProcessEnabled()) return null;
  const isProcess = false;
  const [open, setOpen] = useState(false);
  /**
   * 【2026-11-17 主人问·这个框怎么这么大】
   *
   * 截图里「（连接断了一下，接着往下写…）」外面是个很高的方块。
   * 不是宽度问题 —— 发过来的正文是 `'\n\n（…）\n\n'`，
   * 而 `.sysnote` 是 `white-space: pre-wrap`，**首尾那四个换行被如实画出来**，
   * 于是一行字被撑成一个方框。
   *
   * 这里统一 trim：所有系统提示都不许带首尾空行（中间的换行照留）。
   * 断流那条已经不再发了（见 agent.mjs），这条兜住其余提示。
   */
  const fullText = String(it.text || '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  const oneLine = (() => {
    const flat = fullText.replace(/\s+/g, ' ').trim();
    return flat.length > 60 ? flat.slice(0, 60) + '…' : flat;
  })();
  const shown = isProcess && !open ? oneLine : fullText;
  /* 【1.1.79·主人要求·删翻原文】原先认「折叠存档」挂「翻原文」按钮这一整段已删。
   * 压缩按 Codex 式：对话流里不再留任何压缩提示，系统提示行只画报错/限流/断线这些真提示。 */
  return (
    <div className="sysnote">
      <span>{shown}</span>
      {isProcess && fullText.replace(/\s+/g, ' ').trim().length > 60 ? (
        <button type="button" className="sysnoteBtn" onClick={() => setOpen((v) => !v)}>
          {open ? '收起' : '展开'}
        </button>
      ) : null}
      {acts.map((a, i) => (
        <button
          key={'a' + i}
          type="button"
          className="sysnoteBtn"
          onClick={(e) => {
            try { a.onClick && a.onClick(e.currentTarget); } catch (err) { /* 按钮自己的错不连累屏幕 */ }
          }}
        >
          {String(a.label || '确定')}
        </button>
      ))}
    </div>
  );
}

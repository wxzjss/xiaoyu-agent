/**
 * 一行系统提示（报错 / 限流 / 断线），后面可能挂一颗按钮。
 *
 * 刻意不挂 `.msg` / `.bubble`：它不是对话内容，不该被当成谁说的话。
 */
import { useState } from 'react';

export default function SysNote({ it, sid }) {
  const acts = Array.isArray(it.actions) ? it.actions : [];
  /**
   * 【2026-12-29 主人钦点·干活时闭嘴，仅汇报时说话】
   *
   * 过程话（工具循环中间的旁白）现在由 items.js 直接不上屏——
   * 不进气泡、也不降级成灰字系统提示。走到这里的 process 条只剩历史边角料，
   * 一律不画（返回 null），免得旧直播清单把旁白又捡回来刷屏。
   * 真系统提示（报错/限流/断线）不带 process，照常显示。
   */
  if (it.process === true || it._process === true) return null;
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

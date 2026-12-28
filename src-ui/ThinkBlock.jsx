import { useMemo } from 'react';
import { useOpen, closeSelfOnContentClick } from './useOpen.js';
import { ThinkMeta } from './GrayText.jsx';

function titleOf(text) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  /**
   * 【2026-11-22】原来这里 return '正在想…'，作为「开始了但还没吐字」的标题。
   *
   * 问题是：只要上游漏一个空 think 事件进来，屏幕上就留下一个标题「正在想…」、
   * 点开里面空空的折叠框（主人报的就是这个）。
   * 真正的入口已经挡住了空条目（见 items.js 的 `it.k === 'think'` 分支），
   * 这里再兜一层：真的空就返回空串，让 summary 什么都不写，
   * 而不是挂一句「正在想…」在屏幕上骗人。
   */
  if (!flat) return '';
  try {
    if (typeof window.thinkTitleOf === 'function') {
      const t = String(window.thinkTitleOf(flat) || '');
      if (t) return t;
    }
  } catch (e) { /* 退化成第一句 */ }
  return flat.slice(0, 60);
}

/**
 * 一段思考，折成一块 `<details>`（默认收着 —— 别看个回复先被内心戏糊一脸）。
 *
 * 规格 4.6 的根治点：`open` 由 React state 控（按 item key 记在 openMap 上），
 * 重渲染时 React 只更新文本节点、`open` 属性原样不动 ——
 * 于是「我刚点开它就自己合上了」在结构上不可能发生。
 */
export default function ThinkBlock({ it }) {
  const [open, onToggle] = useOpen(it.key, false);
  const title = useMemo(() => titleOf(it.text), [it.text]);
  const cls = 'think' + (it.running ? ' thinking-now' : '') + (it.isLive ? '' : ' thinkPast');

  return (
    <details className={cls} open={open} onToggle={onToggle}>
      <summary>
        <span className="thinkTitle">{title}</span>
        <ThinkMeta body={it.text} />
      </summary>
      {/* 【1.1.78】点展开后的思考正文自动闭合（选文字时不闭） */}
      <div className="thinkBody" onClick={closeSelfOnContentClick}>{String(it.text || '')}</div>
    </details>
  );
}

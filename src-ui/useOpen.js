import { useCallback, useEffect, useState } from 'react';
import { openMap } from './store.js';

/** 每个 key 的 setOpen 订阅者：柜门关上时要能通知里面所有抽屉一起收起。 */
const listeners = new Map();

/** 批量收起一批抽屉（并通知还挂在树上的组件立刻重画）。 */
export function closeOpenKeys(keys) {
  let n = 0;
  for (const k of keys) {
    openMap.set(k, false);
    const subs = listeners.get(k);
    if (subs) for (const fn of subs) { try { fn(false); } catch (e) {} }
    n++;
  }
  return n;
}

/**
 * 展开态（规格 4.6）。
 *
 * 关键点：`open` 由 React 的 state 决定，**不从 DOM 事件反推**。
 * 记在模块级的 openMap 里（按 item key），所以整块重挂载也不会忘。
 *
 * 重渲染时 React 只是把 `open` 属性设成同一个值 → `<details>` 不会收起，
 * 主人正看着的那一块永远待在该待的地方。
 */
export function useOpen(key, defaultOpen) {
  const [open, setOpen] = useState(() => {
    if (openMap.has(key)) return openMap.get(key) === true;
    return Boolean(defaultOpen);
  });

  useEffect(() => {
    let subs = listeners.get(key);
    if (!subs) { subs = new Set(); listeners.set(key, subs); }
    subs.add(setOpen);
    return () => { subs.delete(setOpen); if (!subs.size) listeners.delete(key); };
  }, [key]);

  const onToggle = useCallback(
    (e) => {
      const el = e && e.currentTarget;
      const v = Boolean(el && el.open);
      openMap.set(key, v);
      setOpen(v);
    },
    [key],
  );

  return [open, onToggle];
}

/**
 * 【1.1.78·主人要求】点展开后的里面的内容就自动闭合（和手机版同款手感）。
 *
 * 原来只有点标题行（summary）才管开关；展开后想关得把鼠标挪回标题行点。
 * 现在内容区任意处点一下就把自己关上。
 *
 * 实现：摘掉 details 的 open 属性 → 原生 toggle 事件照常触发 → onToggle
 * 把 openMap/state 同步成关（走原有单数据源，不另立状态）。
 *
 * 护栏：正在选文字时不闭（复制参数/输出是正经需求，selection 非空就放行）；
 * 选了文字后又点同一个动作 = 取消选区放行；柜子里点内层卡只关内层那张、
 * 点空白区关整个柜子。高度/限高一律不动（主人已明确）。
 */
export function closeSelfOnContentClick(e) {
  try {
    const sel = typeof window !== 'undefined' ? window.getSelection?.() : null;
    if (sel && !sel.isCollapsed && String(sel.toString() || '').trim()) return;
    const host = e?.currentTarget?.closest?.('details');
    if (!host || !host.open) return;
    host.removeAttribute('open');
  } catch (err) { /* 点不动就让它开着，不影响浏览 */ }
}

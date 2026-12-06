/**
 * 【2026-11-24 · 多子Agent并发卡顿优化】
 *
 * 原来每个「跑着的」工具卡自己 setInterval(500)，每个 worker 卡自己
 * setInterval(1000)。同时开 6 个会话 + 8 个子Agent 时，屏幕上能挂着
 * 几十个独立 timer，每拍各自 setState → 各自触发 React 重渲 → 主线程被
 * 碎成一地小任务，主人打字/滚动就一卡一卡的。
 *
 * 这里改成**全页只有一个 timer**，所有卡片订阅同一个节拍；没有订阅者时
 * 自己停掉，不留空转。节拍统一 1000ms（原来工具卡 500ms 只是为了转圈的
 * 小数显，1s 看不出区别）。
 */
import { useEffect, useState } from 'react';

const subs = new Set();
let timer = null;

function beat() {
  /* 页面被切到后台就跳过这一拍：timer 照转（代价几乎为零），但不触发订阅者重渲 */
  if (document.hidden) return;
  for (const fn of subs) {
    try { fn(); } catch { /* 单个订阅者炸了不许拖垮别人 */ }
  }
}

function ensure() {
  if (timer || !subs.size) return;
  timer = setInterval(beat, 1000);
}

function release() {
  if (!subs.size && timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** 订阅全局节拍；返回当前拍数（跟着变，组件就会重渲）。 */
export function useSharedTick(active = true) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const fn = () => setTick((x) => x + 1);
    subs.add(fn);
    ensure();
    return () => { subs.delete(fn); release(); };
  }, [active]);
  return tick;
}
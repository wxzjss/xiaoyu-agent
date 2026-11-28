/**
 * 【2026-11-28 加·柜门右上那句「N 个完成 · N 个失败」】
 *
 * 为什么单独一个文件、而不是塞进 ToolCard.jsx 里：
 *   这段文案是**纯函数**（工具卡清单 → 一句字），把它放这儿，门禁才能
 *   `import` 进来喂真实数据跑，而不是在源码里搜 `+ ' 个失败'` 这种写法。
 *   2026-11-28 就是因为门禁搜写法，主人在同一行改一句注释都能被误判。
 *
 * 为什么不放 `public/ui/hub.js`（那才是柜门的老家）：
 *   hub.js 是 `<script type="module">` 直接加载给旧 DOM 时代的代码用的，
 *   里面躺着一排【已废】函数。ToolCard 是 React 侧，走 esbuild 打包，
 *   一旦 import 它，esbuild 会把整份 hub.js（含那排死函数）复制进
 *   `log.bundle.js` —— 实测 bundle 里凭空多出 hubRefreshTitle/groupLooseTools
 *   /adoptThink 等 6 处。两边各留一份，不如纯函数单独住。
 *
 * 【设计口径（都是踩过坑才定的，改之前先读）】
 *   ① **只数跑完的**。还在跑的既不算完成也不算失败，不然柜门会一边说
 *      「运行中」一边说「完成」。
 *   ② **在跑的个数一个字都不写**。左边 name 已经在写「正在跑 3 个工具…」、
 *      右边 statusTxt 在写「运行中」，柜门中间再来一句「3 个在跑」是同一句话
 *      说三遍，占着最贵的那一行。
 *   ③ **有失败才写失败数**（主人 2026-11-12 口径：真失败要报，0 个失败不许挂）。
 *      全成的时候只留「N 个完成」，一个失败都不报。
 *
 * @param {Array<{status?:string}>} tools 柜子里的工具卡
 * @returns {string} 空串表示不画
 */
export function hubSubTxt(tools) {
  const list = Array.isArray(tools) ? tools : [];
  const ok = list.filter((x) => x && x.status === 'ok').length;
  const err = list.filter((x) => x && x.status === 'err').length;
  if (!ok && !err) return '';
  const bits = [];
  if (ok) bits.push(ok + ' 个完成');
  if (err) bits.push(err + ' 个失败');
  return bits.join(' · ');
}
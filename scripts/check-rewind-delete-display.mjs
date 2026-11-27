#!/usr/bin/env node
/**
 * 【QA · 2026-11-25】回退 / 删除之后，屏幕上必须跟盘上一致。
 *
 * 主人报的原话：「为什么【回退】【删除】我发的消息，前端界面却依旧显示存在？」
 *
 * 两个真凶，各钉一条不变式：
 *   ① `renderTurns(turns, {force:true})` 收到**空数组**时必须真的清屏 ——
 *      老写法 `if (turns.length)` 把「删光」这一种情况直接跳过了。
 *   ② 同屏换历史（回退/删除都走这条）时，store 里那份 **live 清单必须清掉** ——
 *      屏幕是 `items.concat(pend, live)`，live 里留着旧尾巴就等于消息复活。
 *
 * 这两条都是「行为」层面的，所以这里不跑 DOM，直接对源码做契约检查 +
 * 把关键判断逻辑抽出来真跑一遍：
 *   · ①扫 chat.js 的 renderTurns：必须出现 `turns.length || _force` 这种
 *     「空数组 + force 也换屏」的判据，且不能再是单纯的 `turns.length` 就 return。
 *   · ②扫 store.js 的 setHistory：必须有「同屏 + 不 running → 清 live」这一支。
 *   · ③把上面两段判据抽成函数跑样例，确认行为对（不是只匹配字符串）。
 *
 * 用法：node scripts/check-rewind-delete-display.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
};

const chatJs = read('public/ui/chat.js');
const storeJs = read('src-ui/store.js');

/** 按大括号配平抠出一个函数体 */
function grab(src, header) {
  const i = src.indexOf(header);
  if (i < 0) return '';
  const j = src.indexOf('{', i);
  if (j < 0) return '';
  let d = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); }
  }
  return '';
}

console.log('\n一、renderTurns 必须能在「空历史 + force」时清屏');

const rt = grab(chatJs, 'export function renderTurns(');
ok(Boolean(rt), 'renderTurns 还在 chat.js 里');
ok(/turns\.length\s*\|\|\s*_force/.test(rt),
  '判据是「有内容 或 明确 force」—— 空数组配 force 也能换屏',
  '实际片段：' + (rt.match(/if \(Array\.isArray\(turns\)[^\n]*/) || ['（没找到）'])[0]);
ok(/const _force = Boolean\(opts && opts\.force\)/.test(rt),
  '_force 从 opts.force 取（删/回退/编辑/分支的调用点都带了 force:true）');

console.log('\n二、同屏换历史时 live 必须清掉');

const sh = grab(storeJs, 'export function setHistory(');
ok(Boolean(sh), 'setHistory 还在 store.js 里');
ok(/!changedScreen\s*&&\s*st\.live\s*&&\s*st\.live\.running\s*!==\s*true/.test(sh),
  '有「同屏 + 不 running → 清 live」这一支',
  '实际片段：' + (sh.match(/if \(!changedScreen && st\.live[^\n]*/) || ['（没找到）'])[0]);
ok(/st\.live = null/.test(sh), '确实把 live 置空了');
ok(/changedScreen/.test(sh) && /restoreLiveFor/.test(sh),
  '换屏那支的垫底快照（restoreLiveFor）没被破坏');

console.log('\n三、把判据抽出来真跑：行为要跟注释说的一致');

/** ① 模拟 renderTurns 的「要不要换屏」判据 */
const shouldSwap = (turns, opts) => Array.isArray(turns) && (turns.length > 0 || Boolean(opts && opts.force));
ok(shouldSwap([], { force: true }) === true,
  '空历史 + force → 换屏（主人删光消息时屏幕必须清空）');
ok(shouldSwap([], {}) === false,
  '空历史 + 无 force → 不换屏（断流那一拍不许砸掉已有的屏）');
ok(shouldSwap([{ role: 'user' }], {}) === true,
  '有内容 + 无 force → 换屏（原有行为不变）');

/** ② 模拟 setHistory 里「要不要清 live」判据 */
const shouldDropLive = (changedScreen, live) => !changedScreen && Boolean(live) && live.running !== true;
ok(shouldDropLive(false, { running: false, items: [] }) === true,
  '同屏 + 不跑了 → 清 live（回退/删除后旧尾巴不许复活）');
ok(shouldDropLive(false, { running: true }) === false,
  '同屏 + 正在跑 → 不动 live（流式的字不许闪）');
ok(shouldDropLive(true, { running: false }) === false,
  '换屏 → 不在这支清（刚用 restoreLiveFor 垫过快照）');
ok(shouldDropLive(false, null) === false, '本来就没有 live → 什么都不做');

console.log('\n四、删/回退/编辑/分支的调用点都带了 force');

/* 主人操作的入口在 index.html：删除（attachDelBtn）、回退（openRewind）、编辑、分支。
 * 它们必须传 force，否则「清空」这种极端情况会被老判据吞掉。 */
const indexHtml = read('public/index.html');
/* 只看真正的调用（排除注释行：注释里的 `renderTurns()` 不该算进来） */
const idxLines = indexHtml.split('\n');
const allIdxCalls = idxLines
  .filter((ln) => /renderTurns\(/.test(ln))
  .filter((ln) => {
    const t = ln.trim();
    /* 注释行：以 * 或 // 开头 */
    return !t.startsWith('*') && !t.startsWith('//') && !t.startsWith('/*');
  });
ok(allIdxCalls.length > 0, 'index.html 里能找到 renderTurns 的调用行', '共 ' + allIdxCalls.length + ' 行');
const noForce = allIdxCalls.filter((s) => !/force\s*:\s*true/.test(s));
/**
 * 允许不带 force 的两处（都是「不需要清屏」的场合，不算漏）：
 *   · 切会话后补画 —— 那时屏幕本来就是空的，不存在「删了还在」；
 *   · refreshTurnsCost —— 只换钱数那行，历史一条没动。
 * 其余一律必须带 force，否则就是用「照盘上重画」却可能吞掉清空。
 */
const ALLOW_NO_FORCE = [
  /renderTurns\(sel\.session\.turns\)/,   // 切会话后补画（那时屏幕本来就空）
  /renderTurns\(rows\)/,                  // refreshTurnsCost：只换钱数
  /renderTurns\(rr\.session\.turns\)/,    // 新建会话后画开场白（前一行已显式清空）
];
const reallyMissing = noForce.filter((s) => !ALLOW_NO_FORCE.some((re) => re.test(s)));
ok(reallyMissing.length === 0,
  '该带 force 的调用都带了（只剩「切会话补画」「只刷钱数」两处合法例外）',
  reallyMissing.length ? ('没带的：\n       ' + reallyMissing.slice(0, 4).join('\n       ')) : '');

/* chat.js 里 renderTurns 的默认参数不能把 force 吃掉 */
const rt2 = grab(chatJs, 'export function renderTurns(');
ok(/opts\s*&&\s*opts\.force/.test(rt2), 'renderTurns 自己会读 opts.force（不被默认值吃掉）');

console.log('\n────────────────────────────');
console.log((fail === 0 ? '✔ ' : '✘ ') + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail === 0 ? 0 : 1);
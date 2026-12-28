#!/usr/bin/env node
/**
 * 【1.1.79·子 Agent 工作情况改右侧边栏抽屉（主人要求）】
 *
 * 原来点子 Agent 卡在行内展开（details.wcard > .wsteps 整段铺在消息流里，长活顶满屏）。
 * 现在：行内只剩摘要行，点标题在右侧滑出抽屉看详情（步骤抽屉/过程话/停掉全保留）。
 *
 * 守的是接线：
 *   ① WorkerCard 用 createPortal 把内容画到 body 右侧抽屉（.wcardDrawer），
 *      open 来自 useOpen 同一账本；行内内容区 CSS 隐藏（不再行内展开）。
 *   ② 关闭三路：✕ 按钮、点遮罩（.wcardBackdrop）、Esc。
 *   ③ 同一时刻只开一张（打开时先关别的 wcard）。
 *   ④ 步骤内层抽屉（StepCard）和停掉按钮没丢。
 */
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const wc = RD('src-ui/WorkerCard.jsx');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

ok('portal 挂 body', wc.includes("from 'react-dom'") && wc.includes('createPortal(') && wc.includes('document.body'));
ok('抽屉容器在', wc.includes('className="wcardDrawer"') && wc.includes('className="wcardDrawerWrap"'));
ok('行内内容隐藏（不再行内展开）', wc.includes('details.wcard > .wsteps, details.wcard > pre { display: none; }'));
ok('抽屉样式右侧固定', /\.wcardDrawer \{[\s\S]{0,300}position: absolute; top: 0; right: 0/.test(wc));
ok('✕ 关闭按钮在', wc.includes('wcardDrawerClose') && wc.includes('onClick={closeDrawer}'));
ok('遮罩点击关闭在', wc.includes('className="wcardBackdrop"'));
ok('Esc 关闭在', wc.includes("e.key === 'Escape'"));
ok('同一时刻只开一张', wc.includes("querySelectorAll('details.wcard[open]')"));
ok('步骤抽屉保留', wc.includes('function StepCard') && wc.includes('<StepCard'));
ok('停掉按钮保留', wc.includes('wstop') && wc.includes('✕ 停掉'));
ok('老数据纯文本退路保留', wc.includes('wplain') && wc.includes('还没输出任何进度'));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);

#!/usr/bin/env node
/**
 * 【1.1.78·点展开后的内容自动闭合（桌面版，只动闭合不动高度）】
 *
 * 主人原话（2026-12-28）：「电脑版的点击后调整高度不用改，只改点击展开后的
 * 里面的内容会自动闭上」。手机版早已同款（1.1.34），桌面版这次补齐。
 *
 * 守的是接线本身（真点行为靠真机手感）：
 *   ① useOpen 有 closeSelfOnContentClick：摘 open 走 toggle 单数据源；
 *      有选区文字时放行（复制参数/输出不被误关）。
 *   ② 思考正文 .thinkBody、工具卡 pre、柜内容 .hubBody 三处都挂了它。
 *   ③ 高度没动：thinkBody 仍 320px、工具 pre 仍 320px、hubBody 仍 340px
 *      （主人明确别改高度，这里反向守住别顺手改回去）。
 */
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const useOpen = RD('src-ui/useOpen.js');
const think = RD('src-ui/ThinkBlock.jsx');
const tool = RD('src-ui/ToolCard.jsx');
const css = RD('public/index.html');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

ok('处理函数存在', useOpen.includes('export function closeSelfOnContentClick(e)'));
ok('走 open 属性摘除（触发 toggle 同步）', useOpen.includes("host.removeAttribute('open')"));
ok('选区护栏在（有文字选区不闭）', useOpen.includes('sel.isCollapsed') && useOpen.includes("String(sel.toString() || '').trim()"));
ok('只关最近的 details（柜内点卡只关内层）', useOpen.includes("closest?.('details')"));
ok('思考正文挂了闭合', /className="thinkBody" onClick=\{closeSelfOnContentClick\}/.test(think));
ok('工具卡 pre 挂了闭合', /<pre onClick=\{closeSelfOnContentClick\}>/.test(tool));
ok('柜内容区挂了闭合', tool.includes('className="hubBody"') && tool.includes('onClick={closeSelfOnContentClick}'));
ok('import 已接线', tool.includes('closeSelfOnContentClick') && think.includes('closeSelfOnContentClick'));
/* 高度反向守门：主人说别改高度 */
ok('思考框高度未动（320px）', css.includes('max-height: 320px; overflow-y: auto;'));
ok('工具 pre 高度未动（320px）', /details\.tool pre \{[\s\S]{0,400}max-height: 320px/.test(css));
ok('柜内容高度未动（340px）', css.includes('340px'));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);

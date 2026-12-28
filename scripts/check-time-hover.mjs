// 【2026-12-28 主人报·鼠标移到消息上不显示时间】行为哨兵
//
// 两层真因：
//   ① 数据：服务端 publicSession 三处 turn 的 ts 漏 _at 兜底（正常回复的时间在存档里是 _at，
//      user 那条带了兜底、assistant/csum/note 没带 → ts=0 → 前端 attachTime 直接返回）。
//   ② 显示：attachTime 已挂过同值才跳过（直播开工时刻切落盘正式时间时要更正）；
//      气泡里子元素自带 title（图片路径/模型标/思考开关）会遮住外层时间提示，
//      attachTime 把子元素 title 暂存清空、悬停时让外层时间优先，离开还原。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n); } };

const server = readFileSync(join(process.cwd(), 'src', 'server.mjs'), 'utf8');
const html = readFileSync(join(process.cwd(), 'public', 'index.html'), 'utf8');

// ① 服务端三处 ts 兜底齐（不能只剩 user 那条带 _at）
const _AT_FALLBACK = "typeof m._at === 'number' ? m._at : 0";
const atCount = server.split(_AT_FALLBACK).length - 1;
ok(atCount >= 4, `server.mjs 里 at→_at 兜底至少 4 处（实际 ${atCount}：user/csum/note/assistant）`);
// assistant 那条紧跟 role:'assistant' 的 ts 必须带 _at（防只补了别处）
const asstTs = server.match(/role: 'assistant',\s*\n\s*ts: ([^\n]+)/);
ok(!!asstTs && asstTs[1].includes("m._at"), 'assistant turn 的 ts 带 _at 兜底');

// ② attachTime：同值跳过、异值更正（不再无条件 return）
ok(html.includes("wrap.dataset.xyTime === full"), 'attachTime 同值才跳过（异值更正 title）');
// ③ 子元素 title 遮蔽处理在册
ok(html.includes('xyTimeStash') && html.includes("querySelectorAll('[title]')"), 'attachTime 暂存子元素 title 让时间优先');
// ④ 三种气泡都调 attachTime（user/assistant/mate）
for (const f of ['UserBubble.jsx', 'AssistantBubble.jsx', 'MateBubble.jsx']) {
  const src = readFileSync(join(process.cwd(), 'src-ui', f), 'utf8');
  ok(src.includes('attachTime'), f + ' 调 attachTime');
}

console.log(`\ncheck-time-hover: ${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);

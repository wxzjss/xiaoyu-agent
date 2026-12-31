#!/usr/bin/env node
/**
 * check-img-flow-protocol.mjs — 【1.1.128】三件小修门禁：
 *   ① 相邻图片横排换行排版（LogView groupImageRows + .imgFlow flex-wrap + CSS 对齐）；
 *   ② 多协议内容块转换：responses 的 input_text/input_image、messages 的 text/image；
 *   ③ 发消息 pending 判定加新鲜度闸（上一轮旧回答不能把上轮工具/回复裁没）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = (p) => readFileSync(join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, extra) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? ' :: ' + String(extra).slice(0, 200) : '')); }
};

console.log('== ① 相邻图片横排（排满再换行） ==');
{
  const lv = R('src-ui/LogView.jsx');
  const html = R('public/index.html');
  ok(/function groupImageRows\(rows\)/.test(lv) && /r\.it\.kind === 'file' && r\.it\.fkind === 'image'/.test(lv),
    'LogView 有 groupImageRows：只并连续的图片 file 条目');
  ok(/type: 'imgs'/.test(lv) && /r\.type === 'imgs'/.test(lv) && /className="imgFlow"/.test(lv),
    'renderRow 把 imgs 渲染进 .imgFlow 行');
  ok(/groupImageRows\(toRows\(merged\.items\)\)/.test(lv), 'rows useMemo 走 groupImageRows');
  ok(/#log > \.imgFlow\s*\{[\s\S]{0,260}display:\s*flex;\s*flex-wrap:\s*wrap;/.test(html),
    'CSS：#log > .imgFlow 是横向 flex + flex-wrap 换行');
  ok(/width:\s*min\(884px,\s*calc\(100vw - 32px\)\)/.test(html) && /#log > \.imgFlow > \.fileCard\s*\{[^}]*margin:\s*0/.test(html),
    'imgFlow 宽同消息列 884 且内部卡片取消单卡左边距');
}

console.log('== ② 多协议内容块转换（读图后切 responses/messages 不再 400） ==');
{
  const P = await import(pathToFileURL(join(ROOT, 'src', 'api-protocol.mjs')).href + '?t=' + Date.now());
  const msgs = [
    { role: 'user', content: [{ type: 'text', text: '看图' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
    { role: 'assistant', content: [{ type: 'text', text: '我看看' }] },
    { role: 'assistant', content: '纯字符串' },
  ];
  const ri = P.toResponsesInput(msgs);
  const u = ri[0] && ri[0].content;
  ok(Array.isArray(u) && u[0].type === 'input_text' && u[0].text === '看图', 'responses：用户文本块 → input_text', JSON.stringify(u));
  ok(u[1] && u[1].type === 'input_image' && u[1].image_url === 'data:image/png;base64,AAAA', 'responses：image_url 块 → input_image（url 字符串）', JSON.stringify(u[1]));
  ok(ri[1] && Array.isArray(ri[1].content) && ri[1].content[0].type === 'output_text', 'responses：助手文本块 → output_text', JSON.stringify(ri[1]));
  ok(ri[2] && ri[2].content === '纯字符串', 'responses：纯字符串内容原样保留');
  ok(!JSON.stringify(ri).includes('"type":"text"'), 'responses 载荷里不再出现非法 type:"text"');
  const mp = P.toMessagesPayload([msgs[0]]);
  const mc = mp.messages[0] && mp.messages[0].content;
  ok(mc && mc[0].type === 'text' && mc[0].text === '看图', 'messages：文本块 → text');
  ok(mc && mc[1] && mc[1].type === 'image' && mc[1].source.type === 'base64' && mc[1].source.media_type === 'image/png' && mc[1].source.data === 'AAAA',
    'messages：data URL 图片 → Anthropic image base64 块', JSON.stringify(mc && mc[1]));
  const mp2 = P.toMessagesPayload([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://x/y.png' } }] }]);
  ok(mp2.messages[0].content[0].source.type === 'url' && mp2.messages[0].content[0].source.url === 'https://x/y.png', 'messages：http 图片 → image url 块');
}

console.log('== ③ 发消息后上一轮工具/回复不被误裁 ==');
{
  const items = R('src-ui/items.js');
  ok(/const _liveStartedAt = Number\(snap\.live && snap\.live\.startedAt\) \|\| 0;/.test(items)
    && /_lastATs < _liveStartedAt - 1500\) return false;/.test(items),
    'pendingLanded 加时间新鲜度闸：旧回答早于本轮开工 → 不算已答完 → 不裁上一轮');
  ok(/const _pl = Number\(p && p\.pushLen\);\s*\n\s*if \(Number\.isFinite\(_pl\) && lastU < _pl\) return false;/.test(items),
    '保留原 pushLen 界闸（重复同文不发也不裁）');
}

console.log(`\n图片横排 + 协议内容块 + pending 新鲜度：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

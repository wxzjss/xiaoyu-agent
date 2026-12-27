#!/usr/bin/env node
/**
 * check-tool-image-wire.mjs — 工具回图出站三段钉子（2026-12-27 1.1.62 立）
 *
 * 现场：装MCP鱼（deepseek-v4.1-flash）调 read_image 后思考链里说看不到图、
 * 工具只回文字。三路取证后定下三个真丢点，本门禁逐一钉死：
 *   ① wireMessages 尾巴 flush：守最终输出形状——以工具结果结尾的
 *      历史（刚调完看图、正等模型那次调用）末尾必须有附件段。
 *      注：循环后那段 flush 对「单 tool 尾巴」是冗余保险（循环内条件在
 *      尾巴处 `paired[i+1]` 为 undefined 也成立），注入验证改在
 *      「循环内 flush 条件 + 末尾 flush 一起」这个真丢点上做。
 *   ② agent.mjs 编码段：缩图后仍超单图上限也照塞 image_url，随后被
 *      stripImages 当场落盘成指针，图没进上下文（正文却写「已缩成…给你看」）。
 *      现在缩不进上限就不塞，改落盘说明指向原文件。
 *   ③ slimImageNote：落盘说明必须说清「没进上下文」+「用 read_image/read_file
 *      打开」+「没看见多半是不支持看图/被预算挤掉，换模型再调，别猜图」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('工具回图出站（wire 尾巴 flush + 缩不进不塞 + 落盘说明）');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const llmSrc = read('src/llm.mjs');
const agentSrc = read('src/agent.mjs');
const ccSrc = read('src/compact-core.mjs');
const btSrc = read('src/borrowed-tools.mjs');

/* ① 行为：wireMessages 末尾 flush（真函数） */
const { wireMessages } = await import('../src/llm.mjs');
const tail = wireMessages([
  { role: 'user', content: '看图' },
  { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_image', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: 'c1', content: [{ type: 'text', text: '[这是一张图片] x.png' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
]);
const last = tail[tail.length - 1];
t.ok('以工具结果结尾时附件 flush 到末尾（真图段不丢）',
  last && last.role === 'user' && Array.isArray(last.content) && last.content.some((p) => p && p.type === 'image_url'),
  '尾巴形状=' + JSON.stringify(tail.map((m) => m.role)));
const mid = wireMessages([
  { role: 'user', content: '看图' },
  { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_image', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: 'c1', content: [{ type: 'text', text: '图说明' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] },
  { role: 'assistant', content: '看到了' },
]);
/* 1.1.62 起旧工具轮改口径：留文字丢真图（不整条丢），下一轮模型看得见
 * 「调过看图、图已落盘」，不会因为结果消失而重调。
 * 注意：它不能再挂 role:'tool' 出门——对应的 tool_calls 已被压掉，
 * 挂 tool 会被 normalizeToolPairing 当孤儿丢弃（1.1.62 首版真栽在这儿）。
 * 所以断言盯「含图说明+落盘注」的那条消息本身，不写死角色。 */
const midTool = mid.find((m) => typeof m.content === 'string' && m.content.includes('图说明'));
t.ok('旧工具轮保留文字段（结果不凭空消失）',
  !!midTool,
  '形状=' + JSON.stringify(mid.map((m) => m.role)));
t.ok('旧工具轮真图段已丢并注明落盘（上下文不涨）',
  !!midTool && midTool.content.includes('图片已落盘') && !midTool.content.includes('base64'));
t.ok('旧轮留文字不再挂 tool 角色（防配对层当孤儿丢弃）',
  !!midTool && midTool.role !== 'tool', '角色=' + (midTool && midTool.role));

/* ② 静态：编码段缩不进上限不塞 + 缩图最后一档不许超 cap */
t.ok('agent.mjs 编码段有 shrunkOk 门（缩完复测长度）', /if\s*\(\s*!shrunkOk\s*\)/.test(agentSrc));
t.ok('缩不进上限走落盘说明且不塞超限图段', /超过本轮单图上限/.test(agentSrc) && /if\s*\(\s*!shrunkOk\s*\)\s*\{[\s\S]{0,400}continue;/.test(agentSrc));
t.ok('缩图多一档 256 兜底', /\[\s*256\s*,\s*55\s*\]/.test(btSrc));
t.ok('缩图最后一档仍须 ≤ cap 才返回', /i === tries\.length - 1 && chars <= cap/.test(btSrc));

/* ③ 静态：落盘说明三要素（窗口取到下一个函数为止，防注释变长挤出窗口假红） */
const noteAt = ccSrc.indexOf('function slimImageNote');
const noteEnd = ccSrc.indexOf('\nfunction ', noteAt + 10);
const noteBody = ccSrc.slice(noteAt, noteEnd < 0 ? noteAt + 2000 : noteEnd);
t.ok('落盘说明说清没进上下文', /这一张没有进上下文/.test(noteBody));
t.ok('落盘说明指 read_image/read_file 打开', /read_image 或 read_file/.test(noteBody));
t.ok('落盘说明提醒不支持看图/别猜图', /别对着这行字猜图里画了什么/.test(noteBody));

t.done();
process.exit(0);

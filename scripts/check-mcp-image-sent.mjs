#!/usr/bin/env node
/**
 * check-mcp-image-sent.mjs —— MCP 回图落盘+登记+军规 三段钉子（2026-12-29 立）
 *
 * 现场：检查鱼调 mcp__blender__look 截图，工具只回了一句文字占位
 *   `[图片：image/png] Quick render …`，图数据被 flattenContent 直接丢弃、
 *   文件从没落盘、聊天里一张卡都没有。她正文却写「已在屏幕上跑通」——
 *   主人屏幕上实际看不到。这就是那条报了很久的「说发了实际没发」。
 *
 * 本门禁钉四件事：
 *   ① flattenContentDetailed 真把 image 段落盘成文件并进 images 数组（行为）
 *   ② callTool / toToolDefinition 出口把 images 通道带回结构化结果（源码）
 *   ③ tools 出口 registerToolImagesForOwner 统一登记上屏（源码+行为）
 *   ④ agent 收尾军规：正文声称已发但 outbox 空时插入纠正（源码）
 *   ⑤ 压缩当前轮底线：findCut/clampCut 不越最后一条真实 user（行为）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('MCP 回图落盘登记 + 说发了军规 + 压缩当前轮底线');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const mcpSrc = read('src/mcp.mjs');
const toolsSrc = read('src/tools.mjs');
const agentSrc = read('src/agent.mjs');
const compressSrc = read('src/compress.mjs');

/* ① 行为：image 段真落盘 */
const { flattenContentDetailed, saveMcpImage } = await import('../src/mcp.mjs');
const tinyPngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0, 0, 0, 2, 0, 1, 0xe2, 0x21, 0xbc, 0x33, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]).toString('base64');
const flat = flattenContentDetailed([
  { type: 'text', text: 'Quick render done' },
  { type: 'image', mimeType: 'image/png', data: tinyPngB64 },
], 'blender', 'look');
t.ok('MCP image 段落盘路径进 images 数组', Array.isArray(flat.images) && flat.images.length === 1 && /\.png$/i.test(flat.images[0]), 'images=' + JSON.stringify(flat.images));
t.ok('MCP image 落盘文件真实存在', flat.images.length && fs.existsSync(flat.images[0]));
t.ok('MCP 回执文本说清已落盘（不是空占位）', flat.text.includes('已落盘') && flat.text.includes('Quick render done'));
t.ok('MCP 落盘路径不是写死 genimg 名冒充', flat.images.length && flat.images[0].includes('genimg') && flat.images[0].includes('mcp'));
const emptyDetail = flattenContentDetailed([{ type: 'image', mimeType: 'image/png', data: '' }], 'blender', 'look');
t.ok('MCP 空图数据如实报未落盘（不伪装已发）', emptyDetail.images.length === 0 && emptyDetail.text.includes('未落盘') && emptyDetail.text.includes('别说'));
t.ok('saveMcpImage 空串返回空', saveMcpImage('', 'image/png', 'x', 'y') === '');

/* ② callTool 出口带回 images 对象 */
t.ok('callTool 返回 {text, images} 结构化结果', /flattenContentDetailed/.test(mcpSrc) && /images\.length/.test(mcpSrc));
t.ok('flattenContent 老签名不再输出裸占位冒充已发', !/\[图片：' \+ String\(c\.mimeType/.test(mcpSrc.replace(/flattenContentDetailed[\s\S]*?把 MCP 的 content/, '')) || /未落盘/.test(mcpSrc));

/* ③ 工具出口统一登记 */
t.ok('tools 有 registerToolImagesForOwner', /export async function registerToolImagesForOwner/.test(toolsSrc));
t.ok('runTool 出口登记 images 上屏', /registerToolImagesForOwner\(_out\.images/.test(toolsSrc) && /sentfile/.test(toolsSrc));
t.ok('登记说明写明已挂卡（模型据此才可引用）', /已挂到聊天卡片/.test(toolsSrc));

/* ④ agent 军规 */
t.ok('agent 收尾有 sent-claim 纠正', /sent-claim/.test(agentSrc) && /registered|outbox.*0|登记在案的文件是 0/.test(agentSrc));
t.ok('agent 军规只在 outbox 为空时纠正（不误伤真发送）', /_hasFiles/.test(agentSrc) && /!_hasFiles/.test(agentSrc));

/* ⑤ 压缩当前轮底线 */
const { clampCut } = await import('../src/compress.mjs');
const msgs = [
  { role: 'system', content: 'sys' },
  { role: 'user', content: '上一轮问题在这里很长很长很长很长很长' },
  { role: 'assistant', content: '上一轮回答' },
  { role: 'user', content: '主人刚发的当前轮消息，绝不能被折掉' },
  { role: 'assistant', content: '刚调的工具', tool_calls: [{ id: 'c1', function: { name: 'run_command', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: 'c1', content: '工具结果' },
];
const cut1 = clampCut(msgs, 1, 5, 8, false, 3);
t.ok('clampCut 不越当前轮起点（带 notBefore）', cut1 <= 3, 'cut=' + cut1);
/* 老行为（不带 notBefore）：want=5 被 ②「尾巴至少留 minKeepNow 条」先夹到 maxCut=total-minKeepNow。
 * 本数组 total=6、start=1、minKeep=8 → minKeepNow=min(8, 6-1-1)=4 → maxCut=2，故老结果仍是 2。
 * 带底线那条（cut1）：①b 先夹回 ≤notBefore（=3），随后 ② 继续夹到 2——③往回退是「少折」安全
 * 方向，底线夹回绝不能把 ② 的结果顶回去【钉方向·2026-12-29】：初版终夹把 cut1 顶成3、cut2=2，
 * 门禁当场[!!]「cut1=3 cut2=2」正是它自己揪出来的（那次退出码还被误写的 process.exit(0) 吞了，
 * 本文件末尾已删）。真正要钉三件事：①不带底线老行为仍是 2（②maxCut 没坏）；
 * ②带底线不越线（cut1≤3）；③两者相等——底线只该在切点越线时才动手，不该把老切点往右顶。
 * 若 ①b 误触发（notBefore=-1 还生效）、② 被改坏、或有人再把终夹顶回来，这条都会先红。 */
const cut2 = clampCut(msgs, 1, 5, 8, false, -1);
t.ok('clampCut 不带 notBefore 时老行为不变（仍被尾巴条数夹在 maxCut=2）', cut2 === 2 && cut2 === cut1, 'cut1=' + cut1 + ' cut2=' + cut2);
t.ok('compress 有 lastRealUserIndex 当前轮硬底线', /function lastRealUserIndex/.test(compressSrc) && /_turnStart/.test(compressSrc));

t.done();

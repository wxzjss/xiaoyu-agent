#!/usr/bin/env node
/**
 * check-mcp-surface.mjs —— MCP 台面可见 + 报错转修 + 自查书钉子（1.1.111 立）
 *
 * 1) 并行即时登记：loadMcpTools 用 Promise.all 并行、onServer 回调逐台回、
 *    loadAndRegisterMcpTools 每台一接上就 registerOneServerTools（不等慢台）；
 *    SERVER_STATUS/mcpServerStatus 可查每台状态；连接失败报 impede 工单。
 * 2) 台面段：persona toolBlock 现读 mcp__* 名单与 mcpServerStatus()，没接上点名
 *    +原因+配置文件路径；setMcpStatusLister 注入点在 server.mjs 启动段。
 * 3) 报错转修：impede.mjs 去重（同指纹 10 分钟合并计数）+ formatFixTicket 带文件路径；
 *    server.mjs deliverFixTickets/flushFixTickets 三路投递（归属会话 steer / 随机在跑 / 新建）。
 * 4) 自查书：knowledge.mjs 有 kb-selfbook-000..012 共 13 章、ensureSelfbookCards 幂等补齐、
 *    persona 有「先翻自查书」军规。
 * 5) 四段式恢复：REPORT_BLOCK 标题照字面【结论】【动了什么】【怎么验的】【还剩什么】、
 *    收窄句已删、递话豁免保留；OWNER_RULES 工作时含「括号旁白」禁令。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('MCP台面·报错转修·自查书·四段式恢复');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const mcpSrc = read('src/mcp.mjs');
const impedeSrc = read('src/impede.mjs');
const personaSrc = read('src/persona.mjs');
const serverSrc = read('src/server.mjs');
const kbSrc = read('src/knowledge.mjs');

/* 1) 并行即时登记 */
t.ok('loadMcpTools Promise.all 并行连接', /Promise\.all\(cfg\.servers\.map/.test(mcpSrc));
t.ok('loadMcpTools 有 onServer 逐台回调', /onServer/.test(mcpSrc) && /typeof o\.onServer === 'function'/.test(mcpSrc));
t.ok('逐台即时登记 registerOneServerTools', /async function registerOneServerTools/.test(mcpSrc) && /registerOneServerTools\(row\.id, defs\)/.test(mcpSrc));
t.ok('loadAndRegisterMcpTools 不再整批等齐（onServer 里登记）',
  /o\.onServer = \(row, defs\) =>[\s\S]{0,400}registerOneServerTools\(row\.id, defs\)/.test(mcpSrc));
t.ok('SERVER_STATUS + mcpServerStatus() 可查', /SERVER_STATUS/.test(mcpSrc) && /export function mcpServerStatus/.test(mcpSrc));
t.ok('连接失败报 impede 工单（带配置文件路径）', /reportFixTicket\(\{[\s\S]{0,300}source: 'mcp-connect'/.test(mcpSrc) && /mcp\.json/.test(mcpSrc));
t.ok('callExternal 不可用也报工单', /source: 'mcp-call'/.test(mcpSrc));

/* 2) 台面段 */
t.ok('persona toolBlock 有 MCP 台面段（mcp__ 名单现读）', /startsWith\('mcp__'\)/.test(personaSrc) && /外部工具已直接摆在台面上/.test(personaSrc));
t.ok('台面段点名没接上的 server+原因+路径', /没接上/.test(personaSrc) && /配置文件：/.test(personaSrc));
t.ok('台面段走守卫（无外部工具不加字）', /if \(ext\.length \|\| bad\.length\)/.test(personaSrc));
t.ok('setMcpStatusLister 注入点在 server 启动段', /setMcpStatusLister/.test(personaSrc) && /setMcpStatusLister\(\(\) => m\.mcpServerStatus\(\)\)/.test(serverSrc));
t.ok('未知工具文案提示 expand_tools', /先 expand_tools 展开存根参数再调，不要说「没有这个工具」/.test(personaSrc));

/* 3) 报错转修 */
t.ok('impede 去重窗口 10 分钟', /DEDUP_MS = 10 \* 60 \* 1000/.test(impedeSrc));
t.ok('impede 指纹函数存在', /export function fixTicketKey/.test(impedeSrc));
t.ok('impede 工单文案带文件路径', /'文件：'/.test(impedeSrc) && /formatFixTicket/.test(impedeSrc));
t.ok('impede 收单/取单接口齐全', /export function reportFixTicket/.test(impedeSrc) && /export function takePendingTickets/.test(impedeSrc) && /export function takeRoutedTickets/.test(impedeSrc));
t.ok('server 投递三路（steer/随机/新建）', /deliverFixTickets/.test(serverSrc) && /flushFixTickets/.test(serverSrc)
  && /steer\(pick, text, \{ _sysNote: true \}\)/.test(serverSrc) && /newSessionFor\(\{ title: '报错工单'/.test(serverSrc));
t.ok('server MCP 失败不再全吞（flush 工单）', /flushFixTickets\(\)/.test(serverSrc) && /mcp-boot/.test(serverSrc));

/* 4) 自查书 */
const selfbookIds = [...kbSrc.matchAll(/id: '(kb-selfbook-\d+)'/g)].map((m) => m[1]);
t.ok('自查书 13 章齐全（000..012）', selfbookIds.length === 13 && selfbookIds[0] === 'kb-selfbook-000' && selfbookIds[12] === 'kb-selfbook-012');
t.ok('自查书目录章列全章节', /kb-selfbook-012/.test(kbSrc) && /故障定位表/.test(kbSrc));
t.ok('ensureSelfbookCards 幂等补齐存在', /export function ensureSelfbookCards/.test(kbSrc) && /startsWith\('kb-selfbook-'\)/.test(kbSrc));
t.ok('persona 有先翻自查书军规', /查小鱼Agent自身先翻自查书/.test(personaSrc) && /knowledge_browse\(query="自查书"\)/.test(personaSrc));

/* 5) 四段式恢复 + 旁白 */
t.ok('四段式标题照字面【结论】等', /【结论】一句话说清好不好/.test(personaSrc) && /【动了什么】/.test(personaSrc) && /【怎么验的】/.test(personaSrc) && /【还剩什么】/.test(personaSrc));
t.ok('四段式收窄句已删', !/小事、只读核对、闲聊收尾也不套这四块/.test(personaSrc));
t.ok('递话豁免保留', /递话、回信、传话不算"干完一件活"/.test(personaSrc));
t.ok('禁止拿序号代替标题的说法在', /不许只写序号/.test(personaSrc));
t.ok('工作时括号旁白禁令在', /括号旁白只许闲聊时用/.test(personaSrc) && /连「（正在…）」/.test(personaSrc));

t.done();
process.exit(0);

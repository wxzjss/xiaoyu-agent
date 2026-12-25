#!/usr/bin/env node
/**
 * check-suggest-chips.mjs — 【每轮 AI 回答结束自动弹「下一句」预消息（2026-12-25）】
 *
 * 主人原话：
 *   「能不能在每次 ai 回答完我的消息、结束这一轮时，都自动调用模型根据上下文
 *     弹出来一些这种预消息」
 *
 * 钉四件事：
 *   ① 服务端有 src/suggest.mjs：一轮一次缓存、失败静默、可关（.state/suggest.json）；
 *   ② /api/suggest 路由存在，且会话最后一条不是 assistant 时不给建议（还在写就别抢答）；
 *   ③ 前端：done 分支调 window.refreshSuggestChips()；startChips 有「接着可以问」分支、
 *      切会话作废（xy:session-switch）；
 *   ④ 真跑：parseItems / cleanItems 能吃代码块围栏、带序号、去重、限 4 条；
 *      隔离数据目录里 setSuggestEnabled(false) 后 suggestFor 直接返回 disabled 不调模型。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');

console.log('一、服务端模块与路由');
const suggestSrc = fs.readFileSync(path.join(ROOT, 'src', 'suggest.mjs'), 'utf8');
const sCode = strip(suggestSrc);
ok(/export async function suggestFor/.test(sCode), 'suggest.mjs 导出 suggestFor');
ok(/CACHE\.get\(sessionId\)/.test(sCode) && /FRESH_MS/.test(sCode), '按会话缓存 + 新鲜度（一轮只烧一次 token）');
ok(/INFLIGHT/.test(sCode), '同会话并发去重（不会连点换一批打爆上游）');
ok(/catch \{/.test(sCode) && /items: \[\]/.test(sCode), '失败静默：异常一律返回空数组');
ok(/suggestEnabled/.test(sCode) && /\.state/.test(sCode), '可关：.state/suggest.json 的 enabled 开关');
ok(!/session\.messages\.push|saveSession/.test(sCode), '生成用的消息不写回会话（不污染上下文）');

const server = strip(fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8'));
ok(/url\.pathname === '\/api\/suggest'/.test(server), 'server.mjs 有 GET /api/suggest 路由');
ok(/url\.pathname === '\/api\/suggest\/set'/.test(server), 'server.mjs 有 POST /api/suggest/set 开关路由');
ok(/tail\.role !== 'assistant'/.test(server), '会话最后一条不是 assistant（还在答）就不给建议');
ok(/from '\.\/suggest\.mjs'/.test(server), 'server.mjs 已引入 suggest.mjs');

console.log('二、前端接线');
const html = strip(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'));
ok(/window\.refreshSuggestChips\s*=/.test(html), 'index.html 暴露 window.refreshSuggestChips');
const doneIdx = html.indexOf("ev.type === 'done'");
ok(doneIdx >= 0 && html.slice(doneIdx, doneIdx + 600).includes('refreshSuggestChips()'),
  'done 分支里调了 refreshSuggestChips()');
ok(/接着可以问/.test(html) && /\/api\/suggest\?sessionId=/.test(html), 'startChips 扩展成「接着可以问」并请求 /api/suggest');
ok(/xy:session-switch/.test(html), '切会话作废旧建议（xy:session-switch）');
const chatJs = strip(fs.readFileSync(path.join(ROOT, 'public', 'ui', 'chat.js'), 'utf8'));
ok(/xy:session-switch/.test(chatJs), 'chat.js 的 switchSession 派发 xy:session-switch');
ok(/wrap\.hidden = !show/.test(html) && /showTips/.test(html), '显隐判据放宽：有本会话建议才显示');

console.log('三、真跑：解析/清洗');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chk-suggest-'));
process.env.MINI_AGENT_DATA = tmp;
const mod = await import('../src/suggest.mjs');
const p1 = mod.parseItems('["查一下报错在哪","帮我改一下代码","还有别的办法吗","整理成文档"]');
ok(p1.length === 4, '纯 JSON 数组直接解析出 4 条');
const p2 = mod.parseItems('```json\n["把这段翻译一下","列个清单"]\n```');
ok(p2.length === 2 && p2[0] === '把这段翻译一下', '带代码块围栏也能解析');
const p3 = mod.parseItems('好的：["再试试别的模型"]');
ok(p3.length === 1, '前后带废话也能抠出数组');
const c1 = mod.cleanItems(['1. 查一下报错', '"查一下报错"', '查一下报错', '  ', '这是一个非常非常非常非常非常非常非常非常长的建议句子会被截断']);
ok(c1.length === 2 && c1[0] === '查一下报错', '去重 + 去序号 + 去引号 + 丢空条');
ok(c1.every((x) => x.length <= 24), '每条限长 24 字');
const c2 = mod.cleanItems(['a', 'b', 'c', 'd', 'e', 'f']);
ok(c2.length === 4, '最多只留 4 条');

console.log('四、真跑：开关关闭时不调模型');
mod.setSuggestEnabled(false);
const r = await mod.suggestFor({ sessionId: 's-test', messages: [{ role: 'assistant', content: '在呢', at: 1 }] });
ok(r.disabled === true && Array.isArray(r.items) && r.items.length === 0, 'enabled=false 时 suggestFor 直接返回 disabled 且不调模型');
mod.setSuggestEnabled(true);
const r2 = await mod.suggestFor({ sessionId: '', messages: [] });
ok(r2.items.length === 0, '没 sessionId 返回空，不调模型');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

console.log(`\n通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);

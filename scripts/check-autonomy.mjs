#!/usr/bin/env node
/**
 * 【1.1.65 门禁】主观能动性：报错先查根因、缺东西自己找自己装。
 *
 * 主人 2026-12-27 报两起：
 *   ① Blender MCP 连不上（localhost:9876 没人听），她反复探连接却不查进程/端口/配置，
 *      直接绕路；报错原文都写着「Make sure Blender is open」；
 *   ② 之前电脑上没有 MCP 时她回「做不到」，主人问「为什么不去网上下载，或者自己做一个 MCP」。
 *
 * 钉四件事：
 *   1. 电脑版 persona.mjs 有 AUTONOMY_BLOCK，且 buildSystemPrompt 输出里带这段
 *      （查根因 / 能自己修 / 没现成就自己写 / 真修不了再说清）；
 *   2. harness/tool-error.mjs 的 connectHintFor：连接类报错（Could not connect / ECONNREFUSED 等）
 *      返回排查提示；普通文件正文、纯 ENOENT 不返回（不制造噪音）；
 *   3. agent.mjs 工具结果回路接了 connectHintFor（贴脸一句，长上下文里也不容易被冲淡）；
 *   4. 手机版 LocalChatActivity.java 有 AUTONOMY_RULE 常量并在 startTurn 拼进 sys。
 *
 * 不联网、不起实例，纯源码/纯函数断言。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  [ok] ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  [FAIL] ' + name + (detail ? '  -> ' + detail : '')); }
}

/* 隔离数据目录，别摸真实实例 */
process.env.MINI_AGENT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-autonomy-'));

const personaSrc = fs.readFileSync(path.join(ROOT, 'src', 'persona.mjs'), 'utf8');
const teSrc = fs.readFileSync(path.join(ROOT, 'src', 'harness', 'tool-error.mjs'), 'utf8');
const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
const javaSrc = fs.readFileSync(path.join(ROOT, 'mobile', 'app', 'src', 'main', 'java', 'com', 'xiaoyu', 'agent', 'mobile', 'LocalChatActivity.java'), 'utf8');

/* ══ 1. 电脑版提示词块 ════════════════════════════════════════ */
ok('1. persona.mjs 定义了 AUTONOMY_BLOCK', /const AUTONOMY_BLOCK\s*=/.test(personaSrc));
ok('1b. AUTONOMY_BLOCK 四层要点齐全（查根因/能自己修/没现成自己写/最后才说修不了）',
  /查为什么/.test(personaSrc) && /能自己修好的就修好再重试/.test(personaSrc)
  && /没有现成工具或 MCP 时/.test(personaSrc) && /真修不了再如实说/.test(personaSrc));
ok('1c. AUTONOMY_BLOCK 被 parts.push 进提示词', /parts\.push\(AUTONOMY_BLOCK\)/.test(personaSrc));
{
  const { buildSystemPrompt } = await import(pathToFileURL(path.join(ROOT, 'src', 'persona.mjs')).href);
  const prompt = String(buildSystemPrompt({ sessionId: 'autonomy-check' }) || '');
  ok('1d. buildSystemPrompt 输出真的带上这段（不是只定义没接线）',
    prompt.includes('【报错先查根因') && prompt.includes('没有现成工具或 MCP 时'));
  ok('1e. 提示词总长仍在预算内（≤8700，超了该回来收文案）', prompt.length <= 8700, '实际 ' + prompt.length + ' 字');
}

/* ══ 2. connectHintFor 纯函数判据 ══════════════════════════════ */
{
  const { connectHintFor } = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'tool-error.mjs')).href);
  const hit1 = connectHintFor('Error checking addon status: Could not connect to Blender at localhost:9876. Make sure Blender is open and the add-on is running.');
  ok('2. Blender 原报错（Could not connect … localhost:9876）命中排查提示',
    typeof hit1 === 'string' && hit1.includes('排查提示') && hit1.includes('端口') && hit1.includes('修好再重试'));
  ok('2b. ECONNREFUSED 命中', connectHintFor('connect ECONNREFUSED 127.0.0.1:9876').includes('排查提示'));
  ok('2c. 外部工具 server 没起来命中', connectHintFor('外部工具 server=blender 现在不可用（进程没起来或已退出）。').includes('排查提示'));
  ok('2d. 普通文件内容不命中（不许往正常结果上乱贴）', connectHintFor('1→import bpy,os,sys,json\n2→from pathlib import Path') === '');
  ok('2e. 纯参数错/ENOENT 不命中（那是确定性失败，另一条提示管）',
    connectHintFor('ERROR: ENOENT: no such file or directory, open C:/x/y.py') === '');
  let threw = false;
  try { connectHintFor(null); connectHintFor(undefined); connectHintFor({}); } catch { threw = true; }
  ok('2f. 空值/怪输入绝不抛', !threw);
}

/* ══ 3. agent.mjs 工具结果回路接线 ════════════════════════════ */
ok('3. agent.mjs 从 harness 导入 connectHintFor', /connectHintFor\s*,/.test(agentSrc) && /connectHintFor/.test(agentSrc));
ok('3b. 工具结果拼好后调用 connectHintFor（贴脸提示）',
  /const _ch = connectHintFor\(/.test(agentSrc) && /if \(_ch\)/.test(agentSrc));
ok('3c. 接线位置在 toolContent 拼装之后、planEmptyHint 之前（同一段结果回路上）',
  agentSrc.indexOf('const _ch = connectHintFor(') > agentSrc.indexOf('let toolContent =')
  && agentSrc.indexOf('const _ch = connectHintFor(') < agentSrc.indexOf('markToolTouched();'));
/* harness 索引要导出它，agent.mjs 才能从 index.mjs 导 */
ok('3d. harness/index.mjs 转发导出（export * from tool-error）', /tool-error/.test(fs.readFileSync(path.join(ROOT, 'src', 'harness', 'index.mjs'), 'utf8')));

/* ══ 4. 手机版同位 ════════════════════════════════════════════ */
ok('4. 手机版定义了 AUTONOMY_RULE 常量', /private static final String AUTONOMY_RULE\s*=/.test(javaSrc));
ok('4b. 手机版文案要点与电脑版一致（查根因/自己修/自己写替代/如实说）',
  javaSrc.includes('【报错先查根因 · 缺东西自己找自己装】') && javaSrc.includes('能自己修好的就修好再重试')
  && javaSrc.includes('没有现成工具或 MCP 时') && javaSrc.includes('真修不了再如实说'));
ok('4c. 手机版 startTurn 把 AUTONOMY_RULE 拼进 sys（contains 防重复）',
  /if \(!sys\.contains\("【报错先查根因"\)\) sys = AUTONOMY_RULE \+ "\\n\\n" \+ sys;/.test(javaSrc));

console.log('── 主观能动性（check-autonomy）：' + pass + '/' + (pass + fail) + ' ' + (fail ? '有失败' : '全过') + '──');
process.exit(fail ? 1 : 0);

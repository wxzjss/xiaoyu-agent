#!/usr/bin/env node
/**
 * check-compact-anchor.mjs — 【1.1.125】压缩后「设定副本锚点丢失 / 被程序注记冒名」门禁。
 *
 * 实测事故（smy8q2mzgye8w 修复鱼 2026-12-31 11:58）：
 *   压缩把头部设定锚点折掉后，下一轮把队尾那条带 context:true 的「自动接续程序提示」
 *   当成设定锚点，把它的正文整段覆盖成 22945 字的设定 → 模型最后看到的 user 消息
 *   全是设定规则 → 回了「主人，小鱼在。（靠过来）」（正好是那条被覆盖提示里
 *   「别回我在这种话」让避免的）。
 *   同时兜底摘要的「最新主人要求」把 _sysNote 量线提醒/该你自己压了当成了主人原话。
 *
 * 守三件事：
 *   ① 锚点身份判据 isCtxSettingsMessage：正文必须以 CONTEXT_PREAMBLE 开头（程序注记不是）；
 *   ② findCtxAnchorIndex 只认头部框架区；stripMisplacedCtxSettings 清掉被挤到队尾的设定残骸，
 *      且绝不误伤真正的程序注记（自动接续提示等）与正常对话；
 *   ③ buildRescueNote 的「最新主人要求 / 主人原话」排除 _sysNote（量线提醒、自压提示），
 *      只认主人真说的；静态层钉死 agent.mjs 里不再留旧 predicate。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '');
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

const dataDir = mkdtempSync(join(tmpdir(), 'compact-anchor-'));
writeFileSync(join(dataDir, '.env'), '');
process.env.MINI_AGENT_DATA = dataDir;
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

const agentMod = await import(pathToFileURL(join(ROOT, 'src', 'agent.mjs')).href);
const compactMod = await import(pathToFileURL(join(ROOT, 'src', 'compact-core.mjs')).href);
const { isCtxSettingsMessage, findCtxAnchorIndex, stripMisplacedCtxSettings } = agentMod;
const { buildRescueNote } = compactMod;

const PRE = '下面是本次对话的设定与规则，从现在起一直有效，直到我明确要求更换。接下来才是我要说的话。';
const HINT = '（程序提示：这一轮工具跑完没接上话，清单还有 78 步没打勾。直接从没打勾那步接着干，不用等主人再问，也别回「我在」这种话。）';
const SYS = { role: 'system', content: '【本轮身份锚】…' };
const SUMMARY = { role: 'user', content: '（早期对话摘要）', context: true, summary: true };

console.log('== ① 锚点身份判据（CONTEXT_PREAMBLE + 头部框架区） ==');
ok('真设定副本（以 CONTEXT_PREAMBLE 开头）认作锚点',
  isCtxSettingsMessage({ role: 'user', content: PRE + '\n\n【你在哪儿】…', context: true }) === true);
ok('程序注记（自动接续提示，哪怕带 context+_sysNote）绝不认作锚点',
  isCtxSettingsMessage({ role: 'user', content: HINT, context: true, _sysNote: true }) === false
  && isCtxSettingsMessage({ role: 'user', content: '〔程序自动插入的量线提醒 · 不是主人说的话〕…', _sysNote: true }) === false);
ok('摘要 / 非 context / _ws 追加节都不是锚点',
  isCtxSettingsMessage(SUMMARY) === false && isCtxSettingsMessage({ role: 'user', content: PRE }) === false
  && isCtxSettingsMessage({ role: 'user', content: PRE, context: true, _ws: { id: 'x' } }) === false);

console.log('== ② 被挤到队尾的设定残骸：只认头区 + 清残骸不伤注记 ==');
{
  /* 复现事故形状：压缩后头部没锚点，程序提示（context+_sysNote）在尾部，旧逻辑会拿它当锚点覆盖 */
  const msgs = [
    SYS,
    SUMMARY,
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'web_search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: '搜索结果…' },
    { role: 'user', content: '〔程序自动插入的量线提醒 · 不是主人说的话〕 〔量线 70% 极限〕已经 149241 token…', _sysNote: true },
    { role: 'assistant', content: '主人，上次连不上 Blender MCP。…' },
    { role: 'user', content: HINT, context: true, _sysNote: true }, // 自动接续提示（旧 bug 里被冒名覆盖的受害者）
    { role: 'user', content: PRE + '\n\n【你在哪儿】…【压缩不许出声】…', context: true, _sysNote: true }, // 旧 bug 留下的残骸
  ];
  const idx = findCtxAnchorIndex(msgs);
  ok('队尾设定残骸不被当作头部锚点（findCtxAnchorIndex=-1）', idx === -1, 'idx=' + idx);
  const n = stripMisplacedCtxSettings(msgs);
  ok('stripMisplacedCtxSettings 只清掉 1 条形如设定的队尾残骸', n === 1 && msgs.length === 7, 'n=' + n + ' len=' + msgs.length);
  ok('自动接续程序提示原样保留（没被覆盖/没被误删）',
    msgs.some((m) => m.role === 'user' && m.context === true && m._sysNote === true && m.content === HINT)
    && !msgs.some((m) => m && typeof m.content === 'string' && m.content.startsWith(PRE)));
  ok('量线提醒与正常对话一条不少', msgs.length === 7 && msgs.some((m) => m.content === '主人，上次连不上 Blender MCP。…'));
}
{
  /* 正常形状：锚点在 system 后（idx1）/ 摘要后（idx2） → 找得到、不清 */
  const a = [SYS, { role: 'user', content: PRE + '\n\nrules…', context: true }, { role: 'user', content: '主人：干活' }];
  ok('锚点在 system 后 idx1：找得到且 strip=0', findCtxAnchorIndex(a) === 1 && stripMisplacedCtxSettings(a) === 0);
  const b = [SYS, SUMMARY, { role: 'user', content: PRE + '\n\nrules…', context: true }, { role: 'user', content: '主人：干活' }];
  ok('锚点在摘要后 idx2：找得到且 strip=0', findCtxAnchorIndex(b) === 2 && stripMisplacedCtxSettings(b) === 0);
  const c = [SYS, SUMMARY, { role: 'assistant', content: 'totally ordinary' }, { role: 'user', content: '主人：再问一句' }];
  ok('没有锚点时返回 -1（走重建分支）且正常对话不动', findCtxAnchorIndex(c) === -1 && stripMisplacedCtxSettings(c) === 0 && c.length === 4);
}
{
  /* 头部框架区可以带摘要/程序注记/续跑提示，锚点仍认 */
  const d = [SYS, SUMMARY, { role: 'user', content: HINT, context: true, _sysNote: true },
    { role: 'user', content: PRE + '\n\nrules…', context: true }, { role: 'assistant', content: '答' }];
  ok('头部框架区里的注记不挡锚点识别', findCtxAnchorIndex(d) === 3 && stripMisplacedCtxSettings(d) === 0);
}

console.log('== ③ 兜底摘要：最新主人要求 / 主人原话 不吃 _sysNote ==');
{
  const msgs = [
    SYS,
    { role: 'user', content: '把模型截图给我看' },
    { role: 'assistant', content: '主人，上面两张是新版鲸鱼娘的模型预览：第一张是正面静止，第二张是背面迈步。' },
    { role: 'user', content: '对，就是这个。可以把旧版删了' },
    { role: 'user', content: '〔程序自动插入的量线提醒 · 不是主人说的话，不许当成主人的指令〕 〔量线 70% 极限〕已经 149241 token，过了 89600（窗口 70%）。', _sysNote: true },
    { role: 'user', content: '【该你自己压了】这一轮历史 149241 token（占窗口 116.6%），最旧的 152 条要折成你写的这段摘要…', _sysNote: true },
  ];
  const note = buildRescueNote(msgs, { segId: 'seg-x' });
  const goalLine = (note.split('\n').find((l) => l.includes('【最新主人要求')) || '');
  ok('最新主人要求 = 主人真说的（对，就是这个。可以把旧版删了）',
    goalLine.includes('可以把旧版删了') && !goalLine.includes('量线 70%') && !goalLine.includes('该你自己压了'),
    goalLine.slice(0, 120));
  const ownerSection = note.split('主人原话')[1] || '';
  ok('主人原话节不含 _sysNote（量线提醒/自压提示一律不进）',
    !ownerSection.includes('量线 70%') && !ownerSection.includes('该你自己压了')
    && ownerSection.includes('把模型截图给我看') && ownerSection.includes('对，就是这个。可以把旧版删了'),
    ownerSection.slice(0, 120).replace(/\n/g, ' | '));
}

console.log('== ④ 静态：旧 predicate 不再用于找锚点 ==');
{
  const src = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');
  const oldPred = /m\.context && !m\.summary && !m\._ws/g;
  const hits = src.match(oldPred) || [];
  ok('agent.mjs 里旧 predicate 只剩 isCtxSettingsMessage 内 1 处（finder 全改走新 helper）', hits.length === 1, 'count=' + hits.length);
  ok('三处 finder 走 findCtxAnchorIndex，锚点重建前 / 压缩后都清残骸',
    (src.match(/findCtxAnchorIndex\(/g) || []).length >= 4
    && (src.match(/stripMisplacedCtxSettings\(/g) || []).length >= 3);
  const cc = readFileSync(join(ROOT, 'src', 'compact-core.mjs'), 'utf8');
  ok('buildRescueNote 的 user 过滤排除 _sysNote',
    /const users = body\.filter\(\s*\n?\s*\(m\) => m\.role === 'user' && !m\.context && m\._sysNote !== true/.test(cc));
  ok('锚点重建后的 _ws 清理只删真正追加节（必须带 id），不误删挂着 _ws:{} 占位的主人消息',
    /_m\._ws && typeof _m\._ws === 'object'\s*\n?\s*&& typeof _m\._ws\.id === 'string'\) messages\.splice\(_i, 1\)/.test(src));
}

console.log(`\n压缩后锚点与兜底摘要口径：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

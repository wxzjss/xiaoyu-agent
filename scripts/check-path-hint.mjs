#!/usr/bin/env node
/**
 * 【1.1.67 门禁】工具报「路径不存在」时，必须贴脸告诉它工作区在哪、该用哪个相对路径。
 *
 * 现场（2026-12-27 23:28–23:31 鲸落修复鱼）：压缩摘要里「关键路径（照抄，不许改写）」
 * 带着已失效的 D:\WhaleMeadow，她照着连调 list_dir / read_file / find_files，
 * 一路 ENOENT / 「目录不存在」，撞到 repeat-guard 拦了 5 次；真实文件就在本会话
 * 工作区相对路径 WhaleMeadow/... 下（她最后 Get-Location 才看见）。
 * 人一眼能看出来，因为她一查就知道工作区在哪；她查不出，因为报错只说「不存在」。
 *
 * 本门禁钉六件事：
 *   ① missingPathHint 能从 ENOENT/目录不存在 报错里抠出路径，并在给定工作区里
 *      按路径段找到同名项，直说「用相对路径 <rel> 试」；
 *   ② 找不到同名项时也给工作区路径 + list_dir 指引（不让她空转）；
 *   ③ 路径其实存在 / 非 ENOENT 类输出 → 不加提示（不制造噪音）；
 *   ④ Blender 连接错误除了通用排查提示，还带具体动作（图形窗口/侧栏 Connect）；
 *   ⑤ agent.mjs 真的接了 missingPathHint（不是只定义）；
 *   ⑥ 压缩摘要里的「关键路径（照抄，不许改写）」已改成「线索，用前核实」，
 *      提示词 AUTONOMY_BLOCK 也补了「路径不存在别照旧绝对路径反复撞」。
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

process.env.MINI_AGENT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-pathhint-'));

const { missingPathHint, connectHintFor } = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'tool-error.mjs')).href);
const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
const compactSrc = fs.readFileSync(path.join(ROOT, 'src', 'compact-core.mjs'), 'utf8');
const personaSrc = fs.readFileSync(path.join(ROOT, 'src', 'persona.mjs'), 'utf8');

/* 造一个临时工作区：<tmp>/ws/WhaleMeadow/tide531/计划书.md */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-ws-'));
const ws = path.join(tmp, 'ws');
fs.mkdirSync(path.join(ws, 'WhaleMeadow', 'tide531'), { recursive: true });
fs.writeFileSync(path.join(ws, 'WhaleMeadow', 'tide531', '计划书.md'), '# hi\n', 'utf8');
const MISSING = path.join('D:', 'WhaleMeadow', 'tide531', '计划书.md');
const MISSING_DIR = path.join('D:', 'WhaleMeadow');

/* ══ 1. ENOENT + 工作区有同名项 → 直说相对路径 ══ */
{
  const out = "ERROR: ENOENT: no such file or directory, stat '" + MISSING + "'";
  const h = missingPathHint(out, ws);
  ok('1. ENOENT 报错命中提示', typeof h === 'string' && h.includes('路径提示'), String(h).slice(0, 60));
  ok('1b. 提示里带本会话工作区路径（她不用再自己猜/Get-Location）', h.includes(ws.replace(/\\/g, '\\')) || h.includes(ws), '');
  ok('1c. 给出可用的相对路径 WhaleMeadow/tide531/计划书.md', h.includes('WhaleMeadow/tide531/计划书.md'), h);
  ok('1d. 提醒摘要旧路径只是线索、别照原文再抄', h.includes('线索') && h.includes('过期'));
}
{
  const out = 'ERROR: 目录不存在：' + MISSING_DIR;
  const h = missingPathHint(out, ws);
  ok('1e. 「目录不存在」同样命中（list_dir/find_files 的报错形状）', h.includes('WhaleMeadow'), h);
  ok('1f. 也给出相对路径提示（WhaleMeadow）', /相对路径/.test(h) && h.includes('WhaleMeadow'));
}

/* ══ 2. 工作区没有同名项 → 也给工作区路径 + list_dir 指引 ══ */
{
  const h = missingPathHint("ERROR: ENOENT: no such file or directory, stat 'D:\\NoSuchThing\\x.txt'", ws);
  ok('2. 没同名项时也给路径提示（不空手）', h.includes('路径提示') && h.includes('list_dir'), h);
  ok('2b. 明白写工作区在哪', h.includes(ws) || h.includes(ws.replace(/\\/g, '\\')));
}

/* ══ 3. 不误伤：路径其实存在 / 非 ENOENT 输出 → 空串 ══ */
{
  const existsPath = path.join(ws, 'WhaleMeadow', 'tide531', '计划书.md');
  ok('3. 路径存在 → 不提示', missingPathHint("ERROR: ENOENT: '" + existsPath + "'", ws) === '');
  ok('3b. 普通工具输出 → 不提示', missingPathHint('返回了 42 行文本，没有报错', ws) === '');
  let threw = false;
  try { missingPathHint(null, null); missingPathHint({}, ''); missingPathHint('ENOENT', null); } catch { threw = true; }
  ok('3c. 空值/怪输入绝不抛', !threw);
  ok('3d. 工作区不存在 → 空串不抛', missingPathHint("ERROR: 目录不存在：D:\\x", 'Z:\\no\\such\\ws') === '');
}

/* ══ 4. Blender 连接错误带具体动作 ══ */
{
  const be = 'Error checking addon status: Could not connect to Blender at localhost:9876. Make sure Blender is open and the addon\'s server is started (3D Viewport sidebar → MCP for Blender → Connect to MCP server).';
  const h = connectHintFor(be);
  ok('4. Blender 连接错误仍命中通用排查提示', h.includes('排查提示'));
  ok('4b. 新增 Blender 专用动作：图形窗口/-b 模式不会起服务', h.includes('图形窗口') && h.includes('-b') && h.includes('--factory-startup'));
  ok('4c. 指明在侧栏 MCP for Blender → Connect to MCP server 点连接', h.includes('MCP for Blender') && h.includes('Connect to MCP server'));
  ok('4d. 非 Blender 的连接错误不贴 Blender 专用句', !connectHintFor('connect ECONNREFUSED 127.0.0.1:6379').includes('Blender 专用'));
}

/* ══ 5. agent.mjs 真的接了 ══ */
{
  ok('5. agent.mjs 导入 missingPathHint', /missingPathHint/.test(agentSrc));
  ok('5b. agent.mjs 导入 workspaceFor 算本会话工作区', /import\s*\{\s*workspaceFor\s*\}\s*from\s*'\.\/workspace\.mjs'/.test(agentSrc));
  ok('5c. 工具结果拼装后调用 missingPathHint（贴脸提示）', /missingPathHint\(_errText,\s*_ws\)/.test(agentSrc));
  ok('5d. 接线在 connectHintFor 之后、planEmptyHint 之前（同一段结果回路）',
    agentSrc.indexOf('missingPathHint(_errText') > agentSrc.indexOf('connectHintFor(')
    && agentSrc.indexOf('missingPathHint(_errText') < agentSrc.indexOf('markToolTouched();'));
}

/* ══ 6. 文案面：摘要不再叫「照抄」路径，提示词补了规则 ══ */
{
  ok('6. 压缩摘要关键路径小标题改成「线索·用前核实」', compactSrc.includes('## 关键路径（线索') && !compactSrc.includes('## 关键路径（照抄，不许改写）'));
  ok('6b. AUTONOMY_BLOCK 补了「路径不存在别照旧绝对路径反复撞」', personaSrc.includes('报「路径不存在 / ENOENT」也一样') && personaSrc.includes('旧路径只是线索'));
}

console.log('── 路径提示 / 主观能动性（check-path-hint）：' + pass + '/' + (pass + fail) + ' ' + (fail ? '有失败' : '全过') + '──');
process.exit(fail ? 1 : 0);

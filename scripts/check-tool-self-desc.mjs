#!/usr/bin/env node
/**
 * check-tool-self-desc.mjs — 【P1-6 门禁：模型自述工具描述（软必填）】
 *
 * 背景：界面命令卡一直是前端用正则猜（niceCommand：「跑回归」「装依赖」…）。
 * 猜错了只是标题丑，但天天错也很烦。dsh 的 bash 工具是**让模型自己说**
 * 「这条命令在干什么」—— 这是最准的。小鱼照抄，但**软必填**：写进
 * properties 不进 required（走第三方中转，硬必填漏填一次就是 400 整轮断）。
 *
 * 锁八件事（对应总计划书 P1-6 验收表）：
 *   ① schema 有 description 字段
 *   ② **不测 required**（只测它没被塞进 required —— 这是本项的核心取舍）
 *   ③ 有 description 时前端标题优先用它
 *   ④ 缺失时回落 niceCommand 不炸
 *   ⑤ 老会话（args 是 JSON 串 / 没有 description）渲染不变
 *   ⑥ descFillRate 有记录（telemetry 里真有这个字段）
 *   ⑦ 超长描述被截断（不撑破卡片）
 *   ⑧ 换行被压平
 *
 * 只读源码 + 纯函数调用，不动任何文件。
 * 跑法：node scripts/check-tool-self-desc.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('工具 / 模型自述描述（P1-6）');

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

const toolsSrc = read('src/tools.mjs');
const toolsCode = stripComments(toolsSrc);
const uiSrc = read('public/index.html');
const teleSrc = read('src/harness/telemetry.mjs');

/* ── ① schema 有 description 字段 ── */
const at = toolsCode.indexOf("name: 'run_command'");
const seg = at >= 0 ? toolsCode.slice(at, at + 4000) : '';
t.ok('① run_command 找到', seg.length > 100);
t.ok('① schema 里有 description 属性', /description:\s*\{[\s\S]{0,80}type:\s*'string'/.test(seg));

/* ── ② 软必填：不能进 required ── */
const reqMatch = /required:\s*\[([^\]]*)\]/.exec(seg);
const requiredList = reqMatch ? reqMatch[1] : '';
t.ok('② required 只有 command（没把 description 塞进去）',
  reqMatch && /command/.test(requiredList) && !/description/.test(requiredList),
  '实际 required: [' + requiredList + ']');

/* ── ③ 前端优先用 description ── */
const uiNice = /function niceTool\(name, args\)[\s\S]{0,900}?\n\}/.exec(uiSrc);
const uiNiceBody = uiNice ? uiNice[0] : '';
t.ok('③ 前端 niceTool 找到', uiNiceBody.length > 100);
/**
 * 【2026-11-24 修·判据落后于实现】
 *
 * 原来这里钉的是 `a.description ... return a.description` —— 直接读字段。
 * 现在 niceTool 把「取哪几个键」收进了 toolSelfNote()（认 description / why /
 * reason / note / summary 五个键），niceTool 只负责 `if (self) return self.slice(...)`。
 * 判据跟着改成「优先用 toolSelfNote 的结果」，不再钉具体字段名。
 */
const selfNoteBody = (function () {
  const m = /function\s+toolSelfNote\s*\([^)]*\)\s*\{/.exec(uiSrc);
  if (!m) return '';
  let i = m.index + m[0].length;
  let depth = 1;
  while (i < uiSrc.length && depth > 0) {
    if (uiSrc[i] === '{') depth++;
    else if (uiSrc[i] === '}') depth--;
    i++;
  }
  return uiSrc.slice(m.index, i);
})();
t.ok('③ toolSelfNote 存在（描述取值的收口点）', selfNoteBody.length > 50,
  '长度 ' + selfNoteBody.length);
t.ok('③ 有 description 时优先用它',
  /const\s+self\s*=\s*toolSelfNote\(a\)[\s\S]{0,80}if\s*\(\s*self\s*\)\s*return/.test(uiNiceBody),
  uiNiceBody.slice(0, 200));

/* ── ⑦⑧ 截断 + 压平 ── */
/* 【2026-11-24 修】压平挪进了 toolSelfNote（`v.replace(/\s+/g, ' ')`），
 * 截断仍在 niceTool（`self.slice(0, 32)`）。两处各查各的。
 *
 * 上限数字**从源码读回来**，别写死 —— 实现从 24 调到 32 过一次，
 * 写死的话下次再调又白红一遍（「红久了等于没门禁」的同一个形状）。 */
const SELF_MAX = (function () {
  const m = /\.slice\(0,\s*(\d+)\)/.exec(uiNiceBody);
  return m ? Number(m[1]) : 0;
})();
t.ok('⑦ 超长描述被截断', SELF_MAX > 0, '上限 ' + SELF_MAX + ' 字');
t.ok('⑧ 换行被压平', /replace\(\/\\s\+\/g/.test(selfNoteBody),
  selfNoteBody.slice(0, 160));

/* ── ④⑤ 回落不炸：抽出 niceTool 真跑一遍 ── */
/* 把 index.html 里 niceTool / niceCommand / toolArgsOf / TOOL_NICE 抽出来求值。
 * 只取纯函数，不碰 DOM —— 这几段本来就是纯函数。 */
function extractFn(src, name) {
  const re = new RegExp('function ' + name + '\\([^)]*\\)\\s*\\{', 'g');
  const m = re.exec(src);
  if (!m) return '';
  let i = m.index + m[0].length;
  let depth = 1;
  while (i < src.length && depth > 0) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
    i++;
  }
  return src.slice(m.index, i);
}
const niceBody = extractFn(uiSrc, 'niceTool');
const cmdBody = extractFn(uiSrc, 'niceCommand');
const argsBody = extractFn(uiSrc, 'toolArgsOf');
const selfNoteSrc = extractFn(uiSrc, 'toolSelfNote');
/* 【1.1.52 起】niceTool 里调 niceMcpTool（MCP 工具名拆中文）—— 漏拼它 eval
 * 就 ReferenceError，行为断言全跳过、门禁假绿（本轮抓到）。一并抽进来。 */
const mcpBody = extractFn(uiSrc, 'niceMcpTool');
const niceTable = /const TOOL_NICE = \{[\s\S]*?\n\};/.exec(uiSrc);
const evalSrc = (niceTable ? niceTable[0] : 'const TOOL_NICE = {};') + '\n'
  + (mcpBody ? mcpBody + '\n' : '') + argsBody + '\n' + cmdBody + '\n' + selfNoteSrc + '\n' + niceBody + '\n'
  + 'return { niceTool, niceCommand, toolArgsOf };';
let api = null;
try {
  // eslint-disable-next-line no-new-func
  api = new Function(evalSrc)();
} catch (e) {
  api = null;
}

if (!api) {
  t.ok('④⑤ 抽出前端函数（求值成功）', false, '求值失败，跳过行为断言');
} else {
  /* ③ 行为：有描述时用描述 */
  const withDesc = api.niceTool('run_command', { command: 'node scripts/check-a.mjs', description: '跑工具预算闸回归' });
  t.ok('③ 行为：有描述 → 标题是描述', withDesc === '跑工具预算闸回归', withDesc);

  /* ④ 行为：没描述 → 回落正则，不炸 */
  const noDesc = api.niceTool('run_command', { command: 'node scripts/check-a.mjs' });
  t.ok('④ 行为：没描述 → 回落「跑回归」', noDesc === '跑回归', noDesc);
  t.ok('④ 行为：没描述也不抛异常', typeof noDesc === 'string' && noDesc.length > 0);

  /* ⑤ 老会话：args 是 JSON 串（历史快照形态） */
  const legacy = api.niceTool('run_command', JSON.stringify({ command: 'git status' }));
  t.ok('⑤ 行为：args 是 JSON 串 → 仍能出标题', legacy === '看仓库', legacy);
  const emptyDesc = api.niceTool('run_command', { command: 'git status', description: '   ' });
  t.ok('⑤ 行为：空白描述 → 回落正则', emptyDesc === '看仓库', emptyDesc);

  /* ⑦ 行为：超长截断 */
  const longDesc = api.niceTool('run_command', { command: 'ls', description: '很长的描述'.repeat(20) });
  t.ok('⑦ 行为：超长 → 不超过实现声明的上限（' + SELF_MAX + ' 字）',
    longDesc.length <= SELF_MAX, '长度 ' + longDesc.length + ' / ' + longDesc);

  /* ⑧ 行为：换行压平 */
  const nl = api.niceTool('run_command', { command: 'ls', description: '第一行\n第二行' });
  t.ok('⑧ 行为：换行压成空格', !nl.includes('\n'), JSON.stringify(nl));

  /* 其它工具不受影响（零破坏） */
  t.ok('回归：read_file 标题不变', api.niceTool('read_file', { path: 'x' }) === '读文件');
  t.ok('回归：未知工具不露英文', !api.niceTool('some_new_tool', {}).includes('_'));
}

/* ── ⑥ descFillRate 有记录 ── */
const teleCode = stripComments(teleSrc);
t.ok('⑥ telemetry 里有 descFillRate 字段', /descFillRate/.test(teleCode));
t.ok('⑥ telemetry 里有 descCalls 计数', /descCalls/.test(teleCode));
t.ok('⑥ endRound 收 desc 参数', /endRound\(\{[^}]*desc/.test(teleCode) || /desc\s*=\s*null/.test(teleCode));
const agentSrc = stripComments(read('src/agent.mjs'));
t.ok('⑥ agent 侧有填 desc 的调用', /desc:\s*\(\(\)\s*=>/.test(agentSrc) || /desc:\s*\{/.test(agentSrc));

t.done();

#!/usr/bin/env node
/**
 * check-usage-line-removed.mjs — 【#807 消息下方的用量提示行必须删干净】
 *
 * 主人原令：「把消息下面的这种【↑2,349 输入·↓807 输出·3,156 tokens】提示删了」
 *
 * 钉死的口径：
 *   ① 渲染源 public/index.html 直出：appendTurnUsage 必须是 no-op 桩，函数体内
 *      不准再出现画行代码的特征（'↑' + ' 输入'、'↓' + ' 输出'、' tokens'、turnUsage
 *      的 appendChild），也不准再 createElement 出 .turnUsage 行。
 *   ② src-ui 渲染源：AssistantBubble.jsx 不准再调用 window.appendTurnUsage
 *      （调用已被 #807 摘掉；注释里提到名字是允许的——剥注释后判）。
 *   ③ 运行 bundle public/ui/log.bundle.js（esbuild 产物）：不得含用量行文案
 *      （'↑'+输入 / '↓'+输出 / ' tokens'）。
 *   不误伤（这几条是本门禁刻意不管的，别在这里加）：
 *   · 后端 usage 记账/落盘（src/agent.mjs、src/server.mjs）—— 不动；
 *   · 设置里「会话总账」paintUsageBox —— 走 currentTurns[].usage，不经用量行；
 *   · 模型面实况（ctx-live 尾巴、电量段）—— 给模型看的，不在删除范围；
 *   · items.js 的 usage/usageRow 字段搬运 —— actionOwner/模型标签仍读得到。
 *
 * 用法：node scripts/check-usage-line-removed.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => {
  try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; }
};
function stripComments(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ');
}

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
};

const html = read('public/index.html');
const bubble = stripComments(read('src-ui/AssistantBubble.jsx'));
const bundle = read('public/ui/log.bundle.js');

console.log('\n一、index.html 直出源：appendTurnUsage 已成桩、不再画行');
{
  const at = html.indexOf('function appendTurnUsage(');
  ok(at >= 0, 'appendTurnUsage 函数还在（no-op 桩保白名单登记名，不许连名一起删）');
  const stub = at >= 0 ? html.slice(at, at + 400) : '';
  ok(/function appendTurnUsage\([^)]*\)\s*\{\s*return;?\s*\}/.test(stub),
    '桩体只 return，不建任何 DOM 节点');
  ok(!/createElement\(\s*'div'\s*\)/.test(stub) && !/appendChild/.test(stub),
    '桩体内没有 createElement/appendChild 画行代码');
  ok(!/'↑'\s*\+/.test(stub) && !/'↓'\s*\+/.test(stub),
    "桩体内没有 '↑'+ / '↓'+ 拼用量行代码");
}

console.log('\n二、src-ui：AssistantBubble 不再调用 appendTurnUsage');
{
  ok(!/window\.appendTurnUsage\s*\(/.test(bubble),
    'AssistantBubble.jsx 里没有 window.appendTurnUsage( 调用（注释提名不算）');
  ok(!/\.turnUsage/.test(bubble),
    'AssistantBubble.jsx 里不再 querySelector .turnUsage');
}

console.log('\n三、运行 bundle：不含用量行文案');
{
  ok(bundle.length > 0, 'public/ui/log.bundle.js 存在且非空（构建产物）', 'len=' + bundle.length);
  ok(!/'↑'\s*\+\s*\w+\(.*?\)\s*\+\s*' 输入'/.test(bundle) && !/输入'/.test(bundle),
    "bundle 里没有「↑… 输入」用量行文案");
  ok(!/输出'/.test(bundle) || !/↓/.test(bundle),
    'bundle 里没有「↓… 输出」用量行文案');
  ok(!/\+\s*' tokens'/.test(bundle) && !/' tokens'/.test(bundle),
    "bundle 里没有「· N tokens」用量行文案");
  ok(!/appendTurnUsage/.test(bundle),
    'bundle 里没有 appendTurnUsage 调用残留（#807 摘调用后构建产物应清零）');
}

console.log('\n四、不误伤：后端记账与会话总账还在');
{
  const srv = read('src/server.mjs');
  ok(/_usage/.test(srv) && /prompt_tokens/.test(srv), '后端 usage 记账/透传仍在（server.mjs）');
  ok(/function sessionUsageTotal\(\)/.test(html) && /function paintUsageBox\(\)/.test(html),
    '设置里「会话总账」仍在（读 currentTurns，不经被删的用量行）');
}

console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
process.exit(fail ? 1 : 0);

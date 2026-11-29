#!/usr/bin/env node
/**
 * check-maint-runs-all.mjs — 【维护子进程里的每件事都必须跑到，不许提前退出】
 *
 * 病根（2026-11-29 第十四处，两处叠在一起）
 * ------------------------------------------
 * `scripts/maint.mjs` 里当时挂着三件**彼此独立**的事：
 *   ① 回收站打包（maintenance.mjs）
 *   ② 归档轮转（mem-rotate.mjs）
 *   ③ 孤儿档案清理（mem-gc.mjs）
 *
 * 而代码中间有这么三行：
 *     if (!r.packed && !r.failed) { say('没有要清理的'); process.exit(0); }
 *
 * **回收站一干净就直接退出，后面两件一个都不跑。**
 *
 * 后果：
 *   · ② 归档轮转其实一直在被跳过 —— 只是量小（4 个文件 28K），没人注意；
 *   · ③ 更糟：`mem-gc.mjs` 写得很完整（59 条门禁全过、NEVER_TOUCH 里钉着 memory、
 *     打包成功才删），可它**压根没有入口**（`grep -rn "runGc" src/ scripts/`
 *     除了它自己和门禁，一个调用方都没有）。接上以后还是跑不到，
 *     因为主人不常删会话 → 回收站常年是空的 → 永远走那一行 exit。
 *
 * 实测现场：chronicle/index 6010 个文件里 **5950 个孤儿**、
 * chronicle/docs 5250 个里 5189 个孤儿 —— 117MB + 44.8MB，**只会涨不会跌**。
 * 隔离目录验的第一版：造了 20 套孤儿、回收站空着，跑起来输出
 * 「没有要清理的 —— 干净的」，index/docs 一个没少。
 *
 * 说明这个门禁为什么必须存在
 * --------------------------
 * 这条缺陷**静态看代码是「对的」**：三个 import 都在、三段代码都写好了、
 * 跑起来也不报错。只有「回收站为空 + 有孤儿」这个组合下才暴露。
 * 所以判据不能只查「有没有这段代码」，得验：
 *   ① 源码里不许有那种「什么都没干就 exit」的提前退出
 *   ② 三件事各有一个明确的调用点（用结构判据，不钉字面量）
 *   ③ 行为：真造一个「回收站空 + 有孤儿」的现场，跑一遍必须真的收掉孤儿
 *
 * 跑法：node scripts/check-maint-runs-all.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
const fails = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fails.push(name); console.log('  ✗ ' + name + (detail ? '  —— ' + detail : '')); }
};

const src = fs.readFileSync(path.join(ROOT, 'scripts', 'maint.mjs'), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

console.log('\n一、静态：不许有「没干活就退出」的提前退出');
{
  /**
   * 找「没干活就退出」的提前退出。
   *
   * 【假红两次，都记下来】
   *
   * 第一次：判据是「runGc/rotateArchive 之前不许有任何 process.exit(0)」——
   * 把 `if (dryRun) { ...; process.exit(0); }` 那个**完全正确**的退出也算进去了。
   * dryRun 本来就是「只看不动、看完就结束」，提前退出是对的。
   *
   * 第二次：剥掉 dryRun 之后还剩一处 —— `if (statusOnly) { ...; process.exit(0); }`。
   * **那也完全正确**：`--status` 就是「只报体检数字」，报完当然结束。
   *
   * 所以判据要再收紧一层：盯的不是「任何 exit(0)」，而是
   * **「这一趟没活干」这个判断**（`!r.packed && !r.failed` / 文案含「没有要清理的」）
   * 后面跟着 exit。那两个模式分支（statusOnly / dryRun）都是**用户显式要求的**
   * 只读模式，它们退出不叫提前退出。
   *
   * 这又是 MEMORY 第 18 条：断言要盯真正的危害，不是盯我不习惯的变化。
   */
  const noModes = code
    /* dryRun 分支 */
    .replace(/if\s*\(\s*dryRun\s*\)\s*\{[\s\S]{0,400}?process\.exit\(0\)\s*;?\s*\}/g, ' ')
    /* statusOnly 分支（外面还套了一层 if） */
    .replace(/if\s*\(\s*statusOnly\s*\)\s*\{[\s\S]*?\n\}\s*\n/g, ' ')
    /* 纯文字兜底：万一模式分支形状变了，至少把「没有要清理的」这句连着的 exit 认出来 */
    ;
  const badPattern = /(没有要清理|!\s*r\.packed\s*&&\s*!\s*r\.failed)[\s\S]{0,200}?process\.exit\(0\)/;
  ok('① 没有「这一趟没活干 → 退出」的提前退出（后面还有别的事）',
    !badPattern.test(noModes),
    badPattern.test(noModes)
      ? '源码里还有「!r.packed && !r.failed → exit(0)」—— 回收站一干净就把归档轮转和孤儿清理全跳过了'
      : 'statusOnly / dryRun 两个只读模式的退出（正确的）已排除');
}

console.log('\n二、静态：三件事各有一个调用点');
{
  ok('② 回收站那套还在（runMaintenance）', /runMaintenance\s*\(/.test(code), '');
  ok('③ 归档轮转接上了（rotateArchive）', /rotateArchive\s*\(/.test(code), '');
  ok('④ 孤儿清理接上了（runGc）', /runGc\s*\(/.test(code), '');
  /* 孤儿清理必须在这两件之后 —— 它是「顺手」的最后一件事，顺序错了说明接错地方 */
  ok('⑤ runGc 排在前两件之后', code.indexOf('runGc') > code.indexOf('rotateArchive'),
    'runGc 在 ' + code.indexOf('runGc') + ' / rotate 在 ' + code.indexOf('rotateArchive'));
}

console.log('\n三、静态：孤儿清理挂了不许静默');
{
  /* runGc 那一段必须包在 try 里，且 catch 里要有 say/console 留痕 */
  const seg = code.slice(code.indexOf('runGc') - 1200, code.indexOf('runGc') + 1500);
  ok('⑥ 孤儿清理包在 try 里（挂了不拖累别的事）', /try\s*\{/.test(seg), '');
  ok('⑦ 失败要留痕，不许静默（MEMORY 第 4 条）', /say\(|console\.(warn|log|error)/.test(seg), '');
  ok('⑧ 单次上限压得比默认小（子进程是开机调度，不该占十分钟）',
    /maxFiles:\s*(\d+)/.test(seg) && Number(seg.match(/maxFiles:\s*(\d+)/)[1]) <= 2000,
    /maxFiles:\s*(\d+)/.test(seg) ? 'maxFiles=' + seg.match(/maxFiles:\s*(\d+)/)[1] : '没写 maxFiles');
}

console.log('\n四、行为：回收站空着 + 有孤儿 → 孤儿必须真被收走');
{
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maintall-'));
  const S = path.join(DIR, '.state');
  const mk = (p) => fs.mkdirSync(p, { recursive: true });
  mk(path.join(S, 'sessions'));
  mk(path.join(S, 'chronicle', 'index'));
  mk(path.join(S, 'chronicle', 'docs'));
  mk(path.join(S, 'memory'));

  fs.writeFileSync(path.join(S, 'sessions', 'live001.json'), '{"id":"live001"}');
  fs.writeFileSync(path.join(S, 'chronicle', 'index', 'live001.json'), '{"i":"live"}');
  fs.writeFileSync(path.join(S, 'chronicle', 'docs', 'live001.jsonl'), '{"d":"live"}');
  fs.writeFileSync(path.join(S, 'memory', 'my-memory.md'), '# 我的记忆\n- 绝不能动的一条\n');

  const old = new Date(Date.now() - 40 * 86400000);
  for (let i = 1; i <= 12; i++) {
    const id = 'orphan' + String(i).padStart(3, '0');
    const a = path.join(S, 'chronicle', 'index', id + '.json');
    const b = path.join(S, 'chronicle', 'docs', id + '.jsonl');
    fs.writeFileSync(a, JSON.stringify({ i: id }));
    fs.writeFileSync(b, JSON.stringify({ d: id }));
    fs.utimesSync(a, old, old);
    fs.utimesSync(b, old, old);
  }

  const memBefore = fs.readFileSync(path.join(S, 'memory', 'my-memory.md'), 'utf8');
  const beforeN = fs.readdirSync(path.join(S, 'chronicle', 'index')).length;
  ok('⑨ 现场造好了：回收站空 + 12 套孤儿', beforeN === 13, 'index ' + beforeN + ' 个');

  let out = '';
  try {
    out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'maint.mjs'), '--days=14'], {
      env: { ...process.env, MINI_AGENT_DATA: DIR },
      encoding: 'utf8',
      timeout: 240000,
    });
  } catch (e) {
    out = (e.stdout || '') + (e.stderr || '');
  }

  const afterIndex = fs.readdirSync(path.join(S, 'chronicle', 'index'));
  const afterDocs = fs.readdirSync(path.join(S, 'chronicle', 'docs'));
  const memAfter = fs.readFileSync(path.join(S, 'memory', 'my-memory.md'), 'utf8');

  ok('⑩ ★回收站是空的，孤儿还是被收走了（这就是那个提前退出的现场）',
    afterIndex.length === 1 && afterDocs.length === 1,
    '跑后 index ' + afterIndex.length + ' / docs ' + afterDocs.length
    + (afterIndex.length > 1 ? ' —— 还是提前退出了' : ''));
  ok('⑪ 活会话的档案没被误收',
    afterIndex.includes('live001.json') && afterDocs.includes('live001.jsonl'), '');
  ok('⑫ 记忆本一字未动', memAfter === memBefore, memAfter === memBefore ? '' : '被动了！');
  ok('⑬ 孤儿真的进了打包（包落稳才删）',
    fs.existsSync(path.join(S, '_gc')), fs.existsSync(path.join(S, '_gc')) ? '' : '没有 _gc 目录 —— 是删了而不是打包了');

  fs.rmSync(DIR, { recursive: true, force: true });
}

console.log('\n' + '─'.repeat(50));
if (fails.length) {
  console.log('维护子进程跑全三件：' + pass + ' 过 / ' + fails.length + ' 挂');
  fails.forEach((f) => console.log('  · ' + f));
  process.exit(1);
} else {
  console.log('维护子进程跑全三件：' + pass + ' 过 / 0 挂');
}
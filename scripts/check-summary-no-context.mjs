#!/usr/bin/env node
/**
 * check-summary-no-context.mjs — 【摘要模型不许看到程序生成的上下文】
 *
 * 病根
 * ----
 * `compress.mjs` 的 `renderForSummary()` 把「所有 role 不是 tool / assistant 的消息」
 * 一律标成 `[主人]` —— 而 `context: true` 的那些消息正是 `role: 'user'`。
 * 于是**整份人设 + 记忆本 + 清单进度 + 现在几点 + 电量**全被当成主人说的话
 * 喂进摘要模型。
 *
 * 2026-10-27 已经出过一次真事故：真会话里躺着一条 **21935 字**的「摘要」，
 * 打开一看是整段系统提示词 + 整本记忆本子，**一个字没摘**。模型只会照抄；
 * 抄出来的东西带 `summary: true` 留在历史里，下次压缩再当素材喂回去，
 * 每轮滚一圈越滚越厚。
 *
 * 当时补的护栏是「正文里出现『设定 / 记忆本子』的标志行就切掉」，靠三个硬编码标记：
 *   `\n下面是本次对话的设定与规则` / `\n【这个会话的记忆本子】` / `\n# 会话记忆`
 *
 * **本轮把子Agent 和群聊的人设搬进 user 之后，开头变成了「（下面这段是设定和规矩…）」
 * 和「【本轮身份锚】」—— 三个标记一个都匹配不上，护栏静默失效。**
 * 这跟 MEMORY 第 17 条同源：任何「内容里出现某个标记」的判据，
 * 都必须假设内容可能是别的形状。
 *
 * 修法：改判**结构** `m.context === true`，不看文案。
 *
 * 验七件事：
 *   ① context 消息不进素材
 *   ② 摘要（summary:true）照旧进素材（它是压缩产物，不能因为带 context 就被吞）
 *   ③ 真对话照旧进素材（别把主人和鱼的话一起弄丢了）
 *   ④ 工具结果 / 助手消息不受影响
 *   ⑤ 反向验证：塞一条 2 万字的人设进去，产物里一个字都不许有
 *   ⑥ 反向验证：真对话必须还在（防「一刀切成全空」）
 *   ⑦ 静态：判据用的是 context 这个结构标记，不是文案匹配
 *
 * 只读源码 + 调一次纯函数，秒级完成。跑法：node scripts/check-summary-no-context.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0;
const fails = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fails.push(name); console.log('  ✗ ' + name + (detail ? '  —— ' + detail : '')); }
};

const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'compress.mjs')).href);
const render = mod.__for_test && mod.__for_test.renderForSummary;
if (typeof render !== 'function') {
  console.error('!! src/compress.mjs 的 __for_test.renderForSummary 拿不到，无法验证');
  process.exit(1);
}

console.log('\n一、结构判据：context 消息不许进素材');
{
  const BIG = 'SETTING_MARK_'.repeat(2000);   // 约 2.4 万字，模拟整份人设
  const messages = [
    { role: 'user', content: '【本轮身份锚】你就是下面那条消息里写的那个人。SETTING_MARK_开头的人设在这儿', context: true },
    { role: 'user', content: '【我的记忆本】记忆正文 MEMO_MARK_应该被排除', context: true },
    { role: 'user', content: '主人：今天把门禁跑一遍' },
    { role: 'assistant', content: '好的，我跑完了' },
    { role: 'tool', content: '工具输出 TOOL_MARK' },
  ];
  const out = render(messages);
  ok('① context 消息（人设）不进素材', !out.includes('SETTING_MARK'), '');
  ok('①b context 消息（记忆本）不进素材', !out.includes('MEMO_MARK'), '');
  ok('② 真对话照旧进素材', out.includes('今天把门禁跑一遍') && out.includes('我跑完了'), '');
  ok('③ 工具结果照旧进素材', out.includes('TOOL_MARK'), '');
  ok('④ 人设那条的引导语也不该出现', !out.includes('本轮身份锚'), '');
}

console.log('\n二、摘要（summary:true）必须照旧进素材');
{
  const messages = [
    { role: 'user', content: '早期摘要 EARLY_SUM_MARK', context: true, summary: true },
    { role: 'user', content: '主人：新的一句' },
  ];
  const out = render(messages);
  ok('⑤ summary:true 的早期摘要没被一起排除', out.includes('EARLY_SUM_MARK'),
    out.includes('EARLY_SUM_MARK') ? '' : '被当成 context 吞掉了 —— 早期对话就此失忆');
}

console.log('\n三、反向验证：2 万字人设塞进去，产物里一个字都不许有');
{
  const huge = Array.from({ length: 400 }, (_, i) => `第${i}行：人设正文 HUGE_SETTING_${i} 这里是规矩描述`).join('\n');
  const messages = [
    { role: 'system', content: huge },
    { role: 'user', content: '【本轮身份锚】\n\n' + huge, context: true },
    { role: 'user', content: '主人：这次只要这一句' },
  ];
  const out = render(messages);
  ok('⑥ 巨型人设一个字都没漏进素材', !out.includes('HUGE_SETTING_'), '产物 ' + out.length + ' 字');
  ok('⑦ 但真对话还在（不是一刀切成全空）', out.includes('这次只要这一句'), '产物 ' + out.length + ' 字');
}

console.log('\n四、静态：判据必须是结构标记，不是文案匹配');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'compress.mjs'), 'utf8');
  const i = src.indexOf('function renderForSummary');
  const body = i >= 0 ? src.slice(i, i + 6000) : '';
  /* 剥注释后判：真代码里必须有 m.context 这个判据 */
  const code = body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
  ok('⑧ 真代码里有 `m.context === true` 的判据',
    /m\.context\s*===\s*true/.test(code),
    /m\.context\s*===\s*true/.test(code) ? '' : '找不到 —— 只靠旧文案标记守着，改了文案就失效');
  ok('⑨ 那个判据没有把 summary 一起排除',
    !/m\.context\s*===\s*true\s*\)\s*continue/.test(code) || /SUMMARY_FLAG/.test(code),
    '');
}

console.log('\n' + '─'.repeat(50));
if (fails.length) {
  console.log('摘要不吃上下文：' + pass + ' 过 / ' + fails.length + ' 挂');
  fails.forEach((f) => console.log('  · ' + f));
  process.exit(1);
} else {
  console.log('摘要不吃上下文：' + pass + ' 过 / 0 挂');
}
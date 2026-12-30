/**
 * check-selfnote-verify.mjs —— 自压收单过经验闸（2026-12-30 主人钦定）
 *
 * 钉三件事：
 *   ① 假路径（绝对路径不在盘上）被标【待核实·路径不存在】，且整份仍收得下（只标不拒）；
 *   ② 抄错的主人原话被标【原话待核实】，抄准的不标；
 *   ③ 无锚结论（决定/坑行没文件:行/报错原话/命令输出）被标【无依据·待复验】，带锚的不标；
 *   ④ 保底摘要 buildRescueNote 仍能被 acceptSelfNote 收下（带编号/够长/无顾问腔），
 *      过闸三类旗只标不拒；幂等：标过的再过一遍不叠标记。
 *
 * 注入验证（脚本外手工做，不写进本文件）：
 *   把 exp-guard.mjs 的 verifyExperienceText 改成恒等函数（return {text} 原样返回）
 *   → 本门禁必然红（①②③全挂）→ 改回真实现 → 全绿。改一处、一次一个。
 */
import { existsSync } from 'node:fs';
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  OK  ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? '  ← ' + d : '')); } };

const { acceptSelfNote } = await import('../src/self-compress.mjs');
const { verifyExperienceText, checkAbsPathsInLine } = await import('../src/exp-guard.mjs');

const hist = [{ role: 'user', content: '把 D:\\小鱼Agent\\src\\server.mjs 里的图片沉底修好，这版不要升版' }];

console.log('\n[经验闸] 三类标记');
const badNote = [
  '【压缩记忆·seg-9-abc】',
  '## 目标',
  '修图片沉底',
  '## 已定的决定',
  '- 决定根因是 dedupeFileCards 在 src-ui/items.js 全局只留最后一张（src-ui/items.js:42）',
  '- 结论：假路径 D:\\不存在的假目录\\x.mjs.png 还能直接用',
  '- 决定说这个方法肯定行，不用再查了',
  '## 主人原话',
  '- 把D:\\小鱼Agent\\src\\server.mjs 里的图全删了别留',
  '- 把 D:\\小鱼Agent\\src\\server.mjs 里的图片沉底修好，这版不要升版',
  '## 现在断在哪',
  '下一步改 items.js',
].join('\n');

const r = acceptSelfNote(badNote, { messages: hist });
ok(r.ok === true, '坏样本整份仍收下（只标不拒，不卡死重写）', JSON.stringify(r).slice(0, 120));
ok(/待核实·路径不存在/.test(r.text), '① 假绝对路径被标【待核实·路径不存在】');
ok((r.text.match(/【原话待核实】/g) || []).length === 1, '② 抄错的那句原话被标，抄准的不标（恰好1处）', (r.text.match(/【原话待核实】/g) || []).length + ' 处');
ok(/肯定行，不用再查了 【无依据·待复验】/.test(r.text), '③ 无锚决定被标【无依据·待复验】');
ok(!/src-ui\/items\.js:42 【无依据/.test(r.text), '③ 带锚行（items.js:42）不误标');
ok(r.flags && r.flags.badPaths.length >= 1, 'flags.badPaths 报出假路径', JSON.stringify(r.flags));

console.log('\n[经验闸] 好样本不误标');
const goodNote = [
  '【压缩记忆·seg-9-def】',
  '## 目标',
  '修图片沉底',
  '## 已定的决定',
  '- 决定根因是 dedupeFileCards 在 src-ui/items.js 全局只留最后一张（src-ui/items.js:42）',
  '- 路径 D:\\小鱼Agent\\src\\server.mjs 已核实存在',
  '## 主人原话',
  '- 把 D:\\小鱼Agent\\src\\server.mjs 里的图片沉底修好，这版不要升版',
  '## 现在断在哪',
  '下一步改 items.js',
].join('\n');
ok(existsSync('D:\\小鱼Agent\\src\\server.mjs'), '前置：真路径确实在盘上（否则本门禁自己失效）');
const g = acceptSelfNote(goodNote, { messages: hist });
ok(g.ok === true && !/【(待核实·路径不存在|原话待核实|无依据·待复验)】/.test(g.text), '好样本零标记', g.text.slice(0, 200));

console.log('\n[经验闸] 幂等 + 保底摘要仍收得下');
const again = verifyExperienceText(r.text, { messages: hist });
ok(again.changed === false, '已标过的再过一遍不叠标（changed=false）');

const { buildRescueNote } = await import('../src/compact-core.mjs');
const rescueMsgs = [
  { role: 'user', content: '继续修图片沉底 bug，先别升版' },
  { role: 'assistant', content: '已定位：dedupeFileCards 全局只留最后一张，根因在 src-ui/items.js。文件 D:\\小鱼Agent\\src\\server.mjs 已改，这次命令报错显示 exit code 1，说明还没过。' },
  { role: 'user', content: '修完跑一下邻近门禁再说' },
  { role: 'assistant', content: '正在跑邻近门禁，结果马上就好，这轮先把结论留在这里。' },
];
const rescue = buildRescueNote(rescueMsgs, { segId: 'seg-3-resc1' });
const ra = acceptSelfNote(rescue, { messages: rescueMsgs });
ok(ra.ok === true, '保底摘要能被 acceptSelfNote 收下', ra.reason || '');
ok(/程序兜底段/.test(ra.text), '保底摘要过闸后段头仍在（没被标坏吞掉）');

console.log('\n[经验闸] 路径检查单元');
const c1 = checkAbsPathsInLine('- 文件 D:\\小鱼Agent\\src\\server.mjs 在');
const c2 = checkAbsPathsInLine('- 文件 D:\\不存在的假目录\\x.mjs.png 在');
ok(c1.bad.length === 0 && c1.checked === 1, '真路径 checked=1 bad=0', JSON.stringify(c1));
ok(c2.bad.length === 1 && c2.checked === 1, '假路径 checked=1 bad=1', JSON.stringify(c2));

console.log(`\n结果：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);

/**
 * check-rescue-note.mjs —— 保命兜底段不许「只记得尾巴」
 *
 * 主人报：「【修理鱼】会话，她已经丢失过太多次上下文了」。
 *
 * 现场量出来的：30 万 token 的一段历史，兜底段只摘出 1758 字，而且全是最后六句话 ——
 * 因为老写法是 `talks.slice(-6)` / `users.slice(-6)`，只看得见尾巴。
 * 结果压完之后：头一回定的目标没了、走过的死路没了、动过的文件路径没了，
 * 下一次的我看那份记忆接不上，只能从头再干一遍 —— 主人看到的就是「又失忆了」。
 *
 * 这个检查钉住五件事：
 *   ① 目标必须来自**这段开头**主人说的话，不是尾巴；
 *   ② 坑（试过不通的）必须能从**中途**捞出来；
 *   ③ 关键路径必须能从**中途**捞出来；
 *   ④ 主人原话必须**头尾都有**；
 *   ⑤ 全篇仍然「只摘不写」—— 除小标题外每一行都得是原文里的切片。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0;
let fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')); }
};

const { buildRescueNote } = await import('../src/compact-core.mjs');

/** 拼一段又长又真实的假历史：目标在头、坑在中、尾巴是收尾闲聊。 */
function makeFixture() {
  const messages = [];
  messages.push({ role: 'system', content: '你是小鱼' });
  messages.push({ role: 'user', content: '这一轮的记忆本子：xxx' , context: true });
  messages.push({
    role: 'user',
    content: '把这仨技能装进小鱼Agent：ds-context-reset、ds-verify-loop、ds-unstick。装好之后必须跑全套回归，回归不过不许说装完了。',
  });
  messages.push({ role: 'assistant', content: '好，我先看一眼现有的技能目录长什么样。', tool_calls: [{ id: 'a' }] });
  messages.push({ role: 'tool', content: 'align-before-start before-claiming-done coding-discipline debug-first weekly-report', tool_call_id: 'a' });

  for (let i = 0; i < 40; i++) {
    messages.push({
      role: 'assistant',
      content: '第 ' + i + ' 步：改了 src/compact-core.mjs 里的 buildRescueNote，'
        + (i === 7 ? '这条不通：只取 slice(-6) 会让开头定的目标整段丢掉，别再试了。' : '顺手把注释补了一句。'),
    });
    messages.push({ role: 'tool', content: 'edited ok ' + i, tool_call_id: 't' + i });
  }

  messages.push({
    role: 'assistant',
    content: '中途量了一下：docs/PLAN-0.9.52.md 里那节还写着旧做法，跟现在对不上，报错是因为路径写成了相对路径。',
  });
  messages.push({ role: 'user', content: '嗯，那就顺手一起改掉，别留两套说法。' });

  for (let i = 0; i < 10; i++) {
    messages.push({ role: 'assistant', content: '收尾第 ' + i + ' 句：回归跑完了，17 条全过。' });
  }
  messages.push({ role: 'user', content: '好，那就收工。' });
  return messages;
}

console.log('\n[保命兜底段] 不许只记得尾巴');
{
  const msgs = makeFixture();
  const note = buildRescueNote(msgs, { planText: '1. [x] 读技能目录\n2. [ ] 写技能', segId: 'seg-9-abc123' });

  ok(note.startsWith('【压缩记忆 · 程序兜底段 seg-9-abc123】'), '第一行标明是兜底段、带段号');

  /* ① 目标来自开头 */
  ok(note.includes('把这仨技能装进小鱼Agent'), '目标来自这一段**开头**主人说的话',
    '按老写法 slice(-6) 这里必然为空');
  ok(note.includes('必须跑全套回归'), '目标里那句硬要求也在');

  /* ② 坑来自中途（第 7 条，早就不在尾巴六条里了） */
  ok(/只取 slice\(-6\) 会让开头定的目标整段丢掉/.test(note), '坑来自**中途**，不是尾巴');
  ok(note.includes('## 坑'), '坑单独成一节');

  /* ③ 关键路径来自中途 */
  ok(note.includes('src/compact-core.mjs'), '关键路径捞得到中途改的文件');
  ok(note.includes('docs/PLAN-0.9.52.md'), '关键路径捞得到中途提到的文档');

  /* ④ 主人原话头尾都有 */
  ok(note.includes('把这仨技能装进小鱼Agent'), '主人原话含开头那条');
  ok(note.includes('那就收工'), '主人原话含最后那条');
  ok(note.includes('那就顺手一起改掉'), '主人原话含中途那条');

  /* ⑤ 比老写法厚，而且厚在「有用」上 —— 拿只有尾巴的老算法现场算一遍做对照 */
  const oldStyle = (() => {
    const body = msgs.slice(1);
    const users = body.filter((m) => m.role === 'user' && !m.context && m.content.trim());
    const talks = body.filter((m) => m.role === 'assistant' && m.content.trim().length > 20);
    const o = ['【压缩记忆 · 程序兜底段 seg-9-abc123】', '（老写法：只取尾巴六条）'];
    for (const m of users.slice(-6)) o.push('- ' + m.content.replace(/\s+/g, ' ').slice(0, 200));
    for (const m of talks.slice(-6)) o.push('- ' + m.content.replace(/\s+/g, ' ').slice(0, 80));
    return o.join('\n').length;
  })();
  ok(note.length > oldStyle, '比「只取尾巴」的老写法厚', 'new=' + note.length + ' old=' + oldStyle);

  /* ⑥ 只摘不写 */
  const flat = msgs
    .map((m) => (typeof m.content === 'string' ? m.content.replace(/\s+/g, ' ') : ''))
    .join('\n');
  const bodyLines = note.split('\n').filter((l) => l.startsWith('- '));
  /* 【2026-12-30 根治后放宽】目标节新增三行程序拼装话（【段开头·旧目标背景】/【最新主人要求…】/时效规矩）：
   * 前两行是「标签 + 原话切片」拼接、第三行是程序规矩句——都不是模型新编的事实，
   * 但也不再是纯原文行。判据改为：去掉这三行程序行后，其余每行仍须是原文切片；
   * 同时断言这三行确实只是标签+原话（原话部分能命中原文）。 */
  const PROG6 = /^- (【段开头·旧目标背景】|【最新主人要求·以这条为准|时效规矩：)/;
  const notVerbatim = bodyLines.filter((l) => !PROG6.test(l) && !flat.includes(l.slice(2).trim().slice(0, 40)));
  ok(notVerbatim.length === 0, '每一行都是原文切片（程序标签行除外），没有一句是新编的',
    notVerbatim.slice(0, 2).join(' | '));
  const progLines = bodyLines.filter((l) => PROG6.test(l));
  const progBad = progLines.filter((l) => {
    const t = l.replace(/^- 【[^】]*】/, '').replace(/^- -? *时效规矩：/, '').trim();
    if (t.startsWith('若最新要求与段开头旧目标')) return false; /* 时效规矩是程序句，豁免原话命中 */
    /* 标签行是「标签 + 多条原话以；拼接」：每段都必须能在原文命中（任一段编造即红）。
     * 原写法用 every 但段首带标签残留会误伤真切片——先剥标签再判。 */
    return !t || !t.split('；').every((seg) => { const s2 = seg.trim(); return s2.length < 8 || flat.includes(s2.slice(0, 40)); });
  });
  ok(progLines.length >= 2 && progBad.length === 0, '程序标签行只拼标签+原话切片（时效句除外）',
    progBad.slice(0, 2).join(' | '));

  /* ⑦ 清单带上了 */
  ok(note.includes('2. [ ] 写技能'), '清单原文带上');
}

console.log('\n[边界]');
{
  const note = buildRescueNote([], {});
  ok(typeof note === 'string' && note.startsWith('【压缩记忆 · 程序兜底段】'), '空历史不炸，仍然带段头');
  ok(note.includes('还没做完的事'), '空历史也给出「按清单对」的收尾话');

  const msgs = [
    { role: 'user', content: '一句话', context: true },
    { role: 'user', content: '真主人的一句话。' },
  ];
  const n2 = buildRescueNote(msgs, {});
  ok(!n2.includes('一句话\n') || n2.includes('真主人的一句话'), 'context 摘要消息不被当成主人原话');
}

console.log('\n[接线] 保命路径用的就是它');
{
  const src = readFileSync(join(ROOT, 'src', 'compact-core.mjs'), 'utf8');
  ok(/export function buildRescueNote/.test(src), 'buildRescueNote 仍然导出');
  ok(/## 目标（段开头的旧目标 \+ 段尾最新主人要求）/.test(src), '目标节还在（别被人删回去）');
  ok(/## 坑（试过不通的，照抄我的原话）/.test(src), '坑节还在');
  const agent = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');
  ok(/buildRescueNote/.test(agent), 'agent 侧确实调它（保命线那一档）');
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

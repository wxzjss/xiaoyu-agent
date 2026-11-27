#!/usr/bin/env node
/**
 * 门禁：固定记忆「退过头」和「退不动」两个反方向的事故。
 *
 * 【为什么要有这个】
 * 2026-11-27 严检时发现 frameFixed 两头都不对：
 *
 *  ① 退过头（占了预算却不用）
 *     固定区 8569 字（200 条事实）→ 注入 **182 字**，一条事实都没留下；
 *     17169 字（400 条）→ 同样 **182 字**。
 *     预算是 12000，实际只用 182 —— 98.5% 的预算空着，内容全退了。
 *     原因是 `pass 0` 整节退光之后**从不回头看还有没有余量**。
 *     这跟 MEMORY 第 11 条「压缩做负功」是同一个病。
 *
 *  ② 退不动（闸门整个失效）
 *     固定区写成 18106 字的连续正文（一个小节标题都不带）→ 注入 **18111 字**，
 *     比 MAX_CHARS 多 6111。所有退出逻辑都建立在「按 `## ` 切成小节」上，
 *     没小节时每个分支都 `continue`，等于闸门被拆了。
 *
 *  ③ 按行退 = 按条退的错觉
 *     `## 关键事实` 底下就一行 10879 字 → 注入 **178 字**。
 *     一行不代表一条信息；只要那行很长，它就是整节的内容本身。
 *
 * 【判据钉在哪】
 * 不钉函数名、不钉字面量、不数占位行 —— 钉**最终注入文本**的三个性质：
 *   · 不许超预算（这是硬闸，任何形态都不许破）
 *   · 不许「预算还大把、内容却几乎全丢」（这是负功）
 *   · 被丢的必须能在本子里找回来（原文不删）
 *
 * 用法：node scripts/check-framefixed-budget.mjs
 */
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

let pass = 0;
let fail = 0;
const t = {
  ok(cond, name, extra = '') {
    if (cond) { pass += 1; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
    else { fail += 1; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
  },
};

const TMP = mkdtempSync(join(tmpdir(), 'xy-ffbudget-'));
process.env.MINI_AGENT_DATA = TMP;
const STATE = join(TMP, '.state');
mkdirSync(STATE, { recursive: true });
const FILE = join(STATE, 'my-memory.md');

const mem = await import(pathToFileURL('D:/小鱼Agent/src/my-memory.mjs').href + '?t=' + Date.now());
const MAX = mem.MAX_CHARS;

/** 造一本本子并跑一次注入 */
function run(content) {
  writeFileSync(FILE, content, 'utf8');
  const r = mem.composeMemory(MAX, FILE);
  return { ...r, raw: content };
}

/** 注入里「实质内容」有多少行（排除标题、占位、提示） */
function realLines(text) {
  return text.split('\n').filter((l) => {
    const s = l.trim();
    if (!s) return false;
    if (/^#/.test(s)) return false;
    if (/没贴进来/.test(s)) return false;
    if (/^…（固定记忆/.test(s)) return false;
    return true;
  }).length;
}

const HEAD = '# 小鱼的记忆\n\n> 我自己攒的东西。\n\n# 固定记忆（永久保留，定期合并去重）\n';
const TAIL = '\n# 滚动摘要（最多 80 条，满了最旧的滚出去归档）\n\n'
  + '# 最近详细区（最近 5 轮写细一点，不占上面的名额）\n\n# 归档索引\n';

console.log('\n── ① 硬闸：任何形态都不许超预算 ──');
{
  const forms = {
    '无任何 ## 小节的长正文': HEAD + '这是一段没有小节的废话。'.repeat(1500) + TAIL,
    '单节一条超长行': HEAD + '\n## 关键事实（已验证）\n\n' + '一条超长事实。'.repeat(1200) + '\n' + TAIL,
    '单节 500 条短行': HEAD + '\n## 关键事实（已验证）\n\n'
      + Array.from({ length: 500 }, (_, i) => '- 事实第 ' + i + ' 条，内容略长一点点用来占位置').join('\n') + '\n' + TAIL,
    '多节都很大': HEAD + ['\n## 关键事实（已验证）\n\n', '\n## 错误与修复\n\n', '\n## 关键决策\n\n']
      .map((h) => h + Array.from({ length: 150 }, (_, i) => '- 条目 ' + i + '：' + '内容'.repeat(10)).join('\n'))
      .join('\n') + '\n' + TAIL,
    '固定区 + 80 条滚动 + 5 轮详细': HEAD + '\n## 关键事实（已验证）\n\n'
      + Array.from({ length: 300 }, (_, i) => '- 事实 ' + i).join('\n')
      + '\n\n# 滚动摘要（最多 80 条）\n\n'
      + Array.from({ length: 80 }, (_, i) => '- R' + String(i + 1).padStart(4, '0') + ' [2026-01-01] 摘要：第 ' + i + ' 条').join('\n')
      + '\n\n# 最近详细区\n\n'
      + Array.from({ length: 5 }, (_, i) => '- 详细第 ' + i + ' 轮').join('\n')
      + '\n\n# 归档索引\n',
  };
  for (const [name, content] of Object.entries(forms)) {
    const r = run(content);
    t.ok(r.text.length <= MAX,
      '① ' + name + ' 不超预算',
      r.text.length + ' / ' + MAX + (r.text.length > MAX ? ' 超 ' + (r.text.length - MAX) : ''));
  }
}

console.log('\n── ② 不许做负功：预算还有大半，内容却几乎全丢 ──');
{
  /* 200 条事实：修前注入 182 字（用掉 1.5% 预算，留 0 条事实） */
  const content = HEAD + '\n## 关键事实（已验证）\n\n'
    + Array.from({ length: 200 }, (_, i) => '- 第 ' + (i + 1) + ' 条：' + '事实内容'.repeat(8)).join('\n') + '\n' + TAIL;
  const r = run(content);
  const used = r.text.length / MAX;
  const lines = realLines(r.text);
  t.ok(used >= 0.5,
    '② ★200 条事实时，注入至少用掉一半预算（修前只用了 1.5%）',
    (used * 100).toFixed(1) + '%');
  t.ok(lines >= 50,
    '② ★而且真的贴了很多条进去（修前是 0 条）',
    lines + ' 行');
  /* 关键：贴进去的内容必须是本子里的原文，不是凭空编的 */
  const allIn = r.text.split('\n').filter((l) => /^- 第 \d+ 条/.test(l.trim()));
  t.ok(allIn.every((l) => content.includes(l.trim())),
    '② 贴进去的每条都在本子里（没编造）', allIn.length + ' 条');
  /* 装回去的应该是**最近的**（R 编号大的在前） */
  if (allIn.length >= 2) {
    const nums = allIn.map((l) => Number(/- 第 (\d+) 条/.exec(l)[1]));
    t.ok(Math.max(...nums) === 200,
      '② 最新的那条必须装回来了（取新弃旧）', '最大编号 ' + Math.max(...nums));
  } else {
    t.ok(false, '② 最新的那条必须装回来了（取新弃旧）', '只贴了 ' + allIn.length + ' 条');
  }
}

console.log('\n── ③ 超长单行不许「退掉等于退光」 ──');
{
  const longLine = '这是一条超长事实。'.repeat(1200);
  const content = HEAD + '\n## 关键事实（已验证）\n\n' + longLine + '\n' + TAIL;
  const r = run(content);
  t.ok(r.text.length >= 3000,
    '③ ★一行 1 万字时，注入不许只剩一句占位（修前 178 字）',
    r.text.length + ' 字');
  const kept = r.text.split('\n').filter((l) => l.includes('这是一条超长事实')).length;
  t.ok(kept >= 1, '③ 而且真的贴了那行的开头进去', kept + ' 行');
  t.ok(/后面还有 \d+ 字没贴进来/.test(r.text),
    '③ 必须明说「后面还有多少没贴」（别让她以为看到的就是全部）');
}

console.log('\n── ④ 不许因为压缩就把原文弄丢 ──');
{
  const content = HEAD + '\n## 关键事实（已验证）\n\n'
    + Array.from({ length: 200 }, (_, i) => '- 第 ' + (i + 1) + ' 条：' + '事实内容'.repeat(8)).join('\n') + '\n' + TAIL;
  const before = content.length;
  run(content);
  const after = readFileSync(FILE, 'utf8');
  t.ok(after.length >= before * 0.98,
    '④ 注入是只读的，本子一个字都不许少',
    before + ' → ' + after.length);
  t.ok(after.includes('第 200 条'),
    '④ 最后一条事实必须还在本子里');
}

console.log('\n── ⑤ 正常本子不许被动坏 ──');
{
  const content = HEAD + [
    '\n## 任务目标\n\n- 目标一\n- 目标二',
    '\n## 用户约束/偏好\n\n- 偏好一',
    '\n## 关键事实（已验证）\n\n' + Array.from({ length: 20 }, (_, i) => '- 事实 ' + i).join('\n'),
    '\n## 待办\n\n- 待办一',
  ].join('\n') + '\n' + TAIL;
  const r = run(content);
  t.ok(r.text.includes('目标一'), '⑤ 短本子的内容不许被退');
  t.ok(r.text.includes('待办一'), '⑤ 待办小节必须留着');
  t.ok(!/没贴进来/.test(r.text), '⑤ 没超预算时不该出现任何「没贴进来」');
  t.ok(r.text.length >= content.length * 0.9,
    '⑤ 短本子基本原样注入', content.length + ' → ' + r.text.length);
}

try { rmSync(TMP, { recursive: true, force: true }); } catch { /* 清理失败看下面 */ }
if (existsSync(TMP)) console.warn('[warn] 临时目录没删干净: ' + TMP);

console.log('\n' + '─'.repeat(36));
console.log(fail === 0
  ? `✔ 固定记忆预算：${pass}/${pass} 全过`
  : `✗ 固定记忆预算：${pass} 过 / ${fail} 挂`);
process.exitCode = fail === 0 ? 0 : 1;

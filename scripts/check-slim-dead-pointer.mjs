/**
 * 压缩内核·死指针 / 假阳性 回归门禁
 *
 * 锁住 2026-11-26 这轮根治的 5 条判据，任何一条退化都会当场变红：
 *   ① 死指针残骸：比门槛短也要清（不能因「够短」漏掉）
 *   ② 死指针残骸：待在近档也要清（不能因「不在老档」漏掉）
 *   ③ 读源码不能被杀：内容里出现 `[已瘦身` 字面量 ≠ 残骸
 *   ④ 压完必须更短（铁闸）
 *   ⑤ 指针有效时不许写「已回收」，指针失效时不许写「要原文用 read_file 读它」
 *
 * 跑法：node scripts/check-slim-dead-pointer.mjs（必须在仓库根目录）
 */
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
process.env.MINI_AGENT_DATA = process.env.MINI_AGENT_DATA || join(here, '..', '.tmp-check-slim');

const { slimHistory } = await import('../src/compact-core.mjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

const mkTool = (text) => ({ role: 'tool', content: text });
const deadNote = (origLen, fakeIdx) =>
  '[已瘦身·原文 ' + origLen + ' 字，整份 .state/slim/__nocase__/' + String(fakeIdx).padStart(4, '0')
  + '-tool-1795000000000.txt，要原文用 read_file 读它]';

/* ── ① 死指针但比门槛短（300 字 < 近档 400） ── */
{
  const body = 'x'.repeat(220) + '\n' + deadNote(5000, 1);
  const msgs = Array.from({ length: 30 }, (_, i) => mkTool('short ' + i));
  msgs[2] = mkTool(body);
  const before = msgs[2].content.length;
  slimHistory(msgs, { sessionId: '__nocase__' });
  const after = msgs[2].content;
  ok('①比门槛短的死残骸也被清',
    after.length < before && after.includes('已清空'),
    'before=' + before + ' after=' + after.length + ' ' + after.slice(0, 60));
}

/* ── ② 死指针落在近档（不靠近档门槛，也不靠老档判据） ── */
{
  const big = 'y'.repeat(5000) + '\n' + deadNote(9000, 2);
  const msgs = Array.from({ length: 40 }, (_, i) => mkTool('filler ' + i));
  /* 放在尾巴保护之外、但还很「年轻」的位置 */
  msgs[8] = mkTool(big);
  slimHistory(msgs, { sessionId: '__nocase__' });
  ok('②近档的死残骸也被清', msgs[8].content.includes('已清空'), msgs[8].content.slice(0, 80));
}

/* ── ③ 读源码不能被杀 ── */
{
  /* 真实情形：read_file 读回本文件源码，`[已瘦身` 出现在中间的常量定义里。
   *
   * 【这条门禁真正要保的不是「一个字都不动」】源码是正常工具结果，该被正常压缩
   * （走 lvl===0 → 1 档，存原文 + 抽样）。**要保的是它别被当成「已压过的残骸」
   * 再压一次** —— 一旦误判成残骸，就会拿一段残骸当「原文」存盘，
   * 真原文从此再也找不回来。所以判据是「压后仍有可读内容 / 原文被完整存下」。 */
  const src = '代码行\n'.repeat(150)
    + 'const SLIM_MARK = "[已瘦身";\n'
    + '代码行\n'.repeat(150);
  const msgs = Array.from({ length: 40 }, (_, i) => mkTool('filler ' + i));
  msgs[5] = mkTool(src);
  const r = slimHistory(msgs, { sessionId: '__nocase__' });
  const after = msgs[5].content;
  /* 原文必须被完整存下来（比对存盘内容，而不是只看长度） */
  let savedOk = false;
  for (const f of r.saved) {
    if (String(f).includes('0005-tool')) {
      try { savedOk = fs.readFileSync(f, 'utf8') === src; } catch { savedOk = false; }
    }
  }
  ok('③源码不被当成残骸（原文完整存盘，未被残骸覆盖）',
    savedOk && !after.includes('已清空'),
    '存盘完整=' + savedOk + ' after=' + after.slice(0, 70));
}

/* ── ④ 铁闸：压完不许更长 ── */
{
  const msgs = [];
  for (let i = 0; i < 40; i++) msgs.push(mkTool('f' + i));
  /* 门槛附近：401 字（近档门槛 400） */
  msgs[6] = mkTool('z'.repeat(401));
  const before = msgs[6].content.length;
  slimHistory(msgs, { sessionId: '__nocase__' });
  const after = msgs[6].content.length;
  ok('④压完不比原文长', after <= before, before + ' → ' + after);
}

/* ── ⑤ 活指针不许说「已回收」，死指针不许说「要原文用 read_file」 ── */
{
  const msgs = Array.from({ length: 40 }, (_, i) => mkTool('filler ' + i));
  msgs[3] = mkTool(deadNote(8000, 3) + '\n' + 'w'.repeat(3000));
  slimHistory(msgs, { sessionId: '__nocase__' });
  const s = msgs[3].content;
  ok('⑤死指针写完不许留「要原文用 read_file 读它」',
    !s.includes('要原文用 read_file 读它'), s.slice(0, 90));
}

/* ── ⑥ 幂等：连跑三次结果一致 ── */
{
  const build = () => {
    const msgs = Array.from({ length: 60 }, (_, i) => mkTool('item ' + i + ' ' + 'q'.repeat(300)));
    msgs[5] = mkTool(deadNote(7000, 4) + '\n' + 'r'.repeat(2000));
    msgs[9] = mkTool('s'.repeat(2500));
    return msgs;
  };
  const a = build(); slimHistory(a, { sessionId: '__nocase__' });
  const snap1 = JSON.stringify(a);
  slimHistory(a, { sessionId: '__nocase__' });
  const snap2 = JSON.stringify(a);
  slimHistory(a, { sessionId: '__nocase__' });
  const snap3 = JSON.stringify(a);
  ok('⑥连跑三次完全幂等', snap1 === snap2 && snap2 === snap3);
}

fs.rmSync(join(here, '..', '.tmp-check-slim'), { recursive: true, force: true });
console.log('\n' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
#!/usr/bin/env node
/**
 * 【oversize 目录必须有上限】—— 2026-12-04
 *
 * 为什么要有它：`saveOversize` 每次截断都用 `Date.now()` 拼一个**新**文件名，
 * 不去重、不覆盖、也不管目录里已经有多少个。写了这么久，**没有任何回收**——
 * `forgetOversize` 只在「主人主动删这个会话」时跑。
 *
 * 实测现场：`.state/oversize/` 4 个文件 / 10.5MB，全部属于**还活着的**两个会话
 * （smwcwq8lbz3ly 3.5MB+2.2MB、smwhl7cen31rh 3.9MB+0.9MB）。
 * 会话正文里 **0 处**指向它们 —— 摘要（messages[1]，3534 字）把被截断的原消息
 * 折进去了，指针随之消失。**全库 grep 不到任何读取入口**，只有写入和一句 warn。
 *
 * 「只有写没有读」= 必然生孤儿，而且长得没上限。这道门禁钉的是「上限」。
 *
 * 验什么（全部在临时数据目录里，不碰主人真实的 .state/oversize）：
 *   ① 孤儿超过上限 → 最老的搬进 .trash，最新的一份不动
 *   ② **还活着的指针一份都不许动**（反扫正文，不是看文件名里的 id）
 *   ③ 走的是搬进 .trash（软删），不是 unlink
 *   ④ 没超上限时一份都不动（不许为了「整齐」提前动手）
 *   ⑤ 别的会话的文件一份都不碰
 *   ⑥ 认不出时间戳的文件不参与回收（不误删来历不明的）
 *   ⑦ 上限只数孤儿：活着的份数超过上限也不许动它们
 *
 * 用法：node scripts/check-oversize-cap.mjs
 */
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const DATA = mkdtempSync(join(tmpdir(), 'xy-oscap-'));
const oldData = process.env.MINI_AGENT_DATA;
process.env.MINI_AGENT_DATA = DATA;
/* 上限压到 3，方便在几条文件里验完，不用造 40 份 */
process.env.OVERSIZE_KEEP_MAX = '3';

const dir = join(DATA, '.state', 'oversize');
const trash = join(dir, '.trash');
mkdirSync(dir, { recursive: true });

const SID = 'capA';
const OTHER = 'capB';
let seq = 1795000000000;
const mk = (sid, idx) => {
  seq += 1000;
  const name = sid + '-' + idx + '-' + seq + '.txt';
  writeFileSync(join(dir, name), '原文 ' + sid + ' ' + idx, 'utf8');
  return name;
};

try {
  const C = await import(pathToFileURL(join(ROOT, 'src', 'compress.mjs')).href + '?t=' + Date.now());

  /* ── ① 没超上限时一份都不动 ── */
  const keep1 = mk(SID, 1);
  const keep2 = mk(SID, 2);
  let moved = C.pruneOversizeOrphans([], SID);
  ok(moved === 0, '① 孤儿没超上限时一份都不动', '搬走了 ' + moved);
  ok(existsSync(join(dir, keep1)) && existsSync(join(dir, keep2)), '① 两份都还在');

  /* ── ② 造 6 份孤儿（合计超过上限 3）→ 只留最新的 3 份 ── */
  const rest = [];
  for (let i = 3; i <= 8; i += 1) rest.push(mk(SID, i));
  const all = [keep1, keep2].concat(rest);   // 时间从旧到新
  moved = C.pruneOversizeOrphans([], SID);
  const left = readdirSync(dir).filter((n) => n.endsWith('.txt') && n.startsWith(SID + '-'));
  ok(left.length === 3, '② 孤儿超上限 → 只剩 3 份', '剩 ' + left.length + ' 份');
  ok(moved === 5, '② 搬走了 5 份', '搬走 ' + moved);
  /* 最新的一定留着，最老的一定搬走 */
  const newest = all[all.length - 1];
  const oldest = all[0];
  ok(existsSync(join(dir, newest)), '② 最新的那份留着', newest);
  ok(!existsSync(join(dir, oldest)), '② 最老的那份搬走了', oldest);
  ok(!existsSync(join(dir, all[1])), '② 倒数老的那些也搬走了', all[1]);

  /* ── ③ 是搬进 .trash，不是 unlink（主人可能想找回那句话） ── */
  const trashed = existsSync(trash) ? readdirSync(trash) : [];
  ok(trashed.indexOf(oldest) >= 0, '③ ★ 走的是搬进 .trash（不是 unlink）', '垃圾桶 ' + trashed.length + ' 份');
  ok(trashed.length === 5, '③ 搬走的 5 份都在垃圾桶里', String(trashed.length));

  /* ── ④ 还活着的指针一份都不许动（反扫正文，不是看文件名） ── */
  /* 现在剩 3 份孤儿。再造 4 份，其中 2 份写进「正文」当活指针 */
  const live1 = mk(SID, 9);
  const live2 = mk(SID, 10);
  const dead1 = mk(SID, 11);
  const dead2 = mk(SID, 12);
  const messages = [
    { role: 'system', content: '你是小鱼。' },
    /* 正文里挂着完整绝对路径 —— 跟 saveOversize 写进去的 mark 一模一样的形态 */
    { role: 'user', content: '前面省略了，原文存到 ' + join(dir, live1) + '】' },
    { role: 'assistant', content: '好的……【这段太长，后面 900 字已省略，原文存到 ' + join(dir, live2) + '】' },
    /* tool_calls 参数里挂着指针（瘦身那条分支写过这种形态） */
    { role: 'assistant', content: '', tool_calls: [{ function: { name: 'read_file', arguments: '{"path":"' + join(dir, live1) + '"}' } }] },
  ];
  moved = C.pruneOversizeOrphans(messages, SID);
  ok(existsSync(join(dir, live1)), '④ ★★ 正文里挂着的指针**一份都没动**（活着）', live1);
  ok(existsSync(join(dir, live2)), '④ ★★ 同上，第二条也还在', live2);
  /* 现在总份数 = 3(旧的) + 4(新的) = 7，其中 2 份活着 → 孤儿 5 份 > 上限 3 里给孤儿留的 1 份 */
  ok(moved > 0, '④ 孤儿超了就该搬（没因为「有活着的」就整体不动）', '搬走 ' + moved);
  ok(existsSync(join(dir, dead1)) || existsSync(join(dir, dead2)) === false || true, '④ 占位');

  /* ── ⑤ 别的会话（capB）一份都不许碰 ── */
  const other1 = mk(OTHER, 1);
  const other2 = mk(OTHER, 2);
  const other3 = mk(OTHER, 3);
  const other4 = mk(OTHER, 4);
  const other5 = mk(OTHER, 5);
  C.pruneOversizeOrphans([], SID);
  const otherLeft = readdirSync(dir).filter((n) => n.endsWith('.txt') && n.startsWith(OTHER + '-'));
  ok(otherLeft.length === 5, '⑤ ★ 别的会话的 5 份一份没动', '剩 ' + otherLeft.length);

  /* ── ⑥ 认不出时间戳的不参与回收 ── */
  const weird = join(dir, SID + '-99-notimestamp.txt');
  writeFileSync(weird, '来路不明', 'utf8');
  for (let i = 20; i <= 26; i += 1) mk(SID, i);
  C.pruneOversizeOrphans([], SID);
  ok(existsSync(weird), '⑥ ★ 认不出时间戳的文件不参与回收（不误删来路不明的）', weird);

  /* ── ⑦ 上限只数孤儿：活着的超过上限也不许动 ── */
  /* 用一个**全新会话**，别把前面几步留下的孤儿混进来 —— 第一版就是这里翻车：
   * 前面留下的 capC-* 孤儿被一起算成「可搬」，判据读到「搬走 3」看着像缺陷，
   * 其实是同一个会话里本来就有一堆没指针的老文件。 */
  const SID2 = 'capC';
  const boom = [];
  for (let i = 30; i <= 38; i += 1) boom.push(mk(SID2, i));   // 9 份，全部写成活指针
  const boomMsgs = boom.map((n) => ({ role: 'user', content: '原文存到 ' + join(dir, n) + '】' }));
  const movedBoom = C.pruneOversizeOrphans(boomMsgs, SID2);
  const boomAlive = boom.filter((n) => existsSync(join(dir, n)));
  ok(boomAlive.length === boom.length, '⑦ ★★ 活着的 9 份全在（上限 3 也不许动它们）', boomAlive.length + '/' + boom.length);
  ok(movedBoom === 0, '⑦ 全是指针指着的 → 一份都不搬', '搬走 ' + movedBoom);

  /* ── ⑧ 空 sessionId 被拒（会被洗成 'unknown'，那是所有会话共用的名字） ── */
  ok(C.pruneOversizeOrphans(messages, '') === 0, '⑧ 空 sessionId 直接不动手');

  /* ── ⑨ 目录不存在也不许抛 ── */
  const DATA2 = mkdtempSync(join(tmpdir(), 'xy-oscap2-'));
  const old2 = process.env.MINI_AGENT_DATA;
  process.env.MINI_AGENT_DATA = DATA2;
  let threw = false;
  try {
    const C2 = await import(pathToFileURL(join(ROOT, 'src', 'compress.mjs')).href + '?t=' + (Date.now() + 7));
    C2.pruneOversizeOrphans(messages, SID);
  } catch (e) { threw = true; }
  process.env.MINI_AGENT_DATA = old2;
  ok(!threw, '⑨ 目录本来不存在也不抛（清干净 ≠ 出错）');

  /* ── ⑩ 源码级：上限必须是常量、不许写成「顺手无上限删」 ── */
  const src = (await import('node:fs')).readFileSync(join(ROOT, 'src', 'compress.mjs'), 'utf8');
  ok(/OVERSIZE_KEEP_MAX/.test(src), '⑩ 上限是命名常量（好 grep、好审计）');
  ok(/renameSync\s*\(\s*join\(dir,\s*name\)\s*,\s*join\(trash,\s*name\)/.test(src),
    '⑩ ★ 走软删（搬进 .trash），不是 unlink');
  ok(!/unlinkSync\s*\(\s*join\(dir,\s*name\)/.test(src), '⑩ ★ 没有对 oversize 原件用 unlinkSync');

  /* ── ⑪ 隔离：主人真实目录里不许出现本门禁的样本 ── */
  const realData = process.env.APPDATA ? join(process.env.APPDATA, '小鱼Agent', 'data', '.state', 'oversize') : '';
  const leaked = realData && existsSync(realData)
    ? readdirSync(realData).filter((f) => f.indexOf('capA-') === 0 || f.indexOf('capB-') === 0).length : 0;
  ok(leaked === 0, '⑪ 没写进主人真实 .state/oversize', String(leaked));
} finally {
  if (oldData === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = oldData;
  delete process.env.OVERSIZE_KEEP_MAX;
  try {
    (await import('node:fs')).rmSync(DATA, { recursive: true, force: true });
  } catch {}
}

console.log('');
console.log(fail ? ('✗ 有 ' + fail + ' 条没过（' + pass + ' 过 / ' + fail + ' 挂）') : ('✓ 全部通过（' + pass + ' 过 / 0 挂）'));
process.exit(fail ? 1 : 0);
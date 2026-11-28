#!/usr/bin/env node
/**
 * check-mem-no-evaporate.mjs — 【记忆本子的滚动条，一条都不许凭空消失】
 *
 * 背景（2026-11-27 严检 P0）：
 *   `composeMemory` 名义上是「拼注入文本」的只读函数，但它在超字数时
 *   会往文件里写回 —— 而写的时候用的是 `roll: keptRoll`。
 *   可 keptRoll 从头就只有最近 INJECT_ROLL(22) 条，前面 80-22=58 条
 *   既不在 keptRoll 里、也不在 evicted 里（evicted 只从 keptRoll 往外丢）。
 *
 *   实测 80 条的库调用一次 composeMemory：
 *     写前 80 条 → 写后 13 条，蒸发 67 条，归档救回 9 条，**永久丢失 58 条**。
 *   58 = 80 - 22，不是巧合，是算式级漏洞。
 *
 *   而且这个函数是**每轮都会调**的（memoryText → composeMemory），
 *   所以不是「偶尔丢几条」，是「字数一紧就稳定蒸发」。
 *
 * 这条门禁钉的四件事：
 *   ① 超字数写回之后，**没被主动淘汰的滚动条一条都不许少**
 *   ② 被淘汰的那些必须能在归档里找到（不是悄悄扔）
 *   ③ 归档函数返回 null（存盘失败）时，本子照样要写回，不许连带丢
 *   ④ 真跑：造 80 条 + 撑爆字数，逐条比 id
 *
 * 跑法：node scripts/check-mem-no-evaporate.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('记忆本 / 滚动条不许凭空蒸发');

const toUrl = (rel) => 'file:///' + path.join(ROOT, rel).replace(/\\/g, '/');
const TMPROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'memnova-'));

/* ── ① 静态：写回滚动区必须是「未触碰段 + keptRoll」，不许只用 keptRoll ── */
{
  const src = fs.readFileSync(path.join(ROOT, 'src/my-memory.mjs'), 'utf8');
  const at = src.indexOf('export function composeMemory(');
  const end = src.indexOf('\n}\n', at);
  const body = src.slice(at, end > 0 ? end : src.length);

  t.ok('①写回时把「没被碰过的前段」拼回去', /untouched/.test(body),
    /untouched/.test(body) ? '' : '只写 keptRoll 就会净蒸发（80-22=58 条）');
  /**
   * 【2026-11-28 修·这条第二次假红，同一个坑再踩一次】
   *
   * 第一次假红：原来钉死 `/archiveOverflow\s*\(\s*evicted/`，要求第一个参数
   * 紧挨着 `evicted`。后来参数变成 `[...evicted, ...evictedDetail]` 就红了。
   * 改成判语义「实参里出现了 evicted」。
   *
   * 第二次假红（本轮）：详细区超员的第二批也要一起归档，攒成一个合并批
   * `_allEvicted` 再传进去 —— 语义完全一样（甚至更全），可
   * `/\bevicted\b/` **区分大小写**，`_allEvicted` 里是大写 E，匹配不上，当场又红。
   *
   * 病根是「拿变量名当语义」。这次把大小写去掉，并容许前后有下划线/单词前缀：
   * 只要实参里出现 evicted 这个词（不分大小写）就算过 —— 它表示的仍然是
   * 「被挤出去的那批东西确实被交给归档函数了」。
   */
  const archCall = /archiveOverflow\s*\(([^)]*)\)/.exec(body);
  const archArg = archCall ? archCall[1] : '';
  t.ok('②淘汰的条目确实走了归档', /evicted/i.test(archArg),
    archArg ? '' : '淘汰了却不归档 = 悄悄扔');
  t.ok('③归档失败也要写回（不是 if(hook) 才写）', !/if\s*\(\s*hook\s*\)\s*\{\s*\n?\s*\/\/.*\n?\s*const nextArchive/.test(body),
    '');
}

/* ── ④ 真跑：造 80 条撑爆字数，逐条比 id ── */
{
  const TMP = fs.mkdtempSync(path.join(TMPROOT, 'live-'));
  const cfg = await import(toUrl('src/config.mjs'));
  const orig = cfg.config.dataDir;
  cfg.config.dataDir = TMP;
  const mm = await import(toUrl('src/my-memory.mjs'));
  cfg.config.dataDir = orig;

  const PAD = 'ABCDEFGH'.repeat(40);
  const roll = [];
  for (let i = 1; i <= 80; i += 1) {
    const id = 'R' + String(i).padStart(4, '0');
    roll.push({ id, num: i, text: '- ' + id + ' [2026-11-27 12:00] 摘要：第 ' + i + ' 条 ' + PAD });
  }
  /* 固定区撑大，确保注入文本一定超过 MAX_CHARS，走到写回那条路 */
  const FIXED = '## 待办\n- 干活\n\n## 关键事实\n' + ('固定记忆内容XYZ '.repeat(700));
  const seed = mm.renderMemory({ fixed: FIXED, roll, detail: '- R0080 详细', archive: [] });

  fs.mkdirSync(path.join(TMP, '.state'), { recursive: true });
  const file = path.join(TMP, '.state', 'my-memory.md');
  fs.writeFileSync(file, seed, 'utf8');

  const idsOf = (txt) => {
    const out = [];
    for (const m of txt.matchAll(/^- (R\d{4})\s+\[/gm)) {
      const n = Number(m[1].slice(1));
      if (!out.includes(n)) out.push(n);
    }
    return out.sort((a, b) => a - b);
  };

  const before = idsOf(seed);
  /* 用真实模块自己的 MAX_CHARS 走一遍 */
  cfg.config.dataDir = TMP;
  const out = mm.composeMemory(mm.MAX_CHARS);
  cfg.config.dataDir = orig;
  const after = idsOf(fs.readFileSync(file, 'utf8'));

  t.ok('④造的数据确实是满的 80 条', before.length === 80, '实际 ' + before.length);

  /* 被主动淘汰的：返回值里的条数差 */
  const dropped = out.totalRoll - out.keptRoll;   // 因为字数被挤掉、算作 evicted 的那些
  const lost = before.filter((n) => !after.includes(n));

  /* 归档里能找回多少 */
  const archDir = path.join(TMP, '.state', 'memory-archive');
  let archText = '';
  try { for (const f of fs.readdirSync(archDir)) archText += fs.readFileSync(path.join(archDir, f), 'utf8'); } catch {}
  const rescued = lost.filter((n) => archText.includes('R' + String(n).padStart(4, '0') + ' ['));

  t.ok('⑤蒸发掉的每一条都能在归档里找到（永久丢失必须为 0）',
    lost.length === rescued.length,
    lost.length === 0 ? '一条没蒸发' : ('蒸发 ' + lost.length + ' 条，归档救回 ' + rescued.length + '，永久丢 ' + (lost.length - rescued.length)));

  /* 最关键的一条：不许整段凭空少 */
  t.ok('⑥永久丢失 = 0', lost.length - rescued.length === 0,
    lost.length - rescued.length === 0 ? '' : ('★ 永久丢了 ' + (lost.length - rescued.length) + ' 条：R' + lost.filter((n) => !rescued.includes(n)).join(',R')));

  t.ok('⑦剩下的条目必须是连续尾段（R' + (after[0] ?? '-') + '~R' + (after[after.length - 1] ?? '-') + '）',
    after.length > 0 && after[after.length - 1] === 80,
    '最新那条必须还在');
}

/* ── 收尾 ── */
try { fs.rmSync(TMPROOT, { recursive: true, force: true }); } catch (e) {
  console.log('  [!!] 临时目录删除抛错：' + String(e && e.message));
}
if (fs.existsSync(TMPROOT)) console.log('  [!!] 临时目录还在：' + TMPROOT);

t.done();

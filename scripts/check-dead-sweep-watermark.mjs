#!/usr/bin/env node
/**
 * check-dead-sweep-watermark.mjs — 【死指针清理：加了水位，但不许因此漏清】
 *
 * 背景（2026-11-27 严检 P1·性能）：
 *   `sweepDeadPointers` 现在**每一轮都跑**（为的是不等 55% 闸门），
 *   可它每次都要从 head 扫到末尾、对每条残骸 stat 一次文件。
 *   单会话 1313 条残骸实测 20~29ms/次，而一轮里 round 循环要转好几圈 ——
 *   等于把「清一次就完的活」变成「每圈都重付的税」。
 *
 * 加了水位之后，最大的风险不是慢，是**漏**：
 *   水位记错了，新出现的死指针就永远清不掉，那句「要原文用 read_file 读它」
 *   的假话会一直躺在上下文里 —— 下一个「我」照它读只会 ENOENT。
 *   所以这条门禁的重点全在「不许漏」上，性能只是顺带。
 *
 * 钉六件事：
 *   ① 第一轮全量扫，该清的必须全清
 *   ② 第二轮（水位生效）一条都不许再动（幂等 + 省算力）
 *   ③ 追加新死指针后，**必须照样清掉**（这条最关键）
 *   ④ 条数变少（压缩砍历史）时水位作废、重头扫
 *   ⑤ 内容被换掉（条数不变）时水位也作废
 *   ⑥ 不同会话的水位互不串
 *
 * 跑法：node scripts/check-dead-sweep-watermark.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('死指针清理 / 水位不许导致漏清');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sweepmark-'));
const cfg = await import('file:///' + path.join(ROOT, 'src/config.mjs').replace(/\\/g, '/'));
const origData = cfg.config.dataDir;
cfg.config.dataDir = TMP;
const cc = await import('file:///' + path.join(ROOT, 'src/compact-core.mjs').replace(/\\/g, '/'));

/* 造真实的 1 档残骸格式：正文 + 末尾标记（位置也要对，slimLevelOf 会验） */
const FILL = 'X'.repeat(900);
const mk = (sid, i) => '[已瘦身·原文 ' + (1000 + i) + ' 字，整份 .state/slim/' + sid + '/'
  + String(i).padStart(4, '0') + '-tool-1795000000000.txt，要原文用 read_file 读它]';

function build(n, sid, pad) {
  const arr = [{ role: 'system', content: 'system' }, { role: 'user', content: '垫头部' }];
  for (let i = 0; i < n; i += 1) arr.push({ role: 'tool', content: FILL + '\n' + mk(sid, i + (pad || 0)) });
  return arr;
}

const clearedCount = (arr) => arr.filter((m) => typeof m.content === 'string' && m.content.includes('原文已回收')).length;

/* ── ①②③ 主体 ── */
{
  const sid = 'wm-main';
  const msgs = build(200, sid);
  const r1 = cc.sweepDeadPointers(msgs, { sessionId: sid });
  t.ok('①第一轮全量扫，200 条死指针全清', r1.cleaned === 200, '清了 ' + r1.cleaned);

  const r2 = cc.sweepDeadPointers(msgs, { sessionId: sid });
  t.ok('②第二轮（水位生效）一条都不再动', r2.cleaned === 0, '清了 ' + r2.cleaned + ' 条（应为 0）');

  for (let i = 0; i < 7; i += 1) msgs.push({ role: 'tool', content: FILL + '\n' + mk(sid, 800 + i) });
  const r3 = cc.sweepDeadPointers(msgs, { sessionId: sid });
  t.ok('③★追加的 7 条新死指针照样被清掉', r3.cleaned === 7,
    '清了 ' + r3.cleaned + ' 条（必须 7，否则就是漏清）');
  t.ok('③全部 207 条都标成了「原文已回收」', clearedCount(msgs) === 207, '实际 ' + clearedCount(msgs));
}

/* ── ④ 条数变少 → 水位作废、重头扫 ── */
{
  const sid = 'wm-shrink';
  const msgs = build(50, sid);
  cc.sweepDeadPointers(msgs, { sessionId: sid });   // 记下 52 条的水位

  /* 模拟压缩：砍掉前半段，同时把剩下的换回「未清理」状态 */
  const shrunk = [msgs[0], msgs[1], ...build(10, sid, 500).slice(2)];
  const r = cc.sweepDeadPointers(shrunk, { sessionId: sid });
  t.ok('④条数变少（压缩砍历史）时水位作废、重头扫', r.cleaned === 10,
    '清了 ' + r.cleaned + ' 条（必须 10）');
}

/* ── ⑤ 条数不变但内容被换掉 → 水位也作废 ── */
{
  const sid = 'wm-swap';
  const msgs = build(30, sid);
  cc.sweepDeadPointers(msgs, { sessionId: sid });

  /* 条数一样（32），但把后 10 条换成新的未清理残骸 */
  for (let i = 22; i < 32; i += 1) msgs[i] = { role: 'tool', content: FILL + '\n' + mk(sid, 700 + i) };
  const r = cc.sweepDeadPointers(msgs, { sessionId: sid });
  t.ok('⑤内容被换掉（条数不变）时水位也作废', r.cleaned === 10,
    '清了 ' + r.cleaned + ' 条（必须 10，否则换过的内容永远清不掉）');
}

/* ── ⑥ 不同会话互不串 ── */
{
  const a = build(20, 'wm-a');
  const b = build(20, 'wm-b');
  cc.sweepDeadPointers(a, { sessionId: 'wm-a' });
  const rb = cc.sweepDeadPointers(b, { sessionId: 'wm-b' });
  t.ok('⑥另一个会话的水位不影响本会话', rb.cleaned === 20,
    'B 会话清了 ' + rb.cleaned + ' 条（必须 20，说明没被 A 的水位挡住）');
}

/* ── 收尾 ── */
cfg.config.dataDir = origData;
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {
  console.log('  [!!] 临时目录删除抛错：' + String(e && e.message));
}
if (fs.existsSync(TMP)) console.log('  [!!] 临时目录还在：' + TMP);

t.done();

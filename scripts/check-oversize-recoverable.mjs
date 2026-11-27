#!/usr/bin/env node
/**
 * 【超窗消息截断 · 原文必须能翻回来】—— 2026-11-27，C-2 的验收门禁
 *
 * 为什么要有它：compress.mjs 有一条保命路 —— 「某一条消息自身体积就超过窗口」时，
 * 只能把它就地截断（否则永远压不动、永远撞 400）。而这条路的承诺是**原文不丢**：
 * 截断前先写到 .state/oversize/，末尾留一行指针告诉模型/主人去哪儿读全文。
 *
 * 这条承诺以前只写在注释里，**没有任何门禁验过**。一旦 saveOversize 静默失败
 * （目录没权限、写盘异常被 catch 吞掉），屏幕上还会出现「原文存到 」空指针，
 * 而主人的几万字就真的没了。
 *
 * 验什么：
 *   ① 触发：一条 2 万字消息 + 小窗口 → 确实被截断（trimmedCount ≥ 1）；
 *   ② 原文落盘且**逐字节相等**（不是「差不多」）；
 *   ③ 截断后的正文里有指针，且指针里的路径**真的存在**；
 *   ④ 幂等：拿截断后的历史再压一次，不再产生第二份副本、也不再动它；
 *   ⑤ 截断后仍在窗口内时，走 trimmed-oversize 分支（compressed:true, hasSummary:false）；
 *   ⑥ 隔离：全程写在临时数据目录，不碰主人真实的 .state/oversize。
 *
 * 用法：node scripts/check-oversize-recoverable.mjs
 */
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const ROOT = 'D:/' + '小鱼Agent';
const DATA = mkdtempSync(join(tmpdir(), 'xy-oversize-'));
const oldData = process.env.MINI_AGENT_DATA;
process.env.MINI_AGENT_DATA = DATA;

const BIG = '主人的原文'.repeat(4000);   // 2 万字左右
const messages = [
  { role: 'system', content: '你是小鱼。' },
  { role: 'user', content: BIG },
  { role: 'assistant', content: '收到。' },
  { role: 'user', content: '继续。' },
];

try {
  const C = await import(pathToFileURL(join(ROOT, 'src', 'compress.mjs')).href + '?t=' + Date.now());
  const r1 = await C.compressHistory({
    messages,
    limit: 2000,             // 小窗口 → hardCap = 1700 token，2 万字必被截
    keepTokens: 400,
    sessionId: 'ck-oversize',
  });

  ok(r1 && r1.trimmed === true, '① 确实走了截断（trimmed:true）', JSON.stringify({ trimmed: r1 && r1.trimmed, reason: r1 && r1.reason }));
  ok(Number(r1.trimmedCount) >= 1, '① 截断计数 ≥ 1', String(r1.trimmedCount));

  const dir = join(DATA, '.state', 'oversize');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.txt')) : [];
  ok(files.length >= 1, '② 原文落盘到 .state/oversize（至少 1 份）', files.length + ' 份');

  /* ② 逐字节相等：拿 BIG 全文去比（截断只改 messages，不改磁盘上那份） */
  const saved = files.length ? readFileSync(join(dir, files[0]), 'utf8') : '';
  ok(saved === BIG, '② 落盘原文 == 原文逐字节相等', '落盘 ' + saved.length + ' 字 / 原文 ' + BIG.length + ' 字');

  /* ③ 截断后的正文里有指针，且路径真的存在 */
  const trimmedMsg = messages.find((m) => m.role === 'user' && String(m.content).includes('已省略'));
  ok(!!trimmedMsg, '③ 截断后的消息里带「已省略」说明');
  const text3 = String((trimmedMsg && trimmedMsg.content) || '');
  const mPath = /原文存到\s*([^】]+)/.exec(text3);
  ok(!!mPath, '③ 指针里写了「原文存到 <路径>」', text3.slice(-80));
  ok(!!mPath && existsSync(mPath[1].trim()), '③ 指针指的路径真的存在（不是空指针）', mPath ? mPath[1] : '没解析到路径');
  ok(text3.startsWith(BIG.slice(0, 200)), '③ 保留的是原文**开头**（不是从中间截）');
  ok(text3.length < BIG.length, '③ 确实变短了（不是原样留着）', text3.length + ' < ' + BIG.length);

  /* ⑤ 截断后已在线内 → trimmed-oversize 分支，且不冒充「写了摘要」 */
  ok(r1.reason === 'trimmed-oversize', '⑤ 走的是 trimmed-oversize 分支', String(r1.reason));
  ok(r1.compressed === true && r1.hasSummary === false, '⑤ compressed:true 但 hasSummary:false（不冒充有摘要）', JSON.stringify({ c: r1.compressed, s: r1.hasSummary }));

  /* ④ 幂等：拿截断后的历史再压一次，不该再产生新副本 */
  const beforeCount = files.length;
  const r2 = await C.compressHistory({ messages, limit: 2000, keepTokens: 400, sessionId: 'ck-oversize' });
  const files2 = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.txt')) : [];
  ok(files2.length === beforeCount, '④ 再压一次不再产生新副本（幂等）', beforeCount + ' → ' + files2.length);
  ok(!r2.trimmed || Number(r2.trimmedCount) === 0, '④ 第二次不再截断同一条', JSON.stringify({ trimmed: r2.trimmed, n: r2.trimmedCount }));

  /* ⑦ 事务化守卫：原文没落盘成功时**不许截断**（源级断言 —— 写盘失败没法在测试里造） */
  const compSrc = readFileSync(join(ROOT, 'src', 'compress.mjs'), 'utf8');
  ok(/if\s*\(!savedPath\)[\s\S]{0,200}?continue/.test(compSrc),
    '⑦ 原文落盘失败 → 本次不截断（宁可下次再试，也不拿原文赌一次写盘）');

  /* ⑧ 幂等守卫在源码里（行为已在 ④ 验过，这条防有人删掉那行守卫） */
  ok(/已截过|只许截一刀|_already/.test(compSrc), '⑧ 每条消息只许截一刀（幂等守卫在位）');

  /* ⑥ 隔离：真实目录里不该出现这份测试副本 */
  const realData = process.env.APPDATA ? join(process.env.APPDATA, '小鱼Agent', 'data', '.state', 'oversize') : '';
  const leaked = realData && existsSync(realData)
    ? readdirSync(realData).filter((f) => f.indexOf('ck-oversize') >= 0).length : 0;
  ok(leaked === 0, '⑥ 没写进主人真实 .state/oversize', String(leaked));
} catch (e) {
  fail += 1;
  console.log('[FAIL] 检查本身抛错：' + String((e && e.message) || e).slice(0, 200));
} finally {
  if (oldData === undefined) delete process.env.MINI_AGENT_DATA;
  else process.env.MINI_AGENT_DATA = oldData;
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* 删不掉不影响结论 */ }
}

console.log('');
console.log('──── 超窗消息截断 · 原文可恢复：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);

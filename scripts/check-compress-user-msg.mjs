#!/usr/bin/env node
/**
 * check-compress-user-msg.mjs — 【1.1.139】压缩后主人刚发的那条消息凭空消失 门禁。
 *
 * 实测事故（smvwf26l5ap3c 2027-01-01 01:07:41）：
 *   diag 记「主人亲自说话」同一秒 compress-audit 记了一刀压缩（99450→33943）；
 *   压缩后历史从 [1] 摘要 直接跳到 assistant「主人，小鱼在」——主人刚发的 user 消息
 *   既不在折叠存档也不在当前历史，真被丢了。
 *
 * 根因：server.mjs:14719 在开跑前给当前主人消息挂了 `_ws = {}`（回退快照，空对象也是真值）；
 *   compress.mjs 的尾巴过滤器 `!(m && m._ws)` 拿真值判断「世界状态追加节」，
 *   把带着空 _ws 的主人消息一起从 tail 滤掉 → withSummary 重写历史时它彻底消失。
 *   真 _ws 节（agent.mjs wsAppendMessage）形状是 {_ws:{id,hash}}——只认有 id 的。
 *
 * 守两件事：
 *   ① 主人消息带 `_ws:{}` 时，压缩后仍原样留在历史里（当前轮硬底线不被过滤击穿）；
 *   ② 真正的 `_ws:{id,hash}` 追加节仍被过滤掉（不能把门禁改成恒不过滤）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-compress-usermsg-'));
process.env.MINI_AGENT_DATA = dir;
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};

const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const { config } = await import(url('src/config.mjs'));
if (config.dataDir !== process.env.MINI_AGENT_DATA) {
  console.error('[隔离自证失败] config.dataDir=' + config.dataDir + ' ≠ 临时目录，拒绝继续');
  process.exit(2);
}
const { compressHistory, estimateTokens } = await import(url('src/compress.mjs'));

const PRE = '下面是本次对话的设定与规则，从现在起一直有效，直到我明确要求更换。接下来才是我要说的话。';
const SELF_NOTE = [
  '主人原话:',
  '- 继续完成压缩边界验收，端口 18234 不许改。',
  '主人要什么:',
  '- 修好压缩切点与判据，保留当前轮任务与关键文件路径。',
  '已经做完:',
  '- 已完成 src/compress.mjs 第 100 行检查与 3 组工具结果回填 2026。',
  '还没做完:',
  '- 还剩回归验证第 2 项未做，涉及 D:/work/task.mjs。',
  '关键约束:',
  '- 当前轮 user 原话必须留 1 份，不能丢路径 D:/work/a.mjs 与编号 7788。',
].join('\n');

const sid = 'sid-usermsg-1';
const msgs = [
  { role: 'system', content: '系统设定 ' + 's'.repeat(120) },
  { role: 'user', content: PRE + '\n\n【你在哪儿】…', context: true },
];
for (let i = 0; i < 160; i++) {
  msgs.push({ role: 'user', content: `旧第${i}轮 ${'旧内容'.repeat(60)}` });
  msgs.push({ role: 'assistant', content: `旧回复${i} ${'答复'.repeat(60)}` });
}
/* 真世界状态追加节（形状 {_ws:{id,hash}}）：压缩后应仍被滤掉，不留旧副本 */
msgs.push({ role: 'user', content: '【现在·最新】2027-01-01 01:07 旧副本', _ws: { id: 'now', hash: 'deadbeef' } });
/* 主人刚发的话：server 开跑前挂了空快照 `_ws = {}`（回退用，不是世界状态节） */
const CURRENT = '主人刚发的那句：把刚才那版发我看看';
msgs.push({ role: 'user', content: CURRENT, _ws: {} });

const work = structuredClone(msgs);
const before = estimateTokens(work, sid);
const r = await compressHistory({ messages: work, sessionId: sid, model: 'ollama-cc-test', limit: 90000, selfNote: SELF_NOTE });

ok(r.compressed === true, '夹具真压成了（reason=' + r.reason + '）', JSON.stringify(r).slice(0, 200));
ok(estimateTokens(work, sid) < before, '压缩后体积真降');
const keptUser = work.filter((m) => m.role === 'user' && m.content === CURRENT);
ok(keptUser.length === 1, '① 带 _ws:{} 的主人消息压缩后仍在（恰好 1 条）', 'count=' + keptUser.length);
ok(work.some((m) => m.compact_boundary === true && m.summary === true), '摘要仍在历史里');
ok(!work.some((m) => m._ws && typeof m._ws === 'object' && typeof m._ws.id === 'string' && m._ws.id === 'now'),
  '② 真 _ws:{id,hash} 追加节仍被过滤（不是恒不过滤）');
ok(work.some((m) => m.context === true && !m.summary && String(m.content).startsWith(PRE)), '头部设定锚点在压缩后保留');

console.log('── check-compress-user-msg：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);

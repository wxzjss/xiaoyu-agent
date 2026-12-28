import './_isolate-env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('世界状态差分渲染（Codex WorldState 对标，1.1.77）');
const ROOT = path.join(import.meta.dirname, '..');
const agent = await import(pathToFileURL(path.join(ROOT, 'src', 'agent.mjs')).href);
const plan = await import(pathToFileURL(path.join(ROOT, 'src', 'plan.mjs')).href);
const K = '__ws_diff__';
plan.planAction(K, { action: 'clear' });

/* ── ① wsDiff 纯函数 ── */
{
  const secs = [
    { id: 'rules', placement: 'prefix', text: '规矩', hash: 'h1' },
    { id: 'now', placement: 'volatile', text: '现在', hash: 'h2' },
    { id: 'mem', placement: 'mergeable', text: '', hash: 'h3' },
  ];
  const base = new Map([['rules', 'h1'], ['now', 'h2'], ['mem', 'h3']]);
  const d0 = agent.wsDiff(secs, base);
  t.ok('① 全部没变 → 不刷不追加', d0.headUpdates.length === 0 && d0.appends.length === 0);
  const d1 = agent.wsDiff(secs, new Map([['rules', 'OLD'], ['now', 'h2'], ['mem', 'h3']]));
  t.ok('① prefix 变 → 进 headUpdates', d1.headUpdates.length === 1 && d1.headUpdates[0].id === 'rules');
  const d2 = agent.wsDiff(secs, new Map([['rules', 'h1'], ['now', 'OLD'], ['mem', 'h3']]));
  t.ok('① volatile 变 → 追加一节', d2.appends.length === 1 && d2.appends[0].id === 'now');
  const d3 = agent.wsDiff(secs, new Map());
  t.ok('① 基线缺失（首轮）：prefix 进刷头、非空易变节追加、空节不追加',
    d3.headUpdates.length === 1 && d3.appends.length === 1 && d3.appends[0].id === 'now');
  const d4 = agent.wsDiff(secs, base, { forceAll: true });
  t.ok('① forceAll：prefix 全刷、易变节全量追加（含空节）',
    d4.headUpdates.length === 1 && d4.appends.length === 2);
}

/* ── ② wsBaselineFromHistory：从历史现推 ── */
{
  const msgs = [
    { role: 'user', context: true, _ws: { id: 'now', hash: 'ha' }, content: 'x' },
    { role: 'assistant', content: 'hi' },
    { role: 'user', context: true, _ws: { id: 'now', hash: 'hb' }, content: 'y' },
    { role: 'user', context: true, _ws: { id: 'mem', hash: 'hm' }, content: 'z' },
  ];
  const b = agent.wsBaselineFromHistory(msgs);
  t.ok('② 同节取最近一节', b.get('now') === 'hb');
  t.ok('② 另一节也在', b.get('mem') === 'hm');
  t.ok('② 非 _ws 消息不进基线', agent.wsBaselineFromHistory([{ role: 'user', content: '主人话' }]).size === 0);
}

/* ── ③ contextSections：与 contextMessage 同一次计算、拼回去等于整串 ── */
{
  const full = agent.contextMessage(K, {});
  const secs = agent.contextSections(K, {});
  t.ok('③ 分节非空', secs.length >= 8);
  const rejoined = secs.map((s) => s.text).filter(Boolean).join('\n\n');
  /* 【现在】节含真实时钟，两次计算隔 1 秒就会差在秒数上——归一化后比，
   * 其余部分必须逐字一致（分节拼回丢字/多字/错位都算红）。 */
  const normTime = (s) => s.replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g, '<TIME>');
  t.ok('③ 分节拼回等于 contextMessage 整串（时钟秒数归一化）', normTime(rejoined) === normTime(full),
    'len ' + rejoined.length + ' vs ' + full.length);
  const byId = new Map(secs.map((s) => [s.id, s]));
  t.ok('③ head 节是前言', byId.get('head') && byId.get('head').text.includes('下面是本次对话的设定'));
  t.ok('③ 每节带哈希', secs.every((s) => typeof s.hash === 'string' && s.hash.length >= 8));
  /* 清单节能随 plan 变（progressBlock 只在有未完成步时出块，故先置第一步 doing） */
  plan.planAction(K, { action: 'create', goal: '差分测试', steps: ['A', 'B'] });
  const st = plan.loadPlan(K);
  plan.planAction(K, { action: 'update', stepId: st.steps[0].id, status: 'doing' });
  const secs2 = agent.contextSections(K, {});
  const plan2 = secs2.find((s) => s.id === 'plan');
  t.ok('③ 清单节反映 plan 进度', plan2 && plan2.text.includes('差分测试'));
  plan.planAction(K, { action: 'clear' });
}

/* ── ④ runAgent 两轮：第二轮前缀逐字节不动、易变节只追加 ── */
{
  const msgs = [
    { role: 'system', content: '锚' },
    { role: 'user', content: '你好', _text: '你好', at: Date.now() },
  ];
  const r1 = await agent.runAgent({ messages: msgs, sessionId: K, refreshSystem: true, signal: new AbortController().signal });
  const head1 = msgs.find((m) => m && m.context && !m.summary && !m._ws);
  t.ok('④ 首轮建了头部锚点', !!head1 && head1.content.includes('下面是本次对话的设定'));
  const headText1 = head1.content;
  const len1 = msgs.length;
  const r2 = await agent.runAgent({ messages: msgs, sessionId: K, refreshSystem: true, signal: new AbortController().signal });
  const head2 = msgs.find((m) => m && m.context && !m.summary && !m._ws);
  /* 第二轮锚点正文应与首轮**前缀节同一形状**：首轮锚点是 contextMessage 整串
   * （prefix+易变全量），第二轮锚点在有 _ws 基线后刷成 prefix-only——正文会
   * 短一截（易变节由队尾追加承接）。断言改为：第二轮锚点是首轮整串的前缀，
   * 且易变节出现在队尾 _ws 消息里——覆盖以最新追加为准，不丢内容。 */
  t.ok('④ 第二轮锚点是首轮整串的前缀（只丢易变段、由追加承接）',
    headText1.startsWith(head2.content) && head2.content.length > 0);
  t.ok('④ 易变节由队尾 _ws 追加承接（内容没丢）',
    msgs.some((m) => m && m._ws && typeof m.content === 'string' && m.content.includes('上下文实况')));
  /* 时钟节每轮必变 → 第二轮应在队尾有一节以上 _ws 追加（或不足秒级不变则 0）：
   * 至少断言「没有重复全量重写锚点」——锚点对象身份不变即证明没重建。 */
  t.ok('④ 第二轮没重建锚点（同一对象）', head2 === head1);
  t.ok('④ 消息只增不减（差分追加语义）', msgs.length >= len1);
  void r1; void r2;
}

t.done();

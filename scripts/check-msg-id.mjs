#!/usr/bin/env node
/**
 * 守一条：每条落盘消息有稳定 _id，且盖过一次就绝不重盖（#478-丁1）。
 *
 * 为什么这条命门：续接对齐（直播 ↔ 历史）、后续逐条 append 落盘定位，都靠
 * 「同一条消息在内存、磁盘、重读之后还是同一个 _id」。_id 若每次 save 都重发，
 * 这些对齐全断。老会话没有 _id → 读回内存副本补发 → 下次 save 自然落盘。
 *
 * 断言：
 *   ① 盖章：无 _id 消息 saveSession 后，落盘文件里每条都有 _id；
 *   ② 稳定：同批消息二次 saveSession，_id 纹丝不动；
 *   ③ 老文件：手造缺 _id 的会话文件 → loadSession 读回内存里有 _id →
 *      再 save 落盘后 _id 保留且不变（读时补的 id 不丢）；
 *   ④ 已有保留：预置 _id 的消息，save/load 往返后 _id 不变；
 *   ⑤ 连发不撞：紧连造 1000 条，_id 全唯一（newMsgId 带单调计数段）；
 *   ⑥ 形状：payload._idv === 1；SCHEMA_VERSION 仍 2 且 payload.v === 2；
 *      shapeSession 对带 _idv/_id 的新文件与不带的老文件都容忍读出（未知字段忽略）。
 *
 * 跑法：node scripts/check-msg-id.mjs  （不碰真数据，全程临时目录）
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('逐条消息稳定 _id（盖章不重盖）');

const core = await import('../src/sessions-core.mjs');
const { saveSession, loadSession, newMsgId, SCHEMA_VERSION, sessionPath } = core;

/* ══ ①③④ 盖章 → 二次稳定 → 重读稳定 ══ */
{
  const id = 'smsgidgate1';
  const msgs = [
    { role: 'system', content: 'sys', context: true },
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'tc-m1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc-m1', content: 'tool 结果' },
    { role: 'assistant', content: '读完了', _id: 'mPRESETKEEP1' },
  ];
  t.ok('①-pre 无 _id 的消息 save 前确实没 _id', !msgs[1]._id && !msgs[2]._id);
  saveSession({ id, title: 't', createdAt: 1, updatedAt: 1, messages: msgs, rewinds: [] });
  const raw1 = JSON.parse(readFileSync(sessionPath(id), 'utf8'));
  t.ok('① 落盘每条都有 _id', raw1.messages.every((m) => typeof m._id === 'string' && m._id.length > 0),
    '共 ' + raw1.messages.length + ' 条');
  t.ok('④ 预置 _id 落盘后保留原值', raw1.messages[4]._id === 'mPRESETKEEP1', String(raw1.messages[4]._id));
  const ids1 = raw1.messages.map((m) => m._id);

  // 二次 save：同一批内存对象再存一遍，_id 必须纹丝不动
  saveSession({ id, title: 't', createdAt: 1, updatedAt: 1, messages: msgs, rewinds: [] });
  const raw2 = JSON.parse(readFileSync(sessionPath(id), 'utf8'));
  t.ok('② 二次 save 的 _id 与首次完全一致（不重盖）',
    JSON.stringify(raw2.messages.map((m) => m._id)) === JSON.stringify(ids1),
    raw1.messages.map((m) => m._id)[1] + ' → ' + raw2.messages.map((m) => m._id)[1]);

  // 重读回来再存：读回视图的 _id 也不许变
  const loaded = loadSession(id);
  t.ok('②b loadSession 读回每条都有 _id', loaded.messages.every((m) => typeof m._id === 'string' && m._id),
    '共 ' + loaded.messages.length + ' 条');
  saveSession(loaded);
  const raw3 = JSON.parse(readFileSync(sessionPath(id), 'utf8'));
  t.ok('②c 读回再 save，_id 仍与首次一致',
    JSON.stringify(raw3.messages.map((m) => m._id)) === JSON.stringify(ids1));
}

/* ══ ③ 老文件：手造缺 _id 文件 → loadSession 补 → 再 save 落盘保留 ══ */
{
  const id = 'smsgidold1';
  mkdirSync(join(process.env.MINI_AGENT_DATA, '.state', 'sessions'), { recursive: true });
  const oldRaw = {
    v: 2, id, title: '老会话', createdAt: 1, updatedAt: 1,
    messages: [
      { role: 'user', content: '老问题' },
      { role: 'assistant', content: '老回答', _at: 123 },
      { role: 'tool', tool_call_id: 'tc-old', content: '老结果' },
    ],
    rewinds: [], edits: [],
  };
  writeFileSync(sessionPath(id), JSON.stringify(oldRaw));
  const loaded = loadSession(id);
  t.ok('③ 老文件 loadSession 读回每条都补上了 _id',
    !!loaded && loaded.messages.length === 3 && loaded.messages.every((m) => typeof m._id === 'string' && m._id),
    loaded ? loaded.messages.map((m) => m._id || '-').join(',') : 'null');
  const memIds = loaded.messages.map((m) => m._id);
  saveSession(loaded);
  const raw = JSON.parse(readFileSync(sessionPath(id), 'utf8'));
  t.ok('③b 读时补的 _id 再 save 落盘后保留且不变',
    JSON.stringify(raw.messages.map((m) => m._id)) === JSON.stringify(memIds),
    memIds[0] + ' → ' + raw.messages[0]._id);
  t.ok('③c 老文件原字段（_at/tool_call_id）不丢',
    raw.messages[1]._at === 123 && raw.messages[2].tool_call_id === 'tc-old');
}

/* ══ ⑤ 连发不撞：紧连 1000 个 id 全唯一 ══ */
{
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(newMsgId());
  t.ok('⑤ 紧连 1000 个 newMsgId 全唯一', seen.size === 1000, 'set=' + seen.size);
  // 1000 条消息一次 save，落盘 _id 也全唯一
  const id = 'smsgidburst1';
  const msgs = Array.from({ length: 1000 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i }));
  saveSession({ id, title: 't', createdAt: 1, updatedAt: 1, messages: msgs, rewinds: [] });
  const raw = JSON.parse(readFileSync(sessionPath(id), 'utf8'));
  const s2 = new Set(raw.messages.map((m) => m._id));
  t.ok('⑤b 一次 save 1000 条，落盘 _id 全唯一', s2.size === raw.messages.length && raw.messages.length === 1000,
    'set=' + s2.size + '/' + raw.messages.length);
}

/* ══ ⑥ 形状：_idv 与 SCHEMA_VERSION ══ */
{
  t.ok('⑥ SCHEMA_VERSION 仍为 2（不动常量，老判读兼容）', SCHEMA_VERSION === 2, 'SCHEMA_VERSION=' + SCHEMA_VERSION);
  const id = 'smsgidshape1';
  saveSession({ id, title: 't', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: 'x' }], rewinds: [] });
  const raw = JSON.parse(readFileSync(sessionPath(id), 'utf8'));
  t.ok('⑥b payload._idv === 1 且 payload.v === 2', raw._idv === 1 && raw.v === 2,
    '_idv=' + raw._idv + ' v=' + raw.v);
  const loaded = loadSession(id);
  t.ok('⑥c 带 _idv 的新文件 shapeSession 容忍读出（schemaVersion=2）',
    !!loaded && loaded.schemaVersion === 2 && loaded.messages[0]._id === raw.messages[0]._id);
  t.ok('⑥d newMsgId 形状 m+36进制+随机+计数', /^m[0-9a-z]+$/.test(newMsgId()));
}

t.done();

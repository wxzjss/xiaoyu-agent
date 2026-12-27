#!/usr/bin/env node
/**
 * 守一条：会话里同一个 tool_call_id 只能有一条工具结果。
 *
 * 【2026-12-27 事故】主人会话 smy52p38npo4o：170 个 tool_call_id 里 94 个出现两次。
 *   · 前面的（位置正确、紧跟 assistant 的 tool_calls）是 `[已瘦身·仅留指针 …]` 占位；
 *   · 末尾那 94 条是同一 tool 结果的**原文**（迟到很久、孤零零堆在结尾）。
 *
 * 病根：slimHistory 会把内存里旧工具结果的正文**原地**换成占位（磁盘那份还是原文），
 * 而 saveSession 的合流去重只认 messageKey（role + tool_call_id + 正文）——
 * 正文一改，同一个 tool_call_id 的「瘦身版」和「原文版」指纹就不同了，
 * 磁盘原文被当成「磁盘独有的新消息」接回末尾，一份变两份。
 * 上游按 OpenAI 协议判非法（重复 id），轻则 400，重则整轮发不出去。
 *
 * 修法（三处，同一判据：tool_call_id 全局唯一）：
 *   ① 合流：按不需要看正文的身份（messageIdentity）再判一次，内存已有同 id → 磁盘那份不接；
 *   ② 读盘：老的存量会话里有重复的，sanitizeLoadedMessages 按 id 去重，留先出现的那份；
 *   ③ 落盘：dropDupToolResults 再兜一层，不管内存怎么绕，存下去只有一个。
 *
 * 跑法：node scripts/check-dup-tool-call-id.mjs   （不碰真数据，全程临时目录）
 */
import './_isolate-env.mjs';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('同一 tool_call_id 只留一份工具结果');

const dir = mkdtempSync(join(tmpdir(), 'dup-tcid-'));
process.env.MINI_AGENT_DATA = dir;
try {
  const { saveSession, loadSession, messageIdentity, messageKey } = await import('../src/sessions-core.mjs');

  /* ══ 1. 合流：内存里是被瘦身的占位，磁盘是原文 → 不许把原文接回来 ══ */
  {
    const id = 'sdupmerge1';
    const origText = 'ORIGINAL-TOOL-RESULT-' + 'X'.repeat(500);
    const slimNote = '[已瘦身·仅留指针 523 字，整份 .state/slim/sdupmerge1/0004-tool-1.txt]';
    const msgs = [
      { role: 'system', content: 'sys', context: true },
      { role: 'user', content: '先读一下' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'tc-1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'tc-1', content: origText },
      { role: 'assistant', content: '读完了' },
    ];
    saveSession({ id, title: 't', createdAt: 1, updatedAt: 1, messages: msgs, rewinds: [] });

    // 模拟 slimHistory：内存那份的正文被换成占位（磁盘仍是原文）
    const hot = loadSession(id);
    hot.messages[3].content = slimNote;
    hot.updatedAt = Date.now();
    const saved = saveSession(hot);
    const ids = saved.messages.filter((m) => m.role === 'tool' && m.tool_call_id === 'tc-1');
    t.ok('① 合流后同一个 tool_call_id 只有一条', ids.length === 1, '实测 ' + ids.length + ' 条');
    t.ok('① 留下的是内存里的瘦身版（不是被接回来的原文）', ids[0] && ids[0].content === slimNote,
      ids[0] ? ids[0].content.slice(0, 40) : '（没有）');
    const disk = loadSession(id);
    t.ok('① 磁盘上也只有一个', disk.messages.filter((m) => m.tool_call_id === 'tc-1').length === 1);
  }

  /* ══ 2. 负向：不同 tool_call_id 的磁盘新消息照旧接（插话/另一进程那条道没被误伤） ══ */
  {
    const id = 'sdupmerge2';
    saveSession({ id, title: 't2', createdAt: 1, updatedAt: 1, messages: [
      { role: 'system', content: 'sys', context: true },
      { role: 'user', content: 'A', at: 1000 },
      { role: 'assistant', content: '', at: 1100, tool_calls: [{ id: 'tc-a', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'tc-a', content: '结果A' },
    ], rewinds: [] });
    const raw = JSON.parse(readFileSync(join(dir, '.state', 'sessions', id + '.json'), 'utf8'));
    raw.messages.push({ role: 'user', content: '插话（磁盘独有）', at: 2000 });
    raw.messages.push({ role: 'assistant', content: '回了插话', at: 2100 });
    raw.messages.push({ role: 'assistant', content: '', at: 2200, tool_calls: [{ id: 'tc-b', type: 'function', function: { name: 'read_file', arguments: '{}' } }] });
    raw.messages.push({ role: 'tool', tool_call_id: 'tc-b', content: '结果B' });
    writeFileSync(join(dir, '.state', 'sessions', id + '.json'), JSON.stringify(raw), 'utf8');
    const hot = loadSession(id);
    hot.updatedAt = Date.now();
    const saved = saveSession(hot);
    t.ok('② 真正的磁盘新消息照旧接回（不同 tool_call_id 不受影响）',
      saved.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'tc-b'), '');
    t.ok('② 原来那条 tc-a 还在且只有一条', saved.messages.filter((m) => m.tool_call_id === 'tc-a').length === 1);
  }

  /* ══ 3. 读盘：存量会话里已有两份 → 读出来只留先出现的那一份 ══ */
  {
    const id = 'sdupload3';
    mkdirSync(join(dir, '.state', 'sessions'), { recursive: true });
    const raw = {
      v: 2, id, title: 'dups', createdAt: 1, updatedAt: 1, rewinds: [], edits: [],
      messages: [
        { role: 'system', content: 'sys', context: true },
        { role: 'user', content: '做事', at: 1000 },
        { role: 'assistant', content: '', at: 1100, tool_calls: [{ id: 'tc-x', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'tc-x', content: '[已瘦身·仅留指针 100 字，整份 .state/slim/sdupload3/0004-tool.txt]', _turn: 't1' },
        { role: 'assistant', content: '做完了', at: 1200 },
        { role: 'tool', tool_call_id: 'tc-x', content: '原文（被合流误接回来的重复副本）', _turn: 't1' },
      ],
    };
    writeFileSync(join(dir, '.state', 'sessions', id + '.json'), JSON.stringify(raw), 'utf8');
    const s = loadSession(id);
    const hits = s.messages.filter((m) => m.tool_call_id === 'tc-x');
    t.ok('③ 读盘去重：同一个 tool_call_id 只读出一条', hits.length === 1, '实测 ' + hits.length + ' 条');
    t.ok('③ 留下先出现的那份（紧跟 assistant tool_calls 的位置）',
      hits[0] && hits[0].content.startsWith('[已瘦身'), hits[0] ? hits[0].content.slice(0, 30) : '');
    t.ok('③ 其它消息一条没少', s.messages.length === 5, '实得 ' + s.messages.length);
  }

  /* ══ 4. 落盘：内存里本来就带着两份的，存下去也必须只剩一份 ══ */
  {
    const id = 'sdupout4';
    const msgs = [
      { role: 'system', content: 'sys', context: true },
      { role: 'user', content: 'q', at: 1000 },
      { role: 'assistant', content: '', at: 1100, tool_calls: [{ id: 'tc-y', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'tc-y', content: '先来的' },
      { role: 'assistant', content: 'ok', at: 1200 },
      { role: 'tool', tool_call_id: 'tc-y', content: '后补的重复' },
    ];
    const saved = saveSession({ id, title: 't4', createdAt: 1, updatedAt: 1, messages: msgs, rewinds: [] });
    t.ok('④ 落盘前兜底：同一 id 只留下一条', saved.messages.filter((m) => m.tool_call_id === 'tc-y').length === 1,
      '实得 ' + saved.messages.filter((m) => m.tool_call_id === 'tc-y').length);
    const disk = loadSession(id);
    t.ok('④ 磁盘上也是唯一', disk.messages.filter((m) => m.tool_call_id === 'tc-y').length === 1);
    t.ok('④ 留下先出现的那份', disk.messages.find((m) => m.tool_call_id === 'tc-y')?.content === '先来的');
  }

  /* ══ 5. 身份函数本身 ══ */
  {
    const a = { role: 'tool', tool_call_id: 'tc-1', content: '原文两百字……' };
    const b = { role: 'tool', tool_call_id: 'tc-1', content: '[已瘦身·仅留指针 …]' };
    t.ok('⑤ 同一 tool_call_id、不同正文 → 身份相同', messageIdentity(a) === messageIdentity(b) && !!messageIdentity(a));
    t.ok('⑤ 但指纹 messageKey 不同（这正是病根）', messageKey(a) !== messageKey(b));
    const c = { role: 'tool', tool_call_id: 'tc-2', content: 'x' };
    t.ok('⑤ 不同 id → 身份不同', messageIdentity(a) !== messageIdentity(c));
    const d = { role: 'assistant', content: '', tool_calls: [{ id: 'tc-1', function: { name: 'x', arguments: '{}' } }] };
    const e = { role: 'assistant', content: '改了正文', tool_calls: [{ id: 'tc-1', function: { name: 'x', arguments: '{"a":1}' } }] };
    t.ok('⑤ assistant 带 tool_calls 也是按 id 认身份（参数被瘦过也算同一个）',
      messageIdentity(d) === messageIdentity(e) && messageIdentity(d).startsWith('assistant|tc-1'));
    t.ok('⑤ 普通消息没有身份（不参与这条去重）', messageIdentity({ role: 'user', content: 'hi' }) === null);
  }

  /* ══ 6. 源码层：三处判据都在 ══ */
  {
    const core = readFileSync(join(process.cwd(), 'src', 'sessions-core.mjs'), 'utf8');
    t.ok('⑥ 有 messageIdentity 导出', /export function messageIdentity\(m\)/.test(core));
    t.ok('⑥ 合流 diskOnly 用身份挡掉重复', /memIdent\.has\(idn\)/.test(core) && /messageIdentity\(m\)/.test(core));
    t.ok('⑥ 读盘 sanitize 按 tool_call_id 去重', /_seenToolIds\.has\(_tid\)/.test(core));
    t.ok('⑥ 落盘前有 dropDupToolResults 且被 saveSession 调用',
      /function dropDupToolResults\(ms\)/.test(core) && /dropDupToolResults\(session\.messages\)/.test(core));
  }

  /* ══ 7. 真会话回归（只读，不写回）：如果机器上还有那份事故会话，它已经被伤了 ══ */
  {
    const realPath = join(process.env.USERPROFILE || process.env.HOME || '', 'AppData', 'Roaming', '小鱼Agent', 'data', '.state', 'sessions', 'smy52p38npo4o.json');
    let okLoad = false;
    try { okLoad = readFileSync(realPath, 'utf8').length > 1000; } catch { okLoad = false; }
    if (!okLoad) {
      t.skip('⑦ 真会话回归（本机没有那份事故会话，跳过）');
    } else {
      const raw = JSON.parse(readFileSync(realPath, 'utf8'));
      const seen = new Set();
      let dupCount = 0;
      for (const m of raw.messages || []) {
        if (m && m.role === 'tool' && m.tool_call_id) {
          const k = String(m.tool_call_id);
          if (seen.has(k)) dupCount++;
          seen.add(k);
        }
      }
      t.ok('⑦ 事故现场确认：原文件里确实有重复（证明确实是这个问题）', dupCount >= 1, '重复 ' + dupCount + ' 条');
    }
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

t.done();

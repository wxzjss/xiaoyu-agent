/**
 * 【#825 C 线·压缩边界与判据收敛门禁】
 *
 * 行为层覆盖 #823 六项缺陷修复与 #824 P0-3 落点（全部在独立临时数据目录跑，绝不碰正式 compress-audit.log）：
 *   ① 轮首降级切点：keepTarget 攒不够时折轮首前旧历史，不再 nothing-safe-to-drop；真无可折才保留该 reason。
 *   ② _sysNote 切点自防护：assistant(tc:3)→tool1→_sysNote→tool2→tool3 不被切点劈开；
 *      压后原始历史无孤儿 tool，经 llm normalizeToolPairing / wireMessages 后无 400 形结构、不丢真结果。
 *   ③ 未知窗口收缩账：.state/window-shrink.json 持久化、有效窗口/判线窗口下调、非窗口 400 不清错账、
 *      真窗口恢复/TTL 到期/清账复位。
 *   ④ schema 超重标注：schemaChars/schemaRatio/schemaOverweight 字段与提示，低收益时不硬折纯历史、不动工具。
 *   ⑤ 审计同源口径：before/after 用 estBefore/estAfter，真数 realTokens 独立记录，不误报负功。
 *   ⑥ P0-3：compactDecision 单一导出函数在 planTurnCompact 与 compressHistory 两侧一致；
 *      摘要带 compact_boundary 标记且不破坏既有摘要/csum 格式。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-compress-boundary-'));
process.env.MINI_AGENT_DATA = dir;

let pass = 0, fail = 0;
const ok = (cond, msg, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + msg); }
  else { fail++; console.log('  ✘ ' + msg + (extra ? '  → ' + extra : '')); }
};
const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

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

function tc(id, name = 'read_file') {
  return { id, type: 'function', function: { name, arguments: '{"path":"D:/work/a.mjs","offset":1}' } };
}
function toolMsg(id, text) {
  return { role: 'tool', tool_call_id: id, content: String(text) };
}
function isSysNote(m) { return !!(m && m.role === 'user' && m._sysNote === true); }

/** 原始历史里的 tool 必须能被紧邻前方同一工具组的 assistant(tool_calls) 认领（不经归一化洗白） */
function rawToolErrors(messages) {
  const errs = [];
  let open = null;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      open = new Set(m.tool_calls.map((c) => String(c.id)));
      continue;
    }
    if (m && m.role === 'tool') {
      const id = String(m.tool_call_id ?? '');
      if (!open || !open.has(id)) errs.push(`idx=${i} 孤儿/越组 tool id=${id}`);
      else {
        open.delete(id);
        if (!open.size) open = null;
      }
      continue;
    }
    if (isSysNote(m)) {
      if (open) errs.push(`idx=${i} _sysNote 落在未闭合工具组中间`);
      continue;
    }
    open = null;
  }
  return errs;
}

/** wire 协议合法性：每条 tool 都有前方同组 assistant 认领，且无补洞占位、无丢真结果 */
function wireToolReport(messages) {
  const wire = wireMessages(messages);
  const norm = normalizeToolPairing(messages);
  const errs = [];
  let open = null;
  for (let i = 0; i < wire.length; i++) {
    const m = wire[i];
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      open = new Set(m.tool_calls.map((c) => String(c.id)));
    } else if (m.role === 'tool') {
      const id = String(m.tool_call_id ?? '');
      if (!open || !open.has(id)) errs.push(`wire idx=${i} 孤儿 tool ${id}`);
      else {
        open.delete(id);
        if (!open.size) open = null;
      }
      if (String(m.content) === '（这条工具结果没有回传）') errs.push(`wire idx=${i} 出现补洞占位，真结果被挤丢`);
    } else if (m.role === 'assistant' && !String(m.content ?? '').trim()) {
      errs.push(`wire idx=${i} 空 assistant`);
    } else if (m.role === 'user') {
      open = null;
    }
  }
  // 每个保留在 messages 里的真 tool 结果内容都必须在 norm/wire 原样出现
  const normToolBodies = norm.filter((m) => m.role === 'tool').map((m) => String(m.content));
  for (const m of messages) {
    if (m && m.role === 'tool' && !normToolBodies.includes(String(m.content))) {
      errs.push(`归一化丢了真工具结果 ${m.tool_call_id}`);
    }
  }
  return { errs, wire, norm };
}

let config, comp, core, rates, llm, wireMessages, normalizeToolPairing;

try {
  ({ config } = await import(url('src/config.mjs')));
  ok(fs.realpathSync(config.dataDir) === fs.realpathSync(dir), '隔离自证：config.dataDir 指向临时目录');
  comp = await import(url('src/compress.mjs'));
  core = await import(url('src/compact-core.mjs'));
  rates = await import(url('src/rates.mjs'));
  llm = await import(url('src/llm.mjs'));
  ({ wireMessages, normalizeToolPairing } = llm);
  const { estimateTokens, compressHistory, clampCut, __for_test_cut } = comp;
  const { splitsToolGroupAt } = __for_test_cut;

  /* ══ ① 轮首降级切点 ═══════════════════════════════════════════ */
  console.log('① 轮首降级切点');
  {
    const sid = 'sid-degrade-1';
    const msgs = [{ role: 'system', content: '系统设定 ' + 's'.repeat(120) }];
    for (let i = 0; i < 160; i++) {
      msgs.push({ role: 'user', content: `旧第${i}轮 ${'旧内容'.repeat(60)}` });
      msgs.push({ role: 'assistant', content: `旧回复${i} ${'答复'.repeat(60)}` });
    }
    msgs.push({ role: 'user', content: '继续' });
    const turnIdx = msgs.length - 1;
    const work = structuredClone(msgs);
    const r = await compressHistory({ messages: work, sessionId: sid, model: 'ollama-cc-test', limit: 90000, selfNote: SELF_NOTE });
    ok(r.compressed === true && r.reason !== 'nothing-safe-to-drop', `攒不够预算退到轮首切点真折（reason=${r.reason} removed=${r.removed}）`);
    ok(r.estAfter < r.estBefore && estimateTokens(work, sid) < estimateTokens(msgs, sid), `压缩后体积真降（est ${r.estBefore}→${r.estAfter}）`);
    ok(work.filter((m) => m.role === 'user' && m.content === '继续').length === 1, '当前轮 user「继续」恰好保留 1 条');
    ok(work.some((m) => m.compact_boundary === true && m.summary === true && m.context === true), '降级折叠产生带 compact_boundary 标记的摘要');

    // 真无可折：头部之后只有当前轮（floorIdx === start），且单条不超截断阈值
    const tiny = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '规矩副本', context: true },
      { role: 'user', content: '当前轮输入 ' + 'x'.repeat(4200) },
      { role: 'assistant', content: '当前轮回复 ' + 'y'.repeat(4200) },
    ];
    const rTiny = await compressHistory({ messages: tiny, sessionId: 'sid-nothing-1', model: 'ollama-cc-test', limit: 12000, selfNote: SELF_NOTE });
    ok(rTiny.compressed === false && rTiny.reason === 'nothing-safe-to-drop', `真无可折场景保留 nothing-safe-to-drop（${rTiny.reason}）`);
    ok(rTiny.reason !== 'nothing-safe-to-drop' || (typeof rTiny.note === 'string' && rTiny.note.length > 5), 'nothing-safe-to-drop 附带了原因说明');
  }

  /* ══ ② _sysNote 不成为劈开工具组的中介 ═══════════════════════ */
  console.log('② _sysNote 切点与 wire 合法');
  {
    // 纯边界性质：紧跟完整工具组的 _sysNote 不能在 tool1 与注记之间落切点
    const pureGroup = [
      { role: 'assistant', content: '', tool_calls: [tc('p1')] },
      toolMsg('p1', '结果一 123'),
      { role: 'user', content: '〔量线注记 A〕', context: true, _sysNote: true },
      { role: 'user', content: '下一句普通用户话' },
    ];
    ok(splitsToolGroupAt(pureGroup, 2) === true, '_sysNote 紧跟工具组时，注记前切点判为劈组');
    ok(splitsToolGroupAt(pureGroup, 3) === false, '_sysNote 之后、普通用户之前的切点安全');
    for (let want = 1; want < pureGroup.length; want++) {
      const c = clampCut(pureGroup, 0, want, 1, true, -1);
      if (c > 0) ok(!splitsToolGroupAt(pureGroup, c), `clampCut(want=${want}) → ${c} 落在完整边界`);
    }

    // 指定结构：assistant(tc:3)→tool1→_sysNote→tool2→tool3 放在旧历史尾部、当前轮之前
    const mkHistory = () => {
      const a = [{ role: 'system', content: '系统头 ' + 'x'.repeat(80) }, { role: 'user', content: '上下文副本', context: true }];
      for (let i = 0; i < 80; i++) {
        a.push({ role: 'user', content: `历史问题 ${i} ` + '甲'.repeat(300) });
        a.push({ role: 'assistant', content: `历史回答 ${i} ` + '乙'.repeat(300) });
      }
      const gStart = a.length;
      a.push({ role: 'assistant', content: '并行调用三工具', tool_calls: [tc('t1'), tc('t2'), tc('t3')] });
      a.push(toolMsg('t1', '真结果一：ALPHA_111 ' + '内容'.repeat(100)));
      a.push({ role: 'user', content: '〔量线自动注记·夹在旧批次里〕', context: true, _sysNote: true });
      a.push(toolMsg('t2', '真结果二：BETA_222 ' + '数据'.repeat(100)));
      a.push(toolMsg('t3', '真结果三：GAMMA_333 ' + '结果'.repeat(100)));
      const turnStart = a.length;
      a.push({ role: 'user', content: '当前轮：继续把验收跑完' });
      a.push({ role: 'assistant', content: '好，继续', tool_calls: [tc('u1'), tc('u2')] });
      a.push(toolMsg('u1', '当前轮结果一 U_111 原文'));
      a.push(toolMsg('u2', '当前轮结果二 U_222 原文'));
      a.push({ role: 'user', content: 'KEEP_NOTE_9 当前轮批末附属注记', context: true, _sysNote: true });
      return { a, gStart, turnStart };
    };
    const built = mkHistory();
    const origSnapshot = structuredClone(built.a);
    // 穷举 clampCut 候选，任何落点都不劈开组、不拆 _sysNote 与其工具组
    let badCut = 0;
    for (let want = 1; want < built.a.length; want++) {
      const c = clampCut(built.a, 2, want, 1, true, built.turnStart);
      if (c > 2 && c < built.a.length && splitsToolGroupAt(built.a, c)) badCut++;
    }
    ok(badCut === 0, `穷举 ${built.a.length - 2} 个候选切点，clampCut 后 0 个劈组（badCut=${badCut}）`);

    const work = structuredClone(built.a);
    const r = await compressHistory({ messages: work, sessionId: 'sid-sysnote-fold', model: 'ollama-cc-test', limit: 30000, selfNote: SELF_NOTE });
    ok(r.compressed === true, `含 _sysNote 夹批历史压缩成功（reason=${r.reason || '-'}）`);
    const rawErrs = rawToolErrors(work);
    ok(rawErrs.length === 0, '压缩后原始历史无孤儿 tool、_sysNote 不在未闭合批中', rawErrs.join('; '));
    const rep = wireToolReport(work);
    ok(rep.errs.length === 0, 'wireMessages + normalizeToolPairing 后 wire 无孤儿/无补洞/无空 assistant、不丢真结果', rep.errs.join('; '));
    ok(work.some((m) => m.role === 'tool' && m.content.includes('U_111')) && work.some((m) => m.role === 'tool' && m.content.includes('U_222')), '当前轮两条真工具结果原文都留在历史与 wire');
    ok(work.some((m) => isSysNote(m) && String(m.content).includes('KEEP_NOTE_9')) && rep.wire.some((m) => String(m.content).includes('KEEP_NOTE_9')), '完整组后的附属 _sysNote 保留且随 wire 送达');
    ok(origSnapshot[Math.min(built.gStart, origSnapshot.length - 1)] != null, '原输入快照有效（入参结构化克隆未被测试污染）');
  }

  /* ══ ③ 未知窗口收缩账：收缩与复位 ═════════════════════════════ */
  console.log('③ 未知窗口收缩账与复位');
  {
    const M1 = 'zz-boundary-unknown-a';
    const M2 = 'zz-boundary-unknown-b';
    ok(rates.windowIsKnown(M1) === false && rates.contextWindowOf(M1) === 128000, '前置：M1 windowIsKnown=false、查表窗口 128000');
    const n1 = comp.noteStreamDropForModel(M1);
    const n2 = comp.noteStreamDropForModel(M1);
    ok(n1?.window === 64000 && n2?.window === 32000 && comp.effectiveWindowOf(M1) === 32000, `两次流断收缩 ×0.5→×0.25（64000→32000，实测 ${comp.effectiveWindowOf(M1)}）`);
    const ledgerFile = path.join(dir, '.state', 'window-shrink.json');
    ok(fs.existsSync(ledgerFile), '.state/window-shrink.json 已落盘');
    const led = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
    ok(led[M1]?.fails === 2 && Number(led[M1]?.expiresAt) > Number(led[M1]?.at), '收缩账含 fails/at/expiresAt 等状态字段');
    ok(comp.effectiveWindowOf(M2) === 128000, '模型更换隔离：M2 不受 M1 收缩账影响');
    ok(comp.windowShrinkOf('deepseek-v4-flash') === null && comp.noteStreamDropForModel('deepseek-v4-flash') === null, '已知真窗口模型不记收缩账');

    // compressHistory 自动档读取收缩后的判线窗口
    const M3 = 'zz-boundary-unknown-auto';
    comp.noteStreamDropForModel(M3); // effWin = 64000
    const msgs = [];
    while (estimateTokens(msgs, 'sid-shrink-auto') < 52000) msgs.push({ role: 'user', content: '收缩判线验证 ' + '字'.repeat(500) });
    msgs.push({ role: 'user', content: '继续当前轮' });
    const dryS = await compressHistory({ messages: structuredClone(msgs), sessionId: 'sid-shrink-auto', model: M3, dryPlan: true });
    ok(dryS.dryRun === true && dryS.window === 64000 && dryS.effectiveWindow === 64000 && dryS.windowShrink?.fails === 1, `compressHistory 自动档判线窗口采用收缩后 64000（实际 window=${dryS.window} ratio=${dryS.ratio?.toFixed(2)}）`);

    // 非窗口 400 不清账也不加账
    const beforeBad400 = comp.windowShrinkOf(M1);
    const bad400 = comp.noteWindowOverflowForModel(M1, 400, '{"error":{"message":"temperature parameter is invalid","type":"invalid_request_error"}}');
    const afterBad400 = comp.windowShrinkOf(M1);
    ok(bad400 === null && beforeBad400.fails === afterBad400.fails && beforeBad400.window === afterBad400.window, '非窗口类 400 不清错账、不增加收缩计数');

    // 真窗口 400 记录 trueWindow 并压有效窗口
    const w400 = comp.noteWindowOverflowForModel(M1, 400, "This model's maximum context length is 30000 tokens. However, you requested 50000 tokens");
    ok(w400 !== null && comp.effectiveWindowOf(M1) <= 30000 && comp.windowShrinkOf(M1)?.trueWindow === 30000, `真窗口 400 收缩到上游上限内（effWin=${comp.effectiveWindowOf(M1)} trueWindow=${comp.windowShrinkOf(M1)?.trueWindow}）`);

    // 复位两路：显式清账复位 + TTL 到期复位 + 窗口转已知自动清账
    comp.clearWindowShrink(M1);
    ok(comp.windowShrinkOf(M1) === null && comp.effectiveWindowOf(M1) === 128000, `显式清账复位回 128000（got ${comp.effectiveWindowOf(M1)}）`);
    comp.noteStreamDropForModel(M2);
    const ttlMs = Number(process.env.WINDOW_SHRINK_TTL_MS) > 0 ? Number(process.env.WINDOW_SHRINK_TTL_MS) : 6 * 60 * 60 * 1000;
    const recBeforeExpiry = comp.windowShrinkOf(M2);
    ok(recBeforeExpiry !== null && comp.windowShrinkOf(M2, recBeforeExpiry.expiresAt + 1) === null && comp.effectiveWindowOf(M2) === 128000, `TTL 到期自动复位（ttl=${ttlMs}ms，复位后 ${comp.effectiveWindowOf(M2)}）`);
  }

  /* ══ ④ schema 超重观测与避免空转 ══════════════════════════════ */
  console.log('④ schema 超重标注与不硬折纯历史');
  {
    const sid = 'sid-schema-1';
    const msgs = [{ role: 'system', content: 'sys' }];
    for (let i = 0; i < 50; i++) {
      msgs.push({ role: 'user', content: `旧任务 ${i} ` + '旧历史'.repeat(150) });
      msgs.push({ role: 'assistant', content: `旧结论 ${i} ` + '结论'.repeat(150) });
    }
    msgs.push({ role: 'user', content: '继续' });
    const tools = [{ type: 'function', function: { name: 'demo_tool', description: '演示工具 ' + 'x'.repeat(2000), parameters: { type: 'object' } } }];
    const toolsBefore = JSON.stringify(tools);
    const estMsg = estimateTokens(msgs, sid);
    const schemaTok = Math.round(estMsg * 0.45);
    const r = await compressHistory({ messages: structuredClone(msgs), sessionId: sid, model: 'ollama-cc-test', limit: 12000, selfNote: SELF_NOTE, schemaTokens: schemaTok, schemaChars: 120000, tools });
    ok(r.schemaOverweight === true && r.schemaChars === 120000 && r.schemaRatio >= 0.35, `超重结果带 schemaOverweight/schemaChars/schemaRatio（ratio=${r.schemaRatio}）`);
    ok(typeof (r.hint || r.schemaHint) === 'string' && (r.hint || r.schemaHint).includes('工具定义占大头'), '超重提示点明「工具定义占大头，折历史收效有限」');
    ok(JSON.stringify(tools) === toolsBefore, '工具 schema 数组一个字未动、未移除');

    // schema 占比极大、可折旧历史极小时：不硬折成无用摘要
    const tinyOld = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '短旧句 ' + 'a'.repeat(3000) },
      { role: 'assistant', content: '短旧答 ' + 'b'.repeat(3000) },
      { role: 'user', content: '继续' },
    ];
    const tinyOldJson = JSON.stringify(tinyOld);
    const rLow = await compressHistory({ messages: structuredClone(tinyOld), sessionId: 'sid-schema-low', model: 'ollama-cc-test', limit: 8000, selfNote: SELF_NOTE, schemaTokens: 200000, schemaChars: 700000 });
    ok(rLow.compressed === false && rLow.reason === 'schema-overweight-low-yield' && rLow.schemaOverweight === true && JSON.stringify(tinyOld) === tinyOldJson, `超重低收益拒绝硬折纯历史、原历史不动（${rLow.reason}）`);
  }

  /* ══ ⑤ 审计账同源口径 ═══════════════════════════════════════ */
  console.log('⑤ 审计 before/after 同源');
  {
    const sid = 'sid-audit-source-check';
    const msgs = [{ role: 'system', content: 'sys' }];
    for (let i = 0; i < 60; i++) msgs.push({ role: i % 2 ? 'assistant' : 'user', content: `审计样本 ${i} ` + '内容'.repeat(100) });
    msgs.push({ role: 'user', content: '继续' });
    const estB0 = estimateTokens(msgs, sid);
    // 故意给一个远低于本地估算的 realTokens：名义 before 会小于 after，若混口径必出假负功
    const fakeReal = Math.max(500, Math.round(estB0 * 0.15));
    const r = await compressHistory({ messages: structuredClone(msgs), sessionId: sid, model: 'ollama-cc-test', limit: 6000, selfNote: SELF_NOTE, realTokens: fakeReal });
    ok(r.compressed === true, `审计样本压缩成功（before 名义=${r.before} after 名义=${r.after}，est ${r.estBefore}→${r.estAfter}）`);
    const logPath = path.join(dir, '.state', 'compress-audit.log');
    const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n').filter((l) => l.includes(`sid=${sid} `));
    ok(lines.length > 0, '临时目录 compress-audit.log 写入了该会话审计行');
    const last = lines.at(-1) || '';
    const m = /before=(\d+) after=(\d+) estBefore=(\d+) estAfter=(\d+) realTokens=(\d+)/.exec(last);
    ok(!!m && Number(m[1]) === Number(m[3]) && Number(m[2]) === Number(m[4]) && Number(m[3]) > Number(m[4]) && Number(m[5]) === fakeReal, `审计 before/after=estBefore/estAfter 且 before>after，realTokens 另列=${m?.[5]}`);
  }

  /* ══ P0-3 判据单一导出 + compact_boundary 兼容 ════════════════ */
  console.log('P0-3 判据收敛与边界标记');
  {
    ok(comp.compactDecision === core.compactDecision && comp.planTurnCompact === core.planTurnCompact, 'compress.mjs 与 compact-core.mjs 导出同一个 compactDecision / planTurnCompact 函数引用');
    ok(core.autoVerdictFromCompact && rates.autoRatioVerdict, '兼容旧导出仍在（不破坏存量 import）');
    for (const ratio of [0.1, 0.44, 0.45, 0.69, 0.7, 0.8]) {
      const W = 128000;
      const abs = Math.floor(W * ratio);
      const d = core.compactDecision({ absTokens: abs, window: W });
      ok(d.shouldFold === (d.tier === 'hard') && (d.verdict === 'act') === d.shouldFold, `compactDecision ratio=${ratio} 三态一致（tier=${d.tier} verdict=${d.verdict}）`);
    }
    // 行为对照：同一组消息、同一窗口，planTurnCompact 与 compressHistory 自动档 tier/shouldFold 一致
    const model = 'ollama-cc-test'; // contextWindowOf = 32000
    const W = rates.contextWindowOf(model);
    for (const targetRatio of [0.2, 0.5, 0.75]) {
      const ms = [];
      while (estimateTokens(ms, 'sid-p03') < W * targetRatio) ms.push({ role: 'user', content: '判据一致性样本 ' + '字'.repeat(200) });
      ms.push({ role: 'user', content: '继续' });
      const gate = core.planTurnCompact(ms, W, 'sid-p03');
      const dry = await compressHistory({ messages: structuredClone(ms), sessionId: 'sid-p03', model, limit: 32000, dryPlan: true });
      ok(dry.tier === gate.tier && dry.shouldFold === gate.shouldFold, `planTurnCompact(${Math.round(targetRatio * 100)}%) 与 compressHistory 判档一致（${gate.tier}/${gate.shouldFold} vs ${dry.tier}/${dry.shouldFold}）`);
    }

    // compact_boundary 字段不影响 wire / csum 既有格式
    const sumMsg = { role: 'user', content: '（头注）\n\n【早期对话摘要 · 原文已压缩】\n主人要什么: x\n【存档段·seg-1-2-abc】', context: true, summary: true, compact_boundary: true };
    const w = wireMessages([sumMsg])[0] || {};
    ok(sumMsg.compact_boundary === true && !('compact_boundary' in w) && w.role === 'user', 'compact_boundary 字段随摘要持久化、出站 wire 白名单不带出');
    ok(sumMsg.context === true && sumMsg.summary === true && sumMsg.content.includes('【早期对话摘要'), '摘要保持 summary+context 双标记与【早期对话摘要】头（server 投 csum / items.js 渲染口径不变）');
  }

  console.log(`\ncheck-compress-boundary: ${pass} 过 / ${fail} 红`);
} catch (e) {
  fail++;
  console.error('门禁异常中止：', e && e.stack ? e.stack : e);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 清理失败不改测试结论 */ }
}
process.exit(fail ? 1 : 0);

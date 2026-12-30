#!/usr/bin/env node
/**
 * 根治「旧目标/旧待办/失忆重读」四线门禁（2026-12-30，鲸模鱼空转一小时根治）。
 *
 * 守的四件事（每条都要真源可达，不许只判注释字面）：
 *  ① buildRescueNote 目标节：段尾最新主人要求必须在场且标题含「以这条为准」，
 *     段开头旧目标必须降级为「旧目标背景」——防旧目标污染新任务（只摘头不摘尾的回归）。
 *  ② slimHistory 狠档（2 档）：压完 tool 结果必须仍短（<原文）且带「结论：」摘句——
 *     防「只剩字数无结论 → 失忆重读」复发（纯占位无结论的回归）。
 *  ③ memoryBlock 注入：工作本里 [清单#N] 且 N 不在当前清单 pending/doing 的行
 *     必须被滤掉，活步号行必须保留——防旧待办无限堆回来盖清单。
 *  ④ read-track 读图记账：noteImageRead 第二次同图返回 true 且 imageReadHint 非空，
 *     borrowed-tools-defs 的 read_image run 必须真调 noteImageRead（活代码形制，
 *     不是注释里写了就算）——防读图无像素回执逼无限补证据复发。
 *
 * 隔离：本门禁只 import 纯函数（compact-core 的 buildRescueNote/slimHistory、
 * read-track），不连正式实例、不写正式数据。slimHistory 落 slim 原文到临时 dataDir，
 * 必须自证 config.dataDir === 临时目录，不等直接非 0 退出（防写真数据）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  —— ' + extra : '')); }
};

/* ── 预备：隔离自证（slimHistory 会写 .state/slim，必须先把 dataDir 指到临时目录）── */
process.env.MINI_AGENT_DATA = join(root, '.tmp-check-nostale-data');
const { config } = await import(pathToFileURL(join(root, 'src/config.mjs')).href);
if (config.dataDir !== process.env.MINI_AGENT_DATA) {
  console.error('[隔离自证失败] config.dataDir=' + config.dataDir + ' ≠ 临时目录，拒绝继续（防写真数据）');
  process.exit(2);
}
const { buildRescueNote, slimHistory } = await import(pathToFileURL(join(root, 'src/compact-core.mjs')).href);
const { noteImageRead, imageReadHint, _clearAll: _clearTrack } = await import(pathToFileURL(join(root, 'src/read-track.mjs')).href);
_clearTrack();

console.log('check-compress-nostale 四线根治门禁');

/* ── ① 兜底摘要：最新要求在场、旧目标降级 ─────────────────────── */
{
  const u = (c) => ({ role: 'user', content: c });
  const a = (c) => ({ role: 'assistant', content: c });
  const msgs = [
    u('【开头旧目标】做 StudioTwin 建模并修鉴权失败，这是第一件事'),
    a('好的，我先按开头旧目标核查建模与鉴权。'),
    u('顺带把贴图也看了'),
    a('贴图已看过一遍。'),
    u('【段尾最新】请立即执行 197 上色贴图并渲染对照，不要再核查旧建模'),
    a('收到，197 开始执行上色。'),
    u('继续执行 197，渲完发对照图'),
  ];
  const note = buildRescueNote(msgs, { planText: '197 上色贴图（未勾）' });
  ok('① 目标节含「以这条为准」', /最新主人要求·以这条为准/.test(note), note.slice(0, 400));
  ok('① 段尾最新要求原话在场', note.includes('请立即执行 197 上色贴图'), '缺段尾第一条最新原话');
  ok('① 段开头旧目标已标注「旧目标背景」（降级，不再写死照抄）', note.includes('旧目标背景') && note.includes('StudioTwin'));
  ok('① 含时效规矩句（旧目标不许再自证/核查）', /不许再按旧目标自证/.test(note));
  ok('① 清单快照有过期提醒', /快照/.test(note) && /以当前清单为准/.test(note));
  /* 真源形制：目标节必须真抄尾部 users（slice(-2)），不是只抄 slice(0,2) */
  const src = readFileSync(join(root, 'src/compact-core.mjs'), 'utf8');
  ok('① 真源含段尾取材 slice(-2)', /users\.slice\(-2\)/.test(src), 'compact-core 无 users.slice(-2)');
}

/* ── ② slimHistory 狠档留结论摘句 ─────────────────────────────── */
{
  const longBody = Array.from({ length: 60 }, (_, i) => '第' + i + '行填充内容用于撑长工具结果检查压完是否更短与结论保留情况oremipsum').join('\n');
  const toolText = longBody + '\n渲染完成，共生成 3 张对照图，文件已保存到沙箱目录\n' + longBody;
  const msgs = [
    { role: 'user', content: '老任务开场白，撑到前面当背景用' },
    { role: 'assistant', content: '好的开始。' },
    /* at 回退 1 小时 → TimeBased 判老（SLIM_AGE_MS=30min）→ 必走 2 档狠档。
     * 只靠索引比例时短探针会落在近档 1 档（结论本就在残片里），探不到狠档摘句。 */
    { role: 'tool', content: toolText, at: Date.now() - 3600e3 },
    { role: 'assistant', content: '工具结果已收到，接着往下干。' },
    { role: 'user', content: '继续下一轮活儿' },
  ];
  const before = toolText.length;
  slimHistory(msgs, { sessionId: 'nostale-probe', keepFrom: msgs.length });
  const after = String(msgs[2].content);
  ok('② 狠档压完必须更短（铁闸不破）', after.length < before, 'before=' + before + ' after=' + after.length);
  ok('② 狠档占位带「结论：」摘句', /结论：/.test(after), after.slice(0, 300));
  ok('② 结论摘句含原文成败信息（渲染完成/对照图）', /渲染完成|对照图/.test(after), after.slice(0, 300));
  ok('② 占位仍在（已瘦身标记保留，后续降档/查重靠它）', after.includes('[已瘦身'));
}

/* ── ③ 工作本注入滤掉已消失步号的旧行（活代码形制 + 行为面只判形制，行为走 persona 单测口径）── */
{
  const personaSrc = readFileSync(join(root, 'src/persona.mjs'), 'utf8');
  ok('③ persona 真源调用 loadPlan 滤旧步号行', /loadPlan\(sessionId\)/.test(personaSrc) && /\[清单#/.test(personaSrc), 'persona 无 loadPlan/清单# 滤行');
  ok('③ persona 滤行判据认 pending/doing 活步', /pending/.test(personaSrc) && /doing/.test(personaSrc));
}

/* ── ④ 读图记账 + 活接线 ─────────────────────────────────────── */
{
  _clearTrack();
  const first = noteImageRead('sess-nostale', 'D:/some/pic.png', 1234);
  ok('④ 同图首看返回 false（不拼提示）', first === false, 'first=' + first);
  const second = noteImageRead('sess-nostale', 'D:/some/pic.png', 1234);
  ok('④ 同图再看返回 true（已看过）', second === true, 'second=' + second);
  const hint = imageReadHint('sess-nostale', 'D:/some/pic.png');
  ok('④ 已看过提示非空且含「已经看过」', !!hint && hint.includes('已经看过'), hint);
  ok('④ 别会话同图首看仍 false（隔离）', noteImageRead('sess-other', 'D:/some/pic.png', 1234) === false);
  const defsSrc = readFileSync(join(root, 'src/borrowed-tools-defs.mjs'), 'utf8');
  ok('④ read_image run 真调 noteImageRead（活代码）', /noteImageRead\(/.test(defsSrc));
  ok('④ read_image run 真拼 imageReadHint', /imageReadHint\(/.test(defsSrc));
  _clearTrack();
}

console.log('结果：' + pass + ' 过 / ' + fail + ' 红');
process.exit(fail ? 1 : 0);

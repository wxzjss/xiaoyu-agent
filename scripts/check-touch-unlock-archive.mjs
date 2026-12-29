#!/usr/bin/env node
/**
 * check-touch-unlock-archive.mjs —— 触顶解锁存档全链钉子（2026-12-29 立，1.1.111）
 *
 * 主人定版口径：
 *   ① 解锁只画给人看、不进 session.messages（csum-turns 只读投影 + store 只写 archUnlocked）
 *   ② 存档条目编辑/删除只动存档文件，不调 editMessage 真身路径
 *   ③ 分支/回退只在点按钮时物化（segId 分支才拼存档前缀进新会话/原会话）
 *   ④ segLocal 是段内序号，绝不能被当成会话真下标（at 字段）喂给老接口
 *   ⑤ 老文本段（structured:false）：无编辑/回退/分支按钮（前端拦截 + 后端双保险）
 *   ⑥ 压缩中提示全链：agent 开压前 compressing 事件 → server 转发 → 前端亮灯/四灭点
 *   ⑦ 灰字光标色：textarea caret-color 钉正文色
 *
 * 隔离：makeChecker 顶部 _harness_util 自动 _isolate-env 把 MINI_AGENT_DATA
 *       指到临时目录，saveSegment/readSegmentMessages 全在隔离区跑。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('触顶解锁存档 + 压缩中提示 + 光标色');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ── 行为层：folded 双写/读回/改写/删除（隔离区）────────────────────── */
const folded = await import('../src/folded.mjs');
const SID = 'touchunlockgate01';
const msgs = [
  { role: 'system', content: '头', context: true },
  { role: 'user', content: '第一问', _text: '第一问', at: 1700000000000 },
  { role: 'assistant', content: '第一答', tool_calls: [{ id: 'c1', function: { name: 'lookup', arguments: '{"q":1}' } }], at: 1700000001000 },
  { role: 'tool', tool_call_id: 'c1', content: '工具结果甲', at: 1700000002000 },
  { role: 'user', content: '第二问', _text: '第二问', at: 1700000003000 },
  { role: 'assistant', content: '第二答', at: 1700000004000 },
];
const entry = folded.saveSegment({ sessionId: SID, fromIndex: 1, toIndex: 7, messages: msgs, tokens: 42, summary: '摘要', reason: 'test' });
t.ok('saveSegment 返回条目且 id 形制 seg-<from>-<to>-<stamp>', !!entry && /^seg-1-7-\d+$/.test(entry.id), entry && entry.id);
const segId = entry.id;
const back = folded.readSegmentMessages(SID, segId);
t.ok('readSegmentMessages 结构化读回（structured:true 且条数对）', back.ok && back.structured === true && back.messages.length === msgs.length, 'n=' + back.messages?.length);
t.ok('读回深拷贝：改返回对象不污染原件（改一条内容再读回仍为原值）', (() => {
  const b1 = folded.readSegmentMessages(SID, segId);
  b1.messages[1].content = '被门禁改掉的污染串';
  const b2 = folded.readSegmentMessages(SID, segId);
  return b2.messages[1].content === '第一问';
})());
t.ok('读回保留 tool_calls 与 tool_call_id（物化真结构不断链）',
  back.messages[2].tool_calls?.[0]?.id === 'c1' && back.messages[3].tool_call_id === 'c1' && back.messages[3].role === 'tool');

/* 编辑只动存档：writeSegmentMessages 改一条，读回变了、文件在、索引计数同步 */
const edited = folded.readSegmentMessages(SID, segId).messages;
edited[1] = { ...edited[1], content: '第一问（改后）', _text: '第一问（改后）', _editedAt: 1700000009999 };
t.ok('writeSegmentMessages 回写成功', folded.writeSegmentMessages(SID, segId, edited).ok === true);
const afterEdit = folded.readSegmentMessages(SID, segId);
t.ok('编辑后存档条目是新文案', afterEdit.messages[1].content === '第一问（改后）' && afterEdit.messages[1]._editedAt === 1700000009999);
t.ok('编辑后索引 count 同步（仍 6 条，没丢条）', folded.findSegment(SID, segId)?.count === 6);

/* 删除整段：文件+索引都清 */
t.ok('deleteSegment 删除整段', folded.deleteSegment(SID, segId).ok === true);
t.ok('删后读不到（ok=false）且索引里没了', folded.readSegmentMessages(SID, segId).ok === false && !folded.findSegment(SID, segId));

/* 老文本段：删 .json 只剩 .txt 时 structured=false 且条目带 _segLocal */
const e2 = folded.saveSegment({ sessionId: SID, fromIndex: 0, toIndex: 2, messages: [{ role: 'user', content: '老段一', at: 1690000000000 }, { role: 'assistant', content: '老段答', at: 1690000001000 }], summary: '', reason: 'old' });
const dir2 = path.join(process.env.MINI_AGENT_DATA, '.state', 'folded', SID);
try { fs.unlinkSync(path.join(dir2, e2.id + '.json')); } catch {}
const oldBack = folded.readSegmentMessages(SID, e2.id);
t.ok('老文本段 structured=false（无 JSON 时）', oldBack.ok && oldBack.structured === false);
t.ok('老文本段条目带 _segLocal 且 role/content 可见', oldBack.messages.length === 2 && oldBack.messages[0]._segLocal === 0 && /老段一/.test(String(oldBack.messages[0].content)));

/* ── 源码层：server 五接口 + csum-turns 口径 ─────────────────────────── */
const serverSrc = read('src/server.mjs');
const segBranch = (route) => {
  const i = serverSrc.indexOf(route);
  if (i < 0) return '';
  const j = serverSrc.indexOf('url.pathname ===', i + route.length);
  return j < 0 ? serverSrc.slice(i) : serverSrc.slice(i, j);
};
const branchSeg = segBranch("url.pathname === '/api/sessions/branch'");
const editSeg = segBranch("url.pathname === '/api/sessions/edit'");
const rewindSeg = segBranch("url.pathname === '/api/sessions/rewind'");
const delSeg = segBranch("url.pathname === '/api/sessions/message-delete'");
const prevSeg = segBranch("url.pathname === '/api/sessions/rewind-preview'");

t.ok('csum-turns 只读投影接口存在', /\/api\/csum-turns/.test(serverSrc) && /_foldedReadMsgs/.test(serverSrc));
t.ok('csum-turns 每 turn 带 segId/segLocal/msgAt', /segId: seg, segLocal: k, msgAt:/.test(serverSrc));
t.ok('branch 存档分支：structured 拦截 + 头部+存档前缀+尾巴拼新会话',
  /!_rd\.structured/.test(branchSeg) && /_rd\.messages\.slice\(0, _loc \+ 1\)/.test(branchSeg) && /branchedFrom/.test(branchSeg));
t.ok('edit 存档分支：只写存档文件（_foldedWriteMsgs），不走 editMessage 真身',
  /_foldedWriteMsgs\(id, String\(segId\)/.test(editSeg) && !/editMessage\(/.test(editSeg.slice(0, editSeg.indexOf("if (!isSessionId(id))"))));
/* edit 存档分支老文本段拦截：必须落在本分支切片内（从 /api/sessions/edit 路由名到
 * 真身回退标记 `if (!isSessionId(id))` 之前），且带 _rd.ok 同判/先后序与可操作文案，
 * 不许借 branch/rewind 任意处命中假绿。 */
const editArchSlice = (() => {
  const a = serverSrc.indexOf("url.pathname === '/api/sessions/edit'");
  if (a < 0) return '';
  const b = serverSrc.indexOf('if (!isSessionId(id))', a);
  return b < 0 ? serverSrc.slice(a, a + 2600) : serverSrc.slice(a, b);
})();
t.ok('edit 存档分支：老文本段 structured 拦截（本分支切片内、_rd.ok 同判、不许 editMessage）',
  editArchSlice.includes('_foldedReadMsgs(id, String(segId))')
  && /_rd\.ok/.test(editArchSlice)
  && /!_rd\.structured/.test(editArchSlice)
  && !/false\s*&&\s*!_rd\.structured/.test(editArchSlice)
  && /不能编辑/.test(editArchSlice)
  && /看原文/.test(editArchSlice)
  && /删整段/.test(editArchSlice)
  && !/editMessage\(/.test(editArchSlice));
t.ok('rewind 存档分支：物化前缀 + 删摘要条 + 存档回写/删段收口',
  /防双份|重复/.test(rewindSeg) && /filter\(\(m\) => !\(m && m\.summary === true/.test(rewindSeg) && /_foldedDeleteSeg/.test(rewindSeg));
t.ok('message-delete 存档分支：只动存档（写档或删段），返回原会话不变',
  /_foldedWriteMsgs\(id, String\(segId\)/.test(delSeg) && /publicSession\(_sess\)/.test(delSeg));
t.ok('rewind-preview 存档分支同判据（段存在+结构化+真 user）',
  /_tm\.role !== 'user'/.test(prevSeg) && /_rd\.messages\.length - _loc/.test(prevSeg));

/* ④ segLocal 绝不进 at：五分支里不出现把 segLocal 喂给真身的 at 字段。
 * 注意 `at: _loc` 在 branch 的 branchedFrom / 预览响应里是**回显定位**（告诉前端
 * 「点的是段内第几条」），不是真身下标——响应字段不算危害。真危害是：
 * 存档分支用请求体 `at` 字段的数值去索引 session.messages，
 * 或把 segLocal 赋值给真身路径的 idx/at 参数。判据盯这两处。 */
const allSeg = [branchSeg, editSeg, rewindSeg, delSeg, prevSeg].join('\n');
const segBodies = [branchSeg, editSeg, rewindSeg, delSeg, prevSeg];
/* 存档分支内对真身 messages 的下标访问只许用 _loc 定位存档条目（_rd.messages[_loc]），
 * 不许用请求 at 字段（变量名 at 来自 body 解构）去索引 _s.messages/_sess.messages 等真身数组 */
const noAtAsIndex = segBodies.every((b) => !/\.(?:messages|_s\.messages|_sess\.messages)\[[^\]]*\bat\b/.test(b));
t.ok('存档分支不用请求 at 字段索引真身 messages（segLocal 不冒充真下标）', noAtAsIndex);
t.ok('存档分支无 segLocal→at 赋值给真身参数（const idx/at 均不来自 segLocal）',
  !/const idx\s*=\s*Number\(segLocal\)/.test(allSeg) && !/let at\s*=\s*Number\(segLocal\)/.test(allSeg));
t.ok('真身回退路径 effectiveIndexes 换算仍在（老接口没被存档分支污染）', /effectiveIndexes\(all/.test(serverSrc));

/* ── 前端层：store/items/index.html 接线 ─────────────────────────────── */
const storeSrc = read('src-ui/store.js');
const itemsSrc = read('src-ui/items.js');
const indexSrc = read('public/index.html');
const _unlockFn = (() => {
  const a = storeSrc.indexOf('export async function unlockSegment');
  if (a < 0) return '';
  const b = storeSrc.indexOf('\nexport ', a + 10);
  return b < 0 ? storeSrc.slice(a) : storeSrc.slice(a, b);
})();
t.ok('unlockSegment 只写 archUnlocked 不碰 turns 真数据',
  /archUnlocked\.get\(_sid\)/.test(_unlockFn) && /st\.turns = turns\.concat\(st\.turns\)/.test(_unlockFn) && !/setHistory\(/.test(_unlockFn));
t.ok('getSnapshot 带 archTurns + compressing', /archTurns:/.test(storeSrc) && /compressing:/.test(storeSrc));
t.ok('items.js prepend 存档段（abs 负号前置）且 compressing 提示条存在',
  /_archTurns/.test(itemsSrc) && /snap\.compressing/.test(itemsSrc) && /正在压缩上下文/.test(itemsSrc));
t.ok('index.html 存档四动作齐（attachArchRewind/Edit/BranchBtn/DelBtn）',
  ['attachArchRewind', 'attachArchEdit', 'attachArchBranchBtn', 'attachArchDelBtn'].every((f) => indexSrc.includes('function ' + f)));
t.ok('index.html 老文本段拦截（structured===false 不给编辑/回退/分支）',
  (indexSrc.match(/structured === false/g) || []).length >= 3);
t.ok('灰字光标色 caret-color 已钉', /caret-color:\s*var\(--text/.test(indexSrc));

/* ── 压缩中提示全链（第 6 组）────────────────────────────────────────── */
const agentSrc = read('src/agent.mjs');
const llmSrc = read('src/llm.mjs');
/* 主压亮灯与救援回调亮灯是两处独立实现，必须各钉一处（Memory 54a 同行为多实现）：
 * 只匹配任意一处会让「删掉主压亮灯」照样绿。分开判：主压处在 compressHistory 调用前
 * 紧邻的 try 块里；回调处在 onCompressing 箭头函数体内。 */
const _mainLightIdx = agentSrc.indexOf("if (_canCompressNow() && _noteToUse && _gate.shouldFold && !_breakerOpen)");
t.ok('agent 主压开压前发 compressing 事件（compressHistory 紧邻处）',
  _mainLightIdx > 0 && /onEvent\(\{ type: 'compressing' \}\)/.test(agentSrc.slice(_mainLightIdx, _mainLightIdx + 700)));
t.ok('agent 溢出救援回调 onCompressing 灯对（亮+灭）',
  /onCompressing: \(on\) => \{[\s\S]{0,300}onEvent\(\{ type: 'compressing' \}\)/.test(agentSrc) && /rescue: true/.test(agentSrc));
t.ok('server 转发 compressing 给前端', /ev\.type === 'compressing'/.test(serverSrc));
t.ok('llm streamChat 可选 onCompressing 回调（救援压前后成对）',
  /onCompressing \}\)/.test(llmSrc) && /onCompressing\(false\)/.test(llmSrc));
t.ok('前端 SSE：compressing 亮灯 + compressed 灭灯',
  /ev\.type === 'compressing'/.test(indexSrc) && /setCompressing\(turnSession, true\)/.test(indexSrc) && /setCompressing\(turnSession, false\)/.test(indexSrc));
t.ok('前端灭点齐：endTurnQuietly 统一灭 + done 灭（压缩/停/错/完四路）',
  /endTurnQuietly = \(\) => \{[\s\S]{0,400}setCompressing\(turnSession, false\)/.test(indexSrc));
/* 静默不压分支灭灯：同一主压 if 块内（compressing 亮灯处起、真压成事件处止），
 * compressed:false 且 _mainLightOffSent 未置位时补发一条 type:'compressed'；
 * 抛错支与连败熔断支各回填 _mainLightOffSent=true 防重复发（各支本就发一条）；
 * 真压成支（if (compressed.compressed) 里）不依赖该标记、保持原事件不变。 */
const _silentSlice = (() => {
  const a = agentSrc.indexOf("if (_canCompressNow() && _noteToUse && _gate.shouldFold && !_breakerOpen)");
  if (a < 0) return '';
  const b = agentSrc.indexOf('if (compressed.compressed) {', a);
  return b < 0 ? agentSrc.slice(a, a + 5200) : agentSrc.slice(a, b);
})();
const _lightOffN = (_silentSlice.match(/type: 'compressed'/g) || []).length;
t.ok('静默不压分支补发 compressed 灭灯（抛错/连败各一条 + 静默一条不重复）',
  _silentSlice.includes('let _mainLightOffSent = false;')
  && (_silentSlice.match(/_mainLightOffSent = true;/g) || []).length === 2
  && /compressed && !compressed\.compressed && !_mainLightOffSent/.test(_silentSlice)
  && /type: 'compressed', before: 0, after: 0, removed: 0,/.test(_silentSlice)
  && /error: compressed\.error \|\| '这轮未折叠'/.test(_silentSlice)
  && _lightOffN === 3);
t.ok('真压成支 compressed 事件不被新标记污染（if(compressed.compressed) 里仍只发一条）',
  (() => {
    const i = agentSrc.indexOf('if (compressed.compressed) {');
    const s = i < 0 ? '' : agentSrc.slice(i, i + 5200);
    return (s.match(/type: 'compressed'/g) || []).length === 1 && !/_mainLightOffSent/.test(s);
  })());

t.done();

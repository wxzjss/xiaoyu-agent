// 【2026-12-28 主人令·记忆本/工作本拆分行为哨兵】
//
// 两本分工：
//   【记忆本】= 全局长期（.state/my-memory.md），只记与主人之间重要的事和日常聊天事，
//              内容可随日常聊天用 memory_fix 改/删既有条目，不记工作进度。
//   【工作本】= 按会话短期（.state/memory/<sid>.md，原「会话记忆本」就地改名收窄，只装工作事），
//              与清单强关联：建步补带步号的待办行，勾完一步程序当场删对应行。
//
// 本哨兵隔离 MINI_AGENT_DATA 真跑三条模块：session-memory / plan / my-memory。
// 断言：骨架新标题、待办补条与幂等、update 勾完删条、replan 作废删条、
//       add 补条、workbook_note 同开头改一行、记忆改编号/片段/删、关时拒写、
//       persona 注入块头认「工作本」且工具描述认新工具。
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const TMP = mkdtempSync(join(tmpdir(), 'xiaoyu-workbook-'));
process.env.MINI_AGENT_DATA = TMP;

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name); } };

try {
  const sm = await import(pathToFileURL(join(process.cwd(), 'src', 'session-memory.mjs')).href);
  const plan = await import(pathToFileURL(join(process.cwd(), 'src', 'plan.mjs')).href);
  const mm = await import(pathToFileURL(join(process.cwd(), 'src', 'my-memory.mjs')).href);

  const SID = 'wbcheck1';
  const has = (sid, s) => { const t = sm.readMemory(sid); return typeof t === 'string' && t.includes(s); };

  // 1) 新骨架：标题是工作本，四个小节齐
  const skel = sm.SKELETON;
  ok(skel.startsWith('# 工作本'), '骨架标题为「# 工作本」');
  ok(skel.includes('### 任务目标') && skel.includes('### 待办') && skel.includes('## 滚动摘要'), '骨架四小节齐');

  // 2) upsertWorkStep：补一条带步号，再 upsert 同步号不重复
  sm.ensureMemory(SID);
  ok(sm.upsertWorkStep(SID, 3, '读文件定位问题'), 'upsertWorkStep 第一次补条返回 true');
  ok(has(SID, '- [清单#3] 读文件定位问题'), '待办里有带步号的行');
  ok(!sm.upsertWorkStep(SID, 3, '读文件定位问题'), '同一条再 upsert 幂等（返回 false）');
  ok((sm.readMemory(SID).match(/\[清单#3\]/g) || []).length === 1, '待办里只一条 #3');
  // 改文本：同步号整行替换
  ok(sm.upsertWorkStep(SID, 3, '读文件并定位问题'), '改文本再 upsert 返回 true');
  ok(has(SID, '- [清单#3] 读文件并定位问题') && !has(SID, '- [清单#3] 读文件定位问题'), '待办 #3 已整行换掉');

  // 3) removeWorkByStep：待办与当前状态两处带步号行一并删
  sm.upsertWorkNote(SID, '当前状态', '[清单#3] 已经摸到行号了');
  ok(has(SID, '[清单#3] 已经摸到行号了'), '当前状态里有 #3 进度行');
  const removed = sm.removeWorkByStep(SID, 3);
  ok(removed === 2, 'removeWorkByStep 删 2 行（待办+当前状态两处），实际 ' + removed);
  ok(!has(SID, '[清单#3]'), '删完工作本里不再有 #3');
  ok(sm.removeWorkByStep(SID, 3) === 0, '再删一次返回 0（幂等）');

  // 4) upsertWorkNote：同小节同开头改一行，不叠第二条
  const r1 = sm.upsertWorkNote(SID, '当前状态', '卡在第 42 行的正则上，今天继续');
  ok(r1.added === true, '新句第一次写 added');
  const r2 = sm.upsertWorkNote(SID, '当前状态', '卡在第 42 行的正则上，今天换个写法');
  ok(r2.replaced === true && r2.added === false, '同开头第二次写 replaced');
  const wb = sm.readMemory(SID);
  ok(wb.includes('今天换个写法') && !wb.includes('今天继续'), '旧状态行被整行替换掉');
  ok((wb.match(/卡在第 42 行的正则上/g) || []).length === 1, '同小节只留一行状态');

  // 5) plan 真联动：create 补条、update(done) 删条、add 补条
  const pk = 'wbplan1';
  let res = plan.planAction(pk, { action: 'create', goal: '查个问题', steps: ['第一步读文件', '第二步改代码', '第三步跑门禁'] });
  ok(res.state.steps.length === 3, '清单建成 3 步');
  let wbt = sm.readMemory(pk);
  ok(wbt && wbt.includes('[清单#1] 第一步读文件') && wbt.includes('[清单#3] 第三步跑门禁'), 'create 给三步都补了带步号待办行');
  res = plan.planAction(pk, { action: 'update', stepId: 2, status: 'done' });
  ok(res.text.includes('已同步删掉'), '勾完第 2 步回执明说工作本已删行');
  wbt = sm.readMemory(pk);
  ok(!wbt.includes('[清单#2]') && wbt.includes('[清单#1]') && wbt.includes('[清单#3]'), '工作本只删了 #2，#1/#3 还在');
  res = plan.planAction(pk, { action: 'add', text: '第四步写日志' });
  ok(res.state.steps.length === 4, 'add 第 4 步成功');
  wbt = sm.readMemory(pk);
  ok(wbt.includes('[清单#4] 第四步写日志'), 'add 也补了带步号待办行');
  // 反悔改回 doing 不补回（清单原文还在），不断言回执，只断言工作本现状
  plan.planAction(pk, { action: 'update', stepId: 2, status: 'doing' });
  wbt = sm.readMemory(pk);
  ok(!wbt.includes('[清单#2]'), '改回 doing 不补回已删条（删了就是删了）');

  // 6) replan：老步作废删条、新步补条
  res = plan.planAction(pk, { action: 'replan', reason: '原路走不通，文件不存在', steps: ['改走另一条路的第一步'] });
  ok(res.state.steps.some((s) => s.text.includes('改走另一条路')), 'replan 接上新步');
  wbt = sm.readMemory(pk);
  ok(wbt.includes('改走另一条路的第一步'), 'replan 新步补条进工作本');
  ok(!wbt.includes('[清单#1] 第一步读文件'), 'replan 作废老步 #1 的工作本行已删');

  // 7) 记忆本改/删：滚动按编号改、固定按片段改、按编号删、片段不唯一拒绝
  const a1 = mm.appendRolling('主人说周末常去爬山');
  const a2 = mm.appendRolling('主人不吃香菜');
  ok(a1.id && a2.id && a1.id !== a2.id, '滚动连记两条编号不同');
  const u = mm.updateRollingEntry(a1.id, '主人说周末常去江边散步');
  ok(u.ok === true, '按编号改滚动条成功');
  const txt1 = readFileSync(mm.memoryPath(), 'utf8');
  ok(txt1.includes('江边散步') && !txt1.includes('周末常去爬山'), '旧滚动条正文已换掉');
  ok(mm.updateRollingEntry('R9999', '瞎写的').ok === false, '不存在的编号拒绝改');
  mm.appendFixed('喜好与习惯', '主人喜欢喝冰可乐');
  const uf = mm.updateFixedEntry('冰可乐', '主人改喝常温可乐了');
  ok(uf.ok === true, '按片段改固定区成功');
  const txt2 = readFileSync(mm.memoryPath(), 'utf8');
  ok(txt2.includes('常温可乐') && !txt2.includes('喜欢喝冰可乐'), '固定区旧句已换掉');
  ok(mm.updateFixedEntry('根本没这句', '什么').ok === false, '片段找不到拒绝改');
  // 真多命中：再钉一条同样含「可乐」的句子，模糊片段「可乐」应命中两条被拒
  mm.appendFixed('喜好与习惯', '主人周末爱喝冰可乐配薯条');
  ok(mm.updateFixedEntry('可乐', '被误改').ok === false, '片段命中多条拒绝改（要唯一）');
  ok(mm.removeMemoryEntry({ find: '可乐' }).ok === false, '片段多命中时删除也拒绝');
  const rm = mm.removeMemoryEntry({ id: a2.id });
  ok(rm.ok === true && rm.removed === 1, '按编号删滚动条成功');
  const txt3 = readFileSync(mm.memoryPath(), 'utf8');
  ok(!txt3.includes('不吃香菜'), '删完那条不在本子里');
  ok(mm.removeMemoryEntry({ find: '配薯条' }).ok === true, '按片段删固定句成功');
  const txt4 = readFileSync(mm.memoryPath(), 'utf8');
  ok(!txt4.includes('配薯条') && txt4.includes('常温可乐'), '删对了那条，另一条还在');

  // 8) persona 注入块头 + 工具描述（直接读源码契约）
  const personaSrc = readFileSync(join(process.cwd(), 'src', 'persona.mjs'), 'utf8');
  ok(personaSrc.includes("'【工作本】'"), 'persona 注入块头已是【工作本】');
  ok(personaSrc.includes('workbook_note'), 'persona 块头提到 workbook_note');
  const toolsSrc = readFileSync(join(process.cwd(), 'src', 'tools.mjs'), 'utf8');
  ok(toolsSrc.includes("name: 'memory_fix'") && toolsSrc.includes("name: 'workbook_note'"), 'tools 注册了 memory_fix / workbook_note');
  ok(!toolsSrc.includes('写每个会话自己的【会话记忆本】'), '工具描述不再指旧的【会话记忆本】');
  const featSrc = readFileSync(join(process.cwd(), 'src', 'features.mjs'), 'utf8');
  ok(featSrc.includes("'memory_fix'") && featSrc.includes("'workbook_note'"), 'features 白名单登记两个新工具');

  // 9) 隔离无真盘污染：临时目录外不许出现 wbplan1 的清单
  ok(!existsSync(join(process.cwd(), '.state', 'plan', 'wbplan1.json')), '隔离生效：仓库 .state 没有测试清单');
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
console.log(`\ncheck-workbook: ${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);

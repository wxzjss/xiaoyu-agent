import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 空壳会话守卫（2026-11-18）
 *
 * 【主人要求】「新建会话后，除了开场白，该会话里智能体与用户都没发过消息，
 *   那么当用户切换到其他会话时自动删除那个新建的会话」
 *
 * 这条钉的是**判据**，不是删除动作。删会话不可逆（虽然进回收站），
 * 一条边界判错就是「把主人真聊过的会话扔了」—— 比留一堆垃圾严重一万倍。
 * 所以每一组「永远不许删」的情形都要单独列出来打死。
 *
 * 再加两条源码护栏：server 真的在切走时调了它、新会话那条路也走同一个口。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (extra ? ' —— ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

const es = await import(pathToFileURL(path.join(ROOT, 'src', 'empty-shell.mjs')).href);

const OPENING = '（她推开窗，尾巴尖扫过桌角）主人，我在。';
const isOpening = (m) => String(m && m.content || '').trim() === OPENING;
const shell = (ms, id = 'smokeshell') => ({ id, title: '新会话', messages: ms });

console.log('一、该扔的：只有开场白（或连开场白都没有）');
{
  const onlyOpening = shell([{ role: 'system', content: 'sys' }, { role: 'assistant', content: OPENING }]);
  ok(es.judgeEmptyShell(onlyOpening, { isOpening }).drop === true, '只有一句开场白 → 扔');

  const nothing = shell([{ role: 'system', content: 'sys' }]);
  ok(es.judgeEmptyShell(nothing, { isOpening }).drop === true, '连开场白都没有（那张卡没填）→ 扔');

  const emptyArr = shell([]);
  ok(es.judgeEmptyShell(emptyArr, { isOpening }).drop === true, '一条消息都没有 → 扔');
}

console.log('\n二、永远不许删的情形（每条都要单独打死）');
{
  const saidSomething = shell([
    { role: 'assistant', content: OPENING },
    { role: 'user', content: '帮我看下这个' },
  ]);
  ok(es.judgeEmptyShell(saidSomething, { isOpening }).drop === false, '主人说过一句话 → 留下');

  const onlyContext = shell([
    { role: 'assistant', content: OPENING },
    { role: 'user', content: '每轮重算的上下文', context: true },
    { role: 'user', content: '程序代递的系统消息', _sysNote: true },
  ]);
  ok(es.judgeEmptyShell(onlyContext, { isOpening }).drop === true,
    'context / _sysNote 不算「主人说过话」（仍算空壳）');

  const sheTalked = shell([
    { role: 'assistant', content: OPENING },
    { role: 'assistant', content: '我查了一下，那个文件不存在。' },
  ]);
  ok(es.judgeEmptyShell(sheTalked, { isOpening }).drop === false, '她说过开场白以外的话 → 留下');

  const sheWorked = shell([
    { role: 'assistant', content: OPENING },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1' }] },
    { role: 'tool', content: 'ok' },
  ]);
  ok(es.judgeEmptyShell(sheWorked, { isOpening }).drop === false, '她干过活（有工具调用）→ 留下');

  const running = shell([{ role: 'assistant', content: OPENING }]);
  ok(es.judgeEmptyShell(running, { isOpening, running: true }).drop === false, '正在跑 → 留下');
  ok(es.judgeEmptyShell(running, { isOpening, pinned: true }).drop === false, '主人置顶了 → 留下');
  ok(es.judgeEmptyShell(running, { isOpening, hasDraft: true }).drop === false, '还有活着的草稿（开过头）→ 留下');

  ok(es.judgeEmptyShell(null, {}).drop === false, '没有会话对象 → 不删（安全兜底）');
  ok(es.judgeEmptyShell({ id: '' }, {}).drop === false, '没有 id → 不删');
}

console.log('\n三、why 要说人话（出事时日志能看懂）');
{
  const r = es.judgeEmptyShell(shell([{ role: 'assistant', content: OPENING }]), { isOpening });
  ok(typeof r.why === 'string' && r.why.length > 0, '判定结果带理由');
  const keep = es.judgeEmptyShell(shell([{ role: 'user', content: '别删我' }]), { isOpening });
  ok(/主人说过话/.test(keep.why), '留下的理由点明「主人说过话」', keep.why);
}

console.log('\n四、源码护栏');
{
  const srv = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  ok(/judgeEmptyShell/.test(srv), 'server 用的是这份纯判据');
  const iSel = srv.indexOf("url.pathname === '/api/sessions/select'");
  const seg = srv.slice(iSel, iSel + 2600);
  ok(/dropIfEmptyShell\(id\)/.test(seg), '切会话（select）那条路真调了它');
  /* 顺序是命门：必须先判「上一个是谁」，再 setLastSessionId 覆盖掉线索。
     只看**代码**、不看注释 —— 注释里也写着 setLastSessionId，光比 indexOf 会误判。 */
  const codeOnly = seg.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
  ok(codeOnly.indexOf('dropIfEmptyShell(id)') >= 0
    && codeOnly.indexOf('dropIfEmptyShell(id)') < codeOnly.indexOf('setLastSessionId(id)'),
    '先扔空壳、再记「当前是哪个」—— 顺序反了就永远认不出该扔谁');
  ok(/return json\(res, 200, \{ session: publicSession\(session\).*dropped/.test(seg),
    'select 把「刚扔了哪个」回给前端（列表才能跟着刷）');
  /* 新建会话走的是 makeSession —— 那条路也必须过同一个口 */
  const iMake = srv.indexOf('function makeSession(payload = {}, opts = {})');
  const segMake = srv.slice(iMake, iMake + 4000);
  ok(iMake > 0 && /dropIfEmptyShell\(id\)/.test(segMake), '新建会话也算「切走」，走同一个口');
  const ui = fs.readFileSync(path.join(ROOT, 'public', 'ui', 'chat.js'), 'utf8');
  ok(/if \(r && r\.dropped\)/.test(ui) && /refreshSessions/.test(ui),
    '前端收到 dropped 会重读列表（左栏那个空壳才会消失）');
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
process.exit(fail ? 1 : 0);
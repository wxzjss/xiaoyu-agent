/**
 * 严检：清单全部打勾之后，续上/重启那几条提示里不许再出现「还剩 N 步」「从没打勾那步接着干」。
 *
 * 【为什么要这一条】
 * 2026-11-16 主人：活早就做完了，我在那儿墨迹怀疑自己没做完两个小时。
 * 根因是四条提示都在照念断点那刻的快照（resume.json 的 openSteps）：
 *   ① liveOpenSteps 里 steps.length 判真假 → 清单清空就掉回快照兜底
 *   ② 每轮开头那句无条件的「根据清单上未完成的内容决定干什么」
 *   ③ 续跑提示末尾「【重启续上·第一条】请先整理清单…」
 *   ④ 重启唤醒末尾「直接从没打勾那步接着干」
 * 清单全 done 时这四条都必须变成「已经做完了，别翻旧账」。
 *
 * 这个脚本真跑函数，不靠 grep 猜。
 */

import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fails.push(name + (detail ? ' —— ' + detail : '')); console.log('  FAIL ' + name + (detail ? ' —— ' + detail : '')); }
}

const SRC = 'D:/小鱼Agent/src/server.mjs';
const text = readFileSync(SRC, 'utf8');

console.log('\n=== 第一组：源码结构（三条提示都必须按实时清单分流） ===');

/* ① liveOpenSteps 不许再用 steps.length 当门槛 */
const mFn = text.match(/function liveOpenSteps\([\s\S]{0,1400}?\n\}/);
ok('liveOpenSteps 存在', !!mFn);
if (mFn) {
  ok('liveOpenSteps 不再用 steps.length 判真假', !/if \(steps && steps\.length\)/.test(mFn[0]),
    '这行是「清单清空就掉回快照」的根子');
  ok('liveOpenSteps 改成 if (steps)', /if \(steps\) \{/.test(mFn[0]));
}

/* ② 每轮开头那句：2026-11-22 主人要求整段删掉了
 *
 * 原来这条钉的是「必须按实时清单分三种说法」。主人后来说：
 * 「把我发送消息（非插话消息）后显示的关于列清单的系统提示内容删掉」——
 * 所以现在反过来钉：开场提示里不许再有清单分流代码。
 * 清单本身没废：底线的「做任务前必须先列清单」还在，进度块也照旧带清单。 */
ok('开场提示里不再有清单分流（_planLine 已撤）', !/let _planLine =/.test(text));
ok('开场提示里不再有「没建清单就建」那句', !/这一轮还没建清单/.test(text));
ok('开场提示里不再有「清单还剩 N 步」那句', !/清单还剩 ' \+ _openNow\.length/.test(text));
/* 底线的「必须先列清单」这条规矩必须还在（删的是提示，不是规矩）。
 *
 * 【2026-11-27 修·判据迁到规矩实际所在处】
 * 原来钉的是 src/settings.mjs 的 bottomLines —— 但主人 2026-11-22 手清了底线
 * （原话「底线剩一条是我手动清的」），那几条工作规矩搬进了 persona.mjs 的
 * OWNER_RULES_BLOCK（无条件注入、改不掉）。钉在一处已经不该有它的文件上，
 * 等于把「规矩还在」验成了「那个文件里有没有这句话」。
 * 现在直接钉规矩本体。 */
{
  const personaSrc = readFileSync(new URL('../src/persona.mjs', import.meta.url), 'utf8');
  ok('底线的「工作前必须先写好清单」没被误删（在 persona 的 OWNER_RULES_BLOCK 里）',
    /工作前：必须先写好【清单】再做/.test(personaSrc));
}

/* ③ 续跑提示末尾不许写死「请先整理清单」 */
ok('续跑提示「【重启续上·第一条】」不再写死求清单',
  !/【重启续上·第一条】请先整理清单/.test(text));

/* ④ 重启唤醒末尾不许无条件催「从没打勾那步接着干」 */
const mTail = text.match(/直接从没打勾那步接着干/);
ok('「从没打勾那步接着干」只在还有剩时才说（已被 _open.length 包住）',
  !mTail || /\? '\\\\n\\\\n（直接从没打勾那步接着干/.test(text) || /\)\s*\n?\s*\? '\\\\n\\\\n（直接从没打勾那步接着干/.test(text) || /Array\.isArray\(_open\) && _open\.length[/\s\S]{0,400}直接从没打勾那步接着干/.test(text));

console.log('\n=== 第二组：真跑 liveOpenSteps 的三种状态 ===');

/* 把 liveOpenSteps 从源码里抠出来，配两个假的依赖真跑 */
const fnSrc = mFn ? mFn[0] : '';
const runLive = (steps, snapshot) => {
  let loadPlanImpl = () => ({ steps });
  if (steps === '__THROW__') loadPlanImpl = () => { throw new Error('boom'); };
  const body = fnSrc.replace(/^function liveOpenSteps\(sessionId, snapshot\) \{/, '');
  const f = new Function('loadPlan', 'return function(sessionId, snapshot) {' + body + ';');
  return f(loadPlanImpl)('sid', snapshot);
};

const snapshotOld = [{ n: 1, text: '老账一' }, { n: 2, text: '老账二' }];

/* 状态一：清单全 done —— 快照里还留着老账，也不许念 */
const allDone = runLive(
  [{ n: 1, text: 'a', status: 'done' }, { n: 2, text: 'b', status: 'done' }, { n: 3, text: 'c', status: 'skipped' }],
  snapshotOld
);
ok('清单全 done → 返回空（快照被忽略）', Array.isArray(allDone) && allDone.length === 0,
  '实际 ' + JSON.stringify(allDone));

/* 状态二：清单被清空 —— 这是原来的漏，steps=[] 也不许掉回快照 */
const cleared = runLive([], snapshotOld);
ok('清单被清空 → 返回空（不掉回快照）', Array.isArray(cleared) && cleared.length === 0,
  '实际 ' + JSON.stringify(cleared));

/* 状态三：真还有剩 —— 只报剩下的，不报快照 */
const someLeft = runLive(
  [{ n: 1, text: 'a', status: 'done' }, { n: 2, text: 'b', status: 'pending' }, { n: 3, text: 'c', status: 'doing' }],
  snapshotOld
);
ok('还有剩 → 只报剩下那两步', someLeft.length === 2 && someLeft[0].text === 'b' && someLeft[1].text === 'c',
  '实际 ' + JSON.stringify(someLeft));

/* 状态四：真读不到清单（loadPlan 抛错）→ 才拿快照兜底 */
const thrown = runLive('__THROW__', snapshotOld);
ok('读不到清单 → 快照兜底（这是唯一该用快照的时候）',
  Array.isArray(thrown) && thrown.length === 2, '实际 ' + JSON.stringify(thrown));

console.log('\n=== 第三组：清单全 done 时，提示文案里不许出现"剩余/接着干"的催命句 ===');

/* 【2026-11-22】原来这一组是去 server.mjs 里揪 _planLine 的三分支文案。
 * 主人要求「开场提示里关于列清单的内容删掉」之后，_planLine 整段已经不存在了，
 * 所以这里改成钉「它确实没了」，而不是假装还能读到文案。 */
ok('开场提示里的 _planLine 三分支已删除（别再回来）',
  !/_openNow\.length/.test(text));

/* 【2026-12-22 修】唤醒文案改成三支：还有剩 / 清单全打勾 / 根本没清单（中性，不能误报已完成） */
const mHasLeft = text.match(/Array\.isArray\(_open\) && _open\.length\)\s*\?\s*'([^']*)'/);
const mDoneNeutral = text.match(/\.allDone\s*\?\s*'([^']*)'\s*:\s*'([^']*)'/);
ok('重启唤醒文案分了「有剩 / 全完成 / 没清单」三支', !!mHasLeft && !!mDoneNeutral);
if (mHasLeft && mDoneNeutral) {
  const leftMsg = mHasLeft[1];
  const noLeftMsg = mDoneNeutral[1];
  const nullPlanMsg = mDoneNeutral[2];
  ok('有剩那支催「接着干」', /接着干/.test(leftMsg), leftMsg);
  ok('全完成那支明说「全部打勾做完」', /全部打勾做完/.test(noLeftMsg), noLeftMsg);
  ok('全完成那支不催「接着干」', !/接着干/.test(noLeftMsg), noLeftMsg);
  ok('没清单那支不误报「已经全部打勾做完」', !/全部打勾做完/.test(nullPlanMsg), nullPlanMsg);
  ok('没清单那支提醒别据此以为活已干完', /这不代表活已经干完|别据此以为活已干完/.test(nullPlanMsg), nullPlanMsg);
}

console.log('\n────────────────────────────');
if (fails.length) {
  console.log('FAIL ' + fails.length + ' 条，PASS ' + pass + ' 条');
  for (const f of fails) console.log('  · ' + f);
  process.exit(1);
}
console.log('全部通过：PASS ' + pass + ' 条，FAIL 0 条');

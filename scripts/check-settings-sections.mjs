#!/usr/bin/env node
/**
 * 守卫：设置页那两列，**不许因为重排弄丢块 / 弄坏结构**。
 *
 * 【这条钉的现场（2026-12-06）】
 *
 * 主人要求把设置页改成：
 *   左：智能体 → 数据备份 → 更新 → 系统通知 → 手机连接
 *   右：底线 → 语音引擎 → 背景音乐 → 本地文本归档
 * 我用脚本按 legend 抓块重排，中途踩了两个坑，两次都是"看起来全对"：
 *
 *   坑一：只搬 <fieldset>…</fieldset>，把夹在块之间的注释全丢了
 *        （实测丢 5 条，全是带主人决策历史的：「为什么删【花费与用量】」
 *          「为什么删【外观】」「【安全词】为什么只留 hidden 桩」）。
 *        注释丢了不是少几行字 —— 是下次有人想加回【外观】时，
 *        完全不知道当年为什么删。
 *
 *   坑二：拼接收尾少写一个 </div>。那一版 fieldset 数、注释数、块内容
 *        **全部自检通过**，但 dlgFoot 的嵌套深度从 1 变成 2 ——
 *        页面上表现为底部「保存」条被塞进内容区。
 *        「块内容没变」不等于「结构没坏」，容器层必须单独配平。
 *
 * 所以这里守五件事，**一概不锁顺序**（顺序是主人的审美，随时会改）：
 *   ① 该有的分区一个不少（丢了某个 fieldset = 用户找不到那项设置）
 *   ② fieldset 与 div 开闭配平（结构没被切坏）
 *   ③ 每列至少有一块，且没有块同时出现在两列（重排最容易出的错）
 *   ④ hidden 桩还在（【安全词】【本地文本归档】的 input id 被脚本引用，
 *      块没了脚本 getElementById 拿到 null，功能静默失效）
 *   ⑤ 块间那几条「决策注释」一条不丢（坑一的另一半：注释里写的是
 *      「当年为什么删掉某项」，丢了不是少几行字，是下次没人知道为什么删）
 *
 * 用法：node scripts/check-settings-sections.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
};

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')
  .replace(/\r\n/g, '\n');

const dlgPos = html.indexOf('<dialog id="settingsDlg">');
ok(dlgPos > 0, '找到设置弹窗 #settingsDlg');
const dlgEnd = html.indexOf('</dialog>', dlgPos);
const dlg = html.slice(dlgPos, dlgEnd);

const bodyStart = dlg.indexOf('<div class="dlgBody">');
const footStart = dlg.indexOf('<div class="dlgFoot">', bodyStart);
ok(bodyStart >= 0 && footStart > bodyStart, '找得到 dlgBody 与 dlgFoot 的边界');
const body = dlg.slice(bodyStart, footStart);

/* ── ① 分区清单：这些是主人现在页面上应该看到的 ──
 * 只列"必须存在"，不列顺序。将来主人删掉某块，改这一行就行。 */
const REQUIRED = ['智能体', '数据备份', '更新', '系统通知', '手机连接',
  '底线', '语音引擎', '背景音乐', '本地文本归档'];

const legends = [];
{
  const re = /<legend>([^<]*)<\/legend>/g;
  let m;
  while ((m = re.exec(body)) !== null) legends.push(m[1].trim());
}
const missing = REQUIRED.filter((x) => !legends.includes(x));
ok(missing.length === 0,
  '该有的分区一块不少（共 ' + REQUIRED.length + ' 块）',
  '缺了：' + missing.join('、') + ' —— 用户在设置页找不到那一项了');
ok(new Set(legends).size === legends.length,
  '没有重名的分区（重名两块会让人分不清哪块是哪个）',
  '重复的：' + legends.filter((x, i) => legends.indexOf(x) !== i).join('、'));

/* ── ② 结构配平 ──
 * 这是坑二的教训：块内容全对、数量全对，但少一个闭合，整个内容区就套错了。 */
{
  const fsOpen = (body.match(/<fieldset\b/g) || []).length;
  const fsClose = (body.match(/<\/fieldset>/g) || []).length;
  ok(fsOpen === fsClose, 'fieldset 开闭配平（' + fsOpen + '/' + fsClose + '）',
    '开 ' + fsOpen + ' 个、闭 ' + fsClose + ' 个 —— 有块没闭合');

  /* div 要看整个 dialog：dlgBody 自己那个 div 的闭合在 body 切片之后 */
  const dOpen = (dlg.match(/<div\b/g) || []).length;
  const dClose = (dlg.match(/<\/div>/g) || []).length;
  ok(dOpen === dClose, '设置弹窗内 div 开闭配平（' + dOpen + '/' + dClose + '）',
    '开 ' + dOpen + ' 个、闭 ' + dClose + ' 个 —— 上一版就是这里少一个，' +
    '把底部「保存」条挤进了内容区');

  /* dlgFoot 必须在 dlgBody 外面（它是兄弟，不是孩子） */
  const footInBody = /<div class="dlgFoot">/.test(body);
  ok(!footInBody, 'dlgFoot 在 dlgBody 外面（没被误套进内容区）',
    'dlgFoot 跑进 dlgBody 里了 —— 保存条会被当成内容的一部分滚走');
}

/* ── ③ 两列结构 ── */
const cols = [];
{
  const markers = [];
  const re = /<div class="setCol">/g;
  let m;
  while ((m = re.exec(body)) !== null) markers.push(m.index);
  if (markers.length !== 2) {
    ok(false, '正好两列（实际 ' + markers.length + ' 列）');
  } else {
    ok(true, '正好两列');
    const seg1 = body.slice(markers[0], markers[1]);
    const seg2 = body.slice(markers[1]);
    for (const [i, seg] of [seg1, seg2].entries()) {
      const n = (seg.match(/<fieldset\b/g) || []).length;
      ok(n > 0, '第 ' + (i + 1) + ' 列有分区（' + n + ' 块）', '这一列是空的');
      const names = [...seg.matchAll(/<legend>([^<]*)<\/legend>/g)].map((x) => x[1].trim());
      cols.push(names);
    }
    /* 没有块同时出现在两列 */
    const dup = cols[0].filter((x) => cols[1].includes(x));
    ok(dup.length === 0, '没有同一块被放进两列（重排最容易出的错）', '两列都有：' + dup.join('、'));
  }
}

/* ── ④ hidden 桩还在 ──
 * 【安全词】/【本地文本归档】是 hidden 的，看不见，所以最容易在重排时被顺手删掉；
 * 但脚本还引用它们的 input id，删了就是 getElementById → null → 功能静默失效。 */
{
  const stubs = [
    { id: 'archiveWorkPanel', inner: ['archiveWorkTitle', 'archiveWorkText'], name: '本地文本归档' },
    { id: 'safeWords', inner: ['safeWords'], name: '安全词' },
  ];
  for (const s of stubs) {
    const hasFs = new RegExp('<fieldset\\b[^>]*\\bid="' + s.id + '"').test(body) ||
      new RegExp('\\bid="' + s.id + '"').test(body);
    const innerOk = s.inner.every((x) => new RegExp('\\bid="' + x + '"').test(body));
    ok(innerOk, s.name + ' 的输入框还在（hidden 桩没被重排顺手删掉）',
      '找不到 id="' + s.inner.filter((x) => !new RegExp('\\bid="' + x + '"').test(body)).join('" / "') +
      '" —— 设置脚本 getElementById 会拿到 null，静默失效');
    if (s.id === 'archiveWorkPanel') {
      ok(hasFs, '本地文本归档那一块本身还在（含 id）', '块没了，只有零散的 input');
    }
  }
}

/* ── ⑤ 块间的「决策注释」一条不丢 ──
 * 坑一的另一半：搬运 fieldset 时把这些注释整片丢了（实测丢 5 条）。
 * 这几条注释不是装饰，写的是「当年为什么删掉某项」——「花费与用量」「记账用什么钱」
 * 「外观」「安全词」都是主人钦点删的。注释没了，下次有人想把【外观】加回来时，
 * 完全不知道当年为什么删，会重犯一遍。
 *
 * 判据刻意写得宽松：只要求「关键词 + 附近有个删字」，不锁整句。
 * 锁整句等于禁止后人补注（MEMORY 第 11 条：守语义不守字面）。
 * 而且只在注释文本里找 —— 关键词在正文/legend 里出现不算数，
 * 否则「注释被删但字段名还在」会假绿。 */
{
  const notes = [...dlg.matchAll(/<!--([\s\S]*?)-->/g)]
    .map((m) => m[1].replace(/\s+/g, ' ').trim());
  const notesText = notes.join('\n');
  const DECISIONS = [
    { name: '【花费与用量】为什么删', re: /花费与用量[\s\S]{0,20}(?:删|移除|去掉|下架|不再)/ },
    { name: '【记账用什么钱】为什么删', re: /记账用什么钱[\s\S]{0,20}(?:删|移除|去掉|下架|不再)/ },
    { name: '【外观】分区为什么删', re: /外观[\s\S]{0,20}(?:删|移除|去掉|下架|不再)/ },
    { name: '【安全词】为什么只留 hidden 桩', re: /(?:删安全词|安全词[\s\S]{0,24}(?:删|移除|去掉|下架|不再|拒绝))/ },
  ];
  const lost = DECISIONS.filter((d) => !d.re.test(notesText)).map((d) => d.name);
  ok(lost.length === 0,
    '块间的决策注释一条没丢（共 ' + DECISIONS.length + ' 条）',
    '丢了：' + lost.join('、') + ' —— 注释里是主人当年为什么删的决定，' +
    '丢了下次有人想加回来时完全不知道原因');
}

console.log('\n────────────');
console.log((fail === 0 ? '全部通过：' : '有失败：') + pass + ' 过 / ' + fail + ' 挂');
console.log('当前 Layout（仅供核对，不作为断言）：');
if (cols.length === 2) {
  console.log('  左列：' + cols[0].join(' → '));
  console.log('  右列：' + cols[1].join(' → '));
}
process.exit(fail === 0 ? 0 : 1);
#!/usr/bin/env node
/**
 * 守卫：设置页那两列，**不许因为重排弄丢块 / 弄坏结构**。
 *
 * 【这条钉的现场（2026-12-06）】
 *
 * 主人要求把设置页改成：
 *   左：数据备份 → 更新 → 系统通知 → 手机连接（2026-12-22 起删掉【智能体】）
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
 * 另有两处前置/口径，漏了会把下面全带偏：
 *   · 切片合法性：`<dialog id="settingsDlg">` 的闭合必须存在，且切片里不许出现
 *     第二个 `<dialog>`（自己少一个闭合时会一路切到下一个弹窗，所有"区间内"判据全错）
 *   · 计数一律剥掉 HTML 注释：注释里写个 `<div`/`<legend>` 示例不该影响结构判据
 *     （索引切片仍用原文，否则 slice 会错位）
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
/* 【必须断言，否则切片会悄悄截错】`html.slice(pos, -1)` 不会报错，
 * 只会切到倒数第二个字符 —— 于是 dlg 变成「设置弹窗到文件末尾」，
 * 下面所有「区间内」的判据全都在看错的区间：注释断言会把全页注释算进去（假绿），
 * div 计数会变成几千个而不平（红是红了，但报的原因完全是误导）。
 * 【dlgPos 也要一起判】dlgPos = -1 时 `dlgEnd > dlgPos` 反而成立（任何数 > -1），
 * 这条会报绿；真正的拦截得靠下面「1 个 <dialog>」那条。一条判据管两件事更省心。 */
const sliceOk = dlgPos > 0 && dlgEnd > dlgPos;
ok(sliceOk, '设置弹窗切片区间合法（找得到开标签和闭合 </dialog>）',
  '</dialog> 找不到、或在弹窗之前 —— 下面所有区间判据都不可信');
const dlg = sliceOk ? html.slice(dlgPos, dlgEnd) : '';
/* 更实际的一种越界：设置弹窗少一个 </dialog> 时，indexOf 会一路找到**下一个**
 * 弹窗的闭合 → dlg 里就含第二个 <dialog>。这时上面那条仍是绿的，
 * 但下面所有判据都在看一段跨了两个弹窗的区间。
 * 【注意要数「1 个」不是「0 个」】切片本身从 `<dialog id="settingsDlg">` 开始，
 * 第一版写成 `!/<dialog\b/` —— 直接匹配到自己，基线就假红。 */
const dlgTags = (dlg.match(/<dialog\b/g) || []).length;
ok(dlgTags === 1, '切片没越界到别的弹窗（里面只有 1 个 <dialog>，实际 ' + dlgTags + '）',
  '切片里出现了第二个 <dialog> —— 说明设置弹窗自己的 </dialog> 少了或被挪走，' +
  '下面查的分区/配平/注释都不可信');

const bodyStart = dlg.indexOf('<div class="dlgBody">');
const footStart = dlg.indexOf('<div class="dlgFoot">', bodyStart);
ok(bodyStart >= 0 && footStart > bodyStart, '找得到 dlgBody 与 dlgFoot 的边界');
const body = bodyStart >= 0 && footStart > bodyStart ? dlg.slice(bodyStart, footStart) : '';

/* 【剥注释再数标签】注释里写 `<div` 会把配平数算歪（当前没有，但一道"看结构"的
 * 门禁不该怕有人在注释里写示例）。索引切片仍用带注释的原文，计数一律用剥注释的版本。 */
const dlgNC = dlg.replace(/<!--[\s\S]*?-->/g, '');
const bodyNC = body.replace(/<!--[\s\S]*?-->/g, '');

/* ── ① 分区清单：这些是主人现在页面上应该看到的 ──
 * 只列"必须存在"，不列顺序。将来主人删掉某块，改这一行就行。 */
const REQUIRED = ['数据备份', '更新', '系统通知', '手机连接',
  '底线', '语音引擎', '背景音乐', '本地文本归档'];

const legends = [];
{
  const re = /<legend>([^<]*)<\/legend>/g;
  let m;
  /* 用 bodyNC：注释里写一个 `<legend>xx</legend>` 示例就能骗过"分区不少" */
  while ((m = re.exec(bodyNC)) !== null) legends.push(m[1].trim());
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
  const fsOpen = (bodyNC.match(/<fieldset\b/g) || []).length;
  const fsClose = (bodyNC.match(/<\/fieldset>/g) || []).length;
  ok(fsOpen === fsClose, 'fieldset 开闭配平（' + fsOpen + '/' + fsClose + '）',
    '开 ' + fsOpen + ' 个、闭 ' + fsClose + ' 个 —— 有块没闭合');

  /* div 要看整个 dialog：dlgBody 自己那个 div 的闭合在 body 切片之后 */
  const dOpen = (dlgNC.match(/<div\b/g) || []).length;
  const dClose = (dlgNC.match(/<\/div>/g) || []).length;
  ok(dOpen === dClose, '设置弹窗内 div 开闭配平（' + dOpen + '/' + dClose + '）',
    '开 ' + dOpen + ' 个、闭 ' + dClose + ' 个 —— 上一版就是这里少一个，' +
    '把底部「保存」条挤进了内容区');

  /* 【dlgFoot 必须是 dlgBody 的兄弟：它出现之前 div 深度必须已经归零】
   * 上一版写的是 `/<div class="dlgFoot">/.test(body)` —— **恒真**。
   * body 的定义就是 dlg.slice(bodyStart, footStart)，本来就不含 dlgFoot，
   * 所以那条断言永远绿、从来没守过任何东西（MEMORY 第 14 条：绿不等于守住了）。
   * 现在改成数深度：少一个 </div> 时深度会变成 1，症状正好是"保存条被塞进内容区"。 */
  const footIdx = dlgNC.indexOf('<div class="dlgFoot">');
  const segBeforeFoot = footIdx > 0 ? dlgNC.slice(0, footIdx) : '';
  const depthBeforeFoot =
    (segBeforeFoot.match(/<div\b/g) || []).length - (segBeforeFoot.match(/<\/div>/g) || []).length;
  ok(footIdx > 0 && depthBeforeFoot === 0,
    'dlgFoot 是 dlgBody 的兄弟（出现前 div 深度已归零，实际 ' + depthBeforeFoot + '）',
    '深度 ' + depthBeforeFoot + ' ≠ 0 —— 保存条被套进了内容区（少一个 </div> 的典型症状）');
}

/* ── ③ 两列结构 ── */
const cols = [];
{
  const markers = [];
  const re = /<div class="setCol">/g;
  let m;
  /* 这里必须用**带注释的 body**：markers 的 index 要拿去 slice body，
   * 换成去掉注释的版本，索引就跟原文错位了。 */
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
    /* 同样用 bodyNC：注释里描述「这里原来有 id="safeWords"」不能算它还在 */
    const hasFs = new RegExp('<fieldset\\b[^>]*\\bid="' + s.id + '"').test(bodyNC) ||
      new RegExp('\\bid="' + s.id + '"').test(bodyNC);
    const innerOk = s.inner.every((x) => new RegExp('\\bid="' + x + '"').test(bodyNC));
    ok(innerOk, s.name + ' 的输入框还在（hidden 桩没被重排顺手删掉）',
      '找不到 id="' + s.inner.filter((x) => !new RegExp('\\bid="' + x + '"').test(bodyNC)).join('" / "') +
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
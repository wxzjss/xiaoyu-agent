#!/usr/bin/env node
/**
 * check-live-text-not-cut.mjs — 【正文不许被工具调用吃掉】
 *
 * 主人报：「小鱼Agent 发消息还是会被工具调用显示截断」。
 *
 * 先分清楚两种「截断」，别搞混：
 *   · **落盘的**截断 —— 文件里那一段正文本身就少了尾巴。我核过 9 个真实会话
 *     （smvlz6icxqonx 1382 条 / 358 段正文 / 290 条工具轮带正文），一条都没少。
 *   · **直播的**截断 —— 屏幕上边流边显示，工具卡一插进来，后面那截正文不再往
 *     原来那个气泡里长，甚至整段不显示；可刷新之后又是完整的。
 *     主人看到的是这一种。
 *
 * 所以要验的是 `appendLiveItem` 这条合并路：正文 → 工具卡 → 正文 这样夹心的时候，
 * **两段正文都必须还在，而且不许被拼成一段**（拼成一段就说明工具卡被当成透明，
 * 屏幕上会变成「她说完工具卡又说话」糊成一坨，这正是主人 11-26 报过的另一个形态）。
 *
 * 用测试出口直接喂事件序列，不起服务、不花钱 —— 因为要验的是纯合并逻辑。
 * 每一组都逐字比对：**喂进去的字数 == 拼回来的字数**，一个字都不许丢。
 *
 * 跑法：node scripts/check-live-text-not-cut.mjs
 */
import { __appendLiveItemForTest as feed } from '../src/server.mjs';

let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log('  [ok] ' + label); }
  else { fail += 1; console.log('  [FAIL] ' + label + (extra ? '  -> ' + extra : '')); }
};

const texts = (items) => items.filter((x) => x && x.k === 'text').map((x) => x.t);
const allText = (items) => texts(items).join('');
const kinds = (items) => items.map((x) => x.k);

/* ══════════════════════════════════════════════════════════════════
 * 一：最普通的夹心 —— 正文 A → 工具卡 → 正文 B
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n一、正文 → 工具 → 正文：两段都要在，不许吞第二段');
{
  const items = [];
  feed(items, { type: 'text', text: '我这就去查一下' });
  feed(items, { type: 'tool_start', id: 't1', name: 'web_search', args: '{}' });
  feed(items, { type: 'tool_end', id: 't1', ok: true, result: '搜到 3 条' });
  feed(items, { type: 'text', text: '查到了，有 3 条相关结果' });

  ok(texts(items).length === 2, '画成了两段正文（工具卡是真分段线）', JSON.stringify(kinds(items)));
  ok(allText(items) === '我这就去查一下查到了，有 3 条相关结果',
    '两段正文一个字都没丢', JSON.stringify(allText(items)));
  ok(items.some((x) => x.k === 'tool'), '工具卡还在清单里', JSON.stringify(kinds(items)));
}

/* ══════════════════════════════════════════════════════════════════
 * 二：长正文被工具卡切成很多段（主人的真实形态：一轮里十几次工具）
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n二、一轮里夹十几次工具：每一段正文都必须留下来');
{
  const items = [];
  const want = [];
  for (let i = 0; i < 12; i++) {
    const seg = '第' + i + '段正文。';
    want.push(seg);
    feed(items, { type: 'text', text: seg });
    feed(items, { type: 'tool_start', id: 't' + i, name: 'run_command', args: '{}' });
    feed(items, { type: 'tool_end', id: 't' + i, ok: true, result: 'ok' });
  }
  const got = allText(items);
  ok(texts(items).length === 12, '12 段正文一段不少', '实际 ' + texts(items).length + ' 段');
  ok(got === want.join(''), '拼起来跟原样一模一样（顺序也没乱）',
    got.length + ' 字 / 应为 ' + want.join('').length + ' 字');
  ok(items.filter((x) => x.k === 'tool').length === 12, '12 张工具卡都在',
    String(items.filter((x) => x.k === 'tool').length));
}

/* ══════════════════════════════════════════════════════════════════
 * 三：工具卡之间夹着思考块 —— 思考透明，正文该并回上一段
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n三、正文 → 思考 → 正文（中间没工具卡）：应并成一段，不许劈开');
{
  const items = [];
  feed(items, { type: 'text', text: '我想说的是' });
  feed(items, { type: 'reasoning', text: '这里想了一下' });
  feed(items, { type: 'text', text: '这句话的重点。' });
  ok(texts(items).length === 1, '并成了一段（思考是透明的）', JSON.stringify(kinds(items)));
  ok(allText(items) === '我想说的是这句话的重点。', '文字一个不差', JSON.stringify(allText(items)));
}

/* ══════════════════════════════════════════════════════════════════
 * 四：轮末 done 之后，下一轮的正文不许接到上一轮尾巴上
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n四、上一轮收尾 → 下一轮开口：不许粘成一段');
{
  const items = [];
  feed(items, { type: 'text', text: '上一轮最后一句' });
  feed(items, { type: 'done' });
  feed(items, { type: 'text', text: '新一轮第一句' });
  ok(texts(items).length === 2, '断成了两段（跨轮不粘）', JSON.stringify(kinds(items)));
  ok(allText(items) === '上一轮最后一句新一轮第一句', '两轮的字都在', JSON.stringify(allText(items)));
}

/* ══════════════════════════════════════════════════════════════════
 * 五：收尾前还夹了思考 —— done 也要钉在最近那条正文上（跨轮不粘的另一种）
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n五、正文 → 思考 → done → 下一轮正文：仍不许粘');
{
  const items = [];
  feed(items, { type: 'text', text: '收尾这句' });
  feed(items, { type: 'reasoning', text: '还想了一下要不要补充' });
  feed(items, { type: 'done' });
  feed(items, { type: 'text', text: '下轮开口' });
  ok(texts(items).length === 2, '断成两段（done 往后找到了那条正文并封口）',
    JSON.stringify(kinds(items)));
  ok(allText(items) === '收尾这句下轮开口', '文字齐', JSON.stringify(allText(items)));
}

/* ══════════════════════════════════════════════════════════════════
 * 六：被打断（aborted）之后续写 —— 半句不许被劈成两个气泡
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n六、被打断后接着写：那半句应该还能续上');
{
  const items = [];
  feed(items, { type: 'text', text: '这句话说到一半' });
  feed(items, { type: 'aborted' });
  feed(items, { type: 'text', text: '，接着说完。' });
  /* 被打断时最后一条就是正文 → 按代码注释里的规则要封口（另起一段）。
   * 这里断言的是「两段都在、字不丢」，不硬性要求并成一段 ——
   * 封不封口是产品取舍（续写 vs 另起），只要不丢字就没错。 */
  ok(allText(items) === '这句话说到一半，接着说完。', '不管分几段，字一个不丢',
    JSON.stringify(texts(items)));
  ok(texts(items).length >= 1 && texts(items).length <= 2, '段数在合理范围（1~2）',
    '实际 ' + texts(items).length + ' 段');
}

/* ══════════════════════════════════════════════════════════════════
 * 七：空 text 不许建空气泡（老规矩 A6）
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n七、空正文不许建空气泡');
{
  const items = [];
  feed(items, { type: 'text', text: '' });
  feed(items, { type: 'tool_start', id: 'x', name: 'read_file', args: '{}' });
  ok(texts(items).length === 0, '没建空正文条目', JSON.stringify(kinds(items)));
  ok(items.length === 1 && items[0].k === 'tool', '只有那张工具卡',
    JSON.stringify(kinds(items)));
}

/* ══════════════════════════════════════════════════════════════════
 * 八：正文里有 tool 字样但不该被当成工具（防误判）
 * ══════════════════════════════════════════════════════════════════ */
console.log('\n八、正文里提到工具名，不许被当成工具卡而断开');
{
  const items = [];
  feed(items, { type: 'text', text: '我要用 run_command 跑一下' });
  feed(items, { type: 'text', text: '，然后再看结果。' });
  ok(texts(items).length === 1, '并成一段（没被文字内容骗到）', JSON.stringify(kinds(items)));
  ok(allText(items) === '我要用 run_command 跑一下，然后再看结果。', '文字齐');
}

console.log('\n── 正文被工具调用截断（直播合并）：' + pass + '/' + (pass + fail) + (fail ? ' 有失败' : ' 全过') + '──');
process.exit(fail ? 1 : 0);
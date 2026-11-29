#!/usr/bin/env node
/**
 * check-merged-keeps-user-msg.mjs — 【主人那条消息不许被「工具调用」挤掉】
 *
 * 主人报：「小鱼Agent 发消息还是会被工具调用显示截断」。
 *
 * 「发消息」在主人嘴里指的是**他自己刚发的那句**。他按发送 → 屏幕上该立刻有他这句 →
 * 她回话时插工具卡 → 这句话必须一直在，不能被她那堆工具卡挤下去、也不能变两遍。
 *
 * 这条链路上有三处判据会**故意**把「乐观气泡（pend）」挡掉，每一处都有历史理由：
 *   · `_liveEnded`（live.running === false）：历史已全量接管，pend 再画就是双份；
 *   · `_pendingLanded`（已落盘且被答完）：同上；
 *   · `trimTurnsForLive` 在跑动时把历史尾部裁掉交给直播 —— 裁过头就把主人那句剪了。
 *
 * 三处都是「为了不双份」而设的闸，可**闸设歪了就是「消息没了」**。所以这条门禁
 * 把「同一句话的四种时刻」逐一钉住：刚发出 / 她在跑 / 收尾那一拍 / 下一轮又开口。
 * 每个时刻都断言：**那句话在屏上恰好出现一次。**
 *
 * 直接测 buildMerged（纯函数，导出过），不起服务、不花钱。
 *
 * 跑法：node scripts/check-merged-keeps-user-msg.mjs
 */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* buildMerged 依赖 window 上的几个开关和 localStorage；store.js 一被 import
 * 就会写 `window.__logStore = {...}`，所以**垫片必须在 import 之前装好**。
 * 用动态 import，静态 import 会被提前提升，垫片装不上（这个坑我刚踩过）。 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.window = globalThis.window || {};
globalThis.window.__xyToolVisible = () => true;
globalThis.localStorage = globalThis.localStorage || {
  getItem: () => null, setItem: () => {}, removeItem: () => {},
};
globalThis.document = globalThis.document || {
  addEventListener: () => {}, getElementById: () => null,
  querySelectorAll: () => [], querySelector: () => null, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }),
};
const { buildMerged } = await import(pathToFileURL(path.join(ROOT, 'src-ui/items.js')).href);

let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log('  [ok] ' + label); }
  else { fail += 1; console.log('  [FAIL] ' + label + (extra ? '  -> ' + extra : '')); }
};

/* buildMerged 依赖 window 上的几个开关；给它一份最小垫片。 */
globalThis.window = globalThis.window || {};
globalThis.window.__xyToolVisible = () => true;
globalThis.window.__xyToolHoldDeadline = () => 0;
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem: () => {} };

const MSG = '帮我把这个报告整理一下';
const COUNT = (items, txt) => items.filter((it) => {
  const bs = Array.isArray(it.bubbles) ? it.bubbles : (it.text ? [it.text] : []);
  return bs.some((b) => String(b || '').includes(txt));
}).length;

/* 【测试数据的形状必须跟真实落盘一致】
 * 第一版我只填了 `content`，结果 buildMerged 画出来的 user 条目全是空串 ——
 * 历史侧取正文用的是 **`turn.text`**（见 items.js turnToItems 的 user 分支：
 * `text: String(turn.text || '')`），`content` 是模型接口那边的字段。
 * 于是我自己造出来的「主人消息消失了」是假红 —— 数据不对，不是产品有病。
 * 教训（记忆本第 18 条）：造数据前先照真实字段来，别拿自己脑补的字段测。 */
const turn = (role, content, extra = {}) => ({
  role, text: content, content, _text: content, at: 1794400000000, ...extra,
});

console.log('\n一、刚按下发送（服务端还没回，live 还是 null）');
{
  const snap = {
    sid: 'qa1',
    turns: [turn('user', '上一句'), turn('assistant', '上一句的答')],
    live: null,
    pendingUser: [{ id: 'p1', text: MSG }],
    notes: [],
  };
  const m = buildMerged(snap);
  ok(COUNT(m.items, MSG) === 1, '主人那句立刻上屏，且只有一份',
    '出现 ' + COUNT(m.items, MSG) + ' 次');
}

console.log('\n二、她回话中，中间插了两张工具卡');
{
  const snap = {
    sid: 'qa2',
    turns: [turn('user', '上一句'), turn('assistant', '上一句的答')],
    live: {
      running: true, startedAt: 1794400000000, turnId: 'T1',
      items: [
        { k: 'text', t: '好嘞我看看' },
        { k: 'tool', id: 'a', name: 'read_file', status: 'run' },
        { k: 'text', t: '看到了' },
        { k: 'tool', id: 'b', name: 'run_command', status: 'ok' },
        { k: 'text', t: '整理好了' },
      ],
    },
    pendingUser: [{ id: 'p1', text: MSG }],
    notes: [],
  };
  const m = buildMerged(snap);
  ok(COUNT(m.items, MSG) === 1, '工具卡插进来之后，主人那句还在且只有一份',
    '出现 ' + COUNT(m.items, MSG) + ' 次');
  const tools = m.items.filter((x) => x.kind === 'tool').length;
  ok(tools === 2, '两张工具卡都在', String(tools));
  const said = m.items.filter((x) => x.kind === 'assistant').map((x) => (x.bubbles || []).join('')).join('|');
  ok(said.includes('好嘞我看看') && said.includes('看到了') && said.includes('整理好了'),
    '她那三段正文都在', said);
}

console.log('\n三、她那句已经落盘进历史了（turnId 对得上）—— 不许画两遍');
{
  const snap = {
    sid: 'qa3',
    turns: [
      turn('user', '上一句'), turn('assistant', '上一句的答'),
      turn('user', MSG, { turn: 'T2' }),
      turn('assistant', '好嘞我看看', { turn: 'T2' }),
    ],
    live: {
      running: true, startedAt: 1794400000000, turnId: 'T2',
      items: [
        { k: 'text', t: '好啦弄完了' },
      ],
    },
    pendingUser: [],
    notes: [],
  };
  const m = buildMerged(snap);
  ok(COUNT(m.items, MSG) === 1, '主人那句只有一份（历史那一份，直播没重复）',
    '出现 ' + COUNT(m.items, MSG) + ' 次');
}

console.log('\n四、收尾那一拍（running:false）—— 历史全量接管，仍只一份');
{
  const snap = {
    sid: 'qa4',
    turns: [
      turn('user', '上一句'), turn('assistant', '上一句的答'),
      turn('user', MSG, { turn: 'T3' }),
      turn('assistant', '好嘞我看看', { turn: 'T3' }),
      turn('assistant', '弄完了', { turn: 'T3' }),
    ],
    live: { running: false, startedAt: 1794400000000, turnId: 'T3', items: [] },
    pendingUser: [{ id: 'p1', text: MSG }],
    notes: [],
  };
  const m = buildMerged(snap);
  ok(COUNT(m.items, MSG) === 1, '收尾时主人那句只有一份（pend 被历史接管，没双份）',
    '出现 ' + COUNT(m.items, MSG) + ' 次');
}

console.log('\n五、同一轮里工具卡比正文还多（主人的真实形态：一轮十几次工具）');
{
  const items = [];
  for (let i = 0; i < 15; i++) {
    items.push({ k: 'text', t: '第' + i + '段' });
    items.push({ k: 'tool', id: 't' + i, name: 'run_command', status: 'ok' });
  }
  const snap = {
    sid: 'qa5',
    turns: [turn('user', '上一句'), turn('assistant', '上一句的答')],
    live: { running: true, startedAt: 1794400000000, turnId: 'T5', items },
    pendingUser: [{ id: 'p1', text: MSG }],
    notes: [],
  };
  const m = buildMerged(snap);
  ok(COUNT(m.items, MSG) === 1, '主人那句只有一份', '出现 ' + COUNT(m.items, MSG) + ' 次');
  const said = m.items.filter((x) => x.kind === 'assistant').map((x) => (x.bubbles || []).join('')).join('|');
  let seg = 0;
  for (let i = 0; i < 15; i++) if (said.includes('第' + i + '段')) seg += 1;
  ok(seg === 15, '她 15 段正文一段不少（没被工具卡吃掉）', seg + '/15');
  ok(m.items.filter((x) => x.kind === 'tool').length === 15, '15 张卡都在',
    String(m.items.filter((x) => x.kind === 'tool').length));
}

console.log('\n六、续跑轮：历史里有打断前那半截，直播只有新内容 —— 两边都不许被裁');
{
  const snap = {
    sid: 'qa6',
    turns: [
      turn('user', '上一句'), turn('assistant', '上一句的答'),
      turn('user', MSG, { turn: 'T6' }),
      turn('assistant', '被打断前说到的这半截', { turn: 'T6', ts: 1794400000000 }),
    ],
    live: {
      running: true, startedAt: 1794409999000, turnId: 'T6',
      items: [{ k: 'text', t: '续上之后接着说的' }],
    },
    pendingUser: [],
    notes: [],
  };
  const m = buildMerged(snap);
  ok(COUNT(m.items, MSG) === 1, '主人那句只有一份', '出现 ' + COUNT(m.items, MSG) + ' 次');
  const said = m.items.filter((x) => x.kind === 'assistant').map((x) => (x.bubbles || []).join('')).join('|');
  ok(said.includes('续上之后接着说的'), '续写出来的新内容在屏上', said.slice(0, 60));
  ok(said.includes('被打断前说到的这半截'), '被打断前那半截没被吞', said.slice(0, 60));
}

console.log('\n── 主人那句不被工具调用挤掉：' + pass + '/' + (pass + fail) + (fail ? ' 有失败' : ' 全过') + '──');
process.exit(fail ? 1 : 0);
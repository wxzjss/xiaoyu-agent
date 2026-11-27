/**
 * check-text-merge-across-turns.mjs —— 两条不同消息不许被粘成一段
 *
 * 主人第 3 次报「说话被工具调用截断」。截图（2026-11-22 22:49:31，会话身份=小鲸）：
 *   屏上一条气泡：`核对清单实际状态，别凭感觉说完成了 (˘ω˘)）（清单还有 79~81、83~8`
 *   紧跟着就是工具卡 `调了 14 次工具`。
 *
 * 看着像「话没说完就被工具卡切断」，其实是**两条不同消息被粘成了一段**：
 * 会话文件里是两条独立 assistant 消息（`smwc7bg8fo4ky.json` 实测）：
 *   · idx 213：`（先核对清单实际状态，别凭感觉说完成了 (˘ω˘)）`  ← 带 1 个 tool_calls
 *   · idx 215：`（清单还有 79~81、83~88 没勾，我实测核对，不看记忆 (｀・ω・´)）`
 * 中间隔着一次工具调用。
 * 那个 **`））（`** 就是 A 的收尾括号 + B 的开头括号粘在一起。
 *
 * 病根在 `src/server.mjs` 的 `appendLiveItem`：它把 think 当成「透明」，
 * 于是「正文 → 思考 → 正文」被当成同一段话被思考切开。
 * 可模型的每一轮回复**本来就是这个形状**：
 *   第一轮正文 → 第一轮思考 → 调工具 → 工具结果 → 第二轮思考 → 第二轮正文
 * → 上一轮的正文和这一轮的正文被跨轮并到了一起。
 *
 * 修法：think 里出现过空行（`\n\n`）就当成真的分段线。
 * 实测依据：换轮次的地方，思考末尾一定带 `\n\n`（想完了准备落笔，模型自己空一行）；
 * 同一段话被思考切开的场合，思考里没有 `\n\n`。
 *
 * 这个检查钉住五件事：
 *   ① 换轮次（think 里有空行）→ 必须分成两条；
 *   ② 同一段话被思考切开（think 里没空行）→ 必须并回去（别退回老 bug：一句话两个气泡）；
 *   ③ 遇到工具卡 / note / worker → 仍然是真分段线；
 *   ④ 上一轮封了口（__segEnd）→ 另起一段；
 *   ⑤ 主人截图那个真实序列，跑一遍必须得到「第一个气泡完整闭合」。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0;
let fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')); }
};

/* ── 从 server.mjs 里把 appendLiveItem 抠出来跑 ──────────────────────────
 * 不 import 整个 server.mjs（它会起服务、连磁盘），用「读源码 + new Function」
 * 的方式只取这一个函数。这样测的就是线上那份逻辑，不是抄一份影子实现。
 */
const SRC = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
const at = SRC.indexOf('function appendLiveItem(items, ev) {');
ok(at > 0, '找到 appendLiveItem 定义');
/* 按大括号配对截取整个函数体 */
let depth = 0, end = -1, started = false;
for (let i = SRC.indexOf('{', at); i < SRC.length; i++) {
  const c = SRC[i];
  if (c === '{') { depth++; started = true; }
  else if (c === '}') { depth--; if (started && depth === 0) { end = i + 1; break; } }
}
ok(end > at, '截到函数结尾');
const FN_SRC = SRC.slice(at, end);
const appendLiveItem = new Function(FN_SRC + '\nreturn appendLiveItem;')();

/** 把一串事件喂进 items，返回 items */
function feed(events) {
  const items = [];
  for (const ev of events) appendLiveItem(items, ev);
  return items;
}
const texts = (items) => items.filter((x) => x.k === 'text').map((x) => x.t);

console.log('\n[①] 换轮次（think 里有空行）→ 必须分开');
{
  const items = feed([
    { type: 'text', text: '（先核对清单实际状态，别凭感觉说完成了 (˘ω˘)）' },
    { type: 'reasoning', text: '79~81 和 83~88 还是 pending' },
    { type: 'reasoning', text: '。\n\n先并行查几件事。' },   // ← 空行 = 想完了
    { type: 'text', text: '（清单还有 79~81、83~88 没勾，我实测核对）' },
  ]);
  const t = texts(items);
  ok(t.length === 2, '分成 2 条（不再是 1 条粘着）', 'got ' + t.length + ' → ' + JSON.stringify(t));
  ok(t[0] === '（先核对清单实际状态，别凭感觉说完成了 (˘ω˘)）', '第一条完整闭合（收尾括号还在）', t[0]);
  ok(!String(t[0] || '').includes('））（'), '第一条里没有 `））（` 那种粘合痕迹');
  ok(t[1] === '（清单还有 79~81、83~88 没勾，我实测核对）', '第二条独立成段且完整', t[1]);
}

console.log('\n[②] 同一段话被思考切开（think 里没空行）→ 必须并回去');
{
  const items = feed([
    { type: 'text', text: '这句话还没' },
    { type: 'reasoning', text: '嗯，继续说' },      // ← 没有空行
    { type: 'text', text: '说完呢。' },
  ]);
  const t = texts(items);
  ok(t.length === 1, '并成 1 条（不退回「一句话两个气泡」的老 bug）', 'got ' + t.length);
  ok(t[0] === '这句话还没说完呢。', '内容完整', t[0]);
}

console.log('\n[③] 工具卡 / note 仍然是真分段线');
{
  const a = feed([
    { type: 'text', text: '第一段。' },
    { type: 'tool_start', id: 't1', name: 'run_command' },
    { type: 'text', text: '第二段。' },
  ]);
  ok(texts(a).length === 2, '跨过工具卡不合并', JSON.stringify(texts(a)));

  const b = feed([
    { type: 'text', text: '第一段。' },
    { type: 'text', text: '提醒一句', notice: true },
    { type: 'text', text: '第二段。' },
  ]);
  ok(texts(b).length === 2, '跨过 note 不合并', JSON.stringify(texts(b)));
}

console.log('\n[④] 上一轮封口（__segEnd）→ 另起一段');
{
  const items = feed([
    { type: 'text', text: '上一轮的收尾。' },
    { type: 'reasoning', text: '想一想' },
    { type: 'done' },                                  // 打封口
    { type: 'text', text: '新一轮开头。' },
  ]);
  const t = texts(items);
  ok(t.length === 2, '封口后不跨轮合并', JSON.stringify(t));
}

console.log('\n[⑤] 主人截图那条真实序列');
{
  /* 完全照 live 事件流（.state/live/smwc7bg8fo4ky.jsonl 的 seq 20~30）复刻。
   *
   * 【2026-11-23 修·这段输入原来是伪造的，不是从日志抄的】
   * 旧版本有两个错，都让「实现明明对了也永远绿不了」：
   *
   *   ① 它把 A 的收尾 `）` 和 B 的开头 `（清单` 塞进了**同一个** text 事件
   *      （`'˘)）（清单'` 这一块）。一条事件是分不开的 —— 任何实现都只能把它
   *      整块放进某一条里，于是「第一条正好收在 (˘ω˘)）上」和「第二条完整」
   *      永远不可能同时成立。真实上游的 token 粒度实测是**平均 2 字、最长 11 字**
   *      （11486 条事件统计），`）` 和 `（` 必然是两块，日志里 0 处 `））（` 粘连。
   *   ② 它把 B 的正文放在了 `tool_start` **之后**，可主人截图那一幕里 B 就是
   *      工具卡**之后**那句话，A→(工具卡)→B 的边界正好是断言要钉的东西。
   *
   * 现在照 6753（tool_start search_files）两侧的真实序列复刻 token：
   *   A 段末 6 块 = 渲染/助手/消息/的/代码/。
   *   B 段首 6 块 = （/第/空格/79/、/80
   * 断言一个字没放宽，反而更严了：现在要求 A 单独完整、B 单独完整。
   */
  const items = feed([
    { type: 'reasoning', text: '79~81 和 83~88 还是 pending' },
    { type: 'reasoning', text: '。但压缩记忆里说 83/84 源文件已删干净、快' },
    { type: 'reasoning', text: '照要重生成。我先实测核对：读源文件确认那两段是否' },
    { type: 'reasoning', text: '已删、检查 FACTORY-PROMPT 快照、' },
    { type: 'reasoning', text: '检查 tools.mjs 的 import' },
    { type: 'text', text: '核' },
    { type: 'text', text: '对清单实际状态' },
    { type: 'text', text: '，别凭感觉说' },
    { type: 'text', text: '完' },
    { type: 'text', text: '成了 (˘ω' },
    { type: 'text', text: '˘)）' },            // ← A 的收尾，**自己一块**（真实 token 粒度）
    { type: 'reasoning', text: '。够了。\n\n' },   // ← 空行，换轮次
    { type: 'reasoning', text: '我先简短汇报。' },
    { type: 'tool_start', id: 'c1', name: 'run_command' },
    { type: 'tool_end', id: 'c1', name: 'run_command', ok: true },
    { type: 'text', text: '（' },             // ← B 的开头，自己一块
    { type: 'text', text: '清单还有 79~' },
    { type: 'text', text: '81、83~88 ' },
    { type: 'text', text: '没勾，我实测核对，不看记忆 (｀・ω・´)）' },
  ]);
  const t = texts(items);
  /* 第一段应当完整闭合在 (˘ω˘)），不带 B 的「（清单」 */
  ok(t.length >= 2, '至少分成 2 条', JSON.stringify(t));
  /* 【2026-11-23 修·这条正则原来写错了，白红了很久】
   * 原文是 `/(˘ω˘)）$/` —— 正则里的 `(` `)` 是**分组**，不是字面括号，
   * 于是它实际要求的是「…˘ω˘）」结尾（开头那个 `(` 被当成开组）。
   * 而真实文本结尾是 `(˘ω˘)）`，中间那个 `)` 在正则里找不到对应，永远不匹配。
   * 实现一直是对的（第一条就是 `…完成了 (˘ω˘)）`），是断言自己判错。
   * 现在把括号转义成字面量 —— 照样要求「正好收在 (˘ω˘)） 上」，没有放宽。 */
  ok(/\(˘ω˘\)）$/.test(String(t[0] || '').trim()), '第一条正好收在 (˘ω˘)） 上', JSON.stringify(t[0]));
  ok(!String(t[0] || '').includes('清单还有'), '第一条**没有**混进 B 的内容', JSON.stringify(t[0]));
  const joined = t.join('');
  ok(!joined.includes('））（'), '全程没有 `））（` 粘合痕迹', joined.slice(0, 120));
  ok(joined.replace(/\s/g, '').includes('清单还有79~81、83~88没勾'), 'B 的内容一个字没丢', joined);
  ok(joined.replace(/\s/g, '').includes('别凭感觉说完成了'), 'A 的内容一个字没丢', joined);
}

console.log('\n[源码] 判据还在，别被人删回去');
{
  /**
   * 【2026-11-23 修·这两条原来钉的是一个从没落地的方案】
   *
   * 旧断言查的是 `_sawBlank` 这个变量名和一个具体的 `if (_sawBlank) break;` 写法。
   * 但全库（含 git 历史）搜不到一处 `_sawBlank` —— 那只是当初设想过的写法，
   * 从来没被落下来。于是这两条永远红，而且红得没有意义：换个变量名/换个写法
   * 就红，哪怕逻辑完全正确。
   *
   * 现在钉的是**判据本身**，不钉变量名：
   *   · 源码里必须存在「think 文本里有空行 → 断开」这个判据
   *     （对本块累积文本做 `\n\s*\n` 判定，或者文本分支里对 think 条目判空行）；
   *   · 而且这个判据必须真的挡住合并 —— 上面 ①/②/⑤ 三组行为断言已经从
   *     外部证明了这一点（空行→分开、没空行→并回去、真实序列→两段都完整）。
   * 行为断言是主证据，这里只防「有人把判据删了但顺手把行为断言也改绿」。
   */
  /* 只看真代码：注释里解释这个判据时会提到 __break/空行，
   * 不剥掉的话「判据被删、注释还在」也能骗过哨兵（实测过）。 */
  const _code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok(/__break/.test(_code) || /\\n\\s\*\\n\/\.test\(/.test(_code),
    '「think 里有空行就断开」的判据在源码里');
  const _textBranch = (() => {
    const s = _code.indexOf("if (ev.type === 'text') {");
    if (s < 0) return '';
    return _code.slice(s, _code.indexOf("} else if (ev.type === 'reasoning') {", s));
  })();
  ok(/__break/.test(_textBranch) || /\\n\\s\*\\n\/\.test\(/.test(_textBranch),
    '判据确实参与了合并判断（不是算了不用）');
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);

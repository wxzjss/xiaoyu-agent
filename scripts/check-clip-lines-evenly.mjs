#!/usr/bin/env node
/**
 * check-clip-lines-evenly.mjs — 【等距抽样不许把源码抽成残句】
 *
 * 2026-11-26 加。起因：`clipLinesEvenly` 的原始判据是「≥8 行 + 均行 ≤160 字」，
 * 而**源码同样满足**（1430 行、均行 33 字）。于是抽出来是这样：
 *
 *     /**
 *     function slimLevelOf(text) {
 *     * 实测主人那个长会话…
 *     return Promise.all(head.map((n) => …
 *
 * 十几行互不相连的碎片，比「掐头保尾」还难读 —— 抽样把可读的东西抽成了不可读。
 *
 * 而真正的列表（搜索结果 `path:line: text`、目录清单）每行都是完整记录，
 * 抽样是对的，还正好解决「砍中间把发现砍没了」那个老问题。
 *
 * 所以判据要能分清这两类。阈值不是猜的，是拿真实库 158 条 3KB~200KB 工具结果量出来的：
 *   信号「行尾是结构符号（{ } [ ] ; , ) ]）的行数占比」
 *     源码类     p10=0.258  中位=0.656  p90=0.898
 *     搜索结果类 p90=0.050   ← 最高只有 5%
 *   辅助「缩进行占比」
 *     源码类     p10=0.000  中位=0.478  p90=0.973
 *     搜索结果类 p90=0.000
 * 取 0.15 / 0.35 两道，两边的余量都在一个数量级以上。
 *
 * 判错方向必须是安全那侧：
 *   把列表误判成源码 → 退回掐头保尾（老行为，能读）→ 可接受
 *   把源码误判成列表 → 抽出一堆残句（难读）→ 不可接受
 *
 * 跑法：node scripts/check-clip-lines-evenly.mjs（仓库根目录）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.MINI_AGENT_DATA = process.env.MINI_AGENT_DATA || path.join(here, '..', '.tmp-check-evenly');
fs.mkdirSync(path.join(process.env.MINI_AGENT_DATA, '.state'), { recursive: true });

const { __slimPolicy } = await import('../src/compact-core.mjs');
const clip = __slimPolicy?.clipLinesEvenly;
const t = makeChecker('等距抽样 / 不许把源码抽成残句');

t.ok('clipLinesEvenly 通过 __slimPolicy 暴露出来（供门禁验判据）', typeof clip === 'function',
  '没暴露就验不了，阈值被改也没人发现');

if (typeof clip === 'function') {
  const BUDGET = 600;

  /* ── ① 源码：必须不走抽样（返回空 = 调用方退回 clipMiddle） ── */
  const code = fs.readFileSync(path.join(here, '..', 'src', 'compact-core.mjs'), 'utf8');
  const rCode = clip(code, BUDGET);
  t.ok('①源码（紧凑核心自己）不走等距抽样', rCode.text === '',
    '抽了 ' + String(rCode.text).length + ' 字 —— 源码被当列表抽，出来全是残句');

  /* ── ② 缩进重的结构化文本（格式化 JSON）也不许抽 ── */
  const json = JSON.stringify(
    Array.from({ length: 80 }, (_, i) => ({ id: i, name: 'item' + i, tags: ['a', 'b'], ok: true })),
    null, 2,
  );
  const rJson = clip(json, BUDGET);
  t.ok('②格式化 JSON（缩进重）不走等距抽样', rJson.text === '',
    '抽了 ' + String(rJson.text).length + ' 字 —— 抽行会让 JSON 变成非法结构');

  /* ── ③ 真正的搜索结果列表：必须抽，且每行都是完整记录 ── */
  const list = Array.from({ length: 200 }, (_, i) => 'src/module' + i + '.mjs:' + (i + 1) + ': 命中 foo').join('\n');
  const rList = clip(list, BUDGET);
  t.ok('③搜索结果列表走等距抽样（这是它的本职）', !!rList.text && rList.text.includes('等距保留'),
    '没抽 —— 中间那几条发现又会被砍掉，回到老问题');
  t.ok('③抽完确实更短', rList.text.length < list.length,
    list.length + ' → ' + String(rList.text).length);
  t.ok('③抽样写清了「共几行、留几行」', /共 \d+ 行，等距保留了 \d+ 行/.test(rList.text),
    String(rList.text).slice(-80));

  /* ── ④ 抽出来的每一行都得是完整记录，不许是残片 ──
   * 判据：采样行不许以结构性续行符号开头（`*` `}` `)` `]` `,`），
   * 那些正是「源码被抽碎」的典型面孔。 */
  {
    const kept = String(rList.text).split('\n').filter((l) => l && !l.includes('等距保留'));
    const frag = kept.filter((l) => /^\s*(\*|\}|\]|\)|,)/.test(l));
    t.ok('④采样行没有「残片」开头（* } ] ) ,）', frag.length === 0,
      frag.length + ' 行是残片，例如 ' + JSON.stringify(frag[0] || ''));
  }

  /* ── ⑤ 单行超长（minified）不许抽：一行都抽不掉，抽了等于全丢 ── */
  const mini = 'var a=1;'.repeat(2000);
  const rMini = clip(mini, BUDGET);
  t.ok('⑤单行超长（minified JS）不走等距抽样', rMini.text === '',
    '抽了 ' + String(rMini.text).length + ' 字');

  /* ── ⑥ 行数不足 8 行的不抽（抽了没意义） ──
   * 注意：内容长度必须超过预算，否则会先被「本来就够短」那道短路挡掉，
   * 测的就不是「行数太少」这条判据了。 */
  const few = ['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee'].join('\n');
  const rFew = clip(few, 5);
  t.ok('⑥行数不足 8 行不抽（样本太少，抽样没意义）', rFew.text === '',
    JSON.stringify(String(rFew.text).slice(0, 60)));

  /* ── ⑦ 判错方向必须是安全侧：把「列表」误判成源码只是退回掐头保尾（能读），
   *      把「源码」误判成列表却是残句（难读）。所以源码这一侧必须硬。 */
  {
    const srcLike = [
      'function foo(a, b) {',
      '  if (a > b) {',
      '    return a;',
      '  }',
      '  return b;',
      '}',
      '',
      'const x = [1, 2, 3];',
      'const y = { k: 1 };',
      'export default foo;',
    ].join('\n').repeat(30);
    const r = clip(srcLike, BUDGET);
    t.ok('⑦典型 JS 源码形状（花括号+缩进）不走抽样', r.text === '',
      '抽了 ' + String(r.text).length + ' 字');
  }
}

fs.rmSync(path.join(here, '..', '.tmp-check-evenly'), { recursive: true, force: true });
process.exit(t.done());

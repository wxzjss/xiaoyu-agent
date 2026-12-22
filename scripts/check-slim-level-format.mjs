/**
 * 门禁：压缩残骸的「档位判据」必须认出所有**自己能写出去**的格式。
 *
 * ══ 【2026-12-03 立·写出去自己认不出来，参数这条路彻底锁死】══
 *
 * 背景：`slimLevelOf` 是整条压缩链路的眼睛 —— 它判「这条残骸在第几档」，
 * 决定了「还能不能再往下压」「原文还在不在」。它认错一次，后果不是少压一点，
 * 而是这条路**整段失效且无人察觉**。
 *
 * 本次连撞三处，全是同一个形状：
 *   ① `deadArgsNote` 用 `SLIM_MARK.slice(1)` 砍掉开头的 `[`，产出
 *      `已瘦身·已清空 ...` —— 而 SLIM_RE 要求 `\[已瘦身`。于是 2 档产物被判成
 *      「没瘦过」（levelOf=0），`isDeadPointer` 第一行就 `return false`，**永远清不掉**。
 *   ② 2 档参数是 `{"_note":"[已瘦身·仅留指针 ...]"}`，标记后面跟着 `"}`。
 *      原来容差写死「标记结束位置 ≥ 末尾 - 3」，`"}` 正好 3 个字符卡在边缘，
 *      实测 107 条降档产物全部被判 0 档。
 *   ③ 同一个格式，标记前面的 `{"_note":"` 被当成「前面有正文」，判据要求
 *      「before 为空或以换行收尾」，于是又判 0 档。
 *
 * 实测代价（smw0jyzki7gbc）：参数 163,959 字一条都没能再降，压 4 轮纹丝不动，
 * 2 档始终 0 条。修完这三处后：163,959 → 120,586 字，estTokens 803,268 → 524,729。
 *
 * 判据设计原则：**正向用例覆盖「我们自己写出去的每一种格式」，
 * 反向用例保证「不该认成残骸的绝不放行」**。只做正向会把判据越放越松，
 * 松到「源码里提到这个字面量」也算残骸 —— 那是更糟的另一种错。
 */
import { pathToFileURL } from 'node:url';
import { mkdirSync, rmSync } from 'node:fs';

const ISO = 'D:/小鱼Agent/.tmp-chklv/data';
mkdirSync(ISO, { recursive: true });
const prev = process.env.MINI_AGENT_DATA;
process.env.MINI_AGENT_DATA = ISO;

const MARK = '[已瘦身';
const BS = String.fromCharCode(92);

let pass = 0, fail = 0;
const ok = (cond, msg, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? '\n      ' + detail : '')); }
};

let levelOf = null;
try {
  const mod = await import(pathToFileURL('D:/小鱼Agent/src/compact-core.mjs').href);
  levelOf = mod.__slimPolicy.levelOf;
} catch (e) {
  ok(false, '模块能加载', String(e && e.message));
}

if (levelOf) {
  console.log('═══ 档位判据回归 ═══\n');

  /** 每一条都是「我们某个分支真的会写出去的格式」，或「绝不能误判的反例」。 */
  const cases = [
    // ── 正向：必须认成 2 档（最深，不再压）
    ['2 档参数（_note 包 JSON）', JSON.stringify({ _note: MARK + '·仅留指针 参数原文 336 字，整份 .state/slim/x/a.txt，要原文用 read_file 读它]' }), 2],
    ['2 档参数（已清空，deadArgsNote 产物）', JSON.stringify({ _note: MARK + '·已清空 参数原文 336 字，原文已回收]' }), 2],
    ['2 档纯文本（slimNote level=2）', MARK + '·仅留指针 5000 字，整份 .state/slim/x/a.txt]', 2],
    ['2 档纯文本（已清空）', MARK + '·已清空 9 字，原文已回收（超过保留上限）]', 2],

    // ── 正向：必须认成 1 档（还能往下压）
    ['1 档参数（JSON + 换行标记）', '{"a":"x"}\n' + MARK + '·原文 参数原文 100 字，整份 .state/slim/x/a.txt]', 1],
    ['1 档纯文本', 'body text\n' + MARK + '·原文 5000 字，整份 .state/slim/x/a.txt]', 1],
    ['1 档老格式（·原文 参数原文 叠着）', '{"a":1}\n' + MARK + '·原文 参数原文 214 字，整份在 C:' + BS + 'x' + BS + 'a.txt]', 1],

    // ── 反向：绝不许认成残骸（认错就会把活内容当成"已瘦身"跳过）
    ['正文里提到这个字面量（改压缩系统的代码必中）', 'aaa ' + MARK + ' bbb long tail here', 0],
    ['完全没有标记', 'just plain text', 0],
    ['真正文后面贴了个标记（前面没换行）', 'real body content   ' + MARK + '·原文 100 字，整份 .state/slim/x/a.txt]', 0],
    ['标记后面还有大段正文（不是贴末尾）', MARK + '·原文 100 字，整份 .state/slim/x/a.txt] 然后又写了一大段话', 0],
  ];

  for (const [name, txt, want] of cases) {
    const got = levelOf(txt);
    ok(got === want, `${name} → 期望 ${want} 档`, `实际 ${got} 档`);
  }

  // ── 专项①：deadArgsNote 的产物必须能被自己认回来
  //
  // 【自抓假绿】第一版这里是**硬编码**一句 `{"_note":"[已瘦身·已清空 ...]"}` 去测 ——
  // 注入验证时把 deadArgsNote 改回 `slice(1)`，这里照样绿，因为测的根本不是它产出的东西。
  // 正确做法：从源码里把那条拼接语句的参数**读出来**，按同样规则拼一遍再判档。
  // 这样做的好处是「改了实现，判据跟着变」—— 不写死任何期望字符串。
  {
    const srcText = (await import('node:fs')).readFileSync('D:/小鱼Agent/src/compact-core.mjs', 'utf8');
    const mDead = /_note:\s*(SLIM_MARK(?:\.slice\(\d+\))?)\s*\+\s*'·已清空/.exec(srcText);
    ok(!!mDead, '① deadArgsNote 的实现能在源码里定位（用于验证它产出的格式）',
      '找不到 `_note: SLIM_MARK...·已清空` —— 结构变了，需人工复核');
    if (mDead) {
      const usesSlice = /\.slice\(/.test(mDead[1]);
      ok(!usesSlice,
        '① deadArgsNote 必须用完整的 SLIM_MARK（不许 slice 砍掉开头的 [）',
        '源码里写的是 ' + mDead[1] + ' —— 砍掉 [ 之后 SLIM_RE 的 `\\[已瘦身` 匹配不上，产物永远判 0 档');
    }
  }

  // ── 专项②：末尾容差必须是「结构判据」而不是「字符数容差」
  //
  // 缺陷形态：`afterEnd.length <= 3`。`"}` 正好 3 个字符，所以 2 档参数**恰好**能过；
  // 但只要外面多包一层（`"}]}` = 4 个字符，数组形态 / 多字段形态就会这样），立刻漏判。
  // 所以判据要用一个**超过 3 个字符的合法结尾**去撞它。
  const wrappedDeeper = JSON.stringify({ _note: MARK + '·仅留指针 5000 字，整份 .state/slim/x/a.txt]', n: 1 });
  ok(levelOf(wrappedDeeper) === 2,
    '② 标记外面多包一层 JSON 字段（结尾超过 3 个字符）也必须判成 2 档',
    '实际 ' + levelOf(wrappedDeeper) + ' 档 —— 说明用的是「字符数容差」而不是「结构判据」');

  // ── 专项③：形状兼容性 —— 标记外面多一层括号不影响判档
  const bare = MARK + '·仅留指针 5000 字，整份 .state/slim/x/a.txt]';
  const wrapped = JSON.stringify({ _note: bare });
  ok(levelOf(wrapped) === levelOf(bare),
    '③ 同一句标记，裸文本与 _note 包裹必须判同一档',
    `裸=${levelOf(bare)} 包裹=${levelOf(wrapped)}`);
}

if (prev === undefined) delete process.env.MINI_AGENT_DATA;
else process.env.MINI_AGENT_DATA = prev;
rmSync(ISO, { recursive: true, force: true });

console.log(`\n═══ ${pass} 过 / ${fail} 不过 ═══`);
process.exit(fail ? 1 : 0);
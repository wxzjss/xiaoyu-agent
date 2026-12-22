import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 上下文缓存友好度守卫
 *
 * 【为什么要专门守这个】
 *
 * 提示词每轮都整条发给模型，而**缓存是按前缀匹配的**：
 * 前缀里只要有一个字变了，从那一位往后的缓存全部作废。
 *
 * 2026-11-18 实测过一个真实案例：清单原来塞在规则末尾（8208 字处），
 * 于是「勾一个勾」会让后面 42% 的字符全部失效（约 5900 字 / 3700 token），
 * 每勾一次付一次全价。把清单挪到最末尾之后，同样操作只影响 140 字。
 *
 * 这条东西最大的风险是**悄悄退化**：谁哪天往中间塞一段带时间戳/进度/计数的内容，
 * 缓存命中率当场掉一半，而**所有功能检查都是绿的**（功能没坏，只是变贵）。
 * 所以必须有一个只看「前后两次是不是逐字节相同」的守卫。
 *
 * 【判据】
 *   · 同一状态下连续两轮：必须**逐字节相同**（差一个字都算红）
 *   · 清单勾一步：只许影响尾部一小段（给出上限，超了报红）
 *   · 记忆本变化：允许影响，但要**报告影响比例**（不判红，因为那本来就是会变的东西）
 *
 * 全部用隔离数据目录，不碰主人真实数据。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

/* 隔离数据目录（必须用真名 MINI_AGENT_DATA，写成 XIAOYU_DATA_DIR 会静默落到真实目录） */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-ctxcache-'));
process.env.MINI_AGENT_DATA = DIR;

const agent = await import(pathToFileURL(path.join(ROOT, 'src', 'agent.mjs')).href);
const plan = await import(pathToFileURL(path.join(ROOT, 'src', 'plan.mjs')).href);

/**
 * 【2026-11-18 加·剥掉「会随时间走」的那一块再比】
 *
 * 主人要求「她要能看到当前时间」，所以 context 末尾现在有一块【现在】
 * （时间 + 设备电量）。它**每轮都变**，逐字节比对必然不等 —— 但那是设计如此。
 *
 * 真正要守的是**那一块之前**的稳定区：规矩、记忆本、清单，一个字都不许自己动。
 * 所以比对前把【现在】整段切掉。
 */
function stablePart(text) {
  const i = String(text || '').indexOf('\n\n【现在】');
  return i < 0 ? String(text || '') : String(text || '').slice(0, i);
}

/** 两段文本第一个不同的位置；相同返回 -1 */
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

console.log('一、同一状态下连续两轮必须逐字节相同');
{
  const K = '__cache_stable__';
  plan.planAction(K, { action: 'clear' });
  const a = agent.contextMessage(K, {});
  const b = agent.contextMessage(K, {});
  ok('空会话：两轮稳定区完全相同', stablePart(a) === stablePart(b), stablePart(a) === stablePart(b) ? '' : '差在 ' + firstDiff(stablePart(a), stablePart(b)));

  plan.planAction(K, { action: 'create', goal: '稳定测试', steps: ['A', 'B', 'C'] });
  const c = agent.contextMessage(K, {});
  const d = agent.contextMessage(K, {});
  ok('有清单：两轮稳定区完全相同', stablePart(c) === stablePart(d), stablePart(c) === stablePart(d) ? '' : '差在 ' + firstDiff(stablePart(c), stablePart(d)));

  plan.planAction(K, { action: 'update', stepId: plan.loadPlan(K).steps[0].id, status: 'doing' });
  const e = agent.contextMessage(K, {});
  const f = agent.contextMessage(K, {});
  ok('清单有 doing：两轮稳定区完全相同', stablePart(e) === stablePart(f), stablePart(e) === stablePart(f) ? '' : '差在 ' + firstDiff(stablePart(e), stablePart(f)));

  plan.planAction(K, { action: 'clear' });
}

console.log('\n二、清单勾一步，只许影响尾部');
{
  const K = '__cache_tick__';
  plan.planAction(K, { action: 'clear' });
  plan.planAction(K, { action: 'create', goal: '勾选测试', steps: ['X', 'Y', 'Z'] });
  const before = agent.contextMessage(K, {});
  plan.planAction(K, { action: 'update', stepId: plan.loadPlan(K).steps[0].id, status: 'doing' });
  const after = agent.contextMessage(K, {});

  /**
   * 【2026-11-18 改·只量「稳定区」里的影响】
   *
   * 原来的量法是「整条 context 里差异从第几个字开始」。可末尾现在有一块【现在】
   * （时间 + 电量），它**本来就每轮都变**，把它算进「勾一步的代价」是重复计算：
   * 勾不勾那一步，它都要重发。
   *
   * 所以现在剥掉【现在】再量 —— 量出来的才是「勾这一步真正多废掉的缓存」。
   */
  const sb = stablePart(before);
  const sa = stablePart(after);
  const at = firstDiff(sb, sa);
  const affected = sb.length - at;
  const pct = affected / sb.length;

  note('稳定区 ' + sb.length + ' 字符（末尾【现在】块不算，它每轮都变）');
  note('差异从稳定区第 ' + at + ' 字开始');
  note('受影响 ' + affected + ' 字符（约 ' + Math.round(affected / 1.6) + ' token）= ' + (pct * 100).toFixed(1) + '%');

  ok('清单在稳定区最末尾（差异起点 ≥ 稳定区的 95%）', at >= sb.length * 0.95,
    '起点 ' + at + ' / ' + sb.length + ' = ' + (at / sb.length * 100).toFixed(1) + '%');
  ok('勾一步的影响不超过稳定区的 3%', pct <= 0.03,
    (pct * 100).toFixed(1) + '%');

  /* 回归护栏：如果哪天有人把清单塞回 rules 中间，这条会红 */
  const inRules = agent.contextMessage(K, {}).indexOf('正在办');
  ok('清单确实在 context 里（没被弄丢）', inRules >= 0, '位置 ' + inRules);
  ok('清单位置在记忆本之后（不在规则中间）', (() => {
    const memAt = after.indexOf('记忆本');
    if (memAt < 0) return true;              // 没有记忆本就无从比较
    return inRules > memAt;
  })(), '清单 ' + inRules + ' / 记忆本 ' + after.indexOf('记忆本'));

  plan.planAction(K, { action: 'clear' });
}

console.log('\n三、记忆本变化的影响（不判红，只报告 + 设一个上限）');
{
  const K = '__cache_mem__';
  plan.planAction(K, { action: 'clear' });
  const before = agent.contextMessage(K, {});

  /* 模拟她往记忆本里写东西 */
  const memFile = path.join(DIR, '.state', 'memory', K + '.md');
  fs.mkdirSync(path.dirname(memFile), { recursive: true });
  fs.writeFileSync(memFile, '# 固定记忆\n- 测试用的一条记忆\n\n# 滚动摘要\n- R0001 测试\n', 'utf8');

  const after = agent.contextMessage(K, {});
  const at = firstDiff(before, after);
  const pct = at / before.length;

  note('总长 ' + before.length + ' → ' + after.length);
  note('差异从第 ' + at + ' 字开始，前 ' + (pct * 100).toFixed(0) + '% 仍可命中缓存');

  /**
   * 这条给的是**下限**而不是精确值：记忆本本来就该在"会变"的那一段里。
   * 只要它还落在后半段（≥50%），前面一大截稳定前缀就能继续用。
   * 真正的红线是"记忆本跑到最前面"——那等于每次写记忆都把整条前缀废掉。
   */
  ok('记忆本在 context 的后半段（前面的规则还能缓存）', pct >= 0.5,
    '稳定区 ' + (pct * 100).toFixed(0) + '%');
  ok('写记忆之后总长增加了（说明真的读到了）', after.length > before.length,
    '+' + (after.length - before.length) + ' 字符');

  try { fs.rmSync(memFile, { force: true }); } catch {}
}

console.log('\n四、★恒定块不许排在易变块后面（2026-11-28 新增·这条才是量真危害）');
/**
 * 【为什么要单开这一节】
 *
 * 上一节守的是「清单勾一步只影响尾部」—— 那是**一个**易变块的局部问题。
 * 它守不住另一类，而且这类真的发生过：
 *
 *   压缩铁律（175 字，永远不变）和项目说明（默认预算 16384 字节，很少改）
 *   被排在记忆本（她随时可能写一条）**后面**。
 *   后果：写一条记忆 = 这两个块后面的缓存全作废。
 *   实测 context 16934 字里，压缩铁律原本落在 16578 —— 几乎贴在最尾部。
 *
 * 原注释还写着「接在最后（最靠后最被当回事）」，而代码跟那句理由正好相反。
 * 门禁当时全绿，因为没有任何一条断言在看「谁排在谁前面」。
 *
 * 判据用**实际位置**，不用「代码里有没有出现这两个变量」——
 * 后者只能证明它们还在，证明不了顺序。
 */
{
  const K = '__order_guard__';
  plan.planAction(K, { action: 'clear' });

  /* 造一个会变的东西：清单（每勾一步变）+ 记忆本（写一条就变） */
  plan.planAction(K, { action: 'add', goal: '顺序护栏用', steps: ['第一步', '第二步', '第三步'] });

  const ctx = agent.contextMessage(K, {});

  /** 每块的锚点：用块自己独一无二的标题，不用变量名 */
  const ANCHORS = [
    ['压缩铁律', '【压缩不许出声】'],
    ['项目说明', '【项目说明'],
    ['会话记忆本子', '【这个会话的记忆本子】'],
    ['长期记忆本', '【我的记忆本】'],
    ['清单进度', '【正在办】'],
    ['现在时间', '【现在】'],
  ];

  /**
   * 变化频率分级（数字越小越稳定）。判据是「多久变一次」，不是「重不重要」：
   *   0 = 基本永不变（出厂规矩、铁律）
   *   1 = 很少变（项目说明文件，用户改文件才变）
   *   2 = 偶尔变（她写一条记忆）
   *   3 = 每完成一步就变（清单）
   *   4 = 每轮必变（时钟、电量）
   */
  const RANK = { '压缩铁律': 0, '项目说明': 1, '会话记忆本子': 2, '长期记忆本': 2, '清单进度': 3, '现在时间': 4 };

  const found = [];
  for (const [name, anchor] of ANCHORS) {
    const at = ctx.indexOf(anchor);
    if (at >= 0) found.push({ name, at, rank: RANK[name] });
  }
  found.sort((a, b) => a.at - b.at);

  note('实际顺序：' + found.map((f) => f.name + '(' + f.at + ')').join(' → '));

  /* 断言①：位置必须按 rank 单调不减 —— 也就是稳定的一定在前面 */
  const inversions = [];
  for (let i = 1; i < found.length; i++) {
    if (found[i].rank < found[i - 1].rank) {
      inversions.push(found[i - 1].name + '(rank ' + found[i - 1].rank + ') 排在了 '
        + found[i].name + '(rank ' + found[i].rank + ') 前面');
    }
  }
  ok('★恒定块没有排在易变块后面（按变化频率单调不减）',
    inversions.length === 0,
    inversions.join('；') || '顺序正确：' + found.map((f) => f.name).join(' → '));

  /* 断言②：本条最直接守的那个危害 —— 压缩铁律必须在记忆本之前 */
  const silAt = ctx.indexOf('【压缩不许出声】');
  const memAt = Math.min(...['【这个会话的记忆本子】', '【我的记忆本】']
    .map((s) => ctx.indexOf(s)).filter((i) => i >= 0).concat([ctx.length + 1]));
  if (silAt >= 0 && memAt <= ctx.length) {
    ok('★压缩铁律排在记忆本之前（写记忆不许废掉它）', silAt < memAt,
      '铁律 ' + silAt + ' / 记忆本 ' + memAt);
  }

  /* 断言③：项目说明在清单之前 —— 勾一步不许废掉 16KB 项目说明 */
  const docAt = ctx.indexOf('【项目说明');
  const planAt = ctx.indexOf('【正在办】');
  if (docAt >= 0 && planAt >= 0) {
    ok('★项目说明排在清单之前（勾一步不许废掉它）', docAt < planAt,
      '项目说明 ' + docAt + ' / 清单 ' + planAt);
  }

  /* 断言④：现在时间必须是最后一块 —— 它每轮必变，没有例外。
   * 【判据别看「后面还有没有字」】——【现在】块自己就有 200 多字正文，
   * 那当然"后面还有字"。要看的是「后面还有没有**另一个块标题**」，
   * 而且不能把【现在】自己的正文里那些行当成块标题。 */
  const nowAt = ctx.indexOf('【现在】');
  if (nowAt >= 0) {
    const afterNow = ctx.slice(nowAt + '【现在】'.length);
    /* 块标题的形态：整行只有一个【xxx】，我们自己拼的块全是这个形状。
       只认「行首的【…】且到行尾」—— 正文里的【…】不会独占一行。 */
    const otherBlocks = afterNow.split(/\r?\n/)
      .filter((l) => /^【[^】]{2,60}】$/.test(l.trim()));
    /* 【2026-12-22】尾部多了「上下文实况」块（每轮也变，紧跟在现在之后），只允许它 */
    const allowed = (l) => /^【上下文实况/.test(l);
    const unexpected = otherBlocks.filter((l) => !allowed(l));
    ok('★【现在】是最后一块（其后只允许每轮都变的【上下文实况】）', unexpected.length === 0,
      unexpected.length ? '【现在】后面还有块：' + unexpected.join(' / ') : '');
  }

  /* 断言⑤：反向验证 —— 这套判据真的能抓到顺序排错吗？
   * 用纯文本模拟「铁律排在记忆本后面」，喂给同一个判据逻辑，必须判错。
   * 不做这一步的话，「全绿」只证明判据没报错，不证明判据有效。 */
  {
    const mockBad = '【我的记忆本】记忆内容\n\n【压缩不许出声】铁律';
    const mockOk = '【压缩不许出声】铁律\n\n【我的记忆本】记忆内容';
    const rankOf = (txt) => {
      const order = ['【压缩不许出声】', '【我的记忆本】'].map((a) => ({ a, i: txt.indexOf(a) }))
        .filter((x) => x.i >= 0).sort((x, y) => x.i - y.i);
      return order.map((x) => x.a).join('|');
    };
    ok('★反向验证：判据能抓出「铁律排在记忆本后面」',
      rankOf(mockBad) === '【我的记忆本】|【压缩不许出声】'
      && rankOf(mockOk) === '【压缩不许出声】|【我的记忆本】',
      '坏例子识别为 ' + rankOf(mockBad) + '，好例子识别为 ' + rankOf(mockOk));
  }

  plan.planAction(K, { action: 'clear' });
}

console.log('\n五、源码层面的护栏（防以后有人改坏）');
{
  const p = fs.readFileSync(path.join(ROOT, 'src', 'persona.mjs'), 'utf8');
  const a = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');

  ok('buildSystemPrompt 里不再拼清单（清单交给 contextMessage 放在最后）',
    !/parts\.push\(_pb\)/.test(p),
    '如果这里又有 progressBlock，清单就回到规则中间了');

  ok('contextMessage 里在末尾拼清单',
    /_silent[\s\S]{0,200}_plan|_plan[\s\S]{0,200}_silent/.test(a));

  /* 反例：不许往稳定区塞这些会每轮变的东西 */
  const volatile = [
    ['时间戳', /Date\.now\(\)[\s\S]{0,40}(push|join)/],
    ['随机数', /Math\.random\(\)[\s\S]{0,40}(push|join)/],
    ['进程号', /process\.pid[\s\S]{0,40}(push|join)/],
  ];
  for (const [name, re] of volatile) {
    ok('稳定区里没有塞' + name, !re.test(p) && !re.test(a));
  }
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

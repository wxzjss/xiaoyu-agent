/**
 * 门禁：插件页那行计数必须说得清、且数字对得上
 *
 * 【2026-12-26 口径更新·插件页瘦身】
 *   - 13 条自带能力（web/读文件/写文件/列目录/跑命令/plan/note/记忆本/skills/knowledge/sendFile/
 *     sessionName/videoBg）改成 hidden，不再出现在插件页清单里（工具仍归它）；
 *   - 管理员权限卡是 adminPaintInto() 现插进列表的，既不在 featRows 也不在 featApPlugins，
 *     以前 hint 漏计它 → 先单列「管理员 1」；【1.1.109 主人令】管理员归入「系统自带」组：
 *     系统数含管理员卡，不再单列：`N 个插件（系统 X · 自己加 M）`（X = 功能表系统项 + 1）。
 *   所以下面的假数据期望值跟着重算：36 行系统 → 37 个插件（系统 37）；再加 3 个自己加 → 40 个。
 *
 * 【这条门禁在防什么·2026-11-27 主人问出来的】
 *
 * 主人原话：「插件页显示有 38 个插件，实际有 38 个吗？如果没有或显示的有问题，
 *            我希望插件页显示的是正确的内容」。
 *
 * 查下去发现那行字有三个毛病（都是主人对不上账的原因）：
 *   ① **插件目录里的条目没算进「自己加的」**：`own` 只数功能表里的 custom，
 *      而 data/plugins/ 里每一个也都是主人自己装的 → 总数看着莫名其妙。
 *   ② **搜索时总数会跟着变小**：因为这个函数里的 `rows` 是过滤后的，
 *      拿它当分母，搜「功能3」会显示「共 10 个」而真实是 39 个 —— 看着像插件丢了。
 *      （这条是写门禁时探针当场抓出来的：第一版修法只加分支，分母还是错的。）
 *   ③ 系统自带 / 自己加 / 插件目录混成一个数，看不出来源。
 *
 * 【为什么用「抽代码真跑」而不是 grep 源码】
 *
 * 第 17 条规矩：内容里出现某串字，不代表那就是真逻辑（也可能是在注释里解释它）。
 * 这里把 index.html 里 `if (featHint) { ... }` 整块按大括号配对抽出来，
 * 注入假数据真跑，断言输出文案 —— 改坏了立刻红。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('插件页计数');

const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');

/* ── 抽那块计数逻辑 ──────────────────────────────────────────── */
function extractHintBlock() {
  const anchor = 'const sysCount = allRows.length - allOwn + adminCount;';
  const start = html.indexOf(anchor);
  if (start < 0) return null;
  const ifStart = html.lastIndexOf('if (featHint) {', start);
  if (ifStart < 0) return null;
  let i = html.indexOf('{', ifStart), depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) return html.slice(ifStart, i + 1); }
  }
  return null;
}

const seg = extractHintBlock();
t.ok('计数逻辑能抽出来（结构变了就要更新门禁，不能空转）', Boolean(seg),
  seg ? '' : 'public/index.html 里找不到 `if (featHint) {` 那段了');

if (seg) {
  const build = new Function(
    'featState', 'rows', 'featApPlugins', 'apAll', 'off', 'featQuery', 'featHint', 'featRows',
    seg,
  );

  const runHint = ({ rows, dir, query = '' }) => {
    const hint = { textContent: '' };
    const apAll = query ? dir.filter((p) => p.name.includes(query)) : dir;
    const visible = query ? rows.filter((f) => f.name.includes(query)) : rows;
    const off = visible.filter((f) => !f.enabled).length;
    build({ customCount: rows.filter((f) => f.custom).length }, visible, dir, apAll, off, query, hint, () => rows);
    return hint.textContent;
  };

  const F = (i, name, enabled = true, custom = false) => ({ id: 'f' + i, name, enabled, custom });
  const system36 = Array.from({ length: 36 }, (_, i) => F(i, '功能' + i, i < 33));
  const dirWith3 = [
    { id: 'p1', name: '主题A', enabled: true },
    { id: 'p2', name: '壁纸B', enabled: true },
    { id: 'p3', name: '功能C', enabled: false },
  ];

  /* ── 全态：只有系统自带 ── */
  /* 【2026-12-26 插件页瘦身】管理员卡单列「管理员 1」；
   * 【1.1.109 主人令】管理员卡归入「系统自带」组，系统数含它 → 36 行系统 = 37 个插件（系统 37）。 */
  const onlySys = runHint({ rows: system36, dir: [] });
  t.ok('只有系统时：总数对（36 系统 + 1 管理员卡 = 37）', onlySys.includes('37 个插件'), onlySys);
  t.ok('只有系统时：写明系统 37（含管理员卡）', onlySys.includes('系统 37'), onlySys);
  t.ok('只有系统时：不再单列「管理员 1」', !onlySys.includes('管理员 1'), onlySys);
  t.ok('只有系统时：关着的数对（3）', onlySys.includes('3 个关着'), onlySys);

  /* ── 全态：有插件目录条目 → 必须拆开写来源 ── */
  const withDir = runHint({ rows: system36, dir: dirWith3 });
  t.ok('有自建时：总数 40（37 系统含管理员卡 + 3 自己加）', withDir.includes('40 个插件'), withDir);
  t.ok('有自建时：写明系统几个（37，含管理员卡）', withDir.includes('系统 37'), withDir);
  t.ok('有自建时：写明自己加几个（3，含插件目录）', withDir.includes('自己加 3'), withDir);
  t.ok('有自建时：不再单列「管理员 1」', !withDir.includes('管理员 1'), withDir);
  t.ok('有自建时：关着 4 个（3 功能关 + 1 插件关）', withDir.includes('4 个关着'), withDir);

  /* ── 搜索态：分母不许跟着变小（这是探针当场抓到的真 bug） ── */
  const searched = runHint({ rows: system36, dir: dirWith3, query: '功能3' });
  t.ok('搜索时：写「筛出 N 个 / 共 40 个」而不是「共 10 个」',
    searched.includes('筛出') && searched.includes('共 40 个'), searched);
  t.ok('搜索时：不许出现「共 10 个」这种把分母算小的结果',
    !searched.includes('共 10 个'), searched);

  /* ── 空列表：不许崩、不许报负数（管理员卡那张是页面现插的，仍算 1） ── */
  const empty = runHint({ rows: [], dir: [] });
  t.ok('一个都没有时不崩、不出现负数', typeof empty === 'string' && !empty.includes('-'), empty);
  t.ok('空列表时：仍是「1 个插件（系统 1）」（管理员卡归系统组）', empty.includes('1 个插件') && empty.includes('系统 1') && !empty.includes('管理员 1'), empty);
}

/* ── 真实数据对账：仓库里现在的功能数就是 36，与主人看到的 38 差 2 要能解释 ── */
{
  let n = 0;
  try {
    const mod = await import('file://' + join(ROOT, 'src', 'features.mjs').replace(/\\/g, '/'));
    n = mod.allFeatures().length;
  } catch { n = -1; }
  /* 这条不断言「必须 36」（功能会增减），只要求「能读到、且是个合理正整数」，
   * 说明计数有真实来源，不是写死的。 */
  t.ok('能读到真实功能数（不是写死的数字）', n > 0, '读到 ' + n + ' 个');
}

t.done();